-- Bounded product-price scan: one Trier page contains up to 30 reduced codes.
-- Preserve the existing lease, per-product checks and transactional audit.
create or replace function public.trier_apply_discount_batch(payloads jsonb, run_id uuid) returns integer
language plpgsql security definer set search_path='' as $$
declare item jsonb; applied integer:=0;
begin
  if jsonb_typeof(payloads) is distinct from 'array' then raise exception 'Invalid discount batch'; end if;
  if jsonb_array_length(payloads)<1 or jsonb_array_length(payloads)>30 then raise exception 'Invalid discount batch'; end if;
  for item in select value from jsonb_array_elements(payloads) loop
    if not public.trier_apply_discount(item,run_id) then raise exception 'Discount mapping changed'; end if;
    applied=applied+1;
  end loop;
  return applied;
end $$;
