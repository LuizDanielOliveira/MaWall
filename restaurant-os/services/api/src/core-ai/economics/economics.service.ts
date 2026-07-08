import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { PatternService } from '../patterns/pattern.service';
import {
  aggregateEconomics,
  overallAvgTicketCents,
  type DecisionLike,
  type EconomicsReport,
} from './value';

/**
 * Camada econômica (Passo 3) — serviço. Lê os DESFECHOS observados das decisões
 * na janela + o ticket médio REAL da casa e devolve o impacto medido da IA:
 * quanto tempo protegido e R$ de giro se CONCRETIZARAM. Só leitura, sem LLM,
 * sem migração — reusa `decisionData.outcome` que já existe.
 */
@Injectable()
export class EconomicsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly patterns: PatternService,
  ) {}

  async report(
    tenantId: string,
    branchId: string,
    windowDays = 7,
    now: Date = new Date(),
  ): Promise<EconomicsReport> {
    const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
    const [profile, decisions] = await Promise.all([
      this.patterns.getProfile(tenantId, branchId, now).catch(() => null),
      this.prisma.aiDecisionLog.findMany({
        where: {
          tenantId,
          branchId,
          decisionType: 'operational_briefing',
          createdAt: { gte: since },
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: { decisionData: true },
      }),
    ]);

    const avgTicketCents = overallAvgTicketCents(profile?.ticketByDaypart);
    return aggregateEconomics(
      decisions.map((d) => (d.decisionData ?? {}) as DecisionLike),
      avgTicketCents,
      windowDays,
    );
  }
}
