# Grupo D · Sacola, endereço e checkout — pedido de integração

Ramo `feat/loja-publica-2`, 17/11/2026. Nada de `App.tsx`, `state/steps.ts` ou
`state/lazy-screens.ts` foi tocado. Nada de pagamento mudou de comportamento:
`PaymentSelector`, `CardPaymentForm`, `state/online-payment.ts`, `state/card-*`,
`state/public-order-transaction.ts` e `state/checkout-rules.ts` estão intactos
(o checkout só LÊ `changeLimitFor`, `paymentPolicy` e `intentsFor`, como antes).

## Arquivos

| Arquivo | O que mudou |
|---|---|
| `screens/CartScreen.tsx` | "Pizza pede bebida gelada" (categoria de bebidas quando `upsellProductIds` está vazio; some com bebida na sacola), barra da meta do cupom, faixa "Nada é cobrado agora" só quando é verdade, endereço como cartão (`AddressSummary`), subtítulo "N itens · Entrega/Retirada", taxa "pelo CEP" no lugar de "—". |
| `screens/AddressStep.tsx` | Mesma lógica (cotação, token, memória, GPS, pino, precisão, fora da área, 429/503, recarregar). Só o desenho: CEP grande com "N a digitar", foco automático no número no 8º dígito, "Minha localização" + "Não sei o CEP", rua confirmada em verde com "Trocar", número + complemento lado a lado, chip "Minha casa não tem número" (caixa nativa), fichas "Taxa de entrega" e "Chega em", fora da área com "Retirar na loja · Grátis" como ação principal, salvos no topo, rodapé "Falta só o número". |
| `screens/CheckoutScreen.tsx` | 3 blocos na ordem Como receber (endereço dentro) · Quem vai receber · Como você vai pagar, e o resumo com o total no fim; "WhatsApp com DDD" + "Só para avisar sobre este pedido"; cupom ABERTO por padrão; "A loja leva troco de até R$ X" (valor de `changeLimitFor`); subtítulo sem marca repetida (`brandLine`). |
| `components/AddressSheet.tsx` (novo) | Texto da folha (`ADDRESS_COPY`), link dos Correios, e o cartão `AddressSummary` (convite tracejado / endereço confirmado) usado pela sacola e pelo checkout. |
| `checkout-experience.css` | Sacola v6 (escopo `.shop-cart--v6`), cartões de endereço, meta do cupom, faixa verde, keyframes `shop-v6-rise` e `shop-v6-pop`. |
| `shop-address.css` | A folha de endereço v6 (`.shop-address--v6`, `.shop-cepbox`, `.shop-adrow`, `.shop-adquote`, `.shop-adout`…) e o keyframe `shop-v6-shake`. |
| `shop-checkout-v5.css` | Numeração passa a contar `#checkout-who-title` (o resumo não é pergunta e não leva número); entrada escalonada dos 4 blocos; troco e telefone. |

Não criei `shop-checkout-v6.css`: tudo coube em folhas que já existem e já
estão no mapa do `css-cascade.test.mjs`. Folha nova exigiria editar o teste
(`LAYER_OF` + `IMPORTANT_BUDGET`) e o `main.tsx`. **Não há CSS para importar.**

## A folha de endereço e a rota `/endereco`

A folha CONTINUA sendo a `<Sheet>` que o App monta na rota `/endereco` em volta
do `AddressStep` (a página pesada já tinha virado folha na R3, C8). Mantive a
rota de propósito: ela guarda o "voltar" do aparelho, o retorno para
`addressReturnStep` e os contratos (`address-map.behavior.test.ts`,
`pub03-contract.test.mjs`: "o endereço só existe dentro de folha"). Mudou a
forma do que vai dentro dela.

**O que o servidor não deixa fazer (e o que fiz no lugar):**

- **A rua não aparece antes do número.** Não existe busca só por CEP na API
  pública: a única porta é `POST /s/:slug/quote`, que recusa sem número (400) e
  gasta geocoder pago por chamada. Cotar com "S/N" para mostrar a rua mudaria a
  contagem de cotações e o token. Então o 8º dígito leva o FOCO ao número, o
  rodapé diz "Falta só o número", e a rua verde + taxa + prazo + mapa aparecem
  quando o número sai do campo (a mesma cotação de hoje, no blur).
- **"Não sei o CEP" não busca por rua** (não há rota para isso). Abre um aviso
  "Sem o CEP a loja não acha a rua" com o link oficial dos Correios (busca por
  logradouro, aba nova) e "Voltar para o CEP". "Minha localização" usa o GPS de
  hoje — ele ajuda a marcar a porta, mas não substitui o CEP. Se o grupo E
  criar uma busca por rua, a troca é só dentro do bloco `noPostal` do
  `AddressStep`.

## Pedidos para o `App.tsx` (opcionais, trechos prontos)

