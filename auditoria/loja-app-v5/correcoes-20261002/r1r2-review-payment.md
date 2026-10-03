# Ondas R1 + R2: revisão funcional de pagamento (02/10/2026)

Revisor de pagamento, só leitura (o único arquivo escrito é este). Árvore: `fix/loja-v5-r1r2` sobre `1e567491` (= `origin/main`), com as mudanças não commitadas da R1 e da R2 (`git diff` em `C:/Users/Luiz/Documents/GitHub/MaWall`). Node 22.23.3 portátil, Postgres e Redis locais (Docker). Os gates de navegador rodaram pelo PowerShell. Nada foi commitado, nada tocou a Railway, e nenhum `dist` foi reconstruído por mim.

## Veredito: **APROVADO para pagamento**, com 1 major de painel e 6 minors

Pix online, cartão online (novo e salvo), as formas da porta, a idempotência, a ordem em duas fases e a recuperação do pedido incerto se comportam **exatamente como antes**. A exceção são as mudanças pretendidas, e cada uma foi lida no diff e medida:

| Mudança pretendida | Estado na árvore | Veredito |
|---|---|---|
| **F5**: aceite de ticket PAGO acima do teto do cupom | Implementada (`coupons.service.ts`, `redeemOnAccept`) | ✔ Correta, provada em Postgres real, inclusive na corrida |
| **m5**: `security.js` do MP só no fechamento | Implementada (`serve.mjs` repinado, `state/device-session.ts`, `CheckoutScreen.tsx:773-774`) | ✔ Correta. O cartão segue chegando com `deviceId`. Ver os minors m-C e m-F |
| **m3**: saída do `validityChange` | Implementada (`CardPaymentForm.tsx:117-131`) | ✔ Sem efeito no dinheiro. Ver o minor m-B |
| **m2**: classificação da falha da carteira | **NÃO implementada**: `services/api/src/payments/**` sem diff, e a carteira igual à `1e567491` | Igual a antes, de propósito, com motivo escrito em `docs/runbooks/loja-conta-do-cliente.md` §7.2. Concordo com o adiamento (minor m-E) |

| Severidade | No diff R1+R2 | Pré-existente, exposto pela aba nova |
|---|---|---|
| blocker | 0 | 0 |
| major | 0 | 1 (M-A: painel diz "Ativo na loja" com a loja recusando todo pedido) |
| minor | 6 (m-A a m-F) | — |

Nenhum achado muda valor cobrado, cobra duas vezes ou perde cobrança.

---

## 1. O que eu medi (comando → cauda)

Bash com `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"`, `DATABASE_URL`, `TEST_DATABASE_URL` e `REDIS_URL` locais. Os gates de navegador rodaram no PowerShell com `$env:Path = 'C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64;' + $env:Path`. Os recibos brutos estão em `scratchpad/r1r2-payrev/` (sessão 3af1ba94).

