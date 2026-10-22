import { Prisma, type ProviderCommandJournal } from '@prisma/client';
import {
  CATALOG_BATCH_COMMAND_TYPES,
  CATALOG_OPTION_COMMAND_TYPES,
} from './catalog-command-batch';

type ResourceRow = Pick<
  ProviderCommandJournal,
  'type' | 'externalId' | 'payload'
>;
export type CatalogResourceScope = Pick<
  ProviderCommandJournal,
  'tenantId' | 'branchId' | 'connectionId' | 'merchantRef' | 'executionRevision'
>;

function object(value: unknown): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

/** Local identities are typed: an item and an option may share a UUID. */
export function catalogCommandResourceKeys(row: ResourceRow): string[] {
  if ((CATALOG_BATCH_COMMAND_TYPES as readonly string[]).includes(row.type))
    return [`ITEM:${row.externalId}`];
  if ((CATALOG_OPTION_COMMAND_TYPES as readonly string[]).includes(row.type))
    return [`OPTION:${row.externalId}`];
  const keys = object(row.payload).resourceKeys;
  if (
    row.type !== 'PUBLISH_CATALOG_ITEM' ||
    !Array.isArray(keys) ||
    !keys.length ||
    keys.some(
      (key) => typeof key !== 'string' || !/^(ITEM|OPTION):.+$/.test(key),
    )
  )
    return [];
  return [...new Set(keys as string[])];
}

/** Caller holds the connection row lock. Remote effects survive key rotation. */
export async function findCatalogResourceBlocker(
  tx: Prisma.TransactionClient,
  scope: CatalogResourceScope,
  resourceKeys: readonly string[],
  options: {
    excludeIds?: readonly string[];
    before?: Pick<ProviderCommandJournal, 'createdAt' | 'sequence'>;
  } = {},
) {
  if (!resourceKeys.length) throw new Error('CATALOG_RESOURCE_KEYS_REQUIRED');
  const uncertain: Prisma.ProviderCommandJournalWhereInput = {
    OR: [
      { payload: { path: ['catalogUncertainty'], equals: Prisma.AnyNull } },
      { NOT: { payload: { path: ['catalogUncertainty'], equals: false } } },
    ],
  };
  return tx.providerCommandJournal.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: scope.connectionId,
      merchantRef: scope.merchantRef,
      ...(options.excludeIds?.length
        ? { id: { notIn: [...options.excludeIds] } }
        : {}),
      AND: [
        {
          OR: [
            {
              status: 'PENDING',
              executionRevision: scope.executionRevision,
              // PostgreSQL now() is the transaction start, not insertion order.
              // Sequence is reserved only after the writer's connection lock.
              ...(options.before
                ? { sequence: { lt: options.before.sequence } }
                : {}),
            },
            // An already-sent effect blocks in either order, even for legacy
            // writers whose timestamps or sequence allocations interleaved.
            { status: 'PENDING', attempts: { gt: 0 }, ...uncertain },
            { status: 'IN_FLIGHT' },
            { status: 'FAILED', ...uncertain },
          ],
        },
        {
          OR: [
            {
              type: { in: [...CATALOG_BATCH_COMMAND_TYPES] },
              externalId: {
                in: resourceKeys
                  .filter((key) => key.startsWith('ITEM:'))
                  .map((key) => key.slice(5)),
              },
            },
            {
              type: { in: [...CATALOG_OPTION_COMMAND_TYPES] },
              externalId: {
                in: resourceKeys
                  .filter((key) => key.startsWith('OPTION:'))
                  .map((key) => key.slice(7)),
              },
            },
            {
              type: 'PUBLISH_CATALOG_ITEM',
              OR: [
                ...resourceKeys.map((key) => ({
                  payload: {
                    path: ['resourceKeys'],
                    array_contains: [key],
                  },
                })),
                // A malformed receipt must not silently release its remote effect.
                { payload: { path: ['resourceKeys'], equals: Prisma.AnyNull } },
                { payload: { path: ['resourceKeys'], equals: [] } },
                {
                  NOT: {
                    payload: { path: ['resourceKeys'], array_contains: [] },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    select: { id: true },
  });
}

/** Publication PATCH children cannot overtake their metadata PUT. */
export async function publicationDependencySatisfied(
  tx: Prisma.TransactionClient,
  command: ProviderCommandJournal,
): Promise<boolean> {
  const parentId = object(command.payload).publicationCommandId;
  if (parentId === undefined) return true;
  if (typeof parentId !== 'string' || !parentId) return false;
  const parent = await tx.providerCommandJournal.findFirst({
    where: {
      tenantId: command.tenantId,
      branchId: command.branchId,
      connectionId: command.connectionId,
      merchantRef: command.merchantRef,
      executionRevision: command.executionRevision,
      id: parentId,
      type: 'PUBLISH_CATALOG_ITEM',
    },
  });
  if (!parent || parent.sequence >= command.sequence) return false;
  const keys = catalogCommandResourceKeys(command);
  const parentKeys = catalogCommandResourceKeys(parent);
  if (!keys.length || !keys.every((key) => parentKeys.includes(key)))
    return false;
  return (
    parent.status === 'SUCCEEDED' ||
    (parent.status === 'ABANDONED' &&
      object(object(parent.payload).manualDisposition).outcome === 'APPLIED')
  );
}

/** Atomic with the parent's final refusal or manual NOT_APPLIED decision. */
export async function cancelUnsentPublicationChildren(
  tx: Prisma.TransactionClient,
  parent: Pick<
    ProviderCommandJournal,
    | 'id'
    | 'type'
    | 'tenantId'
    | 'branchId'
    | 'connectionId'
    | 'merchantRef'
    | 'executionRevision'
  >,
  reason: string,
  now: Date,
): Promise<number> {
  if (parent.type !== 'PUBLISH_CATALOG_ITEM') return 0;
  const result = await tx.providerCommandJournal.updateMany({
    where: {
      tenantId: parent.tenantId,
      branchId: parent.branchId,
      connectionId: parent.connectionId,
      merchantRef: parent.merchantRef,
      executionRevision: parent.executionRevision,
      type: {
        in: [...CATALOG_BATCH_COMMAND_TYPES, ...CATALOG_OPTION_COMMAND_TYPES],
      },
      status: 'PENDING',
      attempts: 0,
      payload: { path: ['publicationCommandId'], equals: parent.id },
    },
    data: {
      status: 'ABANDONED',
      abandonReason: reason,
      nextAttemptAt: null,
      updatedAt: now,
    },
  });
  return result.count;
}
