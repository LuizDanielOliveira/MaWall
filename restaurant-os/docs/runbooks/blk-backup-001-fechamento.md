# Fechar o `BLK-BACKUP-001` no schema 296 — roteiro do dono

Escrito em 09/10/2026. Produção está no schema **296** (head
`20261003120000_loja_r4_agendamento_desligado`); os últimos backups lidos por
manifesto (23–25/09) eram do schema 256. Este roteiro diz, passo a passo, o que
só o dono (acesso Railway, chave age, credencial R2) consegue executar, que
evidência guardar e o que conta como "fechado".

> **O que já está provado, e é só LOCAL.** Em 10/10/2026 o ensaio
> `scripts/drill-recovery-schema-local.mjs` rodou o motor real de
> `services/db-backup` (pg_dump com snapshot exportada, age, manifest,
> fingerprint financeira, `verify` raso e profundo, watchdog e `restore`) sobre
> um banco no schema 296 com seed demo, num PostgreSQL 16 de desenvolvimento e
> com o destino de objetos em disco. Restaurou, subiu a API atual e a anterior
> (93533cfd, schema 295) sobre o restaurado, e ensaiou o rollback da migration
> 296 por restore + forward. O backup anterior foi tirado pelo motor
> anterior (catálogo financeiro v1) e o atual pelo desta árvore (v2); os dois
> restauraram `VERIFIED` (§7). Ver
> [a evidência](../releases/evidence/recovery-schema296-local-2026-10-10.md).
> **Nada disso é R2, Railway, dado de produção ou RTO/RPO de produção.** O
> roteiro abaixo é o que transforma isso em prova de produção.

## 0. Pré-requisitos (uma vez)

| Item                     | Onde / como                                                                                                                              |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Docker Desktop vivo      | O motor chama `pg_restore`, `psql`, `age` e **AWS CLI** do PATH. Rode-o de dentro da imagem `deploy/railway/db-backup/Dockerfile`.       |
| `railway` CLI logado     | `railway link` no projeto `e479532f-934b-48c4-a03b-e4fb52b685e2`, ambiente `production`.                                                 |
| Chave privada age        | `C:\chaves\mawall-backup-production.agekey` (arquivo local; nunca variável Railway). O recipient derivado precisa bater com o manifesto. |
| Checkout do repositório  | `main` no commit que contém este roteiro; `pnpm install --frozen-lockfile`.                                                              |
| Três dias de cron no 296 | O cron do `mawall-backup` é `15 6 * * *` (UTC). Conte três execuções **depois** do deploy que levou a produção ao head 296.              |

Por que a imagem: a tentativa de 26/09 de `pnpm backup:check --latest daily`
na estação Windows falhou com `STORAGE_LIST_FAILED` e causa `ENOENT` — o
processo procurou o executável `aws`, que a estação não tem
(`services/db-backup/src/process-adapter.mjs`, função `aws`). Na imagem ele
existe na versão que roda em produção.

```powershell
cd restaurant-os
docker build -t mawall-db-backup:drill -f deploy/railway/db-backup/Dockerfile .
```

## 1. Três backups diários naturais no schema 296 (IDs e hashes)

1. **Os três commits do cron, pelos logs da Railway.** Em
   `Railway > mawall-backup > Deployments/Cron Runs`, abra as três execuções
   diárias depois do deploy do 296 e anote, de cada uma, o horário e o evento
   `backup_committed` (com `backupId` e `manifestKey`). É isto que atesta que
   foram disparos **do cron** — o manifesto não diz quem disparou.
2. **Leitura somente-leitura dos manifestos** (credencial do watchdog, zero
   escrita, zero restore), na estação Windows:

   ```powershell
   node scripts/verify-recovery-backups-readonly.mjs
   ```

   Sai `docs/releases/evidence/recovery-backups-readonly-<instante>.json`.
   Confira, para **cada um** dos três `backups[]`:

   | Campo                                                                               | Valor esperado                                  |
   | ----------------------------------------------------------------------------------- | ----------------------------------------------- |
   | `status`                                                                            | `VERIFIED_MANIFEST_AND_HEAD_ONLY`               |
   | `migrationHead`                                                                     | `20261003120000_loja_r4_agendamento_desligado`  |
   | `migrationCountDeclared`                                                            | `296`                                           |
   | `retentionClass`                                                                    | `daily`, em três dias diferentes                |
   | `backupId`, `manifestSha256`, `plaintextSha256Declared`, `ciphertextSha256Declared` | anotar — são os IDs e hashes que fecham o passo |
   | `backupId` igual ao do log do passo 1.1                                             | sim, para os três                               |

   E no topo: `status: VERIFIED_THREE_MANIFESTS_AND_HEAD_ONLY` e
   `latestBackupWithin25Hours: true`. `allThreeMatchCandidateMigrationHeadAndCount`
   compara com o HEAD do **checkout**; se a `main` já tiver migration nova,
   ele sai `false` e o que vale é a tabela acima (296).