| # | Comando | Cauda |
|---|---|---|
| M1 | `services/api`: `npx jest --config ./test/jest-unit.json --runInBand src/payments src/public-store src/coupons src/antifraud src/security src/grafo-de-injecao src/domain-events/http-idempotency-route-inventory` (inclui `payment-rail-freeze.spec.ts`, `public-order-wallet`, `public-order-idempotent-retry`, `public-order-cupom-pagamento-online`, `confirmed-coupon`, `store-account-requirement`, `mercadopago-wallet.client`) | `Test Suites: 142 passed, 142 total` / `Tests: 2441 passed, 2441 total` / `exit=0` |
| M4 | Postgres real, banco descartável: `pnpm test:integration src/payments src/public-store/cupom-fecha-no-aceite src/public-store/payment-account-mismatch src/public-store/liberacao-nao-se-perde src/public-store/stranded-paid-release src/public-store/public-voucher-financial-flow src/public-store/customer/store-customer-wallet src/public-store/customer/store-customer.integration src/public-store/public-store.integration src/public-store/public-order-claim` | `Test Suites: 17 passed, 17 total` / `Tests: 230 passed, 230 total` / `Dropped disposable database mawall_test_20261002182451490_…` / `exit=0` |
| M5 | `apps/menu`: `node --test payment-rail-freeze.test.mjs ./src/card-payment-form.behavior.test.ts ./src/device-session.behavior.test.ts ./src/state/lazy-recovery.test.ts ./src/state/coupon.test.ts` | `# tests 39` / `# pass 39` / `# fail 0`. Os 6 do congelamento são os testes 1-6 (blocos, dez arquivos, origem dos imports, marcadores, `\r` solto, fim de linha) |
| M6 | `apps/menu`: a suíte inteira (`node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs`) | `# tests 1438` / `# pass 1437` / `# fail 1`. O único vermelho é `JS TOTAL Brotli 253218 > 252425`, o teto D7, que não é de pagamento |
| M7 | Pino do `serve.mjs`, recalculado: `git show HEAD:…/serve.mjs \| tr -d '\r' \| sha256sum` e o mesmo na árvore | HEAD `0bc6cb58…` (= pino antigo); árvore `c90f9f16…` (= pino novo); 1242 linhas (= comentário do pino) |
| M8 | PowerShell: `node scripts/check-menu-payment-recovery.mjs --report=…\M8-recovery.json` | `"status": "PASS"`. `pix-online` sem reload, `pix-online` com reload e `card-online` com reload: `ordersCreated 1`, `chargesCreated 1`, `sameKey true`. O cartão também mostra `tokenRequests 1`, `retryWithoutCardToken true` e `cardTokenAbsentFromProductStorage true` |
| M9 | PowerShell: `node scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --journey=pix-online --journey=card-online --report=…\M9-online.json` | Os 4 percursos (Pix e cartão, celular e desktop) com `hardFailures []` e `orders 1`. Cartão com `tokenRequests 1`, `chargedCard.token` presente e `deviceId` = o perfil dublado (`armor.a1b2…`). `servedByDouble` contém `GET https://www.mercadopago.com/v2/security.js`. **Exit 1 só por X16**: `PUB-03: mobile-360-light: INP 264ms … excede 200ms` e `mobile-390-light: INP 248ms`, os únicos itens de `failures` (pré-existente). `artifactFreshness.stale = false` |
| M10 | PowerShell: `node scripts/check-menu-coupon-journey.mjs --report=…\M10-coupon-journey.json` | `menu-coupon-journey: PASS (8 caso(s))` / `exit=0` |

O `dist` da loja é fresco: `dist/index.html` é de 13:28:50, e o fonte mais novo de `apps/menu/src` é de 13:08:19. O próprio gate M9 confirma (`"stale":false`).

---

## 2. Prova por ponto

### 2.1 Congelamentos: só o `serve.mjs` mudou, e o motivo está escrito
- **API**:
  - `services/api/src/payments/**` sem nenhuma linha de diff;
  - `payment-rail-freeze.spec.ts` intacto e verde (M1);
  - nenhum bloco `[freeze:…]` mudou.
- **Loja**:
  - `payment-rail-freeze.test.mjs` 6/6 (M5);
  - o único re-pino é o arquivo inteiro `serve.mjs` (`0bc6cb58… → c90f9f16…`), com o motivo escrito no cabeçalho ("PERFIL DE DISPOSITIVO SO NO FECHAMENTO") e ao lado do pino;
  - conferi o motivo contra o diff (M7 e leitura): o diff mexe só em `withDeviceProfile`. A política sai com a **mesma string** de antes (`script-src 'nonce-${nonce}' 'self' https://sdk.mercadopago.com https://www.mercadopago.com`), com o mesmo nonce por resposta (`randomBytes(16)` em base64, `serve.mjs:843`) e a mesma guarda de `</head>`. O que saiu foi só a tag do `<head>`;
  - `card-tokenization.ts`, `card-form.ts`, `online-payment.ts`, `public-order-transaction.ts`, `3ds.*` e os blocos de `App.tsx`, `api.ts`, `vite.config.ts` e dos schemas mantêm o hash.
