import { useEffect, useRef, type RefObject } from "react";
import { useDialogExitSurface } from "./dialog-presence-context";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

let bodyScrollLocks = 0;
let bodyOverflowBeforeLock = "";
let bodyOverscrollBeforeLock = "";
let bodyPaddingRightBeforeLock = "";
const activeDialogs: HTMLElement[] = [];
const dialogRestoreTargets = new WeakMap<HTMLElement, HTMLElement | null>();

/**
 * Lock composavel usado por dialogs, command palette e navegacao movel.
 * Somente o primeiro consumidor captura o estilo original e somente o ultimo
 * o restaura, evitando que fechar uma camada libere o scroll de outra.
 */
export function acquireBodyScrollLock() {
  if (bodyScrollLocks === 0) {
    bodyOverflowBeforeLock = document.body.style.overflow;
    bodyOverscrollBeforeLock = document.body.style.overscrollBehavior;
    bodyPaddingRightBeforeLock = document.body.style.paddingRight;
    /*
     * A COMPENSACAO DE BARRA SO VALE ONDE A BARRA SOME AO TRAVAR.
     *
     * `styles.css` reserva a calha permanentemente (`html { scrollbar-gutter:
     * stable }`). Com a calha reservada, travar o scroll NAO devolve pixel
     * nenhum — e somar `padding-right` aqui virava justamente o deslocamento
     * que esta linha existe para impedir: o `main` encolhia 12px toda vez que
     * alguem abria o flyout de navegacao, medido em 6 viewports.
     *
     * O calculo `innerWidth - clientWidth` nao distingue os dois mundos: com
     * calha estavel ele devolve a largura da calha mesmo sem barra nenhuma. Por
     * isso a pergunta certa e sobre a CALHA, e nao sobre a diferenca de
     * largura. Se um dia alguem tirar `scrollbar-gutter` do CSS, a compensacao
     * volta sozinha — que e o comportamento correto naquele mundo.
     */
    const calhaReservada = getComputedStyle(
      document.documentElement,
    ).scrollbarGutter.includes("stable");
    const scrollbarWidth = calhaReservada
      ? 0
      : Math.max(0, window.innerWidth - document.documentElement.clientWidth);
    if (scrollbarWidth > 0) {
      const currentPaddingRight =
        Number.parseFloat(getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${currentPaddingRight + scrollbarWidth}px`;
    }
    document.body.style.overflow = "hidden";
    document.body.style.overscrollBehavior = "none";
    /*
     * O DOCUMENTO PASSA A DIZER QUE TEM CAMADA ABERTA.
     *
     * O botao flutuante da Sinapse mora no AppShell e so sabia dos overlays
     * do PROPRIO shell (`backgroundBlocked`: paleta, central, flyout, ajuda).
     * Toda superficie portalada para o `<body>` — operacao de mesa, caixa,
     * inventario, documentos — ficava invisivel para ele, e o botao seguia
     * pintado por cima da area de trabalho. O `inert`/`aria-hidden` que ele ja
     * tinha resolvia teclado e leitor de tela, mas nao o pixel.
     *
     * A contagem de camadas ja existe aqui e ja e composavel. Publicar isso no
     * elemento raiz deixa QUALQUER camada — presente ou futura — recolher o
     * botao sem precisar avisar o shell.
     */
    document.documentElement.dataset.overlayOpen = "true";
  }
  bodyScrollLocks += 1;
  let released = false;

  return () => {
    if (released) return;
    released = true;
    bodyScrollLocks = Math.max(0, bodyScrollLocks - 1);
    if (bodyScrollLocks === 0) {
      document.body.style.overflow = bodyOverflowBeforeLock;
      document.body.style.overscrollBehavior = bodyOverscrollBeforeLock;
      document.body.style.paddingRight = bodyPaddingRightBeforeLock;
      delete document.documentElement.dataset.overlayOpen;
    }
  };
}

/**
 * Um `<details>` fechado NAO some do layout como `display:none`: o Chromium
 * guarda o conteudo em `::details-content` com `content-visibility:hidden`, que
 * preserva a GEOMETRIA (`getClientRects()` devolve um retangulo, `click()`
 * ainda dispara) mas RECUSA foco. Filtrar so por retangulo coloca botoes
 * infocaveis na armadilha de Tab: `focus()` vira no-op silencioso e o operador
 * aperta Tab dentro do dialogo para cair no `<body>`.
 */
function isInsideCollapsedDetails(element: HTMLElement): boolean {
  const collapsed = element.closest("details:not([open])");
  if (!collapsed) return false;
  // O proprio <summary> continua focavel — ele e o gatilho que reabre o painel.
  return !collapsed.querySelector(":scope > summary")?.contains(element);
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter(
    (element) =>
      !element.closest("[hidden], [inert], [aria-hidden='true']") &&
      !isInsideCollapsedDetails(element) &&
      element.getClientRects().length > 0,
  );
}

/**
 * Ciclo de acessibilidade compartilhado por dialogs especializados (drawer e
 * bottom sheet) que precisam preservar sua geometria propria.
 */
export function useDialogLifecycle<T extends HTMLElement>(
  dialogRef: RefObject<T | null>,
  onClose: () => void,
  active = true,
  exiting = false,
) {
  const closing = useDialogExitSurface(dialogRef, exiting);
  active = active && !closing;
  const onCloseRef = useRef(onClose);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const restoreFallbackRef = useRef<HTMLElement | null>(null);
  const wasActiveRef = useRef(false);
  onCloseRef.current = onClose;

  // Capture the launcher during render, before React commits any `autoFocus`
  // inside the dialog. Capturing it in the passive effect is too late: by then
  // the browser may already have moved focus to the first form field.
  if (active && !wasActiveRef.current) {
    // `document.activeElement` cai no `<body>` sempre que nada esta focado (por
    // exemplo: o gatilho recusou foco, ou o painel que continha o ultimo
    // elemento focado acabou de ser desmontado). Guardar o `<body>` como se
    // fosse o lancador e o que faz o retorno "funcionar" sem levar ninguem a
    // lugar nenhum: `body.focus()` e no-op. Tratamos isso como AUSENCIA de
    // lancador para que a cadeia de fallback assuma.
    const activeElement =
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body
        ? document.activeElement
        : null;
    restoreFocusRef.current = activeElement;
    const containingDialog = activeElement
      ? [...activeDialogs]
          .reverse()
          .find((candidate) => candidate.contains(activeElement))
      : null;
    restoreFallbackRef.current = containingDialog
      ? (dialogRestoreTargets.get(containingDialog) ?? null)
      : null;
  }
  wasActiveRef.current = active;

  useEffect(() => {
    if (!active) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previouslyFocused = restoreFocusRef.current;
    const fallbackFocus = restoreFallbackRef.current;
    activeDialogs.push(dialog);
    dialogRestoreTargets.set(
      dialog,
      previouslyFocused?.isConnected ? previouslyFocused : fallbackFocus,
    );
    const isTopmost = () => activeDialogs[activeDialogs.length - 1] === dialog;
    const unlockBodyScroll = acquireBodyScrollLock();
    const focusDialog = () => {
      if (!dialog.isConnected || !isTopmost() || dialog.closest("[inert]") ||
        dialog.contains(document.activeElement)) return;
      const preferredTarget = dialog.querySelector<HTMLElement>(
        "[autofocus], [data-autofocus]",
      );
      (preferredTarget ?? getFocusableElements(dialog)[0] ?? dialog).focus({
        preventScroll: true,
      });
    };
    let focusFrame = window.requestAnimationFrame(focusDialog);
    // Refetch can mount a dialog below inert ancestors. Its initial focus is
    // then refused; retry only when those authorities allow interaction again.
    const observer = new MutationObserver(() => {
      if (dialog.closest("[inert]")) return;
      window.cancelAnimationFrame(focusFrame);
      focusFrame = window.requestAnimationFrame(focusDialog);
    });
    for (let ancestor: HTMLElement | null = dialog; ancestor; ancestor = ancestor.parentElement) {
      observer.observe(ancestor, { attributes: true, attributeFilter: ["inert"] });
    }

    const onKey = (event: KeyboardEvent) => {
      if (!isTopmost()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        // Keep a nested portal (for example, document preview over the table
        // operation) from also closing an older dialog listening on `window`.
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab") return;
      const focusable = getFocusableElements(dialog);
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeElement = document.activeElement;
      if (!dialog.contains(activeElement)) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      } else if (event.shiftKey && activeElement === first) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && activeElement === last) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!isTopmost() || dialog.contains(event.target as Node)) return;
      (getFocusableElements(dialog)[0] ?? dialog).focus({
        preventScroll: true,
      });
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);

    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      const dialogIndex = activeDialogs.lastIndexOf(dialog);
      if (dialogIndex >= 0) activeDialogs.splice(dialogIndex, 1);
      dialogRestoreTargets.delete(dialog);
      unlockBodyScroll();
      // `focus()` nao avisa quando falha: se o alvo estiver num trecho que o
      // navegador se recusa a focar (details fechado, `inert`, `hidden`) a
      // chamada simplesmente nao faz nada e o foco fica onde a remocao do
      // dialogo o deixou — no `<body>`. Por isso cada tentativa e CONFERIDA, e
      // a ultima instancia e o dialogo que continua aberto por baixo: fechar a
      // previa de um documento nunca pode custar o lugar de quem esta com a
      // conta na mao.
      const landed = (candidate: HTMLElement | null) =>
        Boolean(candidate?.contains(document.activeElement));
      if (previouslyFocused?.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
      if (!landed(previouslyFocused) && fallbackFocus?.isConnected) {
        fallbackFocus.focus({ preventScroll: true });
      }
      if (!landed(previouslyFocused) && !landed(fallbackFocus)) {
        activeDialogs[activeDialogs.length - 1]?.focus({ preventScroll: true });
      }
    };
  }, [active, dialogRef]);
}
