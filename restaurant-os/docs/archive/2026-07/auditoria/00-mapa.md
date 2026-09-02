# Fase 0 — Mapa do sistema

> Auditoria técnica sênior. Documento **somente leitura** — nenhum arquivo do produto foi alterado.
> Data: 2026-07-26 · Branch: `main` · Commit base: `6b466b96`
> **Aviso de estado**: a árvore de trabalho tem **82 arquivos modificados não commitados**. Toda evidência
> abaixo (arquivo:linha) refere-se ao estado do *working tree*, não ao último commit.

---

## 1. Stack real detectada

Baseado em manifestos e lockfile, não em suposição.

| Camada | Tecnologia | Versão | Evidência |
|---|---|---|---|
| Gerenciador de pacotes | **pnpm** (workspaces) | `11.9.0` (pinado por `packageManager` + SHA512) | [package.json:4](restaurant-os/package.json) |
| Runtime | **Node.js** | `22.23.1` (pinado em `engines`) | [package.json:6](restaurant-os/package.json) |
| Orquestrador de build | **Turborepo** | `2.10.0` | [package.json](restaurant-os/package.json), [turbo.json](restaurant-os/turbo.json) |
| Linguagem | **TypeScript** | `5.9.3` | raiz + todos os pacotes |
| Backend | **NestJS 11** sobre Express 5 | `@nestjs/core ^11.0.1` | [services/api/package.json](restaurant-os/services/api/package.json) |
| ORM | **Prisma 7** + adapter `pg` | `^7.8.0` | idem |
| Banco de dados | **PostgreSQL 16** (alpine) | `postgres:16-alpine` | [docker-compose.yml](restaurant-os/docker-compose.yml) |
| Cache / fila / pub-sub | **Redis 7** (`ioredis`) + **BullMQ** `^5.78.0` | `redis:7-alpine` | idem |
| Broker de eventos | **Kafka** via `kafkajs ^2.2.4` (patched) — **Redpanda** em produção/CI | imagem pinada por digest | [.github/workflows/ci.yml](.github/workflows/ci.yml), [deploy/railway/redpanda](restaurant-os/deploy/railway/redpanda) |
| WebSocket | **Socket.IO 4.8** + adapter Redis | namespace `/realtime` | [realtime.gateway.ts:78](restaurant-os/services/api/src/realtime/realtime.gateway.ts) |
| Auth | JWT (`@nestjs/jwt`), Passport-JWT, **Argon2** `^0.44.0`, **otplib** (TOTP/MFA), `zxcvbn-ts` (força de senha) | — | [services/api/package.json](restaurant-os/services/api/package.json) |
| Validação | `class-validator` + `class-transformer` (borda HTTP) e **Zod 4** (env + contratos) | — | idem |
| Observabilidade | **OpenTelemetry** (SDK node, OTLP proto, instrumentação http/express/pg) | `^0.220.0` | idem |
| IA | **`@anthropic-ai/sdk` ^0.107.0** | — | idem |
| Frontend | **React 19** + **Vite 7** + TanStack Query 5 + react-router-dom 7 + i18next 26 | — | [apps/web/package.json](restaurant-os/apps/web/package.json) |
| Frontend 3D/mapas | `three ^0.184` + `@react-three/fiber` + `@react-three/drei`; `leaflet`; Mapbox GL (via CDN/script no componente de entregas) | — | idem + [MapboxDeliveryMap.tsx](restaurant-os/apps/web/src/components/delivery/MapboxDeliveryMap.tsx) |
| Frontend PWA | `vite-plugin-pwa ^1.3.0` | — | idem |
| Infra de produção | **Railway** (7 serviços declarados) | — | [deploy/railway/](restaurant-os/deploy/railway) |
| Stack de observabilidade | Prometheus + Alertmanager + Grafana + Tempo + OTel Collector + Blackbox (compose próprio) | — | [deploy/observability/](restaurant-os/deploy/observability) |
| Hardening HTTP | `helmet ^8.2`, `compression`, `cookie-parser`, `@nestjs/throttler` (storage Redis) | — | [api.bootstrap.ts](restaurant-os/services/api/src/api.bootstrap.ts) |

**Overrides de segurança no lockfile** (indicam gestão ativa de CVE transitiva):
`body-parser 2.3.0`, `brace-expansion` (3 faixas), `esbuild ^0.28.1`, `form-data ^4.0.6`, `fast-uri 3.1.4`,
`hono 4.12.27`, `js-yaml 5.2.1`, `multer 2.2.0`, `ws 8.21.0` — [pnpm-workspace.yaml](restaurant-os/pnpm-workspace.yaml).

---

## 2. Arquitetura

**Classificação: monólito modular NestJS + workers dedicados + frontend SPA único.**
Não é microserviço (um único `AppModule` com 55 módulos importados, um único schema Prisma), mas
tem *event-sourcing parcial* (outbox transacional → Kafka, inbox idempotente, projeções com checkpoint)
e separação de processos por perfil de worker.

### 2.1 Processos em produção (7 serviços Railway)

