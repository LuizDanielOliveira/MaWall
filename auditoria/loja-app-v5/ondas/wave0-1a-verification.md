# Verificação independente — Wave 0 + Wave 1a (Loja App v5)

Escrito em 29/09/2026 pelo verificador independente. Branch `feat/loja-app-v5`, repo root `C:/Users/Luiz/Documents/GitHub/MaWall`, monorepo `restaurant-os/`. Toolchain Node **v22.23.3** portátil (`node -v` conferido antes do primeiro gate). Env dos gates: `DATABASE_URL`/`TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`, `REDIS_URL=redis://127.0.0.1:6379`. Nada foi commitado nem adicionado ao índice.

**Veredito: GREEN-AFTER-FIXES** (uma correção, cosmética mas necessária: fim de linha CRLF que a Wave 1a introduziu em `docs/recuperacao-rpo-rto.md`). Todos os gates listados na tarefa passaram, rodados por mim, com a saída real abaixo. O resultado da suíte de integração está em §2.17 (rodada isolada, no fim).

---

## 1. O que eu conferi, em uma tela

| Item | Resultado |
|---|---|
| 12 blocos congelados (4 App.tsx + 8 API) | hash igual à constante dos specs **E** corpo byte-idêntico ao HEAD (`df8bfda7`) — verificador próprio, §3.1 |
| 7 arquivos congelados inteiros (`state/*`, `3ds.*`, `serve.mjs`) | hash igual à constante **E** idênticos ao HEAD |
| `services/api/src/payments/**`, `store-account-gate.ts`, `dto/`, `online-*-policy.ts`, `vite.config.ts`, `card-form.ts`, `checkout-failure.ts`, `checkout-rules.ts` | `git status` limpo — nada tocado |
| Diff de `payment-intent.ts` (+2), `public-order.service.ts` (+10), `public-store.controller.ts` (+4) | SOMENTE linhas de marcador `// [freeze:...]` |
| Diff de `App.tsx` (+21/−3) | import `bootOpenedAt` + inicializador `openedAt` (com comentário S-10) + 8 marcadores; `Math.round(performance.now() - openedAt.current)` continua DENTRO de `submit` (spec assegura) |
| `api.ts` / `public-response-schemas.ts` | aditivos (245/−3 e 325/−0); as 3 linhas removidas de `api.ts` são os tipos `Store.fulfillment`/`Store.capabilities` alargados, não a fatia de pagamento; âncoras `SealedCard`, `SHOP_REFUSED`, `CARD_CHALLENGE_CODE`, `CARD_DECLINED_CODE`, `placeOrderSnapshot`, `track`, `sealCardIntoSnapshot`, `newClientRequestId` presentes |
| `MobileOrderBar` → `BagBar.tsx` | corpo de HEAD (`OrderPanel.tsx:583` até o fim, 3 951 bytes) presente byte a byte em `BagBar.tsx`; `OrderPanel` só reexporta |
| `api-catalog.ts` | não importado por nenhum módulo (só citado em comentários) — não entra no dist |
| Migrations (7 pastas `20260929100000`…`160000`) | ordem lexicográfica correta, depois de `20260929020000`; todas LF (0 `\r`); 6 com `BEGIN`/`SET LOCAL lock_timeout`/`statement_timeout`/`COMMIT`; a 7ª (`CREATE INDEX CONCURRENTLY`) sem transação com `SET lock_timeout`/`statement_timeout`, como o precedente; TEXT + CHECK nomeado, zero `CREATE TYPE`; 16 FKs `NOT VALID` + `VALIDATE CONSTRAINT`; **aplicadas em ordem num banco limpo pela suíte de integração (§2.17)** |
| `prisma migrate diff --from-migrations --to-schema` (shadow DB limpo, criado e derrubado por mim) | saída IDÊNTICA à do handoff: 8 comandos de deriva pré-existente (`RefundIntent` renames, 2 índices truncados, `DeliveryOrder_..._cancelledAt_idx`); NENHUM toca objeto desta wave; os 2 índices parciais (`Coupon_one_welcome_per_branch_key`, `LoyaltyLedgerEntry_one_per_ticket_kind_key`) não aparecem (Prisma ignora índice parcial) |
| `tenant-isolation.contract.json` v15 | `version: 15`; tenant: `StoreCustomerAccount, StoreCustomerSession, StoreCustomerAddress, LoyaltyProgram, LoyaltyReward`; branchRequired: `StorefrontBanner, StorefrontStory, StoreCustomerOtp, StoreOrderReview, TableQrToken`; branchOptional: `LoyaltyLedgerEntry`; 8 `criticalRelations` novas com o `map:` do schema; 16 `requiredValidatedConstraints` = exatamente as 16 constraints `NOT VALID`+`VALIDATE` do SQL; `check:tenant-isolation` OK (188/85/163) |
| Schema Prisma | todo branchRequired tem `@@unique([tenantId, branchId, id])`; `StoreCustomerAccount`, `LoyaltyReward` e `Product` têm `@@unique([tenantId, id])`; FKs compostas com `map:` batem com o SQL; 642 linhas adicionadas, 0 removidas |
| Retenção (`retention-policy.ts` v15) | 5 recursos (`store-customer-otp` DELETE 1d, `store-customer-address` DELETE 180d + predicado sobre `lastLoginAt` da conta, `store-customer-session` DELETE 30d por `expiresAt`, `store-customer-account` ARCHIVE_ONLY 730d, `loyalty-ledger-entry` ARCHIVE_ONLY 1825d); 4 `PERSONAL_DATA_MODELS`; `tenant-offboarding-plan.ts` +4 decisões (REDACT conta, DELETE otp/endereço/avaliação); `tenant-lifecycle.service.ts` escreve as 4 (lápide `'#' || left(md5(id),15)` em SQL cru, respeita o CHECK) |
| Regra de resolução das capacidades | `PUBLIC_CUSTOMER_LOGIN = env && PUBLIC_STOREFRONT && captchaActiveFor && canal ∈ {whatsapp,sms} && ref /^(sealed\|scoped):v\d+:/`; `PUBLIC_TABLE = env && PUBLIC_STOREFRONT`; recalculadas após a parede beta; issues `PUBLIC_STOREFRONT_REQUIRED` e `PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED`; `release-capabilities.ts` continua sem `import` (o ensaio em `vm` exige) |
| Paridade das 2 chaves | `env.schema.ts`, `.env.example`, `capability-inventory.json` (5 serviços), `effective-feature-flags.{js,d.ts}`, `release-candidate.mjs`, 3 manifestos de release, `build-identity.ts` (`CONFIG_FINGERPRINT_KEYS` sem a ref do cofre nem o sal), `release-capability.guard.ts` |
| `.gitattributes` | +22 linhas: 11 arquivos hasheados + `docs/mockups/loja-app-v5/*.html` + `support.js`, todos `text eol=lf`; `git ls-files --eol` nos 11 → `i/lf w/lf attr/text eol=lf`; migrations já pinadas (`:6`, `check-attr` da pasta nova → `eol: lf`) |
| Fim de linha | 19 arquivos novos (untracked) com 0 `\r`, incluindo os 6 mockups; **1 arquivo modificado estava CRLF no working tree (`docs/recuperacao-rpo-rto.md`, 472 `\r`, HEAD tinha 0) — corrigido por mim (§4)** |
| Rotas anônimas novas | nenhuma nesta wave (único controller tocado: `public-store.controller.ts`, só marcadores) — `EXPECTED_PUBLIC_ROUTES` não precisava mudar |
| Arquivos estranhos | `../pnpm-lock.yaml` (raiz do git, untracked) — NÃO é nosso, deixado; **`../auditoria/loja-app-v5/` (7 arquivos, untracked, raiz do git)** — cópias byte a byte dos relatórios `scratchpad/phase1/01…07` (conferi com `cmp`); nenhum handoff o declara como entregável; deixado para o orquestrador decidir (§5) |

