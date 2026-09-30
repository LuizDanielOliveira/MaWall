# Wave 1b · B3 — handoff: avaliacoes, clube de pontos, projecao v5 do acompanhamento, consentimento do entregador

Escrito em 29/09/2026 pelo agente B3. Raiz do monorepo: `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os` (caminhos relativos a ela). Branch `feat/loja-app-v5`, MESMO working tree que B1 e B2 (nada foi adicionado ao indice — regra 7). Plano: `scratchpad/phase1/09-plan-v1.md` §2.8, §2.9, §2.11, §3.2, §3.3, §6 "Wave 1b B3", §8 B9/B10/B12/15a/15b; D7 rev, D10 rev, D14 rev, D30; seguranca S-03, S-04, S-14.

## 0. Resumo em uma tela

- **Projecao do acompanhamento** (`public-order-tracking.ts`): as 11 chaves da v5 (`acceptedAt, readyAt, dispatchedAt, deliveredAt, items[], courier, courierPosition, mapImageUrl, review, serviceMode, tableLabel`) entram DEPOIS das 13 historicas e SO com o interruptor D30 (`emitsTrackingV5Keys(TRACKING_V5_KEYS_EMIT_AFTER, now)`, fail-closed). Com o interruptor desligado o corpo e byte-identico (13 chaves; freeze spec verde). Prova negativa em qualquer profundidade: nunca `plate|phone|document|photoUrl|destination|note|customerName|customerPhone|addressStreet`. `courierPosition` so em `SAIU_PARA_ENTREGA`, so na parada atual, so fresca (<= 120 s), 4 casas.
- **Enriquecimento** (`tracking-v5-enrichment.service.ts`, novo): quem le o banco para o bloco v5 e aplica as DUAS vontades (dono `publicTrackingShows*` + consentimento do entregador). Nao lido enquanto D30 nao emite. **A costura no `track()` do controller NAO foi feita** (arquivo da B1) — duas linhas, documentadas em §3.1.
- **Mapa** (`tracking-map.ts`): URL Static Images com LOJA + ENTREGADOR (nunca destino), `pk.*` de `MAPBOX_PUBLIC_TOKEN`, cache por ticket 60 s, teto mensal por filial via `QUOTE_QUOTA_STORE` (janela = resto do mes UTC), kill switch (`publicTrackingShowsMap` -> false por CAS) + alerta operacional `PUBLIC_TRACKING_MAP_CAP_REACHED`.
- **Avaliacoes** (`reviews/`): `POST /public/v1/s/:slug/t/:token/review` (201; 404 desligado/token; 409 `REVIEW_NOT_TERMINAL`/`REVIEW_WINDOW_CLOSED`; 503 teto 120/h/filial), idempotente por ticket (unico + P2002), agregado `publicRatingSum/Count` na MESMA transacao, `EARN_REVIEW` via clube; executor LGPD `redactExpiredComments` (job `store-order-review.redact`, diario); admin `GET /v1/storefront/reviews?page&limit` + `/summary` (`branch.manage`, so `displayCode`).
- **Clube** (`loyalty/`): `EARN_ORDER` so no ENTREGUE (gancho `creditTerminalSuccess` + varredura `sweepEarn`), telefone do pedido = telefone da conta, maturacao 24 h na porta / imediata online, teto `maxPointsPerDay` (24 h deslizante), `REVERSE` lendo `RefundIntent` SUCCEEDED/REFUNDED (so leitura de payments), `EXPIRE` por inatividade, resgate CAS + `pg_advisory_xact_lock` por conta -> cupom FIXED de uso unico preso a conta; `LoyaltySummaryProvider` PLUGADO no token da B2 (`LOYALTY_SUMMARY_PROVIDER` -> `useExisting: LoyaltyService`); admin `GET/PUT /v1/storefront/loyalty` + `rewards` CRUD (`tenant.manage`, auditado). Job `loyalty.reconcile` (5 min, lane critica).
- **Consentimento do entregador** (`couriers/`): `GET|POST /public/v1/run/:token/share-consent` (portal, `ReleaseCapabilityGuard` + `CourierLinkGuard`), grava `Courier.shareWithCustomersConsentVersion/At`. Tela do portal NAO e desta onda (§3.5).
- **Gates** (§6): typecheck ✅; freeze spec ✅ (68); specs B3 145/145 ✅; `check:public-store-isolation` ✅ (0 violacoes, 6 varreduras + 35 leituras tenant-wide autorizadas); `check:tenant-isolation` ✅; `check:tenant-query-scoping` ✅; integracao `loyalty.integration.spec.ts` 2/2 ✅ em banco descartavel (285 migrations); `check:integration-registration` ❌ **por entrada da B2 ainda sem arquivo** (§7); suite unitaria inteira: ver §6.7 (falhas = digest do inventario de idempotencia, por convencao da onda, e `delivery-quote.spec.ts` da B1).

