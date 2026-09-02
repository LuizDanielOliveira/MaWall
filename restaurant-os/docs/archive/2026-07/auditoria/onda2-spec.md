# PLANO ÚNICO — Entrega com localização exata, pagamento/troco no link, alerta impossível de ignorar

Base verificada nesta leitura: `services/api/src/public-store/*`, `services/api/src/delivery/*`, `services/api/prisma/schema.prisma`, `services/api/prisma/migrations/*`, `apps/menu/src/*`, `apps/web/src/app/providers.tsx`, `apps/web/src/realtime/*`, `scripts/check-public-store-isolation.mjs`, `services/api/src/auth/route-authentication-contract.spec.ts`.

Três fatos que o plano inteiro respeita, todos confirmados por grep agora:

- `publicOrderAcceptsDelivery` (`prisma/schema.prisma:791`) **não é lido por nenhuma linha de `src/`**. `publicOrderHourlyCap` (`:799`) idem — só aparece em `src/database/onda3-schema-preflight.ts:196`. `sourceIpHash` é gravado em `public-store/public-order.service.ts:172` e **nunca lido**. O comentário de `public-store.controller.ts:113-115` ("existe um teto agregado por filial no serviço") é falso hoje.
- `public-order.service.ts:163` grava `channel: OrderChannel.TAKEAWAY` fixo e `public-order-inbox.service.ts:103` aceita com `channel: 'TAKEAWAY'` fixo. Sem tocar nesses dois pontos, **todo pedido de entrega vira retirada**.
- Não existe `geolocation` / `watchPosition` em `apps/web/src` nem em `apps/menu/src` (grep vazio). GPS é código novo, não ajuste.

---

## 1. DECISÕES QUE DEPENDEM DO DONO

| # | Decisão | Recomendação | Trade-off numa frase |
|---|---|---|---|
| **D1** | **Pix online no link (`PIX_ONLINE`)** | **NÃO na v1.** Declarar o valor no enum e manter desligado; oferecer `PIX_ON_DELIVERY` (QR do lojista, conferido na porta). | `PagSeguroClient` não tem `refund` e `PaymentCharge.billId` é FK obrigatória (`schema.prisma:1886`, `:1904`) enquanto o ticket anônimo não tem `Bill` por projeto — então toda recusa de pedido pago vira estorno manual no painel do PagBank, com o cliente ligando. |
| **D2** | **Qual API do Mapbox adotar** | **Geocoding v6** (structured input, `permanent=true` só no submit) + **Directions `driving-traffic`** + **Isochrone** + **Static Images proxiada pelo backend**. Não adotar Search Box nem Address Autofill. | Search Box e Address Autofill não cobrem o Brasil (a doc de cobertura lista só US/CA/Europa), então o typeahead nativo está fora e o custo é confirmação humana de pino no lugar dele. |
| **D3** | **Credencial do mapa estático** | **Proxiar pelo backend** (`GET /public/v1/s/:slug/delivery/map/:quoteToken.png`), token nunca sai do servidor. | Custa um hop extra e um cache no servidor, mas evita colocar o `MAPBOX_TOKEN` — o mesmo que compra Directions e Isochrone (`delivery/routing-provider.ts:63`, `:94`, `:179`) — dentro de um `<img>` de página anônima. |
| **D4** | **Separar tokens** | Criar `MAPBOX_PUBLIC_TOKEN` (`pk.*`, restrito por URL) para `apps/web`, e deixar `MAPBOX_TOKEN` como segredo de servidor (`sk.*`). | Duas variáveis para configurar em vez de uma, mas hoje `routing-provider.ts:71-73` devolve o MESMO token para o navegador e o `.env.example:257` manda restringir por URL — configuração que faz Directions/Isochrone tomarem 403 server-side, engolido em silêncio por `routing-provider.ts` (`if (!res.ok) return null`). |
| **D5** | **Estrutura de endereço BR** | **CEP nativo (BrasilAPI/ViaCEP) para logradouro/bairro/cidade/UF + Mapbox só para a coordenada.** | Dependência comunitária sem SLA no caminho da estrutura, mas a Mapbox tem endereço BR em qualidade *básica* (só `Address` em ○) e o CEP é a chave real do endereço brasileiro. |
| **D6** | **Nominatim público** | **Exigir `NOMINATIM_URL` próprio no boot quando `PUBLIC_STORE_ENABLED=true` E entrega ligada** (mesmo padrão do `superRefine` em `config/env.schema.ts:730-768`). | Obriga self-host antes de ligar entrega, mas hoje o link transformaria `nominatim.openstreetmap.org` (`delivery/geocoding-provider.ts:31`) em serviço grátis de terceiros — e o ban do IP derruba junto a cotação do balcão (`delivery.service.ts:1492`, `:1616`). |
| **D7** | **Taxa por rota também no balcão** | **Sim** — trocar `haversineMeters` por `routing.route()` em `delivery.service.ts:1508` e `:1633`. | Muda o preço praticado hoje (a taxa vai subir de faixa em endereços com rio/via expressa no caminho), mas sem isso o mesmo endereço custa diferente pelo balcão e pelo link, e o cliente que faz os dois percebe. |
| **D8** | **Teto de troco** | `publicOrderMaxChangeCents` **R$100** (não R$200) + teto agregado por hora `publicOrderChangeHourlyCapCents` R$300. | Recusa alguns pedidos legítimos de valor alto, mas dez trotes de R$30 declarando pagamento com R$230 colocam R$2.000 na carteira de entregadores em endereços onde ninguém atende — e o telefone do link não tem verificação (`sanitize.ts`, sem OTP). |
| **D9** | **Escopo do alerta sonoro** | **Só telas de quem tem `order.view`.** O evento continua mapeado em `realtime/realtime.service.ts:273-275`. | Contraria a leitura literal de "QUALQUER tela": um KDS em modo quiosque (`/kds?queue=kitchen`) não toca — mas quem não pode aceitar o pedido não deve ser acordado por ele, e afrouxar isso transmite endereço e telefone do cliente para toda a sala da filial. |
| **D10** | **Autoaceite + entrega** | **Bloquear** `publicOrderAutoAccept` (`schema.prisma:789`) enquanto `publicOrderAcceptsDelivery` estiver ligado, na v1. | Tira a conveniência de quem tem tablet dedicado, mas autoaceite de entrega despacha entregador e comida por um trote sem nenhum humano no caminho. |
| **D11** | **Teto de gasto Mapbox** | Contador persistido por filial/dia; ao estourar, **corte automático para `RADIUS` + haversine** com alerta operacional. | O sistema fica menos preciso num dia de pico em vez de gerar uma fatura de 4 dígitos — a Mapbox não tem teto de gasto por padrão. |

---

## 2. MODELO DE DADOS

### 2.1 Enums novos

```prisma
/// Intenção declarada no link. NÃO é `PaymentMethod`: o cliente anônimo não
/// pode escolher COURTESY nem PENDING, e CARD_ON_DELIVERY só vira
/// CREDIT_MACHINE ou DEBIT_MACHINE quando o operador vê o que a maquininha
/// aprovou (`delivery.service.ts:1167-1171` já exige o método na baixa).
enum PublicOrderPaymentIntent {
  CASH_ON_DELIVERY
  CARD_ON_DELIVERY
  PIX_ON_DELIVERY
  PIX_ONLINE          // declarado, desligado na v1 (D1). Evita migração de enum na v2.
}

/// De onde veio a coordenada que o entregador vai usar. Enum porque é decisão
/// NOSSA e alimenta regra (`PIN_CONFIRMED` vence tudo). A qualidade bruta do
/// provedor fica em String, porque o vocabulário é dele e muda quando ele muda.
enum GeocodePrecisionSource {
  PIN_CONFIRMED
  GPS
  GEOCODE
  CEP_CENTROID
}
```

### 2.2 `PublicOrderTicket` (`prisma/schema.prisma:645-696`)

Reaproveitamentos (colunas que já existem e hoje ninguém preenche): `channel` (`:655`) passa a receber `DELIVERY`; `addressLabel/addressNumber/addressComplement` (`:659-661`); `latitude/longitude` (`:662-663`) passam a significar **o pino confirmado, nunca o geocode cru**; `distanceMeters` (`:664`) passa a significar **metros de ROTA**; `deliveryFeeCents` (`:665`).