- **`vite.config.ts`**: muda fora dos blocos. O Money Core entra pela fonte ESM no build, e o `src/` não tem diff, então é o mesmo código do `dist`. O Terser roda com 3 passadas, sem `unsafe`. Os percursos de Pix e cartão (M9) e a recuperação (M8) rodaram sobre esse build.

### 2.2 Pix online: inalterado
- A intenção, a retenção, as colunas, a reserva, `reservarPrePagamento` e `emitirPixSeNecessario` estão congelados e verdes.
- A retenção do pré-pago continua invariante (`retidoAtePagar = pagaAntes`, bloco `create:payment-retention`).
- Provas: M8 (2 casos de Pix: 1 pedido, 1 cobrança e a mesma chave), M9 (Pix no celular e no desktop) e M4 (`pix-charge-lifecycle`, `pix-online-webhook`, `liberacao-nao-se-perde`, `stranded-paid-release`).

### 2.3 Cartão online: novo inalterado, salvo inalterado
- **Cartão novo**: tokenização, `dto:card`, `cobrarCartaoSeNecessario` e CSP sem mudança. O que mudou é *quando* o `security.js` carrega (§2.8) e quando o "Confirmar" acende (§2.9). M9 prova que a cobrança dublada sai com `token` + `deviceId` e 1 pedido, e M8 que o reload no meio dá 1 pedido e 1 cobrança, com a nova tentativa sem token.
- **Cartão salvo** (D1, ligado): não mudaram:
  - `store-customer-wallet.service.ts`;
  - `preflightSavedCard`;
  - os pinos `savedCard:authorization`, `wallet:gate` e `wallet:authorizePayment`;
  - `SavedCardPaymentForm` e `AccountCardPaymentForm`.

  Verdes em M1 (`public-order-wallet`, `mercadopago-wallet.client`) e M4 (`store-customer-wallet`).

### 2.4 Formas da porta (dinheiro, cartão, Pix e vale): inalteradas
- `payment-intent.ts` e `store:onDeliveryPayment` estão congelados e verdes.
- O que mudou perto da porta é **quem** pode pedir, não **como** paga:
  - **X8/c6** (`public-store.controller.ts:1407-1440`): a exigência de conta só vale com login na filial e na plataforma. Sem login, o pedido entra como visitante e acende o alerta. A mudança fica na precondição, antes de qualquer escrita, e só **relaxa** (antes era 401). A loja espelha em `public-response-schemas.ts`, de forma **mais estrita** (exige Turnstile). Uma divergência com reCAPTCHA vira 401 antes da escrita: no cartão novo, isso gasta um token e não cobra nada. Já está documentado pelo integrador (§8.4);
  - **D3**: a exigência vale para todo pedido, como antes.
- O percurso do cupom com dinheiro passa: M10, 8/8.

### 2.5 Idempotência: inalterada
- `CreatePublicOrderDto` não tem diff e `canonicalIdempotencyRequest(dto)` é a mesma. A identidade de todo corpo continua igual.
- Os campos novos de resposta (`coupon.minSubtotalCents`, o `minSubtotalCents` do 422 e `store.coverFocal`) não entram no token assinado nem na impressão digital.
- A loja tolera esses campos sem `exactKeys`: `validateCoupon` não usa `exactKeys`, e o topo da loja aceita chave nova. Um bundle antigo aberto durante o deploy da API não quebra.
- O `.catch` novo em `runCriticalPublicCommand(...)` (`controller:1479-1484`) relança o **mesmo** objeto de erro. `reportQuoteStaleRefusal` nunca rejeita: `reportRefusalByCode` engole o próprio erro, e uma falha síncrona cai no `try` de `reportCouponRefusal`. Não há rejeição solta que derrube o processo.

### 2.6 Duas fases: inalteradas
- Em `public-order.service.ts`, a única inserção é um método **entre** métodos (`reportQuoteStaleRefusal`, logo antes de `[freeze:cobrarCartaoSeNecessario:start]`). Nada entra entre a 1ª escrita e o fim da reserva.
- No controller, entre o commit da fase 1 e a fase 2 entrou só `reportAccountRequirementSuspended`. Ele é síncrono, tem `try/catch`, e o `onPressure` do vigia faz `void this.raise(...).catch(...)`. Não pode lançar nem atrasar a cobrança.

