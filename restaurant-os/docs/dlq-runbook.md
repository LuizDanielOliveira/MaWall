# Runbook — Drenagem em campanha da DLQ

> Complementa `docs/background-jobs-operacao.md` (rotas de lote, §3–4). Este
> runbook cobre a **campanha**: a operacao inteira sobre o acervo, com
> dry-run, checkpoint/resume, fencing e relatorio final.

## 0. Antes de tudo: a faxina automatica

Desde 29/08/2026 existe um caminho que **nao pede humano nenhum** e que roda
DENTRO da rede da Railway (o problema que parou a campanha de 24/08 foi o
proxy TCP da maquina do dono, nao o codigo).

- Codigo: `src/background-jobs/dead-letter-sweep.ts` (planejador puro),
  `BackgroundJobsService.sweepExpiredDeadLetters` (a passada) e
  `dead-letter-sweep.scheduler.ts` (o relogio, a cada
  `DEAD_LETTER_SWEEP_INTERVAL_MS`, padrao 60s).
- Alcance: grupos com veredito **EXPIRED** cuja tarefa esta declarada
  `SELF_SUPERSEDING` em `dead-letter-disposition.ts`. Ate 200 grupos e 5.000
  envelopes por passada, com fence Redis (`<prefixo>:ops:dlq-sweep:v1`) para
  a frota inteira. Vazao: 200 grupos/minuto — o acervo de 71.024 leva ~6h.
- **A fronteira, que nao se mexe sem decisao do dono**: nada de POISON, nada
  de REPLAY_SAFE, e **nada de dinheiro** — `payment.reconcile` e
  `public-order.expire` sao `MONEY` e ficam sempre para uma pessoa. Entrega a
  terceiro (`webhook.delivery`, `integration.sync`) tambem fica.
- Mesmo caminho de escrita do operador: `discardDeadLetterBatch` com lock por
  grupo, tombstone, journal `BackgroundDeadLetterResolution` e auditoria
  (`background_job.discard_requested` + `background_job.discard_completed`),
  ator `platform` / `system:dead-letter-sweep`.
- Chaves: `BACKGROUND_JOBS_DISCARD_ENABLED=true` (o kill switch do ambiente,
  que vale para a maquina como vale para a pessoa) e `DEAD_LETTER_SWEEP_ENABLED`
  (padrao `auto`; use `false` para parar so a faxina e manter a porta do
  operador aberta).
- Retrato para a tela: `GET platform/background-jobs/dead-letter/summary` —
  total REAL da fila, quantos grupos a faxina resolve sozinha, quantos exigem
  humano e por que, com `scanExhausted` dizendo se o numero e exato.

A campanha por CLI abaixo continua valendo para o que a faxina **nao** toca:
POISON, replay dentro do horizonte e as familias de dinheiro.

## Contexto

- A DLQ real e uma unica fila BullMQ `background-dead-letter-v1` sob o
  prefixo `restaurant-os`, com envelopes sanitizados (sem payload, stack ou
  dado de tenant — apenas contexto operacional e fingerprints SHA-256).
- Acervo inventariado em 03/08/2026: **71.347 envelopes**, 100% com as 5
  tentativas esgotadas, tres tarefas: `outbox.relay` (45.506),
  `projection.catch-up` (22.754), `operational-load.capture` (3.087).
  Decisao registrada: descarte `OPERATOR_CONFIRMED_NO_REPLAY`
  (`docs/background-jobs-operacao.md`, inventario §5).
- **Remedicao em producao, 30/08/2026 00:42 UTC** (leitura direta do Redis,
  somente leitura): **71.024 envelopes = 71.024 grupos**, todos com 5
  tentativas. Classificacao: **100% EXPIRED** — `TICK_SUPERSEDED` 68.260,
  `SLOT_EXPIRED` 2.764; **zero POISON, zero REPLAY_SAFE**. Por tarefa:
  `outbox.relay` 45.506, `projection.catch-up` 22.754,
  `operational-load.capture` 2.762, `operational-alerts.scan` 2 — **nenhum de
  dinheiro, de webhook ou de integracao**. Idade: 71.022 com mais de 30 dias,
  2 entre 1 e 7 dias, **zero nas ultimas 24h**; mais antigo 18/07, mais novo
  27/08. Ou seja: o acervo e historico e a fila parou de sangrar. Todos os
  71.024 caem dentro do alcance da faxina automatica (§0).
- **A ferramenta esta provada contra DLQ FAKE**
  (`src/background-jobs/dead-letter-drain.integration.spec.ts`): casos
  mistos, morte no meio + resume, fencing com duas execucoes, journal e
  contagens. **A janela contra a DLQ real e do dono** — ver o pedido no fim.

## A ferramenta

CLI: `pnpm --filter api dlq:drain <comando> --nome=valor ...`
(cwd `restaurant-os`; codigo em `src/background-jobs/dead-letter-drain.cli.ts`).

