# Onda R4: revisão FINAL de pagamento (03/10/2026)

Revisor de pagamento independente, só leitura. O único arquivo escrito no repositório é este. Os recibos brutos estão no scratchpad da sessão (`scratchpad/r4pf/`).

- **Árvore revisada**: `fix/loja-v5-r4` em `93533cfd` (HEAD), com a R4 inteira não commitada por cima. É o diff final, incluindo as correções do fixer.
- **Árvore parada desde a prova final**: o fonte de produto mais novo é de 13:37 (painel). Na loja, o mais novo é `strings-checkout.ts`, de 13:18. O `dist` da loja usado nos recibos `r4-final-*` foi construído às 14:08 (`artifactFreshness.stale = false`). Os recibos finais cobrem, portanto, exatamente este código.
- **O que não fiz**: navegador, `gate:local`, commit, stash, checkout ou `git add`. Usei o Node portátil 22.23.3.

## Veredito: **APPROVE-WITH-NOTES**: 0 blocker, 0 major, 5 notas (nenhuma move dinheiro)

| # | Afirmação | Resultado |
|---|---|---|
| 1 | Nada muda em QUANDO ou COMO uma cobrança é criada, repetida, conciliada ou marcada. O k1 e o k2 só acrescentam campo ou texto | **Provado** para o k1 e o k2 (§2.1). A única mudança de marcação é o endurecimento N1 da R3, que só pode **tirar** casos de FAILED, nunca acrescentar (§2.1, nota N2) |
| 2 | O rodapé depois de uma recusa nunca reenvia o mesmo token selado nem cria cobrança duplicada. "Corrigir dados" só sela token NOVO no toque explícito em Pagar | **Provado** (§2.2). Há uma nota de UX: voltar sem editar e tocar em Pagar repete a recusa, sem dinheiro (N1) |
| 3 | Tirar o ramo v4 do `CardPaymentForm` não quebra nenhuma montagem viva. Selo, SDK e tokenização ficam intocados | **Provado** (§2.3) |
| 4 | Loja velha com API nova e loja nova com API velha continuam seguras (enum fechado + opt-in `paymentView`) | **Provado** (§2.4) |
| 5 | Cada repino tem motivo verdadeiro e cobre exatamente os bytes mudados | **Provado** por recálculo independente (§3) |
| 6 | A migration do agendamento não afeta pedido não agendado | **Provado** (§4) |

---

## 1. O que medi

| # | Comando | Resultado |
|---|---|---|
| M1 | Auditoria própria de TODO bloco `[freeze:…]` da API e da loja, HEAD contra árvore (`r4pf/freeze-audit.mjs`, mesma extração de `frozenBlock` e mesma normalização `\r\n`→`\n` dos specs) | **28 blocos, 2 mudaram, 26 iguais byte a byte**. Mudaram `cobrarCartaoSeNecessario` (`fa68b1c3`→`c51a7101`, 237→240 linhas) e `schemas:paymentStatus` (`5f99b6c9`→`efbbbb4d`, 13→13). Ficaram iguais `create:*` (4), `reservarPrePagamento`, `emitirPixSeNecessario`, `savedCard:authorization`, `wallet:gate`, `wallet:authorizePayment`, `dto:card`, `dto:card-field`, `store:onlinePayment`, `store:onDeliveryPayment`, `completePlacement`, `sendFrozen`, `recoverOrder`, `submit`, `api:*` (5), `schemas:acao-exactKeys`, `lazy:card-form` e `vite:*` (2) |
| M2 | Manifesto `payments/**` recalculado com a regra do spec | HEAD: `files=47 sha256=fd4c53cf…`. Árvore: `files=47 sha256=900ef9cf…`. Diferem exatamente `payment-account-mismatch.ts` e `payment-charges.service.ts` |
| M3 | `services/api`: `jest --config ./test/jest-unit.json --runInBand src/payments src/public-store` | `Test Suites: 132 passed, 132 total` / `Tests: 2324 passed, 2324 total` / EXIT 0 (62 s) |
| M4 | `apps/menu`: `node --test payment-rail-freeze.test.mjs pub03-contract.test.mjs` | `# tests 28` / `# pass 28` / `# fail 0` |
| M5 | `apps/menu`: `node --test` em 18 arquivos: `card-payment-form`, `checkout-experience`, `checkout-continuity`, `checkout-preparation`, `order-experience`, `receipt-progress`, `refund-pending`, `bank-confirmation`, `wallet`, `api-tracking`, `card-preview-focus`, `table-checkout`, `scheduled-order` (`.behavior`), mais `state/public-api-transport`, `payment-status-contract`, `state/checkout-failure` e `state/order-view` | `# tests 125` / `# pass 125` / `# fail 0` |
| M6 | `tsc --noEmit -p apps/menu/tsconfig.json` e `tsc --noEmit -p services/api/tsconfig.build.json` | EXIT 0 nos dois. Isso prova também que nenhuma montagem passa mais `experience` ao `CardPaymentForm`: o prop saiu do tipo |
| M7 | jest `src/grafo-de-injecao.spec.ts` e `src/database/onda3*` (preflight e contrato das migrations online) | 3 suítes, 51/51 |
| M8 | Bytes `\r` nos 16 arquivos de pagamento, loja e migration tocados, mais `git diff --check HEAD` | 0 em todos; `diff --check` limpo |
| M9 | Diff do fixer (`r4-final-diff-checkout-e-cartao.diff`) contra o `git diff HEAD` atual dos 4 arquivos que ele cobre | **Idênticos** (fora as linhas `index`) |

