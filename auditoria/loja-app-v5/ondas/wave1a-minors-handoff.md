# Handoff — Wave 1a MENORES (revisão adversarial §2 itens 1-5)

Escrito em 29/09/2026. Branch `feat/loja-app-v5`, repo root `C:/Users/Luiz/Documents/GitHub/MaWall`, monorepo `restaurant-os/` (caminhos abaixo relativos a ele). Nada foi adicionado ao índice (`git add`/`commit` é do orquestrador). Insumo: `scratchpad/waves/wave0-1a-review.md` §2 itens 1-5.

**Estado: os 5 menores aplicados, todos os gates pedidos verdes, migrations re-aplicadas do zero num banco descartável (285 pastas), `migrate diff` sem deriva nova.** Um ajuste colateral fora da lista (classificador de rollback) foi necessário para o item 3 e está descrito na §3.

---

## 1. Arquivos alterados (9) — nenhum criado

| Arquivo | Item | O que mudou |
|---|---|---|
| `services/api/src/tenants/tenant-lifecycle.service.ts` | 1 | `tx.storeCustomerSession.deleteMany({ where: { tenantId } })` ANTES do `updateMany` da conta, na mesma transação; `where: { tenantId, erasedAt: null }` no `updateMany` da conta. Comentários pt-BR explicam os dois porquês |
| `services/api/src/tenants/tenant-lifecycle.service.spec.ts` | 1 | delegate `storeCustomerSession: escrita('storeCustomerSession', 2)` no mock; 2 testes novos no `describe('degrau 3: anonimizar')` (ordem sessão < conta e `where` exato; `erasedAt: null` no filtro + `erasedAt` Date no `data`) |
| `services/api/prisma/schema.prisma` | 2, 4 | `StoreCustomerAccount.preferredBranch Branch? @relation("StoreCustomerPreferredBranch", fields: [tenantId, preferredBranchId], references: [tenantId, id], onDelete: SetNull, map: "StoreCustomerAccount_preferred_branch_fkey")`; back-relation `Branch.storeCustomerPreferences StoreCustomerAccount[] @relation("StoreCustomerPreferredBranch")`; comentário do campo reescrito (não é mais "Sem FK"); `PublicOrderTicket` `@@index([tenantId, storeCustomerAccountId, createdAt], map: "PublicOrderTicket_tenantId_account_createdAt_idx")` |
| `services/api/prisma/migrations/20260929120000_conta_do_cliente/migration.sql` | 2, 4 | FK composta `StoreCustomerAccount_preferred_branch_fkey` `(tenantId, preferredBranchId) → Branch(tenantId, id) ON DELETE SET NULL ("preferredBranchId") ON UPDATE CASCADE NOT VALID` + `VALIDATE CONSTRAINT`, logo após a FK do tenant; índice renomeado para `PublicOrderTicket_tenantId_account_createdAt_idx` (48 caracteres, antes 63) |
| `services/api/prisma/migrations/20260929160000_indice_telefone_do_ticket/migration.sql` | 3 | `RESET statement_timeout; RESET lock_timeout;` no fim (a pasta não tem transação por causa do `CONCURRENTLY`, então `SET LOCAL` não é possível — a opção "RESET" da tarefa) |
| `services/api/prisma/tenant-isolation.contract.json` | 2 | +1 `criticalRelations` (`StoreCustomerAccount.preferredBranch → Branch`, fields `[tenantId, preferredBranchId]`, references `[tenantId, id]`, constraint `StoreCustomerAccount_preferred_branch_fkey`) e +1 em `requiredValidatedConstraints`. `version` continua 15 (nenhum consumidor lê o número; o gate conta: 86 relações / 164 constraints, antes 85 / 163) |
| `docs/releases/full-capability-sandbox.json` | 5 | `"PUBLIC_CUSTOMER_LOGIN": "false"` |
| `scripts/lib/release-candidate.mjs` | 5 | `FULL_CAPABILITY_SANDBOX_CAPABILITIES.PUBLIC_CUSTOMER_LOGIN = "false"` + comentário (o validador do perfil exige igualdade chave a chave com esta constante — mudar só o JSON reprovaria `perfil sandbox capabilities.PUBLIC_CUSTOMER_LOGIN deve ser "true"`) |
| `scripts/lib/migration-rollback.mjs` | 3 (colateral) | regra `session-setting` passa a casar `RESET <nome>` além de `SET [LOCAL] <nome>` (veredito `SEM_EFEITO`, como o `SET`). Sem isso `migration-corpus.test.mjs` reprova: "Comando(s) sem classificacao: RESET statement_timeout / RESET lock_timeout" |

