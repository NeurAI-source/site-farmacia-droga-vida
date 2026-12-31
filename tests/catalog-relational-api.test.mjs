import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
const actor='11111111-1111-4111-8111-111111111111',outsider='22222222-2222-4222-8222-222222222222';
const base=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url)));
const products=Array.from({length:80},(_,i)=>({...base.products[0],id:i+1,name:'Produto '+String(i+1).padStart(3,'0'),shortCode:String(i+1),ean:String(7890000000000+i+1),active:i!==1,createdAt:'2026-12-01T12:00:00.000Z',updatedAt:'2026-12-01T12:00:00.000Z',content:{description:'texto grande '.repeat(120)},variants:i===0?[{id:1000001,productId:1,shortCode:'999999',ean:'7891000000001',size:'M',packageQuantity:1,stockQuantity:2}]:[]}));
const draft={...base,products};
const published={...base,products:products.slice(0,60).map(p=>({...p,name:'Publicado '+p.id}))};
const phase1=await readFile(new URL('../supabase/migrations/20261230153539_catalog_relational_stage1.sql',import.meta.url),'utf8');
const batchSql=await readFile(new URL('../supabase/migrations/20261230161813_catalog_relational_batches.sql',import.meta.url),'utf8');
const runtimeSql=await readFile(new URL('../supabase/migrations/20261230161323_catalog_relational_trier_cutover_guard.sql',import.meta.url),'utf8');
const publicationsSql=await readFile(new URL('../supabase/migrations/20261230161008_catalog_relational_publications.sql',import.meta.url),'utf8');
const legacyPublication=await readFile(new URL('../supabase/migrations/20261002113649_neurai_auto_publication.sql',import.meta.url),'utf8');
const publicReads=await readFile(new URL('../supabase/migrations/20261230155832_catalog_relational_public_reads.sql',import.meta.url),'utf8');
const phase2=await readFile(new URL('../supabase/migrations/20261230154030_catalog_relational_api_stage2.sql',import.meta.url),'utf8');
const validation=await readFile(new URL('../supabase/migrations/20261014130000_security_hardening.sql',import.meta.url),'utf8');
async function fixture(){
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
 await db.query('insert into public.catalog_draft values (1,$1,1551)',[draft]);
 await db.query("insert into public.publications(id,catalog,draft_version,status,finished_at) values ('12345678-1234-1234-1234-123456789012',$1,1548,'published',now())",[published]);
 await db.exec(legacyPublication.slice(legacyPublication.indexOf('-- Only one GitHub request'),legacyPublication.indexOf('revoke all on function public.catalog_request_publication')));
 await db.exec(phase1);await db.exec(phase2);await db.exec(publicReads);await db.exec(publicationsSql);await db.exec(runtimeSql);await db.exec(batchSql);
 await db.query("select public.catalog_relational_backfill('draft',1551,0,100)");
 await db.query("select public.catalog_relational_backfill('published',1548,0,100)");
 return db;
}
const call=async(db,name,args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') result',args)).rows[0].result;
test('paged reads use light columns, stable ordering and indexed variant identity search',async()=>{
 const db=await fixture();try{
 const p=await call(db,'catalog_relational_page',['draft',0,50,'',null,null,'name']);
 assert.equal(p.total,80);assert.equal(p.rows.length,50); assert.equal(p.rows[0].nome,'Produto 001');assert.equal(p.rows[0].variant_count,1);assert.ok(!('atributos' in p.rows[0])&&!('content' in p.rows[0]));
 const stats=await call(db,'catalog_relational_admin_meta',[]);assert.equal(stats.total,80);assert.equal(stats.active,79);assert.equal(stats.metadata.categories.length,base.categories.length);assert.equal(stats.recent.length,5);assert.ok(!('products' in stats.metadata));
 const next=await call(db,'catalog_relational_page',['draft',50,50,'',null,null,'name']);assert.equal(next.rows.length,30);assert.equal(new Set([...p.rows,...next.rows].map(x=>x.id)).size,80);
 const hit=await call(db,'catalog_relational_page',['draft',0,20,'999999',null,null,'name']);assert.equal(hit.total,1);assert.equal(hit.rows[0].id,1);
 const padded=await call(db,'catalog_relational_page',['draft',0,20,'000999999',null,null,'name']);assert.equal(padded.total,1);assert.equal(padded.rows[0].id,1);
 const pub=await call(db,'catalog_relational_page',['published',0,50,'',null,null,'name']);assert.equal(pub.total,59);assert.ok(pub.rows.every(p=>p.ativo&&p.nome.startsWith('Publicado')));
 await assert.rejects(()=>call(db,'catalog_relational_page',['draft',0,100,'',null,null,'name']),/pagina/i);
 }finally{await db.close();}
});
test('atomic product write with revision, identity guard, audit, role and no mutation of original or publication',async()=>{
 const db=await fixture();try{
 await db.exec('set role service_role');
 const p=products[0];
 const requestId=crypto.randomUUID();
 await assert.rejects(()=>call(db,'catalog_relational_write',[actor,'update',1,1,{...p,name:'Editado'},requestId]),/copiar|selad|prepar/i);
 await call(db,'catalog_relational_seal',['draft',1551]);
 await assert.rejects(()=>call(db,'catalog_relational_write',[outsider,'update',1,1,p,crypto.randomUUID()]),/autorizado/i);
 const changed=await call(db,'catalog_relational_write',[actor,'update',1,1,{...p,name:'Editado'},requestId]);assert.equal(changed.id,1);assert.equal(changed.revision,2);
 assert.deepEqual(await call(db,'catalog_relational_write',[actor,'update',1,1,{...p,name:'Editado'},requestId]),changed);
 await assert.rejects(()=>call(db,'catalog_relational_write',[actor,'update',1,2,{...p,name:'Outra alteração'},requestId]),/utilizado/i);
 await assert.rejects(()=>call(db,'catalog_relational_write',[actor,'update',1,1,p,crypto.randomUUID()]),/conflito/i);
 await assert.rejects(()=>call(db,'catalog_relational_write',[actor,'update',1,2,{...p,ean:products[1].ean},crypto.randomUUID()]),/identificador/i);
 await assert.rejects(()=>call(db,'catalog_relational_write',[actor,'update',1,2,{...p,priceCents:-1},crypto.randomUUID()]),/inválido/i);
 const inserted=await call(db,'catalog_relational_write',[actor,'insert',null,null,{...products[2],shortCode:'888888',ean:'7899000000000'},crypto.randomUUID()]);assert.equal(inserted.id,81);
 const removed=await call(db,'catalog_relational_write',[actor,'delete',81,1,null,crypto.randomUUID()]);assert.equal(removed.id,81);assert.equal(removed.deleted,true);
 assert.equal((await db.query('select count(*) n from public.catalog_relational_history')).rows[0].n,3);
 assert.equal((await call(db,'catalog_relational_detail',['draft',1])).produto.name,'Editado');
 assert.equal((await call(db,'catalog_relational_detail',['published',1])).produto.name,'Publicado 1');
 assert.deepEqual((await db.query('select catalog from public.catalog_draft')).rows[0].catalog,draft);
 assert.deepEqual((await db.query('select catalog from public.publications')).rows[0].catalog,published);
 await assert.rejects(()=>call(db,'catalog_relational_backfill',['draft',1551,0,100]),/selad/i);
 await db.exec('reset role;set role anon');await assert.rejects(()=>call(db,'catalog_relational_page',['draft',0,20,'',null,null,'name']),/permission denied/);
 }finally{await db.close();}
});

