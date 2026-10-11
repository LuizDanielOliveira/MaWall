# Loja App v5: as 18 migrations 278 → 296, o manifesto e o gate — 09/10/2026

Candidato: `c57769e2df0ea6957a655d0c3778fbad0e73932b` (base `main` `17796c58`).
Tudo aqui é local: PostgreSQL 16.14 descartável, linhas sintéticas, nenhum
acesso à Railway, ao banco de produção ou a provedor. `NO_GO` preservado.

## Manifesto

O manifesto beta declarava `migrationCount: 278`, head
`20260929020000_payment_settlement_reconciliation`. Não havia gerador: os
refreshes anteriores rodaram `schemaIdentity` num script fora do repositório.
Agora existe `pnpm release:manifest schema-actual [--write]`, que calcula o
bloco pela mesma função que a fase `versioned-candidate-manifest` confere e só
grava `schemaActual`. Resultado gravado por ele:

| Campo                  | Antes                                              | Depois                                         |
| ---------------------- | -------------------------------------------------- | ---------------------------------------------- |
| `migrationHead`        | `20260929020000_payment_settlement_reconciliation` | `20261003120000_loja_r4_agendamento_desligado` |
| `migrationCount`       | 278                                                | 296                                            |
| `schemaFingerprint`    | `sha256:11d70ed70edc4526`                          | `sha256:11f3e297e19b2f3b`                      |
| `datamodelFingerprint` | `sha256:56fe0d47…ac3ab1`                           | `sha256:8096056b…9dec99`                       |

`promotion` continua `NO_GO` com os mesmos cinco bloqueios. No mesmo commit o
perfil passou a declarar `PUBLIC_DELIVERY`/`PUBLIC_ADDRESS_MAP` `"true"` pela
decisão do dono de 27/08 (ver
[divergência PUBLIC_*](./capacidades-publicas-divergencia-frota-2026-10-09.md)).

## O ensaio

[Recibo](./migration-loja-v5-local-2026-10-09.json)
(`scripts/drill-migration-loja-v5-local.mjs`, sha256 do script
`ab4a1f9c…e16d3`, igual ao blob em `c57769e2`): **15/15 verificações PASS**,
18/18 migrations PASS, Node 22.23.3, Prisma 7.10.0, PostgreSQL 16.14. Banco
`rel_lojav5_drill` criado e apagado pelo próprio runner.

1. O histórico N-1 é o do commit `df8bfda7` (último com 278), exportado por
   `git archive` e aplicado pelo `prisma migrate deploy` instalado; os 278
   arquivos são byte a byte os do candidato.
2. Linhas semeadas no schema 278: 2 tenants, 3 filiais com configurações
   diferentes, categorias, produtos, grupos/adicionais, entregador, três tipos
   de cupom, 13 clientes com `preferences` em todas as formas (conta da loja,
   senha, já marcada, opt-out, PDV, sem origem, `NULL`, array, texto) e 5
   tickets do link (canais, status e intenções de pagamento diferentes, um
   agendado).
3. As 18 aplicadas **uma a uma** pelo mesmo `migrate deploy`. Depois de cada
   uma: checksum do Prisma igual ao arquivo, nenhuma linha semeada perdida,
   nenhuma constraint `NOT VALID` sobrando. 23,5 s no total.
4. Um `migrate deploy` completo depois disso não aplica nada
   (`No pending migrations to apply`) e o `migrate status` diz `up to date`.

### (a) Aplicam limpas com dados

Todas as `VALIDATE CONSTRAINT` passaram sobre as linhas existentes. As filiais
existentes recebem os defaults declarados (`publicHomeVariant = CAPA`,
`publicScheduleEnabled = true` até a R4), produtos `builderKind = NONE`.
O índice `CONCURRENTLY` de `20260929160000` aplica pelo Prisma sem erro.

### (b) Backfills

- **`20261002180000_loja_r1_optin_legado`** (`UPDATE "Customer"`): marcou
  `marketingOptInUsable = false` só nos três espelhos da loja sem a chave
  (conta, senha e o opt-out), preservando as outras chaves; não tocou o que já
  tinha `true`, PDV, sem origem, `NULL`, array nem texto. Reexecutado byte a
  byte: 0 linhas, digest da tabela igual.
- **`20261003120000_loja_r4_agendamento_desligado`** (`SET DEFAULT false` +
  `UPDATE "BranchSettings"`): as três filiais terminam desligadas, a janela de
  cada uma (antecedência, dias, slot, capacidade) fica igual, default `false`.
  Reexecutado: 0 linhas, digest igual. O banco não guarda quem estava ligado
  antes; o SQL de volta escrito na migration religa por escolha, não restaura.
- **`20261001005000_customer_persistent_identity`** (`INSERT … SELECT`, terceira
  escrita de dados da janela): contato criado só para conta com dono único do
  CRM, na filial do CRM e no próprio tenant; dois donos do mesmo CRM, conta
  apagada e conta sem CRM não ganham nada. Reexecução manual cai no índice
  único (`23505`) sem escrever; o Prisma nunca a reaplica.

