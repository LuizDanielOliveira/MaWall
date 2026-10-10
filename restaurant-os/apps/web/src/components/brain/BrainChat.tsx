import { operatorErrorMessage } from "../../lib/operator-error";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  chatHistoryState,
  createLatestChatOperation,
  retryQuestionForTurn,
} from "../../lib/chat-interactions";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  Copy,
  History,
  RotateCcw,
  Sparkles,
  Square,
  Table2,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type ChatActionCard,
  type ChatConversationSummary,
  type ChatHistoryMessage,
  type ChatMessage,
  type ChatSource,
  type AiVerdict,
} from "../../lib/api";
import { Markdown } from "./Markdown";
import { ChatActionCards } from "./ChatActionCards";
import {
  AGENT_COLOR,
  AGENT_FALLBACK_ICON,
  AGENT_ICON,
  SINAPSE_NAME,
  type Translator,
} from "./agents";
import {
  branchDateKey,
  currentBranchDateKey,
  formatMonthDay,
  formatTime,
} from "../../ui/formatters";
import "./brain-chat.css";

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
  retryQuestion?: string;
  feedbackDecisionId?: string | null;
  actions?: ChatActionCard[];
};

/** tool do backend → agente que a executa (trace da Sinapse). */
const TOOL_AGENT: Record<string, { key: string; nameKey: string }> = {
  get_current_situation: {
    key: "sentinela",
    nameKey: "brain.chat.toolAgent.sentinela",
  },
  get_forecast: { key: "oraculo", nameKey: "brain.chat.toolAgent.oraculo" },
  get_operating_profile: {
    key: "cronista",
    nameKey: "brain.chat.toolAgent.cronista",
  },
  get_ai_performance: {
    key: "auditor",
    nameKey: "brain.chat.toolAgent.auditor",
  },
  get_pending_actions: {
    key: "estrategista",
    nameKey: "brain.chat.toolAgent.estrategista",
  },
};

/** Uma pergunta por assunto que a Sinapse responde com dado do restaurante. */
const SUGGESTION_KEYS = [
  "brain.chat.suggestions.overallToday",
  "brain.chat.suggestions.moneyWeek",
  "brain.chat.suggestions.busiestTimes",
  "brain.chat.suggestions.dayClose",
  "brain.chat.suggestions.menuProfit",
  "brain.chat.suggestions.howCloseCash",
];

