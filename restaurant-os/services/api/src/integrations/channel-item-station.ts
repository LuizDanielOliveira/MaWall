import {
  IntegrationEntityType,
  IntegrationReconciliationStatus,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderStatus,
  Prisma,
  ProductType,
} from '@prisma/client';
import {
  channelStationRoute,
  type ChannelStationRoute,
  type DefaultStation,
  findDefaultStation,
} from '../products/sale-availability';
import { CHANNEL_LEFT_KITCHEN_STATUSES } from './channel-left-kitchen';
import {
  readyClockColumns,
  readyClockForNewTickets,
} from '../kitchen/ready-clock-context';

/**
 * A COMANDA DO PEDIDO DE CANAL, QUANDO A PRACA DO CADASTRO NAO SERVE.
 *
 * Pedido do iFood nunca e recusado: ele ja existe no parceiro. A regra de para
 * onde vai cada item mora em `channelStationRoute`; aqui mora o que os caminhos de
 * canal precisam em volta dela (materializacao, aceite, tick de agendados e
 * varredura): gravar o destino no item e deixar um registro quando a cozinha nao
 * recebeu o que o cadastro dizia.
 *
 * O REGISTRO E UMA PENDENCIA, no motor que a Central de Integracoes ja mostra, e
 * nao log nem auditoria: desviar comanda e exatamente o tipo de coisa que o dono
 * nao sabe que aconteceu. Dois tipos, com chaves de tamanhos diferentes, porque a
 * lista da Central tem `LIMIT 200` com CRITICAL primeiro, e uma pendencia por
 * pedido empurraria `MAPPING_MISSING` para fora da tela no dia mais ruim:
 *
 * - `CHANNEL_ORDER_STATION_DIVERTED` (WARNING), UMA POR PRODUTO, como
 *   `MAPPING_MISSING`: o dono desligou a praca e o item segue a venda no parceiro.
 *   Dez pedidos do mesmo item sao um fato so.
 * - `CHANNEL_ORDER_WITHOUT_STATION` (CRITICAL), UMA POR CONEXAO: a filial nao tem
 *   praca ativa, e o que ela diz e da filial, nao do pedido. Quais pedidos sao
 *   esta se pergunta a `strandedOrderFilter`.
 *
 * AS DUAS FECHAM SOZINHAS: `settleChannelStationIssues`, no aceite, no tick, na
 * varredura, e quando o pedido e recusado ou cancelado.
 */
export const CHANNEL_ORDER_STATION_DIVERTED_ISSUE =
  'CHANNEL_ORDER_STATION_DIVERTED';
export const CHANNEL_ORDER_WITHOUT_STATION_ISSUE =
  'CHANNEL_ORDER_WITHOUT_STATION';

/** Quantos nomes e pedidos a pendencia guarda: e evidencia, nao historico. */
const WITHOUT_STATION_SAMPLE = 10;

/**
 * Janela da varredura: como no tick de agendados, depois disto e caso para gente.
 * Comanda aberta um dia depois e de um cliente que ja desistiu.
 */
export const STRANDED_LOOKBACK_MS = 24 * 60 * 60_000;

/**
 * O pedido ACEITO e vivo. Entregue e cancelado ficam de fora de proposito, e READY
 * tambem: o que ele tinha a preparar ja saiu.
 */
export const STRANDED_ORDER_STATUSES: readonly OrderStatus[] = [
  OrderStatus.SENT,
  OrderStatus.IN_PREPARATION,
  OrderStatus.PARTIALLY_READY,
];

/** Nota de quem fecha com pedido antigo ainda sem comanda. */
export const STRANDED_OUT_OF_WINDOW_NOTE =
  'Só restam pedidos antigos sem comanda, fora da janela de 24 h: confira com a cozinha.';

/** O relogio da pendencia: margem para o `sentAt` gravado antes dela nascer. */
const STRANDED_CLOCK_MARGIN_MS = 5 * 60_000;

