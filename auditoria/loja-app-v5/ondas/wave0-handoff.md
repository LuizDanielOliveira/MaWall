# Wave 0 — handoff (Loja App v5): contract widening, scaffolding, payment-freeze proof, gate allowlist

Escrito em 29/09/2026 pelo agente da onda 0. Branch `feat/loja-app-v5` (repo root `C:/Users/Luiz/Documents/GitHub/MaWall`, monorepo em `restaurant-os/`). **Nada foi commitado nem adicionado ao índice** (regra da campanha: o orquestrador commita por onda). Toolchain: Node `v22.23.3` portátil em `C:\Users\Luiz\.mawall-toolchain\node-v22.23.3-win-x64`.

Atenção ao `git status`: ele também mostra arquivos do agente da onda 1a (`services/api/prisma/schema.prisma`, `tenant-isolation.contract.json`, sete pastas de migration `20260929*`, e `auditoria/loja-app-v5/`). **Não são meus** e não os toquei. Os seis arquivos de `docs/mockups/loja-app-v5/` continuam untracked (o plano manda commitá-los nesta onda — cabe ao orquestrador no `git add`; eles já são LF e agora estão pinados em `.gitattributes`).

---

## 1. O que foi criado / alterado (todos os arquivos)

Caminhos relativos a `restaurant-os/` salvo indicação.

### A. Orçamento de bytes (D1)
- `apps/menu/performance-budget.test.mjs` — `LIMITS` `entryJs 128 KiB`, `totalJs 256 KiB`, `css 96 KiB`, `fonts` mantido; cabeçalho pt-BR cita a decisão de 29/09/2026 ("teto de desenvolvimento; a PR final reaperta para medido + 8 KiB"), a regra "toda tela menos a Home é chunk próprio, afirmado por nome na PR que a cria" e "Home cresce ≤ 12 KiB Brotli". **Nenhum nome de chunk pré-registrado.**
- **Baseline medido nesta onda (Brotli q11 sobre o dist hermético):** `entryJs 81 427 B`, `totalJs 156 303 B`, `css 32 424 B`. O teto de +12 KiB da Home conta a partir de **81 427 B**.

### B. Contratos públicos (tipos + schemas + helper)
- `apps/menu/src/api.ts`
  - Tipos OPCIONAIS acrescentados (ausente/null = desligado): `Store.{tenantRef, network, branchLabel, tagline, variants{home,product,checkout}, banners[], stories[], openingHours[], location, rating, loyalty, schedule, delivery{extraMinutes,freeAboveCents}, upsellProductIds[], newBadgeDays, tracking{showsItems,showsCourier,showsMap}, welcomeCoupon}`, `Store.fulfillment.table?`, `Store.capabilities.{customerLogin,reviews,loyalty,branches,couponsList,table}?`; novos tipos exportados `StoreBanner`, `StoreStory`, `StoreOpeningHour`; `MenuCategory.note?`, `MenuItem.{tags?, isNew?, builderKind?}`, `ModifierGroup.pricingMode?`, `ModifierOption.imageUrl?`; `TrackedOrder.{acceptedAt, readyAt, dispatchedAt, deliveredAt, items[]{name,quantity,unitCents}, courier{firstName,vehicle}, courierPosition{latitude,longitude,at}, mapImageUrl, review{rating}, serviceMode, tableLabel}?`.
  - **Helper exportado:** `export const publicRequest = request;` e `export const PUBLIC_READ = READ;` (apelidos do mesmo objeto de função — não wrapper — para `error-boundary-contract.test.mjs` continuar lendo `requestInit.body === undefined` e `schema: <nome>` de UMA implementação). Fatia de pagamento intocada (tipos `PaymentIntent…CardChallenge`, `api.placeOrderSnapshot`, `api.track`, `sealCardIntoSnapshot`, `newClientRequestId`).
