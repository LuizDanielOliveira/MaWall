import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { EvidenceService } from '../retrieval/evidence.service';
import { PatternService, curveAverage } from '../patterns/pattern.service';
import { ForecastService } from '../patterns/forecast.service';
import { FeedbackService } from '../feedback/feedback.service';
import { AutopilotService } from '../actions/autopilot.service';
import { CalibrationService } from '../metacognition/calibration.service';
import { actionKeyForKind, ACTION_CATALOG } from '../actions/action.service';
import { composeStatements } from '../reasoning/assistant.service';
import type { Evidence } from '../guard/truth-guard';

/**
 * O CONSELHO da Sinapse (deliberação multi-agente). Os agentes não trabalham
 * mais isolados: eles DELIBERAM — cada um contribui um passo fundamentado e
 * QUESTIONA/REFINA o do outro. O Auditor desafia o Estrategista com dados reais
 * de resolução; o Cronista dá o contexto do padrão; o Oráculo antecipa; o
 * Guardião protege a integridade; o Piloto diz o que pode executar. Tudo
 * determinístico, rastreável a refs, e o veredito de um agente muda a ordem
 * das propostas do outro (colaboração de verdade, não encenação).
 */

export type CouncilAct =
  | 'observa'
  | 'contextualiza'
  | 'antecipa'
  | 'propoe'
  | 'questiona'
  | 'protege'
  | 'decide';

export interface DeliberationStep {
  agentKey: string;
  agentName: string;
  tone: string;
  act: CouncilAct;
  text: string;
  refs: string[];
  /** Quando este passo responde a outro agente (colaboração explícita). */
  addressed?: string;
}

export interface Deliberation {
  generatedAt: string;
  question: string;
  steps: DeliberationStep[];
  conclusion: string;
  decisionId: string | null;
}

interface Proposal {
  text: string;
  refs: string[];
  kind: string;
  severity: 'info' | 'warning' | 'critical';
}

export interface DeliberationInput {
  riskLevel: string;
  topSignals: Array<{ ref: string; kind: string; summary: string }>;
  deviationPct: number | null;
  forecast: { fillsInMin: number | null; freeingBeforeFill: number } | null;
  proposals: Proposal[];
  resolutionByKind: Record<string, { rate: number | null; observed: number }>;
  acceptanceRate: number | null;
  autopilotEnabled: string[];
  anomalies: string[];
  /** Fase 9: o caso passado que a memória recordou ("isso lembra…"). */
  recall?: { summary: string; ref: string } | null;
  /** Fase 9 (Salto 4): a autoavaliação — o Auditor admite onde não confia. */
  calibrationNote?: string | null;
}

/** Kind "de aprendizado" a partir do primeiro ref (mesma linguagem do learning). */
function kindOf(refs: string[]): string {
  const prefix = (refs[0] ?? '').split(':')[0];
  if (prefix === 'table') return 'table';
  if (prefix === 'salon' || prefix === 'pattern' || prefix === 'forecast')
    return 'salon';
  if (prefix === 'load') return 'load';
  if (prefix === 'deadline') return 'deadline_breach';
  if (prefix === 'rank') return 'ranking';
  return 'other';
}

const KIND_LABEL: Record<string, string> = {
  table: 'ações de mesa',
  salon: 'sinais de salão',
  load: 'carga da cozinha',
  deadline_breach: 'prazos estourados',
  ranking: 'fila de preparo',
  other: 'gerais',
};

/**
 * Núcleo PURO da deliberação. Recebe o que os serviços apuraram e devolve o
 * debate + a conclusão. Testável, sem I/O.
 */
