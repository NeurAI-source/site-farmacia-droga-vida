-- FASE 10: central de fotos com busca de produtos paginada.
begin;
create function public.catalog_relational_photo_page(p_offset integer,p_limit integer,p_pending boolean,p_search text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare needle text; pattern text; result jsonb; ver bigint;
begin
 if p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 30 or p_pending is null or length(coalesce(p_search,''))>160 then raise exception 'Paginação inválida.'; end if;
 select revision into ver from public.catalog_relational_meta where scope='draft' and sealed;
 if not found then raise exception 'Prepare e sele a cópia antes de editar.'; end if;
 needle:=public.catalog_relational_normalize(trim(coalesce(p_search,'')));
 pattern:='%'||replace(replace(replace(needle,chr(92),chr(92)||chr(92)), '%',chr(92)||'%'),'_',chr(92)||'_')||'%';
 with matched as not materialized (select p.* from public.produtos p where p.scope='draft'
  and (not p_pending or p.imagem_url='' or p.imagem_url='assets/product-pending.svg' or p.atributos->>'imagePending'='true'
    or exists(select 1 from jsonb_array_elements(p.atributos->'variants') v where coalesce(v->>'imageUrl','') in ('','assets/product-pending.svg') or v->>'imagePending'='true'))
  and (needle='' or public.catalog_relational_normalize(p.search_text||' '||p.id::text) like pattern or exists(select 1 from public.catalog_relational_identities i where i.scope='draft' and i.product_id=p.id and (i.value ilike pattern or (i.kind='code' and needle~'^[0-9]+$' and i.value=coalesce(nullif(ltrim(needle,'0'),''),'0')))))),
 page as (select * from matched order by nome,id offset p_offset limit p_limit)
 select jsonb_build_object('version',ver,'total',(select count(*) from matched),'rows',coalesce(jsonb_agg(jsonb_build_object('revision',p.row_revision,'produto',
 jsonb_build_object('id',p.id,'name',p.nome,'brand',p.marca,'detail',p.atributos->>'detail','ean',p.ean,'shortCode',p.codigo_reduzido,
 'imageUrl',p.imagem_url,'imagePending',p.atributos->'imagePending','photoReview',p.atributos->'photoReview','variantType',p.atributos->'variantType',
 'variants',coalesce((select jsonb_agg(jsonb_build_object('id',v->'id','size',v->'size','shadeName',v->'shadeName','detail',v->'detail','ean',v->'ean','shortCode',v->'shortCode','imageUrl',v->'imageUrl','imagePending',v->'imagePending','packageQuantity',v->'packageQuantity','photoReview',v->'photoReview')) from jsonb_array_elements(p.atributos->'variants') v),'[]')) )
 order by p.nome,p.id),'[]')) into result from page p;
 if octet_length(result::text)>1400000 then raise exception 'Página de fotos muito grande. Refine a busca.'; end if;
 return result;
end $$;
revoke all on function public.catalog_relational_photo_page(integer,integer,boolean,text) from public,anon,authenticated;
grant execute on function public.catalog_relational_photo_page(integer,integer,boolean,text) to service_role;
commit;
