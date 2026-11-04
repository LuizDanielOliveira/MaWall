import { IntegrationEntityType, Prisma } from '@prisma/client';
import {
  channelStationRoute,
  type ChannelStationRoute,
  type DefaultStation,
  findDefaultStation,
} from '../products/sale-availability';

/**
 * A COMANDA DO PEDIDO DE CANAL, QUANDO A PRACA DO CADASTRO NAO SERVE.
 *
 * Pedido do iFood nunca e recusado: ele ja existe no parceiro. A regra de para
 * onde vai cada item mora em `channelStationRoute`; aqui mora o que os tres
 * caminhos de canal precisam em volta dela (materializacao, aceite e tick de
 * agendados): gravar o destino no item e deixar um registro quando a cozinha
 * nao recebeu o que o cadastro dizia.
 *
 * O REGISTRO E UMA PENDENCIA POR PEDIDO, no motor que a Central de Integracoes
 * ja mostra, e nao log nem auditoria. Log ninguem le. Na auditoria o dono teria de
 * saber o que procurar, e desviar comanda e exatamente o tipo de coisa que ele
 * nao sabe que aconteceu. Dois tipos, porque o gesto de quem le e diferente:
 *
 * - `CHANNEL_ORDER_STATION_DIVERTED` (WARNING): a comanda saiu, em outra praca.
 *   O dono desligou uma praca e o item continua a venda no parceiro.
 * - `CHANNEL_ORDER_WITHOUT_STATION` (CRITICAL): a filial nao tem praca ativa.
 *   Tem cliente esperando comida e o sistema nao tem para quem avisar.
 */
export const CHANNEL_ORDER_STATION_DIVERTED_ISSUE =
  'CHANNEL_ORDER_STATION_DIVERTED';
export const CHANNEL_ORDER_WITHOUT_STATION_ISSUE =
  'CHANNEL_ORDER_WITHOUT_STATION';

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
 * Grava o destino nos itens do pedido e devolve as linhas prontas para a comanda.
 *
 * Roda de novo em cima do que a materializacao gravou porque o tempo passa entre
 * a chegada e a comanda: pedido criado antes desta regra veio sem praca, o aceite
 * pode acontecer minutos depois e o agendado horas depois, com o dono mexendo nas
 * pracas no meio. O item sem praca pergunta ao produto antes de ir para a padrao:
 * se o cadastro foi corrigido nesse intervalo, vale o cadastro.
 */
export async function routeChannelOrderItems(
  tx: Prisma.TransactionClient,
  scope: Scope & { orderId: string },
): Promise<{
  items: Array<{ id: string; kitchenStationId: string | null }>;
  detours: ChannelStationDetour[];
}> {
  const rows = await tx.orderItem.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      orderId: scope.orderId,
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
  for (const row of rows) {
    const current = row.kitchenStationId
      ? { id: row.kitchenStationId, station: row.kitchenStation }
      : {
          id: row.product.kitchenStationId,
          station: row.product.kitchenStation,
        };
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
  }
  return { items, detours };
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
 * Abre (ou renova) a pendencia do pedido. Uma por (tipo, pedido externo): evento
 * reentregue e o aceite depois da chegada renovam a mesma linha.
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
  if (input.detours.length === 0) return;
  // O pior desfecho decide o tipo: se uma linha ficou sem comanda possivel, e
  // isso que a pendencia precisa dizer primeiro.
  const stranded = input.detours.some((detour) => detour.kind !== 'DIVERTED');
  const issueType = stranded
    ? CHANNEL_ORDER_WITHOUT_STATION_ISSUE
    : CHANNEL_ORDER_STATION_DIVERTED_ISSUE;
  const actual = {
    reason: issueType,
    orderId: input.orderId,
    items: input.detours,
  } as unknown as Prisma.InputJsonValue;
  const issueKey = `${issueType}:${input.externalId}`;
  await tx.integrationReconciliationIssue.upsert({
    where: {
      connectionId_executionRevision_issueKey: {
        connectionId: connection.id,
        executionRevision: input.executionRevision,
        issueKey,
      },
    },
    create: {
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      executionRevision: input.executionRevision,
      issueKey,
      issueType,
      severity: stranded ? 'CRITICAL' : 'WARNING',
      entityType: IntegrationEntityType.ORDER,
      externalId: input.externalId,
      localEntityType: 'Order',
      localEntityId: input.orderId,
      expected: { kitchenTicketAtProductStation: true },
      actual,
    },
    update: { lastSeenAt: new Date(), actual },
  });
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
