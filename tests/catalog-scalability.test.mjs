import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const actor='11111111-1111-4111-8111-111111111111';
const registrationActor='22222222-2222-4222-8222-222222222222';
const migration='20261228170434_catalog_save_scalability.sql';
const load=filename=>readFile(new URL('../supabase/migrations/'+filename,import.meta.url),'utf8');
const catalog=count=>({categories:[{name:'Categoria teste',subcategories:[]}],products:Array.from({length:count},(_,i)=>({
 id:i+1,name:'Produto teste '+(i+1),category:'Categoria teste',subcategory:'',brand:'Teste',detail:'',badge:'',
 imageUrl:'https://example.test/image.png',priceCents:1000,oldPriceCents:1100,stockQuantity:5,active:false,featured:false,
 availableStore1:false,availableStore2:true,shortCode:'test-'+(i+1),ean:String(1000000000000+i),
 content:{description:'Texto sintético. '.repeat(48)},variants:[]
}))});
async function fixture(){
 const db=new PGlite();
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create schema storage;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create function auth.role() returns text language sql as $$select current_setting('test.role',true)$$;
 create function auth.jwt() returns jsonb language sql as $$select '{"aal":"aal1"}'::jsonb$$;
 create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
 create table storage.objects(bucket_id text,name text);alter table storage.objects enable row level security;
 create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
 grant usage on schema auth,storage to authenticated,service_role;
 insert into auth.users values('${actor}'),('${registrationActor}');`);
 for(const file of ['202609270000_team.sql','202609270001_admin.sql','20261008100000_product_content_history.sql','20261014130000_security_hardening.sql','20261015090000_password_login.sql','20261023173424_intelligent_categories.sql','20261025141849_intelligent_registration.sql','20261025153435_registration_identity_hardening.sql'])await db.exec(await load(file));
 await db.exec(`insert into public.team_members values('${actor}','admin',true),('${registrationActor}','admin',true);
 grant select,update on public.catalog_draft to service_role;grant select on public.team_members to service_role;
 set test.uid='${actor}';set test.role='authenticated';`);
 if(!process.env.CATALOG_BASELINE)await db.exec(await load(migration));
 return db;
}

test('catalog saves at current scale preserve audit semantics, actor and version', async t=>{
 const db=await fixture();try{
   const before=catalog(1471);
   await db.query('insert into public.catalog_draft(id,catalog) values(1,$1)',[JSON.stringify(before)]);
   const bytes=(await db.query('select octet_length(catalog::text) bytes from public.catalog_draft')).rows[0].bytes;
   assert.ok(bytes<2000000 && bytes>1500000, 'fixture should resemble production size');
   const next=structuredClone(before);next.products[0].content.description='Alteração editorial';next.products[1].ean='9999999999999';next.products.pop();next.products.push({...next.products[2],id:9999,shortCode:'new-9999',ean:'9999999999998'});
   await db.exec('set role authenticated');
   const started=performance.now();
   assert.equal((await db.query('select public.save_catalog($1,1) version',[JSON.stringify(next)])).rows[0].version,2);
   t.diagnostic(`1471 products, ${bytes} PostgreSQL bytes: save_catalog ${Math.round(performance.now()-started)}ms (isolated PGlite)`);
   await db.exec('reset role');
   const editorial=(await db.query('select product_id, catalog_version, previous_content,previous_ean from public.product_content_history order by product_id')).rows;
   assert.deepEqual(editorial.map(x=>[x.product_id,x.catalog_version,x.previous_content,x.previous_ean]),before.products.slice(0,2).map(p=>[p.id,1,p.content,p.ean]));
   const audits=(await db.query('select product_id,actor_id,catalog_version,before_product,after_product from public.registration_history order by product_id')).rows;
   assert.deepEqual(audits.map(x=>[x.product_id,x.actor_id,x.catalog_version]),[1,2,1471,9999].map(id=>[id,actor,2]));
   assert.equal(audits[2].after_product,null);assert.deepEqual(audits[2].before_product,before.products.at(-1));
   assert.equal(audits[3].before_product,null);assert.deepEqual(audits[3].after_product,next.products.at(-1));
   const current=structuredClone(next);current.products[2].priceCents+=10;
   await db.exec("set test.uid='';set test.role='service_role';set role service_role");
   const batch=crypto.randomUUID(),req='{"test":true}';
   const commit=()=>db.query('select public.registration_save($1,$2,2,$3,$4,$5) result',[registrationActor,batch,JSON.stringify(current),req,'[]']);
   const startRegistration=performance.now();assert.equal((await commit()).rows[0].result.version,3);
   t.diagnostic(`1471 products: registration_save ${Math.round(performance.now()-startRegistration)}ms (isolated PGlite)`);
   assert.equal((await commit()).rows[0].result.version,3);
   await db.exec('reset role');
   assert.deepEqual((await db.query('select product_id,actor_id,catalog_version from public.registration_history where catalog_version=3')).rows,[{product_id:3,actor_id:registrationActor,catalog_version:3}]);
 }finally{await db.close();}
});

test('catalog accepts a larger bounded payload while rejecting invalid or excessive writes atomically',async t=>{
 const db=await fixture();try{
   const before=catalog(1);
   await db.query('insert into public.catalog_draft(id,catalog) values(1,$1)',[JSON.stringify(before)]);
   const payload=catalog(3200),raw=JSON.stringify(payload);
   const bytes=(await db.query('select octet_length($1::jsonb::text) bytes',[raw])).rows[0].bytes;
   assert.ok(bytes>2000000 && bytes<8000000);
   await db.exec('set role authenticated');
   const started=performance.now();
   assert.equal((await db.query('select public.save_catalog($1,1) version',[raw])).rows[0].version,2);
   t.diagnostic(`3200 products, ${bytes} PostgreSQL bytes: save_catalog ${Math.round(performance.now()-started)}ms (isolated PGlite)`);
   const largeEdit=structuredClone(payload);
   largeEdit.products[3199].priceCents+=1;
   const startEdit=performance.now();
   assert.equal((await db.query('select public.save_catalog($1,2) version',[JSON.stringify(largeEdit)])).rows[0].version,3);
   t.diagnostic(`3200 existing products: one-item edit ${Math.round(performance.now()-startEdit)}ms (isolated PGlite)`);
   const candidates=[
     {...payload,products:[payload.products[0],{...payload.products[1],id:1}]},
     {...payload,products:[payload.products[0],{...payload.products[1],shortCode:'TEST-1'}]},
     {...payload,products:[payload.products[0],{...payload.products[1],variants:[{id:11,size:'P',packageQuantity:1,stockQuantity:1,shortCode:'TEST-1'}]}]},
     {...payload,products:[{...payload.products[0],imageUrl:'javascript:alert(1)'}]},
     {...before,extra:'x'.repeat(8000001)},
     {...before,products:Array.from({length:10001},(_,i)=>({...before.products[0],id:i+1}))}
   ];
   for(const [index,invalid] of candidates.entries())await assert.rejects(()=>db.query('select public.save_catalog($1,3)',[JSON.stringify(invalid)]),/Invalid catalog/,`invalid case ${index}`);
   await assert.rejects(()=>db.query('select public.save_catalog($1,1)',[JSON.stringify(before)]),/Conflict/);
   assert.equal((await db.query('select version from public.catalog_draft')).rows[0].version,3);
   await db.exec('reset role;set role anon');
   await assert.rejects(()=>db.query('select public.save_catalog($1,3)',[JSON.stringify(before)]),/permission denied/);
 }finally{await db.close();}
});

test('registration accepts a large existing catalog and preserves every untouched product', async t=>{
 const db=await fixture();try{
   const before=catalog(6000),raw=JSON.stringify(before);
   const bytes=(await db.query('select octet_length($1::jsonb::text) bytes',[raw])).rows[0].bytes;
   assert.ok(bytes>7500000 && bytes<8000000);
   await db.query('insert into public.catalog_draft(id,catalog) values(1,$1)',[raw]);
   const next=structuredClone(before);next.products.at(-1).name+=' revisado';
   await db.exec("set test.uid='';set test.role='service_role';set role service_role");
   const started=performance.now();
   const result=await db.query('select public.registration_save($1,$2,1,$3,$4,$5) result',[registrationActor,crypto.randomUUID(),JSON.stringify(next),'{}','[]']);
   assert.equal(result.rows[0].result.version,2);
   t.diagnostic(`6000 products, ${bytes} PostgreSQL bytes: registration_save ${Math.round(performance.now()-started)}ms (isolated PGlite)`);
   await db.exec('reset role');
   assert.deepEqual((await db.query('select catalog from public.catalog_draft')).rows[0].catalog,next);
   assert.deepEqual((await db.query('select product_id,actor_id,catalog_version from public.registration_history')).rows,[{product_id:6000,actor_id:registrationActor,catalog_version:2}]);
 }finally{await db.close();}
});
