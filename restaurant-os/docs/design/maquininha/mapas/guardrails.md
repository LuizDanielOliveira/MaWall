# Mapa das guardas que a maquininha com tela (Point Smart/Pro pela API de Orders) vai tocar

Lido em 15/10/2026, só leitura, no worktree `C:\Users\Luiz\Documents\GitHub\MaWall\.claude\worktrees\plano-fiscal\restaurant-os`
(ramo `feat/nota-fiscal-maquininha`, HEAD `ae74ffc3`). Caminhos abaixo são relativos a `restaurant-os/`.
"NÃO MEDIDO" = não conferi lendo o código ou rodando; não afirmar sem medir.

Molde vivo de "mudança de dinheiro completa": os commits `891d09d2` (API da Point Mini) e `ae74ffc3` (tela).
`git show --stat 891d09d2` lista exatamente o que uma rota de dinheiro nova toca: migração, schema, contrato de
isolamento, 3 inventários, money-command-scopes, prova de integração registrada em `test/jest-integration.json`.

---

## 0. Comandos base (todos lidos nos `package.json` / scripts)

| O quê | Comando |
| --- | --- |
| Unitário da API, 1 arquivo | `pnpm --filter api exec jest --config ./test/jest-unit.json src/<caminho>.spec.ts` (o `jest-unit.json` carrega `test/unit-env.ts`; o `jest` do package.json não) |
| Unitário da API inteiro | `pnpm --filter api test:unit` |
| Regerar inventário de autoridade (ajudante, não atualiza sozinho) | `cd services/api; $env:ROUTE_AUTHORITY_INVENTORY_PRINT="1"; $env:ROUTE_AUTHORITY_INVENTORY_FILE="<tmp>.txt"; pnpm exec jest --config ./test/jest-unit.json src/auth/route-authority-inventory` (`route-authority-inventory.spec.ts:156-166, 1156-1180`; repor os comentários intercalados à mão) |
| Integração com Postgres real | `$env:TEST_DATABASE_URL="postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os"; pnpm --filter api test:integration --runTestsByPath src/payments/<x>.integration.spec.ts` (credenciais de `docker-compose.yml:7-11`; runner `test/run-db-suite.mjs` cria banco descartável e recusa host não local; sem a variável o gate PULA a etapa calado, `gate-local.mjs:1463-1477`) |
| Spec novo registrado? | `pnpm check:integration-registration` (lista manual `services/api/test/jest-integration.json`; roda também no `pretest:db-suite`) |
| Testes de scripts (escopo, perfil, migração, evidência) | `node --test scripts/tests/<arquivo>.test.mjs` (gate: `node --test scripts/tests/*.test.mjs`, `gate-local.mjs:1255-1259`) |
| Web, 1 teste | `cd apps/web; node --test src/lib/<arquivo>.test.mjs` (o harness exige jsdom; `TEST_DOM_PATH` opcional) |
| Web inteiro | `pnpm --filter web test` (= `node --test --test-concurrency=2 ./src/lib/*.test.mjs`) |
| Isolamento / escopo de tenant | `node scripts/check-tenant-isolation.mjs` · `node scripts/check-tenant-query-scoping.mjs` |
| Paredes ↔ blockers | `node scripts/check-wall-blocker-registry.mjs` |
| Inventário de capacidades por serviço Railway | `node scripts/check-release-capability-inventory.mjs` |
| Goldens de provedor | `node services/api/scripts/check-provider-goldens.mjs` (`--write` regrava o manifesto) |
| Catracas do front | `pnpm check:web:i18n` · `pnpm check:web:tokens` · `pnpm check:web:design` · `pnpm check:web:a11y` · `pnpm check:web:bundle` |
| Program Truth (blockers.md é PROJEÇÃO) | editar `docs/program/program-truth.source.json` → `pnpm project:program-truth` → `pnpm check:program-truth` |
| Gate inteiro | `pnpm gate:local` (~45 min, nada em paralelo; com banco só com `TEST_DATABASE_URL`) |

---

## 1. Rotas

### 1.1 Inventário de autoridade (papel × rota, conjunto inteiro)
- `services/api/src/auth/route-authority-inventory.spec.ts:168` (lista congelada), teste de igualdade `:1153-1184`.
- Linhas da maquininha hoje: `:474-475` (GET card-machine), `:200` (DELETE terminals), `:486` (GET terminals),
  `:902-908` (POST card-machine-payments, terminal-charges, terminal/cancel, terminal/refresh), `:917-920`
  (terminals activate/discover/pair, webhook MP `PUBLIC`).
- Invariantes que valem para rota nova: permissão no catálogo RBAC (`:1264-1282`), `PermissionGuard` presente
  (`:1186-1199`), rota pública sem permissão (`:1284-1294`), `/platform` sob `SuperAdminGuard` (`:1235-1246`),
  rota autenticada sem permissão só em `AUTHENTICATED_ONLY` (`:1201-1216`).
- As rotas de cobrança NÃO têm `ReleaseCapabilityGuard`: a parede é checada à mão (`payments.controller.ts:407-414`
  no `executePrecondition`; `payment-terminals.controller.ts:88-93` `exigirTrilhoLigado` → 404).
- Matriz negativa por papel cobre só `create`/`refund` do `PaymentsController` (`auth/role-negative-authority.spec.ts:141-150`); a cobrança na maquininha não está nela (opcional acrescentar).

### 1.2 Inventário de idempotência HTTP (contagens + sha)
- `services/api/src/domain-events/http-idempotency-route-inventory.spec.ts`:
  - `EXPECTED_UNSAFE_INVENTORY` = total **366** (`:509`), required **300** (`:550`), explicitSkip **66** (`:551`),
    legacy **0** (`:552`), sha256 `023f40fb…07a4` (`:553`). O sha é sobre `rota|controller|handler|política` de
    TODA rota insegura (`:921-943`): mudar nome de handler, escopo, `execution` ou `receiptVersion` muda o sha.
  - `APPROVED_EXPLICIT_SKIPS` (`:556-690`): poll/cancel da maquininha = `PROVIDER_CONVERGENCE` (`:595, :604`),
    `terminals/discover` = `READ_ONLY_POST` (`:610`), webhook MP = `SIGNED_CALLBACK` (`:613`). Justificativa ≥24
    caracteres e sem "Compatibilidade legada" (`:910-918`).
  - `CRITICAL_COMMAND_ROUTES` (`:706-849`): toda rota `execution: 'domain'`; maquininha `:761-762`, Point Mini `:767-768`.
  - Um escopo por rota (só o par do chat compartilha, `:1019-1039`).
  - Controllers com recibo obrigatório em toda mutação: `MANDATED_OPERATIONAL_CONTROLLERS` (`:851-861`,
    inclui `BillsController` e `CashRegistersController`, não `PaymentsController`).
