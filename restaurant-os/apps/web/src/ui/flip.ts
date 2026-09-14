/**
 * FLIP (first, last, invert, play) for operation screens: an element that
 * changes place on a real event starts where it was and slides to where it is.
 *
 * Rules taken from the approved Pedidos/Cozinha mockup (11/09/2026):
 * - only `transform` animates, from the old place back to `none`;
 * - a move under 1px with a scale change under 4% is not a move;
 * - scale joins the move only when the size changed by more than 8%;
 * - at most 8 elements per event, the event target first;
 * - an element far outside the viewport lands at once;
 * - reduced motion or a hidden tab animates nothing and the final layout is
 *   exactly the same.
 *
 * Positions are measured relative to the root's scrolled content box, so a
 * scroll of the root between two commits is never mistaken for a move.
 */

export type FlipBox = { left: number; top: number; width: number; height: number };
export type FlipSnapshot = Map<string, FlipBox>;
export type FlipMove = { id: string; dx: number; dy: number; sx: number; sy: number };
export type FlipTiming = {
  duration: number;
  easing: string;
  /** Used when the engine rejects `easing` (a `linear()` spring on an old Safari). */
  fallbackEasing?: string;
};
export type FlipDecision = "wait" | "rebase" | "refresh" | "keep" | "animate";

export const FLIP_CAP = 8;
const exitReservations = new WeakMap<HTMLElement, number | (() => number)>();

/** A departing command wins its motion slot before neighbours close the gap. */
export function reserveExitMotion(root: HTMLElement, count: number | (() => number)): void {
  if (typeof count === "function" || count > 0) exitReservations.set(root, count);
  else exitReservations.delete(root);
}

export function availableFlipSlots(root: HTMLElement): number {
  for (let owner: HTMLElement | null = root; owner; owner = owner.parentElement) {
    const reserved = exitReservations.get(owner);
    if (reserved !== undefined) return Math.max(0, FLIP_CAP - (typeof reserved === "function" ? reserved() : reserved));
  }
  return FLIP_CAP;
}
const MIN_TRANSLATE_PX = 1;
const MIN_SCALE_DELTA = 0.04;
const SCALE_THRESHOLD = 0.08;
const OFFSCREEN_FACTOR = 1.6;

