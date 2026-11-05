# Deploy de producao no Railway

## Objetivo

Este runbook torna o deploy do backend reproduzivel e separa cinco processos do
mesmo artefato:

- `restaurant-os-api`: HTTP, WebSocket, schedulers/producers BullMQ e **unico
  dono das migrations**;
- `restaurant-os-worker`: lane BullMQ critica e drenagem temporaria da fila
  legada;
- `restaurant-os-worker-outbound`: relay de outbox, webhooks e sincronizacao de
  integracoes;
- `restaurant-os-worker-analytics`: carga operacional e ciclos analiticos;
- `restaurant-os-kafka-consumer`: Inbox Kafka e invalidacao realtime.

Os quatro processos sem dominio publico nunca executam migration. Cada um expoe
somente o health server interno real em `/health/ready`, usado pelo gate de
rollout do Railway.

Os manifests versionados sao:

- web: `/restaurant-os/deploy/railway/web/railway.json`;
- storefront publico (menu): `/restaurant-os/deploy/railway/menu/railway.json`;
- API: `/restaurant-os/deploy/railway/api/railway.json`;
- worker critical: `/restaurant-os/deploy/railway/worker/railway.json`;
- worker outbound: `/restaurant-os/deploy/railway/worker-outbound/railway.json`;
- worker analytics: `/restaurant-os/deploy/railway/worker-analytics/railway.json`;
- consumer Kafka: `/restaurant-os/deploy/railway/kafka-consumer/railway.json`.
- broker Kafka: `/restaurant-os/deploy/railway/redpanda/railway.json`.

Todos os processos da aplicacao, exceto o broker, tambem observam
`/restaurant-os/deploy/railway/RELEASE_TRIGGER.md`. Atualizar o identificador
desse arquivo cria um rollout coordenado do mesmo commit para Web, storefront,
API, workers e consumer quando mudancas anteriores ficaram retidas por um gate
de CI. Isso nao substitui migrations, healthchecks nem a ordem de verificacao: a
API continua sendo a unica dona das migrations e deve ficar saudavel antes da
validacao dos demais processos. O Redpanda nao observa esse gatilho e so deve
ser promovido quando seu proprio artefato mudar.

Quem observa e quem esta fora nao e mais prosa: o roster vive no proprio
`RELEASE_TRIGGER.md` e `pnpm check:deploy-contract` varre `deploy/railway/`,
exige que TODO servico encontrado no diretorio esteja declarado no roster, que
cada observador realmente liste o marcador nos `watchPatterns` e que cada
excluido realmente NAO o liste. Servico novo nasce reprovando ate alguem
escrever de que lado ele esta. Isso existe por causa de 07/08/2026: o manifesto
do `menu` era o unico da aplicacao sem o marcador, e a marca de release passava
por ele sem pedir build — a API servia `a65a8a70` enquanto o storefront publico,
que e a unica superficie de escrita anonima, seguia quatro commits atras em
`5630e08b`.

A ordem de ativacao, ownership e rollback das lanes e do consumer esta em
[`deploy/railway/ONDA3_CONTROL_PLANE.md`](../deploy/railway/ONDA3_CONTROL_PLANE.md).
O provisionamento, PKI, retencao, limites e rollback do broker estao em
[`docs/onda3-kafka-broker-railway.md`](./onda3-kafka-broker-railway.md).

As configuracoes em codigo prevalecem sobre valores equivalentes do dashboard.
Por isso, qualquer mudanca nesses manifests passa pelo mesmo review de codigo
da aplicacao.

## Incidente de 13/07/2026

O pre-deploy encontrou 41 migrations e aplicou a unica pendente,
`20260713220000_retention_controls`, terminando com sucesso. O container de
runtime iniciou em seguida, mas entrou em crash loop durante o bootstrap do
Nest porque `NODE_ENV=production` exige `MFA_ENCRYPTION_KEY` e ela estava
ausente.

A barreira criptografica se comportou corretamente: iniciar sem a chave que
decifra os envelopes TOTP seria inseguro. A lacuna estava no contrato de
configuracao do ambiente. O servico dependia de comandos mantidos somente no
dashboard e nao possuia healthcheck de deploy. Nao remova nem relaxe a validacao
para restaurar o servico. O preflight versionado agora e executado antes da
migration e novamente antes de cada processo; erro de configuracao falha cedo,
com nomes de variaveis e sem imprimir valores.

## Configuracao dos servicos

No Railway, todos os servicos devem apontar para o mesmo repositorio e branch.
Em **Settings > Source** configure exatamente:

| Servico           | Custom Config File                                            | Dominio publico |
| ----------------- | ------------------------------------------------------------- | --------------- |
| Web               | `/restaurant-os/deploy/railway/web/railway.json`              | habilitado      |
| Storefront (menu) | `/restaurant-os/deploy/railway/menu/railway.json`             | habilitado      |
| API               | `/restaurant-os/deploy/railway/api/railway.json`              | habilitado      |
| Critical worker   | `/restaurant-os/deploy/railway/worker/railway.json`           | desabilitado    |
| Outbound worker   | `/restaurant-os/deploy/railway/worker-outbound/railway.json`  | desabilitado    |
| Analytics worker  | `/restaurant-os/deploy/railway/worker-analytics/railway.json` | desabilitado    |
| Kafka consumer    | `/restaurant-os/deploy/railway/kafka-consumer/railway.json`   | desabilitado    |
| API de homologacao | `/restaurant-os/deploy/railway/api-homologacao/railway.json` | desnecessario   |

Todos usam `Root Directory=/restaurant-os`.

