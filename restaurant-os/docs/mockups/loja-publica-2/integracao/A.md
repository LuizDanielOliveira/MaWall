# Grupo A (Início): o que o integrador precisa fazer

Escrito em 17/11/2026 pelo grupo A. Os arquivos do grupo A estão prontos. Nada
abaixo foi aplicado: `App.tsx`, `main.tsx`, `css-cascade.test.mjs`,
`dictionary-keys.mjs` e as folhas dos outros grupos não são do grupo A.

## 1. Folha nova: `src/shop-home-v6.css` (obrigatório)

Sem estes dois passos, nada do visual novo aparece, e `css-cascade.test.mjs`
falha nos testes 1, 3, 4 e 6 só por causa desta folha.

**`apps/menu/src/main.tsx`**: importar junto das folhas `screens`, depois de
`shop-catalog.css`:

```ts
import "./shop-home-v6.css";
```

**`apps/menu/css-cascade.test.mjs`**: registrar a folha nos dois mapas.

```js
// em LAYER_OF, junto de "shop-catalog.css"
  "shop-home-v6.css": "screens",
// em IMPORTANT_BUDGET
  "shop-home-v6.css": 0,
```

(O teste 11 dessa suíte também falha agora, mas por `checkout-experience.css:290 .shop-adask`, que é do grupo D.)

## 2. Dicionário novo: `src/strings-home.ts` (recomendado, economiza bytes)

`export const tv = {...}` é plano e só é lido como `tv.chave`. Para as chaves
saírem curtas no bundle, registre o dicionário em
`apps/menu/dictionary-keys.mjs`, na lista `DICTIONARIES`:

```js
  Object.freeze({ file: "src/strings-home.ts", name: "tv" }),
```

Sem o registro tudo funciona; só fica mais pesado (por volta de 40 chaves inteiras).

## 3. `App.tsx`: as ligações

### 3a. Lupa da capa (protótipo: lupa ao lado de "3 cardápios")

O `StoreHero` ganhou `onSearch?: () => void`. Sem esse handler, a lupa não aparece. Use o mesmo
da `StoreBar`:

```tsx
<StoreHero
  ...
  onSearch={() => {
    window.scrollTo({ top: 0, behavior: preferredScrollBehavior() });
    afterMotion(() => searchRef.current?.focus(), 220);
  }}
```

A busca continua no `MenuSearch` do `MenuScreen` (o campo controlado, o
debounce e o `discoverMenu` não mudaram: `first-paint.behavior.test.ts` segue
verde). O que muda: com termo digitado, o `MenuScreen` mostra o
`SearchScreen`, que lista os sabores achados por nome ou ingrediente (com o
trecho em destaque) e, depois, os produtos agrupados por categoria. Não há rota
nova.

"3 cardápios" não precisa de ligação. O `StoreHero` lê `store.siblingBrands`
(grupo E) e abre a `BrandSheet` sozinho. Sem o campo, ou com 0 irmãs válidas,
não aparece nada.

### 3b. Ficha do sabor (tela do grupo B)

O `MenuScreen` ganhou `onOpenFlavor?: (productId: string, optionName: string) => void`.
O `productId` é o produto do MONTADOR (`builderKind` HALF_AND_HALF, a pizza de duas
metades) e `optionName` é o nome da opção do grupo de sabores. É chamado pelo trilho
de sabores e pela busca. Sem essa prop, o toque abre o montador (`onPick`).

```tsx
<MenuScreen
  ...
  onOpenFlavor={openFlavor}   // abre screens/FlavorScreen.tsx (grupo B)
```

Precisa ser estável (`useCallback`), como `openItem`. Quem implementa
`openFlavor` (rota/estado da ficha) é o integrador, junto com o grupo B.

### 3c. "Presente da casa" no lugar do pop-up de boas-vindas

