# Onda R3: revisão de pagamento (03/10/2026)

Revisor de pagamento, só leitura. O único arquivo escrito é este. A árvore é `fix/loja-v5-r3` sobre `8a4c7355` (= `origin/main`), com a R3 não commitada (agentes A, B e C, mais o polimento e a integração).

A árvore mudou enquanto eu revisava: às 02:59 o integrador encurtou as frases da recusa e repinou o manifesto. Por isso reli o diff e rodei de novo as provas no estado das **03:08**, e todas as conclusões abaixo valem para esse estado.

Não rodei navegador nem `gate:local`. Não fiz commit, não usei stash e não toquei a Railway. O Node usado foi o portátil 22.23.3.

## Veredito: **APROVADO para pagamento**, com 4 minors (0 blocker, 0 major)

| Afirmação a provar | Resultado |
|---|---|
| O P0 só grava FAILED quando o provedor **prova** que nenhum pagamento nasceu. Timeout, 5xx e corpo ambíguo nunca viram FAILED | **Provado**, com duas folgas menores. A classificação aceita qualquer 4xx não retentável, inclusive 408, 409 e 404 (m2, medido). E as causas de "token já usado" valem como prova numa corrida improvável de envio duplicado (m1) |
| Idempotência, duas fases, conciliação, Pix, cartão salvo e recuperação do pedido incerto ficam como estavam | **Provado.** O diff de `services/api/src/payments` toca um arquivo só e só acrescenta código. O payload, o valor e a `idempotencyKey: charge.id` não mudam. Os blocos congelados da API e da loja têm o mesmo hash |
| A recusa na loja nunca cobra duas vezes e nunca oferece repetir com o mesmo token | **Provado** para os fluxos da loja. Cada toque gera um token novo, e a transação recusada não fica gravada, então a nova tentativa usa chave e cobrança novas. A única via de cobrança dupla é a corrida do m1, que nasce no servidor |
| Corte do `DoneScreen` e blocos do `App.tsx` idênticos byte a byte | **Provado.** `payment-rail-freeze.test.mjs` passou 6/6, com o arquivo de teste intacto (`git diff --quiet`). Não houve extração do `App.tsx`: o A9 opcional não foi feito |
| Os comentários dos repinos dizem a verdade | **Provado.** Recalculei o manifesto da base (`8a4c7355`): 47 arquivos, `95eee35b…`, igual ao pino antigo. Só `payment-charges.service.ts` mudou. O pino atual (`bc11e70f…`) passa no spec, e os dois parágrafos do repino descrevem o diff com exatidão |

Nenhum achado muda o valor cobrado, nem cria cobrança, nem perde cobrança no caminho normal da loja.

---

## 1. O que medi (comando → cauda)

| # | Comando | Cauda |
|---|---|---|
| M1 | `services/api`: `jest --config ./test/jest-unit.json --runInBand src/public-store/payment-rail-freeze.spec.ts src/payments/card-creation-refusal.spec.ts src/public-store/cartao-online-no-link.spec.ts` (03:08, árvore final) | `Test Suites: 3 passed` / `Tests: 80 passed` |
| M2 | `services/api`: `jest … src/payments src/public-store` (as duas pastas inteiras, 02:58) | `Test Suites: 131 passed, 131 total` / `Tests: 2227 passed, 2227 total` / `EXIT 0` |
| M3 | `apps/menu`: `node --test payment-rail-freeze.test.mjs` (03:08) | `# pass 6` / `# fail 0`, com o arquivo de teste sem diff |
| M4 | Manifesto de `payments/` recalculado na base: `scratchpad/manifest-check.mjs 8a4c7355` (mesma regra do spec: `.ts` sem spec e sem `.d.ts`, com LF) | `8a4c7355 47 95eee35b4aca0243…` (= pino antigo). `git diff --stat 8a4c7355 -- services/api/src/payments`: **1 arquivo**, `payment-charges.service.ts`, +302/−0. Fora dele, só o spec novo `card-creation-refusal.spec.ts` sem rastreio (spec fica fora do manifesto) |
| M5 | Do adaptador ao classificador com o cliente **real**, fora do repositório: `scratchpad/adapter-proof/adapter-to-classifier.spec.ts` monta `MercadoPagoCardClient` com transporte dublado e passa o erro lançado por `recusaComprovadaNaCriacao` | Tabela na §2.1. 400 com `4037`/`3003`/`2067` vira recusa; 500/502/429 viram `unknown` (`retryable:true`); 401/403 viram `CARD_ONLINE_PROVIDER_UNAVAILABLE`; 400 com HTML, `2034`, `2131`, `4292`, `2001` e `3005` viram `unknown`. **Mas 408, 409 e 404 com `4037` também viram `CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037`** (m2) |
| M6 | Fim de linha dos arquivos de pagamento tocados (`tr -cd '\r' \| wc -c`) e `git ls-files --eol` | 0 bytes `\r` em `payment-charges.service.ts`, nos 3 specs, em `App.tsx`, `CheckoutScreen.tsx` e `DoneScreen.tsx`; `i/lf w/lf`. `git diff --check` limpo |

