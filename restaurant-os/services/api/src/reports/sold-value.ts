import { OrderChannel, OrderStatus } from '@prisma/client';

/**
 * A REGRA DE VENDA DOS RELATORIOS QUE CORTAM PELA CRIACAO DO PEDIDO.
 *
 * Mora aqui, e nao dentro de `ReportsService.channels`, porque desde a rota
 * `GET /reports/sales-pace` (app do dono, 20/11/2026) sao DOIS relatorios que
 * precisam dizer o mesmo numero: o total do dia em "Hoje" (que vem de
 * `channels`) e a soma da curva por hora (que vem de `sales-pace`). Duas copias
 * da regra divergiriam na primeira correcao feita so numa delas, e o dono veria
 * a curva fechar num valor e o cartao de cima em outro.
 *
 * Funcoes puras: nada de banco aqui. Quem le os pedidos e o servico, com o
 * filtro de tenant, filial, janela e marca dele.
 */

/**
 * Rascunho ainda nao foi vendido (e o garcom montando ou o iFood esperando o
 * aceite) e cancelado nao virou dinheiro. Exportado como lista para quem pode
 * deixar o banco filtrar (`sales-pace`); `channels` le os cancelados de
 * proposito, para contar a taxa de recusa, e filtra em memoria com
 * `isSoldOrder`.
 */
export const NOT_SOLD_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.DRAFT,
  OrderStatus.CANCELLED,
];

export function isSoldOrder(order: { status: OrderStatus }): boolean {
  return !NOT_SOLD_ORDER_STATUSES.includes(order.status);
}

/** O minimo que `soldValueCents` le do pedido. */
export type SoldValueOrder = {
  channel: OrderChannel;
  totalCents: number;
  items: ReadonlyArray<{
    quantity: number;
    unitPriceCents: number;
    cancelledAt: Date | null;
  }>;
};

/** O `select` do Prisma que basta para `isSoldOrder` e `soldValueCents`. */
export const SOLD_VALUE_ORDER_SELECT = {
  channel: true,
  status: true,
  totalCents: true,
  items: {
    select: { quantity: true, unitPriceCents: true, cancelledAt: true },
  },
} as const;

/**
 * Pedido de mesa nao grava total: o valor dele esta nos itens. Sem isto, o
 * salao entrava na contagem e nao no dinheiro. So na mesa: fora dela, total
 * zero e verdade (cupom de 100%, recompensa do clube).
 */
export function soldValueCents(order: SoldValueOrder): number {
  return order.channel === OrderChannel.DINE_IN && !order.totalCents
    ? order.items
        .filter((item) => !item.cancelledAt)
        .reduce((sum, item) => sum + item.quantity * item.unitPriceCents, 0)
    : order.totalCents;
}

/**
 * O recorte de marca dos relatorios que nascem do pedido: `none` e a loja
 * principal (pedido sem marca); ausente e a casa inteira (nenhum filtro).
 */
export function soldOrderBrandWhere(brandId: string | undefined) {
  return brandId ? { brandId: brandId === 'none' ? null : brandId } : {};
}
