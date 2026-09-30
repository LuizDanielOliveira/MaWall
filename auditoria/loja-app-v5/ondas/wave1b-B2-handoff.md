# Wave 1b · B2 — handoff: conta do cliente da loja (Loja App v5)

Escrito em 29/09/2026 pelo agente B2. Raiz do monorepo: `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os` (caminhos relativos a ela). Branch `feat/loja-app-v5`, working tree COMPARTILHADO com B1 e B3 (nada foi `git add`/commit — regra 7). Plano: `scratchpad/phase1/09-plan-v1.md` §2.10, §3.2 (rotas da conta), §3.3 (LGPD), §6 "Wave 1b B2", D8, D25; achados S-02, S-05, S-07, S-08, S-09, S-11, S-13, S-17, S-18, S-19, S-21 de `08-critic-security.md`.

## 0. Resumo em uma tela

- **9 rotas anonimas novas** em `public-store/customer/public-customer.controller.ts` (`@Controller('public/v1')`, controller NOVO — D24) atras de `ReleaseCapabilityGuard(PUBLIC_CUSTOMER_LOGIN)` → `PublicStoreGuard` → `StoreCustomerGuard` (setting `publicCustomerLoginEnabled` da filial + Bearer) → `StoreCustomerAccountThrottleGuard` (teto por conta). Capacidade ou setting desligados → **404 uniforme** (`'Recurso indisponivel'`, o mesmo do `ReleaseCapabilityGuard`).
- **OTP (D8)**: 6 digitos, `challengeId = StoreCustomerOtp.id`, `codeHash = HMAC-SHA256(keyring.current, challengeId:code)` (verifica com current+previous), 5 min, ≤5 tentativas, reemissao `supersededAt`, trava do telefone 24 h apos 3 desafios esgotados/h, captcha ESTRITO (`skipped`/`failed`/`unavailable` → nao envia), tetos IP 20/600 s · telefone 3/600 s + 10/86400 s · filial `publicOtpHourlyCap`/h · tenant `CUSTOMER_OTP_DAILY_BUDGET`/dia com sinal `otp_budget` → alerta CRITICAL na central. `request` responde **202 sempre**; `verify` **400 `CUSTOMER_OTP_INVALID` uniforme**; conta nova (ou reativada apos 180 d) exige `privacyNoticeVersion` → 400 `CUSTOMER_PRIVACY_NOTICE_REQUIRED` SEM consumir o codigo.
- **Sessao**: 32 bytes base64url, SHA-256 no banco, absoluta `CUSTOMER_SESSION_DAYS` (7..365, default 90) + deslizante 30 d em `lastSeenAt`, rotacao no `verify` (o Bearer apresentado e revogado), cross-tenant/revogada/vencida → 401 `CUSTOMER_SESSION_INVALID` uniforme.
- **Bearer opcional** em `POST /quote` e `POST /orders`: `accountId | null` resolvido no controller e passado para `DeliveryQuoteService.quote/quotePickup` (`accountId?`) e `PublicOrderService.create(..., storeCustomerAccountId)` → `PublicOrderTicket.storeCustomerAccountId`. Token ruim NUNCA derruba o pedido (vira `null`).
- **LGPD**: 4 rotas admin `customer.manage` em `store-customer-admin.controller.ts` (`/v1/storefront/accounts`), logica em `customers/data-subject.service.ts` (busca exata E.164 auditada, exportacao, eliminacao por lapide + `ADJUST`, revogacao). **Executor de retencao** `anonymizeInactiveAccounts` (730 d) + relogio diario `StoreCustomerAnonymizeMonitor` (job `store-customer.anonymize`) — a rotina `anonymizeStoreCustomerAccount` e UMA para as duas saidas.
- **Messaging**: `messaging/` (port, `fake` que loga o codigo, `noop` que falha alto, `whatsapp` esqueleto Meta Cloud API com transporte injetavel, factory por `CUSTOMER_OTP_CHANNEL`, credencial via `MESSAGING_PROVIDER_SECRET_REF` → `SecretResolverService`).
- **Gates (§5)**: typecheck ✅ · freeze 23/23 ✅ · unit COMPLETA 703/704 suites → 704/704 apos 1 ajuste de expectativa em `delivery-quote.spec.ts` (o `accountId: null` que o controller agora passa) · isolation 0 violacoes/16 entradas usadas ✅ · tenant-isolation ✅ · tenant-query-scoping ✅ · integration-registration ✅ · integracao B2 **8/8 em banco descartavel** (inclui o preflight CORS com `Authorization`) ✅ · inventarios de rota (3) ✅ · grafo de injecao ✅.

## 1. Arquivos CRIADOS (todos meus)

