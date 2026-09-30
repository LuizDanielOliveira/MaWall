# 02 — Backend public surface (`services/api/src/public-store`) — reconnaissance for Loja App v5

Read-only reconnaissance, 2026-09-29, branch `feat/loja-app-v5`, monorepo root `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os`. All paths below are relative to that root unless absolute. Nothing was executed against a database or a running API; every claim is from reading source. Where I did not read something, I say so.

Conventions in this report: `path:line` cites the file at the line I read. Identifiers, error codes and user-facing strings are quoted verbatim from source (Portuguese where the code is Portuguese).

---

## 0. Map of the module (what exists)

Directory `services/api/src/public-store/` (79 files, 36.6k lines incl. specs). Production files relevant to this recon:

| File | Role |
|---|---|
| `public-store.controller.ts` (1531 lines) | The 9 anonymous routes under `@Controller('public/v1')` |
| `public-store.guard.ts` (82) | `PublicStoreGuard`: release gate → slug → tenant binding |
| `public-store-resolver.service.ts` (200) | slug → `(tenantId, branchId)`, 308 for retired slugs, `publicOrderingEnabled` gate |
| `decorators/current-store.decorator.ts` (20) | `@CurrentStore()` param decorator |
| `public-store-token-keyring.ts` (43) | HMAC keyring (`PUBLIC_STORE_TOKEN_SECRET` / `_PREVIOUS`) shared by tracking, quote and cart-session tokens |
| `public-menu.service.ts` (631) | Menu payload, `etagOf`, popularity ranking, `priceFromCents` |
| `branch-opening-hours.ts` (439) | Pure open/closed decision (`decideStoreOpen`, `scheduleAcceptsAt`, `storeClosedMessage`) |
| `branch-opening-hours.service.ts` (215) | `readStoreOpenInput`, `readPublicStoreStatus`, `BranchOpeningHoursService` |
| `delivery-quote.service.ts` (884) | Fee computation, quote token, cart session token, degraded reuse |
| `quote-quota.service.ts` (285) | Per-branch hourly cap on paid geocoder calls (Redis/in-memory) |
| `public-geocoding.service.ts` (424) | CEP lookup (ViaCEP → BrasilAPI) + Mapbox forward geocode + pin/GPS precedence |
| `public-order.service.ts` (2767) | `POST /orders` domain: admission, pricing, payment intent, ticket write, phase-2 Pix/card |
| `public-order-tracking.ts` (707) | Pure projection `projectPublicTracking` for `GET /t/:token` |
| `public-order-inbox.service.ts` (2546) | Operator side (accept/reject) + `cancelarPeloCliente` (customer cancel) |
| `payment-intent.ts` (266) | `resolvePaymentIntent`, `publicCashChangeLimit` |
| `online-pix-policy.ts` (89), `online-card-policy.ts` (201) | Pure policy for `onlinePayment.pix` / `.card` |
| `store-account-gate.ts` (265) | Tenant lifecycle + `PosCoreGate` → 409 `PUBLIC_STORE_UNAVAILABLE` |
| `checkout-attempt-guard.service.ts` (282) | 4 online-payment attempts / 15 min per (branch, hashed IP); decline-series alert |
| `sanitize.ts` (88) | `sanitizeText`, `sanitizeName`, `sanitizePhone` |
| `public-store-error-copy.ts` (205) | Error `code`s and customer-facing messages |
| `storefront-funnel.service.ts` (129), `storefront-telemetry.service.ts` (145) | Visit counter (`StorefrontHourlyVisit`) and beacon receiver |
| `dto/create-public-order.dto.ts` (400), `dto/public-quote.dto.ts` (180), `dto/storefront-beacon.dto.ts` (147), `dto/opening-hours.dto.ts` (112), `dto/update-storefront.dto.ts` (403) | DTOs |
| `storefront-admin.controller.ts` (118), `storefront-admin.service.ts` (1060) | Authenticated owner config (`/v1/storefront/config`) — the "Loja pública/online" tab backend |
| `public-store.module.ts` (166) | DI wiring |

Module wiring (`public-store.module.ts:42-165`): imports `DatabaseModule, RealtimeModule, OrdersModule, AuditModule, PaymentsModule, CouponsModule, AntifraudModule, CommercialModule`; controllers `PublicStoreController, PublicOrderInboxController, StorefrontAdminController`; provides `QUOTE_QUOTA_STORE` via `createQuoteQuotaStore(config)` (`:102-106`), `PUBLIC_ORDER_RELEASE` → `useExisting: PublicOrderInboxService` (`:130-133`), `PUBLIC_ORDER_CHARGE_RECONCILER` → `useExisting: PaymentChargesService` (`:146-149`). Only export: `PublicOrderExpiryService` (`:164`).

Controller constructor order matters (`public-store.controller.ts:130-226`): specs build the controller by POSITION, so every new dependency has been appended LAST and marked `@Optional()` (`idempotency`, `funnel`, `captcha`, `attempts`, `cardProviders`, `pixProviders`, `telemetry`); the only non-optional trailing param is `account: StoreAccountGate = OPEN_STORE_ACCOUNT_GATE` (`:225`), whose default is a permissive stub reachable only by hand-built specs (`store-account-gate.ts:252-265`).

Other `@Controller('public/v1')` classes exist OUTSIDE this module and are not covered here: `observability/rum.controller.ts:51` (`POST /public/v1/rum`) and `onboarding/self-signup.controller.ts:36` (`POST /public/v1/signup`).

---

## 1. Route inventory

