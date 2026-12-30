import {allowedOrigin} from '../cors.js';
const sorts=new Set(['name','brand','category','price','price_desc','discount','createdAt','updatedAt']);
const integer=(s,max=100000000)=>typeof s==='string'&&/^\d{1,9}$/.test(s)&&Number(s)<=max?Number(s):null;
export function createPublicCatalogHandler(db,env){return async req=>{
 const origin=req.headers.get('origin'),allowed=allowedOrigin(env('SITE_ORIGINS')||env('SITE_ORIGIN'),origin);
 const headers={'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Allow-Headers':'apikey, authorization, content-type, x-client-info',...(allowed?{'Access-Control-Allow-Origin':allowed}:{})};
 const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
 if(origin&&!allowed)return response({error:'Origem não autorizada.'},403);
 if(req.method==='OPTIONS')return response({},200);
 if(req.method!=='GET')return response({error:'Método não permitido.'},405);
 const runtime=env('CATALOG_RELATIONAL_RUNTIME_ENABLED')==='true';
 if((!runtime&&env('CATALOG_RELATIONAL_PUBLIC_STAGING_ENABLED')!=='true')||!env('TRIER_STORE_ID'))return response({error:'Catálogo relacional ainda não ativado.'},503);
 const q=new URL(req.url).searchParams,action=q.get('action');
 const rpc=async(name,args)=>{
   const {data,error}=await db.rpc(name,args);
   if(error)throw Error('Não foi possível consultar o catálogo.');
   return data;
 };
 try{
   if(runtime&&await rpc('catalog_relational_runtime_active',{})!==true)return response({error:'Catálogo relacional ainda não ativado.'},503);
   if(action==='meta'){const data=await rpc('catalog_relational_public_meta',{});return data?response(data):response({error:'Catálogo indisponível.'},503);}
   if(action==='detail'){const id=integer(q.get('id'));if(id===null)return response({error:'Produto inválido.'},400);const data=await rpc('catalog_relational_public_detail',{p_id:id,p_store:env('TRIER_STORE_ID')});return data?response(data):response({error:'Produto não encontrado.'},404);}
   if(action!=='page')return response({error:'Ação inválida.'},400);
   const limit=integer(q.get('limit')||'24',50),offset=integer(q.get('offset')||'0',10000000),search=q.get('search')||'';
   const category=q.get('category')||null,subcategory=q.get('subcategory')||null,brand=q.get('brand')||null;
   const min=q.has('min')?integer(q.get('min')):null,max=q.has('max')?integer(q.get('max')):null,sort=q.get('sort')||'brand';
   const ids=q.has('ids')?q.get('ids').split(',').map(x=>integer(x)):null;
   if(limit===null||limit<1||offset===null||search.length>160||
      [category,subcategory,brand].some(x=>x&&x.length>160)||!sorts.has(sort)||
      (q.has('min')&&min===null)||(q.has('max')&&max===null)||(max!==null&&max<(min??0))||
      (ids&&(ids.length>50||ids.some(x=>x===null))))return response({error:'Página inválida.'},400);
   const data=await rpc('catalog_relational_public_page',{p_offset:offset,p_limit:limit,p_search:search,p_category:category,p_subcategory:subcategory,p_brand:brand,p_min:min,p_max:max,p_offers:q.get('offers')==='1',p_featured:q.get('featured')==='1',p_sort:sort,p_ids:ids,p_store:env('TRIER_STORE_ID')});
   return data?response(data):response({error:'Catálogo indisponível.'},503);
 }catch{return response({error:'Não foi possível consultar o catálogo.'},503);}
};}
