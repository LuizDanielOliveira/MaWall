# Onda R0: revisão funcional de pagamento (02/10/2026)

Revisor de pagamento, só leitura (o único arquivo escrito é este). Árvore: `fix/loja-v5-r0` sobre `6a7196bd` (= `origin/main`), com as mudanças não commitadas da R0 (`git diff` em `C:/Users/Luiz/Documents/GitHub/MaWall`). Node 22.23.3 portátil, Postgres e Redis locais. Nada foi commitado e nada tocou a Railway.

## Veredito: **APROVADO para pagamento**

Nada no diff muda o comportamento funcional do Pix ou do cartão:
- Pix online, cartão novo, cartão salvo e os pagamentos na entrega (cartão, dinheiro e Pix) continuam iguais.
- Também continuam iguais a idempotência, a ordem em duas fases (banco primeiro, cobrança depois) e a recuperação do pedido incerto.

O que a R0 acrescenta ao caminho do dinheiro são duas recusas novas. As duas acontecem **antes** de qualquer escrita, reserva ou cobrança:
- a guarda local do cupom escolhido, na loja;
- o `422 QUOTE_STALE`, na API.

Medi as duas, inclusive com Pix e cartão online.

| Severidade | No diff da R0 | Fora do diff (pré-existente) |
|---|---|---|
| blocker | 0 | 0 |
| major | 0 | 1 (F1) |
| minor | 3 (F2, F3, F4) | 1 (F5) |

---

## 1. O que eu medi (comando → cauda)

Todos rodados por mim, com `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"`. Os gates de navegador foram rodados pelo PowerShell. Recibos brutos em `scratchpad/r0-payrev/`.

| # | Comando | Resultado |
|---|---|---|
| M1 | `services/api`: `npx jest --config ./test/jest-unit.json --runInBand src/payments src/public-store src/coupons src/antifraud src/security` | `Test Suites: 133 passed, 133 total` / `Tests: 2305 passed, 2305 total` |
| M2 | idem, focado: `src/public-store/payment-rail-freeze src/public-store/confirmed-coupon src/public-store/public-order-cupom src/public-store/public-order-idempotent-retry src/public-store/public-order-wallet src/payments` | `Test Suites: 55 passed` / `Tests: 1045 passed` |
| M3 | idem: `src/grafo-de-injecao src/domain-events/http-idempotency-route-inventory src/config/production-deploy-preflight`. A injeção monta com `SyntheticMonitorAdmission`; uma falha de DI derrubaria Pix e cartão junto | `Test Suites: 3 passed` / `Tests: 110 passed` |
| M4 | Postgres real, banco descartável: `node ./test/run-db-suite.mjs ./test/jest-integration.json src/payments src/public-store/{cupom-fecha-no-aceite,payment-account-mismatch,liberacao-nao-se-perde,stranded-paid-release,public-voucher-financial-flow,customer/store-customer-wallet,public-store.integration,public-order-claim}` | `Test Suites: 16 passed, 16 total` / `Tests: 175 passed, 175 total` / `Dropped disposable database …` |
| M5 | `apps/menu`: `node --test payment-rail-freeze.test.mjs` | `# pass 6` / `# fail 0` |
| M6 | `apps/menu`: suíte inteira `node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs` | `# pass 1388` / `# fail 1`. O único vermelho é `JS TOTAL Brotli 250457 > 246525`, o teto D7, que não é de pagamento |
| M7 | **Sonda minha, fora do repo:** `scratchpad/r0-payrev/probe/confirmed-coupon-online-payment.probe.spec.ts`. Usa o cotador, o cupom e o `PublicOrderService` reais, com **PIX_ONLINE e CARD_ONLINE ligados** e dublê das duas fases de reserva | `Tests: 7 passed, 7 total` (casos no §2.7) |
| M8 | PowerShell: `node scripts/check-menu-payment-recovery.mjs --report=…\recovery-rerun.json` | `PASS`. `pix-online` sem reload: orders 1, charges 1, sameKey. `pix-online` com reload: idem. `card-online` com reload: orders 1, charges 1, `tokenRequests 1`, nova tentativa sem token de cartão. `htmlSha256 09776ca2…` (o mesmo do recibo do integrador) |
| M9 | PowerShell: `node scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --journey=pix-online --journey=card-online --report=…` | `pix-online` e `card-online`, celular e desktop: `hardFailures []`. Cartão com `tokenRequests 1` e `chargedCard.token` presente. Saída 1 **só** por `PUB-03 … INP 264ms excede 200ms` (X16, pré-existente) |
| M10 | Manifesto de `services/api/src/payments/**` recalculado por `git show` em cada commit (script `scratchpad/r0-payrev/manifest.mjs`, a mesma regra do spec) | ver §2.8 |
| M11 | Diff do bloco congelado `submit` (`App.tsx`), HEAD × árvore, extraído pelos marcadores | 279 → 307 linhas, **+28 / −0** |

