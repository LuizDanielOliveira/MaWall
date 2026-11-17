import {
  ProviderCommandStatus,
  type Prisma,
  type ProviderCommandType,
} from '@prisma/client';
import type { ChannelLogisticsEvent } from './channel-order-materializer';

/**
 * O PEDIDO DE CANCELAMENTO DO CLIENTE (CONSUMER_CANCELLATION_REQUESTED) e a
 * resposta da loja a ele.
 *
 * Ate 22/08/2026 o evento entrava na linha do tempo e parava ali: nao havia
 * comando, rota nem card — a loja nunca respondia, o parceiro decidia sozinho
 * por decurso de prazo e a loja era penalizada. Este modulo e a UNICA leitura
 * desse estado (painel do pedido e rota de decisao leem a mesma funcao).
 *
 * Fonte de verdade: o ultimo CONSUMER_CANCELLATION_REQUESTED da linha do tempo
 * (com os lembretes do mesmo CANCEL_CODE contados desde o primeiro),
 * o que veio DEPOIS dele (ACCEPTED/DENIED/CANCELLED) e a ultima linha
 * ACCEPT_/DENY_CONSUMER_CANCELLATION do diario para o pedido.
 */

/**
 * Literais por string: entram no enum pela migration
 * `consumer_cancellation_commands`. Cast duplo (mesmo padrao do adapter) para
 * compilar antes E depois de o client regenerar.
 */
export const ACCEPT_CONSUMER_CANCELLATION_COMMAND =
  'ACCEPT_CONSUMER_CANCELLATION' as unknown as ProviderCommandType;
export const DENY_CONSUMER_CANCELLATION_COMMAND =
  'DENY_CONSUMER_CANCELLATION' as unknown as ProviderCommandType;

export type ChannelConsumerCancellationState =
  /** O cliente pediu e a loja ainda nao respondeu: decidir ANTES do prazo. */
  | 'PENDING'
  /** A decisao esta no diario (em voo ou aceita pelo parceiro, 202). */
  | 'DECISION_SENT'
  /** O parceiro recusou/nao confirmou a decisao (409 = ja decidido, 4xx, timeout). */
  | 'DECISION_REFUSED'
  /** O parceiro publicou CONSUMER_CANCELLATION_ACCEPTED (ou o CAN). */
  | 'ACCEPTED'
  /** O parceiro publicou CONSUMER_CANCELLATION_DENIED. */
  | 'DENIED'
  /** O prazo informado pelo parceiro venceu sem decisao: ele decide sozinho. */
  | 'EXPIRED';

export type ChannelConsumerCancellation = {
  state: ChannelConsumerCancellationState;
  requestedAt: string;
  /** CANCEL_REASON / CANCEL_CODE / CANCEL_STAGE do evento, quando vieram. */
  reason: string | null;
  code: string | null;
  stage: string | null;
  /** Prazo para decidir, SE o evento trouxe um (o contrato nao o garante). */
  expiresAt: string | null;
  decision: 'ACCEPT' | 'DENY' | null;
  commandStatus: ProviderCommandStatus | null;
  /** Motivo do parceiro (lastError do diario) quando a decisao foi recusada. */
  partnerReason: string | null;
  /** Os dois botoes fazem sentido: pendente, dentro do prazo e sem decisao. */
  canDecide: boolean;
};

export type ConsumerCancellationCommandRow = {
  id: string;
  type: ProviderCommandType;
  status: ProviderCommandStatus;
  createdAt: Date;
  lastError: string | null;
  abandonReason: string | null;
};

const EXPIRES_AT_KEYS = ['expiresAt', 'EXPIRES_AT'] as const;

function readExpiresAt(metadata: Record<string, string> | undefined) {
  if (!metadata) return null;
  for (const key of EXPIRES_AT_KEYS) {
    const value = metadata[key];
    if (typeof value === 'string' && Number.isFinite(Date.parse(value))) {
      return new Date(value).toISOString();
    }
  }
  return null;
}

const SETTLED_BY_PARTNER = new Set([
  'CONSUMER_CANCELLATION_ACCEPTED',
  'CONSUMER_CANCELLATION_DENIED',
  'CANCELLED',
]);

