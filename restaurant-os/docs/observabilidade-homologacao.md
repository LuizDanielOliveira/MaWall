# Observabilidade local e de homologação — MaWall Restaurant OS

**Estado:** baseline operacional não produtivo. Esta pilha existe para provar
traces, métricas, alertas e resposta a incidentes antes do piloto. Ela não é uma
arquitetura de produção: usa armazenamento local e uma única réplica, e o destino
do alerta é um placeholder até alguém preenchê-lo (veja
[Do alerta até uma pessoa](#do-alerta-até-uma-pessoa)). Não exponha nenhuma porta
desta composição à Internet.

## O que a pilha entrega

O fluxo implementado é:

```text
API/worker -- OTLP/HTTP --> OpenTelemetry Collector --> Tempo
API /metrics -- Bearer --> Prometheus --> Alertmanager --> webhook do plantão
/api/health/ready --> Blackbox Exporter --> Prometheus
Prometheus + Tempo --> Grafana
```

As imagens estão fixadas para tornar a reprodução verificável:

| Componente                      | Imagem imutável                                                                                                        |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| OpenTelemetry Collector Contrib | `otel/opentelemetry-collector-contrib:0.156.0@sha256:125bdbeb7590cc1952c5b3430ecf14063568980c2c93d5b38676cc0446ed8108` |
| Prometheus                      | `prom/prometheus:v3.11.0@sha256:dda13e28bf95a5e5ca5b8ed56852006094c1c8e8871d9c9dbeed30aa6e55271f`                      |
| Tempo                           | `grafana/tempo:2.10.5@sha256:ee21727732c7a7199cb71c3eee9153bbf23f9b0b87619f0555a0cf21a67f1a33`                         |
| Grafana OSS                     | `grafana/grafana:13.0.2@sha256:5dad0df181cb644a14e13617b913b261a54f7d4fd4510721dba420929f35bea2`                       |
| Alertmanager                    | `prom/alertmanager:v0.32.1@sha256:51a825c2a40acc3e338fdd00d622e01ec090f72be2b3ea46be0839cd47a4d286`                    |
| Blackbox Exporter               | `prom/blackbox-exporter:v0.28.0@sha256:e753ff9f3fc458d02cca5eddab5a77e1c175eee484a8925ac7d524f04366c2fc`               |

Todas as portas publicadas estão presas ao loopback `127.0.0.1`:

| URL local                         | Uso                            |
| --------------------------------- | ------------------------------ |
| `http://127.0.0.1:3001`           | Grafana                        |
| `http://127.0.0.1:9090/targets`   | targets e regras do Prometheus |
| `http://127.0.0.1:9093`           | alertas locais do Alertmanager |
| `http://127.0.0.1:3200/ready`     | readiness do Tempo             |
| `http://127.0.0.1:9115`           | Blackbox Exporter              |
| `http://127.0.0.1:4318/v1/traces` | entrada OTLP/HTTP do Collector |

O Compose aplica filesystem somente leitura, remoção de capabilities, limites de
processos/recursos e logs locais limitados. Não há Loki neste baseline: antes de
centralizar logs, a aplicação precisa concluir a política de redação de dados
pessoais, tokens e payloads. Traces também devem conter somente identificadores
técnicos permitidos, nunca PII.

## Segredos e pré-requisitos

É necessário Docker com Compose e a API escutando em `127.0.0.1:3333`. Os
arquivos em `deploy/observability/secrets/*.dev` são valores conhecidos para uso
individual e local; não são segredos reais e nunca devem ser reutilizados em
homologação, piloto ou produção.

Para um ambiente compartilhado, crie arquivos fora do repositório, limite suas
ACLs e informe os caminhos antes de executar o Compose:

```powershell
$env:METRICS_TOKEN_FILE = "C:\secrets\mawall\metrics-token"
$env:GRAFANA_ADMIN_PASSWORD_FILE = "C:\secrets\mawall\grafana-admin-password"
$env:ALERT_WEBHOOK_URL_FILE = "C:\secrets\mawall\alert-webhook-url"
$env:ALERT_WEBHOOK_URL_CRITICAL_FILE = "C:\secrets\mawall\alert-webhook-url-critical"
$env:ALERT_HEARTBEAT_URL_FILE = "C:\secrets\mawall\alert-heartbeat-url"
```

Cada `url_file` do `alertmanager.yml` depende de **três** coisas separadas para
funcionar: o secret montado no serviço `alertmanager` do `compose.yml`, a
definição top-level com `file:`, e o arquivo existindo. Nenhuma delas quebra o
boot se faltar — `url_file` é lido no **envio**, e `amtool check-config` resolve
o caminho sem ler o arquivo, em outro container. O sintoma é o alerta não sair,
em silêncio, na hora em que importa. Por isso o gate afirma essa fiação
(`ALERTMANAGER_SECRET_NOT_MOUNTED`, `ALERTMANAGER_SECRET_NOT_DECLARED`,
`ALERTMANAGER_SECRET_PLACEHOLDER_MISSING`).

O conteúdo, depois de removidas quebras de linha nas extremidades, do arquivo
apontado por `METRICS_TOKEN_FILE` deve ser exatamente igual à variável
`METRICS_TOKEN` da API. Rotação exige atualizar os dois lados e reiniciar os
processos de forma coordenada. Nunca copie o valor para documentação, log,
screenshot, ticket ou chat.

`METRICS_TOKEN` não protege só as métricas: o mesmo segredo governa
`/api/metrics`, `/api/health/version` e `/api/health/operations/outbox`. Em
produção as três falham **fechadas com 404** quando ele falta — para quem coleta,
indistinguível de "rota não existe", e o alvo aparece `DOWN` sem indicar que a
causa é credencial. Por isso o preflight de deploy
(`pnpm --filter api deploy:preflight:api`) reprova o perfil `api` com o código
`METRICS_TOKEN_REQUIRED` quando o token está ausente ou vale menos de 32
caracteres depois do `trim` — que é como as duas guardas leem o valor.

Defina `GRAFANA_ADMIN_PASSWORD_FILE` **antes da primeira subida**. O Grafana usa
esse valor para criar o administrador, mas o banco persiste em `grafana_data`;
trocar apenas o arquivo depois disso não rotaciona automaticamente a credencial
já gravada. Em ambiente compartilhado, execute uma rotação operacional aprovada
ou recrie somente o volume do Grafana depois de confirmar que todo estado
necessário está provisionado e que a exclusão foi autorizada. Nunca inicialize
homologação ou piloto com a fixture `.dev`.

## Subir e inspecionar

A partir da raiz `restaurant-os`:

```powershell
docker compose -f deploy/observability/compose.yml config --quiet
docker compose -f deploy/observability/compose.yml up -d
docker compose -f deploy/observability/compose.yml ps
```

Para uso local, configure a API em outro terminal antes de iniciá-la:

```powershell
$env:METRICS_TOKEN = (Get-Content .\deploy\observability\secrets\metrics-token.dev -Raw).Trim()
$env:OTEL_ENABLED = "true"
$env:OTEL_SERVICE_NAME = "restaurant-os-api"
$env:OTEL_EXPORTER_OTLP_TRACES_ENDPOINT = "http://127.0.0.1:4318/v1/traces"
$env:OTEL_TRACES_SAMPLER = "parentbased_traceidratio"
$env:OTEL_TRACES_SAMPLER_ARG = "1.0"
pnpm --filter api start:dev
```

Em outro terminal, use as mesmas variáveis OTLP, troque somente o nome do serviço
e inicie o worker:

```powershell
$env:OTEL_SERVICE_NAME = "restaurant-os-worker"
pnpm --filter api start:worker:dev
```

Exporte as variáveis antes de iniciar cada processo. Em modo `production`, um
endpoint OTLP sem TLS só é aceito para esta rede local quando
`OTEL_ALLOW_INSECURE_ENDPOINT=true`; nunca use essa exceção em rede compartilhada.

O dashboard provisionado **MaWall Restaurant OS — Operations** mostra readiness,
volume/erros/latência HTTP, dependências, workers, filas, DLQ, snapshot/heartbeat,
entrega do Collector e traces recentes. O Alertmanager local recebe os alertas e
tenta entregá-los no webhook do plantão; com o placeholder `.dev` a entrega falha
e o erro aparece no log do container — nunca em silêncio.

## Validação estática e de regras

O contrato versionado deve passar antes de qualquer homologação:

```powershell
node scripts/check-operations-contract.mjs
```

Com Docker disponível, valide os parsers das próprias imagens e os testes das
regras. Esses comandos não iniciam toda a pilha:

```powershell
docker compose -f deploy/observability/compose.yml run --rm --no-deps otel-collector validate --config=/etc/otelcol-contrib/config.yaml
docker compose -f deploy/observability/compose.yml run --rm --no-deps --entrypoint /bin/promtool prometheus check config /etc/prometheus/prometheus.yml
docker compose -f deploy/observability/compose.yml run --rm --no-deps --entrypoint /bin/promtool prometheus check rules /etc/prometheus/alerts.yml
docker compose -f deploy/observability/compose.yml run --rm --no-deps --entrypoint /bin/promtool prometheus test rules /etc/prometheus/alerts.test.yml
docker compose -f deploy/observability/compose.yml run --rm --no-deps --entrypoint /bin/amtool alertmanager check-config /etc/alertmanager/alertmanager.yml
docker compose -f deploy/observability/compose.yml run --rm --no-deps tempo --config.file=/etc/tempo/tempo.yaml --config.verify=true
docker compose -f deploy/observability/compose.yml run --rm --no-deps blackbox --config.file=/etc/blackbox/blackbox.yml --config.check
```

O atalho `pnpm observability:validate` executa toda essa matriz e também valida o
modelo final do Compose. A CI usa o mesmo comando.

Depois de subir API e stack, confirme em `http://127.0.0.1:9090/targets` que os
targets estão `UP`, que o probe de `/api/health/ready` vale `1` e que a coleta de
`/api/metrics` não retorna `401`. Um `401` quase sempre significa divergência
entre o arquivo `METRICS_TOKEN_FILE` e a variável `METRICS_TOKEN` da API.

## Canary de trace sem dados pessoais

Faça uma requisição sintética a uma rota segura, usando apenas dados fictícios,
e procure pelo serviço no Explore do Grafana/Tempo. Nunca use e-mail, telefone,
CPF, nome, token, cookie, texto livre do cliente ou payload real como atributo.
Confirme que:

1. o trace contém `service.name` e ambiente;
2. API e worker aparecem como serviços distintos;
3. a indisponibilidade do Collector não derruba liveness/readiness da API;
4. a fila/retry do Collector recupera após a volta do Tempo;
5. nenhum atributo proibido aparece no trace.

## Redação de PII: o que é garantido e o que não é

O canário acima é uma inspeção manual. O que **impede** regressão é o gate
`pnpm check:operations-contract`, que afirma o conjunto de chaves apagadas pelo
Collector antes de qualquer byte deixar o processo.

### O que está garantido (traces)

`deploy/observability/otel-collector/config.yaml` apaga **28 atributos** em dois
processadores, e a lista está duplicada como contrato executável em
`scripts/check-operations-contract.mjs`:

- **20 atributos de span** (`attributes/privacy`) — identificador de pessoa
  (`client.address`, `net.peer.ip`, `http.client_ip`, `network.peer.address`,
  `http.user_agent`, `user_agent.original`, `db.user`), conteúdo de requisição
  (`http.request.body`, `http.target`, `http.url`, `url.full`, `url.path`,
  `url.query`, cabeçalhos `authorization` e `cookie`) e texto de SQL
  (`db.statement`, `db.query.text`, `db.postgresql.values`,
  `db.postgresql.plan`, `db.connection_string`);
- **8 atributos de recurso** (`resource/privacy`) — descrevem a máquina e por
  isso escapam de qualquer filtro por span: `host.arch`, `host.id`, `host.name`,
  `os.description`, `process.command_args`, `process.command_line`,
  `process.executable.path`, `process.owner`.

O gate faz **quatro** afirmações, e só as quatro juntas significam alguma coisa:

1. cada chave do contrato é realmente apagada — remover uma linha do
   `config.yaml` reprova com `OTEL_SPAN_PII_NOT_REDACTED:<chave>`;
2. os dois processadores estão **no pipeline** de traces — um
   `attributes/privacy` perfeito que ninguém referencia não redige nada, e
   passaria em qualquer teste que só olhasse a definição
   (`OTEL_PRIVACY_PROCESSOR_NOT_IN_PIPELINE`);
3. eles rodam **antes** do `batch`, para que a ordem de leitura do arquivo seja
   a ordem real e nenhum exportador futuro veja o dado cru
   (`OTEL_PRIVACY_PROCESSOR_AFTER_BATCH`);
4. eles **não têm escopo** — nenhum bloco `include:`/`exclude:`
   (`OTEL_PRIVACY_PROCESSOR_SCOPED`). Esta é a variante silenciosa da anterior:
   o processador está no pipeline, mas quatro linhas de
   `exclude: {services: [".*"]}` fazem ele casar com zero spans. As 20 ações
   continuam escritas, `otelcol validate` aceita, e nenhuma delas roda.
   Redação de PII não tem exceção por serviço; se um dia precisar ter, a exceção
   passa pelo diff deste contrato.

Acrescentar chaves à redação é sempre permitido; **remover** exige mexer no
contrato, onde a mudança fica visível no diff e no code review.

### Limitação honesta: logs de aplicação não são redigidos

**Traces são redigidos; logs não.** Não existe camada de redação nem gate no
caminho de log, e a afirmação acima não cobre nada fora do Collector.

Concretamente, hoje:

- a API usa o `Logger` do NestJS (68 instâncias) escrevendo em **stdout**, que a
  Railway coleta como texto livre. Não passa pelo Collector e não passa por
  nenhum processador de privacidade;
- `services/api/src/observability/safe-log.ts` existe e faz a coisa certa
  (`safeErrorDescriptor` mantém só classe/código/fingerprint;
  `opaqueOperationalRef` gera referência irreversível), mas seu uso é
  **convenção, não enforcement**: aparece em 24 arquivos, enquanto há 127
  chamadas de `logger.error/warn/log` no `src`;
- há caminho comprovadamente sem redação. Exemplo verificado:
  `services/api/src/auth/auth.service.ts:77` grava **e-mail e IP em claro** na
  mensagem de falha de login;
- não há centralização de log, então também não há retenção controlada, busca
  auditável nem descarte por prazo — só a rotação `json-file` dos containers,
  que não é archive de auditoria.

Consequência prática para LGPD: o inventário de dados pessoais **não pode**
declarar os logs como redigidos. Fechar isso exige um interceptor de log com
allowlist de campos mais um gate equivalente ao do Collector, e é trabalho que
não está feito — não confunda o verde deste gate com cobertura de logs.

## Exercícios obrigatórios de homologação

Execute cada cenário com ID de incidente, horário UTC e evidência sem dados
sensíveis. Use o [runbook de incidentes](./resposta-a-incidentes.md):

1. parar a API e observar `MaWallApiTargetMissing`;
2. tornar a dependência de banco indisponível e observar readiness, mantendo
   liveness semanticamente correta;
3. parar worker/Redis e observar readiness de jobs, heartbeat e snapshot;
4. introduzir uma DLQ sintética e comprovar alerta imediato sem apagar o job;
5. parar Collector/Tempo e confirmar que o produto continua disponível;
6. recuperar cada componente e comprovar duas janelas de coleta estáveis.

Alertas de DLQ exigem investigação e redrive manual auditável. Não limpe métricas,
volumes ou filas para tornar o painel verde.

## Retenção, descarte e limites

- Prometheus retém até `7d` ou `2GB`, o que ocorrer primeiro.
- Tempo retém traces por `24h` em volume local.
- Logs de containers usam rotação `json-file` limitada; não são um archive de
  auditoria e não substituem error tracking com redação.
- `docker compose down` preserva os volumes; `down -v` apaga a telemetria local e
  só deve ser usado quando o descarte for intencional e não houver incidente.
- A pilha é single-node e não fornece HA, backup, SSO, TLS, tenancy ou SLA.

## Do alerta até uma pessoa

Um alerta que dispara e não sai do Alertmanager não avisa ninguém. Às 20h de um
sábado, com a API fora e o restaurante cheio, o healthcheck da Railway reinicia o
container até esgotar `restartPolicyMaxRetries=3` e depois para — sem nenhuma
mensagem para um humano. Ter healthcheck não é ter alerta.

O caminho já está inteiro no repositório: as regras existem (o gate
`check:operations-contract` enumera as obrigatórias, então esta frase não
envelhece), o runbook existe, o `promtool` testa cada uma no CI e os receivers do
Alertmanager leem os destinos de arquivos. Faltam **valores**, e nenhum deles é
código:

| #   | Valor                           | Onde entra                                                                                                              | Depende de quem                                       |
| --- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 1   | `METRICS_TOKEN`, 32+ caracteres | variáveis do serviço da API na Railway **e** arquivo apontado por `METRICS_TOKEN_FILE`; os dois lados exatamente iguais | **já feito** — ver nota abaixo                        |
| 2   | Host público da API             | `MAWALL_OBSERVABILITY_API_HOST`, consumido pelo renderer do template de produção v1                                     | **parede externa**: confirmar o host promovido        |
| 3   | URL `/alerts` do Worker         | três arquivos `ALERT_*_URL_FILE`; os nomes lógicos continuam distintos, mas apontam para o mesmo Worker                 | **decisão do dono**: exige route/conta Cloudflare     |
| 3b  | Bearer do Worker                | `WATCHDOG_INGEST_TOKEN` no Worker e arquivo `WATCHDOG_INGEST_TOKEN_FILE` montado em Prometheus e Alertmanager           | **decisão do dono**: gerar/guardar fora do Git        |
| 3c  | Canal humano                    | exatamente um secret Discord ou Telegram no Worker externo                                                              | **decisão do dono**: criar canal e testar recebimento |

##### Escalonamento por gravidade

Um cano único com um `repeat_interval` único erra nos dois sentidos ao mesmo
tempo: 4h é tarde demais para uma violação de isolamento entre clientes, e
frequente demais para latência alta — que, repetida a noite toda, ensina o
plantão a ignorar a notificação inteira. O ruído não apaga só a si mesmo: apaga
o sinal que importa, porque os dois chegam pelo mesmo lugar.

O `alertmanager.yml` roteia por sub-rota, e **a ordem importa** (vence o
primeiro `matchers` que casar):

| Ordem | Rota                 | Casa com                                   | Repete | Destino                      |
| ----- | -------------------- | ------------------------------------------ | ------ | ---------------------------- |
| 1     | `heartbeat-watchdog` | `alertname = "Watchdog"`                   | 1 min  | `/alerts`, apenas deadman    |
| 2     | `entrega-degradada`  | `alertname = "MaWallAlertDeliveryFailing"` | 1 h    | duas tentativas `/alerts`    |
| 3     | `plantao-critico`    | `severity =~ critical\|sev0\|sev1`         | 30 min | `/alerts`, prioridade alta   |
| 4     | `plantao-webhook`    | `severity =~ warning\|info`                | 12 h   | `/alerts`, prioridade normal |
| —     | rota-pai             | qualquer outra coisa                       | 4 h    | `/alerts`, fail-safe         |

A rota-pai continua notificando de propósito: alerta com `severity` não prevista
cai nela em vez de desaparecer. O gate afirma a **ordem** (crítico repete antes
de warning), não os valores absolutos — a política pode ser ajustada, a inversão
não.

Três invariantes do gate são **absolutas**: as rotas 1, 3 e 4 mantêm receivers
lógicos distintos para que seus intervalos não colapsem; todo receiver
alcançável (inclusive o da rota-pai) tem entrega; e cada webhook usa Bearer lido
de `/run/secrets/watchdog_ingest_token`. Os nomes pertencem a uma allowlist do
Worker, que rejeita qualquer forwarder arbitrário e descarta annotations livres.

##### Watchdog: a sonda que alarma pelo silêncio

O `Watchdog` dispara sempre e nunca indica problema. Ele existe porque todo o
resto desta página depende das mesmas duas peças (Prometheus avaliando,
Alertmanager entregando): se elas morrerem, **nenhum** alerta dispara, e a caixa
de entrada silenciosa fica idêntica à de uma noite tranquila.

O destino é o Worker externo. O alerta constante `Watchdog` renova o heartbeat
do Alertmanager sem notificar uma pessoa; ausência por 25 horas aciona o deadman.
Como o Worker também pode cair, notificações nativas Cloudflare ou uma sonda de
terceira zona continuam como parede externa recomendada. Detalhes e checklist
em [Watchdog](./resposta-a-incidentes.md#watchdog).

O batimento e os incidentes usam o mesmo boundary autenticado, mas estados
distintos: `Watchdog` só renova o deadman; firing/resolved vira alerta sanitizado
e deduplicado. `MaWallAlertDeliveryFailing` ainda expõe falhas parciais do
Alertmanager, enquanto a ausência total é coberta pelo deadman do Worker.

O contador só anda quando há **tentativa** de entrega: uma URL errada num canal
que ainda não precisou ser usado permanece invisível até o primeiro alerta
daquela gravidade. O batimento tenta a cada minuto, então a rota do heartbeat
quebrada aparece em até dez minutos; a crítica aparece no primeiro SEV0 — ou no
drill de alerta, que é o motivo de o drill existir.

> **Estado verificado em 03/08/2026.** O serviço da API na Railway é o
> **`intelligent-charm`** (`intelligent-charm-production-277c.up.railway.app`) —
> **não** o `MaWall`, que serve o frontend. Confundir os dois faz a variável ser
> publicada no lugar errado e o sintoma continuar igual. Medido no ar:
> `/api/health/version` responde **404 sem token e 200 com token**, e
> `/api/metrics` responde **200**. Ou seja: os itens 1 e 2 estão resolvidos, e o
> `METRICS_TOKEN` já está publicado no serviço certo. Sobra o item 3 — e sobra a
> parte maior, que a tabela não mostra: **não existe Prometheus nem Alertmanager
> coletando produção**. A pilha deste repositório é local, presa a `127.0.0.1`.

##### Configuração de produção versionada e fail-closed

A fonte de produção é
`deploy/observability/prometheus/prometheus.production.v1.yml.tmpl`. Ela contém
blocos **ativos** para alertas, `remote_write`, API, readiness e watchdog. O
bloco comentado de `prometheus.yml` é apenas memória operacional do ambiente
local e não satisfaz nenhum gate. O comando
`pnpm check:production-observability` remove comentários antes de validar e
falha se qualquer placeholder, autenticação, HTTPS, label de produção ou
allowlist de séries deixar de estar ativo.

O renderer recebe somente estes nomes; valores ausentes ou inseguros encerram o
processo sem gerar arquivo:

| Variável                                          | Conteúdo permitido                                                      |
| ------------------------------------------------- | ----------------------------------------------------------------------- |
| `MAWALL_OBSERVABILITY_API_HOST`                   | hostname DNS público da API, minúsculo, sem protocolo, porta ou caminho |
| `MAWALL_OBSERVABILITY_WATCHDOG_HOST`              | hostname DNS público do Worker, no mesmo formato                        |
| `MAWALL_OBSERVABILITY_REMOTE_WRITE_URL`           | URL HTTPS sem usuário, senha, query ou fragmento                        |
| `MAWALL_OBSERVABILITY_METRICS_TOKEN_FILE`         | caminho distinto sob `/run/secrets/`                                    |
| `MAWALL_OBSERVABILITY_WATCHDOG_TOKEN_FILE`        | caminho distinto sob `/run/secrets/`                                    |
| `MAWALL_OBSERVABILITY_REMOTE_WRITE_USERNAME_FILE` | caminho distinto sob `/run/secrets/`                                    |
| `MAWALL_OBSERVABILITY_REMOTE_WRITE_PASSWORD_FILE` | caminho distinto sob `/run/secrets/`                                    |

Os quatro últimos valores são **caminhos**, nunca o conteúdo dos segredos. O
renderer rejeita path traversal e reutilização do mesmo arquivo para duas
credenciais, exige que cada mount seja arquivo regular e não vazio, recusa
destino HTTP/localhost e não imprime inputs nem o YAML; o único log de sucesso é
`PRODUCTION_OBSERVABILITY_RENDERED`. Dentro do runtime que já recebeu os
arquivos montados:

```sh
pnpm check:production-observability
pnpm observability:production:render -- --output /etc/prometheus/prometheus.yml
promtool check config /etc/prometheus/prometheus.yml
```

O template e o checker estão completos. Hosts promovidos, URL/usuário/token do
`remote_write`, arquivos montados e canal humano são paredes externas; até que
o dono os forneça e o drill confirme recepção, produção permanece `NO_GO` para
monitoramento automático, sem impedir a validação hermética do release.

##### Capacidade PostgreSQL

A API publica um snapshot de baixa cardinalidade a cada 15 segundos. Ele não
expõe URL, nome de banco, tenant ou query:

| Sinal                                                                                                                                     | Decisão operacional                            |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `restaurant_os_postgres_observability_ready` e `restaurant_os_postgres_snapshot_age_seconds`                                              | distinguem saúde de silêncio/staleness         |
| `restaurant_os_postgres_database_size_bytes`, `restaurant_os_postgres_storage_limit_bytes` e `restaurant_os_postgres_storage_usage_ratio` | medem tamanho contra o limite real do provedor |
| `restaurant_os_postgres_connections_used`, `restaurant_os_postgres_connections_limit` e `restaurant_os_postgres_connection_usage_ratio`   | medem sessões contra `max_connections`         |
| `restaurant_os_postgres_pool_connections{state="total                                                                                     | idle                                           | busy"}`, `restaurant_os_postgres_pool_waiting_requests`e`restaurant_os_postgres_pool_usage_ratio` | mostram saturação e fila do pool da API |

`DATABASE_STORAGE_LIMIT_BYTES` é obrigatório e positivo em produção; ele deve
ser reconciliado com o limite efetivo do plano após qualquer expansão. O gate
exige painéis para tamanho/ratio de storage, ratio de conexões e espera do pool,
além das sete regras testadas: cegueira, bandas de 80%/90% para storage e
conexões, ocupação do pool acima de 80% e espera do pool. As três gauges do pool
são séries obrigatórias do `remote_write` de produção, porque `/health/ready`
usa o mesmo pool e a saturação é o único sinal que chega antes da prontidão
cair. Resposta e critérios de encerramento ficam em
[resposta a incidentes](./resposta-a-incidentes.md#mawallpostgresobservabilityblind)
e no runbook [pool do Postgres saturado](./runbooks/postgres-pool-saturado.md).

##### Caminho recomendado para o item 3: Grafana Cloud (plano grátis)

Escolhido porque resolve as DUAS metades com uma conta só — ele hospeda o
Prometheus (recebe por `remote_write`) e o Alertmanager (notifica). Um webhook de
Telegram ou Discord resolveria só a segunda metade, e sem coleta não há o que
alertar.

O que o dono faz, uma vez:

1. criar a conta em `grafana.com` e uma stack (o plano grátis basta para este
   volume);
2. na stack, abrir **Connections → Prometheus → Send metrics**. A tela mostra
   três coisas: a **URL de push** (termina em `/api/prom/push`), o **usuário**
   (um número) e um **token** que ela gera na hora;
3. gravar cada um no arquivo de secret correspondente do compose — nunca no YAML,
   que o gate de higiene de segredo reprova;
4. preencher as variáveis do renderer, gerar o YAML v1 e validá-lo com
   `promtool check config` antes de subir a pilha;
5. em **Alerting → Contact points**, apontar para o canal de plantão (e-mail,
   Telegram, app do celular) e colar a URL de webhook resultante no arquivo do
   `ALERT_WEBHOOK_URL_FILE`.

Enquanto o passo 5 não acontecer, o placeholder aponta para um endereço que não
existe **de propósito**: a entrega falha alto no log do Alertmanager em vez de
sumir em silêncio. É a diferença entre "ninguém foi avisado" e "ninguém percebeu
que ninguém foi avisado".

O `remote_write` ativo do template v1 exige endpoint e dois arquivos de
credencial. Eles chegam junto com a conta do item 3 quando o provedor também
recebe métricas. O renderer não aceita omitir esse destino: sem retenção externa
de métricas, a configuração de produção falha fechada.

Ordem de execução, porque uma etapa depende da anterior — e a primeira é
**bloqueante**: o preflight roda no `preDeploy` e no `startCommand` do serviço
`api` (`deploy/railway/api/railway.json`), então, a partir desta versão, um
deploy sem `METRICS_TOKEN` **não sobe**. Publique a variável antes de promover o
release; caso contrário o gate criado para acabar com o silêncio vira ele mesmo
uma indisponibilidade.

1. gerar o `METRICS_TOKEN`, publicá-lo na Railway e **forçar redeploy** —
   variável trocada sem redeploy continua valendo o valor do contêiner antigo;
2. confirmar, com o token no header, que `/api/health/version` responde `200` com
   um `commit` preenchido. Um `404` aqui significa token ausente ou divergente,
   nunca rota inexistente;
3. preencher o arquivo do item 3 e reiniciar o Alertmanager;
4. disparar um alerta de verdade (pare um worker) e confirmar que a mensagem
   chegou **em um telefone**, junto com o `resolved` depois da recuperação. Sem
   este passo, o que existe é um receiver silencioso trocado por outro.

Enquanto o item 3 não estiver preenchido, escreva no runbook de plantão que a
detecção é humana: não existe notificação automática.

## Gate para homologação compartilhada e produção

Antes de sair do notebook local:

- usar rede privada e DNS interno; não publicar Prometheus, Tempo, Collector,
  Alertmanager ou Blackbox;
- terminar TLS/mTLS e autenticação no ingresso OTLP, removendo
  `OTEL_ALLOW_INSECURE_ENDPOINT`;
- mover métricas/traces para armazenamento durável com backup, lifecycle e
  retenção LGPD aprovados;
- configurar receiver real no Alertmanager com ownership, teste e escalonamento;
- habilitar SSO/RBAC no Grafana e eliminar credencial administrativa estática;
- aplicar redação testada de PII em logs, spans e error tracking;
- definir discovery por réplica, alta disponibilidade, capacity planning e
  restore drill;
- provar, por fault injection, que falhas de telemetria não alteram o estado do
  produto nem habilitam autonomia da IA.

## Referências primárias

- [OpenTelemetry Collector — documentação oficial](https://opentelemetry.io/docs/collector/)
- [Telemetria interna do Collector](https://opentelemetry.io/docs/collector/internal-telemetry/)
- [Configuração do Prometheus](https://prometheus.io/docs/prometheus/latest/configuration/configuration/)
- [Testes de regras com promtool](https://prometheus.io/docs/prometheus/latest/configuration/unit_testing_rules/)
- [Configuração do Alertmanager](https://prometheus.io/docs/alerting/latest/configuration/)
- [Configuração do Tempo](https://grafana.com/docs/tempo/latest/configuration/)
- [Provisionamento do Grafana](https://grafana.com/docs/grafana/latest/administration/provisioning/)
- [Configuração do Blackbox Exporter](https://github.com/prometheus/blackbox_exporter/blob/master/CONFIGURATION.md)
