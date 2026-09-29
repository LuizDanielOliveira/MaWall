import { Logger, NotFoundException } from '@nestjs/common';
import {
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  StationType,
  type OperationalAlert,
  type Prisma,
} from '@prisma/client';
import type { DomainActor } from '../auth/domain-actor';
import type { PrismaService } from '../database/prisma.service';
import type { DomainEventsService } from '../domain-events/domain-events.service';
import type { StockChange, StockService } from '../inventory/stock.service';
import type { StockShortage } from '../inventory/stock-consumption-plan';
import {
  passReleaseVerdict,
  type PassReleaseVerdict,
} from '../kitchen/pass-release-policy';
import { internalError } from '../observability/safe-log';
import { DELIVERY_PHYSICAL_EFFECT_PENDING } from '../operational-alerts/alert.constants';
import type {
  AlertInput,
  OperationalAlertsService,
} from '../operational-alerts/operational-alerts.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  lockPhysicalPendingAlert,
  physicalPendingAlertInput,
} from './physical-completion-selector';

/**
 * A CONCLUSAO FISICA CANONICA DE UMA ENTREGA (Entregas V3, incremento 2).
 *
 * ===== O DEFEITO =====
 *
 * Ate a V3, o "Entreguei" do motoboy gravava `DeliveryOrder.status = DELIVERED`
 * e parava ai. Quem concluia pedido, itens e comanda e quem baixava o estoque
 * `ON_ITEM_DELIVERED` era `settleDeliveryWithin` — a baixa do operador ou o
 * Recolher. Com o caixa fechado ou o pagamento nao recebido, o pedido ficava
 * PRONTO para sempre enquanto o cliente ja via "Entregue", a cozinha contava a
 * comanda como producao aberta e o insumo continuava no sistema. O roteiro V3
 * (secao 4) pede o contrario: o fato fisico conclui a operacao, e a baixa e o
 * Recolher passam a cuidar so do dinheiro.
 *
 * ===== O NUCLEO =====
 *
 * `applyEffectsWithin` e o UNICO lugar que transforma "a comida chegou" em
 * efeitos operacionais: comandas e itens PRONTOS viram ENTREGUES com a hora
 * FISICA (nao a hora de quem processa), o pedido e recontado pela regra da
 * cozinha, e o estoque `ON_ITEM_DELIVERED` e baixado pelo plano e pela escrita
 * do `StockService`. Ele roda DENTRO da transacao que aceitou o fato. Os
 * chamadores, todos com a mesma chamada:
 *
 *   - `CourierLinkService.reportDelivered` (COURIER_LINK) — o gatilho normal;
 *   - `DeliveryService.settleDeliveryWithin` (OPERATOR_SETTLE / RUN_COLLECT) —
 *     consumidor idempotente: se o motoboy ja tocou, e um no-op;
 *   - `DeliveryRunService.executeCollect` (RUN_COLLECT) — recuperacao da
 *     parada legada que nao vai ser acertada agora;
 *   - `POST /delivery/:id/physical-effects/apply` (OPERATOR_RECOVERY);
 *   - o reparo de legado (LEGACY_REPAIR).
 *
 * ===== QUEM TEM AUTORIDADE =====
 *
 * A matriz que ja decidia ate onde o passe leva um pedido
 * (`passReleaseVerdict`). O nucleo so conclui o que o passe RECUSA concluir
 * (`ROUTE_OWNS_CONCLUSION`: loja publica, entrega, corrida viva) — as duas
 * pontas ficam complementares por construcao. iFood tem o CON e a matriz de
 * autoridade do parceiro: so o fato. Pedido interno (balcao/telefone) continua
 * concluido pelo passe: so o fato. Sem pedido: so o fato.
 *
 * ===== TRAVAS =====
 *
 * PRE-CONDICAO: quem chama ja segura a conta (quando o pedido tem conta) e a
 * entrega, `FOR UPDATE`, nessa ordem. Daqui para baixo a ordem e a da
 * hierarquia existente: insumos (pre-trava em ordem global, superconjunto) ->
 * comandas -> itens -> pedido -> append-only (evento, outbox, alerta). O
 * alerta de pendencia, quando nasce, vem precedido da trava de transacao
 * `lockPhysicalPendingAlert` (por entrega), a ultima pedida aqui — depois de
 * todas as de linha; a varredura do motor a pede sem segurar linha nenhuma.
 *
 * ===== FALHA =====
 *
 * Recusa DETERMINISTICA da regra de estoque depois do fato aceito (piso sem
 * saldo, insumo ausente): o fato fica, a conclusao fica, NADA do estoque e
 * escrito (o plano decide antes da primeira escrita) e a pendencia e gravada no
 * mesmo commit — evento `delivery.physical_effects.pending` e alerta
 * `DELIVERY_PHYSICAL_EFFECT_PENDING`. Qualquer outra excecao sobe sem `catch`:
 * a transacao do chamador reverte tudo, fato inclusive, e o kernel marca o
 * journal FAILED para a retentativa da mesma chave.
 *
 * ===== AVISOS =====
 *
 * Nada e emitido aqui dentro. `announce` agenda os avisos para DEPOIS do
 * commit real (`deferAfterCommit`, que respeita a transacao ambiente do
 * kernel), e so com identificadores.
 */
