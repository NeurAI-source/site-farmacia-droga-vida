// Server-only reconstruction for deployment assets. The browser never fetches
// the complete file in a relational build.
import {validateCatalog,RELATIONAL_CATALOG_MAX_PRODUCTS} from '../catalog-validation.js';
export async function fetchRelationalSnapshot({marker,publicationId,workerRun=null,rpc}){
 if(marker?.relationalSnapshot!==true||!Number.isSafeInteger(marker.snapshotCount)||marker.snapshotCount<0||marker.snapshotCount>RELATIONAL_CATALOG_MAX_PRODUCTS||!publicationId)throw Error('Snapshot relacional inválido.');
 const products=[],seen=new Set();let revision;
 for(let offset=0;offset<marker.snapshotCount;){
   const result=await rpc('catalog_relational_snapshot_page',{p_publication:publicationId,p_worker_run:workerRun,p_offset:offset,p_limit:100});
   if(!result||result.total!==marker.snapshotCount||!Array.isArray(result.rows)||result.rows.length<1||result.rows.length>Math.min(100,marker.snapshotCount-offset))throw Error('Snapshot incompleto.');
   if(result.rows.length!==Math.min(100,marker.snapshotCount-offset)&&(result.byteLimited!==true||result.nextOffset!==offset+result.rows.length))throw Error('Snapshot incompleto.');
   if(result.nextOffset!=null&&result.nextOffset!==offset+result.rows.length)throw Error('Snapshot incompleto.');
   if(!Number.isSafeInteger(result.revision)||(revision!==undefined&&result.revision!==revision))throw Error('Versão do snapshot mudou.');
   revision=result.revision;
   for(const row of result.rows){
     if(row.position!==products.length||!Number.isSafeInteger(row.id)||row.id!==row.product?.id||seen.has(row.id))throw Error('Produto inválido ou duplicado no snapshot.');
     seen.add(row.id);products.push(row.product);
   }
   offset+=result.rows.length;
 }
 const {relationalSnapshot:_marker,snapshotCount:_count,...metadata}=marker;
 return validateCatalog({...metadata,products},{relational:true});
}
