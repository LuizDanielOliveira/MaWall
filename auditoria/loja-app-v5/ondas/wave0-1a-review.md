# Revisão adversarial — Wave 0 + Wave 1a (Loja App v5)

Escrita em 29/09/2026 pelo revisor adversarial (somente leitura; este arquivo é a única escrita). Branch `feat/loja-app-v5`, repo root `C:/Users/Luiz/Documents/GitHub/MaWall`, monorepo `restaurant-os/` (caminhos abaixo relativos a ele, salvo indicação). Insumos: `waves/wave0-handoff.md`, `waves/wave1a-handoff.md`, `waves/wave0-1a-verification.md`, `git status`/`git diff` do working tree (nada foi adicionado ao índice), os specs de congelamento, o gate de isolamento, as 7 migrations, o contrato v15, `retention-policy.ts`, `release-capabilities.ts`, `public-response-schemas.ts`/`api.ts`, `customer.ts`, `boot-clock.ts`.

**Veredito: SEM BLOQUEADOR para commitar a Wave 0 e a Wave 1a como estão** — o trilho congelado é byte-idêntico a `HEAD`, as migrations aplicam em ordem num banco limpo, o contrato e os schemas do cliente estão consistentes, nenhum arquivo tem CRLF. **Quatro achados MAJOR, todos sobre o que a PRÓXIMA onda consegue fazer passar pelos gates que estas duas ondas entregaram** — e por isso devem ser corrigidos ANTES da Wave 1b começar a editar `public-order.service.ts` e a acrescentar entradas em `TENANT_WIDE_ALLOWLIST`. Os menores estão listados depois.

---

## 0. O que eu confirmei e não vou repetir em detalhe