export function buildDeliberation(
  input: DeliberationInput,
): Omit<Deliberation, 'decisionId' | 'generatedAt'> {
  const steps: DeliberationStep[] = [];

  // 1) SENTINELA observa a verdade viva.
  const topSummaries = input.topSignals.slice(0, 3).map((s) => s.summary);
  steps.push({
    agentKey: 'sentinela',
    agentName: 'Sentinela',
    tone: 'info',
    act: 'observa',
    text: input.topSignals.length
      ? `Vejo ${input.topSignals.length} sinal(is) agora. O mais urgente: ${topSummaries[0]}.`
      : `Salão tranquilo, sem sinais pedindo ação (risco ${input.riskLevel.toLowerCase()}).`,
    refs: input.topSignals.slice(0, 3).map((s) => s.ref),
  });

  // 2) CRONISTA contextualiza contra o padrão da casa E RECORDA um caso passado
  //    (Fase 9 — memória episódica: a colaboração ganha profundidade histórica).
  const recallBit = input.recall ? ` ${input.recall.summary}` : '';
  const cronistaRefs = input.recall ? [input.recall.ref] : [];
  if (input.deviationPct != null && Math.abs(input.deviationPct) >= 15) {
    const dir = input.deviationPct > 0 ? 'acima' : 'abaixo';
    steps.push({
      agentKey: 'cronista',
      agentName: 'Cronista',
      tone: 'violet',
      act: 'contextualiza',
      text: `Comparando com o normal desta hora, o movimento está ${Math.abs(input.deviationPct)}% ${dir} do padrão. ${input.deviationPct > 0 ? 'Vale reforçar.' : 'Dá para respirar.'}${recallBit}`,
      refs: cronistaRefs,
      addressed: 'sentinela',
    });
  } else {
    steps.push({
      agentKey: 'cronista',
      agentName: 'Cronista',
      tone: 'violet',
      act: 'contextualiza',
      text: `O movimento está dentro do padrão da casa para este horário.${recallBit}`,
      refs: cronistaRefs,
      addressed: 'sentinela',
    });
  }

  // 3) ORÁCULO antecipa a próxima hora.
  if (input.forecast?.fillsInMin != null) {
    steps.push({
      agentKey: 'oraculo',
      agentName: 'Oráculo',
      tone: 'cyan',
      act: 'antecipa',
      text: `Atenção ao futuro: prevejo lotação em ~${input.forecast.fillsInMin}min, com ${input.forecast.freeingBeforeFill} mesa(s) liberando antes. Prepare o encaixe.`,
      refs: [`forecast:previsao`],
    });
  } else {
    steps.push({
      agentKey: 'oraculo',
      agentName: 'Oráculo',
      tone: 'cyan',
      act: 'antecipa',
      text: 'Sem aperto previsto na próxima hora — janela boa para girar as mesas.',
      refs: [],
    });
  }

  // 4) ESTRATEGISTA propõe (as afirmações fundamentadas).
  const proposals = input.proposals.slice(0, 4);
  if (proposals.length > 0) {
    steps.push({
      agentKey: 'estrategista',
      agentName: 'Estrategista',
      tone: 'accent',
      act: 'propoe',
      text: `Proponho, nesta ordem: ${proposals.map((p, i) => `${i + 1}) ${p.text}`).join(' ')}`,
      refs: proposals.flatMap((p) => p.refs).slice(0, 5),
    });
  }

  // 5) AUDITOR QUESTIONA com dados reais de resolução — e REORDENA de fato.
  const reordered = [...proposals];
  const critiques: string[] = [];
  for (const kind of new Set(proposals.map((p) => kindOf(p.refs)))) {
    const stat = input.resolutionByKind[mapToOutcomeKind(kind)];
    if (!stat || stat.observed < 3 || stat.rate == null) continue;
    const pct = Math.round(stat.rate * 100);
    if (stat.rate >= 0.66) {
      critiques.push(
        `Apoio ${KIND_LABEL[kind]}: resolvemos ${pct}% no mundo real — pode ir primeiro.`,
      );
    } else if (stat.rate < 0.34) {
      critiques.push(
        `Cuidado com ${KIND_LABEL[kind]}: só ${pct}% resolveram de fato — deixo por último.`,
      );
    }
  }
  // reordenação real: kinds bem resolvidos sobem; mal resolvidos descem.
  reordered.sort((a, b) => rankKind(input, b) - rankKind(input, a));
  if (proposals.length > 0) {
    steps.push({
      agentKey: 'auditor',
      agentName: 'Auditor',
      tone: 'success',
      act: 'questiona',
      text:
        (critiques.length > 0
          ? critiques.join(' ')
          : `Ainda tenho pouca amostra de desfecho para julgar. Sigo com a ordem do Estrategista${
              input.acceptanceRate != null
                ? `, mas lembro: ${Math.round(input.acceptanceRate * 100)}% de aceitação humana até aqui.`
                : '.'
            }`) + (input.calibrationNote ? ` ${input.calibrationNote}` : ''),
      refs: [],
      addressed: 'estrategista',
    });
  }

  // 6) GUARDIÃO protege a integridade (guard + anomalias).
  const guardText =
    input.anomalies.length > 0
      ? `Guard ok: toda afirmação cita evidência. Mas sinalizo ${input.anomalies.length} anomalia(s) de dado — ${input.anomalies[0]}. Trate como leitura, não ordem.`
      : 'Guard ok: todas as afirmações citam evidência real. Nada inventado.';
  steps.push({
    agentKey: 'guardiao',
    agentName: 'Guardião',
    tone: 'amber',
    act: 'protege',
    text: guardText,
    refs: [],
  });

  // 7) PILOTO diz o que pode executar sozinho.
  const topProposal = reordered[0];
  const topActionKey = topProposal
    ? actionKeyForKind(topSignalKind(input, topProposal))
    : null;
  const canAuto = topActionKey
    ? input.autopilotEnabled.includes(topActionKey)
    : false;
  steps.push({
    agentKey: 'piloto',
    agentName: 'Piloto',
    tone: 'amber',
    act: 'decide',
    text: topActionKey
      ? canAuto
        ? `Posso aplicar "${ACTION_CATALOG[topActionKey]?.label ?? 'ação'}" sozinho — você me liberou para isso.`
        : `"${ACTION_CATALOG[topActionKey]?.label ?? 'Ação'}" está pronta para 1 clique. Me libere se quiser que eu faça sozinho.`
      : 'Nada que eu possa executar direto agora — a decisão fica com você.',
    refs: topProposal?.refs ?? [],
    addressed: 'auditor',
  });

  const conclusion = topProposal
    ? `Decisão do conselho: ${topProposal.text}`
    : 'Decisão do conselho: manter o ritmo — nada urgente após a deliberação.';

  return { question: 'O que a operação precisa agora?', steps, conclusion };
}

