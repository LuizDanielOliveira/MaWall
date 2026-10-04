# R5 — revisão de pagamento (03/10/2026)

**Veredito: APPROVE-WITH-NOTES.** 0 bloqueador e 0 maior. A R5 não muda em nada o que cobra o cliente:

- nenhum bloco ou arquivo congelado mudou;
- selo, tokenização, SDK, envio, journal e idempotência estão iguais;
- nada mudou no servidor.

A correção do cartão salvo é só o rótulo do botão da linha. O teste novo prova o caminho inteiro. Ele reprova se o `reopen` voltar a não destravar, se o rótulo voltar a "Trocar", se o token passar a ser reaproveitado ou se a linha passar a enviar o pedido. A mudança de CSS do A2 não alcança a ação de pagar. As 3 notas abaixo são menores, e duas delas vêm de antes da R5.

Revisor de pagamento, só leitura. O único arquivo que escrevi foi este. Ramo `fix/loja-v5-r5-fechamento`, HEAD `c5dbbc63` mais a árvore suja da R5 (fontes da loja com a última mudança às 21:12 -0300). Revisão das 21:55 às 22:08 -0300. Não usei navegador nem Docker, não fiz `pnpm install` nem operação de git que escreve, e não toquei a produção. Node `v22.23.3` do toolchain.

## 1. O que a R5 muda que encosta em pagamento

Conferi com `git diff --quiet HEAD`: estes arquivos estão **iguais** ao HEAD.

- `App.tsx`, `api.ts`, `api-wallet.ts`, `public-response-schemas.ts`, `vite.config.ts`, `serve.mjs`;
- `public/3ds.js`, `public/3ds.html` e a pasta `src/state/` inteira (`card-tokenization`, `card-form`, `online-payment`, `public-order-transaction`, `checkout-failure`, `checkout-rules`, `serial-poll`, `lazy-screens`);
- `CheckoutScreen.tsx`, `DoneScreen.tsx`, `CardPaymentForm.tsx`, `AccountCardPaymentForm.tsx`, `Card3D.tsx`;
- `services/` inteiro;
- os dois testes de congelamento: `apps/menu/payment-rail-freeze.test.mjs` e `services/api/src/public-store/payment-rail-freeze.spec.ts`. **Nenhum pino foi regravado.**

| Arquivo | Muda | Leitura de pagamento |
|---|---|---|
| `components/SavedCardPaymentForm.tsx` | só o texto do botão da linha: `Trocar` vira `{confirmed ? 'Trocar' : 'Confirmar'}` | Apresentação. Mesmo `type="button"`, mesmo `disabled={locked}`, mesmo `onClick` (abre a página do CVV). `seal()`, `validateHolder()`, `reopen()`, os efeitos do SDK e o "Confirmar cartão" estão byte a byte iguais: o hunk do diff só toca as linhas 58 a 64 |
| `src/saved-card-refusal.behavior.test.ts` (novo) | prova do caminho inteiro | `CheckoutScreen`, `AccountCardPaymentForm` e `SavedCardPaymentForm` reais; só o SDK e a API são dublês |
| `shop-checkout-v5.css` (A2) | `.shop-checkout-receipt__line`: `flex-wrap`, o botão do item com `flex: 1 1 6rem` e `overflow-wrap`, e o preço com `margin-left: auto` | Ver §3. Não alcança a ação de pagar |
| `screens/TrackingScreen.tsx` | nos desfechos ruins, o aviso do topo diz "Veja abaixo o que fazer."; sai o ramo `!step` | Melhora: o aviso deixa de repetir uma afirmação sobre dinheiro, e a frase inteira continua no cartão do desfecho. O ramo `!step` era inalcançável: `DoneScreen.tsx:658` volta antes de chamar `renderView` quando `step === null`. `paymentContent` e `challengeContent` (QR do Pix, desafio do banco) continuam fora do ternário, em todos os estados |
| `shop-order.css` | selo "Pagamento aprovado" sem `flex-wrap`; o cabeçalho quebra até 25rem | Só a pele do selo, depois de pago. `paid-seal.behavior` passa |
| `strings.ts` e `strings-order.ts` | corpos curtos do aviso; `expiredTitle` vira "Sem resposta da loja"; sai `to.common.loading` | Não mexe em frase de cobrança, estorno ou Pix (`pay*`, `refused*`, `rejectedBody`, `expiredBody` e `cancelledBody` estão iguais). Sobre o título do expirado, ver a nota N1 |
| `AccountLoyalty.tsx`, `shop-loyalty-account.css`, `shop-coupons.css`, `shop-paridade.css` | classe `shop-club__retry`, folga do código do cupom, `.shop-co__stepnum` em linha | Fora de pagamento. A trava `shell.paymentOpen` do Clube está igual |
| `scripts/check-menu-browser-quality.mjs` e a baseline | estados novos e dublê do mapa estático do Mapbox | Os dublês do Mercado Pago (`PROVIDER_FETCH_PATTERNS` e `providerReplyFor`) estão iguais. Só entra o padrão `api.mapbox.com/styles/*`. A baseline só mexe nas 2 entradas de `delivery-pin-adjust` (dinheiro na entrega), e só para melhor. O dublê do acompanhamento sem `sequence` responde o mesmo de antes (`cardRefused = refusedAlways`) |