test('public reads are sealed, paginated, publish-only and apply only matching fresh Trier cache',async()=>{
 const db=await fixture();try{
 await assert.rejects(()=>call(db,'catalog_relational_public_page',[0,20,'',null,null,null,null,null,false,false,'name',null,'2']),/publicada|selad/i);
 await call(db,'catalog_relational_seal',['published',1548]);
 await db.exec("insert into public.trier_inventory(product_id,variant_id,store_id,trier_reduced_code,stock_quantity,availability,external_price_cents,external_regular_price_cents,last_trier_sync_at) values (1,1000001,'2','999999',5,true,123,999,now()),(3,0,'2','WRONG',5,true,1,999,now()),(4,0,'2','4',5,true,2,999,now()-interval '2 hours')");
 const page=await call(db,'catalog_relational_public_page',[0,20,'',null,null,null,null,null,false,false,'price',null,'2']);
 assert.equal(page.total,59);assert.equal(page.rows.length,20);assert.equal(page.rows[0].id,1);assert.equal(page.rows[0].variants[0].priceCents,123);assert.equal(page.rows[0].variants[0].stockQuantity,5);
 assert.ok(!('content' in page.rows[0])&&!('unknownField' in page.rows[0])&&!('trier' in page.rows[0]));
 const exact=await call(db,'catalog_relational_public_page',[0,20,'',null,null,null,null,null,false,false,'name',[2,3,4,80],'2']);assert.deepEqual(exact.rows.map(x=>x.id),[3,4]);assert.notEqual(exact.rows[0].priceCents,1);assert.notEqual(exact.rows[1].priceCents,2);
 const detail=await call(db,'catalog_relational_public_detail',[1,'2']);assert.equal(detail.name,'Publicado 1');assert.ok(!('trier' in detail));
 assert.equal(await call(db,'catalog_relational_public_detail',[2,'2']),null);
 const meta=await call(db,'catalog_relational_public_meta',[]);assert.equal(meta.total,59);assert.deepEqual(meta.categories,base.categories);
 await db.exec('set role anon');await assert.rejects(()=>call(db,'catalog_relational_public_detail',[1,'2']),/permission denied/);
 }finally{await db.close();}
});

