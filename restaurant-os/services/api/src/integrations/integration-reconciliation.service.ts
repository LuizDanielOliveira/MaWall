import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  FiscalDocumentStatus,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationRecordOperation,
  IntegrationReconciliationStatus,
  Prisma,
  type IntegrationReconciliationIssue,
} from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { formatMoney } from '@restaurant-os/money-core';
import { PrismaService } from '../database/prisma.service';
import { readBranchRegionalization } from '../settings/branch-regionalization';
import {
  descendingDateIdWhere,
  type PreparedCursorRequest,
} from '../common/pagination/cursor-page';
import { productNameKey } from './channel-order-materializer';
import { AdapterRegistryService } from './adapter-registry.service';
import type { IntegrationAdapter } from './contracts/integration-adapter';
import {
  canonicalChecksum,
  fiscalProjectionChecksum,
  fiscalProjectionFromExternal,
  fiscalProjectionFromMirror,
} from './fiscal-projection';
import { INTEGRATION_RECORD_WINNER_ORDER_SQL } from './integration-record-winner';

export const INTEGRATION_RECONCILIATION_TARGET = 0.95;

/**
 * O adapter tem ALGUM stream de baseline que a avaliacao completa consiga ler?
 *
 * E exatamente a condicao do 409 de `currentRecords` ("O adapter nao declarou
 * streams de baseline reconciliaveis."): os streams do manifesto de baseline
 * sao `adapter.baselineStreams`, e a elegibilidade e o filtro de
 * `streamContracts` por eles. Falso aqui equivale a elegibilidade vazia la.
 *
 * Um adapter DELTA (o iFood, com `baselineStreams` vazio) responde falso, e
 * isso NAO autoriza fingir baseline: `reconcile()` continua recusando. Serve
 * para que uma acao que nao depende de baseline — resolver a pendencia de
 * mapeamento que nasceu de um pedido — nao herde essa recusa.
 */
export function hasReconcilableBaseline(
  adapter: Pick<IntegrationAdapter, 'baselineStreams' | 'streamContracts'>,
) {
  return adapter.streamContracts.some(({ stream }) =>
    adapter.baselineStreams.includes(stream),
  );
}

/**
 * Uma pendencia a materializar, com o `issueType` aberto.
 *
 * Aberto de proposito: a coluna `issueType` de `IntegrationReconciliationIssue`
 * e `String` no schema, e desde 27/08/2026 ha um SEGUNDO produtor de pendencias
 * (`catalog-reconciliation.service.ts`, o espelho do cardapio) que grava tipos
 * proprios na mesma tabela. Fechar o tipo aqui obrigaria o outro produtor a
 * duplicar as ~60 linhas de SQL do upsert — que e exatamente o erro que esta
 * casa ja pagou duas vezes.
 *
 * Quem tem uniao FECHADA continua sendo cada produtor (ver
 * `ReconciliationFinding` logo abaixo): a lista de tipos e o que permite
 * resolver so o proprio conjunto quando ele converge.
 */
export type ReconciliationIssueWrite = {
  issueType: string;
  severity: 'WARNING' | 'CRITICAL';
  entityType: IntegrationEntityType;
  externalId: string;
  localEntityType?: string;
  localEntityId?: string;
  expected?: Prisma.InputJsonValue;
  actual?: Prisma.InputJsonValue;
};

/** Escopo de uma rodada de pendencias. A revisao entra na chave unica. */
export type ReconciliationIssueScope = {
  tenantId: string;
  branchId: string;
  connectionId: string;
  executionRevision: number;
};

type ReconciliationFinding = ReconciliationIssueWrite & {
  issueType:
    | 'MAPPING_MISSING'
    | 'LOCAL_TARGET_MISSING'
    | 'FISCAL_MIRROR_MISSING'
    | 'FISCAL_MIRROR_DRIFT'
    | 'FISCAL_STATUS_UNSUPPORTED'
    | 'LOCAL_VALUE_DRIFT'
    | 'ADAPTER_VERSION_DRIFT';
};

type CurrentExternalRecord = {
  entityType: IntegrationEntityType;
  externalId: string;
  reference: string | null;
  operation: IntegrationRecordOperation;
  adapterVersion: number;
  executionRevision: number;
  payload: Prisma.JsonValue;
  checksum: string;
  sourceUpdatedAt: Date | null;
  ingestedAt: Date;
};

const RECONCILIATION_ISSUE_TYPES: ReconciliationFinding['issueType'][] = [
  'MAPPING_MISSING',
  'LOCAL_TARGET_MISSING',
  'FISCAL_MIRROR_MISSING',
  'FISCAL_MIRROR_DRIFT',
  'FISCAL_STATUS_UNSUPPORTED',
  'LOCAL_VALUE_DRIFT',
  'ADAPTER_VERSION_DRIFT',
];

const LOCAL_ENTITY_TYPE: Partial<Record<IntegrationEntityType, string>> = {
  [IntegrationEntityType.PRODUCT]: 'Product',
  [IntegrationEntityType.ORDER]: 'Order',
  [IntegrationEntityType.ORDER_ITEM]: 'OrderItem',
  [IntegrationEntityType.PAYMENT]: 'ExternalPaymentRecord',
};

