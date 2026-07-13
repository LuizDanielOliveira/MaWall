import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { isWithinBudget, startOfLocalDay } from './cost-guard';

/**
 * Circuit breaker de custo do Claude (hardening) — serviço. Soma o gasto do dia
 * por tenant (AiPromptLog.costCents) e diz se ainda cabe no teto
 * `AI_DAILY_COST_CAP_CENTS`. Fail-open: qualquer erro de leitura NÃO bloqueia a
 * IA (pior caso = comportamento antigo). Cache curto para não somar a cada call.
 */
@Injectable()
export class CostGuardService {
  private readonly logger = new Logger(CostGuardService.name);
  private readonly cache = new Map<string, { spent: number; at: number }>();
  private readonly CACHE_TTL_MS = 30_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private capCents(): number {
    // ConfigService devolve env var como STRING — coage para número.
    const raw = this.config.get<string | number>('AI_DAILY_COST_CAP_CENTS', 0);
    const n = Number(raw);
    return Number.isFinite(n) ? n : 0;
  }

  /** Ainda pode chamar o LLM para este tenant hoje? */
  async withinBudget(
    tenantId: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    const cap = this.capCents();
    if (cap <= 0) return true; // sem teto configurado
    try {
      const spent = await this.spentToday(tenantId, now);
      const ok = isWithinBudget(spent, cap);
      if (!ok) {
        this.logger.warn(
          `Teto de custo diário atingido (tenant=${tenantId}): ${spent}/${cap} cents — IA em modo determinístico.`,
        );
      }
      return ok;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Falha ao checar orçamento (${message}); permitindo (fail-open).`,
      );
      return true;
    }
  }

  /** Gasto de hoje em cents (cacheado 30s) — para painel/observabilidade também. */
  async spentToday(tenantId: string, now: Date = new Date()): Promise<number> {
    const cached = this.cache.get(tenantId);
    if (cached && now.getTime() - cached.at < this.CACHE_TTL_MS) {
      return cached.spent;
    }
    const agg = await this.prisma.aiPromptLog.aggregate({
      _sum: { costCents: true },
      where: { tenantId, createdAt: { gte: startOfLocalDay(now) } },
    });
    const spent = agg._sum.costCents ?? 0;
    this.cache.set(tenantId, { spent, at: now.getTime() });
    return spent;
  }
}