Nao existe caminho de escrita novo: cada grupo passa pelo MESMO
`resolveDeadLetter` do runtime (lock por grupo, journal Prisma
`BackgroundDeadLetterResolution`, auditoria, tombstone), em janelas de ate
200 grupos.

### Classificador (regras explicitas, em ordem)

| #   | Regra                                                          | Veredito    | Acao padrao             |
| --- | -------------------------------------------------------------- | ----------- | ----------------------- |
| 1   | `MALFORMED_ENVELOPE` — sem forma de DLQ                        | POISON      | quarentena (sempre)     |
| 2   | `UNKNOWN_JOB` — job fora do contrato                           | POISON      | quarentena              |
| 3   | `LEGACY_ENVELOPE` — schemaVersion 1                            | POISON      | quarentena              |
| 4   | `SLOT_WITHOUT_SCHEDULE` — slot-based sem instante              | POISON      | quarentena              |
| 5   | `SLOT_EXPIRED` — slot alem de `--max-slot-age-hours` (24h)     | EXPIRED     | descarte `OBSOLETE_JOB` |
| 6   | `TICK_SUPERSEDED` — falha alem de `--max-replay-age-days` (7d) | EXPIRED     | descarte `OBSOLETE_JOB` |
| 7   | `REPLAY_SAFE_DEFAULT` — v2, contrato, no horizonte             | REPLAY_SAFE | redrive                 |

A politica padrao do CLI e **tudo em quarentena**: executar qualquer classe
exige argumento explicito (`--replay-safe=redrive`, `--expired=discard`,
`--poison=discard --poison-category=...`). Grupo com par v1/v2 recebe o
veredito mais severo.

### Camadas de seguranca (todas obrigatorias)

1. **Dry-run e o padrao.** Sem `--execute=true` nada e escrito, em nenhum host.
2. **Gate de alvo** (padrao do reset-target-gate, incluindo o override de
   `?host=` na URL): Redis fora de
   `localhost/127.0.0.1/::1/redis` exige `ALLOW_REMOTE_DLQ_DRAIN=DLQ_DRAIN_REMOTE_REDIS`
   no ambiente.
3. **Gate do Postgres (`DATABASE_URL`) no modo executavel**: o journal
   duravel de resolucao (`BackgroundDeadLetterResolution`) e a auditoria sao
   gravados no banco do `DATABASE_URL` — e sao eles que sustentam o
   `ALREADY_RESOLVED` e a idempotencia entre atores (CLI × admin-API). Host
   fora de `localhost/127.0.0.1/::1/postgres` (mesmo julgamento de `?host=`)
   exige `ALLOW_REMOTE_DLQ_DRAIN_DB=DLQ_DRAIN_REMOTE_POSTGRES`. Alem disso o
   CLI **recusa alvo assimetrico** (Redis remoto + Postgres local ou
   vice-versa): drenar a DLQ de producao com journal caindo no banco de dev
   anularia o cinto de idempotencia. Assimetria intencional exige
   `ALLOW_SPLIT_DLQ_DRAIN_TARGETS=DLQ_DRAIN_SPLIT_TARGETS`.
4. **Confirmacao dos hosts efetivos**: `--execute=true` exige
   `--confirm-host=<host>` com o host exato que a conexao Redis vai usar E
   `--confirm-db-host=<host>` com o host efetivo do `DATABASE_URL`.
5. **Kill switches do runtime**: `BACKGROUND_JOBS_REDRIVE_ENABLED` /
   `BACKGROUND_JOBS_DISCARD_ENABLED` precisam estar `true` — senao o motor
   de lote recusa, CLI incluso.
6. **Fencing de operacao**: chave Redis
   `restaurant-os:ops:dlq-drain:campaign-v1:<hash do escopo>` (NX + TTL 15min,
   renovada a cada janela). Segunda campanha no mesmo escopo falha na hora,
   nomeando o dono. So o **resume da mesma campanha** toma um fence orfao
   (CAS por campaignId).
7. **Journal JSONL** (`--journal=<arquivo>`): header da campanha, uma linha
   por decisao (grupo, classificacao, regra, motivo, acao, ator) e uma por
   janela executada. E o checkpoint: morrer no meio deixa o arquivo integro
   ate a ultima janela e o `resume` retoma dali — reexecutar janela ja feita
   devolve `ALREADY_RESOLVED`, sem escrita nova.
8. **Um arquivo de journal por campanha.** O header do arquivo E a identidade
   da campanha: `inventory`/`drain` recusam um `--journal` que ja pertenca a
   outra campanha (erro claro pedindo arquivo novo), e `report`/`resume`
   recusam arquivo com mais de um header. Sem essa recusa, o relatorio
   consolidaria a campanha ERRADA (ex.: imprimir "dry-run, nada foi escrito"
   depois de um execute real) e o `resume` ficaria inoperante.

### Comandos

Cada invocacao de `inventory`/`drain` e uma CAMPANHA nova e exige um
`--journal` proprio (o CLI recusa arquivo ja usado). So `resume` e `report`
apontam para o arquivo de uma campanha existente.