---

## 2. Gates — comando exato, status, duração, tail real

Prelúdio Bash de todos: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"` + as 3 envs de banco/redis; `cd restaurant-os`.

### 2.1 `pnpm --filter api db:generate` — PASS, 8,6 s
```
✔ Generated Prisma Client (v7.10.0) to .\..\..\node_modules\.pnpm\@prisma+client@7.10.0_prism_8416eddac88906dade84dff15ca0db71\node_modules\@prisma\client in 2.20s
real	0m8.633s
```

### 2.2 `pnpm --filter api typecheck` — PASS, 42,5 s
```
$ tsc --noEmit -p tsconfig.build.json
real	0m42.524s
exit=0
```

### 2.3 `pnpm --filter api test` (suíte unitária COMPLETA) — PASS, 6 min 01 s
```
Test Suites: 682 passed, 682 total
Tests:       9496 passed, 9496 total
Snapshots:   0 total
Time:        354.868 s, estimated 383 s
real	6m0.978s
exit=0
```

### 2.4 `pnpm check:tenant-isolation` — PASS, 5 s
```
[tenant-isolation] OK: 188 models classified, 85 critical relations composite, 163 constraints validated by migration.
```

### 2.5 `pnpm check:recovery-coverage` — PASS, 3 s
```
1. COBERTURA FINANCEIRA DO RESTORE
   tabelas com dinheiro no contrato : 48
   colunas de centavos somadas      : 123
   schema.prisma coberto por inteiro: SIM
VEREDITO: prontidao de recuperacao em dia.
```

### 2.6 `pnpm check:recovery-contract` — PASS, 37 s
```
# tests 789
# suites 5
# pass 789
# fail 0
# duration_ms 33076.0118
```

