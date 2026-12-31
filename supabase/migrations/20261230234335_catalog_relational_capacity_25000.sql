-- Publication projections: the immutable snapshot is already a row-per-product
-- source. Readers switch atomically to its ID; no 25k DELETE/INSERT at finish.
-- Disabled by default, compatible with old workers and existing public copy.
begin;
alter table public.catalog_relational_runtime add column snapshot_projection_enabled boolean not null default false;
create function public.catalog_relational_snapshot_projection_active()
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select enabled and snapshot_projection_enabled from public.catalog_relational_runtime where id=1),false)
$$;
revoke all on function public.catalog_relational_snapshot_projection_active() from public,anon,authenticated;
grant execute on function public.catalog_relational_snapshot_projection_active() to service_role;

create function public.catalog_relational_snapshot_search(p jsonb)
returns text language sql immutable security invoker set search_path='' as $$
 select public.catalog_relational_normalize(
   coalesce(p->>'name','')||' '||coalesce(p->>'brand','')||' '||coalesce(p->>'ean','')||' '||
   coalesce(p->>'activeIngredient','')||' '||coalesce(p->>'shortCode','')||' '||coalesce(p->>'id','')||' '||
   coalesce(p->>'category','')||' '||coalesce(p->>'subcategory','')||' '||coalesce(p->>'detail','')||' '||
   coalesce((select string_agg(coalesce(x->>'size','')||' '||coalesce(x->>'shadeName','')||' '||
       coalesce(x->>'shortCode','')||' '||coalesce(x->>'ean',''),' ')
     from jsonb_array_elements(coalesce(p->'variants','[]'::jsonb)) x),''))
$$;
revoke all on function public.catalog_relational_snapshot_search(jsonb) from public,anon,authenticated;
grant execute on function public.catalog_relational_snapshot_search(jsonb) to service_role;
alter table public.catalog_relational_snapshot_products
 add column nome text generated always as (product->>'name') stored,
 add column marca text generated always as (product->>'brand') stored,
 add column categoria text generated always as (product->>'category') stored,
 add column subcategoria text generated always as (product->>'subcategory') stored,
 add column preco_centavos bigint generated always as ((product->>'priceCents')::bigint) stored,
 add column ativo boolean generated always as ((product->>'active')::boolean) stored,
 add column search_document text generated always as (public.catalog_relational_snapshot_search(product)) stored;
create index catalog_snapshot_public_name_idx on public.catalog_relational_snapshot_products(publication_id,ativo,nome,id);
create index catalog_snapshot_public_facets_idx on public.catalog_relational_snapshot_products(publication_id,ativo,categoria,subcategoria,marca,id);
create index catalog_snapshot_public_search_idx on public.catalog_relational_snapshot_products using gin(search_document extensions.gin_trgm_ops) where ativo;
create function public.catalog_relational_projected_snapshot_id()
returns uuid language sql stable security invoker set search_path='' as $$
 select m.source_publication_id from public.catalog_relational_meta m
 join public.publications j on j.id=m.source_publication_id
 where m.scope='published' and m.sealed and public.catalog_relational_snapshot_projection_active()
   and j.status='published' and j.catalog->>'relationalSnapshot'='true'
$$;
revoke all on function public.catalog_relational_projected_snapshot_id() from public,anon,authenticated;
grant execute on function public.catalog_relational_projected_snapshot_id() to service_role;

-- The view is not a public Data API surface. The active pointer selects one
-- approved revision, or the original derived published copy before first use.
create view public.catalog_relational_current_products with (security_invoker=true) as
 with selected as (
  select m.source_publication_id,
    public.catalog_relational_snapshot_projection_active() and exists(
      select 1 from public.publications j where j.id=m.source_publication_id and j.status='published'
      and j.catalog->>'relationalSnapshot'='true') as use_snapshot
  from public.catalog_relational_meta m where m.scope='published' and m.sealed
 )
 select p.id,p.source_position,p.nome,p.marca,p.categoria,p.subcategoria,p.preco_centavos,p.estoque,p.imagem_url,p.ativo,
   p.atributos,p.ean,p.principio_ativo,p.codigo_reduzido,p.created_at,p.updated_at,p.row_revision,
   public.catalog_relational_product(p) product,public.catalog_relational_public_search(p) search_document
 from public.produtos p join selected m on not m.use_snapshot where p.scope='published'
 union all
 select s.id,s.position,s.nome,s.marca,s.categoria,s.subcategoria,s.preco_centavos,(s.product->>'stockQuantity')::integer,
   s.product->>'imageUrl',s.ativo,s.product-array['id','name','brand','category','subcategory','priceCents','stockQuantity','imageUrl','active']::text[],
   s.product->>'ean',s.product->>'activeIngredient',s.product->>'shortCode',(s.product->>'createdAt')::timestamptz,
   (s.product->>'updatedAt')::timestamptz,1::bigint,s.product,s.search_document
 from public.catalog_relational_snapshot_products s join selected m on m.use_snapshot and s.publication_id=m.source_publication_id;