---

## 2. Prova por ponto

### 2.1 (1) Criar, repetir, conciliar e marcar: nada muda pelo k1 nem pelo k2

**API, `payment-charges.service.ts`.** Li o diff inteiro. Os 7 trechos são estes:

| Trecho | O que é |
|---|---|
| `:559-625` | Tipo `CardRefusalReason` (`:577`), lista `CARD_REFUSAL_REASONS` congelada (`:579`) e a função pura `cardRefusalReasonOf` (`:606`). Ela não escreve nada, não faz I/O e usa `hasOwnProperty` |
| `:673-678` | Só comentário |
| `:2840-2846`, `:3548-3553` | Só tipo de retorno |
| `:2902-2904` | Reenvio sobre FAILED: o `return` ganha `cardRefusalReason`. A condição `charge.status === 'FAILED'` (`:2897`) e a falta de rede são as mesmas |
| `:3115` | Emissor: um literal a mais no `return`. O `update` FAILED acima não tem diff |
| `:3618` | Criação: `recusa.reason` no `return`. O CAS e a busca pela referência não têm diff |

- As linhas que controlam a cobrança estão fora de todo trecho: `idempotencyKey: charge.id` (`:2291`, `:2990`, `:3451`), `hasAmbientTransaction` (`:2872`), a tabela `CAUSA_DE_RECUSA_NA_CRIACAO` (`:477-…`), as quatro condições de `recusaComprovadaNaCriacao` (`:645-669`), o log `card_charge_unknown_outcome` com o `return 'unknown'` (`:3034-3053`), a conciliação e a liquidação.
- Os outros 45 arquivos de `payments/**` estão iguais (M2), incluindo `mercadopago-card.client.ts` e `mercadopago.client.ts` (Pix).
- **Consumidor único do `declined`**: `public-order.service.ts:2812` (grep fora dos specs). Lá o 402 só ganhou `cardRefusalReason: resultado.cardRefusalReason` (`:2837`). O outro trecho do arquivo é o texto de `orderAboveMaximum` (`:1156`).

**N1 da R3** (`payment-account-mismatch.ts:42-62`) é a única mudança que mexe em **marcação**, e ela vai na direção segura:
- **O que muda.** Item ilegível vira `malformed`, e uma 9ª causa acrescenta `truncated`. Nenhuma das duas marcas está em `CAUSA_DE_RECUSA_NA_CRIACAO`. Como o teste é `hasOwnProperty` (`:660-667`), a presença de qualquer uma delas faz o classificador devolver `null`.
- **Prova do subconjunto.** O conjunto de respostas que viram FAILED depois do N1 está contido no conjunto de antes. Antes, os itens ilegíveis sumiam e a parte legível podia "provar" a recusa. Agora o mesmo corpo fica `unknown`: a cobrança segue PENDING e passa pela conciliação de sempre. Nenhum caso novo vira FAILED.
- **Leitores de `providerCauses`** (grep fora dos specs): só o classificador (`:657`) e o log do desfecho desconhecido do cartão (`:3046-3047`). O Pix grava o campo (`mercadopago.client.ts:597`), mas ninguém o lê, e `safeErrorDescriptor` só lê `name`, `code` e `message`. Os detectores 2034 e 2131 leem o corpo cru e não têm diff.