| Campo novo | Tipo | Por quê este tipo |
|---|---|---|
| `paymentIntent` | `PublicOrderPaymentIntent` **NOT NULL, sem default** | Default silencioso é como o restaurante descobre na porta que ninguém sabe como o cliente paga. |
| `cashTenderedCents` | `Int?` | Centavos inteiros como todo o resto do schema (`ExternalPaymentRecord.tenderedCents`, `:1924`). `null` = "levo contado", semanticamente diferente de `0`. |
| `cashChangeCents` | `Int?` | Redundante de propósito: congela o troco **combinado**. Se o total for recalculado no aceite, o entregador precisa ver o número prometido, não um recalculado que ninguém prometeu. |
| `paymentIntentNote` | `String?` | "vou pagar com nota de 100". Texto livre, sanitizado, 140 ch. |
| `addressStreet` | `String?` | Logradouro estruturado. Sem isso o que sobra é `display_name` do OSM, que é o que `delivery.service.ts:1545` grava hoje e onde o número desaparece. |
| `addressNeighborhood` | `String?` | Bairro é a única camada BR que a Mapbox entrega em qualidade premium e é o que decide zona/taxa na cabeça do operador. |
| `addressCity` / `addressState` | `String?` / `String?` (2 ch) | UF vem do CEP; nunca do usuário. |
| `postalCode` | `String?` (8 dígitos, sem máscara) | Chave de endereço no Brasil e chave do cache de preflight. |
| `addressReference` | `String?` (140) | "portão verde, ao lado da farmácia". É o que salva a entrega quando a coordenada erra 40 m. Vira **obrigatório** quando a precisão é baixa. |
| `geocodedLatitude` / `geocodedLongitude` | `Float?` | `DOUBLE PRECISION` = ~12 casas decimais úteis; `Decimal(9,6)` daria 11 cm e seria mais lento em cada haversine. Guardar o ponto **do geocoder** separado do pino é o que permite medir o erro. |
| `pinAdjustedMeters` | `Int?` | Metros entre geocode e pino. O dado mais barato e mais útil do sistema: `> 150 m` recorrente no mesmo CEP prova que a base do provedor está errada ali. |
| `precisionSource` | `GeocodePrecisionSource?` | Ver enum. |
| `geocodeAccuracy` | `String?` | `rooftop \| parcel \| point \| interpolated \| approximate \| street \| unknown`. String porque é vocabulário do provedor. |
| `geocodeConfidence` | `String?` | `exact \| high \| medium \| low` do `match_code` do Geocoding v6. |
| `geocodeHouseNumberMatch` | `String?` | `matched \| unmatched \| inferred \| plausible \| not_applicable`. **`plausible` = número interpolado** — o sinal mais direto de "isso não é a porta". |
| `geocodedAt` | `DateTime?` | Permite reprocessar pontos ruins depois sem adivinhar quando foram resolvidos. |
| `deliveryEtaMinutes` | `Int?` | O que foi prometido ao cliente. Vira `promisedDeadlineAt` no aceite. |
| `deliveryFeeBasis` | `String?` | `mapbox \| osrm \| straight`. Mesmo padrão honesto de `DeliveryOrder.routeSource` (`:1370`). `straight` marca a taxa como estimativa e o operador vê isso. |
| `deliveryAreaBasis` | `String?` | `ISOCHRONE \| RADIUS`. |
| `deliveryConfigHash` | `String?` | SHA-256 da `DeliveryConfig` vigente na cotação. Faz a reconferência do aceite ser **exata em vez de heurística** — mesmo papel que `menuEtag` (`:672`) cumpre para o cardápio, e economiza a chamada de rota quando o hash bate. |

**Nenhum índice novo.** `@@index([tenantId, branchId, status, createdAt])` (`:694`) já serve a caixa de entrada.

### 2.3 `BranchSettings` (`prisma/schema.prisma:698-810`, bloco "Link público" em `:789-802`)

```prisma
  publicOrderAllowsCashOnDelivery Boolean @default(true)
  publicOrderAllowsCardOnDelivery Boolean @default(false)  // exige maquininha na moto
  publicOrderAllowsPixOnDelivery  Boolean @default(false)  // QR do lojista
  publicOrderAllowsPixOnline      Boolean @default(false)  // D1: fica false na v1
  /// Teto do troco de UM pedido. Entregador não sai com R$500 por um pedido de R$30.
  publicOrderMaxChangeCents       Int     @default(10000)
  /// Teto AGREGADO de troco por hora na filial. O teto por pedido sozinho não
  /// segura dez pedidos falsos de R$30 pedindo troco de R$200 cada.
  publicOrderChangeHourlyCapCents Int     @default(30000)
  /// Quando true, precisão abaixo de "porta confiável" exige o toque no pino.
  publicOrderRequiresPinConfirm   Boolean @default(true)
```

`areaMode` (`RADIUS | ISOCHRONE`) **não vira coluna** — entra no JSON `Branch.deliveryConfig` (`:560`) e é normalizado por `normalizeConfig` em `delivery/delivery-zones.ts:34` com default `RADIUS`, então config antiga continua válida sem migração.

### 2.4 `DeliveryOrder` (`prisma/schema.prisma:1349-1409`)

```prisma
  addressNumber          String?
  addressComplement      String?
  addressReference       String?
  postalCode             String?
  precisionSource        GeocodePrecisionSource?
  geocodeAccuracy        String?
  pinAdjustedMeters      Int?
  source                 String?        @default("OPERATOR")  // 'PUBLIC_LINK'
  /// Intenção declarada no link. SEPARADA de `paymentMethod` (:1383), que é o
  /// que foi RECEBIDO e só é gravado na baixa (`delivery.service.ts:1253`).
  declaredPaymentMethod  PaymentMethod?
  /// Troco PROMETIDO. Separado de `changeCents` (:1385), que `completeDelivery`
  /// sobrescreve com o cálculo real — a promessa vira fato e as duas coisas
  /// precisam coexistir para a conferência.
  changeForCents         Int?
```

### 2.5 Migrações — convenção do repo (`prisma/migrations/`)

Um comando por arquivo, cabeçalho `-- Exatamente UM comando SQL neste arquivo.` (`20260728023009_branch_settings_public_store_notice/migration.sql`). Índice em tabela existente usa `CONCURRENTLY` com `SET lock_timeout` / `SET statement_timeout` (`20260714003100_ai_insight_state_unique_index/migration.sql`).

Sequência (prefixo `20260729`):

