-- FASE 2, ainda isolada: APIs internas para leitura e escrita na cópia.
-- Não habilita frontend, não troca a origem e não publica produtos.
begin;
alter table public.catalog_relational_meta add column sealed boolean not null default false,
  add column revision bigint, add column next_id bigint, add column next_position integer;
alter table public.produtos add column row_revision bigint not null default 1;

-- Índice de identidades por produto e apresentação. Não elimina colisões
-- antigas; as funções de escrita recusam novas associações conflitantes.
create table public.catalog_relational_identities(
  scope text not null, product_id bigint not null, owner_key text not null,
  kind text not null check(kind in ('code','ean','trier')), value text not null,
  primary key(scope,product_id,owner_key,kind),
  foreign key(scope,product_id) references public.produtos(scope,id) on delete cascade
);
create index catalog_relational_identity_lookup on public.catalog_relational_identities(scope,kind,value,product_id);
create index catalog_relational_identity_search on public.catalog_relational_identities using gin(value extensions.gin_trgm_ops);
alter table public.catalog_relational_identities enable row level security;
revoke all on public.catalog_relational_identities from public,anon,authenticated;
grant select,insert,delete on public.catalog_relational_identities to service_role;

create function public.catalog_relational_identity_items(p jsonb)
returns table(owner_key text,kind text,value text) language sql immutable security invoker set search_path='' as $$
  select case when x.ord=1 then 'root' else x.item->>'id' end, y.kind, y.value
  from jsonb_array_elements(jsonb_build_array(p)||coalesce(p->'variants','[]'::jsonb)) with ordinality x(item,ord)
  cross join lateral (values
    ('code',case when trim(x.item->>'shortCode')~'^[0-9]+$'
      then coalesce(nullif(ltrim(trim(x.item->>'shortCode'),'0'),''),'0')
      else upper(trim(x.item->>'shortCode')) end),
    ('ean',x.item->>'ean'),('trier',x.item->'trier'->>'id')) y(kind,value)
  where y.value is not null and y.value<>''
$$;

create function public.catalog_relational_refresh_identities()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  delete from public.catalog_relational_identities where scope=new.scope and product_id=new.id;
  insert into public.catalog_relational_identities(scope,product_id,owner_key,kind,value)
    select new.scope,new.id,i.owner_key,i.kind,i.value
    from public.catalog_relational_identity_items(public.catalog_relational_product(new)) i;
  return new;
end $$;
create trigger catalog_relational_refresh_identities after insert or update of atributos on public.produtos
for each row execute function public.catalog_relational_refresh_identities();
insert into public.catalog_relational_identities(scope,product_id,owner_key,kind,value)
select p.scope,p.id,i.owner_key,i.kind,i.value from public.produtos p
cross join lateral public.catalog_relational_identity_items(public.catalog_relational_product(p)) i;

-- Search expression matches Portuguese accent normalization for common letters.
create function public.catalog_relational_normalize(p text)
returns text language sql immutable security invoker set search_path='' as $$
  select translate(lower(coalesce(p,'')),'áàâãäéèêëíìîïóòôõöúùûüçñ','aaaaaeeeeiiiiooooouuuucn')
$$;
create index produtos_search_normalized_idx on public.produtos using gin(
  public.catalog_relational_normalize(search_text || ' ' || id::text) extensions.gin_trgm_ops);

-- Safe service-side pagination; list never returns nested attributes/bulas.
-- 50 max, deterministic ordering, exact total and server-side filters.
create function public.catalog_relational_page(p_scope text,p_offset integer,p_limit integer,p_search text,
  p_category text,p_active boolean,p_sort text,p_offers boolean default false)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare ordering text; needle text; pattern text; result jsonb;