**k2, API.**
- `refusedByCard` é calculado no controller (`public-store.controller.ts:1855-1868`) e entra no retrato como booleano. A leitura é a mesma `findFirst`, com o mesmo `where` (`:1822-1827`) e dois campos a mais no `select` (`:1849-1850`). Não há escrita nem consulta nova.
- `publicPaymentStatus` só devolve `CARD_REFUSED` no `case FAILED`, quando `emitCardRefused && refusedByCard === true && !paidAt` (`public-order-tracking.ts:802-808`). O jornal de estorno continua decidindo antes (`:779-793`).
- O único consumidor de `refusedByCard` é essa função. O `journeyStepOf(retrato)` (`:1913`) e o `paymentAction` (`:610-617`) não o leem.

### 2.2 (2) O rodapé depois da recusa não reenvia token nem duplica cobrança

**Prova estrutural: só existe UM caminho do checkout até a rede, e ele sempre sela token novo.**
1. `handleSubmit` (`CheckoutScreen.tsx:916`) chama `cardRef.current.seal()` a cada envio (`:1016`). O token é uma variável local (`:1010`) e vai a `onSubmit` → `submit` → `sendFrozen` como parâmetro vivo, nunca guardado. O jornal congelado o exclui (`App.tsx:1636-1649`).
2. `seal()` (`CardPaymentForm.tsx:315-372`) chama `prepareCardPayment` → `createCardToken` (`state/card-tokenization.ts:677`) **a cada chamada**, sem cache. O mesmo vale para o cartão salvo (`SavedCardPaymentForm.tsx:38-45`, `createCardToken({cardId})`) e para a conta (`AccountCardPaymentForm.tsx:41`, "a second, fresh token"). Nenhum desses arquivos tem diff.
3. Cada envio novo nasce com UUID nova (`App.tsx:2152`, `newClientRequestId()`), portanto com ticket e cobrança novos. A chave de idempotência do provedor é `charge.id`.
4. O 402 com veredito marca o comando `rejected` e volta a `idle` (`App.tsx:1758-1770`, congelado, sem diff). Nada fica pendente para ser reenviado com o token antigo.

**O rodapé na recusa aberta** (`CheckoutScreen.tsx:1311-1319`):
- É `type="button"` e chama `exitRefusal` ou `fixRefusal`. Nenhum dos quatro handlers toca a rede nem sela:
  - `payWithPixAfterRefusal` (`:836`): troca a forma e põe o foco no envio;
  - `chooseAnotherMethodAfterRefusal` (`:842`): rola até a escolha;
  - `retryWithAnotherCard` (`:852`): zera `cardPrepared` e remonta;
  - `correctCardData` (`:895`): só abre a página e põe o foco.
- O `onSubmit` do form recusa enquanto a página do cartão está aberta (`:1434`).
- O único `type="submit"` é o "Pagar" do ramo final (`:1372`).
- Trocar a forma no seletor encerra a recusa (`:1825`).

**"Corrigir dados"** não remonta nada e não sela nada.
- O "Confirmar" do formulário (`CardPaymentForm.tsx:665-671`) só valida, com `setConfirmed(true)`.
- O próximo token só nasce no toque em "Pagar", que roda `handleSubmit` → `seal()` dos mesmos campos montados. É o mesmo caminho que a nova tentativa do emissor já usava na R3.

**Provado em teste.** `checkout-experience.behavior.test.ts` ("an amount refusal holds the footer only for THAT total…") usa o formulário real e exige `sent === 1` e `preparations === 1` depois de "Corrigir dados", com o CPF mantido e o foco nele. O teste das 8 famílias exige `sent === 1` pelo rodapé.

**No navegador**, sobre o `dist` final, cada percurso de cartão teve `tokenRequests = 1`: `card-online`, `card-online-refused`, `card-online-declined` e `card-online-refused-data` (`r4-final-menu-browser-online.json`). A recuperação passou nos 4 casos, com 1 pedido, 1 cobrança, `sameKey` e `retryWithoutCardToken` (`r4-final-menu-payment-recovery.txt`).

