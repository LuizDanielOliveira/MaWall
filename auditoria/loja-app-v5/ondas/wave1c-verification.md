# Onda 1c — Mesa por QR — VERIFICAÇÃO INDEPENDENTE

Data: 30/09/2026, 00:29 → 03:21 (a sessão do verificador caiu depois da integração das 00:54 e foi retomada às 03:10 — "Tentar novamente"; §1.17 registra a retomada). Branch `feat/loja-app-v5` (working tree, nada no índice — `git diff --cached --stat` vazio antes e depois). Repo `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os`. Toolchain `node v22.23.3` (portátil), `pnpm 11.26.0`; env `DATABASE_URL`/`TEST_DATABASE_URL`/`REDIS_URL` locais; containers `restaurant_os_postgres`, `restaurant_os_redis`, `restaurant-os-kafka-1` UP. Handoff auditado: `scratchpad/waves/wave1c-handoff.md`. Logs de TODOS os comandos em `scratchpad/waves/verify1c/` (`<nome>.log`, com `### CMD / START / END rc dur`; resumo em `summary.txt`).

## 0. Veredito

**GREEN-AFTER-FIXES.** Todos os gates pedidos rodados por mim, no tree final, com a saída real colada abaixo. O trilho de pagamento está intacto (`git diff --stat` VAZIO nos caminhos congelados; freeze 23/23 antes e depois de cada edição). Schema/migrations: `git diff -- services/api/prisma` NÃO está vazio, mas é byte a byte a onda **1a-menores** (4 arquivos, +50/−6 — a mesma medida que a verificação da 1b registrou; ver §2.8); nenhum arquivo da 1c toca `prisma/**`. Não parei por isso: não é mudança desta onda.

Duas correções minhas (§3), ambas pequenas, fora do trilho e fora do schema:

1. **DEFEITO REAL no aceite do pedido de mesa (`orders.service.ts`, `createSentForSession`)**: o pedido interno precificava os complementos com `validateModifierSelections` (a regra do PDV, que SOMA cada opção) enquanto o ticket público foi precificado por `resolveModifiers` (que conhece o `pricingMode` D6 — a pizza meia a meia cobra só o sabor mais caro). Todo pedido de mesa com um grupo `MAX_OF_SELECTED` e dois sabores era **impossível de aceitar**: 409 "O total do pedido interno nao bate com o total que o cliente confirmou", para sempre. **Medido antes e depois** (§3.1): a integração estendida com a pizza REPROVA no código da 1c e PASSA com a correção.
2. **Prova que faltava no grafo de injeção**: o handoff diz "503 sem `OrdersService` nunca acontece no container real; `grafo-de-injecao.spec.ts` verde" — mas o spec não afirmava nada sobre `inbox.orders` (só sobre `inbox.coupons`). Acrescentei a asserção (`toBeInstanceOf(OrdersService)`); passa (3/3), o que agora PROVA a frase do handoff.

## 1. Gates — comando, status, duração, cauda

Prelúdio de cada linha: `export PATH=/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH; export DATABASE_URL=… TEST_DATABASE_URL=… REDIS_URL=…; cd restaurant-os` (wrapper `verify1c/gate.sh`). "1ª" = tree como o agente da 1c entregou; "final" = depois das minhas correções (§3). Tudo que a correção pode ter afetado foi re-rodado no final.

