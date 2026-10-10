# Ensaio LOCAL de recuperação no schema 296 — 10/10/2026

**VERIFIED, e LOCAL.** Estação de desenvolvimento, PostgreSQL 16.14 de
desenvolvimento em `127.0.0.1:5432` (bancos `rec_drill_*`, apagados no fim),
seed demo + linhas sintéticas, destino de objetos em **disco**. Nenhum acesso a
R2, Railway, Mercado Pago ou banco de produção. Os tempos abaixo **não** são
RTO/RPO de produção nem da Railway.

Substitui o ensaio de 09/10 (`17796c58`), cujos arquivos foram apagados: este
roda o motor de backup com o **catálogo financeiro versionado** e prova os dois
lados da versão — um backup tirado pelo motor anterior (v1) e um pelo atual
(v2), os dois restaurados `VERIFIED` pelo motor atual.

Comando (a partir de `restaurant-os/`, worktree em `eb5582db`):

```bash
TMPDIR=<scratch> flock /opt/heavy.lock node scripts/drill-recovery-schema-local.mjs \
  --postgres-bin /usr/lib/postgresql/16/bin \
  --current-sha eb5582db9387ddc0f3c14bdadb69db1311acbf9e \
  --previous-sha 93533cfd735c9ca621f06b33fffb3361d52bb8f8 \
  --evidence-dir docs/releases/evidence \
  --database-admin-url postgresql://postgres@127.0.0.1:5432/postgres \
  --database-prefix rec
```