O build da loja usado em M8 e M9 é fresco: nenhum arquivo de `apps/menu/src` é mais novo que `dist/index.html` (01:25:11).

---

## 2. Prova por ponto

### 2.1 Pix online: inalterado
- Não mudaram:
  - os blocos congelados da API (`create:payment-intent`, `create:payment-retention`, `create:payment-columns`, `create:payment-reserve`, `reservarPrePagamento`, `emitirPixSeNecessario`);
  - `payments/**` na árvore;
  - os arquivos congelados da loja.
- Os dois specs de congelamento estão verdes (M2, M5).
- M7 mostra que a reserva com cupom confirmado sai pelo total com desconto:
  - `reserveTicketPixCharge` foi chamada 1×, com `amountCents: 7000` (10.000 − 30%);
  - o ticket nasce com `couponId` e `discountCents 3000`.
- Gates: M8 (2 casos de Pix) e M9.

### 2.2 Cartão online, novo e salvo: inalterado na R0
- **Cartão novo.** Não mudaram:
  - `cobrarCartaoSeNecessario`, `dto:card` e `dto:card-field`;
  - `card-tokenization.ts`, `card-form.ts` e o CSP (`vite:csp`, `vite:connect-sources`).

  M7 mostra a reserva de cartão 1×, com `amountCents 7000, installments 1`. M8 mostra o cartão com `tokenRequests 1`, 1 pedido e 1 cobrança. M9 mostra o cartão pago, com token emitido.

  A tokenização acontece no `handleSubmit` **depois** das guardas novas do cupom (`CheckoutScreen.tsx:913-922`). Um cupom recusado ou ainda "conferindo" não gasta token do provedor.
- **Cartão salvo.** A R0 não toca em:
  - `store-customer-wallet.service.ts`;
  - `preflightSavedCard` e `authorizeSavedCard`;
  - as guardas `savedCardId` do controller.

  O caminho é o mesmo de `6a7196bd`. Ver F2 e F3 sobre o que o #405 já tinha mudado ali.

### 2.3 Cartão, dinheiro e Pix na entrega: inalterados
- `payment-intent.ts` e `store:onDeliveryPayment` estão congelados e verdes.
- O caminho de cupom com pagamento na entrega está provado em `public-order-cupom.spec.ts` (`CARD_ON_DELIVERY`) e no percurso do cupom do integrador (dinheiro).
- O canário continua `CASH_ON_DELIVERY` (`services/synthetic-monitor/src/core.mjs:139`). A admissão D6 recusa por construção pagamento online e pedido agendado (`synthetic-monitor-admission.ts`, `if (input.onlinePayment || input.scheduled) return false`).

  No controller, para pagamento online o veredito continua sendo o do `captcha.verify`, com o mesmo `strict` de antes. `scheduledOrderRequiresStrictCaptcha` é pura e só foi avaliada antes.

### 2.4 Idempotência: inalterada para todo corpo que já existia
- **Na API.** `confirmedCouponCode` fica na identidade do pedido (`canonicalIdempotencyRequest`), de propósito. `canonicalizeCommand` descarta `undefined` (`canonical-command-fingerprint.ts:187-189`).

  M7 prova:
  - campo ausente e campo `undefined` têm a **mesma** impressão digital: um corpo de bundle anterior e um pedido sem cupom continuam com a identidade de sempre;
  - o cartão continua fora da identidade: a primeira tentativa com token e a nova tentativa sem token têm o mesmo hash.
