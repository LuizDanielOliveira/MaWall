# Fase 4 — Escalabilidade e resiliência

> Somente leitura. A pergunta desta fase: **o que quebra com 10× e com 100× o tráfego?**
> Base: fases 0-3.

## Veredito de abertura

**O código está pronto para escalar horizontalmente. O deploy e a operação não estão.**

O sistema resolveu — bem, e deliberadamente — os problemas difíceis de estado distribuído: adapter
Redis no Socket.IO, leases de job no banco, outbox transacional com ordenação, inbox idempotente,
locks de linha centralizados, shutdown gracioso com orçamento e watchdog. Não encontrei estado de
instância que impeça rodar N processos.

O que quebra primeiro não é arquitetura — são **três parâmetros de configuração** e **uma ausência
que o próprio projeto documenta**: não existe backup de produção.

---

## Sumário por severidade

| ID | Severidade | Título |
|---|---|---|
| C1 | 🔴 Crítico | **Não existe backup de produção.** RPO e RTO são indeterminados |
| C2 | 🔴 Crítico | Rate limit por IP é o primeiro gargalo — estoura com 1 restaurante em modo degradado |
| C3 | 🟠 Alto | Pool de 10 conexões consumido 5× por requisição só na autenticação |
| C4 | 🟠 Alto | Redpanda com 1 broker e replication factor 1 |
| C5 | 🟠 Alto | Nenhuma réplica declarada; nenhum limite de CPU/memória |
| C6 | 🟠 Alto | Sem `statement_timeout` global: uma query lenta vira incidente de instância |
| C7 | 🟡 Médio | Rate limit cai para memória local quando o Redis falha — limite efetivo × N instâncias |
| C8 | 🟡 Médio | Idempotência HTTP é opt-in por header; ausente o header, sem proteção |
| C9 | 🟡 Médio | Um único Postgres primário serve OLTP, relatórios e projeções |
| C10 | 🟡 Médio | 34 de 51 migrações criam índice sem `CONCURRENTLY` |
| C11 | 🟡 Médio | Faltam alertas para os riscos que as fases 1-3 identificaram |
| C12 | 🟡 Médio | Sem breaker de disponibilidade nas integrações externas |
| C13 | 🔵 Baixo | Cache de evidências da IA é por processo e sem eviction |
| C14 | 🔵 Baixo | Lockout de conta é global por conta — inconsistente com escala horizontal de atacante |

---

# 🔴 Crítico

## C1 — Não existe backup de produção

**Evidência — o próprio projeto documenta isto com honestidade exemplar.**
[docs/backup-e-restore.md:66-73](restaurant-os/docs/backup-e-restore.md):

> Na verificação de 14 de julho de 2026, a aba `Postgres > Backups` respondeu de forma explícita que
> backups e point-in-time recovery (PITR) exigem o plano Pro. O projeto atual não possui essa
> capacidade habilitada e, portanto, **não existe agenda nativa nem evidência de restore do volume de
> produção**.

Confirmei o estado técnico correspondente:
- Existe uma ferramenta boa: [scripts/postgres-backup.mjs](restaurant-os/scripts/postgres-backup.mjs)
  com `backup`, `drill` e `backup-and-drill` — usa `pg_dump` formato custom e `pg_restore` para um
  banco descartável, com validação estrutural.
- **Ela não é executada por nada.** Busca por `postgres-backup` / `db:backup` em
  `.github/workflows/*.yml` e nos 6 `deploy/railway/*/railway.json`: **zero resultados**.
- Não está entre as 11 definições de job agendado
  ([background-jobs.types.ts:99-197](restaurant-os/services/api/src/background-jobs/background-jobs.types.ts)).
  As lanes cobrem projeção, prazos, alertas, outbox, webhooks, sync e 4 jobs de IA — nenhuma cobre backup.
- O gate de produção do próprio documento lista 8 requisitos obrigatórios
  ([docs/backup-e-restore.md:37-47](restaurant-os/docs/backup-e-restore.md)) e nenhum está atendido:
  destino fora do host primário, object lock, criptografia com chave externa, retenção alinhada à LGPD,
  backup automatizado e monitorado, drill periódico, validação funcional pós-restore, registro de
  RPO/RTO com aprovação.

**Impacto concreto**
- **RPO (perda máxima aceitável de dados) = indeterminado, na prática total.** Se o volume do Postgres
  da Railway for corrompido ou apagado, perde-se **tudo**: histórico financeiro, conciliação de caixa,
  cardápio, clientes, pedidos, auditoria de 5 anos, event store. De todos os tenants
  simultaneamente — é um banco único e multi-tenant.
- **RTO (tempo até voltar) = indeterminado.** Não há artefato do qual restaurar. O tempo seria o de
  reconstruir do zero, sem os dados.
- O sistema tem 85 migrações e um schema de 121 modelos. Recriar a estrutura é rápido; recriar os
  **dados** de operação de restaurantes é impossível.
