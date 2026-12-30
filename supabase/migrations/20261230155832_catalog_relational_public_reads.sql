-- FASE 4: leituras públicas preparadas mas NÃO ativadas.
-- O serviço do site só pode consultar o escopo publicado e selado.
begin;
create function public.catalog_relational_public_item(p_id bigint,p_variant bigint,p_item jsonb,p_store text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; cache record; credit jsonb; code text;
begin
  select coalesce(jsonb_object_agg(key,value),'{}'::jsonb) into result
  from jsonb_each(p_item) where key=any(array[
    'id','name','brand','detail','ean','barcode','priceCents','oldPriceCents','stockQuantity',
    'category','subcategory','activeIngredient','dosage','family','imageUrl','active','featured',
    'availableStore1','availableStore2','badge','tone','sortOrder','createdAt','updatedAt',
    'variantType','shortCode','size','shadeName','packageQuantity','offerStartsAt','offerEndsAt']);
  -- Public photo credit only; no review notes, internal IDs, actor or source metadata.
  credit:=p_item->'photoReview';
  if credit->>'imageUrl'=p_item->>'imageUrl' and credit->'source'->>'provider'='open-beauty-facts'
     and credit->'source'->>'ean'~'^[0-9]{8,14}$' then
    result:=result||jsonb_build_object('photoReview',jsonb_build_object('imageUrl',credit->>'imageUrl',
      'processing',credit->'processing' is not null and credit->'processing'<>'null'::jsonb,
      'source',jsonb_build_object('provider','open-beauty-facts','ean',credit->'source'->>'ean',
         'attribution',left(credit->'source'->>'attribution',250))));
  end if;
  code:=p_item->>'shortCode';
  if code~'^[0-9]{1,12}$' then
    select i.stock_quantity,i.availability,i.external_price_cents,i.external_regular_price_cents,i.last_trier_sync_at
      into cache from public.trier_inventory i where i.product_id=p_id and i.variant_id=p_variant
      and i.store_id=p_store and i.trier_reduced_code~'^[0-9]{1,12}$'
      and coalesce(nullif(ltrim(i.trier_reduced_code,'0'),''),'0')=coalesce(nullif(ltrim(code,'0'),''),'0')
      and i.last_trier_sync_at between now()-interval '1 hour' and now()+interval '1 minute'
      and i.external_price_cents>0 and i.stock_quantity is not null and i.availability is not null;
    if found then
      result:=result||jsonb_build_object('priceCents',cache.external_price_cents,
        'oldPriceCents',case when cache.external_regular_price_cents>cache.external_price_cents then cache.external_regular_price_cents else null end,
        'stockQuantity',greatest(0,cache.stock_quantity),'trierAvailable',cache.availability,'trierUpdatedAt',cache.last_trier_sync_at);
    end if;
  end if;
  return result;
end $$;
create function public.catalog_relational_public_dto(p public.produtos,p_store text,p_detail boolean default false)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare product jsonb:=public.catalog_relational_product(p); result jsonb; variants jsonb;
begin
  result:=public.catalog_relational_public_item(p.id,0,product,p_store);
  select coalesce(jsonb_agg(public.catalog_relational_public_item(p.id,(v->>'id')::bigint,v,p_store) order by ord),'[]'::jsonb)
    into variants from jsonb_array_elements(coalesce(product->'variants','[]'::jsonb)) with ordinality x(v,ord);
  result:=result||jsonb_build_object('variants',variants);
  -- The existing page reads explicit specs; optional editorial text only in detail, never in list.
  if p_detail and jsonb_typeof(product->'content')='object' then
    result:=result||jsonb_build_object('content',(select coalesce(jsonb_object_agg(key,value),'{}'::jsonb)
      from jsonb_each(product->'content') where key=any(array['description','purpose','benefits','usage','warnings','specifications'])));
  end if;
  return result;
end $$;

create function public.catalog_relational_public_search(p public.produtos)
returns text language sql immutable security invoker set search_path='' as $$
  select public.catalog_relational_normalize(p.search_text||' '||p.id::text||' '||p.categoria||' '||p.subcategoria||' '||
    coalesce(p.atributos->>'detail','')||' '||coalesce((select string_agg(coalesce(v->>'size','')||' '||coalesce(v->>'shadeName','')||' '||coalesce(v->>'shortCode','')||' '||coalesce(v->>'ean',''),' ')
       from jsonb_array_elements(coalesce(p.atributos->'variants','[]'::jsonb)) v),''))
$$;
create index produtos_public_search_idx on public.produtos using gin(public.catalog_relational_public_search(produtos) extensions.gin_trgm_ops)
where scope='published' and ativo;
create index produtos_public_facets_idx on public.produtos(scope,ativo,categoria,subcategoria,marca,id);

-- Only price-filtered/price-sorted requests compute price for every matching row.
-- On ordinary browse/search the DTO is built only for the selected page.
create function public.catalog_relational_public_price(p public.produtos,p_store text)
returns table(price bigint,discount integer) language sql stable security invoker set search_path='' as $$
  with items as (
    select 0::bigint variant,p.codigo_reduzido code,p.preco_centavos price,
      (p.atributos->>'oldPriceCents')::bigint old_price,0::bigint ord
      where jsonb_array_length(coalesce(p.atributos->'variants','[]'))=0
    union all
    select (v->>'id')::bigint,v->>'shortCode',coalesce((v->>'priceCents')::bigint,p.preco_centavos),
      (v->>'oldPriceCents')::bigint,ord
      from jsonb_array_elements(coalesce(p.atributos->'variants','[]')) with ordinality t(v,ord)
  ), prices as (
    select coalesce(i.external_price_cents,x.price) price,
      case when i.product_id is not null then i.external_regular_price_cents else x.old_price end old_price,x.ord
    from items x left join public.trier_inventory i
      on i.product_id=p.id and i.variant_id=x.variant and i.store_id=p_store
      and x.code~'^[0-9]{1,12}$' and i.trier_reduced_code~'^[0-9]{1,12}$'
      and coalesce(nullif(ltrim(i.trier_reduced_code,'0'),''),'0')=coalesce(nullif(ltrim(x.code,'0'),''),'0')
      and i.last_trier_sync_at between now()-interval '1 hour' and now()+interval '1 minute'
      and i.external_price_cents>0 and i.stock_quantity is not null and i.availability is not null
  )
  select price,case when old_price>price then round(100*(1-price::numeric/old_price))::integer else 0 end
    from prices order by price,ord limit 1
$$;

create function public.catalog_relational_public_page(p_offset integer,p_limit integer,p_search text,
  p_category text,p_subcategory text,p_brand text,p_min bigint,p_max bigint,p_offers boolean,p_featured boolean,
  p_sort text,p_ids jsonb,p_store text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare pattern text; ordering text; needs_price boolean; result jsonb;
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
create function public.catalog_relational_public_detail(p_id bigint,p_store text)
returns jsonb language sql stable security invoker set search_path='' as $$
  select public.catalog_relational_public_dto(p,p_store,true) from public.produtos p
  join public.catalog_relational_meta m on m.scope=p.scope and m.sealed
  where p.scope='published' and p.ativo and p.id=p_id
$$;
create function public.catalog_relational_public_meta()
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('version',coalesce(m.revision,m.source_version),'categories',m.metadata->'categories',
    'expandedProductPage',coalesce((m.metadata->>'expandedProductPage')::boolean,false),
    'total',(select count(*) from public.produtos where scope='published' and ativo),
    'facets',coalesce((select jsonb_agg(jsonb_build_object('category',categoria,'subcategory',subcategoria,'brand',marca,'count',n))
     from (select categoria,subcategoria,marca,count(*) n from public.produtos where scope='published' and ativo group by categoria,subcategoria,marca) g),'[]'::jsonb))
  from public.catalog_relational_meta m where m.scope='published' and m.sealed
$$;
revoke all on function public.catalog_relational_public_item(bigint,bigint,jsonb,text),public.catalog_relational_public_dto(public.produtos,text,boolean),
  public.catalog_relational_public_search(public.produtos),public.catalog_relational_public_price(public.produtos,text),
  public.catalog_relational_public_page(integer,integer,text,text,text,text,bigint,bigint,boolean,boolean,text,jsonb,text),
  public.catalog_relational_public_detail(bigint,text),public.catalog_relational_public_meta() from public,anon,authenticated;
grant execute on function public.catalog_relational_public_item(bigint,bigint,jsonb,text),public.catalog_relational_public_dto(public.produtos,text,boolean),
  public.catalog_relational_public_search(public.produtos),public.catalog_relational_public_price(public.produtos,text),
  public.catalog_relational_public_page(integer,integer,text,text,text,text,bigint,bigint,boolean,boolean,text,jsonb,text),
  public.catalog_relational_public_detail(bigint,text),public.catalog_relational_public_meta() to service_role;
commit;
