# Onda 1c — Mesa por QR (Loja App v5) — handoff

Data: 30/09/2026. Branch `feat/loja-app-v5` (working tree, NÃO commitado — o orquestrador commita). Repo `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os`.

## 0. Resumo em cinco linhas

- **Admin QR** (`/v1/storefront/tables/*`): `POST :tableId/qr` emite/rotaciona e devolve o token em claro UMA vez (`Cache-Control: no-store`, audit `storefront.table_qr_issued` só com o hash); `GET qr` lista hashes. `branch.manage` **+ `table.manage`** no POST e **+ `table.view`** no GET (o catálogo RBAC exige a chave de mesa para recurso de mesa — verificado em `rbac-catalog.ts:63-68` e `tables.controller.ts:51-57`).
- **Pedido `TABLE`**: DTO aceita `fulfillment: 'TABLE'` + `tableToken? @MaxLength(128)`; admissão em `public-order.service.ts` (fora dos blocos congelados): `PUBLIC_TABLE` off → 409 `PUBLIC_FULFILLMENT_UNAVAILABLE`; token ausente/malformado/desconhecido/rotacionado/de outra filial → **404 uniforme `PUBLIC_TABLE_NOT_FOUND`**; mesa sem `TableSession` OPEN → **409 `PUBLIC_TABLE_CLOSED`**; `scheduledFor` com TABLE → 400 (D26); Pix/cartão ONLINE com TABLE → 400; ticket nasce `channel: DINE_IN` + `tableId` + `tableQrTokenHash`; `tableToken` fora de `canonicalIdempotencyRequest`; **nunca passa pelo autoaceite** (nem o cap o conta).
- **Aceite DINE_IN** (`public-order-inbox.service.ts`): novo caminho `aceitarNaMesa` → `OrdersService.createSentForSession` (método NOVO em `orders/orders.service.ts`): pedido nasce ENVIADO na **conta da mesa aberta** (comanda, `BillItem`, `recalculateBill`, estoque) numa transação, e o ticket é reivindicado no `extend` com o MESMO CAS do caminho de retirada/entrega. Sem sessão OPEN → 409 `PUBLIC_TABLE_CLOSED`; sem `OrdersService` no processo → 503 (fail-closed).
- **S-26**: `sanitizeText` na entrada já cobria; na SAÍDA a comanda de cozinha imprimia `item.notes` CRU (só relatórios filtravam). Corrigido em `printing/escpos-documents.ts` (`printableText` exportado, aplicado a nota/nome/complemento e ao bloco de canal) e provado por `nota-nao-comanda-a-impressora.spec.ts`. KDS web: nenhum `dangerouslySetInnerHTML` em `apps/web/src` (fora de um teste) — React escapa.
- **Gates**: typecheck ✅ · freeze 23/23 ✅ · isolation 0 violações (278 queries) ✅ · tenant-isolation ✅ · tenant-query-scoping ✅ (0 novas) · integration-registration ✅ · idempotency inventory repinado (`342/289/53/0`, sha `62836d20…`) ✅ · inventários de rota + grafo de injeção 31/31 ✅ · **integração 1/1 em banco descartável** ✅ · unit full: ver §6.

## 1. Arquivos criados / alterados

