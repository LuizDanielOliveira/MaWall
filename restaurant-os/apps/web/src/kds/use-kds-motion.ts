import { useLayoutEffect, useRef, type RefObject } from "react";
import {
  FLIP_CAP,
  availableFlipSlots,
  cancelFlips,
  flipMotionAllowed,
  hasFlyingFlips,
  planFlip,
  playFlip,
  readDurationToken,
  readEasingToken,
  readFlipSnapshot,
  trackFlipAnimation,
  type FlipSnapshot,
  type FlipTiming,
} from "../ui/flip";
import { useFlip } from "../ui/use-flip";
import {
  KDS_FLIP_ATTRIBUTE,
  KDS_TOUCH_WINDOW_MS,
  kdsMotionEventKey,
  kdsMoveCurve,
  kdsTicketFlipId,
  planKdsEventMotion,
  type KdsEventMotion,
  type KdsMoveCurve,
} from "./kds-motion";

type MotionTicket = { id: string; status: string; orderId: string };

export type KdsMotionOptions = {
  tickets: readonly MotionTicket[];
  pending: ReadonlyMap<string, { action: string }>;
  busyTicketId: string | null;
  /** View, mode, filters, station, page offsets: a change never animates. */
  layoutKey: string;
  /** False while the fit still has a pass to render. */
  settled: boolean;
  /** Foco: a READY ticket flies into its order's card on the pass rail. */
  travelToPass?: boolean;
};

type Curve = KdsMoveCurve | "drawer";

const CURVES: Record<Curve, [string, number, string, string]> = {
  standard: ["--ros-duration-base", 220, "--ros-ease-standard", "cubic-bezier(0.2, 0, 0, 1)"],
  spring: ["--ros-duration-spring", 480, "--ros-ease-spring", "cubic-bezier(0.34, 1.3, 0.64, 1)"],
  drawer: ["--ros-duration-drawer", 520, "--ros-ease-drawer", "cubic-bezier(0.22, 1.1, 0.36, 1)"],
};

function curveTiming(root: HTMLElement | null, curve: Curve): FlipTiming {
  const [durationToken, durationMs, easingToken, fallback] = CURVES[curve];
  if (!root) return { duration: durationMs, easing: fallback, fallbackEasing: fallback };
  return {
    duration: durationToken ? readDurationToken(root, durationToken, durationMs) : durationMs,
    easing: readEasingToken(root, easingToken, fallback),
    fallbackEasing: fallback,
  };
}

function animateSafely(element: HTMLElement, frames: Keyframe[], timing: FlipTiming, fill: FillMode) {
  if (typeof element.animate !== "function") return null;
  for (const easing of [timing.easing, timing.fallbackEasing ?? "ease-out"]) {
    try {
      return element.animate(frames, { duration: timing.duration, easing, fill });
    } catch {
      // An easing the engine rejects must never break the commit.
    }
  }
  return null;
}

/**
 * Tickets that appeared in the visible slice because of an event (the gap
 * above them closed, the cut moved) fade in where they land. A ticket that is
 * NEW already arrives through its CSS (`is-recent`) and is left alone.
 */
function playArrivals(root: HTMLElement, ids: readonly string[], slots: number, timing: FlipTiming) {
  if (ids.length === 0 || slots <= 0 || !flipMotionAllowed(root.ownerDocument)) return;
  const wanted = new Set(ids);
  let played = 0;
  for (const element of root.querySelectorAll<HTMLElement>(`[${KDS_FLIP_ATTRIBUTE}]`)) {
    if (played >= slots) break;
    const id = element.getAttribute(KDS_FLIP_ATTRIBUTE);
    if (!id || !wanted.has(id) || element.classList.contains("is-recent")) continue;
    wanted.delete(id);
    const frames: Keyframe[] = [
      { opacity: 0, transform: "translateY(8px)" },
      { opacity: 1, transform: "none" },
    ];
    const animation = animateSafely(element, frames, timing, "none");
    if (animation) {
      trackFlipAnimation(root, element, animation);
      played += 1;
    }
  }
}

