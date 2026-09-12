/**
 * WHAT FITS ON A KDS SCREEN, as pure arithmetic (12/09/2026).
 *
 * Owner rule for operation screens: no scroll. What does not fit is cut in
 * React (never with the `hidden` attribute) and ANNOUNCED on screen ("2 de 8",
 * "+6 na fila"). The numbers come from the DOM: the hook in `use-kds-fit.ts`
 * reads the rendered rects and hands them to these functions. Without a
 * measurement (server render, tests) nothing is cut.
 *
 * Lesson kept from the Orders attempt: extents are built from rects (top of an
 * item to the top of the next one, so the gap travels with the item), never
 * from a height plus a gap read from CSS.
 */

export type KdsFitAxis = "x" | "y";

export type KdsFitRect = { start: number; end: number };

/**
 * Extents of consecutive rendered items: item i spans from its start to the
 * start of item i + 1 (gap included); the last one is its own size.
 */
export function fitExtents(rects: readonly KdsFitRect[]): number[] {
  return rects.map((rect, index) =>
    index < rects.length - 1
      ? Math.max(0, rects[index + 1].start - rect.start)
      : Math.max(0, rect.end - rect.start),
  );
}

const FIT_EPSILON = 0.5;

/**
 * The largest k (0..n) such that the first k items plus what must follow them
 * fit in `available`. `after(k)` is the space the screen needs once k items
 * are shown: the "+K" door when something is left out, or the zone below.
 */
export function fitCount(
  available: number,
  extents: readonly number[],
  after: (visible: number) => number = () => 0,
): number {
  const n = extents.length;
  let used = 0;
  let best = after(0) <= available + FIT_EPSILON ? 0 : -1;
  for (let k = 1; k <= n; k += 1) {
    used += extents[k - 1];
    // For k < n the extent already carries the gap after item k - 1, so the
    // door sits right after it; for k === n the last extent is the bare size.
    if (used + after(k) <= available + FIT_EPSILON) best = k;
  }
  return Math.max(0, best);
}

/**
 * The first `limit` entries of `list`, with every protected id kept inside
 * the slice (selected, pending, busy, focused: what the operator touched or
 * is looking at, plus the first arrival of the zone, see `arrivalKeep`).
 * `prefer` (tickets that just arrived) take the free slots before the others.
 * Order is preserved: a protected entry takes the place of the last
 * unprotected one, it never jumps the queue. More protected entries than
 * slots: all of them stay (the view makes room or the fit shrinks the rest).
 * `limit === null` means "not measured": everything is shown.
 */
export function selectVisible<T>(
  list: readonly T[],
  idOf: (entry: T) => string,
  limit: number | null,
  keep: ReadonlySet<string>,
  prefer: ReadonlySet<string> = new Set(),
): T[] {
  if (limit === null || limit >= list.length) return [...list];
  const kept = list.filter((entry) => keep.has(idOf(entry))).length;
  let room = Math.max(0, limit - kept);
  const preferred = new Set<string>();
  for (const entry of list) {
    if (room <= 0) break;
    const id = idOf(entry);
    if (!keep.has(id) && prefer.has(id)) {
      preferred.add(id);
      room -= 1;
    }
  }
  return list.filter((entry) => {
    const id = idOf(entry);
    if (keep.has(id) || preferred.has(id)) return true;
    if (room <= 0) return false;
    room -= 1;
    return true;
  });
}

/**
 * Who a zone protects: the operator's set (`keep`) plus the FIRST ticket of
 * the zone that just arrived. The arrival is never behind a door (the fit
 * makes room for it: A SEGUIR gives its slot to the FILA, a Fluxo page shows
 * it), and a burst of arrivals takes every slot the zone has through
 * `prefer`, the rest announced. Protecting every arrival of a burst would
 * render more tickets than fit and cut them silently (12/09/2026: the
 * demonstration queue arrives all at once and no column could cut).
 */