Recibos brutos ficam no scratchpad da sessão 3af1ba94: `r3-pay-review-jest.txt`, `manifest-check.mjs` e `adapter-proof/`.

---

## 2. Prova por ponto

### 2.1 A classificação do P0 (`payment-charges.service.ts`)

**Como funciona.** O `catch` de `chargeReservedCard` (`:2931`) chama `recusaComprovadaNaCriacao` só **depois** dos dois caminhos tipados que já existiam (2034 e 2131). A função (`:565-600`) exige quatro coisas:
- `IntegrationAdapterError`, sem ser uma das duas subclasses tipadas;
- `code === 'MERCADOPAGO_CARD_CHARGE_FAILED'`, que só a resposta não-2xx do `POST /v1/payments` lança (`mercadopago-card.client.ts:694`);
- `retryable === false`;
- e que **todas** as causas estejam na tabela fechada (`:472-503`), com `hasOwnProperty`, o que barra `__proto__` e `constructor`.

Com isso, `recordCardCreationRefusal` (`:3451`) ainda pede o **segundo fato**: `findChargeByReference(charge.id)` precisa voltar `null`. Busca que falha ou que acha um pagamento devolve `unknown`. A escrita é CAS sobre `CARD/PENDING/providerChargeId null/paidAt null` (`:3492`). Se outro escritor ganhou, a linha é relida: `PAID`/`SETTLED` viram `paid`, e qualquer outro estado vira `unknown`.

**O que continua `unknown`, medido (M1 e M5):**
- 5xx e 429, porque o adaptador marca `retryable` em `:893`;
- timeout e erro de rede, que têm outro código ou nenhum;
- 401 e 403, que viram `CARD_ONLINE_PROVIDER_UNAVAILABLE`;
- corpo ilegível ou identidade não conferida (código próprio);
- erro sem tipo;
- lista de causas vazia;
- causa fora da tabela (`1`, `2001`, `2004`, `3005`, `4292`);
- causa mista, conhecida com desconhecida.

**A tabela M5** (adaptador real → classificador):

| Resposta do provedor | Desfecho |
|---|---|
| 400 com `4037` (número ou texto) | `CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037` |
| 400 com `3003` / `2067` | `CREATION_CARD_TOKEN` / `CREATION_PAYER_DOCUMENT` |
| 500 com `4037`, 502 com HTML, 429 com `4037` | `unknown` (`retryable:true`) |
| 401 e 403 com `4037` | `unknown` (`CARD_ONLINE_PROVIDER_UNAVAILABLE`) |
| 400 com HTML; `2034` estrito; `2131`; `4292`; `2001`; `3005` | `unknown` |
| **408, 409 e 404 com `4037`** | **`CARD_DECLINED:CREATION_AMOUNT:…`** (m2) |

**O que acontece depois do FAILED:**
- a varredura não reconsulta a linha FAILED (o spec prova: nem `findChargeByReference`, nem `consultCharge`, nem escrita);
- um reenvio converge sem rede: `charge.status === 'FAILED'` devolve `declined` (`:2809`);
- nenhuma cobrança nova é criada, e a chave é a mesma.

### 2.2 O que não mudou

