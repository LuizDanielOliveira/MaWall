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
- backup válido para a abertura: `COMMITTED` há menos de 25 horas. Nenhum
  processo automático aplica esse número — o limite que o código aplica sozinho
  é 30h (`BACKUP_MAX_AGE_HOURS`, watchdog e `verify`). Para transformar a meta
  de 25h em verificação de verdade, rode
  `pnpm backup:check --latest daily --max-age-hours 25`, que sai diferente de
  zero com `BACKUP_STALE`;
- alerta operacional automático: último `COMMITTED` há mais de 30 horas;
- conferência barata: diária (`pnpm backup:check`);
- restore drill completo: antes da abertura e mensalmente.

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

A imagem é `postgres:18-bookworm` fixada por digest
(`deploy/railway/db-backup/Dockerfile`): ela traz o **cliente PostgreSQL 18** —
`pg_dump`, `pg_restore`, `psql` —, mais `age`, AWS CLI compatível com S3 e o
binário Node 22.23.3 copiado de `node:22.23.3-bookworm-slim`. O processo roda
como UID/GID 10001, sem root, com diretório temporário 0700 e cleanup no caminho
de sucesso e de falha.

> **Versão do cliente.** Até 15/08/2026 este runbook afirmava "PostgreSQL client
> 16". Era falso: quem seguisse a instrução provisionaria um cliente **menor**
> que o servidor, e `pg_dump` recusa isso (`server version mismatch`). A regra é
> `major(cliente) >= major(servidor)`. No primeiro ensaio real (15/08/2026) o
> servidor de produção respondeu `18.4` e o `pg_dump` da imagem, `18.6`. Não
> confie nesses números ao longo do tempo: cada manifest carrega
> `postgresServerVersion` e `pgDumpVersion` medidos naquela execução — leia-os
> com `pnpm backup:check --latest daily` (seção "Conferir um backup sem
> restaurar") em vez de reproduzir uma versão escrita aqui.

O watchdog é um segundo serviço versionado:

| Campo              | Valor obrigatório                                               |
| ------------------ | --------------------------------------------------------------- |
| Nome Railway       | `mawall-backup-watchdog`                                        |
| Custom Config File | `/restaurant-os/deploy/railway/db-backup-watchdog/railway.json` |
| Agenda UTC         | `45 * * * *` (horário, afastado do backup das 06:15)            |
| Restart policy     | `Never`                                                         |
| Domínio/health     | nenhum                                                          |
| Token R2           | Object Read/List/Head para `mawall-backups` (sem Write/Delete)  |

Sua imagem é menor: Node 22.23.3, AWS CLI e certificados, sem PostgreSQL nem
`age`. Ela executa obrigatoriamente `CMD ["watchdog"]` como UID/GID 10002.

## Variáveis e destino exato

Configure em **Railway > mawall-backup > Variables**. Valores secretos nunca
entram em Git, manifest, evidência ou log.

| Variável                           | Destino/origem                               | Segredo | Valor/contrato                                                                  |
| ---------------------------------- | -------------------------------------------- | ------- | ------------------------------------------------------------------------------- |
| `DATABASE_URL`                     | Reference Variable do PostgreSQL de produção | sim     | URL privada libpq                                                               |
| `R2_ENDPOINT`                      | Cloudflare R2 > S3 API                       | não     | `https://<account>.r2.cloudflarestorage.com`                                    |
| `R2_BUCKET`                        | bucket R2                                    | não     | `mawall-backups`                                                                |
| `R2_ACCESS_KEY_ID`                 | token Object Read & Write limitado ao bucket | sim     | access key                                                                      |
| `R2_SECRET_ACCESS_KEY`             | mesmo token                                  | sim     | secret key                                                                      |
| `R2_REGION`                        | configuração do cliente S3                   | não     | `auto`                                                                          |
| `BACKUP_PREFIX`                    | variável do serviço                          | não     | `production`                                                                    |
| `BACKUP_ENVIRONMENT`               | variável do serviço                          | não     | `production`                                                                    |
| `BACKUP_AGE_RECIPIENT`             | parte pública da chave age                   | não     | começa com `age1`                                                               |
| `BACKUP_RETENTION_DAILY`           | variável do serviço                          | não     | `7`                                                                             |
| `BACKUP_RETENTION_WEEKLY`          | variável do serviço                          | não     | `4`                                                                             |
| `BACKUP_RETENTION_MONTHLY`         | variável do serviço                          | não     | `3`                                                                             |
| `BACKUP_TIMEOUT_SECONDS`           | variável do serviço                          | não     | `900`                                                                           |
| `RESTORE_TIMEOUT_SECONDS`          | sessão local de restore                      | não     | `3600` (máximo configurável `7200`)                                             |
| `VERIFY_TIMEOUT_SECONDS`           | sessão de conferência (`verify`)             | não     | `900` (máximo configurável `3600`)                                              |
| `BACKUP_MAX_AGE_HOURS`             | variável do serviço/watchdog                 | não     | `30`                                                                            |
| `BACKUP_ALERT_WEBHOOK_URL`         | endpoint do canal de incidente               | sim     | HTTPS                                                                           |
| `BACKUP_ALERT_WEBHOOK_TOKEN`       | token do canal de incidente                  | sim     | Bearer token (só usado em canal `generic`; num webhook do Discord fica sem uso) |
| `BACKUP_MANIFEST_SCHEMA_VERSION`   | variável do serviço                          | não     | `1`                                                                             |
| `APP_GIT_SHA`                      | referência do release, se definida           | não     | SHA Git completo de 40 chars                                                    |
| `RESTORE_DATABASE_URL`             | somente sessão local do drill                | sim     | URL do banco vazio via túnel                                                    |
| `RESTORE_CONFIRM_DATABASE`         | somente sessão local do drill                | não     | nome exato do banco contido na URL                                              |
| `RESTORE_ALLOWED_HOSTS`            | opcional, somente sessão local do drill      | não     | hosts exatos fora de loopback, sem curinga                                      |
| `BACKUP_EXECUTION_MODE`            | somente sessão local do drill                | não     | `live` (padrão) ou `drill`                                                      |
| `BACKUP_DRILL_ALERT_WEBHOOK_URL`   | opcional, canal separado de ensaio           | sim     | HTTPS, obrigatoriamente diferente do de incidente                               |
| `BACKUP_DRILL_ALERT_WEBHOOK_TOKEN` | par obrigatório da variável acima            | sim     | Bearer token                                                                    |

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

O timeout aborta os filhos: comandos como `pg_dump`/`age`/AWS CLI recebem
`SIGTERM` e, cinco segundos depois, `SIGKILL`; as sessões `psql` de lock e de
snapshot recebem antes um `SIGINT` (cancelamento limpo da query), depois
`SIGTERM` em 1s e `SIGKILL` em 6s. Backup e
watchdog têm teto de 900 segundos. Falha antes do commit não roda
retenção, preserva objetos anteriores, remove o temporário, envia alerta
sanitizado e termina diferente de zero. Se cleanup ou liberação de lock/snapshot
também falhar, o erro final é `OPERATION_CLEANUP_INCOMPLETE`, nunca o erro
primário sozinho. Logs são JSON e nunca incorporam stderr
de libpq/AWS/age, stack, URL do banco ou tokens.

### Qual foi a causa: `primaryCode` e `causes`

`OPERATION_CLEANUP_INCOMPLETE` é a consequência, não o fato. No primeiro ensaio
real (15/08/2026) o operador recebeu exatamente esse código quando o fato era
disco cheio no download do ciphertext, e só um harness importando `core.mjs`
revelou a verdade. Desde então, log, alerta e a linha de erro do CLI trazem três
campos:

| Campo         | Significado                                         |
| ------------- | --------------------------------------------------- |
| `code`        | o código lançado (o wrapper, quando existe um)      |
| `primaryCode` | o código do fato primário que derrubou a operação   |
| `causes`      | a cadeia achatada, do mais próximo ao mais profundo |

O ensaio de disco cheio sai assim, em uma linha:

```json
{
  "event": "db_backup_cli_failed",
  "code": "OPERATION_CLEANUP_INCOMPLETE",
  "primaryCode": "CIPHERTEXT_DOWNLOAD_FAILED",
  "causes": [
    "CIPHERTEXT_DOWNLOAD_FAILED",
    "COMMAND_FAILED",
    "DISK_FULL",
    "TEMP_CLEANUP_FAILED",
    "ENOTEMPTY"
  ]
}
```

`causes` contém **apenas códigos** — tokens `ASSIM_MAIUSCULOS`. A proteção
antiga continua valendo: o stderr de `pg_dump`, `psql`, `age` e AWS CLI nunca é
copiado para erro, log ou alerta, porque pode conter endpoint, usuário, senha ou
object key. O que ele produz é uma **classe** de um enum fechado
(`DISK_FULL`, `CREDENTIALS_REJECTED`, `PERMISSION_DENIED`, `OBJECT_NOT_FOUND`,
`HOST_UNRESOLVED`, `CONNECTION_REFUSED`, `OPERATION_TIMED_OUT`,
`OUT_OF_MEMORY`, `EXECUTABLE_NOT_FOUND`); qualquer elo sem código reconhecível
vira `UNCLASSIFIED_ERROR` em vez de vazar texto. Erros do sistema operacional
(`ENOSPC`, `ENOENT`, `EACCES`) entram na cadeia pelo próprio código.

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

## Entrega do alerta

Um alerta que não chega não existe. O canal declara **qual protocolo fala**, e o
protocolo sai do host de `BACKUP_ALERT_WEBHOOK_URL`:

| Host                                                           | `kind`    | Corpo enviado                                       | Header `Authorization` |
| -------------------------------------------------------------- | --------- | --------------------------------------------------- | ---------------------- |
| `discord.com`, `discordapp.com`, `ptb.` e `canary.discord.com` | `discord` | `{"content": "<texto legível, ≤ 2000 chars>"}`      | **não enviado**        |
| qualquer outro                                                 | `generic` | payload estruturado (`code`, `severity`, `causes`…) | `Bearer <token>`       |

Por que a distinção existe: a API do Discord exige `content` (ou `embeds`,
`components`, `file`, `poll`) e responde `400 50006 Cannot send an empty
message` a qualquer outro corpo. Até 15/08/2026 o serviço postava o payload
estruturado cru em qualquer endpoint — contra o Discord isso **nunca** poderia
funcionar, e nenhum alerta deste serviço chegou ao canal do dono.

A rota de webhook do Discord **não pede** header `Authorization` (o token já está
no path da URL). Por isso ele não é mais enviado para lá:
`BACKUP_ALERT_WEBHOOK_TOKEN` continua obrigatório na configuração e é usado
apenas por canais `generic`. Num canal Discord ele fica sem uso — não é enviado
a lugar nenhum.

Falha de entrega **nunca é silenciosa**. Ela vira a linha
`event="alert_delivery_failed"` com `alertStatus` (o código HTTP) e
`alertFailureCode` (`ALERT_RECEIVER_HTTP_ERROR` ou `ALERT_NETWORK_ERROR`), o que
separa "o receptor recusou" de "a rede caiu". Rede e `429`/`5xx` são reenviados
até 3 vezes; `4xx` não é reenviado, porque recusa de formato não melhora com
insistência.

Teste que prova tudo isso sem tocar no Discord real (sobe um servidor local que
aplica as regras da API oficial):

```powershell
node --test services/db-backup/test/alert-delivery.test.mjs
```

> **Alerta é só de falha.** Backup bem-sucedido e watchdog saudável **não**
> mandam nada. Silêncio no Discord é o estado normal — o sinal de vida vem do
> vigia externo, não deste serviço.

## Conferir um backup sem restaurar

Até 15/08/2026 conferir **um backup específico** só tinha o caminho caro:
`pnpm backup:verify` é um atalho para o comando `restore`, que exige PostgreSQL
descartável de pé, baixa o dump inteiro e reconcilia dados. Serve para o
GO/NO-GO e para o ensaio mensal — não para a pergunta de todo dia. E o que custa
caro deixa de ser feito, que é o pior resultado possível para um backup.

O comando `verify` responde a mesma pergunta em duas profundidades, e declara em
qual delas respondeu:

| Profundidade        | O que faz                                                                                                                                                                   | Custo                                  | Precisa de banco? |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | ----------------- |
| raso (padrão)       | baixa só o manifest; revalida schema, chave canônica e os SHA-256 do catálogo/fingerprint; confere idade; `HeadObject` do ciphertext (bytes + `backup-id` + sha do cifrado) | 1 LIST opcional + 1 GET de KB + 2 HEAD | não               |
| profundo (`--deep`) | tudo acima + baixa o ciphertext, confere o sha256 do cifrado, decifra com a identidade age local, confere o sha256 do **claro** e roda `pg_restore --list`                  | download de um dump                    | não               |

```powershell
pnpm backup:check --latest daily
pnpm backup:check --manifest mawall-production/daily/AAAA/MM/<id>.manifest.json --deep `
  --report C:\evidencias\mawall-verify-<backupId>.json
```

Ou direto pelo CLI (é o que roda dentro do container da imagem):

```powershell
node services/db-backup/src/cli.mjs verify --latest daily
```

Variáveis exigidas: apenas `BACKUP_ENVIRONMENT` e as quatro `R2_*`
(`R2_ENDPOINT`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`);
`BACKUP_PREFIX` e `R2_REGION` continuam opcionais e com as mesmas regras do
backup. Não pede `DATABASE_URL`, não pede `RESTORE_DATABASE_URL` e **não pede o
webhook de alerta**: `verify` nunca alerta em modo nenhum — quem alerta é o
watchdog. `BACKUP_AGE_IDENTITY_FILE` (absoluto, arquivo 0600) só é exigido com
`--deep`, e a ausência dele reprova com `AGE_IDENTITY_REQUIRED` **antes** de
gastar qualquer byte de rede. A presença de `DATABASE_URL` na sessão é tolerada
e ignorada, porque o env-file exportado do serviço a traz e nenhuma conexão de
banco é aberta; o `restore` continua recusando, lá o risco é real.

