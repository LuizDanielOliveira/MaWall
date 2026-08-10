import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Activity,
  ArrowRight,
  BarChart3,
  BellRing,
  Boxes,
  BrainCircuit,
  BrainCog,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDot,
  Clock3,
  Database,
  Eye,
  FileClock,
  Gauge,
  History,
  LockKeyhole,
  Moon,
  MoreHorizontal,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Table2,
  TimerReset,
  TrendingUp,
  TriangleAlert,
  UtensilsCrossed,
  Users,
  X,
  Zap,
} from "lucide-react";
import {
  api,
  type AgentStatus,
  type AiRecommendationAction,
  type AiVerdict,
  type AssistantBriefing,
  type AssistantLearning,
  type AssistantResolution,
  type AutonomyLadder,
  type AutonomyLevel,
  type AutopilotGovernance,
  type Benchmark as BenchmarkData,
  type BrainOccupancyForecast,
  type BrainOperatingProfile,
  type BrainState,
  type DailySummary as DailySummaryData,
  type Deliberation,
  type EconomicsImpact,
  type Episode,
  type HypothesisSet,
  type InitiativeState,
  type LearningArm,
  type MenuMatrix,
  type ObservedAssociationArm,
  type RankedEpisode,
  type SelfAssessment,
  type StockForecast,
} from "../../lib/api";
import { usePermissions } from "../../auth/permissions";
import { formatCurrency } from "../../ui/formatters";
import {
  Badge,
  Button,
  EmptyState,
  Modal,
  Toggle,
} from "../../ui/components";
import { Benchmark } from "./Benchmark";
import { DailySummary } from "./DailySummary";
import { Discoveries } from "./Discoveries";
import { Initiative } from "./Initiative";
import { MemoryTimeline } from "./MemoryTimeline";
import { MenuEngineering } from "./MenuEngineering";
import { Metacognition } from "./Metacognition";
import { StockRisk } from "./StockRisk";
import { useBrainDashboard } from "./brain-dashboard-data";
import {
  AGENT_COLOR,
  AGENT_FALLBACK_ICON,
  AGENT_ICON,
  councilActLabel,
  SINAPSE_NAME,
} from "./agents";
import "./sinapse-command-center.css";

export type SinapseTab =
  | "now"
  | "forecast"
  | "memory"
  | "autonomy"
  | "health"
  | "audit";

type ModalKey =
  | "council"
  | "menu"
  | "stock"
  | "daily"
  | "benchmark"
  | "memory"
  | "metacognition"
  | "discoveries"
  | "initiative";

type AuditPhase =
  | "observed"
  | "inferred"
  | "proposed"
  | "waiting"
  | "executed"
  | "result"
  | "memory"
  | "failed"
  | "expired";

type DecisionEvent = {
  id: string;
  at: string;
  phase: AuditPhase;
  title: string;
  detail: string;
  source: string;
  refs: string[];
  confidence?: number | null;
  actionId?: string;
  tableId?: string;
  actionable?: boolean;
};

type AttentionItem = {
  id: string;
  tone: "critical" | "warning" | "neutral";
  title: string;
  reason: string;
  impact: string;
  confidence: number | null;
  evidence: string[];
  expiresAt?: string | null;
  tableId?: string;
  actionId?: string;
  allowed: boolean;
  kind: "action" | "briefing" | "nudge";
};

type BrainDashboardProps = {
  activeTab: SinapseTab;
  onActiveTabChange: (tab: SinapseTab) => void;
  token: string | null;
  realtimeActive: boolean;
  brain: BrainState | null;
  briefing: AssistantBriefing | null;
  learning: AssistantLearning | null;
  acceptanceRate: number | null;
  resolution: AssistantResolution | null;
  profile: BrainOperatingProfile | null;
  forecast: BrainOccupancyForecast | null;
  actionRecommendations: AiRecommendationAction[];
  agents: AgentStatus[];
  council: Deliberation | null;
  councilLoading: boolean;
  onDeliberate: () => void;
  menu: MenuMatrix | null;
  stock: StockForecast | null;
  daily: DailySummaryData | null;
  dailyLoading: boolean;
  onRefreshDaily: () => void;
  benchmark: BenchmarkData | null;
  episodes: Episode[];
  recall: RankedEpisode[];
  metacognition: SelfAssessment | null;
  hypotheses: HypothesisSet | null;
  initiative: InitiativeState | null;
  initiativeBusy: boolean;
  onInitiativeConfig: (patch: Partial<InitiativeState["config"]>) => void;
  learningArms: LearningArm[];
  observedAssociationArms: ObservedAssociationArm[];
  economics: EconomicsImpact | null;
  autonomy: AutonomyLadder | null;
  onOpenTable?: (tableId: string) => void;
  autopilot: AutopilotGovernance | null;
  autopilotBusy: boolean;
  autopilotError: string | null;
  onToggleAutopilot: (actionKey: string, enabled: boolean) => void;
  onEmergencyStopAutopilot: () => void;
  onResumeAutopilot: () => void;
  actionBusy: boolean;
  actionError: string | null;
  onApplyAction: (id: string) => void;
  onDismissAction: (id: string) => void;
  givenVerdict?: AiVerdict;
  feedbackPending: boolean;
  onFeedback: (verdict: AiVerdict) => void;
  /** A gaveta de conversa esta aberta? O botao alterna, entao precisa saber. */
  chatOpen: boolean;
  onEnterChat: () => void;
  onOpenCash?: () => void;
};

const ACTION_PERMISSION: Record<string, string> = {
  "table.request_bill": "bill.request_payment",
  "table.mark_clean": "table.manage",
  "kitchen.prioritize_ticket": "kitchen.item.start",
  "menu.pause_item": "product.manage",
  "inventory.create_purchase_draft": "inventory.manage",
};

const AUTONOMY_ORDER: AutonomyLevel[] = [
  "observe",
  "suggest",
  "assist",
  "confirm",
  "auto",
];

const TAB_ICONS: Record<SinapseTab, typeof Activity> = {
  now: Activity,
  forecast: TrendingUp,
  memory: BrainCog,
  autonomy: ShieldCheck,
  health: Gauge,
  audit: FileClock,
};

const PHASE_ICON: Record<AuditPhase, typeof Activity> = {
  observed: Eye,
  inferred: BrainCircuit,
  proposed: Sparkles,
  waiting: Clock3,
  executed: Zap,
  result: Check,
  memory: Database,
  failed: TriangleAlert,
  expired: TimerReset,
};

