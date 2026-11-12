/*
 * A COMANDA IMPRIME (Onda 3, PR 3.3, prototipo aprovado `Main.dc.html`).
 *
 * Ao ESCOLHER um pedido, o papel sai da fenda, o carimbo do pagamento bate e
 * a coluna da acao entra. Nada muda de tamanho, nenhum `aria` muda, o foco
 * nao anda e nenhuma trava de interacao e posta. Na coluna da acao o clique
 * vale no meio do movimento; no papel, so na parte que ja saiu: o
 * `clip-path` que revela o papel tambem recorta o clique.
 *
 * - Alimentacao: o papel desce 22 px (prototipo) e o recorte cresce de cima
 *   para baixo, no tempo `--ros-duration-story` e na curva `--ros-ease-enter`
 *   (a mesma `--ease` do prototipo). O recorte e o PROPRIO poligono serrilhado
 *   da `.order-paper`, lido do estilo computado: o comeco e o mesmo poligono
 *   com todo `y` na linha da subida (22 px), entao o motor interpola ponto a
 *   ponto, a borda de cima fica parada por baixo da fenda e o fim e
 *   exatamente o desenho do CSS.
 * - Sombra: o `drop-shadow` da `.order-comanda` fica fora a alimentacao
 *   inteira e so acende DEPOIS, com o papel parado, em `--ros-duration-context`
 *   (decisao T4: refazer o desfoque a cada quadro do recorte e o que engasga
 *   num Mac Intel).
 * - Carimbo: escala 1,8 ate 1 na mola da casa (`--ros-ease-spring`, o
 *   sobressalto dela passa por 0,94, o 0,95 do prototipo), depois de
 *   `--ros-duration-spring`, quando o papel ja saiu. Anima a propriedade
 *   `scale`, que compoe com o `rotate(-4deg)` da folha sem repeti-lo aqui.
 * - Acao: os filhos da coluna sobem 8 px e acendem, dois passos de fila
 *   depois. O ultimo filho so acende: ele encosta no fundo da coluna, e
 *   descer 8 px ali criaria rolagem no meio do movimento.
 *
 * Silencio (as guardas de `ui/operational-motion.ts`): movimento reduzido,
 * aba oculta, folha fora da tela ou motor sem WAAPI nao animam nada, e nada
 * fica na fila para depois. Esconder a aba ou pedir menos movimento no meio
 * cancela tudo. Uma impressao nova cancela a anterior. Toda animacao usa
 * `fill` sem `forwards`: terminada ou cancelada, nenhum estilo fica preso.
 *
 * Sem numero proprio de tempo ou curva: os tokens sao lidos no elemento na
 * partida, com o espelho `rosMotion` (e o fallback `cubic-bezier` declarado
 * em tokens.css) quando faltam.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { useEffect, useLayoutEffect, useRef } from "react";
import { rosMotion } from "../../design-system/v2/motion-config";
import { readDurationToken, readEasingToken } from "../../ui/flip";

/** O que a impressao anima, e nada mais (o contrato do modulo le esta lista). */
export const COMANDA_PRINT_PROPERTIES = [
  "clipPath",
  "transform",
  "opacity",
  "scale",
  "filter",
] as const;

/** Geometria do prototipo (nao e tempo nem curva). */
const FEED_LIFT_PX = 22;
const STAMP_FROM_SCALE = 1.8;
const ACTION_RISE_PX = 8;
/** Teto de carimbos por papel (o pago e o cancelado nunca passam de dois). */
const STAMP_CAP = 2;

const STORY_TOKEN = "--ros-duration-story";
const CONTEXT_TOKEN = "--ros-duration-context";
const SPRING_TOKEN = "--ros-duration-spring";
const STAGGER_TOKEN = "--ros-stagger";
const ENTER_EASE_TOKEN = "--ros-ease-enter";
const SPRING_EASE_TOKEN = "--ros-ease-spring";

const ms = (seconds: number) => Math.round(seconds * 1000);
const ENTER_EASE_FALLBACK = `cubic-bezier(${rosMotion.ease.enter.join(", ")})`;
/** O `cubic-bezier` que tokens.css declara antes do `linear()` da mola. */
export const SPRING_EASE_FALLBACK = "cubic-bezier(0.34, 1.3, 0.64, 1)";

const STAMP = ".order-stamp";
/** O aviso do pagamento do canal vira carimbo na folha (PAGO / COBRAR);
 *  com o pedido cancelado ele e nota, e o carimbo e o CANCELADO. */
const CALLOUT_STAMP = ".channel-payment-callout-text > strong";

