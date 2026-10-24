import { createHash, randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  loadFiscalCatalog,
  type CatalogCategory,
  type CatalogProduct,
  type FiscalCatalog,
} from './fiscal-catalog';
import {
  FISCAL_PROFILE_FIELDS,
  isBrazilianState,
  type FiscalProfileFields,
} from './fiscal-profile-rules';
import { fiscalTaxRuleDay } from './fiscal-tax-period';

export type FiscalConfigurationScope = { tenantId: string; branchId: string };
export type FiscalConfigurationContext = {
  asOfDay: string;
  state: string;
  taxRegime: number;
  operation: 'NFC_E_RETAIL';
};
type Kind = 'PROFILE' | 'CATEGORY' | 'PRODUCT';
type Target = { kind: Kind; entityId: string };
type Publication = {
  actorId: string | null;
  reason: string;
  /** Explicit time only for deterministic callers/tests; never a fiscal backdate. */
  observedAt?: Date;
};
export type FiscalConfigurationTargets = {
  /** A UF/CRT change opens (or revisits) a configuration context. */
  refreshContext?: boolean;
  profile?: boolean;
  categoryIds?: string[];
  productIds?: string[];
};
type Content =
  | { profile: FiscalProfileFields }
  | { category: CatalogCategory }
  | { product: CatalogProduct }
  | { deleted: true };
type ObservedEntity = Target & { content: Content };
type ActivationRow = Target & {
  id: string;
  revisionId: string;
  effectiveFromDay: string;
  activatedAt: Date;
  content: Prisma.JsonValue;
  contentHash: string;
  schemaVersion: number;
};

export type ResolvedFiscalConfiguration = {
  profileRevisionId: string;
  categoryRevisionIds: Record<string, string>;
  productRevisionIds: Record<string, string>;
  configurationHash: string;
  profile: FiscalProfileFields;
  catalog: FiscalCatalog;
};

/** Canonical JSON preserves zero, null and absent properties as distinct data. */
export function fiscalConfigurationHash(value: unknown): string {
  const canonical = (input: unknown): unknown => {
    if (input instanceof Date) return input.toISOString();
    if (Array.isArray(input)) return input.map(canonical);
    if (input !== null && typeof input === 'object')
      return Object.fromEntries(
        Object.entries(input)
          .filter(([, item]) => item !== undefined)
          .sort(([left], [right]) => left.localeCompare(right, 'en'))
          .map(([key, item]) => [key, canonical(item)]),
      );
    return input;
  };
  return createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex');
}

export class FiscalConfigurationUnavailableError extends ConflictException {
  constructor(code = 'FISCAL_CONFIGURATION_UNAVAILABLE') {
    super({
      code,
      message:
        'O cadastro fiscal não tem uma revisão válida para esta data e filial. Confira o cadastro antes de emitir.',
    });
  }
}

function unavailable(code = 'FISCAL_CONFIGURATION_UNAVAILABLE'): never {
  throw new FiscalConfigurationUnavailableError(code);
}

export function assertFiscalConfigurationContext(
  context: FiscalConfigurationContext,
): void {
  const parsed = new Date(`${context.asOfDay}T12:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(context.asOfDay) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== context.asOfDay ||
    !isBrazilianState(context.state) ||
    ![1, 2, 3, 4].includes(context.taxRegime) ||
    context.operation !== 'NFC_E_RETAIL'
  )
    unavailable('FISCAL_CONFIGURATION_CONTEXT_INVALID');
}

/**
 * One lock for profile, codes/CSV and emission. Financial claim acquires its
 * Bill -> Table -> Order locks BEFORE this lock, and FiscalDocument AFTER it.
 * Catalog writers never acquire financial locks or call a provider while held.
 */
export async function lockFiscalConfiguration(
  tx: Prisma.TransactionClient,
  scope: FiscalConfigurationScope,
): Promise<void> {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`fiscal-codes:${scope.tenantId}:${scope.branchId}`}, 0)) IS NULL AS "locked"`,
  );
}

