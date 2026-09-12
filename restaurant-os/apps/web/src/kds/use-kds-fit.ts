import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { fitCount, fitExtents, type KdsFitAxis, type KdsFitRect } from "./kds-fit";

/**
 * MEASURED FIT for the KDS zones (12/09/2026).
 *
 * A box is marked `data-kds-fit-box="<name>"`; its entries carry
 * `data-kds-fit-item="<name>"` and its "+K" door `data-kds-fit-more="<name>"`.
 * On a content change the view renders every entry of the box, this hook
 * reads the rects before paint and hands back how many fit; the view renders
 * the slice and the door. A verify pass catches what the estimate missed (the
 * door is only measurable once it exists). All passes run inside the same
 * commit chain, so the uncut list is never painted.
 *
 * A "warm" box keeps the count it had and only grows or shrinks by what the
 * rects prove. A SEGUIR is warm: rendering it uncut would pull tickets out of
 * the FILA and put them back as NEW elements, and a remounted row loses the
 * operator's focus and the motion that is flying on it.
 *
 * `settled` is false while a pass is still coming: the FLIP waits for it, so
 * it never animates something the fit is about to remove.
 */

export type KdsFitBox = {
  name: string;
  axis: KdsFitAxis;
  /** Entries this box renders when nothing is cut. */
  total: number;
  /** Space the screen needs after k entries besides the door. */
  reserve?: (visible: number, root: HTMLElement) => number;
  /** The door is on screen whatever fits (a paged column past its first page). */
  doorAlways?: boolean;
  /** What is left out goes to another zone, so there is no door here. */
  noDoor?: boolean;
  /** Measured only once this other box settled: its content depends on it. */
  after?: string;
  /** When nothing fits even at zero, this other box gives up one entry. */
  yieldTo?: string;
};

type FitPhase = "measure" | "verify" | "done";

/**
 * What a box measured while every entry was on screen: where its first entry
 * starts inside the box and the extent of each entry. The door of a cut box
 * only exists after the cut, so the first count uses the door token; with
 * these extents the count is redone once with the REAL door (the "+2 itens"
 * line is 24px, not the 44px of a button), never guessing unseen sizes.
 */
type UncutMeasure = { offset: number; extents: number[] };

type FitState = {
  key: string;
  sizeTick: number;
  limits: Record<string, number>;
  phase: FitPhase;
  passes: number;
  /** Warm boxes that already shrank for this content: they do not grow back. */
  shrunk: string[];
  uncut: Record<string, UncutMeasure>;
  /** Boxes already recounted with their real door for this content. */
  rechecked: string[];
  /** Boxes whose protected entries do not fit even at zero (see `overfull`). */
  overfull: string[];
};

export type KdsFit = {
  /** Entries that fit in `name`; null while not measured (show everything). */
  limit: (name: string) => number | null;
  /**
   * Nothing is left to cut or to yield and `name` still overflows: what it
   * keeps on screen beyond its count (a protected ticket) does not fit. The
   * view drops that protection for this content, because a ticket cut in half
   * without a word is worse than a ticket counted behind the door.
   */
  overfull: (name: string) => boolean;
  /** No pass is pending: the layout on screen is final for this content. */
  settled: boolean;
};

const MAX_PASSES = 12;
const EDGE_TOLERANCE = 0.5;

