// Creates only the staged relational copy. No legacy writes or publication.
// Credentials belong in the environment, never in command-line arguments.
import { pathToFileURL } from 'node:url';
export async function runBackfill({scope,version,total,delay=150,rpc}) {
  if(!['draft','published'].includes(scope)||!Number.isSafeInteger(version)||version<1||!Number.isSafeInteger(total)||total<0||typeof rpc!=='function')throw Error('Parâmetros inválidos.');
  for(let offset=0;offset<total;offset+=100){
    const actual=await rpc('catalog_relational_backfill',{p_scope:scope,p_expected_version:version,p_offset:offset,p_limit:100});
    if(actual!==Math.min(100,total-offset))throw Error('Lote incompleto no offset '+offset+'. Pare e confira a versão.');
    if(offset+100<total&&delay>0)await new Promise(resolve=>setTimeout(resolve,delay));
  }
  if(await rpc('catalog_relational_verify',{p_scope:scope,p_expected_version:version})!==true)throw Error('Falha de verificação. Não ative a cópia.');
  return total;
}
async function main(){
 const [scope,version,total,confirmation]=process.argv.slice(2);
 if(confirmation!=='--confirm-stage-only')throw Error('Uso: node scripts/catalog-relational-backfill.mjs draft|published VERSAO TOTAL --confirm-stage-only');
 const url=process.env.SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!url||!key||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url))throw Error('Configure URL e SERVICE_ROLE_KEY somente no ambiente seguro.');
 const rpc=async(name,body)=>{
   const response=await fetch(url+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
   if(!response.ok)throw Error('RPC '+name+' retornou HTTP '+response.status+'; interrupção segura. Consulte o SQL Editor, sem expor credenciais.');
   return response.json();
 };
 const count=await runBackfill({scope,version:Number(version),total:Number(total),rpc});
 console.log('Cópia '+scope+': '+count+' produtos, verificação exata aprovada. Origem preservada; cópia não ativada.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(error.message);process.exitCode=1;});