## 1. Arquivos criados (todos meus)

| Arquivo | O que e |
|---|---|
| `services/api/src/public-store/tracking-map.ts` | `buildTrackingMapUrl`, `monthKeyUtc`, `nextMonthStartUtc`, `TrackingMapService` (cache, teto, kill switch, alerta), `PUBLIC_TRACKING_MAP_CAP_REACHED`, `TRACKING_MAP_CACHE_TTL_MS` |
| `services/api/src/public-store/tracking-map.spec.ts` | URL com 2 marcadores e sem destino/precisao crua; janela do mes; cache por ticket; contagem por ticket; teto -> desliga (CAS) + 1 alerta; contador indisponivel fail-closed |
| `services/api/src/public-store/tracking-v5-enrichment.service.ts` | `TrackingV5EnrichmentService.enrich()` -> `{ emitV5Keys, v5 }`; `publicItemsOf`, `firstNameOf` |
| `services/api/src/public-store/reviews/dto/create-review.dto.ts` | `REVIEW_TAGS` (8), `REVIEW_COMMENT_MAX = 280`, `CreatePublicReviewDto` |
| `services/api/src/public-store/reviews/store-order-review.service.ts` | `submit`, `redactExpiredComments` (executor LGPD), `list`, `summary`, `comentarioLimpo`, `etiquetas`, `REVIEW_HOURLY_CAP_PER_BRANCH = 120`, `REVIEW_COMMENT_RETENTION_DAYS = 365` |
| `services/api/src/public-store/reviews/public-review.controller.ts` | `POST /public/v1/s/:storeSlug/t/:trackingToken/review` |
| `services/api/src/public-store/reviews/reviews-admin.controller.ts` | `GET /v1/storefront/reviews`, `GET /v1/storefront/reviews/summary` |
| `services/api/src/public-store/reviews/store-order-review.service.spec.ts` | 13 casos: terminal-only (4 cenarios), janela (limite e deliveredAt da corrida), idempotente, corrida P2002, teto 503, desligado 404, token 404, agregado, vocabulario, bonus falhar nao desfaz, redacao aos 365 d sem tocar o agregado |
| `services/api/src/public-store/loyalty/dto/loyalty-admin.dto.ts` | `UpdateLoyaltyProgramDto`, `CreateLoyaltyRewardDto`, `UpdateLoyaltyRewardDto` |
| `services/api/src/public-store/loyalty/loyalty.service.ts` | `LoyaltyService` (implementa `LoyaltySummaryProvider`), puras `phonesMatch`, `pointsForOrder`, `availableAtFor`, `parseLevels`, `levelFor`, `isTerminalSuccess`, constantes `LOYALTY_KIND`, `ON_DELIVERY_MATURATION_MS`, `EARN_SWEEP_HORIZON_MS` (7 d), `REVERSE_SWEEP_HORIZON_MS` (30 d), `REWARD_COUPON_VALIDITY_MS` (30 d) |
| `services/api/src/public-store/loyalty/public-loyalty.controller.ts` | `POST /public/v1/s/:storeSlug/me/loyalty/redeem/:rewardId` |
| `services/api/src/public-store/loyalty/loyalty-admin.controller.ts` | `GET/PUT /v1/storefront/loyalty`, `GET/POST /v1/storefront/loyalty/rewards`, `PATCH/DELETE /v1/storefront/loyalty/rewards/:id` |
| `services/api/src/public-store/loyalty/loyalty.service.spec.ts` | 22 casos (§5) |
| `services/api/src/public-store/loyalty/loyalty.integration.spec.ts` | Postgres real: credito 1x + maturacao; 2 resgates simultaneos em 2 conexoes -> 1 cupom |
| `services/api/src/couriers/dto/courier-share-consent.dto.ts` | `{ accepted: boolean, consentVersion: string(1..40, [A-Za-z0-9._-]) }` |
| `services/api/src/couriers/courier-share-consent.service.ts` | `read(run)`, `record(run, dto, now)` |
| `services/api/src/couriers/courier-share-consent.controller.ts` | `GET|POST /public/v1/run/:token/share-consent` |
| `services/api/src/couriers/courier-share-consent.service.spec.ts` | 4 casos |

## 2. Arquivos modificados (append-only / cirurgicos; outros agentes tambem editam varios deles)

