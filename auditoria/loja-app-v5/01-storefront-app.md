# Phase 1 reconnaissance — 01 · Public storefront app (`apps/menu`)

Read-only survey of `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/menu` on branch `feat/loja-app-v5` (HEAD `df8bfda7`, dist built from `73bcc5fb`), 2026-09-29. All paths below are relative to `restaurant-os/apps/menu/` unless prefixed with `restaurant-os/` or `scripts/`. Line numbers are from the files as read today.

What I ran (all read-only): `node --test performance-budget.test.mjs` (3/3 pass), `node --test css-cascade.test.mjs dictionary-keys.test.mjs` (18/18 pass), `pnpm --filter @restaurant-os/menu typecheck` (clean, 13 s; pnpm warns engine wanted node 22.23.3, machine runs v24.16.0), plus a Brotli measurement of `dist/` with the exact method of `performance-budget.test.mjs`. I did **not** run the browser gates, `pnpm test` for the whole app, any build, or any install.

Verification notes: everything cited with `path:line` was read. Items I could not verify are marked **UNVERIFIED**.

---

## 0. Headline facts and hard numbers

| Fact | Value | Source |
|---|---|---|
| Framework | React 19.2.7, Vite 8.3.0, TypeScript 5.9.3, no router lib, no i18n lib, no state lib | `package.json:24-36`, `vite.config.ts:113-114` |
| Routes | `/pedir/:slug`, `/pedir/:slug/fechar`, `/pedir/:slug/endereco`, `/pedir/:slug/enviado`, `/pedir/:slug/p/:token`; plus courier document `/pedir/e/:token` (separate build) | `src/state/steps.ts:39-53`, `serve.mjs:172-193` |
| Screens today | 4 steps (`menu`, `checkout`, `address`, `done`) + overlays (product configurator sheet, cart sheet, info drawer, toasts) | `src/state/steps.ts:24`, `src/App.tsx:1967-2430` |
| JS budget (Brotli q11) | entry ≤ 114,688 B (112 KiB); **total ≤ 155,648 B (152 KiB)**; CSS ≤ 73,728 B; fonts (raw) ≤ 122,880 B | `performance-budget.test.mjs:61-66` |
| **Measured today** | entry 81,242 B (33,446 B headroom); **total 155,481 B → 167 B headroom**; CSS 32,424 B (41,304 B headroom); fonts 111,552 B (11,328 B headroom) | measured with the test's own `filesUnder(DIST)` + Brotli q11 |
| Why total is full | the courier portal chunk `courier-*.js` (34,821 B br) and `3ds.js` (520 B) live in the same `dist/` and are summed by the same test; storefront-only JS is 120,140 B | `performance-budget.test.mjs:88-103`, `vite.config.ts:689-700` |
| CSS cascade | declared `@layer reset, tokens, base, primitives, components, screens, a11y;` in `shop-tokens.css:25`; every sheet must be wholly inside its layer; no literal `font-size` outside tokens; `!important` budget frozen per sheet | `css-cascade.test.mjs` |
| Dictionary | `t` (`src/strings.ts`) and `tc` (`src/card-strings.ts`, lazy) are `as const` object literals; build renames keys via TypeScript language service (`dictionary-keys.mjs`) | `vite.config.ts:297-310` |
| CSP | built into `<meta http-equiv>` at build; `frame-ancestors 'none'` + `X-Frame-Options: DENY` from `serve.mjs`; nonce for MP `security.js` injected per response | `vite.config.ts:445-479`, `serve.mjs:764-828,851-871` |
| Browser gate baseline | `scripts/baselines/menu-browser-quality.json` (version 2, 24 entries `<viewport>:<journey>` + `pub03Performance`); rebaseline with `pnpm check:menu:browser:update` (+ conditional flags) | `scripts/check-menu-browser-quality.mjs:142-146,5905-5960` |
| Approved design | `docs/mockups/loja-app-v5/` (untracked in git status): `Loja App.dc.html` (13 screens, template + `data-dc-script`), `Loja App - Telas.dc.html` (25-card index). Same bytes as the scratchpad `design/` copies. | `docs/mockups/loja-app-v5/README.md` |

---

## 1. Architecture map

### 1.1 Entry: `index.html` and `src/main.tsx`

- `index.html` (35 lines): `<meta viewport width=device-width, initial-scale=1, viewport-fit=cover>`; `<!--CSP-->` marker replaced at build (`vite.config.ts:640-651`); `<!--STOREFRONT-META-->` marker replaced per request by `serve.mjs` (`serve.mjs:673`); two default `theme-color` metas (`#f3efe7` light / `#171719` dark); `<title>Peça online</title>`; `<div id="root">`; `<script type="module" src="/src/main.tsx">`. `robots: index, follow`.
- `src/main.tsx`:
  - imports the two font packages `@fontsource-variable/space-grotesk/wght.css` and `@fontsource-variable/hanken-grotesk/wght.css` (lines 13-14), then the 10 CSS sheets **in this order**: `shop-tokens.css`, `shop.css`, `shop-v2.css`, `shop-checkout.css`, `shop-rodada2.css`, `shop-paridade.css`, `shop-experience.css`, `checkout-experience.css`, `error-boundary.css`, `shop-accessibility.css` (lines 18-36). `css-cascade.test.mjs:42-58` asserts `shop-tokens.css` is imported first and that every sheet in `src/` is imported by `main.tsx`.
  - arms telemetry before first render: `armStorefrontTelemetry((sinal) => { if (storeSlug) api.beacon(storeSlug, sinal); })` (lines 51-54) and `armRum((amostra) => api.rum(amostra))` (line 68).
  - renders `<StrictMode>` → skip link `<a className="shop-skip" href="#conteudo-principal">` (lines 80-94, pinned by `pub03-contract.test.mjs:264-283`) → `<PublicErrorBoundary surface="public-application" resetKey={location.pathname}>` → `<App />`.

### 1.2 `src/App.tsx` (2460 lines) — state inventory

Everything below is inside `export function App()` (`App.tsx:213`).

**Identity / boot**
- `slug = useMemo(() => slugFromPath(window.location.pathname), [])` :214
- `boot = useMemo(() => bootRoute(window.location.pathname), [])` :224
- `online = useOnline()` :230 (drives `.is-offline` and `<OfflineBanner>`)

**Server data**
- `[store, setStore] useState<Store|null>` :231
- `[categories, setCategories] useState<MenuCategory[]|null>` :232
- `[skeletonVisible]` :248 + effect :249-252 (skeleton shown only after 200 ms)
- `[availability, setAvailability] useState<StoreAvailabilityObservation>(UNKNOWN_AVAILABILITY)` :253; derived `orderingEnabled` :255, `canScheduleWhenClosed` :258, `canOrder` :259
- `[loadError, setLoadError] useState<ShopError|null>` :261

**Navigation**
- `[step, setStep] useState<Step>(boot.step)` :262
- `[trackToken, setTrackToken] useState<string|null>(boot.token ?? null)` :271
- `goTo(next, {replace?, token?})` :539-593 — the **only** forward navigation; refuses when `submissionLockedRef.current && next !== "checkout" && next !== "done"` (:541); calls `reachedFunnelRung(next)` for `checkout`/`address` (:559); `quoteMemory.ensureSession()` when entering `address` (:574); `setStep`; then `history.pushState({step, fulfillment}, "", pathFor(slug, {step, token}))` or `replaceState` (:581-590).
- History effect :755-795: `replaceState` of the boot entry, `popstate` handler that re-pushes `checkout` while locked (:768-775), else `routeFromPath(location.pathname)`, `restoredFulfillment(...)`, `setTrackToken`, and demotes dead `/enviado` (`done` without token and without `placed`) to `menu` (:787-788).
- `beforeunload` guard while `submissionLocked` :797-805.
- Step-change effect :815-828: `window.scrollTo(0,0)` and focus `[data-step-title="${step}"]` with `preventScroll`. Titles exist in `StoreIdentity.tsx:300` (menu), `AddressStep.tsx:500`, `CheckoutScreen.tsx:1086`, `DoneScreen.tsx:720,984`.

**Overlays**
- `[sheet, setSheet] useState<{item: MenuItem; editingIndex: number|null; draft?: ConfiguratorDraft}|null>` :279 (product configurator)
- `[orderOpen]` :284 (cart sheet), `[infoOpen]` :290 (info drawer)
- `[undo]` :297 + `undoSeq` ref :302 (remove-with-undo), `[changes] CartChange[]` :304, `[announcement]` :306 (live region), `searchRef` :307

**Order lifecycle**
- `[placed]` :313-343 `{token, status, totalCents, paymentIntent, fulfillment, charge: OnlineCharge|null, cardChallenge: CardChallenge|null, scheduledFor}` — memory only, never persisted.
- `[fulfillment] useState<Fulfillment>("PICKUP")` :347
- `[addressForm] useState<AddressForm|null>` :355 seeded from `readCustomer().address`
- `[quote] useState<Quote|null>` :365; `[couponCode]` :376; `[checkoutDraft] useState(createCheckoutDraft)` :377; `couponAttempt` ref :378; `couponContext`/`couponContextRef` :379-382
- `[pastOrders] useState<PastOrder[]>(() => slug ? readOrders(slug) : [])` :390; `[rebuilt]` :394; `reviewQueueRef` :407; `openNextReview` :411
- `quoteMemoryRef` / `quoteMemory = createQuoteMemory({refreshSession: () => api.session(slug)...})` :426-447
- `cart = useCart(slug ?? "none")` :449
- `initialCustomer` ref :450; `[customer] {name, phone}` :451; `[rememberCustomer]` :457; `openedAt` ref :460 (for `elapsedMs`)
- `[transaction] useState<PublicOrderTransaction|null>(() => readOrderTransaction(slug))` :463 + `transactionRef` :466
- `[activeOrders] useState<ConfirmedOrderTransaction[]>(() => readConfirmedOrders(slug))` :478
- `[transactionState] "idle"|"sending"|"unknown"|"recovering"` :481; `submissionLocked` :489 + ref :493
- Cross-tab `storage` event sync :501-530

**Effects (network & environment)**
- prefetch checkout chunk when `cart.count > 0` :700-702
- initial load :830-944: `Promise.all([api.store(slug,{signal, from: currentTrafficOrigin()}), api.menu(slug,{signal}), fontsSettled()])`; adopts `cartSession` if present (:881); disables ordering when neither pickup nor delivery (:886-902); `enforceAddressBoot` (:909-928); errors → `setLoadError`.
- menu refresh on `focus`/`visibilitychange` via `shouldRefreshMenu` :950-983 (not on `done`)
- accent stylesheet injection `#shop-accent` :999-1014; theme `applyTheme(resolveTheme(store?.theme))` :1025-1027; `document.title` :1029-1031
- status poll `startSerialPolling(check, 25_000)` + `STALE_GRACE_MS = 10_000` :1035-1081 (not on `done`)
- cart reconciliation on `categories` :1085-1104
- pickup initial quote (for coupon capability) when `step === "checkout"` :1195-1227
- boot recovery: if transaction `prepared`/`unknown` → `goTo("checkout", {replace:true}); recoverOrder()` :1439-1465
- `wideViewport = useMediaQuery("(min-width: 62rem)")` :1707; `{compact, sentinelRef} = useStickyHeader()` :1715; `installViewportSettle()` :1718

**Callbacks**
- `trackPastOrder` :602, `reorderPastOrder` :618 (uses `rebuildCart`), `changeFulfillment` :681 (resets quote + coupon; `goTo("address")` on DELIVERY), `quickAdd` :712, `openItem` :747, `applyCoupon` :1138 (re-quotes through `quoteMemory.quote`), `completePlacement` :1229, `sendFrozen` :1315, `recoverOrder` :1411, `submit` :1467-1704 (full server re-read + client re-validation before `createOrderTransaction` + `sendFrozen`), `updateCustomer` :1719, `resolveTrackedOrder` :1726, `settleActiveOrder` :1743, `editLine` :1905, `removeLine` :1927, `enterCheckout` :1933.

