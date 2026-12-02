import { useEffect, useRef, type RefObject } from "react";

/*
 * Ctrl Z (Cmd Z no Mac) desfaz a ultima mudanca, fora de campo de texto. A
 * secao guardada pelo painel continua montada com `inert`: ai a tecla nao e
 * desta tela. Dentro de um campo vale o desfazer do proprio campo.
 * Na casa do Cardapio (Prato, conceito 4.0 "Desfazer") a tecla vale tambem
 * com o produto aberto: o produto cobre o palco, mas e a mesma tela e o
 * mesmo historico. Quem bloqueia e o lote em andamento (`blocked`) e o modal
 * aberto (`modalOpen`, conferido aqui).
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

/** Algum dialogo modal aberto (reajuste, paleta, aviso da casa): a tecla nao desfaz por tras dele. */
export function modalOpen(doc: Pick<Document, "querySelector">): boolean {
  return Boolean(doc.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]'));
}

/**
 * @param blocked a tela diz que agora nao: lote em andamento (o botao
 *   Desfazer ja fica apagado com ele). O produto aberto NAO entra aqui: a
 *   casa desfaz com ele aberto; o modal (paleta, aviso da casa) ja e
 *   conferido por `modalOpen`.
 */
export function useUndoKey(rootRef: RefObject<HTMLElement | null>, onUndo: () => void, blocked = false) {
  const latest = useRef(onUndo);
  latest.current = onUndo;
  const blockedRef = useRef(blocked);
  blockedRef.current = blocked;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isUndoKey(event) || isTypingTarget(event.target)) return;
      const root = rootRef.current;
      if (!root || root.closest("[inert]")) return;
      if (blockedRef.current || modalOpen(document)) return;
      event.preventDefault();
      latest.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [rootRef]);
}