---

## 2. Decisões que a próxima onda precisa saber

### 2.1 `ON DELETE SET NULL ("preferredBranchId")` — lista de colunas, deliberada
Um `ON DELETE SET NULL` simples numa FK composta anula TODAS as colunas referenciadoras — inclusive `tenantId`, que é `NOT NULL` — e apagar uma filial falharia com violação de not-null. A forma com lista de colunas existe desde o PostgreSQL 15; a casa roda **16** local/CI (`docker-compose.yml`, `postgres:16-alpine`) e **18** em produção (`docs/runbooks/backup-r2.md`). Provas:
- a migration aplicou no PG16 descartável da suíte (sintaxe aceita, constraint `VALIDATE`d — `tenant-isolation.integration.spec.ts` consulta `pg_constraint.convalidated = true` para TODA `requiredValidatedConstraints`, inclusive a nova);
- `prisma migrate diff --from-migrations --to-schema` (shadow DB limpo) devolve os MESMOS 8 comandos de deriva pré-existente do handoff da 1a — o Prisma modela a ação como `SetNull` e não lê a lista de colunas, então não há deriva.
- `prisma validate`/`generate` imprimem um **aviso** ("`SetNull` when a referenced field is required", pris.ly/d/postgres-set-null): é exatamente o problema que a lista de colunas resolve no SQL. Nenhum gate trata aviso do Prisma como falha (`db:generate` saiu 0). Se alguém quiser silenciar o aviso, a alternativa é `onDelete: NoAction` no schema — MAS aí o `migrate diff` acusaria deriva (`SetNull` no banco × `NoAction` no schema). Ficou `SetNull`.

### 2.2 Sessão fora de `rows` (relatório da anonimização)
`StoreCustomerSession` NÃO entrou no `TENANT_OFFBOARDING_PLAN`: `tenant-offboarding-plan.spec.ts` exige que o plano decida sobre EXATAMENTE os `PERSONAL_DATA_MODELS` (29), e a sessão é `containsPotentialPersonalData: false` (só SHA-256 do bearer). Por isso o `deleteMany` roda mas não escreve em `rows.StoreCustomerSession` — o teste "toca EXATAMENTE os modelos que o plano manda tocar" compara `Object.keys(affectedRows)` com o plano. Mesmo desenho do `refreshToken.deleteMany` do degrau 1.

### 2.3 Nome do índice
`PublicOrderTicket_tenantId_account_createdAt_idx` (48 chars). Nenhuma outra referência ao nome antigo em `*.ts|*.mjs|*.json|*.md|*.sql|*.prisma` do repo (grep vazio). Quem escrever consulta "Meus pedidos" (B2) não nomeia índice; o Prisma escolhe.

### 2.4 Item 5 — comentário no JSON
O validador (`validateFullCapabilitySandboxProfile`, `release-candidate.mjs:~1290`) usa `exactKeys` no perfil e em `capabilities`: **nenhum campo de comentário é permitido** no JSON. A razão ficou no comentário da constante `FULL_CAPABILITY_SANDBOX_CAPABILITIES` (`release-candidate.mjs`) e aqui: "false" até a B2 entregar o adaptador de mensageria (`FULL_CAPABILITY_REQUIRED_ADAPTERS` não tem `messaging`; o ambiente da bateria não tem `CUSTOMER_OTP_CHANNEL`/`MESSAGING_PROVIDER_SECRET_REF`). Quando a B2 entregar, os DOIS lugares voltam a "true" juntos e a receita da bateria ganha as envs.

---

## 3. Gates (todos rodados DEPOIS de todas as edições; toolchain `node v22.23.3`)

