# A — O pagamento continua funcionando?

Analista: frente A (pagamento). Worktree limpo de `origin/main` em `C:/Users/Luiz/Documents/GitHub/MaWall-analise-20261001` (HEAD 93a5a9d9). Delta analisado: `1ed8e8ad..93a5a9d9`. Data: 01/10/2026.

Critério do dono: o que conta é se o pagamento FUNCIONA (Pix e cartão de ponta a ponta, sem cobrança dupla, sem pedido perdido e sem vazar dado de cartão). Mexer no código não é, por si, um defeito.

> Observação de contexto: durante a análise, `origin/main` andou para **6a7196bd** ("senha mínima de cinco caracteres", 9 arquivos de conta/senha, nada de pagamento). Às 14:19 UTC a API de produção já respondia `releaseSha="6a7196bd…"` (log da Railway). As leituras de produção abaixo foram feitas nesse SHA. O código analisado é 93a5a9d9, e o diff 93a5a9d9→6a7196bd não toca em pagamento (`git diff --stat 93a5a9d9 6a7196bd`).

---

## 1. Veredito

**Pix online: FUNCIONA (medido).** O servidor de Pix (cobrança, QR, conciliação, liquidação, liberação, expiração) não mudou. Os testes unitários passam. O gate de navegador de recuperação passou nos 2 cenários de Pix, com 1 pedido e 1 cobrança, a mesma chave e retentativa sem token. Para chegar a esse resultado foi preciso adaptar 1 linha do gate, que estava velho; ver A-1.

**Cartão online (cartão novo): O CÓDIGO FUNCIONA CONTRA DUBLÊ, MAS NENHUM GATE DA CASA PROVA ISSO HOJE, e o caminho real com o SDK do Mercado Pago NÃO FOI VERIFICADO.**
- O servidor de cobrança de cartão só ganhou um ramo novo, opcional, da carteira. Com cartão novo, payload, chave de idempotência e valor continuam os mesmos.
- A tela mudou de forma funcional. Escolher cartão agora abre uma "página do cartão", e o botão **Confirmar cartão** só habilita quando os 3 campos seguros emitem `validityChange` com `errorMessages: []`. Sem essa confirmação a barra mostra "Adicionar cartão" no lugar de "Fazer pedido".
- Os dois gates de navegador que provavam o cartão (`check-menu-browser-quality` e `check-menu-payment-recovery`) **REPROVAM em 93a5a9d9**. O dublê do SDK nunca emite `validityChange`, então o roteiro não passa da página do cartão.
- Corrigi o dublê numa cópia temporária, fora do repositório, para emitir `validityChange` como diz a documentação oficial do SDK. Com isso, os 3 cenários de recuperação (Pix sem e com reload, cartão com reload) passaram: 1 pedido, 1 cobrança, mesma chave, retentativa sem token de cartão.
- Conclusão: o código está coerente com o contrato documentado do SDK, mas nenhuma prova da casa cobre isso, e a loja real não pôde ser exercitada (ver §4).

**Cobrança dupla / pedido perdido: NÃO ENCONTREI caminho novo.** A chave de idempotência continua `charge.id`. A convergência sem rede (PAID/FAILED/marcador de valor) continua antes de qualquer chamada nova. A retentativa do navegador não reenvia token (medido: `retryWithoutCardToken: true`, `chargesCreated: 1`).

**Vazamento de cartão (PCI): NÃO.** Nenhum PAN ou CVV passa pelo nosso JS ou pelos nossos servidores, inclusive na carteira nova. O CVV do cartão salvo é digitado num campo seguro do MP (`createCardToken({cardId})`), e o servidor recebe apenas token e `savedCardId`.

**Carteira / cartão salvo (novo): está ATIVA NA PLATAFORMA em produção** (`CUSTOMER_SAVED_CARDS_ENABLED=true`). Isso contradiz a promessa escrita no próprio spec de congelamento ("fica OFF até prova controlada do PSP"). Hoje, a única coisa que separa um cliente da API de customers/cards do Mercado Pago em produção é um interruptor por filial em Configurações. Ver A-2.