| Serviço | Entrypoint | Papel |
|---|---|---|
| `api` | `node dist/main` → `bootstrapApi()` | HTTP + WebSocket |
| `worker` | `node dist/worker --profile=critical` | jobs da lane `critical` |
| `worker-outbound` | `--profile=outbound` | outbox relay, webhooks, sync de integração |
| `worker-analytics` | `--profile=analytics` | Sinapse/IA, carga operacional |
| `kafka-consumer` | `--profile=kafka-consumer` | consumo do inbox Kafka |
| `redpanda` | Dockerfile próprio | broker (TLS + SASL + ACL provados em CI) |
| `web` | build Vite estático | SPA |

### 2.2 Fluxo request → resposta (HTTP)

```
Cliente (SPA / app garçom / KDS / parceiro)
  │  cookie httpOnly de sessão  +  Authorization: Bearer  (ver Fase 1)
  ▼
Express (NestExpressApplication, rawBody:true — preserva corpo p/ HMAC de webhook)
  ├─ trust proxy (se TRUST_PROXY setado)                api.bootstrap.ts:34-37
  ├─ CORS (allowlist explícita, credentials:true)       api.bootstrap.ts:58-62
  ├─ setGlobalPrefix('api')                             api.bootstrap.ts:57
  ├─ helmet (HSTS 1a+subdomains, CSP restritiva,
  │          referrerPolicy: no-referrer)               api.bootstrap.ts:67-90
  ├─ compression()                                      api.bootstrap.ts:91
  └─ cookieParser()                                     api.bootstrap.ts:92
  ▼
GUARDS (ordem de registro em app.module.ts:125-128)
  ├─ 1. CsrfOriginGuard        [GLOBAL]  auth/guards/csrf-origin.guard.ts
  ├─ 2. ThrottlerGuard         [GLOBAL]  storage Redis (RedisThrottlerOptionsFactory)
  ├─ 3. JwtAuthGuard           [POR CONTROLLER — não global]  auth/guards/jwt-auth.guard.ts
  ├─ 4. PermissionGuard        [POR CONTROLLER]  + @RequirePermissions('x.y')
  ├─ 5. SuperAdminGuard        [rotas /platform/*]
  └─ 6. StepUpGuard            [rotas privilegiadas — MFA step-up]
  ▼
INTERCEPTORS (app.module.ts:130-134)
  ├─ HttpObservabilityInterceptor   (request-id, traceparent, métricas, log)
  ├─ HttpIdempotencyInterceptor     (Idempotency-Key em comandos autenticados)
  └─ PlatformActivityInterceptor    (stream de atividade p/ console super-admin)
  ▼
ValidationPipe GLOBAL  { whitelist: true, forbidNonWhitelisted: true, transform: true }
  ▼
Controller → Service → PrismaService (adapter pg)
  ├─ escrita: transação + OutboxEvent na MESMA transação
  └─ leitura: modelos + *StateView (projeções)
  ▼
Resposta JSON  (headers expostos: x-request-id, traceparent)

  ── assíncrono ──────────────────────────────────────────────
  OutboxEvent → OutboxRelay (worker-outbound) → Kafka/Redpanda
      → InboxMessage (kafka-consumer, dedup por chave) → efeitos registrados
      → RealtimeEffectPublisher (Redis pub/sub) → Socket.IO `/realtime` → clientes
```

> **Achado estrutural para a Fase 1**: não existe `APP_GUARD` de autenticação. Autenticação é
> *opt-in por controller*. Uma rota nova em um controller sem `@UseGuards(JwtAuthGuard, ...)` fica
> **pública por padrão**. 311 de 356 rotas têm guard de classe; as 13 sem guard estão listadas em §3.5.

### 2.3 Camadas do frontend

O SPA **não usa roteador para a área administrativa**. `App.tsx` faz *branching* por
`window.location.pathname` e a área administrativa inteira é uma única página com troca de seção por
estado (`activeSection`). `react-router-dom` só é usado dentro do subtree `/waiter`.

```
main.tsx → initTheme() → initI18n() → <Providers/> → <App/>
App.tsx (apps/web/src/app/App.tsx:44)
  ├─ recoveryCodes?        → RecoveryCodesPage
  ├─ /auth/set-password    → SetPasswordPage
  ├─ initializing          → RestaurantBootScreen
  ├─ !token || !user       → LoginPage
  ├─ /platform*            → PlatformAccountsPage      (lazy)
  ├─ /waiter*              → WaiterApp  (BrowserRouter) (lazy)
  ├─ /kds*                 → KdsKioskPage               (lazy)
  ├─ isWaiterOnly(user)    → redirect hard p/ /waiter/tables
  └─ default               → OperationalDashboard       (lazy)
                              └─ switch(activeSection) → 19 seções
```

---

## 3. Inventário de superfícies de entrada

### 3.1 API HTTP — **356 rotas** em **62 controllers**

Prefixo global `/api`. Contagem por controller (fonte: extração automática dos decoradores
`@Controller`/`@Get|@Post|@Put|@Patch|@Delete`):