### (c) Rollback

- **SHA publicado `d7063263`**: ancestral do candidato e com a MESMA árvore
  `prisma/` (296 migrations, mesmo datamodel). Na base `17796c58` a diferença
  de `services/api` e `packages` para ele era vazia; em `c57769e2` são só os
  cinco arquivos da checagem de frota (`fleet-registry*`, `health.controller*`),
  sem schema. Voltar a API para `d7063263` não muda o schema esperado.
- **Código N-1 (`df8bfda7`, schema 278) contra o banco 296**: o client Prisma
  gerado do schema N-1 lê os 177 modelos e escreve nas tabelas alteradas pela
  janela (tenant, filial, configurações, categoria, produto, grupo, adicional,
  entregador, cupom, cliente, ticket). Colunas novas recebem defaults seguros
  (agendamento `false`, exigência de conta `false`, `CAPA`, `NONE`,
  `ADDITIVE`) e um update N-1 não apaga coluna nova. O client do candidato lê
  os 192 modelos.
- **`rollback.sql` versionados**: só dois, ambos de agosto e fora da janela
  (`20260810034000_tenant_feature_flag_events`,
  `20260810120000_courier_pay_model`). Nenhuma das 18 tem.
- **Plano**: rollback de ARTEFATO, sem down de schema — a janela é só aditiva
  (nenhum DROP, RENAME, troca de tipo, valor de enum, função ou bloco DO). O
  planejador do repositório (`planMigrationRollback`) dá REVERSÍVEL para 15
  (com perda das colunas novas, se alguém derrubá-las) e IRREVERSÍVEL para as
  três escritas de dados. As três são forward-only: o opt-in volta a ser
  regravado pela conta, a R4 religa por SQL escolhido, e os contatos da
  identidade podem ser apagados. Voltar o DADO ao estado anterior é restore
  do backup anterior ao deploy.

## Política de migrations

Na janela `df8bfda7..c57769e2` a política acha **3 findings** (`data-write`),
um por migration de dados. Na primeira versão deste registro as tuplas abaixo
ficaram só listadas, **não registradas**. Em 09/10/2026, na mesma sessão, o
dono aprovou registrá-las; elas entraram em `REVIEWED_BETA_MIGRATION_EXCEPTIONS`
(`scripts/lib/release-candidate.mjs`) exatamente como abaixo, cada uma presa ao
arquivo inteiro (`migrationSha256`) e a esta prova — o recibo
`migration-loja-v5-local-2026-10-09.json` tem sha256
`67f0354914d0baf51d8ead55bd507a2aac5fc6682b8236a9a3ac6c597c8f29df`, e um
teste confere que as tuplas registradas são as do recibo. Qualquer byte a mais
no arquivo volta a bloquear.

| Migration                                      | `statementSha256`                                                  | `migrationSha256`                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `20261001005000_customer_persistent_identity`  | `3ceb2d975444f1d61b386bcf0fde0b775ad0b489b53b7d5f40316aacd42a58bb` | `60c2174c566abf359939b8bb3bdd620895fa4814296c83614e2e032f68e3ca80` |
| `20261002180000_loja_r1_optin_legado`          | `6907f51eb509005cd152304ece0b7df483ff8a5af207eaa51db7e140073fe6be` | `54a54cd5af6e28f333ffd915e0de8c9f126f1429f9d48049947ee3b9a8b21adc` |
| `20261003120000_loja_r4_agendamento_desligado` | `d74fc8c80740d20d7ade62f4ac182654e9db10557369107f47d6fc2c67689a6b` | `dfc8bd709c604b8d7009c7b8a2a6d7e8ff454141d4774257d50d465d0c116764` |

Na janela do manifesto (`1dcb53ba..<candidato>`, sem contexto de
convergência) eram 24 findings em 17 migrations — os 20 históricos revisados
em 23/09, o `drop-index` de 25/09
(`20260925140000_operational_snapshot_drop_short_index`) e estes três. Com o
registro, ficam **21 em 14**. Os 20 históricos e o `drop-index` NÃO foram
registrados: não há decisão para eles.

O contexto de convergência que cobria os 20 históricos também não vale mais:
`verifyMigrationConvergence` recusa com
`MIGRATION_ROLLBACK_SCHEMA_OR_DEPENDENCIES_CHANGED`, porque o alvo de rollback
revisado do manifesto (`6d720b20`, schema 256) não tem mais o schema do
candidato (296). Trocar o alvo exige decisão do dono, constantes de
convergência novas e uma prova de coexistência nova.

### Base da política e alvo de rollback (10/10/2026)

Os dois parágrafos acima descrevem o estado de 09/10. Em 10/10 os dois
bloqueios que não dependiam de produção foram fechados assim:

