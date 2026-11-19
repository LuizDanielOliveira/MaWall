import { useEffect, useRef, type RefObject } from "react";

/*
 * Ctrl Z (Cmd Z no Mac) desfaz a ultima mudanca, fora de campo de texto. A
 * secao guardada pelo painel continua montada com `inert`: ai a tecla nao e
 * desta tela.
 * Comentario sem acento (catraca de i18n).
 */
export function isUndoKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">): boolean {
  return (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z";
}

export function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as Element | null;
  if (!element || typeof element.closest !== "function") return false;
  return Boolean(element.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']"));
}

export function useUndoKey(rootRef: RefObject<HTMLElement | null>, onUndo: () => void) {
  const latest = useRef(onUndo);
  latest.current = onUndo;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isUndoKey(event) || isTypingTarget(event.target)) return;
      const root = rootRef.current;
      if (!root || root.closest("[inert]")) return;
      event.preventDefault();
      latest.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [rootRef]);
}
