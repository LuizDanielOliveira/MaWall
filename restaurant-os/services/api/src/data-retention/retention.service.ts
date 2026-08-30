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
  resourceScope,
  resourcesForClass,
  type RetentionDataClass,
  type RetentionResourcePolicy,
  type RetentionScopeKind,
} from './retention-policy';

const MAX_PURGE_BATCH = 1_000;
const ARCHIVE_PAGE_SIZE = 500;
const PARTITION_REVIEW_BYTES = 20 * 1024 * 1024 * 1024;
const PARTITION_REVIEW_ROWS = 10_000_000;

/**
 * `tenantId: null` E O ESCOPO DA PLATAFORMA — 30/08/2026.
 *
 * Nao ha tenant sentinela e nao ha string magica: a ausencia de conta e
 * representada pela ausencia de conta. `SignupAttempt` nasce ANTES de existir
 * cliente, e inventar um dono para ela caber num campo obrigatorio seria
 * mentir no unico lugar que ninguem re-le.
 *
 * O RISCO OBVIO desta escolha e "esqueci de passar o tenant e virou purga de
 * plataforma". Ele esta fechado por uma regra, e nao por atencao:
 * `assertScopeMatchesClass` exige que o escopo do CHAMADOR e o escopo da
 * CLASSE concordem. Uma classe de tenant com `tenantId: null` e recusada; uma
 * classe global com tenant tambem. Como a classe e sempre explicita, o
 * esquecimento vira erro em vez de virar apagamento.
 */
