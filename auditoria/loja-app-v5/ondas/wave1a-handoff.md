# Wave 1a — handoff: schema, migrations, catalog keys (Loja App v5)

Escrito em 29/09/2026 pelo agente da Wave 1a. Raiz do monorepo: `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os` (caminhos relativos a ela). Branch `feat/loja-app-v5`. Nada foi commitado nem adicionado ao índice (regra 5): tudo está no working tree, ao lado dos arquivos da Wave 0 (`apps/menu/**`, `scripts/check-public-store-isolation.mjs`, `payment-rail-freeze.spec.ts`, marcadores em `public-order.service.ts`/`public-store.controller.ts`/`payment-intent.ts`, `../.gitattributes`), que eu NÃO toquei.

Plano de referência: `scratchpad/phase1/09-plan-v1.md` §3.1 (integral), §6 "Wave 1a", D7/D10/D26/D29, §7 W6.

## 0. Resumo em uma tela

- `schema.prisma`: 640 linhas acrescentadas, 0 removidas (o `prisma format` foi deliberadamente NÃO aplicado: ele reformata o arquivo inteiro — 284 linhas de churn de alinhamento em modelos alheios — então validei com `prisma validate` apenas). 11 modelos novos, 9 modelos existentes com colunas novas, todos com doc-comment pt-BR explicando default e porquê.
- 7 pastas de migration, SQL à mão, na ordem lexicográfica exigida, sem colisão com as três `20260928140000`. `prisma migrate diff --from-migrations --to-schema` contra shadow DB limpo: **zero diff atribuível a esta wave** (só a deriva pré-existente do repositório — ver §5.1). A suíte de integração aplica as 285 migrations num banco descartável (ver §5).
- `tenant-isolation.contract.json` → **version 15**, 188 modelos classificados, 85 relações críticas compostas, 163 constraints validadas por migration.
- `retention-policy.ts` → `RETENTION_POLICY_VERSION = '2026-09-29.v15'`, 5 recursos novos, 4 declarações em `PERSONAL_DATA_MODELS`; `tenant-offboarding-plan.ts` + `tenant-lifecycle.service.ts` ganharam as decisões/escritas correspondentes (a asserção de módulo exige — §4.4); inventário LGPD atualizado.
- `release-capabilities.ts`: `PUBLIC_CUSTOMER_LOGIN` e `PUBLIC_TABLE` (safeDefault false, cascata de `PUBLIC_STOREFRONT`), regra de resolução do login = captcha ATIVO ∧ `CUSTOMER_OTP_CHANNEL ∈ {whatsapp, sms}` ∧ `MESSAGING_PROVIDER_SECRET_REF` `sealed:|scoped:`; `env.schema.ts` com as 5 envs novas + superRefine; inventário Railway (5 serviços), `.env.example`, `build-identity.ts`, perfis beta/sandbox, manifestos de release, mapas do `apps/web` — todos em paridade (os specs de paridade cobram).
- Restore drill: `pointsBalance`, `deltaPoints`, `publicRatingSum/Count` entraram à mão em `scripts/lib/financial-fingerprint.mjs` (`MONEY_EQUIVALENT_COLUMNS` + `FINANCIAL_TABLES`), com a catraca ensinada a vê-los sem deixar de acusá-los quando somem; docs de recuperação com os números MEDIDOS (48 tabelas / 123 colunas).
- Gates (tails em §5): typecheck ✅, unit (config/data-retention/tenants/auth/antifraud: 56 suites, 1016 testes) ✅, unit COMPLETA (ver §5.4), `check:tenant-isolation` ✅, `check:recovery-coverage` ✅, `check:recovery-contract` 789/789 ✅, `check-release-capability-inventory` 19/5 ✅, `check:tenant-query-scoping` ✅, `check:deploy-contract` ✅, `migrate diff` ✅, `test:integration` (ver §5.5).

## 1. Arquivos criados

| Arquivo | O que é |
|---|---|
| `services/api/prisma/migrations/20260929100000_loja_app_v5_vitrine/migration.sql` | colunas em Tenant, Branch, BranchSettings (29 colunas + 13 CHECKs), Category, Product (+ `Product_tenantId_id_key`), ModifierGroup, Modifier, Coupon (+ índice parcial `Coupon_one_welcome_per_branch_key`), Courier |
| `.../20260929110000_vitrine_banners_e_stories/migration.sql` | `StorefrontBanner`, `StorefrontStory` |
| `.../20260929120000_conta_do_cliente/migration.sql` | `StoreCustomerAccount`, `StoreCustomerOtp`, `StoreCustomerSession`, `StoreCustomerAddress`; `Coupon.storeCustomerAccountId` + FK; `PublicOrderTicket.storeCustomerAccountId` + FK + índice |
| `.../20260929130000_avaliacao_do_pedido/migration.sql` | `StoreOrderReview` (FK CASCADE para o ticket) |
| `.../20260929140000_clube_de_pontos/migration.sql` | `LoyaltyProgram`, `LoyaltyReward`, `LoyaltyLedgerEntry` (+ índice parcial `LoyaltyLedgerEntry_one_per_ticket_kind_key`); cabeçalho declara os money-equivalentes e o drill |
| `.../20260929150000_mesa_por_qr/migration.sql` | `TableQrToken`; `PublicOrderTicket.tableId`/`tableQrTokenHash` + 2 CHECKs |
| `.../20260929160000_indice_telefone_do_ticket/migration.sql` | `CREATE INDEX CONCURRENTLY "PublicOrderTicket_tenantId_branchId_customerPhone_status_idx"` SEM BEGIN/COMMIT (precedente `20260714003100`) |

Todos os sete com EOL LF (verificado: 0 `\r`). A pasta de migrations já está pinada `text eol=lf` em `../.gitattributes:6` — nada a pedir à Wave 0.

## 2. Arquivos modificados (todos os meus)

