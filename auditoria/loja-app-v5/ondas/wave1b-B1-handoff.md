# Wave 1b · B1 — handoff: vitrine, catálogo, config, cupons e agendamento (Loja App v5)

Escrito em 29/09/2026 pelo agente B1 da onda 1b. Raiz do monorepo: `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os` (caminhos relativos a ela). Branch `feat/loja-app-v5`. **Nada foi adicionado ao índice nem commitado** (regra 7). O working tree é COMPARTILHADO com B2 (`public-store/customer/**`, `messaging/**`, Bearer no controller) e B3 (`public-store/loyalty/**`, `reviews/**`, `tracking-map.ts`, couriers) — o `git status` mostra os arquivos deles junto dos meus; a lista da §1 é só a minha posse.

Plano de referência: `scratchpad/phase1/09-plan-v1.md` §2.1–2.7, §3.2, §3.3, §6 "Wave 1b B1", D2–D4, D6, D11–D13, D20, D22, D27; nomes finais de modelo/coluna do handoff da 1a (`wave1a-handoff.md` §3).

## 0. Resumo em uma tela

- **`GET /s/:slug`** ganhou as 19 chaves da §3.2 (mais `contactViaWhatsApp`, `fulfillment.table` e as 6 `capabilities.*`), montadas por um serviço NOVO (`PublicStoreVitrineService`) injetado `@Optional()` por ÚLTIMO no controller — sem ele (specs por posição) o payload publica a vitrine "desligada" (`VITRINE_OFF`). `tenantRef` é HMAC com o keyring da loja; `location` só com `publicShowDistance`; nada de `iconUrl`; `publicStorePauseReason` nunca sai (integração prova).
- **`GET /s/:slug/menu`**: `categories[].note`, `items[].tags/isNew/builderKind`, `modifierGroups[].pricingMode`, `options[].imageUrl`; `priceFromCents` em `MAX_OF_SELECTED` = base + sabor mais barato (uma vez).
- **3 rotas anônimas novas** em `public-catalog.controller.ts`: `GET /s/:slug/branches` (irmãs do tenant, cache 25 s por tenant, ETag, coordenada só onde `publicShowDistance`), `GET /s/:slug/coupons` (projeção fechada, lista vazia com `PUBLIC_COUPON` off), `GET /s/:slug/table/:tableToken` (`{tableLabel, sessionOpen}`, 404 uniforme, `no-store`; **wiring completo, lê `TableQrToken` por SHA-256 do token — 1c só precisa emitir tokens com `hashTableToken`**). Declaradas nos dois inventários; 3 entradas na `TENANT_WIDE_ALLOWLIST`.
- **Admin**: `UpdateStorefrontDto` + `StorefrontAdminService.get()/update()` com as 33 chaves novas e as regras cruzadas (mesa ⇒ QR ativo; distância ⇒ coordenada; destaque ⇒ categoria ativa da filial, anterior limpa; sugestões ⇒ produtos ativos da filial); **D20** corrigido (`onlinePixMode` OFFERED, `acceptsOnlineCard` true, `paymentFirst` true); **regra de origem de imagem** em TODO campo de imagem (logo/capa legadas, banner, story, complemento) + relatório único `scripts/report-storefront-image-origins.mjs`; `PUT /v1/storefront/config/free-delivery`; CRUD auditado de banners e stories (`/v1/storefront/banners|stories`, `PUT …/order`).
- **Cupons**: `isPublic/isWelcome/firstOrderOnly/headline/description` no DTO, no admin e nas regras (`refuseCouponDraft`: público exige título+teto+fim+cota; boas-vindas exige público+primeiro pedido; um boas-vindas ativo por filial com frase legível); `resolveForQuote/resolveForOrder` recebem `accountId | null` (cupom preso a conta recusado sem a sessão dela) e `resolveForOrder` aplica `firstOrderOnly` → 422 `PUBLIC_COUPON_UNAVAILABLE` ANTES do ticket (conta ⇒ tenant-wide; sem conta ⇒ telefone na filial E IP 24 h).
- **Pedido**: `pricingMode` atravessa `resolveModifiers` (MAX cobra só o mais caro, retrato soma exatamente `extraCents`); agendamento lê `publicSchedule*` (desligar ⇒ 400; piso/teto da filial); **capacidade do slot e teto por IP dentro de `admitirEEscrever`** (409); captcha estrito para agendado (uma linha no `create()` do controller, ver §5).
- **Congelamento intacto**: `payment-rail-freeze.spec.ts` 23/23 depois de todas as edições.
- Gates (tails em §6): typecheck ✅ (meus arquivos; 3 erros restantes são de B3), unit dos módulos tocados ✅ 357/357, unit COMPLETA (§6.3), isolamento ✅ para meus arquivos (19 violações restantes = `loyalty/`, `reviews/`, `customer/`, `tracking-*` em andamento), tenant-isolation ✅, tenant-query-scoping ✅, integration-registration ✅ (quando rodei; B3 depois criou `loyalty.integration.spec.ts` sem registrar), integração nova ✅ 4/4.

## 1. Arquivos