| Arquivo | O quê |
|---|---|
| `services/api/src/public-store/tables/table-qr-admin.service.ts` (NOVO) | `issue(user, tableId)` (rotaciona ativo → cria novo, audit `createWithin`), `list(user)`; `randomBytes(32).toString('base64url')` (43 chars, `TABLE_TOKEN_SHAPE`), `hashTableToken` (SHA-256 hex); tenant+branch literais; cruzamento em memória (sem `include`) |
| `services/api/src/public-store/tables/table-qr-admin.controller.ts` (NOVO) | `@Controller('v1/storefront/tables')`, `JwtAuthGuard + PermissionGuard`, `@RequireTransactionalMutations('storefront-tables')`, `@Header('Cache-Control','no-store')` nas duas, `@Throttle 30/600 s` no POST, `ParseUUIDPipe` no `:tableId` |
| `services/api/src/public-store/tables/table-qr-admin.service.spec.ts` (NOVO, 6) | token aleatório no alfabeto, só hash no insert/audit, rotação na mesma tx, 404 mesa alheia sem escrita, lista só hashes, sem filial → 400 |
| `services/api/src/public-store/tables/table-qr.integration.spec.ts` (NOVO, 1 caso grande, registrado em `test/jest-integration.json`) | emite → GET 200 `{Mesa 12, false}` / outro tenant 404 → pedido 409 fechada, 0 tickets → abre mesa → GET `true` → pedido `DINE_IN`+hash, PENDING mesmo com autoaceite ligado → `inbox.accept` → `Order` na sessão, `#M-…`, `IN_PREPARATION`, 1 comanda, 1 `BillItem` na conta da mesa, `Bill` recalculada, 0 contas novas, ticket ACCEPTED, mesa `ORDER_IN_PROGRESS` → rotação: antigo 404 (GET e POST), novo 200, lista com hash novo + `rotatedCount: 1` |
| `services/api/src/public-store/dto/create-public-order.dto.ts` | `@IsIn(['PICKUP','DELIVERY','TABLE'])`, `tableToken?: string` (`@IsOptional @IsString @MaxLength(128)`). Blocos `[freeze:dto:card*]` byte-idênticos (freeze 23/23) |
| `services/api/src/public-store/dto/public-quote.dto.ts` | `fulfillment` aceita `'TABLE'`; helper `cotaEndereco()` — CEP/número só obrigatórios em DELIVERY |
| `services/api/src/public-store/public-store.controller.ts` | UMA linha fora dos blocos: `quote()` trata `TABLE` como `PICKUP` (`quotePickup`) |
| `services/api/src/public-store/public-store-error-copy.ts` (+ `.spec.ts` +3 casos) | `PublicFulfillmentKind` += `'TABLE'` (+ mensagem), `PUBLIC_TABLE_CLOSED` + `tableClosed()` (409), `PUBLIC_TABLE_NOT_FOUND` + `tableNotFound()` (404) |
| `services/api/src/public-store/public-order.service.ts` | `canonicalIdempotencyRequest` apaga `tableToken`; `create()`: gate `PUBLIC_TABLE`, recusa online+TABLE, `publicOrderAcceptsTable` no select e em `modeEnabled`, `resolveTableAdmission` ANTES do cardápio, recusa `scheduledFor`+TABLE, `channel: DINE_IN` + `tableId` + `tableQrTokenHash`, `if (!wantsTable) scheduleAfterCommit(autoAccept)` DENTRO do bloco-sentinela (linha do sentinela intocada); novo `private resolveTableAdmission()` |
| `services/api/src/public-store/public-branches.service.ts` | `export const TABLE_TOKEN_SHAPE` (uma fonte para leitura, emissão e admissão) |
| `services/api/src/public-store/public-order-inbox.service.ts` | `@Optional() orders?: OrdersService` **ÚLTIMO**; `aceitarTicket`: `tableId` no select + fork `if (channel === DINE_IN) return this.aceitarNaMesa(...)` logo após `assertPricesUnchanged`; `aceitarAutomaticamente`: recusa `DINE_IN` (log `public_order_auto_accept_table_skipped`) e cap conta `channel: { not: DINE_IN }`; novo `private aceitarNaMesa()` |
| `services/api/src/public-store/public-order-mesa.spec.ts` (NOVO, 14) | admissão: DINE_IN+hash, sem autoaceite (controle PICKUP aceita), 409 fechada, 404 uniforme ×5 (sem ir ao banco quando malformado), capability off, acceptsTable off, D26, online ×2, `tableToken` fora da identidade |
| `services/api/src/public-store/public-order-inbox-mesa.spec.ts` (NOVO, 6) | automático recusa DINE_IN; cap exclui DINE_IN; aceite via `createSentForSession` (input, CAS `where/data`, audit/evento na tx, realtime); 409 sem sessão; total divergente derruba; 503 sem OrdersService |
| `services/api/src/public-store/nota-nao-comanda-a-impressora.spec.ts` (NOVO, 5) | S-26: entrada (`sanitizeText`), saída (`printableText`), comanda com nota maliciosa (0× `ESC p`, mesmo nº de `GS V`/`ESC @` que a limpa), nome/complemento, bloco de canal |
| `services/api/src/orders/orders.service.ts` | `import OrderChannel`; tipos exportados `SessionOrderInput`, `SessionOrderCreated`; método `createSentForSession(user, input, extend?)` (ver §3.3) |
| `services/api/src/printing/escpos-documents.ts` | `export function printableText()`; aplicado em `renderTicket` (nome, complemento, nota) e `renderTicketChannel` (nome, endereço ×4, observações ×2); `reportText` reusa |
| `services/api/src/public-store/public-store.module.ts` | +`TableQrAdminController` (controllers), +`TableQrAdminService` (providers), 2 imports |
| `services/api/src/auth/route-authority-inventory.spec.ts` | +2 linhas: `'GET /v1/storefront/tables/qr \| branch.manage+table.view'`, `'POST /v1/storefront/tables/:tableId/qr \| branch.manage+table.manage'` |
| `services/api/src/auth/route-authentication-contract.spec.ts` | **sem alteração** — nenhuma rota anônima nova (o `GET table/:token` da B1 já estava lá, linha 135) |
| `services/api/src/domain-events/http-idempotency-route-inventory.spec.ts` | `total 342`, `required 289`, sha `62836d20cdb56836b5ed0f006ed5516779a1dd309b46f8845aa1887d16b89c6e` (medido) + nota 1c |
| `services/api/test/jest-integration.json` | +`public-store/tables/table-qr.integration.spec.ts` |
| `scripts/check-public-store-isolation.mjs` | **sem alteração** — nenhuma leitura de tenant inteiro nova (todas as consultas da 1c levam `tenantId` + `branchId`) |

