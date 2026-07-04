import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUp, Sparkles, Table2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ChatMessage, type ChatSource } from "../../lib/api";
import { Markdown } from "./Markdown";
import {
  AGENT_COLOR,
  AGENT_FALLBACK_ICON,
  AGENT_ICON,
  SINAPSE_NAME,
} from "./agents";

/**
 * "Pergunte à Sinapse" (Degrau 3, redesenho). Chat sobre a MESMA verdade do
 * briefing: cada resposta vem de tool-use nos serviços de evidência, renderizada
 * em markdown, com o TRACE real dos agentes consultados. Os chips de ref levam
 * o gestor direto à mesa no salão — mesmo pulmão.
 */

type Turn = ChatMessage & {
  id: string;
  source?: "llm" | "deterministic";
  sources?: ChatSource[];
  toolsUsed?: string[];
  pending?: boolean;
  error?: boolean;
};

/** tool do backend → agente que a executa (trace da Sinapse). */
const TOOL_AGENT: Record<string, { key: string; name: string }> = {
  get_current_situation: { key: "sentinela", name: "Sentinela" },
  get_forecast: { key: "oraculo", name: "Oráculo" },
  get_operating_profile: { key: "cronista", name: "Cronista" },
  get_ai_performance: { key: "auditor", name: "Auditor" },
  get_pending_actions: { key: "estrategista", name: "Estrategista" },
};

const SUGGESTIONS = [
  "Como está o salão agora?",
  "O que eu faço primeiro?",
  "O movimento está acima do normal de hoje?",
  "Alguma mesa em risco?",
  "Vale a pena ligar o piloto automático de alguma ação?",
];

