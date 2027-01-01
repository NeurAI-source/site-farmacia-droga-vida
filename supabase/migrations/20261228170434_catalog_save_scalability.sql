-- Bound larger catalog writes without relaxing per-field validation or authorization.
-- Replacing functions preserves existing grants and trigger attachment; no row changes.
begin;
create or replace function public.catalog_schema_valid(payload jsonb) returns boolean
language plpgsql immutable set search_path='' as $$
declare p jsonb; v jsonb; c jsonb; sub jsonb; item jsonb; field text; code text; source text; host text; authority text; port text;
  sizes text[]; category_names text[] := '{}';
begin
  if jsonb_typeof(payload) is distinct from 'object' or octet_length(payload::text)>8000000
    or jsonb_typeof(payload->'products') is distinct from 'array'
    or jsonb_typeof(payload->'categories') is distinct from 'array' then return false; end if;
  if jsonb_array_length(payload->'products')>10000 or jsonb_array_length(payload->'categories')=0 then return false; end if;
  if payload->'expandedProductPage' is not null and payload->'expandedProductPage'<>'null'::jsonb
    and jsonb_typeof(payload->'expandedProductPage')<>'boolean' then return false; end if;
  for c in select value from jsonb_array_elements(payload->'categories') loop
    if not public.catalog_text(c->'name',160) or c->>'name'='' or jsonb_typeof(c->'subcategories') is distinct from 'array' then return false; end if;
    category_names := array_append(category_names,c->>'name');
    for sub in select value from jsonb_array_elements(c->'subcategories') loop
      if not public.catalog_text(sub->'name',160) then return false; end if;
    end loop;
  end loop;
  for p in select value from jsonb_array_elements(payload->'products') loop
    if not public.catalog_count(p->'id')
      or not public.catalog_text(p->'name',120)
      or regexp_replace(p->>'name',U&'[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]','','g')=''
      or not public.catalog_text(p->'imageUrl',2048)
      or not ((p->>'imageUrl') ~ '^https://[^[:space:]<>"'']+$'
        or ((p->>'imageUrl') ~* '^assets/[a-z0-9_./-]+\.(png|jpe?g|webp|svg)$' and position('..' in p->>'imageUrl')=0))
      or not public.catalog_count(p->'priceCents') or (p->>'priceCents')::numeric<1
      or not public.catalog_count(p->'oldPriceCents') or not public.catalog_count(p->'stockQuantity')
      or not public.catalog_text(p->'category',160) or coalesce(p->>'category','')<>all(category_names)
      or jsonb_typeof(p->'variants') is distinct from 'array' then return false; end if;
    foreach field in array array['active','featured','availableStore1','availableStore2'] loop
      if jsonb_typeof(p->field) is distinct from 'boolean' then return false; end if;
    end loop;
    foreach field in array array['brand','detail','badge','subcategory'] loop
      if not public.catalog_text(p->field,200) then return false; end if;
    end loop;
    if p->'updatedAt' is not null and p->'updatedAt'<>'null'::jsonb and not public.catalog_text(p->'updatedAt',80) then return false; end if;
    if p->'ean' is not null and p->'ean'<>'null'::jsonb
      and (not public.catalog_text(p->'ean',20) or (p->>'ean'<>'' and p->>'ean' !~ '^[0-9]{8,14}$')) then return false; end if;
    if p->'content' is not null and p->'content'<>'null'::jsonb then
      if jsonb_typeof(p->'content')<>'object' then return false; end if;
      foreach field in array array['description','purpose','benefits','usage','warnings','specifications'] loop
        if p->'content'->field is not null and p->'content'->field<>'null'::jsonb
          and not public.catalog_text(p->'content'->field,2400) then return false; end if;
      end loop;
    end if;
    if p->'contentSources' is not null and p->'contentSources'<>'null'::jsonb then
      if jsonb_typeof(p->'contentSources')<>'array' then return false; end if;
      if jsonb_array_length(p->'contentSources')>5 then return false; end if;
      for item in select value from jsonb_array_elements(p->'contentSources') loop
        if not public.catalog_text(item,1000) then return false; end if;
        source := item #>> '{}';
        if source !~ '^https://[a-zA-Z0-9.-]+(:[0-9]+)?([/?#][^[:space:]]*)?$' then return false; end if;
        authority := split_part(split_part(split_part(substring(source from 9),'/',1),'?',1),'#',1);
        host := lower(split_part(authority,':',1));
        -- Conservative DNS form compatible with URL parsing: no empty labels,
        -- literal IPs, credentials or leading/trailing hyphens. IDNs use punycode.
        if length(host)>253 or host !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$' then return false; end if;
        port := split_part(authority,':',2);
        if position(':' in authority)>0 and (length(port)>5 or port::integer not between 1 and 65535) then return false; end if;
        if host='localhost' or host ~ '\.(localhost|local|internal)$' or host ~ '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' then return false; end if;
      end loop;
    end if;
    code := coalesce(p->>'shortCode','');
    if code<>'' then
      if not public.catalog_text(p->'shortCode',40) or code !~* '^[a-z0-9._/-]{1,40}$' then return false; end if;
    end if;
    sizes := '{}';
    for v in select value from jsonb_array_elements(p->'variants') loop
      if not public.catalog_count(v->'id',9007199254740991)
        or not public.catalog_text(v->'size',15)
        or regexp_replace(v->>'size',U&'[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]','','g')='' or upper(v->>'size')=any(sizes)
        or not public.catalog_count(v->'packageQuantity') or (v->>'packageQuantity')::numeric<1
        or not public.catalog_count(v->'stockQuantity') then return false; end if;
      sizes := array_append(sizes,upper(v->>'size'));
      if v->'priceCents' is not null and v->'priceCents'<>'null'::jsonb
        and (not public.catalog_count(v->'priceCents') or (v->>'priceCents')::numeric<1) then return false; end if;
      code := coalesce(v->>'shortCode','');
      if code<>'' then
        if not public.catalog_text(v->'shortCode',40) or code !~* '^[a-z0-9._/-]{1,40}$' then return false; end if;
      end if;
    end loop;
  end loop;
  -- All values have passed the original type and range checks. Group once
  -- instead of rescanning and growing arrays for each product and code.
  if exists (
    select 1 from jsonb_array_elements(payload->'products') prod(value)
    group by (prod.value->>'id')::bigint having count(*)>1
  ) or exists (
    select 1 from jsonb_array_elements(payload->'products') prod(value)
    cross join lateral jsonb_array_elements(jsonb_build_array(prod.value)||(prod.value->'variants')) entry(value)
    where coalesce(entry.value->>'shortCode','')<>''
    group by upper(entry.value->>'shortCode') having count(*)>1
  ) then return false; end if;
  return true;