O relatório sai com `status: VERIFIED`, `depth` (`manifest` ou `plaintext`),
`checks` e — deliberadamente — `notProven`, a lista do que **não** foi provado:

```json
{
  "status": "VERIFIED",
  "depth": "manifest",
  "ageHours": 1.02,
  "maxAgeHours": 30,
  "notProven": [
    "CIPHERTEXT_BYTES",
    "AGE_DECRYPTION",
    "ARCHIVE_STRUCTURE",
    "PG_RESTORE_INTO_DATABASE",
    "RESTORED_DATA_RECONCILIATION"
  ]
}
```

Nenhuma profundidade substitui o ensaio: reconciliar migration, sentinelas e
fingerprint financeira **contra dados restaurados** continua exigindo o comando
`restore`. Um `VERIFIED` de `verify` não é um `VERIFIED` de restore, e é por
isso que os dois relatórios têm campos diferentes.

Detalhes que decidem em campo:

- **Frescor por classe.** O limite é o do daily (`BACKUP_MAX_AGE_HOURS`, teto
  30h) para daily, 8 dias para weekly e 32 dias para monthly. Aplicar 30h a uma
  cópia mensal reprovaria todo mensal saudável, e comando que reprova o caso
  normal ensina o operador a ignorá-lo. Para conferir um objeto antigo de
  propósito, declare `--max-age-hours <n>`; o valor usado sai no relatório.