## 2. `backup:check --latest daily` com credencial R2 somente leitura

Use a credencial **do watchdog** (token R2 de leitura com List), nunca a do
serviço de backup (que escreve):

```powershell
$envFile = Join-Path $env:TEMP 'mawall-check.env'
$vars = railway variables --service db-backup-watchdog --kv
# Só o que o verify usa: ambiente, prefixo e as quatro R2_*.
$vars = $vars | Where-Object { $_ -match '^(BACKUP_ENVIRONMENT|BACKUP_PREFIX|R2_ENDPOINT|R2_BUCKET|R2_REGION|R2_ACCESS_KEY_ID|R2_SECRET_ACCESS_KEY)=' }
Set-Content -Path $envFile -Value $vars -Encoding ascii

docker volume create mawall_check_work
docker run --rm --user 0:0 --entrypoint /bin/sh -v mawall_check_work:/work mawall-db-backup:drill `
  -c 'install -d -o 10001 -g 10001 -m 0700 /work/evidencias'
docker run --rm --env-file $envFile -v mawall_check_work:/work mawall-db-backup:drill `
  verify --latest daily --report /work/evidencias/backup-check-latest-daily.json
```

Esperado no relatório: `status: VERIFIED`, `depth: manifest`,
`retentionClass: daily`, `migration` = head 296, `ageHours` ≤ 30 e o mesmo
`backupId` do backup mais novo do passo 1. Traga os bytes com `docker cp`
(como no passo 6 do roteiro de `backup-r2.md`) e apague o env-file e o volume.
Opcional e recomendado: `verify --manifest <chave> --deep` com a chave age
instalada no volume (passo 3 de `backup-r2.md`), que prova decifragem e
`pg_restore --list` sem banco.

## 3. Restore de um dos três, no schema 296

Siga **exatamente** o "Caminho padrão: ensaio local em container" de
[`backup-r2.md`](backup-r2.md) (passos 0–7), com o `--manifest` de um dos três
backups do passo 1 (o mais recente é o melhor: RPO menor). Antes de começar,
anote a hora — ela é o início do RTO do ensaio.

Esperado no relatório `mawall-restore-<backupId>.json`:

| Campo                                          | Valor esperado                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `status`                                       | `VERIFIED`                                                                                  |
| `environment`                                  | `production`                                                                                |
| `migration`                                    | `20261003120000_loja_r4_agendamento_desligado`                                              |
| `migrationsMatch`, `sentinelsMatch`            | `true`                                                                                      |
| `financialFingerprintMatch`                    | `true`                                                                                      |
| `financialMetricsCompared`                     | um número > 0 — **não** compare com 439/444: depende dos dados do dia (recortes por status) |
| `rpoHours`, `dataRestoreSeconds`, `rtoSeconds` | anotar                                                                                      |

Guarde os bytes do relatório (sem editar) em
`docs/releases/evidence/restore-schema296-production-<AAAA-MM-DD>.json` e o do
passo 2 em `docs/releases/evidence/backup-verify-production-<AAAA-MM-DD>.json`.
`pnpm db:drill:audit` lê `docs/releases/` **e** `docs/releases/evidence/`
(`PRODUCTION_EVIDENCE_DIRECTORIES` em `scripts/check-recovery-readiness.mjs`;
o teste `scripts/tests/recovery-readiness-evidence-location.test.mjs` reprova
se este roteiro mandar gravar fora delas). Ele só conta relatório com
`environment: "production"` e com até 30 dias — não precisa de cópia.

Depois:

```powershell
pnpm db:drill:audit
```

Esperado: "migrations exercitadas: 296 de 296" e RPO/RTO de produção MEDIDOS.

**Opcional (prova mais forte, API sobre o restaurado):**
`scripts/drill-recovery-fleet-local.mjs` não tem mais o schema 256 escrito:
ele exige que o manifesto lido no passo 1 e o artefato compilado por
`node scripts/build-recovery-artifact.mjs <sha-da-producao>` estejam no MESMO
schema (296) e grava `recovery-schema296-<instante>-*.json`. Ele continua
preso aos caminhos da estação do dono (PostgreSQL 18, `age`, chave e Redis
locais), como na execução de 23/09.

