# Wave 1b — verificação independente (B1 + B2 + B3)

Escrito em 29/09/2026 pelo verificador da onda 1b. Raiz do monorepo: `C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os` (caminhos relativos a ela); repo git um nível acima. Branch `feat/loja-app-v5`, HEAD `350cb905` (wave 0+1a). Working tree compartilhado pelos três agentes; NADA foi adicionado ao índice nem commitado (regra 7 — o orquestrador commita).

Prelúdio de TODO comando: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"` (`node -v` → `v22.23.3` em cada rodada, impresso pelo wrapper), `DATABASE_URL=TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`, `REDIS_URL=redis://127.0.0.1:6379`. Wrapper: `scratchpad/waves/verify1b/gate.sh <nome> <cwd> <cmd…>` (mede, grava `verify1b/<nome>.log`, imprime exit/duração/tail). Logs completos em `scratchpad/waves/verify1b/`.

## 0. Veredito

**GREEN-AFTER-FIXES.** Todos os gates pedidos verdes DEPOIS de 4 correções pequenas e inequívocas (§3): as três costuras entre agentes que cada handoff deixou "para o outro" (enriquecimento v5 do `track()`, `accountId` da conta no cupom do pedido e da cotação) e um `it.todo` obsoleto que a B2 autorizou remover. O trilho de pagamento está intacto (freeze 23/23 antes e depois de cada edição; `git diff` vazio nos arquivos do §4.1). Schema/migrations: o `git diff` em `services/api/prisma` NÃO está vazio, mas o conteúdo é byte a byte o da **onda 1a-menores** (handoff `wave1a-minors-handoff.md`, escrito 21:00, depois do commit `350cb905` das 20:45) — FK composta `StoreCustomerAccount_preferred_branch_fkey`, índice renomeado, `RESET` na pasta do `CONCURRENTLY`, +1 relação no contrato; nenhum agente da 1b tocou o schema (§2.4). Não parei por isso: não é mudança desta onda, e o orquestrador precisa saber que ela está no working tree para commitar junto.

## 1. Gates — comando, status, duração, tail REAL

Ordem cronológica. "após fix" = depois das edições da §3.

| # | Comando (cwd `restaurant-os/`) | Status | Duração |
|---|---|---|---|
| 01 | `pnpm --filter api typecheck` | ✅ exit 0 | 30 s |
| 02 | `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze` | ✅ 23/23 | 4 s |
| 03 | `pnpm check:public-store-isolation` | ✅ 0 violações | 4 s |
| 04 | `pnpm check:tenant-isolation` | ✅ | 3 s |
| 05 | `pnpm check:tenant-query-scoping` | ✅ | 4 s |
| 06 | `pnpm check:integration-registration` | ✅ 849 specs | 2 s |
| 07 | `node ./scripts/check-release-capability-inventory.mjs` | ✅ 19 capacidades | 0 s |
| 08 | jest `src/auth/route-authentication-contract src/auth/route-authority-inventory src/domain-events/http-idempotency-route-inventory src/database/grafo-de-injecao` | ✅ 28/28 | 10 s |
| 09 | `pnpm --filter api typecheck` (após fix) | ✅ exit 0 | 34 s |
| 10 | freeze spec (após fix) | ✅ 23/23 | 4 s |
| 11 | `pnpm check:public-store-isolation` (após fix) | ✅ 0 violações | 3 s |
| 12 | `pnpm check:tenant-query-scoping` (após fix) | ✅ | 4 s |
| 13 | jest `src/public-store src/coupons src/couriers/courier-share-consent src/messaging src/rate-limit/account-rate-limit src/customers src/data-retention` (após fix) | ✅ 72 suites / 968 testes | 26 s |
| 14 | `pnpm --filter api test` (suite unitária COMPLETA, após fix) | ✅ 704/704 suites, 9743/9743 testes | 287 s |
| 15 | `pnpm --filter api test:integration` (UMA vez, serializada, banco descartável, destacada via `cmd start /b`) | ver §1.15 | ver §1.15 |
| 16 | `pnpm --filter @restaurant-os/menu typecheck` | ✅ exit 0 | 6 s |
| 17 | `pnpm --filter @restaurant-os/menu test` | ✅ 1071/1071 | 36 s |
| 18 | `pnpm --filter @restaurant-os/web typecheck` | ✅ exit 0 | 41 s |

### 1.1 typecheck (antes e após fix)
```
$ tsc --noEmit -p tsconfig.build.json
[01-api-typecheck] exit=0 duration=30s node=v22.23.3
[09-typecheck-after-fix] exit=0 duration=34s node=v22.23.3
```
(Os 3 erros que o handoff da B1 registrou em `background-job.processor.ts`/`dead-letter-disposition.ts`/`tracking-map.ts` já não existem — B3 os fechou antes do handoff dela.)

### 1.2 / 1.10 freeze do trilho — 23/23 nas duas rodadas
```
Test Suites: 1 passed, 1 total
Tests:       23 passed, 23 total
Time:        0.767 s, estimated 1 s
Ran all test suites matching src/public-store/payment-rail-freeze.
```