| Arquivo | O que mudou |
|---|---|
| `services/api/src/public-store/public-order-tracking.ts` | `PublicTrackingV5Keys`, `TrackingV5Snapshot`, `COURIER_POSITION_FRESH_MS`, `emitsTrackingV5Keys` (regra D30 escrita ao lado), `ProjectPublicTrackingOptions`; `TrackingSnapshot.ticket.tableId?`, `.delivery.dispatchedAt?/deliveredAt?`, `.v5?`; `projectPublicTracking(snapshot, now, { emitV5Keys })` — retorno historico intacto |
| `services/api/src/public-store/public-order-tracking.spec.ts` | asserçao pinada dos 13 mantida (+ com `emitV5Keys: false`); bloco novo "as onze chaves da Loja App v5 (D30)" (11 casos) e "emitsTrackingV5Keys (D30)" (2 casos) |
| `services/api/src/public-store/public-store.module.ts` | imports + 4 controllers + 4 providers + `{ provide: LOYALTY_SUMMARY_PROVIDER, useExisting: LoyaltyService }` + exports `StoreOrderReviewService`, `LoyaltyService` |
| `services/api/src/couriers/couriers.module.ts` | `CourierShareConsentController/Service`, providers `CourierLinkGuard`, `ReleaseCapabilityGuard` |
| `services/api/src/auth/route-authentication-contract.spec.ts` | +4 linhas em `EXPECTED_PUBLIC_ROUTES` (review, redeem, share-consent GET/POST) com motivo |
| `services/api/src/auth/route-authority-inventory.spec.ts` | +12 linhas nas posicoes ORDENADAS (a lista e comparada ja ordenada): 1 DELETE, 1 GET run, 4 GET storefront, 1 PATCH, 1 POST run, 2 POST s/, 1 POST storefront, 1 PUT storefront |
| `services/api/src/domain-events/http-idempotency-route-inventory.spec.ts` | +3 entradas no mapa "domain-owned core" (`public-order.review`, `loyalty.redeem`, `courier-run.share-consent`) + comentario com meus +7 em total/required. **Sha/numeros NAO repinados** (convencao da B1; quem fecha a onda repina UMA vez) |
| `scripts/check-public-store-isolation.mjs` | `TENANT_WIDE_ALLOWLIST` +16 entradas (`loyalty/loyalty.service.ts`); `GLOBAL_SWEEP_ALLOWLIST` +4 (`PublicOrderTicket.groupBy`, `RefundIntent.groupBy`, `LoyaltyProgram.findMany` em loyalty; `StoreOrderReview.groupBy` em reviews). Mecanismo intocado |
| `services/api/src/background-jobs/background-jobs.types.ts` | `BackgroundJobName.LoyaltyReconcile = 'loyalty.reconcile'`, `StoreOrderReviewRedact = 'store-order-review.redact'`; 2 definicoes (lane **critical**, prioridades 45/60, `LOYALTY_RECONCILE_INTERVAL_MS` 5 min / `STORE_ORDER_REVIEW_REDACT_INTERVAL_MS` 24 h, `*_ENABLED` `auto`) |
| `services/api/src/background-jobs/background-job.processor.ts` | imports; ctor +2 `@Optional()` POR ULTIMO (`loyalty`, `storeOrderReviews`); 2 `case` em `executeHandler`; 2 `case` em `isEnabled` |
| `services/api/src/background-jobs/dead-letter-disposition.ts` + `.spec.ts` | `SelfSuperseding` para os dois (o proximo tique refaz inteiro) |
| `services/api/src/background-jobs/background-jobs-priority.spec.ts` | `[LoyaltyReconcile, 45], [StoreOrderReviewRedact, 60]` |
| `services/api/src/database/tenant-context.service.ts` | `BACKGROUND_SYSTEM_SCOPE_SUBJECTS` +2 |
| `services/api/src/data-retention/retention-policy.spec.ts` | `StoreOrderReview` SAIU de `EXECUTORES_PENDENTES`; `it.todo` da B3 removido (a prova vive no spec do servico) |
| `services/api/test/jest-integration.json` | `<rootDir>/public-store/loyalty/loyalty.integration.spec.ts` |

## 3. CONTRATOS para a loja (ondas 2/3) e a aba admin (onda 4)

### 3.1 `GET /public/v1/s/:slug/t/:token` — as 11 chaves opcionais (D30)

Emitidas SO quando `TRACKING_V5_KEYS_EMIT_AFTER` (ISO-8601, env da API) esta definida e `now >= ela`; ausente/vazia/invalida = nao emite (fail-closed). Quando emitidas, vem DEPOIS das 13 historicas, nesta ordem:

| chave | tipo | quando tem valor |
|---|---|---|
| `acceptedAt` | ISO \| null | ticket ACEITO (`reviewedAt`); recusado = null |
| `readyAt` | ISO \| null | `max(OrderItem.readyAt)` do pedido |
| `dispatchedAt` | ISO \| null | `DeliveryOrder.dispatchedAt` |
| `deliveredAt` | ISO \| null | so no `ENTREGUE`: `DeliveryOrder.deliveredAt` ou `max(OrderItem.deliveredAt)` (retirada/mesa) |
| `items` | `[{ name, quantity, unitCents }]` \| null | `publicTrackingShowsItems` (default true); nunca `note`/`modifiers` |
| `courier` | `{ firstName, vehicle }` \| null | so `SAIU_PARA_ENTREGA` E `publicTrackingShowsCourier` E consentimento do entregador |
| `courierPosition` | `{ latitude, longitude, at }` \| null | idem + ESTE pedido e a proxima parada + leitura <= 120 s; 4 casas |
| `mapImageUrl` | string \| null | idem + `publicTrackingShowsMap` + `MAPBOX_PUBLIC_TOKEN` + teto do mes nao estourado |
| `review` | `{ rating }` \| null | avaliacao ja enviada por este ticket |
| `serviceMode` | `'TABLE'` \| null | ticket com `tableId` |
| `tableLabel` | string \| null | `RestaurantTable.name` ou `"Mesa <code>"` |

