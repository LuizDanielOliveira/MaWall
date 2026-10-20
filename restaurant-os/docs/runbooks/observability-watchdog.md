# Watchdog externo de observabilidade

## Objetivo e limite

O Worker em `services/external-watchdog` observa o MaWall de uma segunda zona de
falha. Ele nunca cria pedido, nunca recebe credencial de banco e nunca consulta
rota de tracking. Os alvos sao API, admin, menu, o site institucional quando
configurado e o bucket privado de backup.

O deploy e inerte ate a ativacao explicita. Sem `WATCHDOG_ACTIVATION`, tanto o
Cron quanto os receivers respondem sem acessar rede, KV ou R2.

## `FLEET_JOBS_DOWN` com fila corrente vazia

Leia o motivo de `/health/fleet`, os heartbeats das lanes, `schedulerLagSeconds`,
o próximo horário do scheduler e a data do dead letter mais recente. A idade de
criação de um job `delayed` não significa atraso: ele pode estar agendado para
amanhã. O total histórico da DLQ também não prova falha corrente.

O job diário `store-order-review.redact` grava seu último slot concluído no
`BackgroundJobWatermark`, fora da amostra dos últimos 200 jobs concluídos do
BullMQ. Assim, centenas de `projection.catch-up` posteriores não apagam a prova
da execução diária. Falha em qualquer filial, exceção ou perda de lease não
confirma esse slot; repetir o mesmo slot concluído não repete a redação e o slot
do dia seguinte continua elegível.

Na primeira publicação dessa cobertura, não existe watermark histórico do job.
Até a próxima execução natural, vale o baseline de inicialização já existente
na observabilidade. Isso ainda não comprova a correção em produção. Não force
redação nem preencha o watermark com um horário inferido só para obter verde.
Após o próximo slot natural, confirme o evento de conclusão, o watermark
`scheduler:store-order-review.redact` com o slot correto e `schedulerLagSeconds`
estável depois de mais de 200 conclusões posteriores. Confirme também API e
worker na versão nova; publicar somente a API não instala a escrita do watermark.
Os limites de atraso, os alertas e a DLQ permanecem preservados.

## Checks e frequencias

| Check                            | Recurso                                           | Frequencia |
| -------------------------------- | ------------------------------------------------- | ---------: |
| `api-live`                       | `GET {API_PATH_PREFIX}/health/live`               |      5 min |
| `api-ready`                      | `GET {API_PATH_PREFIX}/health/ready`              |      5 min |
| `api-fleet`                      | `GET {API_PATH_PREFIX}/health/fleet` com Bearer   |      5 min |
| `api-version`                    | `GET {API_PATH_PREFIX}/health/version` com Bearer |      5 min |
| `admin-health` / `admin-version` | `/healthz`, `/version.json`                       |     15 min |
| `menu-health` / `menu-version`   | `/healthz`, `/version.json`                       |     15 min |
| `site`                           | `GET /` do site institucional configurado         |     15 min |
| `menu-status`                    | status publico de uma vitrine sandbox publicada   |     15 min |
| `backup-r2`                      | ultimo manifest daily e objeto que ele referencia |     60 min |

Todos os HTTP checks sao `GET`, enviam apenas `Accept` e, nas duas rotas
protegidas da API, `Authorization`. O status do menu e somente leitura. A URL
com o slug sandbox fica em secret e nunca entra em estado, alerta ou log da
aplicacao.

O Worker usa o `tag` de `CF_VERSION_METADATA` como SHA esperado do candidato.
O deploy deve passar `--tag <git-sha-completo>`; tag ausente ou fora do formato
impede a ativacao. Todo sinal que carrega identidade (fleet/version da API,
health/version de admin e menu) deve publicar o SHA esperado — o da entrada do
servico no roster, ou a tag na falta dele. Divergencia nunca vira verde: gera
`RELEASE_IDENTITY_DIVERGED` na hora (a sonda reprova e o contador comeca), com
gravidade SEV2 porque a venda segue enquanto a mistura e resolvida. O AVISO sai
na segunda observacao seguida — uma janela de sonda depois (5 min na API, 15
nas vitrines) —, nao na primeira: desde 05/09/2026 a divergencia tem um tick de
graca, porque o `watchdog-release-tag` reetiqueta o vigia no
`deployment_status: success` da Railway, que chega DEPOIS de a frota convergir.
Medido nesse dia, 18:00 UTC: admin e menu serviam o release novo desde 17:59 e
a reetiquetagem terminou 18:02:17; nessa fresta o dono recebeu dois SEV2 para
uma publicacao impecavel. A mistura real, a que persiste, continua chegando
como SEV2 no tick seguinte. Identidade ausente ou ilegivel
(`RELEASE_IDENTITY_INVALID`) segue imediata: nenhuma reetiquetagem a explica.

