// Staging-only routes. Called only after verifiedSession + team membership + quota.
export const relationalCatalogActions=['relational-catalog-meta','relational-catalog-batch','relational-catalog-page','relational-catalog-detail','relational-catalog-write','relational-price-context','relational-price-batch','relational-photo-page','relational-export-page','relational-category-page','relational-category-history'];
const id=x=>Number.isSafeInteger(x)&&x>=0;
const requestId=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const sorts=new Set(['name','brand','category','price','price_desc','createdAt','updatedAt']);
async function rpc(db,name,params){
 const {data,error}=await db.rpc(name,params);
 if(error){
   const msg=typeof error.message==='string'?error.message:'';
   if(/^(Conflito:|Produto inválido|Identificador repetido|Identificador de requisição já utilizado|EAN de variante inválido|Preço anterior inválido|Prepare e sele a cópia|Identificador de lote já utilizado|Produto repetido no lote|Configuração inválida|Há produtos em uma categoria|Há produtos em uma subcategoria|Código inexistente|Código inválido|Preço alterado|O produto ou apresentação mudou|O preço mudou|Restauração inválida|O catálogo mudou)/i.test(msg))throw Error(msg);
   throw Error('Não foi possível concluir a operação no catálogo relacional.');
 }
 return data;
}
export async function relationalCatalogAction({body,db,user,role}){
 if(!user?.id||!['admin','owner','manager','editor'].includes(role))throw Error('Usuário não autorizado.');
 if(body.action==='relational-category-page'){
  const {offset=0,limit=50,category=null,missing=false}=body;
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>50||(category!==null&&(typeof category!=='string'||category.length>160))||typeof missing!=='boolean')throw Error('Página inválida.');
  return rpc(db,'catalog_relational_category_page',{p_offset:offset,p_limit:limit,p_category:category,p_missing:missing});
 }
 if(body.action==='relational-category-history'){
  const {offset=0,limit=20}=body;if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>30)throw Error('Página inválida.');
  return rpc(db,'catalog_relational_category_history',{p_offset:offset,p_limit:limit});
 }
 if(body.action==='relational-export-page'){
   if(!Number.isSafeInteger(body.version)||!Number.isSafeInteger(body.offset)||body.offset<0||!Number.isSafeInteger(body.limit)||body.limit<1||body.limit>100)throw Error('Lote inválido.');
   return rpc(db,'catalog_relational_export_page',{p_version:body.version,p_offset:body.offset,p_limit:body.limit});
 }
 if(body.action==='relational-photo-page'){
  if(!['admin','owner'].includes(role)||!Number.isSafeInteger(body.offset)||body.offset<0||!Number.isSafeInteger(body.limit)||body.limit<1||body.limit>30||typeof body.pending!=='boolean'||typeof body.search!=='string'||body.search.length>160)throw Error('Página de fotos inválida.');
  return rpc(db,'catalog_relational_photo_page',{p_offset:body.offset,p_limit:body.limit,p_pending:body.pending,p_search:body.search});
 }
 if(body.action==='relational-price-context'){
  if(!Array.isArray(body.codes)||body.codes.length>100||body.codes.some(c=>typeof c!=='string'||!/^[A-Z0-9._/-]{1,40}$/i.test(c)))throw Error('Códigos inválidos.');
  return rpc(db,'catalog_relational_price_context',{p_codes:body.codes});
 }
 if(body.action==='relational-price-batch'){
  if(!requestId(body.batchId)||!Number.isSafeInteger(body.version)||!Array.isArray(body.rows)||body.rows.length<1||body.rows.length>100||body.autoPublish===true||(body.restoresId!=null&&!requestId(body.restoresId)))throw Error('Lote inválido ou publicação desativada na cópia isolada.');
  const batch=await rpc(db,'catalog_relational_price_batch',{p_actor:user.id,p_batch:body.batchId,p_version:body.version,p_changes:body.rows,p_auto:false,p_restores:body.restoresId||null,p_email:user.email||null});
  return {batch};
 }
 if(body.action==='relational-catalog-meta')return rpc(db,'catalog_relational_admin_meta',{});
 if(body.action==='relational-catalog-page'){
   const {offset=0,limit=50,search='',category=null,active=null,sort='name',offers=false}=body;
   if(!Number.isSafeInteger(offset)||offset<0||offset>10000000||!Number.isSafeInteger(limit)||limit<1||limit>50||
      typeof search!=='string'||search.length>160||(category!==null&&(typeof category!=='string'||category.length>160))||
      (active!==null&&typeof active!=='boolean')||typeof offers!=='boolean'||!sorts.has(sort))throw Error('Página inválida.');
   return rpc(db,'catalog_relational_page',{p_scope:'draft',p_offset:offset,p_limit:limit,p_search:search,p_category:category,p_active:active,p_sort:sort,p_offers:offers});
 }
 if(body.action==='relational-catalog-detail'){
   if(!id(body.id))throw Error('Produto inválido.');
   return rpc(db,'catalog_relational_detail',{p_scope:'draft',p_id:body.id});
 }
 if(body.action==='relational-catalog-batch'){
   const {expectedVersion,operations,metadataPatch=null,requestId:rid}=body;
   if(!Number.isSafeInteger(expectedVersion)||!Array.isArray(operations)||operations.length>100||(!operations.length&&!metadataPatch)||!requestId(rid))throw Error('Lote inválido.');
   return rpc(db,'catalog_relational_batch',{p_actor:user.id,p_expected_version:expectedVersion,p_request_id:rid,p_operations:operations,p_metadata_patch:metadataPatch});
 }
 if(body.action==='relational-catalog-write'){
   const {operation,id:productId,expectedRevision,product,requestId:rid}=body;
   if(!['insert','update','delete'].includes(operation)||!requestId(rid)||
      (operation==='insert'&&(productId!==null||expectedRevision!==null))||
      (operation!=='insert'&&(!id(productId)||!Number.isSafeInteger(expectedRevision)||expectedRevision<1))||
      (operation!=='delete'&&(!product||typeof product!=='object'||Array.isArray(product)||'products' in product))||
      (operation==='delete'&&product!==null))throw Error('Produto ou revisão inválidos.');
   return rpc(db,'catalog_relational_write',{p_actor:user.id,p_operation:operation,p_id:productId,p_expected_revision:expectedRevision,p_product:product,p_request_id:rid});
 }
 throw Error('Ação inválida.');
}
