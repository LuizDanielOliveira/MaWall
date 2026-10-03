# Onda R3: revisão FINAL de pagamento (03/10/2026, 07:40)

Revisor de pagamento independente, só leitura. O único arquivo escrito no repositório de auditoria é este; os recibos brutos ficam no scratchpad da sessão (`scratchpad/r3-payfinal/`). Árvore: `fix/loja-v5-r3` sobre `8a4c7355` (= HEAD), com a R3 não commitada no estado **final do corretor**. Nenhum arquivo de `services/api/src/payments`, `services/api/src/public-store`, `services/api/src/integrations/contracts` ou `apps/menu/src` mudou depois das 05:57; conferi com `find -newermt` no fim da revisão (lista vazia).

Não rodei navegador nem `gate:local`. Não fiz commit, stash, checkout nem `git add`. Node portátil 22.23.3.

## Veredito: **APPROVE-WITH-NOTES**: 0 blocker, 0 major, 4 notas (nenhuma toca dinheiro)

| # | Afirmação | Resultado |
|---|---|---|
| 1 | FAILED só quando o provedor **prova** que nada nasceu: HTTP 400 de validação, com todas as causas na tabela fechada. Timeout, 5xx, rede, 4xx sem causa, 409/429 e corpo ambíguo seguem `unknown`/PENDING como antes | **Provado** (§2.1) |
| 2 | Idempotência (`idempotencyKey: charge.id`), duas fases, varredura, cartão salvo, Pix e recuperação do pedido incerto não mudaram de comportamento | **Provado** (§2.2) |
| 3 | O caminho FAILED nunca dispara segunda cobrança com o mesmo token. A loja só oferece Pix ou outro cartão (token novo) | **Provado** (§2.3) |
| 4 | O motivo do repino `bc11e70f → fd4c53cf` é verdadeiro e cobre exatamente os arquivos alterados | **Provado** no que é mensurável. O conteúdo intermediário de `bc11e70f` não pode ser recalculado, porque nunca foi commitado; ver N3 (§2.4) |

As quatro correções da revisão anterior entraram como pedido:
- **m1:** as causas de token "inválido, vencido ou já usado" saíram da tabela;
- **m2:** a prova passou a exigir `httpStatus === 400`;
- **m3:** entraram o spec do adaptador real e o contrato que prende a frase;
- **m4:** a prop morta saiu, e o motivo da recusa ficou neutro.

Toda mudança desde a revisão anterior só pode **deixar de gravar FAILED** ou **trocar texto**. Nenhuma cria cobrança, muda valor, muda payload ou muda chave.

---

## 1. O que medi (comando → cauda)

