import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  IntegrationConnection,
  Prisma,
  ProviderCommandJournal,
  ProviderCommandStatus,
} from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  CATALOG_MUTATION_COMMAND_TYPES,
  isCatalogMutationCommand,
} from './catalog-command-batch';
import type { ResolveCatalogCommandDto } from './catalog-command-resolution.dto';
import { cancelUnsentPublicationChildren } from './catalog-publication-journal-state';

const PAGE_SIZE = 50;
type CommandViewRow = Pick<
  ProviderCommandJournal,
  | 'id'
  | 'type'
  | 'externalId'
  | 'merchantRef'
  | 'executionRevision'
  | 'updatedAt'
  | 'createdAt'
  | 'lastError'
  | 'providerRef'
  | 'payload'
>;

@Injectable()
export class CatalogCommandResolutionService {
  constructor(private readonly prisma: PrismaService) {}

  async list(user: JwtPayload, publicId: string, page = 1) {
    const branchId = branch(user);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10_000)
      throw new BadRequestException('Pagina invalida.');
    const connection = await this.prisma.integrationConnection.findFirst({
      where: { tenantId: user.tenantId, branchId, publicId, provider: 'ifood' },
    });
    if (!connection) throw new NotFoundException('Conexao nao encontrada.');
    const merchantRef = merchant(connection.config);
    if (!merchantRef) throw stale();
    // Missing uncertainty metadata is intentionally treated as uncertain.
    // Old revisions remain visible for the SAME merchant: rotating credentials
    // cannot establish the finality of a previously submitted request.
    const rows = await this.prisma.$queryRaw<CommandViewRow[]>(Prisma.sql`
      SELECT "id", "type", "externalId", "merchantRef", "executionRevision",
        "updatedAt", "createdAt", "lastError", "providerRef", "payload"
      FROM "ProviderCommandJournal"
      WHERE "tenantId"=${user.tenantId} AND "branchId"=${branchId}
        AND "connectionId"=${connection.id} AND "merchantRef"=${merchantRef}
        AND "status"='FAILED'
        AND "type"::text IN (${Prisma.join(CATALOG_MUTATION_COMMAND_TYPES)})
        AND ("payload"->'catalogUncertainty') IS DISTINCT FROM 'false'::jsonb
      ORDER BY "sequence" ASC, "id" ASC
      LIMIT ${PAGE_SIZE + 1} OFFSET ${(page - 1) * PAGE_SIZE}
    `);
    return {
      executionRevision: connection.executionRevision,
      page,
      hasMore: rows.length > PAGE_SIZE,
      items: rows.slice(0, PAGE_SIZE).map((row) => ({
        id: row.id,
        type: row.type,
        externalId: row.externalId,
        merchantRef: row.merchantRef,
        executionRevision: row.executionRevision,
        updatedAt: row.updatedAt.toISOString(),
        createdAt: row.createdAt.toISOString(),
        lastError: row.lastError,
        providerRef: row.providerRef,
      })),
    };
  }

  async resolve(
    user: JwtPayload,
    publicId: string,
    commandId: string,
    input: ResolveCatalogCommandDto,
  ) {
    const branchId = branch(user);
    const reason = input.reason.trim();
    const evidence = input.evidence.trim();
    if (
      input.confirm !== commandId ||
      input.finalityConfirmed !== true ||
      !['APPLIED', 'NOT_APPLIED'].includes(input.outcome) ||
      reason.length < 12 ||
      reason.length > 500 ||
      evidence.length < 20 ||
      evidence.length > 2_000
    )
      throw new BadRequestException(
        'Confirme o comando, a conclusao definitiva no parceiro, a evidencia e o motivo.',
      );
    return this.prisma.$transaction(
      async (tx) => {
        // Same connection lock as the worker claim/settlement. The HTTP receipt,
        // disposition, reconciliation issue and audit all commit together.
        const connections = await tx.$queryRaw<
          IntegrationConnection[]
        >(Prisma.sql`
        SELECT * FROM "IntegrationConnection"
        WHERE "tenantId"=${user.tenantId} AND "branchId"=${branchId}
          AND "publicId"=${publicId} AND "provider"='ifood' FOR UPDATE
      `);
        const connection = connections[0];
        if (!connection) throw new NotFoundException('Conexao nao encontrada.');
        if (
          connection.executionRevision !== input.expectedExecutionRevision ||
          merchant(connection.config) !== input.merchantRef
        )
          throw stale();
        const command = await tx.providerCommandJournal.findFirst({
          where: {
            tenantId: user.tenantId,
            branchId,
            connectionId: connection.id,
            id: commandId,
          },
        });
        if (!command) throw new NotFoundException('Comando nao encontrado.');
        const payload = object(command.payload);
        if (
          !isCatalogMutationCommand(command.type) ||
          command.status !== ProviderCommandStatus.FAILED ||
          payload.catalogUncertainty === false ||
          command.merchantRef !== input.merchantRef ||
          command.executionRevision !== input.expectedCommandRevision ||
          command.updatedAt.toISOString() !== input.expectedUpdatedAt
        )
          throw stale();
        const resolvedAt = new Date();
        const disposition = {
          outcome: input.outcome,
          evidence,
          reason,
          actorId: user.sub,
          finalityConfirmed: true,
          resolvedAt: resolvedAt.toISOString(),
          connectionRevision: connection.executionRevision,
        };
        const changed = await tx.providerCommandJournal.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            connectionId: connection.id,
            id: command.id,
            status: ProviderCommandStatus.FAILED,
            merchantRef: input.merchantRef,
            executionRevision: input.expectedCommandRevision,
            updatedAt: command.updatedAt,
          },
          data: {
            status: ProviderCommandStatus.ABANDONED,
            abandonReason: reason,
            nextAttemptAt: null,
            payload: {
              ...payload,
              catalogUncertainty: false,
              manualDisposition: disposition,
            },
          },
        });
        if (changed.count !== 1) throw stale();
        // A refused metadata publication cannot release its dependent price or
        // availability writes. The decision and cancellation commit together.
        const cancelledUnsentChildren =
          input.outcome === 'NOT_APPLIED'
            ? await cancelUnsentPublicationChildren(
                tx,
                command,
                'PUBLICATION_NOT_APPLIED_BY_OPERATOR',
                resolvedAt,
              )
            : 0;
        await tx.integrationReconciliationIssue.updateMany({
          where: {
            tenantId: user.tenantId,
            branchId,
            connectionId: connection.id,
            // The producer may observe an old command after credential rotation.
            // Its issue belongs to the then-current revision, while command id
            // and the complete tenant/branch/connection scope remain exact.
            issueType: 'CATALOG_COMMAND_OUTCOME_UNKNOWN',
            externalId: command.id,
            status: { in: ['OPEN', 'ACKNOWLEDGED'] },
          },
          data: {
            status: 'RESOLVED',
            resolvedAt,
            resolvedBy: user.sub,
            resolutionNote: `Conclusao definitiva informada pelo operador: ${input.outcome}. ${reason}`,
          },
        });
        await tx.auditLog.create({
          data: {
            tenantId: user.tenantId,
            branchId,
            userId: user.sub,
            action: 'integration.catalog-command.disposed',
            entity: 'ProviderCommandJournal',
            entityId: command.id,
            before: {
              status: command.status,
              payload: command.payload,
              lastError: command.lastError,
              lastErrorAt: command.lastErrorAt?.toISOString() ?? null,
              providerRef: command.providerRef,
              executionRevision: command.executionRevision,
              attempts: command.attempts,
            },
            after: {
              status: ProviderCommandStatus.ABANDONED,
              catalogUncertainty: false,
              ...disposition,
            },
            metadata: {
              connectionId: connection.id,
              merchantRef: command.merchantRef,
              commandType: command.type,
              externalId: command.externalId,
              module: 'CATALOG',
              providerRequestSent: false,
              grantChanged: false,
              cancelledUnsentChildren,
            },
          },
        });
        return {
          id: command.id,
          status: ProviderCommandStatus.ABANDONED,
          outcome: input.outcome,
          resolvedAt: resolvedAt.toISOString(),
        };
      },
      { maxWait: 5_000, timeout: 30_000 },
    );
  }
}

function object(value: Prisma.JsonValue | null): Prisma.JsonObject {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : {};
}
function merchant(config: Prisma.JsonValue | null): string | null {
  const id = object(config).merchantId;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}
function branch(user: JwtPayload): string {
  if (!user.branchId)
    throw new BadRequestException('Usuario sem filial ativa.');
  return user.branchId;
}
function stale() {
  return new ConflictException({
    code: 'CATALOG_COMMAND_RESOLUTION_STALE',
    message:
      'O comando ou a loja mudou. Recarregue a pendencia e confira novamente antes de decidir.',
  });
}
