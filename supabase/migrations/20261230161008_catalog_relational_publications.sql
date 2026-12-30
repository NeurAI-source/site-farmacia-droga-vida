-- FASE 5: snapshots por produto, fila existente e promoção atômica.
-- Não solicita execução GitHub ou publica automaticamente. As APIs de staging
-- ficam desativadas até coordenação explícita de todo o corte.
begin;
create table public.catalog_relational_snapshots(
  publication_id uuid primary key references public.publications(id),
  revision bigint not null,
  product_count integer not null check(product_count>=0),
  metadata jsonb not null check(jsonb_typeof(metadata)='object' and not(metadata?'products')),
  created_at timestamptz not null default now()
);
create table public.catalog_relational_snapshot_products(
  publication_id uuid not null references public.catalog_relational_snapshots(publication_id),
  id bigint not null,
  position integer not null check(position>=0),
  product jsonb not null check(jsonb_typeof(product)='object' and (product->>'id')::bigint=id),
  primary key(publication_id,id),unique(publication_id,position)
);
alter table public.catalog_relational_snapshots enable row level security;
alter table public.catalog_relational_snapshot_products enable row level security;
revoke all on public.catalog_relational_snapshots,public.catalog_relational_snapshot_products from public,anon,authenticated;
grant select,insert on public.catalog_relational_snapshots,public.catalog_relational_snapshot_products to service_role;

create function public.catalog_request_relational_publication(actor_id uuid,expected_version bigint)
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
  if n>10000 then raise exception 'Quantidade de produtos fora do limite suportado.'; end if;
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

-- Worker fetches at most 100 objects at a time. A pending or wrong-run worker
-- cannot claim the snapshot. Published snapshots may be rebuilt by the service.
create function public.catalog_relational_snapshot_page(p_publication uuid,p_worker_run text,p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare job public.publications; snap public.catalog_relational_snapshots; rows jsonb;
begin
  if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Lote inválido.'; end if;
  select * into job from public.publications where id=p_publication;
  if not found or not ((job.status='building' and p_worker_run is not null and job.run_id=p_worker_run) or (job.status='published' and p_worker_run is null)) then raise exception 'Execução não autorizada.'; end if;
  select * into snap from public.catalog_relational_snapshots where publication_id=p_publication;
  if not found then raise exception 'Snapshot relacional inexistente.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'position',position,'product',product) order by position),'[]'::jsonb)
    into rows from (select id,position,product from public.catalog_relational_snapshot_products
      where publication_id=p_publication and position>=p_offset order by position limit p_limit) t;
  return jsonb_build_object('revision',snap.revision,'total',snap.product_count,'rows',rows);
end $$;

-- Extend the existing worker's completion function without changing legacy
-- semantics. MVCC makes the current published copy appear all at once.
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
    if not found then raise exception 'Snapshot relacional inexistente.'; end if;
    select * into current_meta from public.catalog_relational_meta where scope='published' for update;
    if not found or not current_meta.sealed or current_meta.revision>snap.revision then raise exception 'Versão publicada mais recente ou cópia não selada.'; end if;
    select count(*) into n from public.catalog_relational_snapshot_products s where s.publication_id=job.id;
    if n<>snap.product_count or exists(
       select 1 from public.catalog_relational_snapshot_products s where s.publication_id=job.id and (s.position<0 or s.position>=n)
    ) then raise exception 'Snapshot incompleto.'; end if;
    -- Deletes only the *current relational copy* after its immutable original
    -- snapshot was verified. Legacy catalog and publication history untouched.
    delete from public.produtos where scope='published';
    insert into public.produtos(scope,id,source_position,nome,marca,categoria,subcategoria,preco_centavos,estoque,imagem_url,ativo,atributos,created_at,updated_at)
      select 'published',s.id,s.position,p->>'name',p->>'brand',p->>'category',p->>'subcategory',
        (p->>'priceCents')::bigint,(p->>'stockQuantity')::integer,p->>'imageUrl',(p->>'active')::boolean,
        p-array['id','name','brand','category','subcategory','priceCents','stockQuantity','imageUrl','active']::text[],
        (p->>'createdAt')::timestamptz,(p->>'updatedAt')::timestamptz
      from public.catalog_relational_snapshot_products s cross join lateral (select s.product p) x where s.publication_id=job.id;
    update public.catalog_relational_meta set source_version=snap.revision,source_publication_id=job.id,
      product_count=snap.product_count,metadata=snap.metadata,revision=snap.revision,copied_at=now()
      where scope='published';
  end if;
  update public.publications set status=result_status,finished_at=now(),
    error_message=case when result_status='failed' then 'A publicação falhou no GitHub Actions.' else null end
    where id=job.id;
end $$;

create or replace function public.catalog_retry_publication(actor_id uuid,publication_id uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare job public.publications; current_revision bigint;
begin
  perform pg_advisory_xact_lock(6100201);
  if not exists(select 1 from public.team_members m where m.user_id=actor_id and m.active and m.role='admin') then raise exception 'Somente administradores podem publicar.'; end if;
  select * into job from public.publications where id=publication_id for update;
  if not found then raise exception 'Publicação não encontrada.'; end if;
  if job.status<>'failed' then return; end if;
  if job.catalog->>'relationalSnapshot'='true' then
    select revision into current_revision from public.catalog_relational_meta where scope='draft' and sealed;
  else select version into current_revision from public.catalog_draft where id=1; end if;
  if exists(select 1 from public.publications p where p.id<>job.id and p.draft_version>=job.draft_version and p.status<>'failed')
    or job.draft_version is distinct from current_revision then
      raise exception 'Há uma versão mais recente do catálogo. Revise o rascunho atual e use Publicar no site.';
  end if;
  update public.publications set status='queued',finished_at=null,run_id=null,dispatch_state=null,dispatched_at=null,error_message=null where id=publication_id;
end $$;

revoke all on function public.catalog_request_relational_publication(uuid,bigint),public.catalog_relational_snapshot_page(uuid,text,integer,integer),
  public.catalog_publication_finish(uuid,text,text),public.catalog_retry_publication(uuid,uuid) from public,anon,authenticated;
grant execute on function public.catalog_request_relational_publication(uuid,bigint),public.catalog_relational_snapshot_page(uuid,text,integer,integer),
  public.catalog_publication_finish(uuid,text,text),public.catalog_retry_publication(uuid,uuid) to service_role;
commit;