- Existe um agravante silencioso: o `db:preflight` roda `prisma migrate deploy` no
  `preDeployCommand` ([deploy/railway/api/railway.json](restaurant-os/deploy/railway/api/railway.json)).
  Uma migração destrutiva com bug executa **sem snapshot prévio** para reverter. O documento pede
  "um snapshot manual imediatamente antes de migration de alto risco" — e não há mecanismo de
  snapshot disponível no plano atual.

**Correção sugerida — em ordem, e o item 1 é urgente**
1. **Agendar o dump lógico externo já, com o que existe.** A ferramenta está pronta. Adicionar um job
   à lane `analytics` (ou um cron da Railway) que rode `db:backup` diariamente, cifre com uma chave
   fora do repositório e envie para armazenamento externo com object lock. Isso leva RPO de
   indeterminado para ≤ 24 h **sem depender de decisão comercial**.
2. **Rodar `db:backup:drill` semanalmente** e registrar a evidência. Backup sem restore testado não é
   backup.
3. Avaliar o plano Pro da Railway para PITR — decisão comercial, mas o custo de não ter é o negócio
   inteiro de todos os clientes. Registrar RPO/RTO acordados por escrito.
4. Alertar sobre **idade do último backup** (hoje não há métrica nem alerta — ver C11).

## C2 — Rate limit por IP é o primeiro gargalo do sistema

**Evidência** Consolidando três achados que se compõem:
- [redis-throttler.storage.ts:151-160](restaurant-os/services/api/src/rate-limit/redis-throttler.storage.ts):
  tracker é **só o IP**; limite único global `{ ttl: 60_000, limit: 100 }`.
- [api.bootstrap.ts:34-37](restaurant-os/services/api/src/api.bootstrap.ts): `TRUST_PROXY` só é
  aplicado se a variável existir — e ela **não** está no `.env.example` nem é exigida pelo preflight
  (**A2** da Fase 1).
- [OperationalDashboard.tsx:356-439](restaurant-os/apps/web/src/pages/OperationalDashboard.tsx): uma
  aba com WebSocket caído gera **~99 req/min** (**P2** da Fase 3).

**Cenários de carga, com números**

| Cenário | Requisições/min por IP | Resultado |
|---|---:|---|
| 1 restaurante, 8 dispositivos, WebSocket **saudável** | ~25 (só polling incondicional + ações) | ✅ ok |
| 1 restaurante, **1 aba** com WebSocket caído | ~99 | ⚠️ **no limite** |
| 1 restaurante, 2 abas degradadas | ~198 | ❌ 429 para todos os dispositivos |
| **Se `TRUST_PROXY` não estiver setado**: plataforma inteira | soma de **todos** os clientes | ❌ colapso global com o 2º cliente ativo |

**Por que isto é o primeiro gargalo, e não o banco**
O sistema aguenta muito mais carga de banco do que 100 req/min. O limite de taxa é atingido **antes**
de qualquer recurso real se esgotar — e é atingido exatamente no cenário em que o produto deveria ser
mais resiliente (rede instável). O mecanismo de fallback (polling quando o WebSocket cai) dispara o
mecanismo de proteção (rate limit), e o resultado é indisponibilidade total do restaurante durante
uma degradação que ele deveria tolerar.

**Correção sugerida**
1. Exigir `TRUST_PROXY` no preflight de produção (falha fechada).
2. Tracker composto: IP para anônimo, `tenantId:userId` para autenticado.
3. Limites por classe de rota, não um teto único: leitura operacional generosa, escrita financeira
   restrita, auth restritíssima.
4. Corrigir o fallback de polling (P2 da Fase 3): backoff progressivo com jitter e um endpoint de
   snapshot consolidado.

---

# 🟠 Alto

## C3 — O pool de 10 conexões é consumido 5× por requisição só para autenticar

**Evidência** (detalhe completo em **P1** da Fase 3)
`max: 10` por processo ([prisma.service.ts:91,106](restaurant-os/services/api/src/database/prisma.service.ts))
e `findAuthUserById` executa **5 queries** por requisição, porque o schema não habilita
`relationJoins` e o `include` tem 4 níveis.

**Cálculo de teto por instância**
Com ~5 ms de RTT ao Postgres na Railway, a fase de autenticação sozinha ocupa ~25 ms × 5 conexões.
Um pool de 10 sustenta ~2 requisições simultaneamente **na fase de autenticação**. Somando o trabalho
real do handler, o teto prático fica na casa de **20-40 req/s por instância** — e a saturação se
manifesta como `connectionTimeoutMillis: 5_000` estourando, ou seja, erro 500 depois de 5 segundos de
espera, não degradação suave.

