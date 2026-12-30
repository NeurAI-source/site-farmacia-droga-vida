import { readFile, writeFile, mkdir, cp, appendFile } from 'node:fs/promises';
import { validateCatalog } from '../catalog-validation.js';
import { fetchRelationalSnapshot } from './relational-snapshot.mjs';
const action = process.argv[2];
if (action === 'prepare') {
  await mkdir('supabase/functions/_shared', { recursive: true });
  await cp('product-identities.js', 'supabase/functions/_shared/product-identities.js');
  await cp('catalog-validation.js', 'supabase/functions/_shared/catalog-validation.js');
  await cp('campaign-utils.js', 'supabase/functions/_shared/campaign-utils.js');
  process.exit(0);
}
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, PUBLICATION_ID } = process.env;
if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw Error('Supabase server configuration is missing.');
// Built-in fetch keeps failure reporting available even when npm ci fails.
const headers = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' };
async function request(path, body, extraHeaders = {}) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method: body === undefined ? 'GET' : 'POST', headers: {...headers,...extraHeaders}, ...(body === undefined ? {} : {body:JSON.stringify(body)}), signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error(`Falha no serviço de publicação (HTTP ${response.status}).`);
  const raw = await response.text(); return raw ? JSON.parse(raw) : null;
}
const rpc = (name, body) => request(`rpc/${name}`, body);
if (action === 'seed') {
  const catalog = validateCatalog(JSON.parse(await readFile('catalog.json', 'utf8')));
  await request('catalog_draft?on_conflict=id', { id:1,catalog }, {Prefer:'resolution=ignore-duplicates'});
  console.log('Catálogo inicial preparado; rascunhos existentes preservados.');
} else if (action === 'fetch') {
  let catalog;
  let publicationId = PUBLICATION_ID, snapshotWorker = null, publishedVersion = null;
  if (!publicationId) {
    const claimed = await rpc('catalog_dispatch_claim', { retry_pending: false });
    publicationId = claimed?.id || '';
    if (publicationId && process.env.GITHUB_ENV) await appendFile(process.env.GITHUB_ENV, `PUBLICATION_ID=${publicationId}\n`);
  }
  if (publicationId) {
    snapshotWorker=process.env.GITHUB_RUN_ID;
    catalog = await rpc('catalog_publication_start', { publication_id: publicationId, worker_run: snapshotWorker });
    if (!catalog) {
      if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, 'skip=true\n');
      console.log('Publicação já assumida ou encerrada; execução duplicada ignorada.');
      process.exit(0);
    }
  } else {
    const rows = await request('publications?select=id,draft_version,catalog&status=eq.published&order=draft_version.desc,finished_at.desc.nullslast,id.desc&limit=1');
    publicationId=rows[0]?.id;
    publishedVersion=rows[0]?.draft_version;
    catalog = rows[0]?.catalog || JSON.parse(await readFile('catalog.json', 'utf8'));
  }
  const enabled=process.env.CATALOG_RELATIONAL_PUBLISH_ENABLED==='true';
  // A code-only deployment may be the first relational build. Preserve the
  // already-approved legacy publication (not the newer, unpublished draft).
  // Only the server worker reads that bounded legacy payload during transition.
  const active=(!snapshotWorker||enabled||catalog.relationalSnapshot===true)
    ? await rpc('catalog_relational_runtime_active',{}) : false;
  if(typeof active!=='boolean'||active!==enabled)throw Error('Configuração de publicação relacional não coincide com o banco.');
  if(catalog.relationalSnapshot===true){
    if(!active)throw Error('Publicação relacional ainda não autorizada neste workflow.');
    catalog=await fetchRelationalSnapshot({marker:catalog,publicationId,workerRun:snapshotWorker,rpc});
  }else if(active){
    if(snapshotWorker||!publicationId||!Number.isSafeInteger(publishedVersion)||
      await rpc('catalog_relational_verify',{p_scope:'published',p_expected_version:publishedVersion})!==true)
      throw Error('Cópia publicada anterior não verificada; não publique o rascunho para iniciar o runtime.');
  }
  if(active&&process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,'relational=true\n');
  await writeFile('published-catalog.json', JSON.stringify(validateCatalog(catalog,{relational:active})));
} else if (['published','failed'].includes(action) && PUBLICATION_ID) {
  await rpc('catalog_publication_finish', { publication_id: PUBLICATION_ID, worker_run: process.env.GITHUB_RUN_ID, result_status: action });
} else if (action === 'dispatch-next') {
  const response = await fetch(`${SUPABASE_URL}/functions/v1/admin-api`, {method:'POST',headers:{Authorization:`Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,'Content-Type':'application/json'},body:JSON.stringify({action:'dispatch-next'}),signal:AbortSignal.timeout(30000)});
  if (!response.ok) throw Error('Não foi possível iniciar a próxima publicação; consulte o painel.');
} else if (!['published','failed'].includes(action)) throw Error('Unknown action');
