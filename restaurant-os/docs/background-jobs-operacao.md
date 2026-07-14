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

A Inbox transacional é uma fronteira de consumo, não um quarto job BullMQ. Ela
está disponível para consumers Kafka, mas ainda não existe um consumer produtivo
implantado. Os dois consumers atuais são processos filhos exclusivos da prova
automatizada.

## Topologia

Em produção devem existir pelo menos dois processos do mesmo artefato:

1. API: `node dist/main`, com `BACKGROUND_JOBS_ROLE=api`;
2. worker: `node dist/worker`, que fixa o papel `worker` antes do bootstrap.

Essa topologia continua outbound-only. A Onda 2C deve atribuir ownership
exclusivo aos timers restantes e adicionar um processo consumer Kafka
produtivo; não reutilize o processo de prova como entrypoint operacional.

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

## Inbox transacional

`InboxService.process()` serializa todas as réplicas com advisory lock
transacional por `consumer/eventId`. O recibo armazena somente `tenantId`,
`branchId`, `consumer`, `eventId`, hash SHA-256 do envelope e timestamps. A
unique global de `consumer/eventId` impede reutilizar o ID em outro tenant; FKs
de tenant e filial falham fechado antes do efeito.

Na primeira entrega, a Inbox cria o recibo antes do handler, executa o handler
com o mesmo `TransactionClient` e só então finaliza `processedAt` usando
`clock_timestamp()`. Falha em qualquer etapa reverte recibo e efeito. Uma
redelivery do mesmo envelope retorna `duplicate` sem executar o handler; o mesmo
ID com tenant ou conteúdo divergente retorna conflito.

Payload e metadata participam apenas do hash e são rejeitados acima de 64 níveis,
10.000 nós ou 1 MiB em UTF-8. O recibo minimizado segue política
`ARCHIVE_ONLY` por 1.825 dias; purge permanece proibido até o horizonte de replay
e o restore serem provados.

Essa barreira fornece “effectively-once” apenas para a mesma linha do outbox e
efeitos gravados pelo handler na mesma transação PostgreSQL. O handler não pode
fazer HTTP, e-mail ou outro efeito externo direto; deve criar um novo outbox na
transação. Kafka continua `at-least-once`, sends em voo não são canceláveis e o
`eventId` ainda é o ID da linha atual do outbox, sem identidade estável já
provada para replay histórico.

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
| `OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS`      |          `5000` | teto SQL crítico; faixa permitida 1000–30000 ms   |
| `OUTBOX_QUARANTINE_HEARTBEAT_MS`             |         `20000` | frequência singleflight da quarentena distribuída |
| `OUTBOX_QUARANTINE_TTL_MS`                   |        `120000` | expiração após o processo afetado parar           |
| `OUTBOX_MAX_ATTEMPTS`                       |            `10` | tentativas antes de `DEAD_LETTER`                 |
| `OUTBOX_RETRY_BASE_MS`                      |          `1000` | base do backoff do relay                          |
| `OUTBOX_RETRY_MAX_MS`                       |         `60000` | teto do backoff do relay                          |
| `OUTBOX_OBSERVABILITY_INTERVAL_MS`           |         `10000` | intervalo do snapshot operacional do outbox       |
| `OUTBOX_SNAPSHOT_MAX_AGE_MS`                 |         `30000` | frescor máximo aceito pelo health operacional     |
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
para esconder instabilidade: ajuste intervalos e alertas em conjunto. O
heartbeat da quarentena também precisa caber mais de três vezes no seu TTL.

Lease, claim, falha/quarentena e heartbeat não podem esperar o PostgreSQL sem
limite. Cada transação crítica aplica
`set_config('statement_timeout', '<n>ms', true)`, usa `timeout` e `maxWait`
finitos no Prisma e mantém um deadline externo como última barreira. O default
é 5 segundos e o schema aceita de 1.000 a 30.000 ms. Dimensione intervalos de
heartbeat, lease e TTL para acomodar esse orçamento validado; reduzir uma janela
sem recalcular as demais pode transformar contenção transitória em expiração ou
quarentena prematura. Se a operação subjacente rejeitar depois do deadline, o
helper ainda observa essa rejeição para não gerar `unhandledRejection` no
processo. A prova de integração executa `pg_sleep(10)`, espera o cancelamento
server-side e reutiliza a conexão em seguida, validando que a configuração local
da transação não vaza para o pool.

No corte local consolidado, build, typecheck e lint ficaram verdes; a matriz
registrou 116 suítes/586 testes unitários, 9/35 de integração, 1/1 E2E e 44
migrations aplicadas em schemas descartáveis. Isso ainda não substitui a
execução remota nem a homologação operacional.

O schema reserva um orçamento inicial para o publish Kafka:
`requestTimeout * (retries + 1) + retryMax * retries + 5s`. Durante um publish
longo, o relay renova `lockedAt` por CAS a cada `OUTBOX_LOCK_HEARTBEAT_MS`; o
intervalo precisa caber mais de três vezes no lease. Isso cobre retries internos
que não fazem parte do orçamento configurado. A entrega continua `at-least-once`
e todo consumidor deve deduplicar pelo `eventId`.