O `HomeContent` ganhou `gift?: boolean` e `onGiftTaken?: () => void`. A faixa
(`GiftStrip`) usa o MESMO cupom (`store.welcomeCoupon`) e faz o mesmo que o
"Usar este cupom" do pop-up, ou seja, `setCouponCode(codigo)`. Ela só aparece
com `gift` verdadeiro e a loja não fechada.

Mudança no `App.tsx`: o efeito que hoje enfileira o modal `'welcome'`
(por volta da linha 2389) passa a ligar um estado, e o modal some.

```tsx
const [welcomeGift, setWelcomeGift] = useState(false);
// no efeito do pop-up (mesmas guardas, mesma verdict):
if (verdict === 'show') { setWelcomeGift(true); return; }
// e tirar `modalQueue.length` das guardas/deps desse efeito: a faixa não
// disputa a fila de folhas (era só para o pop-up não abrir por cima de outra).
// na renderização:
afterMode={<HomeContent gift={welcomeGift} onGiftTaken={markGiftTaken} />}
```

```tsx
const markGiftTaken = useCallback(() => {
  if (slug && storeStateRef.current?.welcomeCoupon) markWelcomeCouponSeen(slug, storeStateRef.current.welcomeCoupon);
}, [slug]);
```

Decisão que fica com o integrador: com `onGiftTaken` marcando "visto", na
PRÓXIMA visita a faixa não volta. É o mesmo que acontecia com o pop-up, e o cupom
continua escolhido se `couponCode` persistir. Se a faixa deve continuar
visível até o 1º pedido, não passe `onGiftTaken` (a faixa não incomoda como o
pop-up incomodava). Tirar a linha `{modal === "welcome" ? ... <WelcomeCouponPopup .../>}`
e o `openSheet("branches")` que marca o presente como visto também ficam a seu critério.
`WelcomeCouponPopup.tsx` não foi apagado: o `welcomeCouponVerdict` mora nele
e os testes `welcome-account`/`welcome-prefetch` continuam valendo.

### 3d. "Oi de novo" + Repetir: nada a ligar

O `RecentOrderStrip` (mesmo nome, mesmas props) agora desenha o `ReorderCard`.
O nome vem de `shell.customer.name`, as fotos e os sabores vêm de
`shell.categories`, e "Repetir" chama o mesmo `reorderPastOrder`. O botão
"Acompanhar" saiu do cartão, como no protótipo. `onTrack` continua aceito,
mas não é usado: o acompanhamento fica na aba Pedidos e na faixa de pedido ativo. No
`MenuScreen`, o bloco `recentOrder` subiu para logo abaixo do cartão de receber.

### 3e. Desktop: a linha de confiança

No desktop o `FulfillmentPicker` mora no `side` do `StoreHero`. O hero já
acrescenta a linha de confiança embaixo dele, sem precisar de ligação.

## 4. O que mudou de comportamento (para conferir na bateria)

- **Bolinhas e banners sem destino somem** (`liveHomeTargets`, em
  `state/home-target.ts`). Um banner `NONE` ou com alvo inexistente deixou de
  ser `<div>` morto. A fixture de `banner-carousel.behavior.test.ts` foi
  reexpressa: ela apontava para `'missing'` e agora aponta para um produto que existe.
  As asserções são as mesmas, e entrou mais um teste.
- **Seção de pizza montável**: o produto do montador e o par broto saem da
  grade de cartões e viram o trilho de sabores (`pizzaRailsOf`). Os outros
  produtos da categoria continuam como cartões. Se nenhum sabor estiver à venda,
  os cartões voltam. **Dependência do grupo B**: com isso a broto só é
  alcançada pela ficha do sabor (Broto/Grande) e pelo "Prefiro a broto" do
  montador.
- **Busca**: com termo, o resultado vira a lista agrupada do `SearchScreen`
  (linhas `.shop-fr`), no lugar da grade de `ProductCard`. Se o gate de
  navegador tocar num `.shop-card` depois de buscar, o percurso precisa trocar para
  `.shop-search-results .shop-fr`.