- `apps/menu/src/public-response-schemas.ts`
  - Helpers novos: `optionalBoolean`, `optionalFiniteNumber`, `optionalStringArray`.
  - `storeResponseV1`: valida cada campo novo SÓ SE VIER (tipo errado derruba; ausente/null passa; chave desconhecida continua passando).
  - `menuResponseV1`: `categories[].note`, `items[].tags/isNew/builderKind`, `modifierGroups[].pricingMode`, `options[].imageUrl`.
  - `trackedOrderResponseV1`: as 11 chaves novas entraram na lista OPCIONAL de `allowedKeys` + validação campo a campo (marcos são `timestamp`; `items` com `moneyCents`; `courierPosition.at` timestamp). Comentário D30 ao lado da lista. `exactKeys(acao, …)` e o enum `paymentStatus` **byte-idênticos**.
  - **Novo schema `branchesResponseV1`** (`public.branches.response.v1`) + tipo `StoreBranchSummary` para `GET /s/:slug/branches`: envelope exato `{ branches }`, filial tolerante, `latitude/longitude` opcionais (S-15).
- `apps/menu/src/api-catalog.ts` (novo) — esqueleto: `apiCatalog.branches(slug, { signal? })` → `publicRequest<{branches: StoreBranchSummary[]}>('/s/:slug/branches', undefined, { ...PUBLIC_READ, schema: branchesResponseV1 })`. Compila, **não é importado por `App`** (não aparece no dist). `coupons()`/`table()` entram nas ondas das telas.
- `apps/menu/public-response-schemas.test.mjs` — 4 testes novos: loja v5 (ausente/presente/22 casos de tipo errado/chave desconhecida), cardápio v5, acompanhamento v5 (11 chaves uma a uma + negativas `destination/plate/phone/document/customerName`), filiais irmãs.

### C. Folhas CSS novas (camada `screens`)
- `apps/menu/src/shop-app.css`, `shop-catalog.css`, `shop-account.css` — cada uma `@layer screens { }` vazia com cabeçalho dizendo qual família de tela vai morar nela.
- `apps/menu/css-cascade.test.mjs` — `LAYER_OF` + `IMPORTANT_BUDGET = 0` para as três.
- `apps/menu/src/main.tsx` — três imports depois de `checkout-experience.css` e antes de `error-boundary.css`/`shop-accessibility.css`. `shop-tokens.css` não precisou mudar (a camada `screens` já estava declarada).

### D. Dicionários novos
- `apps/menu/src/strings-app.ts` (`export const ta = {} as const`), `strings-catalog.ts` (`tp`), `strings-account.ts` (`tu`) — vazios, com cabeçalho dizendo quais telas os usam.
- `apps/menu/dictionary-keys.mjs` — `DICTIONARIES` ganha as três entradas.
- `apps/menu/dictionary-keys.test.mjs` — teste novo: os três aparecem no plano com `renamed: 0`, não são `kept`, e só `t`/`ct` renomeiam algo.

### E. Extração da pill da sacola
- `apps/menu/src/components/BagBar.tsx` (novo) — `MobileOrderBar` movido byte a byte (157 linhas com o cabeçalho), imports próprios.
- `apps/menu/src/components/OrderPanel.tsx` — o bloco saiu; `export { MobileOrderBar } from "./BagBar";` no fim; import do React reduzido a `useLayoutEffect, useRef` (`useEffect/useState` só a pill usava). `MenuScreen.tsx` continua importando de `OrderPanel` sem mudança.