- `services/api/prisma/schema.prisma` — §3.
- `services/api/prisma/tenant-isolation.contract.json` — v15; classes; 8 `criticalRelations` novas; 16 `requiredValidatedConstraints` novas. (Efeito colateral: reescrevi com `JSON.stringify(…, null, 2)`, que expandiu 11 arrays `fields`/`references` que outros agentes tinham deixado inline — só formatação, sem mudança semântica.)
- `services/api/src/data-retention/retention-policy.ts`, `retention-policy.spec.ts`, `tenant-offboarding-plan.ts`, `tenant-offboarding-plan.spec.ts` — §4.
- `services/api/src/tenants/tenant-lifecycle.service.ts` — as escritas da anonimização de conta para os 4 modelos pessoais novos (§4.4).
- `services/api/src/config/release-capabilities.ts`, `release-capabilities.spec.ts`, `env.schema.ts`, `build-identity.ts`, `release-capability.guard.ts`, `production-deploy-preflight.spec.ts`, `rel-sha-001-release-identity.spec.ts` — §4.5/§4.6.
- `services/api/.env.example` — `PUBLIC_CUSTOMER_LOGIN=false`, `PUBLIC_TABLE=false` (bloco das capacidades) e o bloco "Login do cliente da loja publica" (`CUSTOMER_OTP_CHANNEL=noop`, `CUSTOMER_OTP_DAILY_BUDGET=500`, `CUSTOMER_SESSION_DAYS=90`, `PUBLIC_STORE_IP_HASH_SALT=""`, `# MESSAGING_PROVIDER_SECRET_REF=…` comentada como a do MAIL).
- `deploy/railway/capability-inventory.json` — as duas chaves nos 5 serviços. `scripts/check-release-capability-inventory.mjs` NÃO precisou de código: ele deriva a lista de serviços dos `railway.json` e lê o catálogo do fonte; o que "entra na mesma mudança" é o JSON.
- `scripts/tests/release-capability-inventory.test.mjs` — `17 capacidades` → `19 capacidades`.
- `scripts/lib/release-candidate.mjs` — `BETA_PROFILE` (+2 `"false"`, com comentário W2/W3/W6/W8) e `FULL_CAPABILITY_SANDBOX_CAPABILITIES` (+2 `"true"`).
- `docs/releases/rel-00-beta-candidate.json` (`betaProfile`), `docs/releases/rel-01-rehearsal.template.json` (`featureFlags`), `docs/releases/full-capability-sandbox.json` — as duas chaves (o `canonicalCapabilityKeyProblems` exige igualdade exata com o catálogo).
- `apps/web/src/lib/effective-feature-flags.js` (mapa fechado + `booleanReleaseKeys`) e `.d.ts` — exigido por `release-capability-catalog.spec.ts` ("mantem .env.example e os dois mapas web em paridade com o backend"). Edição aditiva de 2 chaves; a Wave 4 (aba admin) herda o tipo.
- `scripts/lib/financial-fingerprint.mjs`, `scripts/tests/financial-fingerprint.test.mjs` — §4.7.
- `docs/lgpd-inventario-dados-pessoais.md` (seção 1.5 nova + versão v15), `docs/recuperacao-rpo-rto.md`, `docs/backup-e-restore.md` (contagens medidas).

## 3. Referência do schema para a Wave 1b (nomes finais)

Convenções: `DateTime` = `TIMESTAMP(3)`; `String @db.VarChar(n)`/`@db.Char(64)`; vocabulário fechado = `String` + CHECK no SQL (sem enum); todo modelo branch-scoped tem `@@unique([tenantId, branchId, id])`; FKs compostas com `map:` = nome da constraint no SQL.

### 3.1 Colunas novas em modelos existentes

| Modelo | Campo Prisma | Tipo / default | CHECK (nome) |
|---|---|---|---|
| `Tenant` | `publicNetworkName` | `String? @db.VarChar(48)` | — |
| `Branch` | `publicStoreLabel`, `publicStoreTagline` | `String? @db.VarChar(24)`, `String? @db.VarChar(48)` | — |
| `BranchSettings` | `publicHomeVariant` | `String @default("CAPA")` | `IN ('CAPA','PROMO')` |
| | `publicProductVariant` | `String @default("PAGE")` | `IN ('PAGE','SHEET')` |
| | `publicCheckoutVariant` | `String @default("SINGLE")` | `IN ('SINGLE','STEPS')` |
| | `publicShowRating` | `Boolean @default(false)` | |
| | `publicRatingMinReviews` | `Int @default(10)` | 1..1000 |
| | `publicRatingSum`, `publicRatingCount` | `Int @default(0)` | `>= 0` (money-equivalentes, no drill) |
| | `publicShowDistance` | `Boolean @default(false)` | |
| | `publicShowBranchSwitcher` | `Boolean @default(true)` | |
| | `publicNewBadgeDays` | `Int @default(14)` | 0..90 |
| | `publicUpsellProductIds` | `String[] @default([])` | |
| | `publicOrderAcceptsTable` | `Boolean @default(false)` | |
| | `publicDeliveryExtraMinutes` | `Int @default(15)` | 0..120 |
| | `publicScheduleEnabled` | `Boolean @default(true)` | |
| | `publicScheduleMinLeadMinutes` | `Int @default(30)` | 10..240 |
| | `publicScheduleMaxDays` | `Int @default(7)` | 1..14 |
| | `publicScheduleSlotMinutes` | `Int @default(30)` | `IN (15,30,60)` |
| | `publicScheduleSlotCapacity` | `Int @default(0)` | 0..500 |
| | `publicTrackingShowsItems` | `Boolean @default(true)` | |
| | `publicTrackingShowsCourier`, `publicTrackingShowsMap` | `Boolean @default(false)` | |
| | `publicTrackingMapMonthlyCap` | `Int @default(2000)` | 0..100000 |
| | `publicReviewsEnabled` | `Boolean @default(false)` | |
| | `publicReviewWindowDays` | `Int @default(7)` | 1..30 |
| | `publicCustomerLoginEnabled` | `Boolean @default(false)` | |
| | `publicOtpHourlyCap` | `Int @default(30)` | 1..500 |
| | `publicContactViaWhatsApp` | `Boolean @default(false)` | |
| | `publicOrderAcceptsDebitOnDelivery` | `Boolean @default(true)` | |
| `Category` | `publicNote` | `String? @db.VarChar(160)` | |
| `Product` | `tags` | `String[] @default([])` | |
| | `builderKind` | `String @default("NONE")` | `IN ('NONE','HALF_AND_HALF')` |
| | `@@unique([tenantId, id])` | (alvo da FK de `LoyaltyReward`) | |
| | `loyaltyRewards LoyaltyReward[]` | relação inversa | |
| `ModifierGroup` | `pricingMode` | `String @default("ADDITIVE")` | `IN ('ADDITIVE','MAX_OF_SELECTED')` |
| `Modifier` | `imageUrl` | `String? @db.VarChar(500)` | |
| `Coupon` | `isPublic`, `isWelcome`, `firstOrderOnly` | `Boolean @default(false)` | índice parcial único `Coupon_one_welcome_per_branch_key` ON (`tenantId`,`branchId`) WHERE `isWelcome AND active` — só no SQL |
| | `headline`, `description` | `String? @db.VarChar(48)`, `String? @db.VarChar(120)` | |
| | `storeCustomerAccountId` + `storeCustomerAccount StoreCustomerAccount?` | FK composta `(tenantId, storeCustomerAccountId) → StoreCustomerAccount(tenantId, id)` ON DELETE RESTRICT, `map: "Coupon_account_scope_fkey"`; `@@index([tenantId, storeCustomerAccountId])` | |
| `Courier` | `shareWithCustomersConsentVersion`, `shareWithCustomersConsentAt` | `String? @db.VarChar(40)`, `DateTime?` | |
| `PublicOrderTicket` | `storeCustomerAccountId` + `storeCustomerAccount StoreCustomerAccount?` | FK composta RESTRICT, `map: "PublicOrderTicket_account_scope_fkey"`; `@@index([tenantId, storeCustomerAccountId, createdAt])` | |
| | `tableId`, `tableQrTokenHash` | `String?`, `String? @db.Char(64)` | `tableQrTokenHash IS NULL OR ~ '^[0-9a-f]{64}$'`; `(tableId IS NULL) = (tableQrTokenHash IS NULL)` — os dois juntos ou nenhum |
| | `review StoreOrderReview?` | relação inversa 1:1 | |
| | `@@index([tenantId, branchId, customerPhone, status])` | criado CONCURRENTLY na pasta própria | |
| `RestaurantTable` | `qrTokens TableQrToken[]` | relação inversa | |