| Ordem | Pasta | Comando |
|---|---|---|
| 01 | `..._public_order_payment_intent_enum` | `CREATE TYPE "PublicOrderPaymentIntent" AS ENUM (…)` |
| 02 | `..._geocode_precision_source_enum` | `CREATE TYPE "GeocodePrecisionSource" AS ENUM (…)` |
| 03 | `..._public_order_ticket_payment_intent_nullable` | `ALTER TABLE "PublicOrderTicket" ADD COLUMN "paymentIntent" "PublicOrderPaymentIntent";` |
| 04 | `..._public_order_ticket_payment_intent_backfill` | `UPDATE "PublicOrderTicket" SET "paymentIntent" = 'CASH_ON_DELIVERY' WHERE "paymentIntent" IS NULL;` |
| 05 | `..._public_order_ticket_payment_intent_check_not_valid` | `ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_paymentIntent_present" CHECK ("paymentIntent" IS NOT NULL) NOT VALID;` |
| 06 | `..._public_order_ticket_payment_intent_validate` | `ALTER TABLE "PublicOrderTicket" VALIDATE CONSTRAINT "PublicOrderTicket_paymentIntent_present";` |
| 07 | `..._public_order_ticket_payment_intent_set_not_null` | `ALTER TABLE "PublicOrderTicket" ALTER COLUMN "paymentIntent" SET NOT NULL;` — barato porque o CHECK validado do passo 06 dispensa a varredura (PG 12+). |
| 08–10 | `..._public_order_ticket_cash_tendered` / `_cash_change` / `_payment_intent_note` | um `ADD COLUMN` cada |
| 11–17 | `..._public_order_ticket_address_street` … `_address_reference` | um `ADD COLUMN` cada (street, neighborhood, city, state, postal_code, reference) |
| 18–24 | `..._public_order_ticket_geocoded_latitude` … `_geocoded_at` | um `ADD COLUMN` cada |
| 25–28 | `..._public_order_ticket_delivery_eta` / `_fee_basis` / `_area_basis` / `_config_hash` | um `ADD COLUMN` cada |
| 29 | `..._public_order_ticket_change_only_cash` | `ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_change_only_cash" CHECK ("paymentIntent" = 'CASH_ON_DELIVERY' OR ("cashTenderedCents" IS NULL AND "cashChangeCents" IS NULL));` |
| 30 | `..._public_order_ticket_change_non_negative` | `CHECK ("cashChangeCents" IS NULL OR "cashChangeCents" >= 0)` |
| 31 | `..._public_order_ticket_source_ip_hour_index` | `CREATE INDEX CONCURRENTLY "PublicOrderTicket_tenantId_branchId_sourceIpHash_createdAt_idx" ON "PublicOrderTicket"("tenantId","branchId","sourceIpHash","createdAt");` — **este é o índice que torna a antifraude do bloco B0 possível.** Tabela existente ⇒ `CONCURRENTLY`. |
| 32–38 | `..._branch_settings_public_order_allows_cash_on_delivery` … `_requires_pin_confirm` | um `ADD COLUMN` cada, seguindo `20260728023000..23009` |
| 39–48 | `..._delivery_order_address_number` … `_change_for_cents` | um `ADD COLUMN` cada |
| 49 | `..._mapbox_usage_counter_table` | `CREATE TABLE "MapboxUsageCounter" (…)` — `@@unique([tenantId, branchId, day, api])`, `calls Int`, para o corte de cota (D11) |

---

## 3. CONTRATO DA API

### 3.1 Rotas públicas alteradas

**`GET /public/v1/s/:storeSlug`** (`public-store.controller.ts:56`) — ganha bloco `delivery`. **Sem coordenada da loja e sem polígono**:

```jsonc
"delivery": {
  "enabled": true,            // publicOrderAcceptsDelivery, hoje nunca lido
  "maxKm": 8,
  "fromFeeCents": 500,
  "etaMinutes": { "min": 45, "max": 70 },
  "payment": { "cash": true, "card": false, "pix": false, "maxChangeCents": 10000 }
}
```
Throttle mantido em `{ limit: 120, ttl: 60_000 }`. Cache: `Cache-Control: public, max-age=60, must-revalidate`.

### 3.2 Rotas públicas novas (3) — todas em `PublicStoreController`

O `@PublicRoute` é **de classe** (`public-store.controller.ts:37-43`), então o motivo precisa ser reescrito para cobrir as novas rotas e continuar casando a regex de defesa do contrato (`auth/route-authentication-contract.spec.ts:116`: `assinatura|token|chave|isca|teto de|uso unico|re-consulta`). Sugestão de texto a acrescentar: *"…a cotação de entrega devolve apenas taxa e prazo, nunca coordenada; o ponto viaja num quoteToken opaco com assinatura HMAC, teto de 6 ajustes e validade de 30 min, e o POST de pedido re-consulta a assinatura em vez de aceitar valor do corpo."*

E as 3 linhas **obrigatórias** em `EXPECTED_PUBLIC_ROUTES` (`:41-69`, comparação de CONJUNTO — sem isso o CI fica vermelho):
```
'GET /public/v1/s/:storeSlug/delivery/map/:quoteToken',
'POST /public/v1/s/:storeSlug/delivery/preflight',
'POST /public/v1/s/:storeSlug/delivery/quote',
```

**a) `POST /public/v1/s/:slug/delivery/preflight`** — veredito por CEP, zero digitação além de 8 dígitos.
```ts
// dto/delivery-preflight.dto.ts
class DeliveryPreflightDto { @Matches(/^\d{8}$/) postalCode!: string; }
// resposta
{ inArea: boolean, distanceKm: number | null, feeCents: number | null,
  etaMinutes: { min: number, max: number }, near: boolean, reason: 'OK'|'OUT_OF_AREA'|'DELIVERY_OFF'|'NO_ORIGIN' }
```
- **Nunca devolve `lat`, `lng` nem `label`.** É a diferença entre uma cotação e um serviço de geocoding grátis para terceiros.
- Throttle `{ limit: 20, ttl: 60_000 }`. `Cache-Control: no-store`.
- Cache de servidor LRU por `(branchId, cep8)`, TTL 24 h, teto 5.000 entradas. CEP é estável; é o cache mais valioso do sistema.
- `near = true` quando passa de `maxKm` por menos de 1 km → não recusa, pede o número.

**b) `POST /public/v1/s/:slug/delivery/quote`** — cotação autoritativa.
```ts
class DeliveryQuoteDto {
  @Matches(/^\d{8}$/) postalCode!: string;
  @IsString() @MaxLength(120) street!: string;
  @IsString() @MaxLength(12)  number!: string;      // "S/N" aceito
  @IsOptional() @IsString() @MaxLength(80)  neighborhood?: string;
  @IsOptional() @IsString() @MaxLength(80)  city?: string;
  @IsOptional() @IsString() @Length(2, 2)   state?: string;
  @IsOptional() @ValidateNested() @Type(() => GpsHintDto) gps?: GpsHintDto; // {lat,lng,accuracyM}
}
// resposta
{ quoteToken: string, feeCents: number, etaMinutes: number, inArea: boolean,
  distanceKm: number, feeBasis: 'mapbox'|'osrm'|'straight', areaBasis: 'ISOCHRONE'|'RADIUS',
  precision: { accuracy: string, confidence: string, houseNumber: string, doorConfident: boolean },
  needsPin: boolean, requiresReference: boolean,
  mapPath: '/public/v1/s/:slug/delivery/map/<quoteToken>', label: string }
```
- `label` é o endereço **normalizado do CEP + o número digitado**, não `display_name` de geocoder — é o dado humano, não o de roteirização.
- Throttle `{ limit: 8, ttl: 600_000 }` (mais apertado que o preflight: cada chamada custa um Geocoding + um Directions).
- `Cache-Control: no-store`.

**`quoteToken`** — `base64url(payload) + "." + base64url(HMAC-SHA256(payload, PUBLIC_STORE_TOKEN_SECRET))`, não JWT. Payload compacto: `{ b: branchId, la, ln, gla, gln, f: feeCents, d: routeMeters, e: etaMin, fb, ab, ch: configHash, acc, conf, hn, ps, adj: 0, exp }`. Validade 30 min. **A coordenada nunca sai do servidor.** Mesma filosofia de `trackingTokenHash` (`schema.prisma:653`).

**c) `GET /public/v1/s/:slug/delivery/map/:quoteToken`** — proxy da Static Images API.
- Verifica HMAC, extrai lat/lng, monta a URL Mapbox **no servidor**, faz `fetch`, devolve `image/png`.
- Aceita `?dx=&dy=&z=` (deslocamento em pixels sob a mira fixa). O servidor converte pixel→lat/lng em Web Mercator, **incrementa `adj`** no payload e devolve `X-Quote-Token` no cabeçalho de resposta com o token novo. Recusa com `409` quando `adj > 6` — é o teto duro de gasto por sessão de checkout.
- `Cache-Control: private, max-age=300`. Cache de servidor LRU 512 imagens / 200 MB.
- `zoom` travado em 17–18 (abaixo disso o arraste não tem resolução para significar nada).
- Estilo `mapbox/standard-satellite` quando `?sat=1` — no Brasil é a imagem de satélite que resolve condomínio, vila e comunidade.

### 3.3 `POST /public/v1/s/:slug/orders` (alterada)