| Controller | Rotas | Base path |
|---|---:|---|
| `brain/brain.controller.ts` | 21 | `/brain` |
| `delivery/delivery.controller.ts` | 19 | `/delivery` |
| `integrations/integrations.controller.ts` | 17 | `/integrations` |
| `documents/documents.controller.ts` | 16 | `/documents` |
| `core-ai/ai.controller.ts` | 15 | `/assistant` |
| `auth/auth.controller.ts` | 14 | `/auth` |
| `reports/reports.controller.ts` | 13 | `/reports` |
| `orders/orders.controller.ts` | 12 | `/orders` |
| `cash-registers/cash-registers.controller.ts` | 12 | `/cash-registers` |
| `table-sessions/table-sessions.controller.ts` | 11 | `/table-sessions` |
| `bills/bills.controller.ts` | 11 | `/bills` |
| `operational-alerts/operational-alerts.controller.ts` | 10 | `/operational-alerts` |
| `users/users.controller.ts` | 9 | `/users` |
| `reservations/reservations.controller.ts` | 9 | `/reservations` |
| `kitchen/kitchen.controller.ts` | 8 | `/kitchen` |
| `customers/customers.controller.ts` | 8 | `/customers` |
| `waitlist`, `products`, `commercial-platform`, `bar` | 7 cada | — |
| `webhook-endpoints`, `tables`, `procurement`, `tenants/platform`, `modifier-groups`, `floor-maps` | 6 cada | — |
| `stock`, `shifts`, `roles`, `partner-api`, `onboarding` | 5 cada | — |
| `settings`, `partner-applications`, `kitchen-stations`, `ingredients`, `categories`, `background-jobs-admin` | 4 cada | — |
| `payments`, `health`, `commercial`, `billing-platform` | 3 cada | — |
| `recipes`, `outbox-admin`, `operational-load`, `integrations-platform`, `integration-provider-webhook`, `idempotency-commands`, `forensics`, `branches` | 2 cada | — |
| `tenants`, `simulator`, `permissions`, `pagseguro-webhook`, `onboarding-platform`, `metrics`, `impact`, `background-jobs(health)`, `audit-logs`, `app` | 1 cada | — |

**Superfície de plataforma (super-admin, multi-tenant)** — `@Controller('platform...')`:
`platform/background-jobs`, `platform/outbox`, `platform/commercial`, `platform/tenants/:tenantId/commercial`,
`platform/tenants/:tenantId/integrations`, `platform/tenants/:tenantId/onboarding`, `platform` (billing + tenants).

**Superfície pública/parceiro**: `@Controller('v1')` — `partner-api`, autenticada por `X-API-Key`,
documentada em Swagger em `/api/openapi/v1` (+ `/api/openapi/v1.json`).

### 3.2 Webhooks **de entrada**

| Rota | Arquivo | Observação |
|---|---|---|
| `POST /api/payments/webhooks/...` | `payments/pagseguro-webhook.controller.ts` | PagSeguro |
| `/api/integrations/v1/providers/...` | `webhooks/integration-provider-webhook.controller.ts:24` | HMAC sobre `rawBody` |
| `/api/integrations/connections/...` | `webhooks/integration-provider-webhook.controller.ts:68` | — |

### 3.3 Webhooks **de saída**
`webhooks/webhook-endpoints.controller.ts` (CRUD de endpoints) + `webhook-delivery.service.ts` (1.090 LOC,
entrega assíncrona com retry) + modelos `WebhookEndpoint`/`WebhookSubscription`/`WebhookDelivery`.

### 3.4 Jobs agendados — **11 definições, 3 lanes**
Fonte: [background-jobs.types.ts:99-197](restaurant-os/services/api/src/background-jobs/background-jobs.types.ts)

| Job | Lane |
|---|---|
| `ProjectionCatchUp` | critical |
| `DeadlineScan` | critical |
| `OperationalAlertsScan` | critical |
| `OutboxRelay` | outbound |
| `WebhookDelivery` | outbound |
| `IntegrationSync` | outbound |
| `OperationalLoadCapture` | analytics |
| `SinapseOutcomeEvaluate` | analytics |
| `SinapsePatternRefresh` | analytics |
| `SinapseConsolidationRun` | analytics |
| `SinapseInitiativeScan` | analytics |

Infra de suporte: `BackgroundJobLease` (lease distribuído), `BackgroundJobWatermark`,
DLQ com resolução persistida (`BackgroundDeadLetterResolution*`, 4 modelos), redrive, observabilidade
dedicada (685 LOC).

### 3.5 Rotas **sem guard de classe** (candidatas a públicas — validar na Fase 1)

| Rota | Arquivo:linha | Proteção declarada no método |
|---|---|---|
| `GET /` | `app.controller.ts:8` | nenhuma |
| `POST /auth/password-reset/request` | `auth.controller.ts:57` | `@Throttle(3/60s)` + `no-store` |
| `POST /auth/account-action/complete` | `auth.controller.ts:64` | `@Throttle(5/60s)` |
| `POST /auth/login` | `auth.controller.ts:155` | `@Throttle(5/60s)` |
| `POST /auth/mfa/login/complete` | `auth.controller.ts:184` | `@Throttle(5/60s)` |
| `POST /auth/refresh` | `auth.controller.ts:304` | `@Throttle(30/60s)` |
| `POST /auth/logout` | `auth.controller.ts:322` | nenhuma |
| `GET /health` · `/health/ready` · `/health/operations/outbox` | `health.controller.ts:18,28,67` | nenhuma |
| `GET /health/background-jobs` | `background-jobs.controller.ts:10` | nenhuma |
| `GET /metrics` | `metrics.controller.ts:26` | `@SkipThrottle()` — **verificar token** |

