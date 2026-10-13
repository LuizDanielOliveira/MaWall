import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";

type ConversationMemory = {
  summary: {
    decisoes: string[];
    metas: string[];
    perguntasAbertas: string[];
    numerosCitados: Array<{ texto: string; periodo: string }>;
    preferencias: string[];
  } | null;
  throughMessageId: string | null;
  updatedAt: string | null;
};

export function SinapseMemoryPanel({
  token,
  memoryScope,
  conversationId,
  onClose,
}: {
  token: string;
  memoryScope: string;
  conversationId?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const panel = useRef<HTMLElement>(null);
  const summary = useQuery({
    queryKey: [
      "assistant",
      "conversation-summary",
      memoryScope,
      conversationId,
    ],
    queryFn: () =>
      api.request<ConversationMemory>(
        `/assistant/chat/conversations/${encodeURIComponent(conversationId!)}/summary`,
        { token },
      ),
    enabled: Boolean(conversationId) && Boolean(memoryScope),
  });
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    panel.current
      ?.querySelector<HTMLElement>("button")
      ?.focus({ preventScroll: true });
    const handle = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
      if (event.key !== "Tab") return;
      const nodes = panel.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled),a[href],input:not(:disabled)",
      );
      if (!nodes?.length) return;
      const first = nodes[0];
      const last = nodes[nodes.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handle);
    return () => {
      document.removeEventListener("keydown", handle);
      trigger?.focus({ preventScroll: true });
    };
  }, [onClose]);
  const error = summary.error;
  const loading = summary.isPending;
  return (
    <div
      className="bchat-history"
      role="dialog"
      aria-modal="true"
      aria-label={t("brain.chat.memory.conversation")}
    >
      <div
        className="bchat-history-overlay"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="bchat-history-panel" ref={panel}>
        <header className="bchat-history-head">
          <div className="bchat-history-heading">
            <strong>
              <BookOpen size={18} aria-hidden="true" />
              {t("brain.chat.memory.conversation")}
            </strong>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("brain.chat.close")}
          >
            <X size={18} />
          </button>
        </header>
        <div className="bchat-memory-content">
          <p>{t("brain.chat.memory.summaryDescription")}</p>
          {loading ? (
            <p role="status">{t("common.loading")}</p>
          ) : error ? (
            <div role="alert">
              <p>
                {operatorErrorMessage(error, t, t("brain.chat.memory.error"))}
              </p>
              <button type="button" onClick={() => void summary.refetch()}>
                {t("brain.chat.retry")}
              </button>
            </div>
          ) : summary.data?.summary ? (
            <div className="bchat-memory-summary">
              {(
                [
                  "decisoes",
                  "metas",
                  "perguntasAbertas",
                  "preferencias",
                ] as const
              ).map(
                (key) =>
                  summary.data!.summary![key].length > 0 && (
                    <section key={key}>
                      <h3>{t(`brain.chat.memory.summary.${key}`)}</h3>
                      <ul>
                        {summary.data!.summary![key].map((text, index) => (
                          <li key={index}>{text}</li>
                        ))}
                      </ul>
                    </section>
                  ),
              )}
              {summary.data.summary.numerosCitados.length > 0 && (
                <section>
                  <h3>{t("brain.chat.memory.summary.numerosCitados")}</h3>
                  <ul>
                    {summary.data.summary.numerosCitados.map((item, index) => (
                      <li key={index}>
                        {item.texto} · {item.periodo}
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          ) : (
            <p className="bchat-history-empty">
              {t("brain.chat.memory.noSummary")}
            </p>
          )}
        </div>
      </aside>
    </div>
  );
}
