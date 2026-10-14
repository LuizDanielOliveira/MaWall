import { DialogPresence } from "../../ui/dialog-presence";
import studioMaterialTokens from './studio-materials/studio.json';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { Armchair, ArrowLeft, Box, Check, ChevronDown, Coffee, Copy, Download, Eye, Grid2X2, Layers3, Leaf, Lightbulb, Lock, Maximize, Minus, MousePointer2, Plus, Redo2, RotateCcw, RotateCw, Save, ScanEye, Search, Settings2, Sofa, Sparkles, Store, Trash2, Undo2, Unlock, Upload, Utensils, X } from 'lucide-react';
import type { RestaurantTable } from '../../lib/api';
import { useTranslation } from 'react-i18next';
import { studioT } from '../../i18n/studio-copy';
import { operatorErrorMessage } from '../../lib/operator-error';
import { formatMoney, formatNumber, formatTime, getActiveFormatting } from '../../ui/formatters';
import { FloorModal } from './FloorModal';
import { SalonStudioScene, type StudioAsset } from './SalonStudioScene';
import { STUDIO_STATUS } from './studio-status';
import { useSalonArcade, arcadeAnimationsEnabled, arcadeRoomEntrance } from './useSalonArcade';
import { STUDIO_STAFF_POSITION_LIMIT, studioStaffCustomPlacement, studioStaffRole, studioStaffWorldToLocal } from './salon-staff-model';
import { StudioStaffControls } from './StudioStaffControls';
import { StudioCatalogThumbnails } from './StudioCatalogThumbnails';
import { MAX_STUDIO_ASSET_BYTES, base64ToBytes, bytesToBase64, readStudioAssets, saveStudioAsset, validateStudioGlb } from './salon-studio-assets';
import { CATALOG, MATERIALS, UPHOLSTERY, createCatalogObject, duplicateStudioObject, isRecord, newStudioId, validateImportedDocument, type CatalogEntry, type StudioAppearance, type StudioDocument, type StudioObject, type StudioRoom } from './salon-studio-model';
import { applyStudioTheme, createStudioArrangement, getStudioLayoutWarnings, studioFootprint, suggestStudioPlacement } from './salon-studio-editing';
import { studioDraftStorageKey, restoreStudioDraft, checkpointStudioDraft } from './salon-studio-drafts';
import './salon-studio.css';

type Props = { initialDocument: StudioDocument; tables: RestaurantTable[]; canEdit: boolean; writable: boolean; local?: boolean; draftScope?: string; startEditing?: boolean; requireWebGL?: boolean; onRendererUnavailable?: () => void; allowLocalAssets?: boolean; previewOnly?: boolean; onSave: (document: StudioDocument) => Promise<StudioDocument | void>; onBack?: () => void; onOpenTable?: (id: string) => void; onSelectTable?: (id: string | null) => void };
type History = { past: StudioDocument[]; present: StudioDocument; future: StudioDocument[] };

// Only validations authored in this component carry operator copy. Unknown
// exceptions and API failures go through the shared operator error translator.
class StudioInputError extends Error {
  constructor(readonly operatorMessage: string) { super(operatorMessage); }
}

const CATEGORIES: { name: CatalogEntry['category']; icon: typeof Armchair }[] = [
  { name: 'furniture', icon: Armchair }, { name: 'kitchen', icon: Utensils },
  { name: 'service', icon: Store }, { name: 'structure', icon: Box },
  { name: 'decoration', icon: Leaf }, { name: 'lighting', icon: Lightbulb },
];
const ARRANGEMENTS = [
  { id: 'dining-four', get name() { return studioT('editor.diningFour'); }, get detail() { return studioT('editor.diningFourDetail'); }, icon: Utensils },
  { id: 'dining-six', get name() { return studioT('editor.diningSix'); }, get detail() { return studioT('editor.diningSixDetail'); }, icon: Armchair },
  { id: 'lounge', get name() { return studioT('editor.waitingCorner'); }, get detail() { return studioT('editor.waitingCornerDetail'); }, icon: Sofa },
  { id: 'coffee', get name() { return studioT('editor.coffeeStation'); }, get detail() { return studioT('editor.coffeeStationDetail'); }, icon: Coffee },
] as const;
const THEMES = [
  { id: 'bistro', get name() { return studioT('editor.bistro'); }, get detail() { return studioT('editor.bistroDetail'); }, colors: [studioMaterialTokens.bistroWood, studioMaterialTokens.bistroGreen, studioMaterialTokens.bistroBrass] },
  { id: 'terrace', get name() { return studioT('editor.terrace'); }, get detail() { return studioT('editor.terraceDetail'); }, colors: [studioMaterialTokens.terraceWood, studioMaterialTokens.terraceLinen, studioMaterialTokens.terraceLeaf] },
  { id: 'midnight', get name() { return studioT('editor.midnight'); }, get detail() { return studioT('editor.midnightDetail'); }, colors: [studioMaterialTokens.midnightWood, studioMaterialTokens.midnightBlue, studioMaterialTokens.midnightWine] },
] as const;
const searchable = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase(getActiveFormatting().locale);
const boundedNumber = (value: number, fallback: number, min: number, max: number) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const inputNumber = (value: string, fallback: number, min: number, max: number, scale = 1) => value.trim() ? boundedNumber(Number(value) * scale, fallback, min, max) : fallback;