| Ataque | Resultado |
|---|---|
| Diff de `payment-intent.ts` (+2), `public-order.service.ts` (+10), `public-store.controller.ts` (+4) | só linhas `// [freeze:...]`; `git diff` lido linha a linha |
| Diff de `App.tsx` (+21/−3) | import `bootOpenedAt` + inicializador `openedAt` + 8 marcadores; `Math.round(performance.now() - openedAt.current)` continua dentro de `submit` (spec assegura) |
| 19 hashes (4 blocos App + 7 arquivos + 8 blocos API) | o verificador provou igualdade com `HEAD` bloco a bloco; conferi o mecanismo `frozenBlock` (marcador ausente/duplicado/vazio falha; `:start` duplicado falha; marcador fora de `// ` falha) |
| `services/api/src/payments/**`, `store-account-gate.ts`, `online-*-policy.ts`, `dto/`, `card-form.ts`, `checkout-failure.ts`, `checkout-rules.ts`, `vite.config.ts` | `git status` limpo |
| Migrations | ordem lexicográfica após `20260929020000`; 6 com `BEGIN/SET LOCAL lock_timeout/statement_timeout/COMMIT`, a 7ª (CONCURRENTLY) sem transação; TEXT + CHECK nomeado, zero `CREATE TYPE`/`ALTER TYPE`; zero coluna `*Cents`; todo CHECK em coluna anulável usa `IS NULL OR` (Banner focalX/Y/gradientKey/window, Story gradientKey/window, Review redaction, TableQrToken rotation, Ticket tableQrTokenHash/table_pair); alvos das FKs compostas existem (`Branch(tenantId,id)`, `StoreCustomerAccount(tenantId,id)` criado na pasta 3, `Product(tenantId,id)` criado na pasta 1 antes da pasta 5, `PublicOrderTicket(tenantId,branchId,id)` e `RestaurantTable(tenantId,branchId,id)` já únicos no schema, `LoyaltyProgram(tenantId)` único na pasta 5); 16 `NOT VALID` + 16 `VALIDATE`; nenhum nome de índice repetido em todo `prisma/migrations/`; nome mais longo tem exatamente 63 caracteres (teto do PostgreSQL — ver §2.4); cabeçalho pt-BR com "Rollback derivado" em cada pasta |
| Contrato v15 | 5 modelos `tenant` sem `branchId` (`StoreCustomerAccount` tem só `preferredBranchId`); `LoyaltyLedgerEntry` `branchOptional` com `@@index([tenantId, branchId])` na pasta 5; 8 `criticalRelations` com o `map:` do schema; os 16 `requiredValidatedConstraints` = as 16 constraints `NOT VALID` do SQL |
| Schemas do cliente | `public-response-schemas.ts`: **0 linhas removidas** (só adições); `exactKeys(` e o enum `paymentStatus` intocados; toda chave nova é opcional (helpers `optionalBoolean/optionalFiniteNumber/optionalStringArray`); `branchesResponseV1` tolerante com `allowedKeys` só no envelope. `api.ts`: 3 linhas removidas = `Store.fulfillment`/`Store.capabilities` alargados com campos opcionais; fatia de pagamento intocada |
| `customer.ts` v3 | v3 lida antes da v2; v3 corrompida (JSON inválido ou `version`≠3) devolve VAZIO sem ressuscitar a v2 (conservador, correto); primeira escrita grava v3 e só depois remove v2; `forgetCustomer` e `remember=false` apagam as duas; `addressesOf` corta em 3 e deduplica por `id`; nenhum export anterior mudou |
| `boot-clock.ts` | `elapsedMs` só pode AUMENTAR em relação ao comportamento antigo (`nowPerf - age` com `age ≥ 0`); carimbo ilegível/futuro/velho (>12 h)/storage bloqueado devolvem `nowPerf` = comportamento antigo; nunca devolve NaN (`Number.isFinite` nos dois); portanto NÃO consegue fazer um pedido legítimo cair na isca nem bloquear um legítimo além do que já bloqueava |
| CI Linux | 0 `\r` em todos os 45 modificados + 26 untracked (excluindo `auditoria/` e `pnpm-lock.yaml` da raiz); caminhos por `new URL(..., import.meta.url)`/`join(__dirname)`/`process.execPath`; `scripts/tests/*.test.mjs` é o glob de `check:recovery-contract`; `./*.test.mjs` é o do `pnpm test` da loja; migrations pinadas `eol=lf` em `.gitattributes:6`; mockups pinados |
| Rotas anônimas | nenhuma nova nesta onda; `EXPECTED_PUBLIC_ROUTES` não precisava mudar |

---

## 1. Achados MAJOR (corrigir antes da Wave 1b tocar nos arquivos)

### M1 · A prova do congelamento é mais estreita que a regra do congelamento — e o buraco tem dinheiro dentro

**Onde.** `services/api/src/public-store/payment-rail-freeze.spec.ts`, `apps/menu/payment-rail-freeze.test.mjs`, plano §4.1 × §4.4.

**O que passa pelos dois specs sem mudar nenhum hash (ataques concretos):**

1. **O "card block do `create()`" virou dois blocos e o vão entre eles (linhas 1143–1429 de `public-order.service.ts`, ~285 linhas que a 1b vai editar) contém linhas de PAGAMENTO:**
   - `:1201` `const retidoAtePagar = pagaAntes;` — a regra "o pedido que paga antes não chega à loja antes de pagar". Trocar por `= false` passa nos dois specs e manda pedido Pix/cartão não pago para a cozinha.
   - `:1203–1206` a validação do troco (`payment.cashChangeCents > 0` → checagem contra o teto).
   - `:1254–1258` a escrita do ticket: `paymentIntent: payment.paymentIntent, cashTenderedCents, cashChangeCents, paymentIntentNote`.
   - `:1406` `if (!scheduledFor && !querCartao && !retidoAtePagar) { ... }` — o gate de quem entra direto na fila.
   A deviação 2 da Wave 0 justificou os dois blocos ("o vão é admissão/escrita que a 1b precisa editar"), mas o vão NÃO é só admissão.

