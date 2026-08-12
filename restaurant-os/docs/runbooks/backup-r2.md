# Backup PostgreSQL Railway para Cloudflare R2

## Estado do pacote BKP-01

O código deste runbook está pronto para backup lógico diário, criptografia antes
do upload, retenção 7/4/3, watchdog e restore verificado. Ele não toca produção
durante testes. O candidato continua **NO-GO** até as paredes externas da seção
"Ativação final" serem executadas: bucket/tokens reais, guarda offline da chave,
serviços Cron no Railway, três execuções automáticas e um restore vivo.

Metas iniciais:

- RPO: no máximo 24 horas;
- RTO: no máximo 60 minutos;
- backup válido para o gate: `COMMITTED` há menos de 25 horas;
- alerta operacional: último `COMMITTED` há mais de 30 horas;
- restore drill: antes da abertura e mensalmente.

## Contrato versionado do serviço

| Campo                           | Valor obrigatório                                      |
| ------------------------------- | ------------------------------------------------------ |
| Nome Railway                    | `mawall-backup`                                        |
| Root Directory                  | `/restaurant-os`                                       |
| Custom Config File              | `/restaurant-os/deploy/railway/db-backup/railway.json` |
| Tipo                            | Cron                                                   |
| Agenda UTC                      | `15 6 * * *`                                           |
| Horário aproximado em São Paulo | 03:15                                                  |
| Restart policy                  | `Never`                                                |
| Domínio público                 | nenhum                                                 |
| Rede do PostgreSQL              | privada, por Reference Variable                        |
| Timeout da aplicação            | 900 segundos                                           |

O manifesto Railway usa Dockerfile próprio e observa somente
`services/db-backup/src/**` e `deploy/railway/db-backup/**`. O serviço está
explicitamente fora do `RELEASE_TRIGGER.md`: um rollout comum da aplicação não
pode iniciar dump extraordinário. Não adicione healthcheck ou domínio ao cron.

A imagem contém PostgreSQL client 16, `pg_dump`, `pg_restore`, `age`, AWS CLI
compatível com S3 e Node 22.23.1. O processo roda como UID/GID 10001, sem root,
com diretório temporário 0700 e cleanup no caminho de sucesso e de falha.

O watchdog é um segundo serviço versionado:

| Campo              | Valor obrigatório                                               |
| ------------------ | --------------------------------------------------------------- |
| Nome Railway       | `mawall-backup-watchdog`                                        |
| Custom Config File | `/restaurant-os/deploy/railway/db-backup-watchdog/railway.json` |
| Agenda UTC         | `45 * * * *` (horário, afastado do backup das 06:15)            |
| Restart policy     | `Never`                                                         |
| Domínio/health     | nenhum                                                          |
| Token R2           | Object Read somente para `mawall-backups`                       |

Sua imagem é menor: Node 22.23.1, AWS CLI e certificados, sem PostgreSQL nem
`age`. Ela executa obrigatoriamente `CMD ["watchdog"]` como UID/GID 10002.

## Variáveis e destino exato

Configure em **Railway > mawall-backup > Variables**. Valores secretos nunca
entram em Git, manifest, evidência ou log.

