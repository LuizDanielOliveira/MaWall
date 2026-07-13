# OpenTelemetry e OTLP — API, worker e outbox

**Estado:** baseline seguro e pipeline Collector → Tempo validados localmente;
desabilitado por padrão; ainda não promovido para homologação compartilhada ou
produção.

## Escopo entregue

Os entrypoints da API e do worker iniciam o SDK OpenTelemetry antes de importar
Nest, Express, Prisma ou `pg`. Quando habilitado, o pipeline exporta traces por
OTLP/protobuf e cobre:

- entrada e saída HTTP associadas a uma requisição;
- descoberta do template de rota Express, sem criar um span por middleware;
- consultas PostgreSQL filhas de um span ativo;
- execuções `projection.catch-up`, `deadline.scan` e `outbox.relay` no worker;
- publicação `outbox.publish` no Kafka;
- propagação de `traceparent` confiável da requisição para o outbox e o header
  Kafka.

O processo worker usa `service.name=restaurant-os-worker` por padrão; a API usa
`restaurant-os-api`. Jobs periódicos do BullMQ são raízes operacionais porque
não nascem de uma requisição. O relay recupera apenas o `traceparent` canônico
gravado pelo servidor no outbox; metadado fornecido pelo cliente é removido e
nunca é tratado como contexto confiável.

Prometheus e os access logs continuam independentes. Esta entrega não ativa
métricas ou logs pelo SDK OpenTelemetry. A composição local e seu procedimento
estão em [observabilidade local e de homologação](./observabilidade-homologacao.md).

## Configuração

```dotenv
OTEL_ENABLED=true
OTEL_SERVICE_NAME=restaurant-os-api
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://otel.example.com/v1/traces
OTEL_EXPORTER_OTLP_TRACES_TIMEOUT=5000
OTEL_TRACES_SAMPLER=parentbased_traceidratio
OTEL_TRACES_SAMPLER_ARG=0.10
OTEL_ALLOW_INSECURE_ENDPOINT=false
```

`OTEL_ENABLED=false` é o padrão. Nenhum processo presume que existe collector
em `localhost`. O endpoint é o endereço exato de traces e aceita apenas `http`
ou `https`, sem usuário, senha, query ou fragmento.

Em produção, `http` é recusado, exceto quando a equipe reconhece explicitamente
uma rede privada confiável com `OTEL_ALLOW_INSECURE_ENDPOINT=true`. Prefira TLS
e autenticação no collector. Headers do exportador podem usar
`OTEL_EXPORTER_OTLP_TRACES_HEADERS`; o valor deve vir do gestor de segredos e
nunca é serializado pelos logs de bootstrap.

O único sampler aceito é `parentbased_traceidratio`. A raiz usa a proporção de
`OTEL_TRACES_SAMPLER_ARG`, entre `0` e `1`; o padrão é `0.10`. O timeout aceita
de 1 a 30 segundos e o padrão é 5 segundos.

## Comportamento fail-safe

Configuração ausente ou inválida desliga apenas o tracing. Falha ao construir
ou iniciar o SDK também não impede o bootstrap do produto. Os logs emitem
somente eventos como `telemetry.started` ou `telemetry.disabled` e um código de
motivo; não incluem endpoint, headers nem a mensagem original da exceção.

Indisponibilidade posterior do collector não altera readiness nem respostas da
API. Em smoke local, a API respondeu 200 antes e depois de tentar exportar para
um collector inexistente e o processo permaneceu vivo. O buffer pode descartar
spans ao atingir seu limite ou timeout; isso deve gerar alerta na plataforma de
telemetria, não indisponibilidade do restaurante.

Em `SIGTERM` ou `SIGINT`, cada processo fecha o contexto Nest e depois executa
flush/shutdown do SDK. O caminho é idempotente. Falha de bootstrap também tenta
encerrar telemetria antes de propagar o erro original.

## Privacidade e cardinalidade

Há duas barreiras de proteção: hooks sobrescrevem atributos sensíveis no span e
um exportador-decorador aplica allowlist antes da rede. O payload OTLP não leva:

- URL, path concreto, query string, IP ou user-agent;
- headers, cookies, authorization, corpo, usuário ou tenant;
- texto SQL, parâmetros, connection string ou usuário do banco;
- mensagem/stack de exceção, atributos de links, host ou argumentos do processo.

Permanecem apenas sinais operacionais de baixa cardinalidade, como método,
template de rota, status, protocolo, sistema/operação do banco e os quatro nomes
de spans internos allowlisted. Probes em `/api/health/**` e scrapes em
`/api/metrics` não geram trace. A chamada do próprio exportador também é
ignorada para impedir auto-instrumentação.

O span HTTP ativo, o access log e o header de resposta compartilham o mesmo
`traceId`/`spanId`. Na publicação Kafka, somente um `traceparent` W3C v00 válido
e canônico é reutilizado; baggage e headers arbitrários não são propagados.

## Validação executada

- 34 testes focados de configuração, privacidade, correlação, entrypoint e
  shutdown;
- build de API e worker aprovado;
- smoke com configuração inválida: tracing desligado e health 200;
- smoke com collector indisponível: health 200 antes/depois e processo vivo;
- e-mail, token de query, header secreto e endpoint OTLP ausentes dos logs;
- configuração do Collector validada pelo próprio binário da imagem;
- Collector, Tempo, Prometheus, Alertmanager, Blackbox e Grafana saudáveis na
  composição local single-node;
- canary OTLP/HTTP aceito com 200 pelo Collector e span sintético
  `observability.pipeline.smoke` encontrado no Tempo na primeira busca;
- dashboard `mawall-restaurant-os-overview` provisionado no Grafana, sem
  download automático de plugins.

## Limites e próximo gate

Ainda não existe contexto propagado por jobs BullMQ originados externamente nem
por WebSocket. O contexto HTTP → outbox → Kafka está implementado. O canary
sintético comprovou o transporte Collector → Tempo, mas não substitui a
inspeção de um trace representativo de API/worker em homologação compartilhada.

A composição local usa armazenamento efêmero/single-node, ingresso sem TLS e
nenhuma garantia de disponibilidade. Autenticação/TLS real, backend durável,
alta disponibilidade, receiver de alertas, SSO/RBAC, error tracking, retenção,
custo e carga sustentada são gates de homologação. O próximo passo é promover o
pipeline para uma rede privada compartilhada, validar a redação ponta a ponta e
só então decidir amostragem e retenção de produção.