2. **Redirecionamento de import.** O bloco `create:payment-intent` chama `resolvePaymentIntent(...)` e `publicCashChangeLimit(...)`; a linha `import { publicCashChangeLimit, resolvePaymentIntent } from './payment-intent';` (`public-order.service.ts:77`) está FORA de todo bloco. Apontar o import para `./payment-intent-v2` (ou reexportar de outro módulo) preserva os 8 hashes. O mesmo vale em `App.tsx:30/107/135/144` (`./api`, `./state/online-payment`, `./state/public-order-transaction`, `./state/serial-poll`): os blocos `submit`/`sendFrozen` chamam símbolos cuja origem não está hasheada.

3. **`publicCashChangeLimit` está fora do bloco de `payment-intent.ts`** (`payment-intent.ts:24–31`). O plano §4.1 congela o ARQUIVO `payment-intent.ts`; o spec hasheia só `resolvePaymentIntent` (223 de ~268 linhas). Trocar `? 0 : settings.publicOrderMaxChangeCents` libera troco na retirada sem mudar hash.

4. **Congelados por §4.1 sem hash nenhum:** `services/api/src/payments/**` (≈40 arquivos, inclusive `mercadopago-card.client.ts`, `mercadopago-webhook-authenticity.ts`), `store-account-gate.ts`, `online-card-policy.ts`, `online-pix-policy.ts`, `public-order-expiry.service.ts`, campos de pagamento de `public-order-tracking.ts`, `dto/create-public-order.dto.ts` (bloco do cartão), `apps/menu/src/state/{card-form,checkout-failure,checkout-rules}.ts`, a fatia de pagamento de `api.ts` (`SealedCard`, `api.placeOrderSnapshot`, `api.track`, `sealCardIntoSnapshot`, `newClientRequestId`), `public-response-schemas.ts` (`exactKeys(acao, …)` + enum `paymentStatus`), o bloco CSP de `vite.config.ts`, `lazy-screens.ts` (`CardPaymentForm`/`prefetchCardForm`). Hoje o `git status` limpo é a única prova — e ele deixa de ser prova no minuto em que a 1b/2 editam `api.ts` (a Wave 0 já editou: +245 linhas) e `public-response-schemas.ts` (+325).

5. **(menor, mas pedido na tarefa)** `lf = text.replace(/\r\n?/g, "\n")` também converte `\r` SOLTO em `\n`. Um `\r` literal trocado por `\n` dentro de um template literal muda o runtime e não muda o hash. Contrived, mas a normalização certa é só `\r\n → \n` + asserção de que o arquivo não contém `\r` solto.

**Correção (na Wave 0, antes de qualquer commit da 1b):**
- Terceiro e quarto blocos em `create()`: `[freeze:create:payment-retention]` de `const retidoAtePagar = pagaAntes;` até o fim da validação do troco (`:1201–1206`), e `[freeze:create:payment-columns]` nas 5 linhas `paymentIntent:` … `paymentIntentNote:` (`:1254–1258`); mais uma asserção literal no spec de que `if (!scheduledFor && !querCartao && !retidoAtePagar) {` ocorre exatamente UMA vez no arquivo. Alternativa mais simples e mais forte: um único bloco de `const payment = resolvePaymentIntent(` até `reservarPrePagamento(...)` e a 1b edita agendamento/mesa FORA dele (conferir com a 1b onde exatamente ela precisa mexer antes de decidir).
- Hashear os `import` dos símbolos congelados: no spec da API, asserção de igualdade da linha `import { publicCashChangeLimit, resolvePaymentIntent } from './payment-intent';` e dos imports dos serviços de cobrança usados pelos blocos (ou hash do bloco de imports inteiro); no teste da loja, o mesmo para `App.tsx:30/107/135/144`.
- `payment-intent.ts` inteiro como `FROZEN_FILE` (em vez de bloco), como o plano §4.1 escreve.
- `FROZEN_FILES` da loja += `src/state/card-form.ts`, `src/state/checkout-failure.ts`, `src/state/checkout-rules.ts`, `src/lazy-screens.ts` (ou bloco), `vite.config.ts` bloco CSP com marcadores, e blocos marcados em `api.ts` (`[freeze:api:payment-types]`, `[freeze:api:placeOrderSnapshot]`, `[freeze:api:track]`, `[freeze:api:sealCardIntoSnapshot]`) e em `public-response-schemas.ts` (`[freeze:schemas:acao-exactKeys]`, `[freeze:schemas:paymentStatus]`). `.gitattributes` recebe os arquivos novos.
- API: `FROZEN_FILES` += `store-account-gate.ts`, `online-card-policy.ts`, `online-pix-policy.ts`, `public-order-expiry.service.ts`; bloco marcado no DTO (`card`); e um **manifesto de diretório** para `services/api/src/payments/**`: SHA-256 da lista ordenada `caminho-relativo<TAB>sha256(conteúdo LF)` de todo `*.ts` não-spec — uma constante, um teste.
- `lf` só com `/\r\n/g` + `expect(text).not.toMatch(/\r/)`.