function px(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function innerEdges(box: HTMLElement, axis: KdsFitAxis) {
  const rect = box.getBoundingClientRect();
  const style = getComputedStyle(box);
  if (axis === "y") {
    const top = rect.top + box.clientTop;
    return {
      start: top + px(style.paddingTop),
      end: top + box.clientHeight - px(style.paddingBottom),
    };
  }
  const left = rect.left + box.clientLeft;
  return {
    start: left + px(style.paddingLeft),
    end: left + box.clientWidth - px(style.paddingRight),
  };
}

function span(element: Element, axis: KdsFitAxis): KdsFitRect {
  const rect = element.getBoundingClientRect();
  return axis === "y"
    ? { start: rect.top, end: rect.bottom }
    : { start: rect.left, end: rect.right };
}

function boxOf(root: HTMLElement, name: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-kds-fit-box="${name}"]`);
}

function itemsOf(box: HTMLElement, name: string): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>(`[data-kds-fit-item="${name}"]`)];
}

function doorOf(box: HTMLElement, name: string): HTMLElement | null {
  return box.querySelector<HTMLElement>(`[data-kds-fit-more="${name}"]`);
}

/** The door's size: measured when it is on screen, else the box's door token. */
function doorSize(box: HTMLElement, spec: KdsFitBox): number {
  if (spec.noDoor) return 0;
  const door = doorOf(box, spec.name);
  if (door) {
    const rect = span(door, spec.axis);
    return rect.end - rect.start;
  }
  const style = getComputedStyle(box);
  return px(style.getPropertyValue("--kds-fit-door")) || px(style.getPropertyValue("--kds-action-h"));
}

function needsDoor(spec: KdsFitBox, visible: number): boolean {
  return !spec.noDoor && (spec.doorAlways === true || visible < spec.total);
}

/** How many entries of `spec` fit, from what is rendered right now. */
function measureBox(
  root: HTMLElement,
  spec: KdsFitBox,
): { fit: number; rendered: number; uncut: UncutMeasure | null } | null {
  const box = boxOf(root, spec.name);
  if (!box) return null;
  const items = itemsOf(box, spec.name);
  // A box the CSS folded away has no rects to read: nothing of it fits.
  if (box.getClientRects().length === 0) return { fit: 0, rendered: items.length, uncut: null };
  const rects = items.map((item) => span(item, spec.axis));
  const edges = innerEdges(box, spec.axis);
  const origin = rects.length > 0 ? rects[0].start : edges.start;
  const door = doorSize(box, spec);
  const extents = fitExtents(rects);
  const after = (visible: number) =>
    (needsDoor(spec, visible) ? door : 0) + (spec.reserve ? spec.reserve(visible, root) : 0);
  return {
    fit: fitCount(edges.end - origin, extents, after),
    rendered: rects.length,
    uncut:
      rects.length > 0 && rects.length >= spec.total
        ? { offset: origin - edges.start, extents }
        : null,
  };
}

/**
 * The count redone with the door that is now on screen, from the extents the
 * box had uncut. Only a larger count is returned: a smaller one is already
 * caught as an overflow.
 */
function recountWithDoor(
  root: HTMLElement,
  spec: KdsFitBox,
  uncut: UncutMeasure,
  current: number,
): number | null {
  if (spec.noDoor) return null;
  const box = boxOf(root, spec.name);
  if (!box || box.getClientRects().length === 0) return null;
  const door = doorOf(box, spec.name);
  if (!door) return null;
  const rect = span(door, spec.axis);
  const size = rect.end - rect.start;
  const edges = innerEdges(box, spec.axis);
  const after = (visible: number) =>
    (needsDoor(spec, visible) ? size : 0) + (spec.reserve ? spec.reserve(visible, root) : 0);
  const exact = fitCount(edges.end - (edges.start + uncut.offset), uncut.extents, after);
  return exact > current ? Math.min(exact, spec.total) : null;
}

function overflows(root: HTMLElement, spec: KdsFitBox): boolean {
  const box = boxOf(root, spec.name);
  if (!box) return false;
  // A box the CSS folded away for lack of height (the AGORA item list in the
  // shortest tier) counts as not fitting, so a donor can give height back.
  if (box.getClientRects().length === 0) return spec.total > 0;
  const edges = innerEdges(box, spec.axis);
  let end = -Infinity;
  for (const element of itemsOf(box, spec.name)) end = Math.max(end, span(element, spec.axis).end);
  const door = doorOf(box, spec.name);
  if (door) end = Math.max(end, span(door, spec.axis).end);
  return end > edges.end + EDGE_TOLERANCE;
}

/**
 * Would one more entry of a warm box fit? Estimated with the largest entry on
 * screen; a wrong guess is caught by the next verify pass and never retried.
 */
function roomForOneMore(root: HTMLElement, spec: KdsFitBox, current: number): boolean {
  const box = boxOf(root, spec.name);
  if (!box) return false;
  const items = itemsOf(box, spec.name);
  if (items.length === 0) return false;
  const rects = items.map((item) => span(item, spec.axis));
  const last = rects[rects.length - 1];
  const size = Math.max(...rects.map((rect) => rect.end - rect.start));
  const parent = items[0].parentElement;
  const gap =
    rects.length > 1
      ? rects[1].start - rects[0].end
      : parent
        ? px(spec.axis === "y" ? getComputedStyle(parent).rowGap : getComputedStyle(parent).columnGap)
        : 0;
  const visible = current + 1;
  const needed =
    last.end +
    gap +
    size +
    (needsDoor(spec, visible) ? doorSize(box, spec) : 0) +
    (spec.reserve ? spec.reserve(visible, root) : 0);
  return needed <= innerEdges(box, spec.axis).end + EDGE_TOLERANCE;
}

/** Measures every box whose dependency is already reflected on screen. */
function measurePass(
  root: HTMLElement,
  boxes: readonly KdsFitBox[],
  known: Record<string, number>,
  knownUncut: Record<string, UncutMeasure> = {},
): { limits: Record<string, number>; deferred: boolean; uncut: Record<string, UncutMeasure> } {
  const limits = { ...known };
  const uncut = { ...knownUncut };
  // Boxes with a limit before this pass were rendered with it.
  const reflected = new Set(Object.keys(known));
  let deferred = false;
  for (const spec of boxes) {
    if (limits[spec.name] !== undefined) continue;
    if (spec.after && !reflected.has(spec.after)) {
      deferred = true;
      continue;
    }
    const measured = measureBox(root, spec);
    if (!measured) {
      limits[spec.name] = spec.total;
      reflected.add(spec.name);
      continue;
    }
    limits[spec.name] = measured.fit;
    if (measured.uncut) uncut[spec.name] = measured.uncut;
    else delete uncut[spec.name];
    if (measured.fit >= measured.rendered) reflected.add(spec.name);
  }
  return { limits, deferred, uncut };
}

function withoutDependents(
  boxes: readonly KdsFitBox[],
  limits: Record<string, number>,
  changed: string,
): Record<string, number> {
  const next = { ...limits };
  for (const other of boxes) {
    if (other.after === changed) delete next[other.name];
  }
  return next;
}

type VerifyInput = {
  limits: Record<string, number>;
  shrunk: readonly string[];
  uncut: Readonly<Record<string, UncutMeasure>>;
  rechecked: readonly string[];
  overfull: readonly string[];
};

type VerifyResult = {
  limits: Record<string, number>;
  shrunk: string[];
  rechecked: string[];
  overfull: string[];
};

/**
 * Fixes the first overflow found, then recounts a cut box with its real door,
 * then lets a warm box grow; null: final.
 */
function verifyPass(
  root: HTMLElement,
  boxes: readonly KdsFitBox[],
  warm: ReadonlySet<string>,
  input: VerifyInput,
): VerifyResult | null {
  const { limits, shrunk, uncut } = input;
  const rechecked = [...input.rechecked];
  const overfull = [...input.overfull];
  for (const spec of boxes) {
    const current = limits[spec.name];
    if (current === undefined || !overflows(root, spec)) continue;
    const folded = (boxOf(root, spec.name)?.getClientRects().length ?? 1) === 0;
    if (current > 0 && !folded) {
      const measured = measureBox(root, spec);
      const next = Math.max(0, measured ? Math.min(measured.fit, current - 1) : current - 1);
      return {
        limits: withoutDependents(boxes, { ...limits, [spec.name]: next }, spec.name),
        shrunk: [...shrunk, spec.name],
        rechecked,
        overfull,
      };
    }
    const donor = spec.yieldTo;
    if (donor && (limits[donor] ?? 0) > 0) {
      const donorAxis = boxes.find((other) => other.name === donor)?.axis;
      if (donorAxis && donorAxis !== spec.axis) {
        // A row of entries across the other axis only gives back height when
        // it is emptied: one card less on the pass rail frees no vertical
        // pixel. Every other box was measured in the old, shorter geometry,
        // so all of them measure again: the height the rail gave up goes back
        // to the AGORA item list and to the side column, never to empty space.
        return { limits: { [donor]: 0 }, shrunk: [...shrunk, donor], rechecked: [], overfull };
      }
      return {
        limits: withoutDependents(boxes, { ...limits, [donor]: limits[donor] - 1 }, donor),
        shrunk: [...shrunk, donor],
        rechecked,
        overfull,
      };
    }
    // Nothing left to cut or to yield: what still overflows is protection
    // (a kept ticket beyond the count, here or on the donor). It gives way.
    const crowded = [spec.name, ...(donor ? [donor] : [])].filter((name) => !overfull.includes(name));
    if (crowded.length > 0) {
      const donorAxis = donor ? boxes.find((other) => other.name === donor)?.axis : undefined;
      const crossAxis = Boolean(donor && donorAxis && donorAxis !== spec.axis);
      return {
        limits: crossAxis && donor ? { [donor]: 0 } : { ...limits },
        shrunk: [...shrunk],
        rechecked: crossAxis ? [] : rechecked,
        overfull: [...overfull, ...crowded],
      };
    }
  }
  for (const spec of boxes) {
    const current = limits[spec.name];
    const measured = uncut[spec.name];
    if (current === undefined || !measured || current >= spec.total) continue;
    if (shrunk.includes(spec.name) || rechecked.includes(spec.name)) continue;
    rechecked.push(spec.name);
    const exact = recountWithDoor(root, spec, measured, current);
    if (exact === null) continue;
    return {
      limits: withoutDependents(boxes, { ...limits, [spec.name]: exact }, spec.name),
      shrunk: [...shrunk],
      rechecked,
      overfull,
    };
  }
  for (const spec of boxes) {
    const current = limits[spec.name];
    if (!warm.has(spec.name) || shrunk.includes(spec.name)) continue;
    if (current === undefined || current < 1 || current >= spec.total) continue;
    if (!roomForOneMore(root, spec, current)) continue;
    return {
      limits: withoutDependents(boxes, { ...limits, [spec.name]: current + 1 }, spec.name),
      shrunk: [...shrunk],
      rechecked,
      overfull,
    };
  }
  return rechecked.length > input.rechecked.length
    ? { limits, shrunk: [...shrunk], rechecked, overfull }
    : null;
}

export function useKdsFit(
  rootRef: RefObject<HTMLElement | null>,
  contentKey: string,
  boxes: readonly KdsFitBox[],
  options: { warm?: readonly string[] } = {},
): KdsFit {
  const [state, setState] = useState<FitState | null>(null);
  const [sizeTick, setSizeTick] = useState(0);
  const key = `${contentKey}#${sizeTick}`;
  const current = state && state.key === key ? state : null;
  const warmNames = options.warm;
  const watched = useRef<SizeWatch | null>(null);

  // `boxes` is rebuilt on every render, so this runs after every commit on
  // purpose: the DOM is the source of the sizes, not the props.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const warm = new Set(warmNames ?? []);
    if (!state || state.key !== key) {
      const known: Record<string, number> = {};
      for (const spec of boxes) {
        const previous = warmLimitOf(warmNames, state, key, sizeTick, spec.name);
        if (previous !== null) known[spec.name] = Math.min(previous, spec.total);
      }
      const pass = atRest(root, () => measurePass(root, boxes, known));
      setState({
        key,
        sizeTick,
        limits: pass.limits,
        phase: pass.deferred ? "measure" : "verify",
        passes: 0,
        shrunk: [],
        uncut: pass.uncut,
        rechecked: [],
        overfull: [],
      });
      return;
    }
    // A box can appear only once another one is cut (the Fluxo card that
    // fills a column): it is measured before anything is verified.
    const unmeasured = boxes.some((spec) => state.limits[spec.name] === undefined);
    if ((state.phase === "measure" || unmeasured) && state.passes < MAX_PASSES * 2) {
      const pass = atRest(root, () => measurePass(root, boxes, state.limits, state.uncut));
      setState({
        ...state,
        limits: pass.limits,
        uncut: pass.uncut,
        phase: pass.deferred ? "measure" : "verify",
        passes: state.passes + 1,
      });
      return;
    }
    const fixed =
      state.passes < MAX_PASSES
        ? atRest(root, () => verifyPass(root, boxes, warm, state))
        : null;
    if (fixed) {
      const missing = boxes.some((spec) => fixed.limits[spec.name] === undefined);
      setState({
        ...state,
        limits: fixed.limits,
        shrunk: fixed.shrunk,
        rechecked: fixed.rechecked,
        overfull: fixed.overfull,
        phase: missing ? "measure" : "verify",
        passes: state.passes + 1,
      });
      return;
    }
    if (state.phase !== "done") {
      setState({ ...state, phase: "done" });
      return;
    }
    watchSettledSizes(root, boxes, watched, () => setSizeTick((tick) => tick + 1));
  }, [rootRef, state, key, sizeTick, boxes, warmNames]);

  useEffect(
    () => () => {
      watched.current?.observer.disconnect();
      watched.current = null;
    },
    [],
  );

  return {
    limit: (name) =>
      current
        ? (current.limits[name] ?? null)
        : warmLimitOf(warmNames, state, key, sizeTick, name),
    overfull: (name) => current?.overfull.includes(name) ?? false,
    settled: current?.phase === "done",
  };
}

