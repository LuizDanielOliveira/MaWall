# Watchdog externo de observabilidade

## Objetivo e limite

O Worker em `services/external-watchdog` observa o MaWall de uma segunda zona de
falha. Ele nunca cria pedido, nunca recebe credencial de banco e nunca consulta
rota de tracking. O site institucional foi deliberadamente excluido deste
watchdog; os alvos sao apenas API, admin, menu e o bucket privado de backup.

O deploy e inerte ate a ativacao explicita. Sem `WATCHDOG_ACTIVATION`, tanto o
Cron quanto os receivers respondem sem acessar rede, KV ou R2.

## Checks e frequencias

| Check                            | Recurso                                           | Frequencia |
| -------------------------------- | ------------------------------------------------- | ---------: |
| `api-live`                       | `GET /health/live`                                |      5 min |
| `api-ready`                      | `GET /health/ready`                               |      5 min |
| `api-fleet`                      | `GET /health/fleet` com Bearer                    |      5 min |
| `api-version`                    | `GET /health/version` com Bearer                  |      5 min |
| `admin-health` / `admin-version` | `/healthz`, `/version.json`                       |     15 min |
| `menu-health` / `menu-version`   | `/healthz`, `/version.json`                       |     15 min |
| `menu-status`                    | status publico de uma vitrine sandbox publicada   |     15 min |
| `backup-r2`                      | ultimo manifest daily e objeto que ele referencia |     60 min |

Todos os HTTP checks sao `GET`, enviam apenas `Accept` e, nas duas rotas
protegidas da API, `Authorization`. O status do menu e somente leitura. A URL
com o slug sandbox fica em secret e nunca entra em estado, alerta ou log da
aplicacao.

O backup so passa quando o ultimo manifest COMMITTED tem schema/allowlist
validos, ambiente, chave canonica e prefixo corretos, idade maxima de 30 horas,
sentinelas e evidencia financeira estruturadas, checksums financeiros SHA-256
recalculados, e quando o objeto R2 referenciado existe com tamanho e metadados
iguais (`backup-id`, `encrypted-sha256`, `environment`, `schema-version`). O
Worker nao baixa nem descriptografa o dump. Manifest malformado, objeto
divergente ou campo possivelmente sensivel sao corrupcao/vazamento e alertam na
primeira observacao.

Demais falhas alertam na segunda observacao consecutiva. KV deduplica por
`environment/check`; a volta ao normal emite `RECOVERED`. Nenhuma resposta HTTP,
annotation, URL, slug ou valor de label desconhecido e persistido ou enviado.
O alerta de saida contem somente `severity`, `environment`, `check`,
`observedAt`, SHA abreviado, `code`, `firstFailureAt`,
`consecutiveFailures` e o identificador de runbook.

## Bindings e valores

Substituir os dois placeholders de `wrangler.jsonc` antes do deploy:

- `WATCHDOG_STATE`: namespace KV exclusivo por ambiente;
- `BACKUPS`: binding read-only para o bucket R2 privado daquele ambiente.

Configurar como vars do Worker, sem query string e sempre HTTPS:

- `WATCHDOG_ENVIRONMENT=staging|production`;
- `API_BASE_URL`;
- `ADMIN_BASE_URL`;
- `MENU_BASE_URL`;
- `SITE_ORIGIN` (opcional): origem HTTPS do site institucional na Vercel. Sem
  ela a sonda `site` nao roda e aparece como `SITE_NOT_CONFIGURED` no cron e
  `status="not-configured"` no `/metrics` — explicita, nunca verde silencioso.
  Com ela, o Worker faz `GET /` e exige 200 com documento HTML completo;
- `BACKUP_PREFIX=mawall-production/daily/` ou
  `mawall-staging/daily/`.

Configurar com `wrangler secret put` (nunca no Git):

- `WATCHDOG_ACTIVATION`: `production:enabled:v1` ou `staging:enabled:v1`;
- `API_OBSERVABILITY_TOKEN`: o `METRICS_TOKEN` lido pelas rotas fleet/version;
- `MENU_STATUS_URL`: URL completa da vitrine sandbox, terminando em
  `/public/v1/s/<slug>/status` e na mesma origem de `API_BASE_URL`;
- `WATCHDOG_INGEST_TOKEN`: Bearer aleatorio e exclusivo dos dois receivers;
- exatamente um destino: `DISCORD_WEBHOOK_URL`, ou o par
  `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`.

Discord e Telegram devem ser exclusivos por ambiente. O token de ingestao nao
e o token de metricas e nenhum deles pode ser reutilizado pela API publica.

## Receivers

### `POST /heartbeat`

Enviar `Authorization: Bearer <WATCHDOG_INGEST_TOKEN>` e JSON com allowlist:

```json
{
  "source": "synthetic-monitor",
  "environment": "production",
  "observedAt": "2026-08-12T12:00:00.000Z",
  "status": "healthy",
  "releaseSha": "0123456789abcdef0123456789abcdef01234567",
  "stage": "tracking"
}
```

`source` aceita `synthetic-monitor` ou `alertmanager`; `status` aceita
`healthy|failed`. Em falha, `code` uppercase sanitizado e obrigatorio. Para o
synthetic, `stage` opcional aceita `state-recovery`, `submit`, `replay`,
`tracking` ou `cancel`. Chave extra, PII, body acima de 8 KiB, ambiente
divergente ou timestamp invalido sao recusados. Falha synthetic alerta de
imediato e deduplica; heartbeat healthy resolve.