## 2. As quatro garantias, uma por uma

### 2.1 Nunca reenvia um token selado

- `SavedCardPaymentForm.seal()` chama `instance.fields.createCardToken({ cardId })` a cada envio, sem guardar nada. Esse trecho não mudou.
- `CheckoutScreen` sela uma vez por toque em "Pagar" (`cardRef.current.seal()` dentro do `handleSubmit`), e o arquivo não mudou.
- O teste novo exige `tokens.length === 2` depois de dois toques em Pagar e `sent[1].payment.card.token !== sent[0]…token`, com o mesmo `cardId` nas duas vezes.
- **Mutação minha** (`token-cached`, que guarda o primeiro token e devolve sempre ele): o teste novo reprova 2/2 e o `wallet.behavior` reprova 2.
- Na recuperação após timeout, o comando congelado não leva o token de uso único. O recibo `r5-loja-menu-payment-recovery.json` mostra, nos 4 casos (Pix sem F5, Pix com F5, cartão, cartão recusado): `sameSnapshotWithoutOneUseCardToken: true`, `retryWithoutCardToken: true`, `sameKey: true` e `realProviderWrites: 0`.

### 2.2 Nunca cria cobrança duplicada

- **"Corrigir dados", voltar e abrir de novo não enviam nada.** O teste fixa `sent.length === 1` e `tokens.length === 1` depois de reabrir e de voltar sem conferir. Também exige que não haja nenhum `button[type="submit"]` na tela nesse estado.
  - Mutação `row-submits` (o botão da linha vira `type="submit"`): reprova 2/2.
- **O rodapé nunca oferece "Pagar com cartão" com a recusa por dado aberta.** Ele mostra o botão `type="button"` da correção (`CheckoutScreen.tsx:1320-1328`, sem mudança). Depois de voltar sem conferir, mostra "Adicionar cartão", que só abre a página.
- **A recusa (402, `PUBLIC_ORDER_CARD_DECLINED`) vem com veredito do servidor.**
  - Nesse caso o `submit` congelado faz `markRejected` (`App.tsx:1758-1768`, hash igual), e a próxima tentativa nasce com outro `newClientRequestId()`.
  - A primeira tentativa foi recusada e não cobrou nada. A segunda é um pedido novo, feito por um toque explícito.
  - Na falha sem veredito (timeout ou 5xx), a mesma chave é reenviada: `ordersCreated: 1` e `chargesCreated: 1` nos 4 casos do recibo de recuperação.

### 2.3 Selo, tokenização e blocos congelados intactos