**Render tree** (:1752-2430)
1. `!slug || loadError?.status === 404` → `<Fallback>` (:1752); other `loadError` → retry fallback (:1756).
2. `step === "done" && trackingToken && !store` → loading fallback (:1772).
3. `step === "done" && store && (placed || trackToken)` → `<PublicErrorBoundary surface="public-done"><Suspense><DoneScreen …/>` (:1779-1866) — **returns early, so no hooks may follow** (comment :1881-1892).
4. Main tree `<div className="shop [is-offline] [is-condensed]">`:
   - `<OfflineBanner>` when offline (:1982)
   - `step === "menu"` → `<StoreHero side={wideViewport ? <FulfillmentPicker/> : null}>` + `<StoreBar>` (:1990-2025)
   - `<ActiveOrderStrips>` (:2043), cart-changed alert (:2059), `<RecentOrderStrip>` (:2097), "rebuilt" notice (:2112)
   - `step === "menu"` → `<PublicErrorBoundary surface="public-menu"><MenuScreen …/>`; `step === "address"` → `surface="public-address"` `<Suspense><AddressStep/>`; else → `surface="public-checkout"` `<Suspense><CheckoutScreen/>` (:2141-2291)
   - `<StoreInfoDrawer>` with `<RecentOrderList>` (:2293), `<ProductConfigurator>` (:2308), cart `<Sheet footer={<OrderFooter/>}><OrderPanel/></Sheet>` (:2365), `<UndoToast key={undo.id}>` (:2408), `<ToastHost/>` (:2422), live region (:2426).
5. `function Fallback({title, body, action})` :2433.

### 1.3 Routing — `src/state/steps.ts` (pure, tested by `steps.test.ts`)

- `type Step = 'menu' | 'checkout' | 'address' | 'done'` :24; `type Route = {step; token?}` :26.
- `SEGMENT = { checkout: 'fechar', address: 'endereco', done: 'enviado' }` :39-43.
- `SLUG = /^\/pedir\/([a-z0-9][a-z0-9-]{1,48}[a-z0-9])(\/.*)?$/` :50 (lower-cased match); `TOKEN = /^\/p\/([A-Za-z0-9_-]{16,128})\/?$/` :53 (case preserved).
- `slugFromPath(pathname)` :55; `routeFromPath(pathname)` :63 (unknown suffix → `menu`); `pathFor(slug, route)` :83 (token wins: `/pedir/:slug/p/:token`); `bootRoute(pathname)` :107 (`done` without token → `menu`); `restoredFulfillment(step, historic, current)` :125 (`address` forces `DELIVERY`); `enforceAddressBoot(step, deliveryAvailable)` :143 (`address` degrades to `checkout` when store has no delivery).
- Design decision recorded: "SEM biblioteca de router de proposito" :18-19. The file explicitly anticipates being extended "como mais uma linha" :11-16.

### 1.4 Lazy screens — `src/state/lazy-screens.ts` + `lazy-recovery.ts`

- `CheckoutScreen`, `AddressStep`, `DoneScreen`, `CardPaymentForm` are `recoverableLazy(() => import(...), pick, name)` :23-60. `prefetchCheckout()` :93 (first cart item), `prefetchCardForm()` :71 (when "card online" is chosen).
- `lazy-recovery.ts` exports `failedChunkRetryUrl` :24, `retryFailedLazyImports` :56 (used by the error boundary retry, `PublicErrorBoundary.tsx:92-95`), `recoverableLazy` :66.
- `performance-budget.test.mjs:123-150` asserts chunks named `CheckoutScreen-*`, `AddressStep-*`, `DoneScreen-*` exist. `state/address-form.ts` exists precisely so `EMPTY_ADDRESS_FORM` (a value) does not drag `AddressStep` into the entry (`address-form.ts:10-18`).

### 1.5 Screens (`src/screens/`) and their props

| Screen | Lines | Props (exact) | Responsibility |
|---|---|---|---|
| `MenuScreen.tsx` `export function MenuScreen` :104 | 848 | `store: Store\|null; categories: MenuCategory[]\|null; skeletonVisible: boolean; fulfillment: Fulfillment; onFulfillmentChange; cart: {lines, count, subtotalCents, stepQuantity}; availability: StoreAvailability; orderingEnabled: boolean; canScheduleWhenClosed?: boolean; orderOpen: boolean; onPick(item); onQuickAdd(item): boolean; onCheckout(); onOpenOrder(); onEditLine(i); onRemoveLine(i); searchRef: RefObject<HTMLInputElement\|null>; stickySentinelRef?(node)` :104-169 | 3-zone layout (`.shop-layout__rail` CategoryNav / `.shop-layout__main` sections + `.shop-grid` of `ProductCard` / `.shop-layout__aside` OrderPanel on ≥62rem); mobile `FulfillmentPicker` (`.shop-fulfil-top`), `MenuSearch` with `useDebouncedValue(term, SEARCH_DEBOUNCE_MS)`, discovery filters/sort (`discoverMenu`), favorites (`useMenuFavorites`), scroll-spy (`activeSectionId`), stagger classes, closed notice `.shop-notice.is-closed`, `MobileOrderBar` pill, skeleton (:258-283). |
| `CheckoutScreen.tsx` `export function CheckoutScreen` :124 | 1997 | `store; cart: ReturnType<typeof useCart>; availability; nextOpenAt?; canScheduleWhenClosed?; fulfillment; onFulfillmentChange; deliveryForm: AddressForm\|null; deliveryQuote: Quote\|null; couponCode: string; onApplyCoupon(code): Promise<boolean>; onEditAddress(); onBack(); onEditLine; onRemoveLine; onForget(); customer: Pick<CustomerMemory,'name'\|'phone'>; rememberCustomer; onCustomerChange; onRememberCustomer; draft?: CheckoutDraft; onDraftChange?; transactionState; onRecover(): Promise<void>; hasActiveOrder?; onSubmit(form): Promise<void>` :124-240 (form shape :218-240: `name, phone, note, trap, scheduledFor: string\|null, privacyNoticeVersion: string\|null, payment: {intent, tenderedCents, note, card?: SealedCard\|null}`) | Two blocks (who you are / how you pay), summary aside (desktop) or collapsible (mobile), `FulfillmentPicker` (blockTitle), `PaymentSelector` + `CashChangeField`, lazy `CardPaymentForm` via `CardFormHandle.seal()`, schedule segmented (`SCHEDULE_OPTIONS`), privacy notice consent (`PRIVACY_NOTICE_VERSION`), coupon field (`serverUnderstandsCoupons`), `describeCheckoutFailure`, `submitBlock`. Also exports `BlockedArrow` :1986 (imported by AddressStep). |
| `AddressStep.tsx` `export function AddressStep` :90 | 1283 | `slug; currency; locale; initial: AddressForm\|null; memory: QuoteMemory; cart?: {subtotalCents, couponCode}; allowMap: boolean; allowPickup?; onConfirm(form, quote); onPickup(); onBack()` :90-127 | CEP + number + complement + reference, `withoutNumber`, quote via `memory.quote(api.quote)`, Mapbox Static Images `<img>` with draggable pin (`pinValue`, arrow keys, `pinReset`), GPS, resolved address review, error → pickup fallback. |
| `DoneScreen.tsx` `export function DoneScreen` :294 | 1691 | `slug; store: Store; token; initialStep: JourneyStep\|null; initialTotalCents; fulfillment: Fulfillment\|null; paymentLabel; charge: OnlineCharge\|null; cardChallenge: CardChallenge\|null; scheduledFor?; awaitingOnlinePayment: boolean; onlineMethod?: 'PIX'\|'CARD'\|null; newOrderBlocked: boolean; onTrackingConfirmed(token); onOrderSettled(token); onNewOrder(); onViewMenu()` :294-378 | Confirmation + tracking (same screen for "just placed" and "reopened by link"): `api.track` serial poll 25 s (`TRACK_INTERVAL_MS`), `MAX_TRACK_FAILURES = 3`, journey trail (`trailFor`), Pix block (`.shop-pix`, `is-paid`, `PaidSeal`), `paymentAction` re-hydration, door code, cancel with idempotency key, copy/share, 3-DS challenge opener writing `mawall.3ds.<key>` to localStorage (:1229-1245) and opening `public/3ds.html`. Also exports `stopsTracking` :191, `awaitingPaymentCopy` :206, `paymentNoteFor` :236. |
| `FulfillmentPicker.tsx` :41 | 145 | `value: Fulfillment; available: {pickup, delivery}\|null; disabled?; blockTitle?; note?; onChange(next)` | fieldset + legend + native radios, segmented thumb (`useSegmentThumb`). Pinned by `pub03-contract.test.mjs:24-31` (must keep `<fieldset>`, `<legend>`, `type="radio"`, no `role="radio"`). |

### 1.6 Components (`src/components/`) and props

