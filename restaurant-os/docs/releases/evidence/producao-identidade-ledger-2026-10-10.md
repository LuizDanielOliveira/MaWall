# O que a produção serve em 10/10/2026: identidade da API e livro de migrations

Duas leituras, só de leitura, feitas na máquina do dono com a autorização dele
dada no chat da sessão local em 10/10/2026. Nenhum segredo está neste arquivo:
o token e a URL do banco ficaram na memória do processo que leu.

## CHECK-PROD-API-IDENTITY

`GET https://intelligent-charm-production-277c.up.railway.app/api/health/version`
com o `METRICS_TOKEN` do serviço da API, às 18:29:21 UTC (HTTP 200):

| Campo               | Valor                                         |
| ------------------- | --------------------------------------------- |
| `commit`            | `51edf937fc3ef7bb50b05825ec472b9d32baf768`    |
| `migrationHead`     | `20261010120000_ia_acoes_confirmadas_no_chat` |
| `schemaFingerprint` | `sha256:798d1f8f9c824760`                     |

É a identidade do build que a API serve, não o banco. O `commit` é o da `main`
depois da PR #425.

## CHECK-PROD-LEDGER

Tabela `_prisma_migrations` do Postgres de produção, às 18:29:27 UTC, pelo
`psql` da imagem `postgres:16-alpine`, em sessão com
`default_transaction_read_only=on`:

| Medida                                                           | Valor                                         |
| ---------------------------------------------------------------- | --------------------------------------------- |
| Linhas                                                           | 300                                           |
| Nomes distintos                                                  | 298                                           |
| Aplicadas (`finished_at` preenchido, sem `rolled_back_at`)       | 298                                           |
| Maior nome aplicado                                              | `20261010120000_ia_acoes_confirmadas_no_chat` |
| Falhadas sem resolução (`finished_at` e `rolled_back_at` vazios) | 0                                             |
| Nomes sem nenhuma aplicação bem-sucedida                         | 0                                             |
| Linhas revertidas (histórico)                                    | 2                                             |

As duas linhas revertidas são tentativas antigas que falharam, foram marcadas
como revertidas e reaplicadas com sucesso em seguida:

| Migration                             | Começou (UTC)    | Revertida (UTC)  | Aplicada depois |
| ------------------------------------- | ---------------- | ---------------- | --------------- |
| `20260714003000_ai_state_idempotency` | 14/07/2026 07:42 | 14/07/2026 08:09 | sim             |
| `20260826140000_money01_validacao`    | 26/08/2026 17:53 | 26/08/2026 19:40 | sim             |

## O que isto muda

- **A produção não é mais `d7063263` com 296 migrations**, que era a premissa
  do roteiro da sessão local e da base e do alvo de rollback do manifesto. Ela
  serve `51edf937`, com as duas migrations da Sinapse (#423 e #425) aplicadas.
- O schema da produção é o mesmo da árvore do candidato: mesmo head, mesma
  contagem e mesmo `schemaFingerprint`. O candidato não traz migration nova.
- A primeira versão da checagem do livro esperava zero linhas "pendentes ou
  revertidas" e reprovaria para sempre por causa das duas linhas históricas. A
  checagem passou a contar só o que trava um deploy: linha falhada sem
  resolução e nome sem aplicação.

A primeira leitura do dia, às 18:04 UTC, com o roteiro ainda comparando contra
`d7063263`/296, devolveu os mesmos valores e reprovou na comparação. As duas
execuções ficam em `restaurant-os/artifacts/sessao-local/` (fora do Git).

## Depois da PR #427 (21:25 UTC)

A PR #427 (só dependências) foi mesclada às 21:06 UTC com a confirmação do
dono. Os sete serviços que o lockfile republica terminaram em `SUCCESS` no
commit `00403de6645bbcc22200baa092daf44e15596030` entre 21:11 e 21:23 UTC:
API, consumidor Kafka, os três workers, painel e loja. Nova leitura, só de
leitura:

| Checagem                | Resultado                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| CHECK-PROD-API-IDENTITY | `commit` `00403de6…`, mesmo `migrationHead` e mesmo `schemaFingerprint`                       |
| CHECK-PROD-LEDGER       | 298 aplicadas, 0 falhadas sem resolução, 0 nomes sem aplicação, as mesmas 2 linhas históricas |
| Vigia externo           | re-etiquetado para `00403de6` às 21:23 UTC; a raiz responde 404, que é a etiqueta aceita      |
| Flags `PUBLIC_*`        | as quatro em `true` na API e nos quatro workers                                               |

`PRODUCAO` no roteiro, a base da política e o alvo de rollback do manifesto
passaram a `00403de6`
([prova de convergência](migration-convergence-00403de6-2026-10-10.md)).
