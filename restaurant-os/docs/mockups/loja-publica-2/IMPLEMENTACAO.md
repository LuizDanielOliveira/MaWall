# Loja pública 2.0 — implementação (ramo `feat/loja-publica-2`)

Protótipo aprovado pelo dono em 17/11/2026 (versão 6 do artefato
https://claude.ai/artifact/M4znYMFvfv1TBsTHYB8W7Q). **É lei visual.** A fonte do
protótipo está nesta pasta: `prototipo-v6.src.html` (HTML + CSS + JS do
protótipo; as fotos foram tiradas, os nomes `i12` etc. são fotos do cardápio).
`dados-dom-vitorio.json` é o cardápio real da Dom Vitório usado no protótipo.
`por-que-convence.frag.html` e `analise-do-atual.frag.html` explicam o porquê.

O protótipo é uma página solta em JS puro; a loja real é `apps/menu` (React 19,
Vite, sem router). **Não copie o código do protótipo**: reescreva no padrão da
loja (componentes, `strings*.ts`, tokens `--store-*`/`--ros-*`, `Icon`, `money()`
etc.). O protótipo manda no visual e no comportamento; o código existente manda
na arquitetura.

## Regras do dono (valem para tudo)

1. **Harmonia.** Nenhuma grade de opções/etiquetas pode deixar 1 ou 2 itens
   sozinhos na última linha. Use grade de 6 colunas com o planejador de linhas
   (`spans()` no protótipo): 3 por linha; resto 2 → os dois últimos ocupam
   meia linha cada; resto 1 → as duas últimas linhas viram 2+2. Grade de cartões
   de 2 colunas: ímpar → a última linha vira 3 de 2 colunas. Textos de cartão
   cabem em 1 linha (encurte o texto, não espreme).
2. **Ingredientes são uma frase**, nunca cartões/chips: "Molho de tomate,
   presunto, muçarela, ovo e azeitonas." Tocar numa palavra risca o ingrediente;
   embaixo: "A cozinha recebe: sem cebola."
3. **Mensagem no máximo 2 linhas** a 360–390 px. Botão com rótulo em 1 linha,
   alvo ≥ 44 px, ≥ 12 px das bordas.
4. **Motion da casa**: só `--store-dur-{micro,standard,enter,hero}` e
   `--store-ease{,-enter,-exit,-spring}`. Movimento reduzido digno (o bloco
   invariante de `prefers-reduced-motion` já existe; não o contorne).
5. **Toda regra `:hover` dentro de `@media (hover: hover) and (pointer: fine)`.**
   (O iPhone usa o 1º toque para aplicar `:hover` e só clica no 2º — é o defeito
   do cartão que "só abre com 2 toques".) Cartões tocáveis: `touch-action: manipulation`.
6. **Cada byte de JS conta.** `performance-budget.test.mjs` tem `storeJs` no teto
   exato (211.149 B Brotli). Prefira CSS a JS para movimento; nenhuma dependência
   nova; reaproveite componentes. O teto novo será medido no fim e levado ao dono.
7. **Pagamento não muda de comportamento** (`payment-rail-freeze.test.mjs`,
   `checkout-dispatch.behavior.test.mjs`). Muda só a apresentação.
8. **Testes-texto que congelam a UI** (`pub03-contract.test.mjs`,
   `css-cascade.test.mjs`, `dictionary-keys.test.mjs`, `order-transaction-contract`…):
   toda asserção que quebrar é um requisito a **reexpressar**, nunca apagar.
9. **Sem bateria no meio** (regra do dono): durante a escrita rode só o que é
   rápido e específico do que você tocou — `node --test <arquivo>` dos testes
   dos seus arquivos. **Proibido**: `vite build`, `pnpm test` inteiro,
   `gate:local`, `pnpm install`. `tsc --noEmit` do menu: no máximo 1 vez, no fim,
   e só se conseguir criar a trava `mkdir C:/Users/Luiz/Documents/GitHub/MaWall/.claude/trava-tsc-loja`
   (apague-a ao terminar). A bateria completa roda uma vez, no fim, por quem integra.
10. **LF, não CRLF.** Os testes-texto casam `\n`. Ao terminar, confira que seus
   arquivos não ganharam `\r`.
11. **Nunca** `git add -A`, commit, stash, checkout ou troca de ramo. Quem integra
   faz os commits.

## Divisão de arquivos (cada agente só edita os seus)

`App.tsx`, `state/steps.ts` e `state/lazy-screens.ts` são de **quem integra**.
Se precisar de rota, prop nova ou ligação no `App.tsx`, escreva o pedido exato
(trecho de código pronto) em `integracao/<seu-grupo>.md` nesta pasta.

| Grupo | Arquivos (apps/menu/src) |
|---|---|
| **A · Início** | `components/{StoreIdentity,HomeContent,ProductCard,StoriesRail,BannerCarousel,WelcomeCouponPopup,BagBar,TabBar,CategoryNav,MenuSearch,RecentOrders,OrderHistoryCards,BranchSwitcher}.tsx`, `screens/MenuScreen.tsx`, `state/{home-view,menu-view,home-target,menu-discovery}.ts`, novo `components/FlavorRail.tsx`, novo `components/GiftStrip.tsx`, novo `components/ReorderCard.tsx`, novo `components/BrandSheet.tsx`, novo `screens/SearchScreen.tsx`, CSS: `shop.css`, `shop-app.css`, `shop-catalog.css`, `shop-stories.css`, novo `shop-home-v6.css` |
| **B · Pizza** | `screens/BuilderScreen.tsx`, `components/{BuilderHalves,GroupSteps}.tsx`, novo `screens/FlavorScreen.tsx`, novo `components/PizzaStage.tsx`, novo `components/IngredientSentence.tsx`, novo `state/pizza-builder.ts` (+ teste), `state/modifiers.ts` (só acrescentar), novo `shop-pizza-v6.css` |
| **C · Combos e produto** | `screens/ProductScreen.tsx`, `components/{ProductConfigurator,ProductMedia}.tsx`, novo `state/product-steps.ts` (+ teste), novo `shop-product-v6.css`. Pode IMPORTAR (não editar) `PizzaStage` e `IngredientSentence` do grupo B — combine pela assinatura abaixo. |
| **D · Sacola, endereço, checkout** | `screens/{CartScreen,AddressStep,CheckoutScreen,FulfillmentPicker}.tsx`, `components/{CartLines,CheckoutReview,CheckoutSteps,SavedAddressChoices,CouponChip}.tsx`, novo `components/AddressSheet.tsx`, `shop-checkout.css`, `shop-checkout-v5.css`, `checkout-experience.css`, `shop-address.css`, novo `shop-checkout-v6.css`. **Não toca** `PaymentSelector`, `CardPaymentForm`, `state/online-payment.ts`, `state/card-*`, `state/public-order-transaction.ts`. |
| **E · Servidor e contrato** | `services/api/**`, `apps/web/**` (painel), `apps/menu/src/public-response-schemas.ts`, `apps/menu/src/api.ts` (só ACRESCENTAR tipos), `prisma/**`. |

CSS novo de cada grupo é importado por quem integra (peça no `integracao/<grupo>.md`).

## Contrato entre grupos

**Payload público (grupo E entrega; A/B/C/D consomem com `?.`, porque a loja sobe
antes do servidor):**

```ts
// MenuItem (cardápio público)
compareAtCents?: number | null;  // "preço de antes"; só quando > preço atual
popular?: boolean;               // "Mais pedido": vendas reais da semana
// Store (loja pública)
siblingBrands?: Array<{ name: string; slug: string; logoUrl: string | null;
  tagline: string | null; open: boolean }>; // outras marcas da MESMA filial
```
Os campos são OPCIONAIS no `public-response-schemas.ts` (a allowlist é estrita:
campo desconhecido derruba a resposta inteira).

Enquanto `compareAtCents` não existir no cadastro, o front pode ler o "De R$ X"
da descrição como reserva (`/De R\$\s?([\d.,]+)/i`) — mas só mostra riscado se
X > preço atual, e tira essa frase da descrição exibida.

**Componentes do grupo B usados pelo C:**

```tsx
// components/PizzaStage.tsx
export function PizzaStage(props: {
  halves: Array<{ name: string; imageUrl: string | null } | null>; // 1 ou 2
  activeSlot: number | null;      // metade da vez (tracejada, pulsando)
  crust: 'none'|'catupiry'|'cheddar'|'chocolate'|'branco'|'goiabada'|'doceleite';
  size?: number;                  // px, padrão 132
  compact?: boolean;
  onSlot?: (index: number) => void;
}): JSX.Element;
export function crustOf(optionName: string): PizzaStageProps['crust'];
// components/IngredientSentence.tsx
export function IngredientSentence(props: {
  text: string;                   // descrição crua do sabor
  removed?: number[]; onToggle?: (index: number) => void; // sem isto, só leitura
}): JSX.Element;
export function ingredientsOf(text: string): string[];
```

**"Sem cebola" chega à cozinha** como observação do item (a nota do item já
existe desde o PR #517; ver `state/cart.ts`). Formato: `sem cebola, sem ovo`.

## O que entra (do protótipo)

- **A**: capa (logo, nome em 1 linha, "Aberto até 23h", tempo; "3 cardápios"
  ao lado da lupa); cartão de receber com "Sem pedido mínimo · você só paga na
  retirada/entrega"; bolinhas só com destino válido (banner/história cujo alvo
  não existe some); faixa "Presente da casa" no lugar do pop-up (botão de
  largura fixa: o cartão não muda de tamanho ao tocar); cartão de produto
  inteiro tocável no 1º toque (iOS :hover), preço de antes riscado +
  "Economize R$ X", selo "Mais pedido" (quando `popular`), NOVO só quando
  menos da metade do cardápio é nova; trilho de sabores nas seções de pizza
  (toque abre a ficha do sabor; "Ver todos" abre o montador); "Oi de novo" +
  Repetir (último pedido guardado no aparelho — `state/order-history.ts`);
  busca por nome e ingrediente com destaque; folha "3 cardápios"; barra da
  sacola + abas como hoje.
- **B**: pergunta "Como você quer a pizza? 1 sabor | Meio a meio | Prefiro a
  broto"; montador com palco fixo (disco + Broto/Grande + 1 sabor/Meio a meio +
  metades clicáveis; encolhe ao rolar), abas Sabores/Borda (vai sozinho para
  Borda ao completar), lista agrupada Clássicas/Da casa/Especiais com foto
  redonda, preço da pizza sem "+", "Paga só a X, a metade mais cara", busca,
  esgotados no fim, "i" que abre os ingredientes, anel da borda no disco,
  cartões de borda com foto (quando houver), "Sua conta"; ficha do sabor
  (foto, frase de ingredientes que risca, tamanho com preço do sabor, borda,
  quantidade, "Dividir com outro sabor").
