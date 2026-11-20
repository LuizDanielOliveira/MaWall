# Grupo C · Combos e produto — pedido de integração

## O que o Grupo C entregou

| Arquivo (apps/menu/src) | O quê |
|---|---|
| `state/product-steps.ts` (novo) | Lógica pura: classificar grupos (`groupKind`), montar etapas (`buildSteps`), etapa inicial, próxima incompleta, avançar sozinho, CTA, limpar nomes (grupo, opção, produto, descrição), preço de antes (`priceOffer`), total, grade harmônica (`harmonySpans`). Textos em `ps`. |
| `state/product-steps.test.ts` (novo) | 14 testes com o cardápio real da Dom Vitório (`dados-dom-vitorio.json`), inclusive "o item da sacola é o MESMO da tela antiga". |
| `components/ProductConfigurator.tsx` | Virou o configurador por etapas (`StepRail`, `StepBody`, cartões e etiquetas). O componente antigo `ProductConfigurator` era código morto (só o tipo `ConfiguratorDraft` era importado) e saiu; o tipo continua exportado do mesmo lugar. |
| `screens/ProductScreen.tsx` | Cabeçalho novo (selo %, nome sem "por R$…", descrição sem "De R$… por R$…", preço + riscado + "Economize"), trilho, etapa da vez, CTA "Próximo: X" / "Adicionar à sacola". `ProductModifierGroups` (usado pelo `BuilderScreen` do B) ficou **intacto**. |
| `shop-product-v6.css` (novo) | Folha da tela, `@layer screens`, zero `!important`. **Importada pela própria tela** (`import '../shop-product-v6.css';` no topo de `ProductScreen.tsx`), como `CheckoutScreen`/`AddressStep`: a tela é sob demanda, a folha não pesa na entrada. |
| `components/ProductMedia.tsx` | Sem mudança. |

Nenhuma prop nova no `App.tsx`: `ProductScreen` mantém a assinatura (`itemId`, `initial`, `editingIndex`, `onClose`) e o item vai à sacola pela mesma chamada de sempre
(`shell.addConfigured(item, { quantity, note: note.trim(), modifiers: toChoices(selection) }, editingIndex)`).

## O que quem integra precisa fazer

### 1. `apps/menu/css-cascade.test.mjs` — registrar a folha nova (3 mapas)

Sem isto o teste reprova com "shop-product-v6.css nao esta em LAYER_OF". Medido numa cópia do teste com as três linhas abaixo: tudo passa, exceto a falha de `.shop-card__save` (não é do C — ver "Fora do C").

```js
// LAYER_OF, antes de "shop-accessibility.css": "a11y",
  // Loja pública 2.0 (Grupo C): a tela de produto por etapas.
  "shop-product-v6.css": "screens",
```

```js
// IMPORTANT_BUDGET, junto das folhas v5
  "shop-product-v6.css": 0,
```

```js
// no teste "main.tsx importa shop-tokens.css...", o mapa lazyOwner ganha a tela:
const lazyOwner = { "shop-address.css": "AddressStep", "shop-checkout-v5.css": "CheckoutScreen", "shop-coupons.css": "CouponsScreen", "shop-orders.css": "OrdersScreen", "shop-table.css": "TableCheckoutScreen", "shop-product-v6.css": "ProductScreen" }[sheet];
```

O `lazyOwner` exige `import "../shop-product-v6.css";` na tela (já está, com aspas simples, e a regex aceita as duas) e `export const ProductScreen = recoverableLazy(... import("../screens/ProductScreen") ...)` em `state/lazy-screens.ts` (já existe, linha 80). **Não** importe a folha em `main.tsx`.

Se preferir a folha na entrada (main.tsx) em vez da tela: tire o import do topo de `ProductScreen.tsx`, ponha `import "./shop-product-v6.css";` em `main.tsx` depois de `shop-catalog.css` e não mexa no `lazyOwner`.

### 2. Bytes (`performance-budget.test.mjs`)

O JS novo mora no pedaço sob demanda de `ProductScreen` (e do `BuilderScreen`, que importa a tela); a entrada não muda, a não ser pelo `PizzaStage` do B, que a tela importa. Medir no fim, com a bateria.

### 3. `PizzaStage`

A tela importa `PizzaStage` e `crustOf` de `components/PizzaStage.tsx` (Grupo B) pela assinatura do contrato. A folha do disco é do B (`shop-pizza-v6.css`); se ela for importada só pelo montador, a tela de produto precisa dela também — garanta que o import do B cubra `ProductScreen` (ex.: o próprio `PizzaStage.tsx` importa a folha, ou ela vai em `main.tsx`).

## Comportamento (para conferir na tela)

- Etapas: grupo com "metade" e máx ≥ 2 → "1ª pizza"/"2ª pizza" (só uma → "Pizza grande"), com o disco; grupo de borda vai junto da pizza anterior; refri/bebida/coca/turbinar → cartões com foto; sabor com foto (broto doce) → disco de 1 sabor + cartões; resto → etiquetas.
- Começa na primeira etapa que não está pronta; ao encher a etapa (escolha única feita, as duas metades, o teto da múltipla) avança sozinho em 650 ms (0 com movimento reduzido) para a próxima incompleta, dando a volta. Uma metade só deixa a etapa pronta (inteira), mas não avança.
- "Sem borda"/"Sem bebida" (R$ 0 com "sem") vem primeiro; em grupo **obrigatório** já vem marcada. Em grupo opcional não se marca nada (vazio já é "sem"; o item fica igual ao da tela antiga).
- Metades: com duas escolhidas, a terceira substitui a 2ª. Tocar numa metade do disco tira aquele sabor.
- CTA numa linha: "Próximo: <etapa>" quando a etapa atual está pronta e falta outra; "Adicionar à sacola"/"Atualizar" quando tudo está pronto; desabilitado com "Escolha 1 ou 2 sabores"/"Escolha a bebida"/"Escolha uma opção" enquanto a etapa atual falta.
- Preço de antes: `compareAtCents` (opcional, grupo E); sem ele, o "De R$ X" da descrição, só se X > preço.

## Fora do C (achado durante a verificação)

- `css-cascade.test.mjs` › "cursor de acao so em elemento que o TSX renderiza como controle" reprova com `shop-experience.css:204 .shop-card__save — o TSX aplica .shop-card__save em <span>`. Vem do `ProductCard.tsx` em edição pelo Grupo A, não do C.
