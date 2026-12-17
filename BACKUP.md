# Backup criptografado da aplicação

O backup exporta as tabelas listadas em `scripts/backup.mjs` e todos os objetos dos buckets `product-images` e `campaign-images`. Não é um dump físico: Auth, senhas, funções SQL, políticas, grants, sequências e outros buckets exigem um plano próprio. Código e migrations são recuperados pelo repositório.

## Abrangência das tabelas

As seis tabelas identificadas na revisão foram classificadas assim:

| Tabela | Classe | Decisão |
| --- | --- | --- |
| `trier_price_runs` | Histórico de consultas e resultados Trier | Incluída |
| `trier_price_observations` | Histórico das ofertas observadas, ligado aos runs | Incluída |
| `trier_discount_sync_state` | Estado operacional e resumo da sincronização | Incluída; qualquer recuperação exige revisão de leases/cursor antes de reativar a sincronização |
| `trier_provider_lock` | Trava operacional de curta duração | Excluída; é recriada pela migration e restaurar uma lease antiga pode bloquear o provedor |
| `trier_registration_cache` | Cache temporário de pesquisas e prévias com expiração | Excluída; não é fonte de histórico e é recriada por novas consultas |
| `security_request_quotas` | Contadores temporários de segurança, descartados após dois dias | Excluída; são recriados pelas requisições e a tabela não concede leitura à service role |

As três exclusões são deliberadas. A restauração de estados operacionais incluídos nunca deve ser automática em produção. Outras tabelas e buckets novos exigem revisão explícita antes de afirmar que a cópia cobre os dados necessários.

## Formato atual (v4)

`node scripts/backup.mjs backup application-backup.enc` cria um **diretório** com `header.json`, `manifest.enc` e `segment-*.bin`. As páginas de até 1.000 registros e os objetos de armazenamento são criptografados com AES-256-GCM. O manifesto **também é criptografado** e contém contagens por tabela, caminhos de objetos, tamanhos e SHA-256 dos dados originais e cifrados. `header.json` contém apenas a chave AES encapsulada com RSA-OAEP/SHA-256, nonces, tags e índices/hashes de arquivos cifrados; não contém registros, caminhos de objetos nem contagens por tabela. O diretório final só aparece após todos os arquivos serem concluídos.

`trier_inventory_audit` usa paginação por `id` com limite superior capturado no início. As demais tabelas usam paginação ordenada e contagem exata. Se a contagem mudar durante a coleta ou uma leitura falhar, a execução falha sem declarar um backup completo. Requisições REST separadas não formam uma transação consistente entre tabelas. Execute uma cópia em janela sem alterações para recuperação rigorosa. O backup de imagens v4 baixa cada objeto novamente; o cache incremental v2 permanece no código somente para compatibilidade com arquivos antigos.

## Validação manual isolada no GitHub

Após autorização específica para enviar a branch, use o workflow **Backup criptografado dos dados da aplicação** com `workflow_dispatch` e selecione `fix/encrypted-backup-scalability`. O job aceita essa branch apenas em execução manual, faz checkout do commit selecionado, reutiliza `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` e `SECURITY_BACKUP_PUBLIC_KEY` já configurados no GitHub e executa:

```text
node scripts/backup.mjs backup application-backup.enc
node scripts/backup.mjs verify-ciphertext application-backup.enc
```

`verify-ciphertext` confere que todos os arquivos listados estão presentes, com os tamanhos e SHA-256 de seu conteúdo cifrado. A verificação é preliminar: a autenticação do manifesto, os hashes dos dados originais e a recuperação completa exigem a chave privada **fora do GitHub**. O workflow envia somente o diretório cifrado como artefato; nenhuma chave privada ou recuperação em texto aberto é enviada. O job agendado continua restrito à `main`. Executar o workflow manual nessa branch não altera o banco e não aciona publicação ou sincronização Trier.

## Recuperação e verificação local

Em ambiente local isolado, baixe o artefato completo e extraia-o em um diretório novo. Configure `SECURITY_BACKUP_PRIVATE_KEY_FILE` com o caminho absoluto da chave privada guardada fora do repositório. Execute:

```powershell
node scripts/backup.mjs verify C:\caminho-seguro\application-backup.enc
node scripts/backup.mjs restore C:\caminho-seguro\application-backup.enc C:\caminho-seguro\recovery-verified
```