**Costura pendente em `public-store.controller.ts#track()`** (arquivo da B1; verificador ou B1 aplica — 2 passos):
1. Injetar `@Optional() private readonly trackingV5?: TrackingV5EnrichmentService` POR ULTIMO no construtor de `PublicStoreController` (import de `./tracking-v5-enrichment.service`).
2. Trocar o `return projectPublicTracking({...}, new Date())` por:
```ts
const now = new Date();
const retrato = { ticket, order, delivery, charge, refundIntent, prepMinutes: ... };
const extra = this.trackingV5
  ? await this.trackingV5.enrich({ tenantId: store.tenantId, branchId: store.branchId, ticketId: ticket.id, orderId: ticket.orderId, channel: ticket.channel, step: journeyStepOf(retrato), now })
  : { emitV5Keys: false, v5: null };
return projectPublicTracking({ ...retrato, v5: extra.v5 }, now, { emitV5Keys: extra.emitV5Keys });
```
(`journeyStepOf` ja e exportado de `./public-order-tracking`.) Sem a costura o `GET /t/:token` continua exatamente como hoje — nenhuma chave nova sai, o que e o comportamento correto ate o dono fixar `TRACKING_V5_KEYS_EMIT_AFTER` >= 24 h apos o ultimo deploy da loja que alargou `allowedKeys`.

### 3.2 Avaliacao — `POST /public/v1/s/:storeSlug/t/:trackingToken/review`

- Guards: `PublicStoreGuard`. `@Throttle 5/600 s` por IP, `@RateLimitFailClosed`, `@RequireIdempotency({ scope: 'public-order.review' })` (header `Idempotency-Key` obrigatorio), `Cache-Control: no-store`.
- Body: `{ rating: 1..5 (int), tags?: ('SABOR'|'TEMPERATURA'|'EMBALAGEM'|'RAPIDEZ'|'PORCAO'|'DEMOROU'|'FRIO'|'FALTOU_ITEM')[] (<= 8), comment?: string <= 280 }`.
- 201 `{ rating: number, tags: string[], thanksPoints: number }` (`thanksPoints` = pontos do clube creditados; 0 sem clube/conta; o segundo envio devolve a PRIMEIRA avaliacao com `thanksPoints: 0`).
- Erros: 404 (filial com `publicReviewsEnabled=false` OU token desconhecido — uniforme); 409 `{ code: 'REVIEW_NOT_TERMINAL' }` (passo != ENTREGUE); 409 `{ code: 'REVIEW_WINDOW_CLOSED' }` (> `publicReviewWindowDays` apos `DeliveryOrder.deliveredAt` ou `Order.updatedAt`); 503 (>= 120 avaliacoes/h na filial); 400 (DTO).
- Comentario passa por `comentarioLimpo` (tags HTML removidas, `sanitizeText`, espacos colapsados).

### 3.3 Clube — publico

`POST /public/v1/s/:storeSlug/me/loyalty/redeem/:rewardId`
- Guards: `PublicStoreGuard, StoreCustomerGuard, StoreCustomerAccountThrottleGuard` (B2) + `@RequireCustomerSession()`; `Authorization: Bearer <sessao>`; `@Throttle 5/600 s` IP; `@AccountThrottle 10/600 s` por conta; `@RateLimitFailClosed`; `@RequireIdempotency({ scope: 'loyalty.redeem' })`.
- 201 `{ couponCode: 'CLUBE-XXXXXXXX', expiresAt: ISO (+30 d), costPoints: number, remainingPoints: number }`.
- Erros: 401 (sessao — B2), 404 (clube desligado / recompensa inexistente ou inativa), 409 `LOYALTY_INSUFFICIENT_POINTS` (saldo DISPONIVEL < custo; imaturos nao contam), 409 `LOYALTY_REWARD_UNAVAILABLE` (produto inativo).
- O cupom: `Coupon` FIXED, `amountOffCents = minSubtotalCents = Product.priceCents`, `maxRedemptions = maxRedemptionsPerPhone = 1`, `startsAt = now`, `endsAt = +30 d`, `isPublic=false`, `headline = nome da recompensa`, `storeCustomerAccountId = conta`, `branchId = filial do produto` (a recompensa e da rede; o produto e de UMA filial). `resolveForQuote/Order` da B1 recusam sem a sessao da conta (S-13).