- **C**: configurador único por etapas para combos/promoções: etapas legíveis
  em trilho, disco por pizza (grupo cujo nome tem "metade" e máx ≥ 2), borda
  junto da pizza, refrigerante com foto, avança sozinho, nome do grupo sem o
  sufixo interno " · Produto", "Sem borda" primeiro e pré-marcado, preço de
  antes + "Economize", CTA "Próximo: X" / "Adicionar à sacola" em 1 linha.
- **D**: sacola com "Pizza pede bebida gelada" (bebidas da categoria quando a
  lista manual estiver vazia), barra do cupom "faltam R$ X", "Nada é cobrado
  agora"; folha de endereço (CEP grande que busca no 8º dígito, rua confirmada
  com mapa/taxa/tempo, "Falta só o número", minha localização, não sei o CEP,
  fora da área → "Retirar · Grátis", endereço salvo); checkout em 3 blocos
  (Como receber · Quem vai receber · Como vai pagar), troco com atalhos e
  "a loja leva troco de até R$ X"; corrigir "Dom Vitório · Dom Vitório".
- **E**: `compareAtCents` (migração aditiva nullable + DTO + painel: campo
  "Preço de antes" no produto + payload público), `popular` (contagem real de
  vendas dos últimos 7 dias, top N por loja, só com volume mínimo),
  `siblingBrands`, "Esgotar em todo lugar" (painel + rota: marca indisponível
  toda opção com o mesmo nome em todos os grupos da filial/marca).
