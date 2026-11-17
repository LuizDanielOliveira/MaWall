# Grupo E — servidor, painel e contrato (17/11/2026)

Nada aqui foi aplicado em banco, commitado ou publicado.

## O que mudou no payload público

**`GET /s/:slug/menu` — item (`PublicMenuItem`)**

| Campo | Quando vem | Regra |
|---|---|---|
| `compareAtCents?: number` | só quando `Product.compareAtCents` > preço que o cartão mostra (`priceFromCents`) | chave AUSENTE quando não há o que riscar (nunca `null`) |
| `popular?: true` | só nos itens com o selo | top 3 mais vendidos DESTA loja nos últimos 7 dias, com ≥ 5 unidades; entre os itens visíveis; desempate por id |

- `popular` conta os pedidos desta loja: na marca, `Order.brandId = marca`; na
  principal, `Order.brandId = null`. Exclui item cancelado e pedido `CANCELLED`.
  Mesmo cache por processo de 10 min do `popularity` (que continua igual: 30 dias, top 20).
  Nenhum número de venda viaja.
- Constantes em `public-menu.service.ts`: `POPULAR_WINDOW_DAYS = 7`,
  `POPULAR_TOP = 3`, `POPULAR_MIN_UNITS = 5`.

**`GET /s/:slug` — loja**

```ts
siblingBrands: Array<{ name; slug; logoUrl: string | null; tagline: string | null; open: boolean }>
```
- As outras marcas ATIVAS da mesma filial que têm endereço (slug) ATIVO, sem a
  loja atual. Quando a atual é uma marca, a loja principal da filial entra
  primeiro (nome da filial, `publicStoreLogoUrl`, `publicStoreTagline`).
- `tagline` da marca = 1ª linha da `Brand.description`, até 80 caracteres.
- `open` = a mesma decisão do `GET /status` de cada loja (horário, exceções,
  pausa da filial e pausa da marca/principal).
- Cache de 25 s por filial. Falha vira `[]`, nunca derruba a loja.
- Sempre presente (lista vazia quando não há irmãs).

**`apps/menu`**: tipos acrescentados em `src/api.ts` (`MenuItem.compareAtCents`,
`MenuItem.popular`, `Store.siblingBrands`, `SiblingBrand`). Em
`public-response-schemas.ts`: `compareAtCents` (dinheiro) e `popular`
(booleano) validados só se vierem; `siblingBrands` é COSMÉTICO — irmã torta
some, lista torta vira `[]`, slug precisa casar `^[a-z0-9-]{1,80}$`, teto de 12.
Isso acrescenta bytes ao `storeJs` (pequeno, mas mede no fim).

## Migração

`services/api/prisma/migrations/20261117120000_preco_de_antes/migration.sql` —
`ALTER TABLE "Product" ADD COLUMN "compareAtCents" INTEGER` (nula, sem padrão)
+ CHECK `>= 0` NOT VALID. `lock_timeout` 5 s. Volta manual no cabeçalho.
Client Prisma regenerado só neste worktree.

## Cadastro (API)

- `CreateProductDto`/`UpdateProductDto`: `compareAtCents?: number | null`
  (inteiro, 0..MAX_MONEY_INPUT_CENTS).
- `ProductsService`: `compareAtCentsToStore` — `null`/`0` limpa; valor ≤ preço
  de venda → 400 "O preço de antes precisa ser maior que o preço de venda.". Se
  o preço subir depois, a coluna fica e a loja só para de publicar.
- A lista do painel (`findAll`) passou a devolver `compareAtCents`.

## Rota nova

`POST /modifier-groups/options/availability-by-name` — permissão
`product.manage` (a mesma de pausar uma opção), idempotente pelo
`@RequireTransactionalMutations` do controller.

```json
{ "name": "Calabresa", "isActive": false, "groupId": "<grupo de onde o gesto partiu>" }
→ { "name", "isActive", "matched", "changed", "groups" }
```
- Casa o nome sem acento/caixa/espaços (`foldOptionName`), em todos os grupos do
  MESMO cardápio da filial. Com marca separada (`Brand.ownMenuAt`), o
  cardápio de origem é decidido pelos produtos que usam o grupo
  (`groupsInSameMenu`): o gesto na marca não toca a cópia da outra loja.
- Uma transação: `updateMany` com trava otimista (`isActive` anterior); se
  alguma mudou no meio → 409 e nada muda. Por opção que mudou: auditoria
  `modifier.availability_everywhere` + `propagateOption` ao canal (iFood etc.);
  escoamento depois do commit; `modifier.updated`/`menu.updated` no realtime.
- Linha nova no `route-authority-inventory.spec.ts`.

## Painel (`apps/web`)

- **Preço de antes**: `components/menu/ProductForm.tsx`, aba "Dados", logo
  abaixo de "Preço de venda", com a dica "Mostra riscado na loja". Vazio limpa;
  menor ou igual ao preço → erro na hora de salvar. Só envia o campo quando a
  API já o expõe ou o dono digitou um valor (API antiga recusa campo
  desconhecido).
- **Esgotar em todo lugar**: `components/modifiers/ModifierGroupsCenter.tsx`
  (Cardápio → Complementos), em cada opção, ao lado do botão de pausar: ícone
  de camadas, título "Esgotar em todo lugar: X (N grupos)" / "Voltar a vender
  em todo lugar: X (N grupos)". Só aparece quando o nome existe em 2+ grupos
  carregados. Mensagem: "Calabresa esgotou em 4 lugares." (conta do servidor).
- `lib/api.ts`: `api.setOptionAvailabilityByName`, `Product.compareAtCents`,
  `ProductInput.compareAtCents`. i18n em `pt-BR.ts`/`en-US.ts` (center) e
  `parts/*.menu.ts` (productForm).

## Como testar

```bash
# services/api
node ./node_modules/jest/bin/jest.js --config ./test/jest-unit.json --runInBand \
  --testPathPatterns "loja-publica-2.menu|compare-at-cents|sibling-brands|option-availability-by-name"
# apps/menu
node --test public-response-schemas.test.mjs
```
Manual (depois de aplicar a migração num banco local): editar um produto com
"Preço de antes" maior que o preço → `GET /s/<slug>/menu` traz
`compareAtCents`; numa filial com 2+ marcas, `GET /s/<slug>` traz
`siblingBrands`; em Complementos, o ícone de camadas numa opção repetida
esgota todas.
