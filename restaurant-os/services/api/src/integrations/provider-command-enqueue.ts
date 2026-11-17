import {
  IntegrationEntityType,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  ProviderCommandStatus,
  ProviderCommandType,
  type Prisma,
} from '@prisma/client';
import {
  isChannelOrderOrigin,
  isPartnerDelivery,
  NINETYNINE_FOOD_DELIVERED_BY,
} from '../orders/channel-origin';
import { CHANNEL_LEFT_KITCHEN_STATUSES } from './channel-left-kitchen';
import {
  ACCEPT_CONSUMER_CANCELLATION_COMMAND,
  DENY_CONSUMER_CANCELLATION_COMMAND,
  loadConsumerCancellationCommands,
  resolveConsumerCancellation,
  storedLogisticsTimeline,
  type ChannelConsumerCancellation,
  type ConsumerCancellationCommandRow,
} from './channel-consumer-cancellation';
import { preparationStartsInFuture } from './channel-order-materializer';
import type { AuthorityPolicyInput } from './integration-authority';
import { resolveKillSwitch } from './integration-kill-switch';
import { deriveCommandIdempotencyKey } from './provider-command-journal';

/**
 * O COMANDO PARA O PARCEIRO, FORA DO SERVICO DE REVISAO (pronto pelo tempo,
 * 15/11/2026).
 *
 * Ate aqui a unica porta que escrevia no diario de comandos dentro de uma
 * transacao de negocio era o metodo privado `enqueueProviderCommand` de
 * `ChannelOrderReviewService`. O confirmar do pronto (cozinha) precisa da
 * MESMA escrita, na transacao dele, e nao pode importar o servico de revisao
 * (o modulo de integracoes ja importa o de entrega e o de estoque; a cozinha
 * importando integracoes fecharia um ciclo de modulo). Funcoes livres, sem
 * injecao: quem chama passa a transacao.
 *
 * Duas pecas moram aqui:
 *
 * - `enqueueProviderCommandWithin`: a escrita no diario (o servico de revisao
 *   delega para ela), com `ON CONFLICT DO NOTHING` desde 16/11/2026.
 * - `readySignalPlan`: a UNICA resposta para "este pronto avisa o parceiro, e
 *   como?". O confirmar do pronto e o "Avisar o iFood" manual leem a mesma
 *   tabela, e por isso a tela, o botao e o servidor nunca discordam.
 */

/** O alvo do comando no parceiro, como o vinculo do pedido o guarda. */
export type ProviderCommandLink = {
  connectionId: string;
  merchantRef: string;
  externalId: string;
};

export type EnqueueProviderCommandOptions = {
  payload?: Record<string, unknown>;
  /**
   * Comando que JA NASCE encerrado com motivo humano (ABANDONED): o caso e
   * o adapter conhecido sem suporte ao comando. A intencao fica registrada
   * e visivel como terminal, nunca como um PENDING que nenhum drain elegera.
   */
  disposition?: { abandonReason: string };
  /**
   * RECOMECO deliberado (ver `deriveCommandIdempotencyKey`). Com epoch 0 a
   * escrita encontraria a linha antiga e nao enfileiraria nada.
   */
  attemptEpoch?: number;
  /** Quem pediu, para o diario. Padrao: a revisao de canal, como antes. */
  requestedBy?: string;
};

type EnqueueDb = Pick<
  Prisma.TransactionClient,
  | 'integrationConnection'
  | 'integrationExternalRecord'
  | 'providerCommandJournal'
>;

/**
 * Escreve a intencao no diario de comandos, na transacao de quem chama.
 * Devolve se ESTA chamada gravou a linha.
 *
 * A linha que ja existe (mesma chave) NAO reabre: reenfileirar confirmaria de
 * novo um pedido que o parceiro ja aceitou. O reenvio deliberado usa
 * `attemptEpoch`, que muda a chave.
 *
 * `INSERT ... ON CONFLICT DO NOTHING` (`createMany` com `skipDuplicates`), e
 * nao upsert (H1-2 e H1-3, 16/11/2026). O upsert do Prisma com `update: {}`
 * nao vira `ON CONFLICT` no banco: e um SELECT e depois um INSERT. Dois
 * aparelhos tocando "Avisar o iFood" juntos liam "nao existe" e o INSERT do
 * segundo estourava P2002 na chave unica (medido: [202, 500]). O
 * `ON CONFLICT` espera a outra transacao e, com a linha ja gravada, nao faz
 * nada: `count` 0, sem erro, e quem chama sabe que nao foi ele quem gravou.
 */