### F. `customer.ts` v3 (agenda de endereços)
- `apps/menu/src/state/customer.ts` — `CustomerMemory.addresses: SavedAddress[]` (`SavedAddress = StoredAddress & { id, label }`), `MAX_SAVED_ADDRESSES = 3`, `EMPTY_CUSTOMER.addresses = []`; novos exports `newSavedAddressId()`, `upsertSavedAddress(list, entry)` (edita no lugar por `id`; novo entra no fim; cheia → a mais antiga sai; inválido → lista igual), `removeSavedAddress(list, id)`; `hasStoredCustomer` também considera a agenda. **Migração v2→v3:** chave nova `shop:customer:v3`; a antiga `shop:customer:v2` é lida como fallback (com `addresses: []`) e **não é apagada na leitura**; a primeira escrita grava v3 e remove a v2 (depois de o `setItem` novo ter sucesso); `forgetCustomer` e `writeCustomer(remember=false)` apagam as duas. Todos os exports anteriores mantidos.
- `apps/menu/src/state/customer.test.ts` — `fakeStore` virou por-chave; 12 testes novos (migração, agenda, teto, saneamento, upsert/remove, vencimento, esquecer).

### G. Relógio de boot (S-10)
- `apps/menu/src/state/boot-clock.ts` (novo) — `BOOT_CLOCK_KEY = 'shop:opened-at:v1'` (sessionStorage), `BOOT_CLOCK_MAX_AGE_MS = 12 h`, `bootOpenedAt(storage?, nowEpoch?, nowPerf?)` devolve o instante da primeira abertura desta aba **na linha do tempo do `performance.now()`** (`nowPerf - idade`), para que `performance.now() - openedAt.current` dentro do bloco congelado `submit` já inclua o tempo anterior ao F5. Carimbo ausente/ilegível/futuro/velho → recomeça agora e regrava; storage bloqueado → comportamento antigo.
- `apps/menu/src/state/boot-clock.test.ts` (novo) — 6 testes (inclui o cenário "Pedir de novo em 1,2 s a partir de boot frio → elapsedMs ≥ 3000").
- `apps/menu/src/App.tsx` — **só** o import `bootOpenedAt` e o inicializador `const openedAt = useRef(bootOpenedAt());` (com comentário S-10). Os blocos `completePlacement/sendFrozen/recoverOrder/submit` byte-idênticos (provado pelos hashes abaixo).

### H. Prova do congelamento (§4.4)
- Marcadores inseridos UMA vez (comentários `// [freeze:<nome>:start] …` / `// [freeze:<nome>:end]`):
  - `apps/menu/src/App.tsx`: `completePlacement` (85 linhas), `sendFrozen` (95), `recoverOrder` (27), `submit` (238).
  - `services/api/src/public-store/public-order.service.ts`: `create:payment-intent` (108 — de `const payment = resolvePaymentIntent(` até o `}` de `if (exigePrePagamento && !pagaAntes)`), `create:payment-reserve` (33 — `const cardChargeId =` até `reservarPrePagamento(...)`), `reservarPrePagamento` (19), `emitirPixSeNecessario` (55), `cobrarCartaoSeNecessario` (229).
  - `services/api/src/public-store/payment-intent.ts`: `resolvePaymentIntent` (223).
  - `services/api/src/public-store/public-store.controller.ts`: `store:onlinePayment` (64), `store:onDeliveryPayment` (26).
- `apps/menu/payment-rail-freeze.test.mjs` (novo, na RAIZ de `apps/menu` — ver deviação 1) — SHA-256 (CRLF→LF) dos 4 blocos de `App.tsx` e dos 7 arquivos inteiros (`state/card-tokenization.ts`, `state/online-payment.ts`, `state/public-order-transaction.ts`, `state/serial-poll.ts`, `public/3ds.js`, `public/3ds.html`, `serve.mjs`); também garante que todo marcador tem constante e que `Math.round(performance.now() - openedAt.current)` continua DENTRO de `submit`.
- `services/api/src/public-store/payment-rail-freeze.spec.ts` (novo) — mesmo mecanismo para os 8 blocos do servidor; cabeçalho diz que hash diferente exige aprovação escrita do dono citada no cabeçalho.
- `C:/Users/Luiz/Documents/GitHub/MaWall/.gitattributes` — 11 arquivos hasheados pinados `text eol=lf` + `restaurant-os/docs/mockups/loja-app-v5/*.html` e `support.js`. Verificado com `git ls-files --eol`: todos `i/lf w/lf attr/text eol=lf`. **Nenhum arquivo precisou de conversão** (já eram LF no working tree). Exceção fora da lista: `scripts/check-public-store-isolation.mjs` estava CRLF no working tree (índice LF) — convertido para LF para o diff mostrar só a mudança real (476+/17−).