### 2.7 `pnpm check:tenant-query-scoping` — PASS, 6 s
```
[tenant-scoping] 2585 queries tenant-scoped analisadas, 345 sem tenantId em 70 arquivos.
[tenant-scoping] 1 melhorias — rode check:tenant-query-scoping:update para apertar a catraca.
[tenant-scoping] OK — nenhuma query nova sem tenantId.
```

### 2.8 `pnpm check:public-store-isolation` + autotestes — PASS, 3 s + 1 s + 2 s
```
[public-store] autoteste do gate: 20 casos OK (inclui a leitura cross-tenant que a versao anterior aprovava).
[public-store] 35 arquivos, 100 queries analisadas, 0 violacoes, 2 varredura(s) global(is) autorizada(s), 0 leitura(s) de tenant inteiro autorizada(s).
[public-store] OK — baseline zero mantido.
```
`node scripts/check-public-store-isolation.mjs --selftest` → `autoteste do gate: 20 casos OK`.
`node --test scripts/tests/check-public-store-isolation.test.mjs` → `# tests 3 / # pass 3 / # fail 0`.

### 2.9 `node ./scripts/check-release-capability-inventory.mjs` — PASS, <1 s
```
[capacidade] OK — 19 capacidades declaradas nos 5 servicos que rodam o pre-deploy (api, kafka-consumer, worker, worker-analytics, worker-outbound).
[capacidade] Lembrete honesto: isto prova a DECLARACAO, nao a variavel na Railway. Ninguem aqui fala com a Railway.
```

### 2.10 `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze` — PASS, 6 s
```
Test Suites: 1 passed, 1 total
Tests:       10 passed, 10 total
Time:        0.888 s, estimated 1 s
```
Irmão da loja: `cd apps/menu && node --test ./payment-rail-freeze.test.mjs` → `# tests 4 / # pass 4 / # fail 0`.

### 2.11 `pnpm --filter @restaurant-os/menu typecheck` — PASS, 7 s
```
$ tsc --noEmit
exit=0
```

### 2.12 `pnpm --filter @restaurant-os/menu test` — PASS, 35 s
```
# tests 1069
# pass 1069
# fail 0
# skipped 0
```

### 2.13 `node ./scripts/check-frontend-contracts.mjs --app=menu` — PASS, 1 min 10 s
```
✓ built in 12.77s
✓ built in 8.68s
ok 66 - bundle publico respeita budgets de JS, CSS e fontes
...
# tests 1069
# pass 1069
# fail 0
# skipped 0
real	1m9.738s
exit=0
```

### 2.14 `node ./scripts/check-frontend-secret-exposure.mjs` — PASS, <1 s
```
PASS frontend secret exposure: storefront e admin sem token secreto, sem token temporario, sem access_token nao-publico e sem source map.
```

### 2.15 `pnpm --filter @restaurant-os/web typecheck` (app não alterado, exceto o mapa de flags) — PASS, 56,7 s
```
$ tsc --noEmit
real	0m56.668s
exit=0
```

### 2.16 Extras que rodei porque a Wave 1a mexeu em `.env.example`/inventário/schema
- `pnpm check:deploy-contract` — PASS, 2 s: `Railway deploy contract passed: release-trigger roster, web/menu/API manifests, backup/watchdog/synthetic crons, migration owner, lane workers, TLS/SASL Kafka broker, consumer and readiness gates`
- `SHADOW_DATABASE_URL=postgresql://…/mawall_shadow_verify pnpm exec prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script` (em `services/api`; banco criado com `docker exec restaurant_os_postgres psql` e derrubado depois) — exit 0, 20 s:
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
  (deriva PRÉ-EXISTENTE, igual à reportada pela Wave 1a; nada desta wave.)

### 2.17 `pnpm --filter api test:integration` — PASS, 11 min 03 s (19:45:07 → 19:56:10), rodada SOZINHA, depois de todos os outros gates

Lançada destacada via `cmd.exe /c scratchpad/waves/run-integration.cmd` (o `run_in_background` do Bash tem teto de 10 min; a primeira tentativa foi interrompida por mim aos 60 s e o banco descartável dela removido antes de relançar). Log completo: `scratchpad/waves/verify-api-integration.log`.
```
[db-test] Created disposable database mawall_test_20260929224515664_22a882c81a5e.
285 migrations found in prisma/migrations
Applying migration `20260929010000_provider_command_journal_sequence`
Applying migration `20260929020000_payment_settlement_reconciliation`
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
Time:        633.261 s, estimated 790 s
[db-test] Dropped disposable database mawall_test_20260929224515664_22a882c81a5e.
exit=0
```
Prova a ordem de aplicação das 7 pastas num banco limpo (inclusive o `CREATE INDEX CONCURRENTLY` fora de transação, por último) e as 163 constraints validadas no banco (`tenant-isolation.integration.spec.ts` faz parte das 139 suítes).

---

## 3. Verificações além dos gates