export async function enqueueProviderCommandWithin(
  tx: EnqueueDb,
  link: ProviderCommandLink | null,
  type: ProviderCommandType,
  options: EnqueueProviderCommandOptions = {},
): Promise<boolean> {
  // Pedido de canal sem vinculo nao tem para quem mandar comando. Acontece
  // com pedido reclassificado a mao; seguir sem enfileirar e correto.
  if (!link) return false;

  const scope = await tx.integrationConnection.findUniqueOrThrow({
    where: { id: link.connectionId },
    select: {
      tenantId: true,
      branchId: true,
      executionRevision: true,
      provider: true,
    },
  });
  const source =
    scope.provider === 'ifood'
      ? await tx.integrationExternalRecord.findFirst({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            connectionId: link.connectionId,
            entityType: 'ORDER',
            externalId: link.externalId,
            executionRevision: scope.executionRevision,
            committedAt: { not: null },
          },
          orderBy: { ingestedAt: 'desc' },
          select: { executionRevision: true },
        })
      : null;
  const idempotencyKey = deriveCommandIdempotencyKey({
    connectionId: link.connectionId,
    merchantRef: link.merchantRef,
    externalId: link.externalId,
    type,
    ...(options.attemptEpoch ? { attemptEpoch: options.attemptEpoch } : {}),
  });
  const written = await tx.providerCommandJournal.createMany({
    data: [
      {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        connectionId: link.connectionId,
        merchantRef: link.merchantRef,
        externalId: link.externalId,
        type,
        idempotencyKey,
        payload: options.payload as Prisma.InputJsonValue,
        requestedBy: options.requestedBy ?? 'revisao-de-canal',
        executionRevision: source?.executionRevision,
        ...(options.disposition
          ? {
              status: ProviderCommandStatus.ABANDONED,
              abandonReason: options.disposition.abandonReason,
            }
          : {}),
      },
    ],
    // Ja existe (connectionId, idempotencyKey): nao reabre e nao estoura.
    // Reenfileirar confirmaria de novo um pedido que o parceiro ja aceitou.
    skipDuplicates: true,
  });
  return written.count > 0;
}

// ===== O aviso de pronto ao parceiro =========================================

/**
 * O que o confirmar do pronto diz que aconteceu com o parceiro:
 *
 * - `IFOOD_COURIER_QUEUED`: o readyToPickup do iFood esta no diario (nesta
 *   transacao ou de antes): o entregador do iFood vem buscar.
 * - `PARTNER_SWEEP`: retirada ou salao do parceiro. A varredura
 *   (`notifyReadyForPickupOrders`) avisa, como no pronto da cozinha.
 * - `ON_DISPATCH`: entrega com motoboy da loja. O parceiro so e avisado na
 *   saida (Despachar).
 * - `MANUAL`: nada saiu; quem pode toca "Avisar" depois (99Food com
 *   entregador dela, ou uma condicao da linha 7 que faltou).
 * - `HELD`: ha cancelamento aberto. Nada avisa o parceiro (trava 3).
 * - `NONE`: nao ha a quem avisar, ou o parceiro ja sabe.
 */
export type ReadySignalNotice =
  | 'IFOOD_COURIER_QUEUED'
  | 'PARTNER_SWEEP'
  | 'ON_DISPATCH'
  | 'MANUAL'
  | 'HELD'
  | 'NONE';

/**
 * Status do vinculo em que o PARCEIRO ja sabe que o pedido esta pronto: o
 * codigo curto do evento (RTP), o status do registro do iFood
 * (READY_TO_PICKUP) e o da 99Food (READY, o eco de `orderReady`).
 */
