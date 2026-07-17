import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowUp, History, Sparkles, Table2, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type ChatHistoryItem,
  type ChatMessage,
  type ChatSource,
} from "../../lib/api";
import { Markdown } from "./Markdown";
import {
  AGENT_COLOR,
  AGENT_FALLBACK_ICON,
  AGENT_ICON,
  SINAPSE_NAME,
  type Translator,
} from "./agents";

/**
 * "Pergunte a Sinapse" (Degrau 3, redesenho). Chat sobre a MESMA verdade do
 * briefing: cada resposta vem de tool-use nos servicos de evidencia, renderizada
 * em markdown, com o TRACE real dos agentes consultados. Os chips de ref levam
 * o gestor direto a mesa no salao — mesmo pulmao.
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
const TOOL_AGENT: Record<string, { key: string; nameKey: string }> = {
  get_current_situation: { key: "sentinela", nameKey: "brain.chat.toolAgent.sentinela" },
  get_forecast: { key: "oraculo", nameKey: "brain.chat.toolAgent.oraculo" },
  get_operating_profile: { key: "cronista", nameKey: "brain.chat.toolAgent.cronista" },
  get_ai_performance: { key: "auditor", nameKey: "brain.chat.toolAgent.auditor" },
  get_pending_actions: { key: "estrategista", nameKey: "brain.chat.toolAgent.estrategista" },
};

const SUGGESTION_KEYS = [
  "brain.chat.suggestions.salonNow",
  "brain.chat.suggestions.whatFirst",
  "brain.chat.suggestions.aboveNormal",
  "brain.chat.suggestions.tableAtRisk",
  "brain.chat.suggestions.autopilotWorth",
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
  const { t } = useTranslation();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const agentsQuery = useQuery({
    queryKey: ["brain", "agents"],
    queryFn: () => api.brainAgents(token as string),
    enabled: Boolean(token),
    refetchInterval: 30_000,
  });

  // Historico de conversas (so busca quando o gestor abre o painel).
  const historyQuery = useQuery({
    queryKey: ["assistant", "chat-history"],
    queryFn: () => api.assistantChatHistory(token as string),
    enabled: Boolean(token) && historyOpen,
    staleTime: 30_000,
  });

  /** Abre uma conversa passada como ponto de partida do thread atual. */
  function loadFromHistory(item: ChatHistoryItem) {
    setTurns([
      { id: `h-u-${item.id}`, role: "user", content: item.question },
      {
        id: `h-a-${item.id}`,
        role: "assistant",
        content: item.answer,
        source: item.source,
      },
    ]);
    setHistoryOpen(false);
    setDraft("");
  }

  const history = useMemo<ChatMessage[]>(
    () =>
      turns
        .filter((turn) => !turn.pending && !turn.error)
        .map((turn) => ({ role: turn.role, content: turn.content })),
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
          prev.map((turn) =>
            turn.id === pendingId
              ? {
                  ...turn,
                  content: reply.answer,
                  source: reply.source,
                  sources: reply.sources,
                  toolsUsed: reply.toolsUsed,
                  pending: false,
                }
              : turn,
          ),
        );
      },
      onError: (error) => {
        setTurns((prev) =>
          prev.map((turn) =>
            turn.id === pendingId
              ? {
                  ...turn,
                  content:
                    error instanceof Error ? error.message : t("brain.chat.answerError"),
                  pending: false,
                  error: true,
                }
              : turn,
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
          <ArrowLeft size={16} /> {t("brain.chat.backToPanel")}
        </button>
        <div className="bchat-title">
          <span className="bchat-title-icon">
            <Sparkles size={18} />
          </span>
          <div>
            <strong>{t("brain.chat.title", { name: SINAPSE_NAME })}</strong>
            <span>{t("brain.chat.subtitle")}</span>
          </div>
        </div>
        <div className="bchat-head-tools">
          {turns.length > 0 && (
            <button
              type="button"
              className="bchat-tool-btn"
              onClick={() => {
                setTurns([]);
                setDraft("");
              }}
              title={t("brain.chat.newChatTitle")}
            >
              <Trash2 size={14} /> <span>{t("brain.chat.newChat")}</span>
            </button>
          )}
          <button
            type="button"
            className={`bchat-tool-btn${historyOpen ? " is-active" : ""}`}
            onClick={() => setHistoryOpen((v) => !v)}
            title={t("brain.chat.historyTitle")}
          >
            <History size={14} /> <span>{t("brain.chat.history")}</span>
          </button>
        </div>
        {agents.length > 0 && (
          <div className="bchat-agents" title={t("brain.chat.agentsTitle")}>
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
            <strong>{t("brain.chat.emptyTitle", { name: SINAPSE_NAME })}</strong>
            <p>{t("brain.chat.emptyBody")}</p>
            <div className="bchat-suggestions">
              {SUGGESTION_KEYS.map((key, i) => {
                const q = t(key);
                return (
                  <button
                    key={key}
                    type="button"
                    style={{ animationDelay: `${i * 60}ms` }}
                    onClick={() => send(q)}
                  >
                    {q}
                  </button>
                );
              })}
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
                              {t(agent.nameKey)}
                            </span>
                          );
                        })}
                      <span className="bchat-trace-label">{t("brain.chat.consulted")}</span>
                    </div>
                  )}
                {turn.pending ? (
                  <span className="bchat-typing">
                    <i />
                    <i />
                    <i />
                    <em>{t("brain.chat.thinking", { name: SINAPSE_NAME })}</em>
                  </span>
                ) : turn.role === "assistant" && !turn.error ? (
                  <div className="bchat-answer">
                    <Markdown text={turn.content} />
                  </div>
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
                          title={tableId ? t("brain.common.openTableInSalon") : s.label}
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
                      ? t("brain.chat.sourceLlm")
                      : t("brain.chat.sourceDeterministic")}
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
          placeholder={t("brain.chat.placeholder", { name: SINAPSE_NAME })}
          disabled={askMutation.isPending}
        />
        <button type="submit" disabled={askMutation.isPending || !draft.trim()}>
          <ArrowUp size={17} />
        </button>
      </form>

      {historyOpen && (
        <div className="bchat-history" role="dialog" aria-label={t("brain.chat.historyAria")}>
          <div
            className="bchat-history-overlay"
            onClick={() => setHistoryOpen(false)}
            aria-hidden="true"
          />
          <aside className="bchat-history-panel">
            <header className="bchat-history-head">
              <strong>
                <History size={15} /> {t("brain.chat.previousChats")}
              </strong>
              <button type="button" onClick={() => setHistoryOpen(false)} title={t("brain.chat.close")}>
                <X size={16} />
              </button>
            </header>
            <div className="bchat-history-list">
              {historyQuery.isLoading ? (
                <p className="bchat-history-empty">{t("common.loading")}</p>
              ) : (historyQuery.data ?? []).length === 0 ? (
                <p className="bchat-history-empty">{t("brain.chat.historyEmpty")}</p>
              ) : (
                (historyQuery.data ?? []).map((item, i) => (
                  <button
                    key={item.id}
                    type="button"
                    className="bchat-history-item"
                    style={{ animationDelay: `${i * 35}ms` }}
                    onClick={() => loadFromHistory(item)}
                  >
                    <span className="bchat-history-q">{item.question}</span>
                    <span className="bchat-history-meta">
                      {formatWhen(t, item.createdAt)}
                      {item.source === "deterministic" ? t("brain.chat.localModeSuffix") : ""}
                    </span>
                  </button>
                ))
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

/** Data curta e amigavel para o historico ("hoje 14:32" / "07/07 14:32"). */
function formatWhen(t: Translator, iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (sameDay) return t("brain.chat.todayAt", { time });
  return `${d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })} ${time}`;
}