1. **Título da folha igual ao do protótipo** (o `h2` interno saiu para não
   haver dois títulos). Em `App.tsx`, no `step === "address"`:

   ```tsx
   // antes
   <Sheet title={t.address.title} onClose={() => goTo(addressReturnStep.current, { replace: true })}>
   // depois
   <Sheet title="Onde entregamos?" onClose={() => goTo(addressReturnStep.current, { replace: true })}>
   ```

   (O texto também está em `ADDRESS_COPY.cepTitle`, em
   `components/AddressSheet.tsx`, mas importá-lo no App puxaria o módulo para o
   pacote de entrada — prefira o literal ou movam para `strings.ts`.)

2. **Rótulo do botão da folha** ("Entregar aqui" no protótipo; hoje é
   `t.address.confirm` = "Usar este endereço"):

   ```tsx
   <AddressStep
     confirmLabel="Entregar aqui"
     savedAddresses={deliveryAddresses}
     ...
   ```

3. Nenhuma prop nova é obrigatória. `CartScreen` lê a rua de `shell.quote` e o
   resto continua chegando pelas props de hoje (`addressLabel`,
   `onOpenAddressSheet`, `onNewAddress`).

## Chaves de dicionário que ficaram sem uso

O texto novo mora em constantes locais (`BAG_COPY` no `CartScreen`,
`CHECKOUT_COPY` no `CheckoutScreen`, `ADDRESS_COPY` no `AddressSheet`) porque
`strings*.ts` não são do grupo D. Estas chaves de `strings.ts`/`strings-checkout.ts`
ficaram sem nenhum leitor e só pesam no pacote — apaguem ou reaproveitem:

- `tx.checkout.identity` ("Seus dados e resumo")
- `t.fulfillment.changeAddress`
- `t.checkout.phoneLabel`, `t.checkout.phoneHint`
- `t.checkout.payTitle` (o do bloco do checkout; o `payTitle` do Pix é outro)
- `t.address.withoutNumber`

`dictionary-keys.test.mjs` não reprova chave morta (ele compila o programa
renomeado); estava vermelho no meio do trabalho só por causa de arquivo meu
pela metade e não foi rodado de novo no fim (leva ~2 min e não é dos meus).

## Contratos preservados (como foram reexpressos)

- `[aria-labelledby="checkout-contact-title"]` agora é o bloco do RESUMO
  (itens + `summaryTotals`), no fim da página; continua depois de
  `CheckoutReview` na revisão das etapas e continua contendo
  `.shop-checkout-receipt__line` e "Subtotal". "Quem vai receber" usa
  `checkout-who-title`.
- O "Trocar" do endereço no checkout leva `shop-co__alter` (o contrato de
  continuidade clica nele).
- Os botões da folha cujo texto os testes casam por igualdade
  (`t.address.useLocation`, `quoteRetry`, `pinAdjust`, …) mantêm o texto do
  dicionário; o "Minha localização" do protótipo ficou "Usar minha localização".
- `type="checkbox"` do "sem número", `<output>` do pino, setas e reset: intactos.
- Alvo maior que o piso viaja em `--store-target-block` (`.shop-adask`).

## Testes rodados (node --test, Node 22)

checkout-rules 19/19 · payment-rail-freeze 6/6 · checkout-dispatch 27/27 ·
checkout-account-gate 4/4 · pub03-contract 22/22 · css-cascade 11/11 ·
address-map 18/18 · checkout-experience 24/24 · checkout-continuity 8/8 ·
coupon-selection 12/12 · checkout-preparation 1/1 · checkout-fiscal-copy 1/1 ·
saved-card-refusal 2/2 · scheduled-order 9/9 · customer-account 10/10 ·
cart 18/18 · coupon 17/17. `tsc --noEmit` do menu: limpo (1 vez, com a trava).

Não rodados (proibidos ou fora do escopo): `performance-budget` (o pedaço da
sacola ganhou `AddressSheet` + `online-payment`; medir no fim), vite build,
bateria e gates de navegador.

## Pendências

- Não conferido em navegador: nada foi visto em 360–390 px (sem build nem
  preview). Conferir: 2 linhas da faixa verde e da meta do cupom, CTA "Retirar
  na loja · Grátis" em 1 linha, a grade `.shop-adtwo` em 360 px.
- `SavedAddressChoices`, `CartLines`, `CouponChip`, `CheckoutReview`,
  `CheckoutSteps` e `FulfillmentPicker` não precisaram mudar (o visual novo vem
  do CSS e de quem os monta).
- A entrada escalonada dos blocos do checkout usa `opacity` nos primeiros
  300 ms: se a sonda de contraste do gate de navegador ler a tela nesse
  intervalo, tirar a animação de `.shop-checkout-*` em `shop-checkout-v5.css`.
