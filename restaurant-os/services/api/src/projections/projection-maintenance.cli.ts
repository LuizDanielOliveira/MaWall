import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { BillStateProjection } from '../bills/bill-state.projection';
import { OrderStateProjection } from '../orders/order-state.projection';
import { OrderItemStateProjection } from '../orders/order-item-state.projection';
import { TableSessionStateProjection } from '../table-sessions/table-session-state.projection';
import { CashRegisterStateProjection } from '../cash-registers/cash-register-state.projection';
import { DeadlineProjection } from '../deadlines/deadline.projection';
import { CheckpointService } from './checkpoint.service';
import { ProjectionRegistry } from './projection-registry.service';
import { ProjectionRunner } from './projection.runner';

/** Standalone operator command: no HTTP server, schedulers or external provider. */
async function main() {
  const [command = 'status', name, confirmation] = process.argv.slice(2);
  if (!['status', 'rebuild', 'catch-up', 'prune'].includes(command))
    throw new Error('Expected status, rebuild, catch-up or prune');
  if (command !== 'status' && !name)
    throw new Error('Specify exactly one projection');
  if (command === 'rebuild' && confirmation !== '--confirm-maintenance') {
    throw new Error(
      'Rebuild clears this read model globally. Pause its consumers/workers and pass --confirm-maintenance in the approved maintenance window.',
    );
  }
  const config = new ConfigService(process.env);
  const context = new TenantContextService(config);
  const prisma = new PrismaService(config, context);
  const registry = new ProjectionRegistry();
  const runner = new ProjectionRunner(
    prisma,
    new CheckpointService(prisma),
    context,
  );
  const projections = [
    new BillStateProjection(registry),
    new OrderStateProjection(registry),
    new OrderItemStateProjection(registry),
    new TableSessionStateProjection(registry),
    new CashRegisterStateProjection(registry),
    new DeadlineProjection(registry, {
      // Maintenance has no socket server. Resolve the same persisted alert
      // state inside the supplied projection transaction; clients refresh after
      // the maintenance window, rather than receiving historical notifications.
      async resolveByReference(
        tenantId,
        branchId,
        types,
        entity,
        entityId,
        db = prisma,
      ) {
        const result = await db.operationalAlert.updateMany({
          where: {
            tenantId,
            branchId,
            type: { in: types },
            entity,
            entityId,
            status: { in: ['OPEN', 'ACKNOWLEDGED'] },
          },
          data: {
            status: 'RESOLVED',
            resolvedAt: new Date(),
            autoResolved: true,
            resolvedReason: 'A condição deixou de existir.',
          },
        });
        return result.count;
      },
    }),
  ];
  const selected = projections.find((projection) => projection.name === name);
  if (name && !selected) throw new Error(`Unknown projection: ${name}`);
  try {
    await context.runWithSystemScope(
      {
        name: 'projection-maintenance',
        owner: 'ProjectionMaintenanceCli.main',
        reason: `Operador solicitou ${command} da projeção ${name ?? 'todas'}; processo dedicado sem servidor ou provedores`,
      },
      async () => {
        if (command === 'rebuild') print(await runner.rebuild(selected!));
        if (command === 'catch-up') print(await runner.catchUp(selected!));
        if (command === 'prune') {
          // Bounded deletion of superseded generations only. Current receipts
          // remain the exactly-once record and are NEVER age-pruned.
          const state = await prisma.projectionCheckpoint.findUnique({
            where: { name: name! },
          });
          if (state) {
            const old = await prisma.projectionEventApplication.findMany({
              where: {
                projectionName: name,
                generation: { lt: state.generation },
              },
              take: 500,
              select: { generation: true, eventId: true },
            });
            if (old.length > 0)
              print(
                await prisma.projectionEventApplication.deleteMany({
                  where: {
                    projectionName: name,
                    OR: old.map(({ generation, eventId }) => ({
                      generation,
                      eventId,
                    })),
                  },
                }),
              );
          }
        }
        const states = await prisma.projectionCheckpoint.findMany({
          where: name ? { name } : {},
          orderBy: { name: 'asc' },
        });
        for (const state of states) {
          const pending = await prisma.projectionEventApplication.count({
            where: {
              projectionName: state.name,
              generation: state.generation,
              appliedAt: null,
            },
          });
          print({
            ...state,
            pending,
            caughtUp:
              !state.repairRequired &&
              state.subscriptionActive &&
              state.backfillCursor >= state.backfillUntil &&
              pending === 0,
          });
        }
      },
    );
  } finally {
    await prisma.onModuleDestroy();
  }
}
function print(value: unknown) {
  console.log(
    JSON.stringify(value, (_key, entry: unknown) =>
      typeof entry === 'bigint' ? entry.toString() : entry,
    ),
  );
}
void main().catch((error: unknown) => {
  console.error(
    error instanceof Error ? error.message : 'Projection maintenance failed',
  );
  process.exitCode = 1;
});
