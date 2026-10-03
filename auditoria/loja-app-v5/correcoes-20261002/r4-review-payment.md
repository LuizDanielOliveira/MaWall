# Onda R4: revisão de pagamento (03/10/2026, 10:05)

Revisor de pagamento independente, só leitura. O único arquivo escrito no repositório de auditoria é este; os recibos brutos ficam no scratchpad da sessão (`scratchpad/r4-payreview/`). Árvore: `fix/loja-v5-r4` em `93533cfd` (= HEAD, R0+R1+R2+R3 mescladas), com a R4 não commitada.

- O código de produto revisado está parado desde 08:43 (loja) e 08:22 (API). Conferi com `find -newermt` às 10:00: o único arquivo que mudou durante a revisão foi o gate `scripts/check-menu-payment-recovery.mjs`, que outro agente ainda edita (10:00:25). Ver a nota P1.
- Não rodei navegador nem `gate:local`. Não fiz commit, stash, checkout nem `git add`. Node portátil 22.23.3.

## Veredito: **APPROVE-WITH-NOTES** — 0 blocker, 0 major, 6 notas (nenhuma toca dinheiro)

| # | Afirmação | Resultado |
|---|---|---|
| 1 | k1 (`cardRefusalReason` no 402) só acrescenta um campo ao retorno e ao corpo. Nenhuma escrita, condição, chamada, valor ou chave muda | **Provado** (§2.1) |
| 2 | k2 (`CARD_REFUSED` no acompanhamento) só troca uma palavra, e só para quem pede `paymentView=v2`. O resto do retrato, a leitura e o escopo não mudam, e o marcador não sai | **Provado** (§2.2) |
| 3 | N1 da R3 (`malformed`/`truncated`) só pode **deixar** de gravar FAILED. O Pix não é afetado | **Provado** (§2.3) |
| 4 | Idempotência, duas fases, varredura, Pix, cartão salvo, desafio 3DS e recuperação não mudaram | **Provado** (§2.4) |
| 5 | Os três repinos são verdadeiros: o hash bate com a árvore, e o diff é o que o comentário descreve | **Provado** por recálculo independente (§3) |
| 6 | A migration do agendamento não quebra pedido "para agora" | **Provado** (§4) |
| 7 | As frases encurtadas (títulos do servidor, loja fechada, recusa) são só texto. A garantia "nada foi cobrado" continua aparecendo uma vez em cada aviso | **Provado** (§5) |

---

## 1. O que medi (comando → cauda)

| # | Comando | Cauda |
|---|---|---|
| M1 | Auditoria independente de **todo** bloco `// [freeze:…]` da API e da loja, HEAD contra árvore (`r4-payreview/freeze-audit.mjs`) | 2 blocos mudaram: `cobrarCartaoSeNecessario` (`fa68b1c3…` → `c51a7101…`, 237 → 240 linhas) e `schemas:paymentStatus` (`5f99b6c9…` → `efbbbb4d…`, 13 linhas). Os outros 27 são iguais byte a byte: `create:*`, `reservarPrePagamento`, `emitirPixSeNecessario`, `savedCard:authorization`, `wallet:*`, `dto:*`, `store:*`, `sendFrozen`, `recoverOrder`, `submit`, `completePlacement`, `api:*`, `lazy:card-form` e `vite:*`. Diffs inteiros em `block-*.{head,work}.txt` |
| M2 | Manifesto `payments/**` recalculado com a mesma regra do spec (`r4-payreview/manifest-audit.mjs`) | árvore: `files=47 sha256=900ef9cf…` (= pino novo). HEAD: `files=47 sha256=fd4c53cf…` (= pino anterior). Diferem **exatamente 2 linhas**: `payment-account-mismatch.ts` e `payment-charges.service.ts` |
| M3 | `services/api`: `node node_modules/jest/bin/jest.js --config ./test/jest-unit.json --runInBand src/payments src/public-store src/integrations/contracts src/integrations/adapters` | `Test Suites: 145 passed, 145 total` / `Tests: 2756 passed, 2756 total` / EXIT 0, em 72,6 s (`jest-payments-publicstore.txt`). Na R3 eram 145 suítes e 2.689 testes; são 67 testes a mais |
| M4 | `apps/menu`: `node --test payment-rail-freeze.test.mjs pub03-contract.test.mjs` | `# tests 27` / `# pass 27` / `# fail 0` |
| M5 | `apps/menu`: `node --test` de `payment-status-contract`, `checkout-experience`, `refund-pending`, `receipt-progress`, `order-experience`, `state/public-api-transport`, `state/order-view`, `state/checkout-failure`, `checkout-continuity` e `pix-resume-contract` | `# tests 89` / `# pass 89` / `# fail 0` |
| M6 | `tsc --noEmit -p apps/menu/tsconfig.json` e `tsc --noEmit -p services/api/tsconfig.build.json` | os dois com EXIT 0 |
| M7 | jest `src/grafo-de-injecao.spec.ts`, mais `src/database/onda3-schema-preflight.spec.ts` e `onda3-online-migrations.contract.spec.ts` | 3/3 e 48/48 |
| M8 | Bytes `\r` nos 17 arquivos de pagamento e loja tocados, mais `git diff --check HEAD` | 0 em todos; `diff --check` limpo |

