import {
  KitchenTicketStatus,
  OrderItemStatus,
  Prisma,
  StockMovementType,
} from '@prisma/client';

/**
 * DEVOLUCAO AO ESTOQUE DOS ITENS DE UM PEDIDO CANCELADO ANTES DO PREPARO.
 *
 * POR QUE ISTO E UMA FUNCAO, E NAO SO UM METODO DE `StockService`.
 *
 * Quem precisa devolver e o CAN do parceiro, dentro da transacao do polling
 * (`IntegrationSyncService.linkChannelOrders`, funcao exportada sem DI). O
 * mesmo desenho de `cancelDeliveryWithin`: a funcao opera so sobre o `tx`
 * que o chamador ja tem, `StockService.releaseOrderItems` delega, e existe
 * UMA implementacao.
 *
 * O QUE E "DEVOLVER".
 *
 * A baixa de venda (`consumeOrderItems`) gravou, por item, um movimento
 * `SALE_CONSUMPTION` por ingrediente com `referenceType: 'ORDER_ITEM'` e
 * `referenceId: <item>`. Esse movimento e a foto congelada do que saiu —
 * receita e custo daquele momento. A devolucao e o INVERSO dele, linha a
 * linha: nunca a receita viva de agora, que pode ter mudado.
 *
 * O tipo e `ADJUSTMENT` com motivo explicito. O enum nao tem "estorno de
 * venda": `MANUAL_IN` e gesto humano, `PURCHASE` e compra, e um
 * `SALE_CONSUMPTION` positivo INFLARIA o CMV (os relatorios somam
 * `totalCostCents` desse tipo sem olhar o sinal). O ajuste com
 * `referenceType: 'ORDER_ITEM_RELEASE'` e o que deixa o razao legivel e a
 * devolucao rastreavel ate o item.
 *
 * IDEMPOTENTE POR CONSTRUCAO: a chave unica de `StockMovement` e
 * (ingrediente, tipo, referenceType, referenceId). A segunda chamada encontra
 * o ajuste ja gravado e nao devolve de novo. `stockConsumedAt` NAO e limpo:
 * ele e a verdade de que a baixa aconteceu, e o ajuste e a verdade de que
 * foi devolvida — apagar a primeira para registrar a segunda reescreveria o
 * passado.
 *
 * PEDIDO EM PREPARO NAO DEVOLVE. Ingrediente que ja virou prato e
 * desperdicio, nao estoque: devolver inventaria saldo que nao existe na
 * prateleira. A recusa e por PEDIDO (qualquer item comecado trava o lote),
 * porque a cozinha nao separa "o que ja foi para a chapa" por item depois.
 */

export const ORDER_ITEM_RELEASE_REFERENCE = 'ORDER_ITEM_RELEASE';

export type ReleaseOrderItemsScope = {
  tenantId: string;
  branchId: string;
  orderId: string;
  /**
   * Quem mandou devolver — vai para `StockMovement.createdBy`. Ausente ou nulo
   * quando nao ha humano do nosso lado (o CAN do parceiro). Ate 02/09/2026 o
   * cancelamento pelo painel gravava `null` mesmo tendo `user.sub` em maos: a
   * auditoria `order.cancelled` sabia quem foi, o razao de estoque nao.
   */
  actorId?: string | null;
};

export type ReleasedStockLine = {
  orderItemId: string;
  ingredientId: string;
  quantity: number;
  movementId: string;
};

export type ReleaseOrderItemsOutcome =
  /** Nada foi para a chapa: o que tinha baixa foi devolvido (ou ja estava). */
  | {
      outcome: 'RELEASED';
      lines: ReleasedStockLine[];
      /** Itens cuja devolucao JA existia — a chamada repetida nao dobra. */
      alreadyReleased: string[];
    }
  /** Nenhum item do lote tinha baixa registrada (pre-pago sem efeito, etc.). */
  | { outcome: 'NOTHING_TO_RELEASE' }
  /** Algum item comecou o preparo: desperdicio, nao estoque. */
  | { outcome: 'PREPARATION_STARTED'; startedItemIds: string[] };

/**
 * Itens do pedido que COMECARAM o preparo.
 *
 * Le o status E os carimbos de tempo. Os carimbos importam porque o
 * cancelamento local (`cancelAccepted`) e o CAN do parceiro marcam o item
 * CANCELLED antes de a devolucao rodar — o status ja nao diz mais se a chapa
 * foi acesa, mas `startedAt`/`readyAt`/`deliveredAt` sobrevivem.
 *
 * A comanda (`KitchenTicket`) so conta quando chegou a READY/DELIVERED. Neste
 * repositorio TODA comanda nasce `IN_PREPARATION` com `startedAt` (o envio
 * auto-inicia o preparo: `orders.service.ts`, `integration-sync.service.ts`
 * e `channel-order-review.service.ts` criam assim), entao "comanda em
 * preparo" nao e evidencia de que alguem tocou no ingrediente — o ITEM e a
 * evidencia. E repare no alcance real disto: `OrdersService.send` grava o
 * item de cozinha IN_PREPARATION com `startedAt` no proprio envio (e o
 * balcao de `DirectOrderService` nasce IN_PREPARATION/DELIVERED), entao um
 * pedido enviado por esses caminhos nunca chega a esta devolucao — a guarda
 * de status de `OrdersService.cancel` o barra antes. Quem chega sao itens
 * SENT: os materializados de canal (`channel-order-materializer.ts`, sem
 * vinculo com o parceiro) e fluxos futuros em que o KDS e quem da o start.
 */