function stampsOf(paper: HTMLElement): HTMLElement[] {
  const selector =
    paper.dataset.cancelled === "true" ? STAMP : `${STAMP}, ${CALLOUT_STAMP}`;
  return Array.from(paper.querySelectorAll<HTMLElement>(selector)).slice(0, STAMP_CAP);
}

const running = new WeakMap<HTMLElement, () => void>();

function splitTop(value: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of value) {
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    if (depth === 0 && separator.test(ch)) {
      if (current.trim()) parts.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

/**
 * O poligono do papel com todo ponto na linha `top`: o recorte "fechado" com
 * os MESMOS vertices, para o motor interpolar ponto a ponto. `null` quando o
 * valor nao e um poligono legivel.
 *
 * A impressao fecha na linha da SUBIDA (22 px), nao no zero: o recorte e o
 * `translateY` andam na mesma curva, entao a borda de cima do recorte fica
 * parada na tela, na altura de repouso do papel, por baixo da fenda. Fechado no
 * zero, a faixa de cima do papel aparecia ACIMA da fenda nos primeiros quadros.
 */
export function collapsedPolygon(value: string, top = "0px"): string | null {
  const match = /^polygon\(([\s\S]*)\)$/.exec(value.trim());
  if (!match) return null;
  const parts = splitTop(match[1], /,/);
  if (parts.length === 0) return null;
  const out: string[] = [];
  for (const [index, part] of parts.entries()) {
    if (index === 0 && /^(nonzero|evenodd)$/.test(part)) {
      out.push(part);
      continue;
    }
    const point = splitTop(part, /\s/);
    if (point.length !== 2) return null;
    out.push(`${point[0]} ${top}`);
  }
  return `polygon(${out.join(", ")})`;
}

function paperClip(paper: HTMLElement): [string, string] | null {
  const view = paper.ownerDocument.defaultView;
  const raw = view?.getComputedStyle(paper).getPropertyValue("clip-path").trim() ?? "";
  const lift = `${FEED_LIFT_PX}px`;
  if (!raw || raw === "none") return [`inset(${lift} 0px calc(100% - ${lift}) 0px)`, "inset(0px)"];
  const start = collapsedPolygon(raw, lift);
  return start ? [start, raw] : null;
}

function onScreen(element: HTMLElement, view: Window): boolean {
  const rect = element.getBoundingClientRect();
  return !(
    rect.width === 0 ||
    rect.height === 0 ||
    rect.bottom <= 0 ||
    rect.right <= 0 ||
    rect.top >= view.innerHeight ||
    rect.left >= view.innerWidth
  );
}

/** Tenta a curva do token e, recusada (um `linear()` num Safari antigo), a do espelho. */
function animateWith(
  element: HTMLElement,
  frames: Keyframe[],
  timing: KeyframeAnimationOptions,
  easings: readonly string[],
): Animation | null {
  for (const easing of easings) {
    try {
      return element.animate(frames, { ...timing, easing });
    } catch {
      // Curva recusada: tenta a proxima.
    }
  }
  return null;
}

/**
 * Imprime a comanda que esta dentro de `sheet` (a `.order-sheet`). Devolve a
 * funcao que para tudo e devolve a folha ao estado final do CSS.
 */
export function playComandaPrint(sheet: HTMLElement | null): () => void {
  const noop = () => undefined;
  if (!sheet) return noop;
  running.get(sheet)?.();
  const doc = sheet.ownerDocument;
  const view = doc.defaultView;
  if (!view || doc.hidden || typeof sheet.animate !== "function") return noop;
  const preference = view.matchMedia?.("(prefers-reduced-motion: reduce)");
  if (preference?.matches) return noop;
  const paper = sheet.querySelector<HTMLElement>(".order-paper");
  if (!paper || !onScreen(paper, view)) return noop;

  const story = readDurationToken(sheet, STORY_TOKEN, ms(rosMotion.duration.story));
  const context = readDurationToken(sheet, CONTEXT_TOKEN, ms(rosMotion.duration.context));
  const springDelay = readDurationToken(sheet, SPRING_TOKEN, ms(rosMotion.duration.spring));
  const enter = readEasingToken(sheet, ENTER_EASE_TOKEN, ENTER_EASE_FALLBACK);
  const enterEasings = enter === ENTER_EASE_FALLBACK ? [enter] : [enter, ENTER_EASE_FALLBACK];
  const spring = readEasingToken(sheet, SPRING_EASE_TOKEN, SPRING_EASE_FALLBACK);
  const springEasings = spring === SPRING_EASE_FALLBACK ? [spring] : [spring, SPRING_EASE_FALLBACK];
  const stride = readDurationToken(sheet, STAGGER_TOKEN, ms(rosMotion.stagger));

  const animations: Animation[] = [];
  const add = (animation: Animation | null) => {
    if (animation) animations.push(animation);
  };

  // 1. O papel sai da fenda.
  const clip = paperClip(paper);
  add(
    animateWith(
      paper,
      [
        {
          ...(clip ? { clipPath: clip[0] } : { opacity: 0 }),
          transform: `translateY(-${FEED_LIFT_PX}px)`,
        },
        { ...(clip ? { clipPath: clip[1] } : { opacity: 1 }), transform: "none" },
      ],
      { duration: story, fill: "backwards" },
      enterEasings,
    ),
  );

  // 2. Sem sombra nos `story` ms inteiros da alimentacao; ela so acende
  //    DEPOIS, em `context` ms, com o papel ja parado (T4).
  const comanda = paper.closest<HTMLElement>(".order-comanda");
  const shadow = comanda
    ? (view.getComputedStyle(comanda).getPropertyValue("filter").trim() ?? "")
    : "";
  if (comanda && shadow && shadow !== "none") {
    const total = story + context;
    add(
      animateWith(
        comanda,
        [
          { filter: "none" },
          { filter: "none", offset: story / total },
          { filter: shadow },
        ],
        { duration: total, fill: "backwards" },
        ["linear"],
      ),
    );
  }

  // 3. O carimbo bate quando o papel ja saiu.
  for (const stamp of stampsOf(paper)) {
    add(
      animateWith(
        stamp,
        [
          { opacity: 0, scale: String(STAMP_FROM_SCALE) },
          { opacity: 1, scale: "1" },
        ],
        { duration: context, delay: springDelay, fill: "backwards" },
        springEasings,
      ),
    );
  }

  // 4. A coluna da acao entra.
  const action = sheet.querySelector<HTMLElement>(".order-action");
  const children = action ? (Array.from(action.children) as HTMLElement[]) : [];
  children.forEach((child, index) => {
    const last = index === children.length - 1;
    add(
      animateWith(
        child,
        [
          { opacity: 0, ...(!last && { transform: `translateY(${ACTION_RISE_PX}px)` }) },
          { opacity: 1, ...(!last && { transform: "none" }) },
        ],
        { duration: context, delay: stride * 2, fill: "backwards" },
        enterEasings,
      ),
    );
  });

  if (animations.length === 0) return noop;

  let pending = animations.length;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    doc.removeEventListener("visibilitychange", onVisibility);
    preference?.removeEventListener?.("change", onPreference);
    if (running.get(sheet) === stop) running.delete(sheet);
    for (const animation of animations) {
      animation.onfinish = null;
      animation.oncancel = null;
    }
  };
  const settle = () => {
    pending -= 1;
    if (pending <= 0) release();
  };
  const stop = () => {
    if (released) return;
    release();
    for (const animation of animations) animation.cancel();
  };
  const onVisibility = () => {
    if (doc.hidden) stop();
  };
  const onPreference = () => {
    if (preference?.matches) stop();
  };
  for (const animation of animations) {
    animation.onfinish = settle;
    animation.oncancel = settle;
  }
  running.set(sheet, stop);
  doc.addEventListener("visibilitychange", onVisibility);
  preference?.addEventListener?.("change", onPreference);
  return stop;
}

/**
 * Liga a impressao a ESCOLHA do pedido: imprime quando o id muda e a folha
 * esta montada; atualizacao do mesmo pedido (tempo real, refetch, troca de
 * estado) nunca reimprime. Devolve o ref da `.order-sheet`.
 */
export function useComandaPrint<T extends HTMLElement>(orderId: string | null) {
  const sheetRef = useRef<T>(null);
  const printed = useRef<string | null>(null);
  const stop = useRef<(() => void) | null>(null);

  // Antes da pintura: o papel nunca aparece pronto por um quadro e some.
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!orderId || !sheet) {
      if (!orderId) printed.current = null;
      if (!sheet) {
        stop.current?.();
        stop.current = null;
      }
      return;
    }
    if (printed.current === orderId) return;
    printed.current = orderId;
    stop.current?.();
    stop.current = playComandaPrint(sheet);
  });

  // Desmontar no meio cancela. O StrictMode (so desenvolvimento) desmonta e
  // remonta no mesmo tique: a parada espera uma microtarefa e desiste se o
  // componente voltou, entao a memoria do ultimo id sobrevive e nada
  // reimprime.
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      queueMicrotask(() => {
        if (alive.current) return;
        stop.current?.();
        stop.current = null;
        printed.current = null;
      });
    };
  }, []);

  return sheetRef;
}
