import { Injectable, Logger, Optional } from '@nestjs/common';
import { AlertSeverity, AlertStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
import { OperationalAlertsService } from '../../operational-alerts/operational-alerts.service';
import { PatternService, curveAverage } from '../patterns/pattern.service';
import { ForecastService } from '../patterns/forecast.service';
import { EpisodeService } from '../memory/episode.service';
import { CalibrationService } from '../metacognition/calibration.service';
import {
  applyGovernance,
  detectNudges,
  DEFAULT_INITIATIVE_CONFIG,
  INITIATIVE_VERSION,
  type InitiativeConfig,
  type InitiativeSignals,
  type Nudge,
  type NudgeCategory,
} from './initiative.policy';

const CONFIG_TITLE = 'initiative-config';
const ALERT_TYPE = 'SINAPSE_INITIATIVE';
const ALERT_ENTITY = 'sinapse';
const RECENT_WINDOW_MS = 60 * 60_000; // teto/hora
const DISMISS_LOOKBACK = 8; // quantos alertas olhar p/ contar descartes seguidos

const ACTIVE_TABLE_STATUSES = new Set([
  'OCCUPIED',
  'WAITING_SERVICE',
  'ORDER_IN_PROGRESS',
  'WAITING_PAYMENT',
]);

const SEVERITY_MAP: Record<Nudge['severity'], AlertSeverity> = {
  INFO: AlertSeverity.INFO,
  WARNING: AlertSeverity.WARNING,
  CRITICAL: AlertSeverity.CRITICAL,
};

export interface InitiativeNudgeView {
  id: string;
  category: string;
  severity: string;
  priority: number;
  title: string;
  message: string;
  refs: string[];
  createdAt: string;
}

export interface InitiativeState {
  config: InitiativeConfig;
  nudges: InitiativeNudgeView[];
}

/**
 * Iniciativa / Proatividade (Fase 9 · Salto 3) — serviço. Monta os SINAIS reais
 * da filial (forecast + recall + drift + risco + confiança), roda a policy pura
 * e ENTREGA os nudges aprovados como OperationalAlert (o canal que já existe) —
 * a IA te procura de qualquer tela. Governança "não incomodar" + aprende com o
 * descarte. Determinístico, sem LLM, sem migração (config em AiInsight).
 */
@Injectable()
export class InitiativeService {
  private readonly logger = new Logger(InitiativeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: OperationalAlertsService,
    private readonly patterns: PatternService,
    private readonly forecast: ForecastService,
    private readonly episodes: EpisodeService,
    private readonly calibration: CalibrationService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /** Um ciclo de proatividade: percebe → governa → entrega. */
  async run(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<Nudge[]> {
    const config = await this.getConfig(tenantId, branchId);
    if (!config.enabled) return [];

    const signals = await this.gatherSignals(tenantId, branchId, now).catch(
      () => null,
    );
    if (!signals) return [];

    const candidates = detectNudges(signals);
    if (candidates.length === 0) return [];

    const [recentCount, dismissStreak] = await Promise.all([
      this.recentNudgeCount(tenantId, branchId, now),
      this.dismissStreaks(tenantId, branchId),
    ]);

    const { fired } = applyGovernance(
      candidates,
      config,
      { hour: signals.hour, recentCount, dismissStreak },
      signals.blindDomains,
    );

    for (const nudge of fired) {
      await this.deliver(tenantId, branchId, nudge, now);
    }
    if (fired.length > 0) {
      this.logger.log(
        `Iniciativa branch=${branchId}: ${fired.length} nudge(s) — ${fired.map((n) => n.category).join(', ')}`,
      );
    }
    return fired;
  }

  /** Estado para o badge do FAB e o painel: config + nudges ativos. */
  async state(tenantId: string, branchId: string): Promise<InitiativeState> {
    const [config, rows] = await Promise.all([
      this.getConfig(tenantId, branchId),
      this.prisma.operationalAlert.findMany({
        where: {
          tenantId,
          branchId,
          type: ALERT_TYPE,
          status: { in: [AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED] },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);
    const nudges = rows.map((r) => this.toView(r));
    return { config, nudges };
  }

  async getConfig(
    tenantId: string,
    branchId: string,
  ): Promise<InitiativeConfig> {
    const row = await this.prisma.aiInsight
      .findFirst({
        where: { tenantId, branchId, type: 'GENERAL', title: CONFIG_TITLE },
        orderBy: { createdAt: 'desc' },
        select: { data: true },
      })
      .catch(() => null);
    return this.parseConfig(row?.data);
  }

  async setConfig(
    tenantId: string,
    branchId: string,
    patch: Partial<InitiativeConfig>,
  ): Promise<InitiativeConfig> {
    const current = await this.getConfig(tenantId, branchId);
    const next = this.sanitizeConfig({ ...current, ...patch });
    const data = next as unknown as Prisma.InputJsonValue;
    const existing = await this.prisma.aiInsight.findFirst({
      where: { tenantId, branchId, type: 'GENERAL', title: CONFIG_TITLE },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (existing) {
      await this.prisma.aiInsight.update({
        where: { id: existing.id },
        data: { data },
      });
    } else {
      await this.prisma.aiInsight.create({
        data: {
          tenantId,
          branchId,
          type: 'GENERAL',
          title: CONFIG_TITLE,
          summary: 'Governança da iniciativa da Sinapse',
          data,
        },
      });
    }
    emitAiRevision(
      this.realtime,
      tenantId,
      branchId,
      AI_REVISION_EVENTS.initiativeUpdated,
      { enabled: next.enabled },
    );
    return next;
  }

  private async deliver(
    tenantId: string,
    branchId: string,
    nudge: Nudge,
    now: Date,
  ): Promise<void> {
    try {
      await this.alerts.createOrUpdate({
        tenantId,
        branchId,
        type: ALERT_TYPE,
        severity: SEVERITY_MAP[nudge.severity],
        title: nudge.title,
        message: nudge.message,
        entity: ALERT_ENTITY,
        entityId: nudge.category,
        metadata: {
          kind: 'initiative',
          category: nudge.category,
          priority: nudge.priority,
          refs: nudge.refs,
        },
      });
      await this.prisma.aiDecisionLog.create({
        data: {
          tenantId,
          branchId,
          decisionType: 'initiative',
          decisionData: {
            category: nudge.category,
            priority: nudge.priority,
            severity: nudge.severity,
            refs: nudge.refs,
            firedAt: now.toISOString(),
          },
        },
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Falha ao entregar nudge ${nudge.category}: ${message}`,
      );
    }
  }

  private async gatherSignals(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<InitiativeSignals> {
    const [snapshot, forecast, tables, assessment] = await Promise.all([
      this.prisma.operationalMetricSnapshot.findFirst({
        where: { tenantId, branchId },
        orderBy: { capturedAt: 'desc' },
        select: { riskLevel: true, pendingItems: true },
      }),
      this.forecast.latest(tenantId, branchId, now).catch(() => null),
      this.prisma.restaurantTable.findMany({
        where: { tenantId, branchId },
        select: { status: true },
      }),
      this.calibration.assess(tenantId, branchId, now).catch(() => null),
    ]);

    const active = tables.filter((t) =>
      ACTIVE_TABLE_STATUSES.has(t.status),
    ).length;

    // Drift: quanto o agora foge do normal deste dia×hora (perfil aprendido).
    let drift: InitiativeSignals['drift'] = null;
    try {
      const profile = await this.patterns.getProfile(tenantId, branchId, now);
      const curve = curveAverage(profile, now.getDay(), now.getHours());
      if (curve && curve.avgActive >= 3) {
        const deviationPct = Math.round((active / curve.avgActive - 1) * 100);
        drift = { deviationPct, active, expected: curve.avgActive };
      }
    } catch {
      drift = null;
    }

    // Recall: o caso passado mais parecido com agora.
    let recall: InitiativeSignals['recall'] = null;
    try {
      const ranked = await this.episodes.recall(tenantId, branchId, now, 1);
      const top = ranked[0];
      if (top) {
        recall = {
          similarity: top.similarity,
          verdict: top.episode.outcome.verdict,
          note: top.episode.context.note,
          ref: `episode:${top.episode.id}`,
          when: new Date(top.episode.at).toLocaleDateString('pt-BR'),
        };
      }
    } catch {
      recall = null;
    }

    const blindDomains = (assessment?.domains ?? [])
      .filter((d) => d.trust === 'blind')
      .map((d) => d.domain);

    return {
      branchId,
      hour: now.getHours(),
      riskLevel: snapshot?.riskLevel ?? 'NORMAL',
      forecast: forecast
        ? {
            fillsInMin: forecast.fillsInMin,
            confidence: forecast.confidence,
            freeingBeforeFill: forecast.freeingBeforeFill,
          }
        : null,
      kitchenPending: snapshot?.pendingItems ?? 0,
      recall,
      drift,
      blindDomains,
    };
  }

  private async recentNudgeCount(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<number> {
    return this.prisma.operationalAlert.count({
      where: {
        tenantId,
        branchId,
        type: ALERT_TYPE,
        createdAt: { gte: new Date(now.getTime() - RECENT_WINDOW_MS) },
      },
    });
  }

  /**
   * Aprende-com-descarte: por categoria, conta os DISMISSED CONSECUTIVOS mais
   * recentes. Um engajamento (ACK/RESOLVED) zera a paciência gasta. Puramente
   * derivado do histórico de alertas — sem estado paralelo.
   */
  private async dismissStreaks(
    tenantId: string,
    branchId: string,
  ): Promise<Partial<Record<NudgeCategory, number>>> {
    const rows = await this.prisma.operationalAlert.findMany({
      where: { tenantId, branchId, type: ALERT_TYPE },
      orderBy: { createdAt: 'desc' },
      take: DISMISS_LOOKBACK * 4,
      select: { entityId: true, status: true },
    });
    const streak: Partial<Record<NudgeCategory, number>> = {};
    const stopped = new Set<string>();
    for (const row of rows) {
      const cat = (row.entityId ?? '') as NudgeCategory;
      if (!cat || stopped.has(cat)) continue;
      if (row.status === AlertStatus.DISMISSED) {
        streak[cat] = (streak[cat] ?? 0) + 1;
      } else {
        // primeiro não-descarte encerra a sequência da categoria
        stopped.add(cat);
      }
    }
    return streak;
  }

  private toView(row: {
    id: string;
    severity: AlertSeverity;
    title: string;
    message: string;
    entityId: string | null;
    metadata: Prisma.JsonValue;
    createdAt: Date;
  }): InitiativeNudgeView {
    const meta = (row.metadata ?? {}) as Record<string, unknown>;
    return {
      id: row.id,
      category: row.entityId ?? 'risk',
      severity: row.severity,
      priority: typeof meta.priority === 'number' ? meta.priority : 0,
      title: row.title,
      message: row.message,
      refs: Array.isArray(meta.refs) ? (meta.refs as string[]) : [],
      createdAt: row.createdAt.toISOString(),
    };
  }

  private parseConfig(data: unknown): InitiativeConfig {
    if (!data || typeof data !== 'object')
      return { ...DEFAULT_INITIATIVE_CONFIG };
    return this.sanitizeConfig({
      ...DEFAULT_INITIATIVE_CONFIG,
      ...(data as Partial<InitiativeConfig>),
    });
  }

  private sanitizeConfig(cfg: InitiativeConfig): InitiativeConfig {
    const validCats: NudgeCategory[] = ['surge', 'memory', 'drift', 'risk'];
    return {
      version: INITIATIVE_VERSION,
      enabled: Boolean(cfg.enabled),
      minPriority: Math.max(
        0,
        Math.min(100, Math.round(cfg.minPriority ?? 55)),
      ),
      maxPerHour: Math.max(0, Math.min(20, Math.round(cfg.maxPerHour ?? 3))),
      quietHours: Array.from(
        new Set(
          (cfg.quietHours ?? []).filter(
            (h) => Number.isInteger(h) && h >= 0 && h <= 23,
          ),
        ),
      ).sort((a, b) => a - b),
      mutedCategories: Array.from(
        new Set(
          (cfg.mutedCategories ?? []).filter((c) => validCats.includes(c)),
        ),
      ),
    };
  }
}
