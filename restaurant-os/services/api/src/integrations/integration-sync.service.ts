import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  FiscalDocumentStatus,
  FiscalDocumentType,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationRecordOperation,
  IntegrationSyncRunStatus,
  Prisma,
  type IntegrationConnection,
  type IntegrationSyncRun,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { EntitlementsService } from '../commercial/entitlements.service';
import { AdapterRegistryService } from './adapter-registry.service';
import type {
  CanonicalEntityType,
  CanonicalRecord,
} from './contracts/canonical-contract';
import { parseCanonicalRecord } from './contracts/canonical-contract';
import {
  IntegrationAdapterError,
  type IntegrationAdapter,
} from './contracts/integration-adapter';
import {
  errorCode,
  IntegrationConnectionsService,
} from './integration-connections.service';
import {
  canonicalChecksum,
  maskFiscalAccessKey,
  sanitizeFiscalPayload,
  stableStringify,
} from './fiscal-projection';
import { INTEGRATION_RECORD_WINNER_ORDER_SQL } from './integration-record-winner';

export { stableStringify };

export interface StartSyncInput {
  tenantId: string;
  branchId: string;
  publicId: string;
  stream: string;
  trigger: string;
}

export interface IntegrationSyncProcessingLimits {
  pageSize: number;
  maxPages: number;
  maxItems: number;
  maxWallClockMs: number;
  pullTimeoutMs: number;
  leaseMs: number;
}

const DEFAULT_SYNC_LIMITS: IntegrationSyncProcessingLimits = {
  pageSize: 20,
  maxPages: 50,
  maxItems: 2_500,
  maxWallClockMs: 5 * 60_000,
  pullTimeoutMs: 45_000,
  leaseMs: 2 * 60_000,
};
const MAX_SYNC_ATTEMPTS = 5;
const WEBHOOK_HANDLE_TIMEOUT_MS = 30_000;

export const PROVIDER_WEBHOOK_LIMITS_BY_VERSION = {
  1: { maxRecords: 100 },
} as const;
export const CURRENT_PROVIDER_WEBHOOK_CONTRACT_VERSION = 1 as const;

