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

É necessário Docker com Compose e a API escutando em `127.0.0.1:3333`. Os três
arquivos em `deploy/observability/secrets/*.dev` são valores conhecidos para uso
individual e local; não são segredos reais e nunca devem ser reutilizados em
homologação, piloto ou produção.

Para um ambiente compartilhado, crie arquivos fora do repositório, limite suas
ACLs e informe os caminhos antes de executar o Compose:

```powershell
$env:METRICS_TOKEN_FILE = "C:\secrets\mawall\metrics-token"
$env:GRAFANA_ADMIN_PASSWORD_FILE = "C:\secrets\mawall\grafana-admin-password"
$env:ALERT_WEBHOOK_URL_FILE = "C:\secrets\mawall\alert-webhook-url"
```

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

O caminho já está inteiro no repositório: as 18 regras existem, o runbook existe,
o `promtool` testa cada uma no CI e o receiver do Alertmanager lê o destino de um
arquivo. Faltam **três valores**, e nenhum deles é código:

| #   | Valor                           | Onde entra                                                                                                             | Depende de quem                                                |
| --- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1   | `METRICS_TOKEN`, 32+ caracteres | variáveis do serviço da API na Railway **e** arquivo apontado por `METRICS_TOKEN_FILE`; os dois lados exatamente iguais | **já feito** — ver nota abaixo                                 |
| 2   | Host público da API             | bloco `PRODUCAO` comentado em `deploy/observability/prometheus/prometheus.yml`, nos dois jobs                           | **já preenchido**                                              |
| 3   | URL do destino de alerta        | arquivo apontado por `ALERT_WEBHOOK_URL_FILE`, lido por `url_file` em `alertmanager.yml`                                | **decisão do dono**: exige escolher o provedor e criar a conta |

> **Estado verificado em 03/08/2026.** O serviço da API na Railway é o
> **`intelligent-charm`** (`intelligent-charm-production-277c.up.railway.app`) —
> **não** o `MaWall`, que serve o frontend. Confundir os dois faz a variável ser
> publicada no lugar errado e o sintoma continuar igual. Medido no ar:
> `/api/health/version` responde **404 sem token e 200 com token**, e
> `/api/metrics` responde **200**. Ou seja: os itens 1 e 2 estão resolvidos, e o
> `METRICS_TOKEN` já está publicado no serviço certo. Sobra o item 3 — e sobra a
> parte maior, que a tabela não mostra: **não existe Prometheus nem Alertmanager
> coletando produção**. A pilha deste repositório é local, presa a `127.0.0.1`.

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
4. descomentar o bloco `PRODUCAO` de `prometheus.yml` e subir a pilha;
5. em **Alerting → Contact points**, apontar para o canal de plantão (e-mail,
   Telegram, app do celular) e colar a URL de webhook resultante no arquivo do
   `ALERT_WEBHOOK_URL_FILE`.

Enquanto o passo 5 não acontecer, o placeholder aponta para um endereço que não
existe **de propósito**: a entrega falha alto no log do Alertmanager em vez de
sumir em silêncio. É a diferença entre "ninguém foi avisado" e "ninguém percebeu
que ninguém foi avisado".

O `remote_write` comentado no mesmo bloco não é um quarto valor: seu endpoint e
suas credenciais chegam junto com a conta do item 3, se o provedor escolhido
também receber métricas. Se o provedor só notificar, basta o item 3.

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
