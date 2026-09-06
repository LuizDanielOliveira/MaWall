import { Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  AI_REVISION_EVENTS,
  emitAiRevision,
} from '../common/ai-revision-events';
import {
  computeSalience,
  daypartOf,
  episodeNote,
  kitchenLoadBandOf,
  occupancyBandOf,
  EPISODE_MIN_SALIENCE,
  EPISODE_VERSION,
  type Episode,
  type EpisodeAction,
  type EpisodeOutcome,
  type EpisodeSignature,
  type EpisodeTrigger,
} from './episode';
import { rankEpisodes, type RankedEpisode } from './episode.recall';

const AUTOPILOT_ACTOR = 'ai-autopilot';
const EPISODE_TITLE = 'episode';

/**
 * Memória Episódica (Fase 9 · Salto 1) — serviço. Guarda situações NOTÁVEIS e
 * as recorda quando o presente se parece com o passado. Zero migração: cada
 * episódio é uma linha em AiInsight (type GENERAL, title 'episode', a memória
 * versionada em `data`, saliência em `confidence`).
 */
@Injectable()
export class EpisodeService {
  private readonly logger = new Logger(EpisodeService.name);
  /** Janela carregada para o recall (a consolidação da Fase 9 mantém enxuto). */
  private static readonly RECALL_CAP = 500;
  private static readonly DEDUPE_MS = 2 * 60 * 60 * 1000;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  /**
   * Captura a situação ATUAL como episódio SE for memorável (saliência ≥ corte)
   * e ainda não houver um episódio de assinatura igual nas últimas 2h.
   */
  async captureSnapshot(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    opts: {
      trigger?: EpisodeTrigger;
      evidenceRefs?: string[];
      anomaly?: boolean;
    } = {},
  ): Promise<Episode | null> {
    try {
      const snap = await this.snapshot(tenantId, branchId);
      const signature = this.signatureFrom(snap, now);
      const action = await this.recentAction(tenantId, branchId, now);

      const outcome: EpisodeOutcome = { resolved: false, verdict: 'pending' };
      const salience = computeSalience({
        riskLevel: snap.riskLevel,
        occupancyBand: signature.occupancyBand,
        overdue: snap.overdue,
        waitingPayment: snap.waitingPayment,
        action,
        outcome,
        anomaly: opts.anomaly,
      });
      if (salience < EPISODE_MIN_SALIENCE) return null;
      if (await this.hasRecentSameSignature(tenantId, branchId, signature, now))
        return null;

      const context = {
        activeTables: snap.active,
        freeTables: snap.free,
        guests: snap.guests,
        prepQueue: snap.prepQueue,
        overdue: snap.overdue,
        waitingPayment: snap.waitingPayment,
        revenueCents: snap.revenueCents,
        evidenceRefs: opts.evidenceRefs ?? [],
        note: '',
      };
      context.note = episodeNote(signature, context);

      const episode: Episode = {
        kind: 'episode',
        version: EPISODE_VERSION,
        id: '',
        at: now.toISOString(),
        trigger: opts.trigger ?? 'snapshot',
        signature,
        context,
        action,
        outcome,
        salience,
        recalledCount: 0,
        tags: [],
      };

      const row = await this.prisma.aiInsight.create({
        data: {
          tenantId,
          branchId,
          type: 'GENERAL',
          title: EPISODE_TITLE,
          summary: context.note,
          data: episode as unknown as Prisma.InputJsonValue,
          confidence: new Prisma.Decimal(salience.toFixed(4)),
        },
        select: { id: true },
      });
      episode.id = row.id;
      emitAiRevision(
        this.realtime,
        tenantId,
        branchId,
        AI_REVISION_EVENTS.episodeCreated,
        { episodeId: row.id },
      );
      this.logger.debug(
        `Episódio capturado (${salience.toFixed(2)}): ${context.note}`,
      );
      return episode;
    } catch (error) {
      this.logger.warn(
        `Falha ao capturar episódio: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /** Últimos episódios (para a timeline / debug). */
  async list(
    tenantId: string,
    branchId: string,
    limit = 50,
  ): Promise<Episode[]> {
    const rows = await this.prisma.aiInsight.findMany({
      where: { tenantId, branchId, type: 'GENERAL', title: EPISODE_TITLE },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, data: true },
    });
    return rows
      .map((r) => this.parse(r.data, r.id))
      .filter((e): e is Episode => e !== null);
  }

  /** Recorda os episódios mais parecidos com a situação atual. */
  async recall(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
    k = 3,
  ): Promise<RankedEpisode[]> {
    try {
      const [episodes, snap] = await Promise.all([
        this.list(tenantId, branchId, EpisodeService.RECALL_CAP),
        this.snapshot(tenantId, branchId),
      ]);
      if (episodes.length === 0) return [];
      const signature = this.signatureFrom(snap, now);
      const ranked = rankEpisodes(signature, episodes, now, k);
      // Marca "usado" (aprendizado: episódios úteis são reforçados na consolidação).
      void this.bumpRecalled(ranked.map((r) => r.episode.id));
      return ranked;
    } catch (error) {
      this.logger.warn(
        `Falha no recall: ${error instanceof Error ? error.message : String(error)}`,
      );
      return [];
    }
  }

  // ---- internos -----------------------------------------------------------

  private signatureFrom(
    snap: Awaited<ReturnType<EpisodeService['snapshot']>>,
    now: Date,
  ): EpisodeSignature {
    return {
      weekday: now.getDay(),
      daypart: daypartOf(now),
      occupancyBand: occupancyBandOf(snap.occupancyPct),
      kitchenLoadBand: kitchenLoadBandOf(snap.prepQueue, snap.overdue),
      riskLevel: snap.riskLevel,
    };
  }

  private async snapshot(tenantId: string, branchId: string) {
    const [tables, metric] = await Promise.all([
      this.prisma.restaurantTable.findMany({
        where: { tenantId, branchId },
        select: {
          status: true,
          sessions: {
            where: { status: 'OPEN' },
            take: 1,
            select: {
              partySize: true,
              bill: {
                select: { status: true, totalCents: true, paidCents: true },
              },
            },
          },
        },
      }),
      this.prisma.operationalMetricSnapshot
        .findFirst({
          where: { tenantId, branchId },
          orderBy: { capturedAt: 'desc' },
        })
        .catch(() => null),
    ]);

    const activeStatuses = new Set([
      'OCCUPIED',
      'WAITING_SERVICE',
      'ORDER_IN_PROGRESS',
      'WAITING_PAYMENT',
    ]);
    let active = 0;
    let free = 0;
    let guests = 0;
    let waitingPayment = 0;
    let revenueCents = 0;
    for (const t of tables) {
      const session = t.sessions[0];
      if (t.status === 'AVAILABLE') free += 1;
      if (activeStatuses.has(t.status) || session) active += 1;
      if (session) {
        guests += session.partySize ?? 0;
        if (session.bill) revenueCents += session.bill.totalCents;
        const billWaiting =
          t.status === 'WAITING_PAYMENT' ||
          session.bill?.status === 'PAYMENT_REQUESTED' ||
          session.bill?.status === 'PARTIALLY_PAID';
        if (billWaiting) waitingPayment += 1;
      }
    }
    const total = tables.length || 1;
    return {
      active,
      free,
      guests,
      waitingPayment,
      revenueCents,
      occupancyPct: Math.round((active / total) * 100),
      prepQueue: metric?.pendingItems ?? 0,
      overdue: metric?.lateItems ?? metric?.breachedDeadlines ?? 0,
      riskLevel: metric?.riskLevel ?? 'NORMAL',
    };
  }

  /** A ação humana/autopilot aplicada há pouco (liga "situação → o que se fez"). */
  private async recentAction(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<EpisodeAction | null> {
    const since = new Date(now.getTime() - 45 * 60_000);
    const rec = await this.prisma.aiRecommendation
      .findFirst({
        where: {
          tenantId,
          branchId,
          status: 'APPLIED',
          appliedAt: { gte: since },
        },
        orderBy: { appliedAt: 'desc' },
        select: {
          actionKey: true,
          title: true,
          appliedBy: true,
          actionData: true,
        },
      })
      .catch(() => null);
    if (!rec) return null;
    const data = rec.actionData as { ref?: string } | null;
    return {
      kind: rec.actionKey ?? 'recommendation',
      ref: data?.ref,
      title: rec.title,
      by: rec.appliedBy === AUTOPILOT_ACTOR ? 'autopilot' : 'human',
    };
  }

  private async hasRecentSameSignature(
    tenantId: string,
    branchId: string,
    signature: EpisodeSignature,
    now: Date,
  ): Promise<boolean> {
    const rows = await this.prisma.aiInsight.findMany({
      where: {
        tenantId,
        branchId,
        type: 'GENERAL',
        title: EPISODE_TITLE,
        createdAt: { gte: new Date(now.getTime() - EpisodeService.DEDUPE_MS) },
      },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { data: true },
    });
    return rows.some((r) => {
      const e = this.parse(r.data, '');
      return (
        e &&
        e.signature.daypart === signature.daypart &&
        e.signature.occupancyBand === signature.occupancyBand &&
        e.signature.riskLevel === signature.riskLevel
      );
    });
  }

  private async bumpRecalled(ids: string[]): Promise<void> {
    for (const id of ids) {
      try {
        const row = await this.prisma.aiInsight.findUnique({
          where: { id },
          select: { data: true },
        });
        const e = this.parse(row?.data, id);
        if (!e) continue;
        e.recalledCount += 1;
        await this.prisma.aiInsight.update({
          where: { id },
          data: { data: e as unknown as Prisma.InputJsonValue },
        });
      } catch {
        // reforço é best-effort.
      }
    }
  }

  private parse(data: unknown, id: string): Episode | null {
    if (!data || typeof data !== 'object') return null;
    const e = data as Episode;
    if (e.kind !== 'episode' || e.version !== EPISODE_VERSION || !e.signature)
      return null;
    return { ...e, id: id || e.id };
  }
}
