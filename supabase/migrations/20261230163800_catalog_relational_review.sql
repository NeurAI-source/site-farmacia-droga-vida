-- FASE 13: revisão inteligente e histórico por produto, cache somente dos IDs da página.
begin;
create function public.catalog_relational_review_page(p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ver bigint; ids bigint[]; rows jsonb; inventory jsonb; total int;
begin
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 20 then raise exception 'Página inválida.'; end if;
 select revision into ver from public.catalog_relational_meta where scope='draft' and sealed;
 if not found then raise exception 'Prepare e sele a cópia antes de editar.'; end if;
 select count(*) into total from public.produtos where scope='draft';
 select array(select id from public.produtos where scope='draft' order by id offset p_offset limit p_limit) into ids;
 rows:=public.catalog_relational_details(to_jsonb(ids));
 select coalesce(jsonb_agg(jsonb_build_object('product_id',i.product_id,'variant_id',i.variant_id,'trier_reduced_code',i.trier_reduced_code,'last_trier_sync_at',i.last_trier_sync_at,
 'external_price_cents',i.external_price_cents,'external_regular_price_cents',i.external_regular_price_cents,'availability',i.availability,'external_status',i.external_status) order by i.product_id,i.variant_id),'[]')
 into inventory from public.trier_inventory i where i.store_id='2' and i.product_id=any(ids);
 if octet_length(rows::text)+octet_length(inventory::text)>1400000 then raise exception 'Página de revisão muito grande. Reduza o limite.'; end if;
 return jsonb_build_object('version',ver,'total',total,'rows',rows,'inventory',inventory);
end $$;
create function public.catalog_relational_registration_history_page(p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 30 then raise exception 'Página inválida.'; end if;
 select jsonb_build_object('total',(select count(*) from public.catalog_relational_history),'rows',coalesce(jsonb_agg(to_jsonb(h) order by id desc),'[]'))
 into result from (select id,product_id,actor_id,revision catalog_version,created_at,operation,coalesce(after_product->>'name',before_product->>'name') name
 from public.catalog_relational_history order by id desc offset p_offset limit p_limit) h;
 return result;
end $$;
create function public.catalog_relational_registration_history_detail(p_id bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('id',id,'before_product',before_product,'after_product',after_product) from public.catalog_relational_history where id=p_id
$$;
revoke all on function public.catalog_relational_review_page(integer,integer),public.catalog_relational_registration_history_page(integer,integer),
 public.catalog_relational_registration_history_detail(bigint) from public,anon,authenticated;
grant execute on function public.catalog_relational_review_page(integer,integer),public.catalog_relational_registration_history_page(integer,integer),
 public.catalog_relational_registration_history_detail(bigint) to service_role;
commit;