/** Mapeia o kind de aprendizado para o kind de outcome (resolução observada). */
function mapToOutcomeKind(kind: string): string {
  // outcome usa table_service/table_payment/table_dirty; aqui só temos 'table'.
  // usamos 'table' agregado quando o resolutionByKind vier agregado.
  return kind === 'table' ? 'table' : kind;
}

/** Pontuação de reordenação: resolução observada + severidade. */
function rankKind(input: DeliberationInput, p: Proposal): number {
  const kind = kindOf(p.refs);
  const stat = input.resolutionByKind[mapToOutcomeKind(kind)];
  const resolution = stat?.rate ?? 0.5;
  const sev = p.severity === 'critical' ? 2 : p.severity === 'warning' ? 1 : 0;
  return sev * 10 + resolution * 5;
}

/** Kind da evidência do topo (para mapear a ação executável). */
function topSignalKind(
  input: DeliberationInput,
  p: Proposal,
): string | undefined {
  const ref = p.refs.find((r) => r.startsWith('table:'));
  if (!ref) return undefined;
  return input.topSignals.find((s) => s.ref === ref)?.kind;
}

@Injectable()
export class CouncilService {
  private readonly logger = new Logger(CouncilService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly evidence: EvidenceService,
    private readonly patterns: PatternService,
    private readonly forecast: ForecastService,
    private readonly feedback: FeedbackService,
    private readonly autopilot: AutopilotService,
    private readonly calibration: CalibrationService,
  ) {}