export const PARTNER_READY_EXTERNAL_STATUSES: readonly string[] = [
  'RTP',
  'READY_TO_PICKUP',
  'READY',
];

/**
 * O parceiro ja passou do pronto: ele mesmo publicou o pronto, ou a comida
 * ja saiu (despachado, concluido ou cancelado). Mandar readyToPickup a um
 * pedido assim e comando sem sentido, e o erro do parceiro entra na metrica
 * de uso indevido.
 */
export function partnerPastReady(
  externalStatus: string | null | undefined,
): boolean {
  if (!externalStatus) return false;
  return (
    PARTNER_READY_EXTERNAL_STATUSES.includes(externalStatus) ||
    CHANNEL_LEFT_KITCHEN_STATUSES.includes(externalStatus)
  );
}

/**
 * O pedido de cancelamento do CLIENTE segura o aviso de pronto?
 *
 * A fonte e a mesma do `consumerCancellation` da lista e da logistica
 * (`resolveConsumerCancellation`). Segura enquanto o pedido NAO estiver
 * resolvido a favor de seguir:
 *
 * - PENDING: a loja ainda precisa responder;
 * - EXPIRED: o prazo venceu e o parceiro decide sozinho (pode cancelar);
 * - ACCEPTED, ou a loja aceitou (DECISION_SENT com ACCEPT): vai cancelar;
 * - DECISION_REFUSED: a resposta da loja nao valeu, o desfecho e do parceiro.
 *
 * Solta so com o pedido negado: DENIED publicado pelo parceiro, ou a negativa
 * da loja no diario (DECISION_SENT com DENY). Sem pedido do cliente, solta.
 */
export function consumerCancellationHoldsReady(
  cancellation: ChannelConsumerCancellation | null,
): boolean {
  if (!cancellation) return false;
  if (cancellation.state === 'DENIED') return false;
  if (
    cancellation.state === 'DECISION_SENT' &&
    cancellation.decision === 'DENY'
  ) {
    return false;
  }
  return true;
}

/** Desfecho definitivo de uma linha READY_TO_PICKUP: so outra linha reenvia. */
const READY_COMMAND_REFUSED: readonly ProviderCommandStatus[] = [
  ProviderCommandStatus.REJECTED,
  ProviderCommandStatus.FAILED,
  ProviderCommandStatus.ABANDONED,
];

/**
 * O que fazer no diario com o readyToPickup deste vinculo.
 *
 * - Nenhuma linha: `ENQUEUE` com epoch 0 (a mesma chave da varredura e do
 *   botao do passe: os tres nunca mandam dois).
 * - A ultima linha REJECTED, FAILED ou ABANDONED: `ENQUEUE` com o epoch igual
 *   a contagem das linhas. Sem o epoch o upsert achava a linha recusada e nao
 *   escrevia nada, e o "Avisar o iFood" respondia sucesso sem avisar ninguem.
 * - A ultima PENDING, IN_FLIGHT ou SUCCEEDED: `KEEP`. Ja esta na fila ou ja
 *   valeu; uma segunda linha seria um segundo aviso.
 */
export type ReadyCommandStep =
  | { kind: 'ENQUEUE'; attemptEpoch: number }
  | { kind: 'KEEP'; status: ProviderCommandStatus };

export function readyCommandStep(
  /** As linhas READY_TO_PICKUP do vinculo, da mais nova para a mais velha. */
  rows: ReadonlyArray<{ status: ProviderCommandStatus }>,
): ReadyCommandStep {
  const latest = rows[0];
  if (!latest) return { kind: 'ENQUEUE', attemptEpoch: 0 };
  if (READY_COMMAND_REFUSED.includes(latest.status)) {
    return { kind: 'ENQUEUE', attemptEpoch: rows.length };
  }
  return { kind: 'KEEP', status: latest.status };
}

/** O vinculo do pedido, com o que o aviso de pronto precisa ler. */
export type ReadySignalLink = ProviderCommandLink & {
  externalStatus: string;
  deliveredBy: string | null;
  preparationStartAt: Date | null;
};

