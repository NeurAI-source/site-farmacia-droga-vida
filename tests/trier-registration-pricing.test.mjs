import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildRegistration} from '../registration-utils.js';
import {registrationDTO,lookupRegistration,discoveryAction} from '../supabase/functions/trier-api/discovery.js';
const base=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url)));
const small=()=>({...structuredClone(base),products:[]});
const row=(code='123')=>({shortCode:code,externalId:'sku-'+code,ean:'7891234567890',name:'SHAMPOO DOVE BOND INTENSE REPAIR 250ML',priceCents:1999,regularPriceCents:2499,stockQuantity:4,active:true,storeId:'2',fetchedAt:new Date().toISOString(),discountStatus:'checked'});
const settings={enabled:true,baseUrl:'https://example.invalid/sgfpod1',token:'fixture-server-only',storeId:'2',timeoutMs:1000,retries:0,maxResponseBytes:500000,maxProducts:10000};
const wire=(i,patch={})=>({codigo:i,nome:'SHAMPOO DOVE 250ML',valorVenda:19.99,quantidadeEstoque:4,ativo:true,codigoBarras:7891234567890,...patch});
test('registration prices share exact cents, never reapply an ecommerce discount and distinguish zero from unknown',()=>{
 const dto=patch=>registrationDTO(wire(123,patch),'2',new Date().toISOString());
 assert.deepEqual([dto({valorVenda:63.25,valorVendaEcommerce:56.99,percentualDesconto:9.9}).priceCents,dto({valorVenda:63.25,percentualDesconto:9.9}).regularPriceCents],[5699,6325]);
 const zero=dto({percentualDesconto:0});assert.equal(zero.priceCents,1999);assert.equal(zero.regularPriceCents,null);assert.equal(zero.discountStatus,'checked');
 for(const percent of [undefined,null,'',-1,100,'10,5','error',NaN]){const r=dto({percentualDesconto:percent});assert.equal(r.discountStatus,'unavailable');assert.equal(r.regularPriceCents,null);assert.equal(r.priceCents,1999);}
 assert.equal(dto({valorVenda:0,percentualDesconto:10}).discountStatus,'unavailable');
});
test('search accepts 40 pasted codes in bounded batches, reports missing and retains exact identities and requested order',async()=>{
 const codes=Array.from({length:40},(_,i)=>String(1000+i));const calls=[];
 const result=await lookupRegistration(settings,{mode:'code',query:codes.join(', ')},async url=>{
  const chunk=url.searchParams.getAll('codigo');calls.push(chunk);assert.equal(url.searchParams.get('primeiroRegistro'),'0');
  return Response.json(chunk.filter(c=>c!=='1039').reverse().map(c=>wire(Number(c),{percentualDesconto:10})));
 });
 assert.deepEqual(calls.map(a=>a.length),[30,10]);assert.deepEqual(result.rows.map(r=>r.shortCode),codes.slice(0,-1));assert.equal(result.hasMore,false);assert.match(result.note,/1039/);
 for(const r of result.rows){assert.equal(r.priceCents,1799);assert.equal(r.regularPriceCents,1999);assert.equal(r.discountStatus,'checked');}
 const mixed=await lookupRegistration(settings,{mode:'code',query:'0001;2\n  03,1'},async url=>{assert.deepEqual(url.searchParams.getAll('codigo'),['1','2','3']);return Response.json([wire(1),wire(2),wire(3)]);});assert.equal(mixed.rows.length,3);
 for(const query of ['1,abc','0','1234567890123',Array.from({length:51},(_,i)=>i+1).join(',')])await assert.rejects(()=>lookupRegistration(settings,{mode:'code',query},()=>assert.fail('invalid query must not call provider')),/invalid_query/);
 await assert.rejects(()=>lookupRegistration(settings,{mode:'code',query:'1,2'},async()=>Response.json([wire(3)])),/identity/);
 await assert.rejects(()=>lookupRegistration(settings,{mode:'code',query:'1,2'},async()=>Response.json([wire(1),wire(1)])),/identity/);
 await assert.rejects(()=>lookupRegistration(settings,{mode:'code',query:codes.join(',')},async url=>url.searchParams.getAll('codigo').includes('1030')?new Response('',{status:503}):Response.json(url.searchParams.getAll('codigo').map(c=>wire(Number(c))))),/http_503/);
});
test('unconfirmed discounts cannot import or overwrite a promotion even with explicit commercial update',()=>{
 const input=buildRegistration(small(),[row()],[{code:'123',mode:'new'}]).catalog;
 const before=structuredClone(input);for(const discountStatus of ['unavailable','not_checked',undefined]){
  const r={...row(),priceCents:2499,regularPriceCents:null,discountStatus};
  assert.throws(()=>buildRegistration(input,[r],[{code:'123',mode:'update',productId:input.products[0].id,updateCommercial:true}]),/não confirmado/);
  assert.throws(()=>buildRegistration(small(),[r],[{code:'123',mode:'new'}]),/não confirmado/);
  assert.deepEqual(input,before);
  const skip=buildRegistration(input,[r],[{code:'123',mode:'skip'}]);assert.deepEqual(skip.catalog,before);
 }
 assert.throws(()=>buildRegistration(small(),[{...row(),regularPriceCents:100}],[{code:'123',mode:'new'}]),/não confirmado/);
});

test('preview is fresh, actor-bound, not saved on incomplete or failed product response',async()=>{
 let saved=[];
 const env=k=>({TRIER_INTEGRATION_ENABLED:'true',TRIER_BASE_URL:settings.baseUrl,TRIER_API_TOKEN:settings.token,TRIER_STORE_ID:'2',TRIER_MAX_RETRIES:'0'}[k]||'');
 const db={from(){return {insert:async v=>{saved.push(v);return {data:null};}};}};
 const body={action:'registration-preview',codes:['123','124']};
 await assert.rejects(()=>discoveryAction({body,db,env,user:{id:'test-actor'},fetcher:async()=>Response.json([wire(123)])}),/registration_product_missing/);
 await assert.rejects(()=>discoveryAction({body,db,env,user:{id:'test-actor'},fetcher:async()=>new Response('',{status:503})}),/http_503/);
 assert.equal(saved.length,0);
 const result=await discoveryAction({body,db,env,user:{id:'test-actor'},fetcher:async url=>{assert.match(url.pathname,/\/produto\/obter-v1$/);return Response.json([wire(123,{percentualDesconto:10}),wire(124,{percentualDesconto:null})]);}});
 assert.equal(saved.length,1);assert.equal(saved[0].actor_id,'test-actor');
 assert.deepEqual(result.rows.map(r=>[r.shortCode,r.priceCents,r.regularPriceCents,r.discountStatus]),[['123',1799,1999,'checked'],['124',1999,null,'unavailable']]);
});
