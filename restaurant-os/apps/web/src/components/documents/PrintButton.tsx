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
import {
  api,
  type DocumentEnvelope,
  type ProductionPrintDispatch,
} from "../../lib/api";
import { useAuth } from "../../auth/use-auth";
import { usePermissions } from "../../auth/permissions";
import {
  nextPrintStage,
  printDialogOpen,
  printFinished,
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
import { productionTicketTarget } from "../../lib/production-ticket-target";

/** O envio da comanda so carrega quando uma previa de comanda precisa dele. */
const loadTicketPrint = () => import("../../lib/production-ticket-print");

/** "Enviado a termica" fica na tela este tanto antes de a previa fechar. */
const THERMAL_DONE_CLOSE_MS = 900;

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

/** "19:47" no fuso e no idioma da filial do documento. */
function clockOf(
  iso: string,
  branch: { timezone?: string; locale?: string },
): string {
  try {
    return new Intl.DateTimeFormat(branch.locale || "pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: branch.timezone || undefined,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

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
  /**
   * A previa abriu sozinha (`autoOpen`). Fica no pedido porque a prop e
   * passageira: na Cozinha e no Bar ela volta a `false` 5 s depois de a
   * comanda chegar, e as vias da impressao automatica nao podem depender de
   * quando o operador clicou.
   */
  auto: boolean;
  /** Envios a termica pedidos nesta previa; o fechamento sozinho confere. */
  sends: number;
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
  /** O envio termico desta comanda, quando ja saiu (ultimas 24 h). */
  const [sentDispatch, setSentDispatch] =
    useState<ProductionPrintDispatch | null>(null);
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
  /**
   * Comanda de cozinha ou bar num computador com o MaWall Desktop: imprimir
   * (e imprimir de novo) passa pelo ENVIO da Central — reserva, tentativa,
   * motivo e auditoria — e sai na impressora desta funcao, no papel termico.
   * A janela do Windows vira a alternativa (`production-ticket-print.ts`).
   */
  const ticketTarget = productionTicketTarget(escposPath);
  const dispatchPrinting = Boolean(
    ticketTarget && getDesktopBridge()?.printing.printEscPosTo,
  );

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
      void handleOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpen, allowed]);

  // A previa fecha sozinha depois da termica, num temporizador que nasceu num
  // render anterior. Quem consome `onClosed` (a fila de Pedidos) precisa da
  // versao de agora, com a fila de agora.
  const onClosedRef = useRef(onClosed);
  onClosedRef.current = onClosed;

  // O dialogo do sistema fechou: conta como impresso e a previa fecha sozinha
  // (decisao do dono, 07/11/2026; ver `print-paper-confirmation.ts`).
  useEffect(() => {
    const request = requestRef.current;
    if (!printFinished(printStage) || !envelope || !request) return;
    if (!isCurrent(request)) return;
    logPrint(printedOnce ? "document.reprinted" : "document.printed", envelope);
    setPrintedOnce(true);
    closePreview(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printStage]);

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

  function handleOpen(auto = false) {
    if (!token || requestRef.current) return;
    setLoading(true);
    const request: PreviewRequest = {
      token,
      scope,
      auto,
      sends: 0,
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
    setSentDispatch(null);
    try {
      const env = await load(request.token);
      if (!isCurrent(request)) return;
      setEnvelope(env);
      setOpen(true);
      logPrint("document.previewed", env);
      // Diz na previa se esta comanda JA saiu na termica: quem abre a previa
      // depois da Central imprimir nao pode achar que nada saiu.
      if (ticketTarget) void loadSentDispatch(request);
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
      printDialogOpen(printStage)
    ) {
      return;
    }
    setThermalState("printing");
    setThermalError(null);
    request.sends += 1;
    try {
      const payload = await api.documents.escpos(
        token,
        escposPath,
        // A comanda que abriu sozinha sai com as vias da impressao automatica
        // da filial; imprimir de novo, ou abrir pelo botao, sai uma de cada.
        request.auto && ticketTarget && !printedOnce
          ? { vias: "auto" }
          : undefined,
      );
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
      // A porta serial ou o Windows aceitou o documento: conta como impresso
      // e a previa fecha sozinha. Se o papel nao saiu, o Imprimir do cartao
      // imprime de novo.
      logPrint(
        printedOnce ? "document.reprinted" : "document.printed",
        envelope,
      );
      setPrintedOnce(true);
      setThermalState("done");
      closeAfterThermal(request);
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
        // O motivo real ("Selecione a impressora desta funcao em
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
      }
    } finally {
      request.transporting = false;
      if (request.cancelled) request.release();
    }
  }

  /** Sem a lista de envios, a previa so nao diz "ja saiu": nunca quebra. */
  async function loadSentDispatch(request: PreviewRequest) {
    try {
      const [{ sentDispatchOf }, page] = await Promise.all([
        loadTicketPrint(),
        api.documents.productionPrintDispatches(request.token, "SUBMITTED"),
      ]);
      if (isCurrent(request))
        setSentDispatch(sentDispatchOf(page.items, ticketTarget));
    } catch {
      /* a previa continua; so falta a linha "ja saiu na termica" */
    }
  }

  /**
   * COMANDA NA TERMICA PELO ENVIO DA CENTRAL. Primeira vez: reserva e
   * imprime. Ja saiu: pede uma nova tentativa com motivo, e o servidor
   * redesenha a comanda com "REIMPRESSAO" no rodape. O desfecho vem do
   * Windows (aceito, recusado ou incerto) e fica registrado no envio.
   */
  async function handleDispatchPrint() {
    const request = requestRef.current;
    const bridge = getDesktopBridge();
    if (
      !request ||
      !isCurrent(request) ||
      !token ||
      !ticketTarget ||
      !bridge ||
      !envelope ||
      thermalState === "printing" ||
      printDialogOpen(printStage)
    ) {
      return;
    }
    const authToken = token;
    setThermalState("printing");
    setThermalError(null);
    request.sends += 1;
    request.transporting = true;
    try {
      const { printDeviceId, printProductionTicket } = await loadTicketPrint();
      const deviceId = printDeviceId();
      const { dispatch } = await printProductionTicket({
        target: ticketTarget,
        bridge,
        deviceId,
        requestId: crypto.randomUUID(),
        api: {
          claim: (kind, id, body) =>
            api.documents.claimProductionPrint(authToken, kind, id, body),
          reprint: (kind, id, body) =>
            api.documents.reprintProductionPrint(authToken, kind, id, body),
          result: (kind, id, claimToken, outcome, failureCode) =>
            api.documents.productionPrintResult(authToken, kind, id, {
              deviceId,
              claimToken,
              outcome,
              failureCode,
            }),
        },
        isCurrent: () => isCurrent(request),
      });
      if (!isCurrent(request)) return;
      if (dispatch.state === "SUBMITTED" || dispatch.state === "CONFIRMED") {
        setSentDispatch(dispatch);
        setPrintedOnce(true);
        setThermalState("done");
        closeAfterThermal(request);
        return;
      }
      setThermalState("error");
      setThermalError(
        dispatch.state === "FAILED"
          ? t("documents.preview.nativeFailed")
          : t("documents.preview.nativeUncertain"),
      );
    } catch (err) {
      if (!isCurrent(request)) return;
      setThermalState("error");
      // Sem impressora da funcao, a frase de Dispositivos ja diz o que fazer;
      // o 409 do servidor ("o envio ainda pode estar em andamento") vem com
      // a propria frase.
      setThermalError(
        operatorErrorMessage(err, t, t("documents.preview.nativeFailed")),
      );
    } finally {
      request.transporting = false;
      if (request.cancelled) request.release();
    }
  }

  /**
   * CAMINHO DO NAVEGADOR. Este handler so PEDE a impressao: o clique nao e
   * papel. Quando o dialogo do sistema fecha (`afterprint`), a impressao conta
   * como feita e a previa fecha sozinha, sem perguntar se saiu (decisao do
   * dono, 07/11/2026; ver `print-paper-confirmation.ts`).
   */
  function handlePrint() {
    const request = requestRef.current;
    if (
      !request ||
      !isCurrent(request) ||
      request.clearPrint ||
      !envelope ||
      thermalState === "printing" ||
      printDialogOpen(printStage)
    )
      return;
    setPrintStage((stage) => nextPrintStage(stage, "print-requested"));
    // Marca o body para isolar o documento na impressao (ver documents.print.css).
    const cleanup = () => {
      request.clearPrint?.();
      if (!isCurrent(request)) return;
      document.body.classList.remove("printing-document");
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

  /**
   * Fecha a previa e diz a quem enfileirou se o documento saiu. `impresso` so
   * e verdade depois de um desfecho real: o dialogo do sistema fechado, ou a
   * porta serial, o Windows ou o envio da Central aceitando o documento.
   */
  function closePreview(impresso: boolean) {
    const request = requestRef.current;
    if (request) {
      request.closing = true;
      request.clearPrint?.();
    }
    document.body.classList.remove("printing-document");
    setPrintStage((stage) => nextPrintStage(stage, "preview-closed"));
    setThermalState("idle");
    setOpen(false);
    onClosedRef.current?.({ impresso });
  }

  /**
   * "Enviado a termica" por um instante; depois a previa fecha sozinha. Se o
   * operador pediu outro envio nesse instante, quem fecha e o desfecho dele.
   */
  function closeAfterThermal(request: PreviewRequest) {
    const send = request.sends;
    window.setTimeout(() => {
      if (!isCurrent(request)) return;
      if (request.sends !== send || request.transporting) return;
      closePreview(true);
    }, THERMAL_DONE_CLOSE_MS);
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
        onClick={() => handleOpen()}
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
                dispatchPrinting
                  ? handleDispatchPrint
                  : escposPath && thermalPrintingSupported()
                    ? handlePrintThermal
                    : undefined
              }
              // No MaWall Desktop, "Imprimir" manda o ESC/POS direto para a
              // impressora deste papel em Dispositivos: sem a janela do
              // Windows e com o texto nativo da termica. A pagina pelo driver
              // (imagem, cinza pontilhado) vira a opcao secundaria.
              thermalPrimary={
                dispatchPrinting ||
                Boolean(nativePrinting && escposPath && printerRole)
              }
              thermalLabel={
                dispatchPrinting && sentDispatch
                  ? t("documents.preview.reprint")
                  : undefined
              }
              thermalNote={
                sentDispatch && envelope
                  ? t("documents.preview.alreadySent", {
                      time: clockOf(sentDispatch.updatedAt, envelope.branch),
                      printer: sentDispatch.printerName,
                    })
                  : null
              }
              systemDialogLabel={
                dispatchPrinting
                  ? t("documents.preview.systemDialogAlternative")
                  : undefined
              }
              thermalState={thermalState}
              thermalError={thermalError}
              printDialogOpen={printDialogOpen(printStage)}
              onForgetPrinter={
                printerRole && thermalPrintingSupported()
                  ? handleForgetPrinter
                  : undefined
              }
              printerForgotten={printerForgotten}
              printerAmbiguity={printerAmbiguity}
              onClose={() => {
                // Um envio a termica em voo nao pode ser desfeito: espera.
                if (thermalState === "printing") return;
                // Fechar sem imprimir deixa o pedido na fila automatica.
                closePreview(printedOnce);
              }}
            />
          </PreviewLifetime>
        )}
      </DialogPresence>
    </>
  );
}
