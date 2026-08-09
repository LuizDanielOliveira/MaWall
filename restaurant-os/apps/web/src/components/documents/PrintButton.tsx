import { Printer } from "lucide-react";
import "../../documents.print.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { api, type DocumentEnvelope } from "../../lib/api";
import { useAuth } from "../../auth/auth-context";
import { usePermissions } from "../../auth/permissions";
import {
  printEscPosBase64,
  thermalPrintingSupported,
} from "../../lib/thermal-printer";
import { DocumentPreviewModal } from "./DocumentPreviewModal";

type PrintButtonProps = {
  /** Carrega o documento (recebe o token de auth). */
  load: (token: string) => Promise<DocumentEnvelope>;
  /** Referencia para auditoria. */
  reference: { type: string; id: string };
  /** Permissao necessaria para ver/usar o botao. */
  permission?: string;
  label?: string;
  icon?: ReactNode;
  variant?: "primary" | "ghost" | "chip";
  className?: string;
  title?: string;
  /** Quando `false`, o botao nao e renderizado (gate por configuracao da filial). */
  enabled?: boolean;
  /** Quando passa a `true`, abre o documento automaticamente (uma vez). */
  autoOpen?: boolean;
  /**
   * Avisa que a pre-visualizacao foi fechada.
   *
   * Existe para FILA de impressao: `documents.print.css` isola UM documento
   * por vez (`body.printing-document .print-area`). Duas previas abertas ao
   * mesmo tempo deixam duas `.print-area` visiveis e empilhadas em
   * `position:absolute; left:0; top:0` — o papel sai com as duas comandas
   * sobrepostas. Quem enfileira precisa deste sinal para so montar a proxima
   * depois que esta sair da tela.
   */
  /**
   * Fechamento da previa, com o DESFECHO. O booleano nao e enfeite: quem
   * consome isto grava carimbo PERMANENTE de "comanda ja saiu", e ate
   * 09/08/2026 esse carimbo era gravado em QUALQUER fechamento — Esc, X ou
   * clique no fundo — sem papel nenhum ter saido.
   */
  onClosed?: (resultado: { impresso: boolean }) => void;
  /**
   * M4: caminho do documento nos endpoints /documents/<path>/escpos
   * (ex.: `kitchen-ticket/${id}`). Com WebSerial disponivel, habilita o
   * botao de impressao termica direta na pre-visualizacao.
   */
  escposPath?: string;
};

/**
 * Botao reutilizavel: carrega um documento, abre a pre-visualizacao e
 * dispara a impressao pelo navegador, registrando auditoria.
 */
export function PrintButton({
  load,
  reference,
  permission,
  label,
  icon,
  variant = "ghost",
  className,
  title,
  enabled = true,
  autoOpen = false,
  onClosed,
  escposPath,
}: PrintButtonProps) {
  const { t } = useTranslation();
  const { token } = useAuth();
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [envelope, setEnvelope] = useState<DocumentEnvelope | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printedOnce, setPrintedOnce] = useState(false);
  const [thermalState, setThermalState] = useState<
    "idle" | "printing" | "done" | "error"
  >("idle");
  const autoOpenedRef = useRef(false);

  const allowed = enabled && (!permission || can(permission));

  // Abre automaticamente uma unica vez quando solicitado (auto-print do KDS).
  useEffect(() => {
    if (autoOpen && allowed && !autoOpenedRef.current) {
      autoOpenedRef.current = true;
      void handleOpen();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, allowed]);

  if (!allowed) {
    return null;
  }

  const resolvedLabel = label ?? t("documents.print.defaultLabel");

  function logPrint(
    action: "document.previewed" | "document.printed" | "document.reprinted",
    env: DocumentEnvelope,
  ) {
    if (!token) return;
    void api.documents
      .logPrint(token, {
        action,
        documentType: env.type,
        referenceType: reference.type,
        referenceId: reference.id,
        layout: env.layout,
      })
      .catch(() => {
        /* auditoria e best-effort no MVP */
      });
  }

  async function handleOpen() {
    if (!token || loading) return;
    setLoading(true);
    setError(null);
    setPrintedOnce(false);
    try {
      const env = await load(token);
      setEnvelope(env);
      setOpen(true);
      logPrint("document.previewed", env);
    } catch (err) {
      setEnvelope(null);
      setError(
        err instanceof Error ? err.message : t("documents.print.openError"),
      );
      setOpen(true);
    } finally {
      setLoading(false);
    }
  }

  async function handlePrintThermal() {
    if (!token || !escposPath || !envelope || thermalState === "printing") {
      return;
    }
    setThermalState("printing");
    try {
      const payload = await api.documents.escpos(token, escposPath);
      await printEscPosBase64(payload.base64);
      logPrint(
        printedOnce ? "document.reprinted" : "document.printed",
        envelope,
      );
      setPrintedOnce(true);
      setThermalState("done");
    } catch {
      setThermalState("error");
    }
  }

  function handlePrint() {
    if (!envelope) return;
    logPrint(printedOnce ? "document.reprinted" : "document.printed", envelope);
    setPrintedOnce(true);
    // Marca o body para isolar o documento na impressao (ver documents.print.css).
    const cleanup = () => document.body.classList.remove("printing-document");
    window.addEventListener("afterprint", cleanup, { once: true });
    // deixa o React aplicar o banner de reimpressao antes do dialogo do SO
    window.setTimeout(() => {
      document.body.classList.add("printing-document");
      window.print();
    }, 60);
  }

  const buttonClass = [
    "doc-print-btn",
    `doc-print-btn-${variant}`,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <button
        type="button"
        className={buttonClass}
        onClick={handleOpen}
        aria-disabled={loading}
        aria-busy={loading}
        title={title ?? resolvedLabel}
      >
        {icon ?? <Printer size={15} />}
        <span>{loading ? t("documents.print.opening") : resolvedLabel}</span>
      </button>

      {open && (
        <DocumentPreviewModal
          envelope={envelope}
          error={error}
          reprint={printedOnce}
          onPrint={handlePrint}
          onPrintThermal={
            escposPath && thermalPrintingSupported()
              ? handlePrintThermal
              : undefined
          }
          thermalState={thermalState}
          onClose={() => {
            document.body.classList.remove("printing-document");
            setThermalState("idle");
            setOpen(false);
            // `printedOnce` so vira true depois de um envio que NAO lancou —
            // no caminho termico, depois de o `write` na porta resolver.
            onClosed?.({ impresso: printedOnce });
          }}
        />
      )}
    </>
  );
}