| # | Comando | Cauda |
|---|---|---|
| M1 | `services/api`: `node node_modules/jest/bin/jest.js --config ./test/jest-unit.json --runInBand src/payments/card-creation-refusal.spec.ts src/payments/card-creation-refusal.adapter.spec.ts src/payments/cartao-online.adapter-proof.spec.ts src/public-store/payment-rail-freeze.spec.ts src/public-store/cartao-online-no-link.spec.ts` | `Test Suites: 5 passed, 5 total` / `Tests: 145 passed, 145 total` / EXIT 0 (`r3-payfinal/jest-focused.txt`) |
| M2 | `services/api`: o mesmo jest com `src/payments src/public-store` (as duas pastas inteiras) | `Test Suites: 132 passed, 132 total` / `Tests: 2257 passed, 2257 total` / EXIT 0 (`r3-payfinal/jest-payments-publicstore.txt`). Na revisão anterior eram 131/2227; a suíte nova é `card-creation-refusal.adapter.spec.ts` |
| M3 | `services/api`: jest `src/integrations/contracts src/integrations/adapters`, porque o campo novo `httpStatus` mora em `integration-adapter.ts` | `Test Suites: 13 passed` / `Tests: 432 passed` |
| M4 | `apps/menu`: `node --test payment-rail-freeze.test.mjs`, com `git diff --quiet HEAD -- payment-rail-freeze.test.mjs` | `# pass 6` / `# fail 0`; o arquivo de teste não tem diff contra HEAD |
| M5 | `apps/menu`: `node --test pub03-contract.test.mjs` (prende a frase `AMOUNT` da API à do dublê do gate, e a frase mais longa do emissor) | `# tests 20` / `# pass 20` / `# fail 0` |
| M6 | `apps/menu`: `node --test` de `checkout-experience.behavior.test.ts`, `state/order-view.test.ts`, `state/checkout-failure.test.ts` e `checkout-continuity.behavior.test.ts` | `# tests 46` / `# pass 46` / `# fail 0` |
| M7 | Manifesto `payments/**` recalculado de forma independente (`r3-payfinal/manifest-rows.mjs`, mesma regra do spec: `.ts` sem spec e sem `.d.ts`, CRLF→LF, linhas `rel\tsha` ordenadas) | worktree: `files=47 sha256=fd4c53cf5fdf0c8e3985736ea3b7a2526179a96b7ef54c9fbae49731b7d3a53a` (= pino). Base `8a4c7355`: `files=47 sha256=95eee35b…` (= pino de HEAD). O diff das linhas tem **exatamente 2 arquivos**: `mercadopago-card.client.ts` e `payment-charges.service.ts` |
| M8 | Contagem de `\r` nos 9 arquivos de pagamento e loja tocados, mais `git diff --check HEAD` nas pastas | 0 bytes `\r` em todos; `diff --check` limpo |
| M9 | Recibos do integrador: `r3-final-gate-local.txt` | `gate-local exit=0 start=10/03/2026 06:18:02 end=06:52:07`, `53 etapas verdes`. O gate rodou **depois** da última mudança de código de pagamento (mtimes entre 05:31 e 05:56), então cobre o estado revisado |

---

## 2. Prova por ponto

### 2.1 FAILED só com prova: 400, tabela fechada e busca vazia

**Primeiro fato: `recusaComprovadaNaCriacao`** (`services/api/src/payments/payment-charges.service.ts:578-614`). Devolve `null` (desconhecido) a menos que todas as condições abaixo valham:

| Condição | Onde |
|---|---|
| `error instanceof IntegrationAdapterError` e não é `PaymentAccountMismatchError` nem `PaymentMethodUnresolvedError` | `:581-586` |
| `error.code === 'MERCADOPAGO_CARD_CHARGE_FAILED'`. Esse código só nasce da resposta não-2xx do `POST /v1/payments` (`mercadopago-card.client.ts:699`, único lançador no repositório, conferido com grep) | `:587` |
| `error.retryable === false` | `:588` |
| **`error.httpStatus === 400`** (m2, novo) | `:589` |
| há causas, e **todas** estão em `CAUSA_DE_RECUSA_NA_CRIACAO`, com `hasOwnProperty` (barra `__proto__` e `constructor`) | `:590-603` |

**A tabela final** (`:477-523`) tem 26 causas:
- valor: `2072`, `4002`, `4003`, `4023`, `4024`, `4037`;
- CPF: `2067`;
- e-mail: `4050`, `4051`;
- token **ausente**: só `4000`;
- dados do cartão: `3011`–`3016`, `3026`, `3028`–`3030`, `3032` e `7523`;
- parcelas: `4004`, `4005`, `4033`.

`2006`, `2062`, `3003`, `3006` e `3008` saíram (m1, `:494-504`, com o motivo escrito).

**O status viaja do adaptador ao classificador.**
- `recusa()` anexa `erro.httpStatus = response.status` (`mercadopago-card.client.ts:911`).
- O campo é opcional e novo (`integrations/contracts/integration-adapter.ts:207`).
- O único leitor é `payment-charges.service.ts:589` (grep de `.httpStatus` e `httpStatus?:` fora dos specs).
- O `retryable` continua `status >= 500 || status === 429` (`:898`).
- 401 e 403 viram `cardOnlineUnavailable` antes (`:887-889`).
- 2131 e 2034 estritos viram as subclasses tipadas antes (`:867-879`).

