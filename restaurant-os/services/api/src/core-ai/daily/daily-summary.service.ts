import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { PatternService } from '../patterns/pattern.service';
import { FeedbackService } from '../feedback/feedback.service';
import { AiProviderGateway } from '../providers/ai-provider.gateway';
import { AiProviderError } from '../providers/ai-provider.errors';
import { resolveBranchDateRange } from '@restaurant-os/money-core';
import { readBranchRegionalization } from '../../settings/branch-regionalization';
import {
  assembleDaily,
  dailyNarrationInstructions,
  dailySummaryText,
  DAILY_TITLE,
  DAILY_VERSION,
  type DailyInputs,
  type DailySummary,
} from './daily-summary';

/**
 * Resumo do dia (Degrau 5) — serviço. Agrega os números REAIS do dia (mesas,
 * faturamento, cozinha, desempenho e CUSTO da própria IA) e escreve a narrativa.
 *
 * Determinístico por padrão; o provider apenas reescreve a prosa (1 chamada,
 * fallback = narrativa determinística, custo em AiPromptLog). Persistência SEM
 * migração: AiInsight type DAILY_SUMMARY (enum já existente), title 'daily-summary'.
 */
@Injectable()
export class DailySummaryService {
  private readonly logger = new Logger(DailySummaryService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly patterns: PatternService,
    private readonly feedback: FeedbackService,
    private readonly provider: AiProviderGateway,
  ) {}