| # | Comando | Status | Duração | Cauda (real) |
|---|---|---|---|---|
| 1.1 | `pnpm --filter api typecheck` (1ª: `01-typecheck`; final: `fix-01-typecheck`) | ✅ / ✅ | 32 s / 30 s | `$ tsc --noEmit -p tsconfig.build.json` — sem saída, rc=0 (as duas vezes) |
| 1.2 | `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze` (1ª `02-freeze`; final `fix-05-freeze`) | ✅ / ✅ | 4 s / 4 s | `Tests: 23 passed, 23 total` (as duas vezes) |
| 1.3 | `pnpm check:public-store-isolation` (`03-isolation`; final `fix-06-isolation`) | ✅ / ✅ | 4 s / 3 s | `[public-store] autoteste do gate: 32 casos OK` · `73 arquivos, 278 queries analisadas, 0 violacoes, 6 varredura(s) global(is) autorizada(s), 36 leitura(s) de tenant inteiro autorizada(s).` · `OK — baseline zero mantido.` |
| 1.4 | `pnpm check:tenant-isolation` (`04-tenant-isolation`; final `fix-09-tenant-isolation`) | ✅ / ✅ | 2 s / 4 s | `[tenant-isolation] OK: 188 models classified, 86 critical relations composite, 164 constraints validated by migration.` |
| 1.5 | `pnpm check:tenant-query-scoping` (`05-tenant-scoping`; final `fix-07-tenant-scoping`) | ✅ / ✅ | 3 s / 4 s | `[tenant-scoping] 2800 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.` · `OK — nenhuma query nova sem tenantId.` (a rodada final acrescenta `1 melhorias — rode check:tenant-query-scoping:update para apertar a catraca` — informativo, não bloqueia) |
| 1.6 | `pnpm check:integration-registration` (`06-…`; final `fix-08-…`) | ✅ / ✅ | 3 s / 3 s | `[integration-specs] OK — 854 specs no disco, todos executados por alguma das 7 suites vivas.` |
| 1.7 | `node ./scripts/check-release-capability-inventory.mjs` (`07-capability-inventory`) | ✅ | <1 s | `[capacidade] OK — 19 capacidades declaradas nos 5 servicos que rodam o pre-deploy (api, kafka-consumer, worker, worker-analytics, worker-outbound).` · `Lembrete honesto: isto prova a DECLARACAO, nao a variavel na Railway.` |
| 1.8 | `pnpm --filter api test` (suite unitária COMPLETA, 1ª rodada `08-unit-full`, iniciada 00:29:59 sobre o tree da 1c) | ✅ | 293 s | `Test Suites: 708 passed, 708 total` · `Tests: 9785 passed, 9785 total` · `Time: 289.715 s` |
| 1.8b | `pnpm --filter api test` (rodada FINAL, depois das correções, `14-unit-full-final`) | ✅ | 396 s | `Test Suites: 708 passed, 708 total` · `Tests: 9785 passed, 9785 total` · `Time: 382.714 s` · `### END: 2026-09-30 03:19:55 rc=0` (iniciada 03:13:19, na retomada, sobre o tree final — nenhum arquivo do working tree mudou depois de `orders.service.ts` às 00:40:57) |
| 1.9 | `pnpm --filter api test:integration` (UMA vez, serializada, banco descartável; ver §1.9 sobre a 1ª tentativa morta pelo teto de 10 min) | ✅ | 678 s (00:43:33 → 00:54:51) | `285 migrations found` · `All migrations have been successfully applied.` · `Test Suites: 143 passed, 143 total` · `Tests: 1092 passed, 1092 total` · `Time: 646.482 s` · `[db-test] Dropped disposable database mawall_test_20260930034343611_b178e395c52e.` · `exit=0` |
| 1.10 | `pnpm --filter @restaurant-os/menu typecheck` (`10-menu-typecheck`) | ✅ | 8 s | `$ tsc --noEmit` — sem saída, rc=0 |
| 1.11 | `pnpm --filter @restaurant-os/menu test` (`11-menu-test`) | ✅ | 32 s | `# tests 1071` · `# pass 1071` · `# fail 0` |
| 1.12 | `pnpm --filter @restaurant-os/web typecheck` (`12-web-typecheck`) | ✅ | 40 s | `$ tsc --noEmit` — sem saída, rc=0 |
| 1.13 | Specs focados da onda + inventários (`fix-02-focused-units`: `orders.service.spec`, `orders-auto-print-candidates`, `modifier-selection`, `public-order-mesa`, `public-order-inbox-mesa`, `tables/table-qr-admin.service`, `nota-nao-comanda-a-impressora`, `public-store-error-copy`, `payment-rail-freeze`, `http-idempotency-route-inventory`, `route-authority-inventory`, `route-authentication-contract`, `grafo-de-injecao`), depois da correção 1 | ✅ | 14 s | `Test Suites: 13 passed, 13 total` · `Tests: 156 passed, 156 total` · `Time: 10.878 s` |
| 1.14 | `pnpm --filter api exec jest … src/grafo-de-injecao` depois da correção 2 (`fix-03-grafo`) | ✅ | 9 s | `Test Suites: 1 passed` · `Tests: 3 passed, 3 total` |
| 1.15 | `pnpm --filter api test:db-suite ./test/jest-integration.json src/public-store/tables/table-qr.integration.spec.ts` — spec ESTENDIDO com a pizza meia a meia, contra o código da 1c (`before-fix-table-qr-integration`) | ❌ (esperado — é a medida do defeito) | 62 s | `● mesa por QR … › emite, le, recusa com a mesa fechada, aceita com a mesa aberta e rotaciona` · `ConflictException: O total do pedido interno nao bate com o total que o cliente confirmou` · `Tests: 1 failed, 1 total` · `[db-test] Dropped disposable database mawall_test_20260930034033728_…` |
| 1.16 | idem, depois da correção 1 (`fix-04-table-qr-integration`) | ✅ | 31 s | `285 migrations found` · `Test Suites: 1 passed, 1 total` · `Tests: 1 passed, 1 total` · `Time: 2.753 s` · `[db-test] Dropped disposable database mawall_test_20260930034135860_…` |

### 1.9 integração — a 1ª tentativa e a rodada que vale
A primeira tentativa (`09-integration.log`) foi encadeada atrás da suíte unitária num só `run_in_background` (teto de 600 s da ferramenta): a unitária consumiu 293 s e a integração foi **morta aos ~4 min 47 s** (última linha do log às 00:39:41), deixando 2 processos `node` órfãos (PIDs 7656 e 23304) e o banco descartável `mawall_test_20260930033503435_142b450491fa`. Limpei os dois antes de relançar: `taskkill //F` nos PIDs (0 `node.exe` restantes), `pg_terminate_backend` + `DROP DATABASE` (contagem de `mawall_test_%` → 0). A rodada que vale foi lançada **destacada** via `cmd //c start //b "" verify1c\run-integration-1c.cmd` (mesma receita da 1b), log `verify1c/13-integration-full.log`:

```
START 30/09/2026  0:43:33,27
v22.23.3
...
285 migrations found in prisma/migrations
...
All migrations have been successfully applied.
...
Test Suites: 143 passed, 143 total
Tests:       1092 passed, 1092 total
Snapshots:   0 total
Time:        646.482 s, estimated 650 s
Ran all test suites.
[db-test] Dropped disposable database mawall_test_20260930034343611_b178e395c52e.
exit=0
END 30/09/2026  0:54:51,88
```

Observação honesta sobre essa rodada: no `cmd` (sem `CI=1`, que o meu wrapper Bash exporta), o `pnpm 11.26.0` fez a verificação automática de dependências antes do script (`Scope: all 11 workspace projects · Lockfile passes supply-chain policies · Lockfile is up to date, resolution step is skipped · Already up to date`) e reescreveu `node_modules/.modules.yaml` (mtime 00:43:37). **Nenhum pacote foi adicionado ou removido** ("Already up to date"); eu não rodei `pnpm install`. Registro para o orquestrador saber por que o log começa assim e por que o mtime mudou.

