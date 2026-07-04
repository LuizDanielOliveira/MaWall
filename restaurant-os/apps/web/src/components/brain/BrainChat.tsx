import { useMutation } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowUp,
  BrainCircuit,
  Sparkles,
  Table2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ChatMessage, type ChatSource } from "../../lib/api";

/**
 * "Pergunte ao cérebro" (Degrau 3). Chat sobre a MESMA verdade do briefing:
 * cada resposta vem de tool-use nos serviços de evidência e cita refs. Os
 * chips de ref levam o gestor direto à mesa no salão — mesmo pulmão.
 */

type Turn = ChatMessage & {
  id: string;
  source?: "llm" | "deterministic";
  sources?: ChatSource[];
  pending?: boolean;
  error?: boolean;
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
                    error instanceof Error
                      ? error.message
                      : "Não consegui responder agora.",
                  pending: false,
                  error: true,
                }
              : t,
          ),
        );
      },
    });
  }

  return (
    <div className="brain-chat">
      <header className="bchat-head">
        <button type="button" className="bchat-back" onClick={onBack}>
          <ArrowLeft size={16} /> Voltar ao painel
        </button>
        <div className="bchat-title">
          <span className="bchat-title-icon">
            <BrainCircuit size={18} />
          </span>
          <div>
            <strong>Pergunte ao cérebro</strong>
            <span>Respostas fundamentadas na verdade viva do salão · somente leitura</span>
          </div>
        </div>
      </header>

      <div className="bchat-scroll" ref={scrollRef}>
        {turns.length === 0 ? (
          <div className="bchat-empty">
            <span className="bchat-empty-icon">
              <Sparkles size={26} />
            </span>
            <strong>O cérebro conhece a operação inteira.</strong>
            <p>
              Pergunte sobre o salão, a previsão, o padrão da casa ou o que fazer
              agora. Cada resposta cita a evidência que a sustenta.
            </p>
            <div className="bchat-suggestions">
              {SUGGESTIONS.map((q) => (
                <button key={q} type="button" onClick={() => send(q)}>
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
                  <BrainCircuit size={15} />
                </span>
              )}
              <div className="bchat-bubble">
                {turn.pending ? (
                  <span className="bchat-typing">
                    <i />
                    <i />
                    <i />
                  </span>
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
                    {turn.source === "llm" ? "Claude · sobre evidência real" : "Modo determinístico"}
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
          placeholder="Pergunte ao cérebro operacional…"
          disabled={askMutation.isPending}
        />
        <button type="submit" disabled={askMutation.isPending || !draft.trim()}>
          <ArrowUp size={17} />
        </button>
      </form>
    </div>
  );
}
