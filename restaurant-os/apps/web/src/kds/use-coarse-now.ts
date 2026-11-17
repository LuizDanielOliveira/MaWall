import { useEffect, useState } from "react";

/**
 * Hidden boards can pause unless their deadline alerts still need this clock.
 *
 * `offsetMs` (pronto pelo tempo, H3a-1): os prazos sao instantes do SERVIDOR;
 * o relogio devolve o aparelho mais a diferenca medida e acorda pelo mesmo
 * relogio. O estado guarda a hora do aparelho: a diferenca nova vale no
 * proximo render, sem esperar o tique.
 */
export function useCoarseNow(
  deadlines: readonly number[],
  { runWhenHidden = false, offsetMs = 0 }: { runWhenHidden?: boolean; offsetMs?: number } = {},
): number {
  const [now, setNow] = useState(() => Date.now());
  const offset = Number.isFinite(offsetMs) ? offsetMs : 0;

  useEffect(() => {
    let timer: number | undefined;
    let disposed = false;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = undefined;
      if (disposed || (!runWhenHidden && document.visibilityState === "hidden")) return;
      const current = Date.now() + offset;
      const nextDeadline = deadlines.reduce(
        (closest, deadline) =>
          deadline > current ? Math.min(closest, deadline - current + 40) : closest,
        Number.POSITIVE_INFINITY,
      );
      const delay = Math.max(500, Math.min(10_000, nextDeadline));
      timer = window.setTimeout(() => {
        if (disposed || (!runWhenHidden && document.visibilityState === "hidden")) return;
        setNow(Date.now());
        schedule();
      }, delay);
    };
    const onVisibility = () => {
      if (document.visibilityState !== "hidden") setNow(Date.now());
      schedule();
    };
    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [deadlines, runWhenHidden, offset]);

  return now + offset;
}
