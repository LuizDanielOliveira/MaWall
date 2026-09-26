import {
  OrderStatus,
  ProviderCommandStatus,
  ProviderCommandType,
  type Prisma,
} from '@prisma/client';
import type { ChannelLogisticsEvent } from './channel-order-materializer';

/**
 * O ESTADO HONESTO DO CANCELAMENTO DE UM PEDIDO DE CANAL.
 *
 * `cancelAccepted` cancela LOCALMENTE na hora (cozinha para, corrida cai) e
 * enfileira REQUEST_CANCELLATION; o veredito do parceiro chega DEPOIS, pelo
 * polling (CAN) ou pelo diario (FAILED/REJECTED). Entre um e outro, o pedido
 * esta CANCELLED aqui e VIVO no iFood — e a tela nao pode dizer "cancelado"
 * como se fosse fato consumado. Este modulo e a unica leitura desse estado:
 * a lista de pedidos (chip no cartao) e o painel (secao + "Reabrir") leem a
 * MESMA funcao, senao as duas telas divergem na primeira correcao.
 *
 * Fonte de verdade: a ultima linha REQUEST_CANCELLATION do diario para o
 * pedido externo + o `externalStatus` do vinculo + a linha do tempo.
 */

/**
 * Tipo da pendencia (IntegrationReconciliationIssue) que o drain abre quando
 * o REQUEST_CANCELLATION volta FAILED/REJECTED, e que o "Reabrir" resolve.
 * Vive aqui (e nao no sync) porque o sync importa o servico de revisao —
 * importar de volta fecharia um ciclo de modulos.
 */
export const CANCELLATION_REFUSED_ISSUE_TYPE =
  'CANCELLATION_REFUSED_BY_PARTNER';

export type ChannelCancellationState =
  /** Pedido ao parceiro em voo, ou aceito (202) sem veredito ainda. */
  | 'REQUESTED'
  /** O parceiro cancelou (CAN): fato consumado. */
  | 'CANCELLED_BY_PARTNER'
  /** O parceiro recusou (4xx no POST, ou CANCELLATION_REQUEST_FAILED). */
  | 'REFUSED_BY_PARTNER'
  /** O parceiro NAO confirmou (timeout/esgotado): efeito desconhecido. */
  | 'UNCONFIRMED_BY_PARTNER'
  /** A intencao nunca saiu (adapter sem suporte): o parceiro nao sabe. */
  | 'NOT_DELIVERED_TO_PARTNER';

export type ChannelCancellationCommandRow = {
  id: string;
  status: ProviderCommandStatus;
  payload: Prisma.JsonValue | null;
  createdAt: Date;
  lastError: string | null;
  lastErrorAt: Date | null;
  respondedAt: Date | null;
  abandonReason: string | null;
};

export type ChannelCancellationPreviousState = {
  orderStatus: OrderStatus;
  items: Array<{ id: string; status: string }>;
  tickets: Array<{ id: string; status: string }>;
  delivery: { id: string; status: string } | null;
};

export type ChannelCancellation = {
  state: ChannelCancellationState;
  commandStatus: ProviderCommandStatus | null;
  requestedAt: string | null;
  /** Id do usuario que pediu (o nome e resolvido por quem responde a rota). */
  requestedBy: string | null;
  reason: string | null;
  cancellationCode: string | null;
  /** Motivo do parceiro (lastError do diario) quando recusou/nao confirmou. */
  partnerReason: string | null;
  /** "Reabrir pedido" faz sentido: o parceiro NAO cancelou e ha estado anterior. */
  canReopen: boolean;
};

const TERMINAL_REFUSALS = new Set<ProviderCommandStatus>([
  ProviderCommandStatus.FAILED,
  ProviderCommandStatus.REJECTED,
]);

export const PARTNER_CANCELLED_STATUSES = new Set(['CANCELLED', 'CAN']);

