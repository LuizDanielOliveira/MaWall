import type { Order, OrderOrigin, PublicOrderTicket } from "../../lib/api";
import type { OrderGroupKey } from "./orders-next-action";
import type { QueueCounts } from "./orders-queue";

/**
 * O PEDIDO DO LINK QUE AINDA ESPERA ACEITE, NA MESMA FILA (Onda 2).
 *
 * O ticket do link (`PublicOrderTicket`) so vira `Order` no aceite. Ate la ele
 * morava numa caixa propria acima da fila, fora de grupo, de numero de aba,
 * do ponto de atencao, da faixa de origem e da busca. Aqui mora a conta pura
 * que o poe na fila: quais tickets o recorte mostra, onde cada um entra no
 * grupo, e quanto ele soma nos numeros. Quem desenha e `TicketRow`; quem
 * decide (aceitar, recusar) e a coluna da acao, nunca a linha.
 *
 * O id da linha leva prefixo (`ticket:<id>`): o paginador, o FLIP e a saida
 * contam linhas por id, e um ticket nunca pode colidir com um pedido.
 */
export const TICKET_ROW_PREFIX = "ticket:";

export type QueueTicket = {
  /** Id da LINHA (`ticket:<id>`), nunca o do ticket. */
  id: string;
  ticket: PublicOrderTicket;
  /** Veio da fila de AGENDADOS do servidor (`queue=scheduled`). */
  scheduled: boolean;
};

export type QueueRow =
  | { kind: "order"; id: string; order: Order }
  | { kind: "ticket"; id: string; entry: QueueTicket };

/**
 * A resposta da caixa e a fila INTEIRA ate 100 (`take: 100` no servidor).
 * Com 100 ou mais, o que chegou pode nao ser tudo: sem numero.
 */
export const TICKET_PAGE_LIMIT = 100;

export function ticketRowId(ticketId: string) {
  return `${TICKET_ROW_PREFIX}${ticketId}`;
}

export type TicketScope = {
  /** Faixa de origem da Central (`ALL`, `IFOOD`, `PUBLIC_LINK`, `INTERNAL`). */
  origin: "ALL" | OrderOrigin;
  /** Busca ja aparada. A busca do servidor nao alcanca ticket: filtra aqui. */
  search: string;
  /** Atalho de tela ativo: os atalhos sao recortes de `Order`. */
  chip: string | null;
  /** Lente de marca: so o ticket desta marca (ou da loja principal). */
  brandMatches?: (brandId: string | null) => boolean;
};