| Arquivo | O que e |
|---|---|
| `services/api/src/messaging/messaging.port.ts` | `MESSAGING_PORT`, `MessengerPort { provider; sendOtp(OutboundOtpMessage) }`, tipos `MessagingChannel`, `OutboundOtpMessage { toE164, code, networkName, expiresInMinutes, idempotencyKey, signal }` |
| `messaging/fake.messenger.ts` | `FakeMessenger` (canal `fake`): captura em memoria, **loga o codigo** (`customer_otp_fake_delivery`, sem telefone), `failNextWith`, `reset` |
| `messaging/noop.messenger.ts` | `NoopMessenger` (default): rejeita com 503 |
| `messaging/whatsapp.messenger.ts` | `WhatsAppMessenger` (Meta Cloud API `POST https://graph.facebook.com/{v}/{phoneNumberId}/messages`, template AUTHENTICATION com o codigo no corpo e no botao), `WHATSAPP_TRANSPORT` injetavel (default `fetch`), `buildAuthenticationTemplateBody`, `WHATSAPP_ENV` |
| `messaging/messaging-provider.factory.ts` | `selectMessenger(channel, {fake, noop, whatsapp})` (`sms` → noop ate ter fornecedor), `storedChannelOf`, `MessagingProviderCredentialsService` (so `sealed:`/`scoped:`) |
| `messaging/messaging.module.ts` | `MessagingModule` — exporta `MESSAGING_PORT`, `MessagingProviderCredentialsService`, `FakeMessenger` |
| `messaging/messaging-provider.factory.spec.ts`, `messaging/whatsapp.messenger.spec.ts` | 12 casos (selecao, noop falha alto, fake captura, cofre recusa env:/cru, corpo do template byte a byte, 503 nas duas falhas, sem rede) |
| `services/api/src/rate-limit/account-rate-limit.tracker.ts` (+ `.spec.ts`) | `resolvePublicStoreIpHashSalt(config)` (sal proprio ou `keyring.current` com **aviso unico** no boot — S-19), `accountRateLimitTracker(salt, accountId) = sha256(salt:accountId)`, `hashPublicStoreIp(salt, branchId, ip)` |
| `services/api/src/public-store/customer/store-customer-phone.ts` (+ `.spec.ts`) | `normalizeBrazilianMobile` (3 grafias → `+55DD9XXXXXXXX`; fixo/estrangeiro/lixo → null), `maskPhoneE164` (`+55 98 •••••-0142`), `BRAZILIAN_MOBILE_E164` |
| `customer/store-customer.errors.ts` | `STORE_CUSTOMER_CODES` e as excecoes (ver §3.4) |
| `customer/loyalty-summary.provider.ts` | `LOYALTY_SUMMARY_PROVIDER` + `LoyaltySummaryProvider.summaryFor({tenantId, accountId}) → LoyaltySummary \| null` (a tomada da B3 — **ja plugada** por ela em `public-store.module.ts` com `useExisting: LoyaltyService`) |
| `customer/dto/store-customer.dto.ts` | `OtpRequestDto`, `OtpVerifyDto`, `UpdateMeDto`, `AddAddressDto` |
| `customer/dto/store-customer-admin.dto.ts` | `SearchStoreCustomerAccountsDto`, `EraseStoreCustomerAccountDto` |
| `customer/store-customer.guard.ts` (+ `.spec.ts`, 17 casos) | `StoreCustomerSessionResolver` (resolve/resolveAccountId — o resolvedor SEM guard usado pelo `PublicStoreController`), `StoreCustomerGuard`, `RequireCustomerSession()`, `CurrentCustomer()`, `newSessionToken`, `hashSessionToken`, `bearerTokenOf`, constantes da janela |
| `customer/store-customer-account-throttle.guard.ts` (+ `.spec.ts`) | `AccountThrottle({limit, ttlMs})` + guard por conta sobre o `QUOTE_QUOTA_STORE` (chave `closed:sca:<Controller>:<handler>:<sha256(sal:accountId)>`); Redis degradado → **escrita 503**, leitura passa |
| `customer/store-customer-account.service.ts` (+ `.spec.ts`, 18 casos) | `loginVerified` (conta/consentimento/reativacao/sessao/rotacao, gancho `beforeIssue(tx)`), `revokeSession`, `profile`, `updateProfile`, **`anonymizeInactiveAccounts`** (executor), `sessionAbsoluteDays` |
| `customer/store-customer-otp.service.ts` (+ `.spec.ts`, 17 casos) | `request` (202 uniforme, todos os tetos, supersede, envio), `verify` (400 uniforme, tentativas, lockout, CAS do consumo dentro da transacao da conta), `hashOtpCode` |
| `customer/store-customer-address.service.ts` (+ `.spec.ts`) | `list` (mascara `complement`/`reference`), `get` (inteiro), `add` (so do `quoteToken` verificado; ≤5), `remove` |
| `customer/store-customer-orders.service.ts` (+ `.spec.ts`) | `listForAccount` — "meus pedidos" pelo vinculo, cruzamento POR FILIAL, `journeyStepOf`, token derivado, `itemsTextOf` |
| `customer/store-customer-anonymize.monitor.ts` (+ `.spec.ts`) | `StoreCustomerAnonymizeMonitor` (job diario `store-customer.anonymize`, desenho do `RetentionMonitor`) |
| `customer/public-customer.controller.ts` | as 9 rotas anonimas (§3.1) |
| `customer/store-customer-admin.controller.ts` | as 4 rotas LGPD (§3.3) |
| `customer/store-customer.integration.spec.ts` | 8 casos contra banco descartavel (§5.9), registrado em `test/jest-integration.json` |