test('relational publication freezes per-product snapshot, pages worker, promotes atomically only for correct run',async()=>{
 const db=await fixture();const admin='33333333-3333-4333-8333-333333333333';
 try{
 await call(db,'catalog_relational_seal',['draft',1551]);await call(db,'catalog_relational_seal',['published',1548]);
 await assert.rejects(()=>call(db,'catalog_request_relational_publication',[actor,1551]),/administradores/i);
 const id=await call(db,'catalog_request_relational_publication',[admin,1551]);
 assert.equal(await call(db,'catalog_request_relational_publication',[admin,1551]),id);
 const marker=(await db.query('select catalog from public.publications where id=$1',[id])).rows[0].catalog;
 assert.equal(marker.relationalSnapshot,true);assert.deepEqual(marker.products,[]);
 await call(db,'catalog_relational_write',[actor,'update',1,1,{...products[0],name:'Alterado depois da solicitação'},crypto.randomUUID()]);
 assert.equal((await call(db,'catalog_dispatch_claim',[false])).id,id);
 const claimed=await call(db,'catalog_publication_start',[id,'123']);assert.equal(claimed.relationalSnapshot,true);
 await assert.rejects(()=>call(db,'catalog_relational_snapshot_page',[id,'999',0,20]),/execu/i);
 const page=await call(db,'catalog_relational_snapshot_page',[id,'123',0,20]);assert.equal(page.total,80);assert.equal(page.rows.length,20);assert.equal(page.rows[0].product.name,'Produto 001');
 await assert.rejects(()=>call(db,'catalog_relational_snapshot_page',[id,'123',0,101]),/lote|página/i);
 assert.equal((await call(db,'catalog_relational_public_detail',[1,'2'])).name,'Publicado 1');
 await call(db,'catalog_publication_finish',[id,'999','published']);assert.equal((await call(db,'catalog_relational_public_detail',[1,'2'])).name,'Publicado 1');
 await call(db,'catalog_publication_finish',[id,'123','published']);
 assert.equal((await call(db,'catalog_relational_public_detail',[1,'2'])).name,'Produto 001');
 assert.equal((await call(db,'catalog_relational_detail',['draft',1])).produto.name,'Alterado depois da solicitação');
 assert.equal((await call(db,'catalog_relational_public_meta',[])).version,1551);
 assert.equal((await call(db,'catalog_relational_snapshot_page',[id,null,60,20])).rows.length,20);
 assert.deepEqual((await db.query("select catalog from public.publications where id='12345678-1234-1234-1234-123456789012'")).rows[0].catalog,published);
 assert.deepEqual((await db.query('select catalog from public.catalog_draft')).rows[0].catalog,draft);
 const failed=await call(db,'catalog_request_relational_publication',[admin,1552]);
 await call(db,'catalog_dispatch_claim',[false]);await call(db,'catalog_publication_start',[failed,'124']);await call(db,'catalog_publication_finish',[failed,'124','failed']);
 assert.equal((await call(db,'catalog_relational_public_detail',[1,'2'])).name,'Produto 001');
 await call(db,'catalog_retry_publication',[admin,failed]);assert.equal((await db.query('select status from public.publications where id=$1',[failed])).rows[0].status,'queued');
 }finally{await db.close();}
});

test('runtime defaults off; after an isolated cutover Trier uses row IDs and legacy writers fail closed',async()=>{
 const db=await fixture();try{
 assert.equal(await call(db,'catalog_relational_runtime_active',[]),false);
 assert.equal(await call(db,'catalog_has_inventory_identity',[1,1000001]),true);
 await call(db,'catalog_relational_seal',['draft',1551]);await call(db,'catalog_relational_seal',['published',1548]);
 await call(db,'catalog_relational_write',[actor,'delete',80,1,null,crypto.randomUUID()]);
 assert.equal(await call(db,'catalog_has_inventory_identity',[80,0]),true); // legacy until cutover
 await assert.rejects(()=>call(db,'catalog_relational_activate',[1551,1548]),/cópia|versão/i);
 await db.exec("update public.catalog_relational_runtime set enabled=true where id=1"); // test-only switch; real activation fails against modified copy
 assert.equal(await call(db,'catalog_has_inventory_identity',[80,0]),false);
 assert.equal(await call(db,'catalog_has_inventory_identity',[1,1000001]),true);
 assert.equal(await call(db,'catalog_has_inventory_identity',[1,123]),false);
 await assert.rejects(()=>db.exec("update public.catalog_draft set catalog=catalog where id=1"),/legado/i);
 await db.exec("insert into public.trier_inventory(product_id,variant_id,store_id,trier_reduced_code) values(999,0,'2','999999')");
 await call(db,'trier_refresh_bindings',['2']);
 const row=(await db.query("select product_id,variant_id from public.trier_inventory where trier_reduced_code='999999'")).rows[0];
 assert.deepEqual(row,{product_id:1,variant_id:1000001});
 assert.equal((await db.query("select count(*) n from public.trier_inventory where product_id=80")).rows[0].n,0);
 }finally{await db.close();}
});

test('cutover requires exact current versions and no staging edits; activation is SQL-owner-only',async()=>{
 const db=await fixture();try{
 await db.exec('set role service_role');await assert.rejects(()=>call(db,'catalog_relational_activate',[1551,1548]),/permission denied/);await db.exec('reset role');
 await assert.rejects(()=>call(db,'catalog_relational_activate',[1550,1548]),/cópia|versão/i);
 await call(db,'catalog_relational_activate',[1551,1548]);assert.equal(await call(db,'catalog_relational_runtime_active',[]),true);
 await assert.rejects(()=>db.exec("update public.catalog_draft set catalog=catalog where id=1"),/legado/i);
 assert.deepEqual((await db.query('select catalog from public.catalog_draft')).rows[0].catalog,draft);
 }finally{await db.close();}
});

