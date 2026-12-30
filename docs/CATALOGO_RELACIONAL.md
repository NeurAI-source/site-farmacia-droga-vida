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

## Etapas 5 e 6 — publicação, integração Trier e backup (prévia isolada)
- `catalog_request_relational_publication` mantém o papel admin, versão otimista e fila de publicações já existente. Congela os produtos por ID e posição numa tabela imutável de snapshot, sem transmitir o catálogo completo ao navegador. O registro legado de publicação recebe apenas metadados/marcador de snapshot (não contém milhares de itens).
- O worker atualizado valida cada página de até 100 produtos, ordem, IDs, quantidade e revisão. Reconstrói o arquivo **somente no runner GitHub** para compilar imagens; o build relacional não publica o catálogo JSON. Só o run que assumiu a fila pode concluir. A confirmação bem-sucedida promove o snapshot publicado numa transação; falhas, callbacks incorretos e reexecuções não substituem a vitrine nem o rascunho. A origem legada e snapshots históricos continuam preservados.
- Runtime SQL `catalog_relational_runtime` nasce desligado. Quando habilitado por SQL-owner, bloqueia gravações antigas no JSON e publicação legada; o ERP consulta produto por ID e variantes daquele registro, e reconcilia vínculos comparando rascunho e publicado (sem gerar agregados JSON gigantes). A leitura pública do ERP anterior deixa de responder inventário global após o corte. A auditoria material, leases, regras de preços e IDs existentes mantidas. `catalog_relational_activate` verifica versões e igualdade exata da origem, rejeita fila em andamento e alterações feitas na cópia de teste; não foi chamado em produção.
- Flags necessárias **após autorização do rollout, nunca agora**: server `CATALOG_RELATIONAL_RUNTIME_ENABLED=true`, `CATALOG_RELATIONAL_STAGING_ENABLED=true` (acesso ao novo painel), `CATALOG_RELATIONAL_PUBLIC_STAGING_ENABLED=true` (leitura publicada), workflow `CATALOG_RELATIONAL_PUBLISH_ENABLED=true`, `BACKUP_RELATIONAL_ENABLED=true`, e configuração correta da loja 2. O nome das flags explicita que o fluxo foi preparado isoladamente. Não ativar até terminar escritores, histórico, restauração e validação.
- Backup V3 mantém a leitura de arquivos anteriores e exige o conjunto relacional completo quando habilitado; rejeita operação legada se runtime ativo, usa lotes de até 100 para novas tabelas, verifica versão antes/depois da coleta e falha de forma segura se catálogo/fila mudar. Inclui metadados, produtos, identidades, auditoria e snapshots. Restaurar o arquivo gera NDJSON isolado; reimportação deve respeitar colunas geradas, FKs e ordem dependente. Teste sintético de criptografia e restauração aprovado; o backup real #85 ainda deve ser recuperado com chave privada sob custódia do usuário. Nenhuma produção modificada.
- Próximas etapas: escritores secundários de importação, fotos, preços/reversão, status, categorias e organização, exportação e revisão de histórico em páginas; teste integrado real e plano de corte revisado.

## Etapa 7 — alterações em lote e configuração do produto
- `catalog_relational_batch` aceita de 1 a 100 operações individuais (ou configuração apenas), limite de 1,5 MB por lote, ID idempotente, versão do catálogo e revisão de cada linha. Operação patch altera só campos selecionados; validação e histórico são individuais. Uma falha em qualquer item reverte o lote inteiro. Metadados de categorias/configuração são separados, com validação de categorias ainda usadas.
- Painel de prévia: seleção restrita à página de 50; ativar/inativar envia apenas IDs, revisões e status. Se rede falhar, seleção e ID de lote permanecem para recuperação. Configuração da página individual grava somente metadados. O restante do rascunho permanece intacto.
- Backup V3 inclui também `catalog_relational_batches`; recuperação V3 legada segue compatível. Testes SQL/Node completos passaram com 281 testes; a concorrência de execução dos testes foi limitada a 2 para evitar encerramentos de processos PGlite por memória no ambiente local. Chrome desktop/mobile confirmou operação em lote sem chamadas ao catálogo antigo.
- Ainda não habilitar produção: importação Trier revisada, preço/reversão, fotos, categorias/organização, exportação e histórico paginado precisam concluir e ser verificados juntos.

