import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { startOfLocalDay } from './cost-guard';

/**
 * Circuit breaker de custo do provedor de IA. Soma o gasto do dia
 * por tenant (AiPromptLog.costCents) e diz se ainda cabe no teto
 * `AI_DAILY_COST_CAP_CENTS`. Quando há teto configurado, falhas de leitura
 * bloqueiam novas chamadas para não ultrapassar o limite sem medição.
 */
@Injectable()
export class CostGuardService {
  private readonly logger = new Logger(CostGuardService.name);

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
    maximumCallCostCents: number,
    now: Date = new Date(),
  ): Promise<boolean> {
    const cap = this.capCents();
    if (
      cap <= 0 ||
      !Number.isFinite(maximumCallCostCents) ||
      maximumCallCostCents <= 0
    ) {
      this.logger.error(
        JSON.stringify({ event: 'ai_cost_guard_invalid_bound' }),
      );
      return false;
    }
    try {
      const spent = await this.spentToday(tenantId, now);
      const projected = spent + Math.ceil(maximumCallCostCents);
      const ok = projected <= cap;
      if (!ok) {
        this.logger.warn(
          JSON.stringify({
            event: 'ai_cost_guard_cap_exceeded',
            spentCents: spent,
            reservedCents: Math.ceil(maximumCallCostCents),
            capCents: cap,
          }),
        );
      }
      return ok;
    } catch (error) {
      const errorType = error instanceof Error ? error.name : 'unknown';
      this.logger.error(
        JSON.stringify({ event: 'ai_cost_guard_read_failed', errorType }),
      );
      return false;
    }
  }

  /** Gasto de hoje em cents; enforcement always uses a fresh database read. */
  async spentToday(tenantId: string, now: Date = new Date()): Promise<number> {
    const agg = await this.prisma.aiPromptLog.aggregate({
      _sum: { costCents: true },
      where: { tenantId, createdAt: { gte: startOfLocalDay(now) } },
    });
    return agg._sum.costCents ?? 0;
  }
}
