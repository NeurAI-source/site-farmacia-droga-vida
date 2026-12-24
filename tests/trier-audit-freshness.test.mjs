import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migrations=new URL('../supabase/migrations/',import.meta.url);
const sql=name=>readFile(new URL(name,migrations),'utf8');
const at=n=>new Date(Date.UTC(2026,11,24,0,0,n)).toISOString();
const inventory={reducedCode:'1',name:'Produto teste',priceCents:500,regularPriceCents:null,stockQuantity:3,available:true,status:'active',storeId:'2'};

async function fixture(){
  const db=new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table public.catalog_draft(id integer,catalog jsonb);
    insert into public.catalog_draft values (1,'{"products":[{"id":1}]}');`);
  for(const name of ['20261013120000_trier_inventory.sql','20261021232807_trier_promotional_prices.sql'])
    await db.exec(await sql(name));
  // Exercise the actual discount RPC and shared lease definitions, not the production scheduler.
  await db.exec((await sql('20261213120000_trier_discount_batches.sql')).split('create or replace function public.trier_run_scheduled_discount_sync()')[0]);
  await db.exec("insert into public.trier_inventory(product_id,trier_reduced_code,store_id,external_name,external_price_cents,stock_quantity,availability,external_status,last_trier_sync_at,last_trier_price_sync_at) values (1,'1','2','Produto teste',500,3,true,'active','2026-12-23','2026-12-23')");
  await db.exec("insert into public.trier_inventory_audit(product_id,variant_id,previous_value,new_value) values(1,0,'{}','{\"historical\":true}')");
  for(const name of (await readdir(migrations)).filter(n=>n.endsWith('_trier_audit_material_changes.sql')).sort())
    await db.exec(await sql(name));
  return db;
}
const count=async db=>(await db.query('select count(*)::int n from public.trier_inventory_audit')).rows[0].n;
const row=async db=>(await db.query('select * from public.trier_inventory')).rows[0];
const audit=async db=>(await db.query('select * from public.trier_inventory_audit order by id desc limit 1')).rows[0];
const apply=async(db,name,payload,lease)=>(await db.query(`select public.${name}($1,$2) applied`,[JSON.stringify(payload),lease])).rows[0].applied;

test('inventory freshness advances without redundant audit; material changes preserve full audit and existing history',async()=>{
  const db=await fixture();
  try{
    const lease=(await db.query("select public.trier_claim_sync(15,'2') lease")).rows[0].lease;
    assert.equal(await apply(db,'trier_apply_inventory',{...inventory,fetchedAt:at(1)},lease),true);
    assert.equal(new Date((await row(db)).last_trier_sync_at).toISOString(),at(1));
    assert.equal(await count(db),1,'timestamp-only update must not append audit');
    assert.equal(await apply(db,'trier_apply_inventory',{...inventory,stockQuantity:4,fetchedAt:at(2)},lease),true);
    assert.equal(await count(db),2);
    const changed=await audit(db);
    assert.equal(changed.previous_value.stock_quantity,3);
    assert.equal(changed.new_value.stock_quantity,4);
    assert.equal(changed.source,'Trier');
    assert.equal(await apply(db,'trier_apply_inventory',{...inventory,stockQuantity:4,fetchedAt:at(3)},lease),true);
    assert.equal(await count(db),2);
    assert.equal(await apply(db,'trier_apply_inventory',{...inventory,stockQuantity:8,fetchedAt:at(2)},lease),false);
    assert.equal((await row(db)).stock_quantity, '4');
    assert.equal(await count(db),2);
    assert.equal((await db.query('select new_value from public.trier_inventory_audit where id=1')).rows[0].new_value.historical,true);
    for(const role of ['anon','authenticated']){
      await db.exec(`set role ${role}`);
      await assert.rejects(()=>apply(db,'trier_apply_inventory',{...inventory,fetchedAt:at(4)},lease),/permission denied/);
      await db.exec('reset role');
    }
  }finally{await db.close();}
});

test('discount batches count freshness-only updates, audit actual promotions, and reject stale replays',async()=>{
  const db=await fixture();
  try{
    const lease=(await db.query("select public.trier_claim_discount_sync(15,'2') claim")).rows[0].claim.run_id;
    const payload={reducedCode:'1',storeId:'2',priceCents:500,regularPriceCents:null};
    const batch=async item=>(await db.query('select public.trier_apply_discount_batch($1,$2) applied',[JSON.stringify([item]),lease])).rows[0].applied;
    assert.equal(await batch({...payload,fetchedAt:at(1)}),1);
    assert.equal(new Date((await row(db)).last_trier_price_sync_at).toISOString(),at(1));
    assert.equal(await count(db),1,'discount timestamp-only update must not append audit');
    assert.equal(await batch({...payload,regularPriceCents:600,fetchedAt:at(2)}),1);
    assert.equal(await count(db),2);
    const changed=await audit(db);
    assert.equal(changed.previous_value.external_regular_price_cents,null);
    assert.equal(changed.new_value.external_regular_price_cents,600);
    assert.equal(changed.source,'Trier discount sync');
    assert.equal(await batch({...payload,regularPriceCents:600,fetchedAt:at(3)}),1);
    assert.equal(await count(db),2);
    assert.equal(await batch({...payload,fetchedAt:at(4)}),1);
    assert.equal(await count(db),3);
    assert.equal((await audit(db)).new_value.external_regular_price_cents,null);
    assert.equal(await apply(db,'trier_apply_discount',{...payload,fetchedAt:at(3)},lease),false);
    assert.equal(await count(db),3);
    await db.exec('set role anon');
    await assert.rejects(()=>apply(db,'trier_apply_discount',{...payload,fetchedAt:at(5)},lease),/permission denied/);
    await db.exec('reset role');
  }finally{await db.close();}
});