### 3.6 WebSocket — namespace `/realtime`
[realtime.gateway.ts](restaurant-os/services/api/src/realtime/realtime.gateway.ts) (722 LOC).
Eventos aceitos do cliente: `table.join`, `table.leave`, `session.join`, `session.leave` (linhas 270/319/346/407).
Escala horizontal via `@socket.io/redis-adapter` (linha 663).

### 3.7 Uploads
Não há `multer` nas dependências diretas da API (só como *override* transitivo em
`pnpm-workspace.yaml`). **Nenhuma rota de upload de arquivo identificada** — confirmar na Fase 2.

### 3.8 CLIs e entrypoints operacionais
`db:preflight:onda2c` (3 modos), `db:preflight:onda3` (2), `deploy:preflight:{api,worker,consumer}`,
`retention` (data-retention CLI), `eval:ai:offline`, `reset:operational`, `seed:floor-demo`,
`postgres-backup.mjs {backup|drill|backup-and-drill}`.

---

## 4. Inventário de telas do frontend  *(base da Fase 5)*

### 4.1 Fora do shell autenticado

| # | Tela | Arquivo | Caminho / condição |
|---|---|---|---|
| 1 | Login (+ animações sucesso/falha) | [auth/LoginPage.tsx](restaurant-os/apps/web/src/auth/LoginPage.tsx) (620 LOC) | `!token` |
| 2 | Definir senha | [auth/SetPasswordPage.tsx](restaurant-os/apps/web/src/auth/SetPasswordPage.tsx) | `/auth/set-password` |
| 3 | Códigos de recuperação MFA | [auth/RecoveryCodesPage.tsx](restaurant-os/apps/web/src/auth/RecoveryCodesPage.tsx) | pós-enroll MFA |
| 4 | Step-up MFA (modal global) | [auth/MfaStepUpProvider.tsx](restaurant-os/apps/web/src/auth/MfaStepUpProvider.tsx) | interceptação 401/403 |
| 5 | Boot screen | [components/boot/RestaurantBootScreen.tsx](restaurant-os/apps/web/src/components/boot/RestaurantBootScreen.tsx) | `initializing` / Suspense |

### 4.2 Dashboard operacional — 19 seções
Todas montadas por `switch (activeSection)` em
[pages/OperationalDashboard.tsx:732-1034](restaurant-os/apps/web/src/pages/OperationalDashboard.tsx).

| # | Seção (`id`) | Grupo do rail | Componente raiz | LOC |
|---|---|---|---|---:|
| 6 | `overview` | Agora | `features/overview/OverviewSection.tsx` | 1.224 |
| 7 | `floor` | Agora | `features/floor/FloorSection.tsx` → `SalonView` (3.927) + `FloorMapCanvas` (5.450) + `SalonLiveScene` (1.330) | — |
| 8 | `kitchen` | Agora | `kds/KdsSection.tsx` (kind=kitchen) → `KdsBoard` (1.546) | — |
| 9 | `bar` | Agora | `kds/KdsSection.tsx` (kind=bar) | — |
| 10 | `alerts` | Agora | `components/alerts/AlertsCenter.tsx` | 1.201 |
| 11 | `delivery` | Agora | `components/delivery/RoutesDeliveries.tsx` + `MapboxDeliveryMap` (851) + `CourierOperationsModal` (869) | 1.892 |
| 12 | `tables` | Atender | `features/operations/TablesSection.tsx` | 412 |
| 13 | `orders` | Atender | `components/orders/OrdersCenter.tsx` + `OrderDetailPanel` + `NewOrderIntakeModal` | 322 |
| 14 | `billing` | Atender | `components/billing/BillingCenter.tsx` + `BillDetailPanel` + `BillSplitPanel` | 390 |
| 15 | `customers` | Atender | `components/customers/CustomersCenter.tsx` | 690 |
| 16 | `reservations` | Atender | `components/reservations/ReservationsCenter.tsx` | 1.946 |
| 17 | `cash` | Gerir | `components/cash/CashCenter.tsx` + `CashDialogs` | 1.506 |
| 18 | `menu` | Gerir | `components/menu/MenuCenter.tsx` | 501 |
| 19 | `inventory` | Gerir | `components/inventory/InventoryCenter.tsx` + `InventoryDialogs` | 1.493 |
| 20 | `reports` | Gerir | `components/reports/ReportsCenter.tsx` | 1.406 |
| 21 | `integrations` | Evoluir | `components/integrations/IntegrationCenter.tsx` + `WebhookDeliveryPortal` + `PartnerApplicationManager` | 1.551 |
| 22 | `onboarding` | Evoluir | `components/onboarding/OnboardingChecklist.tsx` | 498 |
| 23 | `ai` | Evoluir | `components/brain/BrainCenter.tsx` → `BrainDashboard` (2.621) + `CerebroImersivo` (2.047) + `BrainChat` | 545 |
| 24 | `settings` | Evoluir | `components/settings/SettingsCenter.tsx` | 418 |