| Component | Export(s) & props |
|---|---|
| `OrderPanel.tsx` | `OrderPanel({lines, currency, locale, subtotalCents, minimum: MinimumOrderState, maximum?, disabled, onEdit, onRemove, onStepQuantity(i, ±1), onCheckout?, checkoutLabel?, onBrowse?, showTotals=true, fillers?, onAddFiller?, fulfillment?})` :26; `OrderFooter({minimum, maximum?, currency, locale, disabled, onCheckout, checkoutLabel?, fillers?, onAddFiller?})` :346; `Stepper({value, name, disabled?, onStep(±1), removeAtOne?})` :509; `MobileOrderBar({count, subtotalCents, currency, locale, minimum, maximum?, onOpen})` :583 (floating pill `.shop-orderbar`, hidden while typing). |
| `ProductConfigurator.tsx` | `type ConfiguratorDraft = {quantity, note, modifiers: ModifierChoice[]}` :28; `ProductConfigurator({item, currency, locale, initial?, editing, onClose, onConfirm(draft): boolean})` :38 — modifier groups via `state/modifiers.ts`, fly-to-cart. |
| `Sheet.tsx` | `Sheet({title, subtitle?, onClose, children, footer?, wide?})` :33 — `role="dialog" aria-modal`, sibling `inert`, focus trap, Escape, drag-to-dismiss, restores opener focus. Pinned by `pub03-contract.test.mjs:7-22`. |
| `StoreIdentity.tsx` | `StoreHero({store, availability, skeletonVisible?, onOpenInfo, side?})` :155 (carries the `<h1 data-step-title="menu">`, cover `.shop-cover`, `.shop-identity*`, `.shop-ops-pill`, next-open view); `StoreBar({store, availability, itemCount, compact, onSearch?, onOpenOrder})` :431 (compact sticky bar, must not contain `<h1>`); `StoreInfoDrawer({store, onClose, children?})` :520 (uses `Sheet`; description, address, phone, `platformCredit`); `useStickyHeader()` :607 (IntersectionObserver sentinel → `compact`). |
| `ProductCard.tsx` | `ProductCard = memo(function ProductCard({item, currency, locale, quantityInOrder, disabled, onOpen, onQuickAdd(item): boolean, featured?, saved?, onToggleSaved?}))` :42 — `.shop-card__add` / `.shop-card__hit` are gate selectors. |
| `CategoryNav.tsx` | `CategoryNav({sections: MenuSection[], activeId, onPick(id)})` :35 — sliding underline. |
| `MenuSearch.tsx` | `forwardRef<HTMLInputElement, {value, resultCount, onChange}>` :16 — `/` hotkey. |
| `PaymentSelector.tsx` | `PaymentSelector({value: PaymentIntent\|null, onChange, pickup, online: PaymentPolicy, currency, locale, disabled?, expansion?: ReactNode, expansionError?})` :22 (cards from `paymentCardsFor`); `CashChangeField({totalCents, maxChangeCents, currency, locale, needsChange, tendered, onNeedsChange, onTendered, error, disabled?})` :171 (`<fieldset className="shop-change">` with radios — pinned). |
| `Toast.tsx` | `Toast({variant: 'undo'\|'ok'\|'bad', message, actionLabel?, onAction?, onExpire})` :37; `UndoToast({message, onUndo, onExpire})` :123; `ToastHost()` :148 (reads `state/toasts.ts` queue, one at a time); `OfflineBanner()` :172. |
| `RecentOrders.tsx` | `RecentOrderStrip({order, store, onTrack, onReorder})` :115 (single order, no `.map` — pinned); `RecentOrderList({orders, store, onTrack, onReorder, onForget})` :128. |
| `ActiveOrders.tsx` | `ActiveOrderStrips({slug, store, orders: ConfirmedOrderTransaction[], onOpen(token), onSettled(token)})` :96; `stripFailureFor` :70. Polls each token once. |
| `StoreContact.tsx` | `hasPublishedPhone(store)` :32; `StoreContact({store, className?, icon?})` :36; `storeTime(...)` :74. |
| `ProductMedia.tsx` | `ProductMedia({item})` :8 — gallery + video (explicit play). |
| `PriceTicker.tsx` | `PriceTicker({value: string})` :35 — animated digits. |
| `Icon.tsx` | `Icon({name: IconName, …})` :92; `IconName` = keys of `DRAWINGS` :16-85: `photo, heart, play, check, clock, info, alert, …, bag, pin, card, copy, share, cancel, plus, navigation, refresh, prep, chat, star`. |
| `PublicErrorBoundary.tsx` | `PublicFailureScreen({diagnostic?, onRetry, contactPhone?})` :28; `class PublicErrorBoundary` props `{surface, resetKey, contactPhone?, children}` :72 — reports via `reportClientError`, retry calls `retryFailedLazyImports()`. Surfaces used: `public-application`, `public-menu`, `public-address`, `public-checkout`, `public-done` (pinned by `error-boundary-contract.test.mjs:13-15`). |
| `CardPaymentForm.tsx` (lazy) | `type CardFormHandle = { seal(): Promise<SealedCard\|null> }` :59; `CardPaymentForm({policy: OnlineCardPolicy, totalCents, currency, locale, disabled?, ref?: React.Ref<CardFormHandle>})` :71 — Mercado Pago Secure Fields (iframes), holder fields, installments, brand via provider. |
| `useMenuFavorites.ts` | `useMenuFavorites(slug)` → `{favorites: Set<string>, toggle(id), notice}` :12; key `mawall:menu:favorites:v1:<slug>` :13, `MAX_FAVORITES = 100`. |

### 1.7 `src/state/*` pure modules (exports)

| Module | Exports (name:line) | Notes for reuse |
|---|---|---|
| `accent.ts` | `AccentTokens` :57, `AccentPalette` :65, `ACCENT_STYLE_ID = 'shop-accent'` :68, `deriveAccent(hex)` :95, `accentStyleSheet(hex)` :154, `StoreTheme` :172, `resolveTheme(value)` :190 (default `'light'`), `applyTheme(theme)` :201 (`data-theme` on `<html>`). Imports math from `apps/web/src/design-system/v2/accent-runtime.ts` :1-12. | Reuse as-is. |
| `address-form.ts` | `AddressForm` :20, `EMPTY_ADDRESS_FORM` :30 | Reuse. |
| `card-form.ts` | `cardDigits, maskTaxId, isValidTaxId, isValidHolder, isValidEmail, CardHolderFields, CardHolderField, EMPTY_CARD_HOLDER_FIELDS, ehAmbienteDeTeste, holderFieldError, Installment, installmentPlan, coerceInstallments` :34-294 | Imports `tc` — must stay in the lazy card chunk. |
| `card-tokenization.ts` | `CARD_SDK_ORIGIN, CARD_SDK_URL, CARD_API_ORIGIN, CARD_FIELDS_ORIGIN, CARD_ASSETS_ORIGIN, CARD_DEVICE_ORIGIN, CARD_SDK_TIMEOUT_MS = 12_000, CARD_OPERATION_TIMEOUT_MS = 12_000, SECURE_FIELD_IDS, …, loadCardSdk, prefetchCardSdk, createCardSdk, mountSecureFields, SealFailureReason, SealResult, resolvePaymentMethod, prepareCardPayment, esperarPerfilDeDispositivo` :82-770 | Contract test reads `vite.config.ts` and `scripts/lib/hermetic-vite-build.mjs` as text to compare origins. |
| `cart.ts` | `CartLine` :17, `CartChange` :31, `CART_TTL_MS = 24h` :59, `decodeCartEnvelope, encodeCartEnvelope, sanitizeCartLines, cartSubtotalCents, addCartLine, setCartLineQuantity, replaceCartLine, restoreCartLine, reconcileLines` :71-312, `useCart(slug)` :374 → `{lines, count, subtotalCents, add, replace, removeAt, restore, stepQuantity, reconcile, clear}` (persisted to `shop:cart:v1:<slug>`) | Reuse as-is. |
| `checkout-draft.ts` | `CheckoutDraft` :4 `{note, intent, needsChange, tendered, cashChangeContext, scheduleMode, scheduleAt, couponDraft, contactConfirmed}`, `createCheckoutDraft()` :19 | Reuse; extend for steps variant. |
| `checkout-failure.ts` | `CHECKOUT_FAILURE_CODES` :29, `hasServerVerdict(error)` :62, `describeCheckoutFailure(...)` :93 | Reuse. |
| `checkout-rules.ts` | `changeLimitFor` :6, `allowsOrderAtAvailability` :13, `validateChange` :39, `SubmitBlock` :73, `submitBlock(input)` :85 | Reuse. |
| `copy-text.ts` | `copyText(...)` :28 | Reuse. |
| `coupon.ts` | `CouponTotals` :31, `discountFor` :51, `totalWithCoupon` :74, `checkoutTotals` :93, `couponNeedsRefresh` :127, `requestedCouponApplied` :133, `restoreCouponRule` :141, `serverUnderstandsCoupons` :166 | Reuse. **No coupon catalogue API exists** (see §4.6). |
| `customer.ts` | `StoredAddress` :29, `CustomerMemory` :36, `CUSTOMER_TTL_MS = 30d` :70, `EMPTY_CUSTOMER` :72, `readCustomer, writeCustomer(patch, storage?, remembered), forgetCustomer, hasStoredCustomer` :153-243; key `shop:customer:v2` :48 | Reuse. |
| `fly-to-cart.ts` | `flyToCart({...})` :30 | Reuse for bag bar. |
| `fonts.ts` | `fontsSettled(capMs = 350)` :26 | Reuse. |
| `journey.ts` | `TrailKey` :19 (`sent, payment, accepted, preparing, ready, readyPickup, dispatched, delivered, pickedUp, concluded`), `TrailRung` :39, `advanceJourney, modalityOf, trailFor, isTerminal, isBadEnding, settlesActiveOrder, showsPromise, PrimaryAction, primaryActionFor, canCancel, stepFromOrderStatus, stepFromTracked` :73-348 | Reuse for tracking screen. |
| `lazy-recovery.ts`, `lazy-screens.ts` | see §1.4 | Extend with new screens. |
| `menu-discovery.ts` | `DiscoveryFilters, MenuSort, EMPTY_FILTERS, MAX_FAVORITES = 100, parseFavorites, discoverMenu` :9-41 | Reuse. |
| `menu-refresh.ts` | `MenuRefreshTrigger`, `shouldRefreshMenu` :27-29 | Reuse. |
| `menu-view.ts` | `MenuSection, normalize, filterMenu, countItems, supportsQuickAdd, MinimumOrderState, minimumOrderState, MaximumOrderState, maximumOrderState, activeSectionId, initialsOf, hueOf, POPULAR_SECTION_ID, popularSection, priceFloorOf, gapFillers` :12-340 | Reuse. |
| `modifiers.ts` | `Selection, GroupState, groupStates, firstInvalidGroup, allSatisfied, requiredProgress, extraCents, configuredUnitCents, toggleOption, toChoices, fromChoices, summarize` :21-148 | Reuse for product page; half-and-half is not expressible (see §4.6). |
| `motion.ts` | `prefersReducedMotion, scrollBehaviorFor, preferredScrollBehavior, afterMotion` | Pinned: sources must use `preferredScrollBehavior`, never `behavior: "smooth"` (`pub03-contract.test.mjs:33-46`). |
| `next-open.ts` | `COUNTDOWN_CEILING_MS`, `NextOpenView`, `countdownLabel`, `nextOpenView` | Reuse. |
| `online-payment.ts` | `OnlinePixPolicy, onlinePixPolicy, CARD_PROVIDER = 'mercadopago', OnlineCardPolicy, onlineCardPolicy, PaymentPolicy, paymentPolicy, intentsFor, PaymentCard {intent,label,hint,glyph}, paymentCardsFor, paymentLabelOf, coerceIntent, paymentTimingNote` :30-427 | Reuse. |
| `order-history.ts` | `HistoryLine, PastOrder, HISTORY_TTL_MS = 90d, readOrders, rememberOrder, forgetOrders, ReviewLine, rebuildCart` :41-327; key `shop:orders:v1` :62, `MAX_ORDERS = 5` | Reuse for "Pedidos" tab (device-local, max 5). |
| `product-media.ts` | `productGalleryImageUrl, productImageUrls, productCoverImage, productVideoSource` | Reuse. |
| `public-capabilities.ts` | `PublicCapabilitySnapshot, FulfillmentChoice, reconcilePublicCapabilities` | Reuse. |
| `public-order-transaction.ts` | `TransactionResult, ReplayOrderTransaction, ConfirmedOrderTransaction, RejectedOrderTransaction, PublicOrderTransaction, isReplayOrderTransaction, TransactionStorage, ORDER_PREPARED_TTL_MS = 30min, ORDER_RECOVERY_TTL_MS = 7d, ORDER_SNAPSHOT_MAX_AGE_MS = 30d, orderTransactionStorageKey(slug) = 'shop:public-order:v3:<slug>', legacyOrderTransactionStorageKey = v2, StoredOrderState, MAX_ACTIVE_CONFIRMED_ORDERS = 3, canonicalJson, sha256Hex, createOrderTransaction, readOrderState, readOrderTransaction, readConfirmedOrders, verifyOrderTransaction, writeOrderTransaction, forgetOrderTransaction, settleConfirmedOrder, markAttempt, markUnknown, markConfirmed, markRejected, withOrderSubmissionLock` :11-851 | **Money invariant — reuse untouched.** |
| `quote-session.ts` | `QuoteAsk, QuoteCall, SessionRefresh, QuoteMemory {quote, replayToken, cartSession, ensureSession, adoptSession}, isStaleCartSession, createQuoteMemory` :11-123 | Reuse. |
| `schedule.ts` | `SCHEDULE_LEAD_MINUTES = 30, SCHEDULE_HORIZON_DAYS = 7, ScheduleChoice, resolveSchedule, submittedScheduleProblem, ScheduleProblem, scheduleProblem, scheduleProblemMessage, scheduleBounds, suggestedSchedule, suggestedScheduleFromOpening, ScheduledView, scheduledView, scheduledLabel` :27-278 | Reuse (currently emitted as its own chunk `schedule-*.js`, 13,687 B br, modulepreloaded). |
| `search-debounce.ts` | `SEARCH_DEBOUNCE_MS = 150, TrailingDebounce, createTrailingDebounce` | Reuse. |
| `segment-thumb.ts` | `useSegmentThumb` :29 | Reuse for segmented controls. |
| `serial-poll.ts` | `PollScheduler, startSerialPolling(fn, ms)` | Reuse. |
| `store-availability.ts` | `StoreAvailability, StoreAvailabilityObservation, UNKNOWN_AVAILABILITY, canScheduleFromClosedStore, observeAvailability, availabilityAt, staleAvailability` | Reuse. |
| `toasts.ts` | `ToastKind, ToastItem, showToast(kind, msg), dismissToast, subscribeToasts, readToasts` | Reuse (module store, `useSyncExternalStore` in `ToastHost`). Owner rule from memory: no floating toast piles on operation screens — the design's single toast is compatible (one at a time). |
| `viewport.ts` | `useMediaQuery(query)` :30, `useOnline()` :52 | Reuse. |
| `visual-viewport.ts` | `installViewportSettle()` :25; `FIXED_SELECTORS = '.shop-orderbar, .shop-bar, .shop-undo, .shop-trkfooter'` :23 | **Must add new fixed selectors (tab bar, bag bar) to this list** or iOS will leave them mid-screen. |

