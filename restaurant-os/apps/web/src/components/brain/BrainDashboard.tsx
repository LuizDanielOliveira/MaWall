import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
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
  AGENT_STATE_LABEL,
  COUNCIL_ACT_LABEL,
  SINAPSE_NAME,
} from "./agents";

const RISK_LABEL: Record<OperationalRiskLevel, string> = {
  NORMAL: "Normal",
  ATTENTION: "Atenção",
  OVERLOAD: "Sobrecarga",
  CRITICAL: "Crítico",
};
const RISK_CLASS: Record<OperationalRiskLevel, string> = {
  NORMAL: "is-success",
  ATTENTION: "is-warning",
  OVERLOAD: "is-danger",
  CRITICAL: "is-danger",
};

const LEARNING_KIND_LABEL: Record<string, string> = {
  load: "Carga operacional",
  deadline_breach: "Prazos estourados",
  ranking: "Fila de preparo",
  table: "Mesas do salão",
  salon: "Salão (padrões/previsão)",
  other: "Outros",
};

// Passo 2: rótulos do crédito aprendido por tipo × contexto (bandit).
const CREDIT_KIND_LABEL: Record<string, string> = {
  table: "Mesas",
  stock: "Estoque",
  menu: "Cardápio",
  forecast: "Previsão",
  pattern: "Padrão de salão",
  load: "Carga",
  deadline: "Prazos",
  rank: "Fila de preparo",
  salon: "Salão",
  customer: "Clientes",
};
const CREDIT_BUCKET_LABEL: Record<string, string> = {
  manha: "manhã",
  almoco: "almoço",
  tarde: "tarde",
  jantar: "jantar",
  noite: "noite",
};

// Os 5 degraus da escada de autonomia, do menos ao mais autônomo.
const AUTONOMY_STEPS: { level: AutonomyLevel; short: string }[] = [
  { level: "observe", short: "Observa" },
  { level: "suggest", short: "Sugere" },
  { level: "assist", short: "1 clique" },
  { level: "confirm", short: "Confirma" },
  { level: "auto", short: "Sozinha" },
];
const autonomyStepIndex = (level: AutonomyLevel): number =>
  AUTONOMY_STEPS.findIndex((s) => s.level === level);