export type PhysicalEffectsSource =
  | 'COURIER_LINK'
  | 'OPERATOR_SETTLE'
  | 'RUN_COLLECT'
  | 'OPERATOR_RECOVERY'
  | 'LEGACY_REPAIR';

export type PhysicalAuthority = PassReleaseVerdict | 'NO_ORDER';

/** Por que o nucleo so registrou o fato, ou `null` quando aplicou efeitos. */
export type PhysicalSkip =
  'NO_ORDER' | 'OUT_OF_AUTHORITY' | 'ORDER_CANCELLED' | null;

export type PhysicalPending = {
  reason: 'STOCK_FLOOR' | 'INGREDIENT_UNAVAILABLE';
  shortages: StockShortage[];
};

export type PhysicalTicketRef = { id: string; scope: 'kitchen' | 'bar' };

export type PhysicalEffectsOutcome = {
  tenantId: string;
  branchId: string;
  deliveryId: string;
  orderId: string | null;
  runId: string | null;
  physicalDeliveredAt: Date;
  source: PhysicalEffectsSource;
  actor: DomainActor;
  authority: PhysicalAuthority;
  skipped: PhysicalSkip;
  concludedTickets: PhysicalTicketRef[];
  concludedItemIds: string[];
  orderStatus: OrderStatus | null;
  orderStatusChange: { from: OrderStatus; to: OrderStatus } | null;
  consumedItemIds: string[];
  stockChanges: StockChange[];
  pending: PhysicalPending | null;
  alert: { input: AlertInput; record: OperationalAlert } | null;
  alertResolved: boolean;
};

export type PhysicalRetractOutcome = {
  tenantId: string;
  branchId: string;
  deliveryId: string;
  orderId: string;
  revertedTickets: PhysicalTicketRef[];
  revertedItemIds: string[];
  orderStatusChange: { from: OrderStatus; to: OrderStatus } | null;
  /** Itens revertidos cuja baixa ja aconteceu e FICA (nao se baixa de novo). */
  keptConsumedItemIds: string[];
  alertResolved: boolean;
};

export type ApplyPhysicalEffectsParams = {
  tenantId: string;
  branchId: string;
  deliveryId: string;
  actor: DomainActor;
  source: PhysicalEffectsSource;
  /** O chamador ja pre-travou os insumos do pedido (superconjunto, em ordem). */
  ingredientsPreLocked?: boolean;
};

const EVENT_SOURCE = 'DeliveryPhysicalCompletion';

export class DeliveryPhysicalCompletion {
  private readonly logger = new Logger(DeliveryPhysicalCompletion.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly domainEvents: DomainEventsService,
    private readonly realtime: RealtimeService,
    private readonly stock?: StockService,
    private readonly alerts?: OperationalAlertsService,
  ) {}

