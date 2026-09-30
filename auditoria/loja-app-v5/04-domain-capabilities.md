# 04 — Domain capabilities the "Loja App v5" design needs: exists / partial / missing

Read-only reconnaissance, 29/09/2026, branch `feat/loja-app-v5` (main `df8bfda7`). Monorepo root
`C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os`. All paths below are relative to that root
unless absolute. Schema = `services/api/prisma/schema.prisma` (8317 lines). Line numbers were read
from the working tree at the time of this report; nothing was modified.

Conventions: **EXISTS** = usable today with at most a projection change; **PARTIAL** = model or
service exists but the design's use is not served; **MISSING** = no model, service, route or screen.

---

## 0. The public-surface contract every new capability must respect (read this first)

These constraints bound every "minimal viable way" below.

1. **Fail-closed auth.** `JwtAuthGuard` is the global `APP_GUARD` (comment at
   `services/api/src/auth/guards/jwt-auth.guard.ts:25`); it reads the `access_token` httpOnly
   cookie first, then `Authorization: Bearer` (`jwt-auth.guard.ts:222-232`). A route is anonymous
   only with `@PublicRoute(reason)` where `reason.length >= 12`
   (`services/api/src/auth/decorators/public-route.decorator.ts:17-28`).
2. **Every anonymous route is inventoried twice.** `EXPECTED_PUBLIC_ROUTES` in
   `services/api/src/auth/route-authentication-contract.spec.ts:52` (storefront entries at
   `:118-123`) and the per-route authority rows in
   `services/api/src/auth/route-authority-inventory.spec.ts:496-500, 936-939` (`'GET /public/v1/s/:storeSlug | PUBLIC | PublicStoreGuard'` etc.). A new public route without both lines turns CI red. Memory
   note `route-auth-fail-closed.md` says the same.
3. **Tenant discovery is one file.** Only `public-store-resolver.service.ts` may query without a
   tenant (`services/api/src/public-store/public-store-resolver.service.ts:40-52`); the gate
   `check:public-store-isolation` (`package.json:127` →
   `scripts/check-public-store-isolation.mjs`) knows that exception by file name. Every other
   public read goes through `PublicStoreGuard` + `@CurrentStore()` (`public-store.controller.ts:127-128`).
4. **The storefront controller is `public/v1/s/:storeSlug/*`** (`public-store.controller.ts:128`).
   Existing anonymous routes: `GET s/:storeSlug` (`:247`), `GET .../session` (`:691`),
   `GET .../menu` (`:697`), `GET .../status` (`:714`), `POST .../quote` (`:758`),
   `POST .../orders` (`:995`), `GET .../t/:trackingToken` (`:1188`),
   `POST .../t/:trackingToken/cancel` (`:1438`), `POST .../beacon` (`:1501`). Each has its own
   `@Throttle` (120/min reads, 20/10 min quote, 5/10 min orders and cancel).
5. **Anonymous writes never create `Order`.** The only table the anonymous surface writes is
   `PublicOrderTicket` (schema `:1150`, doc block `:1143-1149`); the authenticated accept in
   `public-order-inbox.service.ts` materializes the order via `DirectOrderService`.
6. **Release capabilities gate features globally**, default off:
   `PUBLIC_STOREFRONT/PICKUP/DELIVERY/PIX_ONLINE/CARD_ONLINE/VOUCHER_ON_DELIVERY/COUPON/ADDRESS_MAP`
   (`services/api/src/config/release-capabilities.ts:11-15, 25, 53-54`; env at
   `services/api/src/config/env.schema.ts:166-170, 187, 202-203`).
