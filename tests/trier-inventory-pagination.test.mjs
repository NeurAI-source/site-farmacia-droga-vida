import test from 'node:test';
import assert from 'node:assert/strict';
import {createHandler} from '../supabase/functions/trier-api/handler.js';
const total=1134;
const rows=Array.from({length:total},(_,i)=>({product_id:i+1,variant_id:0,trier_reduced_code:String(i+1),stock_quantity:5,availability:true,external_price_cents:500,last_trier_sync_at:'2026-12-27T00:00:00Z'}));
const products=rows.map(r=>({id:r.product_id,active:true,shortCode:r.trier_reduced_code}));
function fakeDb(cap=1000,privateRows=[]){
 const applied=[];
 return {applied,rpc:async(name,args)=>{
   if(name==='trier_refresh_bindings')return {data:0};
   if(name==='trier_claim_sync')return {data:'lease'};
   if(name==='trier_apply_inventory'){applied.push(args.payload.reducedCode);return {data:true};}
   if(name==='trier_finish_sync')return {data:true};
   throw Error(name);
 },from:table=>{
   let selected=[...rows,...privateRows],size=cap;
   const q={select:()=>q,eq:()=>q,not:()=>q,order:(key)=>{selected.sort((a,b)=>a[key]<b[key]?-1:a[key]>b[key]?1:0);return q;},limit:n=>{size=Math.min(size,n);return q;},gt:(key,value)=>{selected=selected.filter(r=>r[key]>value);return q;},in:(key,values)=>{selected=selected.filter(r=>values.includes(r[key]));return q;},then:resolve=>resolve({data:selected.slice(0,size)}),maybeSingle:async()=>({data:{catalog:{products}}})};
   assert.ok(['publications','trier_inventory'].includes(table));return q;
 }};
}
const env=k=>({SUPABASE_SERVICE_ROLE_KEY:'test-only',TRIER_INTEGRATION_ENABLED:'true',TRIER_SYNC_ENABLED:'true',TRIER_BASE_URL:'https://example.invalid',TRIER_STORE_ID:'2',TRIER_API_TOKEN:'test-only'}[k]||'');
test('stock sync fetches every binding through a PostgREST pagination cap',async t=>{
 const requested=[];
 t.mock.method(globalThis,'fetch',async url=>{
   const codes=url.searchParams.getAll('codigo');requested.push(...codes);
   return Response.json(codes.map(code=>({codigo:Number(code),nome:'Produto',ativo:true,integracaoEcommerce:true,valorVenda:5,quantidadeEstoque:5})));
 });
 const db=fakeDb(300),handler=createHandler(db,env);
 const response=await handler(new Request('https://api.invalid/',{method:'POST',headers:{authorization:'Bearer test-only'},body:JSON.stringify({action:'sync'})}));
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.updated,total);assert.equal(new Set(requested).size,total);assert.equal(new Set(db.applied).size,total);
});
test('bulk public cached inventory includes every published product beyond 1000',async()=>{
 const response=await createHandler(fakeDb(1000,[{product_id:999999,variant_id:0,trier_reduced_code:'999999',stock_quantity:3,last_trier_sync_at:'2026-12-27T00:00:00Z'}]),env)(new Request('https://api.invalid/?action=inventory'));
 assert.equal(response.status,200);
 const inventory=(await response.json()).inventory;assert.equal(inventory.length,total);assert.ok(!inventory.some(item=>item.productId===999999));
});