  /** Houve efeito operacional nesta chamada (e nao so um no-op)? */
  static changed(outcome: PhysicalEffectsOutcome): boolean {
    return (
      outcome.concludedTickets.length > 0 ||
      outcome.concludedItemIds.length > 0 ||
      outcome.orderStatusChange !== null ||
      outcome.consumedItemIds.length > 0
    );
  }

  async applyEffectsWithin(
    tx: Prisma.TransactionClient,
    params: ApplyPhysicalEffectsParams,
  ): Promise<PhysicalEffectsOutcome> {
    const { tenantId, branchId, deliveryId, actor, source } = params;
    if (actor.tenantId !== tenantId || actor.branchId !== branchId) {
      throw internalError(
        'PHYSICAL_ACTOR_SCOPE_MISMATCH',
        'O ator da conclusao fisica nao pertence a filial da entrega.',
      );
    }
    // Lida SOB a trava que o chamador ja segura: e deste retrato, e nao do
    // preflight de ninguem, que sai a decisao.
    const delivery = await tx.deliveryOrder.findFirst({
      where: { id: deliveryId, tenantId, branchId },
      select: {
        id: true,
        code: true,
        status: true,
        deliveredAt: true,
        runId: true,
        orderId: true,
        order: {
          select: { id: true, origin: true, channel: true, status: true },
        },
      },
    });
    if (!delivery) throw new NotFoundException('Entrega não encontrada');
    /*
     * O NUCLEO NUNCA "CONSERTA" O STATUS. Ele aplica efeitos de um fato que
     * outro caminho aceitou (o CAS do motoboy, o claim da baixa). Chegar aqui
     * sem o fato e defeito de quem chamou — e defeito tecnico, que reverte a
     * transacao inteira em vez de inventar uma entrega.
     */
    if (delivery.status !== 'DELIVERED' || !delivery.deliveredAt) {
      throw internalError(
        'PHYSICAL_FACT_REQUIRED',
        'A conclusao fisica exige a entrega DELIVERED com hora fisica.',
      );
    }
    const physicalDeliveredAt = delivery.deliveredAt;
    const base: PhysicalEffectsOutcome = {
      tenantId,
      branchId,
      deliveryId,
      orderId: delivery.orderId,
      runId: delivery.runId,
      physicalDeliveredAt,
      source,
      actor,
      authority: 'NO_ORDER',
      skipped: 'NO_ORDER',
      concludedTickets: [],
      concludedItemIds: [],
      orderStatus: null,
      orderStatusChange: null,
      consumedItemIds: [],
      stockChanges: [],
      pending: null,
      alert: null,
      alertResolved: false,
    };
    const order = delivery.order;
    if (!order) return base;

    const authority = passReleaseVerdict({
      origin: order.origin,
      channel: order.channel,
      delivery: { status: delivery.status },
    });
    if (authority !== 'ROUTE_OWNS_CONCLUSION') {
      // iFood (CON + matriz do parceiro) e pedido interno (o passe conclui):
      // o fato ja esta gravado por quem chamou; aqui nada mais e escrito.
      return {
        ...base,
        authority,
        skipped: 'OUT_OF_AUTHORITY',
        orderStatus: order.status,
      };
    }
    if (order.status === OrderStatus.CANCELLED) {
      // Pedido cancelado nao conclui nem baixa; e uma pendencia antiga desta
      // entrega, se houver, deixa de valer.
      const alertResolved = await this.resolvePendingAlert(
        tx,
        tenantId,
        branchId,
        deliveryId,
      );
      return {
        ...base,
        authority,
        skipped: 'ORDER_CANCELLED',
        orderStatus: order.status,
        alertResolved,
      };
    }

    // 1. INSUMOS, antes de comanda/itens/pedido: a pre-trava em ordem global
    // e SUPERCONJUNTO do que o plano e a baixa vao tocar.
    if (this.stock && !params.ingredientsPreLocked) {
      await this.stock.lockPendingIngredientsWithin(tx, actor, [order.id]);
    }

    // 2. A CONCLUSAO, com a hora FISICA.
    const concluded = await this.concludeRouteOrderWithin(
      tx,
      actor,
      { tenantId, branchId },
      order.id,
      physicalDeliveredAt,
      source,
    );

    // 3. O ESTOQUE DO MOMENTO DA ENTREGA: plano (sem escrita) e so entao a
    // baixa. Um item entregue que ainda nao baixou e o unico candidato; o
    // timing congelado nele decide se ele e devido AGORA.
    let consumedItemIds: string[] = [];
    let stockChanges: StockChange[] = [];
    let pending: PhysicalPending | null = null;
    if (this.stock) {
      const candidates = await tx.orderItem.findMany({
        where: {
          orderId: order.id,
          tenantId,
          branchId,
          status: OrderItemStatus.DELIVERED,
          stockConsumedAt: null,
        },
        select: { id: true },
      });
      if (candidates.length > 0) {
        const plan = await this.stock.planOrderItemsAtTimingWithin(
          tx,
          actor,
          candidates.map((item) => item.id),
          'ON_ITEM_DELIVERED',
        );
        if (plan.shortages.length > 0) {
          pending = {
            reason: plan.shortages.some((item) => item.available === null)
              ? 'INGREDIENT_UNAVAILABLE'
              : 'STOCK_FLOOR',
            shortages: plan.shortages,
          };
        } else if (plan.dueItemIds.length > 0) {
          stockChanges = await this.stock.consumeOrderItemsAtTiming(
            tx,
            actor,
            plan.dueItemIds,
            'ON_ITEM_DELIVERED',
          );
          consumedItemIds = plan.dueItemIds;
        }
      }
    }

    const outcome: PhysicalEffectsOutcome = {
      ...base,
      authority,
      skipped: null,
      concludedTickets: concluded.tickets,
      concludedItemIds: concluded.itemIds,
      orderStatus: concluded.orderStatus,
      orderStatusChange: concluded.orderStatusChange,
      consumedItemIds,
      stockChanges,
      pending,
    };

    // 4. APPEND-ONLY: o registro duravel do que aconteceu (ou ficou pendente),
    // no agregado da entrega, e o alerta.
    if (DeliveryPhysicalCompletion.changed(outcome) || pending) {
      await this.domainEvents.appendWithin(tx, {
        tenantId,
        branchId,
        aggregateType: 'DeliveryOrder',
        aggregateId: deliveryId,
        eventType: pending
          ? 'delivery.physical_effects.pending'
          : 'delivery.physical_effects.applied',
        payload: {
          deliveryId,
          orderId: order.id,
          runId: delivery.runId,
          physicalDeliveredAt: physicalDeliveredAt.toISOString(),
          source,
          actorKind: actor.kind,
          concludedTicketIds: concluded.tickets.map((ticket) => ticket.id),
          concludedItemIds: concluded.itemIds,
          orderStatusChange: concluded.orderStatusChange,
          consumedItemIds,
          stockMovementIds: stockChanges.map((change) => change.movementId),
          pending,
        },
        metadata: { source: EVENT_SOURCE },
        createdBy: actor.sub,
      });
    }
    if (this.alerts) {
      if (pending) {
        const input = physicalPendingAlertInput(
          { tenantId, branchId },
          { deliveryId, orderId: order.id, code: delivery.code },
          { reason: pending.reason, shortages: pending.shortages, source },
        );
        // A criacao deste alerta e serializada por entrega com a varredura do
        // motor: sem isto, os dois inseriam o primeiro alerta ao mesmo tempo e
        // a violacao de unicidade desfazia o FATO inteiro desta transacao
        // (ver `lockPhysicalPendingAlert`). Ultima trava pedida aqui: todas as
        // de linha ja estao seguras.
        await lockPhysicalPendingAlert(tx, { tenantId, branchId }, deliveryId);
        const record = await this.alerts.createOrUpdate(input, tx, false);
        outcome.alert = { input, record };
      } else {
        outcome.alertResolved = await this.resolvePendingAlert(
          tx,
          tenantId,
          branchId,
          deliveryId,
        );
      }
    }
    return outcome;
  }