---

## 2. Prova por ponto

### 2.1 k1: o motivo no 402 é só um campo a mais

**`payment-charges.service.ts`.** O diff tem 7 trechos (`git diff -U0`). Nenhum troca linha executável:

| Trecho | O que é |
|---|---|
| `:559-625` (novo) | Três coisas: o tipo `CardRefusalReason`, a lista congelada `CARD_REFUSAL_REASONS` (`Object.freeze`) e a função pura `cardRefusalReasonOf` |
| `:676-678` | Só comentário em `recusaComprovadaNaCriacao` |
| `:2840` e `:3548` | Só o tipo de retorno do `declined` ganha o campo |
| `:2904` | Reenvio sobre linha FAILED: `cardRefusalReason: cardRefusalReasonOf(charge.settleError) ?? 'GENERIC'`. Continua **sem rede**, e o spec "reenvio depois de FAILED" exige `createCardCharge` não chamado |
| `:3115` | Recusa do emissor: `'ISSUER_DECLINED'` literal. O `update` FAILED com `marcadorDeRecusa` logo acima não tem diff |
| `:3618` | Recusa comprovada na criação: `recusa.reason`. O CAS e a busca pela referência não têm diff |

**`public-order.service.ts`.** Dentro do bloco congelado, o 402 ganhou a linha `cardRefusalReason: resultado.cardRefusalReason` (`:2837`) e o comentário acima dela ganhou duas linhas. Os quatro desfechos, `recusarPorCartaoNaoAutorizado`, a ordem, o desafio e a chave são idênticos (M1). Fora do bloco, só mudou o texto de `orderAboveMaximum` (`:1156`).

O campo chega inteiro ao cliente:
- **Um lançador só.** `PUBLIC_ORDER_CARD_DECLINED` só nasce em `public-order.service.ts:2835` (grep fora dos specs).
- **Um chamador só.** `chargeReservedCard` só é chamado ali.
- **Nada no caminho reescreve o corpo.** Não há `APP_FILTER`, `useGlobalFilters` nem interceptador com `catchError` na loja pública. A fase 2 roda **depois** de `runCriticalPublicCommand` (`public-store.controller.ts:1587`), então a exceção sai como o Nest a serializa.
- **Prova do corpo.** `cartao-online-no-link.spec.ts` agora confere o corpo inteiro com `toEqual`: emissor `{code, message, cardRefusalReason:'ISSUER_DECLINED'}` e criação `{…, 'AMOUNT'}`, com a frase até 50.

**Frase ≤ 50.** Medi o que pode sair no `declined`:

| Fonte | Frases | Maior |
|---|---|---|
| Criação, `MENSAGEM_DE_RECUSA_NA_CRIACAO` | 7 | 45 |
| Emissor, `CARD_DECLINE_MESSAGES` | 7 | 46, preso pelo spec do adaptador |
| Reserva `CARD_DECLINED_FALLBACK_MESSAGE` | 1 | 41 |

O spec novo "toda frase que um `declined` pode levar cabe no limite de 50" cobre a reserva.