- **Permissão do token.** `--latest` faz `ListObjectsV2` e portanto precisa de
  List no bucket (o token do watchdog tem). Com um token só de leitura de
  objeto, use `--manifest <chave completa>`.
- **Typo reprova.** Argumento desconhecido (`--dep` no lugar de `--deep`) sai
  como `VERIFY_ARGUMENT_UNKNOWN` **antes** de a configuração ser lida: uma
  conferência rasa nunca é registrada como profunda por causa de uma letra.
- **Relatório não sobrescreve.** `--report` usa criação exclusiva e modo 0600,
  igual ao do restore.

## Ensaio não acorda o time

O drill roda com `BACKUP_ENVIRONMENT=production` — o prefixo dos objetos precisa
bater com o backup que está sendo ensaiado. Por isso o ambiente **nunca** poderia
distinguir ensaio de produção, e em 15/08/2026 uma falha de ensaio foi **enviada**
ao canal de incidente como `severity: critical, environment: production`.

> Correção de 15/08/2026: aquele alerta foi _enviado_, mas **não chegou** ao
> Discord. O corpo era o payload estruturado cru, sem o campo `content` que a
> API do Discord exige, então a resposta foi `400 50006 Cannot send an empty
message` e nada apareceu no canal. Ou seja: a marcação de ensaio abaixo
> continua necessária, mas nenhum alerta deste serviço jamais foi entregue no
> Discord até o formato ser corrigido. Ver "Entrega do alerta" mais abaixo.