### 1.17 Retomada (03:10) — re-medição no tree final
A sessão anterior deste verificador parou depois da integração completa (00:54) e antes da unitária final e do fechamento deste arquivo. Na retomada, antes de confiar em qualquer log: `git status --short -uall` + `stat` de todos os 108 arquivos alterados → o mais novo é `services/api/src/orders/orders.service.ts` (00:40:57, a minha correção §3.1); **nada mudou depois**, então a integração §1.9 (iniciada 00:43:33) mediu o tree final. `jest --listTests` com `jest-integration.json` lista `public-store/tables/table-qr.integration.spec.ts` (143 `testMatch` = 143 suites da rodada). Re-rodados agora (logs `verify1c/r2-*.log` e `14-unit-full-final.log`):

| Comando | Status | Duração | Cauda |
|---|---|---|---|
| `pnpm --filter api test` (`14-unit-full-final`) | ✅ | 396 s | `Test Suites: 708 passed, 708 total` · `Tests: 9785 passed, 9785 total` · `Time: 382.714 s` |
| `pnpm --filter api typecheck` (`r2-01`) | ✅ | 45 s | `$ tsc --noEmit -p tsconfig.build.json` — sem saída, rc=0 |
| `… jest … src/public-store/payment-rail-freeze` (`r2-02`) | ✅ | 5 s | `Tests: 23 passed, 23 total` |
| `pnpm check:public-store-isolation` (`r2-03`) | ✅ | 3 s | `73 arquivos, 278 queries analisadas, 0 violacoes …` · `OK — baseline zero mantido.` |
| `pnpm check:tenant-isolation` (`r2-04`) | ✅ | 4 s | `OK: 188 models classified, 86 critical relations composite, 164 constraints validated by migration.` |
| `pnpm check:tenant-query-scoping` (`r2-05`) | ✅ | 4 s | `2800 queries … 345 sem tenantId em 70 arquivos.` · `1 melhorias …` · `OK — nenhuma query nova sem tenantId.` |
| `pnpm check:integration-registration` (`r2-06`) | ✅ | 2 s | `OK — 854 specs no disco, todos executados por alguma das 7 suites vivas.` |
| `node ./scripts/check-release-capability-inventory.mjs` (`r2-07`) | ✅ | <1 s | `OK — 19 capacidades declaradas nos 5 servicos …` |

Higiene na retomada: `git diff --stat` nos caminhos congelados (`payments/**`, `payment-intent.ts`, `online-card-policy.ts`, `online-pix-policy.ts`, `store-account-gate.ts`, `public-order-expiry.service.ts`) = **vazio**; `git status` em `payments/` = vazio; `git diff --stat -- services/api/prisma` = os mesmos 4 arquivos/+50−6 da 1a-menores, com mtime **29/09 20:50** (antes da 1b e da 1c — §2.8); `git diff --cached --stat` = vazio; `mawall_test_%` no Postgres = 0; nenhum `node.exe` órfão. `menu typecheck`/`menu test`/`web typecheck` (§1.10-1.12) não foram re-rodados: nenhum arquivo de `apps/**` mudou desde então (as correções são só de `services/api`).

## 2. Revisão do diff (o que eu conferi, com evidência)

### 2.1 Trilho de pagamento — INTACTO
`git diff --stat -- services/api/src/payments services/api/src/public-store/payment-intent.ts online-card-policy.ts online-pix-policy.ts store-account-gate.ts public-order-expiry.service.ts` = **vazio**; `git status --short services/api/src/payments` = vazio (nenhum arquivo novo). Os blocos `[freeze:…]` de `public-order.service.ts`, `public-store.controller.ts`, `dto/create-public-order.dto.ts` e `public-order-tracking.ts` são byte-idênticos ao pino: freeze **23/23** em 4 rodadas (1ª, depois da correção 1, depois da correção 2 e final). As mudanças da 1c em `public-order.service.ts` ficam fora dos blocos: `canonicalIdempotencyRequest` (`delete stable.tableToken`), o gate `PUBLIC_TABLE`, a recusa online+TABLE (ANTES do bloco congelado), `publicOrderAcceptsTable` no select/`modeEnabled`, `resolveTableAdmission` antes do cardápio, D26, `channel: DINE_IN` + `tableId` + `tableQrTokenHash` no `data`, e `if (!wantsTable) scheduleAfterCommit(autoAccept)` — a linha do sentinela intocada.

### 2.2 Rotas anônimas — nenhuma nova nesta onda
A 1c não abre rota anônima: `GET /public/v1/s/:storeSlug/table/:tableToken` é da B1 e já está nos dois inventários (`route-authentication-contract.spec.ts` linha 135; `route-authority-inventory.spec.ts` `… | PUBLIC | PublicStoreGuard`). `POST /quote` e `POST /orders` só ganharam o valor `TABLE` no DTO (`@IsIn`), sem rota nova. `route-authentication-contract.spec.ts`: sem alteração da 1c (confere com o handoff). Inventários + contrato + grafo: 31/31 na 1ª rodada (dentro de 1.8) e de novo em 1.13.

