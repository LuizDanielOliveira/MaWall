import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Activity,
  BrainCircuit,
  Check,
  Database,
  GraduationCap,
  Sparkles,
  TrendingUp,
  TriangleAlert,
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
  type AutopilotGovernance,
  type BrainOccupancyForecast,
  type BrainOperatingProfile,
  type Benchmark as BenchmarkData,
  type BrainState,
  type DailySummary as DailySummaryData,
  type Deliberation,
  type Episode,
  type MenuMatrix,
  type OperationalRiskLevel,
  type RankedEpisode,
  type SelfAssessment,
  type HypothesisSet,
  type InitiativeState,
  type LearningArm,
  type ObservedAssociationArm,
  type EconomicsImpact,
  type AutonomyLadder,
  type AutonomyLevel,
  type StockForecast,
} from "../../lib/api";
import { BarChart3, BellRing, Boxes, BrainCog, CalendarDays, Gauge as GaugeIcon, Moon, RefreshCw, Table2, UtensilsCrossed, Users } from "lucide-react";
import { formatCurrency, formatElapsed } from "../../ui/formatters";
import { usePermissions } from "../../auth/permissions";
import { Badge, Button, EmptyState, Modal, PageHeader, Toggle } from "../../ui/components";
import { Gauge } from "./Gauge";
import { MenuEngineering } from "./MenuEngineering";
import { StockRisk } from "./StockRisk";
import { DailySummary } from "./DailySummary";
import { Benchmark } from "./Benchmark";
import { MemoryTimeline } from "./MemoryTimeline";
import { Metacognition } from "./Metacognition";
import { Discoveries } from "./Discoveries";
import { Initiative } from "./Initiative";
import { useBrainDashboard } from "./brain-dashboard-data";
import {
  AGENT_COLOR,
  AGENT_FALLBACK_ICON,
  AGENT_ICON,
  agentStateLabel,
  councilActLabel,
  SINAPSE_NAME,
} from "./agents";

const RISK_KEY: Record<OperationalRiskLevel, string> = {
  NORMAL: "brain.dashboard.risk.normal",
  ATTENTION: "brain.dashboard.risk.attention",
  OVERLOAD: "brain.dashboard.risk.overload",
  CRITICAL: "brain.dashboard.risk.critical",
};
const RISK_CLASS: Record<OperationalRiskLevel, string> = {
  NORMAL: "is-success",
  ATTENTION: "is-warning",
  OVERLOAD: "is-danger",
  CRITICAL: "is-danger",
};

const LEARNING_KIND_KEY: Record<string, string> = {
  load: "brain.dashboard.learningKind.load",
  deadline_breach: "brain.dashboard.learningKind.deadlineBreach",
  ranking: "brain.dashboard.learningKind.ranking",
  table: "brain.dashboard.learningKind.table",
  salon: "brain.dashboard.learningKind.salon",
  other: "brain.dashboard.learningKind.other",
};

// Passo 2: rotulos do credito aprendido por tipo × contexto (bandit).
const CREDIT_KIND_KEY: Record<string, string> = {
  table: "brain.dashboard.creditKind.table",
  stock: "brain.dashboard.creditKind.stock",
  menu: "brain.dashboard.creditKind.menu",
  forecast: "brain.dashboard.creditKind.forecast",
  pattern: "brain.dashboard.creditKind.pattern",
  load: "brain.dashboard.creditKind.load",
  deadline: "brain.dashboard.creditKind.deadline",
  rank: "brain.dashboard.creditKind.rank",
  salon: "brain.dashboard.creditKind.salon",
  customer: "brain.dashboard.creditKind.customer",
};
const CREDIT_BUCKET_KEY: Record<string, string> = {
  manha: "brain.dashboard.creditBucket.morning",
  almoco: "brain.dashboard.creditBucket.lunch",
  tarde: "brain.dashboard.creditBucket.afternoon",
  jantar: "brain.dashboard.creditBucket.dinner",
  noite: "brain.dashboard.creditBucket.night",
};

// Os 5 degraus da escada de autonomia, do menos ao mais autonomo.
const AUTONOMY_STEPS: { level: AutonomyLevel; shortKey: string }[] = [
  { level: "observe", shortKey: "brain.dashboard.autonomyStep.observe" },
  { level: "suggest", shortKey: "brain.dashboard.autonomyStep.suggest" },
  { level: "assist", shortKey: "brain.dashboard.autonomyStep.assist" },
  { level: "confirm", shortKey: "brain.dashboard.autonomyStep.confirm" },
  { level: "auto", shortKey: "brain.dashboard.autonomyStep.auto" },
];
const autonomyStepIndex = (level: AutonomyLevel): number =>
  AUTONOMY_STEPS.findIndex((s) => s.level === level);