**Cobrança duplicada: não existe caminho novo.**
- Toda recusa que abre o rodapé novo é FAILED sem `paidAt`: o emissor `rejected`, ou o 400 comprovado com busca vazia e CAS.
- Quando a pessoa paga de novo, é um pedido novo, pelo envio de sempre. A R4 só **reduz** os reenvios: valor e dado deixam de oferecer "Pagar com cartão".

### 2.3 (3) O ramo v4 do `CardPaymentForm` saiu sem tocar montagem viva

- **No HEAD, as três montagens passavam `experience`**: `CheckoutScreen.tsx` em `:1867` (`AccountCardPaymentForm`, que repassa `{...props}`) e em `:1880` (`CardPaymentForm`), e `AccountWallet.tsx:43`.
- O `experience` da linha `:1787` do HEAD é do `PaymentSelector`, que continua com o prop (`:1852`).
- `SavedCardPaymentForm` não usa o prop.
- Agora o tipo não tem mais `experience`, e o `tsc` está verde (M6). Logo, ninguém o passa.
- **Saída igual à do HEAD com `experience=true`**, em cada ramo:
  - a classe `shop-cardpay--v5`;
  - o cabeçalho e o "confirmado";
  - `hidden={Boolean(onCardPageChange) && !cardPage}`: a carteira não passa `onCardPageChange` e fica visível, como antes;
  - `Card3D`, a faixa de bandeiras, as dicas `shop-cardpay__sr`, os `details`, o `fieldset` de parcelas e o "Confirmar".
- **Saíram só** o `<select>` de parcelas e as classes `shop-field__hint` que só existiam com `experience=false`.
- **Intocados**: `seal`, `useImperativeHandle` (`:306-375`), o efeito do SDK e dos campos seguros (`:205-281`), `prepareCardPayment` e `lazy:card-form` (M1). Os trechos do diff começam depois de `:375`.

### 2.4 (4) Ordem de deploy: as quatro combinações

| Loja | API | 402 do cartão | Acompanhamento |
|---|---|---|---|
| Velha (aba aberta) | Nova | O corpo de erro não passa por schema (`http-contract.ts`: `payload` cru), e `serverUserMessage`/`serverDeclaredCode` só leem `message`/`code`. O campo a mais é ignorado | A loja velha não manda `paymentView` → `readPublicTrackingPaymentView` dá `false` (`public-tracking-view.ts:30-32`) → `EXPIRED`, que o enum velho aceita |
| Nova | Velha | Sem campo, `cardRefusalReason` vira `null` (`api.ts:1361-1367`: só passa valor da lista fechada). A tela faz o que a R3 fazia: "Pagar com cartão" no rodapé, saída que remonta. As frases do HEAD têm ≤ 50 caracteres e aparecem inteiras | O handler velho só lê `@Query('view')` (HEAD `:1672`), sem DTO de query inteira. O `ValidationPipe` não enxerga `paymentView`, que é ignorado → `EXPIRED` |
| Nova | Nova | Motivo fechado; espelho preso pelo `pub03-contract` | `trackOrder` manda `?view=v5&paymentView=v2` (`api.ts:1655-1660`) → `CARD_REFUSED` só sob as três condições. O `api.track` congelado (usado por `completePlacement` e `OrderHistoryCards`) segue sem o parâmetro, e nenhum dos dois lê `paymentStatus` |
| Qualquer | Qualquer | — | `paymentView` repetido (array), `V2`, `v3`, `null` ou `{}` dão `false`, sem 400 (`public-tracking-view.spec.ts`) |

- **Na loja, `CARD_REFUSED` é tratado como `EXPIRED`** pelas regras de dinheiro:
  - `stopsTracking` (`DoneScreen.tsx:128-140`) para no degrau terminal;
  - `bankConfirmationAvailable` (`BankConfirmation.tsx:6`) só vale para `null`/`PENDING`, então some.
- **"Pedir de novo"** (`App.tsx:2639-2648`, `:2733-2737`) é o mesmo corpo do `onNewOrder` anterior, extraído para `leaveOrder`, com a trava `submissionLockedRef`. Depois dele vêm só `setCheckoutDraft(intent)` e `reorderPastOrder` (`cart.add`). Nada é enviado.

### 2.5 Pix: inalterado