## 2. Arquivos MODIFICADOS (append-only ou linhas minimas)

| Arquivo | Mudanca |
|---|---|
| `public-store/public-store.module.ts` | imports `MessagingModule`, `CustomersModule`; controllers `PublicCustomerController`, `StoreCustomerAdminController`; providers resolvedor, 2 guards, 4 servicos, monitor (append apos os da B3) |
| `public-store/public-store.controller.ts` | `@Optional() customerSessions?: StoreCustomerSessionResolver` **ULTIMO** (apos o `vitrine` da B1); `@Headers('authorization')` em `quote()` e `create()`; `const accountId = await this.optionalCustomerAccountId(store, authorization)` antes do ramo PICKUP da cotacao e antes de `canonicalIdempotencyRequest` no pedido; `quotePickup(store, {..., accountId})`, `quote(store, { address, accountId, ... })`, `handler: () => this.orders.create(store, dto, ip, accountId)`; helper privado `optionalCustomerAccountId` (erro do resolvedor → `null`). Blocos `[freeze:*]` intactos (23/23) |
| `public-store/public-order.service.ts` | `create(store, dto, sourceIp, storeCustomerAccountId: string \| null = null)` + `storeCustomerAccountId` no `data` do ticket (logo apos `sourceIpHash`). Nenhuma linha de pagamento |
| `public-store/delivery-quote.service.ts` | `QuoteRequest.accountId?: string \| null` e `quotePickup(request.accountId?)` — **a B1 consome** em `resolveForQuote` (nao encaminhei para nao quebrar o typecheck antes da assinatura dela) |
| `public-store/delivery-quote.spec.ts` | 1 expectativa: `quotePickup` recebe `accountId: null` (o unico vermelho da suite completa) |
| `customers/data-subject.service.ts` | +4 metodos (`searchStoreCustomerAccounts`, `exportStoreCustomerAccountPersonalData`, `eraseStoreCustomerAccount`, `revokeStoreCustomerAccountSessions`), `getStoreCustomerAccount`, `activePersonalHolds(tenantId, branchId: string \| null)`, e as funcoes exportadas `anonymizeStoreCustomerAccount(tx, {...})` + `storeCustomerPhoneVariants` |
| `database/tenant-context.service.ts` | `SYSTEM_SCOPE_ALLOWLIST['data-retention-administration']` += `'StoreCustomerAnonymizeMonitor.tick'` |
| `data-retention/retention-policy.spec.ts` | `StoreCustomerAccount` SAIU de `EXECUTORES_PENDENTES` (o executor existe no disco; o caso passa a exigi-lo) |
| `observability/public-storefront-signals.service.ts` | kind `'otp_budget'` + `customerOtpBudgetExhausted(scope, {budget, resetInMs})` |
| `operational-alerts/public-storefront-flood.service.ts` | `case 'otp_budget'` (CRITICAL, tipo `PUBLIC_STOREFRONT_FLOOD`, `entityId = <branchId>:otp_budget`) — o `switch` e exaustivo, entao sem este caso o typecheck reprova |
| `auth/route-authentication-contract.spec.ts` | +9 rotas em `EXPECTED_PUBLIC_ROUTES` |
| `auth/route-authority-inventory.spec.ts` | +9 linhas PUBLIC (`ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard`) e +4 `customer.manage`, nas posicoes ORDENADAS (o teste compara a lista ordenada) |
| `domain-events/http-idempotency-route-inventory.spec.ts` | +3 `APPROVED_EXPLICIT_SKIPS` (`AUTH_PROTOCOL`), +3 `CRITICAL_COMMAND_ROUTES`, contadores re-medidos: `total 341, required 288, explicitSkip 53, sha256 3dc3a81c…` — **HOT SPOT** compartilhado com B1/B3 (§7) |
| `scripts/check-public-store-isolation.mjs` | +16 entradas em `TENANT_WIDE_ALLOWLIST` (§3.6); arquivo estava CRLF no working tree (indice LF) → normalizado para LF, como a Wave 0 fez |
| `test/jest-integration.json` | +`<rootDir>/public-store/customer/store-customer.integration.spec.ts` |

## 3. CONTRATOS para a loja (S4, Wave 3) e para a aba admin (Wave 4)

### 3.1 Rotas anonimas — prefixo `/api/public/v1/s/:storeSlug` (todas `Cache-Control: no-store`)

Pre-condicoes de TODAS: capacidade `PUBLIC_CUSTOMER_LOGIN` resolvida `true` (captcha ativo + `CUSTOMER_OTP_CHANNEL ∈ {whatsapp, sms}` + `MESSAGING_PROVIDER_SECRET_REF` sealed/scoped — regra da Wave 1a) **e** `BranchSettings.publicCustomerLoginEnabled = true`; senao **404** `{ statusCode: 404, message: 'Recurso indisponivel' }` (identico a rota inexistente). O storefront deve ler `store.capabilities.customerLogin` (B1) antes de mostrar login.

