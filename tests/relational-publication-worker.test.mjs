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
