# Preflight e verify locais — 09/10/2026

Execução local, sem credencial de produção. Node 22.23.3, pnpm 11.26.0,
`pg_dump` 16.14. A branch é a do worktree desta sessão, não `main`; numa
execução oficial ela é `main`. `NO_GO` preservado.

> Substituída em 10/10/2026 pela execução em `d5e8f2c6`
> ([preflight e verify de 10/10](./release-preflight-verify-2026-10-10.md)),
> com o alvo de rollback e a base da política em `d7063263`. Os recibos
> abaixo saíram da árvore e ficam no histórico git (commit `44e574cf`); o
> texto fica como registro do estado em `1c68e107`.

## Comandos e recibos

```bash
node scripts/release-preflight.mjs --candidate-sha=1c68e10792fb4a2e057558fe8bff3ec9baa509bb --candidate-branch=worktree-agent-ad11f7a0e8db940df
node scripts/release-verify.mjs   --candidate-sha=1c68e10792fb4a2e057558fe8bff3ec9baa509bb --candidate-branch=worktree-agent-ad11f7a0e8db940df
```

| Execução  | Candidato  | Fases PASS                                                | Parou em (fase 4)              | Recibo                                                   |
| --------- | ---------- | --------------------------------------------------------- | ------------------------------ | -------------------------------------------------------- |
| preflight | `1c68e107` | `candidate-identity`, `exact-toolchain`, `clean-worktree` | `versioned-candidate-manifest` | `release-preflight-1c68e107-2026-10-09.json` (histórico) |
| verify    | `1c68e107` | as mesmas três                                            | `versioned-candidate-manifest` | `release-verify-1c68e107-2026-10-09.json` (histórico)    |

`1c68e107` é o candidato com as três exceções da Loja App v5 registradas. A
execução anterior, em `c57769e2` (antes do registro e da decisão do
`COURIER_LINK`), parou no mesmo ponto pelos mesmos motivos; os recibos dela
foram substituídos por estes.

## Por que a fase 4 para

O texto da falha no recibo é cortado em 500 caracteres. A lista inteira,
recalculada por `verifyVersionedCandidateManifest` (a função da fase):

- 1× inventário Railway vencido (o versionado é de 23/09, SHA `6d720b20`;
  janela de 24 h);
- 7× `manifest.repositorySha256` do inventário diverge do `railway.json` no
  candidato (api, kafka-consumer, menu, web, worker, worker-analytics,
  worker-outbound);
- 5× `variables.requiredNames` e 5× `missingRequiredNames` (api e os quatro
  workers): o catálogo ganhou `PUBLIC_CUSTOMER_LOGIN`,
  `PUBLIC_CUSTOMER_PASSWORD_LOGIN` e `PUBLIC_TABLE` depois da captura.

Os 18 exigem um inventário autenticado novo da produção.

Depois deles, a MESMA fase ainda recusaria a convergência de migrations:
`verifyMigrationConvergence` devolve
`MIGRATION_ROLLBACK_SCHEMA_OR_DEPENDENCIES_CHANGED`, porque o alvo de rollback
revisado do manifesto (`6d720b20`, schema 256) não tem o schema do candidato
(296). Isto não depende de acesso à produção: depende de decisão do dono
sobre o alvo de rollback e de uma prova de coexistência nova.

## A fase 5, avaliada sozinha

`candidate-migration-policy` não foi alcançada pelos runners. Avaliada à
parte com as funções do gate (`candidateMigrationFiles` de
`1dcb53ba..1c68e107` e `verifyCandidateMigrationPolicy`, sem contexto de
convergência, porque ele é recusado acima):

| Candidato           | Migrations inspecionadas | Findings | Migrations afetadas | Por regra                                    |
| ------------------- | -----------------------: | -------: | ------------------: | -------------------------------------------- |
| `a14abbfc` (antes)  |                      108 |       24 |                  17 | 11 enum, 12 escrita de dados, 1 `drop-index` |
| `1c68e107` (depois) |                      108 |       21 |                  14 | 11 enum, 9 escrita de dados, 1 `drop-index`  |

As três escritas da Loja App v5 saíram; na janela `df8bfda7..1c68e107` a
política dá 0 findings. Os 21 restantes são os 20 históricos revisados em
23/09 e o `drop-index` de 25/09
(`20260925140000_operational_snapshot_drop_short_index`), nenhum com decisão
para registro. A fase 5 continua `NO_GO` até haver convergência válida para os
20 ou decisão sobre eles, e decisão sobre o `drop-index`.

## Depois da fase 5

`program-truth`, a última fase do preflight, também reprova hoje fora destes
motivos: a projeção em `docs/program/` é de 29/09 e passa do teto de 7 dias.
Ela se regenera com `node scripts/project-program-truth.mjs` pelo dono.
