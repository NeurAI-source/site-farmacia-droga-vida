-- FASE 12: organização por página, proteção das classificações e histórico leve.
begin;
create function public.catalog_relational_category_guard()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.scope<>'draft' or not old.sealed or old.metadata->'categories' is not distinct from new.metadata->'categories' then return new; end if;
 if exists(select 1 from public.produtos p where p.scope='draft' and exists(
   select 1 from jsonb_array_elements(old.metadata->'categories') c where c->>'name'=p.categoria)
  and not exists(select 1 from jsonb_array_elements(new.metadata->'categories') c where c->>'name'=p.categoria))
 then raise exception 'Há produtos em uma categoria removida. Transfira-os primeiro.'; end if;
 if exists(select 1 from public.produtos p where p.scope='draft' and coalesce(p.subcategoria,'')<>'' and exists(
   select 1 from jsonb_array_elements(old.metadata->'categories') c cross join lateral jsonb_array_elements(c->'subcategories') s where c->>'name'=p.categoria and s->>'name'=p.subcategoria)
  and not exists(select 1 from jsonb_array_elements(new.metadata->'categories') c cross join lateral jsonb_array_elements(c->'subcategories') s where c->>'name'=p.categoria and s->>'name'=p.subcategoria))
 then raise exception 'Há produtos em uma subcategoria removida. Transfira-os primeiro.'; end if;
 return new;
end $$;
create trigger catalog_relational_category_guard before update of metadata on public.catalog_relational_meta
 for each row execute function public.catalog_relational_category_guard();
create function public.catalog_relational_category_page(p_offset integer,p_limit integer,p_category text,p_missing boolean)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ver bigint; result jsonb;
begin
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 50 or length(coalesce(p_category,''))>160 or p_missing is null then raise exception 'Página inválida.'; end if;
 select revision into ver from public.catalog_relational_meta where scope='draft' and sealed;
 if not found then raise exception 'Prepare e sele a cópia antes de editar.'; end if;
 with matched as not materialized (select p.id,p.nome,p.categoria,p.subcategoria,p.atributos->'classification' classification,p.row_revision
 from public.produtos p where p.scope='draft' and (p_category is null or categoria=p_category)
 and (not p_missing or (coalesce(p.subcategoria,'')='' and p.atributos->'classification'->>'locked' is distinct from 'true'))),
 page as (select * from matched order by id offset p_offset limit p_limit)
 select jsonb_build_object('version',ver,'total',(select count(*) from matched),'rows',coalesce(jsonb_agg(jsonb_build_object('revision',row_revision,'produto',jsonb_build_object('id',id,'name',nome,'category',categoria,'subcategory',subcategoria,'classification',classification)) order by id),'[]'))
 into result from page;
 return result;
end $$;
create function public.catalog_relational_category_history(p_offset integer,p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb;
begin
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 30 then raise exception 'Página inválida.'; end if;
 with matched as not materialized (select h.* from public.catalog_relational_history h where h.before_product is not null and h.after_product is not null
 and (h.before_product->'category',h.before_product->'subcategory',h.before_product->'classification') is distinct from (h.after_product->'category',h.after_product->'subcategory',h.after_product->'classification')),
 page as (select * from matched order by revision desc,id desc offset p_offset limit p_limit)
 select jsonb_build_object('total',(select count(*) from matched),'rows',coalesce(jsonb_agg(jsonb_build_object('id',product_id,'name',after_product->>'name','revision',revision,'actor',actor_id,'createdAt',created_at,
 'before',jsonb_build_object('category',before_product->>'category','subcategory',before_product->>'subcategory','classification',before_product->'classification'),
 'after',jsonb_build_object('category',after_product->>'category','subcategory',after_product->>'subcategory','classification',after_product->'classification')) order by revision desc,id desc),'[]')) into result from page;
 return result;
end $$;
revoke all on function public.catalog_relational_category_guard(),public.catalog_relational_category_page(integer,integer,text,boolean),public.catalog_relational_category_history(integer,integer) from public,anon,authenticated;
grant execute on function public.catalog_relational_category_guard(),public.catalog_relational_category_page(integer,integer,text,boolean),public.catalog_relational_category_history(integer,integer) to service_role;
commit;
