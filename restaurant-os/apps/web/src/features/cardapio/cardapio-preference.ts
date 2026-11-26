/*
 * A PORTA DA TELA NOVA DO CARDAPIO e uma preferencia LOCAL deste aparelho
 * (nao por usuario, aceitavel nesta fase). A tela de antes continua sendo o
 * padrao: so "novo" abre a tela nova. Sem React aqui: o painel le isto pelo
 * `use-cardapio-experience.ts`.
 * Comentario sem acento (catraca de i18n).
 */

export type CardapioExperience = "novo" | "antigo";

export const CARDAPIO_EXPERIENCE_KEY = "mawall.cardapio.experience";

const listeners = new Set<() => void>();
let memory: CardapioExperience | null = null;

export function readCardapioExperience(): CardapioExperience {
  try {
    const stored = window.localStorage.getItem(CARDAPIO_EXPERIENCE_KEY);
    if (stored === "novo" || stored === "antigo") return stored;
  } catch {
    // armazenamento bloqueado: vale a escolha desta aba
  }
  return memory ?? "antigo";
}

export function setCardapioExperience(next: CardapioExperience): void {
  memory = next;
  try {
    window.localStorage.setItem(CARDAPIO_EXPERIENCE_KEY, next);
  } catch {
    // armazenamento bloqueado: a escolha vale ate recarregar
  }
  for (const listener of [...listeners]) listener();
}

export function subscribeCardapioExperience(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === CARDAPIO_EXPERIENCE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
