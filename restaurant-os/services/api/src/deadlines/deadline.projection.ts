import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { DeadlineStatus, Prisma } from '@prisma/client';
import { ProjectionRegistry } from '../projections/projection-registry.service';
import type { Projection, StoredEvent } from '../projections/projection.types';
import {
  ORDER_AGGREGATE_TYPE,
  OrderEventType,
  type OrderItemsBatchStatusPayload,
  type OrderSentPayload,
} from '../orders/order-events';
import { DEADLINE_BREACH_ALERT_TYPE } from './deadline.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';

// Prazo de preparo default (min) quando o produto não define um.
const DEFAULT_PREP_MINUTES = 15;

/**
 * Prazos como projeção dirigida por eventos: order.sent abre um prazo de
 * preparo por item de produção (resolve com order.item.ready); ready/delivered/
 * cancelled resolvem. O monitor (worker) varre os PENDING vencidos → BREACHED.
 * Rebuildável: reset + replay recria PENDING/RESOLVED de forma idêntica
 * (breach é re-derivado pelo monitor a partir do relógio).
 */
@Injectable()
export class DeadlineProjection implements Projection, OnModuleInit {
  readonly name = 'order_deadlines';
  readonly aggregateTypes = [ORDER_AGGREGATE_TYPE] as const;

  constructor(
    private readonly registry: ProjectionRegistry,
    @Inject(OperationalAlertsService)
    private readonly alerts: Pick<
      OperationalAlertsService,
      'resolveByReference'
    >,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    switch (event.eventType) {
      case OrderEventType.Sent:
        return this.onSent(event, tx);
      case OrderEventType.ItemReady:
      case OrderEventType.ItemDelivered:
        return this.resolveItems(event, tx);
      case OrderEventType.ItemCancelled:
        return this.resolveCancelled(event, tx);
      default:
        return;
    }
  }

  async reset(tx: Prisma.TransactionClient): Promise<void> {
    await tx.operationalDeadline.deleteMany({});
  }

  private async onSent(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as OrderSentPayload;
    for (const item of payload.items ?? []) {
      if (item.status !== 'IN_PREPARATION') continue; // serviço não tem preparo

      const prep = item.prepMinutes ?? DEFAULT_PREP_MINUTES;
      const expectedAt = new Date(event.occurredAt.getTime() + prep * 60_000);
      // Pronto pelo tempo (15/11/2026): o item nasceu numa comanda com prazo
      // da loja, e `prepMinutes` ja e esse prazo. O prazo continua aqui (a
      // carga e o historico leem PENDING/BREACHED), mas quem avisa a Central
      // e o vigia do pronto (`ORDER_READY_OVERDUE`): a marca `readyClock` diz
      // ao `DeadlineService` para nao abrir o `DEADLINE_BREACHED` deste item.
      const readyClock = item.readyClock === true;

      // upsert idempotente: unique [streamType, streamId, eventType, triggeredBy].
      await tx.operationalDeadline.upsert({
        where: {
          streamType_streamId_eventType_triggeredBy: {
            streamType: 'OrderItem',
            streamId: item.orderItemId,
            eventType: OrderEventType.ItemReady,
            triggeredBy: event.id,
          },
        },
        create: {
          tenantId: event.tenantId,
          branchId: event.branchId,
          streamType: 'OrderItem',
          streamId: item.orderItemId,
          eventType: OrderEventType.ItemReady,
          triggeredBy: event.id,
          expectedAt,
          status: DeadlineStatus.PENDING,
          metadata: {
            orderId: payload.orderId,
            prepMinutes: prep,
            ...(readyClock ? { readyClock: true } : {}),
          },
        },
        update: { expectedAt },
      });
    }
  }

  private async resolveItems(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as OrderItemsBatchStatusPayload;
    await this.resolve(tx, payload.orderItemIds, event.occurredAt);
    await this.resolveAlerts(event, payload.orderItemIds, tx);
  }

  private async resolveCancelled(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ) {
    const payload = event.payload as unknown as { orderItemId: string };
    await this.resolve(tx, [payload.orderItemId], event.occurredAt);
    await this.resolveAlerts(event, [payload.orderItemId], tx);
  }

  // Item saiu do PENDING → resolve eventual alerta de prazo estourado.
  // Idempotente (no-op se não houver alerta ativo): seguro no rebuild.
  private async resolveAlerts(
    event: StoredEvent,
    orderItemIds: string[],
    tx: Prisma.TransactionClient,
  ) {
    if (!event.branchId) return;
    for (const orderItemId of orderItemIds) {
      await this.alerts.resolveByReference(
        event.tenantId,
        event.branchId,
        [DEADLINE_BREACH_ALERT_TYPE],
        'OrderItem',
        orderItemId,
        tx,
      );
    }
  }

  // Resolve mesmo prazos já BREACHED (vira "resolvido com atraso"): mantém
  // breachedAt e marca resolvedAt/RESOLVED.
  private resolve(
    tx: Prisma.TransactionClient,
    orderItemIds: string[],
    resolvedAt: Date,
  ) {
    if (orderItemIds.length === 0) return Promise.resolve({ count: 0 });
    return tx.operationalDeadline.updateMany({
      where: {
        streamType: 'OrderItem',
        streamId: { in: orderItemIds },
        status: { in: [DeadlineStatus.PENDING, DeadlineStatus.BREACHED] },
      },
      data: { status: DeadlineStatus.RESOLVED, resolvedAt },
    });
  }
}
