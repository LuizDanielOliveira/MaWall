import { Prisma, type ProviderCommandJournal } from '@prisma/client';
import { isDeepStrictEqual } from 'node:util';
import {
  CATALOG_MUTATION_COMMAND_TYPES,
  isCatalogBatchCommand,
} from './catalog-command-batch';
import { PrismaService } from '../database/prisma.service';
import type {
  AdapterContext,
  CatalogCommandReceipt,
  CatalogPublicationExpectation,
  CatalogValueExpectation,
  CatalogRemoteReceipt,
  IntegrationAdapter,
} from './contracts/integration-adapter';
import type { CommandTransition } from './provider-command-journal';
import {
  providerCommandOutcomeFields,
  type ProviderCommandRow,
} from './provider-command-dispatch';
import { upsertReconciliationIssues } from './integration-reconciliation.service';
import {
  loadKillSwitchInput,
  resolveKillSwitch,
} from './integration-kill-switch';
import { cancelUnsentPublicationChildren } from './catalog-publication-journal-state';
import { linkLatePublication } from './catalog-late-publication-link';

export const CATALOG_COMMAND_OUTCOME_UNKNOWN =
  'CATALOG_COMMAND_OUTCOME_UNKNOWN';
const READ_RETRY_MS = 30_000;

function objectPayload(value: unknown): Prisma.InputJsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}

function nonemptyStringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (entry: unknown) => typeof entry === 'string' && entry.length > 0,
    )
  );
}

function isValueExpectation(value: unknown): value is CatalogValueExpectation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const price =
    row.priceCents === undefined ||
    (Number.isSafeInteger(row.priceCents) && (row.priceCents as number) >= 0);
  const status =
    row.status === undefined ||
    row.status === 'AVAILABLE' ||
    row.status === 'UNAVAILABLE';
  return (
    (row.target === 'ITEM' || row.target === 'OPTION') &&
    price &&
    status &&
    (row.priceCents !== undefined || row.status !== undefined)
  );
}

/** Janela em que uma escrita aceita sem lote e relida automaticamente. */
const NO_BATCH_CONFIRMATION_WINDOW_MS = 15 * 60_000;

/** O recibo sem lote carrega o que a leitura do catalogo precisa provar? */
export function noBatchProofAvailable(receipt: CatalogRemoteReceipt): boolean {
  return (
    !receipt.batchId &&
    ((receipt.wholeBatch === true &&
      receipt.resourceId === null &&
      !!receipt.expectedPublication) ||
      (receipt.wholeBatch !== true &&
        !!receipt.resourceId &&
        !!receipt.expectedValue))
  );
}

export function catalogRemoteReceipt(payload: unknown): CatalogRemoteReceipt {
  const receipt = objectPayload(objectPayload(payload).catalogReceipt);
  return {
    batchId:
      typeof receipt.batchId === 'string' && receipt.batchId
        ? receipt.batchId
        : null,
    resourceId:
      typeof receipt.resourceId === 'string' && receipt.resourceId
        ? receipt.resourceId
        : null,
    ...(receipt.wholeBatch === true ? { wholeBatch: true as const } : {}),
    ...(nonemptyStringList(receipt.expectedResourceIds)
      ? { expectedResourceIds: [...receipt.expectedResourceIds] }
      : {}),
    ...(isValueExpectation(receipt.expectedValue)
      ? { expectedValue: receipt.expectedValue }
      : {}),
    ...(receipt.expectedPublication &&
    typeof receipt.expectedPublication === 'object' &&
    !Array.isArray(receipt.expectedPublication)
      ? {
          expectedPublication:
            receipt.expectedPublication as unknown as CatalogPublicationExpectation,
        }
      : {}),
  };
}

/** Save the remote handle before polling, atomically for every accepted resource. */
export async function recordCatalogAcceptance(
  prisma: PrismaService,
  tenantId: string,
  commands: readonly ProviderCommandRow[],
  receipts: readonly CatalogCommandReceipt[],
): Promise<void> {
  if (prisma.hasAmbientTransaction?.())
    throw new Error('CATALOG_RECEIPT_AMBIENT_TRANSACTION');
  await prisma.$transaction(async (tx) => {
    for (const entry of receipts) {
      const expected = commands.find(
        (command) => command.idempotencyKey === entry.idempotencyKey,
      );
      if (!expected) throw new Error('CATALOG_RECEIPT_COMMAND_MISMATCH');
      const row = await tx.providerCommandJournal.findFirst({
        where: {
          tenantId,
          id: expected.id,
          status: 'IN_FLIGHT',
          executionRevision: expected.executionRevision,
        },
      });
      if (!row) throw new Error('CATALOG_RECEIPT_CLAIM_LOST');
      const updated = await tx.providerCommandJournal.updateMany({
        where: {
          tenantId,
          id: row.id,
          status: 'IN_FLIGHT',
          updatedAt: row.updatedAt,
        },
        data: {
          providerRef: entry.receipt.batchId,
          payload: {
            ...objectPayload(row.payload),
            catalogUncertainty: true,
            catalogReceipt: { ...entry.receipt },
          },
        },
      });
      if (updated.count !== 1) throw new Error('CATALOG_RECEIPT_CLAIM_LOST');
    }
  });
}