```bash
# 1) Inventario com classificacao (dry-run, nao escreve nada)
pnpm --filter api dlq:drain inventory \
  --source-job=outbox.relay --reason="Acervo historico conferido" \
  --actor-tenant=<tenantId> --requested-by=<userId> \
  --journal=./inventario-outbox.jsonl

# 2) Ensaio da campanha (uma por tarefa de origem) — ainda dry-run
pnpm --filter api dlq:drain drain \
  --source-job=outbox.relay --expired=discard --replay-safe=quarantine \
  --reason="Descarte aprovado: outbox 100% publicado" \
  --actor-tenant=<tenantId> --requested-by=<userId> \
  --journal=./ensaio-outbox.jsonl

# 3) Executar de verdade (janela aprovada; ver pedido abaixo) — journal NOVO,
#    e ELE passa a ser o checkpoint da campanha real.
#    Pre-condicao da janela: REDIS_URL *e* DATABASE_URL apontando para o
#    MESMO ambiente (producao via proxy) — o gate recusa alvo assimetrico.
ALLOW_REMOTE_DLQ_DRAIN=DLQ_DRAIN_REMOTE_REDIS \
ALLOW_REMOTE_DLQ_DRAIN_DB=DLQ_DRAIN_REMOTE_POSTGRES \
pnpm --filter api dlq:drain drain ...mesmos argumentos... \
  --journal=./execucao-outbox.jsonl \
  --execute=true --confirm-host=<host efetivo do Redis> \
  --confirm-db-host=<host efetivo do DATABASE_URL>

# 4) Interrompeu no meio? Retoma do checkpoint (o journal do PASSO 3 —
#    resume so se aplica a campanha em modo execute; mesmos tokens e confirms)
ALLOW_REMOTE_DLQ_DRAIN=DLQ_DRAIN_REMOTE_REDIS \
ALLOW_REMOTE_DLQ_DRAIN_DB=DLQ_DRAIN_REMOTE_POSTGRES \
pnpm --filter api dlq:drain resume --journal=./execucao-outbox.jsonl \
  --confirm-host=<host efetivo> --confirm-db-host=<host efetivo do DATABASE_URL>

# 5) Relatorio consolidado (so le o journal da campanha desejada)
pnpm --filter api dlq:drain report --journal=./execucao-outbox.jsonl
```

O relatorio final traz: envelopes varridos, grupos por classificacao/regra,
plano (redrive/descarte/quarentena), janelas executadas, resolvidos /
ja-resolvidos / falhas por motivo, e contagens de remocao (envelopes e
falhas-fonte separados) — dedupe por grupo mesmo com resume.

Notas de operacao:

- `railway run` roda LOCAL: o hostname interno do Redis nao resolve — use o
  proxy TCP e o gate de host vai exigir token + confirmacao do host do proxy.
- **`DATABASE_URL` e pre-condicao da janela tanto quanto `REDIS_URL`.** O
  `.env` local carregado por `dotenv/config` NAO pode ficar apontando para o
  banco de dev durante o execute: o journal de resolucao e a auditoria iriam
  para o banco errado e a producao perderia o registro de quem descartou o
  que. O gate recusa essa combinacao (alvo assimetrico), mas a conferencia
  consciente e sua: os DOIS confirms (`--confirm-host` e `--confirm-db-host`)
  devem ser os hosts dos proxies de PRODUCAO.
- O reconciliador continua rodando durante a campanha; falhas-fonte tardias
  reidratadas sao cobertas pelo tombstone (`background-jobs-operacao.md` §3.2).
- Com o acervo de 71 mil, varias janelas vao reportar
  `scanBudgetExhausted`/paginacao longa — a campanha trata como "continuar",
  nunca como fim de fila.

## Pedido de janela ao dono

> **O que**: drenar o acervo historico da DLQ de producao (71.347 envelopes,
> 3 tarefas), conforme a decisao ja registrada (descarte
> `OPERATOR_CONFIRMED_NO_REPLAY` — nenhum replay).
> **Como**: uma campanha por tarefa (`outbox.relay`, `projection.catch-up`,
> `operational-load.capture`), dry-run primeiro com relatorio para aprovacao,
> depois `--execute` com journal em arquivo versionavel; interrompivel a
> qualquer momento e retomavel sem retrabalho.
> **Riscos**: baixos — descarte nao reprocessa nada; cada grupo e journalado
> e auditado; fencing impede execucao dupla; kill switches permitem abortar
> no ambiente a qualquer momento.
> **Preciso de**: (1) janela de ~30–60 min com autorizacao para
> `ALLOW_REMOTE_DLQ_DRAIN` + `ALLOW_REMOTE_DLQ_DRAIN_DB` +
> `BACKGROUND_JOBS_DISCARD_ENABLED=true`; (2) os hosts efetivos do Redis E do
> Postgres (`DATABASE_URL`) para as duas confirmacoes — ambos de producao,
> via proxy; (3) ok para anexar o relatorio final ao inventario em
> `background-jobs-operacao.md`.
