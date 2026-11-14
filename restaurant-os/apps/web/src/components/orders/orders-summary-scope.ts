import type {
  Order,
  OrderOrigin,
  OrderStatus,
  OrdersSummary,
  OrdersSummaryQuery,
} from "../../lib/api";
import type { OrdersListGroup } from "./OrdersList";
import { orderReadyAt } from "./order-clock";
import {
  orderConsumerCancellationOf,
  orderDisputeOf,
  orderGroup,
  type OrderGroupKey,
} from "./orders-next-action";
import {
  CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS,
  channelAcceptanceDeadlineMs,
  getOrderScheduledStart,
  isOrderLate,
} from "./orders.utils";
import {
  acceptanceSlaSecondsOf,
  isMarketplaceOrigin,
  originQueryOf,
} from "../../lib/channel-origin.js";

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
  /** O segmento "iFood" e o grupo de apps (iFood e 99Food). */
  marketplaceGrouped?: boolean;
};

export type OrdersSummaryScope = {
  /**
   * O que acrescentar ao periodo na chamada de `/orders/summary`.
   *
   * So entra o que o DTO do resumo aceita hoje (`status`, `origin`,
   * `lateOnly`). `search` e `tableId` nao existem la — e por isso eles
   * derrubam `coversList` em vez de serem ignorados em silencio.
   */
  query: Pick<OrdersSummaryQuery, "status" | "origin" | "originGroup" | "lateOnly">;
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
  if (scope.origin !== "ALL") {
    Object.assign(query, originQueryOf(scope.origin, scope.marketplaceGrouped === true));
  }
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

/** ISO -> ms, ou `null` quando o campo nao existe ou nao e data. */
function msOf(value: string | null | undefined): number | null {
  if (!value) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) ? at : null;
}

/** Chegada do pedido a cozinha (sentAt, ou a criacao). */
function arrivalOf(order: Order): number {
  return msOf(order.sentAt) ?? msOf(order.createdAt) ?? 0;
}

/**
 * O PRAZO QUE CORRE CONTRA ESTE PEDIDO -- o mais curto entre a disputa, o
 * cancelamento pedido pelo cliente (enquanto espera resposta; a lista o traz,
 * lido por `orderConsumerCancellationOf`) e o aceite do parceiro (so
 * enquanto DRAFT). `null` = nenhum prazo publicado.
 */
export function orderRunningDeadline(
  order: Order,
  deadlines: {
    disputeDeadlineByOrderId?: ReadonlyMap<string, string | null>;
  },
): number | null {
  const running: number[] = [];
  const dispute = msOf(deadlines.disputeDeadlineByOrderId?.get(order.id));
  if (dispute !== null) running.push(dispute);
  const consumer = orderConsumerCancellationOf(order).consumerCancellation;
  const consumerAt = consumer?.pending ? msOf(consumer.expiresAt) : null;
  if (consumerAt !== null) running.push(consumerAt);
  if (isMarketplaceOrigin(order.origin) && order.status === "DRAFT") {
    const at = channelAcceptanceDeadlineMs(
      {
        createdAt: order.createdAt,
        partnerCreatedAt: order.channelLink?.partnerCreatedAt ?? null,
      },
      acceptanceSlaSecondsOf(order.origin, CHANNEL_ORDER_ACCEPTANCE_SLA_SECONDS),
    );
    if (at !== null) running.push(at);
  }
  return running.length > 0 ? Math.min(...running) : null;
}