`93533cfd` é o último commit no schema 295; `215a0044` (#413) acrescentou a
migration 296 `20261003120000_loja_r4_agendamento_desligado`. Os dois
artefatos (API e `services/db-backup/src`) foram exportados por `git archive`;
a API foi compilada com `tsc`, com o mesmo `pnpm-lock.yaml`
(`lockfilesEqual: true`) e as dependências instaladas da worktree.

## Os dois motores de backup

| Motor                         | `LATEST_FINANCIAL_CATALOG_VERSION` | `core.mjs` (sha256) | `financial-fingerprint.mjs` (sha256) |
| ----------------------------- | ---------------------------------- | ------------------- | ------------------------------------ |
| anterior (`93533cfd`, export) | 1 (não existia: v1)                | `a821385b…`         | `050537b5…`                          |
| atual (`eb5582db`, árvore)    | 2                                  | `6c3a5a00…`         | `88d93e7a…`                          |

## O que rodou

| Passo                                                                   | Resultado                                                                                                                                                                                     | Tempo local                        |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Origem no schema 295 + seed demo + fixture                              | 2 tenants, 2 filiais, 10 produtos, 4 movimentos de caixa, 6 usuários; fixture com 2 contas do clube (120 + 35 pontos), 2 lançamentos, programa, recompensa de 100 pontos e nota da loja 48/10 | 4,44 + 2,85 s                      |
| Backup B295 pelo motor **anterior**                                     | `fb4df705`, COMMITTED, 295 migrations, 1.730 entradas; manifesto **sem** `financialCatalogVersion` (v1), 46 tabelas no catálogo                                                               | 1,48 s                             |
| `prisma migrate deploy` do 296 na origem (o deploy)                     | 296 no ledger; `publicScheduleEnabled` ligado em 1 filial → 0                                                                                                                                 | 1,26 s                             |
| Backup B296 pelo motor **atual**                                        | `f7efc898`, COMMITTED, head 296; manifesto com `financialCatalogVersion: 2`, 50 tabelas                                                                                                       | 0,97 s                             |
| Watchdog                                                                | `HEALTHY`, último = `f7efc898`                                                                                                                                                                | —                                  |
| `verify --latest daily` (raso) e `verify --deep` de B296                | `VERIFIED` (`manifest`) e `VERIFIED` (`plaintext`)                                                                                                                                            | 0,01 / 0,04 s                      |
| Restore de B296 (v2) em banco novo                                      | `VERIFIED`: migrations, sentinelas e **254** métricas financeiras iguais ao manifesto                                                                                                         | RTO do motor 2,29 s (dados 1,56 s) |
| `migrate deploy` do 296 sobre o restaurado                              | nenhuma migration pendente                                                                                                                                                                    | 1,30 s                             |
| **Cobertura do catálogo**: numa cópia do restaurado, +1 ponto na conta  | v1 (46 tabelas, 230 métricas) **não** acusa; v2 (50 tabelas, 254 métricas) acusa `StoreCustomerAccount.sum_pointsBalance`                                                                     | —                                  |
| API **atual** (`eb5582db`) sobre o restaurado                           | 6 leituras: 200, 503 (jobs desligados de propósito), 200 cardápio, 304, 404, 401; banco só-leitura                                                                                            | 2,69 s                             |
| **Rollback de código**: API **anterior** (`93533cfd`) sobre o banco 296 | as mesmas 6 leituras, `VERIFIED`                                                                                                                                                              | 2,56 s                             |
| **Rollback de migration por restore**: B295 (v1) pelo motor atual       | `VERIFIED` (230 métricas, catálogo recalculado na versão do manifesto: v1)                                                                                                                    | RTO do motor 2,57 s                |
| API anterior sobre o restaurado 295                                     | `VERIFIED`                                                                                                                                                                                    | 2,57 s                             |
| **Forward**: `migrate deploy` do 296 sobre o restaurado 295             | aplicou só a 296; dinheiro (230 métricas, v1) e sentinelas sem migration iguais ao manifesto de B295                                                                                          | 1,24 s                             |
| API atual sobre o restaurado + forward                                  | `VERIFIED`                                                                                                                                                                                    | 2,51 s                             |
| Limpeza                                                                 | 8 bancos e 1 papel `rec_ro_*` apagados; diretório privado removido                                                                                                                            | —                                  |

Duração do ensaio inteiro: 137,71 s (inclui 51,14 + 49,85 s de compilação).
Nenhum alerta emitido; operações no destino em disco: 4 PUT, 12 HEAD, 8 LIST,
13 GET; zero operação em R2, Railway, banco de produção ou HTTP externo.

O smoke da API sobe com `NODE_ENV=test`, e o guarda do `PrismaService` só
aceita banco `mawall_test_*`; no servidor compartilhado (prefixo `rec_`) o
smoke roda numa cópia `CREATE DATABASE … TEMPLATE` do banco restaurado,
`mawall_test_rec_drill_*`, apagada logo depois (campo `databaseCopy` de cada
`-api-read-*.json`).

## O que isto mostra

- **Backups v1 continuam verificando.** O restore de B295 — manifesto do motor
  anterior, sem o campo de versão — passou no motor atual, que recalculou o
  catálogo do restaurado na versão do manifesto. O restore de B296 (v2) passou
  com 24 métricas a mais (as das colunas equivalentes).
- **O v2 fecha o buraco que o v1 tinha.** Um ponto a mais numa conta do clube
  passa invisível pela fingerprint v1 e é acusado pela v2 na primeira tabela.
- O ferramental não tem schema escrito: catálogo, sentinelas e verificação vêm
  do banco. O número de métricas (230/254 aqui; 433, 439, 444 nos backups de
  produção de setembro, v1) depende dos DADOS, não é constante a conferir.
- A migration 296 só troca o padrão e os valores de
  `BranchSettings.publicScheduleEnabled`: o código anterior lê o banco 296, e o
  forward depois de um restore não toca dinheiro nem contagens. Para
  `rollback-drill.mjs` ela é `IRREVERSIVEL`; a volta é restore do backup
  anterior — o que este ensaio fez — ou rollback só de artefato.

## O que NÃO foi provado

R2 (protocolo S3, credencial, object lock, retenção), dado ou backup de
produção, paridade com o PostgreSQL 18 de produção, imagem/roteamento/volume ou
rollback na Railway, RTO/RPO de produção, workers/Redis/Kafka, caminhos de
escrita (pagamento, estorno, notificação), custódia da chave age de produção,
artefato anterior compilado com dependências próprias (os dois usaram o mesmo
lockfile) e a ordem de deploy na Railway (watchdog antes do `mawall-backup`,
§7 do roteiro). O roteiro para o que só o dono faz está em
[`runbooks/blk-backup-001-fechamento.md`](../../runbooks/blk-backup-001-fechamento.md).

## Arquivos

| Arquivo                                                                                          | SHA-256                                                            |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `recovery-schema296-local-2026-10-10T00-56-16-088Z-summary.json`                                 | `1eccb60555a04dba958185e986c5919da930a801a89cdbb75bd892820a83aaf5` |
| `recovery-schema296-local-2026-10-10T00-56-16-088Z-restore.json`                                 | `7670eb137a01a79e5a7bd886a65038e94dfeec4354c3d7daf9bff95eae5bfded` |
| `recovery-schema296-local-2026-10-10T00-56-16-088Z-restore-previous.json`                        | `8b692462d0ecd2befa561da67c59ad3ea56a07e537ebb5d51eef8826975fc26e` |
| `recovery-schema296-local-2026-10-10T00-56-16-088Z-verify-deep.json`                             | `4c2d796d9980777f30e904f72f05487d9bc5147492fb5ca0ad99254ba6047da1` |
| `recovery-schema296-local-2026-10-10T00-56-16-088Z-api-read-current-restore-current-code.json`   | `3ee4b05bad3b4823a9f5c994458ab79219b47a82bbba6c1ce32e3ff8ab4b2a59` |
| `recovery-schema296-local-2026-10-10T00-56-16-088Z-api-read-current-restore-previous-code.json`  | `aea8c47d5db2ed61474d8a3dd890bc8d1016fc5cd541a087a4a3b0cdd51c7307` |
| `recovery-schema296-local-2026-10-10T00-56-16-088Z-api-read-previous-restore-previous-code.json` | `8af74023ed9f647141abb278ce990fcd5376ee4eef8695f33c9d0bdc7522c1f6` |
| `recovery-schema296-local-2026-10-10T00-56-16-088Z-api-read-forwarded-restore-current-code.json` | `1d97b96b8ba294570fd279a83b3da6fa9336cdaf790288eebe2d814281d07f61` |

O `runnerSha256` do resumo (`73429ca9…`) confere com
`scripts/drill-recovery-schema-local.mjs` de `eb5582db`, e `helperSources` com
o adapter, o motor e o smoke usados.