### 3.2 Modelos novos

| Modelo (classe de isolamento) | Campos (tipo Prisma) | Chaves / índices / FKs | CHECKs SQL |
|---|---|---|---|
| `StorefrontBanner` (branchRequired) | `id, tenantId, branchId, eyebrow String? VarChar(24), title String VarChar(40), subtitle String? VarChar(60), imageUrl String? VarChar(500), focalX Float?, focalY Float?, gradientKey String?, emoji String? VarChar(16), targetKind String @default("NONE"), targetRef String? VarChar(120), active Boolean @default(true), startsAt DateTime?, endsAt DateTime?, sortOrder Int @default(0), createdAt, updatedAt` | `@@unique([tenantId, branchId, id])`, `@@index([tenantId, branchId, active, sortOrder])`, `branch` FK composta CASCADE (`StorefrontBanner_tenantId_branchId_fkey`) | `title <> ''`; focal 0..1 (IS NULL OR); `gradientKey IN (fry,ember,shrimp,beer,soda,broth,flan,mand,sea)`; `targetKind IN (PRODUCT,CATEGORY,COUPON,BUILDER,SCREEN,NONE)`; `targetKind IN (BUILDER,NONE) OR targetRef IS NOT NULL`; `endsAt > startsAt` |
| `StorefrontStory` (branchRequired) | `id, tenantId, branchId, label String VarChar(14), imageUrl?, gradientKey?, emoji?, targetKind String, targetRef String, active, startsAt?, endsAt?, sortOrder, createdAt, updatedAt` | mesmo padrão (`StorefrontStory_tenantId_branchId_fkey`) | `label <> ''`, `targetRef <> ''`, gradientKey (9 chaves), `targetKind IN (PRODUCT,CATEGORY)`, janela |
| `StoreCustomerAccount` (**tenant**, sem branchId) | `id, tenantId, phoneE164 String VarChar(16), name String? VarChar(60), preferredBranchId String?, privacyNoticeVersion String? VarChar(40), privacyConsentAt?, marketingOptInAt?, pointsBalance Int @default(0), createdAt, lastLoginAt DateTime?, erasedAt DateTime?` | `@@unique([tenantId, phoneE164])`, `@@unique([tenantId, id])`, `@@index([tenantId, lastLoginAt])`; `tenant` FK CASCADE (`StoreCustomerAccount_tenantId_fkey`); inversas `sessions, addresses, tickets, coupons, ledgerEntries` | `phoneE164 ~ '^\+55[1-9][0-9]9[0-9]{8}$' OR (erasedAt IS NOT NULL AND phoneE164 ~ '^#[0-9a-f]{15}$')` (lápide da anonimização); `pointsBalance >= 0` |
| `StoreCustomerOtp` (branchRequired) | `id (= challengeId), tenantId, branchId, phoneE164 VarChar(16), codeHash Char(64), channel String, expiresAt, attempts Int @default(0), consumedAt?, supersededAt?, sourceIpHash Char(64), createdAt` | `@@unique([tenantId, branchId, id])`, `@@index([tenantId, phoneE164, createdAt])`, `@@index([tenantId, branchId, createdAt])`; `branch` FK CASCADE | phone regex; `codeHash`/`sourceIpHash ~ '^[0-9a-f]{64}$'`; `channel IN (WHATSAPP,SMS,FAKE,NOOP)`; `attempts 0..10` |
| `StoreCustomerSession` (**tenant**) | `id, tenantId, accountId, tokenHash String @unique Char(64), expiresAt, lastSeenAt @default(now()), revokedAt?, rotatedFromId String?, createdAt` | `@@index([tenantId, accountId])`, `@@index([tenantId, expiresAt])`; `account` FK composta CASCADE `map: "StoreCustomerSession_account_scope_fkey"` | `tokenHash ~ '^[0-9a-f]{64}$'` |
| `StoreCustomerAddress` (**tenant**) | `id, tenantId, accountId, label VarChar(24), postalCode VarChar(8), street VarChar(120), number VarChar(12), complement? VarChar(60), district VarChar(80), city VarChar(80), state Char(2), reference? VarChar(140), latitude Float, longitude Float, precision String, sortOrder, createdAt, updatedAt` | `@@index([tenantId, accountId])`; `account` FK composta CASCADE `map: "StoreCustomerAddress_account_scope_fkey"` | `postalCode ~ '^[0-9]{8}$'`, `state ~ '^[A-Z]{2}$'`, lat/long faixas, `precision IN (PIN_CONFIRMED,GPS,GEOCODE,CEP_CENTROID)` (= `GeocodePrecisionSource`, como texto) |
| `StoreOrderReview` (branchRequired) | `id, tenantId, branchId, ticketId, accountId String?, rating Int, tags String[] @default([]), comment String? VarChar(280), commentRedactedAt DateTime?, createdAt` | `@@unique([tenantId, branchId, ticketId])` (a 1:1 com o ticket exigiu a chave composta em vez de `ticketId @unique`), `@@unique([tenantId, branchId, id])`, `@@index([tenantId, branchId, createdAt])`, `@@index([tenantId, accountId])`; `branch` FK CASCADE; `ticket` FK composta **ON DELETE CASCADE** `map: "StoreOrderReview_ticket_scope_fkey"`; `accountId` SEM FK (informativo) | `rating 1..5`; `tags <@ ARRAY[SABOR,TEMPERATURA,EMBALAGEM,RAPIDEZ,PORCAO,DEMOROU,FRIO,FALTOU_ITEM]`; `commentRedactedAt IS NULL OR comment IS NULL` |
| `LoyaltyProgram` (**tenant**) | `id, tenantId @unique, enabled Boolean @default(false), name String @default("Clube") VarChar(24), pointsPerReal Int @default(1), ratingBonusPoints Int @default(20), maxPointsPerDay Int @default(500), levels Json @default("[]"), pointsExpireMonths Int @default(12), createdAt, updatedAt` | `tenant` FK CASCADE; inversa `rewards` | `name <> ''`, 1..100, 0..1000, 1..100000, 0..36, `jsonb_typeof(levels) = 'array'` |
| `LoyaltyReward` (**tenant**) | `id, tenantId, name VarChar(40), emoji? VarChar(16), imageUrl? VarChar(500), costPoints Int, productId String, active, sortOrder, createdAt, updatedAt` | `@@unique([tenantId, id])`, `@@index([tenantId, active, sortOrder])`; `program LoyaltyProgram @relation(fields:[tenantId], references:[tenantId])` CASCADE (`LoyaltyReward_tenantId_fkey`); `product` FK composta `(tenantId, productId) → Product(tenantId, id)` **RESTRICT** `map: "LoyaltyReward_product_scope_fkey"` | `name <> ''`, `costPoints 1..100000` |
| `LoyaltyLedgerEntry` (**branchOptional**) | `id, tenantId, branchId String?, accountId, deltaPoints Int, kind String, availableAt DateTime, ticketId?, reviewId?, rewardId?, couponId?, createdAt` | `@@index([tenantId, accountId, createdAt])`, `@@index([tenantId, accountId, availableAt])`, `@@index([tenantId, branchId])`; índice parcial único `LoyaltyLedgerEntry_one_per_ticket_kind_key` ON (`accountId`,`kind`,`ticketId`) WHERE `ticketId IS NOT NULL` (só SQL); `account` FK composta RESTRICT `map: "LoyaltyLedgerEntry_account_scope_fkey"` | `kind IN (EARN_ORDER,EARN_REVIEW,REDEEM,EXPIRE,ADJUST,REVERSE)`; `deltaPoints <> 0`; sinal por tipo (EARN_* > 0, REDEEM/EXPIRE/REVERSE < 0, ADJUST livre) |
| `TableQrToken` (branchRequired) | `id, tenantId, branchId, tableId, tokenHash String @unique Char(64), active Boolean @default(true), createdBy String, rotatedAt DateTime?, createdAt` | `@@unique([tenantId, branchId, id])`, `@@index([tenantId, branchId, tableId])`; `branch` FK CASCADE; `table RestaurantTable` FK composta CASCADE `map: "TableQrToken_table_scope_fkey"` | `tokenHash ~ '^[0-9a-f]{64}$'`; `rotatedAt IS NULL OR active = false` |