function publicationContext(
  profile: { state: string | null; taxRegime: number | null },
  observedAt: Date,
) {
  // Empty/zero here identify an INCOMPLETE configuration namespace only. They
  // are never tax rates, CRT choices, or acceptable issuance contexts.
  const state = profile.state ?? '';
  const taxRegime = profile.taxRegime ?? 0;
  const day = isBrazilianState(state)
    ? fiscalTaxRuleDay({ state, date: observedAt })
    : observedAt.toISOString().slice(0, 10);
  if (!day) unavailable('FISCAL_CONFIGURATION_CONTEXT_INVALID');
  return { state, taxRegime, operation: 'NFC_E_RETAIL' as const, asOfDay: day };
}

/** Capture legacy state before an edit, at its real observation time. */
export async function beginFiscalConfigurationChange(
  tx: Prisma.TransactionClient,
  scope: FiscalConfigurationScope,
  publication: Publication,
): Promise<void> {
  await lockFiscalConfiguration(tx, scope);
  await observeConfiguration(tx, scope, publication, undefined, true);
}

/**
 * Called inside the writer transaction after its mutation. First observation
 * costs one revision per entity. Subsequent changes write only changed targets,
 * deduplicating identical content. No complete catalog is copied on each edit.
 */
export async function recordFiscalConfigurationChange(
  tx: Prisma.TransactionClient,
  scope: FiscalConfigurationScope,
  publication: Publication,
  targets: FiscalConfigurationTargets,
): Promise<void> {
  await observeConfiguration(tx, scope, publication, targets, false);
}

async function observeConfiguration(
  tx: Prisma.TransactionClient,
  scope: FiscalConfigurationScope,
  publication: Publication,
  targets: FiscalConfigurationTargets | undefined,
  baselineOnly: boolean,
): Promise<void> {
  const profile = await tx.branchFiscalProfile.findUnique({
    where: {
      tenantId_branchId: { tenantId: scope.tenantId, branchId: scope.branchId },
    },
  });
  // An ordinary menu without fiscal registration does not accumulate history.
  if (!profile) return;
  const observedAt = publication.observedAt ?? new Date();
  const context = publicationContext(profile, observedAt);
  const observed = await tx.fiscalConfigurationActivation.findFirst({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      kind: 'PROFILE',
      entityId: scope.branchId,
      state: context.state,
      taxRegime: context.taxRegime,
      operation: context.operation,
    },
    select: { id: true },
  });
  if (baselineOnly && observed) return;
  const baseline = !observed;
  const selected = baseline || targets?.refreshContext ? undefined : targets;
  const catalog = await loadFiscalCatalog(tx, scope, {
    productIds: selected?.productIds ?? (selected ? [] : undefined),
    categoryIds: selected?.categoryIds ?? (selected ? [] : undefined),
  });
  const entities: ObservedEntity[] = [];
  if (!selected || selected.profile) {
    const fields = Object.fromEntries(
      FISCAL_PROFILE_FIELDS.map((field) => [field, profile[field]]),
    ) as FiscalProfileFields;
    entities.push({
      kind: 'PROFILE',
      entityId: scope.branchId,
      content: { profile: fields },
    });
  }
  // An import can map several partner items to the same local entity. Publish
  // exactly one successor per entity, including when the entity was removed.
  const categoryIds = new Set(
    selected?.categoryIds ?? catalog.categories.map((row) => row.id),
  );
  const categories = new Map(catalog.categories.map((row) => [row.id, row]));
  for (const id of categoryIds) {
    const category = categories.get(id);
    entities.push({
      kind: 'CATEGORY',
      entityId: id,
      content: category ? { category } : { deleted: true },
    });
  }
  const productIds = new Set(
    selected?.productIds ?? catalog.products.map((row) => row.id),
  );
  const products = new Map(catalog.products.map((row) => [row.id, row]));
  for (const id of productIds) {
    const product = products.get(id);
    entities.push({
      kind: 'PRODUCT',
      entityId: id,
      content: product ? { product } : { deleted: true },
    });
  }
  await publishObservedEntities(tx, scope, context, entities, {
    ...publication,
    observedAt,
    reason: baseline && baselineOnly ? 'LEGACY_OBSERVED' : publication.reason,
  });
}