Class-level decorators (`public-store.controller.ts:119-128`): `@PublicRoute(<motivo ≥12 chars>)`, `@ApiExcludeController()`, `@UseGuards(PublicStoreGuard)`, `@Controller('public/v1')`. Global guards from `app.module.ts`: `ThrottlerGuard` as `APP_GUARD` (`app.module.ts:159`, default "100 req/min por IP" per the comment at `:86-87`; storage `RedisThrottlerOptionsFactory` `:88-90`) and `JwtAuthGuard` as `APP_GUARD` (asserted by `route-authentication-contract.spec.ts:286-310`). Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, ... })` (`api.bootstrap.ts:92-94`) → any undeclared body field is a 400.

| # | Method + path | Handler | Throttle (per IP) | Other decorators | Cache-Control |
|---|---|---|---|---|---|
| 1 | `GET /public/v1/s/:storeSlug` | `store()` `:248` | 120 / 60 s (`:245`) | `@Header('Cache-Control','public, max-age=0, must-revalidate')` `:246`; ETag set at `:675` | public, revalidate |
| 2 | `GET /public/v1/s/:storeSlug/session` | `session()` `:692` | 120 / 60 s (`:689`) | — | `no-store` `:690` |
| 3 | `GET /public/v1/s/:storeSlug/menu` | `menuOf()` `:698` | 120 / 60 s (`:696`) | ETag + Cache-Control set in code `:706-707` | public, revalidate |
| 4 | `GET /public/v1/s/:storeSlug/status` | `status()` `:715` | 120 / 60 s (`:712`) | — | `no-store` `:713` |
| 5 | `POST /public/v1/s/:storeSlug/quote` | `quote()` `:759` | 20 / 600 s (`:749`) | own `@PublicRoute` `:741-748`; `@RateLimitFailClosed()` `:750`; `@SkipHttpIdempotency({reason:'READ_ONLY_POST',…})` `:751-755`; `@HttpCode(200)` `:757` | `no-store` `:756` |
| 6 | `POST /public/v1/s/:storeSlug/orders` | `create()` `:996` | 5 / 600 s (`:990`) | `@RateLimitFailClosed()` `:991`; `@RequireIdempotency({scope:'public-order.create', unorderedArrayPaths:['/items','/items/*/modifiers']})` `:992` (const at `:101-107`); `@HttpCode(202)` `:994` | `no-store` `:993` |
| 7 | `GET /public/v1/s/:storeSlug/t/:trackingToken` | `track()` `:1189` | 60 / 60 s (`:1184`) | `X-Robots-Tag: noindex, nofollow, noarchive` `:1186`; `Referrer-Policy: no-referrer` `:1187` | `no-store` `:1185` |
| 8 | `POST /public/v1/s/:storeSlug/t/:trackingToken/cancel` | `cancel()` `:1439` | 5 / 600 s (`:1431`) | own `@PublicRoute` `:1420-1430`; `@RateLimitFailClosed()` `:1432`; `@RequireIdempotency({scope:'public-order.cancel'})` `:1433`; robots/referrer headers `:1435-1436`; `@HttpCode(200)` `:1437` | `no-store` `:1434` |
| 9 | `POST /public/v1/s/:storeSlug/beacon` | `beacon()` `:1502` | 60 / 600 s (`:1492`) | own `@PublicRoute` `:1482-1491`; `@SkipHttpIdempotency(READ_ONLY_POST)` `:1493-1497`; `X-Robots-Tag` `:1499`; `@HttpCode(204)` `:1500` | `no-store` `:1498` |

`@RateLimitFailClosed()` (`rate-limit/rate-limit-failure-policy.decorator.ts:6-10`) sets metadata `rate-limit.failure-mode = 'closed'`; the storage reads it at `redis-throttler.storage.ts:275-277` (default `'degraded'`). Meaning: when Redis is down these routes REFUSE rather than fall back to per-process counting. I did not read the full storage implementation of the closed branch (`:36`, `:55`).

All 9 routes are declared in `EXPECTED_PUBLIC_ROUTES` at `services/api/src/auth/route-authentication-contract.spec.ts:118-152` and in the authority inventory `services/api/src/auth/route-authority-inventory.spec.ts:496-500` (GET rows: `'GET /public/v1/s/:storeSlug | PUBLIC | PublicStoreGuard'` etc.; POST rows exist further down — I saw the file's `POST /public/v1/rum | PUBLIC` at `:897` but did not list every storefront POST row).

### 1.1 `GET /s/:storeSlug` — store header payload (`public-store.controller.ts:245-677`)

Side effects (non-blocking): `void this.funnel?.observeVisit({tenantId, branchId, at})` (`:296-300`) → upsert into `StorefrontHourlyVisit` (hour bucket, `storefront-funnel.service.ts:50-56`); optional `?from=` query classified by `readTrafficOrigin` (`dto/storefront-beacon.dto.ts:58-65`, vocabulary `['direct','internal','search','social','messaging','other']` `:47-54`) → `telemetry?.observeEntryOrigin` (`:311-318`). Unknown `from` is silently ignored.

Reads: `branchSettings.findFirst` with the select at `:321-347` (fields listed below); conditionally `cardProviders.publicKeyFor({tenantId, branchId})` only when `podeOferecerCartao(release.PUBLIC_CARD_ONLINE, {acceptsOnlineCard})` (`:363-379`); conditionally `pixProviders.availableFor(...)` only when `podeOferecerPix(release.PUBLIC_PIX_ONLINE, publicOrderOnlinePixMode)` (`:394-405`).

**Exact response shape** (object literal `:407-672`; key order is the literal's order):

| Key | Source | Default when `settings` row missing |
|---|---|---|
| `name` | `Branch.name` via `ResolvedStore.name` | — |
| `slug` | normalized slug from URL (`ResolvedStore.slug`) | — |
| `logoUrl` | `Branch.publicStoreLogoUrl` | null |
| `currency` | `Branch.currency` | — |
| `locale` | `Branch.locale` | — |
| `coverUrl` | `Branch.publicStoreCoverUrl` | null |
| `description` | `Branch.publicStoreDescription` (VarChar 280) | null |
| `addressLabel` | `Branch.addressLabel` | null |
| `contactPhone` | `Branch.publicStoreContactPhone` (VarChar 24) | null |
| `timezone` | `Branch.timezone` | — |
| `accentColor` | `BranchSettings.accentColor` | `null` (`:431`) |
| `theme` | `BranchSettings.publicStoreTheme.toLowerCase()` → `'light'|'dark'|'auto'` | `'light'` (`:445`) |
| `prepMinutes` | `{ min: publicStorePrepMinutesMin, max: publicStorePrepMinutesMax }` | `{20, 40}` (`:446-449`) |
| `notice` | `BranchSettings.publicStoreNotice` | null (`:450`) |
| `minOrderCents` | `publicOrderMinTotalCents` | 0 (`:451`) |
| `maxChangeCents` | `publicOrderMaxChangeCents` | 10_000 (`:454`) |
| `pickupMaxChangeCents` | `publicCashChangeLimit({publicOrderMaxChangeCents, allowOverpayment}, 'PICKUP')` → `0` unless `allowOverpayment === true` (`payment-intent.ts:24-31`) | 0 (`:455-462`) |
| `maxOrderCents` | `publicOrderMaxTotalCents` | `MAX_PUBLIC_ORDER_CENTS` from `@restaurant-os/money-core` (`:481-482`) |
| `maxItems` | `publicOrderMaxItems` | 30 (`:483`) |
| `fulfillment` | `{ pickup: release.PUBLIC_PICKUP && (publicOrderAcceptsPickup ?? false), delivery: release.PUBLIC_DELIVERY && (publicOrderAcceptsDelivery ?? false) }` (`:499-506`) | both false |
| `capabilities` | `{ coupon: release.PUBLIC_COUPON, addressMap: release.PUBLIC_ADDRESS_MAP }` (`:507-510`) | — |
| `captcha` | `this.captcha?.publicDescriptor ?? null` → `{ provider: string; siteKey: string } | null` (`antifraud/captcha.service.ts:119-122`) | null |
| `onlinePayment.prepaymentRequired` | `publicOrderOnlinePixMode === 'REQUIRED'` (`:547-549`) | false |
| `onlinePayment.unavailable` | `mode === 'REQUIRED' && !release.PUBLIC_PIX_ONLINE` (`:551-553`) | false |
| `onlinePayment.pix` | `resolveOnlinePixMode({releaseEnabled, branchMode, accountReady})` → `'disabled'|'offered'|'required'` (`online-pix-policy.ts:77-89`): `'disabled'` unless release on AND branchMode ≠ `DISABLED` AND `accountReady === true` | `'disabled'` |
| `onlinePayment.requiredAboveCents` | `publicOrderPrepayAboveCents` | 0 (`:572`) |
| `onlinePayment.card` | `resolveOnlineCardPolicy(...)` → `null` when `!release.PUBLIC_CARD_ONLINE` (`online-card-policy.ts:157`), else `{ mode:'disabled'|'offered', provider:'mercadopago'|null, publicKey:string|null, maxInstallments: clamp(1..12), minInstallmentCents: ≥0, environment:'sandbox'|'production' }` (`:167-200`); `offered` requires `acceptsOnlineCard === true && account.provider === 'mercadopago' && publicKey non-empty` (`:177-183`) | `null` or `mode:'disabled'` |
| `onDeliveryPayment` | `{ cash: publicOrderAcceptsCashOnDelivery ?? true, card: publicOrderAcceptsCardOnDelivery ?? true, pix: publicOrderAcceptsPixOnDelivery ?? true, voucher: release.PUBLIC_VOUCHER_ON_DELIVERY && (publicOrderAcceptsVoucher ?? false) }` (`:631-656`) | cash/card/pix true, voucher false |
| `paymentFirst` | `publicOrderPaymentFirst ?? false` (`:671`) | false |

`cartSession` is NOT in this body anymore (moved to `/session` on 2026-09-02, comment `:491-498`). ETag = `"${etagOf(payload)}"` (`:675`), where `etagOf` is sha256(JSON) base64url first 27 chars (`public-menu.service.ts:626-631`). Note: the controller does NOT itself compare `If-None-Match`; 304 handling, if any, is left to Express/etag middleware — I did not verify a 304 path in `api.bootstrap.ts`.

### 1.2 `GET /s/:storeSlug/session` (`:689-694`)

Returns `{ cartSession: string }` = `DeliveryQuoteService.issueCartSession(store)` (`delivery-quote.service.ts:777-787`): base64url JSON `{tenantId, branchId, exp: now+6h}` + `.` + HMAC-SHA256 base64url with `keyring.current`. Client schema `sessionResponseV1` uses `exactKeys(['cartSession'])` and allows `null` (`apps/menu/src/public-response-schemas.ts:286-296`) — the server currently never returns null.

### 1.3 `GET /s/:storeSlug/menu` (`:696-709`) — `PublicMenuService.build`

Queries (all scoped by `tenantId`+`branchId`, no `include`): `category.findMany` (`isActive: true`, `select {id,name,sortOrder,isFeatured}`, order `[isFeatured desc, sortOrder asc, name asc]` `:282-301`); `product.findMany` (`isActive: true`, select `id,categoryId,name,description,priceCents,imageUrl,videoUrl,galleryImageUrls,isAvailable,preparationTimeMinutes`, order `[sortOrder asc, name asc]` `:303-355`); `productModifierGroup.findMany` (`:376-380`); `modifierGroup.findMany` (`isActive: true` `:381-397`); `modifier.findMany` where `modifierGroupId in` (`:401-418`); plus `orderItem.groupBy` for popularity (`:573-583`, window 30 days `:124`, per-process cache TTL 10 min `:155`, max 256 branches `:158`, top 20 ranked `:135`).

**Response** `{ etag: string, categories: PublicMenuCategory[] }` (`:87-90`, `:539`):

- `PublicMenuCategory` = `{ id, name, featured: boolean, items: PublicMenuItem[] }` (`:73-85`). Categories with zero items are dropped (`:520`). Uncategorized products go LAST in a synthetic category `id: '__sem-categoria'`, `name: 'Outros'` (or `'Cardápio'` if it is the only one), `featured: false` (`:116`, `:525-537`).
- `PublicMenuItem` = `{ id, name, description|null, priceCents, priceFromCents, imageUrl|null, videoUrl|null, galleryImageUrls: string[], available: boolean, prepMinutes: number|null, popularity: number|null (1 = best, ≤20), modifierGroups: PublicModifierGroup[] }` (`:26-71`). `available = isAvailable && !unsellable` where `unsellable` = some required group with no available option (`:465-468`, `:488`). `priceFromCents = priceCents + Σ(requiredUnits × cheapest available option)` (`priceFromCentsOf` `:196-219`; `requiredUnitsOf` = `required ? max(1,minSelected) : 0` `:170-174`).
- `PublicModifierGroup` = `{ id, name, description|null, minSelected, maxSelected, required: isRequired || minSelected > 0, rule: describeRule(...) (from `orders/modifier-selection`), options: {id,name,priceCents,available: isActive}[] }` (`:14-24`, `:432-452`). Out-of-stock options are returned with `available:false`, never removed (`:448-450`).
- Not exposed by design: `Product.kitchenStationId`, `sortOrder`, cost, recipe (`:319-326`, `:350-353`).

Caching: `ETag: "<etag>"` and `Cache-Control: public, max-age=0, must-revalidate` set in code (`public-store.controller.ts:706-707`). The client `menuResponseV1` validates field-by-field, NOT `exactKeys` (`public-response-schemas.ts:179-270`, `:482-493`): unknown keys pass; `featured`, `galleryImageUrls` (max 7, deduped, `productGalleryImageUrl`-normalized), `videoUrl`, `prepMinutes`, `priceFromCents`, `popularity` are optional-when-present-validated.

### 1.4 `GET /s/:storeSlug/status` (`:712-717`) → `readPublicStoreStatus(prisma, store)`

Response (`branch-opening-hours.service.ts:17-26`, `:28-46`), exactly five keys:

```
{ open: boolean,
  reason: 'CLOSED_BY_SCHEDULE' | 'CLOSED_BY_PAUSE' | 'NO_SHIFT' | null,
  nextOpenAt: string|null (ISO UTC),
  serverNow: string (ISO),
  staleAfter: string (ISO) }