test('bounded batch writes are atomic, idempotent, patch only selected IDs and preserve metadata',async()=>{
 const db=await fixture();try{
 await call(db,'catalog_relational_seal',['draft',1551]);
 const rid=crypto.randomUUID(),ops=[{operation:'patch',id:1,expectedRevision:1,patch:{active:false}},{operation:'patch',id:3,expectedRevision:1,patch:{brand:'Marca revisada'}}];
 const result=await call(db,'catalog_relational_batch',[actor,1551,rid,ops,{expandedProductPage:false}]);
 assert.equal(result.results.length,2);assert.deepEqual(await call(db,'catalog_relational_batch',[actor,1551,rid,ops,{expandedProductPage:false}]),result);
 assert.equal((await call(db,'catalog_relational_detail',['draft',1])).produto.active,false);
 assert.equal((await call(db,'catalog_relational_detail',['draft',3])).produto.brand,'Marca revisada');
 assert.deepEqual((await call(db,'catalog_relational_detail',['draft',2])).produto,products[1]);
 await assert.rejects(()=>call(db,'catalog_relational_batch',[actor,result.version,crypto.randomUUID(),[{operation:'patch',id:4,expectedRevision:1,patch:{active:false}},{operation:'patch',id:5,expectedRevision:1,patch:{priceCents:-1}}],null]),/inválido/i);
 assert.deepEqual((await call(db,'catalog_relational_detail',['draft',4])).produto,products[3]);
 await assert.rejects(()=>call(db,'catalog_relational_batch',[actor,result.version,crypto.randomUUID(),Array(101).fill(ops[0]),null]),/lote/i);
 assert.equal((await call(db,'catalog_relational_admin_meta',[])).metadata.expandedProductPage,false);
 }finally{await db.close();}
});

test('registration context is bounded, canonical identity and similar name search, atomic receipt',async()=>{
 const db=await fixture();try{
 await db.exec("create table public.registration_batches(id uuid primary key,actor_id uuid,request jsonb,version bigint,report jsonb);grant select,insert on public.registration_batches to service_role;");
 await db.exec(await readFile(new URL('../supabase/migrations/20261230162500_catalog_relational_registration.sql',import.meta.url),'utf8'));
 await call(db,'catalog_relational_seal',['draft',1551]);
 await db.exec(`update public.team_members set role='admin' where user_id='${actor}'`);
 await db.exec('set role service_role');
 const context=await call(db,'catalog_relational_registration_context',[[{name:'Produto 002',shortCode:'000999999',ean:'',trier:{id:'external'}}],[7]]);
 assert.ok(context.rows.some(r=>r.produto.id===1));assert.ok(context.rows.some(r=>r.produto.id===2));assert.ok(context.rows.some(r=>r.produto.id===7));assert.ok(context.rows.length<10);
 assert.equal(context.nextId,81);assert.equal(context.nextVariantId,1000002);
 const rid=crypto.randomUUID(),p={...products[2],id:81,shortCode:'888888',ean:'7899000000000'},request={action:'relational-registration-commit',choices:[{code:'888888'}]};
 const args=[actor,1551,rid,[{operation:'insert',id:null,expectedRevision:null,product:p}],null,request,[{code:'888888',status:'created',productId:81}]];
 const saved=await call(db,'catalog_relational_registration_commit',args);assert.equal(saved.version,1552);assert.deepEqual(await call(db,'catalog_relational_registration_commit',args),saved);
 assert.equal((await call(db,'catalog_relational_detail',['draft',81])).produto.imageUrl,p.imageUrl);
 await assert.rejects(()=>call(db,'catalog_relational_registration_commit',[actor,1552,crypto.randomUUID(),[{operation:'insert',id:null,expectedRevision:null,product:{...p,id:82,shortCode:'888889',ean:'7899000000001'}}],null,request,[{code:'888889',status:'created',productId:999}]]),/relatório/i);
 assert.equal(await call(db,'catalog_relational_detail',['draft',82]),null);
 await db.exec('set role authenticated');await assert.rejects(()=>call(db,'catalog_relational_registration_context',[[],[]]),/permission denied/);
 }finally{await db.close();}
});