function payloadOf(row: ChannelCancellationCommandRow | null) {
  return row && row.payload && typeof row.payload === 'object'
    ? (row.payload as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** O estado anterior guardado no payload do comando, saneado. */
export function previousStateOf(
  row: ChannelCancellationCommandRow | null,
): ChannelCancellationPreviousState | null {
  const raw = payloadOf(row).previousState;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const state = raw as Record<string, unknown>;
  const orderStatus = text(state.orderStatus);
  if (
    !orderStatus ||
    !(Object.values(OrderStatus) as string[]).includes(orderStatus)
  ) {
    return null;
  }
  const list = (value: unknown) =>
    Array.isArray(value)
      ? value.flatMap((entry) => {
          if (!entry || typeof entry !== 'object') return [];
          const id = text((entry as Record<string, unknown>).id);
          const status = text((entry as Record<string, unknown>).status);
          return id && status ? [{ id, status }] : [];
        })
      : [];
  const delivery =
    state.delivery && typeof state.delivery === 'object'
      ? (() => {
          const id = text((state.delivery as Record<string, unknown>).id);
          const status = text(
            (state.delivery as Record<string, unknown>).status,
          );
          return id && status ? { id, status } : null;
        })()
      : null;
  return {
    orderStatus: orderStatus as OrderStatus,
    items: list(state.items),
    tickets: list(state.tickets),
    delivery,
  };
}

/**
 * Resolve o estado. `null` quando NAO ha cancelamento de canal em curso: o
 * pedido esta vivo, ou foi cancelado sem passar pelo parceiro (pedido
 * reclassificado a mao, sem diario).
 */
export function resolveChannelCancellation(input: {
  orderStatus: OrderStatus;
  externalStatus: string | null;
  command: ChannelCancellationCommandRow | null;
  timeline: readonly ChannelLogisticsEvent[];
}): ChannelCancellation | null {
  const partnerCancelled = PARTNER_CANCELLED_STATUSES.has(
    String(input.externalStatus ?? '').toUpperCase(),
  );
  if (input.orderStatus !== OrderStatus.CANCELLED) return null;
  if (!input.command && !partnerCancelled) return null;

  const row = input.command;
  const payload = payloadOf(row);
  const partnerRefusedByEvent = input.timeline.some(
    (event) => event.fullCode === 'CANCELLATION_REQUEST_FAILED',
  );

  let state: ChannelCancellationState;
  if (partnerCancelled) {
    state = 'CANCELLED_BY_PARTNER';
  } else if (!row) {
    return null;
  } else if (row.status === ProviderCommandStatus.REJECTED) {
    state = 'REFUSED_BY_PARTNER';
  } else if (row.status === ProviderCommandStatus.FAILED) {
    state = 'UNCONFIRMED_BY_PARTNER';
  } else if (row.status === ProviderCommandStatus.ABANDONED) {
    state = 'NOT_DELIVERED_TO_PARTNER';
  } else if (partnerRefusedByEvent) {
    // O POST foi aceito (202) e o parceiro recusou DEPOIS, pelo evento.
    state = 'REFUSED_BY_PARTNER';
  } else {
    state = 'REQUESTED';
  }

  const canReopen =
    !partnerCancelled &&
    row !== null &&
    (TERMINAL_REFUSALS.has(row.status) ||
      (row.status === ProviderCommandStatus.SUCCEEDED &&
        partnerRefusedByEvent)) &&
    previousStateOf(row) !== null;

  return {
    state,
    commandStatus: row?.status ?? null,
    requestedAt:
      text(payload.requestedAt) ?? row?.createdAt.toISOString() ?? null,
    requestedBy: text(payload.requestedBy),
    reason: text(payload.description) ?? text(payload.reason),
    cancellationCode: text(payload.code),
    partnerReason:
      row && (TERMINAL_REFUSALS.has(row.status) || partnerRefusedByEvent)
        ? (row.lastError ?? null)
        : row?.status === ProviderCommandStatus.ABANDONED
          ? (row.abandonReason ?? null)
          : null,
    canReopen,
  };
}

/**
 * Eventos SINTETICOS para a linha do tempo: o pedido de cancelamento feito
 * daqui e a recusa que chegou pelo diario (4xx/timeout), que o parceiro
 * nunca publica como evento. So entram quando o parceiro NAO publicou o
 * equivalente — duas linhas iguais a segundos de distancia seriam ruido.
 */
export function syntheticCancellationEvents(
  command: ChannelCancellationCommandRow | null,
  timeline: readonly ChannelLogisticsEvent[],
): ChannelLogisticsEvent[] {
  if (!command) return [];
  const has = (fullCode: string) =>
    timeline.some((event) => event.fullCode === fullCode);
  const events: ChannelLogisticsEvent[] = [];
  const payload = payloadOf(command);
  if (!has('CANCELLATION_REQUESTED')) {
    events.push({
      fullCode: 'CANCELLATION_REQUESTED',
      at: text(payload.requestedAt) ?? command.createdAt.toISOString(),
      metadata: { source: 'LOCAL' },
    });
  }
  if (
    TERMINAL_REFUSALS.has(command.status) &&
    !has('CANCELLATION_REQUEST_FAILED')
  ) {
    events.push({
      fullCode: 'CANCELLATION_REQUEST_FAILED',
      at: (
        command.lastErrorAt ??
        command.respondedAt ??
        command.createdAt
      ).toISOString(),
      metadata: { source: 'LOCAL' },
    });
  }
  return events;
}

/** A ultima linha REQUEST_CANCELLATION de cada pedido externo, em lote. */
export async function loadLatestCancellationCommands(
  prisma: {
    providerCommandJournal: {
      findMany: (args: Prisma.ProviderCommandJournalFindManyArgs) => Promise<
        Array<
          ChannelCancellationCommandRow & {
            connectionId: string;
            externalId: string;
          }
        >
      >;
    };
  },
  scope: { tenantId: string; branchId: string },
  targets: ReadonlyArray<{ connectionId: string; externalId: string }>,
): Promise<Map<string, ChannelCancellationCommandRow>> {
  const latest = new Map<string, ChannelCancellationCommandRow>();
  if (targets.length === 0) return latest;
  const rows = await prisma.providerCommandJournal.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      type: ProviderCommandType.REQUEST_CANCELLATION,
      OR: targets.map((target) => ({
        connectionId: target.connectionId,
        externalId: target.externalId,
      })),
    },
    // `sequence` desempata o mesmo milissegundo de `createdAt`: dois pedidos
    // de cancelamento do mesmo alvo no mesmo instante nao podem sortear qual
    // e "o mais recente". Fica FORA do `select` (e `bigint`, nao vai a JSON).
    orderBy: [{ createdAt: 'desc' }, { sequence: 'desc' }],
    select: {
      id: true,
      connectionId: true,
      externalId: true,
      status: true,
      payload: true,
      createdAt: true,
      lastError: true,
      lastErrorAt: true,
      respondedAt: true,
      abandonReason: true,
    },
  });
  for (const row of rows) {
    const key = cancellationTargetKey(row);
    // `desc`: a primeira vista por alvo e a mais recente.
    if (!latest.has(key)) latest.set(key, row);
  }
  return latest;
}

export function cancellationTargetKey(target: {
  connectionId: string;
  externalId: string;
}): string {
  return `${target.connectionId}:${target.externalId}`;
}