---

## 2. O que foi executado (comandos e saída real)

Todos os comandos rodaram no worktree com Node 22.23.3 portátil.

| # | Comando | Resultado |
|---|---|---|
| 1 | `apps/menu: node --test ./payment-rail-freeze.test.mjs` | **6/6 pass** |
| 2 | `services/api: jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze` | **1 falha / 22 pass**: `services/api/src/payments/** mudou: 47 arquivo(s) (esperava 46), sha256 do manifesto 95eee35b…` |
| 3 | `jest … src/payments` | **50 suítes, 955/955 pass** (30 s) |
| 4 | `jest … src/public-store` | **67/69 suítes, 992/993 testes**. FAIL: `payment-rail-freeze.spec.ts` (item 2) e `store-appearance.spec.ts` (`TypeError: Reflect.getMetadata is not a function`, a suíte nem roda) |
| 5 | `apps/menu: node --test` com 24 arquivos de pagamento/checkout (card-payment-form, payment-selector, card-tokenization, online-payment, public-order-transaction, pix-resume-contract, order-transaction-contract, paid-seal, refund-pending, 3ds-challenge-origin, wallet, card-form, checkout-failure, checkout-rules, serial-poll, payment-status-contract, checkout-account-gate.adversarial, checkout-dispatch, checkout-continuity/preparation/experience, active-strip-recovery, lazy-recovery, table-checkout) | **248 testes: 247 pass, 0 fail, 1 skip** (o skip era `3ds.js` minificado com `dist` ausente; com o `dist` construído, a suíte completa passa nesse item) |
| 6 | `apps/menu: node --test` (script `test` completo) | 1360 testes: 1354 pass, **6 fail, nenhum de pagamento** (cascata CSS ×5 e orçamento de bundle ×1; ficam para as frentes de design/desempenho) |
| 7 | `vite build` em `apps/menu` (loja + courier) | OK. O `dist` ficou no worktree para os gates |
| 8 | PowerShell: `node ./scripts/check-menu-payment-recovery.mjs --report=.tmp/menu-payment-recovery.json` | **FAILED** no 1º cenário: `MENU_TAP_FAILED:.shop-co__consent[0]: elemento inexistente` |
| 9 | O mesmo gate com o toque no consentimento condicional (cópia temporária) | Pix ×2 **PASS**. Cartão **FAILED**: `.shop-co__block input[type=tel][0]: elemento sem area visivel` (o contato fica escondido na página do cartão) |
| 10 | + toque em `.shop-cardpay__confirm` | Cartão **FAILED**: `.shop-cardpay__confirm[0]: controle desabilitado` |
| 11 | + dublê do SDK emitindo `validityChange` (`errorMessages: []` com 16/4/3 dígitos) | **PASS nos 3 cenários** (ver abaixo) |
| 12 | PowerShell: `node ./scripts/check-menu-browser-quality.mjs --include-conditional-online-payment --journey=card-online --journey=pix-online` (gate da casa, sem alteração) | **MENU_BROWSER_QUALITY_FAILED**: `mobile/card-online` e `desktop/card-online` com `MENU_TAP_FAILED:.shop-co__block input[type='tel'][0]: elemento sem area visivel`. pix-online chegou à confirmação ("Pague com Pix", R$ 32,00). Também reprovou o PUB-03: INP 264 a 272 ms acima de 200 ms, e controles obstruídos no desktop (fora do escopo de pagamento) |

Resultado do item 11 (`.tmp/menu-payment-recovery-adapted3.json`, copiado para `scratchpad/analise-20261001/gate-adaptado/`; `sourceSha 93a5a9d9`, `realProviderWrites: 0`):

