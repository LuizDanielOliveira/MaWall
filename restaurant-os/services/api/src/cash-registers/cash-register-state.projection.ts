import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ProjectionRegistry } from '../projections/projection-registry.service';
import type {
  Projection,
  StoredEvent,
} from '../projections/projection.types';
import {
  CASH_REGISTER_AGGREGATE_TYPE,
  CashRegisterEventType,
  type CashRegisterClosedPayload,
  type CashRegisterOpenedPayload,
} from './cash-events';

/**
 * Read model CashRegisterStateView reconstruído do stream do CashRegister (A4).
 * opened cria OPEN; closed finaliza com a conferência; reopened volta a OPEN.
 * Não-open usa updateMany p/ tolerar caixas antigos sem opened histórico.
 */
@Injectable()
export class CashRegisterStateProjection implements Projection, OnModuleInit {
  readonly name = 'cash_register_state';
  readonly aggregateTypes = [CASH_REGISTER_AGGREGATE_TYPE] as const;

  constructor(private readonly registry: ProjectionRegistry) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    switch (event.eventType) {
      case CashRegisterEventType.Opened:
        return this.onOpened(event, tx);
      case CashRegisterEventType.Closed:
        return this.onClosed(event, tx);
      case CashRegisterEventType.Reopened:
        return this.onReopened(event, tx);
      default:
        return;
    }
  }

  async reset(tx: Prisma.TransactionClient): Promise<void> {
    await tx.cashRegisterStateView.deleteMany({});
  }

  private async onOpened(event: StoredEvent, tx: Prisma.TransactionClient) {
    const p = event.payload as unknown as CashRegisterOpenedPayload;
    await tx.cashRegisterStateView.upsert({
      where: { cashRegisterId: p.cashRegisterId },
      create: {
        cashRegisterId: p.cashRegisterId,
        tenantId: event.tenantId,
        branchId: event.branchId,
        shiftId: p.shiftId ?? null,
        status: 'OPEN',
        openingAmountCents: p.openingAmountCents,
        openedAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
      update: {
        status: 'OPEN',
        openingAmountCents: p.openingAmountCents,
        openedAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onClosed(event: StoredEvent, tx: Prisma.TransactionClient) {
    const p = event.payload as unknown as CashRegisterClosedPayload;
    await tx.cashRegisterStateView.updateMany({
      where: { cashRegisterId: p.cashRegisterId },
      data: {
        status: 'CLOSED',
        expectedCashCents: p.expectedCashCents,
        countedCashCents: p.countedCashCents,
        differenceCents: p.differenceCents,
        closedAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onReopened(event: StoredEvent, tx: Prisma.TransactionClient) {
    const p = event.payload as unknown as { cashRegisterId: string };
    await tx.cashRegisterStateView.updateMany({
      where: { cashRegisterId: p.cashRegisterId },
      data: {
        status: 'OPEN',
        closedAt: null,
        countedCashCents: null,
        differenceCents: null,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }
}