### 2.3 Rotas admin novas (`tables/table-qr-admin.controller.ts`)
- `@UseGuards(JwtAuthGuard, PermissionGuard)` na classe; `@RequireTransactionalMutations('storefront-tables')` na classe (o decorator só alcança métodos `UNSAFE` — GET fica fora, conferido em `require-transactional-mutations.decorator.ts:35-37`); `@Header('Cache-Control','no-store')` nas DUAS rotas.
- `GET qr` → `@RequirePermissions('branch.manage', 'table.view')`; `POST :tableId/qr` → `@RequirePermissions('branch.manage', 'table.manage')` + `@Throttle 30/600 s` + `ParseUUIDPipe`. O plano (§614) dizia `branch.manage` "+ `table.manage` se a casa exigir para recurso de mesa — B1 checa `rbac-catalog.ts`"; a 1c checou e exigiu. Coerente com `tables.controller.ts`.
- Inventário: `'GET /v1/storefront/tables/qr | branch.manage+table.view'` e `'POST /v1/storefront/tables/:tableId/qr | branch.manage+table.manage'` presentes (o spec passa, logo o formato `permissions.join('+')` é o que o inventário produz).
- **Sem `@Throttle` no GET**: vale o `ThrottlerGuard` global (`app.module.ts:159`) — o mesmo padrão dos outros GETs admin do storefront (`storefront-admin.controller.ts` só põe throttle próprio no `PUT slug`). Não é desvio da casa; registro porque a tarefa pede "throttle em toda rota nova".
- Auditoria: `storefront.table_qr_issued` no POST, dentro da MESMA transação (`audit.createWithin(tx, …)`), metadata `{ tableId, tokenHash, rotated, rotatedCount }` — **sem o token** (provado por `table-qr-admin.service.spec` e pela integração, `JSON.stringify(auditoria)` sem o token). O GET (lista de hashes) não audita — leitura sem dado pessoal; o plano só pede auditoria na emissão.
- Idempotência: `http-idempotency-route-inventory.spec.ts` repinado pela 1c (342/289) e verde na suíte.

### 2.4 Escopo literal `tenantId` + `branchId` (regra 2)
`check:public-store-isolation` = 0 violações em 278 queries (73 arquivos), duas vezes. Li cada chamada Prisma nova da 1c em `public-store/**`: `table-qr-admin.service.ts` (`restaurantTable.findFirst/findMany`, `tableQrToken.updateMany/create/findMany` — todas com `tenantId: user.tenantId, branchId` literais; cruzamento em memória, **sem `include`**), `public-order.service.ts` `resolveTableAdmission` (`tableQrToken.findFirst`, `restaurantTable.findFirst`, `tableSession.count`), `public-order-inbox.service.ts` (`publicOrderTicket.findFirst` do canal, `publicOrderTicket.count` do cap com `channel: { not: DINE_IN }`, `tableSession.findFirst`, o CAS `publicOrderTicket.updateMany` dentro do `extend`). `TENANT_WIDE_ALLOWLIST`: sem entrada da 1c (nenhuma leitura de tenant inteiro nova) — o `git diff` de `scripts/check-public-store-isolation.mjs` no tree é da 1b.

### 2.5 Aceite `DINE_IN` (`public-order-inbox.service.ts` + `orders.service.ts`)
- `@Optional() orders?: OrdersService` é o ÚLTIMO parâmetro (regra 3). `OrdersModule` exporta `OrdersService` e `PublicStoreModule` o importa → o container injeta de verdade; agora **provado** por `grafo-de-injecao.spec.ts` (§3.2).
- `aceitarTicket`: fork `if (channel === DINE_IN) return this.aceitarNaMesa(...)` logo depois de `assertPricesUnchanged` — status, retenção, turno, prazo e preço do cardápio valem igual para a mesa. `aceitarNaMesa`: 503 sem `OrdersService`; 409 com trilho online (dado antigo); 409 `PUBLIC_TABLE_CLOSED` sem sessão OPEN (procurada NA HORA do aceite, `orderBy openedAt desc`); `createSentForSession(user, input, extend)` com o CAS do ticket (`status PENDING_REVIEW`, `releasedToStoreAt not null`, `expiresAt > now`) dentro do `extend`, conferência `order.totalCents === ticket.totalCents`, `debitarCupom`, audit + evento `public_order.accepted` na MESMA tx, realtime via `deferAfterCommitIfActive`.
- `aceitarAutomaticamente`: recusa `DINE_IN` por conta própria (log `public_order_auto_accept_table_skipped`) e o cap exclui `DINE_IN`. Integração prova: autoaceite LIGADO na filial, ticket fica `PENDING_REVIEW`.
- `OrdersService.createSentForSession`: transação única com `posCoreGate`, locks (`lockBillForUpdate`, `lockRestaurantTableForUpdate`), re-leitura da sessão sob trava, `Order` ENVIADO (`channel DINE_IN`, `origin PUBLIC_LINK`, `#M-XXXXXX`), `OrderItem` + `OrderItemModifier`, `BillItem` na conta da MESA (`createBillItemFromOrderItem`), comandas por praça, `Bill.discountCents` incrementado, estoque, `recalculateBill`, mesa `ORDER_IN_PROGRESS`, `TableSessionEvent`, eventos `order.created`/`order.sent`, `extend(tx, created)` por último; audit + realtime depois do commit. Escopo literal em todas as escritas (`updateMany` em vez de `update`). **O único defeito: a precificação dos complementos (§3.1).**

