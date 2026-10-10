# Convergência de migrations com o rollback publicado d7063263

O alvo de rollback revisado passa de `6d720b20` (schema 256, provado em
[23/09](migration-convergence-6d720b20-2026-09-23.md)) para
`d706326356b77591fa6f98be336cec7a7c2583ff`, o SHA que a produção serve desde
04/10/2026 (PR #416). A leitura da Railway das 21:17 BRT de 04/10
([recibo](../../../../auditoria/desktop-mac-20261004-desempenho/continuacao-codex/production-watch-final-2117.md))
mostra o último `SUCCESS` efetivo dos sete serviços (painel, loja, API e os
quatro processos de backend) em `d706326`. Essa leitura é do dono/sessão de
04/10, não desta; o gate só aceita o alvo com a coleta autenticada nova
(abaixo).

`d7063263` tem a mesma árvore `prisma/` do candidato (296 migrations, mesmo
datamodel) e o mesmo `pnpm-lock.yaml`. Por isso a convergência aqui não cobre
migration nova: prova que o artefato publicado roda sobre o schema 296 e que um
redeploy dele não refaz backfill nenhum.

## Prova executada

[Recibo](migration-convergence-d7063263-2026-10-10.json), sha256
`00b98fe890d75f92a6d552a1e9a96b70291e25acdb65ec62769261ef237ead9b`: **7/7
grupos PASS** entre 00:09:55 e 00:10:45 UTC de 10/10/2026, PostgreSQL 16.14
privado (initdb próprio, SCRAM, loopback, socket no diretório do ensaio), sob
`unshare --user` porque o contêiner roda como root e o `initdb` recusa root. O
processo foi parado e o cluster removido. Executor:
[`drill-migration-convergence-local.mjs`](../../../scripts/drill-migration-convergence-local.mjs)
(sha256 `9906686b…6072f`), o mesmo de 23/09 com três mudanças: o alvo e a
contagem (296), o socket Unix no diretório privado (binários de distribuição
apontam para `/var/run/postgresql`) e três casos novos de redeploy.

| Grupo                                                                | Resultado                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `published-source-exact-export`                                      | `git archive` de `d7063263`; lockfile do alvo igual ao instalado (`d5dd0211…`)                                                                                                                                                                                                                                                           |
| `published-296-migrations-applied-once`                              | 296 migrations aplicadas pelo `prisma migrate deploy`, nomes e checksums no recibo                                                                                                                                                                                                                                                       |
| `published-full-prisma-client-generated-privately`                   | client completo do schema publicado (sha256 `8096056b…` = datamodel do candidato)                                                                                                                                                                                                                                                        |
| `published-reader-roundtrips-all-eleven-enum-values`                 | os 11 valores de enum dos findings históricos gravados e lidos                                                                                                                                                                                                                                                                           |
| `redeploy-does-not-repeat-historical-backfills-or-overwrite-choices` | dois `migrate deploy` a mais: linhas e ledger iguais; preferências de pagamento, ticket retido, permissão revogada e entitlement desligado preservados; **novos**: agendamento religado depois da R4 continua ligado, espelho legado sem `marketingOptInUsable` continua sem, conta com dono único do CRM não ganha contato por backfill |
| `published-integration-replay-media-financial-and-backfill-suites`   | 43/43 testes em 5 suítes do export publicado                                                                                                                                                                                                                                                                                             |
| `published-authority-and-command-unit-suites`                        | 115/115 testes em 7 suítes do export publicado                                                                                                                                                                                                                                                                                           |

As duas tentativas anteriores ficam preservadas:
[attempt-1](migration-convergence-d7063263-2026-10-10-attempt-1.json) (`initdb`
recusou root) e [attempt-2](migration-convergence-d7063263-2026-10-10-attempt-2.json)
(o servidor não subiu: socket em `/var/run/postgresql`). Nenhuma das duas é
usada pelo gate.

## Travas no gate

`scripts/lib/migration-convergence.mjs` agora fixa `d7063263`, 296 migrations,
o caminho e o sha256 deste recibo, os sete grupos e os três casos novos de
redeploy. Continua exigindo, como em 23/09:

- alvo existente, ancestral do candidato e diferente dele;
- nenhuma mudança em schema, migrations ou lockfile entre alvo e candidato;
- API e kafka-consumer observados nesse SHA no inventário autenticado, com
  `SUCCESS`, `canRedeploy=true` e criação anterior à coleta;
- schema e lockfile do alvo e executor do candidato iguais aos do recibo;
- os 20 findings históricos revisados com o SQL e o checksum do ledger do alvo.

O recibo de 23/09 continua no repositório como histórico; o gate não o lê mais.

## Limites

- PostgreSQL 16 local com linhas sintéticas; não é imagem Railway nem dado de
  produção.
- "A produção aplicou as 296" é inferência: a API roda `prisma migrate deploy`
  no pré-deploy e o deployment `d7063263` terminou `SUCCESS`. A leitura direta
  do ledger de produção é a verificação nomeada do dono no
  [runbook](../../runbooks/railway-inventory.md) (`CHECK-PROD-LEDGER-296`).
- Nada aqui reverte backfill histórico nem torna SQL irreversível reversível.