### 3.1 Congelamento — os hashes correspondem ao conteúdo ATUAL e ao HEAD
Script próprio `scratchpad/waves/verify-freeze-vs-head.mjs`: extrai cada bloco pelos marcadores no working tree (mesma regra dos specs: da linha seguinte ao `:start` até a anterior ao `:end`, CRLF→LF), compara o SHA-256 com a constante gravada nos dois specs E procura o corpo, byte a byte e uma única vez, no conteúdo de `git show HEAD:<arquivo>` (que não tem marcadores). Saída:
```
HASH-OK  HEAD-IDENTICAL   85 linhas  App.tsx [completePlacement]
HASH-OK  HEAD-IDENTICAL   95 linhas  App.tsx [sendFrozen]
HASH-OK  HEAD-IDENTICAL   27 linhas  App.tsx [recoverOrder]
HASH-OK  HEAD-IDENTICAL  238 linhas  App.tsx [submit]
HASH-OK  HEAD-IDENTICAL  108 linhas  public-order.service.ts [create:payment-intent]
HASH-OK  HEAD-IDENTICAL   33 linhas  public-order.service.ts [create:payment-reserve]
HASH-OK  HEAD-IDENTICAL   19 linhas  public-order.service.ts [reservarPrePagamento]
HASH-OK  HEAD-IDENTICAL   55 linhas  public-order.service.ts [emitirPixSeNecessario]
HASH-OK  HEAD-IDENTICAL  229 linhas  public-order.service.ts [cobrarCartaoSeNecessario]
HASH-OK  HEAD-IDENTICAL  223 linhas  payment-intent.ts [resolvePaymentIntent]
HASH-OK  HEAD-IDENTICAL   64 linhas  public-store.controller.ts [store:onlinePayment]
HASH-OK  HEAD-IDENTICAL   26 linhas  public-store.controller.ts [store:onDeliveryPayment]
HASH-OK  HEAD-IDENTICAL  808 linhas  restaurant-os/apps/menu/src/state/card-tokenization.ts
HASH-OK  HEAD-IDENTICAL  432 linhas  restaurant-os/apps/menu/src/state/online-payment.ts
HASH-OK  HEAD-IDENTICAL  885 linhas  restaurant-os/apps/menu/src/state/public-order-transaction.ts
HASH-OK  HEAD-IDENTICAL   49 linhas  restaurant-os/apps/menu/src/state/serial-poll.ts
HASH-OK  HEAD-IDENTICAL  197 linhas  restaurant-os/apps/menu/public/3ds.js
HASH-OK  HEAD-IDENTICAL   74 linhas  restaurant-os/apps/menu/public/3ds.html
HASH-OK  HEAD-IDENTICAL 1224 linhas  restaurant-os/apps/menu/serve.mjs
App.tsx numstat (add del): 21	3	restaurant-os/apps/menu/src/App.tsx
VERIFICADOR: tudo identico a HEAD e hashes batem
```
Os specs cobrem os blocos que o plano §4.4 nomeia: os 4 de `App.tsx`, `cobrarCartaoSeNecessario`, `emitirPixSeNecessario`, `reservarPrePagamento`, `resolvePaymentIntent`, o "card block" do `create()` (como DOIS blocos — deviação 2 da Wave 0, justificada: as ~280 linhas entre eles são admissão/escrita que a 1b/1c edita), e `onlinePayment`/`onDeliveryPayment` do `controller.store()`. Ambos os specs também falham se um marcador ficar sem constante (ou vice-versa), se um marcador estiver fora de comentário de linha, e (na loja) se `Math.round(performance.now() - openedAt.current)` sair de `submit`.

Os arquivos `state/card-form.ts`, `state/checkout-failure.ts`, `state/checkout-rules.ts`, `vite.config.ts`, `services/api/src/payments/**`, `store-account-gate.ts`, `online-*-policy.ts`, `dto/create-public-order.dto.ts`, `public-order-tracking.ts`, `public-order-expiry.service.ts` não estão hasheados (o plano §4.4 não os lista), mas o `git status` prova que nenhum foi tocado nesta wave.