- Interceptor: `execution: 'http'` embrulha o handler INTEIRO em `runTransactional` (`http-idempotency.interceptor.ts:116-139`);
  `domain` deixa o controller abrir o kernel (`runCriticalBranchCommand`).
- Doc de fronteira: `docs/http-idempotency-boundary.md`.

### 1.3 Prova de comando financeiro (KERNEL_OWNED)
- `services/api/src/domain-events/financial-http-command-proof.spec.ts`:
  - Superfície de dinheiro = `MONEY_SURFACE_CONTROLLERS` (`:40-45`): `BillsController`, `CashRegistersController`,
    `PagSeguroWebhookController`, `PaymentsController`. **`MercadoPagoWebhookController` e `PaymentTerminalsController`
    estão FORA** — um tópico `order` no webhook do MP escapa desta prova hoje.
  - Tiers: `KERNEL_OWNED_MONEY_ROUTES` (`:64-157`; terminal-charges `:135-141` → prova
    `payments/terminal-charge-lifecycle.integration.spec.ts`), `INTERCEPTOR_OWNED_MONEY_ROUTES` (`:170-210`),
    `KERNEL_SKIPPED_MONEY_ROUTES` (`:218-248`).
  - Exigências da prova de cada KERNEL_OWNED (`:338-415`): arquivo `*.integration.spec.ts` existente E registrado em
    `test/jest-integration.json`; o texto contém `new <Controller>(`, `.<handler>(`, `new <Service>(`,
    `new IdempotencyService(`, `branch:${`, o escopo literal e `idempotencyKey.find`.
  - Rota que migra de `http` para `domain` derruba o teste até ter prova pela rota (`:307-317`).

### 1.4 money-command-scopes
- `services/api/src/domain-events/money-command-scopes.ts:17-118` (lista única); `createTerminalCharge`
  = `payment.terminal-charge.create` (`:39`), `registerCardMachinePayment` (`:52`).
- Consumidor que importa: guarda de RETENÇÃO `data-retention/retention-policy.ts:18, :571` via
  `moneyCommandScopeSqlGuard` (`money-command-scopes.ts:136-153`, recusa `%`/`_` no nome). Teste:
  `data-retention/retention-policy.spec.ts:223-245`. Escopo novo de dinheiro sem entrar aqui = journal apagado pela retenção.
- Formato do escopo: `/^[a-z][a-z0-9.-]{2,119}$/` (`require-idempotency.decorator.ts:28`); o kernel grava
  `branch:<filial>:<escopo>`.

### 1.5 @PublicRoute(motivo) para webhook
- Decorator: motivo ≥12 caracteres (`auth/decorators/public-route.decorator.ts:17-27`).
- Contrato da fronteira pública: `auth/route-authentication-contract.spec.ts` — lista `EXPECTED_PUBLIC_ROUTES`
  (`:52-368`, webhook MP `:96-103`), igualdade de conjunto (`:443-450`), motivo ≥40 (`:452-456`), POST público
  precisa citar defesa por regex `assinatura|token|chave|challengeToken|refresh|isca|teto de|uso unico|re-consulta`
  (`:458-473`).
- Webhook MP atual (`payments/mercadopago-webhook.controller.ts`): `@PublicRoute` `:90-96`, `@NonCookieMutation('provider-callback')`
  `:98`, 404 sem `MERCADOPAGO_WEBHOOK_SECRET` (`:133`), HMAC antes de tudo (`:168-183`), `data.id` lido da QUERY
  porque o manifesto é montado sobre ela (`:81-86`), chargebacks `:208-230`, **todo tópico que não é `payment` volta
  200 sem fazer nada (`:232`)**, `RETRY` → 503 para o provedor reenviar (`:237-249`).

### 1.6 Throttle
- Webhook MP: `@Throttle 120/60s` + `@RateLimitFailClosed()` (`mercadopago-webhook.controller.ts:109-110`).
- Candidatos da Point Mini 30/min (`payments.controller.ts:256`); estorno morto 5/min (`:563, :585`).
- Spec de política de falha cobre só o callback do PagBank (`rate-limit/rate-limit-failure-policy.spec.ts:85-87`);
  webhook MP e rota nova não são cobrados.
- Teto global: comentário "100 req/min por IP" (`app.module.ts:87`); valor efetivo do `RedisThrottlerOptionsFactory`
  NÃO MEDIDO. Poll de 3 s por tela atrás de um IP só (NAT da loja) pode bater nesse teto.

---

## 2. Modelos e migrações

### 2.1 Contrato de isolamento por tenant
- `services/api/prisma/tenant-isolation.contract.json` (versão 17; chaves `scopeClasses`, `inheritedScopes`,
  `criticalRelations` 105, `requiredValidatedConstraints` 204, `acceptedDebt` 3).
- Checador `scripts/check-tenant-isolation.mjs`: todo model classificado (`:65-84`); `branchRequired` exige
  `tenantId`/`branchId` não nulos e índice começando por `[tenantId, branchId]` (`:100-104, :299-306`); cada
  `criticalRelations` confere fields/references/candidate key e exige a constraint em `requiredValidatedConstraints`
  (`:164-205`); cada constraint exigida precisa de `ADD CONSTRAINT "<nome>"` E `VALIDATE CONSTRAINT "<nome>"`
  depois, sem `DROP` posterior, no histórico de migrações (`:233-273`); proíbe `new PrismaClient(` fora do PrismaService (`:207-217`).
