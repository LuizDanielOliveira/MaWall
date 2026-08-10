import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service';
import { EvidenceService } from '../retrieval/evidence.service';
import { PatternService } from '../patterns/pattern.service';
import { ForecastService } from '../patterns/forecast.service';
import {
  ForecastAccuracyService,
  type ForecastAccuracy,
} from '../patterns/forecast-accuracy.service';
import { FeedbackService } from '../feedback/feedback.service';
import { AutopilotService } from '../actions/autopilot.service';
import { ActionService } from '../actions/action.service';
import { ProviderRouterService } from '../providers/provider-router.service';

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

export function isForecastDegraded(
  accuracy:
    | Pick<ForecastAccuracy, 'samples' | 'maeMesas' | 'directionalRate'>
    | null
    | undefined,
  totalTables: number,
): boolean {
  if (!accuracy || accuracy.samples < 30) return false;
  const poorDirection =
    accuracy.directionalRate != null && accuracy.directionalRate < 0.5;
  const excessiveError =
    accuracy.maeMesas != null &&
    accuracy.maeMesas > Math.max(2, totalTables * 0.25);
  return poorDirection || excessiveError;
}

@Injectable()
export class AgentsService {
  private readonly logger = new Logger(AgentsService.name);

  /**
   * O provedor de linguagem ATIVO, perguntado ao roteador.
   *
   * Antes de 10/08/2026 isto era `Boolean(config.get('ANTHROPIC_API_KEY'))` — a
   * chave de UM fornecedor, escolhida a dedo. Quando a operação passou a rodar
   * com OpenAI (`AI_PROVIDER=openai`, chave presente e válida), o zelador
   * continuou olhando para a Anthropic, não encontrou nada e anunciou "IA em
   * modo local". A tela lê esse texto e mostra "Degradada". Ou seja: o painel
   * de saúde da IA reprovava a IA por checar o fornecedor errado.
   *
   * Perguntar ao roteador é a única resposta que não envelhece: quem decide o
   * provedor é ele, e um fornecedor novo entra sem precisar lembrar de mexer
   * aqui.
   */
  private readonly provedorAtivo: string | null;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly evidence: EvidenceService,
    private readonly patterns: PatternService,
    private readonly forecast: ForecastService,
    private readonly forecastAccuracy: ForecastAccuracyService,
    private readonly feedback: FeedbackService,
    private readonly autopilot: AutopilotService,
    private readonly actions: ActionService,
    private readonly router: ProviderRouterService,
  ) {
    void config;
    this.provedorAtivo = this.router.descriptor('default')?.id ?? null;
  }

  private get llmConfigured(): boolean {
    return this.provedorAtivo !== null;
  }

  async roster(tenantId: string, branchId: string): Promise<AgentStatus[]> {
    const now = new Date();

    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const soon = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    const [
      situation,
      profile,
      forecast,
      accuracy,
      evaluation,
      governance,
      pending,
      lastBriefing,
      upcomingReservations,
      promptErrors,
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
      this.prisma.reservation
        .count({
          where: {
            tenantId,
            branchId,
            status: 'CONFIRMED',
            startsAt: { gte: new Date(now.getTime() - 15 * 60_000), lte: soon },
          },
        })
        .catch(() => 0),
      this.prisma.aiPromptLog
        .count({
          where: {
            tenantId,
            branchId,
            error: { not: null },
            createdAt: { gte: dayAgo },
          },
        })
        .catch(() => 0),
    ]);

    const evidenceCount = situation?.evidence.length ?? 0;
    const riskLevel = situation?.riskLevel ?? 'NORMAL';
    const tableSignals =
      situation?.evidence.filter((e) => e.ref.startsWith('table:')).length ?? 0;
    const paymentSignals =
      situation?.evidence.filter((e) => e.kind === 'table_payment').length ?? 0;
    const anomalies =
      situation?.evidence.filter((e) => /mais de \d+ dia/i.test(e.summary))
        .length ?? 0;

    const briefingData = (lastBriefing?.decisionData ?? null) as {
      grounded?: unknown[];
      refused?: unknown[];
      source?: string;
    } | null;
    const recCount = Array.isArray(briefingData?.grounded)
      ? briefingData.grounded.length
      : 0;
    const refusedCount = Array.isArray(briefingData?.refused)
      ? briefingData.refused.length
      : 0;
    const source = briefingData?.source === 'llm' ? 'Claude' : 'regras';

    const enabledActions =
      governance?.actions.filter((a) => a.enabled).length ?? 0;
    const autoApplied =
      governance?.actions.reduce((sum, a) => sum + a.autoApplied, 0) ?? 0;

    const resolutionRate = evaluation?.resolution?.rate ?? null;
    const acceptanceRate = evaluation?.acceptanceRate ?? null;
    const forecastDegraded = isForecastDegraded(
      accuracy,
      forecast?.totalTables ?? 0,
    );

    return [
      {
        key: 'sentinela',
        name: 'Sentinela',
        role: 'Percepção',
        tone: 'info',
        state:
          riskLevel !== 'NORMAL'
            ? 'alert'
            : evidenceCount > 0
              ? 'working'
              : 'idle',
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
          forecastDegraded || forecast?.fillsInMin != null
            ? 'alert'
            : forecast
              ? 'working'
              : 'idle',
        metric:
          forecast?.fillsInMin != null
            ? `lota ~${forecast.fillsInMin}min`
            : forecast
              ? `${forecast.windows[1]?.expectedFree ?? '—'} livres +60`
              : '—',
        detail:
          accuracy?.maeMesas != null
            ? `${forecastDegraded ? 'Mira degradada' : 'Mira'} ±${accuracy.maeMesas} mesas em ${accuracy.samples} medições`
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
      {
        key: 'guardiao',
        name: 'Guardião',
        role: 'Integridade',
        tone: 'danger',
        state: anomalies > 0 ? 'alert' : refusedCount > 0 ? 'working' : 'idle',
        metric: anomalies > 0 ? `${anomalies} anomalia(s)` : 'guard ok',
        detail:
          anomalies > 0
            ? 'Sinais fora da realidade — protege contra dado sujo'
            : `${refusedCount} afirmação(ões) barrada(s) por falta de evidência`,
      },
      {
        key: 'tesoureiro',
        name: 'Tesoureiro',
        role: 'Caixa',
        tone: 'success',
        state: paymentSignals > 0 ? 'alert' : 'idle',
        metric:
          paymentSignals > 0 ? `${paymentSignals} conta(s)` : 'sem pendência',
        detail:
          paymentSignals > 0
            ? 'Contas aguardando fechamento — olho no caixa'
            : 'Nenhuma conta esperando pagamento',
      },
      {
        key: 'anfitriao',
        name: 'Anfitrião',
        role: 'Reservas',
        tone: 'violet',
        state: upcomingReservations > 0 ? 'working' : 'idle',
        metric:
          upcomingReservations > 0
            ? `${upcomingReservations} chegando`
            : 'agenda livre',
        detail:
          upcomingReservations > 0
            ? 'Reservas confirmadas nas próximas 2h — prepare a mesa'
            : 'Sem reservas próximas',
      },
      {
        key: 'zelador',
        name: 'Zelador',
        role: 'Saúde do sistema',
        tone: 'info',
        // Prioridade máxima: sem a chave, a Sinapse inteira pensa "no seco".
        state:
          !this.llmConfigured || promptErrors > 0 || forecastDegraded
            ? 'alert'
            : 'working',
        metric: !this.llmConfigured
          ? 'IA em modo local'
          : promptErrors > 0
            ? `${promptErrors} falha(s) IA`
            : forecastDegraded
              ? 'previsão degradada'
              : profile && forecast
                ? 'tudo saudável'
                : 'aquecendo',
        detail: !this.llmConfigured
          ? 'Nenhum provedor de linguagem ativo — a Sinapse responde por regras. Defina AI_PROVIDER e a chave correspondente no deploy, e ligue o recurso em Configurações › Usuários › Recursos.'
          : promptErrors > 0
            ? 'Chamadas de IA falharam nas últimas 24h — vigiando'
            : forecastDegraded
              ? `Mira fora do limite: ±${accuracy?.maeMesas ?? '—'} mesas · ${accuracy?.directionalRate != null ? `${Math.round(accuracy.directionalRate * 100)}% de direção` : 'direção sem amostra'}. As previsões devem ser tratadas com cautela.`
              : `perfil ${profile ? 'ok' : 'coletando'} · previsão ${forecast ? 'ok' : 'coletando'} · mira ${accuracy?.maeMesas != null ? 'medida' : 'aguardando'}`,
      },
    ];
  }
}
