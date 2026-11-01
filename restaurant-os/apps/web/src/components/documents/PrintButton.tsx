import { DialogPresence } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import { ApiError } from "../../lib/api-error";
import { Printer } from "lucide-react";
import "../../documents.print.css";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { enqueueDocumentPreview } from "../../lib/document-preview-queue";
import { useTranslation } from "react-i18next";
import { api, type DocumentEnvelope } from "../../lib/api";
import { useAuth } from "../../auth/use-auth";
import { usePermissions } from "../../auth/permissions";
import {
  nextPrintStage,
  paperConfirmed,
  shouldAskForPaper,
  type PrintStage,
} from "../../lib/print-paper-confirmation";
import {
  forgetPrinterRoute,
  printEscPosBase64,
  printerRoleForDocument,
  thermalPrintingSupported,
} from "../../lib/thermal-printer";
import { DocumentPreviewModal } from "./DocumentPreviewModal";
import {
  desktopFailureReason,
  getDesktopBridge,
} from "../../lib/desktop-bridge";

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

/** Release only when the retained exit DOM has actually left the document. */
function PreviewLifetime({
  children,
  release,
  request,
}: {
  children: ReactNode;
  release: (request?: PreviewRequest) => void;
  request: PreviewRequest;
}) {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (!mounted.current) release(request);
      });
    };
  }, [release, request]);
  return children;
}

