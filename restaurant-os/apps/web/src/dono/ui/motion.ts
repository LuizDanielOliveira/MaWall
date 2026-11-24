/**
 * MOVIMENTO DO APP DO DONO (JS): o orcamento de animacoes, a mola amostrada e
 * o `play` que toda peca usa no lugar de `element.animate` direto.
 *
 * - ORCAMENTO: no maximo 6 elementos animando ao mesmo tempo, contando as
 *   animacoes da WAAPI (`play`) e as infinitas de CSS (spinner, esqueleto),
 *   que pedem uma vaga com `takeSlot`. Sem vaga, a animacao nao roda: o
 *   elemento vai direto ao estado final (nada fica para tras).
 * - `will-change` so enquanto a animacao roda (`play` liga e desliga).
 * - Movimento reduzido: `play` nao anima, so termina.
 * - MOLA: `sampleSpring` integra uma mola fisica (k, c, m) partindo de uma
 *   velocidade (a do dedo, em px/ms) e devolve amostras a 60 Hz para virar
 *   keyframes da WAAPI. Nada de `linear()` do CSS (Safari < 17.2 invalida a
 *   transicao inteira).
 */

export const DUR = { press: 80, micro: 160, enter: 240, page: 280 } as const;
export const EASE_OUT = "cubic-bezier(0.2, 0.8, 0.2, 1)";
export const EASE_IN = "cubic-bezier(0.4, 0, 1, 1)";

export const MAX_ANIMATING = 6;
let running = 0;

/** Quantos elementos animam agora (para teste e para a sonda). */
export function animatingNow(): number {
  return running;
}

/**
 * Pede uma vaga do orcamento para uma animacao que o CSS roda (spinner,
 * pulso do esqueleto). Devolve quem solta a vaga, ou `null` sem vaga.
 */
export function takeSlot(): (() => void) | null {
  if (running >= MAX_ANIMATING) return null;
  running += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    running -= 1;
  };
}

export function reducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

export type Played = {
  /** Resolve quando acaba OU e cancelada (nunca rejeita). */
  finished: Promise<void>;
  cancel(): void;
  /** `true` quando a animacao rodou de verdade (havia vaga e API). */
  animated: boolean;
};

const DONE: Played = { finished: Promise.resolve(), cancel() {}, animated: false };

/**
 * `element.animate` com orcamento, `will-change` temporario e saida limpa.
 * Quem chama deixa o estilo FINAL escrito no elemento antes (o keyframe de
 * chegada e o estado de repouso): sem vaga, sem API ou com movimento
 * reduzido, o elemento ja esta no lugar certo.
 */
export function play(
  element: Element | null | undefined,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  willChange = "transform, opacity",
): Played {
  if (!element || typeof (element as HTMLElement).animate !== "function") return DONE;
  if (reducedMotion()) return DONE;
  const release = takeSlot();
  if (!release) return DONE;
  const style = (element as HTMLElement).style;
  style.willChange = willChange;
  let animation: Animation;
  try {
    animation = (element as HTMLElement).animate(keyframes, options);
  } catch {
    style.willChange = "";
    release();
    return DONE;
  }
  let settled = false;
  let resolve: () => void = () => {};
  const finished = new Promise<void>((done) => {
    resolve = done;
  });
  const settle = () => {
    if (settled) return;
    settled = true;
    style.willChange = "";
    release();
    resolve();
  };
  animation.onfinish = settle;
  animation.oncancel = settle;
  return {
    finished,
    animated: true,
    cancel() {
      try {
        animation.cancel();
      } catch {
        // sem API de cancelar: so solta a vaga
      }
      settle();
    },
  };
}

export type Spring = { stiffness: number; damping: number; mass?: number };

/** Folha subindo (quase critica: sem quique visivel). */
export const SPRING_ENTER: Spring = { stiffness: 520, damping: 44 };
/** Folha voltando ao lugar depois do arrasto (um sobressalto curto). */
export const SPRING_SETTLE: Spring = { stiffness: 460, damping: 36 };
/** Folha saindo (critica: nunca volta para a tela). */
export const SPRING_EXIT: Spring = { stiffness: 340, damping: 37 };

export type SpringSamples = {
  /** Valor em cada amostra (a primeira e `from`, a ultima e `to`). */
  values: number[];
  /** Instante de cada amostra, em ms. */
  times: number[];
  duration: number;
};

/**
 * Integra a mola de `from` ate `to` partindo de `velocity` (unidades por ms)
 * e amostra a 60 Hz. `precision` e quando parar (unidades). `stopAtTarget`
 * corta no primeiro cruzamento do alvo (saida: nunca passa e volta).
 */
export function sampleSpring(
  from: number,
  to: number,
  velocity: number,
  spring: Spring,
  { precision = 0.5, stopAtTarget = false, maxMs = 900 } = {},
): SpringSamples {
  const k = spring.stiffness;
  const c = spring.damping;
  const m = spring.mass ?? 1;
  let x = from;
  let v = velocity * 1000;
  const values = [from];
  const times = [0];
  const frame = 1000 / 60;
  let nextFrame = frame;
  let t = 0;
  const dt = 0.001;
  const side = Math.sign(to - from);
  while (t < maxMs) {
    const a = (-k * (x - to) - c * v) / m;
    v += a * dt;
    x += v * dt;
    t += 1;
    if (stopAtTarget && side !== 0 && Math.sign(to - x) !== side) break;
    if (Math.abs(x - to) < precision && Math.abs(v) < precision * 20) break;
    if (t >= nextFrame) {
      values.push(x);
      times.push(t);
      nextFrame += frame;
    }
  }
  if (times[times.length - 1] !== t) {
    values.push(to);
    times.push(t);
  } else {
    values[values.length - 1] = to;
  }
  return { values, times, duration: Math.max(1, t) };
}

/** Amostras de mola -> keyframes (deslocamento calculado pelo instante). */
export function springKeyframes(
  samples: SpringSamples,
  frame: (value: number) => Keyframe,
): Keyframe[] {
  const { values, times, duration } = samples;
  return values.map((value, index) => ({
    ...frame(value),
    offset: Math.min(1, times[index] / duration),
  }));
}

/**
 * O deslocamento vertical que o elemento mostra AGORA (inclui a animacao em
 * curso): para pegar a folha no meio do caminho sem pulo.
 */
export function currentTranslateY(element: HTMLElement): number {
  let value: string;
  try {
    value = getComputedStyle(element).transform || element.style.transform;
  } catch {
    value = element.style.transform;
  }
  if (!value || value === "none") return 0;
  const matrix3d = /^matrix3d\(([^)]+)\)/.exec(value);
  if (matrix3d) return Number(matrix3d[1].split(",")[13]) || 0;
  const matrix = /^matrix\(([^)]+)\)/.exec(value);
  if (matrix) return Number(matrix[1].split(",")[5]) || 0;
  const translate3d = /translate3d\(\s*[^,]+,\s*(-?[\d.]+)px/.exec(value);
  if (translate3d) return Number(translate3d[1]) || 0;
  const translateY = /translateY\(\s*(-?[\d.]+)px/.exec(value);
  if (translateY) return Number(translateY[1]) || 0;
  return 0;
}

/** `translate3d` so no eixo vertical, em px. */
export function ty(px: number): string {
  return `translate3d(0, ${Math.round(px * 100) / 100}px, 0)`;
}
