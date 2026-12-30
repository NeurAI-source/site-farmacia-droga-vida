-- FASE 9: remarcação e reversão por identidade, sem regravar catálogo.
begin;
create function public.catalog_relational_price_context(p_codes jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ver bigint; ids bigint[]; products jsonb;
begin
 if jsonb_typeof(p_codes) is distinct from 'array' or jsonb_array_length(p_codes)>100 or exists(select 1 from jsonb_array_elements_text(p_codes) s where s!~'^[A-Za-z0-9._/-]{1,40}$') then raise exception 'Códigos inválidos.'; end if;
 select revision into ver from public.catalog_relational_meta where scope='draft' and sealed;
 if not found then raise exception 'Prepare e sele a cópia antes de editar.'; end if;
 select array(select distinct i.product_id from jsonb_array_elements_text(p_codes) c
 join public.catalog_relational_identities i on i.scope='draft' and i.kind='code' and i.value=case when c~'^[0-9]+$' then coalesce(nullif(ltrim(c,'0'),''),'0') else upper(c) end limit 101) into ids;
 if cardinality(ids)>100 then raise exception 'Há muitos códigos duplicados. Divida o lote e revise.'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.nome,'detail',p.atributos->>'detail','priceCents',p.preco_centavos,'shortCode',p.atributos->>'shortCode',
  'variants',coalesce((select jsonb_agg(jsonb_build_object('id',v->'id','size',v->'size','shortCode',v->'shortCode','priceCents',v->'priceCents','packageQuantity',v->'packageQuantity')) from jsonb_array_elements(p.atributos->'variants') v),'[]')) order by p.id),'[]') into products
 from public.produtos p where p.scope='draft' and p.id=any(ids);
 return jsonb_build_object('version',ver,'products',products);
end $$;