const NOT_TICKETABLE_ITEM_STATUSES: readonly OrderItemStatus[] = [
  OrderItemStatus.CANCELLED,
  OrderItemStatus.READY,
  OrderItemStatus.DELIVERED,
];

const OPEN_ISSUE_STATUSES: readonly IntegrationReconciliationStatus[] = [
  IntegrationReconciliationStatus.OPEN,
  IntegrationReconciliationStatus.ACKNOWLEDGED,
];

/** O desvio de UMA linha, como sai em `actual.items` da pendencia. */
export type ChannelStationDetour = {
  productId: string;
  productName: string;
  kind: ChannelStationRoute['kind'];
  fromStationId: string | null;
  fromStationName: string | null;
  toStationId: string | null;
  toStationName: string | null;
};

type Scope = { tenantId: string; branchId: string };

/** So estes destinos fogem do que o cadastro diz sem o painel ja avisar. */
const REPORTED_ROUTES: ReadonlySet<ChannelStationRoute['kind']> = new Set([
  'DIVERTED',
  'INACTIVE_OWN',
  'UNROUTED',
]);

/**
 * Grava o destino nos itens SEM COMANDA do pedido e devolve as linhas prontas para
 * abrir comanda.
 *
 * Roda de novo em cima do que a materializacao gravou porque o tempo passa entre
 * a chegada e a comanda: pedido criado antes desta regra veio sem praca, o aceite
 * pode acontecer minutos depois e o agendado horas depois, com o dono mexendo nas
 * pracas no meio.
 *
 * A PRACA DO PRODUTO VENCE A QUE O ITEM GUARDOU. Sem comanda aberta o item ainda
 * pode ir para o lugar certo: se chegou desviado para a Cozinha e o dono religou o
 * Bar, ou corrigiu o cadastro, vale o cadastro. O item so manda quando o produto
 * nao tem praca nenhuma.
 */
export async function routeChannelOrderItems(
  tx: Prisma.TransactionClient,
  scope: Scope & { orderId: string },
): Promise<{
  items: Array<{ id: string; kitchenStationId: string | null }>;
  detours: ChannelStationDetour[];
  /** Produtos sem desvio agora: o que a pendencia deles dizia deixou de valer. */
  clearedProductIds: string[];
}> {
  const rows = await tx.orderItem.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      orderId: scope.orderId,
      status: { notIn: [...NOT_TICKETABLE_ITEM_STATUSES] },
      kitchenTicketItems: { none: {} },
    },
    select: {
      id: true,
      kitchenStationId: true,
      kitchenStation: { select: { isActive: true, name: true } },
      product: {
        select: {
          id: true,
          name: true,
          type: true,
          kitchenStationId: true,
          kitchenStation: { select: { isActive: true, name: true } },
        },
      },
    },
  });
  const defaultStation = await findDefaultStation(tx, scope);

  const items: Array<{ id: string; kitchenStationId: string | null }> = [];
  const detours: ChannelStationDetour[] = [];
  const cleared = new Set<string>();
  for (const row of rows) {
    const current = row.product.kitchenStationId
      ? {
          id: row.product.kitchenStationId,
          station: row.product.kitchenStation,
        }
      : { id: row.kitchenStationId, station: row.kitchenStation };
    const route = channelStationRoute(
      {
        type: row.product.type,
        kitchenStationId: current.id,
        kitchenStation: current.station,
      },
      defaultStation,
    );
    if (route.stationId !== row.kitchenStationId) {
      await tx.orderItem.updateMany({
        where: {
          id: row.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        data: { kitchenStationId: route.stationId },
      });
    }
    items.push({ id: row.id, kitchenStationId: route.stationId });
    const detour = channelStationDetour(
      {
        id: row.product.id,
        name: row.product.name,
        kitchenStationId: current.id,
        kitchenStation: current.station,
      },
      route,
      defaultStation,
    );
    if (detour) detours.push(detour);
    else cleared.add(row.product.id);
  }
  // Dois itens do mesmo produto caem no mesmo destino: um so conta como desvio.
  for (const detour of detours) cleared.delete(detour.productId);
  return { items, detours, clearedProductIds: [...cleared] };
}