| Variável                         | Destino/origem                               | Segredo | Valor/contrato                               |
| -------------------------------- | -------------------------------------------- | ------- | -------------------------------------------- |
| `DATABASE_URL`                   | Reference Variable do PostgreSQL de produção | sim     | URL privada libpq                            |
| `R2_ENDPOINT`                    | Cloudflare R2 > S3 API                       | não     | `https://<account>.r2.cloudflarestorage.com` |
| `R2_BUCKET`                      | bucket R2                                    | não     | `mawall-backups`                             |
| `R2_ACCESS_KEY_ID`               | token Object Read & Write limitado ao bucket | sim     | access key                                   |
| `R2_SECRET_ACCESS_KEY`           | mesmo token                                  | sim     | secret key                                   |
| `R2_REGION`                      | configuração do cliente S3                   | não     | `auto`                                       |
| `BACKUP_PREFIX`                  | variável do serviço                          | não     | `production`                                 |
| `BACKUP_ENVIRONMENT`             | variável do serviço                          | não     | `production`                                 |
| `BACKUP_AGE_RECIPIENT`           | parte pública da chave age                   | não     | começa com `age1`                            |
| `BACKUP_RETENTION_DAILY`         | variável do serviço                          | não     | `7`                                          |
| `BACKUP_RETENTION_WEEKLY`        | variável do serviço                          | não     | `4`                                          |
| `BACKUP_RETENTION_MONTHLY`       | variável do serviço                          | não     | `3`                                          |
| `BACKUP_TIMEOUT_SECONDS`         | variável do serviço                          | não     | `900`                                        |
| `RESTORE_TIMEOUT_SECONDS`        | sessão local de restore                      | não     | `3600` (máximo configurável `7200`)          |
| `BACKUP_MAX_AGE_HOURS`           | variável do serviço/watchdog                 | não     | `30`                                         |
| `BACKUP_ALERT_WEBHOOK_URL`       | endpoint do canal de incidente               | sim     | HTTPS                                        |
| `BACKUP_ALERT_WEBHOOK_TOKEN`     | token do canal de incidente                  | sim     | Bearer token                                 |
| `BACKUP_MANIFEST_SCHEMA_VERSION` | variável do serviço                          | não     | `1`                                          |
| `APP_GIT_SHA`                    | referência do release, se definida           | não     | SHA Git completo de 40 chars                 |
| `RESTORE_DATABASE_URL`           | somente sessão local do drill                | sim     | URL do banco vazio via túnel                 |
| `RESTORE_CONFIRM_DATABASE`       | somente sessão local do drill                | não     | nome exato do banco contido na URL           |

O código também aceita `RAILWAY_GIT_COMMIT_SHA`,
`RAILWAY_DEPLOYMENT_ID`, `RAILWAY_ENVIRONMENT_NAME` e
`RAILWAY_SERVICE_NAME`. Se `APP_GIT_SHA` e `RAILWAY_GIT_COMMIT_SHA` existirem,
eles precisam ser idênticos. Ausência ou SHA abreviado reprova o job.

Configure separadamente em **Railway > mawall-backup-watchdog > Variables**:
`R2_ENDPOINT`, `R2_BUCKET`, `R2_REGION`, `BACKUP_PREFIX`,
`BACKUP_ENVIRONMENT`, `BACKUP_MAX_AGE_HOURS`, `BACKUP_TIMEOUT_SECONDS`,
`BACKUP_MANIFEST_SCHEMA_VERSION`, `BACKUP_ALERT_WEBHOOK_URL` e
`BACKUP_ALERT_WEBHOOK_TOKEN`. As duas credenciais `R2_*KEY*` desse serviço vêm
de um token diferente, somente Object Read/List/Head no bucket. Não copie para
o watchdog `DATABASE_URL`, recipient/identidade age, retenção, SHA ou qualquer
credencial Object Write/Delete.

Retenção aceita apenas valores iguais ou maiores que 7/4/3, e
`BACKUP_MAX_AGE_HOURS` nunca pode exceder 30. Os limites de sanidade opcionais
são `BACKUP_MIN_PLAINTEXT_BYTES` (default 1024) e
`BACKUP_MIN_RESTORE_LIST_ENTRIES` (default 10). Aumente-os depois de
medir o primeiro dump; nunca reduza para fazer um arquivo suspeito passar.

Variáveis proibidas no serviço de backup:

- `BACKUP_AGE_IDENTITY`;
- `BACKUP_AGE_IDENTITY_FILE`;
- `BACKUP_AGE_PRIVATE_KEY`;
- `AGE_SECRET_KEY`.

O preflight falha se alguma delas existir. O Railway recebe somente o recipient
público. O watchdog aplica a mesma proibição; o restore local permite somente
`BACKUP_AGE_IDENTITY_FILE`, exige caminho absoluto e recusa chave literal em
variável.

## Bucket R2 privado

Em **Cloudflare > R2 > Create bucket**:

1. criar `mawall-backups` em storage class Standard;
2. manter `r2.dev` desabilitado;
3. não associar custom domain;
4. não criar CORS público;
5. criar token Object Read & Write restrito apenas a esse bucket;
6. usar credencial diferente em staging;
7. configurar regras por prefixo:

