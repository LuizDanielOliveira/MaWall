import { Printer, RotateCcw, X } from "lucide-react";
import type { DocumentEnvelope } from "../../lib/api";
import { PrintableDocument } from "./PrintableDocument";

type DocumentPreviewModalProps = {
  envelope: DocumentEnvelope | null;
  error?: string | null;
  reprint?: boolean;
  onPrint: () => void;
  onClose: () => void;
};

/** Pré-visualização antes de imprimir — evita impressão acidental. */
export function DocumentPreviewModal({
  envelope,
  error,
  reprint = false,
  onPrint,
  onClose,
}: DocumentPreviewModalProps) {
  return (
    <div className="doc-modal-backdrop" onClick={onClose}>
      <div
        className="doc-modal"
        role="dialog"
        aria-modal="true"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="doc-modal-head no-print">
          <strong>{envelope ? envelope.title : "Documento"}</strong>
          <button
            type="button"
            className="doc-modal-close"
            onClick={onClose}
            aria-label="Fechar"
          >
            <X size={18} />
          </button>
        </header>

        <div className="doc-modal-scroll">
          {error ? (
            <p className="doc-modal-error">{error}</p>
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
            >
              {reprint ? <RotateCcw size={16} /> : <Printer size={16} />}
              {reprint ? "Reimprimir" : "Imprimir"}
            </button>
          )}
          <button type="button" className="doc-btn doc-btn-ghost" onClick={onClose}>
            Fechar
          </button>
        </footer>
      </div>
    </div>
  );
}
