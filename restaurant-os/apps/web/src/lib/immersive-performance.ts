import { useCallback, useEffect, useRef, useState } from "react";

const MOBILE_RENDER_QUERY = "(max-width: 768px), (pointer: coarse)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

const MOBILE_DPR_CAP = 1.25;
const DESKTOP_DPR_CAP = 1.75;

function readMediaQuery(query: string): boolean {
  return typeof window !== "undefined" && window.matchMedia(query).matches;
}

function readVisibility(): boolean {
  return typeof document === "undefined" || !document.hidden;
}

/**
 * MODO LEVE (04/10/2026): `html[data-ros-power="lite"]`, que lib/power-mode.js
 * liga no Mac com GPU fraca. A cena imersiva desenha em 1x: numa GPU
 * integrada com tela Retina, a resolucao e o primeiro fator do custo de cada
 * quadro (1,75x eram 3x os pixels de 1x).
 */
const LITE_DPR_CAP = 1;

function readImmersiveDpr(): number {
  if (typeof window === "undefined") return 1;
  const lite =
    document.documentElement.getAttribute("data-ros-power") === "lite";
  const cap = lite
    ? LITE_DPR_CAP
    : readMediaQuery(MOBILE_RENDER_QUERY)
      ? MOBILE_DPR_CAP
      : DESKTOP_DPR_CAP;
  return Math.min(cap, Math.max(1, window.devicePixelRatio || 1));
}

/**
 * Centraliza a politica de render das cenas imersivas. A aba em segundo plano
 * e usuarios que pediram menos movimento nunca sustentam um loop continuo.
 */
export function useImmersiveRenderPolicy() {
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    readMediaQuery(REDUCED_MOTION_QUERY),
  );
  const [isDocumentVisible, setIsDocumentVisible] = useState(readVisibility);
  const [dpr, setDpr] = useState(readImmersiveDpr);

  useEffect(() => {
    const reducedQuery = window.matchMedia(REDUCED_MOTION_QUERY);
    const renderQuery = window.matchMedia(MOBILE_RENDER_QUERY);
    const refreshReducedMotion = () =>
      setPrefersReducedMotion(reducedQuery.matches);
    const refreshVisibility = () => setIsDocumentVisible(!document.hidden);
    const refreshDpr = () => setDpr(readImmersiveDpr());
    const powerObserver = new MutationObserver(refreshDpr);
    powerObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-ros-power"] });

    reducedQuery.addEventListener("change", refreshReducedMotion);
    renderQuery.addEventListener("change", refreshDpr);
    document.addEventListener("visibilitychange", refreshVisibility);
    window.addEventListener("resize", refreshDpr, { passive: true });

    refreshReducedMotion();
    refreshVisibility();
    refreshDpr();

    return () => {
      reducedQuery.removeEventListener("change", refreshReducedMotion);
      renderQuery.removeEventListener("change", refreshDpr);
      document.removeEventListener("visibilitychange", refreshVisibility);
      window.removeEventListener("resize", refreshDpr);
      powerObserver.disconnect();
    };
  }, []);

  return {
    dpr,
    isDocumentVisible,
    prefersReducedMotion,
    shouldAnimate: isDocumentVisible && !prefersReducedMotion,
  };
}

type ImmersiveFrameSubscriber = (timestamp: number) => void;

/**
 * Um unico requestAnimationFrame alimenta todas as camadas da mesma cena.
 * Quando o loop esta pausado, requestFrame coalesce atualizacoes em um unico
 * frame sob demanda para manter controles e dados acessiveis sem animacao.
 */
export function useImmersiveFrameScheduler(running: boolean) {
  const subscribersRef = useRef(new Set<ImmersiveFrameSubscriber>());
  const runningRef = useRef(running);
  const demandFrameRef = useRef(0);
  runningRef.current = running;

  const flush = useCallback((timestamp: number) => {
    for (const subscriber of subscribersRef.current) subscriber(timestamp);
  }, []);

  const requestFrame = useCallback(() => {
    if (runningRef.current || demandFrameRef.current) return;
    demandFrameRef.current = window.requestAnimationFrame((timestamp) => {
      demandFrameRef.current = 0;
      flush(timestamp);
    });
  }, [flush]);

  const subscribeFrame = useCallback(
    (subscriber: ImmersiveFrameSubscriber) => {
      subscribersRef.current.add(subscriber);
      requestFrame();
      return () => subscribersRef.current.delete(subscriber);
    },
    [requestFrame],
  );

  useEffect(() => {
    if (!running) {
      requestFrame();
      return;
    }

    if (demandFrameRef.current) {
      window.cancelAnimationFrame(demandFrameRef.current);
      demandFrameRef.current = 0;
    }

    let frame = 0;
    const tick = (timestamp: number) => {
      flush(timestamp);
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [flush, requestFrame, running]);

  useEffect(
    () => () => {
      if (demandFrameRef.current) {
        window.cancelAnimationFrame(demandFrameRef.current);
      }
      subscribersRef.current.clear();
    },
    [],
  );

  return { requestFrame, subscribeFrame };
}