## 2. CONTRATOS para a loja (onda 2) e para o admin (onda 4)

### 2.1 Anônimo — `GET /public/v1/s/:storeSlug/table/:tableToken` (B1, wiring completo, verificado no banco)
`60/60 s`, `Cache-Control: no-store`, `X-Robots-Tag: noindex`. **200** `{ tableLabel: string, sessionOpen: boolean }`. **404** uniforme (`PUBLIC_TABLE` off, `publicOrderAcceptsTable` false, token fora de `^[A-Za-z0-9_-]{16,128}$`, hash desconhecido/rotacionado, mesa de outra filial). A loja lê `#mesa=<token>` do fragmento (D28), guarda em `sessionStorage` 4 h e chama isto antes da sacola; `sessionOpen:false` ⇒ tela "peça ao garçom para abrir a mesa" (o `POST` vai recusar com 409).

### 2.2 Anônimo — `POST /public/v1/s/:storeSlug/quote`
`fulfillment: 'TABLE'` agora é aceito e cota EXATAMENTE como `PICKUP` (sem CEP/número, sem geocoder, sem taxa; só `couponCode`/`subtotalCents`). O `quoteToken` devolvido é o mesmo envelope de retirada e serve no `POST /orders` com `TABLE`.

### 2.3 Anônimo — `POST /public/v1/s/:storeSlug/orders` com `fulfillment: 'TABLE'`
Corpo: tudo igual a `PICKUP` + **`tableToken: string` (obrigatório na prática, ≤128)**; `quoteToken` opcional (cupom); **sem `scheduledFor`**; `paymentIntent` ∈ `{CASH_ON_DELIVERY, CARD_ON_DELIVERY, PIX_ON_DELIVERY, VOUCHER_ON_DELIVERY}` — a tela relabela como "na mesa" (plano §4.2). Resposta 202 inalterada (`orderResponseV1`). Recusas, na ordem em que acontecem (todas ANTES de qualquer escrita):

