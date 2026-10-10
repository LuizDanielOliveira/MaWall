# Preflight e verify locais — 10/10/2026

Execução local, sem credencial de produção. Node 22.23.3, pnpm 11.26.0. A
branch é a do worktree desta sessão, não `main`; numa execução oficial ela é
`main`. `NO_GO` preservado. Substitui a execução de 09/10 em `1c68e107`
([nota](./release-preflight-verify-2026-10-09.md)).

## Comandos e recibos

```bash
node scripts/release-preflight.mjs --candidate-sha=d5e8f2c644910431e405820d0efcf6db90cd4d56 --candidate-branch=worktree-agent-ad11f7a0e8db940df
node scripts/release-verify.mjs   --candidate-sha=d5e8f2c644910431e405820d0efcf6db90cd4d56 --candidate-branch=worktree-agent-ad11f7a0e8db940df
```

| Execução  | Candidato  | Fases PASS                                                | Parou em (fase 4)              | Recibo                                                                                     |
| --------- | ---------- | --------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------------ |
| preflight | `d5e8f2c6` | `candidate-identity`, `exact-toolchain`, `clean-worktree` | `versioned-candidate-manifest` | [release-preflight-d5e8f2c6-2026-10-10.json](./release-preflight-d5e8f2c6-2026-10-10.json) |
| verify    | `d5e8f2c6` | as mesmas três                                            | `versioned-candidate-manifest` | [release-verify-d5e8f2c6-2026-10-10.json](./release-verify-d5e8f2c6-2026-10-10.json)       |

`d5e8f2c6` é o candidato com o alvo de rollback e a base da política em
`d7063263`
([prova de convergência](./migration-convergence-d7063263-2026-10-10.md);
raciocínio da base na
[revisão da Loja App v5](./migration-loja-v5-review-2026-10-09.md#base-da-política-e-alvo-de-rollback-10102026)).

## Por que a fase 4 para

O texto da falha no recibo é cortado em 500 caracteres. A lista inteira,
recalculada por `verifyVersionedCandidateManifest` (a função da fase):

- os mesmos 18 de 09/10, todos do inventário versionado (coleta de 23/09 em
  `6d720b20`): 1× vencido (24 h), 7× `manifest.repositorySha256` diverge do
  `railway.json` no candidato, 5× `variables.requiredNames` e 5×
  `missingRequiredNames` (o catálogo ganhou `PUBLIC_CUSTOMER_LOGIN`,
  `PUBLIC_CUSTOMER_PASSWORD_LOGIN` e `PUBLIC_TABLE` depois da captura);
- 2 novos, da trava da base (`migrationPolicyBaseProblems`): a base
  `d7063263` diverge do `expectedDeploymentSha` do inventário (`6d720b20`) e
  não é o deployment atual `SUCCESS` da API nele.

A convergência também recusa o inventário versionado
(`MIGRATION_ROLLBACK_OBSERVED_TARGET_MISMATCH:api`): ele mostra a API em
`6d720b20`, não em `d7063263`. A recusa por schema
(`MIGRATION_ROLLBACK_SCHEMA_OR_DEPENDENCIES_CHANGED`) de 09/10 sumiu: alvo e
candidato têm a mesma árvore `prisma/` e o mesmo lockfile.

Os 20 problemas e a recusa da convergência dependem só de uma coisa: a coleta
autenticada nova da produção, ANTES da promoção, com
`--expected-deployment-sha=d706326356b77591fa6f98be336cec7a7c2583ff`, e das
verificações nomeadas `CHECK-PROD-API-IDENTITY` e `CHECK-PROD-LEDGER-296` do
[runbook](../../runbooks/railway-inventory.md).

## A fase 5, avaliada sozinha

Com a base em `d7063263`, `candidateMigrationFiles` de
`d7063263..d5e8f2c6` devolve 0 migrations e `verifyCandidateMigrationPolicy`
passa (0 findings), com ou sem contexto de convergência. Em 09/10, com a base
`1dcb53ba`, eram 108 migrations e 21 findings, todos em migrations que a
produção já aplicou; nenhum foi registrado como exceção.

## Avaliação hipotética (não é evidência de produção)

Para mostrar que as travas novas aceitam a leitura esperada e recusam o resto,
o inventário versionado foi copiado em memória e só estes campos foram
trocados: `expectedDeploymentSha` = `d7063263`; API e kafka-consumer com
`currentDeployment` em `d7063263`, `SUCCESS`, `canRedeploy=true`, criado em
04/10; `capturedAt` = agora. Git, manifesto e recibo são os reais de
`d5e8f2c6`.

| Leitura                                      | Convergência                                      | Problemas da base |
| -------------------------------------------- | ------------------------------------------------- | ----------------: |
| inventário versionado (real)                 | `MIGRATION_ROLLBACK_OBSERVED_TARGET_MISMATCH:api` |                 2 |
| hipotética                                   | aceita (contexto devolvido)                       |                 0 |
| hipotética, API ainda em `6d720b20`          | recusa (api)                                      |                 1 |
| hipotética, API `FAILED`                     | recusa (api)                                      |                 1 |
| hipotética, deploy depois da coleta          | recusa (api)                                      |                 1 |
| hipotética, SHA esperado `6d720b20`          | aceita                                            |                 1 |
| hipotética, kafka-consumer sem `canRedeploy` | recusa (kafka-consumer)                           |                 0 |

Na leitura hipotética a política de `d7063263..d5e8f2c6` passa com 0
migrations. Os outros 18 problemas do inventário continuam até a coleta nova
(o hipotético não mexe em `railway.json` nem em variáveis).

## Depois da fase 5

`program-truth`, a última fase do preflight, também reprova hoje: a projeção
em `docs/program/` é de 29/09 e passa do teto de 7 dias. Ela se regenera com
`node scripts/project-program-truth.mjs` pelo dono.