/** O que `readySignalPlan` le do banco, ja resolvido. */
export type ReadySignalFacts = {
  /** O status do pedido NA transacao de quem chama (READY depois do toque). */
  orderStatus: OrderStatus;
  origin: OrderOrigin;
  channel: OrderChannel;
  link: ReadySignalLink | null;
  /** O pedido de cancelamento do cliente, pela funcao da lista. */
  consumerCancellation: ChannelConsumerCancellation | null;
  /** REQUEST_CANCELLATION nosso em PENDING ou IN_FLIGHT. */
  cancellationRequestOpen: boolean;
  /** Algum ACCEPT_ORDER fora de SUCCEEDED (o parceiro ainda nao confirmou). */
  acceptPending: boolean;
  /**
   * A conexao esta viva (ACTIVE ou DEGRADED) e a matriz deixa mandar comando
   * ao parceiro: o kill switch do escoamento (`resolveKillSwitch`).
   */
  mayCommandProvider: boolean;
  /** As linhas READY_TO_PICKUP do vinculo, da mais nova para a mais velha. */
  readyCommands: ReadonlyArray<{ status: ProviderCommandStatus }>;
};

/** Ha cancelamento aberto: o do cliente ou o nosso, ainda sem desfecho. */
export function readySignalHeld(facts: ReadySignalFacts): boolean {
  return (
    facts.cancellationRequestOpen ||
    consumerCancellationHoldsReady(facts.consumerCancellation)
  );
}

export type ReadySignalDecision = {
  notice: ReadySignalNotice;
  /** So na linha 7; nas outras, nada vai ao diario daqui. */
  command: ReadyCommandStep | null;
};

/**
 * A TABELA DO AVISO DE PRONTO (plano, secao 1.4). A primeira linha que casar
 * decide; a ordem e a regra.
 *
 * 1. Sem vinculo de marketplace (painel, loja online), ou canal sem aviso de
 *    pronto no parceiro: `NONE`.
 * 2. O parceiro ja passou do pronto (`partnerPastReady`): `NONE`.
 * 3. Cancelamento aberto (`readySignalHeld`): `HELD`.
 * 4. Retirada ou salao de marketplace: `PARTNER_SWEEP` (a varredura avisa).
 * 5. Entrega com motoboy da loja: `ON_DISPATCH`.
 * 6. Entrega com entregador da 99Food: `MANUAL`, NUNCA comando daqui (o que
 *    a 99Food faz com o aviso na entrega dela nao foi medido).
 * 7. iFood com entregador do iFood, pedido PRONTO nesta transacao, preparo
 *    ja liberado, conexao viva e comando permitido pela matriz (o kill
 *    switch do escoamento), aceite confirmado no parceiro e quem tocou com
 *    `order.notify_ready`: `IFOOD_COURIER_QUEUED`, com o passo do diario de
 *    `readyCommandStep`.
 * 8. A linha 7 sem alguma condicao: `MANUAL`.
 */
export function planReadySignal(
  facts: ReadySignalFacts,
  context: { mayNotifyReady: boolean; now?: Date },
): ReadySignalDecision {
  const link = facts.link;
  if (!link || !isChannelOrderOrigin(facts.origin)) {
    return { notice: 'NONE', command: null };
  }
  const pickup =
    facts.channel === OrderChannel.TAKEAWAY ||
    facts.channel === OrderChannel.DINE_IN;
  if (!pickup && facts.channel !== OrderChannel.DELIVERY) {
    return { notice: 'NONE', command: null };
  }
  if (partnerPastReady(link.externalStatus)) {
    return { notice: 'NONE', command: null };
  }
  if (readySignalHeld(facts)) return { notice: 'HELD', command: null };
  if (pickup) return { notice: 'PARTNER_SWEEP', command: null };
  if (!isPartnerDelivery(link.deliveredBy)) {
    return { notice: 'ON_DISPATCH', command: null };
  }
  if (
    link.deliveredBy === NINETYNINE_FOOD_DELIVERED_BY ||
    facts.origin === OrderOrigin.NINETYNINE_FOOD
  ) {
    return { notice: 'MANUAL', command: null };
  }
  const courierMayBeCalled =
    facts.origin === OrderOrigin.IFOOD &&
    link.deliveredBy === 'IFOOD' &&
    facts.orderStatus === OrderStatus.READY &&
    !preparationStartsInFuture(link.preparationStartAt, context.now) &&
    facts.mayCommandProvider &&
    !facts.acceptPending &&
    context.mayNotifyReady;
  if (!courierMayBeCalled) return { notice: 'MANUAL', command: null };
  return {
    notice: 'IFOOD_COURIER_QUEUED',
    command: readyCommandStep(facts.readyCommands),
  };
}