| Cenário | status | attempts | ordersCreated | chargesCreated | sameKey | sameSnapshotWithoutOneUseCardToken | retryWithoutCardToken (= retryHadCardToken **false**) | confirmationReached | cardTokenAbsentFromProductStorage |
|---|---|---|---|---|---|---|---|---|---|
| pix-online, sem reload | PASS | 2 | 1 | 1 | true | true | true | true | true |
| pix-online, com reload | PASS | 2 | 1 | 1 | true | true | true | true | true |
| card-online, com reload | PASS | 2 | 1 | 1 | true | true | true | true | true |

As cópias adaptadas (`_analise-recovery-tmp.mjs`, `_analise-quality-tmp.mjs`) foram tiradas do worktree e estão em `scratchpad/analise-20261001/gate-adaptado/`. A diferença para os originais é de 4 linhas: consentimento opcional, toque em Confirmar cartão e 2 linhas no dublê emitindo `validityChange`.

---

## 3. O que mudou em pagamento, arquivo por arquivo (1ed8e8ad → 93a5a9d9)

### Servidor: `services/api/src/payments/**`
| Arquivo | Mudança | Pode quebrar o quê? |
|---|---|---|
| `mercadopago-wallet.client.ts` (novo, 269 linhas) | Cliente da carteira: `POST/GET /v1/customers`, `/customers/search`, `/customers/{id}/cards`, `DELETE`, `GET /v1/card_tokens/{id}`. Timeout de 8 s, resposta limitada a 128 KiB, nunca loga o corpo do PSP. Qualquer status fora de 2xx vira `CUSTOMER_CARDS_UNAVAILABLE` (503) ou `CUSTOMER_CARD_INVALID` (400). Prova de posse por `metadata.mawall_store_customer_profile` + e-mail + `live_mode` | Só a carteira. Não é chamado no caminho de cartão novo nem no de Pix |
| `payment-profile-recovery.ts` (novo) | Escopo do cofre para o e-mail cifrado de recuperação do customer no PSP | Só a carteira (purga LGPD) |
| `payment-charges.service.ts` (+28) | `chargeReservedCard` aceita `resolveSavedCustomer?`. Quando presente, confere `accountRef`/ambiente contra o emissor congelado e manda `payerCustomerId`, `paymentMethodId`/`issuerId` do cartão salvo e e-mail verificado | Com cartão novo: `undefined` e payload idêntico ao anterior (teste `sends trusted wallet metadata…`). Ressalva em A-5: a chamada fica DENTRO do `try`, e uma falha vira `unknown` |
| `mercadopago-card.client.ts` (+3) | `payer: { type: 'customer', id }` só quando há `payerCustomerId` | Nada para cartão novo |
| `mercadopago-card.registry.ts` (+24) | `walletFor(scope)`: mesma conta do MP, exige chave pública do mesmo ambiente do token | Nada para cartão novo/Pix |
| `card-online-provider.port.ts` (+2), `payments.module.ts` (+1, exporta o registry) | Tipagem e DI | O grafo de DI subiu em produção (API SUCCESS) |

Não mudaram (conferido com `git diff --stat`): `pix-charge-reconciler.monitor.ts`, `refund-intent.service.ts`, `settlement/**`, `mercadopago.client.ts` (Pix), webhooks MP/PagSeguro, `online-pix-policy.ts`, `online-card-policy.ts`, `payment-intent.ts`, `store-account-gate.ts`, `public-order-expiry.service.ts`, `public-order-tracking.ts`.

