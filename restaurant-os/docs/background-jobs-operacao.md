# Background jobs — operação da Onda 2

## Escopo entregue

Esta extração move três ciclos críticos para BullMQ/Redis:

- `projection.catch-up`: atualiza todos os read models a partir do Event Store;
- `deadline.scan`: detecta prazos operacionais vencidos;
- `outbox.relay`: publica no Kafka os eventos já persistidos no outbox.

O relay só é agendado quando Kafka está configurado e o kill switch do outbox
permite. Sem Kafka, ele não participa do cálculo de lag/readiness. Os timers de
carga operacional, alert engine e monitores da Sinapse continuam na API nesta
fatia. O entrypoint do worker os desliga para não criar uma segunda cópia
acidental. O autopilot continua com default `AUTOPILOT_ENABLED=false` e esta
mudança não altera seu gate.

## Topologia

Em produção devem existir pelo menos dois processos do mesmo artefato:

1. API: `node dist/main`, com `BACKGROUND_JOBS_ROLE=api`;
2. worker: `node dist/worker`, que fixa o papel `worker` antes do bootstrap.

O entrypoint usa uma fronteira de importação dinâmica: papel, modo e timers são
fixados antes de `AppModule` ser carregado. Isso é uma invariante funcional,
porque `ConfigModule.forRoot()` avalia o ambiente durante a carga do módulo.
Um teste dedicado verifica essa ordem e o build deve preservar o `import` de
`app.module.js` somente depois de `configureWorkerEnvironment()`.

A API registra os schedulers no Redis. O worker consome a fila. O
`upsertJobScheduler` usa IDs estáveis, portanto várias réplicas da API convergem
para os mesmos agendamentos habilitados em vez de criar cópias.

Projeções e deadlines têm duas barreiras de concorrência:

- lease/lock do BullMQ durante a execução;
- `pg_try_advisory_xact_lock` por tipo de job, liberado automaticamente quando
  a transação termina ou o processo morre.

Se dois ciclos do mesmo tipo se sobrepuserem, o segundo é coalescido. A
idempotência de domínio continua apoiada nos checkpoints transacionais das
projeções e no `UPDATE ... WHERE status=PENDING` dos deadlines.

O outbox usa claim concorrente com `FOR UPDATE SKIP LOCKED` e `lockedBy`. A
transação termina antes do I/O com Kafka; nenhum advisory lock ou transação de
banco fica aberto enquanto a publicação externa acontece.

## Configuração

| Variável                                    |         Default | Uso                                               |
| ------------------------------------------- | --------------: | ------------------------------------------------- |
| `BACKGROUND_JOBS_MODE`                      |          `auto` | `auto`, `queue`, `inline` ou `off`                |
| `BACKGROUND_JOBS_ROLE`                      |          `auto` | `api`, `worker` ou `all`                          |
| `BACKGROUND_JOBS_QUEUE_PREFIX`              | `restaurant-os` | namespace Redis sem dados de tenant               |
| `BACKGROUND_JOBS_CONCURRENCY`               |             `1` | concorrência do worker, máximo 16                 |
| `BACKGROUND_JOBS_ATTEMPTS`                  |             `5` | tentativas antes da DLQ                           |
| `BACKGROUND_JOBS_BACKOFF_MS`                |          `1000` | base do backoff exponencial                       |
| `BACKGROUND_JOBS_LOCK_DURATION_MS`          |        `120000` | lease BullMQ                                      |
| `BACKGROUND_JOBS_LEASE_TIMEOUT_MS`          |        `300000` | timeout do advisory lock/transação                |
| `BACKGROUND_JOBS_HEARTBEAT_INTERVAL_MS`     |          `5000` | frequência do heartbeat distribuído               |
| `BACKGROUND_JOBS_HEARTBEAT_TTL_MS`          |         `15000` | expiração de worker sem heartbeat                 |
| `BACKGROUND_JOBS_OBSERVABILITY_INTERVAL_MS` |          `5000` | frequência do probe BullMQ                        |
| `BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS`       |         `15000` | idade máxima do último probe válido               |
| `BACKGROUND_JOBS_MAX_LAG_MULTIPLIER`        |             `3` | janelas sem conclusão antes de falhar readiness   |
| `BACKGROUND_JOBS_REDRIVE_ENABLED`           |         `false` | kill switch do redrive manual                     |
| `PROJECTIONS_SCHEDULER_INTERVAL_MS`         |          `2000` | intervalo da projeção                             |
| `DEADLINE_MONITOR_INTERVAL_MS`              |          `5000` | intervalo dos deadlines                           |
| `OUTBOX_RELAY_INTERVAL_MS`                  |          `1000` | intervalo do relay quando Kafka está ativo        |
| `OUTBOX_LOCK_TIMEOUT_MS`                    |        `120000` | prazo para recuperar lease sem heartbeat          |
| `OUTBOX_LOCK_HEARTBEAT_MS`                  |         `20000` | renovação CAS durante publish Kafka longo         |
| `OUTBOX_PUBLISH_MAX_WAIT_MS`                |        `300000` | teto absoluto de espera; nunca renova para sempre |
| `OUTBOX_MAX_ATTEMPTS`                       |            `10` | tentativas antes de `DEAD_LETTER`                 |
| `OUTBOX_RETRY_BASE_MS`                      |          `1000` | base do backoff do relay                          |
| `OUTBOX_RETRY_MAX_MS`                       |         `60000` | teto do backoff do relay                          |
| `OUTBOX_REDRIVE_ENABLED`                    |         `false` | kill switch do redrive manual do outbox           |
| `KAFKA_REQUEST_TIMEOUT_MS`                  |         `15000` | timeout de cada request Kafka                     |
| `KAFKA_RETRY_INITIAL_MS`                    |           `300` | espera inicial do retry Kafka                     |
| `KAFKA_RETRY_MAX_MS`                        |          `3000` | teto de espera entre retries Kafka                |
| `KAFKA_RETRY_COUNT`                         |             `5` | retries internos por publish                      |

