import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { RealtimeService } from '../realtime/realtime.service';
import {
  SINAPSE_ARRIVAL_MODE_ENV,
  arrivalModeFromEnv,
} from '../core-ai/arrival/arrival-mode';
import { PrismaService } from '../database/prisma.service';
import {
  BETA_BLOCKED_TENANT_FEATURE_FLAGS,
  defaultFeatureFlags,
  isTenantFeatureFlagKey,
  TENANT_FEATURE_FLAG_KEYS,
  type EffectiveFeatureFlags,
  type TenantFeatureFlagKey,
} from './feature-flags.constants';

export type EffectiveFeatureFlagsResponse = {
  flags: EffectiveFeatureFlags;
  releaseCapabilities: ReturnType<typeof resolveReleaseCapabilitiesFrom>;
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
    private readonly config: ConfigService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /**
   * O padrao do servidor para quem nunca decidiu. Provider configurado nunca
   * equivale a autorizacao de rollout; capacidades condicionais nascem off.
   */
  private padroes(): EffectiveFeatureFlags {
    return defaultFeatureFlags({
      aiProvider: this.config.get<string>('AI_PROVIDER') ?? null,
    });
  }

  private globalmentePermitida(key: TenantFeatureFlagKey): boolean {
    if (
      this.config.get<string>('NODE_ENV') === 'production' &&
      Object.prototype.hasOwnProperty.call(
        BETA_BLOCKED_TENANT_FEATURE_FLAGS,
        key,
      )
    ) {
      return false;
    }

    const release = this.capacidadesDoRelease();
    switch (key) {
      case 'AI_LLM_ENABLED':
        return release.AI_MODE !== 'off';
      case 'AI_CONVERSATIONS_V2_ENABLED':
      case 'AI_CONTEXTUAL_DRAWER_ENABLED':
        return (
          release.AI_MODE === 'read-only' ||
          release.AI_MODE === 'confirm' ||
          release.AI_MODE === 'autonomous'
        );
      // O teto do ambiente da Sinapse Chegada, e nao `AI_MODE` (esse governa
      // as superficies de LLM; o planejador e deterministico).
      case 'SINAPSE_ARRIVAL_ASSIST_ENABLED':
        return (
          arrivalModeFromEnv(this.config.get(SINAPSE_ARRIVAL_MODE_ENV)) ===
          'ASSIST'
        );
      default:
        return true;
    }
  }

  private capacidadesDoRelease() {
    return resolveReleaseCapabilitiesFrom((name) => this.config.get(name));
  }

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
    // A decisao do tenant vence nos DOIS sentidos; o padrao so responde por
    // quem nunca opinou.
    const tenantEnabled = latest?.afterEnabled ?? this.padroes()[key];
    return this.globalmentePermitida(key) && tenantEnabled;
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
    const flags = this.padroes();
    for (const event of latest) {
      // O enum do banco guarda chaves legadas (ex.: `AI_OPENAI_ENABLED`) que o
      // codigo nao le mais; so as do catalogo atual entram no mapa.
      if (event && isTenantFeatureFlagKey(event.key)) {
        flags[event.key] = event.afterEnabled;
      }
    }
    for (const key of TENANT_FEATURE_FLAG_KEYS) {
      flags[key] = this.globalmentePermitida(key) && flags[key];
    }
    return { flags, releaseCapabilities: this.capacidadesDoRelease() };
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
    if (input.enabled && !this.globalmentePermitida(key)) {
      throw new BadRequestException(
        'A capacidade global do release esta desabilitada',
      );
    }
    const reason = input.reason.trim();
    if (reason.length < 3 || reason.length > 500) {
      throw new BadRequestException(
        'O motivo deve conter entre 3 e 500 caracteres',
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const lockIdentity = `tenant-feature-flag:${input.tenantId}:${key}`;
      await tx.$queryRaw(
        Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
      );

      const previous = await tx.tenantFeatureFlagEvent.findFirst({
        where: { tenantId: input.tenantId, key },
        orderBy: { revision: 'desc' },
        select: { afterEnabled: true, revision: true },
      });
      // O estado anterior e o que ESTAVA VALENDO, nao o zero do banco. Com o
      // padrao do servidor ligado, ler `?? false` aqui faria o primeiro
      // desligamento pelo painel ser gravado como `feature_flag.noop` — a
      // trilha diria que nada mudou justamente no evento que apagou a IA.
      const beforeEnabled = previous?.afterEnabled ?? this.padroes()[key];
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
    // Only committed state may invalidate another session. No flag value or
    // administrative reason is broadcast; clients re-read their own scope.
    if (result.changed) {
      this.realtime?.emitToTenant(input.tenantId, 'feature_flag.changed', {
        key: result.key,
        recordedAt: result.recordedAt,
      });
    }
    return result;
  }
}

function assertServerIdentity(value: string, label: 'tenant' | 'actor') {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException(`Identidade de ${label} ausente`);
  }
}
