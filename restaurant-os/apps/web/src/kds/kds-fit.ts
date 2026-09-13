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
 * The protected ids of `list` a zone keeps, most important first. `keep` is
 * iterated in its order of priority (pending and busy, then the selected
 * ticket, then the first arrival: see `arrivalKeep`). Uncapped, all of them
 * stay; capped, only the first `slots`: nothing else is left to give height
 * (12/09/2026, verification 2: dropping EVERY protection at once took three
 * undo rows off the screen when a fourth ticket arrived).
 */
export function guardedIds<T>(
  list: readonly T[],
  idOf: (entry: T) => string,
  keep: Iterable<string>,
  slots: number | null = null,
): Set<string> {
  const present = new Set(list.map(idOf));
  const ordered = [...new Set(keep)].filter((id) => present.has(id));
  return new Set(slots === null ? ordered : ordered.slice(0, Math.max(0, slots)));
}

/**
 * The first `limit` entries of `list`, with every protected id kept inside
 * the slice (selected, pending, busy, focused: what the operator touched or
 * is looking at, plus the first arrival of the zone, see `arrivalKeep`).
 * `prefer` (tickets that just arrived) take the free slots before the others.
 * Order is preserved: a protected entry takes the place of the last
 * unprotected one, it never jumps the queue. More protected entries than
 * slots: all of them stay (the view makes room: another zone gives height),
 * unless `cap` says nothing is left to give, and then the most important
 * `limit` stay (the iteration order of `keep`). A measured slot is never left
 * empty: with `limit >= 1` the slice is never empty.
 * `limit === null` means "not measured": everything is shown.
 */
export function selectVisible<T>(
  list: readonly T[],
  idOf: (entry: T) => string,
  limit: number | null,
  keepAll: Iterable<string>,
  prefer: ReadonlySet<string> = new Set(),
  cap = false,
): T[] {
  if (limit === null || limit >= list.length) return [...list];
  const keep = guardedIds(list, idOf, keepAll, cap ? limit : null);
  const kept = keep.size;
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
  keep: Iterable<string>,
  arrived: ReadonlySet<string>,
): Set<string> {
  // The arrival comes last: it is the first protection to give way.
  const zone = new Set(keep);
  const first = list.find((entry) => arrived.has(idOf(entry)));
  if (first) zone.add(idOf(first));
  return zone;
}

/** A box that can give height to another one, as the fit sees it now. */
export type KdsFitDonor = {
  name: string;
  axis: KdsFitAxis;
  /** Entries it shows within its count. */
  limit: number;
  /** Entries it keeps whatever its count (a pass card in its undo window). */
  held: number;
  /** Its own protection is already capped at its count. */
  capped: boolean;
  /**
   * Emptying it (across the axis) would put one more entry of the box on
   * screen or end the overflow; a donor that would not is only asked last.
   */
  helps: boolean;
};

export type KdsFitStep =
  | { kind: "give"; donor: string }
  | { kind: "empty"; donor: string }
  | { kind: "compact" }
  | { kind: "cap" }
  | { kind: "cap-host"; host: string };

/** The box whose last entry holds this one (a column and its fill card). */
export type KdsFitHost = { name: string; guard: number; capped: boolean };

/**
 * What a box that shows zero entries and still overflows takes height from,
 * in order (12/09/2026, verification 2: dropping every protection at once
 * took three undo rows off the FILA when a fourth ticket arrived, and hid the
 * pass card being undone when a message band took 40px):
 *
 * 1. what nobody protects: a donor on the same axis gives one entry (A SEGUIR
 *    gives a slot to the FILA); a donor across the axis that holds no
 *    protected entry is emptied (a row of cards only frees height empty),
 *    when that height puts one more entry on screen;
 * 2. the box's own tighter layout (the AGORA in one row);
 * 3. its own protection, capped by priority (the view keeps the most
 *    important entries that fit and the box is measured again);
 * 4. a donor across the axis that holds protected entries (or whose
 *    height would not have put one more entry on screen before the cap);
 * 5. last, the box that holds this one (`host`): the item list of the Fluxo
 *    card that fills a column overflows at zero items, so the card's own head
 *    or action is cut by its edge. The column caps its protection by priority
 *    and the card goes behind the door, counted (13/09/2026, verification 4:
 *    a started arrival stayed on screen as a stub with its button cut).
 *
 * null: nothing is left (the overflow stays; the caller stops).
 */