### 3.2 Migrations
Estrutura conferida arquivo a arquivo (bytes / `\r` / BEGIN / COMMIT / lock_timeout / statement_timeout / NOT VALID / VALIDATE / CONCURRENTLY / CREATE TYPE):
```
20260929100000_loja_app_v5_vitrine        10071 CR=0 BEGIN=1 COMMIT=1 lock=1 stmt=1 NV=0 VAL=0 CONC=0 enum=0
20260929110000_vitrine_banners_e_stories   5216 CR=0 BEGIN=1 COMMIT=1 lock=1 stmt=1 NV=2 VAL=2 CONC=0 enum=0
20260929120000_conta_do_cliente           10459 CR=0 BEGIN=1 COMMIT=1 lock=1 stmt=1 NV=6 VAL=6 CONC=0 enum=0
20260929130000_avaliacao_do_pedido         3686 CR=0 BEGIN=1 COMMIT=1 lock=1 stmt=1 NV=2 VAL=2 CONC=0 enum=0
20260929140000_clube_de_pontos             7583 CR=0 BEGIN=1 COMMIT=1 lock=1 stmt=1 NV=4 VAL=4 CONC=0 enum=0
20260929150000_mesa_por_qr                 3323 CR=0 BEGIN=1 COMMIT=1 lock=1 stmt=1 NV=2 VAL=2 CONC=0 enum=0
20260929160000_indice_telefone_do_ticket   1284 CR=0 BEGIN=0 COMMIT=0 lock=1 stmt=1 NV=0 VAL=0 CONC=5 enum=0
```
Leitura do SQL: dependências respeitadas (`Product_tenantId_id_key` na pasta 1 antes da FK de `LoyaltyReward` na 5; `StoreCustomerAccount` na 3 antes das FKs de `Coupon`/`PublicOrderTicket` na mesma pasta e do razão na 5; `RestaurantTable(tenantId,branchId,id)` já era único); `IS NULL OR` em todo CHECK de coluna anulável; lápide do telefone só com `erasedAt`; `(tableId IS NULL) = (tableQrTokenHash IS NULL)`. Todos os cabeçalhos em pt-BR explicando o porquê.

### 3.3 Handoffs × realidade
Tudo que os dois handoffs afirmam sobre gates eu reproduzi com os mesmos números (682/9496 unit; 1069 menu; 789 recovery-contract; 20 casos do autoteste; 19 capacidades; 188/85/163; 48/123). O handoff da Wave 0 diz que `payment-rail-freeze.test.mjs` fica na RAIZ de `apps/menu` (não em `src/`, como o plano escreveu) porque só ali o script `test` o executa — confirmado: o `pnpm test` da loja roda `./*.test.mjs`, e o `check-frontend-contracts` também o executou.

---

## 4. Correções que apliquei (pequenas e inequívocas)

1. **`restaurant-os/docs/recuperacao-rpo-rto.md`: CRLF → LF.** O working tree tinha 472 `\r` (HEAD tem 0; o git avisava "CRLF will be replaced by LF the next time Git touches it"). `sed -i 's/\r$//'`. O diff real do arquivo continua sendo o da Wave 1a (8+/3−: "37 tabelas/72 colunas" → "48 tabelas/123 colunas" medidos). Nenhum gate depende disso, mas um arquivo CRLF no working tree é exatamente a armadilha que a casa já pagou (memória "CRLF quebra a catraca de bytes").

Nada mais precisou de correção. Não toquei em nenhum arquivo do trilho congelado.

---

## 5. O que fica em aberto (não é vermelho)

- **`../auditoria/loja-app-v5/`** (raiz do git, untracked, 7 `.md`, 517 KB): cópias idênticas dos relatórios de leitura `scratchpad/phase1/01…07`. Nenhum dos dois handoffs o lista como entregável; o plano §6 manda commitar só `docs/mockups/loja-app-v5/`. Decisão do orquestrador: commitar como documentação da campanha ou apagar — eu não apaguei.
- **`../pnpm-lock.yaml`** (raiz do git, untracked): não é nosso (o lock real é `restaurant-os/pnpm-lock.yaml`); deixado como a tarefa mandou.
- **Deriva pré-existente do `migrate diff`** (8 comandos, §2.16): fora do escopo, já sinalizada pela Wave 1a.
- **`git status` mostra `docs/mockups/loja-app-v5/` untracked** (6 arquivos, LF, pinados): o plano manda commitá-los nesta onda — cabe ao `git add` do orquestrador.
- **Aprovação escrita do dono** para D1 (teto de bytes) e D24 (allowlist) e a criação de `PUBLIC_CUSTOMER_LOGIN=false`/`PUBLIC_TABLE=false` nos 5 serviços da Railway ANTES do merge (W6): ambos os handoffs já registram; continua pendente e fora do que um gate local prova.
- `totalJs` medido (156 303 B) só passa graças ao teto D1 (o antigo era 155 648 B) — registrado pela Wave 0; nada a fazer agora.

## 6. Arquivos que EU criei/alterei
- Alterado: `restaurant-os/docs/recuperacao-rpo-rto.md` (só fim de linha, §4).
- Fora do repo (scratchpad): `waves/verify-freeze-vs-head.mjs`, `waves/run-integration.cmd`, `waves/verify-*.log`, este relatório.

---

## 7. Fixes after review (29/09/2026 — fixer da Wave 0 + 1a)

Aplicados os quatro achados MAJOR de `waves/wave0-1a-review.md` (M1–M4). Nada do trilho congelado foi tocado: `services/api/src/payments/**`, `store-account-gate.ts`, `online-*-policy.ts`, `public-order-expiry.service.ts`, `card-form.ts`, `checkout-failure.ts`, `checkout-rules.ts` continuam com `git status` limpo, e `payment-intent.ts` VOLTOU a ser byte-idêntico ao HEAD (os dois marcadores de bloco saíram porque o arquivo inteiro passou a ser hasheado). Toolchain Node v22.23.3; mesmas envs de banco/redis do §2. Nenhum `git add`/`commit`.

