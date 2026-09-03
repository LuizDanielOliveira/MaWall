# Baseline de observabilidade

**Status:** fundação executável para API, workers por lane, consumer Kafka,
filas e outbox; stack completa e 16 regras validadas localmente sem dependência
de SaaS. A matriz local da Onda 3 passou, mas a topologia ainda não foi
promovida: homologação compartilhada, produção e broker/TLS continuam
pendentes.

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

| Métrica                                           | Tipo      | Uso                                                                              |
| ------------------------------------------------- | --------- | -------------------------------------------------------------------------------- |
| `restaurant_os_http_requests_total`               | counter   | tráfego e taxa de erro                                                           |
| `restaurant_os_http_request_duration_seconds`     | histogram | p50/p95/p99                                                                      |
| `restaurant_os_http_requests_in_flight`           | gauge     | saturação HTTP                                                                   |
| `restaurant_os_dependency_ready`                  | gauge     | último estado por dependência (`database`, `background_jobs`, `fleet`, `outbox`) |
| `restaurant_os_dependency_probe_duration_seconds` | gauge     | latência do probe                                                                |
| `restaurant_os_process_uptime_seconds`            | gauge     | reinícios e estabilidade                                                         |
| `restaurant_os_process_resident_memory_bytes`     | gauge     | pressão de memória                                                               |

As únicas labels HTTP são `method`, `route` e `status_code`. `route` usa o
template cadastrado, como `/orders/:id`, ou `Controller.handler`. URL concreta,
query, tenant, usuário, request ID e trace ID nunca viram labels.

Essas métricas vivem na memória de cada réplica; o Prometheus deve coletar
todas as réplicas e seus counters reiniciam com o processo.

## Métricas de campo (RUM)

Todas as métricas acima são medidas **do lado do servidor**, e o servidor não
espera nada: entre um handler de 40 ms e uma vitrine que demora 6 s para pintar
no celular não há relação que a API consiga observar. As três séries abaixo são
a única medida deste repositório que vem do navegador do cliente e do garçom,
por `POST /api/public/v1/rum`.

| Métrica                                | Tipo      | Rótulos                                       |
| -------------------------------------- | --------- | --------------------------------------------- |
| `restaurant_os_rum_web_vital_seconds`  | histogram | `app`, `route`, `metric` (`lcp`/`inp`)        |
| `restaurant_os_rum_layout_shift_score` | histogram | `app`, `route`                                |
| `restaurant_os_rum_samples_total`      | counter   | `app`, `metric`, `connection`, `device_class` |

`route` é uma CLASSE de uma lista fechada de dez valores, e o servidor colapsa o
que não casa em `other`: o destino do campo é um rótulo, e rótulo aceito de fora
é cardinalidade aceita de fora. Não há tenant, filial, visitante, URL nem sessão.

A coleta nasce **desligada** (`VITE_RUM_SAMPLE_RATE` ausente = amostragem zero) e
as séries só existem depois da primeira amostra — ausência significa "ninguém
mediu", nunca "todo mundo dentro do SLO". `RUM_ENABLED=false` cala a coleta no
servidor sem rebuild. Como ler, os limites da aproximação de INP/CLS e as
consultas prontas estão em
[runbook de RUM](./runbooks/observability-rum.md).

## Métricas e readiness de background jobs

| Métrica                                                      | Tipo           | Uso                                    |
| ------------------------------------------------------------ | -------------- | -------------------------------------- |
| `restaurant_os_background_jobs_ready`                        | gauge          | decisão fail-closed atual              |
| `restaurant_os_background_jobs_snapshot_age_seconds`         | gauge          | frescor do probe Redis/BullMQ          |
| `restaurant_os_background_jobs_workers_active`               | gauge          | heartbeats ainda válidos               |
| `restaurant_os_background_jobs_worker_lane_required{lane}`   | gauge          | lanes exigidas pela configuracao       |
| `restaurant_os_background_jobs_worker_lane_active{lane}`     | gauge          | heartbeats validos por lane            |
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

## Métricas e readiness do outbox

| Métrica                                               | Tipo  | Uso                                     |
| ----------------------------------------------------- | ----- | --------------------------------------- |
| `restaurant_os_outbox_enabled`                        | gauge | relay aplicável neste ambiente          |
| `restaurant_os_outbox_ready`                          | gauge | snapshot fresco, sem DLQ/lease expirado |
| `restaurant_os_outbox_snapshot_age_seconds`           | gauge | idade do último snapshot                |
| `restaurant_os_outbox_events{status}`                 | gauge | eventos por estado allowlisted          |
| `restaurant_os_outbox_oldest_unpublished_age_seconds` | gauge | idade do backlog mais antigo            |
| `restaurant_os_outbox_stale_processing_events`        | gauge | leases `PROCESSING` aguardando recovery |

O snapshot do outbox é fail-closed quando o relay está habilitado: dead-letter,
lease expirado ou coleta obsoleta derrubam o sinal consolidado. A única label é
um estado conhecido; tenant, partição, `eventId`, payload e erro nunca viram
label. Quando o outbox está desabilitado, os alertas correspondentes permanecem
silenciosos em vez de transformar uma integração opcional em incidente.