/** A FAILED catalog command can still own a live remote effect. Keep its barrier and issue together. */
export async function writeCatalogOutcome(
  prisma: PrismaService,
  tenantId: string,
  command: ProviderCommandRow,
  transition: CommandTransition,
  now: Date,
  receipt?: CatalogRemoteReceipt,
  expected?: { status: 'FAILED' | 'IN_FLIGHT' | 'PENDING'; updatedAt: Date },
): Promise<boolean> {
  if (prisma.hasAmbientTransaction?.())
    throw new Error('CATALOG_SETTLEMENT_AMBIENT_TRANSACTION');
  return prisma.$transaction(async (tx) => {
    const row = await tx.providerCommandJournal.findFirst({
      where: {
        tenantId,
        id: command.id,
        executionRevision: command.executionRevision,
        status: expected?.status ?? 'IN_FLIGHT',
        ...(expected ? { updatedAt: expected.updatedAt } : {}),
      },
    });
    if (!row) return false;
    const connections = await tx.$queryRaw<
      Array<{ executionRevision: number }>
    >(Prisma.sql`SELECT "executionRevision" FROM "IntegrationConnection"
      WHERE "tenantId"=${tenantId} AND "branchId"=${row.branchId}
        AND "id"=${row.connectionId} FOR UPDATE`);
    const prior = objectPayload(row.payload);
    const previousReceipt = catalogRemoteReceipt(prior);
    const savedReceipt = receipt ?? previousReceipt;
    const uncertain = transition.requiresReconciliation;
    const written = await tx.providerCommandJournal.updateMany({
      where: {
        tenantId,
        id: row.id,
        status: row.status,
        updatedAt: row.updatedAt,
        executionRevision: row.executionRevision,
      },
      data: {
        ...providerCommandOutcomeFields(row, transition, now),
        // An inconclusive read is not a new operator decision. Preserve the
        // form's CAS token; terminal transitions still advance it and status.
        ...(expected?.status === 'FAILED' &&
        uncertain &&
        prior.catalogUncertainty === true &&
        savedReceipt.batchId === previousReceipt.batchId &&
        savedReceipt.resourceId === previousReceipt.resourceId &&
        savedReceipt.wholeBatch === previousReceipt.wholeBatch &&
        JSON.stringify(savedReceipt.expectedResourceIds ?? null) ===
          JSON.stringify(previousReceipt.expectedResourceIds ?? null) &&
        isDeepStrictEqual(
          savedReceipt.expectedPublication,
          previousReceipt.expectedPublication,
        )
          ? { updatedAt: row.updatedAt }
          : {}),
        nextAttemptAt:
          uncertain &&
          ((savedReceipt.batchId &&
            (savedReceipt.resourceId || savedReceipt.wholeBatch === true)) ||
            // Sem lote a prova e a leitura do catalogo, e o parceiro reflete
            // a escrita com atraso (medido em 12/11/2026: a pausa so apareceu
            // segundos depois do 2xx). Relê sozinho por uma janela curta; fora
            // dela a duvida fica para a resolucao manual, sem GET eterno.
            (noBatchProofAvailable(savedReceipt) &&
              now.getTime() - row.createdAt.getTime() <
                NO_BATCH_CONFIRMATION_WINDOW_MS))
            ? new Date(now.getTime() + READ_RETRY_MS)
            : transition.status === 'PENDING'
              ? transition.nextAttemptAt
              : null,
        providerRef:
          savedReceipt.batchId ?? transition.providerRef ?? row.providerRef,
        payload: {
          ...prior,
          catalogUncertainty: uncertain,
          catalogReceipt: { ...savedReceipt },
          ...(uncertain && !prior.catalogFirstUncertainError
            ? {
                catalogFirstUncertainError:
                  transition.lastError ?? 'CATALOG_OUTCOME_UNKNOWN',
              }
            : {}),
        },
      },
    });
    if (written.count !== 1) return false;
    if (transition.status === 'REJECTED')
      await cancelUnsentPublicationChildren(
        tx,
        row,
        'Catalog publication was definitively refused.',
        now,
      );
    if (uncertain) {
      await upsertReconciliationIssues(
        tx,
        {
          tenantId,
          branchId: row.branchId,
          connectionId: row.connectionId,
          executionRevision: connections[0].executionRevision,
        },
        [
          {
            issueType: CATALOG_COMMAND_OUTCOME_UNKNOWN,
            severity: 'CRITICAL',
            entityType: 'PRODUCT',
            externalId: row.id,
            localEntityType:
              isCatalogBatchCommand(row.type) ||
              row.type === 'PUBLISH_CATALOG_ITEM'
                ? 'Product'
                : 'Modifier',
            localEntityId: row.externalId,
            expected: {
              commandId: row.id,
              type: row.type,
              externalId: row.externalId,
              commandExecutionRevision: row.executionRevision,
            },
            actual: {
              batchId: savedReceipt.batchId,
              resourceId: savedReceipt.resourceId,
              error: transition.lastError ?? null,
              automaticConfirmation: !!(
                savedReceipt.batchId &&
                (savedReceipt.resourceId || savedReceipt.wholeBatch === true)
              ),
            },
          },
        ],
        'catalog-command',
      );
    } else {
      await tx.integrationReconciliationIssue.updateMany({
        where: {
          tenantId,
          branchId: row.branchId,
          connectionId: row.connectionId,
          issueType: CATALOG_COMMAND_OUTCOME_UNKNOWN,
          externalId: row.id,
          status: { in: ['OPEN', 'ACKNOWLEDGED'] },
        },
        data: {
          status: 'RESOLVED',
          resolvedAt: now,
          resolutionNote: `Remote catalog outcome confirmed: ${transition.status}`,
        },
      });
    }
    return true;
  });
}