/**
 * Uma comanda POR ESTACAO: juntar bar e cozinha poe o item na tela errada.
 *
 * PRONTO PELO TEMPO (15/11/2026): todas as comandas do lote nascem no MESMO
 * instante (`startedAt`) e com o relogio congelado (`readyDueAt`,
 * `readyDeadlineAt`). O prazo do agendado de canal sai do vinculo, lido pelo
 * contexto (`kitchen/ready-clock-context.ts`): aqui o vinculo ja aponta para o
 * pedido (aceite, tique do agendado e encalhado).
 */
export async function openTicketsByStation(
  tx: Prisma.TransactionClient,
  scope: Scope & { orderId: string },
  items: ReadonlyArray<{ id: string; kitchenStationId: string | null }>,
) {
  const byStation = new Map<string, string[]>();
  for (const item of items) {
    if (!item.kitchenStationId) continue;
    const list = byStation.get(item.kitchenStationId) ?? [];
    list.push(item.id);
    byStation.set(item.kitchenStationId, list);
  }
  if (byStation.size === 0) return 0;
  const startedAt = new Date();
  const clocks = await readyClockForNewTickets(
    tx,
    { tenantId: scope.tenantId, branchId: scope.branchId },
    scope.orderId,
    [...byStation].map(([kitchenStationId, orderItemIds]) => ({
      kitchenStationId,
      orderItemIds,
    })),
    startedAt,
  );
  for (const [kitchenStationId, orderItemIds] of byStation) {
    const ticket = await tx.kitchenTicket.create({
      data: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId: scope.orderId,
        kitchenStationId,
        // Direto em preparo: quem chega aqui ja esta correndo contra o prazo.
        status: KitchenTicketStatus.IN_PREPARATION,
        startedAt,
        ...readyClockColumns(clocks.get(kitchenStationId)),
      },
      select: { id: true },
    });
    for (const orderItemId of orderItemIds) {
      await tx.kitchenTicketItem.create({
        data: { kitchenTicketId: ticket.id, orderItemId },
      });
    }
  }
  return byStation.size;
}

/** A linha da pendencia, ou `null` quando o destino nao precisa de registro. */
export function channelStationDetour(
  product: {
    id: string;
    name: string;
    kitchenStationId: string | null;
    kitchenStation: { name: string } | null;
  },
  route: ChannelStationRoute,
  defaultStation: DefaultStation | null,
): ChannelStationDetour | null {
  if (!REPORTED_ROUTES.has(route.kind)) return null;
  return {
    productId: product.id,
    productName: product.name,
    kind: route.kind,
    fromStationId: product.kitchenStationId,
    fromStationName: product.kitchenStation?.name ?? null,
    toStationId: route.stationId,
    toStationName:
      route.kind === 'DIVERTED'
        ? (defaultStation?.name ?? null)
        : (product.kitchenStation?.name ?? null),
  };
}

/**
 * Abre (ou reabre) as pendencias do pedido. A evidencia e sempre o pedido mais
 * recente: reentregar o evento ou aceitar depois da chegada renova a mesma linha.
 */
