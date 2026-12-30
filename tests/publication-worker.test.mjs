import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const script=fileURLToPath(new URL('../scripts/cloud-catalog.mjs',import.meta.url));
const sample=JSON.parse(readFileSync(new URL('../catalog.json',import.meta.url)));
function run(action,body,publication='11111111-1111-4111-8111-111111111111'){
 const dir=mkdtempSync(join(tmpdir(),'neurai-worker-'));const mock=`import {appendFileSync} from 'node:fs';globalThis.fetch=async(url,options)=>{appendFileSync('calls.jsonl',JSON.stringify({url,method:options.method,body:options.body})+'\\n');return new Response(JSON.stringify(${JSON.stringify(body)}),{status:200});};`;
 const mockFile=join(dir,'mock.mjs');writeFileSync(mockFile,mock);
 const result=spawnSync(process.execPath,['--import',pathToFileURL(mockFile).href,script,action],{cwd:dir,encoding:'utf8',env:{...process.env,SUPABASE_URL:'https://isolated.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'server-test',PUBLICATION_ID:publication,GITHUB_RUN_ID:'123',GITHUB_OUTPUT:join(dir,'output'),CATALOG_RELATIONAL_PUBLISH_ENABLED:'false'}});
 return {result,dir,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}
test('worker takes exact immutable snapshot and records completion with its own Actions run',()=>{
 for(const action of ['fetch','published','failed','dispatch-next']){const r=run(action,action==='fetch'?sample:null);try{assert.equal(r.result.status,0,r.result.stderr);const call=JSON.parse(readFileSync(join(r.dir,'calls.jsonl'),'utf8').trim());if(action==='fetch'){assert.deepEqual(JSON.parse(readFileSync(join(r.dir,'published-catalog.json'))),sample);assert.equal(JSON.parse(call.body).worker_run,'123');}if(['published','failed'].includes(action)){assert.equal(JSON.parse(call.body).result_status,action);assert.equal(JSON.parse(call.body).worker_run,'123');}}finally{r.cleanup();}}
});
test('legacy snapshot fixture is isolated from the production relational flag',()=>{
 const previous=process.env.CATALOG_RELATIONAL_PUBLISH_ENABLED;
 process.env.CATALOG_RELATIONAL_PUBLISH_ENABLED='true';
 try{const r=run('fetch',sample);try{assert.equal(r.result.status,0,r.result.stderr);assert.deepEqual(JSON.parse(readFileSync(join(r.dir,'published-catalog.json'))),sample);}finally{r.cleanup();}}
 finally{if(previous===undefined)delete process.env.CATALOG_RELATIONAL_PUBLISH_ENABLED;else process.env.CATALOG_RELATIONAL_PUBLISH_ENABLED=previous;}
});
test('duplicate worker exits successfully with skip output and cannot create a deployment snapshot',()=>{const r=run('fetch',null);try{assert.equal(r.result.status,0,r.result.stderr);assert.equal(readFileSync(join(r.dir,'output'),'utf8'),'skip=true\n');assert.throws(()=>readFileSync(join(r.dir,'published-catalog.json')));}finally{r.cleanup();}});

function bootstrapRun({active=true,enabled=true,verified=true,version=1548}={}){
 const dir=mkdtempSync(join(tmpdir(),'neurai-bootstrap-'));
 const mockFile=join(dir,'mock.mjs');
 const legacy=[{id:'11111111-1111-4111-8111-111111111111',draft_version:version,catalog:sample}];
 writeFileSync(mockFile,`import {appendFileSync} from 'node:fs';
 globalThis.fetch=async(url,options)=>{appendFileSync('calls.jsonl',JSON.stringify({url,method:options.method,body:options.body})+'\\n');
 let result;
 if(url.endsWith('/catalog_dispatch_claim'))result=null;
 else if(url.includes('/publications?'))result=${JSON.stringify(legacy)};
 else if(url.endsWith('/catalog_relational_runtime_active'))result=${active};
 else if(url.endsWith('/catalog_relational_verify'))result=${verified};
 else return new Response('{}',{status:500});
 return new Response(JSON.stringify(result),{status:200});};`);
 const result=spawnSync(process.execPath,['--import',pathToFileURL(mockFile).href,script,'fetch'],{cwd:dir,encoding:'utf8',env:{...process.env,SUPABASE_URL:'https://isolated.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'server-test',PUBLICATION_ID:'',GITHUB_RUN_ID:'123',GITHUB_OUTPUT:join(dir,'output'),CATALOG_RELATIONAL_PUBLISH_ENABLED:String(enabled)}});
 return {result,dir,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}
test('first relational code deployment preserves previously published legacy content, never publishes draft',()=>{
 const r=bootstrapRun();try{
  assert.equal(r.result.status,0,r.result.stderr);
  assert.equal(readFileSync(join(r.dir,'output'),'utf8'),'relational=true\n');
  assert.deepEqual(JSON.parse(readFileSync(join(r.dir,'published-catalog.json'))),sample);
  const calls=readFileSync(join(r.dir,'calls.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.ok(calls.every(c=>!c.url.includes('catalog_draft')&&!c.url.includes('catalog_request')));
  assert.deepEqual(JSON.parse(calls.find(c=>c.url.endsWith('/catalog_relational_verify')).body),{p_scope:'published',p_expected_version:1548});
 }finally{r.cleanup();}
});
test('first relational deployment fails closed if activation, flag or exact published-copy verification disagrees',()=>{
 for(const opts of [{active:true,enabled:false},{active:false,enabled:true},{verified:false},{version:null}]){
  const r=bootstrapRun(opts);try{assert.notEqual(r.result.status,0);assert.throws(()=>readFileSync(join(r.dir,'published-catalog.json')));}finally{r.cleanup();}
 }
});
test('ordinary code deployments remain compatible while both migration flags are off',()=>{
 const r=bootstrapRun({active:false,enabled:false});try{
  assert.equal(r.result.status,0,r.result.stderr);
  assert.deepEqual(JSON.parse(readFileSync(join(r.dir,'published-catalog.json'))),sample);
  assert.throws(()=>readFileSync(join(r.dir,'output')));
 }finally{r.cleanup();}
});