### 4.3 Sub-telas (abas) — contam como telas na Fase 5

| Seção | Abas | Fonte |
|---|---|---|
| `reports` | `overview`, `impact`, `reconciliation`, `consistency`, `payments`, `products`, `cash`, `tables`, `production`, `inventory`, `customers`, `reservations` — **12** | [ReportsCenter.tsx:47-75](restaurant-os/apps/web/src/components/reports/ReportsCenter.tsx) |
| `ai` | `now`, `forecast`, `memory`, `autonomy`, `health`, `audit` — **6** | [BrainDashboard.tsx:98-104](restaurant-os/apps/web/src/components/brain/BrainDashboard.tsx) |
| `inventory` | `ingredients`, `movements`, `suppliers`, `purchases` — **4** | [InventoryCenter.tsx:55](restaurant-os/apps/web/src/components/inventory/InventoryCenter.tsx) |
| `cash` | `current`, `history`, `shifts` — **3** | [CashCenter.tsx:54](restaurant-os/apps/web/src/components/cash/CashCenter.tsx) |
| `menu` | `products`, `modifiers`, `stations` — **3** | [MenuCenter.tsx:284-312](restaurant-os/apps/web/src/components/menu/MenuCenter.tsx) |
| `settings` | segurança pessoal, usuários, assinatura, personalização, regionalização, delivery, papéis — **≥7** | [SettingsCenter.tsx](restaurant-os/apps/web/src/components/settings/SettingsCenter.tsx) |

### 4.4 App do garçom `/waiter` (roteado, PWA)

| # | Rota | Arquivo | LOC |
|---|---|---|---:|
| 25 | `/waiter/tables` | `waiter/routes/WaiterTables.tsx` | 471 |
| 26 | `/waiter/tables/:tableId` | `waiter/routes/WaiterTableDetail.tsx` | 1.532 |
| 27 | `/waiter/tables/:tableId/order` | `waiter/routes/WaiterOrder.tsx` | 974 |
| 28 | `/waiter/tables/:tableId/checkout` | `waiter/routes/WaiterCheckout.tsx` | 1.276 |
| 29 | `/waiter/orders` | `waiter/routes/WaiterOrders.tsx` | 300 |
| — | shell + fila offline | `WaiterShell.tsx` (384), `offline-queue.ts`, `ModifierSheet.tsx` | — |

### 4.5 KDS quiosque `/kds`

| # | Tela | Arquivo |
|---|---|---|
| 30 | KDS quiosque (`?queue=kitchen\|bar`, `?station=`) | `kds/KdsKioskPage.tsx` |
| 31 | Visão "passe" | `kds/KdsPassView.tsx` |
| 32 | Histórico KDS | `kds/KdsHistory.tsx` |

### 4.6 Plataforma `/platform` (super-admin)

| # | Tela | Arquivo |
|---|---|---|
| 33 | Contas / tenants | `pages/PlatformAccountsPage.tsx` (1.520) — abas: `summary`, `plan`, `onboarding`, `integrations`, `data-health`, `impact` |
| 34 | Universo da plataforma | `pages/PlatformUniverse.tsx` (539) |
| 35 | Painel de DLQ de jobs | `components/platform/BackgroundJobsDeadLetterPanel.tsx` (477) |
| 36 | Painéis de tenant | `components/platform/PlatformTenantPanels.tsx` (420) |

### 4.7 Sobreposições globais (modais/drawers com peso de tela)

| # | Componente | LOC |
|---|---|---:|
| 37 | `table-action/TableOperationModal.tsx` (workspace PDV) | 2.214 |
| 38 | `table-action/TableActionDrawer.tsx` | 1.547 |
| 39 | `table-action/PaymentPanel.tsx` | 1.125 |
| 40 | `table-action/OrderComposer.tsx` | 566 |
| 41 | `layout/CommandPalette.tsx` | 601 |
| 42 | `components/admin/AdminCenter.tsx` | 829 |
| 43 | `components/impact/ImpactCockpit.tsx` | 327 |
| 44 | `components/commercial/SubscriptionPanel.tsx` | 255 |

> **Total para a Fase 5: ~44 superfícies de tela + ~35 abas = ~79 unidades avaliáveis.**
> A Fase 5 deve processar em lotes de 10.

---

## 5. Modelo de dados

**121 modelos Prisma** e **57 enums** em [schema.prisma](restaurant-os/services/api/prisma/schema.prisma)
(3.620 linhas), **85 migrations** aplicadas.

### 5.1 Agrupamento por domínio

