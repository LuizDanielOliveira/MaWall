import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, Paperclip, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CHAT_ATTACHMENT_ACCEPT } from "../../lib/chat-attachments";
import { api } from "../../lib/api";
import "./chat-attachments.css";

import type { ChatAttachmentPreview } from "./use-chat-attachments";

export function ChatAttachmentButton({
  onFiles,
  disabled,
}: {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className="chat-attachment-trigger"
        disabled={disabled}
        title={t("brain.attachments.add")}
        aria-label={t("brain.attachments.add")}
        onClick={() => input.current?.click()}
      >
        <Paperclip size={18} aria-hidden="true" />
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept={CHAT_ATTACHMENT_ACCEPT}
        multiple
        capture="environment"
        onChange={(event) => {
          onFiles(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = "";
        }}
      />
    </>
  );
}

export function ChatAttachments({
  attachments,
  onRemove,
  isProcessing,
  error,
}: {
  attachments: readonly ChatAttachmentPreview[];
  onRemove: (id: string) => void;
  isProcessing?: boolean;
  error?: string | null;
}) {
  const { t } = useTranslation();
  return (
    <div className="chat-attachments" aria-label={t("brain.attachments.label")}>
      <div className="chat-attachments-list">
        {attachments.map((item, index) => (
          <div className="chat-attachment-preview" key={item.id}>
            {item.previewUrl ? (
              <img
                src={item.previewUrl}
                alt={t("brain.attachments.preview", { count: index + 1 })}
              />
            ) : (
              <FileText size={26} aria-hidden="true" />
            )}
            <span>
              {t("brain.attachments.item", { count: index + 1 })}
              <small>
                {item.file.type === "application/pdf" ? "PDF" : "JPEG"}
              </small>
            </span>
            <button
              type="button"
              className="chat-attachment-remove"
              aria-label={t("brain.attachments.remove", { count: index + 1 })}
              onClick={() => onRemove(item.id)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>
      {isProcessing && <p role="status">{t("brain.attachments.processing")}</p>}
      {error && (
        <p role="alert" className="chat-attachments-error">
          {t(`brain.attachments.${error}`)}
        </p>
      )}
      {attachments.length > 0 && (
        <p className="chat-attachments-notice">
          {t("brain.attachments.notice")}
        </p>
      )}
    </div>
  );
}

export type ChatAttachmentExtraction = {
  ref: string;
  tipo: string;
  legivel: boolean;
  fornecedor: string;
  data: string;
  itens: {
    descricao: string;
    quantidade: number;
    unidade: string;
    precoUnitarioCents: number;
    totalCents: number;
    pagina: number;
    trecho: string;
  }[];
  totalCents: number;
  naoLidos: string[];
  observacoes: string[];
};

export function ChatAttachmentSource({
  token,
  conversationId,
  source,
  children,
}: {
  token: string;
  conversationId: string;
  source: { ref: string; label: string };
  children?: import("react").ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [extraction, setExtraction] = useState<ChatAttachmentExtraction | null>(
    null,
  );
  const [failed, setFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => {
    setOpen(false);
    trigger.current?.focus();
  }, []);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setExtraction(null);
    setFailed(false);
    dialog.current?.showModal();
    void api
      .request<ChatAttachmentExtraction>(
        `/assistant/chat/conversations/${encodeURIComponent(conversationId)}/attachments/${encodeURIComponent(source.ref)}`,
        { token, signal: controller.signal },
      )
      .then(setExtraction)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [open, token, conversationId, source.ref]);
  const unread = (path: string) =>
    extraction?.naoLidos.some(
      (unknownPath) =>
        unknownPath === "/" ||
        path === unknownPath ||
        path.startsWith(`${unknownPath}/`),
    );
  const money = (value: number) =>
    new Intl.NumberFormat(i18n.language, {
      style: "currency",
      currency: "BRL",
    }).format(value / 100);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="bchat-source"
        onClick={() => setOpen(true)}
      >
        {children ?? source.label}
      </button>
      {open && (
        <dialog
          ref={dialog}
          className="chat-attachment-dialog"
          aria-labelledby="attachment-dialog-title"
          onCancel={close}
          onClose={close}
        >
          <header>
            <div>
              <small>{t("brain.attachments.extracted")}</small>
              <h2 id="attachment-dialog-title">{source.label}</h2>
            </div>
            <button
              type="button"
              className="chat-attachment-remove"
              aria-label={t("brain.attachments.close")}
              onClick={close}
              autoFocus
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>
          {failed ? (
            <p role="alert">{t("brain.attachments.loadError")}</p>
          ) : !extraction ? (
            <p role="status">{t("brain.attachments.loading")}</p>
          ) : (
            <>
              <p>{t("brain.attachments.verify")}</p>
              <p>
                {[extraction.tipo, extraction.fornecedor, extraction.data]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {!extraction.legivel ? (
                <p>{t("brain.attachments.unreadable")}</p>
              ) : (
                <div className="chat-attachment-table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>{t("brain.attachments.description")}</th>
                        <th>{t("brain.attachments.quantity")}</th>
                        <th>{t("brain.attachments.unitPrice")}</th>
                        <th>{t("brain.attachments.total")}</th>
                        <th>{t("brain.attachments.page")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {extraction.itens.map((item, index) => (
                        <tr key={index}>
                          <td>
                            {item.descricao}
                            <small>{item.trecho}</small>
                          </td>
                          <td>
                            {unread(`/itens/${index}/quantidade`)
                              ? "—"
                              : item.quantidade}{" "}
                            {item.unidade}
                          </td>
                          <td>
                            {unread(`/itens/${index}/precoUnitarioCents`)
                              ? "—"
                              : money(item.precoUnitarioCents)}
                          </td>
                          <td>
                            {unread(`/itens/${index}/totalCents`)
                              ? "—"
                              : money(item.totalCents)}
                          </td>
                          <td>{item.pagina || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <strong>
                    {t("brain.attachments.total")}:{" "}
                    {unread("/totalCents") ? "—" : money(extraction.totalCents)}
                  </strong>
                </div>
              )}
              {extraction.observacoes.length > 0 && (
                <ul>
                  {extraction.observacoes.map((note, index) => (
                    <li key={index}>{note}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </dialog>
      )}
    </>
  );
}
