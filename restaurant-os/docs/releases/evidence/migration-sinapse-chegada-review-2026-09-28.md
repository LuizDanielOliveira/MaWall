# Sinapse Chegada (Entregas V3 8.3): revisão das duas migrations

Duas migrations novas depois da base da branch
`4700860c66680fb5417f503a4328328696188eee`. Nenhuma foi para a main nem para
ambiente algum.

| Migration (SHA-256 do arquivo) | Findings |
| --- | --- |
| `20260928120000_sinapse_chegada_config_da_filial` (`beaa2e5a…f264`) | 0 (tipo, tabela, índice único, CHECKs, FK composta com `NOT VALID` + `VALIDATE`) |
| `20260928120100_sinapse_chegada_chave_do_tenant` (`ed369f64…ebe0`) | 1 `alter-type-add-value` |

O valor de enum novo (`SINAPSE_ARRIVAL_ASSIST_ENABLED` em
`TenantFeatureFlagKey`) está sozinho no próprio arquivo. A exceção exata
(caminho, regra, hash da instrução `db9436ed…a0f` e hash do arquivo inteiro) foi
registrada em `scripts/lib/release-candidate.mjs` só depois de o SQL passar na
prova. Qualquer byte a mais no arquivo volta a bloquear o valor
(`scripts/tests/migration-review-local.test.mjs`).

## A prova

[Recibo](migration-sinapse-chegada-local-2026-09-28.json) (commit `fd4c5749`): **32 grupos PASS**
em PostgreSQL **18.4** (binários `@embedded-postgres/linux-x64@18.4.0-beta.17`,
fora do repositório, sob `unshare --user`), Node v22.23.2, cluster loopback com
SCRAM, parado e removido. Os 30 grupos anteriores (inclusive os do portal e do
recibo da V3) continuaram passando no mesmo runner.

O schema N-1 destas duas é o da V3: cada grupo clona o banco modelo (o
histórico commitado antes de `20260927180000`, aplicado pelo `prisma migrate
deploy` instalado), executa os bytes originais das quatro migrations da V3 e
depois os bytes originais das duas da Sinapse.

Configuração da filial:
- Nenhum backfill; a linha nova nasce com os números de antes de 8.3 (900 s,
  180 s, 120 s, volta, 2 por estação, 15 min, 25 km/h) e o modo OBSERVE.
- Uma linha por filial (`23505`), nunca a filial de outro tenant (`23503`, FK
  composta validada), cada faixa recusada pela CHECK que a nomeia (7), modo
  desconhecido recusado (`22P02`), reexecução do arquivo recusada (`42710`) sem
  mudar nada, e a linha some com a filial (CASCADE).

Chave do tenant:
- O valor entra no fim do tipo; reexecutar o arquivo (`IF NOT EXISTS`) não
  muda nada.
- Um cliente Prisma gerado do enum da base (sem o valor novo) lê a própria
  chave igual antes e depois, e grava a própria chave.
- Com uma linha da chave nova presente, a leitura N-1 por chave continua
  igual. As 3 leituras do livro em `feature-flags.service.ts` na base filtram
  pela chave (conferido no fonte da base).
- Controle negativo, não compatibilidade: uma leitura SEM filtro pelo cliente
  antigo recusa o valor desconhecido (`REJECTS_UNKNOWN_ENUM`). Nenhum caminho
  N-1 faz essa leitura.

Política: a janela `4700860c..HEAD` inspeciona exatamente os dois arquivos e
passa com 0 findings. A janela antiga (`1dcb53b..HEAD`) continua BLOCKED pelos
mesmos findings históricos de antes (nenhum destes dois arquivos).

## Limites

- Linhas sintéticas mínimas; nenhum processo N-1 ou N da aplicação é
  executado, e não há dado de produção.
- A exceção não liga nada: o tenant decide ligar a chave, e o teto do ambiente
  (`SINAPSE_ARRIVAL_MODE`) continua valendo.