```

`PUBLIC_STORE_STATUS_FRESHNESS_MS = 25_000` (`:15`); `staleAfter = min(now+25s, end of the currently open window)` (`storeStatusStaleAfter`, `branch-opening-hours.ts:340-352`). The client `statusResponseV1` uses `exactKeys` on exactly these five keys (`public-response-schemas.ts:500-503`) — **adding any key to `/status` breaks every deployed bundle**. Semantics of open/closed are in §3.

### 1.5 `POST /s/:storeSlug/quote` (`:741-983`)

Request DTO `PublicQuoteDto` (`dto/public-quote.dto.ts:46-179`):

| Field | Validation |
|---|---|
| `cartSession?` | `@IsOptional @IsString @MaxLength(4096)` (`:64-67`). Absent → allowed & counted (`signals.quoteWithoutCartSession()` `:830`); present but invalid/other-store → 400 `'Recarregue a página da loja e tente de novo.'` (`:823-828`) |
| `fulfillment?` | `@IsIn(['PICKUP','DELIVERY'])`, absent = DELIVERY (`:83-85`) |
| `postalCode` | required unless PICKUP: `@ValidateIf(dto.fulfillment !== 'PICKUP') @IsString @MaxLength(16)` (`:95-98`) |
| `number` | same condition, `@MaxLength(12)` (`:100-103`) |
| `couponCode?` | `@IsString @MaxLength(32)` (`:118-121`) |
| `subtotalCents?` | `@IsInt @Min(0) @Max(MAX_MONEY_INPUT_CENTS)` (`:137-141`) — absent means "do not evaluate coupons at all" |
| `complement?` | `@MaxLength(60)` (`:143-146`); sanitized to 60 (`controller:860`) |
| `reference?` | `@MaxLength(140)` (`:149-152`); sanitized to `ITEM_NOTE_MAX`=140 (`controller:861`) |
| `pin?` | `{ latitude: @IsLatitude, longitude: @IsLongitude }` (`:18-24`) |
| `gps?` | `{ latitude, longitude, accuracyMeters: @IsNumber @Min(0) @Max(100_000) }` (`:26-44`) |
| `quoteToken?` | `@MaxLength(4096)` — previous quote, used only on the degraded path (`:176-179`) |

Order of checks in `quote()`:
1. Release gates (`:764-778`): PICKUP w/o `PUBLIC_PICKUP` → 409 `PUBLIC_FULFILLMENT_UNAVAILABLE`; delivery w/o `PUBLIC_DELIVERY` → same; `couponCode` w/o `PUBLIC_COUPON` → 409 `PUBLIC_COUPON_UNAVAILABLE`; `pin|gps` w/o `PUBLIC_ADDRESS_MAP` → 409 `PUBLIC_ADDRESS_MAP_UNAVAILABLE`.
2. `account.assertAcceptsNewOrders(tenantId, 'QUOTE')` (`:791`) → 409 `{code:'PUBLIC_STORE_UNAVAILABLE', message: 'Esta loja não está disponível para pedidos no momento. Se você já fez um pedido por aqui, o link de acompanhamento continua funcionando.'}` (`store-account-gate.ts:105-145`).
3. `branchSettings` select `{publicOrderAcceptsDelivery, publicQuoteHourlyCap}` (`:801-807`).
4. cartSession check (`:823-831`).
5. PICKUP → `quotes.quotePickup(store, {couponCode, subtotalCents})` and return (`:849-854`) — no geocoder, no quota.
6. `!publicOrderAcceptsDelivery` → 409 `PUBLIC_FULFILLMENT_UNAVAILABLE` DELIVERY (`:856-858`).
7. `inputsFingerprint = quoteInputsFingerprint({postalCode, number, pin, gps})` (`:864-869`; sha256 base64url[0:32] of `[digits(cep), number.lower, pin(6dp), gps(6dp, round(acc))]` `delivery-quote.service.ts:221-241`).
8. `quota.reserve(store, publicQuoteHourlyCap)` (`:871-874`; window 1 h `QUOTE_QUOTA_WINDOW_MS` `quote-quota.service.ts:28`; `cap <= 0` disables `:166-174`; key `restaurant-os:quote-quota:${tenantId}:${branchId}` `:260-262`). If refused: try `quotes.reuse(store, dto.quoteToken, inputsFingerprint, {complement, reference}, release.PUBLIC_COUPON)` (`:881-887`); else set `Retry-After` and throw `DeliveryQuoteQuotaExceededException` = 503 `{statusCode:503, code:'DELIVERY_QUOTE_QUOTA_EXCEEDED', message:'A loja atingiu o limite de consultas de entrega desta hora. Tente de novo em <espera>, ou toque em Mudar para retirada e envie agora.', retryAfterSeconds}` (`quote-quota.service.ts:47-70`).
9. `geocoding.resolve({postalCode, number, pin, gps})` (`:908-913`) → `{address: BrazilianAddress|null, coordinate: PrecisionCandidate|null, postalCodeStatus}`; CEP bases: ViaCEP then BrasilAPI (`brazilian-address.ts:159`, `:193`, `:211-212`); Mapbox forward `https://api.mapbox.com/search/geocode/v6/forward` with `MAPBOX_TOKEN` (`public-geocoding.service.ts:73`, `:102-114`, timeout 4 s `:48`); precedence pin (`PIN_CONFIRMED`) > GPS > geocode > CEP centroid (800 m `:45`).
10. No coordinate and `postalCodeStatus === 'not_found'` → 404 `{statusCode:404, code:'DELIVERY_POSTAL_CODE_NOT_FOUND', message:'Nao encontramos esse CEP.', userMessage:'Não encontramos esse CEP. Confira os oito dígitos.'}` (`:922-929`).
11. `quotes.quote(store, {...})` (`:953-978`); a 503 with `code: 'DELIVERY_LOCATION_UNAVAILABLE'` (`delivery-quote.service.ts:23-25`, thrown at `:316-321` when there is an origin but no destination) also fires `signals.addressLookupFailed` (`:937-950`).

**Fee computation** (`delivery-quote.service.ts:283-441`): reads `branch.findFirst select {latitude, longitude, deliveryConfig}` (`:287-290`); `config = normalizeConfig(deliveryConfig)` (`delivery/delivery-zones.ts:55-86`). Fee source = distance tiers ONLY:
- `DEFAULT_DELIVERY_CONFIG = { maxKm: 10, zones: [{maxKm:3, feeCents:500},{maxKm:6, feeCents:800},{maxKm:10, feeCents:1200}], serviceArea: EMPTY }` (`delivery-zones.ts:35-45`) — used when `Branch.deliveryConfig` is null or has no valid zones.
- `feeForDistance(km, config)`: first zone with `km <= maxKm`; `outOfRange = km > cfg.maxKm` (`:92-108`). Controller: `feeCents = outOfRange ? 0 : zone.feeCents; withinRange = !outOfRange` (`delivery-quote.service.ts:331-333`).
- Distance = route distance via `measureRouteDistance(routing, origin, dest)` (`delivery/delivery-distance.service.ts`, not read) — falls back to straight line and sets `estimated: true` (`:323-329`).
- Branch without `latitude/longitude` → `estimated = true`, `feeCents = 0`, `withinRange = true` (`:306-311`).
- **There is NO free-delivery threshold in the fee table.** "Frete grátis acima de X" is implemented as an automatic `Coupon` of `type FREE_SHIPPING` with `minSubtotalCents` (`coupons/coupons.service.ts:176-246`), evaluated AFTER the fee and only when `withinRange && subtotalCents !== undefined` (`delivery-quote.service.ts:370-381`). It debits redemption quota like any coupon (default `maxRedemptionsPerPhone = 1` → "first order only" unless the owner sets 0; `:186-190`).
- `serviceArea` (city allowlist inside `deliveryConfig`) exists in `normalizeConfig` but I saw no use of it in `delivery-quote.service.ts`; it is presumably applied in the geocoder/address layer — NOT verified.

**Response** `PublicDeliveryQuote` (`delivery-quote.service.ts:126-173`, built at `:405-440`):

```
{ address: { street, district, city, state, postalCode },          // strings, empty for PICKUP
  coordinate: { latitude, longitude } | null,
  precision: { source: GeocodePrecisionSource string, meters: number, preciseEnough: boolean },
  delivery: { withinRange: boolean, feeCents, distanceMeters, etaMinutes: number|null, estimated: boolean },
  coupon: { applied: boolean, code: string|null, discountCents, rule: {type,percentOff,amountOffCents,minSubtotalCents}|null } | null,
  totals: { subtotalCents, feeCents, discountCents, totalCents },
  quoteToken: string }
```

`coupon` is `null` when nothing typed and no automatic promo; `{applied:false, code:null, discountCents:0, rule:null}` for EVERY refusal reason (anti-enumeration, `:860-877`). `totalCents = max(0, subtotal + fee − discount)` (`coupon-rules.ts:250-259`). `quoteToken` = base64url(JSON `QuoteTokenPayload`) + `.` + HMAC (`:702-707`); payload fields `:46-116`: `tenantId, branchId, latitude, longitude, precisionSource, precisionMeters, distanceMeters, feeCents, withinRange, estimated, address{street,number,complement,district,city,state,postalCode,reference}, exp (30 min, QUOTE_TTL_MS :21), etaMinutes?, inputsFingerprint?, couponId?, couponCode?, discountCents?, subtotalCents?, fulfillment?`. Verification (`:715-752`) rejects >4096 chars, bad signature, other store, expired.

