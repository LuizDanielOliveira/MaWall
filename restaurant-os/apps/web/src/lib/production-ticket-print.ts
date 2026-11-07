import type {
  ProductionPrintClaim,
  ProductionPrintDispatch,
  ProductionPrintDocument,
} from "./api";
import type { DesktopBridge } from "./desktop-bridge";
import type { ProductionTicketTarget } from "./production-ticket-target.ts";

/**
 * "IMPRIMIR DE NOVO" NA TERMICA, PELO MESMO ENVIO DA CENTRAL (06/11/2026).
 *
 * No primeiro dia real da Caserita a comanda da retirada saiu sozinha na
 * termica (Central de impressao, MaWall Desktop). O dono quis outra via e o
 * botao da previa abriu a janela do Windows, que imprime a versao do
 * navegador: "tive que abrir o Windows que da opcao e dai saiu uma
 * diferente". Nao existia no painel um caminho para reimprimir NA TERMICA a
 * comanda que ja tinha saido — a Central so mostra essa acao com
 * `showControls`, que ninguem monta.
 *
 * Agora a previa de comanda (Pedidos, KDS, cartoes de producao), num
 * computador com o MaWall Desktop, faz o mesmo que a Central:
 *
 * 1. `claim`: se a comanda NUNCA saiu na termica, reserva a primeira
 *    impressao; se ja saiu, o servidor devolve o envio existente sem mexer
 *    nele (e uma leitura);
 * 2. `reprint`: com a tentativa que o servidor devolveu e um motivo, pede uma
 *    nova tentativa. O servidor redesenha a comanda (itens cancelados somem),
 *    poe "REIMPRESSAO" no rodape e audita quem pediu;
 * 3. os bytes vao para a impressora DESTA funcao em Dispositivos, e o
 *    desfecho (enviado, falhou, incerto) volta ao servidor.
 *
 * POR QUE O PASSO 3 NAO IMPORTA `submitProductionClaim`. Este modulo chega
 * sob demanda (so na previa de comanda); `central-print-cycle` mora no chunk
 * da Central, cobrado em toda rota. Importa-lo daqui partiria esse modulo num
 * arquivo proprio — uma resposta a mais em TODA rota, e `/app/delivery` tem
 * 0,33 KiB de folga no teto de 400 KiB. O passo 3 e o mesmo protocolo, e
 * `production-ticket-print.test.mjs` roda os dois lado a lado nos mesmos
 * desfechos para nunca divergirem.
 */

/** Motivo gravado na auditoria da reimpressao (texto do servidor, sem tela). */
export const PANEL_REPRINT_REASON = "Reimpressao pedida no painel";

export class ProductionPrintRouteMissing extends Error {
  constructor() {
    super("Escolha a impressora desta funcao em MaWall > Dispositivos.");
    this.name = "ProductionPrintRouteMissing";
  }
}

export type ProductionTicketPrintApi = {
  claim(
    kind: ProductionTicketTarget["kind"],
    ticketId: string,
    body: { deviceId: string; printerName: string },
  ): Promise<ProductionPrintClaim>;
  reprint(
    kind: ProductionTicketTarget["kind"],
    ticketId: string,
    body: {
      deviceId: string;
      printerName: string;
      acknowledgeDuplicateRisk: true;
      reason: string;
      requestId: string;
      expectedAttempt: number;
    },
  ): Promise<ProductionPrintClaim>;
  result(
    kind: ProductionPrintDocument,
    ticketId: string,
    claimToken: string,
    outcome: "SUBMITTED" | "FAILED" | "UNCERTAIN",
    failureCode?: string,
  ): Promise<ProductionPrintDispatch>;
};

/**
 * O MESMO id de aparelho da Central (`print-device-state.js`): a chave, o
 * formato e a criacao sao os de la, e `production-ticket-print.test.mjs`
 * confere os dois lado a lado. Nao importa o modulo pelo mesmo motivo do passo
 * 3: compartilhado com a Central, ele viraria um arquivo a mais em toda rota.
 */
export const PRINT_DEVICE_KEY = "mawall.print-feed.device";
const DEVICE_ID = /^[A-Za-z0-9_-]{8,64}$/;