**`API de homologacao` e o unico servico desta tabela que NAO e producao.**
Ele existe porque a homologacao do iFood nao roda em producao: o stop-ship
`INT_01_NOT_CERTIFIED` desliga `IFOOD_ENABLED` e `INTEGRATION_WRITES_ENABLED`
em `NODE_ENV=production` (`release-capabilities.ts:178-179`) e nao ha poller.
O ENSAIO e feito por um humano clicando em Central de Pedidos e no KDS — o
polling em si e so trafego de saida — mas quem serve a tela e um web de
homologacao (Caddy, mesmo manifesto do web de producao) fazendo proxy de
`/api` e `/socket.io` para a API pela rede privada; a API em si NAO precisa de
dominio publico. Se um dia ganhar um, desligue-o quando nao houver ensaio em
curso.

**Onde ele mora:** num ambiente Railway PROPRIO (`homologacao`, criado vazio),
e nao dentro de `production`. O inventario (`scripts/lib/railway-inventory.mjs`)
le so `production` e exige exatamente um servico `^postgres` e um `^redis`
entre os nao mapeados; um segundo Postgres ali vira
`POSTGRES_AUTHORITY_AMBIGUOUS` e a promocao GO reprova. Nao o chame de
`staging`: esse nome e o espelho completo da frota que o go-promotion espera.

**O custo, dito em voz alta:** e uma API em `NODE_ENV=development` alcancavel
pela internet atraves do web, com o que isso relaxa (verbosidade de erro,
cookies sem `Secure`, politica de observabilidade que falha aberta sem token).
O que a segura: banco PROPRIO sem dado real, autenticacao inalterada, e o
preflight `homologation-deploy-preflight.ts` (12 provas), que recusa o boot se
qualquer trilho de dinheiro, alcance externo, IA paga ou parede de producao
estiver ligado, se faltar `SECRETS_MASTER_KEY`, `MFA_ENCRYPTION_KEY` ou
`METRICS_TOKEN`, e se o nome do banco nao carregar
`homolog`/`sandbox`/`staging`. O README do servico
(`deploy/railway/api-homologacao/README.md`) tem a lista e a ordem das etapas.

O broker Kafka nao esta nesta tabela porque tem runbook proprio: a linha de
painel dele esta em
[`docs/onda3-kafka-broker-railway.md`](./onda3-kafka-broker-railway.md) (secao
"Servico e volume"). A ausencia e uma excecao nomeada no gate, nao um servico
esquecido — `pnpm check:deploy-contract` exige que cada servico do roster de
`RELEASE_TRIGGER.md` tenha linha de painel no runbook que lhe cabe, recusa linha
que aponte para servico inexistente e recusa caminho de manifesto citado neste
documento fora do roster. Servico novo, portanto, so fica verde depois que
alguem escrever aqui qual caminho o operador deve colar em **Settings >
Source** — a tabela e prescricao, e ela e a UNICA alavanca versionada sobre um
campo que o repositorio nao consegue ler.

Campo em branco nao e hipotese: o servico web ficou com `railwayConfigFile`
vazio, ignorou este manifesto, subiu como site estatico do Railpack e serviu a
origem de producao sem CSP `frame-ancestors`, HSTS, X-Frame-Options,
Referrer-Policy e Permissions-Policy — o achado B2 de 01/08/2026, com o gate de
seguranca verde porque so lia arquivo. A ponte `railway.json` na raiz de
`restaurant-os/` existe por causa disso, e ela cobre apenas o web.

O caminho do config e absoluto a partir da raiz do repositorio; ele nao e
resolvido relativamente ao `Root Directory`. Os watch patterns tambem partem da
raiz do repositorio. Depois do primeiro deploy, confirme em **Deployment
Details** o icone de arquivo ao lado de build/start/pre-deploy/healthcheck: ele
prova que o manifest foi realmente carregado.

Use Railpack nos servicos Node. O runtime e fixado em `22.23.4` por `engines`
e pode ser reforcado no Railway com `RAILPACK_NODE_VERSION=22.23.4`. O pnpm e
fixado com hash pelo campo `packageManager`; nao use `latest` em producao.

### Semantica dos manifests

- API e workers habilitam Corepack, instalam pelo lockfile imutavel, geram
  Prisma Client e compilam somente o workspace `api`. Web e Menu compilam seus
  proprios workspaces; os servicos Docker de backup, watchdog, broker e monitor
  sintetico usam contextos allowlisted e nao executam `pnpm install`.
- A API executa `deploy:preflight:api` antes de `prisma migrate deploy` e repete
  o preflight antes de `start:prod`.
- Cada worker executa `deploy:preflight:worker`; o consumer executa
  `deploy:preflight:consumer`. Todos aguardam o catalogo estrito e **nunca**
  executam migration.
- A API so recebe trafego quando `GET /api/health/ready` retorna `200`.
- Web e Menu so recebem trafego quando seus proprios servidores respondem
  `GET /healthz` com `200`. A prontidao da API e validada separadamente em
  `GET /api/health/ready`; o smoke pos-deploy cruza as duas superficies.
- Nos servicos de aplicacao, `ON_FAILURE` tem tres tentativas, evitando um crash
  loop ilimitado. Crons de execucao unica usam `NEVER` e zero retries.
- Overlap preserva disponibilidade durante a troca. Draining concede 45 s para
  a API, 60 s para o consumer e 150 s para critical/outbound/analytics
  encerrarem apos SIGTERM. Os 150 s cobrem o orcamento derivado do worker
  (3 s de drenagem + `lockDuration` de 120 s + 10 s de flush) mais margem para
  o SIGKILL; `check-deploy-contract` reprova se os numeros divergirem.
