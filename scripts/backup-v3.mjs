import { mkdir, readFile, writeFile, rm, rename, appendFile, lstat, open } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { constants as fsConstants } from 'node:fs';
import { createHash, createHmac, createPublicKey, timingSafeEqual, randomUUID } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { TABLES, BUCKETS, MAX_BYTES, encryptBytes, decryptBytes } from './backup.mjs';
import { containsCredential } from './security-check.mjs';

const PAGE=1000, AUDIT='trier_inventory_audit', RANGE=10000;
// Preserve v1/v2 schema validation while covering newer persistent Trier tables.
export const V3_TABLES=Object.freeze({...TABLES,trier_discount_sync_state:'id',trier_price_runs:'id',trier_price_observations:'run_id,source,offer_key'});
// Additive relational group. Older V3 manifests remain valid, but a partially
// present or unknown table group is never accepted.
export const RELATIONAL_TABLES=Object.freeze({
  catalog_relational_runtime:'id',catalog_relational_meta:'scope',produtos:'scope,id',
  catalog_relational_identities:'scope,product_id,owner_key,kind',catalog_relational_history:'id',catalog_relational_batches:'id',
  catalog_relational_snapshots:'publication_id',catalog_relational_snapshot_products:'publication_id,id'
});
const allTables=Object.freeze({...V3_TABLES,...RELATIONAL_TABLES});
const tablesForManifest=manifest=>{const keys=Object.keys(manifest||{}).sort().join();
  if(keys===Object.keys(V3_TABLES).sort().join())return V3_TABLES;
  if(keys===Object.keys(allTables).sort().join())return allTables;
  throw Error('INVALID_MANIFEST');
};
const hash=value=>createHash('sha256').update(value).digest('hex');
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const context=id=>Buffer.from('droga-vida-backup:v3:'+id);
const safePath=path=>typeof path==='string'&&path.length>0&&path.length<=1024&&path.split('/').length<=16&&path.split('/').every(p=>p&&p!=='.'&&p!=='..'&&!/[\\\\:\x00-\x1f]/.test(p));
const safeCount=n=>Number.isSafeInteger(n)&&n>=0;
const pack=(bytes,key,id)=>{
  if(bytes.length>MAX_BYTES)throw Error('PART_SIZE_LIMIT');
  return encryptBytes(gzipSync(bytes),key,context(id));
};
const unpack=(text,key,id)=>gunzipSync(decryptBytes(text,key,context(id)),{maxOutputLength:MAX_BYTES});
const json=value=>Buffer.from(JSON.stringify(value));
async function readBoundedText(file,limit=MAX_BYTES*2){
  // Open first and inspect/read the same descriptor, never check one path
  // and reopen it. Reject symlinks where O_NOFOLLOW is supported.
  const handle=await open(file,fsConstants.O_RDONLY|(fsConstants.O_NOFOLLOW??0));
  try{
    const info=await handle.stat();
    if(!info.isFile()||info.size>limit)throw Error('PART_SIZE_LIMIT');
    const bytes=Buffer.alloc(info.size);
    let offset=0;
    while(offset<bytes.length){
      const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset);
      if(!bytesRead)throw Error('FILE_CHANGED_DURING_READ');offset+=bytesRead;
    }
    if((await handle.read(Buffer.alloc(1),0,1,offset)).bytesRead)throw Error('FILE_CHANGED_DURING_READ');
    return bytes.toString('utf8');
  }finally{await handle.close();}
}

