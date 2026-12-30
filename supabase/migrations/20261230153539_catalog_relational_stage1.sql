-- FASE 1: preparação isolada, sem substituir catálogo, alterar publicação,
-- permissões existentes, arquivos do Storage ou sincronização Trier.
-- As tabelas só têm acesso pelo service_role e pelo administrador SQL.
begin;
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create table public.catalog_relational_meta (
  scope text primary key check (scope in ('draft','published')),
  source_version bigint not null,
  source_publication_id uuid,
  product_count integer not null check (product_count >= 0),
  metadata jsonb not null check (jsonb_typeof(metadata) = 'object' and not (metadata ? 'products')),
  copied_at timestamptz not null default now()
);

create table public.produtos (
  scope text not null references public.catalog_relational_meta(scope),
  id bigint not null check (id between 0 and 100000000),
  source_position integer not null check (source_position >= 0),
  nome text not null check (length(nome) between 1 and 120),
  marca text not null,
  categoria text not null,
  subcategoria text not null,
  preco_centavos bigint not null check (preco_centavos between 1 and 100000000),
  estoque integer not null check (estoque between 0 and 100000000),
  imagem_url text not null check (length(imagem_url) <= 2048),
  ativo boolean not null,
  -- Demais propriedades de UM produto. Inclui variantes, classificação,
  -- fotos e códigos ERP, mantendo inclusive campos ainda desconhecidos.
  atributos jsonb not null check (jsonb_typeof(atributos) = 'object'
    and not (atributos ?| array['id','name','brand','category','subcategory','priceCents','stockQuantity','imageUrl','active'])),
  ean text generated always as (atributos->>'ean') stored,
  principio_ativo text generated always as (atributos->>'activeIngredient') stored,
  codigo_reduzido text generated always as (atributos->>'shortCode') stored,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  search_text text generated always as (
    nome || ' ' || marca || ' ' || coalesce(atributos->>'ean','') || ' ' ||
    coalesce(atributos->>'activeIngredient','') || ' ' || coalesce(atributos->>'shortCode','')
  ) stored,
  primary key (scope,id),
  unique (scope,source_position)
);
create index produtos_nome_idx on public.produtos(scope,nome,id);
create index produtos_ean_idx on public.produtos(scope,ean) where ean is not null and ean <> '';
create index produtos_categoria_idx on public.produtos(scope,categoria,subcategoria,nome,id);
create index produtos_principio_ativo_idx on public.produtos(scope,principio_ativo);
create index produtos_ativo_nome_idx on public.produtos(scope,ativo,nome,id);
create index produtos_created_at_idx on public.produtos(scope,created_at desc,id);
create index produtos_updated_at_idx on public.produtos(scope,updated_at desc,id);
create index produtos_preco_idx on public.produtos(scope,preco_centavos,id);
create index produtos_marca_idx on public.produtos(scope,marca,nome,id);
create index produtos_codigo_idx on public.produtos(scope,codigo_reduzido) where codigo_reduzido is not null and codigo_reduzido <> '';
create index produtos_search_trgm_idx on public.produtos using gin(search_text extensions.gin_trgm_ops);

alter table public.catalog_relational_meta enable row level security;
alter table public.produtos enable row level security;
revoke all on public.catalog_relational_meta,public.produtos from public,anon,authenticated;
grant select,insert,update on public.catalog_relational_meta,public.produtos to service_role;

-- Função de leitura da origem: datada pelo versionamento existente.
-- Nunca devolvida ao navegador; usada internamente pelo backfill/verificador.
create function public.catalog_relational_source(p_scope text)
returns table(source_version bigint, source_publication_id uuid, catalog jsonb)
language plpgsql stable security invoker set search_path='' as $$
begin
  if p_scope='draft' then
    return query select d.version,null::uuid,d.catalog from public.catalog_draft d where d.id=1;
  elsif p_scope='published' then
    return query select p.draft_version,p.id,p.catalog from public.publications p
      where p.status='published' order by p.draft_version desc,p.finished_at desc nulls last,p.id desc limit 1;
  else raise exception 'Escopo inválido.';
  end if;
end $$;

-- Reconstrói exatamente o objeto individual, preservando atributos desconhecidos.
-- Datas originais ficam nos atributos; colunas timestamptz servem aos índices.
create function public.catalog_relational_product(p public.produtos)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select p.atributos || jsonb_build_object(
    'id',p.id,'name',p.nome,'brand',p.marca,'category',p.categoria,
    'subcategory',p.subcategoria,'priceCents',p.preco_centavos,'stockQuantity',p.estoque,
    'imageUrl',p.imagem_url,'active',p.ativo)
