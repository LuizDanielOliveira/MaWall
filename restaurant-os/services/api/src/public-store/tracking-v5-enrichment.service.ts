import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DeliveryStatus, OrderChannel } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { safeErrorDescriptor } from '../observability/safe-log';
import {
  COURIER_POSITION_FRESH_MS,
  emitsTrackingV5Keys,
  type JourneyStep,
  type TrackingV5Snapshot,
} from './public-order-tracking';
import { TrackingMapService } from './tracking-map';

/**
 * QUEM LE O BANCO PARA AS ONZE CHAVES DA V5 — e quem aplica as duas vontades.
 *
 * A projecao (`public-order-tracking.ts`) e pura e publica o que recebe. Este
 * servico e o unico que monta o retrato `v5`, e por isso e aqui que valem:
 *
 *   - a vontade do DONO: `publicTrackingShowsItems/Courier/Map` da filial;
 *   - a vontade do TRABALHADOR: `Courier.shareWithCustomersConsentVersion/At`
 *     — sem as duas, `courier`, `courierPosition` e `mapImageUrl` saem `null`,
 *     mesmo com a posicao conhecida (D14 / S-04 (3));
 *   - o interruptor D30 para callers sem opt-in: com
 *     `TRACKING_V5_KEYS_EMIT_AFTER` ausente ou no futuro, NADA e lido;
 *   - o caller `view=v5` declara expressamente que seu parser aceita o bloco.
 *     A leitura usa exatamente as mesmas vontades e a mesma projecao, sem
 *     antecipar emissao para bundles antigos nem conceder autoridade nova.
 *
 * TODA consulta leva `tenantId` E `branchId` literais e nenhuma usa `include`
 * (gate de baseline zero do modulo). Cruzamos em memoria.
 *
 * COMO O CONTROLLER USA (a costura, uma linha antes do `return` de `track()`):
 *
 *     const passo = journeyStepOf(retrato);
 *     const extra = this.trackingV5
 *       ? await this.trackingV5.enrich({ tenantId, branchId, ticketId: ticket.id,
 *           orderId: ticket.orderId, channel: ticket.channel, step: passo, now })
 *       : { emitV5Keys: false, v5: null };
 *     return projectPublicTracking({ ...retrato, v5: extra.v5 }, now,
 *       { emitV5Keys: extra.emitV5Keys });
 *
 * Injetado como `@Optional()` e por ULTIMO no construtor do controller (regra
 * da casa: specs montam por posicao).
 */

export type TrackingV5Input = {
  tenantId: string;
  branchId: string;
  ticketId: string;
  orderId: string | null;
  channel: OrderChannel;
  step: JourneyStep;
  now: Date;
  clientView?: 'v5';
};

export type TrackingV5Result = {
  emitV5Keys: boolean;
  v5: TrackingV5Snapshot | null;
};

/** O que basta para a tela: o primeiro nome. "Carlos Eduardo da Silva" -> "Carlos". */
export function firstNameOf(name: string): string {
  const primeiro = name.trim().split(/\s+/)[0] ?? '';
  return primeiro.slice(0, 40);
}

@Injectable()
export class TrackingV5EnrichmentService {
  private readonly logger = new Logger(TrackingV5EnrichmentService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly maps?: TrackingMapService,
  ) {}

  /** A regra D30, lida do ambiente — o unico lugar que a le. */
  emitsV5Keys(now: Date): boolean {
    return emitsTrackingV5Keys(
      this.config.get<string>('TRACKING_V5_KEYS_EMIT_AFTER', ''),
      now,
    );
  }

  async enrich(input: TrackingV5Input): Promise<TrackingV5Result> {
    if (input.clientView !== 'v5' && !this.emitsV5Keys(input.now)) {
      return { emitV5Keys: false, v5: null };
    }
    try {
      return { emitV5Keys: true, v5: await this.build(input) };
    } catch (error) {
      // O bloco v5 e ADITIVO: falhar em montar o extra nao pode derrubar a
      // jornada que a tela ja mostrava. Sai o corpo historico com onze nulos.
      this.logger.warn({
        event: 'tracking_v5.enrichment_failed',
        ...safeErrorDescriptor(error),
      });
      return { emitV5Keys: true, v5: null };
    }
  }