`CreatePublicOrderDto` (`dto/create-public-order.dto.ts`) ganha:
```ts
  @IsIn(['PICKUP', 'DELIVERY'])                 fulfillment!: 'PICKUP' | 'DELIVERY';
  @ValidateIf(o => o.fulfillment === 'DELIVERY') @IsString() @MaxLength(512) quoteToken!: string;
  @IsOptional() @IsString() @MaxLength(60)      addressComplement?: string;
  @IsOptional() @IsString() @MaxLength(140)     addressReference?: string;
  @IsEnum(PublicOrderPaymentIntent)             paymentIntent!: PublicOrderPaymentIntent;
  @IsOptional() @IsInt() @Min(0) @Max(500_000)  cashTenderedCents?: number;
  @IsOptional() @IsString() @MaxLength(140)     paymentIntentNote?: string;
```
**Regra escrita, não implícita** — o comentário de `public-order.service.ts:105-107` ("o corpo da requisição nunca informa valor") ganha um irmão explícito: taxa, distância, ETA, área e coordenada são **sempre** derivados do `quoteToken`; qualquer campo de valor no corpo é **rejeitado com 400**, nunca ignorado. Ignorar em silêncio é como um `deliveryFeeCents: 0` entra no `publicOrderTicket.create` no dia em que alguém escrever `...dto` no `data`.

Novo método privado em `PublicOrderService`:
```ts
private resolveCashChange(
  intent: PublicOrderPaymentIntent, totalCents: number,
  tenderedCents: number | undefined, maxChangeCents: number,
): { cashTenderedCents: number | null; cashChangeCents: number | null }
```
Regras (espelham `bills.service.ts:1345-1352` e `delivery.service.ts:1177`): troco fora de `CASH_ON_DELIVERY` → 400 `'Troco só existe em pagamento em dinheiro'`; `tendered == null` → `(null, null)`; `tendered < total` → 400 com o total; `tendered - total > maxChangeCents` → 400 com o teto; senão `(tendered, tendered - total)`.

**Gate de isolamento:** todas as consultas novas em `public-store/` precisam de `tenantId` **e** `branchId` **literais** no argumento e **zero `include`** (`scripts/check-public-store-isolation.mjs:159-184`). Os campos novos entram só no `select` de `branchSettings.findFirst` já existente (`public-order.service.ts:87-95`) — nenhuma query nova.

### 3.4 Rotas autenticadas alteradas

| Rota | Mudança |
|---|---|
| `GET /v1/storefront/orders` (`public-order-inbox.service.ts:41-63`) | `select` ganha `channel`, `addressLabel/Number/Complement/Reference`, `postalCode`, `precisionSource`, `geocodeAccuracy`, `pinAdjustedMeters`, `deliveryFeeCents`, `distanceMeters`, `deliveryEtaMinutes`, `deliveryFeeBasis`, `paymentIntent`, `cashTenderedCents`, `cashChangeCents`. |
| `POST /v1/storefront/orders/:id/accept` | Novo `assertDeliveryQuoteUnchanged`; **409 apenas quando `deliveryConfigHash` divergir** (se o hash bate, pula a chamada de rota — economia direta e o teste deixa de ser tautológico). **Nunca 409** quando o `basis` do aceite for `straight` e o da cotação não: um piscar do OSRM não diz nada sobre o pedido. |
| `GET /delivery/quote` e `POST /delivery` (`delivery.controller.ts`) | Passam a usar rota em vez de haversine (D7), e a resposta ganha `feeBasis` + `precision`. |
| `GET /delivery/overview` (`delivery.controller.ts:44`) | `zoneStats` **continua** em haversine de propósito: ele existe para casar com os anéis circulares desenhados no mapa. |

---

## 4. PRECISÃO DE LOCALIZAÇÃO — DA CAPTURA AO ENTREGADOR

### 4.1 Arquivos novos (todos em `services/api/src/delivery/`, exceto os do menu)

| Arquivo | Papel |
|---|---|
| `cep-provider.ts` | CEP → `{street, neighborhood, city, state}`. BrasilAPI primeiro, ViaCEP fallback. LRU 5.000, TTL 24 h. **Nunca** cacheia falha de transporte como "não existe". |
| `mapbox-geocoder.ts` | Geocoding v6 **structured input** (`address_number` + `street` + `place` + `region` + `postcode` + `country=br`, `autocomplete=false`, `permanent=true` só no submit). Devolve `accuracy`, `match_code.confidence`, `match_code.house_number`. Loga `res.status` em `warn` — o oposto do `if (!res.ok) return null` mudo de `routing-provider.ts`. |
| `address-precision.ts` | **PURO, determinístico, testável** — irmão de `delivery-zones.ts`. Onde a precisão vira decisão. |
| `delivery-area.ts` | **PURO** — `pointInContour` (ray casting) + `bandForPoint`. `ISOCHRONE` quando há polígono, queda automática para `RADIUS` (`feeForDistance`, `delivery-zones.ts:65`). |
| `static-map.service.ts` | Proxy + LRU + Web Mercator pixel→lat/lng. |
| `mapbox-budget.service.ts` | Contador por filial/dia na tabela `MapboxUsageCounter`; corta para `RADIUS`+haversine ao estourar e abre alerta operacional. |
| `geo-cache.ts` | LRU com teto e **TTL separado para acerto e para erro** — substitui os quatro `Map` sem teto (`geocoding-provider.ts:19`, `routing-provider.ts:55`, `:56`, `:102`). |
| `apps/menu/src/lib/mercator.ts` | ~20 linhas puras, zero dependência. |
| `apps/menu/src/screens/AddressScreen.tsx` | CEP → rua/bairro/cidade (editável) → número → complemento → referência. |
| `apps/menu/src/screens/PinConfirmScreen.tsx` | Mira fixa no centro, `<img>` que se move. |

**Mapbox GL JS não entra no `apps/menu`.** ~200 KB gz triplicariam um bundle de 66,9 KB, e o `apps/menu/vite.config.ts` trava `connect-src 'self'` — chamada direta ao Mapbox pelo navegador é bloqueada por CSP, o que já força o desenho certo.

### 4.2 A regra de decisão, em código

```ts
// services/api/src/delivery/address-precision.ts
export type MapboxPrecision = { accuracy: string; confidence: string; houseNumber: string };

/** A porta, ou o meio da rua? Três sinais, não um. */
export function isDoorConfident(p: MapboxPrecision): boolean {
  return ['rooftop', 'parcel', 'point'].includes(p.accuracy)
      && ['exact', 'high'].includes(p.confidence)
      && p.houseNumber === 'matched';
}

/** `plausible` = número INTERPOLADO. É o sinal mais direto de "não é a porta". */
export function requiresPinConfirmation(p: MapboxPrecision, semNumero: boolean): boolean {
  if (semNumero) return true;                       // "S/N" pula o gate de house_number
  return !isDoorConfident(p) || p.houseNumber === 'plausible';
}

export function requiresReference(p: MapboxPrecision): boolean {
  return ['interpolated', 'approximate', 'street', 'unknown'].includes(p.accuracy);
}

export function metersBetween(a: LatLng, b: LatLng): number;   // haversine, reuso
export const MAX_PIN_DRIFT_METERS = 2000;                      // teto rígido
```

### 4.3 O caminho completo, passo a passo