**Segundo fato: `recordCardCreationRefusal`** (`payment-charges.service.ts:3465-3551`).
- `findChargeByReference(charge.id, charge.amountCents)`: se a busca lança, é `unknown` (`:3480-3492`); se acha qualquer coisa, também é `unknown` (`:3493-3503`).
- A busca só devolve `null` com `results` legível e vazio. Corpo fora do contrato lança, e identidade divergente lança (`mercadopago-card.client.ts:651-670`).
- A escrita é CAS: `updateMany` com `rail CARD, status PENDING, providerChargeId null, paidAt null` (`:3506-3520`).
- CAS perdido: a linha é relida; `PAID`/`SETTLED` devolvem `paid`, e o resto devolve `unknown` (`:3536-3550`).

**O que segue `unknown`/PENDING, com o mesmo `catch` de antes** (`:2949-2976`, sem diff): todos estes caminhos devolvem `null` do classificador e caem no log `card_charge_unknown_outcome` de sempre.

| Caso | Por que fica `unknown` | Prova |
|---|---|---|
| Timeout e rede | O transporte lança com código próprio (`fetch-http.transport.ts:91-93`), e não `MERCADOPAGO_CARD_CHARGE_FAILED` | spec: "timeout de rede" |
| 5xx e 429 | `retryable: true` | spec: 5xx; adaptador: 500, 502 com HTML, 429 |
| 404, 408 e 409 | `httpStatus !== 400` | spec e adaptador: 408, 409, 404 |
| Erro sem status anexado | `httpStatus` ausente | spec |
| 400 sem causa ou com lista vazia | `causes.length === 0` | spec |
| 400 com HTML ou corpo sem `cause[]` | `mercadoPagoErrorCauses` devolve `[]` | adaptador: `[400, '<html/>']` |
| Causa fora da tabela, mista ou de idempotência e estado | uma causa sem família devolve `null` | spec: `2004`, `3005`, `4037`+`1`; adaptador: `4292`, `2001`, `3005` |
| Token "já usado" e família | não está na tabela | spec: `3003`, `2006`, `2062`, `3006`, `3008`; adaptador: `3003`, `2006` |
| Corpo ilegível e identidade não conferida | código diferente | spec |
| Erro sem tipo | não é `instanceof` | spec |
| 401 e 403 | outra exceção | adaptador |

As linhas citadas acima estão em `card-creation-refusal.spec.ts:213-272` e `card-creation-refusal.adapter.spec.ts:79-117`. Todos esses casos estão verdes em M1 e M2.

**A ligação adaptador→classificador está provada com o adaptador real** (m3).
- `card-creation-refusal.adapter.spec.ts:46-59` monta `MercadoPagoCardClient` com transporte `{ request: jest.fn() }` e passa o erro lançado para `recusaComprovadaNaCriacao`.
- `:119-148` confere o status e o `retryable`: 400/false, 503/true, 429/true e 408/false.

### 2.2 O que não mudou

- **Payload, valor e chave.**
  - `git diff HEAD -- mercadopago-card.client.ts` toca só `CARD_DECLINE_MESSAGES` (`:108-129`) e o `httpStatus` em `recusa()` (`:908-911`).
  - `postDaCobranca` (`:452-519`), `createCardCharge` (`:693-749`), `findChargeByReference` e `consultCharge` não têm diff.
  - `idempotencyKey: charge.id` continua em `payment-charges.service.ts:2913`, sem diff.
- **Duas fases.** A trava `hasAmbientTransaction` continua no topo de `chargeReservedCard` (`:2798-2800`, sem diff). A busca nova roda dentro do mesmo método, fora de transação, e o CAS é uma instrução só.
- **Varredura.** `reconcilePublicOrderCharge` (`:3637-3813`, sem diff) só busca por referência linha `PENDING` sem `providerChargeId`.
  - `settleIfPaid` devolve cedo para `FAILED` (`:4486-4531`): o único `updateMany` ali exige `status: 'PENDING'`.
  - O webhook (`settleFromWebhook`, `:3815`) também passa por `settleIfPaid`, então FAILED não volta a ser consultado, liquidado nem cobrado.
  - Spec: "depois de FAILED, a varredura concorrente não ressuscita a linha", sem `findChargeByReference`, sem `consultCharge` e sem escrita (`card-creation-refusal.spec.ts:332-355`).