$$;

-- Um lote de até 100; chamada repetível sem duplicar linhas.
-- A versão de origem deve permanecer igual em TODAS as chamadas.
create function public.catalog_relational_backfill(
  p_scope text,p_expected_version bigint,p_offset integer,p_limit integer default 100
) returns integer language plpgsql security invoker set search_path='' as $$
declare src record; meta public.catalog_relational_meta; n integer;
begin
  if p_scope not in ('draft','published') or p_expected_version is null
     or p_offset is null or p_offset<0 or p_limit is null or p_limit not between 1 and 100 then
    raise exception 'Lote inválido.';
  end if;
  -- Serialize only staged migrations, not production saves or ERP.
  perform pg_advisory_xact_lock(2026123015,case p_scope when 'draft' then 1 else 2 end);
  select * into src from public.catalog_relational_source(p_scope);
  if not found or src.source_version is distinct from p_expected_version then
    raise exception 'A versão de origem mudou. Interrompa e revalide a migração.';
  end if;
  insert into public.catalog_relational_meta(scope,source_version,source_publication_id,product_count,metadata)
    values(p_scope,src.source_version,src.source_publication_id,jsonb_array_length(src.catalog->'products'),src.catalog-'products')
    on conflict(scope) do nothing;
  select * into meta from public.catalog_relational_meta where scope=p_scope;
  if meta.source_version is distinct from src.source_version
     or meta.source_publication_id is distinct from src.source_publication_id
     or meta.product_count is distinct from jsonb_array_length(src.catalog->'products')
     or meta.metadata is distinct from src.catalog-'products' then
    raise exception 'A versão da cópia é diferente da origem. Não misture versões.';
  end if;
  insert into public.produtos(scope,id,source_position,nome,marca,categoria,subcategoria,
    preco_centavos,estoque,imagem_url,ativo,atributos,created_at,updated_at)
  select p_scope,(p->>'id')::bigint,(ord-1)::integer,p->>'name',p->>'brand',p->>'category',p->>'subcategory',
      (p->>'priceCents')::bigint,(p->>'stockQuantity')::integer,p->>'imageUrl',(p->>'active')::boolean,
      p-array['id','name','brand','category','subcategory','priceCents','stockQuantity','imageUrl','active']::text[],
      (p->>'createdAt')::timestamptz,(p->>'updatedAt')::timestamptz
    from jsonb_array_elements(src.catalog->'products') with ordinality x(p,ord)
    where ord>p_offset and ord<=p_offset::bigint+p_limit
  on conflict(scope,id) do update set source_position=excluded.source_position,nome=excluded.nome,
    marca=excluded.marca,categoria=excluded.categoria,subcategoria=excluded.subcategoria,
    preco_centavos=excluded.preco_centavos,estoque=excluded.estoque,imagem_url=excluded.imagem_url,
    ativo=excluded.ativo,atributos=excluded.atributos,created_at=excluded.created_at,updated_at=excluded.updated_at;
  get diagnostics n=row_count;
  return n;
end $$;

-- Verificação servidor-servidor (uma única conferência após os lotes).
-- Confere conteúdo inteiro e ordem, não apenas quantidade ou hash.
create function public.catalog_relational_verify(p_scope text,p_expected_version bigint)
returns boolean language plpgsql stable security invoker set search_path='' as $$
declare src record; meta public.catalog_relational_meta; reconstructed jsonb; n bigint;
begin
  select * into src from public.catalog_relational_source(p_scope);
  if not found or src.source_version is distinct from p_expected_version then return false; end if;
  select * into meta from public.catalog_relational_meta where scope=p_scope;
  if not found or meta.source_version is distinct from src.source_version
     or meta.source_publication_id is distinct from src.source_publication_id then return false; end if;
  select count(*),coalesce(jsonb_agg(public.catalog_relational_product(p) order by p.source_position),'[]'::jsonb)
    into n,reconstructed from public.produtos p where p.scope=p_scope;
  return n=meta.product_count and meta.product_count=jsonb_array_length(src.catalog->'products')
    and (meta.metadata || jsonb_build_object('products',reconstructed))=src.catalog;
end $$;
revoke all on function public.catalog_relational_source(text),public.catalog_relational_product(public.produtos),
  public.catalog_relational_backfill(text,bigint,integer,integer),public.catalog_relational_verify(text,bigint)
  from public,anon,authenticated;
grant execute on function public.catalog_relational_source(text),public.catalog_relational_product(public.produtos),
  public.catalog_relational_backfill(text,bigint,integer,integer),public.catalog_relational_verify(text,bigint)
  to service_role;
commit;