- **Na loja.** O snapshot congelado (`public-order-transaction.ts`, hash inalterado) é conferido só por `payloadHash` e `clientRequestId` (`verifyOrderTransaction`), sem lista de chaves. O campo novo não invalida o diário na recuperação.

  O token antigo também carregava `couponCode` (`git show HEAD:…/delivery-quote.service.ts:417,538`). Um token emitido antes do deploy não vira `QUOTE_STALE` falso.

### 2.5 Duas fases (banco, depois cobrança): inalteradas
Ordem em `public-order.service.ts`, árvore atual:

| Linha | Etapa |
|---|---|
| 983 | `assertTokenCarriesConfirmedCoupon` |
| 1225 | `resolveForOrder` |
| 1279 | início do bloco congelado da intenção |
| 1486 | `admitirEEscrever` (1ª escrita) |
| 1706 | início da reserva (fase 1) |

A fase 2 (provedor) continua no controller, depois do commit, nos blocos congelados. Nenhuma linha nova entra entre 1486 e o fim da reserva.

### 2.6 Recuperação do pedido incerto: inalterada
- **Na loja.** O replay do diário guardado vem **antes** da guarda nova (`App.tsx`):

  | Linha | Etapa |
  |---|---|
  | 1858 | `readOrderTransaction` → `sendFrozen(stored)` → `return` |
  | 1972 | guarda do cupom |
  | 2108 | `writeOrderTransaction` |
  | 2116 | `sendFrozen` |

  O botão "Recuperar pedido" chama `onRecover` → `recoverOrder` (`CheckoutScreen.tsx:2279`). Esse caminho é congelado e não passa pelo `handleSubmit` nem pelas guardas novas.

  O cupom escolhido restaurado do `sessionStorage` no boot não toca o diário. Ele é limpo por `completePlacement` (`App.tsx:1567`, dentro do bloco congelado).
- **Na API.** A recusa nova depende só do corpo e do token assinado, então é determinística. Uma retentativa do mesmo corpo com o mesmo token dá o mesmo desfecho da primeira vez. Não há modo de falha novo na retomada.
- Gate: M8, os 3 casos com 1 pedido e 1 cobrança.

### 2.7 O 422 do cupom: sempre antes da reserva
- **`QUOTE_STALE` (novo).** Fica na linha 983, antes da 1ª escrita (1486) e da reserva (1706). M7, nos casos 1 e 4, cobre `PIX_ONLINE` e `CARD_ONLINE` com token **sem** o cupom confirmado:
  - `422`, `couponReason: 'QUOTE_STALE'`;
  - `criados = 0`;
  - `reserveTicketPixCharge` e `reserveTicketCardCharge` **nunca chamadas**.
- **Recusa de `resolveForOrder` (de antes).** Linha 1225, também antes de tudo. O diff só acrescenta o motivo ao corpo, quando há conta e o cupom é público. Sem motivo, o corpo do 422 é byte-idêntico ao de antes.
- **Na loja.** A guarda local (`App.tsx:1972`) lança antes do diário e da rede.

  No `CheckoutScreen`, "Remover cupom e fazer o pedido":
  - no **cartão** só tira o cupom e devolve para conferência (`removeFailedCoupon(!isCardOnline)`), porque parcela e total mudam;
  - no Pix e na entrega, o reenvio exige que o total não passe do valor escrito no botão.
- **A única recusa de cupom que pode ocorrer depois de uma cobrança** não é da R0: é o teto global no aceite (F5, pré-existente).

### 2.8 Re-pino `payment-profile-recovery.ts` (46 → 47): o motivo é verdadeiro
Manifesto recalculado (M10):

