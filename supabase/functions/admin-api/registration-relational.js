import {buildRegistration,codeKey,reviewRegistration} from '../../../registration-utils.js';
import {validateCatalog} from '../_shared/catalog-validation.js';
const check=r=>{if(r.error)throw Error(r.error.message?.startsWith('Muitos')?r.error.message:'Não foi possível consultar ou salvar o lote. Recarregue e revise.');return r.data;};
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const canonical=x=>JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
export const relationalRegistrationActions=['relational-registration-context','relational-registration-commit','relational-registration-result','relational-registration-review','relational-registration-history','relational-registration-history-detail'];
const candidate=r=>({name:String(r.name||'').slice(0,240),shortCode:String(r.shortCode||''),ean:String(r.ean||''),trier:{id:r.externalId||r.trier?.id||r.shortCode}});
const context=async(db,rows,targetIds)=>check(await db.rpc('catalog_relational_registration_context',{p_candidates:rows.map(candidate),p_target_ids:targetIds}));
const summary=p=>({id:p.id,name:p.name,brand:p.brand,shortCode:p.shortCode,ean:p.ean,trier:{id:p.trier?.id},priceCents:p.priceCents,variants:(p.variants||[]).map(v=>({id:v.id,size:v.size,shortCode:v.shortCode,ean:v.ean,trier:{id:v.trier?.id}}))});
export async function relationalRegistrationAction({body,db,user,role}){
 if(!['admin','owner'].includes(role)&&(body.action!=='relational-registration-context'||!['editor','manager'].includes(role)))throw Error('Somente administradores podem importar produtos.');
 if(body.action==='relational-registration-review'){
  const offset=body.offset??0,limit=body.limit??10;
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>20)throw Error('Página inválida.');
  const page=check(await db.rpc('catalog_relational_review_page',{p_offset:offset,p_limit:limit}));
  const items=page.rows.map(r=>r.produto),matches=new Map();let metadata,brands;
  // Only identities and names are submitted to the indexed context lookup.
  // Each group is bounded even if several product presentations share a name.
  const projection=p=>({...candidate(p),brand:p.brand,variants:(p.variants||[]).map(v=>({id:v.id,shortCode:v.shortCode,ean:v.ean,trier:{id:v.trier?.id}}))});
  for(let i=0;i<Math.max(items.length,1);i+=5){const group=items.slice(i,i+5);
   const ctx=check(await db.rpc('catalog_relational_registration_context',{p_candidates:group.map(projection),p_target_ids:[]}));
   if(ctx.version!==page.version)throw Error('O catálogo mudou durante a análise. Recarregue.');
   metadata=ctx.metadata;brands=ctx.brands;for(const r of ctx.rows)matches.set(r.produto.id,r.produto);
  }
  return {version:page.version,total:page.total,rows:page.rows,brands,issues:reviewRegistration({...metadata,products:items},page.inventory,Date.now(),{brands,products:[...matches.values()]})};
 }
 if(body.action==='relational-registration-history'){
  const offset=body.offset??0;if(!Number.isSafeInteger(offset)||offset<0)throw Error('Página inválida.');
  return check(await db.rpc('catalog_relational_registration_history_page',{p_offset:offset,p_limit:20}));
 }
 if(body.action==='relational-registration-history-detail'){
  if(!Number.isSafeInteger(body.id)||body.id<1)throw Error('Histórico inválido.');
  return check(await db.rpc('catalog_relational_registration_history_detail',{p_id:body.id}));
 }
 if(body.action==='relational-registration-context'){
  if(!Array.isArray(body.rows)||body.rows.length>30||!Array.isArray(body.targetIds)||body.targetIds.length>30||body.targetIds.some(i=>!Number.isSafeInteger(i)||i<0))throw Error('Revise até 30 itens por lote.');
  const ctx=await context(db,body.rows,body.targetIds);
  return {version:ctx.version,categories:ctx.metadata.categories,brands:ctx.brands,products:ctx.rows.map(r=>summary(r.produto))};
 }
 if(!uuid(body.batchId))throw Error('Lote inválido.');
 const existing=check(await db.from('registration_batches').select('actor_id,request,version,report').eq('id',body.batchId).maybeSingle());
 if(existing){
   if(existing.actor_id!==user.id||(body.action!=='relational-registration-result'&&canonical(existing.request)!==canonical(body)))throw Error('Identificador de lote já utilizado.');
   return {version:existing.version,report:existing.report,completed:true};
 }
 if(body.action==='relational-registration-result')return {completed:false};
 if(!Array.isArray(body.choices)||body.choices.length<1||body.choices.length>30||!Number.isSafeInteger(body.version)||typeof body.previewId!=='string')throw Error('Revise até 30 itens por lote.');
 const cache=check(await db.from('trier_registration_cache').select('actor_id,payload,expires_at').eq('key',body.previewId).maybeSingle());
 if(!cache||cache.actor_id!==user.id||Date.parse(cache.expires_at)<Date.now())throw Error('Prévia vencida. Consulte a Trier e revise novamente.');
 const rows=cache.payload.rows.filter(r=>body.choices.some(c=>codeKey(c.code)===codeKey(r.shortCode)));
 const targets=[...new Set(body.choices.filter(c=>['variant','update'].includes(c.mode)).map(c=>Number(c.productId)))];
 if(targets.some(id=>!Number.isSafeInteger(id)||id<0))throw Error('Produto inválido.');
 const ctx=await context(db,rows,targets);
 if(ctx.version!==body.version)throw Error('O catálogo mudou. Recarregue e revise antes de importar.');
 const products=ctx.rows.map(r=>r.produto),before={...ctx.metadata,products};
 const result=buildRegistration(before,rows,body.choices,new Date().toISOString(),ctx);
 const changed=result.catalog.products.filter(p=>canonical(products.find(q=>q.id===p.id))!==canonical(p));
 // Validate changed products with the complete category metadata. All cross-product identity conflicts are
 // checked against the actual relational index during the atomic database commit.
 validateCatalog({...result.catalog,products:changed},{previousCatalog:{...before,products:products.filter(p=>changed.some(q=>q.id===p.id))}});
 const operations=changed.map(product=>{const old=ctx.rows.find(r=>r.produto.id===product.id);return {operation:old?'update':'insert',id:old?product.id:null,expectedRevision:old?.revision??null,product};});
 const patch=canonical(before.categories)===canonical(result.catalog.categories)?null:{categories:result.catalog.categories};
 return check(await db.rpc('catalog_relational_registration_commit',{p_actor:user.id,p_version:body.version,p_batch:body.batchId,p_operations:operations,p_metadata:patch,p_request:body,p_report:result.report}));
}