/** A dead sender may have sent its PATCH. Never turn this lease into a new write. */
export async function expireCatalogClaims(
  prisma: PrismaService,
  context: AdapterContext,
  now: Date,
  claimedBefore: Date,
): Promise<void> {
  const rows = await prisma.providerCommandJournal.findMany({
    where: {
      tenantId: context.tenantId,
      branchId: context.branchId,
      connectionId: context.connectionId,
      merchantRef:
        typeof context.config.merchantId === 'string'
          ? context.config.merchantId
          : '',
      type: { in: [...CATALOG_MUTATION_COMMAND_TYPES] },
      OR: [
        { status: 'IN_FLIGHT', updatedAt: { lt: claimedBefore } },
        {
          status: 'PENDING',
          attempts: { gt: 0 },
          payload: { path: ['catalogUncertainty'], equals: Prisma.AnyNull },
        },
        {
          status: 'FAILED',
          payload: { path: ['catalogUncertainty'], equals: Prisma.AnyNull },
        },
      ],
    },
    orderBy: [{ updatedAt: 'asc' }, { sequence: 'asc' }],
    take: 100,
  });
  for (const row of rows)
    await writeCatalogOutcome(
      prisma,
      context.tenantId,
      row,
      {
        status: 'FAILED',
        attempts: row.attempts,
        nextAttemptAt: null,
        lastError:
          row.lastError ??
          (row.status === 'IN_FLIGHT'
            ? 'CATALOG_COMMAND_CLAIM_EXPIRED_OUTCOME_UNKNOWN'
            : 'CATALOG_LEGACY_OUTCOME_UNKNOWN'),
        requiresReconciliation: true,
      },
      now,
      undefined,
      {
        status: row.status as 'IN_FLIGHT' | 'PENDING' | 'FAILED',
        updatedAt: row.updatedAt,
      },
    );
}