  /**
   * O TOQUE ERRADO QUE O OPERADOR DESFAZ (R1 da V3).
   *
   * `unassign` e a saida de emergencia de um "Entreguei" por engano: a entrega
   * ainda sem acerto volta para a fila. Desde que o toque conclui o pedido,
   * devolver so a entrega deixaria o pedido ENTREGUE com a parada de novo na
   * fila — e o passe nao teria mais o que concluir. Aqui, na MESMA transacao
   * do `unassign` (conta -> entrega ja travadas), volta para PRONTO so o que
   * aquele fato concluiu: comandas e itens cujo `deliveredAt` e EXATAMENTE a
   * hora fisica do fato, e o pedido que eles tinham levado a ENTREGUE.
   *
   * O ESTOQUE FICA. A baixa ja aconteceu, o movimento esta no razao e
   * `stockConsumedAt` continua preenchido; a proxima entrega de verdade
   * encontra o item ja baixado e nao baixa de novo. Estornar estoque e decisao
   * de outro dominio (devolucao, perda), nao consequencia de trocar entregador.
   */
  async retractWithin(
    tx: Prisma.TransactionClient,
    params: {
      tenantId: string;
      branchId: string;
      deliveryId: string;
      orderId: string | null;
      physicalDeliveredAt: Date | null;
      actor: DomainActor;
      reason: 'UNASSIGN';
    },
  ): Promise<PhysicalRetractOutcome | null> {
    const { tenantId, branchId, deliveryId, orderId, actor } = params;
    const physicalDeliveredAt = params.physicalDeliveredAt;
    if (!orderId || !physicalDeliveredAt) return null;
    const order = await tx.order.findFirst({
      where: { id: orderId, tenantId, branchId },
      select: { status: true, origin: true, channel: true },
    });
    if (
      !order ||
      order.origin !== OrderOrigin.PUBLIC_LINK ||
      order.channel !== OrderChannel.DELIVERY
    ) {
      return null;
    }

    const tickets = await tx.kitchenTicket.findMany({
      where: {
        orderId,
        tenantId,
        branchId,
        status: KitchenTicketStatus.DELIVERED,
        deliveredAt: physicalDeliveredAt,
      },
      select: { id: true, kitchenStation: { select: { type: true } } },
    });
    if (tickets.length > 0) {
      await tx.kitchenTicket.updateMany({
        where: {
          id: { in: tickets.map((ticket) => ticket.id) },
          orderId,
          tenantId,
          branchId,
          status: KitchenTicketStatus.DELIVERED,
          deliveredAt: physicalDeliveredAt,
        },
        data: { status: KitchenTicketStatus.READY, deliveredAt: null },
      });
    }
    const items = await tx.orderItem.findMany({
      where: {
        orderId,
        tenantId,
        branchId,
        status: OrderItemStatus.DELIVERED,
        deliveredAt: physicalDeliveredAt,
      },
      select: { id: true, stockConsumedAt: true },
    });
    const revertedItemIds = items.map((item) => item.id);
    if (revertedItemIds.length > 0) {
      await tx.orderItem.updateMany({
        where: {
          id: { in: revertedItemIds },
          tenantId,
          branchId,
          status: OrderItemStatus.DELIVERED,
          deliveredAt: physicalDeliveredAt,
        },
        // `stockConsumedAt` NAO entra aqui: a baixa fica.
        data: { status: OrderItemStatus.READY, deliveredAt: null },
      });
      await this.domainEvents.appendWithin(tx, {
        tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: orderId,
        eventType: 'order.item.ready',
        payload: {
          orderId,
          orderItemIds: revertedItemIds,
          status: OrderItemStatus.READY,
        },
        metadata: { source: `${EVENT_SOURCE}.retract` },
        createdBy: actor.sub,
      });
    }

    let orderStatusChange: PhysicalRetractOutcome['orderStatusChange'] = null;
    if (order.status === OrderStatus.DELIVERED && revertedItemIds.length > 0) {
      const reverted = await tx.order.updateMany({
        where: {
          id: orderId,
          tenantId,
          branchId,
          status: OrderStatus.DELIVERED,
        },
        data: { status: OrderStatus.READY },
      });
      if (reverted.count === 1) {
        orderStatusChange = {
          from: OrderStatus.DELIVERED,
          to: OrderStatus.READY,
        };
        await this.domainEvents.appendWithin(tx, {
          tenantId,
          branchId,
          aggregateType: 'Order',
          aggregateId: orderId,
          eventType: 'order.status.changed',
          payload: {
            orderId,
            fromStatus: OrderStatus.DELIVERED,
            status: OrderStatus.READY,
          },
          metadata: { source: `${EVENT_SOURCE}.retract` },
          createdBy: actor.sub,
        });
      }
    }

    const keptConsumedItemIds = items
      .filter((item) => item.stockConsumedAt !== null)
      .map((item) => item.id);
    const revertedTickets = tickets.map((ticket) => ({
      id: ticket.id,
      scope: ticketScope(ticket.kitchenStation.type),
    }));
    await this.domainEvents.appendWithin(tx, {
      tenantId,
      branchId,
      aggregateType: 'DeliveryOrder',
      aggregateId: deliveryId,
      eventType: 'delivery.physical_fact.retracted',
      payload: {
        deliveryId,
        orderId,
        physicalDeliveredAt: physicalDeliveredAt.toISOString(),
        reason: params.reason,
        actorKind: actor.kind,
        revertedTicketIds: revertedTickets.map((ticket) => ticket.id),
        revertedItemIds,
        orderStatusChange,
        keptConsumedItemIds,
      },
      metadata: { source: `${EVENT_SOURCE}.retract` },
      createdBy: actor.sub,
    });
    const alertResolved = await this.resolvePendingAlert(
      tx,
      tenantId,
      branchId,
      deliveryId,
    );
    return {
      tenantId,
      branchId,
      deliveryId,
      orderId,
      revertedTickets,
      revertedItemIds,
      orderStatusChange,
      keptConsumedItemIds,
      alertResolved,
    };
  }