export async function raiseChannelStationIssue(
  tx: Prisma.TransactionClient,
  connection: Scope & { id: string },
  input: {
    externalId: string;
    orderId: string;
    executionRevision: number;
    detours: readonly ChannelStationDetour[];
  },
) {
  const key = {
    connectionId: connection.id,
    executionRevision: input.executionRevision,
  };
  for (const detour of input.detours) {
    if (detour.kind === 'UNROUTED') continue;
    const issueKey = `${CHANNEL_ORDER_STATION_DIVERTED_ISSUE}:${detour.productId}`;
    const actual = {
      reason: CHANNEL_ORDER_STATION_DIVERTED_ISSUE,
      orderId: input.orderId,
      externalOrderId: input.externalId,
      items: [detour],
    } as unknown as Prisma.InputJsonValue;
    await tx.integrationReconciliationIssue.upsert({
      where: { connectionId_executionRevision_issueKey: { ...key, issueKey } },
      create: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        executionRevision: input.executionRevision,
        issueKey,
        issueType: CHANNEL_ORDER_STATION_DIVERTED_ISSUE,
        severity: 'WARNING',
        entityType: IntegrationEntityType.ORDER,
        externalId: input.externalId,
        localEntityType: 'Order',
        localEntityId: input.orderId,
        expected: { kitchenTicketAtProductStation: true },
        actual,
      },
      update: {
        status: IntegrationReconciliationStatus.OPEN,
        resolvedAt: null,
        resolutionNote: null,
        lastSeenAt: new Date(),
        externalId: input.externalId,
        localEntityId: input.orderId,
        actual,
      },
    });
  }

  const stranded = input.detours.filter((detour) => detour.kind === 'UNROUTED');
  if (stranded.length === 0) return;
  const issueKey = `${CHANNEL_ORDER_WITHOUT_STATION_ISSUE}:${connection.id}`;
  const existing = await tx.integrationReconciliationIssue.findUnique({
    where: {
      connectionId_executionRevision_issueKey: { ...key, issueKey },
      tenantId: connection.tenantId,
    },
    select: { status: true, actual: true },
  });
  const stillOpen = existing && OPEN_ISSUE_STATUSES.includes(existing.status);
  const previous = stillOpen
    ? readWithoutStationEvidence(existing.actual)
    : null;
  const items = [
    ...stranded.map((detour) => ({
      productId: detour.productId,
      productName: detour.productName,
    })),
    ...(previous?.items ?? []).filter(
      (item) => !stranded.some((detour) => detour.productId === item.productId),
    ),
  ].slice(0, WITHOUT_STATION_SAMPLE);
  const orders = [
    input.externalId,
    ...(previous?.orders ?? []).filter((order) => order !== input.externalId),
  ].slice(0, WITHOUT_STATION_SAMPLE);
  const actual = {
    reason: CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
    orderId: input.orderId,
    externalOrderId: input.externalId,
    items,
    orders,
  } as unknown as Prisma.InputJsonValue;
  const now = new Date();
  await tx.integrationReconciliationIssue.upsert({
    where: { connectionId_executionRevision_issueKey: { ...key, issueKey } },
    create: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      executionRevision: input.executionRevision,
      issueKey,
      issueType: CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
      severity: 'CRITICAL',
      entityType: IntegrationEntityType.ORDER,
      externalId: input.externalId,
      localEntityType: 'Order',
      localEntityId: input.orderId,
      expected: { kitchenTicketAtProductStation: true },
      actual,
    },
    update: {
      status: IntegrationReconciliationStatus.OPEN,
      resolvedAt: null,
      resolutionNote: null,
      lastSeenAt: now,
      externalId: input.externalId,
      localEntityId: input.orderId,
      actual,
      // Reaberta, a janela da varredura recomeca: o que ela ja fechou fica fechado.
      ...(stillOpen ? {} : { firstSeenAt: now }),
    },
  });
}

function readWithoutStationEvidence(actual: Prisma.JsonValue | null): {
  items: Array<{ productId: string; productName: string }>;
  orders: string[];
} {
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
    return { items: [], orders: [] };
  }
  const record = actual as Record<string, unknown>;
  return {
    items: Array.isArray(record.items)
      ? (record.items as Array<{ productId: string; productName: string }>)
      : [],
    orders: Array.isArray(record.orders) ? (record.orders as string[]) : [],
  };
}

