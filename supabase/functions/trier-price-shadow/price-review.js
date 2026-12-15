import { reviewPriceBatch } from '../trier-api/integration.js';

// Pure preview for a later, separately approved cutover. No database writes.
// Only a complete product+best run can propose a public price.
export function reviewShadowPrices(runs, observations, baseline, {confirmedBestWithoutCondition=false,now=Date.now(),maxRunAgeMs=24*60*60*1000}={}) {
  const previous=new Map(baseline.map(row=>[String(row.trier_reduced_code),row]));
  const proposed=[],blocked=[];
  for(const run of runs) {
    const code=String(run.reduced_code);
    const rows=observations.filter(row=>row.run_id===run.id && String(row.reduced_code)===code && row.store_id===run.store_id);
    const product=rows.filter(row=>row.source==='product');
    const best=rows.filter(row=>row.source==='best');
    const stop=reason=>blocked.push({code,reason});
    if(run.status!=='complete'||!run.requested_sources.includes('product')||!run.requested_sources.includes('best')){stop('incomplete_run');continue;}
    const finishedAt=Date.parse(run.finished_at);
    if(!Number.isFinite(finishedAt)||!Number.isFinite(now)||!Number.isFinite(maxRunAgeMs)||maxRunAgeMs<=0||
      finishedAt>now||now-finishedAt>maxRunAgeMs){stop('stale_run');continue;}
    if(product.length!==1||best.length>1){stop('ambiguous_price');continue;}
    const base=product[0].ecommerce_price_cents??product[0].sale_price_cents;
    if(!Number.isSafeInteger(base)||base<=0){stop('invalid_base_price');continue;}
    const prior=previous.get(code);
    if(!prior){stop('missing_baseline');continue;}
    let price=base,regular=null;
    if(best.length) {
      const offer=best[0];
      const allowed=offer.eligibility==='unconditional'||
        confirmedBestWithoutCondition&&offer.eligibility==='unknown'&&offer.payment_conditions?.length===0;
      if(!allowed){stop('promotion_eligibility_unconfirmed');continue;}
      if(!Number.isSafeInteger(offer.sale_price_cents)||!Number.isSafeInteger(offer.regular_price_cents)||
         offer.sale_price_cents<=0||offer.sale_price_cents>=offer.regular_price_cents||
         ![offer.sale_price_cents,offer.regular_price_cents].includes(base)){
        stop('promotion_price_conflict');continue;
      }
      price=offer.sale_price_cents;regular=offer.regular_price_cents;
    }else if(Number(prior.external_regular_price_cents)>Number(prior.external_price_cents)){
      stop('promotion_removal_unverified');continue;
    }
    const old=Number(prior.external_price_cents);
    if(Number.isSafeInteger(old)&&old>0&&Math.abs(price-old)/old>=0.5){stop('extreme_price_change');continue;}
    proposed.push({reducedCode:code,price,regularPrice:regular});
  }
  const review=reviewPriceBatch(proposed,baseline,{priceUnit:'cents'});
  return {proposed:review.reason?[]:proposed,blocked:review.reason?[...blocked,{code:null,reason:review.reason}]:blocked,
    summary:review};
}
