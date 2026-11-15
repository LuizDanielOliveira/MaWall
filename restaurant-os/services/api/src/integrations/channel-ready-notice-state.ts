import {
  OrderStatus,
  ProviderCommandStatus,
  ProviderCommandType,
  type Prisma,
} from '@prisma/client';

/**
 * O AVISO DE PRONTO AO PARCEIRO, COMO A LISTA E O DETALHE O LEEM (pronto pelo
 * tempo, 15/11/2026).
 *
 * Depois do pronto confirmado, o cartao de Prontos da Tela de Tudo precisa
 * dizer o que aconteceu com o aviso ao parceiro sem uma chamada de logistica
 * por pedido: "Avisando o iFood..." enquanto o aviso esta na fila (no maximo
 * 60 s contados de `at`), "Esperando o cliente" quando o parceiro confirmou, e
 * o "Avisar o iFood" de volta quando o aviso falhou ou demorou demais. Quem
 * decide o texto e o painel; este modulo so entrega o fato.
 *
 * Fonte de verdade: a ULTIMA linha `READY_TO_PICKUP` do diario para o pedido
 * externo. A mesma linha nasce do confirmar (iFood com entregador do iFood),
 * da varredura da retirada, do "Avisar o iFood" manual e do eco do parceiro
 * (`partner-sync`, quando o RTP chega pelo polling): qualquer uma delas e o
 * estado do aviso, e a mais nova vence. O reenvio depois de uma falha cria
 * linha nova (outra tentativa logica), e por isso a mais nova e a que conta.
 *
 * So LE. Nada aqui enfileira, reenvia ou muda o diario.
 */

export type ChannelReadyNotice = {
  status: ProviderCommandStatus;
  /** Quando o aviso foi pedido (`createdAt` da linha do diario), em ISO. */
  at: string;
};

export type ChannelReadyNoticeCommandRow = {
  connectionId: string;
  externalId: string;
  status: ProviderCommandStatus;
  createdAt: Date;
};

/**
 * So o pedido que ja saiu da cozinha tem aviso de pronto para mostrar. Antes
 * do pronto o cartao nao fala do aviso, e a consulta nem acontece.
 */
const READY_NOTICE_ORDER_STATUSES: ReadonlySet<string> = new Set<string>([
  OrderStatus.READY,
  OrderStatus.DELIVERED,
]);

export function wantsReadyNotice(order: {
  status: OrderStatus | string;
  channelLink?: unknown;
}): boolean {
  return (
    READY_NOTICE_ORDER_STATUSES.has(order.status) && Boolean(order.channelLink)
  );
}

export function readyNoticeTargetKey(target: {
  connectionId: string;
  externalId: string;
}): string {
  return `${target.connectionId}:${target.externalId}`;
}

/** A linha do diario como a tela a recebe: o status e quando foi pedido. */
export function readyNoticeOf(
  row: Pick<ChannelReadyNoticeCommandRow, 'status' | 'createdAt'>,
): ChannelReadyNotice {
  return { status: row.status, at: row.createdAt.toISOString() };
}

/**
 * A ultima linha `READY_TO_PICKUP` de cada pedido externo, em lote: UMA
 * consulta para a pagina inteira, escopada por conta e filial, e nenhuma
 * quando nao ha alvo.
 */
export async function loadLatestReadyNotices(
  prisma: {
    providerCommandJournal: {
      findMany: (
        args: Prisma.ProviderCommandJournalFindManyArgs,
      ) => Promise<ChannelReadyNoticeCommandRow[]>;
    };
  },
  scope: { tenantId: string; branchId: string },
  targets: ReadonlyArray<{ connectionId: string; externalId: string }>,
): Promise<Map<string, ChannelReadyNotice>> {
  const latest = new Map<string, ChannelReadyNotice>();
  if (targets.length === 0) return latest;
  const rows = await prisma.providerCommandJournal.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      type: ProviderCommandType.READY_TO_PICKUP,
      OR: targets.map((target) => ({
        connectionId: target.connectionId,
        externalId: target.externalId,
      })),
    },
    // `sequence` desempata o mesmo milissegundo de `createdAt` (o eco do
    // parceiro e o reenvio podem nascer no mesmo instante). Fica FORA do
    // `select`: e `bigint` e nao vai a JSON.
    orderBy: [{ createdAt: 'desc' }, { sequence: 'desc' }],
    select: {
      connectionId: true,
      externalId: true,
      status: true,
      createdAt: true,
    },
  });
  for (const row of rows) {
    const key = readyNoticeTargetKey(row);
    // `desc`: a primeira vista por alvo e a mais recente.
    if (!latest.has(key)) latest.set(key, readyNoticeOf(row));
  }
  return latest;
}