A distinção passou a ser declarada na origem, em `BACKUP_EXECUTION_MODE`:

| Situação                                   | Canal de incidente | Payload                                                                                                                                       |
| ------------------------------------------ | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| variável ausente (padrão)                  | **alerta**         | `severity: critical`, `mode: live`, `environment: production`                                                                                 |
| `live` explícito                           | **alerta**         | idem                                                                                                                                          |
| `drill` sem canal próprio                  | intocado           | nenhum alerta; a falha fica no exit code, no log e no relatório                                                                               |
| `drill` com `BACKUP_DRILL_ALERT_WEBHOOK_*` | intocado           | vai ao canal de ensaio: `severity: info`, `mode: drill`, `drill: true`, `environment: drill`, `rehearsalOf: production`, `notice: ENSAIO ...` |

A regra é fail-closed nas duas direções, em três camadas:

1. **ausente vira `live`.** Nenhum esquecimento silencia produção;
2. **valor desconhecido reprova a configuração** (`EXECUTION_MODE_INVALID`)
   antes de qualquer operação — e, portanto, antes de qualquer alerta. Um typo
   como `drll` não vira silêncio nem página falsa: vira erro imediato;
3. **`drill` só existe no `restore` (e no `verify`, que nunca alerta).** O cron
   `mawall-backup` e o watchdog recusam a variável com `DRILL_MODE_FORBIDDEN`, e
   o próprio motor só troca de canal quando a operação é `restore`. Não há como
   calar o alerta de produção por esta porta, nem por variável nem por bug.

O canal de ensaio é opcional e, se configurado, precisa do par
URL + token, HTTPS, e **um endpoint diferente** do canal de incidente
(`DRILL_ALERT_URL_MUST_DIFFER`). Um restore de desastre real não declara `drill`:
ele é `live` por padrão e continua paginando.

Toda linha de log carrega `mode` (`live`/`drill`) desde o primeiro evento, e o
evento de falha carrega `alertChannel` (`incident`/`drill`/`none`) — a evidência
mostra para onde o alerta foi, ou que não houve alerta.

## Restore drill sem entregar a chave ao Railway

O restore é executado de uma estação confiável de Luiz. A chave privada fica em
arquivo 0600 local; não vira variável Railway.

Há dois caminhos, e o **primeiro é o padrão**: ensaiar em container local não
custa ambiente novo no Railway, não abre túnel para nada e usa exatamente os
binários da imagem que roda em produção.

### Caminho padrão: ensaio local em container

Por que de dentro da imagem e não da estação Windows: o motor chama `pg_restore`,
`psql`, `age` e AWS CLI **do PATH**. A estação do dono não tem nenhum dos quatro,
e instalá-los criaria uma combinação de versões diferente da que roda em
produção. Rodar de dentro da imagem elimina as duas coisas de uma vez.

Pré-requisitos: Docker vivo, `railway` CLI logado e a chave privada age em disco
local.

