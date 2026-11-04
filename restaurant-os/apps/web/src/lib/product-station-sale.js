/**
 * A PRACA DEIXA ESTE PRODUTO SER VENDIDO?
 *
 * Uma pergunta so para Vender, Pedido novo, garcom, mesa e vitrine. O que aparece
 * oferecido nao pode ser recusado depois por praca: o operador descobriria com o
 * cliente na frente.
 *
 * A REGRA MORA NO SERVIDOR (`services/api/src/products/sale-availability.ts`), e
 * o que chega aqui e a resposta dela:
 *
 * - praca propria inativa trava em todo canal proprio, inclusive na Rua: desligar
 *   o Bar e decisao do dono;
 * - servico nao passa pela cozinha, e a venda de Rua nasce entregue;
 * - sem praca propria, `/products` diz para onde o item vai em `fallbackStation`.
 *   `{ id, name }` e a praca padrao; `null` e filial sem nenhuma praca ativa.
 *
 * `fallbackStation` AUSENTE e servidor anterior a esta regra, ou uma tela de
 * demonstracao. Aqui so se esconde o que o servidor DISSE que recusa: quem nao
 * disse nada continua como sempre foi, e o servidor decide no envio.
 */
export function stationBlocksSale(product, options) {
  if (product?.kitchenStation?.isActive === false) return true;
  if (
    options?.streetSale ||
    product?.type === "SERVICE" ||
    product?.kitchenStationId
  ) {
    return false;
  }
  return product?.fallbackStation === null;
}
