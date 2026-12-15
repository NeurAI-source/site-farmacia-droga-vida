# Trier SGF: reconstrução dos preços em paralelo

## Regra ativa confirmada pela loja em 15/12/2026

O De/Por normal do site para a filial 2 vem exclusivamente da rota `produto/obter-v1`: **De = `valorVenda`** e **Por = `valorVenda` com `percentualDesconto` aplicado**, arredondado a centavos. Percentual nulo ou zero mostra apenas preço simples. A rota `best` e outras campanhas não alimentam esse De/Por. O código 45951 devolveu `valorVenda=63,25` e `percentualDesconto=9,9` na filial 2; a API pública foi conferida com De R$ 63,25 e Por R$ 56,99. O código 4026 devolveu 28,41 e 64,84%, resultando em R$ 9,99. 

A `trier-api` ativa v37 processa até 30 códigos por ciclo usando apenas a rota de produto e grava preço com auditoria. A migration `20261215114500_trier_discount_batch_30.sql` mantém as validações e amplia o limite transacional de 15 para 30. O cron de preços roda nos minutos fora das janelas de estoque, com trava compartilhada. A primeira passagem terminou em 15/12/2026: 441/441 códigos auditados, zero divergências entre auditoria e cache, 329 com De/Por e 112 com preço simples. A sincronização de estoque atualizou os 441 vínculos com zero erros às 12:00 UTC. A função paralela `trier-price-shadow` permanece apenas para diagnóstico e não publica campanhas.

## Estado verificado em 14/12/2026

- Projeto Supabase `bzhsnoqlbhjaaheugpku`, filial configurada `2`, 441 vínculos em `trier_inventory`.
- Historicamente, a v34 usou um código por ciclo e até 55 s para a rota `best`; essa abordagem foi substituída pela regra ativa acima. O PR #90 já foi incorporado à `main`; o PR #94 permanece aberto. A sincronização de estoque é independente e continua ativa.
- Nenhum dos 441 vínculos tinha `external_regular_price_cents` ou `last_trier_price_sync_at`. A última execução de descontos consultou 15 códigos e terminou com `timeout`, sem atualizar preço.
- As sondagens do projeto registraram timeout em `desconto/melhor/obter-v1` (até 25 s), `desconto/vigencia/obter-v1`, `desconto/encarte/obter-v1` e `desconto/melhor/obter-alterados-v1`. Uma consulta de `precificacao/obter-todos-v1` respondeu zero registros. Isso não comprova ausência de promoções.
- A Trier informou por escrito que cada filial precisa do próprio token e que não fornece ambiente de testes separado. O token da filial 2 delimita as consultas feitas aqui; nunca misturar filiais nem inferir `codigoFilial` a partir de um token de outra unidade.

## Contrato LTS consultado

