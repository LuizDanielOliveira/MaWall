# Background jobs — operação da Onda 2

## Escopo entregue

Esta primeira extração move dois ciclos críticos para BullMQ/Redis:

- `projection.catch-up`: atualiza todos os read models a partir do Event Store;
- `deadline.scan`: detecta prazos operacionais vencidos.

Os demais timers (outbox, carga operacional, alert engine e monitores da
Sinapse) continuam na API nesta fatia. O entrypoint do worker os desliga para
não criar uma segunda cópia acidental. O autopilot continua com default
`AUTOPILOT_ENABLED=false` e esta mudança não altera seu gate.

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
para os mesmos dois agendamentos em vez de criar cópias.

Cada job tem duas barreiras de concorrência:

- lease/lock do BullMQ durante a execução;
- `pg_try_advisory_xact_lock` por tipo de job, liberado automaticamente quando
  a transação termina ou o processo morre.

Se dois ciclos do mesmo tipo se sobrepuserem, o segundo é coalescido. A
idempotência de domínio continua apoiada nos checkpoints transacionais das
projeções e no `UPDATE ... WHERE status=PENDING` dos deadlines.

## Configuração

| Variável | Default | Uso |
| --- | ---: | --- |
| `BACKGROUND_JOBS_MODE` | `auto` | `auto`, `queue`, `inline` ou `off` |
| `BACKGROUND_JOBS_ROLE` | `auto` | `api`, `worker` ou `all` |
| `BACKGROUND_JOBS_QUEUE_PREFIX` | `restaurant-os` | namespace Redis sem dados de tenant |
| `BACKGROUND_JOBS_CONCURRENCY` | `1` | concorrência do worker, máximo 16 |
| `BACKGROUND_JOBS_ATTEMPTS` | `5` | tentativas antes da DLQ |
| `BACKGROUND_JOBS_BACKOFF_MS` | `1000` | base do backoff exponencial |
| `BACKGROUND_JOBS_LOCK_DURATION_MS` | `120000` | lease BullMQ |
| `BACKGROUND_JOBS_LEASE_TIMEOUT_MS` | `300000` | timeout do advisory lock/transação |
| `PROJECTIONS_SCHEDULER_INTERVAL_MS` | `2000` | intervalo da projeção |
| `DEADLINE_MONITOR_INTERVAL_MS` | `5000` | intervalo dos deadlines |

Em `auto`, uma `REDIS_URL` configurada ativa a fila. Sem `REDIS_URL`, somente
development/test usa o timer legado. Produção sem Redis fica em `off` e emite
alerta explícito; nunca volta silenciosamente para `setInterval` dentro da API.
Definir `BACKGROUND_JOBS_MODE=queue` permite usar `REDIS_HOST`/`REDIS_PORT`.

O worker requer `maxRetriesPerRequest=null`, enquanto o producer falha rápido.
Uma indisponibilidade do Redis não derruba a API HTTP: os jobs param, o status
fica `down` e a operação deve restaurar o Redis/worker com prioridade.

## Deploy e rollout

1. Subir Redis persistente e configurar `REDIS_URL` com TLS quando oferecido.
2. Publicar a API com `BACKGROUND_JOBS_MODE=queue` e papel `api`.
3. Confirmar que `producer.state=up` e `schedulersSyncedAt` foi preenchido.
4. Subir pelo menos um worker com `pnpm --filter api start:worker`.
5. Confirmar `worker.state=up` nos logs do processo worker.
6. Observar catch-up de projeções e deadlines antes de aumentar réplicas.

O endpoint `GET /api/health/background-jobs` não expõe URL, credencial,
payload, tenant ou IDs de entidades. Na API ele mostra o producer; no processo
worker o mesmo estado aparece nos logs estruturados.

Para desenvolvimento com fila real:

```powershell
$env:BACKGROUND_JOBS_MODE='queue'
pnpm --filter api start:dev
pnpm --filter api start:worker:dev
```

Sem essa variável e sem `REDIS_URL`, o desenvolvimento mantém os timers locais
para não bloquear o fluxo de trabalho.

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

Não existe re-drive automático nesta fatia. Antes de reprocessar manualmente,
a causa deve ser corrigida e a idempotência confirmada. Remover ou reenfileirar
DLQ sem essa revisão pode mascarar inconsistência operacional.

## Sinais operacionais

Logs estruturados disponíveis:

- `background_job_completed`;
- `background_job_retrying`;
- `background_job_exhausted`;
- `background_job_dead_lettered`;
- `background_jobs_infrastructure_error`.

BullMQ coleta métricas por minuto no worker, limitadas a 24 horas. A próxima
fatia deve exportá-las por réplica para Prometheus/OTel e criar alertas para:

- producer/worker `down`;
- nenhum job concluído dentro de duas janelas esperadas;
- fila `failed` ou DLQ crescendo;
- duração próxima ao lease;
- lag do checkpoint de projeção.

## Limitações conhecidas

- O status HTTP da API não prova que existe um worker vivo; é necessário um
  heartbeat distribuído ou métrica externa na próxima fatia.
- Não há painel ou comando seguro de re-drive da DLQ.
- Redis deve ter persistência, autenticação, TLS e política de backup definidos
  na infraestrutura de produção.
- Os monitores restantes ainda precisam ser migrados em ondas pequenas, após
  confirmar idempotência e efeito de retry de cada serviço.