  /**
   * A TRILHA DE ESTOQUE da baixa que o nucleo fez (`stock.consumed_by_order` +
   * `stock.updated`). Separada de `announce` porque grava `AuditLog`: dentro do
   * kernel ela entra na transacao ambiente; fora dele, roda depois do commit.
   */
  async recordStockAudit(
    outcome: PhysicalEffectsOutcome | null,
  ): Promise<void> {
    if (!outcome || !this.stock || outcome.stockChanges.length === 0) return;
    await this.stock.auditConsumption(outcome.actor, outcome.stockChanges, {
      deliveryId: outcome.deliveryId,
      scope: 'delivery',
    });
  }

  /**
   * OS AVISOS, SEMPRE DEPOIS DO COMMIT REAL.
   *
   * `deferAfterCommit` pendura a emissao na transacao ambiente quando ela
   * existe (o kernel do portal, o embrulho HTTP) e so a executa depois do
   * COMMIT dela; um rollback descarta a lista. Sem transacao ambiente, quem
   * chama ja commitou a propria transacao antes de chamar isto.
   *
   * Cozinha e bar recebem `*.ticket.delivered` na sala da FILIAL (o evento de
   * producao nao exige `delivery.view`), o pedido sai em `order.updated`, e o
   * alerta, quando nasceu ou morreu, pela porta do servico de alertas. So ids.
   */
  announce(outcome: PhysicalEffectsOutcome | null): void {
    if (!outcome) return;
    if (
      !DeliveryPhysicalCompletion.changed(outcome) &&
      !outcome.alert &&
      !outcome.alertResolved
    ) {
      return;
    }
    this.defer(() => this.emitApplied(outcome));
  }