test('relational price review/reversal uses exact raw identity, groups variants, preserves original data',async()=>{
 const db=await fixture();try{
 await db.exec("create table public.price_batches(id uuid primary key,actor_id uuid,actor_label text,created_at timestamptz default now(),before_version bigint,after_version bigint,changes jsonb,request jsonb,auto_publish boolean,publication_id uuid,restores_id uuid unique);grant all on public.price_batches to service_role;");
 await db.exec(await readFile(new URL('../supabase/migrations/20261230162800_catalog_relational_prices.sql',import.meta.url),'utf8'));
 await call(db,'catalog_relational_seal',['draft',1551]);await db.exec('set role service_role');
 const ctx=await call(db,'catalog_relational_price_context',[['999999','3','0003']]);assert.deepEqual(ctx.products.map(p=>p.id),[1,3]);assert.ok(!('content' in ctx.products[0]));
 const id=crypto.randomUUID(),inputs=[{code:'999999',productId:1,variantId:1000001,previousCents:products[0].priceCents,priceCents:555},{code:'3',productId:3,variantId:null,previousCents:products[2].priceCents,priceCents:666}];
 const args=[actor,id,1551,inputs,false,null,'editor@example.test'];
 const r=await call(db,'catalog_relational_price_batch',args);assert.equal(r.after_version,1553);assert.equal(r.changes.length,2);assert.deepEqual(await call(db,'catalog_relational_price_batch',args),r);
 assert.equal((await call(db,'catalog_relational_detail',['draft',1])).produto.variants[0].priceCents,555);
 assert.equal((await call(db,'catalog_relational_detail',['draft',3])).produto.content.description,products[2].content.description);
 const invalid=inputs.map(x=>({...x,previousCents:x.priceCents,priceCents:x.previousCents}));invalid[1].code='0003';
 await assert.rejects(()=>call(db,'catalog_relational_price_batch',[actor,crypto.randomUUID(),1553,invalid,false,id,null]),/Código/i);
 invalid[1].code='3';
 const restored=await call(db,'catalog_relational_price_batch',[actor,crypto.randomUUID(),1553,invalid,false,id,null]);assert.equal(restored.after_version,1555);
 assert.equal((await call(db,'catalog_relational_detail',['draft',3])).produto.priceCents,products[2].priceCents);
 await assert.rejects(()=>call(db,'catalog_relational_price_batch',[actor,crypto.randomUUID(),1555,inputs,true,null,null]),/administradores/i);
 assert.deepEqual((await db.query('select catalog from public.catalog_draft')).rows[0].catalog,draft);
 }finally{await db.close();}
});

test('photo queue pages only matching products and keeps photo identities/URLs',async()=>{
 const db=await fixture();try{
 await db.exec(await readFile(new URL('../supabase/migrations/20261230163100_catalog_relational_photos.sql',import.meta.url),'utf8'));
 await call(db,'catalog_relational_seal',['draft',1551]);
 await db.exec('set role service_role');
 const page=await call(db,'catalog_relational_photo_page',[0,30,false,'']);
 assert.equal(page.total,80);assert.equal(page.rows.length,30);assert.ok(!('content' in page.rows[0].produto));
 assert.equal(page.rows[0].produto.imageUrl,products[0].imageUrl);assert.equal(page.rows[0].produto.variants[0].shortCode,'999999');
 const hit=await call(db,'catalog_relational_photo_page',[0,30,false,'999999']);assert.equal(hit.total,1);
 assert.ok((await call(db,'catalog_relational_photo_page',[0,30,true,''])).rows.some(r=>r.produto.id===1));
 await assert.rejects(()=>call(db,'catalog_relational_photo_page',[0,31,false,'']),/Pagin/i);
 await db.exec('set role authenticated');await assert.rejects(()=>call(db,'catalog_relational_photo_page',[0,30,false,'']),/permission denied/);
 }finally{await db.close();}
});

test('publication review pages products and removed/changed rows; explicit export is revision pinned',async()=>{
 const db=await fixture();try{
 await db.exec(await readFile(new URL('../supabase/migrations/20261230163300_catalog_relational_history_export.sql',import.meta.url),'utf8'));
 await call(db,'catalog_relational_seal',['draft',1551]);await call(db,'catalog_relational_seal',['published',1548]);
 const admin='33333333-3333-4333-8333-333333333333',id=await call(db,'catalog_request_relational_publication',[admin,1551]);
 const review=await call(db,'catalog_relational_publication_review',[id,0,0,10]);assert.equal(review.total,80);assert.equal(review.products.length,10);assert.equal(review.changeTotal,80);assert.equal(review.changes.length,10);assert.equal(review.baselineVersion,1548);
 const last=await call(db,'catalog_relational_publication_review',[id,70,70,10]);assert.equal(last.products.length,10);assert.equal(last.changes.length,10);assert.ok(last.changes.every(c=>c.before===null&&c.after));
 const legacy=await call(db,'catalog_relational_publication_review',['12345678-1234-1234-1234-123456789012',0,0,10]);assert.equal(legacy.total,60);assert.equal(legacy.baselineVersion,null);
 const exp=await call(db,'catalog_relational_export_page',[1551,0,50]);assert.equal(exp.total,80);assert.equal(exp.rows.length,50);assert.deepEqual(exp.rows[0],products[0]);
 const next=await call(db,'catalog_relational_export_page',[1551,exp.nextOffset,50]);assert.equal(next.rows.length,30);
 await call(db,'catalog_relational_write',[actor,'update',3,1,{...products[2],name:'Alterado'},crypto.randomUUID()]);
 await assert.rejects(()=>call(db,'catalog_relational_export_page',[1551,50,50]),/Conflito/i);
 }finally{await db.close();}
});