const REFUSED_COMMAND_STATUSES = new Set<ProviderCommandStatus>([
  ProviderCommandStatus.FAILED,
  ProviderCommandStatus.REJECTED,
  ProviderCommandStatus.ABANDONED,
]);

export function resolveConsumerCancellation(input: {
  timeline: readonly ChannelLogisticsEvent[];
  /** Linhas ACCEPT_/DENY_CONSUMER_CANCELLATION do pedido, qualquer ordem. */
  commands: readonly ConsumerCancellationCommandRow[];
  externalStatus: string | null;
  now?: Date;
}): ChannelConsumerCancellation | null {
  const ordered = [...input.timeline].sort((left, right) =>
    left.at.localeCompare(right.at),
  );
  let requestIndex = -1;
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    if (ordered[index].fullCode === 'CONSUMER_CANCELLATION_REQUESTED') {
      requestIndex = index;
      break;
    }
  }
  if (requestIndex < 0) return null;
  // O LEMBRETE nao e pedido novo (H2-1, 16/11/2026). A 99Food reenvia o
  // orderCancelApply a cada 2 minutos com o MESMO apply_id (CANCEL_CODE) e
  // outro timestamp, e o corpo diferente vira evento novo na linha do tempo.
  // Lido como "o ultimo", ele reabria um pedido ja negado (a negativa ficava
  // antes dele) e o aviso de pronto ficava segurado para sempre. O pedido e
  // o PRIMEIRO da sequencia com o mesmo codigo; um desfecho do parceiro no
  // meio ou outro codigo encerram a sequencia (o iFood repete o codigo do
  // MOTIVO em pedidos diferentes, sempre com o desfecho entre eles).
  const requestCode = ordered[requestIndex].metadata?.CANCEL_CODE;
  if (requestCode) {
    for (let index = requestIndex - 1; index >= 0; index -= 1) {
      const event = ordered[index];
      if (SETTLED_BY_PARTNER.has(event.fullCode)) break;
      if (event.fullCode !== 'CONSUMER_CANCELLATION_REQUESTED') continue;
      if (event.metadata?.CANCEL_CODE !== requestCode) break;
      requestIndex = index;
    }
  }
  const request = ordered[requestIndex];
  const base = {
    requestedAt: request.at,
    reason: request.metadata?.CANCEL_REASON ?? null,
    code: request.metadata?.CANCEL_CODE ?? null,
    stage: request.metadata?.CANCEL_STAGE ?? null,
    expiresAt: readExpiresAt(request.metadata),
  };

  // O parceiro ja publicou o desfecho: vence qualquer coisa que o diario diga.
  const settled = ordered
    .slice(requestIndex + 1)
    .find((event) => SETTLED_BY_PARTNER.has(event.fullCode));
  if (settled || input.externalStatus === 'CANCELLED') {
    return {
      ...base,
      state:
        settled?.fullCode === 'CONSUMER_CANCELLATION_DENIED'
          ? 'DENIED'
          : 'ACCEPTED',
      decision: null,
      commandStatus: null,
      partnerReason: null,
      canDecide: false,
    };
  }

  // A decisao da loja, se houve uma DEPOIS deste pedido (a chave do diario e
  // por tipo e pedido: uma decisao de um pedido anterior do mesmo cliente no
  // mesmo pedido externo seria mais antiga que o evento).
  const requestedAtMs = Date.parse(request.at);
  const command = [...input.commands]
    .filter((row) => row.createdAt.getTime() >= requestedAtMs)
    .sort(
      (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
    )[0];
  if (command) {
    const decision =
      (command.type as string) === 'ACCEPT_CONSUMER_CANCELLATION'
        ? 'ACCEPT'
        : 'DENY';
    if (REFUSED_COMMAND_STATUSES.has(command.status)) {
      return {
        ...base,
        state: 'DECISION_REFUSED',
        decision,
        commandStatus: command.status,
        partnerReason: command.lastError ?? command.abandonReason ?? null,
        canDecide: false,
      };
    }
    return {
      ...base,
      state: 'DECISION_SENT',
      decision,
      commandStatus: command.status,
      partnerReason: null,
      canDecide: false,
    };
  }

  const nowMs = (input.now ?? new Date()).getTime();
  if (base.expiresAt && Date.parse(base.expiresAt) <= nowMs) {
    return {
      ...base,
      state: 'EXPIRED',
      decision: null,
      commandStatus: null,
      partnerReason: null,
      canDecide: false,
    };
  }
  return {
    ...base,
    state: 'PENDING',
    decision: null,
    commandStatus: null,
    partnerReason: null,
    canDecide: true,
  };
}

