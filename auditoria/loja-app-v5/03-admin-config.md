# 03 — Admin configuration surface for the public storefront (reconnaissance, read-only)

Date: 2026-09-29. Branch inspected: `feat/loja-app-v5` (working tree of `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os`). Nothing was modified. All paths below are relative to that monorepo root unless absolute. Every line number was read in this session; where I could not verify something I say so.

Design skimmed only for data shapes: `scratchpad/design/Loja App.dc.html` — screens `data-screen=` home, product, builder, cart, checkout, card, pix, tracking, rate, orders, coupons, account, login; data models `banners` (line 1222-1225: `{eyebrow,title,sub,e(emoji),bg(gradient),onClick}`), `stories` (1228: `[productId,label,emoji,gradientKey]` + "seen" ring), `BR` branches (1060: `{id,label,addr,open,eta,rating,dist,hours}`), `COUPONS` (1065: `{code,title,rule,until,big,small}`), `rewards` (1336: `[emoji,name,points]`), accent `ACC='#c63817'` (1074). None of banners/stories/rewards/branch-switcher/points exist in the backend today (see §8).

---

## 0. Map of the subsystem (files read)

Backend (NestJS + Prisma, `services/api`):
- `src/public-store/storefront-admin.controller.ts` (118 lines) — `@Controller('v1/storefront/config')`, guards `JwtAuthGuard, PermissionGuard` (l.33), `@RequireTransactionalMutations('storefront-admin')` (l.34: every non-GET needs `Idempotency-Key`; `apiFetch` seeds it automatically, `apps/web/src/lib/api.ts:233-247`).
- `src/public-store/storefront-admin.service.ts` (1060 lines) — `StorefrontConfig` type l.22-101; `get` l.121-272; `claimSlug` l.279-364; `update` l.366-791; `openingHours` l.802-868; `replaceOpeningHours` l.882-923; `upsertOpeningException` l.933-975; `removeOpeningException` l.977-999; `pausePublicStore` l.1010-1040; `requireBranch` l.1042-1045 (400 "Selecione uma filial" when JWT has no branchId).
- `src/public-store/dto/update-storefront.dto.ts` (403 lines), `src/public-store/dto/opening-hours.dto.ts` (112 lines).
- `src/coupons/coupons-admin.controller.ts` (100 lines) — `@Controller('v1/storefront/coupons')`, `@RequireTransactionalMutations('storefront-coupon')`; `coupons-admin.service.ts`; DTOs in `src/coupons/dto/{coupon-query,create-coupon,update-coupon,set-coupon-active}.dto.ts`.
- `src/public-store/public-order-inbox.controller.ts` — `@Controller('v1/storefront/orders')` (l.40): `GET` (l.55, `order.view`, `?status=&queue=`), `POST :id/accept` (l.104, `order.create`), `POST :id/reject` (l.111, `order.create`, body `{reason}`). Shape only; logic not read.
- `src/public-store/public-store.controller.ts` — the anonymous payload the storefront consumes (fields read at l.320-335 and assembled l.424-451).
- `src/media/*` (module, controller, service, media-storage.ts, media-content.ts, media-storage.factory.ts, r2-storage.adapter.ts, disabled-storage.adapter.ts, dto/media-upload.dto.ts) and `services/media-public/*` (Cloudflare Worker: `src/entrypoint.mjs`, `wrangler.jsonc`, `cors.production.json`, `README.md`).
- `prisma/schema.prisma` — `Branch` l.912-934, `BranchStorefrontSlug` l.989, `BranchSettings` l.1531-1764, `BranchOpeningHours` l.1809, `BranchOpeningException` l.1840, `Coupon` l.1372, `CouponRedemption` l.1427, enums `PublicStoreTheme` l.1122, `PublicOrderOnlinePixMode` l.1132, `CouponType` l.1351, `MediaAssetKind` l.7895, model `MediaAsset` l.7912.
- `src/config/release-capabilities.ts` (PUBLIC_* flags l.11-53), `src/config/env.schema.ts` (MEDIA_* l.1073-1088, cross-check l.1884-1915), `.env.example` (l.228-272 PUBLIC_*, l.350-371 MEDIA_*).

Frontend admin (`apps/web/src`):
- `components/settings/StorefrontPanel.tsx` (1099), `StorefrontIdentityBlock.tsx` (563), `StorefrontHoursBlock.tsx` (850), `StorefrontDefenseBlock.tsx` (608), `CouponsBlock.tsx` (622), `PaymentAccountPanel.tsx` (703, only storefront cross-refs read), `PersonalizationPanel.tsx` (281), `SettingsCenter.tsx` (1022), `settings.config.ts` (263), `storefront-panel.css` (1367), `../../settings.css` (625, layout shell).
- `lib/api.ts` — storefront namespace l.13489-13684; types l.13791-14116; `MercadoPagoAccountStatus.storefront` l.14162-14170; `apiFetch` l.223; `api.request = apiFetch` l.8417.
- `lib/image-probe.ts` (128), `lib/image-weight.ts` (184), `lib/product-media-upload.ts` (249), `components/menu/ProductMediaUpload.tsx`.
- `lib/section-access.js` (permission manifest), `pages/OperationalDashboard.tsx:2100-2135`, `auth/use-auth.ts`, `auth/auth-context.tsx:30-32,76-77`.
- `ui/components/*` (UI kit), `ui/components.css` (1207), `design-system/v2/{tokens.css,foundations.css,design-100.css,theme.ts,accent-runtime.ts,index.ts}`.
- `i18n/index.ts`, `i18n/locale-registry.js`, `i18n/locales/parts/{pt-BR,en-US}.settings.ts`, `lib/settings-i18n-contract.test.mjs`, `lib/locale-catalog.mjs`, `lib/storefront-hours-contract.test.mjs`, `lib/settings-center-contract.test.mjs`, `lib/authorization-ui-contract.test.mjs`, `scripts/check-i18n-adoption.mjs`, `scripts/check-web-bundle-budget.mjs`, `scripts/check-token-adoption.mjs`, `scripts/check-web-design-contract.mjs`, `scripts/check-web-security-baseline.mjs`.
- Storefront app: `apps/menu/serve.mjs` (security headers l.851-871), `apps/menu/vite.config.ts` (CSP l.445-479), `apps/menu/src/components/StoreIdentity.tsx`, `apps/menu/src/App.tsx:1000-1027`, `apps/menu/src/public-response-schemas.ts:306-334`, `apps/menu/.env.example`.

---

## 1. Complete inventory of configurable fields today

### 1.0 How the panel is organised

`StorefrontPanel.tsx` renders ONE flat DOM and shows/hides blocks by `data-sfp-section` (CSS at `storefront-panel.css:931-935`, selector uses `~=` word match, so a block can belong to several tabs). The five tabs (`SECTIONS`, `StorefrontPanel.tsx:60-66`, labels `settings.storefront.nav.*`):

| id | label pt-BR | blocks (file:line) |
|---|---|---|
| `visao` | Visão geral | slug + claim (276-312), link row copy/open (314-342), funnel (391-420), publish/pickup/delivery/autoAccept toggles (704-773), retired slugs (908-922) |
| `aparencia` | Aparência | `StorefrontIdentityBlock` (871-878) |
| `atendimento` | Atendimento | minOrder + prep min/max grid (775-840), `StorefrontHoursBlock` (853-855), `StorefrontPauseBlock` (856-858), `CouponsBlock` (866, it sets `data-sfp-section="atendimento"` itself at `CouponsBlock.tsx:199`), notice (880-906) |
| `pagamento` | Pagamento | online payment section (422-623), on-delivery section (647-692) |
| `capacidade` | Capacidade e segurança | `StorefrontDefenseBlock` (694-702) |

Save model: every field saves on `blur`/`change` with its own `PUT /v1/storefront/config` (`update` mutation l.140-171); toast on success (`toast.success(t("settings.storefront.saved"))` l.153); on error the cache is invalidated (l.169). Exceptions: slug has an explicit "Salvar endereço" button (l.300-311); opening-hours grid has an explicit save (`StorefrontHoursBlock.tsx:422-433`, whole week replaced atomically); pause uses preset buttons (`PAUSE_PRESETS = [15,30,60,120]` l.61).

