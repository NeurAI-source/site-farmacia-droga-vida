import test from 'node:test';
import assert from 'node:assert/strict';
import { runBackfill } from '../scripts/catalog-relational-backfill.mjs';
test('backfills in independent bounded requests with final exact verification',async()=>{
 const calls=[];const result=await runBackfill({scope:'draft',version:1551,total:1471,delay:0,rpc:async(name,body)=>{calls.push([name,body]);return name.endsWith('verify')?true:Math.min(body.p_limit,1471-body.p_offset);}});
 assert.equal(result,1471);assert.equal(calls.length,16);
 assert.equal(calls[14][1].p_offset,1400);
 assert.ok(calls.slice(0,-1).every(([,b])=>b.p_limit===100));
 assert.deepEqual(calls.at(-1),['catalog_relational_verify',{p_scope:'draft',p_expected_version:1551}]);
});
test('stops on incomplete batch or failed verification',async()=>{
 let n=0;await assert.rejects(()=>runBackfill({scope:'draft',version:1551,total:1471,delay:0,rpc:async()=>{n++;return 99;}}),/Lote incompleto/);assert.equal(n,1);
 await assert.rejects(()=>runBackfill({scope:'published',version:1548,total:100,delay:0,rpc:async(name)=>name.endsWith('verify')?false:100}),/verificação/i);
});
