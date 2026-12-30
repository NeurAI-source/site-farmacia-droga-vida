# Catálogo relacional — plano de migração progressiva
## Diagnóstico confirmado (30/12/2026)
- Produção: catalog_draft v1551, 1.471 produtos, 1.861.384 bytes, 176 variantes; 1.378 ativos, 1.430 URLs HTTPS. Maior registro individual 13.685 bytes. A versão publicada v1548 tem 1.380 produtos, 1.705.006 bytes.
- A tabela antiga products tem zero linhas e foi isolada por 20261014170000_quarantine_legacy_tables.sql. Não a reutilizar nem conceder acesso a ela.
- admin/admin.js lê a linha inteira duas vezes (inicialização/reload); save envia todos os produtos; renderTable filtra, ordena e monta todas as linhas. registration.js gera um catálogo inteiro no servidor e chama registration_save; neurai_save_batch também reprocessa o documento.
- catalog_schema_valid limita a representação JSONB a 2.000.000 bytes. capture_product_content_history e registration_audit comparam arrays inteiros, gerando trabalho quadrático.
- app.js e produto.js consomem catalog.json publicado pelo GitHub; paginação de vitrine é local. Não conectar a vitrine ao rascunho. O fluxo de publicação é um recurso de segurança e deve permanecer.
- trier_apply_inventory e trier_apply_discount verificam IDs e variantes consultando o JSON antigo. Estoque/preço ERP materializados em trier_inventory não serão duplicados nem sobrescritos.

## Etapa 1 — somente cópia de preparação
A migration 20261230153539_catalog_relational_stage1.sql cria public.produtos (uma linha por produto por escopo draft/published) e catalog_relational_meta (categorias e configuração sem produtos), índices B-tree e GIN pg_trgm, RLS sem acesso de anon/authenticated. O JSONB atributos contém apenas dados daquele produto, variantes inclusive; colunas nome, marca, categoria, preço em centavos, estoque, imagem, ativo e datas são tipadas; EAN/código/princípio ativo gerados e indexados. As datas de origem também são preservadas literalmente nos atributos para reconstrução exata.

O SQL não copia automaticamente nem modifica a origem, as publicações, imagens, inventário, históricos ou permissões existentes. Não o execute em produção até concluir a revisão, verificar o backup restaurável e confirmar a janela de migração. Em ambiente isolado, aplique a migration e confirme versões na origem:

```sql
select version, jsonb_array_length(catalog->'products') total
from public.catalog_draft where id=1;
select draft_version, jsonb_array_length(catalog->'products') total
from public.publications where status='published'
order by draft_version desc, finished_at desc nulls last,id desc limit 1;
```

Execute cada lote como uma requisição/transação separada. Exemplo para os números observados, não use cegamente se as versões mudarem:

```sql
select public.catalog_relational_backfill('draft',1551,0,100);
select public.catalog_relational_backfill('draft',1551,100,100);
-- Repita offsets 200 ... 1400, incluindo o último lote de 71.
select public.catalog_relational_verify('draft',1551); -- true
select public.catalog_relational_backfill('published',1548,0,100);
-- Repita offsets 100 ... 1300, incluindo o último lote de 80.
select public.catalog_relational_verify('published',1548); -- true
```
Ou scripts/catalog-relational-backfill.mjs, com Node >=22 e SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY injetadas localmente, jamais no navegador ou chat:
```sh
node scripts/catalog-relational-backfill.mjs draft 1551 1471 --confirm-stage-only
node scripts/catalog-relational-backfill.mjs published 1548 1380 --confirm-stage-only
```
A rotina interrompe se a versão muda, se faltarem linhas ou se a comparação exata falhar. Repetir o mesmo lote não duplica dados; não misturar versões. Caso a origem avance, replanejar a cópia de staging; não apagar a origem. A cópia não ativa nenhuma leitura ou gravação nova. Testes PGlite com 1.471/1.380 objetos sintéticos >2 MB, variantes/URLs, campos desconhecidos e controles de acesso. Não houve teste de restauração real em produção.

## Próximas etapas (bloqueiam implantação)
1. API relacional de CRUD: autorização existente de equipe, operações individuais, validação do objeto, identidade normalizada de produto/variante, auditoria de alterações por linha, versão otimista, idempotência, alocação de ID concorrente. Restringir escrita direta para não contornar os guardas do ERP. Não reintroduzir JSON global.
2. Leituras: painel e vitrine com paginação 20–50, projeção mínima, detalhe por ID, filtros/ordenação determinísticos com ID como desempate, contagem/facetas em banco, debounce 400ms e descarte de respostas atrasadas. Busca por nome/EAN/marca/princípio ativo/variante; preservar normalização de acentos e a UI.
3. Migrar todos os escritores: cadastro manual, registro Trier (lotes <=30 existentes), preços e reversões, fotos, categorias, status em lote, organização automática e exportação. Substituir as checagens JSON do ERP por lookup de ID e variante, preservando os vínculos e a auditoria de estoque.
4. Publicação: snapshots de produtos em linhas, staging e promoção atômica da versão pública já aprovada; não mostrar rascunhos no site. Manter worker GitHub, rollback, geração de imagens e páginas responsivas, evitar arquivo completo baixado pelo navegador. Revisar enqueue, histórico, worker, publicação concorrente, restauração e backup V3 incluindo as novas tabelas. Nenhuma remoção histórica.
5. Testar migrador real em banco isolado a partir do backup criptografado / confirmação de chave privada; comparar contagem e igualdade de cada objeto, variantes, URLs e preços, validar permissões, regressões, busca, páginas, integração ERP (simulação) e concorrência. Medir latência com 1.471, 6.000 e 10.000 produtos. Verificar carga e EXPLAIN; sem promessa de que nunca ocorrerá timeout.
6. Rollout: somente após aprovação específica e congelamento breve dos escritores antigos, copiar/validar a versão mais recente, habilitar a nova aplicação e bloquear a API antiga de gravação de forma coordenada. Manter dados originais/snapshots disponíveis; rollback exige reconciliar todas as escritas pós-corte, não simplesmente mudar de versão. Não mesclar o PR #120 como substituto desta arquitetura.