| Comando | Resultado | Duração |
|---|---|---|
| `pnpm --filter api db:generate` | `✔ Generated Prisma Client (v7.10.0)` | 7,2 s |
| `pnpm --filter api typecheck` (`tsc --noEmit -p tsconfig.build.json`) | exit 0, sem saída | 31,2 s |
| `pnpm check:tenant-isolation` | `[tenant-isolation] OK: 188 models classified, 86 critical relations composite, 164 constraints validated by migration.` | 2,8 s |
| `pnpm check:recovery-contract` | 1ª rodada: `# tests 789 / # pass 788 / # fail 1` — `not ok 320 - nenhum comando do historico cai no balde desconhecido` (RESET sem regra). Após a regra em `migration-rollback.mjs`: `# tests 789 / # pass 789 / # fail 0`; `[rollback] 285 migrations: 193 voltam por SQL, 92 so por restore.` | 43,5 s |
| `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/tenants src/config src/public-store/payment-rail-freeze` | `Test Suites: 24 passed, 24 total` / `Tests: 458 passed, 458 total` | 14,5 s |
| idem só `src/tenants/tenant-lifecycle.service.spec src/public-store/payment-rail-freeze` | `Test Suites: 2 passed` / `Tests: 68 passed` (freeze intacto — o trilho não foi tocado) | 7,9 s |
| `node ./scripts/check-release-capability-inventory.mjs` | `[capacidade] OK — 19 capacidades declaradas nos 5 servicos que rodam o pre-deploy (api, kafka-consumer, worker, worker-analytics, worker-outbound).` | 0,1 s |
| **Re-aplicação das migrations num banco limpo**: `TEST_DATABASE_URL=… pnpm --filter api test:db-suite ./test/jest-integration.json --runInBand tenants/tenant-lifecycle.integration database/tenant-isolation.integration` | `[db-test] Created disposable database mawall_test_20260929235317443_…` → `285 migrations found` → `Applying migration 20260929120000_conta_do_cliente` … `Applying migration 20260929160000_indice_telefone_do_ticket` → `Test Suites: 2 passed, 2 total` / `Tests: 19 passed, 19 total` → `[db-test] Dropped disposable database …`. O spec de isolamento prova `convalidated = true` para as 164 constraints, inclusive `StoreCustomerAccount_preferred_branch_fkey`; o de lifecycle anonimiza num banco real (pretest `check-integration-specs-registered.mjs` passou) | 32,4 s |
| `SHADOW_DATABASE_URL=…/mawall_shadow_minors pnpm exec prisma migrate diff --from-migrations prisma/migrations --to-schema prisma/schema.prisma --script` (em `services/api`; DB criado por `docker exec restaurant_os_postgres psql` e derrubado depois) | exit 0; saída = os 8 comandos pré-existentes (`DROP INDEX DeliveryOrder_tenantId_branchId_cancelledAt_idx`, 5 `RENAME CONSTRAINT` de `RefundIntent`, 2 `RENAME INDEX` truncados). **Nenhum** comando toca `StoreCustomerAccount`, `Branch` ou `PublicOrderTicket` | 18,7 s |
| Fim de linha | `git ls-files --eol` nos 9 arquivos → `w/lf`; `node` contando bytes `\r` no schema → 0 | — |

Não rodado (fora do pedido, e `pnpm install` é proibido): `pnpm --filter api test:integration` completo, `gate:local`.

---

## 4. Desvios em relação à tarefa
- **Arquivo a mais**: `scripts/lib/migration-rollback.mjs` (regra `RESET`). Sem ele o item 3 reprova `check:recovery-contract` (`migration-corpus.test.mjs:51`). Mudança de 1 regex + comentário; nenhum veredito do histórico mudou (193/92 iguais).
- **Item 2 — `SET NULL` com lista de colunas** em vez do `SET NULL` literal do enunciado (§2.1). Sem a lista, o `ON DELETE` quebraria em vez de anular.
- **Item 5 — sem campo de comentário no JSON** (§2.4) e a constante gêmea em `release-candidate.mjs` também alterada (obrigatório para o validador).

## 5. Itens abertos
- **Aviso do Prisma** sobre `SetNull` em relação com campo obrigatório (§2.1): inofensivo com a lista de colunas no SQL, mas aparece em todo `prisma generate`. Decisão do orquestrador se vale registrar em `docs/` como aviso aceito.
- **Voltar `PUBLIC_CUSTOMER_LOGIN` a "true"** nos dois lugares (`full-capability-sandbox.json` + `FULL_CAPABILITY_SANDBOX_CAPABILITIES`) quando a B2 entregar o adaptador de mensageria e a bateria receber `CUSTOMER_OTP_CHANNEL`/`MESSAGING_PROVIDER_SECRET_REF` (+ adapter `messaging` em `FULL_CAPABILITY_REQUIRED_ADAPTERS`, se for o desenho da B2).
- **Handoff da 1a / docs**: o texto do handoff `wave1a-handoff.md` e o inventário LGPD ainda dizem que `preferredBranchId` é "sem FK" e citam o nome antigo do índice em prosa? (grep no repo por `storeCustomerAccountId_createdAt_idx` vazio; o handoff mora no scratchpad e não foi tocado por mim.)
- Deriva pré-existente do `migrate diff` (8 comandos) continua fora de escopo, como na 1a.