```powershell
# 0) imagem do serviço (cliente PostgreSQL 18, age, AWS CLI, Node 22.23.3)
docker build -t mawall-db-backup:drill -f deploy/railway/db-backup/Dockerfile .

# 1) env-file a partir do serviço REAL (exige `railway link` no projeto).
#    `--kv` imprime VALORES BRUTOS, um KEY=VALUE por linha, sem aspas — que é
#    exatamente o formato do --env-file do Docker. O arquivo é segredo: vive no
#    TEMP e é apagado na limpeza.
$envFile = Join-Path $env:TEMP 'mawall-drill.env'
# Em CLI novo o mesmo resultado sai de `railway variables list --service ... --kv`.
$vars = railway variables --service mawall-backup --kv
# DATABASE_URL precisa sair: a presença da URL de origem faz o restore falhar
# de propósito (RESTORE_SOURCE_DATABASE_FORBIDDEN).
$vars = $vars -notmatch '^DATABASE_URL='
$vars += 'BACKUP_EXECUTION_MODE=drill'
$vars += 'RESTORE_TIMEOUT_SECONDS=3600'
$vars += 'RESTORE_DATABASE_URL=postgresql://drill:drill@127.0.0.1:5432/mawall_restore_drill'
$vars += 'RESTORE_CONFIRM_DATABASE=mawall_restore_drill'
$vars += 'BACKUP_AGE_IDENTITY_FILE=/keys/identity.age'
Set-Content -Path $envFile -Value $vars -Encoding ascii

# 2) PostgreSQL descartável na MESMA major do servidor de produção (18).
#    Sem porta publicada: quem precisa alcançá-lo entra na rede dele.
docker run -d --rm --name mawall_drill_pg `
  -e POSTGRES_USER=drill -e POSTGRES_PASSWORD=drill `
  -e POSTGRES_DB=mawall_restore_drill `
  postgres:18-alpine

# 3) volumes e a chave age instalada 0600 por um container EFÊMERO root.
#    O motor exige identidade 0600, dona do UID que a lê (10001) e diretório
#    não gravável por grupo/outros — condições que um bind-mount do Windows
#    não satisfaz. Por isso a chave é COPIADA para um volume, não montada.
docker volume create mawall_drill_key
docker volume create mawall_drill_work
docker run --rm --user 0:0 --entrypoint /bin/sh `
  -v mawall_drill_key:/keys -v mawall_drill_work:/work `
  -v "C:\chaves:/src:ro" mawall-db-backup:drill `
  -c 'install -o 10001 -g 10001 -m 0600 /src/mawall-backup-production.agekey /keys/identity.age && chmod 0755 /keys && install -d -o 10001 -g 10001 -m 0700 /work/evidencias /work/scratch'

# 4) conferência barata primeiro (segundos, sem tocar no Postgres)
docker run --rm --env-file $envFile `
  -v mawall_drill_key:/keys:ro -v mawall_drill_work:/work -e TMPDIR=/work/scratch `
  mawall-db-backup:drill verify --latest daily --deep

# 5) o ensaio de verdade. --network container:<pg> coloca o CLI na MESMA pilha
#    de rede do Postgres, então 127.0.0.1:5432 é o banco descartável — e a
#    guarda de alvo (loopback + nome com marcador `drill`) aceita.
docker run --rm `
  --network container:mawall_drill_pg `
  --env-file $envFile `
  -v mawall_drill_key:/keys:ro `
  -v mawall_drill_work:/work `
  -e TMPDIR=/work/scratch `
  mawall-db-backup:drill `
  restore --manifest mawall-production/daily/AAAA/MM/<id>.manifest.json `
          --report /work/evidencias/mawall-restore-<backupId>.json

# 6) trazer a evidência para fora do volume SEM reserializar nem trocar LF/UTF-8.
#    `docker cp` copia os bytes; `cat | Set-Content` não serve como evidência
#    exata porque o PowerShell pode trocar encoding e quebras de linha.
New-Item -ItemType Directory -Force C:\evidencias | Out-Null
$copyContainer = docker create -v mawall_drill_work:/work:ro mawall-db-backup:drill
try {
  docker cp `
    "${copyContainer}:/work/evidencias/mawall-restore-<backupId>.json" `
    "C:\evidencias\mawall-restore-<backupId>.json"
} finally {
  docker rm $copyContainer
}

# 7) LIMPEZA — nada disto é opcional: o env-file tem credencial de produção e o
#    volume da chave tem a identidade privada.
docker stop mawall_drill_pg
docker volume rm mawall_drill_key mawall_drill_work
Remove-Item $envFile -Force
```

Armadilhas que este roteiro já contorna, e o motivo de cada uma:

- **`DATABASE_URL` no env-file.** O serviço de backup tem a URL de produção; o
  restore recusa a sessão inteira se ela existir. O filtro do passo 1 é o que
  torna o env-file exportado reaproveitável.
- **Chave age bind-montada do Windows.** Chega com dono e permissão que o
  preflight recusa (`AGE_IDENTITY_PERMISSIONS_INSECURE` /
  `AGE_IDENTITY_OWNER_MISMATCH`). Instalar num volume, 0600 e dono 10001, é o
  que faz o container não-root conseguir lê-la.
- **Diretório de relatório.** A raiz de um volume nasce `root:root`; o processo
  roda como 10001 e não conseguiria criar o arquivo. Daí o `install -d` do
  passo 3 — e o `--report` usa criação exclusiva, então repetir o ensaio com o
  mesmo nome falha em vez de sobrescrever a evidência anterior.
- **Espaço em disco.** O ensaio mantém ciphertext **e** dump claro ao mesmo
  tempo. `TMPDIR=/work/scratch` põe os dois num volume; se o disco do Docker
  não couber, o preflight recusa com `RESTORE_SCRATCH_SPACE_INSUFFICIENT` antes
  do primeiro byte baixado.