Hashes gravados (para o revisor conferir contra as constantes):

| Bloco / arquivo | SHA-256 |
|---|---|
| App.tsx `completePlacement` | `5d2f3832a8a0502fdbc9c9a74e5648ab71bda17757a954f197892ea35ac7325e` |
| App.tsx `sendFrozen` | `bc8f01853702a07c52554c42822c71b31fd1c3e31852a2106945faf05427926c` |
| App.tsx `recoverOrder` | `2eab53373323cdd8813cc8715b09f50c4c66fef35d8cbc6ca7b6b37504b9304b` |
| App.tsx `submit` | `21b92f9d0fde87a5b02fbd03f42e14b1d412dfef95225edb4a3e777ed6352657` |
| `state/card-tokenization.ts` | `98417c26c6e1c1b65fc41ffb26a077eab2eed08c0ca24dc1fbc8311c6f14ad2d` |
| `state/online-payment.ts` | `bd38861860a24bcb2d8a009e8c655c97c497ccae82547442cb2f0b47eb9fd528` |
| `state/public-order-transaction.ts` | `d5bfdc679a3ad071d5dcf9509be7ddfca8af3c16db9d248c05997159509f622b` |
| `state/serial-poll.ts` | `378bebc70ac7c9def0c128f4faf109a6b83b2bc268cd20a9a0e110fddcd5f36a` |
| `public/3ds.js` | `6eb13ed9edeabc38888cf1ddbc6babbb5cf62576fc9ce322497c042fdff7448b` |
| `public/3ds.html` | `7cb772adfdd0814d7f91df461c1e5eefd385ce7e4700ff5a7c1b6e38d74c2487` |
| `serve.mjs` | `b5d6dc5b684651b1c8a8f18c1f76ed7e753eaa62d0708a0bded31e5c6ec8d429` |
| service `create:payment-intent` | `a800926f010b1f5de258fe39e404cf7355dd139180f8c9b34187bfb1bd0b470e` |
| service `create:payment-reserve` | `1b79ef0f1e7b94ef8bd4b198f140e9bf27868956a24be2f24e621c88bfbf9782` |
| service `reservarPrePagamento` | `5b9bc5f51891cd2087cb3bf07a9d3b272123fbeb5840d239a5193bf8726112e4` |
| service `emitirPixSeNecessario` | `c34c325b1c2ccfc56a357d87991f01c1f38c9e714ad1441d2d46fb4904cf800e` |
| service `cobrarCartaoSeNecessario` | `b53d90d2d1fdd7d7dafcc8b7cf9d8fcccd488166ba63a0377e3caba7e986462f` |
| payment-intent.ts `resolvePaymentIntent` | `6fbd03dc03f8ad6769cf085da6e13d5031886972911411537b34c62e55172a4e` |
| controller `store:onlinePayment` | `5976ad7c109c8c0d36f1cd014f22d3bffe700ce2487b1f93394bfe2ba175b126` |
| controller `store:onDeliveryPayment` | `edc5d624cbeb57c8e2a70c13e43ee1f058aaefca8af49c611c75cf07502cf7c1` |

