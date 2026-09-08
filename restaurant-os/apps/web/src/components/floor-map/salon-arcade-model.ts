import type { RestaurantTable } from '../../lib/api';
import type { StudioObject, StudioRoom } from './salon-studio-model';

/** A deliberately small illustrative crowd, independent of operational capacity. */
export const ARCADE_MAX_GUESTS = 6;
export const ARCADE_UNKNOWN_GUESTS = 2;

export type ArcadeTableGuests = {
  tableId: string;
  sessionId: string | null;
  groupId: string | null;
  active: boolean;
  /** A valid value from the current session, never the decorative fallback. */
  reportedCount: number | null;
  visualCount: number;
  guestIds: string[];
  /** Monotonic within a visit, so a returning guest cannot reuse an exit ID. */
  nextGuestIndex: number;
};

export type ArcadeGuestState = {
  hydrated: true;
  revision: number;
  tables: Record<string, ArcadeTableGuests>;
  /** Bounded visit identity cache for transfers delivered in separate snapshots. */
  recentDepartures: ArcadeTableGuests[];
};

export type ArcadeGuestEvent = {
  id: string;
  kind: 'arrival' | 'exit' | 'transfer';
  groupId: string;
  guestIds: string[];
  fromTableId: string | null;
  toTableId: string | null;
  /** These are illustration counts, not the reported party size. */
  beforeCount: number;
  afterCount: number;
};

type ObservedTable = {
  tableId: string;
  sessionId: string | null;
  active: boolean;
  reportedCount: number | null;
};

const ACTIVE_STATUSES = new Set<RestaurantTable['status']>([
  'OCCUPIED', 'WAITING_SERVICE', 'ORDER_IN_PROGRESS', 'WAITING_PAYMENT',
]);

function observeTable(table: RestaurantTable): ObservedTable {
  const sessionId = typeof table.currentSessionId === 'string' && table.currentSessionId.trim()
    ? table.currentSessionId : null;
  // Historic sessions must never supply a party size for another visit.
  const session = sessionId ? table.sessions?.find((candidate) => candidate.id === sessionId) : undefined;
  const active = ACTIVE_STATUSES.has(table.status) && (!session || session.status === 'OPEN');
  const partySize = session?.partySize;
  return {
    tableId: table.id, sessionId, active,
    reportedCount: active && typeof partySize === 'number' && Number.isSafeInteger(partySize) && partySize > 0
      ? partySize : null,
  };
}

function inactiveTable(table: ObservedTable): ArcadeTableGuests {
  return {
    tableId: table.tableId, sessionId: table.sessionId, groupId: null,
    active: false, reportedCount: null, visualCount: 0, guestIds: [], nextGuestIndex: 0,
  };
}

/** Stable appearance index; it is intentionally distinct from the current seat. */
export function arcadeGuestIndex(guestId: string): number {
  const index = Number(/:guest:(\d+)$/.exec(guestId)?.[1]);
  return Number.isSafeInteger(index) && index >= 0 ? index : 0;
}

function equalTable(a: ArcadeTableGuests | undefined, b: ArcadeTableGuests): boolean {
  return !!a && a.tableId === b.tableId && a.sessionId === b.sessionId && a.groupId === b.groupId
    && a.active === b.active && a.reportedCount === b.reportedCount && a.visualCount === b.visualCount
    && a.nextGuestIndex === b.nextGuestIndex && a.guestIds.length === b.guestIds.length
    && a.guestIds.every((id, index) => id === b.guestIds[index]);
}

/**
 * Pure presentation state. Call with the complete table collection, retaining
 * its result across room changes and editor mode. A null prior state hydrates
 * existing visits already seated and never replays their door entrances.
 *
 * This consumes snapshots rather than inventing a live customer location. It
 * never mutates tables, sessions, capacities, orders or layout persistence.
 */