type PreviewRequest = {
  token: string;
  scope: string;
  cancelled: boolean;
  closing: boolean;
  transporting: boolean;
  release: () => void;
  clearPrint?: () => void;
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
  const { token, user, sessionVersion, authorizationIdentity } = useAuth();
  const { can } = usePermissions();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [envelope, setEnvelope] = useState<DocumentEnvelope | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printedOnce, setPrintedOnce] = useState(false);
  const [printStage, setPrintStage] = useState<PrintStage>("idle");
  const [thermalState, setThermalState] = useState<
    "idle" | "printing" | "done" | "error"
  >("idle");
  const [thermalError, setThermalError] = useState<string | null>(null);
  /** O papel deste documento foi desemparelhado nesta previa. */
  const [printerForgotten, setPrinterForgotten] = useState(false);
  /**
   * Quantas termicas do MESMO modelo o transporte encontrou autorizadas
   * quando precisou perguntar. `0` = nao houve ambiguidade. A identidade que
   * o WebSerial expoe (`usbVendorId`/`usbProductId`) e de MODELO: com duas
   * impressoras iguais ela nao distingue nada, e o operador merece saber que
   * e por isso que o seletor abriu — e por que vai abrir de novo amanha.
   */
  const [printerAmbiguity, setPrinterAmbiguity] = useState(0);
  const autoOpenedRef = useRef(false);
  const mounted = useRef(false);
  const scope = JSON.stringify([
    token,
    sessionVersion,
    authorizationIdentity,
    user?.id,
    user?.tenantId,
    user?.branchId,
    user?.supportSession?.id,
    reference.type,
    reference.id,
    escposPath,
  ]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const requestRef = useRef<PreviewRequest | null>(null);
  const releasePreview = useCallback((expected?: PreviewRequest) => {
    const request = requestRef.current;
    if (expected && request !== expected) return;
    requestRef.current = null;
    if (request) {
      request.cancelled = true;
      request.clearPrint?.();
      // An already submitted physical write cannot be recalled. Keep later
      // jobs waiting until that transport settles, without claiming paper.
      if (!request.transporting) request.release();
    }
  }, []);
  /** Papel (cozinha, bar, caixa) derivado do proprio caminho do documento. */
  const printerRole = printerRoleForDocument(escposPath);
  const nativePrinting = Boolean(getDesktopBridge());

  const allowed = enabled && (!permission || can(permission));

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // StrictMode immediately mounts again; a real departure cancels the queue.
      queueMicrotask(() => {
        if (!mounted.current) releasePreview();
      });
    };
  }, [releasePreview]);

  useEffect(() => {
    if (
      requestRef.current &&
      (!allowed || requestRef.current.scope !== scope)
    ) {
      releasePreview();
      setOpen(false);
      setLoading(false);
      setEnvelope(null);
    }
  }, [allowed, scope, releasePreview]);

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

  function handleOpen() {
    if (!token || requestRef.current) return;
    setLoading(true);
    const request: PreviewRequest = {
      token,
      scope,
      cancelled: false,
      closing: false,
      transporting: false,
      release: () => {},
    };
    requestRef.current = request;
    request.release = enqueueDocumentPreview(() => {
      void loadPreview(request);
    });
  }

  function isCurrent(request: PreviewRequest) {
    return (
      mounted.current &&
      !request.cancelled &&
      !request.closing &&
      requestRef.current === request &&
      scopeRef.current === request.scope
    );
  }

  async function loadPreview(request: PreviewRequest) {
    if (!isCurrent(request)) return;
    setError(null);
    setPrintedOnce(false);
    setPrintStage("idle");
    setThermalState("idle");
    setPrinterForgotten(false);
    setPrinterAmbiguity(0);
    setThermalError(null);
    try {
      const env = await load(request.token);
      if (!isCurrent(request)) return;
      setEnvelope(env);
      setOpen(true);
      logPrint("document.previewed", env);
    } catch (err) {
      if (!isCurrent(request)) return;
      setEnvelope(null);
      setError(operatorErrorMessage(err, t, t("documents.print.openError")));
      setOpen(true);
    } finally {
      if (isCurrent(request)) setLoading(false);
    }
  }

  /**
   * CAMINHO TERMICO. Aqui a promessa do transporte E a confirmacao possivel:
   * `printEscPosBase64` so resolve depois de a escrita na porta serial
   * resolver, e ela lanca quando a porta nao abre, quando o papel nao e a
   * impressora escolhida para o papel do documento ou quando o operador
   * cancela o seletor de porta. Nao e prova de papel (ESC/POS DLE EOT seria, e
   * esta em ownerActions), mas e um desfecho de VERDADE — ao contrario do
   * `window.print()`, que nao devolve nada.
   */
  async function handlePrintThermal() {
    const request = requestRef.current;
    if (
      !request ||
      !isCurrent(request) ||
      !token ||
      !escposPath ||
      !envelope ||
      thermalState === "printing" ||
      shouldAskForPaper(printStage)
    ) {
      return;
    }
    setThermalState("printing");
    setThermalError(null);
    try {
      const payload = await api.documents.escpos(token, escposPath);
      if (!isCurrent(request)) return;
      // Cada documento vai para a impressora do SEU papel (cozinha, bar,
      // caixa) — nunca mais para "a primeira porta autorizada".
      request.transporting = true;
      await printEscPosBase64(payload.base64, printerRole, {
        // Duas termicas do mesmo modelo: o transporte NAO chuta qual e a do
        // papel. Ele avisa, e a previa explica ao operador em vez de abrir um
        // seletor sem motivo aparente.
        onRouteNotice: (notice) => {
          if (isCurrent(request)) setPrinterAmbiguity(notice.matches);
        },
      });
      if (!isCurrent(request)) return;
      if (nativePrinting) {
        // Windows accepting a job is not evidence that paper left the printer.
        setPrintStage(
          nextPrintStage(
            nextPrintStage("idle", "print-requested"),
            "afterprint",
          ),
        );
        setThermalState("idle");
        return;
      }
      logPrint(
        printedOnce ? "document.reprinted" : "document.printed",
        envelope,
      );
      setPrintedOnce(true);
      setThermalState("done");
    } catch (err) {
      if (!isCurrent(request)) return;
      setThermalState("error");
      if (nativePrinting) {
        const uncertain =
          err instanceof Error &&
          "code" in err &&
          err.code === "DESKTOP_PRINT_UNCERTAIN";
        const blocked =
          err instanceof Error &&
          "code" in err &&
          err.code === "DESKTOP_PRINT_BLOCKED";
        // O motivo real ("Selecione a impressora desta função em
        // Dispositivos.") vale mais que a frase generica: e ele que diz ao
        // operador o que arrumar.
        const reason =
          uncertain || blocked
            ? null
            : (desktopFailureReason(err) ??
              (err instanceof ApiError
                ? operatorErrorMessage(err, t, "")
                : null));
        setThermalError(
          uncertain
            ? t("documents.preview.nativeUncertain")
            : blocked
              ? t("documents.preview.nativeBlocked")
              : reason
                ? `${reason} ${t("documents.preview.nativeFailedHint")}`
                : t("documents.preview.nativeFailed"),
        );
        if (uncertain) {
          setPrintStage(
            nextPrintStage(
              nextPrintStage("idle", "print-requested"),
              "afterprint",
            ),
          );
        }
      }
    } finally {
      request.transporting = false;
      if (request.cancelled) request.release();
    }
  }

  /**
   * CAMINHO DO NAVEGADOR. `window.print()` nao devolve se saiu papel, nao
   * distingue "Cancelar" no dialogo do SO, nao ve impressora offline nem papel
   * acabado. Ate 02/09/2026 a auditoria `document.printed` e o `printedOnce`
   * eram gravados AQUI, antes do dialogo — e `printedOnce` e o que autoriza o
   * carimbo PERMANENTE de "ja saiu neste aparelho" em `podeCarimbarImpressao`.
   * Cancelar apagava o pedido da fila de auto-print para sempre.
   *
   * Agora este handler so PEDE a impressao. Quem carimba e o "sim" do operador
   * depois do `afterprint` (ver `print-paper-confirmation.ts`).
   */
  function handlePrint() {
    const request = requestRef.current;
    if (
      !request ||
      !isCurrent(request) ||
      request.clearPrint ||
      !envelope ||
      thermalState === "printing" ||
      shouldAskForPaper(printStage)
    )
      return;
    setPrintStage((stage) => nextPrintStage(stage, "print-requested"));
    // Marca o body para isolar o documento na impressao (ver documents.print.css).
    const cleanup = () => {
      request.clearPrint?.();
      if (!isCurrent(request)) return;
      document.body.classList.remove("printing-document");
      // `afterprint` dispara TAMBEM no cancelamento: ele abre a pergunta, e
      // nunca responde por ela.
      setPrintStage((stage) => nextPrintStage(stage, "afterprint"));
    };
    window.addEventListener("afterprint", cleanup, { once: true });
    // deixa o React aplicar o banner de reimpressao antes do dialogo do SO
    const timer = window.setTimeout(() => {
      if (!isCurrent(request)) return;
      document.body.classList.add("printing-document");
      window.print();
    }, 60);
    request.clearPrint = () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", cleanup);
      document.body.classList.remove("printing-document");
      request.clearPrint = undefined;
    };
  }

  /** O operador viu o papel. E o unico caminho que grava carimbo permanente. */
  function handleConfirmPaper() {
    const stage = nextPrintStage(printStage, "paper-confirmed");
    setPrintStage(stage);
    if (!paperConfirmed(stage) || !envelope) return;
    setThermalError(null);
    logPrint(printedOnce ? "document.reprinted" : "document.printed", envelope);
    setPrintedOnce(true);
  }

  /**
   * Nao saiu. NADA e gravado: sem auditoria de impressao, sem `printedOnce` e,
   * portanto, sem `done` no consumidor — o claim expira e o pedido volta a
   * fila sozinho, que e o caminho de recuperacao ja desenhado.
   */
  function handleDenyPaper() {
    setPrintStage((stage) => nextPrintStage(stage, "paper-denied"));
    setThermalError(null);
  }

  /**
   * TROCAR A IMPRESSORA DESTE PAPEL — a saida do pareamento errado.
   *
   * `forgetPrinterRoute` existia, estava testada e NAO TINHA CHAMADOR de tela.
   * Como uma porta pareada-mas-errada sempre casa com a identidade guardada,
   * quem escolhesse errado uma vez nunca mais era perguntado: a unica
   * recuperacao era desplugar a impressora. O gesto mora aqui porque este e o
   * momento em que o operador DESCOBRE o problema — a folha nao saiu onde
   * devia. Esquecer o par nao imprime nada: a proxima impressao deste papel
   * volta a abrir o seletor do navegador.
   */
  function handleForgetPrinter() {
    if (!printerRole) return;
    const desktop = getDesktopBridge();
    if (desktop) {
      void desktop.printing.openSettings().catch(() => {
        setThermalError(t("documents.preview.nativeFailed"));
      });
      return;
    }
    forgetPrinterRoute(printerRole);
    setPrinterForgotten(true);
    setPrinterAmbiguity(0);
    setThermalState("idle");
  }

  const buttonClass = [
    "doc-print-btn",
    `doc-print-btn-${variant}`,
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  const previewRequest = requestRef.current;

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

      <DialogPresence key={scope}>
        {open && previewRequest?.scope === scope && (
          <PreviewLifetime release={releasePreview} request={previewRequest}>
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
              // No MaWall Desktop, "Imprimir" manda o ESC/POS direto para a
              // impressora deste papel em Dispositivos: sem a janela do
              // Windows e com o texto nativo da termica. A pagina pelo driver
              // (imagem, cinza pontilhado) vira a opcao secundaria.
              thermalPrimary={Boolean(
                nativePrinting && escposPath && printerRole,
              )}
              thermalState={thermalState}
              thermalError={thermalError}
              askingForPaper={shouldAskForPaper(printStage)}
              onConfirmPaper={handleConfirmPaper}
              onDenyPaper={handleDenyPaper}
              onForgetPrinter={
                printerRole && thermalPrintingSupported()
                  ? handleForgetPrinter
                  : undefined
              }
              printerForgotten={printerForgotten}
              printerAmbiguity={printerAmbiguity}
              onClose={() => {
                if (thermalState === "printing") return;
                const proximo = nextPrintStage(printStage, "preview-closed");
                setPrintStage(proximo);
                // A pergunta SEGURA a previa: fechar sem responder apagava a
                // pergunta e o claim reoferecia a mesma comanda depois.
                if (shouldAskForPaper(proximo)) return;
                if (requestRef.current) {
                  requestRef.current.closing = true;
                  requestRef.current.clearPrint?.();
                }
                document.body.classList.remove("printing-document");
                setThermalState("idle");
                setOpen(false);
                // `printedOnce` so vira true depois de um desfecho REAL: no caminho
                // termico, o `write` na porta resolvido; no do navegador, o "sim"
                // do operador. Fechar sem responder deixa o pedido na fila.
                onClosed?.({ impresso: printedOnce });
              }}
            />
          </PreviewLifetime>
        )}
      </DialogPresence>
    </>
  );
}
