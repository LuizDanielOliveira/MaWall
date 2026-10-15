import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { startOfLocalDay } from './cost-guard';

/**
 * Valida a estimativa maxima de uma chamada, sem franquia monetaria por conta.
 * O consumo continua registrado no gateway e nas reservas comerciais.
 * AI_DAILY_COST_CAP_CENTS e uma configuracao legada sem efeito de bloqueio.
 */
@Injectable()
export class CostGuardService {
  private readonly logger = new Logger(CostGuardService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** A chamada tem uma estimativa finita e positiva para contabilizacao? */
  withinBudget(
    _tenantId: string,
    maximumCallCostCents: number,
  ): Promise<boolean> {
    if (!Number.isFinite(maximumCallCostCents) || maximumCallCostCents <= 0) {
      this.logger.error(
        JSON.stringify({ event: 'ai_cost_guard_invalid_bound' }),
      );
      return Promise.resolve(false);
    }
    return Promise.resolve(true);
  }

  /** Gasto de hoje em centavos, apenas para observabilidade. */
  async spentToday(tenantId: string, now: Date = new Date()): Promise<number> {
    const agg = await this.prisma.aiPromptLog.aggregate({
      _sum: { costCents: true },
      where: { tenantId, createdAt: { gte: startOfLocalDay(now) } },
    });
    return agg._sum.costCents ?? 0;
  }
}
