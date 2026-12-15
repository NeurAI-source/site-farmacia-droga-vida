import { createClient } from 'npm:@supabase/supabase-js@2.117.2';
import { config, TrierError } from '../trier-api/integration.js';
import { serverKey, verifiedScheduledRequest, verifiedServerRequest } from '../trier-api/server-auth.js';
import { PRICE_SOURCES, fetchPriceSource } from './price-contract.js';

const env=(key:string)=>Deno.env.get(key)||'';
const db=createClient(env('SUPABASE_URL'),serverKey(env),{auth:{persistSession:false,autoRefreshToken:false}});
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});

// Isolated shadow importer. It cannot update trier_inventory, the published
// catalog, stock, or any storefront price. One code is attempted per call.
Deno.serve(async req=>{
  if(req.method!=='POST')return reply({error:'method_not_allowed'},405);
  if(!await verifiedScheduledRequest(req.headers,db) && !await verifiedServerRequest(req.headers,env))return reply({error:'forbidden'},403);
  let body:Record<string,unknown>;
  try{body=await req.json();}catch{return reply({error:'invalid_json'},400);}
  const suppliedCode=body?.reducedCode;
  const sources=body?.sources ?? ['product','best'];
  if(typeof suppliedCode!=='string'||!/^\d{1,12}$/.test(suppliedCode)||Number(suppliedCode)===0||
    !Array.isArray(sources)||sources.length<1||sources.length>6||
    new Set(sources).size!==sources.length||sources.some(source=>typeof source!=='string'||!Object.hasOwn(PRICE_SOURCES,source)))
    return reply({error:'invalid_request'},400);
  const code=String(Number(suppliedCode));
  if(code===env('TRIER_DELIVERY_PRODUCT_CODE'))return reply({error:'invalid_request'},400);
  let settings;
  try{settings=config(env);if(!settings.enabled||!settings.token||!settings.storeId)throw new TrierError('integration_disabled');}
  catch{return reply({error:'integration_unavailable'},503);}
  const {data:lease,error:leaseError}=await db.rpc('trier_claim_price_shadow');
  if(leaseError)return reply({error:'provider_lock_unavailable'},503);
  if(!lease)return reply({error:'provider_busy'},409);
  try{
  const {data:run,error:createError}=await db.from('trier_price_runs').insert({store_id:settings.storeId,reduced_code:code,
    requested_sources:sources,status:'running'}).select('id').single();
  if(createError||!run)return reply({error:'shadow_storage_unavailable'},503);
  try{
    const deadline=Date.now()+Math.min(settings.syncDeadlineMs,120000);
    const observations=[];
    for(const source of sources)observations.push(...await fetchPriceSource(settings,source,code,{deadline}));
    if(observations.length){
      const {error}=await db.from('trier_price_observations').insert(observations.map(row=>({...row,run_id:run.id})));
      if(error)throw new TrierError('shadow_storage_unavailable');
    }
    const {error:finishError}=await db.from('trier_price_runs').update({status:'complete',finished_at:new Date().toISOString()}).eq('id',run.id).eq('status','running');
    if(finishError)throw new TrierError('shadow_storage_unavailable');
    console.log(JSON.stringify({event:'trier_price_shadow_complete',code,storeId:settings.storeId,counts:Object.fromEntries(sources.map(source=>[source,observations.filter(row=>row.source===source).length]))}));
    return reply({status:'complete',runId:run.id,counts:Object.fromEntries(sources.map(source=>[source,observations.filter(row=>row.source===source).length]))});
  }catch(error){
    const errorCode=error instanceof TrierError?error.code:'shadow_import_failed';
    await db.from('trier_price_runs').update({status:'failed',error_code:errorCode,finished_at:new Date().toISOString()}).eq('id',run.id).eq('status','running');
    console.error(JSON.stringify({event:'trier_price_shadow_failed',code,storeId:settings.storeId,errorCode}));
    return reply({status:'failed',runId:run.id,errorCode},503);
  }
  }finally{
    await db.rpc('trier_release_price_shadow',{lease});
  }
});
