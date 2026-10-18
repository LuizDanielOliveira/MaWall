import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

/*
 * AS PECAS DE DOM QUE A LOJA PUBLICA E O KIT DIVIDEM.
 *
 * Sairam de `storefront/StorefrontShell.tsx` e `storefront/StorefrontDrawer.tsx`
 * sem mudar uma linha de comportamento (movimento puro, provado pelos testes da
 * Loja publica e pelo caso settings-storefront do gate de navegador): a Loja
 * publica importa daqui, e as abas novas tambem.
 */

/** Celular: abaixo de 768 px os paineis e a previa viram folha cheia. */
export const KIT_MOBILE_QUERY = "(max-width: 767px)";

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia(query).matches
      : false,
  );
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const list = window.matchMedia(query);
    const sync = () => setMatches(list.matches);
    sync();
    list.addEventListener("change", sync);
    return () => list.removeEventListener("change", sync);
  }, [query]);
  return matches;
}

/** Preview placement follows the actual settings canvas, including a resized
 * sidebar or embedded browser; a desktop viewport alone does not guarantee room. */
export function usePreviewDock(
  host: RefObject<HTMLElement | null>,
  enabled: boolean,
): boolean {
  const [docked, setDocked] = useState(true);
  useLayoutEffect(() => {
    if (!enabled || !host.current) return;
    const node = host.current.closest<HTMLElement>(".set-body") ?? host.current;
    const measure = () => {
      const width = node.getBoundingClientRect().width || window.innerWidth;
      const rem = parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
      setDocked(width > 87 * rem);
    };
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [enabled, host]);
  return docked;
}

/**
 * A ALTURA QUE A ABA TEM — e so ela (sem rolagem pelo desenho).
 *
 * O quadro divide a altura que existe (`minmax(0, 1fr)`) em vez de crescer, e
 * para isso a casca precisa de uma altura de verdade: do topo da pagina de
 * Configuracoes ate o fim da janela visivel. O topo do app pode ganhar faixa
 * (aviso de conexao, banner) e o teclado do celular encolhe a janela visivel;
 * por isso a medida acompanha o `visualViewport` e a barra do topo. Abaixo do
 * piso da folha a PAGINA rola — reflow, nunca corte. `variable` e o nome da
 * propriedade gravada em `.set-page` (`--sfx-height` na Loja publica).
 */
export function useShellHeight(
  host: RefObject<HTMLElement | null>,
  variable: string,
) {
  useLayoutEffect(() => {
    const settings = host.current?.closest<HTMLElement>(".set-page");
    if (!settings) return;
    const measure = () => {
      const visible = window.visualViewport;
      const bottom =
        (visible?.height ?? window.innerHeight) + (visible?.offsetTop ?? 0);
      const top = settings.getBoundingClientRect().top + window.scrollY;
      const gutter = window.innerWidth < 768 ? 0 : 16;
      settings.style.setProperty(
        variable,
        `${Math.max(0, Math.round(bottom - top - gutter))}px`,
      );
    };
    measure();
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    const topbar = document.querySelector(".app-topbar");
    if (topbar && observer) observer.observe(topbar);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      settings.style.removeProperty(variable);
    };
  }, [host, variable]);
}

export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(",");

/** O que recebe Tab dentro de um dialogo (visivel, fora de `hidden`/`inert`). */
export function focusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (element) =>
      !element.closest("[hidden], [inert]") &&
      element.getClientRects().length > 0,
  );
}

/**
 * Tab preso no dialogo: do ultimo volta ao primeiro e vice-versa. Devolve
 * `true` quando cuidou do evento.
 */
export function trapTab(
  event: { key: string; shiftKey: boolean; preventDefault: () => void },
  container: HTMLElement | null,
): boolean {
  if (event.key !== "Tab" || !container) return false;
  const list = focusables(container);
  if (!list.length) return false;
  const first = list[0];
  const last = list[list.length - 1];
  const active = document.activeElement;
  /*
   * O foco pode estar num elemento que NAO esta na lista: o titulo da gaveta
   * (`tabIndex={-1}`, e para la que o foco vai ao abrir). Dali, Shift+Tab
   * saia do dialogo para o quadro atras dele (verificacao de 11/10/2026,
   * minor 3). Fora da lista, Tab vai ao primeiro e Shift+Tab ao ultimo —
   * sempre dentro. (A gaveta da Loja publica tem o seu proprio laco de Tab,
   * com o mesmo furo; ela nao usa esta funcao e nao mudou aqui.)
   */
  const inList = active instanceof HTMLElement && list.includes(active);
  if (event.shiftKey && (active === first || !inList)) {
    event.preventDefault();
    last.focus();
    return true;
  }
  if (!event.shiftKey && (active === last || !inList)) {
    event.preventDefault();
    first.focus();
    return true;
  }
  return false;
}