| Domínio | Modelos |
|---|---|
| **Multi-tenant / identidade** | `Tenant`, `Branch`, `BranchSettings`, `User`, `Role`, `Permission`, `UserRole`, `RolePermission`, `RefreshToken`, `AccountActionToken` |
| **MFA** | `MultiFactorCredential`, `MfaEnrollment`, `MfaRecoveryCode`, `MfaLoginChallenge` |
| **Salão** | `FloorMap`, `FloorArea`, `FloorObject`, `RestaurantTable`, `TableStatusHistory`, `TableSession`, `TableSessionEvent` |
| **CRM** | `Customer`, `CustomerNote`, `Reservation`, `WaitlistEntry` |
| **Cardápio** | `Category`, `KitchenStation`, `Product`, `ProductComponent`, `ModifierGroup`, `Modifier`, `ProductModifierGroup`, `MenuVersion`, `MenuVersionProduct` |
| **Pedido/produção** | `Order`, `OrderItem`, `OrderItemModifier`, `KitchenTicket`, `KitchenTicketItem` |
| **Financeiro** | `Bill`, `BillItem`, `BillSplit`, `BillSplitItem`, `PaymentCharge`, `ExternalPaymentRecord`, `PaymentReversal`, `CashRegister`, `CashMethodReconciliation`, `CashMovement`, `Shift` |
| **Estoque/compras** | `Ingredient`, `Recipe`, `RecipeItem`, `StockMovement`, `Supplier`, `PurchaseOrder`, `PurchaseOrderItem`, `WasteRecord` |
| **Delivery** | `Courier`, `DeliveryOrder` |
| **IA (Sinapse)** | `AiInsight`, `AiRecommendation`, `AiActionExecution`, `AiForecast`, `AiPromptLog`, `AiDecisionLog`, `AiFeedback`, `AiInterventionExposure` |
| **Alertas/notificação** | `OperationalAlert`, `Notification`, `OperationalDeadline` |
| **Event sourcing** | `EventStoreEntry`, `ProjectionCheckpoint`, `OutboxEvent`, `OutboxPublisherQuarantine`, `InboxMessage`, `KafkaInboxAttempt`, `IdempotencyKey` |
| **Projeções (read models)** | `OrderStateView`, `OrderItemStateView`, `BillStateView`, `TableSessionStateView`, `CashRegisterStateView` |
| **Jobs** | `BackgroundJobLease`, `BackgroundJobWatermark`, `BackgroundDeadLetterResolution{,Item,Repair,RepairItem}` |
| **Comercial/SaaS** | `Plan`, `PlanVersion`, `PlanEntitlement`, `TenantSubscription`, `SubscriptionOverride`, `BillingInvoice`, `BillingPayment`, `BillingEventReceipt`, `UsageEvent`, `UsageBucket`, `UsageReservation` |
| **Integrações/fiscal** | `IntegrationConnection`, `IntegrationSyncCursor`, `IntegrationSyncRun`, `IntegrationExternalRecord`, `IntegrationMapping`, `IntegrationReconciliationIssue`, `IntegrationReconciliationAssessment`, `IntegrationWebhookReceipt`, `FiscalDocumentMirror` |
| **Onboarding** | `OnboardingRun`, `OnboardingStep` |
| **Parceiros** | `PartnerApplication`, `ApiCredential`, `WebhookEndpoint`, `WebhookSubscription`, `WebhookDelivery` |
| **Compliance/observabilidade** | `AuditLog`, `DataRetentionHold`, `DataRetentionRun`, `ImpactMetricRollup`, `OperationalMetricSnapshot` |

### 5.2 Eixo de isolamento
Raiz `Tenant` → `Branch` → quase todo o resto. Existem **dois checks de CI dedicados**:
`check:tenant-isolation` e `check:tenant-query-scoping` (com *baseline ratchet* em
`scripts/baselines/`). Isso indica que o isolamento é conhecido como risco e monitorado — a Fase 1
deve validar se o ratchet ainda tem exceções abertas.

---

## 6. Tamanho e concentração

### 6.1 LOC

| Área | Arquivos | LOC |
|---|---:|---:|
| `services/api/src` (produção) | 487 | **91.287** |
| `services/api/src` (`*.spec.ts`) | 251 | **44.399** |
| `apps/web/src` (`.ts`/`.tsx`) | 246 | **109.277** |
| `apps/web/src` (`.css`) | — | **67.389** |
| `services/api/prisma/schema.prisma` | 1 | 3.620 |
| **Total aproximado (produção + teste)** | — | **~316.000** |

> **Sinal**: 67 mil linhas de CSS para 109 mil de TSX é uma razão altíssima (0,62 CSS por TS).
> Forte indício de CSS acumulado por camadas de redesign. Item obrigatório da Fase 5.

### 6.2 LOC por módulo da API (produção / teste)

```
core-ai            16.599 /  8.042      inventory        2.377 /   249
integrations        7.233 /  3.737      operational-alerts 2.284 / 1.164
background-jobs     5.078 /  5.007      webhooks         2.165 / 1.440
domain-events       4.787 /  4.111      data-retention   2.122 /   403
orders              3.611 /  1.329      table-sessions   2.093 /   870
bills               2.964 /  1.310      partner-api      1.941 /   950
database            2.884 /  2.222      config           1.897 / 1.018
delivery            2.674 /    176 ⚠    cash-registers   1.686 /   587
auth                2.638 /  1.650      impact           1.681 /   595
commercial          2.434 /  2.615      reports          1.633 /     0 ⚠
```

