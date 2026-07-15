import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Anthropic from '@anthropic-ai/sdk';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { PatternService } from '../patterns/pattern.service';
import { FeedbackService } from '../feedback/feedback.service';
import { estimateAiCostCents, maximumAiCostCents } from '../common/ai-cost';
import { AiUsageQuotaService } from '../common/ai-usage-quota.service';
import {
  assembleDaily,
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
 * Determinístico por padrão; o Claude apenas ENFEITA a prosa (1 chamada barata,
 * fallback = narrativa determinística, custo em AiPromptLog). Persistência SEM
 * migração: AiInsight type DAILY_SUMMARY (enum já existente), title 'daily-summary'.
 */
@Injectable()
export class DailySummaryService {
  private readonly logger = new Logger(DailySummaryService.name);
  private readonly client: Anthropic | null;
  private readonly model: string;
  private static readonly STALE_MS = 30 * 60 * 1000; // recomputa a cada 30min

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly patterns: PatternService,
    private readonly feedback: FeedbackService,
    private readonly quota: AiUsageQuotaService,
  ) {
    const apiKey = config.get<string>('ANTHROPIC_API_KEY');
    this.model = config.get<string>('ANTHROPIC_MODEL', 'claude-sonnet-5');
    this.client = apiKey ? new Anthropic({ apiKey }) : null;
  }

  async computeAndStore(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<DailySummary> {
    const dayStart = startOfDay(now);
    const dateStr = dayStart.toISOString().slice(0, 10);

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
        select: { startedAt: true, readyAt: true },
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
          provider: 'anthropic-cache',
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

    let prepTotal = 0;
    let prepCount = 0;
    for (const it of items) {
      if (it.startedAt && it.readyAt) {
        prepTotal += (it.readyAt.getTime() - it.startedAt.getTime()) / 60_000;
        prepCount += 1;
      }
    }

    const aiFeedbacks = feedbacks.reduce((s, f) => s + f._count._all, 0);
    const aiAccepted =
      feedbacks.find((f) => f.verdict === 'ACCEPTED')?._count._all ?? 0;

    const ticketRef = avgTicketRef(profile);

    const inputs: DailyInputs = {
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

    // O Claude apenas reescreve a prosa (fallback = determinística); custo em log.
    const enhanced = await this.narrate(tenantId, branchId, summary);
    await this.persist(tenantId, branchId, enhanced, now);
    return enhanced;
  }

  async latest(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<DailySummary | null> {
    const row = await this.prisma.aiInsight.findFirst({
      where: { tenantId, branchId, type: 'DAILY_SUMMARY', title: DAILY_TITLE },
      orderBy: { createdAt: 'desc' },
      select: { data: true, createdAt: true },
    });
    const parsed = this.parse(row?.data);
    const sameDay =
      row && startOfDay(row.createdAt).getTime() === startOfDay(now).getTime();
    const fresh =
      parsed &&
      sameDay &&
      now.getTime() - (row as { createdAt: Date }).createdAt.getTime() <
        DailySummaryService.STALE_MS;
    if (fresh) return parsed;

    try {
      return await this.computeAndStore(tenantId, branchId, now);
    } catch (error) {
      this.logger.warn(
        `Falha ao computar resumo do dia: ${error instanceof Error ? error.message : String(error)}`,
      );
      return parsed;
    }
  }

  private async narrate(
    tenantId: string,
    branchId: string,
    summary: DailySummary,
  ): Promise<DailySummary> {
    if (!this.client) return summary;
    const startedAt = Date.now();
    try {
      const prompt = `Você é um gerente de restaurante. Reescreva o resumo do dia abaixo em UM parágrafo curto (máx 3 frases), tom profissional e direto, em pt-BR. NÃO invente números — use só os fornecidos.\n\nDados: ${JSON.stringify(
        {
          date: summary.date,
          revenue: summary.revenue,
          operation: summary.operation,
          ai: summary.ai,
        },
      )}\n\nResumo base: ${summary.narrative}`;
      const request = {
        model: this.model,
        max_tokens: 220,
        messages: [{ role: 'user' as const, content: prompt }],
      };
      const lease = await this.quota.reserveCall({
        tenantId,
        branchId,
        maximumCostCents: maximumAiCostCents(request, request.max_tokens),
      });
      let result: Anthropic.Message;
      try {
        result = await this.client.messages.create(request);
      } catch (error) {
        await this.quota
          .finalizeFailedCall(lease)
          .catch((quotaError: unknown) => this.logQuotaFailure(quotaError));
        throw error;
      }
      await this.quota
        .finalizeCall(
          lease,
          estimateAiCostCents(
            result.usage.input_tokens,
            result.usage.output_tokens,
          ),
        )
        .catch((error: unknown) => this.logQuotaFailure(error));
      const text = result.content
        .filter((b): b is Anthropic.TextBlock => b.type === 'text')
        .map((b) => b.text)
        .join('')
        .trim();
      void this.logPrompt(tenantId, branchId, {
        latencyMs: Date.now() - startedAt,
        inputTokens: result.usage.input_tokens,
        outputTokens: result.usage.output_tokens,
      });
      if (text) return { ...summary, narrative: text, source: 'llm' };
    } catch (error) {
      this.logger.warn(
        `Prosa do Claude falhou (mantendo determinística): ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    return summary;
  }

  private async logPrompt(
    tenantId: string,
    branchId: string,
    meta: { latencyMs: number; inputTokens: number; outputTokens: number },
  ): Promise<void> {
    const costCents = estimateAiCostCents(meta.inputTokens, meta.outputTokens);
    try {
      await this.prisma.aiPromptLog.create({
        data: {
          tenantId,
          branchId,
          provider: 'anthropic',
          model: this.model,
          promptVersion: 'daily-v1',
          input: {},
          latencyMs: meta.latencyMs,
          costCents,
        },
      });
    } catch {
      // log de custo é best-effort.
    }
  }

  private logQuotaFailure(error: unknown) {
    const errorType = error instanceof Error ? error.name : 'unknown';
    this.logger.error(
      JSON.stringify({ event: 'ai_quota_finalize_failed', errorType }),
    );
  }

  private parse(data: unknown): DailySummary | null {
    if (!data || typeof data !== 'object') return null;
    const s = data as DailySummary;
    if (s.version !== DAILY_VERSION || !s.ai) return null;
    return s;
  }

  private async persist(
    tenantId: string,
    branchId: string,
    summary: DailySummary,
    now: Date,
  ): Promise<void> {
    // Uma linha por DIA: reusa a do mesmo dia; dias anteriores viram histórico.
    const existing = await this.prisma.aiInsight.findFirst({
      where: {
        tenantId,
        branchId,
        type: 'DAILY_SUMMARY',
        title: DAILY_TITLE,
        createdAt: { gte: startOfDay(now) },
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
        },
      });
    }
  }
}

function startOfDay(d: Date): Date {
  const s = new Date(d);
  s.setHours(0, 0, 0, 0);
  return s;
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