/** O plano completo: a decisao, o alvo do comando e os fatos lidos. */
export type ReadySignalPlan = ReadySignalDecision & {
  link: ReadySignalLink | null;
  /** `null` quando o pedido nao existe na conta e filial. */
  facts: ReadySignalFacts | null;
};

type ReadySignalDb = Pick<
  Prisma.TransactionClient,
  'order' | 'providerCommandJournal'
>;

/** Os tipos do diario que o aviso de pronto le, numa consulta so. */
const READY_SIGNAL_COMMAND_TYPES: ProviderCommandType[] = [
  ProviderCommandType.READY_TO_PICKUP,
  ProviderCommandType.ACCEPT_ORDER,
  ProviderCommandType.REQUEST_CANCELLATION,
  ACCEPT_CONSUMER_CANCELLATION_COMMAND,
  DENY_CONSUMER_CANCELLATION_COMMAND,
];

const OPEN_COMMAND_STATUSES: readonly ProviderCommandStatus[] = [
  ProviderCommandStatus.PENDING,
  ProviderCommandStatus.IN_FLIGHT,
];

/**
 * Le os fatos do aviso de pronto de UM pedido: duas consultas, as duas com
 * `tenantId` e `branchId` (o pedido com o vinculo e a matriz; o diario do
 * vinculo). Na transacao de quem chama, entao o status do pedido e o desta
 * transacao.
 */
export async function loadReadySignalFacts(
  db: ReadySignalDb,
  scope: { tenantId: string; branchId: string },
  orderId: string,
  now: Date = new Date(),
): Promise<ReadySignalFacts | null> {
  const order = await db.order.findFirst({
    where: { id: orderId, tenantId: scope.tenantId, branchId: scope.branchId },
    select: {
      status: true,
      origin: true,
      channel: true,
      channelLink: {
        select: {
          connectionId: true,
          merchantRef: true,
          externalId: true,
          externalStatus: true,
          deliveredBy: true,
          preparationStartAt: true,
          logisticsEvents: true,
          connection: {
            select: {
              status: true,
              authorityPolicies: {
                where: { entityType: IntegrationEntityType.ORDER },
                take: 1,
                select: {
                  authorityMode: true,
                  ownsOrderLifecycle: true,
                  ownsStockEffects: true,
                  ownsKitchenTickets: true,
                  ownsBilling: true,
                  ownsFiscal: true,
                },
              },
            },
          },
        },
      },
    },
  });
  if (!order) return null;
  const base = {
    orderStatus: order.status,
    origin: order.origin,
    channel: order.channel,
  };
  const stored = order.channelLink;
  if (!stored) {
    return {
      ...base,
      link: null,
      consumerCancellation: null,
      cancellationRequestOpen: false,
      acceptPending: false,
      mayCommandProvider: false,
      readyCommands: [],
    };
  }
  const link: ReadySignalLink = {
    connectionId: stored.connectionId,
    merchantRef: stored.merchantRef,
    externalId: stored.externalId,
    externalStatus: stored.externalStatus,
    deliveredBy: stored.deliveredBy,
    preparationStartAt: stored.preparationStartAt,
  };
  const rows = await db.providerCommandJournal.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: link.connectionId,
      merchantRef: link.merchantRef,
      externalId: link.externalId,
      type: { in: READY_SIGNAL_COMMAND_TYPES },
    },
    // `sequence` desempata o mesmo milissegundo: "a ultima linha" nao pode
    // ser sorteio. Fica fora do `select` (e `bigint`).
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
  const ofType = (type: ProviderCommandType) =>
    rows.filter((row) => row.type === type);
  const consumerDecisions: ConsumerCancellationCommandRow[] = rows.filter(
    (row) =>
      row.type === ACCEPT_CONSUMER_CANCELLATION_COMMAND ||
      row.type === DENY_CONSUMER_CANCELLATION_COMMAND,
  );
  const policy: AuthorityPolicyInput | null =
    stored.connection?.authorityPolicies?.[0] ?? null;
  return {
    ...base,
    link,
    consumerCancellation: resolveConsumerCancellation({
      timeline: storedLogisticsTimeline(stored.logisticsEvents),
      commands: consumerDecisions,
      externalStatus: stored.externalStatus,
      now,
    }),
    cancellationRequestOpen: ofType(
      ProviderCommandType.REQUEST_CANCELLATION,
    ).some((row) => OPEN_COMMAND_STATUSES.includes(row.status)),
    acceptPending: ofType(ProviderCommandType.ACCEPT_ORDER).some(
      (row) => row.status !== ProviderCommandStatus.SUCCEEDED,
    ),
    // A MESMA decisao do escoamento (kill switch, COMMAND_PROVIDER): conexao
    // viva E matriz concedendo. So a matriz prometia o entregador com a
    // conexao pausada, e a linha represada saia sozinha ao reativar (H2-3).
    mayCommandProvider: resolveKillSwitch(
      { status: stored.connection?.status ?? null, policy },
      'COMMAND_PROVIDER',
    ).allowed,
    readyCommands: ofType(ProviderCommandType.READY_TO_PICKUP),
  };
}

