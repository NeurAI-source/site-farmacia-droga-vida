# Cadastro Inteligente 2.0

Evolução do painel existente. O catálogo continua em `catalog_draft`, com revisão,
controle de versão e `publications`. Não há tabela SQL de produtos nova nem
escrita no ERP. Filial 2, cron e lease de sincronização existentes preservados.

## Fluxo

**Importar da Trier** consulta por código reduzido ou EAN; até 50 códigos reduzidos podem ser colados separados por vírgula, espaço ou ponto e vírgula. São normalizados e consultados em grupos de até 30, com código exato e ausências explícitas. Leitor externo pode
digitar o EAN. A câmera depende de `BarcodeDetector`, HTTPS e consentimento do
usuário; quando indisponível o painel informa e permite digitação.

O OpenAPI LTS 1.5.22 documenta `codigo`, `codigoBarras`, `ativo`,
`primeiroRegistro` e `quantidadeRegistros` em `/integracao/produto/obter-v1`.
Não documenta pesquisa por nome nesse endpoint. O backend percorre até 200
registros por página de busca textual, filtra e devolve o próximo cursor.
Resultados vazios podem ter próxima página. Não há promessa de busca textual
instantânea sobre toda a base. Selecionar todos examina até 2.000 registros por
operação, respeita marca/categoria sugerida e informa o limite.

O backend guarda páginas consultadas por 15 minutos em cache privado. Cache
antigo preservado em falha é identificado; não autoriza importação sem nova
prévia. A prévia consulta até 30 códigos e calcula DE/POR a partir de valorVenda e percentualDesconto na mesma resposta oficial que fornece estoque e identidade, usando o cálculo da sincronização periódica. O percentual zero explícito indica ausência de oferta; percentual ausente ou inválido é indisponível, nunca zero presumido. A consulta de cadastro não depende do endpoint antigo de campanhas. A prévia pertence ao usuário por 15 minutos. O token Trier fica
somente no ambiente da função.

Na revisão, o usuário confere cada linha: ignorar existentes, criar rascunho,
atualizar um vínculo exato ou vincular uma nova variante com tamanho e quantidade
informados. Identidade oficial nunca é deduzida por nome. EAN e códigos iguais
exigem resolução no cadastro existente; nomes semelhantes exigem confirmação de
produto separado. Atualizações preservam nome, foto, categoria e marca;
substituição de preço/quantidade exige a caixa de confirmação específica.
Fraldas novas exigem tamanho e quantidade por pacote conferidos. Cada código
entra em uma variante própria, compatível com o seletor existente, sem agrupar
automaticamente outros tamanhos ou famílias. O vínculo a outro produto é explícito.

Novos produtos são inativos e pendentes de foto. `product-pending.svg` é uma
indicação textual de pendência, não uma foto de produto inventada. Não podem ser
ativados/publicados antes da foto real. Não se presume estoque de filial 1.
Produtos sem um preço válido ou desconto confirmado não são importados automaticamente: a linha fica bloqueada/ignorada. No editor manual, uma consulta sem promoção confirmada pode preencher identidade e estoque, mas não substitui os campos DE/POR, nem por aplicação explícita dos dados encontrados. Valores manuais existentes continuam preservados.

Confirmações em grupos de até 30 usam chave idempotente e versão esperada do
catálogo, com relatório por código. Uma resposta perdida pode ser recuperada
pelo mesmo lote; não há reaplicação. Grupos já concluídos são preservados caso
um grupo posterior falhe. Novas tentativas com catálogo concorrente exigem
recarregar e revisar novamente. A importação nunca dispara publicação.

## Neur.AI e imagens

Sugestões explicáveis por regras e atributos oficiais: marca conhecida no nome,
apresentação explícita, categoria equivalente existente, nome formatado e
descrição e-commerce retornada. Laboratório não é convertido automaticamente em
marca. Campos não reconhecidos pedem revisão. Não há LLM pago nem leitura de
embalagem por foto configurados nesta entrega.

O editor mantém cadastro manual, upload existente e câmera para fotografia.
A preparação opcional usa a foto inteira, sem recorte, em PNG 1200 × 1200 sobre
tela branca. Mostra original e resultado, envia somente após aprovação e só
troca o produto ao salvar. Não remove fundo original, etiquetas, reescreve rótulo
ou simula tratamento generativo. Fontes externas autorizadas não foram fornecidas.

**Revisão Inteligente** reúne foto/categoria/apresentação/marca, códigos,
variações, duplicados e sincronização antiga. Classificações protegidas continuam
protegidas. Aprovação em lote só preenche conteúdo seguro e classificações
revisáveis, preservando preço, estoque e identificação. Ignorar grava a impressão
dos campos analisados; mudanças posteriores fazem a pendência reaparecer.
Histórico registra antes/depois, usuário, versão e horário. Não restaura preços
ou disponibilidade silenciosamente. Recuperações de preços e classificações
continuam nos fluxos anteriores.

Ordenação por marca, nome, categoria, preço, cadastro e atualização fica
disponível no painel e no catálogo público. A vitrine inicial manual é preservada
até o usuário selecionar outra ordenação. Cards e variantes não são fundidos.

## Banco e implantação

Migration `20261025141849_intelligent_registration.sql` cria:

- `trier_registration_cache`: privado, somente servidor, páginas/prévias com TTL;
- `registration_batches`: privado, somente servidor, chave idempotente;
- `registration_history`: RLS, leitura por equipe ativa, escrita por trigger.

`registration_save` é SECURITY INVOKER, executável somente por service_role.
A função revalida equipe ativa, esquema, versão e chave do lote na transação.
Triggers privados registram mudanças, bloqueiam novas colisões numéricas de
código (001 = 1) e bloqueiam publicação ativa com foto pendente. Nenhuma linha
existente é convertida ou apagada pela migration. O backup inclui histórico e
lotes, mantendo compatibilidade com backups anteriores. Cache temporário pode
ser reconstruído e não faz parte do backup.