- Ao receber SIGTERM, API e workers respondem `503 {status: "draining"}` em
  `/health/ready` por 3 s antes de fechar o socket (SIGINT — o Ctrl+C do
  desenvolvimento — pula a espera: nao ha balanceador a avisar); a readiness
  da API julga so o proprio processo (banco + topologia de jobs), e a frota e
  julgada em `/api/health/fleet`. A metrica
  `restaurant_os_dependency_ready{dependency="fleet"}` e publicada por um
  observador em processo da API (a cada 60 s, primeira leitura ~10 s apos o
  boot), nao pela sonda: ela existe logo apos cada deploy sem que ninguem
  chame a rota.
- No worker, o servidor de health fecha ANTES do worker BullMQ: durante a
  espera pelo job em voo (ate o `lockDuration` de 120 s) `/health/ready` do
  worker responde connection refused, nao 503. E aceitavel porque a Railway
  so sonda o worker no rollout (o healthcheck e gate de deploy, nao monitor),
  e o container novo ja passou no healthcheck quando o antigo recebe SIGTERM.

O healthcheck do Railway e um gate do rollout, nao monitoramento continuo.
Mantenha um monitor externo sobre readiness e sinais do worker.

### Recuperacao dos indices concorrentes da Onda 3

As migrations `20260714120100` e `20260714120400` ate `20260714121000`
contem, cada uma, exatamente um `CREATE INDEX CONCURRENTLY`. Elas cobrem os
indices de delivery e as janelas do cockpit em `TableSession`, `DeliveryOrder`,
`Order`, `Bill`, `CashRegister`, `Ingredient` e `OperationalDeadline`. Nao
acrescente `SET`, `DROP` ou outro comando a esses arquivos: o PostgreSQL
trataria a string multi-comando como bloco transacional e rejeitaria
`CONCURRENTLY`.

Se a conexao cair durante o build, interrompa o rollout e consulte
`pg_index.indisvalid` para
o indice citado pela migration interrompida. Um indice invalido deve ser
removido com `DROP INDEX CONCURRENTLY` em uma sessao administrativa separada;
depois marque a migration como rolled back e execute novamente
`prisma migrate deploy`. Se o indice estiver valido, confirme o catalogo e
resolva a migration como aplicada. Nunca use `IF NOT EXISTS`, pois ele poderia
aceitar silenciosamente um indice invalido.

As colunas de promessa de `DeliveryOrder` e os quatro triggers sobre tabelas
operacionais usam migrations curtas com `lock_timeout=5s` e
`statement_timeout=30s`. Uma contencao cancela o deploy sem deixar o lock
atravessar a migration principal; investigue a sessao bloqueadora e repita em
uma janela segura, sem aumentar timeouts como primeiro recurso.

## Variaveis e referencias

Crie os segredos que pertencem a aplicacao uma unica vez em **Project Settings /
Shared Variables**, no ambiente `production`, e compartilhe-os com API e
worker. Em cada servico, a referencia deve ter a forma
`${{ shared.NOME_DA_VARIAVEL }}`. URLs de banco/Redis devem referenciar
diretamente os respectivos servicos Railway. Isso impede copias divergentes do
mesmo segredo.

Referencias obrigatorias para todos os processos:

- `DATABASE_URL` por referencia ao PostgreSQL privado;
- `JWT_ACCESS_SECRET` e `JWT_REFRESH_SECRET`;
- `MFA_ENCRYPTION_KEY` e `MFA_ENCRYPTION_KEY_VERSION`;
- `NODE_ENV=production`;
- `RAILPACK_NODE_VERSION=22.23.4`;
- `AUTOPILOT_ENABLED=false`;
- `PATTERN_MONITOR_ENABLED=false`;
- `OUTCOME_MONITOR_ENABLED=false`;
- `CONSOLIDATION_MONITOR_ENABLED=false`;
- `INITIATIVE_MONITOR_ENABLED=false`;
- `INITIATIVE_ROLLOUT_ENABLED=false`;
- `BACKGROUND_JOBS_REDRIVE_ENABLED=false`.
- `BACKGROUND_JOBS_DISCARD_ENABLED=false`.

### Capacidades de release: TODAS explicitas, sempre

`releaseCapabilityIssues` percorre `RELEASE_CAPABILITY_KEYS` e exige que CADA
capacidade do catalogo chegue como string nao vazia. Faltando uma, o preflight
reprova com `RELEASE_CAPABILITY_REQUIRED:<NOME>` e o processo sai com codigo 1
ANTES de subir — o preflight esta encadeado com `&&` no startCommand.

Isso vale para os CINCO processos de backend: `api`, `worker`, `worker-outbound`,
`worker-analytics` e `kafka-consumer`. `web` e `menu` nao leem o catalogo.

**Capacidade nova no catalogo e uma acao no PAINEL antes do merge, e nao depois.**
Em 26/08/2026 `TERMINAL_PAYMENTS` entrou no catalogo e ninguem a criou no painel:
build e initialization passaram nos cinco servicos e o `Pre deploy command`
reprovou em menos de 30 segundos em todos. A Railway segurou a versao anterior,
entao producao nao caiu — mas o release inteiro ficou parado por uma variavel.

O sinal que existia para avisar disso e
`services.<servico>.variables.missingRequiredNames` no inventario
(`docs/releases/rel-00-railway-inventory-*.json`). Ele e calculado como
`requiredNames` menos `names`, e a semantica dos dois NAO e a mesma:

| campo                  | significado                             | quem edita                   |
| ---------------------- | --------------------------------------- | ---------------------------- |
| `requiredNames`        | o que o catalogo do candidato exige     | derivado; acompanha o codigo |
| `names`                | o que o painel REALMENTE tem            | so quem olhou o painel       |
| `missingRequiredNames` | a diferenca — a lista de coisas a criar | derivado dos dois            |

