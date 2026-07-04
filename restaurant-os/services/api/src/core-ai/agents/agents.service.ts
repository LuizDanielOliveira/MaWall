import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { EvidenceService } from '../retrieval/evidence.service';
import { PatternService } from '../patterns/pattern.service';
import { ForecastService } from '../patterns/forecast.service';
import { ForecastAccuracyService } from '../patterns/forecast-accuracy.service';
import { FeedbackService } from '../feedback/feedback.service';
import { AutopilotService } from '../actions/autopilot.service';
import { ActionService } from '../actions/action.service';

/**
 * SINAPSE — a inteligência viva do Restaurant OS. NÃO é um rótulo cosmético:
 * cada "agente" é um SERVIÇO REAL que já roda, com uma função distinta. Este
 * serviço só reúne o status VIVO de cada um (números reais), para o sistema
 * mostrar o organismo trabalhando — o sangue correndo por todo lado.
 */

export type AgentState = 'alert' | 'working' | 'idle';

export interface AgentStatus {
  key: string;
  name: string;
  role: string;
  tone: string;
  state: AgentState;
  metric: string;
  detail: string;
}

@Injectable()
export class AgentsService {
  private readonly logger = new Logger(AgentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly evidence: EvidenceService,
    private readonly patterns: PatternService,
    private readonly forecast: ForecastService,
    private readonly forecastAccuracy: ForecastAccuracyService,
    private readonly feedback: FeedbackService,
    private readonly autopilot: AutopilotService,
    private readonly actions: ActionService,
  ) {}

  async roster(tenantId: string, branchId: string): Promise<AgentStatus[]> {
    const now = new Date();

    const [
      situation,
      profile,
      forecast,
      accuracy,
      evaluation,
      governance,
      pending,
      lastBriefing,
      chatCount,
    ] = await Promise.all([
      this.evidence.gather(tenantId, branchId, now).catch(() => null),
      this.patterns.getProfile(tenantId, branchId, now).catch(() => null),
      this.forecast.latest(tenantId, branchId, now).catch(() => null),
      this.forecastAccuracy.latest(tenantId, branchId).catch(() => null),
      this.feedback.evaluate(tenantId, branchId).catch(() => null),
      this.autopilot.getGovernance(tenantId, branchId).catch(() => null),
      this.actions.pending(tenantId, branchId, now).catch(() => []),
      this.prisma.aiDecisionLog
        .findFirst({
          where: { tenantId, branchId, decisionType: 'operational_briefing' },
          orderBy: { createdAt: 'desc' },
          select: { decisionData: true },
        })
        .catch(() => null),
      this.prisma.aiDecisionLog
        .count({
          where: {
            tenantId,
            branchId,
            decisionType: 'chat',
            createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
          },
        })
        .catch(() => 0),
    ]);

    const evidenceCount = situation?.evidence.length ?? 0;
    const riskLevel = situation?.riskLevel ?? 'NORMAL';
    const tableSignals =
      situation?.evidence.filter((e) => e.ref.startsWith('table:')).length ?? 0;

    const briefingData = (lastBriefing?.decisionData ?? null) as {
      grounded?: unknown[];
      source?: string;
    } | null;
    const recCount = Array.isArray(briefingData?.grounded)
      ? briefingData.grounded.length
      : 0;
    const source = briefingData?.source === 'llm' ? 'Claude' : 'regras';

    const enabledActions =
      governance?.actions.filter((a) => a.enabled).length ?? 0;
    const autoApplied =
      governance?.actions.reduce((sum, a) => sum + a.autoApplied, 0) ?? 0;

    const resolutionRate = evaluation?.resolution?.rate ?? null;
    const acceptanceRate = evaluation?.acceptanceRate ?? null;

    return [
      {
        key: 'sentinela',
        name: 'Sentinela',
        role: 'Percepção',
        tone: 'info',
        state: riskLevel !== 'NORMAL' ? 'alert' : evidenceCount > 0 ? 'working' : 'idle',
        metric: `${evidenceCount} sinais`,
        detail:
          tableSignals > 0
            ? `${tableSignals} mesa(s) pedindo atenção · risco ${riskLevel.toLowerCase()}`
            : `Lendo o salão · risco ${riskLevel.toLowerCase()}`,
      },
      {
        key: 'cronista',
        name: 'Cronista',
        role: 'Memória',
        tone: 'violet',
        state: (profile?.sessionsSampled ?? 0) >= 5 ? 'working' : 'idle',
        metric: profile?.stayOverallMin ? `${profile.stayOverallMin}min` : '—',
        detail: profile?.sessionsSampled
          ? `Aprendeu o padrão de ${profile.sessionsSampled} sessões`
          : 'Coletando o padrão da casa',
      },
      {
        key: 'oraculo',
        name: 'Oráculo',
        role: 'Previsão',
        tone: 'cyan',
        state:
          forecast?.fillsInMin != null ? 'alert' : forecast ? 'working' : 'idle',
        metric:
          forecast?.fillsInMin != null
            ? `lota ~${forecast.fillsInMin}min`
            : forecast
              ? `${forecast.windows[1]?.expectedFree ?? '—'} livres +60`
              : '—',
        detail:
          accuracy?.maeMesas != null
            ? `Mira ±${accuracy.maeMesas} mesas em ${accuracy.samples} medições`
            : 'Prevendo a próxima hora',
      },
      {
        key: 'estrategista',
        name: 'Estrategista',
        role: 'Decisão',
        tone: 'accent',
        state: pending.length > 0 ? 'alert' : recCount > 0 ? 'working' : 'idle',
        metric: `${recCount} recomend.`,
        detail:
          pending.length > 0
            ? `${pending.length} ação(ões) prontas · redação por ${source}`
            : `Analisando · redação por ${source}`,
      },
      {
        key: 'piloto',
        name: 'Piloto',
        role: 'Ação',
        tone: 'amber',
        state: enabledActions > 0 ? 'working' : 'idle',
        metric:
          enabledActions > 0 ? `${enabledActions} ligada(s)` : 'em espera',
        detail:
          autoApplied > 0
            ? `${autoApplied} ação(ões) aplicada(s) sozinho`
            : enabledActions > 0
              ? 'Pronto para agir no que você liberou'
              : 'Aguardando sua liberação',
      },
      {
        key: 'auditor',
        name: 'Auditor',
        role: 'Verificação',
        tone: 'success',
        state: (evaluation?.resolution?.observed ?? 0) > 0 ? 'working' : 'idle',
        metric:
          resolutionRate != null ? `${Math.round(resolutionRate * 100)}%` : '—',
        detail:
          acceptanceRate != null
            ? `${Math.round(acceptanceRate * 100)}% aceitação · confere o mundo real`
            : 'Medindo o que deu certo',
      },
    ];
  }
}
