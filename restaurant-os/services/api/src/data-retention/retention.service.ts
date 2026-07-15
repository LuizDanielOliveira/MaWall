import { timingSafeEqual } from 'node:crypto';
import { basename } from 'node:path';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  EncryptedRetentionArchiveWriter,
  type RetentionArchiveManifest,
} from './retention-archive';
import {
  RETENTION_POLICY_VERSION,
  RETENTION_RESOURCES,
  resourcesForClass,
  type RetentionDataClass,
  type RetentionResourcePolicy,
} from './retention-policy';

const MAX_PURGE_BATCH = 1_000;
const ARCHIVE_PAGE_SIZE = 500;
const PARTITION_REVIEW_BYTES = 20 * 1024 * 1024 * 1024;
const PARTITION_REVIEW_ROWS = 10_000_000;

export type RetentionScope = {
  tenantId: string;
  branchId?: string | null;
};

export type RetentionActorInput = RetentionScope & {
  requestedBy: string;
};

export type RetentionResourceReport = {
  resource: string;
  model: string;
  dataClass: RetentionDataClass;
  disposition: RetentionResourcePolicy['disposition'];
  cutoff: string;
  eligibleRows: string;
  oldestEligibleAt: string | null;
  newestEligibleAt: string | null;
  estimatedTableRows: string;
  estimatedTableBytes: string;
  partitionAssessment: 'BELOW_PILOT_THRESHOLD' | 'REVIEW_MONTHLY_PARTITIONING';
  blockedByHoldIds: string[];
};

export type RetentionReport = {
  runId: string;
  mode: 'DRY_RUN' | 'ARCHIVE' | 'PURGE';
  policyVersion: string;
  tenantId: string;
  branchId: string | null;
  dataClass: RetentionDataClass | null;
  generatedAt: string;
  resources: RetentionResourceReport[];
  totals: {
    eligibleRows: string;
    blockedResources: number;
  };
};

export type PurgeInput = RetentionActorInput & {
  dataClass: RetentionDataClass;
  batchSize: number;
  purgeEnabled: boolean;
  confirmation: string;
};

export type ArchiveInput = RetentionActorInput & {
  dataClass: RetentionDataClass;
  outputDirectory: string;
  encryptionKey: Buffer;
  keyVersion: string;
};

type ActiveHold = {
  id: string;
  branchId: string | null;
  dataClass: string | null;
  reason: string;
  expiresAt: Date | null;
};

type RetentionTransaction = Prisma.TransactionClient;
type ArchiveQueryRow = {
  id: string;
  retentionTimestamp: Date | string;
  recordJson: string;
};

