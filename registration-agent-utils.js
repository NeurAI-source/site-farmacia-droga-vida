import {suggestRegistration,findDuplicates} from './registration-utils.js';
export const RELATIONAL_REGISTRATION_SELECTION_LIMIT=250;
export const REGISTRATION_REVIEW_BATCH=30;
const validCount=(n,relational)=>relational?Number.isSafeInteger(n)&&n>=1&&n<=RELATIONAL_REGISTRATION_SELECTION_LIMIT:[10,30,50,100].includes(n);
export function parseRegistrationCommand(text,count=30,{relational=false}={}){
 const s=String(text||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
 const numbers=s.match(/\b\d+\b/g)||[];if(numbers.length>1)throw Error('Informe uma quantidade por operação.');
 const amount=numbers.length?Number(numbers[0]):Number(count);if(!validCount(amount,relational))throw Error(relational?'Escolha de 1 a 250 produtos.':'Escolha 10, 30, 50 ou 100 produtos.');
 if(/foto|imagem/.test(s)&&/localiz|encontr|busc/.test(s))return {action:'photos',count:amount};
 if(/import|prepar|busc/.test(s)&&/produto|perfumaria/.test(s))return {action:'products',count:amount};
 throw Error('Use “Preparar 50 produtos de perfumaria” ou “Localizar fotos dos produtos pendentes”.');
}
export function isPerfumery(row,categories){
 const s=suggestRegistration(row,categories),cat=String(s.category).toLowerCase();
 if(/medic|anticoncep|antibiot|psicotrop|formula|suplement|vitamina/i.test([row.name,s.subcategory,row.group].join(' ')))return false;
 return cat==='perfumaria e cuidados pessoais'||/cabelos|beleza|higiene|cosmet/.test(cat)||/infantil/i.test(cat)&&/fralda|higiene|chupeta|mamadeira|colonia|talco|hidratante/i.test(s.subcategory);
}
export async function collectAgentProducts({count,catalog,lookup,lookupContext=null,onProgress=()=>{},cancelled=()=>false}){
 if(!validCount(count,!!lookupContext))throw Error('Quantidade inválida.');
 const rows=[],seen=new Set();let offset=0,scanned=0,duplicates=0,excluded=0,pages=0;
 while(rows.length<count&&scanned<2000&&pages++<40){
  if(cancelled())return {rows,scanned,duplicates,excluded,cancelled:true};
  const page=await lookup({mode:'browse',query:'',offset,activeOnly:true});if(page.stale)throw Error('A Trier retornou cache antigo. Tente novamente antes de importar.');
  if(!Array.isArray(page.rows)||!Number.isSafeInteger(page.nextOffset)||page.nextOffset<offset)throw Error('Paginação inválida da Trier.');
  if(page.rows.length>50)throw Error('Página maior que o limite da integração.');
  const foundContexts=[];
  if(lookupContext){for(let i=0;i<page.rows.length;i+=30){if(cancelled())return {rows,scanned,duplicates,excluded,cancelled:true};foundContexts.push(await lookupContext(page.rows.slice(i,i+30)));}}
  for(const [index,r] of page.rows.entries()){scanned++;if(!r.shortCode||seen.has(r.shortCode))continue;seen.add(r.shortCode);if(!r.active||!isPerfumery(r,catalog.categories)){excluded++;continue;}if(findDuplicates({...r,trier:{id:r.externalId||r.shortCode}},lookupContext?foundContexts[Math.floor(index/30)].products:catalog.products).some(d=>d.exact)){duplicates++;continue;}rows.push(r);if(rows.length===count||scanned===2000)break;}
  onProgress({scanned,found:rows.length,duplicates,excluded});
  if(!page.hasMore)break;if(page.nextOffset<=offset)throw Error('A paginação não avançou.');offset=page.nextOffset;
 }
 return {rows,scanned,duplicates,excluded,cancelled:cancelled()};
}