/**
 * A pendencia a partir do vinculo do pedido, para os caminhos que nao tem a
 * conexao na mao: a revisao de execucao e lida da propria conexao.
 */
export async function raiseChannelStationIssueForLink(
  tx: Prisma.TransactionClient,
  link: Scope & {
    connectionId: string;
    externalId: string;
    orderId: string;
  },
  detours: readonly ChannelStationDetour[],
) {
  if (detours.length === 0) return;
  const connection = await tx.integrationConnection.findFirst({
    where: {
      id: link.connectionId,
      tenantId: link.tenantId,
      branchId: link.branchId,
    },
    select: { executionRevision: true },
  });
  if (!connection) return;
  await raiseChannelStationIssue(
    tx,
    { id: link.connectionId, tenantId: link.tenantId, branchId: link.branchId },
    {
      externalId: link.externalId,
      orderId: link.orderId,
      executionRevision: connection.executionRevision,
      detours,
    },
  );
}

/** Desde quando um pedido preso conta para a pendencia de uma conexao. */
export function strandedSince(firstSeenAt: Date, now: Date) {
  return new Date(
    Math.max(
      firstSeenAt.getTime() - STRANDED_CLOCK_MARGIN_MS,
      now.getTime() - STRANDED_LOOKBACK_MS,
    ),
  );
}

/**
 * O pedido da conexao com item sem comanda e sem praca. O escopo de tenant fica
 * com quem chama, literal: a catraca de escopo le o texto da consulta.
 *
 * Com praca ativa na filial, rascunho e agendado futuro nao contam: o aceite e o
 * tick vao rotear quando chegar a hora, e a pendencia ja nao tem o que dizer. Sem
 * praca nenhuma eles contam, porque sao comida que ninguem vai receber.
 *
 * A JANELA NAO PODE OLHAR SO O `sentAt`. O agendado e aceito horas ou dias antes
 * do preparo, e a vez dele e o `preparationStartAt`: medido pelo `sentAt`, ele
 * caia fora da pendencia reaberta na mesma transacao que o tick dava como tratado,
 * e a comanda nunca mais abria. O agendado olha so o retrovisor de 24 h: o tick
 * pode ter chegado atrasado, depois da margem de quem reabriu a pendencia.
 *
 * `since: null` tira a janela: e a pergunta "sobrou alguem fora dela?".
 *
 * Despachado fica de fora: DSP mantem o pedido SENT, mas a comida ja foi embora, e
 * uma comanda aqui so sairia impressa para ninguem.
 */
export function strandedOrderFilter(input: {
  connectionId: string;
  hasActiveStation: boolean;
  since: Date | null;
  now: Date;
}): Prisma.OrderWhereInput {
  return {
    status: {
      in: input.hasActiveStation
        ? [...STRANDED_ORDER_STATUSES]
        : [OrderStatus.DRAFT, ...STRANDED_ORDER_STATUSES],
    },
    ...(input.since
      ? {
          OR: [
            { sentAt: { gte: input.since } },
            {
              channelLink: { is: { preparationStartAt: { gte: input.since } } },
            },
            {
              channelLink: {
                is: {
                  orderTiming: { equals: 'SCHEDULED', mode: 'insensitive' },
                  preparationStartAt: {
                    gte: new Date(input.now.getTime() - STRANDED_LOOKBACK_MS),
                  },
                },
              },
            },
          ],
        }
      : {}),
    channelLink: {
      is: {
        connectionId: input.connectionId,
        externalStatus: { notIn: [...CHANNEL_LEFT_KITCHEN_STATUSES] },
        ...(input.hasActiveStation
          ? {
              OR: [
                { preparationStartAt: null },
                { preparationStartAt: { lte: input.now } },
              ],
            }
          : {}),
      },
    },
    items: {
      some: {
        kitchenStationId: null,
        status: { notIn: [...NOT_TICKETABLE_ITEM_STATUSES] },
        kitchenTicketItems: { none: {} },
        product: { type: { not: ProductType.SERVICE } },
      },
    },
  };
}