- Se a versão do contrato precisa subir a cada mudança: NÃO MEDIDO (o checador não lê `version`).
- Runtime: `scripts/check-tenant-query-scoping.mjs` — query Prisma sobre model escopado sem `tenantId` no argumento
  reprova (catraca `scripts/baselines/tenant-query-scoping.json`).
- Molde: `prisma/migrations/20261015140000_card_machine_receipt/migration.sql` (FKs compostas, CHECK de forma,
  três `VALIDATE` explícitos no fim).

### 2.2 Classificador do corpus de migrações
- `scripts/tests/migration-corpus.test.mjs`: nenhum comando cai em `desconhecido` (`:51-69`); todo plano é
  REVERSÍVEL/IRREVERSÍVEL (`:71-86`); o down de migração executável derruba TODA coluna — conta `ADD COLUMN` no
  **texto bruto**, comentário incluso (`forwardSql: sql`, `scripts/lib/migration-rollback.mjs:668`; teste `:117-144`);
  sem ALTER TABLE multi-ação inteiro (`:146-161`). Regra nova de SQL → `scripts/lib/migration-rollback.mjs`.

### 2.3 Nunca editar migração antiga
- `scripts/lib/release-runner.mjs:331-346`: `git diff --name-status --diff-filter=DMR base..head -- <migrations>` →
  "migration historica alterada, removida ou renomeada" reprova antes de inspecionar conteúdo (usado por
  `release:preflight`, `scripts/lib/release-preflight.mjs:193`). Pasta NOVA sempre.

### 2.4 Política de migração do candidato beta (exceções por SHA)
- `migrationPolicyFindings` (`scripts/lib/release-candidate.mjs:3680-3719`): bloqueia `alter-column-type`,
  **`alter-type-add-value`** (valor novo de enum), `do-block`, `drop-*`, `function-or-procedure`, `rename`,
  `desconhecido` e `data-write` (`:3822-3842`). Passa só com entrada em `REVIEWED_BETA_MIGRATION_EXCEPTIONS`
  (`:419+`) com `path` + `rule` + `statementSha256` + `migrationSha256` (sha com CRLF normalizado).
- As três exceções da maquininha (`:641-672`, migração `20260826160000_maquininha_pareada_por_filial`, valores
  `TERMINAL`, `CARD_TERMINAL_CREDIT`, `CARD_TERMINAL_DEBIT`) têm como RAZÃO escrita "hard-off desde a introdução;
  sem linha produtiva". O teste `scripts/tests/migration-review-local.test.mjs:1040-1065` afirma
  `resolveReleaseCapabilities({NODE_ENV:'production', TERMINAL_PAYMENTS: 'true'|'false'}).TERMINAL_PAYMENTS === false`;
  a mutação de `:80-83` prende o arquivo inteiro. Evidência: `docs/releases/evidence/migration-terminal-enum-review-2026-09-23.md`,
  `scripts/drill-migration-review-local.mjs:1509`.
- Consequência de desenho: estado novo da order (`action_required`, `expired`…) como valor de enum de
  `PaymentChargeStatus` = `alter-type-add-value` = finding bloqueante. Preferir TEXT com CHECK (o próprio
  `CardMachineReceipt.cardType` já explica isso em `prisma/schema.prisma:5079-5081`).

### 2.5 LGPD em coluna nova
- `data-retention/retention-policy.spec.ts:587-645`: coluna String/Json/… em model NÃO declarado com radical
  `phone|email|cpf|cnpj|birth|postal|latitude|longitude|address|document|taxid` reprova. Um `acquirerCnpj`/`acquirerTaxId`
  cai aqui → precisa de exceção com motivo, ou (melhor) derivar o CNPJ da credenciadora do provedor na hora da nota, sem coluna.

---

## 3. Caixa e D+1

### 3.1 Fechamento e conferência
- `cash-registers/cash-registers.service.ts:52-94`: `reconciliationMethods` = CASH, CREDIT_MACHINE, DEBIT_MACHINE,
  PIX_EXTERNAL, VOUCHER. `CARD_TERMINAL_*` aparece no RESUMO e fica FORA da gaveta e da conferência — escolha
  escrita (`:72-86`) e presa por `cash-registers.service.spec.ts:575-635`.
- A Point Mini (vínculo) registra `CREDIT_MACHINE`/`DEBIT_MACHINE` (`payments/card-machine-payments.service.ts:83-90`),
  portanto ENTRA na conferência. Point Smart integrada vai como `CARD_TERMINAL_*` (`payment-charges.service.ts:149-157`)
  e NÃO entra. Mesma maquininha de cartão, dois lugares no fechamento: decisão a escrever (M4).
- Consumidores `Record<PaymentMethod,…>` que o compilador obriga a decidir: `bills/bill-payment-authority.ts:43, :68-69`,
  `bills/bills.service.ts:110`, `cash-registers.service.ts:1176`, `printing/escpos-documents.ts:283-285`,
  `reports/reports.service.ts:65-66, :1664-1665`, `delivery/door-payment.ts:338`.
- Porta humana: `bills.service.ts:1462-1503` recusa `CARD_TERMINAL_*` manual com 409 quando `TERMINAL_PAYMENTS` é false
  (`:1492-1502`); com o trilho ligado é por ali que entra o pagamento "perdido" (spec `bills.service.spec.ts:1559-1615`).
- Trava de cobrança viva: registro manual com cobrança `PENDING|PAID|DISPUTED` no mesmo alvo → 409 `PIX_CHARGE_ACTIVE`,
  exceto com a chave derivada `payment-charge:{id}` (`bills.service.ts:1709-1742`).

### 3.2 D+1 (relatório de liberações do Mercado Pago)
- Casador `payments/settlement/settlement-matcher.ts`: chave `SOURCE_ID` = `PaymentCharge.providerChargeId` (`:13, :340-355`);
  a 2ª linha de pagamento com o mesmo `SOURCE_ID` vira `AMOUNT_MISMATCH`/`UNMATCHED_NO_CHARGE` com `DUPLICATE_RELEASE`
  (`:438-456`) — exatamente o caso do crédito parcelado liberado por parcela; liberação esperada = `settlementDate ?? paidAt` (`:597-601`).