@Injectable()
export class IntegrationReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AdapterRegistryService,
  ) {}

  reconcile(
    tenantId: string,
    branchId: string,
    connectionId: string,
    existingTx?: Prisma.TransactionClient,
  ) {
    const operation = async (tx: Prisma.TransactionClient) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-reconciliation:${connectionId}`}, 0)) IS NULL AS "locked"`,
      );
      const connection = await tx.integrationConnection.findFirst({
        where: { id: connectionId, tenantId, branchId },
        select: {
          id: true,
          provider: true,
          adapterVersion: true,
          executionRevision: true,
          reconciliationRevision: true,
        },
      });
      if (!connection) {
        throw new BadRequestException('Integracao nao encontrada.');
      }
      const adapter = this.registry.get(
        connection.provider,
        connection.adapterVersion,
      );

      const baselineRuns = await tx.integrationSyncRun.findMany({
        where: {
          tenantId,
          branchId,
          connectionId,
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          status: 'SUCCEEDED',
          sourceExhausted: true,
          pagesProcessed: { gt: 0 },
          finishedAt: { not: null },
          stream: { in: [...adapter.baselineStreams] },
          OR: [{ replayFromStart: true }, { cursorBefore: null }],
        },
        orderBy: [
          { stream: 'asc' },
          { finishedAt: 'desc' },
          { createdAt: 'desc' },
        ],
        select: { id: true, stream: true, finishedAt: true },
      });
      const baselineByStream = new Map<
        string,
        { id: string; finishedAt: Date | null }
      >();
      for (const run of baselineRuns) {
        if (!baselineByStream.has(run.stream)) {
          baselineByStream.set(run.stream, run);
        }
      }
      const baselineManifest = adapter.baselineStreams.map((stream) => {
        const run = baselineByStream.get(stream);
        return {
          stream,
          runId: run?.id ?? null,
          finishedAt: run?.finishedAt?.toISOString() ?? null,
        };
      });
      const baselineComplete = baselineManifest.every(
        ({ runId, finishedAt }) => runId !== null && finishedAt !== null,
      );
      const baselineRunId = baselineManifest[0]?.runId ?? null;

      const [records, mappings, fiscalMirrors, sourceClock] = await Promise.all(
        [
          currentRecords(
            tx,
            tenantId,
            branchId,
            connectionId,
            connection.adapterVersion,
            connection.executionRevision,
            adapter.streamContracts,
            baselineManifest,
          ),
          tx.integrationMapping.findMany({
            where: {
              tenantId,
              branchId,
              connectionId,
              executionRevision: connection.executionRevision,
              archivedAt: null,
            },
            select: {
              externalEntityType: true,
              externalId: true,
              localEntityType: true,
              localEntityId: true,
            },
          }),
          tx.fiscalDocumentMirror.findMany({
            where: {
              tenantId,
              branchId,
              connectionId,
              adapterVersion: connection.adapterVersion,
              executionRevision: connection.executionRevision,
            },
            select: {
              externalId: true,
              adapterVersion: true,
              executionRevision: true,
              reference: true,
              type: true,
              status: true,
              environment: true,
              accessKeyHash: true,
              accessKeyMasked: true,
              series: true,
              number: true,
              totalCents: true,
              issuedAt: true,
              cancelledAt: true,
              sourceUpdatedAt: true,
              sourceChecksum: true,
            },
          }),
          tx.integrationExternalRecord.aggregate({
            where: {
              tenantId,
              branchId,
              connectionId,
              adapterVersion: connection.adapterVersion,
              executionRevision: connection.executionRevision,
              committedAt: { not: null },
            },
            _max: { ingestedAt: true },
          }),
        ],
      );

      const activeRecords = records.filter(
        (record) => record.operation === IntegrationRecordOperation.UPSERT,
      );
      const mappingByIdentity = new Map(
        mappings.map((mapping) => [
          `${mapping.externalEntityType}:${mapping.externalId}`,
          mapping,
        ]),
      );
      const localTargets = await loadLocalTargets(
        tx,
        tenantId,
        branchId,
        mappings,
      );
      const fiscalByExternalId = new Map(
        fiscalMirrors.map((entry) => [entry.externalId, entry]),
      );
      const findings: ReconciliationFinding[] = [];
      let reconciled = 0;
      let mappedCount = 0;
      let fiscalTotal = 0;
      let fiscalReconciled = 0;

      for (const record of activeRecords) {
        const isFiscal =
          record.entityType === IntegrationEntityType.FISCAL_DOCUMENT;
        if (isFiscal) fiscalTotal += 1;

        if (record.adapterVersion !== connection.adapterVersion) {
          findings.push({
            issueType: 'ADAPTER_VERSION_DRIFT',
            severity: 'CRITICAL',
            entityType: record.entityType,
            externalId: record.externalId,
            expected: { adapterVersion: connection.adapterVersion },
            actual: { adapterVersion: record.adapterVersion },
          });
          continue;
        }

        if (isFiscal) {
          const expectedProjection = fiscalProjectionFromExternal(record);
          if (expectedProjection.status === FiscalDocumentStatus.UNKNOWN) {
            findings.push({
              issueType: 'FISCAL_STATUS_UNSUPPORTED',
              severity: 'CRITICAL',
              entityType: record.entityType,
              externalId: record.externalId,
              expected: { status: 'SUPPORTED_FISCAL_STATUS' },
              actual: { status: expectedProjection.status },
            });
            continue;
          }
          const mirror = fiscalByExternalId.get(record.externalId);
          if (!mirror) {
            findings.push({
              issueType: 'FISCAL_MIRROR_MISSING',
              severity: 'CRITICAL',
              entityType: record.entityType,
              externalId: record.externalId,
              expected: { sourceChecksum: record.checksum },
              actual: { mirror: null },
            });
            continue;
          }
          const expectedProjectionChecksum =
            fiscalProjectionChecksum(expectedProjection);
          const actualProjection = fiscalProjectionChecksum(
            fiscalProjectionFromMirror(mirror),
          );
          if (
            mirror.adapterVersion !== connection.adapterVersion ||
            mirror.executionRevision !== connection.executionRevision ||
            mirror.sourceChecksum !== record.checksum ||
            actualProjection !== expectedProjectionChecksum
          ) {
            findings.push({
              issueType: 'FISCAL_MIRROR_DRIFT',
              severity: 'CRITICAL',
              entityType: record.entityType,
              externalId: record.externalId,
              expected: {
                sourceChecksum: record.checksum,
                projectionChecksum: expectedProjectionChecksum,
              },
              actual: {
                adapterVersion: mirror.adapterVersion,
                executionRevision: mirror.executionRevision,
                sourceChecksum: mirror.sourceChecksum,
                projectionChecksum: actualProjection,
              },
            });
            continue;
          }
          reconciled += 1;
          fiscalReconciled += 1;
          continue;
        }

        const expectedLocalType = LOCAL_ENTITY_TYPE[record.entityType];
        const mapping = mappingByIdentity.get(
          `${record.entityType}:${record.externalId}`,
        );
        if (!mapping || !expectedLocalType) {
          findings.push({
            issueType: 'MAPPING_MISSING',
            severity: 'WARNING',
            entityType: record.entityType,
            externalId: record.externalId,
            expected: expectedLocalType
              ? {
                  localEntityType: expectedLocalType,
                  sourceChecksum: record.checksum,
                }
              : undefined,
          });
          continue;
        }
        const targetKey = `${mapping.localEntityType}:${mapping.localEntityId}`;
        const localTarget = localTargets.get(targetKey);
        if (mapping.localEntityType !== expectedLocalType || !localTarget) {
          findings.push({
            issueType: 'LOCAL_TARGET_MISSING',
            severity: 'CRITICAL',
            entityType: record.entityType,
            externalId: record.externalId,
            localEntityType: mapping.localEntityType,
            localEntityId: mapping.localEntityId,
            expected: {
              localEntityType: expectedLocalType,
              scoped: true,
              sourceChecksum: record.checksum,
            },
            actual: {
              localEntityType: mapping.localEntityType,
              localEntityId: mapping.localEntityId,
              existsInTenantBranch: false,
            },
          });
          continue;
        }
        mappedCount += 1;
        const comparison = comparableLocalProjection(record, localTarget);
        if (
          canonicalChecksum(comparison.expected) !==
          canonicalChecksum(comparison.actual)
        ) {
          findings.push({
            issueType: 'LOCAL_VALUE_DRIFT',
            severity: 'CRITICAL',
            entityType: record.entityType,
            externalId: record.externalId,
            localEntityType: mapping.localEntityType,
            localEntityId: mapping.localEntityId,
            expected: comparison.expected,
            actual: comparison.actual,
          });
          continue;
        }
        reconciled += 1;
      }

      await resolvePreviousFindings(
        tx,
        tenantId,
        branchId,
        connectionId,
        connection.executionRevision,
      );
      await upsertFindings(
        tx,
        tenantId,
        branchId,
        connectionId,
        connection.executionRevision,
        findings,
      );

      const totalExternalIdentities = activeRecords.length;
      const coverage = ratio(reconciled, totalExternalIdentities);
      const fiscalCoverage = ratio(fiscalReconciled, fiscalTotal);
      const sampleSufficient = totalExternalIdentities > 0;
      const fiscalSampleSufficient = fiscalTotal > 0;
      const overallPassed =
        baselineComplete &&
        sampleSufficient &&
        coverage >= INTEGRATION_RECONCILIATION_TARGET;
      const fiscalPassed =
        !fiscalSampleSufficient ||
        fiscalCoverage >= INTEGRATION_RECONCILIATION_TARGET;
      const gatePassed = overallPassed && fiscalPassed;
      const missing = findings.filter((entry) =>
        [
          'MAPPING_MISSING',
          'LOCAL_TARGET_MISSING',
          'FISCAL_MIRROR_MISSING',
        ].includes(entry.issueType),
      ).length;
      const drifted = findings.filter((entry) =>
        [
          'FISCAL_MIRROR_DRIFT',
          'FISCAL_STATUS_UNSUPPORTED',
          'LOCAL_VALUE_DRIFT',
          'ADAPTER_VERSION_DRIFT',
        ].includes(entry.issueType),
      ).length;
      const sourceFingerprint = canonicalChecksum(
        activeRecords.map((record) => ({
          entityType: record.entityType,
          externalId: record.externalId,
          adapterVersion: record.adapterVersion,
          executionRevision: record.executionRevision,
          checksum: record.checksum,
        })),
      );
      const sourceMaxIngestedAt = sourceClock._max.ingestedAt;
      const assessment = await tx.integrationReconciliationAssessment.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          adapterVersion: connection.adapterVersion,
          executionRevision: connection.executionRevision,
          observedReconciliationRevision: connection.reconciliationRevision,
          baselineRunId,
          baselineComplete,
          baselineManifest,
          totalExternalIdentities,
          reconciled,
          missing,
          drifted,
          coverageBasisPoints: basisPoints(coverage),
          fiscalTotal,
          fiscalReconciled,
          fiscalCoverageBasisPoints: basisPoints(fiscalCoverage),
          sampleSufficient,
          fiscalSampleSufficient,
          gatePassed,
          sourceFingerprint,
          sourceMaxIngestedAt,
        },
      });

      return {
        assessmentId: assessment.id,
        evaluatedAt: assessment.evaluatedAt,
        totalExternalIdentities,
        reconciled,
        mapped: mappedCount,
        missing,
        drifted,
        coverage,
        targetCoverage: INTEGRATION_RECONCILIATION_TARGET,
        sampleSufficient,
        baselineRunId,
        baselineComplete,
        baselineManifest,
        fiscalTotal,
        fiscalReconciled,
        fiscalCoverage,
        fiscalSampleSufficient,
        fiscalGatePassed: fiscalPassed,
        gatePassed,
        adapterVersion: connection.adapterVersion,
        executionRevision: connection.executionRevision,
        sourceFingerprint,
      };
    };
    if (existingTx) return operation(existingTx);
    return this.prisma.$transaction(operation, {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      maxWait: 5_000,
      timeout: 30_000,
    });
  }

  async mappingTargets(
    tenantId: string,
    branchId: string,
    entityTypeValue: string,
    searchValue = '',
  ) {
    const entityType = parseMappableEntityType(entityTypeValue);
    const localEntityType = LOCAL_ENTITY_TYPE[entityType];
    if (!localEntityType) {
      throw new BadRequestException('Entidade nao oferece mapeamento local.');
    }
    const search = searchValue.trim();
    if (search.length > 80) {
      throw new BadRequestException('Busca de destino muito longa.');
    }
    const contains = search
      ? { contains: search, mode: 'insensitive' as const }
      : undefined;

    if (entityType === IntegrationEntityType.PRODUCT) {
      const rows = await this.prisma.product.findMany({
        where: {
          tenantId,
          branchId,
          ...(contains
            ? { OR: [{ id: contains }, { name: contains }, { sku: contains }] }
            : {}),
        },
        select: { id: true, name: true, sku: true, isActive: true },
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
        take: 25,
      });
      return rows.map((row) => ({
        id: row.id,
        localEntityType,
        label: row.name,
        description: `${row.sku || 'sem SKU'} · ${row.isActive ? 'ativo' : 'inativo'}`,
      }));
    }
    if (entityType === IntegrationEntityType.ORDER) {
      const [regionalization, rows] = await Promise.all([
        readBranchRegionalization(this.prisma, { tenantId, branchId }),
        this.prisma.order.findMany({
          where: {
            tenantId,
            branchId,
            ...(contains
              ? {
                  OR: [
                    { id: contains },
                    { code: contains },
                    { customerName: contains },
                  ],
                }
              : {}),
          },
          select: {
            id: true,
            code: true,
            customerName: true,
            status: true,
            totalCents: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 25,
        }),
      ]);
      return rows.map((row) => ({
        id: row.id,
        localEntityType,
        label: row.code || `Pedido ${row.id.slice(0, 8)}`,
        description: `${row.customerName || 'sem cliente'} · ${row.status} · ${formatMoney(row.totalCents, regionalization)}`,
      }));
    }
    if (entityType === IntegrationEntityType.ORDER_ITEM) {
      const rows = await this.prisma.orderItem.findMany({
        where: {
          tenantId,
          branchId,
          ...(contains
            ? {
                OR: [
                  { id: contains },
                  { product: { name: contains } },
                  { order: { code: contains } },
                ],
              }
            : {}),
        },
        select: {
          id: true,
          quantity: true,
          status: true,
          product: { select: { name: true } },
          order: { select: { code: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
      });
      return rows.map((row) => ({
        id: row.id,
        localEntityType,
        label: `${row.product.name} × ${row.quantity}`,
        description: `${row.order.code || 'pedido sem código'} · ${row.status}`,
      }));
    }
    const [regionalization, rows] = await Promise.all([
      readBranchRegionalization(this.prisma, { tenantId, branchId }),
      this.prisma.externalPaymentRecord.findMany({
        where: {
          tenantId,
          branchId,
          ...(contains ? { OR: [{ id: contains }, { note: contains }] } : {}),
        },
        select: {
          id: true,
          method: true,
          amountCents: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    ]);
    return rows.map((row) => ({
      id: row.id,
      localEntityType,
      label: `${row.method} · ${formatMoney(row.amountCents, regionalization)}`,
      description: row.createdAt.toISOString(),
    }));
  }

  mappingSuggestions(tenantId: string, branchId: string, connectionId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const connection = await tx.integrationConnection.findFirst({
          where: { id: connectionId, tenantId, branchId },
          select: { executionRevision: true },
        });
        if (!connection) {
          throw new BadRequestException('Integracao nao encontrada.');
        }
        return buildMappingSuggestions(tx, {
          tenantId,
          branchId,
          connectionId,
          executionRevision: connection.executionRevision,
        });
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  async applyMappingSuggestions(input: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    publicId: string;
    suggestionIds: string[];
    confirm: string;
    actorId: string;
    reason: string;
  }) {
    if (input.confirm !== input.publicId) {
      throw new BadRequestException(
        'Confirme o identificador publico da conexao antes do lote.',
      );
    }
    const reason = normalizeMappingReason(input.reason);
    const suggestionIds = [...new Set(input.suggestionIds)];
    if (
      suggestionIds.length === 0 ||
      suggestionIds.length > 200 ||
      suggestionIds.some((id) => !/^[a-f0-9]{64}$/.test(id))
    ) {
      throw new BadRequestException(
        'Selecione entre 1 e 200 sugestoes atuais.',
      );
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-reconciliation:${input.connectionId}`}, 0)) IS NULL AS "locked"`,
          );
          const connections = await tx.$queryRaw<
            Array<{
              publicId: string;
              status: IntegrationConnectionStatus;
              executionRevision: number;
            }>
          >(Prisma.sql`
          SELECT "publicId", "status", "executionRevision"
          FROM "IntegrationConnection"
          WHERE "id" = ${input.connectionId}
            AND "tenantId" = ${input.tenantId}
            AND "branchId" = ${input.branchId}
          FOR UPDATE
        `);
          const connection = connections[0];
          if (!connection) {
            throw new BadRequestException('Integracao nao encontrada.');
          }
          if (connection.publicId !== input.publicId) {
            throw new ConflictException({
              code: 'INTEGRATION_MAPPING_CONFIRMATION_MISMATCH',
              message: 'A conexao mudou; confirme novamente o lote.',
            });
          }
          if (connection.status === IntegrationConnectionStatus.DISCONNECTED) {
            throw new ConflictException({
              code: 'INTEGRATION_CONNECTION_TERMINAL',
              message: 'Uma conexao desconectada nao aceita novos mapeamentos.',
            });
          }
          const suggestions = await buildMappingSuggestions(tx, {
            tenantId: input.tenantId,
            branchId: input.branchId,
            connectionId: input.connectionId,
            executionRevision: connection.executionRevision,
          });
          const currentById = new Map(
            suggestions.map((suggestion) => [suggestion.id, suggestion]),
          );
          const selected = suggestionIds.map((id) => currentById.get(id));
          if (selected.some((entry) => !entry)) {
            throw new ConflictException({
              code: 'INTEGRATION_MAPPING_SUGGESTION_STALE',
              message:
                'A fonte, a pendencia ou o destino mudou; revise as sugestoes.',
            });
          }
          const current = selected as MappingSuggestion[];
          const resolvedAt = new Date();
          const mappingRows = JSON.stringify(
            current.map((suggestion) => ({
              id: randomUUID(),
              externalEntityType: suggestion.entityType,
              externalId: suggestion.externalId,
              localEntityType: suggestion.localEntityType,
              localEntityId: suggestion.localEntityId,
              confidence: suggestion.confidence,
              metadata: {
                strategy: suggestion.strategy,
                suggestionId: suggestion.id,
                sourceChecksum: suggestion.sourceChecksum,
                targetChecksum: suggestion.targetChecksum,
              },
            })),
          );
          const mapped = await tx.$executeRaw(Prisma.sql`
          WITH scope AS (
            SELECT
              ${input.tenantId}::text AS "tenantId",
              ${input.branchId}::text AS "branchId",
              ${input.connectionId}::text AS "connectionId"
          )
          INSERT INTO "IntegrationMapping" AS existing (
            "id", "tenantId", "branchId", "connectionId", "executionRevision",
            "externalEntityType", "externalId", "localEntityType", "localEntityId",
            "confidence", "metadata", "createdBy", "updatedAt"
          )
          SELECT
            item."id", scope."tenantId", scope."branchId", scope."connectionId",
            ${connection.executionRevision},
            item."externalEntityType"::"IntegrationEntityType", item."externalId",
            item."localEntityType", item."localEntityId", item."confidence",
            item."metadata", ${input.actorId}, ${resolvedAt}
          FROM jsonb_to_recordset(${mappingRows}::jsonb) AS item(
            "id" text,
            "externalEntityType" text,
            "externalId" text,
            "localEntityType" text,
            "localEntityId" text,
            "confidence" numeric,
            "metadata" jsonb
          )
          CROSS JOIN scope
          WHERE scope."tenantId" = ${input.tenantId}
            AND scope."branchId" = ${input.branchId}
            AND scope."connectionId" = ${input.connectionId}
          ON CONFLICT (
            "connectionId", "executionRevision", "externalEntityType", "externalId"
          ) WHERE "archivedAt" IS NULL
          DO UPDATE SET
            "localEntityType" = EXCLUDED."localEntityType",
            "localEntityId" = EXCLUDED."localEntityId",
            "confidence" = EXCLUDED."confidence",
            "metadata" = EXCLUDED."metadata",
            "createdBy" = EXCLUDED."createdBy",
            "updatedAt" = EXCLUDED."updatedAt"
          WHERE existing."tenantId" = EXCLUDED."tenantId"
            AND existing."branchId" = EXCLUDED."branchId"
            AND existing."connectionId" = EXCLUDED."connectionId"
        `);
          if (mapped !== current.length) {
            throw new ConflictException({
              code: 'INTEGRATION_MAPPING_SCOPE_CONFLICT',
              message:
                'Um mapeamento existente pertence a outro escopo; revise a conexao.',
            });
          }
          const resolved = await tx.integrationReconciliationIssue.updateMany({
            where: {
              id: { in: current.map(({ issueId }) => issueId) },
              tenantId: input.tenantId,
              branchId: input.branchId,
              connectionId: input.connectionId,
              executionRevision: connection.executionRevision,
              status: { in: ['OPEN', 'ACKNOWLEDGED'] },
            },
            data: {
              status: IntegrationReconciliationStatus.RESOLVED,
              resolvedAt,
              resolvedBy: input.actorId,
              resolutionNote: reason,
            },
          });
          if (resolved.count !== current.length) {
            throw new ConflictException({
              code: 'INTEGRATION_MAPPING_SUGGESTION_STALE',
              message:
                'Uma pendencia mudou durante o lote; revise as sugestoes.',
            });
          }
          await tx.auditLog.create({
            data: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              userId: input.actorId,
              action: 'integration.mapping.bulk_resolved',
              entity: 'IntegrationConnection',
              entityId: input.connectionId,
              after: {
                applied: current.length,
                suggestionIds,
                executionRevision: connection.executionRevision,
              },
              metadata: { reason },
            },
          });
          const assessment = await this.reconcile(
            input.tenantId,
            input.branchId,
            input.connectionId,
            tx,
          );
          return { applied: current.length, assessment };
        },
        {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          maxWait: 5_000,
          timeout: 30_000,
        },
      );
    } catch (error) {
      if (isUniqueConstraintConflict(error)) {
        throw new ConflictException({
          code: 'INTEGRATION_MAPPING_TARGET_ALREADY_USED',
          message:
            'Um destino local foi vinculado por outra operacao; revise o lote.',
        });
      }
      if (isSerializableConflict(error)) {
        throw new ConflictException({
          code: 'INTEGRATION_MAPPING_SUGGESTION_STALE',
          message: 'Os dados mudaram durante o lote; revise as sugestoes.',
        });
      }
      throw error;
    }
  }

  async mapIssue(input: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    issueId: string;
    localEntityId: string;
    confirm: string;
    actorId: string;
    reason: string;
  }) {
    const reason = normalizeMappingReason(input.reason);
    const localEntityId = input.localEntityId.trim();
    if (!localEntityId || localEntityId.length > 191) {
      throw new BadRequestException('Destino local invalido.');
    }
    let outcome;
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`integration-mapping:${input.connectionId}:${input.issueId}`}, 0)) IS NULL AS "locked"`,
        );
        const connections = await tx.$queryRaw<
          Array<{
            executionRevision: number;
            provider: string;
            adapterVersion: number;
          }>
        >(Prisma.sql`
          SELECT "executionRevision", "provider", "adapterVersion"
          FROM "IntegrationConnection"
          WHERE "id" = ${input.connectionId}
            AND "tenantId" = ${input.tenantId}
            AND "branchId" = ${input.branchId}
          FOR UPDATE
        `);
        const current = connections[0];
        if (!current) {
          throw new BadRequestException('Integracao nao encontrada.');
        }
        // A avaliacao completa so roda se o adapter tiver baseline
        // reconciliavel. A pendencia pode ter nascido de um PEDIDO
        // (`raiseProductMappingIssues`), e um adapter DELTA como o do iFood
        // nao tem baseline: `reconcile()` lancava 409 depois das escritas e,
        // na transacao do kernel HTTP de idempotencia, o rollback levava
        // junto o vinculo, a resolucao e a auditoria (homologacao, 11/09/2026).
        // O adapter e lido ANTES de qualquer escrita para que um provider
        // indisponivel tambem nao grave nada.
        const evaluate = hasReconcilableBaseline(
          this.registry.get(current.provider, current.adapterVersion),
        );
        const issue = await tx.integrationReconciliationIssue.findFirst({
          where: {
            id: input.issueId,
            tenantId: input.tenantId,
            branchId: input.branchId,
            connectionId: input.connectionId,
            executionRevision: current.executionRevision,
            // `CATALOG_PARTNER_ONLY_ITEM` entrou nesta lista em 27/08/2026,
            // junto com o espelho de conferencia do cardapio: a pendencia dele
            // e literalmente "existe um item la sem produto daqui", que e a
            // MESMA pergunta de `MAPPING_MISSING` e se resolve pela mesma acao
            // — apontar o produto local. Sem esta linha, a unica pendencia
            // acionavel do novo produtor nasceria sem botao.
            issueType: {
              in: [
                'MAPPING_MISSING',
                'LOCAL_TARGET_MISSING',
                'CATALOG_PARTNER_ONLY_ITEM',
              ],
            },
            status: { in: ['OPEN', 'ACKNOWLEDGED'] },
          },
        });
        if (!issue?.entityType || !issue.externalId) {
          throw new BadRequestException(
            'Pendencia de mapeamento nao encontrada ou ja resolvida.',
          );
        }
        if (input.confirm !== issue.externalId) {
          throw new BadRequestException(
            'Confirme o identificador externo antes de mapear.',
          );
        }
        const localEntityType = LOCAL_ENTITY_TYPE[issue.entityType];
        if (!localEntityType) {
          throw new BadRequestException('Tipo de mapeamento nao suportado.');
        }
        if (
          !(await localTargetExists(
            tx,
            input.tenantId,
            input.branchId,
            localEntityType,
            localEntityId,
          ))
        ) {
          throw new BadRequestException(
            'Destino nao existe nesta filial e tenant.',
          );
        }
        // Segunda forma de achar ESTE vinculo: pelo nome do item no parceiro.
        //
        // Sem isso, num parceiro que sorteia o codigo do item a cada pedido
        // (o sandbox do iFood faz exatamente isso), o operador mapeia, o
        // pedido seguinte chega com codigo novo e a pendencia reabre — sempre.
        //
        // So vale para PRODUTO: casar pedido ou pagamento por nome nao faz
        // sentido, e um nome repetido viraria vinculo errado.
        const productName =
          issue.entityType === IntegrationEntityType.PRODUCT
            ? productNameFromIssue(issue)
            : null;
        const nameKey = productName ? productNameKey(productName) : null;

        const before = await tx.integrationMapping.findFirst({
          where: {
            connectionId: input.connectionId,
            executionRevision: current.executionRevision,
            externalEntityType: issue.entityType,
            externalId: issue.externalId,
            archivedAt: null,
          },
        });
        const saved = before
          ? await tx.integrationMapping.update({
              where: { id: before.id },
              data: {
                localEntityType,
                localEntityId,
                createdBy: input.actorId,
                ...(nameKey ? { externalNameKey: nameKey } : {}),
              },
            })
          : await tx.integrationMapping.create({
              data: {
                tenantId: input.tenantId,
                branchId: input.branchId,
                connectionId: input.connectionId,
                executionRevision: current.executionRevision,
                externalEntityType: issue.entityType,
                externalId: issue.externalId,
                localEntityType,
                localEntityId,
                createdBy: input.actorId,
                externalNameKey: nameKey,
              },
            });
        await tx.integrationReconciliationIssue.update({
          where: { id: issue.id },
          data: {
            status: IntegrationReconciliationStatus.RESOLVED,
            resolvedAt: new Date(),
            resolvedBy: input.actorId,
            resolutionNote: reason,
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            userId: input.actorId,
            action: 'integration.mapping.resolved',
            entity: 'IntegrationMapping',
            entityId: saved.id,
            before: before
              ? {
                  localEntityType: before.localEntityType,
                  localEntityId: before.localEntityId,
                }
              : Prisma.JsonNull,
            after: { localEntityType, localEntityId },
            metadata: {
              issueId: issue.id,
              externalEntityType: issue.entityType,
              externalId: issue.externalId,
              executionRevision: current.executionRevision,
              reason,
            },
          },
        });
        return { mapping: saved, evaluate };
      });
    } catch (error) {
      if (prismaErrorCode(error) === 'P2002') {
        throw new ConflictException({
          code: 'INTEGRATION_MAPPING_TARGET_ALREADY_USED',
          message: 'O destino local ja esta vinculado a outra identidade.',
        });
      }
      throw error;
    }
    // Sem baseline reconciliavel nao ha avaliacao completa a devolver — e
    // `reconcile()` continua recusando com 409, de proposito: um adapter DELTA
    // nao pode afirmar completude. O vinculo vale sozinho; o materializador
    // casa o item pelo nome no proximo pedido.
    const assessment = outcome.evaluate
      ? await this.reconcile(input.tenantId, input.branchId, input.connectionId)
      : null;
    return { mapping: outcome.mapping, assessment };
  }

  listIssues(tenantId: string, branchId: string, connectionId: string) {
    return this.prisma.$queryRaw<IntegrationReconciliationIssue[]>(Prisma.sql`
      SELECT issue.*
      FROM "IntegrationReconciliationIssue" AS issue
      INNER JOIN "IntegrationConnection" AS connection
        ON connection."id" = issue."connectionId"
       AND connection."tenantId" = issue."tenantId"
       AND connection."branchId" = issue."branchId"
       AND connection."executionRevision" = issue."executionRevision"
      WHERE issue."tenantId" = ${tenantId}
        AND issue."branchId" = ${branchId}
        AND issue."connectionId" = ${connectionId}
      ORDER BY
        CASE issue."status"
          WHEN 'OPEN'::"IntegrationReconciliationStatus" THEN 0
          WHEN 'ACKNOWLEDGED'::"IntegrationReconciliationStatus" THEN 1
          WHEN 'IGNORED'::"IntegrationReconciliationStatus" THEN 2
          ELSE 3
        END,
        CASE issue."severity"
          WHEN 'CRITICAL' THEN 0
          WHEN 'WARNING' THEN 1
          ELSE 2
        END,
        issue."lastSeenAt" DESC
      LIMIT 200
    `);
  }

  listIssuesPage(
    tenantId: string,
    branchId: string,
    connectionId: string,
    executionRevision: number,
    request: PreparedCursorRequest,
  ) {
    return this.prisma.integrationReconciliationIssue.findMany({
      where: {
        tenantId,
        branchId,
        connectionId,
        executionRevision,
        ...descendingDateIdWhere('createdAt', request),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: request.limit + 1,
    });
  }
}

type MappingSuggestion = {
  id: string;
  issueId: string;
  entityType: IntegrationEntityType;
  externalId: string;
  localEntityType: 'Product' | 'Order';
  localEntityId: string;
  label: string;
  strategy: 'EXACT_SKU' | 'EXACT_ORDER_CODE';
  confidence: number;
  sourceChecksum: string;
  targetChecksum: string;
};

async function buildMappingSuggestions(
  tx: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    branchId: string;
    connectionId: string;
    executionRevision: number;
  },
): Promise<MappingSuggestion[]> {
  const candidates = await tx.$queryRaw<
    Array<{
      issueId: string;
      entityType: IntegrationEntityType;
      externalId: string;
      reference: string | null;
      payload: Prisma.JsonValue;
      checksum: string;
    }>
  >(Prisma.sql`
    WITH latest AS (
      SELECT DISTINCT ON (record."entityType", record."externalId")
        record."entityType",
        record."externalId",
        record."reference",
        record."operation",
        record."payload",
        record."checksum"
      FROM "IntegrationExternalRecord" AS record
      WHERE record."tenantId" = ${scope.tenantId}
        AND record."branchId" = ${scope.branchId}
        AND record."connectionId" = ${scope.connectionId}
        AND record."executionRevision" = ${scope.executionRevision}
        AND record."committedAt" IS NOT NULL
      ORDER BY
        record."entityType" ASC,
        record."externalId" ASC,
        ${INTEGRATION_RECORD_WINNER_ORDER_SQL}
    )
    SELECT
      issue."id" AS "issueId",
      issue."entityType",
      issue."externalId",
      latest."reference",
      latest."payload",
      latest."checksum"
    FROM "IntegrationReconciliationIssue" AS issue
    INNER JOIN latest
      ON latest."entityType" = issue."entityType"
     AND latest."externalId" = issue."externalId"
     AND latest."operation" = 'UPSERT'::"IntegrationRecordOperation"
     AND latest."checksum" = (issue."expected" ->> 'sourceChecksum')
    WHERE issue."tenantId" = ${scope.tenantId}
      AND issue."branchId" = ${scope.branchId}
      AND issue."connectionId" = ${scope.connectionId}
      AND issue."executionRevision" = ${scope.executionRevision}
      AND issue."issueType" IN ('MAPPING_MISSING', 'LOCAL_TARGET_MISSING')
      AND issue."status" IN (
        'OPEN'::"IntegrationReconciliationStatus",
        'ACKNOWLEDGED'::"IntegrationReconciliationStatus"
      )
      AND issue."entityType" IN (
        'PRODUCT'::"IntegrationEntityType",
        'ORDER'::"IntegrationEntityType"
      )
    ORDER BY issue."firstSeenAt" ASC, issue."id" ASC
    LIMIT 200
  `);
  const productKeys = new Set<string>();
  const orderKeys = new Set<string>();
  const keyed = candidates.map((candidate) => {
    const payload = candidate.payload as Record<string, unknown>;
    const value =
      candidate.entityType === IntegrationEntityType.PRODUCT
        ? (exactKey(payload.sku) ?? exactKey(candidate.reference))
        : (exactKey(candidate.reference) ?? exactKey(payload.reference));
    if (value) {
      if (candidate.entityType === IntegrationEntityType.PRODUCT) {
        productKeys.add(value);
      } else {
        orderKeys.add(value);
      }
    }
    return { ...candidate, value };
  });
  const [products, orders, activeMappings] = await Promise.all([
    productKeys.size === 0
      ? Promise.resolve([])
      : tx.product.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            sku: { in: [...productKeys] },
          },
          select: { id: true, sku: true, name: true, updatedAt: true },
        }),
    orderKeys.size === 0
      ? Promise.resolve([])
      : tx.order.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            code: { in: [...orderKeys] },
          },
          select: { id: true, code: true, updatedAt: true },
        }),
    tx.integrationMapping.findMany({
      where: {
        connectionId: scope.connectionId,
        executionRevision: scope.executionRevision,
        archivedAt: null,
      },
      select: {
        externalEntityType: true,
        externalId: true,
        localEntityType: true,
        localEntityId: true,
      },
    }),
  ]);
  const productsBySku = groupByExactKey(products, (entry) => entry.sku);
  const ordersByCode = groupByExactKey(orders, (entry) => entry.code);
  const occupied = new Map(
    activeMappings.map((mapping) => [
      `${mapping.localEntityType}:${mapping.localEntityId}`,
      `${mapping.externalEntityType}:${mapping.externalId}`,
    ]),
  );
  const externalKeyCount = new Map<string, number>();
  for (const candidate of keyed) {
    if (!candidate.value) continue;
    const key = `${candidate.entityType}:${candidate.value}`;
    externalKeyCount.set(key, (externalKeyCount.get(key) ?? 0) + 1);
  }
  const suggestions: MappingSuggestion[] = [];
  for (const candidate of keyed) {
    if (!candidate.value) continue;
    if (
      externalKeyCount.get(`${candidate.entityType}:${candidate.value}`) !== 1
    ) {
      continue;
    }
    const isProduct = candidate.entityType === IntegrationEntityType.PRODUCT;
    const matches = isProduct
      ? (productsBySku.get(candidate.value) ?? [])
      : (ordersByCode.get(candidate.value) ?? []);
    if (matches.length !== 1) continue;
    const target = matches[0];
    const localEntityType = isProduct ? 'Product' : 'Order';
    const occupiedBy = occupied.get(`${localEntityType}:${target.id}`);
    const externalIdentity = `${candidate.entityType}:${candidate.externalId}`;
    if (occupiedBy && occupiedBy !== externalIdentity) continue;
    const strategy = isProduct ? 'EXACT_SKU' : 'EXACT_ORDER_CODE';
    const targetChecksum = canonicalChecksum({
      localEntityType,
      localEntityId: target.id,
      exactKey: candidate.value,
      updatedAt: target.updatedAt.toISOString(),
    });
    const id = canonicalChecksum({
      connectionId: scope.connectionId,
      executionRevision: scope.executionRevision,
      issueId: candidate.issueId,
      externalIdentity,
      localEntityType,
      localEntityId: target.id,
      strategy,
      sourceChecksum: candidate.checksum,
      targetChecksum,
    });
    suggestions.push({
      id,
      issueId: candidate.issueId,
      entityType: candidate.entityType,
      externalId: candidate.externalId,
      localEntityType,
      localEntityId: target.id,
      label: isProduct
        ? `${'name' in target ? target.name : candidate.value} (${candidate.value})`
        : `Pedido ${candidate.value}`,
      strategy,
      confidence: 1,
      sourceChecksum: candidate.checksum,
      targetChecksum,
    });
    occupied.set(`${localEntityType}:${target.id}`, externalIdentity);
  }
  return suggestions;
}

function groupByExactKey<T>(values: T[], select: (value: T) => string | null) {
  const grouped = new Map<string, T[]>();
  for (const value of values) {
    const key = exactKey(select(value));
    if (!key) continue;
    grouped.set(key, [...(grouped.get(key) ?? []), value]);
  }
  return grouped;
}

function exactKey(value: unknown) {
  return typeof value === 'string' && value.trim() === value && value
    ? value
    : null;
}

function currentRecords(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  connectionId: string,
  adapterVersion: number,
  executionRevision: number,
  streamContracts: IntegrationAdapter['streamContracts'],
  baselineManifest: Array<{
    stream: string;
    runId: string | null;
    finishedAt: string | null;
  }>,
) {
  const eligibility = streamContracts
    .filter(({ stream }) =>
      baselineManifest.some((entry) => entry.stream === stream),
    )
    .map((contract) => {
      const baseline = baselineManifest.find(
        (entry) => entry.stream === contract.stream,
      );
      const entityTypes = contract.entityTypes.map(
        (entityType) => Prisma.sql`${entityType}::"IntegrationEntityType"`,
      );
      if (baseline?.runId && baseline.finishedAt) {
        return Prisma.sql`(
          record."entityType" IN (${Prisma.join(entityTypes)})
          AND TRUE = ANY(ARRAY[
            record."syncRunId" = ${baseline.runId},
            record."committedAt" > ${new Date(baseline.finishedAt)}
          ])
        )`;
      }
      return Prisma.sql`record."entityType" IN (${Prisma.join(entityTypes)})`;
    });
  if (eligibility.length === 0) {
    throw new ConflictException(
      'O adapter nao declarou streams de baseline reconciliaveis.',
    );
  }
  return tx.$queryRaw<CurrentExternalRecord[]>(Prisma.sql`
    SELECT DISTINCT ON (record."entityType", record."externalId")
      record."entityType",
      record."externalId",
      record."reference",
      record."operation",
      record."adapterVersion",
      record."executionRevision",
      record."payload",
      record."checksum",
      record."sourceUpdatedAt",
      record."ingestedAt"
    FROM "IntegrationExternalRecord" AS record
    WHERE record."tenantId" = ${tenantId}
      AND record."branchId" = ${branchId}
      AND record."connectionId" = ${connectionId}
      AND record."adapterVersion" = ${adapterVersion}
      AND record."executionRevision" = ${executionRevision}
      AND record."committedAt" IS NOT NULL
      AND TRUE = ANY(ARRAY[${Prisma.join(eligibility, ', ')}])
    ORDER BY
      record."entityType" ASC,
      record."externalId" ASC,
      ${INTEGRATION_RECORD_WINNER_ORDER_SQL}
  `);
}

type LocalTargetProjection = Record<string, unknown>;

async function loadLocalTargets(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  mappings: Array<{
    externalEntityType: IntegrationEntityType;
    externalId: string;
    localEntityType: string;
    localEntityId: string;
  }>,
) {
  const externalByLocal = new Map(
    mappings.map((mapping) => [
      `${mapping.localEntityType}:${mapping.localEntityId}`,
      {
        entityType: mapping.externalEntityType,
        externalId: mapping.externalId,
      },
    ]),
  );
  const relatedExternalId = (
    localEntityType: string,
    localEntityId: string | null,
    expectedEntityType: IntegrationEntityType,
  ) => {
    if (!localEntityId) return null;
    const identity = externalByLocal.get(`${localEntityType}:${localEntityId}`);
    return identity?.entityType === expectedEntityType
      ? identity.externalId
      : null;
  };
  const ids = (type: string) => [
    ...new Set(
      mappings
        .filter((mapping) => mapping.localEntityType === type)
        .map((mapping) => mapping.localEntityId),
    ),
  ];
  const productIds = ids('Product');
  const orderIds = ids('Order');
  const orderItemIds = ids('OrderItem');
  const paymentIds = ids('ExternalPaymentRecord');
  const [products, orders, orderItems, payments] = await Promise.all([
    productIds.length === 0
      ? Promise.resolve([])
      : tx.product.findMany({
          where: { tenantId, branchId, id: { in: productIds } },
          select: {
            id: true,
            name: true,
            sku: true,
            priceCents: true,
            costCents: true,
            isActive: true,
          },
        }),
    orderIds.length === 0
      ? Promise.resolve([])
      : tx.order.findMany({
          where: { tenantId, branchId, id: { in: orderIds } },
          select: {
            id: true,
            code: true,
            status: true,
            channel: true,
            subtotalCents: true,
            totalCents: true,
          },
        }),
    orderItemIds.length === 0
      ? Promise.resolve([])
      : tx.orderItem.findMany({
          where: { tenantId, branchId, id: { in: orderItemIds } },
          select: {
            id: true,
            orderId: true,
            productId: true,
            quantity: true,
            unitPriceCents: true,
          },
        }),
    paymentIds.length === 0
      ? Promise.resolve([])
      : tx.externalPaymentRecord.findMany({
          where: { tenantId, branchId, id: { in: paymentIds } },
          select: {
            id: true,
            method: true,
            amountCents: true,
            ignoredAt: true,
            createdAt: true,
            bill: { select: { orderId: true } },
          },
        }),
  ]);
  return new Map<string, LocalTargetProjection>([
    ...products.map(
      (entry) =>
        [
          `Product:${entry.id}`,
          {
            name: entry.name,
            sku: entry.sku,
            priceCents: entry.priceCents,
            costCents: entry.costCents,
            active: entry.isActive,
          },
        ] as const,
    ),
    ...orders.map(
      (entry) =>
        [
          `Order:${entry.id}`,
          {
            reference: entry.code,
            status: entry.status,
            channel: entry.channel,
            subtotalCents: entry.subtotalCents,
            totalCents: entry.totalCents,
          },
        ] as const,
    ),
    ...orderItems.map(
      (entry) =>
        [
          `OrderItem:${entry.id}`,
          {
            orderExternalId: relatedExternalId(
              'Order',
              entry.orderId,
              IntegrationEntityType.ORDER,
            ),
            productExternalId: relatedExternalId(
              'Product',
              entry.productId,
              IntegrationEntityType.PRODUCT,
            ),
            quantity: entry.quantity,
            unitPriceCents: entry.unitPriceCents,
            totalCents: entry.quantity * entry.unitPriceCents,
          },
        ] as const,
    ),
    ...payments.map(
      (entry) =>
        [
          `ExternalPaymentRecord:${entry.id}`,
          {
            orderExternalId: relatedExternalId(
              'Order',
              entry.bill.orderId,
              IntegrationEntityType.ORDER,
            ),
            fiscalDocumentExternalId: null,
            method: entry.method,
            status: entry.ignoredAt ? 'IGNORED' : 'PAID',
            amountCents: entry.amountCents,
            paidAt: entry.createdAt.toISOString(),
          },
        ] as const,
    ),
  ]);
}

function comparableLocalProjection(
  record: CurrentExternalRecord,
  local: LocalTargetProjection,
): {
  expected: Prisma.InputJsonObject;
  actual: Prisma.InputJsonObject;
} {
  const payload = record.payload as Record<string, unknown>;
  const expected: Record<string, Prisma.InputJsonValue> = {};
  const actual: Record<string, Prisma.InputJsonValue> = {};
  const compare = (key: string, value: unknown) => {
    if (value === undefined) return;
    expected[key] = value as Prisma.InputJsonValue;
    actual[key] = (local[key] ?? null) as Prisma.InputJsonValue;
  };

  if (record.entityType === IntegrationEntityType.PRODUCT) {
    compare('name', payload.name);
    compare('sku', payload.sku);
    compare('priceCents', payload.priceCents);
    compare('costCents', payload.costCents);
    compare('active', payload.active);
  } else if (record.entityType === IntegrationEntityType.ORDER) {
    compare('reference', record.reference ?? payload.reference);
    compare('status', payload.status);
    compare('channel', payload.channel);
    compare('subtotalCents', payload.subtotalCents);
    compare('totalCents', payload.totalCents);
  } else if (record.entityType === IntegrationEntityType.ORDER_ITEM) {
    compare('orderExternalId', payload.orderExternalId);
    compare('productExternalId', payload.productExternalId);
    compare('quantity', payload.quantity);
    compare('unitPriceCents', payload.unitPriceCents);
    compare('totalCents', payload.totalCents);
  } else if (record.entityType === IntegrationEntityType.PAYMENT) {
    compare('orderExternalId', payload.orderExternalId);
    compare('fiscalDocumentExternalId', payload.fiscalDocumentExternalId);
    compare('method', payload.method);
    compare('status', payload.status);
    compare('amountCents', payload.amountCents);
    compare('paidAt', payload.paidAt);
  }

  return {
    expected,
    actual,
  };
}

function resolvePreviousFindings(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  connectionId: string,
  executionRevision: number,
) {
  return resolveOpenReconciliationIssues(
    tx,
    { tenantId, branchId, connectionId, executionRevision },
    RECONCILIATION_ISSUE_TYPES,
    'A identidade voltou a reconciliar com a fonte canônica.',
  );
}

/**
 * Fecha as pendencias ABERTAS de um conjunto de tipos, antes de reabrir as que
 * continuam valendo.
 *
 * O par resolver-entao-reinserir e o que faz "convergiu -> resolvida" acontecer
 * sem ninguem escrever essa regra: o `ON CONFLICT` de
 * `upsertReconciliationIssues` devolve para OPEN exatamente o que a rodada
 * reencontrou, e o que sumiu fica RESOLVED.
 *
 * `issueTypes` NAO e enfeite: sem ele, o espelho do cardapio fecharia as
 * pendencias de pedido e fiscal a cada hora — elas voltariam so na proxima
 * rodada da conciliacao de pedidos, e no meio-tempo a tela diria que esta tudo
 * certo.
 */
export function resolveOpenReconciliationIssues(
  tx: Prisma.TransactionClient,
  scope: ReconciliationIssueScope,
  issueTypes: readonly string[],
  resolutionNote: string,
) {
  return tx.integrationReconciliationIssue.updateMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      connectionId: scope.connectionId,
      executionRevision: scope.executionRevision,
      issueType: { in: [...issueTypes] },
      status: { in: ['OPEN', 'ACKNOWLEDGED'] },
    },
    data: {
      status: IntegrationReconciliationStatus.RESOLVED,
      resolvedAt: new Date(),
      resolutionNote,
    },
  });
}

async function upsertFindings(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  connectionId: string,
  executionRevision: number,
  findings: ReconciliationFinding[],
) {
  await upsertReconciliationIssues(
    tx,
    { tenantId, branchId, connectionId, executionRevision },
    findings,
    RECONCILIATION_ISSUE_KEY_PREFIX,
  );
}

/**
 * Prefixo da chave de dedupe das pendencias de PEDIDO e FISCAL.
 *
 * Existe como constante desde que ha um segundo produtor: a chave unica e
 * `(connectionId, executionRevision, issueKey)`, entao dois produtores com o
 * mesmo prefixo colidiriam num item que aparece nos dois — e o ultimo a gravar
 * sobrescreveria a pendencia do outro em silencio.
 */
export const RECONCILIATION_ISSUE_KEY_PREFIX = 'reconciliation';

/**
 * Materializa pendencias numa unica ida ao banco.
 *
 * Um `INSERT ... SELECT jsonb_to_recordset` e nao N upserts: o cardapio de um
 * parceiro tem centenas de itens, e N idas seriam N round-trips segurando a
 * transacao. O `CROSS JOIN scope` com o `WHERE` redundante e o que impede a
 * linha de nascer em outro tenant caso o `id` colida.
 */
export async function upsertReconciliationIssues(
  tx: Prisma.TransactionClient,
  scope: ReconciliationIssueScope,
  findings: ReconciliationIssueWrite[],
  keyPrefix: string,
) {
  const { tenantId, branchId, connectionId, executionRevision } = scope;
  if (findings.length === 0) return;
  const rows = findings.map((finding) => ({
    id: randomUUID(),
    issueKey: reconciliationIssueKey(finding, keyPrefix),
    issueType: finding.issueType,
    severity: finding.severity,
    entityType: finding.entityType,
    externalId: finding.externalId,
    localEntityType: finding.localEntityType ?? null,
    localEntityId: finding.localEntityId ?? null,
    expected: finding.expected ?? null,
    actual: finding.actual ?? null,
  }));
  const serialized = JSON.stringify(rows);
  const materialized = await tx.$executeRaw(Prisma.sql`
    WITH scope AS (
      SELECT
        ${tenantId}::text AS "tenantId",
        ${branchId}::text AS "branchId",
        ${connectionId}::text AS "connectionId"
    )
    INSERT INTO "IntegrationReconciliationIssue" AS existing (
      "id", "tenantId", "branchId", "connectionId", "executionRevision", "issueKey",
      "issueType", "severity", "entityType", "externalId",
      "localEntityType", "localEntityId", "expected", "actual", "updatedAt"
    )
    SELECT
      item."id", scope."tenantId", scope."branchId", scope."connectionId",
      ${executionRevision}, item."issueKey",
      item."issueType", item."severity",
      item."entityType"::"IntegrationEntityType", item."externalId",
      item."localEntityType", item."localEntityId", item."expected", item."actual", NOW()
    FROM jsonb_to_recordset(${serialized}::jsonb) AS item(
      "id" text,
      "issueKey" text,
      "issueType" text,
      "severity" text,
      "entityType" text,
      "externalId" text,
      "localEntityType" text,
      "localEntityId" text,
      "expected" jsonb,
      "actual" jsonb
    )
    CROSS JOIN scope
    WHERE scope."tenantId" = ${tenantId}
      AND scope."branchId" = ${branchId}
      AND scope."connectionId" = ${connectionId}
    ON CONFLICT ("connectionId", "executionRevision", "issueKey") DO UPDATE SET
      "issueType" = EXCLUDED."issueType",
      "severity" = EXCLUDED."severity",
      "entityType" = EXCLUDED."entityType",
      "externalId" = EXCLUDED."externalId",
      "localEntityType" = EXCLUDED."localEntityType",
      "localEntityId" = EXCLUDED."localEntityId",
      "expected" = EXCLUDED."expected",
      "actual" = EXCLUDED."actual",
      "status" = 'OPEN'::"IntegrationReconciliationStatus",
      "lastSeenAt" = NOW(),
      "resolvedAt" = NULL,
      "resolutionNote" = NULL,
      "resolvedBy" = NULL,
      "updatedAt" = NOW()
    WHERE existing."tenantId" = EXCLUDED."tenantId"
      AND existing."branchId" = EXCLUDED."branchId"
      AND existing."connectionId" = EXCLUDED."connectionId"
  `);
  if (materialized !== findings.length) {
    throw new ConflictException(
      'Uma pendencia de reconciliacao existente pertence a outro escopo.',
    );
  }
}

function reconciliationIssueKey(
  finding: ReconciliationIssueWrite,
  keyPrefix: string,
) {
  const identity = `${finding.issueType}:${finding.entityType}:${finding.externalId}`;
  return `${keyPrefix}:${createHash('sha256').update(identity).digest('hex')}`;
}

function ratio(numerator: number, denominator: number) {
  return denominator === 0 ? 0 : numerator / denominator;
}

function basisPoints(value: number) {
  return Math.min(10_000, Math.max(0, Math.round(value * 10_000)));
}

function parseMappableEntityType(value: string) {
  const normalized = value.trim().toUpperCase();
  if (
    normalized !== IntegrationEntityType.PRODUCT &&
    normalized !== IntegrationEntityType.ORDER &&
    normalized !== IntegrationEntityType.ORDER_ITEM &&
    normalized !== IntegrationEntityType.PAYMENT
  ) {
    throw new BadRequestException('Tipo de entidade local invalido.');
  }
  return normalized as IntegrationEntityType;
}

function localTargetExists(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  localEntityType: string,
  id: string,
) {
  if (localEntityType === 'Product') {
    return tx.product
      .findFirst({ where: { id, tenantId, branchId }, select: { id: true } })
      .then(Boolean);
  }
  if (localEntityType === 'Order') {
    return tx.order
      .findFirst({ where: { id, tenantId, branchId }, select: { id: true } })
      .then(Boolean);
  }
  if (localEntityType === 'OrderItem') {
    return tx.orderItem
      .findFirst({ where: { id, tenantId, branchId }, select: { id: true } })
      .then(Boolean);
  }
  if (localEntityType === 'ExternalPaymentRecord') {
    return tx.externalPaymentRecord
      .findFirst({ where: { id, tenantId, branchId }, select: { id: true } })
      .then(Boolean);
  }
  return Promise.resolve(false);
}

function normalizeMappingReason(value: string) {
  const reason = value.trim();
  if (reason.length < 12 || reason.length > 500) {
    throw new BadRequestException(
      'Informe uma justificativa de mapeamento entre 12 e 500 caracteres.',
    );
  }
  return reason;
}

function isUniqueConstraintConflict(error: unknown) {
  return (
    prismaErrorCode(error) === 'P2002' ||
    prismaErrorCode(error) === '23505' ||
    postgresErrorCode(error) === '23505'
  );
}

function isSerializableConflict(error: unknown) {
  return (
    prismaErrorCode(error) === 'P2034' ||
    prismaErrorCode(error) === '40001' ||
    postgresErrorCode(error) === '40001'
  );
}

function prismaErrorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error
    ? String(error.code)
    : null;
}

function postgresErrorCode(error: unknown) {
  if (!error || typeof error !== 'object' || !('meta' in error)) return null;
  const meta = error.meta;
  return meta && typeof meta === 'object' && 'code' in meta
    ? String(meta.code)
    : null;
}

/**
 * Nome do produto guardado na evidencia da pendencia.
 *
 * `expected` e JSON livre: le defensivamente porque uma pendencia antiga pode
 * nao ter o campo, e nesse caso o vinculo por nome simplesmente nao acontece.
 */
function productNameFromIssue(issue: { expected: unknown }): string | null {
  const expected = issue.expected;
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) {
    return null;
  }
  const name = (expected as Record<string, unknown>).productName;
  return typeof name === 'string' && name.trim() ? name.trim() : null;
}
