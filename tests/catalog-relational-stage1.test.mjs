import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
const base=JSON.parse(await readFile(new URL('../catalog.json',import.meta.url)));
const product=(id)=>({...base.products[id%base.products.length],id,name:'Produto '+id,ean:String(7890000000000+id),shortCode:String(id),createdAt:'2026-12-01T12:00:00.000Z',updatedAt:'2026-12-02T15:30:00.000Z',imageUrl:'https://example.invalid/storage/v1/object/public/product-images/'+id+'.webp',variants:id%8===0?[{id:100000+id,size:'M',stockQuantity:7,packageQuantity:1,shortCode:String(100000+id),imageUrl:'https://example.invalid/variant/'+id+'.png'}]:[],content:{description:'x'.repeat(1500)},unknownField:{sentinel:id}});
const draft={...base,products:Array.from({length:1471},(_,i)=>product(i+1))};
const published={...base,products:draft.products.slice(0,1380).map(p=>({...p,name:'Publicado '+p.id}))};
const sql=await readFile(new URL('../supabase/migrations/20261230153539_catalog_relational_stage1.sql',import.meta.url),'utf8');
async function fixture(){
 const db=new PGlite({extensions:{pg_trgm}});
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table public.catalog_draft(id int primary key,catalog jsonb not null,version bigint not null);
 create table public.publications(id uuid primary key,catalog jsonb not null,draft_version bigint not null,status text not null,finished_at timestamptz);
 grant select on public.catalog_draft,public.publications to service_role;`);
 await db.query('insert into public.catalog_draft values (1,$1,1551)',[draft]);
 await db.query("insert into public.publications values ('12345678-1234-1234-1234-123456789012',$1,1548,'published',now())",[published]);
 await db.exec(sql);
 return db;
}
test('backfill 100 per call: preserves all product fields, URLs, variants and published separation, supports replay',async()=>{
 const db=await fixture();try{
 assert.ok(Buffer.byteLength(JSON.stringify(draft))>2000000);
 for(const [scope,version,len] of [['draft',1551,1471],['published',1548,1380]]){
   for(let offset=0;offset<len;offset+=100){const start=performance.now();const r=await db.query('select public.catalog_relational_backfill($1,$2,$3,100) n',[scope,version,offset]);assert.equal(r.rows[0].n,Math.min(100,len-offset));if(offset===0)console.log(scope,'first batch ms',Math.round(performance.now()-start));}
   assert.equal((await db.query('select public.catalog_relational_backfill($1,$2,0,100) n',[scope,version])).rows[0].n,100);
   assert.equal((await db.query('select public.catalog_relational_verify($1,$2) ok',[scope,version])).rows[0].ok,true);
 }
 const page=await db.query("select id,nome,preco_centavos,estoque,imagem_url from public.produtos where scope='draft' order by nome,id limit 50 offset 50");
 assert.equal(page.rows.length,50);assert.ok(page.rows.every(r=>r.imagem_url.startsWith('https://example.invalid/')));
 assert.equal((await db.query("select count(*) n from public.produtos where scope='published'")).rows[0].n,1380);
 assert.deepEqual((await db.query('select catalog from public.catalog_draft')).rows[0].catalog,draft);
 assert.deepEqual((await db.query('select catalog from public.publications')).rows[0].catalog,published);
 }finally{await db.close();}
});
test('incomplete or changed source cannot verify, oversized batch rejected; no anon or team direct access',async()=>{
 const db=await fixture();try{
 await assert.rejects(()=>db.query("select public.catalog_relational_backfill('draft',1551,0,101)"),/lote/i);
 await db.query("select public.catalog_relational_backfill('draft',1551,0,100)");
 assert.equal((await db.query("select public.catalog_relational_verify('draft',1551) ok")).rows[0].ok,false);
 await db.exec('update public.catalog_draft set version=1552');
 await assert.rejects(()=>db.query("select public.catalog_relational_backfill('draft',1551,100,100)"),/versão/i);
 await assert.rejects(()=>db.query("select public.catalog_relational_backfill('draft',1552,100,100)"),/versão/i);
 for(const role of ['anon','authenticated']){
  await db.exec('set role '+role);
  await assert.rejects(()=>db.query('select * from public.produtos'),/permission denied/);
  await assert.rejects(()=>db.query("select public.catalog_relational_backfill('draft',1552,0,100)"),/permission denied/);
  await db.exec('reset role');
 }
 }finally{await db.close();}
});
