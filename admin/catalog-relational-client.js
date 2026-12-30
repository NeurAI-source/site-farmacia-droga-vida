// One product per write, one bounded page per list. Never accepts a catalog array.
const positiveId=id=>Number.isSafeInteger(id)&&id>=0;
const validRequestId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export function createCatalogClient(action){
 const write=async(operation,id,expectedRevision,product,requestId)=>{
   if(!validRequestId(requestId)||((operation!=='insert')&&(!positiveId(id)||!Number.isSafeInteger(expectedRevision)||expectedRevision<1))||
     (operation!=='delete'&&(!product||typeof product!=='object'||Array.isArray(product)||'products' in product)))throw Error('Produto ou revisão inválidos.');
   return action('relational-catalog-write',{operation,id,expectedRevision,product,requestId});
 };
 return {
   metadata(){return action('relational-catalog-meta');},
   async batch(expectedVersion,operations,metadataPatch,requestId){
     if(!Number.isSafeInteger(expectedVersion)||!Array.isArray(operations)||operations.length>100||(!operations.length&&!metadataPatch)||!validRequestId(requestId))throw Error('Lote inválido.');
     return action('relational-catalog-batch',{expectedVersion,operations,metadataPatch,requestId});
   },
   async page({page=1,limit=50,search='',category=null,active=null,sort='name',offers=false}={}){
     if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(limit)||limit<1||limit>50)throw Error('Página inválida.');
     return action('relational-catalog-page',{offset:(page-1)*limit,limit,search,category,active,sort,...(offers?{offers:true}:{})});
   },
   async detail(id){if(!positiveId(id))throw Error('Produto inválido.');return action('relational-catalog-detail',{id});},
   save(product,expectedRevision,requestId){return write('update',product?.id,expectedRevision,product,requestId);},
   insert(product,requestId){return write('insert',null,null,product,requestId);},
   remove(id,expectedRevision,requestId){return write('delete',id,expectedRevision,null,requestId);}
 };
}
export {debounceCatalogSearch} from '../catalog-relational-utils.js';