/**
 * The count a warm box starts a new content with: what it showed before, when
 * the size did not change and it showed at least one entry (from zero there is
 * nothing on screen to estimate a growth with, so it measures uncut).
 */
function warmLimitOf(
  warmNames: readonly string[] | undefined,
  state: FitState | null,
  key: string,
  sizeTick: number,
  name: string,
): number | null {
  if (!state || state.key === key || state.sizeTick !== sizeTick) return null;
  if (!warmNames?.includes(name)) return null;
  const previous = state.limits[name];
  return previous !== undefined && previous >= 1 ? previous : null;
}

/**
 * Rects are read at the END of every finite animation in the view: a card
 * arriving (`kds-arrive`) or a FLIP in flight would otherwise be measured
 * mid-air, and a row that looks 10px higher than where it lands would be
 * taken as fitting. The seek is undone before anything paints.
 */
function atRest<T>(root: HTMLElement, read: () => T): T {
  const seeked: [Animation, CSSNumberish][] = [];
  if (typeof root.getAnimations === "function") {
    for (const animation of root.getAnimations({ subtree: true })) {
      const end = animation.effect?.getComputedTiming().endTime;
      const time = animation.currentTime;
      if (typeof end !== "number" || !Number.isFinite(end) || time === null) continue;
      seeked.push([animation, time]);
      animation.currentTime = end;
    }
  }
  try {
    return read();
  } finally {
    for (const [animation, time] of seeked) animation.currentTime = time;
  }
}

