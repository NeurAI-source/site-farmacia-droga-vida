# Backup criptografado da aplicação

O backup exporta as tabelas listadas em `scripts/backup.mjs` e todos os objetos dos buckets `product-images` e `campaign-images`. Ele não inclui Auth, senhas, funções SQL, políticas, outros buckets ou um dump físico do banco. Código e migrations são recuperados pelo repositório.

## Formato atual (v3)

`node scripts/backup.mjs backup application-backup.enc` cria um **diretório** com `manifest.json` e segmentos `segment-*.bin`. Cada página de até 1.000 registros vira um segmento criptografado com AES-256-GCM. Imagens são transmitidas diretamente para segmentos criptografados, sem arquivo temporário em texto aberto. A chave aleatória do arquivo é encapsulada com RSA-OAEP/SHA-256. O manifesto registra contagens por tabela, tamanho e SHA-256 dos dados originais e criptografados por segmento, além do total de linhas e objetos; um HMAC autentica todo o manifesto. O diretório final só aparece quando todos os segmentos e o manifesto foram concluídos.

`trier_inventory_audit` usa paginação por `id` com limite superior capturado no início. As demais tabelas usam paginação ordenada e contagem exata. Se a contagem mudar durante a coleta, ou se uma leitura falhar, o backup falha sem declarar um artefato completo. As consultas REST são separadas e não formam uma transação consistente entre tabelas. Para uma cópia de recuperação rigorosa, faça o backup em uma janela sem alterações e repita a verificação.

O backup de imagens v3 faz uma leitura completa por execução. O cache incremental v2 permanece disponível no código para recuperar e testar arquivos antigos, mas não é usado pelo novo fluxo. A execução agendada do workflow e a publicação de alterações só mudam após merge autorizado na `main`.

## Chaves

Use uma chave pública RSA de pelo menos 2048 bits em `security/backup-public.pem` ou `SECURITY_BACKUP_PUBLIC_KEY`. A coleta precisa de `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` configurados fora do repositório. A chave privada de recuperação deve permanecer fora do repositório, do GitHub e dos logs. Preserve as chaves privadas antigas enquanto houver backups associados.

## Gerar, verificar e recuperar

Em uma máquina autorizada, configure as variáveis de ambiente e execute. O script faz apenas leituras (`GET` e `POST` de listagem de objetos), embora a credencial `SUPABASE_SERVICE_ROLE_KEY` tenha privilégios mais amplos; proteja-a como segredo:

```powershell
node scripts/backup.mjs backup C:\caminho-seguro\application-backup.enc
```

O caminho de saída deve ser novo. Confirme no log `Encrypted backup complete` e a contagem esperada de `trier_inventory_audit`. Guarde **o diretório inteiro**, incluindo todos os segmentos e `manifest.json`. Uma cópia incompleta ou sem o manifesto não é recuperável.

Em ambiente isolado, configure `SECURITY_BACKUP_PRIVATE_KEY_FILE` para o arquivo da chave privada e execute:

```powershell
node scripts/backup.mjs verify C:\caminho-seguro\application-backup.enc
node scripts/backup.mjs restore C:\caminho-seguro\application-backup.enc C:\caminho-seguro\recovery-verified
```

`verify` autentica o manifesto e descriptografa cada parte para conferir SHA-256, tamanho e quantidade de registros sem gravar dados em texto aberto. `restore` faz a mesma validação e cria um diretório novo com `tables/<tabela>.ndjson`, `storage/<número>.bin` e um manifesto com o mapeamento dos arquivos para os caminhos originais. Ele não conecta ao banco e não importa dados. Os arquivos recuperados contêm dados privados; proteja e descarte a cópia de teste conforme a política de retenção.

Para backups anteriores v1/v2, mantenha o comando legado:

```powershell
node scripts/backup.mjs restore C:\caminho-seguro\backup-antigo.enc C:\caminho-seguro\recovery-legacy.json
```

O arquivo JSON legado ainda é gerado e verificado pelo código anterior. Os testes automatizados cobrem a recuperação antiga e nova com chaves temporárias e dados sintéticos. Eles não substituem uma prova de recuperação do artefato real com a chave privada correspondente.
