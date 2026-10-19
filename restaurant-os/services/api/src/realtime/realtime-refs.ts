/**
 * O SOCKET AVISA O QUE MUDOU; O CONTEUDO VEM DA API.
 *
 * Ate 19/10/2026 cada envio de pedido saia pelo tempo real com o pedido
 * INTEIRO do `findOne` (itens, produtos, comandas, a conta da mesa com todas as
 * linhas, os ultimos eventos da sessao) — e saia seis vezes: `order.sent`,
 * `kitchen.queue_updated`, `bar.queue_updated`, `order.updated`, `bill.updated`
 * e `table.updated`. Medido localmente com 12 mesas e 3 itens por pedido:
 * cada celular de garcom recebia 2,5 MB e cada tela da cozinha 2,9 MB, sem
 * compressao, e o tamanho crescia com a conta da mesa.
 *
 * Nenhum cliente le esse conteudo. O painel (`realtime-query-router.ts`) usa
 * so o NOME do evento para invalidar as consultas certas, e as consultas
 * releem pela API, com as permissoes da rota. Mandar o pedido inteiro so
 * custava rede, serializacao no servidor e `JSON.parse` em cada aparelho — e
 * espalhava telefone do cliente e pagamentos para toda sala com `order.view`.
 *
 * A referencia mantem a CHAVE (`order`, `bill`) e os campos que identificam o
 * objeto, para quem um dia quiser filtrar o evento sem ir a API.
 */
export type OrderRealtimeRef = {
  id: string;
  code: string | null;
  status: string;
  origin: string | null;
  channel: string | null;
  tableSessionId: string | null;
  updatedAt: Date | string | null;
};

export type BillRealtimeRef = {
  id: string;
  status: string;
  tableSessionId: string | null;
  totalCents: number;
  paidCents: number;
  updatedAt: Date | string | null;
};

export function orderRealtimeRef(order: {
  id: string;
  code?: string | null;
  status: string;
  origin?: string | null;
  channel?: string | null;
  tableSessionId?: string | null;
  updatedAt?: Date | string | null;
}): OrderRealtimeRef {
  return {
    id: order.id,
    code: order.code ?? null,
    status: order.status,
    origin: order.origin ?? null,
    channel: order.channel ?? null,
    tableSessionId: order.tableSessionId ?? null,
    updatedAt: order.updatedAt ?? null,
  };
}

export function billRealtimeRef(
  bill:
    | {
        id: string;
        status: string;
        tableSessionId?: string | null;
        totalCents: number;
        paidCents: number;
        updatedAt?: Date | string | null;
      }
    | null
    | undefined,
): BillRealtimeRef | null {
  if (!bill) return null;
  return {
    id: bill.id,
    status: bill.status,
    tableSessionId: bill.tableSessionId ?? null,
    totalCents: bill.totalCents,
    paidCents: bill.paidCents,
    updatedAt: bill.updatedAt ?? null,
  };
}

/**
 * Mesmo principio para a sessao da mesa. O `findOne` da sessao traz a conta
 * com todas as linhas e cada pedido com seus itens: medido localmente, cada
 * `table_session.closed` saia com 38 KB para todo aparelho com `table.view`.
 */
export type SessionRealtimeRef = {
  id: string;
  tableId: string;
  status: string;
  closedAt: Date | string | null;
  updatedAt: Date | string | null;
};

export function sessionRealtimeRef(session: {
  id: string;
  tableId: string;
  status: string;
  closedAt?: Date | string | null;
  updatedAt?: Date | string | null;
}): SessionRealtimeRef {
  return {
    id: session.id,
    tableId: session.tableId,
    status: session.status,
    closedAt: session.closedAt ?? null,
    updatedAt: session.updatedAt ?? null,
  };
}

/**
 * E para a comanda de cozinha e bar: os eventos `*.ticket.*` vao para a sala
 * da filial, e o ticket inteiro levava itens, produtos e o nome do cliente.
 */
export type TicketRealtimeRef = {
  id: string;
  orderId: string;
  kitchenStationId: string;
  status: string;
  priority: number;
  updatedAt: Date | string | null;
};

export function ticketRealtimeRef(ticket: {
  id: string;
  orderId: string;
  kitchenStationId: string;
  status: string;
  priority: number;
  updatedAt?: Date | string | null;
}): TicketRealtimeRef {
  return {
    id: ticket.id,
    orderId: ticket.orderId,
    kitchenStationId: ticket.kitchenStationId,
    status: ticket.status,
    priority: ticket.priority,
    updatedAt: ticket.updatedAt ?? null,
  };
}