### 2.7 Recuperação do pedido incerto: inalterada, e o X13 não a atravessa
- Os coordenadores congelados (`sendFrozen`, `recoverOrder`, `submit`, `completePlacement`) mantêm o hash.
- A recarga automática depois de deploy (`state/lazy-recovery.ts`):
  - só dispara em falha de **busca** de pedaço com versão publicada diferente;
  - nunca dispara com `transactionState` em `sending`, `unknown` ou `recovering`, porque `App.tsx:615` liga `guardDeployReload(() => !submissionLockedRef.current)`;
  - teste `lazy-recovery` 38 ("com um envio de pedido no ar a recarga automatica nunca acontece") verde (M5);
  - o diário vive no `localStorage` e sobrevive à recarga de qualquer forma.
- Provas: M8 (3 casos) e o `check-menu-deploy-recovery` do integrador (3/3).

### 2.8 m5: `security.js` só no fechamento. Correto
- A tag nasce no navegador (`loadDeviceSession`), uma vez por página, com o nonce lido do `script-src` **desta resposta**, só se a diretiva contém `https://www.mercadopago.com`, e com os mesmos atributos `view="checkout"` e `output="deviceId"`. O `security.js` lê `document.currentScript.nonce` (`serve.mjs:738-739`), e um `<script>` criado com `script.nonce = …` devolve esse nonce. A propagação para o widget é a mesma de antes.
- **Medido**:
  - no cartão (M9), o dublê serviu `GET https://www.mercadopago.com/v2/security.js`, carregado pelo app no fechamento e aceito pela CSP com o nonce, e a cobrança saiu com `deviceId` = perfil;
  - nos cenários da Home (PUB-03), `servedByDouble: []`: a Home não carrega mais o script, que era o objetivo.
- `device-session.behavior.test.ts` 4/4: o nonce de outra diretiva nunca serve, e a política reescrita por antivírus continua achando o nonce.
- O que o gate **não** prova (igual a antes): o `security.js` real do provedor. Ver m-C.

### 2.9 m3: saída do `validityChange`. Correta no dinheiro
- O "Confirmar" é só apresentação e nunca tokeniza (teste m3: `preparations 0`).
- O token só sai no "Pagar". Ele continua depois das guardas do cupom e **antes** de qualquer pedido (`handleSubmit`), então um cartão incompleto que passe pelo atalho termina em `createCardToken` recusado (`reason: 'tokenize'`), sem pedido e sem cobrança.
- Um "inválido" explícito do SDK continua mandando e derruba `confirmed`.
- O evento `change`, em que o atalho se apoia, existe na documentação do SDK ("Callback triggered when field value changes", `mercadopago/sdk-js/docs/fields.md`). O atalho não é código morto.
- O gate usa o caminho principal: o dublê emite `validityChange` a cada edição. O atalho só é exercido pelo teste unitário. Ver m-B.

### 2.10 F5: pedido pago honra o desconto congelado. Correto
- Só o ramo `debited.count === 0` muda. A consulta `paymentCharge.count({ publicOrderTicketId, status: PAID|SETTLED })` roda **no `tx` do aceite** e só nesse ramo.
- Sem dinheiro confirmado, o comportamento é o de antes: lança `CouponExhaustedException`, o rollback desfaz o aceite inteiro e a fila segue.
- A ordem está certa: o débito (`public-order-inbox.service.ts:1716`) vem **antes** da migração da cobrança para a conta (`:1861`, `publicOrderTicketId: null`). Por isso a contagem acha a cobrança. O teste prova isso ao fim, com 0 cobranças presas ao ticket.
- A corrida está coberta. O CAS trava a linha, e o segundo aceite reavalia, cai no ramo pago e incrementa sem teto. Não há trava cruzada: a cobrança só é lida aqui e só é escrita depois, na linha do próprio ticket.
- M4: os 3 casos novos de `cupom-fecha-no-aceite` passam, entre eles "dois aceites SIMULTANEOS … os dois viram pedido", com `redeemedCount 2` e 2 tickets `ACCEPTED`. Também passa o "NAO pago continua recusado", com 409 e o contador em 1.
- O livro e o contador batem (`CouponRedemption` criado + incremento). O painel mostra "2 de 1" sem quebrar, e `remaining` usa `Math.max(0, …)`. `coupon-rules` usa `>=`, então o cupom estourado continua esgotado para envios novos.
- A mesa não é afetada: `aceitarNaMesa` recusa cupom e cobrança online antes.

