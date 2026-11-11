import { useLayoutEffect, useState, type RefObject } from "react";

/*
 * O TAMANHO DE UMA CAIXA, medido (ResizeObserver). E a base da paginacao:
 * nenhuma tela de operacao rola por dentro; o que nao cabe vira pagina
 * "< 1 de N >". Muda so quando a caixa muda de verdade (meio pixel de folga),
 * para escolher um item nunca reorganizar a pagina em que o operador esta.
 * Comentario sem acento (catraca de i18n).
 */
export function useBox(ref: RefObject<HTMLElement | null>) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const w = element.clientWidth;
      const h = element.clientHeight;
      setBox((current) =>
        Math.abs(current.w - w) < 1 && Math.abs(current.h - h) < 1 ? current : { w, h },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return box;
}

export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value));
