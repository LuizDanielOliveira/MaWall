import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  type ComparableProjectionRecord,
  type ProjectionDriftResult,
  type ProjectionHealthStatus,
  reconcileProjectionRecords,
} from './projection-drift';

const DEFAULT_SAMPLE_LIMIT = 10;

const PROJECTION_SPECS = [
  {
    name: 'order_state',
    aggregateType: 'Order',
    openingEventType: 'order.created',
  },
  {
    name: 'bill_state',
    aggregateType: 'Bill',
    openingEventType: 'bill.opened',
  },
  {
    name: 'table_session_state',
    aggregateType: 'TableSession',
    openingEventType: 'table_session.opened',
  },
  {
    name: 'cash_register_state',
    aggregateType: 'CashRegister',
    openingEventType: 'cash_register.opened',
  },
] as const;

type ProjectionSpec = (typeof PROJECTION_SPECS)[number];

export interface ProjectionDriftScope {
  tenantId: string;
  branchId?: string | null;
}

export interface ProjectionDriftReport {
  status: ProjectionHealthStatus;
  measuredAt: string;
  scope: { tenantId: string; branchId: string };
  totals: {
    projections: number;
    canonicalRows: number;
    projectionRows: number;
    missingOpeningEvents: number;
    eventsBehind: number;
    driftRows: number;
    mismatchedFields: number;
  };
  projections: ProjectionDriftResult[];
}

/**
 * Reconciliador operacional somente leitura do caminho
 * CRUD -> EventStoreEntry -> *StateView.
 *
 * A leitura inteira acontece no mesmo snapshot REPEATABLE READ. Isso impede
 * que uma escrita concorrente apareça apenas de um lado da comparação e gere
 * um falso positivo. Nenhuma correção é aplicada automaticamente: o relatório
 * serve como gate mensurável antes de rebuild ou intervenção humana.
 */
@Injectable()
export class ProjectionDriftService {
  constructor(private readonly prisma: PrismaService) {}