**Alvo de rollback → `d7063263`.** É o SHA que a produção serve desde 04/10
(sete deploys efetivos `SUCCESS`, leitura da Railway de 04/10) e tem a mesma
árvore `prisma/` e o mesmo lockfile do candidato. A prova de convergência foi
refeita para ele pelo mesmo executor de 23/09
([convergência d7063263](migration-convergence-d7063263-2026-10-10.md), 7/7
PASS), e as constantes do gate foram trocadas.

**Base da política → `d7063263`, e não registro dos 21.** A política existe
para impedir que ESTE deploy aplique migration não revisada na produção; não é
uma auditoria vitalícia do histórico. Os 21 findings que restavam (os 20
históricos e o `drop-index` de 25/09) estão todos em migrations que a produção
já aplicou: a API roda `prisma migrate deploy` no pré-deploy e o deployment
`d7063263` terminou `SUCCESS`. Um `NO_GO` não as desfaz. Registrá-las como
exceção seria aprovar, sem decisão do dono, operações que ele não aprovou, e
deixaria 21 entradas na lista valendo para todo candidato futuro. Mover a base
para o SHA já aplicado não aprova nada: tira da janela o que não está em jogo
neste deploy. O registro de cada uma continua onde estava (revisão de 23/09 e
as duas provas de convergência), e o risco que sobra — voltar para o artefato
anterior — é o que a convergência com `d7063263` cobre.

Em 23/09 a base ficou fixa "para não esconder as operações". O risco era real:
naquela época nada amarrava a base à produção, e movê-la seria uma declaração.
Agora o gate amarra (`migrationPolicyBaseProblems`, fase 4): a base tem de ser
o deployment atual `SUCCESS` da API no inventário autenticado vinculado ao
manifesto, anterior à coleta, e o SHA que o próprio inventário declara como
esperado. Base movida sem a produção estar lá reprova; inventário capturado
depois de promover o candidato também.

Efeito neste candidato: a janela `d7063263..<candidato>` tem 0 migrations, e a
política dá 0 findings. O próximo candidato com migration nova é julgado só
por ela. O que continua do dono: a coleta autenticada antes da promoção, com
`--expected-deployment-sha=d706326356b77591fa6f98be336cec7a7c2583ff`, e a
leitura direta do ledger de produção (`CHECK-PROD-LEDGER-296` no
[runbook](../../runbooks/railway-inventory.md)).

### Defeito do gate encontrado no caminho

`runCaptured`/`runCapturedBytes` (`scripts/lib/release-runner.mjs`) resolviam
no evento `exit`, antes de os pipes terminarem. Com os `git show` em paralelo
de `candidateMigrationFiles`, o SQL chegava cortado: para a mesma janela de 18
migrations, 10 rodadas deram 2, 0, 2, 2, 2, 3, 2, 2, 1 e 1 findings, com 11
arquivos diferentes do disco. Um gate que perde instrução por corrida falha
aberto. Corrigido para `close` (também em `release-verify.mjs` e
`rollback-drill.mjs`); 15 rodadas depois: 3 findings em todas, 0 arquivos
divergentes. Teste de regressão em `release-preflight.test.mjs` (24 filhos em
paralelo, 768 KiB cada; falha 3/3 com o código antigo).

## Preflight e verify

Primeira execução, em `c57769e2` (`node scripts/release-preflight.mjs` e
`node scripts/release-verify.mjs` com `--candidate-sha` e `--candidate-branch`):
os dois passaram `candidate-identity`, `exact-toolchain` e `clean-worktree` e
deram **NO_GO em `versioned-candidate-manifest`** (fase 4), sem executar as
seguintes. Os recibos e a execução depois do registro das exceções estão em
[release-preflight-verify-2026-10-09.md](./release-preflight-verify-2026-10-09.md).
O texto da falha é cortado em 500 caracteres; a lista inteira, recalculada
pela mesma função:

- 1× inventário Railway vencido (o versionado é de 23/09, SHA `6d720b20`; janela de 24 h);
- 7× `manifest.repositorySha256` do inventário diverge do `railway.json` no
  candidato (api, kafka-consumer, menu, web, worker, worker-analytics,
  worker-outbound);
- 5× `variables.requiredNames` e 5× `missingRequiredNames` divergem (api e os
  quatro workers): o catálogo ganhou `PUBLIC_CUSTOMER_LOGIN`,
  `PUBLIC_CUSTOMER_PASSWORD_LOGIN` e `PUBLIC_TABLE` depois da captura.

Todos exigem um inventário autenticado novo da produção — parede externa, sem
credencial aqui. A sequência está em
[railway-inventory.md](../../runbooks/railway-inventory.md). Mesmo com ele, a
fase 4 ainda recusa a convergência (alvo de rollback `6d720b20` no schema 256)
e a fase 5 (`candidate-migration-policy`) ainda tem os 21 findings acima. A
branch desta execução não é `main`; numa execução oficial ela é.

## Limites

Linhas sintéticas, PostgreSQL 16 (produção não foi lida aqui), nenhum processo
N-1 ou N da aplicação rodando — o N-1 é exercitado pelo client Prisma dele. O
volume, os locks e a duração em produção não foram medidos.