export type RetentionScope = {
  tenantId: string | null;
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
  /** Nulo no escopo de plataforma: a execucao nao e de conta nenhuma. */
  tenantId: string | null;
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
    if (input.dataClass) this.assertScopeMatchesClass(input, input.dataClass);
    const run = await this.startRun(input, 'DRY_RUN', input.dataClass ?? null);
    const now = this.clock();
    const callerScope: RetentionScopeKind =
      input.tenantId === null ? 'GLOBAL' : 'TENANT';
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await this.acquireTenantLock(tx, input.tenantId);
          await this.assertScopeExists(tx, input);
          /*
           * O dry-run sem classe le TUDO — mas "tudo" depende de quem pergunta.
           * Sem este filtro, um dry-run de tenant mediria tambem os recursos
           * globais com `$1` nulo (sempre zero linhas, um relatorio que diz
           * "nada a apagar" sobre dado que existe), e um dry-run de plataforma
           * varreria as tabelas de todos os clientes com o mesmo resultado
           * falso.
           */
          const resources = input.dataClass
            ? resourcesForClass(input.dataClass)
            : RETENTION_RESOURCES.filter(
                (resource) => resourceScope(resource) === callerScope,
              );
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
      await this.markRunFailed(run.id, input);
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
    this.assertScopeMatchesClass(input, input.dataClass);
    const resources = resourcesForClass(input.dataClass);
    if (resources.length === 0) throw new Error('Unknown retention data class');
    if (input.tenantId === null) {
      /*
       * ARQUIVO NAO EXISTE EM ESCOPO DE PLATAFORMA, e a recusa e melhor que
       * uma implementacao apressada.
       *
       * O arquivo cifrado e uma entrega: material de chave, diretorio de
       * saida, manifesto e um humano que responde por ele — e o manifesto e
       * carimbado com o tenant a quem o arquivo pertence. Uma classe global
       * nao tem a quem entregar. Hoje isso e teorico (`PERSONAL_PROSPECT` e
       * inteira DELETE, e nada ali pede preservacao), mas o dia em que alguem
       * declarar um recurso global ARCHIVE_ONLY, e melhor encontrar esta
       * recusa, que diz o que falta construir, do que um manifesto com um
       * campo de tenant vazio.
       */
      throw new Error(
        `${input.dataClass} is a platform-scoped class; encrypted archive has no tenant to be delivered to and is not implemented for it`,
      );
    }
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
      await this.markRunFailed(run.id, input);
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
      await this.markRunFailed(run.id, input);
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
    this.assertScopeMatchesClass(input, input.dataClass);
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
      await this.markRunFailed(run.id, input);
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
    const tenantId = this.assertTenantScopedOperation(input, 'legal hold');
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
            tenantId,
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
            tenantId,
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
    const tenantId = this.assertTenantScopedOperation(input, 'legal hold');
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
          where: { id: input.holdId, tenantId },
        });
        if (!hold) throw new Error('Legal hold not found in tenant scope');
        if (input.branchId && hold.branchId !== input.branchId) {
          throw new Error(
            'Legal hold does not belong to the requested branch scope',
          );
        }
        if (hold.releasedAt) throw new Error('Legal hold is already released');
        const claimed = await tx.dataRetentionHold.updateMany({
          where: { id: hold.id, tenantId, releasedAt: null },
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
            tenantId,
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

  /**
   * Duas tabelas de evidencia, porque o contrato de isolamento exige duas.
   *
   * `DataRetentionRun.tenantId` e obrigatorio e sua chave estrangeira composta
   * esta em `criticalRelations` E em `requiredValidatedConstraints` do
   * `tenant-isolation.contract.json`; o gate ainda cobra, para a classe
   * `branchOptional`, que aquele campo NAO seja opcional. Uma execucao sem
   * tenant nao cabe la, e forcar a caber custaria tres regras do contrato.
   * Entao ela tem a propria tabela, que nasce `global` (sem tenantId, sem
   * branchId) — a forma que o contrato ja reconhece.
   */
  private async startRun(
    input: RetentionActorInput,
    mode: RetentionReport['mode'],
    dataClass: RetentionDataClass | null,
  ): Promise<{ id: string }> {
    if (input.tenantId === null) {
      return this.prisma.platformRetentionRun.create({
        data: {
          policyVersion: RETENTION_POLICY_VERSION,
          dataClass,
          mode,
          status: 'RUNNING',
          requestedBy: input.requestedBy.trim(),
          startedAt: this.clock(),
        },
        select: { id: true },
      });
    }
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
      select: { id: true },
    });
  }

  private async markRunFailed(
    runId: string,
    scope: RetentionScope,
  ): Promise<void> {
    const data = {
      status: 'FAILED',
      finishedAt: this.clock(),
      errorCode: 'RETENTION_OPERATION_FAILED',
      errorMessage:
        'Operation failed; inspect restricted service logs for the root cause.',
    };
    /*
     * O `updateMany` com `status: 'RUNNING'` no WHERE e o que impede este
     * carimbo de sobrescrever um desfecho ja gravado. Ele vale igual nas duas
     * tabelas — o que muda e so em qual delas a execucao vive.
     */
    if (scope.tenantId === null) {
      await this.prisma.platformRetentionRun
        .updateMany({ where: { id: runId, status: 'RUNNING' }, data })
        .catch(() => undefined);
      return;
    }
    await this.prisma.dataRetentionRun
      .updateMany({ where: { id: runId, status: 'RUNNING' }, data })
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
    if (input.input.tenantId === null) {
      /*
       * NA PLATAFORMA, A LINHA DA EXECUCAO E A PROPRIA AUDITORIA.
       *
       * `AuditLog.tenantId` e obrigatorio e nao existe convencao de linha de
       * auditoria sem dono neste repositorio (medido em 30/08/2026). Escrever
       * um tenant qualquer ali para "ter auditoria" poluiria a trilha de um
       * cliente inocente com um ato que nao foi dele — pior do que a ausencia,
       * porque pareceria verdade. `PlatformRetentionRun` guarda o mesmo que a
       * linha de auditoria guardaria: quem pediu, quando, sob qual versao da
       * politica, com que desfecho e o relatorio inteiro.
       */
      await tx.platformRetentionRun.update({
        where: { id: input.runId },
        data: {
          status: input.status,
          finishedAt: input.now,
          report: asJson({
            ...input.report,
            requestedBy: input.input.requestedBy.trim(),
            action: input.action,
            policyVersion: RETENTION_POLICY_VERSION,
          }),
        },
      });
      return;
    }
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
       WHERE ${scopePredicate}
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
         WHERE ${scopePredicate}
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
         WHERE ${scopePredicate}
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
    /*
     * QUAL BLOQUEIO LEGAL ALCANCA UMA PURGA QUE NAO E DE NINGUEM — 30/08/2026.
     *
     * `DataRetentionHold` tem `tenantId` obrigatorio com chave estrangeira
     * para `Tenant`: um bloqueio de PLATAFORMA nao existe e nao pode ser
     * criado sem mudar o contrato de isolamento. Restam duas leituras:
     *
     *   a) nenhum bloqueio alcanca o escopo global — e entao existe, neste
     *      sistema, uma purga que NENHUMA ordem de preservacao consegue parar;
     *   b) qualquer bloqueio ativo que cubra a classe para a varredura global.
     *
     * (b), por falha fechada. As linhas elegiveis sao, pelo predicado, as que
     * nunca viraram conta — de fato nao sao de nenhum tenant —, entao (a) tem
     * uma logica defensavel. Mas o custo dos dois erros nao e o mesmo: em (b)
     * uma faxina de e-mails de prospect atrasa enquanto um bloqueio existir,
     * o que e visivel no relatorio e reversivel ao solta-lo; em (a) um dado
     * some durante uma ordem de preservacao, e isso nao volta.
     *
     * O bloqueio e raro e deliberado por desenho, entao o preco pratico de (b)
     * e quase zero.
     */
    return tx.dataRetentionHold.findMany({
      where: {
        ...(scope.tenantId === null ? {} : { tenantId: scope.tenantId }),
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
    tenantId: string | null,
  ): Promise<void> {
    const rows = await tx.$queryRawUnsafe<Array<{ locked: boolean }>>(
      `SELECT pg_try_advisory_xact_lock(hashtextextended($1::text, 0)) AS "locked"`,
      /*
       * A plataforma tem a propria trava, e ela NAO pode colidir com a de um
       * tenant: o prefixo `@` nao aparece em uuid nenhum, entao a chave
       * `data-retention:@platform` e inalcancavel por qualquer conta real.
       * Duas varreduras globais simultaneas continuam se excluindo, que e
       * exatamente o que a trava existe para fazer.
       */
      `data-retention:${tenantId ?? '@platform'}`,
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
    /*
     * No escopo de plataforma nao ha o que conferir: a "existencia" que esta
     * checagem protege e a de um tenant que o chamador digitou errado. A
     * plataforma nao pode ser digitada errada — ou o escopo e nulo, ou nao e.
     */
    if (scope.tenantId === null) return;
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
    if (input.tenantId !== null && !input.tenantId?.trim()) {
      throw new Error('Explicit tenant scope is required');
    }
    if (input.tenantId === null && input.branchId) {
      throw new Error('Platform scope cannot name a branch');
    }
    if (!input.requestedBy?.trim() || input.requestedBy.trim().length > 200) {
      throw new Error('A bounded requestedBy identity is required');
    }
  }

  /**
   * O ESCOPO DO CHAMADOR E O DA CLASSE PRECISAM SER O MESMO.
   *
   * Esta e a trava que torna `tenantId: null` seguro. Sem ela, esquecer o
   * tenant numa purga de classe de tenant executaria a consulta com `$1` nulo:
   * `t."tenantId" = $1` nao casaria nada — inofensivo hoje — enquanto uma
   * classe global chamada COM tenant apagaria dado de plataforma dentro de uma
   * transacao carimbada com o nome de um cliente, e o relatorio daquele
   * cliente creditaria linhas que nunca foram dele.
   *
   * Recusar os dois lados custa uma comparacao e remove a categoria inteira.
   */
  /**
   * Operacoes que EXIGEM uma conta, e devolvem o tenant ja estreitado.
   *
   * `DataRetentionHold.tenantId` e obrigatorio com chave estrangeira para
   * `Tenant`: um bloqueio legal de plataforma nao existe neste schema. Recusar
   * na entrada, com o nome da operacao, e o que impede a alternativa silenciosa
   * — um `!` no meio do metodo, que vira `null` no banco em producao.
   *
   * O efeito de um bloqueio sobre a varredura GLOBAL continua existindo, e e
   * o oposto deste limite: qualquer bloqueio ativo que cubra a classe a
   * congela. Ver `findActiveHolds`.
   */
  private assertTenantScopedOperation(
    scope: RetentionScope,
    operation: string,
  ): string {
    if (scope.tenantId === null) {
      throw new Error(
        `Platform scope cannot own a ${operation}: it requires a tenant`,
      );
    }
    return scope.tenantId;
  }

  private assertScopeMatchesClass(
    scope: RetentionScope,
    dataClass: RetentionDataClass,
  ): void {
    const resources = resourcesForClass(dataClass);
    if (resources.length === 0) throw new Error('Unknown retention data class');
    // `assertScopeHomogeneity` (politica) garante no boot que a classe tem um
    // escopo unico; aqui basta ler o primeiro.
    const classScope = resourceScope(resources[0]);
    const callerScope: RetentionScopeKind =
      scope.tenantId === null ? 'GLOBAL' : 'TENANT';
    if (classScope !== callerScope) {
      throw new Error(
        `${dataClass} is a ${classScope}-scoped class; it cannot be swept with ${callerScope} scope`,
      );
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
    // `@platform` nunca colide com um uuid de tenant, entao a confirmacao de
    // uma purga global jamais e aceita por uma purga de conta e vice-versa.
    scope.tenantId ?? '@platform',
    scope.branchId ?? '*',
    dataClass,
  ].join('|');
}

/**
 * A CLAUSA DE ESCOPO INTEIRA, e nao so a parte da filial — 30/08/2026.
 *
 * Ate hoje o `t."tenantId" = $1` vivia solto, escrito a mao nas tres
 * consultas, e so a filial passava por aqui. Isso funcionava enquanto TODO
 * recurso tinha tenant; um recurso `GLOBAL` nomearia uma coluna que a tabela
 * nao tem e o Postgres recusaria a consulta no PARSE — nao em uma linha, mas
 * na varredura inteira daquela conta, dentro de uma transacao Serializable,
 * todo dia. Trazer o tenant para ca e o que faz existir UM lugar onde o escopo
 * e decidido.
 *
 * As POSICOES dos parametros continuam as mesmas ($1 tenant, $2 filial, $3
 * corte) de proposito, inclusive no caso global: as consultas mandam sempre a
 * mesma quantidade de parametros, e um `$1` que sumisse do texto faria o
 * Postgres recusar o bind por excesso de argumentos. No escopo global os dois
 * primeiros chegam nulos e a clausa apenas AFIRMA isso — e a afirmacao nao e
 * decorativa: se alguem passar um tenant para uma consulta global, ela nao
 * casa nenhuma linha em vez de apagar o mundo com um filtro ignorado.
 */
export function retentionResourceScopePredicate(
  resource: Pick<RetentionResourcePolicy, 'branchScoped' | 'scope'>,
): string {
  if (resourceScope(resource) === 'GLOBAL') {
    return '$1::text IS NULL AND $2::text IS NULL';
  }
  return resource.branchScoped === false
    ? 't."tenantId" = $1 AND $2::text IS NULL'
    : 't."tenantId" = $1 AND ($2::text IS NULL OR t."branchId" = $2)';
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