Data source: `useQuery(["storefront-config"], api.storefront.config)` (l.101-105) + `useQuery(["branches","current"], api.branchesCurrent)` for the store name used by the identity preview (l.113-118). Hours/pause use `["storefront-opening-hours"]` (`StorefrontHoursBlock.tsx:46,84-90`), coupons use `["storefront-coupons", status]` (`CouponsBlock.tsx:101`).

Server contract semantics (`update-storefront.dto.ts`): booleans use `@ValidateIf(v => v !== undefined) @IsBoolean()` — `null` is rejected (400), absent = "don't touch" (comment l.18-35). Nullable strings (`notice`, `logoUrl`, `coverUrl`, `description`, `contactPhone`) accept `null` = clear (l.284-317). Unknown keys are rejected (whitelist validation — comment `StorefrontPanel.tsx:141-143`). `PUT` returns the full `StorefrontConfig` (`service.update` l.790).

### 1.1 Tab "Visão geral" (`visao`)

| Field (API) | Storage | Type / validation | Default (schema → service fallback for branch without settings row) | UI | Where the storefront reads it |
|---|---|---|---|---|---|
| `slug` (claim via `PUT /v1/storefront/config/slug` body `{slug}`) | `BranchStorefrontSlug` (schema l.989; `slug @unique` GLOBAL namespace; `status ACTIVE/RETIRED`) | `normalizeSlug` (resolver) → 400 "Use de 3 a 50 caracteres: letras minusculas, numeros e hifen" (service l.283-287); 409 if reserved (`StorefrontReservedSlug`, l.289-295) or owned by another branch (l.310-315); throttle 10/10min (controller l.50). Client pre-validates `SLUG_SHAPE=/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/` (`StorefrontPanel.tsx:47`) and normalises NFD (l.70-82) | none; previous slug is RETIRED forever and 308-redirects (schema comment l.996-1005) | `StorefrontPanel.tsx:276-312`; link shown as `${STOREFRONT_ORIGIN}/pedir/${slug}` (l.38-44) | Public resolver `public-store-resolver.service.ts` (not read); route `/pedir/:slug` |
| `retiredSlugs` (read-only) | same table, `status=RETIRED` | — | — | l.908-922 | — |
| `enabled` | `Branch.publicOrderingEnabled` (schema l.912) | boolean; `true` requires an ACTIVE slug else 400 "Defina o endereco do link antes de publicar" (service l.416-431) | `false` | Toggle l.705-715 (disabled when `!data.slug`) | Resolver returns 404 when false (schema comment l.909-911) |
| `acceptsPickup` | `BranchSettings.publicOrderAcceptsPickup` (l.1539) | boolean; resulting state must keep pickup OR delivery (400, service l.469-476) | `true` → `true` | Toggle l.721-731 | `public-store.controller.ts:330` |
| `acceptsDelivery` | `BranchSettings.publicOrderAcceptsDelivery` (l.1540) | boolean; `true` requires `Branch.latitude/longitude` (400 "Marque no mapa onde a filial fica…", l.549-563); cannot be on together with `autoAccept` (400, l.459-467) | `false` → `false` | Toggle l.733-743 | `public-store.controller.ts:331`; also gated by release `PUBLIC_DELIVERY` (`release-capabilities.ts:13`) |
| `autoAccept` | `BranchSettings.publicOrderAutoAccept` (l.1538) | boolean; conflict with delivery as above | `false` → `false` | Toggle l.762-772 | order service (not read); `autoAcceptHourlyCap` caps it |
| `funnel` (read-only) | `StorefrontHourlyVisit` (schema l.973) + tickets | `{windowHours, visits, orders, conversionPercent|null}`; OPTIONAL in response (`api.ts:13922-13934`, `@Optional()` provider) | — | l.391-420 | — |

### 1.2 Tab "Aparência" (`aparencia`) — `StorefrontIdentityBlock.tsx`