Acrescentar o nome novo em `names` junto de `requiredNames` faz
`missingRequiredNames` continuar vazio e o gate passar — e foi exatamente assim
que o aviso morreu naquele dia. `names` e uma OBSERVACAO: escrever nele algo que
o painel nao tem e falsificar a observacao, nao atualizar o documento.

Para a topologia com lanes:

- `REDIS_URL` deve referenciar o Redis privado e persistente;
- API: `BACKGROUND_JOBS_MODE=queue`, `BACKGROUND_JOBS_ROLE=api` e
  `BACKGROUND_JOBS_TOPOLOGY=lanes`;
- os manifests fixam ownership e concorrencia inicial por profile: critical 4,
  outbound 2 e analytics 1;
- o consumer usa `BACKGROUND_JOBS_MODE=off` e exige Kafka, DLQ e emitter Redis.

O entrypoint do worker reforca o papel `worker`, mas a variavel explicita torna
a intencao operacional auditavel. Nunca suba o worker sem Redis. Nao troque
`BACKGROUND_JOBS_MODE` para `inline` em producao e nao habilite o autopilot como
atalho de recuperacao.

Mantenha `NUVEM_FISCAL_ENABLED=false` enquanto o perfil fiscal sandbox estiver
fora do rollout. Para promove-lo, crie primeiro `SECRETS_MASTER_KEY` com 32 bytes
aleatorios em hexadecimal e compartilhe a mesma referencia com API e workers;
so entao altere `NUVEM_FISCAL_ENABLED=true`. O schema e o preflight recusam a
flag sem chave. Mesmo com a flag ausente ou falsa, o bootstrap de producao
tambem falha se o banco ja contiver uma conexao `nuvem-fiscal` em `ACTIVE` ou
`DEGRADED`, evitando que uma configuracao ativa seja publicada sem capacidade
de decifrar seu secret handle. Nao consulte nem copie `secretRef` no diagnostico.

Configure na API, conforme o dominio real, `CORS_ORIGIN`, `FRONTEND_URL`,
cookies e `TRUST_PROXY`.

Em producao, `TRUST_PROXY` aceita somente a allowlist de IPs/CIDRs dos proxies
que realmente conectam ao processo. Nao use contagem numerica de saltos: o host
publico da API e o caminho privado via Caddy podem ter comprimentos diferentes,
e um caminho mais curto transforma `X-Forwarded-For` fornecido pelo cliente em
`req.ip`. Meça os peers no ambiente publicado antes de preencher a variavel.

MEDIDO EM 01-02/10/2026 (achado X11): com `TRUST_PROXY=127.0.0.1/32` a API via
o no do proxy da Railway no lugar do cliente — cinco pedidos do mesmo lugar
com cinco `sourceIpHash`, e duas redes diferentes com o mesmo hash. A FAIXA do
proxy NAO foi medida por nos: segundo a Railway (respostas da equipe no
Central Station), o proxy conecta de `100.x`; a parte privada disso e
`100.64.0.0/10` (espaco compartilhado da RFC 6598, nao roteavel na internet; a
vizinha `100.0.0.0/10` e publica e NAO entra). E a mesma fronteira que a ponte
da loja e o Caddy do painel ja usam. Valor, a confirmar pelo log abaixo:

- servico `api`: `TRUST_PROXY=100.64.0.0/10`.

Em producao (`NODE_ENV=production`) a lista vira UM SALTO SO
(`compileSingleHopTrust` em `services/api/src/config/trust-proxy.ts`, revisao
de seguranca da onda R0, 02/10/2026): se quem conectou esta na faixa, o
endereco imediatamente a esquerda dele no `X-Forwarded-For` e o cliente; nada
mais a esquerda e lido nem pulado. O preflight so aceita entradas contidas em
espaco nao roteavel (127/8, 10/8, 172.16/12, 192.168/16, 100.64/10, 169.254/16,
::1, fc00::/7, fe80::/10); `100.0.0.0/8` ou `0.0.0.0/1,128.0.0.0/1` reprovam
com `TRUST_PROXY_INVALID`.

ISTO E MUDANCA DE PAGAMENTO, nao so de cupom (revisao de pagamento da onda R0,
F1): o balde de tentativas de Pix/cartao online (`assertWithinAttempts`, 4 a
cada 15 min por filial e IP), o `@Throttle` do pedido e o `remoteip` do captcha
passam a ver o cliente, e nao mais o no da borda. ANTES de trocar, leia (so
leitura) quantos `429 PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED` sairam em
`POST /api/public/v1/s/*/orders` — e o numero que mostra quantos clientes
legitimos a borda compartilhada ja barrou. Com `IFOOD_WEBHOOK_ALLOWED_IPS`
ligado, a lista passa a valer contra o IP real do iFood: leia a lista antes.

A PROVA DEPOIS DO DEPLOY, decisiva e sem gravar IP (achado M1). Logo depois da
troca, antes de qualquer outra coisa, mande UMA requisicao com a cadeia escrita
a mao, usando enderecos das faixas de EXEMPLO (RFC 5737), que nenhum cliente
real tem:

```bash
curl -s -o /dev/null -w '%{http_code}\n' \
  -H 'X-Forwarded-For: 198.51.100.7' -H 'X-Real-IP: 198.51.100.8' \
  "https://<dominio-da-api>/api/public/v1/s/<slug>"
```

No `http.request.completed` dessa requisicao (`/api/public/`), exija as tres:

- `peerIpRange=cgnat` (quem conectou e a borda na faixa);
- `clientIpKind=public` — a borda ANEXOU o seu IP real a direita da cadeia;
  **`clientIpKind=documentation` quer dizer que a borda REPASSA o XFF do
  cliente sem anexar: `req.ip` vira escolha de quem chama.** Volte para
  `TRUST_PROXY=127.0.0.1/32` NA HORA;