/** Minutos → "Xh Ymin" compacto (impacto econômico). */
function formatMinutesShort(min: number): string {
  if (min < 60) return `${min}min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m > 0 ? `${h}h ${m}min` : `${h}h`;
}

/** Cor de carga: verde tranquilo → âmbar sob pressão → vermelho crítico. */
function loadColor(pct: number): string {
  if (pct >= 85) return "var(--ros-danger)";
  if (pct >= 50) return "var(--st-occupied)";
  return "var(--st-available)";
}

const ACTION_PERMISSION: Record<string, string> = {
  "table.request_bill": "bill.request_payment",
  "table.mark_clean": "table.manage",
};

const DAYPART_LABEL: Record<string, string> = {
  manha: "Manhã",
  almoco: "Almoço",
  tarde: "Tarde",
  jantar: "Jantar",
  noite: "Noite",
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

  // Relógio com segundos, como no design.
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

  const recommendations = briefing?.recommendations ?? [];
  const learnedKinds = (learning?.kinds ?? []).filter((k) => k.accepted + k.rejected > 0);

  return (
    <div className="brain-dash">
      <div className="bd-toolbar">
        <span className="bd-branch">
          {branchQuery.data?.name ?? "Filial"} <i>·</i> {clock}
        </span>
        <div className="bd-toolbar-actions">
          {council && (
            <Button variant="secondary" icon={<Users size={15} />} onClick={() => setCouncilOpen(true)}>
              Conselho
            </Button>
          )}
          {menu && menu.itemsSampled > 0 && (
            <Button variant="secondary" icon={<UtensilsCrossed size={15} />} onClick={() => setMenuOpen(true)}>
              Cardápio
            </Button>
          )}
          {stock && stock.ingredientsSampled > 0 && (
            <Button variant="secondary" icon={<Boxes size={15} />} onClick={() => setStockOpen(true)}>
              Estoque
            </Button>
          )}
          {daily && (
            <Button variant="secondary" icon={<CalendarDays size={15} />} onClick={() => setDailyOpen(true)}>
              Resumo do dia
            </Button>
          )}
          {benchmark && benchmark.branches > 1 && (
            <Button variant="secondary" icon={<BarChart3 size={15} />} onClick={() => setBenchmarkOpen(true)}>
              Benchmark
            </Button>
          )}
          {(episodes.length > 0 || recall.length > 0) && (
            <Button
              variant="secondary"
              icon={<BrainCog size={15} />}
              className={recall.length > 0 ? "bd-btn-recall" : undefined}
              onClick={() => setMemoryOpen(true)}
            >
              Memória{recall.length > 0 ? " · lembra" : ""}
            </Button>
          )}
          {metacognition && (
            <Button variant="secondary" icon={<GaugeIcon size={15} />} onClick={() => setMetacogOpen(true)}>
              Autoconsciência
            </Button>
          )}
          {hypotheses && hypotheses.items.length > 0 && (
            <Button variant="secondary" icon={<Moon size={15} />} onClick={() => setDiscoveriesOpen(true)}>
              Descobertas
            </Button>
          )}
          {initiative && (
            <Button
              variant="secondary"
              icon={<BellRing size={15} />}
              className={initiative.nudges.length > 0 ? "bd-btn-recall" : undefined}
              onClick={() => setInitiativeOpen(true)}
            >
              Iniciativa{initiative.nudges.length > 0 ? ` · ${initiative.nudges.length}` : ""}
            </Button>
          )}
          <Button variant="secondary" icon={<Sparkles size={15} />} onClick={onEnterChat}>
            Pergunte ao cérebro
          </Button>
          <Button variant="primary" icon={<BrainCircuit size={15} />} onClick={onEnterCerebro}>
            Entrar no Cérebro
          </Button>
        </div>
      </div>

      <PageHeader
        kicker={`${SINAPSE_NAME.toUpperCase()} · IA OPERACIONAL`}
        kickerIcon={<Sparkles size={13} />}
        title="Sinapse"
        subtitle="A inteligência viva do Restaurant OS — dez agentes lendo a operação em tempo real, rastreáveis à verdade do salão."
        actions={
          <div className="bd-header-stats">
            <div className={`bd-risk-card ${RISK_CLASS[risk]}`}>
              <span className="bd-risk-icon">
                <Activity size={17} />
              </span>
              <div>
                <span className="bd-risk-eyebrow">Estado</span>
                <strong>{RISK_LABEL[risk]}</strong>
              </div>
            </div>
            <div className="bd-stat-chip">
              <strong>{brain?.pulse ?? 0}</strong>
              <span>eventos / 10min</span>
            </div>
            <div className="bd-stat-chip is-accent">
              <strong>{acceptanceRate != null ? `${Math.round(acceptanceRate * 100)}%` : "—"}</strong>
              <span>aceitação IA</span>
            </div>
            <div className="bd-stat-chip is-success">
              <strong>
                {resolution?.rate != null ? `${Math.round(resolution.rate * 100)}%` : "—"}
              </strong>
              <span>resolvidas no mundo real</span>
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
              <strong>Impacto da Sinapse · últimos {economics.windowDays} dias</strong>
              <p>Valor que se concretizou no mundo real (não estimativa de atividade).</p>
            </div>
          </div>
          <div className="bd-impact-stats">
            <div className="bd-impact-stat">
              <strong>{formatMinutesShort(economics.realizedMinutes)}</strong>
              <span>tempo operacional protegido</span>
            </div>
            <div className="bd-impact-stat is-money">
              <strong>{formatCurrency(economics.realizedCents)}</strong>
              <span>giro de mesa protegido</span>
            </div>
            <div className="bd-impact-stat">
              <strong>{economics.hitRate != null ? `${Math.round(economics.hitRate * 100)}%` : "—"}</strong>
              <span>{economics.resolved}/{economics.observed} concretizadas</span>
            </div>
          </div>
          <p className="bd-impact-foot">
            Base: desfecho observado das recomendações + ticket médio real da casa
            {economics.avgTicketCents ? ` (${formatCurrency(economics.avgTicketCents)})` : ""}.
            R$ = 25% do ticket por giro liberado (conservador).
          </p>
        </div>
      )}

      {agents.some((a) => a.key === "zelador" && a.metric === "IA em modo local") && (
        <div className="bd-llm-banner">
          <TriangleAlert size={16} />
          <p>
            <strong>Sinapse em modo local.</strong> Sem a chave do Claude
            (<code>ANTHROPIC_API_KEY</code>), a IA responde por regras — sem o raciocínio
            completo. Configure a chave no deploy (Railway) para ligar a inteligência de verdade.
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
                      {AGENT_STATE_LABEL[agent.state] ?? agent.state}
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
          <strong>Sinais vitais</strong>
          <span className="bd-panel-updated">{realtimeActive ? "ao vivo · eventos do salão" : "atualizando por intervalo"}</span>
        </header>
        <div className="bd-gauges">
          <Gauge
            pct={data.vitals.cargaCozinhaPct}
            value={`${Math.round(data.vitals.cargaCozinhaPct)}%`}
            label="Carga cozinha"
            sub={`${data.vitals.pratosAtivos} prato(s) ativo(s)`}
            color={loadColor(data.vitals.cargaCozinhaPct)}
          />
          <Gauge
            pct={data.vitals.ocupacaoSalaoPct}
            value={`${data.vitals.ocupacaoSalaoPct}%`}
            label="Ocupação salão"
            sub={`${data.vitals.guests} de ${data.vitals.totalSeats} lugares`}
            color={loadColor(data.vitals.ocupacaoSalaoPct)}
          />
          <Gauge
            pct={Math.min(100, data.vitals.filaPagamento * 25)}
            value={String(data.vitals.filaPagamento)}
            label="Fila pagamento"
            sub={`${data.vitals.filaPagamento} mesa(s)`}
            color={data.vitals.filaPagamento >= 3 ? "var(--ros-danger)" : "var(--st-available)"}
          />
          <Gauge
            pct={Math.min(100, data.vitals.ritmoPedidos * 8)}
            value={`${data.vitals.ritmoPedidos}/h`}
            label="Ritmo pedidos"
            sub="última hora"
            color="var(--st-progress)"
          />
        </div>
      </section>

      <div className="bd-grid">
        <div className="bd-stack">
          <section className="bd-panel">
            <header className="bd-panel-head">
              <TrendingUp size={16} />
              <strong>Previsão do salão</strong>
              <span className="bd-panel-updated">
                {forecast ? (
                  <Badge tone={forecast.fillsInMin !== null ? "warning" : "success"} dot>
                    {forecast.fillsInMin !== null
                      ? `lota em ~${forecast.fillsInMin}min`
                      : "sem aperto previsto"}
                  </Badge>
                ) : (
                  "coletando padrão…"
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
                        <span className="bd-forecast-at">+{window.atMin}min</span>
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
                          {window.expectedActive}/{forecast.totalTables} · {window.expectedFree} livre
                          {window.expectedFree === 1 ? "" : "s"}
                          {window.reservations > 0 && ` · ${window.reservations} reserva(s)`}
                        </span>
                      </div>
                    );
                  })}
                </div>
                <p className="bd-forecast-foot">
                  Perfil aprendido + reservas confirmadas + giro atual · confiança{" "}
                  {Math.round(forecast.confidence * 100)}% ({forecast.activeNow} ativas agora)
                </p>
                {forecast.accuracy && forecast.accuracy.maeMesas !== null && (
                  <p className="bd-forecast-accuracy">
                    <Check size={12} /> Mira medida: erra ±{forecast.accuracy.maeMesas} mesa
                    {forecast.accuracy.maeMesas === 1 ? "" : "s"} em média
                    {forecast.accuracy.directionalRate !== null &&
                      ` · acerta a direção ${Math.round(forecast.accuracy.directionalRate * 100)}%`}{" "}
                    ({forecast.accuracy.samples} previsões medidas)
                  </p>
                )}
              </div>
            ) : (
              <p className="bd-learning-empty">
                A previsão nasce do histórico da casa — o monitor de padrões ainda está coletando.
              </p>
            )}
          </section>

          <section className="bd-panel">
            <header className="bd-panel-head">
              <GraduationCap size={16} />
              <strong>Memória de aprendizado</strong>
              <span className="bd-panel-updated">
                <Badge tone="primary" dot>
                  {(learning?.memorySize ?? 0).toLocaleString("pt-BR")} registros
                </Badge>
              </span>
            </header>
            <div className="bd-learning">
              <div className="bd-learning-totals">
                <div>
                  <Database size={14} />
                  <strong>{(learning?.decisions ?? 0).toLocaleString("pt-BR")}</strong>
                  <span>decisões registradas</span>
                </div>
                <div>
                  <Check size={14} />
                  <strong>{(learning?.feedbacks ?? 0).toLocaleString("pt-BR")}</strong>
                  <span>vereditos humanos</span>
                </div>
              </div>
              {learning?.resolution && learning.resolution.observed > 0 && (
                <p className="bd-learning-resolution">
                  Desfecho real: <strong>
                    {learning.resolution.rate !== null
                      ? `${Math.round(learning.resolution.rate * 100)}%`
                      : "—"}
                  </strong>{" "}
                  das recomendações de mesa resolvidas
                  {learning.resolution.avgMinutes
                    ? ` em ~${learning.resolution.avgMinutes}min`
                    : ""}{" "}
                  ({learning.resolution.observed} observada
                  {learning.resolution.observed === 1 ? "" : "s"} · sem clique humano)
                </p>
              )}
              {profile && profile.sessionsSampled > 0 && (
                <div className="bd-profile">
                  <span className="bd-profile-label">
                    O normal da casa <em>({profile.sessionsSampled} sessões · {profile.windowDays}d)</em>
                  </span>
                  <div className="bd-profile-chips">
                    {profile.stayOverallMin != null && (
                      <span className="bd-profile-chip">
                        Permanência <strong>{formatElapsed(profile.stayOverallMin)}</strong>
                      </span>
                    )}
                    {profile.cleaningMedianMin != null && (
                      <span className="bd-profile-chip">
                        Limpeza <strong>{profile.cleaningMedianMin}min</strong>
                      </span>
                    )}
                    {profile.paymentMedianMin != null && (
                      <span className="bd-profile-chip">
                        Espera pgto <strong>{formatElapsed(profile.paymentMedianMin)}</strong>
                      </span>
                    )}
                    {Object.entries(profile.prepByStation).map(([station, stat]) => (
                      <span key={station} className="bd-profile-chip">
                        Preparo {station === "BAR" ? "bar" : "cozinha"} <strong>{stat.medianMin}min</strong>
                      </span>
                    ))}
                    {Object.entries(profile.ticketByDaypart).map(([daypart, stat]) => (
                      <span key={daypart} className="bd-profile-chip">
                        Ticket {DAYPART_LABEL[daypart] ?? daypart}{" "}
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
                        <span className="bd-learning-kind-label">{LEARNING_KIND_LABEL[kind.kind] ?? kind.kind}</span>
                        <div className="bd-learning-bar">
                          <span style={{ width: `${rate}%`, background: rate >= 60 ? "var(--ros-success)" : rate >= 34 ? "var(--ros-warning)" : "var(--ros-danger)" }} />
                        </div>
                        <span className="bd-learning-kind-rate">
                          {rate}% · {kind.accepted + kind.rejected} veredito(s)
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="bd-learning-empty">
                  A IA ainda não recebeu vereditos suficientes nesta janela — cada "Resolver" ou "Ignorar" vira memória e recalibra os próximos briefings.
                </p>
              )}
              {learningArms.length > 0 && (
                <div className="bd-credit">
                  <span className="bd-credit-title">
                    O que funciona, por contexto <i>· crédito medido (feedback + desfecho)</i>
                  </span>
                  <div className="bd-credit-list">
                    {learningArms.slice(0, 6).map((arm) => {
                      const pct = Math.round(arm.rate * 100);
                      const tone = pct >= 60 ? "ok" : pct >= 40 ? "mid" : "low";
                      return (
                        <div key={arm.key} className={`bd-credit-arm is-${tone}`}>
                          <span className="bd-credit-arm-name">
                            {CREDIT_KIND_LABEL[arm.kind] ?? arm.kind}
                            <em>{CREDIT_BUCKET_LABEL[arm.bucket] ?? arm.bucket}</em>
                          </span>
                          <div className="bd-credit-bar">
                            <span style={{ width: `${pct}%` }} />
                          </div>
                          <span className="bd-credit-arm-rate">
                            {pct}% · {arm.successes}✓/{arm.failures}✗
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
                        Associação observada <i>· aceites vs. não aceites; não prova causalidade</i>
                      </span>
                      {sampleSufficient.length > 0 ? (
                        sampleSufficient.map((a) => (
                          <div key={a.key} className="bd-observed-association-row">
                            <span className="bd-observed-association-name">
                              {CREDIT_KIND_LABEL[a.kind] ?? a.kind} ·{" "}
                              {CREDIT_BUCKET_LABEL[a.bucket] ?? a.bucket}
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
                          A IA já mede o desfecho, mas ainda faltam aceites/rejeições
                          para comparar os grupos. Cada "Aplicar" ou feedback melhora
                          a leitura, ainda sujeita a viés de seleção e outros confundidores.
                        </p>
                      )}
                    </div>
                  );
                })()}
              {autonomy && autonomy.rungs.length > 0 && (
                <div className="bd-autonomy">
                  <span className="bd-autonomy-title">
                    Escada de autonomia <i>· a IA conquista (e perde) o direito de agir por mérito</i>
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
                          <div className="bd-autonomy-ladder" role="img" aria-label={`Degrau ${rung.levelLabel}`}>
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
                                <span key={step.level} className={`bd-autonomy-step is-${state}`} title={step.short}>
                                  <em>{step.short}</em>
                                </span>
                              );
                            })}
                          </div>
                          <div className="bd-autonomy-merit">
                            <div className="bd-autonomy-merit-bar">
                              <span style={{ width: `${meritPct}%` }} />
                            </div>
                            <span className="bd-autonomy-merit-val">mérito {meritPct}%</span>
                          </div>
                          <p className="bd-autonomy-reason">
                            {rung.reason}
                            {rung.readyForMore && (
                              <em className="bd-autonomy-ready"> — pronta para mais, libere no piloto automático</em>
                            )}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                  {autonomy.transitions.length > 0 && (
                    <div className="bd-autonomy-log">
                      <span>Movimentos recentes:</span>
                      {autonomy.transitions.slice(0, 4).map((t, i) => (
                        <em key={`${t.actionKey}-${t.at}-${i}`} className={`mv-${t.direction}`}>
                          {t.direction === "up" ? "▲" : "▼"} {t.label}: {t.from} → {t.to}
                        </em>
                      ))}
                    </div>
                  )}
                </div>
              )}
              {learning && learning.lastAdjustments.length > 0 && (
                <div className="bd-learning-adjustments">
                  <span>Ajustes aplicados no último briefing:</span>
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
              <strong>Assistente</strong>
              <span>analisando em tempo real</span>
            </div>
            <Badge tone={briefing?.source === "llm" ? "primary" : "neutral"} className="bd-assistant-tag">
              <Sparkles size={11} /> {briefing?.source === "llm" ? "CLAUDE" : "REGRAS"}
            </Badge>
          </header>

          {actionRecommendations.length > 0 && (
            <div className="bd-actions">
              <span className="bd-recos-label">
                <Zap size={12} /> Ações prontas · 1 clique · auditado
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
                          Aplicar
                        </Button>
                      )}
                      <button
                        type="button"
                        className="bd-action-dismiss"
                        title="Descartar (a IA aprende)"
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
                  <Zap size={12} /> Piloto automático
                </span>
                {!autopilot.killSwitch && (
                  <span className="bd-autopilot-kill">parada de emergência ativa</span>
                )}
              </div>
              <p className="bd-autopilot-hint">
                A IA age sozinha só no que você liberar — e cada tipo destrava
                depois de você aplicá-lo à mão algumas vezes.
              </p>
              {autopilot.actions.map((action) => (
                <div key={action.actionKey} className="bd-autopilot-row">
                  <div className="bd-autopilot-copy">
                    <strong>{action.label}</strong>
                    <small>
                      {action.eligible
                        ? action.autoApplied > 0
                          ? `Liberado · ${action.autoApplied} auto-aplicações`
                          : `Liberado · ${action.manualApplied} aplicações manuais`
                        : `Trava: ${action.manualApplied}/${action.minManual} aplicações manuais`}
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
            <span className="bd-recos-label">Recomendações priorizadas</span>
            {recommendations.length > 0 ? (
              recommendations.map((rec, i) => (
                <div key={i} className={`bd-reco sev-${rec.severity ?? "info"}`}>
                  {rec.severity === "critical" && (
                    <div className="bd-reco-tag">
                      <TriangleAlert size={12} /> Ação imediata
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
                          <Check size={14} /> Feedback registrado — a IA aprendeu com você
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
                            Resolver
                          </Button>
                          <Button variant="secondary" size="sm" onClick={() => onFeedback("REJECTED")} disabled={feedbackPending}>
                            Ignorar
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))
            ) : (
              <EmptyState
                title="Operação sob controle"
                description={briefing?.refusedAll ? "A IA recusou-se a afirmar: sem evidência suficiente." : "Nada crítico agora."}
              />
            )}
            {briefing && briefing.refused.length > 0 && (
              <span className="bd-refused">
                {briefing.refused.length} afirmação(ões) recusada(s) pelo guard — evidência ausente ou inexistente.
              </span>
            )}
          </div>
        </aside>
      </div>

      {councilOpen && council && (
        <Modal
          title={`Conselho da ${SINAPSE_NAME}`}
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
              {councilLoading ? "Deliberando…" : "Deliberar de novo"}
            </Button>
          }
        >
          <CouncilBody council={council} onOpenTable={onOpenTable} />
        </Modal>
      )}

      {menuOpen && menu && (
        <Modal
          title="Engenharia de cardápio"
          subtitle="Margem × popularidade — dados reais das vendas"
          icon={<UtensilsCrossed size={18} />}
          size="lg"
          onClose={() => setMenuOpen(false)}
        >
          <MenuEngineering matrix={menu} />
        </Modal>
      )}

      {stockOpen && stock && (
        <Modal
          title="Demanda & estoque"
          subtitle="Risco de ruptura pela curva de consumo — dados reais"
          icon={<Boxes size={18} />}
          size="lg"
          onClose={() => setStockOpen(false)}
        >
          <StockRisk forecast={stock} />
        </Modal>
      )}

      {dailyOpen && daily && (
        <Modal
          title="Resumo do dia"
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
          title="Benchmark da rede"
          subtitle={`${benchmark.branches} filiais do grupo`}
          icon={<BarChart3 size={18} />}
          size="lg"
          onClose={() => setBenchmarkOpen(false)}
        >
          <Benchmark data={benchmark} />
        </Modal>
      )}

      {memoryOpen && (
        <Modal
          title="Memória episódica"
          subtitle="Os casos que a Sinapse viveu — e o que ela recorda agora"
          icon={<BrainCog size={18} />}
          size="lg"
          onClose={() => setMemoryOpen(false)}
        >
          <MemoryTimeline episodes={episodes} recall={recall} />
        </Modal>
      )}

      {metacogOpen && metacognition && (
        <Modal
          title="O que a IA sabe (e não sabe)"
          subtitle="A autoavaliação honesta da Sinapse"
          icon={<GaugeIcon size={18} />}
          size="lg"
          onClose={() => setMetacogOpen(false)}
        >
          <Metacognition data={metacognition} />
        </Modal>
      )}

      {discoveriesOpen && hypotheses && (
        <Modal
          title="O que a IA descobriu"
          subtitle="Padrões observacionais detectados no histórico"
          icon={<Moon size={18} />}
          size="lg"
          onClose={() => setDiscoveriesOpen(false)}
        >
          <Discoveries data={hypotheses} />
        </Modal>
      )}

      {initiativeOpen && initiative && (
        <Modal
          title="Iniciativa da Sinapse"
          subtitle="Quando a IA te procura — e como você controla isso"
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

/** Conteúdo do Conselho dentro do modal: conclusão + raciocínio completo
 * (agente a agente, com quem responde a quem e as refs clicáveis). O cabeçalho
 * e o "Deliberar de novo" ficam por conta do Modal que o embrulha. */
function CouncilBody({
  council,
  onOpenTable,
}: {
  council: Deliberation;
  onOpenTable?: (tableId: string) => void;
}) {
  return (
    <div className="bd-council-modal">
      <div className="bd-council-conclusion">
        <span>Conclusão do conselho</span>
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
                  <span className="bd-council-act">{COUNCIL_ACT_LABEL[step.act] ?? step.act}</span>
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
                          title={tableId ? "Abrir a mesa no salão" : ref}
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