### 1.6 `POST /s/:storeSlug/orders` (`:990-1160`) → 202

Headers: `Idempotency-Key` MUST equal `dto.clientRequestId` else 409 `{code:'PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH', message:'Não conseguimos concluir este envio. Nada foi cobrado e nenhum pedido foi criado. Recarregue a página e monte o pedido de novo — sua sacola continua guardada.'}` (`:1003-1006`, copy `public-store-error-copy.ts:102-106`).

Request DTO `CreatePublicOrderDto` (`dto/create-public-order.dto.ts:209-400`):

| Field | Validation |
|---|---|
| `clientRequestId` | `@IsUUID('4')` (`:219`) |
| `customerName` | `@IsString @MaxLength(80)` (`:222-224`); sanitized to `NAME_MAX`=60 (`sanitize.ts:25`, `:63-65`) |
| `customerPhone` | `@IsString @MaxLength(24)` (`:226-228`); `sanitizePhone` keeps digits, accepts 10–13 digits, strips leading `55` when 13 (`sanitize.ts:71-79`); empty name/phone → 400 `'Confira o nome e o telefone'` (`public-order.service.ts:721-725`) |
| `note?` | `@MaxLength(400)` (`:230-233`); stored sanitized to `ORDER_NOTE_MAX`=280 |
| `items` | `@ArrayMinSize(1) @ArrayMaxSize(50)` of `PublicOrderItemDto { productId: @MaxLength(64); modifiers?: PublicOrderModifierDto[] (@ArrayMaxSize(20), each {modifierId @MaxLength(64), quantity @Min(1) @Max(10)}); quantity: @Min(1) @Max(20); note?: @MaxLength(280) }` (`:23-62`, `:235-240`) |
| `fulfillment` | `@IsIn(['PICKUP','DELIVERY'])` (`:247-248`) |
| `quoteToken?` | `@MaxLength(4096)`; required for DELIVERY (service) (`:262-265`) |
| `paymentIntent` | `@IsEnum(PublicOrderPaymentIntent)` = `CASH_ON_DELIVERY | CARD_ON_DELIVERY | PIX_ON_DELIVERY | VOUCHER_ON_DELIVERY | PIX_ONLINE | CARD_ONLINE` (`:271-272`; enum `schema.prisma:1060-1119`) |
| `cashTenderedCents?` | `@IsInt @Min(1) @Max(MAX_MONEY_INPUT_CENTS)` (`:282-286`) |
| `paymentIntentNote?` | `@MaxLength(140)` (`:289-292`) |
| `scheduledFor?` | `@IsISO8601` (`:304-306`) |
| `website?` | honeypot: `@IsString @MaxLength(0)` (`:313-316`) |
| `elapsedMs?` | `@IsInt @Min(0)` (`:330-333`) |
| `captchaToken?` | `@MaxLength(4096)` (`:354-357`) |
| `card?` | `PublicOrderCardDto { token: /^[A-Za-z0-9_-]{16,128}$/; installments: 1..12; paymentMethodId: /^[a-z0-9_]{2,32}$/; issuerId?: /^[0-9]{1,16}$/; payerEmail?: @IsEmail @MaxLength(120); payerDocument?: /^[0-9]{11}$/; deviceId?: /^[A-Za-z0-9_.-]{8,512}$/ }` (`:84-207`) |
| `privacyNoticeVersion?` | `@MaxLength(40) @Matches(/^\d{4}-\d{2}-\d{2}(?:[.-][A-Za-z0-9]{1,12})?$/)` (`:393-399`) |

Controller order (`:1002-1159`): key mismatch → `account.assertAcceptsNewOrders(tenantId,'ORDER')` (`:1021`) → if `paymentIntent ∈ {PIX_ONLINE, CARD_ONLINE}`: `attempts?.assertWithinAttempts(store, ip)` (`:1038`; 4 per 15 min per (branch, sha256(secret:branchId:ip)) → 429 `{code:'PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED', message, retryAfterSeconds}` `checkout-attempt-guard.service.ts:76-77`, `:153-170`) → `captcha.verify(dto.captchaToken, ip)` outside the transaction (`:1056-1058`); `captchaAdmission(verdict, {strict: onlinePayment}) === 'refuse'` → 400 `{code:'PUBLIC_CHECKOUT_CAPTCHA_REQUIRED', ...}` (`:1067-1079`) → `runCriticalPublicCommand(idempotency, store, {scope:'public-order.create', key, request: canonicalIdempotencyRequest(dto), receiptVersion: 2, serializeResult, replayResult, resourceType:'PublicOrderTicket', executePrecondition, handler: orders.create(store, dto, ip)})` (`:1084-1123`; kernel `domain-events/critical-command.ts:72-94`, throws 503 `IDEMPOTENCY_KERNEL_UNAVAILABLE` if no kernel) → phase 2 `orders.cobrarCartaoSeNecessario(store, receipt, dto, ip)` then `orders.emitirPixSeNecessario(store, ...)` (`:1153-1159`).

`canonicalIdempotencyRequest` removes `elapsedMs`, `captchaToken`, `card` (`public-order.service.ts:448-453`); `requestFingerprint` = sha256 of canonicalized request with unordered `/items`, `/items/*/modifiers` (`:457-468`).