| Passo | O que acontece | Qual API | O que é MEDIDO e GRAVADO |
|---|---|---|---|
| **1. Escolha** | Segmentado `[Retirar na loja] [Receber em casa]` **antes** de fechar o carrinho — muda o total, o formulário e a resposta a "vocês entregam aqui?". | nenhuma | `channel` |
| **2. GPS (opcional, nunca no load)** | Botão `📍 Usar minha localização` acima do CEP. `watchPosition` com `{enableHighAccuracy:true, maximumAge:0, timeout:12000}`, aceita quando `coords.accuracy <= 50`. Recusa → **não repergunta** (`sessionStorage`), foco vai para o CEP. | `navigator.geolocation` | `accuracy` em metros vira o `proximity` do geocode. `> 100 m` = torre de celular: **centra o mapa, não vira endereço.** |
| **3. CEP (8 dígitos)** | Preflight dispara no 8º dígito. Veredito antes de nome, telefone ou número. | `cep-provider.ts` + `Mapbox Geocoding v6` (centroide do CEP) | `precisionSource = CEP_CENTROID` no cache do preflight. Nada é gravado ainda. |
| **4. Endereço estruturado** | Rua/bairro/cidade voltam preenchidos e **editáveis**. Número é campo **separado**, nunca dentro da rua. Checkbox "sem número (S/N)". | — | `addressStreet`, `addressNeighborhood`, `addressCity`, `addressState`, `postalCode`, `addressNumber` |
| **5. Geocode autoritativo** | Structured input, `autocomplete=false`, `proximity` = GPS ou origem da filial, `country=br`. | **Mapbox Geocoding v6** | `geocodedLatitude/Longitude`, `geocodeAccuracy`, `geocodeConfidence`, `geocodeHouseNumberMatch`, `geocodedAt` |
| **6. Gate** | `isDoorConfident()` decide se o pino é obrigatório. `rooftop/parcel` → botão "É aqui" já habilitado (1 toque). `interpolated` → exige o toque. `street/approximate/unknown` → **arrasto obrigatório**, botão travado, e `addressReference` vira campo obrigatório. | `address-precision.ts` (puro) | `needsPin`, `requiresReference` no `quoteToken` |
| **7. Pino** | Mira `✛` **fixa no centro**, o mapa é que se move (no celular o dedo tapa o marcador). Zoom 17–18. Círculo de `accuracy` desenhado quando a origem é GPS — comunica incerteza honestamente. Botão satélite. Máx. 6 ajustes. | `static-map.service.ts` → **Mapbox Static Images** | Ao soltar: `latitude/longitude` = pino, `precisionSource = PIN_CONFIRMED`, `pinAdjustedMeters = metersBetween(geocode, pino)`. **`> 2000 m` é recusado** — não é erro de dedo, é alguém cotando perto e arrastando depois de ver a taxa. |
| **8. Taxa e área** | `routing.route()` origem→pino; `feeForDistance(routeMeters/1000, cfg)`; `pointInContour` quando há isochrone. | **Directions `driving-traffic`** + **Isochrone** | `distanceMeters` (rota), `deliveryEtaMinutes`, `deliveryFeeCents`, `deliveryFeeBasis`, `deliveryAreaBasis`, `deliveryConfigHash` |
| **9. Congelamento** | Tudo acima entra no `quoteToken` assinado; o `POST /orders` copia do token para o ticket. | — | Ticket completo |
| **10. Aceite** | `assertDeliveryQuoteUnchanged` (só quando o hash mudou) → `DirectOrderService.create` com `channel: DELIVERY`, `extraFeeCents` = taxa, e o `DeliveryOrder` criado **dentro da mesma transação** pelo callback `extend` (`direct-order.service.ts:66`, `:400`). | — | `DeliveryOrder` com `precisionSource`, `geocodeAccuracy`, `pinAdjustedMeters`, `addressReference`, `declaredPaymentMethod`, `changeForCents`, `source: 'PUBLIC_LINK'`, `promisedAt`/`promisedDeadlineAt` (`schema.prisma:1389-1390`, **hoje nunca escritas por ninguém**) |
| **11. Entregador** | Cartão do endereço em `CourierOperationsModal` mostra selo de precisão + referência + troco na carteira. | — | — |

**Se o `extend` ficar fora da transação, uma falha entre os dois passos produz um pedido `DELIVERY` sem `DeliveryOrder`: comida pronta, invisível na Central de Rotas, ninguém para rotear.** Hoje `public-order-inbox.service.ts:102` chama `create` sem callback.

### 4.4 Como a precisão fica VISÍVEL (e vira aprendizado)

Selo por entrega, derivado só de `precisionSource` + `geocodeAccuracy` — nenhum campo novo:

| Selo | Regra | Texto no cartão do entregador |
|---|---|---|
| `.delivery-precision--exact` | `PIN_CONFIRMED` ou (`GEOCODE` e `rooftop`/`parcel`) | "Ponto confirmado pelo cliente" |
| `.delivery-precision--approx` | `interpolated` / `point` sem pino | "Endereço aproximado — confira a referência" |
| `.delivery-precision--weak` | `street` / `approximate` / `unknown` | "Só a rua foi encontrada — ligue ao chegar" |

`pinAdjustedMeters` agregado por CEP ao longo de semanas diz **qual CEP a base do provedor erra** — material para a Sinapse, do mesmo tipo do `zoneNote` em `delivery.service.ts:320-330`. Não é código da v1, mas a coluna que torna isso possível nasce agora.

---

## 5. ALERTA — DESENHO COMPLETO

### 5.1 Onde monta

```tsx
// apps/web/src/app/providers.tsx — entre ToastProvider (:45) e <App/> (:46)
<ToastProvider>
  <StorefrontAlarmProvider>
    <App />
  </StorefrontAlarmProvider>
</ToastProvider>
```
Acima das 4 subárvores de `App.tsx` (dashboard, `/waiter`, `/kds`, `/platform`) — `AppShell` cobriria só o dashboard (`OperationalDashboard.tsx:1061`) e a seção remonta por `key={activeSection}` (`:1094`), o que zeraria o alarme a cada troca de aba. Dentro de `RealtimeProvider` (socket), `AuthProvider` (permissões), `SettingsProvider` (`enableSoundAlerts`, `enableBrowserNotifications`) e `ToastProvider`.

### 5.2 Bus de eventos — a mudança mínima obrigatória

`useRealtime().events` é `eventsRef.current` com throttle de render (`RealtimeProvider.tsx:209-215`): uma rajada de 3 pedidos em 1 s colapsa. Novo `apps/web/src/realtime/realtime-event-bus.ts` (Set de handlers, módulo, sem React) e **uma linha** dentro de `handleAnyEvent`, ao lado de `scheduleEventRender(emittedAt)` (`RealtimeProvider.tsx:213`):

```ts
emitRealtimeEvent(event, payload?.data);   // síncrono, sem throttle, sem perda
```

**Reconciliação:** o alarme dispara com a **união** de duas fontes — o evento do bus (velocidade) e qualquer ticket `PENDING_REVIEW` da query `["storefront-inbox"]` ainda não marcado como visto (verdade). Cobre aba dormindo, socket caído e `resyncOperationalQueries` (`realtime-query-router.ts:73-80`). O payload continua sendo só `{ ticketId, totalCents }` (`public-order.service.ts:179-184`) — **o alarme toca com contagem e valor, hidrata depois**. Endereço e telefone nunca viajam pelo socket.

### 5.3 Arquivos

| Arquivo | Papel |
|---|---|
| `apps/web/src/lib/audio-engine.ts` | **Um único `AudioContext` global**, substituindo os dois de hoje (`lib/alert-sound.ts:8`, `kds/kds-sounds.ts:33`). `await ctx.resume()` com o retorno **checado** — o `void ctx.resume()` de `alert-sound.ts:27` e `:50` é exatamente o bug do "fica mudo e ninguém sabe", e `unlocked = true` em `:28` é setado mesmo quando o resume falha, o que faz `isKdsAudioBlocked()` (`kds-sounds.ts:126`) mentir. |
| `apps/web/src/lib/critical-operation.ts` | `beginCriticalOperation(id, label)` / `endCriticalOperation(id)` / `useCriticalOperation(active, label)`. |
| `apps/web/src/lib/tab-notifier.ts` | `Notification` com `tag:'mawall-public-order'`, `renotify:true`, `requireInteraction:true` + título e favicon-badge em canvas. |
| `apps/web/src/features/commerce/StorefrontAlarmProvider.tsx` | Estado, eleição de líder, escalada, teto. |
| `apps/web/src/features/commerce/StorefrontAlarmSurface.tsx` | As três superfícies. |
| `apps/web/src/features/commerce/storefront-alarm.css` | Estilos. |
| `apps/web/src/features/commerce/TerminalReadinessCard.tsx` | Checklist "Preparar este terminal", em Configurações. |

### 5.4 O som

- **Nada de tom contínuo** — contínuo é lido como defeito de equipamento e é a razão nº 1 de alguém arrancar a caixa de som.
- **3 pulsos, não 2.** O `newTicket` do KDS tem 2 (`kds-sounds.ts:135-138`) e está certo para o KDS; o pedido do link precisa ser **audivelmente diferente**, senão a cozinha aprende a ignorar.
- Portadora ≥ 700 Hz (alto-falante de notebook não reproduz abaixo de ~300 Hz); ataque ≥ 15 ms com `exponentialRampToValueAtTime`, como `alert-sound.ts:39` já faz.
- **Ciclo agendado no relógio do áudio** (`osc.start(ctx.currentTime + k)`, 20 s à frente), não em `setTimeout` — aba oculta sofre throttling de timers, e só uma aba **já audível** é isenta.