### Servidor: `public-store`
- `dto/create-public-order.dto.ts`: `card.savedCardId?` (regex `^[A-Za-z0-9_-]{1,128}$`), `orderProtocol: 'v5'`, `customerContextRef`, `tableContextRef`, `privacyNoticePresentedVersion`. **Nenhum campo de PAN/CVV.**
- `public-order.service.ts:740-748`: `savedCardId` é recusado (`CUSTOMER_CARD_INVALID`) sem v5, sem conta, sem `customerContextRef` igual ou com `CUSTOMER_SAVED_CARDS_ENABLED !== 'true'`. Em `:2584-2600` a fase 2 injeta `resolveSavedCustomer` só quando há `savedCardId`. Em `:2804-2836` (`preflightSavedCard`) a carteira é validada ANTES de criar ticket/estoque/cobrança, e o replay durável não volta à carteira.
- `public-store.controller.ts:1195-1314`: `assertPublicOrderCaller` (protocolo v5; incompatibilidade vira 503 "A loja foi atualizada…"), `authorizePlacement`, preflight da carteira e o novo `publicRequireCustomerAccountBeforePayment` no `executePrecondition`, que recusa **qualquer** pedido novo sem conta quando a filial liga (padrão `false`, migration `20261001005000`). **A fase 1 (só banco) e a fase 2 (cartão, depois Pix) continuam na mesma ordem.**
- `customer/store-customer-wallet.service.ts` (novo): dois portões, plataforma (`CUSTOMER_SAVED_CARDS_ENABLED`) e filial (`publicCustomerSavedCardsEnabled`, padrão `false`), mais e-mail de recuperação verificado. Salvar exige `consent === true`, idempotência por chave e no máximo 5 cartões. O token só entra no journal como hash. `authorizePayment` confere customer, lista de cartões e token (`card_id` igual, `status active`, sem uso, mesma `public_key`) em paralelo.
- `customer/public-customer-wallet.controller.ts` (novo): `GET/POST/DELETE /public/v1/s/:slug/me/cards`, com sessão de cliente, throttle e `RateLimitFailClosed`.

### Loja: `apps/menu`
- `state/card-tokenization.ts` (+18): assina `validityChange`/`change`/`focus`/`blur` dos campos seguros e recebe só o estado de validade (documentado: `{field, errorMessages}`), nunca o valor.
- `components/CardPaymentForm.tsx` (267 linhas alteradas): página dedicada do cartão (Card3D, parcelas, Confirmar). `:117` `secureReady()` exige `validityChange` válido nos 3 campos. `:656` Confirmar fica desabilitado sem isso. `screens/CheckoutScreen.tsx:1095-1096` mostra "Adicionar cartão" no lugar do envio enquanto `!cardPrepared`, e `:1656-1659` abre a página do cartão no toque em "Cartão".
- `components/SavedCardPaymentForm.tsx` / `AccountCardPaymentForm.tsx` / `api-wallet.ts` (novos): cartão salvo com CVV em campo seguro do MP (`fields.create('securityCode')` + `createCardToken({cardId})`) e token novo a cada envio.
- `App.tsx`: blocos protegidos `sendFrozen`, `recoverOrder` e `submit` foram repinados com citação (identidade da conta, captcha, protocolo v5, aviso apresentado ≠ consentimento). `completePlacement`, a cifra e o journal ficaram iguais segundo o pino (o teste de congelamento da loja passa 6/6).
- `serve.mjs` (+8): proxy de sessão de cliente só para rotas de autenticação (não encaminha pedidos/pagamentos). `vite.config.ts` CSP: + `https://challenges.cloudflare.com` em `script-src`/`frame-src` (Turnstile). As origens do MP continuam iguais (conferido no HTML ao vivo, ver §4). `public/3ds.*`: sem mudança.

---

## 4. Produção (somente leitura)