/**
 * The kitchen's FLIP: the shared `useFlip` plus what only the KDS has, the
 * curve chosen per event, travel into the pass rail and arrivals. The board's
 * persistent ExitPresence owns departures, including the last ticket, and
 * reserves its slots before neighbours can consume the event's budget.
 */
export function useKdsMotion(rootRef: RefObject<HTMLElement | null>, options: KdsMotionOptions) {
  const statuses = useRef<Map<string, string> | null>(null);
  const touchedAt = useRef(new Map<string, number>());
  const snapshot = useRef<FlipSnapshot | null>(null);
  const settledKeys = useRef<{ event: string; layout: string } | null>(null);
  const planned = useRef<{ motion: KdsEventMotion } | null>(null);
  const arrived = useRef<string[]>([]);
  const measuredRoot = useRef<HTMLElement | null>(null);

  const { tickets, pending, busyTicketId, layoutKey, settled, travelToPass } = options;
  const eventKey = kdsMotionEventKey(tickets, pending);
  const curve = kdsMoveCurve(statuses.current, tickets, touchedAt.current, Date.now());
  const priorityIds = [...(busyTicketId ? [busyTicketId] : []), ...pending.keys()].map(
    kdsTicketFlipId,
  );

  // Before the FLIP runs: the rects of this settled layout and the plan for
  // what the FLIP alone cannot show. Read here because once the FLIP starts
  // the moving elements report mid-air rects.
  useLayoutEffect(() => {
    planned.current = null;
    const root = rootRef.current;
    if (measuredRoot.current !== root || (settledKeys.current && settledKeys.current.layout !== layoutKey)) {
      snapshot.current = null;
      settledKeys.current = null;
      measuredRoot.current = root;
    }
    if (!root || !settled) return;
    const last = settledKeys.current;
    // A clock/selection/refetch commit during a move sees transformed rects.
    // Keep the settled geometry until an actual event, then cancel old motion
    // before measuring the new layout (the shared FLIP runs after this effect).
    if (last?.event === eventKey && hasFlyingFlips(root)) return;
    cancelFlips(root);
    const now = readFlipSnapshot(root, KDS_FLIP_ATTRIBUTE);
    const before = snapshot.current;
    if (before && last && last.layout === layoutKey && last.event !== eventKey) {
      planned.current = {
        motion: planKdsEventMotion({
          before,
          after: now,
          flipMoves: planFlip(before, now, { priority: priorityIds, cap: availableFlipSlots(root) }),
          readyTickets: travelToPass ? tickets.filter((vm) => vm.status === "READY") : null,
          cap: Math.min(FLIP_CAP, availableFlipSlots(root)),
        }),
      };
    }
    snapshot.current = now;
  });

  useFlip(rootRef, {
    attribute: KDS_FLIP_ATTRIBUTE,
    eventKey,
    layoutKey,
    timing: curveTiming(rootRef.current, curve),
    settled,
    priorityIds,
    onArrive: (ids) => {
      arrived.current = ids;
    },
  });

  useLayoutEffect(() => {
    const plan = planned.current;
    const ids = arrived.current;
    planned.current = null;
    arrived.current = [];
    const stamp = Date.now();
    for (const [id, touched] of touchedAt.current) {
      if (stamp - touched > KDS_TOUCH_WINDOW_MS) touchedAt.current.delete(id);
    }
    if (busyTicketId) touchedAt.current.set(busyTicketId, stamp);
    for (const id of pending.keys()) touchedAt.current.set(id, stamp);
    const root = rootRef.current;
    if (!root || !settled) return;
    if (plan) {
      const { travels, arrivalSlots } = plan.motion;
      if (travels.length > 0) playFlip(root, KDS_FLIP_ATTRIBUTE, travels, curveTiming(root, "drawer"));
      const targets = new Set(travels.map((travel) => travel.id));
      playArrivals(
        root,
        ids.filter((id) => !targets.has(id)),
        arrivalSlots,
        curveTiming(root, "standard"),
      );
    }
    statuses.current = new Map(tickets.map((vm) => [vm.id, vm.status]));
    settledKeys.current = { event: eventKey, layout: layoutKey };
  });
}