`PublicOrderService.create` (`:665-1489`), in order:
1. Release gates again (`:673-701`) → 409 `PUBLIC_FULFILLMENT_UNAVAILABLE` / `PUBLIC_PAYMENT_METHOD_UNAVAILABLE` (`PIX_ONLINE`, `VOUCHER_ON_DELIVERY`, `CARD_ONLINE`).
2. **Anti-bot** `looksAutomated(dto)` (`:703-719`, `:2538-2542`): `website` non-empty OR `elapsedMs` not a number OR `elapsedMs < MIN_FILL_MS (3_000)` (`:90`) → returns a synthetic 202 `{trackingToken: <derived from random uuid>, status:'PENDING_REVIEW', totalCents: 0}` and writes NOTHING. So **`elapsedMs` is effectively mandatory** for a real order.
3. Sanitize name/phone (`:721-725`).
4. `branchSettings` select (`:727-753`); missing row → 409 `PUBLIC_STORE_CLOSED` generic (`:754-756`).
5. Branch mode check `publicOrderAcceptsDelivery/Pickup` → 409 (`:762-769`).
6. DELIVERY: `requireQuote` (`:1590-1614`): no token → 422 `'Confirme o endereço de entrega antes de finalizar o pedido'`; invalid/expired → 422 `'A cotação de entrega expirou. Confira o endereço novamente.'`; `!withinRange` → 422 `'Este endereço está fora da área de entrega desta loja'`. Pin/GPS-sourced token while `PUBLIC_ADDRESS_MAP` off → 409 (`:775-785`). PICKUP: `optionalCouponQuote` (`:1634-1647`): invalid token → 422 `'Este cupom expirou. Confira o cupom e tente de novo.'`.
7. Opening hours: `readStoreOpenInput` + `decideStoreOpen` (`:814-816`); `scheduledFor = resolveSchedule(dto, horario, agora)` (`:852`, `:2488-2518`): invalid date → 400 `PUBLIC_ORDER_SCHEDULE_REFUSED 'Data de agendamento inválida. Escolha outro horário.'`; `< SCHEDULE_MIN_LEAD_MIN (30)` → 400 `'Agende com pelo menos 30 min de antecedência'`; `> SCHEDULE_MAX_LEAD_DAYS (7)` → 400; `!scheduleAcceptsAt` → 409 `'A loja não está aberta no horário escolhido. Escolha outro horário.'` (`:119-120`, `:142-143`). Closed now AND not (scheduled AND windows exist) → 409 `{code:'PUBLIC_STORE_CLOSED', message: storeClosedMessage(...)}` (`:853-857`).
8. Menu rebuilt (`:870`); each item must exist and be `available` else 400 `PUBLIC_ORDER_ITEM_UNAVAILABLE` (`:883-885`); modifiers validated/priced by `resolveModifiers` from `orders/modifier-selection` (`:894-915`, not read); `unitPriceCents = priceCents + extraCents` (`:924`).
9. `Σquantity > publicOrderMaxItems` → 400 `PUBLIC_ORDER_ABOVE_MAXIMUM` with item-count message (`:939-943`); `subtotal < publicOrderMinTotalCents` → 400 `PUBLIC_ORDER_BELOW_MINIMUM`; `subtotal > publicOrderMaxTotalCents` → 400 `PUBLIC_ORDER_ABOVE_MAXIMUM` (`:953-960`). Min/max compare SUBTOTAL, not total.
10. `deliveryFeeCents = quote?.feeCents ?? 0` (`:963`); coupon: token `couponId` while `PUBLIC_COUPON` off → 409 (`:985-987`); `coupons.resolveForOrder({couponId, fulfillment, subtotalCents (real), deliveryFeeCents, customerPhone})` (`:988-996`) → 422 `{code:'PUBLIC_COUPON_UNAVAILABLE', message:'Não foi possível aplicar este cupom a este pedido. Confira ou remova o cupom antes de enviar novamente.'}` on any refusal (`coupons.service.ts:68-76`, `:271-322`).
11. `totalCents = totalWithCoupon(...)` (`:1001-1005`).
12. Branch `publicOrderOnlinePixMode === REQUIRED` but release off → 409 `PUBLIC_PAYMENT_METHOD_UNAVAILABLE` with message `'Esta loja exige pagamento por Pix online, e o Pix não está disponível agora. Tente de novo em alguns minutos — nada foi cobrado.'` (`:1022-1033`).
13. `resolvePaymentIntent(dto, totalCents, limits)` (`:1034-1076`, impl `payment-intent.ts:44-266`): `maxChangeCents = publicCashChangeLimit(settings, fulfillment)` (PICKUP → 0 unless `allowOverpayment`); PIX_ONLINE requires release && mode ≠ DISABLED else 400 `'Pagamento pelo link ainda não está disponível nesta loja'`; CARD_ONLINE requires release && `publicOrderAcceptsOnlineCard` else 400; the three door methods are refused with `'Esta loja não recebe em dinheiro na entrega. Pague pelo link para concluir o pedido'` etc. when their flag is false (`:174-197`); VOUCHER requires `release.PUBLIC_VOUCHER_ON_DELIVERY && publicOrderAcceptsVoucher` else 400; cash: `cashTenderedCents` null = "levo contado"; `< total` → 400 `'O valor informado é menor que o total do pedido'`; `change > maxChangeCents` → 400 `'Esta loja leva troco de até R$ …'`.
14. Card body coherence (`:1090-1107`): CARD_ONLINE without `card` → 400 `'Informe os dados do cartão para pagar pelo link'`; `card` with other intent → 400; `assertParcelamentoPermitido(installments, total, {maxInstallments, minInstallmentCents})` (`:2057`).
15. `exigePrePagamento = release && mode === REQUIRED && total > publicOrderPrepayAboveCents` (`:1117-1120`); if so and intent is not PIX_ONLINE/CARD_ONLINE → 400 `'Pedidos deste valor precisam ser pagos na hora do pedido.'` (`:1137-1141`).
16. `retidoAtePagar = pagaAntes` (PIX_ONLINE or CARD_ONLINE) — **NOT configurable**; `publicOrderPaymentFirst` no longer weakens it (`:1164-1199`).
17. Cash change hourly cap `assertWithinChangeCap(store, change, publicOrderChangeHourlyCapCents)` → 400 `'Não conseguimos garantir troco agora. Pague com o valor exato ou escolha cartão.'` (`:1201-1207`, `:1869-1900`).
18. `ticketId = randomUUID()`; tracking token DERIVED from id + keyring (`derivedTrackingToken`, `:1212-1216`); `expiresAt = scheduled ? max(scheduledFor + 2 h, now + 6 h) : now + 6 h` (`:1224-1232`; `TICKET_TTL_HOURS = 6` `:99`, `SCHEDULED_TTL_AFTER_WINDOW_HOURS = 2` `:132`); `sourceIpHash = sha256(secret:branchId:ip)` (`:2548-2552`).
19. `admitirEEscrever` (`:1715-1860`): one Postgres transaction with `pg_advisory_xact_lock(hashtextextended('public-order-admission:<tenant>:<branch>'))` (`:1725`); re-reads opening hours (commit fence `:1730-1768`); `publicOrderHourlyCap > 0` → count tickets `createdAt >= now-1h` with status in `[PENDING_REVIEW, ACCEPTED]` → 503 `{code:'PUBLIC_ORDER_CAPACITY_EXCEEDED', message:'A loja recebeu muitos pedidos agora. Tente de novo em N min — nada foi cobrado e sua sacola continua igual.', retryAfterSeconds}` (`:1798-1815`, exception `:164-182`); `publicOrderHourlyValueCapCents > 0` → sum totals same window → same 503 (`:1825-1845`); then `publicOrderTicket.create`. Ticket columns written at `:1238-1298` include `channel: DELIVERY|TAKEAWAY`, `itemsSnapshot`, `subtotalCents`, `discountCents`, `couponId`, `totalCents`, `menuEtag`, `releasedToStoreAt: retidoAtePagar ? null : agora`, `scheduledFor`, `privacyNoticeVersion`, `privacyConsentAt: dto.privacyNoticeVersion ? agora : null`, address columns from the quote token (`addressColumns(quote, release.PUBLIC_ADDRESS_MAP)`).
20. Audit `public_order.created` + event `public_order.created` (`:1300-1325`); after commit: realtime `public_order.received` (only if not retained, `:1329-1382`); auto-accept `inbox.aceitarAutomaticamente` only when `!scheduledFor && !querCartao && !retidoAtePagar` (`:1404-1410`); phase-1 card reserve `charges.reserveTicketCardCharge` (`:1427-1438`); phase-1 Pix reserve `reservarPrePagamento` (`:1455-1459`).
21. `P2002` (unique `[tenantId, branchId, clientRequestId]`) → `resumeExistingTicket` (`:1474-1486`, `:1502-1567`): same fingerprint+total → returns existing token/status; different → 409 `'Este pedido já foi enviado com outro conteúdo'`.

**Response** `PublicOrderAccepted` (`public-order.service.ts:200-222`): `{ trackingToken: string, status: PublicOrderTicketStatus, totalCents: number, scheduledFor?: string (ISO), payment?: { chargeId, qrCodeText, qrCodeImageUrl: string|null, expiresAt: string } (Pix, filled in phase 2 `:2007-2015`), cardChallenge?: { url: string, creq: string|null } (3DS, `:2383-2397`) }`. Card phase-2 outcomes: `paid` → optional auto-accept (`:2325-2336`); `challenge` → `cardChallenge`; `declined` → ticket rejected and **402** `{code:'PUBLIC_ORDER_CARD_DECLINED', message}` (`:2400-2426`); account mismatch → 422 `PUBLIC_ORDER_PAYMENT_ACCOUNT_MISMATCH` / `PUBLIC_ORDER_CARD_METHOD_UNRESOLVED` (`:2431-2468`). Pix phase-2 provider failure is swallowed: ticket stays retained, receipt returned without `payment` (`:2017-2042`). Client `orderResponseV1` (`public-response-schemas.ts:566-610`) validates `trackingToken`, `status ∈ {PENDING_REVIEW, ACCEPTED, REJECTED, EXPIRED, CANCELLED_BY_CUSTOMER}`, `totalCents`, optional `payment`, `scheduledFor`, `cardChallenge` — no `exactKeys`.

Idempotent replay: stored receipt `StoredPublicOrderReceipt {kind:'mawall.public-order-receipt.v2', ticketId, trackingTokenHash, synthetic, status, totalCents, scheduledFor?, paymentChargeId?}` (`:394-404`); `replayPublicReceipt` re-derives the token and cross-checks the ticket row (`:507-560`).

### 1.7 `GET /s/:storeSlug/t/:trackingToken` — tracking (`:1184-1386`)

Lookup by `trackingTokenHash: hashTrackingToken(token)` scoped by tenant+branch (`:1199-1225`); unknown or other-store token → 404 `'Pedido não encontrado'` (`:1229`). Additional scoped reads: `order.findFirst select {status, promisedDeadlineAt, code}` only if `orderId` (`:1235-1251`); `deliveryOrder.findFirst select {status, promisedAt, promisedDeadlineAt, deliveryCode, deliveryCodeVerifiedAt, deliveryCodeWaivedAt}` only if `channel === DELIVERY` (`:1256-1286`); `branchSettings {publicStorePrepMinutesMin/Max}` only when ticket `ACCEPTED` (`:1303-1313`); `paymentCharge.findFirst select {id, status, paidAt, qrText, qrImageUrl, expiresAt}` only for PIX_ONLINE/CARD_ONLINE (`:1324-1352`); `refundIntent.findUnique select {status, outcome}` when a charge exists (`:1354-1365`).

**Response** `PublicTrackingView` (`public-order-tracking.ts:145-261`, projection `:370-470`) — 13 keys, in this order:

```
{ journeyStep: 'PENDING_REVIEW'|'ACEITO'|'EM_PREPARO'|'PRONTO'|'PRONTO_PARA_RETIRAR'|'SAIU_PARA_ENTREGA'|'ENTREGUE'|'RECUSADO'|'EXPIRADO'|'CANCELADO',
  fulfillment: 'PICKUP'|'DELIVERY',
  promisedWindow: { from: ISO, to: ISO } | null,
  totalCents: number,
  placedAt: ISO,
  serverNow: ISO,
  rejectReason: string|null   (only when RECUSADO; sanitized by publicRejectReason :698-707),
  paymentStatus: 'PENDING'|'PAID'|'REFUND_PENDING'|'EXPIRED'|'REFUNDED' | null,
  awaitingPayment: boolean     (PENDING_REVIEW && releasedToStoreAt === null),
  paymentAction: { qrCodeText, qrCodeImageUrl: string|null, expiresAt: ISO } | null,
  displayCode: string|null     (Order.code, ≤12 chars, null before accept),
  scheduledFor: ISO|null,
  deliveryCode: string|null    (only while SAIU_PARA_ENTREGA and not verified/waived) }
```

Journey mapping (`journeyStepOf` `:527-602`): ticket `REJECTED`→`RECUSADO`, `CANCELLED_BY_CUSTOMER`→`CANCELADO`, `EXPIRED`→`EXPIRADO`, `PENDING_REVIEW`→`PENDING_REVIEW`; accepted w/o order → `ACEITO`; `Order.CANCELLED`→`CANCELADO`; with delivery run: `DELIVERED`→`ENTREGUE`, `DISPATCHED`→`SAIU_PARA_ENTREGA`, else order `READY|DELIVERED`→`PRONTO`, `IN_PREPARATION|PARTIALLY_READY`→`EM_PREPARO`, else `ACEITO`; without run: `DELIVERED`→`ENTREGUE`, `READY`→`PRONTO_PARA_RETIRAR` (pickup) or `PRONTO`, etc. `promisedWindow` (`:625-662`): only when ticket `ACCEPTED`; `from = reviewedAt + prepMin`, `to = order.promisedDeadlineAt ?? delivery.promisedDeadlineAt ?? reviewedAt + prepMax`.

