import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../../auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
import { AuditLogService } from '../../audit/audit.service';
import {
  ACTION_CATALOG,
  ActionService,
  AUTOPILOT_ACTOR,
  type ActionKey,
} from './action.service';

/**
 * PAUSADO: `run()` não tem chamador fora dos specs enquanto `AI_MODE=autonomous`
 * é parede (BLK-AI-MODES-001, docs/program/blockers.md). O OutcomeMonitor não
 * injeta este serviço de propósito; só governança/toggle/emergency-stop vivem.
 *
 * Piloto automático (Degrau 2 — autonomia graduada). SEGURANÇA É O PRODUTO:
 *  - Default de TUDO = OFF. Nada auto-executa sem o operador ligar por ação.
 *  - GATE por dados: só dá para ligar uma ação depois de aplicá-la à mão N
 *    vezes (a filial provou que confia naquele tipo).
 *  - Kill-switch global (env) + toggle por filial/ação.
 *  - Mesma via de execução do apply manual (revalida estado, audita, aprende).
 *  - Financeiro NUNCA entra no catálogo, então nunca no autopilot.
 * Config sem migração: um AiInsight (title 'autopilot-config') por filial.
 */

export const AUTOPILOT_CONFIG_TITLE = 'autopilot-config';
export const AUTOPILOT_CONFIG_STATE_KEY = 'core-ai:autopilot-config:v1';
/** Aplicações manuais necessárias antes de liberar o toggle de uma ação. */
export const AUTOPILOT_MIN_MANUAL = 5;
const GOVERNANCE_WINDOW_DAYS = 30;
const AUTOPILOT_TRANSACTION_TIMEOUT_MS = 30_000;

export interface AutopilotActionGovernance {
  actionKey: ActionKey;
  label: string;
  enabled: boolean;
  eligible: boolean;
  manualApplied: number;
  autoApplied: number;
  minManual: number;
}

export interface AutopilotGovernance {
  /** Compatibilidade: true quando o executor pode ser habilitado. */
  killSwitch: boolean;
  globalEnabled: boolean;
  emergencyStopped: boolean;
  emergencyStoppedAt: string | null;
  inFlightExecutions: number;
  actions: AutopilotActionGovernance[];
}

type AutopilotConfig = Partial<Record<ActionKey, boolean>> & {
  emergencyStopped?: boolean;
  emergencyStoppedAt?: string;
  emergencyStoppedBy?: string;
};

/**
 * Fail-safe global: autonomia só existe com opt-in textual explícito.
 * Valor ausente, vazio, inválido ou legado mantém o executor desligado.
 */
export function isAutopilotGloballyEnabled(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === 'true';
}