### 2.11 Painel de pagamento × estado publicado
- **O que está certo.** O selo de cada forma vem de `storefrontPaymentState` (`lib/storefront-payment-status.ts`, sem diff), que cruza a configuração com a projeção anônima, a mesma que o cliente lê:
  - "Ativo na loja" só aparece quando a projeção oferece;
  - leitura ausente vira "não conferido", nunca "ativo";
  - a conta do MP com 403 vira "Abra Recebimento", nunca "não vinculada" (`mp-account.ts`).
- **Frases conferidas contra o código**:
  - "Vai à cozinha depois de pago" e "O pedido pago online só vai para a cozinha depois do pagamento": **verdadeiras**. Pix e cartão online são retidos até liquidar (`retidoAtePagar = pagaAntes`), e o cartão ainda exige PAID no aceite;
  - "Verificação do banco (3-D Secure)": verdadeira, no modo `optional`.
- **O que está errado**: M-A e m-A.

---

## 3. Achados

### M-A (major, pré-existente, exposto pela aba nova): "Ativo na loja" com a loja recusando TODO pedido
- **Evidência**:
  - `public-order.service.ts:1277-1288`: com `onlinePixMode = REQUIRED` e a liberação `PUBLIC_PIX_ONLINE` desligada (o kill-switch do Pix), **todo** pedido público leva 409 ("Esta loja exige pagamento por Pix online…"), qualquer que seja o valor;
  - a projeção publica isso em `onlinePayment.unavailable = true` (`public-store.controller.ts:698-700`), e a loja zera as formas (`online-payment.ts:204`, `if (policy.unavailable) return []`);
  - `storefrontPaymentState` (`lib/storefront-payment-status.ts:95-170`) **ignora `unavailable`**: dinheiro, maquininha e Pix na porta seguem "Ativo na loja" (`onDeliveryPayment.cash` continua `true`), e o Pix aparece "Aguardando liberação";
  - `areaIssues('pagamentos')` não acende `bad`, porque existe um estado `active`. O "Como o cliente paga" do Início pinta dinheiro com ✓.
- **Cenário concreto**: a filial grava "Exigir acima de R$ 150". A plataforma desliga o Pix pelo kill-switch. A loja passa a recusar 100% dos pedidos, e a aba nova diz que a loja recebe dinheiro e cartão na porta. É a mesma classe do X8 ("a loja nunca cai para zero pedidos"), sem aviso.
- **Correção**:
  1. Em `storefrontPaymentState`, quando `published.onlinePayment?.unavailable === true`, toda forma ligada vira um estado novo (`blocked`), com a frase "A loja exige Pix antes do pedido e o Pix está desligado na plataforma: nenhum pedido entra agora. Troque para 'Oferecer' para voltar a vender."
  2. `areaIssues('pagamentos')` passa a `bad`, e `HeroAlerts` mostra a faixa.
  3. Teste da tabela em `storefront-v5.behavior`.
- **Decisão para o dono, com revisão de pagamento**: degradar `REQUIRED` para "oferecer + porta" quando a liberação cair, como o X8 fez com a conta. A guarda fica **fora** dos marcadores de congelamento, mas no caminho do dinheiro.