### 1.3 / 1.11 isolamento do módulo público (idêntico antes e depois)
```
[public-store] autoteste do gate: 32 casos OK (inclui a leitura cross-tenant que a versao anterior aprovava).
[public-store] 71 arquivos, 265 queries analisadas, 0 violacoes, 6 varredura(s) global(is) autorizada(s), 35 leitura(s) de tenant inteiro autorizada(s).
[public-store] OK — baseline zero mantido.
```
35 leituras tenant-wide = 3 (B1) + 16 (B2) + 16 (B3); 6 varreduras globais = 2 pré-existentes + 4 (B3). Nenhuma entrada morta (o gate reprovaria).

### 1.4 / 1.5 / 1.12
```
[tenant-isolation] OK: 188 models classified, 86 critical relations composite, 164 constraints validated by migration.
[tenant-scoping] 2776 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.
[tenant-scoping] 1 melhorias — rode check:tenant-query-scoping:update para apertar a catraca.
[tenant-scoping] OK — nenhuma query nova sem tenantId.
```

### 1.6 / 1.7
```
[integration-specs] OK — 849 specs no disco, todos executados por alguma das 7 suites vivas.
[capacidade] OK — 19 capacidades declaradas nos 5 servicos que rodam o pre-deploy (api, kafka-consumer, worker, worker-analytics, worker-outbound).
```
(As entradas dos três `*.integration.spec.ts` novos — `public-catalog`, `customer/store-customer`, `loyalty/loyalty` — estão em `test/jest-integration.json` e os arquivos existem; o vermelho que a B3 viu era a entrada da B2 antes do arquivo dela existir.)

### 1.8 inventários de rota + idempotência + grafo de injeção
```
Test Suites: 3 passed, 3 total   (+ grafo-de-injecao)
Tests:       28 passed, 28 total
Time:        6.571 s
```
O hot spot `http-idempotency-route-inventory.spec.ts` está repinado pela B2 com as rotas dos TRÊS agentes na árvore (`total 341, required 288, explicitSkip 53, sha256 3dc3a81c…`) — verde sem nenhuma intervenção minha.

### 1.13 unit dos módulos tocados (após fix)
```
Test Suites: 72 passed, 72 total
Tests:       1 todo, 968 passed, 969 total
Time:        23.317 s
```
(o `1 todo` é o `it.todo` da B2 em `retention-policy.spec.ts`, removido em seguida — §3.4)

### 1.14 suite unitária COMPLETA (após TODAS as edições, inclusive §3.4)
```
Test Suites: 704 passed, 704 total
Tests:       9743 passed, 9743 total
Snapshots:   0 total
Time:        287.397 s
FAIL lines: 0
```
Log: `verify1b/14-unit-full.log`.

### 1.15 integração — `pnpm --filter api test:integration` — ✅ PASS, 11 min 16 s (22:41:11 → 22:52:27), UMA rodada, sozinha, DEPOIS de todas as edições
Lançada destacada via `cmd //c start //b "" scratchpad/waves/verify1b/run-integration-1b.cmd` porque o `run_in_background` do Bash tem teto de 10 min (uma primeira tentativa por ele foi interrompida por mim aos ~60 s, os 2 processos `node` filhos mortos e o banco descartável órfão `mawall_test_20260930013959144_…` derrubado ANTES de relançar; `select count(*) … like 'mawall_test_%'` → 0). `pretest:db-suite` (registro dos specs) passou dentro da rodada; `money-core` e `offline-sync` recompilados pelo próprio script.
```
START 29/09/2026 22:41:11,01
[integration-specs] OK — 849 specs no disco, todos executados por alguma das 7 suites vivas.
[db-test] Created disposable database mawall_test_20260930014117284_5f0c0689fda7.
285 migrations found in prisma/migrations
Test Suites: 142 passed, 142 total
Tests:       1088 passed, 1088 total
Time:        647.449 s
[db-test] Dropped disposable database mawall_test_20260930014117284_5f0c0689fda7.
exit=0
END 29/09/2026 22:52:27,35
FAIL lines: 0
```
(A rodada da 1a tinha 139 suítes / 1074 testes: +3 suítes / +14 testes = `public-catalog` (4), `customer/store-customer` (8), `loyalty/loyalty` (2).) Prova a ordem das 285 pastas num banco limpo — inclusive as 2 editadas pela 1a-menores — e as 164 constraints `convalidated` (`tenant-isolation.integration.spec.ts`). Nenhum banco `mawall_test_*` ficou para trás.

### 1.16–1.18 apps intocados
```
[16-menu-typecheck] exit=0 duration=6s     $ tsc --noEmit
# tests 1071 / # pass 1071 / # fail 0 / # todo 0 / # duration_ms 32122.6995   (17-menu-test, exit=0, 36 s)
[18-web-typecheck] exit=0 duration=41s     $ tsc --noEmit
```
`git diff --stat -- apps packages` vazio: nenhum agente da 1b tocou `apps/menu` ou `apps/web`.

## 2. Revisão do diff (o que foi conferido além dos gates)