### M2 · A chave de identidade da `TENANT_WIDE_ALLOWLIST` é conferida por texto, em qualquer profundidade — dá para "prender" a consulta sem prendê-la

**Onde.** `scripts/check-public-store-isolation.mjs:477–494` (`identified = identityKeys.some(key => new RegExp(...).test(containerText))`).

**Ataques que passam com uma entrada legítima (`identityKeys: ['tokenHash']`, por exemplo):**
```ts
// 1. a chave num ramo OR: lê TODAS as sessões não revogadas do tenant
where: { tenantId, OR: [{ tokenHash }, { revokedAt: null }] }
// 2. a chave negada
where: { tenantId, NOT: { tokenHash } }
// 3. a chave só num comentário
where: { tenantId, revokedAt: null /* tokenHash conferido depois */ }
// 4. a chave como VALOR de outro campo
where: { tenantId, kind: 'tokenHash' }
```
Os casos 3/4 também valem para o `tenantId` (`containerText.includes("tenantId")`, pré-existente), mas a regra 1 nunca dependeu só disso — a chave de identidade é a ÚNICA coisa que a autorização de tenant inteiro exige, então ela precisa ser estrutural.

**Correção.** O gate já tem a AST do objeto (`propertyOf(objectLiteral, container)` devolve a `Property`). Trocar o `RegExp` sobre `containerText` por: a `Property` do container tem `value.type === 'ObjectExpression'` e ALGUMA `properties[i].key.name ∈ identityKeys` no PRIMEIRO nível (nem `OR`, nem `NOT` — se quiser aceitar `AND`, só descendo em `AND`). Para `upsert`, exigir em `where` E em `create`. Acrescentar 3 casos ao `SELF_TEST_CASES` (OR, NOT, comentário) esperando `sem-identidade`. Aproveitar e fazer o mesmo para `tenantId`/`branchId` (hoje `includes`) — apertaria a regra 1 sem mudar nenhum resultado no baseline (100 queries, todas com `tenantId` literal no primeiro nível; confirmar rodando o gate).

Registro (não é defeito, é limite): `tenantWide.used` é marcado ANTES de conferir a identidade, então uma entrada cuja única consulta reprove por `sem-identidade` não é acusada de morta — correto, a violação já aparece.

### M3 · `PUBLIC_CUSTOMER_LOGIN=true` reprova o preflight dos QUATRO workers a menos que eles também recebam captcha + canal + ref do cofre

**Onde.** `services/api/src/config/release-capabilities.ts:695–701` (`releaseCapabilityIssues` → `PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED` quando a env PEDE `true` e `customerLoginPrerequisitesMet(values)` é `false`), chamado por `production-deploy-preflight.ts:95` para TODO serviço que roda o pré-deploy; `deploy/railway/capability-inventory.json` declara a chave nos 5 serviços.