```
Estágio 1 (0–30 s)     : [880, 880, 1174] · 110 ms · gap 90 ms · a cada 6 s · ganho 0.6
Estágio 2 (30–90 s)    : [880, 1174, 880, 1174] · 100 ms · a cada 4 s · ganho 0.8
Estágio 3 (90 s–10 min): estágio 2 + pip 520 Hz de fecho · a cada 3 s · ganho 1.0
Estágio 4              : NÃO EXISTE. Teto rígido.
Pedido novo durante alarme: 1 chirp (1318 Hz, 80 ms). A contagem sobe. O CICLO NÃO REINICIA.
```

### 5.5 As três superfícies (função pura)

| Estado | Quando | Comportamento | Classe |
|---|---|---|---|
| `takeover` | áudio `BLOCKED` **e** nenhuma operação crítica | Tela cheia, botão gigante `ATIVAR SOM E VER PEDIDO`. É seguro ser agressivo: se não houve gesto, não há ninguém operando. | `.storefront-alarm--takeover` |
| `modal` | nenhuma operação crítica, `activeDialogs` vazio (`ui/dialog-lifecycle.ts:16`), aba visível | Portal, z-index **4000** (acima de `.doc-modal-backdrop: 3600`), `role="alertdialog"` + `aria-modal="false"`, **sem focus trap, sem scroll lock**, botão "Continuar o que eu estava fazendo" rebaixa para `docked` por 60 s. | `.storefront-alarm--modal` |
| `docked` | operação crítica em andamento | Faixa fixa ~64 px que **empurra** o layout (não cobre), sem roubar foco, **som continua**. | `.storefront-alarm--docked` |

**O alarme não importa `useDialogLifecycle`** (`apps/web/src/ui/dialog-lifecycle.ts:114-166`): nem o focus trap nem o `acquireBodyScrollLock` (`:26`) — arrancariam o foco do caixa no meio de digitar o valor. Ele só **lê** `activeDialogs`.

"Operação crítica" é **explícita e observável**, registrada em: `components/table-action/TableOperationModal.tsx` (PaymentPanel, fechamento de conta) e `components/cash/CashDialogs.tsx` (fechamento e conferência de caixa).

**Regra de ouro: o som nunca é suprimido por operação crítica; apenas a superfície é rebaixada.**

### 5.6 Múltiplas abas e dispositivos

- **Mesma máquina:** eleição de líder por `navigator.locks.request("mawall:alarm-audio", {mode:"exclusive"}, () => new Promise(()=>{}))`. Quem obtém o lock é o **único que emite som**; ao fechar a aba, a próxima assume sem janela de silêncio e sem heartbeat. Fallback: `BroadcastChannel("mawall-alarm")`, heartbeat 1,5 s, menor `startedAt` vence.
- **Todas as abas mostram a superfície visual** — três telas devem *ver*, uma deve *tocar*. Só a aba visível promove para `modal`.
- **Entre dispositivos:** balcão e cozinha tocam juntos, e param juntos quando chega `public_order.accepted` / `public_order.rejected` (`public-order-inbox.service.ts:148`, `:198`) — o sinal de parada global já existe, sem endpoint novo.

### 5.7 PLANO B — quando o navegador bloqueia o som

O que **dá** para detectar: `navigator.userActivation.hasBeenActive`; `await ctx.resume()` seguido de `ctx.state !== "running"`; rejeição de `play()`.
O que **não dá** para detectar, com nenhuma API web: aba mutada, volume do SO em zero, mixer do Windows com o Chrome mudo, saída no HDMI de uma TV desligada. **Um `AnalyserNode` mede o grafo, não a saída.**

Consequência de projeto: **a verificação final é humana e precisa ser ritualizada, não deduzida.**

| Camada | O quê |
|---|---|
| **L0 — Prevenir** | Destravar o `AudioContext` no **primeiro** `pointerdown`/`keydown` da sessão, em qualquer lugar. O submit do login já é um gesto: destravar ali resolve a maioria dos casos. Hoje isso só acontece dentro do sino, se `soundEnabled` (`AlertsBell.tsx:78-87`). |
| **L1 — Verificar** | `await ctx.resume()`; se `state !== "running"` → estado `BLOCKED` num store observável. Nunca engolir a promise. |
| **L2 — Degradar visível** | `takeover` de tela cheia com `ATIVAR SOM E VER PEDIDO`. Um clique destrava e toca imediatamente. |
| **L3 — Fora da aba** | `Notification` — **o som da notificação é do SO e não passa pela política de autoplay**, é o único canal audível numa aba de fundo bloqueada. Permissão pedida na **abertura de turno**, nunca no load (prompt no load = negado por reflexo). |
| **L4 — Curar de vez** | `TerminalReadinessCard`: (1) instalar o PWA — `scope:'/'` (`apps/web/vite.config.ts:136`) já cobre o dashboard e **PWA instalado é isento da política de autoplay no Chrome**; (2) Som do site = Permitir; (3) permitir notificações; (4) **Testar som → "Você ouviu? Sim / Não ouvi"**, obrigatório na abertura de turno. |
| **L5 — Escalar para humano** | Passados **10 min**, o som **para sozinho**, o alarme vira barra vermelha permanente e o backend abre um `OperationalAlert` CRITICAL ("pedido do link sem resposta há 10 min") roteado pela torre em `AlertsCenter`. **Escalar para um humano, não para mais decibéis** — é a regra que impede o alarme de ser desligado no disjuntor. |

**Web Push real** (servidor → aba fechada) exigiria VAPID + handler `push` no SW, o que quebra com `generateSW` (`apps/web/vite.config.ts:136`). Fora da v1; registrar a dívida.

### 5.8 Não virar tortura

1. **Uma superfície, N pedidos.** 10 pedidos = 1 banner com contagem 10 e lista rolável. Nunca 10 modais.
2. **O ciclo não reinicia** com pedido novo.
3. **"Silenciar 5 min"** cala **só o som**; o banner fica, vermelho, com "silenciado até 14:32", e continua contando. Silêncio sem rastro visível é como pedidos se perdem.
4. **Não existe "silenciar para sempre"** dentro do alarme — só em Configurações, com marcador permanente no shell.
5. Aceitar/recusar é o único fim natural; "Estou vendo" cala o som e mantém o banner.

### 5.9 Acessibilidade e chaves de texto

`role="alertdialog"`, `aria-modal="false"`, linha `aria-live="assertive"`. Hotkey global **`Alt+P`** anunciada no próprio banner. `prefers-reduced-motion` (já detectado em `AlertsBell.tsx:34-40`): sem pulsação — a urgência vira tipografia e cor. Screen Wake Lock re-adquirido no `visibilitychange`, engolindo `NotAllowedError`.

Chaves nos **dois** catálogos (`apps/web/src/i18n/locales/pt-BR.ts` **e** `en-US.ts` — o CI compara os conjuntos):

```
storefront.alarm.title                 "Pedido novo do link"
storefront.alarm.count                 "{{count}} pedidos novos do link"
storefront.alarm.waiting               "esperando há {{minutes}} min"
storefront.alarm.accept                "Aceitar"
storefront.alarm.reject                "Recusar"
storefront.alarm.open                  "Ver na caixa de entrada"
storefront.alarm.acknowledge           "Estou vendo"
storefront.alarm.silence5              "Silenciar 5 min"
storefront.alarm.silencedUntil         "Silenciado até {{time}} — o pedido continua esperando"
storefront.alarm.resume                "Continuar o que eu estava fazendo"
storefront.alarm.blockedTitle          "O navegador bloqueou o som deste terminal"
storefront.alarm.blockedAction         "ATIVAR SOM E VER PEDIDO"
storefront.alarm.hotkeyHint            "Alt+P abre este alerta de qualquer tela"
storefront.alarm.escalated             "Sem resposta há 10 min. O som parou; o aviso não."
storefront.terminal.title              "Preparar este terminal"
storefront.terminal.installPwa         "Instalar o aplicativo (libera o som automático)"
storefront.terminal.allowSound         "Permitir som para este site"
storefront.terminal.allowNotifications "Permitir notificações"
storefront.terminal.testSound          "Testar som"
storefront.terminal.testHeard          "Ouvi"
storefront.terminal.testNotHeard       "Não ouvi"
```

