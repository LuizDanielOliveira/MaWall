/**
 * M4 — transporte de impressao termica direto do navegador (WebSerial).
 *
 * Os bytes ESC/POS vem prontos do API (/documents/... /escpos); aqui so
 * abrimos a porta serial da impressora e fazemos o stream. Chrome/Edge
 * possuem navigator.serial; sem suporte, o chamador cai no print HTML.
 */

type SerialPortLike = {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable: { getWriter(): SerialWriterLike } | null;
};

type SerialWriterLike = {
  write(data: Uint8Array): Promise<void>;
  releaseLock(): void;
};

type SerialLike = {
  requestPort(): Promise<SerialPortLike>;
  getPorts(): Promise<SerialPortLike[]>;
};

const BAUD_STORAGE_KEY = "ros-thermal-baud";
const DEFAULT_BAUD = 9600;

export function thermalPrintingSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    "serial" in navigator &&
    Boolean((navigator as Navigator & { serial?: SerialLike }).serial)
  );
}

function configuredBaudRate(): number {
  if (typeof localStorage === "undefined") return DEFAULT_BAUD;
  const raw = Number.parseInt(
    localStorage.getItem(BAUD_STORAGE_KEY) ?? "",
    10,
  );
  return Number.isFinite(raw) && raw >= 1200 && raw <= 921600
    ? raw
    : DEFAULT_BAUD;
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/**
 * Envia os bytes para a termica. Reusa a primeira porta ja autorizada;
 * sem autorizacao previa, pede a porta ao usuario (gesto obrigatorio).
 */
export async function printEscPosBase64(base64: string): Promise<void> {
  const serial = (navigator as Navigator & { serial?: SerialLike }).serial;
  if (!serial) {
    throw new Error("WebSerial indisponivel neste navegador");
  }

  const granted = await serial.getPorts();
  const port = granted[0] ?? (await serial.requestPort());

  await port.open({ baudRate: configuredBaudRate() });
  try {
    const writable = port.writable;
    if (!writable) throw new Error("Porta serial sem canal de escrita");
    const writer = writable.getWriter();
    try {
      await writer.write(decodeBase64(base64));
    } finally {
      writer.releaseLock();
    }
  } finally {
    await port.close().catch(() => {
      /* porta ja fechada pelo SO */
    });
  }
}