**O cenário.** É a PRIMEIRA capacidade do catálogo cuja resolução lê envs que não são capacidade (`PUBLIC_CHECKOUT_CAPTCHA_PROVIDER/SECRET/SITE_KEY`, `CUSTOMER_OTP_CHANNEL`, `MESSAGING_PROVIDER_SECRET_REF`) — `PUBLIC_CARD_ONLINE`, `PUBLIC_PIX_ONLINE` etc. só leem outras capacidades (lista de `values.*` conferida no fonte). O captcha do checkout hoje é env da API. Quando o dono ligar `PUBLIC_CUSTOMER_LOGIN=true` (W6, pós-parede W2/W3), o inventário obriga a chave nos 5 serviços; `worker`, `worker-analytics`, `worker-outbound` e `kafka-consumer` vão avaliar `PUBLIC_CUSTOMER_LOGIN=true` sem captcha → issue → deploy dos 4 FALHA. É exatamente o vermelho da memória `ficar-de-olho-no-railway`, e o incidente de 18/09 citado no próprio inventário.

O fail-closed em si está certo e provado (`release-capabilities.spec.ts:147–230`: sem captcha, meio captcha, provedor inválido, sem canal, `fake`, `noop`, ref crua, ref `env:` → `false`; `PUBLIC_STOREFRONT` como cascata; recálculo pós-parede beta; matriz de paridade com `resolveCaptchaSetup`). O problema é só ONDE a contradição é cobrada.

**Correção (uma das duas, decidida agora e escrita no handoff da 1a e em `capability-inventory.json`):**
- (a) Cobrar `PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED` só no serviço que serve a rota (o papel de processo que o preflight já lê em `production-deploy-preflight.ts:167`, `FLEET_PROCESS_ROLE`), mantendo a RESOLUÇÃO fail-closed em todos (um worker sem captcha resolve `false` e segue — ele não expõe rota anônima). Teste: matriz `papel × pré-requisitos` no spec.
- (b) Manter como está e escrever no runbook W6 + no inventário que os 5 serviços recebem as 5 envs de pré-requisito junto com a chave. Mais frágil (o segredo do captcha replicado em 4 serviços que não o usam).
Recomendo (a).

### M4 · Três disposições LGPD declaradas em `retention-policy.ts` não têm executor, e nada obriga a 1b a escrevê-lo

**Onde.** `retention-policy.ts:1300–1313` (`store-customer-account` ARCHIVE_ONLY 730 d: "o servico de contas troca o telefone por lapide, apaga nome e enderecos, revoga sessoes e zera o saldo com um lancamento EXPIRE"), `:1696–1700` (`StoreOrderReview.comment` "REDIGIDO aos 365 dias pelo servico de avaliacoes"), e o item aberto do handoff 1a ("revogação de `StoreCustomerSession` na anonimização — decisão para a B2").

**Por que importa.** `public-order-ticket` é DELETE 180 d **com `NO_MONEY_ATTACHED_TICKET`** (`:810–821`): todo ticket com cobrança/estorno fica para sempre — e a avaliação dele, com o `comment` livre, fica junto (CASCADE só apaga com o ticket). Em produção com Pix/cartão, a maioria dos comentários NUNCA seria redigida sem o job de 365 d. A conta com telefone e nome só é anonimizada por um serviço que não existe. É a forma exata do que a casa chama "prova que não prova": política escrita, motor que não a executa, inventário (`docs/lgpd-inventario-dados-pessoais.md`) dizendo que executa.

**Correção.**
- Registrar as três como itens obrigatórios da tarefa da B2 (conta: anonimização por `lastLoginAt` + revogação de sessões; avaliação: redação do `comment` aos 365 d por `commentRedactedAt`) na §6 do plano e no DoD §8, com o nome do job e do spec que os provam.
- Uma trava barata JÁ na 1a: em `PersonalDataModelDeclaration` um campo opcional `executor: { module: string; symbol: string }` para toda declaração cujo recurso é `ARCHIVE_ONLY` ou cuja nota promete redação, e um teste em `retention-policy.spec.ts` que lê o módulo e exige o símbolo — hoje `it.todo` nomeado até a B2, e reprova a B2 que mergear sem o job. Sem isso, "ARCHIVE_ONLY + serviço" é promessa sem dono.