- **Pix:** `mercadopago.client.ts`, `reservarPrePagamento` e `emitirPixSeNecessario` não têm diff, e os hashes congelados batem (M1 e M3).
- **Cartão salvo:** o bloco `savedCard:authorization` está congelado e verde. O desfecho novo vale também para a recusa na criação do cartão salvo, porque passa pelo mesmo `chargeReservedCard`.
- **Duas fases:** a trava `hasAmbientTransaction` continua no topo. A busca nova é chamada de rede **fora** de transação, e o CAS é uma instrução só.
- **Fase 2 da loja:** `cobrarCartaoSeNecessario` é byte a byte igual e trata o `declined` novo pelo caminho do emissor: `recusarPorCartaoNaoAutorizado` e depois 402 `PUBLIC_ORDER_CARD_DECLINED`, provado ponta a ponta em `cartao-online-no-link.spec.ts`.
- **Cupom de 1º pedido:** o reenvio com Pix não perde o cupom. Ticket recusado não conta como pedido que aconteceu (`coupons.service.ts`, `TICKETS_THAT_NEVER_HAPPENED`).
- **Loja (congelado):** `completePlacement`, `sendFrozen`, `recoverOrder`, `submit`, os tipos de pagamento de `api.ts`, `schemas:paymentStatus`, `schemas:acao-exactKeys`, `lazy:card-form` e os 10 `FROZEN_FILES` estão intactos (M3). `api-customer.ts` só perdeu `requestOtp`/`verifyOtp`; o `placeSnapshot` que o `sendFrozen` chama não mudou.
- **Agendamento cortado:** o `submit` congelado ainda chama `submittedScheduleProblem`, `scheduleProblemMessage` e `canScheduleFromClosedStore`, que continuam exportados e com o mesmo comportamento. `scheduleProblem` só trocou o tipo do argumento para `{ atMs }`, e o caminho do `submit` já passava só o instante. O `CheckoutScreen` manda sempre `scheduledFor: null`, e o servidor continua aceitando o campo (comando antigo gravado no aparelho reenvia os mesmos bytes).
- **Rótulos dos schemas (C4):** só o texto do `Error` mudou. Nenhum código lê esses rótulos (`grep` vazio fora do arquivo). O único ajuste de lógica é o "exigir conta" sem a porta do SMS, espelhado no servidor (`store-account-requirement.ts`), e não toca o dinheiro.

### 2.3 Corte do copia-e-cola antigo no `DoneScreen` (A1) e a rota do `App.tsx:2691`

O bloco que desenhava código, botão, QR e relógio dentro de `paymentContent` saiu. A condição de rota passou de `onlineMethod !== "CARD" && (awaiting || PENDING) && (PIX || pixCode)` para `pixCode !== null || (PIX && (awaiting || PENDING))`.

**Os dois desenhos mostram o código nos mesmos estados.**
- `pixCode` só existe quando `charge && paymentNoteFor(...) === null`. Isso exclui cartão, `PAID`, estorno, vencido, relógio a zero e "falhou com PENDING".
- Antes, o mesmo conjunto caía na `TrackingScreen` com o código dentro de `paymentContent`. Agora cai na `PixScreen`, que desenha `view.pixCode`.
- Nenhum estado novo passou a mostrar código pagável. A `challengeContent` do 3DS continua só na `TrackingScreen`, e o cartão nunca tem `pixCode`.

### 2.4 Recusa na loja: sem cobrança dupla e sem repetir o token

- **Token novo a cada toque.** `handleSubmit` chama `cardRef.current.seal()` a cada envio (`CheckoutScreen.tsx:986`), e `seal()` roda `prepareCardPayment` de novo. "Usar outro cartão" (`:852`) ainda remonta o formulário (`cardFormKey`) e limpa o "cartão pronto".
- **Transação recusada não fica gravada.** O 402 do primeiro envio leva a `markRejected`. A transação sem `expiresAt` não é gravada (`writeOrderTransaction`, `active: null`). Assim o próximo `submit` não encontra diário pendente e cria **chave nova**, ticket novo e cobrança nova.
- **A cobrança velha é terminal.** O ticket velho está REJECTED, e a cobrança velha está FAILED **sem** id do provedor, o que já foi provado pelos dois fatos.
- **Reenvio da mesma chave não cobra de novo.** Sem cartão, ele pula a fase 2 (`public-order.service.ts:2611`). Com cartão, a linha FAILED devolve `declined` sem tocar a rede.
- **O gate de navegador cobra o caminho do Pix.** O percurso `card-online-refused` exige 1 criação recusada e 1 tentativa de criação, e depois "Pagar com Pix" chega ao copia-e-cola com `creationAttempts === 1`. O recibo é `r3-polish-browser-online-build3.json`, com status `passed`.

---

## 3. Achados

### m1 (minor, PLAUSIBLE): as causas de "token já usado" valem como prova numa corrida de envio duplicado

