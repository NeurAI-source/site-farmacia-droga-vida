-- Additive capacity after the 25,000-product isolated rehearsal.
-- Keep the existing admin authorization, immutable snapshot and queue lock.
begin;
create or replace function public.catalog_request_relational_publication(actor_id uuid,expected_version bigint)
returns uuid language plpgsql security invoker set search_path='' as $$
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
  if n>25000 then raise exception 'Quantidade de produtos fora do limite suportado.'; end if;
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
revoke all on function public.catalog_request_relational_publication(uuid,bigint) from public,anon,authenticated;
grant execute on function public.catalog_request_relational_publication(uuid,bigint) to service_role;
commit;