| Rota | Auth | Throttle IP · conta | Idempotencia | Corpo → resposta |
|---|---|---|---|---|
| `POST /auth/otp/request` | nenhuma | 20/600 s · — | `AUTH_PROTOCOL` (sem header) | `{ phone: string 8..32, captchaToken?: string ≤4096 }` → **202** `{ challengeId: uuid, resendAfterSeconds: 30 }` SEMPRE (inclusive telefone invalido, captcha reprovado/ausente, tetos, telefone travado, orcamento, provedor caido) |
| `POST /auth/otp/verify` | Bearer OPCIONAL (rotacao) | 5/600 s · — | `AUTH_PROTOCOL` | `{ challengeId: uuid, code: /^\d{6}$/, privacyNoticeVersion?: /^\d{4}-\d{2}-\d{2}(?:[.-][A-Za-z0-9]{1,12})?$/ }` → **200** `{ sessionToken: string(43 base64url), account: { name: string\|null, phoneMasked: string, since: ISO, isNew: boolean }, reactivated: boolean }`. Erros: **400** `CUSTOMER_OTP_INVALID` (uniforme); **400** `CUSTOMER_PRIVACY_NOTICE_REQUIRED` `{ reactivated: boolean }` (codigo continua valendo — reenvie com o aceite) |
| `POST /auth/logout` | Bearer | 30/600 s · — | `AUTH_PROTOCOL` | → **204** |
| `GET /me` | Bearer | 60/60 s · 60/60 s | — | → **200** `MeResponse` (abaixo) |
| `GET /me/addresses/:id` | Bearer | 60/60 s · 60/60 s | — | → **200** `AddressView` INTEIRO; 404 `'Endereco nao encontrado'` (id alheio idem) |
| `GET /me/orders` | Bearer | 60/60 s · 60/60 s | — | → **200** `{ orders: OrderView[] }` (≤20, mais novo primeiro) |
| `PUT /me` | Bearer | 30/600 s · 30/600 s | **`Idempotency-Key` obrigatorio** (8..200 chars `[A-Za-z0-9._:-]`), escopo `customer-account.update` | `{ name?: string\|null ≤60, preferredBranchSlug?: string\|null (slug publico) }` → **200** `MeResponse`; 400 `CUSTOMER_PREFERRED_BRANCH_UNKNOWN` |
| `PUT /me/addresses` | Bearer | 30/600 s · 20/600 s | `Idempotency-Key`, escopo `customer-address.add` | `{ label: string 1..24, quoteToken: string }` (token de `POST /quote` DESTA loja, fulfillment DELIVERY, com coordenada) → **200** `MeResponse`; 400 `CUSTOMER_ADDRESS_QUOTE_INVALID`; 409 `CUSTOMER_ADDRESS_LIMIT` (5) |
| `DELETE /me/addresses/:id` | Bearer | 30/600 s · 20/600 s | `Idempotency-Key`, escopo `customer-address.remove` | → **200** `MeResponse` (id alheio: no-op, 200) |

Bearer = `Authorization: Bearer <sessionToken>`. Token ausente/ruim/de outra loja/revogado/vencido/parado >30 d → **401** `{ code: 'CUSTOMER_SESSION_INVALID' }`. Teto por conta → **429** `{ code: 'CUSTOMER_ACCOUNT_RATE_LIMITED', retryAfterSeconds }` + header `Retry-After`; Redis fora numa escrita → **503** `CUSTOMER_ACCOUNT_RATE_LIMIT_UNAVAILABLE`.

**NUNCA mande `Authorization` para `GET /s/:slug`, `/menu`, `/branches`, `/coupons`** (cacheaveis, S-21). Chave de storage sugerida: `shop:account:v1:<tenantRef>` (o `tenantRef` opaco e da B1).

```ts
type MeResponse = {
  name: string | null;
  phoneMasked: string;              // "+55 98 •••••-0142"
  since: string;                    // ISO createdAt
  preferredBranchSlug: string | null;
  loyalty: { points: number; level: string | null; nextReward: { name: string; costPoints: number } | null } | null; // B3 preenche
  notifications: { whatsapp: false; push: false };
  addresses: AddressView[];         // complement/reference MASCARADOS ("C••••")
};
type AddressView = {
  id: string; label: string; postalCode: string /*8 digitos*/; street: string; number: string;
  complement: string | null; district: string; city: string; state: string /*UF*/;
  reference: string | null; precision: 'PIN_CONFIRMED' | 'GPS' | 'GEOCODE' | 'CEP_CENTROID';
};
type OrderView = {
  trackingToken: string | null;     // derivado do id do ticket; use em GET /s/:branchSlug/t/:trackingToken
  branchSlug: string | null; branchLabel: string | null; displayCode: string | null;
  placedAt: string; totalCents: number;
  fulfillment: 'PICKUP' | 'DELIVERY' | 'TABLE'; serviceMode: 'TABLE' | null;
  itemsText: string;                // "2x Pizza, 1x Refri" (≤120), nunca a nota
  journeyStep: 'PENDING_REVIEW'|'ACEITO'|'EM_PREPARO'|'PRONTO'|'PRONTO_PARA_RETIRAR'|'SAIU_PARA_ENTREGA'|'ENTREGUE'|'RECUSADO'|'EXPIRADO'|'CANCELADO';
  rating: number | null; phoneMasked: string;
};
```