### I. Gate de isolamento — `TENANT_WIDE_ALLOWLIST` (D24)
- `scripts/check-public-store-isolation.mjs`
  - Nova lista `TENANT_WIDE_ALLOWLIST = []` (ZERO entradas) com doc; forma de entrada: `{ file, model, operation, identityKeys: string[], reason (≥40 chars) }`.
  - `analyzeSource(rel, text, allowlist, tenantWideAllowlist = [])`: para chamada casada por (arquivo, modelo, operação), **relaxa só `sem-branch`**; `sem-tenant` continua; nova regra **`sem-identidade`** quando nenhuma `identityKeys` aparece como palavra inteira no container que decide (`where`, `data`, ou `where`+`create` no `upsert`); `include` continua `travessia`.
  - `invalidTenantWideEntries()` → `allowlist-invalida` (sem chave de identidade válida — `tenantId/branchId` não contam —, `reason` curta, operação desconhecida); `deadEntries(list, nome)` → `allowlist-morta` para AS DUAS listas (compartilhada entre `main` e o autoteste).
  - 12 casos novos em `SELF_TEST_CASES` (positivo e negativo por regra; `sem-tenant` não relaxado; substring não conta; `create`/`upsert`; `include`; autorização não herdada por outro arquivo; entrada morta; entrada usada; entrada inválida). Autoteste: **20 casos OK**. Fixtures usam `Branch` e `PublicOrderTicket` (já no contrato); os modelos da conta do cliente entram com as entradas reais na onda 1b.
- `scripts/tests/check-public-store-isolation.test.mjs` (novo; entra no glob `check:recovery-contract`) — roda `--selftest` (exige ≥ 20 casos), roda o gate inteiro (exige `0 violacoes` e `0 leitura(s) de tenant inteiro autorizada(s)`), e lê no fonte as duas regras novas.

---

## 2. Contratos que os outros agentes precisam saber

- **Transporte para módulos novos da loja:** `import { publicRequest, PUBLIC_READ } from "./api.ts"` — mesma assinatura de `request<T>(path, init?, { retry?, timeoutMs?, signal?, schema? })`. Nunca mande `Authorization` a rotas cacheáveis (S-21); o módulo da conta terá o próprio transporte com Bearer.
- **Esqueleto do catálogo:** `import { apiCatalog } from "./api-catalog.ts"` → `apiCatalog.branches(slug)`. Só chamar quando `store.capabilities.branches === true`. Rota do servidor (`public-catalog.controller.ts`) ainda não existe — onda 1b.
- **Schemas:** `branchesResponseV1` exportado de `public-response-schemas.ts`; novas chaves de `trackedOrderResponseV1` já aceitas (a API pode começar a emiti-las ≥ 24 h após o deploy desta loja — D30; **o relógio começa no deploy desta onda**).
- **Tipos:** `Store` v5 (todos opcionais), `StoreBanner`, `StoreStory`, `StoreOpeningHour`, `StoreBranchSummary`, `TrackedOrder` v5. `variants.*`, `builderKind`, `pricingMode`, `targetKind`, `serviceMode` são `string | null` de propósito (valor desconhecido cai no padrão na tela).
- **CSS:** as três folhas novas são camada `screens`; `IMPORTANT_BUDGET 0`; `font-size` só `var(--store-text-*)`. Quem cria regra escreve DENTRO do `@layer screens { }` já aberto.
- **Dicionários:** `ta` (`strings-app.ts`), `tp` (`strings-catalog.ts`), `tu` (`strings-account.ts`) — chaves só por acesso estático `ta.x.y` (senão o renomeador as trata como dado).
- **Sacola mobile:** `MobileOrderBar` mora em `components/BagBar.tsx`; `OrderPanel` reexporta.
- **Identidade do cliente:** `readCustomer().addresses` (≤ 3), `upsertSavedAddress`/`removeSavedAddress`/`newSavedAddressId`, gravação via `writeCustomer({ addresses }, storage, true)`. Chaves de storage: `shop:customer:v3` (nova), `shop:customer:v2` (legado, só leitura).
- **Relógio de boot:** `sessionStorage['shop:opened-at:v1']` (epoch ms). A tela do checkout (onda 2) que vai recusar envio com `< 3000 ms` deve ler `performance.now() - openedAt.current` — nunca resetar a chave.
- **Congelamento:** quem editar `App.tsx`, `public-order.service.ts`, `public-store.controller.ts` ou `payment-intent.ts` **não pode tocar nada entre `[freeze:*:start]` e `[freeze:*:end]`** (nem indentação). Os dois specs entram em todo gate de onda. Nomes dos blocos acima.
- **Gate de isolamento:** onda 1b acrescenta as SUAS linhas em `TENANT_WIDE_ALLOWLIST` (append-only) com `identityKeys` conforme a tabela do plano §3.2 (ex.: `storeCustomerSession.findFirst` → `['tokenHash']`; `publicOrderTicket.findMany` em `me-orders` → `['storeCustomerAccountId']`). Entrada sem consulta correspondente reprova no mesmo instante; `reason` ≥ 40 caracteres.
- **Orçamento:** baseline Home `81 427 B` Brotli. Cada tela nova = chunk lazy com nome afirmado em `performance-budget.test.mjs` na PR que a cria.
- **Env keys:** nenhuma nova nesta onda.