### 2.6 DTOs, cotação, error-copy, S-26
- `create-public-order.dto.ts`: `@IsIn(['PICKUP','DELIVERY','TABLE'])`, `tableToken? @IsOptional @IsString @MaxLength(128)`; blocos de cartão byte-idênticos (freeze).
- `public-quote.dto.ts`: `cotaEndereco()` — CEP/número só em DELIVERY; `public-store.controller.ts` `quote()`: `TABLE` cota como `PICKUP` (uma linha fora dos blocos). Observação (não bloqueia): `quote()` com `TABLE` não consulta `PUBLIC_TABLE` — a cotação de cupom funciona mesmo com a capability desligada. Não vaza nada sobre mesa (é o mesmo envelope de retirada); o 404 uniforme vale onde protege algo (GET/POST de mesa).
- `public-store-error-copy.ts`: `PUBLIC_TABLE_CLOSED` (409) e `PUBLIC_TABLE_NOT_FOUND` (404) + mensagens com `NADA_COBRADO`; spec +3 casos.
- S-26: `printing/escpos-documents.ts` — `printableText` exportado (C0 menos `\n`, DEL, C1 → espaço) e aplicado em `renderTicket` (nome, complemento, nota) e `renderTicketChannel` (nome, endereço ×4, observações ×2); `reportText` reusa. Spec `nota-nao-comanda-a-impressora` (5) verde; `apps/web/src` sem `dangerouslySetInnerHTML` fora de `mfa-panel-contract.test.mjs` (grep meu).

### 2.7 Registro de integração e higiene
- `test/jest-integration.json` inclui `<rootDir>/public-store/tables/table-qr.integration.spec.ts`; `check:integration-registration` OK (854 specs).
- Fim de linha: `awk '/\r$/'` = **0** linhas CRLF em todos os 17 arquivos da 1c (e nos 3 que eu editei).
- `git diff --cached --stat` = vazio. Nenhum banco `mawall_test_*` ficou para trás (§1.9).

### 2.8 Schema/migrations (regra: congelados após 1a)
`git diff --stat -- services/api/prisma` = `20260929120000_conta_do_cliente/migration.sql` (+13/−1), `20260929160000_indice_telefone_do_ticket/migration.sql` (+6), `schema.prisma` (+14/−5), `tenant-isolation.contract.json` (+15) = **4 arquivos, +50/−6** — a MESMA medida da verificação da 1b (§2.4 dela) e o conteúdo EXATO do `wave1a-minors-handoff.md` §1 (FK composta `StoreCustomerAccount_preferred_branch_fkey`, índice `PublicOrderTicket_tenantId_account_createdAt_idx`, `RESET statement_timeout/lock_timeout`, +1 relação no contrato). Nenhum arquivo da 1c em `prisma/**`; nenhuma coluna nova além dessa lista; o handoff da 1c diz "nada mudou (congelado). Nenhuma coluna faltou" — confere. **Para o orquestrador: as 4 mudanças + `docs/releases/full-capability-sandbox.json`, `scripts/lib/release-candidate.mjs`, `scripts/lib/migration-rollback.mjs`, `tenants/tenant-lifecycle.service(.spec).ts` são da 1a-menores e continuam no working tree — commitar junto ou antes.** A suíte de integração (§1.9) re-aplica as 285 pastas num banco limpo.

## 3. Correções aplicadas pelo verificador

### 3.1 `createSentForSession` precificava os complementos com a regra errada (DEFEITO, medido)
**Sintoma.** `PublicOrderService.create` precifica cada linha com `resolveModifiers` (`orders/modifier-selection.ts`), que aplica `pricingMode` (D6: em `MAX_OF_SELECTED` só o sabor mais caro cobra; os outros vão a zero no retrato). O aceite de mesa recalcula o pedido interno em `OrdersService.createSentForSession`, que usava `validateModifierSelections` (a regra do PDV, `orders.service.ts:3451+`, que **não lê `pricingMode`** e soma todas as opções) e conferia `order.totalCents !== ticket.totalCents` → `ConflictException`. `assertPricesUnchanged` passa (compara o preço BASE via `basePriceOf`), então o erro só aparece dentro da transação, depois de tudo montado — e aparece SEMPRE para o mesmo ticket. O `DirectOrderService` (retirada/entrega) usa `resolveModifiers` e não tem o problema.

**Medida ANTES** (`before-fix-table-qr-integration.log`, spec estendido com a pizza meia a meia contra o `orders.service.ts` da 1c, restaurado temporariamente de uma cópia e devolvido — `cmp` confirmou a restauração): `ConflictException: O total do pedido interno nao bate com o total que o cliente confirmou` · `Tests: 1 failed, 1 total`.

**Correção** (`services/api/src/orders/orders.service.ts`): `import { resolveModifiers } from './modifier-selection'`; na resolução por linha, `resolveModifiers({ productName, groups: modifierGroups.map(({modifierGroup}) => modifierGroup), options: …modifiers.map(…), selections })` (o `modifierGroup` do `include` traz `pricingMode`), `unitPriceCents = product.priceCents + resolution.extraCents`, e as escritas de `OrderItemModifier` (`modifierId/groupNameSnapshot/nameSnapshot/priceCents/quantity`) e dos `BillItem` passam a usar `resolution.modifiers` (com o sabor mais barato a zero — o mesmo retrato do ticket e da comanda). Cabeçalho do método explica o porquê (uma regra só nos três caminhos). Comportamento para grupos `ADDITIVE` inalterado (`resolveModifiers` soma igual); diferença colateral: `maxSelected: 0` passa a significar "sem teto" e id repetido soma em vez de recusar — exatamente o que o ticket público já aceitou, então o aceite deixa de recusar o que a loja admitiu.

**Prova DEPOIS**: `services/api/src/public-store/tables/table-qr.integration.spec.ts` estendido — o seed ganha `Pizza Meia a Meia` (4 990) com grupo `Sabores` (`minSelected 1, maxSelected 2, isRequired, pricingMode: 'MAX_OF_SELECTED'`) e sabores `Calabresa` (1 000) / `Portuguesa` (1 500); o pedido leva 2 burgers + 1 pizza com os dois sabores; asserções: `recibo.totalCents = 2×2 290 + (4 990 + 1 500) = 11 070`, `Order.subtotal/total = 11 070`, 2 `OrderItem` (pizza `unitPriceCents 6 490`), `OrderItemModifier` da pizza = `[['Calabresa', 0, 1], ['Portuguesa', 1500, 1]]`, 1 comanda (uma praça), 2 `BillItem` na conta da mesa com os totais por item, `Bill` 11 070, 0 contas novas. `fix-04-table-qr-integration`: **1/1 PASS**. Typecheck, freeze, 13 suites focadas (156), gates estáticos: verdes depois da edição (§1).

