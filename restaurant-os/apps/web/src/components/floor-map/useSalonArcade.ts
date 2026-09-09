import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RestaurantTable } from '../../lib/api';
import { advanceArcadeGuests, arcadeGuestIndex, resolveArcadeEntry, type ArcadeGuestState, type ArcadeGuestEvent } from './salon-arcade-model';
import { isRecord, type StudioDocument, type StudioObject, type StudioRoom } from './salon-studio-model';

export type ArcadePoint = { x: number; y: number };
export type ArcadeTrip = ArcadeGuestEvent & { points: ArcadePoint[]; roomId: string; createdAt: number; guestIndices: number[] };
export type SalonArcade = { guests: ArcadeGuestState; trips: ArcadeTrip[]; finishTrip: (id: string) => void; reducedMotion: boolean };

export function arcadeRoomEntrance(doc: StudioDocument, room: StudioRoom): string {
  const settings = isRecord(doc.data.mawallArcade) ? doc.data.mawallArcade : {};
  const entrances = isRecord(settings.entrances) ? settings.entrances : {};
  const entry = entrances[room.id];
  return typeof entry === 'string' ? entry : 'front';
}
export function arcadeAnimationsEnabled(doc: StudioDocument): boolean {
  return !isRecord(doc.data.mawallArcade) || doc.data.mawallArcade.enabled !== false;
}
function entryPoint(doc: StudioDocument, room: StudioRoom): ArcadePoint {
  const selection = arcadeRoomEntrance(doc, room);
  const door = doc.objects.find(object => object.id === selection && object.appearance.kind === 'door' && object.appearance.roomId === room.id);
  if (door) return { x: Math.max(0, Math.min(room.width, door.x)), y: Math.max(0, Math.min(room.depth, door.y)) };
  return selection === 'auto' ? resolveArcadeEntry(room, doc.objects) : { x: room.width / 2, y: room.depth };
}
function tablePoint(object: StudioObject, room: StudioRoom): ArcadePoint {
  // A short staging point beside the table, not a claim about its real aisle.
  return { x: object.x, y: Math.min(room.depth - 25, object.y + object.height / 2 + 42) };
}
function route(from: ArcadePoint, to: ArcadePoint, room: StudioRoom): ArcadePoint[] {
  const mid = { x: from.x, y: to.y };
  const bounded = (p: ArcadePoint) => ({ x: Math.max(12, Math.min(room.width - 12, p.x)), y: Math.max(12, Math.min(room.depth - 12, p.y)) });
  return [from, bounded(mid), to];
}

