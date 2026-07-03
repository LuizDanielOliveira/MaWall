import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import type { Statement } from '../guard/truth-guard';

/**
 * Aprendizado do CoreAI (Fase 7.5): transforma o dataset de feedback humano
 * (AiFeedback → AiDecisionLog.decisionData) em MEMÓRIA acionável por filial.
 * Não é fine-tuning: é re-ranking + contexto de prompt derivado de dados reais,
 * 100% auditável (cada ajuste aplicado fica registrado na própria decisão).
 */

export type LearningKind =
  | 'load'
  | 'deadline_breach'
  | 'ranking'
  | 'table'
  | 'salon'
  | 'other';

export interface KindLearning {
  kind: LearningKind;
  accepted: number;
  rejected: number;
  ignored: number;
  total: number;
  acceptanceRate: number | null;
}

export interface LearningProfile {
  windowDays: number;
  decisions: number;
  feedbacks: number;
  /** Tamanho da memória: decisões registradas + vereditos humanos. */
  memorySize: number;
  kinds: KindLearning[];
  recentNotes: Array<{ verdict: string; note: string; createdAt: Date }>;
  lastAdjustments: string[];
}

/** Extrai o "tipo" estável de uma afirmação a partir do prefixo das refs. */
export function statementKind(statement: Statement): LearningKind {
  const ref = statement.evidenceRefs[0] ?? '';
  const prefix = ref.split(':')[0];
  if (prefix === 'load') return 'load';
  if (prefix === 'deadline') return 'deadline_breach';
  if (prefix === 'rank') return 'ranking';
  if (prefix === 'table') return 'table';
  if (prefix === 'salon') return 'salon';
  return 'other';
}

const KIND_ORDER: LearningKind[] = [
  'load',
  'deadline_breach',
  'ranking',
  'table',
  'salon',
  'other',
];

@Injectable()
export class LearningService {
  constructor(private readonly prisma: PrismaService) {}

  async profile(
    tenantId: string,
    branchId: string,
    windowDays = 30,
  ): Promise<LearningProfile> {
    const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
    const where = { tenantId, branchId } as const;

    const [decisions, feedbacks, rows, lastDecision] = await Promise.all([
      this.prisma.aiDecisionLog.count({ where }),
      this.prisma.aiFeedback.count({ where }),
      this.prisma.aiFeedback.findMany({
        where: { ...where, createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          verdict: true,
          note: true,
          createdAt: true,
          decisionLog: { select: { decisionData: true } },
        },
      }),
      this.prisma.aiDecisionLog.findFirst({
        where: { ...where, decisionType: 'operational_briefing' },
        orderBy: { createdAt: 'desc' },
        select: { decisionData: true },
      }),
    ]);

    // Um veredito vale para cada tipo de afirmação presente naquele briefing
    // (o humano avaliou o briefing inteiro — atribuição honesta, não inventada).
    const byKind = new Map<LearningKind, KindLearning>();
    for (const kind of KIND_ORDER) {
      byKind.set(kind, { kind, accepted: 0, rejected: 0, ignored: 0, total: 0, acceptanceRate: null });
    }
    for (const row of rows) {
      const data = row.decisionLog?.decisionData as { grounded?: Statement[] } | null;
      const grounded = Array.isArray(data?.grounded) ? data.grounded : [];
      const kinds = new Set<LearningKind>(grounded.map(statementKind));
      if (kinds.size === 0) kinds.add('other');
      for (const kind of kinds) {
        const bucket = byKind.get(kind)!;
        bucket.total++;
        if (row.verdict === 'ACCEPTED') bucket.accepted++;
        else if (row.verdict === 'REJECTED') bucket.rejected++;
        else bucket.ignored++;
      }
    }
    for (const bucket of byKind.values()) {
      const judged = bucket.accepted + bucket.rejected;
      bucket.acceptanceRate = judged > 0 ? bucket.accepted / judged : null;
    }

    const recentNotes = rows
      .filter((row) => row.note && row.note.trim().length > 0)
      .slice(0, 5)
      .map((row) => ({ verdict: row.verdict, note: row.note!.trim(), createdAt: row.createdAt }));

    const lastData = lastDecision?.decisionData as { learning?: { adjustments?: string[] } } | null;
    const lastAdjustments = Array.isArray(lastData?.learning?.adjustments)
      ? lastData.learning.adjustments.filter((a): a is string => typeof a === 'string')
      : [];

    return {
      windowDays,
      decisions,
      feedbacks,
      memorySize: decisions + feedbacks,
      kinds: [...byKind.values()].filter((k) => k.total > 0 || k.kind !== 'other'),
      recentNotes,
      lastAdjustments,
    };
  }

  /**
   * Aplica o aprendizado sobre as afirmações JÁ validadas pelo guard:
   * tipos com rejeição consistente (≥3 vereditos, aceitação <34%) são
   * despriorizados (vão para o fim; warning→info). Afirmações CRITICAL
   * nunca são tocadas — segurança operacional acima de preferência.
   * Retorna as afirmações reordenadas + descrição auditável dos ajustes.
   */
  applyLearning(
    statements: Statement[],
    profile: LearningProfile,
  ): { statements: Statement[]; adjustments: string[] } {
    const lowKinds = new Map<LearningKind, KindLearning>();
    for (const kind of profile.kinds) {
      const judged = kind.accepted + kind.rejected;
      if (judged >= 3 && kind.acceptanceRate !== null && kind.acceptanceRate < 0.34) {
        lowKinds.set(kind.kind, kind);
      }
    }
    if (lowKinds.size === 0) return { statements, adjustments: [] };

    const adjustments: string[] = [];
    const kept: Statement[] = [];
    const demoted: Statement[] = [];
    for (const statement of statements) {
      const kind = statementKind(statement);
      const low = lowKinds.get(kind);
      if (!low || statement.severity === 'critical') {
        kept.push(statement);
        continue;
      }
      demoted.push(
        statement.severity === 'warning' ? { ...statement, severity: 'info' } : statement,
      );
    }
    for (const [kind, stats] of lowKinds) {
      if (demoted.some((s) => statementKind(s) === kind)) {
        adjustments.push(
          `${kind}: aceitação ${Math.round((stats.acceptanceRate ?? 0) * 100)}% em ${stats.accepted + stats.rejected} veredito(s) → prioridade reduzida`,
        );
      }
    }
    return { statements: [...kept, ...demoted], adjustments };
  }

  /** Resumo compacto do aprendizado para o prompt do Claude. */
  promptContext(profile: LearningProfile): string | null {
    const lines: string[] = [];
    for (const kind of profile.kinds) {
      const judged = kind.accepted + kind.rejected;
      if (judged >= 2 && kind.acceptanceRate !== null) {
        lines.push(
          `- Recomendações do tipo "${kind.kind}": ${Math.round(kind.acceptanceRate * 100)}% de aceitação humana (${judged} veredito(s))`,
        );
      }
    }
    for (const note of profile.recentNotes.slice(0, 3)) {
      lines.push(`- Nota do gestor (${note.verdict}): "${note.note}"`);
    }
    if (lines.length === 0) return null;
    return (
      'Aprendizado do feedback humano DESTA filial (adapte tom e prioridade; ' +
      'nunca omita riscos críticos):\n' + lines.join('\n')
    );
  }
}