Other `src/` modules: `format.ts` (re-exports money-core formatting :3, `digitsOf, brazilPhoneDigits, maskPhone, isValidPhone, describeWait`), `http-contract.ts` (`ApiErrorKind, EndpointClass, ENDPOINT_TIMEOUT_MS {read: 12_000, command: 25_000}, RuntimeSchema, HttpRequestFailure, endpointClassFor, kindForHttpStatus, fetchJson`), `public-response-schemas.ts` (`sessionResponseV1, storeResponseV1, menuResponseV1, statusResponseV1, quoteResponseV1, orderResponseV1, cancelResponseV1, trackedOrderResponseV1`; `storeResponseV1` validates field-by-field and **ignores unknown keys** :298-330, while `status`, `cancel`, `trackedOrder` use `exactKeys`/`allowedKeys` — a new tracked field must be added to that allow-list), `public-api-root.ts` (`publicApiRoot(value)` → `'/api'` default), `privacy-notice.ts` (`PRIVACY_NOTICE_VERSION = '2026-09-02'`, `controllerIdentity`, `privacyNoticeLines`).

### 1.8 `src/api.ts` (1348 lines)

Exported types (name:line): `ModifierOption` :19, `ModifierGroup` :26, `MenuItem` :38 (`id, name, description, priceCents, imageUrl, galleryImageUrls?, videoUrl?, available, priceFromCents?, prepMinutes?, popularity?, modifierGroups`), `ModifierChoice` :75, `MenuCategory` :77 (`id, name, featured?, items`), `Store` :85 (`name, slug, logoUrl, currency, locale, accentColor, prepMinutes{min,max}, notice, minOrderCents, maxChangeCents, pickupMaxChangeCents?, addressLabel?, contactPhone?, timezone, description?, coverUrl?, theme?, maxOrderCents?, maxItems?, cartSession?, fulfillment{pickup,delivery}, capabilities{coupon,addressMap}, onlinePayment?, onDeliveryPayment?, paymentFirst?`), `PaymentIntent` :195 (`CASH_ON_DELIVERY | CARD_ON_DELIVERY | PIX_ON_DELIVERY | VOUCHER_ON_DELIVERY | PIX_ONLINE | CARD_ONLINE`), `OnlinePayment` :228, `OnlineCardPayment` :280, `SealedCard` :331, `OnDeliveryPayment` :384, `OnlineCharge` :399, `PaymentStatus` :416, `OrderStatus` :423, `JourneyStep` :441, `TrackedOrder` :458 (`journeyStep, promisedWindow, totalCents, placedAt, fulfillment, serverNow, rejectReason, paymentStatus, awaitingPayment?, displayCode?, scheduledFor?, paymentAction?, deliveryCode?`), `Fulfillment = "PICKUP" | "DELIVERY"` :548, `CancelOrderResult` :558, `PublicStoreStatus` :562 (`open, reason, nextOpenAt, staleAfter, serverNow`), `Coordinate` :572, `QuoteRequest` :581, `CouponRule` :635, `QuotedCoupon` :651, `Quote` :658, `PlaceOrderPayload` :703, `PlaceOrderResult` :754, `CardChallenge` :785, `class ShopError` :792 (`status, retryAfterSeconds, kind, code, schemaId, userMessage`), `SHOP_REFUSED = -1` :865, `CARD_CHALLENGE_CODE` :901, `CARD_DECLINED_CODE` :902, `sealCardIntoSnapshot` :1316, `newClientRequestId` :1336.

`BASE = \`${publicApiRoot(import.meta.env?.VITE_API_URL)}/public/v1\`` :946-948. `request()` :1045 adds `accept: application/json`, `credentials: "omit"`, timeout, and retries **once** only when `options.retry` and status 0 (`READ = {retry: true}` :1074).

| `api.*` | Method + path | Options / schema |
|---|---|---|
| `beacon(slug, body)` :1099 | `POST /public/v1/s/:slug/beacon` | fire-and-forget, `keepalive` |
| `rum(sample)` :1133 | `POST /public/v1/rum` | fire-and-forget |
| `store(slug, {signal?, from?})` :1151 | `GET /public/v1/s/:slug[?from=<origin>]` | READ, `storeResponseV1` |
| `session(slug)` :1193 | `GET /public/v1/s/:slug/session` | READ, `sessionResponseV1` |
| `menu(slug)` :1200 | `GET /public/v1/s/:slug/menu` → `{etag, categories}` | READ, `menuResponseV1` |
| `status(slug)` :1207 | `GET /public/v1/s/:slug/status` | READ, `statusResponseV1` |
| `quote(slug, payload)` :1221 | `POST /public/v1/s/:slug/quote` (body renames `previousQuoteToken` → `quoteToken`) | 25 s, no retry, `quoteResponseV1` |
| `placeOrderSnapshot(slug, snapshot, key, sealedCard?)` :1248 | `POST /public/v1/s/:slug/orders` with `Idempotency-Key: <key>`; body = frozen snapshot string with `"card":{…}` spliced by `sealCardIntoSnapshot` | 25 s, no retry, `orderResponseV1` |
| `track(slug, token)` :1266 | `GET /public/v1/s/:slug/t/:token` | READ, `trackedOrderResponseV1` |
| `cancel(slug, token, key)` :1283 | `POST /public/v1/s/:slug/t/:token/cancel` with `Idempotency-Key` | 25 s, no retry, `cancelResponseV1` |

There is **no** endpoint for: login/OTP, customer account, coupon catalogue, ratings, push notifications, branch list, or "mesa" fulfillment. `api.ts:146-148` notes the anonymous surface is "seis rotas declaradas nominalmente no contrato de CI" — adding routes has a CI contract cost outside this subsystem (**UNVERIFIED** which test; likely `check-public-store-isolation.mjs`).

### 1.9 Text dictionaries and the `dictionary-keys` build plugin