## Etapa 2 — APIs internas da cópia, não ativar
A segunda migration cria índices de identidade de variantes e busca normalizada, APIs service-only:
- catalog_relational_page: 1–50 resultados, filtros por escopo/categoria/ativo e ordenações permitidas, total separado e nenhuma descrição longa no DTO. Busca por nome, marca, princípio ativo, EAN, ID e código de produto/variante.
- catalog_relational_detail: retorna apenas um produto por ID (respeita ativo na publicação). O servidor público ainda deverá projetar os campos públicos, não encaminhar atributos privados.
- catalog_relational_seal: exige comparação exata da cópia e a protege de replay da migração.
- catalog_relational_write: membro ativo verificado no servidor, uma operação/registro, limite individual, controle de versão por linha, identificador de requisição idempotente, histórico específico e proteção contra novas colisões. Gera ID sem reusar identificadores excluídos. Não toca a versão publicada.
- As novas funções continuam executáveis apenas por service_role; não conceder a anon/authenticated. A integração do servidor deve validar a sessão e escolher escopo e identidade do ator; nunca aceitar esses controles do navegador.
O catálogo antigo continua sendo a fonte oficial enquanto as novas APIs não estiverem completamente integradas. O teste de interface e o teste com dados reais restaurados ainda são bloqueadores.

## Etapa 3 — painel paginado em prévia isolada
O build com `CATALOG_RELATIONAL_PREVIEW=1` usa o mesmo painel e editor existentes com o controlador relacional. O servidor exige `CATALOG_RELATIONAL_STAGING_ENABLED=true` e sessão/equipe/quota verificadas. Somente configure ambos num projeto isolado; sem flags, o painel de produção permanece inalterado.
- Visão geral e categorias: contagens reais agregadas no banco, cinco produtos recentes; não lê o JSON global.
- Produtos e ofertas: página de 50, filtros por categoria/status/oferta, busca com 400ms e resposta obsoleta descartada. Não carrega bulas/atributos detalhados na lista.
- Editor: busca um produto por ID, salva objeto individual (mantém os campos não editados), alocação de ID no banco, edição por revisão, exclusão explícita por ID, recuperação por identificador de requisição na sessão do editor.
- Os escritores ainda não migrados (importação Trier, fotos, revisão automática, publicação, exportação, gestão de categorias) ficam deliberadamente desativados nesta prévia; não a habilite em produção. URLs de fotos e variantes são preservadas.
- Teste Playwright em Chrome desktop/mobile, API simulada e validação SQL PGlite separada: paginação, busca, cadastro, edição preservando atributos, exclusão individual; nenhuma chamada a catalog_draft/save_catalog. Não equivale a teste com banco restaurado.

## Etapa 4 — leituras da vitrine em prévia isolada
- Nova Edge Function `catalog-api`: somente GET, allowlist de parâmetros, escopo publicado fixo e selado, serviço configurado pelo servidor, flag `CATALOG_RELATIONAL_PUBLIC_STAGING_ENABLED=true` exclusivamente no projeto isolado. Não aceita escopo de rascunho nem loja ERP do visitante. DTO não inclui atributos editoriais privados; descrição detalhada apenas consulta por ID.
- A vitrine existente, com flag de build `CATALOG_RELATIONAL_PREVIEW=1`, busca páginas de 24 (máximo de 50 no servidor), aplica pesquisa/filtros/ordenação antes da paginação, agrega contagens/facetas no banco, atualiza sugestões após consulta e mantém carrinho/favoritos por IDs. Detalhe carrega um produto, relacionados limitados e itens explícitos do carrinho. A versão de prévia não publica `catalog.json` no diretório de saída.
- Preço e estoque usam apenas cache Trier por ID de produto/apresentação, código reduzido compatível, loja configurada e validade de uma hora. Não consulta ERP por visitante, não baixa inventário global; atualização seletiva por IDs. Ordenação por preço usa preço efetivo, inclusive variantes; rascunho nunca aparece publicamente.
- `scripts/benchmark-relational-catalog.mjs`: PostgreSQL PGlite/WASM, dados sintéticos, 3 medições após aquecimento. Após otimização, 1.471: painel 50 itens 3,8ms, busca 45,2ms, vitrine 24 itens 9,5ms, preço ordenado 64,6ms, edição de 1 item 27ms. 10.000: 10,7/74,3/29/421,3/17,3ms, respectivamente. Resultados locais indicativos, não SLA/latência real do Supabase.
- Não substitui o fluxo de publicação por si só. Ainda faltam escritores secundários, snapshot/worker relacional, recuperação e validação real da migração.