## 4. Ensaio de rollback na Railway e RTO

**Escolha do alvo.** O alvo é o deployment anterior **bem-sucedido** da API
(`intelligent-charm`) e dos workers. Prefira um alvo no **mesmo head 296**:

```powershell
node scripts/rollback-drill.mjs deploy plan --current=<sha em produção> --target=<sha alvo>
```

Precisa sair `ROLLBACK DE ARTEFATO LIBERADO`. Se o único anterior disponível
for do schema 295 (ex.: `93533cfd`), o plano sai `PROIBIDO` por regra (há uma
migration na janela). A migration 296 só troca o padrão e os valores de
`BranchSettings.publicScheduleEnabled` — o ensaio local de 10/10 subiu o código
`93533cfd` sobre o banco 296 e as seis leituras passaram —, mas isso é
evidência local de leitura; a decisão de voltar por cima de uma migration é do
dono e não está coberta por este roteiro.

**Janela de 30 minutos, baixo movimento.** Em dois terminais, ANTES de clicar:

```powershell
# Terminal 1 — web e loja (/version.json); grava artifacts/rollback/deploy-rollback-rto-*.json
node scripts/rollback-drill.mjs deploy verify --sha=<sha alvo> --timeout=900000

# Terminal 2 — a API (/api/health/version exige METRICS_TOKEN; o valor não é impresso)
$api = 'https://<origem-da-api>'
$headers = @{ Authorization = "Bearer $env:METRICS_TOKEN" }
$alvo = '<sha alvo>'
$inicio = Get-Date
do {
  try { $v = Invoke-RestMethod -Uri "$api/api/health/version" -Headers $headers -TimeoutSec 8 } catch { $v = $null }
  Start-Sleep -Seconds 5
} until ($v -and $v.commit -like "$alvo*")
$fim = Get-Date
[pscustomobject]@{ target = $alvo; inicio = $inicio.ToUniversalTime().ToString('o'); fim = $fim.ToUniversalTime().ToString('o'); rtoSeconds = [math]::Round(($fim - $inicio).TotalSeconds, 1); migrationHead = $v.migrationHead } |
  ConvertTo-Json | Set-Content -Encoding utf8 "docs/releases/evidence/api-rollback-rto-production-$((Get-Date).ToString('yyyy-MM-dd')).json"
```

Então **Redeploy** do deployment-alvo em: `intelligent-charm` (API), os quatro
workers, `kafka-consumer`, web e loja — rollback parcial deixa duas versões do
mesmo contrato no ar. Quando os dois terminais terminarem:

```powershell
pnpm release:smoke --env production --base-url https://<web> --api-url https://<api> --expected-sha <sha alvo>
```

Depois **volte** (Redeploy do deployment atual) repetindo os dois terminais com
`--sha=<sha atual>` e o smoke com `--expected-sha <sha atual>`. As duas
medidas (ida e volta) são o RTO de rollback de deploy.

## 5. RTO e RPO — o que cada número significa

| Número                                 | De onde sai                                                                  | O que NÃO é                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| RPO do backup                          | `rpoHours` do restore (passo 3); política: cron diário → até ~24 h + duração | perda real num incidente às 06:14 (quase 24 h)                           |
| RTO do restore (motor)                 | `rtoSeconds` do restore (passo 3)                                            | tempo de criar Postgres novo na Railway e trocar a `DATABASE_URL` da API |
| RTO de rollback de deploy              | passo 4, ida e volta                                                         | rollback de migration (a Railway não volta migration)                    |
| RTO de recuperação integral do serviço | não medido por este roteiro                                                  | — continua DESCONHECIDO até um ensaio de failover com Postgres novo      |

Registre os números com data e caminho da evidência na §1 de
[`recuperacao-rpo-rto.md`](../recuperacao-rpo-rto.md).

## 6. O que significa "fechado"

O `BLK-BACKUP-001` fecha quando **todos** os itens abaixo existem, versionados
e com data:

- [ ] Três backups diários **do cron**, em três dias diferentes, no head 296:
      `backupId`, `manifestSha256` e hashes declarados (passo 1.2) **e** o log
      `backup_committed` de cada um (passo 1.1).
- [ ] `backup:check --latest daily` `VERIFIED` com credencial somente leitura
      (passo 2), relatório versionado.
