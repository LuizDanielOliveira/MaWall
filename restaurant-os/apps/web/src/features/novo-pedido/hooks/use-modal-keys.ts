import { useEffect, useRef, type RefObject } from "react";
import { nudge } from "../ui/nudge";
import { CHANNELS, type Channel } from "../model/draft";

/*
 * O TECLADO DO MODAL.
 *
 * Escuta o `document` (antes do `window`, onde o AppShell abre a paleta com
 * "/" e Ctrl/Cmd+K): com o modal por cima, essas teclas sao DELE e param
 * aqui (`stopPropagation`). Alt+1..4 troca o canal pelo `code` da tecla (no
 * Mac a Option muda o caractere, nao o codigo). Ctrl/Cmd+Enter cria (ou
 * adiciona o item em montagem). PgUp/PgDn paginam. 1-9 escolhem na montagem.
 *
 * O Esc em camadas nao mora aqui: e o `onClose` do `useDialogLifecycle`.
 * Comentario sem acento (catraca de i18n).
 */

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock"]);

export type KeyBridge = {
  confirmBuild?: () => void;
  digit?: (n: number) => void;
  page?: (dir: 1 | -1) => void;
};

export function useModalKeys(input: {
  dialogRef: RefObject<HTMLElement | null>;
  bridge: RefObject<KeyBridge>;
  building: boolean;
  view: "menu" | "build" | "conferir" | "ajustes";
  onSearch: () => void;
  onChannel: (channel: Channel) => void;
  onSubmit: () => void;
  /** O retangulo do "Adicionar" recem-tocado (o 2o toque ali nao vale). */
  addGuardRect?: () => DOMRect | null;
}) {
  const latest = useRef(input);
  latest.current = input;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const current = latest.current;
      const dialog = current.dialogRef.current;
      if (!dialog || !dialog.isConnected || dialog.closest("[inert]")) return;
      // So o dialogo de cima: outro modal aberto por cima (ou fora) manda.
      const active = document.activeElement;
      if (active && active !== document.body && !dialog.contains(active)) return;
      // Modo teclado: as dicas de tecla (1-9, /, Alt+1..4) so aparecem depois
      // de uma tecla de verdade, e somem no primeiro toque ou clique.
      if (!MODIFIER_KEYS.has(event.key)) dialog.setAttribute("data-kbd", "");
      const target = event.target as HTMLElement | null;
      const typing = Boolean(target?.closest("input, textarea, select, [contenteditable='true']"));
      const mod = event.ctrlKey || event.metaKey;
      const stop = () => {
        event.preventDefault();
        event.stopPropagation();
      };

      if (event.altKey && !mod) {
        const digit = /^Digit([1-4])$/.exec(event.code)?.[1];
        if (digit) {
          stop();
          current.onChannel(CHANNELS[Number(digit) - 1]);
          return;
        }
      }
      if (mod && event.key === "Enter") {
        stop();
        // Ctrl+Enter segurado: so a 1a vale (a montagem fecha e o envio nao vem junto).
        if (event.repeat) return;
        if (current.building && current.bridge.current?.confirmBuild) current.bridge.current.confirmBuild();
        else current.onSubmit();
        return;
      }
      if (event.key === "/" && target instanceof HTMLInputElement && target.id === "np-search") {
        stop();
        target.select();
        return;
      }
      if ((!typing && event.key === "/") || (mod && (event.key === "k" || event.key === "K"))) {
        stop();
        current.onSearch();
        return;
      }
      if (!typing && (event.key === "PageDown" || event.key === "PageUp")) {
        stop();
        current.bridge.current?.page?.(event.key === "PageDown" ? 1 : -1);
        return;
      }
      if (current.building && !typing && !mod && !event.altKey && /^[1-9]$/.test(event.key)) {
        stop();
        current.bridge.current?.digit?.(Number(event.key));
        return;
      }
      if (
        current.building &&
        event.key === "Enter" &&
        !typing &&
        !(target && target.closest("button, a, [role='button']"))
      ) {
        stop();
        current.bridge.current?.confirmBuild?.();
      }
    };
    // O ultimo toque de ponteiro: so o clique que veio dele cai na guarda do
    // "Adicionar" (teclado e leitor de tela, `detail` 0 sem ponteiro, passam:
    // sao gesto deliberado, nunca o 2o toque de um toque duplo).
    let pointerAt = Number.NEGATIVE_INFINITY;
    const onPointer = () => {
      pointerAt = performance.now();
      latest.current.dialogRef.current?.removeAttribute("data-kbd");
    };
    const onClickGuard = (event: MouseEvent) => {
      const rect = latest.current.addGuardRect?.();
      const dialog = latest.current.dialogRef.current;
      const target = event.target as Element | null;
      if (!rect || !dialog || !target || !dialog.contains(target)) return;
      // `detail` 0 (leitor de tela, Enter) nunca e o 2o toque: passa.
      if (event.detail === 0 || performance.now() - pointerAt > 1_000) return;
      const { clientX: x, clientY: y } = event;
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return;
      event.preventDefault();
      event.stopPropagation();
      nudge(target.closest("button, [role='button'], a, input") ?? target);
    };
    // Enter SEGURADO (auto-repeat) nunca abre, escolhe, adiciona nem lanca:
    // so a 1a descida vale ("2 x-burger" + Enter segurado poria 2 em 2). Na
    // fase de captura, antes de qualquer handler e da ativacao nativa do
    // botao; a quebra de linha numa caixa de texto continua (digitar).
    const onRepeat = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !event.repeat) return;
      const dialog = latest.current.dialogRef.current;
      const target = event.target as HTMLElement | null;
      if (!dialog || !target || !dialog.contains(target) || target.closest("textarea, [contenteditable='true']")) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("keydown", onRepeat, true);
    document.addEventListener("click", onClickGuard, true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer, true);
    return () => {
      document.removeEventListener("keydown", onRepeat, true);
      document.removeEventListener("click", onClickGuard, true);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer, true);
    };
  }, []);
}
