/** The renderer only receives this versioned, purpose-specific preload API. */
export type DesktopPrinterRole = "kitchen" | "bar" | "cashier";

export type DesktopPrinter = {
  name: string;
  displayName: string;
  isDefault: boolean;
  status: number;
};

export type DesktopPrinterRoutes = Partial<Record<DesktopPrinterRole, string>>;

export type DesktopPrintResult = {
  attemptId: string;
  status: "submitted" | "uncertain" | "blocked";
  duplicate: boolean;
};

export type DesktopBridge = {
  version: "1";
  platform: "win32";
  printing: {
    listPrinters(): Promise<DesktopPrinter[]>;
    getRoutes(): Promise<DesktopPrinterRoutes>;
    setRoute(
      role: DesktopPrinterRole,
      printerName: string | null,
    ): Promise<DesktopPrinterRoutes>;
    printEscPos(
      base64: string,
      role: DesktopPrinterRole,
    ): Promise<DesktopPrintResult>;
    /** Central printing binds a server reservation to one exact installed queue. */
    printEscPosTo?(
      base64: string,
      role: DesktopPrinterRole,
      expectedPrinterName: string,
    ): Promise<DesktopPrintResult>;
    openSettings(): Promise<void>;
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Presence is a capability check, never an authorization boundary. */
export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = (window as Window & { mawallDesktop?: unknown }).mawallDesktop;
  if (
    !isRecord(bridge) ||
    bridge.version !== "1" ||
    bridge.platform !== "win32" ||
    !isRecord(bridge.printing)
  ) {
    return null;
  }
  for (const method of [
    "listPrinters",
    "getRoutes",
    "setRoute",
    "printEscPos",
    "openSettings",
  ]) {
    if (typeof bridge.printing[method] !== "function") return null;
  }
  return bridge as DesktopBridge;
}

export function centralPrintingSupported(bridge = getDesktopBridge()): boolean {
  return typeof bridge?.printing.printEscPosTo === "function";
}

/** A failed acknowledgement may follow a real submission: never retry it. */
export class DesktopPrintUncertainError extends Error {
  readonly code = "DESKTOP_PRINT_UNCERTAIN";

  constructor() {
    super("DESKTOP_PRINT_UNCERTAIN");
    this.name = "DesktopPrintUncertainError";
  }
}

/** A previous receipt needs review; this document was never submitted. */
export class DesktopPrintBlockedError extends Error {
  readonly code = "DESKTOP_PRINT_BLOCKED";

  constructor() {
    super("DESKTOP_PRINT_BLOCKED");
    this.name = "DesktopPrintBlockedError";
  }
}

const REMOTE_METHOD_PREFIX =
  /^Error invoking remote method '[^']{1,80}': (?:[A-Za-z]*Error: )?/;

/**
 * O motivo que o processo principal do MaWall Desktop deu para recusar o
 * envio ("Selecione a impressora desta função em Dispositivos.", "A impressora
 * configurada não está instalada..."). O Electron embrulha a frase em
 * "Error invoking remote method '...': Error: ..."; sem este desembrulho a
 * previa so mostrava "Não foi possível enviar" e ninguem sabia o que arrumar.
 * Devolve null para qualquer coisa que nao venha do IPC do desktop.
 */
export function desktopFailureReason(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const message = String(error.message ?? "");
  if (!REMOTE_METHOD_PREFIX.test(message)) return null;
  const reason = message.replace(REMOTE_METHOD_PREFIX, "").trim();
  if (!reason || reason.length > 240 || /[\n{}<>]|https?:\/\//.test(reason)) {
    return null;
  }
  return reason;
}