export function arrivalKeep<T>(
  list: readonly T[],
  idOf: (entry: T) => string,
  keep: ReadonlySet<string>,
  arrived: ReadonlySet<string>,
): Set<string> {
  const zone = new Set(keep);
  const first = list.find((entry) => arrived.has(idOf(entry)));
  if (first) zone.add(idOf(first));
  return zone;
}

export type KdsPage<T> = {
  /** Entries on screen, in list order. */
  visible: T[];
  /** Entries left out (before and after the page). */
  hidden: number;
  /** Where the page really starts (an offset past the end wraps to 0). */
  start: number;
  /** Offset of the next page; always past `start`, `list.length` at the end. */
  nextStart: number;
  /** The page shows the last entries: the door leads back to the start. */
  atEnd: boolean;
  /**
   * The last entry on screen when the page shows more entries than fit (the
   * floor of one entry per page, or protected entries): its item list is the
   * part that gives way. null when everything on the page fits whole.
   */
  fill: T | null;
};

/**
 * A column that pages IN PLACE: the door shows the next slice and, from the
 * last one, returns to the first. Protected entries stay on screen on every
 * page. `limit` is how many entries of the page fit (null: all).
 *
 * A page is never empty: when not even its first entry fits whole, that entry
 * is still shown (`fill`, its items cut and counted) so the column never
 * reads "0 de N" and the door always moves forward.
 */
export function pageSlice<T>(
  list: readonly T[],
  idOf: (entry: T) => string,
  offset: number,
  limit: number | null,
  keep: ReadonlySet<string>,
  prefer: ReadonlySet<string> = new Set(),
): KdsPage<T> {
  const start = offset > 0 && offset < list.length ? offset : 0;
  const window = list.slice(start);
  // A protected entry from an earlier page takes one of this page's slots.
  const keptBefore = list.slice(0, start).filter((entry) => keep.has(idOf(entry)));
  const windowLimit =
    limit === null
      ? null
      : Math.max(window.length > 0 ? 1 : 0, limit - keptBefore.length);
  const inWindow = new Set(
    selectVisible(window, idOf, windowLimit, keep, prefer).map((entry) => idOf(entry)),
  );
  for (const entry of keptBefore) inWindow.add(idOf(entry));
  const visible = list.filter((entry) => inWindow.has(idOf(entry)));
  let nextStart = list.length;
  for (let index = 0; index < window.length; index += 1) {
    const id = idOf(window[index]);
    if (!inWindow.has(id) && !keep.has(id)) {
      nextStart = start + index;
      break;
    }
  }
  // The floor guarantees the first entry of the window is on screen, so the
  // next page starts past it; the guard keeps that true for any input.
  nextStart = Math.max(nextStart, Math.min(list.length, start + 1));
  return {
    visible,
    hidden: list.length - visible.length,
    start,
    nextStart,
    atEnd: nextStart >= list.length,
    fill:
      limit !== null && visible.length > Math.max(0, limit)
        ? visible[visible.length - 1]
        : null,
  };
}

/** Anything that changes the HEIGHT of a ticket on screen (not its clock). */
export function ticketFitSignature(vm: {
  id: string;
  status: string;
  priority: boolean;
  allergy: string | null;
  changedAfterSend: boolean;
  orderStations: readonly unknown[];
  ticket: {
    items?: readonly {
      orderItem?: { status?: string | null; cancelledAt?: string | null } | null;
    }[];
  };
}): string {
  const items = vm.ticket.items ?? [];
  const done = items.filter(
    (item) =>
      item.orderItem?.status === "READY" ||
      item.orderItem?.status === "DELIVERED",
  ).length;
  const cancelled = items.filter((item) => item.orderItem?.cancelledAt).length;
  return [
    vm.id,
    vm.status,
    items.length,
    done,
    cancelled,
    vm.priority ? 1 : 0,
    vm.allergy ? 1 : 0,
    vm.changedAfterSend ? 1 : 0,
    vm.orderStations.length,
  ].join(":");
}