O manifest de backup e o heartbeat synthetic **nao** entram nessa cobranca, por
contrato: `deploy/railway/RELEASE_TRIGGER.md` exclui `db-backup` e
`synthetic-monitor` do rollout (cada um so e reconstruido quando o proprio
codigo muda), entao a versao deles fica atras da frota por desenho e nenhuma
janela alcanca isso. A deriva vira log — `WATCHDOG_BACKUP_RELEASE_DRIFT` e
`WATCHDOG_HEARTBEAT_RELEASE_DRIFT` — sem acordar ninguem. O synthetic saiu em
24/08/2026; o backup em 02/09/2026, depois de um SEV2 `backup-r2` com
`versão=c1ccaabd` (ultimo build do job) contra `versão esperada=ea370077` (a
frota) enquanto `git diff c1ccaabd..main -- services/db-backup/src` era vazio.
O que o `gitSha` do manifest continua obrigado a ser e um SHA-40 valido, senao
`BACKUP_CORRUPT`.

**Catalogo financeiro v2 (10/10/2026).** O backup passou a gravar
`financialCatalogVersion: 2` e colunas de dinheiro sem sufixo `Cents` (pontos
do clube, nota da loja, taxas em bps). O leitor deste Worker
(`validateBackupManifest`, `src/contracts.mjs`) aceita o manifesto sem o campo
(v1, todo backup anterior) e com `2`; qualquer outro valor, ou coluna fora da
lista fechada `FINANCIAL_EQUIVALENT_COLUMNS`, segue `BACKUP_CORRUPT`. A versao
anterior do Worker acusaria `BACKUP_CORRUPT` imediato no primeiro backup v2:
publique o Worker ANTES de o `mawall-backup` novo rodar o cron (ordem em
[`blk-backup-001-fechamento.md`](blk-backup-001-fechamento.md) §7).

### `RELEASE_IDENTITY_DIVERGED`: a assimetria que este alerta esconde

O SHA esperado e o `--tag` do deploy do **proprio Worker**. O vigia nao consulta
uma fonte de verdade externa sobre "qual e o release corrente": ele julga a
frota inteira contra a versao que ele mesmo recebeu por ultimo. A consequencia e
que uma publicacao que atualize API, admin e menu e **esqueca o
`wrangler deploy --tag <sha>` do watchdog** produz SEV2 com a frota impecavel —
o vigia acusa o mundo de estar errado porque quem ficou para tras foi ele.