### 2.1 Trilho de pagamento (regra 1)
`git diff --stat` VAZIO em: `services/api/src/payments/**`, `public-store/payment-intent.ts`, `online-card-policy.ts`, `online-pix-policy.ts`, `store-account-gate.ts`, `public-order-expiry.service.ts`, `dto/create-public-order.dto.ts`, `payment-rail-freeze.spec.ts`. Os blocos `[freeze:*]` de `public-order.service.ts`/`public-store.controller.ts`/`public-order-tracking.ts` estão intactos (spec 23/23 após cada edição minha). `LoyaltyService` lê `RefundIntent` (groupBy + leitura por filial) — SÓ leitura, declarada na allowlist com o motivo; nada em `payments/**`.

### 2.2 Rotas anônimas novas (regra 3) — 16, todas nos DOIS inventários
| Rota | Guards (inventário de autoridade) | Throttle | Cache-Control | Idempotência |
|---|---|---|---|---|
| `GET /public/v1/s/:storeSlug/branches` | PublicStoreGuard | 120/60 s | `public, max-age=0, must-revalidate` + ETag | — |
| `GET …/coupons` | PublicStoreGuard | 120/60 s | idem | — |
| `GET …/table/:tableToken` | PublicStoreGuard | 60/60 s | `no-store` | — |
| `POST …/auth/otp/request` | ReleaseCapabilityGuard,PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard | 20/600 s | `no-store` | `@SkipHttpIdempotency` AUTH_PROTOCOL |
| `POST …/auth/otp/verify` | idem | 5/600 s | `no-store` | AUTH_PROTOCOL |
| `POST …/auth/logout` | idem | 30/600 s | `no-store` | AUTH_PROTOCOL |
| `GET …/me`, `GET …/me/addresses/:id`, `GET …/me/orders` | idem | 60/60 s + conta 60/60 s | `no-store` | — |
| `PUT …/me` | idem | 30/600 s + conta 30/600 s | `no-store` | `@RequireIdempotency` + `runCriticalPublicCommand` |
| `PUT …/me/addresses`, `DELETE …/me/addresses/:id` | idem | 30/600 s + conta 20/600 s | `no-store` | idem |
| `POST …/t/:trackingToken/review` | PublicStoreGuard | 5/600 s | `no-store` | `@RequireIdempotency` + kernel |
| `POST …/me/loyalty/redeem/:rewardId` | PublicStoreGuard,StoreCustomerGuard,StoreCustomerAccountThrottleGuard | 5/600 s + conta 10/600 s | `no-store` | idem |
| `GET /public/v1/run/:token/share-consent` | ReleaseCapabilityGuard,CourierLinkGuard | 30/60 s | `no-store` | — |
| `POST /public/v1/run/:token/share-consent` | idem | 10/60 s | `no-store` | `@RequireIdempotency` + kernel |
Prova: `route-authentication-contract.spec.ts` (motivo ≥40 chars, regex dos POST, `EXPECTED_PUBLIC_ROUTES` == rotas reais) e `route-authority-inventory.spec.ts` (lista real == lista do arquivo) verdes; todas as 16 linhas localizadas por grep nos dois arquivos. Parâmetros: só `@CurrentStore()`, `@CurrentCustomer()`, `@CurrentCourierRun()`, `@Body`, `@Param`, `@Headers('authorization'|'idempotency-key')` — nenhum `@Req()` cru.

### 2.3 Escopo literal, `include`, `where` compartilhado, SQL cru
`grep include:` em `public-store/**` (não-spec): ZERO. `const where =` em `public-store/**` (não-spec): ZERO. SQL cru nos arquivos novos: só `loyalty.service.ts#lockAccount` — `pg_advisory_xact_lock(hashtextextended('loyalty-account:<tenantId>:<accountId>'))`, chave com tenant. O gate de isolamento (0 violações) prova tenantId+branchId literais nas 265 queries do módulo; as 35 leituras tenant-wide estão na allowlist com motivo e coluna de identidade.

### 2.4 Schema/migrations (regra: congelados após 1a)
`git diff --stat -- services/api/prisma` = 4 arquivos, +50/−6: `20260929120000_conta_do_cliente/migration.sql` (FK composta `preferred_branch` com `ON DELETE SET NULL ("preferredBranchId")`, índice renomeado `PublicOrderTicket_tenantId_account_createdAt_idx`), `20260929160000_indice_telefone_do_ticket/migration.sql` (`RESET statement_timeout; RESET lock_timeout;`), `schema.prisma` (relação `preferredBranch` + back-relation + `map:` do índice), `tenant-isolation.contract.json` (+1 relação/constraint). É EXATAMENTE o conteúdo descrito em `wave1a-minors-handoff.md` §1 (onda 1a-menores, pós-commit, pré-1b). Nenhum handoff da 1b reivindica linha do schema e nenhuma coluna nova aparece fora dessa lista. **Para o orquestrador: essas 4 mudanças + `docs/releases/full-capability-sandbox.json`, `scripts/lib/release-candidate.mjs`, `scripts/lib/migration-rollback.mjs`, `tenants/tenant-lifecycle.service(.spec).ts` são da 1a-menores e estão no mesmo working tree — commitar junto ou antes da 1b.** A suíte de integração (§1.15) re-aplica as 285 migrations num banco limpo e `tenant-isolation.integration.spec.ts` prova as 164 constraints `convalidated`.