export function BrainChat({
  token,
  onBack,
  onOpenTable,
  initialQuestion,
  askNonce = 0,
}: {
  token: string | null;
  onBack: () => void;
  onOpenTable?: (tableId: string) => void;
  /**
   * Pergunta digitada na barra do Comando do turno. A barra e o chat sao a
   * MESMA conversa: quem escreveu "onde esta o gargalo?" na tela nao deveria
   * ter de escrever de novo aqui dentro.
   */
  initialQuestion?: string | null;
  /**
   * Muda a cada pergunta enviada pela barra. E um contador, e nao o texto, que
   * dispara o envio — senao perguntar duas vezes a MESMA coisa (comum quando a
   * operacao mudou no meio) nao mandaria nada na segunda vez.
   */
  askNonce?: number;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [historySelection, setHistorySelection] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [feedbackBusy, setFeedbackBusy] = useState<Record<string, boolean>>({});
  const feedbackInFlight = useRef(new Set<string>());
  const historyOperation = useRef(createLatestChatOperation());
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const [feedbackByTurn, setFeedbackByTurn] = useState<
    Record<string, AiVerdict>
  >({});
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const historyPanelRef = useRef<HTMLElement | null>(null);
  const historyTriggerRef = useRef<HTMLButtonElement | null>(null);
  const requestControllerRef = useRef<AbortController | null>(null);
  const activeRequestIdRef = useRef<string | null>(null);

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
    retry: (failureCount, error) =>
      chatHistoryState({ isError: true, error }) !== "forbidden" &&
      failureCount < 2,
  });

  /** Abre uma conversa passada como ponto de partida do thread atual. */
  async function loadFromHistory(item: ChatConversationSummary) {
    if (!token) return;
    setHistorySelection(item.id);
    setHistoryError(null);
    const result = await historyOperation.current.run(() =>
      api.assistantChatMessages(token, item.id),
    );
    if (result.status === "stale") return;
    setHistorySelection(null);
    if (result.status === "error") {
      setHistoryError(
        operatorErrorMessage(result.error, t, t("brain.chat.historyLoadError")),
      );
      return;
    }
    setTurns(result.value.map(historyMessageToTurn));
    setConversationId(item.id);
    closeHistory();
    setDraft("");
  }

  const closeHistory = useCallback(() => {
    historyOperation.current.invalidate();
    setHistorySelection(null);
    setHistoryError(null);
    setHistoryOpen(false);
  }, []);

  const askMutation = useMutation({
    mutationFn: (input: {
      question: string;
      clientRequestId: string;
      signal: AbortSignal;
    }) =>
      api.assistantChat(
        token as string,
        {
          question: input.question,
          conversationId,
          clientRequestId: input.clientRequestId,
        },
        input.signal,
      ),
  });

  /*
   * ROLAR ATE O FIM SO QUANDO A PESSOA JA ESTAVA PERTO DO FIM.
   *
   * Quem subiu para reler uma resposta (copiar um numero, por exemplo) nao
   * pode ser puxado de volta quando a proxima chega. A distancia ate o fim e
   * lida a cada rolagem, ANTES de o novo turno entrar no DOM — depois dele o
   * `scrollHeight` ja cresceu e a conta mentiria. A propria pergunta sempre
   * rola: quem acabou de enviar quer ver o que enviou. E a suavizacao respeita
   * `prefers-reduced-motion`: a folha antiga tinha `scroll-behavior: smooth`
   * competindo com este scrollTo, e nenhum dos dois olhava a preferencia.
   */
  const nearEndRef = useRef(true);
  function trackScroll(event: React.UIEvent<HTMLDivElement>) {
    const node = event.currentTarget;
    nearEndRef.current =
      node.scrollHeight - node.scrollTop - node.clientHeight < 120;
  }
  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const last = turns.at(-1);
    const justAsked = last?.role === "user" || last?.pending === true;
    if (!justAsked && !nearEndRef.current) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    node.scrollTo({
      top: node.scrollHeight,
      behavior: reduced ? "auto" : "smooth",
    });
  }, [turns]);

  useEffect(() => {
    if (!historyOpen) return;
    const panel = historyPanelRef.current;
    const historyTrigger = historyTriggerRef.current;
    const first = panel?.querySelector<HTMLElement>(
      "button, [href], input, [tabindex]:not([tabindex='-1'])",
    );
    first?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeHistory();
        historyTrigger?.focus();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          "button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex='-1'])",
        ),
      );
      if (focusable.length === 0) return;
      const firstItem = focusable[0];
      const lastItem = focusable.at(-1);
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem?.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      historyTrigger?.focus();
    };
  }, [historyOpen, closeHistory]);

  useEffect(
    () => () => {
      const requestId = activeRequestIdRef.current;
      if (requestId && token) {
        void api.cancelAssistantChat(token, requestId).catch(() => undefined);
      }
      requestControllerRef.current?.abort();
      historyOperation.current.invalidate();
    },
    [token],
  );

  function send(question: string) {
    const trimmed = question.trim();
    if (!trimmed || askMutation.isPending) return;
    const userTurn: Turn = {
      id: `u-${Date.now()}`,
      role: "user",
      content: trimmed,
    };
    const pendingId = `a-${Date.now()}`;
    const clientRequestId = crypto.randomUUID();
    const controller = new AbortController();
    requestControllerRef.current = controller;
    activeRequestIdRef.current = clientRequestId;
    setActiveRequestId(clientRequestId);
    setActionError(null);
    setTurns((prev) => [
      ...prev,
      userTurn,
      {
        id: pendingId,
        role: "assistant",
        content: "",
        pending: true,
        retryQuestion: trimmed,
      },
    ]);
    setDraft("");

    askMutation.mutate(
      { question: trimmed, clientRequestId, signal: controller.signal },
      {
        onSuccess: (reply) => {
          void queryClient.invalidateQueries({
            queryKey: ["assistant", "chat-history"],
          });
          setConversationId(reply.conversationId);
          setTurns((prev) =>
            prev.map((turn) =>
              turn.id === pendingId
                ? {
                    ...turn,
                    content: reply.answer,
                    source: reply.source,
                    sources: reply.sources,
                    toolsUsed: reply.toolsUsed,
                    feedbackDecisionId: reply.feedbackDecisionId,
                    actions: reply.actions,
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
                    content: controller.signal.aborted
                      ? t("brain.chat.interrupted")
                      : operatorErrorMessage(
                          error,
                          t,
                          t("brain.chat.answerError"),
                        ),
                    pending: false,
                    error: true,
                  }
                : turn,
            ),
          );
        },
        onSettled: () => {
          setActiveRequestId(null);
          activeRequestIdRef.current = null;
          requestControllerRef.current = null;
        },
      },
    );
  }

  /*
   * A pergunta vinda da barra dispara quando o CONTADOR muda. O `sendRef`
   * existe porque `send` e recriado a cada render: usa-lo como dependencia
   * reenviaria a pergunta a cada tecla digitada no campo.
   */
  const sendRef = useRef(send);
  sendRef.current = send;
  const firedNonceRef = useRef(-1);
  useEffect(() => {
    if (firedNonceRef.current === askNonce) return;
    const question = initialQuestion?.trim();
    if (!question || !token) return;
    firedNonceRef.current = askNonce;
    sendRef.current(question);
  }, [askNonce, initialQuestion, token]);

  async function stop() {
    if (!activeRequestId || !token) return;
    requestControllerRef.current?.abort();
    await api
      .cancelAssistantChat(token, activeRequestId)
      .catch(() => undefined);
  }

  async function copyTurn(turn: Turn) {
    setActionError(null);
    try {
      await navigator.clipboard.writeText(turn.content);
      setCopiedTurnId(turn.id);
      window.setTimeout(() => setCopiedTurnId(null), 1_500);
    } catch {
      setActionError(t("brain.chat.copyError"));
    }
  }

  async function giveFeedback(turn: Turn, verdict: AiVerdict) {
    if (
      !token ||
      !turn.feedbackDecisionId ||
      feedbackInFlight.current.has(turn.id)
    )
      return;
    feedbackInFlight.current.add(turn.id);
    setFeedbackBusy((current) => ({ ...current, [turn.id]: true }));
    setActionError(null);
    try {
      await api.assistantFeedback(token, {
        decisionLogId: turn.feedbackDecisionId,
        verdict,
      });
      setFeedbackByTurn((current) => ({ ...current, [turn.id]: verdict }));
    } catch (error) {
      setActionError(
        operatorErrorMessage(error, t, t("brain.chat.feedbackError")),
      );
    } finally {
      feedbackInFlight.current.delete(turn.id);
      setFeedbackBusy((current) => ({ ...current, [turn.id]: false }));
    }
  }

  const agents = agentsQuery.data ?? [];
  const historyState = chatHistoryState(historyQuery);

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
          <div className="bchat-title-text">
            <strong>{t("brain.chat.title", { name: SINAPSE_NAME })}</strong>
            <span>{t("brain.chat.subtitle")}</span>
          </div>
        </div>
        <div className="bchat-head-tools">
          {turns.length > 0 && (
            <button
              type="button"
              className="bchat-tool-btn"
              disabled={askMutation.isPending}
              onClick={() => {
                setTurns([]);
                setConversationId(undefined);
                setDraft("");
              }}
              title={t("brain.chat.newChatTitle")}
            >
              <Trash2 size={14} /> <span>{t("brain.chat.newChat")}</span>
            </button>
          )}
          <button
            ref={historyTriggerRef}
            type="button"
            className={`bchat-tool-btn${historyOpen ? " is-active" : ""}`}
            disabled={askMutation.isPending}
            onClick={() =>
              historyOpen ? closeHistory() : setHistoryOpen(true)
            }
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
                  style={
                    {
                      "--agent": AGENT_COLOR[agent.tone],
                    } as React.CSSProperties
                  }
                  title={`${agent.name} · ${agent.role} — ${agent.detail}`}
                >
                  <Icon size={13} />
                </span>
              );
            })}
          </div>
        )}
      </header>

      <div
        className="bchat-scroll"
        ref={scrollRef}
        onScroll={trackScroll}
        aria-busy={askMutation.isPending}
      >
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {askMutation.isPending
            ? t("brain.chat.liveThinking")
            : turns.at(-1)?.role === "assistant"
              ? t("brain.chat.liveReady")
              : ""}
        </div>
        {turns.length === 0 ? (
          <div className="bchat-empty">
            <span className="bchat-empty-icon">
              <Sparkles size={28} />
            </span>
            <strong>
              {t("brain.chat.emptyTitle", { name: SINAPSE_NAME })}
            </strong>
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
                          const Icon =
                            AGENT_ICON[agent.key] ?? AGENT_FALLBACK_ICON;
                          return (
                            <span key={agent.key} className="bchat-trace-agent">
                              <Icon size={11} />
                              {t(agent.nameKey)}
                            </span>
                          );
                        })}
                      <span className="bchat-trace-label">
                        {t("brain.chat.consulted")}
                      </span>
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
                  <p
                    className={
                      turn.error ? "bchat-text is-error" : "bchat-text"
                    }
                  >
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
                          title={
                            tableId
                              ? t("brain.common.openTableInSalon")
                              : s.label
                          }
                          onClick={() => tableId && onOpenTable?.(tableId)}
                        >
                          {tableId && <Table2 size={11} />}
                          {s.label}
                        </button>
                      );
                    })}
                  </div>
                )}
                {turn.actions && turn.actions.length > 0 && token && (
                  <ChatActionCards
                    token={token}
                    cards={turn.actions}
                    onChange={(updated) =>
                      setTurns((prev) =>
                        prev.map((candidate) =>
                          candidate.id === turn.id
                            ? {
                                ...candidate,
                                actions: candidate.actions?.map((card) =>
                                  card.id === updated.id ? updated : card,
                                ),
                              }
                            : candidate,
                        ),
                      )
                    }
                  />
                )}
                {turn.role === "assistant" && !turn.pending && turn.source && (
                  <span className="bchat-source-tag">
                    {turn.source === "llm"
                      ? t("brain.chat.sourceLlm")
                      : t("brain.chat.sourceDeterministic")}
                  </span>
                )}
                {turn.role === "assistant" && !turn.pending && (
                  <div className="bchat-answer-actions">
                    <button
                      type="button"
                      onClick={() => void copyTurn(turn)}
                      aria-label={t("brain.chat.copyResponse")}
                    >
                      {copiedTurnId === turn.id ? (
                        <Check size={13} />
                      ) : (
                        <Copy size={13} />
                      )}
                      {copiedTurnId === turn.id
                        ? t("brain.chat.copied")
                        : t("brain.chat.copy")}
                    </button>
                    {turn.feedbackDecisionId && (
                      <>
                        <button
                          type="button"
                          onClick={() => void giveFeedback(turn, "ACCEPTED")}
                          aria-label={t("brain.chat.feedbackUsefulAria")}
                          aria-pressed={feedbackByTurn[turn.id] === "ACCEPTED"}
                          disabled={feedbackBusy[turn.id]}
                          aria-busy={feedbackBusy[turn.id]}
                        >
                          <ThumbsUp size={13} /> {t("brain.chat.useful")}
                        </button>
                        <button
                          type="button"
                          onClick={() => void giveFeedback(turn, "REJECTED")}
                          aria-label={t("brain.chat.feedbackNotUsefulAria")}
                          aria-pressed={feedbackByTurn[turn.id] === "REJECTED"}
                          disabled={feedbackBusy[turn.id]}
                          aria-busy={feedbackBusy[turn.id]}
                        >
                          <ThumbsDown size={13} /> {t("brain.chat.notUseful")}
                        </button>
                      </>
                    )}
                    {retryQuestionForTurn(turn) && (
                      <button
                        type="button"
                        disabled={askMutation.isPending}
                        onClick={() => send(retryQuestionForTurn(turn))}
                      >
                        <RotateCcw size={13} /> {t("brain.chat.retry")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {actionError && (
        <p className="bchat-text is-error" role="alert">
          {actionError}
        </p>
      )}

      <form
        className="bchat-composer"
        onSubmit={(event) => {
          event.preventDefault();
          send(draft);
        }}
      >
        <label className="sr-only" htmlFor="sinapse-chat-question">
          {t("brain.chat.questionLabel", { name: SINAPSE_NAME })}
        </label>
        <input
          id="sinapse-chat-question"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t("brain.chat.placeholder", { name: SINAPSE_NAME })}
          disabled={askMutation.isPending}
        />
        {askMutation.isPending ? (
          <button
            type="button"
            data-action="stop"
            onClick={() => void stop()}
            aria-label={t("brain.chat.stopAria")}
          >
            <Square size={15} />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!draft.trim()}
            aria-label={t("brain.chat.sendAria")}
          >
            <ArrowUp size={17} />
          </button>
        )}
      </form>

      {historyOpen && (
        <div
          className="bchat-history"
          role="dialog"
          aria-label={t("brain.chat.historyAria")}
          aria-modal="true"
        >
          <div
            className="bchat-history-overlay"
            onClick={closeHistory}
            aria-hidden="true"
          />
          <aside className="bchat-history-panel" ref={historyPanelRef}>
            <header className="bchat-history-head">
              <strong>
                <History size={15} /> {t("brain.chat.previousChats")}
              </strong>
              <button
                type="button"
                onClick={closeHistory}
                title={t("brain.chat.close")}
              >
                <X size={16} />
              </button>
            </header>
            {historyError && (
              <p className="bchat-text is-error" role="alert">
                {historyError}
              </p>
            )}
            <div className="bchat-history-list">
              {historyState === "error" || historyState === "forbidden" ? (
                <div role="alert">
                  <p>
                    {historyState === "forbidden"
                      ? t("api.errors.forbidden")
                      : t("brain.chat.historyLoadError")}
                  </p>
                  {historyState === "error" && (
                    <button
                      type="button"
                      className="bchat-tool-btn"
                      disabled={historyQuery.isFetching}
                      aria-busy={historyQuery.isFetching}
                      onClick={() => void historyQuery.refetch()}
                    >
                      {t("brain.chat.retry")}
                    </button>
                  )}
                </div>
              ) : historyState === "loading" ? (
                <p className="bchat-history-empty">{t("common.loading")}</p>
              ) : historyState === "empty" ? (
                <p className="bchat-history-empty">
                  {t("brain.chat.historyEmpty")}
                </p>
              ) : (
                (historyQuery.data ?? []).map((item, i) => (
                  <button
                    key={item.id}
                    type="button"
                    className="bchat-history-item"
                    style={{ animationDelay: `${i * 35}ms` }}
                    onClick={() => loadFromHistory(item)}
                    aria-busy={historySelection === item.id}
                  >
                    <span className="bchat-history-q">{item.title}</span>
                    <span className="bchat-history-meta">
                      {formatWhen(t, item.updatedAt)}
                      {historySelection === item.id
                        ? ` · ${t("common.loading")}`
                        : ""}
                      {item.shared ? t("brain.chat.sharedSuffix") : ""}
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
  const sameDay = branchDateKey(d) === currentBranchDateKey();
  const time = formatTime(d);
  if (sameDay) return t("brain.chat.todayAt", { time });
  return `${formatMonthDay(d)} ${time}`;
}

function historyMessageToTurn(message: ChatHistoryMessage): Turn {
  return {
    id: message.id,
    role: message.role,
    content: message.content,
    ...(message.actions?.length ? { actions: message.actions } : {}),
  };
}
