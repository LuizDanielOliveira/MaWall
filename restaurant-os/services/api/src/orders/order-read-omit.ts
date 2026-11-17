/*
 * O QUE AS TELAS DE PEDIDO E DE CONTA NAO LEEM (19/10/2026).
 *
 * Lista, detalhe e pedidos da sessao (e as linhas da conta) traziam o produto e o item INTEIROS: a
 * descricao e as fotos da vitrine, o custo manual do produto e o custo e a
 * receita congelados no envio. Nenhuma tela de pedido le esses campos
 * (`apps/web/src/components/orders`, `table-action`, `waiter`, `billing`), a receita
 * congelada era a maior coluna do item, e custo nao e assunto de quem tem
 * apenas `order.view` — o garcom recebia o custo de cada prato na lista.
 * Quem precisa de custo le pelos relatorios e pela ficha tecnica.
 */
export const ORDER_PRODUCT_OMIT = {
  description: true,
  galleryImageUrls: true,
  videoUrl: true,
  costCents: true,
  searchFolded: true,
} as const;

export const ORDER_ITEM_OMIT = {
  recipeSnapshot: true,
  stockTimingSnapshot: true,
  unitCostSnapshotCents: true,
  costSourceSnapshot: true,
  costFrozenAt: true,
} as const;

export const KITCHEN_STATION_OMIT = { searchFolded: true } as const;

/*
 * A COMANDA NAS LEITURAS DE PEDIDO, COZINHA E BAR (pronto pelo tempo,
 * 15/11/2026). As telas leem o relogio (`readyDueAt`, `readyDeadlineAt`) e como
 * o pronto foi dado (`readyHow`). Ficam fora:
 *  - `readyById`: o id de quem deu o pronto. A tela recebe so `readyByName`,
 *    resolvido na leitura cruzando com `User` da mesma conta;
 *  - `readySnoozedAt` e `readySnoozedFromAt`: a memoria do desfazer do +5, que
 *    so o servidor usa (o "confere em N min" sai de `readyDueAt >
 *    readyDeadlineAt`).
 */
export const KITCHEN_TICKET_READ_OMIT = {
  readyById: true,
  readySnoozedAt: true,
  readySnoozedFromAt: true,
} as const;

/*
 * SO NA LISTA DE PEDIDOS, alem do que esta acima: a lista repete o produto em
 * cada item e a mesa em cada pedido, e as linhas da lista so pintam nome,
 * tempo de preparo, praca, preco e foto. Chaves de escopo, ordenacao do
 * cardapio e carimbos de data do produto e da mesa nao aparecem em nenhuma
 * linha nem na pintura inicial do detalhe (que e semeada pela lista e logo
 * relida pelo `findOne`, que continua com os demais campos operacionais do produto).
 */
export const ORDER_LIST_PRODUCT_OMIT = {
  ...ORDER_PRODUCT_OMIT,
  tenantId: true,
  branchId: true,
  categoryId: true,
  sku: true,
  sortOrder: true,
  tags: true,
  builderKind: true,
  isActive: true,
  isAvailable: true,
  createdAt: true,
  updatedAt: true,
} as const;

export const ORDER_LIST_TABLE_OMIT = {
  tenantId: true,
  branchId: true,
  floorAreaId: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
} as const;