/** Ephemeral presentation only. Table/session snapshots remain the source of truth. */
export function useSalonArcade(doc: StudioDocument, tables: RestaurantTable[], room: StudioRoom, editing: boolean): SalonArcade {
  const initial = useRef<ArcadeGuestState | null>(null);
  if (!initial.current) initial.current = advanceArcadeGuests(null, tables).state;
  const previous = useRef(initial.current);
  const currentMap = useRef(doc.mapId);
  const hasObservedTables = useRef(tables.length > 0);
  const [guests, setGuests] = useState(initial.current);
  const [trips, setTrips] = useState<ArcadeTrip[]>([]);
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const [reducedMotion, setReducedMotion] = useState(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const view = useRef({ doc, room, editing, visible, reducedMotion }); view.current = { doc, room, editing, visible, reducedMotion };
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const motion = () => setReducedMotion(query.matches), visibility = () => setVisible(document.visibilityState !== 'hidden');
    query.addEventListener('change', motion); document.addEventListener('visibilitychange', visibility);
    return () => { query.removeEventListener('change', motion); document.removeEventListener('visibilitychange', visibility); };
  }, []);
  useEffect(() => {
    const changedMap = currentMap.current !== doc.mapId;
    currentMap.current = doc.mapId;
    if (changedMap) hasObservedTables.current = false;
    // API loading can initially provide []. Its first populated snapshot is
    // hydration, even though the hook has already mounted the empty room.
    const firstLoadedSnapshot = !hasObservedTables.current && tables.length > 0;
    hasObservedTables.current ||= tables.length > 0;
    const beforeGuests = changedMap || firstLoadedSnapshot ? null : previous.current;
    const result = advanceArcadeGuests(beforeGuests, tables);
    previous.current = result.state; setGuests(result.state);
    const current = view.current;
    if (changedMap || firstLoadedSnapshot || current.editing || !current.visible || current.reducedMotion || !arcadeAnimationsEnabled(current.doc)) { setTrips([]); return; }
    if (!result.events.length) return;
    setTrips(existing => {
      const changing = new Set(result.events.flatMap(event => event.guestIds));
      const arriving = new Set(existing.filter(trip => trip.kind !== 'exit').flatMap(trip => trip.guestIds));
      const retained = existing.filter(trip => !trip.guestIds.some(id => changing.has(id)));
      const objects = current.doc.objects.filter(object => object.appearance.roomId === current.room.id && object.appearance.kind === 'table');
      const additions: ArcadeTrip[] = [];
      for (const event of result.events) {
        const from = objects.find(object => object.tableId === event.fromTableId);
        const to = objects.find(object => object.tableId === event.toTableId);
        if (event.kind === 'arrival' && !to || event.kind === 'exit' && !from || event.kind === 'transfer' && (!from || !to)) continue;
        const visibleIds = (object: StudioObject | undefined, ids: string[] | undefined) => new Set(
          (ids ?? []).slice(0, Math.max(0, Math.min(6, Math.floor(object?.appearance.seats ?? 0)))),
        );
        const sourceGroup = beforeGuests?.tables[event.fromTableId ?? ''];
        const sourceGuests = sourceGroup?.groupId === event.groupId ? sourceGroup
          : beforeGuests?.recentDepartures.find(group => group.groupId === event.groupId);
        const visibleBefore = visibleIds(from, sourceGuests?.guestIds);
        const visibleAfter = visibleIds(to, result.state.tables[event.toTableId ?? '']?.guestIds);
        // Restrict identities, not just the batch size: a full two-chair table
        // must not animate extra people who have no visible destination seat.
        const ids = event.guestIds.filter(id => event.kind === 'arrival' ? visibleAfter.has(id)
          : event.kind === 'exit' ? visibleBefore.has(id) && !arriving.has(id)
            : visibleBefore.has(id) && visibleAfter.has(id));
        if (!ids.length) continue;
        const entrance = entryPoint(current.doc, current.room);
        const a = from ? tablePoint(from, current.room) : entrance, b = to ? tablePoint(to, current.room) : entrance;
        additions.push({ ...event, guestIds: ids, guestIndices: ids.map(arcadeGuestIndex), roomId: current.room.id, points: route(a, b, current.room), createdAt: Date.now() });
      }
      // Busy bursts settle excess groups immediately; no unbounded walking queue.
      return [...retained, ...additions].slice(-3);
    });
  }, [tables, doc.mapId]);
  const enabled = arcadeAnimationsEnabled(doc);
  useEffect(() => { setTrips([]); }, [room.id, editing, enabled, reducedMotion, visible]);
  useEffect(() => {
    if (!trips.length) return;
    // Animation completion normally settles a visit. This also covers a removed
    // canvas/context or a cancelled browser animation without stuck empty seats.
    const delay = Math.max(0, Math.min(...trips.map(trip => trip.createdAt + 20000 - Date.now())));
    const timer = window.setTimeout(() => setTrips(current => current.filter(trip => Date.now() - trip.createdAt < 20000)), delay + 20);
    return () => window.clearTimeout(timer);
  }, [trips]);
  const finishTrip = useCallback((id: string) => setTrips(current => current.filter(trip => trip.id !== id)), []);
  // Um literal novo a cada render derruba o memo() da cena 3D: o <Canvas>
  // volta a renderizar por nada e o configure() do fiber roda junto. A
  // identidade so muda quando um dos quatro campos muda de verdade.
  return useMemo(() => ({ guests, trips, finishTrip, reducedMotion }), [guests, trips, finishTrip, reducedMotion]);
}