`OUTBOX_PUBLISH_MAX_WAIT_MS` é o limite absoluto. Ao atingi-lo, o relay para de
renovar a lease e, na mesma transação PostgreSQL, grava a quarentena inicial e
aplica por CAS a política de retry/dead-letter. O heartbeat posterior é
singleflight. Todas as réplicas consultam a quarentena antes do ciclo e a
revalidam dentro do claim; enquanto ela estiver ativa, o ciclo retorna
`paused=publisher_quarantined` sem reivindicar eventos.

A quarentena não cancela o `send` Kafka já em voo. O processo afetado precisa
ser reciclado de forma controlada; quando seu heartbeat parar, as demais
réplicas aguardam o TTL expirar antes de reabrir o relay. Um send que conclua
tarde ainda pode duplicar a entrega, por isso reconcilie o destino antes do
restart e mantenha a Inbox. Registros expirados não têm cleanup automático
nesta fatia e nunca devem ser apagados por SQL ad hoc durante incidente.

## Shutdown limitado da API e do worker

API e worker tratam `SIGTERM`/`SIGINT` com a mesma Promise idempotente e um
watchdog global padrão de 30 segundos. `application.close()` recebe dois terços
desse orçamento; o flush de telemetria recebe o terço restante. Se uma etapa
expirar, seu timer local é encerrado, mas o watchdog global permanece
referenciado: no limite ele define código de saída 1 e chama `exit(1)`, impedindo
que socket, query ou exporter travado mantenha o container vivo indefinidamente.

O race não cancela a Promise subjacente. Por isso toda rejeição posterior ao
deadline continua observada e não se converte em `unhandledRejection`. Durante
`application.close()`, `PrismaService` tenta `$disconnect()` e, em `finally`,
sempre tenta `pgPool.end()`; se o driver permanecer travado, o watchdog ainda é
a barreira final. O teste focado comprovou ordem, idempotência, timeout, saída
forçada e rejeição tardia sem evento não tratado.

O grace period do orquestrador deve exceder o watchdog de 30 segundos; essa
coordenação ainda precisa ser observada no Railway/homologação. Saída forçada
pode descartar requests ou spans ainda em voo, portanto investigue o evento
sanitizado `api.shutdown.forced` ou `worker.shutdown.forced` antes do próximo
rollout.

## Deploy e rollout

1. Subir Redis persistente e configurar `REDIS_URL` com TLS quando oferecido.
2. Publicar a API com `BACKGROUND_JOBS_MODE=queue` e papel `api`.
3. Confirmar que `producer.state=up` e `schedulersSyncedAt` foi preenchido.
4. Subir pelo menos um worker com `pnpm --filter api start:worker`.
5. Confirmar `operational.activeWorkers >= 1` e `ready=true` na API.
6. Quando Kafka estiver ativo, confirmar HTTP 200 em
   `GET /api/health/operations/outbox` e quarentena zero.
7. Observar catch-up de projeções, deadlines e, quando habilitado, outbox antes
   de aumentar réplicas.

O endpoint `GET /api/health/background-jobs` não expõe URL, credencial,
payload, tenant ou IDs de entidades. Em modo `queue`, responde HTTP 200 apenas
quando o producer local e o snapshot operacional distribuído estão saudáveis;
caso contrário, responde 503 e continua retornando o corpo sanitizado para
diagnóstico. O fallback `inline` local e um `off` explicitamente solicitado
respondem 200 como `not-applicable`. Produção sem Redis ou com tentativa de
`inline` bloqueada responde 503, pois não é um desligamento operacional
intencional.

`GET /api/health/ready` continua verificando somente PostgreSQL. Essa separação
impede que uma falha do broker retire a API HTTP de serviço. A saúde operacional
do relay pertence a `GET /api/health/operations/outbox`, que força um refresh,
tem timeout próprio e responde 503 quando o snapshot está ausente/antigo, há
dead-letter, lease expirada ou publisher em quarentena.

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

### Prova outbox → Kafka → Inbox

Com Redpanda disponível em loopback e o build atualizado:

```powershell
pnpm test:outbox-kafka:process
```

A prova corrigida cria schema, tópico e consumer groups aleatórios. Ela valida
falha → retry → `PUBLISHED`, consulta o watermark e exige `low=0`/`high=1`, isto
é, um único record no tópico. O Child A consome, confirma recibo e efeito no
PostgreSQL e termina abruptamente sem commit do offset. O Child B recebe a mesma
linha, obtém `duplicate`, executa zero handlers e confirma o offset. Ao final
existem exatamente um recibo e um efeito e o payload sentinela não aparece nas
saídas.

Todos os awaits de broker e cleanup são limitados por timeout; relay, children,
consumer groups, tópico e schema são encerrados/removidos em `finally`. A prova
exige Kafka sem TLS apenas em hosts allowlisted locais e falha fechado se TLS
for solicitado. Ela não comprova multi-broker, rebalanceamento, crash do relay
depois do send, send que conclui tarde ou um consumer de domínio produtivo.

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

