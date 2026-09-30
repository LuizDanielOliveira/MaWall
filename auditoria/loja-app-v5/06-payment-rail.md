# 06 — Payment rail: frozen contract for the Loja App v5 redesign

Reconnaissance date: 2026-09-29. Branch `feat/loja-app-v5` (main 23291bc4 lineage). READ-ONLY: nothing under `restaurant-os/` was modified, no build, no install, no test was executed. Every statement below was read from source; where I could not verify, the text says so. All paths are relative to `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/` unless prefixed.

Owner's order that governs this document: "pagamento tem que continuar funcionando, não pode mexer de modo algum". The rail is treated as a FROZEN CONTRACT: the redesign may re-skin markup/CSS around it, but must not change any exported signature, call order, DOM hook, string or storage key listed in sections 2–4.

---

## 0. Executive summary (read this first)

1. The payment rail on the storefront is **eight files** (`api.ts` payment slice, `state/online-payment.ts`, `state/card-tokenization.ts`, `state/card-form.ts`, `state/checkout-failure.ts`, `state/public-order-transaction.ts`, `components/CardPaymentForm.tsx`, `public/3ds.js`+`3ds.html`) plus the orchestration in `App.tsx` (`submit`/`sendFrozen`/`recoverOrder`/`completePlacement`), the payment parts of `screens/CheckoutScreen.tsx` and `screens/DoneScreen.tsx`, and the CSP in `vite.config.ts` + `serve.mjs`.
2. **Card data never touches our JS.** Number/expiry/CVV are Mercado Pago Secure Fields iframes mounted by id (`card-secure-number`, `card-secure-expiry`, `card-secure-cvc`). The only card-derived datum our code sees is the **BIN (6–8 digits)** from the `binChange` event, which is turned into `paymentMethodId` (brand) + `issuerId` via `sdk.getPaymentMethods({bin})`. What leaves the browser is `SealedCard` = `{ token, installments, paymentMethodId, issuerId, payerEmail, payerDocument, deviceId }` — exactly seven fields, locked by test.
3. **Last4, expiry, validity, cardholder-typed PAN are NOT available client-side** in this codebase (the token response is reduced to `token.id`; the field handle exposes only `bin()`). A "card that fills as you type" can legitimately show: brand logo (from BIN), the BIN's first digits as typed?? — **no**: only the BIN string (6–8 digits) is exposed, not keystrokes; holder name, CPF (masked), installments. Everything else on the 3D preview must be decorative/masked.
4. **"Save card" (MP Customers & Cards) does not exist anywhere** in `services/api/src/payments` or `apps/menu/src` (grep for `/v1/customers`, `card_id`, `saved card`, `customers/` — zero hits; the only substring hit is `MERCADOPAGO_CARD_IDENTITY_UNVERIFIED` at `services/api/src/payments/mercadopago-card.client.ts:782`, unrelated). The design's "save card" toggle **must stay hidden / not rendered**.
5. **3DS** is not an iframe inside the store: the challenge opens in a new tab `/3ds.html#k=<32hex>` whose destination is read from a one-use `localStorage` record `mawall.3ds.<key>` written by `DoneScreen`. The store's CSP has `form-action 'none'` and frame-src limited to provider origins, so a redesigned tracking screen must keep the button + registry + `window.open` exactly.
6. **Backend two-phase order**: phase 1 (DB only, inside idempotency kernel) creates ticket + reserves `PaymentCharge` (card: `reserveTicketCardCharge`; pix: `reserveTicketPixCharge`); phase 2 (after commit) `cobrarCartaoSeNecessario` (MP `POST /v1/payments` with token) then `emitirPixSeNecessario` (MP `POST /v1/payments` pix → QR). Online orders are born **retained** (`releasedToStoreAt: null`) and only reach the store via `releaseAfterPayment` after settlement (webhook or sweep). The redesign does not need to touch any of this; it must not.
7. Re-skin is allowed for `PaymentSelector.tsx`, the payment sections of `CheckoutScreen.tsx`, the Pix/paid/challenge blocks of `DoneScreen.tsx`, and the markup of `CardPaymentForm.tsx` — **subject to the DOM hooks in §4**. Files that must not be edited at all: `state/card-tokenization.ts`, `state/online-payment.ts`, `state/card-form.ts`, `state/checkout-failure.ts`, `state/public-order-transaction.ts`, `api.ts` payment slice, `public/3ds.js`, `public/3ds.html`, `vite.config.ts` CSP block, `serve.mjs` `withDeviceProfile`, everything under `services/api/src/payments` and the payment branches of `services/api/src/public-store`.

---

## 1. Inventory

### 1.1 Storefront (`apps/menu`)

| File | Lines | Role | Redesign status |
|---|---|---|---|
| `apps/menu/src/api.ts` | 1348 | Public API client + payment types (`PaymentIntent`, `OnlinePayment`, `OnlineCardPayment`, `SealedCard`, `OnDeliveryPayment`, `OnlineCharge`, `PaymentStatus`, `PlaceOrderPayload`, `PlaceOrderResult`, `CardChallenge`, `CARD_CHALLENGE_CODE`, `CARD_DECLINED_CODE`, `SHOP_REFUSED`, `api.placeOrderSnapshot`, `api.track`, `sealCardIntoSnapshot`, `newClientRequestId`) | DO NOT EDIT (payment slice) |
| `apps/menu/src/state/online-payment.ts` | 432 | Policy → offered intents → cards → labels (`onlinePixPolicy`, `onlineCardPolicy`, `paymentPolicy`, `intentsFor`, `paymentCardsFor`, `paymentLabelOf`, `coerceIntent`, `paymentTimingNote`, `CARD_PROVIDER`) | DO NOT EDIT |
| `apps/menu/src/state/card-tokenization.ts` | 808 | SDK loader, secure-fields mount, BIN → brand, tokenization, device profile, CSP origin constants | DO NOT EDIT |
| `apps/menu/src/state/card-form.ts` | 300 | Holder fields validation (name, CPF, email), installment plan | DO NOT EDIT |
| `apps/menu/src/state/checkout-failure.ts` | 213 | Server `code` → customer copy (card declined / challenge / account mismatch / method unresolved …) | DO NOT EDIT |
| `apps/menu/src/state/public-order-transaction.ts` | 885 | Frozen command in `localStorage`, idempotency, locks, tombstones | DO NOT EDIT |
| `apps/menu/src/components/CardPaymentForm.tsx` | 630 | Card form: 3 provider iframes + holder/CPF/email/installments; `seal()` handle | RE-SKIN markup/CSS only, invariants §4.3 |
| `apps/menu/src/components/PaymentSelector.tsx` | 329 | Radio cards per intent + `CashChangeField` + glyphs | RE-SKIN, invariants §4.2 |
| `apps/menu/src/screens/CheckoutScreen.tsx` | 1997 | Payment section (lines 553–609, 692–782, 1015–1060, 1652–1751) | RE-SKIN around the payment section, invariants §4.2 |
| `apps/menu/src/screens/DoneScreen.tsx` | 1691 | Tracking; Pix QR/copia-e-cola/clock; paid seal; refund copy; 3DS button (lines 51–52, 107–115, 192–292, 426–456, 489–631, 644–680, 748–782, 1089–1257) | RE-SKIN, invariants §4.4 (several source-regex contracts) |
| `apps/menu/src/App.tsx` | 2460 | `placed` state 313–336; `completePlacement` 1272–1292; `sendFrozen` 1315–1409; `recoverOrder` 1411–1437; `submit` 1467–1705; `DoneScreen` wiring 1788–1806 | DO NOT EDIT payment orchestration (source-regex contract in `order-transaction-contract.test.mjs`) |
| `apps/menu/src/state/lazy-screens.ts` | 100 | `CardPaymentForm` lazy chunk 59–63; `prefetchCardForm` 76–78 | Keep the lazy boundary |
| `apps/menu/src/card-strings.ts` | 157 | `tc.*` strings of the card form (only imported by `card-form.ts` and `CardPaymentForm.tsx`) | Text may change EXCEPT `tc.statusApproved` (regex-locked, §4.3) |
| `apps/menu/src/strings.ts` | 1163 | `t.payment.*` 587–688, `t.track.pay*`/`challenge*`/`paidChip*` 689–1022, `t.checkout.*Timing` 316–319, `t.errors.card*` 1117–1147 | Some strings equality-locked (§4.4) |
| `apps/menu/public/3ds.html` / `3ds.js` | 74 / 197 | 3DS challenge document with its own CSP | DO NOT EDIT |
| `apps/menu/vite.config.ts` | 803 | CSP builder 132–150, 396–478; `menu-csp` plugin 640–651; hermetic mismatch guard 609–614 | DO NOT EDIT the CSP block |
| `apps/menu/serve.mjs` | 1224 | Injects MP `security.js` with per-request nonce 760–824; `frame-ancestors 'none'` header 849–854 | DO NOT EDIT |
| `apps/menu/src/public-response-schemas.ts` | — | `orderResponseV1` 566 (payment/cardChallenge keys), `trackedOrderResponseV1` 635 (`paymentStatus` enum 713–723, `paymentAction` exactKeys 752–768) | DO NOT EDIT |
| CSS holding payment classes | `shop-checkout.css` (`.shop-pix__code` 1241, `.shop-pix__qr` 1264, `.shop-cardpay*` 1292–1516), `shop-paridade.css` (`.shop-pay__*` 1078–1119, 1293–1299, 1677–1770; `.shop-pix` 2097; `.shop-pix.is-paid` 2649; `.shop-paid*` 2658–2709), `shop-v2.css` (`.shop-pay*` 1863–2020, `.shop-change*` 2029–2052), `shop-rodada2.css` (`.shop-pix*` 397–439), `shop-accessibility.css` (`.shop-change*` 159–206) | RE-SKIN, invariants §4.5 |

### 1.2 Tests and gates that lock the rail

