import { Printer } from "lucide-react";
import "../../documents.print.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, type DocumentEnvelope } from "../../lib/api";
import { useAuth } from "../../auth/auth-context";
import { usePermissions } from "../../auth/permissions";
import { DocumentPreviewModal } from "./DocumentPreviewModal";

type PrintButtonProps = {
  /** Carrega o documento (recebe o token de auth). */
  load: (token: string) => Promise<DocumentEnvelope>;
  /** Referência para auditoria. */
  reference: { type: string; id: string };
  /** Permissão necessária para ver/usar o botão. */
  permission?: string;
  label?: string;
  icon?: ReactNode;
  variant?: "primary" | "ghost" | "chip";
  className?: string;
  title?: string;
  /** Quando `false`, o botão não é renderizado (gate por configuração da filial). */
  enabled?: boolean;
  /** Quando passa a `true`, abre o documento automaticamente (uma vez). */
  autoOpen?: boolean;
};

/**
 * Botão reutilizável: carrega um documento, abre a pré-visualização e
 * dispara a impressão pelo navegador, registrando auditoria.
 */
export function PrintButton({
  load,
  reference,
  permission,
  label = "Imprimir",
  icon,
  variant = "ghost",
  className,
  title,
  enabled = true,
  autoOpen = false,
}: PrintButtonProps) {
  const { token } = useAuth();
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [envelope, setEnvelope] = useState<DocumentEnvelope | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printedOnce, setPrintedOnce] = useState(false);
  const autoOpenedRef = useRef(false);

  const allowed = enabled && (!permission || can(permission));

  // Abre automaticamente uma única vez quando solicitado (auto-print do KDS).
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
        /* auditoria é best-effort no MVP */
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
        err instanceof Error ? err.message : "Não foi possível abrir o documento.",
      );
      setOpen(true);
    } finally {
      setLoading(false);
    }
  }

  function handlePrint() {
    if (!envelope) return;
    logPrint(printedOnce ? "document.reprinted" : "document.printed", envelope);
    setPrintedOnce(true);
    // Marca o body para isolar o documento na impressão (ver documents.print.css).
    const cleanup = () => document.body.classList.remove("printing-document");
    window.addEventListener("afterprint", cleanup, { once: true });
    // deixa o React aplicar o banner de reimpressão antes do diálogo do SO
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
        disabled={loading}
        title={title ?? label}
      >
        {icon ?? <Printer size={15} />}
        <span>{loading ? "Abrindo…" : label}</span>
      </button>

      {open &&
        createPortal(
          <DocumentPreviewModal
            envelope={envelope}
            error={error}
            reprint={printedOnce}
            onPrint={handlePrint}
            onClose={() => {
              document.body.classList.remove("printing-document");
              setOpen(false);
            }}
          />,
          document.body,
        )}
    </>
  );
}