| Field | Storage | Validation | Default | UI | Storefront read |
|---|---|---|---|---|---|
| `theme` | `BranchSettings.publicStoreTheme` enum `LIGHT/DARK/AUTO` (schema l.1122-1130, l.1576) | `@IsIn(['light','dark','auto'])` lowercase at API boundary (dto l.99-101); service upper-cases (l.626-631) | `LIGHT` → `'light'` (service l.208) | radios `ThemeField` l.527-563 | `public-store.controller.ts:445` → `apps/menu/src/App.tsx:1026 applyTheme(resolveTheme(store?.theme))` |
| `logoUrl` | `Branch.publicStoreLogoUrl` (l.913) | `@IsString @MaxLength(500)`, nullable (dto l.291-295). No URL/scheme validation server-side. Client warns on `http://` (`isInsecureUrl` l.71-73) and measures weight (`ImageWeightNote` l.452-510 via `useImageProbe` + `adviseImage('logo')`) | `null` | `UrlField` l.158-167 — TEXT INPUT ONLY (no upload) | `store.logoUrl` (`public-response-schemas.ts:306`), `StoreIdentity.tsx:108-128` (eager; falls back to `initialsOf(name)`) |
| `coverUrl` | `Branch.publicStoreCoverUrl` (l.925) | same as logo (dto l.301-305); client advice profile `cover` (1200×630 hint) | `null` | `UrlField` l.169-178 — TEXT INPUT ONLY | `public-store.controller.ts:424`; `StoreIdentity.tsx:61,86-87` (`loading="eager" fetchPriority="high"`), l.241 requires `https://` |
| `description` | `Branch.publicStoreDescription VarChar(280)` (l.926) | `@MaxLength(280)` nullable (dto l.307-311); client `DESCRIPTION_MAX=280` (l.54) | `null` | textarea l.189-220 (saves on blur) | `public-store.controller.ts:425` |
| `contactPhone` | `Branch.publicStoreContactPhone VarChar(24)` (l.934) | `@MaxLength(24)` nullable (dto l.313-317); client `sanitizePhone` keeps `\d()+-\s` (l.81-83); warns `<8 digits` (l.126-127) because storefront hides such numbers (`apps/menu/src/components/StoreContact.tsx`, not read) | `null` | input l.232-266 | `public-store.controller.ts:427` |
| (read-only preview) | — | — | — | `IdentityPreview` l.279-373: cover frame + mark/initials + name + description; a hand-made mock, NOT the real storefront | — |
| `accentColor` (NOT in this panel — lives in tab "Personalização") | `BranchSettings.accentColor String?` hex `#rrggbb` (l.1531) | `PersonalizationPanel.tsx:14 HEX_RE`; saved via `api.updateBranchSettings(token,{accentColor})` (l.62-63) | `null` = coral `#c63817` (`accent-runtime.ts:207`) | `PersonalizationPanel.tsx` presets `ACCENT_PRESETS` (accent-runtime l.210-221: coral, tangerine #e0662f, amber #c68410, emerald #1f7a55, teal #0f766e, ocean #2563a8, indigo #4f52b8, violet #7c4bc0, magenta #b83280, slate #4a5568) + `<input type=color>` + hex text; live preview via `applyAccentColor` | `public-store.controller.ts:324,431` → `apps/menu/src/App.tsx:1000-1014 accentStyleSheet(store?.accentColor)`; storefront CSP allows `style-src 'unsafe-inline'` for exactly this (`vite.config.ts:452-453`) |

Hosting note the UI shows today: `settings.storefront.identity.hosting` = "O sistema ainda não hospeda imagem: cole o endereço…" (`pt-BR.settings.ts` ~l.730). This is FALSE for the API (media upload exists, §3) but TRUE for this screen — no uploader is wired for logo/cover.

### 1.3 Tab "Atendimento" (`atendimento`)

| Field | Storage | Validation | Default | UI | Storefront read |
|---|---|---|---|---|---|
| `minOrderCents` | `BranchSettings.publicOrderMinTotalCents` (l.1541) | `@IsInt @Min(0) @Max(MAX_PUBLIC_ORDER_CENTS)` (dto l.63-67; MAX = R$100.000 = 10_000_000, `@restaurant-os/money-core`) | `0` | `MoneyField` l.776-783 | `public-store.controller.ts:451` |
| `prepMinutesMin` / `prepMinutesMax` | `publicStorePrepMinutesMin/Max` (l.1561-1562) | `@IsInt @Min(1) @Max(240)` each (dto l.69-79); service rejects min>max only when both in same body (l.565-573) → panel always sends the pair (l.811-816, 833-838) | `20` / `40` | `NumberField` step 5 l.796-839 | `public-store.controller.ts:446-449` (`prepMinutes.{min,max}`) |
| `notice` | `publicStoreNotice String?` (l.1563) | `@IsString @MaxLength(200)` nullable (dto l.285-289) | `null` | input l.885-903 (types into query cache optimistically; saves on blur) | `public-store.controller.ts:450` |
| Opening hours `windows[]` | `BranchOpeningHours` (schema l.1809-1836; `@@unique([tenantId,branchId,weekday,opensAt])`; DB CHECK `BranchOpeningHours_opensAt_format`) | `PUT /v1/storefront/config/opening-hours` body `{windows:[{weekday 0-6, opensAt "HH:MM", closesAt "HH:MM"}]}`, `@ArrayMaxSize(21)` (dto l.55-61), HHMM regex l.26; duplicates same weekday+opensAt → 400 (service l.885-894); `closesAt < opensAt` is LEGAL (crosses midnight, l.878-880); whole week replaced in one transaction (l.896-910); empty array clears grid → store falls back to POS shift (`branch-opening-hours.ts`, not read) | none (empty = shift fallback; UI warns `hours.emptyWarning`) | `StorefrontHoursBlock` l.155-442, `WEEK_ORDER=[1..6,0]` l.64, `MAX_WINDOWS=21` l.52 | `GET /public/v1/s/:slug/status` (controller comment l.66-69) |
| Opening exceptions | `BranchOpeningException` (l.1840-1861; `date @db.Date`, `@@unique([tenantId,branchId,date])`) | `PUT …/opening-exceptions` body `{date "AAAA-MM-DD", closed bool, opensAt?, closesAt?, note? ≤120}` (dto l.63-88); open-with-hours requires both times (service l.939-943); upsert by date; `DELETE …/opening-exceptions/:date`; GET only returns `date >= today` (l.825-829) | — | `ExceptionsSection` l.451-669 (`EXCEPTION_NOTE_MAX=120` l.58) | same status route |
| Pause | `BranchSettings.publicStorePausedUntil DateTime?` + `publicStorePauseReason` (l.1762-1764) | `PUT …/pause` body `{minutes 0..480, reason? ≤140}` (dto l.102-112); `minutes:0` = resume; reason NEVER sent to the anonymous route (service l.861-864) | `null` | `StorefrontPauseBlock` l.735-850; also exposed in Orders inbox (`StorefrontInbox.tsx:342-366`, action `storefront-pause`) | status route (`pause.until` only) |
| Coupons | `Coupon` (schema l.1372-1418; `@@unique([tenantId,branchId,code])`), `CouponRedemption` (l.1427) | see §1.6 | — | `CouponsBlock` | `POST /public/v1/s/:slug/quote` with `couponCode` only when release `PUBLIC_COUPON` (`public-store.controller.ts:773,851-852`) |

### 1.4 Tab "Pagamento" (`pagamento`)

Rule enforced on the RESULTING state (service l.479-547): at least one of cash/card/pix on delivery, voucher, online card, or `onlinePixMode !== 'DISABLED'` must remain, else 400.

| Field | Storage | Validation | Default schema → service fallback | UI | Storefront read / release gate |
|---|---|---|---|---|---|
| `onlinePixMode` | `publicOrderOnlinePixMode` enum `DISABLED/OFFERED/REQUIRED` (l.1132-1140, l.1642) | `@IsIn` (dto l.134-136) | **schema `OFFERED` (l.1642) but service fallback `'DISABLED'` (l.210)** — drift, see §9 | radios l.430-455 | `public-store.controller.ts:397,553-568`; release `PUBLIC_PIX_ONLINE` (`release-capabilities.ts:14`, `.env.example:245`) AND MP account with Pix capability (`online-pix-policy.ts`) |
| `prepayAboveCents` | `publicOrderPrepayAboveCents` (l.1645) | `@IsInt @Min(0) @Max(MAX_PUBLIC_ORDER_CENTS)` (dto l.142-146); only meaningful with `REQUIRED`; `0` = required for every order (UI note l.591-595) | `0` | `MoneyField` shown only when REQUIRED l.566-597 | order service |
| `acceptsVoucher` | `publicOrderAcceptsVoucher` (l.1716) | boolean (dto l.167-169) | `false` → `false` | Toggle l.478-488 | `public-store.controller.ts:631-654` requires release `PUBLIC_VOUCHER_ON_DELIVERY` too (`.env.example:263`) — UI does NOT yet tell the owner this (comment l.464-473) |
| `acceptsOnlineCard` | `publicOrderAcceptsOnlineCard` (l.1737) | boolean (dto l.192-194) | **schema `true` (l.1737) but service fallback `false` (l.219)** — drift | Toggle l.504-516 | `public-store.controller.ts:366,583-597`; release `PUBLIC_CARD_ONLINE` (`.env.example:250`) + MP account `cardReady` (`online-card-policy.ts`) |
| `cardMaxInstallments` | `publicOrderCardMaxInstallments` (l.1745; DB CHECK 1..12) | `@IsInt @Min(1) @Max(12)` (dto l.265-269) | `1` | `NumberField` l.521-538, only when card on | payment intent |
| `cardMinInstallmentCents` | `publicOrderCardMinInstallmentCents` (l.1752) | `@IsInt @Min(0) @Max(MAX_PUBLIC_ORDER_CENTS)` (dto l.278-282); UI caps at `data.maxOrderCents` (l.546) | `500` | `MoneyField` l.539-551 | payment intent |
| `paymentFirst` | `publicOrderPaymentFirst` (l.1678) | boolean (dto l.252-254) — still writable but NO LONGER decides retention (service comment l.680-693: retention is an invariant since 01/09/2026) | **schema `true` (l.1678), service fallback `false` (l.234)** | read-only note l.607-617 (no toggle) | — |
| `acceptsCashOnDelivery` / `acceptsCardOnDelivery` / `acceptsPixOnDelivery` | l.1695-1697 | boolean each (dto l.220-230) | `true`/`true`/`true` | Toggles l.653-691 | `public-store.controller.ts:631+ onDeliveryPayment` |

Cross-panel: `PaymentAccountPanel.tsx:348,400-416` reads `status.storefront.{pixMode,cardOffered}` (`MercadoPagoAccountStatus.storefront`, `api.ts:14162-14170`) to show "conta vinculada mas a loja não oferece Pix/cartão" (`settings.paymentAccount.storefront.pixOff/cardOff`, `pt-BR.settings.ts:229-234`). Tab "Recebimento" is gated by `settings.view` (`SettingsCenter.tsx:225`), not `branch.manage`.

### 1.5 Tab "Capacidade e segurança" (`capacidade`) — `StorefrontDefenseBlock.tsx`

`defensiveMode: true` is a GESTURE (not stored): server writes `publicOrderHourlyCap=10, publicOrderAutoAccept=false, publicOrderMaxChangeCents=0, publicOrderChangeHourlyCapCents=0` (service l.756-763); client mirrors as `CONJUNTO_DEFENSIVO` (l.70-75) to derive "applied" state; previous values snapshot kept in `localStorage["ros.storefront.defense.<branchId>"]` (l.181-217).

Eight caps (`StorefrontCaps`, `api.ts:13791-13800`), UI spec table `CAPS` l.104-169, grouped `volume/money/order/quote` (l.171):

| Field | Column (schema) | DTO range | Default schema → fallback | Zero semantics (UI `zero`) |
|---|---|---|---|---|
| `hourlyCap` | `publicOrderHourlyCap` (l.1560) | 0..10_000 (dto l.342-346) | 120 | off |
| `autoAcceptHourlyCap` | `publicOrderAutoAcceptHourlyCap` (l.1616) | 0..10_000 (l.385-389) | 20 | off (falls to human review) |
| `hourlyValueCapCents` | `publicOrderHourlyValueCapCents` (l.1605) | 0..`MAX_MONEY_INPUT_CENTS` (l.348-352; UI max 100_000_000) | 0 | off |
| `changeHourlyCapCents` | `publicOrderChangeHourlyCapCents` (l.1584) | 0..MAX_PUBLIC_ORDER_CENTS (l.373-377) | 30_000 | off |
| `maxOrderCents` | `publicOrderMaxTotalCents` (l.1556) | **1**..MAX_PUBLIC_ORDER_CENTS (l.355-359) | 10_000_000 → `MAX_PUBLIC_ORDER_CENTS` (service l.262-263) | "stops" (0 closes store); NOTE UI `CapSpec.min: 0` (l.141) lets 0 through to a server 400 |
| `maxItems` | `publicOrderMaxItems` (l.1557) | 1..500 (l.361-365) | 30 | none |
| `maxChangeCents` | `publicOrderMaxChangeCents` (l.1581) | 0..1_000_000 (l.367-371) | 10_000 | "noChange" (real policy) |
| `quoteHourlyCap` | `publicQuoteHourlyCap` (l.1592) | 0..100_000 (l.379-383) | 240 | off; live meter from `quoteQuota {limit,used,remaining,resetInSeconds}` (service l.174-177, l.83-88) |

### 1.6 Coupons (`/v1/storefront/coupons`, `branch.manage`)

Routes (`coupons-admin.controller.ts`): `GET` l.58-62 (`CouponQueryDto`: `status ALL|ACTIVE|PAUSED|SCHEDULED|EXPIRED` default ALL, `search ≤32`, `page ≥1`, `limit 1..100` default 50 — dto l.21-44), `GET :id` l.65-69 (adds `usage.ledger`, `usage.lastRedeemedAt`), `POST` l.71-75, `PATCH :id` l.77-85, `PUT :id/active` l.91-99 (`{active: boolean}` required). No DELETE by design (service comment l.124-127). List response carries `capabilities.coupon` = effective release `PUBLIC_COUPON` (service l.206; `.env.example:272 PUBLIC_COUPON=false`).

`CreateCouponDto` (l.75-160): `code ≤64` (normalised upper/no accents/no spaces by `normalizeCouponCode`), `type PERCENT|FIXED|FREE_SHIPPING`, `percentOff 1..100` (PERCENT only), `amountOffCents 1..MAX` (FIXED only), `minSubtotalCents 0..MAX` (0 = no floor), `startsAt/endsAt ISO8601|null`, `maxRedemptions 0..1_000_000` (0 = unlimited), `maxRedemptionsPerPhone 0..1_000` (column default **1** = first-purchase semantics), `appliesToPickup/appliesToDelivery` booleans (defaults true/true). Coherence rules in `coupon-admin-rules.ts` (`refuseCouponDraft`, not read). Update: `code` immutable after first redemption (409, service l.346-363); changing `type` clears the other type's value (l.304-327).

Admin UI `CouponsBlock.tsx`: filter buttons l.230-252, inline create form l.254-418 (NO `startsAt/endsAt` inputs — dates are not editable in the UI although the API supports them), row actions pause/resume, "encerrar agora" (sets `maxRedemptions = redeemed`, l.453-458), usage detail on demand (l.495-500). Helpers in `lib/coupon-admin-ui.js` (exports l.20-192: `COUPON_TYPES`, `COUPON_REFUSAL_CODES`, `couponRefusalKey`, `normalizeCouponCode`, `couponValueField`, `couponBodyForType`, `couponReachesSomeone`, `couponWallState`, `couponEditingAllowed`, `couponStatusTone`, `couponExhausted`, `couponLedgerMismatch`, `couponLimitsToFirstPurchase`).

Client types: `CouponSummary` `api.ts:13984-14008`, `CouponDetail` 14010, `CouponListPage` 14018, `CouponInput` 14035, `CouponQuery` 14049.

Design gap: the v5 coupon card shows `title`, `rule`, `until`, `big/small` display text — none exist on `Coupon` (only `code,type,percentOff,amountOffCents,minSubtotalCents,startsAt,endsAt,…`). A "welcome coupon popup" and "coupon applied on home" need at minimum a display title/description and a "featured/welcome" flag → schema change.

### 1.7 Read-only / server-computed in `GET /v1/storefront/config`
`slug`, `retiredSlugs`, `quoteQuota`, `funnel` (optional). `PUT` body must NOT include them (`StorefrontPanel.tsx:141-143`).

---

## 2. Backend routes summary (all `JwtAuthGuard + PermissionGuard`, none in `EXPECTED_PUBLIC_ROUTES`)

| Verb+path | Permission | Body / notes | file:line |
|---|---|---|---|
| `GET /v1/storefront/config` | `branch.manage` | → `StorefrontConfig` | controller l.39-43 |
| `PUT /v1/storefront/config/slug` | `branch.manage` | `{slug}`; throttle 10/600s | l.50-55 |
| `PUT /v1/storefront/config` | `branch.manage` | `UpdateStorefrontDto` partial; needs `Idempotency-Key` | l.57-61 |
| `GET /v1/storefront/config/opening-hours` | `branch.manage` | → `{timezone, windows[], exceptions[], pause|null}` | l.72-76 |
| `PUT /v1/storefront/config/opening-hours` | `branch.manage` | `{windows[]}` | l.79-86 |
| `PUT /v1/storefront/config/opening-exceptions` | `branch.manage` | `OpeningExceptionDto` | l.88-95 |
| `DELETE /v1/storefront/config/opening-exceptions/:date` | `branch.manage` | | l.97-104 |
| `PUT /v1/storefront/config/pause` | `branch.manage` | `{minutes, reason?}` | l.113-117 |
| `GET/POST/PATCH /v1/storefront/coupons…`, `PUT :id/active` | `branch.manage` | see §1.6 | coupons controller |
| `GET /v1/storefront/orders?status&queue` | `order.view` | inbox | inbox controller l.54-59 |
| `POST /v1/storefront/orders/:id/accept|reject` | `order.create` | | l.102-116 |
| `POST /v1/media/uploads`, `POST /v1/media/uploads/confirm` | `branch.manage` | kinds STORE_LOGO/STORE_COVER (and product kinds); throttle 30/600s | media controller l.42-67 |
| `POST /v1/media/product-uploads(/confirm)` | `product.manage` | PRODUCT_PHOTO/PRODUCT_VIDEO only (`assertProductKind`, service l.254-261); throttle 120/600s | l.70-88 |

Audit: every storefront mutation writes `AuditLogService.create` with actions `storefront.slug_changed|updated|opening_hours_replaced|opening_exception_set|opening_exception_removed|paused|resumed` (service l.352-361, 780-788, 912-920, 964-972, 988-996, 1029-1037); coupons `coupon.created|updated|…`.

---

## 3. Media / upload facts

### 3.1 Two-step signed upload (browser → R2 direct)
1. `POST /v1/media/uploads` body `CreateMediaUploadDto {kind, contentType, byteSize}` (`dto/media-upload.dto.ts:24-36`; `byteSize ≤ MEDIA_MAX_UPLOAD_BYTES` 50 MiB). Returns `PresignedUpload & {kind, maxBytes, expiresInSeconds}` = `{storageKey, uploadUrl (https, presigned PUT, TTL 300 s), publicUrl, expiresInSeconds:300, requiredHeaders:{'Content-Type', 'If-None-Match':'*'}}` (`media-storage.ts:100-112`, `r2-storage.adapter.ts:80-111`, `media.service.ts:70-106`).
2. Browser `PUT uploadUrl` with exactly those headers, no cookies (`product-media-upload.ts:133-185`, XHR, 180 s timeout).
3. `POST /v1/media/uploads/confirm` body `ConfirmMediaUploadDto {storageKey, kind, width?, height?, focalX? 0..1, focalY? 0..1}` (dto l.38-74). Server HEADs the object, re-validates type/size from storage, reads first 4096 bytes and checks magic bytes (`media-content.ts:8-72`), deletes orphan on refusal, then creates `MediaAsset` and returns `ASSET_SELECT = {id, kind, storageKey, publicUrl, contentType, byteSize, width, height, focalX, focalY, checksum, createdAt}` (`media.service.ts:108-240, 270-283`). Idempotent: confirming the same key returns the existing row.

Storage key format (`buildStorageKey`, `media-storage.ts:237-261`): `tenants/<tenantId>/branches/<branchId>/<kind_lowercase>/<32hex>.<ext>`; `publicUrl = MEDIA_PUBLIC_BASE_URL + '/' + storageKey` (`joinPublicUrl` l.348-356, https enforced).

### 3.2 Limits and allowlists
- Kinds (CLOSED enum, three copies to keep in sync): `MEDIA_ASSET_KINDS = ['STORE_LOGO','STORE_COVER','PRODUCT_PHOTO','PRODUCT_VIDEO']` (`media-storage.ts:13-18`), Prisma `enum MediaAssetKind` (schema l.7895-7900), key regex in `assertStorageKeyBelongsTo` (`media-storage.ts:297`), Worker `KINDS`/`KEY` (`services/media-public/src/entrypoint.mjs:2,4`).
- Size per kind (`MEDIA_KIND_LIMITS`, l.56-64): STORE_LOGO 2 MiB, STORE_COVER 6 MiB, PRODUCT_PHOTO 4 MiB, PRODUCT_VIDEO 50 MiB. Worker mirrors the same numbers (entrypoint l.2) and returns 404 for objects above them (l.65).
- Content types (`MEDIA_CONTENT_TYPES`, l.31-38): `image/jpeg, image/png, image/webp, image/avif, video/mp4, video/webm`. SVG deliberately excluded (l.22-29). Video only for `PRODUCT_VIDEO` (l.193-195).
- Error codes (`MEDIA_ERROR`, l.74-83): `MEDIA_STORAGE_NOT_CONFIGURED` (503), `MEDIA_PUBLIC_URL_INSECURE` (503), `MEDIA_OBJECT_NOT_FOUND` (409), others 422 (`toHttpError`, `media.service.ts:307-323`). Client mapping to i18n keys: `productUploadErrorKey` (`product-media-upload.ts:231-249`: configuration/size/type/permission(403)/rate(429)/upload/timeout/image).
- Browser-side prep for photos: `prepareProductPhoto` resizes to max 1600 px longest side and re-encodes as `image/webp` q0.86 via canvas; input accepted up to 20 MiB, output must be ≤ 4 MiB (`product-media-upload.ts:2-7, 34-124`). This helper is PRODUCT-specific (hard-coded `PRODUCT_PHOTO_MAX_BYTES`, `/v1/media/product-uploads`); a storefront variant would need kind-aware limits and the `/v1/media/uploads` routes.
- Env (`env.schema.ts:1073-1088, 1884-1915`; `.env.example:350-371`): `MEDIA_STORAGE_DRIVER=r2|disabled` (default `disabled`), `MEDIA_R2_ACCOUNT_ID`, `MEDIA_R2_BUCKET`, `MEDIA_R2_ACCESS_KEY_ID`, `MEDIA_R2_SECRET_ACCESS_KEY`, `MEDIA_PUBLIC_BASE_URL` (https). With `disabled`, `DisabledStorageAdapter` makes every route answer 503 `MEDIA_STORAGE_NOT_CONFIGURED` (`disabled-storage.adapter.ts`). **I did not verify the production Railway values** (they appear as variable NAMES in `docs/releases/evidence/railway-inventory-*.json`; values are masked). The README (`services/media-public/README.md:36-43`) lists the activation steps and explicitly says presence of variables does not prove activation.
- Public serving: Cloudflare Worker `mawall-media-public` (`wrangler.jsonc`; predicted URL `https://mawall-media-public.tisoudrop.workers.dev`, README l.40), GET/HEAD/OPTIONS only, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: cross-origin`, cache 1 h (entrypoint l.6-21, 74). `ALLOWED_ORIGINS` (wrangler l.17) and R2 bucket CORS (`cors.production.json`) list only `https://restaurant-os.up.railway.app` and `https://storefront-production-aa20.up.railway.app` — a custom admin/storefront domain needs both lists updated (PUT from admin origin is what the presigned upload does).
- Storefront CSP `img-src 'self' data: https:` and `media-src 'self' https:` (`apps/menu/vite.config.ts:454,456`) → any https public URL (R2 worker or pasted) renders. Admin CSP `img-src 'self' data: blob: https:` (`apps/web/vite.config.ts:139`) → previews of blobs/uploads work.
- Retention/cleanup: NO consumer of `MediaAsset` outside `src/media/` (grep: only `media.service.ts`); no orphan-sweeper; `MediaAsset` has `@@index([createdAt])` "para a retencao" (schema l.7947-7949) but nothing uses it. Removing a URL from a product does not delete the object (README l.9).
- Existing admin uploader: `components/menu/ProductMediaUpload.tsx` (props `kind, multiple, remaining, disabled, scope, onUploaded(url), onBusyChange`, l.15-31) + `ProductGalleryField.tsx`, CSS `product-media-upload.css`; used in `ProductForm.tsx` (per README: cover + up to 7 gallery photos + 1 video; cancel; progress stages `preparing|uploading|confirming`). No generic `MediaUploader`, no `api.ts` media namespace (client calls `api.request("/v1/media/product-uploads", …)` directly, `product-media-upload.ts:203-223`).

### 3.3 What is missing to support storefront images (banners, stories, cover, logo, rewards)
1. Logo/cover: API kinds `STORE_LOGO`/`STORE_COVER` and route `POST /v1/media/uploads` (branch.manage) ALREADY EXIST; the admin never calls them — `StorefrontIdentityBlock` has URL inputs only. Needed: a kind-aware upload helper (generalise `product-media-upload.ts`: limits 2/6 MiB, resize targets — `image-weight.ts` suggests logo ideal 256 px, cover ideal 1600 px), then `PUT /v1/storefront/config {logoUrl|coverUrl: asset.publicUrl}`. Also fix the misleading `identity.hosting` copy.
2. Banners / stories / rewards / promo images: no `MediaAssetKind`, no storage-key regex entry, no Worker entry, no Prisma model, no public payload field, no admin route. Requires: new enum values (Prisma migration + `MEDIA_ASSET_KINDS` + key regex + Worker `KINDS`/`KEY`), new models (e.g. `StorefrontBanner {title, eyebrow, subtitle, imageUrl/assetId, target(product|coupon|builder|url), sortOrder, active, startsAt/endsAt}`, `StorefrontStory {label, assetId, productId, sortOrder}`), admin CRUD routes under `/v1/storefront/…` with `branch.manage` + `@RequireTransactionalMutations`, public payload extension in `public-store.controller.ts` (+ `apps/menu/src/public-response-schemas.ts` contract), and the `check-tenant-query-scoping` gate (every Prisma call must carry literal `tenantId` in the call-site args — see `coupons-admin.service.ts:142-149`, `media.service.ts:190-194`).
3. Focal point: `MediaAsset.focalX/focalY` exist (schema l.7936-7938) but neither `Branch.publicStoreLogoUrl/CoverUrl` nor the public payload carry them (they store plain URL strings) — banners with `object-position` need either an asset reference or extra columns.
4. Design-specified visual assets that are gradients, not photos (`banners[].bg`, `stories[].bg` in the mock) — decide whether admin picks a "gradient preset" vs uploads an image; note `check-web-design-contract.mjs:64-73` forbids `*-gradient(` in a list of visual CSS files (`visualCssFiles` l.7-62 — read the list before adding gradient CSS to the admin).

---

## 4. i18n conventions and parity checks

- Catalogue = core (`i18n/locales/{pt-BR,en-US}.ts`) + lazy PARTS per route (`i18n/index.ts:33-153`, `LOCALE_PARTS`; `settings` part at l.50; loaders l.156-200). Parts are deep-merged into `translation` at runtime; components under `components/settings/` load `settings` via `withLocalePart("settings", …)` (import at `SettingsCenter.tsx:80`, example for a sub-part `sinapseConfig` at l.100-112).
- Storefront keys live in `i18n/locales/parts/pt-BR.settings.ts` under `settings.storefront.*` (l.485-904) and `settings.coupons.*` (l.404-484); tab label `settings.tabs.storefront` l.43; `settings.paymentAccount.storefront.*` l.229-234; `settings.personalization.*` l.946-1003. en-US mirror: `en-US.settings.ts` `settings.storefront` l.449 (hours 521, pause 583, funnel 602, nav 609, payment 617, onDelivery 667, identity 686, defense 741), coupons l.369. Image advice strings are in the CORE: `imageAdvice.*` (`pt-BR.ts:4638`, `en-US.ts:4445`). Generic: `common.retry`, `ui.confirm.*`, `ui.toast.close`, `ui.table.emptyTitle`.
- Key organisation: nested objects per block (`address`, `link`, `published`, `pickup`, `delivery`, `autoAccept`, `hours{days{0..6},errors,exceptions{errors}}`, `pause`, `funnel`, `nav`, `payment{pix,pixHint,voucher,card,paymentFirst}`, `onDelivery{cash,card,pix}`, `identity{theme,themeHint}`, `defense{groups,caps{<capKey>{label,unit,does,closes,zero}}}`). Toggle copy convention: `label` + `on` + `off` (state-specific hint). Interpolation `{{var}}`. Comments in catalogues are ASCII-only on purpose (see `accent-runtime.ts:22-25`: the i18n gate counts accented characters in TSX files, including comments).
- Gates: `scripts/check-i18n-adoption.mjs` (ratchet, baseline `scripts/baselines/i18n-adoption.json`): per TSX file, accented chars, JSX text nodes with ≥2 words, and text props (`label|hint|title|placeholder|aria-label|description`) with ≥2 words may never INCREASE; a new component must therefore have zero raw text. Run `check:web:i18n` (see `package.json`). It does NOT check key parity.
- Parity: there is NO global pt-BR/en-US key-parity gate. i18next runs with `returnNull:false` and no textual fallback, so a missing key prints the raw key (`settings-i18n-contract.test.mjs:26-40`). Parity is enforced per feature by contract tests: `lib/settings-i18n-contract.test.mjs` (tab labels in BOTH catalogues; orphan-label check), `lib/settings-center-contract.test.mjs:219` ("as chaves novas existem nos dois catalogos"), `lib/storefront-hours-contract.test.mjs:188` ("pt-BR e en-US declaram exatamente as MESMAS chaves de hours e pause"). Helpers: `lib/locale-catalog.mjs` `loadCatalogCore`, `loadCatalogWithParts(locale, parts)` (l.28-60). `check-web-quality.mjs:113` runs the journey smoke in both languages. A redesign should add a contract test that diff-flattens `settings.storefront.*` between both parts.
- Locale runtime gotcha: `locale-registry.js` handles the race between part loading and language switching (branch locale from `BranchSettings.locale`); nothing special needed beyond using `withLocalePart`.

---

## 5. Permissions and how the panel gets `token` / `canManage`

- Server: `branch.manage` for ALL storefront config, hours, pause, coupons, and store-media uploads (`storefront-admin.controller.ts:28-31, 39-113`; `coupons-admin.controller.ts:41-44`; `media.controller.ts:18-21, 43, 60`). Product media: `product.manage` (l.71, 81). Inbox: `order.view` list, `order.create` accept/reject (`public-order-inbox.controller.ts:54,102,109`).
- Client manifest `lib/section-access.js`: section `settings` declares `query("storefront-config", {allOf:["branch.manage"]})` (l.423) and `action("storefront-manage", {allOf:["branch.manage"]})` (l.430); section `orders` declares `action("storefront-pause", {allOf:["branch.manage"]})` (l.222) and `query("storefront-inbox", {allOf:["order.view","order.create"]})` (l.194-196).
- `pages/OperationalDashboard.tsx:2100-2135` mounts `<SettingsCenter token={token} … canManageStorefront={sectionAllowsAction("settings","storefront-manage",sectionAccessContext)} … />`. `SettingsCenter` (`Props` l.114-134) shows the "Loja online" nav button only when `canManageStorefront` (l.389-394), `panelAllowed("storefront")` l.217, default panel fallback l.201-211, access gate l.303-316, and renders `<StorefrontPanel token={token} canManage={canManageStorefront} />` (l.422-423). `authorization-ui-contract.test.mjs:374` pins the regex `active === "storefront" && canManageStorefront ? (…<StorefrontPanel`.
- `token`: `useAuth()` (`auth/use-auth.ts`) → `AuthContextValue.token: string | null` (`auth-context.tsx:76-77`). It is a SENTINEL: the real access token lives in an httpOnly cookie; `token` only signals "logged in" (`auth-context.tsx:30-32`). Components use `enabled: Boolean(token)` on queries and pass `token as string` to `api.*` (`StorefrontPanel.tsx:101-105`). `user.branchId` is used for the defense snapshot key (l.699); `user.permissions` for manifest checks (`StorefrontInbox.tsx:226-229`).
- Inside the panel, `canManage` only disables controls (`disabled={!canManage}`); `CouponsBlock` returns `null` without it (l.147). URL routing: `selectPanel` pushes `dashboardSettingsPath(panel)` (`SettingsCenter.tsx:378-385`), so `/app/settings/storefront` is a deep link.

---

## 6. Live preview of the storefront inside the admin — feasibility

- Origin: `STOREFRONT_ORIGIN = import.meta.env.VITE_STOREFRONT_ORIGIN ?? (DEV ? "http://localhost:5176" : window.location.origin)` (`StorefrontPanel.tsx:38-40`; same in `StorefrontInbox.tsx:51-53`). `VITE_STOREFRONT_ORIGIN` is a declared public build var (`lib/public-config-fingerprint.mjs:60`) and is set on Railway (name present in `docs/releases/evidence/railway-inventory-76f89a87-2026-09-26.json:1283`; value not read). Dev port 5176 (`apps/menu/package.json:15`, `vite.config.ts:794`). The storefront itself validates `STOREFRONT_PUBLIC_ORIGIN` at boot (`apps/menu/serve.mjs:103-149`) for og/canonical only.
- **An `<iframe src="https://<storefront>/pedir/<slug>">` inside the admin is blocked on BOTH sides today:**
  1. Storefront `serve.mjs` `SECURITY_HEADERS` sends `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'` on every HTML response (l.851-854); the build-time CSP deliberately omits `frame-ancestors` because `<meta>` ignores it (`vite.config.ts:471-474`). `scripts/check-web-security-baseline.mjs:55` asserts `frame-ancestors 'none'` (that assertion targets the web service headers; l.220 comments the same expectation set — re-read before changing).
  2. Admin CSP (`apps/web/vite.config.ts:120-147`) has NO `frame-src`/`child-src`, so `default-src 'self'` applies → a cross-origin iframe is refused by the admin page itself. Admin `serve.mjs:93` adds `frame-ancestors 'none'; form-action 'self'` (irrelevant for embedding others, relevant if the storefront were to embed the admin).
- Options: (a) add a dedicated preview mode to the storefront (e.g. `/pedir/:slug?preview=1` or a separate path) served with `frame-ancestors <admin-origin>` / no `X-Frame-Options`, and add `frame-src <storefront-origin>` to the admin CSP (`connectSources(env)`-style, driven by `VITE_STOREFRONT_ORIGIN`); update `check-web-security-baseline.mjs` + `storefront-meta.test.mjs`/`serve-assets.test.mjs` expectations; (b) keep the current in-admin mock preview approach (`IdentityPreview`, `pz-preview`) but build a faithful device-frame renderer that shares the storefront's design tokens — no CSP change, but a second implementation to keep in sync; (c) "Abrir" in a new tab + QR (exists today: l.331-339). Note the storefront is a separate Vite app with its own `public-response-schemas.ts` contract; a preview that renders UNSAVED drafts would need a draft channel (postMessage into the iframe, or a draft query param) — nothing of the sort exists.

---

## 7. Admin UI kit and design tokens (for a new, image-rich config screen)

### 7.1 Components (`apps/web/src/ui/components/index.ts` exports l.1-20)
| Component | File | Props (verbatim) | CSS classes |
|---|---|---|---|
| `Button` | `Button.tsx:51-119` | `variant?: 'primary'|'secondary'|'ghost'|'danger'|'danger-outline'` (default secondary), `size?: 'sm'|'md'|'lg'`, `icon?/iconLeft?/iconRight?: ReactNode`, `block?`, `loading?`, `state?: 'idle'|'loading'|'success'`, + button attrs; swallows clicks while busy | `ds-btn ds-btn-<variant> ds-btn-<size> ds-btn-block is-loading is-success` |
| `Field`, `Input`, `Textarea`, `Select` | `Input.tsx` (Field l.33-71, Input l.82-130, Textarea l.138-180, Select l.188-233) | `label?, hint?: ReactNode, error?: ReactNode, required?`; Input adds `icon?, prefix?`; auto `useId`, `aria-describedby`, `role=alert` on error | `ds-field ds-field-label ds-field-hint ds-field-error ds-input(.is-error) ds-input-icon ds-input-prefix ds-textarea ds-select` |
| `CurrencyInput` | `CurrencyInput.tsx:12-85` | `valueCents, onChangeCents, label?, hint?, error?, required?, placeholder?, disabled?, minCents=0, maxCents=MAX_MONEY_INPUT_CENTS, allowNegative=false` | `ds-input ds-input-currency` |
| `Toggle` (alias `Switch`) | `Toggle.tsx:4-42` | `checked, onChange(bool), label?, description?, ariaLabel?, disabled?` (`role="switch"`) | `ds-toggle ds-toggle-track ds-toggle-thumb ds-toggle-text` |
| `Tabs` | `Tabs.tsx:13-72` | `tabs: TabItem<T>[] {id,label,icon?,badge?,tabId?,controls?}`, `active`, `onChange`, `className?`; roving arrow-key focus | `ds-tabs ds-tab is-active ds-tab-badge` |
| `Modal` | `Modal.tsx:10-96` | `title, subtitle?, icon?, size?: 'sm'|'md'|'lg', onClose, footer?, children, className?, backdropClassName?, bodyClassName?, footerClassName?`; portal to body with `data-ui-version="2" data-ui-scope="portal"`; Esc/backdrop close | `ds-modal-backdrop ds-modal ds-modal-<size> ds-modal-head ds-modal-body ds-modal-foot ds-modal-close` |
| `ConfirmDialog` | `ConfirmDialog.tsx:26-101` | `title, description?, consequences?: readonly string[], footnote?, icon?, confirmLabel?, cancelLabel?, tone?: 'primary'|'danger', busy?, onConfirm, onClose` | `ds-confirm(.is-danger) ds-confirm-consequences ds-confirm-footnote` |
| `ToastProvider` / `useToast()` | `Toast.tsx`, `toast-context.ts:428-448` | `success|info|warning|danger(message, {duration?, title?, action?:{label,onClick}})`, `show(message, severity, options)`; max 4 visible, dedupes same message | `ros-toast-viewport ros-toast--<severity>` |
| `Badge`, `StatusBadge` | `Badge.tsx` | `tone?: Tone` (from `ui/status.ts`: neutral/primary/info/success/warning/danger), `dot?` / `info: {label,tone}` | `ds-badge ds-badge-<tone>` |
| `MetricCard` | `MetricCard.tsx:66-119` | `label, value, sub?, icon?, className?, onClick?, hint?` | `ds-metric` |
| `EmptyState` | `EmptyState.tsx` | `icon?, title, description?, actions?` | `ds-empty` |
| `PageHeader` | `PageHeader.tsx` | `kicker?, kickerIcon?, title, subtitle?, actions?` | `ds-page-header` |
| `Skeleton`, `SkeletonText` | `Skeleton.tsx` | `width?, height=14, radius=8` / `lines=3` | `ds-skeleton` |
| `DataTable<T>` | `DataTable.tsx:178-267` | `columns: Column<T>[] {key,label,align?,width?,render}`, `rows, rowKey, loading?, skeletonRows?, emptyTitle?, emptyDescription?, emptyIcon?, onRowClick?, isRowActive?, footer?` | `ds-table-wrap ds-table` |
| `RealtimeStatus`, `RollingNumber` | — | not read | |

**Absent from the kit:** file upload / dropzone, image cropper / focal-point picker, color picker (PersonalizationPanel uses a raw `<input type="color">` + `.ds-input` wrapper, l.207-231), radio group (panels use `fieldset.sfp__theme` with native radios), segmented control other than `Tabs`, date/time pickers (native `type=date/time` with class `sfp__control`), drawer/sheet, sortable list (product gallery has its own reorder, `ProductGalleryField.tsx`, not read), number stepper. Icons: `lucide-react` everywhere.

Local (non-kit) primitives in the storefront panel that a redesign would replace: `Toggle` (l.927-957, `sfp__switch`), `NumberField` (l.972-1046), `MoneyField` (l.1048-1099), `UrlField`, `ThemeField`, `CapRow`, `QuotaMeter`. CSS BEM prefix `sfp__*` and `coupons__*` (full class list in `storefront-panel.css`; `storefront-hours-contract.test.mjs:208-217` asserts every `sfp__` class used in the hours block has a rule in that file).

### 7.2 Tokens (`design-system/v2/tokens.css`, cascade layers `ros-reset, ros-tokens, ros-base, ros-components, ros-utilities` l.1; scoped to `[data-ui-version="2"]`)
- Fonts (l.7-15): `--ros-font-display` "Space Grotesk", `--ros-font-ui` "Hanken Grotesk", `--ros-font-mono` "JetBrains Mono". (The v5 design also uses Space Grotesk for headings — same family.)
- Brand (light, l.42-53, 84-95): `--ros-brand: #c63817` (terracotta), `--ros-brand-action #c63817`, `--ros-brand-strong #a93017`, `--ros-brand-soft #f9e3db`, `--ros-on-brand #fff`; canvas `#f3efe7`, canvas-soft `#faf8f3`, surface `#fff`, text `#201c18`, text-soft/muted rgba graphite, border `rgba(40,32,24,.12)`, `--ros-highlight`, `--ros-glass`. Semantic: success `#247a55`, warning `#956006`, danger `#c4423e`, info `#315c93`, gold `#c8890c`; origin chips `--ros-origin-link-*` (teal, for "Loja online" origin), `--ros-origin-ifood-*`.
- Dark (`@media screen` + `[data-theme="dark"]`, l.480-665): canvas `#171719`, surface `#252529`, raised `#2c2c31`, brand `#ff6b4a`, on-brand `#1c0d07`, text `#f5f1eb`.
- Type scale l.234-248 (`--ros-text-2xs 0.6875rem … --ros-text-4xl clamp`), leading/tracking; spacing l.251-267 (`--ros-space-1..24` 4 px rhythm, `--ros-page-gutter`, `--ros-section-gap`, `--ros-content-max 100rem`, `--ros-reading-max 68ch`); radii l.270-275 (`xs .5rem, sm .75rem, md 1rem, lg 1.5rem, xl 2rem, pill`); control heights l.276-278 (`sm 2.25rem, md 2.75rem, lg 3.25rem`; compact density l.468-476); shadows l.286-298 (`xs/sm/md/lg`, `--ros-shadow-brand`); focus ring l.301-305; motion l.308-331 (`--ros-duration-*`, `--ros-ease-spring/drawer` linear() springs — "Movimento Brasa", docs/movimento-brasa.md); z-index l.394-399.
- Legacy bridge l.400-465 maps `--accent, --bg, --surface, --text, --radius-*` etc. to `--ros-*` (older `set-*`/`cust-*` classes rely on it).
- `design-100.css` re-pins the 8 brand/canvas vars unlayered (l.9-18, dark l.34-45); accent overrides are injected at the end of `<head>` by `applyAccentColor` (`accent-runtime.ts:227-245`) — new CSS must use `var(--ros-brand-action)`/`--ros-on-brand` pairs to follow the tenant's accent.
- Theme: `<html data-theme="light|dark">` via `theme.ts` (`STORAGE_KEY "ros-theme"`, preference light/dark/system).
- Settings shell: `settings.css` `.set-page .set-head .set-shell .set-nav (button.is-active, .set-nav-dot) .set-body .set-panel .set-money-panels`, collapse at `@media (max-width: 900px)` (l.431). The storefront panel constrains itself to `max-width: 44rem` (`storefront-panel.css:12`) and enforces a 44 px touch floor `--sfp-touch: max(44px, var(--ros-control-md))` (l.26); `settings-center-contract.test.mjs:210` asserts "alvos de 44px e campos de 16px na folha".

---

## 8. Design (Loja App v5) vs. what the admin can configure today — gap list (config side only)

| Design element | Configurable today? | Notes |
|---|---|---|
| Store name, logo, cover/hero image, description, phone | name via Branch (not in this panel); logo/cover as URL only; description/phone yes | Need uploader for STORE_LOGO/STORE_COVER; hero "heroover"/gradient overlay is presentation |
| Theme light/dark/auto, accent color | yes (theme in Aparência, accent in Personalização) | Accent presets exist; design uses `#c63817` |
| Promo banners carousel (`banners[]`) | **no** | New model + media kind + admin CRUD + public payload |
| Stories rail (`stories[]` linked to products, "seen" state) | **no** | New model; product link exists (`Product.imageUrl/galleryUrls/videoUrl`, schema l.3788-3791) |
| Branch switcher sheet (`BR`: label, address, open, eta, rating, distance, hours) | partial: hours/pause/prep per branch exist; slug is per branch (one storefront per branch) | A multi-branch storefront needs a tenant-level "brand" storefront or cross-branch listing — none exists (slug → single branch) |
| Coupons list with display title/rule/until, welcome popup | code/type/value/floor/caps/dates via API; UI lacks date inputs; no display copy, no "welcome"/featured flag | `PUBLIC_COUPON` release flag still `false` in `.env.example` |
| Rewards / points / fidelidade | **no** model, no config | Entire feature absent server-side |
| Half-and-half builder ("Monte sua travessa") | product/modifier configuration is in Cardápio (not this subsystem) | Out of scope here |
| Payment: Pix, card 3DS, cash on delivery | yes (flags above) + MP account tab | Card gated by `PUBLIC_CARD_ONLINE`; voucher by `PUBLIC_VOUCHER_ON_DELIVERY` |
| Login by WhatsApp OTP, account, orders history | no config surface; server side not in this subsystem | — |
| Notice banner ("Aviso no topo") | yes (`notice` ≤200) | |
| Prep time / minimum order / pickup & delivery toggles | yes | |
| Tracking / rate screens | no config | — |

---

## 9. Observations worth flagging (verified by line numbers)

1. Default drift between schema and `service.get` fallbacks (the comments claim they are "the same defaults as the schema"): `publicOrderOnlinePixMode` schema `OFFERED` (l.1642) vs fallback `'DISABLED'` (service l.210); `publicOrderAcceptsOnlineCard` schema `true` (l.1737) vs fallback `false` (l.219); `publicOrderPaymentFirst` schema `true` (l.1678) vs fallback `false` (l.234). A branch without a `BranchSettings` row will show different values in the panel than the storefront uses. (`ensureBranchSettings` normally creates the row, so impact is limited to brand-new branches.)
2. `StorefrontDefenseBlock.tsx:141` allows `maxOrderCents` min `0` while the DTO requires `Min(1)` (dto l.355-359) → a typed 0 reaches the server and returns 400 (the UI badge already says "Nenhum pedido passa").
3. `identity.hosting` copy says the system does not host images; the media API exists for STORE_LOGO/STORE_COVER but is unused by this screen.
4. Coupon UI cannot set `startsAt/endsAt` although DTO/API support them; list is capped at `limit 50` default with no pagination controls in the UI (query key includes only `status`).
5. Voucher toggle does not disclose the `PUBLIC_VOUCHER_ON_DELIVERY` global gate (comment `StorefrontPanel.tsx:464-473`).
6. Both `StorefrontPanel.tsx` and `StorefrontInbox.tsx` duplicate the `STOREFRONT_ORIGIN` logic; `linkFor` lives only in the panel.

---

## 10. Hard constraints for the redesign (would break CI/gates if ignored)

- Bundle: `scripts/check-web-bundle-budget.mjs` — per-route script transfer ceiling `SCRIPT_TRANSFER_MAX = 400 KiB` (l.69); the settings route was measured at 399.32 KiB (comment `i18n/index.ts:80-82`) and `sinapseOutcome` was already split out (budget l.144). Any sizeable new storefront panel MUST be code-split (`retryableLazyComponent(withLocalePart("<part>", () => import(...)))` pattern at `SettingsCenter.tsx:100-112`) with its own locale part registered in `LOCALE_PARTS` + both `partLoaders`. Global CSS budget 70 KiB (budget l.170-182) — panel CSS imported statically counts.
- `check-i18n-adoption.mjs` ratchet: no raw JSX text / text props with 2+ words / accented characters in new TSX (baseline per file; new files must be zero).
- `check-token-adoption.mjs`: new areas must have zero legacy `--var` refs and zero hex literals in TSX; use `var(--ros-*)` only.
- `check-web-design-contract.mjs:64-73`: no `*-gradient(` in the listed visual CSS files (list at l.7-62 — verify before styling banners with gradients).
- `check-tenant-query-scoping.mjs`: every Prisma call in new admin services must carry literal `tenantId` (and branch) in the call-site `where`/`data` (`media.service.ts:190-194`, `coupons-admin.service.ts:142-149`); `include` is banned in public-store (`storefront-admin.service.ts:796-800`).
- Route auth: new controllers stay behind `JwtAuthGuard + PermissionGuard`; anonymous routes need `@PublicRoute(reason)` + inventory (`route-authentication-contract.spec.ts`); mutations under `@RequireTransactionalMutations` need `Idempotency-Key` (auto in `apiFetch`).
- Existing contract tests that pin today's markup and will need deliberate updates: `lib/storefront-hours-contract.test.mjs` (l.72-75 exact wrapper JSX; l.85 DTO limits mirrored; l.208 class-has-rule; l.188 key parity), `lib/authorization-ui-contract.test.mjs:374` (`<StorefrontPanel` render guard), `lib/settings-center-contract.test.mjs` (44 px / 16 px, tabs both catalogues), `lib/settings-i18n-contract.test.mjs`, `lib/public-config-fingerprint.test.mjs:210,297` (every consumed `VITE_*` must be declared in `public-config-fingerprint.mjs`).
- Security headers/CSP: any iframe preview needs changes in `apps/menu/serve.mjs:851-854`, `apps/web/vite.config.ts:120-147` (`frame-src`), and `scripts/check-web-security-baseline.mjs:55`.
- Media: new image kinds require synchronised edits in Prisma enum `MediaAssetKind` (migration), `MEDIA_ASSET_KINDS` + `MEDIA_KIND_LIMITS` + key regex (`media-storage.ts:13-18, 56-64, 297`), and the Worker (`services/media-public/src/entrypoint.mjs:2,4`) + its tests (`node --test services/media-public/test/*.test.mjs`); R2 CORS/Worker `ALLOWED_ORIGINS` list the two Railway origins only.

## 11. Open questions (could not verify read-only)
- Is `MEDIA_STORAGE_DRIVER=r2` actually active in production (values masked in Railway inventories)? README says do not assume from variable presence.
- Does `apps/menu` already consume `MediaAsset.focalX/Y` anywhere? Not found in the storefront identity payload (`public-store.controller.ts:424-427` returns plain URLs).
- Which files are in `visualCssFiles` of `check-web-design-contract.mjs` (l.7-62 not read) — determines whether banner gradients can live in admin CSS.
- Intended scope of a "multi-branch" storefront in the v5 design (branch switcher) vs today's one-slug-per-branch model.