- `GET https://intelligent-charm-production-277c.up.railway.app/api/public/v1/s/design` → 200 (a rota sem `/api` dá 404 "Cannot GET"; o prefixo global é `/api`):
  - `onlinePayment = {"prepaymentRequired":false,"unavailable":false,"pix":"offered","requiredAboveCents":100,"card":{"mode":"offered","provider":"mercadopago","publicKey":"APP_USR-6341c2a3-…","maxInstallments":1,"minInstallmentCents":500,"environment":"production"}}`
  - `onDeliveryPayment = {"cash":true,"card":false,"pix":false,"voucher":true}`, `paymentFirst = true`, **`requireCustomerAccountBeforePayment = true`**
  - `captcha = {"provider":"turnstile",…}`, `capabilities.customerPasswordLogin = true`, `customerOtpLogin = false`
  - Nenhum campo de carteira ou cartão salvo no payload público, e o `/menu` (49 KB) também não tem.
- `GET …/api/public/v1/s/design/me/cards` → **401 `CUSTOMER_SESSION_INVALID`**: a rota da carteira **está montada** em produção (capacidade `PUBLIC_CUSTOMER_ACCOUNT` ligada) e protegida por sessão.
- Railway, serviço `intelligent-charm` (leitura só dos nomes, valores truncados): **`CUSTOMER_SAVED_CARDS_ENABLED=true`**, `PUBLIC_CARD_ONLINE=true`, `PUBLIC_PIX_ONLINE=true`.
- CSP ao vivo de `https://pedir.mawall.com.br/pedir/design`: `script-src` com sdk.mercadopago.com, www.mercadopago.com e challenges.cloudflare.com; `connect-src` com api/secure-fields/api-static do MP; `frame-src` com sdk/secure-fields/api-static/mercadolibre e challenges.cloudflare.com. `/3ds.js` → 200. **As origens do pagamento estão íntegras.**
- Navegador interno na loja `design` (375×812): cardápio → sacola (Cerveja R$ 8,00) → "Finalizar pedido · Etapa 1 de 3" → **"Continuar" leva a `/pedir/design/entrar` ("Entre ou crie sua conta para concluir o pedido")**. Parei aí: criar conta em produção não me é permitido. Por isso **a página do cartão com o SDK real NÃO FOI VERIFICADA**. Nada foi enviado, nenhum pedido e nenhum pagamento.
- Logs da API (3000 linhas, após o deploy de 14:19 UTC): nenhum `POST /orders` público, nenhum evento `card_charge_*`/`pix_charge_*`. Não há cobrança real observável desde o deploy, o que não prova nem desprova que funcione.

---

## 5. Achados

