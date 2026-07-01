import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { KitchenRankingService } from '../../kitchen/kitchen-ranking.service';
import type { Evidence } from '../guard/truth-guard';

export interface RetrievedEvidence {
  riskLevel: string;
  evidence: Evidence[];
}

/**
 * Retrieval do CoreAI (Fase 6): reúne EVIDÊNCIA estruturada e rastreável do
 * spine (projeções, prazos, ranking) — não vector-search de texto. Cada peça
 * tem um `ref` estável para o Guard validar. Só leitura, off-critical-path.
 */
@Injectable()
export class EvidenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ranking: KitchenRankingService,
  ) {}

  async gather(
    tenantId: string,
    branchId: string,
    now: Date = new Date(),
  ): Promise<RetrievedEvidence> {
    const [snapshot, breached, ranked] = await Promise.all([
      this.prisma.operationalMetricSnapshot.findFirst({
        where: { tenantId, branchId },
        orderBy: { capturedAt: 'desc' },
      }),
      this.prisma.operationalDeadline.findMany({
        where: { tenantId, branchId, status: 'BREACHED' },
        orderBy: { breachedAt: 'desc' },
        take: 10,
      }),
      this.ranking.rank(tenantId, branchId, now),
    ]);

    const evidence: Evidence[] = [];

    const riskLevel = snapshot?.riskLevel ?? 'NORMAL';
    evidence.push({
      ref: `load:${branchId}`,
      kind: 'load',
      summary: `Risco ${riskLevel}: ${snapshot?.pendingItems ?? 0} em preparo, ${snapshot?.lateItems ?? 0} atrasados, ${snapshot?.breachedDeadlines ?? 0} prazos estourados`,
    });

    for (const deadline of breached) {
      evidence.push({
        ref: `deadline:${deadline.id}`,
        kind: 'deadline_breach',
        summary: `Prazo estourado no item ${deadline.streamId}`,
      });
    }

    for (const item of ranked.slice(0, 3)) {
      const reason = item.factors.map((f) => f.detail).join(' · ');
      evidence.push({
        ref: `rank:${item.orderItemId}`,
        kind: 'ranking',
        summary: `${item.productName ?? 'Item'} (score ${item.score}): ${reason}`,
      });
    }

    return { riskLevel, evidence };
  }
}
