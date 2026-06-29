import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ProjectionRegistry } from '../projections/projection-registry.service';
import type {
  Projection,
  StoredEvent,
} from '../projections/projection.types';
import {
  ORDER_AGGREGATE_TYPE,
  OrderEventType,
  type OrderItemAddedPayload,
  type OrderItemsBatchStatusPayload,
  type OrderSentPayload,
} from './order-events';

/**
 * Read model item-level (OrderItemStateView) reconstruído do stream do Order.
 * Substrato para flipar leituras ricas e para o ranking de cozinha/bar.
 * Exactly-once garantido pelo runner (checkpoint transacional); updateMany
 * tolera streams parciais (eventos pós-envio sem o item.added histórico).
 */
@Injectable()
export class OrderItemStateProjection implements Projection, OnModuleInit {
  readonly name = 'order_item_state';
  readonly aggregateTypes = [ORDER_AGGREGATE_TYPE] as const;

  constructor(private readonly registry: ProjectionRegistry) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    switch (event.eventType) {
      case OrderEventType.ItemAdded:
        return this.onItemAdded(event, tx);
      case OrderEventType.Sent:
        return this.onSent(event, tx);
      case OrderEventType.ItemReady:
      case OrderEventType.ItemDelivered:
        return this.onBatchStatus(event, tx);
      case OrderEventType.ItemCancelled:
        return this.onItemCancelled(event, tx);
      default:
        return;
    }
  }

  async reset(tx: Prisma.TransactionClient): Promise<void> {
    await tx.orderItemStateView.deleteMany({});
  }

  private async onItemAdded(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as OrderItemAddedPayload;
    await tx.orderItemStateView.upsert({
      where: { orderItemId: payload.orderItemId },
      create: {
        orderItemId: payload.orderItemId,
        orderId: payload.orderId,
        tenantId: event.tenantId,
        branchId: event.branchId,
        productId: payload.productId,
        quantity: payload.quantity,
        unitPriceCents: payload.unitPrice,
        status: payload.status,
        lastGlobalSeq: event.globalSequence,
      },
      update: {
        status: payload.status,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onSent(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as OrderSentPayload;
    for (const item of payload.items ?? []) {
      await tx.orderItemStateView.updateMany({
        where: { orderItemId: item.orderItemId },
        data: {
          status: item.status,
          sentAt: event.occurredAt,
          lastGlobalSeq: event.globalSequence,
        },
      });
    }
  }

  private async onBatchStatus(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ) {
    const payload = event.payload as unknown as OrderItemsBatchStatusPayload;
    await tx.orderItemStateView.updateMany({
      where: { orderItemId: { in: payload.orderItemIds } },
      data: { status: payload.status, lastGlobalSeq: event.globalSequence },
    });
  }

  private async onItemCancelled(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ) {
    const payload = event.payload as unknown as { orderItemId: string };
    await tx.orderItemStateView.updateMany({
      where: { orderItemId: payload.orderItemId },
      data: { status: 'CANCELLED', lastGlobalSeq: event.globalSequence },
    });
  }
}
