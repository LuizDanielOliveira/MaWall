import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ProjectionRegistry } from '../projections/projection-registry.service';
import type {
  Projection,
  StoredEvent,
} from '../projections/projection.types';
import {
  TABLE_SESSION_AGGREGATE_TYPE,
  TableSessionEventType,
  type TableSessionOpenedPayload,
} from './table-session-events';

/**
 * Read model TableSessionStateView reconstruído do stream do TableSession (A3).
 * opened cria a linha OPEN; closed/cancelled finalizam. Não-open usa updateMany
 * p/ tolerar sessões antigas sem opened histórico. Exactly-once via runner.
 */
@Injectable()
export class TableSessionStateProjection implements Projection, OnModuleInit {
  readonly name = 'table_session_state';
  readonly aggregateTypes = [TABLE_SESSION_AGGREGATE_TYPE] as const;

  constructor(private readonly registry: ProjectionRegistry) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async handle(
    event: StoredEvent,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    switch (event.eventType) {
      case TableSessionEventType.Opened:
        return this.onOpened(event, tx);
      case TableSessionEventType.Closed:
        return this.onClosed(event, tx);
      case TableSessionEventType.Cancelled:
        return this.onCancelled(event, tx);
      default:
        return;
    }
  }

  async reset(tx: Prisma.TransactionClient): Promise<void> {
    await tx.tableSessionStateView.deleteMany({});
  }

  private async onOpened(event: StoredEvent, tx: Prisma.TransactionClient) {
    const p = event.payload as unknown as TableSessionOpenedPayload;
    await tx.tableSessionStateView.upsert({
      where: { tableSessionId: p.tableSessionId },
      create: {
        tableSessionId: p.tableSessionId,
        tenantId: event.tenantId,
        branchId: event.branchId,
        tableId: p.tableId,
        tableCode: p.tableCode ?? null,
        customerId: p.customerId ?? null,
        partySize: p.partySize ?? null,
        waiterId: p.waiterId ?? null,
        status: 'OPEN',
        openedAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
      update: { status: 'OPEN', lastGlobalSeq: event.globalSequence },
    });
  }

  private async onClosed(event: StoredEvent, tx: Prisma.TransactionClient) {
    const p = event.payload as unknown as { tableSessionId: string };
    await tx.tableSessionStateView.updateMany({
      where: { tableSessionId: p.tableSessionId },
      data: {
        status: 'CLOSED',
        closedAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }

  private async onCancelled(event: StoredEvent, tx: Prisma.TransactionClient) {
    const p = event.payload as unknown as { tableSessionId: string };
    await tx.tableSessionStateView.updateMany({
      where: { tableSessionId: p.tableSessionId },
      data: {
        status: 'CANCELLED',
        cancelledAt: event.occurredAt,
        lastGlobalSeq: event.globalSequence,
      },
    });
  }
}