export function BrainChat({
  token,
  onBack,
  onOpenTable,
}: {
  token: string | null;
  onBack: () => void;
  onOpenTable?: (tableId: string) => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const agentsQuery = useQuery({
    queryKey: ["brain", "agents"],
    queryFn: () => api.brainAgents(token as string),
    enabled: Boolean(token),
    refetchInterval: 30_000,
  });

  const history = useMemo<ChatMessage[]>(
    () =>
      turns
        .filter((t) => !t.pending && !t.error)
        .map((t) => ({ role: t.role, content: t.content })),
    [turns],
  );

  const askMutation = useMutation({
    mutationFn: (question: string) =>
      api.assistantChat(token as string, { question, history }),
  });

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [turns]);

  function send(question: string) {
    const trimmed = question.trim();
    if (!trimmed || askMutation.isPending) return;
    const userTurn: Turn = { id: `u-${Date.now()}`, role: "user", content: trimmed };
    const pendingId = `a-${Date.now()}`;
    setTurns((prev) => [
      ...prev,
      userTurn,
      { id: pendingId, role: "assistant", content: "", pending: true },
    ]);
    setDraft("");

    askMutation.mutate(trimmed, {
      onSuccess: (reply) => {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === pendingId
              ? {
                  ...t,
                  content: reply.answer,
                  source: reply.source,
                  sources: reply.sources,
                  toolsUsed: reply.toolsUsed,
                  pending: false,
                }
              : t,
          ),
        );
      },
      onError: (error) => {
        setTurns((prev) =>
          prev.map((t) =>
            t.id === pendingId
              ? {
                  ...t,
                  content:
                    error instanceof Error ? error.message : "Não consegui responder agora.",
                  pending: false,
                  error: true,
                }
              : t,
          ),
        );
      },
    });
  }

  const agents = agentsQuery.data ?? [];

  return (
    <div className="brain-chat">
      <div className="bchat-aurora" aria-hidden="true" />
      <header className="bchat-head">
        <button type="button" className="bchat-back" onClick={onBack}>
          <ArrowLeft size={16} /> Painel
        </button>
        <div className="bchat-title">
          <span className="bchat-title-icon">
            <Sparkles size={18} />
          </span>
          <div>
            <strong>Pergunte à {SINAPSE_NAME}</strong>
            <span>fundamentado na verdade viva do salão · somente leitura</span>
          </div>
        </div>
        {agents.length > 0 && (
          <div className="bchat-agents" title="Os agentes que sustentam cada resposta">
            {agents.map((agent) => {
              const Icon = AGENT_ICON[agent.key] ?? AGENT_FALLBACK_ICON;
              return (
                <span
                  key={agent.key}
                  className={`bchat-agent state-${agent.state}`}
                  style={{ "--agent": AGENT_COLOR[agent.tone] } as React.CSSProperties}
                  title={`${agent.name} · ${agent.role} — ${agent.detail}`}
                >
                  <Icon size={13} />
                </span>
              );
            })}
          </div>
        )}
      </header>

      <div className="bchat-scroll" ref={scrollRef}>
        {turns.length === 0 ? (
          <div className="bchat-empty">
            <span className="bchat-empty-icon">
              <Sparkles size={28} />
            </span>
            <strong>A {SINAPSE_NAME} conhece a operação inteira.</strong>
            <p>
              Pergunte sobre o salão, a previsão, o padrão da casa ou o que fazer
              agora. Seis agentes leem a verdade viva e cada resposta cita a
              evidência que a sustenta.
            </p>
            <div className="bchat-suggestions">
              {SUGGESTIONS.map((q, i) => (
                <button
                  key={q}
                  type="button"
                  style={{ animationDelay: `${i * 60}ms` }}
                  onClick={() => send(q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => (
            <div key={turn.id} className={`bchat-turn is-${turn.role}`}>
              {turn.role === "assistant" && (
                <span className="bchat-avatar">
                  <Sparkles size={14} />
                </span>
              )}
              <div className="bchat-bubble">
                {turn.role === "assistant" &&
                  !turn.pending &&
                  turn.toolsUsed &&
                  turn.toolsUsed.length > 0 && (
                    <div className="bchat-trace">
                      {turn.toolsUsed
                        .map((tool) => TOOL_AGENT[tool])
                        .filter(Boolean)
                        .map((agent) => {
                          const Icon = AGENT_ICON[agent.key] ?? AGENT_FALLBACK_ICON;
                          return (
                            <span key={agent.key} className="bchat-trace-agent">
                              <Icon size={11} />
                              {agent.name}
                            </span>
                          );
                        })}
                      <span className="bchat-trace-label">consultados</span>
                    </div>
                  )}
                {turn.pending ? (
                  <span className="bchat-typing">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : turn.role === "assistant" && !turn.error ? (
                  <Markdown text={turn.content} />
                ) : (
                  <p className={turn.error ? "bchat-text is-error" : "bchat-text"}>
                    {turn.content}
                  </p>
                )}
                {turn.sources && turn.sources.length > 0 && (
                  <div className="bchat-sources">
                    {turn.sources.map((s) => {
                      const tableId = s.ref.startsWith("table:")
                        ? s.ref.slice("table:".length)
                        : null;
                      return (
                        <button
                          key={s.ref}
                          type="button"
                          className="bchat-source"
                          disabled={!tableId || !onOpenTable}
                          title={tableId ? "Abrir a mesa no salão" : s.label}
                          onClick={() => tableId && onOpenTable?.(tableId)}
                        >
                          {tableId && <Table2 size={11} />}
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                {turn.role === "assistant" && !turn.pending && turn.source && (
                  <span className="bchat-source-tag">
                    {turn.source === "llm"
                      ? "Claude · sobre evidência real"
                      : "Modo determinístico"}
                  </span>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <form
        className="bchat-composer"
        onSubmit={(event) => {
          event.preventDefault();
          send(draft);
        }}
      >
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={`Pergunte à ${SINAPSE_NAME}…`}
          disabled={askMutation.isPending}
        />
        <button type="submit" disabled={askMutation.isPending || !draft.trim()}>
          <ArrowUp size={17} />
        </button>
      </form>
    </div>
  );
}