- `forwardedHops=2` (a sua entrada + a da borda).

Qualquer outro resultado: volte para `127.0.0.1/32` e meça antes de tentar de
novo. `clientIpKind=private` com `peerIpRange=cgnat` indica um salto interno a
mais: com um salto so, ele aparece em vez de ser pulado — meça a faixa dele
antes de inclui-la.

A JANELA ENTRE O MERGE E ESTA TROCA (achado m11): enquanto `TRUST_PROXY` nao
muda, `req.ip` e o no da borda e a perna de IP do "so no 1o pedido" fica
DESLIGADA para todo visitante (o telefone continua conferido). Em loja que NAO
exige conta, o boas-vindas pode ser colhido trocando o telefone digitado.
Troque o `TRUST_PROXY` (com a prova acima) logo depois do merge.

O caminho do painel (Caddy do servico Web pela rede privada) continua
chegando com o endereco privado do Caddy enquanto essa faixa nao for medida e
incluida; nao chute a faixa privada.

A PONTE DA LOJA (`apps/menu/customer-session-proxy.mjs`) chama a API pela URL
publica nas rotas de login, cadastro e renovacao do cliente; para a API, o
"cliente" dessas rotas seria a saida da ponte, um balde de teto para todas as
lojas. Com o MESMO `STOREFRONT_CLIENT_IP_SECRET` (32+ caracteres, proprio) nos
servicos `api` e `menu`, a ponte envia o IP do cliente assinado no cabecalho
`x-storefront-client-ip` (contrato em
`services/api/src/security/client-ip.ts`); sem o segredo, o cabecalho e
ignorado. O log mostra `clientIpBridge=accepted` quando funciona.

Desde a revisao de seguranca da onda R0 (02/10/2026):

- a API so aceita o cabecalho nas cinco rotas que a ponte chama
  (`auth/password/login|register`, `auth/otp/verify`,
  `auth/session/refresh|logout`, sempre `POST`); em `POST /orders`, tentativas
  de cartao, envio de codigo e cadastro ele e ignorado (`clientIpBridge=route`);
- o segredo e contado DEPOIS do `trim`: espacos em volta nao contam, e menos de
  32 bytes uteis reprova o boot e o preflight
  (`STOREFRONT_CLIENT_IP_SECRET_INVALID`);
- a ponte so assina o `x-real-ip` de quem conecta da borda (`100.64.0.0/10`);
  qualquer outro par (servico irmao na rede privada) assina o proprio endereco;
- UM SEGREDO POR AMBIENTE (achado m5): o texto assinado nao amarra host, entao
  um cabecalho capturado em `homologacao` valeria em `railway` dentro da janela
  de 30 s se o segredo fosse o mesmo. Nunca copie o valor entre ambientes.

### Sessao mobile first-party

O painel autenticado nao pode chamar o dominio publico da API diretamente. O
dominio `up.railway.app` esta na Public Suffix List; portanto dois servicos
Railway publicados sao sites diferentes, e Safari/iOS bloqueia o cookie da API
como terceiro mesmo com `SameSite=None` e `credentials: include`.

No servico **Web**, configure:

- `API_PROXY_UPSTREAM=http://${{intelligent-charm.RAILWAY_PRIVATE_DOMAIN}}:${{intelligent-charm.PORT}}`
  (runtime do Caddy; nunca use prefixo `VITE_` para DNS privado);
- `VITE_API_URL=https://<dominio-publico-do-web>/api`;
- `VITE_REALTIME_URL=https://<dominio-publico-do-web>/realtime`;
- remova `VITE_SOCKET_URL` ou mantenha-o com a mesma origem apenas como fallback.

O `Caddyfile` encaminha `/api` e `/socket.io` para o upstream privado sem
remover o prefixo. Assim, cookies de acesso, refresh e CSRF pertencem ao dominio
que aparece na barra do navegador, e o upgrade WebSocket usa a mesma sessao.
Promova a mudanca de proxy e as variaveis no mesmo deploy; apontar o bundle para
`/api` antes de o proxy existir transforma as chamadas em fallback HTML do SPA.
Depois do deploy, prove `GET <web>/api/health` como JSON da API e um handshake
WebSocket em `<web>/socket.io/?EIO=4&transport=websocket` antes de considerar o
mobile liberado. O gateway desabilita polling deliberadamente; um probe HTTP
com `transport=polling` deve responder `400` e nao certifica o proxy realtime.

> **ANTES DO PROXIMO DEPLOY DA API: `METRICS_TOKEN` virou obrigatorio.**
> O preflight passou a reprovar com `METRICS_TOKEN_REQUIRED` quando o segredo
> falta ou tem menos de 32 caracteres uteis, e ele roda tanto no `preDeploy`
> quanto no `startCommand` — **sem a variavel a API nao sobe**. A regra existe
> porque o estado anterior era pior e silencioso: sem o segredo, `/api/metrics`,
> `/api/health/version` e `/api/health/operations/outbox` respondiam 404 e o
> deploy subia com observabilidade zerada sem nenhum sinal. Gere o segredo e
> grave na variavel do servico **api** ANTES de promover esta versao. Workers e
> consumer agora tambem expoem `GET /health/version` com a MESMA politica
> fail-closed: sem METRICS_TOKEN configurado neles a rota responde 404 e o
> processo sobe normalmente — configure o token nesses servicos apenas se
> quiser sonda-los. Variavel trocada sem redeploy
> continua valendo a do container velho — force o redeploy. Kafka continua opt-in no codigo; sem brokers, o
> outbox permanece persistido e o publisher externo nao liga. A promocao completa
> da Onda 3, porem, exige broker, topics/DLQ provisionados e o servico consumer
> saudavel.

