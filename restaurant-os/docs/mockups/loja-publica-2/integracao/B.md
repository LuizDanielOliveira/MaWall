# Grupo B (Pizza) — pedido de integração

Arquivos do grupo B (todos em `apps/menu/src`):

| Arquivo | O que é |
|---|---|
| `state/pizza-builder.ts` (novo) + `state/pizza-builder.test.ts` | regra pura: formato da pizza, broto irmã, rascunho de metades, preços pelo espelho do servidor, faixas, busca, frase de ingredientes, nota da cozinha, `spans()`, endereço `produto~sabor` |
| `components/PizzaStage.tsx` (novo) | o disco — assinatura do contrato; importa `../shop-pizza-v6.css` |
| `components/IngredientSentence.tsx` (novo) | a frase que risca — assinatura do contrato |
| `screens/BuilderScreen.tsx` | pergunta inicial + montador com palco fixo, abas Sabores/Borda, ficha por cima |
| `screens/FlavorScreen.tsx` (novo) | a ficha do sabor (tela da pizza de 1 sabor) |
| `components/BuilderHalves.tsx` | `OptionArt` igual (o C usa); `BuilderHalves` agora desenha com o `PizzaStage` |
| `strings-pizza.ts` (novo) | frases `tz` (não existia arquivo de texto do grupo B na divisão) |
| `shop-pizza-v6.css` (novo) | `@layer screens`, só tokens de fonte e de movimento, `:hover` só em `(hover: hover) and (pointer: fine)` |

`GroupSteps.tsx` e `state/modifiers.ts` **não mudaram** (nada precisou ser acrescentado).

## 1. Folha de estilo (obrigatório: sem isto `css-cascade.test.mjs` reprova)

A folha viaja com o componente que desenha o disco (`PizzaStage`), como
`shop-stories.css` viaja com o `StoryViewer`. Assim ela chega ao montador, à ficha
e ao configurador de combos do grupo C, e **não** entra no pacote de entrada.
**Não** importar em `main.tsx`.

Em `apps/menu/css-cascade.test.mjs`:

```js
// LAYER_OF
  "shop-pizza-v6.css": "screens",
// IMPORTANT_BUDGET
  "shop-pizza-v6.css": 0,
// no mapa componentOwner do teste "main.tsx importa shop-tokens.css antes..."
"shop-pizza-v6.css": "PizzaStage",
```

Conferido numa cópia do teste com essas três entradas (fora do repositório): a folha
passa em camadas, escala de fonte, `!important`, cursor só em controle e piso de alvo.
O que ainda reprova lá é de outros grupos (`shop-home-v6.css` sem registro;
`checkout-experience.css:290 .shop-adask` pedindo 3.75rem com min-height).

## 2. Rota da ficha do sabor

A ficha recebe `produto~sabor` (o mesmo formato do "Dividir com outro sabor"):
`flavorParam(itemId, optionId)` / `parsePizzaParam(param)` em `state/pizza-builder.ts`.
`~` não é escapado por `encodeURIComponent` e passa no filtro de `routeFromPath`.

### `state/steps.ts`

```ts
export type Step = 'menu' | 'checkout' | 'address' | 'done' | 'product' | 'builder' | 'flavor' | 'cart' | 'card' | 'orders' | 'coupons' | 'account' | 'login';

const SEGMENT: Record<Exclude<Step, 'menu'>, string> = {
  // ...
  builder: 'montar',
  flavor: 'sabor',
  // ...
};

// routeFromPath
  const parameterized = /^\/(produto|montar|sabor)\/([^/]+)$/.exec(rest);
  // ...
        return { step: parameterized[1] === 'produto' ? 'product' : parameterized[1] === 'sabor' ? 'flavor' : 'builder', param };
  // ...
  for (const [step, segment] of Object.entries(SEGMENT)) {
    if (step === 'product' || step === 'builder' || step === 'flavor') continue;

// pathFor
  if (route.step === 'product' || route.step === 'builder' || route.step === 'flavor')
```

(+ um caso em `steps.test.ts`: `/pedir/x/sabor/abc~def` ↔ `{ step: 'flavor', param: 'abc~def' }`.)

### `state/lazy-screens.ts` e `state/lazy-recovery.ts`

```ts
export const FlavorScreen = recoverableLazy(() => import("../screens/FlavorScreen"), (module) => module.FlavorScreen, "FlavorScreen");
```

e `"FlavorScreen"` na união de nomes de `lazy-recovery.ts` (linha 10). Em
`performance-budget.test.mjs`, `"FlavorScreen"` na lista de pedaços próprios
(junto de `"BuilderScreen"`).

### `App.tsx`

Importar `FlavorScreen` junto de `BuilderScreen` (linha ~98). Tratar `flavor` como
`product`/`builder` nos quatro pontos:

```tsx
// ~1033
if (step !== "product" && step !== "builder" && step !== "flavor") productOpenerRef.current = null;
// ~2411
if (step === "product" || step === "builder" || step === "flavor") { setModalQueue(...); setInfoOpen(false); return; }
// ~2953
) : step === "product" || step === "builder" || step === "flavor" ? null : step === "orders" && store ? (
// ~3132 (no onClose do bloco de produto)
goTo(productReturnRef.current === "product" || productReturnRef.current === "builder" || productReturnRef.current === "flavor" ? "menu" : productReturnRef.current, { replace: true });
```