Delegates Prisma (camelCase): `storefrontBanner`, `storefrontStory`, `storeCustomerAccount`, `storeCustomerOtp`, `storeCustomerSession`, `storeCustomerAddress`, `storeOrderReview`, `loyaltyProgram`, `loyaltyReward`, `loyaltyLedgerEntry`, `tableQrToken`. O client foi regenerado (`pnpm --filter api db:generate`, Prisma 7.10.0) e o typecheck da API passa com eles.

### 3.3 O que a Wave 1b precisa saber ao escrever

- Toda query em `public-store/**` leva `tenantId` E `branchId` literais (gate zero); os modelos `tenant`-class (conta, sessão, endereço, programa, recompensa) e o `branchOptional` (razão) entram pelo `TENANT_WIDE_ALLOWLIST` da Wave 0 (D24).
- Vocabulários fechados são strings: escreva as constantes no serviço/DTO (`'CAPA' | 'PROMO'` etc.) — o banco recusa fora do CHECK (SQLSTATE 23514).
- Idempotência do crédito de pontos: confie no índice parcial `(accountId, kind, ticketId) WHERE ticketId IS NOT NULL` (P2002 na segunda escrita). Saldo: `updateMany({ where: { id, tenantId, pointsBalance: { gte: cost } }, data: { pointsBalance: { decrement: cost } } })` — o CHECK `>= 0` é a segunda rede.
- Nota da loja: ao gravar `StoreOrderReview`, no MESMO statement/transação `branchSettings.update({ publicRatingSum: { increment: rating }, publicRatingCount: { increment: 1 } })`. Nunca recalcule a média a partir das avaliações vivas.
- `StoreCustomerAccount.phoneE164` anonimizada = `'#' + 15 hex` com `erasedAt` preenchido (o CHECK recusa a lápide sem `erasedAt`). Reutilize esse formato na eliminação a pedido do titular e na anonimização por inatividade (24 meses sem `lastLoginAt`), que são escritas do serviço de contas (o motor de retenção NÃO as faz). A anonimização de CONTA INTEIRA do restaurante já foi escrita (`tenant-lifecycle.service.ts`).
- O `StoreCustomerOtp.codeHash`/`sourceIpHash` e `StoreCustomerSession.tokenHash` são `CHAR(64)` com CHECK hex — use `sha256(...).digest('hex')`/`createHmac('sha256', keyring.current)`.
- A sessão vencida é apagada 30 dias depois de `expiresAt` pelo relógio; a revogação de sessões na anonimização de conta do restaurante NÃO foi escrita (o modelo não é pessoal e o plano de offboarding só aceita modelos do inventário) — o `PublicStoreGuard` já fecha a loja de um tenant anonimizado; se a B2 quiser revogar explicitamente, é um `updateMany` a mais em `tenant-lifecycle.service.ts` (o spec `toca EXATAMENTE` não impede modelos extras tocados, mas o mock precisa do delegate).