- **Alerta.** `BACKUP_EXECUTION_MODE=drill` no passo 1 impede que uma falha de
  ensaio abra incidente de produção (ver "Ensaio não acorda o time").
- **Versão do PostgreSQL.** `postgres:18-alpine` é deliberado: o cliente da
  imagem é 18 e o servidor de produção é 18.x. Restaurar contra o container de
  desenvolvimento (`restaurant_os_postgres`, PostgreSQL 16) mistura versões e
  não ensaia a combinação real.

### Alternativa: ambiente `restore-drill` no Railway com túnel

Vale quando o ensaio precisa acontecer em infraestrutura Railway (por exemplo,
para medir RTO com o mesmo perfil de rede). Para alcançar um PostgreSQL vazio e
privado no ambiente `restore-drill`, abra um túnel autenticado do Railway para
esse banco e aponte `RESTORE_DATABASE_URL` ao endpoint local do túnel — e
lembre-se de que o túnel entrega `127.0.0.1`, então a guarda de host sozinha não
prova descarte (por isso o nome do banco também precisa do marcador).

Antes:

1. criar ambiente `restore-drill` e PostgreSQL novo, vazio e privado;
2. desligar webhooks, Pix, iFood, email, mensagens, IA e writes de integração;
3. criar token R2 temporário Object Read somente para `mawall-backups`;
4. iniciar o túnel sem expor domínio do banco;
5. definir na sessão local `R2_*`, `BACKUP_ENVIRONMENT=production`,
   `BACKUP_PREFIX=production`, alerta, `RESTORE_TIMEOUT_SECONDS=3600`,
   `RESTORE_DATABASE_URL`, `RESTORE_CONFIRM_DATABASE=<nome-exato>` e
   `BACKUP_AGE_IDENTITY_FILE` absoluto apontando ao arquivo local 0600;
6. **declarar `BACKUP_EXECUTION_MODE=drill`** — sem isso o ensaio abre incidente
   de produção no canal real (ver "Ensaio não acorda o time");
7. remover `DATABASE_URL` da origem; sua mera presença faz o CLI falhar;
8. confirmar que o alvo não se chama `postgres`, `template0` ou `template1`.

O alvo precisa ser **reconhecidamente descartável**, e confirmar o nome não basta:
o PostgreSQL de produção chama-se literalmente `railway`, então
`RESTORE_CONFIRM_DATABASE=railway` sobre a URL de produção passava na guarda
antiga. O CLI agora exige as duas camadas ao mesmo tempo:

- **Host** — loopback (`127.0.0.0/8`, `::1`, `localhost`) ou hostname exato
  listado em `RESTORE_ALLOWED_HOSTS`; caso contrário
  `RESTORE_TARGET_HOST_FORBIDDEN`.
- **Nome** — marcador de descarte: token `drill` delimitado
  (`mawall_restore_drill`, `restore-drill`) ou o prefixo `mawall_bkp_test_`;
  caso contrário `RESTORE_TARGET_NOT_DISPOSABLE`.

Nome vivo ou administrativo (`railway`, `postgres`, `production`, `restaurant_os`,
`template0/1`, ...) sai como `RESTORE_TARGET_IS_PRODUCTION`. As duas camadas são
necessárias porque cada uma cobre o buraco da outra: `railway connect` entrega um
túnel em `127.0.0.1` apontando para **produção**, então loopback sozinho não prova
descarte; e o marcador sozinho seria refém de um nome. `RESTORE_ALLOWED_HOSTS`
afrouxa **apenas** a camada de host, aceita somente hostnames exatos (sem
curinga, no máximo 8) e nunca alcança a camada de nome — nenhuma variável isolada
abre o caminho até produção.

Reserve espaço em disco antes de começar: o drill mantém ciphertext e dump claro
ao mesmo tempo no diretório temporário. O CLI compara `plaintextBytes +
encryptedBytes` do manifest com o espaço livre real **antes do primeiro byte
baixado** e recusa com `RESTORE_SCRATCH_SPACE_INSUFFICIENT` (a folga exigida é 20%
ou 256 MiB, o que for maior). Se o sistema de arquivos não souber informar espaço
livre, a recusa é `RESTORE_SCRATCH_SPACE_UNMEASURABLE`: o ensaio não começa às
cegas.

Executar sem sobrescrever relatório anterior:

```powershell
node services/db-backup/src/cli.mjs restore `
  --manifest mawall-production/daily/YYYY/MM/<id>.manifest.json `
  --report C:\evidencias\mawall-restore-<backupId>.json
```

O engine recusa alvo não descartável antes de tocar o banco, faz download do
manifest, confere o espaço livre do scratch contra `plaintextBytes +
encryptedBytes` do manifest e só então segue para HEAD e download do ciphertext.
Depois vêm checksum ciphertext,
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
0600 de schema 2 com `status=VERIFIED`, `backupStartedAt` e
`backupFinishedAt` copiados do manifest, `dataRestoreStartedAt` medido antes do
`pg_restore`, SHA-256 dos bytes exatos do manifest baixado, fingerprint SHA-256
da autoridade de armazenamento (`provider`, endpoint, bucket, região e prefixo,
sem credenciais), RPO, RTO fim a fim,
`dataRestoreSeconds`, duração total, checks, contagens e número de métricas
financeiras comparadas. Qualquer divergência termina diferente de zero. O
diretório temporário — inclusive dump claro — é removido até em falha; falha de
cleanup ganha código explícito e não pode ser mascarada.