OpenTelemetry e opcional e nao deve bloquear a recuperacao. Comece com
`OTEL_ENABLED=false`. Habilite apenas depois de existir um endpoint OTLP HTTPS
valido, com um `OTEL_SERVICE_NAME` distinto por processo (`api`, `critical`,
`outbound`, `analytics` e `kafka-consumer`). Nunca coloque credenciais na URL do
endpoint.

## Identidade de release por processo (F10-04)

"Esta no ar" e "e o release aprovado" sao afirmacoes independentes. Cada
processo publicado carrega um carimbo verificavel de qual artefato ele e, e a
sonda de deploy compara o commit publicado com o aprovado antes de considerar a
promocao concluida. A resolucao vive num unico helper
(`services/api/src/config/build-identity.ts`); nenhum processo responde por
caminho proprio.

- **API** — `GET /api/health/version` (Bearer `METRICS_TOKEN`) responde
  `{service, commit (12 chars), commitSource, builtAt, configFingerprint,
timestamp}`. `commitSource` declara a procedencia: `APP_GIT_SHA` (build fora
  da Railway, precedencia), `RAILWAY_GIT_COMMIT_SHA` (injetada pela plataforma)
  ou `build-info.json` (fallback do build). `configFingerprint` e um sha256
  truncado (16 hex) sobre uma allowlist explicita de configuracao NAO-secreta —
  segredo nao altera o hash (ha spec provando) — e serve para detectar que a
  configuracao do servico mudou entre duas observacoes, sem revelar qual e.
- **Workers e kafka-consumer** — o servidor de health (`worker-health.ts`)
  ganhou `GET /health/version` com o mesmo shape mais `component`
  (`background-worker` | `kafka-consumer`) e a MESMA politica do token: em
  producao sem `METRICS_TOKEN` a rota responde 404 (fail-closed) e o processo
  sobe normalmente. Alem da rota, todo worker loga no boot um JSON estruturado
  `{event: "worker.boot", component, lanes, commit, commitSource, builtAt,
configFingerprint}` — a resposta para "qual build rodava as 14h?" mora no
  log mesmo que ninguem tenha sondado a rota.
- **builtAt real** — o `buildCommand` dos cinco servicos da familia da API
  grava `services/api/dist/build-info.json` (`{commit, builtAt}`) logo apos o
  build; e o fallback que o helper le quando as variaveis nao declaram commit
  ou instante. Sem isso producao respondia `builtAt: null` (auditoria de
  04/08). O `check-deploy-contract` congela o comando.
- **Web e storefront (menu)** — o build do Vite carimba o artefato em dois
  lugares: meta tags `app-commit`/`app-built-at` no `index.html` e um
  `dist/version.json` (`{service, commit, builtAt}`) buscavel por HTTP sem
  autenticacao — frontends sao artefatos publicos, o commit deles ja e visivel
  no bundle. `GET <web>/version.json` e `GET <menu>/version.json` saem com
  `Cache-Control: no-store` (Caddyfile no web, `serve.mjs` no menu): um stamp
  imutavel em cache aprovaria promocao com base num commit que nao esta mais no
  ar. Os dois healthchecks usam `/healthz` e falham fechado ao ler esse mesmo
  manifesto local, provando o artefato sem acoplar a promocao a API. O smoke
  ainda consulta `/version.json` para comparar o SHA publico com API, workers e
  consumer; readiness individual nao certifica coordenacao da frota.

## Recuperacao segura da chave MFA

### 1. Antes de gerar qualquer chave

Congele novos deploys e confirme que `AUTOPILOT_ENABLED=false`. Execute somente
uma consulta agregada de contagens e versoes; nao selecione ciphertext, IV,
auth tag, usuario ou tenant:

```sql
SELECT 'credential' AS source, "keyVersion", COUNT(*)::bigint AS envelopes
FROM "MultiFactorCredential"
GROUP BY "keyVersion"
UNION ALL
SELECT 'enrollment' AS source, "keyVersion", COUNT(*)::bigint AS envelopes
FROM "MfaEnrollment"
GROUP BY "keyVersion"
ORDER BY source, "keyVersion";
```

O helper versionado executa exatamente essa verificacao e emite somente JSON
agregado:

```powershell
$databaseService = 'Postgres'
railway run --no-local --service $databaseService --environment production pnpm --filter api exec node scripts/check-mfa-production-state.mjs
```

- Se o SQL nao retornar linhas, ou o helper informar `credentialCount=0` e
  `enrollmentCount=0`, nao existe envelope MFA persistido: uma chave inicial de
  versao `1` pode ser criada.
- Se existir qualquer linha, **pare**. Recupere do escrow a chave que corresponde
  a cada `keyVersion`. Gerar outra chave com a mesma versao tornaria os
  envelopes existentes indecifraveis; incrementar a versao tambem nao recupera
  os envelopes antigos.

### 2. Geracao e custodia

A chave tem exatamente 32 bytes aleatorios representados por 64 caracteres
hexadecimais. Gere-a em uma estacao administrativa confiavel com CSPRNG e
mantenha o valor somente em memoria durante a injecao:

```powershell
$mfaKey = [Convert]::ToHexString(
  [Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
).ToLowerInvariant()
```

Nao imprima `$mfaKey`, nao a coloque na linha de comando, `.env`, commit, log,
ticket ou chat. Grave primeiro em um cofre corporativo/KMS com acesso de duas
pessoas e metadados de ambiente, versao, data, responsavel e aprovador. O ticket
do incidente guarda somente o identificador do registro no cofre e, se usado,
o fingerprint SHA-256; nunca o segredo.

