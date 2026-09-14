import { useLayoutEffect, useRef, type RefObject } from "react";
import {
  arrivedIds,
  availableFlipSlots,
  cancelFlips,
  decideFlip,
  hasFlyingFlips,
  planFlip,
  playFlip,
  readFlipSnapshot,
  type FlipSnapshot,
  type FlipTiming,
} from "./flip";

export type FlipArrivalPlayback = {
  cancel: () => void;
  isRunning: () => boolean;
};

export type UseFlipOptions = {
  /** Attribute that carries the stable id, e.g. `data-flip-id`. */
  attribute: string;
  /** Changes only on a real operational event (ids plus statuses). */
  eventKey: string;
  /** View, filters, page or mode: a change re-measures and never animates. */
  layoutKey: string;
  timing: FlipTiming;
  /** False while a fit pass is about to render again; motion waits for it. */
  settled?: boolean;
  /** Ids that must win a slot inside the cap (the element the operator touched). */
  priorityIds?: readonly string[];
  /** Ids that appeared in the same layout, after the first measured commit. */
  onArrive?: (ids: string[], root: HTMLElement, slots: number) => void | FlipArrivalPlayback;
};

/**
 * Plays the FLIP after every commit whose `eventKey` changed while
 * `layoutKey` stayed. Mount, view switches, filters and refetches that change
 * nothing never animate. Runs after every commit on purpose (no dependency
 * list): the DOM is the source of the rects, not the props.
 */
export function useFlip(rootRef: RefObject<HTMLElement | null>, options: UseFlipOptions): void {
  const snapshot = useRef<FlipSnapshot | null>(null);
  const keys = useRef<{ eventKey: string; layoutKey: string } | null>(null);
  const observed = useRef<{
    root: HTMLElement;
    attribute: string;
    settled: boolean;
    observer: ResizeObserver | null;
  } | null>(null);
  const arrival = useRef<FlipArrivalPlayback | null>(null);

  useLayoutEffect(
    () => () => {
      observed.current?.observer?.disconnect();
      if (observed.current) cancelFlips(observed.current.root);
      arrival.current?.cancel();
      arrival.current = null;
      observed.current = null;
      snapshot.current = null;
      keys.current = null;
    },
    [],
  );

  useLayoutEffect(() => {
    const root = rootRef.current;
    const { attribute, eventKey, layoutKey, timing, priorityIds, onArrive } = options;
    watchResize(root, attribute, options.settled ?? true);
    if (!root) {
      snapshot.current = null;
      keys.current = null;
      return;
    }
    if (keys.current && keys.current.layoutKey !== layoutKey) {
      // A filter/page switch must stop the old choreography immediately,
      // even while the new query is still returning placeholder data.
      cancelFlips(root);
      arrival.current?.cancel();
      arrival.current = null;
      snapshot.current = null;
      keys.current = null;
    }
    const decision = decideFlip({
      settled: options.settled ?? true,
      previous: keys.current,
      eventKey,
      layoutKey,
      flying: hasFlyingFlips(root) || Boolean(arrival.current?.isRunning()),
    });
    if (decision === "wait") return;
    if (decision === "keep") {
      keys.current = { eventKey, layoutKey };
      return;
    }
    if (decision === "rebase" || decision === "refresh") {
      if (decision === "rebase") {
        cancelFlips(root);
        arrival.current?.cancel();
        arrival.current = null;
      }
      snapshot.current = readFlipSnapshot(root, attribute);
      keys.current = { eventKey, layoutKey };
      return;
    }
    const before = snapshot.current ?? new Map();
    cancelFlips(root);
    arrival.current?.cancel();
    arrival.current = null;
    const after = readFlipSnapshot(root, attribute);
    snapshot.current = after;
    keys.current = { eventKey, layoutKey };
    const budget = availableFlipSlots(root);
    const started = playFlip(root, attribute, planFlip(before, after, { priority: priorityIds, cap: budget }), timing);
    const arrived = arrivedIds(before, after);
    if (arrived.length > 0) arrival.current = onArrive?.(arrived, root, Math.max(0, budget - started.length)) ?? null;
  });

  // A resize moves everything without an event: re-measure, unless a move is
  // flying (its rects would be mid-air; the commit already stored the final
  // ones). The root may mount late or be replaced, so the watch follows it.
  function watchResize(root: HTMLElement | null, attribute: string, settled: boolean) {
    if (observed.current?.root === root && observed.current.attribute === attribute) {
      observed.current.settled = settled;
      return;
    }
    observed.current?.observer?.disconnect();
    if (observed.current) cancelFlips(observed.current.root);
    arrival.current?.cancel();
    arrival.current = null;
    observed.current = null;
    snapshot.current = null;
    keys.current = null;
    if (!root) return;
    observed.current = { root, attribute, settled, observer: null };
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (
        observed.current?.root !== root || observed.current.attribute !== attribute ||
        !observed.current.settled || !keys.current || hasFlyingFlips(root) || arrival.current?.isRunning()
      ) return;
      snapshot.current = readFlipSnapshot(root, attribute);
    });
    observer.observe(root);
    observed.current.observer = observer;
  }
}
