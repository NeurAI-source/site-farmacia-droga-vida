# Preço normal e promocional da Trier

A integração existente da loja 2 consulta também
`/rest/integracao/produto/desconto/melhor/obter-todos-v1` em páginas de até 500
registros. Não há consulta por visitante nem escrita no ERP. O token continua
somente nos secrets já configurados da Edge Function `trier-api`.

São aceitos somente pares explícitos `valorVenda` / `valorPromocao`, positivos,
em centavos exatos, com preço promocional menor, código único e sem condição de
pagamento específica. Campos de condição ausentes, duplicados ou valores inválidos
não autorizam promoção. Um preço específico de e-commerce diferente do preço base
é preservado. Não se reaplica o percentual de desconto.

A varredura é limitada a 20 mil registros e a até 30 segundos,
reservando tempo para a gravação já existente. Resultado parcial ou falha não é
usado: mantém preço normal e estoque, limpa a promoção do cache e informa
`discountStatus: unavailable` no resumo da sincronização. Uma próxima execução
pode recuperar os descontos sem reaplicar remarcações.

A migration aditiva `20261021232807_trier_promotional_prices.sql` adiciona
`external_regular_price_cents` ao cache existente, valida o par e preserva o mesmo
lease, vínculo por código/variante/filial, auditoria e permissões. Não muda o JSON
do catálogo, preços editoriais, produtos, estoque no ERP ou imagens.

O DTO público inclui `regularPriceCents`. Cards e página individual mostram o
preço normal riscado junto ao promocional. Variantes usam seu próprio par; a
vitrine mostra o par da apresentação com menor preço. Carrinho e mensagem de
WhatsApp usam o preço efetivo. A atualização periódica atualiza também os preços
visíveis e remove dados com mais de uma hora, conforme a política existente.

A API de melhor desconto não fornece validade da oferta nesse DTO. A informação
é uma consulta de preço da Trier no momento da sincronização, não uma garantia de
validade futura; disponibilidade, preço e entrega continuam sujeitos à confirmação
no atendimento. Sem par válido, exibe-se somente o preço de venda.

Testes usam fixtures, banco local PGlite e APIs interceptadas, incluindo WebKit
com perfil iPhone. Nenhum produto real é usado como dado de teste de escrita.

Se o preço atual do produto já for exatamente o `valorPromocao` do par universal
confirmado, o preço atual é mantido e o `valorVenda` da mesma oferta é anexado
como De. A comparação usa centavos exatos, código único e as mesmas validações
de condição de pagamento. Preço de e-commerce diferente tanto do normal quanto
do promocional continua preservado sem De presumido.

## Consulta documentada por código reduzido

O OpenAPI LTS do Trier SGF define
`GET /rest/integracao/produto/desconto/melhor/obter-v1`, com os parâmetros
`codigoProduto`, `considerarTodasCondicoesPagamento`,
`removerRestricaoEstoque`, `primeiroRegistro` e `quantidadeRegistros`.
Os dois últimos são obrigatórios e o exemplo oficial usa 50 registros por
página. A resposta documentada é uma lista de melhores descontos com
`codigoProduto`, `valorVenda`, `valorPromocao` e dados opcionais da condição
de pagamento. O servidor autentica com Bearer; token nunca vai ao navegador.

A integração consulta um código reduzido por requisição, usa
`considerarTodasCondicoesPagamento=false`, remove a restrição de estoque e
solicita até 50 registros e permite até 25 segundos por requisição direcionada.
O lote de sincronização é uma lista de códigos consultados individualmente, com
limite total de tempo. Timeout numa requisição
invalida o lote inteiro: nenhum preço é gravado e o cursor permanece no mesmo
lote para uma tentativa posterior. Consultas direcionadas não repetem a mesma
requisição dentro da execução; o agendador faz nova tentativa no ciclo seguinte.
Se a consulta direcionada de melhor desconto expirar, a integração faz uma
tentativa alternativa por código em
`/rest/integracao/produto/desconto/condicao-pagamento/obter-v1`. Esse endpoint é
consultado com a data local de São Paulo, somente produtos ativos, sem restrição
de estoque e limite de 50 registros. Um resultado alternativo só pode preencher
o preço público quando confirmar filial e código exatos, vigência atual, todos os
dias da semana, lista explícita de condições de pagamento vazia e par normal /
promocional válido. Campanhas condicionais, incompletas, expiradas, de outra
filial ou com validade parcial são descartadas. Falha ou ambiguidade mantém o
comportamento seguro: não grava desconto e preserva o estoque.

Os dois endpoints e os parâmetros seguem o OpenAPI LTS oficial. Se ambos
expirarem, o acesso da Trier ao serviço precisa ser investigado pelo suporte.

A sincronização periódica mantém a consulta em massa documentada
`GET /rest/integracao/produto/desconto/melhor/obter-todos-v1`, com paginação e
o mesmo lease/intervalo. A consulta por código reduz o escopo de cada chamada,
sem criar uma segunda API ou expor credenciais.

Validação automatizada cobre a ação real de prévia até o DTO e cache privado,
com respostas Trier interceptadas. A confirmação em ambiente real deve usar uma
consulta autenticada pelo painel; os testes não criam produtos na produção.
