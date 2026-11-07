import { useSectionPortalTarget } from "../../lib/section-portals";
import {
  Check,
  Printer,
  ReceiptText,
  Replace,
  RotateCcw,
  TriangleAlert,
  X,
} from "lucide-react";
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
  thermalError?: string | null;
  /**
   * MaWall Desktop com impressora por papel: o botao principal envia direto a
   * termica (ESC/POS, sem janela do Windows) e o dialogo do sistema vira a
   * acao secundaria.
   */
  thermalPrimary?: boolean;
  /**
   * O dialogo do sistema fechou e ninguem sabe se saiu papel. Enquanto isto e
   * verdade a previa PERGUNTA, porque `afterprint` dispara igual em impressao
   * e em cancelamento (ver `print-paper-confirmation.ts`).
   */
  askingForPaper?: boolean;
  onConfirmPaper?: () => void;
  onDenyPaper?: () => void;
  /**
   * Esquece o pareamento da impressora DESTE papel; ausente = documento sem
   * papel classificado ou aparelho sem WebSerial. E a unica saida do
   * pareamento errado: uma porta pareada-mas-errada sempre casa, e sem este
   * gesto quem escolheu errado uma vez nunca mais era perguntado.
   */
  onForgetPrinter?: () => void;
  /** O pareamento acabou de ser esquecido nesta previa. */
  printerForgotten?: boolean;
  /**
   * Quantas impressoras do MESMO modelo estavam autorizadas quando o
   * transporte precisou perguntar qual era a deste papel; `0` = nao houve
   * ambiguidade. Aparece como aviso porque um seletor que abre sozinho, sem
   * explicacao, parece defeito — e porque o operador precisa saber que essa
   * escolha vale so enquanto o terminal estiver aberto.
   */
  printerAmbiguity?: number;
  /** Rotulo do botao termico ("Imprimir de novo na termica"). */
  thermalLabel?: string;
  /** Linha de situacao: "Ja saiu na termica as 19:47 (MP-4200 TH)." */
  thermalNote?: string | null;
  /** Rotulo da janela do sistema quando ela e a alternativa. */
  systemDialogLabel?: string;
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
  thermalError = null,
  thermalPrimary = false,
  askingForPaper = false,
  onConfirmPaper,
  onDenyPaper,
  onForgetPrinter,
  printerForgotten = false,
  printerAmbiguity = 0,
  thermalLabel,
  thermalNote = null,
  systemDialogLabel,
  onClose,
}: DocumentPreviewModalProps) {
  const portalTarget = useSectionPortalTarget();
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  useDialogLifecycle(dialogRef, onClose);

  // O gesto de trocar a impressora do papel aparece onde o operador descobre
  // o problema: junto do "Nao saiu" e junto da falha da termica.
  const trocarImpressora = onForgetPrinter ? (
    <button
      type="button"
      className="doc-btn doc-btn-ghost doc-btn-forget-printer"
      onClick={onForgetPrinter}
    >
      <Replace size={16} />
      {printerForgotten
        ? t("documents.preview.forgetPrinterDone")
        : t("documents.preview.forgetPrinter")}
    </button>
  ) : null;

  if (!portalTarget) return null;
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
            <p className="doc-modal-error" role="alert">
              {error}
            </p>
          ) : envelope ? (
            <PrintableDocument envelope={envelope} reprint={reprint} />
          ) : null}
        </div>

        {printerAmbiguity > 1 && (
          <p className="doc-modal-printer-ambiguous no-print" role="status">
            <TriangleAlert size={15} />
            {t("documents.preview.printerAmbiguous", {
              count: printerAmbiguity,
            })}
          </p>
        )}

        {thermalNote && (
          <p className="doc-modal-thermal-note no-print" role="status">
            <ReceiptText size={15} />
            {thermalNote}
          </p>
        )}

        {thermalError && (
          <p className="doc-modal-error no-print" role="alert">
            {thermalError}
          </p>
        )}
        {askingForPaper && (
          <div className="doc-modal-paper-check no-print" role="status">
            <strong>{t("documents.preview.paperQuestion")}</strong>
            <div className="doc-modal-paper-actions">
              <button
                type="button"
                className="doc-btn doc-btn-primary"
                onClick={onConfirmPaper}
                data-autofocus
              >
                <Check size={16} />
                {t("documents.preview.paperYes")}
              </button>
              <button
                type="button"
                className="doc-btn doc-btn-ghost"
                onClick={onDenyPaper}
              >
                {t("documents.preview.paperNo")}
              </button>
              {trocarImpressora}
            </div>
            <span className="doc-modal-paper-hint">
              {t("documents.preview.paperHint")}
            </span>
          </div>
        )}

        <footer className="doc-modal-toolbar no-print">
          {envelope && onPrintThermal && thermalPrimary && (
            <>
              <button
                type="button"
                className="doc-btn doc-btn-primary"
                onClick={onPrintThermal}
                aria-busy={thermalState === "printing"}
                disabled={askingForPaper || thermalState === "printing"}
                data-autofocus
              >
                {reprint ? <RotateCcw size={16} /> : <Printer size={16} />}
                {thermalState === "printing"
                  ? t("documents.preview.thermalPrinting")
                  : thermalState === "error"
                    ? t("documents.preview.thermalRetry")
                    : (thermalLabel ??
                      (reprint
                        ? t("documents.preview.reprint")
                        : t("documents.preview.print")))}
              </button>
              <button
                type="button"
                className="doc-btn doc-btn-ghost"
                onClick={onPrint}
                disabled={askingForPaper || thermalState === "printing"}
              >
                <ReceiptText size={16} />
                {systemDialogLabel ?? t("documents.preview.systemDialog")}
              </button>
            </>
          )}
          {envelope && !(onPrintThermal && thermalPrimary) && (
            <button
              type="button"
              className="doc-btn doc-btn-primary"
              onClick={onPrint}
              disabled={askingForPaper || thermalState === "printing"}
              data-autofocus
            >
              {reprint ? <RotateCcw size={16} /> : <Printer size={16} />}
              {reprint
                ? t("documents.preview.reprint")
                : t("documents.preview.print")}
            </button>
          )}
          {envelope && onPrintThermal && !thermalPrimary && (
            <button
              type="button"
              className="doc-btn doc-btn-ghost"
              onClick={onPrintThermal}
              aria-busy={thermalState === "printing"}
              disabled={askingForPaper || thermalState === "printing"}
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
          {thermalState === "error" && !askingForPaper && trocarImpressora}
          <button
            type="button"
            className="doc-btn doc-btn-ghost"
            onClick={onClose}
          >
            {t("documents.preview.close")}
          </button>
        </footer>
      </div>
    </div>,
    portalTarget,
  );
}