### 1.1 Criados (todos meus)
| Arquivo | O que é |
|---|---|
| `services/api/src/public-store/storefront-vitrine.ts` | regras PURAS: vocabulários (`HOME_VARIANTS`, `VITRINE_GRADIENT_KEYS`, `BANNER_TARGET_KINDS`, `SCREEN_TARGETS`…), `storefrontEmojiProblem` (≤4 code points, `\p{Extended_Pictographic}|\p{Emoji_Component}|ZWJ`, rejeita U+202A–202E/2066–2069), `tenantRefOf` (HMAC-SHA256 base64url 22), `isLiveWindow`, `isNewProduct`, `isPubliclyListable`, `projectPublicCoupon`/`projectWelcomeCoupon` (projeções fechadas), `deriveFreeAboveCents`, `ratingOf`, `loyaltyLevelsOf`, `publicScheduleOf`, `vitrineTargetProblem`, `vitrineArtProblem` |
| `public-store/storefront-image-url.ts` | `assertMediaOriginUrl`/`normalizeImageUrlInput`: `https:` + `origin === new URL(MEDIA_PUBLIC_BASE_URL).origin`; sem a env → 400 `STOREFRONT_IMAGE_STORAGE_UNAVAILABLE`; origem errada → 400 `STOREFRONT_IMAGE_ORIGIN_REJECTED`; `null`/`""` limpa |
| `public-store/public-branches.service.ts` | irmãs (cache 25 s por tenant, LRU 256, ETag), `publicCoupons`, `resolveTable`, `hashTableToken` (SHA-256 hex), `closesAtOf` |
| `public-store/public-catalog.controller.ts` | as 3 rotas anônimas (`@PublicRoute` de classe ≥40 chars, `@UseGuards(PublicStoreGuard)`, `@Throttle`, `Cache-Control`, `@CurrentStore()` só) |
| `public-store/public-store-vitrine.service.ts` | `PublicStoreVitrineService.build(store, settings, release)` → `VitrinePayload`; `VITRINE_OFF` |
| `public-store/storefront-vitrine-admin.ts` | validação compartilhada de banner/story: arte, emoji, destino conferido no banco (produto/categoria ativos da filial, cupom pelo código normalizado, tela), janela |
| `public-store/storefront-banners.service.ts` / `.controller.ts` | CRUD + `reorder` (conjunto exato), teto 6, auditoria `storefront.banner_created|updated|deleted`, `storefront.banners_reordered` |
| `public-store/storefront-stories.service.ts` / `.controller.ts` | idem, teto 8, destino obrigatório PRODUCT/CATEGORY, auditoria `storefront.story_*`, `storefront.stories_reordered` |
| `public-store/dto/storefront-vitrine-item.dto.ts` | `CreateStorefrontBannerDto`, `UpdateStorefrontBannerDto`, `CreateStorefrontStoryDto`, `UpdateStorefrontStoryDto`, `ReorderVitrineItemsDto` |
| `public-store/dto/free-delivery.dto.ts` | `{ minSubtotalCents: int 0..MAX_PUBLIC_ORDER_CENTS | null }` |
| `scripts/report-storefront-image-origins.mjs` | relatório ÚNICO (só leitura) das imagens gravadas fora da origem: `Branch.publicStoreLogoUrl/CoverUrl`, `StorefrontBanner/Story/Modifier.imageUrl`; imprime tenant/filial/coluna/ORIGEM (nunca a URL inteira); exit 1 se houver violação |
| specs: `public-store/storefront-vitrine.spec.ts`, `public-branches.service.spec.ts`, `public-store-vitrine.service.spec.ts`, `storefront-banners.service.spec.ts`, `storefront-admin-v5.spec.ts`, `public-order-agendamento-v5.spec.ts`, `public-catalog.integration.spec.ts` (registrado), `coupons/coupons.service.first-order.spec.ts` | ver §4 |

### 1.2 Modificados (meus)
- `public-store/public-store.controller.ts` — import + `@Optional() vitrine` **por último** (B2 acrescentou `customerSessions` DEPOIS do meu, ordem final: …, `account`, `vitrine`, `customerSessions`); `select` de `BranchSettings` com as 23 colunas v5; `fulfillment.table`; `...vitrine.capabilities`; 18 chaves novas no payload depois de `paymentFirst`; **uma linha** em `create()`: `strict: onlinePayment || scheduledOrderRequiresStrictCaptcha(dto)`. Blocos `[freeze:*]` intocados (spec 23/23).
- `public-store/public-menu.service.ts` — tipos e projeções v5; `isMaxOfSelected`; `priceFromCentsOf` regra MAX; consulta `branchSettings.findFirst({publicNewBadgeDays})` disparada DEPOIS de vínculos/grupos e aguardada só na montagem dos itens (mantém a ordem de largada que `public-menu.parallel.spec.ts` fixa).
- `public-store/public-order.service.ts` (NÃO-pagamento) — `select` com `publicSchedule*`; `resolveSchedule(dto, horario, agora, publicScheduleOf(settings))` (desligado ⇒ 400 "Esta loja não aceita agendamento"); `admitirEEscrever` recebe `publicScheduleSlotMinutes/Capacity` e aplica capacidade do slot (409) + teto de 3 agendados abertos por IP (409); `pricingMode` no mapeamento dos grupos; `sourceIpHash` calculado antes do cupom e passado a `resolveForOrder` com `accountId: null` (B2 liga o fio); export `scheduledOrderRequiresStrictCaptcha`; constantes `MAX_OPEN_SCHEDULED_PER_IP = 3`, `SCHEDULED_PENDING_HOLD_MS = 15 min`.
- `public-store/storefront-admin.service.ts` / `.controller.ts` / `dto/update-storefront.dto.ts` — §3.2 abaixo; `@Optional() config?: ConfigService` por último; `setFreeDelivery`; `FREE_DELIVERY_COUPON_CODE = 'FRETEGRATISAUTO'`.
- `public-store/public-store.module.ts` — controllers `PublicCatalogController`, `StorefrontBannersController`, `StorefrontStoriesController`; providers `PublicBranchesService`, `PublicStoreVitrineService`, `StorefrontBannersService`, `StorefrontStoriesService`.
- `orders/modifier-selection.ts` — `MODIFIER_PRICING_MODES`, `ModifierPricingMode`, `pricingMode?` em `ModifierGroupRow`, passe MAX (quantidade >1 recusada, mais caro fica com o preço, demais a 0).
- `coupons/coupon-rules.ts` (+`ACCOUNT_MISMATCH`, `NOT_FIRST_ORDER`), `coupon-admin-rules.ts` (5 campos no `CouponDraft`, 8 recusas novas, `COUPON_HEADLINE_MAX`/`DESCRIPTION_MAX`), `coupons-admin.service.ts` (campos, `assertWelcomeSlotIsFree`, P2002 do índice parcial legível, `normalizeCopy`), `coupons.service.ts` (`COUPON_FIELDS` +2, `belongsToRequester`, `isFirstOrder`), `dto/create-coupon.dto.ts`, `dto/update-coupon.dto.ts`.
- `products/dto/create-product.dto.ts` (+`tags` ≤3×18, `builderKind`; constantes `PRODUCT_TAGS_MAX`, `PRODUCT_TAG_MAX_LENGTH`, `PRODUCT_BUILDER_KINDS` ANTES da classe — decorators leem na definição), `update-product.dto.ts`, `products.service.ts` (`normalizeProductTags` exportada), `categories/dto/*` (+`publicNote` ≤160), `categories.service.ts`, `modifier-groups/dto/*` (+`pricingMode`, `imageUrl` ≤500), `modifier-groups.service.ts` (`@Optional() config` por último; MAX exige `maxSelected ≥ 2`; `imageUrl` pela regra de origem).
- `auth/route-authentication-contract.spec.ts` (+3 linhas em `EXPECTED_PUBLIC_ROUTES`), `auth/route-authority-inventory.spec.ts` (+14 linhas **inseridas na posição ordenada** — o spec compara `sort()` do real com o array NA ORDEM do arquivo; append no fim reprovaria. Script usado: `scratchpad/waves/b1-inventory.mjs`).
- `scripts/check-public-store-isolation.mjs` — 3 entradas em `TENANT_WIDE_ALLOWLIST` (todas usadas: "3 leitura(s) de tenant inteiro autorizada(s)" quando só as minhas existiam).
- `services/api/test/jest-integration.json` — `public-store/public-catalog.integration.spec.ts`.
- specs ajustados deliberadamente: `public-store.controller.contract.spec.ts` (`fulfillment`/`capabilities` com as chaves novas + 2 casos "cabecalho da loja v5"), `public-menu.gallery|video|parallel.spec.ts` (mock `branchSettings`), `coupons/coupon-admin-rules.spec.ts` (`rascunho()` com os 5 campos + 5 casos), `orders/modifier-selection.spec.ts` (+4 casos MAX).

