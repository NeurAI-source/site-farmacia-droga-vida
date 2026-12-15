import test from 'node:test';
import assert from 'node:assert/strict';
import { reviewShadowPrices } from '../supabase/functions/trier-price-shadow/price-review.js';

const now=Date.parse('2026-12-15T12:00:00Z');
const run={id:'run-1',store_id:'2',reduced_code:'4026',requested_sources:['product','best'],status:'complete'};
const observations=[{run_id:'run-1',store_id:'2',reduced_code:'4026',source:'product',sale_price_cents:2841,ecommerce_price_cents:null}];
const baseline=[{trier_reduced_code:'4026',external_price_cents:2841,external_regular_price_cents:null}];
const review=finished_at=>reviewShadowPrices([{...run,finished_at}],observations,baseline,{now});

test('price review accepts a fresh complete reading',()=>{
  assert.deepEqual(review('2026-12-15T11:59:00Z').proposed,[{reducedCode:'4026',price:2841,regularPrice:null}]);
});

test('price review blocks missing, old and future completion times',()=>{
  for(const finishedAt of [undefined,'2026-12-14T11:59:00Z','2026-12-15T12:01:00Z']){
    const result=review(finishedAt);
    assert.deepEqual(result.proposed,[]);
    assert.equal(result.blocked[0].reason,'stale_run');
  }
});