Em `auto`, uma `REDIS_URL` configurada ativa a fila. Sem `REDIS_URL`, somente
development/test usa o timer legado. Produção sem Redis fica em `off` e emite
alerta explícito; nunca volta silenciosamente para `setInterval` dentro da API.
Definir `BACKGROUND_JOBS_MODE=queue` permite usar `REDIS_HOST`/`REDIS_PORT`.

O worker requer `maxRetriesPerRequest=null`, enquanto o producer falha rápido.
Uma indisponibilidade do Redis não derruba a API HTTP: os jobs param, o status
fica `down` e a operação deve restaurar o Redis/worker com prioridade.

O schema de ambiente rejeita TTL de heartbeat menor ou igual ao intervalo e
idade máxima de snapshot menor ou igual ao polling. Não relaxe essas invariantes
para esconder instabilidade: ajuste intervalos e alertas em conjunto.

O schema reserva um orçamento inicial para o publish Kafka:
`requestTimeout * (retries + 1) + retryMax * retries + 5s`. Durante um publish
longo, o relay renova `lockedAt` por CAS a cada `OUTBOX_LOCK_HEARTBEAT_MS`; o
intervalo precisa caber mais de três vezes no lease. Isso cobre retries internos
que não fazem parte do orçamento configurado. A entrega continua `at-least-once`
e todo consumidor deve deduplicar pelo `eventId`.

`OUTBOX_PUBLISH_MAX_WAIT_MS` é o limite absoluto. Ao atingi-lo, o relay para de
renovar a lease, aplica por CAS a mesma política de retry/dead-letter e coloca o
publisher do processo em quarentena. Novos publishes falham até um restart
controlado, impedindo acúmulo de Promises Kafka não abortáveis. Um publish que
conclua tarde ainda pode duplicar a entrega, por isso reconcilie o destino antes
do restart e mantenha idempotência por `eventId`.

## Deploy e rollout

1. Subir Redis persistente e configurar `REDIS_URL` com TLS quando oferecido.
2. Publicar a API com `BACKGROUND_JOBS_MODE=queue` e papel `api`.
3. Confirmar que `producer.state=up` e `schedulersSyncedAt` foi preenchido.
4. Subir pelo menos um worker com `pnpm --filter api start:worker`.
5. Confirmar `operational.activeWorkers >= 1` e `ready=true` na API.
6. Observar catch-up de projeções, deadlines e, quando habilitado, outbox antes
   de aumentar réplicas.

O endpoint `GET /api/health/background-jobs` não expõe URL, credencial,
payload, tenant ou IDs de entidades. Em modo `queue`, responde HTTP 200 apenas
quando o producer local e o snapshot operacional distribuído estão saudáveis;
caso contrário, responde 503 e continua retornando o corpo sanitizado para
diagnóstico. O fallback `inline` local e um `off` explicitamente solicitado
respondem 200 como `not-applicable`. Produção sem Redis ou com tentativa de
`inline` bloqueada responde 503, pois não é um desligamento operacional
intencional.

