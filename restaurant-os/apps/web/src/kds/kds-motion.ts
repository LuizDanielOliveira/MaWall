import type { FlipMove, FlipSnapshot } from "../ui/flip";

/**
 * THE KITCHEN'S MOTION, as pure rules (12/09/2026).
 *
 * The shared FLIP (`ui/flip.ts`) moves anything that changed place. This
 * module says what a ticket IS for the FLIP (one id across Foco zones and
 * Fluxo columns, so it travels instead of popping), which commits are real
 * events, and which curve each event uses (approved mockup, 11/09/2026):
 * - "Iniciar", remote changes and neighbours closing a gap: 220ms standard;
 * - "Marcar pronto" confirmed on this screen: 480ms spring;
 * - the ticket flying into its order's card on the pass rail: 520ms drawer.
 */

export const KDS_FLIP_ATTRIBUTE = "data-kds-flip";

export function kdsTicketFlipId(ticketId: string): string {
  return `t:${ticketId}`;
}

export function kdsOrderFlipId(orderId: string): string {
  return `o:${orderId}`;
}

type MotionTicket = { id: string; status: string; orderId: string };

/**
 * Changes only on an operational event: which tickets are on the list, in
 * which order, in which state, and which ones wait inside an undo window.
 * The clock, a refetch that brings the same queue, a selection: no change.
 */
export function kdsMotionEventKey(
  tickets: readonly MotionTicket[],
  pending: ReadonlyMap<string, { action: string }>,
): string {
  const queue = tickets.map((vm) => `${vm.id}:${vm.status}`).join("|");
  const waiting = [...pending.entries()]
    .map(([id, entry]) => `${id}:${entry.action}`)
    .sort()
    .join("|");
  return `${queue}#${waiting}`;
}

export type KdsMoveCurve = "standard" | "spring";

/** An operator touch counts for the curve for this long after it happened. */
export const KDS_TOUCH_WINDOW_MS = 60_000;

/**
 * "Marcar pronto" confirmed here springs; everything else (start, a READY
 * that came from another screen, reorders) uses the standard curve.
 */
export function kdsMoveCurve(
  previous: ReadonlyMap<string, string> | null,
  tickets: readonly MotionTicket[],
  touchedAt: ReadonlyMap<string, number>,
  now: number,
): KdsMoveCurve {
  if (!previous) return "standard";
  for (const vm of tickets) {
    if (vm.status !== "READY") continue;
    const before = previous.get(vm.id);
    if (!before || before === "READY") continue;
    const touched = touchedAt.get(vm.id);
    if (touched !== undefined && now - touched <= KDS_TOUCH_WINDOW_MS) return "spring";
  }
  return "standard";
}

const SCALE_THRESHOLD = 0.08;

/** A travel is a FLIP move of the order's card that remembers its ticket. */
export type KdsPassTravel = FlipMove & { source: string };

/**
 * A ticket that left the zones because it is READY flies from where it was to
 * its order's card on the pass rail (mockup `travelTo`). One travel per order:
 * the first of its tickets that was on screen.
 */
export function planPassTravel(
  before: FlipSnapshot,
  after: FlipSnapshot,
  readyTickets: readonly { id: string; orderId: string }[],
  cap: number,
): KdsPassTravel[] {
  const moves: KdsPassTravel[] = [];
  const orders = new Set<string>();
  for (const vm of readyTickets) {
    if (moves.length >= cap) break;
    const ticketId = kdsTicketFlipId(vm.id);
    const orderId = kdsOrderFlipId(vm.orderId);
    if (orders.has(orderId)) continue;
    const from = before.get(ticketId);
    const to = after.get(orderId);
    if (!from || !to || after.has(ticketId)) continue;
    const rawSx = to.width > 0 ? from.width / to.width : 1;
    const rawSy = to.height > 0 ? from.height / to.height : 1;
    orders.add(orderId);
    moves.push({
      id: orderId,
      source: ticketId,
      dx: from.left - to.left,
      dy: from.top - to.top,
      sx: Math.abs(rawSx - 1) > SCALE_THRESHOLD ? rawSx : 1,
      sy: Math.abs(rawSy - 1) > SCALE_THRESHOLD ? rawSy : 1,
    });
  }
  return moves;
}

export type KdsEventMotion = {
  travels: KdsPassTravel[];
  /** Left the screen (delivered, or cut behind a "+K" door): fade where it was. */
  exits: string[];
  /** Arrivals may still use this many of the event's slots. */
  arrivalSlots: number;
};

/**
 * The event's extra motion beside the FLIP moves, inside ONE budget of `cap`
 * elements (the owner rule: at most 8 things move per event). Travels come
 * first (the operator's own action), then exits, then arrivals.
 */
export function planKdsEventMotion(input: {
  before: FlipSnapshot;
  after: FlipSnapshot;
  flipMoves: readonly FlipMove[];
  readyTickets: readonly { id: string; orderId: string }[] | null;
  cap: number;
}): KdsEventMotion {
  const { before, after, flipMoves, readyTickets, cap } = input;
  let budget = Math.max(0, cap - flipMoves.length);
  const moving = new Set(flipMoves.map((move) => move.id));
  const travels: KdsPassTravel[] = [];
  if (readyTickets) {
    // A card that already moves in the FLIP swaps that move for the travel:
    // it costs no extra slot.
    for (const travel of planPassTravel(before, after, readyTickets, cap)) {
      if (moving.has(travel.id)) travels.push(travel);
      else if (budget > 0) {
        travels.push(travel);
        budget -= 1;
      }
    }
  }
  const sources = new Set(travels.map((travel) => travel.source));
  const exits: string[] = [];
  for (const id of before.keys()) {
    if (budget <= 0) break;
    if (after.has(id) || sources.has(id)) continue;
    exits.push(id);
    budget -= 1;
  }
  return { travels, exits, arrivalSlots: budget };
}