/** O ticket aparece neste recorte? */
export function ticketInScope(ticket: PublicOrderTicket, scope: TicketScope) {
  if (scope.chip) return false;
  if (scope.origin !== "ALL" && scope.origin !== "PUBLIC_LINK") return false;
  if (scope.brandMatches && !scope.brandMatches(ticket.brandId ?? null)) {
    return false;
  }
  const needle = scope.search.trim().toLowerCase();
  if (!needle) return true;
  const haystack = [
    ticket.customerName,
    ticket.customerPhone,
    ticket.brandName ?? "",
    ...ticket.itemsSnapshot.map((line) => line.name),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

/** Os tickets do recorte, como linhas da fila (o mais antigo primeiro). */
export function queueTicketsOf(input: {
  now: readonly PublicOrderTicket[];
  scheduled: readonly PublicOrderTicket[];
  scope: TicketScope;
}): QueueTicket[] {
  const rows: QueueTicket[] = [];
  for (const ticket of input.now) {
    if (ticketInScope(ticket, input.scope)) {
      rows.push({ id: ticketRowId(ticket.id), ticket, scheduled: false });
    }
  }
  for (const ticket of input.scheduled) {
    if (ticketInScope(ticket, input.scope)) {
      rows.push({ id: ticketRowId(ticket.id), ticket, scheduled: true });
    }
  }
  return rows;
}

function ms(value: string | null | undefined): number | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

type ListGroup = {
  key: OrderGroupKey;
  orders: Order[];
  total: number;
  deadline?: string | null;
};

/**
 * OS TICKETS ENTRAM NOS GRUPOS QUE A TABELA MANDA (`ticketNextAction`):
 * o de agora em "Precisa de voce", o agendado em "Agendados".
 *
 * A ORDEM E A DO GRUPO. Em "Precisa de voce" o prazo de dinheiro vem antes
 * (aceite do iFood, disputa, cancelamento do cliente; ja ordenados pelo
 * agrupador), e depois todo o resto pela chegada mais antiga, ticket ou nao:
 * o ticket nao tem prazo publicado, so um cliente esperando. Em Agendados, a
 * hora marcada mais proxima primeiro.
 *
 * O total do grupo soma os tickets: eles sao a fila inteira (ate 100).
 * Puro: nunca altera o grupo de entrada.
 */
export function withTicketRows<G extends ListGroup>(
  groups: readonly G[],
  tickets: readonly QueueTicket[],
  input: {
    hasDeadline: (order: Order) => boolean;
    arrivalOf: (order: Order) => number;
    scheduledAtOf: (order: Order) => number | null;
  },
): Array<G & { rows: QueueRow[] }> {
  const nowTickets = tickets.filter((entry) => !entry.scheduled);
  const scheduledTickets = tickets.filter((entry) => entry.scheduled);
  const asRow = (order: Order): QueueRow => ({
    kind: "order",
    id: order.id,
    order,
  });
  const ticketRow = (entry: QueueTicket): QueueRow => ({
    kind: "ticket",
    id: entry.id,
    entry,
  });

  const result: Array<G & { rows: QueueRow[] }> = groups.map((group) => ({
    ...group,
    rows: group.orders.map(asRow),
  }));
  const ensure = (key: OrderGroupKey) => {
    let group = result.find((item) => item.key === key);
    if (!group) {
      group = {
        key,
        orders: [],
        total: 0,
        deadline: null,
        rows: [],
      } as unknown as G & { rows: QueueRow[] };
      result.push(group);
    }
    return group;
  };

  if (nowTickets.length > 0) {
    const group = ensure("decidir");
    const urgent = group.orders.filter(input.hasDeadline);
    const rest = group.orders.filter((order) => !input.hasDeadline(order));
    const timed: Array<{ at: number; row: QueueRow }> = [
      ...rest.map((order) => ({ at: input.arrivalOf(order), row: asRow(order) })),
      // O agendado promovido entra pela HORA MARCADA, nao pela criacao
      // (que pode ser de dias atras e o poria no topo da fila).
      ...nowTickets.map((entry) => ({
        at: ms(entry.ticket.scheduledFor) ?? ms(entry.ticket.createdAt) ?? 0,
        row: ticketRow(entry),
      })),
    ];
    timed.sort((a, b) => a.at - b.at);
    group.rows = [...urgent.map(asRow), ...timed.map((item) => item.row)];
    group.total += nowTickets.length;
  }

  if (scheduledTickets.length > 0) {
    const group = ensure("agendados");
    const LATE = Number.MAX_SAFE_INTEGER;
    const timed: Array<{ at: number; row: QueueRow }> = [
      ...group.orders.map((order) => ({
        at: input.scheduledAtOf(order) ?? LATE,
        row: asRow(order),
      })),
      ...scheduledTickets.map((entry) => ({
        at: ms(entry.ticket.scheduledFor) ?? LATE,
        row: ticketRow(entry),
      })),
    ];
    timed.sort((a, b) => a.at - b.at);
    group.rows = timed.map((item) => item.row);
    group.total += scheduledTickets.length;
  }

  return result;
}

/**
 * Quantos tickets o recorte soma nos numeros, ou `null` quando a tela nao
 * pode afirmar.
 *
 * - Sem permissao de revisar: 0 (a fila nao e desta pessoa; nenhuma consulta).
 * - Recorte que nao mostra ticket (outra origem, atalho): 0.
 * - Leitura sem autoridade (carregando, falha, dado velho) ou a fila cheia
 *   (100 ou mais, o servidor pode ter cortado): `null`, sem numero.
 */
export function ticketCountOf(input: {
  canReview: boolean;
  shown: boolean;
  authorityKnown: boolean;
  /** Quantos chegaram do servidor, antes de qualquer recorte. */
  received: number;
  /** Quantos sobraram no recorte. */
  inScope: number;
}): number | null {
  if (!input.canReview || !input.shown) return 0;
  if (!input.authorityKnown) return null;
  if (input.received >= TICKET_PAGE_LIMIT) return null;
  return input.inScope;
}

/** O numero das abas com os tickets: exato, ou nenhum. */
export function withTicketCounts(
  counts: QueueCounts,
  tickets: { now: number | null; scheduled: number | null },
): QueueCounts {
  const add = (base: number | null, extra: number | null) =>
    base === null || extra === null ? null : base + extra;
  return {
    agora: add(counts.agora, tickets.now),
    agendados: add(counts.agendados, tickets.scheduled),
    concluidos: counts.concluidos,
  };
}