---

## 2. Achados MENORES

1. **`tenant-lifecycle.service.ts:1078–1107` (offboarding):** (a) `StoreCustomerSession` não é apagada/revogada — sobra um bearer válido apontando para uma conta redigida (hash-only, mas é uma linha a mais: `tx.storeCustomerSession.deleteMany({ where: { tenantId } })` na mesma transação, antes do `updateMany` da conta); (b) `updateMany({ where: { tenantId }, data: { erasedAt: now } })` re-carimba `erasedAt` de contas JÁ anonimizadas (o `$executeRaw` protege o telefone com `NOT LIKE '#%'`, o `updateMany` não) — acrescentar `erasedAt: null` ao `where`.
2. **`StoreCustomerAccount.preferredBranchId` sem FK nem CHECK** (`20260929120000_conta_do_cliente:38`): um modelo `tenant` guardando o id de uma filial sem `(tenantId, preferredBranchId) → Branch(tenantId, id) ON DELETE SET NULL`. Pode apontar para filial de outra rede até o serviço validar. Uma constraint composta `NOT VALID + VALIDATE` custa 4 linhas e o contrato já sabe classificá-la.
3. **`20260929160000_indice_telefone_do_ticket`:** `SET lock_timeout`/`statement_timeout` sem `LOCAL` vazam para a sessão do `migrate deploy` (as migrations seguintes no mesmo run herdam 15 min/5 s se não fizerem o próprio `SET LOCAL`). O precedente da casa faz igual; um `RESET statement_timeout; RESET lock_timeout;` no fim fecha a porta.
4. **`PublicOrderTicket_tenantId_storeCustomerAccountId_createdAt_idx` tem 63 caracteres** — exatamente o teto do PostgreSQL. Não trunca hoje, mas qualquer coluna a mais nesse índice vai truncar e criar a mesma deriva que o `migrate diff` já acusa em dois índices antigos. Se for mexer, nomear à mão (`map:`) com algo mais curto.
5. **`docs/releases/full-capability-sandbox.json` declara `PUBLIC_CUSTOMER_LOGIN=true`**, mas `FULL_CAPABILITY_REQUIRED_ADAPTERS` (`scripts/lib/release-candidate.mjs:298`) não tem adaptador de mensageria, e o ambiente da bateria não tem `CUSTOMER_OTP_CHANNEL=whatsapp|sms` nem `MESSAGING_PROVIDER_SECRET_REF`. Um `release:verify` do perfil full vai parar em `PUBLIC_CUSTOMER_LOGIN_PREREQUISITES_REQUIRED`. Ou o sandbox fica `false` até a B2 entregar o adaptador, ou a receita da bateria ganha as envs.
6. **Untracked na raiz do git:** `auditoria/loja-app-v5/` (7 `.md`, 517 KB, cópias byte a byte de `scratchpad/phase1/01…07`) e `pnpm-lock.yaml` (não é o lock do workspace, que é `restaurant-os/pnpm-lock.yaml`). Nenhum handoff os reivindica. O orquestrador NÃO pode `git add -A`; adicionar por caminho (memória `agente-que-quebra-e-o-git-add`).
7. **`App.tsx:471` `useRef(bootOpenedAt())`** avalia a chamada em TODO render (lê `sessionStorage` a cada render; após 12 h re-carimba a cada render — inócuo porque `useRef` ignora). `useState(() => bootOpenedAt())[0]` evita a leitura repetida. Cosmético.
8. **O relógio de boot muda a ameaça da isca, não a defesa:** um robô agora pode pré-semear `sessionStorage['shop:opened-at:v1']` com `Date.now() - 600000` e passar da isca no primeiro request. `elapsedMs` já era afirmação do cliente (o robô podia esperar 3 s), então NÃO é regressão — mas o comentário de `looksAutomated` no servidor deveria dizer que o campo é heurístico e citar a S-10.
9. **`check-public-store-isolation.mjs` `tenantId` por `includes`** (pré-existente, `:466`): comentário ou valor de string com `tenantId` satisfaz a regra 1. Entra na mesma correção estrutural de M2.
10. **Aprovação escrita do dono** para D1 (teto de bytes) e D24 (allowlist) e a criação de `PUBLIC_CUSTOMER_LOGIN=false`/`PUBLIC_TABLE=false` nos 5 serviços ANTES do merge (W6): os dois handoffs e o verificador já registram; continua pendente e nenhum gate local prova. O relógio D30 (24 h) só começa no deploy da loja — ainda não começou.

