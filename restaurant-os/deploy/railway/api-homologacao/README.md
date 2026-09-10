# `api-homologacao` — o ambiente onde a homologação do iFood pode rodar

> Escrito em 09/09/2026, quando a conta Profissional (CNPJ do MaWall) foi criada
> e o app `MaWall PDV — Homologação` foi cadastrado no Portal. **Revisado em
> 10/09/2026** contra a Railway real e contra o código, com 32 refutações e 5
> varreduras independentes: a primeira versão mandava copiar os segredos de JWT
> da produção, aceitava `auto` num lugar que só acende com `true`, aceitava o
> papel `api` num serviço que não tem worker, e não citava as variáveis sem as
> quais o boot é recusado, o ensaio para no meio, ou a observabilidade fica
> aberta na internet. E não dizia que um banco novo não tem ninguém dentro —
> nem assinatura, sem a qual a integração responde 403.

## Por que este serviço existe

A homologação do iFood **não pode rodar contra produção**. Não é cautela: é o
código.

```
services/api/src/config/release-capabilities.ts:178-179
  IFOOD_ENABLED: 'INT_01_NOT_CERTIFIED'
  INTEGRATION_WRITES_ENABLED: 'INT_01_NOT_CERTIFIED'
```

Em `NODE_ENV=production` as duas capacidades resolvem `false`
(`release-capabilities.ts:388`) e **não existe poller**. O wizard do Portal
geraria pedidos de teste e não teria com quem falar.

A saída é um serviço com `NODE_ENV` ≠ production. Mas `NODE_ENV` só aceita
`development | test | production` (`env.schema.ts:120`) — **não existe
`staging`** — e o `startCommand` da API roda `deploy:preflight:api`, que
reprova qualquer `NODE_ENV` ≠ production (`production-deploy-preflight.ts:54`).

Então este serviço roda como `development` e **pula o preflight de produção**.
Pular aquele preflight é o tipo de atalho que um dia recebe a `DATABASE_URL`
errada num copiar-e-colar. O preço de pular é
`services/api/src/config/homologation-deploy-preflight.ts`: em vez de provar
"isto é produção", ele prova o **inverso**, e recusa o boot quando a prova
falha. Ele também prova que o ensaio tem o que precisa para não morrer no meio
(poller com consumidor, cofre que sela, segundo fator que cadastra,
observabilidade fechada).

## Onde criar: um ambiente Railway próprio

Crie um **ambiente novo e vazio** no projeto (`homologacao`), e não serviços
soltos dentro de `production`. O motivo não é gosto: o inventário de release
(`pnpm release:railway-inventory`, `scripts/lib/railway-inventory.mjs`) lê só o
ambiente `production`, joga todo serviço que não reconhece em
`platformServices` e exige **exatamente um** cujo nome case `^postgres` e um
`^redis`. Um `postgres-homologacao` ao lado do `Postgres` vira
`POSTGRES_AUTHORITY_AMBIGUOUS`, o inventário cai para `AUTHENTICATED_PARTIAL` e
a promoção GO reprova. Um `web-homologacao` com o mesmo Config-as-code do web
de produção derruba a captura inteira (`RAILWAY_SERVICE_MAPPING_AMBIGUOUS:web`).
Num ambiente próprio nada disso existe, os nomes `Postgres`/`Redis` do template
podem ficar como nascem, e as referências `${{Postgres.PGUSER}}` nunca apontam
para produção por descuido.

Se, mesmo assim, for dentro de `production`: nomeie os bancos com o prefixo
**depois** (`homolog-postgres`, `homolog-redis`), nunca `postgres-…`/`redis-…`,
e dê ao web de homologação o Config-as-code
`/restaurant-os/deploy/railway/web/railway.json` (idêntico ao da raiz, mas não
casa a definição do web de produção).

## Variáveis que o preflight exige