Cadastre `MFA_ENCRYPTION_KEY` como shared variable de producao e
`MFA_ENCRYPTION_KEY_VERSION=1`, referencie ambas nos dois servicos e sele a
variavel secreta no Railway quando o plano/recurso estiver disponivel. O escrow
externo e obrigatorio porque uma variavel selada nao pode ser recuperada pela
UI/API/CLI. Depois da injecao, limpe a variavel de memoria e qualquer clipboard
utilizado:

```powershell
Remove-Variable mfaKey -ErrorAction SilentlyContinue
Set-Clipboard -Value ''
```

Revise as staged changes mostrando apenas nomes/presenca das variaveis. Nao use
`railway variable list -k` nem exporte o ambiente para um arquivo. Referencie a
mesma shared variable nos dois servicos e promova-os na ordem de rollout abaixo.

### 3. Rotacao

Nunca substitua a chave mantendo a versao:

1. Consulte novamente apenas contagens por `keyVersion`.
2. Copie a chave atual no cofre para a shared variable
   `MFA_ENCRYPTION_KEY_PREVIOUS` e a versao atual para
   `MFA_ENCRYPTION_KEY_PREVIOUS_VERSION`.
3. Gere uma nova chave, incremente `MFA_ENCRYPTION_KEY_VERSION` e registre ambos
   no cofre antes do deploy.
4. Compartilhe as quatro variaveis com API e worker e execute o rollout. Novos
   envelopes usam a versao nova; um TOTP valido recifra a credencial antiga.
5. Monitore a consulta agregada ate nao existir credencial nem enrollment na
   versao anterior. Usuarios que usarem apenas recovery code precisam fazer
   step-up TOTP ou novo enrollment.
6. So entao remova as duas variaveis `PREVIOUS`. Preserve o registro antigo no
   cofre conforme a politica de retencao e destrua-o com dupla aprovacao.

Rollback de codigo nao autoriza remover a chave anterior nem reutilizar numero
de versao. Durante uma rotacao, mantenha ambas as versoes ate a recuperacao e a
recifragem estarem comprovadas.

## Ordem de rollout

### Primeira ativacao da fila

O healthcheck de rollout da API comprova processo e banco; a saude BullMQ e um
gate operacional separado. Isso permite criar o primeiro worker sem desligar
silenciosamente os jobs:

1. Provisione PostgreSQL/Redis privados, backup e alertas; nao exponha Redis.
2. Configure API e worker com `BACKGROUND_JOBS_MODE=queue`, seus papeis
   explicitos e a mesma referencia `REDIS_URL`.
3. Deploy da API: preflight, migration, start e readiness devem passar. Ate o
   worker existir, `/api/health/background-jobs` deve permanecer degradado.
4. Deploy do worker; confirme nos logs o
   heartbeat e o consumer pronto.
5. Exija `GET /api/health/background-jobs` saudavel, readiness `200`, pelo menos
   um worker ativo, schedulers sincronizados, DLQ vazia e lag convergindo.

O preflight rejeita `auto`, `inline` e `off` nos dois processos de producao.
Nao aceite producao sem worker como estado final e nao reative timers inline.

### Rollout dos ciclos da Sinapse (Onda 2C.2)

O catalogo possui nove definicoes e oito executaveis. Pattern, Outcome e
Consolidation foram extraidos para a fila; Initiative esta apenas catalogada e
seu processador permanece bloqueado. `INITIATIVE_MONITOR_ENABLED` e
`INITIATIVE_ROLLOUT_ENABLED` devem continuar em `false`, assim como
`AUTOPILOT_ENABLED`.

Promova os ciclos um por vez e use os mesmos valores na API e no worker:

1. Faca o primeiro deploy com Pattern, Outcome, Consolidation e Initiative em
   `false`; confirme readiness, worker ativo, DLQ vazia, lag estavel e os jobs
   operacionais anteriores saudaveis.
2. Defina somente `PATTERN_MONITOR_ENABLED=true`, redeploy API e worker e
   observe pelo menos um intervalo completo. Exija conclusao, watermark
   monotono, ausencia de duplicacao material e SLO dos jobs criticos preservado.
3. Depois do canário de Pattern, volte `PATTERN_MONITOR_ENABLED=false`, defina
   somente `OUTCOME_MONITOR_ENABLED=true` e repita a mesma janela de observacao.
4. Depois do canário de Outcome, volte `OUTCOME_MONITOR_ENABLED=false` e ative
   somente `CONSOLIDATION_MONITOR_ENABLED=true`, com o mesmo gate.
5. Diante de regressao, volte apenas a flag do ultimo ciclo para `false`,
   redeploy os dois processos e preserve fila, banco e evidencias para analise.

Prioridade BullMQ organiza a espera, mas nao interrompe um job que ja esta em
execucao. O worker compartilhado e sua concorrencia sao um orcamento de
capacidade, nao uma lane critica garantida; durante o canary, nao ative dois
novos ciclos na mesma janela. Leases, locks, watermarks e operacoes monotonas
reduzem repeticao e sobrescrita em retry, mas nao constituem exactly-once entre
Redis, PostgreSQL e efeitos externos.

O lag de Pattern, Outcome e Consolidation usa o watermark PostgreSQL duravel,
alem das conclusoes ainda retidas no BullMQ. Portanto, a retencao curta da fila
nao apaga a ultima conclusao conhecida e um restart da API nao deve normalizar
um job atrasado. Antes da primeira conclusao persistida, vale apenas a graca
inicial baseada na sincronizacao do scheduler.

Somente depois dos três canários isolados e de medição de capacidade considere
manter dois ciclos habilitados ao mesmo tempo. O preflight limita ciclos
analíticos a `concurrency - 1`; não habilite os três com concorrência `3`.

