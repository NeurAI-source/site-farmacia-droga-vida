-- FASE 6: preparação do corte coordenado e lookups Trier por linha.
-- A configuração singleton nasce DESLIGADA. Não a altere antes de um rollout
-- especificamente aprovado, com escritores antigos congelados e cópia validada.
begin;
create table public.catalog_relational_runtime(id integer primary key check(id=1),enabled boolean not null default false,activated_at timestamptz);
insert into public.catalog_relational_runtime(id) values(1);
alter table public.catalog_relational_runtime enable row level security;
revoke all on public.catalog_relational_runtime from public,anon,authenticated,service_role;
grant select on public.catalog_relational_runtime to service_role;
create function public.catalog_relational_runtime_active()
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((select enabled from public.catalog_relational_runtime where id=1),false)
$$;

-- SQL-owner-only activation. Call only after worker/Edge/frontend deployment
-- is approved and legacy editors are paused. Exact comparison rejects a staged
-- trial that edited data, a newer origin version or incomplete backfill.
create function public.catalog_relational_activate(p_draft_version bigint,p_published_version bigint)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(6100201);
  lock table public.catalog_draft,public.publications in share row exclusive mode;
  if public.catalog_relational_runtime_active() then return; end if;
  if exists(select 1 from public.publications where status in ('queued','pending','building')) then raise exception 'A fila de publicação ainda está em andamento.'; end if;
  if not public.catalog_relational_verify('draft',p_draft_version) or not public.catalog_relational_verify('published',p_published_version) then
    raise exception 'Cópia ou versão mudou. Não ative.';
  end if;
  perform public.catalog_relational_seal('draft',p_draft_version);
  perform public.catalog_relational_seal('published',p_published_version);
  update public.catalog_relational_runtime set enabled=true,activated_at=now() where id=1;
end $$;
revoke all on function public.catalog_relational_activate(bigint,bigint) from public,anon,authenticated,service_role;

-- Old API paths must not write after a coordinated cutover. Legacy remains
-- unchanged while disabled. Do not delete the old source or historical tables.
create function public.catalog_relational_guard_legacy()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if public.catalog_relational_runtime_active() and (tg_table_name='catalog_draft' or new.catalog->>'relationalSnapshot' is distinct from 'true') then
   raise exception 'Catálogo legado bloqueado após a migração relacional.';
 end if;
 return new;
end $$;
create trigger a_catalog_relational_guard_draft before insert or update of catalog on public.catalog_draft
 for each row execute function public.catalog_relational_guard_legacy();
create trigger a_catalog_relational_guard_publications before insert or update of catalog on public.publications
 for each row execute function public.catalog_relational_guard_legacy();

-- Only one root row and its own variants are inspected in relational mode.
create function public.catalog_has_inventory_identity(p_product_id bigint,p_variant_id bigint)
returns boolean language plpgsql stable security invoker set search_path='' as $$
begin
 if public.catalog_relational_runtime_active() then
   return exists(select 1 from public.produtos p where scope='draft' and id=p_product_id
      and (p_variant_id=0 or exists(select 1 from jsonb_array_elements(coalesce(p.atributos->'variants','[]')) v where (v->>'id')::bigint=p_variant_id)));
 end if;
 return exists(select 1 from public.catalog_draft d cross join lateral jsonb_array_elements(d.catalog->'products') p
   where d.id=1 and p->>'id'=p_product_id::text
     and (p_variant_id=0 or exists(select 1 from jsonb_array_elements(coalesce(p->'variants','[]')) v where v->>'id'=p_variant_id::text)));
end $$;

-- Preserve exact reduced code strings and explicit parent/variant mapping.
create function public.catalog_relational_binding_rows()
returns table(source text,product_id bigint,variant_id bigint,code text)
language plpgsql stable security invoker set search_path='' as $$
begin
 if public.catalog_relational_runtime_active() then
   return query select p.scope,p.id,coalesce((v->>'id')::bigint,0),coalesce(v->>'shortCode',p.codigo_reduzido)
     from public.produtos p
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

