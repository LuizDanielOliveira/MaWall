/**
 * ESQUELETO TARDIO: so aparece se a espera passar de 300 ms.
 *
 *   <Skeleton width="7rem" height="2.5rem" />          // o lugar de UM numero
 *   <Skeleton lines={3} height="3.5rem" />             // 3 linhas de lista
 *
 * - Antes dos 300 ms o lugar ja esta reservado (mesma altura, invisivel): o
 *   dado que chega nao empurra nada.
 * - Pulso unico e suave (opacidade), e so se houver vaga no orcamento de
 *   animacao: no maximo 6 elementos animando na tela, e o esqueleto usa no
 *   maximo 4 (sobra para o toque). Sem vaga, fica parado.
 * - Nunca aparece quando ha copia do dado: quem usa so monta o esqueleto
 *   sem copia.
 */
import { useEffect, useState, type CSSProperties } from "react";
import { cx } from "./layers";
import { reducedMotion, takeSlot } from "./motion";
import { t } from "./t";

/** Tempo de espera antes de o esqueleto aparecer. */
export const SKELETON_DELAY_MS = 300;
const SKELETON_MAX_PULSING = 4;
let pulsing = 0;

function usePulse(wanted: boolean): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!wanted || reducedMotion() || pulsing >= SKELETON_MAX_PULSING) return;
    const release = takeSlot();
    if (!release) return;
    pulsing += 1;
    setOn(true);
    return () => {
      pulsing -= 1;
      release();
      setOn(false);
    };
  }, [wanted]);
  return wanted && on;
}

export type SkeletonProps = {
  width?: string;
  height?: string;
  lines?: number;
  shape?: "line" | "circle";
  /** Espera antes de aparecer (padrao 300 ms). */
  delay?: number;
  className?: string;
};

export function Skeleton({
  width,
  height = "1rem",
  lines = 1,
  shape = "line",
  delay = SKELETON_DELAY_MS,
  className,
}: SkeletonProps) {
  const [shown, setShown] = useState(delay <= 0);
  useEffect(() => {
    if (shown) return;
    const timer = window.setTimeout(() => setShown(true), delay);
    return () => window.clearTimeout(timer);
  }, [delay, shown]);
  const pulse = usePulse(shown);
  const size: CSSProperties = { width, height };
  return (
    <span
      className={cx("dn-skel", shown && "dn-skel--shown", pulse && "dn-skel--pulse", className)}
      role="status"
      aria-label={shown ? t("loading") : undefined}
      aria-busy="true"
    >
      {Array.from({ length: Math.max(1, lines) }, (_, index) => (
        <span key={index} className={cx("dn-skel__bone", shape === "circle" && "dn-skel__bone--circle")} style={size} />
      ))}
    </span>
  );
}