Fonte: [OpenAPI SGF LTS 9.0.0](https://api-sgf-doc.triersistemas.com.br/api/lts/sgf/openapi.json). Prefixo efetivo no servidor da loja: `/rest`. Todas as rotas abaixo são GET com Bearer, `primeiroRegistro` e `quantidadeRegistros`; o importador paralelo usa 10 registros por página e um código reduzido por chamada.

| Fonte | Rota depois de `/rest/integracao/` | Filtro de código | Campos de preço e condição |
| --- | --- | --- | --- |
| Produto | `produto/obter-v1` | `codigo` | `codigo`, `valorVenda`, `valorVendaEcommerce`, `tipoLista`, `percentualDesconto`, `codigoBarras`, `ativo`, `integracaoEcommerce` |
| Melhor desconto | `produto/desconto/melhor/obter-v1` | `codigoProduto` | `valorVenda`, `valorPromocao`, `codigoCondicaoPagamento`, `nomeCondicaoPagamento`, `dataAlteracao` |
| Produto e pagamento | `produto/desconto/condicao-pagamento/obter-v1` | `codigoProduto` | `codigoFilial`, `produto.codigoProduto`, `valorVenda`, `valorPromocao`, `condicoesPagamento`, `diasSemana`, `dataInicio`, `dataFim` |
| Encarte | `produto/desconto/encarte/obter-v1` | `codigoProduto` | `codigoEncarte`, `produtosEncarte.codigoProduto`, `quantidadeProduto`, `valorPromocao`, `diasSemana`, vigência |
| Parceiro | `produto/desconto/parceiro/obter-v1` | `codigoProduto` | `codigoFilial`, `codigoParceiro`, `valorVenda`, `valorPromocao`, `diasSemana`, vigência |
| Progressivo | `produto/desconto/progressivo/obter-v2` | `codigoProduto` | `quantidadeItens`, `valorVenda`, `valorPromocao`, `condicoesPagamento`, vigência |

`removerRestricaoEstoque=true` é usado somente nas rotas que documentam esse filtro, para que estoque zero não oculte um preço. A rota de encarte não documenta o parâmetro; sua cobertura de produtos sem estoque precisa ser confirmada com a Trier. `considerarTodasCondicoesPagamento=false` é enviado apenas nas rotas que documentam esse filtro. O significado comercial desse valor e de condições nulas precisa ser confirmado com a Trier; o importador registra a oferta como `unknown` nesse caso. Campanhas de encarte, parceiro, pagamento e desconto progressivo são registradas como `conditional`. `percentualDesconto` é guardado para auditoria, nunca reaplicado ao valor monetário.

As rotas `produto/desconto/vigencia/obter-todos-v1` e `produto/precificacao/obter-todos-v1` não documentam filtro por código. Elas exigem uma varredura independente paginada ou um método adicional da Trier; não foram acopladas às consultas pequenas por código. A primeira já apresentou timeout, e a segunda respondeu vazia na sondagem. Preços por agrupamento de clientes, empresa/grupo e parceiro dependem de elegibilidade individual e não podem ser anunciados como preço geral da vitrine.

## Estrutura nova

`trier_price_runs` registra filial, código, fontes requisitadas, estado e erro controlado. `trier_price_observations` guarda valores em centavos, fonte, referência da campanha, condições, dias, quantidade mínima, vigência e classificação. Somente runs `complete` representam leituras integrais; qualquer timeout, identidade divergente, página inválida, preço ambíguo ou erro de gravação marca `failed`. As duas tabelas têm RLS e acesso apenas de `service_role`.

`trier-price-shadow` é uma Edge Function separada. Aceita uma única string `reducedCode` e uma lista opcional de fontes; o padrão é `product` e `best`. Requer credencial interna validada ou capacidade do agendador. Usa a mesma trava da API Trier que as sincronizações atuais, sem reivindicar o estado de estoque ou descontos. As fontes comuns têm prazo de até 25 s por chamada e uma repetição controlada conforme configuração. A rota `best` usa uma única tentativa de até 55 s, após uma sondagem mostrar que duas tentativas de 25 s não eram suficientes. O prazo total permanece em 120 s. Só grava observações depois de concluir todas as páginas e fontes pedidas. Datas sem fuso explícito são preservadas como texto e não interpretadas como horário UTC. Não altera `trier_inventory`, auditoria existente, publicação, preço visível, DNS ou Cloudflare. Não há cron novo.

`price-review.js` prepara uma prévia pura para o futuro corte. Exige run completo com produto e melhor desconto, código/filial correspondentes e preço base compatível; bloqueia oferta cuja condição ainda não foi confirmada, remoção de promoção antiga sem prova, movimento individual extremo e o limite de alterações anormais em lote já usado pela integração. O parâmetro `confirmedBestWithoutCondition` começa falso e só poderá ser habilitado após confirmação documental e conferência com a loja. A prévia exige também `finished_at` válido, no máximo 24 horas antigo e não futuro; `maxRunAgeMs` permite ajustar esse limite na revisão. A prévia não possui escrita no banco.

## Validação e migração

### Sondagem real, sem publicar preços

Após a migração aditiva e a implantação da função paralela, uma leitura `product` do código reduzido `4026` da filial `2` terminou em 0,6 s e gravou `valorVenda=2841` centavos, `valorVendaEcommerce=null` e `percentualDesconto=64,84`. O preço ativo anterior era 2841 centavos; nenhuma escrita no cache ativo ocorreu. A rota `best` para o mesmo código falhou primeiro com o timeout efetivo de 10 s por tentativa da configuração antiga e, depois da correção para 25 s, novamente com `timeout` em 50,6 s incluindo uma repetição. Não houve observação de promoção para esses runs. A coincidência aritmética entre 64,84% de R$ 28,41 e aproximadamente R$ 9,99 **não** confirma uma campanha vigente nem autoriza restaurar esse preço.

Em 15/12/2026, a função paralela v4 fez uma única tentativa de até 55 s em `best`. A leitura concluiu em 38,7 s e retornou uma oferta: `valorPromocao=999` centavos, `valorVenda=2841` centavos, condição nula e `dataAlteracao=2026-12-13T11:02:13Z`. A rota não trouxe vigência. Isso resolveu o timeout dessa sondagem. A loja confirmou que R$ 9,99 vale para todo pré-pedido por WhatsApp do código 4026 e autorizou a mesma interpretação de condição nula para ofertas `best` dos demais produtos da filial 2. Em 15/12/2026, apenas o cache desse produto foi atualizado de 2841 para 999 centavos, com preço anterior 2841, e a mudança foi gravada em `trier_inventory_audit` (id 934987). A consulta de encarte retornou HTTP 500; a revisão dos demais produtos continua pendente.

O primeiro ciclo real da `trier-api` v34 concluiu em 41,5 s: código 101, 1 solicitado, 1 atualizado, 0 erros, cursor avançado para 101. Com 441 vínculos e um código por janela de cinco minutos, a primeira passagem exige cerca de 37 horas se todos os ciclos concluírem. Uma falha mantém o cursor no código para nova tentativa; acompanhar `trier_discount_sync_state` e os logs antes de declarar cobertura completa.

A rota `payment_condition` para o mesmo código concluiu após 46,2 s e retornou zero ofertas. Isso valida o contrato HTTP, a paginação e o filtro por código para essa rota, mas não demonstra ausência de descontos por outras regras nem confirma a vigência da promoção anterior.

1. Aplicar somente `20261214230615_trier_price_shadow.sql`. Confirmar RLS e permissões; as tabelas antigas e a função ativa permanecem intactas.
2. Implantar `trier-price-shadow` com os módulos locais. A função nova deve ficar isolada da função ativa.
3. Fazer leitura controlada de poucos códigos conhecidos na filial 2, começando por `product`, depois `best`; registrar códigos, contagem, tempos e erros sem copiar token ou payload bruto. Comparar `valorVenda`, `valorVendaEcommerce`, `valorPromocao`, condição, vigência e `codigoFilial` com a tela SGF e as regras da loja. Confirmar com a Trier se condição nula significa preço para todos os pagamentos e como escolher quando coexistem campanhas.
4. Repetir para os tipos condicionais e para produtos sem estoque. Só depois definir a regra de preço público, testar por lote e criar uma migração de promoção com bloqueio de remoções em massa e variações extremas. A promoção deve recusar run incompleto ou preço antigo com validade desconhecida. Exigir revisão humana para encerrar promoções sem confirmação de vigência.
5. Implantar o publicador sob flag desativada, observar diferenças, ativar apenas com aprovação da loja e após confirmação dos campos reais. Manter a página de manutenção da Cloudflare; publicação do catálogo é uma ação separada.

## Retorno

Antes da ativação, basta não implantar/acionar o publicador: a função ativa e o preço atual não dependem das tabelas paralelas. Depois da ativação, desabilitar a flag de preços novos e voltar à versão anterior da Edge Function. Os snapshots de `trier_inventory_audit` permitem revisão dos valores anteriores; não restaurar automaticamente descontos antigos sem verificar se a promoção ainda vale. A migração paralela é aditiva e suas tabelas podem permanecer para auditoria.

## Pendências da Trier e da loja

- Trier: investigar timeouts por código nas rotas de desconto, confirmar filtro de filial pelo token, significado de condição nula, regras de prioridade entre campanhas e eventual rota eficiente para vigência/precificação por código.
- Loja: indicar exemplos atuais de preço normal, promoção, encarte, parceiro, desconto por pagamento e progressivo na filial 2, com vigência e condição; decidir quais ofertas se aplicam ao pré-pedido por WhatsApp. Confirmar o token próprio caso outra filial entre no escopo.
