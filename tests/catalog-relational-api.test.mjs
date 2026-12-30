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
const publicReads=await readFile(new URL('../supabase/migrations/20261230155832_catalog_relational_public_reads.sql',import.meta.url),'utf8');
const phase2=await readFile(new URL('../supabase/migrations/20261230154030_catalog_relational_api_stage2.sql',import.meta.url),'utf8');
const validation=await readFile(new URL('../supabase/migrations/20261014130000_security_hardening.sql',import.meta.url),'utf8');
async function fixture(){
 const db=new PGlite({extensions:{pg_trgm}});
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table public.catalog_draft(id int primary key,catalog jsonb not null,version bigint not null);
 create table public.publications(id uuid primary key,catalog jsonb not null,draft_version bigint not null,status text not null,finished_at timestamptz);
 create table public.trier_inventory(product_id bigint,variant_id bigint,store_id text,trier_reduced_code text,stock_quantity numeric,availability boolean,external_price_cents bigint,external_regular_price_cents bigint,last_trier_sync_at timestamptz,primary key(product_id,variant_id));
 create table public.team_members(user_id uuid primary key,active boolean not null,role text not null);
 insert into public.team_members values('${actor}',true,'editor');
 grant select on public.catalog_draft,public.publications,public.team_members,public.trier_inventory to service_role;`);
 await db.exec(validation.slice(validation.indexOf('create function public.catalog_text'),validation.indexOf('-- Called inside security-definer save_catalog')));
 await db.exec('grant execute on function public.catalog_schema_valid(jsonb),public.catalog_count(jsonb,numeric),public.catalog_text(jsonb,integer) to service_role');
 await db.query('insert into public.catalog_draft values (1,$1,1551)',[draft]);
 await db.query("insert into public.publications values ('12345678-1234-1234-1234-123456789012',$1,1548,'published',now())",[published]);
 await db.exec(phase1);await db.exec(phase2);await db.exec(publicReads);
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
 await db.exec("insert into public.trier_inventory values (1,1000001,'2','999999',5,true,123,999,now()),(3,0,'2','WRONG',5,true,1,999,now()),(4,0,'2','4',5,true,2,999,now()-interval '2 hours')");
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