**What the customer does NOT get** (by design, header comment `:24-35`): courier name/phone/plate, courier position, address/coordinate, internal ids, ETA beyond `promisedWindow`. There is no live map/geometry.

Client `trackedOrderResponseV1` uses `allowedKeys(required 8, optional ['awaitingPayment','displayCode','scheduledFor','paymentAction','deliveryCode'])` (`public-response-schemas.ts:640-676`) — **a new key not in either list breaks old bundles**; `journeyStep` and `paymentStatus` enums are closed on the client (`:685-699`, `:720-724`) — a new enum VALUE also breaks. Server spec `public-order-tracking.spec.ts:124` asserts `Object.keys(projectPublicTracking(...))` exactly.

### 1.8 `POST /s/:storeSlug/t/:trackingToken/cancel` (`:1420-1455`)

No body. `Idempotency-Key` required by `@RequireIdempotency` (kernel; the controller does not compare it to anything). Handler: `inbox.cancelarPeloCliente(store, hashTrackingToken(token))` inside `runCriticalPublicCommand` with `request: {trackingTokenHash}` (`:1447-1454`).

`cancelarPeloCliente` (`public-order-inbox.service.ts:2041-2254`): 404 `'Pedido não encontrado'` if no ticket; if status ≠ PENDING_REVIEW → `respostaDeTicketJaDecidido` (`:2270-2293`): `ACCEPTED` → 409 `'A loja já aceitou este pedido e a comida está sendo preparada. Ligue para a loja para cancelar.'`; `EXPIRED`→`{status:'EXPIRADO'}`; `REJECTED`→`{status:'RECUSADO'}`; `CANCELLED_BY_CUSTOMER`→`{status:'CANCELADO'}`. Per-branch cap: count of `CANCELLED_BY_CUSTOMER` with `reviewedAt >= now-1h` ≥ `publicOrderHourlyCap` → 503 `'Não foi possível cancelar agora. Ligue para a loja para cancelar este pedido.'` (`:2108-2131`). CAS `updateMany where status=PENDING_REVIEW` → `status: CANCELLED_BY_CUSTOMER, reviewedBy: 'customer-cancel', rejectReason: 'Cancelado pelo cliente pelo link, antes da revisao da loja'` (`:2134-2164`), audit + event + `refunds?.createForPublicOrderWithin` (`:2172-2199`), realtime `public_order.cancelled` after commit (`:2088-2097`). **Response**: `{ status: 'CANCELADO' }` (`:2253`) or one of the decided statuses. Client `cancelResponseV1` uses `exactKeys(['status'])` and enum `['CANCELADO','RECUSADO','EXPIRADO']` (`public-response-schemas.ts:619-633`).

### 1.9 `POST /s/:storeSlug/beacon` (`:1482-1526`) → 204, no body

DTO `StorefrontBeaconDto` (`dto/storefront-beacon.dto.ts:108-147`): `version: @IsInt @IsIn([1])`; `kind: 'error'|'funnel'`; funnel → `rung ∈ ['cart','checkout','address']` (`:37`); error → `surface`, `failureType` match `/^[A-Za-z0-9:_-]{1,32}$/` (`:81`), `routeClass` matches `/^(?:\/|\/pedir\/:slug(?:\/p\/:token)?|\/[A-Za-z0-9_-]{1,32})$/` (`:99-100`), `releaseSha` `/^(?:[0-9a-f]{40}|local)$/` (`:103`), `fingerprint` `/^[0-9a-f]{8}$/` (`:106`). Handler fire-and-forget to `telemetry?.observeFunnelRung` / `observeClientError` (`:1511-1525`). No domain writes.

---

## 2. Resolver, guard and environment gates

### 2.1 `PublicStoreGuard.canActivate` (`public-store.guard.ts:40-81`)
1. `release = resolveReleaseCapabilitiesFrom(config.get)`; `!release.PUBLIC_STOREFRONT` → 404 `'Loja não encontrada'` for EVERY route of the controller (`:41-48`). Deliberately not a 503.
2. `slug = String(request.params?.storeSlug ?? '')` (`:54`) → `resolver.resolve(slug)`.
3. `kind === 'moved'` → sets `Location` = `originalUrl` with the encoded old slug replaced by the new one, throws `HttpException({movedTo}, 308)` (`:58-72`). 308 preserves method+body, so a POST to an old slug redirects intact.
4. `request.store = resolution.store`; `tenantContext.bindPublicStoreTenant(tenantId, branchId)` (`:74-78`) — this is what arms the Prisma isolation guard in strict mode (comment `:20-31`). Without this call the runtime isolation guard is inert.

### 2.2 `PublicStoreResolverService` (`public-store-resolver.service.ts`)
- Runs inside `tenantContext.runWithSystemScope({name:'tenant-discovery', owner:'PublicStoreResolverService.resolve', ...})` (`:57-66`) — the ONLY file allowed to query without a tenant; the gate `scripts/check-public-store-isolation.mjs` hard-codes `RESOLVER_FILE = "public-store-resolver.service.ts"` (`:80`).
- `normalizeSlug`: trim, lowercase, must match `/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/` (3..50 chars) (`:196-200`); otherwise 404.
- `branchStorefrontSlug.findUnique({where:{slug}})` (`:74-77`); missing → 404. `status === RETIRED` → `findFirst({tenantId, branchId, status: ACTIVE})` → `{kind:'moved', slug}` or 404 if no active successor (`:81-103`).
- `branch.findUnique({tenantId_id})` select `id, tenantId, name, timezone, currency, locale, publicStoreLogoUrl, publicStoreCoverUrl, publicStoreDescription, addressLabel, publicStoreContactPhone, publicOrderingEnabled` (`:105-123`); `!branch?.publicOrderingEnabled` → 404 (`:128`) — "O DADO é o portão".
- `ResolvedStore` type (`:6-30`): `tenantId, branchId, name, slug, logoUrl, addressLabel, contactPhone, coverUrl, description, timezone, currency, locale`. Note: regionalization comes from **`Branch`**, not from `BranchSettings.timezone/currency/locale` (which also exist, `schema.prisma:1453-1455`).
- `ownerOf(slug)` (`:162-175`) — cross-tenant "is it taken?" for the admin claim flow.
- All three failure modes return the identical 404 (`:186-188`) to avoid an enumeration oracle.

### 2.3 Env / release gates
`services/api/src/config/release-capabilities.ts`:
- Catalog `RELEASE_CAPABILITY_DEFINITIONS` (`:10-70`): `PUBLIC_STOREFRONT, PUBLIC_PICKUP, PUBLIC_DELIVERY, PUBLIC_PIX_ONLINE, PUBLIC_CARD_ONLINE, TERMINAL_PAYMENTS, PUBLIC_VOUCHER_ON_DELIVERY, AI_MODE, IFOOD_ENABLED, IFOOD_ORDERS_ENABLED, INTEGRATION_WRITES_ENABLED, IMPERSONATION_ENABLED, SELF_SERVICE_ONBOARDING, DELIVERY_ENABLED, PUBLIC_COUPON, PUBLIC_ADDRESS_MAP, COURIER_LINK`, all `safeDefault: false`.
- Resolution (`resolveReleaseCapabilities` `:323-466`): `PUBLIC_STOREFRONT = configured(PUBLIC_STOREFRONT, fallback PUBLIC_STORE_ENABLED) && PUBLIC_STORE_ENABLED` (`:326-336`) — **both env names must be `'true'`**; `PUBLIC_PICKUP = configured(..., fallback legacy) && storefront`; `PUBLIC_DELIVERY = PUBLIC_DELIVERY && storefront && DELIVERY_ENABLED`; `PUBLIC_PIX_ONLINE` / `PUBLIC_CARD_ONLINE` are independent of the storefront (`:392-393`); `PUBLIC_VOUCHER_ON_DELIVERY && storefront`; `PUBLIC_COUPON && storefront`; `PUBLIC_ADDRESS_MAP && PUBLIC_DELIVERY` (`:414-416`, recomputed `:447-463`). In `NODE_ENV=production`, `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` are forced false: today `IFOOD_ENABLED, INTEGRATION_WRITES_ENABLED, TERMINAL_PAYMENTS, IMPERSONATION_ENABLED, SELF_SERVICE_ONBOARDING` (`:120-294`, applied `:426-431`). None of the PUBLIC_* storefront flags is beta-blocked anymore (delivery removed 27/08, pix 25/08, card 26/08, coupon/voucher 14/09 per comments).
- `configuredBoolean`: undefined → fallback; anything other than `'true'/'false'` → false (`:648-657`).
- `env.schema.ts`: `PUBLIC_STOREFRONT: z.enum(['true','false']).optional()` (`:166`); `PUBLIC_STORE_ENABLED: z.enum(['true','false']).default('false')` (`:1024`); when `PUBLIC_STORE_ENABLED === 'true'`, `TRUST_PROXY` is REQUIRED (`:1788-1799`, message `'TRUST_PROXY e obrigatoria quando PUBLIC_STORE_ENABLED=true: sem ela o rate limit por IP agrupa todos os clientes no endereco do proxy'`) and `PUBLIC_STORE_TOKEN_SECRET` (hex 64) is required (`:1819`).
- `TRUST_PROXY` parsing (`config/trust-proxy.ts:15-43`): hop count 1..10 or comma list of IP/CIDR; production requires the allowlist form (`isValidProductionTrustProxy` `:55-62`). Applied in `api.bootstrap.ts:36-41` via `app.set('trust proxy', parsed)`. This is what makes `@Ip()` / throttler keys per real client.
- Keyring (`public-store-token-keyring.ts:23-43`): production throws `PUBLIC_STORE_TOKEN_SECRET_REQUIRED` if missing; non-production falls back to `'dev-only'`; `PUBLIC_STORE_TOKEN_SECRET_PREVIOUS` enables expand/contract rotation.

