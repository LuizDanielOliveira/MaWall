import { createElement, forwardRef, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isLowPowerMode } from "../../design-system/v2/theme";
import { useImmersiveRenderPolicy } from "../../lib/immersive-performance";
import {
  SINAPSE_MASCOT_STILL_URL,
  type SinapseMascotStatus,
  type SinapseMascotVariant,
} from "./sinapse-mascot-contract";
import type { SinapseMascotController } from "./sinapse-mascot-runtime";
import "./sinapse-mascot.css";

/*
 * O MASCOTE DA SINAPSE.
 *
 * Uma caixa do tamanho do corpo dele com duas camadas: a imagem parada
 * (transparente, pinta na hora) e o canvas nativo por cima, que entra quando
 * as camadas carregam. Se o runtime ou uma camada falhar, a imagem fica.
 *
 * O canvas e maior que a caixa: a sobra e o espaco do salto, e nao empurra
 * nada. No menu (`sidebar`) a caixa corta a sobra e nada sai do botao.
 *
 * Este componente nao anima nada com CSS nem com React: ele repassa ao
 * renderizador o estado, o ponteiro e os gatilhos (sinapse-mascot-contract.ts), sem
 * re-renderizar por quadro. O desenho para com a aba escondida, fora da tela
 * e quando o pai diz que ninguem esta olhando (`paused`). Com movimento
 * reduzido o runtime nem e baixado. Modo leve conserva animacoes com menos
 * pixels e quadros, e descansa depois de uma breve janela sem interacao.
 *
 * Decorativo: aria-hidden. O estado em palavras mora no texto da tela, e o
 * nome acessivel do botao do menu e do proprio botao.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export type SinapseMascotProps = {
  variant: SinapseMascotVariant;
  status?: SinapseMascotStatus;
  /** 0 a 1: quanto ele acompanha o ponteiro. */
  intensity?: number;
  /** Reage ao ponteiro (centro) ou ao botao que o contem (menu). */
  interactive?: boolean;
  /** Cumprimenta uma vez quando aparece (so no centro). */
  greet?: boolean;
  /** O pai avisa que ninguem esta olhando: o desenho para na pose atual. */
  paused?: boolean;
  /** Desliga e libera o renderizador de respostas antigas, mantendo a arte. */
  animated?: boolean;
  className?: string;
};

const MAX_DPR = 2;
const GREET_GAP_MS = 4_000;
let lastGreetAt = 0;

function subscribePowerMode(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-ros-power"],
  });
  return () => observer.disconnect();
}

const readServerPowerMode = () => false;