### Quarentena do publisher

Quando `restaurant_os_outbox_quarantined_publishers > 0` ou o health operacional
retornar `publisher_quarantined`:

1. trate o resultado do send como ambíguo e suspenda redrive/deploy concorrente;
2. preserve outbox, quarentena, auditoria e logs sanitizados;
3. reconcilie no broker/consumer se o evento produziu efeito, usando somente IDs
   técnicos autorizados;
4. recicle o processo afetado para encerrar producer e sockets; a quarentena
   continuará ativa até o heartbeat parar e o TTL expirar;
5. confirme quarentena zero, health operacional 200, backlog convergente e
   ausência de duplicação antes de retomar.

Não remova a linha por SQL e não force sua expiração. A tabela não possui cleanup
de registros expirados nesta onda; isso é dívida de lifecycle, não motivo para
alteração manual durante incidente.

## Sinais operacionais

Logs estruturados disponíveis:

- `background_job_completed`;
- `background_job_retrying`;
- `background_job_exhausted`;
- `background_job_dead_lettered`;
- `background_job_redriven`;
- `background_jobs_observability_error`;
- `background_jobs_infrastructure_error`;
- `outbox_publish_wait_expired`;
- `outbox_quarantine_heartbeat_failed`;
- `inbox_envelope_conflict`.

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

O snapshot do outbox expõe:

- `restaurant_os_outbox_enabled`;
- `restaurant_os_outbox_ready`;
- `restaurant_os_outbox_snapshot_age_seconds`;
- `restaurant_os_outbox_events{status}`;
- `restaurant_os_outbox_oldest_unpublished_age_seconds`;
- `restaurant_os_outbox_stale_processing_events`;
- `restaurant_os_outbox_quarantined_publishers`.

A Inbox expõe contagem e duração por `consumer/outcome`:

- `restaurant_os_inbox_deliveries_total`;
- `restaurant_os_inbox_processing_duration_seconds_sum`;
- `restaurant_os_inbox_processing_duration_seconds_count`.

Essas métricas da Inbox são in-memory. No estado atual elas vivem no processo
consumer do harness, que não oferece endpoint Prometheus coletado; não as trate
como monitoramento produtivo até a Onda 2C implantar e raspar o consumer real.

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
- duração de job próxima ao lease BullMQ;
- outbox not-ready, dead-letter ou lease `PROCESSING` vencida;
- backlog do outbox acima da janela e publisher em quarentena.

### Diagnóstico por sintoma

| Sintoma | Interpretação | Primeira ação segura |
| --- | --- | --- |
| `state=down` | probe Redis/BullMQ falhou | verificar Redis, rede e logs sanitizados |
| `state=stale` | API parou de atualizar o snapshot | verificar event loop/processo e polling |
| `activeWorkers=0` | nenhum heartbeat válido | restaurar worker; não habilitar timer inline em produção |
| `deadLetterJobs>0` | job esgotou retries | corrigir causa, provar idempotência e usar o runbook manual |
| lag alto com worker vivo | job não conclui na janela | inspecionar fila, locks, dependências e duração |
| depth/idade crescentes | capacidade menor que a entrada | resolver falhas e só então escalar concorrência/réplicas |
| `publisher_quarantined` | timeout Kafka com resultado ambíguo | reconciliar, reciclar processo e aguardar TTL |
| outbox snapshot stale | probe operacional perdeu frescor | verificar API, PostgreSQL e polling; não relaxar health |
| Inbox `conflict` | mesmo ID com envelope divergente | bloquear offset e investigar identidade/replay |

## Limitações conhecidas

- Redis deve ter persistência, autenticação, TLS e política de backup definidos
  na infraestrutura de produção.
- Os contadores BullMQ obedecem ao namespace e à retenção da fila; reset ou
  limpeza operacional do Redis cria uma nova baseline.
- O lag mede conclusão observada de scheduler, não a consistência semântica do
  read model. Checkpoints de projeção continuam sendo o sinal de domínio.
- Os monitores restantes ainda precisam ser migrados em ondas pequenas, após
  confirmar idempotência e efeito de retry de cada serviço.
- Ainda não existe consumer Kafka produtivo; Inbox e commit manual de offset
  foram exercitados somente pelos children da prova.
- Broker único não cobre multi-broker, failover, rebalanceamento, crash do relay
  depois do send nem send que conclui tarde.
- A quarentena pausa novos ciclos, mas não cancela sends em voo e não remove
  automaticamente registros expirados.
- O watchdog de shutdown foi provado em teste focado, mas o grace period real do
  orquestrador e o comportamento sob drenagem de tráfego ainda não foram
  observados em homologação.
- O ID atual do evento de integração é o ID da linha do outbox; replay histórico
  requer uma identidade estável antes de poder reutilizar a garantia da Inbox.