- **Não deixar pagamento PAGO como FAILED.** O FAILED exige a busca vazia (segundo fato) e o CAS sobre linha sem id e sem `paidAt`. Busca que falha ou acha algo devolve `unknown` (specs `:274-294`), e outro escritor que liquidou vence (specs `:296-330`). A corrida residual do m1 (fase 2 duplicada e simultânea) ficou restrita a causas **determinísticas pelo corpo** (valor, CPF, e-mail, token nulo, dados do cartão, parcelas): a chamada gêmea com o mesmo corpo recebe a mesma recusa e não cria pagamento.
- **Pix.** `mercadopago.client.ts` não tem diff, e o manifesto confirma isso (M7: só 2 linhas diferem). O classificador é chamado em um lugar só (`payment-charges.service.ts:2945`, no `catch` do cartão), e os blocos congelados do Pix estão verdes (M1, M4).
- **Cartão salvo.** O bloco `[freeze:savedCard:authorization]` (`public-order.service.ts:2842-2898`) não tem diff e está verde. A carteira lança códigos próprios, nunca `MERCADOPAGO_CARD_CHARGE_FAILED`.
- **Fase 2 da loja.** `[freeze:cobrarCartaoSeNecessario]` (`public-order.service.ts:2602-2840`) é byte a byte igual. `chargeReservedCard` tem um chamador só (`:2651`, grep). O `declined` vira `recusarPorCartaoNaoAutorizado` e depois 402 `PUBLIC_ORDER_CARD_DECLINED` (`:2810-2836`), provado ponta a ponta com o `PaymentChargesService` real em `cartao-online-no-link.spec.ts` (caso "RECUSA DE VALIDACAO na criacao (400 + 4037)").
- **Recuperação do pedido incerto.**
  - `[freeze:sendFrozen]`, `[freeze:recoverOrder]` e `writeOrderTransaction` (`apps/menu/src/state/public-order-transaction.ts`, sem diff) não mudaram.
  - O replay sem cartão continua parando em `assertTicketPaymentNotRefused` (`payment-charges.service.ts:3422-3440`), que não lança para o marcador novo e devolve o recibo.
  - Recibo do integrador `r3-final-menu-payment-recovery.txt`: Pix sem e com recarga e cartão com recarga **PASS**, com `ordersCreated 1`, `chargesCreated 1`, `sameKey true` e `retryWithoutCardToken true`.
- **Motivo neutro (m4).** `recusarPorCartaoNaoAutorizado` grava "Pagamento com cartão recusado. Nada foi cobrado." (`public-order-inbox.service.ts:1032-1037`). Nenhum código compara o texto antigo: grep por "autorizado pelo emissor" só acha o comentário novo. A transição, a auditoria e o evento (`source: card-declined`) não mudaram.
- **"Nada foi cobrado" é verdade em todo lugar onde aparece.**
  - `CARD_DECLINE_MESSAGES` só é lida com `outcome === 'DECLINED'`, que é o status `rejected` (`mercadopago-card.client.ts:717-730`, `:815`), sem captura.
  - `CARD_DECLINED_FALLBACK_MESSAGE` (`payment-charges.service.ts:258-259`) volta no reenvio sobre linha `FAILED` (`:2823-2829`). Linha CARD FAILED só nasce da recusa do emissor (`:3015-3032`) ou da recusa comprovada (`:3506-3520`). Os FAILED com marcador de conta ou de meio lançam antes (`:2817-2822`), e os `FAILED` de `:2308` e `:4204` são do trilho da maquininha.

### 2.3 Sem segunda cobrança com o mesmo token

- **Servidor.**
  - Reenvio com cartão sobre linha `FAILED` devolve `declined` **sem rede** (`payment-charges.service.ts:2823-2829`; spec "reenvio depois de FAILED converge sem rede", com `createCardCharge` não chamado).
  - Reenvio sem cartão pula a fase 2 (`public-order.service.ts:2611-2646`).
  - Não há outro chamador de `chargeReservedCard`, nem caminho de painel que recobre uma cobrança existente.
