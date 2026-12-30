-- FASE 14: conferência exata por registro e recuperação de cópia incompleta obsoleta.
begin;
create or replace function public.catalog_relational_verify(p_scope text,p_expected_version bigint)
returns boolean language plpgsql stable security invoker set search_path='' as $$
declare src record; meta public.catalog_relational_meta; n bigint;
begin
 select * into src from public.catalog_relational_source(p_scope);
 if not found or src.source_version is distinct from p_expected_version then return false; end if;
 select * into meta from public.catalog_relational_meta where scope=p_scope;
 if not found or meta.source_version is distinct from src.source_version or meta.source_publication_id is distinct from src.source_publication_id
   or meta.metadata is distinct from src.catalog-'products' then return false; end if;
 select count(*) into n from public.produtos where scope=p_scope;
 if n<>meta.product_count or n<>jsonb_array_length(src.catalog->'products') then return false; end if;
 -- Exact equality including array order, complete attributes, IDs, variants and URLs.
 -- No aggregate giant JSON is reconstructed to perform the comparison.
 return not exists(select 1 from jsonb_array_elements(src.catalog->'products') with ordinality x(product,ordinal)
  left join public.produtos p on p.scope=p_scope and p.source_position=x.ordinal-1
  where p.id is null or public.catalog_relational_product(p) is distinct from x.product);
end $$;
-- Owner-only recovery. Never invoked by the application/backup or automatically.
-- Only stale *unsealed* backfill rows are removable. No legacy source is deleted.
create function public.catalog_relational_reset_staging(p_scope text,p_old_version bigint,p_new_version bigint)
returns integer language plpgsql security invoker set search_path='' as $$
declare src record; meta public.catalog_relational_meta; n integer;
begin
 if p_scope not in ('draft','published') or p_old_version is null or p_new_version is null or p_old_version=p_new_version then raise exception 'Confirme versões distintas.'; end if;
 perform pg_advisory_xact_lock(6100201);
 perform pg_advisory_xact_lock(2026123015,case p_scope when 'draft' then 1 else 2 end);
 if public.catalog_relational_runtime_active() then raise exception 'Runtime ativo; recuperação de cópia proibida.'; end if;
 select * into meta from public.catalog_relational_meta where scope=p_scope for update;
 if not found or meta.sealed or meta.source_version is distinct from p_old_version then raise exception 'Cópia selada ou versão diferente. Não remova.'; end if;
 select * into src from public.catalog_relational_source(p_scope);
 if not found or src.source_version is distinct from p_new_version then raise exception 'Origem mudou. Revalide a versão atual.'; end if;
 delete from public.produtos where scope=p_scope;
 get diagnostics n=row_count;
 delete from public.catalog_relational_meta where scope=p_scope;
 return n;
end $$;
revoke all on function public.catalog_relational_reset_staging(text,bigint,bigint) from public,anon,authenticated,service_role;
-- Preserve contiguous snapshot paging while bounding each server response.
create or replace function public.catalog_relational_snapshot_page(p_publication uuid,p_worker_run text,p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare job public.publications; snap public.catalog_relational_snapshots; rows jsonb; n integer;
begin
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Lote inválido.'; end if;
 select * into job from public.publications where id=p_publication;
 if not found or not ((job.status='building' and p_worker_run is not null and job.run_id=p_worker_run) or (job.status='published' and p_worker_run is null)) then raise exception 'Execução não autorizada.'; end if;
 select * into snap from public.catalog_relational_snapshots where publication_id=p_publication;
 if not found then raise exception 'Snapshot relacional inexistente.'; end if;
 with page as (select id,position,product from public.catalog_relational_snapshot_products where publication_id=p_publication and position>=p_offset order by position limit p_limit),
 measured as (select *,sum(octet_length(product::text)+96) over(order by position) bytes from page)
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'position',position,'product',product) order by position),'[]'),count(*) into rows,n from measured where bytes<=1200000;
 if p_offset<snap.product_count and n=0 then raise exception 'Snapshot incompleto ou produto excede limite da página.'; end if;
 return jsonb_build_object('revision',snap.revision,'total',snap.product_count,'rows',rows,'nextOffset',p_offset+n,'byteLimited',n<least(p_limit,greatest(0,snap.product_count-p_offset)));
end $$;
commit;
