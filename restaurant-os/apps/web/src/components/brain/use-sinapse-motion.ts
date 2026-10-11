import { useEffect, useState, type RefObject } from "react";

/*
 * O MOVIMENTO DA SINAPSE (as regras aprovadas em 11/10/2026).
 *
 * 1. Uma coisa de cada vez, em ordem: a pergunta sobe, a esfera viaja, os
 *    passos aparecem, a resposta acende e o cartao se monta.
 * 2. Tudo entra de onde veio: a mensagem sai do campo de texto; o campo desce
 *    do centro para o rodape; a esfera do inicio pousa ao lado da resposta.
 * 3. Confirmar nunca e teatro: "feito" so depois que o servidor confirma.
 * 4. Silencio quando ninguem esta olhando: o movimento continuo para depois
 *    de 60 s sem uso, com a aba escondida, no modo leve e com movimento
 *    reduzido. A tela fica igual, so que parada.
 *
 * Tres curvas: entrada (rapido no comeco, macio no fim), viagem (sai devagar,
 * cruza, pousa devagar) e mola (passa um pouco e volta). As duracoes saem dos
 * ritmos do sistema (rapido 140, base 220, contexto 360, historia 720 ms).
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export const EASE_TRAVEL = "cubic-bezier(0.7, 0, 0.2, 1)";
export const EASE_ENTER = "cubic-bezier(0.16, 1, 0.3, 1)";
export const TRAVEL_MS = 900;

export function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

/**
 * VIAGEM (FLIP). O elemento ja esta no lugar novo; ele nasce desenhado onde
 * estava `first` e viaja ate aqui so com `transform` (compositor). Sem
 * movimento, com a aba escondida ou sem medida, nao viaja: ja esta no lugar.
 */
export function travelFrom(
  element: HTMLElement | null,
  first: DOMRect | null,
  options: {
    duration?: number;
    easing?: string;
    delay?: number;
    /** Escala junto (esfera, bolha); campo de texto so translada. */
    scale?: boolean;
    /**
     * A viagem E a entrada do elemento: a animacao de CSS dele mesmo (o "pop"
     * da esfera nova comeca em 40% do tamanho) sai antes da medida, senao a
     * viagem mediria a caixa encolhida e voaria com o dobro do tamanho. So as
     * dele; as dos filhos (o liquido, o halo) continuam.
     */
    replaceEntrance?: boolean;
  } = {},
): Animation | null {
  if (!element || !first || typeof element.animate !== "function") return null;
  if (reducedMotion() || element.ownerDocument.hidden) return null;
  if (options.replaceEntrance && typeof element.getAnimations === "function") {
    for (const running of element.getAnimations()) running.cancel();
  }
  const last = element.getBoundingClientRect();
  if (!last.width || !last.height || !first.width || !first.height) {
    return null;
  }
  const dx = first.left - last.left;
  const dy = first.top - last.top;
  const sx = options.scale ? first.width / last.width : 1;
  const sy = options.scale ? first.height / last.height : 1;
  if (
    Math.abs(dx) < 1 &&
    Math.abs(dy) < 1 &&
    Math.abs(sx - 1) < 0.01 &&
    Math.abs(sy - 1) < 0.01
  ) {
    return null;
  }
  return element.animate(
    [
      {
        transformOrigin: "0 0",
        transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
      },
      { transformOrigin: "0 0", transform: "none" },
    ],
    {
      duration: options.duration ?? TRAVEL_MS,
      easing: options.easing ?? EASE_TRAVEL,
      delay: options.delay ?? 0,
      fill: "backwards",
    },
  );
}

/**
 * SILENCIO QUANDO NINGUEM ESTA OLHANDO.
 *
 * Devolve `true` depois de `idleMs` sem toque, tecla, rolagem ou foco dentro
 * da Sinapse, e enquanto a aba estiver escondida. Com uma pergunta em
 * andamento (`busy`) o relogio nao corre: esperar a resposta e uso.
 *
 * A tela le o valor como `data-still` e o CSS pausa o movimento continuo por
 * `--bchat-play`; nada some e nada pula, so para onde estava.
 */
export function useStillness(
  rootRef: RefObject<HTMLElement | null>,
  busy: boolean,
  idleMs = 60_000,
): boolean {
  const [still, setStill] = useState(false);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const doc = root.ownerDocument;
    let timer = 0;
    let lastMove = 0;
    const arm = () => {
      window.clearTimeout(timer);
      if (doc.hidden) {
        setStill(true);
        return;
      }
      setStill(false);
      if (!busy) timer = window.setTimeout(() => setStill(true), idleMs);
    };
    // Mover o mouse conta, mas no maximo uma vez por segundo.
    const onMove = () => {
      const now = Date.now();
      if (now - lastMove < 1_000) return;
      lastMove = now;
      arm();
    };
    const startFrame = window.requestAnimationFrame(arm);
    doc.addEventListener("visibilitychange", arm);
    root.addEventListener("pointerdown", arm, { passive: true });
    root.addEventListener("keydown", arm);
    root.addEventListener("focusin", arm);
    root.addEventListener("pointermove", onMove, { passive: true });
    root.addEventListener("wheel", onMove, { passive: true });
    return () => {
      window.cancelAnimationFrame(startFrame);
      window.clearTimeout(timer);
      doc.removeEventListener("visibilitychange", arm);
      root.removeEventListener("pointerdown", arm);
      root.removeEventListener("keydown", arm);
      root.removeEventListener("focusin", arm);
      root.removeEventListener("pointermove", onMove);
      root.removeEventListener("wheel", onMove);
    };
  }, [rootRef, busy, idleMs]);
  return still;
}
