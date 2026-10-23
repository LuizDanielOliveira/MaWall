import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import {
  Prisma,
  type ProviderCommandJournal,
  type ProviderCommandType,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type {
  AdapterContext,
  IntegrationAdapter,
  CatalogRemoteReceipt,
} from './contracts/integration-adapter';
import type { ItemPlan, PartnerCatalogSnapshot } from './catalog-publication';
import { findCatalogResourceBlocker } from './catalog-publication-journal-state';
import {
  loadKillSwitchInput,
  resolveKillSwitch,
} from './integration-kill-switch';
import { integrationEffectBlocked } from './integration-kill-switch.service';
import { claimCatalogCommands } from './catalog-command-claim';
import {
  recordCatalogAcceptance,
  writeCatalogOutcome,
} from './catalog-command-settlement';
import { dispatchProviderCommand } from './provider-command-dispatch';
import {
  nextCommandState,
  type CommandOutcome,
} from './provider-command-journal';

export function publicationResourceKeys(item: ItemPlan): string[] {
  return [
    ...new Set([
      `ITEM:${item.localProductId}`,
      ...item.optionGroups.flatMap((group) =>
        group.options.map((option) => `OPTION:${option.localModifierId}`),
      ),
    ]),
  ];
}

export function publicationScope(context: AdapterContext) {
  if (
    typeof context.config.merchantId !== 'string' ||
    !context.config.merchantId ||
    !Number.isInteger(context.executionRevision)
  )
    throw new Error('CATALOG_PUBLICATION_SCOPE_INVALID');
  return {
    tenantId: context.tenantId,
    branchId: context.branchId,
    connectionId: context.connectionId,
    merchantRef: context.config.merchantId,
    executionRevision: context.executionRevision!,
  };
}

/** Short transaction only. Parent and ordered PATCH children exist before any HTTP. */
export async function reserveCatalogPublication(
  prisma: PrismaService,
  context: AdapterContext,
  item: ItemPlan,
  partner: PartnerCatalogSnapshot,
  actorId: string,
  reason: string,
  includePatches = true,
  confirmedOptionIds: ReadonlySet<string> = new Set(),
): Promise<{
  parent: ProviderCommandJournal;
  children: ProviderCommandJournal[];
}> {
  if (prisma.hasAmbientTransaction?.())
    throw new Error('CATALOG_PUBLICATION_AMBIENT_TRANSACTION');
  const scope = publicationScope(context);
  const resourceKeys = publicationResourceKeys(item);
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "IntegrationConnection" WHERE "tenantId"=${scope.tenantId}
        AND "branchId"=${scope.branchId} AND "id"=${scope.connectionId} FOR UPDATE`);
    const connection = locked.length
      ? await tx.integrationConnection.findFirst({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: scope.connectionId,
          },
        })
      : null;
    const config = connection?.config as Prisma.JsonObject | undefined;
    if (
      !connection ||
      connection.executionRevision !== scope.executionRevision ||
      config?.merchantId !== scope.merchantRef
    )
      throw new ConflictException({
        code: 'CATALOG_PUBLICATION_PLAN_STALE',
        message: 'A conexao mudou; releia o catalogo.',
      });
    const gate = resolveKillSwitch(
      await loadKillSwitchInput(tx, {
        tenantId: scope.tenantId,
        connectionId: scope.connectionId,
      }),
      'COMMAND_PROVIDER',
    );
    if (!gate.allowed)
      throw integrationEffectBlocked('COMMAND_PROVIDER', gate.reason);
    const blocker = await findCatalogResourceBlocker(tx, scope, resourceKeys);
    if (blocker)
      throw new ConflictException({
        code: 'CATALOG_COMMAND_OUTCOME_UNKNOWN',
        message:
          'Aguarde ou resolva os comandos anteriores destes itens antes de publicar.',
        commandId: blocker.id,
        resourceKeys,
      });
    const parent = await tx.providerCommandJournal.create({
      data: {
        ...scope,
        tenantId: scope.tenantId,
        type: 'PUBLISH_CATALOG_ITEM',
        externalId: item.localProductId,
        idempotencyKey: randomUUID(),
        status: 'IN_FLIGHT',
        attempts: 0,
        maxAttempts: 1,
        payload: {
          resourceKeys,
          actorId,
          reason,
          catalogUncertainty: true,
          publicationPlan: JSON.parse(
            JSON.stringify(item),
          ) as Prisma.InputJsonObject,
        },
      },
    });
    const patches: Array<{
      type: ProviderCommandType;
      externalId: string;
      payload: Prisma.InputJsonObject;
    }> = [];
    if (includePatches && item.partnerItemId) {
      // Always express the confirmed desired state through PATCH. A new fresh
      // snapshot may differ from preview, and PUT only preserves that snapshot.
      patches.push({
        type: 'UPDATE_CATALOG_ITEM_PRICE',
        externalId: item.localProductId,
        payload: { priceCents: item.priceCents },
      });
      patches.push({
        type:
          item.status === 'AVAILABLE'
            ? 'RESUME_CATALOG_ITEM'
            : 'PAUSE_CATALOG_ITEM',
        externalId: item.localProductId,
        payload: {},
      });
    }
    const existingOptions = new Set(
      partner.items.flatMap((entry) =>
        (entry.optionGroups ?? []).flatMap((group) =>
          (group.options ?? []).map((option) => option.id),
        ),
      ),
    );
    // Earlier confirmed creates in this publication chain are already remote
    // resources, even though they were absent from the original preview.
    for (const id of confirmedOptionIds) existingOptions.add(id);
    if (includePatches)
      for (const group of item.optionGroups)
        for (const option of group.options) {
          if (
            existingOptions.has(option.localModifierId) &&
            !patches.some(
              (patch) =>
                patch.type === 'UPDATE_CATALOG_OPTION_PRICE' &&
                patch.externalId === option.localModifierId,
            )
          )
            patches.push({
              type: 'UPDATE_CATALOG_OPTION_PRICE',
              externalId: option.localModifierId,
              payload: { priceCents: option.priceCents },
            });
        }
    const children: ProviderCommandJournal[] = [];
    for (const patch of patches)
      children.push(
        await tx.providerCommandJournal.create({
          data: {
            ...scope,
            ...patch,
            tenantId: scope.tenantId,
            idempotencyKey: randomUUID(),
            status: 'PENDING',
            maxAttempts: 5,
            payload: {
              ...patch.payload,
              publicationCommandId: parent.id,
              catalogUncertainty: false,
            },
          },
        }),
      );
    return { parent, children };
  });
}

export async function settleCatalogPublication(
  prisma: PrismaService,
  parent: ProviderCommandJournal,
  outcome: CommandOutcome,
  receipt?: CatalogRemoteReceipt,
): Promise<boolean> {
  const now = new Date();
  const transition = nextCommandState(
    {
      status: parent.status,
      attempts: parent.attempts,
      maxAttempts: 1,
      type: parent.type,
      seed: parent.idempotencyKey,
    },
    outcome,
    now,
  );
  if (outcome.kind === 'TRANSIENT') transition.status = 'REJECTED';
  return writeCatalogOutcome(
    prisma,
    parent.tenantId,
    parent,
    transition,
    now,
    receipt,
  );
}

/** Reuse the normal command claim, receipt and settlement path; never send inside a transaction. */
export async function dispatchPublicationChildren(
  prisma: PrismaService,
  adapter: IntegrationAdapter,
  context: AdapterContext,
  children: readonly ProviderCommandJournal[],
): Promise<'PUBLISHED' | 'QUEUED' | 'UNKNOWN' | 'REJECTED'> {
  for (const command of children) {
    const result = await dispatchProviderCommand({
      adapter,
      context,
      command,
      now: new Date(),
      store: {
        claim: (row) =>
          claimCatalogCommands(prisma, context.tenantId, [row], new Date()),
        recordCatalogAcceptance: (rows, receipts) =>
          recordCatalogAcceptance(prisma, context.tenantId, rows, receipts),
        writeOutcome: (row, transition, now, receipt) =>
          writeCatalogOutcome(
            prisma,
            context.tenantId,
            row,
            transition,
            now,
            receipt,
          ),
      },
    });
    if (result.kind === 'DISPATCHED' && result.outcome.kind === 'UNKNOWN')
      break;
  }
  if (!children.length) return 'PUBLISHED';
  const rows = await prisma.providerCommandJournal.findMany({
    where: {
      tenantId: context.tenantId,
      branchId: context.branchId,
      connectionId: context.connectionId,
      id: { in: children.map((child) => child.id) },
    },
  });
  if (
    rows.length !== children.length ||
    rows.some(
      (row) =>
        row.status === 'FAILED' &&
        (row.payload as Prisma.JsonObject)?.catalogUncertainty !== false,
    )
  )
    return 'UNKNOWN';
  if (rows.every((row) => row.status === 'SUCCEEDED')) return 'PUBLISHED';
  if (
    rows.some((row) => ['REJECTED', 'FAILED', 'ABANDONED'].includes(row.status))
  )
    return 'REJECTED';
  return 'QUEUED';
}
