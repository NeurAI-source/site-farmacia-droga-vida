-- Keep promotion reads bounded and independent from inventory writes.
alter table public.trier_inventory add column last_trier_price_sync_at timestamptz;

create table public.trier_provider_lock (
  id integer primary key check (id=1),
  run_id uuid,
  lease_until timestamptz
);
insert into public.trier_provider_lock(id) values (1);
alter table public.trier_provider_lock enable row level security;
revoke all on public.trier_provider_lock from public,anon,authenticated;
grant select,insert,update on public.trier_provider_lock to service_role;

create table public.trier_discount_sync_state (
  id integer primary key check (id=1),
  store_id text,
  run_id uuid,
  started_at timestamptz,
  finished_at timestamptz,
  lease_until timestamptz,
  cursor_code text,
  summary jsonb not null default '{}'::jsonb
);
insert into public.trier_discount_sync_state(id) values (1);
alter table public.trier_discount_sync_state enable row level security;
revoke all on public.trier_discount_sync_state from public,anon,authenticated;
grant select,insert,update on public.trier_discount_sync_state to service_role;

-- Both scheduled jobs share one provider lock, so the same pharmacy never has
-- overlapping Trier API requests from stock and discount synchronization.
create or replace function public.trier_claim_sync(minutes integer, integrated_store text) returns uuid
language plpgsql security definer set search_path='' as $$
declare claimed uuid;
begin
  if minutes is null or minutes < 1 or minutes > 1440 or integrated_store is null or integrated_store='' then raise exception 'Invalid configuration'; end if;
  update public.trier_provider_lock set run_id=gen_random_uuid(),lease_until=now()+interval '30 minutes'
    where id=1 and (lease_until is null or lease_until<now()) returning run_id into claimed;
  if claimed is null then return null; end if;
  update public.trier_sync_state set started_at=now(),lease_until=now()+interval '30 minutes',store_id=integrated_store,run_id=claimed
    where id=1 and (store_id is null or store_id=integrated_store)
      and (lease_until is null or lease_until<now())
      and (started_at is null or started_at<now()-make_interval(mins=>minutes));
  if not found then
    update public.trier_provider_lock set run_id=null,lease_until=null where id=1 and run_id=claimed;
    return null;
  end if;
  return claimed;
end $$;

