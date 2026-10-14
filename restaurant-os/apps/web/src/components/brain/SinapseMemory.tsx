import { DialogSurface } from "../../ui/dialog-presence";
import { useDialogClosing } from "../../ui/dialog-presence-context";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpen, Check, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  api,
  type ChatMemoryProposal,
  type ChatRestaurantMemory,
} from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";

type MemoryList = {
  enabled: boolean;
  limit: number;
  notes: ChatRestaurantMemory[];
};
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

export function ChatMemoryProposalCard({
  proposal,
  token,
  memoryScope,
  canManage,
  conversationId,
}: {
  proposal: ChatMemoryProposal;
  token: string;
  memoryScope: string;
  canManage: boolean;
  conversationId?: string;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const key = useRef<string | null>(null);
  const [validityDays, setValidityDays] = useState(90);
  const save = useMutation({
    mutationFn: () => {
      if (!memoryScope) throw new Error("Missing session scope");
      key.current ??= crypto.randomUUID();
      return api.request<ChatRestaurantMemory>("/assistant/memory", {
        token,
        method: "POST",
        idempotencyKey: key.current,
        body: {
          texto: proposal.texto,
          scope: proposal.scope,
          kind: proposal.kind,
          sourceConversationId: conversationId,
          validUntil: new Date(Date.now() + validityDays * 86_400_000).toISOString(),
        },
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({
        queryKey: ["assistant", "restaurant-memory", memoryScope],
      });
    },
  });
  return (
    <section className="bchat-memory-proposal">
      <div>
        <BookOpen size={19} aria-hidden="true" />
        <strong>{t("brain.chat.memory.proposal")}</strong>
      </div>
      <p>{proposal.texto}</p>
      <p>{t("brain.memoryValidity.declared")}</p>
      <label>
        {t("brain.memoryValidity.duration")}
        <select
          value={validityDays}
          disabled={!canManage || save.isPending || save.isSuccess}
          onChange={(event) => {
            setValidityDays(Number(event.target.value));
            key.current = null;
          }}
        >
          {[7, 30, 90, 365].map((days) => (
            <option key={days} value={days}>
              {t("brain.memoryValidity.days", { count: days })}
            </option>
          ))}
        </select>
      </label>
      <footer>
        <small>
          {t(
            canManage
              ? "brain.chat.memory.saveNote"
              : "brain.chat.memory.permission",
          )}
        </small>
        <button
          type="button"
          disabled={
            !canManage || !memoryScope || save.isPending || save.isSuccess
          }
          onClick={() => save.mutate()}
        >
          {save.isSuccess && <Check size={16} aria-hidden="true" />}
          {t(
            save.isSuccess
              ? "brain.chat.memory.saved"
              : save.isPending
                ? "common.loading"
                : "brain.chat.memory.save",
          )}
        </button>
      </footer>
      {save.isError && (
        <p className="bchat-text is-error" role="alert">
          {operatorErrorMessage(save.error, t, t("brain.chat.memory.error"))}
        </p>
      )}
    </section>
  );
}

export function SinapseMemoryPanel({
  mode,
  token,
  memoryScope,
  canManage,
  conversationId,
  onClose,
}: {
  mode: "restaurant" | "conversation";
  token: string;
  memoryScope: string;
  canManage: boolean;
  conversationId?: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const panel = useRef<HTMLElement>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const notes = useQuery({
    queryKey: ["assistant", "restaurant-memory", memoryScope],
    queryFn: () => api.request<MemoryList>("/assistant/memory", { token }),
    enabled: mode === "restaurant" && Boolean(memoryScope),
  });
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
    enabled:
      mode === "conversation" &&
      Boolean(conversationId) &&
      Boolean(memoryScope),
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api.request(`/assistant/memory/${encodeURIComponent(id)}`, {
        token,
        method: "DELETE",
      }),
    onSuccess: () => {
      setConfirmDelete(null);
      void client.invalidateQueries({
        queryKey: ["assistant", "restaurant-memory", memoryScope],
      });
    },
  });
  const closing = useDialogClosing();
  useEffect(() => {
    if (closing) return;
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
  }, [onClose, closing]);
  const error = mode === "restaurant" ? notes.error : summary.error;
  const loading = mode === "restaurant" ? notes.isPending : summary.isPending;
  return (
    <DialogSurface as="div"
      className="bchat-history"
      role="dialog"
      aria-modal="true"
      aria-label={t(
        mode === "restaurant"
          ? "brain.chat.memory.title"
          : "brain.chat.memory.conversation",
      )}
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
              {t(
                mode === "restaurant"
                  ? "brain.chat.memory.title"
                  : "brain.chat.memory.conversation",
              )}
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
          <p>
            {t(
              mode === "restaurant"
                ? "brain.chat.memory.description"
                : "brain.chat.memory.summaryDescription",
            )}
          </p>
          {loading ? (
            <p role="status">{t("common.loading")}</p>
          ) : error ? (
            <div role="alert">
              <p>
                {operatorErrorMessage(error, t, t("brain.chat.memory.error"))}
              </p>
              <button
                type="button"
                onClick={() =>
                  void (mode === "restaurant"
                    ? notes.refetch()
                    : summary.refetch())
                }
              >
                {t("brain.chat.retry")}
              </button>
            </div>
          ) : mode === "restaurant" ? (
            <>
              {notes.data?.notes.length ? (
                <ul className="bchat-memory-list">
                  {notes.data.notes.map((note) => (
                    <li key={note.id}>
                      <span className="bchat-memory-kind">
                        {t(`brain.chat.memory.kind.${note.kind}`)} ·{" "}
                        {t(`brain.chat.memory.scope.${note.scope}`)}
                      </span>
                      <p>{note.texto}</p>
                      <p className="bchat-memory-validity" data-validity={note.validity ?? "unknown"}>
                        {t(`brain.memoryValidity.status.${note.validity ?? "unknown"}`)}
                        {note.validUntil && Number.isFinite(Date.parse(note.validUntil)) && (
                          <> · {t("brain.memoryValidity.until", {
                            date: new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(new Date(note.validUntil)),
                          })}</>
                        )}
                      </p>
                      {canManage && (
                        <div className="bchat-memory-remove">
                          {confirmDelete === note.id ? (
                            <>
                              <span>
                                {t("brain.chat.memory.deleteConfirm")}
                              </span>
                              <button
                                type="button"
                                disabled={remove.isPending}
                                onClick={() => remove.mutate(note.id)}
                              >
                                {t("brain.chat.memory.delete")}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDelete(null)}
                              >
                                {t("brain.chat.memory.cancel")}
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDelete(note.id)}
                              aria-label={t("brain.chat.memory.deleteNote", {
                                text: note.texto,
                              })}
                            >
                              <Trash2 size={15} aria-hidden="true" />
                              {t("brain.chat.memory.delete")}
                            </button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="bchat-history-empty">
                  {t("brain.chat.memory.empty")}
                </p>
              )}
              {!canManage && <p>{t("brain.chat.memory.permission")}</p>}
            </>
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
          {remove.isError && (
            <p role="alert">
              {operatorErrorMessage(
                remove.error,
                t,
                t("brain.chat.memory.error"),
              )}
            </p>
          )}
        </div>
      </aside>
    </DialogSurface>
  );
}
