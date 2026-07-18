import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AutopilotService } from '../actions/autopilot.service';
import { FeedbackService } from '../feedback/feedback.service';
import { ObservationalAssociationService } from '../learning/causal.service';
import { CalibrationService } from '../metacognition/calibration.service';
import { ACTION_CATALOG, type ActionKey } from '../actions/action.service';
import {
  AUTONOMY_LABEL,
  AUTONOMY_VERSION,
  humanCeiling,
  stepLadder,
  type AutonomyLevel,
  type LadderStep,
  type MeritSignals,
} from './autonomy-ladder';

export const AUTONOMY_STATE_TITLE = 'autonomy-ladder';
/** Janela de desfechos para medir o mérito de cada ação (dias). */
const MERIT_WINDOW_DAYS = 30;
const MAX_HISTORY = 20;

/** Kind FINO da evidência que corresponde a cada ação do catálogo executável. */
const ACTION_KIND: Record<ActionKey, string> = {
  'table.request_bill': 'table_payment',
  'table.mark_clean': 'table_dirty',
  'kitchen.prioritize_ticket': 'deadline_breach',
  'menu.pause_item': 'menu',
  'inventory.create_purchase_draft': 'stock',
};

export interface AutonomyRung {
  actionKey: ActionKey;
  label: string;
  kind: string;
  level: AutonomyLevel;
  levelLabel: string;
  earned: AutonomyLevel;
  ceiling: AutonomyLevel;
  direction: 'up' | 'down' | 'hold';
  readyForMore: boolean;
  merit: number;
  reason: string;
  reasons: string[];
  blockers: string[];
  signals: MeritSignals;
  updatedAt: string;
}

export interface AutonomyTransition {
  at: string;
  actionKey: string;
  label: string;
  from: AutonomyLevel;
  to: AutonomyLevel;
  direction: 'up' | 'down';
  reason: string;
}

export interface AutonomyLadder {
  version: number;
  computedAt: string;
  rungs: AutonomyRung[];
  transitions: AutonomyTransition[];
}

interface StoredRung {
  level: AutonomyLevel;
  updatedAt: string;
}
interface StoredState {
  /** Mapa compacto actionKey→nível atual — a "memória" que a recompute lê. */
  levels?: Record<string, StoredRung>;
  transitions?: AutonomyTransition[];
}

/**
 * ESCADA DE AUTONOMIA POR MÉRITO — serviço. Mede, para cada ação executável, o
 * mérito medido (taxa de resolução + associação observada + calibração +
 * track record manual) e decide o degrau de autonomia com o núcleo puro
 * (histerese assimétrica, teto humano). Persiste o estado num AiInsight (sem
 * migração), guardando o histórico de transições — a IA que sobe e desce de
 * autonomia sozinha, sempre auditável e limitada pelo operador.
 */
@Injectable()
export class AutonomyService {
  private readonly logger = new Logger(AutonomyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly autopilot: AutopilotService,
    private readonly feedback: FeedbackService,
    private readonly observedAssociation: ObservationalAssociationService,
    private readonly calibration: CalibrationService,
  ) {}

  /** Lê os sinais reais e monta a escada SEM persistir (para o endpoint/3D). */
  async compute(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    prev: StoredState = {},
  ): Promise<{ ladder: AutonomyLadder; newTransitions: AutonomyTransition[] }> {
    const [governance, evaluation, upliftArms, calibration] = await Promise.all(
      [
        this.autopilot.getGovernance(tenantId, branchId).catch(() => null),
        this.feedback
          .evaluate(tenantId, branchId, MERIT_WINDOW_DAYS)
          .catch(() => null),
        this.observedAssociation.report(tenantId, branchId).catch(() => []),
        this.calibration.assess(tenantId, branchId, now).catch(() => null),
      ],
    );

    const trust = calibration?.overallConfidence ?? null;
    const byKind = evaluation?.resolution.byKind ?? {};
    const prevRungs = prev.levels ?? {};

    const rungs: AutonomyRung[] = [];
    const newTransitions: AutonomyTransition[] = [];

    for (const actionKey of Object.keys(ACTION_CATALOG) as ActionKey[]) {
      const kind = ACTION_KIND[actionKey];
      const gov = governance?.actions.find((a) => a.actionKey === actionKey);
      const res = byKind[kind];
      const uplift = poolUplift(upliftArms, coarseKind(kind));

      const signals: MeritSignals = {
        resolveRate: res?.rate ?? null,
        sample: res?.observed ?? 0,
        manualApplied: gov?.manualApplied ?? 0,
        upliftPp: uplift.confident ? uplift.upliftPp : null,
        upliftConfident: uplift.confident,
        trust,
      };

      const ceiling = humanCeiling(
        Boolean(gov?.enabled),
        Boolean(gov?.eligible),
      );
      const current = prevRungs[actionKey]?.level ?? 'suggest';
      const step: LadderStep = stepLadder(current, signals, ceiling);

      const updatedAt =
        step.direction === 'hold'
          ? (prevRungs[actionKey]?.updatedAt ?? now.toISOString())
          : now.toISOString();

      rungs.push({
        actionKey,
        label: ACTION_CATALOG[actionKey].label,
        kind,
        level: step.to,
        levelLabel: AUTONOMY_LABEL[step.to],
        earned: step.earned,
        ceiling: step.ceiling,
        direction: step.direction,
        readyForMore: step.readyForMore,
        merit: step.merit.score,
        reason: step.reason,
        reasons: step.merit.reasons,
        blockers: step.merit.blockers,
        signals,
        updatedAt,
      });

      if (step.direction !== 'hold') {
        newTransitions.push({
          at: now.toISOString(),
          actionKey,
          label: ACTION_CATALOG[actionKey].label,
          from: step.from,
          to: step.to,
          direction: step.direction,
          reason: step.reason,
        });
      }
    }

    const transitions = [...newTransitions, ...(prev.transitions ?? [])].slice(
      0,
      MAX_HISTORY,
    );

    return {
      ladder: {
        version: AUTONOMY_VERSION,
        computedAt: now.toISOString(),
        rungs,
        transitions,
      },
      newTransitions,
    };
  }