O preflight recusa o boot sem estas. Não são sugestão — cada uma fecha um
caminho de dano real ou de ensaio que para no meio (o arquivo do preflight
explica cada um, prova por prova):

| Variável | Valor | Por quê |
| --- | --- | --- |
| `HOMOLOGATION_SANDBOX` | `true` | Intenção explícita. Não existe em produção, então ninguém chega aqui copiando o env de lá. |
| `NODE_ENV` | `development` | Sem isso as capacidades do iFood resolvem `false` e não há poller. |
| `DATABASE_URL` | banco **próprio**, com `homolog`/`sandbox`/`staging` **no nome do banco** | Colar a URL de produção aqui não boota. Pedido de teste do iFood gravado no banco da loja real fica misturado com dinheiro, comanda e estoque de verdade. |
| `IFOOD_ENABLED` | `true` | É o motivo do serviço existir. |
| `INTEGRATION_WRITES_ENABLED` | `true` | Sem escrita não há confirmar/despachar/cancelar. |
| `INTEGRATION_SYNC_ENABLED` | `true` — o **literal**, nunca `auto` | A capacidade e o scheduler só acendem com `=== 'true'`. Com `auto` o serviço sobe verde, `IFOOD_ENABLED` resolve `false` e não há poller. |
| `BACKGROUND_JOBS_MODE` | `queue` | `inline` **não arma** o scheduler de integração. |
| `BACKGROUND_JOBS_ROLE` | `all` — só `all` | Este é um processo só, sem worker separado. Com `api` ele é produtor sem consumidor: o `integration.sync` é enfileirado a cada segundo e ninguém o executa. |
| `BACKGROUND_JOBS_TOPOLOGY` | `lanes` | Mesma topologia da produção (o manifesto exporta). |
| `BACKGROUND_JOBS_WORKER_LANES` | `all` | Em `lanes` o worker só consome as lanes que declara, e o poller vive na lane `outbound`. Sem esta variável o schema recusa; com `critical` só, o schema passa e o poller morre de fome. O manifesto exporta `all`. |
| `SECRETS_MASTER_KEY` | 32 bytes em hex (64 caracteres), **novos** | O `clientSecret` do iFood é selado por envelope com esta chave. Sem ela, salvar a credencial responde 503 — depois de o dono já ter copiado um segredo que o Portal não mostra de novo. |
| `MFA_ENCRYPTION_KEY` | 32 bytes em hex (64 caracteres), **novos** | Criar e testar a conexão, selar a credencial e publicar catálogo passam por step-up, que exige segundo fator **cadastrado**; cadastrar exige esta chave. Sem ela nada em Integrações acontece. |
| `METRICS_TOKEN` | ≥ 32 caracteres, **novo** | Fora de produção, sem token, `/api/metrics`, `/api/health/version`, `/api/health/fleet` e `/api/health/operations/outbox` respondem a **qualquer um** — e o web faz proxy de `/api/*`. |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | **gerados**, distintos, ≥ 32 caracteres | **Nunca os de produção.** Com o mesmo segredo, um token emitido aqui — num banco que quem opera controla — tem assinatura válida lá. O schema só cobra a régua em produção; o preflight cobra aqui. |
| `CORS_ORIGIN`, `FRONTEND_URL` | origem **pura** do web de homologação (`https://host`, sem caminho, query ou barra de rota) | A política de origem é construída depois do preflight e derruba o boot com qualquer entrada que não seja origem pura, sem nomear a variável. |

E estas precisam continuar **fora** (o preflight recusa se presentes ou ligadas):