## 4. Contratos que outros agentes precisam conhecer

### 4.1 Migrations (ordem e nomes)
`20260929100000_loja_app_v5_vitrine` < `20260929110000_vitrine_banners_e_stories` < `20260929120000_conta_do_cliente` < `20260929130000_avaliacao_do_pedido` < `20260929140000_clube_de_pontos` < `20260929150000_mesa_por_qr` < `20260929160000_indice_telefone_do_ticket`. Head novo: `20260929160000_indice_telefone_do_ticket` (285 migrations no total). Evidências que citam `migrationHead`/`migrationCount` (ex.: `docs/releases/rel-00-beta-candidate.json.schemaActual`) descrevem o candidato ANTERIOR e são regeneradas pelo processo de release, não à mão — deixei como estavam.

### 4.2 Contrato de isolamento (v15)
tenant: `StoreCustomerAccount, StoreCustomerSession, StoreCustomerAddress, LoyaltyProgram, LoyaltyReward` · branchRequired: `StorefrontBanner, StorefrontStory, StoreCustomerOtp, StoreOrderReview, TableQrToken` · branchOptional: `LoyaltyLedgerEntry`. `criticalRelations` novas: sessão/endereço/razão→conta, recompensa→produto, avaliação→ticket, QR→mesa, cupom→conta, ticket→conta. `requiredValidatedConstraints` +16 (todas `NOT VALID` + `VALIDATE` no SQL; a integração `tenant-isolation.integration.spec.ts` confere no banco).

### 4.3 Retenção (`retention-policy.ts`, v15)
| key | modelo | classe | disposição | corte |
|---|---|---|---|---|
| `store-customer-otp` | StoreCustomerOtp | PERSONAL_INTAKE | DELETE 1 d | `createdAt` |
| `store-customer-address` | StoreCustomerAddress | **PERSONAL_INTAKE** (ver §6) | DELETE 180 d | `updatedAt` + predicado: conta sem `lastLoginAt` nos últimos 180 d |
| `store-customer-session` | StoreCustomerSession | TECHNICAL_TRANSIENT | DELETE 30 d | `expiresAt` |
| `store-customer-account` | StoreCustomerAccount | PERSONAL_REGISTRY | ARCHIVE_ONLY 730 d | `lastLoginAt` (a anonimização é do serviço) |
| `loyalty-ledger-entry` | LoyaltyLedgerEntry | COMMERCIAL_LEDGER | ARCHIVE_ONLY 1825 d | `createdAt` |

`PERSONAL_DATA_MODELS`: `StoreCustomerAccount [phoneE164, name]`, `StoreCustomerOtp [phoneE164, sourceIpHash]`, `StoreCustomerAddress [label, postalCode, street, number, complement, district, city, state, reference, latitude, longitude]`, `StoreOrderReview [comment]` com `coveredByResourceKey: 'public-order-ticket'`. Toda coluna nova de qualquer modelo pessoal precisa entrar nesses arrays (a varredura do schema no spec acusa: radicais `phone|email|postal|latitude|longitude|address|document|…`).

### 4.4 Encerramento de conta (asserção de módulo)
`tenant-offboarding-plan.ts` exige uma decisão por modelo do inventário e `tenant-lifecycle.service.spec.ts` exige que a anonimização toque exatamente os alvos REDACT/DELETE — sem isso a API não sobe (o validador roda no import). Adicionei: `StoreCustomerAccount` REDACT (`name → NULL`, `marketingOptInAt → NULL`, `erasedAt = now`, `phoneE164 → '#' || left(md5(id),15)` em SQL cru), `StoreCustomerOtp`/`StoreCustomerAddress`/`StoreOrderReview` DELETE (`deleteMany` por tenant). Contagem do spec 25 → 29; lista `tenantOffboardingWriteTargets` +4.

