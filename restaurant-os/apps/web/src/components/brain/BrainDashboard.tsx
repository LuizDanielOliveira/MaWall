import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  BrainCircuit,
  Check,
  ChefHat,
  Database,
  Download,
  GraduationCap,
  Lightbulb,
  Search,
  Sparkles,
  SlidersHorizontal,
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
  type BrainState,
  type Deliberation,
  type OperationalRiskLevel,
} from "../../lib/api";
import { RefreshCw, Table2, Users } from "lucide-react";
import { formatCurrency, formatElapsed } from "../../ui/formatters";
import { usePermissions } from "../../auth/permissions";
import { Badge, Button, EmptyState, MetricCard, PageHeader, Toggle } from "../../ui/components";
import { Gauge } from "./Gauge";
import { useBrainDashboard, type FlowTicket } from "./brain-dashboard-data";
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

const PIPELINE_STAGES = [
  { key: "ingerir", label: "Ingerir", icon: Download },
  { key: "detectar", label: "Detectar", icon: Search },
  { key: "priorizar", label: "Priorizar", icon: SlidersHorizontal },
  { key: "recomendar", label: "Recomendar", icon: Lightbulb },
] as const;

const LEARNING_KIND_LABEL: Record<string, string> = {
  load: "Carga operacional",
  deadline_breach: "Prazos estourados",
  ranking: "Fila de preparo",
  table: "Mesas do salão",
  salon: "Salão (padrões/previsão)",
  other: "Outros",
};