export async function preparationStartedItemIds(
  tx: Prisma.TransactionClient,
  scope: ReleaseOrderItemsScope,
): Promise<string[]> {
  const started = await tx.orderItem.findMany({
    where: {
      orderId: scope.orderId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      OR: [
        {
          status: {
            in: [
              OrderItemStatus.IN_PREPARATION,
              OrderItemStatus.READY,
              OrderItemStatus.DELIVERED,
            ],
          },
        },
        { startedAt: { not: null } },
        { readyAt: { not: null } },
        { deliveredAt: { not: null } },
      ],
    },
    select: { id: true },
  });
  const ids = started.map((item) => item.id);
  if (ids.length > 0) return ids;

  const progressedTickets = await tx.kitchenTicket.findMany({
    where: {
      orderId: scope.orderId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      OR: [
        {
          status: {
            in: [KitchenTicketStatus.READY, KitchenTicketStatus.DELIVERED],
          },
        },
        { readyAt: { not: null } },
        { deliveredAt: { not: null } },
      ],
    },
    select: { items: { select: { orderItemId: true } } },
  });
  return [
    ...new Set(
      progressedTickets.flatMap((ticket) =>
        ticket.items.map((item) => item.orderItemId),
      ),
    ),
  ];
}

export async function releaseOrderItemsWithin(
  tx: Prisma.TransactionClient,
  scope: ReleaseOrderItemsScope,
  orderItemIds: readonly string[],
  reason: string,
): Promise<ReleaseOrderItemsOutcome> {
  const ids = [...new Set(orderItemIds)];
  if (ids.length === 0) return { outcome: 'NOTHING_TO_RELEASE' };

  const startedItemIds = await preparationStartedItemIds(tx, scope);
  if (startedItemIds.length > 0) {
    return { outcome: 'PREPARATION_STARTED', startedItemIds };
  }

  return releaseConsumedOrderItemsWithin(tx, scope, ids, reason);
}

/**
 * O NUCLEO DA DEVOLUCAO, SEM A GUARDA DE PREPARO DO PEDIDO INTEIRO.
 *
 * `releaseOrderItemsWithin` pergunta "o pedido comecou?" olhando TODOS os itens,
 * porque cancela o pedido inteiro. A edicao de pedido (`order-amend.service.ts`)
 * retira itens UM A UM e ja decidiu, item por item, quais ainda nao viraram
 * prato (nem READY, nem DELIVERED): so esses chegam aqui. Mesma escrita, mesma
 * idempotencia pela chave do ajuste.
 */
export async function releaseConsumedOrderItemsWithin(
  tx: Prisma.TransactionClient,
  scope: ReleaseOrderItemsScope,
  orderItemIds: readonly string[],
  reason: string,
): Promise<ReleaseOrderItemsOutcome> {
  const ids = [...new Set(orderItemIds)];
  if (ids.length === 0) return { outcome: 'NOTHING_TO_RELEASE' };

  const consumedItems = await tx.orderItem.findMany({
    where: {
      id: { in: ids },
      orderId: scope.orderId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      stockConsumedAt: { not: null },
    },
    select: { id: true },
  });
  if (consumedItems.length === 0) return { outcome: 'NOTHING_TO_RELEASE' };

  const lines: ReleasedStockLine[] = [];
  const alreadyReleased: string[] = [];

  for (const item of consumedItems) {
    const consumed = await tx.stockMovement.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        type: StockMovementType.SALE_CONSUMPTION,
        referenceType: 'ORDER_ITEM',
        referenceId: item.id,
      },
      select: {
        ingredientId: true,
        quantity: true,
        unitCostCents: true,
        totalCostCents: true,
      },
    });
    let itemAlreadyReleased = false;
    for (const movement of consumed) {
      const existing = await tx.stockMovement.findFirst({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          ingredientId: movement.ingredientId,
          type: StockMovementType.ADJUSTMENT,
          referenceType: ORDER_ITEM_RELEASE_REFERENCE,
          referenceId: item.id,
        },
        select: { id: true },
      });
      if (existing) {
        itemAlreadyReleased = true;
        continue;
      }
      // A baixa grava quantidade NEGATIVA; a devolucao e o modulo dela.
      const quantity = new Prisma.Decimal(movement.quantity).abs();
      const incremented = await tx.ingredient.updateMany({
        where: {
          id: movement.ingredientId,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        data: { currentStock: { increment: quantity } },
      });
      // Ingrediente que sumiu (ou de outra filial) nao ganha saldo fantasma.
      if (incremented.count !== 1) continue;
      const created = await tx.stockMovement.create({
        data: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          ingredientId: movement.ingredientId,
          type: StockMovementType.ADJUSTMENT,
          quantity,
          unitCostCents: movement.unitCostCents,
          totalCostCents: movement.totalCostCents,
          reason,
          referenceType: ORDER_ITEM_RELEASE_REFERENCE,
          referenceId: item.id,
          createdBy: scope.actorId ?? null,
        },
        select: { id: true },
      });
      lines.push({
        orderItemId: item.id,
        ingredientId: movement.ingredientId,
        quantity: Number(quantity),
        movementId: created.id,
      });
    }
    if (itemAlreadyReleased) alreadyReleased.push(item.id);
  }

  return { outcome: 'RELEASED', lines, alreadyReleased };
}