| Test / gate | What it locks |
|---|---|
| `apps/menu/src/state/card-tokenization.test.ts` (1169 l.) | SDK binding to branch public key; 7-field `SealedCard`; no PAN in payload; brand from provider; timeouts; mount/unmount; loader failures; device profile regex; `sealCardIntoSnapshot`; **source contracts** 867–1169 (see §4.3) incl. CSP origins in `vite.config.ts` and `scripts/lib/hermetic-vite-build.mjs` |
| `apps/menu/src/card-payment-form.behavior.test.ts` (90 l.) | Mounts real `CardPaymentForm` with a mocked `../state/card-tokenization` (custom `SECURE_FIELD_IDS`); asserts `.shop-cardpay__status` presence/absence, `role="status"`, text `/Dados do cartão preparados\. Aguardando confirmação do pagamento\./`, no `is-ok` class, `input[autocomplete="cc-name"]`, `input[inputmode="numeric"]`, disabled state, exactly 1 `prepareCardPayment`/1 mount/1 destroy |
| `apps/menu/src/state/online-payment.test.ts` (901 l.) | Policy/intents/cards/labels; reads `PaymentSelector.tsx` source at 86 to prove the selector draws no card outside `paymentCardsFor` |
| `apps/menu/src/state/card-form.test.ts` | CPF, holder, MP sandbox names, email, installment plan |
| `apps/menu/src/state/checkout-failure.test.ts` | Code→copy; contract 285: no screen renders `caught.message` as title |
| `apps/menu/src/state/public-order-transaction.test.ts` | Storage envelope, locks, tombstones, PII TTL |
| `apps/menu/order-transaction-contract.test.mjs` | `App.tsx` source: `const sendFrozen = useCallback` … `const recoverOrder = useCallback`; `if (!writeOrderTransaction(slug, attempted))` BEFORE `api.placeOrderSnapshot(`; `throw new ShopError(SHOP_REFUSED, t.errors.storageRequired)` between |
| `apps/menu/pix-resume-contract.test.mjs` | `DoneScreen.tsx` source regexes: `charge: chargeDaSessao,`, `const [charge, setCharge] = useState<`, `| null>(chargeDaSessao)`, `setCharge(result.paymentAction);`, `if (result.paymentAction !== undefined) {`, forbids `setCharge(result.paymentAction ?? null)`; schema `exactKeys(acao, ["qrCodeText", "qrCodeImageUrl", "expiresAt"]` and `timestamp(acao.expiresAt` |
| `apps/menu/src/paid-seal.behavior.test.ts` | `DoneScreen.tsx` source: `paymentStatus === 'PAID' ? 'shop-pix is-paid' : 'shop-pix'`, `paymentStatus === 'PAID' ? <PaidSeal /> : null`, `shop-paid__ring`, `shop-paid__tick`, `<span className="shop-paid" aria-hidden="true">`, `{paymentNote !== null ? (\s*<div>{paymentNote}</div>`; `shop-paridade.css`: `.shop-pix.is-paid {` … `--store-success-soft`, `@keyframes shop-paid-ring`, `@keyframes shop-paid-tick`, reduced-motion block with `.shop-paid__ring,\n .shop-paid__tick {` … `stroke-dashoffset: 0`; string equality `t.track.payPaid === "Pagamento confirmado. A loja já foi avisada."`, `t.track.payCardApproved === "Pagamento aprovado. A loja já foi avisada."` |
| `apps/menu/src/refund-pending.behavior.test.ts` | Executes `paymentNoteFor`, `stopsTracking`, `awaitingPaymentCopy` (exported from `DoneScreen.tsx`); text regexes on `t.track.*` (`/Pix indisponível/`, `/ainda não foi enviado para preparo/`, `/cancelar este pedido/`, `/devolução pendente/`, `/fatura/`, `payRefundedUnknown` must not match `/Pix|cartão/i`) |
| `apps/menu/3ds-challenge-origin.test.mjs` | Runs `public/3ds.js` in a vm; `DoneScreen.tsx` source: `localStorage.setItem(\`mawall.3ds.${chave}\``, `window.open(\`/3ds.html#k=${chave}\``, forbids `3ds.html#${dados`; `dist/3ds.js` must equal `minifyPublicScript` output when `MENU_ARTIFACT_REQUIRED=1` |
| `apps/menu/src/receipt-progress.behavior.test.ts` 33–97 | Mounts `DoneScreen` with `cardChallenge`; asserts `.shop-note.is-action button`, no auto-open, `window.open(url, "_blank")` where url is `/3ds.html` same-origin, empty search, hash `/^#k=[0-9a-f]{32}$/`, record `{u,c,exp}` with `exp` in [now+600000], new key per gesture |
| `apps/menu/src/payment-status-contract.test.ts` | Storefront `paymentStatus` enum == server `PublicPaymentStatus` union (`services/api/src/public-store/public-order-tracking.ts:141`) in both directions |
| `apps/menu/src/payment-selector.behavior.test.ts` | Radios `input[type="radio"]` count, option lookup by intent value, `em` hint only on selected (except CARD_ONLINE with installments), `.shop-pay__expand` is the **next sibling** of the selected label, `.shop-pay__card.is-off` has no `input, button` |
| `apps/menu/src/cash-change.behavior.test.ts` | `CashChangeField`: `maxChangeCents === 0` disables "Vou precisar de troco" radio and shows exact-only hint |
| `apps/menu/src/checkout-continuity.behavior.test.ts` | `input[name="payment"][value="PIX_ONLINE"|"CARD_ONLINE"]`, `.shop-co__where` text (`/Pix/i`, `/confirmação do seu banco/i`), `input[name="cash-change"]`, `.shop-change input[inputmode="decimal"]`, `.shop-co__back`, `.shop-co__consent input`, `button[type="submit"]`, `input[type="tel"]`, `[role="alert"]`; card slow-network test 384–439: while `seal()` pends, `.shop-co__back`, PIX radio and tel are disabled and `onSubmit` is not called |
| `apps/menu/src/checkout-preparation.behavior.test.ts` | Mocks `../state/lazy-screens` `CardPaymentForm` whose `seal` rejects; expects `sealCalls === 1`, `submitted === 0`, submit re-enabled, text `/Não conseguimos falar com a loja/` (`t.errors.network`) |
| `apps/menu/pub03-contract.test.mjs` 29 | `PaymentSelector.tsx` must contain `<fieldset className="shop-change"[\s\S]*type="radio"` |
| `apps/menu/css-cascade.test.mjs` | Every `.css` in `src/` must be in `LAYER_OF` (42–53) and wholly inside its `@layer`; no `font-size` literal outside `shop-tokens.css`; `!important` budget frozen; cursor rules only on TSX controls |
| `apps/menu/performance-budget.test.mjs` | brotli budgets `entryJs 112 KiB`, `totalJs 152 KiB`, `css 72 KiB`, `fonts 120 KiB`; `CheckoutScreen-`, `AddressStep-`, `DoneScreen-` must remain separate chunks |
| `scripts/check-menu-browser-quality.mjs` (journeys `pix-online` 2790, `card-online` 2838; provider double 5215–5600) | Real Chromium + built menu + provider double answering the six MP origins; asserts CSP allowed everything, SDK loaded, preflight, 3 iframes mounted, `binChange` fired, `getPaymentMethods` and `createCardToken` called, charged body has `card.token` and `deviceId === DEVICE_PROFILE`; selectors §4.6 |
| `scripts/check-menu-payment-recovery.mjs` (388 l.) | Lost-response recovery: pix (tap), pix (reload), card (reload); asserts 2 attempts / 1 order / 1 charge / same key / same snapshot / retry WITHOUT card token / token never in product `localStorage` |
| `scripts/check-menu-mobile-operations.mjs` 316–451 | Same secure-field typing and `.shop-pix__code`/`.shop-paid` waits on mobile |
| `scripts/lib/hermetic-vite-build.mjs` 116–194 | Hermetic mirror of the CSP origins (`MENU_CARD_*`), byte-compared by `card-tokenization.test.ts` 1034–1169 |

### 1.3 Backend (`services/api`)

| File | Lines | Role |
|---|---|---|
| `services/api/src/payments/card-online-provider.port.ts` | 466 | `CardOnlineScope`, `CardOnlineChargeInput`, `CardDeclineReason`, `CardOnlineOutcome`, `CardOnlinePortrait`, `CardOnlineChallenge`, `CardOnlineCharge`, `CardOnlineChargeStatus`, `CardOnlineProvider`, `CardOnlineProviderRegistry` (`for`, `publicKeyFor`), `CARD_ONLINE_PROVIDER_REGISTRY` |
| `services/api/src/payments/pix-online-provider.port.ts` | 325 | `PixOnlineProvider` (`createPixCharge`, `consultCharge`, `refundPixCharge`, `findChargeByReference?`, `findChargeback?`), `PixOnlineProviderRegistry` (`for`, `availableFor`), `PIX_ONLINE_PROVIDER_REGISTRY` |
| `services/api/src/payments/mercadopago-card.client.ts` | 902 | `MercadoPagoCardClient implements CardOnlineProvider`; `POST /v1/payments` 447–512; `GET /v1/payments/{id}` 537; `GET /v1/payments/search?external_reference=` 613; outcome mapping 802–810; `three_ds_info` → challenge 823–830; decline map 142–172 |
| `services/api/src/payments/mercadopago.client.ts` | 600 | `MercadoPagoPixClient implements PixOnlineProvider`; `POST /v1/payments` (pix) 234; `consultCharge` 297; `findChargeback` 393; `findChargeByReference` 459; `POST /v1/payments/{id}/refunds` 504 |
| `services/api/src/payments/mercadopago-card.registry.ts` | 203 | `for()` 65 (throws `NO_PUBLIC_KEY` 93, `ENVIRONMENT_MISMATCH` 117), `publicKeyFor()` 145 |
| `services/api/src/payments/payment-charges.service.ts` | 5638 | `reserveTicketPixCharge` 1531, `issueTicketPixChargeQr` 1672, `reserveTicketCardCharge` 2319, `chargeReservedCard` 2508 (→ `{outcome:'paid'|'challenge'|'declined'|'unknown', …}`; `releaseAfterPayment` at 2963), `assertTicketPaymentNotRefused` 3195, `reconcilePublicOrderCharge` 3299, `settleFromWebhook` 3477, `settleFromChargebackNotice` 3578, `findTicketCharge` 3697, `settleIfPaid` 3778 (`releaseAfterPayment` at 4515), `refundSettledCharge` 5291, `reconcileStuckCharges` 5370 |
| `services/api/src/payments/mercadopago-webhook.controller.ts` | 253 | `@Controller('payments/webhooks')` `@Post('mercadopago')`; 404 without `MERCADOPAGO_WEBHOOK_SECRET`; `data.id` from QUERY; HMAC verify; `settleFromWebhook`/`settleFromChargebackNotice`; `RETRY` → 503 |
| `services/api/src/payments/public-order-charge-reconciler.port.ts` | 69 | `PublicOrderChargeReconciler.reconcilePublicOrderCharge({tenantId,branchId,chargeId})`, `PUBLIC_ORDER_CHARGE_RECONCILER` |
| `services/api/src/payments/public-order-release.port.ts` | 148 | `PUBLIC_ORDER_RELEASE_REDELIVERY_GRACE_MS = 60_000` (65), `PublicOrderRelease.releaseAfterPayment`, `PUBLIC_ORDER_RELEASE`, `PublicOrderReleaseHub` (`bind`, never throws) |
| `services/api/src/payments/pix-charge-reconciler.monitor.ts` | 209 | Dev-only timer; production work is the queue jobs `payment.reconcile` and `public-order.expire` (`background-jobs.types.ts:30-31`) |
| `services/api/src/payments/refund-intent.service.ts` | 1612 | `createForPublicOrderWithin` 305, `createForPublicOrderTicket` 371, `processDue` 891, dead-letter `redriveDeadLetter` 471 / `closeDeadLetter` 574 |
| `services/api/src/payments/payment-account-mismatch.ts` / `payment-method-unresolved.ts` | 84 / 89 | MP creation error 2034 / 2131 → terminal refusal markers |
| `services/api/src/public-store/public-store.controller.ts` | 1531 | `GET s/:storeSlug` 247 (`onlinePayment` 545–608, `onDeliveryPayment` 631–660); `POST s/:storeSlug/orders` 995–1180; `GET s/:storeSlug/t/:trackingToken` 1188 (charge 1324–1341, refundIntent 1354); `POST …/cancel` 1438 |
| `services/api/src/public-store/public-order.service.ts` | 2767 | `create` 665; card/intent concordance 1090–1100; `assertParcelamentoPermitido` 1101–1105/2057; `exigePrePagamento` 1116–1124; `pagaAntes` 1134–1136; `retidoAtePagar = pagaAntes` 1199; `reserveTicketCardCharge` 1427–1437; `reservarPrePagamento` 1455 (1943–1962); `emitirPixSeNecessario` 1989–2049; `cobrarCartaoSeNecessario` 2201–2431; `rejectPaymentCreation` 2433–2477 |
| `services/api/src/public-store/payment-intent.ts` | 266 | `resolvePaymentIntent`, `publicCashChangeLimit` |
| `services/api/src/public-store/online-pix-policy.ts` | 89 | `podeOferecerPix`, `resolveOnlinePixMode` |
| `services/api/src/public-store/online-card-policy.ts` | 201 | `PublicOnlineCardPolicy`, `podeOferecerCartao`, `resolveOnlineCardPolicy` |
| `services/api/src/public-store/store-account-gate.ts` | 265 | `StoreAccountGate.assertAcceptsNewOrders(tenantId, 'ORDER'|'QUOTE')`, `PUBLIC_STORE_UNAVAILABLE_CODE`, 409 |
| `services/api/src/public-store/public-order-tracking.ts` | — | `PublicPaymentStatus` 141–142; `paymentAction` 428–440; `publicPaymentStatus` 487–518 |
| `services/api/src/public-store/public-order-expiry.service.ts` | — | `reconcileStuckPublicOrderCharges` 163 → `releaseStrandedPaid` 410 → `expireDue` 263 (order stated at 150–153) |
| `services/api/src/public-store/dto/create-public-order.dto.ts` | — | `PublicOrderCardDto` 84–207; `paymentIntent` 271, `cashTenderedCents` 282–286, `paymentIntentNote` 289–292, `card` 365–369 |
| `services/api/src/config/release-capabilities.ts` | — | `PUBLIC_PIX_ONLINE` (14, 392) and `PUBLIC_CARD_ONLINE` (15, 393) `safeDefault: false` |
| `services/api/prisma/schema.prisma` | — | `PublicOrderPaymentIntent` 1060; `PublicOrderOnlinePixMode` 1132; `PaymentChargeStatus` 4271; BranchSettings: `publicOrderMaxChangeCents` 1581 (default 10000), `publicOrderOnlinePixMode` 1642 (default OFFERED), `publicOrderPrepayAboveCents` 1645, `publicOrderPaymentFirst` 1678, `publicOrderAcceptsCashOnDelivery/CardOnDelivery/PixOnDelivery` 1695–1697 (true), `publicOrderAcceptsVoucher` 1716 (false), `publicOrderAcceptsOnlineCard` 1737 (true), `publicOrderCardMaxInstallments` 1745 (1), `publicOrderCardMinInstallmentCents` 1752 (500) |

