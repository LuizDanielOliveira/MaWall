# Baseline de observabilidade

**Status:** fundação executável para API, worker e filas; sem dependência de
SaaS; collector, dashboards e alertas externos ainda são gates de homologação.

Este baseline combina correlação W3C, access logs estruturados, métricas
Prometheus, readiness de PostgreSQL e BullMQ e traces OpenTelemetry/OTLP
desabilitados por padrão. Veja também [OpenTelemetry e OTLP](./opentelemetry-otlp.md)
e [operação dos background jobs](./background-jobs-operacao.md).

## Endpoints e contexto

- `GET /api/health`: liveness do processo; não toca dependências.
- `GET /api/health/ready`: readiness do PostgreSQL e duração do probe.
- `GET /api/health/background-jobs`: modo, papel e snapshot operacional da fila;
  retorna 503 quando o modo `queue` está degradado ou quando produção ficou sem
  Redis/tentou usar o fallback `inline` bloqueado.
- `GET /api/metrics`: exposição Prometheus 0.0.4.
- `x-request-id`: preserva somente UUID, ULID ou hexadecimal opaco; demais
  formatos são substituídos por UUID local.
- `traceparent`: aceita somente W3C v00 válido e usa o span OTel ativo quando o
  SDK está habilitado.

O contexto assíncrono local contém apenas `requestId`, `traceId`, `spanId` e
flags. Headers, corpo, usuário, tenant e dados pessoais não são copiados.

## Proteção de `/api/metrics`

```dotenv
HTTP_ACCESS_LOG_ENABLED=true
METRICS_ENABLED=true
HEALTH_DATABASE_TIMEOUT_MS=2000
# Em produção: segredo aleatório com pelo menos 32 caracteres.
METRICS_TOKEN=troque-por-um-segredo-gerado-e-rotacionavel
```

- `METRICS_ENABLED=false`: endpoint se comporta como não encontrado.
- Desenvolvimento/teste sem token: scrape local permitido.
- Produção sem token: falha fechado e responde como não encontrado.
- Token configurado: exige bearer token e comparação em tempo constante.
- A resposta usa `Cache-Control: no-store`.

O token deve ficar no gestor de segredos. Mesmo com autenticação, prefira rede
privada e conta de scrape dedicada.

## Métricas HTTP, processo e banco

| Métrica                                           | Tipo      | Uso                         |
| ------------------------------------------------- | --------- | --------------------------- |
| `restaurant_os_http_requests_total`               | counter   | tráfego e taxa de erro      |
| `restaurant_os_http_request_duration_seconds`     | histogram | p50/p95/p99                 |
| `restaurant_os_http_requests_in_flight`           | gauge     | saturação HTTP              |
| `restaurant_os_dependency_ready`                  | gauge     | último estado do PostgreSQL |
| `restaurant_os_dependency_probe_duration_seconds` | gauge     | latência do probe           |
| `restaurant_os_process_uptime_seconds`            | gauge     | reinícios e estabilidade    |
| `restaurant_os_process_resident_memory_bytes`     | gauge     | pressão de memória          |

As únicas labels HTTP são `method`, `route` e `status_code`. `route` usa o
template cadastrado, como `/orders/:id`, ou `Controller.handler`. URL concreta,
query, tenant, usuário, request ID e trace ID nunca viram labels.

Essas métricas vivem na memória de cada réplica; o Prometheus deve coletar
todas as réplicas e seus counters reiniciam com o processo.

## Métricas e readiness de background jobs

| Métrica                                                      | Tipo           | Uso                                    |
| ------------------------------------------------------------ | -------------- | -------------------------------------- |
| `restaurant_os_background_jobs_ready`                        | gauge          | decisão fail-closed atual              |
| `restaurant_os_background_jobs_snapshot_age_seconds`         | gauge          | frescor do probe Redis/BullMQ          |
| `restaurant_os_background_jobs_workers_active`               | gauge          | heartbeats ainda válidos               |
| `restaurant_os_background_jobs_worker_heartbeat_age_seconds` | gauge          | idade do heartbeat mais recente        |
| `restaurant_os_background_jobs_queue_jobs{state}`            | gauge          | profundidade por estado conhecido      |
| `restaurant_os_background_jobs_oldest_pending_age_seconds`   | gauge          | idade do pending mais antigo observado |
| `restaurant_os_background_jobs_processed_total{outcome}`     | counter lógico | conclusões/falhas mantidas pelo BullMQ |
| `restaurant_os_background_jobs_dead_letter_jobs`             | gauge          | envelopes na DLQ                       |
| `restaurant_os_background_jobs_scheduler_lag_seconds{job}`   | gauge          | atraso por scheduler allowlisted       |