  async inspect(
    scope: ProjectionDriftScope,
    sampleLimit = DEFAULT_SAMPLE_LIMIT,
  ): Promise<ProjectionDriftReport> {
    if (!scope.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }

    const normalizedScope = {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    };

    return this.prisma.$transaction(
      (tx) => this.inspectSnapshot(tx, normalizedScope, sampleLimit),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  private async inspectSnapshot(
    tx: Prisma.TransactionClient,
    scope: { tenantId: string; branchId: string },
    sampleLimit: number,
  ): Promise<ProjectionDriftReport> {
    const where = { tenantId: scope.tenantId, branchId: scope.branchId };

    const [
      orders,
      orderViews,
      bills,
      billViews,
      tableSessions,
      tableSessionViews,
      cashRegisters,
      cashRegisterViews,
      openingEvents,
      checkpoints,
    ] = await Promise.all([
      tx.order.findMany({
        where,
        select: {
          id: true,
          tenantId: true,
          branchId: true,
          tableSessionId: true,
          channel: true,
          status: true,
          sentAt: true,
          cancelledAt: true,
          items: { select: { status: true } },
        },
      }),
      tx.orderStateView.findMany({ where }),
      tx.bill.findMany({
        where,
        select: {
          id: true,
          tenantId: true,
          branchId: true,
          tableSessionId: true,
          orderId: true,
          channel: true,
          status: true,
          totalCents: true,
          paidCents: true,
          closedAt: true,
        },
      }),
      tx.billStateView.findMany({ where }),
      tx.tableSession.findMany({
        where,
        select: {
          id: true,
          tenantId: true,
          branchId: true,
          tableId: true,
          customerId: true,
          partySize: true,
          waiterId: true,
          status: true,
          closedAt: true,
        },
      }),
      tx.tableSessionStateView.findMany({ where }),
      // Um caixa cadastrado mas nunca aberto ainda não iniciou seu stream.
      tx.cashRegister.findMany({
        where: { ...where, openedAt: { not: null } },
        select: {
          id: true,
          tenantId: true,
          branchId: true,
          shiftId: true,
          status: true,
          openingAmountCents: true,
          closingAmountCents: true,
          expectedCashCents: true,
          differenceCents: true,
          openedAt: true,
          closedAt: true,
        },
      }),
      tx.cashRegisterStateView.findMany({ where }),
      tx.eventStoreEntry.findMany({
        where: {
          ...where,
          OR: PROJECTION_SPECS.map((spec) => ({
            aggregateType: spec.aggregateType,
            eventType: spec.openingEventType,
          })),
        },
        select: {
          aggregateType: true,
          aggregateId: true,
          eventType: true,
        },
      }),
      tx.projectionCheckpoint.findMany({
        where: { name: { in: PROJECTION_SPECS.map((spec) => spec.name) } },
        select: { name: true, lastGlobalSeq: true },
      }),
    ]);

    const checkpointByName = new Map(
      checkpoints.map((checkpoint) => [
        checkpoint.name,
        checkpoint.lastGlobalSeq,
      ]),
    );
    const openingIdsByProjection = new Map<string, Set<string>>();
    for (const spec of PROJECTION_SPECS) {
      openingIdsByProjection.set(spec.name, new Set());
    }
    for (const event of openingEvents) {
      const spec = PROJECTION_SPECS.find(
        (candidate) =>
          candidate.aggregateType === event.aggregateType &&
          candidate.openingEventType === event.eventType,
      );
      if (spec) openingIdsByProjection.get(spec.name)?.add(event.aggregateId);
    }

    const records = new Map<
      ProjectionSpec['name'],
      {
        canonical: ComparableProjectionRecord[];
        projected: ComparableProjectionRecord[];
      }
    >([
      [
        'order_state',
        {
          canonical: orders.map((order) => ({
            id: order.id,
            fields: {
              tenantId: order.tenantId,
              branchId: order.branchId,
              tableSessionId: order.tableSessionId,
              channel: String(order.channel),
              status: String(order.status),
              itemCount: order.items.filter(
                (item) => String(item.status) !== 'CANCELLED',
              ).length,
              cancelledItems: order.items.filter(
                (item) => String(item.status) === 'CANCELLED',
              ).length,
              sentAtSet: order.sentAt !== null,
              cancelledAtSet: order.cancelledAt !== null,
            },
          })),
          projected: orderViews.map((view) => ({
            id: view.orderId,
            fields: {
              tenantId: view.tenantId,
              branchId: view.branchId,
              tableSessionId: view.tableSessionId,
              channel: view.channel,
              status: view.status,
              itemCount: view.itemCount,
              cancelledItems: view.cancelledItems,
              sentAtSet: view.sentAt !== null,
              cancelledAtSet: view.cancelledAt !== null,
            },
          })),
        },
      ],
      [
        'bill_state',
        {
          canonical: bills.map((bill) => ({
            id: bill.id,
            fields: {
              tenantId: bill.tenantId,
              branchId: bill.branchId,
              tableSessionId: bill.tableSessionId,
              orderId: bill.orderId,
              channel: String(bill.channel),
              status: String(bill.status),
              totalCents: bill.totalCents,
              paidCents: bill.paidCents,
              closedAtSet:
                String(bill.status) === 'CLOSED' && bill.closedAt !== null,
              cancelledAtSet:
                String(bill.status) === 'CANCELLED' && bill.closedAt !== null,
            },
          })),
          projected: billViews.map((view) => ({
            id: view.billId,
            fields: {
              tenantId: view.tenantId,
              branchId: view.branchId,
              tableSessionId: view.tableSessionId,
              orderId: view.orderId,
              channel: view.channel,
              status: view.status,
              totalCents: view.totalCents,
              paidCents: view.paidCents,
              closedAtSet: view.closedAt !== null,
              cancelledAtSet: view.cancelledAt !== null,
            },
          })),
        },
      ],
      [
        'table_session_state',
        {
          canonical: tableSessions.map((session) => ({
            id: session.id,
            fields: {
              tenantId: session.tenantId,
              branchId: session.branchId,
              tableId: session.tableId,
              customerId: session.customerId,
              partySize: session.partySize,
              waiterId: session.waiterId,
              status: String(session.status),
              closedAtSet:
                String(session.status) === 'CLOSED' &&
                session.closedAt !== null,
              cancelledAtSet:
                String(session.status) === 'CANCELLED' &&
                session.closedAt !== null,
            },
          })),
          projected: tableSessionViews.map((view) => ({
            id: view.tableSessionId,
            fields: {
              tenantId: view.tenantId,
              branchId: view.branchId,
              tableId: view.tableId,
              customerId: view.customerId,
              partySize: view.partySize,
              waiterId: view.waiterId,
              status: view.status,
              closedAtSet: view.closedAt !== null,
              cancelledAtSet: view.cancelledAt !== null,
            },
          })),
        },
      ],
      [
        'cash_register_state',
        {
          canonical: cashRegisters.map((register) => ({
            id: register.id,
            fields: {
              tenantId: register.tenantId,
              branchId: register.branchId,
              shiftId: register.shiftId,
              status: String(register.status),
              openingAmountCents: register.openingAmountCents,
              expectedCashCents: register.expectedCashCents,
              countedCashCents:
                String(register.status) === 'CLOSED'
                  ? register.closingAmountCents
                  : null,
              differenceCents: register.differenceCents,
              openedAtSet: register.openedAt !== null,
              closedAtSet: register.closedAt !== null,
            },
          })),
          projected: cashRegisterViews.map((view) => ({
            id: view.cashRegisterId,
            fields: {
              tenantId: view.tenantId,
              branchId: view.branchId,
              shiftId: view.shiftId,
              status: view.status,
              openingAmountCents: view.openingAmountCents,
              expectedCashCents: view.expectedCashCents,
              countedCashCents: view.countedCashCents,
              differenceCents: view.differenceCents,
              openedAtSet: view.openedAt !== null,
              closedAtSet: view.closedAt !== null,
            },
          })),
        },
      ],
    ]);

    const positions = await Promise.all(
      PROJECTION_SPECS.map(async (spec) => {
        const checkpoint = checkpointByName.get(spec.name) ?? 0n;
        const eventWhere = {
          ...where,
          aggregateType: spec.aggregateType,
        };
        const [latest, eventsBehind] = await Promise.all([
          tx.eventStoreEntry.findFirst({
            where: eventWhere,
            select: { globalSequence: true },
            orderBy: { globalSequence: 'desc' },
          }),
          tx.eventStoreEntry.count({
            where: {
              ...eventWhere,
              globalSequence: { gt: checkpoint },
            },
          }),
        ]);
        return {
          spec,
          checkpoint,
          latestRelevantGlobalSequence: latest?.globalSequence ?? 0n,
          eventsBehind,
        };
      }),
    );

    const projections = positions.map((position) => {
      const projectionRecords = records.get(position.spec.name);
      if (!projectionRecords) {
        throw new Error(`Missing drift mapping: ${position.spec.name}`);
      }
      return reconcileProjectionRecords(
        {
          ...position.spec,
          ...projectionRecords,
          aggregateIdsWithOpeningEvent:
            openingIdsByProjection.get(position.spec.name) ?? new Set(),
          checkpoint: position.checkpoint,
          latestRelevantGlobalSequence: position.latestRelevantGlobalSequence,
          eventsBehind: position.eventsBehind,
        },
        sampleLimit,
      );
    });

    return {
      status: overallStatus(projections),
      measuredAt: new Date().toISOString(),
      scope,
      totals: {
        projections: projections.length,
        canonicalRows: sum(projections, (item) => item.coverage.canonicalRows),
        projectionRows: sum(projections, (item) => item.drift.projectionRows),
        missingOpeningEvents: sum(
          projections,
          (item) => item.coverage.missingOpeningEvents,
        ),
        eventsBehind: sum(projections, (item) => item.checkpoint.eventsBehind),
        driftRows: sum(projections, (item) => item.drift.totalDriftRows),
        mismatchedFields: sum(
          projections,
          (item) => item.drift.mismatchedFields,
        ),
      },
      projections,
    };
  }
}

function overallStatus(
  projections: ProjectionDriftResult[],
): ProjectionHealthStatus {
  if (projections.some((projection) => projection.status === 'DRIFTED')) {
    return 'DRIFTED';
  }
  if (projections.some((projection) => projection.status === 'LAGGING')) {
    return 'LAGGING';
  }
  return 'CONSISTENT';
}

function sum(
  projections: ProjectionDriftResult[],
  value: (projection: ProjectionDriftResult) => number,
): number {
  return projections.reduce(
    (total, projection) => total + value(projection),
    0,
  );
}
