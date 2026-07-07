import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { PatternService } from '../patterns/pattern.service';
import { FeedbackService } from '../feedback/feedback.service';
import {
  buildBenchmark,
  type Benchmark,
  type BranchMetrics,
} from './benchmark';

/**
 * Benchmark multi-filial (Degrau 5) — serviço. Agrega o perfil operacional
 * ('branch-operating-profile', mantido fresco pelo PatternMonitor) e o eval da
 * IA de TODAS as filiais do tenant e compara contra a média da rede.
 *
 * Só leitura, zero LLM, sem persistência (agregação sob demanda). Para o dono
 * da conta / super-admin ver a rede inteira.
 */
@Injectable()
export class BenchmarkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly patterns: PatternService,
    private readonly feedback: FeedbackService,
  ) {}

  async compute(tenantId: string, now: Date = new Date()): Promise<Benchmark> {
    const branches = await this.prisma.branch.findMany({
      where: { tenantId },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });

    const metrics: BranchMetrics[] = await Promise.all(
      branches.map(async (br) => {
        const [profile, evaluation] = await Promise.all([
          this.patterns.getProfile(tenantId, br.id, now).catch(() => null),
          this.feedback.evaluate(tenantId, br.id).catch(() => null),
        ]);
        return {
          branchId: br.id,
          name: br.name,
          stayOverallMin: profile?.stayOverallMin ?? null,
          avgTicketCents: avgTicket(profile),
          acceptanceRate: evaluation?.acceptanceRate ?? null,
          resolutionRate: evaluation?.resolution?.rate ?? null,
          sessionsSampled: profile?.sessionsSampled ?? 0,
        };
      }),
    );

    return buildBenchmark(metrics, now);
  }
}

function avgTicket(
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
