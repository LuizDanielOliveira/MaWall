import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { Armchair, ArrowLeft, Box, Check, ChevronDown, Coffee, Copy, Download, Eye, Grid2X2, Layers3, Leaf, Lightbulb, Lock, Maximize, Minus, MousePointer2, Plus, Redo2, RotateCcw, RotateCw, Save, ScanEye, Search, Settings2, Sofa, Sparkles, Store, Trash2, Undo2, Unlock, Upload, Utensils, X } from 'lucide-react';
import type { RestaurantTable } from '../../lib/api';
import { useTranslation } from 'react-i18next';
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
  { name: 'Móveis', icon: Armchair }, { name: 'Cozinha', icon: Utensils },
  { name: 'Atendimento', icon: Store }, { name: 'Estrutura', icon: Box },
  { name: 'Decoração', icon: Leaf }, { name: 'Iluminação', icon: Lightbulb },
];
const ARRANGEMENTS = [
  { id: 'dining-four', name: 'Mesa para quatro', detail: 'Jantar · 4 lugares', icon: Utensils },
  { id: 'dining-six', name: 'Mesa para seis', detail: 'Encontro · 6 lugares', icon: Armchair },
  { id: 'lounge', name: 'Cantinho de espera', detail: 'Sofá e complementos', icon: Sofa },
  { id: 'coffee', name: 'Estação de café', detail: 'Um café bem servido', icon: Coffee },
] as const;
const THEMES = [
  { id: 'bistro', name: 'Bistrô', detail: 'Madeira, verde e dourado', colors: ['#795033', '#55684f', '#d3ae68'] },
  { id: 'terrace', name: 'Varanda', detail: 'Madeira clara e tons naturais', colors: ['#b78b56', '#d8c9a9', '#839777'] },
  { id: 'midnight', name: 'Noturno', detail: 'Madeira escura, azul e vinho', colors: ['#554036', '#25333e', '#915467'] },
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
  const [category, setCategory] = useState<CatalogEntry['category']>('Móveis');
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
  const visibleCatalog = useMemo(() => CATALOG.filter((item) => searchTerm ? searchable(`${item.name} ${item.category}`).includes(searchTerm) : item.category === category), [category, searchTerm]);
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
    void readStudioAssets(ids).then((loaded) => { if (active) { setAssets((current) => [...loaded.filter((asset) => !current.some((existing) => existing.id === asset.id)), ...current]); if (loaded.length < ids.length) setMessage({ error: true, text: 'Alguns modelos importados não estão neste dispositivo. Importe o projeto completo para recuperá-los.' }); } }).catch((error: Error) => { if (active) setMessage({ error: true, text: errorMessage(error, 'Não foi possível carregar os objetos deste dispositivo. Tente importar o projeto novamente.') }); });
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
    if (doc.objects.length >= 500) { setMessage({ error: true, text: 'O salão pode ter até 500 objetos.' }); return; }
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
    if (!objects.length) { setMessage({ text: 'Não há espaço para este conjunto. Amplie o ambiente ou reposicione as peças.' }); return; }
    if (doc.objects.length + objects.length > 500) { setMessage({ error: true, text: 'O salão pode ter até 500 objetos.' }); return; }
    mutate((current) => ({ ...current, objects: [...current.objects, ...objects] })); selectObject(objects[0].id);
    setMessage({ text: 'Conjunto adicionado. Cada peça pode ser personalizada; Ctrl Z desfaz o conjunto.' });
  }
  function applyTheme(theme: typeof THEMES[number]['id']) {
    if (!editable) return;
    mutate((current) => applyStudioTheme(current, room.id, theme));
    setMessage({ text: 'Paleta aplicada ao ambiente e às peças desbloqueadas. Ctrl Z desfaz a mudança.' });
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
  function remove() { if (!editable || !selected || selected.locked) return; if (selected.tableId) { setMessage({ error: true, text: 'Desvincule a mesa primeiro. A comanda e o cadastro permanecem na operação.' }); return; } mutate((current) => ({ ...current, objects: current.objects.filter((o) => o.id !== selected.id) })); selectObject(null); }
  function placeOperationalTable(tableId: string) {
    if (!editable || doc.objects.length >= 500 || linkedTableIds.has(tableId)) return;
    const table = tables.find(entry => entry.id === tableId); if (!table) return;
    const item = CATALOG.find(entry => entry.id === (table.capacity > 4 ? 'table-banquet' : 'table-bistro'))!;
    const object = createCatalogObject(item, room.id, 0, 0), footprint = studioFootprint(object);
    Object.assign(object, suggestStudioPlacement(doc, room.id, footprint.width, footprint.depth), {
      tableId: table.id, label: table.name || `Mesa ${table.code}`,
      appearance: { ...object.appearance, seats: Math.min(16, Math.max(1, table.capacity)) },
    });
    mutate(current => current.objects.some(entry => entry.tableId === tableId) ? current : ({ ...current, objects: [...current.objects, object] }));
    selectObject(object.id);
  }
  function clearMissingBindings() {
    if (!editable || !staleBindings.length) return;
    const missing = new Set(staleBindings.map(object => object.id));
    mutate(current => ({ ...current, objects: current.objects.map(object => missing.has(object.id) ? { ...object, tableId: null } : object) }));
    setMessage({ text: 'Vínculos removidos. As peças continuam no salão; Ctrl Z desfaz.' });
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
    if (staleBindings.length) { setMessage({ error: true, text: 'Há vínculos com mesas removidas. Remova esses vínculos antes de salvar.' }); return; }
    if (!allowLocalAssets && doc.objects.some(object => object.appearance.assetId)) { setMessage({ error: true, text: 'Modelos 3D locais não podem ser salvos no restaurante. Remova essas peças antes de salvar.' }); return; }
    const requestId = newStudioId(), requestIdentity = identity, requestKey = storageKey;
    const currentRequest = () => saveRequest.current === requestId && accessRef.current.identity === requestIdentity && accessRef.current.canEdit;
    saveRequest.current = requestId; setSaving(true); setMessage(null);
    try {
      const validated = validateImportedDocument(doc);
      const result = await onSave(validated);
      if (!currentRequest()) return;
      const next = result ?? validated;
      if (next.mapId !== validated.mapId) throw new StudioInputError('A resposta pertence a outro mapa. Seu rascunho foi mantido.');
      checkpointStudioDraft(next, false, requestKey);
      checkpointRef.current = { document: next, dirty: false, key: requestKey, identity: requestIdentity };
      setHistory({ past: [], present: next, future: [] }); setSaved(JSON.stringify(next));
      setMessage({ text: local ? 'Projeto salvo neste dispositivo.' : 'Layout salvo. O salão já está atualizado.' });
    } catch (error) { if (currentRequest()) setMessage({ error: true, text: errorMessage(error, 'Não foi possível confirmar o salvamento. Seu rascunho foi mantido.') }); }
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
    const next = { ...room, id: newStudioId(), name: `Ambiente ${doc.rooms.length + 1}` };
    mutate((current) => ({ ...current, rooms: [...current.rooms, next] })); setRoomId(next.id); selectObject(null); setInspector('room');
  }
  function exportProject() {
    try {
      const validated = validateImportedDocument(doc);
      const relatedIds = new Set(doc.objects.flatMap((o) => o.appearance.assetId ? [o.appearance.assetId] : []));
      const related = assets.filter((asset) => relatedIds.has(asset.id));
      if (allowLocalAssets && related.length !== relatedIds.size) throw new StudioInputError('Há modelos ausentes neste dispositivo. Importe os arquivos antes de exportar o projeto completo.');
      if (related.length > MAX_PROJECT_ASSETS) throw new StudioInputError('Cada projeto pode incluir até 12 modelos GLB diferentes.');
      const file = new Blob([JSON.stringify({ format: 'mawall-studio', document: validated, assets: related.map((a) => ({ id: a.id, name: a.name, data: bytesToBase64(a.bytes) })) }, null, 2)], { type: 'application/json' });
      if (file.size > MAX_PROJECT_BYTES) throw new StudioInputError('O projeto completo ultrapassa 30 MB. Reduza os modelos importados antes de exportar.');
      const url = URL.createObjectURL(file), link = window.document.createElement('a'); link.href = url; link.download = 'mawall-salao.json'; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setMessage({ error: true, text: errorMessage(error, 'Não foi possível exportar o projeto. Revise os objetos e tente novamente.') }); }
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
      if (file.size > MAX_PROJECT_BYTES) throw new StudioInputError('Use um projeto de até 30 MB.');
      const bundle: unknown = JSON.parse(await file.text());
      if (!request.current()) return;
      if (!isRecord(bundle)) throw new StudioInputError('Projeto inválido.');
      const next = validateImportedDocument(bundle.document ?? bundle);
      if (!local) { const known = new Set(tables.map((t) => t.id)); if (next.objects.some((o) => o.tableId && !known.has(o.tableId))) throw new StudioInputError('Este projeto contém vínculos com mesas de outro restaurante.'); }
      if (bundle.assets != null && !Array.isArray(bundle.assets)) throw new StudioInputError('A lista de modelos do projeto é inválida.');
      const rawAssets = Array.isArray(bundle.assets) ? bundle.assets : [];
      if (!allowLocalAssets && (rawAssets.length > 0 || next.objects.some(object => object.appearance.assetId))) throw new StudioInputError('Neste restaurante, importe um projeto JSON sem modelos 3D locais.');
      if (rawAssets.length > MAX_PROJECT_ASSETS) throw new StudioInputError('Cada projeto pode incluir até 12 modelos GLB diferentes.');
      const remap = new Map<string, string>();
      const imported: StudioAsset[] = rawAssets.map((raw) => {
        if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id.trim() || raw.id.length > 120 || remap.has(raw.id) || typeof raw.name !== 'string' || typeof raw.data !== 'string') throw new StudioInputError('Modelo inválido ou repetido no projeto.');
        const asset = { id: newStudioId(), name: raw.name.slice(0, 80), bytes: validateStudioGlb(base64ToBytes(raw.data)) };
        remap.set(raw.id, asset.id); return asset;
      });
      const missing = [...new Set(next.objects.flatMap((object) => object.appearance.assetId && !remap.has(object.appearance.assetId) ? [object.appearance.assetId] : []))];
      const existing = await readStudioAssets(missing);
      if (!request.current()) return;
      if (existing.length !== missing.length) throw new StudioInputError('O projeto está incompleto: faltam modelos GLB referenciados pelo salão.');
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
      setAssets((currentAssets) => [...currentAssets.filter((asset) => !existing.some((loaded) => loaded.id === asset.id)), ...existing, ...imported]); setRoomId(next.rooms[0].id); selectObject(null); setMessage({ text: 'Projeto importado como rascunho. Revise antes de salvar.' });
    } catch (error) { if (request.current()) setMessage({ error: true, text: errorMessage(error, 'Não foi possível importar o projeto. Confira se o arquivo do salão está válido e completo.') }); }
    finally { request.finish(); }
  }
  async function importModel(event: ChangeEvent<HTMLInputElement>) {
    if (!allowLocalAssets) { event.target.value = ''; return; }
    const file = event.target.files?.[0]; event.target.value = ''; if (!file) return;
    const request = startImport(); if (!request) return;
    try {
      if (file.size > MAX_STUDIO_ASSET_BYTES) throw new StudioInputError('Use um modelo GLB de até 4 MB.');
      if (doc.objects.length >= 500) throw new StudioInputError('O salão pode ter até 500 objetos.');
      const assetIds = new Set(doc.objects.flatMap((object) => object.appearance.assetId ? [object.appearance.assetId] : []));
      if (assetIds.size >= MAX_PROJECT_ASSETS) throw new StudioInputError('Cada projeto pode incluir até 12 modelos GLB diferentes.');
      const asset = { id: newStudioId(), name: file.name.slice(0, 80), bytes: validateStudioGlb(await file.arrayBuffer()) };
      if (!request.current()) return;
      await saveStudioAsset(asset);
      if (!request.current()) return;
      setAssets((current) => [...current, asset]);
      const position = suggestStudioPlacement(documentRef.current, room.id, 100, 100);
      const object = createCatalogObject(CATALOG.find((item) => item.id === 'decor')!, room.id, position.x, position.y);
      object.label = file.name.replace(/\.glb$/i, '').slice(0, 80); object.width = 100; object.height = 100; object.appearance.assetId = asset.id;
      setHistory((history) => ({ past: [...history.past, history.present].slice(-60), present: { ...history.present, objects: [...history.present.objects, object] }, future: [] }));
      selectObject(object.id); setMessage({ text: 'Objeto importado neste dispositivo. A exportação inclui o modelo.' });
    } catch (error) { if (request.current()) setMessage({ error: true, text: errorMessage(error, 'Modelo inválido. Use um GLB 2.0 de até 4 MB com as texturas incluídas.') }); }
    finally { request.finish(); }
  }
  const operationalTables = tables.filter((t) => roomObjects.some((o) => o.tableId === t.id));
  const free = operationalTables.filter((t) => t.status === 'AVAILABLE').length;

  return <div className={`mawall-studio ${editing ? 'is-editing' : 'is-operating'}`} onKeyDown={keyDown} tabIndex={-1}>
    <header className="studio-toolbar">
      <div className="studio-toolbar-start">
        {onBack && <button type="button" className="studio-icon-button" title="Voltar à planta" aria-label="Voltar à planta" onClick={() => dirty ? setConfirmExit(true) : onBack()}><ArrowLeft size={18} /></button>}
        <div className="studio-mode-switch" aria-label="Modo do salão"><button type="button" aria-pressed={!editing} onClick={() => setEditing(false)}><Eye size={16} />{previewOnly ? 'Prévia' : 'Operação'}</button>{canEdit && <button type="button" aria-pressed={editing} onClick={() => setEditing(true)}><Box size={16} />Personalizar</button>}</div>
        <span className="studio-divider" />
        <label className="studio-room-picker"><Layers3 size={16} /><select aria-label="Ambiente" value={room.id} onChange={(e) => { setRoomId(e.target.value); selectObject(null); }}>
          {doc.rooms.map((r) => <option value={r.id} key={r.id}>{r.name}</option>)}
        </select><ChevronDown size={14} /></label>
        {editable && <button type="button" className="studio-icon-button" aria-label="Adicionar ambiente" title="Adicionar ambiente" onClick={addRoom}><Plus size={17} /></button>}
      </div>
      <div className="studio-toolbar-end">
        {dirty && <span className="studio-draft">Rascunho</span>}
        {editing && <><button type="button" className="studio-icon-button" aria-label="Desfazer" title="Desfazer · Ctrl Z" onClick={undo} disabled={!editable || !history.past.length}><Undo2 size={18} /></button><button type="button" className="studio-icon-button" aria-label="Refazer" title="Refazer · Ctrl Shift Z" onClick={redo} disabled={!editable || !history.future.length}><Redo2 size={18} /></button><button type="button" className="studio-button studio-preview-button" onClick={() => setEditing(false)}><Eye size={16} />Pré-visualizar</button></>}
        {canEdit && <button type="button" className="studio-button studio-primary" disabled={!dirty || !writable || foreignVersion || saving || importing || !!staleBindings.length} onClick={() => void save()}><Save size={16} />{saving ? 'Salvando…' : local ? 'Salvar projeto' : 'Salvar layout'}</button>}
      </div>
    </header>
    {foreignVersion && dirty && <div className="studio-notice studio-notice-actions" role="alert"><span>O layout foi atualizado em outra sessão. Exporte seu rascunho antes de carregar a versão salva.</span><button type="button" className="studio-button" onClick={exportProject}><Download size={15} />Exportar rascunho</button><button type="button" className="studio-button" disabled={saving || importing} onClick={() => setConfirmReload(true)}>Recarregar versão salva</button></div>}
    {!writable && canEdit && <div className="studio-notice">A edição está pausada até a conexão com o mapa ser atualizada. Seu rascunho permanece neste dispositivo.</div>}
    {canEdit && !!staleBindings.length && <div className="studio-notice studio-notice-actions" role="alert"><span>{staleBindings.length} {staleBindings.length === 1 ? 'peça vinculada a uma mesa removida' : 'peças vinculadas a mesas removidas'}. Remova os vínculos para salvar.</span><button type="button" className="studio-button" disabled={!editable} onClick={clearMissingBindings}>Remover vínculos de mesas removidas</button></div>}
    <div className="studio-workspace">
      {editing && <aside className="studio-catalog" aria-label="Catálogo de objetos">
        <div className="studio-catalog-heading"><h2>Ateliê do salão</h2><span>{CATALOG.length} peças</span></div>
        <div className="studio-library-tabs" aria-label="Biblioteca do salão">
          <button type="button" aria-pressed={catalogTab === 'objects'} onClick={() => setCatalogTab('objects')}>Objetos</button>
          <button type="button" aria-pressed={catalogTab === 'sets'} onClick={() => setCatalogTab('sets')}>Conjuntos</button>
          <button type="button" aria-pressed={catalogTab === 'placed'} onClick={() => setCatalogTab('placed')}>No salão <span>{roomObjects.length}</span></button>
        </div>
        {catalogTab !== 'sets' && <label className="studio-search"><Search size={16} /><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={catalogTab === 'placed' ? 'Encontrar no salão' : 'Buscar em todas as peças'} aria-label="Buscar objetos" />{search && <button type="button" aria-label="Limpar busca" onClick={() => setSearch('')}><X size={14} /></button>}</label>}
        {catalogTab === 'objects' && <>
          <div className="studio-categories">{CATEGORIES.map(({ name, icon: Icon }) => <button type="button" key={name} aria-pressed={!searchTerm && category === name} onClick={() => { setCategory(name); setSearch(''); }}><Icon size={15} /><span>{name}</span><small>{CATALOG.filter((item) => item.category === name).length}</small></button>)}</div>
          <div className="studio-catalog-context"><span>{searchTerm ? 'Todas as categorias' : category}</span><span>{visibleCatalog.length} {visibleCatalog.length === 1 ? 'opção' : 'opções'}</span></div>
          <div className="studio-catalog-grid">{visibleCatalog.map((item) => <button type="button" className="studio-catalog-item" data-studio-catalog-id={item.id} draggable={editable} onDragStart={(event) => { event.dataTransfer.setData('application/x-mawall-furniture', item.id); event.dataTransfer.effectAllowed = 'copy'; }} key={item.id} onClick={() => addObject(item)} disabled={!editable} title={`Adicionar ${item.name.toLocaleLowerCase(getActiveFormatting().locale)}`}>
            <span className="studio-catalog-picture">{thumbnails[item.id] ? <img src={thumbnails[item.id]} alt="" draggable={false} /> : <Box size={32} strokeWidth={1} />}</span><span>{item.name}</span><Plus className="studio-catalog-plus" size={14} />
          </button>)}{!visibleCatalog.length && <p className="studio-empty">Nenhuma peça com esse nome. Tente “cadeira”, “porta” ou “café”.</p>}</div>
          {allowLocalAssets && <div className="studio-catalog-footer"><strong>Uma peça só sua</strong><button type="button" className="studio-button" disabled={!editable} onClick={() => modelInput.current?.click()}><Upload size={16} />Importar modelo 3D</button><small>GLB de até 4 MB. Incluído ao exportar o projeto.</small></div>}
        </>}
        {catalogTab === 'sets' && <div className="studio-composition-panel">
          <div className="studio-panel-intro"><Sparkles size={20} /><h3>Comece com um conjunto</h3><p>Adicione de uma vez. Depois, deixe cada peça do seu jeito.</p></div>
          <div className="studio-arrangements">{ARRANGEMENTS.map(({ id, name, detail, icon: Icon }) => <button type="button" key={id} disabled={!editable} onClick={() => addArrangement(id)}><span className={`studio-arrangement-art is-${id}`}><Icon size={28} strokeWidth={1.3} /></span><span><strong>{name}</strong><small>{detail}</small></span><Plus size={16} /></button>)}</div>
          <div className="studio-panel-intro studio-palette-heading"><h3>Um clima para o ambiente</h3><p>Cores e materiais combinados em um toque.</p></div>
          <div className="studio-theme-options">{THEMES.map((theme) => <button type="button" key={theme.id} disabled={!editable} onClick={() => applyTheme(theme.id)}><span className="studio-theme-colors">{theme.colors.map((color) => <i key={color} style={{ background: color }} />)}</span><span><strong>{theme.name}</strong><small>{theme.detail}</small></span></button>)}</div>
          <p className="studio-mini-help">As peças bloqueadas mantêm o acabamento. Você pode desfazer qualquer conjunto ou paleta.</p>
        </div>}
        {catalogTab === 'placed' && <div className="studio-placed-objects">
          {!!unplacedTables.length && <><div className="studio-catalog-context"><span>Mesas sem posição</span><span>{unplacedTables.length}</span></div>
            {unplacedTables.filter(table => !searchTerm || searchable(`${table.code} ${table.name ?? ''}`).includes(searchTerm)).map(table => <button type="button" key={`unplaced-${table.id}`} disabled={!editable || doc.objects.length >= 500} onClick={() => placeOperationalTable(table.id)}><span className="studio-placed-icon"><Armchair size={18} /></span><span><strong>Mesa {table.code}</strong><small>{table.capacity} lugares · adicionar em {room.name}</small></span><Plus size={15} /></button>)}</>}
          <div className="studio-catalog-context"><span>{room.name}</span><span>{visibleObjects.length} objetos</span></div>
          {visibleObjects.map((object) => <button type="button" key={object.id} aria-pressed={object.id === selectedId} onClick={() => selectObject(object.id)}><span className="studio-placed-icon" style={{ background: `${object.appearance.color}22`, color: object.appearance.color }}>{object.locked ? <Lock size={17} /> : <Box size={18} />}</span><span><strong>{object.label || 'Objeto'}</strong><small>{object.tableId ? `Mesa ${tables.find((table) => table.id === object.tableId)?.code ?? ''} · vinculada` : `${formatNumber(object.width / 100)} × ${formatNumber(object.height / 100)} m`}</small></span>{object.id === selectedId && <Check size={15} />}</button>)}
          {!visibleObjects.length && <p className="studio-empty">{searchTerm ? 'Nenhum objeto encontrado neste ambiente.' : 'Seu espaço está pronto para receber as primeiras peças.'}</p>}
        </div>}
      </aside>}
      <main className="studio-canvas-area" aria-label="Salão em três dimensões">
        <div className="studio-canvas-top"><span className="studio-scene-caption">{editing ? <><MousePointer2 size={14} />{selectingStaff ? 'Arraste o funcionário · R para girar' : 'Arraste uma peça para posicionar'}</> : <><span className="studio-live-dot" />{free} livres <span className="studio-caption-divider">/</span> {operationalTables.length} mesas</>}</span><div className="studio-canvas-tools"><button type="button" className="studio-icon-button" aria-label="Mostrar etiquetas" aria-pressed={labels} title="Etiquetas" onClick={() => setLabels(!labels)}><Eye size={16} /></button>{editing && <button type="button" className="studio-icon-button" aria-label="Mostrar grade" aria-pressed={grid} title="Grade" onClick={() => setGrid(!grid)}><Grid2X2 size={16} /></button>}<button type="button" className="studio-icon-button" aria-label="Propriedades do ambiente" title="Ambiente" onClick={() => { setInspector('room'); }}><Settings2 size={16} /></button></div></div>
        <SalonStudioScene requireWebGL={requireWebGL} onRendererUnavailable={onRendererUnavailable} document={doc} room={room} editing={editable} tables={tables} selectedId={selectedId} grid={grid} labels={labels} zoom={zoom} fitKey={fitKey} focusObject={focusObject} arcade={arcade} assets={assets} staffSelectedId={selectingStaff ? staffSelectedId : null} onSelectStaff={selectStaff} onMoveStaff={moveStaff} onSelect={selectObject} onMove={moveObject} onDragStart={beginDrag} onDragEnd={endDrag} onCatalogDrop={catalogDrop} />
        {selected && editable && !selectingStaff && <div className="studio-selection-tools"><strong>{selected.label || 'Objeto'}</strong><span /><button type="button" className="studio-icon-button" aria-label="Girar objeto" title="Girar 45° · R" onClick={() => updateObject({ rotation: (selected.rotation + 45) % 360 })} disabled={selected.locked}><RotateCw size={17} /></button><button type="button" className="studio-icon-button" aria-label="Duplicar objeto" title="Duplicar · Ctrl D" onClick={duplicate}><Copy size={17} /></button><button type="button" className="studio-icon-button" aria-label={selected.locked ? 'Desbloquear objeto' : 'Bloquear objeto'} onClick={() => updateObject({ locked: !selected.locked })}>{selected.locked ? <Lock size={17} /> : <Unlock size={17} />}</button><button type="button" className="studio-icon-button is-danger" aria-label="Remover objeto" onClick={remove} disabled={selected.locked}><Trash2 size={17} /></button></div>}
        {selected && editable && selectingStaff && <div className="studio-selection-tools studio-staff-tools"><strong>Funcionário</strong><span /><button type="button" className="studio-icon-button" aria-label="Girar funcionário" title="Girar 45° · R" disabled={selected.locked} onClick={() => { const pose = studioStaffCustomPlacement(selected.appearance, selected.width / 100, selected.height / 100); updateStaff({ ...pose, rotation: (pose.rotation + 45) % 360 }); }}><RotateCw size={17} /></button><button type="button" className="studio-icon-button" aria-label="Concluir posição do funcionário" title="Concluir" onClick={() => setStaffSelectedId(null)}><Check size={17} /></button></div>}
        <div className="studio-canvas-bottom">{editing ? <div className="studio-floor-swatches"><span>Piso</span>{MATERIALS.filter((m) => m.id !== 'metal').map((m) => <button type="button" key={m.id} aria-label={`Piso ${m.name}`} disabled={!editable} aria-pressed={room.floor === m.id} title={m.name} style={{ background: m.color }} onClick={() => updateRoom({ floor: m.id })}>{room.floor === m.id && <Check size={14} />}</button>)}</div> : <div className="studio-legend">{['AVAILABLE','OCCUPIED','WAITING_PAYMENT','DIRTY'].map((status) => <span key={status}><i style={{ background: STUDIO_STATUS[status].color }} />{STUDIO_STATUS[status].name}</span>)}</div>}
          <div className="studio-zoom">{selected && <button type="button" aria-label="Ver objeto de perto" title="Ver objeto de perto" aria-pressed={focusObject?.id === selected.id} onClick={() => { setFocusObject(focusObject?.id === selected.id ? null : selected); setZoom(1); setFitKey((v) => v + 1); }}><ScanEye size={17} /></button>}<button type="button" aria-label="Diminuir zoom" onClick={() => setZoom((v) => Math.max(.4, v - .15))}><Minus size={17} /></button><span>{Math.round(zoom * 100)}%</span><button type="button" aria-label="Aumentar zoom" onClick={() => setZoom((v) => Math.min(2.5, v + .15))}><Plus size={17} /></button><button type="button" aria-label="Enquadrar salão" title="Enquadrar" onClick={() => { setFocusObject(null); setZoom(1); setFitKey((v) => v + 1); }}><Maximize size={16} /></button></div>
        </div>
      </main>
      <aside className="studio-inspector" aria-label="Propriedades">
        {editing && <div className="studio-inspector-tabs"><button type="button" aria-pressed={inspector === 'object'} onClick={() => setInspector('object')}>Objeto</button><button type="button" aria-pressed={inspector === 'room'} onClick={() => setInspector('room')}>Ambiente</button></div>}
        {editing && inspector === 'object' && selected ? <>
          <div className="studio-inspector-heading"><div><span>Propriedades</span><h2>{selected.label || 'Objeto'}</h2></div><button type="button" className="studio-icon-button" aria-label="Fechar seleção" onClick={() => selectObject(null)}><X size={18} /></button></div>
          <div className="studio-selected-thumbnail" hidden={selectingStaff}>{thumbnails.selection && <img src={thumbnails.selection} alt={`Aparência de ${selected.label ?? 'objeto'}`} />}</div>
          {selected.locked && <div className="studio-locked-note"><Lock size={15} /><span>Peça bloqueada. Desbloqueie para personalizar.</span><button type="button" disabled={!editable} onClick={() => updateObject({ locked: false })}>Desbloquear</button></div>}
          {selectedStaffRole && <div className="studio-selection-tabs" aria-label="Personalizar estação ou funcionário"><button type="button" aria-pressed={!selectingStaff} onClick={() => setStaffSelectedId(null)}><Box size={14} />Peça</button><button type="button" aria-pressed={selectingStaff} onClick={() => setStaffSelectedId(selected.id)}><MousePointer2 size={14} />Funcionário</button></div>}
          {selectingStaff && <fieldset disabled={!editable || selected.locked} className="studio-properties studio-staff-properties"><StudioStaffControls object={selected} onChange={updateStaff} /></fieldset>}
          <fieldset disabled={!editable || selected.locked} className="studio-properties" hidden={selectingStaff}>
            {modelChoices.length > 1 && <label className="studio-full-field">Modelo<select aria-label="Modelo do objeto" value={currentModel?.id ?? ''} onChange={(e) => changeModel(e.target.value)}>{!currentModel && <option value="">Personalizado</option>}{modelChoices.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
            {['sign-wall', 'menu-board'].includes(selected.appearance.variant ?? '') && <label className="studio-full-field">Texto da peça<input maxLength={48} value={selected.appearance.text ?? ''} placeholder={selected.appearance.variant === 'menu-board' ? 'Menu do dia' : doc.brand} onChange={(e) => updateAppearance({ text: e.target.value })} /></label>}
            <label>Nome<input maxLength={80} value={selected.label ?? ''} onChange={(e) => updateObject({ label: e.target.value })} /></label>
            {selected.appearance.kind === 'table' && <><label>Formato<select value={selected.appearance.shape} onChange={(e) => updateAppearance({ shape: e.target.value as StudioAppearance['shape'] })}><option value="round">Redonda</option><option value="square">Quadrada</option><option value="rect">Retangular</option></select></label><label>Cadeiras no layout<input type="number" min={0} max={16} value={selected.appearance.seats} onChange={(e) => updateAppearance({ seats: Math.round(inputNumber(e.target.value, selected.appearance.seats, 0, 16)) })} /></label></>}
            <div className="studio-field-pair"><label>Largura (m)<input type="number" min={.1} max={50} step={.05} value={selected.width / 100} onChange={(e) => updateObject({ width: inputNumber(e.target.value, selected.width, 10, 5000, 100) })} /></label><label>Profundidade (m)<input type="number" min={.1} max={50} step={.05} value={selected.height / 100} onChange={(e) => updateObject({ height: inputNumber(e.target.value, selected.height, 10, 5000, 100) })} /></label></div>
            <label>Altura (m)<input type="number" min={.01} max={5} step={.01} value={selected.appearance.height} onChange={(e) => updateAppearance({ height: inputNumber(e.target.value, selected.appearance.height, .01, 5) })} /></label>
            <label>Elevação (cm)<input type="number" min={0} max={500} step={5} value={Math.round((selected.appearance.elevation ?? 0) * 100)} onChange={(e) => updateAppearance({ elevation: inputNumber(e.target.value, selected.appearance.elevation ?? 0, 0, 5, .01) })} /></label>
            <div className="studio-field-pair"><label>Posição X (m)<input type="number" min={-200} max={200} step={.1} value={selected.x / 100} onChange={(e) => updateObject({ x: inputNumber(e.target.value, selected.x, -20000, 20000, 100) })} /></label><label>Posição Y (m)<input type="number" min={-200} max={200} step={.1} value={selected.y / 100} onChange={(e) => updateObject({ y: inputNumber(e.target.value, selected.y, -20000, 20000, 100) })} /></label></div>
            <div className="studio-property-block"><span>Material</span><div className="studio-materials">{MATERIALS.map((m) => <button type="button" key={m.id} style={{ background: m.color }} aria-label={`Material ${m.name}`} aria-pressed={selected.appearance.material === m.id} title={m.name} onClick={() => updateAppearance({ material: m.id, color: m.color })}>{selected.appearance.material === m.id && <Check size={15} />}</button>)}</div></div>
            <label>Cor do acabamento<input type="color" value={selected.appearance.color} onChange={(e) => updateAppearance({ color: e.target.value })} /></label>
            <div className="studio-property-block"><span>{selected.appearance.kind === 'table' || selected.appearance.kind === 'chair' || selected.appearance.kind === 'sofa' ? 'Estofado' : 'Cor secundária'}</span><div className="studio-colors">{UPHOLSTERY.map((color) => <button type="button" key={color} style={{ background: color }} aria-label={`Cor ${color}`} aria-pressed={selected.appearance.accent === color} onClick={() => updateAppearance({ accent: color })} />)}<input type="color" aria-label="Cor personalizada" value={selected.appearance.accent} onChange={(e) => updateAppearance({ accent: e.target.value })} /></div></div>
            <label>Orientação<div className="studio-rotation"><button type="button" aria-label="Girar para esquerda" onClick={() => updateObject({ rotation: (selected.rotation + 315) % 360 })}><RotateCcw size={15} /></button><input type="number" aria-label="Ângulo em graus" min={-360} max={360} value={selected.rotation} onChange={(e) => updateObject({ rotation: inputNumber(e.target.value, selected.rotation, -360, 360) })} /><span>°</span><button type="button" aria-label="Girar para direita" onClick={() => updateObject({ rotation: (selected.rotation + 45) % 360 })}><RotateCw size={15} /></button></div></label>
            <label>Ambiente<select value={selected.appearance.roomId} onChange={(e) => moveToRoom(e.target.value)}>{doc.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
            {selected.appearance.kind === 'table' && <label className="studio-link-field">Vincular à mesa<select value={selected.tableId ?? ''} onChange={(e) => updateObject({ tableId: e.target.value || null })}><option value="">Sem vínculo operacional</option>{tables.filter((table) => table.id === selected.tableId || !doc.objects.some((o) => o.tableId === table.id)).map((table) => <option key={table.id} value={table.id}>Mesa {table.code} · {table.capacity} lugares</option>)}</select>{selectedTable && <small>Capacidade cadastrada: {selectedTable.capacity} lugares. A aparência não altera a comanda.</small>}</label>}
          </fieldset>
          {!!selectedWarnings.length && <div className="studio-placement-note"><span>{selectedWarnings[0].message}</span><button type="button" disabled={!editable || selected.locked} onClick={repositionSelected}>Encontrar espaço</button></div>}
          {currentModel && <button type="button" className="studio-reset-dimensions" disabled={!editable || selected.locked} onClick={() => updateObject({ width: currentModel.width, height: currentModel.depth, appearance: { ...selected.appearance, height: currentModel.height ?? selected.appearance.height } })}><RotateCcw size={13} />Usar medidas originais do modelo</button>}
          {selected.appearance.assetId && <p className="studio-local-note">Modelo importado deste dispositivo. Exporte o projeto para levar o arquivo junto.</p>}
        </> : editing || inspector === 'room' ? <>
          <div className="studio-inspector-heading"><div><span>{selected ? 'Ambiente' : 'Seu espaço'}</span><h2>{room.name}</h2></div><Layers3 size={20} /></div>
          {!editing && <p className="studio-help">Abra Personalizar para editar este ambiente.</p>}
          <fieldset disabled={!editable} className="studio-properties">
            <label className="studio-full-field">Nome do ambiente<input maxLength={80} value={room.name} onChange={(e) => updateRoom({ name: e.target.value })} onBlur={(e) => { if (!e.target.value.trim()) updateRoom({ name: 'Ambiente' }); }} /></label>
            <div className="studio-field-pair"><label>Largura (m)<input type="number" min={2} max={60} step={.5} value={room.width / 100} onChange={(e) => updateRoom({ width: inputNumber(e.target.value, room.width, 200, 6000, 100) })} /></label><label>Profundidade (m)<input type="number" min={2} max={60} step={.5} value={room.depth / 100} onChange={(e) => updateRoom({ depth: inputNumber(e.target.value, room.depth, 200, 6000, 100) })} /></label></div>
            <label>Cor das paredes<input type="color" value={room.wallColor} onChange={(e) => updateRoom({ wallColor: e.target.value })} /></label>
            <label className="studio-checkbox"><input type="checkbox" checked={room.boundary} onChange={(e) => updateRoom({ boundary: e.target.checked })} />Paredes de fundo</label>
            <div className="studio-property-section-title">Identidade do restaurante</div>
            <label className="studio-full-field">Nome no letreiro<input maxLength={30} value={doc.brand} onChange={(e) => mutate((current) => ({ ...current, brand: e.target.value }))} onBlur={(e) => { if (!e.target.value.trim()) mutate((current) => ({ ...current, brand: 'Mawall' })); }} /></label>
            <label className="studio-full-field">Complemento<input maxLength={48} value={doc.signSubtitle ?? ''} placeholder="Ex.: cozinha contemporânea" onChange={(e) => mutate((current) => ({ ...current, signSubtitle: e.target.value }))} /></label>
            <label className="studio-full-field">Estilo do letreiro<select value={doc.signStyle ?? 'brass'} onChange={(e) => { const signStyle = e.target.value as StudioDocument['signStyle']; mutate((current) => ({ ...current, signStyle })); }}><option value="brass">Letras em latão</option><option value="lightbox">Caixa de luz</option><option value="minimal">Tipografia minimalista</option></select></label>
            <label className="studio-checkbox"><input type="checkbox" checked={doc.signVisible !== false} onChange={(e) => mutate((current) => ({ ...current, signVisible: e.target.checked }))} />Mostrar letreiro</label>
            <div className="studio-property-section-title">Clientes arcade</div>
            <label className="studio-checkbox"><input type="checkbox" checked={arcadeAnimationsEnabled(doc)} onChange={e => mutate(current => ({ ...current, data: { ...current.data, mawallArcade: { ...(isRecord(current.data.mawallArcade) ? current.data.mawallArcade : {}), enabled: e.target.checked } } }))} />Animar chegadas e saídas</label>
            <label className="studio-full-field">Entrada dos clientes<select value={arcadeRoomEntrance(doc, room)} onChange={e => { const entrance = e.target.value; mutate(current => { const settings = isRecord(current.data.mawallArcade) ? current.data.mawallArcade : {}; return { ...current, data: { ...current.data, mawallArcade: { ...settings, entrances: { ...(isRecord(settings.entrances) ? settings.entrances : {}), [room.id]: entrance } } } }; }); }}><option value="front">Frente do ambiente</option><option value="auto">Porta mais próxima da frente</option>{arcadeDoors.map(door => <option key={door.id} value={door.id}>{door.label}</option>)}{!['front', 'auto', ...arcadeDoors.map(door => door.id)].includes(arcadeRoomEntrance(doc, room)) && <option value={arcadeRoomEntrance(doc, room)}>Porta removida · usando a frente</option>}</select></label>
            <p className="studio-help">Movimento ilustrativo. Ao abrir a mesa, o grupo entra; ao encerrar, sai. A quantidade informada na comanda permanece independente dos bonecos.</p>
            <div className="studio-property-section-title">Luz e atmosfera</div>
            <label>Intensidade da luz<input type="range" min={.5} max={2} step={.05} value={doc.brightness} onChange={(e) => { const brightness = inputNumber(e.target.value, doc.brightness, .5, 2); mutate((current) => ({ ...current, brightness })); }} /></label>
          </fieldset>
          {editing && <button type="button" className="studio-room-palettes" onClick={() => setCatalogTab('sets')}><Sparkles size={16} /><span>Explorar conjuntos e paletas</span></button>}
          <div className="studio-room-summary"><strong>{formatNumber(room.width * room.depth / 10000, { maximumFractionDigits: 1 })} m²</strong><span>{roomObjects.length} objetos · {operationalTables.length} mesas</span></div>
          {editing && <p className="studio-help">Use paredes, portas e áreas de piso do catálogo para desenhar a planta. Adicione ambientes para separar varanda, mezanino ou outros andares.</p>}
        </> : selectedTable && selected ? <>
          <div className="studio-inspector-heading"><div><span>{previewOnly ? 'Prévia da mesa' : 'Atendimento'}</span><h2>Mesa {selectedTable.code}</h2></div><button type="button" className="studio-icon-button" aria-label="Fechar mesa" onClick={() => selectObject(null)}><X size={18} /></button></div>
          <div className="studio-table-status" style={{ color: STUDIO_STATUS[selectedTable.status]?.color }}><span style={{ background: STUDIO_STATUS[selectedTable.status]?.color }} />{STUDIO_STATUS[selectedTable.status]?.name}</div>
          <div className="studio-operational-detail"><Armchair size={21} /><span>Capacidade<strong>{selectedTable.capacity} lugares</strong></span></div>
          {!previewOnly && selectedTable.sessions?.filter((s) => s.id === selectedTable.currentSessionId).map((session) => <div key={session.id} className="studio-session-details"><div><span>Pessoas na mesa</span><strong>{session.partySize ?? 'Não informado'}</strong></div><div><span>Abertura</span><strong>{formatTime(session.openedAt)}</strong></div>{session.bill && <div><span>Consumo</span><strong>{formatMoney(session.bill.totalCents)}</strong></div>}</div>)}
          <div className="studio-inspector-spacer" />{!previewOnly && <button type="button" className="studio-button studio-primary studio-open-bill" disabled={!onOpenTable || !writable || saving || importing} onClick={() => onOpenTable?.(selectedTable.id)}><Eye size={17} />Ver comanda</button>}
          {previewOnly && <p className="studio-help">Volte ao salão para acompanhar o atendimento e abrir comandas.</p>}
        </> : <>
          <div className="studio-inspector-heading"><div><span>Visão do salão</span><h2>{room.name}</h2></div><Layers3 size={21} /></div><div className="studio-overview-number">{free}<span>mesas livres</span></div><p className="studio-help">{previewOnly ? 'Confira a disposição das mesas e dos objetos antes de salvar o layout.' : 'Selecione uma mesa para consultar o atendimento e abrir a comanda.'}</p><div className="studio-operation-list">{operationalTables.map((table) => <button type="button" key={table.id} onClick={() => selectObject(roomObjects.find((o) => o.tableId === table.id)!.id)}><i style={{ background: STUDIO_STATUS[table.status]?.color }} /><strong>Mesa {table.code}</strong><span>{STUDIO_STATUS[table.status]?.name}</span></button>)}</div>
          {selected && !selected.tableId && <p className="studio-local-note">{selected.label}: objeto sem vínculo com uma mesa da operação.</p>}
        </>}
        {editing && <div className="studio-inspector-bottom"><label className="studio-checkbox"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} />Ajustar à grade</label><div className="studio-project-actions"><button type="button" title="Exportar projeto completo" onClick={exportProject}><Download size={15} />Exportar</button><button type="button" disabled={!editable} title="Importar projeto JSON" onClick={() => projectInput.current?.click()}><Upload size={15} />Importar</button></div></div>}
      </aside>
    </div>
    <footer className="studio-statusbar"><span>{previewOnly ? 'Prévia do layout · clientes ilustrativos' : local ? 'Demonstração local · clientes ilustrativos' : 'Salão vivo · clientes ilustrativos'}{dirty ? ' · alterações não salvas' : ''}</span><span>{editing ? 'R girar · setas mover · Ctrl D duplicar · Ctrl Z desfazer · Esc soltar' : 'Arraste para mover a câmera · botão direito para girar'}</span></footer>
    {sameIdentity && message && <div role={message.error ? 'alert' : 'status'} className={`studio-toast ${message.error ? 'is-error' : ''}`}><span>{message.error ? <Box size={18} /> : <Check size={18} />}</span><p>{message.text}</p><button type="button" aria-label="Fechar aviso" onClick={() => setMessage(null)}><X size={17} /></button></div>}
    <input ref={projectInput} type="file" accept=".json,application/json" hidden onChange={(e) => void importProject(e)} /><input ref={modelInput} type="file" accept=".glb,model/gltf-binary" hidden onChange={(e) => void importModel(e)} />
    {editing && <StudioCatalogThumbnails cachedIds={Object.keys(thumbnails)} items={catalogTab === 'objects' ? visibleCatalog : []} onCapture={captureThumbnail} selected={selected} />}
    {sameIdentity && confirmReload && <FloorModal title="Descartar rascunho e recarregar?" body="As alterações não salvas serão descartadas. Exporte o rascunho antes de continuar se quiser manter uma cópia." onDismiss={() => setConfirmReload(false)} actions={[{ id: 'keep', label: 'Manter rascunho', tone: 'neutral', onSelect: () => setConfirmReload(false) }, { id: 'reload', label: 'Descartar e recarregar', tone: 'primary', onSelect: reloadCanonical }]} />}
    {sameIdentity && confirmExit && <FloorModal title="Sair da personalização?" body="Há alterações no rascunho que ainda não foram salvas." onDismiss={() => setConfirmExit(false)} actions={[{ id: 'stay', label: 'Continuar editando', tone: 'neutral', onSelect: () => setConfirmExit(false) }, { id: 'leave', label: 'Descartar e sair', tone: 'primary', onSelect: () => { discardedDraft.current = true; checkpointStudioDraft(doc, false, storageKey); setConfirmExit(false); onBack?.(); } }]} />}
  </div>;
}