Classes CSS (`storefront-alarm.css`): `.storefront-alarm`, `--takeover`, `--modal`, `--docked`, `--silenced`, `--escalated`, `__count`, `__list`, `__item`, `__waiting`, `__actions`, `__silence`, `__unlock`, `__hotkey`.

E em `apps/menu/src/strings.ts` (dicionário congelado, sem i18next — pt-BR e ponto):
```
t.fulfillment.pickup            'Retirar na loja'
t.fulfillment.delivery          'Receber em casa'
t.address.cepLabel              'CEP'
t.address.useLocation           'Usar minha localização'
t.address.locationDenied        'Seu navegador bloqueou a localização para este site. Preencha o CEP — funciona igual.'
t.address.numberLabel           'Número'
t.address.noNumber              'Sem número (S/N)'
t.address.complementLabel       'Complemento'
t.address.referenceLabel        'Ponto de referência'
t.address.referenceRequired     'Precisamos da referência: encontramos só a rua, não o número.'
t.pin.title                     'Confirme onde é a entrada'
t.pin.drag                      'Arraste o mapa até a mira ficar na entrada'
t.pin.confirm                   'É aqui'
t.pin.satellite                 'Ver por satélite'
t.pin.tooFar                    'Esse ponto está longe demais do endereço digitado.'
t.area.outTitle                 'Ainda não chegamos aí.'
t.area.outBody                  (km, maxKm) => `Seu endereço fica a cerca de ${km} km e hoje entregamos até ${maxKm} km. Sua sacola está guardada.`
t.area.switchToPickup           'Mudar para retirada'
t.area.changeAddress            'Trocar o endereço'
t.payment.title                 'Como você vai pagar'
t.payment.cash                  'Dinheiro na entrega'
t.payment.card                  'Cartão na entrega'
t.payment.pix                   'Pix na entrega'
t.payment.changeFor             'Precisa de troco para quanto?'
t.payment.noChange              'Não preciso de troco'
t.payment.changePreview         (v) => `Troco de ${v}`
t.payment.changeTooHigh         (max) => `Hoje o troco vai até ${max}. Escolha um valor menor ou outra forma de pagamento.`
```
Classes CSS (`apps/menu/src/shop.css`, prefixo `.shop-` já estabelecido em `:118-520`): `.shop-fulfillment`, `.shop-fulfillment__option`, `.shop-cep`, `.shop-pin`, `.shop-pin__map`, `.shop-pin__crosshair`, `.shop-pin__sat`, `.shop-precision`, `.shop-precision--weak`, `.shop-payment`, `.shop-payment__option`, `.shop-change`.

---

## 6. ORDEM DE IMPLEMENTAÇÃO

> Regra: nada que gasta dinheiro ou expõe superfície anônima entra antes do bloco que o contém. Os blocos B0–B1 são pré-requisitos duros: sem eles, entrega no link é um mecanismo de saque com um `@Throttle` por IP na frente.

### **B0 — Antifraude que o comentário já promete (2 d)**
- **Muda:** `public-order.service.ts` ganha `assertBranchHourlyCap()` (lê `publicOrderHourlyCap`, `schema.prisma:799`) e `assertIpNotFlooding()` (lê `sourceIpHash`, hoje write-only). Índice da migração 31. Corrigir o comentário mentiroso de `public-store.controller.ts:113-115`.
- **Teste:** `public-store.integration.spec.ts` — 121 tickets na mesma hora ⇒ 429; 6 tickets do mesmo `sourceIpHash` em 10 min ⇒ 429; tickets de filial diferente não contam.
- **Pronto:** `pnpm --filter api test:integration` verde e `publicOrderHourlyCap` aparecendo em ao menos um `grep` de `src/public-store/`.

### **B1 — Credencial, cota e caches com teto (2 d)**
- **Muda:** `config/env.schema.ts` (`MAPBOX_PUBLIC_TOKEN` novo, `NOMINATIM_URL` obrigatória no `superRefine` de `:730` quando entrega + link ligados); `delivery/geo-cache.ts` (LRU + TTL separado para erro) substituindo os 4 `Map` sem teto; `mapbox-budget.service.ts` + tabela; `routing-provider.ts` passa a **logar `res.status` em `warn`** e `hasLiveTraffic` passa a refletir a última chamada real, não a existência da string.
- **Teste:** `delivery/geo-cache.spec.ts` (LRU evita crescimento ilimitado; 429 **não** vira cache negativo permanente); `mapbox-budget.spec.ts` (estourou ⇒ `basis === 'RADIUS'` + alerta).
- **Pronto:** 10.000 endereços distintos ⇒ memória do cache limitada ao teto; boot falha com mensagem clara sem `NOMINATIM_URL`.

### **B2 — Precisão de geocoding (3 d)**
- **Muda:** `cep-provider.ts`, `mapbox-geocoder.ts`, `address-precision.ts` (puro); `geocoding-provider.ts` vira fallback com `accuracy: 'unknown'`.
- **Teste:** `address-precision.spec.ts` — tabela verdade completa de `isDoorConfident` / `requiresPinConfirmation` / `requiresReference`, incluindo `house_number: 'plausible'` ⇒ pino obrigatório e `S/N` ⇒ pula o gate de número.
- **Pronto:** `unknown` **sempre** cai em "arrasto obrigatório". Fallback degradado que pede confirmação é honesto; fallback degradado que finge certeza é o que mata a entrega.

### **B3 — Área e taxa por rota (2 d)**
- **Muda:** `delivery-area.ts` (puro); `delivery.service.ts:1508` e `:1633` trocam haversine por `routing.route()`; `normalizeConfig` aceita `areaMode`; **`zoneStats` (`:315`) fica como está**, de propósito.
- **Teste:** `delivery-area.spec.ts` (ray casting: ponto dentro, fora, sobre a aresta, polígono com furo); `delivery-zones.spec.ts` ganha caso "reta 2,9 km / rota 5,5 km ⇒ faixa diferente"; `basis: 'straight'` marca a taxa como estimativa em vez de recusar o pedido.
- **Pronto:** balcão e link cotam o **mesmo** endereço com a **mesma** taxa.

### **B4 — Schema e migrações (1 d)**
- **Muda:** os 49 arquivos da §2.5 + `schema.prisma`.
- **Teste:** `prisma migrate deploy` em base com tickets vivos; `onda3-database-invariants.integration.spec.ts` ganha os dois CHECK.
- **Pronto:** `SET NOT NULL` sem varredura longa; `INSERT` com troco em `PIX_ON_DELIVERY` é recusado **pelo banco**.

### **B5 — Cotação pública assinada + proxy de mapa (3 d)**
- **Muda:** `delivery-preflight.dto.ts`, `delivery-quote.dto.ts`, `quote-token.ts` (HMAC), `static-map.service.ts`, 3 rotas em `public-store.controller.ts`, 3 linhas em `EXPECTED_PUBLIC_ROUTES`, motivo do `@PublicRoute` reescrito.
- **Teste:** `route-authentication-contract.spec.ts` (conjunto exato); `pnpm check:public-store-isolation` (baseline ZERO, `tenantId` + `branchId` **literais**, zero `include`); `quote-token.spec.ts` (token adulterado ⇒ 400; expirado ⇒ 400; de outra filial ⇒ 404; 7º ajuste ⇒ 409); teste que assere que a resposta **não contém** `lat`, `lng` nem `label` de geocoder.
- **Pronto:** os 3 gates verdes e `MAPBOX_TOKEN` sem nenhuma ocorrência em resposta HTTP pública.

### **B6 — `apps/menu`: escolha, endereço, pino, pagamento (4 d)**
- **Muda:** `App.tsx` (2 telas novas), `AddressScreen.tsx`, `PinConfirmScreen.tsx`, `lib/mercator.ts`, `CheckoutScreen.tsx` (bloco de pagamento e troco; a linha de taxa de `:118-133` passa a mostrar valor real), `api.ts`, `strings.ts`, `shop.css`.
- **Teste:** `mercator.spec.ts` (round-trip pixel↔latlng com erro < 0,5 m no zoom 17); gate de bundle `pnpm check:web:bundle`.
- **Pronto:** bundle gz **≤ 85 KB** (hoje 66,9 KB; orçamento de +18 KB para tudo isto, sem Mapbox GL). Nenhum `connect-src` para fora de `'self'`.

