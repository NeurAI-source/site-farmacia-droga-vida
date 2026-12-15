import test from 'node:test';
import assert from 'node:assert/strict';
import { DiscountService } from '../supabase/functions/trier-api/discount-service.js';

test('scheduled discount sync advances one code with an audited payload',async()=>{
  const calls=[];
  const repository={
    claimDiscount:async()=>({run_id:'run-1',cursor_code:null}),
    discountBatch:async(cursor,limit)=>{assert.equal(cursor,null);assert.equal(limit,15);return [{trier_reduced_code:'4026',external_price_cents:2841,external_regular_price_cents:null}];},
    applyDiscountBatch:async(payloads,runId)=>{calls.push({payloads,runId});return payloads.length;},
    finishDiscount:async(result,runId,cursor)=>{calls.push({result,runId,cursor});}
  };
  const service=new DiscountService({
    settings:{enabled:true,syncEnabled:true,storeId:'2',intervalMinutes:5,syncDeadlineMs:120000},
    repository,policy:{priceUnit:'decimal'},
    clientForCodes:codes=>{assert.deepEqual([...codes],['4026']);return {products:async()=>{
      const items=[{reducedCode:'4026',price:9.99,regularPrice:28.41}];
      Object.defineProperty(items,'discountStatus',{value:'checked'});
      return items;
    }};}
  });
  const result=await service.refresh({periodic:true});
  assert.equal(result.status,'completed');
  assert.equal(result.requested,1);
  assert.equal(result.updated,1);
  assert.equal(result.cursor,'4026');
  assert.equal(calls[0].payloads[0].priceCents,999);
  assert.equal(calls[0].payloads[0].regularPriceCents,2841);
  assert.equal(calls[1].cursor,'4026');
});