**Módulos de produção com ZERO teste** (⚠ para a Fase 6):
`reports` (1.633), `reservations` (731), `documents` (728), `customers` (634),
`tenants` (498), `waitlist` (486), `roles` (417), `settings` (366),
`kitchen-stations` (284), `audit` (162), `bar` (95), `branches` (87).
Total sem cobertura: **~6.100 LOC de produção**, incluindo papéis/permissões e configurações.

### 6.3 Arquivos > 500 linhas

**Backend (39 arquivos)** — top 12:

| LOC | Arquivo |
|---:|---|
| 2.385 | `bills/bills.service.ts` |
| 2.171 | `orders/orders.service.ts` |
| 2.155 | `background-jobs/background-jobs.service.ts` |
| 1.899 | `integrations/integration-sync.service.ts` |
| 1.752 | `core-ai/actions/action.service.ts` |
| 1.746 | `table-sessions/table-sessions.service.ts` |
| 1.744 | `delivery/delivery.service.ts` |
| 1.724 | `integrations/integration-reconciliation.service.ts` |
| 1.280 | `cash-registers/cash-registers.service.ts` |
| 1.200 | `database/onda3-schema-preflight.ts` |
| 1.169 | `core-ai/chat/assistant-chat.service.ts` |
| 1.168 | `kitchen/kitchen.service.ts` |

**Frontend (top 12)**:

| LOC | Arquivo |
|---:|---|
| 6.341 | `apps/web/src/lib/api.ts` (**280 exports** — cliente HTTP monolítico) |
| 5.450 | `components/floor-map/FloorMapCanvas.tsx` |
| 3.927 | `components/floor-map/SalonView.tsx` |
| 2.621 | `components/brain/BrainDashboard.tsx` |
| 2.214 | `components/table-action/TableOperationModal.tsx` |
| 2.047 | `components/brain/CerebroImersivo.tsx` |
| 1.946 | `components/reservations/ReservationsCenter.tsx` |
| 1.935 | `components/layout/AppShell.tsx` |
| 1.892 | `components/delivery/RoutesDeliveries.tsx` |
| 1.551 | `components/integrations/IntegrationCenter.tsx` |
| 1.547 | `components/table-action/TableActionDrawer.tsx` |
| 1.546 | `kds/KdsBoard.tsx` |

### 6.4 Top 20 arquivos por número de commits

| Commits | Arquivo |
|---:|---|
| 70 | `apps/web/src/styles.css` |
| 58 | `apps/web/src/lib/api.ts` |
| 45 | `apps/web/src/pages/OperationalDashboard.tsx` |
| 30 | `services/api/src/app.module.ts` |
| 30 | `services/api/prisma/schema.prisma` |
| 30 | `apps/web/tsconfig.tsbuildinfo` ⚠ *(artefato de build versionado)* |
| 30 | `apps/web/src/components/layout/AppShell.tsx` |
| 29 | `services/api/src/config/env.schema.ts` |
| 26 | `services/api/src/bills/bills.service.ts` |
| 25 | `pnpm-lock.yaml` |
| 23 | `services/api/src/orders/orders.service.ts` |
| 23 | `services/api/.env.example` |
| 20 | `apps/web/src/components/table-action/TableActionDrawer.tsx` |
| 19 | `apps/web/src/pages/PlatformAccountsPage.tsx` |
| 19 | `apps/web/src/components/floor-map/FloorMapCanvas.tsx` |
| 18 | `apps/web/src/components/floor-map/SalonView.tsx` |
| 17 | `services/api/package.json` |
| 16 | `services/api/src/table-sessions/table-sessions.service.ts` |
| 16 | `services/api/src/kitchen/kitchen.service.ts` |
| 16 | `apps/web/src/pages/platform-accounts.css` |

**Leitura**: os 3 arquivos mais mexidos do repositório são também 3 dos maiores
(`styles.css`, `api.ts`, `OperationalDashboard.tsx`). Alta churn × alto tamanho = ponto de
fragilidade estrutural. `tsconfig.tsbuildinfo` versionado é ruído puro (ver Fase 6).

### 6.5 CI (o que realmente roda)

`.github/workflows/ci.yml` na **raiz do repositório** (o `restaurant-os/.github/workflows/ci.yml` é
duplicata inerte — não está no caminho de gatilho do GitHub Actions). O pipeline é notavelmente
completo: 24 etapas incluindo contratos de isolamento multi-tenant, ratchet de escopo por tenant,
compatibilidade MFA, evals offline de IA, contrato de deploy Railway, prova de broker Redpanda com
TLS/SASL/ACL, validação da stack de observabilidade, lint, typecheck, testes de contrato de frontend,
build, orçamentos de bundle/segurança/acessibilidade, preflight de migração, prova de outbox via
Kafka real, prova de API+worker separados via Redis, prova de resolução de DLQ, testes unitários,
de integração e e2e em schema descartável.

---

## 7. Zonas de incerteza

Pontos onde a intenção do código **não** ficou clara nesta fase. Cada um vira pergunta explícita
nas fases seguintes.

