import type {
  AutoPrintCandidate,
  ProductionReceiptCandidate,
  ProductionPrintClaim,
  ProductionPrintDispatch,
  ProductionPrintDocument,
} from "./api";
import type { DesktopBridge } from "./desktop-bridge";

type PrinterRole = "kitchen" | "bar" | "cashier";
export type PrintApi = {
  claim(
    kind: ProductionPrintDocument,
    ticketId: string,
    printerName: string,
  ): Promise<ProductionPrintClaim>;
  result(
    kind: ProductionPrintDocument,
    ticketId: string,
    claimToken: string,
    outcome: "SUBMITTED" | "FAILED" | "UNCERTAIN",
    failureCode?: string,
  ): Promise<ProductionPrintDispatch>;
};

export function productionPrintKind(
  dispatch: Pick<ProductionPrintDispatch, "documentType">,
): ProductionPrintDocument {
  if (dispatch.documentType === "ORDER_RECEIPT") return "order-receipt";
  return dispatch.documentType === "BAR_TICKET" ||
    dispatch.documentType === "bar-ticket" ||
    dispatch.documentType === "bar_ticket"
    ? "bar-ticket"
    : "kitchen-ticket";
}

export function productionPrintTarget(
  dispatch: Pick<
    ProductionPrintDispatch,
    "documentType" | "orderId" | "ticketId"
  >,
): string {
  const id =
    productionPrintKind(dispatch) === "order-receipt"
      ? dispatch.orderId
      : dispatch.ticketId;
  if (!id) throw new Error("Missing print reference");
  return id;
}

export function productionPrintRole(
  kind: ProductionPrintDocument,
): PrinterRole {
  return kind === "order-receipt"
    ? "cashier"
    : kind === "bar-ticket"
      ? "bar"
      : "kitchen";
}

/** The server reservation is permanent: neither a lost receipt nor a restart may replay it. */
export async function submitProductionClaim({
  claim,
  kind,
  ticketId,
  bridge,
  api,
  isCurrent,
}: {
  claim: ProductionPrintClaim;
  kind: ProductionPrintDocument;
  ticketId: string;
  bridge: DesktopBridge;
  api: Pick<PrintApi, "result">;
  isCurrent(): boolean;
}): Promise<ProductionPrintDispatch> {
  if (!claim.claimed) return claim.dispatch;
  if (!claim.claimToken || !claim.payload)
    throw new Error("Incomplete print reservation");
  const role = productionPrintRole(kind);
  // A changed session/permission or route before IPC is a proven non-submission.
  const routes = await bridge.printing.getRoutes();
  if (
    !isCurrent() ||
    !bridge.printing.printEscPosTo ||
    routes[role] !== claim.dispatch.printerName
  ) {
    return api.result(
      kind,
      ticketId,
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
    // IPC may fail after spooler acceptance. Never classify this as safe to retry.
    failureCode = "LOCAL_SUBMISSION_UNCERTAIN";
  }
  // If this request fails, RESERVED remains on the server for manual review.
  return api.result(kind, ticketId, claim.claimToken, outcome, failureCode);
}

function isChangeNotice(kind: string | null | undefined): boolean {
  return kind === "REMOVAL" || kind === "CANCELLATION";
}

export async function runCentralPrintCycle({
  candidates,
  bridge,
  api,
  canPrint,
  isCurrent,
  blockedPrinters = new Set(),
  onDispatch,
}: {
  candidates: readonly (AutoPrintCandidate | ProductionReceiptCandidate)[];
  bridge: DesktopBridge;
  api: PrintApi;
  canPrint(role: PrinterRole): boolean;
  isCurrent(): boolean;
  blockedPrinters?: ReadonlySet<string>;
  onDispatch(dispatch: ProductionPrintDispatch): void;
}): Promise<{ submitted: number; missingRoute: boolean }> {
  if (!bridge.printing.printEscPosTo)
    throw new Error("Central printing requires an updated desktop app");
  const [routes, printers] = await Promise.all([
    bridge.printing.getRoutes(),
    bridge.printing.listPrinters(),
  ]);
  const installed = new Set(printers.map((printer) => printer.name));
  const blocked = new Set(blockedPrinters);
  const visited = new Set<string>();
  let submitted = 0;
  let missingRoute = false;
  for (const candidate of candidates) {
    if (!isCurrent()) break;
    const order = candidate.order;
    const receipt =
      "documentType" in candidate && candidate.documentType === "ORDER_RECEIPT";
    const targetId = receipt
      ? candidate.orderId
      : (candidate as AutoPrintCandidate).ticketId;
    const key = `${receipt ? "receipt" : "ticket"}:${targetId}`;
    const ticket = receipt
      ? null
      : (candidate as AutoPrintCandidate).order.kitchenTickets.find(
          (item) => item.id === targetId,
        );
    // Pedido cancelado nao imprime — menos o AVISO da alteracao (RETIRAR /
    // CANCELADO), que existe justamente para a cozinha parar de fazer.
    if (
      order.status === "DRAFT" ||
      (order.status === "CANCELLED" && !isChangeNotice(ticket?.changeKind)) ||
      visited.has(key)
    )
      continue;
    visited.add(key);
    if (!receipt && !ticket) continue;
    const role: PrinterRole = receipt
      ? "cashier"
      : ticket?.kitchenStation?.type === "BAR"
        ? "bar"
        : "kitchen";
    if (!canPrint(role)) continue;
    const printerName = routes[role];
    if (!printerName || !installed.has(printerName)) {
      missingRoute = true;
      continue;
    }
    if (blocked.has(printerName)) continue;
    const kind: ProductionPrintDocument =
      role === "cashier"
        ? "order-receipt"
        : role === "bar"
          ? "bar-ticket"
          : "kitchen-ticket";
    const claim = await api.claim(kind, targetId, printerName);
    const dispatch = await submitProductionClaim({
      claim,
      kind,
      ticketId: targetId,
      bridge,
      api,
      isCurrent: () => isCurrent() && canPrint(role),
    });
    onDispatch(dispatch);
    if (claim.claimed && dispatch.state === "SUBMITTED") submitted++;
    if (
      dispatch.state === "RESERVED" ||
      dispatch.state === "UNCERTAIN" ||
      dispatch.state === "FAILED"
    )
      blocked.add(printerName);
  }
  return { submitted, missingRoute };
}