- `src/strings.ts` (1163 lines): `export const t = { store, menu, item, cart, offline, checkout, coupon, orders, fulfillment, schedule, address, payment, track, errors, contact, a11y } as const` (:15-1163). Values are string literals or arrow functions `(args) => \`…\`` (e.g. `prepReady: (min, max) => …` :24). Tone rules in header :8-14 (imperative, error says how to fix, number with unit, no "Ops!").
- `src/card-strings.ts`: `export const tc = {…}` :25, imported **only** by `state/card-form.ts` and `components/CardPaymentForm.tsx` (:9-13) — importing it anywhere in the menu tree pulls it into the entry chunk.
- **How text must be declared** (rules enforced by `dictionary-keys.mjs`, applied only in `vite build` via `dictionaryKeysPlugin` `enforce: 'pre'` `vite.config.ts:297-310`):
  1. Dictionaries are the object literals `t` (`src/strings.ts`) and `ct` (`src/courier/strings.ts`) listed in `DICTIONARIES` :52-55. `tc` is **not** in that list (not renamed).
  2. Keys are renamed by TypeScript `findRenameLocations` on the **symbol**, never by text (:17-20, :302-308). Access must be static `t.section.key`. Any object accessed by bracket (`t.x[value]`), `Object.keys`, `typeof`, spread, destructuring, or passed as an argument is marked "dynamic" and its keys (and nested objects') are left intact (:21-26, :204-258, :279-300).
  3. Objects with computed/string/shorthand-only keys are "opaque" (:170-185).
  4. The renamed program must typecheck with zero diagnostics or the build aborts with `DICTIONARY_KEYS_RENAME_BROKEN` (:348-353).
  5. Short names come from `shortName(index)` avoiding `Object.prototype` names and `then` (:61-90). Most-referenced key gets the shortest name.
  - Consequence for the redesign: keep adding phrases as static properties of `t`; never build key names dynamically; new dictionaries need registering in `DICTIONARIES` (and `dictionary-keys.test.mjs` compares renamed vs original values, 18 tests).

### 1.10 Telemetry, RUM, beacon, client errors

- `src/telemetry.ts`: `FUNNEL_RUNGS = ["cart","checkout","address"]` :53; `TRAFFIC_ORIGINS` :82 (six closed words); `trafficOriginOf(referrer, selfHost)` :150; `currentTrafficOrigin()` :178; `StorefrontBeacon` :193; `MAX_ERRORS = 4`, `MAX_BEACONS = 8` :220-221; `createStorefrontTelemetry({send})` :239; `armStorefrontTelemetry(send)` :339 (listens to `CLIENT_ERROR_EVENT`); `reachedFunnelRung(rung)` :346 (called from `App.goTo` and `useCart.add`). No cookies/storage (:77-78).
- `src/rum.ts`: `RumMetric = "lcp"|"inp"|"cls"`, `RumSample {version:1, app:"menu", route, metric, value, connection, device}` :33-42; `rumSampleRate(env)` reads `VITE_RUM_SAMPLE_RATE` (default 0 = off); `createRumReporter`, `attachWebVitals(reporter)` (PerformanceObserver buffered), `armRum(send, env?)` :262.
- `src/client-error-telemetry.ts`: `CLIENT_ERROR_EVENT = "restaurant-os:client-error"` :1, `ClientErrorDiagnostic {version, surface, failureType, routeClass, releaseSha, fingerprint}` :3, `routeClassOf(pathname)` :18, `buildClientErrorDiagnostic` :36, `reportClientError(error, surface)` :68 (uses `import.meta.env.VITE_APP_COMMIT` defined at build, `vite.config.ts:634`).
- New screens/routes: `routeClassOf` (client-error-telemetry.ts:18) and the RUM `route` classification will need new route classes — **UNVERIFIED** whether the server-side DTO (`services/api/src/observability/rum-sample.dto.ts`, `public-store/dto/storefront-beacon.dto.ts`) whitelists route classes; check before adding.

### 1.11 `localStorage` keys in use

| Key | Writer | TTL / notes |
|---|---|---|
| `shop:cart:v1:<slug>` | `state/cart.ts:46-48, 387` | 24 h envelope (`CART_TTL_MS`) |
| `shop:customer:v2` | `state/customer.ts:48` | 30 d; only when `remembered` |
| `shop:orders:v1` | `state/order-history.ts:62` | 90 d, max 5 orders, all slugs in one key |
| `shop:public-order:v3:<slug>` (legacy `v2` read for migration) | `state/public-order-transaction.ts:139-146` | prepared 30 min, recovery 7 d, snapshot max age 30 d; max 3 confirmed tombstones |
| `mawall:menu:favorites:v1:<encodeURIComponent(slug)>` | `components/useMenuFavorites.ts:13` | no TTL, max 100 ids |
| `mawall.3ds.<32hex>` | `screens/DoneScreen.tsx:1229-1245` | 10 min, single-use record read by `public/3ds.html` |
| Web Locks / localStorage lease for submission | `public-order-transaction.ts:786-851` (`withOrderSubmissionLock`) | fallback lease for browsers without `navigator.locks` |

Nothing payment-related (QR text, `creq`, card token) is ever persisted (`App.tsx:319-336`, `api.ts:523-545`).

---

## 2. Styling

### 2.1 CSS files, layers, load order

Load order is `main.tsx:18-36` (see §1.1); the **cascade is decided by `@layer`**, not import order (`shop-tokens.css:1-25`). Layer map enforced by `css-cascade.test.mjs:52-63` (`LAYER_OF`):

| File | Lines | Layer | Content |
|---|---|---|---|
| `shop-tokens.css` | 534 | `tokens` (declares order at :25) | design tokens, dark theme blocks, `--ros-*` bridge |
| `shop.css` | 948 | `base` | v1 generation: reset, address/checkout legacy, `.shop-*` primitives |
| `shop-v2.css` | 3546 | `components` | storefront v2: identity, catalogue, cards, sheets, order panel, icons |
| `shop-checkout.css` | 1527 | `components` | `shop-co__*`, `shop-done2`, `shop-track` (checkout/confirmation) |
| `error-boundary.css` | 37 | `components` | failure screen |
| `shop-rodada2.css` | 576 | `screens` | offline banner, toasts, skeletons, two-column confirmation |
| `shop-paridade.css` | 2714 | `screens` | "mockup literal" geometry of the previous approved mockup (`docs/mockups/loja-alvo.html`) |
| `shop-experience.css` | 576 | `screens` | (no header comment) experience polish |
| `checkout-experience.css` | 284 | `screens` | checkout copy/map fallback polish |
| `shop-accessibility.css` | 336 | `a11y` (last word) | targets `max(2.75rem, var(--store-target-*, 0px))`, focus, reflow, forced-colors, reduced motion |

Rules a new sheet must satisfy (`css-cascade.test.mjs`): be listed in `LAYER_OF`; be wholly wrapped in one `@layer <name> {…}` block (:120-150); never declare `@layer a, b;` order (only `shop-tokens.css`); `font-size` only as `var(--store-text-*)` / `var(--store-glyph-*)` / `inherit` (:66-90); `!important` count exactly equal to `IMPORTANT_BUDGET[sheet]` (:100-125 — a new sheet needs a budget entry); no `font-size … !important`. Additional checks: cursor `pointer` only on TSX-rendered controls; all a11y target floors read `--store-target-block`.

Vite `cssCodeSplit: true` (`vite.config.ts:771`): today every sheet is imported by `main.tsx`, so all CSS lands in one `index-*.css` (152,017 B raw / 22,043 B br) plus `courier-*.css`. A sheet imported only from a lazy screen would ship with that chunk — but the cascade comment (:763-769) warns that late-loaded sheets still need `@layer` to keep order (which is now in place), so **screen-specific CSS can move into lazy chunks** as long as each file is in a declared layer.

### 2.2 Tokens (`shop-tokens.css`, `@layer tokens`, `:root`)

- Fonts: `--store-font-display: 'Space Grotesk Variable', 'Space Grotesk', system-ui, sans-serif` :76; `--store-font-ui: 'Hanken Grotesk Variable', 'Hanken Grotesk', system-ui, -apple-system, sans-serif` :78. (The design uses the same two Google families — no new font needed.)
- Type scale (5 steps, clamp): `--store-text-display: clamp(1.75rem, 1rem + 4vw, 2.5rem)`, `--store-text-title: clamp(1.375rem, 1.1rem + 1.6vw, 1.75rem)`, `--store-text-item: 1.125rem`, `--store-text-body: 1rem`, `--store-text-support: 0.9375rem` :96-100; roles `--store-text-hero/section/small` :105-107; `--store-text-label: 0.875rem` (14 px floor) :114; `--store-text-price(-lg)` :121-122; glyphs `--store-glyph-ghost/cover/clock/hero` :128-131; tracking/line-height `--store-track-label: 0.06em`, `--store-track-tight: -0.02em`, `--store-lh-display 1.15 / title 1.25 / body 1.55` :144-148.
- Icons `--store-icon-sm/md/lg/xl = 1/1.25/1.5/2.25rem` :156-159.
- Space `--store-space-1..8 = 0.25/0.5/0.75/1/1.5/2/3/4rem` :162-171; `--store-gutter: clamp(1rem, 3vw, 2rem)` :173; `--store-pill-inset: 0.875rem` :176.
- Targets `--store-control: 3rem`, `--store-tap-min: 2.75rem` :184-185.
- Radii `--store-radius-sm: 0.625rem`, `-md: 1rem`, `-lg: 1.25rem`, `-sheet: 1.5rem`, `-pill: 999px` :188-193.
- Shadows `--store-shadow-sm/md/lg` (warm rgba(60,42,28,…)) :201-206; `--store-shadow-inset` :279; `--store-shadow-cat` :305.
- Motion `--store-ease`, `--store-dur-micro 120ms / standard 200ms / enter 300ms / hero 450ms`, `--store-ease-exit/enter/spring` :208-233.
- Light theme colours :238-305: `--store-bg #f7f3ed`, `--store-surface #ffffff`, `--store-surface-raised #fffdfa`, `--store-text #1c1917`, `--store-text-muted #6b6259`, `--store-text-faint #746a60`, borders `rgba(28,25,23,.07/.16/.47)` (`--store-border`, `-strong`, `-ui`), `--store-hairline`, `--store-brand #c63817`, `--store-brand-strong #a93017`, `--store-brand-soft #fbe9e2`, `--store-brand-contrast #ffffff`, `--store-success #1c6144`, `--store-success-soft #dcefe3`, `--store-warning #8a5a00`, `--store-danger #a3231f`, `--store-field #efe8dd`, `--store-chip #ece3d6`, `--store-success-fill #1c6144`, `--store-success-onfill #ffffff`, `--store-brand-ring: color-mix(in srgb, var(--store-brand) 35%, transparent)`.
- The design's `#f7f3ed` paper, `#1c1917` ink, `#c63817` accent, `#1c6144` success, `#ece3d6` chip, `#fbe7cc` promo band all already exist as tokens or are one token away (promo band `#fbe7cc`/`#6b3408` is new).
- Bridge `--ros-*` → `--store-*` :434-470 (505 legacy uses); orphan fixes :497-515 including `--shop-bar-height: calc(3.625rem + var(--store-pill-inset))` :505 (reserve under the floating pill — a **tab bar will need its own reserve token**).

### 2.3 Dark theme mechanism

- Attribute on `<html>`: `data-theme` ∈ `light | dark | auto`, set by `applyTheme(resolveTheme(store.theme))` (`state/accent.ts:190-203`, `App.tsx:1025-1027`). Default is **light**, not system (`accent.ts:176-192`).
- Tokens: `:root[data-theme='dark'] {…}` :317-371 and `@media (prefers-color-scheme: dark) { :root[data-theme='auto'] {…} }` :373-415 (identical values: bg `#17161a`, surface `#201f24`, raised `#29272e`, text `#f5f1ea`, brand coral `#ff6b4a`, contrast `#171719`, etc.). Any new theme-dependent value must be written in **both** blocks (`shop-rodada2.css` header restates this rule).
- `index.html` `theme-color` metas are per `prefers-color-scheme`; `serve.mjs` injects the branch accent as an unconditional `theme-color` before them (`serve.mjs:653-657`).

### 2.4 Accent runtime (`state/accent.ts`)

`deriveAccent(hex)` builds light/dark palettes using `parseHex, mix, raiseForDark, onBrandAccessible, contrastRatio` from `apps/web/src/design-system/v2/accent-runtime.ts`; `accentStyleSheet(hex)` returns three rules (`:root, :root[data-theme='light']`, `:root[data-theme='dark']`, `@media dark :root[data-theme='auto']`) setting only `--store-brand`, `--store-brand-strong`, `--store-brand-soft`, `--store-brand-contrast` (:131-169). Injected as `<style id="shop-accent">` appended to `<head>` **outside any layer** so it beats `@layer tokens` (`App.tsx:999-1014`). `accent.test.ts` resolves the whole chain.

### 2.5 Fonts

`@fontsource-variable/space-grotesk` and `@fontsource-variable/hanken-grotesk` 5.3.0 (`package.json:24-25`), `wght.css` only. Six woff2 subsets emitted (latin, latin-ext, vietnamese × 2), 111,552 B raw total vs 122,880 budget. `html-head-hints.mjs:39-68` preloads exactly the two `latin` files (build fails with `FONT_PRELOAD_ASSETS_NOT_FOUND` if the asset pattern changes). `state/fonts.ts` holds first paint ≤350 ms until `1rem "Hanken Grotesk Variable"` and `700 1rem "Space Grotesk Variable"` load. A third family is "proibida" (`performance-budget.test.mjs:58-59`).

### 2.6 Viewport / visual viewport

- `<meta viewport … viewport-fit=cover>`; safe-area handling is per consumer in CSS (`shop-tokens.css:503-504`).
- `state/viewport.ts`: `useMediaQuery` (`useSyncExternalStore`, cached `MediaQueryList`), `useOnline`. Desktop breakpoint used by App: `(min-width: 62rem)` (992 px) — same as `shop-v2.css` layout switch (gate comment `check-menu-browser-quality.mjs:384-386`).
- `state/visual-viewport.ts`: on `visualViewport` `resize`/`scroll`, toggles `will-change` on `.shop-orderbar, .shop-bar, .shop-undo, .shop-trkfooter` to force iOS to reposition fixed elements (:23-49). Installed once in `App.tsx:1718`.
- `MobileOrderBar` hides while an input is focused (keyboard open) (`OrderPanel.tsx:606-612`).

---

## 3. Constraints

### 3.1 CSP (`vite.config.ts:445-479`, emitted into `<meta http-equiv="Content-Security-Policy">` at build; verified in `dist/index.html`)

```
default-src 'self';
script-src 'self' https://sdk.mercadopago.com;
style-src 'self' 'unsafe-inline';
img-src 'self' data: https:;
media-src 'self' https:;
font-src 'self' data:;
connect-src 'self' https://sdk.mercadopago.com https://api.mercadopago.com https://secure-fields.mercadopago.com https://api-static.mercadopago.com https://www.mercadolibre.com [+ origin(VITE_API_URL) when absolute];
frame-src https://sdk.mercadopago.com https://secure-fields.mercadopago.com https://api-static.mercadopago.com https://www.mercadolibre.com;
base-uri 'none'; form-action 'none'; object-src 'none'
```
- `serve.mjs:764-828` rewrites `script-src 'self' https://sdk.mercadopago.com` per response to `script-src 'nonce-<b64>' 'self' https://sdk.mercadopago.com https://www.mercadopago.com` and injects `<script src="https://www.mercadopago.com/v2/security.js" view="checkout" output="deviceId" nonce=… async>`. It matches the **exact built string** `BUILT_SCRIPT_SRC` — change the `script-src` text and the device profile silently stops (contract test `storefront-meta.test.mjs:906`).
- Response headers (`serve.mjs:851-871`): `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: origin-when-cross-origin`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `Permissions-Policy: camera=(), microphone=(), payment=(), usb=(), geolocation=(self)`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: cross-origin`. Tracking paths add `X-Robots-Tag: noindex…`, `Referrer-Policy: no-referrer`, `Link: <canonical>` (:930-938).
- The policy is **mirrored three times** and compared by tests: `vite.config.ts`, `src/state/card-tokenization.ts` (`CARD_*_ORIGIN`), `scripts/lib/hermetic-vite-build.mjs:116-200` (`menuContentSecurityPolicy`); a mismatch fails the release-candidate build with `HERMETIC_VITE_MENU_CSP_MISMATCH` (`vite.config.ts:608-614`). The CSP string is also an input to `configFingerprint` (`public-config-fingerprint.mjs:112-117`).
- Implications for the design: `img-src https:` already allows any HTTPS product/banner image; `style-src 'unsafe-inline'` allows inline styles (used for `--h` hue); **no inline `<script>`**, no external analytics/OTP widgets, no Google Fonts (`font-src 'self' data:`); external iframes only MP. A WhatsApp OTP flow must go through our own API (`connect-src`).
- `assertPublicMapboxToken` (:174-183): `VITE_MAPBOX_PUBLIC_TOKEN` must be empty or start with `pk.`; build fails otherwise.
- Public config keys frozen: `MENU_PUBLIC_CONFIG_KEYS = ["VITE_API_URL", "VITE_MAPBOX_PUBLIC_TOKEN", "VITE_RUM_SAMPLE_RATE"]` (`public-config-fingerprint.mjs:37-43`); `apps/web/src/lib/public-config-fingerprint.test.mjs` scans `apps/menu/src/**` for `import.meta.env.VITE_*` and requires every used key to be declared and vice-versa. **A new `VITE_*` variable must be added there** (and to the hermetic profile).

### 3.2 `performance-budget.test.mjs` — exact numbers

- `LIMITS = { entryJs: 112*1024 = 114,688; totalJs: 152*1024 = 155,648; css: 72*1024 = 73,728; fonts: 120*1024 = 122,880 }` (:61-66). JS and CSS measured as **Brotli quality 11 of each file, summed** (:75-78, :102-106); fonts measured **raw** bytes (:107-109). Entry = the single `dist/**/index-*.js` (:91-100, asserts exactly one). All `.js` under `dist/` recursively, including `courier-*.js` and `3ds.js`.
- Test 2 (:123-150): `CheckoutScreen-*`, `AddressStep-*`, `DoneScreen-*` chunks must exist.
- Test 3 (:165-192): every `.css` in `dist` must be referenced by some `.html` or `.js`.
- Skips when `dist/` is absent unless `MENU_ARTIFACT_REQUIRED=1` (:81-86).
- Measured today (dist from `73bcc5fb`, built 2026-09-29T14:36Z): `index-CNhPiZa6.js` 81,242; `schedule-*.js` 13,687; `CheckoutScreen-*` 6,334; `DoneScreen-*` 5,252; `jsx-runtime-*` 4,656; `CardPaymentForm-*` 4,537; `AddressStep-*` 4,432; `courier-*` 34,821; `3ds.js` 520 → **total 155,481 B, headroom 167 B**. CSS 32,424 B. Fonts 111,552 B. History: limits were raised 27/08/2026 by owner decision (entry 88→112, total 104→152, css 40→72) (:43-60); the rule "split or remove code before raising a budget" still applies for accidental growth.

### 3.3 Browser gates (`scripts/check-menu-*.mjs`)

**`scripts/check-menu-browser-quality.mjs`** (268 KB, 6,640 lines) — the ratchet.
- Requires a built `apps/menu/dist` (:141) and Chromium (`CHROME_BIN`, CI uses `/usr/bin/google-chrome`); serves it with the real `serve.mjs`; drives Chromium via raw CDP imported from `check-web-browser-quality.mjs` (:127-137). Report `--report=<path relative to restaurant-os>` (:160-171). **Run from PowerShell, never Git Bash; no screenshots** (:98-111).
- Measures per journey × viewport: `steps`, `typedFields`, `quoteCalls`, `deadControls`, `coveredControls`, `undersizedDestructive` (44 px), `ctaBelowFold`, `lowContrastText` (WCAG computed), `unmeasurableContrast`, `runtimeErrors`, plus journey-specific `derived` (:5880-5904). Counting rule: one interaction = one step; typing a field counts a step and a typed field; scrolling is not a step (:24-30).
- Viewports: ratchet `mobile 390×844` and `desktop 1280×800` (:399-402); PUB-03 absolute matrix `mobile-320/360/390` + `desktop`, light/dark/forced-colors/text-200%/android-slow-network/slow-cpu(4×)/motion scenarios (:405-500). Budgets: LCP 2.5 s / INP 200 ms "good" except slow-cpu (4 s / 500 ms); INP verdict = median of `PUB03_INP_RUNS = 3` (:1486).
- Journeys (`JOURNEYS` :2670-3040): `pickup-simple`, `delivery-simple`*, `modifier-item`, `cart-eight-items`, `fix-quantity-from-checkout`, `pix-online`†, `card-online`†, `coupon-applied`‡, `coupon-refused`‡, `voucher-on-delivery`‡, `courier-portal`, `courier-portal-dark`, plus `delivery-pin-adjust`* (:5862). Conditional flags: `*--include-conditional-delivery`, `†--include-conditional-online-payment`, `‡--include-conditional-public-link` (:513-580). Scope filters: `--journey=<id>`, `--viewport=<mobile|desktop>`, `--pub03-scenario=<id>` (:781-791).
- Determinism (:44-77, :4484-4700): a harness `globalThis.__menuGate` is injected before the app's first script: `Date` replaced by a controllable clock (`advanceClock`), every `setTimeout/setInterval` with delay ≥1000 ms is **registered and never scheduled**, `fetch` for `/public/v1/*` is a state-machine double (`STORE_FIXTURE`, `MENU_FIXTURE`, `QUOTE_FIXTURE`), the card SDK and device profile are doubles, `waitForStableStructure` waits for DOM class fingerprint to stabilise (:6484-6532). **New screens must not depend on long timers for first paint** and must keep the same fixture-driven flows working.
- DOM contract the gate touches (selectors): `.shop-layout`, `.shop-card__add`, `.shop-card__hit`, `.shop-orderbar__btn`, `.shop-sheet .shop-order__cta`, `.shop-layout__aside .shop-order__cta`, `.shop-co`, `.shop-co__back`, `.shop-co__optional > summary`, `.shop-co__optional[open] textarea`, `.shop-co__consent`, `.shop-co__couponopen`, `.shop-coupon-chip`, `.shop-change__choice label:first-child`, `.shop-bar button[type=submit]`, `.shop-field input[autocomplete=…]`, `.shop-quote`, `.shop-resolved`, `.shop-pay__expand .shop-pay__note`, `.shop-cardpay`, `.shop-pix__code`, `.shop-paid`, `.shop-done2`, `.shop-conf__cta`, courier `.crun*`. Renaming any of these breaks the journeys (the ratchet compares numbers, not selectors, but the driver needs them to exist).
- Baseline: `scripts/baselines/menu-browser-quality.json` `{version: 2, purpose, countingRule, updateCommand, safetyDecisions[], entries{"<viewport>:<journey>": {numbers, evidence}}, pub03Performance{…}}`. Ratchet fails when any number **rises**; improvements only warn (:36-42). Vitals: CLS ratchet (+0.02 fails), LCP/INP informational vs baseline (drift >25 % and >100 ms reported), absolute budgets fail (:6060-6150).
- **Rebaseline commands** (must be run after a rebuild, from `restaurant-os/`, PowerShell):
  - beta profile: `pnpm check:menu:browser:update` (= `node ./scripts/check-menu-browser-quality.mjs --update-baseline`)
  - all conditional journeys: `node ./scripts/check-menu-browser-quality.mjs --update-baseline --include-conditional-delivery --include-conditional-online-payment --include-conditional-public-link`
  - scoped: add `--journey=<id>` / `--viewport=<name>`; unmeasured entries are preserved (`mergeBaselineEntries` :6252-6260).
  - Numbers that intentionally get worse (e.g. an extra tap) must be recorded in `safetyDecisions` (`pub03-contract.test.mjs:417` "catraca registra somente os passos explicitamente aprovados"; existing entries show the format).
  - Reports for CI: `--report=artifacts/menu-browser-quality/<profile>-<sha>.json`; CI runs the beta pass and the online-payment+public-link pass (`.github/workflows/ci.yml:628-649`), with `BROWSER_QUALITY_SOURCE_SHA`.
  - Pure-function tests for the gate: `scripts/tests/menu-browser-quality-{baseline,inp,performance,public-link}.test.mjs`.

**`scripts/check-menu-mobile-operations.mjs`** (22 KB): `node ./scripts/check-menu-mobile-operations.mjs [--case=<id>] [--report=<path>]` (default `.tmp/mobile-checkout-operations.json`). Four cases: `decline-to-pix-320-light`, `lost-response-replay-390-dark`, `lost-response-reload-360-light`, `slow-card-reduced-viewport-430-dark` (:53-83). Imports `createSpaServer` from `serve.mjs` and fixtures/session from the browser-quality gate; hashes the served artifact. Not in `package.json` scripts nor CI; evidence in `docs/reviews/mobile-checkout-operational-validation-2026-09-23.md`. No baseline file — assertions inline.

**`scripts/check-menu-payment-recovery.mjs`** (13 KB): `node ./scripts/check-menu-payment-recovery.mjs [--report=<path>]` (default `.tmp/menu-payment-recovery.json`), viewport 390×844, proves idempotent replay of `POST /orders` after a lost response (same `Idempotency-Key`, same snapshot bytes, card token not re-sent) using a `sessionStorage` journal `quality-server-order-journal` (:66-110). Not in CI; evidence `docs/releases/evidence/menu-payment-recovery-2026-09-23.md`. No baseline file.

### 3.4 Contract tests that read source files as text (will break on a rewrite unless preserved)

`apps/menu/*.test.mjs` and `src/*.behavior.test.ts` pin literal source patterns. The most consequential:
- `pub03-contract.test.mjs`: `Sheet.tsx` must keep `role="dialog"`, `aria-modal="true"`, `sibling.inert = true`, `focusin`, `Escape`, `Tab`, `opener.focus({ preventScroll: true })` (:7-22); `FulfillmentPicker` fieldset/legend/radio, `PaymentSelector` `<fieldset className="shop-change">` (:24-31); no `behavior: "smooth"` in App/CategoryNav/ProductConfigurator/MenuScreen (:33-46); `StoreHero` carries `<h1>`, `App.tsx` must match `/step === "menu" \? \([\s\S]{0,400}<StoreHero/`, `StoreBar` must not contain `<h1>`, `StoreInfoDrawer` must use `<Sheet` (:140-194); `<FulfillmentPicker` in both `MenuScreen.tsx` and `CheckoutScreen.tsx`, `const changeFulfillment = useCallback` with `setQuote(null)` + `setCouponCode("")`, exactly **2** occurrences of `onFulfillmentChange={changeFulfillment}` in App.tsx (:196-226); `<RecentOrderStrip`, `<RecentOrderList`, `reorderPastOrder`, `trackPastOrder`, `rebuildCart(order, available)` in App.tsx, strip without `.map(` (:228-262); `id="conteudo-principal"` in MenuScreen, AddressStep, CheckoutScreen, DoneScreen, PublicErrorBoundary; skip link in main.tsx (:264-283); AddressStep `withoutNumber`, `type="checkbox"`, `<output…pinValue`, arrow keys, `pinReset`, no `role="application"` (:285-296); CheckoutScreen single `const formattedTotal =` (:298+); tracking/clipboard/media/copy checks (:309-415); ratchet safety decisions (:417).
- `src/first-paint.behavior.test.ts`: `App.tsx` must contain `const openItem = useCallback(` and `onPick={openItem}`; `MenuScreen.tsx` must contain `useDebouncedValue(term, SEARCH_DEBOUNCE_MS)`, `discoverMenu(categories ?? [], query, filters, sort, favorites)`, `value={term}`; `ProductCard` must stay `memo(function ProductCard(`; `useCart` must `return useMemo(() => ({ lines,` (:36-81).
- `src/paid-seal.behavior.test.ts`: DoneScreen literals `paymentStatus === 'PAID' ? 'shop-pix is-paid' : 'shop-pix'`, `<PaidSeal />`, `shop-paid__ring/tick`, `@keyframes shop-paid-ring/tick` in CSS (:29-76).
- `pix-resume-contract.test.mjs`: DoneScreen `charge: chargeDaSessao,`, `const [charge, setCharge] = useState<…| null>(chargeDaSessao)`, `if (result.paymentAction !== undefined) {`, `setCharge(result.paymentAction);` (:36-57); schemas `exactKeys(acao, ["qrCodeText", "qrCodeImageUrl", "expiresAt"]` (:66-73).
- `error-boundary-contract.test.mjs`: surfaces `public-application` (main.tsx) and each `surface="…"` in App.tsx; boundary text "Seu pedido e os dados já preenchidos continuam guardados", "Falar com o restaurante"; `api.ts` `accept: "application/json"`, `requestInit.body === undefined`, `schema: <name>` per response schema (:13-37).
- `order-transaction-contract.test.mjs`: App.tsx must `throw new ShopError(SHOP_REFUSED, t.errors.storageRequired)` (:24-26).
- `head-hints.test.mjs`, `serve-assets.test.mjs`, `storefront-meta.test.mjs` (41 tests on `serve.mjs`), `3ds-challenge-origin.test.mjs`, `courier-*.test.mjs`, `dictionary-keys.test.mjs`, `css-cascade.test.mjs`, `money-core-build-contract.test.mjs`, `public-response-schemas.test.mjs`, `rum.test.mjs`, `telemetry.test.mjs`, `client-error-telemetry.test.mjs`, `http-contract.test.mjs`.
- Behavior tests render components with `apps/web/src/lib/test-support/component-harness.mjs` (`loadComponent`, `mount`, `click`, `act`) — the house way to unit-test React without a DOM library; new screens should get the same kind of test.

### 3.5 `serve.mjs` — how the app is served

- Env: `PORT` (8080), `HOST` (0.0.0.0), `SPA_DIR` (`dist`), `STOREFRONT_API_URL` (fallback `VITE_API_URL`; empty = no meta injection) :48-86, `STOREFRONT_PUBLIC_ORIGIN` validated at boot (`https://` host only; `http://` only for localhost) :103-169.
- Routes: `/healthz` → version manifest JSON (503 if unreadable) :1049-1064; `/version` alias → `/version.json` (no-store) :1067-1071; `GET /courier.html` → 404 :1066; `/pedir/e/<token>` → `courier.html` :1067-1071; path traversal → 400 :938-957; method ≠ GET/HEAD → 405.
- **SPA fallback** :1087-1099: unknown path without extension → `index.html`; with extension (or courier route) → 404.
- HTML pipeline per response (never cached) :1125-1137: `storefrontHtml` (slug from `STORE_PATH`, fetches `GET ${API}/public/v1/s/:slug` and `/menu` in parallel with 1.2 s timeouts, cache 60 s hit / 15 s miss / 200 entries :250-372; injects `og:*`, `description`, `<link rel=icon>` (SVG initials fallback), `twitter:card`, `og:url` + canonical, unconditional `theme-color` accent, JSON-LD with menu sections ≤150 items :600-690; replaces `<title>`) → `hardenTrackingHtml` (`noindex` on `/p/:token`, canonical to store) :888-923 → `withDeviceProfile(nonce)` :778-822.
- Cache-Control: `.html` and `/version(.json)` `no-store`; hashed assets `public, max-age=31536000, immutable` :960-968. Compression by `serve-assets.mjs` (brotli q5 first then q11 in background, gzip, memo by `path:mtime:size`, `warmAssets()` after listen).
- Because SPA fallback covers any extension-less path, **new client routes need no server change**; but `TRACKING_PATH` (:173-174) and the robots/canonical hardening only recognise `/pedir/:slug/p/:token` — a new tokenised route (e.g. `/pedir/:slug/avaliar/:token`) would need `serve.mjs` + `storefront-meta.test.mjs` changes to stay `noindex`.

### 3.6 Build, test, typecheck commands

From `restaurant-os/`:
- `pnpm --filter @restaurant-os/menu typecheck` → `tsc --noEmit` (`package.json:19`; `tsconfig.json` includes `src`, excludes `src/**/*.test.ts`, `allowImportingTsExtensions`, `verbatimModuleSyntax`, `noUnusedLocals/Parameters`).
- `pnpm --filter @restaurant-os/menu test` → `node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs` (Node type-stripping; imports use `.ts` extensions).
- `pnpm --filter @restaurant-os/menu build` → prebuild `node ../../scripts/build-injected-deps.mjs @restaurant-os/money-core`, then `tsc -b && vite build && vite build --config vite.courier.config.ts` (do **not** run in this phase).
- `pnpm --filter @restaurant-os/menu dev` → `vite --host 127.0.0.1 --port 5176` with proxy `/api → http://127.0.0.1:3333` (`vite.config.ts:793-798`), `predev` builds money-core.
- CI contract: `node ./scripts/check-frontend-contracts.mjs --app=menu` (build then the package's `node --test …`), `pnpm check:public-store-isolation`; `pnpm gate:local` includes `--build-only` and `--test-only` stages for menu (`scripts/gate-local.mjs:376-438,1408-1413`).
- Engines: `node 22.23.3` (`restaurant-os/package.json:7`); machine has v24.16.0 (pnpm warns; typecheck still passes). Memory notes a portable Node 22.23.2 exists for gate runs.

### 3.7 Courier portal shares the artifact

`src/courier/*` is a separate vanilla-TS document (`courier.html`, `vite.courier.config.ts`, CSP `default-src 'none'` `vite.config.ts:501-522`), built second into the same `dist/` (`emptyOutDir: false`), and its 34,821 B br chunk **counts in `totalJs`**. Out of scope for the redesign but it is the reason the total budget has 167 B left.

---

## 4. Recommendations for the 13-screen "Loja App v5" rebuild

### 4.1 Design inventory (from `Loja App.dc.html` script, `docs/mockups/loja-app-v5/`)

Screens (`start` prop enum): `home` (variants `capa|promo`), `product` (`pagina|sheet`), `builder` (half-and-half "Monte sua travessa"), `cart`, `checkout` (`unico|etapas` 3 steps Receber/Pagar/Revisar), `card` (3-D card that flips on CVV, installments), `pix` (QR + copy, timer, "Já paguei"), `tracking` (4 steps per mode + notification), `rate` (stars + tags), `orders` (past orders, "pedir de novo", rate), `coupons` (catalogue with apply), `account` (profile, addresses, payment methods, notifications toggles, preferred branch, loyalty points/rewards), `login` (WhatsApp number → 4-digit OTP, or continue as guest). Overlays: tab bar (`home, orders, coupons, account`, badge when an order is active — script line 349), bag bar ("Ver sacola"/"Agendar pedido" when closed — 199), toast (single, 1.9 s — 135), notification banner (3.4 s — 136), branch switcher sheet (`matriz|calhau|cohama` — 24, 201-203), welcome coupon popup `BEMVINDO15` (204, 360), payment overlay (`processing|3ds|ok` — 346). Modes: `entrega|retirada|mesa`; `when: agendar`. Data models the design assumes: branches with `open, eta, rating, dist, hours`; saved addresses; saved card; coupons `{code,title,rule,until}`; past orders with stars; loyalty `pts` and rewards.

### 4.2 Navigation without a router library — extend `state/steps.ts`

The existing mechanism (pure `Step` ↔ path map, `goTo` pushState, `popstate` handler, `bootRoute` demotion, `data-step-title` focus) already is a router; extend it rather than add a library (recorded decision `steps.ts:18-19`, `vite.config.ts:113`).

Proposed `Step` union and segments (all under `/pedir/:slug`):

| Step | Path | Boot rule (`bootRoute`) | Lazy? |
|---|---|---|---|
| `menu` (home) | `/` | — | no (entry) |
| `product` | `/produto/:productId` | needs menu; renders home underneath for the `sheet` variant | no (configurator already in entry) |
| `builder` | `/montar/:productId` | as product | yes |
| `cart` | `/sacola` | keep (cart is persisted) | no (OrderPanel in entry today) |
| `checkout` | `/fechar` | keep; `?etapa=2` or state for steps variant | yes (existing) |
| `address` | `/endereco` | existing `enforceAddressBoot` | yes (existing) |
| `card` | `/cartao` | demote to `checkout` (needs cart + policy) | yes (CardPaymentForm chunk) |
| `pix` | `/p/:token` with `awaitingPayment`/`paymentAction` (server-rehydrated) — **not** a separate path | — | yes (DoneScreen) |
| `done`/`tracking` | `/p/:token` (+ `/enviado` demoted as today) | existing | yes |
| `rate` | `/p/:token/avaliar` | needs token; demote to `/p/:token` if no rating API | yes |
| `orders` | `/pedidos` | keep (device history) | yes |
| `coupons` | `/cupons` | keep | yes |
| `account` | `/conta` | keep | yes |
| `login` | `/entrar` | keep | yes |

Implementation notes:
- `routeFromPath` today only matches fixed segments (`steps.ts:76-79`); add parameterised matchers for `produto/:id`, `montar/:id`, `p/:token/avaliar` (mirror the `TOKEN` regex style) and extend `Route` with `productId?`. `pathFor` must stay the exact inverse (tested in `steps.test.ts`).
- Keep `goTo` as the single forward-navigation point (funnel telemetry, `submissionLocked` guard `App.tsx:541`); the tab bar calls `goTo`. While `submissionLocked`, tab taps must be refused exactly as `goTo` refuses today (the `popstate` handler re-pushes `checkout` :768-775).
- `bootRoute`'s "memory-only screens demote" rule (:107-111) generalises: `card` without cart → `checkout`; `pix`/`rate` without token → `menu`.
- `restoredFulfillment`/`enforceAddressBoot` stay; add a `mode` for `mesa` only if the API grows it (§4.6).
- Tab bar visibility: design shows tabs only on `home, orders, coupons, account` (script line 349) — derive from `step`, not from a separate state.
- `data-step-title` per screen keeps the scroll-to-top + focus effect working (`App.tsx:815-828`); every screen must also carry `id="conteudo-principal"` (pinned test §3.4).
- `PublicErrorBoundary` surfaces: add `public-<screen>` per new screen and register them in `error-boundary-contract.test.mjs:15`.

### 4.3 Where new screens should live

- `src/screens/<Name>Screen.tsx` one file per design screen: `HomeScreen.tsx` (replace `MenuScreen.tsx` + `StoreHero`/`StoreBar` composition), `ProductScreen.tsx` (page variant; wraps existing `ProductConfigurator` logic), `BuilderScreen.tsx`, `CartScreen.tsx`, `CheckoutScreen.tsx` (rework: single + 3-step), `AddressStep.tsx` (keep, restyle), `CardScreen.tsx` (wraps `CardPaymentForm`), `TrackingScreen.tsx` (from `DoneScreen`; Pix block extracted to `PixPanel.tsx` component), `RateScreen.tsx`, `OrdersScreen.tsx` (from `RecentOrders`), `CouponsScreen.tsx`, `AccountScreen.tsx`, `LoginScreen.tsx`.
- Overlays in `src/components/`: `TabBar.tsx`, `BagBar.tsx` (evolve `MobileOrderBar`), `NotificationBanner.tsx`, `BranchSwitcher.tsx` (uses `Sheet`), `WelcomeCouponPopup.tsx` (uses `Sheet`/dialog), `PaymentOverlay.tsx`. Keep `Sheet.tsx` as the only modal implementation (pinned rationale `pub03-contract.test.mjs:183-186`).
- Register lazy screens in `state/lazy-screens.ts` with `recoverableLazy` and add prefetch triggers (first cart item → checkout; choose card → card; order placed → tracking).
- Styling: one new sheet per screen family inside `@layer screens` (or a single `shop-app.css`), registered in `css-cascade.test.mjs` `LAYER_OF` + `IMPORTANT_BUDGET`; new tokens (promo band, tab bar height reserve, e.g. `--shop-tabbar-height`) in `shop-tokens.css` in **all three theme blocks**; add fixed selectors to `visual-viewport.ts:23`.
- Strings: extend `t` with new sections (`tabs`, `home`, `product`, `builder`, `coupons`, `account`, `login`, `rate`, `notify`) as static keys.

### 4.4 Reusable as-is (no or trivial changes)

`state/cart.ts`, `state/coupon.ts`, `state/customer.ts`, `state/order-history.ts`, `state/schedule.ts`, `state/quote-session.ts`, `state/checkout-rules.ts`, `state/checkout-failure.ts`, `state/public-order-transaction.ts` (**do not touch**), `state/online-payment.ts`, `state/card-tokenization.ts`, `state/card-form.ts`, `state/journey.ts`, `state/store-availability.ts`, `state/next-open.ts`, `state/menu-view.ts`, `state/menu-discovery.ts`, `state/modifiers.ts`, `state/product-media.ts`, `state/serial-poll.ts`, `state/search-debounce.ts`, `state/segment-thumb.ts`, `state/motion.ts`, `state/fonts.ts`, `state/accent.ts`, `state/viewport.ts`, `state/toasts.ts`, `state/copy-text.ts`, `state/fly-to-cart.ts`, `state/lazy-recovery.ts`, `state/public-capabilities.ts`, `state/menu-refresh.ts`, `api.ts`, `http-contract.ts`, `public-response-schemas.ts`, `privacy-notice.ts`, `format.ts`, `telemetry.ts`, `rum.ts`, `client-error-telemetry.ts`, components `Sheet`, `Icon` (add icons), `PriceTicker`, `ProductMedia`, `ProductConfigurator` (logic), `PaymentSelector`/`CashChangeField`, `CardPaymentForm`, `PublicErrorBoundary`, `Toast`/`ToastHost`, `StoreContact`, `ActiveOrders` (logic), `FulfillmentPicker`. The money path (`App.submit` → `createOrderTransaction` → `sendFrozen` → `completePlacement`, `recoverOrder`, storage sync) should be **lifted out of App.tsx unchanged** into a hook/module rather than rewritten.

### 4.5 Files to change vs create

**Change**
- `src/App.tsx` (state stays; render tree replaced by a screen switch + overlays; consider extracting order lifecycle to `src/state/use-order-flow.ts`)
- `src/state/steps.ts` + `steps.test.ts` (new steps/params)
- `src/state/lazy-screens.ts` (new lazy screens/prefetch)
- `src/state/visual-viewport.ts` (fixed selectors)
- `src/state/checkout-draft.ts` (step index for `etapas`)
- `src/screens/MenuScreen.tsx` → Home (or replaced), `CheckoutScreen.tsx`, `AddressStep.tsx` (restyle), `DoneScreen.tsx` (split), `FulfillmentPicker.tsx` (mode `mesa` if added)
- `src/components/StoreIdentity.tsx` (hero → capa/promo header; keep `StoreHero` `<h1>` and `StoreBar` without `<h1>` or update `pub03-contract.test.mjs`), `OrderPanel.tsx` (`MobileOrderBar` → bag bar), `RecentOrders.tsx`, `ActiveOrders.tsx`, `Icon.tsx`, `Toast.tsx`
- `src/strings.ts`, `src/shop-tokens.css`, `src/main.tsx` (CSS imports), `src/client-error-telemetry.ts` (`routeClassOf`)
- Tests to update in lock-step: `pub03-contract.test.mjs`, `src/first-paint.behavior.test.ts`, `src/paid-seal.behavior.test.ts`, `pix-resume-contract.test.mjs`, `error-boundary-contract.test.mjs`, `css-cascade.test.mjs` (`LAYER_OF`, `IMPORTANT_BUDGET`), `performance-budget.test.mjs` (chunk names, possibly limits by owner decision), behavior tests for changed screens
- Gate: `scripts/check-menu-browser-quality.mjs` (journey drivers + selectors), `scripts/baselines/menu-browser-quality.json` (rebaseline with `safetyDecisions`), `scripts/check-menu-mobile-operations.mjs`, `scripts/check-menu-payment-recovery.mjs` (they reuse gate drivers)
- `serve.mjs` + `storefront-meta.test.mjs` only if a new tokenised path (`/p/:token/avaliar`) needs `noindex`
- `vite.config.ts` only if CSP changes (then also `card-tokenization.ts`, `scripts/lib/hermetic-vite-build.mjs`); `public-config-fingerprint.mjs` + `apps/web/src/lib/public-config-fingerprint.test.mjs` only if a new `VITE_*` key

**Create**
- `src/screens/{HomeScreen,ProductScreen,BuilderScreen,CartScreen,CardScreen,TrackingScreen,RateScreen,OrdersScreen,CouponsScreen,AccountScreen,LoginScreen}.tsx`
- `src/components/{TabBar,BagBar,NotificationBanner,BranchSwitcher,WelcomeCouponPopup,PaymentOverlay,PixPanel}.tsx`
- `src/state/{navigation or use-order-flow}.ts`, `src/state/branches.ts` (if branch list API), `src/state/account.ts` (if account API)
- CSS: `src/shop-app.css` (or per-screen sheets) in `@layer screens`
- Behavior tests per new screen (`src/*.behavior.test.ts`) using `component-harness.mjs`

### 4.6 Gaps between the design and today's API/app (flag to the API/admin subsystems)

1. **Total JS budget is exhausted (167 B).** Eleven new screens cannot fit without either raising `totalJs` (owner decision, as on 27/08/2026) or shrinking the courier chunk. Entry has ~33 KB headroom; CSS ~41 KB.
2. **Fulfillment `mesa`** — API `Fulfillment = "PICKUP" | "DELIVERY"` (`api.ts:548`); tracking `STEPS.mesa` in the design has no server counterpart.
3. **Half-and-half builder** (two fish, size multiplier, side) — `ModifierGroup` min/max/price cannot express "price = max of halves × size multiplier" (`api.ts:26-36`, `state/modifiers.ts:78-108`).
4. **Login by WhatsApp OTP / account / saved addresses & cards / loyalty points** — no endpoints; the storefront is intentionally anonymous (`api.ts:993-995` `credentials: "omit"`, `state/customer.ts` device-only memory, `App.tsx:2091-2095` "não existe busca por telefone").
5. **Coupon catalogue and welcome popup** — coupons only validate through `POST /quote` (`App.tsx:1117-1136`, deliberately no enumeration oracle). A catalogue needs a new public route + admin config.
6. **Branch switcher** — the app knows one `slug`; there is no "sibling branches" field in `Store`.
7. **Ratings** — no route; tracking body is a closed key list (`api.ts:453-457`).
8. **Push/notification banner** — no push infra; the in-app banner can be driven by `api.track` polling only.
9. **3-D card that fills as you type** — card number/expiry/CVV are Mercado Pago Secure Fields iframes (`api.ts:212-225`, `CardPaymentForm.tsx`); our JS never sees digits, so the animated card can only reflect brand (from `resolvePaymentMethod`), holder name, installments and a generic masked number — not the typed PAN.
10. **Checkout in 3 steps** — the privacy consent step, cash-change question and `submitBlock` order are counted by the ratchet; a step variant changes `steps` counts and needs `safetyDecisions`.
11. Design uses Google Fonts links — not allowed by CSP; the same families are self-hosted, so drop the `<link>`s.
12. `Loja App - Telas.dc.html` lists "Checkout · na mesa, agendado" and "Conta e Clube MaWall" cards — confirm which of the 25 canvas cards are in scope for the storefront vs. future.

---

## 5. Bundle size of the last build and `node_modules`

`dist/` exists (built 2026-09-29T14:36:19Z from commit `73bcc5fbc5c4bf17813f5e6aa5969366b7aab8ce`, `configFingerprint sha256:05763f816a1492da`, `dist/version.json`). `ls -la dist/assets`:

| File | Raw bytes | Brotli q11 |
|---|---|---|
| `index-CNhPiZa6.js` | 306,917 | 81,242 |
| `index-B5ViI8jP.css` | 152,017 | 22,043 |
| `schedule-C0i16kj7.js` | 43,806 | 13,687 |
| `CheckoutScreen-C0XCUuWi.js` | 26,327 | 6,334 |
| `DoneScreen-CrB3tPMP.js` | 18,191 | 5,252 |
| `AddressStep-BHc15bfl.js` | 15,390 | 4,432 |
| `CardPaymentForm-DJQDrZvj.js` | 14,859 | 4,537 |
| `jsx-runtime-CbxdSO5t.js` | 13,651 | 4,656 |
| `courier-OvWbmSFM.js` | 123,824 | 34,821 |
| `courier-CRRp40SR.css` | 62,504 | 10,381 |
| fonts (6 × woff2) | 111,552 total | — |
| `dist/3ds.js` (root) | 1,153 | 520 |
| also `dist/index.html` 2,627, `dist/courier.html` 2,145, `dist/3ds.html` 3,258, `dist/version.json` 185 |

`dist/index.html` head (built): CSP meta, robots, `<!--STOREFRONT-META-->` marker intact, two `theme-color`, title, 2 font preloads, `app-commit`/`app-built-at`/`app-config-fingerprint` metas, `<script type="module" crossorigin src="/assets/index-CNhPiZa6.js">`, `modulepreload` for `jsx-runtime` and `schedule`, stylesheet link. No `preconnect` (build had relative/empty `VITE_API_URL`).

`node_modules/` present in `apps/menu` with: `@fontsource-variable`, `@restaurant-os`, `@types`, `@vitejs`, `react`, `react-dom`, `typescript`, `vite` (pnpm symlinks). Also present but untracked scratch: `.tmp-v4-all-courier-tests.log`, `.tmp-v4-ui-tests.log`, `tsconfig.tsbuildinfo`.

---

## 6. Open questions (for the orchestrator / other subsystems)

1. Will the owner raise `totalJs` (and possibly `entryJs`/`css`) in `performance-budget.test.mjs` for v5, or must the courier chunk be moved out of `apps/menu/dist`? Without one of the two, the redesign cannot ship (167 B headroom).
2. Which of the design's data (branches, coupons catalogue, account, ratings, loyalty, `mesa`) will get public API routes in this campaign? Each one is a new anonymous route on a surface with a nominal CI contract (`api.ts:146-148`; exact test **UNVERIFIED**, likely `scripts/check-public-store-isolation.mjs`).
3. Does the admin "Loja pública/online" settings redesign plan to expose: home variant (`capa|promo`), promo band text/colour, banners/stories, welcome coupon, product page variant, checkout variant (`unico|etapas`), tab-bar features (orders/coupons/account on/off)? Those would arrive through `Store` (schema tolerates unknown keys, `public-response-schemas.ts:298-330`) — the client only needs typed optional fields.
4. Should `/enviado` remain a demoted alias, and should `pix` remain a state of `/p/:token` (server-rehydrated `paymentAction`) rather than a path? Recommendation: yes to both, to keep the "no memory-only screen survives F5" rule (`steps.ts:90-111`).
5. Are the baseline ratchet's `steps` regressions acceptable for the steps-checkout variant (each extra tap must be logged in `safetyDecisions`)?