---

## 3. Ataques que NÃO acharam nada (para o orquestrador não repetir)

- Marcador `:end` duplicado depois do real: `indexOf` pega o primeiro → sem efeito. `:end` inserido ANTES do real encurta o bloco → hash muda → pega. Marcador dentro de template literal começando a linha com `// [freeze:` passa no regex de comentário, mas só serviria para encurtar (pega) ou depois do fim (inócuo).
- Indentação/espaço: nenhuma normalização além de CRLF → pega.
- Renomear arquivo hasheado → `ENOENT` → falha.
- Entrada da allowlist com `identityKeys: ['branchId']` → filtrada por `SCOPE_KEYS` → `sem-identidade` + `allowlist-invalida`. Entrada duplicada para o mesmo (arquivo, modelo, op) → a segunda morre → `allowlist-morta`. Entrada com `operation` fora de `OPERATIONS` → inválida e morta. Autorização não relaxa `sem-tenant` (conferido em `:466` antes do desvio) nem `include` (`travessia`). `count` está em `OPERATIONS` (`:244`) — os tetos da OTP por `count` serão varridos.
- `Coupon_one_welcome_per_branch_key WHERE "isWelcome" AND "active"` — `Coupon.active` existe (`schema.prisma:1435`), `branchId` é NOT NULL.
- `StoreCustomerAccount_phoneE164_check` com `'\+55…'` — `standard_conforming_strings` padrão → `\+` literal; a lápide `#` + 15 hex só com `erasedAt`; a anonimização do lifecycle carimba `erasedAt` no `updateMany` ANTES do `$executeRaw` na mesma transação → o CHECK não estoura.
- `LoyaltyLedgerEntry_one_per_ticket_kind_key` parcial e `Coupon_one_welcome_per_branch_key` parcial: o Prisma não os declara; o `migrate diff` do verificador confirma que não aparecem como deriva.
- `store-customer-address.extraPredicate` usa o alias `t.` como os predicados vizinhos (`:70`, `:917`) e passa em `SAFE_PREDICATE` (`:1722`; o spec valida).
- `customer.ts`: v2 com `remembered: true` e sem `expiresAt` não vence (deliberado, LGPD-06); v3 grava `expiresAt` sempre; `writeCustomer` lê v2 via `readCustomer` antes de escrever v3, então a migração não perde nome/telefone/endereço.
- `api-catalog.ts` importa `./api.ts` com extensão (como `customer.ts` importa `../format.ts`) — o `tsc` da loja aceita; não é importado por `App` (dist sem ele).

## 4. Ordem sugerida das correções
M1 (specs de congelamento — 1 agente, ~1 h, zero risco de conflito porque só toca os dois specs, marcadores em `create()`, `.gitattributes`) → M2 (gate, com 3 autotestes novos) → M3 decisão (a) no preflight + spec → M4 registro no plano/DoD + trava `executor`. Menores 1–2 cabem no commit da 1a; 3–5 podem esperar; 6 é do orquestrador no `git add`.