**O leitor do marcador fica do lado seguro.**
- `cardRefusalReasonOf` só devolve motivo para os dois escritores de `CARD_DECLINED:`:
  - `marcadorDeRecusa` (`:421`), cujo balde vem do enum `CardDeclineReason`, que nunca começa por `CREATION_`;
  - `recusaComprovadaNaCriacao` (`:679`).
- Família desconhecida ou herdada do protótipo (`constructor`) vira `GENERIC`, com `hasOwnProperty`.
- `MP_ACCOUNT_MISMATCH_2034`, `MP_PAYMENT_METHOD_UNRESOLVED_2131`, o marcador de valor, minúsculas e espaço inicial devolvem `null`. Os specs cobrem os 21 casos.

**A loja só consome o campo.**
- `attempt()` (`api.ts:1361-1367`, fora dos blocos) só **anota** o campo no `ShopError`, filtrado pela lista fechada. Ele não muda o `throw`.
- O `CheckoutScreen` usa o motivo só para três coisas:
  - esconder "Usar outro cartão" na recusa `AMOUNT`;
  - trocar o rótulo para "Corrigir dados" nas recusas de dado;
  - trocar uma frase maior que 50 pela reserva.
- O desfecho continua decidido pelo `code` (`CARD_DECLINED_CODE`), como na R3. Nenhuma saída envia nada sozinha, e o "Corrigir dados" chama o mesmo `retryWithAnotherCard` (remonta o formulário e zera `cardPrepared`). Logo o próximo envio sempre faz `seal()` e gera **token novo**.

### 2.2 k2: `CARD_REFUSED` só troca uma palavra, e só sob pedido

**Servidor** (`public-order-tracking.ts:799-808`, `public-store.controller.ts:1676-1921`):

| Ponto | Como está |
|---|---|
| Quando sai `CARD_REFUSED` | Só no `case FAILED` e só com três condições juntas: `emitCardRefused`, `charge.refusedByCard === true` e `!charge.paidAt`. Fora disso, `EXPIRED` como antes. O journal de estorno continua decidindo antes (`refundIntent` primeiro) |
| `refusedByCard` | `rail === CARD` e `status === FAILED` e `cardRefusalReasonOf(settleError) !== null`. É calculado no controller e vira booleano antes do retrato. `settleError` e `rail` não entram no `charge` passado à projeção |
| A leitura | É a **mesma** `findFirst`, com o mesmo `where` (tenant, filial e ticket), só com dois campos a mais no `select`. Nenhuma consulta nova e nenhuma escrita |
| Opt-in | `readPublicTrackingPaymentView` aceita só a string `'v2'`. Valor desconhecido, ou repetido na query, cai no vocabulário velho sem 400. A ordem dos dois deploys não quebra nenhuma ponta |
| Quem consome `publicPaymentStatus` | Um lugar só (`projectPublicTracking`, grep em `src`). Nenhum `journeyStep`, `awaitingPayment` ou `paymentAction` depende da palavra |

Prova: `public-tracking-view.spec.ts` (novo bloco).
- Com `v2`: criação e emissor dão `CARD_REFUSED`, e o JSON não contém `settleError`, `refusedByCard`, `rail`, `CARD_DECLINED`, `mp_cause` nem o id da cobrança.
- Sem o parâmetro, ou com `v3`, `V2`, array, `null`, `{}` ou `2`: `EXPIRED`.
- Pix FAILED, 2034, 2131 e FAILED sem marcador: `EXPIRED` mesmo com `v2`.
- PENDING com marcador antigo: `PENDING`.

**"Nada foi cobrado" é verdade onde `CARD_REFUSED` aparece.**
- O FAILED com marcador `CARD_DECLINED:` só nasce de dois jeitos (§2.3 da revisão final da R3):
  - status `rejected` do emissor, sem captura;
  - recusa comprovada: 400, tabela fechada, busca vazia e CAS sobre linha sem id e sem `paidAt`.
- FAILED é terminal: `settleIfPaid` devolve cedo, e o webhook e a varredura não o ressuscitam (sem diff).
- A projeção ainda exige `!paidAt`.