| Prova (rodada por mim) | Resultado |
|---|---|
| `node --test apps/menu/payment-rail-freeze.test.mjs` | **6/6** (blocos de App, api, schemas, vite e lazy; 10 arquivos inteiros; origens dos imports; marcadores; `\r` solto; extração) |
| `jest --config ./test/jest-unit.json src/public-store/payment-rail-freeze.spec.ts` (API) | **27/27** |
| `tsc --noEmit -p apps/menu` | exit 0 (a remoção de `to.common.loading` não deixou ninguém órfão) |

### 2.4 O CSS do A2 não esconde nem desabilita a ação de pagar

- **Alcance do seletor.** As regras novas valem só para `.shop-checkout-receipt__line` e os filhos dela (`button`, `strong`). A marcação (`CheckoutScreen.tsx:2102-2104`, sem mudança) tem nessa linha só `<span>` (quantidade), `<button type="button">` (editar o item, `onEditLine`) e `<strong>` (preço da linha).
- **Onde mora a ação de pagar.** Fica em `submitBar`, `.shop-bar` e `button[type="submit"]` (`CheckoutScreen.tsx:1252-1430`). É outra subárvore. No celular é a barra fixa do rodapé (`:2319`); no desktop fica no painel lateral (`:2314`). O resumo fica no bloco da coluna principal, então ficar mais alto não empurra o painel.
- **Propriedades.** O diff de CSS não tem `display: none`, `visibility`, `pointer-events`, `opacity`, `z-index` nem `position` em nada de pagamento. Busquei `shop-bar`, `cardpay`, `shop-pay`, `pix`, `payment`, `3ds` e `submit`: 0 ocorrência. `disabled` é atributo do JSX, não CSS, e o JSX não mudou.
- **Quebra a 100%.** A soma das bases (quantidade de ~22 px, 6rem do nome, o preço e 2 vãos) dá ~220 px. Está abaixo da coluna a 360 px (~296 px). A quebra só acontece com o texto ampliado, e o nome longo não força a quebra, porque a base é fixa.
- **Medida do gate.** No recibo `r5-loja-menu-browser-online.json` (artefato fresco, construído depois da última mudança de fonte), os percursos `card-online`, `card-online-refused`, `card-online-declined`, `card-online-refused-data` e `pix-online`, no celular e no desktop, têm `coveredControls` 0, `ctaBelowFold` 0 e `deadControls` 0.
  - O único `ctaBelowFold` do perfil é o CTA da **sacola** em `cart-eight-items` no desktop (1135 px numa janela de 800). É idêntico no `r4-n1` e já existia antes da R5.
  - O estado `checkout-200-cartao` dá `scrollWidth` igual a `clientWidth` (345 e 375) com o cartão preenchido e confirmado.

## 3. Testes rodados por mim (Node 22.23.3)

| Conjunto | Resultado |
|---|---|
| Foco em pagamento: `saved-card-refusal`, `wallet`, `card-payment-form`, `bank-confirmation`, `checkout-continuity`, `checkout-experience`, `checkout-preparation`, `payment-selector`, `paid-seal`, `refund-pending`, `table-checkout`, `order-experience`, `tracking-table`, `loyalty-account`, `payment-status-contract`, `card-preview-focus`, `cash-change`, `coupon-selection`, `customer-account`, `receipt-progress`, `order-panel`, `customer-orders`, `checkout-dispatch`, `order-transaction-contract`, `pix-resume-contract`, `checkout-account-gate.adversarial`, `3ds-challenge-origin`, `http-contract` | **206/206** |
| `src/*.test.ts` + `src/state/*.test.ts` + congelamento + `pub03-contract` + contratos de pedido/Pix/3DS/HTTP + `css-cascade` + `dictionary-keys` | **971/971** |
| Recibo do autor: `check-frontend-contracts --app=menu` | 1.478/1.478, JS total 246.203 B, dentro do teto de 246.246 (não reconstruí) |

### Mutações em memória

O fonte é trocado na leitura por um `--import` que embrulha `fs.readFileSync` e chama `syncBuiltinESMExports()`. Nenhum arquivo do repositório é tocado.