### Vincular os bytes do relatório ao candidato

O JSON acima é uma evidência local, não uma aprovação externa. Para impedir que
uma release aceite apenas um caminho opaco ou um objeto reconstruído em memória,
o verificador de evidência relê o arquivo por um único descritor, rejeita
symlink ou junction em qualquer componente do caminho, arquivo mutado durante a
leitura, entrada acima de 256 KiB e JSON que
não seja a serialização canônica produzida pelo CLI (`UTF-8`, indentação de dois
espaços e `LF` final), e calcula o SHA-256 dos bytes que ele realmente analisou.
A leitura aloca somente o tamanho já conferido (no máximo 256 KiB), em blocos de
64 KiB; crescimento, truncamento ou troca durante a leitura reprovam.

Crie fora do relatório um binding JSON de schema 2 com exatamente estes campos:

```text
schemaVersion, reportSha256, candidateSha, environment, drillId, backupId,
migration, manifestKey, manifestSha256, storageAuthority, objectKey, backupStartedAt, backupFinishedAt,
dataRestoreStartedAt, recipientFingerprint, plaintextBytes, encryptedBytes, plaintextSha256,
encryptedSha256, financialCatalogSha256, financialFingerprintSha256
```

Salve relatório e binding como JSON canônico UTF-8 na ordem contratual: dois
espaços, uma quebra `LF` final e nenhuma chave extra. BOM, chave duplicada ou
reordenada e bytes equivalentes remontados são recusados antes da avaliação dos
valores.

Os valores, salvo `candidateSha` e `reportSha256`, são copiados do relatório.
`candidateSha` é o SHA completo do candidato que está sendo promovido;
`reportSha256` é o SHA-256 do arquivo exato, inclusive sua codificação e quebras
de linha. O binding também é entrada local declarada: ele vincula os dados e
detecta substituição, mas não transforma uma afirmação local em fato externo.

```powershell
pnpm db:restore:evidence -- `
  --report C:\evidencias\mawall-restore-<backupId>.json `
  --binding C:\evidencias\mawall-restore-<backupId>.binding.json
```

Com estrutura, timeline, RPO real <=24h, RTO real <=60min, SHA do candidato,
migration, bytes do manifest, autoridade R2, chaves, tamanhos e digests
coerentes, a saída é
`status=STRUCTURE_VALID`, `externalEvidenceAttestation=ATTESTATION_UNVERIFIED` e
`releaseDecision=NO_GO`; o processo sai com código 2. Isso é deliberado. Um
arquivo de receipt passado por `--receipt` continua **não verificado** no CLI
local e não muda esses estados.

### Entregar os mesmos bytes a REL e FIELD

O relatório e o binding acima são também duas entradas posicionais obrigatórias
dos verificadores REL/FIELD; não os copie para outro JSON, não normalize quebra
de linha e não calcule o hash sobre um objeto reserializado. REL abre cada
arquivo por um único descritor estável, calcula os hashes dos bytes que de fato
foram analisados e os cruza com `backup.restoreReportSha256` e
`backup.restoreBindingSha256`. O binding é limitado a 64 KiB e o relatório a
256 KiB; ambos recusam symlink/junction, troca ou crescimento durante leitura,
UTF-8 inválido, BOM, CRLF, chave duplicada e ordem/codificação não canônica.

No REL, a avaliação é refeita exatamente em `release.startedAt`; no FIELD, os
dois arquivos são reabertos e avaliados novamente exatamente em
`field.startedAt`. Em ambos, frescor e `ageHours` partem do
`backupFinishedAt` autenticado pelo binding, nunca do horário recente em que o
restore terminou. Identidade do candidato, migration, ambiente `production`,
backup ID, hashes de manifest/ciphertext, autoridade de storage e timeline
precisam coincidir em todas as camadas.

Os CLIs de REL/FIELD não aceitam um caminho adicional de receipt. Essa ausência
é uma fronteira deliberada: os bytes locais podem produzir
`STRUCTURE_VALID / ATTESTATION_UNVERIFIED`, mas nunca `GO`. Receipt opaco só
será admissível quando existir um verificador externo autenticado que devolva
claims exatos presos aos mesmos bytes. Veja os comandos completos em
`docs/runbooks/rel-01-field-01.md`.