- **Loja.**
  - O 402 com servidor que deu veredito vira `markRejected`, e a transação sem `expiresAt` é apagada (`writeOrderTransaction`, `active: null`).
  - O próximo toque nasce com **chave, ticket e cobrança novos**.
  - Cada `handleSubmit` chama `cardRef.current.seal()` (`CheckoutScreen.tsx:969`). `CardPaymentForm.seal` chama `prepareCardPayment` e `createCardToken` a cada vez (`CardPaymentForm.tsx:312-366`, `state/card-tokenization.ts:647-690`). `SavedCardPaymentForm.seal` chama `createCardToken({cardId})` a cada vez (`SavedCardPaymentForm.tsx:38-49`).
  - O único token guardado em ref é o do **salvamento** na carteira (`AccountCardPaymentForm.tsx:33`). Ele é consumido pelo save, e a cobrança sempre recebe um segundo `seal()` (`:41`).
- **As saídas da recusa** (`CheckoutScreen.tsx:2171-2191`, `:833-855`):

| Botão | O que faz |
|---|---|
| "Trocar para Pix" | `setIntent("PIX_ONLINE")`. Só aparece quando a filial oferece Pix online |
| "Escolher outra forma de pagamento" | aparece sem Pix e leva ao bloco de pagamento |
| "Usar outro cartão" | `cardFormKey + 1` remonta o formulário e zera `cardPrepared` |

  Nenhuma saída envia nada sozinha, e nenhum caminho reusa token.
- **A prop morta saiu.** `rejectedTransaction` saiu: não existe mais em `App.tsx` nem em `CheckoutScreen.tsx` (só o comentário em `:236`). A recusa é dita só pelo `catch` do envio direto (`:1024-1030`), decidida pelo `code`.

### 2.4 O repino `bc11e70f → fd4c53cf`

- **O pino bate com a árvore.** `fd4c53cf…` recalculado de forma independente é igual à árvore (M7), com os mesmos 47 arquivos.
- **Só dois arquivos mudaram.** Contra a base `95eee35b…`, diferem exatamente dois, os dois que o comentário nomeia. `bc11e70f` era a base com um arquivo trocado (`payment-charges.service.ts`), medido pela revisão anterior (M4 dela). Logo, contra `bc11e70f`, só podem diferir esses dois. "47 arquivos, DOIS alterados" é verdade.
- **O diff inteiro bate com o motivo.** Li o diff completo base→final dos dois arquivos:
  - `mercadopago-card.client.ts`: só as frases do emissor (B1) e o `httpStatus` (m2);
  - `payment-charges.service.ts`: a reserva curta (B1), o bloco do P0 já aprovado (tabela, frases, classificador e `recordCardCreationRefusal`, com o gancho no `catch`) e, dentro dele, m1 e m2.
- **A mudança desde `bc11e70f` ficou no topo do arquivo.** Todas as referências de linha da revisão anterior **depois** do bloco do P0 deslocaram exatamente +14:

| Revisão anterior | Agora |
|---|---|
| `:2809` (FAILED) | `:2823` |
| `:2931` (gancho no `catch`) | `:2945` |
| `:3451` (`recordCardCreationRefusal`) | `:3465` |
| `:3492` (CAS) | `:3506` |
| `:3137` (`status: 'PAID'`) | `:3151` |

  Isso é coerente com toda a mudança desde `bc11e70f` estar no topo: reserva mais P0, +13 antes do classificador e +1 da linha do `httpStatus`.
- **Fora de `payments/**`.** `integration-adapter.ts` (campo opcional) fica fora do manifesto, e o próprio comentário do pino diz isso. Nenhum bloco `[freeze:…]` da API ou da loja mudou (M1, M4).

---

## 3. Notas (nenhuma bloqueia; nenhuma toca dinheiro)

### N1 (nit, teórico): a extração de causas é tolerante demais para a regra "qualquer causa fora da tabela vira unknown"