- [ ] Restore `VERIFIED` de um dos três no schema 296 (passo 3), relatório
      versionado em `docs/releases/evidence/`; `pnpm db:drill:audit` sem o
      problema "migrations nunca exercitadas".
- [ ] Ensaio de rollback na Railway com RTO de ida e volta e smoke `VERIFIED`
      nas duas pontas (passo 4).
- [ ] RPO/RTO escritos na §1 de `recuperacao-rpo-rto.md` e a reconciliação
      assinada pelo dono (quem rodou, quando, com qual chave e credencial).

O que isto **não** fecha: `OPS-BACKUP-001`, `REL-ROLLBACK-001`,
`PILOT-JOURNEY-001` e `CERT-RELIABILITY-001` seguem os critérios próprios; e o
RTO de recuperação integral (Postgres novo + troca de URL) continua
DESCONHECIDO.

## 7. Catálogo financeiro v2 — o que muda e a ordem de deploy

Até o commit deste roteiro, a fingerprint do motor de produção descobria
dinheiro só pelo NOME da coluna (`*Cents` e `payPercentBps`) — catálogo **v1**.
Os pontos do clube, a nota pública materializada da loja, o custo em pontos das
recompensas, as regras de acúmulo e as taxas em bps gravadas no pedido de
canal, no modificador e no cupom ficavam de fora: um restore que devolvesse os
pontos zerados passava. O catálogo **v2**
(`services/db-backup/src/financial-fingerprint.mjs`,
`FINANCIAL_EQUIVALENT_COLUMNS`) acrescenta essa lista fechada, espelho de
`MONEY_EQUIVALENT_COLUMNS` do contrato local
(`scripts/tests/financial-catalog-equivalents.test.mjs` reprova se divergirem).
No schema 296: v1 = 46 tabelas, v2 = 50; no ensaio local de 10/10, um ponto a
mais numa conta do clube passou pela fingerprint v1 e foi acusado pela v2.

A versão é **do manifesto**: o backup novo grava `financialCatalogVersion: 2`;
manifesto sem o campo é v1, e o `restore`/`verify` recalcula o catálogo do
banco restaurado na versão do manifesto. Os backups v1 que já estão no R2
continuam verificando — o ensaio local restaurou um backup tirado pelo motor
anterior (v1) e um pelo motor atual (v2), os dois `VERIFIED`.

**Ordem de deploy — leitores antes de escritores.** Há TRÊS leitores do
manifesto, e a versão antiga de cada um recusa o campo novo e as colunas v2:

| Leitor                                                             | Como publica                                                                                                                                     | O que a versão antiga faz com um manifesto v2                     |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `db-backup-watchdog` (Railway, horário)                            | sozinho, quando `services/db-backup/src/**` muda — o MESMO push que reconstrói o `mawall-backup`                                                 | `MANIFEST_INVALID`                                                |
| Watchdog EXTERNO (Cloudflare Worker, `services/external-watchdog`) | **manual**, `wrangler deploy --tag <sha> --var R2_S3_ENDPOINT:… --var R2_S3_BUCKET:…` ([`observability-watchdog.md`](observability-watchdog.md)) | `BACKUP_CORRUPT` **imediato** — alarme falso de backup corrompido |
| Estação que roda `verify`/`restore`                                | a imagem do passo 0, construída deste checkout                                                                                                   | `MANIFEST_INVALID`                                                |

O `mawall-backup` só ESCREVE no cron (`15 6 * * *`, UTC). Então:

1. **Antes** de este código chegar à Railway — ou, no limite, antes do próximo
   cron das 06:15 UTC depois disso — publique o Worker externo a partir deste
   checkout. Ele aceita v1 e v2, então pode ir antes. Se a frota ainda não
   estiver no SHA novo, use `--tag <sha que a frota serve hoje>` (o tag é o
   SHA ESPERADO da frota, não o do código do Worker) e faça o re-tag de sempre
   depois do release. Lembre a armadilha da §"Duas armadilhas" daquele
   roteiro: segredos primeiro, deploy taggeado por último, com os `--var`.
2. O push que muda `services/db-backup/src/**` reconstrói `db-backup-watchdog`
   e `mawall-backup` juntos; o watchdog interno já sobe aceitando v2.
3. Do próximo cron em diante os manifestos saem v2. Confira no tick seguinte
   que o `backup-r2` do Worker externo segue verde.

Para o passo 1 deste roteiro, tanto faz se os três backups são v1 ou v2: os
dois verificam. Um backup v2 é a prova mais forte (cobre os pontos).
