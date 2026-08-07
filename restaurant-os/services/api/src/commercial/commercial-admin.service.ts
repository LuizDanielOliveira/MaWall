import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  assertCommercialReplay,
  commercialOperationFingerprint,
} from './commercial-idempotency';
import { assertSubscriptionTransition } from './commercial.types';

const CURRENT_STATUSES = [
  SubscriptionStatus.TRIAL,
  SubscriptionStatus.ACTIVE,
  SubscriptionStatus.PAST_DUE,
  SubscriptionStatus.SUSPENDED,
] as const;

@Injectable()
export class CommercialAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  listPlans() {
    return this.prisma.plan.findMany({
      orderBy: { code: 'asc' },
      include: {
        versions: {
          orderBy: { version: 'desc' },
          include: { entitlements: { orderBy: { capability: 'asc' } } },
        },
      },
    });
  }

  async assignSubscription(input: {
    tenantId: string;
    actorId: string;
    planCode: string;
    planVersion?: number;
    status: 'TRIAL' | 'ACTIVE';
    startsAt: Date;
    currentPeriodStart: Date;
    currentPeriodEnd: Date;
    trialEndsAt?: Date | null;
    idempotencyKey: string;
  }) {
    validateOperationKey(input.idempotencyKey);
    validatePeriod(input.currentPeriodStart, input.currentPeriodEnd);
    if (
      !Number.isFinite(input.startsAt.getTime()) ||
      input.startsAt > input.currentPeriodStart
    ) {
      throw new BadRequestException(
        'O inicio da assinatura deve anteceder ou coincidir com o periodo atual.',
      );
    }
    if (
      input.status === SubscriptionStatus.ACTIVE &&
      input.trialEndsAt !== undefined &&
      input.trialEndsAt !== null
    ) {
      throw new BadRequestException(
        'Assinatura ativa nao deve carregar uma data de trial.',
      );
    }
    if (
      input.status === SubscriptionStatus.TRIAL &&
      (!input.trialEndsAt ||
        input.trialEndsAt <= input.startsAt ||
        input.trialEndsAt > input.currentPeriodEnd)
    ) {
      throw new BadRequestException(
        'Trial precisa terminar depois do inicio e dentro do periodo contratado.',
      );
    }
    const provider = `platform:${input.tenantId}`;
    const fingerprint = commercialOperationFingerprint({
      tenantId: input.tenantId,
      planCode: input.planCode,
      planVersion: input.planVersion,
      status: input.status,
      startsAt: input.startsAt,
      currentPeriodStart: input.currentPeriodStart,
      currentPeriodEnd: input.currentPeriodEnd,
      trialEndsAt: input.trialEndsAt ?? null,
    });
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const replay = await tx.tenantSubscription.findUnique({
        where: {
          externalProvider_externalReference: {
            externalProvider: provider,
            externalReference: input.idempotencyKey,
          },
        },
        include: {
          planVersion: { include: { plan: true, entitlements: true } },
        },
      });
      if (replay) {
        assertCommercialReplay(replay.operationFingerprint, fingerprint);
        return replay;
      }

      const planVersion = await tx.planVersion.findFirst({
        where: {
          plan: { code: input.planCode, isActive: true },
          ...(input.planVersion !== undefined
            ? { version: input.planVersion }
            : {}),
          effectiveAt: { lte: new Date() },
          OR: [{ retiredAt: null }, { retiredAt: { gt: new Date() } }],
        },
        orderBy: { version: 'desc' },
        include: { plan: true },
      });
      if (!planVersion)
        throw new BadRequestException('Plano/versao indisponivel.');

      const previous = await tx.tenantSubscription.findFirst({
        where: {
          tenantId: input.tenantId,
          status: { in: [...CURRENT_STATUSES] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (previous) {
        await tx.tenantSubscription.update({
          where: { id: previous.id },
          data: {
            status: SubscriptionStatus.CANCELLED,
            cancelledAt: new Date(),
          },
        });
      }

      const subscription = await tx.tenantSubscription.create({
        data: {
          tenantId: input.tenantId,
          planVersionId: planVersion.id,
          status: input.status,
          startsAt: input.startsAt,
          trialEndsAt: input.trialEndsAt,
          currentPeriodStart: input.currentPeriodStart,
          currentPeriodEnd: input.currentPeriodEnd,
          externalProvider: provider,
          externalReference: input.idempotencyKey,
          operationFingerprint: fingerprint,
          createdBy: input.actorId,
        },
        include: {
          planVersion: { include: { plan: true, entitlements: true } },
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.assigned',
        entity: 'TenantSubscription',
        entityId: subscription.id,
        before: auditJson(previous),
        after: auditJson({
          planCode: planVersion.plan.code,
          planVersion: planVersion.version,
          status: subscription.status,
          periodStart: subscription.currentPeriodStart,
          periodEnd: subscription.currentPeriodEnd,
        }),
        metadata: { idempotencyKey: input.idempotencyKey },
      });
      return subscription;
    });
  }

  async updateSubscription(input: {
    tenantId: string;
    actorId: string;
    status: SubscriptionStatus;
    currentPeriodStart?: Date;
    currentPeriodEnd?: Date;
    graceEndsAt?: Date | null;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const current = await tx.tenantSubscription.findFirst({
        where: {
          tenantId: input.tenantId,
          status: { in: [...CURRENT_STATUSES] },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (!current)
        throw new BadRequestException('Assinatura atual nao encontrada.');
      const periodStart =
        input.currentPeriodStart ?? current.currentPeriodStart;
      const periodEnd = input.currentPeriodEnd ?? current.currentPeriodEnd;
      validatePeriod(periodStart, periodEnd);
      assertSubscriptionTransition(current.status, input.status);
      const graceEndsAt =
        input.graceEndsAt === undefined
          ? current.graceEndsAt
          : input.graceEndsAt;
      if (graceEndsAt && !Number.isFinite(graceEndsAt.getTime())) {
        throw new BadRequestException('Fim do periodo de carencia invalido.');
      }
      if (input.status === SubscriptionStatus.PAST_DUE && !graceEndsAt) {
        throw new BadRequestException(
          'Assinatura inadimplente exige fim do periodo de carencia.',
        );
      }
      const clearsDunning =
        input.status === SubscriptionStatus.ACTIVE ||
        input.status === SubscriptionStatus.CANCELLED;
      const updated = await tx.tenantSubscription.update({
        where: { id: current.id },
        data: {
          status: input.status,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
          graceEndsAt:
            input.status === SubscriptionStatus.ACTIVE ? null : graceEndsAt,
          trialEndsAt:
            input.status === SubscriptionStatus.TRIAL
              ? current.trialEndsAt
              : null,
          cancelledAt:
            input.status === SubscriptionStatus.CANCELLED ? new Date() : null,
          // Reativacao/cancelamento manual zera o DEGRAU de dunning da
          // assinatura (dunningAttempts) e desagenda a recobranca
          // (nextChargeAt). Atencao ao efeito: com dunningAttempts=0 uma
          // fatura OPEN do lifecycle volta a ser elegivel para cobranca no
          // proximo tick — e o comportamento desejado (a divida existe), e e
          // seguro porque a idempotencyKey deriva do contador POR FATURA
          // (BillingInvoice.chargeAttempts), que nunca reseta: a tentativa
          // chega FRESCA ao provider em vez de replayar recusa queimada
          // (achado BILL-SAAS-001). Quem quiser reativar SEM recobrar deve
          // quitar/anular a fatura aberta, nao contar com este reset.
          ...(clearsDunning ? { dunningAttempts: 0, nextChargeAt: null } : {}),
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.subscription.updated',
        entity: 'TenantSubscription',
        entityId: updated.id,
        before: auditJson(current),
        after: auditJson(updated),
      });
      return updated;
    });
  }

  async grantOverride(input: {
    tenantId: string;
    actorId: string;
    operationKey: string;
    capability: string;
    enabled?: boolean | null;
    limit?: number | null;
    config?: Prisma.InputJsonValue;
    reason: string;
    expiresAt?: Date | null;
  }) {
    validateOperationKey(input.operationKey);
    const capability = input.capability.trim();
    const reason = input.reason.trim();
    if (!/^[a-z][a-z0-9_.-]{2,120}$/.test(capability)) {
      throw new BadRequestException('Capability invalida.');
    }
    if (reason.length < 3 || reason.length > 500) {
      throw new BadRequestException('Motivo do override invalido.');
    }
    if (
      input.enabled === undefined &&
      input.limit === undefined &&
      input.config === undefined
    ) {
      throw new BadRequestException('Override sem alteracao efetiva.');
    }
    if (
      input.enabled !== undefined &&
      input.enabled !== null &&
      typeof input.enabled !== 'boolean'
    ) {
      throw new BadRequestException('Flag enabled do override invalida.');
    }
    if (
      input.limit !== undefined &&
      input.limit !== null &&
      (!Number.isSafeInteger(input.limit) || input.limit < 0)
    ) {
      throw new BadRequestException('Limite do override invalido.');
    }
    if (input.expiresAt && input.expiresAt <= new Date()) {
      throw new BadRequestException('Override precisa expirar no futuro.');
    }
    const fingerprint = commercialOperationFingerprint({
      tenantId: input.tenantId,
      capability,
      enabled: input.enabled,
      limit: input.limit,
      config: input.config,
      reason,
      expiresAt: input.expiresAt ?? null,
    });

    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const replay = await tx.subscriptionOverride.findUnique({
        where: {
          tenantId_operationKey: {
            tenantId: input.tenantId,
            operationKey: input.operationKey,
          },
        },
      });
      if (replay) {
        assertCommercialReplay(replay.operationFingerprint, fingerprint);
        return replay;
      }
      const override = await tx.subscriptionOverride.create({
        data: {
          tenantId: input.tenantId,
          capability,
          enabled: input.enabled,
          limit: input.limit,
          config: input.config,
          reason,
          actorId: input.actorId,
          operationKey: input.operationKey,
          operationFingerprint: fingerprint,
          expiresAt: input.expiresAt,
        },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.override.granted',
        entity: 'SubscriptionOverride',
        entityId: override.id,
        after: auditJson(override),
        metadata: { operationKey: input.operationKey },
      });
      return override;
    });
  }

  async revokeOverride(input: {
    tenantId: string;
    actorId: string;
    overrideId: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      await lockCommercialTenant(tx, input.tenantId);
      const current = await tx.subscriptionOverride.findFirst({
        where: { id: input.overrideId, tenantId: input.tenantId },
      });
      if (!current) throw new BadRequestException('Override nao encontrado.');
      if (current.revokedAt) return current;
      const revoked = await tx.subscriptionOverride.update({
        where: { id: current.id },
        data: { revokedAt: new Date(), revokedBy: input.actorId },
      });
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: 'commercial.override.revoked',
        entity: 'SubscriptionOverride',
        entityId: revoked.id,
        before: auditJson(current),
        after: auditJson(revoked),
      });
      return revoked;
    });
  }
}

/**
 * Lock consultivo por tenant, compartilhado entre as operacoes manuais do
 * super-admin e o SubscriptionLifecycleService: transicao automatica e
 * transicao manual sobre o mesmo tenant nunca correm em paralelo.
 */
export async function lockCommercialTenant(
  tx: Prisma.TransactionClient,
  tenantId: string,
) {
  await tx.$queryRaw(
    Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`commercial:${tenantId}`}, 0)) IS NULL AS "locked"`,
  );
}

function validatePeriod(start: Date, end: Date) {
  if (
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    end <= start
  ) {
    throw new BadRequestException('Periodo de assinatura invalido.');
  }
}

function validateOperationKey(value: string) {
  if (!/^[A-Za-z0-9._:-]{8,120}$/.test(value)) {
    throw new BadRequestException('Chave idempotente invalida.');
  }
}

function auditJson(value: unknown): Prisma.InputJsonValue | undefined {
  return value === null || value === undefined
    ? undefined
    : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);
}