**Loja.**
- **Leitura.** `api.trackOrder` (fora dos blocos) é a mesma rota, com o mesmo `READ` e o mesmo schema, mais `&paymentView=v2`. O `api.track` congelado continua sem o parâmetro e segue servindo `completePlacement` (`App.tsx:1557`). O `pub03` prende as duas URLs.
- **`DoneScreen`: as regras de dinheiro tratam `CARD_REFUSED` como tratavam `EXPIRED`.**
  - `stopsTracking`: para no degrau terminal, como `EXPIRED`.
  - `bankConfirmationAvailable`: some, como `EXPIRED`, então não há "Continuar confirmação" sobre cobrança morta.
  - `settlesActiveOrder` depende só do degrau, sem mudança.
  - Nada mexe na transação ativa.
- **"Pedir de novo com Pix"** (`App.tsx:2639-2735`).
  - É `leaveOrder`, o **mesmo** corpo do `onNewOrder` de antes, extraído sem mudança. Ele recusa com `submissionLockedRef`, zera `transactionRef`/`transaction` e volta ao cardápio.
  - Em seguida, `intent: "PIX_ONLINE"` no rascunho e `reorderPastOrder`, que só enche a sacola (`cart.add`) e também recusa com `submissionLockedRef`.
  - **Nada é enviado.** O pedido novo nasce com chave, ticket e cobrança novos, pelo envio de sempre e pelo toque do cliente.
  - O botão fica desligado com `newOrderBlocked`, como "Fazer outro pedido".

### 2.3 N1 da R3: a extração de causas não descarta mais nada

- **O que muda.** `mercadoPagoErrorCauses` (`payment-account-mismatch.ts:42-62`) troca o item ilegível por `'malformed'` e acrescenta `'truncated'` quando há mais de 8 causas.
- **Por que não vira prova.** Nenhuma das duas marcas está em `CAUSA_DE_RECUSA_NA_CRIACAO` (só números) e o teste é `hasOwnProperty`, então qualquer marca faz `recusaComprovadaNaCriacao` devolver `null` (`:661-666`). A mudança **só retira** casos da prova: não cria FAILED, cobrança nem escrita.
- **Leitores de `providerCauses`, medidos com grep fora dos specs:**
  - o classificador (`:657`), que só é alcançável com `code === 'MERCADOPAGO_CARD_CHARGE_FAILED'`, ou seja, só cartão;
  - o log `card_charge_unknown_outcome` (`:3046-3047`), também só cartão.
- **Pix.** O Pix **atribui** (`mercadopago.client.ts:597`) e **ninguém lê**: `safeErrorDescriptor` só lê `name`, `code` e `message`. Os detectores de 2034 e 2131 leem o corpo cru com funções próprias, sem diff.
- **Provas.**
  - `card-creation-refusal.adapter.spec.ts`, com o adaptador real: `[4037, {description}]`, `[4037, {code:'com espaço'}]`, `[4037, null]` e 8×4037 + 1 dão `unknown`; 8×4037 sozinhas ainda viram recusa.
  - `payment-account-mismatch.spec.ts`: o texto de fora continua sem atravessar (`SECRET`, `secret` e `nested` ausentes).

### 2.4 O que não mudou

- **Payload, valor e chave.** `mercadopago-card.client.ts`, `mercadopago.client.ts` e `integration-adapter.ts` não têm diff. `idempotencyKey: charge.id` (`:2990` no cartão, `:2291` e `:3451`) e as travas `hasAmbientTransaction` (`:2256`, `:2872`, `:3388`) estão fora de todos os trechos do diff.
- **Duas fases, varredura e webhook.** `reconcilePublicOrderCharge` (`:3721`) e `settleIfPaidWithinTenant` (`:4367`) estão fora do diff.
- **Pix, cartão salvo e carteira.** Os blocos estão iguais (M1). O `AccountWallet.tsx` só moveu frases para `tu.wallet`, com o mesmo texto letra por letra e as mesmas chamadas e condições.
- **Recuperação.** `sendFrozen`, `recoverOrder`, `submit`, `completePlacement` e `state/public-order-transaction.ts` não têm diff. A guarda nova da mesa (`App.tsx:2212`) é a **mesma** condição que o `submit` congelado já lançava (`:1895`), só que checada antes e sem gravar nem enviar nada.
- **Grafo de injeção.** O controller importa uma função pura de `payment-charges.service.ts`, que já estava no grafo dele via `public-order.service.ts`, e esse serviço não importa nada de `public-store`. Ciclo novo: nenhum. `grafo-de-injecao.spec.ts` está verde (M7).

