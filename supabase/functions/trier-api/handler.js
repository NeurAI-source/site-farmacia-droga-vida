import { allowedOrigin } from '../cors.js';
import { config, TrierClient, InventoryService, publicStock } from './integration.js';
import { repository, readInventoryPages } from './repository.js';
import { verifiedServerRequest, verifiedScheduledRequest } from './server-auth.js';
import { readJson, verifiedSession, panelQuota, RequestLimitError } from '../security.js';
import { createOfficialContract, officialPolicy as policy } from './official-contract.js';
import { discoveryAction } from './discovery.js';
import { DiscountService } from './discount-service.js';
export function createHandler(db, env, {background} = {}) { return async req => {
  const origin = allowedOrigin(env('SITE_ORIGINS') || env('SITE_ORIGIN'),req.headers.get('origin'));
  const headers = {'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info',...(origin ? {'Access-Control-Allow-Origin':origin} : {})};
  const reply = (data,status=200) => new Response(JSON.stringify(data),{status,headers});
  if (req.method==='OPTIONS') return reply({},origin ? 200 : 403);
  try {
    if (req.method==='GET') {
      const query = new URL(req.url).searchParams;
      const bulk = query.get('action') === 'inventory';
      const id = bulk ? '1' : query.get('productId');
      if (!id || !/^\d{1,15}$/.test(id)) return reply({error:'invalid_product_id'},400);
      // After coordinated cutover, old clients may query a single published
      // product safely. Never rebuild or return the whole inventory.
      if(env('CATALOG_RELATIONAL_RUNTIME_ENABLED')==='true'){
        const state=await db.rpc('catalog_relational_runtime_active',{});
        if(state.error||state.data!==true)return reply({error:'catalog_unavailable'},503);
        if(bulk)return reply({error:'use_paginated_catalog'},410);
        const result=await db.rpc('catalog_relational_public_detail',{p_id:Number(id),p_store:env('TRIER_STORE_ID')});
        if(result.error)return reply({error:'catalog_unavailable'},503);
        const p=result.data;if(!p)return reply({error:'product_not_found'},404);
        const targets=[{item:p,variantId:null},...(p.variants||[]).map(item=>({item,variantId:item.id}))];
        return reply({inventory:targets.filter(({item})=>item.trierUpdatedAt).map(({item,variantId})=>({productId:p.id,variantId,stockQuantity:item.stockQuantity,available:item.trierAvailable,priceCents:item.priceCents,regularPriceCents:item.oldPriceCents,lastUpdatedAt:item.trierUpdatedAt,priceUpdatedAt:item.trierUpdatedAt}))});
      }
      // Only published products are public; never expose private draft inventory.
      const {data:publication,error:pubError} = await db.from('publications').select('catalog').eq('status','published').order('draft_version',{ascending:false}).limit(1).maybeSingle();
      if (pubError) throw pubError;
      if (bulk) {
        const products = publication?.catalog?.products?.filter(p => p.active) || [];
        if (!products.length) return reply({inventory:[]});
        const data=[];
        for(let i=0;i<products.length;i+=200){
          const ids=products.slice(i,i+200).map(p=>p.id);
          data.push(...await readInventoryPages(()=>db.from('trier_inventory').select('product_id,variant_id,trier_reduced_code,stock_quantity,availability,external_price_cents,external_regular_price_cents,last_trier_sync_at,last_trier_price_sync_at').eq('store_id',env('TRIER_STORE_ID')).in('product_id',ids)));
        }
        const rows=data.filter(row=>row.last_trier_sync_at && products.some(p=>p.id===row.product_id && String(Number((row.variant_id?p.variants?.find(v=>v.id===row.variant_id)?.shortCode:p.shortCode)||''))===String(Number(row.trier_reduced_code))));
        return reply({inventory:rows.map(publicStock)});
      }
      const product = publication?.catalog?.products?.find((p) => String(p.id)===id && p.active);
      if (!product) return reply({error:'product_not_found'},404);
      const {data,error} = await db.from('trier_inventory').select('product_id,variant_id,stock_quantity,availability,external_price_cents,external_regular_price_cents,last_trier_sync_at,last_trier_price_sync_at').eq('product_id',id).eq('store_id',env('TRIER_STORE_ID'));
      if (error) throw error;
      return reply({inventory:(data || []).filter(row => row.last_trier_sync_at && (row.variant_id===0 || product.variants?.some((v)=>v.id===row.variant_id))).map(publicStock)});
    }
    if (req.method!=='POST') return reply({error:'method_not_allowed'},405);
    const scheduled = await verifiedScheduledRequest(req.headers,db);
    const internal = scheduled || await verifiedServerRequest(req.headers, env);
    let registrationUser=null,memberRole=null;
    if (!internal) {
      if (!origin) return reply({error:'origin_forbidden'},403);
      const token = req.headers.get('authorization')?.replace(/^Bearer /i,'') || '';
      const {data:{user},error} = await db.auth.getUser(token);
      if (error || !user) return reply({error:'unauthorized'},401);
      if (!await verifiedSession(db,token,user)) return reply({error:'invalid_session',code:'invalid_session'},403);
      const {data:member} = await db.from('team_members').select('role').eq('user_id',user.id).eq('active',true).single();
      if (!member) return reply({error:'forbidden'},403);
      registrationUser=user;memberRole=member.role;
      await panelQuota(db,user.id);
    }
    const body = await readJson(req,4096);
    if(['registration-search','registration-preview'].includes(body.action)){
      if(!registrationUser||internal)return reply({error:'forbidden'},403);
      return reply(await discoveryAction({body,db,env,user:registrationUser}));
    }
    // Authenticated staff only: audit of true price changes, never raw ERP records.
    if(body.action==='labels-history'){
      if(!registrationUser || internal)return reply({error:'forbidden'},403);
      const {data,error}=await db.rpc('label_price_changes',{p_store_id:env('TRIER_STORE_ID'),p_limit:100});
      if(error)throw error;
      return reply({entries:(data||[]).map(row=>({
        changedAt:row.changedAt,productId:row.productId,variantId:row.variantId,
        shortCode:row.shortCode,name:row.name,beforeCents:row.beforeCents,afterCents:row.afterCents
      }))});
    }
    if(!internal&&!['admin','owner'].includes(memberRole))return reply({error:'forbidden'},403);
    if(scheduled&&!['sync','discount-sync'].includes(body.action))return reply({error:'forbidden'},403);
    if (body.action==='status') {
      const {data,error} = await db.from('trier_sync_state').select('run_id,started_at,finished_at,lease_until,summary').eq('id',1).single();
      if (error) throw error;
      const {data:discountSync,error:discountError}=await db.from('trier_discount_sync_state').select('run_id,started_at,finished_at,lease_until,cursor_code,summary').eq('id',1).single();
      if(discountError)throw discountError;
      return reply({enabled:env('TRIER_INTEGRATION_ENABLED')==='true',contractReady:!!env('TRIER_API_TOKEN'),...data,discountSync});
    }
    if (body.action==='discount-sync') {
      const settings=config(env);
      if(!settings.enabled || (internal && !settings.syncEnabled)) return reply({status:'disabled'});
      const repo=repository(db,settings.storeId);
      const discountService=new DiscountService({settings:{...settings,intervalMinutes:1},
        clientForCodes:codes=>new TrierClient(settings,createOfficialContract([...codes],env('TRIER_DELIVERY_PRODUCT_CODE')||'46295',{regularDiscounts:true,discountsEnabled:false})),
        repository:repo,policy,log:entry=>console.log(JSON.stringify(entry))});
      if(background){
        background(discountService.refresh({periodic:internal}).catch(error=>console.error('trier_discount_background_sync_failed',error?.message||error)));
        return reply({status:'started'},202);
      }
      return reply(await discountService.refresh({periodic:internal}));
    }
    if (body.action!=='sync') return reply({error:'invalid_action'},400);
    const settings=config(env);
    if(!settings.enabled || (internal && !settings.syncEnabled)) return reply({status:'disabled'});
    let codes=[];
    if(settings.enabled) {
      const linked=await db.rpc('trier_refresh_bindings',{integrated_store:settings.storeId});
      if(linked.error) throw linked.error;
      const data=await readInventoryPages(()=>db.from('trier_inventory').select('trier_reduced_code').eq('store_id',settings.storeId),settings.maxProducts);
      codes=data.map(row=>row.trier_reduced_code);
    }
    const officialContract=createOfficialContract(codes,env('TRIER_DELIVERY_PRODUCT_CODE')||'46295',{discountsEnabled:false});
    const repo=repository(db,settings.storeId);
    if(background) {
      const lease=await repo.claim(settings.intervalMinutes);
      if(!lease) return reply({status:'cached'});
      const service=new InventoryService({settings,client:new TrierClient(settings,officialContract),repository:{...repo,claim:async()=>lease},policy,log:entry=>console.log(JSON.stringify(entry))});
      background(service.refresh({periodic:internal}).catch(error=>console.error('trier_background_sync_failed',error?.message||error)));
      return reply({status:'started',runId:lease},202);
    }
    const service = new InventoryService({settings,client:new TrierClient(settings,officialContract),repository:repo,policy,log:(entry)=>console.log(JSON.stringify(entry))});
    return reply(await service.refresh({periodic:internal}));
  } catch (error) { return reply({error:error instanceof RequestLimitError ? error.message : 'trier_operation_failed'},error instanceof RequestLimitError ? error.status : 503); }
}; }