---

## 3. Opening hours, pause, exceptions, "open now"

Models: `BranchOpeningHours { weekday 0..6, opensAt "HH:MM", closesAt "HH:MM" }` with `@@unique([tenantId, branchId, weekday, opensAt])` (`schema.prisma:1809-1828`); `BranchOpeningException { date @db.Date, closed Boolean default true, opensAt?, closesAt?, note? }` `@@unique([tenantId, branchId, date])` (`:1840-1861`); `BranchSettings.publicStorePausedUntil DateTime?`, `publicStorePauseReason String?` (`:1762-1764`). DB CHECKs mentioned in comments: `BranchOpeningHours_opensAt_format`, `BranchOpeningException_open_needs_window` (`dto/opening-hours.dto.ts:16-24`, `branch-opening-hours.ts:194-197`) — I did not read the migrations.

Reading (`readStoreOpenInput`, `branch-opening-hours.service.ts:71-151`): parallel `branch.timezone`, `branchSettings.publicStorePausedUntil`, all `branchOpeningHours`, `branchOpeningException` in `[now−2d, now+10d]` UTC-midnight bounds; `hasOpenShift = windows.length > 0 ? false : shift.count({status:'OPEN'}) > 0` (`:125-134`). Exception dates are read as `date.toISOString().slice(0,10)` (UTC, not branch TZ) (`:143`).

Decision (`decideStoreOpen`, `branch-opening-hours.ts:290-333`):
- `paused = pausedUntil > now`.
- **No windows configured** (`windows.length === 0`): paused → `{open:false, reason:'CLOSED_BY_PAUSE', nextOpenAt: pausedUntil}`; else `hasOpenShift ? open : {open:false, reason:'NO_SHIFT', nextOpenAt:null}` (`:295-306`). I.e. legacy behaviour "open = PDV shift open" survives for branches that never configured hours.
- Windows configured: build concrete intervals for yesterday..+8 days in the branch TZ (`faixasAoRedor` `:217-247`; `LOOKAHEAD_DAYS = 8` `:86`); a window whose `closesAt <= opensAt` crosses midnight (`"18:00"→"02:00"`), and `"00:00"→"00:00"` means the whole day (`:234-242`). An exception for a date REPLACES the whole day: `closed` → no windows; open with times → single window (`windowsOfDay` `:186-203`).
- Not inside any interval → `{open:false, reason:'CLOSED_BY_SCHEDULE', nextOpenAt: first interval start ≥ max(now, pausedUntil)}` (`:313-322`).
- Inside an interval but paused → `{open:false, reason:'CLOSED_BY_PAUSE', nextOpenAt: first open instant ≥ pausedUntil}` (`:324-330`).
- Else open.
- `scheduleAcceptsAt(input, instant)` (`:366-375`): ignores pause and shift; `true` when no windows configured.
- Customer copy `storeClosedMessage` (`:390-417`): `'A loja pausou os pedidos por alguns minutos. Voltamos a receber hoje às HH:MM.'`, `'A loja está fechada no momento. Voltamos a receber amanhã às HH:MM.'` (or weekday name), NO_SHIFT → `'A loja está fechada no momento'`. **`publicStorePauseReason` is never sent to the customer** (`:385-388`).

Admin write side (authenticated, `branch.manage`, `storefront-admin.controller.ts:33-118`): `GET /v1/storefront/config/opening-hours`, `PUT opening-hours` (`ReplaceOpeningHoursDto { windows: OpeningWindowDto[] ≤21 }` atomic replace, `dto/opening-hours.dto.ts:55-60`), `PUT opening-exceptions` (`OpeningExceptionDto {date AAAA-MM-DD, closed, opensAt?, closesAt?, note? ≤120}` `:63-88`), `DELETE opening-exceptions/:date`, `PUT pause` (`PauseStorefrontDto { minutes 0..480, reason? ≤140 }`, `minutes: 0` unpauses, `:102-112`).

**The storefront never receives the weekly schedule or exceptions** — only `open/reason/nextOpenAt`. A v5 screen showing "Horário de funcionamento" needs a new field or route.

---

## 4. Coupons

Models `Coupon` (`schema.prisma:1372-1414`): `code` (uppercased, unique per branch), `type: PERCENT|FIXED|FREE_SHIPPING`, `active`, `percentOff?`, `amountOffCents?`, `minSubtotalCents` (0 = none), `startsAt?/endsAt?`, `maxRedemptions` (0 = unlimited), `maxRedemptionsPerPhone` (default **1**), `redeemedCount`, `appliesToPickup`, `appliesToDelivery`. `CouponRedemption` (`:1427-1445`): `(couponId, ticketId)` unique, `customerPhone` normalized, indexed `[couponId, customerPhone]`. `PublicOrderTicket.discountCents` + `couponId` frozen (`:1220-1227`).

Public capability: `capabilities.coupon = release.PUBLIC_COUPON` in the store payload (`controller:507-510`) — the storefront shows the coupon field only when true (comment `:964-975`). No anonymous coupon route exists by design (enumeration oracle, `coupons.module`/`schema.prisma:1363-1366`); the code enters `POST /quote` (`couponCode`+`subtotalCents`) and comes back inside the signed `quoteToken` (`couponId/couponCode/discountCents/subtotalCents`).

Rule (`coupons/coupon-rules.ts:130-189`, order): inactive → NOT_STARTED → EXPIRED → WRONG_FULFILLMENT → GLOBAL_CAP (`redeemedCount >= maxRedemptions`) → PER_PHONE_CAP (only when phone known) → BELOW_MINIMUM → MALFORMED → NOTHING_TO_DISCOUNT. Discount (`discountFor` `:208-235`): PERCENT = `floor(subtotal × min(pct,100) / 100)` clamped to subtotal; FIXED = `amountOffCents` clamped to subtotal; FREE_SHIPPING = exactly `deliveryFeeCents`. `normalizeCouponCode`: NFD strip accents, remove whitespace, uppercase, ≤32 (`:111-119`).

Three evaluation moments (`coupons.service.ts:114-322`): (1) quote — `resolveForQuote` with `phoneRedemptions: null`, typed code first, then `automaticFreeShipping` (delivery only, `fee > 0`, candidates `FREE_SHIPPING && active && appliesToDelivery && minSubtotalCents <= subtotal`, ordered `minSubtotalCents desc, code asc`, take 10); (2) order — `resolveForOrder` re-reads the coupon by `couponId`, counts `couponRedemption` for the phone, recomputes against the REAL subtotal → 422 on refusal; the value is then frozen in `PublicOrderTicket.discountCents`; (3) accept — `redeemOnAccept(tx, ...)` inserts `CouponRedemption` and CAS-increments `redeemedCount` (`:355-400+`; I read up to `:400`). Admin CRUD lives in `coupons/coupons-admin.controller.ts` (not read).

Gap vs design: the v5 "Cupons" screen (list of available coupons for the customer) has NO backend: nothing lists coupons anonymously, and there is no customer identity to scope "my coupons". The welcome-coupon popup could only be driven by a new curated flag/field (e.g. a `Coupon.isPublicOffer`) exposed via the store payload — does not exist today.

---

## 5. How to add a new public route / new payload field safely

### 5.1 New anonymous route under `PublicStoreController`
1. Add the handler in `public-store.controller.ts` inside the class (inherits `@UseGuards(PublicStoreGuard)` and the class `@PublicRoute`). Read the store ONLY via `@CurrentStore()` (`decorators/current-store.decorator.ts:12-20`), never from `@Param('storeSlug')`.
2. Add its own `@PublicRoute('<motivo>')` if it writes or does anything unusual; the class reason is inherited otherwise. The reason must be ≥12 chars at decorator time (`auth/decorators/public-route.decorator.ts:20-24`) and ≥40 chars for the contract (`route-authentication-contract.spec.ts:358-362`). For any `POST`, the reason must match `/assinatura|token|chave|challengeToken|refresh|isca|teto de|uso unico|re-consulta/i` (`:364-379`).
3. Add `'<METHOD> /public/v1/s/:storeSlug/<path>'` to `EXPECTED_PUBLIC_ROUTES` in `services/api/src/auth/route-authentication-contract.spec.ts` (block `:114-152`) — the test compares the WHOLE set (`:349-356`), so the CI goes red until you do. Also add the row to `services/api/src/auth/route-authority-inventory.spec.ts` in the form `'<METHOD> /public/v1/s/:storeSlug/<path> | PUBLIC | PublicStoreGuard'` (see `:496-500`).
4. Rate limit: `@Throttle({ default: { limit, ttl } })` per route; use `@RateLimitFailClosed()` on anything that writes or costs money. Add `@Header('Cache-Control','no-store')` unless the body is identical for every visitor, in which case set an `ETag` from `etagOf(payload)`.
5. Idempotency policy is mandatory for POST: either `@RequireIdempotency({scope})` + `runCriticalPublicCommand(this.idempotency, store, {...})`, or `@SkipHttpIdempotency({reason:'READ_ONLY_POST', justification})` for read-only POSTs (there is presumably a contract test on this; I did not locate it).
6. Tenant scoping: every Prisma call must carry `tenantId` AND `branchId` literally inside `where` (read/update/delete) or `data` (create); never `include`; never a shared `where` variable (the gate is static: `scripts/check-public-store-isolation.mjs` header `:14-27`, run by `pnpm check:public-store-isolation` (`package.json:127`), `gate-local.mjs:1418`, `release-verify.mjs:293-294`). Cross-table reads are separate queries joined in memory.
7. Anything money/PII: allow-list projection in a pure module (pattern: `public-order-tracking.ts`), sanitize inbound text with `sanitizeText/sanitizeName/sanitizePhone`, uniform 404 for "not found" vs "not yours".
8. New constructor dependency: append LAST, `@Optional()`, and register the provider in `public-store.module.ts` (see `:78-88`, `:152-159` for the two reasons this matters).
9. Tests to add: a case in `public-store.controller.contract.spec.ts` (it builds the controller by position and checks release-capability behaviour, e.g. `:141-200`), an integration case in `public-store.integration.spec.ts` if it touches DB, and — if it is anonymous and writes — a spec proving uniform 404 and per-branch cap. Run `pnpm check:public-store-isolation` and the two `auth/*contract*.spec.ts` files.