| Prefixo                      | Retenção da aplicação | Lifecycle de segurança | Bucket lock mínimo |
| ---------------------------- | --------------------: | ---------------------: | -----------------: |
| `mawall-production/daily/`   |                     7 |                14 dias |             7 dias |
| `mawall-production/weekly/`  |                     4 |                42 dias |            28 dias |
| `mawall-production/monthly/` |                     3 |               124 dias |            93 dias |

Locks prevalecem sobre lifecycle. Teste a combinação no bucket não produtivo
antes de ativá-la. A aplicação nunca apaga o último manifest válido; ao expirar
um item antigo, apaga primeiro o manifest (commit marker) e depois o ciphertext.
Se a segunda remoção falhar, sobra um órfão seguro, não um manifest mentiroso.

O cleanup só conta um backup quando manifest **e** `HeadObject` do ciphertext
conferem. Ele espera o lock mínimo mais uma hora antes de tentar remover: 7d+1h,
28d+1h e 93d+1h. Como o cron é diário, pode existir temporariamente uma cópia
extra por classe; isso é deliberado e evita alertas falsos/remoção antes do lock.

Alerta de orçamento: ciphertext total a partir de 8 GB ou dump médio a partir de
550 MB. O free tier não é promessa de custo zero. Weekly e monthly são
`CopyObject` dentro do R2; não há novo upload nem egress do PostgreSQL.

## Chave age

Gerar em uma estação offline/confiável, nunca no Railway:

```powershell
age-keygen -o mawall-backup-production.agekey
age-keygen -y mawall-backup-production.agekey
```

O segundo comando produz o recipient público para `BACKUP_AGE_RECIPIENT`.

1. guardar a chave privada no gerenciador de senhas de Luiz;
2. manter uma segunda cópia offline, criptografada e fisicamente separada;
3. testar as duas cópias com encrypt/decrypt de um arquivo descartável;
4. registrar apenas o fingerprint público `sha256:<24 hex>`;
5. nunca enviar a chave a Railway, R2, GitHub, webhook ou logs.

Perder as duas cópias torna todos os dumps irrecuperáveis. Rotação exige período
de sobreposição e restore comprovado de objetos cifrados por cada recipient.

## Fluxo atômico de backup

O container executa:

```text
advisory lock PostgreSQL
  -> temp 0700
  -> exportar uma snapshot SERIALIZABLE READ ONLY DEFERRABLE
  -> na snapshot: catálogo *Cents/payPercentBps/PK/escopo + migration + sentinelas + fingerprint
  -> pg_dump custom --snapshot=<exportada> --no-owner --no-privileges
  -> liberar snapshot imediatamente após pg_dump
  -> tamanho mínimo + pg_restore --list
  -> SHA-256 plaintext
  -> age recipient público
  -> SHA-256 ciphertext
  -> PutObject em chave UUID
  -> HeadObject (bytes + backup-id + checksum)
  -> PutObject do manifest por último (commit)
  -> CopyObject weekly no domingo / monthly no dia 1
  -> manifest de cada cópia por último
  -> retenção 7/4/3
  -> cleanup + unlock + exit 0
```

O lock é `pg_try_advisory_lock` mantido por uma conexão dedicada. Ele vale para
todo o banco, não apenas o filesystem de um container, e é liberado
automaticamente se o processo morrer. Railway também pula cron sobreposto.

O timeout envia `SIGTERM` e escala para `SIGKILL` após cinco segundos; backup e
watchdog têm teto de 900 segundos. Falha antes do commit não roda
retenção, preserva objetos anteriores, remove o temporário, envia alerta
sanitizado e termina diferente de zero. Se cleanup ou liberação de lock/snapshot
também falhar, o erro final é `OPERATION_CLEANUP_INCOMPLETE`, nunca o erro
primário sozinho. Logs são JSON e nunca incorporam stderr
de libpq/AWS/age, stack, URL do banco ou tokens.

A snapshot elimina a falsa escolha entre consistência e tráfego: inserts ou
pagamentos que ocorram depois de `pg_export_snapshot` seguem normalmente na
origem e não entram no archive nem na sua referência. O restore compara contra a
mesma visão usada pelo `pg_dump`, não contra uma leitura viva posterior.

Chaves:

```text
mawall-production/daily/YYYY/MM/<UTC>_<sha>_<backupId>.dump.age
mawall-production/daily/YYYY/MM/<UTC>_<sha>_<backupId>.manifest.json
mawall-production/weekly/YYYY/MM/<UTC>_<sha>_<backupId>.dump.age
mawall-production/weekly/YYYY/MM/<UTC>_<sha>_<backupId>.manifest.json
mawall-production/monthly/YYYY/MM/<UTC>_<sha>_<backupId>.dump.age
mawall-production/monthly/YYYY/MM/<UTC>_<sha>_<backupId>.manifest.json
```

Dump sem manifest não é restaurável. O manifest contém versão, backupId,
ambiente, horários, SHA/deployment, migration, versões PostgreSQL/pg_dump,
formato, age/fingerprint público, classe, object key, bytes, checksums,
quantidade do `pg_restore --list` e contagens de migrations, tenants, usuários,
pedidos, contas, pagamentos, caixas, estoque, outbox e audit logs. Também contém
o catálogo dinâmico de todas as colunas `*Cents` e `payPercentBps`, somas
(incluindo elementos de arrays de centavos), recortes com chaves pseudonimizadas
por hash e digest por linha, mais
SHA-256 canônico do catálogo e da fingerprint. Tipos monetários inesperados
reprovam em vez de ficarem silenciosamente fora da cobertura. Assim, valores
financeiros alterados com a mesma contagem de linhas reprovam. Ele não contém
host, usuário, senha, PII, pedido, QR, token ou stack trace; campos extras no
manifest também são recusados.

## Execução e backup extraordinário

O Cron usa o `CMD backup` da imagem. Para ensaio hermético não se usa esse
comando com credenciais reais. No serviço aprovado, um run manual do mesmo
deployment executa backup extraordinário antes de qualquer migration:

```powershell
node services/db-backup/src/cli.mjs backup
```

Copie `backupId`, manifest key, SHA, migration, início/fim e exit code para o
manifesto do release. Só prossiga com migration depois de HEAD e manifest
confirmados.

## Watchdog

O código do watchdog é:

```powershell
node services/db-backup/src/cli.mjs watchdog
```

Ele ignora marcadores JSON inválidos para fins de commit, encontra o último daily
e só o chama de válido depois de `HeadObject` confirmar ciphertext, bytes,
backup-id e checksum. Ausência/truncamento do objeto, idade maior que 30 horas e
limites de 8 GB/550 MB saem non-zero e alertam. O Cron versionado
`mawall-backup-watchdog` executa a cada hora com token R2 somente leitura. Duas
falhas transitórias podem ser agregadas pelo canal externo; corrupção, ausência
de manifest/ciphertext ou idade vencida são críticas.

## Restore drill sem entregar a chave ao Railway

O restore é executado de uma estação confiável de Luiz. A chave privada fica em
arquivo 0600 local; não vira variável Railway. Para alcançar um PostgreSQL vazio
e privado no ambiente `restore-drill`, abra um túnel autenticado do Railway para
esse banco e aponte `RESTORE_DATABASE_URL` ao endpoint local do túnel.

Antes:

1. criar ambiente `restore-drill` e PostgreSQL novo, vazio e privado;
2. desligar webhooks, Pix, iFood, email, mensagens, IA e writes de integração;
3. criar token R2 temporário Object Read somente para `mawall-backups`;
4. iniciar o túnel sem expor domínio do banco;
5. definir na sessão local `R2_*`, `BACKUP_ENVIRONMENT=production`,
   `BACKUP_PREFIX=production`, alerta, `RESTORE_TIMEOUT_SECONDS=3600`,
   `RESTORE_DATABASE_URL`, `RESTORE_CONFIRM_DATABASE=<nome-exato>` e
   `BACKUP_AGE_IDENTITY_FILE` absoluto apontando ao arquivo local 0600;
6. remover `DATABASE_URL` da origem; sua mera presença faz o CLI falhar;
7. confirmar que o alvo não se chama `postgres`, `template0` ou `template1`.

Executar sem sobrescrever relatório anterior:

```powershell
node services/db-backup/src/cli.mjs restore `
  --manifest mawall-production/daily/YYYY/MM/<id>.manifest.json `
  --report C:\evidencias\mawall-restore-<backupId>.json
```