### 3.2 Bearer opcional em `POST /quote` e `POST /orders`
Mande `Authorization: Bearer <sessionToken>` quando logado. Token invalido = visitante (nunca 401). Efeitos: o ticket nasce com `storeCustomerAccountId` (aparece em `GET /me/orders`); a B1 usa `QuoteRequest.accountId` / `quotePickup({accountId})` para o cupom preso a conta (`resolveForQuote(accountId | null)`, S-13). `looksAutomated`, tetos e captcha do pedido NAO mudam com Bearer (S-10).

### 3.3 Rotas admin — `/api/v1/storefront/accounts` (`JwtAuthGuard + PermissionGuard`, **`customer.manage`**, `@RequireTransactionalMutations('storefront-accounts')` → mutacoes exigem `Idempotency-Key`, que o `apiFetch` do admin ja semeia)

| Rota | Corpo → resposta | Auditoria |
|---|---|---|
| `GET ?search=<telefone>` | 30/60 s; telefone em qualquer grafia, normalizado; EXATO (sem prefixo/LIKE); nao-celular-BR → 400 `CUSTOMER_ACCOUNT_SEARCH_INVALID` → `{ accounts: [{ id, phoneMasked, name, since, lastLoginAt, erased }] }` (0 ou 1) | acerto: `customer.account.searched` |
| `GET :id/personal-data` | → documento JSON `{ generatedAt, policyVersion, subject:'StoreCustomerAccount', account:{ id, phone (INTEIRO), name, preferredBranchId, privacyNoticeVersion, privacyConsentAt, marketingOptInAt, pointsBalance, createdAt, lastLoginAt, erasedAt }, addresses[], sessions[] (sem hash), orders:{ basis, tickets[] (pelo VINCULO) }, loyalty:{ pointsBalance, ledger[] }, reviews[], coupons[] }` | `customer.personal_data.exported` |
| `DELETE :id` | `{ confirmation: string (telefone inteiro OU 4 ultimos digitos), reason: string 3..280 }` → `{ accountId, erasedAt, policyVersion, deletedRows:{StoreCustomerAddress}, redactedRows:{StoreCustomerAccount:1, StoreCustomerSession, PublicOrderTicket, StoreOrderReview, Order}, loyalty:{pointsZeroed}, remainders[] }`. 400 confirmacao errada; 409 `CUSTOMER_ACCOUNT_ALREADY_ERASED`, `CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD`, `CUSTOMER_ERASURE_ORDER_IN_FLIGHT`, `CUSTOMER_ERASURE_LOST_RACE`; 404 conta | `customer.erased` (na mesma transacao); bloqueio: `customer.erasure.blocked_by_legal_hold` |
| `POST :id/sessions/revoke` | → `{ accountId, revoked: number, at }` | `customer.account.sessions_revoked` |

Tenant-wide por desenho (S-29): `tenantId` do JWT, sem `branchId`.

### 3.4 Codigos de erro (`store-customer.errors.ts`)
`CUSTOMER_OTP_INVALID` (400) · `CUSTOMER_PRIVACY_NOTICE_REQUIRED` (400, `reactivated`) · `CUSTOMER_SESSION_INVALID` (401) · `CUSTOMER_ADDRESS_LIMIT` (409) · `CUSTOMER_ADDRESS_QUOTE_INVALID` (400) · `CUSTOMER_PREFERRED_BRANCH_UNKNOWN` (400) · `CUSTOMER_ACCOUNT_RATE_LIMITED` (429) · `CUSTOMER_ACCOUNT_RATE_LIMIT_UNAVAILABLE` (503).

### 3.5 Capacidade, settings, envs
- Capacidade: `PUBLIC_CUSTOMER_LOGIN` (`@RequireReleaseCapability` no controller). Setting: `BranchSettings.publicCustomerLoginEnabled` (guard) e `publicOtpHourlyCap` (default 30 quando ausente).
- Envs lidas: `CUSTOMER_OTP_CHANNEL` (`whatsapp|sms|fake|noop`), `CUSTOMER_OTP_DAILY_BUDGET` (default 500), `CUSTOMER_SESSION_DAYS` (7..365, default 90), `MESSAGING_PROVIDER_SECRET_REF` (`sealed:`/`scoped:`), `PUBLIC_STORE_IP_HASH_SALT` (ausente → `keyring.current` + AVISO unico), `PUBLIC_STORE_TOKEN_SECRET(_PREVIOUS)` (HMAC do codigo e do token de acompanhamento).
- Envs NOVAS lidas com default e **ainda fora do `env.schema.ts`** (ver §7): `MESSAGING_WHATSAPP_PHONE_NUMBER_ID`, `MESSAGING_WHATSAPP_TEMPLATE`, `MESSAGING_WHATSAPP_TEMPLATE_LANGUAGE` (`pt_BR`), `MESSAGING_WHATSAPP_GRAPH_VERSION` (`v20.0`); `STORE_CUSTOMER_ANONYMIZE_ENABLED` (default ligado; `'false'` desliga), `STORE_CUSTOMER_ANONYMIZE_INTERVAL_MS` (24 h), `STORE_CUSTOMER_ANONYMIZE_BOOT_DELAY_MS` (60 s), `STORE_CUSTOMER_ANONYMIZE_BOOT_JITTER_MS` (60 s).
- Sinal/alerta: `PublicStorefrontSignalsService.customerOtpBudgetExhausted` → kind `otp_budget` → alerta `PUBLIC_STOREFRONT_FLOOD` CRITICAL "Login do link público sem códigos até amanhã", `entityId = <branchId>:otp_budget`.
- Eventos de log (sem telefone/IP): `customer_otp_not_sent {reason}`, `customer_otp_delivery_failed`, `customer_otp_fake_delivery {code, challengeId}` (so canal fake), `customer_otp_lock_failed`, `store_customer_anonymize_sweep`, `store_customer_anonymize_failed`, `store_customer_loyalty_summary_failed`.