### 5.2 New field in an existing public payload (client compatibility)
The client validates every response in `apps/menu/src/public-response-schemas.ts` (wired in `apps/menu/src/api.ts:1178,1197,1204,1211,1236,1263,1270,1287`). Per-schema tolerance:

| Route | Client schema | Unknown top-level key | Notes |
|---|---|---|---|
| `GET /s/:slug` | `storeResponseV1` (`:298-480`) | **passes silently** (field-by-field) | typed fields when present are type-checked; `onlinePayment.pix` and `card.mode` are closed enums |
| `GET /s/:slug/menu` | `menuResponseV1` (`:482-493`) | passes | item fields `prepMinutes/priceFromCents/popularity/featured/videoUrl/galleryImageUrls` optional |
| `GET /s/:slug/session` | `sessionResponseV1` (`:286-296`) | **`exactKeys` → breaks** | |
| `GET /s/:slug/status` | `statusResponseV1` (`:495-514`) | **`exactKeys` → breaks** | reason is a nullable string (not enum) |
| `POST /quote` | `quoteResponseV1` (`:516-564`) | passes | `totals`, `estimated` optional |
| `POST /orders` | `orderResponseV1` (`:566-610`) | passes | `status` closed enum |
| `GET /t/:token` | `trackedOrderResponseV1` (`:635-802`) | **`allowedKeys` → breaks unless listed** | `journeyStep`, `paymentStatus` closed enums |
| `POST /cancel` | `cancelResponseV1` (`:619-633`) | **`exactKeys` → breaks** | `status` closed enum |

Deploy order convention (comment `:652-667`): `apps/menu` and the API deploy independently (own `watchPatterns` on Railway), so **add the key as OPTIONAL to the client schema and ship the storefront FIRST, then the API**. Server-side, add the field to the relevant pure type + projection (e.g. `PublicTrackingView` + `projectPublicTracking`), update the exact-keys assertion in `public-order-tracking.spec.ts:124`, and keep "absent/null = disabled" semantics (`controller:583-586`). Never add a new VALUE to `journeyStep`/`paymentStatus` — add a boolean/field instead (`public-order-tracking.ts:156-173`). The `theme` example (`controller:432-444`, schema `:308-329`) is the model: server sends lowercase, client validates type only, `resolveTheme` falls back to light.

### 5.3 New BranchSettings/Branch column
Prisma migration under `services/api/prisma/migrations/<YYYYMMDDHHMMSS>_<snake_name>/` (latest seen: `20260929020000_payment_settlement_reconciliation`); default must be the SAFE value (house rule "toda forma nasce desligada", exception documented for the three door methods `schema.prisma:1680-1697`). Then: select it in `controller.store()` `:321-347`, map it in the payload with an explicit default, add it to `StorefrontAdminService.get()` select+return (`storefront-admin.service.ts:142-172`, `:186-270`), to `UpdateStorefrontDto` (`dto/update-storefront.dto.ts`, use `@ValidateIf(v => v !== undefined)` for booleans — `null` would 500, see `:18-35`), and to the client `Store` type (`apps/menu/src/api.ts:85+`) + `storeResponseV1`. Note `release-capabilities.ts` comment `:279-290` and `update-storefront.dto.ts:104-133`: config written behind a closed capability "wins alone" the day the capability opens — measure every such column before merging.

---

## 6. Fields that exist but the storefront does not consume (or receives and ignores)

Verified by grepping `apps/menu/src` (excluding specs, `api.ts`, `public-response-schemas.ts`) for each store payload key:

| Field | Exposed to storefront? | Consumers in `apps/menu/src` | Note |
|---|---|---|---|
| `paymentFirst` (`BranchSettings.publicOrderPaymentFirst`) | yes (`controller:671`) | **0 files** (only type + schema) | Sent, never rendered. Server also no longer honours it (`public-order.service.ts:1164-1199`) |
| `coverUrl` | yes | 1 (`components/StoreIdentity.tsx:61`) | |
| `accentColor`, `logoUrl` | yes | 1 each | |
| `pickupMaxChangeCents`, `requiredAboveCents`, `prepaymentRequired` | yes | 1 each | |
| `capabilities.addressMap`, `captcha` | yes | 2 each | |
| `theme`, `addressLabel`, `minOrderCents`, `maxChangeCents` | yes | 4 each | |
| `description`, `contactPhone`, `maxItems`, `prepMinutes` | yes | 5 each | |
| `notice` | yes | 7 | |
| `BranchSettings.publicStorePauseReason` | **no** | — | deliberately not sent (`branch-opening-hours.ts:385-388`); also not in `StorefrontAdminService.get()` select (`:142-172`) |
| `BranchSettings.publicStorePausedUntil` | indirectly (`/status`) | — | raw value not sent; `nextOpenAt` derived |
| `BranchOpeningHours`, `BranchOpeningException` (weekly grid, notes) | **no** | — | only `open/reason/nextOpenAt` |
| `Branch.latitude/longitude`, `Branch.deliveryConfig` (`maxKm`, `zones[]`, `serviceArea`) | **no** | — | customer never sees fee tiers / radius before quoting; needed for a "Entrega a partir de R$ 5 · até 10 km" hero |
| `BranchSettings.publicOrderAutoAccept`, `publicOrderAutoAcceptHourlyCap`, `publicOrderHourlyCap`, `publicOrderHourlyValueCapCents`, `publicOrderChangeHourlyCapCents`, `publicQuoteHourlyCap` | no (server-side caps) | — | correct; only surfaced via 503/400 codes |
| `BranchSettings.timezone/currency/locale` | no | — | duplicates of `Branch.*`; the storefront uses `Branch.*` via the resolver |
| `BranchSettings.allowOverpayment` | indirectly | — | only via `pickupMaxChangeCents` |
| `Branch.slug` (internal, per-tenant) | no | — | public slug is `BranchStorefrontSlug.slug` |
| `Coupon` list / welcome coupon | **no route** | — | see §4 |
| Customer identity (WhatsApp OTP login, order history, account) | **nothing in public-store** | — | `PublicOrderTicket` is anonymous; `Customer` exists in the domain (tracking comment `:1163-1164`) but no public auth surface. The v5 screens "login por WhatsApp OTP", "pedidos", "conta" have no backend here |
| Courier position / live ETA | no | — | tracking exposes `promisedWindow`, `deliveryCode` only (§1.7) |
| Half-and-half pricing rule | unknown | — | modifier groups support `minSelected/maxSelected` with repeated units (`priceFromCentsOf` multiplies cheapest × units); I did not read `orders/modifier-selection.ts` `resolveModifiers`, so whether "higher half wins" pricing exists is NOT verified |

`Product` fields consumed by the menu payload: `id, categoryId, name, description, priceCents, imageUrl, videoUrl, galleryImageUrls, isAvailable, preparationTimeMinutes, sortOrder` (order only). Not exposed: `kitchenStationId`, `costCents` (mentioned in comments; I did not read the `Product` model).

---

## 7. Test files that pin the current contracts (what will go red)

- `services/api/src/auth/route-authentication-contract.spec.ts` — set equality of public routes (`:349-356`), reason length/regex.
- `services/api/src/auth/route-authority-inventory.spec.ts` — route | authority | guard rows.
- `services/api/src/public-store/public-store.controller.contract.spec.ts` — 13 cases (`:141-841`): idempotency key binding, release preconditions, payload flags (`fulfillment`, `onlinePayment.pix`, `onDeliveryPayment.*`, `paymentFirst`).
- `services/api/src/public-store/public-store.cache.contract.spec.ts` — `Cache-Control` and ETag of `/s/:slug`, `/session` no-store (`:88-152`).
- `services/api/src/public-store/public-order-tracking.spec.ts:124` — exact key list of the tracking body.
- `services/api/src/public-store/branch-opening-hours.spec.ts` (456 lines) — pure clock tests.
- `apps/menu/src/payment-status-contract.test.ts`, `state/journey.test.ts`, `refund-pending.behavior.test.ts` — client-side enum parity.
- Gate `scripts/check-public-store-isolation.mjs` (also self-tests) via `pnpm check:public-store-isolation`.

---

## 8. Not verified / open questions

1. Whether Express `etag`/`fresh` handling returns 304 for `/s/:slug` and `/menu` when `If-None-Match` matches — the controller only sets the header.
2. Exact behaviour of `@RateLimitFailClosed()` when Redis is down (I read the decorator and the key prefix `closed:` at `redis-throttler.storage.ts:36`, not the branch).
3. `resolveModifiers` (`orders/modifier-selection.ts`) — pricing of repeated options and "half-and-half" semantics.
4. `measureRouteDistance` (`delivery/delivery-distance.service.ts`) and where `serviceArea` (city allowlist) is enforced.
5. DB CHECK constraints for opening hours (migrations not read).
6. `PublicOrderInboxService.aceitarAutomaticamente` conditions (shift open, `publicOrderAutoAcceptHourlyCap`) — only referenced.
7. Whether `StorefrontAdminService.get()` returns pause state anywhere (the select at `:142-172` does not include `publicStorePausedUntil`).
8. The `POST /public/v1/rum` and `POST /public/v1/signup` controllers were not read.