O engine faz download do manifest e ciphertext, HEAD, checksum ciphertext,
preflight 0600 da identidade (em POSIX), decrypt, checksum plaintext,
`pg_restore --list`, recusa qualquer relação fora de schemas de sistema e
executa:

```text
pg_restore --exit-on-error --single-transaction --no-owner --no-privileges
ANALYZE
```

Depois abre uma única snapshot de verificação e exige migration, catálogo
`*Cents`, todas as sentinelas e cada métrica da fingerprint financeira
exatamente iguais ao manifest, com tolerância zero. Só então grava relatório
0600 com `status=VERIFIED`, RPO, RTO fim a fim,
`dataRestoreSeconds`, duração total, checks, contagens e número de métricas
financeiras comparadas. Qualquer divergência termina diferente de zero. O
diretório temporário — inclusive dump claro — é removido até em falha; falha de
cleanup ganha código explícito e não pode ser mascarada.

Após aprovação:

1. executar smoke com integrações externas OFF;
2. anexar relatório e resultado do smoke ao release;
3. revogar imediatamente o token R2 temporário;
4. encerrar túnel;
5. apagar cópias claras e confirmar cleanup;
6. destruir o ambiente restore-drill quando a evidência estiver guardada.

Para desastre real: maintenance mode, parar writes, restaurar em banco novo,
validar, trocar Reference Variable, reiniciar API/workers, executar smoke
financeiro/operacional e manter o banco anterior intacto até a decisão final.
Rollback troca a Reference Variable de volta; nunca restaura por cima da origem.

## Testes locais herméticos

Usar exatamente Node 22.23.1, sem Docker, rede, banco ou segredo:

```powershell
$node = 'C:\Users\Luiz\.cache\codex-runtimes\mawall-node-v22.23.1\node-v22.23.1-win-x64\node.exe'
$tests = Get-ChildItem services\db-backup\test\*.test.mjs
& $node --test $tests.FullName
```

A suíte cobre fluxo backup/restore, snapshot exportada, fingerprint financeira,
promoção weekly/monthly, truncamento, HeadObject/checksum, chave age errada,
token inválido, concorrência, cleanup incompleto, lock+folga, último válido,
alerta, idade acima de 30h, parâmetros seguros do pg_dump/restore e os dois
contratos Railway. Ela usa adapters/fakes e não certifica ferramentas ou R2.

### Integração PostgreSQL descartável

O teste opt-in executa `psql`, snapshot exportada, escrita concorrente real,
`pg_dump --snapshot`, `pg_restore`, sentinelas e fingerprint contra dois bancos
locais descartáveis. Ele recusa rede não-loopback e nomes sem o prefixo
`mawall_bkp_test_`:

```powershell
$env:BKP_POSTGRES_INTEGRATION='1'
$env:BKP_TEST_SOURCE_DATABASE_URL='postgresql://test:test@127.0.0.1:5432/mawall_bkp_test_source'
$env:BKP_TEST_RESTORE_DATABASE_URL='postgresql://test:test@127.0.0.1:5432/mawall_bkp_test_restore'
& $node --test services/db-backup/test/integration/postgres-snapshot.integration.test.mjs
```

O teste executa `DROP SCHEMA public CASCADE` somente depois dessas travas; nunca
aponte as variáveis a banco persistente. Sem opt-in ele aparece como `SKIP`, não
como certificação.

### Round-trip completo com age e S3 descartável

O segundo teste opt-in usa os binários da própria imagem Railway e prova, sem
produção: PostgreSQL 16, lock, snapshot, `pg_dump`, `age`, Put/Head/manifest,
`CopyObject` weekly/monthly, download, decrypt, `pg_restore`, reconciliação e
falha sanitizada com token inválido. O alvo S3 é MinIO efêmero, sem volume; isso
certifica o protocolo S3 local, não a configuração viva do Cloudflare R2.