/** Cor de carga: verde tranquilo → âmbar sob pressão → vermelho crítico. */
function loadColor(pct: number): string {
  if (pct >= 85) return "var(--danger)";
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
  const [pipelineCurrent, setPipelineCurrent] = useState(0);
  const reasoningRef = useRef<HTMLParagraphElement | null>(null);

  // Relógio com segundos, como no design.
  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date().toLocaleTimeString("pt-BR")), 1_000);
    return () => window.clearInterval(timer);
  }, []);

  // Esteira do pipeline: destaque cíclico (a IA "trabalhando").
  useEffect(() => {
    const timer = window.setInterval(() => setPipelineCurrent((i) => (i + 1) % PIPELINE_STAGES.length), 1_600);
    return () => window.clearInterval(timer);
  }, []);

  const branchQuery = useQuery({
    queryKey: ["branch", "current"],
    queryFn: () => api.branchesCurrent(token as string),
    enabled: Boolean(token),
    staleTime: 5 * 60_000,
  });

  const recommendations = briefing?.recommendations ?? [];
  const signalCount = recommendations.length + (briefing?.refused.length ?? 0);
  const pipelineActive = Boolean(briefing);
  const learnedKinds = (learning?.kinds ?? []).filter((k) => k.accepted + k.rejected > 0);

  // Raciocínio ao vivo: typewriter sobre os textos REAIS das recomendações.
  const thoughts = recommendations.length
    ? recommendations.map((r) => r.text)
    : ["Nenhum sinal crítico no momento — operação sob controle."];
  const thoughtsKey = thoughts.join("\n");
  useEffect(() => {
    let ti = 0;
    let ci = 0;
    let phase: "typing" | "hold" | "clear" = "typing";
    let hold = 0;
    const timer = window.setInterval(() => {
      const el = reasoningRef.current;
      if (!el) return;
      const text = thoughts[ti % thoughts.length];
      if (phase === "typing") {
        ci++;
        el.textContent = text.slice(0, ci);
        if (ci >= text.length) {
          phase = "hold";
          hold = 0;
        }
      } else if (phase === "hold") {
        hold++;
        if (hold > 70) phase = "clear";
      } else {
        ci -= 4;
        if (ci <= 0) {
          ci = 0;
          ti = (ti + 1) % thoughts.length;
          phase = "typing";
        }
        el.textContent = text.slice(0, Math.max(0, ci));
      }
    }, 35);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thoughtsKey]);

  const overdue = data.metrics.emPreparo - data.metrics.emPreparoNoPrazo;

  return (
    <div className="brain-dash">
      <div className="bd-toolbar">
        <span className="bd-branch">
          {branchQuery.data?.name ?? "Filial"} <i>·</i> {clock}
        </span>
        <div className="bd-toolbar-actions">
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
        subtitle="A inteligência viva do Restaurant OS — seis agentes lendo a operação em tempo real, rastreáveis à verdade do salão."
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

      {council && (
        <CouncilThread
          council={council}
          loading={councilLoading}
          onDeliberate={onDeliberate}
          onOpenTable={onOpenTable}
        />
      )}

      {agents.length > 0 && (
        <div className="bd-agents">
          {agents.map((agent) => {
            const Icon = AGENT_ICON[agent.key] ?? AGENT_FALLBACK_ICON;
            const color = AGENT_COLOR[agent.tone] ?? "var(--accent-strong)";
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

      <div className="bd-metrics">
        <MetricCard className="bd-m bd-m-accent" label="Mesas abertas" value={data.metrics.mesasAbertas} sub={`${data.metrics.mesasEmAtencao} em atenção`} />
        <MetricCard className="bd-m bd-m-info" label="Pedidos ativos" value={data.metrics.pedidosAtivos} sub={data.metrics.pedidosSubLabel} />
        <MetricCard
          className={`bd-m ${overdue > 0 ? "bd-m-danger" : "bd-m-warning"}`}
          label="Em preparo"
          value={data.metrics.emPreparo}
          sub={overdue > 0 ? `${overdue} fora do prazo` : "no prazo"}
        />
        <MetricCard className="bd-m bd-m-success" label="Prontos" value={data.metrics.prontos} sub={data.metrics.prontosSubLabel} />
        <MetricCard
          className="bd-m bd-m-payment"
          label="Aguard. pgto"
          value={data.metrics.aguardPgto}
          sub={`${formatCurrency(data.metrics.aguardPgtoCents)} em aberto`}
        />
        <MetricCard
          className="bd-m bd-m-accent"
          label="Faturamento"
          value={formatCurrency(data.metrics.faturamentoCents, undefined, { maximumFractionDigits: 0 })}
          sub={
            data.metrics.faturamentoVsMediaPct != null
              ? `turno · ${data.metrics.faturamentoVsMediaPct >= 0 ? "+" : ""}${data.metrics.faturamentoVsMediaPct}% vs média`
              : "turno atual"
          }
        />
      </div>

      <div className="bd-grid">
        <div className="bd-stack">
          <section className="bd-panel">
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
                color={data.vitals.filaPagamento >= 3 ? "var(--danger)" : "var(--st-available)"}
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
                                  ? "var(--danger)"
                                  : window.expectedFree <= 3
                                    ? "var(--warning)"
                                    : "var(--success)",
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
              <ChefHat size={16} />
              <strong>Fluxo da cozinha</strong>
              <span className="bd-panel-updated">
                <Badge tone={overdue > 0 ? "danger" : "success"} dot>
                  {overdue} prazo(s) estourado(s)
                </Badge>
              </span>
            </header>
            <div className="bd-kanban">
              <BdColumn title="Fila" tickets={data.kitchenFlow.fila} />
              <BdColumn title="Em preparo" tickets={data.kitchenFlow.emPreparo} tone="warning" />
              <BdColumn title="Pronto" tickets={data.kitchenFlow.pronto} tone="success" />
              <BdColumn title="Servido" tickets={data.kitchenFlow.servido} muted />
            </div>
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
                          <span style={{ width: `${rate}%`, background: rate >= 60 ? "var(--success)" : rate >= 34 ? "var(--warning)" : "var(--danger)" }} />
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

          <div className="bd-pipeline">
            {PIPELINE_STAGES.map((stage, i) => {
              const Icon = stage.icon;
              const active =
                pipelineActive &&
                (i === 0 ||
                  (i === 1 && (briefing?.evidenceCount ?? 0) > 0) ||
                  (i >= 2 && recommendations.length > 0));
              return (
                <div
                  key={stage.key}
                  className={`bd-pipeline-stage ${active ? "is-active" : ""} ${i === pipelineCurrent ? "is-current" : ""}`}
                >
                  <span className="bd-pipeline-icon">
                    <Icon size={16} />
                  </span>
                  <span className="bd-pipeline-label">{stage.label}</span>
                </div>
              );
            })}
          </div>

          <div className="bd-assistant-stats">
            <div>
              <strong>{(briefing?.evidenceCount ?? 0).toLocaleString("pt-BR")}</strong>
              <span>eventos lidos</span>
            </div>
            <div>
              <strong className="is-warning">{signalCount}</strong>
              <span>sinais</span>
            </div>
            <div>
              <strong className="is-accent">{recommendations.length}</strong>
              <span>ações</span>
            </div>
          </div>

          <div className="bd-reasoning">
            <span className="bd-reasoning-label">
              <Activity size={12} /> Raciocínio
            </span>
            <div className="bd-reasoning-body">
              <p ref={reasoningRef} />
              <span className="bd-reasoning-caret" />
            </div>
          </div>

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
    </div>
  );
}

function CouncilThread({
  council,
  loading,
  onDeliberate,
  onOpenTable,
}: {
  council: Deliberation;
  loading: boolean;
  onDeliberate: () => void;
  onOpenTable?: (tableId: string) => void;
}) {
  return (
    <section className="bd-council">
      <header className="bd-council-head">
        <div className="bd-council-title">
          <span className="bd-council-icon">
            <Users size={16} />
          </span>
          <div>
            <strong>Conselho da {SINAPSE_NAME}</strong>
            <span>{council.question}</span>
          </div>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={<RefreshCw size={14} className={loading ? "bd-spin" : undefined} />}
          disabled={loading}
          onClick={onDeliberate}
        >
          {loading ? "Deliberando…" : "Deliberar de novo"}
        </Button>
      </header>

      <div className="bd-council-thread">
        {council.steps.map((step, i) => {
          const Icon = AGENT_ICON[step.agentKey] ?? AGENT_FALLBACK_ICON;
          const color = AGENT_COLOR[step.tone] ?? "var(--accent-strong)";
          return (
            <div
              key={i}
              className="bd-council-step"
              style={{ "--agent": color, animationDelay: `${i * 70}ms` } as React.CSSProperties}
            >
              <span className="bd-council-avatar">
                <Icon size={14} />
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

      <div className="bd-council-conclusion">
        <span>Conclusão</span>
        <strong>{council.conclusion}</strong>
      </div>
    </section>
  );
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function BdColumn({
  title,
  tickets,
  tone,
  muted,
}: {
  title: string;
  tickets: FlowTicket[];
  tone?: "warning" | "success";
  muted?: boolean;
}) {
  return (
    <div className={`bd-column ${tone ? `is-${tone}` : ""} ${muted ? "is-muted" : ""}`}>
      <header>
        <strong>{title}</strong>
        <span>{tickets.length}</span>
      </header>
      <div className="bd-column-list">
        {tickets.length === 0 ? (
          <div className="bd-column-empty">—</div>
        ) : (
          tickets.map((ticket) => (
            <div key={ticket.id} className="bd-ticket">
              <div className="bd-ticket-head">
                <span className="bd-ticket-code">{ticket.code}</span>
                <span className="bd-ticket-time">{ticket.elapsedLabel}</span>
              </div>
              <div className="bd-ticket-name">{ticket.name}</div>
              <div className="bd-ticket-table">{ticket.table}</div>
              <div className="bd-ticket-bar">
                <span style={{ width: `${Math.round(ticket.progress * 100)}%` }} />
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