| # | Zona | O que não ficou claro |
|---|---|---|
| Z1 | **`apps/admin` e `apps/bar`** | São scaffolds padrão do Vite (`App.tsx`+`App.css`+`main.tsx`, nada mais), mas estão no workspace `apps/*`, têm `dist/` gerado e dependências pesadas próprias (konva, react-konva, zustand, react-hook-form, date-fns). Não aparecem em `deploy/railway/`. **São código morto ou trabalho futuro parado?** Se mortos, custam tempo de CI e `pnpm install`. |
| Z2 | **`packages/ai`, `packages/domain`, `packages/map-engine`, `packages/ui`, `packages/utils`** | Diretórios **completamente vazios**, mas capturados por `packages/*` no `pnpm-workspace.yaml`. Intenção arquitetural nunca executada, ou resíduo de refatoração? |
| Z3 | **`restaurant-os/src/` e `restaurant-os/infra/`** | Vazios. Mesma pergunta. |
| Z4 | **CI duplicado** | `restaurant-os/.github/workflows/ci.yml` existe além do da raiz. Se o GitHub só lê o da raiz, o aninhado é um contrato falso que pode induzir alguém a editar o arquivo errado. |
| Z5 | **`/metrics` sem guard de classe e com `@SkipThrottle()`** | Existe `deploy/observability/secrets/metrics-token.dev`, sugerindo auth por token dentro do handler. Precisa confirmação (Fase 1). |
| Z6 | **`GET /` (`app.controller.ts`)** | Handler `getHello` sem guard. Endpoint de demonstração esquecido do scaffold Nest? |
| Z7 | **Modelos `Ai*` vs. módulo `core-ai`** | O `core-ai` tem 16.599 LOC — o maior módulo do sistema. Não ficou claro quanto dele grava nos modelos `AiInsight`/`AiRecommendation`/`AiForecast` e quanto é computado em memória a cada request. Impacta Fase 3 (performance) e Fase 4 (custo de chamada externa à Anthropic dentro do request). |
| Z8 | **Camada de projeção (`*StateView`)** | Coexistem escrita CRUD direta nos modelos canônicos e projeções por evento. Não ficou claro qual é a fonte de verdade em cada leitura — risco de divergência silenciosa. |
| Z9 | **CSS: 67k linhas** | Há `styles.css`, `design-system.css`, `design-system/v2/design-100.css`, `design-system/v2/tokens.css`, `theme-ember.css`, `theme-command.css`, `floor-v2.css`, `kds.css`, `admin.css`, `alerts.css`, `settings.css`, `reports.css`, `customers.css`, `login.css`, `mfa.css`, `documents.print.css`, `platform-accounts.css`, `operations-shell-v2.css`, `sinapse-command-center.css`… Não ficou claro qual é a camada canônica nem a ordem de precedência real (há registro histórico de "pins não-layered" vencendo tokens). |
| Z10 | ~~**Frontend sem roteador na área admin**~~ — **CORRIGIDO na Fase 5** | Registro original: "as 19 seções não têm URL". **Errado.** Existe roteamento próprio (sem `react-router`) em [lib/dashboard-route.js](restaurant-os/apps/web/src/lib/dashboard-route.js): `parseDashboardRoute()` resolve `/app/<seção>` e sub-rota de relatório, e `OperationalDashboard` usa `pushState`/`replaceState` ([:241,299,455-463](restaurant-os/apps/web/src/pages/OperationalDashboard.tsx)). Deep-link e botão voltar funcionam. O que resta é o formato do §4 deste mapa, que lista as seções como "sem rota" — leia-as como `/app/<id>`. |
| Z11 | **`apps/web/tsconfig.tsbuildinfo` versionado** | Artefato de build incremental com 30 commits. Provavelmente esquecido no `.gitignore` (que já ignora `*.tsbuildinfo`, mas o arquivo já está *tracked*). |
| Z12 | **Logs de boot no repositório** | 10 arquivos `api-boot*.log` (até 135 KB) na raiz do repo e mais 14 em `restaurant-os/`. Estão gitignorados (`*.log`) e não rastreados, mas ocupam disco e um deles tem 3 MB. Podem conter dados sensíveis — verificar na Fase 2. |

---

## 8. Estado geral após reconhecimento (impressão preliminar, sem julgamento)

O sistema é **muito maior e muito mais maduro do que a média** para um produto único: 356 rotas,
121 modelos, 85 migrations, event sourcing parcial com outbox/inbox, workers segregados por lane,
MFA com step-up, stack de observabilidade completa versionada, e um pipeline de CI com provas de
infraestrutura real (Kafka, Redis, Postgres descartável).

Os riscos preliminares que a reconhecimento já sugere — e que as próximas fases precisam confirmar
com evidência:

1. **Autenticação opt-in por controller** (sem `APP_GUARD` de JWT) — um erro de omissão vira rota pública.
2. **Concentração extrema** em poucos arquivos gigantes com churn alto (`api.ts` 6.341 LOC/58 commits;
   `styles.css` 70 commits; `bills.service.ts` 2.385 LOC).
3. **~6.100 LOC de produção sem nenhum teste**, incluindo `roles` e `settings` — exatamente as áreas
   onde falha de autorização é mais cara.
4. **67 mil linhas de CSS** sem camada canônica evidente.
5. **Código morto no workspace** (2 apps scaffold + 5 pacotes vazios) inflando install e CI.

---

*Próxima fase: `01-authz.md` — autenticação, autorização e sessão.*
