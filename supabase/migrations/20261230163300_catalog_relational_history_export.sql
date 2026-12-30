-- FASE 11: histórico de snapshots e exportação explícita em páginas limitadas.
begin;
create function public.catalog_relational_publication_rows(p_publication uuid)
returns table(id bigint,ordinal integer,product jsonb) language sql stable security invoker set search_path='' as $$
 select p.id,p.position,p.product from public.catalog_relational_snapshot_products p where p.publication_id=p_publication
 union all
 select (x.value->>'id')::bigint,(x.ordinality-1)::integer,x.value from public.publications s
 cross join lateral jsonb_array_elements(coalesce(s.catalog->'products','[]'::jsonb)) with ordinality x
 where s.id=p_publication and s.catalog->>'relationalSnapshot' is distinct from 'true'
$$;
create function public.catalog_relational_publication_review(p_publication uuid,p_offset integer,p_change_offset integer,p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare job public.publications; prior public.publications; total integer; active_count integer; change_count integer; products jsonb; changes jsonb; metadata jsonb; before_metadata jsonb; response jsonb;
begin
 if p_offset is null or p_offset<0 or p_change_offset is null or p_change_offset<0 or p_limit is null or p_limit not between 1 and 20 then raise exception 'Página inválida.'; end if;
 select * into job from public.publications where id=p_publication;
 if not found then raise exception 'Publicação inválida.'; end if;
 select * into prior from public.publications where status='published' and draft_version<job.draft_version order by draft_version desc,created_at desc limit 1;
 metadata:=job.catalog-array['products','relationalSnapshot','snapshotCount']::text[];
 before_metadata:=prior.catalog-array['products','relationalSnapshot','snapshotCount']::text[];
 select count(*),count(*) filter(where product->>'active'='true') into total,active_count from public.catalog_relational_publication_rows(p_publication);
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',product->>'name','priceCents',product->'priceCents','active',product->'active') order by ordinal),'[]')
 into products from (select * from public.catalog_relational_publication_rows(p_publication) order by ordinal offset p_offset limit p_limit) p;
 changes:='[]';change_count:=0;
 if prior.id is not null then
  with changed as materialized (
   select coalesce(a.id,b.id) id,b.product before_product,a.product after_product
   from public.catalog_relational_publication_rows(p_publication) a full join public.catalog_relational_publication_rows(prior.id) b using(id)
   where a.product-array['updatedAt','createdAt']::text[] is distinct from b.product-array['updatedAt','createdAt']::text[]
  ), page as (select * from changed order by id offset p_change_offset limit p_limit)
  select (select count(*) from changed),coalesce(jsonb_agg(jsonb_build_object('id',id,'before',before_product,'after',after_product) order by id),'[]')
  into change_count,changes from page;
 end if;
 response:=jsonb_build_object('publication',to_jsonb(job)-'catalog','metadata',metadata,'priorMetadata',case when p_change_offset=0 then before_metadata else null end,
 'baselineVersion',prior.draft_version,'total',total,'active',active_count,'products',products,'changeTotal',change_count,'changes',changes,
 'offset',p_offset,'changeOffset',p_change_offset,'limit',p_limit);
 if octet_length(response::text)>1400000 then raise exception 'Página de histórico muito grande. Reduza o limite.'; end if;
 return response;
end $$;
create function public.catalog_relational_export_page(p_version bigint,p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare meta public.catalog_relational_meta; total int; rows jsonb; n int;
begin
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Lote inválido.'; end if;
 select * into meta from public.catalog_relational_meta where scope='draft' and sealed;
 if not found or meta.revision is distinct from p_version then raise exception 'Conflito: catálogo alterado. Reinicie a exportação.'; end if;
 select count(*) into total from public.produtos where scope='draft';
 with page as (select source_position,id,public.catalog_relational_product(p) product from public.produtos p where p.scope='draft' order by source_position,id offset p_offset limit p_limit),
 measured as (select *,sum(octet_length(product::text)+8) over(order by source_position,id) bytes from page)
 select coalesce(jsonb_agg(product order by source_position,id),'[]'),count(*) into rows,n from measured where bytes<=1200000;
 if p_offset<total and n=0 then raise exception 'Produto excede o limite de exportação.'; end if;
 return jsonb_build_object('version',meta.revision,'metadata',case when p_offset=0 then meta.metadata else null end,'total',total,'rows',rows,'nextOffset',p_offset+n);
end $$;
revoke all on function public.catalog_relational_publication_rows(uuid),public.catalog_relational_publication_review(uuid,integer,integer,integer),
 public.catalog_relational_export_page(bigint,integer,integer) from public,anon,authenticated;
grant execute on function public.catalog_relational_publication_rows(uuid),public.catalog_relational_publication_review(uuid,integer,integer,integer),
 public.catalog_relational_export_page(bigint,integer,integer) to service_role;
commit;