-- Same binding rules as the previously reviewed production fix (#113),
-- with source rows selected by the runtime switch. Counts grouped once.
create or replace function public.trier_refresh_bindings(integrated_store text) returns integer
language plpgsql security definer set search_path='' as $$
declare affected integer; moved integer;
begin
 if integrated_store is distinct from '2' then raise exception 'Wrong store'; end if;
 perform pg_advisory_xact_lock(743298,2);
 with bindings as materialized(select * from public.catalog_relational_binding_rows()),
 counts as (select source,code,count(*) n from bindings group by source,code)
 update public.trier_inventory i set product_id=d.product_id,variant_id=d.variant_id
 from bindings d join counts dc on dc.source='draft' and dc.code=d.code and dc.n=1
 join counts pc on pc.source='published' and pc.code=d.code and pc.n=1
 where d.source='draft' and d.code~'^[0-9]{1,12}$' and d.code<>'46295'
   and i.store_id=integrated_store and i.trier_reduced_code=d.code
   and (i.product_id,i.variant_id)<>(d.product_id,d.variant_id)
   and exists(select 1 from bindings b where b.source='published' and b.code=d.code and (b.product_id,b.variant_id)=(d.product_id,d.variant_id))
   and not exists(select 1 from bindings b where (b.product_id,b.variant_id)=(i.product_id,i.variant_id))
   and not exists(select 1 from public.trier_inventory t where (t.product_id,t.variant_id)=(d.product_id,d.variant_id));
 get diagnostics moved=row_count;
 with bindings as materialized(select * from public.catalog_relational_binding_rows())
 insert into public.trier_inventory(product_id,variant_id,trier_reduced_code,store_id)
 select d.product_id,d.variant_id,d.code,integrated_store from bindings d
 where d.source='draft' and d.code~'^[0-9]{1,12}$' and d.code<>'46295'
 and not (exists(select 1 from public.trier_inventory i where i.trier_reduced_code=d.code and (i.product_id,i.variant_id)<>(d.product_id,d.variant_id))
   and not exists(select 1 from bindings b where b.source='published' and b.code=d.code and (b.product_id,b.variant_id)=(d.product_id,d.variant_id)))
 on conflict(product_id,variant_id) do update set
    trier_reduced_code=excluded.trier_reduced_code,trier_product_id=null,ean=null,
    external_price_cents=null,external_regular_price_cents=null,stock_quantity=null,availability=null,last_trier_sync_at=null
  where trier_inventory.store_id=excluded.store_id and trier_inventory.trier_reduced_code is distinct from excluded.trier_reduced_code;
 get diagnostics affected=row_count;
 return affected+moved;
end $$;
revoke all on function public.catalog_relational_runtime_active(),public.catalog_relational_guard_legacy(),public.catalog_has_inventory_identity(bigint,bigint),public.catalog_relational_binding_rows(),public.trier_refresh_bindings(text) from public,anon,authenticated;
grant execute on function public.catalog_relational_runtime_active(),public.catalog_has_inventory_identity(bigint,bigint),public.catalog_relational_binding_rows(),public.trier_refresh_bindings(text) to service_role;

-- Last production material-change audit logic, only identity lookup replaced.
create or replace function public.trier_apply_inventory(payload jsonb, run_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare oldrow public.trier_inventory; newrow public.trier_inventory; matched integer; priority integer;
begin
  -- Hold the lease row lock until this inventory write/audit transaction completes.
  perform 1 from public.trier_sync_state s where s.id=1 and s.run_id=trier_apply_inventory.run_id and s.lease_until>now() for update;
  if not found then raise exception 'Expired or superseded sync'; end if;
  if payload->>'storeId' is distinct from (select store_id from public.trier_sync_state where id=1)
    then raise exception 'Store mismatch'; end if;
  if jsonb_typeof(payload->'stockQuantity') is distinct from 'number'
    or jsonb_typeof(payload->'available') is distinct from 'boolean'
    or payload->>'fetchedAt' is null or coalesce(payload->>'name','')=''
    or (payload ? 'priceCents' and (jsonb_typeof(payload->'priceCents') is distinct from 'number'
      or (payload->>'priceCents')::numeric <> trunc((payload->>'priceCents')::numeric))) then raise exception 'Invalid inventory'; end if;
  if payload->>'regularPriceCents' is not null and (jsonb_typeof(payload->'regularPriceCents') is distinct from 'number' or (payload->>'regularPriceCents')::numeric<>trunc((payload->>'regularPriceCents')::numeric)) then raise exception 'Invalid promotion'; end if;
  -- Match only explicit, reviewed identifiers. Names never participate.
  select min(case when trier_product_id=payload->>'externalId' then 1
    when trier_reduced_code=payload->>'reducedCode' then 2 when ean=payload->>'ean' then 3 end)
    into priority from public.trier_inventory where store_id=payload->>'storeId';
  if priority is null then return false; end if;
  select count(*) into matched from public.trier_inventory where store_id=payload->>'storeId' and
    (case priority when 1 then trier_product_id=payload->>'externalId'
      when 2 then trier_reduced_code=payload->>'reducedCode' when 3 then ean=payload->>'ean' end);
  if matched <> 1 then raise exception 'Ambiguous identifier'; end if;
  select * into oldrow from public.trier_inventory where store_id=payload->>'storeId' and
    (case priority when 1 then trier_product_id=payload->>'externalId'
      when 2 then trier_reduced_code=payload->>'reducedCode' when 3 then ean=payload->>'ean' end) for update;
  if exists(select 1 from public.trier_inventory i where i.store_id=payload->>'storeId'
    and (i.product_id,i.variant_id)<>(oldrow.product_id,oldrow.variant_id)
    and (i.trier_product_id=payload->>'externalId' or i.trier_reduced_code=payload->>'reducedCode' or i.ean=payload->>'ean')) then raise exception 'Identifier conflict'; end if;
  if (oldrow.trier_product_id is not null and payload->>'externalId' is not null and oldrow.trier_product_id<>payload->>'externalId')
    or (oldrow.trier_reduced_code is not null and payload->>'reducedCode' is not null and oldrow.trier_reduced_code<>payload->>'reducedCode')
    or (oldrow.ean is not null and payload->>'ean' is not null and oldrow.ean<>payload->>'ean') then raise exception 'Identifier conflict'; end if;
  if not public.catalog_has_inventory_identity(oldrow.product_id,oldrow.variant_id) then return false; end if;
  if oldrow.last_trier_sync_at >= (payload->>'fetchedAt')::timestamptz then return false; end if;
  update public.trier_inventory set external_name=payload->>'name',external_description=coalesce(payload->>'description',external_description),
    external_price_cents=coalesce((payload->>'priceCents')::bigint,external_price_cents),
    external_regular_price_cents=case when payload ? 'regularPriceCents' then (payload->>'regularPriceCents')::bigint when payload ? 'priceCents' then null else external_regular_price_cents end,
    stock_quantity=(payload->>'stockQuantity')::numeric, availability=(payload->>'available')::boolean,
    external_status=payload->>'status',last_trier_sync_at=(payload->>'fetchedAt')::timestamptz
    where product_id=oldrow.product_id and variant_id=oldrow.variant_id returning * into newrow;
  -- Freshness is still persisted above, but no business event occurred if only sync timestamps changed.
  if (to_jsonb(oldrow) - array['last_trier_sync_at','last_trier_price_sync_at']::text[])
    is distinct from (to_jsonb(newrow) - array['last_trier_sync_at','last_trier_price_sync_at']::text[]) then
    insert into public.trier_inventory_audit(product_id,variant_id,previous_value,new_value)
      values(oldrow.product_id,oldrow.variant_id,to_jsonb(oldrow),to_jsonb(newrow));
  end if;
  return true;
end $$;
revoke all on function public.trier_apply_inventory(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.trier_apply_inventory(jsonb,uuid) to service_role;

create or replace function public.trier_apply_discount(payload jsonb, run_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare oldrow public.trier_inventory; newrow public.trier_inventory; matched integer; code text;
begin
  perform 1 from public.trier_discount_sync_state s join public.trier_provider_lock l on l.id=1
    where s.id=1 and s.run_id=trier_apply_discount.run_id and s.lease_until>now()
      and l.run_id=trier_apply_discount.run_id and l.lease_until>now() for update of s,l;
  if not found then raise exception 'Expired or superseded discount sync'; end if;
  code=payload->>'reducedCode';
  if payload->>'storeId' is distinct from (select store_id from public.trier_discount_sync_state where id=1)
    or code is null or code !~ '^[0-9]{1,12}$'
    or jsonb_typeof(payload->'priceCents') is distinct from 'number'
    or (payload->>'priceCents')::numeric<>trunc((payload->>'priceCents')::numeric)
    or (payload->>'priceCents')::bigint<=0
    or payload->>'fetchedAt' is null
    or (payload ? 'regularPriceCents' and payload->'regularPriceCents'<>'null'::jsonb and
      (jsonb_typeof(payload->'regularPriceCents') is distinct from 'number' or
       (payload->>'regularPriceCents')::numeric<>trunc((payload->>'regularPriceCents')::numeric))) then raise exception 'Invalid discount'; end if;
  if payload->>'regularPriceCents' is not null and (payload->>'regularPriceCents')::bigint<=(payload->>'priceCents')::bigint then raise exception 'Invalid promotion'; end if;
  select count(*) into matched from public.trier_inventory where store_id=payload->>'storeId' and trier_reduced_code=code;
  if matched<>1 then raise exception 'Ambiguous reduced code'; end if;
  select * into oldrow from public.trier_inventory where store_id=payload->>'storeId' and trier_reduced_code=code for update;
  if not public.catalog_has_inventory_identity(oldrow.product_id,oldrow.variant_id) then return false; end if;
  if oldrow.last_trier_price_sync_at >= (payload->>'fetchedAt')::timestamptz then return false; end if;
  update public.trier_inventory set external_price_cents=(payload->>'priceCents')::bigint,
    external_regular_price_cents=case when payload->>'regularPriceCents' is null then null else (payload->>'regularPriceCents')::bigint end,
    last_trier_price_sync_at=(payload->>'fetchedAt')::timestamptz
    where product_id=oldrow.product_id and variant_id=oldrow.variant_id returning * into newrow;
  -- Freshness is still persisted above, but no business event occurred if only sync timestamps changed.
  if (to_jsonb(oldrow) - array['last_trier_sync_at','last_trier_price_sync_at']::text[])
    is distinct from (to_jsonb(newrow) - array['last_trier_sync_at','last_trier_price_sync_at']::text[]) then
    insert into public.trier_inventory_audit(product_id,variant_id,previous_value,new_value,source)
      values(oldrow.product_id,oldrow.variant_id,to_jsonb(oldrow),to_jsonb(newrow),'Trier discount sync');
  end if;
  return true;
end $$;
revoke all on function public.trier_apply_discount(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.trier_apply_discount(jsonb,uuid) to service_role;

commit;