- **Cartão de produto**: "N% OFF" e "Mais pedido" (`popular` ou a coleção)
  entram no sobretítulo; o preço de antes aparece riscado (`.shop-card__was`, com "Antes"
  para leitor de tela) junto com "Economize R$ X" (`.shop-card__economy`). Atenção:
  `.shop-card__save` já era o coração e continua sendo. A frase "De R$ X por
  R$ Y" saiu da descrição exibida. O selo "Novo" só aparece quando menos da metade do que está
  na tela é novo (`newBadgeAllowed`).

## 5. `:hover` fora de `(hover: hover) and (pointer: fine)`

Nas folhas do grupo A, todos os `:hover` agora ficam dentro da media query
(`shop.css`: `.shop-card`, `.shop-btn--primary`; `shop-app.css`: bolinha;
`shop-stories.css`: visor). `.shop-app .shop-card__hit` ganhou
`touch-action: manipulation`.

**Sobraram `:hover` soltos em folhas que NÃO são do grupo A.** Eles
podem segurar o 1º toque no iPhone e precisam ir para dentro da mesma media query:

- `shop-v2.css:464` `.shop-cats__item:hover`, `:891` `.shop-card__add:hover` (o "+" do cartão), `:2473` `.shop-min__fill-item:hover`
- `shop-paridade.css:430` `.shop-cats__item:hover`, `:575` `.shop-co__addmore:hover`, `:1700` `.shop-undo button:hover`
- `shop-coupon-refusal.css:98, :133`
- Os blocos que já estão em `@media (hover: hover)` sem `(pointer: fine)` (`shop-v2.css:664, 2950, 3034`;
  `shop-paridade.css:52, 301, 1201, 1502, 1542`; `shop-experience.css:439`) não disparam no iPhone, que
  responde `hover: none`. Mesmo assim, a regra do dono pede `and (pointer: fine)`.

Não foi medido em aparelho que o defeito dos 2 toques some. O candidato mais forte, `shop.css:158`
(`.shop-card:hover` solto), está corrigido; conferir no iPhone.

## 6. Testes e o que não foi verificado

- Verdes (`node --test`): `src/home-v6.behavior.test.ts` (novo, 6 casos),
  `state/home-view.test.ts`, `state/home-target.test.ts`, `state/menu-view.test.ts`,
  `state/menu-discovery.test.ts`, `product-card.behavior.test.ts` (+2 casos),
  `banner-carousel.behavior.test.ts` (+1), `stories.behavior.test.ts`,
  `home-presentation.behavior.test.ts`, `first-paint.behavior.test.ts`,
  `catalog-navigation.behavior.test.ts`, `welcome-account.behavior.test.ts`,
  `pub03-contract.test.mjs`: 110 de 110.
- `css-cascade.test.mjs`: falha só pelo registro da folha nova (item 1) e pelo `.shop-adask` do grupo D.
- **`tsc --noEmit` não validou o grupo A.** Rodei uma vez, com a trava. Ele parou nos erros
  de sintaxe de `screens/CheckoutScreen.tsx` (grupo D, em edição), e com erro de sintaxe o tsc
  não faz a checagem de tipos de nenhum arquivo. Os componentes novos foram transpilados e montados
  pelos testes, mas os tipos ainda precisam ser conferidos na bateria final.
- Não medidos: bytes (`performance-budget`), a largura real do botão do presente
  no navegador (o teste prova só que os dois rótulos ficam sempre no botão e a
  largura fixa está no CSS, `7rem`), e as 2 linhas a 360/390 px.
- Tipos: `MenuItemOffer` e `siblingBrandsOf` leem `compareAtCents`, `popular` e
  `siblingBrands` por interseção de tipo, e por isso funcionam com e sem os campos que o
  grupo E acrescentou em `api.ts`. `BrandSheet` declara o próprio `SiblingBrand`, do mesmo
  formato que o de `api.ts`, e pode passar a importar o de lá.