async function publishObservedEntities(
  tx: Prisma.TransactionClient,
  scope: FiscalConfigurationScope,
  context: FiscalConfigurationContext,
  entities: ObservedEntity[],
  publication: Publication & { observedAt: Date },
): Promise<void> {
  if (!entities.length) return;
  const [previous, effective] = await Promise.all([
    latestActivations(tx, scope, context, undefined, undefined, entities, true),
    latestActivations(tx, scope, context, undefined, undefined, entities),
  ]);
  const previousByKey = new Map(
    previous.map((row) => [`${row.kind}:${row.entityId}`, row]),
  );
  const effectiveByKey = new Map(
    effective.map((row) => [`${row.kind}:${row.entityId}`, row]),
  );
  const rows = entities
    .map((entity) => ({
      ...entity,
      id: randomUUID(),
      contentHash: fiscalConfigurationHash(entity.content),
      previous: previousByKey.get(`${entity.kind}:${entity.entityId}`),
    }))
    .filter(
      (row) =>
        effectiveByKey.get(`${row.kind}:${row.entityId}`)?.contentHash !==
        row.contentHash,
    );
  if (!rows.length) return;
  // Bounded batches keep parameters and statement size independent of the CSV cap.
  for (let index = 0; index < rows.length; index += 300) {
    const batch = rows.slice(index, index + 300);
    await tx.fiscalConfigurationRevision.createMany({
      data: batch.map((row) => ({
        id: row.id,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        kind: row.kind,
        entityId: row.entityId,
        schemaVersion: 1,
        content: JSON.parse(
          JSON.stringify(row.content),
        ) as Prisma.InputJsonValue,
        contentHash: row.contentHash,
      })),
      skipDuplicates: true,
    });
    const stored = await tx.fiscalConfigurationRevision.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        schemaVersion: 1,
        OR: batch.map((row) => ({
          kind: row.kind,
          entityId: row.entityId,
          contentHash: row.contentHash,
        })),
      },
      select: { id: true, kind: true, entityId: true, contentHash: true },
    });
    const ids = new Map(
      stored.map((row) => [
        `${row.kind}:${row.entityId}:${row.contentHash}`,
        row.id,
      ]),
    );
    await tx.fiscalConfigurationActivation.createMany({
      data: batch.map((row) => {
        const revisionId = ids.get(
          `${row.kind}:${row.entityId}:${row.contentHash}`,
        );
        if (!revisionId) unavailable();
        return {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          kind: row.kind,
          entityId: row.entityId,
          revisionId,
          state: context.state,
          taxRegime: context.taxRegime,
          operation: context.operation,
          effectiveFromDay: context.asOfDay,
          activatedAt: publication.observedAt,
          actorId: publication.actorId,
          reason: publication.reason,
          previousActivationId: row.previous?.id ?? null,
        };
      }),
    });
  }
}

/**
 * Activation boundaries form [day, next day) intervals per entity/context;
 * same-day edits are ordered by activation time and a database sequence. There
 * is no mutable validUntil, overlapping interval or retroactive baseline.
 */
async function latestActivations(
  tx: Prisma.TransactionClient,
  scope: FiscalConfigurationScope,
  context: FiscalConfigurationContext,
  observedAt: Date | undefined,
  productIds: string[] | undefined,
  targets?: Target[],
  publicationHead = false,
): Promise<ActivationRow[]> {
  const observed =
    observedAt === undefined
      ? Prisma.empty
      : Prisma.sql`AND a."activatedAt" <= ${observedAt}`;
  const selected =
    targets === undefined
      ? Prisma.empty
      : Prisma.sql`AND (a."kind", a."entityId") IN (${Prisma.join(
          targets.map(
            (target) => Prisma.sql`(${target.kind}, ${target.entityId})`,
          ),
        )})`;
  const effective = publicationHead
    ? Prisma.empty
    : Prisma.sql`AND a."effectiveFromDay" <= ${context.asOfDay}`;
  const ordering = publicationHead
    ? Prisma.sql`a."sequence" DESC`
    : Prisma.sql`a."effectiveFromDay" DESC, a."activatedAt" DESC, a."sequence" DESC`;
  const read = (entityFilter: Prisma.Sql) =>
    tx.$queryRaw<ActivationRow[]>(Prisma.sql`
    SELECT DISTINCT ON (a."kind", a."entityId")
      a."id", a."kind", a."entityId", a."revisionId", a."effectiveFromDay", a."activatedAt",
      r."content", r."contentHash", r."schemaVersion"
    FROM "FiscalConfigurationActivation" a
    JOIN "FiscalConfigurationRevision" r ON r."id" = a."revisionId"
      AND r."tenantId" = a."tenantId" AND r."branchId" = a."branchId"
      AND r."kind" = a."kind" AND r."entityId" = a."entityId"
    WHERE a."tenantId" = ${scope.tenantId} AND a."branchId" = ${scope.branchId}
      AND a."state" = ${context.state} AND a."taxRegime" = ${context.taxRegime}
      AND a."operation" = ${context.operation}
      ${effective} ${observed} ${entityFilter} ${selected}
    ORDER BY a."kind", a."entityId", ${ordering}
  `);
  if (productIds === undefined) return read(Prisma.empty);
  // The tenant SQL guard deliberately rejects OR, even when scoped. Keep the
  // product subset and inherited category/profile reads independently scoped.
  const [shared, products] = await Promise.all([
    read(Prisma.sql`AND a."kind" IN ('CATEGORY', 'PROFILE')`),
    productIds.length
      ? read(
          Prisma.sql`AND a."kind" = 'PRODUCT' AND a."entityId" IN (${Prisma.join(productIds)})`,
        )
      : [],
  ]);
  return [...shared, ...products].sort(
    (left, right) =>
      left.kind.localeCompare(right.kind, 'en') ||
      left.entityId.localeCompare(right.entityId, 'en'),
  );
}