### 4.5 Capacidades de release
- Catálogo: `PUBLIC_CUSTOMER_LOGIN`, `PUBLIC_TABLE` — `{ kind: 'boolean', scope: 'global', safeDefault: false }`; NÃO estão em `BETA_BLOCKED_CONDITIONAL_CAPABILITIES` (decisão do dono, não parede de certificação — D29).
- `resolveReleaseCapabilities`: `PUBLIC_TABLE = env && PUBLIC_STOREFRONT`; `PUBLIC_CUSTOMER_LOGIN = env && PUBLIC_STOREFRONT && customerLoginPrerequisitesMet(values)`, recalculadas após a parede beta.
- Exports novos: `customerLoginPrerequisitesMet(values)`, `captchaActiveFor(values)`, `PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_CODE = 'PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED'`. `releaseCapabilityIssues` emite `PUBLIC_STOREFRONT_REQUIRED` (para as duas) e o código acima quando `PUBLIC_CUSTOMER_LOGIN=true` sem pré-condições.
- `resolveReleaseCapabilitiesFrom` lê a mais: `PUBLIC_CHECKOUT_CAPTCHA_PROVIDER/SECRET/SITE_KEY`, `CUSTOMER_OTP_CHANNEL`, `MESSAGING_PROVIDER_SECRET_REF`.
- **Decisão M3 (revisão adversarial, 29/09, aplicada pelo fixer):** `PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED` é cobrado SÓ no processo que serve rota anônima — `servesAnonymousRoutes(values)` (export novo) devolve `false` para `FLEET_PROCESS_ROLE ∈ {critical, outbound, analytics, kafka}` e `true` para `api`, ausente ou desconhecido (fail-closed no papel). A RESOLUÇÃO continua fail-closed em todo papel (worker sem captcha resolve `false`). `PUBLIC_STOREFRONT_REQUIRED` continua cobrado em todos. Matriz papel × pré-requisitos em `release-capabilities.spec.ts`; api/worker/consumer em `production-deploy-preflight.spec.ts`; registrado no `$comment` de `capability-inventory.json`.
- `RoutedReleaseCapability` (guard) aceita `'PUBLIC_CUSTOMER_LOGIN' | 'PUBLIC_TABLE'` — a B2/1c podem usar `@RequireReleaseCapability('PUBLIC_CUSTOMER_LOGIN')` nos controllers novos.
- **`release-capabilities.ts` não pode ter `import`**: `scripts/tests/migration-review-local.test.mjs` transpila o fonte sozinho e o roda em `vm.runInNewContext` sem `require`. Por isso a regra "captcha ativo" é uma cópia local (`captchaActiveFor`) e o spec prova a paridade com `resolveCaptchaSetup` numa matriz 7×3×3.

### 4.6 Env (`env.schema.ts`)
| chave | schema | nota |
|---|---|---|
| `PUBLIC_CUSTOMER_LOGIN`, `PUBLIC_TABLE` | `z.enum(['true','false']).optional()` | preflight exige declaração explícita nos 5 serviços |
| `CUSTOMER_OTP_CHANNEL` | `z.enum(['whatsapp','sms','fake','noop']).default('noop')` | `fake` REPROVA o boot em produção; `whatsapp|sms` em produção exigem `MESSAGING_PROVIDER_SECRET_REF` |
| `CUSTOMER_OTP_DAILY_BUDGET` | int 0..100000, default 500 | teto por tenant/dia |
| `CUSTOMER_SESSION_DAYS` | int 7..365, default 90 | validade absoluta do bearer |
| `MESSAGING_PROVIDER_SECRET_REF` | `regex /^(sealed|scoped):v\d+:/ .optional()` | nunca segredo cru/`env:` |
| `PUBLIC_STORE_IP_HASH_SALT` | `string 32..256 .optional()` | ausente → serviço usa `keyring.current` com AVISO no boot (a B2 escreve o aviso); não pode repetir `SECRETS_MASTER_KEY` nem `PUBLIC_STORE_TOKEN_SECRET` |
`CONFIG_FINGERPRINT_KEYS` ganhou `PUBLIC_CUSTOMER_LOGIN, PUBLIC_TABLE, CUSTOMER_OTP_CHANNEL, CUSTOMER_OTP_DAILY_BUDGET, CUSTOMER_SESSION_DAYS` (nunca a ref do cofre nem o sal).

### 4.7 Restore drill
`scripts/lib/financial-fingerprint.mjs`: `MONEY_EQUIVALENT_COLUMNS = { BranchSettings: [publicRatingSum, publicRatingCount], StoreCustomerAccount: [pointsBalance], LoyaltyLedgerEntry: [deltaPoints] }`; `moneyColumnsFromPrismaSchema(schema, equivalents)` inclui a equivalente SÓ quando a coluna existe no modelo (a catraca continua acusando `stale`); `isMoneyColumn(table, column)` exportado; `FINANCIAL_TABLES` +2 tabelas (`StoreCustomerAccount` scope `[tenantId]`, `LoyaltyLedgerEntry` group `kind`) e +2 colunas em `BranchSettings`. Medido por `check:recovery-coverage`: 48 tabelas, 123 colunas (119 `*Cents` + 4 equivalentes). Uma coluna nova de pontos/nota em outro modelo exige uma entrada aqui, ou o gate reprova.

### 4.8 W6 — o que o dono precisa fazer ANTES do merge
Criar `PUBLIC_CUSTOMER_LOGIN=false` e `PUBLIC_TABLE=false` nos CINCO serviços da Railway que rodam `deploy:preflight:*` (nomes do inventário): **`MaWall`** (api), **`restaurant-os-worker`**, **`restaurant-os-worker-analytics`**, **`restaurant-os-worker-outbound`**, **`restaurant-os-kafka-consumer`**. Sem isso o `releaseCapabilityIssues` reprova o pré-deploy de todos (o incidente de 18/09). Depois do merge: assistir api, worker, worker-analytics, worker-outbound e kafka-consumer até estado terminal.

**No dia de ligar `PUBLIC_CUSTOMER_LOGIN=true` (W6, pós-parede W2/W3):** as cinco envs de pré-requisito (`PUBLIC_CHECKOUT_CAPTCHA_PROVIDER/SECRET/SITE_KEY`, `CUSTOMER_OTP_CHANNEL=whatsapp|sms`, `MESSAGING_PROVIDER_SECRET_REF=sealed:…`) vão SÓ para a API (`MaWall`); os quatro workers recebem apenas `PUBLIC_CUSTOMER_LOGIN=true` e sobem com a capacidade resolvida `false` (decisão M3, §4.5). Não replicar o segredo do captcha nos workers.

## 5. Gates — comandos, durações e tails reais

