create or replace function public.trier_finish_discount_sync(result_summary jsonb, run_id uuid, next_cursor text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update public.trier_discount_sync_state s set summary=result_summary,finished_at=now(),lease_until=null,cursor_code=next_cursor
    where s.id=1 and s.run_id=trier_finish_discount_sync.run_id and s.lease_until>now();
  if not found then raise exception 'Expired or superseded discount sync'; end if;
  update public.trier_provider_lock as lock_row set run_id=null,lease_until=null
    where lock_row.id=1 and lock_row.run_id=trier_finish_discount_sync.run_id;
  return true;
end $$;
