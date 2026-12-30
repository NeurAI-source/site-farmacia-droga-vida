-- FASE 7: operações limitadas e atômicas, sem receber catálogo completo.
begin;
create table public.catalog_relational_batches(
  id uuid primary key,actor_id uuid not null,request_hash text not null,
  before_revision bigint not null,after_revision bigint not null,
  operation_count integer not null check(operation_count between 0 and 100),
  before_metadata jsonb,after_metadata jsonb,result jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.catalog_relational_batches enable row level security;
revoke all on public.catalog_relational_batches from public,anon,authenticated;
grant select,insert on public.catalog_relational_batches to service_role;

create function public.catalog_relational_batch(p_actor uuid,p_expected_version bigint,p_request_id uuid,
  p_operations jsonb,p_metadata_patch jsonb default null)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare meta public.catalog_relational_meta; previous public.catalog_relational_batches; fingerprint text;
  nextmeta jsonb; oldmeta jsonb; op jsonb; ord bigint; item_id bigint; row_version bigint; product jsonb;
  operation text; rid uuid; result jsonb; results jsonb:='[]'; after_version bigint; n integer;
begin
  if not exists(select 1 from public.team_members where user_id=p_actor and active) then raise exception 'Usuário não autorizado.'; end if;
  if p_request_id is null or p_expected_version is null or jsonb_typeof(p_operations) is distinct from 'array'
     or jsonb_array_length(p_operations)>100 or octet_length(p_operations::text)>1500000
     or (jsonb_array_length(p_operations)=0 and p_metadata_patch is null) then raise exception 'Lote inválido.'; end if;
  if p_metadata_patch is not null and (jsonb_typeof(p_metadata_patch) is distinct from 'object'
      or octet_length(p_metadata_patch::text)>128000
      or exists(select 1 from jsonb_object_keys(p_metadata_patch) k where k not in ('categories','categoryIntelligence','expandedProductPage'))) then
    raise exception 'Configuração inválida.';
  end if;
  select * into meta from public.catalog_relational_meta where scope='draft' for update;
  if not found or not meta.sealed then raise exception 'Prepare e sele a cópia antes de editar.'; end if;
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('version',p_expected_version,'operations',p_operations,'metadata',p_metadata_patch)::text,'UTF8')),'hex');
  select * into previous from public.catalog_relational_batches where id=p_request_id;
  if found then
    if previous.actor_id is distinct from p_actor or previous.request_hash is distinct from fingerprint then raise exception 'Identificador de lote já utilizado.'; end if;
    return previous.result;
  end if;
  if meta.revision is distinct from p_expected_version then raise exception 'Conflito: catálogo alterado. Recarregue e revise.'; end if;
  oldmeta:=meta.metadata;nextmeta:=oldmeta||coalesce(p_metadata_patch,'{}'::jsonb);
  if not public.catalog_schema_valid(nextmeta||jsonb_build_object('products','[]'::jsonb)) then raise exception 'Configuração inválida.'; end if;
  if oldmeta is distinct from nextmeta then
    update public.catalog_relational_meta set metadata=nextmeta,revision=revision+1 where scope='draft';
  end if;
  if exists(select 1 from jsonb_array_elements(p_operations) x where jsonb_typeof(x)<>'object') then raise exception 'Lote inválido.'; end if;
  if exists(select 1 from jsonb_array_elements(p_operations) x where coalesce(x->>'operation','')<>'insert' group by x->>'id' having count(*)>1) then raise exception 'Produto repetido no lote.'; end if;
  for op,ord in select value,ordinality from jsonb_array_elements(p_operations) with ordinality loop
    operation:=op->>'operation';item_id:=(op->>'id')::bigint;row_version:=(op->>'expectedRevision')::bigint;
    if operation='patch' then
      if jsonb_typeof(op->'patch') is distinct from 'object' or exists(
        select 1 from jsonb_object_keys(op->'patch') k where k not in ('active','featured','badge','brand','detail','category','subcategory',
          'classification','imageUrl','imagePending','registration','photoReview','reviewIgnores','priceCents','oldPriceCents','stockQuantity','variants')
      ) then raise exception 'Alteração inválida.'; end if;
      select public.catalog_relational_product(p) into product from public.produtos p where p.scope='draft' and p.id=item_id and p.row_revision=row_version;
      if not found then raise exception 'Conflito: produto alterado ou removido.'; end if;
      product:=product||(op->'patch');operation:='update';
    elsif operation in ('update','insert') then product:=op->'product';
    elsif operation='delete' then product:=null;
    else raise exception 'Operação inválida.'; end if;
    rid:=substr(encode(sha256(convert_to(p_request_id::text||':'||ord::text,'UTF8')),'hex'),1,32)::uuid;
    result:=public.catalog_relational_write(p_actor,operation,item_id,row_version,product,rid);
    results:=results||jsonb_build_array(result);
  end loop;
  if exists(select 1 from public.produtos p where p.scope='draft' and not exists(
    select 1 from jsonb_array_elements(nextmeta->'categories') c where c->>'name'=p.categoria)) then
    raise exception 'Há produtos em uma categoria removida. Reclassifique-os antes.';
  end if;
  select revision into after_version from public.catalog_relational_meta where scope='draft';
  n:=jsonb_array_length(p_operations);
  result:=jsonb_build_object('version',after_version,'results',results,'completed',true);
  insert into public.catalog_relational_batches(id,actor_id,request_hash,before_revision,after_revision,operation_count,before_metadata,after_metadata,result)
    values(p_request_id,p_actor,fingerprint,p_expected_version,after_version,n,
      case when oldmeta is distinct from nextmeta then oldmeta else null end,
      case when oldmeta is distinct from nextmeta then nextmeta else null end,result);
  return result;
end $$;

-- Indexed lookup for an explicit set of product IDs used by a reviewed batch.
-- No full catalog materialized in the API; row/detail shape is bounded.
create function public.catalog_relational_details(p_ids jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if jsonb_typeof(p_ids) is distinct from 'array' or jsonb_array_length(p_ids)>100 then raise exception 'Lote inválido.'; end if;
  if exists(select 1 from jsonb_array_elements(p_ids) x where jsonb_typeof(x)<>'number' or (x#>>'{}')::numeric not between 0 and 100000000 or trunc((x#>>'{}')::numeric)<>(x#>>'{}')::numeric) then raise exception 'IDs inválidos.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('revision',p.row_revision,'produto',public.catalog_relational_product(p)) order by p.id)
    from public.produtos p where p.scope='draft' and p.id in (select value::bigint from jsonb_array_elements_text(p_ids))),'[]'::jsonb);
end $$;
revoke all on function public.catalog_relational_batch(uuid,bigint,uuid,jsonb,jsonb),public.catalog_relational_details(jsonb) from public,anon,authenticated;
grant execute on function public.catalog_relational_batch(uuid,bigint,uuid,jsonb,jsonb),public.catalog_relational_details(jsonb) to service_role;
commit;