  announceRetraction(outcome: PhysicalRetractOutcome | null): void {
    if (!outcome) return;
    this.defer(() => this.emitRetracted(outcome));
  }

  private defer(operation: () => void): void {
    if (typeof this.prisma.deferAfterCommit === 'function') {
      this.prisma.deferAfterCommit(operation);
      return;
    }
    operation();
  }

  private emitApplied(outcome: PhysicalEffectsOutcome): void {
    const { tenantId, branchId, deliveryId, orderId } = outcome;
    for (const ticket of outcome.concludedTickets) {
      this.emit(tenantId, branchId, `${ticket.scope}.ticket.delivered`, {
        ticketId: ticket.id,
        orderId,
        deliveryId,
        status: KitchenTicketStatus.DELIVERED,
      });
    }
    if (
      orderId &&
      (outcome.concludedItemIds.length > 0 || outcome.orderStatusChange)
    ) {
      this.emit(tenantId, branchId, 'order.updated', {
        orderId,
        status: outcome.orderStatus,
      });
    }
    if (outcome.alert && this.alerts) {
      this.alerts.publishUpsert(outcome.alert.input, outcome.alert.record);
    } else if (outcome.alertResolved && this.alerts) {
      this.alerts.publishResolvedStale(tenantId, branchId, [
        DELIVERY_PHYSICAL_EFFECT_PENDING,
      ]);
    }
  }