---

## 3. Os três repinos, conferidos um a um

| Pino | O que o comentário diz | O que medi |
|---|---|---|
| API `cobrarCartaoSeNecessario`, `fa68b1c3…` → `c51a7101…`, "240 linhas" | Uma linha no corpo do 402 e duas de comentário; nada mais | `diff` do bloco: a linha `* reagir sem depender da frase em portugues.` vira três linhas de comentário, e entra `cardRefusalReason: resultado.cardRefusalReason,`. Os dois hashes batem e o bloco tem 240 linhas (o "229" antigo do HEAD estava velho: eram 237) |
| API manifesto `payments/**`, `fd4c53cf…` → `900ef9cf…`, "47 → 47, DOIS alterados" | `payment-charges.service.ts` (o motivo nos três `declined`, sem escrita, condição ou chamada nova) e `payment-account-mismatch.ts` (N1) | M2: 47 arquivos e exatamente essas duas linhas. Li o diff inteiro dos dois (§2.1, §2.3). As frases, a tabela, o 400, o CAS e a busca estão sem diff. O N2 e o N3 da R3 foram atendidos no comentário: o 1º parágrafo diz "ENDURECIDO NO 3º REPINO", o "uma vez" foi explicado e o diff foi escrito no próprio pino. Como a base `fd4c53cf` é o HEAD commitado, este repino é recalculável dos dois lados, ao contrário do `bc11e70f` |
| Loja `schemas:paymentStatus`, `5f99b6c9…` → `efbbbb4d…` | Uma palavra a mais na lista fechada | `diff` do bloco: só a linha do `enumValue` ganha `"CARD_REFUSED"`. `api:payment-types` está igual (`96b4699f…`, M1), e o `TrackedPaymentStatus` está declarado fora do bloco (`api.ts:660`). `payment-status-contract.test.ts`, que lê o union da API, está verde (M5) |

Nenhum outro pino de pagamento mudou. `pub03-contract` prende o espelho do enum (API ↔ loja), as duas URLs de acompanhamento e as provas do gate.

---

## 4. A migration do agendamento não toca pedido "para agora"

O que `20261003120000_loja_r4_agendamento_desligado` faz: `ALTER COLUMN … SET DEFAULT false` mais `UPDATE … SET false WHERE = true`. Só dado e padrão; o schema diz `@default(false)`, sem drift.

**Por que o pedido sem `scheduledFor` não muda:**

1. **O interruptor só é lido depois de haver data.** `resolveSchedule` devolve `null` na **primeira** linha quando não há `scheduledFor` (`public-order.service.ts:2986`), antes do `if (!schedule.enabled)` (`:2991`).
2. **Loja aberta ou fechada decide como antes.** Com `scheduledFor = null`, `agendadoParaJanelaFutura` é `false` (`:1059`). A cerca do commit (`:2064-2074`) só olha agendamento quando `agendadoNoCommit !== null`.
3. **Ninguém mais lê `publicScheduleEnabled`.** As leituras são só estas (grep):
   - o `select` do envio (`:874`);
   - o cabeçalho da loja (`controller:488`);
   - a aba e o DTO;
   - `publicScheduleOf`.

   Nenhum caminho de pagamento, liberação de agendado, varredura ou aceite lê o campo. A loja só valida `schedule.enabled` como booleano no schema e não decide nada por ele.
4. **Replay de comando concluído não passa por aqui.** Ele não roda o handler (`replayResult` → `replayPublicReceipt`), então um agendado criado antes do deploy e reenviado devolve o recibo, sem 400.
5. **O agendado novo é recusado antes de qualquer escrita.** É um 400 `PUBLIC_ORDER_SCHEDULE_REFUSED` na fase 1, sem ticket nem cobrança. Prova: `public-order-agendamento-v5.spec.ts` ("a filial que DESLIGOU…"). O motor segue provado com `publicScheduleEnabled: true` explícito em `public-order-agendado-e-prepagamento.spec.ts`. O dublê antes dependia do `?? true` e agora declara o valor, sem perder nenhum caso.
6. **Os contratos de migration estão verdes** (M7).