export function printDeviceId(
  storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage(),
): string {
  try {
    const stored = storage?.getItem(PRINT_DEVICE_KEY);
    if (typeof stored === "string" && DEVICE_ID.test(stored)) return stored;
    const created = `dev-${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`;
    storage?.setItem(PRINT_DEVICE_KEY, created);
    return created;
  } catch {
    return `dev-${Math.random().toString(36).slice(2, 14)}${Date.now().toString(36)}`;
  }
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function roleOf(kind: ProductionTicketTarget["kind"]): "kitchen" | "bar" {
  return kind === "bar-ticket" ? "bar" : "kitchen";
}

/**
 * Passo 3, o protocolo de `submitProductionClaim`: a reserva do servidor e
 * permanente, entao uma confirmacao perdida nunca reenvia; erro depois do IPC
 * e INCERTO, nunca "pode tentar de novo".
 */
export async function submitTicketClaim({
  claim,
  target,
  bridge,
  api,
  isCurrent,
}: {
  claim: ProductionPrintClaim;
  target: ProductionTicketTarget;
  bridge: DesktopBridge;
  api: Pick<ProductionTicketPrintApi, "result">;
  isCurrent(): boolean;
}): Promise<ProductionPrintDispatch> {
  if (!claim.claimed) return claim.dispatch;
  if (!claim.claimToken || !claim.payload)
    throw new Error("Incomplete print reservation");
  const role = roleOf(target.kind);
  const routes = await bridge.printing.getRoutes();
  if (
    !isCurrent() ||
    !bridge.printing.printEscPosTo ||
    routes[role] !== claim.dispatch.printerName
  ) {
    return api.result(
      target.kind,
      target.ticketId,
      claim.claimToken,
      "FAILED",
      "CONTEXT_CHANGED_BEFORE_SEND",
    );
  }
  let outcome: "SUBMITTED" | "FAILED" | "UNCERTAIN" = "UNCERTAIN";
  let failureCode: string | undefined;
  try {
    const receipt = await bridge.printing.printEscPosTo(
      claim.payload.base64,
      role,
      claim.dispatch.printerName,
    );
    if (receipt.status === "submitted") outcome = "SUBMITTED";
    else if (receipt.status === "blocked") {
      outcome = "FAILED";
      failureCode = "LOCAL_QUEUE_BLOCKED";
    } else failureCode = "LOCAL_SUBMISSION_UNCERTAIN";
  } catch {
    failureCode = "LOCAL_SUBMISSION_UNCERTAIN";
  }
  return api.result(
    target.kind,
    target.ticketId,
    claim.claimToken,
    outcome,
    failureCode,
  );
}

export async function printProductionTicket({
  target,
  bridge,
  deviceId,
  reason = PANEL_REPRINT_REASON,
  requestId,
  api,
  isCurrent,
}: {
  target: ProductionTicketTarget;
  bridge: DesktopBridge;
  deviceId: string;
  /** Motivo gravado na auditoria da reimpressao. */
  reason?: string;
  /** Idempotencia da reimpressao: o mesmo pedido nunca vira duas vias. */
  requestId: string;
  api: ProductionTicketPrintApi;
  isCurrent(): boolean;
}): Promise<{ dispatch: ProductionPrintDispatch; reprinted: boolean }> {
  const routes = await bridge.printing.getRoutes();
  const printerName = routes[roleOf(target.kind)];
  if (!printerName) throw new ProductionPrintRouteMissing();

  let claim = await api.claim(target.kind, target.ticketId, {
    deviceId,
    printerName,
  });
  let reprinted = false;
  if (!claim.claimed) {
    reprinted = true;
    claim = await api.reprint(target.kind, target.ticketId, {
      deviceId,
      printerName,
      requestId,
      expectedAttempt: claim.dispatch.attempt,
      reason,
      acknowledgeDuplicateRisk: true,
    });
  }
  const dispatch = await submitTicketClaim({
    claim,
    target,
    bridge,
    api,
    isCurrent,
  });
  return { dispatch, reprinted };
}

/** O envio desta comanda na lista das ultimas 24 h (para dizer "ja saiu"). */
export function sentDispatchOf(
  items: readonly ProductionPrintDispatch[],
  target: ProductionTicketTarget | null,
): ProductionPrintDispatch | null {
  if (!target) return null;
  return (
    items.find(
      (item) =>
        item.ticketId === target.ticketId &&
        (item.state === "SUBMITTED" || item.state === "CONFIRMED"),
    ) ?? null
  );
}