/** Minutos → "Xh Ymin" compacto (impacto economico). */
function formatMinutesShort(min: number): string {
  if (min < 60) return `${min}min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

/** Cor de carga: verde tranquilo → ambar sob pressao → vermelho critico. */
function loadColor(pct: number): string {
  if (pct >= 85) return "var(--ros-danger)";
  if (pct >= 50) return "var(--ros-table-occupied)";
  return "var(--ros-table-available)";
}

const ACTION_PERMISSION: Record<string, string> = {
  "table.request_bill": "bill.request_payment",
  "table.mark_clean": "table.manage",
  "kitchen.prioritize_ticket": "kitchen.item.start",
  "menu.pause_item": "product.manage",
  "inventory.create_purchase_draft": "inventory.manage",
};

const DAYPART_KEY: Record<string, string> = {
  manha: "brain.dashboard.daypart.morning",
  almoco: "brain.dashboard.daypart.lunch",
  tarde: "brain.dashboard.daypart.afternoon",
  jantar: "brain.dashboard.daypart.dinner",
  noite: "brain.dashboard.daypart.night",
};

export function BrainDashboard({
  token,
  realtimeActive,
  brain,
  briefing,
  learning,
  acceptanceRate,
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
  actionBusy,
  actionError,
  onApplyAction,
  onDismissAction,
  givenVerdict,
  feedbackPending,
  onFeedback,
  onEnterCerebro,
  onEnterChat,
}: {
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
  actionBusy: boolean;
  actionError: string | null;
  onApplyAction: (id: string) => void;
  onDismissAction: (id: string) => void;
  givenVerdict?: AiVerdict;
  feedbackPending: boolean;
  onFeedback: (verdict: AiVerdict) => void;
  onEnterCerebro: () => void;
  onEnterChat: () => void;
}) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const data = useBrainDashboard(token, brain, realtimeActive);
  const risk = brain?.riskLevel ?? "NORMAL";
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString("pt-BR"));
  const [councilOpen, setCouncilOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [stockOpen, setStockOpen] = useState(false);
  const [dailyOpen, setDailyOpen] = useState(false);
  const [benchmarkOpen, setBenchmarkOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [metacogOpen, setMetacogOpen] = useState(false);
  const [discoveriesOpen, setDiscoveriesOpen] = useState(false);
  const [initiativeOpen, setInitiativeOpen] = useState(false);

  // Relogio com segundos, como no design.
  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date().toLocaleTimeString("pt-BR")), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  const branchQuery = useQuery({
    queryKey: ["branch", "current"],
    queryFn: () => api.branchesCurrent(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
  });

  // A4: escala sugerida — deriva do mesmo forecast, atualiza sozinha.
  const laborQuery = useQuery({
    queryKey: ["assistant", "labor-plan"],
    queryFn: () => api.aiLaborPlan(token as string),
    enabled: Boolean(token),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const laborPlan = laborQuery.data ?? null;

  const recommendations = briefing?.recommendations ?? [];
  const learnedKinds = (learning?.kinds ?? []).filter((k) => k.accepted + k.rejected > 0);

  return (
    <div className="brain-dash">
      <div className="bd-toolbar">
        <span className="bd-branch">
          {branchQuery.data?.name ?? t("brain.dashboard.toolbar.branchFallback")} <i>·</i> {clock}
        </span>
        <div className="bd-toolbar-actions">
          {council && (
            <Button variant="secondary" icon={<Users size={15} />} onClick={() => setCouncilOpen(true)}>
              {t("brain.dashboard.toolbar.council")}
            </Button>
          )}
          {menu && menu.itemsSampled > 0 && (
            <Button variant="secondary" icon={<UtensilsCrossed size={15} />} onClick={() => setMenuOpen(true)}>
              {t("brain.dashboard.toolbar.menu")}
            </Button>
          )}
          {stock && stock.ingredientsSampled > 0 && (
            <Button variant="secondary" icon={<Boxes size={15} />} onClick={() => setStockOpen(true)}>
              {t("brain.dashboard.toolbar.stock")}
            </Button>
          )}
          {daily && (
            <Button variant="secondary" icon={<CalendarDays size={15} />} onClick={() => setDailyOpen(true)}>
              {t("brain.dashboard.toolbar.daily")}
            </Button>
          )}
          {benchmark && benchmark.branches > 1 && (
            <Button variant="secondary" icon={<BarChart3 size={15} />} onClick={() => setBenchmarkOpen(true)}>
              {t("brain.dashboard.toolbar.benchmark")}
            </Button>
          )}
          {(episodes.length > 0 || recall.length > 0) && (
            <Button
              variant="secondary"
              icon={<BrainCog size={15} />}
              className={recall.length > 0 ? "bd-btn-recall" : undefined}
              onClick={() => setMemoryOpen(true)}
            >
              {t("brain.dashboard.toolbar.memory")}
              {recall.length > 0 ? t("brain.dashboard.toolbar.memoryRecalls") : ""}
            </Button>
          )}
          {metacognition && (
            <Button variant="secondary" icon={<GaugeIcon size={15} />} onClick={() => setMetacogOpen(true)}>
              {t("brain.dashboard.toolbar.metacognition")}
            </Button>
          )}
          {hypotheses && hypotheses.items.length > 0 && (
            <Button variant="secondary" icon={<Moon size={15} />} onClick={() => setDiscoveriesOpen(true)}>
              {t("brain.dashboard.toolbar.discoveries")}
            </Button>
          )}
          {initiative && (
            <Button
              variant="secondary"
              icon={<BellRing size={15} />}
              className={initiative.nudges.length > 0 ? "bd-btn-recall" : undefined}
              onClick={() => setInitiativeOpen(true)}
            >
              {t("brain.dashboard.toolbar.initiative")}
              {initiative.nudges.length > 0 ? ` · ${initiative.nudges.length}` : ""}
            </Button>
          )}
          <Button variant="secondary" icon={<Sparkles size={15} />} onClick={onEnterChat}>
            {t("brain.dashboard.toolbar.askBrain")}
          </Button>
          <Button variant="primary" icon={<BrainCircuit size={15} />} onClick={onEnterCerebro}>
            {t("brain.dashboard.toolbar.enterBrain")}
          </Button>
        </div>
      </div>

      <PageHeader
        kicker={t("brain.dashboard.header.kicker", { name: SINAPSE_NAME.toUpperCase() })}
        kickerIcon={<Sparkles size={13} />}
        title={SINAPSE_NAME}
        subtitle={t("brain.dashboard.header.subtitle")}
        actions={
          <div className="bd-header-stats">
            <div className={`bd-risk-card ${RISK_CLASS[risk]}`}>
              <span className="bd-risk-icon">
                <Activity size={17} />
              </span>
              <div>
                <span className="bd-risk-eyebrow">{t("brain.dashboard.header.state")}</span>
                <strong>{t(RISK_KEY[risk])}</strong>
              </div>
            </div>
            <div className="bd-stat-chip">
              <strong>{brain?.pulse ?? 0}</strong>
              <span>{t("brain.dashboard.header.pulseUnit")}</span>
            </div>
            <div className="bd-stat-chip is-accent">
              <strong>{acceptanceRate != null ? `${Math.round(acceptanceRate * 100)}%` : "—"}</strong>
              <span>{t("brain.dashboard.header.acceptance")}</span>
            </div>
            <div className="bd-stat-chip is-success">
              <strong>
                {resolution?.rate != null ? `${Math.round(resolution.rate * 100)}%` : "—"}
              </strong>
              <span>{t("brain.dashboard.header.resolvedReal")}</span>
            </div>
          </div>
        }
      />

      {economics && economics.observed > 0 && (
        <div className="bd-impact">
          <div className="bd-impact-head">
            <span className="bd-impact-icon">
              <Sparkles size={16} />
            </span>
            <div>
              <strong>{t("brain.dashboard.impact.title", { name: SINAPSE_NAME, days: economics.windowDays })}</strong>
              <p>{t("brain.dashboard.impact.subtitle")}</p>
            </div>
          </div>
          <div className="bd-impact-stats">
            <div className="bd-impact-stat">
              <strong>{formatMinutesShort(economics.realizedMinutes)}</strong>
              <span>{t("brain.dashboard.impact.timeProtected")}</span>
            </div>
            <div className="bd-impact-stat is-money">
              <strong>{formatCurrency(economics.realizedCents)}</strong>
              <span>{t("brain.dashboard.impact.turnProtected")}</span>
            </div>
            <div className="bd-impact-stat">
              <strong>{economics.hitRate != null ? `${Math.round(economics.hitRate * 100)}%` : "—"}</strong>
              <span>{t("brain.dashboard.impact.realized", { resolved: economics.resolved, observed: economics.observed })}</span>
            </div>
          </div>
          <p className="bd-impact-foot">
            {t("brain.dashboard.impact.footBase")}
            {economics.avgTicketCents ? ` (${formatCurrency(economics.avgTicketCents)})` : ""}.{" "}
            {t("brain.dashboard.impact.footTail")}
          </p>
        </div>
      )}

      {agents.some((a) => a.key === "zelador" && a.metric === "IA em modo local") && (
        <div className="bd-llm-banner">
          <TriangleAlert size={16} />
          <p>
            <strong>{t("brain.dashboard.llmBanner.title", { name: SINAPSE_NAME })}</strong>{" "}
            {t("brain.dashboard.llmBanner.before")}
            <code>ANTHROPIC_API_KEY</code>
            {t("brain.dashboard.llmBanner.after")}
          </p>
        </div>
      )}

      {agents.length > 0 && (
        <div className="bd-agents">
          {agents.map((agent) => {
            const Icon = AGENT_ICON[agent.key] ?? AGENT_FALLBACK_ICON;
            const color = AGENT_COLOR[agent.tone] ?? "var(--ros-brand-strong)";
            return (
              <div
                key={agent.key}
                className={`bd-agent state-${agent.state}`}
                style={{ "--agent": color } as React.CSSProperties}
                title={agent.detail}
              >
                <span className="bd-agent-icon">
                  <Icon size={16} />
                </span>
                <div className="bd-agent-body">
                  <div className="bd-agent-top">
                    <strong>{agent.name}</strong>
                    <span className={`bd-agent-state state-${agent.state}`}>
                      {agentStateLabel(t, agent.state)}
                    </span>
                  </div>
                  <span className="bd-agent-role">{agent.role}</span>
                  <span className="bd-agent-metric">{agent.metric}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <section className="bd-panel bd-vitals">
        <header className="bd-panel-head">
          <Activity size={16} />
          <strong>{t("brain.dashboard.vitals.title")}</strong>
          <span className="bd-panel-updated">
            {realtimeActive ? t("brain.dashboard.vitals.live") : t("brain.dashboard.vitals.polling")}
          </span>
        </header>
        <div className="bd-gauges">
          <Gauge
            pct={data.vitals.cargaCozinhaPct}
            value={`${Math.round(data.vitals.cargaCozinhaPct)}%`}
            label={t("brain.dashboard.vitals.kitchenLoad")}
            sub={t("brain.dashboard.vitals.activeDishes", { count: data.vitals.pratosAtivos })}
            color={loadColor(data.vitals.cargaCozinhaPct)}
          />
          <Gauge
            pct={data.vitals.ocupacaoSalaoPct}
            value={`${data.vitals.ocupacaoSalaoPct}%`}
            label={t("brain.dashboard.vitals.occupancy")}
            sub={t("brain.dashboard.vitals.seats", { guests: data.vitals.guests, total: data.vitals.totalSeats })}
            color={loadColor(data.vitals.ocupacaoSalaoPct)}
          />
          <Gauge
            pct={Math.min(100, data.vitals.filaPagamento * 25)}
            value={String(data.vitals.filaPagamento)}
            label={t("brain.dashboard.vitals.paymentQueue")}
            sub={t("brain.dashboard.vitals.paymentTables", { count: data.vitals.filaPagamento })}
            color={data.vitals.filaPagamento >= 3 ? "var(--ros-danger)" : "var(--ros-table-available)"}
          />
          <Gauge
            pct={Math.min(100, data.vitals.ritmoPedidos * 8)}
            value={`${data.vitals.ritmoPedidos}/h`}
            label={t("brain.dashboard.vitals.orderPace")}
            sub={t("brain.dashboard.vitals.lastHour")}
            color="var(--ros-table-progress)"
          />
        </div>
      </section>

      <div className="bd-grid">
        <div className="bd-stack">
          <section className="bd-panel">
            <header className="bd-panel-head">
              <TrendingUp size={16} />
              <strong>{t("brain.dashboard.forecast.title")}</strong>
              <span className="bd-panel-updated">
                {forecast ? (
                  <Badge tone={forecast.fillsInMin !== null ? "warning" : "success"} dot>
                    {forecast.fillsInMin !== null
                      ? t("brain.dashboard.forecast.fills", { min: forecast.fillsInMin })
                      : t("brain.dashboard.forecast.noPressure")}
                  </Badge>
                ) : (
                  t("brain.dashboard.forecast.collecting")
                )}
              </span>
            </header>
            {forecast ? (
              <div className="bd-forecast">
                <div className="bd-forecast-windows">
                  {forecast.windows.map((window) => {
                    const pct = forecast.totalTables
                      ? Math.round((window.expectedActive / forecast.totalTables) * 100)
                      : 0;
                    return (
                      <div key={window.atMin} className="bd-forecast-window">
                        <span className="bd-forecast-at">
                          {t("brain.dashboard.forecast.atMin", { min: window.atMin })}
                        </span>
                        <div className="bd-forecast-bar">
                          <span
                            style={{
                              width: `${pct}%`,
                              background:
                                window.expectedFree <= 1
                                  ? "var(--ros-danger)"
                                  : window.expectedFree <= 3
                                    ? "var(--ros-warning)"
                                    : "var(--ros-success)",
                            }}
                          />
                        </div>
                        <span className="bd-forecast-detail">
                          {window.expectedActive}/{forecast.totalTables} ·{" "}
                          {t("brain.dashboard.forecast.free", { count: window.expectedFree })}
                          {window.reservations > 0 &&
                            ` · ${t("brain.dashboard.forecast.reservations", { count: window.reservations })}`}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <p className="bd-forecast-foot">
                  {t("brain.dashboard.forecast.foot", {
                    pct: Math.round(forecast.confidence * 100),
                    active: forecast.activeNow,
                  })}
                </p>
                {forecast.accuracy && forecast.accuracy.maeMesas !== null && (
                  <p className="bd-forecast-accuracy">
                    <Check size={12} />{" "}
                    {t("brain.dashboard.forecast.accuracy", { count: forecast.accuracy.maeMesas })}
                    {forecast.accuracy.directionalRate !== null &&
                      t("brain.dashboard.forecast.accuracyDirection", {
                        pct: Math.round(forecast.accuracy.directionalRate * 100),
                      })}{" "}
                    {t("brain.dashboard.forecast.accuracySamples", { count: forecast.accuracy.samples })}
                  </p>
                )}
              </div>
            ) : (
              <p className="bd-learning-empty">{t("brain.dashboard.forecast.empty")}</p>
            )}
          </section>

          <section className="bd-panel">
            <header className="bd-panel-head">
              <Users size={16} />
              <strong>{t("brain.dashboard.labor.title")}</strong>
              <span className="bd-panel-hint">
                {laborPlan
                  ? t("brain.dashboard.labor.now", {
                      tables: laborPlan.now.activeTables,
                      waiters: laborPlan.now.waiters,
                      kitchen: laborPlan.now.kitchen,
                    })
                  : t("brain.dashboard.forecast.collecting")}
              </span>
            </header>
            {laborPlan ? (
              <div className="bd-labor">
                {laborPlan.windows.map((window) => (
                  <div key={window.atMin} className="bd-labor-row">
                    <span className="bd-forecast-at">
                      {t("brain.dashboard.forecast.atMin", { min: window.atMin })}
                    </span>
                    <span className="bd-labor-tables">
                      {t("brain.dashboard.labor.tables", {
                        count: window.expectedActiveTables,
                      })}
                    </span>
                    <strong className="bd-labor-staff">
                      {t("brain.dashboard.labor.staff", {
                        waiters: window.waiters,
                        kitchen: window.kitchen,
                      })}
                    </strong>
                    {window.waitersDelta > 0 && (
                      <em className="bd-labor-delta">
                        {t("brain.dashboard.labor.reinforce", {
                          count: window.waitersDelta,
                        })}
                      </em>
                    )}
                  </div>
                ))}
                <p className="bd-forecast-foot">
                  {t("brain.dashboard.labor.peak", {
                    waiters: laborPlan.peak.waiters,
                    kitchen: laborPlan.peak.kitchen,
                    min: laborPlan.peak.atMin,
                  })}
                </p>
              </div>
            ) : (
              <p className="bd-learning-empty">
                {t("brain.dashboard.labor.empty")}
              </p>
            )}
          </section>

          <section className="bd-panel">
            <header className="bd-panel-head">
              <GraduationCap size={16} />
              <strong>{t("brain.dashboard.learning.title")}</strong>
              <span className="bd-panel-updated">
                <Badge tone="primary" dot>
                  {t("brain.dashboard.learning.records", {
                    value: (learning?.memorySize ?? 0).toLocaleString("pt-BR"),
                  })}
                </Badge>
              </span>
            </header>
            <div className="bd-learning">
              <div className="bd-learning-totals">
                <div>
                  <Database size={14} />
                  <strong>{(learning?.decisions ?? 0).toLocaleString("pt-BR")}</strong>
                  <span>{t("brain.dashboard.learning.decisions")}</span>
                </div>
                <div>
                  <Check size={14} />
                  <strong>{(learning?.feedbacks ?? 0).toLocaleString("pt-BR")}</strong>
                  <span>{t("brain.dashboard.learning.verdicts")}</span>
                </div>
              </div>
              {learning?.resolution && learning.resolution.observed > 0 && (
                <p className="bd-learning-resolution">
                  {t("brain.dashboard.learning.outcomePrefix")}{" "}
                  <strong>
                    {learning.resolution.rate !== null
                      ? `${Math.round(learning.resolution.rate * 100)}%`
                      : "—"}
                  </strong>{" "}
                  {t("brain.dashboard.learning.outcomeSuffix")}
                  {learning.resolution.avgMinutes
                    ? ` ${t("brain.dashboard.learning.outcomeIn", { min: learning.resolution.avgMinutes })}`
                    : ""}{" "}
                  {t("brain.dashboard.learning.outcomeObserved", { count: learning.resolution.observed })}
                </p>
              )}
              {profile && profile.sessionsSampled > 0 && (
                <div className="bd-profile">
                  <span className="bd-profile-label">
                    {t("brain.dashboard.learning.houseNormal")}{" "}
                    <em>
                      {t("brain.dashboard.learning.houseSample", {
                        sessions: profile.sessionsSampled,
                        days: profile.windowDays,
                      })}
                    </em>
                  </span>
                  <div className="bd-profile-chips">
                    {profile.stayOverallMin != null && (
                      <span className="bd-profile-chip">
                        {t("brain.dashboard.learning.stay")} <strong>{formatElapsed(profile.stayOverallMin)}</strong>
                      </span>
                    )}
                    {profile.cleaningMedianMin != null && (
                      <span className="bd-profile-chip">
                        {t("brain.dashboard.learning.cleaning")} <strong>{profile.cleaningMedianMin}min</strong>
                      </span>
                    )}
                    {profile.paymentMedianMin != null && (
                      <span className="bd-profile-chip">
                        {t("brain.dashboard.learning.paymentWait")} <strong>{formatElapsed(profile.paymentMedianMin)}</strong>
                      </span>
                    )}
                    {Object.entries(profile.prepByStation).map(([station, stat]) => (
                      <span key={station} className="bd-profile-chip">
                        {station === "BAR"
                          ? t("brain.dashboard.learning.prepBar")
                          : t("brain.dashboard.learning.prepKitchen")}{" "}
                        <strong>{stat.medianMin}min</strong>
                      </span>
                    ))}
                    {Object.entries(profile.ticketByDaypart).map(([daypart, stat]) => (
                      <span key={daypart} className="bd-profile-chip">
                        {t("brain.dashboard.learning.ticketPrefix")}{" "}
                        {DAYPART_KEY[daypart] ? t(DAYPART_KEY[daypart]) : daypart}{" "}
                        <strong>{formatCurrency(stat.avgCents)}</strong>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {learnedKinds.length > 0 ? (
                <div className="bd-learning-kinds">
                  {learnedKinds.map((kind) => {
                    const rate = Math.round((kind.acceptanceRate ?? 0) * 100);
                    return (
                      <div key={kind.kind} className="bd-learning-kind">
                        <span className="bd-learning-kind-label">
                          {LEARNING_KIND_KEY[kind.kind] ? t(LEARNING_KIND_KEY[kind.kind]) : kind.kind}
                        </span>
                        <div className="bd-learning-bar">
                          <span style={{ width: `${rate}%`, background: rate >= 60 ? "var(--ros-success)" : rate >= 34 ? "var(--ros-warning)" : "var(--ros-danger)" }} />
                        </div>
                        <span className="bd-learning-kind-rate">
                          {t("brain.dashboard.learning.kindRate", {
                            pct: rate,
                            count: kind.accepted + kind.rejected,
                          })}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="bd-learning-empty">{t("brain.dashboard.learning.empty")}</p>
              )}
              {learningArms.length > 0 && (
                <div className="bd-credit">
                  <span className="bd-credit-title">
                    {t("brain.dashboard.credit.title")} <i>{t("brain.dashboard.credit.note")}</i>
                  </span>
                  <div className="bd-credit-list">
                    {learningArms.slice(0, 6).map((arm) => {
                      const pct = Math.round(arm.rate * 100);
                      const tone = pct >= 60 ? "ok" : pct >= 40 ? "mid" : "low";
                      return (
                        <div key={arm.key} className={`bd-credit-arm is-${tone}`}>
                          <span className="bd-credit-arm-name">
                            {CREDIT_KIND_KEY[arm.kind] ? t(CREDIT_KIND_KEY[arm.kind]) : arm.kind}
                            <em>
                              {CREDIT_BUCKET_KEY[arm.bucket] ? t(CREDIT_BUCKET_KEY[arm.bucket]) : arm.bucket}
                            </em>
                          </span>
                          <div className="bd-credit-bar">
                            <span style={{ width: `${pct}%` }} />
                          </div>
                          <span className="bd-credit-arm-rate">
                            {t("brain.dashboard.credit.rate", {
                              pct,
                              successes: arm.successes,
                              failures: arm.failures,
                            })}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
              {observedAssociationArms.length > 0 &&
                (() => {
                  const sampleSufficient = observedAssociationArms
                    .filter((a) => a.confident)
                    .slice(0, 3);
                  return (
                    <div className="bd-observed-association">
                      <span className="bd-observed-association-title">
                        {t("brain.dashboard.observed.title")} <i>{t("brain.dashboard.observed.note")}</i>
                      </span>
                      {sampleSufficient.length > 0 ? (
                        sampleSufficient.map((a) => (
                          <div key={a.key} className="bd-observed-association-row">
                            <span className="bd-observed-association-name">
                              {CREDIT_KIND_KEY[a.kind] ? t(CREDIT_KIND_KEY[a.kind]) : a.kind} ·{" "}
                              {CREDIT_BUCKET_KEY[a.bucket] ? t(CREDIT_BUCKET_KEY[a.bucket]) : a.bucket}
                            </span>
                            <span
                              className={`bd-observed-association-delta ${a.upliftPp > 0 ? "up" : a.upliftPp < 0 ? "down" : ""}`}
                            >
                              {a.upliftPp > 0 ? "+" : ""}
                              {a.upliftPp}pp
                            </span>
                          </div>
                        ))
                      ) : (
                        <p className="bd-observed-association-empty">
                          {t("brain.dashboard.observed.empty")}
                        </p>
                      )}
                    </div>
                  );
                })()}
              {autonomy && autonomy.rungs.length > 0 && (
                <div className="bd-autonomy">
                  <span className="bd-autonomy-title">
                    {t("brain.dashboard.autonomy.title")} <i>{t("brain.dashboard.autonomy.note")}</i>
                  </span>
                  <div className="bd-autonomy-list">
                    {autonomy.rungs.map((rung) => {
                      const activeIdx = autonomyStepIndex(rung.level);
                      const earnedIdx = autonomyStepIndex(rung.earned);
                      const meritPct = Math.round(rung.merit * 100);
                      return (
                        <div key={rung.actionKey} className={`bd-autonomy-row dir-${rung.direction}`}>
                          <div className="bd-autonomy-head">
                            <span className="bd-autonomy-action">{rung.label}</span>
                            <span className={`bd-autonomy-level lvl-${rung.level}`}>
                              {rung.direction === "up" && "▲ "}
                              {rung.direction === "down" && "▼ "}
                              {rung.levelLabel}
                            </span>
                          </div>
                          <div
                            className="bd-autonomy-ladder"
                            role="img"
                            aria-label={t("brain.dashboard.autonomy.rungAria", { level: rung.levelLabel })}
                          >
                            {AUTONOMY_STEPS.map((step, i) => {
                              const state =
                                i === activeIdx
                                  ? "active"
                                  : i < activeIdx
                                    ? "filled"
                                    : i <= earnedIdx
                                      ? "earned"
                                      : "empty";
                              return (
                                <span
                                  key={step.level}
                                  className={`bd-autonomy-step is-${state}`}
                                  title={t(step.shortKey)}
                                >
                                  <em>{t(step.shortKey)}</em>
                                </span>
                              );
                            })}
                          </div>
                          <div className="bd-autonomy-merit">
                            <div className="bd-autonomy-merit-bar">
                              <span style={{ width: `${meritPct}%` }} />
                            </div>
                            <span className="bd-autonomy-merit-val">
                              {t("brain.dashboard.autonomy.merit", { pct: meritPct })}
                            </span>
                          </div>
                          <p className="bd-autonomy-reason">
                            {rung.reason}
                            {rung.readyForMore && (
                              <em className="bd-autonomy-ready">
                                {t("brain.dashboard.autonomy.readyMore")}
                              </em>
                            )}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                  {autonomy.transitions.length > 0 && (
                    <div className="bd-autonomy-log">
                      <span>{t("brain.dashboard.autonomy.recentMoves")}</span>
                      {autonomy.transitions.slice(0, 4).map((tr, i) => (
                        <em key={`${tr.actionKey}-${tr.at}-${i}`} className={`mv-${tr.direction}`}>
                          {tr.direction === "up" ? "▲" : "▼"} {tr.label}: {tr.from} → {tr.to}
                        </em>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {learning && learning.lastAdjustments.length > 0 && (
                <div className="bd-learning-adjustments">
                  <span>{t("brain.dashboard.learning.adjustments")}</span>
                  {learning.lastAdjustments.map((adj) => (
                    <em key={adj}>{adj}</em>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        <aside className="bd-assistant">
          <header className="bd-assistant-head">
            <span className="bd-assistant-icon">
              <BrainCircuit size={18} />
            </span>
            <div>
              <strong>{t("brain.dashboard.assistant.title")}</strong>
              <span>{t("brain.dashboard.assistant.subtitle")}</span>
            </div>
            <Badge tone={briefing?.source === "llm" ? "primary" : "neutral"} className="bd-assistant-tag">
              <Sparkles size={11} />{" "}
              {briefing?.source === "llm"
                ? t("brain.dashboard.assistant.sourceLlm")
                : t("brain.dashboard.assistant.sourceRules")}
            </Badge>
          </header>

          {actionRecommendations.length > 0 && (
            <div className="bd-actions">
              <span className="bd-recos-label">
                <Zap size={12} /> {t("brain.dashboard.actions.label")}
              </span>
              {actionRecommendations.slice(0, 3).map((action) => {
                const allowed = can(ACTION_PERMISSION[action.actionKey] ?? "report.view");
                return (
                  <div key={action.id} className="bd-action">
                    <div className="bd-action-copy">
                      <strong>{action.title}</strong>
                      <small>{action.description}</small>
                    </div>
                    <div className="bd-action-buttons">
                      {allowed && (
                        <Button
                          variant="primary"
                          size="sm"
                          disabled={actionBusy}
                          onClick={() => onApplyAction(action.id)}
                        >
                          {t("brain.dashboard.actions.apply")}
                        </Button>
                      )}
                      <button
                        type="button"
                        className="bd-action-dismiss"
                        title={t("brain.dashboard.actions.dismissTitle")}
                        disabled={actionBusy}
                        onClick={() => onDismissAction(action.id)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
              {actionError && <span className="bd-action-error">{actionError}</span>}
            </div>
          )}

          {autopilot && autopilot.actions.length > 0 && can("table.manage") && (
            <div className="bd-autopilot">
              <div className="bd-autopilot-head">
                <span className="bd-recos-label">
                  <Zap size={12} /> {t("brain.dashboard.autopilot.title")}
                </span>
                {!autopilot.killSwitch && (
                  <span className="bd-autopilot-kill">{t("brain.dashboard.autopilot.killSwitch")}</span>
                )}
              </div>
              <p className="bd-autopilot-hint">{t("brain.dashboard.autopilot.hint")}</p>
              {autopilot.actions.map((action) => (
                <div key={action.actionKey} className="bd-autopilot-row">
                  <div className="bd-autopilot-copy">
                    <strong>{action.label}</strong>
                    <small>
                      {action.eligible
                        ? action.autoApplied > 0
                          ? t("brain.dashboard.autopilot.unlockedAuto", { count: action.autoApplied })
                          : t("brain.dashboard.autopilot.unlockedManual", { count: action.manualApplied })
                        : t("brain.dashboard.autopilot.locked", {
                            done: action.manualApplied,
                            min: action.minManual,
                          })}
                    </small>
                  </div>
                  <Toggle
                    checked={action.enabled}
                    disabled={!action.eligible || !autopilot.killSwitch || autopilotBusy}
                    onChange={(next) => onToggleAutopilot(action.actionKey, next)}
                  />
                </div>
              ))}
              {autopilotError && <span className="bd-action-error">{autopilotError}</span>}
            </div>
          )}

          <div className="bd-recos">
            <span className="bd-recos-label">{t("brain.dashboard.recos.label")}</span>
            {recommendations.length > 0 ? (
              recommendations.map((rec, i) => (
                <div key={i} className={`bd-reco sev-${rec.severity ?? "info"}`}>
                  {rec.severity === "critical" && (
                    <div className="bd-reco-tag">
                      <TriangleAlert size={12} /> {t("brain.dashboard.recos.immediate")}
                    </div>
                  )}
                  <p>{rec.text}</p>
                  {rec.evidenceRefs.length > 0 && (
                    <div className="bd-reco-refs">
                      {rec.evidenceRefs.map((ref) => (
                        <span key={ref} className={`sev-${rec.severity ?? "info"}`}>
                          <i />
                          {ref}
                        </span>
                      ))}
                    </div>
                  )}
                  {i === 0 && (
                    <div className="bd-reco-actions">
                      {givenVerdict ? (
                        <span className="bd-reco-done">
                          <Check size={14} /> {t("brain.dashboard.recos.feedbackDone")}
                        </span>
                      ) : (
                        <>
                          <Button
                            variant="primary"
                            size="sm"
                            className="bd-reco-resolve"
                            onClick={() => onFeedback("ACCEPTED")}
                            disabled={feedbackPending}
                          >
                            {t("brain.dashboard.recos.resolve")}
                          </Button>
                          <Button variant="secondary" size="sm" onClick={() => onFeedback("REJECTED")} disabled={feedbackPending}>
                            {t("brain.dashboard.recos.ignore")}
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))
            ) : (
              <EmptyState
                title={t("brain.dashboard.recos.emptyTitle")}
                description={
                  briefing?.refusedAll
                    ? t("brain.dashboard.recos.emptyRefused")
                    : t("brain.dashboard.recos.emptyOk")
                }
              />
            )}
            {briefing && briefing.refused.length > 0 && (
              <span className="bd-refused">
                {t("brain.dashboard.recos.refused", { count: briefing.refused.length })}
              </span>
            )}
          </div>
        </aside>
      </div>

      {councilOpen && council && (
        <Modal
          title={t("brain.dashboard.council.modalTitle", { name: SINAPSE_NAME })}
          subtitle={council.question}
          icon={<Users size={18} />}
          size="lg"
          onClose={() => setCouncilOpen(false)}
          footer={
            <Button
              variant="secondary"
              size="sm"
              icon={<RefreshCw size={14} className={councilLoading ? "bd-spin" : undefined} />}
              disabled={councilLoading}
              onClick={onDeliberate}
            >
              {councilLoading
                ? t("brain.dashboard.council.deliberating")
                : t("brain.dashboard.council.deliberateAgain")}
            </Button>
          }
        >
          <CouncilBody council={council} onOpenTable={onOpenTable} />
        </Modal>
      )}

      {menuOpen && menu && (
        <Modal
          title={t("brain.dashboard.modals.menuTitle")}
          subtitle={t("brain.dashboard.modals.menuSubtitle")}
          icon={<UtensilsCrossed size={18} />}
          size="lg"
          onClose={() => setMenuOpen(false)}
        >
          <MenuEngineering matrix={menu} />
        </Modal>
      )}

      {stockOpen && stock && (
        <Modal
          title={t("brain.dashboard.modals.stockTitle")}
          subtitle={t("brain.dashboard.modals.stockSubtitle")}
          icon={<Boxes size={18} />}
          size="lg"
          onClose={() => setStockOpen(false)}
        >
          <StockRisk forecast={stock} />
        </Modal>
      )}

      {dailyOpen && daily && (
        <Modal
          title={t("brain.dashboard.toolbar.daily")}
          subtitle={daily.date}
          icon={<CalendarDays size={18} />}
          size="lg"
          onClose={() => setDailyOpen(false)}
        >
          <DailySummary summary={daily} />
        </Modal>
      )}

      {benchmarkOpen && benchmark && (
        <Modal
          title={t("brain.dashboard.modals.benchmarkTitle")}
          subtitle={t("brain.dashboard.modals.benchmarkSubtitle", { count: benchmark.branches })}
          icon={<BarChart3 size={18} />}
          size="lg"
          onClose={() => setBenchmarkOpen(false)}
        >
          <Benchmark data={benchmark} />
        </Modal>
      )}

      {memoryOpen && (
        <Modal
          title={t("brain.dashboard.modals.memoryTitle")}
          subtitle={t("brain.dashboard.modals.memorySubtitle", { name: SINAPSE_NAME })}
          icon={<BrainCog size={18} />}
          size="lg"
          onClose={() => setMemoryOpen(false)}
        >
          <MemoryTimeline episodes={episodes} recall={recall} />
        </Modal>
      )}

      {metacogOpen && metacognition && (
        <Modal
          title={t("brain.dashboard.modals.metacognitionTitle")}
          subtitle={t("brain.dashboard.modals.metacognitionSubtitle", { name: SINAPSE_NAME })}
          icon={<GaugeIcon size={18} />}
          size="lg"
          onClose={() => setMetacogOpen(false)}
        >
          <Metacognition data={metacognition} />
        </Modal>
      )}

      {discoveriesOpen && hypotheses && (
        <Modal
          title={t("brain.dashboard.modals.discoveriesTitle")}
          subtitle={t("brain.dashboard.modals.discoveriesSubtitle")}
          icon={<Moon size={18} />}
          size="lg"
          onClose={() => setDiscoveriesOpen(false)}
        >
          <Discoveries data={hypotheses} />
        </Modal>
      )}

      {initiativeOpen && initiative && (
        <Modal
          title={t("brain.dashboard.modals.initiativeTitle", { name: SINAPSE_NAME })}
          subtitle={t("brain.dashboard.modals.initiativeSubtitle")}
          icon={<BellRing size={18} />}
          size="lg"
          onClose={() => setInitiativeOpen(false)}
        >
          <Initiative data={initiative} busy={initiativeBusy} onConfig={onInitiativeConfig} />
        </Modal>
      )}
    </div>
  );
}

/** Conteudo do Conselho dentro do modal: conclusao + raciocinio completo
 * (agente a agente, com quem responde a quem e as refs clicaveis). O cabecalho
 * e o "Deliberar de novo" ficam por conta do Modal que o embrulha. */
function CouncilBody({
  council,
  onOpenTable,
}: {
  council: Deliberation;
  onOpenTable?: (tableId: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="bd-council-modal">
      <div className="bd-council-conclusion">
        <span>{t("brain.dashboard.council.conclusion")}</span>
        <strong>{council.conclusion}</strong>
      </div>

      <div className="bd-council-thread">
        {council.steps.map((step, i) => {
          const Icon = AGENT_ICON[step.agentKey] ?? AGENT_FALLBACK_ICON;
          const color = AGENT_COLOR[step.tone] ?? "var(--ros-brand-strong)";
          return (
            <div
              key={i}
              className="bd-council-step"
              style={{ "--agent": color, animationDelay: `${i * 45}ms` } as React.CSSProperties}
            >
              <span className="bd-council-avatar">
                <Icon size={13} />
              </span>
              <div className="bd-council-bubble">
                <div className="bd-council-meta">
                  <strong>{step.agentName}</strong>
                  <span className="bd-council-act">{councilActLabel(t, step.act)}</span>
                  {step.addressed && (
                    <span className="bd-council-to">→ {capitalize(step.addressed)}</span>
                  )}
                </div>
                <p>{step.text}</p>
                {step.refs.length > 0 && (
                  <div className="bd-council-refs">
                    {step.refs.slice(0, 4).map((ref) => {
                      const tableId = ref.startsWith("table:")
                        ? ref.slice("table:".length)
                        : null;
                      return (
                        <button
                          key={ref}
                          type="button"
                          className="bd-council-ref"
                          disabled={!tableId || !onOpenTable}
                          title={tableId ? t("brain.common.openTableInSalon") : ref}
                          onClick={() => tableId && onOpenTable?.(tableId)}
                        >
                          {tableId && <Table2 size={10} />}
                          {ref}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
