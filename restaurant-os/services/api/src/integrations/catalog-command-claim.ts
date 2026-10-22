import { Prisma, ProviderCommandStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  catalogCommandBatchId,
  isCatalogBatchCommand,
  isCatalogMutationCommand,
  CATALOG_BATCH_COMMAND_TYPES,
  CATALOG_OPTION_COMMAND_TYPES,
} from './catalog-command-batch';
import {
  loadKillSwitchInput,
  resolveKillSwitch,
} from './integration-kill-switch';
import type { ProviderCommandRow } from './provider-command-dispatch';

/** Short database-only claim; no network call runs while the lock is held. */
export async function claimCatalogCommands(
  prisma: PrismaService,
  tenantId: string,
  commands: readonly ProviderCommandRow[],
  now: Date,
): Promise<boolean> {
  // Prisma reuses an ambient HTTP transaction. Catching a lost claim there
  // would not roll back a partial update; the drain must run after COMMIT.
  if (prisma.hasAmbientTransaction?.() || !commands.length) return false;
  const lostClaim = new Error('CATALOG_BATCH_CLAIM_LOST');
  try {
    return await prisma.$transaction(async (tx) => {
      const first = await tx.providerCommandJournal.findFirst({
        where: { tenantId, id: commands[0].id },
      });
      if (!first || !isCatalogMutationCommand(first.type)) return false;
      const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT "id" FROM "IntegrationConnection"
        WHERE "tenantId"=${tenantId} AND "branchId"=${first.branchId}
          AND "id"=${first.connectionId} FOR UPDATE
      `);
      if (!locked.length) return false;
      const connection = await tx.integrationConnection.findFirst({
        where: { tenantId, branchId: first.branchId, id: first.connectionId },
      });
      if (
        !connection ||
        (first.executionRevision !== null &&
          connection.executionRevision !== first.executionRevision)
      )
        return false;
      const config = connection.config;
      if (
        connection.provider === 'ifood' &&
        (!config ||
          typeof config !== 'object' ||
          Array.isArray(config) ||
          config.merchantId !== first.merchantRef)
      )
        return false;
      const gate = resolveKillSwitch(
        await loadKillSwitchInput(tx, {
          tenantId,
          connectionId: first.connectionId,
        }),
        'COMMAND_PROVIDER',
      );
      if (!gate.allowed) return false;
      const selected = await tx.providerCommandJournal.findMany({
        where: {
          tenantId,
          branchId: first.branchId,
          connectionId: first.connectionId,
          merchantRef: first.merchantRef,
          executionRevision: first.executionRevision,
          id: { in: commands.map((command) => command.id) },
          status: ProviderCommandStatus.PENDING,
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        },
      });
      if (
        selected.length !== commands.length ||
        selected.some((row) => {
          const expected = commands.find((command) => command.id === row.id)!;
          return (
            row.type !== expected.type ||
            row.externalId !== expected.externalId ||
            row.idempotencyKey !== expected.idempotencyKey ||
            row.attempts !== expected.attempts ||
            (row.attempts > 0 &&
              (!row.payload ||
                typeof row.payload !== 'object' ||
                Array.isArray(row.payload) ||
                row.payload.catalogUncertainty !== false)) ||
            row.executionRevision !== expected.executionRevision ||
            catalogCommandBatchId(row.payload) !==
              catalogCommandBatchId(expected.payload)
          );
        })
      )
        return false;
      const batchId = catalogCommandBatchId(first.payload);
      if (batchId && isCatalogBatchCommand(first.type)) {
        // A page/retry must not claim only the currently due subset of a batch.
        const unselected = await tx.providerCommandJournal.count({
          where: {
            tenantId,
            branchId: first.branchId,
            connectionId: first.connectionId,
            merchantRef: first.merchantRef,
            executionRevision: first.executionRevision,
            type: first.type,
            payload: { path: ['catalogBatchId'], equals: batchId },
            status: {
              in: [
                ProviderCommandStatus.PENDING,
                ProviderCommandStatus.IN_FLIGHT,
              ],
            },
            id: { notIn: selected.map((row) => row.id) },
          },
        });
        if (unselected) return false;
      }
      const predecessor = await tx.providerCommandJournal.findFirst({
        where: {
          tenantId,
          branchId: first.branchId,
          connectionId: first.connectionId,
          merchantRef: first.merchantRef,
          // Remote effects outlive credential rotations. Only never-sent
          // PENDING commands are scoped to the current execution revision.
          AND: [
            {
              OR: [
                {
                  status: ProviderCommandStatus.PENDING,
                  executionRevision: first.executionRevision,
                },
                {
                  status: ProviderCommandStatus.PENDING,
                  attempts: { gt: 0 },
                  OR: [
                    { payload: { path: ['catalogUncertainty'], equals: true } },
                    {
                      payload: {
                        path: ['catalogUncertainty'],
                        equals: Prisma.AnyNull,
                      },
                    },
                  ],
                },
                { status: ProviderCommandStatus.IN_FLIGHT },
                {
                  status: ProviderCommandStatus.FAILED,
                  OR: [
                    { payload: { path: ['catalogUncertainty'], equals: true } },
                    {
                      payload: {
                        path: ['catalogUncertainty'],
                        equals: Prisma.AnyNull,
                      },
                    },
                  ],
                },
              ],
            },
          ],
          type: {
            in: [
              ...(isCatalogBatchCommand(first.type)
                ? CATALOG_BATCH_COMMAND_TYPES
                : CATALOG_OPTION_COMMAND_TYPES),
            ],
          },
          id: { notIn: selected.map((row) => row.id) },
          OR: selected.map((row) => ({
            externalId: row.externalId,
            OR: [
              { createdAt: { lt: row.createdAt } },
              { createdAt: row.createdAt, sequence: { lt: row.sequence } },
            ],
          })),
        },
        select: { id: true },
      });
      if (predecessor) return false;
      const claimed = await tx.providerCommandJournal.updateMany({
        where: {
          tenantId,
          branchId: first.branchId,
          connectionId: first.connectionId,
          status: ProviderCommandStatus.PENDING,
          OR: selected.map((row) => ({
            id: row.id,
            attempts: row.attempts,
            executionRevision: row.executionRevision,
            updatedAt: row.updatedAt,
          })),
        },
        data: { status: ProviderCommandStatus.IN_FLIGHT },
      });
      if (claimed.count !== commands.length) throw lostClaim;
      return true;
    });
  } catch (error) {
    if (error === lostClaim) return false;
    throw error;
  }
}