| Variável | Por quê |
| --- | --- |
| `PUBLIC_PIX_ONLINE`, `PUBLIC_CARD_ONLINE`, `BILLING_LIFECYCLE_ENABLED` | Credencial de produção do Mercado Pago **transaciona** — não há portão de sandbox nesse trilho; a cobrança SaaS fatura assinaturas de verdade. |
| `MERCADOPAGO_CLIENT_SECRET`, `MERCADOPAGO_SAAS_ACCESS_TOKEN`, `PAGSEGURO_TOKEN` | A **presença** basta: o segredo do app deixa o vínculo OAuth por filial vivo; o token SaaS cobra com a conta MaWall. |
| `MAIL_ENABLED`, `SELF_SIGNUP_ENABLED`, `WEBHOOKS_ENABLED`, `NUVEM_FISCAL_ENABLED` | E-mail de verdade, cadastro de estranho, fan-out para URL de terceiro, emissão fiscal. |
| `AUTH_ACTION_LINK_DEV_EXPOSE` | Fora de produção, `true` devolve o link de redefinir senha **no corpo da resposta pública** para qualquer e-mail de usuário ativo — e os e-mails do seed estão no repositório. |
| `IMPERSONATION_ENABLED` | Em produção `SUP_01` a segura; em development o valor cru vale. |
| `AI_PROVIDER` (≠ `deterministic`), `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `AUTOPILOT_ENABLED`, `INITIATIVE_ROLLOUT_ENABLED` | O teto de IA só existe em produção; uma chave copiada gera chamada cobrada. O ensaio não usa IA. |

## Variáveis de infraestrutura (o preflight não exige, o serviço precisa)

| Variável | Valor | Por quê |
| --- | --- | --- |
| `REDIS_URL` | Redis **próprio** (`${{Redis.REDIS_URL}}` do ambiente novo) | O prefixo de fila (`restaurant-os`) é o mesmo em todo ambiente, e o **registro de frota** (`observability/fleet-registry.ts`) vive no mesmo Redis: um `api` de homologação batendo heartbeat no Redis de produção apareceria como membro num SHA diferente e a sonda de mesmo-SHA reprovaria a produção. O publisher do realtime também conecta no boot (papel `all`) e derruba o processo se o Redis não responder em 2 s. |
| `PORT` | `8080` | A Railway injeta `PORT` sozinha e a API e o healthcheck a leem; declará-la é o que faz a referência `${{api-homologacao.PORT}}` do web resolver (referência não lê variável injetada) e deixa o número explícito. |
| `SUPER_ADMIN_EMAILS` | `admin@demo.com\|2026-09-30` (o operador, com prazo) | O tenant do seed **não tem assinatura**, e sem assinatura criar a conexão e o poller respondem 403 `COMMERCIAL_CAPABILITY_DISABLED`. Atribuir uma é rota `/platform`, que exige super-admin (+ step-up). |
| `RAILPACK_NODE_VERSION` | `22.23.1` | Redundante com `engines.node`, que o Railpack lê; a produção define, e definir aqui deixa o pino explícito. |
| `TRUST_PROXY` | opcional | Sem ele o `req.ip` é o do proxy: rate limit e lockout por IP viram um balde só. Não copie o valor da produção sem medir: o caminho até este processo (Caddy do web de homologação) é outro. |
| `IFOOD_FINANCIAL_HOMOLOGATION_HEADER` | `true` **só durante o ensaio do Financeiro** (runbook §4b) | O sandbox só responde o Financial v3 com o header. O preflight de produção o proíbe; este não. |

Como gerar (no terminal, nunca no chat):

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # cada JWT_* e METRICS_TOKEN
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # SECRETS_MASTER_KEY e MFA_ENCRYPTION_KEY (um por vez)
```

## Como criar, na ordem em que o código deixa

1. **Ambiente `homologacao`**, criado como **Empty Environment** — nunca
   "Duplicate", que copia todas as variáveis de produção (inclusive a
   credencial do R2 do backup) e sobe cópias dos treze serviços. E não o chame
   de `staging`: esse nome é o que a promoção GO e o ensaio de release esperam
   como espelho completo da frota. Tudo abaixo é dentro dele. Pelo CLI 5.29,
   Root Directory e Config-as-code também se definem sem painel:
   `railway environment edit --service-config api-homologacao source.rootDirectory /restaurant-os --service-config api-homologacao configFile /restaurant-os/deploy/railway/api-homologacao/railway.json`.