## 2. Contratos públicos (para a loja — ondas 2/3)

### 2.1 `GET /public/v1/s/:storeSlug` — chaves ADITIVAS (todas sempre presentes; ausente/nulo = desligado)
| Chave | Tipo | Regra |
|---|---|---|
| `tenantRef` | `string` (22 chars base64url) | HMAC-SHA256(`tenant-ref:<tenantId>`, keyring `current`). Estável por tenant, nunca o id. `""` só quando o serviço da vitrine não está montado |
| `network` | `{ name: string }` | `Tenant.publicNetworkName ?? Branch.name` |
| `branchLabel` | `string` | `Branch.publicStoreLabel ?? Branch.name` |
| `tagline` | `string \| null` | |
| `contactViaWhatsApp` | `boolean` | `publicContactViaWhatsApp` (não estava no plano como chave publicada; a tela precisa dele para `wa.me` — linha 115) |
| `variants` | `{ home: 'CAPA'\|'PROMO', product: 'PAGE'\|'SHEET', checkout: 'SINGLE'\|'STEPS' }` | string (valor desconhecido cai no padrão na tela) |
| `banners` | `Array<{ id, eyebrow, title, subtitle, imageUrl, focalX, focalY, gradientKey, emoji, targetKind, targetRef }>` | ≤6, só ativos e na janela, ordem `sortOrder`; `targetKind ∈ PRODUCT\|CATEGORY\|COUPON\|BUILDER\|SCREEN\|NONE`; `targetRef` = id / id / código do cupom / `coupons`\|`orders` / null |
| `stories` | `Array<{ id, label, imageUrl, gradientKey, emoji, targetKind, targetRef }>` | ≤8; `targetKind ∈ PRODUCT\|CATEGORY`, `targetRef` obrigatório |
| `openingHours` | `Array<{ weekday: 0..6, opensAt: 'HH:MM', closesAt: 'HH:MM' }>` | fuso da filial (`timezone` já viaja) |
| `location` | `{ latitude, longitude } \| null` | SÓ com `publicShowDistance` e coordenada |
| `rating` | `{ average: number (1 decimal), count } \| null` | de `publicRatingSum/Count`; null sem `publicShowRating` ou `count < publicRatingMinReviews` |
| `loyalty` | `{ name, pointsPerReal, levels: [{ name ≤16, minPoints }] } \| null` | só com `LoyaltyProgram.enabled` E `capabilities.customerLogin` |
| `schedule` | `{ enabled, minLeadMinutes, maxDays, slotMinutes: 15\|30\|60 }` | default `{true,30,7,30}` |
| `delivery` | `{ extraMinutes, freeAboveCents: number \| null }` | `freeAboveCents` = menor `minSubtotalCents` entre cupons `FREE_SHIPPING` automáticos vivos (`maxRedemptionsPerPhone 0`, sem dono, `appliesToDelivery`, na janela, não esgotados); null com `PUBLIC_COUPON` off |
| `upsellProductIds` | `string[]` | ≤6 |
| `newBadgeDays` | `number` | 0..90 |
| `tracking` | `{ showsItems, showsCourier, showsMap }` | |
| `welcomeCoupon` | `{ code, headline, percentOff, amountOffCents, minSubtotalCents, endsAt, firstOrderOnly } \| null` | cupom `isWelcome && isPublic && active`, na janela, não esgotado, sem dono, e `PUBLIC_COUPON` on |
| `fulfillment.table` | `boolean` | `PUBLIC_TABLE && publicOrderAcceptsTable` |
| `capabilities.customerLogin` | `boolean` | `PUBLIC_CUSTOMER_LOGIN && publicCustomerLoginEnabled` |
| `capabilities.reviews` | `boolean` | `publicReviewsEnabled` |
| `capabilities.loyalty` | `boolean` | programa `enabled` && `customerLogin` |
| `capabilities.branches` | `boolean` | `publicShowBranchSwitcher && (filiais publicando ≥ 2)` |
| `capabilities.couponsList` | `boolean` | `PUBLIC_COUPON` |
| `capabilities.table` | `boolean` | = `fulfillment.table` |
NÃO existem: `iconUrl`, `publicStorePauseReason`. Chaves antigas inalteradas. ETag continua do conteúdo.