/** As linhas de decisao do diario para UM pedido externo. */
export async function loadConsumerCancellationCommands(
  prisma: {
    providerCommandJournal: {
      findMany: (
        args: Prisma.ProviderCommandJournalFindManyArgs,
      ) => Promise<ConsumerCancellationCommandRow[]>;
    };
  },
  scope: { tenantId: string; branchId: string },
  target: { connectionId: string; externalId: string },
): Promise<ConsumerCancellationCommandRow[]> {
  return prisma.providerCommandJournal.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: target.connectionId,
      externalId: target.externalId,
      type: {
        in: [
          ACCEPT_CONSUMER_CANCELLATION_COMMAND,
          DENY_CONSUMER_CANCELLATION_COMMAND,
        ],
      },
    },
    // `sequence` desempata o mesmo milissegundo de `createdAt`: a decisao
    // "mais recente" entre ACCEPT e DENY nao pode ser sorteio. Fica FORA do
    // `select` de proposito — e `bigint`, e nao serializa em JSON.
    orderBy: [{ createdAt: 'desc' }, { sequence: 'desc' }],
    select: {
      id: true,
      type: true,
      status: true,
      createdAt: true,
      lastError: true,
      abandonReason: true,
    },
  });
}

/**
 * A linha do tempo GUARDADA no vinculo (`ChannelOrderLink.logisticsEvents`,
 * um Json), saneada: so entra evento com `fullCode` e `at` em texto. Mesma
 * leitura para a logistica (`ChannelOrderReviewService`) e para a LISTA de
 * pedidos, que resolve o cancelamento do cliente sem passar pelo servico de
 * revisao.
 */
export function storedLogisticsTimeline(
  stored: unknown,
): ChannelLogisticsEvent[] {
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return [];
    }
    const event = entry as Record<string, unknown>;
    if (typeof event.fullCode !== 'string' || typeof event.at !== 'string') {
      return [];
    }
    const metadata =
      event.metadata &&
      typeof event.metadata === 'object' &&
      !Array.isArray(event.metadata)
        ? (event.metadata as Record<string, string>)
        : undefined;
    return [
      {
        fullCode: event.fullCode,
        at: event.at,
        ...(metadata ? { metadata } : {}),
      },
    ];
  });
}

/**
 * As linhas de decisao do diario para VARIOS pedidos externos, numa consulta
 * so — a versao em lote de `loadConsumerCancellationCommands`, para a lista.
 * Chave: `connectionId:externalId`.
 */
export async function loadConsumerCancellationCommandsByTarget(
  prisma: {
    providerCommandJournal: {
      findMany: (args: Prisma.ProviderCommandJournalFindManyArgs) => Promise<
        Array<
          ConsumerCancellationCommandRow & {
            connectionId: string;
            externalId: string;
          }
        >
      >;
    };
  },
  scope: { tenantId: string; branchId: string },
  targets: ReadonlyArray<{ connectionId: string; externalId: string }>,
): Promise<Map<string, ConsumerCancellationCommandRow[]>> {
  const byTarget = new Map<string, ConsumerCancellationCommandRow[]>();
  if (targets.length === 0) return byTarget;
  const rows = await prisma.providerCommandJournal.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      type: {
        in: [
          ACCEPT_CONSUMER_CANCELLATION_COMMAND,
          DENY_CONSUMER_CANCELLATION_COMMAND,
        ],
      },
      OR: targets.map((target) => ({
        connectionId: target.connectionId,
        externalId: target.externalId,
      })),
    },
    orderBy: [{ createdAt: 'desc' }, { sequence: 'desc' }],
    select: {
      id: true,
      connectionId: true,
      externalId: true,
      type: true,
      status: true,
      createdAt: true,
      lastError: true,
      abandonReason: true,
    },
  });
  for (const { connectionId, externalId, ...row } of rows) {
    const key = `${connectionId}:${externalId}`;
    const list = byTarget.get(key) ?? [];
    list.push(row);
    byTarget.set(key, list);
  }
  return byTarget;
}