- O serviço carrega SÓ `PaymentCharge` (`payments/settlement/payment-settlement.service.ts:681-716`): o cartão da
  Point Mini (`CardMachineReceipt`) não é lido e cai em `UNMATCHED_NO_CHARGE`.
- Testes: `settlement-matcher.spec.ts`, `payment-settlement.service.spec.ts`, `payment-settlement-import.integration.spec.ts`;
  CSVs golden em `services/api/test/fixtures/providers/mercadopago/` (manifesto sha256 → `check-provider-goldens.mjs --write`).

---

## 4. Nota fiscal (onde o montador lê pagamento)

- Montador puro `services/api/src/integrations/fiscal/nfce-2026-payload.ts`: `FiscalPaymentMethod` = CASH|DEBIT|CREDIT|PIX|VOUCHER|OTHER
  (`:51-52`), `FiscalSalePayment = { method, amountCents }` (`:54-57`), `PAYMENT_CODE` tPag 01/03/04/05/17/99 (`:68-75`),
  saída `pagamentos: [{ forma, valor }]` (`:203-206`). **Não há grupo de cartão** (tpIntegra, CNPJ, tBand, cAut),
  não há mapa `PaymentMethod → FiscalPaymentMethod`, e o montador não tem chamador em código de produção (só o spec).
  Formato é o da Nuvem Fiscal (encerrada, fatos-externos E1); o emissor default é `DisabledFiscalEmitter`
  (`regulated-fiscal-emitter.ts:33-53`).
- Onde os dados do grupo de cartão estão HOJE:

| Campo NFC-e | Point Smart integrada (`PaymentCharge`, rail TERMINAL) | Point Mini (`CardMachineReceipt`) | Registro manual (`ExternalPaymentRecord`) | Pix online |
| --- | --- | --- | --- | --- |
| tPag | `CARD_TERMINAL_DEBIT/CREDIT` | `DEBIT/CREDIT_MACHINE` | método | `PIX_ONLINE` |
| tpIntegra | 1 (integrado) — a confirmar com o contador | 2 (não integrado) — a confirmar | 2 | — (Pix dinâmico usa cAut=endToEndId, E4) |
| CNPJ credenciadora | não guardado (MP 10.573.521/0001-91 é constante do provedor) | não guardado | não | não |
| tBand | `cardBrand` texto livre do provedor (`schema.prisma`, model PaymentCharge) — precisa de mapa para o código tBand | `cardBrand` | não | — |
| cAut | `authorizationCode` (PaymentCharge; lido em `mercadopago-point.client.ts:345`) | `authorizationCode` (`card-machine-payments`, `mercadopago-card-machine.client.ts:150`) | não | **endToEndId não guardado em lugar nenhum** |
| NSU | **não guardado em lugar nenhum** | não | não | — |

- Ligação pagamento → cobrança: `ExternalPaymentRecord` NÃO tem FK para `PaymentCharge`; o elo é o journal com a
  chave derivada `payment-charge:{id}` (`payment-charges.service.ts:5029, :5614`; `bills.service.ts:1732`). O
  comprovante da Mini é relação direta (`ExternalPaymentRecord.cardMachineReceipt`). M5 precisa de um caminho
  direto pagamento → dados do cartão para o montador.

---

## 5. Parede `BLK_TEF_001_NOT_CERTIFIED` / `TERMINAL_PAYMENTS`

### 5.1 Os pontos amarrados (todos lidos)
Código de produção:
1. `services/api/src/config/release-capabilities.ts:24` (catálogo), `:305-315` (entrada na `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`),
   `:682` (resolve sem cascata), `:724-729` (produção força false), `:836-841` (preflight emite o código).
2. `payments/payments.controller.ts:407-414` (precondição antes do journal; replay COMPLETED pula).
3. `payments/payment-terminals.controller.ts:88-93` (404 em discover/pair/activate; panel/unpair abertos).
4. `bills/bills.service.ts:1492-1502` (porta humana `CARD_TERMINAL_*`).
5. Web: `apps/web/src/lib/point-terminal.js:38-43` (`canOfferTerminalCharge` exige `releaseCapabilities.TERMINAL_PAYMENTS === true`),
   `apps/web/src/lib/effective-feature-flags.js:31, :85`, `components/settings/PointTerminalPanel.tsx:128-145`,
   `waiter/routes/WaiterCheckout.tsx:407`. A fonte é `GET /feature-flags/effective`, que devolve capacidades GLOBAIS
   (`feature-flags/feature-flags.service.ts:131`).
Testes que usam a maquininha como "a última parede de dinheiro de pé":
6. `config/release-capabilities.spec.ts:57-66, :559-601, :653-663, :701-721, :745, :835-866`.
7. `config/production-deploy-preflight.spec.ts:49, :598-620, :870-890` (o comentário de `:879-887` manda TROCAR o alvo, não apagar a linha).
8. `config/rel-sha-001-release-identity.spec.ts:161-177, :492`.
9. `payments/payment-terminals.release-wall.spec.ts` (inteiro, 122 linhas).
10. `bills/bills.service.spec.ts:1559-1615`.
11. `scripts/tests/migration-review-local.test.mjs:80-83, :1040-1065` + exceções `scripts/lib/release-candidate.mjs:641-672`
    (razão "hard-off") + `scripts/drill-migration-review-local.mjs:1509`.
Perfil, escopo e evidência:
12. `scripts/lib/release-candidate.mjs:265` (`BETA_PROFILE.TERMINAL_PAYMENTS: "false"`), `:366` (sandbox integral "true"),
    `BETA_PROFILE_CANARY_REVERSIBLE` `:181-192` (a maquininha NÃO está; freio só existe para chave que o perfil declara "true").
