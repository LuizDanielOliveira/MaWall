import { ProviderCommandType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { isCatalogMutationCommand } from './catalog-command-batch';
import {
  dueProviderCommandsWhere,
  type ProviderCommandScope,
} from './provider-command-dispatch';

const PAGE_SIZE = 20;
const MAX_CURSORS = 1000;
const CURSOR_TTL_MS = 10 * 60_000;
type Cursor = { createdAt: Date; sequence: bigint; touchedAt: number };
const cursors = new Map<string, Cursor>();

/** Fair bounded catalog scanning, independent of lifecycle command ordering.
 * The cursor is only a scheduling hint: claims recheck all persistent guards.
 * A restart safely scans from the oldest row; reaching the tail wraps back.
 */
export async function electCatalogCommands(
  prisma: PrismaService,
  scope: ProviderCommandScope,
  supported: readonly ProviderCommandType[],
  now: Date,
) {
  const types = supported.filter(isCatalogMutationCommand);
  if (!types.length) return [];
  const key = JSON.stringify([
    scope.tenantId,
    scope.connectionId,
    scope.executionRevision,
    scope.merchantRef,
  ]);
  let cursor = cursors.get(key);
  if (cursor && Date.now() - cursor.touchedAt >= CURSOR_TTL_MS) {
    cursors.delete(key);
    cursor = undefined;
  }
  const read = (after?: Cursor) =>
    prisma.providerCommandJournal.findMany({
      where: {
        ...dueProviderCommandsWhere(
          { ...scope, tenantId: scope.tenantId },
          types,
          now,
        ),
        tenantId: scope.tenantId,
        ...(after
          ? {
              AND: [
                {
                  OR: [
                    { createdAt: { gt: after.createdAt } },
                    {
                      createdAt: after.createdAt,
                      sequence: { gt: after.sequence },
                    },
                  ],
                },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { sequence: 'asc' }],
      take: PAGE_SIZE,
    });
  let rows = await read(cursor);
  if (!rows.length && cursor) rows = await read();
  cursors.delete(key);
  const last = rows.at(-1);
  if (last) {
    if (cursors.size >= MAX_CURSORS) {
      for (const oldestKey of cursors.keys()) {
        cursors.delete(oldestKey);
        break;
      }
    }
    cursors.set(key, {
      createdAt: last.createdAt,
      sequence: last.sequence,
      touchedAt: Date.now(),
    });
  }
  return rows;
}