  private emitRetracted(outcome: PhysicalRetractOutcome): void {
    const { tenantId, branchId, deliveryId, orderId } = outcome;
    for (const ticket of outcome.revertedTickets) {
      this.emit(tenantId, branchId, `${ticket.scope}.ticket.updated`, {
        ticketId: ticket.id,
        orderId,
        deliveryId,
        status: KitchenTicketStatus.READY,
      });
    }
    if (outcome.revertedItemIds.length > 0 || outcome.orderStatusChange) {
      this.emit(tenantId, branchId, 'order.updated', {
        orderId,
        status: outcome.orderStatusChange?.to ?? null,
      });
    }
    if (outcome.alertResolved && this.alerts) {
      this.alerts.publishResolvedStale(tenantId, branchId, [
        DELIVERY_PHYSICAL_EFFECT_PENDING,
      ]);
    }
  }

  /** O aviso nunca derruba o fato ja commitado: o refetch das telas cobre. */
  private emit(
    tenantId: string,
    branchId: string,
    event: string,
    data: Record<string, unknown>,
  ): void {
    try {
      this.realtime.emitToBranch(tenantId, branchId, event, data);
    } catch (error) {
      const detail = error instanceof Error ? error.name : 'unknown';
      this.logger.warn(`Aviso ${event} nao emitido (${detail})`);
    }
  }

  private async resolvePendingAlert(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    deliveryId: string,
  ): Promise<boolean> {
    if (!this.alerts) return false;
    const resolved = await this.alerts.resolveByReference(
      tenantId,
      branchId,
      [DELIVERY_PHYSICAL_EFFECT_PENDING],
      'DeliveryOrder',
      deliveryId,
      tx,
      false,
    );
    return resolved > 0;
  }