exception when others then return false;
end $$;

-- Preserve prior editorial content on changed, surviving products, in old order.
-- The first matching new product retains the legacy LIMIT 1 behavior.
create or replace function public.capture_product_content_history()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.catalog is not distinct from old.catalog then return new; end if;
  insert into public.product_content_history(product_id,catalog_version,previous_content,previous_ean)
  select (prior.value->>'id')::integer,old.version,
    coalesce(prior.value->'content','{}'::jsonb),coalesce(prior.value->>'ean','')
  from jsonb_array_elements(old.catalog->'products') with ordinality prior(value,ordinality)
  join (
    select distinct on (value->>'id') value from
      jsonb_array_elements(new.catalog->'products') with ordinality item(value,ordinality)
    order by value->>'id',ordinality
  ) current_product on current_product.value->>'id'=prior.value->>'id'
  where coalesce(prior.value->'content','{}'::jsonb) is distinct from coalesce(current_product.value->'content','{}'::jsonb)
     or coalesce(prior.value->>'ean','') is distinct from coalesce(current_product.value->>'ean','')
  order by prior.ordinality
  on conflict do nothing;
  return new;
end $$;

-- Record the same additions, edits and removals, including the original
-- authenticated actor or registration RPC actor. Match JSONB IDs as before.
create or replace function panel_private.registration_audit()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor uuid:=coalesce(auth.uid(),nullif(current_setting('app.registration_actor',true),'')::uuid);
begin
  if new.catalog->'products' is not distinct from old.catalog->'products' then return new; end if;
  with prior as materialized (
    select value,ordinality from jsonb_array_elements(old.catalog->'products') with ordinality
  ), current_products as materialized (
    select value,ordinality from jsonb_array_elements(new.catalog->'products') with ordinality
  ), first_prior as (
    select distinct on (value->'id') value from prior order by value->'id',ordinality
  ), changes as (
    select (p.value->>'id')::bigint product_id,o.value before_product,p.value after_product,0 phase,p.ordinality
    from current_products p left join first_prior o on o.value->'id'=p.value->'id'
    where o.value is distinct from p.value
    union all
    select (o.value->>'id')::bigint,o.value,null::jsonb,1,o.ordinality
    from prior o
    where not exists(select 1 from current_products p where p.value->'id'=o.value->'id')
  )
  insert into public.registration_history(product_id,actor_id,catalog_version,before_product,after_product)
  select product_id,actor,new.version,before_product,after_product from changes order by phase,ordinality;
  return new;
end $$;
commit;
