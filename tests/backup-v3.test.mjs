import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile, symlink, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import * as backup from '../scripts/backup-v3.mjs';
import { TABLES } from '../scripts/backup.mjs';

const keys=generateKeyPairSync('rsa',{modulusLength:2048});
const setup=async t=>{const dir=await mkdtemp(join(tmpdir(),'backup-v3-test-'));t.after(()=>rm(dir,{recursive:true,force:true}));return dir;};
function fixture(count=100001) {
  const s={count,reads:0,downloads:0,padding:'x'.repeat(Number(process.env.BACKUP_V3_SCALE_PADDING||0)),image:'private-photo',revision:'2026-12-24T00:00:00Z'};
  s.fetcher=async (url,options)=>{
    const p=url.pathname, q=url.searchParams;
    if(p==='/rest/v1/trier_inventory_audit'){
      if(q.get('order')==='id.desc')return Response.json(s.count?[{id:s.count}]:[]);
      const filters=q.getAll('id'), low=Number(filters.find(x=>x.startsWith('gt.'))?.slice(3)||0), high=Math.min(s.count,Number(filters.find(x=>x.startsWith('lte.'))?.slice(4)||s.count));
      const n=Math.max(0,high-low);
      if(options.method==='HEAD')return new Response(null,{headers:{'content-range':n?'0-0/'+n:'*/0'}});
      s.reads++;return Response.json(Array.from({length:Math.min(n,Number(q.get('limit')))},(_,i)=>({id:low+i+1,previous_value:{p:i},new_value:{p:i+1,pad:s.padding}})));
    }
    if(p.startsWith('/rest/v1/')){ const count=p.endsWith('/catalog_draft')?1:0; if(options.method==='HEAD') return new Response(null,{headers:{'content-range':count?'0-0/1':'*/0'}});return Response.json(count&&Number(q.get('offset'))===0?[{id:1,catalog:{products:[]}}]:[]); }
    if(p.startsWith('/storage/v1/object/list/'))return Response.json(p.endsWith('/campaign-images')&&JSON.parse(options.body).offset===0?[{id:'a',name:'photo.webp',updated_at:s.revision,metadata:{size:Buffer.byteLength(s.image),mimetype:'image/webp'}}]:[]);
    if(p.startsWith('/storage/v1/object/authenticated/')){s.downloads++;return new Response(s.image);}
    throw Error('unexpected endpoint');
  };return s;
}
const options=(dir,state,name,extra={})=>({url:'https://example.supabase.co',serviceKey:'synthetic-key',publicKey:keys.publicKey,fetcher:state.fetcher,outputDir:join(dir,name),cacheDir:join(dir,'cache'),...extra});

test('v3 exports and restores more than 100,000 audit rows, catalog and private media without cache',async t=>{
  const dir=await setup(t),state=fixture(Number(process.env.BACKUP_V3_SCALE_ROWS||100001));
  const output=join(dir,'archive');
  const summary=await backup.createBackupV3(options(dir,state,'archive',{full:true}));
  assert.equal(summary.tables.trier_inventory_audit,state.count);
  assert.equal(summary.media,1);
  await rm(join(dir,'cache'),{recursive:true,force:true});
  assert.ok(!(await readFile(join(output,'manifest.enc'),'utf8')).includes('private-photo'));
  const restored=join(dir,'restored');
  await backup.restoreBackupV3({archiveDir:output,outputDir:restored,privateKey:keys.privateKey});
  let restoredCount=0;
  for await(const line of createInterface({input:createReadStream(join(restored,'tables','trier_inventory_audit.ndjson')),crlfDelay:Infinity})){
    const row=JSON.parse(line);assert.equal(row.id,++restoredCount);
  }
  assert.equal(restoredCount,state.count);
  assert.deepEqual(JSON.parse((await readFile(join(restored,'tables','catalog_draft.ndjson'),'utf8')).trim()),{id:1,catalog:{products:[]}});
  assert.equal(await readFile(join(restored,'storage','campaign-images','photo.webp'),'utf8'),'private-photo');
  assert.equal((await readdir(join(restored,'tables'))).length,Object.keys(TABLES).length+3);
  assert.equal(JSON.parse(await readFile(join(restored,'media-manifest.json'),'utf8'))[0].contentType,'image/webp');
});
test('daily incremental reuses completed audit ranges and unchanged media; forced full re-reads',async t=>{
  const dir=await setup(t),state=fixture(20001);
  await backup.createBackupV3(options(dir,state,'first',{full:true}));
  const initial=state.reads;assert.ok(initial>20);assert.equal(state.downloads,1);
  state.count++;state.reads=0;
  const second=await backup.createBackupV3(options(dir,state,'second'));
  assert.equal(second.tables.trier_inventory_audit,20002);assert.ok(state.reads<initial/2);assert.equal(state.downloads,1);
  state.image='changed-photo';state.revision='2026-12-25T00:00:00Z';state.reads=0;
  await backup.createBackupV3(options(dir,state,'third',{full:true}));
  assert.ok(state.reads>=initial);assert.equal(state.downloads,2);
});
test('missing or tampered encrypted part prevents restore and leaves no partial output',async t=>{
  const dir=await setup(t),state=fixture(3),archiveDir=join(dir,'archive');
  await backup.createBackupV3(options(dir,state,'archive'));
  const part=(await readdir(archiveDir)).find(x=>x!=='manifest.enc');
  await writeFile(join(archiveDir,part),'corrupted');
  const outputDir=join(dir,'out');
  await assert.rejects(backup.restoreBackupV3({archiveDir,outputDir,privateKey:keys.privateKey}));
  assert.ok(!(await readdir(dir)).includes('out'));
});
test('failed collection does not publish a complete archive',async t=>{
  const dir=await setup(t),state=fixture(3),original=state.fetcher;
  state.fetcher=async (url,opts)=>url.pathname==='/rest/v1/trier_inventory_audit'&&opts.method!=='HEAD'&&url.searchParams.get('order')!=='id.desc'?new Response('',{status:403}):original(url,opts);
  await assert.rejects(backup.createBackupV3(options(dir,state,'bad')));
  assert.ok(!(await readdir(dir)).includes('bad'));
});

