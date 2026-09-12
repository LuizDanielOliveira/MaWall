import type {
  Order,
  OrderOrigin,
  OrderStatus,
  OrdersSummary,
  OrdersSummaryQuery,
} from "../../lib/api";
import type { OrdersListGroup } from "./OrdersList";
import {
  orderDisputeOf,
  orderGroup,
  type OrderGroupKey,
} from "./orders-next-action";
import {
  channelAcceptanceDeadlineMs,
  getOrderScheduledStart,
  isOrderLate,
} from "./orders.utils";

/**
 * O NUMERO DO CABECALHO DESCREVE O QUE O OPERADOR ESTA VENDO — ou nao existe.
 *
 * O total de cada grupo ("4 de 9") passou a vir do AGREGADO do servidor, para
 * que um rascunho com prazo de 8 minutos na pagina 2 fosse anunciado. So que o
 * agregado era pedido SEM os filtros da tela: `/orders/summary` recebia apenas
 * o periodo. Com "iFood" marcado na faixa de origem, ou uma busca digitada, o
 * cabecalho exibia o numero do dia INTEIRO ao lado de uma lista recortada — um
 * "3 de 47" em que nem o 47 nem a diferenca existiam para aquele recorte.
 *
 * Mentir no numero e pior que nao ter numero: o operador fecha a Central
 * achando que ha 44 pedidos que ele nao viu.
 *
 * Este modulo escreve a regra UMA vez, e em duas metades:
 *
 *  1. `summaryScopeOf` — quais filtros o agregado consegue receber, e se o
 *     recorte da lista cabe INTEIRO neles.
 *  2. `groupHeaderTotal` — o numero que o cabecalho pode dizer: o agregado
 *     quando ele descreve o mesmo recorte; o que esta na tela quando nao.
 *
 * Puro de proposito: e avaliado em teste sem montar React e sem cliente HTTP.
 */

/** O recorte que o operador montou na barra de comando. */
export type OrdersScope = {
  /** `"ALL"` = sem filtro. */
  status: OrderStatus | "ALL";
  /** `"ALL"` = sem filtro. */
  origin: OrderOrigin | "ALL";
  /** `"ALL"` = sem filtro. */
  tableId: string;
  /** Texto da busca, ja aparado. */
  search: string;
  lateOnly: boolean;
  /** Chip de acao ativo (recorte feito NA TELA, sem ida ao servidor). */
  chip: string | null;
};

export type OrdersSummaryScope = {
  /**
   * O que acrescentar ao periodo na chamada de `/orders/summary`.
   *
   * So entra o que o DTO do resumo aceita hoje (`status`, `origin`,
   * `lateOnly`). `search` e `tableId` nao existem la — e por isso eles
   * derrubam `coversList` em vez de serem ignorados em silencio.
   */
  query: Pick<OrdersSummaryQuery, "status" | "origin" | "lateOnly">;
  /**
   * O agregado desse `query` descreve EXATAMENTE a lista que o operador ve?
   *
   * `false` quando algum recorte nao viaja para o servidor (busca, mesa) ou
   * mora so na tela (o chip). Ai o cabecalho nao pode usar o agregado.
   */
  coversList: boolean;
};

export function summaryScopeOf(scope: OrdersScope): OrdersSummaryScope {
  const query: OrdersSummaryScope["query"] = {};
  if (scope.status !== "ALL") query.status = scope.status;
  if (scope.origin !== "ALL") query.origin = scope.origin;
  if (scope.lateOnly) query.lateOnly = true;

  const coversList =
    scope.search.trim() === "" && scope.tableId === "ALL" && !scope.chip;

  return { query, coversList };
}

/**
 * O TOTAL que o cabecalho do grupo pode dizer.
 *
 * `aggregate` e o numero do servidor para aquele grupo (soma dos status que
 * caem nele), ou `null` quando o resumo ainda nao respondeu. `pageCount` e
 * quantos pedidos daquele grupo a tela REALMENTE tem em maos.
 *
 * Regras, nesta ordem:
 *  - recorte que o agregado nao descreve  -> o que esta na tela;
 *  - sem agregado                         -> o que esta na tela;
 *  - agregado MENOR que a pagina          -> o que esta na tela. Acontece de
 *    verdade: o grupo "Pronto para sair" recebe tambem o iFood de entrega que
 *    o passe antigo gravou como DELIVERED, e esse pedido nao esta no `READY`
 *    do agregado. Dizer menos do que se mostra e a mesma mentira ao contrario.
 */
export function groupHeaderTotal(input: {
  pageCount: number;
  aggregate: number | null;
  coversList: boolean;
}): number {
  if (!input.coversList) return input.pageCount;
  if (input.aggregate === null) return input.pageCount;
  return Math.max(input.pageCount, input.aggregate);
}

export type BuildOrdersGroupsInput = {
  /** A pagina de 30, ja com os filtros do operador. */
  orders: Order[];
  /** O recorte proprio de PRONTO, para a comanda pronta da pagina 2. */
  readyOrders: Order[];
  /** Chip de acao ativo: recorta NA TELA. */
  chip: string | null;
  /** Agora, em ms. */
  now: number;
  disputeDeadlineByOrderId: ReadonlyMap<string, string | null>;
  /** Agregado do servidor JA no recorte da lista, ou `undefined`. */
  summary: Pick<OrdersSummary, "byStatus"> | undefined;
  /** O agregado descreve o mesmo recorte que a lista? */
  coversList: boolean;
};

/**
 * A UNIAO DAS DUAS FONTES, agrupada pela TABELA UNICA — e com o cabecalho
 * contando a verdade sobre o RECORTE que esta na tela.
 *
 * Ficava dentro de um `useMemo` da Central e por isso nunca foi avaliada em
 * teste: o unico jeito de olhar para ela era ler o texto-fonte, que e
 * exatamente o tipo de prova que nao prova. Aqui ela e uma funcao pura — o
 * mesmo pedido, o mesmo agregado e o mesmo recorte entram e o contrato afirma
 * o numero que o operador vai ler.
 */