  private async build(input: TrackingV5Input): Promise<TrackingV5Snapshot> {
    const { tenantId, branchId, now } = input;

    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId, branchId },
      select: {
        publicTrackingShowsItems: true,
        publicTrackingShowsCourier: true,
        publicTrackingShowsMap: true,
        publicTrackingMapMonthlyCap: true,
      },
    });

    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: { tenantId, branchId, id: input.ticketId },
      select: { itemsSnapshot: true, tableId: true },
    });

    const v5: TrackingV5Snapshot = {
      items:
        settings?.publicTrackingShowsItems !== false
          ? publicItemsOf(ticket?.itemsSnapshot)
          : null,
      readyAt: null,
      concludedAt: null,
      courier: null,
      courierPosition: null,
      isCurrentStop: false,
      mapImageUrl: null,
      review: null,
      table: null,
    };

    const review = await this.prisma.storeOrderReview.findFirst({
      where: { tenantId, branchId, ticketId: input.ticketId },
      select: { rating: true },
    });
    if (review) v5.review = { rating: review.rating };

    if (ticket?.tableId) {
      const mesa = await this.prisma.restaurantTable.findFirst({
        where: { tenantId, branchId, id: ticket.tableId },
        select: { code: true, name: true },
      });
      // A etiqueta, nunca o id: "Mesa 12" e o que esta escrito na mesa.
      v5.table = mesa
        ? { label: (mesa.name?.trim() || `Mesa ${mesa.code}`).slice(0, 40) }
        : null;
    }

    if (!input.orderId) return v5;

    // O ultimo item pronto e o ultimo entregue: os marcos da praca, que o
    // `Order` nao guarda em coluna propria.
    const marcos = await this.prisma.orderItem.aggregate({
      where: { tenantId, branchId, orderId: input.orderId },
      _max: { readyAt: true, deliveredAt: true },
    });
    v5.readyAt = marcos._max.readyAt ?? null;
    v5.concludedAt = marcos._max.deliveredAt ?? null;

    if (input.channel !== OrderChannel.DELIVERY) return v5;

    const delivery = await this.prisma.deliveryOrder.findFirst({
      where: { tenantId, branchId, orderId: input.orderId },
      select: {
        id: true,
        status: true,
        courierId: true,
        runId: true,
        routeSeq: true,
        dispatchedAt: true,
        deliveredAt: true,
      },
    });
    if (!delivery) return v5;
    v5.dispatchedAt = delivery.dispatchedAt ?? null;
    v5.deliveredAt = delivery.deliveredAt ?? null;

    // Daqui para baixo e so o que importa NA RUA. Antes, o entregador nem foi
    // escolhido; depois, a corrida acabou — e a posicao e a do proximo cliente.
    if (input.step !== 'SAIU_PARA_ENTREGA' || !delivery.courierId) return v5;
    if (settings?.publicTrackingShowsCourier !== true) return v5;

    const courier = await this.prisma.courier.findFirst({
      where: { tenantId, branchId, id: delivery.courierId },
      // SO estas colunas. `phone`, `plate`, `document`, `photoUrl` ficam do
      // lado de dentro — e a prova negativa da projecao garante que, mesmo
      // que alguem os selecione um dia, eles morrem antes da fronteira.
      select: {
        name: true,
        vehicle: true,
        shareWithCustomersConsentVersion: true,
        shareWithCustomersConsentAt: true,
      },
    });
    const consentiu = Boolean(
      courier?.shareWithCustomersConsentVersion &&
      courier.shareWithCustomersConsentAt,
    );
    if (!courier || !consentiu) return v5;

    v5.courier = {
      firstName: firstNameOf(courier.name),
      vehicle: courier.vehicle,
    };

    // ESTE pedido e a proxima parada? Na corrida (V3) e a parada DISPATCHED de
    // menor `routeSeq`; sem corrida (legado) e "a unica entrega na rua deste
    // entregador". Em duvida, NAO: a posicao na parada de outro cliente e o
    // endereco dele com carimbo de hora.
    v5.isCurrentStop = await this.isCurrentStop(input, delivery);

    const link = await this.prisma.courierRunToken.findFirst({
      where: {
        tenantId,
        branchId,
        courierId: delivery.courierId,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { lastPositionAt: 'desc' },
      select: { lastLatitude: true, lastLongitude: true, lastPositionAt: true },
    });
    if (
      link?.lastLatitude != null &&
      link.lastLongitude != null &&
      link.lastPositionAt
    ) {
      v5.courierPosition = {
        latitude: link.lastLatitude,
        longitude: link.lastLongitude,
        at: link.lastPositionAt,
      };
    }

    // O mapa mostra a POSICAO do entregador, entao exige tudo o que a posicao
    // exige (parada atual, frescor) mais a vontade do dono e o teto do mes.
    const fresca =
      v5.courierPosition !== null &&
      v5.courierPosition !== undefined &&
      now.getTime() - v5.courierPosition.at.getTime() <=
        COURIER_POSITION_FRESH_MS;
    if (
      settings?.publicTrackingShowsMap === true &&
      v5.isCurrentStop &&
      fresca &&
      v5.courierPosition &&
      this.maps
    ) {
      const loja = await this.prisma.branch.findFirst({
        where: { tenantId, id: branchId },
        select: { latitude: true, longitude: true },
      });
      if (loja?.latitude != null && loja.longitude != null) {
        const mapa = await this.maps.imageUrlFor({
          tenantId,
          branchId,
          ticketId: input.ticketId,
          store: { latitude: loja.latitude, longitude: loja.longitude },
          courier: {
            latitude: v5.courierPosition.latitude,
            longitude: v5.courierPosition.longitude,
          },
          monthlyCap: settings.publicTrackingMapMonthlyCap ?? 0,
          now,
        });
        v5.mapImageUrl = mapa.url;
      }
    }

    return v5;
  }

  private async isCurrentStop(
    input: TrackingV5Input,
    delivery: {
      id: string;
      courierId: string | null;
      runId: string | null;
      routeSeq: number | null;
    },
  ): Promise<boolean> {
    const { tenantId, branchId } = input;
    if (delivery.runId) {
      const paradas = await this.prisma.deliveryOrder.findMany({
        where: {
          tenantId,
          branchId,
          runId: delivery.runId,
          status: DeliveryStatus.DISPATCHED,
        },
        select: { id: true, routeSeq: true },
      });
      if (paradas.length === 0) return false;
      const ordenadas = [...paradas].sort(
        (a, b) =>
          (a.routeSeq ?? Number.MAX_SAFE_INTEGER) -
          (b.routeSeq ?? Number.MAX_SAFE_INTEGER),
      );
      return ordenadas[0]?.id === delivery.id;
    }
    if (!delivery.courierId) return false;
    const naRua = await this.prisma.deliveryOrder.count({
      where: {
        tenantId,
        branchId,
        courierId: delivery.courierId,
        status: DeliveryStatus.DISPATCHED,
      },
    });
    return naRua === 1;
  }
}

/**
 * As linhas do `itemsSnapshot` como o cliente pode ve-las: nome, quantidade e
 * preco unitario. `note` e `modifiers` NAO passam — a observacao e texto livre
 * do cliente e os complementos ja estao no preco.
 */
export function publicItemsOf(
  snapshot: unknown,
): Array<{ name: string; quantity: number; unitCents: number }> | null {
  if (!Array.isArray(snapshot)) return null;
  const itens = snapshot.flatMap((linha) => {
    if (typeof linha !== 'object' || linha === null) return [];
    const { name, quantity, unitPriceCents } = linha as Record<string, unknown>;
    if (typeof name !== 'string' || !name) return [];
    if (!Number.isSafeInteger(quantity) || Number(quantity) <= 0) return [];
    if (!Number.isSafeInteger(unitPriceCents) || Number(unitPriceCents) < 0) {
      return [];
    }
    return [
      {
        name: name.slice(0, 120),
        quantity: Number(quantity),
        unitCents: Number(unitPriceCents),
      },
    ];
  });
  return itens;
}