Admin surface that edits the card/pix policy (for the "Loja pública/online" redesign team; not part of this frozen rail but it *feeds* it): `services/api/src/public-store/storefront-admin.controller.ts` `@Controller('v1/storefront/config')` GET 40 / PUT 58 with `UpdateStorefrontDto` (`acceptsOnlineCard` 192–194, `cardMaxInstallments` 265–269, `cardMinInstallmentCents` 278–282, plus `onlinePixMode`, `prepayAboveCents`, `acceptsCash/Card/PixOnDelivery`, `acceptsVoucher`, `paymentFirst`, `maxChangeCents` — see `storefront-admin.service.ts` 40–68, 210–265, 383–407); web: `apps/web/src/components/settings/StorefrontPanel.tsx`, `apps/web/src/lib/api.ts`. Note `paymentFirst` is written but has NO effect on retention since 01/09/2026 (`public-order.service.ts:1199` `retidoAtePagar = pagaAntes`).

---

## 2. Frozen contract — exported surface per storefront module

### 2.1 `apps/menu/src/api.ts` (payment slice)

```ts
// 195-225
export type PaymentIntent = "CASH_ON_DELIVERY" | "CARD_ON_DELIVERY" | "PIX_ON_DELIVERY" | "VOUCHER_ON_DELIVERY" | "PIX_ONLINE" | "CARD_ONLINE";
// 228-246
export type OnlinePayment = { pix: "disabled"|"offered"|"required"; prepaymentRequired?: boolean; unavailable?: boolean; requiredAboveCents: number; card?: OnlineCardPayment | null };
// 280-304
export type OnlineCardPayment = { mode: "disabled"|"offered"; provider?: string|null; publicKey: string|null; maxInstallments: number; minInstallmentCents: number; threeDSecure?: "off"|"required"|null; environment?: "sandbox"|"production"|null };
// 331-360 — THE PCI BOUNDARY: exactly these seven fields
export type SealedCard = { token: string; installments: number; paymentMethodId: string; issuerId?: string|null; payerEmail?: string|null; payerDocument?: string|null; deviceId?: string|null };
// 384-389
export type OnDeliveryPayment = { cash?: boolean; card?: boolean; pix?: boolean; voucher: boolean };
// 399-404
export type OnlineCharge = { chargeId: string; qrCodeText: string; qrCodeImageUrl: string|null; expiresAt: string };
// 416-421
export type PaymentStatus = "PENDING"|"PAID"|"REFUND_PENDING"|"EXPIRED"|"REFUNDED";
// TrackedOrder: paymentStatus: PaymentStatus|null (473); awaitingPayment?: boolean (486); paymentAction?: {qrCodeText; qrCodeImageUrl; expiresAt}|null (527-531)
// 703-751 PlaceOrderPayload: … paymentIntent: PaymentIntent (716); cashTenderedCents?: number|null (717); paymentIntentNote?: string (718) …
// 754-775 PlaceOrderResult: { trackingToken; status; totalCents; scheduledFor?; payment?: OnlineCharge|null (759); cardChallenge?: CardChallenge|null (774) }
// 785-790
export type CardChallenge = { url: string; creq: string|null };
export const SHOP_REFUSED = -1;                                          // 864
export const CARD_CHALLENGE_CODE = "PUBLIC_ORDER_CARD_CHALLENGE_REQUIRED"; // 901
export const CARD_DECLINED_CODE  = "PUBLIC_ORDER_CARD_DECLINED";           // 902
// 1248-1263
api.placeOrderSnapshot(slug, snapshot: string, key: string, sealedCard?: SealedCard|null) // POST /s/{slug}/orders, header "Idempotency-Key": key, body = sealCardIntoSnapshot(snapshot, sealedCard), schema orderResponseV1, no auto-retry
api.track(slug, token, { signal? })  // 1265-1269, GET /s/{slug}/t/{token}, schema trackedOrderResponseV1
// 1303-1313 text splice, never JSON re-serialization
export function sealCardIntoSnapshot(snapshot: string, sealedCard?: SealedCard|null): string  // `{"card":${JSON.stringify(sealedCard)},${snapshot.slice(1)}`
export function newClientRequestId(): string // 1322, UUID v4
```

### 2.2 `apps/menu/src/state/online-payment.ts`

```ts
export type OnlinePixPolicy = { offered: boolean; mandatory: boolean; thresholdCents: number };  // 30-37
export function onlinePixPolicy(online, totalCents): OnlinePixPolicy      // 39-54; mandatory iff (prepaymentRequired===true || pix==='required') && total > threshold (strict >)
export const CARD_PROVIDER = 'mercadopago';                                // 103
export type OnlineCardPolicy = { offered; provider: 'mercadopago'|'none'; publicKey; maxInstallments; minInstallmentCents }; // 105-114
export function onlineCardPolicy(card): OnlineCardPolicy                   // 125-147; OFF unless mode==='offered' && provider.trim()==='mercadopago' && publicKey non-empty; maxInstallments clamped 1..12
export type PaymentPolicy = OnlinePixPolicy & { unavailable?; card?; voucher?; cash?; cardOnDelivery?; pixOnDelivery? }; // 149-181
export function paymentPolicy(online, onDelivery, totalCents): PaymentPolicy // 184-200; on-delivery trio default ON (`!== false`), voucher default OFF
export function intentsFor(policy): PaymentIntent[]                         // 203-275; order: PIX_ONLINE, CARD_ONLINE, then CASH, CARD_ON_DELIVERY, VOUCHER (after card), PIX_ON_DELIVERY; mandatory ⇒ only online
export type PaymentCard = { intent; label; hint; glyph: 'cash'|'card'|'card-online'|'pix'|'voucher' }; // 277-291
export function paymentCardsFor(policy, pickup): PaymentCard[]              // 307-374 (labels/hints from t.payment.*)
export function paymentLabelOf(intent, pickup): string                      // 391-404
export function coerceIntent(intent, policy): PaymentIntent|null            // 417-424
export function paymentTimingNote(intent, pickup): string                   // 427-432
```

### 2.3 `apps/menu/src/state/card-tokenization.ts`

```ts
export const CARD_SDK_ORIGIN = 'https://sdk.mercadopago.com';           // 82
export const CARD_SDK_URL = `${CARD_SDK_ORIGIN}/js/v2`;                 // 83
export const CARD_API_ORIGIN = 'https://api.mercadopago.com';           // 95
export const CARD_FIELDS_ORIGIN = 'https://secure-fields.mercadopago.com'; // 127
export const CARD_ASSETS_ORIGIN = 'https://api-static.mercadopago.com'; // 128
export const CARD_DEVICE_ORIGIN = 'https://www.mercadolibre.com';       // 162
export const CARD_SDK_TIMEOUT_MS = 12_000;                              // 165
export const CARD_OPERATION_TIMEOUT_MS = 12_000;                        // 168
export const SECURE_FIELD_IDS = Object.freeze({ cardNumber: 'card-secure-number', expirationDate: 'card-secure-expiry', securityCode: 'card-secure-cvc' }); // 201-205
export type SecureFieldKind = keyof typeof SECURE_FIELD_IDS;            // 207
export type CardSdkField = { mount(containerId: string); unmount?(); on?(event: string, handler: (payload: { bin?: string|null }|null) => void) }; // 221-233
export type CardSdkFields = { create(kind, options?): CardSdkField; createCardToken(input: Record<string,string>): Promise<{id?: string|null}|null> }; // 235-248
export type CardSdk = { fields: CardSdkFields; getPaymentMethods(input: {bin}): Promise<{ results?: {id?, issuer?: {id?}}[] }|null> }; // 250-261
export type CardSdkConstructor = new (publicKey: string, options?: { locale?; advancedFraudPrevention?; trackingDisabled? }) => CardSdk; // 273-282
export type CardSdkHost = { document; global; timeoutMs? };            // 294-301
export function loadCardSdk(host?): Promise<CardSdkConstructor>         // 336-373 (single in-flight promise; failure clears cache; rejects 'card_sdk_unreachable'|'card_sdk_timeout'|'card_sdk_incomplete')
export function prefetchCardSdk(host?): void                             // 376-382
export function createCardSdk(Sdk, publicKey, locale = 'pt-BR'): CardSdk // 398-466 — new Sdk(publicKey, { locale, advancedFraudPrevention: true, trackingDisabled: true })
export type SecureFieldsHandle = { bin(): string|null; destroy(): void }; // 468-475
export function mountSecureFields(sdk, placeholders?, onBin?: (bin: string|null) => void): SecureFieldsHandle|null // 490-543; creates cardNumber, expirationDate, securityCode in that order; mounts by SECURE_FIELD_IDS; listens ONLY 'binChange' on cardNumber; bin accepted iff /^\d{6,8}$/; any failure unmounts all and returns null
export type SealFailureReason = 'sdk'|'fields'|'brand'|'tokenize'|'timeout'; // 545
export type SealResult = { ok: true; sealed: SealedCard } | { ok: false; reason: SealFailureReason }; // 547-549
export type ResolvedPaymentMethod = { paymentMethodId: string; issuerId: string|null }; // 551-554
export async function resolvePaymentMethod(sdk, bin): Promise<ResolvedPaymentMethod|null> // 573-582 (never throws)
export async function prepareCardPayment(input: { sdk; fields: CardHolderFields; installments; bin; payerEmail? }): Promise<SealResult> // 631-694
export async function esperarPerfilDeDispositivo(tetoMs = 1_500, passoMs = 100, agora = Date.now): Promise<string|null> // 770-782
```

`prepareCardPayment` order (money-relevant): `queryPaymentMethod(sdk, bin)` FIRST (631–655) → `sdk.fields.createCardToken({ cardholderName: holder.trim().replace(/\s+/g,' '), identificationType: 'CPF', identificationNumber: taxDigits })` (660–669) → `id = token.id.trim()`; empty ⇒ `{ok:false, reason:'tokenize'}` (676–680) → `deviceId: await esperarPerfilDeDispositivo()` (691) which reads `window.MP_DEVICE_SESSION_ID ?? window.MELI_SESSION_ID?.meli_session_id` and accepts `/^[A-Za-z0-9_.-]{8,512}$/` (784–808).

### 2.4 `apps/menu/src/state/card-form.ts`

```ts
export function cardDigits(value): string                       // 34
export function maskTaxId(value): string                        // 38  ("111.444.777-35")
export function isValidTaxId(value): boolean                    // 59  (11 digits, check digits, rejects repeated)
export function isValidHolder(value): boolean                   // 101 (>=5 chars and a space, OR one of MP_TEST_HOLDER_NAMES APRO/CONT/OTHE/CALL/FUND/SECU/EXPI/FORM)
export function isValidEmail(value): boolean                    // 129 (loose; <=120)
export type CardHolderFields = { holder: string; taxId: string; email: string }; // 143-153
export type CardHolderField = keyof CardHolderFields;           // 155
export const EMPTY_CARD_HOLDER_FIELDS: CardHolderFields;        // 157
export function ehAmbienteDeTeste(publicKey): boolean           // 185 (startsWith 'TEST-')
export function holderFieldError(fields, publicKey = ''): { field; message }|null // 189-243 (first invalid in screen order holder→taxId→email; test env only requires non-empty holder)
export type Installment = { count; amountCents; totalCents };   // 245-251
export function installmentPlan(totalCents, policy): Installment[] // 270-291 (no interest; count>1 dropped when base < minInstallmentCents)
export function coerceInstallments(chosen, plan): number         // 294-299
```

### 2.5 `apps/menu/src/state/checkout-failure.ts`

`CHECKOUT_FAILURE_CODES` (29–45) incl. `payment: 'PUBLIC_PAYMENT_METHOD_UNAVAILABLE'`, `paymentAccount: 'PUBLIC_ORDER_PAYMENT_ACCOUNT_MISMATCH'`, `cardMethodUnresolved: 'PUBLIC_ORDER_CARD_METHOD_UNRESOLVED'`, `storeUnavailable: 'PUBLIC_STORE_UNAVAILABLE'`; `hasServerVerdict(error)` (62–69); `describeCheckoutFailure(error, { delivering, hasActiveOrder }): { title; hint? }|null` (93–213): returns `null` for transport failures (App's `unknown` block speaks), `CARD_CHALLENGE_CODE` → `t.errors.cardChallenge/Hint` (107), `CARD_DECLINED_CODE` → `t.errors.cardDeclined/Hint` (113), account mismatch (115), method unresolved (120).

### 2.6 `apps/menu/src/state/public-order-transaction.ts`

Types `TransactionResult`, `ReplayOrderTransaction`, `ConfirmedOrderTransaction`, `RejectedOrderTransaction`, `PublicOrderTransaction`, `StoredOrderState` (11–159); `ORDER_PREPARED_TTL_MS = 30 min` (88), `ORDER_RECOVERY_TTL_MS = 7 d` (90), `ORDER_SNAPSHOT_MAX_AGE_MS = 30 d` (118), `MAX_ACTIVE_CONFIRMED_ORDERS = 3` (168); storage keys `shop:public-order:v3:${slug}` (139–141) and legacy `shop:public-order:v2:${slug}` (144–146); lock names `shop:public-order:${slug}` (Web Locks, 865) and lease `shop:public-order-lock:v1:${slug}` (799); functions `canonicalJson` 179, `sha256Hex` 211, `createOrderTransaction(buildPayload, {id, now?})` 219, `readOrderState` 456, `readOrderTransaction` 551, `readConfirmedOrders` 560, `verifyOrderTransaction` 568, `writeOrderTransaction` 601, `forgetOrderTransaction` 645, `settleConfirmedOrder` 664, `markAttempt` 682, `markUnknown` 698, `markConfirmed` 714 (allowlist `trackingToken,status,totalCents[,scheduledFor]` — never `payment`/`chargeId`/`qrCodeText`), `markRejected` 743, `withOrderSubmissionLock(slug, action)` 851.

### 2.7 `apps/menu/src/components/CardPaymentForm.tsx`

```ts
export type CardFormHandle = { seal(): Promise<SealedCard | null> };   // 59-67
export function CardPaymentForm({ policy: OnlineCardPolicy; totalCents: number; currency: string; locale: string; disabled?: boolean; ref?: React.Ref<CardFormHandle> }) // 71-85
```
Internal phases `'idle'|'loading'|'preparing'|'approved'` (69). Mount effect (148–200) deps `[policy.publicKey, locale]`: `loadCardSdk()` → `createCardSdk(Sdk, policy.publicKey, locale)` → `mountSecureFields(sdk, { cardNumber: '', expirationDate: 'MM/AA', securityCode: '' }, onBin)` where `onBin` calls `resolvePaymentMethod(sdk, bin)` and `setBrand(pm?.paymentMethodId ?? null)` with a sequence guard; cleanup destroys fields. `seal()` (224–283): `holderFieldError(fields, policy.publicKey)` → focus invalid input and return `null`; else `setPhase('preparing')`, `prepareCardPayment({ sdk, fields, installments: chosen, bin: secure.bin(), payerEmail: fields.email.trim() || null })`; on failure `setFailure(reason)` and return `null`; on success `setPhase('approved')` and return `sealed`.

### 2.8 `apps/menu/src/components/PaymentSelector.tsx`

```ts
export function PaymentSelector({ value: PaymentIntent|null; onChange(intent); pickup: boolean; online: PaymentPolicy; currency; locale; disabled?; expansion?: ReactNode; expansionError?: boolean }) // 22-159
export function CashChangeField({ totalCents; maxChangeCents; currency; locale; needsChange: boolean|null; tendered: string; onNeedsChange(needs); onTendered(value); error: string|null; disabled? }) // 171-260
```
`options = paymentCardsFor(online, pickup)` (58); unavailable list = `paymentCardsFor({...online, mandatory:false})` minus live (67–71).

### 2.9 `apps/menu/src/screens/CheckoutScreen.tsx` (payment part)

Props: `onSubmit(form: { name; phone; note; trap; scheduledFor: string|null; privacyNoticeVersion: string|null; payment: { intent: PaymentIntent; tenderedCents: number|null; note: string; card?: SealedCard|null } }): Promise<void>` (215–239). Draft fields `intent`, `needsChange`, `tendered`, `cashChangeContext` (273–290, 565–589). `online = paymentPolicy(store?.onlinePayment, store?.onDeliveryPayment, totalCents)` (553–557); `effectiveIntent = coerceIntent(intent, online)` (558–561); `maxChangeCents = changeLimitFor(store, fulfillment)` (564); `changeError = validateChange({...})` from `state/checkout-rules.ts` (601–609); `cardRef` (600).

### 2.10 `apps/menu/src/screens/DoneScreen.tsx` (payment part)

Exports besides the component (executed by tests): `stopsTracking(step, paymentStatus): boolean` (192–203), `awaitingPaymentCopy(method: 'PIX'|'CARD'|null, hasCharge): {title; body}` (206–220), `paymentNoteFor({ onlineMethod; paymentStatus; failed; hasCharge; codeExpired; awaitingOnlinePayment }): string|null` (237–292). Props (294–360): `slug, store, token, initialStep, initialTotalCents, fulfillment, paymentLabel, charge: OnlineCharge|null (as chargeDaSessao), cardChallenge: CardChallenge|null, scheduledFor?, awaitingOnlinePayment: boolean, onlineMethod?: 'PIX'|'CARD'|null, newOrderBlocked, onTrackingConfirmed(token), onOrderSettled(token), onNewOrder, onViewMenu`. Constants `MAX_TRACK_FAILURES = 3` (51), `TRACK_INTERVAL_MS = 25_000` (52).

### 2.11 `public/3ds.js` + `3ds.html`

`3ds.html` meta CSP (37–40): `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; frame-src https:; form-action https:; base-uri 'none'; object-src 'none'`; `<iframe id="alvo" name="desafio" hidden>` (70), `<p id="aviso" role="alert" hidden>` (71). `3ds.js`: prefix `mawall.3ds.` (77); key must match `/^[0-9a-f]{32}$/` (118); fragment wiped with `replaceState` (128); record read AND removed before use (135–139); `exp` must be a number in the future (158); `u` must be `https:` (170); `<form method=POST action=u target="desafio">` with hidden `creq` input when `c` non-empty (178–192); `alvo.hidden=false; form.submit()` (195–196). Same refusal sentence for every failure ("Nao foi possivel abrir a confirmacao do seu banco. Volte para a pagina do pedido e toque em confirmar de novo.").

### 2.12 CSP (`vite.config.ts` 445–478) — exact policy

```
default-src 'self';
script-src 'self' https://sdk.mercadopago.com;
style-src 'self' 'unsafe-inline';
img-src 'self' data: https:;
media-src 'self' https:;
font-src 'self' data:;
connect-src 'self' https://sdk.mercadopago.com https://api.mercadopago.com https://secure-fields.mercadopago.com https://api-static.mercadopago.com https://www.mercadolibre.com [+ origin(VITE_API_URL)];
frame-src https://sdk.mercadopago.com https://secure-fields.mercadopago.com https://api-static.mercadopago.com https://www.mercadolibre.com;
base-uri 'none'; form-action 'none'; object-src 'none'
```
`serve.mjs:775-824` rewrites `script-src 'self' https://sdk.mercadopago.com` (exact string `BUILT_SCRIPT_SRC`, 764) into `script-src 'nonce-<n>' 'self' https://sdk.mercadopago.com https://www.mercadopago.com` and appends `<script src="https://www.mercadopago.com/v2/security.js" view="checkout" output="deviceId" nonce="<n>" async>` before `</head>`. HTTP headers `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'` (849–854). `card-tokenization.test.ts:1034-1169` compares these origins byte-for-byte against `vite.config.ts` and `scripts/lib/hermetic-vite-build.mjs` (`MENU_CARD_SDK_ORIGIN` 116, `MENU_CARD_API_ORIGIN` 117, `MENU_CARD_FIELDS_ORIGIN` 135, `MENU_CARD_ASSETS_ORIGIN` 136, `MENU_CARD_FRAME_ORIGINS` 137–140, `MENU_CARD_DEVICE_ORIGIN` 153; frame-src order must match). Consequence: **a redesign cannot add any external image/font/script/frame origin** without touching the frozen CSP (and the hermetic mirror, and the release candidate). Brand logos must be inline SVG (as `BrandStrip` already does, `CardPaymentForm.tsx:560-621`).

---

## 3. Call sequences (who calls what, in what order, with what state)

### 3.a Pix online: place order → charge → QR → polling → paid → release

**Storefront**
1. `GET /public/v1/s/:slug` (`api.store`) → `Store.onlinePayment = { pix, prepaymentRequired, unavailable, requiredAboveCents, card }` built at `public-store.controller.ts:545-608` (`resolveOnlinePixMode({ releaseEnabled: release.PUBLIC_PIX_ONLINE, branchMode, accountReady: pixRegistry.availableFor(scope) })`), `onDeliveryPayment` 631–660.
2. `CheckoutScreen` computes `online = paymentPolicy(...)` (553) and renders `PaymentSelector` (1673) with `value={effectiveIntent}`; PIX_ONLINE card shows `t.payment.pixOnline` ("Pix") / hint; when selected the expansion is `<p className="shop-pay__note">{t.payment.pixOnlineExpanded}</p>` (1746–1749). CTA reads `t.checkout.submitPay` and `paymentTimingNote('PIX_ONLINE') = t.checkout.pixTiming` (1031–1034, 1057).
3. Submit (692–782): `submitBlock` → `effectiveIntent !== null` → `parsedTendered` only when cash → `setSending(true)` → (no card) → `onSubmit({ …, payment: { intent: 'PIX_ONLINE', tenderedCents: null, note: '', card: null } })`.
4. `App.submit` (1467–1705) under `withOrderSubmissionLock(slug)`: if a stored replay exists → `sendFrozen(stored)`; else refresh store/menu/status, concordance check `(intent==='CARD_ONLINE') !== (card!==null)` → 400 (1634–1639), `createOrderTransaction(buildPayload, { id: newClientRequestId() })` (payload keys: `clientRequestId, customerName, customerPhone, note?, fulfillment, quoteToken?, paymentIntent, cashTenderedCents, paymentIntentNote?, website?, scheduledFor?, privacyNoticeVersion?, elapsedMs, items[]`), `writeOrderTransaction(slug, frozen)` else `ShopError(SHOP_REFUSED, t.errors.storageRequired)`, `setTransactionState('sending')`, `sendFrozen(frozen, sealedCard=null)`.
5. `sendFrozen` (1315–1409): `attempted = markAttempt(frozen)`; `writeOrderTransaction(slug, attempted)` **must succeed before any network** (contract test); `api.placeOrderSnapshot(slug, attempted.snapshot, attempted.key, sealedCard)` = `POST /s/:slug/orders` with `Idempotency-Key = clientRequestId`; `totalCents <= 0` ⇒ `markRejected(... 'opaque_zero_total')` + `ShopError(SHOP_REFUSED, t.errors.notPlaced)`; success ⇒ `markConfirmed` + `writeOrderTransaction` + `completePlacement(result, submittedPayload)`; catch: no server verdict & (status 0 | ≥500 | malformed | unavailable) ⇒ `markUnknown` + state `'unknown'`; otherwise `markRejected(status, code)`; rethrow.
6. `completePlacement` (1272–1292) → `setPlaced({ token, status, totalCents, paymentIntent, fulfillment, charge: submittedPayload ? (result.payment ?? null) : null, cardChallenge: submittedPayload ? (result.cardChallenge ?? null) : null, scheduledFor })`; clears cart/draft/quote/coupon. The QR lives ONLY in memory (`placed.charge`), never in `localStorage` (allowlist in `markConfirmed`).
7. `DoneScreen` (1788–1806) receives `charge={placed?.charge ?? null}`, `awaitingOnlinePayment`, `onlineMethod`. State: `paymentStatus` starts `'PENDING'` when `awaitingOnlinePayment` (426–428); `awaitingPayment` starts `awaitingOnlinePayment` (434); `charge` seeded from prop (450–454).
8. Polling (489–631): `startSerialPolling(ask, () => min(120_000, 25_000 * 2**failures))` — immediate first `api.track(slug, token, {signal})`; on success `setPaymentStatus(result.paymentStatus)` (547), `setAwaitingPayment(result.awaitingPayment ?? false)` (553), `if (result.paymentAction !== undefined) setCharge(result.paymentAction)` (564), `onTrackingConfirmed(token)`, `settlesActiveOrder(next)` ⇒ `onOrderSettled(token)`; on 404 `setTrackError('gone')`; after 3 failures `'stale'`. Loop stops when `!online || !visible || stopsTracking(step, paymentStatus) || trackError`. `stopsTracking` returns false while `REFUND_PENDING` or (bad ending && PAID) or `PENDING`.
9. Pix clock (644–680): `secondsLeft` computed from `charge.expiresAt` against `serverClock` (serverNow + monotonic); announcements at 300/60/0 s.
10. Pix block render (1089–1191): `<div className={paymentStatus==='PAID' ? 'shop-pix is-paid' : 'shop-pix'} role="note">`; `<PaidSeal/>` iff PAID; title `t.track.payTitle` (PIX) / `payCardTitle` (CARD) / `payUnknownTitle`; `paymentNote !== null ? <div>{paymentNote}</div> : charge ? (<div>{t.track.payHowTo}</div> <code className="shop-pix__code">{charge.qrCodeText}</code> <button className="shop-btn shop-btn--primary" onClick=copyText(charge.qrCodeText)→showToast('ok', t.track.payCopied) | setCopyError('pix')> <Icon name="copy"/>{t.track.payCopy}</button> [copyError alert `t.track.payCopyFailed`] [img `.shop-pix__qr` src=qrCodeImageUrl alt=t.track.payQrAlt 256×256 referrerPolicy no-referrer] [`.shop-pix__clock` `t.track.payExpiresIn(formatCountdown(secondsLeft))`])`.
11. Paid ⇒ `paymentNoteFor` returns `t.track.payPaid` (PIX) / `payCardApproved` (CARD) ⇒ code replaced by phrase; header chip `t.track.paidChipPix|paidChipCard|paidChip` (996–1003).

**Backend**
12. `POST /public/v1/s/:slug/orders` (`public-store.controller.ts:995`): `key === dto.clientRequestId` else `idempotencyKeyMismatch()`; `StoreAccountGate.assertAcceptsNewOrders(tenantId,'ORDER')` (409 `PUBLIC_STORE_UNAVAILABLE`); `onlinePayment = PIX_ONLINE || CARD_ONLINE` ⇒ `attempts.assertWithinAttempts(store, ip)`; captcha `strict: onlinePayment`; `runCriticalPublicCommand(idempotency, store, { key, request: canonicalIdempotencyRequest(dto), receiptVersion: 2, executePrecondition: release checks (PUBLIC_PIX_ONLINE / PUBLIC_VOUCHER_ON_DELIVERY / PUBLIC_CARD_ONLINE ⇒ `paymentMethodUnavailable(...)`), handler: orders.create(store, dto, ip) })`.
13. `PublicOrderService.create` (665): `resolvePaymentIntent(dto, totalCents, limits)` (`payment-intent.ts`) refuses PIX_ONLINE when `!onlinePixEnabled`, CARD_ONLINE when `!onlineCardEnabled`, on-delivery forms switched off, voucher not credentialed; computes cash change; `exigePrePagamento = PUBLIC_PIX_ONLINE && mode===REQUIRED && total > prepayAboveCents` and `pagaAntes` (1116–1136) ⇒ 400 "Pedidos deste valor precisam ser pagos na hora do pedido." when violated; ticket created with `releasedToStoreAt: retidoAtePagar ? null : agora` where `retidoAtePagar = pagaAntes` (1199, 1276); `pixChargeId = reservarPrePagamento(...)` → `charges.reserveTicketPixCharge({tenantId, branchId, ticketId, amountCents: ticket.totalCents})` (1455, 1943–1962) — DB only; receipt via `withReceiptIdentity({trackingToken, status, totalCents, scheduledFor?}, ticket.id, false, cardChargeId, pixChargeId)` (1463–1472).
14. Phase 2, after commit: `orders.cobrarCartaoSeNecessario(store, receipt, dto, ip)` (no-op without card charge) then `orders.emitirPixSeNecessario(store, cobrado)` (1173–1178) → `charges.issueTicketPixChargeQr({tenantId, branchId, chargeId})` → `PixOnlineProviderRegistry.for(scope)` → `MercadoPagoPixClient.createPixCharge` = `POST https://api.mercadopago.com/v1/payments` with `payment_method_id: 'pix'`, `date_of_expiration`, `external_reference = charge.id`, `X-Idempotency-Key` (`mercadopago.client.ts:234-295`); QR read from `point_of_interaction.transaction_data.qr_code` / `qr_code_base64`; `receipt.payment = { chargeId, qrCodeText, qrCodeImageUrl, expiresAt }` (2011–2019). Provider failure ⇒ receipt returned WITHOUT `payment` (ticket & charge stay retained; replay converges by `chargeId`). `PaymentAccountMismatchError` ⇒ `rejectPaymentCreation` ⇒ 422 `PUBLIC_ORDER_PAYMENT_ACCOUNT_MISMATCH`.
15. Settlement: (a) webhook `POST /payments/webhooks/mercadopago?data.id=&type=payment` (HMAC over `data.id`/request-id/ts) → `charges.settleFromWebhook(id, 'mercadopago')` → `settleIfPaid(charge, {viaWebhook:true})` → `provider.consultCharge(providerChargeId)` (`GET /v1/payments/{id}`) → PAID → `publicOrderRelease.releaseAfterPayment({tenantId, branchId, ticketId})` (`payment-charges.service.ts:4515`); failure ⇒ `RETRY` ⇒ 503 so MP redelivers. (b) Sweep job `public-order.expire` → `PublicOrderExpiryService.reconcileStuckPublicOrderCharges` (both rails, 60 s grace) → `PUBLIC_ORDER_CHARGE_RECONCILER.reconcilePublicOrderCharge` → `PaymentChargesService.reconcilePublicOrderCharge` (finds charges without `providerChargeId` via `findChargeByReference(external_reference)`) → `releaseStrandedPaid` → `expireDue` (order fixed at `public-order-expiry.service.ts:150-153`). (c) Job `payment.reconcile` (5 min) → `reconcileStuckCharges({scope:'SYSTEM_SWEEP'})` + `RefundIntentService.processDue`.
16. Release: `PublicOrderReleaseHub.releaseAfterPayment` → bound `PublicOrderInboxService` (registered via `PUBLIC_ORDER_RELEASE` `useExisting`, `public-store.module.ts:131`) → ticket enters inbox, auto-accept etc. Errors are logged, never propagated.
17. Tracking `GET /s/:slug/t/:token` (1188): loads `paymentCharge` only for PIX_ONLINE/CARD_ONLINE tickets (1324–1341) and the `refundIntent` (1354); `projectPublicTracking` emits `paymentStatus = publicPaymentStatus(charge, refundIntent)` (487–518: PAID/SETTLED→'PAID'; PENDING→'PENDING'; CANCELLED→ paidAt?'REFUNDED':'EXPIRED'; with refundIntent SUCCEEDED/REFUNDED→'REFUNDED', NOT_CAPTURED→'EXPIRED', else paid?'REFUND_PENDING':'PENDING'), `awaitingPayment`, `paymentAction` only while `PENDING_REVIEW && releasedToStoreAt===null && charge.status===PENDING && qrText && expiresAt > serverNow` (428–440).
18. Refund pending: rejection/expiry/cancel of a paid ticket opens `RefundIntent` (`refund-intent.service.ts` `createForPublicOrderWithin` 305 / `createForPublicOrderTicket` 371); `processDue` (891) calls `provider.refundPixCharge` (`POST /v1/payments/{id}/refunds`); storefront shows `t.track.payRefundPending` until `REFUNDED`.

### 3.b Card online

**Mount (secure fields)**
1. Card offered iff `onlineCardPolicy(store.onlinePayment.card).offered` — server side `resolveOnlineCardPolicy({ releaseEnabled: release.PUBLIC_CARD_ONLINE, branch: { acceptsOnlineCard, maxInstallments, minInstallmentCents }, account: { provider, publicKey } })` (`online-card-policy.ts:149-200`; `publicKeyFor` from `mercadopago-card.registry.ts:145`). `PUBLIC_CARD_ONLINE` safeDefault `false` (`release-capabilities.ts:15,393`).
2. Selecting CARD_ONLINE: `PaymentSelector.onChange` → `setIntent`, clears change fields, `prefetchCardForm()` (`CheckoutScreen.tsx:1675-1690`). Expansion = `<Suspense fallback={skeleton}><CardPaymentForm ref={cardRef} policy={online.card} totalCents currency locale disabled={locked}/></Suspense>` (1716–1745).
3. `CardPaymentForm` mount effect (148–200): `loadCardSdk()` injects `<script src="https://sdk.mercadopago.com/js/v2" async>` (or reuses existing) with 12 s timeout → `createCardSdk(Sdk, policy.publicKey, locale)` → `mountSecureFields(sdk, placeholders, onBin)`:
   - `sdk.fields.create('cardNumber', {placeholder:''}).mount('card-secure-number')` → iframe (provider preflights `https://secure-fields.mercadopago.com/` then `https://api-static.mercadopago.com/secure-fields`, then sets iframe `src` to whichever answered).
   - `sdk.fields.create('expirationDate', {placeholder:'MM/AA'}).mount('card-secure-expiry')` → iframe.
   - `sdk.fields.create('securityCode', {placeholder:''}).mount('card-secure-cvc')` → iframe.
   - **Only** `cardNumber.on('binChange', ({bin}) => …)` is wired. Payload `bin` validated `/^\d{6,8}$/`; `onBin(bin)` → `resolvePaymentMethod(sdk, bin)` = `sdk.getPaymentMethods({bin})` (network to `api.mercadopago.com`) → `setBrand(paymentMethodId)` e.g. `visa|master|amex|elo|hipercard`. `BrandStrip active={brand}` lights the logo (318, 560–621) and a `role="status"` line reads `tc.brandDetected(BRAND_LABEL[brand] ?? brand)` (325–329).
   - Any `create/mount` throw ⇒ all unmounted, `setFailure('fields')`, phase idle. Loader rejection ⇒ `setFailure('sdk')`.
   - `security.js` (injected by `serve.mjs`, not the build) publishes `window.MP_DEVICE_SESSION_ID`; the SDK's own `advancedFraudPrevention: true` also adds `device.meli.session_id` inside the token (documented in `card-tokenization.ts:405-466`; an inline `<script>` blocked by CSP is expected console noise).
4. Our inputs: holder `<input autoComplete="cc-name" autoCapitalize="characters">` (366–378), CPF `<input inputMode="numeric" autoComplete="off">` masked by `maskTaxId` (388–403), email `<input type="email" inputMode="email" autoComplete="email">` optional (426–443), installments `<select>` only when `installmentPlan(totalCents, policy).length > 1` (458–488) with options `tc.installmentsSingle(money)` / `tc.installmentsOption(n, each, total)` and hint `tc.installmentsFloor(min)` when `minInstallmentCents > 0`. `coerceInstallments` re-clamps when total changes (127–129).

**Tokenization / sealing (on submit)**
5. `CheckoutScreen.submit` (692–782): all non-card blocks first; `setSending(true)` locks the whole form (`locked = sending || …`); `if (isCardOnline) { if (!cardRef.current) setError(t.payment.cardNotReady); sealedCard = await cardRef.current.seal(); if (!sealedCard) return; }` (731–738) — the form already painted the error and moved focus; `finally setSending(false)`.
6. `seal()` (224–283): `holderFieldError` → `prepareCardPayment` → bandeira (`getPaymentMethods`) THEN `createCardToken({ cardholderName, identificationType:'CPF', identificationNumber })` (`POST api.mercadopago.com/v1/card_tokens?public_key=…` by the SDK) THEN `esperarPerfilDeDispositivo()` (≤1.5 s) ⇒ `SealedCard`. Phase `'approved'` shows `tc.statusApproved` **only while `disabled`** (502–513; regex-locked text). Failure reasons → `tc.errorSdk|errorFields|errorBrand|errorTimeout|errorTokenize` + hints in a `role="alert"` `.shop-cardpay__failure` (515–540).
7. `onSubmit({... payment: { intent:'CARD_ONLINE', tenderedCents:null, note:'', card: sealedCard }})` → `App.submit` → `sendFrozen(frozen, sealedCard)` → `api.placeOrderSnapshot(slug, snapshot, key, sealedCard)` → body = `{"card":{token,installments,paymentMethodId,issuerId,payerEmail,payerDocument,deviceId},<frozen snapshot bytes>}`. The card is **never** in the frozen snapshot / `localStorage`.

**Backend**
8. DTO `PublicOrderCardDto` (`create-public-order.dto.ts:84-207`): `token /^[A-Za-z0-9_-]{16,128}$/`, `installments 1..12`, `paymentMethodId /^[a-z0-9_]{2,32}$/`, `issuerId? /^[0-9]{1,16}$/`, `payerEmail? @IsEmail @MaxLength(120)`, `payerDocument? /^[0-9]{11}$/`, `deviceId? /^[A-Za-z0-9_.-]{8,512}$/`; `card` is `@IsOptional @ValidateNested` (365–369). `canonicalIdempotencyRequest` strips `captchaToken`/`elapsedMs` (and by comment the one-use card blob is not part of identity).
9. Phase 1 `create`: `querCartao && !dto.card` ⇒ 400 "Informe os dados do cartão para pagar pelo link"; `!querCartao && dto.card` ⇒ 400 "Este pedido não foi enviado como pagamento com cartão" (1090–1100); `assertParcelamentoPermitido(installments, total, {maxInstallments, minInstallmentCents})` (1101–1105); `cardChargeId = charges.reserveTicketCardCharge({tenantId, branchId, ticketId, amountCents, installments}).chargeId` (1427–1437) — resolves `CardOnlineProviderRegistry.for(scope)` (throws typed `CardOnlineProviderUnavailableError` before any write) but does no network; ticket retained (`releasedToStoreAt: null`).
10. Phase 2 `cobrarCartaoSeNecessario` (2201–2431): if replay WITHOUT `dto.card` → `assertTicketPaymentNotRefused` then return receipt unchanged (no re-charge; §retry). Else `charges.chargeReservedCard({ tenantId, branchId, chargeId, cardToken: dto.card.token, paymentMethodId, issuerId, payerEmail, payerDocument, buyerName: dto.customerName, buyerPhone: dto.customerPhone, buyerIp: sourceIp, statementDescriptor: store.name, deviceId, items, description })` → `MercadoPagoCardClient.createCardCharge` = `POST /v1/payments` (447–512) body `{ transaction_amount, token, installments, payment_method_id, issuer_id?, description, external_reference: charge.id, capture: true, three_d_secure_mode: 'optional', notification_url, payer: { email, identification?: { type:'CPF', number } }, statement_descriptor?, additional_info? }`, headers `X-Idempotency-Key`, `X-meli-session-id: deviceId` (only when present). Outcome (802–810): `status==='rejected'` ⇒ DECLINED; `approved`+`accredited` ⇒ AUTHORIZED; `three_ds_info.external_resource_url` present ⇒ CHALLENGE; else IN_PROCESS.
11. Results mapped by `chargeReservedCard` to `outcome: 'paid' | 'challenge' | 'declined' | 'unknown'`:
    - `paid` ⇒ `releaseAfterPayment` (2963) then `inbox.aceitarAutomaticamente` unless scheduled (2311–2319); HTTP 202 receipt.
    - `challenge` ⇒ receipt `+ cardChallenge: { url: externalResourceUrl, creq }` (2393–2396); charge stays PENDING with `providerChargeId`; ticket alive and retained; settlement later via webhook/sweep; non-completion ends in expiry + refund intent.
    - `declined` ⇒ `inbox.recusarPorCartaoNaoAutorizado`, then `HttpException({ code: 'PUBLIC_ORDER_CARD_DECLINED', message: customerMessage }, 402)` (2418–2425). `customerMessage` comes from `CARD_DECLINE_MESSAGES[declineReason]` (`CardDeclineReason` = INSUFFICIENT_FUNDS|CARD_DATA|AUTHENTICATION|ANTIFRAUD|ISSUER_UNAVAILABLE|CALL_ISSUER|GENERIC).
    - `PaymentAccountMismatchError` (MP cause 2034) / `PaymentMethodUnresolvedError` (2131) ⇒ `rejectPaymentCreation` ⇒ 422 `PUBLIC_ORDER_PAYMENT_ACCOUNT_MISMATCH` / `PUBLIC_ORDER_CARD_METHOD_UNRESOLVED` (2433–2477).
    - `unknown` (provider exception) ⇒ receipt returned; charge PENDING without `providerChargeId`; sweep finds it via `findChargeByReference`.
    - Legacy 402 `PUBLIC_ORDER_CARD_CHALLENGE_REQUIRED` is still mapped on the client (`checkout-failure.ts:107`) for older APIs; the current API does NOT emit it (challenge travels in the 202 body).

**3DS challenge (client)**
12. `completePlacement` stores `cardChallenge` only from the live send (`submittedPayload` guard, 1288). `DoneScreen` renders (1201–1257): `<div className="shop-note is-action" role="alert"><strong>{t.track.challengeTitle}</strong><p>{t.track.challengeBody}</p><button type="button" className="shop-btn" onClick=…>{t.track.challengeAction}</button></div>`. onClick: `chave = 32 hex from crypto.getRandomValues(16 bytes)`; `localStorage.setItem(\`mawall.3ds.${chave}\`, JSON.stringify({ u: cardChallenge.url, c: cardChallenge.creq ?? null, exp: Date.now() + 600_000 }))`; `window.open(\`/3ds.html#k=${chave}\`, '_blank')`. Never auto-opens (popup blockers). `3ds.js` consumes the record once and POSTs `creq` to the issuer inside `<iframe name="desafio">`. The tracking tab keeps polling; `paymentNoteFor(CARD, PENDING)` = `t.track.payCardPending` ("Estamos confirmando o pagamento com o banco. Não é preciso pagar de novo."); when the issuer/MP capture completes, webhook/sweep settle → `paymentStatus 'PAID'` → seal + `t.track.payCardApproved`.

**Decline handling (client)**
13. `sendFrozen` catch: 402 with body `code` ⇒ `hasServerVerdict` true ⇒ `markRejected(attempted, 402, 'PUBLIC_ORDER_CARD_DECLINED')` (active command erased, key free) ⇒ rethrow ⇒ `CheckoutScreen.submit` catch ⇒ `describeCheckoutFailure` ⇒ `{ title: t.errors.cardDeclined, hint: t.errors.cardDeclinedHint }` ("O pagamento não foi aprovado." / "Nada foi cobrado. Confira os dados, tente outro cartão ou escolha outra forma de pagamento."). `finally setSending(false)` unlocks; `CardPaymentForm` stays mounted (fields intact, no remount — asserted by `card-payment-form.behavior.test.ts`), the `statusApproved` line disappears because `disabled` is false; next `seal()` issues a NEW token (single-use).

**Retry / idempotency**
14. Same `clientRequestId` = `Idempotency-Key` for every attempt of one frozen command; unknown outcome (timeout/5xx without code) ⇒ `state 'unknown'` ⇒ UI shows the `.shop-error button` recovery block ⇒ `recoverOrder` → `sendFrozen(saved)` **without** `sealedCard` (token is single-use, never persisted). Server replay: idempotency kernel returns the same receipt; `cobrarCartaoSeNecessario` with no `dto.card` returns the receipt (if the first POST charged, tracking shows PAID; if not, ticket waits, then expires). Locked by `scripts/check-menu-payment-recovery.mjs` (`retryHadCardToken === false`, `firstHadCardToken === true` for card).

**Refund pending**
15. Same as Pix §3.a-18 but the client copy is rail-aware: CARD ⇒ `payRefundPending` while pending, `payRefundedCard` when done ("O valor foi estornado no cartão…fatura"); reopened link (`onlineMethod === null`) ⇒ `payRefundedUnknown`.

### 3.c On-delivery intents — request fields

All go through the same `PlaceOrderPayload` (frozen snapshot) with **no `card`**:

| Intent | Extra request fields | Server rule (`payment-intent.ts`) | Client copy |
|---|---|---|---|
| `CASH_ON_DELIVERY` | `cashTenderedCents?: number|null` (null/absent = exact amount; `1..MAX_MONEY_INPUT_CENTS`); `paymentIntentNote?` (always `""` → omitted today) | must be ≥ total; change ≤ `publicCashChangeLimit(settings, fulfillment)` (PICKUP without `allowOverpayment` ⇒ 0); refused if `cashOnDeliveryEnabled === false` | `CashChangeField` (radios `name="cash-change"`, decimal input), `t.payment.changeBack/changeCap/exactOnly`, errors from `state/checkout-rules.ts validateChange` |
| `CARD_ON_DELIVERY` | none | refused if `cardOnDeliveryEnabled === false` | label `t.payment.card` / `cardPickup` |
| `PIX_ON_DELIVERY` | none | refused if `pixOnDeliveryEnabled === false` | `t.payment.pix` / `pixPickup` |
| `VOUCHER_ON_DELIVERY` | none | refused unless `voucherEnabled` (branch `publicOrderAcceptsVoucher` && `PUBLIC_VOUCHER_ON_DELIVERY`) | `t.payment.voucher`, placed label `voucherPlaced` |

`cashTenderedCents` is dropped server-side for any non-cash intent. `tenderedCents` on the client is `parseMoney(tendered, store, {minCents:0, maxCents: MAX_MONEY_INPUT_CENTS, allowNegative:false}).cents` only when `isCash && needsChange` (702–713).

---

## 4. Re-skin map and invariants

### 4.1 Files that must NOT be edited at all
`apps/menu/src/api.ts` (payment slice), `state/online-payment.ts`, `state/card-tokenization.ts`, `state/card-form.ts`, `state/checkout-failure.ts`, `state/public-order-transaction.ts`, `state/checkout-rules.ts` (change validation), `state/serial-poll.ts`, `public-response-schemas.ts`, `public/3ds.js`, `public/3ds.html`, `vite.config.ts` (CSP), `serve.mjs`, `scripts/lib/hermetic-vite-build.mjs`, `App.tsx` blocks `submit`/`sendFrozen`/`recoverOrder`/`completePlacement`/`placed` and the `DoneScreen`/`CheckoutScreen` prop wiring, everything under `services/api/src/payments/` and the payment branches of `services/api/src/public-store/` (`public-order.service.ts`, `public-store.controller.ts`, `payment-intent.ts`, `online-*-policy.ts`, `store-account-gate.ts`, `public-order-tracking.ts`, `public-order-expiry.service.ts`, DTOs). Also do not rename/move `lazy-screens.ts` exports `CardPaymentForm` / `prefetchCardForm`.

### 4.2 `PaymentSelector.tsx` + payment section of `CheckoutScreen.tsx` — re-skinnable, keep:
- `paymentCardsFor(online, pickup)` as the ONLY source of cards (source-read by `online-payment.test.ts:86`); no card described in JSX.
- One native `<input type="radio" name="payment" value={intent} checked disabled onChange>` per offered intent, inside a `<label className="shop-pay__card[ is-on][ is-error]">`; `<fieldset>` + `<legend>` (pub03 requires fieldset/legend/native radios — the exact regex is on `CashChangeField`: `<fieldset className="shop-change"[\s\S]*type="radio"`).
- Hint `<em>` shown only for the selected option or CARD_ONLINE with `maxInstallments > 1` (`payment-selector.behavior.test.ts`).
- `<div className="shop-pay__expand">{expansion}</div>` rendered **immediately after** the selected label (`.shop-pay__expand.previousElementSibling === selected label`); at most one.
- Unavailable-by-value cards rendered as non-interactive `<div className="shop-pay__card is-off">` with **no `input`/`button`** inside, text `t.payment.onDeliveryUnavailable(money(threshold))`; prepay note `t.payment.prepayRequired(...)` when `online.mandatory`; empty-state `role="status"` with `t.payment.noneAvailable(Hint)`.
- Browser gate taps by text: `.shop-pay__card` containing "Pix" (`t.payment.pixOnline`) and "Cartão de crédito" (`t.payment.cardOnline`); waits `.shop-pay__expand .shop-pay__note` after choosing Pix; `.shop-change__choice label:first-child` for exact cash; `.shop-co__consent`; `.shop-co__block input[type='tel']`; `.shop-bar button[type='submit']`; then `.shop-done2`.
- `CashChangeField`: `fieldset.shop-change` with radios `name="cash-change"` (first = exact, second = needs change, disabled when `maxChangeCents === 0`), `<input inputMode="decimal">` inside `.shop-change`, error `id="change-error" role="alert"`, hint `id="change-hint"`.
- Checkout: `input[type="tel"]`, `input[autocomplete="name"]`, `.shop-co__back`, `.shop-co__consent input`, `button[type="submit"]`, `.shop-co__where` (must mention "Pix" for PIX_ONLINE and "confirmação do seu banco" for CARD_ONLINE — from `paymentTimingNote`), `.shop-error button` (recovery), `.shop-bar__secure` line text from `paymentTimingNote`. While `sending` everything must be `disabled` (continuity test).
- Keep `prefetchCardForm()` on selecting CARD_ONLINE and the `Suspense` boundary around the lazy `CardPaymentForm`.

### 4.3 `CardPaymentForm.tsx` — re-skinnable markup/CSS, keep:
- Props/handle exactly as §2.7; `seal()` semantics (returns `null` after painting the error; exactly one `prepareCardPayment` per seal; no remount on `disabled` toggles — the mount effect deps must stay `[policy.publicKey, locale]`).
- Three empty container `<div>`s with `id={SECURE_FIELD_IDS.cardNumber|expirationDate|securityCode}` read from the imported constant (the behavior test injects different ids), each with `aria-labelledby` to a `<span id>` label (not `<label htmlFor>`); the iframe must be the container's descendant with visible width/height (gate `typeIntoSecureField` does `host.querySelector('iframe')` + `getBoundingClientRect()` + `elementFromPoint` hit-test on the frame). The number field must be scrollable into view and not covered by other elements (a 3D card overlay must have `pointer-events: none` or sit outside the field rectangles).
- `<input autoComplete="cc-name">` (holder), `<input inputMode="numeric">` (CPF), `<input type="email">` (email) inside `.shop-cardpay` — gate/tests select by these attributes. Only these three of ours; **never** add inputs with `autocomplete` `cc-number|cc-exp|cc-csc` (forbidden strings) nor any input that could hold PAN.
- `.shop-cardpay__status` with `role="status"` while `phase==='loading'|'preparing'`, and when `phase==='approved' && disabled` with text exactly `tc.statusApproved = "Dados do cartão preparados. Aguardando confirmação do pagamento."` and WITHOUT class `is-ok`; it must disappear when `disabled` returns to false.
- Failure block `role="alert"` with `tc.error*` strings.
- Class-name contract (`card-tokenization.test.ts:984-1032`): every `shop-*` token in the file must start with `shop-cardpay` or be one of `shop-field`, `shop-field__label`, `shop-field__hint`, `shop-field__error`, AND have a rule in one of `shop.css`, `shop-v2.css`, `shop-checkout.css`, `shop-tokens.css`, `shop-accessibility.css`. So new 3D-card CSS goes in `shop-checkout.css` (layer `components`) under `shop-cardpay__*` names.
- Forbidden substrings in this file (932–959): `console.`, `localStorage`, `sessionStorage`, `sendBeacon`, `reportClientError`, `fetch(`, `createCardToken`, `maskCardNumber`, `passesLuhn`, `detectBrand`, `cc-number`, `cc-exp`, `cc-csc`. `CardHolderFields`/`identificationNumber` must not appear in `api.ts`, `App.tsx`, `CheckoutScreen.tsx`, `public-order-transaction.ts`.
- Keep the file lazy (`lazy-screens.ts`), and `card-strings.ts` imported only from `card-form.ts`/`CardPaymentForm.tsx`.
- `locale` passed to the SDK controls the iframe placeholder/error language; our placeholders are `'' / 'MM/AA' / ''`.

### 4.4 `DoneScreen.tsx` — re-skinnable, keep verbatim (source-regex contracts):
- `charge: chargeDaSessao,` in props; `const [charge, setCharge] = useState<…| null>(chargeDaSessao)`; `if (result.paymentAction !== undefined) {` `setCharge(result.paymentAction);` (no `?? null`); `if (result.scheduledFor !== undefined) {` `setScheduledAt(result.scheduledFor);`; `const scheduled = scheduledAt`.
- `className={paymentStatus === 'PAID' ? 'shop-pix is-paid' : 'shop-pix'}` (single quotes, exact), `{paymentStatus === 'PAID' ? <PaidSeal /> : null}`, `<span className="shop-paid" aria-hidden="true">` containing `shop-paid__ring` and `shop-paid__tick`, and `{paymentNote !== null ? (` newline `<div>{paymentNote}</div>`.
- `localStorage.setItem(\`mawall.3ds.${chave}\`` and `window.open(\`/3ds.html#k=${chave}\`` (backticks exact); never `3ds.html#${dados`; button inside `.shop-note.is-action`; no automatic open; record `{u, c, exp: now+600000}`; new key per click.
- Exported pure functions `stopsTracking`, `awaitingPaymentCopy`, `paymentNoteFor` with the decision table in §3 (tests execute them).
- `.shop-pix__code` text = raw `charge.qrCodeText` (gate asserts length ≥ 40); a `button` inside `.shop-pix` reachable by thumb (gate `recordReach('.shop-pix button')`); `.shop-paid` appears when PAID; `.shop-done2`, `.shop-done2__title`, `.shop-track [aria-current="step"]`, `.shop-track .is-done` used by tests.
- Strings equality-locked: `t.track.payPaid`, `t.track.payCardApproved`; regex-locked: `awaitingPixCodeTitle` /Pix indisponível/, `awaitingPixCodeBody` /ainda não foi enviado para preparo/ & /cancelar este pedido/ & not /Pague pelo código/, `awaitingPaymentBody` equality, `payRefundPending` /devolução pendente/ and not /estamos devolvendo|não é preciso fazer nada|foi estornado/i, `payRefundedCard` /fatura/, `payRefundedUnknown` not /Pix|cartão/i, `payVoidPendingUnknown` must match /se (houve cobrança|você já pagou)/i.
- CSS in `shop-paridade.css`: `.shop-pix.is-paid {` … `--store-success-soft`; `@keyframes shop-paid-ring`; `@keyframes shop-paid-tick`; inside the `prefers-reduced-motion: reduce` block a rule `.shop-paid__ring,\n  .shop-paid__tick {` containing `stroke-dashoffset: 0`.

### 4.5 CSS constraints (`css-cascade.test.mjs`)
- Any new stylesheet must be added to `LAYER_OF` (lines 42–53) and be wholly wrapped in its `@layer`; layer order `reset, tokens, base, primitives, components, screens, a11y`. Existing homes: `shop-checkout.css`/`shop-v2.css` = `components`; `shop-paridade.css`/`shop-rodada2.css`/`checkout-experience.css` = `screens`.
- No literal `font-size` outside `shop-tokens.css`; `!important` count per sheet frozen; `cursor: pointer`-class rules only on elements the TSX renders as controls.
- Budgets (`performance-budget.test.mjs`): entry JS ≤ 112 KiB, total JS ≤ 152 KiB, CSS ≤ 72 KiB, fonts ≤ 120 KiB (brotli); `CheckoutScreen-*`, `AddressStep-*`, `DoneScreen-*` chunks must exist. No third font family.
- CSP forbids external stylesheets/scripts/frames beyond the listed origins; images allowed from `https:`/`data:` (brand logos are inline SVG today).

### 4.6 Browser-gate selectors (must keep working)
`.shop-card__add`, `.shop-order__cta`, `.shop-co`, `.shop-pay__card` (+ text "Pix" / "Cartão de crédito"), `.shop-pay__expand .shop-pay__note`, `.shop-cardpay`, `#card-secure-number iframe`, `#card-secure-expiry iframe`, `#card-secure-cvc iframe`, `.shop-cardpay input[autocomplete='cc-name']`, `.shop-cardpay input[inputmode='numeric']`, `.shop-cardpay input[type='email']`, `.shop-co__block input[type='tel']`, `input[autocomplete='name']`, `.shop-change__choice label:first-child`, `.shop-co__consent`, `.shop-bar button[type='submit']`, `.shop-done2`, `.shop-pix__code`, `.shop-pix button`, `.shop-paid`, `.shop-error button`. Gate fixtures: `PIX_ONLINE_POLICY = { pix:'offered', requiredAboveCents:0, card:null }`, `CARD_ONLINE_POLICY = { pix:'disabled', requiredAboveCents:0, card:{ mode:'offered', provider:'mercadopago', publicKey, maxInstallments:6, minInstallmentCents:500, environment:'production' } }` (`check-menu-browser-quality.mjs:735-751`). The UX baseline `scripts/baselines/menu-browser-quality.json` ratchets steps/abandon/contrast; a redesign that changes step counts needs an explicit `--update-baseline` decision by the owner.

---

## 5. Building the redesigned card screen on top of the secure fields

### 5.1 What is legitimately available client-side (today's code, no behavior change)
| Datum | Source | Available? |
|---|---|---|
| Brand (`visa`, `master`, `amex`, `elo`, `hipercard`, …) | `binChange` → `getPaymentMethods` → `paymentMethodId` (`CardPaymentForm` `brand` state) | YES — drive the logo on the 3D card exactly as `BrandStrip` does |
| Issuer id | `resolvePaymentMethod().issuerId` | YES (numeric id; no issuer name without another lookup — not present) |
| BIN (first 6–8 digits) | `SecureFieldsHandle.bin()` / `onBin` | YES — could print the first digits on the preview; **not** recommended for "fills as you type" since it only arrives once ≥6 digits exist and never tracks individual keystrokes |
| Holder name, CPF (masked), email | our inputs (`fields.holder/taxId/email`) | YES — safe to mirror on the card face |
| Installments (1..N) and per-installment amounts | `installmentPlan(totalCents, policy)` / `chosen` | YES — chips can replace the `<select>` (no test selects the `<select>`; keep `coerceInstallments` behaviour and `tc.installments*` texts) |
| Test-environment flag | `ehAmbienteDeTeste(policy.publicKey)` | YES |
| Field validity / completeness of number, expiry, CVV | provider iframes | **NO** in current code: `mountSecureFields` wires only `binChange`; `CardSdkField.on` is typed with a `{bin}` payload. Adding `validityChange`/`focus`/`blur`/`error` listeners means editing `state/card-tokenization.ts` (frozen). Owner decision required (§7). |
| Expiry month/year, CVV length | provider iframes | **NO**, never |
| Last 4 digits | MP token response has them per MP docs, but the code discards everything except `token.id` (`card-tokenization.ts:676`) and the 7-field `SealedCard` is test-locked; the server `CardOnlinePortrait.last4` is never published to the public tracking view | **NO** |
| Full PAN | — | **NEVER** (architectural: cross-origin iframes) |
| Which secure field currently has focus (for "flip on CVV") | not exposed by our code | Partially: since focus moves into a cross-origin `<iframe>`, `document.activeElement` becomes that iframe element; a DOM-only trick (`window` `focus`/`blur` listeners + checking `document.activeElement.closest('#card-secure-cvc')`) can detect the CVV field being focused **without touching the SDK contract**. Not verified in a browser here; `focusin` does not bubble out of the iframe. |

### 5.2 PCI scope statement (precise)
- Our JS never reads, stores, logs or transmits PAN/expiry/CVV; they live in `secure-fields.mercadopago.com` / `api-static.mercadopago.com` documents. Contract tests forbid PAN-handling helpers and `cc-number/cc-exp/cc-csc` autocompletes anywhere in the store.
- The only cardholder data crossing our server: single-use `token`, `paymentMethodId`, `issuerId`, `payerEmail`, `payerDocument` (CPF digits), `deviceId` (opaque), `installments`. The server DTO restricts each by regex; `PaymentCharge.last4` has a DB CHECK for exactly four digits (per `card-online-provider.port.ts:242-246`).
- A 3D card preview that renders **masked** number groups (`•••• •••• •••• ••••`), the brand logo, the typed holder name, and a generic CVV back face keeps this scope unchanged. Rendering the BIN digits is also within scope (BIN is not PAN), but adds nothing tests require.
- Anything that needs the number as typed (live digit animation) would require our own `<input>` — **prohibited** (re-enters PCI scope, breaks the contract tests and the gate's iframe hit-test).

### 5.3 "Save card" verdict
No MP Customers/Cards API, no `customer_id`/`card_id`, no saved-card storage exists in `services/api/src/payments/*`, `services/api/src/public-store/*` or `apps/menu/src/*` (grep 2026-09-29). The storefront has no authenticated customer identity at checkout (name + phone only; the design's WhatsApp OTP login does not exist in the rail). Therefore the "save card" toggle in the design **must not be rendered** (not even disabled) until a separate, owner-approved backend feature exists. Rendering it unwired would promise a capability the server cannot honor.

### 5.4 Practical recipe for the re-skin (no behavior change)
1. Keep `CardPaymentForm.tsx`'s state machine, effects, `seal()`, ids, inputs and status/failure blocks; change only JSX layout/classes (`shop-cardpay__*`) and CSS in `shop-checkout.css`.
2. Add the 3D card as a `shop-cardpay__preview` block reading `brand`, `fields.holder`, `chosen`; mask digits; CVV flip driven by a DOM focus heuristic (§5.1) or by a simple "hover/focus-within of the CVV wrapper" (the wrapper `div` does not receive focus from a cross-origin iframe, so test before relying on it).
3. Replace the installments `<select>` with radio chips only if the chosen value still flows through `coerceInstallments` and the texts stay `tc.installmentsSingle/Option/Floor`; keep it hidden when `plan.length <= 1`.
4. Do not move the three container ids into a scrollable/transform-heavy 3D layer: the gate hit-tests the iframe centre with `elementFromPoint`.
5. Never import `card-strings.ts` from the menu tree (bundle boundary).

---

## 6. Tests and gates to run after a re-skin (exact commands, from `restaurant-os/`)

Unit/contract suite of the storefront (covers every test in §1.2 except the browser gates):
```
pnpm --filter @restaurant-os/menu typecheck
pnpm --filter @restaurant-os/menu test
```
(`test` = `node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs`, `apps/menu/package.json:22`.)

Build-dependent contracts (dist required):
```
pnpm --filter @restaurant-os/menu build
set MENU_ARTIFACT_REQUIRED=1   (PowerShell: $env:MENU_ARTIFACT_REQUIRED='1')
node --test apps/menu/performance-budget.test.mjs apps/menu/3ds-challenge-origin.test.mjs
node ./scripts/check-frontend-contracts.mjs --app=menu --build-only
node ./scripts/check-frontend-secret-exposure.mjs
```

Browser gate (real Chromium, provider double; run from PowerShell per house rule, set `CHROME_BIN` when needed):
```
node ./scripts/check-menu-browser-quality.mjs --report=artifacts/menu-browser-quality/beta-local.json
node ./scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --include-conditional-public-link --report=artifacts/menu-browser-quality/online-payment-local.json
```
(CI runs both: `../.github/workflows/ci.yml:625-649`.)

Lost-response recovery gate (after build):
```
node scripts/check-menu-payment-recovery.mjs --report=.tmp/menu-payment-recovery.json
```
(Evidence recipe: `docs/releases/evidence/menu-payment-recovery-2026-09-23.md`.)

Full local gate: `pnpm gate:local` (14 stages, `scripts/gate-local.mjs`; storefront stages "build da vitrine publica" and "exposicao de segredo no front").

Backend (only if anyone touches `services/api`, which this plan forbids): `pnpm --filter api test` (jest unit, `services/api/package.json:53`), `pnpm --filter api typecheck`; DB suites need `TEST_DATABASE_URL` (`pnpm --filter api test:integration`). Relevant specs: `payments/card-charge-lifecycle.spec.ts`, `card-charge-reconciliation.spec.ts`, `cartao-online.adapter-proof.spec.ts`, `pix-online.adapter-proof.spec.ts`, `public-order-card-reconciliation.spec.ts`, `public-order-pix-reconciliation.spec.ts`, `public-order-prepayment.contract.spec.ts`, `mercadopago-webhook.controller.spec.ts`, `public-store/cartao-online-no-link.spec.ts`, `pedido-so-chega-pago.spec.ts`, `payment-intent.spec.ts`, `online-pix-policy.spec.ts`, `stranded-paid-release.integration.spec.ts`, `liberacao-nao-se-perde.integration.spec.ts`.

Release: `pnpm release:verify` phases `storefront-browser-quality` (`scripts/release-verify.mjs:490`) and the menu performance budget (`:470`); the hermetic build dies with `HERMETIC_VITE_MENU_CSP_MISMATCH` if the CSP changes.

---

## 7. Open questions / decisions for the owner
1. **Validity/focus events from the secure fields.** The design's "card fills as you type / flips on CVV" cannot be driven by our code without extending `mountSecureFields` (frozen). Options: (a) decorative-only preview (brand + holder + masked digits), zero rail change — recommended under the current order; (b) an additive, test-covered extension of `SecureFieldsHandle`/`mountSecureFields` to expose `validityChange`/`focus`/`blur` per field (still no PAN), which is a rail change and needs explicit approval.
2. **Installment chips vs `<select>`.** Not test-locked; allowed as long as the plan/coercion/text contract is unchanged.
3. **"Save card"** must be hidden (no backend). Same for any "saved cards" list.
4. **Browser-gate baseline.** A redesign that changes step counts or abandonment geometry will fail the ratchet until `--update-baseline` is run deliberately.
5. **Not verified here**: the exact MP Secure Fields event names beyond `binChange` (only `binChange` is used in code; the SDK's other events are described by provider docs, not by this repo), and the `document.activeElement` focus heuristic in a real browser.
