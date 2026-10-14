import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  type ComparableProjectionRecord,
  type ProjectionDriftResult,
  type ProjectionHealthStatus,
  reconcileProjectionRecords,
} from './projection-drift';

const DEFAULT_SAMPLE_LIMIT = 10;
const MAX_DIAGNOSTIC_ROWS = 5000;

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
  diagnostics?: {
    strategy: 'snapshot-keyset';
    pages: number;
    pageSize: number;
    durationMs: number;
  };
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

  /** Offline operator path: bounded pages, one snapshot, no partial certificate. */
  async inspectPaged(
    scope: ProjectionDriftScope,
    pageSize = 500,
    sampleLimit = DEFAULT_SAMPLE_LIMIT,
  ): Promise<ProjectionDriftReport> {
    if (!scope.branchId)
      throw new BadRequestException('Usuário sem filial ativa');
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 500)
      throw new BadRequestException(
        'Página de diagnóstico deve ter entre 1 e 500 IDs',
      );
    const normalized = { tenantId: scope.tenantId, branchId: scope.branchId };
    const limit = Math.min(100, Math.max(0, Math.floor(sampleLimit) || 0));
    const startedAt = Date.now();
    return this.prisma.$transaction(
      async (tx) => {
        // A long snapshot is intentional only for this explicit operator path.
        // The whole transaction and every server statement remain time bounded.
        await tx.$executeRaw`SET LOCAL statement_timeout = '55000ms'`;
        const projections: ProjectionDriftResult[] = [];
        let pages = 0;
        for (const spec of PROJECTION_SPECS) {
          let after: string | null = null;
          let aggregate: ProjectionDriftResult | undefined;
          while (true) {
            const ids = await this.pageIds(
              tx,
              normalized,
              spec,
              after,
              pageSize,
            );
            const report = await this.inspectSnapshot(tx, normalized, limit, {
              name: spec.name,
              ids,
            });
            const page = report.projections.find(
              (row) => row.name === spec.name,
            )!;
            aggregate = aggregate
              ? mergeDriftPages(aggregate, page, limit)
              : page;
            pages++;
            if (ids.length < pageSize) break;
            after = ids[ids.length - 1];
          }
          projections.push(aggregate);
        }
        return {
          status: overallStatus(projections),
          measuredAt: new Date().toISOString(),
          scope: normalized,
          totals: reportTotals(projections),
          projections,
          diagnostics: {
            strategy: 'snapshot-keyset',
            pages,
            pageSize,
            durationMs: Date.now() - startedAt,
          },
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 60_000,
      },
    );
  }

  private async pageIds(
    tx: Prisma.TransactionClient,
    scope: { tenantId: string; branchId: string },
    spec: ProjectionSpec,
    after: string | null,
    pageSize: number,
  ) {
    // Identifiers are exclusively from this static allowlist. Values remain
    // parameters, both sides have tenant/branch predicates, and SQL owns the
    // collation/order so the cursor cannot skip IDs at page boundaries.
    const tables = {
      order_state: ['"Order"', '"OrderStateView"', '"orderId"'],
      bill_state: ['"Bill"', '"BillStateView"', '"billId"'],
      table_session_state: [
        '"TableSession"',
        '"TableSessionStateView"',
        '"tableSessionId"',
      ],
      cash_register_state: [
        '"CashRegister"',
        '"CashRegisterStateView"',
        '"cashRegisterId"',
      ],
    } as const;
    const [canonical, projected, key] = tables[spec.name].map((value) =>
      Prisma.raw(value),
    );
    const started =
      spec.name === 'cash_register_state'
        ? Prisma.sql`AND "openedAt" IS NOT NULL`
        : Prisma.empty;
    const canonicalCursor =
      after === null ? Prisma.empty : Prisma.sql`AND "id" > ${after}`;
    const projectedCursor =
      after === null ? Prisma.empty : Prisma.sql`AND ${key} > ${after}`;
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      WITH canonical_ids AS (
        SELECT "id" FROM ${canonical} WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId}
          ${started} ${canonicalCursor} ORDER BY "id" LIMIT ${pageSize}
      ), projected_ids AS (
        SELECT ${key} AS "id" FROM ${projected} WHERE "tenantId" = ${scope.tenantId} AND "branchId" = ${scope.branchId}
          ${projectedCursor} ORDER BY ${key} LIMIT ${pageSize}
      )
      SELECT COALESCE(c."id", p."id") AS "id" FROM canonical_ids c
      FULL OUTER JOIN projected_ids p ON c."id" = p."id"
      ORDER BY "id" LIMIT ${pageSize}
    `);
    return rows.map((row) => row.id);
  }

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
      (tx) =>
        this.inspectSnapshot(
          tx,
          normalizedScope,
          Math.min(100, Math.max(0, Math.floor(sampleLimit) || 0)),
        ),
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 15000,
      },
    );
  }

  private async inspectSnapshot(
    tx: Prisma.TransactionClient,
    scope: { tenantId: string; branchId: string },
    sampleLimit: number,
    slice?: { name: ProjectionSpec['name']; ids: string[] },
  ): Promise<ProjectionDriftReport> {
    const where = { tenantId: scope.tenantId, branchId: scope.branchId };
    const whereFor = (name: ProjectionSpec['name'], key = 'id') => ({
      ...where,
      ...(slice ? { [key]: { in: slice.name === name ? slice.ids : [] } } : {}),
    });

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
      orderItemGroups,
    ] = await Promise.all([
      tx.order.findMany({
        where: whereFor('order_state'),
        take: MAX_DIAGNOSTIC_ROWS + 1,
        select: {
          id: true,
          tenantId: true,
          branchId: true,
          tableSessionId: true,
          channel: true,
          status: true,
          sentAt: true,
          cancelledAt: true,
        },
      }),
      tx.orderStateView.findMany({
        where: whereFor('order_state', 'orderId'),
        take: MAX_DIAGNOSTIC_ROWS + 1,
      }),
      tx.bill.findMany({
        where: whereFor('bill_state'),
        take: MAX_DIAGNOSTIC_ROWS + 1,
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
      tx.billStateView.findMany({
        where: whereFor('bill_state', 'billId'),
        take: MAX_DIAGNOSTIC_ROWS + 1,
      }),
      tx.tableSession.findMany({
        where: whereFor('table_session_state'),
        take: MAX_DIAGNOSTIC_ROWS + 1,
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
      tx.tableSessionStateView.findMany({
        where: whereFor('table_session_state', 'tableSessionId'),
        take: MAX_DIAGNOSTIC_ROWS + 1,
      }),
      // Um caixa cadastrado mas nunca aberto ainda não iniciou seu stream.
      tx.cashRegister.findMany({
        where: { ...whereFor('cash_register_state'), openedAt: { not: null } },
        take: MAX_DIAGNOSTIC_ROWS + 1,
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
      tx.cashRegisterStateView.findMany({
        where: whereFor('cash_register_state', 'cashRegisterId'),
        take: MAX_DIAGNOSTIC_ROWS + 1,
      }),
      tx.eventStoreEntry.findMany({
        take: MAX_DIAGNOSTIC_ROWS + 1,
        where: {
          ...where,
          ...(slice
            ? {
                aggregateId: { in: slice.ids },
                aggregateType: PROJECTION_SPECS.find(
                  (spec) => spec.name === slice.name,
                )!.aggregateType,
              }
            : {}),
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
        select: {
          name: true,
          lastGlobalSeq: true,
          generation: true,
          subscriptionActive: true,
          repairRequired: true,
          backfillCursor: true,
          backfillUntil: true,
        },
      }),
      tx.orderItem.groupBy({
        by: ['orderId', 'status'],
        where: whereFor('order_state', 'orderId'),
        _count: { _all: true },
        orderBy: [{ orderId: 'asc' }, { status: 'asc' }],
        take: MAX_DIAGNOSTIC_ROWS + 1,
      }),
    ]);

    if (
      [
        orders,
        orderViews,
        bills,
        billViews,
        tableSessions,
        tableSessionViews,
        cashRegisters,
        cashRegisterViews,
        openingEvents,
        orderItemGroups,
      ].some((rows) => rows.length > MAX_DIAGNOSTIC_ROWS)
    ) {
      throw new ServiceUnavailableException({
        code: 'PROJECTION_DIAGNOSTIC_BUDGET_EXCEEDED',
        message:
          'Inspeção excede o limite de 5000 registros/grupos por fonte; use a CLI projection-drift paginada. Nenhum resultado parcial foi certificado.',
      });
    }
    const itemCounts = new Map<string, { active: number; cancelled: number }>();
    for (const group of orderItemGroups) {
      const counts = itemCounts.get(group.orderId) ?? {
        active: 0,
        cancelled: 0,
      };
      if (String(group.status) === 'CANCELLED')
        counts.cancelled += group._count._all;
      else counts.active += group._count._all;
      itemCounts.set(group.orderId, counts);
    }
    const checkpointByName = new Map(
      checkpoints.map((checkpoint) => [checkpoint.name, checkpoint]),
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
              itemCount: itemCounts.get(order.id)?.active ?? 0,
              cancelledItems: itemCounts.get(order.id)?.cancelled ?? 0,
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
        const state = checkpointByName.get(spec.name);
        const checkpoint = state?.lastGlobalSeq ?? 0n;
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
          tx.projectionEventApplication.count({
            where: {
              projectionName: spec.name,
              generation: state?.generation ?? 0,
              appliedAt: null,
              event: eventWhere,
            },
          }),
        ]);
        return {
          spec,
          checkpoint,
          latestRelevantGlobalSequence: latest?.globalSequence ?? 0n,
          eventsBehind,
          repairRequired: !state?.subscriptionActive || state.repairRequired,
          backfillPending:
            !!state && state.backfillCursor < state.backfillUntil,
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
          repairRequired: position.repairRequired,
          backfillPending: position.backfillPending,
        },
        sampleLimit,
      );
    });

    return {
      status: overallStatus(projections),
      measuredAt: new Date().toISOString(),
      scope,
      totals: reportTotals(projections),
      projections,
    };
  }
}

function overallStatus(
  projections: ProjectionDriftResult[],
): ProjectionHealthStatus {
  if (projections.some((projection) => projection.status === 'REPAIR_REQUIRED'))
    return 'REPAIR_REQUIRED';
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

function reportTotals(projections: ProjectionDriftResult[]) {
  return {
    projections: projections.length,
    canonicalRows: sum(projections, (item) => item.coverage.canonicalRows),
    projectionRows: sum(projections, (item) => item.drift.projectionRows),
    missingOpeningEvents: sum(
      projections,
      (item) => item.coverage.missingOpeningEvents,
    ),
    eventsBehind: sum(projections, (item) => item.checkpoint.eventsBehind),
    driftRows: sum(projections, (item) => item.drift.totalDriftRows),
    mismatchedFields: sum(projections, (item) => item.drift.mismatchedFields),
  };
}

function mergeDriftPages(
  left: ProjectionDriftResult,
  right: ProjectionDriftResult,
  sampleLimit: number,
): ProjectionDriftResult {
  const canonicalRows =
    left.coverage.canonicalRows + right.coverage.canonicalRows;
  const rowsWithOpeningEvent =
    left.coverage.rowsWithOpeningEvent + right.coverage.rowsWithOpeningEvent;
  return {
    ...left,
    status: overallStatus([left, right]),
    coverage: {
      canonicalRows,
      rowsWithOpeningEvent,
      missingOpeningEvents:
        left.coverage.missingOpeningEvents +
        right.coverage.missingOpeningEvents,
      openingEventCoveragePercent:
        canonicalRows === 0
          ? 100
          : Math.round((rowsWithOpeningEvent / canonicalRows) * 10_000) / 100,
      missingOpeningEventIds: [
        ...left.coverage.missingOpeningEventIds,
        ...right.coverage.missingOpeningEventIds,
      ].slice(0, sampleLimit),
    },
    drift: {
      projectionRows: left.drift.projectionRows + right.drift.projectionRows,
      missingProjectionRows:
        left.drift.missingProjectionRows + right.drift.missingProjectionRows,
      orphanProjectionRows:
        left.drift.orphanProjectionRows + right.drift.orphanProjectionRows,
      mismatchedRows: left.drift.mismatchedRows + right.drift.mismatchedRows,
      mismatchedFields:
        left.drift.mismatchedFields + right.drift.mismatchedFields,
      totalDriftRows: left.drift.totalDriftRows + right.drift.totalDriftRows,
      verifiedWhileCaughtUp:
        left.drift.verifiedWhileCaughtUp || right.drift.verifiedWhileCaughtUp,
      samples: [...left.drift.samples, ...right.drift.samples].slice(
        0,
        sampleLimit,
      ),
    },
  };
}