13. `docs/releases/rel-00-beta-candidate.json:30`, `docs/releases/rel-01-rehearsal.template.json:14`, `docs/releases/full-capability-sandbox.json:14`.
14. `scripts/tests/release-candidate.test.mjs:1245-1248`, `scripts/tests/release-rehearsal.test.mjs:99-110, :219-222`.
15. Escopo W1 `docs/releases/release-scope-w1.json:50-56` (capacidade OUT), `:237` (`TEF_ENABLED` = sitef, `env.schema.ts:1746-1749`, não governa a Point),
    `:262` (adapter tef OUT), `:367-371` (parede), `:440-444` (BLK-HARDWARE-LAB-001 também usa `WALL_CODE:BLK_TEF_001_NOT_CERTIFIED`), `:533` (G6.outOfScopeWalls);
    `scripts/tests/release-scope.test.mjs:170-206`; `WALL_CODE:` precisa existir no código (`scripts/lib/release-scope.mjs:441-442`).
16. `scripts/check-wall-blocker-registry.mjs:61` (par código ↔ blocker; entrada morta reprova `:175-184`).
17. Program Truth `docs/program/program-truth.source.json:1642` → projeção `docs/program/blockers.md:848-857, :1180-1190`.
18. Evidência de pagamento `scripts/lib/payment-live-evidence.mjs:26-38` (perfil `online-with-point` derivado de
    `betaProfile.TERMINAL_PAYMENTS`), casos Point só `point-pagamento`/`point-cancelamento` (`:168-180`), recusa Point fora do perfil
    (`:529-532`), intenções distintas (`:839-848`); testes `scripts/tests/payment-live-evidence.test.mjs:517, :683-707`.
19. Docs/env: `services/api/.env.example:265-277`, `docs/runbooks/mercadopago-go.md:46-56`, `deploy/railway/RELEASE_TRIGGER.md:120`,
    `deploy/railway/capability-inventory.json` (a chave já existe nos 5 serviços: `:62, :88, :114, :140, :166`).

### 5.2 Molde do iFood (liberação por loja) — lido
- Intenção global fora da parede: `IFOOD_ORDERS_ENABLED` NÃO está em `BETA_BLOCKED_CONDITIONAL_CAPABILITIES`
  (`release-capabilities.ts:241-242` só tem `IFOOD_ENABLED`/`INTEGRATION_WRITES_ENABLED`); perfil "true" com freio "false"
  (`release-candidate.mjs:186, :318`).
- Trava por loja: model `IntegrationProductionGrant` (`schema.prisma:6913-6940`: evidências, `reason`, `grantedBy`,
  `expiresAt`, `revokedAt`), emitido/revogado por super-admin + StepUp (`integrations/integrations-platform.controller.ts:51, :106, :131`;
  inventário `route-authority-inventory.spec.ts:502, :939-940`), guard `integrations/ifood-orders-scope.guard.ts` (em produção
  exige grant; fora de produção passa), checagem no job (`background-jobs/background-job.processor.ts:515`),
  preflight exige chave do grant (`config/production-deploy-preflight.ts:80-95`), alertas de vencimento
  (`integrations/ifood-production-grant-expiry.ts`, `CHANNEL_GRANT_EXPIRING/EXPIRED`), migração com função =
  exceção revisada (`release-candidate.mjs`, `20260923150000_ifood_orders_production_grants`).
- Escopo: capacidade OUT com perfil "true" só vale com trava `PRODUCTION_GRANT:` ou `RUNTIME_PREREQUISITE:`
  (`scripts/lib/release-scope.mjs:521-536`); `productionGrants.<Model>.maxActive` (`release-scope-w1.json:217-223`)
  contado pela leitura de produção (`scripts/sessao-local-go.mjs:2412, :2444`; `release-scope.mjs:1810-1811`).
  Prefixos aceitos também incluem `TENANT_FLAG:` (`release-scope.mjs:185-195`).

### 5.3 O que mudar para liberar por filial — duas saídas (decisão)
**A. Tirar a parede da `TERMINAL_PAYMENTS` + grant por filial.** Remover `:315`; acrescentar grant (tabela nova, rotas
`/platform` com SuperAdmin+StepUp, guard nos 4 pontos de código 2-5, preflight da chave, alerta de vencimento); `BETA_PROFILE`
"true" + freio "false" em `BETA_PROFILE_CANARY_REVERSIBLE`; `rel-00-beta-candidate.json:30`; escopo com
`PRODUCTION_GRANT:<Model>` e `productionGrants`; tirar o par em `check-wall-blocker-registry.mjs:61` e o `WALL_CODE` de
`release-scope-w1.json:53, :370, :443`; reescrever os testes 6-11 TROCANDO o alvo "parede de dinheiro" (sobra
`IFOOD_ENABLED`, que não é dinheiro); re-revisar as 3 exceções de enum (a razão escrita deixa de ser verdade);
`payment-live-evidence` vira `online-with-point` e precisa de casos novos (queda, retomada, liquidação, estorno).
**B. Chave nova para o trilho de Orders (fora da parede) + grant, deixando `TERMINAL_PAYMENTS` (payment-intents legada)
trancada.** Os testes 6-11 e as exceções de enum continuam com alvo. Custo: chave nova no catálogo → criar a variável
nos 5 serviços da Railway ANTES do merge e declarar em `deploy/railway/capability-inventory.json`
(`check-release-capability-inventory.mjs`); `BETA_PROFILE`, sandbox integral, `rel-00`, `rel-01`, lista de chaves do
manifesto (`canonicalCapabilityKeyProblems`, `release-candidate.mjs:3649-3675`), `effective-feature-flags.js`, e a
derivação do perfil de evidência (`payment-live-evidence.mjs:26-38` hoje só olha `TERMINAL_PAYMENTS`). Atenção: os
valores `CARD_TERMINAL_*` passariam a ter linha produtiva, e a razão das exceções de enum ("sem linha produtiva") fica falsa nos dois casos.
Em ambos: `GET /feature-flags/effective` precisa dizer "esta filial pode" (hoje é global, `feature-flags.service.ts:131`),
senão a tela mostra o botão a todas as filiais e a recusa vira 409.

---

## 6. Fila de atenção, alertas, auditoria, jobs