| Status | `code` | Quando | Frase (já com acento) |
|---|---|---|---|
| 409 | `PUBLIC_FULFILLMENT_UNAVAILABLE` (`fulfillment: 'TABLE'`) | `PUBLIC_TABLE` off OU `publicOrderAcceptsTable` false | "O pedido na mesa não está disponível nesta loja agora. Chame o garçom para pedir — nada foi cobrado…" |
| 400 | — (`BadRequest`) | `paymentIntent` ∈ `{PIX_ONLINE, CARD_ONLINE}` com TABLE | "Na mesa o pagamento é feito com o garçom. Escolha pagar na mesa e envie de novo — nada foi cobrado." |
| 404 | `PUBLIC_TABLE_NOT_FOUND` | `tableToken` ausente, malformado, desconhecido, rotacionado, de outra filial/tenant, mesa apagada | "Não encontramos esta mesa. Leia o QR da mesa de novo — nada foi cobrado…" |
| 409 | `PUBLIC_TABLE_CLOSED` | mesa existe, QR ativo, mas nenhuma `TableSession` OPEN | "A mesa ainda não foi aberta. Peça ao garçom para abrir a mesa e envie de novo — nada foi cobrado…" |
| 400 | `PUBLIC_ORDER_SCHEDULE_REFUSED` | `scheduledFor` presente com TABLE (D26) | "Pedido na mesa é para agora. Remova o horário e envie de novo — nada foi cobrado." |

Depois disso valem as recusas de sempre (loja fechada, item indisponível, mínimo/máximo, cupom, captcha, tetos). O ticket nasce `PENDING_REVIEW` e **nunca é aceito automaticamente** — a tela de acompanhamento vai mostrar "aguardando a loja" até o operador aceitar (B3 já publica `serviceMode: 'TABLE'` e `tableLabel` no tracking, atrás do interruptor D30).

Idempotência: `tableToken` está FORA da identidade (`canonicalIdempotencyRequest`) — a retentativa com o mesmo `clientRequestId` e QR relido/rotacionado é o mesmo pedido.

### 2.4 Admin — `POST /v1/storefront/tables/:tableId/qr` (emitir/rotacionar)
`JwtAuthGuard + PermissionGuard`, **`branch.manage` E `table.manage`**, `@RequireTransactionalMutations('storefront-tables')` (⇒ header `Idempotency-Key`, `apiFetch` já semeia), `@Throttle 30/600 s`, `Cache-Control: no-store`, `:tableId` UUID. Sem corpo. **201/200**:
```json
{
  "tableId": "uuid", "tableLabel": "Mesa 12",
  "token": "<43 chars base64url — APARECE SÓ AQUI>",
  "tokenHash": "<64 hex>",
  "createdAt": "2026-09-30T12:00:00.000Z",
  "rotated": true,
  "fragment": "#mesa=<token>"
}
```
A folha de impressão (onda 4) monta `https://<storefront>/pedir/<slug>` + `fragment` com `qrcode-generator` no cliente, imprime e **descarta o token** (S-24). Repetir a chamada com a MESMA `Idempotency-Key` devolve a mesma resposta (recibo); com outra chave ROTACIONA (o QR anterior vira 404). **404** mesa de outra filial; **400** usuário sem filial.

### 2.5 Admin — `GET /v1/storefront/tables/qr` (lista, só hashes)
`branch.manage` E `table.view`, `Cache-Control: no-store`. **200**:
```json
{ "activeCount": 1,
  "tables": [ { "tableId": "uuid", "tableLabel": "Mesa 12", "code": "12",
                "active": { "tokenHash": "<64 hex>", "createdAt": "ISO" } | null,
                "rotatedCount": 1 } ] }
```
Ordenado por `sortOrder, code`. `activeCount` é o mesmo número que `GET /v1/storefront/config` publica como `activeTableQrCount` (B1) e que a regra cruzada `acceptsTable:true` exige ≥1.