| Mutação | `saved-card-refusal` | `wallet.behavior` |
|---|---|---|
| `reopen() {}` (sem `setConfirmed(false)`) | **reprova** 2/2 (linha "Trocar" em vez de "Confirmar") | **reprova** 1 |
| rótulo fixo "Trocar" | **reprova** 2/2 | passa (não olha a linha) |
| token guardado e reaproveitado | **reprova** 2/2 (`tokens` 1 em vez de 2) | **reprova** 2 |
| botão da linha vira `type="submit"` | **reprova** 2/2 (botão de envio presente) | — |
| "Confirmar cartão" sem exigir CVV válido | passa (o CVV fica válido o tempo todo no percurso) | **reprova** 1 |
| `correctCardData` sem `setCardPrepared(false)` | passa | — (também passa em `checkout-experience`) |

A última mutação é **equivalente**. O `reopen()` põe `confirmed` em falso, e o efeito `onPreparedChange(confirmed)` dos dois formulários zera o `cardPrepared` do mesmo jeito. A linha é uma defesa em dobro da R4, e nenhum teste fixa essa linha sozinha. Sem ação.

## 4. Notas (nenhuma bloqueia)

**N1. O título do expirado culpa a loja num caso que não é dela.** A R5 só trocou o título; o problema de fundo vem de antes.

- Um ticket com Pix **não pago** fica em `PENDING_REVIEW` até o prazo de 6 h (`TICKET_TTL_HOURS`). A varredura (`public-order-expiry.service.ts:300-320`) o passa para `EXPIRED`, e a tela diz `EXPIRADO`. Nenhum caminho de recusa por pagamento trata o Pix vencido. A loja nunca recebeu esse pedido, porque esperava o pagamento, e o novo título "Sem resposta da loja" põe o silêncio na conta dela. O título antigo ("O pedido expirou sem resposta") era ambíguo do mesmo jeito, só que menos direto.
- Em outro caso, já de antes da R5: o ticket **pago** que ninguém revisou em 6 h vira `EXPIRED` e ganha a devolução (`refunds.createForPublicOrderWithin`). O `expiredBody`, "Nada foi cobrado.", fica falso, e o bloco de pagamento logo abaixo fala em devolução.
- A R5 melhorou o aviso do topo, que não afirma mais nada sobre dinheiro.
- **Sugestão para o dono, numa próxima onda:** título neutro ("O pedido expirou") e um corpo que não afirme cobrança (por exemplo, deixar o bloco de pagamento falar). Não mexi; é texto de cliente e passa pela decisão dele.

**N2. A prova do cartão salvo é em jsdom, com o SDK dublado.** Nenhum percurso do gate de navegador usa cartão salvo; os de cartão usam cartão novo. O SDK real e a carteira no Mercado Pago só se provam com o teste de cartão real do dono (X5, WITH-OWNER).

**N3. A linha diz "Confirmar" desde a escolha do cartão salvo até o primeiro "Confirmar cartão", e não só depois de "Corrigir dados".** Fica coerente com o rodapé ("Adicionar cartão") e é mais honesto que o "Trocar" de antes.

- O botão da linha e o "Confirmar cartão" nunca aparecem visíveis juntos: a linha só existe com a página fechada, e o editor fica `hidden`. Não há ambiguidade de clique.
- O nome acessível da linha é só "Confirmar", com a bandeira e o final do cartão ao lado no texto. Seria opcional um `aria-label` com o cartão, mas custaria bytes com o teto em 246.203/246.246. Não é necessário.

## 5. Para o orquestrador

- Pode mesclar do ponto de vista de pagamento. A rotina continua a de sempre: o `gate:local --required` passa na árvore final, e os gates de navegador de pagamento (online e recuperação) já têm recibo da R5 com artefato fresco.
- A N1 vai para a lista do dono: texto do expirado e "nada foi cobrado" no ticket pago que expirou.
- As saídas brutas desta revisão ficaram no scratchpad da sessão (`r5-pay-focused.txt`, `r5-pay-src-suite.txt`, `r5-mut-*.txt`, `r5-pay-tsc.txt`). Os números estão acima.