test('category metadata changes reject removal of referenced category/subcategory; pages preserve locked choices',async()=>{
 const db=await fixture();try{
 await db.exec(await readFile(new URL('../supabase/migrations/20261230163600_catalog_relational_categories.sql',import.meta.url),'utf8'));
 await call(db,'catalog_relational_seal',['draft',1551]);
 const category=products[0].category,cat=base.categories.find(c=>c.name===category);
 const meta=await call(db,'catalog_relational_admin_meta',[]);
 const p=await call(db,'catalog_relational_category_page',[0,30,category,false]);assert.equal(p.total,80);assert.equal(p.rows.length,30);assert.ok(!('content' in p.rows[0].produto));
 await assert.rejects(()=>call(db,'catalog_relational_batch',[actor,1551,crypto.randomUUID(),[],{categories:meta.metadata.categories.filter(c=>c.name!==category)}]),/categoria/i);
 const newCat={...cat,id:99999,name:'Novo departamento'};
 const add=await call(db,'catalog_relational_batch',[actor,1551,crypto.randomUUID(),[],{categories:[...meta.metadata.categories,newCat]}]);
 const move=await call(db,'catalog_relational_batch',[actor,add.version,crypto.randomUUID(),p.rows.map(r=>({operation:'patch',id:r.produto.id,expectedRevision:r.revision,patch:{category:newCat.name,classification:{locked:true,source:'manual'}}})),null]);
 const left=await call(db,'catalog_relational_category_page',[0,30,category,false]);assert.equal(left.total,50);
 const hist=await call(db,'catalog_relational_category_history',[0,20]);assert.equal(hist.rows.length,20);assert.equal(hist.rows[0].after.category,newCat.name);
 assert.equal((await call(db,'catalog_relational_detail',['draft',1])).produto.imageUrl,products[0].imageUrl);
 }finally{await db.close();}
});

test('review pages return only selected products and store-2 cache; history details by ID',async()=>{
 const db=await fixture();try{
 await db.exec(await readFile(new URL('../supabase/migrations/20261230163800_catalog_relational_review.sql',import.meta.url),'utf8'));
 await call(db,'catalog_relational_seal',['draft',1551]);
 await db.exec("insert into public.trier_inventory(product_id,variant_id,store_id,trier_reduced_code,stock_quantity) values (1,1000001,'2','999999',1),(20,0,'2','20',10),(2,0,'1','2',9)");
 const r=await call(db,'catalog_relational_review_page',[0,10]);assert.equal(r.total,80);assert.equal(r.rows.length,10);assert.deepEqual(r.inventory.map(v=>v.product_id),[1]);assert.equal(r.version,1551);
 await call(db,'catalog_relational_write',[actor,'update',1,1,{...products[0],name:'Revisto'},crypto.randomUUID()]);
 const hist=await call(db,'catalog_relational_registration_history_page',[0,20]);assert.equal(hist.rows.length,1);assert.ok(!('after_product' in hist.rows[0]));
 const detail=await call(db,'catalog_relational_registration_history_detail',[hist.rows[0].id]);assert.equal(detail.after_product.name,'Revisto');assert.equal(detail.before_product.imageUrl,products[0].imageUrl);
 }finally{await db.close();}
});

test('only SQL owner can reset a stale unsealed staging copy; exact row verification detects field mismatch',async()=>{
 const db=await fixture();try{
 await db.exec(await readFile(new URL('../supabase/migrations/20261230164500_catalog_relational_migration_safety.sql',import.meta.url),'utf8'));
 assert.equal(await call(db,'catalog_relational_verify',['draft',1551]),true);
 await db.exec("update public.produtos set nome='Divergente' where scope='draft' and id=1");
 assert.equal(await call(db,'catalog_relational_verify',['draft',1551]),false);
 await db.exec("update public.catalog_draft set version=1552");
 await db.exec('set role service_role');await assert.rejects(()=>call(db,'catalog_relational_reset_staging',['draft',1551,1552]),/permission denied/);
 await db.exec('reset role');assert.equal(await call(db,'catalog_relational_reset_staging',['draft',1551,1552]),80);
 assert.equal((await db.query("select count(*) n from public.produtos where scope='draft'")).rows[0].n,0);
 assert.equal((await db.query('select version from public.catalog_draft')).rows[0].version,1552);
 await call(db,'catalog_relational_backfill',['draft',1552,0,100]);assert.equal(await call(db,'catalog_relational_verify',['draft',1552]),true);
 await call(db,'catalog_relational_seal',['draft',1552]);await db.exec('update public.catalog_draft set version=1553');
 await assert.rejects(()=>call(db,'catalog_relational_reset_staging',['draft',1552,1553]),/selad/i);
 }finally{await db.close();}
});

