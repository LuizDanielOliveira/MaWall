import type { Prisma } from '@prisma/client';
import {
  loadConsumerCancellationCommandsByTarget,
  resolveConsumerCancellation,
  storedLogisticsTimeline,
  type ChannelConsumerCancellationState,
} from '../integrations/channel-consumer-cancellation';

/**
 * O CANCELAMENTO PEDIDO PELO CLIENTE NA LISTA DE PEDIDOS (Onda 2, S4).
 *
 * O estado mora na linha do tempo do vinculo (`logisticsEvents`, Json) e no
 * diario de decisoes, e ate aqui so a logistica de UM pedido o lia. A fila
 * precisa dele para subir o pedido a "Precisa de voce" com o prazo, sem uma
 * chamada por pedido.
 *
 * NUMERO FIXO DE CONSULTAS POR PAGINA, qualquer que seja o tamanho dela:
 *
 *   1. os vinculos da pagina que TEM um CONSUMER_CANCELLATION_REQUESTED na
 *      linha do tempo (`@>` no jsonb: o Json so viaja para esses poucos);
 *   2. as decisoes do diario desses vinculos, em lote.
 *
 * Pagina sem pedido de canal: nenhuma consulta. Nenhum vinculo com pedido do
 * cliente: so a primeira. A regra e a MESMA funcao da logistica
 * (`resolveConsumerCancellation`); a linha do tempo nunca sai na resposta.
 */
export const CONSUMER_CANCELLATION_REQUESTED =
  'CONSUMER_CANCELLATION_REQUESTED';

/** O que a linha da fila precisa: estado, se pede decisao agora e o prazo. */
export type OrderListConsumerCancellation = {
  state: ChannelConsumerCancellationState;
  /** O cliente pediu e ninguem respondeu, dentro do prazo (= `canDecide`). */
  pending: boolean;
  requestedAt: string;
  /** Prazo para decidir, SE o parceiro o publicou. */
  expiresAt: string | null;
};

type LinkRow = {
  orderId: string | null;
  connectionId: string;
  externalId: string;
  externalStatus: string;
  logisticsEvents: Prisma.JsonValue | null;
};

export type ConsumerCancellationListPrisma = {
  channelOrderLink: {
    findMany: (args: Prisma.ChannelOrderLinkFindManyArgs) => Promise<LinkRow[]>;
  };
} & Parameters<typeof loadConsumerCancellationCommandsByTarget>[0];

export async function loadListConsumerCancellations(
  prisma: ConsumerCancellationListPrisma,
  scope: { tenantId: string; branchId: string },
  orderIds: readonly string[],
  now: Date = new Date(),
): Promise<Map<string, OrderListConsumerCancellation>> {
  const byOrderId = new Map<string, OrderListConsumerCancellation>();
  if (orderIds.length === 0) return byOrderId;
  const links = await prisma.channelOrderLink.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      orderId: { in: [...orderIds] },
      logisticsEvents: {
        array_contains: [{ fullCode: CONSUMER_CANCELLATION_REQUESTED }],
      },
    },
    select: {
      orderId: true,
      connectionId: true,
      externalId: true,
      externalStatus: true,
      logisticsEvents: true,
    },
  });
  if (links.length === 0) return byOrderId;
  const commands = await loadConsumerCancellationCommandsByTarget(
    prisma,
    scope,
    links,
  );
  for (const link of links) {
    if (!link.orderId) continue;
    const resolved = resolveConsumerCancellation({
      timeline: storedLogisticsTimeline(link.logisticsEvents),
      commands: commands.get(`${link.connectionId}:${link.externalId}`) ?? [],
      externalStatus: link.externalStatus,
      now,
    });
    if (!resolved) continue;
    byOrderId.set(link.orderId, {
      state: resolved.state,
      pending: resolved.canDecide,
      requestedAt: resolved.requestedAt,
      expiresAt: resolved.expiresAt,
    });
  }
  return byOrderId;
}