```
350cb905 45 fd8a730f…   b829f80f 45 fd8a730f…
fad1d80f 46 c91900ce…   69fca707^ 46 c91900ce…   ← pino anterior
69fca707 47 95eee35b…   6a7196bd 47 95eee35b…    ← pino novo (= HEAD = árvore)
```

O que conferi das afirmações do comentário:
- `git diff fad1d80f 6a7196bd -- services/api/src/payments` (fora specs) toca **exatamente dois arquivos**: ✔
- `payment-profile-recovery.ts`:
  - novo, 29 linhas, função pura (sha256 de perfil + merchant + ambiente): ✔
  - só `store-customer-wallet.service.ts` e `secret-rewrap.service.ts` a importam (grep fora specs): ✔
- `mercadopago-wallet.client.ts`:
  - `createCustomer` delega a recuperação a `recoverCustomer`, que ficou **mais** estrito (dois clientes nossos ou `paging.total > results.length` → recusa). Antes ele adotava o primeiro: ✔
  - ganhou `assertProfile`, usado só em `list` e `remove`: ✔
- `payment-charges.service.ts`, `mercadopago-card.client.ts` e `mercadopago.client.ts` não aparecem no diff: ✔
- "A cobrança com cartão salvo (`authorizePayment` → `assertCustomer`/`cards`/`assertToken`) não chama nenhuma das funções alteradas": ✔ para `payments/**`. Está **incompleto** sobre o #405 (F2).
- A citação do dono ("te dou autorizacao para fazer tudo isso") eu não tenho como verificar daqui; é afirmação do orquestrador.

### 2.9 Dublê do cartão no gate: a prova continua de pé, e ficou mais forte
O que mudou no dublê e nos percursos:
- o dublê do SDK passou a registrar e emitir `validityChange` (`{ field, errorMessages }`, vazio quando o campo tem o comprimento mínimo);
- os percursos tocam `.shop-cardpay__confirm`.

Sem isso, no `6a7196bd` o percurso morria antes do token (X4).

O que as asserções provam agora:
- **Gate de navegador** (`card-online`):
  - continua valendo a asserção antiga `paymentMethodQueries > 0 && tokenRequests > 0` em `recordCspEvidence`;
  - ganhou outra explícita: `tokenRequests >= 1 && chargedCard.token`.
- **Gate de recuperação:**
  - continuam valendo `ordersCreated === 1`, `chargesCreated === 1`, `sameKey`, `sameSnapshot`, `retryHadCardToken === false` e `firstHadCardToken === true`;
  - ganhou `tokenRequests >= 1` (`RECOVERY_CARD_TOKEN_NOT_ISSUED`).
- A caixa de aceite virou opcional (`if visible`). Se ela existir e não for marcada, `submitBlock` segura o envio e o caso estoura no tempo. Não há aprovação falsa.

Nenhuma asserção de dinheiro foi removida. Busquei `^-.*(expect|assert)` nos diffs de teste: os únicos removidos são de rótulo do admin, foto de preflight e formatação do monitor.

---

## 3. Achados

### F1. **major, pré-existente, fora do diff, inferido (não medido por mim em produção).** O teto de tentativas de pagamento online é por `req.ip`, e em produção `req.ip` é o proxy da Railway
- **Evidência.** `checkout-attempt-guard.service.ts:76-77,252-258`:
  - `ATTEMPT_LIMIT = 4`, `ATTEMPT_WINDOW_MS = 900_000`;
  - chave `pcka:<tenant>:<branch>:sha256(<keyring>:<branch>:<sourceIp>)`;
  - aplicado a todo `PIX_ONLINE`/`CARD_ONLINE` (`public-store.controller.ts`, `assertWithinAttempts(store, ip)`).

  A R0 afirma, com `sourceIpHash` de produção (X11), que um PC de casa e um iPhone de outra rede saíram com o **mesmo** hash. Ou seja, `@Ip()` do `POST /orders` é a borda da Railway (`TRUST_PROXY=127.0.0.1/32`).