---

## 3. Gates executados (comandos exatos, tail e duração)

Prelúdio Bash: `export PATH="/c/Users/Luiz/.mawall-toolchain/node-v22.23.3-win-x64:$PATH"` (`node -v` → `v22.23.3`); para a API também `DATABASE_URL`/`TEST_DATABASE_URL=postgresql://restaurant:restaurant@127.0.0.1:5432/restaurant_os`, `REDIS_URL=redis://127.0.0.1:6379`.

1. `pnpm --filter @restaurant-os/menu typecheck` — **PASS**, 8,7 s
   ```
   $ tsc --noEmit
   real	0m8.704s
   ```
2. `pnpm --filter @restaurant-os/menu test` — **PASS** (sem dist na 1ª rodada: 1068/1069, falha em `boot-clock.test.ts` por erro aritmético MEU no teste — 9 500 vs 9 460 ms; corrigido; re-rodada abaixo com o dist já presente)
   ```
   # tests 1069
   # pass 1069
   # fail 0
   # skipped 0
   real	0m43.280s
   ```
3. `node ./scripts/check-frontend-contracts.mjs --app=menu` (constrói o dist hermético e roda a suíte com `MENU_ARTIFACT_REQUIRED=1`) — **PASS**, 1 min 31 s
   ```
   dist/assets/index-Ce1i4qxg.js                                     307.81 kB │ gzip: 95.85 kB
   ✓ built in 17.46s
   ...
   ok 66 - bundle publico respeita budgets de JS, CSS e fontes
   ...
   # tests 1069
   # pass 1069
   # fail 0
   real	1m30.871s
   ```
   Medição Brotli do dist: `entryJs 81427 totalJs 156303 css 32424`.
4. `node ./scripts/check-frontend-secret-exposure.mjs` — **PASS**, 0,5 s
   ```
   PASS frontend secret exposure: storefront e admin sem token secreto, sem token temporario, sem access_token nao-publico e sem source map.
   ```
5. `node ./scripts/check-public-store-isolation.mjs` (= `pnpm check:public-store-isolation`) — **PASS**, 0,75 s
   ```
   [public-store] autoteste do gate: 20 casos OK (inclui a leitura cross-tenant que a versao anterior aprovava).
   [public-store] 35 arquivos, 100 queries analisadas, 0 violacoes, 2 varredura(s) global(is) autorizada(s), 0 leitura(s) de tenant inteiro autorizada(s).
   [public-store] OK — baseline zero mantido.
   ```
   `node --test scripts/tests/check-public-store-isolation.test.mjs` — **PASS** `# tests 3 / # pass 3 / # fail 0`.
6. `pnpm --filter api exec jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze` — **PASS**, 6,8 s
   ```
   Test Suites: 1 passed, 1 total
   Tests:       10 passed, 10 total
   Time:        1.627 s
   ```
7. `pnpm --filter api typecheck` — **PASS**, 56,7 s
   ```
   $ tsc --noEmit -p tsconfig.build.json
   real	0m56.699s
   ```