- **Onde:** `payment-charges.service.ts:492-497`, as causas `2006`, `2062`, `3003`, `3006` e `3008`. O comentário em `:487-491` diz que "a recusa só pode ser deste envio".
- **Cenário:** chegam duas fases 2 **simultâneas** da mesma cobrança com o **mesmo** token. Isso acontece quando o Chrome reenvia sozinho um POST porque o socket reaproveitado caiu antes de vir o cabeçalho da resposta, ou quando um cliente que não é a loja repete o corpo. O replay idempotente passa a cobrança adiante, e `cobrarCartaoSeNecessario` chama `chargeReservedCard` de novo.
  1. A 1ª chamada está no provedor e vai aprovar.
  2. Se o Mercado Pago não deduplicar a chave **em voo** e responder 400 `3003` à 2ª, porque o token já foi consumido, a busca pela referência quase com certeza volta `null`: o pagamento da 1ª ainda não está indexado.
  3. A 2ª grava FAILED (o CAS vence, porque a 1ª ainda não escreveu), recusa o ticket e devolve 402 "Nada foi cobrado" com "Pagar com Pix".
  4. Em seguida, a 1ª grava PAID com `update` incondicional (`:3137`).
- **Desfecho:** cartão capturado num ticket REJECTED, e o cliente orientado a pagar de novo pelo Pix. O dinheiro aparece na conciliação (`esperandoDecisaoHumana`), mas não volta sozinho.
- **Por que é minor:**
  - a loja não gera essa concorrência, porque `withOrderSubmissionLock` e o `sending` travam o envio;
  - não há prova de que o MP aceite processar a mesma chave em voo;
  - as causas determinísticas (valor, CPF, dados do cartão, parcelas) seriam iguais nas duas chamadas, e por isso não sofrem dessa corrida.
- **Correção concreta:** tirar `2006`, `2062`, `3003`, `3006` e `3008` da tabela fechada. Elas voltam a ser `unknown`, como antes da R3, e o caso real do dono (`4037`) não muda. `4000` fica, porque é campo nulo e determinístico.
  - O custo é pequeno: o token é gerado no mesmo toque, então token vencido de verdade é raro.
  - Repinar o manifesto com o motivo ao lado.
  - Ajustar `card-creation-refusal.spec.ts`, para que `3003` caia em `unknown`.
  - **Alternativa, se quiser manter a família:** gravar FAILED para essas causas só depois de uma segunda busca, ≥ 5 s depois. Ou fazer o `update` de PAID (`:3137`) ver que a linha está FAILED com marcador `CARD_DECLINED:CREATION_` e acender `avisarDinheiroPreso`.
- **Recomendo corrigir antes do merge:** são cinco linhas no mesmo arquivo que já foi repinado.

### m2 (minor, CONFIRMED por M5): a "prova" aceita qualquer 4xx não retentável, não só o 400 de validação

- **Onde:** `payment-charges.service.ts:575` (`retryable !== false`) e `mercadopago-card.client.ts:893`. O adaptador marca `retryable = status >= 500 || 429`, então 404, 408 e 409 chegam como não retentáveis.
- **Medido:** 408, 409 e 404 com `cause: [{ code: 4037 }]` viram `CARD_DECLINED:CREATION_AMOUNT:mp_cause_4037`.
  - O 408 é, por definição, *timeout*, e o P0 manda nunca gravar FAILED em timeout.
  - O 409 é o código típico de conflito de idempotência.
  - O caminho do 2034 já seguia a doutrina estrita: `isMercadoPagoAccountMismatch` exige `status === 400`, `error: 'bad_request'` e envelope exato.
- **Risco prático:** baixo. Um 408 ou 409 com causa da tabela não é resposta documentada do MP, e a busca pela referência ainda protege o caso sequencial. Mesmo assim, é uma folga desnecessária na única regra que transforma "não sei" em terminal.
- **Correção concreta:**
  1. Em `recusa()` (`mercadopago-card.client.ts`), anexar o status (`erro.httpStatus = response.status`, campo opcional novo em `IntegrationAdapterError`, ao lado de `providerCauses`).
  2. Em `recusaComprovadaNaCriacao`, exigir `httpStatus === 400`.
  3. Repinar com o motivo, porque passam a ser 2 arquivos.
  4. O dublê do gate (`check-menu-browser-quality.mjs:6643`, `providerStatus >= 400 && < 500 && !== 429`) passa a espelhar `=== 400`.
  5. Pôr 408, 409 e 404 na lista de regressão do spec.

### m3 (minor, CONFIRMED): falta teste do adaptador ao classificador, e a frase do dublê não está presa à do servidor

- **Primeira lacuna.** `card-creation-refusal.spec.ts` e `cartao-online-no-link.spec.ts` montam o `IntegrationAdapterError` **à mão**, com `retryable` e `providerCauses` escolhidos pelo teste.
  - A ligação que sustenta a regra (status HTTP → `retryable` no adaptador, `:893`) não tem prova no repositório.
  - Se um dia o adaptador marcar 5xx como não retentável, ou 400 como retentável, a classificação vira sem nenhum teste vermelho.