### A-1 · MAJOR · Nenhum gate da casa prova mais o cartão online no navegador; os dois gates reprovam em main
- **Evidência:**
  - `check-menu-browser-quality.mjs --journey=card-online` → `mobile/card-online: percurso interrompido: MENU_TAP_FAILED:.shop-co__block input[type='tel'][0]: elemento sem area visivel` (o mesmo no desktop).
  - `check-menu-payment-recovery.mjs` → `MENU_TAP_FAILED:.shop-co__consent[0]: elemento inexistente`.
  - Causas:
    1. `fad1d80f` (PR #402) passou a abrir a página do cartão no toque (`CheckoutScreen.tsx:1656-1659`) e a esconder o contato nela (`:1770 hidden={cardPage || …}`).
    2. O Confirmar depende de `validityChange` (`CardPaymentForm.tsx:117,656`), mas o dublê do SDK só implementa `binChange` (`scripts/check-menu-browser-quality.mjs:5470`).
    3. `69fca707` (PR #405) removeu a caixa `.shop-co__consent`, e `scripts/check-menu-payment-recovery.mjs:92` ainda toca nela.
  - A última prova verde de cartão no repositório é `auditoria/loja-app-v5/ondas/wave5-menu-payment-recovery-windows-6ed5a6f8.json` (6ed5a6f8, de antes de fad1d80f).
  - Os PRs #402 e #405 foram mesclados 2 e 4 minutos depois dos seus commits (22:20→22:22, 03:45→03:49), sem tempo para um `gate:local --required`.
- **Certo ou errado:** ERRADO quanto ao processo (regra "prova local antes do merge"). Quanto ao funcionamento: com o dublê corrigido para o contrato documentado, os 3 cenários passam (ver §2). O defeito está no gate, não comprovadamente na loja.
- **Recomendação:**
  1. Atualizar os dois gates: o dublê emite `validityChange`, o roteiro toca Confirmar cartão e só depois preenche o contato, e o consentimento fica condicional. As 4 linhas estão prontas em `scratchpad/analise-20261001/gate-adaptado/`.
  2. Fazer um teste controlado na loja real com cartão de verdade, valor mínimo e estorno, no celular, logado, para fechar o UNVERIFIED do SDK real.

### A-2 · MAJOR · A carteira (cartão salvo) está ligada na plataforma em produção, contra o que o próprio código promete
- **Evidência:**
  - Railway `intelligent-charm`: `CUSTOMER_SAVED_CARDS_ENABLED=true`.
  - `services/api/src/public-store/payment-rail-freeze.spec.ts:73-75`: "A capacidade da carteira fica OFF ate prova controlada do PSP e conciliacao da limpeza externa". A mesma promessa aparece em `apps/menu/payment-rail-freeze.test.mjs` ("A carteira permanece OFF ate prova controlada do PSP").
  - O portão que resta é `BranchSettings.publicCustomerSavedCardsEnabled` (padrão `false`, migration `20261001005000…:3`), ligável por qualquer gestor em Configurações (`apps/web/src/components/settings/StorefrontPanel.tsx:1378-1386`, "Permitir cartões salvos nesta filial").
  - O valor desse interruptor na filial `design` está **UNVERIFIED** (não li o banco de produção).
  - `GET /me/cards` → 401, ou seja, a rota está viva.
- **Certo ou errado:** ERRADO contra o plano/acordo. É o padrão "config atrás de parede vence sozinha": a parede da plataforma caiu, e um clique no admin passa a criar customers e salvar cartões no MP de produção sem a prova controlada do PSP. A integração com o MP só foi testada com dublês (o próprio `repair-20261001-persistent-review.md` diz "external PSP operations use test doubles").
- **Riscos se ligado:** (a) falha do MP na fase 2 deixa o pedido em "verificando" (A-5); (b) customers órfãos no MP em create incerto (o código recupera por prova de metadata, sem prova real); (c) superfície de posse cruzada. Não há risco de PAN/CVV.
- **Recomendação:** pôr `CUSTOMER_SAVED_CARDS_ENABLED=false` (ou remover) até um teste controlado no MP sandbox e depois produção, OU registrar por escrito que o dono decidiu ligar. Conferir no banco que nenhuma filial tem `publicCustomerSavedCardsEnabled=true` nem linhas em `StoreCustomerPaymentProfile`. Pela regra da casa: mutação na Railway termina com verificação.

### A-3 · MAJOR (processo) · O guarda de congelamento da API está vermelho em main (47 vs 46)
- **Evidência:** `jest … payment-rail-freeze` → `services/api/src/payments/** mudou: 47 arquivo(s) (esperava 46)`, manifesto atual `95eee35b…`, pino `c91900ce…` (`payment-rail-freeze.spec.ts:303-305`).
  - O arquivo a mais é `payments/payment-profile-recovery.ts`, adicionado em **69fca707** (PR #405). No mesmo commit `mercadopago-wallet.client.ts` mudou (+37: `recoverCustomer` só leitura, `assertProfile`, recusa de resultado ambíguo ou truncado).
  - O pino do lado da loja foi regravado nesse commit (`submit`, `serve.mjs`), mas o da API não.
- **É inofensivo?** Funcionalmente, sim: os dois arquivos são só da carteira, não entram no caminho de cartão novo nem de Pix, e as mudanças endurecem a recuperação, sem afrouxar nada. Mas o guarda existe exatamente para obrigar revisão citada, e o vermelho prova que `gate:local --required` não estava verde no merge.
- **Certo ou errado:** ERRADO (processo).
- **Recomendação:** revisar o diff de 69fca707 nesses 2 arquivos, repinar `files: 47` com o novo sha e citar a aprovação no cabecalho do spec, como as exceções anteriores.

### A-4 · MINOR · A suíte que prova a política de Pix online não roda mais
- **Evidência:** `store-appearance.spec.ts` → `TypeError: Reflect.getMetadata is not a function`, acontece também quando a suíte roda sozinha. Ela contém `describe('Pix online: gravavel, mas nunca mentiroso')` e os testes de escrita do modo de Pix no admin.
  - Causa: `e0b5f744` (PR #406) acrescentou `@Type(() => LoyaltyTeaserDto)` (class-transformer) em `dto/update-storefront.dto.ts:38`, e o spec não importa `reflect-metadata`.
  - O código de Pix não mudou (`online-pix-policy.ts` sem diff), então é perda de cobertura, não defeito de produção. O Nest carrega `reflect-metadata` em runtime.
- **Certo ou errado:** ERRADO (teste quebrado mesclado).
- **Recomendação:** `import 'reflect-metadata';` no topo do spec, depois rodar de novo.

### A-5 · MINOR (só com a carteira ligada) · Falha da carteira depois da reserva vira "desconhecido", não "use outro cartão"
- **Evidência:** `payment-charges.service.ts:2679` chama `resolveSavedCustomer` DENTRO do `try` da cobrança. Se o MP oscilar (timeout de 8 s em customers/cards/card_tokens), o `catch` registra `card_charge_unknown_outcome` (`:2754`) e devolve `outcome: 'unknown'` com a linha PENDING, **sem nenhuma chamada de cobrança ao PSP**. O teste `card-charge-lifecycle.spec.ts:246` documenta esse comportamento de propósito.
  - Uma divergência de conta da carteira passa por `recordPaymentAccountMismatch` (`:2727`) e grava o marcador "conta de recebimento mudou", o que é um rótulo enganoso para o operador.
- **Consequência:** não há cobrança dupla nem perda de dinheiro. O cliente fica em "verificando" até a conciliação ou expiração, sem uma recusa clara para tentar outro cartão. O pré-voo (`preflightSavedCard`) reduz a janela, mas não a fecha.
- **Recomendação:** tratar a falha de `resolveSavedCustomer` antes do `try` como recusa tipada (`CUSTOMER_CARDS_UNAVAILABLE`, que permite trocar de cartão) e usar um marcador próprio para divergência da carteira. Depende de A-2 (com a carteira desligada, não acontece).

### A-6 · MINOR (risco a vigiar) · O cartão novo passou a depender do evento `validityChange` do SDK real
- **Evidência:** `CardPaymentForm.tsx:117,656` e `CheckoutScreen.tsx:1095`. Antes, quem julgava era a tokenização no envio. Agora, se o evento não chegar (mudança no SDK v2, autofill que não dispara evento, navegador específico), o botão fica desabilitado, o cliente não consegue pagar com cartão e não aparece erro.
  - A documentação oficial (`mercadopago/sdk-js/docs/fields.md`) confirma: `validityChange` traz `{field, errorMessages}`, e `errorMessages` vem vazio quando o campo é válido.
  - O comentário no pino da loja diz "Confirmar é apenas apresentação", o que **não é verdade**: ele bloqueia o envio.
- **Certo ou errado:** PLAUSÍVEL, mas sem prova real (UNVERIFIED).
- **Recomendação:** uma saída de segurança, por exemplo: com os 3 campos `edited` e sem `validityChange` em X s, habilitar Confirmar e deixar `createCardToken` julgar. Somar a isso o teste real recomendado em A-1.

### A-7 · MINOR (dependência nova) · Na loja `design`, pagar exige conta, e o pagamento passou a depender do login por senha
- **Evidência:**
  - Produção anuncia `requireCustomerAccountBeforePayment: true`, e o navegador foi levado a `/entrar` antes da etapa de pagamento.
  - `public-store.controller.ts` `executePrecondition` recusa com `CUSTOMER_SESSION_REQUIRED` todo pedido novo sem conta v5, inclusive dinheiro.
  - O commit 6a7196bd (senha de 12 → 5 caracteres) mostra que esse fluxo ainda está sendo ajustado em produção.
- **Certo ou errado:** CERTO quanto ao pedido do dono ("conta exigida antes do pagamento", round 3), e é configuração por filial (padrão `false`). O risco é operacional: se o login cair, essa filial não vende nem com Pix nem com cartão.
- **Recomendação:** pôr o login por senha no monitor de produção (watchdog) das filiais com o interruptor ligado.

---

## 6. O que deu CERTO (com evidência)

- **Servidor de Pix intocado e verde:** reconciliador, liquidação, estorno, webhooks e políticas sem diff. `src/payments` 955/955.
- **Recuperação de pedido incerto preservada:** em Pix ×2 e cartão (com dublê corrigido), 1 pedido, 1 cobrança, mesma `Idempotency-Key`, mesmo snapshot, **retentativa sem token de cartão** e token ausente do armazenamento do produto (`cardTokenAbsentFromProductStorage: true`).
- **Idempotência da cobrança de cartão inalterada:** `idempotencyKey: charge.id`. Cobrança PAID/FAILED/com marcador de valor converge sem rede e sem reconsultar a carteira (teste `saved wallet proof … is never resolved again after payment`).
- **PCI preservado, inclusive na carteira:** DTOs só aceitam token e `savedCardId`, o CVV do salvo fica em campo seguro do MP e o servidor nunca loga o corpo do PSP. `SaveCustomerCardDto` aceita só `token` (16 a 128 caracteres) e `consent: true`. Journal com `tokenHash`, nunca o token.
- **Carteira bem desenhada para posse:** prova por metadata + e-mail + `live_mode` + conta/ambiente do merchant. Recusa resultado de busca ambíguo ou truncado, não reexecuta POST de create incerto, limita a 5 cartões, exige consentimento explícito e e-mail verificado, e tem purga LGPD que não cria customer.
- **Pré-voo antes de qualquer escrita:** `savedCardId` inválido é recusado antes de reservar ticket, estoque ou cobrança (`public-order-wallet.spec.ts:38`).
- **CSP íntegra em produção:** origens do MP iguais e apenas o Turnstile acrescentado. `/3ds.js` servido, e o teste `3ds-challenge-origin` passa.
- **Ordem fase 1 (banco) → fase 2 (cartão → Pix) mantida no controller.** Guarda contra PSP dentro de transação intacta.
- **Exceções de congelamento documentadas e citadas no cabecalho**, para os blocos que foram repinados (menos o manifesto da API, A-3). A regra do dono ("não pode parar de funcionar") foi transcrita literalmente.
- **Padrões seguros:** `publicRequireCustomerAccountBeforePayment` e `publicCustomerSavedCardsEnabled` nascem `false`.

---

## 7. NÃO VERIFICADO (declarado)

- Cartão novo com o **SDK real** do Mercado Pago na página nova do cartão (o Confirmar habilita?). Bloqueado porque exigiria criar conta em produção.
- Qualquer cobrança real (Pix ou cartão) desde o deploy: não há evento nos logs recentes, e não fiz pedido.
- Valor de `publicCustomerSavedCardsEnabled` por filial e existência de `StoreCustomerPaymentProfile` em produção (não li o banco).
- Integração real com `/v1/customers`/`/cards` do MP (só testada com dublê).
- Specs de integração com Postgres da carteira (`store-customer-wallet.integration.spec.ts`), não rodados aqui (a tarefa não pedia banco). O documento do Codex declara 10/10 com Postgres local descartável.
- 3DS real (inalterado no código. O teste `3ds-challenge-origin` passa.)