Foi o incidente de 26/08/2026, 07:55: `api-version` e `api-fleet` abriram SEV2
com `versão=f4875ba0d63f`, que era exatamente o HEAD de `origin/main` (merge do
PR #100). A API estava certa e atual; o Worker e que rodava com um tag anterior.

O proprio codigo do erro ja carrega uma prova lateral: `validateApiFleet` exige
`ok: true` e `problems` vazio **antes** de a identidade ser conferida. Frota
degradada sai como `FLEET_UNHEALTHY`. Se o que chegou foi
`RELEASE_IDENTITY_DIVERGED`, a frota esta internamente consistente e o unico
desacordo e de carimbo de versao.

Por isso o detalhe tecnico do alerta publica **os dois lados**:

```
... | versão=f4875ba0d63f | versão esperada=0123456789ab | guia=observability-watchdog
```

Ambos passam pelo mesmo corte de 12 caracteres (`shortSha`, em `buildAlert`),
justamente para poderem ser lidos um contra o outro sem contar digitos. E essa
comparacao — e so ela — que separa os dois casos:

- **`versão esperada` bate com o HEAD do `main`, `versão` esta atras dele:** a
  publicacao da frota travou no meio. Concluir ou reverter o release e a acao.
- **`versão` bate com o HEAD do `main`, `versão esperada` esta atras dele:** o
  esquecido foi o vigia. A acao e o re-tag do watchdog (armadilha 2 da secao
  "Bindings e valores"), e **reverter aqui derrubaria a versao correta**.

Confira com `git rev-parse origin/main` e, se preciso, `git log --oneline` entre
os dois SHAs. O campo so aparece quando existe: alerta que nao e de divergencia
mantem a linha tecnica byte a byte como antes.

O vigia nao afirma qual dos dois lados envelheceu porque genuinamente nao tem
como saber, e por isso o texto de acao do dono manda comparar em vez de mandar
reverter — a versao anterior desse texto sugeria "concluir ou reverter a
publicacao" sem dizer contra o que, e no dia 26/08 o palpite obediente teria
tirado producao de cima do HEAD do `main`.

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

Um `404` numa rota de saude nao e queda: e endereco errado. Ele tem codigo
proprio (`HTTP_ROUTE_NOT_FOUND`) e uma mensagem que manda conferir a
configuracao do vigia em vez de anunciar que o restaurante parou.

## Formato do alerta

Quem le o alerta e o dono do restaurante, nao um plantonista. A mensagem sai em
portugues, em cinco linhas e nesta ordem — o detalhe tecnico e a ULTIMA:

```
🔴 URGENTE — O sistema não está conseguindo salvar
O sistema responde, mas perdeu a ligação com o banco de dados. Pedido lançado agora pode não ser gravado.
Desde 15/08 às 16:10, há 2 horas e 40 min.
O que fazer: Pare de lançar pedidos novos no sistema, anote no papel e chame o suporte. Não feche o caixa até normalizar.
Detalhe técnico: verificação=api-ready | erro=HTTP_UNAVAILABLE | gravidade=SEV1 | ambiente=production | falhas seguidas=2 | guia=observability-watchdog
```

A ultima linha e montada campo a campo e cada um so entra quando existe:
`versão=` aparece em alerta que carrega identidade de release, e
`versão esperada=` **so** em `RELEASE_IDENTITY_DIVERGED` (ver a secao dedicada
acima). Nenhum outro alerta ganhou campo novo, e ha teste fixando o texto exato
de varios deles.

Desde a tarefa 138 o alerta da frota nomeia a peca: `api-fleet` le
`problems[].component`/`kind` de `/health/fleet` (e o `READY_FLEET_DOWN` le a
mesma forma em `checks.fleet` de `/health/ready`, que so a readiness antiga
publicava) por lista fechada (`src/fleet-problems.mjs`), escreve o rotulo
em portugues na segunda linha e os tokens crus em `peças=` (ate cinco, `+N`
para o resto). Nome fora da lista vira "uma peça não identificada"; sem lista
legivel a mensagem diz que nao sabe qual peca. Codigo, gravidade, limiar e
deduplicacao sao os de antes. Vale depois de republicar o Worker — publicacao
manual do dono (`wrangler deploy --tag <sha>`, ver
`docs/releases/evidence/watchdog-readonly-release-diagnosis-2026-09-22.md`).

Marcadores: 🔴 SEV1, 🟡 SEV2, 🔵 SEV3, 🟢 recuperacao. Horario no fuso
`America/Sao_Paulo`. O texto e limitado aos 2000 caracteres do Discord e continua
sem URL, slug, body ou label desconhecido — o conteudo dos campos e o mesmo de
antes, so a apresentacao mudou. `src/message.mjs` e o unico lugar com texto
para o dono.

## Bindings e valores

Substituir o placeholder de estado de `wrangler.jsonc` antes do deploy:

- `WATCHDOG_STATE`: namespace KV exclusivo por ambiente;

Nao adicione um binding R2 nativo. Ele tambem concede escrita/remocao. O
watchdog usa a API S3 com um token Cloudflare R2 **Object Read Only**, limitado
ao bucket `mawall-backups`; o cliente exporta somente `list`, `get` de manifesto
e `head` do objeto cifrado. Prefixo, chave, tamanho, redirect e XML sao
validados antes de qualquer dado chegar ao contrato de backup. Cada operacao
inteira (assinatura, fetch e consumo do body) tem prazo de 4 segundos; uma lista
so pode ficar verde depois de uma pagina terminal, sem cursor repetido.

Configurar como vars do Worker, sem query string e sempre HTTPS:

- `WATCHDOG_ENVIRONMENT=staging|production`;
- `API_BASE_URL`;
- `ADMIN_BASE_URL`;
- `MENU_BASE_URL`;
- `SITE_ORIGIN` (opcional): origem HTTPS do site institucional na Vercel. Sem
  ela a sonda `site` nao roda e aparece como `SITE_NOT_CONFIGURED` no cron e
  `status="not-configured"` no `/metrics` — explicita, nunca verde silencioso.
  Com ela, o Worker faz `GET /` e exige 200 com documento HTML completo;
- `API_PATH_PREFIX` (opcional): prefixo global que a API aplica, um unico
  segmento e sem barra final. A API do MaWall roda com
  `app.setGlobalPrefix('api')`, entao producao exige `/api` — sem ele as quatro
  sondas de API batem em 404 e acusam queda com o sistema de pe. Ausente ou `/`
  significa API servida na raiz;
- `WATCHDOG_DEADMAN_SOURCES` (opcional): lista separada por virgula, aceitando
  `synthetic-monitor` e/ou `alertmanager`. Declara uma fonte como obrigatoria
  ANTES do primeiro heartbeat dela. Vazio (o padrao) significa que o dead-man de
  uma fonte so passa a valer depois que ela bate ponto pela primeira vez;
- `BACKUP_PREFIX=mawall-production/daily/` ou
  `mawall-staging/daily/`;
- `R2_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`, usando o
  endpoint S3 exibido pela propria conta, sem path/query/porta. Buckets com
  jurisdicao usam exclusivamente
  `https://<account-id>.eu.r2.cloudflarestorage.com` ou
  `https://<account-id>.fedramp.r2.cloudflarestorage.com`;
- `R2_S3_BUCKET=mawall-backups`.

`wrangler.jsonc` e explicitamente o perfil de producao conhecido. Ele nao
declara route e nao inventa IDs de staging. O binding automatico
`CF_VERSION_METADATA` deve permanecer presente; seu `tag` e o SHA esperado.
Crie um perfil de staging somente quando os IDs reais de KV/R2 e a rota real
existirem. `keep_vars: true` tambem e invariante: endpoint e bucket sao vars
instaladas no painel durante a ativacao e, sem essa chave, o proximo
`wrangler deploy` as remove por tratar o arquivo versionado como fonte de
verdade. Secrets criptografados continuam fora do arquivo.

Configurar com `wrangler secret put` (nunca no Git):

- `WATCHDOG_ACTIVATION`: `production:enabled:v1` ou `staging:enabled:v1`;
- `API_OBSERVABILITY_TOKEN`: o `METRICS_TOKEN` lido pelas rotas fleet/version;
- `MENU_STATUS_URL`: URL completa da vitrine sandbox, terminando em
  `/public/v1/s/<slug>/status` e na mesma origem de `API_BASE_URL`;
- `WATCHDOG_INGEST_TOKEN`: Bearer aleatorio e exclusivo dos dois receivers;
- `R2_S3_ACCESS_KEY_ID` e `R2_S3_SECRET_ACCESS_KEY`: par de um token diferente
  do servico de backup, com permissao **Object Read Only** e escopo somente no
  bucket `mawall-backups`; se a Cloudflare emitir credencial temporaria,
  adicionar `R2_S3_SESSION_TOKEN`. Credenciais temporarias podem e devem ser
  limitadas tambem as acoes `ListObjectsV2`, `GetObject`, `HeadObject` e ao
  prefixo diario do ambiente;
- exatamente um destino: `DISCORD_WEBHOOK_URL`, ou o par
  `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`.

Discord e Telegram devem ser exclusivos por ambiente. O token de ingestao nao
e o token de metricas e nenhum deles pode ser reutilizado pela API publica.

**Duas armadilhas medidas em 20-21/08/2026, ambas pagas com alerta real:**

1. **`wrangler secret put` cria uma versao nova SEM o tag.** A versao "Secret
   Change" nao herda o `--tag` do deploy anterior e o Worker passa a reprovar
   com `EXPECTED_RELEASE_SHA_INVALID` no tick seguinte. Ordem obrigatoria:
   segredos PRIMEIRO, deploy taggeado POR ULTIMO — toda rotacao de segredo
   termina com `wrangler deploy --tag <sha> --var R2_S3_ENDPOINT:... --var
   R2_S3_BUCKET:...` (os `--var` tambem caem se nao repassados).
2. **O re-tag e passo do pipeline de release, nao perseguicao manual.** Todo
   deploy que muda o SHA servido pela frota (inclusive auto-deploy parcial por
   watchPattern) deve ser acompanhado do deploy taggeado do watchdog no mesmo
   SHA; sem isso o vigia alerta `RELEASE_IDENTITY_DIVERGED` corretamente ate a
   convergencia. Incluir o comando acima na ordem de deploy da secao 15.4 do
   plano de release.

   Quem faz esse passo é `.github/workflows/watchdog-release-tag.yml`, no
   `deployment_status` **success** da Railway. Ele carrega duas regras de
   ordem, medidas em 02/09/2026 no merge `d81023d1` (runs 85, 93, 94 e 95):

   - **Deduplicação por SHA publicado.** A Railway emite um evento por serviço
     e por estado. O grupo de concorrência é `watchdog-release-tag-<sha>`, no
     job (não no workflow): os N `success` do mesmo release cancelam-se entre
     si — o mais novo vence e escreve o mesmo resultado — e um evento de outro
     release, ou um que o `if:` do job vai descartar, não cancela mais o run
     legítimo. Antes disso o run 95 (job `skipped`) cancelou o run 94
     (`d81023d1`, o único que devia etiquetar).
   - **Guarda contra etiqueta para trás.** Logo depois do checkout, o job
     compara o SHA publicado com o HEAD atual de `origin/main`. Se for
     ancestral estrito, é um `success` atrasado de um release anterior e o job
     para **verde**, sem tocar no vigia — o run 93 tinha etiquetado
     `f0528789` às 17:19 com web e menu já em `d81023d1` desde 17:13 e 17:15.
     O próprio HEAD, ou um commit fora de `main`, segue normalmente.
   - **Re-sincronização manual** — vigia que ficou para trás, ou rollback
     deliberado a um commit antigo de `main` (que o `deployment_status`
     barraria): disparar o workflow à mão com o SHA publicado, na aba
     Actions ("Run workflow", campo `sha`) ou por
     `gh workflow run watchdog-release-tag.yml -f sha=<sha completo>`. O
     disparo manual **nunca** é barrado pela guarda. A alternativa sem CI é o
     `wrangler deploy --tag` acima com o roster de `emit-release-roster.mjs`
     (README do vigia, "Re-sincronizacao manual").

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

`source` aceita `synthetic-monitor` e mantém `alertmanager` por compatibilidade;
o webhook nativo recomendado do Alertmanager continua em `POST /alerts`.
`status` aceita `healthy|failed`. Em falha, `code` uppercase sanitizado e
obrigatorio. Para o synthetic, `stage` opcional aceita `state-recovery`,
`submit`, `replay`, `tracking` ou `cancel`. Chave extra, PII, body acima de 8
KiB, ambiente divergente ou timestamp invalido sao recusados. `releaseSha` e
obrigatorio no synthetic e deve coincidir com o tag do Worker. Falha synthetic
alerta de imediato e deduplica; heartbeat healthy resolve. Um evento novo
precisa ter no maximo 10 minutos de idade e nao pode estar mais de 2 minutos no
futuro. No synthetic, `observedAt` deve ser o instante UTC canônico produzido
por `Date.toISOString()` (`YYYY-MM-DDTHH:mm:ss.sssZ`); datas impossíveis ou
representações não canônicas são recusadas antes de qualquer RPC ao objeto.

**Status P1.4: `SERIALIZED_DURABLE_OBJECT_SQLITE_V1`.** O Worker deriva o nome
canônico `<environment>:synthetic-monitor` e chama por RPC um Durable Object
SQLite. Assim, todas as aceitações do mesmo ambiente entram na mesma autoridade
serial, inclusive quando chegam concorrentemente de PoPs distintos. O objeto
persiste a decisão aceita antes de responder; retry idêntico retorna
`ALREADY_ACCEPTED`, regressão e conflito retornam `409` sem alterar a sequência.
Staging e production usam objetos diferentes, portanto não formam um gargalo
global não relacionado. Entrega ao receiver e estado de probes permanecem fora
da transação: nenhum I/O externo acontece dentro da autoridade. A prova de
runtime cobre concorrência, regressão, conflito, duplicata, persistência após
eviction e schema/migração v1.

O heartbeat reduzido legado com `source=alertmanager` continua exatamente no
KV e se identifica como `BEST_EFFORT_KV_UNVERIFIED`; ele não herda a garantia
forte do fluxo synthetic. O webhook `/alerts` também continua em KV. Essa
separação evita um singleton global entre fluxos sem mascarar a semântica de
consistência de cada um.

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
`synthetic-monitor` nas integrações novas. O envelope reduzido legado do
Alertmanager permanece aceito somente por compatibilidade e conserva o contrato
KV explicitamente não serializado descrito acima.

### `GET /metrics`

Exige o mesmo `Authorization: Bearer <WATCHDOG_INGEST_TOKEN>` e devolve somente
Prometheus text format, sem identificador de backup, URL, slug, SHA completo ou
valor de heartbeat. As quatro familias sao:

- `mawall_external_check_healthy` para os onze checks de Cron;
- `mawall_external_check_age_seconds` para a idade da ultima observacao;
- `mawall_backup_age_seconds` para a idade do ultimo manifest COMMITTED
  verificado;
- `mawall_synthetic_last_success_age_seconds` para a ultima jornada synthetic
  saudavel.

Toda serie tem exatamente as labels limitadas `environment`, `check` e
`status`; os valores de `check` pertencem a allowlist compilada e `status` e
`healthy|failing|alerting|unknown|not-configured`. Idade ausente ou invalida usa
`+Inf`, para continuar alertavel em PromQL, e a saude correspondente usa `0`.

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
integração em `release:verify` e estritamente local: valida configuração,
contratos e o bundle por `wrangler deploy --dry-run`, sem acessar uma rota
publicada. Depois do deploy, a prova operacional read-only continua obrigatória
e separada: consultar `/metrics` com o segredo, confirmar as quatro
familias/labels e comparar `/health/version` com os checks publicados. Essa
prova nao deve ativar o Worker, disparar receiver nem gravar KV.

## Deadman

Cada Cron verifica a ultima execucao do proprio Worker e os heartbeats de
`synthetic-monitor` e `alertmanager`. Ausencia por mais de 25 horas abre alerta
imediato e a retomada resolve.

Uma fonte que NUNCA existiu nao e cobrada. O dead-man de `synthetic-monitor` e
`alertmanager` so entra em vigor depois do primeiro heartbeat de cada uma, ou
quando a fonte e declarada em `WATCHDOG_DEADMAN_SOURCES`. Esta e a unica regra
fail-safe do vigia, e o motivo e operacional: cobrar por decreto fazia o dono
receber, ~25 h depois da ativacao, dois alertas vermelhos de "coracao parado" de
duas coisas que nunca foram instaladas. Alarme falso na estreia ensina a pessoa
a ignorar o canal — e um canal ignorado ja esta morto quando vier o incidente
real. Depois do primeiro heartbeat o silencio volta a ser defeito e alerta.

## Quando o proprio Cron falha

O Cron roda dentro de `waitUntil`, onde uma excecao morre sem log, sem estado e
sem alerta — e `readWatchdogConfig` lanca na primeira linha, entao qualquer
variavel errada apagava a execucao inteira e o vigia parecia saudavel por nao
reclamar de nada. Hoje a falha de configuracao:

1. sai no log do Worker como `WATCHDOG_SCHEDULED_FAILED code=<CODIGO>`;
2. grava `cron:<ambiente>:last-error` em KV com codigo, instante e o NOME do
   erro (nunca o texto, que pode carregar segredo);
3. alerta o dono dizendo que o silencio a partir dali nao e boa noticia,
   repetindo no maximo uma vez por hora e imediatamente quando o codigo muda.

Diagnostico rapido sem abrir o painel:

```
wrangler kv key get "cron:production:last-error" --namespace-id <id> --remote
wrangler kv key get "delivery:production:latest"  --namespace-id <id> --remote
```

A entrega guarda `status`, `channel`, `code` e um `detail` limitado. Os codigos
distinguem a causa em vez de agrupar tudo como rede: `DELIVERED`,
`RECEIVER_HTTP_ERROR` (com `status=<codigo>`), `RECEIVER_REDIRECTED`,
`RECEIVER_TIMEOUT`, `RECEIVER_REQUEST_REJECTED` (o runtime recusou a
requisicao) e `RECEIVER_NETWORK_ERROR` (apenas o que sobra).

Um Worker nao consegue enviar mensagem enquanto a propria plataforma
Cloudflare esta totalmente indisponivel. O deadman implementado detecta e
alerta o buraco assim que o Cron retoma; para notificacao durante a queda, ainda
e necessario habilitar notificacao de Cron/Worker na conta Cloudflare ou uma
sonda independente. Essa e uma parede externa, nao um segredo ou efeito que o
codigo possa fabricar.

## Ativacao e prova

1. Criar KV e um token R2 S3 `Object Read Only` restrito ao bucket do ambiente.
   Nao criar `r2_buckets`/`BACKUPS`: o dry-run deve provar que o Worker nao tem
   autoridade nativa de `put`/`delete`. Registrar fora do Git o token ID, escopo,
   criador, horario e receipt de leitura; nunca valores secretos.
2. Configurar vars e secrets primeiro em staging; deixar ativacao por ultimo.
   Confirmar que `keep_vars: true` permanece no config antes de publicar, para
   o deploy nao apagar endpoint e bucket instalados no painel.
3. Rodar com Node 22: `pnpm --filter @restaurant-os/external-watchdog check`.
   O gate inclui suites Node e Workers runtime e `wrangler deploy --dry-run`,
   sem credenciais, upload ou telemetria. O dry-run deve mostrar o binding
   `SYNTHETIC_HEARTBEAT_AUTHORITY`, nao deve mostrar binding R2; a configuracao
   versionada deve manter
   `migrations[0].new_sqlite_classes=["SyntheticHeartbeatAuthority"]` e tag
   `v1`.
4. Publicar staging com `wrangler deploy --tag <git-sha-completo>` e confirmar
   que, ainda sem ativacao, nao ha requests.
5. Inserir a ativacao staging e disparar Cron manualmente.
6. Forcar uma falha comum duas vezes, confirmar um unico alerta e recovery.
7. Forcar manifest divergente, confirmar alerta imediato sem body/URL/slug.
8. Testar `/heartbeat` failed/healthy e Alertmanager firing/resolved.
9. Raspar `/metrics` com e sem Bearer; confirmar cardinalidade e `up` externo.
10. Confirmar no KV que nao existe resposta bruta, annotation ou PII.
11. Repetir em production e registrar IDs das contas fora do Git.

Antes do primeiro deploy da migração Durable Object, um abort comum não cria
estado. Depois que `v1` foi publicada, rollback de código não pode atravessar a
mudança de ciclo de vida do Durable Object: a plataforma não permite reverter a
criação da classe por rollback de versão. Para conter, remover
`WATCHDOG_ACTIVATION` torna Cron e receivers inertes. Em seguida fazer um deploy
corretivo para frente mantendo a classe exportada, o binding, a entrada de
migração `v1` e o schema SQLite; nunca apagar a classe/namespace como tentativa
de rollback, pois isso pode perder a autoridade e seu histórico. O KV
deduplicado e o SQLite permanecem preservados.
