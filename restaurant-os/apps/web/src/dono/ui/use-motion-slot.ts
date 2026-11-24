import { useEffect, useState } from "react";
import { reducedMotion, takeSlot } from "./motion";

/**
 * Vaga do orcamento de animacao (`motion.ts`) para uma animacao de CSS que
 * dura enquanto `wanted` for verdadeiro (spinner, pulso do esqueleto).
 * Devolve `true` so com vaga: sem vaga (ou com movimento reduzido) a peca
 * fica parada, mas continua visivel e anunciada.
 */
export function useMotionSlot(wanted: boolean): boolean {
  const [granted, setGranted] = useState(false);
  useEffect(() => {
    if (!wanted || reducedMotion()) return;
    const release = takeSlot();
    if (!release) return;
    setGranted(true);
    return () => {
      release();
      setGranted(false);
    };
  }, [wanted]);
  return wanted && granted;
}
