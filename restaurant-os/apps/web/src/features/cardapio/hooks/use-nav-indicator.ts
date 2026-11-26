import { useLayoutEffect, useRef, type RefObject } from "react";

/*
 * O INDICADOR DO TOPO: um elemento absoluto que desliza (`translateX`) e
 * muda de largura ate o lugar ativo, na mola da casa (a transicao mora no
 * CSS). Mede de novo quando a janela muda e quando as fontes chegam.
 * Comentario sem acento (catraca de i18n).
 */
export function useNavIndicator(navRef: RefObject<HTMLElement | null>, activeKey: string) {
  const indicatorRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    const indicator = indicatorRef.current;
    if (!nav || !indicator) return;
    const place = () => {
      const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
      if (!active) return;
      indicator.style.width = `${active.offsetWidth}px`;
      indicator.style.transform = `translateX(${active.offsetLeft}px)`;
      // Se a barra ainda rola para o lado, o lugar aberto nunca fica escondido.
      if (nav.scrollWidth > nav.clientWidth) active.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    };
    place();
    window.addEventListener("resize", place);
    let alive = true;
    void document.fonts?.ready.then(() => {
      if (alive) place();
    });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(nav);
    return () => {
      alive = false;
      window.removeEventListener("resize", place);
      observer?.disconnect();
    };
  }, [navRef, activeKey]);
  return indicatorRef;
}