### 2.2 `GET /public/v1/s/:storeSlug/menu` — aditivo
`categories[].note: string | null`; `items[].tags: string[]`, `items[].isNew: boolean` (`createdAt > now − publicNewBadgeDays`), `items[].builderKind: 'NONE' | 'HALF_AND_HALF'` (string); `modifierGroups[].pricingMode: 'ADDITIVE' | 'MAX_OF_SELECTED'`; `options[].imageUrl: string | null`. `priceFromCents` em MAX = base + opção obrigatória mais barata **uma vez**. Regra de preço da sacola em MAX (igual ao servidor): soma do grupo = **max** dos `priceCents` selecionados; quantidade >1 numa opção do grupo MAX é 400 no envio ("Sabores: cada opção conta uma vez neste grupo.").

### 2.3 `GET /public/v1/s/:storeSlug/branches` — `120/60 s`, `Cache-Control: public, max-age=0, must-revalidate`, ETag
```
{ branches: [{ slug, label, name, addressLabel: string|null, latitude?, longitude?,
               open: boolean, reason: string|null, nextOpenAt: ISO|null,
               closesAt: 'HH:MM'|null (fuso da filial), prepMinutes: { min, max } }] }
```
Irmãs do `store.tenantId` com slug ATIVO e `publicOrderingEnabled`; a filial do slug vem primeiro, depois por `label`. Coordenada SÓ onde `publicShowDistance` daquela filial é true. Calculado por tenant, cache 25 s em memória (LRU 256). Uma filial só ⇒ lista com 1 (a tela esconde o seletor por `capabilities.branches`).

### 2.4 `GET /public/v1/s/:storeSlug/coupons` — `120/60 s`, mesmo cache/ETag
```
{ coupons: [{ code, headline, description: string|null, type: 'PERCENT'|'FIXED'|'FREE_SHIPPING',
              percentOff, amountOffCents, minSubtotalCents, appliesToPickup, appliesToDelivery,
              endsAt: ISO|null, isWelcome, firstOrderOnly }] }
```
`isPublic && active && storeCustomerAccountId IS NULL`, na janela e não esgotado; ordem boas-vindas → `endsAt` → `code`; ≤50. Nunca `id`, `maxRedemptions`, `redeemedCount`, `maxRedemptionsPerPhone`. `PUBLIC_COUPON` off ⇒ `{ coupons: [] }` (200, não 404).

### 2.5 `GET /public/v1/s/:storeSlug/table/:tableToken` — `60/60 s`, `no-store`, `X-Robots-Tag`
`{ tableLabel: string, sessionOpen: boolean }`. 404 uniforme ("Mesa não encontrada") para: `PUBLIC_TABLE` off, `publicOrderAcceptsTable` false, token fora de `^[A-Za-z0-9_-]{16,128}$`, hash desconhecido/inativo, mesa inexistente. `tableLabel = RestaurantTable.name ?? 'Mesa ' + code`. `sessionOpen` = existe `TableSession` `OPEN` da mesa. **1c**: emitir o token como base64url de `randomBytes(≥12)` e gravar `TableQrToken.tokenHash = hashTableToken(token)` (`public-branches.service.ts` exporta).

### 2.6 `POST /s/:slug/orders` — o que mudou para a loja
- `scheduledFor` fora da janela da FILIAL: 400 `PUBLIC_ORDER_SCHEDULE_REFUSED` com mensagens "Esta loja não aceita agendamento. Peça para agora." / "Agende com pelo menos N min de antecedência" / "Agende no máximo N dias à frente"; slot lotado ou 4º agendamento aberto do mesmo IP: **409** `PUBLIC_ORDER_SCHEDULE_REFUSED` ("Este horário já está lotado…" / "Há agendamentos demais em aberto a partir desta conexão…"). Captcha ESTRITO para agendado (provedor indisponível ⇒ 400 `PUBLIC_CHECKOUT_CAPTCHA_REQUIRED`, como no pagamento online).
- Cupom `firstOrderOnly` já usado / preso a outra conta: 422 `PUBLIC_COUPON_UNAVAILABLE` (a frase genérica de sempre), antes de gravar.
- O alinhamento de `scheduledFor` ao slot NÃO é imposto (ver §5).

## 3. Contratos admin (para a aba "Loja pública" — onda 4)

