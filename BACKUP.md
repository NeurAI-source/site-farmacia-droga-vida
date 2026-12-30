# Backup criptografado da aplicação

## Formato v3 escalável (workflow proposto)

O workflow diário usa `scripts/backup-v3.mjs` e gera um diretório de partes
independentes comprimidas (gzip) e criptografadas (AES-256-GCM, chave de cada
parte encapsulada em RSA-OAEP/SHA-256). O manifesto também é criptografado:
registra todas as partes, contagens de linhas, imagens e hashes SHA-256 dos
envelopes. Só é escrito ao concluir toda a coleta. O upload ocorre somente
após a saída bem-sucedida do script e mantém a retenção de 30 dias.

- **Coleta completa e independente:** primeiro backup, domingos (UTC) e
  execuções manuais não reutilizam cache. Todos os demais artefatos também
  contêm todas as tabelas e imagens; não dependem de backups anteriores nem
  do cache para restaurar.
- **Coleta incremental:** a tabela de auditoria Trier tem chave primária
  numérica e é append-only pelas rotas da aplicação. Ela é exportada por
  intervalos fixos de 10.000 IDs, com páginas de até 1.000 linhas e cursor
  por ID (sem OFFSET crescente). O número exato de linhas por intervalo é
  consultado no Supabase antes de reutilizar cache; intervalo incompleto,
  desatualizado, ausente, adulterado ou final é coletado novamente. Um
  intervalo com a mesma contagem pode conter alterações administrativas
  com a mesma cardinalidade: a coleta completa semanal revalida o
  conteúdo; após alterações manuais dispare uma coleta completa.
- **Paginação consistente de Storage:** cada bucket é enumerado por páginas
  limitadas, com duas listagens completas concordantes antes de coletar os
  objetos e uma nova comparação após a coleta. Se inclusões ou exclusões
  deslocarem offsets, a enumeração reinicia (até quatro tentativas); nunca
  ignora itens duplicados ou ausentes. Mudanças persistentes ou divergências
  durante a coleta interrompem a execução sem publicar manifesto. Essa
  proteção não é um snapshot transacional do Storage; para restauração
  crítica, execute uma coleta em janela estável e verifique o artefato.
- As demais tabelas são relidas a cada execução, com validação da
  contagem inicial/final; jamais presumimos que sejam append-only.
  Imagens com versão/tamanho conhecidos reaproveitam a cópia criptografada
  quando a identidade não muda. O cache é separado, autenticado por HMAC
  com o segredo de servidor já existente e nunca contém dados em texto
  aberto ou chave privada. Rotação do destinatário ou segredo invalida cache.
- Não há limite global de 100 mil linhas nem de 128 MiB por arquivo completo.
  O limite defensivo de 128 MiB se aplica a cada resposta, parte descompactada
  e manifesto. Se um único intervalo ou objeto exceder o limite, a execução
  falha explicitamente e não publica um backup incompleto.
- O v3 inclui as 28 tabelas anteriores e as novas tabelas persistentes
  `trier_discount_sync_state`, `trier_price_runs` e `trier_price_observations`.
  As tabelas temporárias de trava, quota e cache de registro são excluídas
  intencionalmente (`trier_provider_lock`, `security_request_quotas`,
  `trier_registration_cache`). As imagens privadas continuam incluídas.
- A API REST não oferece um snapshot transacional único para múltiplas
  requisições; a auditoria tem um limite superior de ID capturado no início.
  A conferência de contagens detecta alterações de cardinalidade, não todas
  as alterações concorrentes. Use a proteção transacional nativa do Supabase
  para recuperação do banco e o backup independente para dados/Storage.
  Backups nativos não restauram bytes de objetos eliminados do Storage.

### Recuperação v3 (local, sem conectar ao banco)

Descompacte o artefato do GitHub em uma pasta segura, sem alterar os arquivos
.enc. Use a chave privada correspondente à chave pública. O caminho de saída
precisa ser inexistente.

```powershell
$env:SECURITY_BACKUP_PRIVATE_KEY_FILE = 'C:\caminho-seguro\recovery-private.pem'
node scripts/backup-v3.mjs restore C:\backup\application-backup-v3 C:\backup\recovery-v3
```

O resultado contém tabelas em `tables/*.ndjson` (uma linha JSON por registro,
inclusive arquivo vazio para tabelas vazias), objetos em `storage/<bucket>/...`
e `media-manifest.json` (tipo, tamanho e SHA-256 de cada objeto). A autenticação
por parte, a checagem de hashes e contagens, a ordem dos IDs de auditoria, a
proteção de caminhos e a detecção de partes ausentes impedem declarar
recuperação completa com artefato inválido. Em falha o diretório recém-criado
é removido. Não coloque a saída recuperada em GitHub nem a pasta de cache
no artefato; proteja os dados privados e a chave de recuperação.

A importação no banco é um processo separado e deve ser planejada em
homologação; nenhuma restauração modifica produção automaticamente. O
formato v1/v2 e a ferramenta antiga continuam suportados para recuperar
arquivos antigos. Antes de liberar o v3 para produção, confirme o primeiro
artefato real e execute recuperação em máquina segura com a chave privada.

