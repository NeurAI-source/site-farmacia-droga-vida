// Synthetic Postgres (PGlite/WASM) benchmark, never connects to production.
import {PGlite} from '@electric-sql/pglite';
import {pg_trgm} from '@electric-sql/pglite/contrib/pg_trgm';
import {readFile} from 'node:fs/promises';
const host='11111111-1111-4111-8111-111111111111';
const db=new PGlite({extensions:{pg_trgm}});
try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create table public.catalog_draft(id int primary key,catalog jsonb not null,version bigint not null);
 create table public.publications(id uuid primary key,catalog jsonb not null,draft_version bigint not null,status text not null,finished_at timestamptz);
 create table public.team_members(user_id uuid primary key,active boolean not null,role text not null);
 insert into public.team_members values('${host}',true,'admin');
 create table public.trier_inventory(product_id bigint,variant_id bigint,store_id text,trier_reduced_code text,stock_quantity numeric,availability boolean,external_price_cents bigint,external_regular_price_cents bigint,last_trier_sync_at timestamptz,primary key(product_id,variant_id));`);
 const validation=await readFile(new URL('../supabase/migrations/20261014130000_security_hardening.sql',import.meta.url),'utf8');
 await db.exec(validation.slice(validation.indexOf('create function public.catalog_text'),validation.indexOf('-- Called inside security-definer save_catalog')));
 for(const file of ['20261230153539_catalog_relational_stage1.sql','20261230154030_catalog_relational_api_stage2.sql','20261230155832_catalog_relational_public_reads.sql'])
   await db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
 await db.exec(`insert into public.catalog_relational_meta(scope,source_version,product_count,metadata,sealed,revision,next_id,next_position)
 values('published',1,0,'{"categories":[{"name":"Medicamentos","subcategories":[]}]}'::jsonb,true,1,10001,10000),
 ('draft',1,0,'{"categories":[{"name":"Medicamentos","subcategories":[]}]}'::jsonb,true,1,10001,10000);`);
 const results=[];let size=0;
 for(const target of [1471,6000,10000]){
   // Generate inside the isolated database, in batches up to 100.
   for(let start=size+1;start<=target;start+=100)await db.query(`insert into public.produtos(scope,id,source_position,nome,marca,categoria,subcategoria,preco_centavos,estoque,imagem_url,ativo,atributos,created_at,updated_at)
     select scope,i,i-1,'Produto '||lpad(i::text,5,'0'), 'Marca '||(i%15),'Medicamentos','',1000+(i%20000),17,'assets/product-pending.svg',false,
       jsonb_build_object('ean','789'||lpad(i::text,10,'0'),'shortCode',i::text,'oldPriceCents',0,'detail','30 unidades','badge','','featured',false,'availableStore1',true,'availableStore2',true,'createdAt','2026-12-01T00:00:00Z','updatedAt','2026-12-01T00:00:00Z','variants','[]'::jsonb,'content',jsonb_build_object('description',repeat('x',1600))),now(),now()
      from generate_series($1::int,$2::int)i cross join unnest(array['draft','published'])scope`,[start,Math.min(start+99,target)]);
   await db.exec("update public.produtos set ativo=true,imagem_url='assets/logo.png' where not ativo;analyze public.produtos;analyze public.catalog_relational_identities;");
   const measure=async(sql,args)=>{const durations=[];let row;for(let i=0;i<4;i++){const start=performance.now();row=(await db.query(sql,args)).rows[0];if(i>0)durations.push(performance.now()-start);}return {mean_ms:Math.round(durations.reduce((a,b)=>a+b,0)/durations.length*10)/10,rows:row?.result?.rows?.length??null};};
   const page=await measure("select public.catalog_relational_page('draft',0,50,'',null,null,'name') result",[]);
   const search=await measure("select public.catalog_relational_page('draft',0,50,$1,null,null,'name') result",['Produto 00123']);
   const pub=await measure("select public.catalog_relational_public_page(0,24,'',null,null,null,null,null,false,false,'brand',null,'2') result",[]);
   const price=await measure("select public.catalog_relational_public_page(0,24,'',null,null,null,null,null,false,false,'price',null,'2') result",[]);
   const start=performance.now(),p=(await db.query("select public.catalog_relational_detail('draft',1) as d")).rows[0].d;
   await db.query('select public.catalog_relational_write($1,$2,$3,$4,$5,$6)',[host,'update',1,p.revision,{...p.produto,name:'Produto 00001 revisado'},crypto.randomUUID()]);
   results.push({products:target,panelPage:page,search,publicPage:pub,publicPriceSort:price,oneProductUpdateMs:Math.round((performance.now()-start)*10)/10});
   console.log(JSON.stringify(results.at(-1)));
   size=target;
 }
}finally{await db.close();}