Prelúdio de todos: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"` (`node -v` → `v22.23.3`), `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`, `REDIS_URL=redis://127.0.0.1:6379`.

### 5.0 `pnpm --filter api db:generate` (18 s)
```
✔ Generated Prisma Client (v7.10.0) to .\..\..\node_modules\.pnpm\@prisma+client@7.10.0_prism_8416eddac88906dade84dff15ca0db71\node_modules\@prisma\client in 3.49s
```

### 5.1 `prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script` (shadow DB `mawall_shadow_wave1a`, via `SHADOW_DATABASE_URL`; 23 s)
```
-- DropIndex
DROP INDEX "DeliveryOrder_tenantId_branchId_cancelledAt_idx";
-- RenameForeignKey
ALTER TABLE "RefundIntent" RENAME CONSTRAINT "RefundIntent_bill_scope_fkey" TO "RefundIntent_tenantId_branchId_billId_fkey";
ALTER TABLE "RefundIntent" RENAME CONSTRAINT "RefundIntent_branch_scope_fkey" TO "RefundIntent_tenantId_branchId_fkey";
ALTER TABLE "RefundIntent" RENAME CONSTRAINT "RefundIntent_delivery_scope_fkey" TO "RefundIntent_tenantId_branchId_deliveryOrderId_fkey";
ALTER TABLE "RefundIntent" RENAME CONSTRAINT "RefundIntent_payment_scope_fkey" TO "RefundIntent_tenantId_branchId_paymentChargeId_fkey";
ALTER TABLE "RefundIntent" RENAME CONSTRAINT "RefundIntent_public_ticket_scope_fkey" TO "RefundIntent_tenantId_branchId_publicOrderTicketId_fkey";
-- RenameIndex
ALTER INDEX "ChannelFinanceOnDemandRequest_tenantId_branchId_connectionId_id" RENAME TO "ChannelFinanceOnDemandRequest_tenantId_branchId_connectionI_idx";
ALTER INDEX "IntegrationProductionGrant_tenantId_branchId_connectionId_revok" RENAME TO "IntegrationProductionGrant_tenantId_branchId_connectionId_r_idx";
```
Nenhuma linha toca tabela/coluna/índice desta wave: as 7 migrations produzem exatamente o datamodel. As 8 linhas são deriva PRÉ-EXISTENTE do repositório (`RefundIntent` FKs com `map:` divergente, dois índices truncados a 63 chars, um índice de `DeliveryOrder`) — não mexi nelas (fora do escopo; sinalizo como dívida).

### 5.2 `pnpm --filter api typecheck` (53 s e 1 m 08 s nas duas rodadas)
```
$ tsc --noEmit -p tsconfig.build.json
[exited with code 0]
```

### 5.3 Unit — pastas tocadas: `pnpm --filter api test -- src/config src/data-retention src/tenants/tenant-lifecycle.service.spec.ts src/auth src/antifraud` (34 s)
```
Test Suites: 56 passed, 56 total
Tests:       1016 passed, 1016 total
Time:        34.145 s, estimated 60 s
```
(Rodada anterior reprovou 2 casos que eu mesmo tinha de ajustar: a lista de modelos `DELETE` do `retention-policy.spec.ts` e a sincronia do inventário LGPD — ambos corrigidos, ver §2.)

### 5.4 Unit COMPLETA — `pnpm --filter api test` (6 m 31 s, com a Wave 0 no mesmo working tree — inclui o `payment-rail-freeze.spec.ts` dela)
```
Test Suites: 682 passed, 682 total
Tests:       9496 passed, 9496 total
Time:        391.34 s, estimated 403 s
```

### 5.5 `pnpm check:tenant-isolation`
```
[tenant-isolation] OK: 188 models classified, 85 critical relations composite, 163 constraints validated by migration.
```

### 5.6 `pnpm check:recovery-coverage` (2,7 s)
```
1. COBERTURA FINANCEIRA DO RESTORE
   tabelas com dinheiro no contrato : 48
   colunas de centavos somadas      : 123
   schema.prisma coberto por inteiro: SIM
VEREDITO: prontidao de recuperacao em dia.
```

### 5.7 `pnpm check:recovery-contract` (42 s)
```
# tests 789
# suites 5
# pass 789
# fail 0
# duration_ms 39550.9462
```
(Primeira rodada: 788/789 — `migration-review-local.test.mjs` "terminal enum exceptions require a production hard-off…" caiu com `require is not defined` porque eu tinha posto um `import` em `release-capabilities.ts`; removido, ver §4.5.)

### 5.8 `node ./scripts/check-release-capability-inventory.mjs`
```
[capacidade] OK — 19 capacidades declaradas nos 5 servicos que rodam o pre-deploy (api, kafka-consumer, worker, worker-analytics, worker-outbound).
```

### 5.9 `pnpm check:tenant-query-scoping` (12 s)
```
[tenant-scoping] 2585 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.
[tenant-scoping] 1 melhorias — rode check:tenant-query-scoping:update para apertar a catraca.
[tenant-scoping] OK — nenhuma query nova sem tenantId.
```

### 5.10 `pnpm check:deploy-contract` (3,8 s) — extra, porque mexi em `.env.example` e no inventário
```
Railway deploy contract passed: release-trigger roster, web/menu/API manifests, backup/watchdog/synthetic crons, migration owner, lane workers, TLS/SASL Kafka broker, consumer and readiness gates
```

### 5.11 Integração — `pnpm --filter api test:integration` (banco descartável criado pelo runner + `prisma migrate deploy` na ordem das pastas; ~14 min de suíte + build dos pacotes; exit 0)
```
[db-test] Created disposable database mawall_test_20260929221932586_60f20cd4ac80.
285 migrations found in prisma/migrations
Applying migration `20260929100000_loja_app_v5_vitrine`
Applying migration `20260929110000_vitrine_banners_e_stories`
Applying migration `20260929120000_conta_do_cliente`
Applying migration `20260929130000_avaliacao_do_pedido`
Applying migration `20260929140000_clube_de_pontos`
Applying migration `20260929150000_mesa_por_qr`
Applying migration `20260929160000_indice_telefone_do_ticket`
All migrations have been successfully applied.
Test Suites: 139 passed, 139 total
Tests:       1074 passed, 1074 total
Time:        791.591 s
[db-test] Dropped disposable database mawall_test_20260929221932586_60f20cd4ac80.
```
Isto prova as sete pastas aplicando em ordem num banco limpo (inclusive o `CREATE INDEX CONCURRENTLY` fora de transação) e `tenant-isolation.integration.spec.ts` confirmando as 163 constraints validadas no banco. Log completo: `scratchpad/waves/integration.log`.