revoke all on public.catalog_relational_current_products from public,anon,authenticated;
grant select on public.catalog_relational_current_products to service_role;

-- A helper using the same whitelisted DTO and exact Trier cache bindings.


create function public.catalog_relational_public_snapshot_dto(product jsonb,p_store text,p_detail boolean default false)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; variants jsonb;
begin
  result:=public.catalog_relational_public_item((product->>'id')::bigint,0,product,p_store);
  select coalesce(jsonb_agg(public.catalog_relational_public_item((product->>'id')::bigint,(v->>'id')::bigint,v,p_store) order by ord),'[]'::jsonb)
    into variants from jsonb_array_elements(coalesce(product->'variants','[]'::jsonb)) with ordinality x(v,ord);
  result:=result||jsonb_build_object('variants',variants);
  -- The existing page reads explicit specs; optional editorial text only in detail, never in list.
  if p_detail and jsonb_typeof(product->'content')='object' then
    result:=result||jsonb_build_object('content',(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb)
      from jsonb_each(product->'content') where key=any(array['description','purpose','benefits','usage','warnings','specifications'])));
  end if;
  return result;
end $$;

create function public.catalog_relational_public_snapshot_price(p jsonb,p_store text)
returns table(price bigint,discount integer) language sql stable security invoker set search_path='' as $$
  with items as (
    select 0::bigint variant,p->>'shortCode' code,(p->>'priceCents')::bigint price,
      (p->>'oldPriceCents')::bigint old_price,0::bigint ord
      where jsonb_array_length(coalesce(p->'variants','[]'))=0
    union all
    select (v->>'id')::bigint,v->>'shortCode',coalesce((v->>'priceCents')::bigint,(p->>'priceCents')::bigint),
      (v->>'oldPriceCents')::bigint,ord
      from jsonb_array_elements(coalesce(p->'variants','[]')) with ordinality t(v,ord)
  ), prices as (
    select coalesce(i.external_price_cents,x.price) price,
      case when i.product_id is not null then i.external_regular_price_cents else x.old_price end old_price,x.ord
    from items x left join public.trier_inventory i
      on i.product_id=(p->>'id')::bigint and i.variant_id=x.variant and i.store_id=p_store
      and x.code~'^[0-9]{1,12}$' and i.trier_reduced_code~'^[0-9]{1,12}$'
      and coalesce(nullif(ltrim(i.trier_reduced_code,'0'),''),'0')=coalesce(nullif(ltrim(x.code,'0'),''),'0')
      and i.last_trier_sync_at between now()-interval '1 hour' and now()+interval '1 minute'
      and i.external_price_cents>0 and i.stock_quantity is not null and i.availability is not null
  )
  select price,case when old_price>price then round(100*(1-price::numeric/old_price))::integer else 0 end
    from prices order by price,ord limit 1
$$;