  /**
   * A CONCLUSAO DO PEDIDO DA LOJA COM CORRIDA — movida de
   * `DeliveryService.concludeRouteOrderWithin` (11/09/2026) para ca.
   *
   * Faz, para o pedido inteiro, o que `KitchenService.deliverTicket` faz por
   * comanda: comandas e itens PRONTOS viram ENTREGUES, `order.item.delivered`
   * entra no journal e o pedido e recontado pela MESMA regra da cozinha —
   * ENTREGUE so quando todo item ativo foi entregue —, com
   * `order.status.changed` para a projecao nao congelar em PRONTO.
   *
   * Duas mudancas na mudanca de casa: a hora gravada e a FISICA (a da porta, e
   * nao a de quem processa — a baixa pode acontecer uma hora depois), e as
   * comandas sao LIDAS antes de escritas, para o aviso pos-commit saber quais
   * fechou e em que praca (cozinha ou bar). Idempotente: toda escrita e
   * condicionada ao status de origem.
   */
  private async concludeRouteOrderWithin(
    tx: Prisma.TransactionClient,
    actor: DomainActor,
    scope: { tenantId: string; branchId: string },
    orderId: string,
    deliveredAt: Date,
    source: PhysicalEffectsSource,
  ): Promise<{
    tickets: PhysicalTicketRef[];
    itemIds: string[];
    orderStatus: OrderStatus | null;
    orderStatusChange: { from: OrderStatus; to: OrderStatus } | null;
  }> {
    const { tenantId, branchId } = scope;
    const readyTickets = await tx.kitchenTicket.findMany({
      where: { orderId, tenantId, branchId, status: KitchenTicketStatus.READY },
      select: { id: true, kitchenStation: { select: { type: true } } },
    });
    if (readyTickets.length > 0) {
      await tx.kitchenTicket.updateMany({
        where: {
          id: { in: readyTickets.map((ticket) => ticket.id) },
          orderId,
          tenantId,
          branchId,
          status: KitchenTicketStatus.READY,
        },
        data: { status: KitchenTicketStatus.DELIVERED, deliveredAt },
      });
    }
    const readyItems = await tx.orderItem.findMany({
      where: { orderId, tenantId, branchId, status: OrderItemStatus.READY },
      select: { id: true },
    });
    const itemIds = readyItems.map((item) => item.id);
    if (itemIds.length > 0) {
      await tx.orderItem.updateMany({
        where: {
          id: { in: itemIds },
          tenantId,
          branchId,
          status: OrderItemStatus.READY,
        },
        data: { status: OrderItemStatus.DELIVERED, deliveredAt },
      });
      await this.domainEvents.appendWithin(tx, {
        tenantId,
        branchId,
        aggregateType: 'Order',
        aggregateId: orderId,
        eventType: 'order.item.delivered',
        payload: {
          orderId,
          orderItemIds: itemIds,
          status: OrderItemStatus.DELIVERED,
        },
        metadata: { source: `${EVENT_SOURCE}.${source}` },
        createdBy: actor.sub,
      });
    }
    const tickets = readyTickets.map((ticket) => ({
      id: ticket.id,
      scope: ticketScope(ticket.kitchenStation.type),
    }));

    const order = await tx.order.findFirst({
      where: { id: orderId, tenantId, branchId },
      select: { status: true, items: { select: { status: true } } },
    });
    if (
      !order ||
      order.status === OrderStatus.DELIVERED ||
      order.status === OrderStatus.CANCELLED
    ) {
      return {
        tickets,
        itemIds,
        orderStatus: order?.status ?? null,
        orderStatusChange: null,
      };
    }
    const activeItems = order.items.filter(
      (item) => item.status !== OrderItemStatus.CANCELLED,
    );
    if (
      activeItems.length === 0 ||
      !activeItems.every((item) => item.status === OrderItemStatus.DELIVERED)
    ) {
      return {
        tickets,
        itemIds,
        orderStatus: order.status,
        orderStatusChange: null,
      };
    }
    // CAS no status lido: quem mudou o pedido embaixo desta transacao ganha, e
    // a conclusao nao passa por cima.
    const concluded = await tx.order.updateMany({
      where: { id: orderId, tenantId, branchId, status: order.status },
      data: { status: OrderStatus.DELIVERED },
    });
    if (concluded.count !== 1) {
      return {
        tickets,
        itemIds,
        orderStatus: order.status,
        orderStatusChange: null,
      };
    }
    await this.domainEvents.appendWithin(tx, {
      tenantId,
      branchId,
      aggregateType: 'Order',
      aggregateId: orderId,
      eventType: 'order.status.changed',
      payload: {
        orderId,
        fromStatus: order.status,
        status: OrderStatus.DELIVERED,
      },
      metadata: { source: `${EVENT_SOURCE}.${source}` },
      createdBy: actor.sub,
    });
    return {
      tickets,
      itemIds,
      orderStatus: OrderStatus.DELIVERED,
      orderStatusChange: { from: order.status, to: OrderStatus.DELIVERED },
    };
  }
}

function ticketScope(type: StationType): 'kitchen' | 'bar' {
  return type === StationType.BAR ? 'bar' : 'kitchen';
}
