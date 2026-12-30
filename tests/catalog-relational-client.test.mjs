import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalogClient, debounceCatalogSearch } from '../admin/catalog-relational-client.js';
import { relationalCatalogAction } from '../supabase/functions/admin-api/catalog-relational.js';
test('client reads a page, retrieves one detail, and writes just one item with a stable request id',async()=>{
 const calls=[];const client=createCatalogClient(async(action,payload)=>{calls.push([action,payload]);return {ok:true};});
 await client.page({page:3,limit:20,search:'vitamina'});
 await client.detail(5);
 await client.save({id:5,name:'Vitamina'},7,'12345678-1234-1234-1234-123456789012');
 assert.deepEqual(calls[0],['relational-catalog-page',{offset:40,limit:20,search:'vitamina',category:null,active:null,sort:'name'}]);
 assert.deepEqual(calls[1],['relational-catalog-detail',{id:5}]);
 assert.deepEqual(calls[2],['relational-catalog-write',{operation:'update',id:5,expectedRevision:7,product:{id:5,name:'Vitamina'},requestId:'12345678-1234-1234-1234-123456789012'}]);
 await assert.rejects(()=>client.page({page:1,limit:51}),/página/i);
});
test('debounce 400ms suppresses stale responses; only latest input reaches consumer',async()=>{
 const requests=[],received=[];let resolveOld;
 const search=debounceCatalogSearch(async q=>{requests.push(q);if(q==='old')return new Promise(resolve=>resolveOld=resolve);return q;},value=>received.push(value),{delay:10});
 search('old');await new Promise(r=>setTimeout(r,25));search('v');search('vit');await new Promise(r=>setTimeout(r,25));resolveOld('old');await new Promise(r=>setTimeout(r,10));
 assert.deepEqual(requests,['old','vit']);assert.deepEqual(received,['vit']);search.cancel();
});
test('server selects draft and authenticated actor itself, refuses public or oversized page',async()=>{
 const calls=[];const db={rpc:async(name,params)=>{calls.push([name,params]);return {data:{ok:true}};}};
 const user={id:'11111111-1111-4111-8111-111111111111'};
 await relationalCatalogAction({body:{action:'relational-catalog-page',limit:20,offset:0,scope:'published',sort:'name'},db,user,role:'editor'});
 await relationalCatalogAction({body:{action:'relational-catalog-write',operation:'update',id:5,expectedRevision:1,product:{id:5},requestId:'12345678-1234-1234-1234-123456789012',actorId:'other'},db,user,role:'editor'});
 assert.equal(calls[0][1].p_scope,'draft');assert.equal(calls[1][1].p_actor,user.id);
 await assert.rejects(()=>relationalCatalogAction({body:{action:'relational-catalog-page',limit:100},db,user,role:'editor'}),/página/i);
 await assert.rejects(()=>relationalCatalogAction({body:{action:'relational-catalog-page',limit:20},db,user:null,role:null}),/autorizado/i);
});

test('batch client and server keep the catalog version and selected patches instead of a global payload',async()=>{
 const calls=[];const client=createCatalogClient(async(action,payload)=>{calls.push([action,payload]);return {completed:true};});
 const rid='12345678-1234-1234-1234-123456789012',ops=[{operation:'patch',id:5,expectedRevision:1,patch:{active:false}}];
 await client.batch(1551,ops,null,rid);assert.deepEqual(calls[0],['relational-catalog-batch',{expectedVersion:1551,operations:ops,metadataPatch:null,requestId:rid}]);
 const db={rpc:async(name,args)=>{calls.push([name,args]);return {data:{completed:true}};}};
 const user={id:'11111111-1111-4111-8111-111111111111'};
 await relationalCatalogAction({body:{action:'relational-catalog-batch',expectedVersion:1551,operations:ops,metadataPatch:null,requestId:rid,actorId:'other'},db,user,role:'editor'});
 assert.equal(calls[1][0],'catalog_relational_batch');assert.equal(calls[1][1].p_actor,user.id);assert.deepEqual(calls[1][1].p_operations,ops);
 await assert.rejects(()=>client.batch(1551,Array(101).fill(ops[0]),null,rid),/lote/i);
});