async function boundedBody(response) {
  if(!response.body)throw Error('EMPTY_RESPONSE');
  const reader=response.body.getReader(),chunks=[];let total=0;
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>MAX_BYTES)throw Error('PART_SIZE_LIMIT');chunks.push(value);}
    return Buffer.concat(chunks,total);
  } finally { await reader.cancel().catch(()=>{}); }
}
function client(url,serviceKey,fetcher) {
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)||!serviceKey)throw Error('INVALID_CONFIGURATION');
  return async (path,params,options={})=>{
    const target=new URL(path,url);if(params)target.search=new URLSearchParams(params).toString();
    for(let attempt=0;attempt<3;attempt++){
      try{
        const response=await fetcher(target,{...options,headers:{apikey:serviceKey,Authorization:'Bearer '+serviceKey,'Content-Type':'application/json',...options.headers},redirect:'error',signal:AbortSignal.timeout(30000)});
        if(!response.ok){if(![429,500,502,503,504].includes(response.status))throw Error('HTTP_'+response.status);throw Error('RETRYABLE_HTTP_'+response.status);}
        if(options.method==='HEAD')return response.headers;
        return await boundedBody(response);
      }catch(error){
        if(error.message.startsWith('HTTP_')||['PART_SIZE_LIMIT','EMPTY_RESPONSE'].includes(error.message)||attempt===2)throw error;
        await new Promise(r=>setTimeout(r,500*(attempt+1)));
      }
    }
  };
}
const rowPage=(bytes)=>{const rows=JSON.parse(bytes.toString());if(!Array.isArray(rows)||rows.length>PAGE||rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw Error('INVALID_PAGE');return rows;};
const auditParams=(low,high)=>[['id','gt.'+low],['id','lte.'+high]];
async function exactCount(request,table,params) {
  const headers=await request('/rest/v1/'+table,[...params,['limit','1']],{method:'HEAD',headers:{Prefer:'count=exact'}});
  const match=/\/(\d+)$/.exec(headers.get('content-range')||'');
  const count=match?Number(match[1]):NaN;
  if(!safeCount(count))throw Error('INVALID_COUNT');
  return count;
}
async function rangeCount(request,low,high) {
  const count=await exactCount(request,AUDIT,[['select','id'],...auditParams(low,high)]);
  if(count>high-low)throw Error('INVALID_RANGE_COUNT');return count;
}
function checkCredentials(bytes,serviceKey) {
  const text=bytes.toString('utf8');
  if(text.includes(serviceKey)||containsCredential(text))throw Error('CREDENTIAL_MATERIAL');
}
function cacheHelpers(cacheDir,serviceKey) {
  const sign=payload=>createHmac('sha256',serviceKey).update(payload).digest();
  const filename=id=>join(cacheDir,id+'.json');
  return {
    async get(id,count){
      if(!cacheDir)return null;
      try{
        const record=JSON.parse(await readBoundedText(filename(id),MAX_BYTES*3)),signature=Buffer.from(record.mac,'hex'),expected=sign(record.payload);
        if(signature.length!==expected.length||!timingSafeEqual(signature,expected))return null;
        const cached=JSON.parse(record.payload);
        if(cached.id!==id||cached.count!==count||typeof cached.encrypted!=='string'||!hex(cached.hash)||hash(cached.encrypted)!==cached.hash)return null;
        return cached;
      }catch{return null;}
    },
    async put(id,count,encrypted){
      const record={id,count,encrypted,hash:hash(encrypted)};
      if(cacheDir){
        const payload=JSON.stringify(record),tmp=filename(id)+'.'+randomUUID()+'.tmp';
        await writeFile(tmp,JSON.stringify({payload,mac:sign(payload).toString('hex')}),{flag:'wx',mode:0o600});
        await rename(tmp,filename(id));
      }
      return record;
    }
  };
}
async function exclusiveDir(dir,operation) {
  await mkdir(dir,{mode:0o700});
  try{return await operation();}catch(error){await rm(dir,{recursive:true,force:true});throw error;}
}

export async function createBackupV3({url,serviceKey,publicKey,outputDir,cacheDir,full=false,relational=false,fetcher=fetch,progress=()=>{}}) {
  const key=publicKey?.type==='public'?publicKey:createPublicKey(publicKey);
  if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<2048)throw Error('INVALID_RECIPIENT');
  if(cacheDir&&(resolve(cacheDir)===resolve(outputDir)||resolve(cacheDir).startsWith(resolve(outputDir)+'/')))throw Error('CACHE_INSIDE_ARCHIVE');
  const request=client(url,serviceKey,fetcher);
  let runtime;
  try{runtime=rowPage(await request('/rest/v1/catalog_relational_runtime',[['select','id,enabled'],['limit','1']]));}
  catch(error){if(relational||error.message!=='HTTP_404')throw error;runtime=[];}
  if(!relational&&runtime.some(r=>r.enabled===true))throw Error('RELATIONAL_BACKUP_REQUIRED');
  const selectedTables=relational?allTables:V3_TABLES;
  const fence=async()=>{
    const rows=rowPage(await request('/rest/v1/catalog_relational_meta',[['select','scope,source_version,revision,source_publication_id,sealed'],['order','scope.asc'],['limit','2']]));
    const current=rowPage(await request('/rest/v1/catalog_relational_runtime',[['select','id,enabled'],['limit','1']]));
    if(rows.length!==2||rows.some(r=>!r.sealed||!Number.isSafeInteger(r.revision))||current.length!==1)throw Error('RELATIONAL_COPY_NOT_READY');
    const snapshots=await exactCount(request,'catalog_relational_snapshots',[['select','publication_id']]);
    return JSON.stringify({rows,current,snapshots});
  };
  const initialFence=relational?await fence():null;
  const scope=hash(json([url.replace(/\/$/,''),key.export({type:'spki',format:'der'}).toString('base64')]));
  const cache=cacheHelpers(cacheDir,serviceKey);
  if(cacheDir){await mkdir(cacheDir,{recursive:true,mode:0o700});if(!(await lstat(cacheDir)).isDirectory())throw Error('INVALID_CACHE_DIRECTORY');}
  return exclusiveDir(outputDir,async()=>{
    const manifest={version:3,kind:'application-backup-chunks',createdAt:new Date().toISOString(),tables:{},parts:[],media:0};
    const identity=(...args)=>hash(json([scope,...args]));
    let reused=0,downloaded=0;
    async function add(part,bytes,id,cached,count,cacheable=true) {
      let entry=cached;
      if(!entry){const encrypted=pack(bytes,key,id);entry=cacheable?await cache.put(id,count,encrypted):{id,count,encrypted,hash:hash(encrypted)};}
      if(cached)reused++;else downloaded++;
      // Content-addressed filenames reveal neither table nor object path.
      const filename=entry.hash+'.enc';
      await writeFile(join(outputDir,filename),entry.encrypted,{flag:'wx',mode:0o600});
      manifest.parts.push({...part,id,hash:entry.hash});
    }
    for(const [table,order] of Object.entries(selectedTables)){
      progress('Exporting application table: '+table);
      let total=0;
      if(table===AUDIT){
        const latest=rowPage(await request('/rest/v1/'+table,[['select','id'],['order','id.desc'],['limit','1']]));
        const ceiling=latest[0]?.id??0;
        if(!safeCount(ceiling))throw Error('INVALID_AUDIT_ID');
        for(let low=0;low<ceiling;low+=RANGE){
          const high=Math.min(ceiling,low+RANGE),count=await rangeCount(request,low,high);
          if(count===0){if(high===ceiling)throw Error('AUDIT_CHANGED_DURING_EXPORT');continue;}
          const id=identity('audit-range',low,high),cacheable=high===low+RANGE;
          // Audit rows are append-only through the application; count detects
          // late commits/deletes. Weekly full refresh also catches privileged edits.
          // Always read the last range, even if it happens to end on a range boundary.
          const cached=!full&&cacheable&&high<ceiling?await cache.get(id,count):null;
          if(cached){await add({type:'table',table,rows:count,low,high},null,id,cached,count);}
          else {
            let cursor=low,rows=[],rangeBytes=0;
            while(cursor<high){
              const raw=await request('/rest/v1/'+table,[['select','*'],...auditParams(cursor,high),['order','id.asc'],['limit',String(PAGE)]]);
              rangeBytes+=raw.length;if(rangeBytes>MAX_BYTES)throw Error('PART_SIZE_LIMIT');
              const page=rowPage(raw);
              if(!page.length)break;
              for(const row of page){if(!safeCount(row.id)||row.id<=cursor||row.id>high)throw Error('INVALID_AUDIT_ORDER');cursor=row.id;}
              rows.push(...page);if(rows.length>count)throw Error('AUDIT_CHANGED_DURING_EXPORT');
            }
            if(rows.length!==count||await rangeCount(request,low,high)!==count)throw Error('AUDIT_CHANGED_DURING_EXPORT');
            const bytes=json(rows);checkCredentials(bytes,serviceKey);
            // Partial tail must be fetched again on every run.
            if(high===ceiling&&rows.at(-1)?.id!==ceiling)throw Error('AUDIT_CHANGED_DURING_EXPORT');
            await add({type:'table',table,rows:count,low,high},bytes,id,null,count,cacheable);
          }
          total+=count;
        }
        manifest.auditCeiling=ceiling;
      }else{
        const columns=order.split(','),expected=await exactCount(request,table,[['select',columns[0]]]);
        let previousKey;
        for(let offset=0;;){
          const page=rowPage(await request('/rest/v1/'+table,[['select','*'],['order',columns.map(c=>c+'.asc').join(',')],['limit',String(Object.hasOwn(RELATIONAL_TABLES,table)?100:PAGE)],['offset',String(offset)]]));
          if(!page.length)break;
          for(const row of page){
            if(columns.some(c=>row[c]===null||row[c]===undefined))throw Error('INVALID_PRIMARY_KEY');
            const currentKey=JSON.stringify(columns.map(c=>row[c]));
            if(currentKey===previousKey)throw Error('DUPLICATE_TABLE_ROW');previousKey=currentKey;
          }
          const bytes=json(page);checkCredentials(bytes,serviceKey);
          // Mutable tables are always read in full, not silently treated as append-only.
          await add({type:'table',table,rows:page.length},bytes,identity('table-page',table,offset),null,page.length,false);
          offset+=page.length;total+=page.length;
          if(total>expected)throw Error('TABLE_CHANGED_DURING_EXPORT');
        }
        if(total!==expected||await exactCount(request,table,[['select',columns[0]]])!==expected)throw Error('TABLE_CHANGED_DURING_EXPORT');
      }
      manifest.tables[table]=total;
      progress('Table completed: '+table+' rows='+total);
    }
    async function enumerateStorage(bucket) {
      const folders=[''],seen=new Set(),paths=new Set(),files=[];
      while(folders.length){
        const prefix=folders.shift();if(seen.has(prefix))throw Error('STORAGE_LIST_CHANGED_DURING_ENUMERATION');seen.add(prefix);
        for(let offset=0;;){
          const page=rowPage(await request('/storage/v1/object/list/'+bucket,null,{method:'POST',body:JSON.stringify({prefix,limit:PAGE,offset,sortBy:{column:'name',order:'asc'}})}));
          if(!page.length)break;
          for(const entry of page){
            if(typeof entry.name!=='string'||entry.name.includes('/'))throw Error('INVALID_STORAGE_ENTRY');
            const path=prefix?prefix+'/'+entry.name:entry.name;
            if(!safePath(path))throw Error('INVALID_STORAGE_PATH');
            // Offset pagination can repeat an entry when a new object sorts
            // before a previously read page. Restart, never silently dedupe.
            if(paths.has(path))throw Error('STORAGE_LIST_CHANGED_DURING_ENUMERATION');
            paths.add(path);
            if(!entry.id){folders.push(path);continue;}
            files.push({path,entry});
          }
          offset+=page.length;
        }
      }
      return files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
    }
    const signature=files=>hash(json(files.map(({path,entry:e})=>[path,e.id,e.updated_at,e.created_at,e.metadata])));
    const stableStorage=async bucket=>{
      for(let attempt=0;attempt<4;attempt++){
        try{
          const list=await enumerateStorage(bucket),confirmation=await enumerateStorage(bucket);
          if(signature(list)===signature(confirmation))return confirmation;
        }catch(e){if(e.message!=='STORAGE_LIST_CHANGED_DURING_ENUMERATION')throw e;}
        progress('Storage listing changed; retrying bucket: '+bucket);
      }
      throw Error('STORAGE_CHANGED_DURING_EXPORT');
    };
    for(const bucket of BUCKETS){
      progress('Exporting image bucket: '+bucket);
      const files=await stableStorage(bucket),before=signature(files);
      for(const {path,entry} of files){
        const size=entry.metadata?.size,versioned=typeof entry.id==='string'&&typeof entry.updated_at==='string'&&Number.isFinite(Date.parse(entry.updated_at))&&safeCount(size)&&size<=MAX_BYTES;
        const id=identity('media',bucket,path,entry.id,entry.updated_at,entry.created_at,entry.metadata);
        const contentType=typeof entry.metadata?.mimetype==='string'?entry.metadata.mimetype:'application/octet-stream';
        const cached=versioned&&!full?await cache.get(id,size):null;
        if(cached)await add({type:'media',bucket,path,bytes:size,contentType},null,id,cached,size);
        else{
          const bytes=await request('/storage/v1/object/authenticated/'+bucket+'/'+path.split('/').map(encodeURIComponent).join('/'));
          if(versioned&&bytes.length!==size)throw Error('STORAGE_CHANGED_DURING_EXPORT');
          await add({type:'media',bucket,path,bytes:bytes.length,contentType},bytes,id,null,bytes.length,versioned);
        }
        manifest.media++;
      }
      // Also detect deletion or same-length overwrite while data was collected.
      // This is a consistency fence, not a storage-side transactional snapshot.
      let after;try{after=await enumerateStorage(bucket);}catch(e){if(e.message==='STORAGE_LIST_CHANGED_DURING_ENUMERATION')throw Error('STORAGE_CHANGED_DURING_EXPORT');throw e;}
      if(signature(after)!==before)throw Error('STORAGE_CHANGED_DURING_EXPORT');
    }
    if(relational&&await fence()!==initialFence)throw Error('RELATIONAL_CATALOG_CHANGED_DURING_EXPORT');
    const manifestBytes=json(manifest);checkCredentials(manifestBytes,serviceKey);
    await writeFile(join(outputDir,'manifest.enc'),pack(manifestBytes,key,'manifest'),{flag:'wx',mode:0o600});
    progress('Encrypted archive completed: parts='+manifest.parts.length+' reused='+reused+' collected='+downloaded);
    return {tables:manifest.tables,media:manifest.media,parts:manifest.parts.length,reused,downloaded};
  });
}

