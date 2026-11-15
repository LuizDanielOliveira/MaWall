# Background jobs — operação do control plane

## Escopo entregue

O registro contém onze definições de job. Dez são executáveis neste corte:

- `projection.catch-up`: atualiza todos os read models a partir do Event Store;
- `deadline.scan`: detecta prazos operacionais vencidos;
- `operational-load.capture`: captura o risco operacional por filial;
- `operational-alerts.scan`: verifica alertas operacionais e transições
  automáticas vencidas;
- `outbox.relay`: publica no Kafka os eventos já persistidos no outbox;
- `webhook.delivery`: entrega webhooks assinados e recuperáveis;
- `integration.sync`: processa sincronizações PDV/fiscal pendentes;
- `sinapse.pattern.refresh`: executa o ciclo completo de padrões por filial;
- `sinapse.outcome.evaluate`: avalia outcomes maduros e recupera ações órfãs;
- `sinapse.consolidation.run`: consolida memória e hipóteses por filial;
- `kitchen.ready-overdue.scan` (pronto pelo tempo, 15/11/2026): avisa na
  Central o pedido que passou do prazo sem ninguém confirmar o pronto, e fecha
  o aviso quando ele fica pronto. Nunca escreve status (ver a seção
  "Vigia do pronto vencido").

`sinapse.initiative.scan` é a nona definição. Ela está apenas catalogada para
reservar identidade, prioridade e telemetria: o processor recusa sua execução,
o preflight de produção bloqueia o rollout e o segundo gate
`INITIATIVE_ROLLOUT_ENABLED` nasce em `false`.

O relay só é agendado quando Kafka está configurado e o kill switch do outbox
permite. Sem Kafka, ele não participa do cálculo de lag/readiness. Em produção,
API e worker de produção não mantêm timers globais de carga, alertas ou Sinapse:
a API registra os schedulers estáveis e o worker executa os jobs. O fallback com
timers inline existe somente em development/test sem Redis. Em modo fila,
Pattern, Outcome e Consolidation só são agendados com flag explicitamente
`true`; `auto` não os liga implicitamente. O autopilot continua com default
`AUTOPILOT_ENABLED=false` e esta mudança não altera seu gate.

A Inbox transacional é uma fronteira de consumo, não um job BullMQ adicional. O
entrypoint produtivo existe em `node dist/worker.js --profile=kafka-consumer` e
confirma o offset somente depois do recibo PostgreSQL e do efeito Redis. Esse
processo ainda precisa ser promovido no Railway com broker, topics e DLQ reais;
implementação local não é evidência de implantação.

## Topologia

O control plane completo usa cinco processos do mesmo artefato:

1. API: `node dist/main`, com `BACKGROUND_JOBS_ROLE=api`;
2. worker crítico: `node dist/worker.js --profile=critical`;
3. worker outbound: `node dist/worker.js --profile=outbound`;
4. worker analítico: `node dist/worker.js --profile=analytics`;
5. consumer Kafka: `node dist/worker.js --profile=kafka-consumer`.

`BACKGROUND_JOBS_TOPOLOGY=legacy` continua sendo o default seguro para rollback.
A migração para `lanes` é opt-in e segue a ordem documentada em
`deploy/railway/ONDA3_CONTROL_PLANE.md`. Initiative e Autopilot permanecem
bloqueados; essa separação operacional não amplia autonomia da IA.

O entrypoint usa uma fronteira de importação dinâmica: papel, modo e timers são
fixados antes de `AppModule` ser carregado. Isso é uma invariante funcional,
porque `ConfigModule.forRoot()` avalia o ambiente durante a carga do módulo.
Um teste dedicado verifica essa ordem e o build deve preservar o `import` de
`app.module.js` somente depois de `configureWorkerEnvironment()`.

A API registra os schedulers no Redis. O worker consome a fila. O
`upsertJobScheduler` usa IDs estáveis, portanto várias réplicas da API convergem
para os mesmos agendamentos habilitados em vez de criar cópias.

Em `topology=lanes`, a fila crítica recebe projeções, deadlines e alertas; a
outbound recebe outbox, webhooks e sync de integrações; a analytics recebe carga
e ciclos Sinapse. Cada lane mantém prioridades explícitas dentro da própria
fila, mas não disputa slots com as demais. O critical também pode drenar a fila
legada durante a transição. Ownership ausente ou inválido falha fechado e não
inicia consumer. Concorrências iniciais são `4`, `2` e `1`, respectivamente.

Projeções, deadlines, carga, alertas, Pattern, Outcome e Consolidation têm duas
barreiras de concorrência:

- lease/lock do BullMQ durante a execução;
- lease PostgreSQL durável por tipo de job, com `ownerToken`, heartbeat, expiração
  e fencing token monotônico. O CAS impede um dono antigo de renovar ou liberar
  a lease recuperada por outra réplica sem manter uma conexão/transação ociosa.

Se dois ciclos do mesmo tipo se sobrepuserem, o segundo é coalescido. Para os
ciclos Sinapse com watermark, uma reentrada do mesmo job após stall/crash espera
de forma limitada a lease fantasma expirar; se não conseguir adquiri-la, lança
erro recuperável em vez de concluir falsamente. O watermark de slot é monotônico
e impede um retry antigo de sobrescrever a conclusão de um slot mais novo. Isso
não é exactly-once: o contexto cercado acompanha as escritas PostgreSQL dos
handlers extraídos, mas publicação realtime e outros efeitos externos não
compartilham a mesma transação. A idempotência de domínio continua apoiada nos
checkpoints transacionais das projeções e no
`UPDATE ... WHERE status=PENDING` dos deadlines. Carga e alertas também
revalidam seus kill switches no processador, portanto desabilitar a função entre
o agendamento e a execução impede o efeito do job já enfileirado.

No BullMQ 5.78, a identidade do scheduler recorrente está em
`job.repeatJobKey`. Para schedulers `{ every }`, o Lua não persiste
`opts.prevMillis`: o instante lógico é o epoch no sufixo do ID canônico
`repeat:<schedulerId>:<epoch>`. Como `schedulerId` pode conter `:`, o worker
primeiro calcula o prefixo exato `repeat:${schedulerId}:` e só então aceita um
sufixo decimal canônico, seguro e positivo. No contrato de dados v2,
`data.schedulerId` deve ser exatamente igual a `job.repeatJobKey`, e o
`job.name` deve corresponder à definição registrada para esse scheduler. Quando
`opts.prevMillis` existir, como em schedulers cron, ele é somente um cross-check
obrigatório e deve ser igual ao epoch extraído. Ausência, divergência ou formato
ambíguo falham fechado. `job.timestamp` é horário de enqueue e nunca é usado
como slot de scheduler v2. O formato v1 permanece apenas para compatibilidade de
jobs não temporais; redrives manuais v1 de jobs baseados em slot são recusados.
Novos schedulers escrevem v2.

Retry da mesma execução reutiliza esse instante em vez de observar um novo
relógio. Para carga, o ID do snapshot é um SHA-256 determinístico de tenant,
filial e instante agendado. Um advisory lock transacional serializa a filial;
retry idêntico retorna `deduplicated` e uma execução antiga que chega depois de
um snapshot mais novo retorna `superseded`. Snapshot e eventual
`overload.detected` são confirmados na mesma transação.

Alertas aplicam compare-and-set por tenant, filial, entidade e estado esperado
antes de marcar reserva como `NO_SHOW` ou espera como `EXPIRED`. A alteração e a
auditoria durável são atômicas; falha na auditoria reverte a transição. Falhas
parciais são agregadas e lançadas no modo worker para acionar retry/DLQ, em vez
de produzir uma conclusão verde incompleta. Um watermark durável por filial
avança antes dos efeitos e só confirma ao final: T1 falha, T2 conclui e o retry
de T1 retorna `superseded` sem recriar nem resolver alertas. Um índice parcial
único e tratamento de `P2002` fecham a corrida de criação do mesmo alerta ativo.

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

