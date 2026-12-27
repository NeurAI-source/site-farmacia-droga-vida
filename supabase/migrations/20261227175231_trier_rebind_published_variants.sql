-- A reviewed standalone product may become a variant under a different local ID.
-- Keep the unique Trier identity and its cache; never transfer a draft-only or
-- ambiguous binding, and never rewrite historical audit records.
create or replace function public.trier_refresh_bindings(integrated_store text) returns integer
language plpgsql security definer set search_path='' as $$
declare
  affected integer;
  moved integer;
  draft_catalog jsonb;
  published_catalog jsonb;
begin
  if integrated_store is distinct from '2' then raise exception 'Wrong store'; end if;
  -- Serialize binding refreshes, which occur before acquiring the sync lease.
  perform pg_advisory_xact_lock(743298,2);
  select catalog into draft_catalog from public.catalog_draft where id=1;
  select catalog into published_catalog from public.publications
    where status='published' order by draft_version desc limit 1;
  with catalogs(source,catalog) as (values ('draft',draft_catalog),('published',published_catalog)),
  bindings as (
    select source,(p->>'id')::bigint product_id,coalesce((v->>'id')::bigint,0) variant_id,
      coalesce(v->>'shortCode',p->>'shortCode') code
    from catalogs c cross join lateral jsonb_array_elements(c.catalog->'products') p
    left join lateral jsonb_array_elements(case when jsonb_array_length(coalesce(p->'variants','[]'))>0
      then p->'variants' else '[null]'::jsonb end) v on true
  )
  update public.trier_inventory i set product_id=d.product_id,variant_id=d.variant_id
  from bindings d
  where d.source='draft' and d.code ~ '^[0-9]{1,12}$' and d.code<>'46295'
    and i.store_id=integrated_store and i.trier_reduced_code=d.code
    and (i.product_id,i.variant_id)<>(d.product_id,d.variant_id)
    and (select count(*) from bindings b where b.source='draft' and b.code=d.code)=1
    and (select count(*) from bindings b where b.source='published' and b.code=d.code)=1
    and exists(select 1 from bindings b where b.source='published' and b.code=d.code
      and (b.product_id,b.variant_id)=(d.product_id,d.variant_id))
    and not exists(select 1 from bindings b where (b.product_id,b.variant_id)=(i.product_id,i.variant_id))
    and not exists(select 1 from public.trier_inventory t where (t.product_id,t.variant_id)=(d.product_id,d.variant_id));
  get diagnostics moved=row_count;

  with catalogs(source,catalog) as (values ('draft',draft_catalog),('published',published_catalog)),
  bindings as (
    select source,(p->>'id')::bigint product_id,coalesce((v->>'id')::bigint,0) variant_id,
      coalesce(v->>'shortCode',p->>'shortCode') code
    from catalogs c cross join lateral jsonb_array_elements(c.catalog->'products') p
    left join lateral jsonb_array_elements(case when jsonb_array_length(coalesce(p->'variants','[]'))>0
      then p->'variants' else '[null]'::jsonb end) v on true
  )
  insert into public.trier_inventory(product_id,variant_id,trier_reduced_code,store_id)
  select d.product_id,d.variant_id,d.code,integrated_store
  from bindings d
  where d.source='draft' and d.code ~ '^[0-9]{1,12}$' and d.code<>'46295'
    -- A reassignment not yet published must wait. An ambiguous published
    -- reassignment still fails closed on the unique index rather than guessing.
    and not (
      exists(select 1 from public.trier_inventory i where i.trier_reduced_code=d.code
        and (i.product_id,i.variant_id)<>(d.product_id,d.variant_id))
      and not exists(select 1 from bindings b where b.source='published' and b.code=d.code
        and (b.product_id,b.variant_id)=(d.product_id,d.variant_id))
    )
  on conflict(product_id,variant_id) do update set
    trier_reduced_code=excluded.trier_reduced_code,trier_product_id=null,ean=null,
    external_price_cents=null,external_regular_price_cents=null,stock_quantity=null,availability=null,last_trier_sync_at=null
  where trier_inventory.store_id=excluded.store_id and trier_inventory.trier_reduced_code is distinct from excluded.trier_reduced_code;
  get diagnostics affected=row_count;
  return affected+moved;
end $$;
revoke all on function public.trier_refresh_bindings(text) from public,anon,authenticated;
grant execute on function public.trier_refresh_bindings(text) to service_role;