### 2.5 Admin (regra 4) — igual ao plano §3.3
| Controller | Guards | Permissão | Mutações | Auditoria |
|---|---|---|---|---|
| `storefront-admin.controller.ts` (`/v1/storefront/config`, `…/free-delivery`) | JwtAuthGuard+PermissionGuard | `branch.manage` | `@RequireTransactionalMutations('storefront-admin')` | `storefront.updated`, `storefront.free_delivery_set|disabled` |
| `storefront-banners|stories.controller.ts` | idem | `branch.manage` | `('storefront-banners'|'storefront-stories')` | `storefront.banner_*`, `storefront.banners_reordered`, `storefront.story_*`, `storefront.stories_reordered` |
| `store-customer-admin.controller.ts` (`/v1/storefront/accounts`) | idem | `customer.manage` | `('storefront-accounts')` | `customer.account.searched` (acerto), `customer.personal_data.exported`, `customer.erased`, `customer.erasure.blocked_by_legal_hold`, `customer.account.sessions_revoked` |
| `loyalty-admin.controller.ts` (`/v1/storefront/loyalty[/rewards]`) | idem | `tenant.manage` | `('loyalty-admin')` | `loyalty.program_updated`, `loyalty.reward_created|updated|deleted` |
| `reviews-admin.controller.ts` (`/v1/storefront/reviews[/summary]`) | idem | `branch.manage` | só leitura | — |
Rotas de QR de mesa (`/v1/storefront/tables/*`) são da onda 1c — não existem ainda (correto).

### 2.6 Arquivos compartilhados — ninguém sobrescreveu ninguém
`git diff --numstat`: `route-authentication-contract.spec.ts` +55/−0; `route-authority-inventory.spec.ts` +67/−0; `jest-integration.json` +3/−0; `tenant-context.service.ts` +8/−0; `public-store.module.ts` +125/−1 (a linha removida é `exports: [PublicOrderExpiryService]` reescrita como array de 3); `check-public-store-isolation.mjs` +368/−1 (a removida é `const TENANT_WIDE_ALLOWLIST = [];`); `http-idempotency-route-inventory.spec.ts` +63/−4 (os 4 contadores repinados). Todas as rotas dos três handoffs estão presentes (§2.2 + admin). Módulo: 11 controllers e 17 providers novos + `{ provide: LOYALTY_SUMMARY_PROVIDER, useExisting: LoyaltyService }` + `MessagingModule`/`CustomersModule` importados. `LoyaltySummaryProvider` JÁ ESTAVA ligado ao `GET /me` (B2 lê `@Inject(LOYALTY_SUMMARY_PROVIDER)` em `store-customer-account.service.ts:92`; B3 registrou o `useExisting`) — nada a costurar aí.

### 2.7 Fim de linha
0 arquivos com `\r` entre os 72 untracked; `git ls-files --eol` dos 60 modificados: todos `w/lf`.

### 2.8 Coisas fora do escopo da 1b que estão no working tree
- `C:/Users/Luiz/Documents/GitHub/MaWall/pnpm-lock.yaml` (raiz do REPO, não do monorepo): untracked, 114 bytes, lockfile vazio (`lockfileVersion: '9.0'`, só `settings`), datado 16:33 — anterior a todas as ondas; provavelmente um `pnpm` rodado na pasta errada. **Não commitar.** Não removi (não é meu).
- `scratchpad/waves/verify1b/run-integration-1b.cmd`: script que criei para lançar a integração destacada (o `run_in_background` do Bash tem teto de 10 min e a suíte leva ~11).

## 3. Correções aplicadas pelo verificador (todas fora do trilho e do schema)

### 3.1 Costura do bloco v5 no `track()` — `public-store/public-store.controller.ts`
Handoff B3 §3.1 pedia 2 passos no arquivo da B1. Aplicado:
- `import { journeyStepOf, projectPublicTracking } from './public-order-tracking'` e `import { TrackingV5EnrichmentService } from './tracking-v5-enrichment.service'`;
- construtor: `@Optional() private readonly trackingV5?: TrackingV5EnrichmentService` POR ÚLTIMO (depois de `customerSessions`), com comentário pt-BR explicando o porquê (specs constroem por posição; sem o serviço o corpo é o histórico de 13 chaves);
- `track()`: `const now = new Date(); const retrato = {…}; const extra = this.trackingV5 ? await this.trackingV5.enrich({ tenantId, branchId, ticketId: ticket.id, orderId: ticket.orderId, channel: ticket.channel, step: journeyStepOf(retrato), now }) : { emitV5Keys: false, v5: null }; return projectPublicTracking({ ...retrato, v5: extra.v5 }, now, { emitV5Keys: extra.emitV5Keys });`
Efeito em produção HOJE: nenhum — `TRACKING_V5_KEYS_EMIT_AFTER` ausente ⇒ `enrich` devolve `emitV5Keys: false` sem tocar o banco ⇒ 13 chaves byte-idênticas (prova: freeze 23/23; `public-order-tracking.spec.ts`; `public-store.integration.spec.ts` chama `track()` com o construtor por posição e passa).