7. **The menu app is a separate Vite app on purpose** (`apps/menu/vite.config.ts` comment: "Sem PWA,
   sem router, sem i18next, sem Mapbox, sem Three.js. O peso desta página é o produto."), served by
   `apps/menu/serve.mjs` at `/pedir/<slug>` (`serve.mjs:172`), product deep-link
   `/pedir/<slug>/p/<id>` (`:174`), courier portal `/pedir/e/<token>` (`:191`). The `/pedir/`
   prefix is "impresso em QR code" (`:233`) and must not change.
8. **Money never comes from the request body.** Fee/distance/coupon arrive inside an HMAC
   `quoteToken` valid 30 min (`public-store.controller.ts:741-758`); coupon discount is frozen on
   the ticket (`schema.prisma:1215-1224`).

---

## (a) END-CUSTOMER ACCOUNTS — **MISSING** (only a staff-side CRM `Customer` exists)

### What exists

- **`Customer` model** `schema.prisma:2398-2422`:
  `id, tenantId, branchId, name, phone?, email?, status CustomerStatus, birthDate?, preferences Json?, privacyConsentAt?`.
  Scoped **per branch** (`branchId` required, relation to `Branch` `:2412`), indexes
  `@@index([tenantId, branchId])`, `@@index([phone])`, `@@index([email])` (`:2419-2421`).
  **No uniqueness on phone** — the same person can exist N times per branch and once per branch of
  the same tenant. `CustomerStatus` enum at `:380`.
- Relations: `CustomerNote[]` (`:2424`), `TableSession.customerId` (`:2346`, `SetNull`),
  `Reservation.customerId` (`:2444`), `WaitlistEntry.customerId` (`:2475`).
- **Staff CRUD only**: `services/api/src/customers/customers.controller.ts` is
  `@UseGuards(JwtAuthGuard, PermissionGuard)` + `@Controller('customers')` (`:30-32`), permissions
  `customer.view` / `customer.manage`. Routes: `GET /`, `GET :id`, `GET :id/history`,
  `GET :id/notes`, `POST /`, `PATCH :id`, `POST :id/notes`, `PATCH :id/notes/:noteId`,
  `GET :id/personal-data` (LGPD access/portability, `:114-117`), `DELETE :id` with body
  (LGPD erasure, `:131-139`).
- **LGPD machinery is real and reusable**: `services/api/src/customers/data-subject.service.ts`
  (`ERASED_SUBJECT_NAME`, `PERSONAL_HOLD_CLASSES`, `ORDERS_IN_FLIGHT`, `ErasureRemainder`, `:44-76`);
  audit redaction `services/api/src/audit/audit-personal-data-redaction.ts`; retention classes
  `PERSONAL_INTAKE / PERSONAL_REGISTRY / PERSONAL_PROSPECT`
  (`services/api/src/data-retention/retention-policy.ts:110-112`, `PublicOrderTicket` entry at
  `:811-813`). Courier equivalent at `services/api/src/couriers/courier-data-subject.controller.ts:61,79`.
- **Privacy consent versioning exists on the TICKET, not on a person**:
  `PublicOrderTicket.privacyNoticeVersion String?` and `privacyConsentAt DateTime?`
  (`schema.prisma:1288-1316`), stamped server-side. Client side:
  `apps/menu/src/privacy-notice.ts` (version `AAAA-MM-DD`, controller = the restaurant, base legal
  art. 7 V; note "NAO HA CAMPO DE RAZAO SOCIAL NEM DE CNPJ" in Tenant/Branch/BranchSettings).
  DTO field `privacyNoticeVersion?` at `services/api/src/public-store/dto/create-public-order.dto.ts:399`.
- **Public orders do NOT create or link a `Customer`**: `grep prisma.customer` across
  `services/api/src/public-store/*.ts` and `services/api/src/orders/*.ts` returned nothing. Identity
  on the ticket is `customerName`/`customerPhone` strings (`schema.prisma:1166-1167`); on accept
  they are copied to `Order.customerName/customerPhone` (`schema.prisma:3980-3981`;
  `DirectOrderInput.customerName/customerPhone` `services/api/src/orders/direct-order.service.ts:35-36`).
- **Client-side "memory" only**: `apps/menu/src/state/customer.ts` keeps
  `{name, phone, address, remembered}` in `localStorage` key `shop:customer:v2`, TTL 30 days
  (`CUSTOMER_TTL_MS`), opt-in `remembered`, with `forgetCustomer`. Order history is local too:
  `apps/menu/src/state/order-history.ts` (`PastOrder {slug, token, placedAt, totalCents, lines}`,
  90-day TTL per header comment in `customer.ts`).
- **Staff auth stack that must NOT be reused for customers**: `JwtPayload` is
  `{sub, tenantId, branchId, email, authVersion, mfaVerifiedAt, amr, act, sessionKind:'SUPPORT'...}`
  (`services/api/src/auth/auth.types.ts:24-49`); `RefreshToken` (`schema.prisma:2112`),
  `MfaLoginChallenge` (`:2186`), `AccountActionToken` with `AccountActionTokenType {OWNER_INVITE, PASSWORD_RESET}`
  (`:629-632`, `:2019`). TOTP provider `services/api/src/auth/totp-provider.service.ts` is staff MFA
  (the only "otp" hit in the repo).
- **Anti-abuse primitives available for an OTP endpoint**: `@Throttle`, `@RateLimitFailClosed()`,
  `@RequireIdempotency` / `runCriticalPublicCommand` (`public-store.controller.ts:1431-1460`),
  captcha `PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile'|'recaptcha'` (`env.schema.ts:250-263`),
  `sourceIpHash` salted (`schema.prisma:1275`), per-branch hourly caps
  (`BranchSettings.publicOrderHourlyCap` `:1526`).

### What is missing for the design ("Entrar por WhatsApp", 4-digit code, "Continuar sem conta", Conta screen)

- No customer identity that spans branches of a tenant (the design's account shows "Clube MaWall em
  todas as filiais" and "Filial preferida").
- No customer credential/session model, no OTP model, no customer JWT/cookie, no guard.
- No public route for any of it; no `Customer.phone` uniqueness; no `Customer` ↔
  `PublicOrderTicket`/`Order` link (so "Meus pedidos" server-side is impossible today; only
  localStorage tokens).
- No saved addresses model ("Meus endereços · Casa, Trabalho"), no saved payment methods (design
  "Visa •••• 4821" — note: card never touches the server, `schema.prisma:1104-1108`; MP tokenization
  is client-side in `apps/menu/src/state/card-tokenization.ts`; storing a card requires MP "customer
  & cards" API, out of scope of anything present).
- WhatsApp delivery of the code is blocked externally (see (b)).

### Minimal viable way

1. New model `StoreCustomerAccount` (tenant-wide, **not** per branch): `id, tenantId, phoneE164 @unique per tenant (@@unique([tenantId, phoneE164])), name?, createdAt, lastLoginAt, privacyNoticeVersion, privacyConsentAt, marketingOptInAt?, whatsappOptInAt?, pushOptInAt?`.
   Keep the legacy CRM `Customer` untouched; add optional `storeCustomerAccountId` on
   `PublicOrderTicket` (nullable — guest checkout keeps working) and on `Order` via the accept path.
2. New model `StoreCustomerOtp`: `id, tenantId, phoneE164, codeHash (sha256+salt), expiresAt (5 min), attempts Int, consumedAt?, sourceIpHash, channel 'WHATSAPP'|'SMS'|'FAKE'`. 4 digits is weak alone: cap 5 attempts/code, 3 codes/phone/10 min, per-branch hourly cap in `BranchSettings`, and require the captcha descriptor already exposed in the store payload (`public-store.controller.ts` line offset `+60` `captcha: this.captcha?.publicDescriptor`).
3. New model `StoreCustomerSession` (opaque token hash like `PublicOrderTicket.trackingTokenHash` and `CourierRunToken.tokenHash`, `schema.prisma:1158`, `:2624`), 30–90 day TTL, revocable; **do not** issue the staff JWT (its guard compares `authVersion` against `User`, `jwt-auth.guard.ts:178-218`). New `StoreCustomerGuard` reading `Authorization: Bearer <opaque>` (cookies are cross-origin: storefront has its own domain, `vite.config.ts` "Em produção ele tem domínio próprio").
4. Routes under the existing controller: `POST s/:storeSlug/auth/otp/request`, `POST .../auth/otp/verify`, `GET .../me`, `GET .../me/orders`, `POST .../auth/logout` — each `@PublicRoute(...)`, `@Throttle`, `@RateLimitFailClosed`, added to both inventories (§0.2).
5. Wire consent: reuse `privacyNoticeVersion` semantics from the ticket; store per account; export/erase via a new branch of `DataSubjectService` (mirror `courier-data-subject.service.ts`), and add the new tables to `retention-policy.ts` classes (`PERSONAL_REGISTRY` for the account, `PERSONAL_INTAKE` for OTP rows with a short TTL).
6. Guest path stays exactly the current `POST s/:storeSlug/orders` (no account required).

---

## (b) MESSAGING PROVIDERS — **PARTIAL** (e-mail real but staff-only; web push staff-only; WhatsApp MISSING)

### Mail (Resend)
- Module `services/api/src/mail/` : `mail.service.ts`, `resend.mailer.ts`, `fake.mailer.ts`,
  `noop.mailer.ts`, `mail-suppression.service.ts`, `templates/mail-templates.ts`.
  Provider selection `selectMailer` (`mail-provider.factory.ts:19-28`): `noop` default, `fake`, `resend`.
  Credential only via vault ref `MAIL_PROVIDER_SECRET_REF` (`sealed:`/`scoped:`), never env
  (`mail-provider.factory.ts:35-79`; `env.schema.ts:886-919`: `MAIL_ENABLED`, `MAIL_PROVIDER`,
  `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME`, `MAIL_RESEND_TIMEOUT_MS`).
- Templates are **staff/billing only**: `MAIL_TEMPLATE_VERSIONS = { 'owner-invite', 'password-recovery', 'platform-password-changed', 'billing-invoice', 'operational-alert' }`
  (`templates/mail-templates.ts:37-43`). Journal `EmailDeliveryAttempt` (`schema.prisma:7854`),
  `EmailSuppression` (`:7823`). Memory: production has `MAIL_ENABLED=true/resend` (auditoria 26/09).
- **Gap**: no customer-facing template (order confirmation, OTP by e-mail) and customers have no
  e-mail field on the ticket. Adding a template = new key in `MailTemplateKey` + version map.

### WhatsApp / SMS — **MISSING**
- No Twilio, Z-API, Evolution, Meta Cloud API client anywhere in `services/api/src` (grep for
  `whatsapp|twilio|z-api|zapi|evolution-api|sms` only hits comments and the `wa.me` deep link).
- The only WhatsApp integration is **`wa.me` deep links opened by the operator**:
  `CourierRunToken.sentVia = 'WA_ME'` today, `'CLOUD_API'` reserved for "quando a Meta enviar direto"
  (`schema.prisma:2651-2661`); UI in `apps/web/src/components/delivery/CourierLinkActions.tsx`,
  `courier-link.ts`, `StorefrontInbox.tsx`, `RoutesDeliveries.tsx` (all `wa.me` hits).
- Program blocker `BLK-META-001 · WhatsApp oficial` is `BLOCKED_EXTERNAL_HOMOLOGATION`, readiness
  `D0_UNKNOWN`, needs "escolher Cloud API/BSP, iniciar verificação e aprovar finalidade/consentimento"
  (`docs/program/blockers.md:509-518`). `alert-push.transport.ts:8-13` cites the same blocker as the
  reason web push was chosen.
- Consequence for the design: "Receber código no WhatsApp" cannot be honest in production today.
  Minimal path: a `MessagingPort` (like `MailerPort`, `services/api/src/mail/mailer.port.ts`) with
  `fake`/`noop` adapters now and a Cloud API/BSP adapter when BLK-META-001 clears; **or** ship OTP by
  SMS via a BSP (also absent) — either way a new provider contract + vault-ref credential like
  `MAIL_PROVIDER_SECRET_REF`. Until then the login screen should offer "Continuar sem conta" as the
  default and hide/disable the OTP button by capability (add `PUBLIC_CUSTOMER_LOGIN` to
  `release-capabilities.ts`, exposed in `capabilities` of the store payload next to `coupon`/`addressMap`).

### Web push — **EXISTS for staff, MISSING for customers**
- Server: `PushSubscription` model is `userId`-bound (`schema.prisma:1876-1912`, `user User @relation`
  `:1907`); `AlertNotification` (`:1914`); `WebPushTransport` using `web-push` and VAPID
  (`services/api/src/operational-alerts/alert-push.transport.ts:1-3`, env `VAPID_PUBLIC_KEY/PRIVATE_KEY/SUBJECT`
  `env.schema.ts:288-290`); `AlertDeliveryService` (`alert-delivery.service.ts:48-53`, only transport is
  web push, `channel` default `"WEB_PUSH"` `schema.prisma:1936`). Routes `alerts/push`:
  `GET public-key`, `POST subscribe`, `POST unsubscribe`, `GET devices` (`push-subscription.controller.ts:64-149`) — all behind JWT.
- Admin PWA: `apps/web/pwa-policy.mjs` (vite-plugin-pwa, `importScripts: ['/push-sw.js']`),
  `apps/web/src/lib/alert-push.ts`.
- **Menu app has no service worker, no manifest** (see (l)), so customer push is impossible without
  adding both; a customer push subscription needs a new model keyed by `StoreCustomerAccount`/device,
  not `userId`.

### Realtime sockets — **staff-only**
- `@WebSocketGateway({ namespace: '/realtime' })` verifies a staff JWT in `handleConnection`
  (`services/api/src/realtime/realtime.gateway.ts:79-81, 152-164`) and joins branch/permission/
  kitchen/bar/table rooms (`:208-262`). `RealtimeService.tableRoom/emitToBranch/emitToTable`
  (`realtime.service.ts:44, 73, 92`); `public_order.*` events go to the **branch** room (`:297`).
- The storefront **polls**: `apps/menu/src/state/serial-poll.ts` (`startSerialPolling`) against
  `GET s/:slug/t/:token` and `GET s/:slug/status`. The courier portal also polls
  (`GET public/v1/run/:token/changes`, `courier-link-public.controller.ts:515`) — no WS on any anonymous surface.
- For "notificação a cada mudança de status" without push: keep polling (cheap, already
  rate-limited 60/min) — acceptable MVP.

### Operational alerts / Discord
- API alert delivery has **only** web push (above). "Discord" appears only in `scripts/*.mjs`
  (release/observability drills: `scripts/check-deploy-contract.mjs`, `scripts/release-verify.mjs`,
  `scripts/tests/observability-drill.test.mjs`), not in `services/api/src/config/env.schema.ts`.
  Memory `corrente-de-aviso.md` says the first real alert reached Discord — via the ops scripts, not
  the domain. Not a customer channel.

---

## (c) TABLES / QR ORDERING — **PARTIAL** (tables & sessions exist for staff; no customer-facing QR, no table token)

### What exists
- `RestaurantTable` `schema.prisma:2294-2322`: `code, name?, capacity, minCapacity?, status TableStatus, currentSessionId?, sortOrder, floorAreaId?`; `@@unique([branchId, code])`. **No QR/token/slug column.**
- `TableSession` `:2342-2372`: `tableId, customerId?, status, partySize?, openedBy, closedBy?, waiterId?, openedAt, closedAt`; `orders Order[]`, `bill Bill?`, `events TableSessionEvent[]`.
  `TableSessionEvent` `:2374`. `TableStatus` enum `:83`, `TableSessionStatus` `:93`.
- Staff routes: `table-sessions` `GET open, GET :id, GET :id/bill, POST open, PATCH :id/close|cancel|customer|transfer|tickets/:ticketId/deliver|merge, POST :id/events`
  (`services/api/src/table-sessions/table-sessions.controller.ts:30-139`); DTO `open-table-session.dto.ts` = `{customerId?, partySize?, waiterId?, note?}`; `tables` CRUD + `PATCH :id/status` (`tables.controller.ts:25-74`).
- Dine-in order path: `POST orders` with `CreateOrderDto.tableSessionId!` (`services/api/src/orders/dto/create-order.dto.ts:3-5`; controller `orders.controller.ts:304`), items via `POST :id/items`, `PATCH :id/send`. `Order.channel OrderChannel @default(DINE_IN)` (`schema.prisma:3971`; enum `DINE_IN|COUNTER|TAKEAWAY|DELIVERY` `:109-114`).
- `DirectOrderService` explicitly **excludes** `DINE_IN`: `channel: Exclude<OrderChannel, 'DINE_IN'>` (`services/api/src/orders/direct-order.service.ts:24`) — it creates order+bill+ticket for counter/takeaway/delivery. The public accept uses `TAKEAWAY`/`DELIVERY` (`public-order.service.ts:1248`).
- `PublicOrderTicket.channel OrderChannel` (`schema.prisma:1165`) has no table reference; DTO `fulfillment!: 'PICKUP' | 'DELIVERY'` (`create-public-order.dto.ts:248`); tracking `fulfillment: 'PICKUP' | 'DELIVERY'` (`public-order-tracking.ts:147`).
- Waiter app (staff PWA) inside `apps/web/src/waiter/` with routes `tables`, `tables/:tableId`, `tables/:tableId/order`, `tables/:tableId/checkout`, `orders` (`WaiterApp.tsx:54-62`), offline queue (`offline-queue.ts`). Requires staff login.
- QR generation exists only for TOTP enrollment: `qrcode-generator` dependency (`apps/web/package.json:41`) used in `apps/web/src/components/settings/MfaSecurityPanel.tsx:57`. No table QR printing anywhere (grep `qr` in `apps/web/src`, `services/api/src/tables`, `floor-maps`, docs: only MFA and "o link está impresso em QR code" for the store URL).

### Missing for "Na mesa · Mesa 12 · identificada pelo QR code"
- Table-scoped public token (so scanning binds the session to one table without exposing table IDs), a public route to resolve it, a fulfillment `TABLE` on the ticket, and an accept path that attaches to (or opens) a `TableSession` and creates a `DINE_IN` order — which `DirectOrderService` cannot do today.

### Minimal viable way
1. New model `TableQrToken { id, tenantId, branchId, tableId, tokenHash @unique, active, createdBy, rotatedAt }` (same hashing pattern as `CourierRunToken.tokenHash`, `schema.prisma:2624`); admin routes under `tables/:id/qr` (issue/rotate) and a printable sheet in `apps/web` reusing `qrcode-generator` (already a dependency). URL form `/pedir/<slug>?mesa=<token>` keeps the `/pedir/` prefix (`serve.mjs:233`).
2. Public: `GET s/:storeSlug/table/:token` → `{tableLabel, sessionOpen}` (only label; never the id). Extend `PublicOrderTicket` with `tableId?` + `tableQrTokenHash?` and `channel = DINE_IN`; extend DTO `fulfillment` with `'TABLE'` and the tracking projection with `fulfillment: 'TABLE'` (careful: `journeyStep` is a closed enum validated item-by-item on the client — see `public-order-tracking.ts` comments on `awaitingPayment`; add a **field**, not a step).
3. Accept path: in `public-order-inbox.service.ts` when `channel === DINE_IN`, find the open `TableSession` for `tableId` (or open one via `TableSessionsService.open` with `openedBy = reviewer`) and create the order through `OrdersService` (`POST orders` semantics), not `DirectOrderService`. Payment intent for table mode should default to "pay at table"/bill — `PublicOrderPaymentIntent` (`schema.prisma:1060-1121`) has no such value; add `PAY_AT_TABLE`.
4. `BranchSettings.publicOrderAcceptsTable Boolean @default(false)` + admin toggle in the storefront panel; expose in the store payload `fulfillment: {pickup, delivery, table}` (`public-store.controller.ts` payload key `fulfillment` at offset `+30`).

---

## (d) DELIVERY TRACKING FOR THE CUSTOMER — **PARTIAL** (courier position exists internally; the public tracking exposes NO courier data and NO coordinates)

### What exists
- **Public tracking body** `PublicTrackingView` is "Treze campos, nem um a mais"
  (`services/api/src/public-store/public-order-tracking.ts:144-263`): `journeyStep, fulfillment, promisedWindow {from,to}, totalCents, placedAt, serverNow, rejectReason, paymentStatus, awaitingPayment, paymentAction {qrCodeText, qrCodeImageUrl, expiresAt}, displayCode, scheduledFor, deliveryCode`. `JOURNEY_STEPS` at `:60-73`. Route `GET s/:storeSlug/t/:trackingToken` (`public-store.controller.ts:1188`, 60/min).
- The snapshot the controller reads (`TrackingSnapshot`, `:270-360`) includes `delivery: {status, promisedAt, promisedDeadlineAt, deliveryCode, deliveryCodeVerifiedAt, deliveryCodeWaivedAt}` — **no courier, no ETA minutes, no coordinates**. `grep courier|position|latitude|eta|plate|vehicle` in that file returns nothing.
- **Courier data that exists internally**:
  - `Courier { name, phone?, vehicle 'MOTO'|'BIKE'|'CAR', plate?, photoUrl? }` (`schema.prisma:2536-2551`).
  - `CourierRunToken.lastLatitude/lastLongitude/lastPositionAt/lastSeenAt` (`:2635-2642`), written by `POST public/v1/run/:token/position` (`courier-link-public.controller.ts:694`; service `courier-link.service.ts:1933-1953`, emits `courier.position`), freshness `COURIER_POSITION_FRESH_MS` (`:2026-2031`, `positionFreshMinutes` `:567`). Route recording is a separate opt-in (`trackingEnabled`, `trackingConsentVersion`, `:2645-2648`) into `CourierDeliveryTrace` (30 days, `:2711`).
  - `DeliveryOrder { courierId?, routeSeq?, etaMinutes? (cumulative from store, `:2803-2826`), plannedEtaMinutes?, routeGeometry Json? [[lng,lat]…], returnGeometry?, routeDurationSec?, routeSource 'mapbox'|'osrm'|'straight', dispatchedAt(via run), arrivedAt, deliveredAt, courierReportedDeliveredAt… }` (`:2773-2960`).
  - `DeliveryRun { courierId, dispatchedAt, returnDueAt, stops DeliveryOrder[] }` (`:3319-3440`).
  - Courier portal app: `apps/menu/src/courier/*` (`position.ts`, `journey-map.ts`, `sync.ts`), API base `${API_ROOT}/public/v1` (`apps/menu/src/courier/api.ts:623`), guarded by `ReleaseCapabilityGuard, CourierLinkGuard` (`courier-link-public.controller.ts:474-479`).
- **Mapbox**: server `MAPBOX_TOKEN` (routing with live traffic) and `MAPBOX_PUBLIC_TOKEN` (`pk.*`, "vai para o navegador") (`env.schema.ts:1327-1340`), `OSRM_URL` fallback (`:1361`); admin map is Mapbox GL v3 (memory `delivery-layer.md`). Menu app deliberately has no Mapbox (`vite.config.ts` comment); the address pin step uses `PUBLIC_ADDRESS_MAP` capability (`AddressStep.tsx`).
- Promised window: `promisedWindowOf` (`public-order-tracking.ts:625`) from `Order.promisedAt/promisedDeadlineAt` (`schema.prisma:3990-3991`) or `DeliveryOrder.promisedAt/promisedDeadlineAt`.

### Missing for the design (map with route, courier marker, courier card name/moto/placa/call)
- Projection of courier name/vehicle/plate/photo, courier position (fresh only), route geometry, customer coordinate, ETA, and a "call courier" number. **Privacy note**: `Courier.phone` is the courier's personal number; the design's "ligar" should go to the store (`publicStoreContactPhone`) or a masked line, not the courier's own phone, unless the courier consents (`CourierRunToken` already models per-courier consent for tracking; add `sharePhoneWithCustomer`).

### Minimal viable way
1. Extend `TrackingSnapshot.delivery` with `{ courier: {name, vehicle, plate?, photoUrl?} | null, courierPosition: {lat,lng,at} | null (only if `lastPositionAt` within `COURIER_POSITION_FRESH_MS`), routeGeometry (only while `journeyStep === 'SAIU_PARA_ENTREGA'`), destination {lat,lng} (the ticket's own confirmed coordinate — the customer already knows it), etaAt = dispatchedAt + etaMinutes }`. Add them as **new optional fields** on `PublicTrackingView` (the file's rule: never a new `journeyStep`). Update the response schema in `apps/menu/src/public-response-schemas.ts`.
2. Keep the polling cadence (60/min) — position freshness is minutes, not seconds.
3. Map rendering: either a static Mapbox image URL built server-side (needs `MAPBOX_PUBLIC_TOKEN` and no client SDK — cheapest and consistent with "sem Mapbox" in the menu bundle), or lazy-load Mapbox GL only on the tracking screen (bundle budget test `apps/menu/performance-budget.test.mjs` will need adjusting).
4. Admin toggle `BranchSettings.publicTrackingShowsCourier Boolean @default(false)` + per-courier consent flag before exposing name/plate/position.

---

## (e) REVIEWS / RATINGS — **MISSING** (own-channel); only iFood review mirror exists

- `ChannelReview` `schema.prisma:7236-7311` mirrors marketplace reviews: `connectionId, externalId, orderId? (partner id), rating Int?, comment?, customerName?, publishedAt?, answered, answerText, answeredAt, answeredByUserId, payload Json`; `@@unique([connectionId, externalId])`. Synced by `services/api/src/integrations/channel-order-review.service.ts`, answered via `ProviderCommandType.ANSWER_REVIEW` (`:6845-6848`). It is bound to an `IntegrationConnection` — cannot hold a PUBLIC_LINK review.
- No rating on `Order`, `PublicOrderTicket`, `Product`, `Branch`; no "store rating 4,8"; no public route; no admin screen for own reviews; nothing in `apps/menu/src` (grep `rating|avalia|review` hits only address review UI).
- Minimal viable way: new model `StoreOrderReview { id, tenantId, branchId, ticketId @unique (FK composite like CouponRedemption `:1441`), storeCustomerAccountId?, rating Int 1..5, tags String[], comment? @db.VarChar(280), createdAt }`; public route `POST s/:storeSlug/t/:trackingToken/review` (possession of the tracking token = authorization, same as cancel `public-store.controller.ts:1420-1438`; allowed only when `journeyStep` is `ENTREGUE`/`RETIRADO`; idempotent by `@@unique(ticketId)`); branch aggregate `avg/count` cached in the store payload (`rating: {average, count} | null`, hide below N=10); admin list in the storefront panel + Central Operacional alert on rating ≤ 2 (engine `alerts-engine.service.ts`). Loyalty bonus "+20 pts" hooks in (f).

---

## (f) LOYALTY ("Clube MaWall") — **MISSING entirely**

- `grep -n "loyalty|points|reward|cashback"` in `schema.prisma` hits only `webhookEndpoints`. No wallet, no ledger, no levels, no rewards catalog, no redemption; nothing in `apps/menu/src`, `apps/web/src`; `TenantFeatureFlagKey` (`schema.prisma:467-476`) has no loyalty flag. Docs grep for `fidelidade|programa de pontos` returns nothing relevant.
- Prerequisite: (a) tenant-wide customer account (points "em todas as filiais").
- Minimal viable way (ledger-first, like every money table here):
  - `LoyaltyProgram { tenantId @unique, enabled, pointsPerReal Int (100 cents → N pts), ratingBonusPoints Int @default(20), levels Json [{name:'Maré', minPoints}], createdAt }` — configured in the admin storefront tab.
  - `LoyaltyReward { id, tenantId, name, costPoints, kind 'PRODUCT'|'COUPON', productId?, couponId?, active, sortOrder }`.
  - `LoyaltyLedgerEntry { id, tenantId, accountId, deltaPoints, kind 'EARN_ORDER'|'EARN_REVIEW'|'REDEEM'|'EXPIRE'|'ADJUST', ticketId?, reviewId?, rewardId?, createdAt }` with `@@unique([accountId, kind, ticketId])` so accept-retry never double-credits (same CAS/idempotency discipline as `CouponRedemption`, `schema.prisma:1436-1445`); balance = SUM, cached on account.
  - Earn on **accept** in `public-order-inbox.service.ts` (where `CouponRedemption` is debited), not on ticket creation; reverse on `CANCELLED`/refund.
  - Redeem = create a single-use `Coupon` (existing engine, `type FIXED`/`FREE_SHIPPING`, `maxRedemptions 1`, per-account) so checkout math stays in `coupon-rules.ts`. The design's "entra no próximo pedido" maps to that.
  - Public routes: `GET s/:slug/me/loyalty`, `POST s/:slug/me/loyalty/redeem/:rewardId` (behind the customer guard). Cart preview "Você ganha N pontos" = pure client math from `pointsPerReal` published in the store payload.

---

## (g) MULTI-BRANCH — **PARTIAL** (data exists; no public branch listing, no distance)

### What exists
- `Tenant { id, name, slug @unique, lifecycleStatus… branches Branch[] }` (`schema.prisma:733-799`).
- `Branch { id, tenantId, name, slug, timezone, currency, locale, latitude?, longitude?, addressLabel?, deliveryConfig Json?, publicOrderingEnabled @default(false), publicStoreLogoUrl?, publicStoreCoverUrl?, publicStoreDescription? @db.VarChar(280), publicStoreContactPhone? @db.VarChar(24) }` (`:801-937`); `@@unique([tenantId, slug])`, `@@unique([tenantId, id])`. **No branch phone other than the public one, no CNPJ/razão social** (confirmed in `privacy-notice.ts` comment).
- **Public slug is per BRANCH and globally unique**: `BranchStorefrontSlug { slug @unique, tenantId, branchId, status ACTIVE|RETIRED }` (`:989-1006`), resolver `public-store-resolver.service.ts:69-149` (retired slug → `{kind:'moved'}` 308). One slug = one branch; **there is no store-group / network slug**, no route listing sibling branches of a tenant publicly. Staff `GET branches` and `GET branches/current` (`branches.controller.ts:15-21`, service selects only `id,tenantId,name,slug,timezone,currency,locale`) require JWT.
- Opening hours per branch: `BranchOpeningHours {weekday, opensAt 'HH:MM', closesAt}` (`:1809-1838`), `BranchOpeningException {date @db.Date, closed, opensAt?, closesAt?, note?}` (`:1840-1874`), pause `BranchSettings.publicStorePausedUntil/publicStorePauseReason` (`:1666-1673`). Public `GET s/:slug/status` returns `{open, reason, nextOpenAt, serverNow, staleAfter}` (`branch-opening-hours.service.ts:28-45`); **the weekly windows themselves are not published** (`apps/menu/src/state/schedule.ts` header: "o payload público da loja não publica os horários de funcionamento").
- Distance utilities: `haversineMeters(a: LatLng, b: LatLng)` (`services/api/src/core-ai/routing/route-optimizer.ts:51`), `measureDistance` wrapper in `services/api/src/delivery/delivery-distance.service.ts` (street route via `RoutingProvider`, fallback straight line), geocoding chain Mapbox→Nominatim (own instance only) `services/api/src/delivery/geocoding-provider.ts`, service area by city `service-area.ts`, zones `delivery-zones.ts` (`DEFAULT_DELIVERY_CONFIG {maxKm:10, zones:[{3,500},{6,800},{10,1200}]}` `:36-40`). The public quote already uses `Branch.latitude/longitude` as origin (`public-store/delivery-quote.service.ts:289-302`).
- The store payload already carries `name, slug, logoUrl, coverUrl, description, addressLabel, contactPhone, timezone, accentColor, theme, prepMinutes, notice, minOrderCents, …, fulfillment, capabilities, onlinePayment, onDeliveryPayment, paymentFirst` (`public-store.controller.ts:~400-690`; client type `Store` in `apps/menu/src/api.ts:85-192`).

### Missing for "Escolha a filial" (status, hours text, distance, "Usar minha localização", selector pill)
- A tenant-level public identity ("MaWall Peixaria") and a public list of the tenant's published branches with `{slug, label, addressLabel, open, nextOpenAt/closesAt, prepMinutes, lat/lng, rating}`; client-side distance from the device's GPS.

### Minimal viable way
1. Add `Tenant.publicNetworkSlug String? @unique` + `publicNetworkName` (or reuse `Tenant.slug`, but it is not a public namespace today) and a tiny `StorefrontNetworkSlug` table mirroring `BranchStorefrontSlug` if retirements matter. Alternatively, cheaper: publish siblings from any branch slug — `GET s/:storeSlug/branches` → all branches of `store.tenantId` with `publicOrderingEnabled = true` and an ACTIVE slug (query stays tenant-scoped, so the isolation gate is satisfied). Add both inventories (§0.2).
2. Payload per sibling: `{slug, name, addressLabel, latitude, longitude, open, nextOpenAt, closesAt (derive from today's windows via `decideStoreOpen` input), prepMinutes}`. Distance = `haversineMeters` **in the browser** (copy the 15-line function to `apps/menu/src/state/`; no server call, no PII in URLs — never send GPS to the API for listing).
3. "Usar minha localização" is `navigator.geolocation` (the address step already does GPS, `create-public-order.dto`/quote `gps` input `delivery-quote.service.ts:204-232`).
4. Cart is already per-slug (`apps/menu/src/state/cart.ts`, "a sacola é do PEDIDO"), so switching branch naturally isolates the bag; the design's toast "Você está na filial X" matches.
5. Publish the weekly windows in the store payload (`openingHours: [{weekday, opensAt, closesAt}]`) so "Aberto até 23h" is real, and so the scheduler (j) can show valid slots.

---

## (h) CATALOG FEATURES — **PARTIAL** (media, sort, featured, popularity, modifiers exist; tags/badges, half-and-half, upsell, availability windows MISSING)

### Product (`schema.prisma:3778-3832`)
- Fields: `categoryId?, kitchenStationId?, type ProductType {SIMPLE, COMBO, SERVICE} (:320-324), sku?, name, description?, imageUrl?, videoUrl?, galleryImageUrls String[] @default([]), priceCents, costCents (deprecated as source), preparationTimeMinutes?, isActive, isAvailable, sortOrder`.
- **No** `tags/badges`, **no** `isFeatured`, **no** `servings`, **no** price tiers, **no** availability window; `MenuVersion {isActive, startsAt, endsAt}` + `MenuVersionProduct {priceCents?, isAvailable, sortOrder}` exist (`:3923-3964`) but the public menu does **not** read them (`grep menuVersion public-menu.service.ts` = 0).
- `ProductComponent {parentProductId, childProductId, quantity Decimal}` (`:3834-3847`) models COMBO composition, but neither `DirectOrderService` nor `OrdersService` reads `components`/`COMBO` (grep = 0) — combos are inert at order time.
- `ProductChannelPrice` is per integration connection only (`:7783-7808`).
- Admin DTO `create-product.dto.ts`: `categoryId, kitchenStationId, type, sku, description, imageUrl, videoUrl, galleryImageUrls, costCents, preparationTimeMinutes, sortOrder, isActive, isAvailable` (`:21-91`); admin form `apps/web/src/components/menu/ProductForm.tsx` (type, gallery, video, prep time `:57-91`). Media upload to R2 via `v1/media/product-uploads(+/confirm)` (`services/api/src/media/media.controller.ts:72-82`), `MediaAsset {kind STORE_LOGO|STORE_COVER|PRODUCT_PHOTO|PRODUCT_VIDEO, publicUrl, width, height, focal…}` (`schema.prisma:7895-7990`).

### Category (`:3727-3754`)
- `name, sortOrder, isFeatured (collection), isActive`. **No description/note**, no image. Admin DTOs accept `isFeatured` (`categories/dto/create-category.dto.ts:27`, service `categories.service.ts:142,194`) but **no admin UI sets it** (`grep isFeatured apps/web/src` = 0).

### Modifiers
- `ModifierGroup {name, description?, minSelected, maxSelected, isRequired, isActive, sortOrder}` (`:3849-3874`), `Modifier {name, description?, priceCents, isActive, sortOrder}` (`:3876-3902`), junction `ProductModifierGroup` with composite FKs (`:3904-3921`). Server rule `resolveModifiers`/`describeRule` (`services/api/src/orders/modifier-selection.ts`), client mirror `apps/menu/src/state/modifiers.ts`.

### Public menu projection (`services/api/src/public-menu.service.ts`)
- `PublicMenuItem { id, name, description, priceCents, priceFromCents, imageUrl, videoUrl, galleryImageUrls, available, prepMinutes, popularity (rank 1..N or null, POPULARITY_RANKED_LIMIT, :57-65,127), modifierGroups[] }`; `PublicMenuCategory { id, name, featured, items }`; ETag (`:626`). `priceFromCents` = price + cheapest option of required groups (`:35-40, 209-210`). Ordering `[isFeatured desc, sortOrder, name]` (`:300`) and `[sortOrder, name]` (`:354`).
- So the design's "Mais pedido" can be derived (`popularity === 1..3`), "Novo" from `createdAt` (not projected today), "Serve 2" has no source; `priceFrom` exists.

### Half-and-half "Monte sua travessa" (sizes P/G base price; halves from a fish list with surcharge; price = base + **max** surcharge; sides)
- **MISSING** as a concept. The closest primitive is modifier groups (`maxSelected: 2` on a "Peixes" group), but `resolveModifiers` prices options **additively** (`OrderItemModifier.priceCents` summed into `unitPriceCents`, `schema.prisma:4059, 4095-4100`), never "max of selected"; and size-dependent base price needs either two products or a required "Tamanho" group with additive deltas (the design's own product page already does "Inteira +26" as an additive option, which fits today's model).
- Minimal viable way, no new order tables: add `ModifierGroup.pricingMode enum {ADDITIVE, MAX_OF_SELECTED} @default(ADDITIVE)` and honor it in `resolveModifiers` (server) + `apps/menu/src/state/modifiers.ts` (client) + `OrderItemModifier` snapshot (store the applied price per option so receipts stay true). Size = required group with `pricingMode ADDITIVE` (P `+0`, G `+5000`). Fish surcharges become option `priceCents` under `MAX_OF_SELECTED`. Sides = a third group. A `Product.builderKind 'HALF_AND_HALF'?` flag lets the storefront open the dedicated builder screen instead of the generic configurator (`ProductConfigurator.tsx`). This keeps `itemsSnapshot`, KDS tickets and coupons unchanged.

### Tags / badges, section notes, upsell
- Add `Product.tags String[] @default([])` (free labels: "Serve 2", "Picante") and `Product.badge enum? {NEW, BESTSELLER, CHEF}`; or compute "Novo" from `createdAt < 30d` in `public-menu.service.ts`. Add `Category.description String? @db.VarChar(160)` for section notes ("Peixes frescos do dia…"). Project all three in `PublicMenuItem/Category` and the admin `ProductForm`/category form.
- "Peça também" upsell: **MISSING** (grep `upsell|related|suggest` = 0). Cheapest honest MVP: a per-branch list `BranchSettings.publicUpsellProductIds String[]` chosen in the admin tab, filtered by `available`, excluding items already in the bag, ordered by `popularity`; later a `ProductRelation` table.
- Product availability windows ("só no almoço"): MISSING; `MenuVersion.startsAt/endsAt` is date-range, not daily. Add `Product.availabilityWindows Json?` `[{weekday, from, to}]` evaluated in `public-menu.service.ts` with the branch timezone (same helper family as `branch-opening-hours.ts:181 localDateKey`).

---

## (i) COUPONS PUBLIC — **PARTIAL** (engine complete; no public discovery, no first-order rule, no welcome popup source)

### What exists
- `Coupon { code (UPPER), type PERCENT|FIXED|FREE_SHIPPING, active, percentOff?, amountOffCents?, minSubtotalCents, startsAt?, endsAt?, maxRedemptions (0=∞), maxRedemptionsPerPhone @default(1), redeemedCount (CAS), appliesToPickup, appliesToDelivery }` per **branch** (`schema.prisma:1372-1425`, `@@unique([tenantId, branchId, code])`). `CouponRedemption {couponId, ticketId, customerPhone normalized}` (`:1427-1445`).
- Rule engine pure: `services/api/src/coupons/coupon-rules.ts` (`decideCoupon`, `COUPON_REFUSAL {UNKNOWN, INACTIVE, NOT_STARTED, EXPIRED, WRONG_FULFILLMENT, BELOW_MINIMUM, GLOBAL_CAP, PER_PHONE_CAP, MALFORMED, NOTHING_TO_DISCOUNT}` `:80-92`, `normalizeCouponCode` `:112-120`). Client mirror `apps/menu/src/state/coupon.ts` (`discountFor`).
- Entry point: `couponCode?` on `POST s/:slug/quote` only (`dto/public-quote.dto.ts:121`); **by design there is no `POST /coupon/validate`** and no public list (`schema.prisma:1357-1370` explains: enumeration oracle). Discount frozen on ticket, debited on accept (`cupom-fecha-no-aceite`).
- Automatic free shipping without a code: `CouponsService.automaticFreeShipping` (`coupons.service.ts:~180-200`) picks eligible `FREE_SHIPPING` coupons automatically; with default `maxRedemptionsPerPhone=1` this behaves as "primeira compra com frete grátis" (comment `:188-190`).
- Admin: `v1/storefront/coupons` `GET, GET :id, POST, PATCH :id, PUT :id/active` (`coupons-admin.controller.ts:54-92`), DTO fields `:54-115`; UI `apps/web/src/components/settings/CouponsBlock.tsx` inside `StorefrontPanel.tsx:866`. Capability `PUBLIC_COUPON` (`release-capabilities.ts:53`), exposed as `capabilities.coupon` in the store payload.

### Missing for the design ("3 cupons disponíveis nesta filial", welcome popup BEMVINDO15, first-order-only, free-delivery type)
- FREE_SHIPPING type: **exists**. Per-branch scoping: **exists**. First-order-only: **approximated** by `maxRedemptionsPerPhone = 1` per coupon, not "first order ever at this store" (a customer who used BEMVINDO15 can still use another welcome coupon; and phone is only known at order time — `CouponContext.phoneRedemptions === null` at quote, `coupon-rules.ts:49-58`).
- Public discovery: **intentionally absent**. Showing "3 cupons disponíveis" needs an explicit opt-in per coupon.

### Minimal viable way
1. `Coupon.isPublic Boolean @default(false)` + `Coupon.headline String?`; new route `GET s/:storeSlug/coupons` returning only `isPublic && active && in window` coupons with `{code, headline, type, minSubtotalCents, appliesToPickup/Delivery, endsAt}` — the oracle concern disappears because these are meant to be shown. Add `Coupon.isWelcome Boolean` (max one per branch) for the popup, gated by the client's own "already seen" localStorage flag.
2. `Coupon.firstOrderOnly Boolean @default(false)`: at **accept** (phone known) refuse if `PublicOrderTicket` count for that normalized phone with status `ACCEPTED` > 0 in the tenant; at quote keep the honest "will confirm at checkout" wording the client already uses for `PER_PHONE_CAP`. With a customer account (a), check by `accountId` instead.
3. Points-for-coupon redemption (f) creates coupons with `maxRedemptions 1` bound to the account (`Coupon.accountId?`).

---

## (j) SCHEDULING & CAPACITY — **PARTIAL** (scheduling exists with fixed constants; no slots, no capacity, no admin config)

- Ticket field `scheduledFor DateTime?` (`schema.prisma:1235-1242`), index `[tenantId, branchId, scheduledFor]` (`:1350`); promotion to the inbox `prepMinutes` before the hour and relative `expiresAt` (`:1243-1250`, `public-order.service.ts:1224-1230`).
- Server rules are **hard-coded**: `SCHEDULE_MIN_LEAD_MIN = 30`, `SCHEDULE_MAX_LEAD_DAYS = 7` (`public-order.service.ts:119-120`), `resolveSchedule` (`:2485-2518`) also requires `scheduleAcceptsAt(horario, alvo)` against opening hours + exceptions (`branch-opening-hours.ts:366`). Re-checked at accept (`:1757-1764`). Client mirror `apps/menu/src/state/schedule.ts` (`SCHEDULE_LEAD_MINUTES = 30`, `SCHEDULE_HORIZON_DAYS = 7`, 15-min suggestion step, store timezone) with a `datetime-local` input in `CheckoutScreen.tsx`.
- Public tracking exposes `scheduledFor` (`public-order-tracking.ts:~214`). Admin "agendados" tab exists in the inbox (`schema.prisma:1349` comment).
- **Missing**: per-branch lead/horizon config (not in `update-storefront.dto.ts` fields `:38-402`), slot list (the client cannot render valid slots because windows are not published — see (g).5), capacity per slot (grep `capacity|slot` in `public-order.service.ts` = 0), pickup vs delivery lead difference, "abre às 18h — peça já e agende" CTA data (`nextOpenAt` exists in `/status`).
- Minimal viable way: `BranchSettings.publicScheduleEnabled Boolean @default(true)`, `publicScheduleMinLeadMinutes Int @default(30)`, `publicScheduleMaxDays Int @default(7)`, `publicScheduleSlotMinutes Int @default(15)`, `publicScheduleSlotCapacity Int @default(0)` (0 = unlimited). Publish `openingHours` + these in the store payload; compute slots client-side; enforce capacity at ticket creation with a count on `[tenantId, branchId, scheduledFor]` (indexed) inside the same transaction that writes the ticket. Admin fields in `update-storefront.dto.ts` and a "Agendamento" block in `StorefrontPanel.tsx`.

---

## (k) CANCEL & CONTACT — **EXISTS** (cancel while PENDING_REVIEW; contact = `tel:` not `wa.me`)

- Cancel route `POST s/:storeSlug/t/:trackingToken/cancel` (`public-store.controller.ts:1420-1460`): token possession = authorization, 5/10 min per IP + branch hourly cap, `@RequireIdempotency`, returns `{status}` only. Service `cancelarPeloCliente` (`public-order-inbox.service.ts:2041-2130`): allowed only while `status === PENDING_REVIEW` (CAS), otherwise "ja decidido" response; hourly cap → 503 "Ligue para a loja"; emits `public_order.cancelled` to the branch room; status `CANCELLED_BY_CUSTOMER` (`schema.prisma:1017-1030`, kept separate from `REJECTED` so rejection-rate alerts stay honest). Pre-paid Pix/card → `RefundIntent` path (`schema.prisma:4552`, tracking `paymentStatus 'REFUND_PENDING'|'REFUNDED'`). After accept the client is told to call the store (409 per decorator text `:1424-1426`). Client constants `CANCELADO_PELO_CLIENTE`, `MOTIVO_CANCELAMENTO_DO_CLIENTE` (`public-order-tracking.ts:93-103`).
- Contact: `Branch.publicStoreContactPhone` (`schema.prisma:918-933`), in payload as `contactPhone`; client `StoreContact.tsx` renders `tel:+55…` and `hasPublishedPhone` (≥ 8 digits). **No `wa.me` in `apps/menu/src`** — trivial to add `https://wa.me/55<digits>?text=Pedido%20%23<displayCode>` next to `tel:`; `displayCode` is already in the tracking view.
- Gap vs design: "Precisa cancelar o pedido?" after acceptance still resolves to a phone call; a "pedir cancelamento" request-to-store after accept would need a new ticket status/inbox alert (not present) — optional.

---

## (l) DEVICE / APP (PWA, deep links, meta) — **PARTIAL for menu app** (installability MISSING), admin PWA EXISTS

- `apps/menu/index.html`: `viewport-fit=cover`, `robots index,follow`, `<!--STOREFRONT-META-->` injection point for og:title/og:image/favicon/theme-color per store (`serve.mjs:60-70, 605-660`), two `theme-color` metas. **No `manifest`, no `apple-mobile-web-app-*`, no `apple-touch-icon`, no service worker** (grep across `apps/menu/serve.mjs`, `html-head-hints.mjs`, `src/main.tsx` = only theme-color; `serve.mjs:840` merely maps the `.webmanifest` MIME type; `apps/menu/public` has only `3ds.html/3ds.js`). `vite.config.ts` declares "Sem PWA" and lists three reasons the storefront is a separate app (SW hijack, i18n weight, same-origin CSRF blast radius).
- Deep links that exist: `/pedir/<slug>`, `/pedir/<slug>/p/<productId>` (`serve.mjs:172-174`), tracking `TRACKING_PATH` (`:888-921`, `X-Robots-Tag noindex`), courier `/pedir/e/<token>` (`:191`). `?from=` traffic origin telemetry (`public-store.controller.ts:~262-300`). Browserslist `ios >= 16.4` (`apps/menu/package.json`) — iOS Web Push requires 16.4+, consistent.
- Admin `apps/web`: vite-plugin-pwa with a code-only precache policy, `push-sw.js`, offline shell (`apps/web/pwa-policy.mjs`).
- Minimal viable way for "iOS, Android e PWA": add a per-store dynamic `GET /pedir/<slug>/manifest.webmanifest` in `serve.mjs` (name = `store.name`, `start_url = /pedir/<slug>`, `scope = /pedir/<slug>/`, icons from `publicStoreLogoUrl`/`MediaAsset STORE_LOGO`, `theme_color = accentColor`), inject `<link rel=manifest>` + `apple-touch-icon` + `apple-mobile-web-app-capable` through the existing `<!--STOREFRONT-META-->` injector (rules in `html-head-hints.mjs` are unit-tested by `head-hints.test.mjs`), and a minimal SW scoped to `/pedir/<slug>/` that caches only `/assets/*.{js,css}` (mirror `webWorkboxPolicy` `runtimeCaching` CacheFirst rule, never API or tracking). Keep `navigateFallback: null` to avoid the very hijack the config warns about. Native later: a Capacitor shell can point at the same URLs; deep links already exist.

---

## Cross-cutting: where the admin "Loja online" tab lives and what it can configure today

- Tab: `apps/web/src/components/settings/SettingsCenter.tsx:389-423` (`t("settings.tabs.storefront", "Loja online")`, gated by `canManageStorefront`) → `StorefrontPanel.tsx` with sections: link/slug (visão), `StorefrontDefenseBlock` (`:695`), `StorefrontHoursBlock` + `StorefrontPauseBlock` (`:854-857`), `CouponsBlock` (`:866`), `StorefrontIdentityBlock` (`:872`). Storefront origin `VITE_STOREFRONT_ORIGIN` (`:39-40`).
- API: `v1/storefront/config` `GET, PUT slug, PUT, GET/PUT opening-hours, PUT opening-exceptions, DELETE opening-exceptions/:date, PUT pause` (`storefront-admin.controller.ts:35-114`); DTO `update-storefront.dto.ts` fields: `enabled, autoAccept, acceptsDelivery, acceptsPickup, minOrderCents, prepMinutesMin/Max, theme, onlinePixMode, prepayAboveCents, acceptsVoucher, acceptsOnlineCard, acceptsCashOnDelivery, acceptsCardOnDelivery, acceptsPixOnDelivery, paymentFirst, cardMaxInstallments, cardMinInstallmentCents, notice, logoUrl, coverUrl, description, contactPhone, hourlyCap, hourlyValueCapCents, maxOrderCents, maxItems, maxChangeCents, changeHourlyCapCents, quoteHourlyCap, autoAcceptHourlyCap, defensiveMode` (`:38-402`). Delivery zones/service area are configured in the Delivery module (`POST delivery/config`, `delivery.controller.ts:443`; `Branch.deliveryConfig`).
- Everything the design adds (customer login toggle, WhatsApp/push toggles, table mode, courier visibility, ratings, loyalty program & rewards, tags/badges, section notes, upsell list, coupon publicity/welcome/first-order, schedule config, PWA icon) has **no column and no DTO field today** and would be new blocks in this panel + new `BranchSettings`/`Tenant` columns + `UpdateStorefrontDto` fields.

---

## Summary matrix

| Item | Status | Anchor |
|---|---|---|
| (a) Customer accounts / OTP / customer session | MISSING (CRM `Customer` per branch only; LGPD tooling exists) | `schema.prisma:2398`, `customers.controller.ts`, `data-subject.service.ts`, `apps/menu/src/state/customer.ts` |
| (b) Mail Resend | EXISTS, staff templates only | `mail/`, `mail-templates.ts:37-43` |
| (b) WhatsApp/SMS | MISSING, externally blocked `BLK-META-001` | `docs/program/blockers.md:509` |
| (b) Web push | EXISTS staff (`userId`), MISSING customer + no SW in menu | `schema.prisma:1876`, `alert-push.transport.ts`, `push-subscription.controller.ts` |
| (b) Public realtime | MISSING (polling) | `realtime.gateway.ts:152-164`, `serial-poll.ts` |
| (c) Tables / sessions | EXISTS staff; QR self-order MISSING; DirectOrder excludes DINE_IN | `schema.prisma:2294,2342`, `direct-order.service.ts:24` |
| (d) Courier tracking for customer | PARTIAL: data internal, zero exposed | `public-order-tracking.ts:144-263`, `schema.prisma:2635-2642, 2803-2830` |
| (e) Reviews | MISSING (only iFood `ChannelReview`) | `schema.prisma:7236` |
| (f) Loyalty | MISSING | — |
| (g) Multi-branch | PARTIAL: data yes, public listing/hours/distance no | `schema.prisma:801-937, 989`, `public-store-resolver.service.ts`, `route-optimizer.ts:51` |
| (h) Catalog: media/sort/featured/popularity/modifiers | EXISTS | `public-menu.service.ts`, `schema.prisma:3727-3921` |
| (h) Tags, section note, half-and-half, upsell, windows | MISSING | — |
| (i) Coupons engine, FREE_SHIPPING, per-branch | EXISTS; public list/welcome/first-order MISSING | `schema.prisma:1372`, `coupon-rules.ts`, `coupons-admin.controller.ts` |
| (j) Scheduling | PARTIAL: fixed 30 min / 7 days, no slots/capacity/config | `public-order.service.ts:119-120, 2485-2518`, `state/schedule.ts` |
| (k) Cancel & contact | EXISTS (`tel:`; add `wa.me`) | `public-store.controller.ts:1438`, `StoreContact.tsx` |
| (l) PWA menu app | MISSING (deep links exist) | `apps/menu/index.html`, `serve.mjs:172-236`, `vite.config.ts` |

## Things I could not verify (stated explicitly)
- Whether production has `VAPID_*` set (memory says it was measured absent on 15/08/2026; not re-measured here).
- Runtime behaviour of `PosCoreGate`/`store-account-gate.ts` for a customer-login route (only read the header; it gates `POST /orders` and `POST /quote`).
- The exact set of `EXPECTED_PUBLIC_ROUTES` beyond lines 118-123 (only the storefront lines were read).
- Any Mapbox static-image usage anywhere (grep found only routing/geocoding/GL usage).
