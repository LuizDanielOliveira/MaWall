import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../../auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import { AuditLogService } from '../../audit/audit.service';
import {
  ACTION_CATALOG,
  ActionService,
  AUTOPILOT_ACTOR,
  type ActionKey,
} from './action.service';

/**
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
/** Aplicações manuais necessárias antes de liberar o toggle de uma ação. */
export const AUTOPILOT_MIN_MANUAL = 5;
const GOVERNANCE_WINDOW_DAYS = 30;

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
  killSwitch: boolean;
  actions: AutopilotActionGovernance[];
}

type AutopilotConfig = Partial<Record<ActionKey, boolean>>;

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
    const row = await this.prisma.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        type: 'GENERAL',
        title: AUTOPILOT_CONFIG_TITLE,
      },
      orderBy: { createdAt: 'desc' },
      select: { data: true },
    });
    const data = (row?.data ?? {}) as AutopilotConfig;
    return data;
  }

  /** Estado de governança de cada ação do catálogo (para a UI decidir o toggle). */
  async getGovernance(
    tenantId: string,
    branchId: string,
  ): Promise<AutopilotGovernance> {
    const config = await this.getConfig(tenantId, branchId);
    const since = new Date(
      Date.now() - GOVERNANCE_WINDOW_DAYS * 24 * 60 * 60 * 1000,
    );
    const keys = Object.keys(ACTION_CATALOG) as ActionKey[];

    const actions = await Promise.all(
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
          enabled: Boolean(config[actionKey]) && eligible,
          eligible,
          manualApplied,
          autoApplied,
          minManual: AUTOPILOT_MIN_MANUAL,
        } satisfies AutopilotActionGovernance;
      }),
    );

    return { killSwitch: this.globalEnabled(), actions };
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

    const config = await this.getConfig(tenantId, branchId);
    const next = { ...config, [key]: enabled };

    const existing = await this.prisma.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        type: 'GENERAL',
        title: AUTOPILOT_CONFIG_TITLE,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    const payload = {
      type: 'GENERAL' as const,
      title: AUTOPILOT_CONFIG_TITLE,
      summary: `Piloto automático: ${Object.values(next).filter(Boolean).length} ação(ões) ligada(s)`,
      data: next as unknown as Prisma.InputJsonValue,
    };
    if (existing) {
      await this.prisma.aiInsight.update({
        where: { id: existing.id },
        data: payload,
      });
    } else {
      await this.prisma.aiInsight.create({
        data: { tenantId, branchId, ...payload },
      });
    }

    await this.audit.create({
      tenantId,
      branchId,
      userId: user.sub,
      action: 'ai.autopilot.config',
      entity: 'Autopilot',
      entityId: key,
      metadata: { actionKey: key, enabled },
    });

    return this.getGovernance(tenantId, branchId);
  }

  /**
   * Passada do autopilot (chamada pelo OutcomeMonitor). Para cada filial, cada
   * ação LIGADA e ELEGÍVEL, executa as recomendações PENDING correspondentes.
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
            );
            executed += 1;
            await this.notifyManagers(branch.tenantId, branch.id, result);
            this.logger.log(
              `Autopilot aplicou ${result.actionKey} (mesa ${result.tableId}) branch=${branch.id}`,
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
    result: { actionKey: string; tableId: string; label: string },
  ): Promise<void> {
    await this.prisma.notification.create({
      data: {
        tenantId,
        branchId,
        userId: null,
        title: 'A IA agiu sozinha',
        message: `Piloto automático: "${result.label}" aplicada à mesa.`,
        metadata: {
          source: 'ai-autopilot',
          actionKey: result.actionKey,
          tableId: result.tableId,
        },
      },
    });
  }
}