```powershell
docker build -t mawall-db-backup:bkp01-test -f deploy/railway/db-backup/Dockerfile .
docker exec restaurant_os_postgres dropdb --if-exists -U restaurant mawall_bkp_test_source
docker exec restaurant_os_postgres dropdb --if-exists -U restaurant mawall_bkp_test_restore
docker exec restaurant_os_postgres createdb -U restaurant mawall_bkp_test_source
docker exec restaurant_os_postgres createdb -U restaurant mawall_bkp_test_restore

docker run -d --rm --name mawall_bkp_minio `
  --network container:restaurant_os_postgres `
  -e MINIO_ROOT_USER=minio-test-access `
  -e MINIO_ROOT_PASSWORD=minio-test-secret-12345 `
  minio/minio@sha256:14cea493d9a34af32f524e538b8346cf79f3321eff8e708c1e2960462bd8936e `
  server /data --address :9000 --console-address :9001

$env:BKP_FULL_INTEGRATION='1'
$env:BKP_TEST_SOURCE_DATABASE_URL='postgresql://restaurant:restaurant@127.0.0.1:5432/mawall_bkp_test_source'
$env:BKP_TEST_RESTORE_DATABASE_URL='postgresql://restaurant:restaurant@127.0.0.1:5432/mawall_bkp_test_restore'
$env:BKP_TEST_S3_ENDPOINT='http://127.0.0.1:9000'
$env:BKP_TEST_S3_BUCKET='mawall-bkp-test-roundtrip'
$env:BKP_TEST_S3_ACCESS_KEY_ID='minio-test-access'
$env:BKP_TEST_S3_SECRET_ACCESS_KEY='minio-test-secret-12345'
$testPath = (Resolve-Path services/db-backup/test).Path

try {
  docker run --rm --network container:restaurant_os_postgres `
    -v "${testPath}:/opt/mawall-backup/test:ro" `
    -e BKP_FULL_INTEGRATION -e BKP_TEST_SOURCE_DATABASE_URL `
    -e BKP_TEST_RESTORE_DATABASE_URL -e BKP_TEST_S3_ENDPOINT `
    -e BKP_TEST_S3_BUCKET -e BKP_TEST_S3_ACCESS_KEY_ID `
    -e BKP_TEST_S3_SECRET_ACCESS_KEY `
    --entrypoint /usr/local/bin/node mawall-db-backup:bkp01-test `
    --test /opt/mawall-backup/test/integration/full-backup-minio.integration.test.mjs
} finally {
  docker stop mawall_bkp_minio
  docker exec restaurant_os_postgres dropdb --if-exists -U restaurant mawall_bkp_test_source
  docker exec restaurant_os_postgres dropdb --if-exists -U restaurant mawall_bkp_test_restore
}
```

O teste aceita HTTP somente porque exige endpoint loopback, bucket com prefixo
`mawall-bkp-test-` e bancos `mawall_bkp_test_*`; o config de produção continua
exigindo HTTPS. Cloudflare R2 real, bucket locks/lifecycle, token restrito, três
crons e guarda offline da chave continuam na ativação final externa.

## Ativação final e evidência obrigatória

Marcar apenas com evidência atual:

- [ ] bucket Standard privado, sem `r2.dev`, custom domain ou CORS;
- [ ] token write limitado ao bucket no backup e token read temporário no drill;
- [ ] duas cópias testadas da chave privada fora do Railway;
- [ ] lifecycle e bucket locks 14/42/124 e 7/28/93;
- [ ] Custom Config File carregado pelo Railway, sem domínio público;
- [ ] cron `15 6 * * *`, restart `Never`, timeout 900;
- [ ] watchdog com Custom Config próprio, cron `45 * * * *`, sem domínio e
      token Object Read separado;
- [ ] três execuções automáticas consecutivas, cada uma com ciphertext, HEAD e
      manifest válido;
- [ ] falha controlada gera alerta e preserva o último válido;
- [ ] watchdog alerta `>30h` e limites de armazenamento;
- [ ] restore completo do schema atual em banco vazio;
- [ ] migrations, sentinelas e smoke reconciliados;
- [ ] RPO medido <=24h e RTO medido <=60min;
- [ ] zero dump claro depois do job/drill;
- [ ] token de restore revogado e ambiente/túnel destruídos.

Sem qualquer item, BKP-01 está preparado em código, mas não aprovado ao vivo.

## Rollback do pacote

Desabilitar o Cron sem apagar bucket, manifests ou ciphertext. Preservar a
versão anterior do serviço e todos os objetos até a nova versão provar três
sucessos e restore. Nunca reduzir retenção, remover locks ou apagar o último
válido como parte de rollback.
