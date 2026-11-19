import { useEffect, useRef, useState } from "react";

/*
 * NUMERO QUE ROLA (anel de Hoje, conta da Pizza): o valor mostrado corre do
 * anterior ate o novo com saida suave. O primeiro quadro ja mostra o valor
 * final: a corrida so comeca dentro de `requestAnimationFrame`, entao se o
 * quadro nao avancar o numero certo fica na tela. Movimento reduzido: pula
 * direto para o valor.
 * Comentario sem acento (catraca de i18n).
 */

/** Saida cubica (rapida no comeco, pousa devagar). */
export function easeOutCubic(progress: number): number {
  const clamped = Math.min(1, Math.max(0, progress));
  return 1 - (1 - clamped) ** 3;
}

/** O valor de um quadro, arredondado para inteiro (centavos ou pontos). */
export function countFrame(from: number, to: number, progress: number): number {
  return Math.round(from + (to - from) * easeOutCubic(progress));
}

function motionAllowed(): boolean {
  if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") return false;
  return !window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

/**
 * @param fromZeroOnMount na primeira vez corre de 0 (anel); senao so corre
 * quando o valor muda depois (conta da Pizza).
 */
export function useCountUp(target: number, durationMs: number, fromZeroOnMount = false): number {
  const [shown, setShown] = useState(target);
  const previous = useRef<number | null>(fromZeroOnMount ? 0 : null);
  useEffect(() => {
    const from = previous.current;
    previous.current = target;
    if (from === null || from === target || !motionAllowed()) {
      setShown(target);
      return;
    }
    let frame = 0;
    let start: number | null = null;
    const step = (now: number) => {
      start ??= now;
      const progress = durationMs > 0 ? (now - start) / durationMs : 1;
      setShown(countFrame(from, target, progress));
      if (progress < 1) frame = window.requestAnimationFrame(step);
    };
    frame = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(frame);
      setShown(target);
    };
  }, [target, durationMs]);
  return shown;
}