- `emitirPixSeNecessario`, `reservarPrePagamento`, `create:*`, `store:onlinePayment`, `mercadopago.client.ts`, `sendFrozen`, `recoverOrder` e `submit` estão byte a byte iguais (M1, M2).
- O N1 não tem leitor no trilho Pix (§2.1).
- A recuperação do Pix sem e com recarga passou (`r4-final-menu-payment-recovery`).

---

## 3. (5) Os três repinos, recalculados

| Pino | Comentário diz | Medi |
|---|---|---|
| API `cobrarCartaoSeNecessario`: `fa68b1c3…` → `c51a7101…`, "240 linhas" | "uma linha no corpo do 402 e duas de comentário; nada mais" | `diff` do bloco (`r4pf/block-cobrarCartaoSeNecessario.{head,work}.txt`): a linha 225 de comentário vira 3, e entra `cardRefusalReason: resultado.cardRefusalReason,`. São +3 linhas, 237→240. Os dois hashes batem |
| API manifesto `payments/**`: `fd4c53cf…` → `900ef9cf…`, "47 → 47, DOIS alterados" | `payment-charges.service.ts` (motivo nos três `declined`, sem escrita, condição ou chamada que mexa em estado) e `payment-account-mismatch.ts` (N1) | M2: 47 arquivos, exatamente esses dois. O diff inteiro dos dois é o do §2.1. A única chamada nova é a função pura `cardRefusalReasonOf`. O comentário cita o P6 da revisão anterior ("No Pix o campo… não tem leitor") e está correto |
| Loja `schemas:paymentStatus`: `5f99b6c9…` → `efbbbb4d…` | "uma palavra a mais na lista fechada" | `diff` do bloco: só a linha do `enumValue` ganha `"CARD_REFUSED"`. `api:payment-types` está igual (`96b4699f`), e o `TrackedPaymentStatus` fica fora do bloco (`api.ts:660`) |

Nenhum outro pino de pagamento mudou. A base `fd4c53cf` é o HEAD commitado, então os três repinos são recalculáveis dos dois lados.

---

## 4. (6) A migration do agendamento não toca pedido "para agora"

A migration `20261003120000_loja_r4_agendamento_desligado` faz `ALTER … SET DEFAULT false` e `UPDATE … SET false WHERE = true`. São só dado e padrão, e o `schema.prisma` diz `@default(false)`, sem drift. O contrato das migrations online está verde (M7).

1. **`resolveSchedule` devolve `null` na primeira linha** sem `scheduledFor` (`public-order.service.ts:2986`), antes de ler `schedule.enabled` (`:2991`). A loja sempre manda `scheduledFor: null` desde a R3 (`CheckoutScreen.tsx:1026`), e o JSON canônico o omite (`App.tsx:2129`).
2. **Com `null`, a regra de abertura é a de antes**: `agendadoParaJanelaFutura` fica `false` (`:1059-1063`), e a cerca do commit só olha `agendadoNoCommit !== null` (`:2064-2070`).
3. **Leitores de `publicScheduleEnabled`** (grep fora dos specs):
   - o `select` do envio (`:874`);
   - o cabeçalho (`controller:488`);
   - o painel (`storefront-admin.service.ts:336, 573, 1369`);
   - `publicScheduleOf` (`storefront-vitrine.ts:358`).

   Nenhum caminho de cobrança, conciliação, liberação de agendado ou aceite lê o campo. Na loja, `submittedScheduleProblem` devolve `null` com `scheduledFor === null` (`state/schedule.ts:57`). O schema só valida o booleano.
4. **Os fallbacks `?? true` → `?? false`** ficam no mesmo conjunto de leitores. `VITRINE_OFF.schedule.enabled` é só apresentação.

---

## 5. Notas (nenhuma bloqueia; nenhuma move dinheiro)

### N1 (UX, baixa): "Corrigir dados" e depois voltar sem editar devolve "Pagar com cartão"

- **O que acontece.** `correctCardData` (`CheckoutScreen.tsx:895-900`) apaga a recusa, mas não desfaz o `confirmed` do formulário. Então `cardPrepared` continua `true`. Se a pessoa abre a página, volta pela seta sem mexer em nada e toca "Pagar com cartão", a loja sela um token novo dos mesmos dados. Isso cria pedido novo com chave nova e leva a mesma recusa determinística: um ticket recusado a mais no painel e nada cobrado.
- **Por que não é defeito de dinheiro.** Exige toque explícito em Pagar. Na R3 isso acontecia a **todo** toque no rodapé.
- **Opcional.** Chamar `setCardPrepared(false)` em `correctCardData`, ou desfazer o `confirmed` ao reabrir pela recusa. Assim o rodapé vira "Adicionar cartão" até a pessoa confirmar de novo. É parente da pendência 7 do fixer (cartão salvo).