Sobre lock: o `ALTER … SET DEFAULT` é só metadado (instantâneo), e o `UPDATE` toca no máximo as 16 filiais. O envio só **lê** `BranchSettings`.

---

## 5. Frases encurtadas: só texto

- **Os campos não mudam.** `public-store-error-copy.ts` e `branch-opening-hours.ts` (`storeClosedMessage`, `WEEKDAY_NAMES`) só trocam strings. Os `code`, os status HTTP e os campos `fulfillment`/`paymentIntent` são os mesmos. `decideStoreOpen` e `scheduleAcceptsAt` não têm diff.
- **Ninguém casa texto.** Nenhum consumidor compara as frases velhas (grep em `apps/menu/src`, `scripts` e `synthetic-monitor`).
- **A garantia de dinheiro saiu do título e ficou na dica.** O spec novo de `public-store-error-copy.spec.ts` **lê `apps/menu/src/strings.ts`** e exige, para cada par título + dica:
  - título ≤ 50 e conjunto ≤ 80;
  - "nada foi cobrado/enviado" exatamente **uma** vez onde sempre houve;
  - um verbo de ação.

  `strings.ts` não tem diff, então a aba aberta antes do deploy lê título novo + dica de sempre, com a garantia uma vez. As três frases longas (chave, captcha, tentativas) ficaram longas de propósito e a loja não as mostra.
- **Tudo isso acontece antes de cobrar.** Todas essas recusas são da fase 1, antes de qualquer cobrança, então "nada foi cobrado" é sempre verdade.

---

## 6. Notas (nenhuma bloqueia; nenhuma toca dinheiro)

### P1 (prova pendente do integrador): o caso k2 do gate de recuperação nunca rodou

- **O que mudou no gate.** `scripts/check-menu-payment-recovery.mjs` ganhou o caso `card-online-refused` (o 402 do 4037 se perde, o replay sai sem token e o acompanhamento diz "Cartão recusado"). O arquivo ainda mudava às 10:00:25.
- **O recibo existente não cobre o caso.** `r4-loja-final-menu-payment-recovery` (09:37) é anterior e tem só os 3 casos antigos, PASS.
- **Revisei o estado das 10:00:**
  - os casos antigos não foram afrouxados;
  - `journeyId === 'card-online'` → `journey.onlinePayment.card` é igual ou mais amplo;
  - o assert da CSP só ganhou mensagem;
  - o caso novo exige 1 tentativa no provedor, 0 depois da recarga, mesma chave, replay sem token, `paymentView=v2` e as duas linhas a 390 e 360.
- **O que o integrador precisa fazer.** Rodar a versão final no `dist` final e anexar o recibo. Os três casos antigos têm de seguir com 1 pedido, 1 cobrança, `sameKey` e `retryWithoutCardToken`.
- **Conferir o comentário novo.** Ele cita uma violação `inline` da CSP no documento do formulário do cartão, "que todo percurso de cartão do gate principal registra e não conta". O integrador deve confirmar que é a mesma tolerância já existente, e não uma nova.

### P2 (UX): a frase do acompanhamento recusado promete saídas que podem não existir

- **A frase.** `refusedBody` ("Nada foi cobrado. Peça de novo com Pix ou outro cartão.") aparece em **todo** `CARD_REFUSED`.
- **Onde ela erra.**
  - Na recusa por **valor**, outro cartão não resolve; é o mesmo caso que o k1 consertou no checkout.
  - Na filial **sem** Pix online, o botão de Pix nem aparece.
- **Por que a tela não sabe.** O acompanhamento não carrega o motivo, de propósito.
- **Sugestão** para o revisor de UX: uma frase neutra ("Nada foi cobrado. Faça um novo pedido.") ou uma frase que dependa de `pixOnline`.