begin
  if p_scope is null or p_scope not in ('draft','published') or p_offset is null or p_offset<0
     or p_limit is null or p_limit not between 1 and 50 or length(coalesce(p_search,''))>160 then
    raise exception 'Paginacao inválida.';
  end if;
  ordering:=case p_sort when 'name' then 'nome,id' when 'brand' then 'marca,nome,id'
    when 'category' then 'categoria,nome,id' when 'price' then 'preco_centavos,id'
    when 'price_desc' then 'preco_centavos desc,id' when 'createdAt' then 'created_at desc,id'
    when 'updatedAt' then 'updated_at desc,id' else null end;
  if ordering is null then raise exception 'Ordenação inválida.'; end if;
  needle:=public.catalog_relational_normalize(trim(coalesce(p_search,'')));
  -- Escape wildcard metacharacters; also indexes exact variant identities.
  pattern:='%'||replace(replace(replace(needle,E'\\',E'\\\\'), '%',E'\\%'),'_',E'\\_')||'%';
  execute format(
    'with matched as not materialized (
       select p.scope,p.id,p.nome,p.marca,p.categoria,p.subcategoria,p.preco_centavos,p.estoque,p.imagem_url,
         p.ativo,p.ean,p.principio_ativo,p.codigo_reduzido,p.created_at,p.updated_at,p.row_revision,
         coalesce((p.atributos->>''oldPriceCents'')::bigint,0) old_price_cents,
         coalesce(p.atributos->>''detail'','''') detalhe, jsonb_array_length(coalesce(p.atributos->''variants'',''[]''::jsonb)) variant_count
       from public.produtos p
       where p.scope=$1 and ($1<>''published'' or p.ativo) and ($2 is null or p.categoria=$2)
         and ($3 is null or p.ativo=$3)
         and (not $8 or coalesce(p.atributos->>''badge'','''')<>'''' or p.atributos->>''featured''=''true'' or coalesce((p.atributos->>''oldPriceCents'')::bigint,0)>p.preco_centavos)
         and ($4='''' or p.id in (
           select q.id from public.produtos q where q.scope=$1
             and public.catalog_relational_normalize(q.search_text || '' '' || q.id::text) like $5
           union select i.product_id from public.catalog_relational_identities i
             where i.scope=$1 and (i.value ilike $5 or (i.kind=''code'' and $4~''^[0-9]+$'' and i.value=coalesce(nullif(ltrim($4,''0''),''''),''0'')))))
     ), page as (select * from matched order by %s offset $6 limit $7)
     select jsonb_build_object(''total'',(select count(*) from matched),''rows'',
       coalesce((select jsonb_agg(to_jsonb(page) order by %s) from page),''[]''::jsonb))',ordering,ordering)
    into result using p_scope,p_category,p_active,needle,pattern,p_offset,p_limit,coalesce(p_offers,false);
  return result;
end $$;

create function public.catalog_relational_admin_meta()
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('metadata',m.metadata,'sealed',m.sealed,'version',coalesce(m.revision,m.source_version),
    'total',(select count(*) from public.produtos where scope='draft'),
    'active',(select count(*) from public.produtos where scope='draft' and ativo),
    'offers',(select count(*) from public.produtos where scope='draft' and (
      coalesce(atributos->>'badge','')<>'' or atributos->>'featured'='true' or
      coalesce((atributos->>'oldPriceCents')::bigint,0)>preco_centavos)),
    'category_counts',coalesce((select jsonb_object_agg(categoria,n) from (
      select categoria,count(*) n from public.produtos where scope='draft' group by categoria) t),'{}'::jsonb),
    'recent',coalesce((select jsonb_agg(to_jsonb(t) order by updated_at desc,id) from (
      select id,nome,categoria,preco_centavos,imagem_url,updated_at from public.produtos
      where scope='draft' order by updated_at desc,id limit 5)t),'[]'::jsonb))
  from public.catalog_relational_meta m where m.scope='draft'
$$;
create function public.catalog_relational_detail(p_scope text,p_id bigint)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('revision',p.row_revision,'produto',public.catalog_relational_product(p))
 from public.produtos p where p.scope=p_scope and p.id=p_id and (p_scope<>'published' or p.ativo)
$$;

create table public.catalog_relational_history (
  id bigint generated always as identity primary key, product_id bigint not null, actor_id uuid not null,
  revision bigint not null, operation text not null check(operation in ('insert','update','delete')),
  before_product jsonb,after_product jsonb,request_id uuid not null unique,request_hash text not null,result jsonb not null,created_at timestamptz not null default now()
);
alter table public.catalog_relational_history enable row level security;
revoke all on public.catalog_relational_history from public,anon,authenticated;
grant select,insert on public.catalog_relational_history to service_role;
grant usage,select on sequence public.catalog_relational_history_id_seq to service_role;
grant delete on public.produtos to service_role;

-- Freeze only the *copy* once verification succeeds. Until then writes fail.
create function public.catalog_relational_seal(p_scope text,p_version bigint)
returns void language plpgsql security invoker set search_path='' as $$
begin
  perform pg_advisory_xact_lock(2026123015,case p_scope when 'draft' then 1 else 2 end);
  if not public.catalog_relational_verify(p_scope,p_version) then raise exception 'Cópia não verificada.'; end if;
  update public.catalog_relational_meta m set sealed=true,revision=source_version,
    next_id=coalesce((select max(id)+1 from public.produtos where scope=p_scope),1),
    next_position=coalesce((select max(source_position)+1 from public.produtos where scope=p_scope),0)
    where scope=p_scope and not sealed;
end $$;

-- Replaying old migration after sealing may not overwrite edits.
alter function public.catalog_relational_backfill(text,bigint,integer,integer) rename to catalog_relational_backfill_unsealed;
revoke all on function public.catalog_relational_backfill_unsealed(text,bigint,integer,integer) from public,anon,authenticated,service_role;
-- security definer limited to service_role intentionally: only calls a previously
-- reviewed, parameterized migration function; no dynamic SQL or public grants.
create function public.catalog_relational_backfill(p_scope text,p_expected_version bigint,p_offset integer,p_limit integer default 100)
returns integer language plpgsql security definer set search_path='' as $$
begin
  perform pg_advisory_xact_lock(2026123015,case p_scope when 'draft' then 1 else 2 end);
  if exists(select 1 from public.catalog_relational_meta where scope=p_scope and sealed) then
    raise exception 'Cópia selada; não sobrescreva alterações.';
  end if;
  return public.catalog_relational_backfill_unsealed(p_scope,p_expected_version,p_offset,p_limit);
end $$;

-- Still service-only: caller must have verified the session at the server.
-- Validation is bounded to a single product, plus indexed identity lookups.
-- Stage API writes only the new tables; no legacy global JSON is written.
create function public.catalog_relational_write(p_actor uuid,p_operation text,p_id bigint,
  p_expected_revision bigint,p_product jsonb,p_request_id uuid)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare meta public.catalog_relational_meta; oldrow public.produtos; updated public.produtos;
  oldproduct jsonb; nextproduct jsonb; item_id bigint; next_revision bigint; variant jsonb; replay public.catalog_relational_history; fingerprint text; response jsonb;
begin
  if not exists(select 1 from public.team_members where user_id=p_actor and active) then raise exception 'Usuário não autorizado.'; end if;
  if p_request_id is null or p_operation is null or p_operation not in ('insert','update','delete') then raise exception 'Operação inválida.'; end if;
  -- Metadata is a tiny row; serialize identity/ID assignment, not a large JSON update.
  select * into meta from public.catalog_relational_meta where scope='draft' for update;
  if not found or not meta.sealed then raise exception 'Prepare e sele a cópia antes de editar.'; end if;
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('operation',p_operation,'id',p_id,'expected',p_expected_revision,'product',p_product)::text,'UTF8')),'hex');
  select * into replay from public.catalog_relational_history where request_id=p_request_id;
  if found then
    if replay.actor_id is distinct from p_actor or replay.request_hash is distinct from fingerprint then
      raise exception 'Identificador de requisição já utilizado.';
    end if;
    return replay.result;
  end if;
  if p_operation='insert' then
    if p_id is not null or p_expected_revision is not null then raise exception 'Inserção inválida.'; end if;
    item_id:=meta.next_id;
  else
    select * into oldrow from public.produtos where scope='draft' and id=p_id for update;
    if not found or oldrow.row_revision is distinct from p_expected_revision then raise exception 'Conflito: produto alterado ou removido.'; end if;
    item_id:=p_id;oldproduct:=public.catalog_relational_product(oldrow);
  end if;
  if p_operation<>'delete' then
    if jsonb_typeof(p_product) is distinct from 'object' or octet_length(p_product::text)>262144 then raise exception 'Produto inválido ou muito grande.'; end if;
    if p_operation='update' and p_product->'id' is distinct from to_jsonb(item_id) then raise exception 'ID inválido.'; end if;
    nextproduct:=p_product||jsonb_build_object('id',item_id,'updatedAt',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'createdAt',coalesce(oldproduct->>'createdAt',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
    if jsonb_typeof(nextproduct->'variants') is distinct from 'array' then raise exception 'Produto inválido.'; end if;
    nextproduct:=jsonb_set(nextproduct,'{variants}',coalesce((select jsonb_agg(v||jsonb_build_object('productId',item_id) order by ord)
      from jsonb_array_elements(nextproduct->'variants') with ordinality a(v,ord)),'[]'::jsonb));
    if not public.catalog_schema_valid(meta.metadata||jsonb_build_object('products',jsonb_build_array(nextproduct)))
       or (nextproduct->>'active'='true' and (nextproduct->>'imagePending'='true' or nextproduct->>'imageUrl'='assets/product-pending.svg')) then
      raise exception 'Produto inválido.';
    end if;
    if (select count(*) from jsonb_array_elements(nextproduct->'variants')) <>
       (select count(distinct v->>'id') from jsonb_array_elements(nextproduct->'variants') v) then raise exception 'Identificador de variante repetido.'; end if;
    for variant in select v from jsonb_array_elements(nextproduct->'variants') v loop
      if coalesce(variant->>'ean','')<>'' and (jsonb_typeof(variant->'ean')<>'string' or variant->>'ean'!~'^[0-9]{8,14}$') then raise exception 'EAN de variante inválido.'; end if;
      if variant->'oldPriceCents' is not null and variant->'oldPriceCents'<>'null'::jsonb and not public.catalog_count(variant->'oldPriceCents') then raise exception 'Preço anterior inválido.'; end if;
    end loop;
    -- Reject any NEW owner of an existing identity. Unchanged legacy
    -- collisions do not prevent unrelated product edits.
    if exists(
      select 1 from public.catalog_relational_identity_items(nextproduct) n
      where not exists(select 1 from public.catalog_relational_identities i where i.scope='draft' and i.product_id=item_id
        and (i.owner_key,i.kind,i.value)=(n.owner_key,n.kind,n.value))
        and (exists(select 1 from public.catalog_relational_identities i where i.scope='draft'
          and i.kind=n.kind and i.value=n.value and i.product_id<>item_id)
          or exists(select 1 from public.catalog_relational_identity_items(nextproduct) other
            where other.kind=n.kind and other.value=n.value and other.owner_key<>n.owner_key))
    ) then raise exception 'Identificador repetido.'; end if;
  end if;
  next_revision:=meta.revision+1;
  if p_operation='delete' then
    delete from public.produtos where scope='draft' and id=item_id;
  else
    insert into public.produtos(scope,id,source_position,nome,marca,categoria,subcategoria,preco_centavos,estoque,
      imagem_url,ativo,atributos,created_at,updated_at,row_revision)
    values('draft',item_id,coalesce(oldrow.source_position,meta.next_position),nextproduct->>'name',nextproduct->>'brand',
      nextproduct->>'category',nextproduct->>'subcategory',(nextproduct->>'priceCents')::bigint,(nextproduct->>'stockQuantity')::int,
      nextproduct->>'imageUrl',(nextproduct->>'active')::boolean,
      nextproduct-array['id','name','brand','category','subcategory','priceCents','stockQuantity','imageUrl','active']::text[],
      (nextproduct->>'createdAt')::timestamptz,(nextproduct->>'updatedAt')::timestamptz,coalesce(oldrow.row_revision,0)+1)
    on conflict(scope,id) do update set nome=excluded.nome,marca=excluded.marca,categoria=excluded.categoria,
      subcategoria=excluded.subcategoria,preco_centavos=excluded.preco_centavos,estoque=excluded.estoque,
      imagem_url=excluded.imagem_url,ativo=excluded.ativo,atributos=excluded.atributos,
      updated_at=excluded.updated_at,row_revision=excluded.row_revision
    returning * into updated;
  end if;
  update public.catalog_relational_meta set revision=next_revision,
    next_id=case when p_operation='insert' then next_id+1 else next_id end,
    next_position=case when p_operation='insert' then next_position+1 else next_position end where scope='draft';
  response:=jsonb_build_object('id',item_id,'revision',updated.row_revision,'catalog_revision',next_revision,'deleted',p_operation='delete');
  insert into public.catalog_relational_history(product_id,actor_id,revision,operation,before_product,after_product,request_id,request_hash,result)
    values(item_id,p_actor,next_revision,p_operation,oldproduct,nextproduct,p_request_id,fingerprint,response);
  return response;
end $$;

revoke all on function public.catalog_relational_identity_items(jsonb),public.catalog_relational_refresh_identities(),
public.catalog_relational_normalize(text),public.catalog_relational_page(text,integer,integer,text,text,boolean,text,boolean),
public.catalog_relational_admin_meta(),public.catalog_relational_detail(text,bigint),public.catalog_relational_seal(text,bigint),
public.catalog_relational_backfill(text,bigint,integer,integer),public.catalog_relational_write(uuid,text,bigint,bigint,jsonb,uuid)
from public,anon,authenticated;
grant execute on function public.catalog_relational_identity_items(jsonb),public.catalog_relational_refresh_identities(),
public.catalog_relational_normalize(text),public.catalog_relational_page(text,integer,integer,text,text,boolean,text,boolean),
public.catalog_relational_admin_meta(),public.catalog_relational_detail(text,bigint),public.catalog_relational_seal(text,bigint),
public.catalog_relational_backfill(text,bigint,integer,integer),public.catalog_relational_write(uuid,text,bigint,bigint,jsonb,uuid)
to service_role;
commit;