### 3.2 Conta do Bearer no cupom do PEDIDO — `public-store/public-order.service.ts` (linha ~1062, fora de todo bloco `[freeze:*]`)
`accountId: null` → `accountId: storeCustomerAccountId` (o parâmetro que a B2 já entregava ao `create()` e gravava no ticket). Comentário reescrito (S-13, fail-closed para visitante). Sem isso, o cupom de resgate do clube (preso à conta, B3) era recusado com 422 mesmo para o dono da conta logado — o item aberto nº 3 da B1 e nº 2 da B2.

### 3.3 Conta do Bearer no cupom da COTAÇÃO — `public-store/delivery-quote.service.ts`
`accountId: request.accountId ?? null` nas duas chamadas a `resolveForQuote` (entrega, linha ~381; retirada, linha ~483). `QuoteRequest.accountId` já existia (B2) e a assinatura de `resolveForQuote` já aceitava `accountId?` (B1). Nenhum spec fazia `toHaveBeenCalledWith` exato sobre `resolveForQuote` (grep), e `delivery-quote.spec.ts`/`coupons.service.first-order.spec.ts` continuam verdes (§1.13).

### 3.4 `it.todo` obsoleto — `data-retention/retention-policy.spec.ts`
Removido o `it.todo('B2 … anonymizeInactiveAccounts …')` (B2 §7 item 7 autorizou; o caso vive em `store-customer-account.service.spec.ts` e na integração dela), substituído por comentário no mesmo padrão do da B3. Suíte completa após a remoção: 9743/9743 sem `todo`.

Regates após as edições: typecheck (09), freeze (10), isolamento (11), tenant-scoping (12), unit dos módulos (13), unit COMPLETA (14), integração (15).

## 4. Vermelhos remanescentes
Nenhum gate pedido está vermelho. (Se §1.15 reprovar, o erro exato estará aqui.)

## 5. Itens em aberto herdados dos handoffs (não corrigidos — não são "pequenos e inequívocos" ou pertencem a outra onda)
1. `TRACKING_V5_KEYS_EMIT_AFTER` não declarada em `config/env.schema.ts`/`.env.example` (B3 §7) — lida por `ConfigService.get` como string; ausente = não emite. Entra quando o dono fixar a data (D30).
2. Envs `MESSAGING_WHATSAPP_*` e `STORE_CUSTOMER_ANONYMIZE_*` fora do `env.schema.ts` (B2 §7.3) — lidas com default; entram no PR que ligar `CUSTOMER_OTP_CHANNEL=whatsapp` (parede BLK-META-001), junto com `PUBLIC_CUSTOMER_LOGIN` de volta a `"true"` em `full-capability-sandbox.json` + `release-candidate.mjs` e o adapter `messaging` em `FULL_CAPABILITY_REQUIRED_ADAPTERS`.
3. Gancho imediato do EARN do clube nos arquivos de entrega/passe (B3 §3.6) — opcional; a varredura `loyalty.reconcile` (5 min) garante.
4. `PUBLIC_TRACKING_MAP_CAP_REACHED` sem entrada em `alert.constants.ts`/copy no painel (B3 §7) — onda 4.
5. Tela do portal do entregador para o consentimento (B3 §3.5) — onda seguinte.
6. Relatório `scripts/report-storefront-image-origins.mjs` NÃO rodado em produção (exige autorização do dono — memória).
7. `pnpm-lock.yaml` vazio na raiz do repo (§2.8) — não commitar.
8. 1a-menores no working tree (§2.4) — commitar junto.
9. Onda 1c: `TableQrToken.tokenHash = hashTableToken(token)` (B1 §7); onda 2: consumir `contactViaWhatsApp`, `pricingMode`, `schedule.slotMinutes`, 409 de `PUBLIC_ORDER_SCHEDULE_REFUSED`; onda 4: `imageStorageActive`, textos de ajuda da §3.2 da B1.

## 6. Arquivos que EU alterei
- `services/api/src/public-store/public-store.controller.ts` (imports, construtor, `track()`)
- `services/api/src/public-store/public-order.service.ts` (1 linha + comentário, fora dos blocos congelados)
- `services/api/src/public-store/delivery-quote.service.ts` (2 chamadas)
- `services/api/src/data-retention/retention-policy.spec.ts` (`it.todo` → comentário)
- scratchpad: `waves/verify1b/gate.sh`, `waves/verify1b/run-integration-1b.cmd`, `waves/verify1b/*.log`, este arquivo.

## 7. Fixes after review — os 4 MAJOR de `wave1b-review.md` (fixer da 1b, 29/09/2026 23:00–23:25)

Mesmo prelúdio de ambiente da §0 (toolchain `v22.23.3`, `DATABASE_URL`/`TEST_DATABASE_URL`/`REDIS_URL` locais); mesmo wrapper `verify1b/gate.sh`; logs em `verify1b/fix-*.log`. Nada foi adicionado ao índice (`git diff --cached --stat` vazio). Trilho de pagamento e schema/migrations NÃO tocados: `git diff --stat` nos 8 caminhos congelados continua VAZIO e o diff em `services/api/prisma` continua sendo byte a byte o da 1a-menores (§2.4). Todos os 4 findings foram aplicados — nenhum estava errado.

