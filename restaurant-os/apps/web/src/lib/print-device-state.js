/** Shared device preference and identity; no feed planning or status UI. */
export const AUTO_PRINT_ENABLED_KEY = "mawall.orders.channel-auto-print";

/** Identidade OPACA e estavel deste aparelho, so para agrupar batimentos. */
export const PRINT_FEED_DEVICE_KEY = "mawall.print-feed.device";

/** Formato aceito pelo servidor (ela vira parte da chave do registro). */
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

function randomDeviceId() {
  const cryptoRef = globalThis.crypto;
  if (cryptoRef && typeof cryptoRef.randomUUID === "function") {
    return `dev-${cryptoRef.randomUUID().replace(/-/g, "").slice(0, 24)}`;
  }
  return `dev-${Math.random().toString(36).slice(2, 14)}${Date.now().toString(36)}`;
}

/**
 * Identidade deste aparelho, criada uma vez e reaproveitada. Nao carrega dado
 * de gente nem de sessao: dois usuarios no mesmo computador sao o MESMO
 * aparelho para efeito de impressora, que e exatamente o que interessa.
 *
 * Sem storage (aba anonima que bloqueia, SSR) devolve uma identidade efemera
 * em vez de falhar: um batimento com id novo a cada carga ainda prova que tem
 * navegador vivo, que e a pergunta.
 */
export function readPrintFeedDeviceId(storage) {
  try {
    const stored = storage?.getItem(PRINT_FEED_DEVICE_KEY);
    if (typeof stored === "string" && DEVICE_ID_PATTERN.test(stored)) {
      return stored;
    }
    const created = randomDeviceId();
    storage?.setItem(PRINT_FEED_DEVICE_KEY, created);
    return created;
  } catch {
    return randomDeviceId();
  }
}