test('corrupted cache is re-fetched and foreign private key cannot restore',async t=>{
  const dir=await setup(t),state=fixture(10001);
  await backup.createBackupV3(options(dir,state,'first'));
  const files=await readdir(join(dir,'cache'));assert.ok(files.length>0);
  for(const f of files)await writeFile(join(dir,'cache',f),'tampered');
  state.reads=0;state.downloads=0;
  await backup.createBackupV3(options(dir,state,'second'));
  assert.ok(state.reads>=10);assert.equal(state.downloads,1);
  await assert.rejects(backup.restoreBackupV3({archiveDir:join(dir,'second'),outputDir:join(dir,'wrong'),privateKey:generateKeyPairSync('rsa',{modulusLength:2048}).privateKey}));
});

test('short or changing audit range aborts before publishing manifest',async t=>{
  const dir=await setup(t),state=fixture(3),fetch=state.fetcher;
  state.fetcher=async (url,opts)=>{
    if(url.pathname.endsWith('/trier_inventory_audit')&&opts.method==='HEAD')return new Response(null,{headers:{'content-range':'0-0/4'}});
    return fetch(url,opts);
  };
  await assert.rejects(backup.createBackupV3(options(dir,state,'incomplete')),/INVALID_RANGE_COUNT|AUDIT_CHANGED_DURING_EXPORT/);
  assert.ok(!(await readdir(dir)).includes('incomplete'));
});
test('mutable table count mismatch and storage traversal fail closed',async t=>{
  const dir=await setup(t),state=fixture(2),fetch=state.fetcher;
  state.fetcher=async (url,opts)=>url.pathname.endsWith('/catalog_draft')&&opts.method==='HEAD'?new Response(null,{headers:{'content-range':'0-0/2'}}):fetch(url,opts);
  await assert.rejects(backup.createBackupV3(options(dir,state,'changed')),/TABLE_CHANGED_DURING_EXPORT/);
  state.fetcher=async (url,opts)=>url.pathname.endsWith('/campaign-images')?Response.json([{id:'bad',name:'../secret',metadata:{}}]):fetch(url,opts);
  await assert.rejects(backup.createBackupV3(options(dir,state,'traversal')),/INVALID_STORAGE_ENTRY|INVALID_STORAGE_PATH/);
});

test('archive part symlinks are rejected instead of reopening another path', {skip:process.platform==='win32'}, async t=>{
  const dir=await setup(t),state=fixture(3),archiveDir=join(dir,'archive');
  await backup.createBackupV3(options(dir,state,'archive'));
  const part=(await readdir(archiveDir)).find(x=>x!=='manifest.enc');
  const outside=join(dir,'outside.enc');
  await rename(join(archiveDir,part),outside);
  await symlink(outside,join(archiveDir,part));
  await assert.rejects(backup.restoreBackupV3({archiveDir,outputDir:join(dir,'out'),privateKey:keys.privateKey}));
  assert.ok(!(await readdir(dir)).includes('out'));
});

