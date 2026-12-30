// Published catalog reader. Fetch only visible pages and specifically requested
// cart/favorite/detail IDs. Never fetch a complete catalog JSON or contact Trier.
export function createPublicCatalogClient({url,key,fetcher=fetch}){
 const request=async(action,params={},signal)=>{
   if(!url||!key)throw Error('Catálogo relacional indisponível.');
   const query=new URLSearchParams({action});
   for(const [k,v]of Object.entries(params))if(v!==null&&v!==undefined&&v!=='')query.set(k,Array.isArray(v)?v.join(','):String(v));
   const response=await fetcher(url+'/functions/v1/catalog-api?'+query,{headers:{apikey:key},cache:'no-store',signal:signal||AbortSignal.timeout(10000)});
   if(!response.ok){const error=Error(response.status===404?'Produto não encontrado.':'Catálogo temporariamente indisponível.');error.status=response.status;throw error;}
   return response.json();
 };
 const page=async({offset=0,limit=24,search='',category=null,subcategory=null,brand=null,min=null,max=null,offers=false,featured=false,sort='brand',ids=null,signal}={})=>{
   if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>50||(ids&&(!Array.isArray(ids)||ids.length>50)))throw Error('Página inválida.');
   const result=await request('page',{offset,limit,search,category,subcategory,brand,min,max,offers:offers?1:null,featured:featured?1:null,sort,ids},signal);
   if(!result||!Array.isArray(result.rows)||result.rows.length>limit||!Number.isSafeInteger(result.total))throw Error('Resposta inválida do catálogo.');
   return result;
 };
 return {
   metadata:(signal)=>request('meta',{},signal),
   page,
   detail:(id,signal)=>request('detail',{id},signal),
   async byIds(ids,signal){
     const selected=[...new Set(ids.filter(x=>Number.isSafeInteger(x)&&x>=0))],rows=[];
     for(let i=0;i<selected.length;i+=50){const part=selected.slice(i,i+50);if(part.length)rows.push(...(await page({limit:part.length,ids:part,signal})).rows);}
     return rows;
   }
 };
}
