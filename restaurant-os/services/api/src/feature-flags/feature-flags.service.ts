import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  disabledFeatureFlags,
  isTenantFeatureFlagKey,
  TENANT_FEATURE_FLAG_KEYS,
  type EffectiveFeatureFlags,
  type TenantFeatureFlagKey,
} from './feature-flags.constants';

export type EffectiveFeatureFlagsResponse = {
  flags: EffectiveFeatureFlags;
};

export type FeatureFlagMutationResponse = {
  key: TenantFeatureFlagKey;
  enabled: boolean;
  changed: boolean;
  recordedAt: string;
};

@Injectable()
export class FeatureFlagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async isEnabled(
    tenantId: string,
    key: TenantFeatureFlagKey,
  ): Promise<boolean> {
    assertServerIdentity(tenantId, 'tenant');
    if (!isTenantFeatureFlagKey(key)) {
      throw new BadRequestException('Feature flag desconhecida');
    }
    const latest = await this.prisma.tenantFeatureFlagEvent.findFirst({
      where: { tenantId, key },
      orderBy: { revision: 'desc' },
      select: { afterEnabled: true },
    });
    return latest?.afterEnabled ?? false;
  }

  async getEffective(tenantId: string): Promise<EffectiveFeatureFlagsResponse> {
    assertServerIdentity(tenantId, 'tenant');
    const latest = await Promise.all(
      TENANT_FEATURE_FLAG_KEYS.map((key) =>
        this.prisma.tenantFeatureFlagEvent.findFirst({
          where: { tenantId, key },
          orderBy: { revision: 'desc' },
          select: { key: true, afterEnabled: true },
        }),
      ),
    );
    const flags = disabledFeatureFlags();
    for (const event of latest) {
      if (event) flags[event.key] = event.afterEnabled;
    }
    return { flags };
  }

  async recordMutation(input: {
    tenantId: string;
    actorId: string;
    key: string;
    enabled: boolean;
    reason: string;
  }): Promise<FeatureFlagMutationResponse> {
    assertServerIdentity(input.tenantId, 'tenant');
    assertServerIdentity(input.actorId, 'actor');
    if (!isTenantFeatureFlagKey(input.key)) {
      throw new BadRequestException('Feature flag desconhecida');
    }
    const key: TenantFeatureFlagKey = input.key;
    const reason = input.reason.trim();
    if (reason.length < 3 || reason.length > 500) {
      throw new BadRequestException(
        'O motivo deve conter entre 3 e 500 caracteres',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const lockIdentity = `tenant-feature-flag:${input.tenantId}:${key}`;
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
      );

      const previous = await tx.tenantFeatureFlagEvent.findFirst({
        where: { tenantId: input.tenantId, key },
        orderBy: { revision: 'desc' },
        select: { afterEnabled: true, revision: true },
      });
      const beforeEnabled = previous?.afterEnabled ?? false;
      const changed = beforeEnabled !== input.enabled;

      // No-op e uma tentativa administrativa auditavel, nao um silencio. O
      // evento preserva quem tentou, por que e qual estado foi confirmado.
      const event = await tx.tenantFeatureFlagEvent.create({
        data: {
          tenantId: input.tenantId,
          key,
          beforeEnabled,
          afterEnabled: input.enabled,
          revision: (previous?.revision ?? 0) + 1,
          actorId: input.actorId,
          reason,
        },
        select: { createdAt: true },
      });

      // Auditoria faz parte da mesma transacao: falha ao registrar desfaz o
      // evento e fecha a mutacao, em vez de criar estado sem trilha.
      await this.audit.createWithin(tx, {
        tenantId: input.tenantId,
        userId: input.actorId,
        action: changed ? 'feature_flag.changed' : 'feature_flag.noop',
        entity: 'TenantFeatureFlag',
        entityId: key,
        before: { key, enabled: beforeEnabled },
        after: { key, enabled: input.enabled },
        metadata: { reason, changed },
      });

      return {
        key,
        enabled: input.enabled,
        changed,
        recordedAt: event.createdAt.toISOString(),
      };
    });
  }
}

function assertServerIdentity(value: string, label: 'tenant' | 'actor') {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException(`Identidade de ${label} ausente`);
  }
}
