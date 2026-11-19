import { useEffect, useRef, type RefObject } from "react";

/*
 * CTRL K (Cmd K no Mac) abre a busca universal do Cardapio novo. O AppShell
 * tambem e dono desse atalho (paleta global, ouvinte de bolha na janela): a
 * tela escuta na CAPTURA da janela e para a propagacao so quando e dela.
 * A secao guardada pelo painel continua montada com `inert`: ai o atalho nao
 * e desta tela e segue para o shell (mesmo cuidado de SalonView.tsx).
 * Comentario sem acento (catraca de i18n).
 */
export function isPaletteKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">): boolean {
  return (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k";
}

/** A dica da tecla no botao: Cmd no Mac, Ctrl no resto. */
export function isMacPlatform(nav: { platform?: string; userAgent?: string } | undefined): boolean {
  const text = `${nav?.platform ?? ""} ${nav?.userAgent ?? ""}`;
  return /Mac|iPhone|iPad/i.test(text);
}

export function useCommandKeys(rootRef: RefObject<HTMLElement | null>, onToggle: () => void) {
  const latest = useRef(onToggle);
  latest.current = onToggle;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!isPaletteKey(event)) return;
      const root = rootRef.current;
      if (!root || !root.isConnected || root.closest("[inert]")) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      latest.current();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [rootRef]);
}