/** Reserve a bounded page under the connection lock; HTTP happens after commit. */
async function reserveCatalogConfirmations(
  prisma: PrismaService,
  context: AdapterContext,
  now: Date,
) {
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "IntegrationConnection" WHERE "tenantId"=${context.tenantId}
      AND "branchId"=${context.branchId} AND "id"=${context.connectionId} FOR UPDATE`);
    if (!locked.length) return [];
    const connection = await tx.integrationConnection.findFirst({
      where: {
        tenantId: context.tenantId,
        branchId: context.branchId,
        id: context.connectionId,
      },
    });
    if (
      !connection ||
      connection.executionRevision !== context.executionRevision ||
      objectPayload(connection.config).merchantId !== context.config.merchantId
    )
      return [];
    const gate = resolveKillSwitch(
      await loadKillSwitchInput(tx, {
        tenantId: context.tenantId,
        connectionId: context.connectionId,
      }),
      'COMMAND_PROVIDER',
    );
    if (!gate.allowed) return [];
    const due = await tx.providerCommandJournal.findMany({
      where: {
        tenantId: context.tenantId,
        branchId: context.branchId,
        connectionId: context.connectionId,
        merchantRef:
          typeof context.config.merchantId === 'string'
            ? context.config.merchantId
            : '',
        type: { in: [...CATALOG_MUTATION_COMMAND_TYPES] },
        status: 'FAILED',
        payload: { path: ['catalogUncertainty'], equals: true },
        nextAttemptAt: { lte: now },
      },
      orderBy: [{ nextAttemptAt: 'asc' }, { sequence: 'asc' }],
      take: 20,
    });
    if (!due.length) return [];
    // Update only the read lease, not @updatedAt: a polling reservation must
    // not invalidate an operator's evidence form every thirty seconds.
    await tx.$executeRaw(Prisma.sql`UPDATE "ProviderCommandJournal"
      SET "nextAttemptAt"=${new Date(now.getTime() + 60_000)}
      WHERE "tenantId"=${context.tenantId} AND "branchId"=${context.branchId}
        AND "connectionId"=${context.connectionId} AND "status"='FAILED'
        AND "id" IN (${Prisma.join(due.map((row) => row.id))})`);
    return tx.providerCommandJournal.findMany({
      where: {
        tenantId: context.tenantId,
        connectionId: context.connectionId,
        status: 'FAILED',
        id: { in: due.map((row) => row.id) },
      },
    });
  });
}

export async function reconcileCatalogCommands(
  prisma: PrismaService,
  adapter: IntegrationAdapter,
  context: AdapterContext,
  now: Date,
): Promise<void> {
  if (!adapter.reconcileCatalogBatch || prisma.hasAmbientTransaction?.())
    return;
  const due = await reserveCatalogConfirmations(prisma, context, now);
  const groups = new Map<string, ProviderCommandJournal[]>();
  for (const row of due) {
    const receipt = catalogRemoteReceipt(row.payload);
    // Publicacao que o parceiro aplicou sem lote: nao ha `batchId` para
    // agrupar, e o adapter confirma cada uma por leitura nova do catalogo.
    // Sem este ramo o recibo ficava fora da recuperacao para sempre.
    // Publicacao ou PATCH aplicado sem lote: a saida e a leitura do catalogo.
    const syncPublication = noBatchProofAvailable(receipt);
    if (
      !syncPublication &&
      (!receipt.batchId || (!receipt.resourceId && receipt.wholeBatch !== true))
    )
      continue;
    const key = syncPublication
      ? `sync:${row.idempotencyKey}`
      : (receipt.batchId as string);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  for (const rows of groups.values()) {
    // Adapter HTTP authorization rechecks the current grant, credentials,
    // revision and kill switch on every GET, including after token refresh.
    const results = await adapter.reconcileCatalogBatch(
      context,
      rows.map((row) => ({
        idempotencyKey: row.idempotencyKey,
        receipt: catalogRemoteReceipt(row.payload),
      })),
    );
    for (const row of rows) {
      const matches = results.filter(
        (result) => result.idempotencyKey === row.idempotencyKey,
      );
      const outcome =
        matches.length === 1
          ? matches[0].outcome
          : {
              kind: 'UNKNOWN' as const,
              error: 'CATALOG_CONFIRMATION_RESULT_MISSING',
            };
      const confirmed =
        outcome.kind === 'SUCCESS' || outcome.kind === 'PERMANENT';
      await writeCatalogOutcome(
        prisma,
        context.tenantId,
        row,
        {
          status:
            outcome.kind === 'SUCCESS'
              ? 'SUCCEEDED'
              : outcome.kind === 'PERMANENT'
                ? 'REJECTED'
                : 'FAILED',
          attempts: row.attempts,
          nextAttemptAt: null,
          requiresReconciliation: !confirmed,
          ...(outcome.kind === 'SUCCESS'
            ? { providerRef: outcome.providerRef, respondedAt: now }
            : {
                lastError: outcome.error,
                ...(confirmed ? { respondedAt: now } : {}),
              }),
        },
        now,
        catalogRemoteReceipt(row.payload),
        { status: 'FAILED', updatedAt: row.updatedAt },
      );
      if (outcome.kind === 'SUCCESS' && row.type === 'PUBLISH_CATALOG_ITEM') {
        // A publicacao so foi provada agora: grava o vinculo que a execucao
        // original nao pode gravar. Falha aqui nunca desfaz a confirmacao —
        // a proxima publicacao do item regrava o vinculo.
        const payload = objectPayload(row.payload);
        const plan = objectPayload(payload.publicationPlan);
        await linkLatePublication(prisma, {
          tenantId: context.tenantId,
          branchId: context.branchId,
          connectionId: context.connectionId,
          productId: row.externalId,
          name: typeof plan.name === 'string' ? plan.name : '',
          actorId: typeof payload.actorId === 'string' ? payload.actorId : null,
        }).catch(() => false);
      }
    }
  }
}
