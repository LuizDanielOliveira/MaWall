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