O snapshot é fail-closed. Qualquer uma destas condições torna `ready=false`:

- nenhum worker com heartbeat ainda válido;
- probe Redis/BullMQ com erro ou mais antigo que o limite configurado;
- DLQ não vazia;
- scheduler habilitado sem baseline ou atrasado além do multiplicador;
- producer local indisponível.

Cada processo worker grava somente um UUID efêmero em um sorted set interno do
namespace da fila. O score expira sem depender de shutdown gracioso; no shutdown
o processo remove apenas o próprio membro. O heartbeat não contém tenant,
usuário, payload ou identificador de entidade.

Para desenvolvimento com fila real:

```powershell
$env:BACKGROUND_JOBS_MODE='queue'
pnpm --filter api start:dev
pnpm --filter api start:worker:dev
```

Sem essa variável e sem `REDIS_URL`, o desenvolvimento mantém os timers locais
para não bloquear o fluxo de trabalho.

## Prova automatizada entre processos

O CI executa, depois do build:

```powershell
pnpm --filter api test:background-jobs:process
```

Essa prova usa os entrypoints reais `dist/main.js` e `dist/worker.js` em PIDs
separados. Ela cria um schema PostgreSQL e um prefixo Redis aleatórios, aguarda o
worker ficar pronto, confirma pelo endpoint da API que aquele processo é apenas
producer e exige a conclusão de um `deadline.scan`. Não há mock de Redis nem
consumer no processo coordenador. Se o worker não consumir antes do timeout, o
comando falha.

O script não inicia Docker. Localmente ele exige PostgreSQL e Redis já
disponíveis em loopback; no GitHub Actions esses serviços são efêmeros. A limpeza
encerra API/worker, remove somente as chaves do namespace do teste e destrói o
schema mesmo após falha.

## Retry, falha e DLQ

Falhas usam backoff exponencial e ficam retidas na fila principal por até sete
dias, respeitando também o limite de 5.000 registros. Após esgotar as
tentativas, um envelope é gravado em `background-dead-letter-v1`.

A DLQ contém apenas:

- nome conhecido do job;
- hash do ID de execução;
- quantidade de tentativas e horário;
- classe segura do erro e fingerprint SHA-256.

Payload, stack, mensagem, tenant, filial, usuário e entidade não são copiados.
Se a escrita na DLQ falhar, o job original permanece em `failed` na fila
principal e um evento `background_jobs_infrastructure_error` é emitido.

Não existe redrive automático. O único fluxo suportado é manual, protegido e
auditável:

1. corrigir a causa e provar a idempotência do job;
2. habilitar temporariamente `BACKGROUND_JOBS_REDRIVE_ENABLED=true` na API;
3. autenticar como superadmin vigente, com MFA/step-up válido e CSRF;
4. listar envelopes por `GET /api/platform/background-jobs/dead-letter?limit=50`;
5. enviar `POST /api/platform/background-jobs/dead-letter/:id/redrive` com:

```json
{
  "confirmation": "REDRIVE:<id-exato-da-DLQ>",
  "reason": "Causa corrigida e validação executada"
}
```

6. confirmar o processamento e voltar o kill switch para `false`.

O POST tem rate limit de cinco requisições por minuto. Um lock Redis evita dois
operadores tratando o mesmo envelope ao mesmo tempo. A auditoria durável
`background_job.redrive_requested` é gravada **antes** do enqueue; se o banco de
auditoria falhar, nada é reenfileirado. Depois do enqueue é gravada
`background_job.redrive_queued`; somente então o envelope sai da DLQ. O job de
destino usa ID determinístico para tornar retry do comando recuperável.

Nunca remova registros diretamente no Redis. Se uma etapa falhar, preserve o
envelope, investigue a auditoria e repita o procedimento manual somente depois
de saber se o job determinístico já está `waiting`, `active`, `completed` ou
`failed`.

### Dead-letter e redrive do outbox

O outbox preserva ordem por `tenantId + partitionKey`. Por isso um predecessor
em `DEAD_LETTER` bloqueia deliberadamente eventos posteriores da mesma partição;
ignorá-lo criaria reordenação silenciosa. Não existe redrive automático.

O fluxo suportado é fail-closed:

