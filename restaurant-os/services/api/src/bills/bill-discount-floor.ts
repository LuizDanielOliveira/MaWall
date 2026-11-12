import { BadRequestException } from '@nestjs/common';

/**
 * O DESCONTO NUNCA PASSA DOS ITENS (decisao do dono, 10/11/2026; rede
 * estendida na revisao do #527, 11/11/2026).
 *
 * Os itens de uma conta sao:
 * - na conta de um PEDIDO (balcao, retirada, entrega, canal: `orderId`), so as
 *   linhas com `orderItemId` - as outras sao a taxa de entrega, o acrescimo e
 *   o residual do canal;
 * - na conta de MESA, todas as linhas.
 */
export function billItemsCents(bill: {
  orderId: string | null;
  items: ReadonlyArray<{ orderItemId: string | null; totalCents: number }>;
}): number {
  return bill.items
    .filter((item) => !bill.orderId || item.orderItemId)
    .reduce((total, item) => total + item.totalCents, 0);
}

/**
 * A REDE DE TODO CAMINHO QUE TIRA ITEM (cancelar item da mesa, editar o
 * pedido, cortesia de item): se o desconto que ja esta na conta ficaria maior
 * que os itens que sobram, recusa - com ou sem motivo. O excesso comeria o
 * servico, a taxa de entrega e o acrescimo em silencio. O caixa diminui o
 * desconto primeiro.
 *
 * So morde quando os itens DIMINUEM (`itemsBefore`): recalcular uma conta que
 * nao perdeu item (pagamento, envio de rodada nova) nunca e bloqueado por um
 * estado que ja existia.
 */
export function assertDiscountWithinItems(
  discountCents: number,
  itemsAfter: number,
  itemsBefore: number,
) {
  if (itemsAfter < itemsBefore && discountCents > itemsAfter) {
    throw new BadRequestException({
      statusCode: 400,
      code: 'DISCOUNT_OVER_ITEMS',
      message:
        'O desconto ficaria maior que os itens. Diminua o desconto no caixa antes de tirar o item.',
    });
  }
}
