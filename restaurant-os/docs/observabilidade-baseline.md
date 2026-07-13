# Baseline de observabilidade da API

Status: implementado como fundação local, sem dependência de SaaS.

Este baseline entrega correlação HTTP compatível com W3C Trace Context,
exposição compatível com Prometheus, access logs estruturados e sinais de
readiness. Ele **não é tracing distribuído OpenTelemetry completo**: não há SDK,
instrumentação automática, propagação em jobs/outbox/Kafka nem exportador OTLP.

## Endpoints e sinais

- `GET /api/health`: liveness do processo; não toca dependências.
- `GET /api/health/ready`: readiness do PostgreSQL e duração do probe.
- `GET /api/metrics`: formato de exposição Prometheus 0.0.4.
- `x-request-id`: preserva apenas UUID, ULID ou hexadecimal opaco; qualquer
  outro formato é substituído por UUID gerado pela API.
- `traceparent`: aceita somente W3C v00 válido com flags `00` ou `01`; preserva o
  trace ID e cria um novo span ID para a requisição local.

O contexto usa `AsyncLocalStorage` e contém apenas `requestId`, `traceId`,
`spanId` e flags. Headers, corpo, usuário, tenant e dados pessoais não são
copiados para esse contexto.

## Proteção de `/api/metrics`

Variáveis:

```dotenv
HTTP_ACCESS_LOG_ENABLED=true
METRICS_ENABLED=true
HEALTH_DATABASE_TIMEOUT_MS=2000
# Em produção: segredo aleatório com pelo menos 32 caracteres.
METRICS_TOKEN=troque-por-um-segredo-gerado-e-rotacionavel
```

Comportamento:

- `METRICS_ENABLED=false`: endpoint responde como não encontrado.
- Desenvolvimento/teste sem token: scrape local permitido.
- Produção sem token: falha fechado e responde como não encontrado.
- Token configurado: exige `Authorization: Bearer <METRICS_TOKEN>` e compara o
  digest em tempo constante.
- A resposta usa `Cache-Control: no-store`.

O segredo deve ficar no gestor de segredos da plataforma, nunca no Prometheus
configurado em arquivo versionado. Prefira uma rede privada e uma conta de
scrape dedicada mesmo com bearer token.

## Métricas disponíveis

| Métrica | Tipo | Uso |
| --- | --- | --- |
| `restaurant_os_http_requests_total` | counter | tráfego e taxa de erro |
| `restaurant_os_http_request_duration_seconds` | histogram | p50/p95/p99 |
| `restaurant_os_http_requests_in_flight` | gauge | saturação HTTP imediata |
| `restaurant_os_dependency_ready` | gauge | último estado do PostgreSQL |
| `restaurant_os_dependency_probe_duration_seconds` | gauge | latência do probe |
| `restaurant_os_process_uptime_seconds` | gauge | reinícios e estabilidade |
| `restaurant_os_process_resident_memory_bytes` | gauge | pressão de memória |

As únicas labels HTTP são `method`, `route` e `status_code`. `route` usa o
template cadastrado, como `/orders/:id`; se ele não estiver disponível, usa
`Controller.handler`. Nunca usa URL concreta, query string, tenant, usuário,
request ID ou trace ID como label. Isso evita vazamento e explosão de
cardinalidade.

As métricas ficam na memória de cada réplica. O Prometheus deve fazer scrape de
todas as réplicas; counters reiniciam quando o processo reinicia.

## Dependências auditadas

| Dependência | Papel | Comportamento atual | Sinal neste baseline |
| --- | --- | --- | --- |
| PostgreSQL | estado transacional crítico | indisponibilidade torna a API não pronta | readiness com timeout e métricas de estado/latência |
| Redis | rate limit e realtime distribuído | possui degradação local em partes do sistema | ainda sem probe central; lacuna explícita |
| Kafka/outbox relay | integração assíncrona opcional | desligado quando não configurado | acompanhar logs do worker; métrica específica pendente |
| Anthropic | composição de IA opcional | degrada para modo determinístico | custo, erro e latência específicos pendentes |

O timeout padrão do probe PostgreSQL é 2 segundos e pode ser configurado entre
100 ms e 10 segundos. Redis, Kafka e Anthropic não devem entrar no readiness
global enquanto forem dependências opcionais: isso causaria retirada indevida
de réplicas saudáveis. Na próxima etapa, cada uma deve publicar um estado de
degradação próprio e alertável.

## Access log

Cada requisição não rotineira gera uma linha JSON com o evento estruturado
`http.request.completed` com:

- método e template da rota;
- status HTTP e duração;
- `requestId` e `traceId` seguros.

Corpo, query string, cookies, authorization, e-mail, IP, tenant e usuário não
são registrados. Probes saudáveis de health/metrics são omitidos para reduzir
ruído; falhas continuam registradas. Defina `HTTP_ACCESS_LOG_ENABLED=false`
somente em testes ou quando outro access logger equivalente estiver ativo.

## SLIs e SLOs iniciais

Estes objetivos são hipóteses operacionais para o piloto e só devem virar
compromisso comercial depois de 30 dias de dados representativos.

| SLI | SLO inicial | Janela |
| --- | --- | --- |
| Disponibilidade HTTP (sem 5xx) | 99,5% | 30 dias |
| Latência p95 de rotas operacionais | menor que 750 ms | 15 min e 30 dias |
| Readiness do PostgreSQL | 99,9% | 30 dias |
| Taxa de 5xx | menor que 1% | 15 min |

Exemplos PromQL, excluindo probes:

```promql
sum(rate(restaurant_os_http_requests_total{route!~".*(health|metrics).*",status_code!~"5.."}[5m]))
/
sum(rate(restaurant_os_http_requests_total{route!~".*(health|metrics).*"}[5m]))
```

```promql
histogram_quantile(
  0.95,
  sum by (le) (
    rate(restaurant_os_http_request_duration_seconds_bucket{route!~".*(health|metrics).*"}[5m])
  )
)
```

Alertas mínimos recomendados:

- 5xx acima de 2% por 10 minutos;
- p95 acima de 1 segundo por 15 minutos nas rotas operacionais;
- `restaurant_os_dependency_ready{dependency="database"} == 0` por 2 minutos;
- ausência de scrape de uma réplica por 2 minutos;
- memória residente crescendo continuamente por 30 minutos.

## Próxima etapa OpenTelemetry

Não foi instalado nenhum pacote novo nesta entrega. Para tracing distribuído,
o agente principal deve aprovar e instalar em conjunto, sem misturar versões,
os pacotes oficiais:

- `@opentelemetry/api`
- `@opentelemetry/sdk-node`
- `@opentelemetry/auto-instrumentations-node`
- `@opentelemetry/exporter-trace-otlp-proto`
- `@opentelemetry/resources`
- `@opentelemetry/semantic-conventions`

Depois disso, o bootstrap precisa ocorrer antes de importar o Nest. A etapa
também deve propagar contexto explicitamente para BullMQ, outbox e Kafka,
remover qualquer instrumentação duplicada e validar amostragem, custo e
redaction antes de habilitar em produção.