### 3.1 Rotas (todas `JwtAuthGuard + PermissionGuard`, `branch.manage`, `@RequireTransactionalMutations` ⇒ `Idempotency-Key` nas mutações)
| Rota | Corpo / resposta |
|---|---|
| `GET /v1/storefront/config` | `StorefrontConfig` com as 33 chaves novas (§3.2) + `rating {average, count}`, `activeTableQrCount`, `freeDeliveryAboveCents`, `imageStorageActive` |
| `PUT /v1/storefront/config` | `UpdateStorefrontDto` (§3.2); 400 nas regras cruzadas; devolve o `get()` |
| `PUT /v1/storefront/config/free-delivery` | `{ minSubtotalCents: int \| null }` → `{ freeDeliveryAboveCents }`; cria/ajusta o cupom `FRETEGRATISAUTO` (`FREE_SHIPPING`, só entrega, `maxRedemptionsPerPhone 0`, `maxRedemptions 0`, `isPublic false`, sem janela); `null` PAUSA. Audit `storefront.free_delivery_set|disabled` |
| `GET /v1/storefront/banners` | `Banner[]` ordenados |
| `POST /v1/storefront/banners` | `CreateStorefrontBannerDto` → `Banner`; 400 acima de 6 |
| `PATCH /v1/storefront/banners/:id` | `UpdateStorefrontBannerDto` → `Banner` (estado FINAL validado) |
| `DELETE /v1/storefront/banners/:id` | `{ id }` |
| `PUT /v1/storefront/banners/order` | `{ ids: uuid[] }` = conjunto EXATO → `Banner[]` |
| `GET/POST/PATCH/DELETE /v1/storefront/stories[/:id]`, `PUT …/stories/order` | idem, ≤8, `CreateStorefrontStoryDto` |
| `GET/POST/PATCH /v1/storefront/coupons` (existentes) | + `isPublic`, `isWelcome`, `firstOrderOnly`, `headline ≤48 \| null`, `description ≤120 \| null` no corpo e na resposta (`CouponSummary`) |
`Banner` = `{ id, eyebrow, title, subtitle, imageUrl, focalX, focalY, gradientKey, emoji, targetKind, targetRef, active, startsAt, endsAt, sortOrder, createdAt, updatedAt }`; `Story` = `{ id, label, imageUrl, gradientKey, emoji, targetKind, targetRef, active, startsAt, endsAt, sortOrder, createdAt, updatedAt }`.

### 3.2 `UpdateStorefrontDto` — chaves novas (booleanos: `@ValidateIf(v !== undefined) @IsBoolean()` — `null` é 400; textos: `null` limpa)
`networkName ≤48|null` (→ `Tenant.publicNetworkName`), `branchLabel ≤24|null`, `tagline ≤48|null`, `contactWhatsApp`, `homeVariant 'CAPA'|'PROMO'`, `productVariant 'PAGE'|'SHEET'`, `checkoutVariant 'SINGLE'|'STEPS'`, `featuredCategoryId uuid|null`, `showRating`, `ratingMinReviews 1..1000`, `showDistance`, `showBranchSwitcher`, `newBadgeDays 0..90`, `upsellProductIds uuid[] ≤6`, `acceptsTable`, `deliveryExtraMinutes 0..120`, `scheduleEnabled`, `scheduleMinLeadMinutes 10..240`, `scheduleMaxDays 1..14`, `scheduleSlotMinutes 15|30|60`, `scheduleSlotCapacity 0..500`, `reviewsEnabled`, `reviewWindowDays 1..30`, `customerLoginEnabled`, `otpHourlyCap 1..500`, `trackingShowsItems`, `trackingShowsCourier`, `trackingShowsMap`, `trackingMapMonthlyCap 0..100000`, `acceptsDebitOnDelivery`. Chaves existentes `logoUrl`/`coverUrl` agora passam pela regra de origem.
Regras cruzadas (400 com frase): `showDistance:true` sem `Branch.latitude/longitude`; `acceptsTable:true` sem `TableQrToken.active`; `featuredCategoryId` que não é categoria ativa da filial (a anterior é limpa numa transação; `null` limpa todas); `upsellProductIds` com produto que não é ativo da filial (repetidos colapsam); imagem fora da origem (`STOREFRONT_IMAGE_ORIGIN_REJECTED`) ou sem armazenamento (`STOREFRONT_IMAGE_STORAGE_UNAVAILABLE`).
Textos de ajuda que a tela precisa mostrar: "o pedido só entra com a mesa ABERTA pelo garçom" (S-06); "desligar aqui esconde a folha nesta filial; a lista continua respondendo com as filiais que publicam" (S-15); "sem login do cliente, 'primeiro pedido' vale por telefone digitado e pode ser contornado" (S-05); `imageStorageActive:false` ⇒ "o armazenamento de imagens ainda não está ativo; limpar continua permitido".

### 3.3 Cardápio (`product.manage`)
`CreateProductDto/UpdateProductDto`: `tags: string[] ≤3 × ≤18` (normalizadas: aparadas, sem vazias/repetidas), `builderKind: 'NONE'|'HALF_AND_HALF'`. `Create/UpdateCategoryDto`: `publicNote ≤160|null`. `Create/UpdateModifierGroupDto`: `pricingMode: 'ADDITIVE'|'MAX_OF_SELECTED'` (MAX exige `maxSelected ≥ 2`, 400 do serviço). `Create/UpdateModifierDto`: `imageUrl ≤500|null` (regra de origem).

### 3.4 Códigos de recusa novos (`coupon-admin-rules.ts`, 400 `{code, message}`)
`PUBLIC_REQUIRES_HEADLINE`, `PUBLIC_REQUIRES_CAP`, `PUBLIC_REQUIRES_END`, `PUBLIC_REQUIRES_PHONE_CAP`, `WELCOME_REQUIRES_PUBLIC`, `WELCOME_REQUIRES_FIRST_ORDER`, `HEADLINE_TOO_LONG`, `DESCRIPTION_TOO_LONG`. Segundo boas-vindas ativo: 409 "Ja existe um cupom de boas-vindas ativo nesta filial (CODIGO). Pause-o antes de ligar outro."

### 3.5 Para B2 (fio do Bearer)
`CouponsService.resolveForQuote(scope, { …, accountId?: string | null })` e `resolveForOrder(scope, { …, accountId?: string | null, sourceIpHash?: string | null })`. Em `public-order.service.ts` a chamada já passa `sourceIpHash` e `accountId: null` — B2 troca o `null` pela conta do Bearer. `DeliveryQuoteService` (cotação) ainda chama `resolveForQuote` sem `accountId` (comportamento: cupom preso a conta ⇒ `null`, fail-closed) — B2 passa a conta quando plugar o Bearer no `/quote`.

