/** O minimo de um pedido que a regra de "pronto" le. */
export type ReadyToServeOrder = {
  readonly status: string;
  readonly items?: ReadonlyArray<{ readonly status: string }> | null;
  readonly kitchenTickets?: ReadonlyArray<{ readonly status: string }> | null;
};

/** O minimo de uma mesa que a regra de "pronto" le. */
export type ReadyToServeTable = {
  readonly sessions?: ReadonlyArray<{
    readonly status: string;
    readonly orders?: ReadonlyArray<ReadyToServeOrder> | null;
  }> | null;
};

/** O pedido tem prato pronto esperando entrega? */
export function orderHasReadyToServe(
  order: ReadyToServeOrder | null | undefined,
): boolean;

/** Algum destes pedidos tem prato pronto esperando entrega? */
export function ordersHaveReadyToServe(
  orders: ReadonlyArray<ReadyToServeOrder> | null | undefined,
): boolean;

/** A mesa tem prato pronto esperando entrega, na sessao aberta? */
export function tableHasReadyToServe(
  table: ReadyToServeTable | null | undefined,
): boolean;
