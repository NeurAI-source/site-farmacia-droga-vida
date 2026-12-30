import test from 'node:test';import assert from 'node:assert/strict';
import {createHandler} from '../supabase/functions/trier-api/handler.js';
test('relational Trier GET never reads legacy catalog or exposes bulk inventory',async()=>{
 const calls=[],db={rpc:async(name,args)=>{calls.push([name,args]);if(name==='catalog_relational_runtime_active')return {data:true};return {data:{id:5,priceCents:100,oldPriceCents:150,stockQuantity:4,trierAvailable:true,trierUpdatedAt:'2026-12-30T16:00:00Z',variants:[]}};},from(){throw Error('legacy read');}};
 const env=k=>({CATALOG_RELATIONAL_RUNTIME_ENABLED:'true',TRIER_STORE_ID:'2',SITE_ORIGINS:'https://example.test'}[k]||'');
 const handler=createHandler(db,env);
 const one=await handler(new Request('https://api.test/trier-api?productId=5',{headers:{Origin:'https://example.test'}}));assert.equal(one.status,200);assert.deepEqual((await one.json()).inventory.map(x=>x.productId),[5]);assert.equal(calls[1][1].p_store,'2');
 const bulk=await handler(new Request('https://api.test/trier-api?action=inventory'));assert.equal(bulk.status,410);
});