### N2 (precisão da afirmação 1)

- "Nenhuma mudança em quando a cobrança é marcada" vale para o k1 e o k2. O N1 da R3 **muda** a marcação, mas só para menos FAILED, com prova de subconjunto no §2.1, e o motivo está escrito no pino do manifesto.
- Quem consolidar o relatório deve escrever "o k1 e o k2 só acrescentam; o N1 só pode deixar de marcar FAILED", e não "nada mudou na marcação".

### N3 (ordem de deploy, registro)

- Com a loja nova e a API velha, o k2 diz `EXPIRED` ("o prazo de pagamento terminou") sobre o cartão recusado até a API subir, e o k1 cai no comportamento da R3.
- É seguro e temporário. Para a frase do k2 aparecer, a API precisa subir.

### N4 (fora do escopo de pagamento, conferido porque atinge o formulário do cartão)

- **O que mudou.** O plugin `reactDirectCallsPlugin` (`vite.config.ts`, só no build) troca `react` e `react/jsx-runtime` por pontes ESM (`react-direct.mjs` e `react-jsx-runtime-direct.mjs`, ainda **não rastreadas**: `git add` obrigatório no commit).
- **Por que é seguro.**
  - A ponte reexporta os 19 nomes que os fontes de `src/` importam. Conferi por grep: `Component`, `Fragment`, `StrictMode`, `Suspense`, `createContext`, `createElement`, `forwardRef`, `lazy`, `memo` e os hooks, incluindo `useImperativeHandle` e `useSyncExternalStore`.
  - Nenhum fonte faz `import React` ou `import * as React`.
  - O `dist` final passou nos quatro percursos de cartão e na recuperação.
- **Também não rastreado:** `apps/menu/bundle-budget.mjs`.

### N4b (registro)

- O grupo de pedaços `table-lifecycle` junta `api-order-context` (envio da mesa) e `table-lifecycle`.
- Os dois continuam por `import()`. O `sendFrozen` congelado importa `./api-order-context` como antes (`App.tsx:1699`), e só muda o nome do pedaço físico.

### N5 (dono, herdada da P4)

- O agendamento desliga **no deploy**, para todas as filiais.
- Uma aba antiga que mande `scheduledFor` recebe 400 `PUBLIC_ORDER_SCHEDULE_REFUSED` na fase 1, antes de ticket e de cobrança.

---

## 6. Conclusão para o integrador

Pix e cartão **continuam funcionando**:
- Os 26 blocos congelados restantes e os 45 arquivos de `payments/**` estão byte a byte iguais.
- Os dois blocos e o manifesto repinados mudam exatamente o que os comentários dizem.
- O rodapé novo só tira reenvios. Todo envio continua selando token novo com chave nova, e nenhum caminho reaproveita token.
- O `CardPaymentForm` sem o ramo v4 rende o mesmo HTML para as três montagens vivas.
- As quatro combinações de deploy são seguras.
- A migration não toca pedido para agora.

Testes desta revisão: API 2.324/2.324, loja 28/28 + 125/125, `tsc` 0/0, grafo e migrations 51/51.

**Pode mesclar do ponto de vista de pagamento.** Antes do commit, incluir os arquivos não rastreados:
- da loja: `react-direct.mjs`, `react-jsx-runtime-direct.mjs` e `bundle-budget.mjs`;
- a migration nova;
- do painel: `PhoneLines.tsx`, `phone-lines.ts`, `measure-storefront-phone-lines.mjs` e `storefront-phone-lines.contract.test.mjs`.

Sem eles, o build da Railway quebra ou o agendamento não desliga. A N1 é opcional, para a UX.

Recibos: `scratchpad/r4pf/`, com `freeze-audit.{mjs,txt}`, `block-diff.mjs`, `block-*.{head,work}.txt`, `diff-api-payments.txt`, `diff-checkout-card-now.diff`, `jest-payments-publicstore.txt`, `jest-di-migrations.txt`, `menu-freeze-pub03.txt`, `menu-behavior.txt`, `menu-tsc.txt` e `api-tsc.txt`.