### `POST /alerts`

Configurar os receivers lógicos versionados do Alertmanager para esta rota com
o mesmo Bearer. O envelope deve ser webhook v4, no máximo 20 alerts e usar
somente a allowlist `mawall-watchdog`, `plantao-webhook`, `plantao-critico`,
`heartbeat-watchdog` ou `entrega-degradada`; qualquer outro receiver é recusado.
Somente estas labels influenciam a tradução:
`alertname`, `severity`, `environment`, `check`, `code` e `release_sha`. Labels
desconhecidos e annotations livres nunca sao retransmitidos;
labels cujo nome sugere secret/token/telefone/email/endereco/cliente/QR fazem o
request falhar fechado. A entrega e seu resultado ficam em KV apenas como
timestamp, canal, status e codigo sanitizado.

As severidades versionadas do Prometheus (`critical`, `warning`, `info` e
`sev0`–`sev3`) são mapeadas para `SEV1`–`SEV3`. O alerta constante `Watchdog`
com `severity=none` renova somente o deadman do Alertmanager: ele nunca é
retransmitido a uma pessoa, pois sua presença significa que o pipeline funciona.

O alerta constante `Watchdog` deve continuar sendo enviado pelo Alertmanager
para `/alerts`, inclusive quando nao ha incidentes. Esse webhook nativo renova o
deadman do Alertmanager; `/heartbeat` fica reservado ao envelope reduzido do
`synthetic-monitor`.

### `GET /metrics`

Exige o mesmo `Authorization: Bearer <WATCHDOG_INGEST_TOKEN>` e devolve somente
Prometheus text format, sem identificador de backup, URL, slug, SHA completo ou
valor de heartbeat. As quatro familias sao:

- `mawall_external_check_healthy` para os dez checks de Cron;
- `mawall_external_check_age_seconds` para a idade da ultima observacao;
- `mawall_backup_age_seconds` para a idade do ultimo manifest COMMITTED
  verificado;
- `mawall_synthetic_last_success_age_seconds` para a ultima jornada synthetic
  saudavel.

Toda serie tem exatamente as labels limitadas `environment`, `check` e
`status`; os valores de `check` pertencem a allowlist compilada e `status` e
`healthy|failing|alerting|unknown`. Estado ainda nao observado usa `NaN` para
idade e `0` para saude.

Exemplo de scrape, mantendo o segredo fora do arquivo versionado:

```yaml
scrape_configs:
  - job_name: mawall-external-watchdog
    scheme: https
    metrics_path: /metrics
    scrape_interval: 60s
    authorization:
      type: Bearer
      credentials_file: /run/secrets/watchdog_ingest_token
    static_configs:
      - targets: ["<worker-route>"]
```

Alertas minimos no Prometheus/Grafana: `up{job="mawall-external-watchdog"} ==
0` (zona externa indisponivel), saude externa em zero, backup acima de 108000
segundos e synthetic sem sucesso acima de 90000 segundos. O dashboard deve
agrupar apenas pelas tres labels publicadas; nao enriquecer serie com slug,
instancia, URL ou identificador de objeto.

Os receivers do Alertmanager mantêm nomes lógicos distintos para as políticas
de repetição, mas todos apontam para `/alerts`, autenticam com
`WATCHDOG_INGEST_TOKEN` lido de arquivo secreto e ficam limitados a 20 alertas
por lote. O Worker é o único componente que conhece Discord/Telegram. A
integração em `release:verify` faz apenas
duas provas read-only depois do deploy: consultar `/metrics` com o segredo e
confirmar as quatro familias/labels; depois comparar `/health/version` e os
checks publicados. Ela nao deve ativar o Worker, disparar receiver nem gravar
KV durante build/CI.

## Deadman

Cada Cron verifica a ultima execucao do proprio Worker e os heartbeats
`synthetic-monitor` e `alertmanager`. Ausencia por mais de 25 horas abre alerta
imediato e a retomada resolve. No primeiro deploy existe uma janela de graca de
25 horas para configurar os emissores.

Um Worker nao consegue enviar mensagem enquanto a propria plataforma
Cloudflare esta totalmente indisponivel. O deadman implementado detecta e
alerta o buraco assim que o Cron retoma; para notificacao durante a queda, ainda
e necessario habilitar notificacao de Cron/Worker na conta Cloudflare ou uma
sonda independente. Essa e uma parede externa, nao um segredo ou efeito que o
codigo possa fabricar.

## Ativacao e prova

1. Criar KV e binding R2 read-only, substituir os placeholders.
2. Configurar vars e secrets primeiro em staging; deixar ativacao por ultimo.
3. Rodar com Node 22: `node --test services/external-watchdog/test/*.test.mjs`.
4. Publicar staging e confirmar que, ainda sem ativacao, nao ha requests.
5. Inserir a ativacao staging e disparar Cron manualmente.
6. Forcar uma falha comum duas vezes, confirmar um unico alerta e recovery.
7. Forcar manifest divergente, confirmar alerta imediato sem body/URL/slug.
8. Testar `/heartbeat` failed/healthy e Alertmanager firing/resolved.
9. Raspar `/metrics` com e sem Bearer; confirmar cardinalidade e `up` externo.
10. Confirmar no KV que nao existe resposta bruta, annotation ou PII.
11. Repetir em production e registrar IDs das contas fora do Git.

Rollback seguro: remover `WATCHDOG_ACTIVATION`. Isso torna Cron e receivers
inertes sem apagar o historico deduplicado do KV.