`verify` autentica o manifesto, descriptografa cada segmento e confere SHA-256, tamanho e quantidade de registros sem gravar texto aberto. `restore` repete as verificações e cria `tables/<tabela>.ndjson`, `storage/<número>.bin` e um manifesto local para mapear os objetos. Não se conecta ao Supabase. A saída recuperada contém dados privados: proteja-a e remova-a após a prova conforme a política de retenção. Compare as contagens do manifesto com consultas autorizadas de leitura feitas na janela do backup; as contagens de tabelas ativas podem mudar depois.

Backups anteriores v3 de `badd04c` continuam recuperáveis pelo mesmo comando de diretório, mesmo sem as três tabelas adicionadas agora. Arquivos únicos v1/v2 continuam usando `node scripts/backup.mjs restore backup-antigo.enc recovery-legacy.json`. Preserve a chave privada correspondente a cada geração de backup.

## Troca controlada da chave de recuperação

O workflow usa **a variável de repositório ou organização** `SECURITY_BACKUP_PUBLIC_KEY`. O arquivo `security/backup-public.pem` é a alternativa local quando essa variável está ausente. A etapa `backup-key-check.mjs workflow` compara a impressão digital SHA-256 (SPKI DER) da variável efetiva com a do arquivo versionado **antes** da leitura dos dados; uma ausência ou divergência interrompe o job. A credencial disponível para a revisão não permite ler a variável diretamente pela API do GitHub. Logo, a chave efetiva anterior não pode ser confirmada apenas pelo arquivo local: o primeiro job após a atualização autorizada deve mostrar impressões digitais iguais.

Em 2026-12-17, a geração local de um novo par RSA-3072 foi autorizada e concluída. A chave pública **nova** está preparada no arquivo versionado desta branch, com impressão digital SHA-256 (SPKI DER) `4a751049f94c5ab6655d60ae88574b2ae6ecebbf3a1087520002b666f4f45162`. A chave pública anterior tinha impressão digital `dfd87f3db430819d9df3e09ea74ad312f14bbef3d39f910a69e6d3878f931559` e foi preservada fora do repositório. A chave privada nova e sua cópia protegida permanecem **somente em diretórios locais protegidos**. A variável do GitHub não foi alterada e o novo backup real ainda não foi executado.

Mantenha os artefatos criptografados anteriores e a chave pública original, com identificadores e hashes, sem sobrescrevê-los. Se a chave privada original continuar indisponível, esses backups antigos não poderão ser descriptografados; a nova chave não os recupera. Não apague os arquivos antigos enquanto a política de retenção exigir preservação.

Para concluir a ativação, após autorização **separada** para atualizar o GitHub e enviar a branch, o responsável deve:

1. Confirmar que `node scripts/backup-key-check.mjs pair` aceita o par local e mostra a impressão digital nova acima. A chave pública anterior deve ser rejeitada contra essa chave privada.
2. Atualizar `SECURITY_BACKUP_PUBLIC_KEY` no escopo do GitHub efetivamente usado pelo workflow com **a mesma chave pública nova** e enviar o commit da branch após autorização. Nunca cadastrar a chave privada como Secret, variável, arquivo versionado ou artefato. A etapa de pré-verificação no workflow deve registrar a mesma impressão digital antes de qualquer exportação.
3. Executar manualmente o workflow na branch autorizada. Conferir que o job produziu um artefato novo, com `header.json`, `manifest.enc` e todos os segmentos cifrados. O workflow executa `verify-ciphertext`; baixar o artefato e repetir essa verificação localmente.
4. Em diretório local isolado, executar `verify` e depois `restore` com `SECURITY_BACKUP_PRIVATE_KEY_FILE` apontando para a **nova** chave. Comparar contagens e hashes do manifesto recuperado com os resultados da leitura e registrar duração, tamanho e pico de memória. O teste local não deve gravar no Supabase. Proteja e elimine os arquivos recuperados em texto aberto após a prova, conforme a política de retenção.

A execução real de uma nova cópia e a recuperação integral ficam pendentes da configuração autorizada da chave pública no GitHub. A cópia de recuperação local da chave privada usa DPAPI do usuário Windows atual: ela **não** substitui uma cópia offline independente desse perfil e desse disco. Nenhuma mídia removível estava disponível na preparação. Uma verificação dos segmentos cifrados de um backup antigo não substitui a recuperação com a chave privada correspondente.
