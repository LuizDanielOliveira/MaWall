import { useTranslation } from 'react-i18next';
import { studioT } from '../../i18n/studio-copy';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Layers3, LocateFixed, Maximize, Minus, Plus } from 'lucide-react';
import type { SalonStudioSceneContext } from './SalonView';
import type { StudioDocument, StudioObject } from './salon-studio-model';
import { SalonStudioScene } from './SalonStudioScene';
import { useSalonArcade } from './useSalonArcade';
import { getStudioTableLinks } from './salon-studio-persistence';
import './salon-studio-operation.css';

const noop = () => {};
type Navigation = {
  scope: string; selection: string | null; locateKey: string | null; globalFit: number;
  roomId: string; focusTableId: string | null; zoom: number; fitKey: number;
};

function storedRoom(scope: string, document: StudioDocument): string {
  let id: string | null = null;
  try { id = sessionStorage.getItem(`mawall-floor-room-v1:${scope}`); } catch { /* Use the first room if storage is unavailable. */ }
  return document.rooms.find(room => room.id === id)?.id ?? document.rooms[0].id;
}

export function SalonStudioOperational({ document, context, scope, onUnavailable, onCustomize }: {
  document: StudioDocument; context: SalonStudioSceneContext; scope: string;
  onUnavailable: () => void; onCustomize?: () => void;
}) {
  useTranslation();
  const objectById = useMemo(() => new Map(document.objects.map(object => [object.id, object])), [document.objects]);
  const objectByTable = useMemo(() => new Map(document.objects.filter(object => object.tableId).map(object => [object.tableId!, object])), [document.objects]);
  const selected = context.selectedTableId ? objectByTable.get(context.selectedTableId) : undefined;
  const located = context.locateRequest ? objectByTable.get(context.locateRequest.tableId) : undefined;
  const locateKey = context.locateRequest ? `${context.locateRequest.tableId}:${context.locateRequest.nonce}` : null;
  const initialNavigation = (): Navigation => {
    // An old locator request must not outrank a newer table selection after remount.
    const focus = located && (!context.selectedTableId || context.selectedTableId === located.tableId) ? located : undefined;
    return { scope, selection: context.selectedTableId, locateKey, globalFit: context.fitNonce,
      roomId: focus?.appearance.roomId ?? selected?.appearance.roomId ?? storedRoom(scope, document),
      focusTableId: focus?.tableId ?? null, zoom: 1, fitKey: 0 };
  };
  const [navigation, setNavigation] = useState<Navigation>(initialNavigation);
  let current = navigation;
  if (navigation.scope !== scope) current = { ...initialNavigation(), fitKey: navigation.fitKey + 1 };
  else if (navigation.selection !== context.selectedTableId || navigation.locateKey !== locateKey || navigation.globalFit !== context.fitNonce) {
    current = { ...navigation, selection: context.selectedTableId, locateKey, globalFit: context.fitNonce };
    if (navigation.selection !== context.selectedTableId) {
      const nextRoom = selected?.appearance.roomId ?? current.roomId;
      current = { ...current, roomId: nextRoom, focusTableId: null,
        zoom: nextRoom !== current.roomId ? 1 : current.zoom,
        fitKey: current.fitKey + (current.focusTableId || nextRoom !== current.roomId ? 1 : 0) };
    }
    if (navigation.globalFit !== context.fitNonce) current = { ...current, focusTableId: null, zoom: 1, fitKey: current.fitKey + 1 };
    if (navigation.locateKey !== locateKey) current = { ...current,
      roomId: located?.appearance.roomId ?? current.roomId, focusTableId: located?.tableId ?? null,
      zoom: 1, fitKey: current.fitKey + 1 };
  }
  // Reconcile external navigation before children commit. Polling table data does
  // not enter this branch, so it cannot reset an operator's camera or chosen room.
  if (current !== navigation) setNavigation(current);
  const room = document.rooms.find(item => item.id === current.roomId) ?? document.rooms[0];
  const focusCandidate = current.focusTableId ? objectByTable.get(current.focusTableId) : undefined;
  const focusKey = focusCandidate?.appearance.roomId === room.id ? JSON.stringify([
    scope, room.id, focusCandidate.id, focusCandidate.x, focusCandidate.y, focusCandidate.width, focusCandidate.height,
    focusCandidate.appearance.kind, focusCandidate.appearance.height, focusCandidate.appearance.elevation ?? 0,
  ]) : null;
  const cameraFocus = useRef<{ key: string | null; object: StudioObject | undefined }>({ key: null, object: undefined });
  if (cameraFocus.current.key !== focusKey) cameraFocus.current = { key: focusKey, object: focusKey ? focusCandidate : undefined };
  useEffect(() => {
    try { sessionStorage.setItem(`mawall-floor-room-v1:${scope}`, room.id); } catch { /* In-memory navigation stays available. */ }
  }, [scope, room.id]);
  const arcade = useSalonArcade(document, context.tables, room, false);
  const { unplacedTableIds } = useMemo(() => getStudioTableLinks(document, context.tables), [document, context.tables]);
  const unplaced = useMemo(() => new Set(unplacedTableIds), [unplacedTableIds]);
  const selectedUnplaced = !!context.selectedTableId && unplaced.has(context.selectedTableId);
  const locatedUnplaced = !!context.locateRequest && unplaced.has(context.locateRequest.tableId);
  const [unplacedOpen, setUnplacedOpen] = useState(selectedUnplaced || locatedUnplaced);
  useEffect(() => { if (selectedUnplaced) setUnplacedOpen(true); }, [scope, context.selectedTableId, selectedUnplaced]);
  useEffect(() => { if (locatedUnplaced) setUnplacedOpen(true); }, [scope, locateKey, locatedUnplaced]);
  const onSelectTable = context.onSelectTable;
  const select = useCallback((objectId: string | null) => {
    const tableId = objectId ? objectById.get(objectId)?.tableId : null;
    // Decoration cannot clear an active transfer target selection.
    if (objectId && !tableId) return;
    onSelectTable(tableId ?? null);
  }, [onSelectTable, objectById]);
  function chooseRoom(id: string) {
    if (!document.rooms.some(room => room.id === id)) return;
    setNavigation(value => ({ ...value, roomId: id, focusTableId: null, zoom: 1, fitKey: value.fitKey + 1 }));
  }
  return <div className={`studio-operational-map${context.fullscreen ? ' is-fullscreen' : ''}`}>
    <div className="studio-operational-canvas">
      <SalonStudioScene document={document} room={room} tables={context.tables} arcade={arcade}
        editing={false} selectedId={selected?.id ?? null} grid={false} labels
        zoom={current.zoom} fitKey={current.fitKey}
        focusObject={cameraFocus.current.object}
        operational={context} requireWebGL onRendererUnavailable={onUnavailable}
        onSelect={select} onMove={noop} onSelectStaff={noop} onMoveStaff={noop} onDragStart={noop} onDragEnd={noop} />
    </div>
    <div className="studio-operational-navigation">
      <label><Layers3 size={15} /><span className="sr-only">{studioT('operation.roomLabel')}</span><select value={room.id} onChange={event => chooseRoom(event.target.value)}>{document.rooms.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
      <span className="studio-operational-room-count">{studioT('operation.roomTableCount', { count: document.objects.filter(object => object.tableId && object.appearance.roomId === room.id).length })}</span>
    </div>
    <div className="studio-operational-zoom"><button type="button" aria-label={studioT('operation.zoomOut')} onClick={() => setNavigation(value => ({ ...value, zoom: Math.max(.4, value.zoom - .15) }))}><Minus size={16} /></button><span>{Math.round(current.zoom * 100)}%</span><button type="button" aria-label={studioT('operation.zoomIn')} onClick={() => setNavigation(value => ({ ...value, zoom: Math.min(3, value.zoom + .15) }))}><Plus size={16} /></button><button type="button" aria-label={studioT('operation.fit')} onClick={() => setNavigation(value => ({ ...value, zoom: 1, focusTableId: null, fitKey: value.fitKey + 1 }))}><Maximize size={16} /></button></div>
    {unplaced.size > 0 && <details className="studio-unplaced-tables" open={unplacedOpen} onToggle={event => setUnplacedOpen(event.currentTarget.open)}>
      <summary><LocateFixed size={14} />{studioT('operation.unplacedTables', { count: unplaced.size })}</summary>
      <p>{studioT('operation.unplacedHelp')}</p>
      <div>{context.tables.filter(table => unplaced.has(table.id)).map(table => <button type="button" key={table.id} onClick={() => context.onSelectTable(table.id)} aria-pressed={context.selectedTableId === table.id}>{studioT('operation.tableName', { code: table.code })}</button>)}</div>
      {onCustomize && <button type="button" className="studio-unplaced-customize" onClick={onCustomize}>{studioT('operation.positionTables')}</button>}
    </details>}
  </div>;
}