## Dependências auditadas

| Dependência                  | Criticidade atual                           | Sinal desta fatia                                                                                      |
| ---------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| PostgreSQL                   | estado transacional crítico                 | readiness com timeout e métricas                                                                       |
| Redis/BullMQ                 | crítico quando `BACKGROUND_JOBS_MODE=queue` | health próprio, heartbeat, depth, idade, lag, falhas e DLQ                                             |
| Redis de rate limit/realtime | degradável em partes do sistema             | ainda sem probe global único                                                                           |
| Kafka/outbox                 | opcional por configuração                   | métricas de estado/idade/lease/DLQ, readiness, spans e alertas                                         |
| Anthropic                    | opcional; fallback determinístico           | custo/latência persistidos em `AiPromptLog`; métricas online de erro, custo e latência ainda pendentes |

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

**Log de worker e de job carrega correlação desde 03/09/2026.** Antes disso o
`SafeStructuredLogger` lia a correlação apenas do AsyncLocalStorage, e o único
lugar que o populava era o interceptor HTTP — worker não passa por interceptor,
então todo log de execução de job saía sem `requestId` e sem `traceId`. Agora
são duas garantias independentes: o `BackgroundJobProcessor` abre uma correlação
por execução dentro do span `background.<job>` (mesmo helper do caminho HTTP,
`createRequestCorrelation`), e o logger cai para o span ativo quando não há
escopo de requisição, emitindo `traceId`/`spanId`. Contexto de span inválido ou
zerado é tratado como ausência: publicar um `traceId` de zeros casaria todos os
logs de todos os processos num rastro inexistente.

Duas execuções do mesmo job repetido nunca compartilham correlação, e o
envelope do job **não** carrega `traceparent` de propósito: o job repetido é
criado uma vez pelo JobScheduler do BullMQ, então um `traceparent` no template
ficaria congelado e colaria milhares de execuções num rastro único.

Os processos `critical`, `outbound`, `analytics` e `kafka-consumer` possuem
entrypoints e readiness próprios. Essa separação é capacidade implementada, não
evidência de produção: ainda é necessário coletar todas as réplicas, distinguir
o `OTEL_SERVICE_NAME` por processo e provar broker, Redis e OTLP compartilhados
com TLS no ambiente de homologação.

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

Alertas mínimos, materializados em 16 regras testadas no corte atual:

- 5xx acima de 2% por 10 minutos;
- p95 acima de 1 segundo por 15 minutos;
- PostgreSQL não pronto por 2 minutos;
- background jobs não prontos por duas coletas quando o modo fila é obrigatório;
- nenhum worker válido, snapshot expirado ou DLQ maior que zero;
- idade/lag da fila crescendo por mais de duas janelas;
- ausência de scrape de uma réplica por 2 minutos;
- memória residente crescendo continuamente por 30 minutos.
- outbox habilitado sem readiness por 1 minuto;
- dead-letter ou lease expirado no outbox por 1 minuto;
- evento não publicado mais antigo acima de 2 minutos por 5 minutos.

## Stack local validada

A composição versionada inclui OpenTelemetry Collector, Tempo, Prometheus,
Alertmanager, Blackbox Exporter e Grafana. As imagens são fixadas por digest,
as portas ficam em loopback, o dashboard operacional é provisionado e o
Alertmanager usa receiver nulo. O comando `pnpm observability:validate` aprovou
o Compose, os parsers oficiais de todos os componentes, as 16 regras e seus
testes. Com a stack ativa, os targets internos ficaram saudáveis e um trace
sintético atravessou Collector → Tempo.

Essa evidência é estritamente local. A composição é single-node, usa volumes
locais e não fornece TLS, HA, SSO, backup ou entrega real de alertas. O target da
API depende de um processo local ativo em `127.0.0.1:3333`; sua ausência não é
falha da stack, mas impede validar scrape e probe da aplicação.

No Railway observado, OTel está desligado e não há promoção desta stack. O
ambiente também não possui `METRICS_TOKEN`, `ANTHROPIC_API_KEY`, as chaves da
Partner API ou `SECRETS_MASTER_KEY`. Assim, o verde local de configuração não
significa scrape autenticado, exportação OTLP, telemetria online da IA ou
observabilidade dos novos processos em produção.

## Próximo gate

Promover Collector, Tempo, Prometheus, Alertmanager, Blackbox e Grafana para
homologação compartilhada com rede privada, TLS/mTLS, armazenamento durável,
SSO/RBAC e receiver real. Depois, inspecionar um trace representativo redigido,
executar provas de carga/falha de Redis/Kafka e validar recuperação por duas
janelas estáveis. Error tracking precisa seguir a mesma política de privacidade.
Por fim, propagar contexto por BullMQ/WebSocket e acrescentar sinais online de
IA sem transformar dependências opcionais em falha global. O broker de
homologação deve ser compartilhado, com autenticação/TLS, tópicos e DLQ
provisionados explicitamente; a prova local single-broker não satisfaz esse
gate.