/** Layout size, blind to transforms (a card mid-FLIP keeps its box). */
function sizeOf(target: Element): string {
  const element = target as HTMLElement;
  return `${element.offsetWidth}x${element.offsetHeight}`;
}

type SizeWatch = { observer: ResizeObserver; sizes: Map<Element, string> };

/**
 * A size change that no content change explains (window, a message band
 * above the board) measures again. Sizes are compared with the ones the
 * settled layout had, so the fit's own passes never re-trigger it.
 */
function watchSettledSizes(
  root: HTMLElement,
  boxes: readonly KdsFitBox[],
  watched: { current: SizeWatch | null },
  remeasure: () => void,
) {
  if (typeof ResizeObserver === "undefined") return;
  const targets = [root, ...boxes.map((spec) => boxOf(root, spec.name))].filter(
    (target): target is HTMLElement => target !== null,
  );
  const sizes = new Map<Element, string>();
  for (const target of targets) sizes.set(target, sizeOf(target));
  const previous = watched.current;
  if (previous && sameTargets(previous.sizes, sizes)) {
    previous.sizes = sizes;
    return;
  }
  previous?.observer.disconnect();
  const entry: SizeWatch = {
    sizes,
    observer: new ResizeObserver((records) => {
      for (const record of records) {
        const known = watched.current?.sizes.get(record.target);
        if (known !== undefined && known !== sizeOf(record.target)) {
          remeasure();
          return;
        }
      }
    }),
  };
  for (const target of targets) entry.observer.observe(target);
  watched.current = entry;
}

function sameTargets(a: Map<Element, string>, b: Map<Element, string>): boolean {
  if (a.size !== b.size) return false;
  for (const target of b.keys()) if (!a.has(target)) return false;
  return true;
}