/** Crescente, com o ausente (`null`) por ultimo. */
function ascending(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/**
 * A ORDEM DENTRO DO GRUPO E A DA URGENCIA, NAO A DO SERVIDOR (Onda 2).
 *
 * A lista chega com `sort=status`: status crescente e, dentro dele, o MAIS
 * NOVO primeiro. O agrupador conservava essa ordem, e por isso o rascunho do
 * iFood mais perto de vencer era o ULTIMO dos rascunhos -- e podia cair na
 * pagina seguinte da coluna, com o prazo de 8 minutos correndo.
 *
 *  - "Precisa de voce": prazo mais curto primeiro (aceite, disputa,
 *    cancelamento do cliente); depois os sem prazo, pela chegada mais antiga.
 *    SEMPRE, mesmo com outra ordenacao escolhida em Filtros: prazo de dinheiro
 *    nao espera ordem de mesa.
 *  - Na cozinha: chegada mais antiga primeiro (e a fila da cozinha).
 *  - Pronto para sair: pronto ha mais tempo primeiro.
 *  - Em rota: saiu ha mais tempo primeiro.
 *  - Agendados: a hora marcada mais proxima primeiro.
 *  - Concluidos: o mais recente primeiro.
 *
 * Com outra ordenacao escolhida em Filtros (`operatorOrder`), os grupos fora
 * de "Precisa de voce" ficam na ordem que o operador pediu.
 *
 * Pura: devolve um array NOVO e nunca reordena o de entrada. Empate mantem a
 * ordem de chegada da lista (o `sort` do JS e estavel).
 */
export function sortWithinGroup(
  key: OrderGroupKey,
  orders: readonly Order[],
  input: {
    disputeDeadlineByOrderId?: ReadonlyMap<string, string | null>;
    operatorOrder?: boolean;
  } = {},
): Order[] {
  const list = [...orders];
  if (key !== "decidir" && input.operatorOrder) return list;
  switch (key) {
    case "decidir":
      return list.sort(
        (a, b) =>
          ascending(orderRunningDeadline(a, input), orderRunningDeadline(b, input)) ||
          arrivalOf(a) - arrivalOf(b),
      );
    case "producao":
      return list.sort((a, b) => arrivalOf(a) - arrivalOf(b));
    case "prontos":
      return list.sort(
        (a, b) =>
          ascending(msOf(orderReadyAt(a)), msOf(orderReadyAt(b))) ||
          arrivalOf(a) - arrivalOf(b),
      );
    case "rota":
      return list.sort(
        (a, b) =>
          ascending(msOf(a.delivery?.dispatchedAt), msOf(b.delivery?.dispatchedAt)) ||
          arrivalOf(a) - arrivalOf(b),
      );
    case "agendados":
      return list.sort(
        (a, b) =>
          ascending(
            getOrderScheduledStart(a)?.getTime() ?? null,
            getOrderScheduledStart(b)?.getTime() ?? null,
          ) || arrivalOf(a) - arrivalOf(b),
      );
    case "concluidos":
      return list.sort((a, b) => arrivalOf(b) - arrivalOf(a));
  }
}

export type BuildOrdersGroupsInput = {
  /** A pagina de 30, ja com os filtros do operador. */
  orders: Order[];
  /** O recorte proprio de PRONTO, para a comanda pronta da pagina 2. */
  readyOrders: Order[];
  /**
   * O recorte proprio do RASCUNHO, os mais antigos primeiro: o aceite que
   * vence primeiro nao fica na pagina 2. So DRAFT entra daqui.
   */
  draftOrders?: Order[];
  /**
   * Os cancelados que pedem voce (consulta propria, no lugar da ponte). So
   * entra daqui o que a TABELA poe fora de Concluidos -- com a disputa e o
   * cancelamento do cliente lidos como no resto --; contra a API antiga a
   * consulta traz todo cancelado do iFood, e o resto ja esta na lista.
   */
  attentionOrders?: Order[];
  /** Chip de acao ativo: recorta NA TELA. */
  chip: string | null;
  /** Agora, em ms. */
  now: number;
  disputeDeadlineByOrderId: ReadonlyMap<string, string | null>;
  /** Agregado do servidor JA no recorte da lista, ou `undefined`. */
  summary: Pick<OrdersSummary, "byStatus"> | undefined;
  /** O agregado descreve o mesmo recorte que a lista? */
  coversList: boolean;
  /**
   * O operador escolheu outra ordenacao em Filtros: fora de "Precisa de
   * voce", os grupos ficam na ordem que ele pediu (veja `sortWithinGroup`).
   */
  operatorOrder?: boolean;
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
  for (const order of input.draftOrders ?? []) {
    if (order.status === "DRAFT" && !byId.has(order.id)) byId.set(order.id, order);
  }
  for (const order of input.attentionOrders ?? []) {
    if (byId.has(order.id)) continue;
    const key = orderGroup({
      order,
      ...orderDisputeOf(order.id, disputeDeadlineByOrderId),
      ...orderConsumerCancellationOf(order),
    });
    if (key !== "concluidos") byId.set(order.id, order);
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
      // O cancelamento pedido pelo cliente vem na propria linha da lista.
      ...orderConsumerCancellationOf(order),
      late: isOrderLate(order, now),
      scheduledAheadAt:
        scheduledStart && scheduledStart.getTime() > now
          ? scheduledStart.toISOString()
          : null,
    });
    const bucket = buckets.get(key) ?? [];
    bucket.push(order);
    buckets.set(key, bucket);

    // Prazo mais curto do grupo: a MESMA conta que ordena a linha.
    const at = orderRunningDeadline(order, { disputeDeadlineByOrderId });
    if (at !== null) {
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
      orders: sortWithinGroup(key, list, {
        disputeDeadlineByOrderId,
        operatorOrder: input.operatorOrder,
      }),
      total: groupHeaderTotal({
        pageCount: list.length,
        aggregate: aggregateOf(key),
        coversList,
      }),
      deadline: deadline ? new Date(deadline).toISOString() : null,
    };
  });
}
