# Ensaio LOCAL de recuperação no schema 296 — 09/10/2026

**VERIFIED, e LOCAL.** Estação de desenvolvimento, PostgreSQL 16.14 de
desenvolvimento em `127.0.0.1:5432` (bancos `rec_drill_*`, apagados no fim),
seed demo + linhas sintéticas, destino de objetos em **disco**. Nenhum acesso a
R2, Railway, Mercado Pago ou banco de produção. Os tempos abaixo **não** são
RTO/RPO de produção nem da Railway.

Comando (a partir de `restaurant-os/`, worktree em `17796c58`):

```bash
TMPDIR=<scratch> flock /opt/heavy.lock node scripts/drill-recovery-schema-local.mjs \
  --postgres-bin /usr/lib/postgresql/16/bin \
  --current-sha 17796c58151e8250780da48e8c3142d2e3b7825a \
  --previous-sha 93533cfd735c9ca621f06b33fffb3361d52bb8f8 \
  --evidence-dir docs/releases/evidence \
  --database-admin-url postgresql://postgres@127.0.0.1:5432/postgres \
  --database-prefix rec
```

`93533cfd` é o último commit no schema 295; `215a0044` (#413) acrescentou a
migration 296 `20261003120000_loja_r4_agendamento_desligado`. Os dois
artefatos foram exportados por `git archive` e compilados com `tsc`, com o
mesmo `pnpm-lock.yaml` (`lockfilesEqual: true`) e as dependências instaladas da
worktree.

## O que rodou, com o motor real de `services/db-backup`

| Passo                                                                     | Resultado                                                                                                  | Tempo local                        |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Origem no schema 295 + seed demo + fixture                                | 2 tenants, 2 filiais, 10 produtos, 4 movimentos de caixa, 6 usuários                                       | 8,25 + 3,71 s                      |
| Backup B295 (`executeBackup`: snapshot exportada, pg_dump, age, manifest) | `378aad38`, COMMITTED, 295 migrations, 1.730 entradas, 46 tabelas no catálogo financeiro                   | 1,54 s                             |
| `prisma migrate deploy` do 296 na origem (o deploy)                       | 296 no ledger; `publicScheduleEnabled` ligado em 1 filial → 0                                              | 1,28 s                             |
| Backup B296                                                               | `c20e6842`, COMMITTED, head 296                                                                            | 1,59 s                             |
| Watchdog                                                                  | `HEALTHY`, último = `c20e6842`                                                                             | —                                  |
| `verify --latest daily` (raso) e `verify --deep` de B296                  | `VERIFIED` (`manifest`) e `VERIFIED` (`plaintext`: sha do cifrado, age, sha do claro, `pg_restore --list`) | 0,01 / 0,04 s                      |
| Restore de B296 em banco novo (`executeRestore`, modo drill)              | `VERIFIED`: migrations, sentinelas e 230 métricas financeiras iguais ao manifesto                          | RTO do motor 2,25 s (dados 1,50 s) |
| `migrate deploy` do 296 sobre o restaurado                                | nenhuma migration pendente, checksums intactos                                                             | 1,24 s                             |
| API **atual** (`17796c58`) sobre o restaurado                             | 6 leituras: 200, 503 (jobs desligados de propósito), 200 cardápio, 304, 404, 401; banco só-leitura         | 3,30 s                             |
| **Rollback de código**: API **anterior** (`93533cfd`) sobre o banco 296   | as mesmas 6 leituras, `VERIFIED`                                                                           | 2,52 s                             |
| **Rollback de migration por restore**: B295 em banco novo                 | `VERIFIED` (230 métricas)                                                                                  | RTO do motor 2,18 s                |
| API anterior sobre o restaurado 295                                       | `VERIFIED`                                                                                                 | 2,58 s                             |
| **Forward**: `migrate deploy` do 296 sobre o restaurado 295               | aplicou só a 296; dinheiro (230 métricas) e sentinelas sem migration iguais ao manifesto de B295           | 1,33 s                             |
| API atual sobre o restaurado + forward                                    | `VERIFIED`                                                                                                 | 2,52 s                             |
| Limpeza                                                                   | 7 bancos e 1 papel `rec_ro_*` apagados; diretório privado removido                                         | —                                  |

Duração do ensaio inteiro: 132,29 s (inclui 47,57 + 44,87 s de compilação).
Nenhum alerta emitido; operações no destino em disco: 4 PUT, 12 HEAD, 8 LIST,
13 GET.

O smoke da API sobe com `NODE_ENV=test`, e o guarda do `PrismaService` só
aceita banco `mawall_test_*`; no servidor compartilhado (prefixo `rec_`) o
smoke roda numa cópia `CREATE DATABASE … TEMPLATE` do banco restaurado,
`mawall_test_rec_drill_*`, apagada logo depois (campo `databaseCopy` de cada
`-api-read-*.json`).

## O que isto mostra sobre o schema 296

- O ferramental de backup/restore não tem schema escrito: catálogo financeiro,
  sentinelas e verificação vêm do banco. O número de métricas (230 aqui; 433,
  439, 444 nos backups de produção de setembro) depende dos DADOS, não é
  constante a conferir.
- A migration 296 só troca o padrão e os valores de
  `BranchSettings.publicScheduleEnabled`: o código anterior lê o banco 296, e o
  forward depois de um restore não toca dinheiro nem contagens.
- Para `rollback-drill.mjs` a 296 é `IRREVERSIVEL` (padrão anterior não escrito
  no arquivo + `UPDATE`): a volta é restore do backup anterior — o que este
  ensaio fez — ou rollback só de artefato.
- O catálogo financeiro de produção tem 46 tabelas; o contrato local tem 48.
  `StoreCustomerAccount.pointsBalance`, `LoyaltyLedgerEntry.deltaPoints` e
  `BranchSettings.publicRatingSum/Count` não entram na verificação do restore de
  produção (descoberta só por `*Cents`/`payPercentBps`).

## O que NÃO foi provado

R2 (protocolo S3, credencial, object lock, retenção), dado ou backup de
produção, paridade com o PostgreSQL 18 de produção, imagem/roteamento/volume ou
rollback na Railway, RTO/RPO de produção, workers/Redis/Kafka, caminhos de
escrita (pagamento, estorno, notificação), custódia da chave age de produção e
artefato anterior compilado com dependências próprias (os dois usaram o mesmo
lockfile). O roteiro para o que só o dono faz está em
[`runbooks/blk-backup-001-fechamento.md`](../../runbooks/blk-backup-001-fechamento.md).

## Arquivos

| Arquivo                                                                                          | SHA-256                                                            |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `recovery-schema296-local-2026-10-09T23-13-08-301Z-summary.json`                                 | `61519b6d79b5c203dcce662a90878333b10e02e2caae4d2fd36234772d24fd69` |
| `recovery-schema296-local-2026-10-09T23-13-08-301Z-restore.json`                                 | `2152e0250104d726c35f9ca45763379362a5f1b7abe47a4deacddf1638153dd9` |
| `recovery-schema296-local-2026-10-09T23-13-08-301Z-restore-previous.json`                        | `fb705be717df811e3105f94242b6fe13d8986503c7b8b6e749cbbebdc4714a3e` |
| `recovery-schema296-local-2026-10-09T23-13-08-301Z-verify-deep.json`                             | `a726c1b02509bfe30190ec81e27d780df9f3ea40125b68921c386b6f862526d1` |
| `recovery-schema296-local-2026-10-09T23-13-08-301Z-api-read-current-restore-current-code.json`   | `93389649a0145e2333e192a7e57adbdb63057632cf6e0fccf604d4b666ea2edc` |
| `recovery-schema296-local-2026-10-09T23-13-08-301Z-api-read-current-restore-previous-code.json`  | `e6a869f12f240a3af4569ce77f876ac1fdc0a09a584e32569e49cd8f06868b26` |
| `recovery-schema296-local-2026-10-09T23-13-08-301Z-api-read-previous-restore-previous-code.json` | `1ed34fe819e59d7e0122afa64efc488cdbed62e6af96e48329537f2add2c2652` |
| `recovery-schema296-local-2026-10-09T23-13-08-301Z-api-read-forwarded-restore-current-code.json` | `bae77cf59c690cf8568b4d471fc0c2debe0ec2818801150ffefd341533fc4536` |

O `runnerSha256` do resumo confere com `scripts/drill-recovery-schema-local.mjs`
deste commit, e `helperSources` com o adapter, o motor e o smoke usados. Uma
execução anterior do mesmo dia foi interrompida por reinício do contêiner
depois do primeiro smoke; seus arquivos parciais foram descartados e os bancos
órfãos `rec_drill_*`/`mawall_test_rec_drill_*` e o papel `rec_ro_*` foram
apagados antes desta execução.