- **Consequência.** Clientes diferentes dividem baldes de 4 tentativas a cada 15 min por filial e por endereço de borda. Na hora de movimento, um cliente legítimo pode levar `429 PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED` ao pagar com Pix ou cartão, sem ter tentado nada. A R0 **não** piora isso: a ponte assinada só cobre rotas de `auth/` (`customer-session-proxy.mjs:33-34`), e o caminho do cabecalho também.
- **Correção:**
  1. Só leitura, pelo orquestrador ou pelo dono: contar nos logs da `api` os `429`/`PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED` em `POST /api/public/v1/s/*/orders`.
  2. Aplicar o item 4 do §9 do `r0-gate.md` (`TRUST_PROXY` com o CIDR medido da borda) como **mudança de pagamento**, com a mesma disciplina do trilho:
     - ela muda o balde de tentativas, o `@Throttle` e o `remoteip` do captcha de todo pedido online;
     - depois de aplicar: `http.request.completed` em `/api/public` com `clientIpKind=public`, e um pedido real de Pix e um de cartão.
  3. Escrever isso no §9 do `r0-gate.md`, que hoje trata `TRUST_PROXY` só como assunto de cupom e iFood.

### F2. **minor.** O comentário do re-pino está certo sobre `payments/**`, mas cala a mudança do #405 no caminho da cobrança com cartão salvo (afeta o teste D1)
- **Evidência.** O #405 (`git diff 69fca707^ 69fca707 -- …/store-customer-wallet.service.ts`) trocou `enabled()`:
  - antes: só env;
  - agora: env **e** `BranchSettings.publicCustomerSavedCardsEnabled`, coluna nova com `DEFAULT false` (`prisma/migrations/20261001005000_customer_persistent_identity/migration.sql:3`).

  `context()` → `authorizePayment` → `preflightSavedCard` (`public-store.controller.ts:1354`) passa por ela. A cobrança com cartão salvo **mudou** no #405, fora do manifesto. A frase do pino ("não chama nenhuma das funções alteradas") é verdadeira, mas deixa entender que nada mudou ali.

  Do lado bom: a recusa acontece no preflight, **antes** de qualquer escrita.
- **Consequência para D1.** O teste real do dono com cartão salvo só funciona com o interruptor "Permitir cartões salvos nesta filial" ligado no painel. Sem ele, a lista volta `DISABLED`, e o pedido com `savedCardId` é recusado com `invalidSavedCard`/`walletUnavailable` antes de gravar.
- **Correção:**
  - acrescentar ao comentário do pino (`payment-rail-freeze.spec.ts`, bloco "REPINADO EM 02/10/2026") uma frase sobre a coluna nova, que liga a carteira por filial (padrão desligado) e cuja recusa vem antes de qualquer escrita;
  - pôr o mesmo aviso no roteiro do teste D1.

### F3. **minor, pré-existente.** O congelamento não cobre a autorização do cartão salvo
- **Evidência.** `payment-rail-freeze.spec.ts` não lista:
  - `store-customer-wallet.service.ts` (`enabled`/`context`/`authorizePayment`);
  - `preflightSavedCard`/`authorizeSavedCard` (`public-order.service.ts:2816-2875`, fora do bloco `cobrarCartaoSeNecessario`, que termina em 2814).

  Foi por esse vão que o #405 mudou a cobrança com cartão salvo sem disparar nenhum hash. Com D1 ligada e sem GitHub Actions, o congelamento é a única barreira.
- **Correção.** Marcar `// [freeze:savedCardAuthorization:start|end]` em volta de `authorizeSavedCard` + `preflightSavedCard` e de `enabled`/`context`/`authorizePayment` da carteira. Pinar no estado atual, já revisado acima, e registrar o motivo ao lado do pino.

### F4. **minor.** Nenhum gate de navegador combina cupom confirmado com Pix ou cartão online
- **Evidência:**
  - o percurso do cupom (`scripts/check-menu-coupon-journey.mjs`) é o único com `couponConfirmation: true` (linha 124), e paga na entrega ("Levo o valor exato");
  - `pix-online`/`card-online` usam o `STORE_FIXTURE` sem `couponConfirmation` e sem cupom;
  - no lado da API, `public-order-cupom.spec.ts` prova o `QUOTE_STALE` só com `CARD_ON_DELIVERY` e `PUBLIC_PIX_ONLINE: 'false'`.

  A combinação exata do cliente novo que paga Pix com o boas-vindas só está provada pela minha sonda (M7), que **não** está no repo.