### 3.6 Allowlist de isolamento (D24) — 16 entradas, todas usadas
`customer/store-customer.guard.ts`: `StoreCustomerSession.findFirst [tokenHash]`, `.updateMany [id]` · `customer/store-customer-account.service.ts`: `StoreCustomerAccount.findFirst [phoneE164,id]`, `.create [phoneE164]`, `.updateMany [id]`, `.findMany [lastLoginAt]`, `StoreCustomerAddress.deleteMany [accountId]`, `StoreCustomerSession.updateMany [id]`, `.create [accountId]`, `BranchStorefrontSlug.findFirst [slug,status]` · `customer/store-customer-address.service.ts`: `StoreCustomerAddress.findMany/findFirst/count/create/deleteMany [accountId]` · `customer/store-customer-orders.service.ts`: `PublicOrderTicket.findMany [storeCustomerAccountId]`. `StoreCustomerOtp` e por filial (regra 1); `Order/DeliveryOrder/StoreOrderReview/Branch/BranchStorefrontSlug` em "meus pedidos" levam `branchId` literal por filial.

### 3.7 Para a B3 (clube)
Implementa `LoyaltySummaryProvider.summaryFor` (ja registrado como `useExisting: LoyaltyService`). Para o resgate com Bearer, use `@UseGuards(PublicStoreGuard, StoreCustomerGuard, StoreCustomerAccountThrottleGuard)` + `@RequireCustomerSession()` + `@AccountThrottle({limit, ttlMs})` + `@CurrentCustomer()` (`{ accountId, sessionId }`) — a B3 ja esta importando esses nomes.

## 4. Desvios do plano, com o motivo

1. **Job `store-customer.anonymize` como relogio proprio (`StoreCustomerAnonymizeMonitor`), nao como entrada em `BACKGROUND_JOB_DEFINITIONS`.** O registro BullMQ exige chaves de intervalo/habilitacao no `env.schema.ts`, dois `case` no `BackgroundJobProcessor`, a topologia e o inventario de deploy — cinco arquivos fora da frente para um trabalho diario que a casa ja resolve com o desenho do `RetentionMonitor` (primeira varredura no boot com jitter, reentrancia, um tenant nao para os outros, serializacao na transacao por conta via CAS `erasedAt: null`). O nome do job e o do inventario de retencao; o par de escopo de sistema entrou na allowlist. Roda em todo processo que carrega `PublicStoreModule` (api e workers) — o CAS torna isso inofensivo.
2. **Rotina de anonimizacao mora em `customers/data-subject.service.ts`** (funcao exportada `anonymizeStoreCustomerAccount`), nao em `public-store/customer/`: e o unico arquivo fora de `public-store/**` que o plano autoriza a tocar as tabelas da conta, e assim a eliminacao a pedido e o relogio de inatividade compartilham UMA escrita sem ciclo de modulos (PublicStoreModule → CustomersModule; o servico de contas importa a funcao pura).
3. **`AUTH_PROTOCOL` (skip) nas tres rotas de autenticacao**, em vez de `@RequireIdempotency + runCriticalPublicCommand`: o kernel roda o handler DENTRO de uma transacao Postgres, e `otp/request` fala com captcha e provedor (rede) — exatamente o que o controller da loja proibe; um recibo devolveria um `challengeId` ja substituido. A mesma decisao de `/auth/login`/`/auth/logout`. As tres ESCRITAS da conta (`PUT /me`, `PUT/DELETE /me/addresses`) sao so banco e usam `runCriticalPublicCommand` (`domain`).
4. **`accountId` nao encaminhado para `resolveForQuote`** dentro de `delivery-quote.service.ts`: a assinatura e da B1 e um objeto literal com chave a mais reprova o typecheck. Deixei o campo tipado (`QuoteRequest.accountId?`) e comentado para a B1 consumir.
5. **Captcha `skipped` RECUSA no OTP** (mais estrito que `captchaAdmission({strict:true})`, que deixa `skipped` passar no checkout): sem captcha nenhum codigo sai, mesmo com a capacidade injetada num teste (S-02).
6. **`CUSTOMER_PRIVACY_NOTICE_REQUIRED` sai ANTES de consumir o codigo**: a tela marca o aceite e reenvia o MESMO codigo. Consumir antes obrigaria a pedir outro por uma caixa esquecida. O consumo do desafio e por CAS dentro da transacao que cria a sessao (`beforeIssue`).
7. **Reativacao (S-08 item 2)**: 180 d sem login → aviso obrigatorio de novo + enderecos apagados + `reactivated: true` na resposta.
8. **Trava do telefone conta desafios ESGOTADOS (5 erros)**, nao desafios "falhados" em geral — e a leitura que fecha a adivinhacao sem travar quem errou um digito.
9. **Tetos com `QuoteQuotaStore` (contador Lua da casa) com prefixo `closed:` e fail-closed por decisao do chamador** (`degraded` → OTP nao envia; escrita por conta → 503), em vez de herdar `ThrottlerGuard`: o `getTracker` do modulo global vence o da subclasse, entao um guard herdado contaria por IP achando que conta por conta.
10. **Redacao de `Order` por telefone na eliminacao e TENANT-WIDE** (a conta e da rede), enquanto a do `Customer` de balcao e por filial; `PublicOrderTicket` fica ate o relogio de 180 d (como no `Customer`) e o vinculo e desfeito.
11. **`activePersonalHolds` aceita `branchId: null`** (JWT sem filial ativa) — uma linha de assinatura.
12. **Inventario de idempotencia**: contadores re-medidos com B1+B3 na arvore (§7).