### 7.1 M1 — a prova do congelamento agora cobre o que o plano §4.1 congela

**Marcadores novos (só comentários `// [freeze:…]`, todos os blocos byte-idênticos ao HEAD — conferido por `scratchpad/waves/fix-m1-hashes.mjs`, log em `fix-m1-hashes.log`):**
- `public-order.service.ts`: `create:payment-retention` (9 linhas — `const retidoAtePagar = pagaAntes;` + validação do troco) e `create:payment-columns` (5 linhas — `paymentIntent`/`cashTenderedCents`/`cashChangeCents`/`paymentIntentNote` do ticket). Total no arquivo: 7 blocos.
- `dto/create-public-order.dto.ts`: `dto:card` (a classe `PublicOrderCardDto`, 144 linhas) e `dto:card-field` (o campo `card`, 11 linhas). Bloco e não arquivo porque a 1c acrescenta `fulfillment: 'TABLE'`/`tableToken` ao mesmo arquivo.
- `apps/menu/src/api.ts`: `api:payment-types` (227), `api:order-result` (37), `api:refusal-codes` (45), `api:place-and-track` (31), `api:seal-and-request-id` (58, até o fim do arquivo).
- `apps/menu/src/public-response-schemas.ts`: `schemas:paymentStatus` (13), `schemas:acao-exactKeys` (30).
- `apps/menu/vite.config.ts`: `vite:connect-sources` (24 — `connectSources()`), `vite:csp` (84 — `CARD_*_ORIGIN` + `buildCsp()`).
- `apps/menu/src/state/lazy-screens.ts`: `lazy:card-form` (33 — `CardPaymentForm` + `prefetchCardForm`); bloco porque a onda 2 acrescenta as telas novas ao mesmo arquivo.

**Specs reescritos:**
- `services/api/src/public-store/payment-rail-freeze.spec.ts` (23 testes): 11 blocos; `FROZEN_FILES` = `payment-intent.ts`, `store-account-gate.ts`, `online-card-policy.ts`, `online-pix-policy.ts`, `public-order-expiry.service.ts` inteiros; **manifesto de `services/api/src/payments/**`** (45 `*.ts` não-spec, lista ordenada `caminho<TAB>sha256`, um hash `fd8a730f…`); `FROZEN_IMPORTS` — cada símbolo congelado (`resolvePaymentIntent`, `publicCashChangeLimit`, `PaymentChargesService`, `RefundIntentService`, `hasPaymentAccountMismatch`, `PaymentAccountMismatchError`, `hasPaymentMethodUnresolved`, `PaymentMethodUnresolvedError` no service; `publicCashChangeLimit`, `podeOferecerCartao`, `resolveOnlineCardPolicy`, `podeOferecerPix`, `resolveOnlinePixMode`, `CARD_ONLINE_PROVIDER_REGISTRY`, `PIX_ONLINE_PROVIDER_REGISTRY`, `OPEN_STORE_ACCOUNT_GATE`, `StoreAccountGate` no controller) tem de vir de EXATAMENTE um import, o esperado, e não pode ser redeclarado no arquivo; 3 sentinelas literais de `create()` exatamente uma vez cada (`if (!scheduledFor && !querCartao && !retidoAtePagar) {`, `releasedToStoreAt: retidoAtePagar ? null : agora,`, `if (!retidoAtePagar) scheduleAfterCommit(notifyCreated);`) + `retidoAtePagar =` só uma vez; `lf` só `\r\n→\n` e asserção de ausência de `\r` solto em todo arquivo hasheado.
- `apps/menu/payment-rail-freeze.test.mjs` (6 testes): 14 blocos em 5 arquivos; `FROZEN_FILES` += `card-form.ts`, `checkout-failure.ts`, `checkout-rules.ts` (10 arquivos); `APP_FROZEN_IMPORTS` — 30 símbolos de `./api`, `./state/checkout-failure`, `./state/checkout-rules`, `./state/online-payment`, `./state/public-order-transaction`, `./state/serial-poll` com origem conferida e sem redeclaração local; mesma normalização de `\r`.
- `.gitattributes` (+15 linhas): pinos `text eol=lf` para os 11 arquivos novos hasheados + `restaurant-os/services/api/src/payments/**`. `git ls-files --eol` já dava `i/lf` em todos (102 arquivos em `payments/`), então o pino não renormaliza nada (`git status` de `payments/` continua limpo).

**Teste de mutação (script inline, backup e restauro `cmp` byte a byte):**
```
== MUTACAO 1: import redirecionado (API)  → Tests: 1 failed, 22 passed, 23 total
== MUTACAO 2: retidoAtePagar = false (API) → Tests: 1 failed, 22 passed, 23 total
== MUTACAO 3: import redirecionado (loja)  → not ok 3 - App.tsx importa cada simbolo congelado da origem congelada, e so dela
== restaurado? sim, byte a byte
```