### P3 (UX): "Corrigir dados" não alcança o e-mail

- **O caso.** Na recusa `PAYER_EMAIL`, "Corrigir dados" remonta o formulário do cartão, mas o e-mail do pagador não mora nele. Ele vem da conta ou do contato (`payerEmail`).
- **CPF está certo.** `PAYER_DOCUMENT` funciona, porque o documento está no formulário.
- **Dinheiro:** nenhum. O próximo envio faz `seal()` e gera token novo, como em "Usar outro cartão".

### P4 (dono): o agendamento é desligado no deploy, não 48 h depois

- **O que muda em relação à R3.** A R3 (§6.2) recomendava gravar `false` 48 h depois do deploy, pelo prazo das abas antigas. A migration grava no deploy.
- **Dinheiro:** seguro. A recusa é um 400 na fase 1, antes de ticket e de cobrança (§4.5), e o `sendFrozen` congelado trata 400 com código como definitivo, sem cobrança.
- **Única consequência.** Uma aba aberta antes do deploy da R3, que ainda oferece "agendar", lê "Esta loja não aceita agendamento. Peça para agora.". Fica registrado para o dono.

### P5 (herdado, sem exposição nova): a corrida residual do m1 da R3

- **O que é.** A fase 2 duplicada e simultânea, restrita a causas determinísticas pelo corpo.
- **O que a R4 muda.** Nesse caso hipotético, `CARD_REFUSED` passa a dizer "Nada foi cobrado" também no acompanhamento, onde o 402 e o motivo do ticket já diziam.
- **Risco novo:** nenhum. O FAILED continua exigindo o 400, a tabela, a busca vazia e o CAS, e nada disso mudou.

### P6 (nit, comentário do pino)

- **O texto.** O comentário do manifesto diz "o Pix usa a mesma função só para log (`providerCauses`)".
- **O que medi.** No trilho Pix o campo não tem **nenhum** leitor (§2.3).
- **Efeito.** A afirmação é mais fraca que a verdade, e não errada no que importa. Não precisa de repino.

### Fora do escopo de pagamento (para o integrador e o revisor de UX)

- **A baseline da loja foi regravada às 09:29** (`scripts/baselines/menu-browser-quality.json`, +89/−97).
  - O motivo é a aposentadoria do passo do aceite de privacidade, com `retiredAt` e duas entradas `pendingRemeasure` do pino de mapa.
  - Conferi a **direção**: todos os `steps` e `deadControls` que mudaram **desceram**. O `pub03` inverteu a exigência: nenhuma entrada carrega o toque, fora as duas pendentes.
  - Nada disso é percurso de pagamento. A decisão de aceitar a regravação é do integrador.
- **O teto `totalJs` desceu** de 247.983 para 246.246, com medida normalizada. Não sobe.

---

## 7. Conclusão para o integrador

Pix e cartão **continuam funcionando** do ponto de vista do código:

- k1 e k2 são campos e palavras a mais, sem efeito em cobrança, chave, valor, duas fases, varredura, cartão salvo ou recuperação.
- O endurecimento N1 só pode deixar de gravar FAILED.
- Os três repinos são verdadeiros e recalculáveis.
- A migration não toca pedido "para agora".

**Pode mesclar do ponto de vista de pagamento**, com uma condição: rodar no `dist` final o `check-menu-payment-recovery.mjs` na versão final, com os 3 casos antigos e o caso k2 em PASS (P1). Também os perfis `--include-conditional-online-payment` (`card-online`, `card-online-refused` e `card-online-declined`, com `tokenRequests = 1`), cujo último recibo (`r4-loja-final-menu-browser-online`, 09:37) é PASS. As notas P2 e P3 vão para o revisor de UX; a P4 é registro para o dono.

Recibos desta revisão: `scratchpad/r4-payreview/` (`freeze-audit.{mjs,txt}`, `manifest-audit.{mjs,txt}`, `block-*.{head,work}.txt`, `jest-payments-publicstore.txt`, `menu-freeze-pub03.txt`, `menu-focused.txt`, `menu-tsc.txt`, `api-tsc.txt`, `jest-di.txt`, `jest-migrations.txt` e os `diff-*.txt`).