test('all additive migrations coexist and isolated runtime activation retains draft/published separation',async()=>{
 const db=await fixture();try{
 await db.exec("create table public.registration_batches(id uuid primary key,actor_id uuid,request jsonb,version bigint,report jsonb);grant select,insert on public.registration_batches to service_role;create table public.price_batches(id uuid primary key,actor_id uuid,actor_label text,created_at timestamptz default now(),before_version bigint,after_version bigint,changes jsonb,request jsonb,auto_publish boolean,publication_id uuid,restores_id uuid unique);grant all on public.price_batches to service_role;");
 for(const file of ['20261230162500_catalog_relational_registration.sql','20261230162800_catalog_relational_prices.sql','20261230163100_catalog_relational_photos.sql','20261230163300_catalog_relational_history_export.sql','20261230163600_catalog_relational_categories.sql','20261230163800_catalog_relational_review.sql','20261230164500_catalog_relational_migration_safety.sql'])await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
 await call(db,'catalog_relational_activate',[1551,1548]);assert.equal(await call(db,'catalog_relational_runtime_active',[]),true);
 await db.exec('set role service_role');
 const before=await call(db,'catalog_relational_public_detail',[3,'2']);
 const detail=await call(db,'catalog_relational_detail',['draft',3]);await call(db,'catalog_relational_write',[actor,'update',3,detail.revision,{...detail.produto,name:'Alterado em staging'},crypto.randomUUID()]);
 assert.deepEqual(await call(db,'catalog_relational_public_detail',[3,'2']),before);
 const exp=await call(db,'catalog_relational_export_page',[1552,0,50]);assert.equal(exp.total,80);assert.equal(exp.rows.find(p=>p.id===3).name,'Alterado em staging');
 await assert.rejects(()=>db.exec("update public.catalog_draft set catalog=catalog"),/legado bloqueado|permission denied/i);
 // Large individual products still produce snapshot pages under the byte bound.
 for(let id=1;id<=6;id++){const row=await call(db,'catalog_relational_detail',['draft',id]);await call(db,'catalog_relational_write',[actor,'update',id,row.revision,{...row.produto,largeTestField:'x'.repeat(220000)},crypto.randomUUID()]);}
 const snap=await call(db,'catalog_request_relational_publication',['33333333-3333-4333-8333-333333333333',1558]);
 await call(db,'catalog_dispatch_claim',[false]);await call(db,'catalog_publication_start',[snap,'12345']);
 const first=await call(db,'catalog_relational_snapshot_page',[snap,'12345',0,100]);assert.ok(first.byteLimited);assert.ok(first.rows.length<6);assert.ok(Buffer.byteLength(JSON.stringify(first))<1400000);
 const next=await call(db,'catalog_relational_snapshot_page',[snap,'12345',first.nextOffset,100]);assert.equal(next.rows[0].position,first.nextOffset);
 }finally{await db.close();}
});

test('publication capacity migration allows a complete 25,000-row snapshot but rejects 25,001',async()=>{
 const db=await fixture();try{
 const admin='33333333-3333-4333-8333-333333333333';
 await call(db,'catalog_relational_activate',[1551,1548]);
 // Seed only this isolated PostgreSQL fixture with realistic distinct rows.
 // The production importer must still use bounded, independent batch requests.
 await db.exec(`insert into public.produtos(scope,id,source_position,nome,marca,categoria,subcategoria,preco_centavos,estoque,imagem_url,ativo,atributos,created_at,updated_at)
 select 'draft',i,i-1,'Sintético '||i,p.marca,p.categoria,p.subcategoria,1000+(i%30000),10,'assets/logo.png',true,
 p.atributos||jsonb_build_object('ean','7893'||lpad(i::text,9,'0'),'shortCode',(200000+i)::text,'variants','[]'::jsonb,'imagePending',false),now(),now()
 from generate_series(81,25001)i cross join public.produtos p where p.scope='draft' and p.id=1`);
 await assert.rejects(()=>call(db,'catalog_request_relational_publication',[admin,1551]),/limite suportado/i);
 await db.exec(await readFile(new URL('../supabase/migrations/20261230234335_catalog_relational_capacity_25000.sql',import.meta.url),'utf8'));
 assert.equal(await call(db,'catalog_relational_snapshot_projection_active',[]),false);
 assert.ok((await db.query("select proconfig from pg_proc where oid='public.catalog_request_relational_publication(uuid,bigint)'::regprocedure")).rows[0].proconfig.includes('statement_timeout=15s'));
 await db.exec('set role service_role');await assert.rejects(()=>call(db,'catalog_relational_enable_snapshot_projection',[]),/permission denied/i);await db.exec('reset role');
 await call(db,'catalog_relational_enable_snapshot_projection',[]);
 assert.equal(await call(db,'catalog_relational_snapshot_projection_active',[]),true);
 await assert.rejects(()=>call(db,'catalog_request_relational_publication',[admin,1551]),/limite suportado/i);
 await db.exec("delete from public.produtos where scope='draft' and id=25001");
 await db.exec('set role anon');await assert.rejects(()=>call(db,'catalog_request_relational_publication',[admin,1551]),/permission denied/i);await db.exec('reset role');
 await assert.rejects(()=>call(db,'catalog_request_relational_publication',[actor,1551]),/administradores/i);
 const t0=performance.now();const id=await call(db,'catalog_request_relational_publication',[admin,1551]);const snapshotMs=performance.now()-t0;
 assert.equal((await call(db,'catalog_dispatch_claim',[false])).id,id);
 const marker=await call(db,'catalog_publication_start',[id,'123456789']);assert.equal(marker.snapshotCount,25000);
 const last=await call(db,'catalog_relational_snapshot_page',[id,'123456789',24900,100]);assert.equal(last.rows.length,100);assert.equal(last.rows.at(-1).id,25000);
 assert.equal((await call(db,'catalog_relational_public_meta',[])).version,1548);
 const t1=performance.now();await call(db,'catalog_publication_finish',[id,'123456789','published']);const promoteMs=performance.now()-t1;
 assert.equal((await db.query("select count(*)::int as n from public.catalog_relational_current_products")).rows[0].n,25000);
 assert.equal((await db.query("select count(*)::int as n from public.produtos where scope='published'")).rows[0].n,60);
 assert.equal(await call(db,'catalog_relational_verify',['published',1551]),true);
 console.log(JSON.stringify({capacitySnapshotMs:Math.round(snapshotMs),projectionPromotionMs:Math.round(promoteMs)}));
 assert.equal((await call(db,'catalog_relational_public_detail',[25000,'2'])).id,25000);
 }finally{await db.close();}
});