function validTime(value?: string | null): number {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatMoment(value?: string | null): string {
  if (!value || validTime(value) === 0) return "—";
  return new Date(value).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatRelative(value?: string | null): string {
  const timestamp = validTime(value);
  if (!timestamp) return "sem leitura";
  const elapsed = Math.max(0, Date.now() - timestamp);
  if (elapsed < 60_000) return "agora";
  if (elapsed < 3_600_000) return `há ${Math.floor(elapsed / 60_000)} min`;
  return new Date(timestamp).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function RelativeTime({ value }: { value?: string | null }) {
  const [, refresh] = useState(0);

  useEffect(() => {
    if (!value) return;
    const timer = window.setInterval(
      () => refresh((current) => current + 1),
      30_000,
    );
    return () => window.clearInterval(timer);
  }, [value]);

  return <>{formatRelative(value)}</>;
}

function percentage(value?: number | null): string {
  return value == null ? "não informada" : `${Math.round(value * 100)}%`;
}

function compactEvidence(refs: string[]): string[] {
  return [...new Set(refs.filter(Boolean))].slice(0, 5);
}

export function BrainDashboard(props: BrainDashboardProps) {
  const {
    activeTab,
    onActiveTabChange,
    token,
    realtimeActive,
    brain,
    briefing,
    learning,
    resolution,
    profile,
    forecast,
    actionRecommendations,
    agents,
    council,
    councilLoading,
    onDeliberate,
    menu,
    stock,
    daily,
    dailyLoading,
    onRefreshDaily,
    benchmark,
    episodes,
    recall,
    metacognition,
    hypotheses,
    initiative,
    initiativeBusy,
    onInitiativeConfig,
    learningArms,
    observedAssociationArms,
    economics,
    autonomy,
    onOpenTable,
    autopilot,
    autopilotBusy,
    autopilotError,
    onToggleAutopilot,
    onEmergencyStopAutopilot,
    onResumeAutopilot,
    actionBusy,
    actionError,
    onApplyAction,
    onDismissAction,
    givenVerdict,
    feedbackPending,
    onFeedback,
    chatOpen,
    onEnterChat,
    onOpenCash,
  } = props;
  const { t } = useTranslation();
  const { can } = usePermissions();
  const data = useBrainDashboard(token, brain, realtimeActive);
  const setActiveTab = onActiveTabChange;
  const [activeModal, setActiveModal] = useState<ModalKey | null>(null);
  const [showAllAgents, setShowAllAgents] = useState(false);

  const branchQuery = useQuery({
    queryKey: ["branch", "current"],
    queryFn: () => api.branchesCurrent(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
  });
  const laborQuery = useQuery({
    queryKey: ["assistant", "labor-plan"],
    queryFn: () => api.aiLaborPlan(token as string),
    enabled: Boolean(token && activeTab === "forecast"),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });

  const degraded =
    briefing?.source === "deterministic" ||
    agents.some(
      (agent) =>
        agent.key === "zelador" && /modo local|local mode/i.test(agent.metric),
    );
  /**
   * A CAUSA, vinda do servidor. Sem ela a tela so sabia afirmar o estado
   * ("Fallback deterministico") e deixava o dono adivinhando entre chave
   * ausente, recurso desligado, orcamento estourado e provedor sem saldo:
   * quatro problemas com quatro consertos diferentes, um deles fora do
   * sistema. O motivo mora no log do servidor, onde quem opera nao chega.
   */
  const engine = briefing?.engine ?? null;
  const activeAgents = agents.filter((agent) => agent.state !== "idle");
  const pilotActing = agents.some(
    (agent) => agent.key === "piloto" && agent.state === "working",
  );
  const pendingActions = actionRecommendations.filter(
    (action) => action.status === "PENDING",
  );
  const sinapseState = degraded
    ? "degraded"
    : pendingActions.length > 0
      ? "waiting"
      : pilotActing
        ? "acting"
        : activeAgents.length > 0
          ? "investigating"
          : "observing";
  const lastRead = brain?.capturedAt ?? briefing?.generatedAt ?? null;

  const statusSentence = useMemo(() => {
    if (data.shiftState === "closed") {
      return t(
        "brain.sinapse.state.closedShift",
        "Nenhum turno aberto. A Sinapse está em observação e verificando a integridade do sistema.",
      );
    }
    if (degraded) {
      // A causa vinda do servidor VENCE a frase generica: ela ja e uma frase
      // inteira, diz o que esta errado E onde se conserta. A generica fica
      // como piso para servidor antigo, que ainda nao manda o bloco.
      if (engine?.reason) return engine.reason;
      return t(
        "brain.sinapse.state.degraded",
        "O motor de linguagem está indisponível. A operação continua protegida pelo modo determinístico.",
      );
    }
    if (brain?.riskLevel === "CRITICAL" || brain?.riskLevel === "OVERLOAD") {
      return t(
        "brain.sinapse.state.critical",
        "A operação exige atenção. A Sinapse está reunindo evidências e priorizando as decisões de maior impacto.",
      );
    }
    if (forecast?.fillsInMin != null) {
      return t("brain.sinapse.state.forecast", {
        defaultValue:
          "Operação estável. A Sinapse acompanha o salão e prevê pressão de ocupação em {{minutes}} minutos.",
        minutes: forecast.fillsInMin,
      });
    }
    if (data.metrics.mesasEmAtencao > 0) {
      return t("brain.sinapse.state.attention", {
        defaultValue:
          "A Sinapse acompanha {{count}} pontos de atenção e mantém as decisões humanas em primeiro plano.",
        count: data.metrics.mesasEmAtencao,
      });
    }
    return t(
      "brain.sinapse.state.calm",
      "Operação tranquila. A Sinapse observa salão, produção e caixa sem alertas críticos neste momento.",
    );
  }, [
    brain?.riskLevel,
    data.metrics.mesasEmAtencao,
    data.shiftState,
    degraded,
    engine?.reason,
    forecast?.fillsInMin,
    t,
  ]);

  const auditEvents = useMemo<DecisionEvent[]>(() => {
    const events: DecisionEvent[] = [];
    if (brain) {
      const activeStages = brain.stages
        .filter((stage) => stage.count > 0)
        .map((stage) => `${stage.label}: ${stage.count}`)
        .join(" · ");
      events.push({
        id: `observed:${brain.capturedAt}`,
        at: brain.capturedAt,
        phase: "observed",
        title: t("brain.sinapse.timeline.observedTitle", {
          defaultValue: "{{count}} eventos processados",
          count: brain.pulse,
        }),
        detail:
          activeStages ||
          t(
            "brain.sinapse.timeline.noOperationalEvents",
            "Nenhum evento operacional ativo na leitura atual.",
          ),
        source: t("brain.sinapse.source.eventBus", "Event bus operacional"),
        refs: brain.stages
          .filter((stage) => stage.count > 0)
          .map((stage) => `stage:${stage.id}`),
      });
    }
    if (forecast) {
      events.push({
        id: `forecast:${forecast.generatedAt}`,
        at: forecast.generatedAt,
        phase: "inferred",
        title:
          forecast.fillsInMin == null
            ? t(
                "brain.sinapse.timeline.forecastStable",
                "Previsão sem pressão de ocupação",
              )
            : t("brain.sinapse.timeline.forecastPressure", {
                defaultValue: "Pressão prevista em {{minutes}} minutos",
                minutes: forecast.fillsInMin,
              }),
        detail: t("brain.sinapse.timeline.forecastEvidence", {
          defaultValue:
            "{{active}} mesas ativas, {{total}} no total e {{free}} liberações antes do pico.",
          active: forecast.activeNow,
          total: forecast.totalTables,
          free: forecast.freeingBeforeFill,
        }),
        source: t("brain.sinapse.source.forecast", "Modelo de ocupação"),
        confidence: forecast.confidence,
        refs: [
          `forecast:${forecast.generatedAt}`,
          ...(profile ? [`profile:v${profile.version}`] : []),
        ],
      });
    }
    for (const [index, recommendation] of (
      briefing?.recommendations ?? []
    ).entries()) {
      events.push({
        id: `briefing:${briefing?.decisionId}:${index}`,
        at: briefing?.generatedAt ?? "",
        phase: "proposed",
        title: t(
          "brain.sinapse.timeline.recommendation",
          "Recomendação operacional preparada",
        ),
        detail: recommendation.text,
        source:
          briefing?.source === "llm"
            ? t("brain.sinapse.source.llm", "Motor de linguagem")
            : t(
                "brain.sinapse.source.deterministic",
                "Regras determinísticas",
              ),
        refs: recommendation.evidenceRefs,
        actionable: index === 0 && !givenVerdict,
      });
    }
    for (const action of pendingActions) {
      const permission =
        ACTION_PERMISSION[action.actionKey] ?? "report.view";
      events.push({
        id: `action:${action.id}`,
        at: action.createdAt,
        phase: "waiting",
        title: action.title,
        detail: action.description,
        source: t(
          "brain.sinapse.source.policy",
          "Policy engine · aprovação humana",
        ),
        refs: compactEvidence([
          action.actionData.ref,
          `decision:${action.actionData.decisionId}`,
        ]),
        actionId: action.id,
        tableId: action.actionData.tableId,
        actionable: can(permission),
      });
    }
    for (const episode of episodes.slice(0, 8)) {
      if (episode.action) {
        events.push({
          id: `executed:${episode.id}`,
          at: episode.at,
          phase: "executed",
          title:
            episode.action.title ??
            t(
              "brain.sinapse.timeline.actionRegistered",
              "Ação operacional registrada",
            ),
          detail: t("brain.sinapse.timeline.executedBy", {
            defaultValue: "Executada por {{actor}} · gatilho: {{trigger}}",
            actor: episode.action.by,
            trigger: episode.trigger,
          }),
          source: t("brain.sinapse.source.audit", "Registro de auditoria"),
          refs: compactEvidence([
            episode.action.ref ?? "",
            ...episode.context.evidenceRefs,
          ]),
        });
      }
      events.push({
        id: `memory:${episode.id}`,
        at: episode.at,
        phase: episode.outcome.resolved ? "result" : "memory",
        title: episode.outcome.resolved
          ? t(
              "brain.sinapse.timeline.resultConfirmed",
              "Resultado observado e registrado",
            )
          : t(
              "brain.sinapse.timeline.memoryRegistered",
              "Episódio registrado na memória",
            ),
        detail: episode.outcome.resolved
          ? t("brain.sinapse.timeline.resolvedIn", {
              defaultValue: "Resolvido em {{minutes}} minutos · {{note}}",
              minutes: episode.outcome.minutesToResolve ?? "—",
              note: episode.context.note,
            })
          : episode.context.note,
        source: t("brain.sinapse.source.memory", "Memória episódica"),
        refs: episode.context.evidenceRefs,
      });
    }
    return events
      .filter((event) => validTime(event.at) > 0)
      .sort((a, b) => validTime(b.at) - validTime(a.at))
      .slice(0, 18);
  }, [
    brain,
    briefing,
    can,
    episodes,
    forecast,
    givenVerdict,
    pendingActions,
    profile,
    t,
  ]);

  const attentionItems = useMemo<AttentionItem[]>(() => {
    const items: AttentionItem[] = pendingActions.map((action) => {
      const permission =
        ACTION_PERMISSION[action.actionKey] ?? "report.view";
      return {
        id: `action:${action.id}`,
        tone: "warning",
        title: action.title,
        reason: action.description,
        impact: t(
          "brain.sinapse.attention.impactUnknown",
          "Impacto ainda não quantificado pelo contrato atual.",
        ),
        confidence: null,
        evidence: compactEvidence([
          action.actionData.ref,
          `decision:${action.actionData.decisionId}`,
        ]),
        expiresAt: action.expiresAt,
        tableId: action.actionData.tableId,
        actionId: action.id,
        allowed: can(permission),
        kind: "action" as const,
      };
    });
    const criticalBriefing = (briefing?.recommendations ?? []).find(
      (recommendation) => recommendation.severity === "critical",
    );
    if (criticalBriefing && !givenVerdict) {
      items.push({
        id: `briefing:${briefing?.decisionId}`,
        tone: "critical",
        title: t(
          "brain.sinapse.attention.criticalRecommendation",
          "Recomendação crítica aguardando resposta",
        ),
        reason: criticalBriefing.text,
        impact: t(
          "brain.sinapse.attention.reviewImpact",
          "Revise a evidência antes de agir ou ignorar.",
        ),
        confidence: null,
        evidence: criticalBriefing.evidenceRefs,
        allowed: true,
        kind: "briefing",
      });
    }
    for (const nudge of (initiative?.nudges ?? [])
      .filter((item) => item.severity !== "INFO")
      .slice(0, 2)) {
      items.push({
        id: `nudge:${nudge.id}`,
        tone: nudge.severity === "CRITICAL" ? "critical" : "warning",
        title: nudge.title,
        reason: nudge.message,
        impact: t(
          "brain.sinapse.attention.nudgeImpact",
          "Atenção solicitada pela política de alertas da unidade.",
        ),
        confidence: null,
        evidence: nudge.refs,
        allowed: false,
        kind: "nudge",
      });
    }
    return items.slice(0, 6);
  }, [briefing, can, givenVerdict, initiative?.nudges, pendingActions, t]);

  const indicators = [
    {
      id: "events",
      value: brain?.pulse ?? 0,
      label: t(
        "brain.sinapse.metric.events",
        "Eventos processados nos últimos 10 minutos",
      ),
      context: lastRead
        ? t("brain.sinapse.metric.readAt", {
            defaultValue: "Leitura {{time}}",
            time: formatMoment(lastRead),
          })
        : t("brain.sinapse.metric.noRead", "Sem leitura disponível"),
    },
    {
      id: "investigations",
      value: activeAgents.length,
      label: t(
        "brain.sinapse.metric.investigations",
        "Investigações em andamento",
      ),
      context:
        activeAgents
          .slice(0, 2)
          .map((agent) => agent.name)
          .join(" · ") ||
        t("brain.sinapse.metric.noInvestigations", "Nenhuma neste momento"),
    },
    {
      id: "decisions",
      value: attentionItems.filter(
        (item) => item.kind === "action" || item.kind === "briefing",
      ).length,
      label: t(
        "brain.sinapse.metric.decisions",
        "Decisões aguardando uma pessoa",
      ),
      context: t(
        "brain.sinapse.metric.humanGate",
        "Policy engine e permissões aplicados",
      ),
    },
    {
      id: "outcomes",
      value: resolution?.resolved ?? 0,
      label: t(
        "brain.sinapse.metric.outcomes",
        "Ações com resultado confirmado",
      ),
      context: resolution?.observed
        ? t("brain.sinapse.metric.observed", {
            defaultValue: "{{resolved}} de {{observed}} observadas",
            resolved: resolution.resolved,
            observed: resolution.observed,
          })
        : t("brain.sinapse.metric.noOutcomes", "Sem amostra suficiente"),
    },
  ].filter((indicator) => indicator.value > 0);

  const displayedAgents = showAllAgents ? agents : activeAgents;

  return (
    <div className="syn-center" data-sinapse-state={sinapseState}>
      <header className="syn-head">
        <div className="syn-head-copy">
          <span className="syn-eyebrow">
            <BrainCircuit size={14} aria-hidden="true" />
            {t("brain.sinapse.kicker", "IA operacional")}
          </span>
          <div className="syn-title-row">
            <h2>{SINAPSE_NAME}</h2>
            <span className={`syn-state is-${sinapseState}`}>
              <i aria-hidden="true" />
              {t(
                `brain.sinapse.state.${sinapseState}`,
                sinapseState === "degraded"
                  ? "Degradada"
                  : sinapseState === "waiting"
                    ? "Aguardando decisão"
                    : sinapseState === "acting"
                      ? "Agindo"
                      : sinapseState === "investigating"
                        ? "Investigando"
                        : "Observando",
              )}
            </span>
          </div>
          <div className="syn-head-meta">
            <span>
              <Clock3 size={13} aria-hidden="true" />
              {t("brain.sinapse.lastReadLabel", "Última leitura")}{" "}
              <RelativeTime value={lastRead} />
            </span>
            <span className={degraded ? "is-degraded" : "is-connected"}>
              <CircleDot size={13} aria-hidden="true" />
              {degraded
                ? // O motivo curto no lugar do rotulo: "Fallback determinístico"
                  // descreve o COMPORTAMENTO, e o que falta saber e a CAUSA.
                  (engine?.reasonShort ??
                  t("brain.sinapse.engine.fallback", "Fallback determinístico"))
                : briefing?.source === "llm"
                  ? t("brain.sinapse.engine.connected", "LLM conectado")
                  : t(
                      "brain.sinapse.engine.observing",
                      "Motor em observação",
                    )}
            </span>
            <span>
              <Database size={13} aria-hidden="true" />
              {branchQuery.data?.name ??
                t("brain.sinapse.branchFallback", "Unidade atual")}
            </span>
          </div>
        </div>

        <div className="syn-head-actions">
          {/*
            O botao agora ALTERNA a gaveta, entao ele precisa dizer em que
            estado esta. Um botao que so abre, num painel onde o alvo continua
            visivel ao lado, deixa quem usa clicando de novo sem efeito
            aparente. `aria-expanded` conta a mesma coisa para leitor de tela.
          */}
          <Button
            variant={chatOpen ? "primary" : "secondary"}
            icon={<Sparkles size={15} />}
            onClick={onEnterChat}
            aria-expanded={chatOpen}
            data-sinapse-toggle-chat
          >
            {chatOpen
              ? t("brain.sinapse.askClose", "Fechar conversa")
              : t("brain.sinapse.ask", "Perguntar à Sinapse")}
          </Button>
          <details className="syn-more">
            <summary
              aria-label={t(
                "brain.sinapse.more",
                "Mais áreas da inteligência",
              )}
            >
              <MoreHorizontal size={18} aria-hidden="true" />
            </summary>
            <div className="syn-more-menu">
              <MenuAction
                icon={<CalendarDays size={15} />}
                label={
                  dailyLoading
                    ? t(
                        "brain.sinapse.menu.dailyLoading",
                        "Gerando resumo do dia…",
                      )
                    : t("brain.sinapse.menu.daily", "Resumo do dia")
                }
                disabled={dailyLoading}
                onClick={() => {
                  setActiveModal("daily");
                  if (!daily) onRefreshDaily();
                }}
              />
              <MenuAction
                icon={<Users size={15} />}
                label={
                  councilLoading
                    ? t(
                        "brain.sinapse.menu.councilLoading",
                        "Conselho deliberando…",
                      )
                    : t("brain.sinapse.menu.council", "Conselho")
                }
                disabled={councilLoading}
                onClick={() => {
                  setActiveModal("council");
                  if (!council) onDeliberate();
                }}
              />
              {metacognition && (
                <MenuAction
                  icon={<Gauge size={15} />}
                  label={t(
                    "brain.sinapse.menu.confidence",
                    "Confiança e limites",
                  )}
                  onClick={() => setActiveModal("metacognition")}
                />
              )}
              {initiative && (
                <MenuAction
                  icon={<BellRing size={15} />}
                  label={t(
                    "brain.sinapse.menu.autonomyAlerts",
                    "Autonomia e alertas",
                  )}
                  onClick={() => setActiveModal("initiative")}
                />
              )}
              <MenuAction
                icon={<FileClock size={15} />}
                label={t(
                  "brain.sinapse.menu.audit",
                  "Histórico e auditoria",
                )}
                onClick={() => setActiveTab("audit")}
              />
              {menu && (
                <MenuAction
                  icon={<UtensilsCrossed size={15} />}
                  label={t("brain.sinapse.menu.menu", "Engenharia de cardápio")}
                  onClick={() => setActiveModal("menu")}
                />
              )}
              {stock && (
                <MenuAction
                  icon={<Boxes size={15} />}
                  label={t("brain.sinapse.menu.stock", "Risco de estoque")}
                  onClick={() => setActiveModal("stock")}
                />
              )}
              {benchmark && benchmark.branches > 1 && (
                <MenuAction
                  icon={<BarChart3 size={15} />}
                  label={t("brain.sinapse.menu.benchmark", "Benchmark de unidades")}
                  onClick={() => setActiveModal("benchmark")}
                />
              )}
            </div>
          </details>
        </div>
      </header>

      <section className="syn-editorial" aria-label={statusSentence}>
        <div>
          <span>
            <Activity size={17} aria-hidden="true" />
          </span>
          <p>{statusSentence}</p>
        </div>
        {/*
          ONDE SE CONSERTA, ao lado do que esta errado. Sem isto, a causa vira
          mais um texto para ler: quem descobre que o provedor esta sem credito
          ainda precisa saber para onde ir. Link externo abre em aba nova para
          nao derrubar o turno de quem esta operando.
        */}
        {degraded && engine?.fix && (
          <div className="syn-editorial-actions">
            <a
              className="syn-link-button is-primary"
              href={engine.fix.href}
              {...(engine.fix.href.startsWith("http")
                ? { target: "_blank", rel: "noreferrer noopener" }
                : {})}
            >
              {engine.fix.label}
            </a>
          </div>
        )}
        {data.shiftState === "closed" && (
          <div className="syn-editorial-actions">
            <button
              type="button"
              className="syn-link-button is-primary"
              disabled={!onOpenCash}
              onClick={onOpenCash}
            >
              {t("brain.sinapse.openShift", "Abrir turno")}
            </button>
            {/* O botao de demonstracao saiu junto com o universo: ele existia
                so para abrir aquele grafo em modo demo, e sem ele nao teria
                para onde levar. */}
            <button
              type="button"
              className="syn-link-button"
              disabled={!onOpenCash}
              onClick={onOpenCash}
            >
              {t("brain.sinapse.lastShift", "Ver último turno")}
            </button>
          </div>
        )}
      </section>

      {indicators.length > 0 ? (
        <section
          className="syn-metrics"
          aria-label={t(
            "brain.sinapse.metricsAria",
            "Indicadores da Sinapse",
          )}
        >
          {indicators.map((indicator) => (
            <article key={indicator.id}>
              <strong>{indicator.value}</strong>
              <span>{indicator.label}</span>
              <small>{indicator.context}</small>
            </article>
          ))}
        </section>
      ) : (
        <p className="syn-quiet-state">
          <Check size={16} aria-hidden="true" />
          {t(
            "brain.sinapse.noCounters",
            "Sem investigações, aprovações ou resultados pendentes nesta leitura.",
          )}
        </p>
      )}

      <section className="syn-agents" aria-labelledby="syn-agents-title">
        <header>
          <div>
            <span>
              <Users size={15} aria-hidden="true" />
            </span>
            <div>
              <strong id="syn-agents-title">
                {t("brain.sinapse.agents.title", "Agentes em atividade")}
              </strong>
              <small>
                {activeAgents.length > 0
                  ? t("brain.sinapse.agents.activeCount", {
                      defaultValue: "{{count}} trabalhando nesta leitura",
                      count: activeAgents.length,
                    })
                  : t(
                      "brain.sinapse.agents.calm",
                      "Nenhum handoff ativo agora",
                    )}
              </small>
            </div>
          </div>
          {agents.length > activeAgents.length && (
            <button
              type="button"
              onClick={() => setShowAllAgents((current) => !current)}
              aria-expanded={showAllAgents}
            >
              {showAllAgents
                ? t("brain.sinapse.agents.activeOnly", "Ver ativos")
                : t("brain.sinapse.agents.all", "Ver todos os agentes")}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          )}
        </header>
        {displayedAgents.length > 0 ? (
          <div className="syn-agent-track">
            {displayedAgents.map((agent, index) => {
              const Icon = AGENT_ICON[agent.key] ?? AGENT_FALLBACK_ICON;
              const color =
                AGENT_COLOR[agent.tone] ?? "var(--ros-brand-action)";
              return (
                <div
                  key={agent.key}
                  className={`syn-agent is-${agent.state}`}
                  style={
                    {
                      "--syn-agent": color,
                      "--syn-agent-index": index,
                    } as CSSProperties
                  }
                  title={agent.detail}
                >
                  <span>
                    <Icon size={15} aria-hidden="true" />
                  </span>
                  <div>
                    <strong>{agent.name}</strong>
                    <small>
                      {agent.state === "working"
                        ? t("brain.sinapse.agents.working", "analisando")
                        : agent.state === "alert"
                          ? t("brain.sinapse.agents.verifying", "verificando")
                          : t("brain.sinapse.agents.waiting", "esperando")}
                      {" · "}
                      {agent.metric}
                    </small>
                  </div>
                  {index < displayedAgents.length - 1 && (
                    <i aria-hidden="true" />
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <span className="syn-agent-empty">
            {t(
              "brain.sinapse.agents.empty",
              "A Sinapse permanece observando e ativa agentes apenas quando necessário.",
            )}
          </span>
        )}
      </section>

      <nav
        className="syn-tabs"
        role="tablist"
        aria-label={t(
          "brain.sinapse.tabs.aria",
          "Áreas da inteligência operacional",
        )}
      >
        {(
          [
            "now",
            "forecast",
            "memory",
            "autonomy",
            "health",
            "audit",
          ] as SinapseTab[]
        ).map((tab) => {
          const Icon = TAB_ICONS[tab];
          return (
            <button
              key={tab}
              type="button"
              id={`syn-tab-${tab}`}
              role="tab"
              aria-selected={activeTab === tab}
              aria-controls={`syn-panel-${tab}`}
              tabIndex={activeTab === tab ? 0 : -1}
              className={activeTab === tab ? "is-active" : undefined}
              onClick={() => setActiveTab(tab)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft")
                  return;
                event.preventDefault();
                const order: SinapseTab[] = [
                  "now",
                  "forecast",
                  "memory",
                  "autonomy",
                  "health",
                  "audit",
                ];
                const delta = event.key === "ArrowRight" ? 1 : -1;
                const next =
                  order[
                    (order.indexOf(tab) + delta + order.length) % order.length
                  ];
                setActiveTab(next);
                window.requestAnimationFrame(() =>
                  document.getElementById(`syn-tab-${next}`)?.focus(),
                );
              }}
            >
              <Icon size={15} aria-hidden="true" />
              {t(
                `brain.sinapse.tabs.${tab}`,
                tab === "now"
                  ? "Agora"
                  : tab === "forecast"
                    ? "Previsão"
                    : tab === "memory"
                      ? "Memória"
                      : tab === "autonomy"
                        ? "Autonomia"
                        : tab === "health"
                          ? "Saúde do sistema"
                          : "Auditoria",
              )}
            </button>
          );
        })}
      </nav>

      <div
        id={`syn-panel-${activeTab}`}
        className="syn-tab-panel"
        role="tabpanel"
        aria-labelledby={`syn-tab-${activeTab}`}
      >
        {activeTab === "now" && (
          <NowPanel
            events={auditEvents}
            attention={attentionItems}
            actionBusy={actionBusy}
            actionError={actionError}
            feedbackPending={feedbackPending}
            onApplyAction={onApplyAction}
            onDismissAction={onDismissAction}
            onFeedback={onFeedback}
            onAdjust={onEnterChat}
            onOpenTable={onOpenTable}
          />
        )}
        {activeTab === "forecast" && (
          <ForecastPanel
            forecast={forecast}
            profile={profile}
            laborPlan={laborQuery.data ?? null}
            stock={stock}
            menu={menu}
            onOpenStock={() => setActiveModal("stock")}
            onOpenMenu={() => setActiveModal("menu")}
          />
        )}
        {activeTab === "memory" && (
          <MemoryPanel
            learning={learning}
            recall={recall}
            episodes={episodes}
            economics={economics}
            learningArms={learningArms}
            observedAssociationArms={observedAssociationArms}
            onOpenMemory={() => setActiveModal("memory")}
          />
        )}
        {activeTab === "autonomy" && (
          <AutonomyPanel
            autonomy={autonomy}
            autopilot={autopilot}
            autopilotBusy={autopilotBusy}
            autopilotError={autopilotError}
            can={can}
            onToggle={onToggleAutopilot}
            onEmergencyStop={onEmergencyStopAutopilot}
            onResume={onResumeAutopilot}
          />
        )}
        {activeTab === "health" && (
          <HealthPanel
            degraded={degraded}
            realtimeActive={realtimeActive}
            lastRead={lastRead}
            metacognition={metacognition}
            briefing={briefing}
            onOpenDetails={() => setActiveModal("metacognition")}
          />
        )}
        {activeTab === "audit" && (
          <AuditPanel
            council={council}
            councilLoading={councilLoading}
            daily={daily}
            dailyLoading={dailyLoading}
            episodes={episodes}
            economics={economics}
            onOpenCouncil={() => {
              setActiveModal("council");
              if (!council) onDeliberate();
            }}
            onOpenDaily={() => {
              setActiveModal("daily");
              if (!daily) onRefreshDaily();
            }}
            onOpenMemory={() => setActiveModal("memory")}
          />
        )}
      </div>

      {activeModal === "council" && council && (
        <Modal
          title={t("brain.sinapse.council.title", "Conselho da Sinapse")}
          subtitle={council.question}
          icon={<Users size={18} />}
          size="lg"
          onClose={() => setActiveModal(null)}
          footer={
            <Button
              variant="secondary"
              size="sm"
              icon={
                <RefreshCw
                  size={14}
                  className={councilLoading ? "syn-spin" : undefined}
                />
              }
              disabled={councilLoading}
              onClick={onDeliberate}
            >
              {councilLoading
                ? t("brain.sinapse.council.running", "Deliberando")
                : t("brain.sinapse.council.rerun", "Deliberar novamente")}
            </Button>
          }
        >
          <CouncilBody council={council} onOpenTable={onOpenTable} />
        </Modal>
      )}

      {activeModal === "menu" && menu && (
        <Modal
          title={t("brain.dashboard.modals.menuTitle")}
          subtitle={t("brain.dashboard.modals.menuSubtitle")}
          icon={<UtensilsCrossed size={18} />}
          size="lg"
          onClose={() => setActiveModal(null)}
        >
          <MenuEngineering matrix={menu} />
        </Modal>
      )}
      {activeModal === "stock" && stock && (
        <Modal
          title={t("brain.dashboard.modals.stockTitle")}
          subtitle={t("brain.dashboard.modals.stockSubtitle")}
          icon={<Boxes size={18} />}
          size="lg"
          onClose={() => setActiveModal(null)}
        >
          <StockRisk forecast={stock} />
        </Modal>
      )}
      {activeModal === "daily" && daily && (
        <Modal
          title={t("brain.sinapse.menu.daily", "Resumo do dia")}
          subtitle={daily.date}
          icon={<CalendarDays size={18} />}
          size="lg"
          onClose={() => setActiveModal(null)}
          footer={
            <Button
              variant="secondary"
              size="sm"
              icon={
                <RefreshCw
                  size={14}
                  className={dailyLoading ? "syn-spin" : undefined}
                />
              }
              disabled={dailyLoading}
              onClick={onRefreshDaily}
            >
              {dailyLoading
                ? t("brain.sinapse.daily.refreshing", "Atualizando")
                : t("brain.sinapse.daily.refresh", "Atualizar resumo")}
            </Button>
          }
        >
          <DailySummary summary={daily} />
        </Modal>
      )}
      {activeModal === "benchmark" && benchmark && (
        <Modal
          title={t("brain.dashboard.modals.benchmarkTitle")}
          subtitle={t("brain.dashboard.modals.benchmarkSubtitle", {
            count: benchmark.branches,
          })}
          icon={<BarChart3 size={18} />}
          size="lg"
          onClose={() => setActiveModal(null)}
        >
          <Benchmark data={benchmark} />
        </Modal>
      )}
      {activeModal === "memory" && (
        <Modal
          title={t("brain.dashboard.modals.memoryTitle")}
          subtitle={t("brain.dashboard.modals.memorySubtitle", {
            name: SINAPSE_NAME,
          })}
          icon={<BrainCog size={18} />}
          size="lg"
          onClose={() => setActiveModal(null)}
        >
          <MemoryTimeline episodes={episodes} recall={recall} />
        </Modal>
      )}
      {activeModal === "metacognition" && metacognition && (
        <Modal
          title={t(
            "brain.sinapse.menu.confidence",
            "Confiança e limites",
          )}
          subtitle={t(
            "brain.sinapse.health.detailsSubtitle",
            "O que a Sinapse sabe, o que não sabe e por quê.",
          )}
          icon={<Gauge size={18} />}
          size="lg"
          onClose={() => setActiveModal(null)}
        >
          <Metacognition data={metacognition} />
        </Modal>
      )}
      {activeModal === "discoveries" && hypotheses && (
        <Modal
          title={t("brain.dashboard.modals.discoveriesTitle")}
          subtitle={t("brain.dashboard.modals.discoveriesSubtitle")}
          icon={<Moon size={18} />}
          size="lg"
          onClose={() => setActiveModal(null)}
        >
          <Discoveries data={hypotheses} />
        </Modal>
      )}
      {activeModal === "initiative" && initiative && (
        <Modal
          title={t(
            "brain.sinapse.menu.autonomyAlerts",
            "Autonomia e alertas",
          )}
          subtitle={t(
            "brain.sinapse.autonomy.alertsSubtitle",
            "Limites, horários e critérios para a Sinapse interromper uma pessoa.",
          )}
          icon={<BellRing size={18} />}
          size="lg"
          onClose={() => setActiveModal(null)}
        >
          <Initiative
            data={initiative}
            busy={initiativeBusy}
            onConfig={onInitiativeConfig}
          />
        </Modal>
      )}
    </div>
  );
}

function MenuAction({
  icon,
  label,
  disabled = false,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}>
      {icon}
      <span>{label}</span>
    </button>
  );
}

function NowPanel({
  events,
  attention,
  actionBusy,
  actionError,
  feedbackPending,
  onApplyAction,
  onDismissAction,
  onFeedback,
  onAdjust,
  onOpenTable,
}: {
  events: DecisionEvent[];
  attention: AttentionItem[];
  actionBusy: boolean;
  actionError: string | null;
  feedbackPending: boolean;
  onApplyAction: (id: string) => void;
  onDismissAction: (id: string) => void;
  onFeedback: (verdict: AiVerdict) => void;
  onAdjust: () => void;
  onOpenTable?: (tableId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="syn-now-grid">
      <section className="syn-decision-flow" aria-labelledby="syn-flow-title">
        <header className="syn-section-head">
          <div>
            <span>
              <Activity size={16} aria-hidden="true" />
            </span>
            <div>
              <h2 id="syn-flow-title">
                {t("brain.sinapse.flow.title", "Fluxo central de decisões")}
              </h2>
              <p>
                {t(
                  "brain.sinapse.flow.subtitle",
                  "Evento, evidência, interpretação, decisão, ação e resultado — sem raciocínio interno bruto.",
                )}
              </p>
            </div>
          </div>
          <Badge tone="neutral">
            {t("brain.sinapse.flow.auditBadge", "Trilha auditável")}
          </Badge>
        </header>
        <div className="syn-flow-legend" aria-label="Estados da trilha">
          {(
            [
              "observed",
              "inferred",
              "proposed",
              "waiting",
              "executed",
              "result",
            ] as AuditPhase[]
          ).map((phase) => (
            <span key={phase} className={`is-${phase}`}>
              <i aria-hidden="true" />
              {phaseLabel(t, phase)}
            </span>
          ))}
        </div>
        {events.length > 0 ? (
          <ol className="syn-event-list">
            {events.map((event) => {
              const Icon = PHASE_ICON[event.phase];
              return (
                <li key={event.id} className={`is-${event.phase}`}>
                  <time dateTime={event.at}>{formatMoment(event.at)}</time>
                  <span className="syn-event-marker" aria-hidden="true">
                    <Icon size={14} />
                  </span>
                  <article>
                    <header>
                      <span>{phaseLabel(t, event.phase)}</span>
                      {event.confidence != null && (
                        <small>
                          {t("brain.sinapse.confidence", "Confiança")}{" "}
                          {percentage(event.confidence)}
                        </small>
                      )}
                    </header>
                    <strong>{event.title}</strong>
                    <p>{event.detail}</p>
                    <footer>
                      <span>
                        {t("brain.sinapse.sourceLabel", "Origem")}:{" "}
                        {event.source}
                      </span>
                      {event.refs.length > 0 && (
                        <details>
                          <summary>
                            {t("brain.sinapse.evidence", {
                              defaultValue: "{{count}} evidências",
                              count: event.refs.length,
                            })}
                          </summary>
                          <div>
                            {compactEvidence(event.refs).map((ref) => (
                              <code key={ref}>{ref}</code>
                            ))}
                          </div>
                        </details>
                      )}
                    </footer>
                    {event.actionId && (
                      <div className="syn-event-actions">
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={!event.actionable || actionBusy}
                          onClick={() => onApplyAction(event.actionId!)}
                        >
                          {event.actionable
                            ? t("brain.sinapse.approve", "Aprovar")
                            : t(
                                "brain.sinapse.blocked",
                                "Bloqueada por permissão",
                              )}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={actionBusy}
                          onClick={() => onDismissAction(event.actionId!)}
                        >
                          {t("brain.sinapse.ignore", "Ignorar")}
                        </Button>
                        {event.tableId && onOpenTable && (
                          <button
                            type="button"
                            onClick={() => onOpenTable(event.tableId!)}
                          >
                            <Table2 size={13} />
                            {t("brain.sinapse.context", "Ver no contexto")}
                          </button>
                        )}
                      </div>
                    )}
                    {event.actionable && !event.actionId && (
                      <div className="syn-event-actions">
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={feedbackPending}
                          onClick={() => onFeedback("ACCEPTED")}
                        >
                          {t("brain.sinapse.accept", "Aceitar recomendação")}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={feedbackPending}
                          onClick={() => onFeedback("REJECTED")}
                        >
                          {t("brain.sinapse.reject", "Rejeitar")}
                        </Button>
                      </div>
                    )}
                  </article>
                </li>
              );
            })}
          </ol>
        ) : (
          <EmptyState
            title={t(
              "brain.sinapse.flow.emptyTitle",
              "Nenhum evento auditável nesta leitura",
            )}
            description={t(
              "brain.sinapse.flow.emptyBody",
              "A Sinapse não cria uma história artificial quando não existem dados.",
            )}
          />
        )}
        {actionError && (
          <p className="syn-inline-error" role="alert">
            {actionError}
          </p>
        )}
      </section>

      <aside className="syn-attention" aria-labelledby="syn-attention-title">
        <header className="syn-section-head">
          <div>
            <span>
              <Users size={16} aria-hidden="true" />
            </span>
            <div>
              <h2 id="syn-attention-title">
                {t("brain.sinapse.attention.title", "Atenção humana")}
              </h2>
              <p>
                {t(
                  "brain.sinapse.attention.subtitle",
                  "Somente o que precisa de decisão, permissão ou contexto adicional.",
                )}
              </p>
            </div>
          </div>
        </header>
        {attention.length > 0 ? (
          <div className="syn-attention-list">
            {attention.map((item) => (
              <article key={item.id} className={`is-${item.tone}`}>
                <header>
                  <span>
                    {item.tone === "critical" ? (
                      <TriangleAlert size={14} />
                    ) : item.allowed ? (
                      <Clock3 size={14} />
                    ) : (
                      <LockKeyhole size={14} />
                    )}
                    {item.allowed
                      ? t(
                          "brain.sinapse.attention.awaiting",
                          "Aguardando pessoa",
                        )
                      : t(
                          "brain.sinapse.attention.blocked",
                          "Sem ação automática",
                        )}
                  </span>
                  {item.expiresAt && (
                    <time dateTime={item.expiresAt}>
                      {t("brain.sinapse.attention.until", {
                        defaultValue: "até {{time}}",
                        time: formatMoment(item.expiresAt),
                      })}
                    </time>
                  )}
                </header>
                <strong>{item.title}</strong>
                <p>{item.reason}</p>
                <dl>
                  <div>
                    <dt>{t("brain.sinapse.attention.impact", "Impacto")}</dt>
                    <dd>{item.impact}</dd>
                  </div>
                  <div>
                    <dt>
                      {t("brain.sinapse.attention.confidence", "Confiança")}
                    </dt>
                    <dd>{percentage(item.confidence)}</dd>
                  </div>
                  <div>
                    <dt>
                      {t("brain.sinapse.attention.evidence", "Evidência")}
                    </dt>
                    <dd>
                      {item.evidence.length > 0
                        ? compactEvidence(item.evidence).join(" · ")
                        : t(
                            "brain.sinapse.attention.noEvidence",
                            "Não informada",
                          )}
                    </dd>
                  </div>
                </dl>
                <footer>
                  {item.kind === "action" && item.actionId && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!item.allowed || actionBusy}
                      onClick={() => onApplyAction(item.actionId!)}
                    >
                      {item.allowed
                        ? t("brain.sinapse.approve", "Aprovar")
                        : t(
                            "brain.sinapse.blocked",
                            "Bloqueada por permissão",
                          )}
                    </Button>
                  )}
                  {item.kind === "briefing" && (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={feedbackPending}
                      onClick={() => onFeedback("ACCEPTED")}
                    >
                      {t("brain.sinapse.approve", "Aprovar")}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={onAdjust}
                  >
                    {t("brain.sinapse.adjust", "Ajustar")}
                  </Button>
                  {item.kind === "action" && item.actionId && (
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => onDismissAction(item.actionId!)}
                    >
                      {t("brain.sinapse.ignore", "Ignorar")}
                    </button>
                  )}
                  {item.kind === "briefing" && (
                    <button
                      type="button"
                      disabled={feedbackPending}
                      onClick={() => onFeedback("REJECTED")}
                    >
                      {t("brain.sinapse.ignore", "Ignorar")}
                    </button>
                  )}
                  {item.tableId && onOpenTable && (
                    <button
                      type="button"
                      onClick={() => onOpenTable(item.tableId!)}
                    >
                      <ArrowRight size={13} />
                      {t("brain.sinapse.context", "Ver no contexto")}
                    </button>
                  )}
                </footer>
              </article>
            ))}
          </div>
        ) : (
          <div className="syn-attention-empty">
            <span>
              <Check size={17} aria-hidden="true" />
            </span>
            <strong>
              {t(
                "brain.sinapse.attention.emptyTitle",
                "Nenhuma decisão humana pendente",
              )}
            </strong>
            <p>
              {t(
                "brain.sinapse.attention.emptyBody",
                "A Sinapse continuará observando e só interromperá quando houver motivo verificável.",
              )}
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}

function ForecastPanel({
  forecast,
  profile,
  laborPlan,
  stock,
  menu,
  onOpenStock,
  onOpenMenu,
}: {
  forecast: BrainOccupancyForecast | null;
  profile: BrainOperatingProfile | null;
  laborPlan: Awaited<ReturnType<typeof api.aiLaborPlan>> | null;
  stock: StockForecast | null;
  menu: MenuMatrix | null;
  onOpenStock: () => void;
  onOpenMenu: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="syn-secondary-panel">
      <header className="syn-section-head">
        <div>
          <span>
            <TrendingUp size={16} />
          </span>
          <div>
            <h2>{t("brain.sinapse.forecast.title", "Previsão operacional")}</h2>
            <p>
              {t(
                "brain.sinapse.forecast.subtitle",
                "Sinais projetados com confiança, amostra e horário da última atualização.",
              )}
            </p>
          </div>
        </div>
      </header>
      {forecast ? (
        <>
          <div className="syn-forecast-summary">
            <article>
              <small>{t("brain.sinapse.forecast.horizon", "Horizonte")}</small>
              <strong>
                {forecast.fillsInMin == null
                  ? t("brain.sinapse.forecast.noPressure", "Sem pressão prevista")
                  : t("brain.sinapse.forecast.pressureIn", {
                      defaultValue: "{{minutes}} min",
                      minutes: forecast.fillsInMin,
                    })}
              </strong>
              <span>
                {t("brain.sinapse.confidence", "Confiança")}{" "}
                {percentage(forecast.confidence)}
              </span>
            </article>
            <article>
              <small>{t("brain.sinapse.forecast.sample", "Base histórica")}</small>
              <strong>{profile?.sessionsSampled ?? "—"}</strong>
              <span>
                {profile
                  ? t("brain.sinapse.forecast.days", {
                      defaultValue: "{{days}} dias analisados",
                      days: profile.windowDays,
                    })
                  : t(
                      "brain.sinapse.forecast.noProfile",
                      "Perfil ainda não disponível",
                    )}
              </span>
            </article>
            <article>
              <small>{t("brain.sinapse.forecast.updated", "Atualização")}</small>
              <strong>{formatMoment(forecast.generatedAt)}</strong>
              <span>
                {forecast.accuracy?.samples
                  ? t("brain.sinapse.forecast.backtest", {
                      defaultValue: "{{count}} amostras de backtest",
                      count: forecast.accuracy.samples,
                    })
                  : t(
                      "brain.sinapse.forecast.noBacktest",
                      "Sem backtest suficiente",
                    )}
              </span>
            </article>
          </div>
          <div className="syn-forecast-windows">
            {forecast.windows.map((window) => {
              const occupancy = forecast.totalTables
                ? Math.min(
                    100,
                    Math.round(
                      (window.expectedActive / forecast.totalTables) * 100,
                    ),
                  )
                : 0;
              return (
                <article key={window.atMin}>
                  <header>
                    <strong>+{window.atMin} min</strong>
                    <span>{occupancy}%</span>
                  </header>
                  <div aria-hidden="true">
                    <span style={{ width: `${occupancy}%` }} />
                  </div>
                  <p>
                    {t("brain.sinapse.forecast.window", {
                      defaultValue:
                        "{{active}} ativas · {{free}} livres · {{departures}} saídas",
                      active: window.expectedActive,
                      free: window.expectedFree,
                      departures: window.departures,
                    })}
                  </p>
                </article>
              );
            })}
          </div>
        </>
      ) : (
        <EmptyState
          title={t(
            "brain.sinapse.forecast.emptyTitle",
            "Previsão ainda indisponível",
          )}
          description={t(
            "brain.sinapse.forecast.emptyBody",
            "A Sinapse não estima ocupação sem dados suficientes.",
          )}
        />
      )}
      <div className="syn-domain-links">
        {laborPlan && (
          <article>
            <Users size={16} />
            <div>
              <strong>
                {t("brain.sinapse.forecast.labor", "Equipe e capacidade")}
              </strong>
              <span>
                {t("brain.sinapse.forecast.laborWindows", {
                  defaultValue: "{{count}} janelas calculadas",
                  count: laborPlan.windows.length,
                })}
              </span>
            </div>
          </article>
        )}
        {stock && (
          <button type="button" onClick={onOpenStock}>
            <Boxes size={16} />
            <span>
              <strong>{t("brain.sinapse.menu.stock", "Risco de estoque")}</strong>
              <small>
                {t("brain.sinapse.forecast.stockRisk", {
                  defaultValue: "{{count}} itens em risco",
                  count: stock.atRisk,
                })}
              </small>
            </span>
            <ArrowRight size={14} />
          </button>
        )}
        {menu && (
          <button type="button" onClick={onOpenMenu}>
            <UtensilsCrossed size={16} />
            <span>
              <strong>
                {t("brain.sinapse.menu.menu", "Engenharia de cardápio")}
              </strong>
              <small>
                {t("brain.sinapse.forecast.menuSample", {
                  defaultValue: "{{count}} itens observados",
                  count: menu.itemsSampled,
                })}
              </small>
            </span>
            <ArrowRight size={14} />
          </button>
        )}
      </div>
    </section>
  );
}

function MemoryPanel({
  learning,
  recall,
  episodes,
  economics,
  learningArms,
  observedAssociationArms,
  onOpenMemory,
}: {
  learning: AssistantLearning | null;
  recall: RankedEpisode[];
  episodes: Episode[];
  economics: EconomicsImpact | null;
  learningArms: LearningArm[];
  observedAssociationArms: ObservedAssociationArm[];
  onOpenMemory: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="syn-secondary-panel">
      <header className="syn-section-head">
        <div>
          <span>
            <BrainCog size={16} />
          </span>
          <div>
            <h2>{t("brain.sinapse.memory.title", "Memória operacional")}</h2>
            <p>
              {t(
                "brain.sinapse.memory.subtitle",
                "Casos, desfechos e preferências com origem e escopo identificáveis.",
              )}
            </p>
          </div>
        </div>
        <Button variant="secondary" size="sm" onClick={onOpenMemory}>
          {t("brain.sinapse.memory.openTimeline", "Abrir linha do tempo")}
        </Button>
      </header>
      <div className="syn-memory-stats">
        <article>
          <Database size={16} />
          <strong>{learning?.memorySize ?? episodes.length}</strong>
          <span>{t("brain.sinapse.memory.episodes", "episódios registrados")}</span>
        </article>
        <article>
          <History size={16} />
          <strong>{recall.length}</strong>
          <span>{t("brain.sinapse.memory.recalled", "casos recuperados agora")}</span>
        </article>
        <article>
          <Check size={16} />
          <strong>{economics?.resolved ?? 0}</strong>
          <span>{t("brain.sinapse.memory.confirmed", "resultados confirmados")}</span>
        </article>
      </div>
      <div className="syn-memory-grid">
        <div>
          <h3>{t("brain.sinapse.memory.recalledTitle", "Contexto recuperado")}</h3>
          {recall.length > 0 ? (
            recall.slice(0, 4).map(({ episode, similarity }) => (
              <article key={episode.id}>
                <span>{Math.round(similarity * 100)}%</span>
                <div>
                  <strong>{episode.trigger}</strong>
                  <p>{episode.context.note}</p>
                  <small>
                    {new Date(episode.at).toLocaleDateString("pt-BR")} ·{" "}
                    {episode.context.evidenceRefs.length} evidências
                  </small>
                </div>
              </article>
            ))
          ) : (
            <p>
              {t(
                "brain.sinapse.memory.noRecall",
                "Nenhum caso semelhante foi recuperado nesta leitura.",
              )}
            </p>
          )}
        </div>
        <div>
          <h3>{t("brain.sinapse.memory.learningTitle", "Aprendizado medido")}</h3>
          {learningArms.length > 0 ? (
            learningArms.slice(0, 5).map((arm) => (
              <article key={arm.key}>
                <span>{Math.round(arm.rate * 100)}%</span>
                <div>
                  <strong>
                    {arm.kind} · {arm.bucket}
                  </strong>
                  <p>
                    {t("brain.sinapse.memory.sample", {
                      defaultValue: "{{count}} decisões observadas",
                      count: arm.sample,
                    })}
                  </p>
                </div>
              </article>
            ))
          ) : (
            <p>
              {t(
                "brain.sinapse.memory.noLearning",
                "Amostra ainda insuficiente para declarar um padrão.",
              )}
            </p>
          )}
          {observedAssociationArms.some((arm) => arm.confident) && (
            <small className="syn-honesty-note">
              {t(
                "brain.sinapse.memory.associationNote",
                "Associações observadas não são apresentadas como causalidade.",
              )}
            </small>
          )}
        </div>
      </div>
    </section>
  );
}

function AutonomyPanel({
  autonomy,
  autopilot,
  autopilotBusy,
  autopilotError,
  can,
  onToggle,
  onEmergencyStop,
  onResume,
}: {
  autonomy: AutonomyLadder | null;
  autopilot: AutopilotGovernance | null;
  autopilotBusy: boolean;
  autopilotError: string | null;
  can: (permission: string) => boolean;
  onToggle: (actionKey: string, enabled: boolean) => void;
  onEmergencyStop: () => void;
  onResume: () => void;
}) {
  const { t } = useTranslation();
  const enabledActions = autopilot?.actions.filter((action) => action.enabled) ?? [];
  const emergencyStopped = autopilot?.emergencyStopped ?? false;
  const canManageAutopilot = can("table.manage");
  return (
    <section className="syn-secondary-panel">
      <header className="syn-section-head">
        <div>
          <span>
            <ShieldCheck size={16} />
          </span>
          <div>
            <h2>{t("brain.sinapse.autonomy.title", "Matriz de autonomia")}</h2>
            <p>
              {t(
                "brain.sinapse.autonomy.subtitle",
                "Nível conquistado, mérito observado, permissão e possibilidade de execução.",
              )}
            </p>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={
            emergencyStopped ? <LockKeyhole size={14} /> : <X size={14} />
          }
          disabled={
            autopilotBusy ||
            !canManageAutopilot ||
            (!emergencyStopped && enabledActions.length === 0)
          }
          onClick={emergencyStopped ? onResume : onEmergencyStop}
        >
          {emergencyStopped
            ? t(
                "brain.sinapse.autonomy.releaseStop",
                "Liberar reativação",
              )
            : t("brain.sinapse.autonomy.stop", "Parada imediata")}
        </Button>
      </header>
      {emergencyStopped && (
        <p className="syn-governance-gap" role="status">
          <LockKeyhole size={14} />
          {autopilot && autopilot.inFlightExecutions > 0
            ? t("brain.sinapse.autonomy.stopInFlight", {
                defaultValue:
                  "Parada ativa. {{count}} execução(ões) já iniciada(s) pode(m) concluir; nenhuma nova execução será reivindicada.",
                count: autopilot.inFlightExecutions,
              })
            : t(
                "brain.sinapse.autonomy.stopActive",
                "Parada ativa. Nenhuma nova execução automática pode iniciar.",
              )}
        </p>
      )}
      {autonomy && autonomy.rungs.length > 0 ? (
        <div className="syn-autonomy-table">
          <div className="syn-autonomy-head" aria-hidden="true">
            <span>{t("brain.sinapse.autonomy.capability", "Capacidade")}</span>
            <span>{t("brain.sinapse.autonomy.level", "Nível")}</span>
            <span>{t("brain.sinapse.autonomy.merit", "Mérito")}</span>
            <span>{t("brain.sinapse.autonomy.permission", "Permissão")}</span>
            <span>{t("brain.sinapse.autonomy.auto", "Automação")}</span>
          </div>
          {autonomy.rungs.map((rung) => {
            const governance = autopilot?.actions.find(
              (action) => action.actionKey === rung.actionKey,
            );
            const permission =
              ACTION_PERMISSION[rung.actionKey] ?? "report.view";
            const allowed = can(permission);
            return (
              <article key={rung.actionKey}>
                <div>
                  <strong>{rung.label}</strong>
                  <small>{rung.reason}</small>
                </div>
                <div className="syn-autonomy-levels" aria-label={rung.levelLabel}>
                  {AUTONOMY_ORDER.map((level) => (
                    <i
                      key={level}
                      className={
                        AUTONOMY_ORDER.indexOf(level) <=
                        AUTONOMY_ORDER.indexOf(rung.level)
                          ? "is-earned"
                          : undefined
                      }
                      title={level}
                    />
                  ))}
                  <span>{rung.levelLabel}</span>
                </div>
                <div>
                  <strong>{Math.round(rung.merit * 100)}%</strong>
                  <small>
                    {t("brain.sinapse.autonomy.sample", {
                      defaultValue: "amostra {{count}}",
                      count: rung.signals.sample,
                    })}
                  </small>
                </div>
                <div>
                  <span className={allowed ? "is-ok" : "is-blocked"}>
                    {allowed
                      ? t("brain.sinapse.autonomy.allowed", "Permitida")
                      : t("brain.sinapse.autonomy.denied", "Bloqueada")}
                  </span>
                  <small>{permission}</small>
                </div>
                <div>
                  {governance ? (
                    <Toggle
                      checked={governance.enabled}
                      ariaLabel={t(
                        "brain.sinapse.autonomy.toggleLabel",
                        {
                          defaultValue: "Automação para {{capability}}",
                          capability: rung.label,
                        },
                      )}
                      disabled={
                        !allowed ||
                        !governance.eligible ||
                        !autopilot?.killSwitch ||
                        autopilotBusy
                      }
                      onChange={(next) => onToggle(governance.actionKey, next)}
                    />
                  ) : (
                    <span>—</span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyState
          title={t(
            "brain.sinapse.autonomy.emptyTitle",
            "Autonomia ainda não conquistada",
          )}
          description={t(
            "brain.sinapse.autonomy.emptyBody",
            "A Sinapse permanece em observação até existir amostra e confiança suficientes.",
          )}
        />
      )}
      <p className="syn-governance-gap">
        <LockKeyhole size={14} />
        {t(
          "brain.sinapse.autonomy.gap",
          "Limites financeiros, horários, frequência e rollback só aparecem quando o backend os fornecer; a interface não presume esses controles.",
        )}
      </p>
      {autopilotError && (
        <p className="syn-inline-error" role="alert">
          {autopilotError}
        </p>
      )}
    </section>
  );
}

function HealthPanel({
  degraded,
  realtimeActive,
  lastRead,
  metacognition,
  briefing,
  onOpenDetails,
}: {
  degraded: boolean;
  realtimeActive: boolean;
  lastRead: string | null;
  metacognition: SelfAssessment | null;
  briefing: AssistantBriefing | null;
  onOpenDetails: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="syn-secondary-panel">
      <header className="syn-section-head">
        <div>
          <span>
            <Gauge size={16} />
          </span>
          <div>
            <h2>{t("brain.sinapse.health.title", "Saúde do sistema")}</h2>
            <p>
              {t(
                "brain.sinapse.health.subtitle",
                "Conexões, frescor, confiança e lacunas declaradas sem mascarar degradação.",
              )}
            </p>
          </div>
        </div>
        {metacognition && (
          <Button variant="secondary" size="sm" onClick={onOpenDetails}>
            {t("brain.sinapse.health.openLimits", "Ver confiança e limites")}
          </Button>
        )}
      </header>
      <div className="syn-health-cards">
        <article className={realtimeActive ? "is-ok" : "is-warning"}>
          <Activity size={17} />
          <small>{t("brain.sinapse.health.realtime", "Transporte realtime")}</small>
          <strong>
            {realtimeActive
              ? t("brain.sinapse.health.connected", "Conectado")
              : t("brain.sinapse.health.polling", "Polling de contingência")}
          </strong>
        </article>
        <article className={degraded ? "is-warning" : "is-ok"}>
          <BrainCircuit size={17} />
          <small>{t("brain.sinapse.health.engine", "Motor de linguagem")}</small>
          <strong>
            {degraded
              ? (briefing?.engine?.reasonShort ??
                t("brain.sinapse.engine.fallback", "Fallback determinístico"))
              : briefing?.source === "llm"
                ? t("brain.sinapse.engine.connected", "LLM conectado")
                : t("brain.sinapse.engine.observing", "Motor em observação")}
          </strong>
        </article>
        <article>
          <Clock3 size={17} />
          <small>{t("brain.sinapse.health.freshness", "Frescor da leitura")}</small>
          <strong>
            <RelativeTime value={lastRead} />
          </strong>
        </article>
        <article>
          <Gauge size={17} />
          <small>{t("brain.sinapse.health.confidence", "Confiança geral")}</small>
          <strong>{percentage(metacognition?.overallConfidence)}</strong>
        </article>
      </div>
      {metacognition ? (
        <div className="syn-health-domains">
          {metacognition.domains.map((domain) => (
            <article key={domain.domain} className={`is-${domain.trust}`}>
              <header>
                <strong>{domain.label}</strong>
                <span>{domain.trust}</span>
              </header>
              <p>{domain.note}</p>
              <footer>
                <span>{domain.metricLabel}</span>
                <span>{domain.sample} amostras</span>
              </footer>
            </article>
          ))}
        </div>
      ) : (
        <EmptyState
          title={t(
            "brain.sinapse.health.noAssessment",
            "Autoavaliação ainda indisponível",
          )}
          description={t(
            "brain.sinapse.health.noAssessmentBody",
            "Sem avaliação suficiente, a Sinapse não declara confiança.",
          )}
        />
      )}
      {metacognition && metacognition.gaps.length > 0 && (
        <div className="syn-health-gaps">
          <strong>
            {t("brain.sinapse.health.missingData", "Dados ausentes e limites")}
          </strong>
          <ul>
            {metacognition.gaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function AuditPanel({
  council,
  councilLoading,
  daily,
  dailyLoading,
  episodes,
  economics,
  onOpenCouncil,
  onOpenDaily,
  onOpenMemory,
}: {
  council: Deliberation | null;
  councilLoading: boolean;
  daily: DailySummaryData | null;
  dailyLoading: boolean;
  episodes: Episode[];
  economics: EconomicsImpact | null;
  onOpenCouncil: () => void;
  onOpenDaily: () => void;
  onOpenMemory: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="syn-secondary-panel">
      <header className="syn-section-head">
        <div>
          <span>
            <FileClock size={16} />
          </span>
          <div>
            <h2>{t("brain.sinapse.audit.title", "Histórico e auditoria")}</h2>
            <p>
              {t(
                "brain.sinapse.audit.subtitle",
                "Decisão, ator, evidência, execução e resultado em superfícies separadas.",
              )}
            </p>
          </div>
        </div>
      </header>
      <div className="syn-audit-links">
        <button
          type="button"
          disabled={councilLoading}
          onClick={onOpenCouncil}
        >
          <Users size={17} />
          <span>
            <strong>{t("brain.sinapse.menu.council", "Conselho")}</strong>
            <small>
              {councilLoading
                ? t(
                    "brain.sinapse.audit.councilLoading",
                    "Deliberação em andamento…",
                  )
                : council?.conclusion ??
                  t(
                    "brain.sinapse.audit.councilEmpty",
                    "Ainda não materializado · gerar agora",
                  )}
            </small>
          </span>
          <ArrowRight size={15} />
        </button>
        <button type="button" disabled={dailyLoading} onClick={onOpenDaily}>
          <CalendarDays size={17} />
          <span>
            <strong>{t("brain.sinapse.menu.daily", "Resumo do dia")}</strong>
            <small>
              {dailyLoading
                ? t(
                    "brain.sinapse.audit.dailyLoading",
                    "Resumo em preparação…",
                  )
                : daily
                  ? `${daily.ai.decisions} decisões · ${formatCurrency(daily.ai.costCents)}`
                  : t(
                      "brain.sinapse.audit.dailyEmpty",
                      "Ainda não materializado · gerar agora",
                    )}
            </small>
          </span>
          <ArrowRight size={15} />
        </button>
        <button type="button" onClick={onOpenMemory}>
          <Database size={17} />
          <span>
            <strong>{t("brain.sinapse.memory.title", "Memória operacional")}</strong>
            <small>
              {t("brain.sinapse.audit.episodes", {
                defaultValue: "{{count}} episódios disponíveis",
                count: episodes.length,
              })}
            </small>
          </span>
          <ArrowRight size={15} />
        </button>
      </div>
      {economics && economics.observed > 0 && (
        <div className="syn-outcomes">
          <header>
            <Sparkles size={16} />
            <strong>
              {t("brain.sinapse.audit.measuredImpact", "Impacto mensurado")}
            </strong>
          </header>
          <div>
            <article>
              <strong>{economics.realizedMinutes} min</strong>
              <span>{t("brain.sinapse.audit.time", "tempo protegido")}</span>
            </article>
            <article>
              <strong>{formatCurrency(economics.realizedCents)}</strong>
              <span>{t("brain.sinapse.audit.value", "valor observado")}</span>
            </article>
            <article>
              <strong>{percentage(economics.hitRate)}</strong>
              <span>{t("brain.sinapse.audit.hitRate", "taxa de realização")}</span>
            </article>
          </div>
          <p>
            {t(
              "brain.sinapse.audit.honesty",
              "Impacto observado não é apresentado como causalidade garantida.",
            )}
          </p>
        </div>
      )}
    </section>
  );
}

function CouncilBody({
  council,
  onOpenTable,
}: {
  council: Deliberation;
  onOpenTable?: (tableId: string) => void;
}) {
  const { t } = useTranslation();
  const evidence = compactEvidence(
    council.steps.flatMap((step) => step.refs),
  );
  const disagreements = council.steps.filter(
    (step) => step.act === "questiona" || step.act === "protege",
  );
  return (
    <div className="syn-council">
      <section>
        <span>{t("brain.sinapse.council.conclusion", "Conclusão")}</span>
        <strong>{council.conclusion}</strong>
      </section>
      <div className="syn-council-summary">
        <article>
          <small>{t("brain.sinapse.confidence", "Confiança")}</small>
          <strong>
            {t(
              "brain.sinapse.council.confidenceUnknown",
              "Não informada pelo contrato",
            )}
          </strong>
        </article>
        <article>
          <small>{t("brain.sinapse.council.evidence", "Evidências")}</small>
          <strong>{evidence.length}</strong>
        </article>
        <article>
          <small>{t("brain.sinapse.council.disagreements", "Contrapontos")}</small>
          <strong>{disagreements.length}</strong>
        </article>
      </div>
      {evidence.length > 0 && (
        <div className="syn-council-evidence">
          <strong>{t("brain.sinapse.council.evidenceUsed", "Evidências usadas")}</strong>
          {evidence.map((ref) => {
            const tableId = ref.startsWith("table:")
              ? ref.slice("table:".length)
              : null;
            return (
              <button
                key={ref}
                type="button"
                disabled={!tableId || !onOpenTable}
                onClick={() => tableId && onOpenTable?.(tableId)}
              >
                {tableId && <Table2 size={12} />}
                {ref}
              </button>
            );
          })}
        </div>
      )}
      <details className="syn-council-trail">
        <summary>
          {t(
            "brain.sinapse.council.expandTrail",
            "Ver contribuições auditáveis dos agentes",
          )}
        </summary>
        <ol>
          {council.steps.map((step, index) => {
            const Icon = AGENT_ICON[step.agentKey] ?? AGENT_FALLBACK_ICON;
            const color =
              AGENT_COLOR[step.tone] ?? "var(--ros-brand-action)";
            return (
              <li
                key={`${step.agentKey}:${index}`}
                style={{ "--syn-agent": color } as CSSProperties}
              >
                <span>
                  <Icon size={13} />
                </span>
                <div>
                  <header>
                    <strong>{step.agentName}</strong>
                    <small>{councilActLabel(t, step.act)}</small>
                  </header>
                  <p>{step.text}</p>
                  {step.refs.length > 0 && (
                    <footer>{compactEvidence(step.refs).join(" · ")}</footer>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </details>
      <p className="syn-honesty-note">
        {t(
          "brain.sinapse.council.noCot",
          "Esta trilha mostra saídas operacionais e evidências registradas; não expõe raciocínio interno bruto.",
        )}
      </p>
    </div>
  );
}

function phaseLabel(
  t: ReturnType<typeof useTranslation>["t"],
  phase: AuditPhase,
): string {
  const fallback: Record<AuditPhase, string> = {
    observed: "Observado",
    inferred: "Inferido",
    proposed: "Proposto",
    waiting: "Aguardando humano",
    executed: "Executado",
    result: "Resultado",
    memory: "Memória",
    failed: "Falhou",
    expired: "Expirado",
  };
  return t(`brain.sinapse.phase.${phase}`, fallback[phase]);
}
