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
  TriangleAlert,
} from "lucide-react";
import {
  api,
  type AiVerdict,
  type AssistantBriefing,
  type AssistantLearning,
  type BrainState,
  type OperationalRiskLevel,
} from "../../lib/api";
import { formatCurrency } from "../../ui/formatters";
import { Badge, Button, EmptyState, MetricCard, PageHeader } from "../../ui/components";
import { Gauge } from "./Gauge";
import { useBrainDashboard, type FlowTicket } from "./brain-dashboard-data";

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
  other: "Outros",
};

/** Cor de carga: verde tranquilo → âmbar sob pressão → vermelho crítico. */
function loadColor(pct: number): string {
  if (pct >= 85) return "var(--danger)";
  if (pct >= 50) return "var(--st-occupied)";
  return "var(--st-available)";
}

export function BrainDashboard({
  token,
  realtimeActive,
  brain,
  briefing,
  learning,
  acceptanceRate,
  givenVerdict,
  feedbackPending,
  onFeedback,
  onEnterCerebro,
}: {
  token: string | null;
  realtimeActive: boolean;
  brain: BrainState | null;
  briefing: AssistantBriefing | null;
  learning: AssistantLearning | null;
  acceptanceRate: number | null;
  givenVerdict?: AiVerdict;
  feedbackPending: boolean;
  onFeedback: (verdict: AiVerdict) => void;
  onEnterCerebro: () => void;
}) {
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
          <Button variant="primary" icon={<BrainCircuit size={15} />} onClick={onEnterCerebro}>
            Entrar no Cérebro
          </Button>
        </div>
      </div>

      <PageHeader
        kicker="IA OPERACIONAL"
        kickerIcon={<BrainCircuit size={13} />}
        title="Cérebro Operacional"
        subtitle="A operação como sistema vivo — cada pulso é um evento real, rastreável à verdade do salão."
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
          </div>
        }
      />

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