- **Segunda lacuna.** A frase do percurso `card-online-refused` está **copiada** em `check-menu-browser-quality.mjs:666`.
  - Hoje ela é igual a `AMOUNT` do servidor, mas nada amarra as duas.
  - O comentário de `:6635` afirma que ela é "copiada da tabela do servidor": é verdade hoje, mas ninguém confere.
- **Correção concreta:**
  1. Trazer para `services/api/src/payments/` o spec de M5 (`scratchpad/adapter-proof/adapter-to-classifier.spec.ts`), trocando o `console.log` por `expect` sobre a tabela da §2.1. Ele usa o `MercadoPagoCardClient` real com `{ request: jest.fn() }`, sem rede.
  2. Num contrato `node --test` da loja, ler `payment-charges.service.ts`, extrair `AMOUNT: '…'` e afirmar igualdade com `CARD_CREATION_REFUSAL_4037.messageByCause[4037]`.

### m4 (minor, CONFIRMED): o caminho da recusa "achada pela recuperação" não existe, e a recuperação mostra texto falso

- **Onde:**
  - `App.tsx:3038` (`rejectedTransaction=…`), com o comentário logo acima;
  - `CheckoutScreen.tsx:859-872` e o comentário do tipo da prop;
  - o teste `checkout-experience.behavior.test.ts:505-520`.
- **O que dizem:** que "Verificar meu pedido" encontra a recusa (402) e a tela a explica.
- **O que o código congelado faz:**
  - no `sendFrozen`, com `hadPreviousAttempt`, **toda** falha vira `markUnknown`, nunca `rejected` (`App.tsx:1733`);
  - o replay sem cartão nem chega ao 402. `replayPublicReceipt` passa a cobrança adiante, e `cobrarCartaoSeNecessario` sem `dto.card` só chama `assertTicketPaymentNotRefused`, que não reconhece o marcador novo, e devolve o recibo (`public-order.service.ts:2611`).
- **Na prática:**
  - `rejectedTransaction` com `PUBLIC_ORDER_CARD_DECLINED` só aparece no envio **direto**, onde o `catch` de `handleSubmit` (`:1041`) já falou;
  - o teste de comportamento prova uma transição (`recovering` → `idle` com `rejected`) que o App não consegue produzir.
- **O que a recuperação mostra hoje.** O cliente cuja resposta 402 se perdeu (timeout do lado dele) cai no acompanhamento de um pedido REJECTED. Ali:
  - `publicPaymentStatus` leva FAILED para `'EXPIRED'`, e a tela diz "O prazo de pagamento terminou…";
  - o motivo da recusa diz "Pagamento com cartao nao autorizado pelo emissor", que é falso para valor, CPF ou e-mail recusados na criação.
- **Dinheiro:** nenhum risco. Nada foi cobrado, e "comprar de novo" abre pedido novo. O mesmo texto já valia para a recusa do emissor.
- **Correção concreta:**
  1. **Agora:** corrigir os comentários de `App.tsx`/`CheckoutScreen.tsx` e o nome do teste para "a recusa do envio direto é explicada uma vez". Melhor ainda: apagar a prop e o efeito, que são redundantes com o `catch` (menos bytes na entrada).
  2. **Depois (R4, fora do congelado):**
     - em `public-order-tracking.ts`, mapear FAILED com `settleError` começando por `CARD_DECLINED:` para uma frase "não foi possível pagar com cartão · nada foi cobrado";
     - em `public-order-inbox.service.ts`, dar a `recusarPorCartaoNaoAutorizado` um motivo neutro ("Pagamento com cartão recusado"), que não nomeie o emissor.

Nota menor, sem número: a frase `CARD_TOKEN` ("digite o cartão de novo") aparece também no cartão salvo, cuja tela só pede o CVV. É aceitável, e some com a correção do m1.

---

## 4. O que fica com o integrador

- **m1 e m2:** se forem corrigidos, é o mesmo arquivo já repinado, mais o adaptador no m2.
  - Repinar o manifesto com o motivo ao lado.
  - Depois, rodar `jest src/payments src/public-store`, `payment-rail-freeze.spec.ts` e o percurso `card-online-refused`, com o dublê espelhando `=== 400`.
- **Provas de navegador:** não rodei nenhuma. O `check-menu-payment-recovery.mjs` (Pix sem e com reload, cartão com reload: 1 pedido, 1 cobrança, mesma chave) e as jornadas de cartão continuam sendo prova do integrador no SHA final. O recibo do polimento diz PASS, mas ele foi feito antes do encurtamento das frases das 02:59.