create or replace function public.trier_finish_sync(result_summary jsonb, run_id uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update public.trier_sync_state s set summary=result_summary,finished_at=now(),lease_until=null
    where s.id=1 and s.run_id=trier_finish_sync.run_id and s.lease_until>now();
  if not found then raise exception 'Expired or superseded sync'; end if;
  update public.trier_provider_lock set run_id=null,lease_until=null where id=1 and run_id=trier_finish_sync.run_id;
  return true;
end $$;

create function public.trier_claim_discount_sync(minutes integer, integrated_store text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare claimed uuid; saved_cursor text;
begin
  if minutes is null or minutes < 1 or minutes > 1440 or integrated_store is null or integrated_store='' then raise exception 'Invalid configuration'; end if;
  update public.trier_provider_lock set run_id=gen_random_uuid(),lease_until=now()+interval '10 minutes'
    where id=1 and (lease_until is null or lease_until<now()) returning run_id into claimed;
  if claimed is null then return null; end if;
  update public.trier_discount_sync_state set started_at=now(),lease_until=now()+interval '10 minutes',store_id=integrated_store,run_id=claimed
    where id=1 and (store_id is null or store_id=integrated_store)
      and (lease_until is null or lease_until<now())
      and (started_at is null or started_at<now()-make_interval(mins=>minutes))
    returning cursor_code into saved_cursor;
  if not found then
    update public.trier_provider_lock set run_id=null,lease_until=null where id=1 and run_id=claimed;
    return null;
  end if;
  return jsonb_build_object('run_id',claimed,'cursor_code',saved_cursor);
end $$;

create function public.trier_apply_discount(payload jsonb, run_id uuid) returns boolean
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
  if not exists(select 1 from public.catalog_draft d, jsonb_array_elements(d.catalog->'products') p
    where d.id=1 and p->>'id'=oldrow.product_id::text and
      (oldrow.variant_id=0 or exists(select 1 from jsonb_array_elements(coalesce(p->'variants','[]')) v where v->>'id'=oldrow.variant_id::text))) then return false; end if;
  if oldrow.last_trier_price_sync_at >= (payload->>'fetchedAt')::timestamptz then return false; end if;
  update public.trier_inventory set external_price_cents=(payload->>'priceCents')::bigint,
    external_regular_price_cents=case when payload->>'regularPriceCents' is null then null else (payload->>'regularPriceCents')::bigint end,
    last_trier_price_sync_at=(payload->>'fetchedAt')::timestamptz
    where product_id=oldrow.product_id and variant_id=oldrow.variant_id returning * into newrow;
  insert into public.trier_inventory_audit(product_id,variant_id,previous_value,new_value,source)
    values(oldrow.product_id,oldrow.variant_id,to_jsonb(oldrow),to_jsonb(newrow),'Trier discount sync');
  return true;
end $$;

create function public.trier_apply_discount_batch(payloads jsonb, run_id uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare item jsonb; applied integer:=0;
begin
  if jsonb_typeof(payloads) is distinct from 'array' then raise exception 'Invalid discount batch'; end if;
  if jsonb_array_length(payloads)<1 or jsonb_array_length(payloads)>15 then raise exception 'Invalid discount batch'; end if;
  for item in select value from jsonb_array_elements(payloads) loop
    if not public.trier_apply_discount(item,run_id) then raise exception 'Discount mapping changed'; end if;
    applied=applied+1;
  end loop;
  return applied;
end $$;

create function public.trier_finish_discount_sync(result_summary jsonb, run_id uuid, next_cursor text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update public.trier_discount_sync_state s set summary=result_summary,finished_at=now(),lease_until=null,cursor_code=next_cursor
    where s.id=1 and s.run_id=trier_finish_discount_sync.run_id and s.lease_until>now();
  if not found then raise exception 'Expired or superseded discount sync'; end if;
  update public.trier_provider_lock set run_id=null,lease_until=null where id=1 and run_id=trier_finish_discount_sync.run_id;
  return true;
end $$;

revoke all on function public.trier_claim_sync(integer,text),public.trier_finish_sync(jsonb,uuid),
  public.trier_claim_discount_sync(integer,text),public.trier_apply_discount(jsonb,uuid),
  public.trier_apply_discount_batch(jsonb,uuid),public.trier_finish_discount_sync(jsonb,uuid,text) from public,anon,authenticated;
grant execute on function public.trier_claim_sync(integer,text),public.trier_finish_sync(jsonb,uuid),
  public.trier_claim_discount_sync(integer,text),public.trier_apply_discount(jsonb,uuid),public.trier_apply_discount_batch(jsonb,uuid),
  public.trier_finish_discount_sync(jsonb,uuid,text) to service_role;

create or replace function public.trier_run_scheduled_discount_sync() returns bigint
language plpgsql security definer set search_path='' as $$
declare capability text; request_id bigint;
begin
  if exists(select 1 from public.trier_provider_lock where id=1 and lease_until>now()) then return null; end if;
  select decrypted_secret into capability from vault.decrypted_secrets where name='trier_schedule_token';
  if capability is null then raise exception 'Trier scheduler capability missing'; end if;
  select net.http_post(url:='https://bzhsnoqlbhjaaheugpku.supabase.co/functions/v1/trier-api',
    headers:=jsonb_build_object('Content-Type','application/json','x-trier-schedule',capability),
    body:='{"action":"discount-sync"}'::jsonb,timeout_milliseconds:=10000) into request_id;
  return request_id;
end $$;
revoke all on function public.trier_run_scheduled_discount_sync() from public,anon,authenticated,service_role;
select cron.schedule('trier-discount-sync','*/5 * * * *','select public.trier_run_scheduled_discount_sync();');
select cron.alter_job((select jobid from cron.job where jobname='trier-discount-sync'),active:=true);
