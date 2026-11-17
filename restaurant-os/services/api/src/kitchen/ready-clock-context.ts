import type { Prisma } from '@prisma/client';
import {
  planReadyClock,
  readyClockConfigOf,
  type ReadyClockPlan,
} from './ready-clock';

/**
 * O NASCIMENTO DO RELOGIO DA COMANDA (pronto pelo tempo, 15/11/2026).
 *
 * `ready-clock.ts` e puro: recebe numeros e devolve o "deve estar pronta" e o
 * prazo da loja. Este arquivo e a ponte com o banco, chamada DENTRO da
 * transacao que cria a comanda, por todos os caminhos que abrem comanda:
 *  - o pedido direto (balcao, retirada, entrega do painel e a Loja online),
 *    em `orders/direct-order.service.ts`;
 *  - o aceite, o tique do agendado e o encalhado dos canais, por
 *    `integrations/channel-item-station.ts#openTicketsByStation`;
 *  - o pedido de canal que ja chega confirmado, em
 *    `integrations/integration-sync.service.ts#writeChannelOrder`;
 *  - o acrescimo e a substituicao da alteracao do pedido, em
 *    `orders/order-amend.service.ts#writeTickets`.
 * A mesa (`orders/orders.service.ts`) nao chama: comanda de mesa nasce fora
 * do relogio, e as colunas sao nulas por padrao.
 *
 * O QUE E LIDO, NUMA CONSULTA SO e sempre pelo pedido com `tenantId` e
 * `branchId`: o canal e a mesa do pedido, o agendamento do vinculo do canal,
 * a configuracao da filial, o tipo de cada praca e o tempo de preparo dos
 * produtos. Uma consulta e nao cinco porque o aceite do canal ja e uma
 * transacao longa, e cada ida ao banco a mais segura a trava do pedido.
 *
 * NADA E GRAVADO AQUI. Filial sem linha de `BranchSettings` le os padroes do
 * schema (`READY_CLOCK_DEFAULTS`) e a linha continua sem existir.
 */

/** Uma comanda que vai nascer: a praca e os itens que ela leva. */
export type NewTicketStation = {
  kitchenStationId: string;
  orderItemIds: readonly string[];
};

/** O agendamento do canal como o vinculo guarda (`ChannelOrderLink`). */
export type ChannelScheduleFacts = {
  /** 'IMMEDIATE' | 'SCHEDULED' | null (o parceiro nao disse). */
  orderTiming?: string | null;
  /** Inicio da janela de ENTREGA prometida (iFood `deliveryDateTimeStart`). */
  scheduledTo?: Date | null;
};

export type ReadyClockBirthOptions = {
  /**
   * Hora em que a comida precisa estar pronta, ja decidida por quem chama. A
   * Loja online passa `scheduledFor` do ticket (ou `null` para "agora"), que
   * ja e a hora da comida pronta. Presente (mesmo `null`), VENCE o vinculo.
   */
  scheduledDeadlineAt?: Date | null;
  /**
   * O agendamento do canal quando o vinculo ainda nao aponta para o pedido
   * nesta transacao (`writeChannelOrder` cria o pedido antes de gravar o
   * `orderId` no vinculo). Presente, vence o vinculo lido do banco. A regra
   * que transforma isto em prazo e a mesma (`channelScheduledDeadlineAt`).
   */
  channelSchedule?: ChannelScheduleFacts | null;
};

/** O relogio de cada comanda que vai nascer, pela praca. `null` = fora. */
export type ReadyClockByStation = Map<string, ReadyClockPlan | null>;

const MINUTE_MS = 60_000;

/**
 * O PRAZO DO AGENDADO DE CANAL: a hora em que a comida precisa estar pronta.
 *
 * O iFood manda o inicio da janela de ENTREGA (`scheduledTo`), e nao a hora
 * da comida pronta (`ifood.adapter.ts`, `deliveryDateTimeStart`):
 *  - retirada (e balcao): o cliente chega na janela, entao a comida fica
 *    pronta na janela;
 *  - entrega: a comida precisa sair antes, entao o prazo e a janela menos a
 *    folga da rua da filial (`publicDeliveryExtraMinutes`).
 * Pedido imediato, ou sem a hora, nao tem prazo de agendado (`null`).
 */
export function channelScheduledDeadlineAt(
  schedule: ChannelScheduleFacts | null | undefined,
  channel: string | null | undefined,
  deliveryExtraMinutes: number,
): Date | null {
  const scheduledTo = schedule?.scheduledTo;
  if (schedule?.orderTiming !== 'SCHEDULED' || !scheduledTo) return null;
  const at = scheduledTo.getTime();
  if (!Number.isFinite(at)) return null;
  if (channel === 'DELIVERY') {
    return new Date(at - Math.max(0, deliveryExtraMinutes) * MINUTE_MS);
  }
  return new Date(at);
}