- Classes de dinheiro preso: `payments/payment-attention.query.ts:63-69` (`ATTENTION_KINDS` 5), filtro por classe `:74-111`,
  prioridade `:190-218`; DTO `payments/dto/charge-attention-query.dto.ts` (`@IsIn(ATTENTION_KINDS)`); rota `GET /payments/charges`
  (`payments.controller.ts:493-500`). Espelhos MANUAIS que precisam mudar junto: `scripts/lib/payment-live-evidence.mjs:57-68`
  (+ `PAYMENT_ALERT_TYPES` logo abaixo), `apps/web/src/lib/api.ts:8153-8162`, `components/reports/GatewayPanel.tsx` +
  `i18n/locales/parts/*.reports.ts`, `apps/web/src/lib/gateway-statement-reachability-contract.test.mjs`. Testes:
  `payment-attention.spec.ts`, `payment-attention.integration.spec.ts`. Hoje a classe é decidida por `status` +
  prefixo em `settleError`; cobrança órfã (PENDING sem `terminalIntentId`) e cancelamento sem desfecho não têm classe.
- Alerta novo: constante string em `operational-alerts/alert.constants.ts` (sem migração; tipo não é enum),
  módulo em `ALERT_MODULE_BY_TYPE` (`:235`; NÃO criar `AlertModule` novo — Record exaustivo duplicado no front
  `MODULE_IMPACT`, ver `:262, :304, :309`), ramo no `inspect` (`operational-alerts.service.ts:720+`, molde
  `PAYMENT_REFUND_DEAD_LETTER` `:983-1040`), destino em `targetFor` (`:1150`), e, se a causa for permanente,
  `canCloseAsReviewed` (`:483-485`). Escrita por `createOrUpdate` (molde `avisarDinheiroPreso`,
  `payment-charges.service.ts:5150-5200`, engole erro para não travar dinheiro). Specs-molde:
  `estorno-morto-fecha-o-alerta.spec.ts`, `disputa-fecha-o-alerta.spec.ts`.
  Achado: `PAYMENT_CHARGE_STUCK` não tem ramo em `inspect` nem é resolvido sozinho (grep só acha a escrita em
  `payment-charges.service.ts:709, :5161`) → `conditionActive` fica no default `true` (`:729`) e "Marcar resolvida"
  nunca resolve (`:487-492`). Não copiar isso nas classes novas.
- Auditoria: `AuditLogService.createWithin(tx, {action, entity, entityId, after})` — molde `payment.card_machine.linked`
  (`card-machine-payments.service.ts:390-406`). `payment-charges.service.ts` e `payment-terminals.service.ts` não usam
  `AuditLogService` (grep): criar/cancelar/liquidar cobrança na maquininha e parear não deixam linha de auditoria hoje.
  Evento de domínio do dinheiro sai por `registerPayment` (`bill.payment_registered`, `bills.service.ts:2016, :2765`;
  catálogo público `webhooks/public-webhook-events.ts`); outbox próprio: molde `appendOutboxWithin`
  (`refund-intent.service.ts:681-692`).
- Jobs BullMQ: `background-jobs/background-jobs.types.ts:25-41` (nomes), `:162-169` (`payment-reconcile-v1`, lane critical,
  prioridade 15, 5 min, `PAYMENT_RECONCILE_ENABLED`), processador `background-job.processor.ts:394-420` (varredura
  `reconcileStuckCharges` `payment-charges.service.ts:5792` e depois `refundIntents.processDue(50)`), habilitação `:530-537`,
  disposição de DLQ `dead-letter-disposition.ts:78` (Money), allowlist de escopo de sistema
  `database/tenant-context.service.ts:295-312` (job novo sem entrada = `SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED`), env em
  `config/env.schema.ts:771-776`. Specs: `background-job-topology.spec.ts`, `background-jobs-priority.spec.ts`,
  `payment-reconcile-consumer.spec.ts`, `config/homologation-deploy-preflight.spec.ts`.

---

## 7. Testes (API e web)

- Prova da maquininha contra Postgres: `payments/terminal-charge-lifecycle.integration.spec.ts` (controller, serviço e kernel
  reais; só o transporte do provedor é dublê, `:76-87`; banco descartável `mawall_test_*`, `:110-118`; tenant via
  `testing/tenant-integration-harness.ts`). Adaptador: `payments/maquininha.adapter-proof.spec.ts`. Dublê de registry Pix:
  `payments/testing/pix-registry-double.ts`.
- Web: `apps/web/src/lib/test-support/component-harness.mjs` — `loadComponent(arquivo, stubs)` transpila TSX com
  TypeScript e roda com React real em jsdom; troca SÓ os imports nomeados no mapa de stubs, inclusive quando um módulo
  aninhado importa o mesmo alvo por outro caminho relativo (`:44-80`); `.css` vira `{}`; `mount/click/input/waitFor/deferred`
  (`:146-205`). Molde: `card-machine-link-picker.behavior.test.mjs:18-38` (dubla `react-i18next`, `../../lib/api`,
  `operator-error`, `formatters`).
- Regra prática: ao pôr um componente novo dentro de uma tela já montada em teste (PaymentPanel, WaiterCheckout,
  RegisterPaymentForm…), todo teste que dá `loadComponent` nessa tela precisa do stub (precedente `ae74ffc3`:
  `billing-drafts.behavior.test.mjs:45-53`, `payment-method-labels.behavior.test.mjs:224-232`).
- Os testes do garçom desligam a maquininha (`waiter-checkout-journey.behavior.test.mjs:112-113`
  `canOfferTerminalCharge: () => false`): a seção nunca foi montada em teste.
- Namespace i18n novo entra em `scripts/lib/journey-smoke-contract.mjs` (`I18N_NAMESPACES`, `cardMachine` em `:150-156`);
  chaves estáticas: `i18n-static-keys.contract.test.mjs`; motivos de recusa do Point têm contrato de frase
  (`point-terminal.js` `POINT_UNAVAILABLE_REASONS`, `point-terminal-contract.test.mjs`); rotas do cliente batem com
  decorators do servidor (`api-routes-exist-contract.test.mjs`).
- Motion: tokens em `apps/web/src/design-system/v2/tokens.css:308-361` (`--ros-duration-instant/fast/base/context/story/press/spring/drawer`,
  `--ros-ease-enter/standard/exit/spring/drawer`). `check-web-design-contract.mjs` exige `prefers-reduced-motion: reduce`
  só em áreas nomeadas (salão, entrega, sino, operação de mesa, `:183-239`) — componente novo não é cobrado: fazer à mão.
  "Sem toast na tela de operação": nenhuma guarda automática localizada (NÃO MEDIDO se existe).