create or replace function public.catalog_relational_public_page(p_offset integer,p_limit integer,p_search text,
  p_category text,p_subcategory text,p_brand text,p_min bigint,p_max bigint,p_offers boolean,p_featured boolean,
  p_sort text,p_ids jsonb,p_store text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare pattern text; ordering text; needs_price boolean; result jsonb; snapshot_id uuid;
begin
  if not exists(select 1 from public.catalog_relational_meta where scope='published' and sealed) then raise exception 'Cópia publicada não selada.'; end if;
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 50
     or length(coalesce(p_search,''))>160 or p_store is null or p_store='' or (p_min is not null and p_min<0)
     or (p_max is not null and p_max<coalesce(p_min,0)) then raise exception 'Página inválida.'; end if;
  if p_ids is not null then
    if jsonb_typeof(p_ids)<>'array' or jsonb_array_length(p_ids)>50 then raise exception 'IDs inválidos.'; end if;
    if exists(select 1 from jsonb_array_elements(p_ids) v where jsonb_typeof(v)<>'number' or (v#>>'{}')::numeric not between 0 and 100000000 or trunc((v#>>'{}')::numeric)<>(v#>>'{}')::numeric) then raise exception 'IDs inválidos.'; end if;
  end if;
  ordering:=case p_sort when 'name' then 'nome,id' when 'brand' then 'marca,nome,id'
    when 'category' then 'categoria,nome,id' when 'price' then 'price,id' when 'price_desc' then 'price desc,id'
    when 'discount' then 'discount desc,id' when 'createdAt' then 'created_at desc,id'
    when 'updatedAt' then 'updated_at desc,id' else null end;
  if ordering is null then raise exception 'Ordenação inválida.'; end if;
  needs_price:=coalesce(p_offers,false) or p_min is not null or p_max is not null or p_sort in ('price','price_desc','discount');
  pattern:='%'||replace(replace(replace(public.catalog_relational_normalize(trim(coalesce(p_search,''))),E'\\',E'\\\\'), '%',E'\\%'),'_',E'\\_')||'%';
  snapshot_id:=public.catalog_relational_projected_snapshot_id();
  if snapshot_id is not null then
  execute format(
    'with candidate as not materialized (
       select p.id,p.nome,p.marca,p.categoria,case when $15=''createdAt'' then (p.product->>''createdAt'')::timestamptz end created_at,case when $15=''updatedAt'' then (p.product->>''updatedAt'')::timestamptz end updated_at,p.preco_centavos
       from public.catalog_relational_snapshot_products p
       where p.publication_id=$14 and p.ativo and ($1 is null or p.categoria=$1)
        and ($2 is null or p.subcategoria=$2) and ($3 is null or p.marca=$3)
        and (not $4 or p.product->>''featured''=''true'')
        and ($5=''%%%%'' or p.search_document like $5)
        and ($6 is null or p.id in (select value::bigint from jsonb_array_elements_text($6)))
     ), priced as materialized (
       select c.*,coalesce(k.price,c.preco_centavos) price,coalesce(k.discount,0) discount
       from candidate c left join lateral (
          select t.price,t.discount from public.catalog_relational_snapshot_products p
          cross join lateral public.catalog_relational_public_snapshot_price(p.product,$7) t
          where $8 and p.publication_id=$14 and p.id=c.id
       ) k on true
     ), matched as (select * from priced where ($9 is null or price>=$9) and ($10 is null or price<=$10) and (not $11 or discount>0)),
     page as (select * from matched order by %s offset $12 limit $13)
     select jsonb_build_object(''total'',(select count(*) from matched),''rows'',
       coalesce((select jsonb_agg(public.catalog_relational_public_snapshot_dto(p.product,$7,false) order by pg.rn)
         from (select id,row_number() over(order by %s) rn from page) pg
         join public.catalog_relational_snapshot_products p on p.publication_id=$14 and p.id=pg.id),''[]''::jsonb))',ordering,ordering)
    into result using p_category,p_subcategory,p_brand,coalesce(p_featured,false),pattern,p_ids,p_store,needs_price,p_min,p_max,coalesce(p_offers,false),p_offset,p_limit,snapshot_id,p_sort;
    return result;
  end if;
  execute format(
    'with candidate as not materialized (
       select p.id,p.nome,p.marca,p.categoria,p.created_at,p.updated_at,p.preco_centavos
       from public.produtos p
       where p.scope=''published'' and p.ativo and ($1 is null or p.categoria=$1)
        and ($2 is null or p.subcategoria=$2) and ($3 is null or p.marca=$3)
        and (not $4 or p.atributos->>''featured''=''true'')
        and ($5=''%%%%'' or public.catalog_relational_public_search(p) like $5)
        and ($6 is null or p.id in (select value::bigint from jsonb_array_elements_text($6)))
     ), priced as materialized (
       select c.*,coalesce(k.price,c.preco_centavos) price,coalesce(k.discount,0) discount
       from candidate c left join lateral (
          select t.price,t.discount from public.produtos p
          cross join lateral public.catalog_relational_public_price(p,$7) t
          where $8 and p.scope=''published'' and p.id=c.id
       ) k on true
     ), matched as (select * from priced where ($9 is null or price>=$9) and ($10 is null or price<=$10) and (not $11 or discount>0)),
     page as (select * from matched order by %s offset $12 limit $13)
     select jsonb_build_object(''total'',(select count(*) from matched),''rows'',
       coalesce((select jsonb_agg(public.catalog_relational_public_dto(p,$7,false) order by pg.rn)
         from (select id,row_number() over(order by %s) rn from page) pg
         join public.produtos p on p.scope=''published'' and p.id=pg.id),''[]''::jsonb))',ordering,ordering)
    into result using p_category,p_subcategory,p_brand,coalesce(p_featured,false),pattern,p_ids,p_store,needs_price,p_min,p_max,coalesce(p_offers,false),p_offset,p_limit;
  return result;
end $$;

create or replace function public.catalog_relational_public_detail(p_id bigint,p_store text)
returns jsonb language sql stable security invoker set search_path='' as $$
 select public.catalog_relational_public_snapshot_dto(p.product,p_store,true)
 from public.catalog_relational_current_products p where p.ativo and p.id=p_id
$$;

create or replace function public.catalog_relational_public_meta()
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare snapshot_id uuid:=public.catalog_relational_projected_snapshot_id(); result jsonb;
begin
 if snapshot_id is not null then
  select jsonb_build_object('version',coalesce(m.revision,m.source_version),'categories',m.metadata->'categories',
    'expandedProductPage',coalesce((m.metadata->>'expandedProductPage')::boolean,false),
    'total',(select count(*) from public.catalog_relational_snapshot_products where publication_id=snapshot_id and ativo),
    'facets',coalesce((select jsonb_agg(jsonb_build_object('category',categoria,'subcategory',subcategoria,'brand',marca,'count',n))
      from (select categoria,subcategoria,marca,count(*) n from public.catalog_relational_snapshot_products where publication_id=snapshot_id and ativo group by categoria,subcategoria,marca) g),'[]'::jsonb))
    into result from public.catalog_relational_meta m where m.scope='published' and m.sealed;
 else
  select jsonb_build_object('version',coalesce(m.revision,m.source_version),'categories',m.metadata->'categories',
    'expandedProductPage',coalesce((m.metadata->>'expandedProductPage')::boolean,false),
    'total',(select count(*) from public.produtos where scope='published' and ativo),
    'facets',coalesce((select jsonb_agg(jsonb_build_object('category',categoria,'subcategory',subcategoria,'brand',marca,'count',n))
      from (select categoria,subcategoria,marca,count(*) n from public.produtos where scope='published' and ativo group by categoria,subcategoria,marca) g),'[]'::jsonb))
    into result from public.catalog_relational_meta m where m.scope='published' and m.sealed;
 end if;
 return result;
end $$;

create or replace function public.catalog_relational_page(p_scope text,p_offset integer,p_limit integer,p_search text,
  p_category text,p_active boolean,p_sort text,p_offers boolean default false)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ordering text; needle text; pattern text; result jsonb;
begin
  if p_scope is null or p_scope not in ('draft','published') or p_offset is null or p_offset<0
     or p_limit is null or p_limit not between 1 and 50 or length(coalesce(p_search,''))>160 then
    raise exception 'Paginacao inválida.';
  end if;
  ordering:=case p_sort when 'name' then 'nome,id' when 'brand' then 'marca,nome,id'
    when 'category' then 'categoria,nome,id' when 'price' then 'preco_centavos,id'
    when 'price_desc' then 'preco_centavos desc,id' when 'createdAt' then 'created_at desc,id'
    when 'updatedAt' then 'updated_at desc,id' else null end;
  if ordering is null then raise exception 'Ordenação inválida.'; end if;
  if p_scope='published' then
    needle:=public.catalog_relational_normalize(trim(coalesce(p_search,'')));
    pattern:='%'||replace(replace(replace(needle,E'\\',E'\\\\'), '%',E'\\%'),'_',E'\\_')||'%';
    execute format(
      'with matched as not materialized (
         select ''published''::text scope,p.id,p.nome,p.marca,p.categoria,p.subcategoria,p.preco_centavos,p.estoque,p.imagem_url,
           p.ativo,p.ean,p.principio_ativo,p.codigo_reduzido,p.created_at,p.updated_at,p.row_revision,
           coalesce((p.atributos->>''oldPriceCents'')::bigint,0) old_price_cents,
           coalesce(p.atributos->>''detail'','''') detalhe,jsonb_array_length(coalesce(p.atributos->''variants'',''[]''::jsonb)) variant_count
         from public.catalog_relational_current_products p where p.ativo
           and ($1 is null or p.categoria=$1) and ($2 is null or p.ativo=$2)
           and (not $7 or coalesce(p.atributos->>''badge'','''')<>'''' or p.atributos->>''featured''=''true'' or coalesce((p.atributos->>''oldPriceCents'')::bigint,0)>p.preco_centavos)
           and ($3='''' or p.search_document like $4 or ($3~''^[0-9]+$'' and exists(
             select 1 from public.catalog_relational_identity_items(p.product) i where i.kind=''code'' and i.value=coalesce(nullif(ltrim($3,''0''),''''),''0''))))
       ), page as (select * from matched order by %s offset $5 limit $6)
       select jsonb_build_object(''total'',(select count(*) from matched),''rows'',
       coalesce((select jsonb_agg(to_jsonb(page) order by %s) from page),''[]''::jsonb))',ordering,ordering)
      into result using p_category,p_active,needle,pattern,p_offset,p_limit,coalesce(p_offers,false);
    return result;
  end if;

  needle:=public.catalog_relational_normalize(trim(coalesce(p_search,'')));
  -- Escape wildcard metacharacters; also indexes exact variant identities.
  pattern:='%'||replace(replace(replace(needle,E'\\',E'\\\\'), '%',E'\\%'),'_',E'\\_')||'%';
  execute format(
    'with matched as not materialized (
       select p.scope,p.id,p.nome,p.marca,p.categoria,p.subcategoria,p.preco_centavos,p.estoque,p.imagem_url,
         p.ativo,p.ean,p.principio_ativo,p.codigo_reduzido,p.created_at,p.updated_at,p.row_revision,
         coalesce((p.atributos->>''oldPriceCents'')::bigint,0) old_price_cents,
         coalesce(p.atributos->>''detail'','''') detalhe, jsonb_array_length(coalesce(p.atributos->''variants'',''[]''::jsonb)) variant_count
       from public.produtos p
       where p.scope=$1 and ($1<>''published'' or p.ativo) and ($2 is null or p.categoria=$2)
         and ($3 is null or p.ativo=$3)
         and (not $8 or coalesce(p.atributos->>''badge'','''')<>'''' or p.atributos->>''featured''=''true'' or coalesce((p.atributos->>''oldPriceCents'')::bigint,0)>p.preco_centavos)
         and ($4='''' or p.id in (
           select q.id from public.produtos q where q.scope=$1
             and public.catalog_relational_normalize(q.search_text || '' '' || q.id::text) like $5
           union select i.product_id from public.catalog_relational_identities i
             where i.scope=$1 and (i.value ilike $5 or (i.kind=''code'' and $4~''^[0-9]+$'' and i.value=coalesce(nullif(ltrim($4,''0''),''''),''0'')))))
     ), page as (select * from matched order by %s offset $6 limit $7)
     select jsonb_build_object(''total'',(select count(*) from matched),''rows'',
       coalesce((select jsonb_agg(to_jsonb(page) order by %s) from page),''[]''::jsonb))',ordering,ordering)
    into result using p_scope,p_category,p_active,needle,pattern,p_offset,p_limit,coalesce(p_offers,false);
  return result;
end $$;

create or replace function public.catalog_relational_detail(p_scope text,p_id bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('revision',p.row_revision,'produto',public.catalog_relational_product(p))
 from public.produtos p where p_scope='draft' and p.scope=p_scope and p.id=p_id
 union all
 select jsonb_build_object('revision',p.row_revision,'produto',p.product)
 from public.catalog_relational_current_products p where p_scope='published' and p.ativo and p.id=p_id
$$;

create or replace function public.catalog_relational_binding_rows()
returns table(source text,product_id bigint,variant_id bigint,code text)
language plpgsql stable security invoker set search_path='' as $$
begin
 if public.catalog_relational_runtime_active() then
   return query select p.scope,p.id,coalesce((v->>'id')::bigint,0),coalesce(v->>'shortCode',p.codigo_reduzido)
     from (select scope,id,atributos,codigo_reduzido from public.produtos where scope='draft'
       union all select 'published'::text,id,atributos,codigo_reduzido from public.catalog_relational_current_products) p
     left join lateral jsonb_array_elements(case when jsonb_array_length(coalesce(p.atributos->'variants','[]'))>0
      then p.atributos->'variants' else '[null]'::jsonb end) v on true;
 else
   return query with catalogs(src,catalog) as (
      select 'draft'::text,d.catalog from public.catalog_draft d where d.id=1
      union all select 'published'::text,p.catalog from
       (select catalog from public.publications where status='published' order by draft_version desc limit 1) p)
    select c.src,(p->>'id')::bigint,coalesce((v->>'id')::bigint,0),coalesce(v->>'shortCode',p->>'shortCode')
    from catalogs c cross join lateral jsonb_array_elements(c.catalog->'products') p
    left join lateral jsonb_array_elements(case when jsonb_array_length(coalesce(p->'variants','[]'))>0 then p->'variants' else '[null]'::jsonb end) v on true;
 end if;
end $$;

create or replace function public.catalog_relational_verify(p_scope text,p_expected_version bigint)
returns boolean language plpgsql stable security invoker set search_path='' as $$
declare src record; meta public.catalog_relational_meta; snap public.catalog_relational_snapshots; n bigint;
begin
 select * into src from public.catalog_relational_source(p_scope);
 if not found or src.source_version is distinct from p_expected_version then return false; end if;
 select * into meta from public.catalog_relational_meta where scope=p_scope;
 if not found or meta.source_version is distinct from src.source_version or meta.source_publication_id is distinct from src.source_publication_id
   then return false; end if;
 if p_scope='published' and public.catalog_relational_snapshot_projection_active() and src.catalog->>'relationalSnapshot'='true' then
   select * into snap from public.catalog_relational_snapshots where publication_id=meta.source_publication_id;
   if not found or snap.revision is distinct from p_expected_version or snap.product_count is distinct from meta.product_count or snap.metadata is distinct from meta.metadata or src.catalog->'snapshotCount' is distinct from to_jsonb(snap.product_count) or src.catalog-array['products','relationalSnapshot','snapshotCount']::text[] is distinct from snap.metadata then return false; end if;
   return (select count(*)=snap.product_count and coalesce(min(position),0)=0 and coalesce(max(position),-1)=snap.product_count-1 from public.catalog_relational_snapshot_products where publication_id=snap.publication_id);
 end if;
 if meta.metadata is distinct from src.catalog-'products' then return false; end if;
 select count(*) into n from public.produtos where scope=p_scope;
 if n<>meta.product_count or n<>jsonb_array_length(src.catalog->'products') then return false; end if;
 -- Exact equality including array order, complete attributes, IDs, variants and URLs.
 -- No aggregate giant JSON is reconstructed to perform the comparison.
 return not exists(select 1 from jsonb_array_elements(src.catalog->'products') with ordinality x(product,ordinal)
  left join public.produtos p on p.scope=p_scope and p.source_position=x.ordinal-1
  where p.id is null or public.catalog_relational_product(p) is distinct from x.product);
end $$;

-- Snapshot creation is a bounded admin-only operation; leave ordinary API
-- queries at their original limits, with a small reserve for this RPC only.
create or replace function public.catalog_request_relational_publication(actor_id uuid,expected_version bigint)
returns uuid language plpgsql security invoker set search_path='' set statement_timeout='15s' as $$
declare meta public.catalog_relational_meta; result_id uuid; n integer;
begin
  -- Same queue lock as legacy worker, plus one tiny metadata row locked
  -- against all relational writers. Snapshot itself is immutable.
  perform pg_advisory_xact_lock(6100201);
  if not exists(select 1 from public.team_members m where m.user_id=actor_id and m.active and m.role='admin') then raise exception 'Somente administradores podem publicar.'; end if;
  select * into meta from public.catalog_relational_meta where scope='draft' for update;
  if not found or not meta.sealed or meta.revision is distinct from expected_version then raise exception 'O catálogo mudou. Recarregue e revise antes de publicar.'; end if;
  if exists(select 1 from public.publications p where p.status in ('queued','pending','building') and p.catalog->>'relationalSnapshot' is distinct from 'true') then
    raise exception 'Aguarde o término da fila legada antes de publicar.';
  end if;
  select p.id into result_id from public.publications p join public.catalog_relational_snapshots s on s.publication_id=p.id
    where s.revision=meta.revision and p.status<>'failed' order by p.created_at desc limit 1;
  if found then return result_id; end if;
  if exists(select 1 from public.produtos p where scope='draft' and ativo and (atributos->>'imagePending'='true' or imagem_url='assets/product-pending.svg')) then
    raise exception 'Revise as fotos pendentes antes de publicar.';
  end if;
  select count(*) into n from public.produtos where scope='draft';
  if n>(case when public.catalog_relational_snapshot_projection_active() then 25000 else 10000 end) then raise exception 'Quantidade de produtos fora do limite suportado.'; end if;
  -- Existing publication status/history stays compatible. The marker is not a
  -- catalog for a browser; it can only be consumed by the updated worker.
  insert into public.publications(catalog,draft_version,status,created_by)
    values(meta.metadata||jsonb_build_object('products','[]'::jsonb,'relationalSnapshot',true,'snapshotCount',n),meta.revision,'queued',actor_id)
    returning id into result_id;
  insert into public.catalog_relational_snapshots(publication_id,revision,product_count,metadata)
    values(result_id,meta.revision,n,meta.metadata);
  insert into public.catalog_relational_snapshot_products(publication_id,id,position,product)
    select result_id,p.id,(row_number() over(order by p.source_position,p.id)-1)::integer,public.catalog_relational_product(p)
    from public.produtos p where p.scope='draft';
  return result_id;
end $$;

create or replace function public.catalog_publication_finish(publication_id uuid,worker_run text,result_status text)
returns void language plpgsql security invoker set search_path='' as $$
declare job public.publications; snap public.catalog_relational_snapshots; current_meta public.catalog_relational_meta; n integer;
begin
  if result_status not in ('published','failed') then raise exception 'Estado inválido.'; end if;
  perform pg_advisory_xact_lock(6100201);
  select * into job from public.publications where id=publication_id and status='building' and run_id=worker_run for update;
  if not found then return; end if;
  if job.catalog->>'relationalSnapshot'='true' and result_status='published' then
    select * into snap from public.catalog_relational_snapshots s where s.publication_id=job.id;
    if not found or job.catalog->'snapshotCount' is distinct from to_jsonb(snap.product_count) or job.catalog-array['products','relationalSnapshot','snapshotCount']::text[] is distinct from snap.metadata or job.draft_version is distinct from snap.revision then raise exception 'Snapshot relacional inexistente ou divergente.'; end if;
    select * into current_meta from public.catalog_relational_meta where scope='published' for update;
    if not found or not current_meta.sealed or current_meta.revision>snap.revision then raise exception 'Versão publicada mais recente ou cópia não selada.'; end if;
    select count(*) into n from public.catalog_relational_snapshot_products s where s.publication_id=job.id;
    if n<>snap.product_count or exists(
       select 1 from public.catalog_relational_snapshot_products s where s.publication_id=job.id and (s.position<0 or s.position>=n)
    ) then raise exception 'Snapshot incompleto.'; end if;
    -- Compatibility fallback only while the snapshot projection is disabled.
    -- With it enabled, the immutable rows already exist and the metadata
    -- update below switches the public view atomically without a bulk copy.
    if not public.catalog_relational_snapshot_projection_active() then
    -- Deletes only the *current relational copy* after its immutable original
    -- snapshot was verified. Legacy catalog and publication history untouched.
    delete from public.produtos where scope='published';
    insert into public.produtos(scope,id,source_position,nome,marca,categoria,subcategoria,preco_centavos,estoque,imagem_url,ativo,atributos,created_at,updated_at)
      select 'published',s.id,s.position,p->>'name',p->>'brand',p->>'category',p->>'subcategory',
        (p->>'priceCents')::bigint,(p->>'stockQuantity')::integer,p->>'imageUrl',(p->>'active')::boolean,
        p-array['id','name','brand','category','subcategory','priceCents','stockQuantity','imageUrl','active']::text[],
        (p->>'createdAt')::timestamptz,(p->>'updatedAt')::timestamptz
      from public.catalog_relational_snapshot_products s cross join lateral (select s.product p) x where s.publication_id=job.id;
    end if;
    update public.catalog_relational_meta set source_version=snap.revision,source_publication_id=job.id,
      product_count=snap.product_count,metadata=snap.metadata,revision=snap.revision,copied_at=now()
      where scope='published';
  end if;
  update public.publications set status=result_status,finished_at=now(),
    error_message=case when result_status='failed' then 'A publicação falhou no GitHub Actions.' else null end
    where id=job.id;
end $$;

-- Activation is owner-only. No flag is enabled by applying this migration.
-- If there is an existing relational snapshot, prove exact compatibility with
-- the previously promoted public copy before switching read sources.
create function public.catalog_relational_enable_snapshot_projection()
returns void language plpgsql security invoker set search_path='' as $$
declare meta public.catalog_relational_meta; job public.publications; snap public.catalog_relational_snapshots; n bigint;
begin
 perform pg_advisory_xact_lock(6100201);
 if not public.catalog_relational_runtime_active() then raise exception 'Runtime relacional não está ativo.'; end if;
 if public.catalog_relational_snapshot_projection_active() then return; end if;
 if exists(select 1 from public.publications where status in ('queued','pending','building')) then raise exception 'Aguarde o término da fila de publicação.'; end if;
 select * into meta from public.catalog_relational_meta where scope='published' and sealed for update;
 if not found then raise exception 'Cópia publicada não selada.'; end if;
 select * into job from public.publications where id=meta.source_publication_id and status='published';
 if not found or job.draft_version is distinct from meta.revision then raise exception 'Versão publicada incompatível.'; end if;
 if job.catalog->>'relationalSnapshot'='true' then
   select * into snap from public.catalog_relational_snapshots where publication_id=job.id;
   if not found or snap.product_count is distinct from meta.product_count or snap.revision is distinct from meta.revision or snap.metadata is distinct from meta.metadata or job.catalog->'snapshotCount' is distinct from to_jsonb(snap.product_count) or job.catalog-array['products','relationalSnapshot','snapshotCount']::text[] is distinct from snap.metadata then raise exception 'Snapshot não verificado.'; end if;
   select count(*) into n from public.produtos where scope='published';
   if n<>snap.product_count or exists(select 1 from public.catalog_relational_snapshot_products s left join public.produtos p on p.scope='published' and p.id=s.id
      where s.publication_id=snap.publication_id and (p.id is null or p.source_position<>s.position or public.catalog_relational_product(p) is distinct from s.product))
      or (select count(*) from public.catalog_relational_snapshot_products where publication_id=snap.publication_id)<>n then raise exception 'Snapshot e vitrine anterior não coincidem.'; end if;
 elsif not public.catalog_relational_verify('published',meta.revision) then
   raise exception 'Cópia publicada anterior não conferida.';
 end if;
 update public.catalog_relational_runtime set snapshot_projection_enabled=true where id=1;
end $$;
revoke all on function public.catalog_relational_enable_snapshot_projection() from public,anon,authenticated,service_role;
revoke all on function public.catalog_relational_public_snapshot_dto(jsonb,text,boolean),public.catalog_relational_public_snapshot_price(jsonb,text) from public,anon,authenticated;
grant execute on function public.catalog_relational_public_snapshot_dto(jsonb,text,boolean),public.catalog_relational_public_snapshot_price(jsonb,text) to service_role;
revoke all on function public.catalog_request_relational_publication(uuid,bigint),public.catalog_publication_finish(uuid,text,text) from public,anon,authenticated;
grant execute on function public.catalog_request_relational_publication(uuid,bigint),public.catalog_publication_finish(uuid,text,text) to service_role;
commit;