function restoreDates<T extends CatalogCategory | CatalogProduct>(
  entity: T,
): T {
  if (!entity.codes) return entity;
  return {
    ...entity,
    codes: {
      ...entity.codes,
      updatedAt: new Date(entity.codes.updatedAt),
      confirmedAt: entity.codes.confirmedAt
        ? new Date(entity.codes.confirmedAt)
        : null,
    },
  };
}

export async function resolveFiscalConfiguration(
  tx: Prisma.TransactionClient,
  scope: FiscalConfigurationScope,
  context: FiscalConfigurationContext,
  filter: { productIds?: string[] } = {},
  observedAt: Date = new Date(),
): Promise<ResolvedFiscalConfiguration> {
  assertFiscalConfigurationContext(context);
  await lockFiscalConfiguration(tx, scope);
  await observeConfiguration(
    tx,
    scope,
    { actorId: null, reason: 'LEGACY_OBSERVED', observedAt },
    undefined,
    true,
  );
  const rows = await latestActivations(
    tx,
    scope,
    context,
    observedAt,
    filter.productIds,
  );
  const categories: CatalogCategory[] = [];
  const products: CatalogProduct[] = [];
  const categoryRevisionIds: Record<string, string> = {};
  const productRevisionIds: Record<string, string> = {};
  let profile: FiscalProfileFields | undefined;
  let profileRevisionId: string | undefined;
  for (const row of rows) {
    if (
      row.schemaVersion !== 1 ||
      fiscalConfigurationHash(row.content) !== row.contentHash
    )
      unavailable('FISCAL_CONFIGURATION_INTEGRITY_INVALID');
    const content = row.content as unknown as Content;
    if (
      row.kind === 'PROFILE' &&
      'profile' in content &&
      row.entityId === scope.branchId
    ) {
      profile = content.profile;
      profileRevisionId = row.revisionId;
    } else if (row.kind === 'CATEGORY') {
      categoryRevisionIds[row.entityId] = row.revisionId;
      if ('category' in content)
        categories.push(restoreDates(content.category));
    } else if (row.kind === 'PRODUCT') {
      productRevisionIds[row.entityId] = row.revisionId;
      if ('product' in content) products.push(restoreDates(content.product));
    }
  }
  if (
    !profile ||
    !profileRevisionId ||
    profile.state !== context.state ||
    profile.taxRegime !== context.taxRegime
  )
    unavailable();
  const configurationHash = fiscalConfigurationHash({
    schemaVersion: 1,
    context,
    profileRevisionId,
    categoryRevisionIds,
    productRevisionIds,
    content: rows.map((row) => ({
      kind: row.kind,
      entityId: row.entityId,
      hash: row.contentHash,
    })),
  });
  return {
    profileRevisionId,
    categoryRevisionIds,
    productRevisionIds,
    configurationHash,
    profile,
    catalog: {
      taxRegime: profile.taxRegime,
      state: profile.state,
      categories,
      products,
    },
  };
}