  /** Recomputa e PERSISTE a escada; notifica as travessias de "piloto automático". */
  async recompute(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<AutonomyLadder> {
    const prev = await this.readState(tenantId, branchId);
    const { ladder, newTransitions } = await this.compute(
      tenantId,
      branchId,
      now,
      prev,
    );
    await this.persist(tenantId, branchId, ladder);

    // Transparência: só as travessias que mudam o "hands-free" viram aviso.
    for (const t of newTransitions) {
      if (t.to === 'auto' && t.from !== 'auto') {
        await this.notify(
          tenantId,
          branchId,
          'A Sinapse conquistou piloto automático',
          `"${t.label}" passou a rodar sozinha por mérito. ${t.reason}`,
        );
      } else if (t.from === 'auto' && t.to !== 'auto') {
        await this.notify(
          tenantId,
          branchId,
          'A Sinapse recuou o piloto automático',
          `"${t.label}" voltou a pedir você. ${t.reason}`,
        );
      }
    }

    return ladder;
  }

  /** Lê a escada persistida; se ainda não existe, computa ao vivo (sem gravar). */
  async ladder(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<AutonomyLadder> {
    const row = await this.prisma.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        type: 'GENERAL',
        title: AUTONOMY_STATE_TITLE,
      },
      orderBy: { createdAt: 'desc' },
      select: { data: true },
    });
    if (row?.data) {
      const stored = row.data as unknown as AutonomyLadder;
      if (Array.isArray(stored.rungs)) return stored;
    }
    const { ladder } = await this.compute(tenantId, branchId, now);
    return ladder;
  }

  /** Nível efetivo de uma ação (para o gate do autopilot). Default seguro: suggest. */
  async effectiveLevel(
    tenantId: string,
    branchId: string,
    actionKey: string,
  ): Promise<AutonomyLevel> {
    const state = await this.readState(tenantId, branchId);
    return state.levels?.[actionKey]?.level ?? 'suggest';
  }

  private async readState(
    tenantId: string,
    branchId: string,
  ): Promise<StoredState> {
    const row = await this.prisma.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        type: 'GENERAL',
        title: AUTONOMY_STATE_TITLE,
      },
      orderBy: { createdAt: 'desc' },
      select: { data: true },
    });
    const data = (row?.data ?? {}) as StoredState;
    return { levels: data.levels ?? {}, transitions: data.transitions ?? [] };
  }

  private async persist(
    tenantId: string,
    branchId: string,
    ladder: AutonomyLadder,
  ): Promise<void> {
    const rungsMap: Record<string, StoredRung> = {};
    for (const r of ladder.rungs) {
      rungsMap[r.actionKey] = { level: r.level, updatedAt: r.updatedAt };
    }
    const autoCount = ladder.rungs.filter((r) => r.level === 'auto').length;
    const payload = {
      type: 'GENERAL' as const,
      title: AUTONOMY_STATE_TITLE,
      summary: `Autonomia: ${autoCount}/${ladder.rungs.length} ação(ões) em piloto automático`,
      // Guardamos a escada COMPLETA (leitura barata do endpoint via `rungs`) +
      // o mapa compacto `levels` que a recompute/effectiveLevel leem como
      // "nível atual" (a memória que faz a histerese funcionar entre ticks).
      data: {
        ...ladder,
        levels: rungsMap,
      } as unknown as Prisma.InputJsonValue,
    };
    const existing = await this.prisma.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        type: 'GENERAL',
        title: AUTONOMY_STATE_TITLE,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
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
  }

  private async notify(
    tenantId: string,
    branchId: string,
    title: string,
    message: string,
  ): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: {
          tenantId,
          branchId,
          userId: null,
          title,
          message,
          metadata: { source: 'ai-autonomy' },
        },
      });
    } catch (error) {
      const m = error instanceof Error ? error.message : String(error);
      this.logger.debug(`Notify autonomy falhou: ${m}`);
    }
  }
}

/** Coarse kind (prefixo do ref) a partir do kind fino: table_payment → table. */
function coarseKind(fineKind: string): string {
  return fineKind.split('_')[0] || fineKind;
}

/**
 * Pool dos braços causais de um coarse kind (todos os buckets) num único efeito
 * — o mérito da AÇÃO é agregado, não por contexto. Confiável só com amostra
 * mínima nos dois grupos somados.
 */
function poolUplift(
  arms: Array<{
    kind: string;
    treated: number;
    treatedResolved: number;
    control: number;
    controlResolved: number;
  }>,
  coarse: string,
): { upliftPp: number; confident: boolean } {
  let treated = 0;
  let treatedResolved = 0;
  let control = 0;
  let controlResolved = 0;
  for (const a of arms) {
    if (a.kind !== coarse) continue;
    treated += a.treated;
    treatedResolved += a.treatedResolved;
    control += a.control;
    controlResolved += a.controlResolved;
  }
  const treatedRate = treated > 0 ? treatedResolved / treated : 0;
  const controlRate = control > 0 ? controlResolved / control : 0;
  return {
    upliftPp: Math.round((treatedRate - controlRate) * 100),
    confident: treated >= 3 && control >= 3,
  };
}