### 3.2 `grafo-de-injecao.spec.ts` não provava o `OrdersService` do inbox
Acrescentei `import { OrdersService }` e, logo após a asserção do `coupons`, `expect(inbox.orders).toBeInstanceOf(OrdersService)` com comentário explicando o porquê (sem ele, todo aceite `DINE_IN` responderia 503 em produção sem nenhum spec unitário vermelho). `fix-03-grafo`: 3/3 PASS — o container injeta de verdade.

Arquivos que eu editei (3): `services/api/src/orders/orders.service.ts`, `services/api/src/public-store/tables/table-qr.integration.spec.ts`, `services/api/src/grafo-de-injecao.spec.ts`. Trilho, schema, `apps/**`, inventários e allowlists: não tocados por mim.

## 4. Observações (não bloqueiam; para o orquestrador/próximas ondas)

1. `GET /v1/storefront/tables/qr` sem `@Throttle` próprio (só o global) — padrão da casa para GET admin; decidir se a tarefa "throttle em toda rota nova" quer um valor explícito.
2. `POST /quote` com `fulfillment: 'TABLE'` não consulta `PUBLIC_TABLE` (cota como retirada mesmo com a capability off). Inofensivo; registro.
3. `PublicOrderInboxService.aceitarNaMesa` recusa ticket de mesa com trilho online (409) — decisão de produto do handoff §3.2; a tela da onda 2 precisa impedir a combinação (o serviço já recusa no `POST`).
4. `check:tenant-query-scoping` reporta `1 melhorias` disponível (uma query antes sem `tenantId` agora escopada em algum arquivo do tree) — quem rodar `check:tenant-query-scoping:update` aperta a catraca; não é da 1c necessariamente.
5. Os itens abertos do handoff §5 seguem válidos (onda 2/4, cobrança online na mesa, leitores de `channel != DINE_IN`, `apps/menu/payment-rail-freeze.test.mjs` não rodado pela 1c — mas `pnpm --filter @restaurant-os/menu test` rodou aqui: 1071/1071, e ele faz parte do glob `./*.test.mjs`).
6. `PUBLIC_TABLE` precisa existir nos 5 serviços da Railway (1a) — o inventário prova só a declaração.

## 5. Vermelhos restantes

**Nenhum.** Todos os gates pedidos estão verdes no tree final (ver §1 e §1.17). Os pontos da §4 são observações, não vermelhos.

## 6. Fixes after review (30/09/2026, 03:35 → 04:08, fixer da onda 1c)

Entrada: `wave1c-review.md` (0 BLOCKER, 4 MAJOR). Os quatro MAJOR foram **aplicados** (nenhum estava errado), mais o m1 (trava da mesa), que o M1 exige como substituto do recibo. Trilho congelado e schema/migrations **não tocados** (freeze 23/23; `git status` em `payments/` vazio; `git diff -- services/api/prisma` = os mesmos 4 arquivos da 1a-menores, §2.8). Nada no índice (`git diff --cached --stat` vazio). Logs em `verify1c/fixr-*.log`.

### 6.1 O que mudou, por achado

| Achado | Correção | Arquivos |
|---|---|---|
| **M1** token do QR no recibo idempotente | `issue()` ganhou `@SkipHttpIdempotency({ reason: 'ONE_TIME_SECRET', justification: '… (S-24).' })` + `@Header('Pragma','no-cache')`, igual às 9 rotas irmãs; o decorator de classe já pula métodos com skip. **Medido ANTES** (`fixr-01-before-integration.log`): a linha de `IdempotencyKey` de `storefront-tables.issue` guardava `response.result.token` e `fragment: '#mesa=<token>'`, com `expiresAt: 9999-12-31T23:59:59.999Z` — o recibo NUNCA expirava, pior do que a revisão supunha (7 dias + retenção). Inventário repinado: `total 342`, `required 289→288`, `explicitSkip 53→54`, `legacy 0`, sha `753681a1fc61aa5690a469093bdac5ea366638edebbfd91878bd2fd19e5a0c75` (medido pelo próprio spec), + `'POST /v1/storefront/tables/:tableId/qr': 'ONE_TIME_SECRET'` em `APPROVED_EXPLICIT_SKIPS` | `tables/table-qr-admin.controller.ts`, `domain-events/http-idempotency-route-inventory.spec.ts` |
| **m1** (a proteção do duplo clique que o recibo dava) | Primeira instrução da transação de `issue`: `lockRestaurantTableForUpdate(tx, tenantId, branchId, table.id)`; linha sumida → 404 sem escrita. Duas emissões simultâneas se serializam e sobra 1 QR ativo | `tables/table-qr-admin.service.ts` |
| **M2** aceite na sessão reaberta | `createdAt` no `select` do aceite; `openedAt` no `select` da sessão; `sessao.openedAt > ticket.createdAt` → **409 `{ code: 'PUBLIC_TABLE_SESSION_CHANGED' }`** antes de `createSentForSession`. Os dois instantes são `DEFAULT now()` do mesmo Postgres e a ordem é estrita por construção (a admissão lê a sessão aberta antes de gravar o ticket; a sessão seguinte só nasce depois de a anterior fechar). **Medido sem a guarda** (`fixr-06-m2-without-guard-integration.log`; guarda desligada temporariamente com `if (false && …)`, arquivo restaurado por cópia e conferido com `cmp`): `Received promise resolved instead of rejected` — o pedido do casal entrava na conta da família | `public-order-inbox.service.ts`, `public-store-error-copy.ts` |
| **M3** fila sem a mesa | `list()` seleciona `tableId` + `tableQrTokenHash`; novo `comMesa()` faz UMA `restaurantTable.findMany({ tenantId, branchId, id: { in } })` e UMA `tableQrToken.findMany({ tenantId, branchId, tokenHash: { in }, active: true })` por página (só quando a página tem pedido de mesa), expõe `table: { tableId, label, qrActive } ou null` e REMOVE o hash do objeto. `check:public-store-isolation`: 278 → 280 queries, 0 violações | `public-order-inbox.service.ts` |
| **M4** cupom na conta compartilhada | `PublicOrderService.create`: `if (wantsTable && pickupQuote?.couponId) throw couponNotForTable()` logo depois de ler o envelope — antes da parede `PUBLIC_COUPON`, do cardápio e de qualquer escrita — com **409 `{ code: 'PUBLIC_COUPON_UNAVAILABLE', fulfillment: 'TABLE', message }`** (o código que a tela já trata). `quote()` com `TABLE`: `subtotalCents: undefined` ⇒ `quotePickup` não consulta cupom nem promoção automática (código digitado volta `applied: false`, envelope sem `couponId`). `aceitarNaMesa`: ticket com `couponId` ou `discountCents > 0` → **409 `{ code: 'PUBLIC_TABLE_COUPON_REFUSED' }`** antes de ler a sessão. `BillsService` e `orders.service.ts` não foram tocados | `public-order.service.ts` (fora dos blocos `[freeze:*]`), `public-store.controller.ts` (`quote()`, fora dos blocos congelados de `store()`), `public-order-inbox.service.ts`, `public-store-error-copy.ts` |