e o bloco de render, ao lado do de produto/montador:

```tsx
{step === "flavor" && store ? (
  <LazyScreenBoundary surface="public-product" resetKey={routeParam ?? "flavor"} contactPhone={store.contactPhone}>
    <FlavorScreen key={routeParam} onClose={() => goTo(productReturnRef.current === "product" || productReturnRef.current === "builder" || productReturnRef.current === "flavor" ? "menu" : productReturnRef.current, { replace: true })} />
  </LazyScreenBoundary>
) : null}
```

`FlavorScreen` lê `itemId`/`optionId` do próprio `route.param` quando não vêm por prop.

### Quem abre a ficha (grupo A: trilho de sabores, busca)

```ts
import { flavorParam } from '../state/pizza-builder';
shell.goTo({ step: 'flavor', param: flavorParam(grande.id, opcao.id) });
// "Ver todos" do trilho: o montador de sempre
shell.goTo({ step: 'builder', param: grande.id });
```

`grande` é o produto `builderKind: 'HALF_AND_HALF'`; `opcao` é uma opção do grupo
`HALVES` dele (`pizzaShape(grande)!.flavors.options`). O preço "a partir de" do trilho:
`flavorPizzaCents(pizzaShape(grande)!, opcao, {})` (ou o da broto:
`brotoSiblingOf(categories, grande)` + `singleFlavorShape`).

**Funciona já, sem integração:** "Dividir com outro sabor" navega para
`{ step: 'builder', param: 'produto~sabor' }`, e o `BuilderScreen` lê o `~` sozinho
(abre meio a meio com o sabor na 1ª metade). O `key`/`itemId` que o App passa hoje
(`routeParam`) já carrega isso.

## 3. A broto ("Prefiro a broto")

`BuilderScreen` e `FlavorScreen` aceitam `broto?: MenuItem | null`. Sem a prop,
procuram sozinhos com `brotoSiblingOf(categories, grande)`: mesma categoria, nome com
"broto", um sabor só, e pelo menos metade dos sabores dela existindo na grande
(a doce nunca casa com a salgada). Passar a prop é opcional, só para forçar outro
produto (`null` desliga) — por exemplo `broto: brotoSiblingOf(categories, item)` nas
props do `createElement(step === "builder" ? BuilderScreen : ProductScreen, …)`.

Na edição de uma linha da sacola a troca de produto fica desligada (a linha é de um
produto só).

## 4. Dicionário de frases (recomendado, economiza bytes)

`strings-pizza.ts` exporta `tz`, lido só por `.chave` (nunca por colchete). Para
encurtar as chaves no build, em `dictionary-keys.mjs`:

```js
  Object.freeze({ file: "src/strings-pizza.ts", name: "tz" }),
```

Sem isso tudo funciona; as chaves só viajam inteiras no pedaço do montador.
Se preferir, as frases podem ir para `tp.pizza` em `strings-catalog.ts` (troca de
import em 4 arquivos do grupo B).

## 5. Dependências que o grupo B usa de outros grupos (não mudar a assinatura)

- `screens/ProductScreen.tsx` (C): `ProductScreen`, `ProductScreenProps` e
  `ProductModifierGroups({ states, selection, onChange, disabled, format })` —
  grupos que não são sabor/tamanho/borda continuam aparecendo por ele.
- `components/OrderPanel.tsx`: `Stepper`. `components/Sheet.tsx`: `Sheet`.
- `state/menu-view.ts` (A): `hueOf`, `initialsOf` (iniciais quando o sabor não tem foto).
- `.shop-builder`, `.shop-builder__footer`, `.shop-catalog__header/__back`,
  `.shop-builder__art` (em `shop-catalog.css`, do A): o montador e a ficha reaproveitam
  a casca da página (largura, rodapé fixo, cabeçalho). Se o A mexer nelas, avise.
- `.shop-fly` (`shop-v2.css`): o voo da foto até a metade reaproveita o clone do
  voo até a sacola.

## 6. O item que vai à sacola

Mesmo formato de sempre (`shell.addConfigured(item, { quantity, note, modifiers: toChoices(selection) }, editingIndex)`),
mesmos ids. Provado em `pizza-builder.test.ts` ("o item que vai a sacola e o MESMO do
montador antigo"): mesmas escolhas, mesmo total do espelho do servidor.

- Meio a meio / 1 sabor na grande: o produto HALVES com 1 ou 2 opções do grupo de
  sabores (o grupo aceita 1..2) + a borda.
- Broto: o produto broto com a opção do grupo "Sabor" + a borda.
- Ficha: o mesmo; o que foi riscado vai em `note` no formato `sem cebola, sem ovo`.
- "Sem borda" vem marcada só quando o grupo de borda é obrigatório e tem opção de
  R$ 0 (borda opcional fica como estava: sem nada marcado).
- Com grupo `SIZE` explícito o montador abre no maior tamanho disponível, e todo
  preço exibido (linha do sabor, "Sua conta", rodapé) sai de `configuredUnitCents`,
  já com o multiplicador do tamanho.

## 7. O que ficou de fora

- Seletor Salgada/Doce do protótipo no montador: não estava no pedido; cada
  produto (salgada, doce) abre o seu montador.
- "4 fatias / 8 fatias": o cadastro não tem número de fatias; não inventei.
- Busca com destaque (`<mark>`) é a tela de busca do grupo A; aqui a busca só filtra.