`GET /me` (B2) → `loyalty`: `LoyaltyService.summaryFor({ tenantId, accountId })` → `{ points, level, nextReward: { name, costPoints } | null } | null` (null = clube desligado). `points` = saldo DISPONIVEL (total - imaturos); `level` pelos `levels` do programa sobre o saldo TOTAL.

### 3.4 Clube e avaliacoes — admin

| Rota | Permissao | Body / resposta |
|---|---|---|
| `GET /v1/storefront/loyalty` | `tenant.manage` | `LoyaltyProgramView`: `{ enabled, name, pointsPerReal, ratingBonusPoints, maxPointsPerDay, levels: [{name, minPoints}], pointsExpireMonths, customerLoginResolved, rewards: LoyaltyRewardView[] }` (sem linha no banco devolve os defaults do §2.8 e `enabled: false`) |
| `PUT /v1/storefront/loyalty` | `tenant.manage` (+ `Idempotency-Key`, namespace `loyalty-admin`) | `UpdateLoyaltyProgramDto` (todos opcionais): `enabled`, `name <= 24`, `pointsPerReal 1..100`, `ratingBonusPoints 0..1000`, `maxPointsPerDay 1..100000`, `levels` (<= 5, `minPoints` crescente, `name <= 16`), `pointsExpireMonths 0..36`. 422 `LOYALTY_REQUIRES_CUSTOMER_LOGIN` se `enabled: true` sem `PUBLIC_CUSTOMER_LOGIN` resolvido. Auditoria `loyalty.program_updated`. Devolve a view |
| `GET /v1/storefront/loyalty/rewards` | `tenant.manage` | `LoyaltyRewardView[]` = `{ id, name, emoji, imageUrl, costPoints, productId, active, sortOrder }` (ativas depois inativas) |
| `POST /v1/storefront/loyalty/rewards` | `tenant.manage` | `CreateLoyaltyRewardDto`: `name 1..40`, `emoji?` (<= 4 pontos de codigo, `storefrontEmojiProblem` da B1), `imageUrl?` (https + origem `MEDIA_PUBLIC_BASE_URL`, regra da B1), `costPoints 1..100000`, `productId` (produto ATIVO da rede; 400 `LOYALTY_REWARD_PRODUCT_INVALID`), `active?`, `sortOrder?`. 409 `LOYALTY_PROGRAM_MISSING` se o programa nunca foi salvo. Auditoria `loyalty.reward_created` |
| `PATCH /v1/storefront/loyalty/rewards/:id` | `tenant.manage` | `UpdateLoyaltyRewardDto` (parcial). 404. Auditoria `loyalty.reward_updated` |
| `DELETE /v1/storefront/loyalty/rewards/:id` | `tenant.manage` | `{ deleted: true }`. Auditoria `loyalty.reward_deleted` |
| `GET /v1/storefront/reviews?page&limit` | `branch.manage` (filial do JWT; 400 sem filial) | `{ items: [{ id, rating, tags, comment, displayCode, createdAt }], page, limit (1..100, default 20), total }` — NUNCA nome/telefone |
| `GET /v1/storefront/reviews/summary` | `branch.manage` | `{ average: number\|null (1 casa), count, tags: Record<TAG, n> (ultimas 500), minReviews, enabled, windowDays }` — de `publicRatingSum/Count` materializados |

Settings/capabilities que estas telas leem/escrevem (todos ja existem no schema da 1a): `BranchSettings.publicReviewsEnabled`, `publicReviewWindowDays`, `publicShowRating`, `publicRatingMinReviews`, `publicRatingSum/Count` (somente leitura), `publicTrackingShowsItems/Courier/Map`, `publicTrackingMapMonthlyCap`; `LoyaltyProgram.*`; `LoyaltyReward.*`. Envs: `TRACKING_V5_KEYS_EMIT_AFTER` (nova, nao declarada em `env.schema.ts` — string livre lida por `ConfigService`; ver §7), `MAPBOX_PUBLIC_TOKEN` (existente), `LOYALTY_RECONCILE_INTERVAL_MS/_ENABLED`, `STORE_ORDER_REVIEW_REDACT_INTERVAL_MS/_ENABLED` (config livre, como os irmaos `PAYMENT_RECONCILE_*`).

### 3.5 Consentimento do entregador (portal) — para a onda da tela do portal

- `GET /public/v1/run/:token/share-consent` → `{ accepted: boolean, consentVersion: string|null, consentAt: ISO|null }`.
- `POST /public/v1/run/:token/share-consent` body `{ accepted: boolean, consentVersion: string }` (+ `Idempotency-Key`, scope `courier-run.share-consent`) → mesma vista. `accepted: false` limpa as DUAS colunas.
- Guards: `ReleaseCapabilityGuard(COURIER_LINK)` + `CourierLinkGuard` (mesma porta do portal; 404 uniforme pelo `CourierPortalNotFoundFilter`). `@Throttle 30/60 s` (GET) e `10/60 s` (POST).
- Efeito: `courier`, `courierPosition` e `mapImageUrl` do `GET /t/:token` do cliente so saem com `accepted` E `publicTrackingShowsCourier` da filial. A tela em `apps/menu/src/courier/*` (interruptor + texto do aviso com versao) NAO e desta onda.