Specs acrescentados/alterados: `tables/table-qr-admin.service.spec.ts` (+2: trava primeiro, com binds `[tableId, tenantId, branchId]`; 404 quando a trava não acha a mesa; metadados `ONE_TIME_SECRET` e ausência de `REQUIRE_IDEMPOTENCY`); `public-order-inbox-mesa.spec.ts` (+6: M2 recusa + controle, M4 ×2, M3 shape/escopo/sem hash, M3 página sem mesa sem leitura extra); `public-order-mesa.spec.ts` (+2: M4 recusa antes de `resolveForOrder` + controle sem cupom); `delivery-quote.spec.ts` (+2: cotação `TABLE` sem subtotal + controle `PICKUP`); `tables/table-qr.integration.spec.ts` (+2 casos: **interceptor HTTP real** com `Reflector` real e handler/classe reais → nenhuma linha de `IdempotencyKey` contém o token e nenhuma tem escopo `storefront-tables`; duas emissões em `Promise.all` → 1 ativo; cupom na mesa 409 sem ticket; fila com `table` e sem hash; fecha S1/abre S2 → 409 `PUBLIC_TABLE_SESSION_CHANGED`, 0 `BillItem` na conta de S2, 0 `Order` em S2, ticket segue `PENDING_REVIEW`/`orderId null`; rotação → `qrActive: false`).

### 6.2 Contrato alterado (onda 2 e onda 4 consomem)

- `POST /v1/storefront/tables/:tableId/qr`: **sem recibo idempotente** (`Idempotency-Key` ignorada; repetir ROTACIONA de novo). Headers `Cache-Control: no-store` + `Pragma: no-cache`. Corpo e códigos de resposta inalterados. A onda 4 deve desabilitar o botão durante a chamada (a trava garante 1 QR ativo, mas a primeira folha de um duplo clique morre). O §2.4 do handoff ("mesma `Idempotency-Key` devolve a mesma resposta") **deixou de valer**.
- `GET /v1/storefront/orders` (fila): cada item ganha `tableId: string | null` e `table: { tableId: string; label: string; qrActive: boolean } | null` (`null` em retirada/entrega, ou mesa apagada). `qrActive: false` = pedido feito com um QR já rotacionado (sinal de "confirme com a mesa"). O hash do QR nunca sai.
- `POST /v1/storefront/orders/:id/accept` (ticket `DINE_IN`), recusas nesta ordem: 503 (sem `OrdersService`) → 409 trilho online → **409 `PUBLIC_TABLE_COUPON_REFUSED`** → 409 sem mesa → 409 `PUBLIC_TABLE_CLOSED` → **409 `PUBLIC_TABLE_SESSION_CHANGED`** (`message`: "A mesa foi fechada e reaberta depois deste pedido: quem esta sentado agora nao e quem pediu. Recuse o pedido.").
- `POST /public/v1/s/:slug/orders` com `TABLE`: recusa nova **409 `{ code: 'PUBLIC_COUPON_UNAVAILABLE', fulfillment: 'TABLE', message: 'Cupom não vale para pedido na mesa. Remova o cupom e envie de novo, ou fale com o garçom — nada foi cobrado e sua sacola continua igual.' }`**, depois dos 404/409 da mesa e antes de horário/cardápio. A onda 2 deve esconder o campo de cupom em `TABLE`.
- `POST /public/v1/s/:slug/quote` com `TABLE`: nunca aplica cupom (`coupon: null`, ou `{ applied: false, … }` se veio `couponCode`); `totals.discountCents = 0`.

### 6.3 Gates depois das correções (toolchain `node v22.23.3`, `CI=1`)