---

## 8. Checklist ordenado — "se mudar X, rode Y e atualize Z"

Ordem pensada para o trilho M (M1 → M7). Cada passo: o que dispara, o que rodar, o que atualizar.

1. **Decidir antes de codar** (mudam guardas inteiras): (a) saída A ou B da §5.3; (b) webhook `order` na MESMA URL
   (`POST /payments/webhooks/mercadopago`, mesmo segredo — conferir que a Orders assina com o mesmo segredo do app e com
   `data.id` na query: NÃO MEDIDO) ou rota nova; (c) `CARD_TERMINAL_*` dentro ou fora da conferência do caixa e o lugar
   da Point Mini (§3.1); (d) onde morar NSU / bandeira / autorização / endToEndId (M5, §4).
2. **Se criar tabela/coluna (orderId, índice, campos M5, grant)** → pasta nova em `services/api/prisma/migrations/`
   (nunca editar antiga, §2.3); TEXT+CHECK em vez de valor de enum (§2.4); FKs compostas `(tenantId, branchId, …)` +
   `ADD CONSTRAINT` + `VALIDATE CONSTRAINT` explícitos; não escrever "ADD COLUMN" em comentário; nada de função, DO,
   UPDATE/INSERT de dado. Rode `pnpm --filter api db:generate`, `node scripts/check-tenant-isolation.mjs`,
   `node scripts/check-tenant-query-scoping.mjs`, `node --test scripts/tests/migration-corpus.test.mjs scripts/tests/migration-review-local.test.mjs`,
   `pnpm --filter api exec jest --config ./test/jest-unit.json src/data-retention/retention-policy.spec.ts`. Atualize
   `tenant-isolation.contract.json` (`branchRequired`, `criticalRelations`, `requiredValidatedConstraints`), e a exceção
   LGPD se alguma coluna tiver radical de dado pessoal (§2.5). Valor de enum novo → só com entrada em
   `REVIEWED_BETA_MIGRATION_EXCEPTIONS` + evidência PG (evitar).
3. **Se trocar o cliente para `/v1/orders`** → goldens novos em `services/api/test/fixtures/providers/mercadopago/`
   + `node services/api/scripts/check-provider-goldens.mjs --write`; atualizar `maquininha.adapter-proof.spec.ts` e os 22
   casos de `terminal-charge-lifecycle.integration.spec.ts`; conferir `TERMINAL_EXPIRES_MIN = 5`
   (`payment-charges.service.ts:223`) contra `expiration_time` da order. Rode a integração (§0).
4. **Se mudar assinatura/handler/escopo de rota de dinheiro ou criar rota** → rode
   `pnpm --filter api exec jest --config ./test/jest-unit.json src/auth/route-authority-inventory src/auth/route-authentication-contract src/domain-events/http-idempotency-route-inventory src/domain-events/financial-http-command-proof src/auth/role-negative-authority`.
   Atualize: linha no inventário de autoridade (§1.1, comando de impressão em §0); `EXPECTED_UNSAFE_INVENTORY`
   (total/required/explicitSkip/sha, com o parágrafo do porquê, §1.2); `CRITICAL_COMMAND_ROUTES` se `domain`;
   `APPROVED_EXPLICIT_SKIPS` se skip; tier em `financial-http-command-proof.spec.ts`; se KERNEL_OWNED, prova
   `*.integration.spec.ts` com os marcadores de §1.3 e registro em `test/jest-integration.json`
   (`pnpm check:integration-registration`); escopo novo de dinheiro em `money-command-scopes.ts` (retenção);
   cliente web em `apps/web/src/lib/api.ts` + `api-routes-exist-contract.test.mjs`.
   Atenção: `pair`/`activate`/`unpair` são `execution: 'http'` (`payment-terminals.controller.ts:128-153`), e o interceptor
   abre `runTransactional` em volta do handler inteiro (`http-idempotency.interceptor.ts:116-139`) — o PATCH no aparelho
   (`payment-terminals.service.ts:202`, e o `PATCH /terminals/v1/setup` novo) roda com transação aberta, ao contrário do que
   o comentário do controller (`:119-127`) diz. Efeito real NÃO MEDIDO em execução; se trocar para `domain`, a rota passa a
   exigir `CRITICAL_COMMAND_ROUTES` e muda o sha.
5. **Se o webhook passar a tratar `order`** → mesma URL: ramo antes de `controller.ts:232`, `RETRY` → 503, testes em
   `mercadopago-webhook.controller.spec.ts`, nada muda nos inventários. Rota nova: `@PublicRoute(≥40, com "assinatura"/"re-consulta")`,
   `@Throttle` + `@RateLimitFailClosed`, `@SkipHttpIdempotency({reason:'SIGNED_CALLBACK', justification ≥24})`,
   `@NonCookieMutation('provider-callback')`, 404 sem segredo; atualize `EXPECTED_PUBLIC_ROUTES`, linha `PUBLIC` no
   inventário de autoridade, `APPROVED_EXPLICIT_SKIPS` + contagens/sha, caso em `rate-limit-failure-policy.spec.ts`.
   Endurecer nos dois casos: pôr `MercadoPagoWebhookController` em `MONEY_SURFACE_CONTROLLERS` com
   `'POST /payments/webhooks/mercadopago': 'SIGNED_CALLBACK'` em `KERNEL_SKIPPED_MONEY_ROUTES` (igual ao PagBank).
   Idempotência do aviso: liquidação pela chave derivada `payment-charge:{id}` (mesma do poll e do reconciliador).
6. **Se criar classe de dinheiro preso (cobrança órfã, cancelamento sem desfecho)** → `ATTENTION_KINDS` + `whereOfKind` +
   `attentionOf` + DTO; espelhos em `payment-live-evidence.mjs`, `apps/web/src/lib/api.ts:8153-8162`, GatewayPanel/i18n;
   alerta com ramo em `inspect` (não repetir o defeito do `PAYMENT_CHARGE_STUCK`, §6). Rode
   `pnpm --filter api exec jest --config ./test/jest-unit.json src/payments/payment-attention src/operational-alerts`,
   a integração `payment-attention.integration.spec.ts`, `node --test scripts/tests/payment-live-evidence.test.mjs` e os testes web
   do GatewayPanel.
