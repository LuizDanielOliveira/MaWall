# Convergência de migrations com o rollback publicado 00403de6

O alvo de rollback revisado passa de `d7063263` (schema 296, provado na
[manhã de 10/10](migration-convergence-d7063263-2026-10-10.md)) para
`00403de6645bbcc22200baa092daf44e15596030`, o SHA que a produção serve desde
10/10/2026 21:11 UTC (PR #427, só dependências). Diferente da prova anterior,
esta parte de uma leitura feita na própria sessão: `/api/health/version` e o
livro de migrations, em
[producao-identidade-ledger-2026-10-10.md](producao-identidade-ledger-2026-10-10.md).

Entre `d7063263` e `00403de6` a `main` publicou duas migrations da Sinapse
(#423 e #425), as duas aditivas, e as correções de dependência (#427).
`00403de6` tem a mesma árvore `prisma/` do candidato (298 migrations, mesmo
datamodel) e o mesmo `pnpm-lock.yaml`: o candidato não traz migration nova
nem dependência nova.

## Por que a prova anterior não servia mais

- A regra exige schema, migrations e lockfile iguais entre o alvo e o
  candidato. Contra `d7063263` o candidato difere nas duas migrations e no
  lockfile.
- As correções de dependência nasceram nesta branch e fariam o lockfile do
  candidato diferir de qualquer alvo já publicado. O dono decidiu publicá-las
  antes, sozinhas (#427), para que o alvo e o candidato voltassem a ter o
  mesmo lockfile sem exceção na regra.

## Prova executada

[Recibo](migration-convergence-00403de6-2026-10-10.json), sha256
`4f5cbad7b71e2e054d285ee1b516570da5703142953e7ee9913dd1209e1b6d17`: **7/7
grupos PASS** entre 21:17:52 e 21:19:14 UTC de 10/10/2026, PostgreSQL 16.14
privado (initdb próprio, SCRAM, loopback), como usuário sem privilégio. O
servidor foi parado e o cluster removido. Executor:
[`drill-migration-convergence-local.mjs`](../../../scripts/drill-migration-convergence-local.mjs)
no commit `8fde339c` (sha256 `e86817c2…5b20f9`), o mesmo de antes com o alvo
e a contagem novos.

| Grupo                                                                | Resultado                                                                                             |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `published-source-exact-export`                                      | `git archive` de `00403de6`; lockfile do alvo igual ao instalado                                      |
| `published-298-migrations-applied-once`                              | 298 migrations aplicadas pelo `prisma migrate deploy`, nomes e checksums no recibo                    |
| `published-full-prisma-client-generated-privately`                   | client completo do schema publicado, igual ao datamodel do candidato                                  |
| `published-reader-roundtrips-all-eleven-enum-values`                 | os 11 valores de enum dos findings históricos gravados e lidos                                        |
| `redeploy-does-not-repeat-historical-backfills-or-overwrite-choices` | dois `migrate deploy` a mais: linhas e livro iguais; as sete preservações em `true` (lista no recibo) |
| `published-integration-replay-media-financial-and-backfill-suites`   | as 5 suítes de integração do export publicado                                                         |
| `published-authority-and-command-unit-suites`                        | as 7 suítes unitárias do export publicado                                                             |

## Onde rodou

Esta máquina é Windows e não tem binários do PostgreSQL. O ensaio rodou num
container Linux montado para isso (imagem `postgres:16`, Debian 13, com o Node
22.23.3 e o pnpm 11.26.0 do projeto), a partir de um clone do repositório no
commit `8fde339c`, com `pnpm install --frozen-lockfile` próprio. Uma primeira
tentativa parou antes do ensaio, no preparo: o Prisma 7 exige `DATABASE_URL`
para gerar o client, e o preparo passou a usar a mesma URL sintática do gate.
Ela não gerou recibo.

## Travas no gate

`scripts/lib/migration-convergence.mjs` fixa `00403de6`, 298 migrations, o
caminho e o sha256 deste recibo e os sete grupos. O manifesto beta declara
`00403de6` como base da política e alvo de rollback. Continua exigindo:

- alvo existente, ancestral do candidato e diferente dele;
- nenhuma mudança em schema, migrations ou lockfile entre alvo e candidato;
- API e kafka-consumer observados nesse SHA no inventário autenticado, com
  `SUCCESS`, `canRedeploy=true` e criação anterior à coleta;
- schema e lockfile do alvo e executor do candidato iguais aos do recibo;
- os 20 findings históricos revisados com o SQL e o checksum do livro do alvo.

Se a produção mudar de SHA antes da publicação da PR #422, o alvo, as
constantes e esta prova precisam acompanhar de novo. Os recibos de 23/09 e da
manhã de 10/10 ficam no repositório como histórico; o gate não os lê mais.