### 3.6 Gancho da transicao terminal (para a onda que quiser credito imediato)

`LoyaltyService.creditTerminalSuccess({ tenantId, branchId, ticketId })` — seguro de chamar N vezes (indice parcial). Pontos de chamada candidatos (arquivos de outras frentes, NAO editados): `delivery/courier-link.service.ts#reportDelivered` (~L2303, apos `applyEffectsWithin`), `delivery/delivery.service.ts#settleDeliveryWithin` (~L5203), e o passe da retirada (`kitchen/pass-release-policy` → `Order.status = DELIVERED`). Hoje a VARREDURA (`sweepEarn`, 5 min, horizonte 7 d) e a garantia — o ticket e pedido/corrida sao lidos e `journeyStepOf === 'ENTREGUE'` decide.

## 4. Decisoes e desvios do plano (com o motivo)

1. **Costura do `track()` nao feita** — `public-store.controller.ts` e da B1 nesta onda. Entreguei o servico + as 2 linhas (§3.1). Sem ela nada muda no `GET /t/:token` (D30 fail-closed) — comportamento correto ate o carimbo.
2. **EARN no ENTREGUE por gancho + varredura** — os arquivos da transicao terminal nao sao desta frente; a varredura e o caminho garantido (atraso <= 5 min), o gancho fica exposto (§3.6). Idempotencia pelo indice parcial nos dois.
3. **`pointsBalance` = saldo TOTAL (inclui imaturos); disponivel = total - `SUM(deltaPoints WHERE availableAt > now)`** — o schema congelado nao tem "aplicado" por lancamento; o CAS do resgate exige `pointsBalance >= custo + imaturos`, sob `pg_advisory_xact_lock(hashtextextended('loyalty-account:<tenant>:<conta>', 0))` tomada tambem no EARN/REVERSE/EXPIRE.
4. **EXPIRE por INATIVIDADE** (nenhum EARN em `pointsExpireMonths`) zera o saldo inteiro — a unica regra de expiracao provavel sem FIFO por lancamento; lotes de 200 contas/tenant/passada.
5. **REVERSE ate o saldo** (`min(ganho, pointsBalance)`; o CHECK `>= 0` e a segunda rede); sem saldo para reverter nada e escrito e a passada seguinte tenta dentro do horizonte de 30 d.
6. **Teto de avaliacoes por hora = constante 120** (o plano previa coluna; schema congelado).
7. **`LoyaltyProgram` sem chave de identidade natural**: o gate exige uma alem de `tenantId`; leio o programa por `enabled: true` e, no admin, `enabled: false` como segunda consulta; escrita por `id`. Nenhuma mudanca no mecanismo do gate. Recompensas do admin em duas leituras (`active: true` / `false`).
8. **Jobs na lane CRITICA** (nao analitica): um job `auto` numa lane opcional tornava a lane obrigatoria e derrubava `background-jobs-observability.service.spec.ts` (`ready: false`); os irmaos de dinheiro ja moram na critica. Disposicao `SelfSuperseding` (o proximo tique refaz inteiro).
9. **Cupom do resgate: `minSubtotalCents = priceCents`** — o motor de cupom nao sabe exigir "produto X na sacola"; o piso garante que o desconto nunca supera a compra. Sem coluna nova.
10. **`courierPosition` a 4 casas** (tarefa) e nao 3 (S-04); frescor 120 s; `courier` so em `SAIU_PARA_ENTREGA`.
11. **Alerta do mapa escrito com Prisma direto** (`operationalAlert.findFirst` ativo + `create`, tipo `PUBLIC_TRACKING_MAP_CAP_REACHED`, `metadata.module = 'SYSTEM'`) em vez de importar `OperationalAlertsModule` no storefront (arrasta Settings/DomainEvents/EdgePrint/Ifood para o grafo).
12. **Sha/numeros do `http-idempotency-route-inventory.spec.ts` NAO repinados** — convencao escrita pela B1 no proprio arquivo; meus +7 estao comentados la.
13. **`TRACKING_V5_KEYS_EMIT_AFTER` nao entrou em `env.schema.ts`** (arquivo da 1a; a onda nao previu a env). Lida por `ConfigService.get` como string; ausente = nao emite. Item aberto (§7).
14. **Motivo do `@PublicRoute` do consentimento cita "canal externo (iFood) ... chegou ao cliente"** porque `route-authentication-contract.spec.ts` exige as tres frases em TODA rota `/public/v1/run/:token`; o texto diz, verdadeiramente, que ESTAS rotas nao produzem comando para fora.