2. **Postgres.** O banco que a Railway cria chama-se `railway` e **não passa** no
   preflight. Monte a `DATABASE_URL` com `/homologacao` no fim:
   `postgresql://${{Postgres.PGUSER}}:${{Postgres.PGPASSWORD}}@${{Postgres.RAILWAY_PRIVATE_DOMAIN}}:${{Postgres.PGPORT}}/homologacao`.
   O `prisma migrate deploy` do `preDeployCommand` cria o banco ausente (o log
   do deploy diz `database homologacao created at …`); se em vez disso aparecer
   `P1003`, crie-o à mão (`CREATE DATABASE homologacao;`) por `railway connect`
   com `psql`, ou por um script Node com o `pg` de `services/api/node_modules`
   contra a `DATABASE_PUBLIC_URL` **deste** Postgres.
3. **Redis.**
4. **Serviço da API** a partir deste repositório (`api-homologacao`), de
   preferência pela opção que adia o primeiro deploy até as variáveis
   existirem. **Atenção, medido em 10/09/2026: config-as-code está
   depreciado.** A API da Railway recusa o campo "Custom Config File" em
   serviço novo (`Config as Code (railway.json / railway.toml) is deprecated`),
   e os serviços antigos param de ler o arquivo em **2026-12-01**. E mais: o
   `railway.json` que existir na raiz do root directory continua sendo lido
   automaticamente e **vence** os campos do painel — com Root Directory
   `/restaurant-os`, a API herdava o `buildCommand` do **web**
   (`/restaurant-os/railway.json`) e o preflight não achava o `dist`.
   Portanto, para a API: **Root Directory `/` (a raiz do repositório)**, onde
   não há `railway.json`, e os campos do manifesto
   (`deploy/railway/api-homologacao/railway.json`) aplicados no painel ou pela
   API (`serviceInstanceUpdate`: builder, buildCommand, watchPatterns,
   preDeployCommand, startCommand, healthcheckPath/Timeout, restartPolicy,
   overlap/drainingSeconds) com cada comando prefixado por
   `cd restaurant-os && `. O `package.json` mínimo na raiz do repositório existe
   só para o Railpack detectar Node ali; sem ele o build morre em
   `corepack: not found`. O web de homologação pode ficar em `/restaurant-os`,
   porque o arquivo da raiz é exatamente o manifesto dele.
5. As variáveis das três tabelas acima. **Não** copie credencial de pagamento,
   nem `JWT_*`, nem `MFA_ENCRYPTION_KEY`, nem `SECRETS_MASTER_KEY`, nem
   `METRICS_TOKEN` da produção.
6. Deploy. O `preDeployCommand` roda o preflight e `db:migrate:deploy`. Se o
   boot for recusado, a saída nomeia a prova que falhou (código + variável,
   nunca o valor). Corrija a variável; não contorne o preflight. O healthcheck
   é `/api/health/ready`, que fora de produção exige worker de pé, lag sadio e
   **nenhum dead-letter nos últimos 15 min** — se um redeploy reprovar logo
   depois de um job envenenado, espere a janela ou drene a DLQ. Depois de uns
   20 min de uptime essa rota pode responder 503 por ~15 s a cada 5 min (o lag
   dos jobs lentos sai da janela de 200 completados): nada reinicia nem alerta,
   e o healthcheck do deploy já passou; é só um `GET` manual que pode pegar um
   503 espúrio.