export async function restoreBackupV3({archiveDir,outputDir,privateKey}) {
  const manifest=JSON.parse(unpack(await readBoundedText(join(archiveDir,'manifest.enc')),privateKey,'manifest'));
  if(manifest.version!==3||manifest.kind!=='application-backup-chunks'||!Number.isFinite(Date.parse(manifest.createdAt))||!manifest.tables||!Array.isArray(manifest.parts)||!safeCount(manifest.media)||!safeCount(manifest.auditCeiling))throw Error('INVALID_MANIFEST');
  const archivedTables=tablesForManifest(manifest.tables);
  return exclusiveDir(outputDir,async()=>{
    const totals=Object.fromEntries(Object.keys(archivedTables).map(table=>[table,0]));
    const seen=new Set(),mediaPaths=new Set(),mediaManifest=[];let media=0,auditLast=0;
    await mkdir(join(outputDir,'tables'),{mode:0o700});
    await mkdir(join(outputDir,'storage'),{mode:0o700});
    for(const table of Object.keys(archivedTables))await writeFile(join(outputDir,'tables',table+'.ndjson'),'',{flag:'wx',mode:0o600});
    for(const part of manifest.parts){
      if(!hex(part.hash)||!hex(part.id)||seen.has(part.id))throw Error('INVALID_PART');seen.add(part.id);
      const ciphertext=await readBoundedText(join(archiveDir,part.hash+'.enc'));
      if(hash(ciphertext)!==part.hash)throw Error('PART_HASH_MISMATCH');
      const bytes=unpack(ciphertext,privateKey,part.id);
      try{
        if(part.type==='table'){
          if(!Object.hasOwn(archivedTables,part.table)||!safeCount(part.rows)||part.rows===0)throw Error('INVALID_TABLE_PART');
          const rows=JSON.parse(bytes.toString());
          if(!Array.isArray(rows)||rows.length!==part.rows||rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw Error('INVALID_TABLE_ROWS');
          if(part.table===AUDIT){
            if(!safeCount(part.low)||!safeCount(part.high)||part.high<=part.low||part.high>manifest.auditCeiling)throw Error('INVALID_AUDIT_RANGE');
            for(const row of rows){if(!safeCount(row.id)||row.id<=auditLast||row.id<=part.low||row.id>part.high)throw Error('INVALID_AUDIT_ORDER');auditLast=row.id;}
          }
          await appendFile(join(outputDir,'tables',part.table+'.ndjson'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n',{mode:0o600});
          totals[part.table]+=rows.length;
        }else if(part.type==='media'){
          if(!BUCKETS.includes(part.bucket)||!safePath(part.path)||!safeCount(part.bytes)||bytes.length!==part.bytes||typeof part.contentType!=='string')throw Error('INVALID_MEDIA_PART');
          const name=part.bucket+'/'+part.path;
          if(mediaPaths.has(name))throw Error('DUPLICATE_MEDIA');mediaPaths.add(name);
          const segments=name.split('/'),filename=segments.pop(),folder=join(outputDir,'storage',...segments);
          await mkdir(folder,{recursive:true,mode:0o700});await writeFile(join(folder,filename),bytes,{flag:'wx',mode:0o600});mediaManifest.push({bucket:part.bucket,path:part.path,contentType:part.contentType,bytes:part.bytes,sha256:hash(bytes)});media++;
        }else throw Error('INVALID_PART_TYPE');
      }finally{bytes.fill(0);}
    }
    for(const table of Object.keys(archivedTables))if(!safeCount(manifest.tables[table])||totals[table]!==manifest.tables[table])throw Error('TABLE_COUNT_MISMATCH');
    if(media!==manifest.media||auditLast!==manifest.auditCeiling)throw Error('ARCHIVE_COUNT_MISMATCH');
    await writeFile(join(outputDir,'media-manifest.json'),JSON.stringify(mediaManifest,null,2),{flag:'wx',mode:0o600});
    return {tables:totals,media};
  });
}
async function main(){
  const [action,input,target]=process.argv.slice(2);
  if(action==='backup'&&input&&!target){
    const publicKey=process.env.SECURITY_BACKUP_PUBLIC_KEY||await readFile(new URL('../security/backup-public.pem',import.meta.url),'utf8');
    await createBackupV3({url:process.env.SUPABASE_URL,serviceKey:process.env.SUPABASE_SERVICE_ROLE_KEY,publicKey,outputDir:input,cacheDir:process.env.BACKUP_CACHE_DIR,relational:process.env.BACKUP_RELATIONAL_ENABLED==='true',full:process.env.BACKUP_FORCE_FULL==='true'||new Date().getUTCDay()===0,progress:message=>console.log(message)});
  }else if(action==='restore'&&input&&target&&process.env.SECURITY_BACKUP_PRIVATE_KEY_FILE){
    await restoreBackupV3({archiveDir:input,outputDir:target,privateKey:await readFile(process.env.SECURITY_BACKUP_PRIVATE_KEY_FILE,'utf8')});
    console.log('Recovery verified; recovered files written locally. Database unchanged.');
  }else throw Error('INVALID_ARGUMENTS');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{
  console.error('Backup/recovery failed: '+(/^[A-Z0-9_]+$/.test(error.message)?error.message:'UNEXPECTED_FAILURE'));process.exitCode=1;
});
