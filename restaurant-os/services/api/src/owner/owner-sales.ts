import { OrderStatus } from '@prisma/client';
import {
  isSoldOrder,
  soldValueCents,
  type SoldValueOrder,
} from '../reports/sold-value';
import type { OwnerHome } from './owner.types';
import {
  hourBucketsOf,
  lastWeekLabel,
  localHourOf,
  sameLocalTimeOn,
  type StoreDay,
} from './owner-time';

/**
 * "VENDIDO HOJE" COM A REGRA DOS RELATORIOS, SEM CARREGAR O PEDIDO INTEIRO.
 *
 * A regra e a de `reports/sold-value.ts` (a mesma de `channels` e de
 * `salesPace`): conta o pedido criado no dia da loja, fora rascunho e
 * cancelado; a mesa sem total vale pelos itens nao cancelados. A diferenca e
 * so o custo: o pedido chega aqui com `status`, `channel`, `totalCents` e
 * `createdAt`, e os itens vem SO para a mesa sem total (quem le e o servico).
 *
 * Funcoes puras: o servico le o banco e passa as linhas.
 */

export type LeanOrder = {
  id: string;
  createdAt: Date;
  status: OrderStatus;
  channel: SoldValueOrder['channel'];
  totalCents: number;
};

export type LeanItem = {
  orderId: string;
  quantity: number;
  unitPriceCents: number;
  cancelledAt: Date | null;
};

/** A mesa sem total precisa dos itens; o resto nao. */
export function needsItems(order: LeanOrder): boolean {
  return isSoldOrder(order) && order.channel === 'DINE_IN' && !order.totalCents;
}

export type Sale = { at: Date; cents: number };

/** As vendas (pedido vendido e o valor dele) e os cancelados, por dia. */
export function salesOf(
  orders: readonly LeanOrder[],
  items: readonly LeanItem[],
): { sales: Array<Sale & { id: string }>; cancelled: LeanOrder[] } {
  const itemsBy = new Map<string, LeanItem[]>();
  for (const item of items) {
    const list = itemsBy.get(item.orderId) ?? [];
    list.push(item);
    itemsBy.set(item.orderId, list);
  }
  const sales: Array<Sale & { id: string }> = [];
  const cancelled: LeanOrder[] = [];
  for (const order of orders) {
    if (order.status === OrderStatus.CANCELLED) {
      cancelled.push(order);
      continue;
    }
    if (!isSoldOrder(order)) continue;
    sales.push({
      id: order.id,
      at: order.createdAt,
      cents: soldValueCents({
        channel: order.channel,
        totalCents: order.totalCents,
        items: itemsBy.get(order.id) ?? [],
      }),
    });
  }
  return { sales, cancelled };
}

const inDay = (at: Date, day: StoreDay) => at >= day.start && at < day.end;

/**
 * O bloco `sales` do inicio: total, pedidos, ticket, cancelados, a comparacao
 * com o mesmo dia da semana passada (ate agora e o dia inteiro) e as horas de
 * hoje. As horas vao da hora da PRIMEIRA venda (de hoje ou do dia comparado)
 * ate a hora de agora, como a curva de `salesPace`.
 */
export function salesBlock(input: {
  now: Date;
  timeZone: string;
  today: StoreDay;
  lastWeek: StoreDay;
  sales: ReadonlyArray<Sale>;
  cancelledToday: number;
}): OwnerHome['sales'] {
  const { now, timeZone, today, lastWeek } = input;
  const todaySales = input.sales.filter((sale) => inDay(sale.at, today));
  const lastWeekSales = input.sales.filter((sale) => inDay(sale.at, lastWeek));
  const revenueCents = todaySales.reduce((sum, sale) => sum + sale.cents, 0);
  const orders = todaySales.length;

  const hours = hourBucketsOf(today, timeZone);
  const previous = hourBucketsOf(lastWeek, timeZone);
  for (const sale of todaySales) fill(hours, sale);
  for (const sale of lastWeekSales) fill(previous, sale);
  const hourOfNow = localHourOf(now, timeZone);
  const soldHours = [...hours, ...previous]
    .filter((bucket) => bucket.orders > 0)
    .map((bucket) => bucket.hour);
  const lastHour = Math.max(
    hourOfNow,
    ...hours.filter((bucket) => bucket.orders > 0).map((bucket) => bucket.hour),
  );
  const firstHour = Math.min(hourOfNow, ...soldHours);

  const cut = sameLocalTimeOn(now, today.start, lastWeek);
  const untilNowCents = lastWeekSales
    .filter((sale) => sale.at <= cut)
    .reduce((sum, sale) => sum + sale.cents, 0);
  const totalCents = lastWeekSales.reduce((sum, sale) => sum + sale.cents, 0);

  return {
    revenueCents,
    orders,
    avgTicketCents: orders > 0 ? Math.round(revenueCents / orders) : 0,
    cancelled: input.cancelledToday,
    // Sem nenhuma venda no dia comparado nao ha com o que comparar: dizer
    // "R$ 0 sexta passada" afirmaria um dia vazio que pode ser loja fechada.
    compare:
      lastWeekSales.length > 0
        ? { label: lastWeekLabel(today.key), untilNowCents, totalCents }
        : null,
    hours: hours
      .filter((bucket) => bucket.hour >= firstHour && bucket.hour <= lastHour)
      .map((bucket) => ({
        h: bucket.start.toISOString(),
        cents: bucket.cents,
        orders: bucket.orders,
      })),
  };
}

function fill(buckets: ReturnType<typeof hourBucketsOf>, sale: Sale): void {
  const time = sale.at.getTime();
  const bucket = buckets.find(
    (item) => time >= item.start.getTime() && time < item.end.getTime(),
  );
  if (!bucket) return;
  bucket.cents += sale.cents;
  bucket.orders += 1;
}

/** O total e os pedidos de um dia inteiro. */
export function dayTotal(sales: ReadonlyArray<Sale>, day: StoreDay) {
  const inside = sales.filter((sale) => inDay(sale.at, day));
  return {
    cents: inside.reduce((sum, sale) => sum + sale.cents, 0),
    orders: inside.length,
  };
}
