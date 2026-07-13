import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ProjectionRegistry } from '../projections/projection-registry.service';
import type { Projection, StoredEvent } from '../projections/projection.types';
import {
  ORDER_AGGREGATE_TYPE,
  OrderEventType,
  type OrderCreatedPayload,
  type OrderItemAddedPayload,
  type OrderSentPayload,
} from './order-events';

/**
 * Reconstrói OrderStateView a partir do stream do agregado Order, na ordem
 * total (globalSequence). O ProjectionRunner garante exactly-once por evento
 * (checkpoint avançado na mesma transação), então os incrementos de contagem
 * são seguros: o rebuild começa com a tabela zerada e relê o log uma vez.
 */
@Injectable()
export class OrderStateProjection implements Projection, OnModuleInit {
  readonly name = 'order_state';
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
      case OrderEventType.Created:
        return this.onCreated(event, tx);
      case OrderEventType.ItemAdded:
        return this.onItemAdded(event, tx);
      case OrderEventType.ItemCancelled:
        return this.onItemCancelled(event, tx);
      case OrderEventType.Sent:
        return this.onSent(event, tx);
      case OrderEventType.StatusChanged:
        return this.onStatusChanged(event, tx);
      case OrderEventType.Cancelled:
        return this.onCancelled(event, tx);
      default:
        // order.item.updated não muda o read model atual; ignora.
        return;
    }
  }

  async reset(tx: Prisma.TransactionClient): Promise<void> {
    await tx.orderStateView.deleteMany({});
  }

  private async onCreated(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as OrderCreatedPayload;
    await tx.orderStateView.upsert({
      where: { orderId: payload.orderId },
      create: {
        orderId: payload.orderId,
        tenantId: event.tenantId,
        branchId: event.branchId,
        tableSessionId: payload.tableSessionId,
        channel: payload.channel ?? 'DINE_IN',
        status: payload.status,
        createdAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
      update: {
        status: payload.status,
        createdAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  // Handlers usam updateMany (não update) para tolerar streams parciais: o
  // event store já contém order.sent/order.cancelled históricos sem o
  // order.created correspondente (emitidos antes da granularidade). updateMany
  // atualiza 0 linhas em vez de lançar P2025, sem corromper o rebuild.
  private async onItemAdded(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as OrderItemAddedPayload;
    await tx.orderStateView.updateMany({
      where: { orderId: payload.orderId },
      data: {
        itemCount: { increment: 1 },
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onItemCancelled(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ) {
    const payload = event.payload as unknown as { orderId: string };
    await tx.orderStateView.updateMany({
      where: { orderId: payload.orderId },
      data: {
        itemCount: { decrement: 1 },
        cancelledItems: { increment: 1 },
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onSent(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as OrderSentPayload;
    await tx.orderStateView.updateMany({
      where: { orderId: payload.orderId },
      data: {
        status: payload.status,
        sentAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onStatusChanged(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ) {
    const payload = event.payload as unknown as {
      orderId: string;
      status: string;
    };
    await tx.orderStateView.updateMany({
      where: { orderId: payload.orderId },
      data: {
        status: payload.status,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onCancelled(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as { orderId: string };
    await tx.orderStateView.updateMany({
      where: { orderId: payload.orderId },
      data: {
        status: 'CANCELLED',
        cancelledAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }
}
