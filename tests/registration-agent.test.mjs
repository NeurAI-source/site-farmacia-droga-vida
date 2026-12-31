import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRegistrationCommand,isPerfumery,collectAgentProducts} from '../registration-agent-utils.js';
import {completeTaxonomy} from '../admin/category-intelligence.js';
import {readFileSync} from 'node:fs';
const catalog={...completeTaxonomy(JSON.parse(readFileSync(new URL('../catalog.json',import.meta.url)))),products:[]};
const row=n=>({shortCode:String(n),name:'SHAMPOO DOVE 250ML',active:true});
test('agent accepts bounded real commands and rejects unsupported quantities or vague requests',()=>{
 assert.deepEqual(parseRegistrationCommand('Neur.AI, prepare 50 produtos de perfumaria'),{action:'products',count:50});assert.equal(parseRegistrationCommand('Localizar fotos dos produtos pendentes',100).action,'photos');
 for(const text of ['Comprar 30 produtos','Preparar 200 produtos','Preparar 10 ou 50 produtos'])assert.throws(()=>parseRegistrationCommand(text));
});
test('perfumery classification is conservative and does not include medicines or supplements',()=>{
 assert.equal(isPerfumery(row(1),catalog.categories),true);for(const name of ['DIPIRONA 500MG','LAVITAN COLAGENO 300G','PRODUTO SEM DESCRICAO'])assert.equal(isPerfumery({name},catalog.categories),false);
});
test('perfumery agent accepts the store\'s existing combined category without including medicines',()=>{
 const categories=[{name:'Perfumaria e Cuidados Pessoais',subcategories:[{name:'Shampoos'},{name:'Desodorantes'}]},{name:'Medicamentos',subcategories:[]}];
 assert.equal(isPerfumery(row(1),categories),true);
 for(const name of ['DIPIRONA 500MG','LAVITAN COLAGENO 300G','PRODUTO SEM DESCRICAO'])assert.equal(isPerfumery({name},categories),false);
});
test('agent paginates and skips existing identities, inactive rows and repeated results',async()=>{
 const c=structuredClone(catalog);c.products=[{id:1,...row(1),variants:[]}];let calls=0;
 const result=await collectAgentProducts({count:10,catalog:c,lookup:async p=>{assert.equal(p.activeOnly,true);calls++;return p.offset===0?{rows:[row(1),row(2),{...row(3),active:false}],nextOffset:3,hasMore:true}:{rows:[row(2),...Array.from({length:10},(_,i)=>row(i+4))],nextOffset:14,hasMore:false};}});
 assert.equal(calls,2);assert.equal(result.rows.length,10);assert.equal(result.duplicates,1);assert.equal(result.excluded,1);assert.equal(new Set(result.rows.map(r=>r.shortCode)).size,10);assert.equal(c.products.length,1);
});
test('stale pages, invalid pagination and provider failure never create catalog products',async()=>{
 for(const lookup of [async()=>({stale:true}),async()=>({rows:[],nextOffset:0,hasMore:true}),async()=>{throw Error('offline');}])await assert.rejects(collectAgentProducts({count:10,catalog,lookup}));assert.equal(catalog.products.length,0);
});
test('cancellation and repetitive provider pages are bounded without writes',async()=>{
 let calls=0;const cancelled=await collectAgentProducts({count:10,catalog,cancelled:()=>true,lookup:async()=>{calls++;}});assert.equal(cancelled.cancelled,true);assert.equal(calls,0);
 const result=await collectAgentProducts({count:10,catalog,lookup:async p=>{calls++;return {rows:[{...row(1),name:'desconhecido'}],nextOffset:p.offset+1,hasMore:true};}});assert.equal(calls,40);assert.equal(result.rows.length,0);
});
test('a stop requested during the current lookup is honored before review',async()=>{
 let stop=false;const result=await collectAgentProducts({count:10,catalog,cancelled:()=>stop,lookup:async()=>{stop=true;return {rows:[row(1)],nextOffset:1,hasMore:false};}});assert.equal(result.cancelled,true);
});

test('agent skips exact matches using bounded relational contexts and never needs full catalog',async()=>{
 const rows=[{shortCode:'00123',name:'SHAMPOO DOVE 250 ML',active:true,externalId:'x'},{shortCode:'456',name:'SHAMPOO DOVE 250 ML',active:true,externalId:'y'}];
 const cats=[{name:'Cabelos',subcategories:[{name:'Shampoos e condicionadores'}]}];let contextCalls=0;
 const result=await collectAgentProducts({count:10,catalog:{categories:cats,products:[]},lookup:async()=>({rows,nextOffset:2,hasMore:false}),lookupContext:async part=>{contextCalls++;assert.ok(part.length<=30);return {products:[{id:1,name:'Outro',shortCode:'123',variants:[]}]};}});
 assert.equal(contextCalls,1);assert.equal(result.duplicates,1);assert.deepEqual(result.rows.map(r=>r.shortCode),['456']);
});
test('relational agent supports a 250-product working selection without expanding provider pages or context requests',async()=>{
 assert.deepEqual(parseRegistrationCommand('Preparar 250 produtos de perfumaria',30,{relational:true}),{action:'products',count:250});
 assert.throws(()=>parseRegistrationCommand('Preparar 251 produtos',30,{relational:true}));
 assert.throws(()=>parseRegistrationCommand('Preparar 250 produtos'));
 let calls=0,contexts=[];
 const result=await collectAgentProducts({count:250,catalog,lookup:async({offset})=>{calls++;return {rows:Array.from({length:50},(_,i)=>row(offset+i+1)),nextOffset:offset+50,hasMore:true};},lookupContext:async part=>{contexts.push(part.length);return {products:[]};}});
 assert.equal(result.rows.length,250);assert.equal(new Set(result.rows.map(x=>x.shortCode)).size,250);assert.equal(calls,5);assert.deepEqual(contexts,[30,20,30,20,30,20,30,20,30,20]);
});