/**
 * As colunas do relogio para espalhar no `kitchenTicket.create`. Fora do
 * relogio nao escreve nada: as colunas ja nascem nulas, e a comanda de mesa
 * continua identica a de antes.
 */
export function readyClockColumns(
  plan: ReadyClockPlan | null | undefined,
): Partial<ReadyClockPlan> {
  return plan
    ? { readyDueAt: plan.readyDueAt, readyDeadlineAt: plan.readyDeadlineAt }
    : {};
}

/**
 * O prazo da loja em minutos desde a entrada na cozinha, para o
 * `order.sent` (`OrderSentItem.prepMinutes` com `readyClock: true`). Para
 * cima: o prazo nunca e mais cedo que o gravado na comanda.
 */
export function readyClockPrepMinutes(
  plan: ReadyClockPlan,
  startedAt: Date,
): number {
  return Math.ceil(
    (plan.readyDeadlineAt.getTime() - startedAt.getTime()) / MINUTE_MS,
  );
}

/** As colunas da filial que o relogio le (`ready-clock.ts#readyClockConfigOf`). */
const READY_CLOCK_SETTINGS_SELECT = {
  publicStorePrepMinutesMin: true,
  publicStorePrepMinutesMax: true,
  lateOrderThresholdMinutes: true,
  publicDeliveryExtraMinutes: true,
  readyClockCounter: true,
} as const;

/**
 * O relogio de cada comanda que vai nascer agora, pela praca.
 *
 * `startedAt` e a entrada na cozinha, o MESMO instante gravado em
 * `KitchenTicket.startedAt` de todas as comandas do lote. A resposta tem uma
 * chave por praca pedida; `null` = fora do relogio (mesa, DINE_IN, balcao sem
 * "Balcao tambem", pedido que nao existe nesta conta e filial).
 */
export async function readyClockForNewTickets(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string },
  orderId: string,
  stations: ReadonlyArray<NewTicketStation>,
  startedAt: Date,
  opts: ReadyClockBirthOptions = {},
): Promise<ReadyClockByStation> {
  const clocks: ReadyClockByStation = new Map();
  for (const station of stations) clocks.set(station.kitchenStationId, null);
  if (stations.length === 0) return clocks;

  const stationIds = [...clocks.keys()];
  const itemIds = [
    ...new Set(stations.flatMap((station) => station.orderItemIds)),
  ];
  const order = await tx.order.findFirst({
    where: { id: orderId, tenantId: scope.tenantId, branchId: scope.branchId },
    select: {
      channel: true,
      tableSessionId: true,
      channelLink: { select: { orderTiming: true, scheduledTo: true } },
      branch: {
        select: {
          settings: { select: READY_CLOCK_SETTINGS_SELECT },
          kitchenStations: {
            where: { id: { in: stationIds } },
            select: { id: true, type: true },
          },
        },
      },
      items: {
        where: { id: { in: itemIds } },
        select: {
          id: true,
          product: { select: { preparationTimeMinutes: true } },
        },
      },
    },
  });
  // Mesa e DINE_IN ficam fora antes de qualquer conta (regra 1 do relogio).
  if (!order || order.tableSessionId != null || order.channel === 'DINE_IN') {
    return clocks;
  }

  const config = readyClockConfigOf(order.branch?.settings ?? null);
  const typeOf = new Map(
    (order.branch?.kitchenStations ?? []).map((station) => [
      station.id,
      station.type,
    ]),
  );
  const prepOf = new Map(
    (order.items ?? []).map((item) => [
      item.id,
      item.product?.preparationTimeMinutes ?? null,
    ]),
  );
  const scheduledDeadlineAt =
    opts.scheduledDeadlineAt !== undefined
      ? opts.scheduledDeadlineAt
      : channelScheduledDeadlineAt(
          opts.channelSchedule !== undefined
            ? opts.channelSchedule
            : order.channelLink,
          order.channel,
          config.deliveryExtra,
        );

  for (const station of stations) {
    const stationType = typeOf.get(station.kitchenStationId) ?? null;
    clocks.set(
      station.kitchenStationId,
      planReadyClock({
        channel: order.channel,
        tableSessionId: order.tableSessionId,
        stationType,
        startedAt,
        band: { min: config.prepMin, max: config.prepMax },
        counterOnClock: config.counterOnClock,
        barItemPrepMinutes:
          stationType === 'BAR'
            ? station.orderItemIds.map((id) => prepOf.get(id) ?? null)
            : [],
        barFallbackMinutes: config.lateAfter,
        scheduledDeadlineAt,
      }),
    );
  }
  return clocks;
}