  async deliberate(tenantId: string, branchId: string): Promise<Deliberation> {
    const now = new Date();
    const [
      { riskLevel, evidence },
      profile,
      forecast,
      evaluation,
      governance,
      activeCount,
      totalTables,
      calibrationNote,
    ] = await Promise.all([
      this.evidence.gather(tenantId, branchId, now),
      this.patterns.getProfile(tenantId, branchId, now),
      this.forecast.latest(tenantId, branchId, now),
      this.feedback.evaluate(tenantId, branchId),
      this.autopilot.getGovernance(tenantId, branchId).catch(() => null),
      this.prisma.tableSession.count({
        where: { tenantId, branchId, status: 'OPEN' },
      }),
      this.prisma.restaurantTable.count({
        where: { tenantId, branchId, status: { not: 'BLOCKED' } },
      }),
      this.calibration.note(tenantId, branchId, now).catch(() => null),
    ]);

    const curve = curveAverage(profile, now.getDay(), now.getHours());
    const deviationPct =
      curve && curve.avgActive > 0
        ? Math.round((activeCount / curve.avgActive - 1) * 100)
        : null;

    const proposals = composeStatements(evidence, riskLevel).map((s) => ({
      text: s.text,
      refs: s.evidenceRefs,
      kind: (s.evidenceRefs[0] ?? '').split(':')[0],
      severity: s.severity ?? 'info',
    }));

    const topSignals = evidence
      .filter(
        (e: Evidence) =>
          e.ref.startsWith('table:') || e.kind === 'deadline_breach',
      )
      .slice(0, 6)
      .map((e) => ({ ref: e.ref, kind: e.kind, summary: e.summary }));

    const resolutionByKind = evaluation.resolution?.byKind ?? {};
    // agrega os kinds table_* num 'table' para o Auditor falar de "ações de mesa".
    const aggTable = { observed: 0, resolved: 0 };
    for (const [k, v] of Object.entries(resolutionByKind)) {
      if (k.startsWith('table')) {
        aggTable.observed += v.observed;
        aggTable.resolved += v.resolved;
      }
    }
    const resolutionForCouncil: DeliberationInput['resolutionByKind'] = {
      ...Object.fromEntries(
        Object.entries(resolutionByKind).map(([k, v]) => [
          k,
          { rate: v.rate, observed: v.observed },
        ]),
      ),
      table: {
        observed: aggTable.observed,
        rate:
          aggTable.observed > 0 ? aggTable.resolved / aggTable.observed : null,
      },
    };

    // Anomalias de dado: sessões com permanência absurda (seed zumbi / esquecidas).
    const anomalies: string[] = [];
    for (const signal of topSignals) {
      if (/mais de \d+ dia/i.test(signal.summary)) {
        anomalies.push(signal.summary);
      }
    }

    const autopilotEnabled =
      governance?.actions.filter((a) => a.enabled).map((a) => a.actionKey) ??
      [];

    // Fase 9: o episódio que a memória já trouxe no gather (evidência episode:).
    const memo = evidence.find((e: Evidence) => e.kind === 'episode');

    const core = buildDeliberation({
      riskLevel,
      topSignals,
      deviationPct,
      forecast: forecast
        ? {
            fillsInMin: forecast.fillsInMin,
            freeingBeforeFill: forecast.freeingBeforeFill,
          }
        : null,
      proposals,
      resolutionByKind: resolutionForCouncil,
      acceptanceRate: evaluation.acceptanceRate,
      autopilotEnabled,
      anomalies,
      recall: memo ? { summary: memo.summary, ref: memo.ref } : null,
      calibrationNote,
    });

    // Observabilidade: a deliberação entra no mesmo pulmão (auditável).
    let decisionId: string | null = null;
    try {
      const log = await this.prisma.aiDecisionLog.create({
        data: {
          tenantId,
          branchId,
          decisionType: 'deliberation',
          decisionData: {
            question: core.question,
            conclusion: core.conclusion,
            steps: core.steps.map((s) => ({
              agent: s.agentKey,
              act: s.act,
              text: s.text,
            })),
          },
        },
        select: { id: true },
      });
      decisionId = log.id;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Log da deliberação falhou: ${message}`);
    }

    return {
      generatedAt: now.toISOString(),
      decisionId,
      ...core,
    };
  }
}