| # | Comando | Status | Duração | Cauda (real) |
|---|---|---|---|---|
| F.1 | `pnpm --filter api test:db-suite ./test/jest-integration.json src/public-store/tables/table-qr.integration.spec.ts` ANTES das correções (`fixr-01-before-integration`) | ❌ esperado | 44 s | `● … emitir pelo kernel HTTP real nao grava o token em recibo nenhum…` · `Expected substring: not "fRiV79Ic…"` · `Received string: "[{… \"scope\":\"branch:…:storefront-tables.issue\" … \"response\":{…\"result\":{\"token\":\"fRiV79Ic…\" … \"fragment\":\"#mesa=fRiV79Ic…\" … \"expiresAt\":\"9999-12-31T23:59:59.999Z\"…` · `Tests: 2 failed, 1 passed, 3 total` |
| F.2 | `pnpm --filter api typecheck` (`fixr-02-typecheck`) | ✅ | 38 s | `$ tsc --noEmit -p tsconfig.build.json` — sem saída, rc=0 |
| F.3 | `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand` payment-rail-freeze, public-order-mesa, public-order-inbox-mesa, tables/table-qr-admin.service, public-store-error-copy, delivery-quote, http-idempotency-route-inventory, route-authority-inventory, route-authentication-contract, grafo-de-injecao, nota-nao-comanda-a-impressora (`fixr-03-focused`) | ✅ | 20 s | `Test Suites: 11 passed, 11 total` · `Tests: 149 passed, 149 total` |
| F.4 | `… jest … src/public-store/payment-rail-freeze` (depois de todas as edições em `public-order.service.ts`/`public-store.controller.ts`) | ✅ | ~7 s | `Tests: 23 passed, 23 total` |
| F.5 | `pnpm check:public-store-isolation` | ✅ | 4 s | `autoteste do gate: 32 casos OK` · `73 arquivos, 280 queries analisadas, 0 violacoes, 6 varredura(s) global(is) autorizada(s), 36 leitura(s) de tenant inteiro autorizada(s).` · `OK — baseline zero mantido.` |
| F.6 | `pnpm check:tenant-query-scoping` | ✅ | 5 s | `2802 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.` · `1 melhorias …` · `OK — nenhuma query nova sem tenantId.` |
| F.7 | `pnpm check:tenant-isolation` | ✅ | 4 s | `OK: 188 models classified, 86 critical relations composite, 164 constraints validated by migration.` |
| F.8 | `pnpm check:integration-registration` | ✅ | 3 s | `OK — 854 specs no disco, todos executados por alguma das 7 suites vivas.` (os 2 casos novos estão no arquivo já registrado) |
| F.9 | integração do QR DEPOIS (`fixr-05-after-integration`) | ✅ | 38 s | `285 migrations found` · `Test Suites: 1 passed, 1 total` · `Tests: 3 passed, 3 total` · `Time: 4.437 s` · `[db-test] Dropped disposable database mawall_test_20260930064455274_…` |
| F.10 | idem com a guarda M2 desligada temporariamente (`fixr-06-m2-without-guard-integration`) | ❌ esperado | 36 s | `● … mesa reaberta depois do pedido recusa o aceite…` · `Received promise resolved instead of rejected` · `Tests: 1 failed, 2 passed, 3 total` (arquivo restaurado, `cmp` OK, 0 ocorrências de `if (false`) |
| F.11 | `pnpm --filter api test` (suite unitária completa, `fixr-07-unit-full`) | ✅ | 329 s | `Test Suites: 708 passed, 708 total` · `Tests: 9797 passed, 9797 total` (9785 + 12 novos) · `Time: 325.345 s` · `### END: 2026-09-30 03:52:27 rc=0` |
| F.12 | `pnpm --filter api test:integration` (suite COMPLETA, destacada via `cmd //c start //b` + `verify1c/run-integration-fixr.cmd`, com `CI=1`; `fixr-08-integration-full`) | ✅ | 940 s (03:52:37 → 04:08:17) | `285 migrations found` · `All migrations have been successfully applied.` · `Test Suites: 143 passed, 143 total` · `Tests: 1094 passed, 1094 total` (1092 + 2) · `Time: 905.605 s` · `[db-test] Dropped disposable database mawall_test_20260930065245963_…` · `exit=0` |

Higiene: `awk '/\r$/'` = 0 linhas CRLF nos 12 arquivos tocados; `mawall_test_%` no Postgres = 0; `git diff --cached --stat` vazio; `apps/**` não tocado (menu/web typecheck e menu test não re-rodados — nenhum arquivo deles mudou).

### 6.4 Não aplicado nesta passada (MINOR/nit, ficam abertos)

- **m2** (aceite não recusa ticket de QR já rotacionado): não virou recusa; o operador agora VÊ `qrActive: false` na fila (M3) e decide. Trava dura, se quiserem: `tableQrToken.findFirst({ tenantId, branchId, tokenHash, active: true })` em `aceitarNaMesa` → 409 `PUBLIC_TABLE_QR_ROTATED`.
- **m3** (D30 × `PUBLIC_TABLE`), **m4** (teto 30/600 s × "imprimir todas" — mais relevante agora, porque sem recibo cada clique rotaciona; a onda 4 precisa de rota em lote ou teto maior), **m5** (realtime de `createSentForSession` antes do commit), **m6** (`list()` do QR lê o histórico inteiro), **n1**, **n2** (handoff §2.3: com `acceptsTable=false` e `PIX_ONLINE`, a resposta é o 400 de pagamento online, não o 409).
- **Item de produto aberto (M4):** "desconto por pedido na conta da mesa". Até lá, cupom não vale em `TABLE`. A alternativa (somar/reproporcionar em `BillsService.applyDiscount`) é dinheiro fora do escopo desta onda.
