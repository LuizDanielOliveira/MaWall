import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  parseTerminalOrdersEvidence,
  type TerminalOrdersEvidence,
} from './terminal-orders-authorization';

export const TERMINAL_ORDERS_GRANT_MAX_MS = 30 * 86_400_000;
type Scope = { tenantId: string; branchId: string };

@Injectable()
export class TerminalOrdersGrantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly config: ConfigService,
  ) {}

  async overview(scope: Scope) {
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId: scope.tenantId, id: scope.branchId },
      select: { tenantId: true },
    });
    if (!branch) throw new NotFoundException('Filial nao encontrada.');
    const account = await this.prisma.paymentProviderAccount.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        provider: 'mercadopago',
        status: 'ACTIVE',
      },
      select: { externalAccountRef: true, environment: true },
    });
    const grants = await this.prisma.terminalOrdersGrant.findMany({
      where: { tenantId: scope.tenantId, branchId: scope.branchId },
      orderBy: { grantedAt: 'desc' },
      take: 50,
    });
    const now = new Date();
    return {
      // The read audit resolves its subject from the verified database result.
      tenantId: branch.tenantId,
      certificationConfigured: this.certified(),
      grants: grants.map((grant) => ({
        ...grant,
        evidence: parseTerminalOrdersEvidence(grant.evidenceRef, now),
        live:
          !grant.revokedAt &&
          grant.grantedAt <= now &&
          grant.expiresAt > now &&
          account?.environment === 'production' &&
          parseTerminalOrdersEvidence(grant.evidenceRef, now)?.accountRef ===
            account.externalAccountRef,
      })),
    };
  }

  async issue(
    input: Scope & {
      actorId: string;
      reason: string;
      expiresAt: string;
      evidence: TerminalOrdersEvidence;
    },
  ) {
    const now = new Date();
    this.requireReason(input.reason);
    const expiresAt = new Date(input.expiresAt);
    const evidence = parseTerminalOrdersEvidence(input.evidence, now);
    if (
      !evidence ||
      JSON.stringify(evidence).length > 8192 ||
      !Number.isFinite(expiresAt.getTime()) ||
      expiresAt <= now ||
      expiresAt.getTime() - now.getTime() > TERMINAL_ORDERS_GRANT_MAX_MS
    ) {
      throw new BadRequestException(
        'Informe as provas de hardware e provedor, a data do teste e validade de ate 30 dias.',
      );
    }
    if (!this.certified())
      throw new ConflictException({
        code: 'TERMINAL_ORDERS_CERTIFICATION_REQUIRED',
        message:
          'A certificacao de producao deve ser conferida antes da liberacao da filial.',
      });
    return this.prisma.$transaction(async (tx) => {
      await this.lockBranch(tx, input);
      const account = await tx.paymentProviderAccount.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          provider: 'mercadopago',
          status: 'ACTIVE',
        },
        select: { environment: true, externalAccountRef: true },
      });
      if (
        account?.environment !== 'production' ||
        account.externalAccountRef !== evidence.accountRef
      ) {
        throw new ConflictException(
          'As provas nao correspondem a conta de producao atual da filial.',
        );
      }
      await tx.terminalOrdersGrant.updateMany({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          revokedAt: null,
        },
        data: { revokedAt: now, revokedBy: input.actorId },
      });
      const grant = await tx.terminalOrdersGrant.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          grantedBy: input.actorId,
          grantedAt: now,
          expiresAt,
          reason: input.reason.trim(),
          evidenceRef: JSON.stringify(evidence),
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        userId: input.actorId,
        action: 'payment.terminal_orders.granted',
        entity: 'TerminalOrdersGrant',
        entityId: grant.id,
        metadata: {
          reason: input.reason.trim(),
          expiresAt: expiresAt.toISOString(),
          evidence: JSON.parse(
            JSON.stringify(evidence),
          ) as Prisma.InputJsonValue,
        },
      });
      return { id: grant.id, expiresAt: grant.expiresAt };
    });
  }

  async revoke(
    input: Scope & { actorId: string; grantId: string; reason: string },
  ) {
    this.requireReason(input.reason);
    return this.prisma.$transaction(async (tx) => {
      await this.lockBranch(tx, input);
      const grant = await tx.terminalOrdersGrant.findFirst({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          id: input.grantId,
        },
      });
      if (!grant) throw new NotFoundException('Liberacao nao encontrada.');
      if (grant.revokedAt) return { revoked: true };
      await tx.terminalOrdersGrant.updateMany({
        where: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          id: grant.id,
          revokedAt: null,
        },
        data: { revokedAt: new Date(), revokedBy: input.actorId },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        userId: input.actorId,
        action: 'payment.terminal_orders.revoked',
        entity: 'TerminalOrdersGrant',
        entityId: grant.id,
        metadata: { reason: input.reason.trim() },
      });
      return { revoked: true };
    });
  }

  private certified() {
    return (
      this.config.get('TERMINAL_ORDERS_CERTIFICATION_STATE') ===
      'PRODUCTION_CERTIFIED'
    );
  }

  private requireReason(reason: unknown): asserts reason is string {
    if (
      typeof reason !== 'string' ||
      reason.trim().length < 12 ||
      reason.length > 500
    ) {
      throw new BadRequestException(
        'Informe um motivo de 12 a 500 caracteres.',
      );
    }
  }

  private async lockBranch(tx: Prisma.TransactionClient, scope: Scope) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT "id" FROM "Branch" WHERE "tenantId"=${scope.tenantId} AND "id"=${scope.branchId} FOR UPDATE
    `);
    if (!rows.length) throw new NotFoundException('Filial nao encontrada.');
  }
}