@Injectable()
export class IntegrationSyncService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly connections: IntegrationConnectionsService,
    private readonly registry: AdapterRegistryService,
    private readonly entitlements: EntitlementsService,
  ) {}

  async start(input: StartSyncInput) {
    const connection = await this.connections.findScoped(
      input.tenantId,
      input.branchId,
      input.publicId,
    );
    this.connections.assertConnectionSecretScope(connection);
    this.connections.assertConnectionExecutionPolicy(connection);
    await this.assertEntitled(connection.tenantId, connection.provider);
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    assertConnectionActiveForRequest(connection.status);
    const stream = normalizeStream(input.stream);
    assertAdapterStream(adapter, stream);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-sync:${connection.id}`}, 0)) IS NULL AS "locked"`,
      );
      const active = await tx.integrationSyncRun.findFirst({
        where: {
          connectionId: connection.id,
          status: {
            in: [
              IntegrationSyncRunStatus.PENDING,
              IntegrationSyncRunStatus.RUNNING,
            ],
          },
        },
        orderBy: { createdAt: 'asc' },
      });
      if (active) {
        if (active.stream === stream) return active;
        throw new ConflictException({
          code: 'INTEGRATION_SYNC_ALREADY_RUNNING',
          message: 'Ja existe uma sincronizacao ativa para esta conexao.',
        });
      }
      const cursor = await tx.integrationSyncCursor.findUnique({
        where: {
          connectionId_stream: { connectionId: connection.id, stream },
        },
      });
      return tx.integrationSyncRun.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          connectionId: connection.id,
          stream,
          trigger: input.trigger.slice(0, 80),
          adapterVersion: adapter.contractVersion,
          executionRevision: connection.executionRevision,
          status: IntegrationSyncRunStatus.PENDING,
          cursorBefore: cursor?.cursor,
        },
      });
    });
  }

  async replay(input: StartSyncInput & { actorId: string; reason: string }) {
    const connection = await this.connections.findScoped(
      input.tenantId,
      input.branchId,
      input.publicId,
    );
    this.connections.assertConnectionSecretScope(connection);
    this.connections.assertConnectionExecutionPolicy(connection);
    await this.assertEntitled(connection.tenantId, connection.provider);
    assertConnectionActiveForRequest(connection.status);
    const stream = normalizeStream(input.stream);
    const reason = normalizeReplayReason(input.reason);
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    assertAdapterStream(adapter, stream);

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-sync:${connection.id}`}, 0)) IS NULL AS "locked"`,
      );
      const active = await tx.integrationSyncRun.findFirst({
        where: {
          connectionId: connection.id,
          status: {
            in: [
              IntegrationSyncRunStatus.PENDING,
              IntegrationSyncRunStatus.RUNNING,
            ],
          },
        },
        orderBy: { createdAt: 'asc' },
      });
      if (active) {
        throw new ConflictException({
          code: 'INTEGRATION_REPLAY_ALREADY_RUNNING',
          message: 'Ja existe uma sincronizacao ativa para esta conexao.',
        });
      }
      const cursor = await tx.integrationSyncCursor.findUnique({
        where: {
          connectionId_stream: { connectionId: connection.id, stream },
        },
      });
      if (!cursor) {
        throw new ConflictException({
          code: 'INTEGRATION_REPLAY_CURSOR_MISSING',
          message:
            'Execute a sincronizacao inicial antes de solicitar um replay completo.',
        });
      }
      const reset = await tx.integrationSyncCursor.updateMany({
        where: {
          id: cursor.id,
          version: cursor.version,
          updatedAt: cursor.updatedAt,
        },
        data: {
          cursor: null,
          watermark: null,
          version: { increment: 1 },
        },
      });
      if (reset.count !== 1) {
        throw new ConflictException({
          code: 'INTEGRATION_REPLAY_CURSOR_CHANGED',
          message: 'O cursor mudou durante a preparacao do replay.',
        });
      }
      const run = await tx.integrationSyncRun.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          connectionId: connection.id,
          stream,
          trigger: `replay:user:${input.actorId}`.slice(0, 80),
          adapterVersion: adapter.contractVersion,
          executionRevision: connection.executionRevision,
          replayFromStart: true,
          status: IntegrationSyncRunStatus.PENDING,
          cursorBefore: cursor.cursor,
        },
      });
      await tx.auditLog.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          userId: input.actorId,
          action: 'integration.sync.replay_requested',
          entity: 'IntegrationConnection',
          entityId: connection.id,
          before: {
            stream,
            cursor: cursor.cursor,
            cursorVersion: cursor.version,
          },
          after: {
            runId: run.id,
            cursor: null,
            cursorVersion: cursor.version + 1,
            adapterVersion: adapter.contractVersion,
          },
          metadata: { reason },
        },
      });
      return run;
    });
  }

  async processPending(limit = 10) {
    const take = Math.min(50, Math.max(1, limit));
    const processed: IntegrationSyncRun[] = [];
    for (let index = 0; index < take; index += 1) {
      const claim = await this.claimNextRun();
      if (!claim) break;
      processed.push(await this.executeClaimed(claim));
    }
    return processed;
  }

  private claimNextRun(): Promise<{
    run: IntegrationSyncRun;
    connection: IntegrationConnection;
    leaseToken: string;
    limits: IntegrationSyncProcessingLimits;
  } | null> {
    return this.prisma.$transaction(async (tx) => {
      const now = new Date();
      const exhaustedCandidates = await tx.integrationSyncRun.findMany({
        where: {
          attempts: { gte: MAX_SYNC_ATTEMPTS },
          OR: [
            { status: IntegrationSyncRunStatus.PENDING },
            {
              status: IntegrationSyncRunStatus.RUNNING,
              OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
            },
          ],
        },
        distinct: ['connectionId'],
        select: { connectionId: true },
      });
      if (exhaustedCandidates.length > 0) {
        const candidateConnectionIds = exhaustedCandidates.map(
          ({ connectionId }) => connectionId,
        );
        await tx.$queryRaw(
          Prisma.sql`
            SELECT "id"
            FROM "IntegrationConnection"
            WHERE "id" IN (${Prisma.join(candidateConnectionIds)})
            ORDER BY "id" ASC
            FOR UPDATE
          `,
        );
        const exhausted = await tx.$queryRaw<
          Array<{ id: string; connectionId: string }>
        >(
          Prisma.sql`
            UPDATE "IntegrationSyncRun"
            SET "status" = 'FAILED'::"IntegrationSyncRunStatus",
                "errorCode" = 'INTEGRATION_SYNC_RETRY_EXHAUSTED',
                "errorMessage" = 'O lease expirou repetidamente e a execucao foi isolada.',
                "finishedAt" = ${now},
                "leaseToken" = NULL,
                "leaseUntil" = NULL,
                "updatedAt" = ${now}
            WHERE "attempts" >= ${MAX_SYNC_ATTEMPTS}
              AND (
                "status" = 'PENDING'::"IntegrationSyncRunStatus"
                OR (
                  "status" = 'RUNNING'::"IntegrationSyncRunStatus"
                  AND ("leaseUntil" IS NULL OR "leaseUntil" <= ${now})
                )
              )
            RETURNING "id", "connectionId"
          `,
        );
        const exhaustedConnectionIds = [
          ...new Set(exhausted.map(({ connectionId }) => connectionId)),
        ];
        if (exhaustedConnectionIds.length > 0) {
          await tx.integrationExternalRecord.deleteMany({
            where: {
              syncRunId: { in: exhausted.map(({ id }) => id) },
              committedAt: null,
            },
          });
          await tx.integrationConnection.updateMany({
            where: {
              id: { in: exhaustedConnectionIds },
              status: {
                in: [
                  IntegrationConnectionStatus.ACTIVE,
                  IntegrationConnectionStatus.DEGRADED,
                ],
              },
            },
            data: {
              status: IntegrationConnectionStatus.DEGRADED,
              lastErrorCode: 'INTEGRATION_SYNC_RETRY_EXHAUSTED',
            },
          });
        }
      }
      const candidates = await tx.$queryRaw<
        Array<{
          id: string;
          connectionId: string;
          startedAt: Date | null;
        }>
      >(
        Prisma.sql`
          SELECT "id", "connectionId", "startedAt"
          FROM "IntegrationSyncRun"
          WHERE "attempts" < ${MAX_SYNC_ATTEMPTS}
            AND (
              (
                "status" = 'PENDING'::"IntegrationSyncRunStatus"
                AND "availableAt" <= ${now}
              )
              OR (
                "status" = 'RUNNING'::"IntegrationSyncRunStatus"
                AND ("leaseUntil" IS NULL OR "leaseUntil" <= ${now})
              )
            )
          ORDER BY "createdAt" ASC
          FOR UPDATE SKIP LOCKED
          LIMIT 1
        `,
      );
      const candidate = candidates[0];
      if (!candidate) return null;
      const connection = await tx.integrationConnection.findUniqueOrThrow({
        where: { id: candidate.connectionId },
      });
      const limits = resolveSyncLimits(connection.config);
      const leaseToken = randomUUID();
      const run = await tx.integrationSyncRun.update({
        where: { id: candidate.id },
        data: {
          status: IntegrationSyncRunStatus.RUNNING,
          attempts: { increment: 1 },
          leaseToken,
          leaseUntil: new Date(now.getTime() + limits.leaseMs),
          startedAt: candidate.startedAt ?? now,
          finishedAt: null,
          errorCode: null,
          errorMessage: null,
          availableAt: now,
        },
      });
      return { run, connection, leaseToken, limits };
    });
  }

  private async executeClaimed(claim: {
    run: IntegrationSyncRun;
    connection: IntegrationConnection;
    leaseToken: string;
    limits: IntegrationSyncProcessingLimits;
  }) {
    const { run, connection, leaseToken, limits } = claim;
    const executionDeadline = Date.now() + limits.maxWallClockMs;
    let received = run.received;
    let persisted = run.persisted;
    let deduplicated = run.deduplicated;
    const cursor = await this.prisma.integrationSyncCursor.findUnique({
      where: {
        connectionId_stream: {
          connectionId: connection.id,
          stream: run.stream,
        },
      },
    });
    let nextCursor =
      run.pagesProcessed > 0
        ? run.cursorAfter
        : run.replayFromStart
          ? null
          : (cursor?.cursor ?? run.cursorBefore ?? null);
    try {
      await this.assertEntitled(connection.tenantId, connection.provider);
      this.connections.assertConnectionSecretScope(connection);
      this.connections.assertConnectionExecutionPolicy(connection);
      assertConnectionActiveForExecution(connection.status);
      const adapter = this.registry.get(
        connection.provider,
        run.adapterVersion,
      );
      const streamContract = adapterStreamContract(adapter, run.stream);
      if (
        run.adapterVersion !== connection.adapterVersion ||
        run.adapterVersion !== adapter.contractVersion
      ) {
        throw new IntegrationAdapterError(
          'INTEGRATION_ADAPTER_VERSION_MISMATCH',
          'A execucao foi criada para outra versao do adapter.',
        );
      }
      if (run.executionRevision !== connection.executionRevision) {
        throw new IntegrationAdapterError(
          'INTEGRATION_CONNECTION_REVISION_MISMATCH',
          'A configuracao ou credencial mudou depois da criacao da execucao.',
        );
      }
      if (!run.sourceExhausted && run.pagesProcessed >= limits.maxPages) {
        throw new IntegrationAdapterError(
          'INTEGRATION_PAGE_GUARD_REACHED',
          'A sincronizacao excedeu o limite seguro de paginas.',
        );
      }
      for (
        let pageNumber = run.pagesProcessed;
        !run.sourceExhausted && pageNumber < limits.maxPages;
        pageNumber += 1
      ) {
        assertWithinDeadline(executionDeadline);
        await renewRunLease(this.prisma, run.id, leaseToken, limits.leaseMs);
        const previousCursor = nextCursor;
        const page = await withTimeout(
          adapter.pull(this.connections.context(connection), {
            stream: run.stream,
            cursor: previousCursor,
            limit: limits.pageSize,
          }),
          limits.pullTimeoutMs,
          'INTEGRATION_PULL_TIMEOUT',
          'O adapter excedeu o prazo de uma pagina.',
        );
        assertWithinDeadline(executionDeadline);
        await renewRunLease(this.prisma, run.id, leaseToken, limits.leaseMs);
        if (page.records.length > limits.pageSize) {
          throw new IntegrationAdapterError(
            'INTEGRATION_PAGE_LIMIT_EXCEEDED',
            'O adapter ultrapassou o limite solicitado.',
          );
        }
        const records = page.records.map(parseCanonicalRecord);
        const unexpectedEntity = records.find(
          (record) => !streamContract.entityTypes.includes(record.entityType),
        );
        if (unexpectedEntity) {
          throw new IntegrationAdapterError(
            'INTEGRATION_STREAM_ENTITY_TYPE_VIOLATION',
            `O stream ${run.stream} retornou ${unexpectedEntity.entityType}, fora do contrato.`,
          );
        }
        if (received + records.length > limits.maxItems) {
          throw new IntegrationAdapterError(
            'INTEGRATION_ITEM_GUARD_REACHED',
            'A sincronizacao excedeu o limite seguro de itens.',
          );
        }
        const outcome = await this.persistPage({
          connection,
          adapterVersion: run.adapterVersion,
          executionRevision: run.executionRevision,
          syncRunId: run.id,
          syncLeaseToken: leaseToken,
          syncLeaseMs: limits.leaseMs,
          stream: run.stream,
          records,
          nextCursor: page.nextCursor,
          watermark: page.watermark,
        });
        received += records.length;
        persisted += outcome.persisted;
        deduplicated += records.length - outcome.persisted;
        nextCursor = page.nextCursor;
        if (page.nextCursor === null) break;
        if (page.nextCursor === previousCursor) {
          throw new IntegrationAdapterError(
            'INTEGRATION_CURSOR_STALLED',
            'O adapter nao avancou o cursor.',
          );
        }
        if (pageNumber === limits.maxPages - 1) {
          throw new IntegrationAdapterError(
            'INTEGRATION_PAGE_GUARD_REACHED',
            'A sincronizacao excedeu o limite seguro de paginas.',
          );
        }
      }

      const now = new Date();
      return this.prisma.$transaction(async (tx) => {
        await assertConnectionRevision(
          tx,
          connection,
          run.adapterVersion,
          run.executionRevision,
        );
        const ownedRun = await assertRunOwned(tx, run.id, leaseToken);
        let tombstoned = run.tombstoned;
        if (
          streamContract.mode === 'SNAPSHOT' &&
          (run.replayFromStart || run.cursorBefore === null) &&
          ownedRun.pagesProcessed > 0 &&
          ownedRun.sourceExhausted
        ) {
          tombstoned += await stageSnapshotTombstones(tx, {
            connection,
            runId: run.id,
            stream: run.stream,
            adapterVersion: run.adapterVersion,
            executionRevision: run.executionRevision,
            entityTypes: streamContract.entityTypes,
            committedAt: now,
          });
        }
        const stagedIdentities = await tx.integrationExternalRecord.findMany({
          where: {
            connectionId: connection.id,
            syncRunId: run.id,
          },
          distinct: ['entityType', 'externalId'],
          select: { entityType: true, externalId: true },
        });
        await tx.integrationExternalRecord.updateMany({
          where: {
            connectionId: connection.id,
            syncRunId: run.id,
            committedAt: null,
          },
          data: { committedAt: now },
        });
        const winningFiscal = await winningFiscalRecords(
          tx,
          connection,
          run.adapterVersion,
          run.executionRevision,
          stagedIdentities
            .filter(({ entityType }) => entityType === 'FISCAL_DOCUMENT')
            .map(({ externalId }) => externalId),
        );
        await materializeFiscalRecords(
          tx,
          connection,
          winningFiscal,
          run.adapterVersion,
          run.executionRevision,
          true,
        );
        await archiveMappingsForWinningDeletes(tx, {
          connection,
          adapterVersion: run.adapterVersion,
          executionRevision: run.executionRevision,
          identities: stagedIdentities,
        });
        await tx.integrationSyncCursor.upsert({
          where: {
            connectionId_stream: {
              connectionId: connection.id,
              stream: run.stream,
            },
          },
          create: {
            tenantId: connection.tenantId,
            branchId: connection.branchId,
            connectionId: connection.id,
            stream: run.stream,
            cursor: nextCursor,
            watermark: ownedRun.watermarkAfter,
            version: 1,
          },
          update: {
            cursor: nextCursor,
            watermark: ownedRun.watermarkAfter,
            version: { increment: 1 },
          },
        });
        const finished = await tx.integrationSyncRun.update({
          where: { id: run.id },
          data: {
            status: IntegrationSyncRunStatus.SUCCEEDED,
            received,
            persisted,
            deduplicated,
            tombstoned,
            cursorAfter: nextCursor,
            finishedAt: now,
            leaseToken: null,
            leaseUntil: null,
          },
        });
        await tx.integrationConnection.updateMany({
          where: {
            id: connection.id,
            adapterVersion: run.adapterVersion,
            executionRevision: run.executionRevision,
            status: {
              notIn: [
                IntegrationConnectionStatus.PAUSED,
                IntegrationConnectionStatus.DISCONNECTED,
              ],
            },
          },
          data: {
            status: IntegrationConnectionStatus.ACTIVE,
            lastSuccessfulSyncAt: now,
            lastErrorCode: null,
          },
        });
        return finished;
      });
    } catch (error) {
      const code = errorCode(error);
      const message = safeErrorMessage(error);
      const retryable =
        error instanceof IntegrationAdapterError &&
        error.retryable &&
        run.attempts < MAX_SYNC_ATTEMPTS;
      await this.prisma.$transaction(async (tx) => {
        await lockConnectionRow(tx, connection);
        const failed = await tx.integrationSyncRun.updateMany({
          where: {
            id: run.id,
            status: IntegrationSyncRunStatus.RUNNING,
            leaseToken,
          },
          data: {
            status: retryable
              ? IntegrationSyncRunStatus.PENDING
              : IntegrationSyncRunStatus.FAILED,
            received,
            persisted: retryable ? persisted : 0,
            deduplicated,
            discarded: retryable ? run.discarded : persisted,
            errorCode: code,
            errorMessage: message,
            finishedAt: retryable ? null : new Date(),
            availableAt: retryable
              ? nextIntegrationRetryAt(run.id, run.attempts)
              : new Date(),
            leaseToken: null,
            leaseUntil: null,
          },
        });
        if (!retryable && failed.count === 1) {
          await tx.integrationExternalRecord.deleteMany({
            where: {
              connectionId: connection.id,
              syncRunId: run.id,
              committedAt: null,
            },
          });
        }
        if (code !== 'INTEGRATION_SYNC_FENCED') {
          await tx.integrationConnection.updateMany({
            where: {
              id: connection.id,
              adapterVersion: run.adapterVersion,
              executionRevision: run.executionRevision,
              status: {
                notIn: [
                  IntegrationConnectionStatus.PAUSED,
                  IntegrationConnectionStatus.DISCONNECTED,
                ],
              },
            },
            data: {
              status: IntegrationConnectionStatus.DEGRADED,
              lastErrorCode: code,
            },
          });
        }
      });
      return this.prisma.integrationSyncRun.findUniqueOrThrow({
        where: { id: run.id },
      });
    }
  }

  async receiveWebhook(input: {
    tenantId: string;
    branchId: string;
    publicId: string;
    providerEventId: string;
    headers: Record<string, string>;
    body: unknown;
    verifiedAdapterVersion: number;
    verifiedExecutionRevision: number;
    verifiedWebhookSecretRevision: number;
  }) {
    const connection = await this.connections.findScoped(
      input.tenantId,
      input.branchId,
      input.publicId,
    );
    this.connections.assertConnectionSecretScope(connection);
    this.connections.assertConnectionExecutionPolicy(connection);
    if (
      connection.adapterVersion !== input.verifiedAdapterVersion ||
      connection.executionRevision !== input.verifiedExecutionRevision ||
      connection.webhookSecretRevision !== input.verifiedWebhookSecretRevision
    ) {
      throw new IntegrationAdapterError(
        'INTEGRATION_WEBHOOK_REVISION_MISMATCH',
        'A fonte ou o segredo mudou depois da verificacao da assinatura.',
      );
    }
    await this.assertEntitled(connection.tenantId, connection.provider);
    assertConnectionActiveForRequest(connection.status);
    const adapter = this.registry.get(
      connection.provider,
      connection.adapterVersion,
    );
    if (!adapter.handleWebhook) {
      throw new BadRequestException(
        'O provider nao oferece parser de webhook.',
      );
    }
    const eventId = input.providerEventId.trim();
    if (!eventId || eventId.length > 191) {
      throw new BadRequestException('Identificador do evento invalido.');
    }
    const claim = await this.claimWebhook({
      tenantId: input.tenantId,
      branchId: input.branchId,
      connectionId: connection.id,
      adapterVersion: connection.adapterVersion,
      executionRevision: connection.executionRevision,
      webhookSecretRevision: connection.webhookSecretRevision,
      providerEventId: eventId,
      bodyHash: checksum(input.body),
    });
    if (!claim.claimed) {
      return {
        duplicate: true,
        inFlight: claim.inFlight,
        receiptId: claim.receiptId,
      };
    }

    try {
      const records = parseProviderWebhookRecords(
        await withTimeout(
          adapter.handleWebhook(this.connections.context(connection), {
            providerEventId: eventId,
            headers: input.headers,
            body: input.body,
          }),
          WEBHOOK_HANDLE_TIMEOUT_MS,
          'INTEGRATION_WEBHOOK_TIMEOUT',
          'O parser do webhook excedeu o prazo seguro.',
        ),
      );
      const allowedEntityTypes = new Set<CanonicalEntityType>(
        adapter.streamContracts.flatMap((contract) => [
          ...contract.entityTypes,
        ]),
      );
      const unexpectedEntity = records.find(
        (record) => !allowedEntityTypes.has(record.entityType),
      );
      if (unexpectedEntity) {
        throw new IntegrationAdapterError(
          'INTEGRATION_WEBHOOK_ENTITY_TYPE_VIOLATION',
          `O webhook retornou ${unexpectedEntity.entityType}, fora do contrato do adapter.`,
        );
      }
      const outcome = await this.persistPage({
        connection,
        adapterVersion: adapter.contractVersion,
        executionRevision: connection.executionRevision,
        syncRunId: null,
        webhookReceipt: {
          id: claim.receiptId,
          leaseToken: claim.leaseToken,
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          webhookSecretRevision: connection.webhookSecretRevision,
        },
        stream: 'webhook',
        records,
        nextCursor: null,
        watermark: new Date().toISOString(),
      });
      return { duplicate: false, receiptId: claim.receiptId, ...outcome };
    } catch (error) {
      await this.prisma.integrationWebhookReceipt.updateMany({
        where: {
          id: claim.receiptId,
          connectionId: connection.id,
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          webhookSecretRevision: connection.webhookSecretRevision,
          leaseToken: claim.leaseToken,
        },
        data: {
          status: 'FAILED',
          errorCode: errorCode(error),
          leaseToken: null,
          leaseUntil: null,
        },
      });
      throw error;
    }
  }

  listRuns(tenantId: string, branchId: string, connectionId: string) {
    return this.prisma.integrationSyncRun.findMany({
      where: { tenantId, branchId, connectionId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  private async assertEntitled(tenantId: string, provider: string) {
    const capabilities = ['integrations.connections.max'];
    if (provider === 'nuvem-fiscal') capabilities.push('fiscal.mirror');
    const resolved = await this.entitlements.resolveMany(
      tenantId,
      capabilities,
    );
    const disabled = resolved.find((entry) => !entry.enabled);
    if (disabled) {
      throw new ForbiddenException({
        code: 'COMMERCIAL_CAPABILITY_DISABLED',
        message: `Capability contratual indisponivel: ${disabled.capability}.`,
        capability: disabled.capability,
      });
    }
  }

  private claimWebhook(input: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    adapterVersion: number;
    executionRevision: number;
    webhookSecretRevision: number;
    providerEventId: string;
    bodyHash: string;
  }): Promise<
    | { claimed: false; receiptId: string; inFlight: boolean }
    | { claimed: true; receiptId: string; leaseToken: string }
  > {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.$queryRaw<
        Array<{
          adapterVersion: number;
          executionRevision: number;
          webhookSecretRevision: number;
        }>
      >(Prisma.sql`
        SELECT "adapterVersion", "executionRevision", "webhookSecretRevision"
        FROM "IntegrationConnection"
        WHERE "id" = ${input.connectionId}
          AND "tenantId" = ${input.tenantId}
          AND "branchId" = ${input.branchId}
        FOR UPDATE
      `);
      if (
        current[0]?.adapterVersion !== input.adapterVersion ||
        current[0]?.executionRevision !== input.executionRevision ||
        current[0]?.webhookSecretRevision !== input.webhookSecretRevision
      ) {
        throw new IntegrationAdapterError(
          'INTEGRATION_WEBHOOK_REVISION_MISMATCH',
          'A fonte ou o segredo mudou antes da reivindicacao do evento.',
        );
      }
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`webhook:${input.connectionId}:${input.adapterVersion}:${input.executionRevision}:${input.webhookSecretRevision}:${input.providerEventId}`}, 0)) IS NULL AS "locked"`,
      );
      const existing = await tx.integrationWebhookReceipt.findUnique({
        where: {
          connectionId_adapterVersion_executionRevision_webhookSecretRevision_providerEventId:
            {
              connectionId: input.connectionId,
              adapterVersion: input.adapterVersion,
              executionRevision: input.executionRevision,
              webhookSecretRevision: input.webhookSecretRevision,
              providerEventId: input.providerEventId,
            },
        },
      });
      if (existing && existing.bodyHash !== input.bodyHash) {
        throw new ConflictException({
          code: 'INTEGRATION_WEBHOOK_ID_REUSED',
          message: 'O mesmo event id foi reutilizado com outro conteudo.',
        });
      }
      const now = new Date();
      if (existing?.status === 'PROCESSED') {
        return {
          claimed: false as const,
          receiptId: existing.id,
          inFlight: false,
        };
      }
      if (
        existing?.status === 'PROCESSING' &&
        existing.leaseUntil &&
        existing.leaseUntil > now
      ) {
        return {
          claimed: false as const,
          receiptId: existing.id,
          inFlight: true,
        };
      }
      const leaseToken = randomUUID();
      const leaseUntil = new Date(now.getTime() + 10 * 60_000);
      const receipt = existing
        ? await tx.integrationWebhookReceipt.update({
            where: { id: existing.id },
            data: {
              status: 'PROCESSING',
              errorCode: null,
              leaseToken,
              leaseUntil,
              attempts: { increment: 1 },
            },
          })
        : await tx.integrationWebhookReceipt.create({
            data: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              connectionId: input.connectionId,
              adapterVersion: input.adapterVersion,
              executionRevision: input.executionRevision,
              webhookSecretRevision: input.webhookSecretRevision,
              providerEventId: input.providerEventId,
              bodyHash: input.bodyHash,
              status: 'PROCESSING',
              attempts: 1,
              leaseToken,
              leaseUntil,
            },
          });
      return { claimed: true as const, receiptId: receipt.id, leaseToken };
    });
  }

  private async persistPage(input: {
    connection: {
      id: string;
      tenantId: string;
      branchId: string;
    };
    adapterVersion: number;
    executionRevision: number;
    syncRunId: string | null;
    webhookReceipt?: {
      id: string;
      leaseToken: string;
      adapterVersion: number;
      executionRevision: number;
      webhookSecretRevision: number;
    };
    syncLeaseToken?: string;
    syncLeaseMs?: number;
    stream: string;
    records: CanonicalRecord[];
    nextCursor: string | null;
    watermark?: string | null;
  }) {
    const prepared = input.records.map((record) => prepareRecord(record));
    return this.prisma.$transaction(async (tx) => {
      const committedAt = input.webhookReceipt ? new Date() : null;
      await assertConnectionRevision(
        tx,
        input.connection,
        input.adapterVersion,
        input.executionRevision,
        input.webhookReceipt?.webhookSecretRevision,
      );
      if (input.syncRunId) {
        if (!input.syncLeaseToken) {
          throw new IntegrationAdapterError(
            'INTEGRATION_SYNC_LEASE_REQUIRED',
            'Execucao sem token de lease.',
          );
        }
        await assertRunOwned(tx, input.syncRunId, input.syncLeaseToken);
      }
      const inserted = await tx.integrationExternalRecord.createMany({
        data: prepared.map(({ sanitized, digest }) => ({
          tenantId: input.connection.tenantId,
          branchId: input.connection.branchId,
          connectionId: input.connection.id,
          syncRunId: input.syncRunId,
          sourceStream: input.stream,
          entityType: sanitized.entityType,
          externalId: sanitized.externalId,
          reference: sanitized.reference,
          operation: sanitized.operation,
          adapterVersion: input.adapterVersion,
          executionRevision: input.executionRevision,
          schemaVersion: sanitized.schemaVersion,
          payload: sanitized.payload as Prisma.InputJsonValue,
          checksum: digest,
          sourceUpdatedAt: dateOrNull(sanitized.sourceUpdatedAt),
          committedAt,
        })),
        skipDuplicates: true,
      });

      if (input.webhookReceipt) {
        const fiscalExternalIds = prepared
          .filter(({ sanitized }) => sanitized.entityType === 'FISCAL_DOCUMENT')
          .map(({ sanitized }) => sanitized.externalId);
        const winningFiscal = await winningFiscalRecords(
          tx,
          input.connection,
          input.adapterVersion,
          input.executionRevision,
          fiscalExternalIds,
        );
        await materializeFiscalRecords(
          tx,
          input.connection,
          winningFiscal,
          input.adapterVersion,
          input.executionRevision,
          true,
        );
        await archiveMappingsForWinningDeletes(tx, {
          connection: input.connection,
          adapterVersion: input.adapterVersion,
          executionRevision: input.executionRevision,
          identities: prepared.map(({ sanitized }) => ({
            entityType: sanitized.entityType,
            externalId: sanitized.externalId,
          })),
        });
      }

      if (input.syncRunId && input.syncLeaseToken) {
        const renewed = await tx.integrationSyncRun.updateMany({
          where: {
            id: input.syncRunId,
            status: IntegrationSyncRunStatus.RUNNING,
            leaseToken: input.syncLeaseToken,
          },
          data: {
            received: { increment: prepared.length },
            persisted: { increment: inserted.count },
            deduplicated: { increment: prepared.length - inserted.count },
            cursorAfter: input.nextCursor,
            watermarkAfter: dateOrNull(input.watermark),
            pagesProcessed: { increment: 1 },
            sourceExhausted: input.nextCursor === null,
            leaseUntil: new Date(
              Date.now() + (input.syncLeaseMs ?? DEFAULT_SYNC_LIMITS.leaseMs),
            ),
          },
        });
        if (renewed.count !== 1) {
          throw new IntegrationAdapterError(
            'INTEGRATION_SYNC_FENCED',
            'A sincronizacao perdeu seu lease antes do checkpoint.',
          );
        }
      }
      if (input.webhookReceipt) {
        const completed = await tx.integrationWebhookReceipt.updateMany({
          where: {
            id: input.webhookReceipt.id,
            connectionId: input.connection.id,
            adapterVersion: input.webhookReceipt.adapterVersion,
            executionRevision: input.webhookReceipt.executionRevision,
            webhookSecretRevision: input.webhookReceipt.webhookSecretRevision,
            status: 'PROCESSING',
            leaseToken: input.webhookReceipt.leaseToken,
            leaseUntil: { gt: committedAt ?? new Date() },
          },
          data: {
            status: 'PROCESSED',
            processedAt: committedAt,
            leaseToken: null,
            leaseUntil: null,
          },
        });
        if (completed.count !== 1) {
          throw new IntegrationAdapterError(
            'INTEGRATION_WEBHOOK_FENCED',
            'O lease do webhook expirou antes da conclusao.',
          );
        }
      }
      return { persisted: inserted.count, received: prepared.length };
    });
  }
}

export async function renewRunLease(
  db: Pick<PrismaService, 'integrationSyncRun'>,
  runId: string,
  leaseToken: string,
  leaseMs: number,
) {
  const now = new Date();
  const renewed = await db.integrationSyncRun.updateMany({
    where: {
      id: runId,
      status: IntegrationSyncRunStatus.RUNNING,
      leaseToken,
      leaseUntil: { gt: now },
    },
    data: { leaseUntil: new Date(now.getTime() + leaseMs) },
  });
  if (renewed.count !== 1) {
    throw new IntegrationAdapterError(
      'INTEGRATION_SYNC_FENCED',
      'A sincronizacao perdeu seu lease e nao pode continuar.',
    );
  }
}

export function integrationRetryDelayMs(runId: string, attempt: number) {
  const exponent = Math.max(0, Math.min(8, attempt - 1));
  const base = Math.min(60_000, 2_000 * 2 ** exponent);
  const bucket = Number.parseInt(
    canonicalChecksum(`${runId}:${attempt}`).slice(0, 8),
    16,
  );
  const jitter = 0.75 + (bucket / 0xffffffff) * 0.5;
  return Math.max(1_000, Math.round(base * jitter));
}

function nextIntegrationRetryAt(runId: string, attempt: number) {
  return new Date(Date.now() + integrationRetryDelayMs(runId, attempt));
}

export function resolveSyncLimits(
  config: Prisma.JsonValue,
): IntegrationSyncProcessingLimits {
  const source =
    config && typeof config === 'object' && !Array.isArray(config)
      ? (config as Record<string, unknown>)
      : {};
  const pullTimeoutMs = boundedInteger(
    source.syncPullTimeoutMs,
    DEFAULT_SYNC_LIMITS.pullTimeoutMs,
    5_000,
    60_000,
  );
  const configuredLeaseMs = boundedInteger(
    source.syncLeaseMs,
    DEFAULT_SYNC_LIMITS.leaseMs,
    60_000,
    10 * 60_000,
  );
  return {
    pageSize: boundedInteger(
      source.syncPageSize,
      DEFAULT_SYNC_LIMITS.pageSize,
      1,
      100,
    ),
    maxPages: boundedInteger(
      source.syncMaxPages,
      DEFAULT_SYNC_LIMITS.maxPages,
      1,
      100,
    ),
    maxItems: boundedInteger(
      source.syncMaxItems,
      DEFAULT_SYNC_LIMITS.maxItems,
      1,
      5_000,
    ),
    maxWallClockMs: boundedInteger(
      source.syncMaxWallClockMs,
      DEFAULT_SYNC_LIMITS.maxWallClockMs,
      30_000,
      15 * 60_000,
    ),
    pullTimeoutMs,
    leaseMs: Math.max(configuredLeaseMs, pullTimeoutMs + 30_000),
  };
}

export function parseProviderWebhookRecords(value: unknown): CanonicalRecord[] {
  if (!Array.isArray(value)) {
    throw new IntegrationAdapterError(
      'INTEGRATION_WEBHOOK_RECORDS_INVALID',
      'O parser do webhook retornou um lote invalido.',
    );
  }
  const limits =
    PROVIDER_WEBHOOK_LIMITS_BY_VERSION[
      CURRENT_PROVIDER_WEBHOOK_CONTRACT_VERSION
    ];
  if (value.length > limits.maxRecords) {
    throw new IntegrationAdapterError(
      'INTEGRATION_WEBHOOK_RECORD_LIMIT_EXCEEDED',
      `O webhook v${CURRENT_PROVIDER_WEBHOOK_CONTRACT_VERSION} excedeu o limite de ${limits.maxRecords} registros.`,
    );
  }
  return value.map(parseCanonicalRecord);
}

function boundedInteger(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number,
) {
  return Number.isSafeInteger(value)
    ? Math.min(maximum, Math.max(minimum, Number(value)))
    : fallback;
}

function assertWithinDeadline(deadline: number) {
  if (Date.now() >= deadline) {
    throw new IntegrationAdapterError(
      'INTEGRATION_WALL_CLOCK_GUARD_REACHED',
      'A sincronizacao excedeu o prazo total seguro.',
    );
  }
}

function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  code: string,
  message: string,
) {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new IntegrationAdapterError(code, message, true)),
      timeoutMs,
    );
    timer.unref?.();
  });
  return Promise.race([operation, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function prepareRecord(original: CanonicalRecord) {
  if (
    original.operation === 'DELETE' &&
    dateOrNull(original.sourceUpdatedAt) === null
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_DELETE_TIMESTAMP_REQUIRED',
      'Registros removidos exigem sourceUpdatedAt para ordenacao deterministica.',
    );
  }
  const payload =
    original.entityType === 'FISCAL_DOCUMENT'
      ? sanitizeFiscalPayload(original.payload)
      : { ...original.payload };
  const sanitized: CanonicalRecord = { ...original, payload };
  return { original, sanitized, digest: checksum(sanitized) };
}

async function stageSnapshotTombstones(
  tx: Prisma.TransactionClient,
  input: {
    connection: { id: string; tenantId: string; branchId: string };
    runId: string;
    stream: string;
    adapterVersion: number;
    executionRevision: number;
    entityTypes: readonly CanonicalEntityType[];
    committedAt: Date;
  },
) {
  const entityTypes = input.entityTypes.map(
    (entityType) => Prisma.sql`${entityType}::"IntegrationEntityType"`,
  );
  const missing = await tx.$queryRaw<
    Array<{
      entityType: IntegrationEntityType;
      externalId: string;
      reference: string | null;
      schemaVersion: number;
      sourceUpdatedAt: Date | null;
    }>
  >(Prisma.sql`
    WITH current_records AS (
      SELECT DISTINCT ON (record."entityType", record."externalId")
        record."entityType",
        record."externalId",
        record."reference",
        record."schemaVersion",
        record."operation",
        record."sourceUpdatedAt"
      FROM "IntegrationExternalRecord" AS record
      WHERE record."tenantId" = ${input.connection.tenantId}
        AND record."branchId" = ${input.connection.branchId}
        AND record."connectionId" = ${input.connection.id}
        AND record."adapterVersion" = ${input.adapterVersion}
        AND record."executionRevision" = ${input.executionRevision}
        AND record."committedAt" IS NOT NULL
        AND record."entityType" IN (${Prisma.join(entityTypes)})
      ORDER BY
        record."entityType" ASC,
        record."externalId" ASC,
        ${INTEGRATION_RECORD_WINNER_ORDER_SQL}
    ), seen_in_run AS (
      SELECT DISTINCT record."entityType", record."externalId"
      FROM "IntegrationExternalRecord" AS record
      WHERE record."connectionId" = ${input.connection.id}
        AND record."syncRunId" = ${input.runId}
        AND record."entityType" IN (${Prisma.join(entityTypes)})
    )
    SELECT
      current."entityType",
      current."externalId",
      current."reference",
      current."schemaVersion",
      current."sourceUpdatedAt"
    FROM current_records AS current
    LEFT JOIN seen_in_run AS seen
      ON seen."entityType" = current."entityType"
     AND seen."externalId" = current."externalId"
    WHERE current."operation" = 'UPSERT'::"IntegrationRecordOperation"
      AND seen."externalId" IS NULL
  `);
  if (missing.length === 0) return 0;
  const prepared = missing.map((record) => {
    const priorTime = record.sourceUpdatedAt?.getTime() ?? 0;
    const sourceUpdatedAt = new Date(
      Math.max(input.committedAt.getTime(), priorTime + 1),
    ).toISOString();
    return prepareRecord(
      parseCanonicalRecord({
        entityType: record.entityType,
        externalId: record.externalId,
        reference: record.reference ?? undefined,
        operation: 'DELETE',
        schemaVersion: record.schemaVersion,
        sourceUpdatedAt,
        payload: {
          reason: 'snapshot_absent',
          authoritativeRunId: input.runId,
        },
      }),
    );
  });
  const inserted = await tx.integrationExternalRecord.createMany({
    data: prepared.map(({ sanitized, digest }) => ({
      tenantId: input.connection.tenantId,
      branchId: input.connection.branchId,
      connectionId: input.connection.id,
      syncRunId: input.runId,
      sourceStream: input.stream,
      entityType: sanitized.entityType,
      externalId: sanitized.externalId,
      reference: sanitized.reference,
      operation: sanitized.operation,
      adapterVersion: input.adapterVersion,
      executionRevision: input.executionRevision,
      schemaVersion: sanitized.schemaVersion,
      payload: sanitized.payload as Prisma.InputJsonValue,
      checksum: digest,
      sourceUpdatedAt: dateOrNull(sanitized.sourceUpdatedAt),
      committedAt: null,
    })),
    skipDuplicates: true,
  });
  return inserted.count;
}

type MaterializedFiscalRecord = {
  record: CanonicalRecord;
  checksum: string;
};

async function winningFiscalRecords(
  tx: Prisma.TransactionClient,
  connection: { id: string; tenantId: string; branchId: string },
  adapterVersion: number,
  executionRevision: number,
  values: string[],
): Promise<MaterializedFiscalRecord[]> {
  const externalIds = [...new Set(values)];
  if (externalIds.length === 0) return [];
  const records = await tx.$queryRaw<
    Array<{
      entityType: IntegrationEntityType;
      externalId: string;
      reference: string | null;
      operation: IntegrationRecordOperation;
      schemaVersion: number;
      payload: Prisma.JsonValue;
      checksum: string;
      sourceUpdatedAt: Date | null;
    }>
  >(Prisma.sql`
    SELECT DISTINCT ON (record."entityType", record."externalId")
      record."entityType",
      record."externalId",
      record."reference",
      record."operation",
      record."schemaVersion",
      record."payload",
      record."checksum",
      record."sourceUpdatedAt"
    FROM "IntegrationExternalRecord" AS record
    WHERE record."tenantId" = ${connection.tenantId}
      AND record."branchId" = ${connection.branchId}
      AND record."connectionId" = ${connection.id}
      AND record."adapterVersion" = ${adapterVersion}
      AND record."executionRevision" = ${executionRevision}
      AND record."committedAt" IS NOT NULL
      AND record."entityType" = 'FISCAL_DOCUMENT'::"IntegrationEntityType"
      AND record."externalId" IN (${Prisma.join(externalIds)})
    ORDER BY
      record."entityType" ASC,
      record."externalId" ASC,
      ${INTEGRATION_RECORD_WINNER_ORDER_SQL}
  `);
  return records.map((record) => ({
    record: parseCanonicalRecord({
      entityType: record.entityType,
      externalId: record.externalId,
      reference: record.reference ?? undefined,
      operation:
        record.operation === IntegrationRecordOperation.DELETE
          ? 'DELETE'
          : 'UPSERT',
      schemaVersion: record.schemaVersion,
      payload: record.payload as Record<string, unknown>,
      sourceUpdatedAt: record.sourceUpdatedAt?.toISOString(),
    }),
    checksum: record.checksum,
  }));
}

export async function archiveMappingsForWinningDeletes(
  tx: Prisma.TransactionClient,
  input: {
    connection: { id: string; tenantId: string; branchId: string };
    adapterVersion: number;
    executionRevision: number;
    identities: Array<{
      entityType: CanonicalEntityType | IntegrationEntityType;
      externalId: string;
    }>;
  },
) {
  const identities = [
    ...new Map(
      input.identities.map((identity) => [
        `${identity.entityType}:${identity.externalId}`,
        identity,
      ]),
    ).values(),
  ];
  if (identities.length === 0) return 0;
  const identityFilters = identities.map(
    ({ entityType, externalId }) => Prisma.sql`(
      record."entityType" = ${entityType}::"IntegrationEntityType"
      AND record."externalId" = ${externalId}
    )`,
  );
  return tx.$executeRaw(Prisma.sql`
    WITH winners AS (
      SELECT DISTINCT ON (record."entityType", record."externalId")
        record."entityType",
        record."externalId",
        record."operation",
        record."payload",
        record."committedAt"
      FROM "IntegrationExternalRecord" AS record
      WHERE record."tenantId" = ${input.connection.tenantId}
        AND record."branchId" = ${input.connection.branchId}
        AND record."connectionId" = ${input.connection.id}
        AND record."adapterVersion" = ${input.adapterVersion}
        AND record."executionRevision" = ${input.executionRevision}
        AND record."committedAt" IS NOT NULL
        AND (${Prisma.join(identityFilters, ' OR ')})
      ORDER BY
        record."entityType" ASC,
        record."externalId" ASC,
        ${INTEGRATION_RECORD_WINNER_ORDER_SQL}
    )
    UPDATE "IntegrationMapping" AS mapping
    SET "archivedAt" = winner."committedAt",
        "archivedBy" = NULL,
        "archiveReason" = CASE
          WHEN winner."payload" ->> 'reason' = 'snapshot_absent'
            THEN 'source_snapshot_tombstone'
          ELSE 'source_delete'
        END,
        "updatedAt" = winner."committedAt"
    FROM winners AS winner
    WHERE winner."operation" = 'DELETE'::"IntegrationRecordOperation"
      AND mapping."tenantId" = ${input.connection.tenantId}
      AND mapping."branchId" = ${input.connection.branchId}
      AND mapping."connectionId" = ${input.connection.id}
      AND mapping."executionRevision" = ${input.executionRevision}
      AND mapping."archivedAt" IS NULL
      AND mapping."externalEntityType" = winner."entityType"
      AND mapping."externalId" = winner."externalId"
  `);
}

async function materializeFiscalRecords(
  tx: Prisma.TransactionClient,
  connection: { id: string; tenantId: string; branchId: string },
  records: MaterializedFiscalRecord[],
  adapterVersion: number,
  executionRevision: number,
  authoritativeSnapshot: boolean,
) {
  for (const entry of records) {
    if (entry.record.entityType !== 'FISCAL_DOCUMENT') continue;
    if (entry.record.operation === 'DELETE') {
      await tx.fiscalDocumentMirror.deleteMany({
        where: {
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          connectionId: connection.id,
          externalId: entry.record.externalId,
        },
      });
      continue;
    }
    await upsertFiscalMirror(
      tx,
      connection,
      entry.record,
      entry.checksum,
      adapterVersion,
      executionRevision,
      authoritativeSnapshot,
    );
  }
}

async function upsertFiscalMirror(
  tx: Prisma.TransactionClient,
  connection: { id: string; tenantId: string; branchId: string },
  record: CanonicalRecord,
  sourceChecksum: string,
  adapterVersion: number,
  executionRevision: number,
  authoritativeSnapshot: boolean,
) {
  const payload = record.payload;
  const accessKey =
    typeof payload.accessKey === 'string' ? payload.accessKey : null;
  const accessKeyHash = accessKey
    ? canonicalChecksum(accessKey)
    : nullableString(payload.accessKeyHash);
  const accessKeyMasked = accessKey
    ? maskFiscalAccessKey(accessKey)
    : nullableString(payload.accessKeyMasked);
  const sourceUpdatedAt = dateOrNull(record.sourceUpdatedAt);
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`fiscal:${connection.id}:${record.externalId}`}, 0)) IS NULL AS "locked"`,
  );
  const existing = await tx.fiscalDocumentMirror.findUnique({
    where: {
      connectionId_externalId: {
        connectionId: connection.id,
        externalId: record.externalId,
      },
    },
    select: {
      id: true,
      adapterVersion: true,
      executionRevision: true,
      sourceUpdatedAt: true,
      sourceChecksum: true,
    },
  });
  if (
    existing &&
    !incomingFiscalVersionWins(
      existing.sourceUpdatedAt,
      existing.sourceChecksum,
      sourceUpdatedAt,
      sourceChecksum,
      existing.adapterVersion,
      adapterVersion,
      existing.executionRevision,
      executionRevision,
      authoritativeSnapshot,
    )
  ) {
    return;
  }
  const data = {
    adapterVersion,
    executionRevision,
    reference: record.reference,
    type: fiscalType(payload.type),
    status: fiscalStatus(payload.status),
    environment: stringOr(payload.environment, 'fixture'),
    accessKeyHash,
    accessKeyMasked,
    series: nullableString(payload.series),
    number: nullableString(payload.number),
    totalCents: safeInteger(payload.totalCents),
    issuedAt: dateOrNull(payload.issuedAt),
    cancelledAt: dateOrNull(payload.cancelledAt),
    sourceUpdatedAt,
    sourceChecksum,
    lastSyncedAt: new Date(),
  };
  if (existing) {
    await tx.fiscalDocumentMirror.update({
      where: { id: existing.id },
      data,
    });
  } else {
    await tx.fiscalDocumentMirror.create({
      data: {
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        externalId: record.externalId,
        ...data,
      },
    });
  }
}