create function public.catalog_relational_price_batch(p_actor uuid,p_batch uuid,p_version bigint,p_changes jsonb,p_auto boolean,p_restores uuid default null,p_email text default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare previous public.price_batches; original public.price_batches; meta public.catalog_relational_meta; req jsonb; item jsonb; code text; seen text[]:='{}';
 product jsonb; variant jsonb; target jsonb; canonical_code text; matches integer; prior bigint; amount bigint; position int;
 payloads jsonb:='{}'; operations jsonb; audit_rows jsonb:='[]'; result jsonb; pub uuid; pid bigint; v_id bigint; raw_product jsonb;
begin
 if not exists(select 1 from public.team_members where user_id=p_actor and active) then raise exception 'Usuário não autorizado.'; end if;
 if p_auto and not exists(select 1 from public.team_members where user_id=p_actor and active and role='admin') then raise exception 'Somente administradores podem publicar.'; end if;
 if p_batch is null or p_version is null or p_auto is null or jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 100 or octet_length(p_changes::text)>50000 then raise exception 'Informe de 1 a 100 produtos por lote.'; end if;
 if p_auto then perform pg_advisory_xact_lock(6100201); end if;
 select * into meta from public.catalog_relational_meta where scope='draft' and sealed for update;
 if not found then raise exception 'Prepare e sele a cópia antes de editar.'; end if;
 req:=jsonb_build_object('version',p_version,'rows',p_changes,'auto',p_auto,'restores',p_restores);
 select * into previous from public.price_batches where id=p_batch;
 if found then
  if previous.actor_id is distinct from p_actor or previous.request is distinct from req then raise exception 'Identificador de lote já utilizado.'; end if;
  return to_jsonb(previous)-'request';
 end if;
 if meta.revision is distinct from p_version then raise exception 'O catálogo mudou. Recarregue e analise o lote novamente.'; end if;
 if p_auto and not public.catalog_relational_runtime_active() then raise exception 'Publicação desativada na cópia isolada.'; end if;
 if p_restores is not null then
  select * into original from public.price_batches where id=p_restores;
  if not found or jsonb_array_length(original.changes)<>jsonb_array_length(p_changes) then raise exception 'Restauração inválida.'; end if;
 end if;
 for item in select value from jsonb_array_elements(p_changes) loop
  code:=upper(item->>'code');
  if code is null or code!~'^[A-Z0-9._/-]{1,40}$' or code=any(seen) then raise exception 'Código inválido ou repetido neste lote.'; end if;
  seen:=array_append(seen,code);
  canonical_code:=case when code~'^[0-9]+$' then coalesce(nullif(ltrim(code,'0'),''),'0') else code end;
  -- Use index to narrow the rows before checking the exact raw code and presentation.
  with candidates as (select distinct p.id,public.catalog_relational_product(p) product
   from public.catalog_relational_identities i join public.produtos p on (p.scope,p.id)=(i.scope,i.product_id)
   where i.scope='draft' and i.kind='code' and i.value=canonical_code),
   hits as (select c.product, null::jsonb variant, null::int position from candidates c where jsonb_array_length(c.product->'variants')=0 and upper(c.product->>'shortCode')=code
   union all select c.product,v.value,(v.ordinality-1)::int from candidates c cross join lateral jsonb_array_elements(c.product->'variants') with ordinality v where upper(v.value->>'shortCode')=code)
   select count(*),(jsonb_agg(hits.product)->0),(jsonb_agg(hits.variant)->0),min(hits.position) into matches,raw_product,variant,position from hits;
  if matches<>1 then raise exception 'Código inexistente ou duplicado no catálogo: %',code; end if;
  if variant='null'::jsonb then variant:=null; end if;
  pid:=(raw_product->>'id')::bigint;v_id:=(variant->>'id')::bigint;
  if item->'productId' is distinct from raw_product->'id' or coalesce(item->'variantId','null') is distinct from coalesce(variant->'id','null') then raise exception 'O produto ou apresentação mudou. Recarregue e analise.'; end if;
  if jsonb_typeof(item->'priceCents') is distinct from 'number' or item->>'priceCents'!~'^[0-9]{1,9}$' then raise exception 'Preço inválido.'; end if;
  amount:=(item->>'priceCents')::bigint;prior:=coalesce((variant->>'priceCents')::bigint,(raw_product->>'priceCents')::bigint);
  if amount not between 1 and 100000000 or item->'previousCents' is distinct from to_jsonb(prior) then raise exception 'Preço alterado ou inválido. Recarregue e analise.'; end if;
  if p_restores is not null and not exists(select 1 from jsonb_array_elements(original.changes) c where c->'productId'=item->'productId'
    and coalesce(c->'variantId','null')=coalesce(item->'variantId','null') and c->>'code'=code
    and c->'priceCents'=to_jsonb(prior) and c->'previousCents'=to_jsonb(amount)) then raise exception 'O preço mudou desde o lote original. Restauração bloqueada.'; end if;
  product:=coalesce(payloads->pid::text,raw_product);
  if variant is null then
   product:=jsonb_set(product,'{priceCents}',to_jsonb(amount));
  else
   product:=jsonb_set(product,array['variants',position::text,'priceCents'],to_jsonb(amount),true);
  end if;
  payloads:=jsonb_set(payloads,array[pid::text],product,true);
  audit_rows:=audit_rows||jsonb_build_array(jsonb_build_object('productId',pid,'variantId',v_id,'variantSize',variant->>'size','code',code,
   'name',case when variant is null then raw_product->>'name' else (raw_product->>'name')||' — '||(variant->>'size') end,
   'detail',case when variant is null then raw_product->>'detail' else 'Tamanho '||(variant->>'size')||' · pacote com '||(variant->>'packageQuantity')||' unidades' end,
   'previousCents',prior,'priceCents',amount));
 end loop;
 select jsonb_agg(jsonb_build_object('operation','patch','id',p.id,'expectedRevision',p.row_revision,
  'patch',jsonb_build_object('priceCents',x.value->'priceCents','variants',x.value->'variants')) order by p.id) into operations
 from jsonb_each(payloads) x join public.produtos p on p.scope='draft' and p.id=x.key::bigint;
 result:=public.catalog_relational_batch(p_actor,p_version,p_batch,operations,null);
 if p_auto then pub:=public.catalog_request_relational_publication(p_actor,(result->>'version')::bigint); end if;
 insert into public.price_batches(id,actor_id,actor_label,before_version,after_version,changes,request,auto_publish,publication_id,restores_id)
 values(p_batch,p_actor,coalesce(nullif(left(btrim(p_email),254),''),p_actor::text),p_version,(result->>'version')::bigint,audit_rows,req,p_auto,pub,p_restores) returning * into previous;
 return to_jsonb(previous)-'request';
end $$;
revoke all on function public.catalog_relational_price_context(jsonb),public.catalog_relational_price_batch(uuid,uuid,bigint,jsonb,boolean,uuid,text) from public,anon,authenticated;
grant execute on function public.catalog_relational_price_context(jsonb),public.catalog_relational_price_batch(uuid,uuid,bigint,jsonb,boolean,uuid,text) to service_role;
commit;