### 2.6 Admin — `POST /v1/storefront/orders/:id/accept` (inalterado na assinatura)
Para ticket `DINE_IN` responde `{ ticketId, orderId, deliveryCreated: false }`. Recusas novas: **409 `{ code: 'PUBLIC_TABLE_CLOSED', message: 'A mesa deste pedido nao esta aberta. Abra a mesa no salao e aceite de novo.' }`**; **503** se o processo subiu sem `OrdersService` (nunca acontece no container real; `grafo-de-injecao.spec.ts` verde). A lista `GET /v1/storefront/orders` já traz `channel` (`'DINE_IN'`); **não** acrescentei `tableId`/rótulo da mesa à lista (§5.5).

### 2.7 Nomes
Capability de release: `PUBLIC_TABLE` (safeDefault false, cascata de `PUBLIC_STOREFRONT`; owner precisa criá-la nos 5 serviços Railway — 1a). Settings: `BranchSettings.publicOrderAcceptsTable` (B1 já expõe `acceptsTable` no config). Audit: `storefront.table_qr_issued` (metadata `{ tableId, tokenHash, rotated, rotatedCount }`), `public_order.accepted` (metadata ganha `tableId`, `tableSessionId` no caminho de mesa). Eventos: `public_order.accepted` (payload += `tableSessionId`), `order.created`/`order.sent` (source `OrdersService.createSentForSession`). Logs: `public_order_auto_accept_table_skipped`. Código do pedido de mesa: `#M-XXXXXX`.

## 3. Decisões e desvios do plano (com o porquê)

1. **Aceite DINE_IN por um método NOVO e atômico, `OrdersService.createSentForSession`, e não por `create → addItem → send`.** Medido: `OrdersService.create` DEVOLVE o rascunho que o garçom já tem aberto na mesma sessão (`orders.service.ts:778-790`) — os itens do link entrariam no meio do pedido dele e `send` despacharia os dele junto; e três transações separadas deixariam o ticket sem como reivindicar o pedido no MESMO commit (o CAS que o outro caminho tem via `DirectOrderService.create(extend)`). O método novo reusa os helpers privados de `send`/`addItem` (`ensureSessionOpen`, `ensureOrderingAllowed`, `validateModifierSelections`, `assertRecipeStockAvailable`, `createBillItemFromOrderItem`, `recalculateBill`, locks) e o `posCoreGate`. `DirectOrderService` NÃO foi tocado (é "entrada sem mesa" por definição e abriria `Bill` nova).
2. **Pix/cartão ONLINE com `TABLE` → 400.** O plano §4.2 diz "on-site intents relabelled"; migrar uma cobrança online para a conta compartilhada da mesa é frente de dinheiro que esta onda não abre (e o trilho está congelado). Recusa antes do bloco congelado; o aceite também recusa um ticket assim (dado antigo).
3. **`POST /orders` com token inválido → 404 `PUBLIC_TABLE_NOT_FOUND`** (e não 409/400): o `POST` não pode ser oráculo melhor que o `GET` (S-06); a tela trata um shape só ("leia o QR de novo"). Código próprio para a tela ramificar sem depender do status.
4. **Rotas admin de QR NÃO estão atrás de `PUBLIC_TABLE`.** A regra cruzada da B1 exige QR ativo ANTES de ligar `acceptsTable`; e o dono precisa imprimir as folhas antes de a capability ser ligada na Railway. O "404 uniforme quando off" vale para a superfície anônima (GET e POST públicos), que é onde a capability protege algo.
5. **`table.view`/`table.manage` em série com `branch.manage`** (verificado no catálogo). Formato do inventário: `branch.manage+table.manage` (`permissions.join('+')`).
6. **`POST /quote` ganhou `TABLE`** (plano §3.2 previa; B1 não fez): uma linha no controller e no DTO, para a loja não precisar mentir `PICKUP` na cotação do cupom.
7. **S-26 exigiu correção de código, não só spec:** `renderTicket` imprimia `item.notes` cru (só `reportText` filtrava). Exportei `printableText` e apliquei em toda saída de texto de gente na comanda e no bloco de canal. Comportamento inalterado para texto normal (acentos e `\n` preservados; `escpos.spec.ts` 100% verde).
8. **`aceitarAutomaticamente` recusa `DINE_IN` por conta própria** (um `findFirst` extra do canal) além do `if (!wantsTable)` em `create()`: a liberação pós-pagamento e a varredura de reparo chamam o automático sem passar por `create()`.