export function planFlip(
  before: FlipSnapshot,
  after: FlipSnapshot,
  options: { cap?: number; priority?: Iterable<string> } = {},
): FlipMove[] {
  const cap = options.cap ?? FLIP_CAP;
  const order: string[] = [];
  const seen = new Set<string>();
  for (const id of options.priority ?? []) {
    if (after.has(id) && !seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  for (const id of after.keys()) {
    if (!seen.has(id)) {
      seen.add(id);
      order.push(id);
    }
  }
  const moves: FlipMove[] = [];
  for (const id of order) {
    if (moves.length >= cap) break;
    const prev = before.get(id);
    const next = after.get(id);
    if (!prev || !next) continue;
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    const rawSx = next.width > 0 ? prev.width / next.width : 1;
    const rawSy = next.height > 0 ? prev.height / next.height : 1;
    const sx = Math.abs(rawSx - 1) > SCALE_THRESHOLD ? rawSx : 1;
    const sy = Math.abs(rawSy - 1) > SCALE_THRESHOLD ? rawSy : 1;
    if (
      Math.abs(dx) < MIN_TRANSLATE_PX &&
      Math.abs(dy) < MIN_TRANSLATE_PX &&
      Math.abs(sx - 1) < MIN_SCALE_DELTA &&
      Math.abs(sy - 1) < MIN_SCALE_DELTA
    ) {
      continue;
    }
    moves.push({ id, dx, dy, sx, sy });
  }
  return moves;
}

/** Ids present now that were not on screen before (arrivals, not moves). */
export function arrivedIds(before: FlipSnapshot, after: FlipSnapshot): string[] {
  return [...after.keys()].filter((id) => !before.has(id));
}

/**
 * What a commit means for the motion, as a pure table:
 * - wait: the layout is not settled yet (a fit pass will render again);
 * - rebase: first commit, or the view/filter/page changed: measure, never animate;
 * - refresh: nothing happened and nothing is flying: measure again;
 * - keep: nothing happened but a move is flying: its rects would be mid-air;
 * - animate: a real event happened in the same layout.
 */
export function decideFlip(input: {
  settled: boolean;
  previous: { eventKey: string; layoutKey: string } | null;
  eventKey: string;
  layoutKey: string;
  flying: boolean;
}): FlipDecision {
  if (!input.settled) return "wait";
  if (!input.previous || input.previous.layoutKey !== input.layoutKey) return "rebase";
  if (input.previous.eventKey === input.eventKey) return input.flying ? "keep" : "refresh";
  return "animate";
}

export function flipMotionAllowed(doc: Document): boolean {
  const view = doc.defaultView;
  if (!view || doc.hidden) return false;
  return !view.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
}

function flipElements(root: HTMLElement, attribute: string): Map<string, HTMLElement> {
  const elements = new Map<string, HTMLElement>();
  root.querySelectorAll<HTMLElement>(`[${attribute}]`).forEach((element) => {
    const id = element.getAttribute(attribute);
    if (id && !elements.has(id)) elements.set(id, element);
  });
  return elements;
}

export function readFlipSnapshot(root: HTMLElement, attribute: string): FlipSnapshot {
  const origin = root.getBoundingClientRect();
  const snapshot: FlipSnapshot = new Map();
  for (const [id, element] of flipElements(root, attribute)) {
    const rect = element.getBoundingClientRect();
    snapshot.set(id, {
      left: rect.left - origin.left + root.scrollLeft,
      top: rect.top - origin.top + root.scrollTop,
      width: rect.width,
      height: rect.height,
    });
  }
  return snapshot;
}

const flying = new WeakMap<HTMLElement, Set<Animation>>();
const running = new WeakMap<Element, () => void>();
const stops = new WeakMap<Animation, () => void>();

export function hasFlyingFlips(root: HTMLElement): boolean {
  return (flying.get(root)?.size ?? 0) > 0;
}

export function cancelFlips(root: HTMLElement): void {
  for (const animation of [...(flying.get(root) ?? [])]) stops.get(animation)?.();
}

/** Settle a departing element before capturing its final, untransformed paint. */
export function cancelFlipElement(element: Element): void {
  running.get(element)?.();
}

/** Keep all motion in a surface cancellable, including arrivals and exit copies. */
export function trackFlipAnimation(
  root: HTMLElement,
  element: HTMLElement,
  animation: Animation,
  onRelease?: () => void,
): () => void {
  running.get(element)?.();
  const doc = root.ownerDocument;
  const preference = doc.defaultView?.matchMedia?.("(prefers-reduced-motion: reduce)");
  const group = flying.get(root) ?? new Set<Animation>();
  flying.set(root, group);
  group.add(animation);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    group.delete(animation);
    stops.delete(animation);
    if (running.get(element) === stop) running.delete(element);
    animation.removeEventListener?.("finish", release);
    animation.removeEventListener?.("cancel", release);
    doc.removeEventListener?.("visibilitychange", onVisibility);
    preference?.removeEventListener?.("change", onPreference);
    onRelease?.();
  };
  const stop = () => {
    // WAAPI queues its cancel event. Release now, so a subsequent commit
    // cannot mistake an already cancelled animation for an in-flight one.
    release();
    animation.cancel();
  };
  const onVisibility = () => {
    if (doc.hidden) stop();
  };
  const onPreference = () => {
    if (preference?.matches) stop();
  };
  running.set(element, stop);
  stops.set(animation, stop);
  animation.addEventListener?.("finish", release);
  animation.addEventListener?.("cancel", release);
  doc.addEventListener?.("visibilitychange", onVisibility);
  preference?.addEventListener?.("change", onPreference);
  return stop;
}

export function playFlip(
  root: HTMLElement,
  attribute: string,
  moves: readonly FlipMove[],
  timing: FlipTiming,
): Animation[] {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  if (!view || moves.length === 0 || !flipMotionAllowed(doc)) return [];
  const elements = flipElements(root, attribute);
  const started: Animation[] = [];
  for (const move of moves) {
    const element = elements.get(move.id);
    if (!element || typeof element.animate !== "function") continue;
    const rect = element.getBoundingClientRect();
    if (
      rect.width === 0 || rect.height === 0 ||
      rect.bottom < -view.innerHeight * (OFFSCREEN_FACTOR - 1) ||
      rect.top > view.innerHeight * OFFSCREEN_FACTOR ||
      rect.right < -view.innerWidth * (OFFSCREEN_FACTOR - 1) ||
      rect.left > view.innerWidth * OFFSCREEN_FACTOR
    ) {
      continue;
    }
    running.get(element)?.();
    const scale = move.sx !== 1 || move.sy !== 1 ? ` scale(${move.sx}, ${move.sy})` : "";
    const frames: Keyframe[] = [
      { transformOrigin: "top left", transform: `translate(${move.dx}px, ${move.dy}px)${scale}` },
      { transformOrigin: "top left", transform: "none" },
    ];
    const animation = animateWithFallback(element, frames, timing);
    if (!animation) continue;
    trackFlipAnimation(root, element, animation);
    started.push(animation);
  }
  return started;
}

function animateWithFallback(
  element: HTMLElement,
  frames: Keyframe[],
  timing: FlipTiming,
): Animation | null {
  const easings = [timing.easing, timing.fallbackEasing ?? "ease-out"];
  for (const easing of easings) {
    try {
      return element.animate(frames, { duration: timing.duration, easing, fill: "none" });
    } catch {
      // An easing string the engine rejects must never break the commit.
    }
  }
  return null;
}

/** Reads a `--ros-duration-*` token ("520ms" or "0.52s") with a fallback. */
export function readDurationToken(element: Element, name: string, fallbackMs: number): number {
  const view = element.ownerDocument.defaultView;
  const raw = view?.getComputedStyle(element).getPropertyValue(name).trim() ?? "";
  const match = /^(\d*\.?\d+)(ms|s)$/.exec(raw);
  if (!match) return fallbackMs;
  const value = Number(match[1]);
  return match[2] === "s" ? value * 1000 : value;
}

/** Reads a `--ros-ease-*` token; the caller keeps the cubic-bezier fallback. */
export function readEasingToken(element: Element, name: string, fallback: string): string {
  const view = element.ownerDocument.defaultView;
  const raw = view?.getComputedStyle(element).getPropertyValue(name).trim() ?? "";
  return raw || fallback;
}