### 7.1 M1 · catraca atômica do OTP — `public-store/customer/store-customer-otp.service.ts` (`verify`)
- A pré-checagem `attempts >= 5` sobre a linha velha ficou como atalho barato; o que decide agora é um `updateMany` CAS **antes** da comparação do hash, com `where { tenantId, branchId, id, consumedAt: null, supersededAt: null, expiresAt: { gt: now }, attempts: { lt: OTP_MAX_ATTEMPTS } }` e `count !== 1 → otpInvalid()`. Por desafio, no máximo 5 hashes são comparados, aconteça o que acontecer em paralelo. O código CERTO também gasta uma vaga (uso único; a repetição com o aceite de privacidade custa a 2ª das 5 — documentado no comentário).
- A trava do telefone decide pela **releitura** de `attempts` (`findFirst` por `tenantId+branchId+id`, `select { attempts }`), nunca pela linha velha. Desvio consciente da alternativa `update ... RETURNING` do revisor: preferi `updateMany` + releitura para não depender do `where` estendido do `update` no guard de runtime (`withTenantScopedUniqueWhere`); o custo é que perdedores paralelos podem ler 5 ao mesmo tempo e registrar o esgotamento mais de uma vez — a trava chega **mais cedo** sob ataque, nunca mais tarde; no uso humano (sequencial) é exatamente uma vez. Está escrito no código.
- Spec `store-customer-otp.service.spec.ts`: o dublê do desafio ganhou ESTADO (`findFirst` devolve CÓPIA da linha; `updateMany` de incremento só concede `count: 1` enquanto `attempts < where.attempts.lt` e sem `lt` no `where` não concede nada — tirar a condição do serviço reprova). O caso `:308` foi reescrito para afirmar o `where` COM `attempts: { lt: 5 }` + 5 erros sequenciais + 6º nem compara; novos: **"CATRACA ATOMICA: seis verify em paralelo ... comparam no máximo cinco"** (6 pré-leituras com `attempts: 0`, 5 CAS concedidos, 1 recusado, `loginVerified` nunca chamado) e **"a trava do telefone decide pela RELEITURA"** (3 desafios × 5 erros SIMULTÂNEOS a partir de 0 → o `request` seguinte não envia).

### 7.2 M2 · retenção legal tenant-wide na eliminação da conta — `customers/data-subject.service.ts`
- `activePersonalHolds(tenantId, scope)` com `scope: { branchId: string | null } | 'tenant-wide'` (objeto, para um id de filial nunca ser confundido com o modo). `'tenant-wide'` omite o `OR: [{ branchId: null }, { branchId }]`. `eraseStoreCustomerAccount` usa `'tenant-wide'` (a escrita — `order.updateMany` por telefone + desvinculo dos tickets — é da rede inteira); `erase` (cadastro de balcão) continua `{ branchId }` porque a eliminação dele É por filial. Comentário explica o porquê.
- Spec unitário `data-subject.service.spec.ts`: harness ganhou `storeCustomerAccount.findFirst` (+ `storeAccount` nas overrides) e a fixture `CONTA_DA_LOJA`; novos casos: **hold de OUTRA filial bloqueia com 409 `CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD` e audita** (o `where` do `dataRetentionHold.findMany` NÃO contém `branchId`, contém `tenantId` e as classes pessoais; nenhum `updateMany`; auditoria `customer.erasure.blocked_by_legal_hold` com `entity: StoreCustomerAccount`) e **o cadastro de balcão continua lendo POR FILIAL** (`{"branchId":null}` e `{"branchId":"filial-1"}` presentes).
- Integração `store-customer.integration.spec.ts`: **"M2: hold pessoal preso a OUTRA filial bloqueia a eliminação"** — hold `PERSONAL_REGISTRY` na filial Norte, JWT do Centro → 409 com o código, 1 linha de auditoria, conta intacta (`phoneE164` original, `erasedAt: null`). `afterEach` ganhou `dataRetentionHold.deleteMany` (RESTRICT em tenant e filial).

### 7.3 M3 · "primeiro pedido" com Bearer exige conta E telefone limpos — `coupons/coupons.service.ts` (`isFirstOrder`)
- `return byAccount === 0` → `if (byAccount > 0) return false;` e cai no ramo do telefone (`tenantId + branchId + customerPhone`, mesmos status excluídos). O IP fica **só** no ramo sem conta (`!input.accountId && input.sourceIpHash`): com o telefone provado pelo código, duas contas da mesma casa são duas pessoas. Doc-comment reescrito.
- Spec `coupons.service.first-order.spec.ts`: **conta NOVA (0 tickets) + telefone que JÁ pediu nesta filial → recusa** (2 `count`, o último por `customerPhone`) e **conta limpa E telefone limpo → passa, IP NÃO consultado** (2 `count`, nenhum `where` com `sourceIpHash`). O caso "com conta: ticket da conta em QUALQUER filial gasta o primeiro" continua verde.