8. Verificação EOL: `git ls-files --eol` nos 11 arquivos pinados → todos `i/lf w/lf attr/text eol=lf`; `file` nos mockups → LF (sem "CRLF line terminators").

Não rodei `pnpm --filter api test` inteiro (o plano lista; a tarefa pediu só o spec de congelamento + typecheck) nem `pnpm gate:local` (reservado à PR).

---

## 4. Deviações do plano, com motivo

1. **`payment-rail-freeze.test.mjs` na RAIZ de `apps/menu`, não em `apps/menu/src/`.** O script `test` do pacote é `node --test ./src/*.test.ts ./src/state/*.test.ts ./src/courier/*.test.ts ./*.test.mjs` — um `.mjs` dentro de `src/` **não seria executado por nenhum gate**. Todos os outros `.test.mjs` da loja moram na raiz; segui a convenção. O caminho citado no spec da API e nos comentários é o real.
2. **Card block do `create()` = DOIS blocos** (`create:payment-intent` e `create:payment-reserve`). Entre eles há ~280 linhas de admissão/escrita que a onda 1b/1c precisa editar (agendamento por settings, mesa). Congelar o trecho inteiro impediria a campanha; congelar só a resolução da intenção deixaria a reserva da cobrança de fora. Os dois blocos cobrem tudo que fala de pagamento no `create()`.
3. **`customer.ts` v3 usa chave nova (`shop:customer:v3`) em vez de bumpar `version` na mesma chave.** Motivo: até a primeira escrita v3, um rollback do bundle encontra a memória v2 intacta; com `version: 3` na chave antiga o bundle velho perderia a memória na hora. O endereço confirmado NÃO vira entrada da agenda (etiqueta inventada seria mentira). Perda aceita: depois da primeira escrita v3 o bundle antigo não vê mais nada — mesma perda que o TTL de 30 dias já impõe.
4. **`branchesResponseV1` mora em `public-response-schemas.ts`** (não em `api-catalog.ts`) para reusar os validadores privados e seguir a convenção "todo contrato de resposta neste arquivo". Fica depois de `trackedOrderResponseV1`; a fatia de pagamento é byte-idêntica.
5. **`publicRequest` é apelido (`= request`), não wrapper**, para `error-boundary-contract.test.mjs` continuar provando uma única implementação. `PUBLIC_READ` acompanha.
6. **`scripts/check-public-store-isolation.mjs` convertido para LF** (estava CRLF no working tree, índice LF) — fora da lista de pinos, mas sem isso o diff era o arquivo inteiro.
7. **Docs de `docs/mockups/loja-app-v5/`**: não toquei (o plano dizia "commit the six untracked files"; commitar não é comigo). Pinados em `.gitattributes`.
8. Corrigi um teste meu (`boot-clock.test.ts`, aritmética 9 500 → 9 460 ms) depois da primeira rodada vermelha — registrado acima.

---

## 5. Itens abertos

- **Deploy da loja e carimbo do relógio D30**: o plano manda deployar o storefront após a onda 0 e registrar o timestamp; a API só pode emitir as 11 chaves novas de `GET /t/:token` ≥ 24 h depois. Fora do meu escopo (sem acesso a deploy nesta tarefa).
- **Aprovação escrita do dono** para D1 (teto de bytes) e D24 (allowlist) — o plano exige; os cabeçalhos citam a decisão de 29/09/2026 como a tarefa mandou, mas a assinatura do dono não está registrada neste handoff.
- `pnpm --filter api test` completo não foi rodado nesta onda (só o spec de congelamento + typecheck). O orquestrador pode rodá-lo no gate da PR.
- `totalJs` medido (156 303 B) já estava **acima** do teto antigo de 152 KiB (155 648 B) por ~650 B — ou seja, o dist da onda 0 só passa graças ao teto D1. Registro para a re-decisão pós-onda 2a.
- Nenhum arquivo do agente 1a foi lido ou alterado; meu gate rodou verde contra o `tenant-isolation.contract.json` já modificado por ele (35 arquivos, 100 queries).