  async computeAndStore(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<DailySummary> {
    const regionalization = await readBranchRegionalization(this.prisma, {
      tenantId,
      branchId,
    });
    const day = resolveBranchDateRange({
      timeZone: regionalization.timeZone,
      now,
    });
    const dayStart = day.startAt;
    const dateStr = day.from;

    const [
      sessions,
      items,
      decisions,
      briefings,
      feedbacks,
      promptAgg,
      cacheHits,
      profile,
      evaluation,
    ] = await Promise.all([
      this.prisma.tableSession.findMany({
        where: {
          tenantId,
          branchId,
          status: 'CLOSED',
          closedAt: { gte: dayStart, lte: now },
        },
        select: {
          openedAt: true,
          closedAt: true,
          partySize: true,
          bill: { select: { totalCents: true, paidCents: true } },
        },
      }),
      this.prisma.orderItem.findMany({
        where: {
          tenantId,
          branchId,
          cancelledAt: null,
          readyAt: { gte: dayStart, lte: now },
        },
        select: {
          startedAt: true,
          readyAt: true,
          // Pronto pelo tempo: como a comanda do item ficou pronta.
          kitchenTicketItems: {
            select: { kitchenTicket: { select: { readyHow: true } } },
          },
        },
      }),
      this.prisma.aiDecisionLog.count({
        where: { tenantId, branchId, createdAt: { gte: dayStart, lte: now } },
      }),
      this.prisma.aiDecisionLog.count({
        where: {
          tenantId,
          branchId,
          decisionType: 'operational_briefing',
          createdAt: { gte: dayStart, lte: now },
        },
      }),
      this.prisma.aiFeedback.groupBy({
        by: ['verdict'],
        where: { tenantId, branchId, createdAt: { gte: dayStart, lte: now } },
        _count: { _all: true },
      }),
      this.prisma.aiPromptLog.aggregate({
        where: { tenantId, branchId, createdAt: { gte: dayStart, lte: now } },
        _sum: { costCents: true },
        _count: { _all: true },
      }),
      this.prisma.aiPromptLog.count({
        where: {
          tenantId,
          branchId,
          provider: { endsWith: '-cache' },
          createdAt: { gte: dayStart, lte: now },
        },
      }),
      this.patterns.getProfile(tenantId, branchId, now).catch(() => null),
      this.feedback.evaluate(tenantId, branchId).catch(() => null),
    ]);

    let revenueCents = 0;
    let bills = 0;
    let guests = 0;
    let stayTotal = 0;
    let stayCount = 0;
    for (const s of sessions) {
      const paid = s.bill?.paidCents ?? s.bill?.totalCents ?? 0;
      if (s.bill) {
        revenueCents += paid;
        bills += 1;
      }
      guests += s.partySize ?? 0;
      if (s.closedAt) {
        stayTotal += (s.closedAt.getTime() - s.openedAt.getTime()) / 60_000;
        stayCount += 1;
      }
    }

    // Pronto pelo tempo (15/11/2026): todo item pronto conta como feito
    // (`itemsMade`), mas o preparo medio e tempo de cozinha medido, entao so
    // conta o item cuja comanda a cozinha deu pronta (`KITCHEN`) ou de antes
    // da coluna (NULL). O confirmado pelo tempo (`TIME_CONFIRMED`) e o
    // marcado antes (`EARLY`) dizem quando alguem confirmou, nao quando a
    // comida ficou pronta. Item sem comanda (legado) conta.
    let prepTotal = 0;
    let prepCount = 0;
    for (const it of items) {
      const kitchenTimed = it.kitchenTicketItems.every(
        (link) =>
          link.kitchenTicket.readyHow === null ||
          link.kitchenTicket.readyHow === 'KITCHEN',
      );
      if (kitchenTimed && it.startedAt && it.readyAt) {
        prepTotal += (it.readyAt.getTime() - it.startedAt.getTime()) / 60_000;
        prepCount += 1;
      }
    }

    const aiFeedbacks = feedbacks.reduce((s, f) => s + f._count._all, 0);
    const aiAccepted =
      feedbacks.find((f) => f.verdict === 'ACCEPTED')?._count._all ?? 0;

    const ticketRef = avgTicketRef(profile);

    const inputs: DailyInputs = {
      regionalization,
      date: dateStr,
      revenueCents,
      bills,
      sessionsClosed: sessions.length,
      guests,
      avgStayMin: stayCount ? Math.round(stayTotal / stayCount) : null,
      itemsMade: items.length,
      avgPrepMin: prepCount ? Math.round(prepTotal / prepCount) : null,
      aiDecisions: decisions,
      aiFeedbacks,
      aiAccepted,
      aiResolutionRate: evaluation?.resolution?.rate ?? null,
      aiBriefings: briefings,
      aiCostCents: promptAgg._sum.costCents ?? 0,
      aiCalls: promptAgg._count._all,
      aiCacheHits: cacheHits,
      avgTicketRefCents: ticketRef,
    };

    const summary = assembleDaily(inputs, now);

    // O provider apenas reescreve a prosa; qualquer falha mantém a verdade local.
    const enhanced = await this.narrate(tenantId, branchId, summary);
    await this.persist(tenantId, branchId, enhanced, now);
    return enhanced;
  }

  /**
   * Pure read model for dashboards. It never refreshes data, calls the LLM or
   * persists an insight. Use `refresh` from an explicit command instead.
   */
  async latest(
    tenantId: string,
    branchId: string,
  ): Promise<DailySummary | null> {
    const row = await this.prisma.aiInsight.findFirst({
      where: { tenantId, branchId, type: 'DAILY_SUMMARY', title: DAILY_TITLE },
      orderBy: { createdAt: 'desc' },
      select: { data: true },
    });
    if (!row) return null;
    const regionalization = await readBranchRegionalization(this.prisma, {
      tenantId,
      branchId,
    });
    return this.parse(row.data, regionalization);
  }

  /** Explicit command used by POST /brain/daily/summaries. */
  refresh(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<DailySummary> {
    return this.computeAndStore(tenantId, branchId, now);
  }

  private async narrate(
    tenantId: string,
    branchId: string,
    summary: DailySummary,
  ): Promise<DailySummary> {
    if (!this.provider.enabled) return summary;
    try {
      const facts = {
        date: summary.date,
        revenue: summary.revenue,
        operation: summary.operation,
        ai: summary.ai,
      };
      const result = await this.provider.run(
        { tenantId, branchId },
        {
          workload: 'daily',
          promptVersion: 'daily-v4',
          modelClass: 'fast',
          instructions: dailyNarrationInstructions(
            summary.regionalization.locale,
          ),
          input: [
            {
              type: 'message',
              role: 'user',
              content: `Dados: ${JSON.stringify(facts)}\nResumo base: ${summary.narrative}`,
            },
          ],
          // O limite cobre o raciocinio (sempre ligado nos modelos atuais) e
          // o paragrafo; com 220 tokens a narracao era cortada antes de nascer.
          maxOutputTokens: 2_000,
          reasoningEffort: 'low',
          toolChoice: 'none',
        },
      );
      const text = result.text.trim();
      if (text && dailyNarrativeIsGrounded(text, summary)) {
        return { ...summary, narrative: text, source: 'llm' };
      }
      if (text) {
        this.logger.warn(
          JSON.stringify({ event: 'ai_daily_truth_guard_refused' }),
        );
      }
    } catch (error) {
      const providerError =
        error instanceof AiProviderError ? error.code : 'upstream_failure';
      this.logger.warn(
        JSON.stringify({
          event: 'ai_daily_provider_fallback',
          providerError,
        }),
      );
    }
    return summary;
  }

  private parse(
    data: unknown,
    expectedRegionalization: {
      locale: string;
      currency: string;
      timeZone: string;
    },
  ): DailySummary | null {
    if (!data || typeof data !== 'object') return null;
    const s = data as DailySummary;
    if (
      s.version !== DAILY_VERSION ||
      !s.ai ||
      !s.regionalization ||
      s.regionalization.locale !== expectedRegionalization.locale ||
      s.regionalization.currency !== expectedRegionalization.currency ||
      s.regionalization.timeZone !== expectedRegionalization.timeZone
    ) {
      return null;
    }
    return s;
  }

  private async persist(
    tenantId: string,
    branchId: string,
    summary: DailySummary,
    now: Date,
  ): Promise<void> {
    const dayStart = resolveBranchDateRange({
      from: summary.date,
      to: summary.date,
      timeZone: summary.regionalization.timeZone,
    }).startAt;
    // Uma linha por DIA: reusa a do mesmo dia; dias anteriores viram histórico.
    const existing = await this.prisma.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        type: 'DAILY_SUMMARY',
        title: DAILY_TITLE,
        createdAt: { gte: dayStart },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    const data = summary as unknown as Prisma.InputJsonValue;
    const text = dailySummaryText(summary);
    if (existing) {
      await this.prisma.aiInsight.update({
        where: { id: existing.id },
        data: { data, summary: text, createdAt: now },
      });
    } else {
      await this.prisma.aiInsight.create({
        data: {
          tenantId,
          branchId,
          type: 'DAILY_SUMMARY',
          title: DAILY_TITLE,
          summary: text,
          data,
          createdAt: now,
        },
      });
    }
  }
}

export function dailyNarrativeIsGrounded(
  narrative: string,
  summary: DailySummary,
): boolean {
  const source = JSON.stringify({
    date: summary.date,
    revenue: summary.revenue,
    operation: summary.operation,
    ai: summary.ai,
    narrative: summary.narrative,
  });
  const allowed = new Set(extractFigures(source).map(normalizeFigure));
  return extractFigures(narrative).every((figure) =>
    allowed.has(normalizeFigure(figure)),
  );
}

function extractFigures(value: string): string[] {
  return value.match(/(?:R\$\s*)?-?\d+(?:[.,]\d+)*(?:\s*%)?/g) ?? [];
}

function normalizeFigure(value: string): string {
  return value.toLowerCase().replace(/\s+/g, '').replace(/r\$/g, '');
}

function avgTicketRef(
  profile: {
    ticketByDaypart?: Record<string, { avgCents: number; sample: number }>;
  } | null,
): number | null {
  if (!profile?.ticketByDaypart) return null;
  const vals = Object.values(profile.ticketByDaypart).filter(
    (t) => t.sample > 0,
  );
  if (!vals.length) return null;
  return Math.round(vals.reduce((s, t) => s + t.avgCents, 0) / vals.length);
}
