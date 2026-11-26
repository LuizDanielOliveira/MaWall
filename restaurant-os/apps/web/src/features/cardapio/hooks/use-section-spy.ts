import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/*
 * NAVEGACAO POR SECAO da pagina do produto: qual secao esta embaixo da barra
 * fixa (a ultima cujo topo ja passou dela) e o pulo suave ate uma secao (sem
 * movimento quando o sistema pede menos movimento). Ouve a rolagem de
 * qualquer conteiner (captura), porque quem rola e o painel, nao a janela.
 * Comentario sem acento (catraca de i18n).
 */
export function useSectionSpy(ids: readonly string[], barRef: RefObject<HTMLElement | null>) {
  const [current, setCurrent] = useState(ids[0] ?? "");
  const frame = useRef(0);
  const key = ids.join("|");

  useEffect(() => {
    const list = key.split("|");
    const measure = () => {
      frame.current = 0;
      const bar = barRef.current;
      if (!bar || bar.closest("[inert]")) return;
      const line = bar.getBoundingClientRect().bottom + 40;
      let next = list[0];
      for (const id of list) {
        const element = document.getElementById(id);
        if (element && element.getBoundingClientRect().top <= line) next = id;
      }
      const last = document.getElementById(list[list.length - 1]);
      // A ultima secao inteira na tela (fim da rolagem) e a atual.
      if (last && last.getBoundingClientRect().bottom <= window.innerHeight) next = list[list.length - 1];
      setCurrent(next);
    };
    const onScroll = () => {
      if (!frame.current) frame.current = window.requestAnimationFrame(measure);
    };
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      document.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("resize", onScroll);
      if (frame.current) window.cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [key, barRef]);

  const goTo = useCallback((id: string) => {
    const element = document.getElementById(id);
    if (!element) return;
    const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    element.scrollIntoView?.({ behavior: calm ? "auto" : "smooth", block: "start" });
    setCurrent(id);
  }, []);

  return { current, goTo };
}