## 4. Segurança (S-06, S-24, S-26) — onde cada item está provado

- S-06 (1) presença = sessão OPEN: `public-order-mesa.spec` "mesa FECHADA…409" + integração passo 3. (2) fora do automático e do cap: `public-order-mesa.spec` caso 1/2, `public-order-inbox-mesa.spec` casos 1/2, integração passo 4 (autoaceite LIGADO na filial, ticket fica PENDING). (5) 32 bytes base64url + SHA-256 + lookup por `tenantId+branchId`: `table-qr-admin.service.spec` + integração (outro tenant → 404). (6) `tableToken` fora da identidade e nunca em claro: `public-order-mesa.spec` último caso; `JSON.stringify(ticket)` sem o token na integração. (3)/(4) são da loja/`serve.mjs` (onda 2).
- S-24: token só na resposta do POST; `no-store`; audit/insert/lista sem o token (`table-qr-admin.service.spec` + integração).
- S-26: `nota-nao-comanda-a-impressora.spec` (5 casos) + varredura `apps/web/src` sem `dangerouslySetInnerHTML` fora de teste.

## 5. Itens abertos / para as próximas ondas

1. **Onda 2 (loja)**: ler `#mesa=` do fragmento, `replaceState`, `sessionStorage` 4 h; chamar `GET table/:token`; esconder "Quando" em TABLE; relabelar as 3 intenções presenciais; tratar os 5 códigos da §2.3; cotar com `fulfillment: 'TABLE'`. `serve.mjs` hardening de `?mesa=` (S-06 (4)) segue como estava no plano (não é da API).
2. **Onda 4 (admin)**: tela de QR em Mesas/Loja pública usando §2.4/§2.5 (`qrcode-generator`, imprimir, descartar o token); o inbox deveria mostrar "Mesa 12" no ticket DINE_IN — a lista `GET /v1/storefront/orders` traz `channel` mas **não** `tableId`/rótulo (não acrescentei para não mexer no shape da lista sem a tela; é uma linha no `select` + um lookup).
3. **Cobrança online na mesa** (Pix/cartão online com TABLE) fica recusada até alguém desenhar a migração de `PaymentCharge` para a conta da sessão — decisão de produto.
4. **`OrderChannel.DINE_IN` em `channel-order-materializer`/relatórios**: pedidos de mesa do link agora existem com `origin: PUBLIC_LINK`; relatórios por canal já os contam como salão (correto), mas quem filtra "vendas do link" por `channel != DINE_IN` precisa passar a olhar `origin`. Não medi todos os leitores.
5. **Schema**: nada mudou (congelado). Nenhuma coluna faltou.
6. **`apps/menu/payment-rail-freeze.test.mjs`** não rodado (não toquei `apps/**`).

## 6. Gates — comandos e caudas (toolchain `node v22.23.3`)

