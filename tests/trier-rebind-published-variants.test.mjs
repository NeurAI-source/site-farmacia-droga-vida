import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const migration=name=>readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
const oldCatalog={products:[{id:1,shortCode:'32295',active:true},{id:9,shortCode:'999',active:true}]};
const newCatalog={products:[{id:2,active:true,variants:[{id:3,shortCode:'32295'}]},{id:9,shortCode:'999',active:true}]};
test('converting published product to variant moves the reviewed code, preserves cache and historical audit, and never moves unpublished drafts',async()=>{
 const db=new PGlite();
 try {
   await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create table public.catalog_draft(id int,catalog jsonb);create table public.publications(draft_version int,status text,catalog jsonb)');
   await db.query('insert into public.catalog_draft values(1,$1)',[oldCatalog]);
   await db.query("insert into public.publications values(1,'published',$1)",[oldCatalog]);
   for(const name of ['20261013120000_trier_inventory.sql','20261021170000_trier_activation.sql','20261021232807_trier_promotional_prices.sql','20261227175231_trier_rebind_published_variants.sql']) await db.exec(await migration(name));
   await db.exec("update public.trier_inventory set external_price_cents=500,external_regular_price_cents=700,stock_quantity=3,availability=true,last_trier_sync_at=now() where product_id=1;insert into public.trier_inventory_audit(product_id,variant_id,new_value) values(1,0,'{}');");
   const refresh=()=>db.query("select public.trier_refresh_bindings('2')");
   const retained=()=>db.query("select product_id,variant_id,external_price_cents,external_regular_price_cents,stock_quantity from public.trier_inventory where trier_reduced_code='32295'");
   await db.query('update public.catalog_draft set catalog=$1 where id=1',[newCatalog]);
   await refresh();
   assert.deepEqual((await retained()).rows.map(r=>[Number(r.product_id),Number(r.variant_id)]),[[1,0]],'draft must not steal published binding');
   await db.query("insert into public.publications values(2,'published',$1)",[newCatalog]);
   await refresh();
   const rows=(await retained()).rows;
   assert.deepEqual(rows.map(r=>[Number(r.product_id),Number(r.variant_id),Number(r.external_price_cents),Number(r.external_regular_price_cents),Number(r.stock_quantity)]),[[2,3,500,700,3]]);
   assert.equal(Number((await db.query('select count(*) n from public.trier_inventory')).rows[0].n),2);
   assert.equal(Number((await db.query('select product_id from public.trier_inventory_audit')).rows[0].product_id),1);
   assert.equal(Number((await refresh()).rows[0].trier_refresh_bindings),0,'repeat is idempotent');
   const ambiguous={products:[...newCatalog.products,{id:8,shortCode:'32295',active:true}]};
   await db.query('update public.catalog_draft set catalog=$1 where id=1',[ambiguous]);
   await db.query("insert into public.publications values(3,'published',$1)",[ambiguous]);
   await assert.rejects(refresh,/trier_code_unique/);
   assert.deepEqual((await retained()).rows.map(r=>[Number(r.product_id),Number(r.variant_id)]),[[2,3]],'ambiguous identity must fail closed');
   await db.exec('set role anon');await assert.rejects(refresh,/permission denied/);await db.exec('reset role');
 } finally {await db.close();}
});