export function zeroOverflowStep(
  box: {
    axis: KdsFitAxis;
    compact: boolean;
    compacted: boolean;
    guard: number;
    capped: boolean;
    host?: KdsFitHost | null;
  },
  donors: readonly KdsFitDonor[],
): KdsFitStep | null {
  // Height a donor takes across the axis: its entries, or the ones it holds.
  const occupies = (donor: KdsFitDonor) => donor.limit > 0 || (donor.held > 0 && !donor.capped);
  for (const donor of donors) {
    if (donor.axis === box.axis) {
      if (donor.limit > 0) return { kind: "give", donor: donor.name };
    } else if (donor.held === 0 && donor.helps && occupies(donor)) {
      return { kind: "empty", donor: donor.name };
    }
  }
  if (box.compact && !box.compacted) return { kind: "compact" };
  if (box.guard > 0 && !box.capped) return { kind: "cap" };
  for (const donor of donors) {
    if (donor.axis !== box.axis && occupies(donor)) return { kind: "empty", donor: donor.name };
  }
  if (box.host && box.host.guard > 0 && !box.host.capped) {
    return { kind: "cap-host", host: box.host.name };
  }
  return null;
}

/**
 * The ticket 'n' lands on when the one it chose cannot be on screen
 * (13/09/2026, verification 3: in Fluxo at 1280x640 the card in its undo
 * window takes the column, the next ticket stayed behind the door with no
 * selection mark, and Space marked it ready unseen). The next id after `from`
 * in list order, wrapping, that `shown` says is whole on screen; never `from`
 * itself. null: nothing else is on screen.
 */
export function nextShownId(
  ids: readonly string[],
  from: string | null,
  shown: (id: string) => boolean,
): string | null {
  const start = from === null ? -1 : ids.indexOf(from);
  for (let step = 1; step <= ids.length; step += 1) {
    const id = ids[(start + step) % ids.length];
    if (id !== from && shown(id)) return id;
  }
  return null;
}

export type KdsPage<T> = {
  /** Entries on screen, in list order. */
  visible: T[];
  /** Entries left out (before and after the page). */
  hidden: number;
  /** Where the page really starts (an offset past the end wraps to 0). */
  start: number;
  /** First omitted entry; may equal start before the operator begins paging. */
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
  keepAll: Iterable<string>,
  prefer: ReadonlySet<string> = new Set(),
  cap = false,
  browsing = false,
): KdsPage<T> {
  const start = offset > 0 && offset < list.length ? offset : 0;
  const window = list.slice(start);
  // A protected arrival can occupy the entire initial page. The first door
  // then opens at its first OMITTED entry, even index zero. Once the operator
  // is browsing, that entry owns a slot; protection cannot keep showing the
  // same last ticket while silently skipping every earlier one.
  const pageHead = browsing && window[0] ? idOf(window[0]) : null;
  let keep = guardedIds(list, idOf, pageHead ? [pageHead, ...keepAll] : keepAll);
  if (cap && limit !== null) {
    // Nothing left to give height: the most important protected entries take
    // the page's slots, and one slot stays for the page itself (the floor of
    // one entry per page keeps the door moving forward).
    const slots = Math.max(window.length > 0 ? 1 : 0, limit);
    const before = new Set(list.slice(0, start).map(idOf));
    const ordered = [...keep].slice(0, slots);
    keep = new Set(
      window.length > 0 && ordered.length === slots && ordered.every((id) => before.has(id))
        ? ordered.slice(0, slots - 1)
        : ordered,
    );
  }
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
  code?: string;
  tableLabel?: string;
  waiterName?: string | null;
  stationName?: string | null;
  orderStations: readonly unknown[];
  ticket: {
    items?: readonly {
      orderItem?: {
        status?: string | null;
        cancelledAt?: string | null;
        quantity?: number;
        notes?: string | null;
        product?: { name?: string } | null;
        modifiers?: readonly { nameSnapshot?: string }[];
      } | null;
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
    vm.allergy ?? "",
    vm.changedAfterSend ? 1 : 0,
    vm.orderStations.length,
    // Realtime can edit instructions without changing status or item count.
    // ResizeObserver sees the fixed list box, not the rows growing inside it.
    JSON.stringify([vm.code, vm.tableLabel, vm.waiterName, vm.stationName]),
    JSON.stringify(items.map((item) => [
      item.orderItem?.quantity,
      item.orderItem?.product?.name,
      item.orderItem?.notes,
      item.orderItem?.modifiers?.map((modifier) => modifier.nameSnapshot),
    ])),
  ].join(":");
}