export function incomingFiscalVersionWins(
  existingUpdatedAt: Date | null,
  existingChecksum: string,
  incomingUpdatedAt: Date | null,
  incomingChecksum: string,
  existingAdapterVersion = 1,
  incomingAdapterVersion = 1,
  existingExecutionRevision = 1,
  incomingExecutionRevision = 1,
  authoritativeSnapshot = false,
) {
  if (incomingExecutionRevision !== existingExecutionRevision) {
    // The caller holds the connection row and proved that the incoming
    // revision is current. A new source/configuration always replaces the
    // prior projection, including deliberate rollback to an older adapter.
    return true;
  }
  if (incomingAdapterVersion !== existingAdapterVersion) {
    // executeClaimed already proved that the incoming version is the current
    // connection contract. Replacing here also permits a controlled rollback.
    return true;
  }
  if (authoritativeSnapshot) return true;
  const existingTime = existingUpdatedAt?.getTime() ?? 0;
  const incomingTime = incomingUpdatedAt?.getTime() ?? 0;
  if (incomingTime !== existingTime) return incomingTime > existingTime;
  if (!existingUpdatedAt && !incomingUpdatedAt) return true;
  return incomingChecksum > existingChecksum;
}

export async function assertRunOwned(
  tx: Prisma.TransactionClient,
  runId: string,
  leaseToken: string,
) {
  const rows = await tx.$queryRaw<
    Array<{
      status: string;
      leaseToken: string | null;
      leaseUntil: Date | null;
      pagesProcessed: number;
      sourceExhausted: boolean;
      watermarkAfter: Date | null;
    }>
  >(
    Prisma.sql`SELECT "status"::text AS "status", "leaseToken", "leaseUntil", "pagesProcessed", "sourceExhausted", "watermarkAfter" FROM "IntegrationSyncRun" WHERE "id" = ${runId} FOR UPDATE`,
  );
  const run = rows[0];
  if (
    run?.status !== IntegrationSyncRunStatus.RUNNING ||
    run.leaseToken !== leaseToken ||
    !run.leaseUntil ||
    run.leaseUntil <= new Date()
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_SYNC_FENCED',
      'A sincronizacao perdeu seu lease e nao pode mais gravar.',
    );
  }
  return run;
}