### Redeploy so do servico afetado (D11, 02/10/2026)

Decisao do dono: cada merge reconstroi **so** o que ele toca. As
`watchPatterns` de cada `deploy/railway/<servico>/railway.json` sao o mapa:

| Mudanca em | Reconstroi |
| --- | --- |
| `apps/menu/**` | so `menu` (a loja) |
| `apps/web/**`, `Caddyfile` | so `web` (o painel) |
| `apps/web/src/design-system/v2/accent-runtime.ts` | `web` e `menu`: a loja importa este arquivo do painel |
| `services/api/**` (inclui migrations) | `api`, os tres workers, `kafka-consumer` e `api-homologacao` |
| `packages/money-core/**` | menu, web e a familia da API |
| `packages/offline-sync/**`, `packages/help-catalog/**` | web e a familia da API |
| `packages/contracts/**` | so a familia da API |
| `packages/api-client/**`, `docs/**`, `auditoria/**`, `scripts/**`, `apps/desktop/**` | nada |
| `pnpm-lock.yaml`, `package.json` raiz, `patches/**`, `turbo.json` | todos os servicos Railpack |
| `deploy/railway/RELEASE_TRIGGER.md` | a FROTA inteira (os sete da aplicacao) |

Regras:

1. **Nao edite o `RELEASE_TRIGGER.md` num PR que muda um servico so.** Ele e o
   gatilho da frota inteira: foi ele, e nao a lista de cada servico, que fez
   uma correcao de CSS do painel (#407) redeployar os sete servicos. Edite-o
   so quando a intencao for alinhar a frota no mesmo SHA.
2. Cada servico observa **so os pacotes do workspace que consome** — nunca
   `packages/**` inteiro. `scripts/tests/railway-watch-scope.test.mjs`
   deriva o consumo do `package.json` e do codigo-fonte de cada app e reprova
   o servico que passar a importar um pacote sem observa-lo (ou que observar
   um que nao usa); `check-deploy-contract` exige as listas e recusa o
   padrao amplo.
3. O mesmo teste mapeia caminhos de exemplo para os servicos esperados: mudou
   a regra, mude a tabela acima e o teste juntos.

### Deploys normais

1. Garanta migration expand/contract compativel com a versao antiga.
2. Deploy da API primeiro; ela e a unica migration owner.
3. Espere readiness e smoke tests autenticados.
4. Deploy do worker e confirme heartbeat, fila, DLQ e lag.
5. So depois remova colunas/contratos antigos em uma release posterior.

Nao dispare API e worker simultaneamente quando houver migration. O overlap
pode manter duas revisoes do mesmo processo durante a troca; locks BullMQ e
advisory locks continuam obrigatorios.

## Verificacao e rollback

Checklist minimo depois de cada deploy:

- build e preflight terminaram sem valores de secrets nos logs;
- somente o pre-deploy da API mostrou `prisma migrate deploy`;
- `GET /api/health` responde e `GET /api/health/ready` retorna `200`;
- login, refresh, CSRF e WebSocket autenticado passaram em smoke test;
- background jobs mostram producer e worker saudaveis, DLQ zero e lag estavel;
- logs nao repetem `bootstrap.failed`, `MFA_ENCRYPTION_KEY` ausente ou restart;
- tracings, se habilitados, diferenciam API de worker e nao contem PII/secrets.

Se o novo deploy falhar antes de receber trafego, preserve banco e segredos e
faça rollback para a ultima imagem saudavel. Migration ja aplicada nao e
desfeita automaticamente: corrija com uma migration forward. Se a readiness
falhar por Redis/worker, restaure essa dependencia; nao enfraqueca o endpoint.

**Antes de clicar em Redeploy, pergunte se o rollback e legitimo.** Voltar o
container quando existe migration entre o artefato publicado e o alvo nao e
rollback: e codigo velho falando com schema novo. O comando responde isso em
segundos:

```powershell
pnpm rollback:deploy:plan                 # sonda /version.json e usa o SHA PUBLICADO
node scripts/rollback-drill.mjs deploy plan --current=<sha publicado> --target=<sha alvo>
```

O comando **nao assume o HEAD local**: ele pergunta as origens qual artefato
esta no ar. Durante um incidente producao esta atras do HEAD — em 07/08/2026 o
admin servia `9cdca528`, o storefront `0ae13a57` e o HEAD era `5ce6f6e2`, tres
SHAs diferentes —, e planejar a janela `HEAD..HEAD~1` descreveria um rollback
que ninguem vai fazer, com um `LIBERADO` tranquilizador sobre a janela errada.
Se as origens divergirem entre si, ou se nao houver rede, o comando **para** e
pede `--current=<sha publicado>`; `--current=HEAD` continua disponivel para quem
quiser a janela do HEAD de proposito.

`ROLLBACK DE ARTEFATO PROIBIDO` significa que ha migration na janela; os
caminhos validos (corrigir para frente, reverter a migration se o plano disser
REVERSIVEL, ou restaurar backup) saem na propria saida do comando. Para
cronometrar o RTO da volta, inicie `deploy verify --sha=<alvo>` ANTES de
disparar o Redeploy. Roteiro completo, o que ja foi medido e o que continua
desconhecido: [recuperacao-rpo-rto.md](recuperacao-rpo-rto.md).

Referencias operacionais: [config as code](https://docs.railway.com/config-as-code/reference),
[monorepos e caminhos absolutos](https://docs.railway.com/deployments/monorepo),
[healthchecks](https://docs.railway.com/deployments/healthchecks),
[shared/reference/sealed variables](https://docs.railway.com/variables) e
[Railpack Node](https://railpack.com/languages/node/).