test('snapshot projection keeps the approved public revision on failure and switches all readers only on success',async()=>{
 const db=await fixture();try{
 const admin='33333333-3333-4333-8333-333333333333';
 await call(db,'catalog_relational_activate',[1551,1548]);
 await db.exec("insert into public.trier_inventory(product_id,variant_id,store_id,trier_reduced_code,stock_quantity,availability,external_price_cents,external_regular_price_cents,last_trier_sync_at) values (1,1000001,'2','999999',5,true,123,999,now())");
 const args=[0,20,'',null,null,null,null,null,false,false,'price',null,'2'];
 const legacy=await call(db,'catalog_relational_public_page',args);
 await db.exec(await readFile(new URL('../supabase/migrations/20261230234335_catalog_relational_capacity_25000.sql',import.meta.url),'utf8'));
 // Same exact DTO in the fallback, including fresh variant cache.
 assert.deepEqual(await call(db,'catalog_relational_public_page',args),legacy);
 // Old worker compatibility: create and finish one snapshot before activation.
 let id=await call(db,'catalog_request_relational_publication',[admin,1551]);
 await call(db,'catalog_dispatch_claim',[false]);await call(db,'catalog_publication_start',[id,'123']);
 await call(db,'catalog_publication_finish',[id,'123','published']);
 const previous=await call(db,'catalog_relational_public_page',args);
 await call(db,'catalog_relational_enable_snapshot_projection',[]);
 assert.deepEqual(await call(db,'catalog_relational_public_page',args),previous);
 assert.equal(await call(db,'catalog_relational_verify',['published',1551]),true);
 // Change draft only, including name and identity, then prepare a failed job.
 await call(db,'catalog_relational_write',[admin,'update',3,1,{...products[2],name:'Novo nome',shortCode:'777777'},crypto.randomUUID()]);
 assert.equal((await call(db,'catalog_relational_detail',['published',3])).produto.name,products[2].name);
 id=await call(db,'catalog_request_relational_publication',[admin,1552]);
 await call(db,'catalog_dispatch_claim',[false]);await call(db,'catalog_publication_start',[id,'124']);
 assert.deepEqual(await call(db,'catalog_relational_public_page',args),previous);
 await call(db,'catalog_publication_finish',[id,'124','failed']);
 assert.deepEqual(await call(db,'catalog_relational_public_page',args),previous);
 await call(db,'catalog_retry_publication',[admin,id]);await call(db,'catalog_dispatch_claim',[false]);await call(db,'catalog_publication_start',[id,'125']);
 // A stale worker cannot promote the approved snapshot.
 await call(db,'catalog_publication_finish',[id,'124','published']);
 assert.equal((await call(db,'catalog_relational_public_meta',[])).version,1551);
 await call(db,'catalog_publication_finish',[id,'125','published']);
 assert.equal((await call(db,'catalog_relational_public_meta',[])).version,1552);
 assert.equal((await call(db,'catalog_relational_public_detail',[3,'2'])).name,'Novo nome');
 assert.equal((await call(db,'catalog_relational_detail',['published',3])).produto.shortCode,'777777');
 const hit=await call(db,'catalog_relational_page',['published',0,20,'000777777',null,null,'name']);
 assert.equal(hit.total,1);assert.equal(hit.rows[0].id,3);
 const b=(await db.query("select distinct source,code from public.catalog_relational_binding_rows() where product_id=3")).rows;
 assert.deepEqual(b.sort((x,y)=>x.source.localeCompare(y.source)),[{source:'draft',code:'777777'},{source:'published',code:'777777'}]);
 assert.equal((await db.query("select nome from public.produtos where scope='published' and id=3")).rows[0].nome,products[2].name);
 assert.equal(await call(db,'catalog_relational_verify',['published',1552]),true);
 await db.exec('set role anon');await assert.rejects(()=>db.query('select * from public.catalog_relational_current_products limit 1'),/permission denied/i);await db.exec('reset role');
 }finally{await db.close();}
});