| Variável                                    |         Default | Uso                                                                 |
| ------------------------------------------- | --------------: | ------------------------------------------------------------------- |
| `BACKGROUND_JOBS_MODE`                      |          `auto` | `auto`, `queue`, `inline` ou `off`                                  |
| `BACKGROUND_JOBS_ROLE`                      |          `auto` | `api`, `worker` ou `all`                                            |
| `BACKGROUND_JOBS_QUEUE_PREFIX`              | `restaurant-os` | namespace Redis sem dados de tenant                                 |
| `BACKGROUND_JOBS_CONCURRENCY`               |             `3` | worker: mínimo 3, máximo 16 e duas conexões livres                  |
| `BACKGROUND_JOBS_ATTEMPTS`                  |             `5` | tentativas antes da DLQ                                             |
| `BACKGROUND_JOBS_BACKOFF_MS`                |          `1000` | base do backoff exponencial                                         |
| `BACKGROUND_JOBS_LOCK_DURATION_MS`          |        `120000` | lease BullMQ                                                        |
| `GRACEFUL_SHUTDOWN_TIMEOUT_MS`              |      _derivado_ | total do shutdown; vazio = 3 s + lock + 10 s no worker, 30 s na API |
| `BACKGROUND_JOBS_LEASE_TIMEOUT_MS`          |        `300000` | TTL renovável da lease PostgreSQL durável                           |
| `BACKGROUND_JOBS_HEARTBEAT_INTERVAL_MS`     |          `5000` | frequência do heartbeat distribuído                                 |
| `BACKGROUND_JOBS_HEARTBEAT_TTL_MS`          |         `15000` | expiração de worker sem heartbeat                                   |
| `BACKGROUND_JOBS_OBSERVABILITY_INTERVAL_MS` |          `5000` | frequência do probe BullMQ                                          |
| `BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS`       |         `15000` | idade máxima do último probe válido                                 |
| `BACKGROUND_JOBS_MAX_LAG_MULTIPLIER`        |             `3` | janelas sem conclusão antes de falhar readiness                     |
| `BACKGROUND_JOBS_REDRIVE_ENABLED`           |         `false` | kill switch do redrive manual                                       |
| `BACKGROUND_JOBS_DISCARD_ENABLED`           |         `false` | kill switch da resolução sem replay                                 |
| `PROJECTIONS_SCHEDULER_INTERVAL_MS`         |          `2000` | intervalo da projeção                                               |
| `DEADLINE_MONITOR_INTERVAL_MS`              |          `5000` | intervalo dos deadlines                                             |
| `LOAD_MONITOR_ENABLED`                      |          `auto` | kill switch da captura de carga                                     |
| `LOAD_MONITOR_INTERVAL_MS`                  |         `15000` | intervalo da captura de carga                                       |
| `ALERTS_ENGINE_ENABLED`                     |          `auto` | kill switch da varredura de alertas                                 |
| `ALERTS_ENGINE_INTERVAL_MS`                 |         `60000` | intervalo da varredura de alertas                                   |
| `READY_OVERDUE_SCAN_ENABLED`                |          `auto` | kill switch do vigia do pronto vencido (`false` desliga)            |
| `READY_OVERDUE_SCAN_INTERVAL_MS`            |         `30000` | intervalo do vigia do pronto vencido (10 s a 5 min)                 |
| `PATTERN_MONITOR_ENABLED`                   |          `auto` | fila: agenda somente quando explicitamente `true`                   |
| `PATTERN_MONITOR_INTERVAL_MS`               |       `1800000` | intervalo do ciclo de padrões                                       |
| `OUTCOME_MONITOR_ENABLED`                   |          `auto` | fila: agenda somente quando explicitamente `true`                   |
| `OUTCOME_MONITOR_INTERVAL_MS`               |        `300000` | intervalo de outcomes e recuperação                                 |
| `CONSOLIDATION_MONITOR_ENABLED`             |          `auto` | fila: agenda somente quando explicitamente `true`                   |
| `CONSOLIDATION_INTERVAL_MS`                 |      `21600000` | intervalo da consolidação                                           |
| `INITIATIVE_MONITOR_ENABLED`                |          `auto` | gate de catálogo; não habilitar neste corte                         |
| `INITIATIVE_ROLLOUT_ENABLED`                |         `false` | segundo gate, bloqueado em produção                                 |
| `INITIATIVE_INTERVAL_MS`                    |        `600000` | intervalo reservado, sem execução neste corte                       |
| `OUTBOX_RELAY_INTERVAL_MS`                  |          `1000` | intervalo do relay quando Kafka está ativo                          |
| `OUTBOX_LOCK_TIMEOUT_MS`                    |        `120000` | prazo para recuperar lease sem heartbeat                            |
| `OUTBOX_LOCK_HEARTBEAT_MS`                  |         `20000` | renovação CAS durante publish Kafka longo                           |
| `OUTBOX_PUBLISH_MAX_WAIT_MS`                |        `300000` | teto absoluto de espera; nunca renova para sempre                   |
| `OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS`      |          `5000` | teto SQL crítico; faixa permitida 1000–30000 ms                     |
| `OUTBOX_QUARANTINE_HEARTBEAT_MS`            |         `20000` | frequência singleflight da quarentena distribuída                   |
| `OUTBOX_QUARANTINE_TTL_MS`                  |        `120000` | expiração após o processo afetado parar                             |
| `OUTBOX_MAX_ATTEMPTS`                       |            `10` | tentativas antes de `DEAD_LETTER`                                   |
| `OUTBOX_RETRY_BASE_MS`                      |          `1000` | base do backoff do relay                                            |
| `OUTBOX_RETRY_MAX_MS`                       |         `60000` | teto do backoff do relay                                            |
| `OUTBOX_OBSERVABILITY_INTERVAL_MS`          |         `10000` | intervalo do snapshot operacional do outbox                         |
| `OUTBOX_SNAPSHOT_MAX_AGE_MS`                |         `30000` | frescor máximo aceito pelo health operacional                       |
| `OUTBOX_REDRIVE_ENABLED`                    |         `false` | kill switch do redrive manual do outbox                             |
| `KAFKA_REQUEST_TIMEOUT_MS`                  |         `15000` | timeout de cada request Kafka                                       |
| `KAFKA_RETRY_INITIAL_MS`                    |           `300` | espera inicial do retry Kafka                                       |
| `KAFKA_RETRY_MAX_MS`                        |          `3000` | teto de espera entre retries Kafka                                  |
| `KAFKA_RETRY_COUNT`                         |             `5` | retries internos por publish                                        |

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
No papel `worker`/`all` em modo `queue`, o schema também exige concorrência de
pelo menos `3` e no máximo `DATABASE_POOL_SIZE - 2`. As duas conexões reservadas
mantêm margem para heartbeat, health e operações de controle; um worker com o
default requer pool de pelo menos `5`.

Lease, claim, falha/quarentena e heartbeat não podem esperar o PostgreSQL sem
limite. A lease de background não mantém transação durante o handler; seu
heartbeat usa queries CAS curtas. Cada transação crítica de domínio aplica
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

No corte local consolidado da Onda 2C.3, lint, typecheck e build ficaram verdes.
A matriz registrou 137 suítes/735 testes unitários, 16 suítes/66 testes de
integração, 2 suítes/6 testes E2E, 8/8 contratos frontend e 51 migrations
aplicadas em schemas descartáveis. A prova multiprocesso API ↔ worker também
integra o gate aprovado do corte. Essa evidência do segundo candidato ainda não
tocou produção e não substitui execução remota observada nem homologação
operacional.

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
watchdog global. O orçamento é dividido em três etapas sequenciais, e a soma é
sempre o total:

1. **Drenagem (3 s)** — o processo marca `draining` e `/health/ready` (API e
   health server do worker) passa a responder `503 {status: "draining"}` com o
   socket ainda aberto. É a janela em que o balanceador observa a recusa e para
   de rotear tráfego novo; as requisições em voo terminam. `/health/live`
   continua 200: o processo está vivo, só está saindo.
2. **`application.close()`** — recebe o que sobra do total depois da drenagem
   e da reserva de flush.
3. **Flush de telemetria** — reserva de até 10 s (um terço do total quando o
   total é menor).

O total é derivado do papel do processo (`telemetry/graceful-shutdown.ts`):

| Processo                           | Orçamento total                                                 | `drainingSeconds` |
| ---------------------------------- | --------------------------------------------------------------- | ----------------: |
| API                                | 30 s                                                            |              45 s |
| worker critical/outbound/analytics | 3 s + `BACKGROUND_JOBS_LOCK_DURATION_MS` (120 s) + 10 s = 133 s |             150 s |
| kafka-consumer (jobs `off`)        | 30 s                                                            |              60 s |

Por que o worker é diferente: `worker.close()` do BullMQ espera o job ativo
terminar, e um job tem legitimamente até `lockDuration` (120 s). Até
02/09/2026 o worker recebia o mesmo orçamento da API (30 s, 20 s para
`close()`): um deploy durante uma consolidação matava o processo com `exit(1)`
e o lock ainda válido — o BullMQ só recuperava o job quando o lock expirava e,
com `maxStalledCount: 1`, uma segunda interrupção o mandava para a DLQ. Agora a
etapa de `close()` do worker recebe exatamente o lock, e
`scripts/check-deploy-contract.mjs` reprova se o default do lock, o espelho no
código de shutdown e o `drainingSeconds` dos manifestos divergirem.
`GRACEFUL_SHUTDOWN_TIMEOUT_MS` sobrepõe o total quando definido — e então é
responsabilidade de quem define mantê-lo abaixo do `drainingSeconds`.