## 5. Gates — comandos, duracoes e tails reais

Preludio: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"` (`node -v` → `v22.23.3`), `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`, `REDIS_URL=redis://127.0.0.1:6379`. Cwd `restaurant-os/`.

### 5.1 `pnpm --filter api typecheck` (29 s, rodado 3x; a 1a rodada acusou SO `tracking-map.ts` da B3, que ela corrigiu)
```
$ tsc --noEmit -p tsconfig.build.json
real	0m29.036s
```

### 5.2 `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze` (rodado apos cada edicao em `public-order.service.ts`/`public-store.controller.ts`)
```
Test Suites: 1 passed, 1 total
Tests:       23 passed, 23 total
```

### 5.3 `pnpm --filter api test` — suite COMPLETA (4 m 42 s)
```
FAIL src/public-store/delivery-quote.spec.ts
Test Suites: 1 failed, 703 passed, 704 total
Tests:       1 failed, 1 todo, 9742 passed, 9744 total
Time:        279.545 s
```
O unico vermelho: `quotePickup` agora recebe `accountId: null` (meu plumbing); expectativa ajustada e re-rodada com o freeze:
```
$ jest ... src/public-store/delivery-quote src/public-store/payment-rail-freeze
Test Suites: 2 passed, 2 total
Tests:       48 passed, 48 total
```
Pastas minhas em separado (`src/public-store/customer src/messaging src/rate-limit/account-rate-limit`): `Test Suites: 11 passed` / `Tests: 93 passed` (apos 1 ajuste no spec do monitor). Pastas dos arquivos compartilhados que editei (`src/data-retention src/customers src/observability src/operational-alerts src/database src/rate-limit`): `Test Suites: 55 passed` / `Tests: 1 todo, 661 passed`. Inventarios (`src/auth/route-authentication-contract src/auth/route-authority-inventory src/domain-events/http-idempotency-route-inventory`): `Tests: 28 passed` (apos colar contadores). `src/grafo-de-injecao`: `Tests: 3 passed`.

### 5.4 `pnpm check:public-store-isolation` (3 s)
```
[public-store] autoteste do gate: 32 casos OK (inclui a leitura cross-tenant que a versao anterior aprovava).
[public-store] 71 arquivos, 265 queries analisadas, 0 violacoes, 6 varredura(s) global(is) autorizada(s), 35 leitura(s) de tenant inteiro autorizada(s).
[public-store] OK — baseline zero mantido.
```
(35 = 16 minhas + as da B1/B3; nenhuma `allowlist-morta`.)

### 5.5 `pnpm check:tenant-isolation` (3,7 s)
```
[tenant-isolation] OK: 188 models classified, 86 critical relations composite, 164 constraints validated by migration.
```

### 5.6 `pnpm check:tenant-query-scoping` (4,6 s)
```
[tenant-scoping] 2776 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.
[tenant-scoping] 1 melhorias — rode check:tenant-query-scoping:update para apertar a catraca.
[tenant-scoping] OK — nenhuma query nova sem tenantId.
```

### 5.7 `pnpm check:integration-registration` (2,7 s)
```
[integration-specs] OK — 849 specs no disco, todos executados por alguma das 7 suites vivas.
```

