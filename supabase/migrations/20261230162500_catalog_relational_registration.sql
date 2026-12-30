-- FASE 8: importação Trier por itens revisados, sem carregar o catálogo inteiro.
begin;
create function public.catalog_registration_words(s text)
returns text language sql immutable parallel safe set search_path='' as $$
 select trim(regexp_replace(lower(regexp_replace(normalize(coalesce(s,''),NFD),U&'[\0300-\036F]','','g')),'[^a-z0-9]+',' ','g'))
$$;
create function public.catalog_registration_tokens(s text)
returns text[] language sql immutable parallel safe set search_path='' as $$
 select array(select distinct x from unnest(string_to_array(
  regexp_replace(regexp_replace(regexp_replace(regexp_replace(public.catalog_registration_words(s),
   '([0-9])(ml|mg|kg|g|l)\y','\1 \2','g'),'\m(sh|shamp|xampu)\M','shampoo','g'),
   '\m(cond|condic)\M','condicionador','g'),'\m(fr|frd)\M','fralda','g'),' ')) x where x<>'')
$$;
create index catalog_registration_name_tokens on public.produtos using gin(public.catalog_registration_tokens(nome)) where scope='draft';
create function public.catalog_relational_registration_context(p_candidates jsonb,p_target_ids jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare meta public.catalog_relational_meta; ids bigint[]; result jsonb; brands jsonb; max_variant bigint;
begin
 if jsonb_typeof(p_candidates) is distinct from 'array' or jsonb_array_length(p_candidates)>30
    or octet_length(p_candidates::text)>50000
    or jsonb_typeof(p_target_ids) is distinct from 'array' or jsonb_array_length(p_target_ids)>30 then raise exception 'Revise até 30 itens por lote.'; end if;
 select * into meta from public.catalog_relational_meta where scope='draft' and sealed;
 if not found then raise exception 'Prepare e sele a cópia antes de editar.'; end if;
 with candidates as (select c,public.catalog_registration_words(c->>'name') words,public.catalog_registration_tokens(c->>'name') tokens
      from jsonb_array_elements(p_candidates) c),
 exact_ids as (select distinct i.product_id from candidates c
    cross join lateral public.catalog_relational_identity_items(c.c) key
    join public.catalog_relational_identities i on i.scope='draft' and i.kind=key.kind and i.value=key.value),
 similar_ids as (select distinct p.id from candidates c join public.produtos p on p.scope='draft'
    and public.catalog_registration_tokens(p.nome)&&c.tokens
    cross join lateral (select public.catalog_registration_tokens(p.nome) tokens) t
    cross join lateral (select count(*) n from unnest(t.tokens) w where w=any(c.tokens)) common
    where (coalesce(c.c->>'brand','')='' or coalesce(p.marca,'')='' or public.catalog_registration_words(c.c->>'brand')=public.catalog_registration_words(p.marca))
    and ((least(cardinality(c.tokens),cardinality(t.tokens))<2 and c.words<>'' and c.words=public.catalog_registration_words(p.nome))
     or (common.n>=2 and common.n::numeric/(cardinality(c.tokens)+cardinality(t.tokens)-common.n)>=0.7)))
 select array(select product_id from exact_ids union select id from similar_ids union select value::bigint from jsonb_array_elements_text(p_target_ids) limit 101) into ids;
 if cardinality(ids)>100 then raise exception 'Muitos possíveis cadastros semelhantes. Divida a consulta em lotes menores.'; end if;
 result:=public.catalog_relational_details(to_jsonb(ids));
 if octet_length(result::text)>1400000 then raise exception 'Muitos detalhes para revisar. Divida a consulta em lotes menores.'; end if;
 select coalesce(jsonb_agg(marca order by marca),'[]'::jsonb) into brands from (select distinct marca from public.produtos where scope='draft' and marca<>'') b;
 select coalesce(max((v->>'id')::bigint),0)+1 into max_variant from public.produtos p cross join lateral jsonb_array_elements(coalesce(p.atributos->'variants','[]')) v where p.scope='draft';
 return jsonb_build_object('version',meta.revision,'metadata',meta.metadata,'rows',result,'brands',brands,
 'nextId',meta.next_id,'nextVariantId',max_variant,'baseCount',meta.next_position);
end $$;

create function public.catalog_relational_registration_commit(p_actor uuid,p_version bigint,p_batch uuid,p_operations jsonb,
 p_metadata jsonb,p_request jsonb,p_report jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare prior public.registration_batches; result jsonb; report_row jsonb; op jsonb; i integer:=0; new_version bigint;
begin
 if not exists(select 1 from public.team_members where user_id=p_actor and active and role in ('admin','owner')) then raise exception 'Usuário não autorizado.'; end if;
 perform 1 from public.catalog_relational_meta where scope='draft' and sealed for update;
 if not found then raise exception 'Prepare e sele a cópia antes de editar.'; end if;
 select * into prior from public.registration_batches where id=p_batch;
 if found then
  if prior.actor_id is distinct from p_actor or prior.request is distinct from p_request then raise exception 'Identificador de lote já utilizado.'; end if;
  return jsonb_build_object('version',prior.version,'report',prior.report,'completed',true);
 end if;
 if jsonb_typeof(p_operations) is distinct from 'array' or jsonb_array_length(p_operations)>30 or
    jsonb_typeof(p_report) is distinct from 'array' or jsonb_array_length(p_report)>30 then raise exception 'Cadastro inválido.'; end if;
 if jsonb_array_length(p_operations)=0 and p_metadata is null then
  select revision into new_version from public.catalog_relational_meta where scope='draft';
  if new_version is distinct from p_version then raise exception 'Conflito: catálogo alterado. Recarregue e revise.'; end if;
 else
  result:=public.catalog_relational_batch(p_actor,p_version,p_batch,p_operations,p_metadata);
  new_version:=(result->>'version')::bigint;
  for op in select value from jsonb_array_elements(p_operations) loop
    if op->'product'->'id' is distinct from result->'results'->i->'id' then raise exception 'Relatório de importação inconsistente.'; end if;
    i:=i+1;
  end loop;
 end if;
 for report_row in select value from jsonb_array_elements(p_report) loop
  if report_row->>'status'<>'ignored' and not exists(select 1 from jsonb_array_elements(coalesce(result->'results','[]')) r where r->'id'=report_row->'productId') then
   raise exception 'Relatório de importação inconsistente.';
  end if;
 end loop;
 insert into public.registration_batches(id,actor_id,request,version,report) values(p_batch,p_actor,p_request,new_version,p_report);
 return jsonb_build_object('version',new_version,'report',p_report,'completed',true);
end $$;
revoke all on function public.catalog_registration_words(text),public.catalog_registration_tokens(text),public.catalog_relational_registration_context(jsonb,jsonb),
 public.catalog_relational_registration_commit(uuid,bigint,uuid,jsonb,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.catalog_registration_words(text),public.catalog_registration_tokens(text),public.catalog_relational_registration_context(jsonb,jsonb),
 public.catalog_relational_registration_commit(uuid,bigint,uuid,jsonb,jsonb,jsonb,jsonb) to service_role;
commit;