Implantar as funções existentes `trier-api` e `admin-api` após a migration.
Manter `verify_jwt=false` existente: ambas validam Auth.getUser, sessão, membro
ativo e quota no corpo. Sincronização de servidor mantém a autenticação atual;
as ações novas exigem usuário autenticado. Sem secret novo. O frontend recebe
somente DTOs limitados; custos, token e respostas brutas não são expostos.

Validação: testes puros, API oficial interceptada, SQL/RLS isolado em PGlite e
interface desktop, Android e iPhone WebKit. Testes de escrita nunca usam a base
real. Registrar no relatório final o estado real da implantação e as limitações
de testes autenticados em produção, sem confundir mocks com consulta real.

## Correções e complementos — 25/10/2026

- O editor manual preserva metadados desconhecidos, EAN, preço anterior e origem
  Trier das apresentações. Alterar o código reduzido remove a origem antiga para
  não atribuir uma sincronização de outro código à nova apresentação.
- Duplicados comparam também as apresentações do candidato. Abreviações comuns
  e palavras reordenadas geram alerta aproximado, nunca fusão automática.
- Salvamentos conferem novas colisões de código/EAN/ID; o banco protege também
  `save_catalog`. Colisões de EAN/ID preexistentes podem continuar sendo editadas
  e reduzidas, sem aumentar seus vínculos. A migration não reescreve registros.
- Categorias reutilizam equivalências explícitas no singular/plural. Shampoo e
  condicionador separados continuam distintos. Fórmulas com apresentação em
  gramas recebem sugestão revisável; nada é agrupado automaticamente.
- A revisão confere sincronização por apresentação, código e data válida.
- Fotos: reutilização de imagem existente com prévia; recorte manual de margens,
  recorte opcional de bordas brancas, contraste/cor controlados e nitidez leve.
  Os ajustes partem da foto original, geram PNG 1200 × 1200 e invalidam a aprovação
  anterior sempre que os controles mudam. A embalagem é conferida lado a lado.
  O recorte de bordas brancas é opcional: bordas brancas da própria embalagem
  exigem conferência. O fundo complexo e etiquetas sobre rótulos não são apagados
  nem reconstruídos; use outra foto real quando ocultarem informações.

### Dependências externas que continuam pendentes

A função remota antiga `product-content-ai` foi inspecionada: responde HTTP 410,
“Endpoint desativado.” Seu estado ACTIVE no painel Supabase não significa que
exista um modelo de IA ativo. Ela permanece desativada. Sugestões locais seguem
explicitamente identificadas como regras. Conectar IA generativa requer definir
provedor, modelo e credencial de servidor; nenhuma integração paga foi ativada.
Busca externa de fotos exige uma fonte autorizada/licenciada e seu contrato.
Nenhum download de imagens arbitrárias ou reconstrução de embalagem foi adicionado.
Validação de importação autenticada em produção exige uma sessão administrativa
real; não criar produtos de teste nem substituir essa sessão pela service_role.

Migration adicional: `20261025153435_registration_identity_hardening.sql`.

## Cadastro manual restaurado — 25/10/2026

A pedido do responsável, o formulário voltou ao layout simples anterior ao Cadastro
Inteligente 2.0. Importar da Trier e Revisão Inteligente deixaram de ser montados
na interface e saíram do menu. Não há consultas de importação ao abrir o painel.
Upload, sugestões de categoria existentes, preços, tamanhos e publicação manual
continuam no fluxo anterior. Metadados de apresentações, proteção de duplicados,
histórico, dados já salvos e sincronização recorrente Trier foram preservados.
As migrations e funções de importação ficam preservadas, sem remover tabelas ou
registros. Não há ativação de IA generativa nesta restauração.

## Consulta simples no cadastro manual

O código reduzido do produto sem tamanhos pode ser consultado ao sair do campo,
ao pressionar Enter ou pelo botão Consultar código na Trier. Não há debounce nem
consulta por dígito. Reutiliza registration-search/registration-preview autenticados
para verificar o código exato, filial 2 e o par de preços promocionais oficial.
A consulta preenche nome, EAN, marca/apresentação sugeridas, preços e quantidade
somente em campos novos não editados ou campos vazios do cadastro existente.
Dados já preenchidos só são substituídos pelo botão explícito e confirmação.
Marca e apresentação são deduzidas por regras do nome, nunca presumindo que
laboratório é marca. Nenhuma informação ausente é inventada. Foto continua manual.

Códigos duplicados oferecem editar o cadastro existente. Trocar o código limpa
somente dados anteriormente preenchidos pela consulta, preservando digitação manual.
Respostas atrasadas não podem preencher outro produto ou outro código. Falha, cache
antigo, ausência de produto ou preço inválido preservam o formulário manual. O
preenchimento não salva nem publica e não escreve no ERP. Tamanhos/apresentações
continuam no fluxo manual por código individual; essa consulta não agrupa variantes.
Nenhuma migration, secret novo ou Edge Function nova é necessária.

A consulta simples também aplica sugestões de categoria/subcategoria a novos
formulários sem seleção manual, usando o nome original e grupos oficiais
equivalentes às categorias existentes. Trocar o código limpa a classificação
automática anterior; escolhas manuais e classificações existentes são preservadas.
O botão de substituição explícita inclui categoria/subcategoria na confirmação.
Um De em branco pode ser completado quando o Por existente é exatamente o preço
promocional confirmado; preço manual diferente continua protegido. O painel
informa quando não há par universal confirmado ou a consulta de promoções falha.