A chave também precisa ser exatamente
`mawall-<environment>/<daily|weekly|monthly>/YYYY/MM/YYYYMMDDTHHMMSSZ_<SHA40>_<UUID>.dump.age`,
com ano/mês possíveis e iguais aos do timestamp UTC; o manifest usa a mesma base
e termina em `.manifest.json`. Prefixo alternativo, SHA abreviado, UUID parcial,
data impossível ou par divergente reprovam. O timestamp da chave deve ser
exatamente o `backupStartedAt` (até o segundo); RPO e frescor são derivados
diretamente de `backupFinishedAt`. A idade no momento da avaliação chegando a
25 horas reprova. A migration precisa começar com um timestamp UTC possível no
formato `YYYYMMDDHHMMSS_` e não pode ser posterior ao fim do backup.
Os tetos de RPO e RTO são aplicados aos deltas brutos dos timestamps antes de
qualquer arredondamento. `dataRestoreSeconds` precisa ser exatamente o delta
`dataRestoreStartedAt` -> `dataRestoredAt`, arredondado a centésimos pelo mesmo
contrato do produtor; um valor apenas positivo ou menor que o RTO não basta.

O módulo `services/db-backup/src/restore-evidence.mjs` oferece o limite para um
verificador externo autenticado: ele recebe os bytes exatos do receipt e um
contexto imutável com todos os bindings acima, inclusive hash do manifest,
autoridade R2, fingerprint do recipient e tamanhos claro/cifrado. Só quando essa
integração externa valida o receipt e devolve claims exatos de schema 2, com
issuer minúsculo canônico, ID e horário ISO UTC primitivos e válidos, a evidência
pode carregar `ATTESTATION_VERIFIED`. Um
booleano, um receipt opaco ou
claims vinculados a outro report/candidato são recusados. Mesmo nesse caso este
verificador isolado mantém `releaseDecision=NO_GO`: um único pacote de backup
não concede GO à release inteira.

O verificador externo precisa conhecer de forma fechada a autoridade R2
esperada e comparar o fingerprint recebido; não pode apenas ecoá-lo. O receipt
operacional também precisa estar vinculado ao JIT autorizado de
`OPS-BACKUP-001`, incluindo ação, alvo descartável, janela, observador e
reconciliação. Um issuer genérico, mesmo bem formado, não fecha o blocker de
backup.

Se a estrutura for inválida, a saída nunca replica campos do relatório: expõe
somente `sha256` e `bytes` no descritor do arquivo, além de códigos de problema.
Isso evita que sentinelas ou outros valores malformados virem conteúdo de log.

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

Usar exatamente Node 22.23.3, sem Docker, rede, banco ou segredo:

```powershell
$node = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64\node.exe'
$tests = Get-ChildItem services\db-backup\test\*.test.mjs
& $node --test $tests.FullName
```

O mesmo conjunto tem atalho registrado: `pnpm test:db-backup`. O caminho acima
existe para rodar sem depender do `pnpm`/PATH da sessão — e é o do runtime
portátil em `mawall-tools`. (Até 15/08/2026 este runbook apontava para
`~\.cache\codex-runtimes\...`, que não existe mais nesta máquina: quem copiasse
o bloco recebia "não é reconhecido como cmdlet" e concluía que a suíte estava
quebrada.)

A suíte cobre fluxo backup/restore, snapshot exportada, fingerprint financeira,
promoção weekly/monthly, truncamento, HeadObject/checksum, chave age errada,
token inválido, concorrência, cleanup incompleto, lock+folga, último válido,
alerta, idade acima de 30h, parâmetros seguros do pg_dump/restore, recusa de alvo
não descartável (host de produção com o nome confirmado), preflight de espaço em
disco antes do download, cadeia de causas com código primário, sanitização do
stderr do processo filho, roteamento de alerta por modo de execução, as duas
profundidades do `verify` (incluindo a prova de que ele não abre banco nenhum:
o adapter do teste explode se lock, snapshot, `pg_restore` ou ANALYZE forem
tocados) e os dois contratos Railway. Ela usa adapters/fakes e não certifica
ferramentas ou R2.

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
produção: lock, snapshot, `pg_dump`, `age`, Put/Head/manifest,
`CopyObject` weekly/monthly, download, decrypt, `pg_restore`, reconciliação e
falha sanitizada com token inválido. O alvo S3 é MinIO efêmero, sem volume; isso
certifica o protocolo S3 local, não a configuração viva do Cloudflare R2.

Atenção à combinação de versões: o roteiro abaixo reaproveita o container de
desenvolvimento `restaurant_os_postgres`, que é **PostgreSQL 16**
(`docker-compose.yml`), com o cliente **18** da imagem. Isso exercita o
ferramental, não a combinação de produção (servidor 18.x). Quem quiser ensaiar a
combinação real usa o roteiro de "Caminho padrão: ensaio local em container",
que sobe um `postgres:18-alpine` descartável.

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

O passo a passo do dono para os itens "três execuções automáticas", "restore
completo do schema atual", "RPO/RTO medidos" e o ensaio de rollback na Railway,
com o schema 296 de produção (09/10/2026), está em
[`blk-backup-001-fechamento.md`](blk-backup-001-fechamento.md). Lá também está
por que `pnpm backup:check` precisa rodar de dentro da imagem (a estação sem
AWS CLI falha com `STORAGE_LIST_FAILED`/`ENOENT`).

## Rollback do pacote

Desabilitar o Cron sem apagar bucket, manifests ou ciphertext. Preservar a
versão anterior do serviço e todos os objetos até a nova versão provar três
sucessos e restore. Nunca reduzir retenção, remover locks ou apagar o último
válido como parte de rollback.