### 5.8 Integracao B2 — `pnpm --filter api test:db-suite ./test/jest-integration.json --runInBand public-store/customer/store-customer.integration` (32 s; banco descartavel + 285 migrations)
```
[db-test] Created disposable database mawall_test_20260930011623616_029a3c0ea096.
285 migrations found in prisma/migrations
Test Suites: 1 passed, 1 total
Tests:       8 passed, 8 total
[db-test] Dropped disposable database mawall_test_20260930011623616_029a3c0ea096.
```
Casos: fluxo completo request→verify(400 consentimento → 200)→CAS do reuso→Bearer→perfil→endereco do token (mascarado/inteiro, token de outra loja recusado)→"meus pedidos" (so o ticket VINCULADO aparece; o do mesmo telefone sem vinculo NAO)→logout; Bearer de A sob o escopo de B → null; segunda filial da mesma rede enxerga a conta; `anonymizeInactiveAccounts` (lapide aceita pelo CHECK, enderecos/sessoes/vinculo/EXPIRE, 2a passagem no-op, telefone liberado para conta nova); `DataSubjectService` (busca exata auditada, exportacao, revogacao, eliminacao com ADJUST, 409 na 2a); **CORS**: preflight `OPTIONS /api/public/v1/s/loja/me` com `Access-Control-Request-Headers: authorization` → `access-control-allow-origin` = origem da loja e `access-control-allow-headers` contem `authorization` (e `idempotency-key` no POST), SEM `allow-credentials`; origem da loja nao alcanca `/api/v1/storefront/accounts`; origem estranha nao alcanca nada. (1a rodada: 5/8 — faltava `sourceIpHash` no fixture do ticket e o caso cross-tenant consultava B sob o escopo de A, que o guard de runtime recusa com `TENANT_ISOLATION_VIOLATION`; corrigidos.)

**Conclusao m9: `api.bootstrap.ts` NAO precisou mudar** — `BrowserOriginPolicy.corsDecision` nao declara `allowedHeaders`, entao o `cors` reflete `Access-Control-Request-Headers`; provado pelo socket num app Nest com a mesma ligacao.

Logs completos: `scratchpad/waves/b2-unit-full.log`, `scratchpad/waves/b2-integration.log`.

## 6. Especificos exigidos pela tarefa — onde estao provados
- guard: cross-tenant/revogada/vencida/deslizante/inexistente → 401 uniforme, `tenantId` literal no `where` (grep no spec): `store-customer.guard.spec.ts`.
- OTP: capability falsa/captcha off → 202 sem envio; 3 grafias → 1 chave; supersede; lockout; 202/400 uniformes; HMAC com chave anterior; CAS do consumo: `store-customer-otp.service.spec.ts`.
- conta/endereco/meus-pedidos: `store-customer-account.service.spec.ts`, `store-customer-address.service.spec.ts`, `store-customer-orders.service.spec.ts` (inclui grep negativo S-09: nenhum `customerPhone:` em `where` de `customer/**`).
- executor `anonymizeInactiveAccounts`: inativa → anonimizada uma vez; ativa intacta; 2a passagem no-op (unit + integracao).
- messaging: fake loga o codigo; whatsapp com transporte falso, sem rede.

## 7. Itens em aberto

1. **HOT SPOT `http-idempotency-route-inventory.spec.ts`**: `total/required/explicitSkip/sha256` sao um so para B1/B2/B3 na mesma arvore. Colei os valores medidos com as rotas das tres frentes presentes (`341/288/53/3dc3a81c…`). Se B1 ou B3 acrescentarem/removerem rota depois, o verificador re-mede (`ROUTE_AUTHORITY_INVENTORY_PRINT`/o diff do jest ja mostra) e cola.
2. **B1**: consumir `QuoteRequest.accountId`/`quotePickup({accountId})` em `resolveForQuote(accountId | null)` (S-13). O controller ja passa `accountId | null`.
3. **Envs do WhatsApp fora do `env.schema.ts`** (`MESSAGING_WHATSAPP_*`) e as do relogio (`STORE_CUSTOMER_ANONYMIZE_*`): lidas com default; entram no schema no PR que ligar `CUSTOMER_OTP_CHANNEL=whatsapp` em producao (parede externa BLK-META-001, plano §7) — e o adapter `messaging` em `FULL_CAPABILITY_REQUIRED_ADAPTERS` + `PUBLIC_CUSTOMER_LOGIN` de volta a `"true"` nos dois lugares (handoff dos menores da 1a, §2.4). `sms` continua sem fornecedor (cai em `noop`).
4. **`PRIVACY_NOTICE_VERSION`** (D8 "new PRIVACY_NOTICE_VERSION in the same PR"): a API aceita qualquer versao no formato; o TEXTO e a constante da versao sao da loja (Wave 3, `strings-account.ts`) — nao existe env/constante no servidor.
5. **Entrega do codigo e "fire-and-forget" apos gravar o desafio**: provedor caido → 202 e o cliente pede de novo. Metrica so em log (`customer_otp_not_sent`/`customer_otp_delivery_failed`); uma serie Prometheus fica para quando houver provedor real.
6. **`prisma format`** continua nao aplicado (1a); nada meu no schema.
7. A `it.todo` da B2 em `retention-policy.spec.ts` (linha ~1175) pode ser removida pelo verificador: o caso existe em `store-customer-account.service.spec.ts`.
