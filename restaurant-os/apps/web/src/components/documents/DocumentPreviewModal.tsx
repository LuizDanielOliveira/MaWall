import { Printer, ReceiptText, RotateCcw, X } from "lucide-react";
import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { DocumentEnvelope } from "../../lib/api";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { PrintableDocument } from "./PrintableDocument";

type DocumentPreviewModalProps = {
  envelope: DocumentEnvelope | null;
  error?: string | null;
  reprint?: boolean;
  onPrint: () => void;
  /** M4: impressao termica direta (WebSerial); ausente = sem suporte. */
  onPrintThermal?: () => void;
  thermalState?: "idle" | "printing" | "done" | "error";
  onClose: () => void;
};

/** Pre-visualizacao antes de imprimir — evita impressao acidental. */
export function DocumentPreviewModal({
  envelope,
  error,
  reprint = false,
  onPrint,
  onPrintThermal,
  thermalState = "idle",
  onClose,
}: DocumentPreviewModalProps) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  useDialogLifecycle(dialogRef, onClose);

  return createPortal(
    <div
      className="doc-modal-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="doc-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <header className="doc-modal-head no-print">
          <div>
            <strong id={titleId}>
              {envelope ? envelope.title : t("documents.preview.fallbackTitle")}
            </strong>
            <span id={descriptionId} className="sr-only">
              {t("documents.preview.description")}
            </span>
          </div>
          <button
            type="button"
            className="doc-modal-close"
            onClick={onClose}
            aria-label={t("documents.preview.close")}
          >
            <X size={18} />
          </button>
        </header>

        <div className="doc-modal-scroll">
          {error ? (
            <p className="doc-modal-error" role="alert">{error}</p>
          ) : envelope ? (
            <PrintableDocument envelope={envelope} reprint={reprint} />
          ) : null}
        </div>

        <footer className="doc-modal-toolbar no-print">
          {envelope && (
            <button
              type="button"
              className="doc-btn doc-btn-primary"
              onClick={onPrint}
              data-autofocus
            >
              {reprint ? <RotateCcw size={16} /> : <Printer size={16} />}
              {reprint
                ? t("documents.preview.reprint")
                : t("documents.preview.print")}
            </button>
          )}
          {envelope && onPrintThermal && (
            <button
              type="button"
              className="doc-btn doc-btn-ghost"
              onClick={onPrintThermal}
              aria-busy={thermalState === "printing"}
              aria-disabled={thermalState === "printing"}
            >
              <ReceiptText size={16} />
              {thermalState === "printing"
                ? t("documents.preview.thermalPrinting")
                : thermalState === "done"
                  ? t("documents.preview.thermalDone")
                  : thermalState === "error"
                    ? t("documents.preview.thermalError")
                    : t("documents.preview.thermal")}
            </button>
          )}
          <button type="button" className="doc-btn doc-btn-ghost" onClick={onClose}>
            {t("documents.preview.close")}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