### **B7 — Aceite com entrega (3 d)**
- **Muda:** `public-order.service.ts:163` (`channel` real, campos de endereço/pagamento, `resolveCashChange`, ler `publicOrderAcceptsDelivery`); `public-order-inbox.service.ts:102-111` (`channel: ticket.channel`, `extraFeeCents`, callback `extend` criando o `DeliveryOrder` **na mesma transação**, `promisedAt`/`promisedDeadlineAt`, `declaredPaymentMethod`, `changeForCents`); `assertDeliveryQuoteUnchanged`.
- **Teste:** integração — aceite de ticket `DELIVERY` produz `Order.channel = DELIVERY`, código `#D-`, `BillItem "Taxa de entrega"` e **exatamente um** `DeliveryOrder`; falha injetada no `extend` **não deixa** `Order` órfão; `deliveryConfigHash` igual ⇒ **zero** chamadas ao `RoutingProvider` no aceite; config mudada ⇒ 409 com o diff.
- **Pronto:** filial sem `Branch.latitude/longitude` (`schema.prisma:556-557`) **não consegue ligar** `publicOrderAcceptsDelivery` — hoje `delivery.service.ts:1506-1520` pula o bloco inteiro e o teste `outOfRange` nunca roda, o que significa entrega grátis para o Brasil inteiro.

### **B8 — Alerta (4 d)**
- **Muda:** `realtime-event-bus.ts` + 1 linha em `RealtimeProvider.tsx:213`; `lib/audio-engine.ts`; `lib/critical-operation.ts` + registros em `TableOperationModal.tsx` e `CashDialogs.tsx`; `lib/tab-notifier.ts`; `StorefrontAlarmProvider.tsx`; `StorefrontAlarmSurface.tsx`; `storefront-alarm.css`; `TerminalReadinessCard.tsx`; chaves nos dois catálogos.
- **Teste:** contrato `.mjs` novo `apps/web/src/lib/storefront-alarm-contract.test.mjs` — (a) o alarme **não** importa `useDialogLifecycle`; (b) a função pura de superfície devolve `docked` com operação crítica ativa e `takeover` com áudio `BLOCKED`; (c) 3 eventos em 1 s ⇒ contagem 3 e **um** ciclo; (d) `public_order.accepted` zera o alarme; (e) `>10 min` ⇒ som parado, banner vivo. `pnpm check:web:i18n` (chaves nos dois catálogos) e `check:web:a11y`.
- **Pronto:** os 5 contratos verdes. **Verificação manual obrigatória**, porque nenhuma API prova que o humano ouviu: abrir o dashboard sem clicar em nada, enviar um pedido pelo link, ver o `takeover` e ouvir o som após um clique.
- **Nota:** o Browser pane congela a linha do tempo de animação CSS e não emite eventos de `matchMedia` — validar por `preview_eval`, não por screenshot.

### **B9 — Entregador e Central de Rotas (2 d)**
- **Muda:** `CourierOperationsModal.tsx` (selo de precisão, referência, `changeForCents` na carteira); `RoutesDeliveries.tsx` (badge de origem `PUBLIC_LINK`); `MapboxDeliveryMap.tsx` (guard de "usuário interagiu" no `fitBounds`, `:670-683`, e `maxZoom` 16 → 18).
- **Teste:** `delivery-map-performance.test.mjs` (existente) continua verde — a animação segue paint-only por `line-trim-offset`.
- **Pronto:** o operador que deu zoom na portaria **não** é arremessado quando entra um pedido novo.

### **B10 — Endurecimento (2 d)**
- **Muda:** `delivery.` entra no mapa de permissões de `realtime/realtime.service.ts:220-279` **antes** de qualquer evento novo ser emitido (hoje cai em `return []` ⇒ sala da FILIAL INTEIRA, com endereço e telefone chegando ao KDS em quiosque); payload de evento vira referência mínima `{ deliveryId }`; alerta operacional de 10 min; `publicOrderAutoAccept` bloqueado com entrega ligada.
- **Teste:** `realtime.service.spec.ts` — todo prefixo emitido pelo sistema tem entrada no mapa (asserção de **conjunto**, igual ao contrato de rotas); `return []` só é alcançável por prefixo desconhecido.
- **Pronto:** nenhum evento com dado de cliente chega a socket sem `order.view`.

**Total: ~28 dias úteis.** Caminho crítico B0 → B1 → B2 → B3 → B4 → B5 → B7. B6, B8 e B9 paralelizam depois de B4/B5.

---

## 7. O QUE NÃO FAZER AGORA

| Não fazer | Por quê |
|---|---|
| **Pix online no link (`PIX_ONLINE`)** | `PagSeguroClient` não tem `refund`; o único `TefPaymentAdapter` implementado é o `DisabledTefPaymentAdapter`, que lança. Pedido pago + recusado = estorno manual no painel do PagBank. Declare o valor no enum, mantenha `false`. |
| **Search Box API / Address Autofill** | Não cobrem o Brasil. Adotar seria construir a captura inteira sobre um produto que devolve zero resultado no país. |
| **Mapbox GL JS no `apps/menu`** | ~200 KB gz num bundle de 66,9 KB, numa página que precisa abrir em 3G com o cliente com fome. E o CSP do app (`apps/menu/vite.config.ts`) trava `connect-src 'self'`. |
| **Optimization API v2** | Beta pública com inscrição de early access. Não se constrói despacho de produção sobre isso. |
| **Map Matching / rastro real do entregador** | Não existe GPS de entregador em lugar nenhum: `Courier` (`schema.prisma:1326-1347`) não tem lat/lng nem `lastSeenAt`, e a moto que anda no mapa é interpolação por relógio (`components/delivery/geo-sim.ts:165-186`). Map Matching sem GPS não tem entrada. |
| **Matrix API para despacho** | Só compensa com vários entregadores simultâneos e GPS real. Antes disso, é custo por elemento sem decisão melhor no fim. |
| **PostGIS** | Nenhum tipo `geography`, nenhum índice GiST hoje. Migrar a stack espacial no mesmo trimestre em que se adiciona entrega é dobrar o risco por um ganho que só aparece com dezenas de milhares de entregas. |
| **Web Push real** | Exige migrar `generateSW` → `injectManifest` (`apps/web/vite.config.ts:136`) e VAPID. É uma frente própria. Registrar a dívida. |
| **Remover o Leaflet** (`RoutesDeliveries.tsx:395-750`) | É o caminho sem token, e enquanto a decisão D3/D4 sobre credenciais não estiver aplicada em produção ele é a rede de segurança. |
| **`simSpeed`** (`RoutesDeliveries.tsx:202`) | Só vira contradição quando existir GPS real. Hoje é inofensivo; remover agora é mexer em código que ninguém está tocando. |
| **Trocar `Float` por `Decimal` nas coordenadas** | `double precision` dá ≥12 casas decimais úteis — precisão sub-micrométrica, ordens de grandeza melhor que qualquer GPS civil. `Decimal(9,6)` daria 11 cm e seria mais lento em cada haversine. Não há perda de precisão nas colunas; a perda está no que **não existe** (proveniência), e é isso que a §2 corrige. |
| **Douglas-Peucker na simplificação de geometria** (`delivery.service.ts:1697-1709`, `:1133`, `geo-sim.ts:148-155`) | Amostragem por índice corta esquinas e desenha a linha atravessando quadras — é real, mas é cosmético diante de "o entregador foi para a rua errada". Fila de melhoria, não de v1. |
| **Autoaceite com entrega ligada** | Um trote anônimo despacharia entregador, comida e troco sem nenhum humano no caminho. |
| **Afrouxar o mapa de permissões do realtime para o alarme tocar em "qualquer tela"** | O comentário em `realtime.service.ts:269-275` já registra por escrito o que aconteceria. Com entrega, o que passa a vazar é endereço residencial e telefone. A insistência do alarme é **estado do cliente**, não escopo do servidor. |