## 6. Desvios do plano, com o motivo

1. **`StoreCustomerAddress` em `PERSONAL_INTAKE`, não `PERSONAL_REGISTRY`.** `classesPurgaveis()` só libera uma classe cujos recursos sejam TODOS `DELETE`, e `PERSONAL_REGISTRY` é `ARCHIVE_ONLY` por decisão escrita (o `Customer`); o spec exige isso (`resourcesForClass('PERSONAL_REGISTRY').every(ARCHIVE_ONLY)`). Um `DELETE` lá ficaria escrito e nunca rodaria — o defeito que a própria política documenta. O prazo pedido (180 d após `account.lastLoginAt`) está implementado por predicado sobre a conta dona.
2. **`StoreCustomerAccount` como `ARCHIVE_ONLY` (não há disposição `ANONYMIZE`).** O motor apaga linha inteira; a anonimização por inatividade é escrita do serviço de contas (B2). O prazo de 730 d por `lastLoginAt` está declarado para o `dryRun` e como a única data escrita.
3. **`StoreOrderReview` sem recurso próprio (não há disposição `REDACT`).** Declarado com `coveredByResourceKey: 'public-order-ticket'` (cascata); a redação do `comment` aos 365 d é do serviço de avaliações (B1/B2), com `commentRedactedAt` e o CHECK `commentRedactedAt IS NULL OR comment IS NULL`.
4. **Lápide no telefone da conta** (`'#' + 15 hex`, CHECK permite só com `erasedAt`). Necessária porque a conta nunca é apagada (RESTRICT) e `(tenantId, phoneE164)` é único — um marcador constante colidiria no segundo cliente.
5. **`ticketId @unique` virou `@@unique([tenantId, branchId, ticketId])`** em `StoreOrderReview`: o Prisma exige que a relação 1:1 com o ticket seja única sobre os campos que a definem. Mesmo efeito (ticket é uuid).
6. **`TIMESTAMP(3)` em vez de `TIMESTAMPTZ`**: é o mapeamento Prisma de `DateTime` e o padrão de todas as migrations da casa (0 ocorrências de TIMESTAMPTZ); `TIMESTAMPTZ` faria o `migrate diff` acusar deriva de tipo.
7. **`Product` ganhou `@@unique([tenantId, id])`** (não estava no plano) para a FK composta de `LoyaltyReward` (tenant-wide, sem `branchId`) não poder apontar para produto de outra rede. `LoyaltyReward.product` é RESTRICT.
8. **`LoyaltyReward` aponta para `LoyaltyProgram(tenantId)`** (CASCADE) em vez de `Tenant`: recompensa sem clube não existe.
9. **"Checklist do drill" é código, não doc**: o único checklist de restore que existe é `FINANCIAL_TABLES` em `scripts/lib/financial-fingerprint.mjs`, e a catraca (`financialCoverageGaps` + o teste `nenhuma tabela … deixa de somar dinheiro`) recusava colunas fora de `*Cents`. Introduzi `MONEY_EQUIVALENT_COLUMNS` para declarar à mão sem cegar a catraca. Os docs `recuperacao-rpo-rto.md`/`backup-e-restore.md` diziam "37 tabelas, 72 colunas" — já estavam defasados; troquei pelos números medidos.
10. **`tenant-offboarding-plan.ts`, `tenant-lifecycle.service.ts`, `apps/web/src/lib/effective-feature-flags.{js,d.ts}`, `scripts/lib/release-candidate.mjs`, `docs/releases/*.json`, `build-identity.ts`, `release-capability.guard.ts`** não estavam na lista de arquivos da Wave 1a, mas são exigidos pelos specs de paridade/asserções de módulo que a tarefa mandou manter verdes (`release-capability-catalog.spec`, `canonicalCapabilityKeyProblems`, `assertOffboardingPlan`, `tenant-lifecycle.service.spec`). Nenhum deles pertence à Wave 0.
11. **`fake` nunca liga `PUBLIC_CUSTOMER_LOGIN`, nem fora de produção** (regra da tarefa aplicada ao pé da letra). Consequência para a B2: os testes do fluxo de login injetam a capacidade resolvida/mockam `resolveReleaseCapabilitiesFrom`; um ambiente local só vê o login com captcha real + canal real + ref do cofre.
12. **`PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED`** é um código de issue novo no preflight (o plano não nomeava). Mensagem para o operador vem pelo mesmo caminho dos outros códigos.

## 7. Itens em aberto

- **W6 (dono, antes do merge)**: as duas variáveis nos 5 serviços — §4.8.
- **Deriva pré-existente do `migrate diff`** (§5.1): 8 comandos sem relação com esta wave; vale uma migration de saneamento própria (renomear FKs de `RefundIntent` e dois índices truncados; recriar `DeliveryOrder_tenantId_branchId_cancelledAt_idx` ou tirá-lo do schema). Não toquei.
- **Revogação de `StoreCustomerSession` na anonimização de conta do restaurante** — não escrita (§3.3, último item); decisão para a B2.
- **Aviso de boot do fallback de `PUBLIC_STORE_IP_HASH_SALT`** — env declarada; o `Logger.warn` e o uso são da B2 (tracker por conta).
- **`prisma format` não aplicado** ao schema (para não gerar 284 linhas de churn); quem quiser formatar faz num commit próprio.
- **Wave 0 no mesmo working tree**: `git status` mostra os arquivos dela junto dos meus; o orquestrador separa por posse ao commitar. Eu não rodei `git add`.