Labels de fila são limitadas a estados e nomes definidos no código. Não há
tenant, entidade, ID de job ou payload. O snapshot fica não pronto quando não há
worker válido, o probe falha/expira, a DLQ não está vazia ou um scheduler
habilitado excede o lag permitido.

Os contadores BullMQ são derivados do Redis e obedecem à retenção/namespace da
fila; não têm o mesmo ciclo das métricas em memória da API. Limpar ou substituir
o Redis cria uma nova baseline operacional.

## Dependências auditadas

| Dependência                  | Criticidade atual                           | Sinal desta fatia                                               |
| ---------------------------- | ------------------------------------------- | --------------------------------------------------------------- |
| PostgreSQL                   | estado transacional crítico                 | readiness com timeout e métricas                                |
| Redis/BullMQ                 | crítico quando `BACKGROUND_JOBS_MODE=queue` | health próprio, heartbeat, depth, idade, lag, falhas e DLQ      |
| Redis de rate limit/realtime | degradável em partes do sistema             | ainda sem probe global único                                    |
| Kafka/outbox                 | opcional por configuração                   | span de publish e falha do relay; probe/alerta externo pendente |
| Anthropic                    | opcional; fallback determinístico           | custo, erro e latência online ainda pendentes                   |

PostgreSQL continua sendo a única dependência do readiness global da API. O
estado BullMQ usa endpoint próprio para que uma fila opcional não retire
indevidamente uma réplica HTTP; o orquestrador deve combinar os sinais conforme
o papel do deployment.

## Access log e tracing

Cada requisição não rotineira emite `http.request.completed` com método,
template da rota, status, duração, `requestId` e `traceId`. Corpo, query,
cookies, authorization, e-mail, IP, tenant e usuário não são registrados.
Probes saudáveis são omitidos; falhas continuam visíveis.

Quando OTel está ativo, API e worker exportam spans com uma allowlist final
antes da rede. Há spans HTTP/Express/PostgreSQL, jobs e publicação de outbox; o
`traceparent` confiável segue HTTP → outbox → Kafka. BullMQ e WebSocket ainda
não propagam contexto de uma origem externa.

## SLIs e SLOs iniciais

São hipóteses para o piloto e só devem virar compromisso comercial depois de
30 dias de dados representativos.

| SLI                                    | SLO inicial      | Janela           |
| -------------------------------------- | ---------------- | ---------------- |
| Disponibilidade HTTP sem 5xx           | 99,5%            | 30 dias          |
| Latência p95 de rotas operacionais     | menor que 750 ms | 15 min e 30 dias |
| Readiness do PostgreSQL                | 99,9%            | 30 dias          |
| Readiness dos jobs quando obrigatórios | 99,5%            | 30 dias          |
| Taxa de 5xx                            | menor que 1%     | 15 min           |

Exemplo PromQL para disponibilidade HTTP, excluindo probes:

```promql
sum(rate(restaurant_os_http_requests_total{route!~".*(health|metrics).*",status_code!~"5.."}[5m]))
/
sum(rate(restaurant_os_http_requests_total{route!~".*(health|metrics).*"}[5m]))
```

Alertas mínimos:

- 5xx acima de 2% por 10 minutos;
- p95 acima de 1 segundo por 15 minutos;
- PostgreSQL não pronto por 2 minutos;
- background jobs não prontos por duas coletas quando o modo fila é obrigatório;
- nenhum worker válido, snapshot expirado ou DLQ maior que zero;
- idade/lag da fila crescendo por mais de duas janelas;
- ausência de scrape de uma réplica por 2 minutos;
- memória residente crescendo continuamente por 30 minutos.

## Próximo gate

Subir collector e Prometheus em homologação, inspecionar o payload OTLP
redigido, definir retenção, dashboards e alertas testáveis e executar uma prova
de carga/falha de Redis. Error tracking precisa seguir a mesma política de
privacidade. Depois, propagar contexto por BullMQ/WebSocket e acrescentar sinais
online de Kafka e IA sem transformar dependências opcionais em falha global.
