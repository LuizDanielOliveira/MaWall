import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ProjectionRegistry } from '../projections/projection-registry.service';
import type { Projection, StoredEvent } from '../projections/projection.types';
import {
  BILL_AGGREGATE_TYPE,
  BillEventType,
  type BillAmountsPayload,
  type BillOpenedPayload,
  type BillPaymentReversedPayload,
} from './bill-events';

/**
 * Read model BillStateView reconstruído do stream do Bill (A2). Os eventos de
 * pagamento carregam valores ABSOLUTOS (paidCents/totalCents/status), então a
 * projeção seta direto. Handlers não-open usam updateMany p/ tolerar streams
 * parciais (bills antigos sem bill.opened histórico). Exactly-once via runner.
 */
@Injectable()
export class BillStateProjection implements Projection, OnModuleInit {
  readonly name = 'bill_state';
  readonly aggregateTypes = [BILL_AGGREGATE_TYPE] as const;

  constructor(private readonly registry: ProjectionRegistry) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    switch (event.eventType) {
      case BillEventType.Opened:
        return this.onOpened(event, tx);
      case BillEventType.PaymentRequested:
        return this.onPaymentRequested(event, tx);
      case BillEventType.PaymentRegistered:
        return this.onPaymentRegistered(event, tx);
      case BillEventType.PaymentReversed:
        return this.onPaymentReversed(event, tx);
      case BillEventType.DiscountApplied:
        return this.onAmounts(event, tx);
      case BillEventType.Resumed:
        return this.onResumed(event, tx);
      case BillEventType.Closed:
        return this.onClosed(event, tx);
      case BillEventType.Cancelled:
        return this.onCancelled(event, tx);
      default:
        return;
    }
  }

  async reset(tx: Prisma.TransactionClient): Promise<void> {
    await tx.billStateView.deleteMany({});
  }

  private async onOpened(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as BillOpenedPayload;
    await tx.billStateView.upsert({
      where: { billId: payload.billId },
      create: {
        billId: payload.billId,
        tenantId: event.tenantId,
        branchId: event.branchId,
        tableSessionId: payload.tableSessionId,
        orderId: payload.orderId ?? null,
        channel: payload.channel ?? 'DINE_IN',
        status: 'OPEN',
        openedAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
      update: { status: 'OPEN', lastGlobalSeq: event.globalSequence },
    });
  }

  private async onPaymentRequested(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ) {
    const payload = event.payload as unknown as BillAmountsPayload;
    await tx.billStateView.updateMany({
      where: { billId: payload.billId },
      data: {
        status: payload.status,
        totalCents: payload.totalCents,
        paymentRequestedAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onPaymentRegistered(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ) {
    const payload = event.payload as unknown as BillAmountsPayload;
    await tx.billStateView.updateMany({
      where: { billId: payload.billId },
      data: {
        status: payload.status,
        totalCents: payload.totalCents,
        paidCents: payload.paidCents ?? 0,
        paidAt: payload.status === 'PAID' ? event.occurredAt : null,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onAmounts(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as BillAmountsPayload;
    await tx.billStateView.updateMany({
      where: { billId: payload.billId },
      data: {
        status: payload.status,
        totalCents: payload.totalCents,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onPaymentReversed(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ) {
    const payload = event.payload as unknown as BillPaymentReversedPayload;
    const current = await tx.billStateView.findFirst({
      where: { billId: payload.billId, tenantId: event.tenantId },
    });
    if (!current || current.lastGlobalSeq >= event.globalSequence) return;
    // Historical reversals are deltas. PENDING payments cannot be reversed in
    // BillsService, so every accepted v1 reversal reduces received money.
    // Do not consult today's mutable Bill: replay must reproduce the stream.
    const absolute =
      payload.paidCents !== undefined &&
      payload.totalCents !== undefined &&
      payload.status !== undefined;
    const paidCents = absolute
      ? payload.paidCents!
      : current.paidCents - payload.amountCents;
    const totalCents = absolute ? payload.totalCents! : current.totalCents;
    if (
      !Number.isSafeInteger(paidCents) ||
      paidCents < 0 ||
      !Number.isSafeInteger(totalCents) ||
      totalCents < 0
    ) {
      throw new Error(
        `Invalid reversal balance in event ${event.id}; reconcile the incomplete stream`,
      );
    }
    const terminal =
      current.status === 'CLOSED' || current.status === 'CANCELLED';
    const status = terminal
      ? current.status
      : absolute
        ? payload.status!
        : current.status === 'OPEN'
          ? 'OPEN'
          : paidCents <= 0
            ? 'PAYMENT_REQUESTED'
            : paidCents < totalCents
              ? 'PARTIALLY_PAID'
              : 'PAID';
    await tx.billStateView.updateMany({
      where: {
        billId: payload.billId,
        tenantId: event.tenantId,
        lastGlobalSeq: { lt: event.globalSequence },
      },
      data: {
        status,
        totalCents,
        paidCents,
        paidAt:
          paidCents >= totalCents && paidCents > 0 ? current.paidAt : null,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onResumed(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as { billId: string };
    await tx.billStateView.updateMany({
      where: { billId: payload.billId },
      data: {
        status: 'OPEN',
        paymentRequestedAt: null,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onClosed(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as { billId: string };
    await tx.billStateView.updateMany({
      where: { billId: payload.billId },
      data: {
        status: 'CLOSED',
        closedAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onCancelled(event: StoredEvent, tx: Prisma.TransactionClient) {
    const payload = event.payload as unknown as { billId: string };
    await tx.billStateView.updateMany({
      where: { billId: payload.billId },
      data: {
        status: 'CANCELLED',
        cancelledAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }
}