@Injectable()
export class AutopilotService {
  private readonly logger = new Logger(AutopilotService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly actions: ActionService,
    private readonly audit: AuditLogService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /** Kill-switch global (emergência). Default OFF, sempre fail-safe. */
  private globalEnabled(): boolean {
    return isAutopilotGloballyEnabled(
      this.config.get<string>('AUTOPILOT_ENABLED'),
    );
  }

  async getConfig(
    tenantId: string,
    branchId: string,
  ): Promise<AutopilotConfig> {
    return this.getConfigWithin(this.prisma, tenantId, branchId);
  }

  /** Estado de governança de cada ação do catálogo (para a UI decidir o toggle). */
  async getGovernance(
    tenantId: string,
    branchId: string,
  ): Promise<AutopilotGovernance> {
    const config = await this.getConfig(tenantId, branchId);
    const globalEnabled = this.globalEnabled();
    const since = new Date(
      Date.now() - GOVERNANCE_WINDOW_DAYS * 24 * 60 * 60 * 1000,
    );
    const keys = Object.keys(ACTION_CATALOG) as ActionKey[];

    const [actions, inFlightExecutions] = await Promise.all([
      Promise.all(
        keys.map(async (actionKey) => {
          const [manualApplied, autoApplied] = await Promise.all([
            this.prisma.aiRecommendation.count({
              where: {
                tenantId,
                branchId,
                actionKey,
                status: 'APPLIED',
                appliedBy: { not: AUTOPILOT_ACTOR },
                appliedAt: { gte: since },
              },
            }),
            this.prisma.aiRecommendation.count({
              where: {
                tenantId,
                branchId,
                actionKey,
                status: 'APPLIED',
                appliedBy: AUTOPILOT_ACTOR,
                appliedAt: { gte: since },
              },
            }),
          ]);
          const eligible = manualApplied >= AUTOPILOT_MIN_MANUAL;
          return {
            actionKey,
            label: ACTION_CATALOG[actionKey].label,
            enabled:
              globalEnabled &&
              !config.emergencyStopped &&
              Boolean(config[actionKey]) &&
              eligible,
            eligible,
            manualApplied,
            autoApplied,
            minManual: AUTOPILOT_MIN_MANUAL,
          } satisfies AutopilotActionGovernance;
        }),
      ),
      this.prisma.aiActionExecution.count({
        where: {
          tenantId,
          branchId,
          automated: true,
          status: { in: ['CLAIMED', 'EXECUTING'] },
        },
      }),
    ]);

    return {
      // Campo legado consumido pela UI como "executor disponivel".
      killSwitch: globalEnabled && !config.emergencyStopped,
      globalEnabled,
      emergencyStopped: Boolean(config.emergencyStopped),
      emergencyStoppedAt: config.emergencyStoppedAt ?? null,
      inFlightExecutions,
      actions,
    };
  }

  /** Liga/desliga uma ação. Ligar exige elegibilidade (gate por dados). */
  async setEnabled(
    user: JwtPayload,
    actionKey: string,
    enabled: boolean,
  ): Promise<AutopilotGovernance> {
    const tenantId = user.tenantId;
    const branchId = user.branchId as string;
    if (!(actionKey in ACTION_CATALOG)) {
      throw new BadRequestException('Ação desconhecida.');
    }
    const key = actionKey as ActionKey;

    if (enabled) {
      if (!this.globalEnabled()) {
        throw new BadRequestException(
          'Piloto automático está bloqueado globalmente. Conclua o gate de segurança antes de habilitar ações.',
        );
      }
      const governance = await this.getGovernance(tenantId, branchId);
      const target = governance.actions.find((a) => a.actionKey === key);
      if (!target?.eligible) {
        throw new BadRequestException(
          `Aplique "${ACTION_CATALOG[key].label}" manualmente ao menos ${AUTOPILOT_MIN_MANUAL} vezes antes de automatizar.`,
        );
      }
    }

    await this.prisma.$transaction(
      async (tx) => {
        await this.lockGovernanceWithin(tx, tenantId, branchId);
        const config = await this.getConfigWithin(tx, tenantId, branchId);
        if (enabled && config.emergencyStopped) {
          throw new ConflictException({
            code: 'AUTOPILOT_EMERGENCY_STOPPED',
            message:
              'A parada de emergencia esta ativa. Libere a reativacao antes de ligar uma acao.',
          });
        }
        if (enabled && !this.globalEnabled()) {
          throw new BadRequestException(
            'Piloto automatico bloqueado globalmente.',
          );
        }

        const next = { ...config, [key]: enabled };
        await this.persistConfigWithin(tx, tenantId, branchId, next);
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId: user.sub,
          action: 'ai.autopilot.config',
          entity: 'Autopilot',
          entityId: key,
          before: config,
          after: next,
          metadata: { actionKey: key, enabled },
        });
      },
      { maxWait: 5_000, timeout: AUTOPILOT_TRANSACTION_TIMEOUT_MS },
    );

