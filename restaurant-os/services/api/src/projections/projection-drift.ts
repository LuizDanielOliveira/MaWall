export type ProjectionHealthStatus =
  'CONSISTENT' | 'LAGGING' | 'DRIFTED' | 'REPAIR_REQUIRED';

export type ComparableScalar = string | number | boolean | null;

export interface ComparableProjectionRecord {
  id: string;
  fields: Record<string, ComparableScalar>;
}

export interface ProjectionFieldDifference {
  field: string;
  expected: ComparableScalar;
  actual: ComparableScalar | undefined;
}

export interface ProjectionDriftSample {
  entityId: string;
  kind: 'MISSING_PROJECTION' | 'ORPHAN_PROJECTION' | 'FIELD_MISMATCH';
  differences?: ProjectionFieldDifference[];
}

export interface ProjectionDriftInput {
  name: string;
  aggregateType: string;
  openingEventType: string;
  canonical: ComparableProjectionRecord[];
  projected: ComparableProjectionRecord[];
  aggregateIdsWithOpeningEvent: ReadonlySet<string>;
  checkpoint: bigint;
  latestRelevantGlobalSequence: bigint;
  eventsBehind: number;
  repairRequired?: boolean;
  backfillPending?: boolean;
}

export interface ProjectionDriftResult {
  name: string;
  aggregateType: string;
  openingEventType: string;
  status: ProjectionHealthStatus;
  checkpoint: {
    lastGlobalSequence: string;
    latestRelevantGlobalSequence: string;
    eventsBehind: number;
    repairRequired: boolean;
    backfillPending: boolean;
  };
  coverage: {
    canonicalRows: number;
    rowsWithOpeningEvent: number;
    missingOpeningEvents: number;
    openingEventCoveragePercent: number;
    missingOpeningEventIds: string[];
  };
  drift: {
    projectionRows: number;
    missingProjectionRows: number;
    orphanProjectionRows: number;
    mismatchedRows: number;
    mismatchedFields: number;
    totalDriftRows: number;
    verifiedWhileCaughtUp: boolean;
    samples: ProjectionDriftSample[];
  };
}

/**
 * Compara uma fonte canônica mutável com o read model derivado.
 *
 * A função é pura de propósito: o mesmo contrato pode ser usado em teste,
 * endpoint operacional, job ou ferramenta de restore sem depender do Prisma.
 * O atraso é reportado separadamente para não confundir eventual consistency
 * normal com drift confirmado depois que o checkpoint alcançou o log.
 */
export function reconcileProjectionRecords(
  input: ProjectionDriftInput,
  sampleLimit = 10,
): ProjectionDriftResult {
  const safeSampleLimit = Math.max(0, Math.floor(sampleLimit));
  const canonicalById = indexById(input.canonical, 'canonical');
  const projectedById = indexById(input.projected, 'projected');

  const missingOpeningEventIds = input.canonical
    .filter((row) => !input.aggregateIdsWithOpeningEvent.has(row.id))
    .map((row) => row.id)
    .sort();

  let missingProjectionRows = 0;
  let orphanProjectionRows = 0;
  let mismatchedRows = 0;
  let mismatchedFields = 0;
  const samples: ProjectionDriftSample[] = [];

  for (const canonical of input.canonical) {
    const projected = projectedById.get(canonical.id);
    if (!projected) {
      missingProjectionRows += 1;
      pushSample(samples, safeSampleLimit, {
        entityId: canonical.id,
        kind: 'MISSING_PROJECTION',
      });
      continue;
    }

    const differences = Object.entries(canonical.fields)
      .filter(([field, expected]) => projected.fields[field] !== expected)
      .map(([field, expected]) => ({
        field,
        expected,
        actual: projected.fields[field],
      }));

    if (differences.length > 0) {
      mismatchedRows += 1;
      mismatchedFields += differences.length;
      pushSample(samples, safeSampleLimit, {
        entityId: canonical.id,
        kind: 'FIELD_MISMATCH',
        differences,
      });
    }
  }

  for (const projected of input.projected) {
    if (canonicalById.has(projected.id)) continue;
    orphanProjectionRows += 1;
    pushSample(samples, safeSampleLimit, {
      entityId: projected.id,
      kind: 'ORPHAN_PROJECTION',
    });
  }

  const totalDriftRows =
    missingProjectionRows + orphanProjectionRows + mismatchedRows;
  const isCaughtUp =
    input.eventsBehind === 0 && !input.backfillPending && !input.repairRequired;
  const hasUnambiguousDrift =
    missingOpeningEventIds.length > 0 ||
    orphanProjectionRows > 0 ||
    (isCaughtUp && totalDriftRows > 0);
  const status: ProjectionHealthStatus = input.repairRequired
    ? 'REPAIR_REQUIRED'
    : hasUnambiguousDrift
      ? 'DRIFTED'
      : input.eventsBehind > 0 || input.backfillPending
        ? 'LAGGING'
        : totalDriftRows > 0
          ? 'DRIFTED'
          : 'CONSISTENT';

  const rowsWithOpeningEvent =
    input.canonical.length - missingOpeningEventIds.length;

  return {
    name: input.name,
    aggregateType: input.aggregateType,
    openingEventType: input.openingEventType,
    status,
    checkpoint: {
      lastGlobalSequence: input.checkpoint.toString(),
      latestRelevantGlobalSequence:
        input.latestRelevantGlobalSequence.toString(),
      eventsBehind: input.eventsBehind,
      repairRequired: input.repairRequired ?? false,
      backfillPending: input.backfillPending ?? false,
    },
    coverage: {
      canonicalRows: input.canonical.length,
      rowsWithOpeningEvent,
      missingOpeningEvents: missingOpeningEventIds.length,
      openingEventCoveragePercent: percentage(
        rowsWithOpeningEvent,
        input.canonical.length,
      ),
      missingOpeningEventIds: missingOpeningEventIds.slice(0, safeSampleLimit),
    },
    drift: {
      projectionRows: input.projected.length,
      missingProjectionRows,
      orphanProjectionRows,
      mismatchedRows,
      mismatchedFields,
      totalDriftRows,
      verifiedWhileCaughtUp: isCaughtUp && totalDriftRows > 0,
      samples,
    },
  };
}

function indexById(
  records: ComparableProjectionRecord[],
  source: string,
): Map<string, ComparableProjectionRecord> {
  const indexed = new Map<string, ComparableProjectionRecord>();
  for (const record of records) {
    if (indexed.has(record.id)) {
      throw new Error(`Duplicate ${source} projection id: ${record.id}`);
    }
    indexed.set(record.id, record);
  }
  return indexed;
}

function pushSample(
  samples: ProjectionDriftSample[],
  limit: number,
  sample: ProjectionDriftSample,
) {
  if (samples.length < limit) samples.push(sample);
}

function percentage(part: number, total: number): number {
  if (total === 0) return 100;
  return Math.round((part / total) * 10_000) / 100;
}
