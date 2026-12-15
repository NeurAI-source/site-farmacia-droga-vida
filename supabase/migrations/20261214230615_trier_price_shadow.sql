-- Additive shadow model. Nothing here changes the public price or inventory.
create table public.trier_price_runs (
  id uuid primary key default gen_random_uuid(),
  store_id text not null check (store_id ~ '^[0-9]{1,12}$'),
  reduced_code text not null check (reduced_code ~ '^[0-9]{1,12}$'),
  requested_sources text[] not null,
  status text not null check (status in ('running','complete','failed')),
  error_code text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  check (cardinality(requested_sources) between 1 and 6),
  check (status <> 'complete' or (error_code is null and finished_at is not null))
);

create table public.trier_price_observations (
  run_id uuid not null references public.trier_price_runs(id),
  store_id text not null check (store_id ~ '^[0-9]{1,12}$'),
  reduced_code text not null check (reduced_code ~ '^[0-9]{1,12}$'),
  source text not null check (source in ('product','best','payment_condition','flyer','partner','progressive')),
  offer_key text not null,
  source_reference text,
  label text,
  price_list_type text,
  discount_percent numeric check (discount_percent between 0 and 100),
  sale_price_cents bigint check (sale_price_cents between 1 and 100000000),
  regular_price_cents bigint check (regular_price_cents between 1 and 100000000),
  ecommerce_price_cents bigint check (ecommerce_price_cents between 1 and 100000000),
  payment_conditions jsonb not null default '[]'::jsonb check (jsonb_typeof(payment_conditions)='array'),
  weekdays jsonb not null default '[]'::jsonb check (jsonb_typeof(weekdays)='array'),
  minimum_quantity integer check (minimum_quantity > 0),
  valid_from_raw text,
  valid_until_raw text,
  valid_from timestamptz,
  valid_until timestamptz,
  eligibility text not null check (eligibility in ('unconditional','conditional','unknown')),
  provider_changed_at timestamptz,
  observed_at timestamptz not null default now(),
  primary key (run_id,source,offer_key),
  check (regular_price_cents is null or sale_price_cents is null or regular_price_cents >= sale_price_cents),
  check (valid_until is null or valid_from is null or valid_until >= valid_from)
);

create index trier_price_observations_lookup on public.trier_price_observations(store_id,reduced_code,observed_at desc);
create index trier_price_runs_lookup on public.trier_price_runs(store_id,reduced_code,started_at desc);

alter table public.trier_price_runs enable row level security;
alter table public.trier_price_observations enable row level security;
revoke all on public.trier_price_runs, public.trier_price_observations from public, anon, authenticated;
grant select,insert,update on public.trier_price_runs to service_role;
grant select,insert on public.trier_price_observations to service_role;

comment on table public.trier_price_observations is 'Staged Trier prices; only complete runs are eligible for later review. Never read by the storefront.';

-- Share only the provider lease with stock/discount jobs; shadow reads never
-- claim either sync state or update the active cache.
create function public.trier_claim_price_shadow() returns uuid
language plpgsql security definer set search_path='' as $$
declare claimed uuid;
begin
  update public.trier_provider_lock set run_id=gen_random_uuid(),lease_until=now()+interval '3 minutes'
    where id=1 and (lease_until is null or lease_until<now()) returning run_id into claimed;
  return claimed;
end $$;

create function public.trier_release_price_shadow(lease uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update public.trier_provider_lock set run_id=null,lease_until=null
    where id=1 and run_id=lease;
  return found;
end $$;

revoke all on function public.trier_claim_price_shadow(),public.trier_release_price_shadow(uuid) from public,anon,authenticated;
grant execute on function public.trier_claim_price_shadow(),public.trier_release_price_shadow(uuid) to service_role;