## 5. Specs (plano §8 B9/B10/B12/15a) — o que cada uma prova

- `loyalty.service.spec.ts` (22): puras (`phonesMatch` 3 grafias, `pointsForOrder` sem taxa, `availableAtFor`, `isTerminalSuccess` = tela, niveis); **nao credita no ACEITE**; **credita 1x no ENTREGUE** (2a chamada = 0, 1 linha); **maturacao** (porta +24 h, online agora; `summaryFor` mostra so o disponivel); **telefone diferente = 0**; **teto do dia** (100 -> corta, proximo = 0); desligado/sem conta/lapide = 0; **varredura** credita ENTREGUE (retirada e corrida DELIVERED), ignora READY, idempotente; bonus da avaliacao 1x/nunca sem conta/telefone/bonus 0; **resgate** cupom FIXED preso a conta; **2 resgates simultaneos → 1 cupom, 1 REDEEM, 1 debito, outro 409**; imaturos nao pagam; recompensa/produto inativos; **REVERSE** ate o saldo 1x, NOT_CAPTURED nada; **EXPIRE** parada sim/ativa nao/2a passada nada, `pointsExpireMonths=0` nunca; admin: ligar exige login resolvido, niveis crescentes, recompensa exige produto ativo, CRUD audita.
- `store-order-review.service.spec.ts` (13): §1.
- `public-order-tracking.spec.ts` (+13): 13 chaves com e sem interruptor; 24 chaves na ordem em 4 estados; pagamento byte-identico; retrato cheio; **negativa em profundidade** (plate/phone/document/photoUrl/destination/note/...); posicao some fora da parada atual, velha, fora da rua (inclusive ENTREGUE junto com courier/mapa); 11 nulos honestos; recusado sem `acceptedAt`; mesa; retirada concluida; D30 3 ramos.
- `tracking-map.spec.ts` (8): §1.
- `courier-share-consent.service.spec.ts` (4): §1.
- `loyalty.integration.spec.ts` (2, registrado em `jest-integration.json`): credito 1x + maturacao contra o indice parcial real; **2 conexoes, 2 resgates simultaneos → 1 cupom** (advisory lock + CAS reais).
- 15a: `redactExpiredComments` declarado em `store-order-review.service.ts`; `retention-policy.spec.ts` verde com a pendencia removida. 15b: os dois jobs no registro (types, processor, disposicao, prioridade, subjects).

## 6. Gates — comandos, duracoes e tails REAIS

Preludio: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"` (`node -v` = v22.23.3), `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`, `REDIS_URL=redis://127.0.0.1:6379`.

### 6.1 `pnpm --filter api typecheck` (32 s, rodado DEPOIS da ultima edicao)
```
$ tsc --noEmit -p tsconfig.build.json
real    0m32.245s
```

### 6.2 Freeze do trilho + specs B3 — `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze src/public-store/tracking-map src/public-store/public-order-tracking src/public-store/reviews src/public-store/loyalty src/couriers/courier-share-consent` (5 s)
```
Test Suites: 6 passed, 6 total
Tests:       145 passed, 145 total
Time:        2.66 s, estimated 3 s
```
(Primeira rodada 143/145: `sanitizeText` nao remove tags HTML → `comentarioLimpo` passou a remove-las como `publicRejectReason`; e `toMatchObject({ branchId: undefined })` no EXPIRE — asserçao reescrita.)

### 6.3 Registro dos jobs e inventarios — `... --runInBand src/background-jobs src/auth/route-authentication-contract src/auth/route-authority-inventory src/config/homologation-deploy-preflight` (17 s)
```
Test Suites: 29 passed, 29 total
Tests:       280 passed, 280 total
```
(Rodada anterior 3 falhas: `background-jobs-observability.service.spec.ts` `ready: false` com os jobs na lane analitica → lane critica; `route-authentication-contract` exigindo "canal externo/ifood/chegou ao cliente" em toda rota `/run/:token` → motivo reescrito, §4.14.) `src/data-retention/retention-policy` + `src/database/tenant-context` + `src/database/grafo-de-injecao`: verdes na mesma rodada (31 suites / 324 testes com os 3 vermelhos acima, todos corrigidos).

### 6.4 `pnpm check:public-store-isolation` (2,5 s)
```
[public-store] autoteste do gate: 32 casos OK (inclui a leitura cross-tenant que a versao anterior aprovava).
[public-store] 71 arquivos, 265 queries analisadas, 0 violacoes, 6 varredura(s) global(is) autorizada(s), 35 leitura(s) de tenant inteiro autorizada(s).
[public-store] OK — baseline zero mantido.
```