### 7.4 M4 · desafio por telefone na rede + corrida da criação da conta
- (a) `store-customer-otp.service.ts` `request`: o supersede da reemissão passou a `where { tenantId, phoneE164, consumedAt: null, supersededAt: null }` (sem `branchId`) — o desafio é da pessoa. `TENANT_WIDE_ALLOWLIST` (`scripts/check-public-store-isolation.mjs`) ganhou a entrada `StoreCustomerOtp.updateMany` com `identityKeys: ["phoneE164", "id"]` e motivo (o `id` está lá só para que a catraca e o consumo, no MESMO arquivo, continuem exigindo a chave do desafio); o comentário da seção B2 que dizia "o OTP não aparece porque é por filial" foi corrigido. Verify continua lendo por `tenantId+branchId+id`. Spec: "reemissão SUPERSEDE ... na REDE (sem branchId)" afirma o `where` novo e que nenhum supersede leva `branchId`.
- (b) `store-customer-account.service.ts`: `loginVerified` virou `try { loginVerifiedOnce } catch (P2002 do phoneE164) { loginVerifiedOnce }` — **uma** segunda passagem, só para a colisão do `@@unique([tenantId, phoneE164])` (`isUniquePhoneCollision` lê `meta.target`; P2002 de outro índice sobe intacto). Por que refazer a decisão inteira e não reler "dentro": no Postgres um erro dentro da transação a ABORTA (25P02) — o rollback desfaz tudo, inclusive o consumo do código por CAS no `beforeIssue`, que volta a valer e é refeito. `import { Prisma }` virou import de VALOR (instanceof).
- Spec unitário `store-customer-account.service.spec.ts`: **P2002 do telefone no `create` → refaz uma vez, encontra a conta do vencedor, 1 sessão nela, `isNew: false`, `beforeIssue` chamado 2×** e **P2002 de OUTRO índice ou na 2ª passagem sobe intacto** (`findFirst` 1×; `create` 2× e nenhuma sessão).
- Integração: **"M4a: pedir código em OUTRA filial SUPERSEDE o código vivo da primeira"** (código velho certo → 400 uniforme; novo entra; 1 conta na rede) e **"M4b: dois `loginVerified` simultâneos para o mesmo telefone novo → uma conta, duas sessões, zero 500"** (`Promise.allSettled` → 2 fulfilled, 2 tokens distintos, 1 conta, 2 sessões vivas, ambos os Bearers resolvem para a mesma conta). Honestidade: se a colisão P2002 de fato ocorreu naquela rodada não é observável de fora (o serviço não loga a repetição e `isNew` sai um `true` e um `false` nos dois cenários); o que a integração prova sem sorteio é o RESULTADO contra o Postgres real; a lógica da repetição está provada no unitário.

### 7.5 Gates re-executados — comando, status, duração, tail REAL

| # | Comando (cwd `restaurant-os/`) | Status | Duração |
|---|---|---|---|
| fix-01 | `pnpm --filter api typecheck` | ✅ exit 0 | 30 s |
| fix-02 | jest `store-customer-otp.service store-customer-account.service coupons.service.first-order data-subject.service.spec` | ✅ 4 suites / 58 testes | 6 s |
| fix-03 | `pnpm check:public-store-isolation` | ✅ 0 violações (266 queries, 36 tenant-wide) | 4 s |
| fix-04 | `pnpm check:tenant-query-scoping` | ✅ | 5 s |
| fix-05 | jest `src/public-store/payment-rail-freeze` | ✅ 23/23 | 4 s |
| fix-06 | `pnpm --filter api test:integration -- src/public-store/customer/store-customer src/coupons/coupon-redemption src/customers/data-subject.integration` (banco descartável, 285 migrations) | ✅ 3 suites / 19 testes | 35 s |
| fix-07 | jest `src/public-store src/coupons src/customers src/data-retention` | ✅ 68 suites / 958 testes | 24 s |
| fix-08 | `pnpm check:integration-registration` | ✅ 849 specs | 3 s |
| fix-09 | `pnpm --filter api test` (suite unitária COMPLETA) | ✅ 704/704 suites, **9751/9751** testes (+8 vs §1.14) | 280 s |
| fix-10 | jest `route-authentication-contract route-authority-inventory http-idempotency-route-inventory grafo-de-injecao` | ✅ 28/28 | 7 s |

