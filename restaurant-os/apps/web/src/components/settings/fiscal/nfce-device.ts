/*
 * A NOTA NESTE APARELHO: se este caixa imprime o DANFE sozinho e quais notas
 * ja abriram a impressao aqui. Fica no `localStorage` porque a impressora e
 * do aparelho, nao da filial: o caixa com termica imprime, o tablet do garcom
 * nao. Mora fora do .tsx pela regra de recarga rapida (react-refresh).
 *
 * O padrao e IMPRIMIR (SP: o DANFE NFC-e acompanha a venda; o cliente pode
 * pedir so pelo celular). A nota em CONTINGENCIA imprime sempre, mesmo com o
 * automatico desligado.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

const AUTO_PRINT_KEY = "mawall.nfce.autoPrint";
const PRINTED_PREFIX = "mawall.nfce.printed.";
/** Notas lembradas por aparelho; as mais velhas saem primeiro. */
const PRINTED_MAX = 300;
const PRINTED_INDEX_KEY = "mawall.nfce.printedIndex";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function autoPrintEnabled(): boolean {
  try {
    return storage()?.getItem(AUTO_PRINT_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setAutoPrintEnabled(enabled: boolean) {
  try {
    storage()?.setItem(AUTO_PRINT_KEY, enabled ? "on" : "off");
  } catch {
    /* sem storage, o padrao (imprimir) vale */
  }
}

export function alreadyPrintedHere(documentId: string): boolean {
  try {
    return storage()?.getItem(`${PRINTED_PREFIX}${documentId}`) === "1";
  } catch {
    return false;
  }
}

/** Marks paper confirmed by the operator/transport, never a preview opening. */
export function rememberPrinted(documentId: string) {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(`${PRINTED_PREFIX}${documentId}`, "1");
    const index = (store.getItem(PRINTED_INDEX_KEY) ?? "")
      .split(",")
      .filter(Boolean)
      .filter((id) => id !== documentId);
    index.push(documentId);
    while (index.length > PRINTED_MAX) {
      const oldest = index.shift();
      if (oldest) store.removeItem(`${PRINTED_PREFIX}${oldest}`);
    }
    store.setItem(PRINTED_INDEX_KEY, index.join(","));
  } catch {
    /* storage cheio: na pior hipotese a previa abre de novo */
  }
}

/** Provider documents are opened only on the configured Focus HTTPS hosts. */
export function originalDanfeUrl(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      ["api.focusnfe.com.br", "homologacao.focusnfe.com.br"].includes(
        url.hostname,
      )
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** So digitos, como o servidor guarda (CNPJ alfanumerico vem em maiuscula). */
export function normalizeTaxId(raw: string): string {
  return raw.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
}

/** CPF (11) ou CNPJ (14) com digitos verificadores certos. */
export function isValidTaxId(raw: string): boolean {
  const value = normalizeTaxId(raw);
  if (/^[0-9]{11}$/.test(value)) return validCpf(value);
  if (/^[0-9A-Z]{12}[0-9]{2}$/.test(value)) return validCnpj(value);
  return false;
}

function validCpf(cpf: string): boolean {
  if (/^(\d)\1{10}$/.test(cpf)) return false;
  const digit = (length: number) => {
    let sum = 0;
    for (let index = 0; index < length; index += 1) {
      sum += Number(cpf[index]) * (length + 1 - index);
    }
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  return digit(9) === Number(cpf[9]) && digit(10) === Number(cpf[10]);
}

function validCnpj(cnpj: string): boolean {
  if (/^(\d)\1{13}$/.test(cnpj)) return false;
  const value = (char: string) => char.charCodeAt(0) - 48;
  const digit = (length: number) => {
    const weights =
      length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce(
      (total, weight, index) => total + value(cnpj[index]) * weight,
      0,
    );
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(cnpj[12]) && digit(13) === Number(cnpj[13]);
}

/** O texto que vai para o WhatsApp do cliente com o link da nota. */
export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

const WATCHED_KEY = "mawall.nfce.watchedBills";
/** Uma conta fechada e acompanhada por ate 3 minutos. */
export const WATCH_WINDOW_MS = 3 * 60_000;
const WATCHED_MAX = 30;

export type WatchedBill = { billId: string; at: number };

/** As contas fechadas neste aparelho que ainda esperam a nota. */
export function readWatchedBills(now = Date.now()): WatchedBill[] {
  try {
    const raw = JSON.parse(storage()?.getItem(WATCHED_KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (entry): entry is WatchedBill =>
          Boolean(entry) &&
          typeof (entry as WatchedBill).billId === "string" &&
          typeof (entry as WatchedBill).at === "number",
      )
      .filter((entry) => now - entry.at < WATCH_WINDOW_MS);
  } catch {
    return [];
  }
}

function writeWatchedBills(entries: WatchedBill[]) {
  try {
    storage()?.setItem(
      WATCHED_KEY,
      JSON.stringify(entries.slice(-WATCHED_MAX)),
    );
  } catch {
    /* sem storage: o quadro da conta ainda imprime */
  }
}

export function watchBill(billId: string, now = Date.now()) {
  const entries = readWatchedBills(now).filter(
    (entry) => entry.billId !== billId,
  );
  entries.push({ billId, at: now });
  writeWatchedBills(entries);
}

export function forgetWatchedBill(billId: string) {
  writeWatchedBills(
    readWatchedBills().filter((entry) => entry.billId !== billId),
  );
}