Escalar horizontalmente multiplica esse teto, mas também multiplica conexões: 5 processos × 10 = 50
hoje; com 3 réplicas de API = 70. Não sei o `max_connections` do Postgres da Railway (ver "o que não
pude verificar").

**Correção sugerida** É a mesma de P1 e resolve os dois: `relationJoins` (5 queries → 1) e/ou cache
Redis com chave `${userId}:${authVersion}`. Ganho de ~5× na capacidade de conexão sem tocar em infra.

## C4 — Redpanda com um broker e replication factor 1

**Evidência**
- [deploy/railway/redpanda/railway.json:16](restaurant-os/deploy/railway/redpanda/railway.json):
  `"numReplicas": 1`
- [broker-entrypoint.sh:263-265](restaurant-os/deploy/railway/redpanda/broker-entrypoint.sh):
  ```
  default_topic_replications: 1
  transaction_coordinator_replication: 1
  id_allocator_replication: 1
  ```
- Tópicos criados com `--partitions 3` e RF padrão (1).
- Retenção limitada pelo volume de 5 GB do plano
  ([broker-entrypoint.sh:23-25](restaurant-os/deploy/railway/redpanda/broker-entrypoint.sh) — o
  comentário é explícito sobre o cap).

**Impacto — e por que não é Crítico**
Perda do volume do broker = perda de todos os eventos ainda não consumidos. Sem réplica, não há
failover: o broker cai e o pipeline de eventos para.

**O que reduz muito a gravidade**: a arquitetura trata o Kafka como **transporte**, não como fonte de
verdade. Confirmei o padrão outbox transacional:
- o evento é persistido em `OutboxEvent` na **mesma transação** da escrita de negócio;
- o relay publica e só então marca `PUBLISHED` — `markPublished(event.id)` acontece **depois** de
  `await this.publisher.publish(event)`
  ([outbox.service.ts:177,421-434,624](restaurant-os/services/api/src/domain-events/outbox.service.ts));
- o producer usa `acks: -1` e modo `idempotent`
  ([kafka-integration-event-publisher.ts:91,166](restaurant-os/services/api/src/domain-events/kafka-integration-event-publisher.ts));
- há verificação de ordem por predecessor
  ([outbox.service.ts:395](restaurant-os/services/api/src/domain-events/outbox.service.ts):
  `AND predecessor."status" <> 'PUBLISHED'`);
- o consumidor é idempotente via `InboxMessage` + `KafkaInboxAttempt`.

Portanto: **perder o broker não perde dados** — perde disponibilidade do pipeline até o broker voltar,
e então o outbox redrive republica. Isso é engenharia correta.

Segundo ponto: em 100× o tráfego, o volume de 5 GB com RF=1 e 3 partições por tópico passa a ser o
limite. O comentário no entrypoint já dimensionou para o plano atual (~1,5 GiB para 8 tópicos + 384
MiB de DLQ) — em 100× essa conta não fecha.

**Correção sugerida** Para o curto prazo, aceitar RF=1 é defensável **por causa do outbox** — mas
documentar essa dependência explicitamente, porque a segurança vem do Postgres, não do broker. Para
crescer: 3 brokers com RF=3, e alertar sobre `retention.bytes` aproximando do cap do volume.

## C5 — Nenhuma réplica declarada, nenhum limite de recurso

**Evidência** Busca por `memory|cpu|replicas|numReplicas` nos 6 arquivos `railway.json`: o **único**
resultado é `numReplicas: 1` no redpanda. Os serviços `api`, `worker`, `worker-outbound`,
`worker-analytics`, `kafka-consumer` e `web` **não declaram** contagem de réplicas nem limites de
CPU/memória.

**Impacto**
- A API roda com o default da plataforma (1 instância) a menos que alguém configure no painel.
  Escalar não é uma mudança de código — é uma ação manual não versionada, e portanto não reprodutível.
- Sem limite de memória, um vazamento (por exemplo o cache sem eviction de C13, ou um `findMany` sem
  `take` de P9 carregando uma tabela) consome tudo até o OOM killer da plataforma derrubar o processo.
  Com `restartPolicyMaxRetries: 3`, três OOMs consecutivos e o serviço fica fora.
- Sem limite de CPU, um relatório pesado degrada o atendimento operacional no mesmo processo — não há
  isolamento entre a carga de leitura analítica e a de escrita transacional.

**O código está pronto para múltiplas instâncias** — verifiquei:

| Estado potencialmente local | Como é resolvido |
|---|---|
| Sessões WebSocket | `@socket.io/redis-adapter` ([realtime.gateway.ts:663](restaurant-os/services/api/src/realtime/realtime.gateway.ts)) |
| Salas/broadcast | Redis pub/sub + `@socket.io/redis-emitter` |
| Ownership de job agendado | `BackgroundJobLease` no banco + `BackgroundJobWatermark` |
| Filas | BullMQ no Redis (compartilhado) |
| Rate limit | Redis (com fallback — ver C7) |
| Sessão de usuário | JWT + `RefreshToken` no banco; **nada em memória** |
| Idempotência | tabela `IdempotencyKey` no banco |
| Arquivos em disco local | nenhum no caminho HTTP (verificado na Fase 2) |
| Estado em módulo | apenas 3 `Set` de constantes (`STOPWORDS`, `sessionScopedPermissions`, `loggedEvents`) — imutáveis, sem problema |

O único estado de instância problemático é o cache do compositor de IA (C13) e o fallback do rate
limit (C7).

**Correção sugerida** Declarar `numReplicas` e limites de recurso nos `railway.json` — infraestrutura
como código, não configuração de painel. Começar com api=2 (para ter rolling deploy sem janela) e
manter os workers em 1 por lane (o lease já garante que 2 não colidiriam, mas 1 basta).

## C6 — Sem `statement_timeout` global
Detalhado em **P11** da Fase 3. Repito aqui pela consequência de resiliência: sem limite de tempo de
query, um plano ruim consome um slot de um pool de 10 indefinidamente. Como `/api/health/ready`
também usa o pool ([health.controller.ts:36](restaurant-os/services/api/src/health/health.controller.ts)),
a saturação faz o healthcheck falhar → Railway reinicia → a query é reexecutada → **loop de restart
que não converge**. Um problema de performance vira uma indisponibilidade que se auto-mantém.

**Correção** `options: '-c statement_timeout=10000'` no `Pool`, e considerar um pool separado (2
conexões) só para o healthcheck, de forma que a prova de vida não compita com a carga.

---

# 🟡 Médio

## C7 — Rate limit degrada para memória local
[redis-throttler.storage.ts:113-127](restaurant-os/services/api/src/rate-limit/redis-throttler.storage.ts):
em qualquer erro do Redis, cai para `ThrottlerStorageService` em memória. É **fail-safe**, não
fail-open — correto como decisão. Mas com N instâncias o limite efetivo passa a ser **N × 100
req/min**, e o comportamento muda silenciosamente (só um `logger.warn`). Não há métrica nem alerta
para "throttler em modo degradado". **Correção**: expor um gauge
`restaurant_os_throttler_degraded` e alertar.

## C8 — Idempotência HTTP é opt-in pelo header
[http-idempotency.interceptor.ts:60-66](restaurant-os/services/api/src/domain-events/http-idempotency.interceptor.ts):
```ts
if (!user || rawKey === undefined) return next.handle();
```
Sem o header `Idempotency-Key`, a requisição passa **sem proteção**. O frontend próprio sempre envia
(gera um UUID por chamada não-segura em
[api.ts:187-197](restaurant-os/apps/web/src/lib/api.ts)), então o caminho principal está coberto. Os
descobertos são: 14 rotas com `@SkipHttpIdempotency` (algumas legitimamente, como auth e webhooks), e
qualquer cliente que não seja o SPA — integrações, scripts, retry manual de operador.

Nuance importante: **o frontend gera uma chave nova a cada chamada**, então um clique duplo do usuário
produz duas chaves diferentes e **duas operações**. A idempotência protege contra retry de rede
(mesma chave reenviada pelo `fetch`), não contra duplo envio pelo usuário. A proteção contra duplo
clique tem de ser no botão — a Fase 5 verifica isso.

**Correção** Para operações financeiras (`/bills/:id/payments`, `/cash-registers/*`), exigir o header
(400 se ausente) em vez de aceitar sem proteção.

## C9 — Um único Postgres primário para tudo
Não há read replica. O mesmo primário atende: escrita transacional do serviço (pedidos, contas,
caixa), leitura operacional (mesas, filas), **agregações de relatório** (19 `aggregate`/`groupBy` em
`reports.service.ts`, sem cache — P14), projeções por evento, e as varreduras dos 11 jobs agendados.

**Impacto em 10×** Um gerente abrindo o relatório trimestral durante o jantar compete pelo mesmo
recurso que o garçom lançando pedido. Sem `statement_timeout` (C6) e sem os índices compostos de data
(P5), essa competição é ilimitada.

**Correção** Ordem de custo crescente: (1) cache de relatório (P14) — resolve a maior parte;
(2) índices de P3/P5; (3) `statement_timeout`; (4) read replica com roteamento das leituras
analíticas, só se (1-3) não bastarem.

## C10 — 34 de 51 migrações criam índice sem `CONCURRENTLY`
**Evidência** 51 arquivos de migração contêm `CREATE INDEX`; apenas **17** usam `CONCURRENTLY`.

Há um contrato de CI que exige o padrão seguro para um conjunto específico
([onda3-online-migrations.contract.spec.ts:128,147,159](restaurant-os/services/api/src/database/onda3-online-migrations.contract.spec.ts)),
inclusive verificando `SET LOCAL lock_timeout = '5s'` — ou seja, a equipe sabe fazer migração online e
o fez onde importava (a "Onda 3"). O gate simplesmente não cobre migrações novas fora daquele
conjunto.

`CREATE INDEX` sem `CONCURRENTLY` toma **ACCESS EXCLUSIVE** na tabela: nenhuma leitura, nenhuma
escrita, até terminar. Em tabela vazia (migração que cria a tabela junto) é instantâneo e inofensivo —
provavelmente o caso da maioria dos 34. Em `Order`/`OrderItem`/`AuditLog` com milhões de linhas, é
**parada total do restaurante** durante o `preDeployCommand`.

Também: 4 migrações contêm `DROP COLUMN`/`DROP TABLE`/`ALTER COLUMN TYPE`/`SET NOT NULL` — operações
não reversíveis. Não existe migração `down` no Prisma; o rollback depende de restore, que não existe
(C1).

**Correção** Estender o contrato de CI para **toda** migração: `CREATE INDEX` em tabela pré-existente
exige `CONCURRENTLY` + `lock_timeout`. Automatizável — o spec atual já tem o parser.

## C11 — Faltam alertas para os riscos que esta auditoria encontrou
**Evidência** 16 alertas em [alerts.yml](restaurant-os/deploy/observability/prometheus/alerts.yml),
cobrindo bem a infraestrutura: `ApiTargetMissing`, `ApiReadinessFailed`, `DatabaseNotReady`,
`TelemetryTargetMissing`, `JobsReadinessFailed`, `WorkerMissing`, `WorkerLaneMissing`,
`JobsSnapshotStale`, `DeadLetterPresent`, `HttpLatencyP*`, `HttpErrorRateHigh`, `OutboxNotReady`,
`OutboxDeadLetterPresent`, `OutboxStaleProcessing`, `OutboxBacklogOld`, `CollectorExportFailures`.

Lacunas, mapeadas contra os achados das fases anteriores:

| Alerta ausente | Achado que ele cobriria |
|---|---|
| `tenant_guard_violation` > 0 | **A1** — o guard em modo `log` grava a violação e ninguém vê |
| Taxa de HTTP 429 | **C2/A4** — o rate limit estourando é invisível hoje |
| Throttler em modo degradado | **C7** |
| Idade do último backup | **C1** — não há métrica porque não há backup |
| Falha de login / lockout acima da linha de base | **A7/A9** — ataque de enumeração ou DoS de lockout |
| Latência e custo da API da Anthropic | **P7** — request de minutos preso |
| Conexões do pool em uso vs. `max` | **C3** — saturação antes do sintoma |
| `P2028` (transação expirada) | **P8** — pedido grande falhando ao ir para a cozinha |
| Sinal de negócio (nenhum pedido em X min no horário de serviço) | detecta falha silenciosa que nenhuma métrica técnica pega |

O último é o mais valioso: todos os 16 alertas atuais são técnicos. Um restaurante pode estar com a
API 200 OK, worker saudável, outbox vazio — e **nenhum pedido chegando à cozinha** por um bug de
projeção. Nada alertaria.

## C12 — Sem breaker de disponibilidade nas integrações
Existe circuit breaker de **custo** para o Claude
([cost-guard.ts](restaurant-os/services/api/src/core-ai/common/cost-guard.ts),
[assistant-chat.service.ts:612](restaurant-os/services/api/src/core-ai/chat/assistant-chat.service.ts)) —
bom, e incomum de ver. E há backoff com contagem de falhas consecutivas nos monitores
([deadline.monitor.ts:12,26,83](restaurant-os/services/api/src/deadlines/deadline.monitor.ts)).

Para as integrações externas (iFood, Nuvem Fiscal, PagSeguro, Nominatim, OSRM) o padrão é marcar a
conexão como `DEGRADED`
([integration-sync.service.ts:347,710](restaurant-os/services/api/src/integrations/integration-sync.service.ts))
com retry e backoff — um breaker "de estado", sem half-open explícito. Combinado com o timeout e o
limite de resposta do `FetchHttpTransport` e o `redirect: 'error'`, o isolamento de falha é adequado.
A lacuna real é o **timeout ausente no cliente Anthropic** (P7), que é o único caminho externo sem
prazo.

**Registro positivo**: `WebhookFairScheduler` com semáforo global (20) e por tenant (2)
([webhook-http.client.ts:184-217](restaurant-os/services/api/src/webhooks/webhook-http.client.ts))
garante que um tenant com endpoint lento não monopolize a saída — isolamento de vizinho ruidoso feito
corretamente.

## C13 — Cache de evidências da IA: por processo e sem eviction
[anthropic-composer.ts:100-104,238](restaurant-os/services/api/src/core-ai/reasoning/anthropic-composer.ts):
`private readonly cache = new Map<...>()` com `cacheTtlMs` de 180 s. `cache.set` existe; `cache.delete`
e `cache.clear` **não existem em nenhum lugar do arquivo**. Consequências: (a) entradas expiradas
nunca saem do `Map` → crescimento monotônico de heap, sem limite de memória declarado (C5);
(b) sendo por processo, com 2+ instâncias o hit rate cai e o mesmo prompt é pago duas vezes.

**Correção** Mover para Redis (resolve ambos) ou, no mínimo, varredura periódica de expirados com
limite de tamanho.

## C14 — Lockout de conta é global; o atacante escala horizontalmente
Detalhado em **A7** da Fase 1. Sob a lente de escala: o contador de falhas é **por conta** e o
throttle é **por IP**. Um atacante com 50 IPs residenciais tem 250 tentativas/min contra qualquer
conta e pode manter N contas permanentemente bloqueadas com custo trivial. O defensor não tem
contramedida — não há allowlist de IP, não há CAPTCHA, não há caminho de desbloqueio operacional.

---

# Ordem em que os gargalos estouram

## Primeiro gargalo: **rate limit por IP (C2)**

**Carga aproximada de ruptura**: **1 restaurante** com uma aba em modo degradado (~99 req/min contra
o teto de 100), ou **2 restaurantes ativos** se `TRUST_PROXY` não estiver configurado.

Este é o gargalo com a menor carga de ruptura de todo o sistema, e o mais barato de consertar. Estoura
antes de qualquer recurso real (CPU, memória, conexões, disco) chegar perto do limite. Pior: dispara
exatamente durante instabilidade de rede, transformando uma degradação tolerável em queda total.

*Correção*: `TRUST_PROXY` obrigatório + tracker por usuário + limites por classe de rota + backoff no
fallback de polling do frontend. Todos são mudanças pequenas.

## Segundo gargalo: **pool de conexões × preâmbulo de autenticação (C3 + P1)**

**Carga aproximada de ruptura**: **~20-40 req/s por instância de API**, o que corresponde a algo como
**3-6 restaurantes ativos simultâneos** (assumindo ~25 req/min por dispositivo saudável e ~8
dispositivos por restaurante), ou **1 restaurante** durante o burst de abrir a aba IA (44 queries
paralelas × 5 round-trips = 220 conexões requisitadas contra um pool de 10).

A saturação não é graciosa: `connectionTimeoutMillis: 5_000` faz as requisições excedentes falharem
com erro após 5 segundos de espera. E como o healthcheck usa o mesmo pool (C6), a saturação pode
disparar restart em loop.

*Correção*: `relationJoins` ou cache de `authUser` por `authVersion`. Ganho de ~5× sem tocar em infra.
Este é o melhor retorno por esforço de toda a auditoria.

## Terceiro gargalo: **Postgres primário único, sem timeout e sem cache de relatório (C6 + C9 + P14)**

**Carga aproximada de ruptura**: entre **10 e 30 restaurantes ativos**, ou muito antes se alguém abrir
um relatório de intervalo longo durante o horário de pico. As agregações de relatório não têm cache
(P14), não têm índice composto de data em 4 tabelas (P5), não têm `statement_timeout` (C6) e
carregam sessões inteiras em memória (P13). Uma consulta de 12 meses numa `ExternalPaymentRecord`
sem índice adequado pode ocupar um slot do pool por minutos, e nada a interrompe.

*Correção*: cache de agregações históricas (que são imutáveis por definição) + os 5 índices compostos
+ `statement_timeout`. Read replica só depois, se necessário.

### Quarto, para registro
**Redpanda com 1 broker / RF=1 (C4)** e **retenção limitada a 5 GB**. Não é o quarto por gravidade
— é o quarto porque o outbox transacional protege os dados. Estoura como **indisponibilidade do
pipeline**, não como perda, e a carga de ruptura é o volume de eventos aproximando 5 GB.

---

# Anexo: o que foi verificado e está correto

## Estado distribuído — pronto para escalar
Verifiquei cada categoria de estado local que impediria N instâncias. Resultado na tabela de **C5**:
WebSocket com adapter Redis, filas no Redis, ownership de cron por lease no banco, sessão sem estado
em memória, idempotência em tabela, zero arquivo em disco local no caminho HTTP. O único estado de
módulo são 3 `Set` de constantes imutáveis. **Não há impedimento arquitetural para escalar
horizontalmente** — só falta declarar réplicas (C5).

## Ownership de job agendado — resolvido corretamente
`BackgroundJobLease` (lease distribuído com heartbeat — o env schema valida que
`HEARTBEAT_TTL_MS > HEARTBEAT_INTERVAL_MS`,
[env.schema.ts:818-826](restaurant-os/services/api/src/config/env.schema.ts)),
`BackgroundJobWatermark` para retomada, `background-job-topology.ts` com rollout por lane e fallback
seguro para o topology legado se o valor for desconhecido — *"Um valor desconhecido nunca muda
ownership em producao: ele volta ao topology legado e evita dois schedulers donos do mesmo job durante
rollout/rollback"*
([background-job-topology.ts:16-19](restaurant-os/services/api/src/background-jobs/background-job-topology.ts)).
Esse é exatamente o cuidado que evita jobs duplicados durante deploy.

## Idempotência e exatamente-uma-vez — bem construído
- **Outbox transacional**: evento persistido na mesma transação da escrita; `markPublished` só depois
  do ack; verificação de ordem por predecessor; quarentena de publisher
  (`OutboxPublisherQuarantine`); redrive administrativo.
- **Inbox idempotente**: `InboxMessage` + `KafkaInboxAttempt` com dedup por chave e estados de
  tentativa.
- **Idempotência HTTP**: tabela `IdempotencyKey` escopada por tenant+filial+rota+usuário, com lock
  advisory na admissão ([idempotency.service.ts:122](restaurant-os/services/api/src/domain-events/idempotency.service.ts)).
- **Idempotência financeira**: há um spec dedicado
  ([financial-idempotency.integration.spec.ts](restaurant-os/services/api/src/domain-events/financial-idempotency.integration.spec.ts))
  e `ExternalPaymentRecord` tem `@@unique([tenantId, branchId, idempotencyKeyId])`.
- **Producer Kafka**: `idempotent: true`, `acks: -1`.
- O CI **prova** o caminho ponta a ponta com broker real: `test:outbox-kafka:process` sobe um Redpanda
  pinado por digest e verifica a recuperação do outbox.

## Condições de corrida — tratadas com locks explícitos e centralizados
**101 ocorrências** de lock explícito (`pg_advisory_xact_lock` ou `FOR UPDATE`). A política está
centralizada em [transaction-locks.ts](restaurant-os/services/api/src/database/transaction-locks.ts),
com o comentário certo: *"Keeping the SQL here makes the locking policy explicit and prevents each
service from inventing a subtly different query"*. Cobre `RestaurantTable`, `Bill` e os demais
agregados cujas transições precisam ser serializadas.

Casos específicos verificados:
- **Estoque**: leitura-modificação-escrita sob lock, com invariante de saldo negativo controlada por
  configuração da filial e mensagem explícita
  ([stock.service.ts:63](restaurant-os/services/api/src/inventory/stock.service.ts)); usa
  `Prisma.Decimal`, não float.
- **Emissão de token de identidade**: `pg_advisory_xact_lock` serializa revoke+create, com o
  raciocínio documentado — *"Sem este lock, duas emissoes concorrentes poderiam revogar o mesmo
  snapshot e criar dois segredos simultaneamente validos"*
  ([identity-action.service.ts:49-54](restaurant-os/services/api/src/auth/identity-action.service.ts)).
- **Rotação de refresh token**: compare-and-delete atômico com verificação de `count`
  ([auth.service.ts:405-416](restaurant-os/services/api/src/auth/auth.service.ts)).
- **Challenge de MFA**: `updateMany` condicional com `claimed.count !== 1`.
- **Último owner do tenant**: invariante protegida por lock antes da checagem
  ([users.service.ts:379-391](restaurant-os/services/api/src/users/users.service.ts)).
- **Faturamento**: lock advisory por `provider:eventId`
  ([billing.service.ts:45](restaurant-os/services/api/src/commercial/billing.service.ts)).

Não encontrei nenhum contador incrementado sem lock nem geração de código único suscetível a corrida.

## Degradação — falha fechada nos lugares certos
- **Redis ausente em produção**: os jobs **não** caem silenciosamente para inline. O runtime marca
  `production-missing-redis` / `production-inline-blocked`
  ([runtime-flags.ts:18-19](restaurant-os/services/api/src/config/runtime-flags.ts)) e
  `/api/health/background-jobs` responde **503**
  ([background-jobs.controller.ts:13-18](restaurant-os/services/api/src/background-jobs/background-jobs.controller.ts)).
  A documentação de deploy reforça: *"nunca mude `BACKGROUND_JOBS_MODE` para `inline` em producao"*.
- **Kafka ausente**: opt-in por `KAFKA_ENABLED` com modo `auto` que detecta brokers
  ([runtime-flags.ts:39-51](restaurant-os/services/api/src/config/runtime-flags.ts)). Sem broker, o
  outbox **permanece persistido** e o publisher não liga — nada é perdido, só não é propagado. O
  preflight recusa `OUTBOX_RELAY_ENABLED=true` sem Kafka.
- **Auditoria**: `best-effort` com `.catch()` no login (para não quebrar o fluxo) mas
  **fail-closed** na impersonação (acesso privilegiado sem trilha não acontece). A distinção é
  deliberada e correta.
- **`/metrics`**: fail-closed em produção sem `METRICS_TOKEN`.
- **Falha de bootstrap do worker**: erro sanitizado (credenciais e tokens redigidos) antes de ir para
  stderr ([worker.ts:43-51](restaurant-os/services/api/src/worker.ts)).

## Observabilidade — a parte mais forte do sistema
- **Correlation ID**: `x-request-id` aceito do cliente ou gerado, devolvido no response header, e
  presente em todo log estruturado junto do `traceId`
  ([http-observability.interceptor.ts:66,71,101-102](restaurant-os/services/api/src/observability/http-observability.interceptor.ts)).
  `correlationId` também é propagado nos eventos de domínio
  ([domain-events.service.ts:89,175](restaurant-os/services/api/src/domain-events/domain-events.service.ts)),
  então é possível ligar uma requisição HTTP ao evento que ela gerou e ao efeito assíncrono.
- **Métricas**: endpoint Prometheus com histograma de duração, contador por rota/status, gauge de
  in-flight, e saúde de dependências (`observeDependency` para `database` e `outbox`).
- **Tracing**: OpenTelemetry com exportador OTLP e um **exportador que preserva privacidade** por
  allowlist de atributos ([privacy-preserving-trace-exporter.ts](restaurant-os/services/api/src/telemetry/privacy-preserving-trace-exporter.ts)).
- **Stack completa versionada**: Prometheus + Alertmanager + Grafana (com dashboard provisionado) +
  Tempo + OTel Collector + Blackbox, tudo em [deploy/observability](restaurant-os/deploy/observability),
  com **validação no CI** (`observability:validate` roda `promtool check config`, `check rules`,
  `test rules`, e valida collector/alertmanager/tempo/blackbox).
- **Testes de regra de alerta**: existe `alerts.test.yml` e o CI executa `promtool test rules`.

**Resposta honesta à pergunta "você diagnosticaria um incidente às 3h da manhã?"**
Para um incidente **técnico**: sim, com folga — request id, trace, métricas por rota, saúde de
dependências, DLQ visível, runbooks em `docs/resposta-a-incidentes.md` e
`docs/ai-action-execution-runbook.md`. Está entre os melhores que já vi num produto deste porte.
Para um incidente de **negócio ou de isolamento** (dados de outro tenant vazando, pedidos não
chegando à cozinha): não — falta o alerta de `tenant_guard_violation` e qualquer sinal de negócio
(C11). E se o incidente exigir **restaurar dados**, não há o que restaurar (C1).

## Shutdown gracioso — implementação de referência
[graceful-shutdown.ts](restaurant-os/services/api/src/telemetry/graceful-shutdown.ts): handlers de
`SIGTERM`/`SIGINT` instalados **tanto na API**
([api-entrypoint.ts:44](restaurant-os/services/api/src/api-entrypoint.ts)) **quanto no worker**
([worker-entrypoint.ts:63](restaurant-os/services/api/src/worker-entrypoint.ts)); orçamento de tempo
repartido entre fechar a aplicação (2/3) e dar flush na telemetria (1/3); watchdog que força saída no
limite global; e o cuidado de observar a promise original após timeout para não gerar
`unhandledRejection`. O `app.close()` do Nest dispara os `onModuleDestroy` — e há 12+ serviços que os
implementam (BullMQ, Redis, consumidor Kafka, timers de monitor, pool do Prisma). Combinado com
`drainingSeconds: 45` e `overlapSeconds: 30` nos `railway.json`, o rolling deploy não corta requisição
em voo.

## Health checks
Três níveis, com a distinção certa: `/api/health` é **liveness** e não toca o banco (barato para o
balanceador); `/api/health/ready` é **readiness** e confirma o banco com timeout configurável;
`/api/health/operations/outbox` é observação de pipeline, com o aviso explícito no código de **não
usar como gatilho de restart** — *"Monitorar sem usar como gatilho de restart da API"*
([health.controller.ts:66](restaurant-os/services/api/src/health/health.controller.ts)). Essa
distinção é onde a maioria dos sistemas erra e causa restart em cascata.

## Preflight de deploy
`production-deploy-preflight.ts` valida por perfil (api/worker/consumer) e falha fechada em ~15
condições: `KAFKA_BROKERS` quando Kafka está ligado, `SECRETS_MASTER_KEY` quando o fiscal está ligado,
`REDIS_URL`, adapter e emitter de realtime, `WORKER_HEALTH_ENABLED`, versão da chave de MFA,
coerência entre `OUTBOX_RELAY_ENABLED` e Kafka. Roda no `preDeployCommand` **e** no `startCommand`.
É um mecanismo excelente — e é exatamente por isso que **A1** (`TENANT_GUARD_MODE`) e **A2**
(`TRUST_PROXY`) ficarem de fora dele é uma inconsistência que vale corrigir: o lugar já existe.

---

## O que não pude verificar

| Item | Por que | Como verificar |
|---|---|---|
| `max_connections` do Postgres vs. as 50 conexões (C3) | Detalhe do provedor | `SHOW max_connections;` e `SELECT count(*) FROM pg_stat_activity;` no pico |
| Número real de réplicas configurado no painel Railway (C5) | Não é versionado | Painel → cada serviço → Replicas; e então declarar no `railway.json` |
| Se algum backup manual já foi feito e onde está (C1) | Fora do repositório | Perguntar ao operador; e verificar `restaurant-os/artifacts/backups/` (gitignorado) |
| Carga real de ruptura de cada gargalo | Não há teste de carga no repositório | k6/Artillery: rampa de 1→50 usuários no fluxo login → abrir mesa → pedido de 10 itens → cozinha → fechar conta, medindo p95 e a taxa de 429/500 |
| Se as 34 migrações sem `CONCURRENTLY` (C10) rodaram em tabela vazia | Exige auditar cada arquivo contra a ordem de criação | Script que cruze cada `CREATE INDEX` com a migração que criou a tabela; ou simplesmente exigir `CONCURRENTLY` de agora em diante |
| Comportamento real com Redis fora (C7) | Precisa de ensaio controlado | Em staging: parar o Redis e observar 429/503, os logs de fallback e a recuperação |
| Se o outbox realmente se recupera após perda do broker (C4) | O CI prova o caminho felizes; não prova perda de volume | Ensaio: apagar o volume do Redpanda em staging com eventos pendentes e verificar o redrive |

---

*Próxima fase: `05-design.md` — design e UX em todas as telas.*