const MAX_PROJECT_BYTES = 30 * 1024 * 1024;
const MAX_PROJECT_ASSETS = 12;
export function SalonStudio({ initialDocument, tables, canEdit, writable, local = false, draftScope, startEditing = false, requireWebGL = false, onRendererUnavailable, allowLocalAssets = local, previewOnly = false, onSave, onBack, onOpenTable, onSelectTable }: Props) {
  const { t } = useTranslation();
  const errorMessage = useCallback((failure: unknown, fallback: string) => failure instanceof StudioInputError
    ? failure.operatorMessage : operatorErrorMessage(failure, t, fallback), [t]);
  const storageKey = studioDraftStorageKey(initialDocument.mapId, draftScope, local, canEdit);
  const identity = JSON.stringify([initialDocument.mapId, draftScope ?? null, local, canEdit]);
  const identityRef = useRef(identity);
  const sameIdentity = identityRef.current === identity;
  const [history, setHistory] = useState<History>(() => ({ past: [], present: restoreStudioDraft(initialDocument, storageKey), future: [] }));
  const [saved, setSaved] = useState(() => JSON.stringify(initialDocument));
  const [editing, setEditing] = useState(startEditing && canEdit);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [staffSelectedId, setStaffSelectedId] = useState<string | null>(null);
  const [roomId, setRoomId] = useState(initialDocument.rooms[0].id);
  const [category, setCategory] = useState<CatalogEntry['category']>('furniture');
  const [catalogTab, setCatalogTab] = useState<'objects' | 'sets' | 'placed'>('objects');
  const [search, setSearch] = useState('');
  const [grid, setGrid] = useState(false);
  const [labels, setLabels] = useState(true);
  const [snap, setSnap] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [fitKey, setFitKey] = useState(0);
  const [focusObject, setFocusObject] = useState<StudioObject | null>(null);
  const [inspector, setInspector] = useState<'object' | 'room'>('object');
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const importRequest = useRef<string | null>(null);
  const discardedDraft = useRef(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const saveRequest = useRef<string | null>(null);
  const [assets, setAssets] = useState<StudioAsset[]>([]);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const projectInput = useRef<HTMLInputElement>(null), modelInput = useRef<HTMLInputElement>(null);
  const dragBefore = useRef<StudioDocument | null>(null);
  const dragIdentity = useRef<string | null>(null);
  // Hide an old account's draft in the render that receives new permissions,
  // before effects have reset history and asynchronous work.
  const doc = sameIdentity ? history.present : initialDocument;
  const documentRef = useRef(doc); documentRef.current = doc;
  const dirty = sameIdentity && saved !== JSON.stringify(doc);
  const room = doc.rooms.find((r) => r.id === roomId) ?? doc.rooms[0];
  const selected = doc.objects.find((object) => object.id === selectedId);
  const arcade = useSalonArcade(doc, tables, room, editing);
  const arcadeDoors = doc.objects.filter(object => object.appearance.roomId === room.id && object.appearance.kind === 'door');
  const selectedTable = tables.find((table) => table.id === selected?.tableId);
  const foreignVersion = initialDocument.baseVersion !== doc.baseVersion;
  const linkedTableIds = useMemo(() => new Set(doc.objects.flatMap(object => object.tableId ? [object.tableId] : [])), [doc.objects]);
  const unplacedTables = tables.filter(table => !linkedTableIds.has(table.id));
  const knownTableIds = new Set(tables.map(table => table.id));
  const staleBindings = doc.objects.filter(object => object.tableId && !knownTableIds.has(object.tableId));
  const editable = sameIdentity && editing && canEdit && writable && !saving && !importing;
  const accessRef = useRef({ identity, mapId: doc.mapId, canEdit, writable, editing, editable });
  accessRef.current = { identity, mapId: doc.mapId, canEdit, writable, editing, editable };
  const checkpointRef = useRef({ document: doc, dirty, key: storageKey, identity });
  if (sameIdentity) checkpointRef.current = { document: doc, dirty, key: storageKey, identity };
  const roomObjects = useMemo(() => doc.objects.filter((object) => object.appearance.roomId === room.id), [doc.objects, room.id]);
  const searchTerm = searchable(search.trim());
  const visibleCatalog = CATALOG.filter((item) => searchTerm ? searchable(`${item.name} ${studioT(`model.category.${item.category}`)}`).includes(searchTerm) : item.category === category);
  const visibleObjects = roomObjects.filter((object) => searchable(`${object.label ?? ''} ${CATALOG.find((item) => item.kind === object.appearance.kind)?.name ?? object.type}`).includes(searchTerm));
  const modelChoices = selected && !selected.appearance.assetId ? CATALOG.filter((item) => item.kind === selected.appearance.kind) : [];
  const selectedStaffRole = selected ? studioStaffRole(selected.appearance) : null;
  const selectingStaff = !!selectedStaffRole && staffSelectedId === selectedId;
  const currentModel = modelChoices.find((item) => item.variant === selected?.appearance.variant && (item.variant || item.kind !== 'table' || item.shape === selected?.appearance.shape));
  const selectedWarnings = useMemo(() => selectedId && editing ? getStudioLayoutWarnings(doc).filter((warning) => warning.objectId === selectedId) : [], [doc, editing, selectedId]);

  useEffect(() => {
    const changed = identityRef.current !== identity;
    if (changed || (!dirty && initialDocument.baseVersion > documentRef.current.baseVersion)) {
      const old = checkpointRef.current;
      if (changed) checkpointStudioDraft(old.document, discardedDraft.current ? false : old.dirty, old.key);
      const next = changed ? restoreStudioDraft(initialDocument, storageKey) : initialDocument;
      identityRef.current = identity;
      importRequest.current = null; saveRequest.current = null; dragBefore.current = null; dragIdentity.current = null;
      setImporting(false); setSaving(false); discardedDraft.current = false;
      checkpointRef.current = { document: next, dirty: JSON.stringify(next) !== JSON.stringify(initialDocument), key: storageKey, identity };
      setHistory({ past: [], present: next, future: [] }); setSaved(JSON.stringify(initialDocument));
      setFocusObject(null); setRoomId(next.rooms[0].id); setConfirmExit(false); setConfirmReload(false); setMessage(null);
      if (changed && (old.document.mapId !== next.mapId || JSON.parse(old.identity)[1] !== (draftScope ?? null))) {
        setSelectedId(null); setStaffSelectedId(null); setEditing(startEditing && canEdit);
      }
    }
  }, [initialDocument, dirty, identity, storageKey, draftScope, startEditing, canEdit]);
  useEffect(() => {
    if (!sameIdentity || !storageKey) return;
    const timer = window.setTimeout(() => {
      if (accessRef.current.identity === identity) checkpointStudioDraft(doc, dirty, storageKey);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [doc, dirty, storageKey, identity, sameIdentity]);
  useEffect(() => () => {
    importRequest.current = null; saveRequest.current = null;
    const current = checkpointRef.current;
    checkpointStudioDraft(current.document, discardedDraft.current ? false : current.dirty, current.key);
  }, []);
  useEffect(() => {
    let active = true;
    setAssets([]);
    if (!allowLocalAssets || !sameIdentity) return;
    const ids = [...new Set(doc.objects.flatMap((o) => o.appearance.assetId ? [o.appearance.assetId] : []))];
    void readStudioAssets(ids).then((loaded) => { if (active) { setAssets((current) => [...loaded.filter((asset) => !current.some((existing) => existing.id === asset.id)), ...current]); if (loaded.length < ids.length) setMessage({ error: true, text: studioT('editor.missingLocalModels') }); } }).catch((error: Error) => { if (active) setMessage({ error: true, text: errorMessage(error, studioT('editor.loadObjectsFailed')) }); });
    return () => { active = false; };
  }, [identity, sameIdentity, allowLocalAssets, errorMessage]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  useEffect(() => { if (!message || message.error) return; const timer = window.setTimeout(() => setMessage(null), 4200); return () => window.clearTimeout(timer); }, [message]);

  const mutate = useCallback((transform: (current: StudioDocument) => StudioDocument, checkpoint = true) => {
    if (!accessRef.current.editable) return;
    const requestIdentity = accessRef.current.identity;
    setHistory((h) => { if (!accessRef.current.editable || accessRef.current.identity !== requestIdentity) return h; const present = transform(h.present); return present === h.present ? h : ({ past: checkpoint ? [...h.past, h.present].slice(-60) : h.past, present, future: [] }); });
  }, []);
  const selectObject = useCallback((id: string | null) => { setSelectedId(id); setStaffSelectedId(null); setFocusObject(current => current?.id === id ? current : current ? documentRef.current.objects.find(object => object.id === id) ?? null : null); setInspector('object'); onSelectTable?.(documentRef.current.objects.find((o) => o.id === id)?.tableId ?? null); }, [onSelectTable]);
  const selectStaff = useCallback((id: string) => { selectObject(id); setStaffSelectedId(id); }, [selectObject]);
  const beginDrag = useCallback(() => { if (accessRef.current.editable) { dragBefore.current = documentRef.current; dragIdentity.current = accessRef.current.identity; } }, []);
  const endDrag = useCallback(() => { const before = dragBefore.current, owner = dragIdentity.current; dragBefore.current = null; dragIdentity.current = null; if (before && accessRef.current.canEdit && owner === accessRef.current.identity) setHistory((h) => before === h.present || before.mapId !== h.present.mapId ? h : ({ ...h, past: [...h.past, before].slice(-60), future: [] })); }, []);
  const moveObject = useCallback((id: string, x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const quantize = (n: number) => boundedNumber(snap ? Math.round(n / 10) * 10 : Math.round(n), 0, -20000, 20000);
    mutate((current) => current.objects.some((o) => o.id === id && !o.locked) ? ({ ...current, objects: current.objects.map((o) => o.id === id && !o.locked ? { ...o, x: quantize(x), y: quantize(y) } : o) }) : current, false);
  }, [mutate, snap]);
  const moveStaff = useCallback((id: string, x: number, z: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    mutate((current) => {
      const owner = current.objects.find(object => object.id === id);
      if (!owner || owner.locked || !studioStaffRole(owner.appearance)) return current;
      const local = studioStaffWorldToLocal(owner, { x, z });
      const quantize = (value: number) => Math.round(value * (snap ? 20 : 100)) / (snap ? 20 : 100);
      const position = studioStaffCustomPlacement(owner.appearance, owner.width / 100, owner.height / 100);
      const staff = { ...owner.appearance.staff, ...position, x: quantize(local.x), z: quantize(local.z) };
      if (owner.appearance.staff?.placement === 'custom' && staff.x === owner.appearance.staff.x && staff.z === owner.appearance.staff.z) return current;
      return { ...current, objects: current.objects.map(object => object.id === id ? { ...object, appearance: { ...object.appearance, staff } } : object) };
    }, false);
  }, [mutate, snap]);
  const captureThumbnail = useCallback((id: string, image: string) => setThumbnails((current) => ({ ...current, [id]: image })), []);
  function updateObject(patch: Partial<StudioObject>) {
    if (!editable || !selected) return;
    mutate((current) => {
      const object = current.objects.find((entry) => entry.id === selected.id);
      const lockOnly = Object.keys(patch).length === 1 && typeof patch.locked === 'boolean';
      if (!object || (object.locked && !lockOnly)) return current;
      const next = { ...object, ...patch };
      next.x = boundedNumber(next.x, object.x, -20000, 20000); next.y = boundedNumber(next.y, object.y, -20000, 20000);
      next.width = boundedNumber(next.width, object.width, 10, 5000); next.height = boundedNumber(next.height, object.height, 10, 5000);
      next.rotation = boundedNumber(next.rotation, object.rotation, -360, 360);
      next.appearance = { ...next.appearance, height: boundedNumber(next.appearance.height, object.appearance.height, .01, 5), seats: Math.round(boundedNumber(next.appearance.seats, object.appearance.seats, 0, 16)), elevation: boundedNumber(next.appearance.elevation ?? 0, object.appearance.elevation ?? 0, 0, 5) };
      return { ...current, objects: current.objects.map((entry) => entry.id === object.id ? next : entry) };
    });
  }
  function updateAppearance(patch: Partial<StudioAppearance>) { if (selected) updateObject({ appearance: { ...selected.appearance, ...patch } }); }
  function updateStaff(patch: Partial<NonNullable<StudioAppearance['staff']>>) {
    if (selected) updateAppearance({ staff: { ...selected.appearance.staff, ...patch } });
  }
  function updateRoom(patch: Partial<StudioRoom>) { if (!editable) return; mutate((current) => ({ ...current, rooms: current.rooms.map((r) => r.id === room.id ? { ...r, ...patch, width: boundedNumber(patch.width ?? r.width, r.width, 200, 6000), depth: boundedNumber(patch.depth ?? r.depth, r.depth, 200, 6000) } : r) })); }
  function addObject(item: CatalogEntry, point?: { x: number; y: number }) {
    if (!editable) return;
    if (doc.objects.length >= 500) { setMessage({ error: true, text: studioT('editor.objectLimit') }); return; }
    const object = createCatalogObject(item, room.id, 0, 0), footprint = studioFootprint(object);
    const position = point ?? suggestStudioPlacement(doc, room.id, footprint.width, footprint.depth);
    object.x = boundedNumber(position.x, room.width / 2, -20000, 20000); object.y = boundedNumber(position.y, room.depth / 2, -20000, 20000);
    mutate((current) => ({ ...current, objects: [...current.objects, object] })); selectObject(object.id);
  }
  const catalogDrop = useCallback((id: string, x: number, y: number) => { const item = CATALOG.find((entry) => entry.id === id); if (item) addObject(item, { x: snap ? Math.round(x / 10) * 10 : x, y: snap ? Math.round(y / 10) * 10 : y }); }, [editable, doc, room.id, snap]);
  function undo() { if (!editable) return; setHistory((h) => h.past.length ? { past: h.past.slice(0, -1), present: h.past.at(-1)!, future: [h.present, ...h.future].slice(0, 60) } : h); }
  function redo() { if (!editable) return; setHistory((h) => h.future.length ? { past: [...h.past, h.present].slice(-60), present: h.future[0], future: h.future.slice(1) } : h); }
  function duplicate() { if (!editable || !selected || doc.objects.length >= 500) return; const copy = duplicateStudioObject(selected), footprint = studioFootprint(copy); Object.assign(copy, suggestStudioPlacement(doc, room.id, footprint.width, footprint.depth)); mutate((current) => ({ ...current, objects: [...current.objects, copy] })); selectObject(copy.id); }
  function addArrangement(preset: typeof ARRANGEMENTS[number]['id']) {
    if (!editable) return;
    const objects = createStudioArrangement(doc, room.id, preset);
    if (!objects.length) { setMessage({ text: studioT('editor.arrangementNoSpace') }); return; }
    if (doc.objects.length + objects.length > 500) { setMessage({ error: true, text: studioT('editor.objectLimit') }); return; }
    mutate((current) => ({ ...current, objects: [...current.objects, ...objects] })); selectObject(objects[0].id);
    setMessage({ text: studioT('editor.arrangementAdded') });
  }
  function applyTheme(theme: typeof THEMES[number]['id']) {
    if (!editable) return;
    mutate((current) => applyStudioTheme(current, room.id, theme));
    setMessage({ text: studioT('editor.paletteApplied') });
  }
  function changeModel(id: string) {
    if (!selected || selected.locked) return;
    const item = modelChoices.find((entry) => entry.id === id); if (!item) return;
    updateAppearance({ variant: item.variant, ...(item.shape ? { shape: item.shape } : {}) });
  }
  function moveToRoom(nextRoomId: string) {
    if (!editable || !selected || selected.locked || !doc.rooms.some((entry) => entry.id === nextRoomId)) return;
    const footprint = studioFootprint(selected), position = suggestStudioPlacement(doc, nextRoomId, footprint.width, footprint.depth, selected.id);
    updateObject({ ...position, appearance: { ...selected.appearance, roomId: nextRoomId } }); setRoomId(nextRoomId);
  }
  function repositionSelected() {
    if (!editable || !selected || selected.locked) return;
    const footprint = studioFootprint(selected);
    updateObject(suggestStudioPlacement(doc, room.id, footprint.width, footprint.depth, selected.id));
  }
  function remove() { if (!editable || !selected || selected.locked) return; if (selected.tableId) { setMessage({ error: true, text: studioT('editor.unlinkBeforeRemove') }); return; } mutate((current) => ({ ...current, objects: current.objects.filter((o) => o.id !== selected.id) })); selectObject(null); }
  function placeOperationalTable(tableId: string) {
    if (!editable || doc.objects.length >= 500 || linkedTableIds.has(tableId)) return;
    const table = tables.find(entry => entry.id === tableId); if (!table) return;
    const item = CATALOG.find(entry => entry.id === (table.capacity > 4 ? 'table-banquet' : 'table-bistro'))!;
    const object = createCatalogObject(item, room.id, 0, 0), footprint = studioFootprint(object);
    Object.assign(object, suggestStudioPlacement(doc, room.id, footprint.width, footprint.depth), {
      tableId: table.id, label: table.name || studioT('editor.tableName', { code: table.code }),
      appearance: { ...object.appearance, seats: Math.min(16, Math.max(1, table.capacity)) },
    });
    mutate(current => current.objects.some(entry => entry.tableId === tableId) ? current : ({ ...current, objects: [...current.objects, object] }));
    selectObject(object.id);
  }
  function clearMissingBindings() {
    if (!editable || !staleBindings.length) return;
    const missing = new Set(staleBindings.map(object => object.id));
    mutate(current => ({ ...current, objects: current.objects.map(object => missing.has(object.id) ? { ...object, tableId: null } : object) }));
    setMessage({ text: studioT('editor.linksRemoved') });
  }
  function reloadCanonical() {
    // Explicit discard is the only way to advance a conflicted draft's base.
    checkpointStudioDraft(doc, false, storageKey);
    importRequest.current = null; saveRequest.current = null; dragBefore.current = null; dragIdentity.current = null;
    const next = initialDocument;
    checkpointRef.current = { document: next, dirty: false, key: storageKey, identity };
    setHistory({ past: [], present: next, future: [] }); setSaved(JSON.stringify(next));
    setSelectedId(null); setStaffSelectedId(null); setFocusObject(null); setRoomId(next.rooms[0].id);
    setSaving(false); setImporting(false); setConfirmReload(false); discardedDraft.current = false;
  }
  async function save() {
    if (!sameIdentity || !canEdit || !writable || foreignVersion || saving || saveRequest.current || importing || importRequest.current || !dirty) return;
    if (staleBindings.length) { setMessage({ error: true, text: studioT('editor.missingLinksBeforeSave') }); return; }
    if (!allowLocalAssets && doc.objects.some(object => object.appearance.assetId)) { setMessage({ error: true, text: studioT('editor.localModelsBeforeSave') }); return; }
    const requestId = newStudioId(), requestIdentity = identity, requestKey = storageKey;
    const currentRequest = () => saveRequest.current === requestId && accessRef.current.identity === requestIdentity && accessRef.current.canEdit;
    saveRequest.current = requestId; setSaving(true); setMessage(null);
    try {
      const validated = validateImportedDocument(doc);
      const result = await onSave(validated);
      if (!currentRequest()) return;
      const next = result ?? validated;
      if (next.mapId !== validated.mapId) throw new StudioInputError(studioT('editor.wrongMapResponse'));
      checkpointStudioDraft(next, false, requestKey);
      checkpointRef.current = { document: next, dirty: false, key: requestKey, identity: requestIdentity };
      setHistory({ past: [], present: next, future: [] }); setSaved(JSON.stringify(next));
      setMessage({ text: local ? studioT('editor.projectSavedLocal') : studioT('editor.layoutSaved') });
    } catch (error) { if (currentRequest()) setMessage({ error: true, text: errorMessage(error, studioT('editor.saveFailed')) }); }
    finally { if (saveRequest.current === requestId) { saveRequest.current = null; setSaving(false); } }
  }
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && !(event.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) { event.preventDefault(); selectObject(null); return; }
    if (!editable || (event.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); void save(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') { event.preventDefault(); if (!selectingStaff) duplicate(); }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (!selected || selected.locked) return;
    if (selectingStaff) {
      const pose = studioStaffCustomPlacement(selected.appearance, selected.width / 100, selected.height / 100);
      if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); updateStaff({ visible: false }); }
      if (event.key.toLowerCase() === 'r') { event.preventDefault(); updateStaff({ ...pose, rotation: (pose.rotation + 45) % 360 }); }
      if (event.key.startsWith('Arrow')) {
        event.preventDefault(); const step = event.shiftKey ? .25 : .05;
        updateStaff({ ...pose, x: boundedNumber(pose.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0), pose.x, -STUDIO_STAFF_POSITION_LIMIT, STUDIO_STAFF_POSITION_LIMIT), z: boundedNumber(pose.z + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0), pose.z, -STUDIO_STAFF_POSITION_LIMIT, STUDIO_STAFF_POSITION_LIMIT) });
      }
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); remove(); }
    if (event.key.toLowerCase() === 'r') { event.preventDefault(); updateObject({ rotation: (selected.rotation + 45) % 360 }); }
    if (event.key.startsWith('Arrow')) { event.preventDefault(); const step = event.shiftKey ? 50 : 10; updateObject({ x: selected.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0), y: selected.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0) }); }
  }
  function addRoom() {
    if (!editable || doc.rooms.length >= 20) return;
    const next = { ...room, id: newStudioId(), name: studioT('editor.numberedRoom', { number: doc.rooms.length + 1 }) };
    mutate((current) => ({ ...current, rooms: [...current.rooms, next] })); setRoomId(next.id); selectObject(null); setInspector('room');
  }
  function exportProject() {
    try {
      const validated = validateImportedDocument(doc);
      const relatedIds = new Set(doc.objects.flatMap((o) => o.appearance.assetId ? [o.appearance.assetId] : []));
      const related = assets.filter((asset) => relatedIds.has(asset.id));
      if (allowLocalAssets && related.length !== relatedIds.size) throw new StudioInputError(studioT('editor.missingModelsBeforeExport'));
      if (related.length > MAX_PROJECT_ASSETS) throw new StudioInputError(studioT('editor.modelLimit'));
      const file = new Blob([JSON.stringify({ format: 'mawall-studio', document: validated, assets: related.map((a) => ({ id: a.id, name: a.name, data: bytesToBase64(a.bytes) })) }, null, 2)], { type: 'application/json' });
      if (file.size > MAX_PROJECT_BYTES) throw new StudioInputError(studioT('editor.exportTooLarge'));
      const url = URL.createObjectURL(file), link = window.document.createElement('a'); link.href = url; link.download = 'mawall-salao.json'; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setMessage({ error: true, text: errorMessage(error, studioT('editor.exportFailed')) }); }
  }
  function startImport() {
    if (!accessRef.current.editable || importRequest.current) return null;
    const id = newStudioId(), mapId = documentRef.current.mapId, requestIdentity = accessRef.current.identity;
    importRequest.current = id; setImporting(true);
    return {
      current: () => importRequest.current === id && accessRef.current.identity === requestIdentity && accessRef.current.mapId === mapId && accessRef.current.canEdit && accessRef.current.writable && accessRef.current.editing,
      finish: () => { if (importRequest.current === id) { importRequest.current = null; setImporting(false); } },
    };
  }
  async function importProject(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    const request = startImport(); if (!request) return;
    try {
      if (file.size > MAX_PROJECT_BYTES) throw new StudioInputError(studioT('editor.projectSizeLimit'));
      const bundle: unknown = JSON.parse(await file.text());
      if (!request.current()) return;
      if (!isRecord(bundle)) throw new StudioInputError(studioT('editor.invalidProject'));
      const next = validateImportedDocument(bundle.document ?? bundle);
      if (!local) { const known = new Set(tables.map((t) => t.id)); if (next.objects.some((o) => o.tableId && !known.has(o.tableId))) throw new StudioInputError(studioT('editor.foreignTableLinks')); }
      if (bundle.assets != null && !Array.isArray(bundle.assets)) throw new StudioInputError(studioT('editor.invalidModelList'));
      const rawAssets = Array.isArray(bundle.assets) ? bundle.assets : [];
      if (!allowLocalAssets && (rawAssets.length > 0 || next.objects.some(object => object.appearance.assetId))) throw new StudioInputError(studioT('editor.jsonWithoutLocalModels'));
      if (rawAssets.length > MAX_PROJECT_ASSETS) throw new StudioInputError(studioT('editor.modelLimit'));
      const remap = new Map<string, string>();
      const imported: StudioAsset[] = rawAssets.map((raw) => {
        if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id.trim() || raw.id.length > 120 || remap.has(raw.id) || typeof raw.name !== 'string' || typeof raw.data !== 'string') throw new StudioInputError(studioT('editor.invalidDuplicateModel'));
        const asset = { id: newStudioId(), name: raw.name.slice(0, 80), bytes: validateStudioGlb(base64ToBytes(raw.data)) };
        remap.set(raw.id, asset.id); return asset;
      });
      const missing = [...new Set(next.objects.flatMap((object) => object.appearance.assetId && !remap.has(object.appearance.assetId) ? [object.appearance.assetId] : []))];
      const existing = await readStudioAssets(missing);
      if (!request.current()) return;
      if (existing.length !== missing.length) throw new StudioInputError(studioT('editor.incompleteProject'));
      for (const object of next.objects) {
        const replacement = object.appearance.assetId ? remap.get(object.appearance.assetId) : undefined;
        if (replacement) object.appearance.assetId = replacement;
      }
      await Promise.all(imported.map(saveStudioAsset));
      if (!request.current()) return;
      const current = documentRef.current;
      next.mapId = current.mapId; next.baseVersion = current.baseVersion;
      // A layout import may bring its studio settings; unrelated settings
      // always belong to the current restaurant.
      next.data = { ...current.data, mawallStudio: { ...(isRecord(current.data.mawallStudio) ? current.data.mawallStudio : {}), ...(isRecord(next.data.mawallStudio) ? next.data.mawallStudio : {}) } };
      setHistory((history) => ({ past: [...history.past, history.present].slice(-60), present: next, future: [] }));
      setAssets((currentAssets) => [...currentAssets.filter((asset) => !existing.some((loaded) => loaded.id === asset.id)), ...existing, ...imported]); setRoomId(next.rooms[0].id); selectObject(null); setMessage({ text: studioT('editor.projectImported') });
    } catch (error) { if (request.current()) setMessage({ error: true, text: errorMessage(error, studioT('editor.importProjectFailed')) }); }
    finally { request.finish(); }
  }
  async function importModel(event: ChangeEvent<HTMLInputElement>) {
    if (!allowLocalAssets) { event.target.value = ''; return; }
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    const request = startImport(); if (!request) return;
    try {
      if (file.size > MAX_STUDIO_ASSET_BYTES) throw new StudioInputError(studioT('editor.modelSizeLimit'));
      if (doc.objects.length >= 500) throw new StudioInputError(studioT('editor.objectLimit'));
      const assetIds = new Set(doc.objects.flatMap((object) => object.appearance.assetId ? [object.appearance.assetId] : []));
      if (assetIds.size >= MAX_PROJECT_ASSETS) throw new StudioInputError(studioT('editor.modelLimit'));
      const asset = { id: newStudioId(), name: file.name.slice(0, 80), bytes: validateStudioGlb(await file.arrayBuffer()) };
      if (!request.current()) return;
      await saveStudioAsset(asset);
      if (!request.current()) return;
      setAssets((current) => [...current, asset]);
      const position = suggestStudioPlacement(documentRef.current, room.id, 100, 100);
      const object = createCatalogObject(CATALOG.find((item) => item.id === 'decor')!, room.id, position.x, position.y);
      object.label = file.name.replace(/\.glb$/i, '').slice(0, 80); object.width = 100; object.height = 100; object.appearance.assetId = asset.id;
      setHistory((history) => ({ past: [...history.past, history.present].slice(-60), present: { ...history.present, objects: [...history.present.objects, object] }, future: [] }));
      selectObject(object.id); setMessage({ text: studioT('editor.modelImported') });
    } catch (error) { if (request.current()) setMessage({ error: true, text: errorMessage(error, studioT('editor.invalidModel')) }); }
    finally { request.finish(); }
  }
  const operationalTables = tables.filter((t) => roomObjects.some((o) => o.tableId === t.id));
  const free = operationalTables.filter((t) => t.status === 'AVAILABLE').length;

  return <div className={`mawall-studio ${editing ? 'is-editing' : 'is-operating'}`} onKeyDown={keyDown} tabIndex={-1}>
    <header className="studio-toolbar">
      <div className="studio-toolbar-start">
        {onBack && <button type="button" className="studio-icon-button" title={studioT('editor.backToPlan')} aria-label={studioT('editor.backToPlan')} onClick={() => dirty ? setConfirmExit(true) : onBack()}><ArrowLeft size={18} /></button>}
        <div className="studio-mode-switch" aria-label={studioT('editor.floorMode')}><button type="button" aria-pressed={!editing} onClick={() => setEditing(false)}><Eye size={16} />{previewOnly ? studioT('editor.preview') : studioT('editor.operations')}</button>{canEdit && <button type="button" aria-pressed={editing} onClick={() => setEditing(true)}><Box size={16} />{studioT('editor.customize')}</button>}</div>
        <span className="studio-divider" />
        <label className="studio-room-picker"><Layers3 size={16} /><select aria-label={studioT('editor.room')} value={room.id} onChange={(e) => { setRoomId(e.target.value); selectObject(null); }}>
          {doc.rooms.map((r) => <option value={r.id} key={r.id}>{r.name}</option>)}
        </select><ChevronDown size={14} /></label>
        {editable && <button type="button" className="studio-icon-button" aria-label={studioT('editor.addRoom')} title={studioT('editor.addRoom')} onClick={addRoom}><Plus size={17} /></button>}
      </div>
      <div className="studio-toolbar-end">
        {dirty && <span className="studio-draft">{studioT('editor.draft')}</span>}
        {editing && <><button type="button" className="studio-icon-button" aria-label={studioT('editor.undo')} title={studioT('editor.undoShortcut')} onClick={undo} disabled={!editable || !history.past.length}><Undo2 size={18} /></button><button type="button" className="studio-icon-button" aria-label={studioT('editor.redo')} title={studioT('editor.redoShortcut')} onClick={redo} disabled={!editable || !history.future.length}><Redo2 size={18} /></button><button type="button" className="studio-button studio-preview-button" onClick={() => setEditing(false)}><Eye size={16} />{studioT('editor.previewLayout')}</button></>}
        {canEdit && <button type="button" className="studio-button studio-primary" disabled={!dirty || !writable || foreignVersion || saving || importing || !!staleBindings.length} onClick={() => void save()}><Save size={16} />{saving ? studioT('editor.saving') : local ? studioT('editor.saveProject') : studioT('editor.saveLayout')}</button>}
      </div>
    </header>
    {foreignVersion && dirty && <div className="studio-notice studio-notice-actions" role="alert"><span>{studioT('editor.layoutUpdatedElsewhere')}</span><button type="button" className="studio-button" onClick={exportProject}><Download size={15} />{studioT('editor.exportDraft')}</button><button type="button" className="studio-button" disabled={saving || importing} onClick={() => setConfirmReload(true)}>{studioT('editor.reloadSaved')}</button></div>}
    {!writable && canEdit && <div className="studio-notice">{studioT('editor.editingPaused')}</div>}
    {canEdit && !!staleBindings.length && <div className="studio-notice studio-notice-actions" role="alert"><span>{studioT('editor.staleBindings', { count: staleBindings.length })}</span><button type="button" className="studio-button" disabled={!editable} onClick={clearMissingBindings}>{studioT('editor.removeDeletedTableLinks')}</button></div>}
    <div className="studio-workspace">
      {editing && <aside className="studio-catalog" aria-label={studioT('editor.objectCatalog')}>
        <div className="studio-catalog-heading"><h2>{studioT('editor.floorWorkshop')}</h2><span>{studioT('editor.piecesCount', { count: CATALOG.length })}</span></div>
        <div className="studio-library-tabs" aria-label={studioT('editor.floorLibrary')}>
          <button type="button" aria-pressed={catalogTab === 'objects'} onClick={() => setCatalogTab('objects')}>{studioT('editor.objects')}</button>
          <button type="button" aria-pressed={catalogTab === 'sets'} onClick={() => setCatalogTab('sets')}>{studioT('editor.sets')}</button>
          <button type="button" aria-pressed={catalogTab === 'placed'} onClick={() => setCatalogTab('placed')}>{studioT('editor.onFloor')}{' '}<span>{roomObjects.length}</span></button>
        </div>
        {catalogTab !== 'sets' && <label className="studio-search"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={catalogTab === 'placed' ? studioT('editor.findOnFloor') : studioT('editor.searchAllPieces')} aria-label={studioT('editor.searchObjects')} />{search && <button type="button" aria-label={studioT('editor.clearSearch')} onClick={() => setSearch('')}><X size={14} /></button>}</label>}
        {catalogTab === 'objects' && <>
          <div className="studio-categories">{CATEGORIES.map(({ name, icon: Icon }) => <button type="button" key={name} aria-pressed={!searchTerm && category === name} onClick={() => { setCategory(name); setSearch(''); }}><Icon size={15} /><span>{studioT(`model.category.${name}`)}</span><small>{CATALOG.filter((item) => item.category === name).length}</small></button>)}</div>
          <div className="studio-catalog-context"><span>{searchTerm ? studioT('editor.allCategories') : studioT(`model.category.${category}`)}</span><span>{studioT('editor.optionsCount', { count: visibleCatalog.length })}</span></div>
          <div className="studio-catalog-grid">{visibleCatalog.map((item) => <button type="button" className="studio-catalog-item" data-studio-catalog-id={item.id} draggable={editable} onDragStart={(event) => { event.dataTransfer.setData('application/x-mawall-furniture', item.id); event.dataTransfer.effectAllowed = 'copy'; }} key={item.id} onClick={() => addObject(item)} disabled={!editable} title={studioT('editor.addNamedPiece', { name: item.name.toLocaleLowerCase(getActiveFormatting().locale) })}>
            <span className="studio-catalog-picture">{thumbnails[item.id] ? <img src={thumbnails[item.id]} alt="" draggable={false} /> : <Box size={32} strokeWidth={1} />}</span><span>{item.name}</span><Plus className="studio-catalog-plus" size={14} />
          </button>)}{!visibleCatalog.length && <p className="studio-empty">{studioT('editor.noMatchingPieces')}</p>}</div>
          {allowLocalAssets && <div className="studio-catalog-footer"><strong>{studioT('editor.yourOwnPiece')}</strong><button type="button" className="studio-button" disabled={!editable} onClick={() => modelInput.current?.click()}><Upload size={16} />{studioT('editor.import3dModel')}</button><small>{studioT('editor.modelImportHint')}</small></div>}
        </>}
        {catalogTab === 'sets' && <div className="studio-composition-panel">
          <div className="studio-panel-intro"><Sparkles size={20} /><h3>{studioT('editor.startWithSet')}</h3><p>{studioT('editor.setIntro')}</p></div>
          <div className="studio-arrangements">{ARRANGEMENTS.map(({ id, name, detail, icon: Icon }) => <button type="button" key={id} disabled={!editable} onClick={() => addArrangement(id)}><span className={`studio-arrangement-art is-${id}`}><Icon size={28} strokeWidth={1.3} /></span><span><strong>{name}</strong><small>{detail}</small></span><Plus size={16} /></button>)}</div>
          <div className="studio-panel-intro studio-palette-heading"><h3>{studioT('editor.roomMood')}</h3><p>{studioT('editor.paletteIntro')}</p></div>
          <div className="studio-theme-options">{THEMES.map((theme) => <button type="button" key={theme.id} disabled={!editable} onClick={() => applyTheme(theme.id)}><span className="studio-theme-colors">{theme.colors.map((color) => <i key={color} style={{ background: color }} />)}</span><span><strong>{theme.name}</strong><small>{theme.detail}</small></span></button>)}</div>
          <p className="studio-mini-help">{studioT('editor.lockedPaletteHint')}</p>
        </div>}
        {catalogTab === 'placed' && <div className="studio-placed-objects">
          {!!unplacedTables.length && <><div className="studio-catalog-context"><span>{studioT('editor.unplacedTables')}</span><span>{unplacedTables.length}</span></div>
            {unplacedTables.filter(table => !searchTerm || searchable(`${table.code} ${table.name ?? ''}`).includes(searchTerm)).map(table => <button type="button" key={`unplaced-${table.id}`} disabled={!editable || doc.objects.length >= 500} onClick={() => placeOperationalTable(table.id)}><span className="studio-placed-icon"><Armchair size={18} /></span><span><strong>{studioT('editor.tableName', { code: table.code })}</strong><small>{studioT('editor.placeTableCapacity', { count: table.capacity, room: room.name })}</small></span><Plus size={15} /></button>)}</>}
          <div className="studio-catalog-context"><span>{room.name}</span><span>{studioT('editor.objectsCount', { count: visibleObjects.length })}</span></div>
          {visibleObjects.map((object) => <button type="button" key={object.id} aria-pressed={object.id === selectedId} onClick={() => selectObject(object.id)}><span className="studio-placed-icon" style={{ background: `${object.appearance.color}22`, color: object.appearance.color }}>{object.locked ? <Lock size={17} /> : <Box size={18} />}</span><span><strong>{object.label || studioT('editor.object')}</strong><small>{object.tableId ? studioT('editor.linkedTable', { code: tables.find((table) => table.id === object.tableId)?.code ?? '' }) : `${formatNumber(object.width / 100)} × ${formatNumber(object.height / 100)} m`}</small></span>{object.id === selectedId && <Check size={15} />}</button>)}
          {!visibleObjects.length && <p className="studio-empty">{searchTerm ? studioT('editor.noRoomObjects') : studioT('editor.emptyRoom')}</p>}
        </div>}
      </aside>}
      <main className="studio-canvas-area" aria-label={studioT('editor.floor3d')}>
        <div className="studio-canvas-top"><span className="studio-scene-caption">{editing ? <><MousePointer2 size={14} />{selectingStaff ? studioT('editor.staffDragHint') : studioT('editor.pieceDragHint')}</> : <><span className="studio-live-dot" />{studioT('editor.freeCount', { count: free })} <span className="studio-caption-divider">/</span> {studioT('editor.tablesCount', { count: operationalTables.length })}</>}</span><div className="studio-canvas-tools"><button type="button" className="studio-icon-button" aria-label={studioT('editor.showLabels')} aria-pressed={labels} title={studioT('editor.labels')} onClick={() => setLabels(!labels)}><Eye size={16} /></button>{editing && <button type="button" className="studio-icon-button" aria-label={studioT('editor.showGrid')} aria-pressed={grid} title={studioT('editor.grid')} onClick={() => setGrid(!grid)}><Grid2X2 size={16} /></button>}<button type="button" className="studio-icon-button" aria-label={studioT('editor.roomProperties')} title={studioT('editor.room')} onClick={() => { setInspector('room'); }}><Settings2 size={16} /></button></div></div>
        <SalonStudioScene requireWebGL={requireWebGL} onRendererUnavailable={onRendererUnavailable} document={doc} room={room} editing={editable} tables={tables} selectedId={selectedId} grid={grid} labels={labels} zoom={zoom} fitKey={fitKey} focusObject={focusObject} arcade={arcade} assets={assets} staffSelectedId={selectingStaff ? staffSelectedId : null} onSelectStaff={selectStaff} onMoveStaff={moveStaff} onSelect={selectObject} onMove={moveObject} onDragStart={beginDrag} onDragEnd={endDrag} onCatalogDrop={catalogDrop} />
        {selected && editable && !selectingStaff && <div className="studio-selection-tools"><strong>{selected.label || studioT('editor.object')}</strong><span /><button type="button" className="studio-icon-button" aria-label={studioT('editor.rotateObject')} title={studioT('editor.rotateShortcut')} onClick={() => updateObject({ rotation: (selected.rotation + 45) % 360 })} disabled={selected.locked}><RotateCw size={17} /></button><button type="button" className="studio-icon-button" aria-label={studioT('editor.duplicateObject')} title={studioT('editor.duplicateShortcut')} onClick={duplicate}><Copy size={17} /></button><button type="button" className="studio-icon-button" aria-label={selected.locked ? studioT('editor.unlockObject') : studioT('editor.lockObject')} onClick={() => updateObject({ locked: !selected.locked })}>{selected.locked ? <Lock size={17} /> : <Unlock size={17} />}</button><button type="button" className="studio-icon-button is-danger" aria-label={studioT('editor.removeObject')} onClick={remove} disabled={selected.locked}><Trash2 size={17} /></button></div>}
        {selected && editable && selectingStaff && <div className="studio-selection-tools studio-staff-tools"><strong>{studioT('editor.staff')}</strong><span /><button type="button" className="studio-icon-button" aria-label={studioT('editor.rotateStaff')} title={studioT('editor.rotateShortcut')} disabled={selected.locked} onClick={() => { const pose = studioStaffCustomPlacement(selected.appearance, selected.width / 100, selected.height / 100); updateStaff({ ...pose, rotation: (pose.rotation + 45) % 360 }); }}><RotateCw size={17} /></button><button type="button" className="studio-icon-button" aria-label={studioT('editor.finishStaffPosition')} title={studioT('editor.finish')} onClick={() => setStaffSelectedId(null)}><Check size={17} /></button></div>}
        <div className="studio-canvas-bottom">{editing ? <div className="studio-floor-swatches"><span>{studioT('editor.floor')}</span>{MATERIALS.filter((m) => m.id !== 'metal').map((m) => <button type="button" key={m.id} aria-label={studioT('editor.floorMaterial', { name: m.name })} disabled={!editable} aria-pressed={room.floor === m.id} title={m.name} style={{ background: m.color }} onClick={() => updateRoom({ floor: m.id })}>{room.floor === m.id && <Check size={14} />}</button>)}</div> : <div className="studio-legend">{['AVAILABLE','OCCUPIED','WAITING_PAYMENT','DIRTY'].map((status) => <span key={status}><i style={{ background: STUDIO_STATUS[status].color }} />{STUDIO_STATUS[status].name}</span>)}</div>}
          <div className="studio-zoom">{selected && <button type="button" aria-label={studioT('editor.seeObjectClose')} title={studioT('editor.seeObjectClose')} aria-pressed={focusObject?.id === selected.id} onClick={() => { setFocusObject(focusObject?.id === selected.id ? null : selected); setZoom(1); setFitKey((v) => v + 1); }}><ScanEye size={17} /></button>}<button type="button" aria-label={studioT('editor.zoomOut')} onClick={() => setZoom((v) => Math.max(.4, v - .15))}><Minus size={17} /></button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label={studioT('editor.zoomIn')} onClick={() => setZoom((v) => Math.min(2.5, v + .15))}><Plus size={17} /></button><button type="button" aria-label={studioT('editor.fitFloor')} title={studioT('editor.fit')} onClick={() => { setFocusObject(null); setZoom(1); setFitKey((v) => v + 1); }}><Maximize size={16} /></button></div>
        </div>
      </main>
      <aside className="studio-inspector" aria-label={studioT('editor.properties')}>
        {editing && <div className="studio-inspector-tabs"><button type="button" aria-pressed={inspector === 'object'} onClick={() => setInspector('object')}>{studioT('editor.object')}</button><button type="button" aria-pressed={inspector === 'room'} onClick={() => setInspector('room')}>{studioT('editor.room')}</button></div>}
        {editing && inspector === 'object' && selected ? <>
          <div className="studio-inspector-heading"><div><span>{studioT('editor.properties')}</span><h2>{selected.label || studioT('editor.object')}</h2></div><button type="button" className="studio-icon-button" aria-label={studioT('editor.closeSelection')} onClick={() => selectObject(null)}><X size={18} /></button></div>
          <div className="studio-selected-thumbnail" hidden={selectingStaff}>{thumbnails.selection && <img src={thumbnails.selection} alt={studioT('editor.objectAppearance', { name: selected.label ?? studioT('editor.objectLower') })} />}</div>
          {selected.locked && <div className="studio-locked-note"><Lock size={15} /><span>{studioT('editor.pieceLocked')}</span><button type="button" disabled={!editable} onClick={() => updateObject({ locked: false })}>{studioT('editor.unlock')}</button></div>}
          {selectedStaffRole && <div className="studio-selection-tabs" aria-label={studioT('editor.customizeStationOrStaff')}><button type="button" aria-pressed={!selectingStaff} onClick={() => setStaffSelectedId(null)}><Box size={14} />{studioT('editor.piece')}</button><button type="button" aria-pressed={selectingStaff} onClick={() => setStaffSelectedId(selected.id)}><MousePointer2 size={14} />{studioT('editor.staff')}</button></div>}
          {selectingStaff && <fieldset disabled={!editable || selected.locked} className="studio-properties studio-staff-properties"><StudioStaffControls object={selected} onChange={updateStaff} /></fieldset>}
          <fieldset disabled={!editable || selected.locked} className="studio-properties" hidden={selectingStaff}>
            {modelChoices.length > 1 && <label className="studio-full-field">{studioT('editor.model')}<select aria-label={studioT('editor.objectModel')} value={currentModel?.id ?? ''} onChange={(e) => changeModel(e.target.value)}>{!currentModel && <option value="">{studioT('editor.customModel')}</option>}{modelChoices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
            {['sign-wall', 'menu-board'].includes(selected.appearance.variant ?? '') && <label className="studio-full-field">{studioT('editor.pieceText')}<input maxLength={48} value={selected.appearance.text ?? ''} placeholder={selected.appearance.variant === 'menu-board' ? studioT('editor.dailyMenu') : doc.brand} onChange={(e) => updateAppearance({ text: e.target.value })} /></label>}
            <label>{studioT('editor.name')}<input maxLength={80} value={selected.label ?? ''} onChange={(e) => updateObject({ label: e.target.value })} /></label>
            {selected.appearance.kind === 'table' && <><label>{studioT('editor.shape')}<select value={selected.appearance.shape} onChange={(e) => updateAppearance({ shape: e.target.value as StudioAppearance['shape'] })}><option value="round">{studioT('editor.round')}</option><option value="square">{studioT('editor.square')}</option><option value="rect">{studioT('editor.rectangular')}</option></select></label><label>{studioT('editor.layoutChairs')}<input type="number" min={0} max={16} value={selected.appearance.seats} onChange={(e) => updateAppearance({ seats: Math.round(inputNumber(e.target.value, selected.appearance.seats, 0, 16)) })} /></label></>}
            <div className="studio-field-pair"><label>{studioT('editor.widthMeters')}<input type="number" min={.1} max={50} step={.05} value={selected.width / 100} onChange={(e) => updateObject({ width: inputNumber(e.target.value, selected.width, 10, 5000, 100) })} /></label><label>{studioT('editor.depthMeters')}<input type="number" min={.1} max={50} step={.05} value={selected.height / 100} onChange={(e) => updateObject({ height: inputNumber(e.target.value, selected.height, 10, 5000, 100) })} /></label></div>
            <label>{studioT('editor.heightMeters')}<input type="number" min={.01} max={5} step={.01} value={selected.appearance.height} onChange={(e) => updateAppearance({ height: inputNumber(e.target.value, selected.appearance.height, .01, 5) })} /></label>
            <label>{studioT('editor.elevationCentimeters')}<input type="number" min={0} max={500} step={5} value={Math.round((selected.appearance.elevation ?? 0) * 100)} onChange={(e) => updateAppearance({ elevation: inputNumber(e.target.value, selected.appearance.elevation ?? 0, 0, 5, .01) })} /></label>
            <div className="studio-field-pair"><label>{studioT('editor.positionXMeters')}<input type="number" min={-200} max={200} step={.1} value={selected.x / 100} onChange={(e) => updateObject({ x: inputNumber(e.target.value, selected.x, -20000, 20000, 100) })} /></label><label>{studioT('editor.positionYMeters')}<input type="number" min={-200} max={200} step={.1} value={selected.y / 100} onChange={(e) => updateObject({ y: inputNumber(e.target.value, selected.y, -20000, 20000, 100) })} /></label></div>
            <div className="studio-property-block"><span>{studioT('editor.material')}</span><div className="studio-materials">{MATERIALS.map((m) => <button type="button" key={m.id} style={{ background: m.color }} aria-label={studioT('editor.materialName', { name: m.name })} aria-pressed={selected.appearance.material === m.id} title={m.name} onClick={() => updateAppearance({ material: m.id, color: m.color })}>{selected.appearance.material === m.id && <Check size={15} />}</button>)}</div></div>
            <label>{studioT('editor.finishColor')}<input type="color" value={selected.appearance.color} onChange={(e) => updateAppearance({ color: e.target.value })} /></label>
            <div className="studio-property-block"><span>{selected.appearance.kind === 'table' || selected.appearance.kind === 'chair' || selected.appearance.kind === 'sofa' ? studioT('editor.upholstery') : studioT('editor.secondaryColor')}</span><div className="studio-colors">{UPHOLSTERY.map((color) => <button type="button" key={color} style={{ background: color }} aria-label={studioT('editor.colorName', { color })} aria-pressed={selected.appearance.accent === color} onClick={() => updateAppearance({ accent: color })} />)}<input type="color" aria-label={studioT('editor.customColor')} value={selected.appearance.accent} onChange={(e) => updateAppearance({ accent: e.target.value })} /></div></div>
            <label>{studioT('editor.orientation')}<div className="studio-rotation"><button type="button" aria-label={studioT('editor.rotateLeft')} onClick={() => updateObject({ rotation: (selected.rotation + 315) % 360 })}><RotateCcw size={15} /></button><input type="number" aria-label={studioT('editor.angleDegrees')} min={-360} max={360} value={selected.rotation} onChange={(e) => updateObject({ rotation: inputNumber(e.target.value, selected.rotation, -360, 360) })} /><span>°</span><button type="button" aria-label={studioT('editor.rotateRight')} onClick={() => updateObject({ rotation: (selected.rotation + 45) % 360 })}><RotateCw size={15} /></button></div></label>
            <label>{studioT('editor.room')}<select value={selected.appearance.roomId} onChange={(e) => moveToRoom(e.target.value)}>{doc.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
            {selected.appearance.kind === 'table' && <label className="studio-link-field">{studioT('editor.linkTable')}<select value={selected.tableId ?? ''} onChange={(e) => updateObject({ tableId: e.target.value || null })}><option value="">{studioT('editor.noOperationalLink')}</option>{tables.filter((table) => table.id === selected.tableId || !doc.objects.some((o) => o.tableId === table.id)).map((table) => <option key={table.id} value={table.id}>{studioT('editor.tableCapacity', { code: table.code, count: table.capacity })}</option>)}</select>{selectedTable && <small>{studioT('editor.registeredCapacity', { count: selectedTable.capacity })}</small>}</label>}
          </fieldset>
          {!!selectedWarnings.length && <div className="studio-placement-note"><span>{selectedWarnings[0].message}</span><button type="button" disabled={!editable || selected.locked} onClick={repositionSelected}>{studioT('editor.findSpace')}</button></div>}
          {currentModel && <button type="button" className="studio-reset-dimensions" disabled={!editable || selected.locked} onClick={() => updateObject({ width: currentModel.width, height: currentModel.depth, appearance: { ...selected.appearance, height: currentModel.height ?? selected.appearance.height } })}><RotateCcw size={13} />{studioT('editor.originalDimensions')}</button>}
          {selected.appearance.assetId && <p className="studio-local-note">{studioT('editor.localModelHint')}</p>}
        </> : editing || inspector === 'room' ? <>
          <div className="studio-inspector-heading"><div><span>{selected ? studioT('editor.room') : studioT('editor.yourSpace')}</span><h2>{room.name}</h2></div><Layers3 size={20} /></div>
          {!editing && <p className="studio-help">{studioT('editor.customizeRoomHint')}</p>}
          <fieldset disabled={!editable} className="studio-properties">
            <label className="studio-full-field">{studioT('editor.roomName')}<input maxLength={80} value={room.name} onChange={(e) => updateRoom({ name: e.target.value })} onBlur={(e) => { if (!e.target.value.trim()) updateRoom({ name: studioT('editor.room') }); }} /></label>
            <div className="studio-field-pair"><label>{studioT('editor.widthMeters')}<input type="number" min={2} max={60} step={.5} value={room.width / 100} onChange={(e) => updateRoom({ width: inputNumber(e.target.value, room.width, 200, 6000, 100) })} /></label><label>{studioT('editor.depthMeters')}<input type="number" min={2} max={60} step={.5} value={room.depth / 100} onChange={(e) => updateRoom({ depth: inputNumber(e.target.value, room.depth, 200, 6000, 100) })} /></label></div>
            <label>{studioT('editor.wallColor')}<input type="color" value={room.wallColor} onChange={(e) => updateRoom({ wallColor: e.target.value })} /></label>
            <label className="studio-checkbox"><input type="checkbox" checked={room.boundary} onChange={(e) => updateRoom({ boundary: e.target.checked })} />{studioT('editor.backWalls')}</label>
            <div className="studio-property-section-title">{studioT('editor.restaurantIdentity')}</div>
            <label className="studio-full-field">{studioT('editor.signName')}<input maxLength={30} value={doc.brand} onChange={(e) => mutate((current) => ({ ...current, brand: e.target.value }))} onBlur={(e) => { if (!e.target.value.trim()) mutate((current) => ({ ...current, brand: 'Mawall' })); }} /></label>
            <label className="studio-full-field">{studioT('editor.subtitle')}<input maxLength={48} value={doc.signSubtitle ?? ''} placeholder={studioT('editor.subtitleExample')} onChange={(e) => mutate((current) => ({ ...current, signSubtitle: e.target.value }))} /></label>
            <label className="studio-full-field">{studioT('editor.signStyle')}<select value={doc.signStyle ?? 'brass'} onChange={(e) => { const signStyle = e.target.value as StudioDocument['signStyle']; mutate((current) => ({ ...current, signStyle })); }}><option value="brass">{studioT('editor.brassLetters')}</option><option value="lightbox">{studioT('editor.lightbox')}</option><option value="minimal">{studioT('editor.minimalTypography')}</option></select></label>
            <label className="studio-checkbox"><input type="checkbox" checked={doc.signVisible !== false} onChange={(e) => mutate((current) => ({ ...current, signVisible: e.target.checked }))} />{studioT('editor.showSign')}</label>
            <div className="studio-property-section-title">{studioT('editor.arcadeCustomers')}</div>
            <label className="studio-checkbox"><input type="checkbox" checked={arcadeAnimationsEnabled(doc)} onChange={e => mutate(current => ({ ...current, data: { ...current.data, mawallArcade: { ...(isRecord(current.data.mawallArcade) ? current.data.mawallArcade : {}), enabled: e.target.checked } } }))} />{studioT('editor.animateArrivals')}</label>
            <label className="studio-full-field">{studioT('editor.customerEntrance')}<select value={arcadeRoomEntrance(doc, room)} onChange={e => { const entrance = e.target.value; mutate(current => { const settings = isRecord(current.data.mawallArcade) ? current.data.mawallArcade : {}; return { ...current, data: { ...current.data, mawallArcade: { ...settings, entrances: { ...(isRecord(settings.entrances) ? settings.entrances : {}), [room.id]: entrance } } } }; }); }}><option value="front">{studioT('editor.roomFront')}</option><option value="auto">{studioT('editor.nearestFrontDoor')}</option>{arcadeDoors.map(door => <option key={door.id} value={door.id}>{door.label}</option>)}{!['front', 'auto', ...arcadeDoors.map(door => door.id)].includes(arcadeRoomEntrance(doc, room)) && <option value={arcadeRoomEntrance(doc, room)}>{studioT('editor.removedDoorFallback')}</option>}</select></label>
            <p className="studio-help">{studioT('editor.arcadeHint')}</p>
            <div className="studio-property-section-title">{studioT('editor.lightAtmosphere')}</div>
            <label>{studioT('editor.lightIntensity')}<input type="range" min={.5} max={2} step={.05} value={doc.brightness} onChange={(e) => { const brightness = inputNumber(e.target.value, doc.brightness, .5, 2); mutate((current) => ({ ...current, brightness })); }} /></label>
          </fieldset>
          {editing && <button type="button" className="studio-room-palettes" onClick={() => setCatalogTab('sets')}><Sparkles size={16} /><span>{studioT('editor.exploreSetsPalettes')}</span></button>}
          <div className="studio-room-summary"><strong>{formatNumber(room.width * room.depth / 10000, { maximumFractionDigits: 1 })} m²</strong><span>{studioT('editor.roomSummary', { objects: roomObjects.length, tables: operationalTables.length })}</span></div>
          {editing && <p className="studio-help">{studioT('editor.floorPlanHint')}</p>}
        </> : selectedTable && selected ? <>
          <div className="studio-inspector-heading"><div><span>{previewOnly ? studioT('editor.tablePreview') : studioT('editor.service')}</span><h2>{studioT('editor.tableName', { code: selectedTable.code })}</h2></div><button type="button" className="studio-icon-button" aria-label={studioT('editor.closeTable')} onClick={() => selectObject(null)}><X size={18} /></button></div>
          <div className="studio-table-status" style={{ color: STUDIO_STATUS[selectedTable.status]?.color }}><span style={{ background: STUDIO_STATUS[selectedTable.status]?.color }} />{STUDIO_STATUS[selectedTable.status]?.name}</div>
          <div className="studio-operational-detail"><Armchair size={21} /><span>{studioT('editor.capacity')}<strong>{studioT('editor.seatsCount', { count: selectedTable.capacity })}</strong></span></div>
          {!previewOnly && selectedTable.sessions?.filter((s) => s.id === selectedTable.currentSessionId).map((session) => <div key={session.id} className="studio-session-details"><div><span>{studioT('editor.partySize')}</span><strong>{session.partySize ?? studioT('editor.notProvided')}</strong></div><div><span>{studioT('editor.openedAt')}</span><strong>{formatTime(session.openedAt)}</strong></div>{session.bill && <div><span>{studioT('editor.spending')}</span><strong>{formatMoney(session.bill.totalCents)}</strong></div>}</div>)}
          <div className="studio-inspector-spacer" />{!previewOnly && <button type="button" className="studio-button studio-primary studio-open-bill" disabled={!onOpenTable || !writable || saving || importing} onClick={() => onOpenTable?.(selectedTable.id)}><Eye size={17} />{studioT('editor.viewBill')}</button>}
          {previewOnly && <p className="studio-help">{studioT('editor.returnToOperationsHint')}</p>}
        </> : <>
          <div className="studio-inspector-heading"><div><span>{studioT('editor.floorOverview')}</span><h2>{room.name}</h2></div><Layers3 size={21} /></div><div className="studio-overview-number">{free}<span>{studioT('editor.freeTables')}</span></div><p className="studio-help">{previewOnly ? studioT('editor.reviewBeforeSave') : studioT('editor.selectTableHint')}</p><div className="studio-operation-list">{operationalTables.map((table) => <button type="button" key={table.id} onClick={() => selectObject(roomObjects.find((o) => o.tableId === table.id)!.id)}><i style={{ background: STUDIO_STATUS[table.status]?.color }} /><strong>{studioT('editor.tableName', { code: table.code })}</strong><span>{STUDIO_STATUS[table.status]?.name}</span></button>)}</div>
          {selected && !selected.tableId && <p className="studio-local-note">{studioT('editor.unlinkedObject', { name: selected.label })}</p>}
        </>}
        {editing && <div className="studio-inspector-bottom"><label className="studio-checkbox"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />{studioT('editor.snapToGrid')}</label><div className="studio-project-actions"><button type="button" title={studioT('editor.exportCompleteProject')} onClick={exportProject}><Download size={15} />{studioT('editor.export')}</button><button type="button" disabled={!editable} title={studioT('editor.importJsonProject')} onClick={() => projectInput.current?.click()}><Upload size={15} />{studioT('editor.import')}</button></div></div>}
      </aside>
    </div>
    <footer className="studio-statusbar"><span>{previewOnly ? studioT('editor.previewStatus') : local ? studioT('editor.localStatus') : studioT('editor.liveStatus')}{dirty ? studioT('editor.unsavedStatus') : ''}</span><span>{editing ? studioT('editor.editingShortcuts') : studioT('editor.cameraHint')}</span></footer>
    {sameIdentity && message && <div role={message.error ? 'alert' : 'status'} className={`studio-toast ${message.error ? 'is-error' : ''}`}><span>{message.error ? <Box size={18} /> : <Check size={18} />}</span><p>{message.text}</p><button type="button" aria-label={studioT('editor.closeNotice')} onClick={() => setMessage(null)}><X size={17} /></button></div>}
    <input ref={projectInput} type="file" accept=".json,application/json" hidden onChange={(e) => void importProject(e)} /><input ref={modelInput} type="file" accept=".glb,model/gltf-binary" hidden onChange={(e) => void importModel(e)} />
    {editing && <StudioCatalogThumbnails cachedIds={Object.keys(thumbnails)} items={catalogTab === 'objects' ? visibleCatalog : []} onCapture={captureThumbnail} selected={selected} />}
    <DialogPresence>{sameIdentity && confirmReload && <FloorModal title={studioT('editor.discardReloadTitle')} body={studioT('editor.discardReloadBody')} onDismiss={() => setConfirmReload(false)} actions={[{ id: 'keep', label: studioT('editor.keepDraft'), tone: 'neutral', onSelect: () => setConfirmReload(false) }, { id: 'reload', label: studioT('editor.discardReload'), tone: 'primary', onSelect: reloadCanonical }]} />}</DialogPresence>
    <DialogPresence>{sameIdentity && confirmExit && <FloorModal title={studioT('editor.exitTitle')} body={studioT('editor.exitBody')} onDismiss={() => setConfirmExit(false)} actions={[{ id: 'stay', label: studioT('editor.continueEditing'), tone: 'neutral', onSelect: () => setConfirmExit(false) }, { id: 'leave', label: studioT('editor.discardExit'), tone: 'primary', onSelect: () => { discardedDraft.current = true; checkpointStudioDraft(doc, false, storageKey); setConfirmExit(false); onBack?.(); } }]} />}</DialogPresence>
  </div>;
}