## 4. Provas (specs)
- `storefront-vitrine.spec.ts` (13): emoji (aceita/recusa/bidi/teto 4), `tenantRef`, janela, `isNew`, listabilidade e projeção fechada do cupom (chaves exatas), frete grátis derivado, nota (S-14), níveis, agenda, destino/arte.
- `public-branches.service.spec.ts` (8): irmãs (despublicada fora; coordenada só com distância; `where` com `id in` + `publicOrderingEnabled`), cache por tenant, falha não fica no cache, cupons (filtro em memória + chaves proibidas + `where` literal), mesa (404 uniforme × 4, `{tableLabel, sessionOpen}`, hash hex), `closesAtOf` (meia-noite).
- `public-store-vitrine.service.spec.ts` (7): payload inteiro ligado; release fechada vence settings; D12; S-14; 1 filial; defaults sem settings; toda consulta com tenant+filial (clube tenant+enabled; Tenant global).
- `storefront-banners.service.spec.ts` (9): criação/auditoria; teto 6; arte; emoji; origem da imagem (3 recusas + aceite com focal); destino (produto de outra loja, URL, SCREEN inválida, cupom normalizado); janela invertida; reorder conjunto exato; story destino obrigatório.
- `storefront-admin-v5.spec.ts` (11): DTO (aceita as 33; `null` em 12 booleanos; enums/faixas; `iconUrl` recusado); regras cruzadas (mesa, distância, destaque + limpeza, sugestões, imagem legada, rede/rótulo); D20 (leitura sem settings + schema × serviço); free-delivery (create/ajuste/pausa).
- `public-order-agendamento-v5.spec.ts` (7): default entra; desligado 400 (e "agora" continua); piso da filial; slot lotado 409 (janela `[gte,lt)` do slot); IP 409 (`where` com `sourceIpHash` hex); "agora" não consulta slot/IP; `scheduledOrderRequiresStrictCaptcha`.
- `coupons.service.first-order.spec.ts` (5): cupom de conta (sem sessão/outra/certa; cotação `null`); primeiro pedido por conta (tenant-wide), por telefone+IP (3 combinações), cupom comum não consulta ticket.
- `coupon-admin-rules.spec.ts` (+5), `modifier-selection.spec.ts` (+4: max, mesmo sabor, qty>1, ADDITIVE legado), `public-store.controller.contract.spec.ts` (+2: vitrine desligada sem `iconUrl`/pausa; espalhamento do serviço incl. `fulfillment.table`).
- `public-catalog.integration.spec.ts` (4, banco real): irmãs da MESMA rede (outra rede fora; despublicada fora; coordenada só na Barra; ETag), cupons públicos desta filial (outra filial e secreto fora; chaves proibidas), cabeçalho v5 via `PublicStoreController.store()` com o serviço REAL (banner SCREEN, `tenantRef` presente, `JSON` sem `tenantId` nem "texto livre do gerente", sem `iconUrl`), mesa 404 sem QR com capacidade ligada.

## 5. Desvios do plano, com o motivo
1. **Vitrine num serviço próprio (`PublicStoreVitrineService`) injetado `@Optional()`, não inline em `store()`.** O plano lista "store payload additions" no controller; escrever as 9 leituras dentro de `store()` quebraria os ~20 specs que constroem o controller por posição com `prisma = { branchSettings }` e engordaria o arquivo que carrega o trilho congelado. O controller só espalha o objeto; `VITRINE_OFF` mantém a forma estável.
2. **`contactViaWhatsApp` publicado no payload** (não estava na lista da §3.2, mas a linha 115 do canvas precisa dele para o `wa.me`). Aditivo e booleano.
3. **Uma linha em `create()` do controller** (`strict: onlinePayment || scheduledOrderRequiresStrictCaptcha(dto)`). O plano pôs "captcha strict para agendado" em `admitirEEscrever`, mas o veredito do captcha só existe no controller. A regra mora em `public-order.service.ts` (exportada) e o controller a chama — uma fonte. B2 editou o mesmo método (Bearer) e as duas edições coexistem no arquivo atual.
4. **Alinhamento de `scheduledFor` ao slot NÃO é imposto.** A loja em produção (`apps/menu/src/state/schedule.ts`) gera horários sem grade; impor `minuto % slot === 0` recusaria pedidos do bundle atual. O slot decide só a JANELA da capacidade. A onda 2 pode passar a alinhar no cliente e uma onda futura aperta o servidor.
5. **`freeAboveCents` só com `PUBLIC_COUPON` on** (o plano não dizia): sem a capacidade o `/quote` nem encaminha o subtotal para a promoção automática, então anunciar "frete grátis acima de X" seria promessa que o envio não cumpre.
6. **`loyalty` e `capabilities.loyalty` exigem `capabilities.customerLogin`** (D7: pontos exigem telefone verificado). `LoyaltyProgram` é lido direto pelo Prisma (allowlist `enabled`), não pelo serviço da B3 — a instrução mandava ler o modelo.
7. **Regra `MAX_OF_SELECTED` no retrato**: a opção mais cara fica com o preço, as outras vão a **0** (e não um campo `chargedCents` novo) para `sum(priceCents×qty) === extraCents` — a invariante de `basePriceOf` no aceite (`public-order-inbox.service.ts`, que não posso editar). Quantidade >1 no grupo MAX é recusada.
8. **Primeiro pedido = conta OU (telefone na filial E IP 24 h)**, com `REJECTED/EXPIRED/CANCELLED_BY_CUSTOMER` não contando (ninguém comeu). O plano dizia "sourceIpHash unseen for 24 h"; a conta é medida tenant-wide (conta é da rede).
9. **Cupom público pausado/vencido continua no admin; a lista pública filtra vencido e ESGOTADO em memória** (o plano não falava de esgotado; anunciar cupom que o envio recusa por `GLOBAL_CAP` é o pior desfecho).
10. **`imageStorageActive`, `activeTableQrCount`, `rating`, `freeDeliveryAboveCents` no `GET config`** — não estavam no plano; a tela precisa deles para explicar as recusas antes do clique (memória "bem feito acima de rápido").
11. **`Tenant.publicNetworkName` escrito com `branch.manage`** (o plano pôs `networkName` na aba de filial). É um rótulo, sem poder; `Tenant` é modelo global (`prisma.tenant.update({ where: { id } })`).
12. **Relatório de imagens legadas é um script `pg` (`scripts/report-storefront-image-origins.mjs`), não log de boot**: um `onModuleInit` varrendo todas as filiais seria consulta cross-tenant dentro de `public-store/**` (gate zero) e rodaria em todo deploy. Não rodei em produção (leitura de produção exige autorização — memória).
13. **`ResolvedStore` não mudou** (o plano previa o resolver selecionando `publicStoreLabel/Tagline`); a vitrine lê `Branch` direto — evita tocar um tipo usado como fixture em dezenas de specs.
14. **Inventário de autoridade inserido na posição ORDENADA**, não anexado: o spec compara `sort()` do real com o array na ordem do arquivo.
15. **Constantes do DTO de produto antes da classe** (decorators avaliam na definição) — o typecheck acusou "used before its declaration" na primeira rodada.

