import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useThree } from "@react-three/fiber";

type DprPolicy = number | [number, number];
type GestureSource = {
  addEventListener?: (type: "start" | "end", listener: () => void) => void;
  removeEventListener: (type: "start" | "end", listener: () => void) => void;
};

function readNativeDpr() {
  return typeof window === "undefined" ? 1 : window.devicePixelRatio ?? 2;
}

function subscribeNativeDpr(changed: () => void) {
  if (typeof window === "undefined") return () => {};
  let media: MediaQueryList | undefined;
  const update = () => {
    media?.removeEventListener("change", update);
    media = window.matchMedia?.(`(resolution: ${readNativeDpr()}dppx)`);
    media?.addEventListener("change", update);
    changed();
  };
  update();
  window.addEventListener("resize", update);
  return () => {
    window.removeEventListener("resize", update);
    media?.removeEventListener("change", update);
  };
}

/** Adapt the current scene policy, never Fiber's first-ever viewport.initialDpr. */
export function StudioAdaptiveDpr({ dpr }: { dpr: DprPolicy }) {
  const nativeDpr = useSyncExternalStore(subscribeNativeDpr, readNativeDpr, () => 1);
  const current = useThree(state => state.performance.current);
  const effectiveDpr = useThree(state => state.viewport.dpr);
  const setDpr = useThree(state => state.setDpr);
  const controls = useThree(state => state.controls) as GestureSource | null | undefined;
  // UM GESTO, UMA RESOLUCAO. O fiber devolve a resolucao 180 ms depois do
  // ultimo `regress`. Num aparelho em que um quadro passa disso (tablet fraco,
  // GPU emulada), o timer vence ENTRE dois quadros do mesmo arrasto: um quadro
  // sai nitido, o seguinte borrado, e cada troca realoca o canvas duas vezes.
  // Medido no showroom com GPU emulada: 20 eventos de arrasto faziam 12 trocas
  // de resolucao e 24 realocacoes do canvas; agora sao 2 e 4. Enquanto o gesto
  // que regrediu nao termina, a resolucao baixa fica; no `end` dos controles
  // vale de novo o que o fiber diz. Um toque sem arrasto nao regride nada.
  const gesture = useRef(false);
  const [held, setHeld] = useState<number | null>(null);
  useEffect(() => {
    if (!controls?.addEventListener) return;
    const start = () => { gesture.current = true; };
    const end = () => { gesture.current = false; setHeld(null); };
    controls.addEventListener("start", start);
    controls.addEventListener("end", end);
    return () => {
      controls.removeEventListener("start", start);
      controls.removeEventListener("end", end);
      gesture.current = false;
      setHeld(null);
    };
  }, [controls]);
  useEffect(() => {
    if (gesture.current && current < 1) setHeld(value => value === null ? current : Math.min(value, current));
  }, [current]);
  const base = Array.isArray(dpr)
    ? Math.min(Math.max(dpr[0], nativeDpr), dpr[1])
    : dpr;
  const target = (held === null ? current : Math.min(held, current)) * base;

  useLayoutEffect(() => {
    // configure() may restore the base while a camera gesture is still
    // regressed. React to that public DPR change as well as current/policy.
    if (effectiveDpr !== target) setDpr(target);
  }, [effectiveDpr, setDpr, target]);

  // Activity cleanup must not write an old base back into a retained renderer.
  // The canvas owner pauses frames/events; reconnect reads the current policy,
  // native display density and Fiber performance snapshot before drawing.
  return null;
}