- **Correção (barata).** Levar os casos de M7 para `public-order-cupom.spec.ts`:
  - `PIX_ONLINE` e `CARD_ONLINE` com `QUOTE_STALE` → zero reserva;
  - com cupom confirmado → 1 reserva pelo total com desconto.

  E acrescentar ao percurso do cupom uma variante `welcome-delivery-register-new` paga com Pix online, conferindo:
  - o corpo do `POST /orders` com `confirmedCouponCode`;
  - a cobrança dublada pelo total com desconto;
  - 1 pedido e 1 cobrança.

### F5. **minor, pré-existente, fora do diff.** A única recusa de cupom depois do dinheiro é o teto global no aceite
- **Evidência.** `CouponsService.redeemOnAccept` (`coupons.service.ts:857-888`, não tocado pela R0) faz o CAS `redeemedCount < maxRedemptions` **no aceite**.

  O envio (`resolveForOrder`) confere o teto contra `redeemedCount`, que só conta aceitos. Com N pedidos em fila quando falta 1 uso, todos passam no envio, e os excedentes recebem `CouponExhaustedException` (409) no aceite. Num ticket Pix ou cartão **já pago**, isso deixa um pedido pago que o aceite (automático ou humano) recusa até alguém cancelar ou estornar.

  A R0 aumenta, de propósito, os pedidos pagos com cupom.
- **Correção (frente própria).** Para intenção pré-paga, honrar no aceite o desconto congelado no ticket mesmo com o teto estourado, registrando o excedente em vez de reverter. Alternativa: reservar o uso no envio. Prova: spec com dois tickets pagos disputando o último uso.

---

## 4. Limites desta revisão e riscos residuais
- **Provador real ausente.** Nenhum dos meus gates fala com o Mercado Pago real. O cartão real e o cartão salvo real continuam dependendo do teste do dono (D1). O `validityChange` do dublê segue o contrato documentado do SDK (`{ field, errorMessages }`), mas não substitui o SDK.
- **Janela de deploy.** A loja só manda `confirmedCouponCode` quando a loja **recém-lida no envio** anuncia `couponConfirmation`. Se um `POST` cair numa réplica antiga da API nos segundos da troca, ou depois de um rollback da API, o pedido com cupom recebe 400 (`forbidNonWhitelisted`) **antes** de qualquer escrita. Nada é cobrado, e o cliente reenvia. Risco desprezível, registrado por completude.
- **Fora de escopo.** Não rodei o gate inteiro nem a integração completa (145 suítes). Rodei as 16 suítes de integração de pagamento e cupom (M4); o resto é do recibo `r0-gate-local-run2.txt` do integrador.
- **Regra do IP no 1º pedido.** Com o `TRUST_PROXY` atual, a perna de IP do "só no 1º pedido" fica **desligada** para todo visitante: `clientIpKindOf` da borda ≠ `public`, então `firstOrderIpHash = null`. Isso é decisão de antifraude de cupom, não de trilho; não muda Pix nem cartão, só quem recebe desconto.

## Recibos desta revisão (scratchpad, fora do repo)

Pasta: `C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/r0-payrev/`

| Arquivo | Conteúdo |
|---|---|
| `jest-payments.txt` | cauda de M1 |
| `menu-tests.txt` | M6 |
| `probe/confirmed-coupon-online-payment.probe.spec.ts` | sonda M7 |
| `probe/jest-probe.json` | config da sonda M7 |
| `integration-payments.txt` | M4 |
| `recovery-rerun.json` e `recovery-rerun.txt` | M8 |
| `browser-online-rerun.json` e `browser-online-rerun.txt` | M9 |
| `manifest.mjs` | M10 |
| `submit.head.txt` e `submit.now.txt` | M11 |