```
[fix-01-api-typecheck] exit=0 duration=30s node=v22.23.3
$ tsc --noEmit -p tsconfig.build.json

[fix-02-unit-touched] exit=0 duration=6s
Test Suites: 4 passed, 4 total
Tests:       58 passed, 58 total
Time:        2.903 s

[fix-03-isolation] exit=0 duration=4s
[public-store] autoteste do gate: 32 casos OK (inclui a leitura cross-tenant que a versao anterior aprovava).
[public-store] 71 arquivos, 266 queries analisadas, 0 violacoes, 6 varredura(s) global(is) autorizada(s), 36 leitura(s) de tenant inteiro autorizada(s).
[public-store] OK — baseline zero mantido.

[fix-04-tenant-scoping] exit=0 duration=5s
[tenant-scoping] 2777 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.
[tenant-scoping] 1 melhorias — rode check:tenant-query-scoping:update para apertar a catraca.
[tenant-scoping] OK — nenhuma query nova sem tenantId.

[fix-05-freeze] exit=0 duration=4s
Test Suites: 1 passed, 1 total
Tests:       23 passed, 23 total
Ran all test suites matching src/public-store/payment-rail-freeze.

[fix-06-integration-3specs] exit=0 duration=35s
Test Suites: 3 passed, 3 total
Tests:       19 passed, 19 total
Time:        6.469 s
Ran all test suites matching src/public-store/customer/store-customer|src/coupons/coupon-redemption|src/customers/data-subject.integration.
[db-test] Dropped disposable database mawall_test_20260930021504610_b315729378d6.

[fix-07-unit-modules] exit=0 duration=24s
Test Suites: 68 passed, 68 total
Tests:       958 passed, 958 total
Time:        20.649 s

[fix-08-integration-registration] exit=0 duration=3s
[integration-specs] OK — 849 specs no disco, todos executados por alguma das 7 suites vivas.

[fix-09-unit-full] exit=0 duration=280s
Test Suites: 704 passed, 704 total
Tests:       9751 passed, 9751 total
Snapshots:   0 total
Time:        280.169 s
FAIL lines: 0

[fix-10-route-inventories] exit=0 duration=7s
Test Suites: 3 passed, 3 total
Tests:       28 passed, 28 total
```

Higiene: `git diff --stat` nos 8 caminhos congelados = vazio; `git diff --stat -- services/api/prisma` = os mesmos 4 arquivos/+50−6 da 1a-menores; `awk '/\r$/'` = 0 linhas CRLF nos 10 arquivos tocados (uma primeira sonda minha com `grep -c` e escape de CR deu falso alarme igual ao total de linhas — pattern vazio no Git Bash; a medida que vale é a do `awk`); índice vazio.

### 7.6 Arquivos que o FIXER alterou (nenhum novo)
- `services/api/src/public-store/customer/store-customer-otp.service.ts` (CAS antes da comparação + releitura para a trava; supersede sem `branchId`)
- `services/api/src/public-store/customer/store-customer-otp.service.spec.ts` (dublê com estado; caso `:308` reescrito; 2 casos novos; caso do supersede)
- `services/api/src/public-store/customer/store-customer-account.service.ts` (`loginVerified` → `loginVerifiedOnce` + repetição única em P2002 do telefone; `isUniquePhoneCollision`; import de valor de `Prisma`)
- `services/api/src/public-store/customer/store-customer-account.service.spec.ts` (2 casos novos + `colisaoDeTelefone()`)
- `services/api/src/public-store/customer/store-customer.integration.spec.ts` (3 casos novos, helper `secondBranch`, limpeza de `dataRetentionHold`)
- `services/api/src/coupons/coupons.service.ts` (`isFirstOrder`: conta E telefone; IP só sem conta; doc)
- `services/api/src/coupons/coupons.service.first-order.spec.ts` (2 casos novos)
- `services/api/src/customers/data-subject.service.ts` (`activePersonalHolds` com `scope`; `eraseStoreCustomerAccount` → `'tenant-wide'`; `erase` → `{ branchId }`)
- `services/api/src/customers/data-subject.service.spec.ts` (harness + fixture + 2 casos)
- `scripts/check-public-store-isolation.mjs` (+1 entrada `StoreCustomerOtp.updateMany`; comentário da seção B2)

### 7.7 O que muda para a loja (onda 2) e para o painel — contratos INALTERADOS em rota/forma; comportamento:
1. `POST …/auth/otp/verify`: continua 400 `CUSTOMER_OTP_INVALID` uniforme; cada `verify` gasta 1 das 5 vagas do desafio, inclusive o código certo (a repetição com o aceite de privacidade custa a 2ª). A tela já reenvia o MESMO código com o aceite marcado — nada a mudar.
2. `POST …/auth/otp/request` em OUTRA filial da rede substitui o código vivo pedido na primeira (antes só substituía na mesma filial). Para a tela é o mesmo comportamento do "reenviar".
3. Cupom `firstOrderOnly` com Bearer: recusado (422 genérico, como antes) também quando o TELEFONE digitado já tem ticket aceito nesta filial. Texto de ajuda do painel (B1 §3.2) continua verdadeiro; vale acrescentar "com login, conta e telefone precisam estar limpos" quando a onda 4 escrever os textos.
4. Eliminação da conta no painel (`customer.manage`): 409 `CUSTOMER_ERASURE_BLOCKED_BY_LEGAL_HOLD` agora sai com hold pessoal de QUALQUER filial da rede; o corpo (`holds[]`) é o mesmo.

### 7.8 Itens em aberto que continuam (não são deste fixer)
- Os 7 MINOR da revisão (m1 chave global por telefone entre tenants; m2 trava no teto de endereços; **m3 índice `(tenantId, branchId, sourceIpHash, createdAt)` em `PublicOrderTicket` — schema congelado, próxima migration `CONCURRENTLY`**; m4 `publicNetworkName` com `tenant.manage`; m5/m6 registro; m7 par dublê+integração para o m2 quando for feito).
- Tudo da §5 (envs fora do `env.schema.ts`, gancho do EARN, copy do alerta do mapa, `pnpm-lock.yaml` vazio na raiz — não commitar; 1a-menores no working tree — commitar junto).