/**
 * FECHA O QUE DEIXOU DE SER VERDADE, na mesma transacao de quem descobriu.
 *
 * - `clearedProductIds`: o produto saiu sem desvio agora, entao a praca dele voltou
 *   ou o cadastro foi corrigido. O fato acabou para todos os pedidos dele.
 * - `endedOrderId`: o pedido foi recusado ou cancelado. Se ele e a evidencia da
 *   pendencia, ela nao tem mais o que mostrar; o proximo pedido reabre.
 * - A pendencia da conexao fecha quando nao sobra pedido preso.
 */
export async function settleChannelStationIssues(
  tx: Prisma.TransactionClient,
  link: Scope & { connectionId: string },
  input: { clearedProductIds?: readonly string[]; endedOrderId?: string },
) {
  const now = new Date();
  const closing = {
    status: IntegrationReconciliationStatus.RESOLVED,
    resolvedAt: now,
  };
  if (input.clearedProductIds?.length) {
    await tx.integrationReconciliationIssue.updateMany({
      where: {
        tenantId: link.tenantId,
        branchId: link.branchId,
        connectionId: link.connectionId,
        issueKey: {
          in: input.clearedProductIds.map(
            (productId) =>
              `${CHANNEL_ORDER_STATION_DIVERTED_ISSUE}:${productId}`,
          ),
        },
        status: { in: [...OPEN_ISSUE_STATUSES] },
      },
      data: {
        ...closing,
        resolutionNote: 'O item voltou a sair sem desvio.',
      },
    });
  }
  if (input.endedOrderId) {
    await tx.integrationReconciliationIssue.updateMany({
      where: {
        tenantId: link.tenantId,
        branchId: link.branchId,
        connectionId: link.connectionId,
        issueType: CHANNEL_ORDER_STATION_DIVERTED_ISSUE,
        localEntityId: input.endedOrderId,
        status: { in: [...OPEN_ISSUE_STATUSES] },
      },
      data: { ...closing, resolutionNote: 'Pedido recusado ou cancelado.' },
    });
  }

  const withoutStation = await tx.integrationReconciliationIssue.findFirst({
    where: {
      tenantId: link.tenantId,
      branchId: link.branchId,
      connectionId: link.connectionId,
      issueType: CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
      status: { in: [...OPEN_ISSUE_STATUSES] },
    },
    select: { id: true, firstSeenAt: true },
  });
  if (!withoutStation) return;
  const defaultStation = await findDefaultStation(tx, link);
  const remaining = await tx.order.count({
    where: {
      tenantId: link.tenantId,
      branchId: link.branchId,
      ...strandedOrderFilter({
        connectionId: link.connectionId,
        hasActiveStation: defaultStation !== null,
        since: strandedSince(withoutStation.firstSeenAt, now),
        now,
      }),
    },
  });
  if (remaining > 0) return;
  // Fechar nao pode afirmar o que nao conferiu: o que passou das 24 h nao abre mais
  // sozinho, e a nota diz que ele continua sem comanda.
  const outOfWindow = await tx.order.count({
    where: {
      tenantId: link.tenantId,
      branchId: link.branchId,
      ...strandedOrderFilter({
        connectionId: link.connectionId,
        hasActiveStation: defaultStation !== null,
        since: null,
        now,
      }),
    },
  });
  await tx.integrationReconciliationIssue.updateMany({
    where: {
      tenantId: link.tenantId,
      branchId: link.branchId,
      id: withoutStation.id,
      status: { in: [...OPEN_ISSUE_STATUSES] },
    },
    data: {
      ...closing,
      resolutionNote:
        outOfWindow > 0
          ? STRANDED_OUT_OF_WINDOW_NOTE
          : 'Nenhum pedido esperando comanda.',
    },
  });
}