    return this.getGovernance(tenantId, branchId);
  }

  /**
   * Kill switch por filial. Configuracao, latch e auditoria comprometem na
   * mesma transacao sob advisory lock; qualquer falha impede sucesso parcial.
   */
  async emergencyStop(user: JwtPayload): Promise<AutopilotGovernance> {
    const tenantId = user.tenantId;
    const branchId = user.branchId as string;
    const now = new Date();

    await this.prisma.$transaction(
      async (tx) => {
        await this.lockGovernanceWithin(tx, tenantId, branchId);
        const before = await this.getConfigWithin(tx, tenantId, branchId);
        const after: AutopilotConfig = {
          ...before,
          emergencyStopped: true,
          emergencyStoppedAt: now.toISOString(),
          emergencyStoppedBy: user.sub,
        };
        const disabledKeys: ActionKey[] = [];
        for (const key of Object.keys(ACTION_CATALOG) as ActionKey[]) {
          if (before[key]) disabledKeys.push(key);
          after[key] = false;
        }

        await this.persistConfigWithin(tx, tenantId, branchId, after, now);
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId: user.sub,
          action: 'ai.autopilot.emergency_stop',
          entity: 'Autopilot',
          entityId: branchId,
          before: before,
          after: after,
          metadata: {
            disabledActionKeys: disabledKeys,
            disabledCount: disabledKeys.length,
          },
        });
      },
      { maxWait: 5_000, timeout: AUTOPILOT_TRANSACTION_TIMEOUT_MS },
    );

    return this.getGovernance(tenantId, branchId);
  }

  /**
   * Remove somente o latch. Nenhuma acao e religada automaticamente: o
   * operador precisa habilitar cada capacidade novamente, de forma explicita.
   */
  async resumeAfterEmergencyStop(
    user: JwtPayload,
  ): Promise<AutopilotGovernance> {
    const tenantId = user.tenantId;
    const branchId = user.branchId as string;
    const now = new Date();

    await this.prisma.$transaction(
      async (tx) => {
        await this.lockGovernanceWithin(tx, tenantId, branchId);
        const before = await this.getConfigWithin(tx, tenantId, branchId);
        const after: AutopilotConfig = { ...before, emergencyStopped: false };
        delete after.emergencyStoppedAt;
        delete after.emergencyStoppedBy;

        await this.persistConfigWithin(tx, tenantId, branchId, after, now);
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId: user.sub,
          action: 'ai.autopilot.emergency_stop.release',
          entity: 'Autopilot',
          entityId: branchId,
          before: before,
          after: after,
          metadata: { actionsRestored: 0 },
        });
      },
      { maxWait: 5_000, timeout: AUTOPILOT_TRANSACTION_TIMEOUT_MS },
    );

    return this.getGovernance(tenantId, branchId);
  }

  /**
   * Executado dentro da transacao que reivindica a acao automatica. O mesmo
   * lock usado pelo kill switch define uma fronteira atomica: depois do stop
   * comprometer, nenhuma nova execucao consegue ser reivindicada.
   */
  async assertAutomatedExecutionAllowedWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    actionKey: ActionKey,
  ): Promise<void> {
    await this.lockGovernanceWithin(tx, tenantId, branchId);
    const config = await this.getConfigWithin(tx, tenantId, branchId);
    if (
      !this.globalEnabled() ||
      config.emergencyStopped ||
      config[actionKey] !== true
    ) {
      throw new ConflictException({
        code: 'AUTOPILOT_EXECUTION_BLOCKED',
        message: 'Execucao automatica bloqueada pela governanca da filial.',
      });
    }
  }

  private async lockGovernanceWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
  ): Promise<void> {
    const lockIdentity = `core-ai:autopilot-governance:${tenantId}:${branchId}`;
    await tx.$queryRaw<Array<{ locked: boolean }>>(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockIdentity}, 0)) IS NULL AS "locked"`,
    );
  }

  private async getConfigWithin(
    client: Pick<PrismaService, 'aiInsight'> | Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
  ): Promise<AutopilotConfig> {
    const keyed = await client.aiInsight.findUnique({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: AUTOPILOT_CONFIG_STATE_KEY,
        },
      },
      select: { data: true },
    });
    if (keyed) return this.parseConfig(keyed.data);

    const legacy = await client.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        stateKey: null,
        type: 'GENERAL',
        title: AUTOPILOT_CONFIG_TITLE,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { data: true },
    });
    return this.parseConfig(legacy?.data);
  }

  private parseConfig(data: unknown): AutopilotConfig {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const raw = data as Record<string, unknown>;
    const parsed: AutopilotConfig = {};
    for (const key of Object.keys(ACTION_CATALOG) as ActionKey[]) {
      if (typeof raw[key] === 'boolean') parsed[key] = raw[key];
    }
    if (raw.emergencyStopped === true) parsed.emergencyStopped = true;
    if (typeof raw.emergencyStoppedAt === 'string') {
      parsed.emergencyStoppedAt = raw.emergencyStoppedAt;
    }
    if (typeof raw.emergencyStoppedBy === 'string') {
      parsed.emergencyStoppedBy = raw.emergencyStoppedBy;
    }
    return parsed;
  }

  private async persistConfigWithin(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    config: AutopilotConfig,
    now: Date = new Date(),
  ): Promise<void> {
    const enabledCount = (Object.keys(ACTION_CATALOG) as ActionKey[]).filter(
      (key) => config[key] === true,
    ).length;
    const summary = config.emergencyStopped
      ? 'Piloto automatico: parada de emergencia ativa'
      : `Piloto automatico: ${enabledCount} acao(oes) ligada(s)`;
    await tx.aiInsight.upsert({
      where: {
        tenantId_branchId_stateKey: {
          tenantId,
          branchId,
          stateKey: AUTOPILOT_CONFIG_STATE_KEY,
        },
      },
      update: {
        type: 'GENERAL',
        title: AUTOPILOT_CONFIG_TITLE,
        summary,
        data: config,
        createdAt: now,
      },
      create: {
        tenantId,
        branchId,
        stateKey: AUTOPILOT_CONFIG_STATE_KEY,
        type: 'GENERAL',
        title: AUTOPILOT_CONFIG_TITLE,
        summary,
        data: config,
        createdAt: now,
      },
    });
    emitAiRevision(
      this.realtime,
      tenantId,
      branchId,
      AI_REVISION_EVENTS.autonomyUpdated,
      { emergencyStopped: config.emergencyStopped === true },
      now,
    );
  }

  /**
   * Passada do autopilot (sem chamador de produção enquanto BLK-AI-MODES-001
   * estiver de pé — ver cabeçalho). Para cada filial, cada ação LIGADA e
   * ELEGÍVEL, executa as recomendações PENDING correspondentes.
   *
   * `gate` (Escada de autonomia): além do opt-in humano, a ação só auto-executa
   * se conquistou o degrau "piloto automático" pelo mérito medido. Ausente = sem
   * trava extra (retrocompatível). O OutcomeMonitor injeta o gate por autonomia.
   */
  async run(
    now: Date = new Date(),
    gate?: (
      tenantId: string,
      branchId: string,
      actionKey: ActionKey,
    ) => boolean | Promise<boolean>,
  ): Promise<number> {
    if (!this.globalEnabled()) return 0;

    const branches = await this.prisma.branch.findMany({
      select: { id: true, tenantId: true },
    });

    let executed = 0;
    for (const branch of branches) {
      try {
        const governance = await this.getGovernance(branch.tenantId, branch.id);
        let activeKeys = governance.actions
          .filter((a) => a.enabled && a.eligible)
          .map((a) => a.actionKey);
        if (gate && activeKeys.length > 0) {
          const allowed = await Promise.all(
            activeKeys.map(async (key) =>
              (await gate(branch.tenantId, branch.id, key)) ? key : null,
            ),
          );
          activeKeys = allowed.filter((k): k is ActionKey => k !== null);
        }
        if (activeKeys.length === 0) continue;

        const pending = await this.prisma.aiRecommendation.findMany({
          where: {
            tenantId: branch.tenantId,
            branchId: branch.id,
            status: 'PENDING',
            actionKey: { in: activeKeys },
            expiresAt: { gt: now },
          },
          orderBy: { createdAt: 'asc' },
          take: 10,
          select: { id: true, actionKey: true },
        });

        for (const rec of pending) {
          try {
            // Revalida kill-switch e toggle imediatamente antes do comando.
            if (!this.globalEnabled()) return executed;
            const current = await this.getGovernance(
              branch.tenantId,
              branch.id,
            );
            if (
              !current.actions.some(
                (action) =>
                  action.actionKey === rec.actionKey &&
                  activeKeys.includes(action.actionKey) &&
                  action.enabled,
              )
            ) {
              continue;
            }
            const result = await this.actions.autoApply(
              branch.tenantId,
              branch.id,
              rec.id,
              (tx) =>
                this.assertAutomatedExecutionAllowedWithin(
                  tx,
                  branch.tenantId,
                  branch.id,
                  rec.actionKey as ActionKey,
                ),
            );
            executed += 1;
            await this.notifyManagers(branch.tenantId, branch.id, result);
            this.logger.log(
              `Autopilot aplicou ${result.actionKey} (alvo ${result.targetId}) branch=${branch.id}`,
            );
          } catch (error) {
            // Estado mudou entre a leitura e o apply → ignora silenciosamente.
            const message =
              error instanceof Error ? error.message : String(error);
            this.logger.debug(`Autopilot pulou ${rec.id}: ${message}`);
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Autopilot branch=${branch.id} falhou: ${message}`);
      }
    }
    return executed;
  }

  /** Notifica a filial que a IA agiu sozinha (transparência). */
  private async notifyManagers(
    tenantId: string,
    branchId: string,
    result: { actionKey: string; targetId: string; label: string },
  ): Promise<void> {
    await this.prisma.notification.create({
      data: {
        tenantId,
        branchId,
        userId: null,
        title: 'A IA agiu sozinha',
        message: `Piloto automático: "${result.label}" aplicada.`,
        metadata: {
          source: 'ai-autopilot',
          actionKey: result.actionKey,
          targetId: result.targetId,
        },
      },
    });
  }
}