### m-A (minor): o painel diz "só Pix" acima do piso, e o cartão também vale
- **Evidência**:
  - `storefront-v5/ops.pt-BR.ts:632`: `aboveHint` "Pedidos maiores só fecham com Pix.";
  - `:633`: `aboveExample` "Acima de {{amount}}, só Pix: pagar na porta some…";
  - `pt-BR.settings.ts:693-694`: `pixHint.required` "…só são enviados com o Pix já pago.";
  - os três aparecem em `PixPanel.tsx:59, 116, 132`, e o rótulo "Exigir Pix acima de" também.
- **O que o código faz**: a exigência é de **pagar antes**, não de pagar com Pix. A API aceita `CARD_ONLINE` acima do piso (`public-order.service.ts:1390-1396`, `pagaAntes`), e a loja oferece o cartão ali de propósito (`online-payment.ts`, "devolver so PIX_ONLINE esconderia o cartao"). Em produção o cartão está oferecido (X21).
- **Efeito**: o dono acredita que pedido caro não aceita cartão. Não há impacto em dinheiro.
- **Correção**: frases condicionais a `paymentStates.onlineCard === 'active'`, por exemplo "Pedidos maiores só fecham pagos pelo site (Pix ou cartão)", e o equivalente em en-US. Um teste de i18n que proíba "só Pix" quando o cartão estiver ativo.

### m-B (minor): o atalho do m3 é por "silêncio global" e apaga o aviso de campo incompleto
- **Evidência**: `CardPaymentForm.tsx:129-131`. `validitySilent` é um só para os três campos e se arma 1,5 s depois de **qualquer** edição. Um campo com `valid === undefined` e editado conta como pronto.
- **Cenário**: a documentação diz que o SDK real emite `validityChange` "when field validation occurs" (não diz se é a cada tecla ou só na virada). Se ele só emitir na virada inválido→válido:
  - o número digitado pela metade nunca recebe veredito;
  - 1,5 s depois, ele conta como pronto;
  - o alerta "campos incompletos" some (`:674`, agora `!fieldReady`);
  - o "Confirmar" acende;
  - o cliente só descobre no "Pagar", com a recusa de `tokenize`.

  Não há pedido nem cobrança: o token falha antes do envio.
- **Correção**: armar o atalho só enquanto o SDK **nunca** falou. Um `sdkSpoke = useRef(false)` vira `true` no primeiro `validityChange` de qualquer campo, e depois disso `undefined` significa "ainda não válido". O teste m3 continua passando. Falta um caso novo: "SDK que já emitiu `validityChange` em um campo não ganha atalho nos outros".

### m-C (minor): o perfil antifraude agora tem menos tempo para chegar, e a carteira espera 1,5 s à toa
- **Evidência**:
  - `CheckoutScreen.tsx:773-774`: a coleta só começa quando o fechamento monta;
  - `esperarPerfilDeDispositivo` (`card-tokenization.ts:786-797`, congelado) espera **no máximo 1,5 s** no "Pagar";
  - antes, o script tinha a navegação inteira desde a Home;
  - o dublê do gate responde na hora, então M9 não mede a janela.
- **Cenários**:
  - (a) Cartão salvo + CVV num 3G lento: o cliente paga em poucos segundos. Se o `security.js` (~31,8 KB, origem nova com TLS) não tiver executado, o cartão sela com `deviceId: null`. É o defeito mudo de 27/08 (`cc_rejected_high_risk`).
  - (b) `AccountWallet.tsx:47`: "Salvar cartão" pela Conta chama `seal()`, que espera os 1,5 s inteiros, porque a Conta nunca carrega o script, e o `deviceId` nem é enviado (`apiWallet.save`).
- **Correção** (fora dos congelamentos):
  - chamar `loadDeviceSession()` também ao entrar na sacola (`CartScreen` ou `prefetchCheckout`, `App.tsx:873`) quando a loja oferece cartão. Continua fora da Home;
  - chamar `loadDeviceSession()` também ao abrir "+ Novo cartão" na carteira.
- **No teste real do dono** (§9 passo 9): conferir nos logs da API que a cobrança saiu com o cabeçalho de perfil (`mercadopago-card.client.ts:451`).