@Injectable()
export class RetentionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async dryRun(
    input: RetentionActorInput & { dataClass?: RetentionDataClass | null },
  ): Promise<RetentionReport> {
    this.assertActorInput(input);
    const run = await this.startRun(input, 'DRY_RUN', input.dataClass ?? null);
    const now = this.clock();
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await this.acquireTenantLock(tx, input.tenantId);
          await this.assertScopeExists(tx, input);
          const resources = input.dataClass
            ? resourcesForClass(input.dataClass)
            : RETENTION_RESOURCES;
          const holds = await this.findActiveHolds(
            tx,
            input,
            input.dataClass ?? null,
            now,
          );
          const report = await this.buildReport(
            tx,
            run.id,
            'DRY_RUN',
            input,
            input.dataClass ?? null,
            resources,
            holds,
            now,
          );
          await this.completeRunWithAudit(tx, {
            runId: run.id,
            status: 'COMPLETED',
            input,
            action: 'data_retention.dry_run',
            report,
            now,
          });
          return report;
        },
        { isolationLevel: 'RepeatableRead', timeout: 120_000 },
      );
    } catch (error) {
      await this.markRunFailed(run.id);
      throw error;
    }
  }

  async archive(input: ArchiveInput): Promise<{
    report: RetentionReport;
    manifest: RetentionArchiveManifest;
    archivePath: string;
    manifestPath: string;
  }> {
    this.assertActorInput(input);
    if (input.encryptionKey.length !== 32) {
      throw new Error('Retention archive key must contain exactly 32 bytes');
    }
    if (!input.keyVersion.trim()) {
      throw new Error('Retention archive key version is required');
    }
    const resources = resourcesForClass(input.dataClass);
    if (resources.length === 0) throw new Error('Unknown retention data class');
    const run = await this.startRun(input, 'ARCHIVE', input.dataClass);
    const now = this.clock();
    let writer: EncryptedRetentionArchiveWriter;
    try {
      writer = await EncryptedRetentionArchiveWriter.create({
        outputDirectory: input.outputDirectory,
        encryptionKey: input.encryptionKey,
        keyVersion: input.keyVersion,
        policyVersion: RETENTION_POLICY_VERSION,
        tenantId: input.tenantId,
        branchId: input.branchId,
        dataClass: input.dataClass,
        cutoffByResource: Object.fromEntries(
          resources.map((resource) => [
            resource.key,
            subtractDays(now, resource.retentionDays!).toISOString(),
          ]),
        ),
        now,
      });
    } catch (error) {
      await this.markRunFailed(run.id);
      input.encryptionKey.fill(0);
      throw error;
    }
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await this.acquireTenantLock(tx, input.tenantId);
          await this.assertScopeExists(tx, input);
          const holds = await this.findActiveHolds(
            tx,
            input,
            input.dataClass,
            now,
          );
          const report = await this.buildReport(
            tx,
            run.id,
            'ARCHIVE',
            input,
            input.dataClass,
            resources,
            holds,
            now,
          );
          for (const resource of resources) {
            const resourceReport = report.resources.find(
              (candidate) => candidate.resource === resource.key,
            );
            if (!resourceReport)
              throw new Error('Retention report is incomplete');
            await this.archiveResource(
              tx,
              input,
              resource,
              new Date(resourceReport.cutoff),
              writer,
            );
          }
          const archived = await writer.finishVerified();
          if (archived.verifiedRows !== archived.manifest.rowCount) {
            throw new Error(
              'Retention archive verification did not cover every row',
            );
          }
          if (
            BigInt(archived.manifest.rowCount) !==
            BigInt(report.totals.eligibleRows)
          ) {
            throw new Error(
              'Retention archive row count does not match the repeatable-read report',
            );
          }
          for (const resourceReport of report.resources) {
            if (
              BigInt(
                archived.manifest.resourceCounts[resourceReport.resource] ?? 0,
              ) !== BigInt(resourceReport.eligibleRows)
            ) {
              throw new Error(
                `Retention archive is incomplete for ${resourceReport.resource}`,
              );
            }
          }
          await this.completeRunWithAudit(tx, {
            runId: run.id,
            status: 'COMPLETED',
            input,
            action: 'data_retention.archive',
            report,
            now,
            archive: archived,
          });
          return {
            report,
            manifest: archived.manifest,
            archivePath: archived.archivePath,
            manifestPath: archived.manifestPath,
          };
        },
        { isolationLevel: 'RepeatableRead', timeout: 15 * 60_000 },
      );
    } catch (error) {
      await writer.abort();
      await this.markRunFailed(run.id);
      throw error;
    } finally {
      input.encryptionKey.fill(0);
    }
  }

  async purge(input: PurgeInput): Promise<{
    report: RetentionReport;
    deletedByResource: Record<string, number>;
    skippedByLegalHold: boolean;
  }> {
    this.assertActorInput(input);
    this.assertPurgeAuthorization(input);
    const resources = resourcesForClass(input.dataClass);
    if (
      resources.length === 0 ||
      resources.some((resource) => resource.disposition !== 'DELETE')
    ) {
      throw new Error(
        `${input.dataClass} is archive-only; purge is blocked by policy ${RETENTION_POLICY_VERSION}`,
      );
    }
    const run = await this.startRun(input, 'PURGE', input.dataClass);
    const now = this.clock();
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await this.acquireTenantLock(tx, input.tenantId);
          await this.assertScopeExists(tx, input);
          const holds = await this.findActiveHolds(
            tx,
            input,
            input.dataClass,
            now,
          );
          const report = await this.buildReport(
            tx,
            run.id,
            'PURGE',
            input,
            input.dataClass,
            resources,
            holds,
            now,
          );
          if (holds.length > 0) {
            await this.completeRunWithAudit(tx, {
              runId: run.id,
              status: 'SKIPPED_HOLD',
              input,
              action: 'data_retention.purge_blocked_by_hold',
              report,
              now,
            });
            return {
              report,
              deletedByResource: {},
              skippedByLegalHold: true,
            };
          }

          let remaining = input.batchSize;
          const deletedByResource: Record<string, number> = {};
          for (const resource of resources) {
            if (remaining < 1) break;
            const cutoff = subtractDays(now, resource.retentionDays!);
            const deleted = await this.deleteResourceBatch(
              tx,
              input,
              resource,
              cutoff,
              remaining,
            );
            deletedByResource[resource.key] = deleted;
            remaining -= deleted;
          }
          await this.completeRunWithAudit(tx, {
            runId: run.id,
            status: 'COMPLETED',
            input,
            action: 'data_retention.purge',
            report: { ...report, deletedByResource },
            now,
          });
          return {
            report,
            deletedByResource,
            skippedByLegalHold: false,
          };
        },
        { isolationLevel: 'Serializable', timeout: 120_000 },
      );
    } catch (error) {
      await this.markRunFailed(run.id);
      throw error;
    }
  }

  async createLegalHold(
    input: RetentionActorInput & {
      dataClass?: RetentionDataClass | null;
      reason: string;
      legalReference?: string | null;
      expiresAt?: Date | null;
    },
  ) {
    this.assertActorInput(input);
    if (input.reason.trim().length < 10 || input.reason.trim().length > 1_000) {
      throw new Error(
        'Legal hold reason must contain between 10 and 1000 characters',
      );
    }
    const now = this.clock();
    if (input.expiresAt && input.expiresAt <= now) {
      throw new Error('Legal hold expiration must be in the future');
    }
    return this.prisma.$transaction(
      async (tx) => {
        await this.acquireTenantLock(tx, input.tenantId);
        await this.assertScopeExists(tx, input);
        const hold = await tx.dataRetentionHold.create({
          data: {
            tenantId: input.tenantId,
            branchId: input.branchId ?? null,
            dataClass: input.dataClass ?? null,
            reason: input.reason.trim(),
            legalReference: input.legalReference?.trim() || null,
            expiresAt: input.expiresAt ?? null,
            createdBy: input.requestedBy.trim(),
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId: input.tenantId,
            branchId: input.branchId ?? null,
            userId: null,
            action: 'data_retention.legal_hold_created',
            entity: 'DataRetentionHold',
            entityId: hold.id,
            metadata: asJson({
              dataClass: input.dataClass ?? null,
              legalReference: input.legalReference?.trim() || null,
              expiresAt: input.expiresAt?.toISOString() ?? null,
              requestedBy: input.requestedBy.trim(),
              policyVersion: RETENTION_POLICY_VERSION,
            }),
          },
        });
        return hold;
      },
      { isolationLevel: 'Serializable', timeout: 30_000 },
    );
  }

  async releaseLegalHold(
    input: RetentionActorInput & {
      holdId: string;
      reason: string;
    },
  ) {
    this.assertActorInput(input);
    if (!input.holdId.trim()) throw new Error('Legal hold id is required');
    if (input.reason.trim().length < 10 || input.reason.trim().length > 1_000) {
      throw new Error(
        'Release reason must contain between 10 and 1000 characters',
      );
    }
    const now = this.clock();
    return this.prisma.$transaction(
      async (tx) => {
        await this.acquireTenantLock(tx, input.tenantId);
        await this.assertScopeExists(tx, input);
        const hold = await tx.dataRetentionHold.findFirst({
          where: { id: input.holdId, tenantId: input.tenantId },
        });
        if (!hold) throw new Error('Legal hold not found in tenant scope');
        if (input.branchId && hold.branchId !== input.branchId) {
          throw new Error(
            'Legal hold does not belong to the requested branch scope',
          );
        }
        if (hold.releasedAt) throw new Error('Legal hold is already released');
        const claimed = await tx.dataRetentionHold.updateMany({
          where: { id: hold.id, tenantId: input.tenantId, releasedAt: null },
          data: {
            releasedAt: now,
            releasedBy: input.requestedBy.trim(),
            releaseReason: input.reason.trim(),
          },
        });
        if (claimed.count !== 1)
          throw new Error('Legal hold release lost a race');
        await tx.auditLog.create({
          data: {
            tenantId: input.tenantId,
            branchId: hold.branchId,
            userId: null,
            action: 'data_retention.legal_hold_released',
            entity: 'DataRetentionHold',
            entityId: hold.id,
            metadata: asJson({
              dataClass: hold.dataClass,
              requestedBy: input.requestedBy.trim(),
              reason: input.reason.trim(),
              policyVersion: RETENTION_POLICY_VERSION,
            }),
          },
        });
        return tx.dataRetentionHold.findUniqueOrThrow({
          where: { id: hold.id },
        });
      },
      { isolationLevel: 'Serializable', timeout: 30_000 },
    );
  }

  private async startRun(
    input: RetentionActorInput,
    mode: RetentionReport['mode'],
    dataClass: RetentionDataClass | null,
  ) {
    return this.prisma.dataRetentionRun.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId ?? null,
        policyVersion: RETENTION_POLICY_VERSION,
        dataClass,
        mode,
        status: 'RUNNING',
        requestedBy: input.requestedBy.trim(),
        startedAt: this.clock(),
      },
    });
  }

  private async markRunFailed(runId: string): Promise<void> {
    await this.prisma.dataRetentionRun
      .updateMany({
        where: { id: runId, status: 'RUNNING' },
        data: {
          status: 'FAILED',
          finishedAt: this.clock(),
          errorCode: 'RETENTION_OPERATION_FAILED',
          errorMessage:
            'Operation failed; inspect restricted service logs for the root cause.',
        },
      })
      .catch(() => undefined);
  }

  private async completeRunWithAudit(
    tx: RetentionTransaction,
    input: {
      runId: string;
      status: 'COMPLETED' | 'SKIPPED_HOLD';
      input: RetentionActorInput & { dataClass?: RetentionDataClass | null };
      action: string;
      report: object;
      now: Date;
      archive?: {
        manifest: RetentionArchiveManifest;
        archivePath: string;
        manifestPath: string;
      };
    },
  ): Promise<void> {
    const archiveMetadata = input.archive
      ? {
          archiveFile: basename(input.archive.archivePath),
          manifestFile: basename(input.archive.manifestPath),
          archiveSha256: input.archive.manifest.sha256,
          archiveRows: input.archive.manifest.rowCount,
        }
      : {};
    await tx.dataRetentionRun.update({
      where: { id: input.runId },
      data: {
        status: input.status,
        finishedAt: input.now,
        report: asJson(input.report),
        ...(input.archive
          ? {
              archiveFile: basename(input.archive.archivePath),
              archiveManifestFile: basename(input.archive.manifestPath),
              archiveSha256: input.archive.manifest.sha256,
              archiveRows: input.archive.manifest.rowCount,
            }
          : {}),
      },
    });
    // A auditoria e a mutacao ficam na mesma transacao: falha de audit aborta purge.
    await tx.auditLog.create({
      data: {
        tenantId: input.input.tenantId,
        branchId: input.input.branchId ?? null,
        userId: null,
        action: input.action,
        entity: 'DataRetentionRun',
        entityId: input.runId,
        metadata: asJson({
          requestedBy: input.input.requestedBy.trim(),
          policyVersion: RETENTION_POLICY_VERSION,
          dataClass: input.input.dataClass ?? null,
          status: input.status,
          ...archiveMetadata,
        }),
      },
    });
  }

  private async buildReport(
    tx: RetentionTransaction,
    runId: string,
    mode: RetentionReport['mode'],
    scope: RetentionScope,
    dataClass: RetentionDataClass | null,
    resources: readonly RetentionResourcePolicy[],
    holds: ActiveHold[],
    now: Date,
  ): Promise<RetentionReport> {
    const reports: RetentionResourceReport[] = [];
    let total = 0n;
    for (const resource of resources) {
      if (resource.retentionDays === null) continue;
      const cutoff = subtractDays(now, resource.retentionDays);
      const [stats, estimate] = await Promise.all([
        this.resourceStats(tx, scope, resource, cutoff),
        this.tableEstimate(tx, resource),
      ]);
      const eligible = BigInt(stats.count);
      total += eligible;
      const matchingHolds = holds.filter(
        (hold) => !hold.dataClass || hold.dataClass === resource.dataClass,
      );
      reports.push({
        resource: resource.key,
        model: resource.model,
        dataClass: resource.dataClass,
        disposition: resource.disposition,
        cutoff: cutoff.toISOString(),
        eligibleRows: eligible.toString(),
        oldestEligibleAt: toIsoOrNull(stats.oldest),
        newestEligibleAt: toIsoOrNull(stats.newest),
        estimatedTableRows: estimate.rows,
        estimatedTableBytes: estimate.bytes,
        partitionAssessment:
          BigInt(estimate.bytes) >= BigInt(PARTITION_REVIEW_BYTES) ||
          BigInt(estimate.rows) >= BigInt(PARTITION_REVIEW_ROWS)
            ? 'REVIEW_MONTHLY_PARTITIONING'
            : 'BELOW_PILOT_THRESHOLD',
        blockedByHoldIds: matchingHolds.map((hold) => hold.id),
      });
    }
    return {
      runId,
      mode,
      policyVersion: RETENTION_POLICY_VERSION,
      tenantId: scope.tenantId,
      branchId: scope.branchId ?? null,
      dataClass,
      generatedAt: now.toISOString(),
      resources: reports,
      totals: {
        eligibleRows: total.toString(),
        blockedResources: reports.filter(
          (resource) => resource.blockedByHoldIds.length > 0,
        ).length,
      },
    };
  }

  private async resourceStats(
    tx: RetentionTransaction,
    scope: RetentionScope,
    resource: RetentionResourcePolicy,
    cutoff: Date,
  ): Promise<{
    count: string;
    oldest: Date | string | null;
    newest: Date | string | null;
  }> {
    const table = quoteIdentifier(resource.table);
    const timestamp = quoteIdentifier(resource.timestampColumn);
    const extra = resource.extraPredicate
      ? ` AND (${resource.extraPredicate})`
      : '';
    const scopePredicate = retentionResourceScopePredicate(resource);
    const rows = await tx.$queryRawUnsafe<
      Array<{
        count: bigint | number | string;
        oldest: Date | string | null;
        newest: Date | string | null;
      }>
    >(
      `SELECT COUNT(*) AS "count", MIN(t.${timestamp}) AS "oldest", MAX(t.${timestamp}) AS "newest"
       FROM ${table} t
       WHERE t."tenantId" = $1
         AND ${scopePredicate}
         AND t.${timestamp} < $3${extra}`,
      scope.tenantId,
      scope.branchId ?? null,
      cutoff,
    );
    const row = rows[0];
    return {
      count: String(row?.count ?? 0),
      oldest: row?.oldest ?? null,
      newest: row?.newest ?? null,
    };
  }

  private async tableEstimate(
    tx: RetentionTransaction,
    resource: RetentionResourcePolicy,
  ): Promise<{ rows: string; bytes: string }> {
    const rows = await tx.$queryRawUnsafe<
      Array<{ rows: bigint | number | string; bytes: bigint | number | string }>
    >(
      `SELECT COALESCE(c.reltuples, 0)::bigint AS "rows",
              COALESCE(pg_total_relation_size(c.oid), 0)::bigint AS "bytes"
       FROM pg_class c
       WHERE c.oid = to_regclass($1)`,
      `"${resource.table}"`,
    );
    return {
      rows: String(rows[0]?.rows ?? 0),
      bytes: String(rows[0]?.bytes ?? 0),
    };
  }

  private async archiveResource(
    tx: RetentionTransaction,
    scope: RetentionScope,
    resource: RetentionResourcePolicy,
    cutoff: Date,
    writer: EncryptedRetentionArchiveWriter,
  ): Promise<void> {
    const table = quoteIdentifier(resource.table);
    const timestamp = quoteIdentifier(resource.timestampColumn);
    const extra = resource.extraPredicate
      ? ` AND (${resource.extraPredicate})`
      : '';
    const scopePredicate = retentionResourceScopePredicate(resource);
    let cursorTimestamp: Date | null = null;
    let cursorId: string | null = null;
    for (;;) {
      const rows: ArchiveQueryRow[] = await tx.$queryRawUnsafe<
        ArchiveQueryRow[]
      >(
        `SELECT t."id"::text AS "id",
                t.${timestamp} AS "retentionTimestamp",
                row_to_json(t)::text AS "recordJson"
         FROM ${table} t
         WHERE t."tenantId" = $1
           AND ${scopePredicate}
           AND t.${timestamp} < $3
           AND ($4::timestamptz IS NULL OR (t.${timestamp}, t."id") > ($4, $5))${extra}
         ORDER BY t.${timestamp} ASC, t."id" ASC
         LIMIT $6`,
        scope.tenantId,
        scope.branchId ?? null,
        cutoff,
        cursorTimestamp,
        cursorId,
        ARCHIVE_PAGE_SIZE,
      );
      if (rows.length === 0) break;
      for (const row of rows) {
        await writer.append({
          resource: resource.key,
          id: row.id,
          retentionTimestamp: toIso(row.retentionTimestamp),
          recordJson: row.recordJson,
        });
      }
      const last: ArchiveQueryRow = rows[rows.length - 1];
      cursorTimestamp = new Date(last.retentionTimestamp);
      cursorId = last.id;
      if (rows.length < ARCHIVE_PAGE_SIZE) break;
    }
  }

  private async deleteResourceBatch(
    tx: RetentionTransaction,
    scope: RetentionScope,
    resource: RetentionResourcePolicy,
    cutoff: Date,
    limit: number,
  ): Promise<number> {
    const table = quoteIdentifier(resource.table);
    const timestamp = quoteIdentifier(resource.timestampColumn);
    const extra = resource.extraPredicate
      ? ` AND (${resource.extraPredicate})`
      : '';
    const scopePredicate = retentionResourceScopePredicate(resource);
    const deleted = await tx.$queryRawUnsafe<Array<{ id: string }>>(
      `WITH candidates AS (
         SELECT t."id"
         FROM ${table} t
         WHERE t."tenantId" = $1
           AND ${scopePredicate}
           AND t.${timestamp} < $3${extra}
         ORDER BY t.${timestamp} ASC, t."id" ASC
         FOR UPDATE SKIP LOCKED
         LIMIT $4
       )
       DELETE FROM ${table} target
       USING candidates
       WHERE target."id" = candidates."id"
       RETURNING target."id"::text AS "id"`,
      scope.tenantId,
      scope.branchId ?? null,
      cutoff,
      limit,
    );
    return deleted.length;
  }

  private async findActiveHolds(
    tx: RetentionTransaction,
    scope: RetentionScope,
    dataClass: RetentionDataClass | null,
    now: Date,
  ): Promise<ActiveHold[]> {
    return tx.dataRetentionHold.findMany({
      where: {
        tenantId: scope.tenantId,
        releasedAt: null,
        startsAt: { lte: now },
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          ...(scope.branchId
            ? [{ OR: [{ branchId: null }, { branchId: scope.branchId }] }]
            : []),
          ...(dataClass ? [{ OR: [{ dataClass: null }, { dataClass }] }] : []),
        ],
      },
      select: {
        id: true,
        branchId: true,
        dataClass: true,
        reason: true,
        expiresAt: true,
      },
    });
  }

  private async acquireTenantLock(
    tx: RetentionTransaction,
    tenantId: string,
  ): Promise<void> {
    const rows = await tx.$queryRawUnsafe<Array<{ locked: boolean }>>(
      `SELECT pg_try_advisory_xact_lock(hashtextextended($1::text, 0)) AS "locked"`,
      `data-retention:${tenantId}`,
    );
    if (rows[0]?.locked !== true) {
      throw new Error(
        'Another retention or legal-hold operation owns this tenant lock',
      );
    }
  }

  private async assertScopeExists(
    tx: RetentionTransaction,
    scope: RetentionScope,
  ): Promise<void> {
    const tenant = await tx.tenant.findUnique({
      where: { id: scope.tenantId },
      select: { id: true },
    });
    if (!tenant) throw new Error('Retention tenant scope does not exist');
    if (scope.branchId) {
      const branch = await tx.branch.findFirst({
        where: { id: scope.branchId, tenantId: scope.tenantId },
        select: { id: true },
      });
      if (!branch)
        throw new Error('Retention branch does not belong to tenant scope');
    }
  }

  private assertActorInput(input: RetentionActorInput): void {
    if (!input.tenantId?.trim())
      throw new Error('Explicit tenant scope is required');
    if (!input.requestedBy?.trim() || input.requestedBy.trim().length > 200) {
      throw new Error('A bounded requestedBy identity is required');
    }
  }

  private assertPurgeAuthorization(input: PurgeInput): void {
    if (!input.purgeEnabled) {
      throw new Error(
        'Purge is disabled; set RETENTION_PURGE_ENABLED=true explicitly',
      );
    }
    if (
      !Number.isInteger(input.batchSize) ||
      input.batchSize < 1 ||
      input.batchSize > MAX_PURGE_BATCH
    ) {
      throw new Error(
        `Purge batch size must be between 1 and ${MAX_PURGE_BATCH}`,
      );
    }
    const expected = retentionPurgeConfirmation(input, input.dataClass);
    if (!safeStringEqual(input.confirmation, expected)) {
      throw new Error(
        'Purge confirmation does not match the exact tenant/class scope',
      );
    }
  }
}

export function retentionPurgeConfirmation(
  scope: RetentionScope,
  dataClass: RetentionDataClass,
): string {
  return [
    'PURGE',
    RETENTION_POLICY_VERSION,
    scope.tenantId,
    scope.branchId ?? '*',
    dataClass,
  ].join('|');
}

export function retentionResourceScopePredicate(
  resource: Pick<RetentionResourcePolicy, 'branchScoped'>,
): string {
  return resource.branchScoped === false
    ? '$2::text IS NULL'
    : '($2::text IS NULL OR t."branchId" = $2)';
}

function quoteIdentifier(value: string): string {
  if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(value)) {
    throw new Error('Unsafe retention SQL identifier');
  }
  return `"${value}"`;
}

function subtractDays(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1_000);
}

function toIso(value: Date | string): string {
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime()))
    throw new Error('Invalid retention timestamp');
  return parsed.toISOString();
}

function toIsoOrNull(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

function safeStringEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');
  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

function asJson(value: object): Prisma.InputJsonValue {
  return value;
}