### 7.2 M2 — chave de identidade (e tenantId/branchId) lidas da ÁRVORE

`scripts/check-public-store-isolation.mjs`: `firstLevelEntries()`/`containerEntries()`/`hasBranchKey()` substituem o `includes(...)` sobre o texto do container e o RegExp de palavra inteira. Contam: propriedades do primeiro nível (shorthand ou não), objetos dentro de `AND`, e o seletor de única composta (`tenantId_id: {…}`, `tenantId_branchId_date: {…}` — conjunção por definição). NÃO contam: `OR`, `NOT`, comentário, valor de string, `...spread`, container não literal. `createMany` lê `data` como lista literal (interseção das linhas) ou `.map((x) => ({…}))`. No modelo `Branch`, `id` com valor ESCALAR conta como filial; `id: { in: ids }` é lista de filiais e continua exigindo `TENANT_WIDE_ALLOWLIST` (coerente com as fixtures da onda 0 para `public-branches.service.ts`).

Ao aplicar a regra estrutural ao `tenantId`/`branchId`, o baseline NÃO ficou zero de primeira: 23 achados em 11 consultas legítimas, todas de três formas — seletor de única composta (7), `Branch` por `id` (5), `createMany` com `.map` (1). As três foram ensinadas ao gate como conjunções estruturais (não como texto), e o baseline voltou a **100 queries, 0 violações**. Autotestes: 20 → **32** (OR, NOT, comentário, valor, AND, única composta, `Branch` por id/lista, `createMany` `.map`/lista/linha sem escopo/opaco, container opaco). `scripts/tests/check-public-store-isolation.test.mjs` atualizado (>= 32 casos; a regex do fonte cobra `containerEntries` + `keys.has("tenantId")` + `identityKeys.some((key) => keys.has(key))` e recusa a volta de `containerText.includes(`).

```
[public-store] autoteste do gate: 32 casos OK (inclui a leitura cross-tenant que a versao anterior aprovava).
[public-store] 35 arquivos, 100 queries analisadas, 0 violacoes, 2 varredura(s) global(is) autorizada(s), 0 leitura(s) de tenant inteiro autorizada(s).
[public-store] OK — baseline zero mantido.
node --test scripts/tests/check-public-store-isolation.test.mjs → # tests 3 / # pass 3 / # fail 0
```

### 7.3 M3 — decisão (a): a contradição do login é cobrada só onde a rota existe

`services/api/src/config/release-capabilities.ts`: export novo `servesAnonymousRoutes(values)` — `false` para `FLEET_PROCESS_ROLE ∈ {critical, outbound, analytics, kafka}`, `true` para `api`, ausente, vazio ou desconhecido (fail-closed no papel). `releaseCapabilityIssues` emite `PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED` só quando `servesAnonymousRoutes`; a RESOLUÇÃO continua fail-closed em todo papel (worker sem captcha resolve `false`); `PUBLIC_STOREFRONT_REQUIRED` continua cobrado em todos. O arquivo continua sem `import` (ensaio em `vm`). Provas: matriz papel × pré-requisitos em `release-capabilities.spec.ts` (9 papéis × com/sem captcha); api/worker/consumer com `PUBLIC_CUSTOMER_LOGIN=true` sem captcha em `production-deploy-preflight.spec.ts`. Registrado no `$comment` de `deploy/railway/capability-inventory.json` e no handoff 1a (§4.5 e §4.8: no W6 as cinco envs de pré-requisito vão SÓ para a API).

```
jest src/config/release-capabilities src/config/production-deploy-preflight src/data-retention/retention-policy
Test Suites: 3 passed, 3 total
Tests:       2 todo, 160 passed, 162 total
node ./scripts/check-release-capability-inventory.mjs → [capacidade] OK — 19 capacidades declaradas nos 5 servicos
pnpm check:deploy-contract → Railway deploy contract passed
```

### 7.4 M4 — os três executores LGPD ganharam dono e trava

`retention-policy.ts`: `PersonalDataModelDeclaration.executor?: { module, symbol }` (módulo relativo a `services/api/src/`); `StoreCustomerAccount` → `public-store/customer/store-customer-account.service.ts#anonymizeInactiveAccounts` (B2 — inclui a revogação das sessões); `StoreOrderReview` → `public-store/reviews/store-order-review.service.ts#redactExpiredComments` (B3, dono do `reviews/**` por §6 — desvio do texto do achado, que dizia "B2"). `retention-policy.spec.ts`: `EXECUTORES_PENDENTES` (2 entradas com onda, dono, job e spec) + teste que lê o disco — módulo ausente exige pendência nomeada; módulo presente exige o símbolo DECLARADO (método/função, não comentário) E a pendência fora da lista; + 2 `it.todo` nomeados. Plano `09-plan-v1.md` §6 B2/B3 (executores obrigatórios com job, comportamento e spec) e §8 itens 15a/15b; `docs/lgpd-inventario-dados-pessoais.md` ganhou uma linha por modelo dizendo que o executor AINDA NÃO EXISTE em 29/09 e quem o escreve.