Se uma etapa expirar, seu timer local é encerrado, mas o watchdog global
permanece referenciado: no limite ele define código de saída 1 e chama
`exit(1)`, impedindo que socket, query ou exporter travado mantenha o container
vivo indefinidamente. O race não cancela a Promise subjacente; toda rejeição
posterior ao deadline continua observada e não se converte em
`unhandledRejection`. Durante `application.close()`, `PrismaService` tenta
`$disconnect()` e, em `finally`, sempre tenta `pgPool.end()`. Saída forçada pode
descartar requests, jobs ou spans em voo, portanto investigue o evento
sanitizado `api.shutdown.forced` ou `worker.shutdown.forced` antes do próximo
rollout.

## Deploy e rollout

1. Se o banco ainda não passou pelo catálogo `strict`, manter em `false` as seis
   flags de writers durante a janela de migration:
   `PATTERN_MONITOR_ENABLED`, `CONSOLIDATION_MONITOR_ENABLED`,
   `OUTCOME_MONITOR_ENABLED`, `INITIATIVE_MONITOR_ENABLED`,
   `ALERTS_ENGINE_ENABLED` e `DEADLINE_MONITOR_ENABLED`.
2. Nesse cenário legado/parcial, aplicar essas variáveis como uma mudança
   separada e aguardar as instâncias
   atuais de API/worker reiniciarem com os writers desligados; só então enviar
   o commit com as migrations. O preflight do artefato novo não consegue
   inspecionar o ambiente já carregado por uma réplica antiga.
3. Subir Redis persistente e configurar `REDIS_URL` com TLS quando oferecido.
4. No deploy do commit, a API atua como único migration owner e executa
   automaticamente `pre-migration`, migrations e `strict`, nessa ordem.
5. Manter o worker bloqueado no predeploy enquanto aguarda `strict` por no
   máximo 180 segundos; no start ele valida `strict` novamente.
6. Confirmar que `producer.state=up`, `schedulersSyncedAt` foi preenchido,
   `operational.activeWorkers >= 1` e `ready=true` na API.
7. Quando Kafka estiver ativo, confirmar HTTP 200 em
   `GET /api/health/operations/outbox` e quarentena zero.
8. Observar catch-up de projeções, deadlines, carga, alertas e, quando
   habilitado, outbox antes de aumentar réplicas.
9. Depois do sucesso do schema e da observação controlada, deadlines e alertas
   podem voltar a ser habilitados. Em cada novo corte, manter Pattern, Outcome,
   Consolidation, Initiative, rollout da Initiative e Autopilot em `false` na
   API e no worker até o canário isolado correspondente.

### Rollout controlado da Sinapse

1. Confirmar `ready=true`, worker ativo, lag dentro do SLO, DLQ vazia e saúde de
   projeções/outbox com todos os ciclos Sinapse desligados.
2. Ativar somente `PATTERN_MONITOR_ENABLED=true` nos dois serviços e redeployar.
3. Observar pelo menos um intervalo completo, incluindo o SLO de deadlines,
   projeções e outbox; em qualquer regressão, desligar Pattern antes de escalar.
4. Desligar Pattern, ativar somente Outcome e repetir a mesma janela de
   observação.
5. Desligar Outcome, ativar somente Consolidation e observar uma janela completa
   de seis horas.
6. Manter `INITIATIVE_MONITOR_ENABLED=false`,
   `INITIATIVE_ROLLOUT_ENABLED=false` e `AUTOPILOT_ENABLED=false` neste corte.

As lanes removem a contenção física entre Sinapse e trabalho crítico. Ainda
assim, os canários de Pattern, Outcome e Consolidation permanecem isolados: uma
promoção por vez é requisito de causalidade operacional e rollback, não de falta
de capacidade. O worker analytics começa com concorrência `1`.

O endpoint `GET /api/health/background-jobs` não expõe URL, credencial,
payload, tenant ou IDs de entidades. Em modo `queue`, responde HTTP 200 apenas
quando o producer local e o snapshot operacional distribuído estão saudáveis;
caso contrário, responde 503 e continua retornando o corpo sanitizado para
diagnóstico. O fallback `inline` local e um `off` explicitamente solicitado
respondem 200 como `not-applicable`. Produção sem Redis ou com tentativa de
`inline` bloqueada responde 503, pois não é um desligamento operacional
intencional.

`GET /api/health/ready` responde só pelo que **este** processo precisa para
servir HTTP: PostgreSQL e a topologia de jobs do próprio processo (`queue`,
papel `api`, producer ligado — configuração de boot, que não oscila). Ela não
lê o registro de frota nem o snapshot operacional dos jobs (heartbeat das lanes,
lag, DLQ) e não exige o producer conectado: um worker morto ou um Redis
piscando não tiram a loja do ar. A frota e o pipeline inteiro são julgados em
`GET /api/health/fleet` (autenticada), sondada pelo vigia externo a cada 5 min;
a métrica `restaurant_os_dependency_ready{dependency="fleet"}` é garantida pelo
observador em processo da API (leitura do registro a cada 60 s, sem depender de
sonda), e `restaurant_os_dependency_ready{dependency="background_jobs"}`
continua medindo o pipeline inteiro. Durante o encerramento a rota responde
`503 {status: "draining"}` antes de o socket fechar. A saúde operacional do
relay pertence a `GET /api/health/operations/outbox`, que força um refresh, tem
timeout próprio e responde 503 quando o snapshot está ausente/antigo, há
dead-letter, lease expirada ou publisher em quarentena.

Essa rota **exige autenticação** (`Authorization: Bearer $METRICS_TOKEN`), o
mesmo segredo do endpoint de métricas. Diferente das demais rotas de health, ela
executa trabalho de banco — aberta, convertia uma requisição barata numa
agregação sobre `OutboxEvent` e revelava o estado do pipeline a terceiros. Em
produção, sem `METRICS_TOKEN` configurado ela responde 404 (falha fechada).

```bash
curl -sS -H "Authorization: Bearer $METRICS_TOKEN" \
  https://<api>/api/health/operations/outbox
```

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

Sem essa variável e sem `REDIS_URL`, development/test mantêm os timers locais
para não bloquear o fluxo de trabalho. Esse fallback é recusado em produção.

## Vigia do pronto vencido (`kitchen.ready-overdue.scan`)