test('relational backup restores the full additive table group and remains compatible with legacy V3',async t=>{
 const dir=await setup(t),state=fixture(3),old=state.fetcher;
 const rows={catalog_relational_runtime:[{id:1,enabled:true}],catalog_relational_meta:[{scope:'draft',source_version:1,revision:2,sealed:true},{scope:'published',source_version:1,revision:1,sealed:true}],
   produtos:[{scope:'draft',id:1,nome:'synthetic'}],catalog_relational_identities:[{scope:'draft',product_id:1,owner_key:'root',kind:'code',value:'123'}],
   catalog_relational_history:[],catalog_relational_batches:[],catalog_relational_snapshots:[],catalog_relational_snapshot_products:[]};
 state.fetcher=async(url,opts)=>{const name=url.pathname.split('/').at(-1);if(!(name in rows))return old(url,opts);const r=rows[name];if(opts.method==='HEAD')return new Response(null,{headers:{'content-range':r.length?'0-0/'+r.length:'*/0'}});const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||100);assert.ok(limit<=100);return Response.json(r.slice(offset,offset+limit));};
 const result=await backup.createBackupV3(options(dir,state,'rel',{relational:true}));
 assert.equal(result.tables.produtos,1);assert.equal(result.tables.catalog_relational_runtime,1);
 const restored=join(dir,'rel-out');await backup.restoreBackupV3({archiveDir:join(dir,'rel'),outputDir:restored,privateKey:keys.privateKey});
 assert.deepEqual(JSON.parse((await readFile(join(restored,'tables','produtos.ndjson'),'utf8')).trim()),rows.produtos[0]);
 await assert.rejects(()=>backup.createBackupV3(options(dir,state,'unsafe-legacy')),/RELATIONAL_BACKUP_REQUIRED/);rows.catalog_relational_runtime[0].enabled=false;await backup.createBackupV3(options(dir,state,'legacy'));const legacyOut=join(dir,'legacy-out');await backup.restoreBackupV3({archiveDir:join(dir,'legacy'),outputDir:legacyOut,privateKey:keys.privateKey});
 assert.ok(!(await readdir(join(legacyOut,'tables'))).includes('produtos.ndjson'));
});

test('relational backup refuses inconsistent revision across the export',async t=>{
 const dir=await setup(t),state=fixture(2),old=state.fetcher;
 let reads=0;
 state.fetcher=async(url,opts)=>{
   const table=url.pathname.split('/').at(-1);
   if(table==='catalog_relational_runtime')return opts.method==='HEAD'?new Response(null,{headers:{'content-range':'0-0/1'}}):Response.json(Number(url.searchParams.get('offset')||0)?[]:[{id:1,enabled:true}]);
   if(table==='catalog_relational_meta'){
     if(opts.method==='HEAD')return new Response(null,{headers:{'content-range':'0-1/2'}});
     if(url.searchParams.get('select')?.includes('source_version'))reads++;
     return Response.json(Number(url.searchParams.get('offset')||0)?[]:[{scope:'draft',revision:reads>1?3:2,sealed:true},{scope:'published',revision:1,sealed:true}]);
   }
   return old(url,opts);
 };
 await assert.rejects(()=>backup.createBackupV3(options(dir,state,'bad',{relational:true})),/RELATIONAL_CATALOG_CHANGED_DURING_EXPORT/);
 assert.ok(!(await readdir(dir)).includes('bad'));
});