## 6. Gates — comandos, durações e tails REAIS

Prelúdio: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"` (`node -v` → `v22.23.3`), `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`, `REDIS_URL=redis://127.0.0.1:6379`.

### 6.1 `pnpm --filter api typecheck` (29 s, última rodada) — **meus arquivos: 0 erros**; 3 erros restantes são de B3 (em andamento)
```
$ tsc --noEmit -p tsconfig.build.json
src/background-jobs/background-job.processor.ts(457,50): error TS2366: Function lacks ending return statement ...
src/background-jobs/dead-letter-disposition.ts(84,12): error TS1360: ... is missing the following properties ...: "loyalty.reconcile", "store-order-review.redact"
src/public-store/tracking-map.ts(6,3): error TS2724: '"../common/quota-window.store"' has no exported member named 'QUOTE_QUOTA_STORE'.
```
(Primeira rodada acusou 3 erros MEUS em `create-product.dto.ts` — constantes usadas antes da declaração; corrigidos. Entre as rodadas os erros de B2 em `customer/**` e `customers/data-subject.service.ts` sumiram: eles avançaram.)

### 6.2 `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze` (1,4 s) — depois de TODAS as edições
```
Test Suites: 1 passed, 1 total
Tests:       23 passed, 23 total
Time:        1.389 s
```

### 6.3 Unit — módulos tocados: `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/public-menu src/public-store/menu-vitrine src/public-store/storefront-vitrine src/public-store/public-branches src/public-store/public-store-vitrine src/public-store/storefront-banners src/public-store/storefront-admin-v5 src/public-store/public-order-agendamento-v5 src/public-store/public-store.controller.contract src/public-store/public-order-cupom src/coupons src/orders/modifier-selection src/products src/categories src/modifier-groups src/public-store/store-appearance src/public-store/payment-rail-freeze` (8 s)
```
Test Suites: 25 passed, 25 total
Tests:       357 passed, 357 total
Time:        8.031 s
```
Rodada anterior (`src/public-store src/coupons …` inteiros) reprovou 6 suites: 2 minhas (menu.parallel — ordem de largada; menu-vitrine — regex `featured: false,\n items: loose,`), 1 minha por emoji de 5 code points no TESTE (a família), 3 de B2/B3 em andamento (`loyalty.service.spec`, `store-order-review.service.spec`, e `delivery-quote/quote-quota/loja-cortada` por `this.optionalCustomerAccountId is not a function` — método que B2 ainda não tinha escrito naquele instante; já existe em `public-store.controller.ts:1690`). As 3 minhas foram corrigidas (settings query movida para depois de vínculos/grupos; `note: null` antes de `featured`; teste com `👩‍🍳`).

Unit COMPLETA — `pnpm --filter api test` (5 min 6 s; log em `scratchpad/waves/b1-unit-full.log`; 6 suites reprovadas, NENHUMA minha):
```
Test Suites: 6 failed, 687 passed, 693 total
Tests:       8 failed, 2 todo, 9642 passed, 9652 total
Time:        302.422 s
```
As 6 reprovações e o dono de cada uma:
- `auth/route-authentication-contract.spec.ts` — a razão da rota `share-consent` de B3 não casa `/canal externo/i` (caso "Cheguei"); minhas 3 rotas passam.
- `public-store/delivery-quote.spec.ts` — B2 passou a mandar `accountId: null` a `quotePickup`, e o caso "PUBLIC_COUPON off fecha tambem a cotacao de retirada" compara o objeto exato; ajuste do spec é de B2.
- `public-store/loyalty/loyalty.service.spec.ts`, `public-store/reviews/store-order-review.service.spec.ts` — B3, em andamento.
- `data-retention/retention-policy.spec.ts` — executores LGPD de B2/B3 (`anonymizeInactiveAccounts`, `redactExpiredComments`).
- `domain-events/http-idempotency-route-inventory.spec.ts` — hot spot dos TRÊS agentes: pina `total`/`required`/`explicitSkip` e um `sha256` sobre TODAS as rotas mutantes do `AppModule`; minhas +9 `required` estão descritas em comentário no próprio spec (ver §7); o repino do número e do hash é um só, no fim da onda.

### 6.4 `pnpm check:public-store-isolation` (0,8 s)
```
[public-store] autoteste do gate: 32 casos OK (inclui a leitura cross-tenant que a versao anterior aprovava).
[public-store] 71 arquivos, 265 queries analisadas, 19 violacoes, 6 varredura(s) global(is) autorizada(s), 19 leitura(s) de tenant inteiro autorizada(s).
```
As 19 violações estão TODAS em `public-store/loyalty/**`, `reviews/**`, `customer/**`, `tracking-map.ts`, `tracking-v5-enrichment.service.ts` (B2/B3 em andamento). Filtrando esses caminhos, **zero achados nos meus arquivos**; as 3 entradas minhas da allowlist estão em uso (medido quando só elas existiam: "0 violacoes … 3 leitura(s) de tenant inteiro autorizada(s)" para os meus arquivos).

