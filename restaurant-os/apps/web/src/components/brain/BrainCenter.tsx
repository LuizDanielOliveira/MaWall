import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  BrainCircuit,
  Check,
  Cpu,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  api,
  type AiSeverity,
  type AiVerdict,
  type OperationalRiskLevel,
} from "../../lib/api";
import { NeuralBrain } from "./NeuralBrain";

const RISK_LABEL: Record<OperationalRiskLevel, string> = {
  NORMAL: "Normal",
  ATTENTION: "Atenção",
  OVERLOAD: "Sobrecarga",
  CRITICAL: "Crítico",
};

const SEVERITY_ICON: Record<AiSeverity, typeof Activity> = {
  info: Activity,
  warning: TriangleAlert,
  critical: TriangleAlert,
};

export function BrainCenter({
  token,
  realtimeActive,
}: {
  token: string | null;
  realtimeActive: boolean;
}) {
  const queryClient = useQueryClient();
  const [feedbackGiven, setFeedbackGiven] = useState<Record<string, AiVerdict>>({});

  const brainQuery = useQuery({
    queryKey: ["brain", "state"],
    queryFn: () => api.brainState(token as string),
    enabled: Boolean(token),
    refetchInterval: realtimeActive ? 5_000 : 4_000,
  });

  const briefingQuery = useQuery({
    queryKey: ["assistant", "briefing"],
    queryFn: () => api.assistantBriefing(token as string),
    enabled: Boolean(token),
    refetchInterval: 20_000,
  });

  const evalQuery = useQuery({
    queryKey: ["assistant", "eval"],
    queryFn: () => api.assistantEval(token as string),
    enabled: Boolean(token),
    refetchInterval: 30_000,
  });

  const feedbackMutation = useMutation({
    mutationFn: (input: { decisionLogId: string; verdict: AiVerdict }) =>
      api.assistantFeedback(token as string, input),
    onSuccess: (_data, input) => {
      setFeedbackGiven((prev) => ({ ...prev, [input.decisionLogId]: input.verdict }));
      queryClient.invalidateQueries({ queryKey: ["assistant", "eval"] });
    },
  });

  const brain = brainQuery.data ?? null;
  const briefing = briefingQuery.data ?? null;
  const risk = brain?.riskLevel ?? "NORMAL";
  const decisionId = briefing?.decisionId ?? null;
  const givenVerdict = decisionId ? feedbackGiven[decisionId] : undefined;

  const stages = useMemo(() => brain?.stages ?? [], [brain]);

  return (
    <div className={`brain-center risk-${risk.toLowerCase()}`}>
      <header className="brain-center-head">
        <div className="brain-center-title">
          <BrainCircuit size={26} />
          <div>
            <h1>Cérebro Operacional</h1>
            <p>
              A operação como sistema vivo — cada pulso é um evento real,
              rastreável à verdade do salão.
            </p>
          </div>
        </div>
        <div className="brain-center-metrics">
          <div className={`brain-risk-pill risk-${risk.toLowerCase()}`}>
            <Activity size={15} />
            <span>{RISK_LABEL[risk]}</span>
          </div>
          <div className="brain-metric">
            <strong>{brain?.pulse ?? 0}</strong>
            <small>eventos / 10min</small>
          </div>
          {evalQuery.data && evalQuery.data.acceptanceRate != null && (
            <div className="brain-metric">
              <strong>{Math.round(evalQuery.data.acceptanceRate * 100)}%</strong>
              <small>aceitação IA</small>
            </div>
          )}
        </div>
      </header>

      <div className="brain-center-grid">
        <section className="brain-stage-canvas">
          <NeuralBrain state={brain} />
          <div className="brain-hud">
            {stages.map((s) => (
              <div key={s.id} className="brain-hud-stage">
                <strong>{s.count}</strong>
                <span>{s.label}</span>
              </div>
            ))}
          </div>
          {!brain && (
            <div className="brain-hud-empty">Sincronizando com o spine…</div>
          )}
        </section>

        <aside className="brain-assistant">
          <header className="brain-assistant-head">
            <div className="brain-assistant-title">
              <Sparkles size={17} />
              <strong>Assistente</strong>
            </div>
            {briefing && (
              <span className={`brain-source brain-source-${briefing.source}`}>
                {briefing.source === "llm" ? (
                  <>
                    <Cpu size={12} /> Claude
                  </>
                ) : (
                  <>
                    <Cpu size={12} /> determinístico
                  </>
                )}
              </span>
            )}
          </header>

          <p className="brain-assistant-rule">
            Sem evidência rastreável a eventos, a IA se cala. Cada recomendação
            cita as provas que a sustentam.
          </p>

          <div className="brain-reco-list">
            {briefing?.recommendations.length ? (
              briefing.recommendations.map((rec, i) => {
                const Icon = SEVERITY_ICON[rec.severity ?? "info"];
                return (
                  <div key={i} className={`brain-reco sev-${rec.severity ?? "info"}`}>
                    <Icon size={15} className="brain-reco-icon" />
                    <div className="brain-reco-body">
                      <p>{rec.text}</p>
                      <div className="brain-reco-refs">
                        {rec.evidenceRefs.map((ref) => (
                          <span key={ref} className="brain-ref-chip">
                            {ref}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="brain-reco-empty">
                {briefing?.refusedAll
                  ? "A IA recusou-se a afirmar: sem evidência suficiente."
                  : "Operação sob controle — nada crítico agora."}
              </div>
            )}
          </div>

          {briefing && briefing.refused.length > 0 && (
            <div className="brain-refused">
              <X size={13} />
              {briefing.refused.length} afirmação(ões) recusada(s) pelo guard
              (evidência ausente ou inexistente).
            </div>
          )}

          {decisionId && (
            <div className="brain-feedback">
              {givenVerdict ? (
                <span className="brain-feedback-done">
                  <Check size={15} />
                  Feedback registrado ({givenVerdict === "ACCEPTED" ? "útil" : "descartado"})
                </span>
              ) : (
                <>
                  <span>Esta análise ajudou?</span>
                  <button
                    type="button"
                    className="brain-fb-btn ok"
                    disabled={feedbackMutation.isPending}
                    onClick={() =>
                      feedbackMutation.mutate({ decisionLogId: decisionId, verdict: "ACCEPTED" })
                    }
                  >
                    <ThumbsUp size={14} /> Útil
                  </button>
                  <button
                    type="button"
                    className="brain-fb-btn no"
                    disabled={feedbackMutation.isPending}
                    onClick={() =>
                      feedbackMutation.mutate({ decisionLogId: decisionId, verdict: "REJECTED" })
                    }
                  >
                    <ThumbsDown size={14} /> Descartar
                  </button>
                </>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