1. corrigir o broker/contrato e reconciliar se o evento já produziu efeito;
2. provar deduplicação do consumidor pelo `eventId`;
3. habilitar temporariamente `OUTBOX_REDRIVE_ENABLED=true` na API;
4. autenticar como superadmin vigente, com MFA/step-up válido e CSRF;
5. listar metadados seguros em `GET /api/platform/outbox/dead-letter?limit=50`;
6. enviar `POST /api/platform/outbox/dead-letter/:eventId/redrive`:

```json
{
  "tenantId": "<uuid-exato-do-tenant>",
  "confirmation": "REDRIVE:OUTBOX:<tenantId>:<eventId>",
  "reason": "Causa corrigida, efeito reconciliado e consumidor validado"
}
```

7. confirmar publicação/consumo, backlog da partição e auditoria
   `outbox.dead_letter_redriven`; então voltar o kill switch para `false`.

O comando tem limite de cinco por minuto. Um advisory lock serializa operadores,
e a auditoria, o CAS `DEAD_LETTER -> FAILED`, o reset de tentativas e a nova
disponibilidade confirmam na mesma transação. A resposta e a listagem nunca
expõem `payload`, `metadata` ou `partitionKey`. Não altere status por SQL ad hoc.

## Sinais operacionais

Logs estruturados disponíveis:

- `background_job_completed`;
- `background_job_retrying`;
- `background_job_exhausted`;
- `background_job_dead_lettered`;
- `background_job_redriven`;
- `background_jobs_observability_error`;
- `background_jobs_infrastructure_error`.

O endpoint Prometheus expõe, sem labels de tenant ou entidade:

- `restaurant_os_background_jobs_ready`;
- `restaurant_os_background_jobs_snapshot_age_seconds`;
- `restaurant_os_background_jobs_workers_active`;
- `restaurant_os_background_jobs_worker_heartbeat_age_seconds`;
- `restaurant_os_background_jobs_queue_jobs{state}`;
- `restaurant_os_background_jobs_oldest_pending_age_seconds`;
- `restaurant_os_background_jobs_processed_total{outcome}`;
- `restaurant_os_background_jobs_dead_letter_jobs`;
- `restaurant_os_background_jobs_scheduler_lag_seconds{job}`.

O valor de readiness é recalculado em cada scrape; um processo congelado não
continua saudável só porque publicou um snapshot antigo. `-1` representa valor
ainda não observado/aplicável nas métricas de idade e lag. Os únicos labels são
estados e nomes de jobs conhecidos no código, mantendo cardinalidade limitada.

Alertas mínimos recomendados:

- readiness em zero por duas coletas consecutivas;
- `workers_active < 1` em modo fila;
- snapshot mais velho que o limite configurado;
- DLQ maior que zero (acionamento imediato, sem redrive automático);
- idade da fila/lag crescendo por mais de duas janelas;
- falhas crescendo sem aumento correspondente de conclusões;
- duração de job próxima ao lease BullMQ.

### Diagnóstico por sintoma

| Sintoma                  | Interpretação                     | Primeira ação segura                                        |
| ------------------------ | --------------------------------- | ----------------------------------------------------------- |
| `state=down`             | probe Redis/BullMQ falhou         | verificar Redis, rede e logs sanitizados                    |
| `state=stale`            | API parou de atualizar o snapshot | verificar event loop/processo e polling                     |
| `activeWorkers=0`        | nenhum heartbeat válido           | restaurar worker; não habilitar timer inline em produção    |
| `deadLetterJobs>0`       | job esgotou retries               | corrigir causa, provar idempotência e usar o runbook manual |
| lag alto com worker vivo | job não conclui na janela         | inspecionar fila, locks, dependências e duração             |
| depth/idade crescentes   | capacidade menor que a entrada    | resolver falhas e só então escalar concorrência/réplicas    |

## Limitações conhecidas

- Redis deve ter persistência, autenticação, TLS e política de backup definidos
  na infraestrutura de produção.
- Os contadores BullMQ obedecem ao namespace e à retenção da fila; reset ou
  limpeza operacional do Redis cria uma nova baseline.
- O lag mede conclusão observada de scheduler, não a consistência semântica do
  read model. Checkpoints de projeção continuam sendo o sinal de domínio.
- Os monitores restantes ainda precisam ser migrados em ondas pequenas, após
  confirmar idempotência e efeito de retry de cada serviço.