async function lockConnectionRow(
  tx: Prisma.TransactionClient,
  connection: { id: string; tenantId: string; branchId: string },
) {
  return tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"
    FROM "IntegrationConnection"
    WHERE "id" = ${connection.id}
      AND "tenantId" = ${connection.tenantId}
      AND "branchId" = ${connection.branchId}
    FOR UPDATE
  `);
}

async function assertConnectionRevision(
  tx: Prisma.TransactionClient,
  connection: { id: string; tenantId: string; branchId: string },
  adapterVersion: number,
  executionRevision: number,
  webhookSecretRevision?: number,
) {
  const rows = await tx.$queryRaw<
    Array<{
      status: string;
      adapterVersion: number;
      executionRevision: number;
      webhookSecretRevision: number;
    }>
  >(
    Prisma.sql`
      SELECT "status"::text AS "status", "adapterVersion", "executionRevision", "webhookSecretRevision"
      FROM "IntegrationConnection"
      WHERE "id" = ${connection.id}
        AND "tenantId" = ${connection.tenantId}
        AND "branchId" = ${connection.branchId}
      FOR UPDATE
    `,
  );
  const current = rows[0];
  if (!current) {
    throw new IntegrationAdapterError(
      'INTEGRATION_CONNECTION_NOT_FOUND',
      'A conexao deixou de existir antes da persistencia.',
    );
  }
  assertConnectionActiveForExecution(
    current.status as IntegrationConnectionStatus,
  );
  if (
    current.adapterVersion !== adapterVersion ||
    current.executionRevision !== executionRevision
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_CONNECTION_REVISION_MISMATCH',
      'A versao, configuracao ou credencial mudou durante a execucao.',
    );
  }
  if (
    webhookSecretRevision !== undefined &&
    current.webhookSecretRevision !== webhookSecretRevision
  ) {
    throw new IntegrationAdapterError(
      'INTEGRATION_WEBHOOK_REVISION_MISMATCH',
      'O segredo do webhook mudou durante o processamento.',
    );
  }
}

function isConnectionActive(status: IntegrationConnectionStatus) {
  return (
    status === IntegrationConnectionStatus.ACTIVE ||
    status === IntegrationConnectionStatus.DEGRADED
  );
}

function assertConnectionActiveForRequest(status: IntegrationConnectionStatus) {
  if (!isConnectionActive(status)) {
    throw new ConflictException({
      code: 'INTEGRATION_CONNECTION_INACTIVE',
      message: 'A integracao precisa estar ativa antes desta operacao.',
    });
  }
}

function assertConnectionActiveForExecution(
  status: IntegrationConnectionStatus,
) {
  if (!isConnectionActive(status)) {
    throw new IntegrationAdapterError(
      'INTEGRATION_CONNECTION_INACTIVE',
      'A conexao foi pausada, desconectada ou ainda nao foi ativada.',
    );
  }
}

function fiscalType(value: unknown) {
  return value === 'NFE' ? FiscalDocumentType.NFE : FiscalDocumentType.NFCE;
}

function fiscalStatus(value: unknown) {
  return Object.values(FiscalDocumentStatus).includes(
    value as FiscalDocumentStatus,
  )
    ? (value as FiscalDocumentStatus)
    : FiscalDocumentStatus.UNKNOWN;
}

function checksum(value: unknown) {
  return canonicalChecksum(value);
}

function normalizeStream(value: string) {
  const stream = value.trim();
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(stream)) {
    throw new BadRequestException('Stream de integracao invalido.');
  }
  return stream;
}

function assertAdapterStream(adapter: IntegrationAdapter, stream: string) {
  adapterStreamContract(adapter, stream);
}

function adapterStreamContract(adapter: IntegrationAdapter, stream: string) {
  const contract = adapter.streamContracts.find(
    (candidate) => candidate.stream === stream,
  );
  if (contract) return contract;
  throw new BadRequestException({
    code: 'INTEGRATION_STREAM_UNSUPPORTED',
    message: `Stream ${stream} nao suportado por ${adapter.provider}.`,
    supportedStreams: [...adapter.streams],
  });
}

function normalizeReplayReason(value: string) {
  const reason = value.trim();
  if (reason.length < 12 || reason.length > 500) {
    throw new BadRequestException(
      'Informe uma justificativa de replay entre 12 e 500 caracteres.',
    );
  }
  return reason;
}

function safeErrorMessage(error: unknown) {
  const message =
    error instanceof Error ? error.message : 'Falha inesperada na integracao.';
  return message.slice(0, 500);
}

function dateOrNull(value: unknown) {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function nullableString(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function stringOr(value: unknown, fallback: string) {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function safeInteger(value: unknown) {
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : null;
}