## Formatos legados v1/v2

O workflow diário, às 06:17 UTC, exporta somente as tabelas de aplicação listadas em `scripts/backup.mjs` e todos os arquivos dos buckets `product-images` e `campaign-images`, incluindo imagens privadas. Guarda um artefato criptografado por 30 dias. Também pode ser executado manualmente na branch principal.

Com `BACKUP_MEDIA_CACHE_DIR`, a transferência de imagens é incremental: a listagem atual continua obrigatória e arquivos com a mesma identidade, revisão e tamanho reutilizam uma cópia já criptografada. Cada artefato diário contém todas as imagens e as tabelas atuais; a restauração não depende do cache nem de artefatos anteriores. Objetos removidos deixam de integrar os próximos backups. Objetos novos, alterados ou sem revisão confiável são baixados novamente.

O cache `.backup-cache` contém apenas imagens criptografadas, tamanhos, hashes e autenticação HMAC com o segredo de servidor existente, sem nomes/caminhos de objetos, tabelas ou credenciais. Cache ausente, adulterado, expirado ou incompatível com projeto/chave pública/segredo provoca uma nova cópia. Nenhuma chave privada é necessária no CI. O primeiro backup após essa mudança ainda baixa as imagens; a economia aparece nas execuções seguintes. O resumo registra quantos arquivos foram baixados/reutilizados e os bytes baixados.

Não é um dump físico completo do banco. Não inclui o schema Auth, usuários/senhas/tokens de autenticação, segredos, funções SQL, políticas, grants, sequências, outros buckets nem a tabela temporária de quotas de segurança. Inclui identificadores de colaboradores nas tabelas de aplicação, para preservar histórico e referências. Código e migrations devem ser recuperados pelo repositório; contas Auth precisam de um plano próprio de recuperação.

A coleta REST ocorre em requisições separadas, não em uma transação consistente. Faça uma cópia adicional durante uma janela sem alterações antes de uma migração importante. Novas tabelas e buckets exigem atualizar a lista explícita e os testes. Qualquer falha de leitura, limite ou imagem interrompe a execução; uma execução falha não representa backup completo. Limites: 100 mil linhas por tabela, 100 mil objetos, 128 MiB transferidos e 128 MiB de JSON final, incluindo imagens em base64. O limite considera as imagens atuais e sua expansão em base64; reveja capacidade se o volume crescer. A lista inclui as dez tabelas antigas preservadas, além das treze usadas pelo site.

## Chaves e configuração

Use uma chave pública RSA de pelo menos 2048 bits em `security/backup-public.pem` ou na variável de repositório `SECURITY_BACKUP_PUBLIC_KEY`. O workflow usa `SUPABASE_URL` e o segredo existente `SUPABASE_SERVICE_ROLE_KEY`. A chave privada de recuperação deve ficar fora do repositório e do GitHub, com uma cópia offline protegida. Não a adicione a `.env`, ao artefato, ao workflow ou aos logs. Perder essa chave impede recuperar os backups. Trocar a chave exige preservar as chaves antigas enquanto houver backups associados.

Cada backup usa uma chave AES-256 aleatória com GCM, nonce aleatório e autenticação de integridade. Essa chave é encapsulada com RSA-OAEP/SHA-256. Durante a coleta e criptografia, os dados ficam em memória; somente o envelope criptografado é escrito em disco. Não há arquivos temporários de dados em texto aberto. A máquina executora ainda recebe os dados e deve ser confiável.

O formato interno v2 inclui envelopes criptografados individuais de imagens, vinculados ao bucket e caminho por dados autenticados. A recuperação valida também tamanho e SHA-256 e entrega o mesmo JSON v1 usado anteriormente. A leitura dos backups antigos v1 continua suportada. A chave pública deve continuar sendo a da chave privada de recuperação preservada pelo responsável.

## Provar a recuperação

Após configurar a chave e depois de mudanças importantes, baixe um artefato e prove a recuperação em uma máquina segura. Em PowerShell, configure `SECURITY_BACKUP_PRIVATE_KEY_FILE` com o caminho absoluto da chave privada e execute:

```powershell
$env:SECURITY_BACKUP_PRIVATE_KEY_FILE = 'C:\caminho-seguro\recovery-private.pem'
node scripts/backup.mjs restore application-backup.enc C:\caminho-seguro\recovery-verified.json
```

O comando valida a autenticação criptográfica, versão, tabelas, caminhos, tamanhos e hashes de cada imagem. Escreve somente no caminho explicitamente informado e recusa sobrescrever um arquivo existente. O JSON recuperado contém dados privados: mantenha-o protegido e remova-o quando terminar a verificação. A opção de restore não conecta nem sobrescreve o banco. A reposição real exige revisar os dados, restaurar migrations, preparar contas/referências e importar imagens/tabelas em ordem controlada em um ambiente de recuperação. Confirme catálogo, campanhas, imagens e permissões antes de mudar a produção.

Os testes locais provam round-trip, chave errada, adulteração e limites de estrutura usando chaves temporárias em memória. Não substituem a prova de recuperação com a chave privada real e um artefato real. O agendamento e armazenamento no GitHub só ficam ativos após publicar este workflow e configurar a chave pública.