export function buildOrdersGroups(
  input: BuildOrdersGroupsInput,
): OrdersListGroup[] {
  const {
    orders,
    readyOrders,
    chip,
    now,
    disputeDeadlineByOrderId,
    coversList,
  } = input;

  const byId = new Map<string, Order>();
  for (const order of orders) byId.set(order.id, order);
  for (const order of readyOrders) {
    if (!byId.has(order.id)) byId.set(order.id, order);
  }

  const matchesChip = (order: Order) => {
    if (!chip) return true;
    if (chip === "accept") return order.status === "DRAFT";
    if (chip === "dispute") return disputeDeadlineByOrderId.has(order.id);
    if (chip === "ready") return order.status === "READY";
    return isOrderLate(order, now);
  };

  const buckets = new Map<OrderGroupKey, Order[]>();
  const deadlines = new Map<OrderGroupKey, number>();

  for (const order of byId.values()) {
    if (!matchesChip(order)) continue;
    const scheduledStart = getOrderScheduledStart(order);
    const key = orderGroup({
      order,
      // A MESMA leitura da disputa que a linha usa (orderDisputeOf), e nao
      // uma segunda escrita do mesmo booleano sobre dinheiro.
      ...orderDisputeOf(order.id, disputeDeadlineByOrderId),
      late: isOrderLate(order, now),
      scheduledAheadAt:
        scheduledStart && scheduledStart.getTime() > now
          ? scheduledStart.toISOString()
          : null,
    });
    const bucket = buckets.get(key) ?? [];
    bucket.push(order);
    buckets.set(key, bucket);

    // Prazo mais curto do grupo: disputa ou aceite do parceiro.
    const running: number[] = [];
    const dispute = disputeDeadlineByOrderId.get(order.id);
    if (dispute) {
      const at = Date.parse(dispute);
      if (Number.isFinite(at)) running.push(at);
    }
    if (order.origin === "IFOOD" && order.status === "DRAFT") {
      const at = channelAcceptanceDeadlineMs({
        createdAt: order.createdAt,
        partnerCreatedAt: order.channelLink?.partnerCreatedAt ?? null,
      });
      if (at !== null) running.push(at);
    }
    for (const at of running) {
      const current = deadlines.get(key);
      if (current === undefined || at < current) deadlines.set(key, at);
    }
  }

  /*
   * O AGREGADO SO VALE SE DESCREVER ESTE RECORTE. Quando o recorte nao cabe no
   * que o resumo entende (busca, mesa, chip), o cabecalho volta a contar o que
   * esta na tela: sem numero e melhor que numero falso.
   */
  const summary = coversList ? input.summary : undefined;
  const countOf = (...statuses: OrderStatus[]) =>
    summary
      ? statuses.reduce((sum, status) => sum + (summary.byStatus[status] ?? 0), 0)
      : null;

  /*
   * O AGREGADO SO VALE ONDE ELE E PISO DO GRUPO — nunca teto. Medido em `orderGroup`
   * (orders-next-action.ts:247-297): ele roteia por disputa aberta,
   * cancelamento pedido pelo cliente, agendamento, despacho e desfecho do
   * parceiro ANTES de olhar o status. Um SENT agendado vai para "Agendados";
   * um READY despachado vai para "Em rota"; um DELIVERED de canal ainda nao
   * despachado volta para "Pronto para sair"; e uma disputa leva para "Decidir
   * agora" um pedido que ja foi entregue.
   *
   * A consequencia se divide em dois casos, e eles nao sao simetricos:
   *
   * - DECIDIR AGORA: todo DRAFT cai aqui, porque a regra do rascunho vem ANTES
   *   das de agendamento e despacho. O grupo tambem recebe disputa e
   *   cancelamento pedido pelo cliente, entao o agregado de DRAFT e um PISO:
   *   ele nunca aponta pedido que nao esta no grupo. Anunciar esse piso e o
   *   que impede o rascunho com prazo de 8 minutos, caido na pagina 2, de
   *   ficar invisivel.
   *
   * - PRONTO PARA SAIR, EM PRODUCAO, CONCLUIDOS: o agregado pode SUPERESTIMAR.
   *   Um READY despachado foi para "Em rota", um SENT agendado foi para
   *   "Agendados", um DELIVERED de canal ainda nao despachado VOLTOU para
   *   "Pronto para sair". O numero entao aponta pedido que nao esta no grupo, e
   *   no pico o operador vai procurar o que nao existe. Nesses grupos o
   *   cabecalho conta o que tem em maos, e o caminho para o resto e a
   *   paginacao da lista.
   *
   * No dia em que /orders/summary souber responder POR GRUPO (e nao por
   * status), este e o unico lugar a mudar.
   */
  const aggregateOf = (key: OrderGroupKey): number | null =>
    key === "decidir" ? countOf("DRAFT") : null;

  /*
   * Os status que caem em cada grupo. Os grupos que faltam (rota, agendados)
   * nao tem status proprio no servidor — "Em rota" sai do vinculo do canal,
   * "Agendados" do horario — entao la o total honesto e o que esta na tela, e
   * a regra devolve `null` de proposito.
   */

  return [...buckets.entries()].map(([key, list]) => {
    const deadline = deadlines.get(key);
    return {
      key,
      orders: list,
      total: groupHeaderTotal({
        pageCount: list.length,
        aggregate: aggregateOf(key),
        coversList,
      }),
      deadline: deadline ? new Date(deadline).toISOString() : null,
    };
  });
}