/**
 * Os comandos que AVISAM o parceiro que a comida esta pronta ou saiu: o
 * readyToPickup e o despacho (na 99Food, os dois sao o mesmo
 * `/v1/order/order/ready`).
 */
export const PARTNER_SIGNAL_COMMAND_TYPES: readonly ProviderCommandType[] = [
  ProviderCommandType.READY_TO_PICKUP,
  ProviderCommandType.DISPATCH_ORDER,
];

type PartnerSignalHoldDb = Pick<
  Prisma.TransactionClient,
  'providerCommandJournal' | 'channelOrderLink'
>;

/**
 * A TRAVA 3 NA SAIDA (16/11/2026, H1-1 e H2-5 da conta de teste local).
 *
 * O confirmar, o botao e as varreduras conferem o cancelamento na hora de
 * ENFILEIRAR. Entre a fila e o envio passam de 1 a 5 s (medido), e o pedido
 * de cancelamento do cliente que o polling grava nesse meio saia junto: 5 de
 * 5 readyToPickup chegaram ao iFood falso de 85 a 202 ms DEPOIS de a API
 * gravar o CONSUMER_CANCELLATION_REQUESTED. Por isso o escoamento pergunta de
 * novo, na transacao do claim, antes de cada aviso ao parceiro.
 *
 * A mesma regra de `readySignalHeld`, lida pela chave do pedido externo (o
 * escoamento nao conhece o pedido local): REQUEST_CANCELLATION nosso em
 * PENDING ou IN_FLIGHT, ou o pedido do cliente ainda nao negado
 * (`consumerCancellationHoldsReady`); a negativa da loja so solta depois de
 * entregue ao parceiro (SUCCEEDED). As leituras levam conta e filial; a
 * linha do tempo so volta quando tem um pedido do cliente (`array_contains`,
 * no banco), e so entao as decisoes da loja sao lidas.
 */