export function advanceArcadeGuests(
  previous: ArcadeGuestState | null,
  tables: readonly RestaurantTable[],
): { state: ArcadeGuestState; events: ArcadeGuestEvent[] } {
  const revision = previous ? previous.revision + 1 : 0;
  const observed = [...new Map(tables.map((table) => [table.id, observeTable(table)])).values()]
    .sort((a, b) => a.tableId.localeCompare(b.tableId));
  const prior = Object.values(previous?.tables ?? {}).filter((table) => table.active && table.groupId);
  const priorById = new Map(prior.map((table) => [table.tableId, table]));

  // A partially delivered transfer may temporarily expose its session twice.
  // Retain the previous table until that source clears, without cloning people.
  const sessionOwners = new Map<string, ObservedTable>();
  for (const table of observed) {
    if (!table.active || !table.sessionId) continue;
    const current = sessionOwners.get(table.sessionId);
    if (!current || (priorById.get(table.tableId)?.sessionId === table.sessionId
      && priorById.get(current.tableId)?.sessionId !== table.sessionId)) {
      sessionOwners.set(table.sessionId, table);
    }
  }
  for (const table of observed) {
    if (table.active && table.sessionId && sessionOwners.get(table.sessionId) !== table) table.active = false;
  }

  const matches = new Map<string, ArcadeTableGuests>();
  const consumed = new Set<string>();
  const match = (table: ObservedTable, priorTable: ArcadeTableGuests | undefined) => {
    if (!priorTable?.groupId || consumed.has(priorTable.groupId)) return;
    matches.set(table.tableId, priorTable); consumed.add(priorTable.groupId);
  };
  // Known session identity outranks table position, including a two-table swap.
  for (const table of observed) {
    if (!table.active || !table.sessionId) continue;
    const sameTable = priorById.get(table.tableId);
    if (sameTable?.sessionId === table.sessionId) match(table, sameTable);
  }
  for (const table of observed) {
    if (!table.active || !table.sessionId || matches.has(table.tableId)) continue;
    match(table, prior.find((candidate) => candidate.sessionId === table.sessionId && !consumed.has(candidate.groupId!))
      ?? previous?.recentDepartures.find((candidate) => candidate.sessionId === table.sessionId
        && candidate.tableId !== table.tableId && !consumed.has(candidate.groupId!)));
  }
  // Session details can arrive after the occupied-table snapshot. That is data
  // hydration, not another customer arrival. Keep a previously known ID during
  // a temporary detail gap so a later, different ID still starts a new visit.
  for (const table of observed) {
    if (!table.active || matches.has(table.tableId)) continue;
    const sameTable = priorById.get(table.tableId);
    if (sameTable && (!sameTable.sessionId || !table.sessionId)) match(table, sameTable);
  }

  const events: ArcadeGuestEvent[] = [];
  const emit = (event: Omit<ArcadeGuestEvent, 'id'>) => {
    if (!previous || !event.guestIds.length) return;
    events.push({ ...event, id: `arcade-event:${revision}:${events.length}:${event.kind}` });
  };
  for (const table of prior) {
    if (!consumed.has(table.groupId!)) emit({
      kind: 'exit', groupId: table.groupId!, guestIds: [...table.guestIds],
      fromTableId: table.tableId, toTableId: null, beforeCount: table.visualCount, afterCount: 0,
    });
  }

  const nextTables: Array<[string, ArcadeTableGuests]> = [];
  for (const table of observed) {
    if (!table.active) { nextTables.push([table.tableId, inactiveTable(table)]); continue; }
    const before = matches.get(table.tableId);
    const groupId = before?.groupId ?? `arcade:${encodeURIComponent(table.tableId)}:${revision}`;
    const visualCount = table.reportedCount === null
      ? before?.visualCount ?? ARCADE_UNKNOWN_GUESTS
      : Math.min(ARCADE_MAX_GUESTS, table.reportedCount);
    const retained = before?.guestIds.slice(0, visualCount) ?? [];
    let nextGuestIndex = before?.nextGuestIndex ?? 0;
    const added = Array.from({ length: visualCount - retained.length }, () => `${groupId}:guest:${nextGuestIndex++}`);
    const next: ArcadeTableGuests = {
      ...table, sessionId: table.sessionId ?? before?.sessionId ?? null,
      groupId, visualCount, guestIds: [...retained, ...added], nextGuestIndex,
    };
    nextTables.push([table.tableId, next]);
    const beforeCount = before?.visualCount ?? 0;
    if (before?.tableId !== table.tableId && before) emit({
      kind: 'transfer', groupId, guestIds: retained, fromTableId: before.tableId,
      toTableId: table.tableId, beforeCount, afterCount: visualCount,
    });
    // Unknown party size is an illustration placeholder. Learning its count
    // updates seated figures immediately instead of replaying false arrivals.
    const countChangeIsKnown = before?.reportedCount != null && table.reportedCount !== null;
    if (before && countChangeIsKnown) emit({
      kind: 'exit', groupId, guestIds: before.guestIds.slice(visualCount),
      fromTableId: before.tableId, toTableId: null, beforeCount, afterCount: visualCount,
    });
    if (!before || countChangeIsKnown) emit({
      kind: 'arrival', groupId, guestIds: added, fromTableId: null,
      toTableId: table.tableId, beforeCount, afterCount: visualCount,
    });
  }

  const activeSessions = new Set(observed.filter((table) => table.active && table.sessionId).map((table) => table.sessionId));
  const recentDepartures = [...new Map([
    ...(previous?.recentDepartures ?? []),
    ...prior.filter((table) => !consumed.has(table.groupId!)),
  ].filter((table) => table.sessionId && !activeSessions.has(table.sessionId) && !consumed.has(table.groupId!))
    .map((table) => [table.groupId!, table])).values()].slice(-24);

  // A change at one table must not invalidate every memoized furniture model.
  // Preserve both the row and its guest identity array when that row is equal.
  for (const entry of nextTables) {
    const [id, table] = entry;
    const old = previous && Object.hasOwn(previous.tables, id) ? previous.tables[id] : undefined;
    if (equalTable(old, table)) entry[1] = old!;
  }

  if (previous && nextTables.length === Object.keys(previous.tables).length
    && nextTables.every(([id, table]) => equalTable(Object.hasOwn(previous.tables, id) ? previous.tables[id] : undefined, table))
    && recentDepartures.length === previous.recentDepartures.length
    && recentDepartures.every((table, index) => table.groupId === previous.recentDepartures[index].groupId)) {
    return { state: previous, events: [] };
  }
  return { state: { hydrated: true, revision, tables: Object.fromEntries(nextTables), recentDepartures }, events };
}

export type ArcadeEntry = { x: number; y: number; doorId: string | null };

/** Decorative doorway anchor in the document's centimeter coordinates. */
export function resolveArcadeEntry(room: StudioRoom, objects: readonly StudioObject[]): ArcadeEntry {
  const width = Number.isFinite(room.width) && room.width > 0 ? room.width : 1000;
  const depth = Number.isFinite(room.depth) && room.depth > 0 ? room.depth : 750;
  const doors = objects.filter((object) => object.appearance.roomId === room.id
    && object.appearance.kind === 'door' && Number.isFinite(object.x) && Number.isFinite(object.y));
  doors.sort((a, b) => b.y - a.y || Math.abs(a.x - width / 2) - Math.abs(b.x - width / 2) || a.id.localeCompare(b.id));
  const door = doors[0];
  return door ? {
    x: Math.max(0, Math.min(width, door.x)), y: Math.max(0, Math.min(depth, door.y)), doorId: door.id,
  } : { x: width / 2, y: depth, doorId: null };
}
