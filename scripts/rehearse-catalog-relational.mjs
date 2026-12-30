import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
const actor='11111111-1111-4111-8111-111111111111',outsider='22222222-2222-4222-8222-222222222222';
const phase1=await readFile(new URL('../supabase/migrations/20261230153539_catalog_relational_stage1.sql',import.meta.url),'utf8');
const batchSql=await readFile(new URL('../supabase/migrations/20261230161813_catalog_relational_batches.sql',import.meta.url),'utf8');
const runtimeSql=await readFile(new URL('../supabase/migrations/20261230161323_catalog_relational_trier_cutover_guard.sql',import.meta.url),'utf8');
const publicationsSql=await readFile(new URL('../supabase/migrations/20261230161008_catalog_relational_publications.sql',import.meta.url),'utf8');
const legacyPublication=await readFile(new URL('../supabase/migrations/20261002113649_neurai_auto_publication.sql',import.meta.url),'utf8');
const publicReads=await readFile(new URL('../supabase/migrations/20261230155832_catalog_relational_public_reads.sql',import.meta.url),'utf8');
const phase2=await readFile(new URL('../supabase/migrations/20261230154030_catalog_relational_api_stage2.sql',import.meta.url),'utf8');
const validation=await readFile(new URL('../supabase/migrations/20261014130000_security_hardening.sql',import.meta.url),'utf8');
async function fixture(draft,published,draftVersion,publishedVersion){
 const db=new PGlite({extensions:{pg_trgm}});
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table public.catalog_draft(id int primary key,catalog jsonb not null,version bigint not null);
 create table public.publications(id uuid primary key default gen_random_uuid(),catalog jsonb not null,draft_version bigint not null,status text not null,finished_at timestamptz,created_by uuid,created_at timestamptz default now(),run_id text,dispatch_state text,dispatched_at timestamptz,error_message text);
 create table public.trier_inventory(product_id bigint,variant_id bigint,store_id text,trier_reduced_code text,stock_quantity numeric,availability boolean,external_price_cents bigint,external_regular_price_cents bigint,last_trier_sync_at timestamptz,last_trier_price_sync_at timestamptz,trier_product_id text,ean text,external_name text,external_description text,external_status text,primary key(product_id,variant_id),unique(trier_reduced_code));
 create table public.team_members(user_id uuid primary key,active boolean not null,role text not null);
 insert into public.team_members values('${actor}',true,'editor'),('33333333-3333-4333-8333-333333333333',true,'admin');
 grant select on public.catalog_draft,public.publications,public.team_members,public.trier_inventory to service_role;grant insert,update on public.publications to service_role;`);
 await db.exec(validation.slice(validation.indexOf('create function public.catalog_text'),validation.indexOf('-- Called inside security-definer save_catalog')));
 await db.exec('grant execute on function public.catalog_schema_valid(jsonb),public.catalog_count(jsonb,numeric),public.catalog_text(jsonb,integer) to service_role');

 await db.query('insert into public.catalog_draft values (1,$1,$2)',[draft,draftVersion]);
 await db.query("insert into public.publications(id,catalog,draft_version,status,finished_at) values ('12345678-1234-1234-1234-123456789012',$1,$2,'published',now())",[published,publishedVersion]);
 await db.exec(legacyPublication.slice(legacyPublication.indexOf('-- Only one GitHub request'),legacyPublication.indexOf('revoke all on function public.catalog_request_publication')));
 await db.exec(phase1);await db.exec(phase2);await db.exec(publicReads);await db.exec(publicationsSql);await db.exec(runtimeSql);await db.exec(batchSql);
 await db.exec("create table public.registration_batches(id uuid primary key,actor_id uuid,request jsonb,version bigint,report jsonb);grant select,insert on public.registration_batches to service_role;create table public.price_batches(id uuid primary key,actor_id uuid,actor_label text,created_at timestamptz default now(),before_version bigint,after_version bigint,changes jsonb,request jsonb,auto_publish boolean,publication_id uuid,restores_id uuid unique);grant all on public.price_batches to service_role;");
 for(const file of ['20261230162500_catalog_relational_registration.sql','20261230162800_catalog_relational_prices.sql','20261230163100_catalog_relational_photos.sql','20261230163300_catalog_relational_history_export.sql','20261230163600_catalog_relational_categories.sql','20261230163800_catalog_relational_review.sql','20261230164500_catalog_relational_migration_safety.sql'])await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
 return db;
}
const call=async(db,name,args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') result',args)).rows[0].result;
const bytes=x=>Buffer.byteLength(JSON.stringify(x));
const rows=async(root,name)=>(await readFile(join(root,name+'.ndjson'),'utf8')).split(/\r?\n/).filter(Boolean).map(JSON.parse);
let stage='input',db;
try {
 const root=process.argv[2];assert.ok(root,'Provide local restored tables directory');
 const draftRow=(await rows(root,'catalog_draft')).find(x=>x.id===1);
 const pubRow=(await rows(root,'publications')).filter(x=>x.status==='published').sort((a,b)=>Number(b.draft_version)-Number(a.draft_version)||String(b.finished_at||'').localeCompare(String(a.finished_at||''))||String(b.id).localeCompare(String(a.id)))[0];
 const draft=draftRow.catalog,published=pubRow.catalog,dv=Number(draftRow.version),pv=Number(pubRow.draft_version);
 assert.ok(Array.isArray(draft.products)&&Array.isArray(published.products));
 console.log(JSON.stringify({stage,draftVersion:dv,publishedVersion:pv,draftCount:draft.products.length,publishedCount:published.products.length,draftBytes:bytes(draft),publishedBytes:bytes(published)}));
 stage='schema';db=await fixture(draft,published,dv,pv);
 assert.equal(await call(db,'catalog_relational_runtime_active',[]),false);
 for(const [scope,source,version] of [['draft',draft,dv],['published',published,pv]]) {
  stage='backfill-'+scope;let maxMs=0,total=0,batches=0;
  for(let offset=0;offset<source.products.length;offset+=100){
   const start=performance.now(),n=await call(db,'catalog_relational_backfill',[scope,version,offset,100]);maxMs=Math.max(maxMs,performance.now()-start);
   assert.equal(n,Math.min(100,source.products.length-offset));total+=n;batches++;
  }
  assert.equal(await call(db,'catalog_relational_backfill',[scope,version,0,100]),Math.min(100,source.products.length));
  stage='verify-'+scope;assert.equal(await call(db,'catalog_relational_verify',[scope,version]),true);
  await call(db,'catalog_relational_seal',[scope,version]);
  console.log(JSON.stringify({stage,total,batches,maxBatchMs:Math.round(maxMs),exactEquality:true,imageUrls:source.products.filter(x=>x.imageUrl).length,variants:source.products.reduce((n,x)=>n+(x.variants?.length||0),0)}));
 }
 stage='paged-admin';let seen=new Set(),maxBytes=0,maxMs=0;
 for(let offset=0;offset<draft.products.length;offset+=50){
  const start=performance.now(),p=await call(db,'catalog_relational_page',['draft',offset,50,'',null,null,'name']);maxMs=Math.max(maxMs,performance.now()-start);maxBytes=Math.max(maxBytes,bytes(p));
  assert.equal(p.total,draft.products.length);assert.ok(p.rows.length<=50);for(const row of p.rows){assert.ok(!seen.has(row.id));seen.add(row.id);assert.ok(!('atributos' in row));}
 }
 assert.equal(seen.size,draft.products.length);
 console.log(JSON.stringify({stage,count:seen.size,maxBytes,maxMs:Math.round(maxMs)}));
 stage='paged-public';seen=new Set();maxBytes=0;maxMs=0;
 const active=published.products.filter(x=>x.active).length;
 for(let offset=0;offset<active;offset+=50){
  const start=performance.now(),p=await call(db,'catalog_relational_public_page',[offset,50,'',null,null,null,null,null,false,false,'name',null,'2']);maxMs=Math.max(maxMs,performance.now()-start);
  maxBytes=Math.max(maxBytes,bytes(p));assert.equal(p.total,active);assert.ok(p.rows.length<=50);
  for(const row of p.rows){assert.ok(!seen.has(row.id));seen.add(row.id);assert.ok(!('content' in row));}
 }
 assert.equal(seen.size,active);console.log(JSON.stringify({stage,count:seen.size,maxBytes,maxMs:Math.round(maxMs)}));
 stage='activate-local';await call(db,'catalog_relational_activate',[dv,pv]);assert.equal(await call(db,'catalog_relational_runtime_active',[]),true);
 stage='search-identity';const candidate=draft.products.find(x=>x.shortCode&&String(x.shortCode).match(/^\d+$/));assert.ok(candidate);
 const result=await call(db,'catalog_relational_page',['draft',0,50,String(candidate.shortCode),null,null,'name']);assert.ok(result.rows.some(x=>x.id===candidate.id));
 stage='crud-rollback';await db.exec('begin');const saved=await call(db,'catalog_relational_detail',['draft',candidate.id]);const p=saved.produto;
 const edit=await call(db,'catalog_relational_write',[actor,'update',p.id,saved.revision,{...p,stockQuantity:p.stockQuantity===0?1:0},crypto.randomUUID()]);
 assert.equal(edit.id,p.id);assert.equal(edit.revision,saved.revision+1);
 const sample={...p,shortCode:'',ean:'',variants:[],name:'Produto de teste local',stockQuantity:0};
 const rid=crypto.randomUUID();const inserted=await call(db,'catalog_relational_write',[actor,'insert',null,null,sample,rid]);assert.deepEqual(await call(db,'catalog_relational_write',[actor,'insert',null,null,sample,rid]),inserted);
 await call(db,'catalog_relational_write',[actor,'delete',inserted.id,inserted.revision,null,crypto.randomUUID()]);
 await db.exec('rollback');assert.deepEqual((await call(db,'catalog_relational_detail',['draft',p.id])).produto,p);
 stage='source-preserved';assert.equal((await db.query('select version from public.catalog_draft')).rows[0].version,dv);assert.equal(await call(db,'catalog_relational_verify',['draft',dv]),true);assert.equal(await call(db,'catalog_relational_verify',['published',pv]),true);
 console.log(JSON.stringify({stage,result:'PASS',crudRollback:true,allMigrations:13,sourcePreserved:true,productionAccess:false}));
}catch(e){console.error(JSON.stringify({stage,result:'FAIL',type:e.name,code:e.code||null}));process.exitCode=1;}finally{await db?.close();}