test('storage insertion before second offset page retries enumeration and restores every object exactly once',async t=>{
 const dir=await setup(t),state=fixture(2),original=state.fetcher;
 const entries=Array.from({length:1000},(_,i)=>({id:'id'+i,name:'b'+String(i).padStart(4,'0')+'.png',updated_at:state.revision,metadata:{size:1,mimetype:'image/png'}}));
 let inserted=false,listCalls=0;
 state.fetcher=async(url,opts)=>{
  if(url.pathname.endsWith('/storage/v1/object/list/product-images')){
   const {offset,limit}=JSON.parse(opts.body);listCalls++;
   if(offset===1000&&!inserted){inserted=true;entries.unshift({id:'new',name:'a0000.png',updated_at:state.revision,metadata:{size:1,mimetype:'image/png'}});}
   return Response.json(entries.slice(offset,offset+limit));
  }
  if(url.pathname.startsWith('/storage/v1/object/authenticated/product-images/'))return new Response('x');
  return original(url,opts);
 };
 const summary=await backup.createBackupV3(options(dir,state,'archive'));assert.equal(summary.media,1002);assert.ok(listCalls>7);
 await backup.restoreBackupV3({archiveDir:join(dir,'archive'),outputDir:join(dir,'restored'),privateKey:keys.privateKey});
 assert.equal((await readdir(join(dir,'restored','storage','product-images'))).length,1001);
 assert.equal(await readFile(join(dir,'restored','storage','product-images','a0000.png'),'utf8'),'x');
});
test('storage changes after listing/download fail closed without complete manifest',async t=>{
 const dir=await setup(t),state=fixture(3),original=state.fetcher;
 state.fetcher=async(url,opts)=>{if(url.pathname.includes('/storage/v1/object/authenticated/'))state.revision='2026-12-30T00:00:00Z';return original(url,opts);};
 await assert.rejects(backup.createBackupV3(options(dir,state,'changed')),/STORAGE_CHANGED_DURING_EXPORT/);
 assert.ok(!(await readdir(dir)).includes('changed'));
});

test('storage deletion before the second offset page never silently omits a surviving object',async t=>{
 const dir=await setup(t),state=fixture(1),original=state.fetcher;
 const entries=Array.from({length:1002},(_,i)=>({id:'id'+i,name:'b'+String(i).padStart(4,'0')+'.png',updated_at:state.revision,metadata:{size:1,mimetype:'image/png'}}));
 let removed=false;
 state.fetcher=async(url,opts)=>{
  if(url.pathname.endsWith('/storage/v1/object/list/product-images')){
   const {offset,limit}=JSON.parse(opts.body);
   if(offset===1000&&!removed){removed=true;entries.shift();}
   return Response.json(entries.slice(offset,offset+limit));
  }
  if(url.pathname.startsWith('/storage/v1/object/authenticated/product-images/'))return new Response('x');
  return original(url,opts);
 };
 const summary=await backup.createBackupV3(options(dir,state,'archive'));assert.equal(summary.media,1002);
 await backup.restoreBackupV3({archiveDir:join(dir,'archive'),outputDir:join(dir,'restored'),privateKey:keys.privateKey});
 const names=(await readdir(join(dir,'restored','storage','product-images'))).sort();
 assert.deepEqual(names,entries.map(e=>e.name).sort());
});
test('persistent metadata churn exhausts bounded listing retries without publishing',async t=>{
 const dir=await setup(t),state=fixture(1),original=state.fetcher;
 let changes=0;
 state.fetcher=async(url,opts)=>{
  if(url.pathname.endsWith('/storage/v1/object/list/campaign-images')&&JSON.parse(opts.body).offset===0){
   state.revision=new Date(Date.UTC(2026,11,30,0,0,changes++)).toISOString();
  }
  return original(url,opts);
 };
 await assert.rejects(backup.createBackupV3(options(dir,state,'unstable')),/STORAGE_CHANGED_DURING_EXPORT/);
 assert.equal(changes,8);
 assert.ok(!(await readdir(dir)).includes('unstable'));
});

test('relational backup refuses an active snapshot projection change during export',async t=>{
 const dir=await setup(t),state=fixture(2),old=state.fetcher;
 let runtimeReads=0;
 state.fetcher=async(url,opts)=>{
   const table=url.pathname.split('/').at(-1);
   if(table==='catalog_relational_runtime'){
     if(opts.method==='HEAD')return new Response(null,{headers:{'content-range':'0-0/1'}});
     assert.equal(url.searchParams.get('select'),'*');
     if(Number(url.searchParams.get('offset')||0))return Response.json([]);
     runtimeReads++;
     return Response.json([{id:1,enabled:true,snapshot_projection_enabled:runtimeReads>3}]);
   }
   if(table==='catalog_relational_meta'){
     if(opts.method==='HEAD')return new Response(null,{headers:{'content-range':'0-1/2'}});
     return Response.json(Number(url.searchParams.get('offset')||0)?[]:[{scope:'draft',revision:2,sealed:true},{scope:'published',revision:1,sealed:true}]);
   }
   return old(url,opts);
 };
 await assert.rejects(()=>backup.createBackupV3(options(dir,state,'changed-projection',{relational:true})),/RELATIONAL_CATALOG_CHANGED_DURING_EXPORT/);
 assert.ok(!(await readdir(dir)).includes('changed-projection'));
});