```
pnpm --filter api typecheck                              # real 0m28.7s — sem saída (OK)
pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze
  Tests: 23 passed, 23 total   (0.794 s)
pnpm check:public-store-isolation
  [public-store] autoteste do gate: 32 casos OK
  [public-store] 73 arquivos, 278 queries analisadas, 0 violacoes, 6 varredura(s) global(is) autorizada(s), 36 leitura(s) de tenant inteiro autorizada(s).
  [public-store] OK — baseline zero mantido.          (real 0m2.5s)
pnpm check:tenant-isolation
  [tenant-isolation] OK: 188 models classified, 86 critical relations composite, 164 constraints validated by migration.
pnpm check:tenant-query-scoping
  [tenant-scoping] 2800 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.
  [tenant-scoping] OK — nenhuma query nova sem tenantId.
pnpm check:integration-registration
  [integration-specs] OK — 854 specs no disco, todos executados por alguma das 7 suites vivas.
pnpm --filter api exec jest ... src/domain-events/http-idempotency-route-inventory src/auth/route-authority-inventory src/auth/route-authentication-contract src/grafo-de-injecao
  Test Suites: 4 passed, 4 total · Tests: 31 passed, 31 total
pnpm --filter api exec jest ... public-order-mesa public-order-inbox-mesa tables/table-qr-admin.service nota-nao-comanda-a-impressora public-store-error-copy payment-rail-freeze
  Test Suites: 6 passed · Tests: 81 passed, 81 total
pnpm --filter api test:db-suite ./test/jest-integration.json src/public-store/tables/table-qr.integration.spec.ts
  All migrations have been successfully applied.
  Test Suites: 1 passed, 1 total · Tests: 1 passed, 1 total · Time: 5.693 s
  [db-test] Dropped disposable database mawall_test_20260930031657589_417d45e7dddb.   (real 0m37.4s)
pnpm --filter api test   (suite unitária COMPLETA — 1ª rodada, log em scratchpad/waves/c1-unit-full.log)
  START Wed Sep 30 00:15:51 2026
  FAIL src/domain-events/http-idempotency-route-inventory.spec.ts   ← sha medido ANTES do repin (a rodada começou às 00:15:51; o repin veio depois). Re-provado sozinho em seguida: 11/11.
  Test Suites: 1 failed, 707 passed, 708 total
  Tests:       1 failed, 9784 passed, 9785 total
  Time:        304.689 s
pnpm --filter api test   (2ª rodada, DEPOIS do repin, log em scratchpad/waves/c1-unit-full-2.log)
  START Wed Sep 30 00:21:28 2026
  Test Suites: 708 passed, 708 total
  Tests:       9785 passed, 9785 total
  Time:        287.043 s, estimated 299 s
  exit=0
  END Wed Sep 30 00:26:18 2026
```

Receita para rodar uma integração só: `pnpm --filter api test:db-suite ./test/jest-integration.json <caminho do spec>` (o runner repassa argumentos extras ao jest; `TEST_DATABASE_URL` obrigatório).

## 7. Correções pós-revisão (30/09/2026) — LEIA ANTES DE CONSUMIR O §2

Os achados M1–M4 da revisão foram aplicados; o contrato mudou em 5 pontos. Detalhe, gates e caudas em `wave1c-verification.md` §6.2:

- `POST /v1/storefront/tables/:tableId/qr` **não tem mais recibo** (`ONE_TIME_SECRET`; + `Pragma: no-cache`): repetir rotaciona de novo; o §2.4 ("mesma `Idempotency-Key` devolve a mesma resposta") deixou de valer. Duplo clique simultâneo deixa 1 QR ativo (trava da mesa).
- `GET /v1/storefront/orders`: cada item ganha `tableId: string | null` e `table: { tableId, label, qrActive } | null` (o §2.6/§5.2 "não acrescentei" deixou de valer).
- Aceite `DINE_IN`: novas recusas 409 `PUBLIC_TABLE_COUPON_REFUSED` e 409 `PUBLIC_TABLE_SESSION_CHANGED` (mesa fechada e reaberta depois do pedido).
- `POST /orders` com `TABLE` + envelope com cupom: 409 `{ code: 'PUBLIC_COUPON_UNAVAILABLE', fulfillment: 'TABLE' }` (a tela esconde o cupom em TABLE).
- `POST /quote` com `TABLE`: nunca aplica cupom (o §2.2 "só o cupom" deixou de valer).
