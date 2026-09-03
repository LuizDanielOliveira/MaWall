# Runbook — pool do Postgres saturado

Alertas ligados a este runbook: `MaWallPostgresPoolUsageHigh` (aviso, SEV2) e
`MaWallPostgresPoolWaiting` (crítico, SEV1), ambos em
`deploy/observability/prometheus/alerts.yml`, com resposta e critério de
encerramento em
[resposta a incidentes](../resposta-a-incidentes.md#mawallpostgrespoolusagehigh).

## Por que este incidente é diferente de "Postgres cheio"

Cada réplica da API abre UM `pg.Pool` (`services/api/src/database/prisma.service.ts`),
com `DATABASE_POOL_SIZE` conexões (padrão 10). Esse pool atende o tráfego,
os jobs que rodam na réplica **e** `/health/ready`. Quando os slots acabam,
a consulta da prontidão entra na mesma fila que as requisições, o `pg.Pool`
recusa quem espera mais de `connectionTimeoutMillis` (5 s) e a réplica passa a
responder "não pronta" mesmo com o servidor PostgreSQL saudável e longe de
`max_connections`. O orquestrador reinicia a réplica, a query que segurava o
slot é reexecutada na réplica nova e o ciclo recomeça. Os alertas de
`max_connections` (`MaWallPostgresConnectionsHigh`/`Critical`) **não** veem
isso: o servidor está tranquilo, quem está esgotado é o pool de uma réplica.

## Sintoma

- `/health/ready` intermitente ou negado em uma réplica enquanto
  `/health/live` responde e o servidor PostgreSQL aceita conexões.
- p95 HTTP subindo em degrau, timeouts de 5 s ("timeout exceeded when trying
  to connect") no log da API sem erro de SQL.
- Reinícios em cascata da API sem deploy em andamento.
- `restaurant_os_postgres_observability_ready 0` na mesma janela: a sonda de
  capacidade usa o mesmo pool e fica cega junto (`MaWallPostgresObservabilityBlind`
  pode acompanhar).

## Métricas

| Série                                                                | O que diz                                                             | Alerta                                           |
| -------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------ |
| `restaurant_os_postgres_pool_usage_ratio`                            | `busy / DATABASE_POOL_SIZE` da réplica; `1` = todos os slots ocupados | `MaWallPostgresPoolUsageHigh` (> 0,80 por 5 min) |
| `restaurant_os_postgres_pool_waiting_requests`                       | requisições na fila do pool esperando slot                            | `MaWallPostgresPoolWaiting` (> 0 por 2 min)      |
| `restaurant_os_postgres_pool_connections{state="total\|idle\|busy"}` | conexões abertas por estado                                           | painel (Grafana: fila do pool)                   |
| `restaurant_os_postgres_observability_ready`                         | a sonda de capacidade conseguiu um slot                               | `MaWallPostgresObservabilityBlind`               |

As três gauges do pool são séries obrigatórias do `remote_write` de produção
(`scripts/lib/production-observability.mjs`, `REMOTE_WRITE_REQUIRED_SERIES`):
estreitar o allowlist a ponto de derrubá-las reprova o contrato.

Prova executável do encadeamento (pool cheio → fila → sonda cega → prontidão
negada → recuperação):
`services/api/src/observability/postgres-pool-saturation.integration.spec.ts`
(suite `pnpm --filter api test:integration`, Postgres real).

## O que fazer, nesta ordem

1. **Confirme que é o pool, não o servidor.** Compare
   `restaurant_os_postgres_pool_usage_ratio` (por réplica) com
   `restaurant_os_postgres_connection_usage_ratio` (servidor). Pool em `1`
   com servidor abaixo de 80% é este runbook; servidor acima de 80% é
   `MaWallPostgresConnectionsHigh`.
2. **Ache a query patológica antes de mexer em capacidade.** No PostgreSQL:

   ```sql
   SELECT pid, state, wait_event_type, now() - query_start AS running_for,
          left(query, 120) AS query
   FROM pg_stat_activity
   WHERE datname = current_database() AND state <> 'idle'
   ORDER BY query_start;
   ```

   Procure transações longas (`idle in transaction`), locks (`wait_event_type =
'Lock'`) e a mesma consulta repetida em vários `pid`. O
   `statement_timeout` padrão da API é 10 s (`DATABASE_STATEMENT_TIMEOUT_MS`);
   uma consulta que segura um slot por mais tempo veio de um job que elevou o
   limite por transação (`SET LOCAL statement_timeout`) ou de uma transação
   interativa que ficou aberta esperando I/O externo (provedor de pagamento,
   webhook). Esse último caso é defeito de código, não de capacidade:
   `PrismaService.hasAmbientTransaction()` existe para recusá-lo na origem.

3. **Contenha com a menor mudança reversível.** Encerre a sessão ofensora
   (`SELECT pg_cancel_backend(pid)`; `pg_terminate_backend` só se o cancel não
   surtir efeito), reduza concorrência não crítica (jobs, relatórios) ou reverta
   o release que introduziu a query. Não desabilite readiness.
4. **Só então ajuste `DATABASE_POOL_SIZE`**, e dentro do orçamento global:
   `réplicas × DATABASE_POOL_SIZE + workers + reserva administrativa` precisa
   ficar abaixo de `max_connections`. Subir o pool de cada réplica sem esse
   cálculo troca este incidente por `MaWallPostgresConnectionsCritical`.
5. **Encerre** depois de duas janelas de avaliação com
   `restaurant_os_postgres_pool_waiting_requests 0`, ocupação abaixo de 0,80,
   `restaurant_os_postgres_observability_ready 1` e prontidão estável em todas
   as réplicas. Registre a query e o release no postmortem quando houve
   reinício em cascata.

## O que NÃO fazer

- Não desligar a sonda de capacidade nem `/health/ready` para "parar o
  restart": o restart é o sintoma, a fila é a causa.
- Não zerar `DATABASE_STATEMENT_TIMEOUT_MS`: sem teto por statement uma
  consulta patológica segura o slot indefinidamente e o restart não converge.
- Não subir `DATABASE_POOL_SIZE` por réplica sem recalcular o orçamento de
  `max_connections`.
