import { useLayoutEffect, useRef, type RefObject } from "react";
import {
  FLIP_CAP,
  cancelFlips,
  flipMotionAllowed,
  hasFlyingFlips,
  planFlip,
  playFlip,
  readDurationToken,
  readEasingToken,
  readFlipSnapshot,
  trackFlipAnimation,
  type FlipBox,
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

type Curve = KdsMoveCurve | "drawer" | "exit";

const CURVES: Record<Curve, [string, number, string, string]> = {
  standard: ["--ros-duration-base", 220, "--ros-ease-standard", "cubic-bezier(0.2, 0, 0, 1)"],
  spring: ["--ros-duration-spring", 480, "--ros-ease-spring", "cubic-bezier(0.34, 1.3, 0.64, 1)"],
  drawer: ["--ros-duration-drawer", 520, "--ros-ease-drawer", "cubic-bezier(0.22, 1.1, 0.36, 1)"],
  // The mockup's exit is 200ms; there is no 200ms token, only the curve.
  exit: ["", 200, "--ros-ease-exit", "cubic-bezier(0.4, 0, 1, 1)"],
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

// The ghost is not the ticket: a lookup by ticket id (the board scrolling to a
// focused ticket) must never land on the copy that is fading out.
const GHOST_STRIPPED = [
  KDS_FLIP_ATTRIBUTE,
  "data-kds-ticket-id",
  "data-kds-pass-tickets",
  "data-kds-fit-item",
  "data-kds-fit-more",
  "data-kds-fit-box",
  "id",
];

/** A still copy of what is on screen, ready to fade out if it leaves. */
function copyForExit(element: HTMLElement): HTMLElement {
  const copy = element.cloneNode(true) as HTMLElement;
  for (const node of [copy, ...copy.querySelectorAll<HTMLElement>("*")]) {
    for (const name of GHOST_STRIPPED) node.removeAttribute(name);
    node.classList.remove("is-recent", "is-just-late");
  }
  copy.classList.add("kds-ghost");
  copy.setAttribute("aria-hidden", "true");
  copy.setAttribute("inert", "");
  return copy;
}

/**
 * The mockup's exit: a ticket that leaves the screen (delivered, or pushed
 * behind a "+K" door) fades and slides 16px where it was, instead of
 * vanishing. It is a still copy laid over the board for 200ms: the real
 * element is already gone, and the copy carries no fit or FLIP identity.
 */
function playExits(
  root: HTMLElement,
  exits: readonly string[],
  rects: FlipSnapshot,
  copies: ReadonlyMap<string, HTMLElement>,
  timing: FlipTiming,
) {
  if (exits.length === 0 || !flipMotionAllowed(root.ownerDocument)) return;
  for (const id of exits) {
    const copy = copies.get(id);
    const rect: FlipBox | undefined = rects.get(id);
    if (!copy || !rect) continue;
    Object.assign(copy.style, {
      position: "absolute",
      left: `${rect.left - root.clientLeft}px`,
      top: `${rect.top - root.clientTop}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      margin: "0",
      pointerEvents: "none",
      zIndex: "3",
    });
    root.appendChild(copy);
    const animation = animateSafely(
      copy,
      [
        { opacity: 1, transform: "none" },
        { opacity: 0, transform: "translateX(16px)" },
      ],
      timing,
      "forwards",
    );
    if (!animation) {
      copy.remove();
      continue;
    }
    const stop = trackFlipAnimation(root, copy, animation, () => {
      window.clearTimeout(timeout);
      copy.remove();
    });
    const timeout = window.setTimeout(stop, timing.duration + 120);
  }
}

/**
 * The kitchen's FLIP: the shared `useFlip` plus what only the KDS has, the
 * curve chosen per event, the travel into the pass rail, the exit of what
 * leaves the screen and the arrival of what enters the visible slice, all
 * inside one budget of 8 moving elements per event.
 */
export function useKdsMotion(rootRef: RefObject<HTMLElement | null>, options: KdsMotionOptions) {
  const statuses = useRef<Map<string, string> | null>(null);
  const touchedAt = useRef(new Map<string, number>());
  const snapshot = useRef<FlipSnapshot | null>(null);
  const copies = useRef(new Map<string, HTMLElement>());
  const settledKeys = useRef<{ event: string; layout: string } | null>(null);
  const planned = useRef<{ motion: KdsEventMotion; rects: FlipSnapshot; copies: Map<string, HTMLElement> } | null>(null);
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
      copies.current = new Map();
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
        rects: before,
        copies: copies.current,
        motion: planKdsEventMotion({
          before,
          after: now,
          flipMoves: planFlip(before, now, { priority: priorityIds }),
          readyTickets: travelToPass ? tickets.filter((vm) => vm.status === "READY") : null,
          cap: FLIP_CAP,
        }),
      };
    }
    snapshot.current = now;
    const next = new Map<string, HTMLElement>();
    for (const element of root.querySelectorAll<HTMLElement>(`[${KDS_FLIP_ATTRIBUTE}]`)) {
      const id = element.getAttribute(KDS_FLIP_ATTRIBUTE);
      if (id && !next.has(id)) next.set(id, copyForExit(element));
    }
    copies.current = next;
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
      const { travels, exits, arrivalSlots } = plan.motion;
      if (travels.length > 0) playFlip(root, KDS_FLIP_ATTRIBUTE, travels, curveTiming(root, "drawer"));
      playExits(root, exits, plan.rects, plan.copies, curveTiming(root, "exit"));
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