### 6.5 `pnpm check:tenant-isolation` (2,9 s) · `pnpm check:tenant-query-scoping` (3,6 s)
```
[tenant-isolation] OK: 188 models classified, 86 critical relations composite, 164 constraints validated by migration.
[tenant-scoping] 2776 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.
[tenant-scoping] OK — nenhuma query nova sem tenantId.
```

### 6.6 `pnpm check:integration-registration` (3 s) — ❌ por entrada da B2
```
[integration-specs] FALHA — spec fora de toda suite:
  ✗ services/api/test/jest-integration.json aponta para <rootDir>/public-store/customer/store-customer.integration.spec.ts, que nao existe mais.
```
A minha entrada (`public-store/loyalty/loyalty.integration.spec.ts`) esta registrada e o arquivo existe; a linha acusada e da B2 (spec ainda nao escrito no momento da medicao). Reverifica quando a B2 fechar.

### 6.7 Integracao — spec unico em banco descartavel (29 s; `pretest:db-suite` pulado SO porque o gate acima esta vermelho pela entrada da B2; runner da casa com `npm_execpath=.../@pnpm/exe/pnpm.exe`)
`node ./test/run-db-suite.mjs ./test/jest-integration.json --runInBand public-store/loyalty/loyalty.integration`
```
[db-test] Created disposable database mawall_test_20260930010302411_744c19eb0fa8.
Applying migration `20260929160000_indice_telefone_do_ticket`
All migrations have been successfully applied.
Test Suites: 1 passed, 1 total
Tests:       2 passed, 2 total
Time:        2.168 s
[db-test] Dropped disposable database mawall_test_20260930010302411_744c19eb0fa8.
```

### 6.8 Suite unitaria INTEIRA — `pnpm --filter api test` (log: `scratchpad/waves/b3-unit-full.log`)
(4 min 43 s, com B1 e B2 escrevendo no mesmo working tree)
```
Test Suites: 2 failed, 697 passed, 699 total
Tests:       4 failed, 1 todo, 9689 passed, 9694 total
Time:        280.164 s, estimated 292 s
real    4m43.333s
exit=1
```
As duas suites vermelhas NAO sao desta frente:
- `src/domain-events/http-idempotency-route-inventory.spec.ts` (3 casos): o digest/numeros pinados (convencao da B1: repinar UMA vez ao fechar a onda — §4.12) e as rotas da B2 ainda sem linha nos mapas (`auth/otp/*`, `auth/logout` em skips `AUTH_PROTOCOL`; `PUT /me`, `PUT|DELETE /me/addresses` no mapa "domain-owned core"). Meus 3 mapas ja passam (rodada isolada: os unicos diffs restantes sao os da B2 e o digest).
- `src/public-store/delivery-quote.spec.ts` (1 caso, "PUBLIC_COUPON off fecha tambem a cotacao de retirada"): `resolveForQuote` passou a receber `accountId: null` (plumbing do Bearer opcional da B2 sobre o servico da B1) e o spec antigo nao espera a chave. Nao toquei.
Todos os specs da B3 e os inventarios de rota/jobs/retencao estao verdes dentro desta rodada.

## 7. Itens em aberto

- **Costura do `track()`** (§3.1) — 2 linhas em `public-store.controller.ts` (B1/verificador).
- **`TRACKING_V5_KEYS_EMIT_AFTER`** — declarar em `env.schema.ts` (`z.string().datetime().optional()`) e `.env.example`, e no dia certo o dono fixa >= 24 h apos o ultimo deploy da loja que alargou `allowedKeys` (D30). Sem a env nada e emitido.
- **`check:integration-registration`** vermelho pela entrada da B2 sem arquivo (§6.6).
- **`http-idempotency-route-inventory.spec.ts`**: repinar `total/required/explicitSkip/sha256` UMA vez ao fechar a onda (B1 + B2 + B3); meus +7 comentados no arquivo. Os 3 mapas de escopo (`public-order.review`, `loyalty.redeem`, `courier-run.share-consent`) ja estao la.
- **`delivery-quote.spec.ts`** falhou na suite inteira ("PUBLIC_COUPON off fecha tambem a cotacao de retirada") — arquivo da B1, nao toquei.
- **Gancho imediato do EARN** (§3.6) nos arquivos de entrega/passe — opcional; a varredura garante em <= 5 min.
- **Tela do portal do entregador** para o consentimento (§3.5) — onda seguinte.
- **Alerta de nota <= 2 na Central** (§2.9 "later") — nao feito; `alerts-engine.service.ts` nao e desta frente.
- **`PUBLIC_TRACKING_MAP_CAP_REACHED`** nao esta em `alert.constants.ts`/`ALERT_MODULE_BY_TYPE` (cai em `SYSTEM`) nem tem copy no painel (`StorefrontAlert.tsx`) — onda 4 decide.
- **Token Mapbox restrito por URL** e **aviso de privacidade nomeando a Mapbox** (S-04 (4)/(6), S-11) — runbook/dono, fora do codigo desta frente.