- **Onde:** `mercadoPagoErrorCauses` (`payment-account-mismatch.ts:21-32`). Ela corta em 8 causas e **descarta em silêncio** os itens sem `code` ou com código fora de `^[A-Za-z0-9_.-]{1,32}$`.
- **Consequência:** um 400 com `cause: [{code: 4037}, {description: "x"}]`, ou com uma 9ª causa desconhecida, é classificado pela parte legível.
- **Risco prático: nulo hoje.** O MP só publica códigos numéricos, e o segundo fato (busca vazia) mais o 400 seguem exigidos.
- **Endurecimento opcional (R4):** o adaptador anexar `providerCausesComplete` (contagem crua igual à extraída e no máximo 8), e o classificador exigir `true`. Mexe em `payments/**`, então precisa de repino com motivo.

### N2 (nit, documentação): o 1º parágrafo do pino ficou desatualizado

- **No pino.** O comentário do pino em `payment-rail-freeze.spec.ts:376-405` (repino 95eee35b→08d9ab49) ainda diz "4xx nao retentavel" e "causa ausente, desconhecida ou mista". O 3º parágrafo (`:417-447`) registra a regra atual (`=== 400`), então o histórico está completo, mas quem ler só o 1º leva a regra velha. Basta acrescentar "(endurecido para 400 no 3º repino)".
- **No relatório.** `r3-final.md:15` diz "repinado **uma vez**", e em toda a R3 foram três repinos: `95eee35b → 08d9ab49 → bc11e70f → fd4c53cf`. A frase se refere à etapa do corretor e só precisa deixar isso explícito.

### N3 (limite de verificação): `bc11e70f` não pode ser recalculado

- **Por quê:** o estado intermediário nunca foi commitado. Não há objeto solto de hoje em `.git/objects`, nem snapshot em `~/.claude/file-history`.
- **O que provei no lugar:** o pino final é igual à árvore; os arquivos alterados contra a base são exatamente dois; o diff base→final inteiro foi revisado; e o deslocamento uniforme de +14 mostra que nada mudou fora do topo (§2.4).
- **Para o futuro:** gravar o diff do repino (ou o blob intermediário) no scratchpad no momento do repino.

### N4 (já registrado como R4): o acompanhamento de pedido com recusa na criação

- **O que acontece:** o acompanhamento de um pedido cuja resposta 402 se perdeu ainda mostra "O prazo de pagamento terminou", porque `FAILED` vira `'EXPIRED'` em `schemas:paymentStatus`, que é congelado.
- **Dinheiro:** nenhum. Nada foi cobrado, o motivo do ticket agora diz isso ("Pagamento com cartão recusado. Nada foi cobrado.") e "comprar de novo" abre pedido novo.
- **Destino:** fica na R4, como já está no `r3-final.md` §6.

### Fora do escopo de pagamento (para o revisor de segurança)

- **O que mudou:** `ipBucketOf` (`security/client-ip.ts`) normaliza `::ffff:a.b.c.d` para `a.b.c.d`. Para quem chega com `req.ip` mapeado, `hashIp` (`public-order.service.ts:3109-3114`) passa a gerar hash diferente do já gravado.
- **Efeito:** o "1º pedido" desse cliente pode ser concedido uma vez a mais depois do deploy. Atrás do proxy, `req.ip` vem do X-Forwarded-For, em geral na forma IPv4 pura, então o caso é raro.
- **No pagamento:** não afeta. `buyerIp` vai cru ao provedor (bloco congelado, `:2705`).

---

## 4. Conclusão para o integrador

Pix e cartão **continuam funcionando**: Pix está intacto, e cartão novo, cartão salvo, desafio 3DS, recuperação e conciliação estão sem mudança de comportamento. A recusa na criação só vira FAILED com 400, causa da tabela fechada, busca vazia e CAS.

Pode mesclar do ponto de vista de pagamento. Seguem valendo, como prova de navegador do integrador no SHA final, os recibos que já existem e que eu não rodei: `r3-final-menu-browser-online` (18 percursos, com `card-online-refused` e `card-online-declined`) e `r3-final-menu-payment-recovery` (PASS). As notas N1 e N2 podem ir para a R4 sem risco.