### 7.5 Gates re-executados (comando → tail)

| Gate | Resultado |
|---|---|
| `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze` | `Tests: 23 passed, 23 total` (0,84 s) |
| `cd apps/menu && node --test ./payment-rail-freeze.test.mjs` | `# tests 6 / # pass 6 / # fail 0` |
| `node scripts/check-public-store-isolation.mjs --selftest` / `pnpm check:public-store-isolation` / `node --test scripts/tests/check-public-store-isolation.test.mjs` | 32 casos OK / 100 queries, 0 violações / 3 pass (§7.2) |
| `pnpm --filter api typecheck` | `tsc --noEmit -p tsconfig.build.json` exit 0, 33,5 s |
| `pnpm --filter api test` (suíte unitária COMPLETA, log `scratchpad/waves/fix-api-unit.log`) | `Test Suites: 682 passed, 682 total` / `Tests: 2 todo, 9513 passed, 9515 total` / `Time: 302.409 s` / exit 0 (eram 9496 — +17 testes das fixes, +2 todo) |
| `pnpm --filter @restaurant-os/menu typecheck` | exit 0, 7,0 s |
| `pnpm --filter @restaurant-os/menu test` | `# tests 1071 / # pass 1071 / # fail 0` (31,5 s; eram 1069 — +2 do teste de congelamento) |
| `node ./scripts/check-frontend-contracts.mjs --app=menu` | `✓ built in 10.42s`, `✓ built in 7.18s`, ok 62–67 (congelamento), ok 68 (budgets), exit 0, 58,7 s |
| `pnpm check:recovery-contract` | `# tests 789 / # pass 789 / # fail 0` (46,5 s) |
| `pnpm check:tenant-isolation` | `OK: 188 models classified, 85 critical relations composite, 163 constraints validated by migration.` |
| `pnpm check:tenant-query-scoping` | `2585 queries … OK — nenhuma query nova sem tenantId.` |
| `pnpm check:recovery-coverage` | `VEREDITO: prontidao de recuperacao em dia.` |
| `node ./scripts/check-frontend-secret-exposure.mjs` | `PASS frontend secret exposure` |

Fim de linha: 0 `\r` em todos os 19 arquivos que toquei. Não re-executei `test:integration` (11 min; nenhuma migration, schema ou serviço de banco mudou — só specs, gate, preflight e comentários/marcadores) nem `@restaurant-os/web typecheck` (apps/web intocado).

### 7.6 Arquivos criados/alterados pelo fixer
`.gitattributes`; `restaurant-os/apps/menu/{payment-rail-freeze.test.mjs, src/api.ts, src/public-response-schemas.ts, vite.config.ts, src/state/lazy-screens.ts}`; `restaurant-os/services/api/src/public-store/{payment-rail-freeze.spec.ts, public-order.service.ts, payment-intent.ts (marcadores REMOVIDOS → igual ao HEAD), dto/create-public-order.dto.ts}`; `restaurant-os/scripts/check-public-store-isolation.mjs`; `restaurant-os/scripts/tests/check-public-store-isolation.test.mjs`; `restaurant-os/services/api/src/config/{release-capabilities.ts, release-capabilities.spec.ts, production-deploy-preflight.spec.ts}`; `restaurant-os/deploy/railway/capability-inventory.json`; `restaurant-os/services/api/src/data-retention/{retention-policy.ts, retention-policy.spec.ts}`; `restaurant-os/docs/lgpd-inventario-dados-pessoais.md`. Fora do repo: `scratchpad/phase1/09-plan-v1.md` (§6 B2/B3, §8 15a/15b), `scratchpad/waves/wave1a-handoff.md` (§4.5, §4.8), `scratchpad/waves/fix-m1-markers.mjs`, `fix-m1-hashes.mjs`, `fix-m1-hashes.log`, `fix-api-unit.log`, esta seção.

### 7.7 Em aberto (não é vermelho)
- Menores 1–10 da revisão não foram tratados aqui (fora da tarefa): sessões no offboarding, FK de `preferredBranchId`, `SET LOCAL` na migration CONCURRENTLY, índice de 63 chars, `full-capability-sandbox.json` com `PUBLIC_CUSTOMER_LOGIN=true` sem adaptador de mensageria (vai parar em `PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED` no `release:verify` do perfil full — a decisão M3 não muda isso, porque a bateria roda com o papel `api`), `auditoria/` e `pnpm-lock.yaml` na raiz do git.
- Os dois `it.todo` e as duas entradas de `EXECUTORES_PENDENTES` são dívida NOMEADA da 1b (B2 e B3); a B2/B3 que criar o módulo sem o símbolo, ou com o símbolo sem tirar a pendência, fica vermelha em `retention-policy.spec.ts`.