### Etapa 8 — importação revisada da Trier
- Em cópia selada, a busca do cadastro inteligente compara somente até 30 candidatos por chamada, com índices de identidade e tokens de nome; nenhuma lista completa de produtos é enviada. Correspondências numerosas/volumosas exigem reduzir o lote, nunca são descartadas em silêncio.
- O servidor confirma a prévia privada da Trier, autor, validade, versão, correspondências e IDs; aloca IDs e posições estáveis. Nome, classificação, estoque e preço obedecem às regras existentes. Novos cadastros continuam inativos até foto aprovada.
- Um commit atômico de até 30 alterações e categorias relacionadas preserva os recibos em `registration_batches`, com recuperação idempotente e histórico por produto. O painel de prévia tem o fluxo de importação real, busca de alvo paginada e confirmação separada.
- A revisão inteligente global e o agente automático ainda são etapas separadas. Nenhuma consulta externa real à Trier ou escrita em produção foi realizada nos testes.

### Etapa 9 — remarcação e reversão de preços
- Prévia de até 100 códigos via índice de identidades; retorno DTO leve, preservando distinção entre código principal e apresentação e exigindo código bruto exato.
- Confirmação por versão, preço anterior, produto/variante e chave idempotente. Alterações agrupadas em um patch por produto. Reversão exige o preço exato do lote original, uma única vez.
- Histórico `price_batches` e registro por produto permanecem. Publicação automática fica bloqueada na prévia; somente fluxo runtime autorizado pode solicitar snapshot novo. Nenhuma publicação real foi disparada.

### Etapa 10 — fotos isoladas
- A Central de Fotos consulta até 30 produtos por página, incluindo as respectivas apresentações; busca por nome/EAN/código, filtro de pendências e projeção sem conteúdo longo.
- A fonte de imagens consulta exclusivamente o produto selecionado; preserva verificação de EAN, embalagem, licença, autorização e limites. Upload só pela rota protegida da cópia com `CATALOG_RELATIONAL_PHOTO_STAGING_ENABLED=true`. Não foi enviada nenhuma imagem à Storage oficial durante os testes.
- Fotos aprovadas carregam somente os IDs selecionados e gravam patches por produto com revisão e URL, preservando as demais informações. A API permite corpo até 1,75 MB unicamente nas rotas autenticadas de escrita relacional; limites por produto e lote continuam ativos. O limite anterior de 50 KB permanece para as rotas legadas.

### Etapa 11 — histórico e exportação
- Histórico e cópias publicadas paginados: até 20 produtos/alterações, incluindo produtos removidos, novos e comparação com a versão publicada anterior. Snapshots novos usam linhas; snapshots legados são consultados no servidor, sem transferir o JSON inteiro.
- Exportação explícita de uma cópia JSON local, com versão fixada, até 100 produtos por chamada e limite de 1,2 MB por página. Qualquer alteração concorrente ou lacuna interrompe o download. Nenhuma escrita/publicação ocorre ao exportar.

### Etapas 12 e 13 — organização, revisão e cadastro automático
- Organização em páginas reais de 50; regras de classificação existentes, bloqueios manuais e revisão de sugestões mantidos. Mudanças de nome/remoção transferem lotes de até 50 antes de remover a categoria anterior; a guarda SQL impede remoção prematura de categoria/subcategoria referenciada. Histórico leve paginado, reversão individual conferida.
- Revisão inteligente em páginas de 10 produtos: o cache Trier só contém os IDs dessa página e a filial 2; duplicidades são consultadas por índices, inclusive contra produtos de outras páginas. Aplicação e ignorar pendências são patches por produto/revisão.
- Cadastro automático usa contexto limitado por consulta, compara identidades antes de sugerir novos itens e prepara 10/30/50/100 candidatos em sublotes revisados de até 30. Nenhuma importação, foto ou classificação pendente é publicada automaticamente.