7. **Web de homologação**, sem o qual ninguém clica em Central de Pedidos, KDS
   ou Integrações. Mesmo repositório, root `/restaurant-os`, Config-as-code
   `/restaurant-os/deploy/railway/web/railway.json`, e:
   `API_PROXY_UPSTREAM=http://${{api-homologacao.RAILWAY_PRIVATE_DOMAIN}}:${{api-homologacao.PORT}}`,
   `RAILPACK_SPA_OUTPUT_DIR=apps/web/dist`, `VITE_API_URL=https://<web>/api`,
   `VITE_REALTIME_URL` e `VITE_SOCKET_URL=https://<web>/realtime`. As `VITE_*`
   são de **build**: trocar no painel sem rebuild não muda nada. Gere o domínio
   do web e escreva-o em `CORS_ORIGIN`/`FRONTEND_URL` da API; a API **não
   precisa de domínio público**. O `apps/web` local **não serve**: o
   `CsrfOriginGuard` recusa toda mutação com cookie vinda de outro site, então
   um front local só funcionaria atrás de um proxy local de `/api` e
   `/socket.io` — e aí a API teria de estar na internet.
8. **Alguém dentro do banco.** Um banco novo não tem ninguém. O seed demo
   (`services/api/prisma/seed.ts`) cria o tenant `demo`, a filial `matriz` e
   usuários com senha conhecida. Ele lê `DATABASE_URL` do shell (o `.env` local
   não a sobrescreve), exige `ALLOW_REMOTE_RESET=RESET_OPERATIONAL_DATA` para
   host remoto e só escreve com `--execute`; a URL é a `DATABASE_PUBLIC_URL`
   deste Postgres **com `/homologacao` no fim** (a que a Railway exporta termina
   em `/railway` e semearia o banco errado). **Troque na hora as senhas e os
   e-mails** dos seis usuários: o lockout é por conta (10 falhas, 15 min) e é
   checado antes da senha, então alguém que saiba `admin@demo.com` tranca o
   operador durante o wizard sem precisar da senha.
9. Logado como admin: cadastrar o **segundo fator** em Configurações ›
   Segurança da conta (todo step-up pede; a prova vale 5 min).
10. Em `/platform` › tenant `demo` › Comercial: **atribuir assinatura**
    (`FOUNDATION_TRIAL`, 1 conexão, ou `LEGACY_FULL`, sem cota; os planos já
    existem no banco novo, vêm por migração). Sem isso, o passo seguinte é 403.
11. Integrações › nova conexão iFood (a tela também lista o adapter de teste
    `fixture-br-pos`, que só existe fora de produção; ignore-o) com a credencial do app de teste
    `Teste (C)` e o `merchantId` da loja de teste (step-up sela o segredo e
    cria em `DRAFT`); **Testar conexão** → `ACTIVE`; autoridade ORDER
    `RESTAURANT_OS_SOR` com `ownsOrderLifecycle`; comissão; `autoAcceptOrders`
    desligado; **só então** publicar o catálogo — trocar credencial ou
    `merchantId` depois de publicar sobe a revisão e apaga
    `catalog_published`. Uma conexão errada deixada em `DRAFT` conta na cota
    de 1: corrija-a ou marque `DISCONNECTED` antes de criar outra.
12. Painel de prontidão (`GET /api/integrations/readiness`, que exige sessão
    com `settings.view`; um `curl` sem cookie responde 401), depois de ≥ 30 s
    de polling: `connection_active`, `polling_recent`, `catalog_published`,
    `orders_awaiting_reprocess`, `products_unmapped`, `cancellation_reasons`,
    `disputes_pending` e `commission_configured` READY.
13. Durante o wizard do Portal (uma tentativa por app a cada 4 h): **nenhum
    merge na `main` que toque `services/api/**`** — o manifesto observa esses
    caminhos e um redeploy no meio da conectividade custa a janela. Ou aponte
    o serviço para uma branch congelada enquanto durar.

## O que este serviço NÃO é

Não é um "meio-termo" entre desenvolvimento e produção: é um ambiente de
**desenvolvimento hospedado**, com as paredes de produção desligadas por
definição. Nada de dado real entra aqui, e nada que sai daqui prova coisa
alguma sobre produção.
