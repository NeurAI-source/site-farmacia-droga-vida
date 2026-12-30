import test from 'node:test';
import assert from 'node:assert/strict';
import {createPublicCatalogHandler} from '../supabase/functions/catalog-api/handler.js';
import {createPublicCatalogClient} from '../catalog-relational-public.js';
test('public route is sealed behind explicit staging flag, limits page and ignores requested scope/store',async()=>{
 const calls=[];const db={rpc:async(name,args)=>{calls.push([name,args]);return {data:{total:1,rows:[{id:1,active:true}]}};}};
 const settings={SITE_ORIGINS:'https://example.test',CATALOG_RELATIONAL_PUBLIC_STAGING_ENABLED:'true',TRIER_STORE_ID:'2'};
 const handler=createPublicCatalogHandler(db,key=>settings[key]||'');
 const req=path=>new Request('https://api.test/catalog-api?'+path,{headers:{Origin:'https://example.test'}});
 let r=await handler(req('action=page&limit=20&offset=0&scope=draft&store=1&ids=1,2'));assert.equal(r.status,200);
 assert.equal(calls[0][0],'catalog_relational_public_page');assert.equal(calls[0][1].p_store,'2');assert.deepEqual(calls[0][1].p_ids,[1,2]);assert.equal(calls[0][1].p_scope,undefined);
 assert.equal((await handler(req('action=page&limit=51'))).status,400);
 assert.equal((await handler(req('action=page&ids=abc'))).status,400);
 settings.CATALOG_RELATIONAL_PUBLIC_STAGING_ENABLED='false';assert.equal((await handler(req('action=meta'))).status,503);assert.equal(calls.length,1);
});
test('public client queries bounded pages and chunks only explicitly requested IDs, never full catalog',async()=>{
 const requests=[];const client=createPublicCatalogClient({url:'https://example.test',key:'sb_publishable_test',fetcher:async(input)=>{
   const q=new URL(input).searchParams;requests.push(q);return Response.json(q.get('action')==='page'?{total:1,rows:(q.get('ids')||'1').split(',').map(id=>({id:Number(id),active:true}))}:{id:1});
 }});
 const page=await client.page({offset:24,limit:24,search:'vitamina'});assert.equal(page.rows.length,1);
 await client.detail(1);
 const rows=await client.byIds(Array.from({length:123},(_,i)=>i+1));assert.equal(rows.length,123);
 assert.ok(requests.filter(q=>q.has('limit')).every(q=>Number(q.get('limit'))<=50));
 assert.deepEqual(requests.filter(q=>q.has('ids')).map(q=>q.get('ids').split(',').length),[50,50,23]);
 await assert.rejects(()=>client.page({limit:51}),/página/i);
});
test('runtime requires database cutover even if staging flag is set; public service only after activation',async()=>{
 const settings={SITE_ORIGINS:'https://example.test',CATALOG_RELATIONAL_RUNTIME_ENABLED:'true',CATALOG_RELATIONAL_PUBLIC_STAGING_ENABLED:'true',TRIER_STORE_ID:'2'};
 let activated=false;const calls=[],db={rpc:async(name)=>{calls.push(name);return {data:name==='catalog_relational_runtime_active'?activated:{total:2}};}};
 const handler=createPublicCatalogHandler(db,k=>settings[k]||''),request=()=>new Request('https://api.test/catalog-api?action=meta',{headers:{Origin:'https://example.test'}});
 assert.equal((await handler(request())).status,503);assert.deepEqual(calls,['catalog_relational_runtime_active']);
 activated=true;assert.equal((await handler(request())).status,200);assert.equal(calls.at(-1),'catalog_relational_public_meta');
});