export async function partnerSignalHeld(
  db: PartnerSignalHoldDb,
  scope: { tenantId: string; branchId: string },
  target: ProviderCommandLink,
  now: Date,
): Promise<boolean> {
  const ourCancellation = await db.providerCommandJournal.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: target.connectionId,
      merchantRef: target.merchantRef,
      externalId: target.externalId,
      type: ProviderCommandType.REQUEST_CANCELLATION,
      status: { in: [...OPEN_COMMAND_STATUSES] },
    },
    select: { id: true },
  });
  if (ourCancellation) return true;
  const asked = await db.channelOrderLink.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: target.connectionId,
      merchantRef: target.merchantRef,
      externalId: target.externalId,
      logisticsEvents: {
        array_contains: [{ fullCode: 'CONSUMER_CANCELLATION_REQUESTED' }],
      },
    },
    select: {
      connectionId: true,
      externalId: true,
      externalStatus: true,
      logisticsEvents: true,
    },
  });
  if (!asked) return false;
  const cancellation = resolveConsumerCancellation({
    timeline: storedLogisticsTimeline(asked.logisticsEvents),
    commands: await loadConsumerCancellationCommands(db, scope, asked),
    externalStatus: asked.externalStatus,
    now,
  });
  if (consumerCancellationHoldsReady(cancellation)) return true;
  // Na SAIDA, a negativa da loja so solta depois de chegar ao parceiro. Com a
  // linha DENY ainda na fila, o escoamento (na ordem do diario) mandaria o
  // aviso mais velho antes dela, com o pedido do cliente ainda aberto la.
  return (
    cancellation?.state === 'DECISION_SENT' &&
    cancellation.commandStatus !== ProviderCommandStatus.SUCCEEDED
  );
}

/**
 * "Este pronto avisa o parceiro, e como?", lido na transacao de quem chama.
 *
 * Usado pelo confirmar do pronto (cozinha, depois de gravar o pronto) com o
 * `mayNotifyReady` de quem tocou. Nao escreve nada: quem chama decide se
 * enfileira (`enqueueReadySignalWithin`).
 */
export async function readySignalPlan(
  db: ReadySignalDb,
  scope: { tenantId: string; branchId: string },
  input: { orderId: string; mayNotifyReady: boolean; now?: Date },
): Promise<ReadySignalPlan> {
  const now = input.now ?? new Date();
  const facts = await loadReadySignalFacts(db, scope, input.orderId, now);
  if (!facts) return { notice: 'NONE', command: null, link: null, facts };
  return {
    ...planReadySignal(facts, { mayNotifyReady: input.mayNotifyReady, now }),
    link: facts.link,
    facts,
  };
}

/**
 * Enfileira o readyToPickup que o plano mandou (`command.kind === 'ENQUEUE'`).
 * Devolve se ESTA chamada escreveu a linha: `false` tambem quando outra
 * transacao gravou a mesma chave antes (o "Avisar" de outro aparelho). `KEEP`
 * e os outros avisos nao escrevem nada.
 */
export async function enqueueReadySignalWithin(
  tx: EnqueueDb,
  plan: Pick<ReadySignalPlan, 'command' | 'link'>,
  requestedBy: string,
): Promise<boolean> {
  if (plan.command?.kind !== 'ENQUEUE' || !plan.link) return false;
  return enqueueProviderCommandWithin(
    tx,
    plan.link,
    ProviderCommandType.READY_TO_PICKUP,
    { requestedBy, attemptEpoch: plan.command.attemptEpoch },
  );
}

/**
 * O "Avisar" MANUAL (`POST /channel-orders/:id/ready`, regras (c) e (d) do
 * plano), sobre os mesmos fatos:
 *
 * - cancelamento aberto: `REFUSE` (409 `CHANNEL_READY_CANCEL_PENDING`);
 * - o parceiro ja passou do pronto: `NOTHING` (sem linha, `resent: false`);
 * - senao, o passo do diario: `ENQUEUE` (linha nova, com epoch quando a
 *   ultima foi recusada) ou `NOTHING` (ja na fila ou ja valeu).
 */
export type ManualReadySignal =
  | { kind: 'REFUSE'; code: 'CHANNEL_READY_CANCEL_PENDING' }
  | { kind: 'NOTHING' }
  | { kind: 'ENQUEUE'; attemptEpoch: number };

export function planManualReadySignal(
  facts: ReadySignalFacts,
): ManualReadySignal {
  if (readySignalHeld(facts)) {
    return { kind: 'REFUSE', code: 'CHANNEL_READY_CANCEL_PENDING' };
  }
  if (facts.link && partnerPastReady(facts.link.externalStatus)) {
    return { kind: 'NOTHING' };
  }
  const step = readyCommandStep(facts.readyCommands);
  return step.kind === 'ENQUEUE' ? step : { kind: 'NOTHING' };
}
