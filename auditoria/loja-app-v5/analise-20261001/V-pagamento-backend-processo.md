# V — Verificação adversarial: pagamento, backend/segurança e processo

Verificador adversarial dos achados blocker/major dos relatórios A (pagamento), B (backend/segurança) e F (origem/processo).
Data: 01/10/2026, cerca de 15:10 UTC. Tudo foi feito em modo somente leitura.

**Contexto da medição**
- Worktree: `C:/Users/Luiz/Documents/GitHub/MaWall-analise-20261001`. **O HEAD andou para 6a7196bd** (#409, senha de 5 caracteres) durante a análise. O diff `93a5a9d9..6a7196bd` tem 9 arquivos de conta/senha e nada de pagamento.
- Produção roda 6a7196bd: `pedir.mawall.com.br/version.json` → `commit 6a7196bd…`, e a API loga `releaseSha="6a7196bd…"`.

**Como verifiquei**
- Reli as linhas citadas.
- Rodei de novo o gate de recuperação de pagamento, sem alteração, pelo PowerShell.
- Rodei de novo os 3 specs de Jest citados.
- Fiz GETs públicos.
- Li variáveis **não secretas** da Railway, filtradas por nome com `grep`.
- Li logs da API e do `synthetic-monitor` (leitura apenas).
- Nenhum POST em produção e nenhuma mutação.

---

## 0. Achado NOVO que os analistas não viram

### V-N1 · BLOCKER · O canário de pedido em produção (synthetic-monitor) está VERMELHO desde 02:17 UTC: há 13 h nada prova que um pedido entra
- **Evidência:**
  - `railway logs --service synthetic-monitor` (deploy 5f64200f, status **CRASHED** em `railway deployment list`) → `2026-10-01T15:03:34Z [ERRO] event="synthetic_monitor_failed" code="SYNTHETIC_HTTP_400" stage="replay" businessCode="PUBLIC_CHECKOUT_CAPTCHA_REQUIRED"`.
  - O mesmo erro aparece nas execuções de 02:34Z, 12:05Z e 14:48Z.
  - Linha do tempo (deploy d62ecdff): `01:30:42Z HEALTHY`, `01:45:10Z HEALTHY`, `02:02:31Z HEALTHY`, depois **`02:17:50Z SYNTHETIC_HTTP_400 stage="submit" PUBLIC_CHECKOUT_CAPTCHA_REQUIRED`** e nunca mais ficou verde.
  - Na API, os `POST /api/public/v1/s/:storeSlug/orders` aparecem em pares com `statusCode=400` a cada ~15 min (14:48:09Z, 15:03:33Z), e nenhum pedido público com sucesso desde 14:36Z (janela de 5000 linhas).
- **Causa:**
  - Com `PUBLIC_CHECKOUT_CAPTCHA_PROVIDER=turnstile` ligado (#403, cerca de 02:00Z), todo pedido passa por `captchaAdmission` (`services/api/src/public-store/public-store.controller.ts:1282-1297`).
  - O robô do monitor (`services/synthetic-monitor/src/core.mjs:152-166`) não tem como resolver Turnstile.
- **Consequência para o critério do dono:**
  - A única prova automática e contínua de que um pedido entra em produção está cega desde a ativação do CAPTCHA.
  - Todos os deploys #404 a #409 saíram sem esse canário.
  - Na Railway, o serviço aparece com o selo CRASHED, ou seja, um vermelho que o dono pode ver antes de qualquer agente (regra permanente "nunca deixá-lo ver um vermelho primeiro").
  - Não verifiquei se o alerta (Discord/vigia) disparou: **UNVERIFIED**.
- **Certo ou errado:** ERRADO. É o caso "config atrás de parede vence sozinha": ligar o CAPTCHA derrubou o canário, e ninguém mediu a segunda chave.
- **Recomendação:**
  1. Dar ao monitor um caminho de admissão próprio e auditável, por exemplo a chave de teste do Turnstile só numa filial-sentinela, ou um segredo de monitor aceito apenas no slug do canário com limite próprio.
  2. Só depois disso considerar o pagamento "provado de novo" em produção.

### V-N2 · Contexto que corrige o F-11 (o 503 do #399)
- O mesmo canário **detectou o 503**: `2026-09-30T20:18:05Z … SYNTHETIC_HTTP_503 stage="replay"` e `20:48:07Z … SYNTHETIC_HTTP_503`. Ele voltou a `HEALTHY` em `22:17:27Z`.
- A casa sabia às 20:18Z. O dono reclamou às 21:51Z. A falha foi de vigilância, não de detecção.

---

## 1. Veredito por achado

| # | Achado | Fica de pé? | Severidade corrigida |
|---|---|---|---|
| 1 | Gates de cartão reprovam em main | SIM | major |
| 2 | `CUSTOMER_SAVED_CARDS_ENABLED=true` | SIM | major |
| 3 | Freeze da API 47≠46 | SIM (duplicata do 12) | major |
| 4 | 3 rotas fora do inventário | SIM (o teste), mas sem exposição | **minor** (era major) |
| 5 | Senha de 5 caracteres sem lista negra | SIM | major |
| 6 | Telefone não verificado / LGPD | SIM (com decisão do dono) | major |
| 7 | "Exigir conta" sem trava cruzada | SIM | major |
| 8 | Senha esquecida sem e-mail = conta presa | SIM | major |
| 9 | Ponte de cookie num único balde de IP | PLAUSÍVEL, premissas confirmadas, efeito UNVERIFIED | major (condicional) |
| 10 | Loja Design com chave de produção | SIM (o fato); risco inflado | **minor** (era major) |
| 11 | 503 do #399 | SIM, com nuance (o canário viu às 20:18Z) | major |
| 12 | Freeze vermelho / sem gate:local depois do #399 | SIM | major |
| 13 | Turnstile no deploy do #402 "derrubou" a API | PARCIAL: o deploy falhou, mas **a produção seguiu atendendo** | **minor** (era major) |
| 14 | Aviso de privacidade não mudou | SIM | major |
| 15 | Chunk antigo dá 404 a cada deploy | SIM (re-medido ao vivo) | major |
| 16 | Documentação contradiz a produção | SIM (1 citação de linha errada) | **minor** (era major) |
| 17 | #409 senha de 5 (duplicata do 5) | SIM | major |
| 18 | Nenhuma prova real de pedido/pagamento | SIM, e mais forte (V-N1) | major |

---

## 2. Detalhe de cada verificação

### 1 · Gates de cartão reprovam em main: FICA DE PÉ (major)
- **Gate re-rodado agora, sem alteração** (PowerShell, `node ./scripts/check-menu-payment-recovery.mjs --report=.tmp/V-menu-payment-recovery.json`): `"status": "FAILED", "error": "MENU_TAP_FAILED:.shop-co__consent[0]: elemento inexistente"`. O resultado é idêntico ao do analista.
- **Linhas conferidas:**
  - `apps/menu/src/screens/CheckoutScreen.tsx:1656-1659`: `if (next === "CARD_ONLINE") { prefetchCardForm(); onCardPageChange?.(true); }`.
  - `:1770`: `hidden={cardPage || (steps && currentStep !== 2)}`.
  - `apps/menu/src/components/CardPaymentForm.tsx:117`: `secureReady` exige os 3 campos `=== true`.
  - `:656`: `disabled={locked || !secureReady() || …}`.
  - `scripts/check-menu-browser-quality.mjs:5470`: o dublê só trata `binChange`, e não há nenhuma ocorrência de `validityChange` no script.
  - `scripts/check-menu-payment-recovery.mjs:92`: `await session.tap('.shop-co__consent')`.
  - Os testes da própria loja afirmam que `.shop-co__consent input` é `null` (`checkout-continuity.behavior.test.ts:74`).
- **Nuances:**
  - Nenhum dos dois gates faz parte de `gate:local` (`scripts/gate-local.mjs` não os chama; só aparecem como `check:menu:browser` no package.json). Então o vermelho não bloqueia o merge por si: está apodrecendo em silêncio.
  - A loja provavelmente está certa e o gate está velho, como o próprio analista diz. Não reproduzi a cópia adaptada.

### 2 · Carteira ligada na plataforma: FICA DE PÉ (major)
- **Railway** (`railway variables --service intelligent-charm --kv | grep`): `CUSTOMER_SAVED_CARDS_ENABLED=true`, `RAILWAY_ENVIRONMENT_NAME=production`.
- **Spec:** `services/api/src/public-store/payment-rail-freeze.spec.ts:74-75` diz "A capacidade da carteira fica OFF ate prova controlada do PSP".
- **Os próprios recibos do Codex dizem OFF:**
  - `…/repair-final-release/release-readiness-and-staging.md:33`: "Ausente nos cinco | … carteira fica desligada por padrão".
  - `design-final-proof-boundary.md`: "Carteira **OFF**".
  - Ou seja, alguém ligou depois, sem registro. Não achei pedido do dono nas mensagens extraídas.
- **Rota:** `GET …/s/design/me/cards` → `401 {"code":"CUSTOMER_SESSION_INVALID"}`.
  - Ressalva: o 401 vem do guard de sessão. Ele prova que a rota está montada, mas **não** prova o valor da flag. Quem prova a flag é a leitura da Railway.
- **Toggle por filial:** `StorefrontPanel.tsx:1378-1386` existe, e o portão `!data.customerLoginEnabled && !data.customerSavedCardsEnabled` é só de interface.
- **UNVERIFIED:** valor de `publicCustomerSavedCardsEnabled` por filial (o payload público da Design não tem campo de carteira).

### 3 e 12 · Freeze da API vermelho: FICA DE PÉ (major), e os dois são o mesmo achado
- **Spec re-rodado** (`jest … payment-rail-freeze route-authority-inventory route-authentication-contract`): `services/api/src/payments/** mudou: 47 arquivo(s) (esperava 46), sha256 do manifesto 95eee35b…`. Resultado `Tests: 3 failed, 37 passed`.
- `gate-local.mjs:1310-1318` roda `jest --config ./test/jest-unit.json`, então hoje `gate:local --required` **reprova** em main.
- **Último recibo completo:** `auditoria/loja-app-v5/ondas/wave5-gate-final-5.json`, com `"candidate":"6ed5a6f8…","result":"PASSED"` (19:39Z de 30/09). Não achei recibo posterior nem no repositório nem em `Codex/…/work`.
- **Tempos (gh):**
  - #402: head fad1d80f commitado 01:20:38Z, mesclado 01:22:08Z.
  - #405: 69fca707 commitado 06:45:49Z, mesclado 06:49:11Z.
  - O "2 e 4 minutos" confere, aproximadamente.
  - Ressalva honesta: o horário do commit não prova quando o gate rodou. Mas o spec vermelho no próprio SHA prova que ele não estava verde.

### 4 · Rotas fora do inventário: o TESTE fica de pé; a "segurança" está inflada → minor
- **Re-medido:**
  - `+ "POST /public/v1/s/:storeSlug/auth/email/add | PUBLIC | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard"`.
  - O mesmo vale para `session/logout` e `session/refresh`.
  - Os dois specs falham.
- **Li as 3 rotas** (`public-customer-password.controller.ts:74-130`):
  - `refresh` e `logout` exigem o cookie do dispositivo (`devices.refresh/logout`), têm throttle de 60/min e 30/min e `RateLimitFailClosed`.
  - `email/add` exige `@RequireCustomerSession()`, a senha atual, 5/h por IP, 3/h por conta e fail-closed.
- Não achei exposição. O defeito é de processo (o inventário existe para forçar a revisão e não foi atualizado) e já está contado no vermelho do `gate:local` (achado 12).
- **Recomendação:** atualizar os dois inventários citando esta revisão.

### 5 e 17 · Senha de 5 caracteres: FICA DE PÉ (major), e os dois são o mesmo achado
- **Código:**
  - `dto/store-customer-password.dto.ts:13-25`: `characterCount >= 5 && characterCount <= 128`.
  - `store-customer-password.service.ts:459-466`: idem.
  - `customer-persistent-contract.spec.ts:44-45` aceita `'12345'` e `'aaaaa'`.
  - Não há lista de senhas comuns: grep por `common|blocklist|pwned|zxcvbn` = 0.
- **Limites:**
  - `admit(…, 'login', 10)` com quota por `tenantId:action:hmac(phone)` de 10/h, mais `ip:` 30/h.
  - **Fato que mitiga e que F marcou como "não re-medido": verifiquei que há CAPTCHA por tentativa.** `admit` chama `this.captcha.verify(dto.captchaToken, ip, 'customer-login')` antes de resolver o telefone (`service:446-454`).
  - O ataque online exige resolver um Turnstile por tentativa, o que é viável com serviços pagos, e fica teto de 240 tentativas/dia por alvo.
- **Decisão do dono:** o pedido foi explícito (#409). A recomendação não é reverter. É barrar as cerca de 100 senhas mais comuns (12345, 123456, a data de nascimento, o próprio telefone) e manter o CAPTCHA obrigatório.

### 6 · Telefone não verificado: FICA DE PÉ (major), com decisão do dono registrada
- **Código:**
  - `service:104-124`: cria `Customer` com `phoneVerified:false` e `marketingOptIn: dto.marketingOptIn === true`.
  - `schema.prisma`: `@@unique([tenantId, phoneE164])` em `StoreCustomerAccount`.
  - `admit` só tem os tetos `ip:` e `phone:`; não há teto por filial ou tenant.
  - `loyalty.service.ts:57-59` ainda diz "pelo que pediu com o proprio numero verificado".
- **Contexto que B não citou:** o dono pediu "faça login com numero por enquanto sem telefone [SMS], cada numero vira um login unico … para fazer marketing ou promoção via whataspp" (Codex, 30/09 22:52Z). Portanto o número sem verificação é decisão do dono.
- **Os riscos continuam reais:**
  - Ocupar o número de um terceiro dá 409 ao dono verdadeiro.
  - O opt-in de marketing é dado por quem digitou, não pelo titular do número.
  - Isso conversa com o achado 14.
- **Ressalva:** o D8 do plano (teto 30/h e 500/dia) foi escrito para o OTP/SMS, contra *SMS pumping*. Para senha sem SMS o motivo é outro (squatting e lixo no CRM), mas um teto por filial ainda faz sentido.

### 7 · "Exigir conta antes de pagar" sem trava cruzada: FICA DE PÉ (major)
- **Código:**
  - `public-store.controller.ts:1331-1343`: com o toggle ligado, qualquer pedido sem `accountId`, `v5` e `customerContextRef` recebe `401 CUSTOMER_SESSION_REQUIRED`. Isso vale para qualquer fulfillment (PICKUP, DELIVERY e TABLE passam pelo mesmo `POST s/:storeSlug/orders`, `:1185`).
  - `:797-798` publica o valor cru da configuração.
  - `storefront-admin.service.ts:1254-1258` grava sem conferir capacidade.
  - `release-capabilities.ts:668-671`: `PUBLIC_CUSTOMER_PASSWORD_LOGIN = env && storefront && captchaActiveFor(values)`, ou seja, vira `false` sozinho se a config do CAPTCHA ficar inválida.
- **Ao vivo** (GET `/s/design`): `requireCustomerAccountBeforePayment:true`, `capabilities.customerPasswordLogin:true`, `table:true`.
- **Nuances:**
  - "Conta exigida antes do pagamento" foi pedido do dono (round 3, `repair-20261001-persistent-review.md:3`).
  - A Design hoje não vende de qualquer forma (assinatura vencida, ver o 10).
  - O defeito é a falta de trava: se o login cair, a filial fica 100% parada, e a interface não avisa.

### 8 · Senha esquecida sem e-mail: FICA DE PÉ (major)
- `service:242-251`: `forgot` só acha a conta com `recoveryEmailVerifiedAt: { not: null }`.
- O cadastro não pede e-mail (`repair-20261001-persistent-review.md:3`, "no signup email").
- O painel tem só `GET`, `GET personal-data`, `DELETE :id` (eliminação) e `POST sessions/revoke` (`store-customer-admin.controller.ts:54-88`). Não há reset assistido.
- A eliminação zera `pointsBalance` e põe um tombstone no telefone (`data-subject.service.ts:1521-1535`).
- O cliente que esquece a senha perde a conta e os pontos, e o número fica preso até a eliminação.

### 9 · Ponte de cookie num único balde de IP: PLAUSÍVEL (major condicional, efeito UNVERIFIED)
- **Premissas que confirmei:**
  - Serviço `storefront` na Railway: `STOREFRONT_API_URL` **ausente** e `VITE_API_URL=https://intelligent-charm-production-277c.up.railway.app`. A ponte sai pela borda pública.
  - Na API: `TRUST_PROXY=127.0.0.1/32`.
  - `grep -rni x-real-ip services/api/src | wc -l` = **0**.
  - O tracker do throttler é `req.ip ?? socket.remoteAddress`.
  - A ponte (`customer-session-proxy.mjs:171-175`) manda `x-real-ip` e `x-forwarded-for` com o IP do cliente, mas a borda da Railway acrescenta ou reescreve com o IP de saída do serviço `storefront`. Com só 127.0.0.1 confiável, `req.ip` tende a ser esse IP de saída.
  - Passam pela ponte login, register, otp/verify, refresh e logout (`ROUTE`, `:32-33`).
- **O que falta para virar fato:** um teste controlado medindo `req.ip` atrás da ponte. Os logs de acesso não trazem IP, então não consegui medir.
- **Volume atual:** 1 `register` e 1 `refresh` desde 14:36Z. O impacto hoje é baixo, mas se for verdade, o teto vira de plataforma (login 20/10 min para todas as lojas juntas).

### 10 · Loja Design com chave de produção: o FATO fica de pé, a severidade está inflada → minor
- **Ao vivo:**
  - `onlinePayment.card.environment:"production"`, `publicKey:"APP_USR-6341c2a3-…"`, `pix:"offered"`, `contactPhone:"15991241933"`, endereço em Sorocaba.
  - `GET /menu` traz 33× "Produto demonstrativo da Design." e 1× "Produto demonstrativo para testar o cardápio.".
- **O que reduz o risco:**
  - `publication-403.md:26-29`: a cotação da Design retornou `409 PUBLIC_STORE_UNAVAILABLE` (StoreAccountGate, assinatura vencida em 30/09). O dono confirmou que Design "é uma conta interna de testes" e mandou "Deixe a reativação pendente por enquanto".
  - Hoje um cliente real não consegue comprar ali.
  - Não re-provei o 409 porque seria POST em produção: **UNVERIFIED agora**.
- O piloto com credencial real é justamente o que o achado 18 pede, então o problema não é existir. O problema é **reativar sem trocar os produtos demonstrativos**.
- **Recomendação:** antes da reativação, ocultar os produtos demonstrativos ou marcar a loja como piloto fechado.

### 11 · 503 do #399: FICA DE PÉ (major), com correção de narrativa
- **Código:**
  - `git log -S"Object.hasOwn(value, 'orderProtocol')"` → 67ed3686 (nasceu) e 0d60a20c (#399).
  - O fix e1490690 acrescenta `&& value.orderProtocol !== undefined` (`public-order-context.ts:56-59`).
  - O pedido de visitante não manda `orderProtocol`: `App.tsx:1954` só o inclui com conta. Então todo pedido e cotação de visitante dava 503.
- **Corpo do #401:** "Pedidos de visitantes e cotações de entrega retornavam HTTP 503".
- **Linha do tempo medida pelo canário:**
  - 503 às 20:18:05Z e 20:48:07Z.
  - HEALTHY às 22:17:27Z.
  - O dono reclamou às 21:51:35Z ("nao to conseguindo fazer pedido de jeito nenhum").
  - A queda durou cerca de 2 h, e o canário a viu desde o começo (V-N2).

### 13 · Turnstile no deploy do #402: PARCIAL → minor
- **Confirmado:**
  - O deployment GitHub 6773872076 (sha 0a7dcd07) passa por `in_progress` (01:22:15Z a 01:33:56Z) e termina em `failure` às `01:37:34Z`.
  - O dono escreveu "railway deu algum erro no deploy" às 01:33:54Z, antes do status final.
  - O recibo `backend-failure-diagnostics-readonly.json` mostra o deployment novo reiniciando.
  - O #403 explica a causa (`.trim()` em timeout numérico).
- **REFUTADO o "derrubou a API/workers" como queda para o cliente:**
  - Todos os serviços têm healthcheck (`deploy/railway/{api,worker,worker-analytics,worker-outbound,kafka-consumer}/railway.json` → `healthcheckPath`), então a Railway mantém o deployment anterior.
  - Prova direta: o canário de pedido deu **`HEALTHY` às 01:30:42Z e 01:45:10Z**, no meio da falha.
- **O que sobra:** processo, com o vermelho visto pelo dono primeiro e uma config ligada junto com o deploy.
- **Não re-verifiquei** a tag do vigia (wrangler).

### 14 · Aviso de privacidade: FICA DE PÉ (major)
- **Aviso e cadastro:**
  - `apps/menu/src/privacy-notice.ts:48`: `PRIVACY_NOTICE_VERSION = '2026-09-02'`; último commit 3feeb1eb (03/09).
  - `strings.ts:292`: "Nome, telefone e endereço são usados só para preparar, cobrar e entregar este pedido. Não são vendidos nem usados para propaganda."
  - `screens/PasswordLogin.tsx:98` manda `privacyNoticePresentedVersion: PRIVACY_NOTICE_VERSION` junto com `marketingOptIn`.
  - `:128` mostra a caixa "Quero receber novidades e promoções desta rede".
  - Resultado: o texto apresentado contradiz a caixa ao lado.
- **Plano:** DoD 25 (`09-plan-v1.md:887`) exige uma versão nova do aviso antes de ligar o login.
- **Ao vivo:** `customerPasswordLogin:true`, `loyalty:true`.

### 15 · Chunk antigo dá 404: FICA DE PÉ (major), re-medido ao vivo
- **Ao vivo:**
  - `GET https://pedir.mawall.com.br/assets/CartScreen-C0tHVBju.js` (7078515e) → **404**.
  - `GET …/CartScreen-C68R1Bbn.js` (93a5a9d9, o "atual" do recibo) → **também 404 agora**, porque o deploy de 6a7196bd o apagou.
  - Cada deploy invalida as abas abertas.
- **Código:** `state/lazy-recovery.ts` só tenta de novo **a mesma URL** com `?mawall_retry=` (`:44-48`). Para um asset apagado, isso dá 404 para sempre.
- **Recibo Codex:** "There is no build-version check or app reload".
- **Dono, 13:28Z:** "um cliente testou a conta teste, na dele ao entrar na sacola da esse erro!".
- **Recomendação:** manter os assets das N versões anteriores no `dist`/servidor, ou recarregar ao detectar `version.json` diferente com a sacola salva.

### 16 · Documentação desatualizada: FICA DE PÉ, severidade → minor
- **`CONTINUAR-LOJA-APP-V5.md`:** a última alteração é fad1d80f, e as linhas 13, 19, 93, 94 e 102 dizem exatamente o que F citou (HEAD 736d2c87, `PUBLIC_CUSTOMER_PASSWORD_LOGIN=false`, CAPTCHA OFF, TABLE OFF, ativação posterior). A produção tem password, Turnstile e TABLE ligados.
- **Citação errada:** o "Desfazer inline" está em `apps/menu/DESIGN-PARITY-REPAIR.md:15`, não na `:19`.
- **Recibos:** `ondas/release-publication/` só tem `0d60a20c`; o resto está em `C:/Users/Luiz/Documents/Codex/2026-09-30/…/repair-final-release/`.
- **Por que minor:** é dano documental. O risco concreto (alguém acreditar que a carteira está OFF) já está contado no achado 2.

### 18 · Nenhuma prova real de pedido/pagamento: FICA DE PÉ (major), e ficou mais forte
- **PR bodies:** #399, #401, #402, #403, #405 e #406 declaram "sem cobrança real" ou equivalente.
- **DoD 28** (`09-plan-v1.md:892`): "a real pickup order end-to-end on the pilot branch reaches the inbox" depois de cada deploy. Não foi cumprido: a Design está bloqueada por assinatura.
- **Novo (V-N1):**
  - Nem o canário automático (pedido simples) passa desde 02:17Z.
  - Do lado positivo, ele provou pedido real ponta a ponta até 02:02Z, ou seja, depois de #401, #402 e #403.
  - De #404 a #409 não existe nenhuma prova de produção de que um pedido entra.
- Logs da API desde 14:36Z: 0 pedido público com sucesso e 0 evento `card_charge_*`/`pix_charge_*`.

---

## 3. O que deu CERTO (confirmado nesta verificação)
- **Rotas novas protegidas:** as 3 rotas fora do inventário estão bem guardadas (sessão/cookie de dispositivo, throttle, fail-closed). Falta só registrá-las.
- **CAPTCHA no login:** há verificação por tentativa, antes de resolver o telefone, e a cota degradada recusa (`CUSTOMER_AUTH_UNAVAILABLE`).
- **Deploy falho do #402 sem queda:** a produção seguiu vendendo (canário HEALTHY 01:30Z e 01:45Z). Os healthchecks dos 5 serviços funcionaram.
- **Origens do pagamento:** a correção do 503 (#401) é cirúrgica e mantém a recusa de protocolo explícito inválido. O serviço de pagamento não tem regressão aparente: em `payments/`, a única falha de spec é o manifesto, e A mediu `src/payments` 955/955.
- **Pré-condição de conta:** fica no `executePrecondition`, então o replay de um recibo COMPLETED (cartão já reservado) continua passando (`public-store.controller.ts:1327-1330`).

## 4. Limites (UNVERIFIED)
- Valor de `publicCustomerSavedCardsEnabled` por filial (banco de produção não lido).
- Se o alerta do canário chegou ao Discord ou ao vigia.
- Efeito real de `req.ip` atrás da ponte de cookie.
- O 409 da Design agora (seria POST).
- A tag do vigia para 0a7dcd07.