export const SinapseMascot = forwardRef<HTMLSpanElement, SinapseMascotProps>(
  function SinapseMascot(
    {
      variant,
      status = "idle",
      intensity = 1,
      interactive = true,
      greet = false,
      paused = false,
      animated = true,
      className,
    },
    forwardedRef,
  ) {
    const rootRef = useRef<HTMLSpanElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const controllerRef = useRef<SinapseMascotController | null>(null);
    const greetedRef = useRef(false);
    const [ready, setReady] = useState(false);
    const [inView, setInView] = useState(
      () => typeof IntersectionObserver === "undefined",
    );
    const policy = useImmersiveRenderPolicy();
    const lowPowerMode = useSyncExternalStore(
      subscribePowerMode,
      isLowPowerMode,
      readServerPowerMode,
    );
    const dpr = lowPowerMode ? 1 : Math.min(MAX_DPR, policy.dpr);
    // Modo leve limita o custo; so movimento reduzido desliga a animacao.
    const mayAnimate = !policy.prefersReducedMotion;

    const setRoot = useCallback(
      (node: HTMLSpanElement | null) => {
        rootRef.current = node;
        if (typeof forwardedRef === "function") forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      },
      [forwardedRef],
    );

    // Fora da tela nao desenha (e nem carrega antes de aparecer).
    useEffect(() => {
      const root = rootRef.current;
      if (!root || typeof IntersectionObserver === "undefined") return;
      const observer = new IntersectionObserver(
        (entries) => setInView(entries.some((entry) => entry.isIntersecting)),
        { rootMargin: "64px" },
      );
      observer.observe(root);
      return () => observer.disconnect();
    }, []);

    // Vida do runtime: nasce quando pode animar e ja apareceu; morre junto.
    const wanted = animated && mayAnimate && inView && !paused && policy.isDocumentVisible;
    const [armed, setArmed] = useState(false);
    if (wanted && !armed) setArmed(true); // uma vez armado, pausa em vez de destruir
    const alive = armed && mayAnimate && animated;
    const initial = useRef({ status, intensity, dpr, lowPowerMode });
    useEffect(() => {
      initial.current = { status, intensity, dpr, lowPowerMode };
    }, [status, intensity, dpr, lowPowerMode]);

    useEffect(() => {
      if (!alive) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const abort = new AbortController();
      let controller: SinapseMascotController | null = null;
      // O do menu comeca um instante depois: dois relogios, nao duas copias.
      const delay = variant === "sidebar" ? 250 + Math.random() * 900 : 0;
      const timer = window.setTimeout(() => {
        void import("./sinapse-mascot-runtime")
          .then((runtime) =>
            runtime.createSinapseMascot({
              canvas,
              variant,
              status: initial.current.status,
              intensity: initial.current.intensity,
              devicePixelRatio: initial.current.dpr,
              lowPowerMode: initial.current.lowPowerMode,
              signal: abort.signal,
            }),
          )
          .then((created) => {
            if (abort.signal.aborted) {
              created.destroy();
              return;
            }
            controller = created;
            controllerRef.current = created;
            setReady(true);
          })
          .catch(() => {
            // Runtime ou textura indisponivel: a mesma personagem fica parada.
          });
      }, delay);
      return () => {
        window.clearTimeout(timer);
        abort.abort();
        controller?.destroy();
        if (controllerRef.current === controller) controllerRef.current = null;
        setReady(false);
      };
    }, [alive, variant]);

    useEffect(() => {
      if (ready) controllerRef.current?.setStatus(status);
    }, [ready, status]);

    useEffect(() => {
      if (ready) controllerRef.current?.setIntensity(intensity);
    }, [ready, intensity]);

    useEffect(() => {
      if (ready) controllerRef.current?.setLowPowerMode(lowPowerMode);
    }, [ready, lowPowerMode]);

    const resting = paused || !inView || !policy.isDocumentVisible;
    useEffect(() => {
      if (ready) controllerRef.current?.setPaused(resting);
    }, [ready, resting]);

    // A saudacao e do momento em que ele aparece, nao de cada render.
    useEffect(() => {
      if (!ready || !greet || variant !== "hero" || resting || greetedRef.current) return;
      const now = Date.now();
      if (now - lastGreetAt < GREET_GAP_MS) return;
      greetedRef.current = true;
      lastGreetAt = now;
      controllerRef.current?.fire("greet");
    }, [ready, greet, variant, resting]);

    useEffect(() => {
      const root = rootRef.current;
      if (!ready || !root || typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(() =>
        controllerRef.current?.resize(dpr),
      );
      observer.observe(root);
      controllerRef.current?.resize(dpr);
      return () => observer.disconnect();
    }, [ready, dpr]);

    // Ponteiro. Centro: so dentro da area do inicio (`data-sinapse-mascot-zone`),
    // nunca a tela inteira. Menu: os eventos do proprio botao, sem interferir.
    useEffect(() => {
      const root = rootRef.current;
      if (!ready || !interactive || !root) return;
      const controller = controllerRef.current;
      if (!controller) return;
      const off: Array<() => void> = [];
      const on = <K extends keyof HTMLElementEventMap>(
        target: HTMLElement,
        type: K,
        handler: (event: HTMLElementEventMap[K]) => void,
      ) => {
        target.addEventListener(type, handler, { passive: true });
        off.push(() => target.removeEventListener(type, handler));
      };

      if (variant === "sidebar") {
        const host = root.closest<HTMLElement>("a, button");
        if (!host) return;
        const release = () => controller.setPressed(false);
        on(host, "pointerenter", () => controller.setHovered(true));
        on(host, "pointerleave", () => {
          controller.setHovered(false);
          release();
        });
        on(host, "focus", () => {
          if (host.matches(":focus-visible")) controller.setHovered(true);
        });
        on(host, "blur", () => {
          controller.setHovered(false);
          release();
        });
        on(host, "pointerdown", () => controller.setPressed(true));
        on(host, "pointerup", release);
        on(host, "pointercancel", release);
        // Teclado (Enter/Espaco) nao passa por pointerdown: um toque so.
        on(host, "click", (event) => {
          if (event.detail === 0) controller.fire("tap");
        });
      } else {
        const zone =
          root.closest<HTMLElement>("[data-sinapse-mascot-zone]") ??
          root.parentElement;
        if (!zone) return;
        let frame = 0;
        let pointer: { x: number; y: number } | null = null;
        const apply = () => {
          frame = 0;
          if (!pointer) return;
          const box = root.getBoundingClientRect();
          const area = zone.getBoundingClientRect();
          const dx = pointer.x - (box.left + box.width / 2);
          const dy = pointer.y - (box.top + box.height / 2);
          controller.setLook(
            dx / Math.max(1, area.width / 2),
            dy / Math.max(1, area.height / 2),
          );
          controller.setHovered(Math.hypot(dx, dy) < box.width * 1.25);
        };
        const leave = () => {
          pointer = null;
          controller.setLook(0, 0);
          controller.setHovered(false);
          controller.setPressed(false);
        };
        on(zone, "pointermove", (event) => {
          if (event.pointerType === "touch") return;
          pointer = { x: event.clientX, y: event.clientY };
          if (!frame) frame = window.requestAnimationFrame(apply);
        });
        on(zone, "pointerleave", leave);
        on(root, "pointerdown", () => controller.setPressed(true));
        on(root, "pointerup", () => controller.setPressed(false));
        on(root, "pointercancel", () => controller.setPressed(false));
        on(root, "pointerleave", () => controller.setPressed(false));
        off.push(() => {
          if (frame) window.cancelAnimationFrame(frame);
          leave();
        });
      }
      return () => {
        for (const remove of off) remove();
      };
    }, [ready, interactive, variant]);

    // O React ja chegou com os hooks. Evita um novo consumidor isolado do
    // jsx-runtime, que separaria chunks compartilhados de todas as rotas.
    return createElement(
      "span",
      {
        ref: setRoot,
        className: `bchat-mascot is-${variant}${className ? ` ${className}` : ""}`,
        "data-ready": ready ? "" : undefined,
        "data-status": status,
        "data-motion-profile": !animated || !mayAnimate ? "static" : lowPowerMode ? "lite" : "full",
        "aria-hidden": "true",
      },
      createElement("img", {
        className: "bchat-mascot-still",
        src: SINAPSE_MASCOT_STILL_URL,
        alt: "",
        decoding: "async",
        draggable: false,
      }),
      alive && createElement("canvas", { ref: canvasRef, className: "bchat-mascot-stage" }),
    );
  },
);