### 6.5 `pnpm check:tenant-isolation` (2,8 s)
```
[tenant-isolation] OK: 188 models classified, 86 critical relations composite, 164 constraints validated by migration.
```

### 6.6 `pnpm check:tenant-query-scoping` (3,8 s)
```
[tenant-scoping] 2776 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.
[tenant-scoping] 1 melhorias — rode check:tenant-query-scoping:update para apertar a catraca.
[tenant-scoping] OK — nenhuma query nova sem tenantId.
```

### 6.7 `pnpm check:integration-registration` (2,4 s, antes de B3 criar `loyalty.integration.spec.ts`)
```
[integration-specs] OK — 835 specs no disco, todos executados por alguma das 7 suites vivas.
```
Rodada posterior (via `pretest:db-suite`) REPROVA por `services/api/src/public-store/loyalty/loyalty.integration.spec.ts` não registrado — arquivo de B3, não meu; o meu está em `jest-integration.json`.

### 6.8 Integração nova — banco descartável, 285 migrations (32 s)
Comando (o `pretest` estava bloqueado pelo spec de B3 e o runner exige `npm_execpath`): `export npm_execpath="C:/Users/Luiz/AppData/Local/pnpm/global/v11/4f78-19e9c365fdd/node_modules/@pnpm/exe/pnpm.exe"; node ./test/run-db-suite.mjs ./test/jest-integration.json --runInBand public-store/public-catalog.integration` (em `services/api`). Com o pretest limpo a forma canônica é `pnpm --filter api test:db-suite ./test/jest-integration.json --runInBand public-store/public-catalog.integration`.
```
[db-test] Created disposable database mawall_test_20260930005353109_4bf849cd90d0.
285 migrations found in prisma/migrations
Test Suites: 1 passed, 1 total
Tests:       4 passed, 4 total
Time:        5.337 s
[db-test] Dropped disposable database mawall_test_20260930005353109_4bf849cd90d0.
```

### 6.9 Inventários de rota — `src/auth/route-authentication-contract src/auth/route-authority-inventory` (16 s)
`route-authority-inventory`: a única diferença são **12 linhas `+ Received`** de rotas de B2/B3 ainda não declaradas por eles (`/v1/storefront/loyalty*`, `/v1/storefront/reviews*`, `GET /public/v1/run/:token/share-consent`…); **nenhuma `- Expected`** — as minhas 14 linhas casam e estão na ordem certa. `route-authentication-contract`: 15/17; as 2 falhas são B3 (razão do "Cheguei"/share-consent sem "canal externo"). As 3 rotas minhas passam nas regras de `@PublicRoute` (≥40 chars; nenhuma é POST).

## 7. Itens em aberto
- **`http-idempotency-route-inventory.spec.ts` (hot spot compartilhado)**: minhas 9 mutacoes novas (`POST|PATCH|DELETE /v1/storefront/banners[/:id]`, `PUT …/banners/order`, idem `stories`, `PUT /v1/storefront/config/free-delivery`) entram como `REQUIRED` (`execution: http`) e mudam `total`, `required` e o `sha256` pinados. Deixei o ledger em comentario (+9) e NAO repinei os numeros: B2 (+3 explicitSkip nas rotas de OTP/logout, +N required em `/me`) e B3 (clube, avaliacoes, share-consent) mudam o mesmo hash. O verificador repina UMA vez com a suite inteira depois dos tres handoffs.
- **Unit COMPLETA** — ver §6.3 (tail colado). Falhas remanescentes pertencem a arquivos de B2/B3 em edição concorrente no mesmo working tree; recomendo o verificador rodar a suíte depois que os três handoffs existirem.
- **B2**: trocar `accountId: null` por conta do Bearer em `public-order.service.ts` (chamada a `resolveForOrder`) e passar `accountId` em `DeliveryQuoteService` → `resolveForQuote` (`/quote`).
- **1c**: emitir `TableQrToken.tokenHash` com `hashTableToken(token)` (`public-branches.service.ts`); o `GET /table/:token` já está completo.
- **Onda 2 (loja)**: consumir `contactViaWhatsApp`, `pricingMode` (soma = max no grupo MAX), `schedule.slotMinutes` para a grade (o servidor não impõe alinhamento — desvio 4), tratar 409 em `PUBLIC_ORDER_SCHEDULE_REFUSED`.
- **Onda 4 (admin)**: `imageStorageActive` decide se o uploader aparece; textos de ajuda listados em §3.2; `FRETEGRATISAUTO` aparece na lista de cupons (código reservado; é o helper que o edita).
- **Relatório de imagens legadas** (`scripts/report-storefront-image-origins.mjs`) NÃO foi rodado em produção (exige autorização do dono para ler produção; `railway run node scripts/report-storefront-image-origins.mjs` com `MEDIA_PUBLIC_BASE_URL` do serviço).
- **Deriva da dependência `MEDIA_PUBLIC_BASE_URL` ausente em produção (plano §7)**: enquanto o R2 não estiver ativo, nenhum campo de imagem grava (400 `STOREFRONT_IMAGE_STORAGE_UNAVAILABLE`), inclusive logo/capa que gravavam antes — consequência assumida pelo plano; a tela precisa dizer isso.
- **Cupom de boas-vindas** depende de `PUBLIC_COUPON` ligado em produção (decisão do dono, §7 do plano).
- **`RequireTransactionalMutations` namespaces** novos: `storefront-banners`, `storefront-stories` (mesmo formato dos existentes; nenhum registro central encontrado).