7. **Se criar job de varredura (órfã que precisa reconsultar a order)** → `BackgroundJobName` + `BACKGROUND_JOB_DEFINITIONS`
   + `case` no processador + habilitação + `dead-letter-disposition.ts` (Money) + allowlist `tenant-context.service.ts:296-312` +
   chaves no `env.schema.ts` (+ `.env.example`); ou, mais barato, pendurar no `payment.reconcile` existente. Rode os specs de §6.
8. **Se mexer em quem entra no caixa** → `reconciliationMethods` (`cash-registers.service.ts:88-94`) e o spec que prende a
   exclusão (`:575-635`); `reports-card-terminal-totals.spec.ts`, `reports-extrato-do-gateway.spec.ts`; os `Record<PaymentMethod>`
   de §3.1. Rode `pnpm --filter api exec jest --config ./test/jest-unit.json src/cash-registers src/reports src/bills/bill-payment-authority`.
9. **Se mexer na conciliação D+1 (parcela, Point, Point Mini)** → casador (`settlement-matcher.ts:438-456`), carga
   (`payment-settlement.service.ts:681-716`, hoje só `PaymentCharge`), CSV golden novo (à vista e parcelado 2x) + manifesto; rode
   `pnpm --filter api exec jest --config ./test/jest-unit.json src/payments/settlement` e a integração
   `payment-settlement-import.integration.spec.ts`. Atualize o runbook `docs/runbooks/mercadopago-go.md`.
10. **Se guardar dados para a nota (M5)** → colunas novas (passo 2), preenchimento no cliente (`mercadopago-point.client.ts:345`,
    `mercadopago-card-machine.client.ts:150`, Pix), e o montador (`nfce-2026-payload.ts:51-57, :203-206`) ganha grupo de cartão +
    mapa `PaymentMethod → tPag/tpIntegra`; spec `nfce-2026-payload.spec.ts`. CNPJ da credenciadora como constante do provedor (§2.5).
11. **Se a tela ganhar cobrança integrada (mesa/PDV, Vender, caixa, Conta, garçom)** → componente extraído com teste de
    comportamento montado (§7) e stubs em TODOS os testes que montam as telas hospedeiras; i18n pt-BR/en-US +
    `I18N_NAMESPACES`; tokens `var(--ros-*)` e motion pelos tokens de §7 com `prefers-reduced-motion` à mão; recusa no
    próprio elemento (≤2 linhas a 360-390 px, alvo 44 px). Rode `pnpm --filter web test`, `pnpm check:web:i18n`,
    `pnpm check:web:tokens`, `pnpm check:web:design`, `pnpm check:web:a11y`, `pnpm --filter web typecheck`,
    `pnpm --filter web lint`, `pnpm check:web:bundle`. A tela precisa saber "esta filial pode" (§5.3), não só a capacidade global.
12. **Se liberar a maquininha (M6, depois da prova em aparelho)** → todos os pontos de §5.1 conforme a saída A ou B. Rode
    `pnpm --filter api exec jest --config ./test/jest-unit.json src/config src/payments/payment-terminals.release-wall src/bills/bills.service.spec.ts`,
    `node --test scripts/tests/release-candidate.test.mjs scripts/tests/release-rehearsal.test.mjs scripts/tests/release-scope.test.mjs scripts/tests/migration-review-local.test.mjs scripts/tests/payment-live-evidence.test.mjs`,
    `node scripts/check-wall-blocker-registry.mjs`, `node scripts/check-release-capability-inventory.mjs`,
    `pnpm project:program-truth` + `pnpm check:program-truth`. Atualize program truth (BLK-TEF-001 e BLK-HARDWARE-LAB-001),
    escopo W2, `.env.example`, runbook, `RELEASE_TRIGGER.md`; variável na Railway nos 5 serviços antes do merge (saída B).
13. **Antes do PR** → `pnpm --filter api build`, `pnpm --filter api lint` (orçamento de lint), `pnpm --filter api test:unit`,
    integração com banco, `pnpm --filter web test`, e por fim `pnpm gate:local` com `TEST_DATABASE_URL` (sem o banco o gate
    pula a integração calado).

---

## 9. Achados que mudam o desenho (lidos, não rodados)

1. Webhook do MP e controller de pareamento fora da superfície de dinheiro (`financial-http-command-proof.spec.ts:40-45`).
2. Pareamento `execution: 'http'` fala com o aparelho dentro da transação do interceptor (§8 passo 4).
3. `PAYMENT_CHARGE_STUCK` sem `inspect` → não resolve por "Marcar resolvida" (§6).
4. D+1 não lê `CardMachineReceipt` → Point Mini vira `UNMATCHED_NO_CHARGE`; parcelado vira `DUPLICATE_RELEASE` (§3.2).
5. Nada no banco impede o MESMO pagamento do MP de virar `PaymentCharge` (Smart) e `CardMachineReceipt` (Mini): os dois
   únicos são em tabelas diferentes (`schema.prisma` PaymentCharge `@@unique([provider, providerChargeId])`, CardMachineReceipt
   `:5103`); só `alreadyTaken` separa (`card-machine-payments.service.ts:435-460`) e ele só enxerga cobrança com
   `providerChargeId` preenchido — uma cobrança integrada órfã (resposta perdida) aparece como candidata da Mini.
6. Montador da NFC-e sem grupo de cartão, sem chamador, sem NSU/endToEndId em lugar nenhum, sem FK pagamento→cobrança (§4).
7. Tirar a parede derruba testes que usam a maquininha como "última parede de dinheiro" e invalida a razão das 3 exceções de enum (§5.3).
8. Capacidades efetivas do front são globais (`feature-flags.service.ts:131`); liberação por filial precisa de campo por filial.
9. Teto global por IP vs poll de 3 s por tela (§1.6; valor efetivo NÃO MEDIDO).
10. Nenhum teste monta a seção de maquininha do garçom (§7).
