import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fetchRelationalSnapshot} from '../scripts/relational-snapshot.mjs';
const sample=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url)));
const products=Array.from({length:231},(_,i)=>({...sample.products[0],id:i+1,shortCode:String(i+1)}));
const marker={...sample,products:[],relationalSnapshot:true,snapshotCount:products.length};
test('worker loads immutable snapshot in independent pages of at most 100 and reconstructs exact server-side data',async()=>{
 const calls=[];const restored=await fetchRelationalSnapshot({marker,publicationId:'11111111-1111-4111-8111-111111111111',workerRun:'123',rpc:async(name,p)=>{calls.push([name,p]);return {revision:1551,total:products.length,rows:products.slice(p.p_offset,p.p_offset+p.p_limit).map((product,i)=>({id:product.id,position:p.p_offset+i,product}))};}});
 assert.deepEqual(restored,{...sample,products});assert.deepEqual(calls.map(([,p])=>p.p_offset),[0,100,200]);assert.ok(calls.every(([,p])=>p.p_limit===100&&p.p_worker_run==='123'));
});
test('worker refuses a missing, duplicate or version-changing snapshot part',async()=>{
 const make=page=>({revision:1551,total:231,rows:products.slice(page.p_offset,page.p_offset+page.p_limit).map((product,i)=>({id:product.id,position:page.p_offset+i,product}))});
 await assert.rejects(()=>fetchRelationalSnapshot({marker,publicationId:'11111111-1111-4111-8111-111111111111',rpc:async(_,p)=>{const result=make(p);if(p.p_offset===100)result.rows.pop();return result;}}),/incompleto/i);
 await assert.rejects(()=>fetchRelationalSnapshot({marker,publicationId:'11111111-1111-4111-8111-111111111111',rpc:async(_,p)=>{const result=make(p);if(p.p_offset===100)result.rows[0]={...result.rows[0],id:1,product:products[0]};return result;}}),/duplicado|inválido/i);
 await assert.rejects(()=>fetchRelationalSnapshot({marker,publicationId:'11111111-1111-4111-8111-111111111111',rpc:async(_,p)=>{const result=make(p);if(p.p_offset===100)result.revision++;return result;}}),/versão/i);
});
test('worker accepts contiguous byte-limited snapshot pages, never skips rows',async()=>{
 const calls=[];const restored=await fetchRelationalSnapshot({marker,publicationId:'11111111-1111-4111-8111-111111111111',rpc:async(_,p)=>{calls.push(p.p_offset);const rows=products.slice(p.p_offset,p.p_offset+25).map((product,i)=>({id:product.id,position:p.p_offset+i,product}));return {revision:1551,total:products.length,rows,nextOffset:p.p_offset+rows.length,byteLimited:rows.length<Math.min(100,products.length-p.p_offset)};}});
 assert.deepEqual(restored.products,products);assert.deepEqual(calls,[0,25,50,75,100,125,150,175,200,225]);
});
test('relational snapshots support 25,000 products with a hard cap and legacy validation stays bounded',async()=>{
 const {validateCatalog}=await import('../catalog-validation.js');
 const rows=Array.from({length:25000},(_,i)=>({...sample.products[0],id:i+1,shortCode:String(i+1),variants:[]}));
 const nextMarker={...marker,snapshotCount:rows.length};
 const offsets=[];
 const result=await fetchRelationalSnapshot({marker:nextMarker,publicationId:'11111111-1111-4111-8111-111111111111',workerRun:'123',rpc:async(_,p)=>{
   offsets.push(p.p_offset);const batch=rows.slice(p.p_offset,p.p_offset+p.p_limit).map((product,i)=>({id:product.id,position:p.p_offset+i,product}));
   return {revision:25000,total:rows.length,rows:batch,nextOffset:p.p_offset+batch.length};
 }});
 assert.equal(result.products.length,25000);assert.equal(offsets.length,250);assert.equal(offsets.at(-1),24900);
 assert.throws(()=>validateCatalog(result),/inválido/i);
 assert.equal(validateCatalog(result,{relational:true}).products.length,25000);
 await assert.rejects(()=>fetchRelationalSnapshot({marker:{...nextMarker,snapshotCount:25001},publicationId:'11111111-1111-4111-8111-111111111111',rpc:()=>assert.fail('Out-of-limit network request')}),/inválido/i);
});
