import { useEffect, useRef, type RefObject } from "react";
import { swallowed } from "../ui/nudge";
import { eventTime, markGesture } from "./gesture-time";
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

/** Onde estava o "Adicionar" (sem a escala do :active) e quando ele adicionou. */
export type AddGuard = { rect: { left: number; top: number; right: number; bottom: number } | null; at: number };

/** A janela depois de ADICIONAR (ver `ADD_GUARD_MS` no hook) e a folga em volta do lugar. */
export const ADD_GUARD_MS = 750;
/** Dois Ctrl+Enter a menos disto (hora de evento) nunca fazem duas coisas. */
const SUBMIT_AFTER_MOD_ENTER_MS = 400;
const ADD_GUARD_SLACK = 24;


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
  /** `stamp`: a hora do EVENTO da tecla (a janela conta por ela, nunca pela do handler). */
  onSubmit: (stamp: number) => void;
  /** O "Adicionar" recem-tocado: onde estava e quando (o 2o toque nao vale). */
  addGuard?: () => AddGuard | null;
  /** Comanda viva: F2 abre o "para quem" (o passo 1 da Entrega e da Mesa). */
  onClient?: () => void;
}) {
  const latest = useRef(input);
  latest.current = input;
  useEffect(() => {
    // O ultimo Ctrl+Enter TRATADO (adicionou, lancou ou so acendeu o que
    // faltava), na hora do evento: a janela vale para qualquer um deles.
    let lastModEnter = Number.NEGATIVE_INFINITY;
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
        // Dois Ctrl+Enter FISICOS a menos de 400 ms nunca fazem duas coisas
        // (adicionar e lancar), por mais lenta que esteja a maquina: a hora e
        // a do evento e a regra nao depende do estado ja ter assentado (o Q3
        // mediu o 2o lancando com a CPU 6x). Engolido: o sinal da casa.
        const stamp = eventTime(event);
        if (stamp - lastModEnter < SUBMIT_AFTER_MOD_ENTER_MS) {
          swallowed(document.querySelector(".np-modal .np-primary"));
          return;
        }
        lastModEnter = stamp;
        if (current.building && current.bridge.current?.confirmBuild) current.bridge.current.confirmBuild();
        else current.onSubmit(stamp);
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
      if (event.key === "F2" && !mod && !event.altKey && current.onClient) {
        stop();
        current.onClient();
        return;
      }
      // Comanda viva: com o foco na comanda (`.npk`) a montagem aberta ao lado
      // nao recebe os digitos nem o PgUp/PgDn (a gaveta antiga era inerte).
      const onComanda = Boolean(current.building && target?.closest(".npk"));
      // As linhas da Comanda viva (`.npk-lines`) rolam sozinhas: ali o PgUp/PgDn
      // e delas. Abaixo de 1280 px (Sacola) fica como sempre: pagina o cardapio.
      if (!typing && (event.key === "PageDown" || event.key === "PageUp") && !target?.closest(".npk-lines") && !onComanda) {
        stop();
        current.bridge.current?.page?.(event.key === "PageDown" ? 1 : -1);
        return;
      }
      if (current.building && !onComanda && !typing && !mod && !event.altKey && /^[1-9]$/.test(event.key)) {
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
    // Depois de ADICIONAR, por 750 ms (no relogio do evento): o botao
    // principal INTEIRO e o lugar do "Adicionar" com 24 px de folga (o 2o toque
    // escorrega; o :active encolhe o botao) nao aceitam ponteiro (C9).
    const guarded = (event: MouseEvent) => {
      const guard = latest.current.addGuard?.();
      const dialog = latest.current.dialogRef.current;
      const target = event.target as Element | null;
      if (!guard || !dialog || !target || !dialog.contains(target)) return null;
      const stamp = eventTime(event);
      // Sem limite inferior (C18): o evento tratado depois de armar a guarda
      // com hora ANTERIOR a ela e justamente o 2o toque que estava na fila
      // enquanto a thread travava (o 1o handler rodou atrasado).
      if (stamp - guard.at >= ADD_GUARD_MS) return null;
      if (target.closest(".np-primary")) return target;
      const rect = guard.rect;
      if (!rect) return null;
      const { clientX: x, clientY: y } = event;
      const slack = ADD_GUARD_SLACK;
      if (x < rect.left - slack || x > rect.right + slack || y < rect.top - slack || y > rect.bottom + slack) return null;
      return target;
    };
    const swallow = (event: MouseEvent, target: Element) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.type === "click") swallowed(target.closest("button, [role='button'], a, input") ?? target);
    };
    const onPointer = (event: PointerEvent) => {
      pointerAt = eventTime(event);
      latest.current.dialogRef.current?.removeAttribute("data-kbd");
      // C8: o pointerdown/mousedown engolido nao troca o foco (o foco fica
      // onde o hook pos: a busca). Sem isto o Enter seguinte lancava o pedido.
      const target = guarded(event);
      if (target) swallow(event, target);
    };
    const onMouseDown = (event: MouseEvent) => {
      const target = guarded(event);
      if (target) swallow(event, target);
    };
    const onClickGuard = (event: MouseEvent) => {
      // `detail` 0 (leitor de tela, Enter) nunca e o 2o toque: passa.
      if (event.detail === 0 || eventTime(event) - pointerAt > 1_000) return;
      const target = guarded(event);
      if (target) swallow(event, target);
    };
    // Enter SEGURADO (auto-repeat) nunca abre, escolhe, adiciona nem lanca:
    // so a 1a descida vale ("2 x-burger" + Enter segurado poria 2 em 2). Na
    // fase de captura, antes de qualquer handler e da ativacao nativa do
    // botao; a quebra de linha numa caixa de texto continua (digitar).
    const onRepeat = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !event.repeat) return;
      // Com o modal aberto e nao inerte, venha de onde vier (inclusive do
      // `body`: o foco cai la por 2 quadros quando a busca abre a montagem, C2).
      const dialog = latest.current.dialogRef.current;
      const target = event.target as HTMLElement | null;
      if (!dialog || !dialog.isConnected || dialog.closest("[inert]")) return;
      if (target?.closest?.("textarea, [contenteditable='true']")) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // A hora de todo gesto, antes de qualquer handler (ver gesture-time).
    const onMark = (event: Event) => markGesture(event);
    for (const type of ["pointerdown", "mousedown", "click", "keydown"]) document.addEventListener(type, onMark, true);
    document.addEventListener("keydown", onRepeat, true);
    document.addEventListener("click", onClickGuard, true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer, true);
    document.addEventListener("mousedown", onMouseDown, true);
    return () => {
      for (const type of ["pointerdown", "mousedown", "click", "keydown"]) document.removeEventListener(type, onMark, true);
      document.removeEventListener("keydown", onRepeat, true);
      document.removeEventListener("click", onClickGuard, true);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer, true);
      document.removeEventListener("mousedown", onMouseDown, true);
    };
  }, []);
}