### m-D (minor): o convite "Proteja o acesso" disputa a tela com o Pix por pagar e com o 3DS
- **Evidência**:
  - `TrackingScreen.tsx:39`: `nudge` depende só de conta, `paymentLabel`, capacidade e e-mail ausente;
  - ele renderiza logo abaixo de `{view.paymentContent}{view.challengeContent}` (`:97`, `:108`) e não olha `view.awaitingPayment`;
  - "Adicionar e-mail" faz `goTo('account')`.
- **Cenário**: o cliente com conta acabou de pedir com Pix (QR na tela) ou caiu no desafio 3DS. O convite aparece, e tocar nele tira a pessoa do QR ou do desafio:
  - o QR volta pelo acompanhamento;
  - o desafio aberto pode expirar, e a cobrança é recusada.

  O próprio comentário diz que o convite vem "quando a comida já está garantida".
- **Correção**: `nudge = … && !view.awaitingPayment && !view.challengeContent`. Melhor ainda: só com `view.paymentStatus === 'PAID'` ou pagamento na porta. Mais um caso em `order-experience.behavior`.

### m-E (minor, aberto e adiado): m2 não foi feito
- **Evidência**:
  - nenhum diff em `payments/**` nem na carteira;
  - `docs/runbooks/loja-conta-do-cliente.md` §7.2 explica o adiamento.
- **Conferi o argumento, e ele é correto**:
  - a fase 2 recebe o mesmo recibo no primeiro chamador e nos replays;
  - duas requisições com o mesmo `clientRequestId` convergem pela `idempotencyKey` do provedor;
  - não existe marca durável de "o provedor já recebeu".

  Marcar `FAILED` arriscaria cobrança perdida, e responder "use outro cartão" com a cobrança `PENDING` arriscaria cobrança dupla.
- **Com D1 (carteira ligada)**, o defeito segue vivo na janela de ~1 s entre o `preflightSavedCard` e a fase 2. O cliente vê "verificando" em vez de "use outro cartão", e não há cobrança dupla.
- **Correção** (frente própria, com revisão de pagamento e re-pino do manifesto de `payments/**`):
  1. Coluna `providerAttemptedAt`, gravada por CAS antes de `createCardCharge`.
  2. Falha de leitura **sem** tentativa gravada vira recusa tipada `CUSTOMER_CARD_UNAVAILABLE`, com a cobrança `FAILED` e a reserva liberada.
  3. Spec de corrida com duas fases 2 simultâneas.

### m-F (minor): a documentação viva ainda diz que o `serve.mjs` injeta o `security.js`
- **Evidência**:
  - `apps/menu/src/state/card-tokenization.ts:714-719` (arquivo congelado): "QUEM COLOCA O SCRIPT NA PAGINA e `apps/menu/serve.mjs`";
  - `scripts/check-menu-browser-quality.mjs:1089, 1263, 1710, 5426, 5680` dizem que o `serve.mjs` injeta a tag no `<head>` de toda página.
- **Efeito**: o próximo revisor procura o perfil no lugar errado. É o "causa que aponta para o lugar errado" da casa.
- **Correção**:
  - no gate, corrigir agora (não é congelado);
  - em `card-tokenization.ts`, corrigir na próxima mudança pinada do trilho, com o motivo ao lado do pino. Até lá, uma linha em `device-session.ts` dizendo que o comentário congelado ficou para trás.

---

## 4. O que fica para o dono

1. **M-A** é o único ponto que eu corrigiria antes de chamar a aba de "verdade sobre o publicado". É painel puro, sem tocar no dinheiro.
2. **Prova real ainda pendente** (igual à R0, §9 passo 9 da análise). Ninguém exercitou o SDK e o `security.js` reais na página nova. Pede 1 cartão real de valor mínimo com estorno e confere:
   - que o "Confirmar" acende sem o atalho (m-B);
   - que a cobrança saiu com o perfil (m-C).
3. **X16** (INP no celular) continua sendo a única reprovação de M9, e é pré-existente.