Pronto pelo tempo (15/11/2026, S6). Cada comanda de canal, balcão (quando a
filial liga "Balcão também") ou entrega nasce com o prazo da loja congelado
(`KitchenTicket.readyDeadlineAt`). O vigia acha o pedido cujo prazo, mais a
folga escolhida em Configurações > Produção ("Avisar o gerente na Central
quando ninguém confirmar": no fim do prazo, 5 ou 10 min depois, ou não avisar),
passou sem ninguém confirmar o pronto, e abre o aviso `ORDER_READY_OVERDUE`
("Passou do prazo sem confirmar o pronto") na Central, módulo Cozinha.

| Item           | Valor                                                        |
| -------------- | ------------------------------------------------------------ |
| Scheduler      | `kitchen-ready-overdue-scan-v1`, lane crítica, prioridade 12 |
| Intervalo      | `READY_OVERDUE_SCAN_INTERVAL_MS` (30 s; aceita 10 s a 5 min) |
| Kill switch    | `READY_OVERDUE_SCAN_ENABLED` (`auto` liga; `false` desliga)  |
| Concorrência   | lease PostgreSQL por nome; sem watermark                     |
| DLQ            | `SELF_SUPERSEDING`: o tique seguinte relê tudo               |
| Timer inline   | só development/test sem fila, escopo `ready-overdue-inline`  |
| Escrita        | só `OperationalAlert`; nunca pedido, comanda ou item         |

**O que um tique faz:**

1. Duas leituras globais em SQL cru (exceção declarada, como as varreduras de
   canal): a eleição das comandas vivas vencidas (quem governa é a cozinha; o
   bar só sem cozinha viva; uma comanda viva sem prazo tira o pedido) e os
   avisos `ORDER_READY_OVERDUE` abertos de qualquer filial. Teto de 500 cada.
2. Por filial, na união das duas listas, transações curtas (até 20 pedidos),
   com `lock_timeout` de 500 ms e a lease conferida antes de qualquer efeito.
3. Cada pedido é travado em `FOR SHARE SKIP LOCKED`. Se estiver travado, o
   confirmar (ou o KDS) está gravando e o núcleo do pronto fecha o aviso na
   mesma transação dele: o vigia não cria nem fecha nada ali. Se não, relê o
   pedido, o vínculo do parceiro e as comandas vivas e decide pela regra única
   (`readyOverdueVerdict`, a mesma que a Central usa para dizer se a causa
   continua ativa).
4. Depois do commit publica só o que mudou: aviso novo ou que subiu de
   gravidade (WARNING; CRITICAL depois do mesmo intervalo entre "Pedido
   atrasado após" e o limite crítico), e os avisos fechados.

**O que fecha o aviso:** o pronto confirmado (na mesma transação do núcleo da
cozinha), pedido pronto, entregue ou cancelado, CON/CAN do parceiro, nenhuma
comanda viva, comanda viva sem prazo, a folga que ainda não chegou depois de
uma mudança de configuração, "Não avisar", ou os alertas operacionais da filial
desligados. Um aviso nunca fecha por ter ficado fora da lista: com o teto
atingido, o que sobrou entra no tique seguinte.

**O que o vigia nunca faz:** escrever status de pedido, comanda ou item; avisar
o parceiro; liberar o Despachar. Virar pronto sozinho chamaria o cliente e o
entregador sem a comida. As provas: o proxy do spec unitário (lança em
qualquer escrita fora de `operationalAlert`), a foto do banco no spec com banco
e a canária da prova entre processos (pedido e comanda iguais antes e depois).

**Diagnóstico:** o resultado do job traz `elected`, `openAlerts`, `branches`,
`raised`, `updated`, `unchanged`, `resolved`, `skippedLocked`,
`failedBranches`, `limitReached` e `stopped`. Uma filial que falha não derruba
as outras (`ready_overdue_branch_failed` no log, sem dado); o job só falha
quando todas falharam ou a lease se perdeu. `skippedLocked` alto e persistente
indica transação longa segurando pedidos: medir `pg_stat_activity`.

## Prova automatizada entre processos

O CI executa, depois do build:

```powershell
pnpm --filter api test:background-jobs:process
```

Essa prova usa os entrypoints reais `dist/main.js` e `dist/worker.js` em PIDs
separados. Ela cria um schema PostgreSQL e um prefixo Redis aleatórios, aguarda o
worker ficar pronto, confirma pelo endpoint da API que aquele processo é apenas
producer e exige a conclusão de um `deadline.scan`. Depois executa Outcome,
Consolidation e Pattern; neste último, injeta uma lease fantasma, confirma a primeira
coalescência e reentra o mesmo job para provar espera limitada, execução e
watermark durável. Não há mock de Redis nem consumer no processo coordenador.
Se consumo, recuperação, watermark ou limpeza não concluírem, o comando falha.
A prova também enfileira um ciclo de `kitchen.ready-overdue.scan` na lane
crítica e exige que ele EXECUTE sem cair na DLQ (um assunto fora de
`BACKGROUND_SYSTEM_SCOPE_SUBJECTS` reprovaria aqui), com uma canária de pedido
vencido: exatamente um aviso aberto, e o pedido e a comanda iguais antes e
depois.

O script não inicia Docker. Localmente ele exige PostgreSQL e Redis já
disponíveis em loopback; no GitHub Actions esses serviços são efêmeros. A limpeza
encerra API/worker, remove somente as chaves do namespace do teste e destrói o
schema mesmo após falha.

### Prova outbox → Kafka → Inbox

Com Redpanda disponível em loopback e o build atualizado:

```powershell
pnpm test:outbox-kafka:process
```

A prova cria schema, tópico e consumer groups aleatórios e inicia o binário
compilado real com `--profile=kafka-consumer`. Ela cobre: commit PostgreSQL
seguido de falha Redis sem offset; restart com Inbox deduplicada e republicação
do efeito; poison pill em DLQ sanitizada; e falha transitória do banco sem DLQ
nem commit prematuro. Também exige falha → retry → `PUBLISHED`, um único record
no tópico de origem e ausência do payload sentinela nas saídas.

Todos os awaits de broker e cleanup são limitados por timeout; relay, processos,
consumer groups, tópico e schema são encerrados/removidos em `finally`. A prova
exige Kafka sem TLS apenas em hosts allowlisted locais e falha fechado se TLS
for solicitado. Ela não comprova multi-broker, TLS, failover, carga sustentada
ou implantação no Railway; esses pontos exigem homologação/produção.

## Retry, falha e DLQ

Falhas usam backoff exponencial e ficam retidas na fila principal por até sete
dias, respeitando também o limite de 5.000 registros. Após esgotar as
tentativas, um envelope é gravado em `background-dead-letter-v1`.

A DLQ usa envelope `schemaVersion=2` e contém apenas:

- nome conhecido do job;
- hash do ID de execução;
- para jobs temporais, instante lógico original em ISO-8601 canônico, derivado
  somente depois de validar `schedulerId`, `repeatJobKey` e o ID canônico;
- quantidade de tentativas e horário;
- classe segura do erro e fingerprint SHA-256.

Payload, stack, mensagem, tenant, filial, usuário e entidade não são copiados.
O `failedReason` é limitado e normalizado antes de participar do fingerprint.
Se a escrita na DLQ falhar, o job original permanece em `failed` na fila
principal e um evento `background_jobs_infrastructure_error` é emitido.

O listener `failed` não é a única barreira. No startup do worker e a cada 60
segundos, um reconciler lê failures finais da fila principal em páginas de 100,
com teto de cinco páginas por ciclo. O cursor só avança depois que a página foi
garantida. O ID da DLQ é determinístico; o reconciler consulta esse ID antes de
gravar e ainda usa o mesmo ID no `add`, fechando a corrida entre workers sem
duplicar envelopes. Assim, crash do processo ou falha transitória do listener
é recuperável sem scan ilimitado.

O reconciler tem teto de retenção. Ele é a única fonte capaz de reidratar a fila
inteira — recria um envelope para **cada** job em `failed` e, logo depois de uma
drenagem, repovoaria a DLQ em um minuto. Quando a profundidade da DLQ atinge
20.000 envelopes (5.000 falhas retidas × 4 filas de origem), o reconciler para de
escrever e emite `background_job_dead_letter_reconciliation_paused` com a
profundidade medida. Nada é apagado: a falha fonte continua em `failed` por sete
dias e o envelope é materializado assim que o operador drenar a DLQ abaixo do
teto. O caminho vivo — o listener `failed` — **nunca** é bloqueado, porque é ele
que sustenta `deadLetterNewestAgeSeconds`, o sinal de sangramento do readiness;
silenciá-lo trocaria acúmulo por cegueira.

Localizar o grupo de um envelope não varre a fila. O ID é derivado da identidade
(`sourceQueue`, `sourceJobRef`, `attempts`) para cada nome possível de job mais
`unknown`, e o grupo é lido por ID. O custo é constante e independe do tamanho da
DLQ. A varredura anterior tinha teto de 50 páginas de 100: acima de 5.000
envelopes, preview, redrive e discard respondiam `409 DLQ excede o limite seguro
de resolução` para **qualquer** envelope, sempre — a resolução inteira ficava
inalcançável exatamente no cenário em que ela é necessária.

O envelope v1 é aceito somente na fronteira de compatibilidade. Ele não é
emitido por schedulers novos e não autoriza inventar identidade ou instante
lógico ausente. Para v2, `schedulerId`, ID canônico e `scheduledAt` precisam
convergir; qualquer ambiguidade falha fechado.

Não existe redrive ou descarte automático. As duas decisões terminais são
manuais, protegidas e mutuamente exclusivas para o mesmo grupo operacional. Use
**redrive** somente quando a causa foi corrigida e o efeito precisa ser
executado; use **discard** quando a entrada é um artefato comprovado e qualquer
replay seria incorreto.

### Redrive manual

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
O redrive v2 exige e reaplica o `scheduledAt` canônico para os jobs temporais
`operational-load.capture` e `operational-alerts.scan`, em vez de transformar o
horário do comando administrativo em uma nova janela de negócio. Jobs não
temporais podem ter `scheduledAt=null` e recebem um timestamp manual controlado
no redrive. Envelopes v1 temporais sem identidade e instante canônicos são
recusados; o operador deve reconciliar o estado atual, e não reconstruir uma
janela por suposição.

### Resolução sem replay

Para um artefato de deploy/reconciliação comprovado:

1. confirme que API e todos os workers executam a mesma versão e que não há
   novas falhas;
2. registre a evidência do incidente e habilite temporariamente
   `BACKGROUND_JOBS_DISCARD_ENABLED=true` **somente na API**;
3. entre em `/platform`, abra **Resolução operacional da DLQ** e autentique o
   step-up MFA solicitado;
4. selecione o grupo e aguarde o preview autoritativo. Confira job, referência
   sanitizada, tentativas, composição v1/v2, quantidade de envelopes, falhas
   fonte e revisão do escopo;
5. classifique a causa, informe um motivo auditável e digite o código completo
   `DISCARD:<id>` mostrado no modal. A UI envia o `groupKey` e a revisão exatos
   do preview; ou consulte
   `GET /api/platform/background-jobs/dead-letter/:id/preview` e chame
   `POST /api/platform/background-jobs/dead-letter/:id/discard`:

```json
{
  "confirmation": "DISCARD:<id-exato-da-DLQ>",
  "expectedGroupKey": "<sha256-de-64-caracteres-do-preview>",
  "expectedScopeRevision": "<sha256-de-64-caracteres-do-preview>",
  "reason": "Incompatibilidade de versão confirmada durante o deploy",
  "category": "DEPLOYMENT_VERSION_SKEW"
}
```

6. aguarde dois ciclos do reconciler, confirme DLQ zero, lag zero e health
   operacional `200`; depois volte o kill switch para `false`.

#### Evidência da janela produtiva de 14 de julho de 2026

- preflight: API e banco `200`, um worker ativo, lag zero, nenhuma falha nova e
  26 envelopes históricos em 13 grupos de `operational-load.capture`;
- o descarte foi habilitado somente na API; worker, redrive, Initiative,
  monitores Sinapse e Autopilot permaneceram desligados;
- os grupos foram resolvidos em lotes `4 + 4 + 4 + 1`, limitados a quatro
  decisões por minuto, sempre com preview novo, revisão de escopo, confirmação
  exata, categoria `DEPLOYMENT_VERSION_SKEW` e step-up MFA vigente;
- resultado: 26 envelopes e 13 falhas fonte removidos sem replay, com journal e
  auditoria duráveis preservados;
- dois ciclos posteriores mantiveram `deadLetterJobs=0`, `activeWorkers=1`,
  lag zero e ausência de erro de probe/infraestrutura; o health operacional
  respondeu `200`;
- `BACKGROUND_JOBS_DISCARD_ENABLED=false` foi restaurado na API, publicado em
  nova revisão e confirmado no Railway. A verificação final manteve API e banco
  `200`, background `ready=true` e DLQ zero.

As categorias aceitas são `DEPLOYMENT_VERSION_SKEW`, `OBSOLETE_JOB`,
`INVALID_LEGACY_ENVELOPE` e `OPERATOR_CONFIRMED_NO_REPLAY`. O POST tem rate
limit de cinco requisições por minuto e exige JWT vigente, superadmin recarregado
do banco, CSRF e MFA recente.
O preview é recalculado no backend e o POST o valida novamente sob o lock. Se
qualquer envelope, falha fonte, versão, instante ou fingerprint mudar, a API
responde `409` antes de criar o journal, gravar tombstones ou remover dados. A
UI também mostra o kill switch desligado antes de solicitar a confirmação.

O journal PostgreSQL `BackgroundDeadLetterResolution` persiste a decisão em
`REQUESTED -> REDIS_FENCED -> COMPLETED`. A intenção e sua auditoria são gravadas
na mesma transação; a conclusão e a segunda auditoria também. Um índice único
por grupo impede `REDRIVE` e `DISCARD` concorrentes. Itens individuais permitem
que um retry iniciado pelo ID v1 ou v2 encontre a mesma resolução mesmo depois
de o Redis já ter removido o envelope.
O `scopeRevision` preserva o conjunto originalmente aprovado; itens derivados
recebem fence preventivo, mas não são contados como envelopes observados. A
conclusão usa compare-and-set e a contagem observada durável, evitando auditoria
duplicada ou subcontagem após crash parcial. Se um restore do Redis recriar um
envelope de uma resolução já concluída, o mesmo comando reinstala tombstones,
remove o artefato e grava `background_job.resolution_repaired` para o executor.

O grupo usa `sourceQueue + sourceJobRef + attempts`, com lock Redis renovável.
Antes da mutação, nomes reconhecidos e `scheduledAt` precisam convergir; mais de
um job fonte para a mesma referência sanitizada falha fechado. Isso resolve em
uma única decisão o par legado `unknown/v1` e o envelope reconciliado v2, sem usar
horário ou fingerprint como heurística.

Tombstones terminais versionados e os tombstones legados de redrive coexistem
por 30 dias. O reconciler consulta ambos antes e depois do `add`; se perder a
corrida, remove a DLQ recriada e a falha fonte. O journal permanece como
evidência durável depois do TTL Redis e permite retomar crashes entre banco,
fence e remoção. PostgreSQL e Redis continuam stores distintos, mas o journal
impede decisões terminais contraditórias e torna cada fronteira conhecida
retomável. Não apague chaves BullMQ diretamente.
Um tombstone legado `v1` já prova que houve redrive: ele nunca autoriza novo
enqueue. Tanto o preflight quanto o fence atômico recusam esse caso antes do
efeito; o rollout mantém os dois kill switches desligados até não existir
réplica antiga.

### Drenagem em lote de acervo histórico

Procedimento para quando a DLQ acumulou dezenas de milhares de envelopes e não
dá para tratar grupo a grupo pela tela. Ele **não** introduz um caminho novo de
escrita: cada grupo continua sendo resolvido por `redrive` ou `discard`, com
lock, fence, tombstone, journal e auditoria. O que muda é só a preparação.

**Regra que não se negocia:** nunca apague chaves BullMQ com `DEL`, `LTRIM`,
`LREM` ou `FLUSHDB`. Isso destrói a única prova de que trabalho real foi
descartado e ainda não resolve nada — o reconciler recria os envelopes em 60
segundos a partir das falhas que continuam na fila de origem, porque só o fence
grava o tombstone que impede a recriação.

#### 1. Diagnóstico sem tocar em nenhum hash

O ID do envelope codifica a causa estrutural:

```
dlq-{queueRef}{sourceJobName}-{sourceJobRef}-{attempts}
```

`queueRef` é vazio para `background-v1` e, para as filas de lane, são os 10
primeiros hex do SHA-256 do nome da fila, seguidos de `-`:

| Fila de origem            | Prefixo no ID |
| ------------------------- | ------------- |
| `background-v1`           | (nenhum)      |
| `background-critical-v1`  | `dbe99ca6f4-` |
| `background-outbound-v1`  | `74f71fcb3a-` |
| `background-analytics-v1` | `267fd4b4ed-` |

Sem worker consumindo a DLQ, todos os envelopes ficam em `wait`, que é uma LIST
Redis. Uma única leitura devolve os IDs inteiros — nenhum `HGETALL`, nenhum
`SCAN`, nenhuma leitura de payload:

```bash
# proxy TCP do Redis de produção; leitura pura, nada de escrita.
# --raw garante um ID por linha, sem numeração nem aspas.
redis-cli --raw LRANGE restaurant-os:background-dead-letter-v1:wait 0 -1 \
  > dlq-ids.txt
```

Agrupe por job e por número de tentativas direto no texto:

```bash
# quantos envelopes por (fila, job, tentativas)
sed -E 's/^dlq-(([0-9a-f]{10})-)?(.+)-[0-9a-f]{24}-([0-9]+)$/\2|\3|\4/' \
  dlq-ids.txt | sort | uniq -c | sort -rn
```

Isso responde em segundos "qual job explodiu, em qual fila e quantas vezes". O
motivo textual **não** existe no envelope por design; o que existe é
`errorType` + `errorFingerprint`. Para chegar ao motivo:

1. amostre ~200 IDs e leia o preview autoritativo
   (`GET /api/platform/background-jobs/dead-letter/:id/preview`), agrupando por
   `(errorType, errorFingerprint)`;
2. cruze os fingerprints dominantes com os logs `background_job_exhausted` e
   `background_job_dead_lettered` do período, que carregam o mesmo fingerprint e
   permitem recuperar a mensagem sanitizada;
3. envelopes vindos do reconciler têm `errorType=ReconciledFailure` — esse valor
   não distingue causa, só origem. Para eles, use o fingerprint.

#### 2. Classificação antes de qualquer decisão

Para cada grupo do inventário, decida **uma** das duas saídas e registre a
evidência que sustenta a decisão:

- **redrive** — a causa foi corrigida, o efeito ainda é necessário e o job é
  comprovadamente idempotente. Jobs temporais exigem `scheduledAt` canônico;
- **discard** — a entrada é artefato comprovado e qualquer replay seria
  incorreto. Escolha a categoria: `DEPLOYMENT_VERSION_SKEW`, `OBSOLETE_JOB`,
  `INVALID_LEGACY_ENVELOPE` ou `OPERATOR_CONFIRMED_NO_REPLAY`.

Grupo sem decisão justificada **não** entra no lote. Na dúvida entre reprocessar
e descartar, o efeito colateral manda: estoque, webhook e fiscal podem ser
reexecutados por um redrive indevido.

##### Inventário do acervo de 03/08/2026 — 71.347 envelopes

Diagnóstico rodado contra a produção (leitura pura, um `LRANGE`), com o resultado
cruzado contra o banco. **Todos os 71.347 estão com as 5 tentativas esgotadas** e
se dividem em três tarefas:

| Tarefa de origem           | Envelopes |     % | Fila                      |
| -------------------------- | --------: | ----: | ------------------------- |
| `outbox-relay`             |    45.506 | 63,8% | `background-outbound-v1`  |
| `projection-catch-up`      |    22.754 | 31,9% | `background-critical-v1`  |
| `operational-load-capture` |     3.087 |  4,3% | `background-analytics-v1` |

**Nenhuma toca em venda, estoque, webhook de parceiro ou fiscal.** O medo que
justifica a regra do parágrafo acima — replay indevido com efeito colateral — não
se aplica a este acervo. E o número não é "trabalho perdido": cada envelope é uma
EXECUÇÃO AGENDADA que falhou, não um evento de negócio. Um job que roda a cada
poucos segundos produz dezenas de milhares de envelopes em poucos dias de
infraestrutura fora.

Três medidas independentes mostram que o trabalho que esses jobs fazem **já está
em dia**, ou seja, um redrive não recuperaria nada:

1. **Outbox íntegro.** `OutboxEvent` tem 532 linhas, **todas `PUBLISHED`**, da
   mais antiga (19/06) à mais recente (02/08). Zero `PENDING`, zero `FAILED`.
2. **Projeções em dia.** O último evento do event store é o `globalSequence` 532;
   `bill_state` está em 531 e as demais só ficam atrás em tipos de evento que não
   consomem.
3. **A fila parou de crescer.** Duas leituras separadas por vários minutos
   devolveram exatamente 71.347. As falhas cessaram; isto é acervo, não incidente
   em curso.

**Decisão:** `discard` para os três grupos, categoria
`OPERATOR_CONFIRMED_NO_REPLAY`, com esta seção como evidência. Redrive está
descartado não por risco, mas por inutilidade — as execuções agendadas correntes
já fizeram o trabalho.

**Pré-requisito de sequência:** a produção precisa estar rodando a correção do
R6 (busca do grupo por derivação de ID). Antes dela, `preview`/`discard`
respondem 409 para qualquer envelope, porque a varredura tem teto de 5.000 contra
uma fila de 71 mil. Deployar primeiro, drenar depois.

#### 3. Execução

1. congele a causa: confirme que API e todos os workers rodam a mesma versão e
   que não há falhas novas chegando (`deadLetterNewestAgeSeconds` estável);
2. habilite o kill switch necessário **somente na API** e só pelo tempo da
   janela: `BACKGROUND_JOBS_DISCARD_ENABLED=true` e/ou
   `BACKGROUND_JOBS_REDRIVE_ENABLED=true`;
3. as rotas administrativas têm `@Throttle` de 5 requisições por minuto, exigem
   superadmin recarregado do banco, CSRF e step-up MFA. Um acervo de dezenas de
   milhares de grupos **não cabe** em um laço de `curl` grupo a grupo: 71.347
   decisões nesse ritmo levariam 9,9 dias e milhares de step-ups. Use as rotas
   de lote da seção 3.1; o throttle passa a limitar **lotes**, não grupos;
4. para cada grupo tratado isoladamente pela tela: preview → conferir `groupKey`
   e `scopeRevision` → confirmar com `DISCARD:<id>` ou `REDRIVE:<id>` e motivo
   auditável. Um `409` de escopo significa que a DLQ mudou desde o preview:
   refaça o preview, não force;
5. `alreadyResolved=true` é resultado esperado em retry — o comando é
   idempotente por grupo e não duplica efeito;
6. ao fim de cada bloco, confirme a queda da profundidade e a ausência de erro
   de infraestrutura; ao fim da janela, volte **os dois** kill switches para
   `false` e confirme no deploy ativo.

#### 3.1 Rotas de lote

```
POST /api/platform/background-jobs/dead-letter/discard-batch
POST /api/platform/background-jobs/dead-letter/redrive-batch
```

Mesmos guards da rota unitária (`SuperAdminGuard` + `StepUpGuard` + CSRF) e o
mesmo `@Throttle` de 5 por minuto. **Não existe caminho de escrita novo:** o
lote chama, grupo a grupo, exatamente o `resolveDeadLetter` da rota unitária —
lock Redis por grupo, fence com token, tombstone de 30 dias, journal com CAS e
`AuditLog`. O que muda é a quantidade por requisição.

```json
{
  "sourceJobName": "outbox.relay",
  "sourceQueue": "background-outbound-v1",
  "attempts": 5,
  "limit": 200,
  "confirmation": "DISCARD-BATCH:outbox.relay",
  "reason": "Acervo historico: outbox 100% publicado, projecoes em dia",
  "category": "OPERATOR_CONFIRMED_NO_REPLAY"
}
```

- a confirmação amarra o operador à **tarefa de origem** decidida no inventário
  (`DISCARD-BATCH:<job>` / `REDRIVE-BATCH:<job>`), e não ao ID de um envelope —
  em lote o conjunto exato é dinâmico por construção;
- `sourceQueue` e `attempts` são opcionais e estreitam o filtro. Dentro do lock,
  antes de qualquer escrita, cada grupo é conferido contra essa declaração; um
  grupo de outra tarefa é recusado com `409` **sem derrubar o lote**;
- `deadLetterJobIds` (opcional) troca o filtro por uma lista explícita de até
  200 identidades, ainda restrita à tarefa declarada;
- `limit` tem teto de **200 grupos por requisição**. Com o throttle, o teto de
  vazão é 1.000 grupos/minuto — o acervo de 71.347 cabe em ~72 minutos;
- envelopes do mesmo grupo (o par legado `unknown`/v1 e o v2 reconciliado)
  colapsam em uma decisão só, como sempre;
- a resolução é concorrente com no máximo 4 grupos em voo;
- reexecutar o mesmo lote **não** resolve duas vezes: o journal responde
  `alreadyResolved=true` por grupo. Depois de um lote bem-sucedido, repetir o
  mesmo filtro simplesmente não seleciona mais nada;
- os kill switches continuam valendo: com `BACKGROUND_JOBS_DISCARD_ENABLED` ou
  `BACKGROUND_JOBS_REDRIVE_ENABLED` em `false`, o lote é recusado antes de ler
  Redis ou journal;
- `selection.truncatedByLimit=true` significa que sobraram grupos: repita a
  requisição. `scanBudgetExhausted=true` significa que a varredura da DLQ parou
  por tempo, não por fim de fila — também é caso de repetir.

#### 3.2 Custo de varredura, e por que o lote não o multiplica

Localizar as falhas fonte de um grupo exige varrer a lista `failed` da fila de
origem, porque `sourceJobRef` é um SHA-256 truncado e não tem volta. Um lote
paga **uma** varredura por fila de origem e a compartilha entre todos os grupos
da requisição; sem isso, 200 grupos custariam 200 varreduras completas.

O índice é montado antes dos locks. Uma falha que chegue depois dele não é
removida naquele lote — e não precisa ser: o tombstone terminal já foi gravado,
então o reconciliador a remove na passada seguinte, em até 60 segundos. A mesma
janela de corrida já existia na rota unitária; o lote só a alarga do
milissegundo para a duração da requisição, e ela continua se fechando sozinha.

#### 4. Relatório obrigatório da janela

A janela só se encerra com o relatório abaixo anexado ao incidente. Ele é
reconstruível a partir do journal `BackgroundDeadLetterResolution` — não dependa
de memória nem do estado do Redis.

Cada resposta de lote **já devolve o seu pedaço desse relatório**, e ele é o que
deve ser anexado bloco a bloco:

```json
{
  "outcome": "DISCARD",
  "sourceJobName": "outbox.relay",
  "category": "OPERATOR_CONFIRMED_NO_REPLAY",
  "selection": {
    "mode": "filter",
    "scannedEnvelopes": 400,
    "selectedGroups": 200,
    "truncatedByLimit": true,
    "scanExhausted": false,
    "scanBudgetExhausted": false,
    "rejected": []
  },
  "totals": {
    "groups": 200,
    "resolved": 198,
    "alreadyResolved": 1,
    "failed": 1,
    "resolvedEnvelopeCount": 214,
    "removedDeadLetterCount": 214,
    "removedSourceCount": 200
  },
  "byCategory": { "OPERATOR_CONFIRMED_NO_REPLAY": 199 },
  "byJob": { "outbox.relay": { "groups": 200, "resolved": 198, "...": 0 } },
  "failures": {
    "O escopo da DLQ mudou; atualize o preview antes de confirmar": 1
  },
  "items": ["<uma linha por grupo, com resolutionId e motivo da falha>"]
}
```

O log estruturado `background_job_dead_letter_batch_resolved` guarda o mesmo
resumo, sem motivo, ator nem payload. Conteúdo exigido no fechamento:

- inventário inicial: total de envelopes, total de grupos e a quebra por
  `(fila, job, tentativas)` do passo 1;
- **reprocessados**: quantidade de grupos e de envelopes com `outcome=REDRIVE`,
  por job, com o motivo registrado e a evidência de que a causa foi corrigida;
- **descartados**: quantidade de grupos e de envelopes com `outcome=DISCARD`,
  por job **e por categoria**, com o motivo registrado;
- falhas fonte removidas, separadas das dos envelopes;
- grupos deixados intencionalmente na fila, com a razão de não terem sido
  decididos;
- divergências: `409` de escopo, `alreadyResolved`, reparos
  (`background_job.resolution_repaired`) e qualquer POST com resultado
  desconhecido — para estes, siga primeiro a recuperação abaixo;
- estado final: profundidade da DLQ, `deadLetterNewestAgeSeconds`,
  `activeWorkers`, lag, health operacional e confirmação dos kill switches em
  `false`.

Consulta de leitura que fecha o relatório sem expor motivo, ator ou payload:

```sql
SELECT outcome,
       category,
       "sourceJobName",
       COUNT(*)                        AS grupos,
       SUM("removedDeadLetterCount")   AS envelopes_removidos,
       SUM("removedSourceCount")       AS falhas_fonte_removidas
  FROM "BackgroundDeadLetterResolution"
 WHERE "completedAt" >= $1
   AND "completedAt" <  $2
 GROUP BY 1, 2, 3
 ORDER BY 1, 2, 3;
```

### Recuperação de resolução terminal interrompida

Timeout, perda da resposta HTTP, `5xx`, restart ou deploy durante o POST deixam o
resultado **desconhecido** até que o journal autoritativo seja consultado. Não
deduza sucesso porque a DLQ sumiu, o health voltou a `200` ou existe tombstone no
Redis. Siga este procedimento fail-closed:

1. altere imediatamente `BACKGROUND_JOBS_REDRIVE_ENABLED=false` e
   `BACKGROUND_JOBS_DISCARD_ENABLED=false` na API, aguarde o restart de todas as
   réplicas e confirme nos deploys ativos que ambas estão desligadas;
2. preserve no incidente o ID exato da DLQ, horário, operador, rota, status da
   resposta e o preview original (`groupKey`, `scopeRevision`, confirmação e
   categoria). Para o motivo, registre somente a referência ao change record
   restrito que contém o texto aprovado. Não faça uma segunda chamada ainda;
3. no PostgreSQL primário, execute somente consultas de leitura. A consulta
   abaixo não retorna motivo, ator, payload nem metadata livre:

```sql
SELECT
  "id",
  "status",
  "outcome",
  "category",
  "requestedDeadLetterId",
  "groupKey",
  "scopeRevision",
  "sourceJobName",
  "sourceJobRef",
  "redriveJobId",
  "observedSourceCount",
  "removedDeadLetterCount",
  "removedSourceCount",
  "createdAt",
  "fencedAt",
  "completedAt",
  "updatedAt"
FROM "BackgroundDeadLetterResolution"
WHERE "requestedDeadLetterId" = '<id-exato-da-DLQ>'
   OR "groupKey" = '<groupKey-exato-do-preview>'
ORDER BY "createdAt" DESC
LIMIT 5;
```

Para conferir a composição sanitizada e a auditoria sem abrir o payload:

```sql
SELECT "deadLetterId", "schemaVersion", "sourceJobName", "observed"
FROM "BackgroundDeadLetterResolutionItem"
WHERE "resolutionId" = '<resolution-id>'
ORDER BY "deadLetterId";

SELECT
  "action",
  count(*) AS "entries",
  min("createdAt") AS "firstAt",
  max("createdAt") AS "lastAt"
FROM "AuditLog"
WHERE "entity" = 'BackgroundDeadLetter'
  AND "entityId" = '<id-exato-da-DLQ>'
  AND "action" IN (
    'background_job.redrive_requested',
    'background_job.redrive_queued',
    'background_job.discard_requested',
    'background_job.discard_completed',
    'background_job.resolution_repaired'
  )
GROUP BY "action"
ORDER BY "action";
```

Interprete o resultado sem atalhos:

- **nenhuma linha:** não existe decisão durável. Preserve o envelope, gere um
  preview novo quando a plataforma estiver estável e só inicie outra decisão se
  o novo escopo for novamente aprovado;
- **`REQUESTED`:** a intenção e a primeira auditoria existem. O fence Redis pode
  ter sido gravado antes do restart, mas o redrive ainda não chegou à etapa de
  enqueue. Não remova tombstones. A retomada deve usar o mesmo ID, outcome,
  preview, confirmação e categoria; recupere o motivo apenas do change record
  restrito;
- **`REDIS_FENCED`:** a decisão terminal já cercou o grupo. Em `DISCARD` nunca há
  enqueue. Em `REDRIVE`, o enqueue pode ter ocorrido ou não; trate-o como
  desconhecido até localizar no BullMQ o `redriveJobId` determinístico do
  journal e registrar seu estado (`waiting`, `active`, `completed` ou `failed`).
  Não crie outro ID e não use `retry` direto no Redis;
- **`COMPLETED`:** a decisão já terminou. Não abra uma decisão nova. Se restore
  ou rollback recriou o envelope, repita a mesma chamada somente para reparo;
  ela deve conservar o outcome e produzir `background_job.resolution_repaired`
  apenas quando remover algo restaurado.

Para distinguir o enqueue do redrive sem ler ou alterar chaves Redis, copie
somente o `redriveJobId` retornado pela consulta e execute esta inspeção dentro
do shell da API no Railway. Ela usa `Queue.getJob`, imprime apenas ID/estado e
não exibe `REDIS_URL`:

```bash
export REDRIVE_JOB_ID='redrive-<sha256-de-64-caracteres>'
node - <<'NODE'
const { Queue } = require('bullmq');

async function main() {
  const id = process.env.REDRIVE_JOB_ID ?? '';
  if (!/^redrive-[a-f0-9]{64}$/.test(id)) {
    throw new Error('REDRIVE_JOB_ID invalido');
  }
  const redisUrl = new URL(process.env.REDIS_URL ?? '');
  const database = redisUrl.pathname.replace(/^\//, '');
  const queue = new Queue('background-v1', {
    prefix: process.env.BACKGROUND_JOBS_QUEUE_PREFIX || 'restaurant-os',
    connection: {
      host: redisUrl.hostname,
      port: redisUrl.port ? Number(redisUrl.port) : 6379,
      maxRetriesPerRequest: 1,
      ...(redisUrl.username
        ? { username: decodeURIComponent(redisUrl.username) }
        : {}),
      ...(redisUrl.password
        ? { password: decodeURIComponent(redisUrl.password) }
        : {}),
      ...(database ? { db: Number(database) } : {}),
      ...(redisUrl.protocol === 'rediss:' ? { tls: {} } : {}),
    },
  });
  try {
    const job = await queue.getJob(id);
    console.log(
      JSON.stringify({ jobId: id, found: Boolean(job), state: job ? await job.getState() : null }),
    );
  } finally {
    await queue.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'inspection failed');
  process.exitCode = 1;
});
NODE
unset REDRIVE_JOB_ID
```

`found=true` prova que o job ainda existe e permite registrar seu estado.
`found=false` não prova que nunca houve enqueue, pois a retenção pode ter
expirado; mantenha o resultado como desconhecido e use journal + auditoria na
retomada idempotente. Não execute esse diagnóstico fora do shell autorizado e
não copie a variável de conexão para o incidente.

Para retomar `REQUESTED` ou `REDIS_FENCED`, confirme primeiro que API e workers
executam a mesma revisão e que não há réplica antiga. Habilite **somente** o kill
switch do outcome registrado, faça uma única chamada — sem paralelismo — para a
mesma rota e ID, com a confirmação e o preview originais. No descarte, envie os
mesmos `expectedGroupKey` e `expectedScopeRevision`; no redrive, conserve o
motivo aprovado no change record restrito. O ID determinístico torna a repetição
recuperável mesmo quando o enqueue anterior ficou desconhecido. Capture a
resposta e volte imediatamente os dois switches para `false`, inclusive se a
nova chamada falhar.

Só encerre o incidente quando todas as evidências convergirem:

- journal em `COMPLETED`, com exatamente uma auditoria de solicitação e uma de
  conclusão (`background_job.redrive_queued` ou
  `background_job.discard_completed`) para a resolução;
- para redrive, o mesmo `redriveJobId` do journal foi localizado no BullMQ. Um
  estado `failed` abre novo tratamento e não conta como recuperação concluída;
- grupo ausente da DLQ, falha fonte original ausente, lag zero e health
  operacional `200` por dois ciclos do reconciler;
- ambos os kill switches novamente `false` em todas as réplicas e evidências
  sanitizadas anexadas ao incidente. Nunca anexe `REDIS_URL`, payload, motivo,
  ator ou metadata livre, e nunca faça `UPDATE`, `DELETE` ou limpeza manual no
  PostgreSQL/Redis para forçar `COMPLETED`.

## Preflight e recuperação das migrations da Onda 2C

Enquanto o catálogo ainda estiver vazio, legado ou parcialmente migrado,
configure estas seis flags como `false` na API e no worker:

- `PATTERN_MONITOR_ENABLED`;
- `CONSOLIDATION_MONITOR_ENABLED`;
- `OUTCOME_MONITOR_ENABLED`;
- `INITIATIVE_MONITOR_ENABLED`;
- `ALERTS_ENGINE_ENABLED`;
- `DEADLINE_MONITOR_ENABLED`.

Faça essa alteração de variáveis primeiro e aguarde o redeploy/restart das
instâncias atuais com os seis writers realmente desligados antes de enviar o
commit das migrations. A checagem `pre-migration` confirma o ambiente do novo
artefato, mas não consegue provar quais variáveis uma réplica antiga já carregou
em memória. Se o catálogo já satisfaz integralmente `strict`, o preflight
reconhece esse estado e não exige quiescência permanente dos jobs extraídos; o
rollout continua sujeito às flags e ao procedimento gradual acima.

O contrato Railway executa automaticamente:

1. API predeploy: `deploy:preflight:api` → preflight `pre-migration` →
   `prisma migrate deploy` → preflight `strict`;
2. API start: `deploy:preflight:api` → preflight `strict` → aplicação;
3. worker predeploy: `deploy:preflight:worker` → espera limitada pelo `strict`
   por até 180 segundos;
4. worker start: `deploy:preflight:worker` → preflight `strict` → worker.

Os comandos equivalentes para diagnóstico manual são:

```bash
pnpm --filter api db:preflight:onda2c:pre
pnpm --filter api db:migrate:deploy
pnpm --filter api db:preflight:onda2c:strict
```

O comando de espera usado pelo worker, quando necessário para diagnóstico, é:

```bash
pnpm --filter api db:preflight:onda2c:wait
```

`pre-migration` é recovery-safe para banco vazio, legado ou parcialmente
migrado e procura drift de tenant/filial e duplicatas ativas sem exigir ainda o
catálogo final. `strict` exige dados limpos, backfills completos e o catálogo
exato da Onda 2C — tabelas, colunas, tipos, nullability, defaults, constraints
e índices esperados. Ambos abrem transação `READ ONLY`, não imprimem IDs e
falham fechado; não existe correção silenciosa de dado legado.

O preflight deriva o mesmo schema da `DATABASE_URL`, aplica o mesmo
`search_path` e, por isso, queries raw SQL e ORM inspecionam exatamente o mesmo
catálogo. Não execute o CLI contra uma URL/schema diferente do serviço.

Depois que API e worker passarem pelo `strict`, `ALERTS_ENGINE_ENABLED` e
`DEADLINE_MONITOR_ENABLED` podem ser reativadas de forma controlada. Pattern,
Outcome e Consolidation só avançam pelo rollout unitário; Initiative e Autopilot
continuam obrigatoriamente desligados neste corte.

Os índices únicos ficam em migrations isoladas com `CREATE INDEX CONCURRENTLY`.
Se a plataforma interromper uma delas, o PostgreSQL pode deixar índice inválido.
Nesse caso, não repita cegamente: confirme o nome e a migration afetados e use:

```bash
DROP INDEX CONCURRENTLY IF EXISTS <nome_do_indice>;
pnpm --filter api exec prisma migrate resolve --rolled-back <migration>
```

Depois, faça novo deploy para que `prisma migrate deploy` recrie o índice e o
`strict` confirme o catálogo. Não marque outra migration nem use `--applied`
para contornar índice inválido.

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
- `restaurant_os_background_jobs_worker_lane_required{lane}`;
- `restaurant_os_background_jobs_worker_lane_active{lane}`;
- `restaurant_os_background_jobs_worker_heartbeat_age_seconds`;
- `restaurant_os_background_jobs_queue_jobs{state}`;
- `restaurant_os_background_jobs_oldest_pending_age_seconds`;
- `restaurant_os_background_jobs_processed_total{outcome}`;
- `restaurant_os_background_jobs_dead_letter_jobs`;
- `restaurant_os_background_jobs_scheduler_lag_seconds{job}`.

Para jobs com watermark, em especial Pattern, Outcome e Consolidation, o lag usa
a conclusão mais recente entre o histórico ainda retido pelo BullMQ e o watermark
PostgreSQL. Assim, o ciclo de seis horas continua observável depois da retenção
curta da fila, e reiniciar a API não mascara uma conclusão antiga. A baseline de
sincronização do scheduler só concede a graça inicial enquanto ainda não existe
nenhuma conclusão persistida para aquele job.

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
- lane obrigatoria com `worker_lane_active < 1` por duas coletas, inclusive
  quando outras lanes mantem o contador agregado positivo;
- snapshot mais velho que o limite configurado;
- DLQ maior que zero (acionamento imediato, sem redrive automático);
- idade da fila/lag crescendo por mais de duas janelas;
- falhas crescendo sem aumento correspondente de conclusões;
- duração de job próxima ao lease BullMQ;
- outbox not-ready, dead-letter ou lease `PROCESSING` vencida;
- backlog do outbox acima da janela e publisher em quarentena.

### Diagnóstico por sintoma

| Sintoma                  | Interpretação                       | Primeira ação segura                                        |
| ------------------------ | ----------------------------------- | ----------------------------------------------------------- |
| `state=down`             | probe Redis/BullMQ falhou           | verificar Redis, rede e logs sanitizados                    |
| `state=stale`            | API parou de atualizar o snapshot   | verificar event loop/processo e polling                     |
| `activeWorkers=0`        | nenhum heartbeat válido             | restaurar worker; não habilitar timer inline em produção    |
| `deadLetterJobs>0`       | job esgotou retries                 | corrigir causa, provar idempotência e usar o runbook manual |
| lag alto com worker vivo | job não conclui na janela           | inspecionar fila, locks, dependências e duração             |
| depth/idade crescentes   | capacidade menor que a entrada      | resolver falhas e só então escalar concorrência/réplicas    |
| `publisher_quarantined`  | timeout Kafka com resultado ambíguo | reconciliar, reciclar processo e aguardar TTL               |
| outbox snapshot stale    | probe operacional perdeu frescor    | verificar API, PostgreSQL e polling; não relaxar health     |
| Inbox `conflict`         | mesmo ID com envelope divergente    | bloquear offset e investigar identidade/replay              |

## Limitações conhecidas

- Redis deve ter persistência, autenticação, TLS e política de backup definidos
  na infraestrutura de produção.
- Os contadores BullMQ obedecem ao namespace e à retenção da fila; reset ou
  limpeza operacional do Redis cria uma nova baseline para esses contadores. O
  lag dos jobs com watermark continua ancorado no PostgreSQL.
- O lag mede conclusão observada de scheduler, não a consistência semântica do
  read model. Checkpoints de projeção continuam sendo o sinal de domínio.
- Pattern, Outcome e Consolidation foram extraídos, mas ainda exigem promoção
  unitária e observação em produção. Initiative permanece bloqueada até ganhar
  timezone por filial, atomicidade e idempotência temporal comprovadas.
- O fencing da lease é propagado até as transações PostgreSQL dos handlers
  extraídos, mas efeitos externos não são atômicos com esse commit; a fila
  compartilhada também não reserva capacidade crítica nem preempta um ciclo
  analítico ativo.
- O backlog de Outcome ainda precisa de estratégia de índice/cursor para volume
  histórico sustentado, e logs de decisão/feedback ainda carecem de FK composta
  tenant+filial embora as novas operações sejam sempre escopadas pelos dois.
- O consumer Kafka produtivo existe no artefato, mas ainda não foi promovido no
  Railway nem exercitado contra broker compartilhado com TLS.
- Broker único não cobre multi-broker, failover, rebalanceamento, crash do relay
  depois do send nem send que conclui tarde.
- A quarentena pausa novos ciclos, mas não cancela sends em voo e não remove
  automaticamente registros expirados.
- O watchdog de shutdown foi provado em teste focado, mas o grace period real do
  orquestrador e o comportamento sob drenagem de tráfego ainda não foram
  observados em homologação.
- O ID atual do evento de integração é o ID da linha do outbox; replay histórico
  requer uma identidade estável antes de poder reutilizar a garantia da Inbox.
- O teto de 20.000 envelopes limita o reconciler, não o caminho vivo: uma falha
  final real sempre gera envelope, porque suprimi-la apagaria o sinal de
  sangramento do readiness. Logo a DLQ ainda cresce na taxa de falha real e
  drenar continua sendo trabalho humano — não existe expiração automática, e a
  remoção de envelope só acontece por `redrive` ou `discard` auditados.
- Não há worker consumindo `background-dead-letter-v1`. Enquanto isso for
  verdade, `removeOnComplete`/`removeOnFail` não teriam efeito sobre a DLQ:
  todos os envelopes ficam em `wait` e nenhuma política de retenção do BullMQ é
  avaliada para eles.
