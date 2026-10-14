import { DialogPresence, DialogSurface } from "../../ui/dialog-presence";
import { operatorErrorMessage } from "../../lib/operator-error";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBranchSettingsContext } from "../../app/use-branch-settings-context";
import { formatCurrency } from "../../ui/formatters";
import i18n from "../../i18n";
import {
  AlertTriangle,
  Armchair,
  Banknote,
  Bath,
  BellRing,
  CalendarClock,
  ChefHat,
  ChevronRight,
  Circle,
  Clock,
  ConciergeBell,
  Copy,
  DoorOpen,
  Edit3,
  Flame,
  Grip,
  Hand,
  Layers3,
  LayoutTemplate,
  Leaf,
  Lock,
  LogIn,
  LogOut,
  Crosshair,
  Magnet,
  Maximize2,
  Minimize2,
  Minus,
  MousePointer2,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  Plus,
  Radar,
  Receipt,
  RectangleHorizontal,
  RotateCcw,
  RotateCw,
  Redo2,
  Save,
  ScanLine,
  Search,
  SlidersHorizontal,
  Sofa,
  Soup,
  Sparkles,
  Square,
  Trash2,
  Type,
  Undo2,
  Users,
  Wine,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type FormEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { usePermissions } from "../../auth/permissions";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import {
  ApiError,
  api,
  type FloorMap,
  type FloorMapLayoutObjectInput,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
import {
  floorMapRemoteState,
  resolveWritableFloorMap,
  type FloorMapAuthorityState,
} from "../../lib/floor-map-authority";
import {
  deriveRemoteDataState,
  type RemoteDataSourceState,
} from "../../lib/remote-data-state";
import {
  buildFloorCockpit,
  tableHeatBy,
  heatModeLabel,
  heatModeHint,
  tableMeta,
  tableRisk,
  type HeatMode,
  type FloorCockpitSnapshot,
  type FloorPriority,
} from "../../lib/floor-intel";
import { Eye } from "lucide-react";
import { FloorModal } from "./FloorModal";
import { describeFloorSaveError } from "./floor-errors";
import {
  normalizeFloorObjectType,
  normalizeFloorObjectsForSave,
} from "./floor-object-types";
import {
  centeredFloorItemBounds,
  fitFloorCamera,
  mergeFloorBounds,
  type FloorCamera,
} from "./floor-camera";
import { SalonLiveScene, type SalonTableTelemetry } from "./SalonLiveScene";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import "../../features/floor/editor-v2.css";
import "../../features/floor/editor-shell.css";

type FloorMapCanvasProps = {
  token: string | null;
  tables: RestaurantTable[];
  selectedTableId: string | null;
  onSelectTable: (tableId: string) => void;
  onOpenTable?: (tableId: string) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => void | Promise<void>;
  onRefresh: () => Promise<void> | void;
  canEdit?: boolean;
  onEditorModeChange?: (editing: boolean) => void;
  /** Abre ja no modo edicao (o SalonView usa o canvas so como editor de layout). */
  defaultEditorMode?: boolean;
  activeMap: FloorMap | null;
  activeMapAuthority: FloorMapAuthorityState;
  activeMapUpdatedAt: number;
  onRetryActiveMap: () => Promise<unknown> | unknown;
  onRemoteSourcesChange?: (sources: RemoteDataSourceState[]) => void;
};

type TableLayout = {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  shape: string;
  locked: boolean;
  metadata: Record<string, unknown>;
};

type VisualTable = TableLayout & {
  table: RestaurantTable;
  hasRealObject: boolean;
};

type FloorObjectLayout = {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  locked: boolean;
  metadata: Record<string, unknown>;
};

type EditorTool = "select" | "pan";
type FloorViewMode = "operation" | "xray" | "heatmap";
type PointerTarget = "table" | "object" | "stage";
type PointerAction = "move" | "resize" | "rotate" | "pan";
type ResizeHandle = "nw" | "ne" | "sw" | "se";

type PointerDraft = {
  target: PointerTarget;
  targetId?: string;
  action: PointerAction;
  handle?: ResizeHandle;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  originX: number;
  originY: number;
  originWidth: number;
  originHeight: number;
  originRotation: number;
  startAngle: number;
  moved: boolean;
  /** Estado do rascunho antes do arraste, para o desfazer da toolbar. */
  history?: EditorSnapshot;
};

type EditorSnapshot = {
  layouts: Record<string, TableLayout>;
  objects: Record<string, FloorObjectLayout>;
};

type LayoutIssue = {
  id: string;
  label: string;
  detail: string;
};

type NewTableDraft = {
  code: string;
  name: string;
  capacity: number;
  minCapacity: number;
  x: number;
  y: number;
  width: number;
  height: number;
  shape: string;
};

const DRAG_THRESHOLD = 7;
const STAGE_PADDING = 58;
const STAGE_MIN_WIDTH = 760;
const STAGE_MIN_HEIGHT = 420;
const EMPTY_STAGE_WIDTH = 860;
const EMPTY_STAGE_HEIGHT = 480;

const statusKeys: Record<TableStatus, string> = {
  AVAILABLE: "available",
  OCCUPIED: "occupied",
  WAITING_SERVICE: "waitingService",
  ORDER_IN_PROGRESS: "orderInProgress",
  WAITING_PAYMENT: "waitingPayment",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

function statusLabelOf(t: TFunction, status: TableStatus) {
  return t(`floor.canvas.status.${statusKeys[status]}`);
}

function shortStatusLabelOf(t: TFunction, status: TableStatus) {
  return t(`floor.canvas.statusShort.${statusKeys[status]}`);
}

const shapeValues = ["round", "square", "rect"] as const;

function shapeLabelOf(t: TFunction, shape: string) {
  return t(`floor.canvas.shape.${shape}`);
}

const objectTypeKeys: Record<string, string> = {
  wall: "wall",
  divider: "divider",
  door: "door",
  window: "window",
  bar: "bar",
  kitchen: "kitchen",
  cashier: "cashier",
  bathroom: "bathroom",
  plant: "plant",
  sofa: "sofa",
  area: "area",
  text: "text",
  entrance: "entrance",
  exit: "exit",
  pillar: "pillar",
  pass: "pass",
  reception: "reception",
  waiting_area: "waitingArea",
  decoration: "decoration",
};

function objectTypeLabelOf(t: TFunction, type: string): string | undefined {
  const key = objectTypeKeys[type];
  return key ? t(`floor.objectType.${key}`) : undefined;
}

const objectTypeIcons: Record<string, typeof ChefHat> = {
  door: DoorOpen,
  window: PanelTop,
  bar: Wine,
  kitchen: ChefHat,
  cashier: Banknote,
  bathroom: Bath,
  plant: Leaf,
  sofa: Sofa,
  text: Type,
  entrance: LogIn,
  exit: LogOut,
  pass: ChefHat,
  reception: LogIn,
  waiting_area: Sofa,
  decoration: Leaf,
};

function priorityLabelOf(t: TFunction, priority: FloorPriority) {
  return t(`floor.canvas.priority.${priority}`);
}

type SeatSpot = { x: number; y: number; angle: number };

function seatPositions(
  shape: string,
  width: number,
  height: number,
  capacity: number,
): SeatSpot[] {
  const count = Math.max(1, Math.min(capacity, 12));
  const seats: SeatSpot[] = [];

  if (shape === "round") {
    for (let index = 0; index < count; index += 1) {
      const angle = (index / count) * Math.PI * 2 - Math.PI / 2;

      seats.push({
        x: Math.cos(angle) * (width / 2 + 9),
        y: Math.sin(angle) * (height / 2 + 9),
        angle: (angle * 180) / Math.PI + 90,
      });
    }

    return seats;
  }

  const topSlots = Math.ceil(count / 2);
  const bottomSlots = count - topSlots;

  for (let index = 0; index < topSlots; index += 1) {
    seats.push({
      x: ((index + 1) / (topSlots + 1)) * width - width / 2,
      y: -(height / 2 + 9),
      angle: 0,
    });
  }

  for (let index = 0; index < bottomSlots; index += 1) {
    seats.push({
      x: ((index + 1) / (bottomSlots + 1)) * width - width / 2,
      y: height / 2 + 9,
      angle: 180,
    });
  }

  return seats;
}

const ambientParticles = Array.from({ length: 16 }, (_, index) => ({
  left: (index * 61 + 13) % 100,
  top: (index * 37 + 9) % 100,
  delay: (index % 8) * 1.9,
  duration: 16 + (index % 5) * 5,
  size: index % 3 === 0 ? 5 : 3,
}));

/**
 * Tipos que só existem na biblioteca nova (sem chave em floor.objectType.*).
 * O texto padrão em pt-BR garante rótulo correto mesmo antes de o catálogo
 * de traduções receber as chaves floor.editorShell.type.*.
 */
const extraObjectTypeDefaults: Record<string, string> = {
  pillar: "Pilar",
  pass: "Passe",
  reception: "Recepção",
  waiting: "Área de espera",
  decor: "Decoração",
};

function editorObjectTypeLabel(t: TFunction, type: string): string | undefined {
  const known = objectTypeLabelOf(t, type);
  if (known) return known;

  const fallback = extraObjectTypeDefaults[type];
  return fallback ? t(`floor.editorShell.type.${type}`, fallback) : undefined;
}

type TableLibraryItem = {
  kind: "table";
  id: string;
  labelKey: string;
  labelDefault: string;
  shape: string;
  capacity: number;
  width: number;
  height: number;
  icon: typeof ChefHat;
};

type ObjectLibraryItem = {
  kind: "object";
  id: string;
  type: string;
  width: number;
  height: number;
  icon: typeof ChefHat;
};

type LibraryItem = TableLibraryItem | ObjectLibraryItem;

type LibraryCategory = {
  key: string;
  labelKey: string;
  labelDefault: string;
  icon: typeof ChefHat;
  items: LibraryItem[];
};

const LIBRARY_DND_TYPE = "application/x-ros-floor-item";

const libraryCategories: LibraryCategory[] = [
  {
    key: "tables",
    labelKey: "floor.editorShell.category.tables",
    labelDefault: "Mesas",
    icon: Armchair,
    items: [
      {
        kind: "table",
        id: "table-round-2",
        labelKey: "floor.editorShell.item.round2",
        labelDefault: "Redonda · 2 lugares",
        shape: "round",
        capacity: 2,
        width: 72,
        height: 72,
        icon: Circle,
      },
      {
        kind: "table",
        id: "table-round-4",
        labelKey: "floor.editorShell.item.round4",
        labelDefault: "Redonda · 4 lugares",
        shape: "round",
        capacity: 4,
        width: 96,
        height: 96,
        icon: Circle,
      },
      {
        kind: "table",
        id: "table-rect-4",
        labelKey: "floor.editorShell.item.rect4",
        labelDefault: "Retangular · 4 lugares",
        shape: "rect",
        capacity: 4,
        width: 116,
        height: 76,
        icon: RectangleHorizontal,
      },
      {
        kind: "table",
        id: "table-rect-6",
        labelKey: "floor.editorShell.item.rect6",
        labelDefault: "Retangular · 6 lugares",
        shape: "rect",
        capacity: 6,
        width: 150,
        height: 80,
        icon: RectangleHorizontal,
      },
      {
        kind: "table",
        id: "table-community",
        labelKey: "floor.editorShell.item.community",
        labelDefault: "Comunitária · 10 lugares",
        shape: "rect",
        capacity: 10,
        width: 220,
        height: 86,
        icon: Users,
      },
    ],
  },
  {
    key: "structure",
    labelKey: "floor.editorShell.category.structure",
    labelDefault: "Estrutura",
    icon: LayoutTemplate,
    items: [
      {
        kind: "object",
        id: "wall",
        type: "wall",
        width: 220,
        height: 18,
        icon: Minus,
      },
      {
        kind: "object",
        id: "divider",
        type: "divider",
        width: 180,
        height: 14,
        icon: Grip,
      },
      {
        kind: "object",
        id: "door",
        type: "door",
        width: 72,
        height: 18,
        icon: DoorOpen,
      },
      {
        kind: "object",
        id: "window",
        type: "window",
        width: 120,
        height: 16,
        icon: PanelTop,
      },
      {
        kind: "object",
        id: "pillar",
        type: "pillar",
        width: 42,
        height: 42,
        icon: Square,
      },
    ],
  },
  {
    key: "operation",
    labelKey: "floor.editorShell.category.operation",
    labelDefault: "Operação",
    icon: ConciergeBell,
    items: [
      {
        kind: "object",
        id: "bar",
        type: "bar",
        width: 180,
        height: 72,
        icon: Wine,
      },
      {
        kind: "object",
        id: "kitchen",
        type: "kitchen",
        width: 190,
        height: 90,
        icon: ChefHat,
      },
      {
        kind: "object",
        id: "cashier",
        type: "cashier",
        width: 96,
        height: 72,
        icon: Banknote,
      },
      {
        kind: "object",
        id: "pass",
        type: "pass",
        width: 150,
        height: 46,
        icon: Soup,
      },
      {
        kind: "object",
        id: "reception",
        type: "reception",
        width: 120,
        height: 70,
        icon: ConciergeBell,
      },
      {
        kind: "object",
        id: "waiting",
        type: "waiting_area",
        width: 170,
        height: 100,
        icon: Clock,
      },
    ],
  },
  {
    key: "ambience",
    labelKey: "floor.editorShell.category.ambience",
    labelDefault: "Ambiente",
    icon: Leaf,
    items: [
      {
        kind: "object",
        id: "sofa",
        type: "sofa",
        width: 150,
        height: 62,
        icon: Sofa,
      },
      {
        kind: "object",
        id: "plant",
        type: "plant",
        width: 54,
        height: 54,
        icon: Leaf,
      },
      {
        kind: "object",
        id: "decor",
        type: "decoration",
        width: 60,
        height: 60,
        icon: Sparkles,
      },
      {
        kind: "object",
        id: "bathroom",
        type: "bathroom",
        width: 112,
        height: 76,
        icon: Bath,
      },
      {
        kind: "object",
        id: "text",
        type: "text",
        width: 140,
        height: 42,
        icon: Type,
      },
      {
        kind: "object",
        id: "area",
        type: "area",
        width: 260,
        height: 150,
        icon: Layers3,
      },
    ],
  },
];

const libraryItemById = new Map<string, LibraryItem>(
  libraryCategories.flatMap((category) =>
    category.items.map((item) => [item.id, item] as const),
  ),
);

function libraryItemLabel(t: TFunction, item: LibraryItem): string {
  if (item.kind === "table") return t(item.labelKey, item.labelDefault);

  return (
    editorObjectTypeLabel(t, item.type) ?? t("floor.common.objectFallback")
  );
}

const inspectorObjectTypes = [
  ...Object.keys(objectTypeKeys),
  ...Object.keys(extraObjectTypeDefaults),
];

function createEmptyNewTableDraft(
  tablesCount: number,
  t: TFunction,
): NewTableDraft {
  return {
    code: String(tablesCount + 1).padStart(2, "0"),
    name: t("floor.common.table", { code: tablesCount + 1 }),
    capacity: 4,
    minCapacity: 1,
    x: 128,
    y: 128,
    width: 94,
    height: 76,
    shape: "round",
  };
}

export function FloorMapCanvas({
  token,
  tables,
  selectedTableId,
  onSelectTable,
  onOpenTable,
  onRefresh,
  canEdit = false,
  onEditorModeChange,
  defaultEditorMode = false,
  activeMap,
  activeMapAuthority,
  activeMapUpdatedAt,
  onRetryActiveMap,
  onRemoteSourcesChange,
}: FloorMapCanvasProps) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const online = useOnlineStatus();
  const queryClient = useQueryClient();
  const pointerRef = useRef<PointerDraft | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const createTableDialogRef = useRef<HTMLFormElement | null>(null);

  const { settings: branchSettings } = useBranchSettingsContext();

  const [editorMode, setEditorMode] = useState(defaultEditorMode);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
  const [operationPreviewOpen, setOperationPreviewOpen] = useState(false);
  const [viewMode, setViewMode] = useState<FloorViewMode>("operation");
  const [autoFit, setAutoFit] = useState(true);
  const [editorTool, setEditorTool] = useState<EditorTool>("select");
  const [snapToGrid, setSnapToGrid] = useState(
    branchSettings?.floorMapSnapToGrid ?? true,
  );
  const [gridSize, setGridSize] = useState(
    branchSettings?.floorMapGridSize ?? 20,
  );
  const [zoom, setZoom] = useState(1);
  const [intelCollapsed, setIntelCollapsed] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [heatMode, setHeatMode] = useState<HeatMode>("consumo");
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const committedViewportSizeRef = useRef({ width: 0, height: 0 });
  const [draftLayouts, setDraftLayouts] = useState<Record<string, TableLayout>>(
    {},
  );
  const [draftObjects, setDraftObjects] = useState<
    Record<string, FloorObjectLayout>
  >({});
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [tableSearch, setTableSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<TableStatus | "ALL">("ALL");
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTableCodeError, setNewTableCodeError] = useState<string | null>(
    null,
  );
  const [newTableDraft, setNewTableDraft] = useState<NewTableDraft>(() =>
    createEmptyNewTableDraft(tables.length, t),
  );
  const [tableDraft, setTableDraft] = useState({
    code: "",
    name: "",
    capacity: 4,
    minCapacity: 1,
    sortOrder: 0,
  });
  const [libraryCollapsed, setLibraryCollapsed] = useState(false);
  const [validationIssues, setValidationIssues] = useState<
    LayoutIssue[] | null
  >(null);
  // Desfazer/refazer: histórico de snapshots do rascunho, só em memória.
  const historyRef = useRef<{
    past: EditorSnapshot[];
    future: EditorSnapshot[];
  }>({ past: [], future: [] });
  const [historySize, setHistorySize] = useState({ past: 0, future: 0 });
  const lastHistoryMarkRef = useRef({ key: "", at: 0 });
  const draftStateRef = useRef<EditorSnapshot>({ layouts: {}, objects: {} });
  const editorKeysRef = useRef<(event: KeyboardEvent) => void>(() => {});
  const lastEditorFitViewportRef = useRef({
    width: 0,
    height: 0,
    contentKey: "",
  });

  const closeCreateTableDialog = () => {
    setShowCreateForm(false);
    setNewTableCodeError(null);
  };

  useDialogLifecycle(
    createTableDialogRef,
    closeCreateTableDialog,
    editorMode && showCreateForm,
  );

  const showReservationBadges =
    branchSettings?.showReservationBadgesOnMap ?? true;
  const canReadReservations = can("reservation.manage");
  const reservationSourceEnabled =
    Boolean(token) && showReservationBadges && canReadReservations;
  const reservationsQuery = useQuery({
    queryKey: ["floor-reservations"],
    queryFn: () => api.reservations(token as string, { status: "CONFIRMED" }),
    enabled: reservationSourceEnabled,
    staleTime: 60_000,
    // Cadencia garantida < staleAfterMs (2min). Fonte desabilitada nao poll:
    // `enabled: false` tambem desliga o intervalo.
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const reservationsState = deriveRemoteDataState({
    signals: [reservationsQuery],
    hasData: reservationSourceEnabled && reservationsQuery.data !== undefined,
    isEmpty:
      reservationSourceEnabled &&
      reservationsQuery.data !== undefined &&
      reservationsQuery.data.length === 0,
    online,
    unavailable: !reservationSourceEnabled,
    staleAfterMs: 2 * 60_000,
  });
  const reservationDataVisible =
    reservationsState === "ready" ||
    reservationsState === "ready-empty" ||
    reservationsState === "stale-refetch" ||
    reservationsState === "offline-stale";
  const mapState = floorMapRemoteState(activeMapAuthority);

  useEffect(() => {
    onRemoteSourcesChange?.([
      {
        state: reservationsState,
        updatedAt: reservationsQuery.dataUpdatedAt,
        enabled: reservationSourceEnabled,
      },
    ]);
  }, [
    onRemoteSourcesChange,
    reservationSourceEnabled,
    reservationsQuery.dataUpdatedAt,
    reservationsState,
  ]);

  // Mesas com reserva confirmada comecando entre -15min e +2h (badge no mapa).
  const reservedTableIds = useMemo(() => {
    const ids = new Set<string>();
    if (!showReservationBadges) return ids;
    const now = Date.now();
    for (const r of reservationDataVisible
      ? (reservationsQuery.data ?? [])
      : []) {
      if (!r.tableId || r.status !== "CONFIRMED") continue;
      const startsAt = new Date(r.startsAt).getTime();
      if (startsAt >= now - 15 * 60_000 && startsAt <= now + 120 * 60_000) {
        ids.add(r.tableId);
      }
    }
    return ids;
  }, [reservationDataVisible, reservationsQuery.data, showReservationBadges]);

  const baseVisualTables = useMemo(() => {
    return tables
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
      .map((table, index) => buildVisualTable(table, index, activeMap));
  }, [tables, activeMap]);

  const baseFloorObjects = useMemo(() => {
    const persistedObjects = (activeMap?.objects ?? [])
      .filter(
        (object) =>
          !object.tableId && safeFloorObjectType(object.type) !== "table",
      )
      .map((object) => ({
        source: object as unknown as Record<string, unknown>,
        legacyTopLeft: false,
      }));
    const mapData = toRecord(activeMap?.data);
    const legacyFixedObjects = recordArray(mapData.fixedObjects).filter(
      (object) => safeFloorObjectType(object.type) !== "table",
    );
    const legacyObjects = recordArray(mapData.objects).filter(
      (object) => safeFloorObjectType(object.type) !== "table",
    );
    const singletonTypes = new Set([
      "bar",
      "kitchen",
      "cashier",
      "entrance",
      "exit",
    ]);
    const shouldKeepLegacyObject = (source: Record<string, unknown>) => {
      const type = safeFloorObjectType(source.type);
      const label = stringFrom(source.label, "").trim().toLowerCase();

      return !persistedObjects.some(({ source: persisted }) => {
        const persistedType = safeFloorObjectType(persisted.type);
        const persistedLabel = stringFrom(persisted.label, "")
          .trim()
          .toLowerCase();

        return (
          stringFrom(persisted.id, "") === stringFrom(source.id, "") ||
          (persistedType === type &&
            (singletonTypes.has(type) ||
              (label.length > 0 && persistedLabel === label)))
        );
      });
    };
    const candidates = [
      ...persistedObjects,
      ...legacyFixedObjects
        .filter(shouldKeepLegacyObject)
        .map((source) => ({ source, legacyTopLeft: true })),
      ...legacyObjects
        .filter(shouldKeepLegacyObject)
        .map((source) => ({ source, legacyTopLeft: true })),
    ];
    const seen = new Set<string>();

    return candidates
      .map(({ source, legacyTopLeft }, index) =>
        buildVisualObject(source, index, t, legacyTopLeft),
      )
      .filter((object) => {
        const key = `${object.id}:${object.type}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }, [activeMap, t]);

  // Mantem edicoes em andamento a salvo de refetches em tempo real: se ha mudancas
  // nao salvas no editor, NAO reconstruir as posicoes (senao "muda tudo" sozinho).
  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  // Modo Foco: vira tela cheia e reajusta o salao ao novo espaco.
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("floor-focus-mode", focusMode);
    if (focusMode) setAutoFit(true);
    return () => root.classList.remove("floor-focus-mode");
  }, [focusMode]);

  // Sair do foco com Esc.
  useEffect(() => {
    if (!focusMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFocusMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusMode]);

  useEffect(() => {
    if (dirtyRef.current) return;

    const next: Record<string, TableLayout> = {};

    baseVisualTables.forEach((item) => {
      next[item.table.id] = {
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        rotation: item.rotation,
        zIndex: item.zIndex,
        shape: item.shape,
        locked: item.locked,
        metadata: item.metadata,
      };
    });

    setDraftLayouts(next);
    setSelectedObjectId(null);
    setDirty(false);
    setMessage(null);
    // Planta recarregada: o histórico local deixa de fazer sentido.
    historyRef.current = { past: [], future: [] };
    lastHistoryMarkRef.current = { key: "", at: 0 };
    setHistorySize({ past: 0, future: 0 });
    setValidationIssues(null);
  }, [activeMap?.id, activeMap?.version, baseVisualTables, tables.length]);

  // Espelho sempre-fresco do rascunho para funções estáveis (undo/atalhos).
  useEffect(() => {
    draftStateRef.current = { layouts: draftLayouts, objects: draftObjects };
  }, [draftLayouts, draftObjects]);

  useEffect(() => {
    const next: Record<string, FloorObjectLayout> = {};

    baseFloorObjects.forEach((object) => {
      next[object.id] = object;
    });

    setDraftObjects(next);
  }, [baseFloorObjects]);

  useEffect(() => {
    setNewTableDraft(createEmptyNewTableDraft(tables.length, t));
    setNewTableCodeError(null);
  }, [tables.length, t]);

  useEffect(() => {
    const viewport = viewportRef.current;

    if (!viewport) return;

    const observedViewport = viewport;
    let viewportResizeFrame: number | null = null;
    let lastFrameSize = { width: -1, height: -1 };
    let stableViewportFrames = 0;

    function readViewportSize() {
      return {
        width: observedViewport.clientWidth,
        height: observedViewport.clientHeight,
      };
    }

    function flushViewportSize() {
      viewportResizeFrame = null;

      const nextSize = readViewportSize();
      const sizeStayedStable =
        nextSize.width === lastFrameSize.width &&
        nextSize.height === lastFrameSize.height;

      lastFrameSize = nextSize;
      stableViewportFrames = sizeStayedStable ? stableViewportFrames + 1 : 0;

      // A sidebar muda a largura durante varios frames. Duas leituras
      // consecutivas estaveis evitam publicar os pixels intermediarios no React.
      if (stableViewportFrames < 2) {
        viewportResizeFrame = window.requestAnimationFrame(flushViewportSize);
        return;
      }

      const committedSize = committedViewportSizeRef.current;

      if (
        nextSize.width === committedSize.width &&
        nextSize.height === committedSize.height
      ) {
        return;
      }

      committedViewportSizeRef.current = nextSize;
      setViewportSize(nextSize);
    }

    function queueViewportMeasurement() {
      stableViewportFrames = 0;

      if (viewportResizeFrame !== null) return;

      viewportResizeFrame = window.requestAnimationFrame(flushViewportSize);
    }

    queueViewportMeasurement();

    const observer = new ResizeObserver(queueViewportMeasurement);
    observer.observe(observedViewport);

    return () => {
      observer.disconnect();

      if (viewportResizeFrame !== null) {
        window.cancelAnimationFrame(viewportResizeFrame);
      }
    };
  }, [editorMode]);

  useEffect(() => {
    onEditorModeChange?.(editorMode);
  }, [editorMode, onEditorModeChange]);

  // Atalhos do editor: o listener é estável e delega para a versão mais
  // recente do handler (guardada em ref a cada render).
  useEffect(() => {
    if (!editorMode) return;

    const onKey = (event: KeyboardEvent) => editorKeysRef.current(event);

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editorMode]);

  const [, setClockTick] = useState(0);

  useEffect(() => {
    const id = window.setInterval(
      () => setClockTick((tick) => tick + 1),
      30_000,
    );

    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;

    if (!viewport) return;

    function onWheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;

      event.preventDefault();
      setAutoFit(false);
      setZoom((current) =>
        roundNumber(
          clamp(current + (event.deltaY < 0 ? 0.08 : -0.08), 0.34, 1.6),
        ),
      );
    }

    viewport.addEventListener("wheel", onWheel, { passive: false });

    return () => viewport.removeEventListener("wheel", onWheel);
  }, [editorMode]);

  const visualTables = useMemo(() => {
    return baseVisualTables.map((item) => ({
      ...item,
      ...(draftLayouts[item.table.id] ?? {}),
    }));
  }, [baseVisualTables, draftLayouts]);

  const displayedVisualTables = useMemo(() => {
    const term = tableSearch.trim().toLocaleLowerCase();

    return visualTables.filter((item) => {
      if (statusFilter !== "ALL" && item.table.status !== statusFilter) {
        return false;
      }

      if (!term) return true;

      return (
        item.table.code.toLocaleLowerCase().includes(term) ||
        item.table.name?.toLocaleLowerCase().includes(term) ||
        item.table.floorArea?.name?.toLocaleLowerCase().includes(term)
      );
    });
  }, [statusFilter, tableSearch, visualTables]);

  const matchedTableIds = useMemo(() => {
    return new Set(displayedVisualTables.map((item) => item.table.id));
  }, [displayedVisualTables]);

  const hasActiveFilter =
    statusFilter !== "ALL" || tableSearch.trim().length > 0;

  const visualObjects = useMemo(() => {
    return Object.values(draftObjects).sort(
      (a, b) => a.zIndex - b.zIndex || a.label.localeCompare(b.label),
    );
  }, [draftObjects]);

  const selectedTable = useMemo(() => {
    return tables.find((table) => table.id === selectedTableId) ?? null;
  }, [tables, selectedTableId]);

  const selectedVisualTable = useMemo(() => {
    return (
      visualTables.find((item) => item.table.id === selectedTableId) ?? null
    );
  }, [selectedTableId, visualTables]);

  const selectedObject = useMemo(() => {
    if (!selectedObjectId) return null;

    return (
      visualObjects.find((object) => object.id === selectedObjectId) ?? null
    );
  }, [selectedObjectId, visualObjects]);

  useEffect(() => {
    if (!selectedTable) return;

    setTableDraft({
      code: selectedTable.code,
      name: selectedTable.name ?? "",
      capacity: selectedTable.capacity,
      minCapacity: selectedTable.minCapacity ?? 1,
      sortOrder: selectedTable.sortOrder,
    });
  }, [selectedTable]);

  const itemBounds = useMemo(
    () =>
      [...visualTables, ...visualObjects].map((item) =>
        centeredFloorItemBounds(item),
      ),
    [visualObjects, visualTables],
  );

  const contentBounds = useMemo(
    () =>
      mergeFloorBounds(
        itemBounds,
        {
          x: 0,
          y: 0,
          width: EMPTY_STAGE_WIDTH,
          height: EMPTY_STAGE_HEIGHT,
        },
        itemBounds.length > 0 ? 24 : 0,
      ),
    [itemBounds],
  );

  const stageSize = useMemo(() => {
    const maxX = itemBounds.length
      ? Math.max(...itemBounds.map((item) => item.x + item.width))
      : 0;
    const maxY = itemBounds.length
      ? Math.max(...itemBounds.map((item) => item.y + item.height))
      : 0;
    const contentWidth = Math.ceil(
      Math.max(maxX + STAGE_PADDING, STAGE_MIN_WIDTH),
    );
    const contentHeight = Math.ceil(
      Math.max(maxY + STAGE_PADDING, STAGE_MIN_HEIGHT),
    );

    // Operacao: ancorar nas dimensoes SALVAS do layout para a visao ficar identica
    // ao que foi arrumado/salvo — sem re-centralizar/re-escalar a cada mudanca de
    // status ou refetch em tempo real. So cresce se uma mesa estiver alem do salvo.
    if (!editorMode) {
      const savedWidth = numberFrom(activeMap?.data?.width, 0);
      const savedHeight = numberFrom(activeMap?.data?.height, 0);

      if (savedWidth > 0 && savedHeight > 0) {
        return {
          width: Math.ceil(Math.max(savedWidth, contentWidth)),
          height: Math.ceil(Math.max(savedHeight, contentHeight)),
        };
      }
    }

    if (itemBounds.length === 0) {
      return {
        width: numberFrom(activeMap?.data?.width, EMPTY_STAGE_WIDTH),
        height: numberFrom(activeMap?.data?.height, EMPTY_STAGE_HEIGHT),
      };
    }

    return { width: contentWidth, height: contentHeight };
  }, [activeMap?.data, editorMode, itemBounds]);

  const viewportHeight = useMemo(() => {
    const minHeight = editorMode ? 420 : 360;
    // Editor: a planta ocupa ~80% da área útil, sem faixa vazia gigante.
    const maxHeight = editorMode
      ? Math.max(
          560,
          Math.round(
            (typeof window !== "undefined" ? window.innerHeight : 900) * 0.8,
          ) - 120,
        )
      : 520;
    const preferredHeight = editorMode ? maxHeight : stageSize.height * zoom;

    return Math.round(clamp(preferredHeight, minHeight, maxHeight));
  }, [editorMode, stageSize.height, zoom]);

  const canvasSize = useMemo(() => {
    const visibleWidth = viewportSize.width > 0 ? viewportSize.width / zoom : 0;
    const visibleHeight =
      viewportSize.height > 0 ? viewportSize.height / zoom : 0;

    return {
      width: Math.ceil(Math.max(stageSize.width, visibleWidth)),
      height: Math.ceil(Math.max(stageSize.height, visibleHeight)),
    };
  }, [
    stageSize.height,
    stageSize.width,
    viewportSize.height,
    viewportSize.width,
    zoom,
  ]);

  const areaCount = new Set(
    tables.map((table) => table.floorArea?.name).filter(Boolean),
  ).size;

  const editorFitCamera = useMemo<FloorCamera>(() => {
    if (viewportSize.width === 0 || viewportSize.height === 0) {
      return {
        centerX: contentBounds.x + contentBounds.width / 2,
        centerY: contentBounds.y + contentBounds.height / 2,
        zoom: 1,
      };
    }

    return fitFloorCamera({
      content: contentBounds,
      viewport: viewportSize,
      fitRatio: 0.88,
      minZoom: 0.34,
      maxZoom: 1.6,
    });
  }, [contentBounds, viewportSize]);
  const editorFitContentKey = `${activeMap?.id ?? "none"}:${activeMap?.version ?? 0}:${visualTables.length}:${visualObjects.length}`;

  const fitZoom = useMemo(() => {
    if (viewportSize.width === 0 || viewportSize.height === 0) return 1;

    if (editorMode) return roundNumber(editorFitCamera.zoom);

    const horizontal = (viewportSize.width - 40) / stageSize.width;
    const vertical = (viewportSize.height - 40) / stageSize.height;

    return roundNumber(clamp(Math.min(horizontal, vertical), 0.34, 1.45));
  }, [
    editorFitCamera.zoom,
    editorMode,
    stageSize.width,
    stageSize.height,
    viewportSize.width,
    viewportSize.height,
  ]);

  // Operacao: encaixa o salao inteiro na tela (sem scroll) ate o usuario dar zoom manual.
  useEffect(() => {
    if (editorMode || !autoFit) return;
    setZoom((current) =>
      Math.abs(current - fitZoom) < 0.005 ? current : fitZoom,
    );
  }, [autoFit, editorMode, fitZoom]);

  // Ao voltar para operacao, religa o auto-fit.
  useEffect(() => {
    if (!editorMode) setAutoFit(true);
  }, [editorMode]);

  // Ao abrir o editor (ou quando a área útil muda), enquadra os limites reais
  // do conteúdo. Qualquer zoom manual desliga este comportamento.
  useEffect(() => {
    if (!editorMode) {
      lastEditorFitViewportRef.current = {
        width: 0,
        height: 0,
        contentKey: "",
      };
      return;
    }

    if (
      !autoFit ||
      mapState === "stale-refetch" ||
      viewportSize.width === 0 ||
      viewportSize.height === 0
    ) {
      return;
    }

    const previous = lastEditorFitViewportRef.current;
    if (
      previous.width === viewportSize.width &&
      previous.height === viewportSize.height &&
      previous.contentKey === editorFitContentKey
    ) {
      return;
    }

    lastEditorFitViewportRef.current = {
      ...viewportSize,
      contentKey: editorFitContentKey,
    };
    const nextZoom = roundNumber(editorFitCamera.zoom);
    setZoom(nextZoom);
    scrollEditorToCamera(editorFitCamera, nextZoom, "auto");
  }, [
    mapState,
    autoFit,
    editorFitCamera,
    editorFitContentKey,
    editorMode,
    viewportSize,
  ]);

  // Inteligencia operacional viva, derivada das mesas reais.
  const rankedTables = useMemo(() => {
    return tables
      .map((table) => {
        const meta = tableMeta(table);
        return {
          table,
          meta,
          risk: tableRisk(table, meta),
          heat: tableHeatBy(table, meta, heatMode),
        };
      })
      .sort((a, b) => b.risk.score - a.risk.score);
  }, [tables, heatMode]);

  const riskById = useMemo(() => {
    return new Map(rankedTables.map((row) => [row.table.id, row]));
  }, [rankedTables]);

  const floorCockpit = useMemo(() => buildFloorCockpit(tables), [tables]);
  const attentionCount =
    floorCockpit.priorityCounts.high + floorCockpit.priorityCounts.medium;

  const actionByTableId = useMemo(() => {
    const map = new Map<string, FloorCockpitSnapshot["actions"][number]>();

    floorCockpit.actions.forEach((action) => {
      if (!action.tableId) return;

      const current = map.get(action.tableId);
      if (
        !current ||
        priorityScore(action.priority) > priorityScore(current.priority) ||
        action.score > current.score
      ) {
        map.set(action.tableId, action);
      }
    });

    return map;
  }, [floorCockpit.actions]);

  async function refreshMap() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["floor-map"] }),
      queryClient.invalidateQueries({ queryKey: ["tables"] }),
      onRefresh(),
    ]);
  }

  async function ensureActiveMap() {
    if (!token) {
      throw new Error(t("floor.canvas.messages.tokenMissing"));
    }
    if (!canEdit) {
      throw new Error("floor_map_edit_forbidden");
    }
    return resolveWritableFloorMap({
      state: activeMapAuthority,
      activeMap,
      create: async () => {
        const created = await api.createFloorMap(token, {
          name: t("floor.canvas.newMapName"),
          isActive: true,
          data: {
            version: 1,
            width: EMPTY_STAGE_WIDTH,
            height: EMPTY_STAGE_HEIGHT,
            theme: "clean-operational",
          },
        });
        // The read that authorized creation was a 404. Replace that verdict in
        // the shared cache immediately so a later table/layout failure cannot
        // make the next attempt create a second active map.
        queryClient.setQueryData(["floor-map", "active"], created);
        return created;
      },
    });
  }

  async function handleCreateMissingMap() {
    setSaving(true);
    setMessage(null);
    try {
      await ensureActiveMap();
      await refreshMap();
    } catch (error) {
      const described = describeFloorSaveError(error);
      console.error("[floor-map] create failed:", described.technical);
      setMessage(`${described.title} ${described.hint}`);
      // A timeout can happen after the server committed the map. Re-read the
      // active authority before this command becomes clickable again, so an
      // unknown POST outcome never turns into a duplicate create.
      try {
        await onRetryActiveMap();
      } catch {
        // The parent query/boundary owns the resulting unavailable state.
      }
    } finally {
      setSaving(false);
    }
  }

  async function recoverFromLayoutConflict(error: unknown) {
    const payload =
      error instanceof ApiError &&
      error.payload &&
      typeof error.payload === "object"
        ? (error.payload as { code?: unknown })
        : null;
    if (
      !(error instanceof ApiError) ||
      error.status !== 409 ||
      payload?.code !== "FLOOR_MAP_VERSION_CONFLICT"
    ) {
      return false;
    }

    // A versao remota venceu o CAS. Descarta o rascunho local para nunca
    // sobrescrever silenciosamente o trabalho de outro gerente e carrega a
    // planta vencedora antes de permitir uma nova edicao.
    dirtyRef.current = false;
    setDirty(false);
    setSelectedObjectId(null);
    await refreshMap();
    setMessage(t("floor.canvas.messages.layoutConflict"));
    return true;
  }

  function validateNewTableCode(code: string) {
    const normalized = code.trim().toLowerCase();
    if (!normalized) return t("floor.canvas.messages.codeRequired");

    return tables.some(
      (table) => table.code.trim().toLowerCase() === normalized,
    )
      ? t("floor.canvas.messages.duplicateCode")
      : null;
  }

  async function handleCreateTable(event: FormEvent) {
    event.preventDefault();

    if (!token) {
      setMessage(t("floor.canvas.messages.tokenMissing"));
      return;
    }

    const codeError = validateNewTableCode(newTableDraft.code);
    setNewTableCodeError(codeError);
    if (codeError) {
      return;
    }

    setSaving(true);
    setMessage(null);
    let createdTableId: string | null = null;

    try {
      const map = await ensureActiveMap();
      const table = await api.createTable(token, {
        code: newTableDraft.code.trim(),
        name:
          newTableDraft.name.trim() ||
          t("floor.common.table", { code: newTableDraft.code.trim() }),
        capacity: Number(newTableDraft.capacity),
        minCapacity: Number(newTableDraft.minCapacity),
        sortOrder: tables.length + 1,
      });
      createdTableId = table.id;

      const createdLayout: TableLayout = {
        x: snap(newTableDraft.x),
        y: snap(newTableDraft.y),
        width: Math.max(64, newTableDraft.width),
        height: Math.max(56, newTableDraft.height),
        rotation: 0,
        zIndex: tables.length + 20,
        shape: newTableDraft.shape,
        locked: false,
        metadata: {},
      };

      const tableObjects = [
        ...visualTables.map((item, index) =>
          tableLayoutToInput(item, index, t),
        ),
        tableLayoutToInput(
          {
            ...createdLayout,
            table,
            hasRealObject: true,
          },
          visualTables.length,
          t,
        ),
      ];

      const floorObjects = visualObjects.map((object, index) =>
        floorObjectToInput(object, index, t),
      );

      const normalizedCreate = normalizeFloorObjectsForSave([
        ...floorObjects,
        ...tableObjects,
      ]);
      if (normalizedCreate.issues.length > 0) {
        console.warn(
          "[floor-map] tipos normalizados no save",
          normalizedCreate.issues,
        );
      }

      await api.saveFloorMapLayout(token, map.id, {
        expectedVersion: Number(map.version),
        objects: normalizedCreate.objects,
        data: {
          ...floorMapDataWithoutLegacyGeometry(map.data),
          version: Number(map.version) + 1,
          width: Math.max(
            stageSize.width,
            createdLayout.x + createdLayout.width / 2 + STAGE_PADDING,
          ),
          height: Math.max(
            stageSize.height,
            createdLayout.y + createdLayout.height / 2 + STAGE_PADDING,
          ),
          theme: "clean-operational",
          objectsCount: normalizedCreate.objects.length,
        },
      });
      // Daqui em diante a mesa e sua geometria foram confirmadas juntas.
      createdTableId = null;

      setDraftLayouts((current) => ({
        ...current,
        [table.id]: createdLayout,
      }));

      closeCreateTableDialog();
      setSelectedObjectId(null);
      setDirty(false);
      onSelectTable(table.id);

      await refreshMap();

      setMessage(t("floor.canvas.messages.tableCreated"));
    } catch (err) {
      if (createdTableId) {
        try {
          await api.deleteTable(token, createdTableId);
          createdTableId = null;
        } catch (rollbackError) {
          console.error(
            "[floor-map] failed to compensate table creation:",
            rollbackError,
          );
          setMessage(t("floor.canvas.messages.createRollbackError"));
          return;
        }
      }
      if (await recoverFromLayoutConflict(err)) return;
      setMessage(
        operatorErrorMessage(err, t, t("floor.canvas.messages.createError")),
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateSelectedTable() {
    if (!token || !selectedTable) return;

    setSaving(true);
    setMessage(null);

    try {
      await api.updateTable(token, selectedTable.id, {
        code: tableDraft.code.trim(),
        name: tableDraft.name.trim() || null,
        capacity: Number(tableDraft.capacity),
        minCapacity: Number(tableDraft.minCapacity),
        sortOrder: Number(tableDraft.sortOrder),
      });

      await refreshMap();
      setMessage(t("floor.canvas.messages.tableUpdated"));
    } catch (err) {
      setMessage(
        operatorErrorMessage(err, t, t("floor.canvas.messages.updateError")),
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteSelectedTable() {
    if (!token || !selectedTable) return;

    const hasSession = Boolean(
      selectedTable.currentSessionId || selectedTable.sessions?.length,
    );

    if (hasSession) {
      setMessage(t("floor.canvas.messages.hasSessionNoDelete"));
      return;
    }

    // Confirmação em modal próprio (window.confirm é proibido pela spec).
    setDeleteConfirmOpen(true);
  }

  async function performDeleteSelectedTable() {
    if (!token || !selectedTable) return;
    setDeleteConfirmOpen(false);
    setSaving(true);
    setMessage(null);

    try {
      await api.deleteTable(token, selectedTable.id);
      await refreshMap();
      setMessage(t("floor.canvas.messages.tableDeleted"));
    } catch (err) {
      setMessage(
        operatorErrorMessage(err, t, t("floor.canvas.messages.deleteError")),
      );
    } finally {
      setSaving(false);
    }
  }

  function handleRearrange() {
    markHistory(`rearrange:${Date.now()}`);

    const next: Record<string, TableLayout> = {};

    visualTables.forEach((item, index) => {
      const fallback = fallbackPosition(index);

      next[item.table.id] = {
        x: fallback.x,
        y: fallback.y,
        width: item.width,
        height: item.height,
        rotation: 0,
        zIndex: index + 10,
        shape: item.shape,
        locked: false,
        metadata: item.metadata,
      };
    });

    setDraftLayouts(next);
    setDirty(true);
    setMessage(t("floor.canvas.messages.rearranged"));
  }

  async function handleSaveLayout() {
    if (!token) {
      setMessage(t("floor.canvas.messages.tokenMissing"));
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      const map = await ensureActiveMap();
      const floorObjects = visualObjects.map((object, index) =>
        floorObjectToInput(object, index, t),
      );

      const tableObjects: FloorMapLayoutObjectInput[] = visualTables.map(
        (item, index) => tableLayoutToInput(item, index, t),
      );

      // Migração segura: aliases/tipos legados viram canônicos ANTES do
      // schema do backend ver o payload; nada é descartado em silêncio.
      const normalized = normalizeFloorObjectsForSave([
        ...floorObjects,
        ...tableObjects,
      ]);
      if (normalized.issues.length > 0) {
        console.warn(
          "[floor-map] tipos normalizados no save",
          normalized.issues,
        );
      }

      await api.saveFloorMapLayout(token, map.id, {
        expectedVersion: Number(map.version),
        objects: normalized.objects,
        data: {
          ...floorMapDataWithoutLegacyGeometry(map.data),
          version: Number(map.version) + 1,
          width: stageSize.width,
          height: stageSize.height,
          theme: "clean-operational",
          objectsCount: normalized.objects.length,
        },
      });

      // O editor continua aberto: salvar e sair são decisões separadas.
      setDirty(false);
      await refreshMap();
      setMessage(t("floor.canvas.messages.layoutSaved"));
      return true;
    } catch (err) {
      if (await recoverFromLayoutConflict(err)) return false;
      // Nunca expor mensagem crua de schema: traduz para algo acionável e
      // registra o detalhe técnico no log.
      const described = describeFloorSaveError(err);
      console.error("[floor-map] save failed:", described.technical);
      setMessage(`${described.title} ${described.hint}`);
      return false;
    } finally {
      setSaving(false);
    }
  }

  function cancelEditing() {
    const next: Record<string, TableLayout> = {};
    const nextObjects: Record<string, FloorObjectLayout> = {};

    baseVisualTables.forEach((item) => {
      next[item.table.id] = {
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        rotation: item.rotation,
        zIndex: item.zIndex,
        shape: item.shape,
        locked: item.locked,
        metadata: item.metadata,
      };
    });

    baseFloorObjects.forEach((object) => {
      nextObjects[object.id] = object;
    });

    pointerRef.current = null;
    setDraftLayouts(next);
    setDraftObjects(nextObjects);
    setNewTableDraft(createEmptyNewTableDraft(tables.length, t));

    if (selectedTable) {
      setTableDraft({
        code: selectedTable.code,
        name: selectedTable.name ?? "",
        capacity: selectedTable.capacity,
        minCapacity: selectedTable.minCapacity ?? 1,
        sortOrder: selectedTable.sortOrder,
      });
    }

    setEditorMode(false);
    setEditorTool("select");
    setSelectedObjectId(null);
    setDirty(false);
    setShowCreateForm(false);
    setNewTableCodeError(null);
    setMessage(null);
    historyRef.current = { past: [], future: [] };
    lastHistoryMarkRef.current = { key: "", at: 0 };
    setHistorySize({ past: 0, future: 0 });
    setValidationIssues(null);
  }

  function handleExitEditor() {
    if (dirty) {
      // Modal próprio com as três saídas da spec (nada de window.confirm).
      setExitConfirmOpen(true);
      return;
    }

    cancelEditing();
  }

  /* Histórico local (desfazer/refazer) ----------------------------------- */

  function syncHistorySize() {
    setHistorySize({
      past: historyRef.current.past.length,
      future: historyRef.current.future.length,
    });
  }

  function pushHistorySnapshot(snapshot: EditorSnapshot) {
    const history = historyRef.current;

    history.past.push(snapshot);
    if (history.past.length > 60) history.past.shift();
    history.future = [];
    syncHistorySize();
  }

  /**
   * Guarda o estado atual antes de uma mudança. Edições repetidas no mesmo
   * campo em sequência viram um único passo de desfazer.
   */
  function markHistory(key: string) {
    const now = Date.now();
    const last = lastHistoryMarkRef.current;

    if (last.key === key && now - last.at < 900) {
      last.at = now;
      return;
    }

    lastHistoryMarkRef.current = { key, at: now };
    pushHistorySnapshot({
      layouts: draftStateRef.current.layouts,
      objects: draftStateRef.current.objects,
    });
  }

  function applyHistorySnapshot(snapshot: EditorSnapshot, nextDirty: boolean) {
    lastHistoryMarkRef.current = { key: "", at: 0 };
    setDraftLayouts(snapshot.layouts);
    setDraftObjects(snapshot.objects);
    setSelectedObjectId((current) =>
      current && snapshot.objects[current] ? current : null,
    );
    setDirty(nextDirty);
    syncHistorySize();
  }

  function undoLayoutChange() {
    const history = historyRef.current;
    const snapshot = history.past.pop();

    if (!snapshot) return;

    history.future.push({
      layouts: draftStateRef.current.layouts,
      objects: draftStateRef.current.objects,
    });
    // Sem passos anteriores, voltamos ao estado carregado — nada a salvar.
    applyHistorySnapshot(snapshot, history.past.length > 0);
  }

  function redoLayoutChange() {
    const history = historyRef.current;
    const snapshot = history.future.pop();

    if (!snapshot) return;

    history.past.push({
      layouts: draftStateRef.current.layouts,
      objects: draftStateRef.current.objects,
    });
    applyHistorySnapshot(snapshot, true);
  }

  /* Validação antes de salvar --------------------------------------------- */

  function collectLayoutIssues(): LayoutIssue[] {
    const issues: LayoutIssue[] = [];
    const codeGroups = new Map<string, RestaurantTable[]>();
    const nameGroups = new Map<string, RestaurantTable[]>();

    tables.forEach((table) => {
      const code = table.code.trim().toLowerCase();

      if (!code) {
        issues.push({
          id: `empty-code-${table.id}`,
          label: t("floor.editorShell.validation.emptyCode", "Mesa sem código"),
          detail:
            table.name ?? t("floor.common.table", { code: table.code || "?" }),
        });
      } else {
        codeGroups.set(code, [...(codeGroups.get(code) ?? []), table]);
      }

      const name = (table.name ?? "").trim().toLowerCase();
      if (name) nameGroups.set(name, [...(nameGroups.get(name) ?? []), table]);
    });

    for (const [code, group] of codeGroups) {
      if (group.length < 2) continue;

      issues.push({
        id: `dup-code-${code}`,
        label: t(
          "floor.editorShell.validation.duplicateCode",
          "Código de mesa repetido: {{code}}",
          { code: group[0].code.trim() },
        ),
        detail: group
          .map(
            (table) =>
              table.name ?? t("floor.common.table", { code: table.code }),
          )
          .join(", "),
      });
    }

    for (const [name, group] of nameGroups) {
      if (group.length < 2) continue;

      issues.push({
        id: `dup-name-${name}`,
        label: t(
          "floor.editorShell.validation.duplicateName",
          "Nome de mesa repetido: {{name}}",
          { name: group[0].name ?? name },
        ),
        detail: group.map((table) => table.code).join(", "),
      });
    }

    const outOfBounds = [
      ...visualTables.map((item) => ({
        label:
          item.table.name ?? t("floor.common.table", { code: item.table.code }),
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
      })),
      ...visualObjects.map((object) => ({
        label: object.label,
        x: object.x,
        y: object.y,
        width: object.width,
        height: object.height,
      })),
    ].filter(
      (item) =>
        item.x - item.width / 2 < 0 ||
        item.y - item.height / 2 < 0 ||
        !Number.isFinite(item.x) ||
        !Number.isFinite(item.y),
    );

    outOfBounds.forEach((item, index) => {
      issues.push({
        id: `bounds-${index}`,
        label: t(
          "floor.editorShell.validation.outOfBounds",
          "Fora dos limites da planta: {{label}}",
          { label: item.label },
        ),
        detail: t(
          "floor.editorShell.validation.outOfBoundsHint",
          "Arraste o item de volta para dentro do salão.",
        ),
      });
    });

    return issues;
  }

  function requestSaveLayout() {
    if (saving || !dirty) return;

    const issues = collectLayoutIssues();

    if (issues.length > 0) {
      setValidationIssues(issues);
      return;
    }

    void handleSaveLayout();
  }

  /* Rascunho selecionado --------------------------------------------------- */

  function updateSelectedLayout(patch: Partial<TableLayout>) {
    if (!selectedTableId || selectedObjectId) return;

    markHistory(
      `table:${selectedTableId}:${Object.keys(patch).sort().join("+")}`,
    );

    setDraftLayouts((current) => ({
      ...current,
      [selectedTableId]: {
        ...(current[selectedTableId] ??
          defaultLayout(selectedVisualTable?.metadata)),
        ...patch,
      },
    }));

    setDirty(true);
  }

  function updateSelectedObject(patch: Partial<FloorObjectLayout>) {
    if (!selectedObjectId) return;

    markHistory(
      `object:${selectedObjectId}:${Object.keys(patch).sort().join("+")}`,
    );

    setDraftObjects((current) => {
      const previous = current[selectedObjectId];

      if (!previous) return current;

      return {
        ...current,
        [selectedObjectId]: {
          ...previous,
          ...patch,
        },
      };
    });

    setDirty(true);
  }

  /* Biblioteca de objetos --------------------------------------------------- */

  function nextFreeTableCode() {
    const used = new Set(
      tables.map((table) => table.code.trim().toLowerCase()),
    );
    let candidate = tables.length + 1;

    while (used.has(String(candidate).padStart(2, "0"))) candidate += 1;

    return String(candidate).padStart(2, "0");
  }

  function addLibraryObject(
    item: ObjectLibraryItem,
    position?: { x: number; y: number },
  ) {
    const center = position ?? getViewportCenter();
    const id = createDraftObjectId();
    const label =
      editorObjectTypeLabel(t, item.type) ?? t("floor.common.objectFallback");
    const maxZIndex = Math.max(
      20,
      ...visualTables.map((entry) => entry.zIndex),
      ...visualObjects.map((entry) => entry.zIndex),
    );

    markHistory(`add:${id}`);

    setDraftObjects((current) => ({
      ...current,
      [id]: {
        id,
        type: item.type,
        label,
        x: snap(clamp(center.x, 20, canvasSize.width - 20)),
        y: snap(clamp(center.y, 20, canvasSize.height - 20)),
        width: item.width,
        height: item.height,
        rotation: 0,
        zIndex: maxZIndex + 1,
        locked: false,
        metadata: {},
      },
    }));

    setSelectedObjectId(id);
    setDirty(true);
    setMessage(null);
  }

  function beginTableFromLibrary(
    item: TableLibraryItem,
    position?: { x: number; y: number },
  ) {
    const center = position ?? getViewportCenter();
    const code = nextFreeTableCode();

    setNewTableDraft({
      code,
      name: t("floor.common.table", { code }),
      capacity: item.capacity,
      minCapacity: 1,
      x: snap(clamp(center.x, 40, canvasSize.width - 40)),
      y: snap(clamp(center.y, 40, canvasSize.height - 40)),
      width: item.width,
      height: item.height,
      shape: item.shape,
    });
    setNewTableCodeError(null);
    setShowCreateForm(true);
    setMessage(null);
  }

  function handleLibraryItemClick(item: LibraryItem) {
    if (item.kind === "table") {
      beginTableFromLibrary(item);
      return;
    }

    addLibraryObject(item);
  }

  function handleLibraryDragStart(
    event: DragEvent<HTMLButtonElement>,
    item: LibraryItem,
  ) {
    event.dataTransfer.setData(
      LIBRARY_DND_TYPE,
      JSON.stringify({ id: item.id }),
    );
    event.dataTransfer.effectAllowed = "copy";
  }

  function handleViewportDragOver(event: DragEvent<HTMLDivElement>) {
    if (!editorMode) return;
    if (!event.dataTransfer.types.includes(LIBRARY_DND_TYPE)) return;

    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleViewportDrop(event: DragEvent<HTMLDivElement>) {
    if (!editorMode) return;

    const raw = event.dataTransfer.getData(LIBRARY_DND_TYPE);
    if (!raw) return;

    event.preventDefault();

    let parsed: { id?: string } | null;

    try {
      parsed = JSON.parse(raw) as { id?: string };
    } catch {
      parsed = null;
    }

    const item = parsed?.id ? libraryItemById.get(parsed.id) : undefined;
    if (!item) return;

    const point = clientToStagePoint(event.clientX, event.clientY);

    if (item.kind === "table") {
      beginTableFromLibrary(item, point);
      return;
    }

    addLibraryObject(item, point);
  }

  function handleDuplicateSelectedObject() {
    if (!selectedObject) return;

    const id = createDraftObjectId();

    markHistory(`duplicate:${id}`);

    setDraftObjects((current) => ({
      ...current,
      [id]: {
        ...selectedObject,
        id,
        label: t("floor.canvas.copySuffix", { label: selectedObject.label }),
        x: snap(selectedObject.x + 34),
        y: snap(selectedObject.y + 34),
        zIndex: selectedObject.zIndex + 1,
        locked: false,
      },
    }));

    setSelectedObjectId(id);
    setDirty(true);
  }

  function handleDeleteSelectedObject() {
    if (!selectedObjectId) return;

    markHistory(`remove:${selectedObjectId}`);

    setDraftObjects((current) => {
      const next = { ...current };
      delete next[selectedObjectId];

      return next;
    });

    setSelectedObjectId(null);
    setDirty(true);
    setMessage(t("floor.canvas.messages.objectRemoved"));
  }

  // Mantém a versão mais recente do handler de atalhos disponível para o
  // listener estável registrado quando o editor abre.
  useEffect(() => {
    editorKeysRef.current = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      const inField =
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        Boolean(target?.isContentEditable);
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key;

      if (mod && (key === "s" || key === "S")) {
        event.preventDefault();
        requestSaveLayout();
        return;
      }

      if (key === "Escape") {
        if (validationIssues) setValidationIssues(null);
        else if (showCreateForm) closeCreateTableDialog();
        else if (selectedObjectId) setSelectedObjectId(null);
        return;
      }

      if (inField) return;

      if (mod && (key === "z" || key === "Z")) {
        event.preventDefault();
        if (event.shiftKey) redoLayoutChange();
        else undoLayoutChange();
        return;
      }

      if (mod && (key === "y" || key === "Y")) {
        event.preventDefault();
        redoLayoutChange();
        return;
      }

      if (mod && (key === "d" || key === "D")) {
        if (selectedObject) {
          event.preventDefault();
          handleDuplicateSelectedObject();
        }
        return;
      }

      if (mod) return;

      if (key === "Delete" || key === "Backspace") {
        if (selectedObjectId) {
          event.preventDefault();
          handleDeleteSelectedObject();
        }
        return;
      }

      if (key === "v" || key === "V") setEditorTool("select");
      else if (key === "h" || key === "H") setEditorTool("pan");
      else if (key === "g" || key === "G") setSnapToGrid((current) => !current);
      else if (key === "b" || key === "B") {
        setLibraryCollapsed((current) => !current);
      } else if (key === "+" || key === "=") zoomBy(0.1);
      else if (key === "-") zoomBy(-0.1);
      else if (key === "0") fitStageToViewport();
    };
  });

  function zoomBy(delta: number) {
    setAutoFit(false);
    setZoom((current) => roundNumber(clamp(current + delta, 0.34, 1.6)));
  }

  function scrollEditorToCamera(
    camera: FloorCamera,
    cameraZoom: number,
    behavior: ScrollBehavior,
  ) {
    // Dois frames garantem que o wrapper já recebeu as dimensões do novo zoom
    // antes de calcular os limites de scroll.
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const viewport = viewportRef.current;
        if (!viewport) return;

        viewport.scrollTo({
          left: camera.centerX * cameraZoom - viewport.clientWidth / 2,
          top: camera.centerY * cameraZoom - viewport.clientHeight / 2,
          behavior,
        });
      });
    });
  }

  function fitStageToViewport() {
    setAutoFit(true);
    setZoom(fitZoom);
    if (editorMode) {
      lastEditorFitViewportRef.current = {
        ...viewportSize,
        contentKey: editorFitContentKey,
      };
      scrollEditorToCamera(editorFitCamera, fitZoom, "smooth");
      return;
    }

    viewportRef.current?.scrollTo({ left: 0, top: 0, behavior: "smooth" });
  }

  /** 100% real (1:1), sem prender o auto-fit. */
  function zoomToHundred() {
    setAutoFit(false);
    setZoom(1);
  }

  /** Centraliza o item selecionado (mesa ou objeto) no viewport do editor. */
  function centerOnSelection() {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const selectedVisualTable = visualTables.find(
      (item) => item.table.id === selectedTableId,
    );
    const selectedVisualObject = visualObjects.find(
      (object) => object.id === selectedObjectId,
    );
    const target = selectedVisualTable ?? selectedVisualObject;
    if (!target) return;
    viewport.scrollTo({
      left: target.x * zoom - viewport.clientWidth / 2,
      top: target.y * zoom - viewport.clientHeight / 2,
      behavior: "smooth",
    });
  }

  function selectTable(tableId: string) {
    setSelectedObjectId(null);
    onSelectTable(tableId);
  }

  function handleNodePointerDown(
    event: PointerEvent<HTMLButtonElement>,
    item: VisualTable,
  ) {
    if (editorTool === "pan") return;

    event.preventDefault();
    event.stopPropagation();

    selectTable(item.table.id);

    if (!editorMode) {
      onOpenTable?.(item.table.id);
      return;
    }

    if (item.locked) return;

    startTransformPointer(event, "table", item.table.id, item, "move");
  }

  function handleObjectPointerDown(
    event: PointerEvent<HTMLButtonElement>,
    object: FloorObjectLayout,
  ) {
    if (editorTool === "pan") return;

    event.preventDefault();
    event.stopPropagation();

    if (!editorMode) return;

    setSelectedObjectId(object.id);

    if (object.locked) return;

    startTransformPointer(event, "object", object.id, object, "move");
  }

  function handleTransformPointerDown(
    event: PointerEvent<HTMLElement>,
    target: "table" | "object",
    targetId: string,
    layout: TableLayout | FloorObjectLayout,
    action: "resize" | "rotate",
    handle?: ResizeHandle,
  ) {
    startTransformPointer(event, target, targetId, layout, action, handle);
  }

  function startTransformPointer(
    event: PointerEvent<HTMLElement>,
    target: "table" | "object",
    targetId: string,
    layout: TableLayout | FloorObjectLayout,
    action: "move" | "resize" | "rotate",
    handle?: ResizeHandle,
  ) {
    if (!editorMode || editorTool !== "select") return;

    const stagePoint = clientToStagePoint(event.clientX, event.clientY);

    event.preventDefault();
    event.stopPropagation();

    pointerRef.current = {
      target,
      targetId,
      action,
      handle,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: layout.x,
      originY: layout.y,
      originWidth: layout.width,
      originHeight: layout.height,
      originRotation: layout.rotation,
      startAngle: Math.atan2(stagePoint.y - layout.y, stagePoint.x - layout.x),
      moved: false,
      history: {
        layouts: draftStateRef.current.layouts,
        objects: draftStateRef.current.objects,
      },
    };

    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleStagePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (editorTool !== "pan" || !viewportRef.current) return;

    event.preventDefault();

    pointerRef.current = {
      target: "stage",
      action: "pan",
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: viewportRef.current.scrollLeft,
      originY: viewportRef.current.scrollTop,
      originWidth: 0,
      originHeight: 0,
      originRotation: 0,
      startAngle: 0,
      moved: false,
    };

    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handleNodePointerMove(event: PointerEvent<HTMLElement>) {
    const pointer = pointerRef.current;

    if (!pointer || pointer.pointerId !== event.pointerId) {
      return;
    }

    const screenDeltaX = event.clientX - pointer.startClientX;
    const screenDeltaY = event.clientY - pointer.startClientY;

    if (pointer.action === "pan") {
      if (!viewportRef.current) return;

      viewportRef.current.scrollLeft = pointer.originX - screenDeltaX;
      viewportRef.current.scrollTop = pointer.originY - screenDeltaY;
      pointer.moved = true;
      return;
    }

    if (!pointer.targetId) return;

    const distance = Math.sqrt(
      screenDeltaX * screenDeltaX + screenDeltaY * screenDeltaY,
    );

    if (!pointer.moved && distance < DRAG_THRESHOLD) {
      return;
    }

    // Primeiro movimento real do arraste: registra o estado anterior para o
    // desfazer (um passo por gesto, não por pixel).
    if (!pointer.moved && pointer.history) {
      pushHistorySnapshot(pointer.history);
      lastHistoryMarkRef.current = { key: "", at: 0 };
      pointer.history = undefined;
    }

    pointer.moved = true;

    const deltaX = screenDeltaX / zoom;
    const deltaY = screenDeltaY / zoom;
    let patch: Partial<TableLayout & FloorObjectLayout> = {};

    if (pointer.action === "move") {
      patch = {
        x: clamp(snap(pointer.originX + deltaX), 20, canvasSize.width - 40),
        y: clamp(snap(pointer.originY + deltaY), 20, canvasSize.height - 40),
      };
    }

    if (pointer.action === "resize" && pointer.handle) {
      patch = resizeFromPointer(pointer, deltaX, deltaY);
    }

    if (pointer.action === "rotate") {
      const stagePoint = clientToStagePoint(event.clientX, event.clientY);
      const currentAngle = Math.atan2(
        stagePoint.y - pointer.originY,
        stagePoint.x - pointer.originX,
      );
      const deltaDegrees = radiansToDegrees(currentAngle - pointer.startAngle);

      patch = {
        rotation: snapRotation(pointer.originRotation + deltaDegrees),
      };
    }

    applyTransformPatch(pointer.target, pointer.targetId, patch);

    setDirty(true);
  }

  function handleNodePointerUp(event: PointerEvent<HTMLElement>) {
    const pointer = pointerRef.current;

    if (!pointer || pointer.pointerId !== event.pointerId) {
      return;
    }

    pointerRef.current = null;
  }

  function applyTransformPatch(
    target: PointerTarget,
    targetId: string,
    patch: Partial<TableLayout & FloorObjectLayout>,
  ) {
    if (target === "table") {
      setDraftLayouts((current) => {
        const previous =
          current[targetId] ??
          defaultLayout(
            baseVisualTables.find((item) => item.table.id === targetId)
              ?.metadata,
          );

        return {
          ...current,
          [targetId]: {
            ...previous,
            ...patch,
          },
        };
      });
    }

    if (target === "object") {
      setDraftObjects((current) => {
        const previous = current[targetId];

        if (!previous) return current;

        return {
          ...current,
          [targetId]: {
            ...previous,
            ...patch,
          },
        };
      });
    }
  }

  function resizeFromPointer(
    pointer: PointerDraft,
    deltaX: number,
    deltaY: number,
  ): Partial<TableLayout & FloorObjectLayout> {
    const minWidth = pointer.target === "table" ? 64 : 28;
    const minHeight = pointer.target === "table" ? 56 : 18;
    const horizontalDirection = pointer.handle?.includes("e") ? 1 : -1;
    const verticalDirection = pointer.handle?.includes("s") ? 1 : -1;
    const nextWidth = Math.max(
      minWidth,
      snapDimension(pointer.originWidth + deltaX * horizontalDirection),
    );
    const nextHeight = Math.max(
      minHeight,
      snapDimension(pointer.originHeight + deltaY * verticalDirection),
    );
    const widthDiff = nextWidth - pointer.originWidth;
    const heightDiff = nextHeight - pointer.originHeight;

    return {
      x: clamp(
        snap(pointer.originX + (widthDiff * horizontalDirection) / 2),
        20,
        canvasSize.width - 40,
      ),
      y: clamp(
        snap(pointer.originY + (heightDiff * verticalDirection) / 2),
        20,
        canvasSize.height - 40,
      ),
      width: nextWidth,
      height: nextHeight,
    };
  }

  function clientToStagePoint(clientX: number, clientY: number) {
    const rect = stageRef.current?.getBoundingClientRect();

    if (!rect) {
      return {
        x: clientX,
        y: clientY,
      };
    }

    return {
      x: (clientX - rect.left) / zoom,
      y: (clientY - rect.top) / zoom,
    };
  }

  function getViewportCenter() {
    const viewport = viewportRef.current;

    if (!viewport) {
      return {
        x: 240,
        y: 180,
      };
    }

    return {
      x: clamp(
        (viewport.scrollLeft + viewport.clientWidth / 2) / zoom,
        80,
        canvasSize.width - 80,
      ),
      y: clamp(
        (viewport.scrollTop + viewport.clientHeight / 2) / zoom,
        80,
        canvasSize.height - 80,
      ),
    };
  }

  function snapDimension(value: number) {
    if (!snapToGrid) return Math.round(value);

    const size = Math.max(4, Number.isFinite(gridSize) ? gridSize : 20);

    return Math.round(value / size) * size;
  }

  function snapRotation(value: number) {
    if (!snapToGrid) return roundNumber(value);

    return Math.round(value / 5) * 5;
  }

  function snap(value: number) {
    if (!snapToGrid) return Math.round(value);

    const size = Math.max(4, Number.isFinite(gridSize) ? gridSize : 20);

    return Math.round(value / size) * size;
  }

  const mapKnownMissing = activeMapAuthority === "known-missing";

  return (
    <RemoteDataBoundary
      state={mapState}
      updatedAt={activeMapUpdatedAt}
      surface="floor-map-editor"
      onRetry={onRetryActiveMap}
      blockInteractionWhenStale
    >
      <div
        className={[
          "floor-map-shell floor-editor-v2",
          editorMode ? "is-editor" : "is-command",
          !editorMode ? `view-${viewMode}` : "",
        ].join(" ")}
        aria-busy={saving || mapState === "initial-loading"}
      >
        {reservationSourceEnabled && (
          <RemoteDataBoundary
            state={reservationsState}
            updatedAt={reservationsQuery.dataUpdatedAt}
            surface="floor-map-reservations"
            onRetry={() => reservationsQuery.refetch()}
          >
            {null}
          </RemoteDataBoundary>
        )}
        {!editorMode && (
          <div className="floor-map-toolbar">
            <div>
              <strong>{t("floor.canvas.toolbar.title")}</strong>
              <span>
                {t("floor.canvas.toolbar.tables", { count: tables.length })} ·{" "}
                {t("floor.canvas.toolbar.areas", { count: areaCount || 1 })} ·{" "}
                {t("floor.canvas.toolbar.modeLive")}
              </span>
            </div>

            <div
              className="gmap-mode-toggle"
              role="group"
              aria-label={t("floor.canvas.toolbar.viewAria")}
            >
              <button
                type="button"
                className={viewMode === "operation" ? "is-active" : ""}
                aria-pressed={viewMode === "operation"}
                onClick={() => setViewMode("operation")}
              >
                <Radar size={15} />
                {t("floor.canvas.toolbar.operation")}
              </button>
              <button
                type="button"
                className={viewMode === "xray" ? "is-active" : ""}
                aria-pressed={viewMode === "xray"}
                onClick={() => setViewMode("xray")}
              >
                <ScanLine size={15} />
                {t("floor.canvas.toolbar.xray")}
              </button>
              <button
                type="button"
                className={viewMode === "heatmap" ? "is-active" : ""}
                aria-pressed={viewMode === "heatmap"}
                onClick={() => setViewMode("heatmap")}
              >
                <Flame size={15} />
                {t("floor.canvas.toolbar.heat")}
              </button>
            </div>

            {viewMode === "heatmap" && (
              <div
                className="gmap-heat-filter"
                role="group"
                aria-label={t("floor.canvas.toolbar.heatAria")}
                title={heatModeHint[heatMode]}
              >
                {(
                  [
                    "consumo",
                    "permanencia",
                    "atraso",
                    "movimento",
                  ] as HeatMode[]
                ).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    className={heatMode === mode ? "is-active" : ""}
                    aria-pressed={heatMode === mode}
                    onClick={() => setHeatMode(mode)}
                  >
                    {heatModeLabel[mode]}
                  </button>
                ))}
              </div>
            )}

            <div className="floor-map-editor-actions">
              <span className="floor-map-toolbar-badge">
                <Layers3 size={14} />
                {t("floor.canvas.toolbar.layoutVersion", {
                  version: activeMap?.version ?? 1,
                })}
              </span>

              <button
                className={`map-action-button${focusMode ? " is-primary" : ""}`}
                onClick={() => setFocusMode((current) => !current)}
                title={
                  focusMode
                    ? t("floor.canvas.toolbar.exitFocusTitle")
                    : t("floor.canvas.toolbar.focusTitle")
                }
              >
                {focusMode ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                {focusMode
                  ? t("floor.canvas.toolbar.exitFocus")
                  : t("floor.canvas.toolbar.focus")}
              </button>

              {canEdit && (
                <button
                  className="map-action-button is-primary"
                  onClick={() => setEditorMode(true)}
                  disabled={saving}
                >
                  <Edit3 size={15} />
                  {t("floor.canvas.toolbar.editMap")}
                </button>
              )}
            </div>
          </div>
        )}

        {editorMode && (
          <div
            className="editor-shell-topbar"
            role="toolbar"
            aria-label={t(
              "floor.editorShell.toolbarAria",
              "Ferramentas do editor de planta",
            )}
          >
            <div className="editor-shell-cluster is-lead">
              <button
                type="button"
                className="editor-shell-tool"
                onClick={() => setLibraryCollapsed((current) => !current)}
                aria-pressed={!libraryCollapsed}
                title={
                  libraryCollapsed
                    ? t(
                        "floor.editorShell.showLibrary",
                        "Mostrar biblioteca (B)",
                      )
                    : t(
                        "floor.editorShell.hideLibrary",
                        "Recolher biblioteca (B)",
                      )
                }
              >
                {libraryCollapsed ? (
                  <PanelLeftOpen size={16} />
                ) : (
                  <PanelLeftClose size={16} />
                )}
              </button>
              <div className="editor-shell-title">
                <strong>
                  {t("floor.editorShell.title", "Editor de planta")}
                </strong>
                <small>
                  {activeMap?.name ?? t("floor.common.mainArea")} ·{" "}
                  {t("floor.canvas.toolbar.layoutVersion", {
                    version: activeMap?.version ?? 1,
                  })}
                </small>
              </div>
            </div>

            <div className="editor-shell-cluster is-tools">
              <div
                className="editor-shell-group"
                role="group"
                aria-label={t("floor.editorShell.toolsAria", "Ferramentas")}
              >
                <button
                  type="button"
                  className={`editor-shell-tool${editorTool === "select" ? " is-active" : ""}`}
                  aria-pressed={editorTool === "select"}
                  onClick={() => setEditorTool("select")}
                  title={t("floor.editorShell.selectTool", "Selecionar (V)")}
                >
                  <MousePointer2 size={15} />
                </button>
                <button
                  type="button"
                  className={`editor-shell-tool${editorTool === "pan" ? " is-active" : ""}`}
                  aria-pressed={editorTool === "pan"}
                  onClick={() => setEditorTool("pan")}
                  title={t("floor.editorShell.panTool", "Mover a tela (H)")}
                >
                  <Hand size={15} />
                </button>
              </div>

              <div
                className="editor-shell-group"
                role="group"
                aria-label={t("floor.editorShell.editAria", "Edição")}
              >
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={handleDuplicateSelectedObject}
                  disabled={!selectedObject || saving}
                  title={t(
                    "floor.editorShell.duplicate",
                    "Duplicar objeto selecionado (Ctrl+D) — mesas não podem ser duplicadas",
                  )}
                >
                  <Copy size={15} />
                </button>
                <button
                  type="button"
                  className="editor-shell-tool is-danger"
                  onClick={() => {
                    if (selectedObjectId) handleDeleteSelectedObject();
                    else if (selectedTable) void handleDeleteSelectedTable();
                  }}
                  disabled={(!selectedObjectId && !selectedTable) || saving}
                  title={t(
                    "floor.editorShell.delete",
                    "Excluir selecionado (Delete)",
                  )}
                >
                  <Trash2 size={15} />
                </button>
              </div>

              <div
                className="editor-shell-group"
                role="group"
                aria-label={t("floor.editorShell.historyAria", "Histórico")}
              >
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={undoLayoutChange}
                  disabled={historySize.past === 0 || saving}
                  title={t("floor.editorShell.undo", "Desfazer (Ctrl+Z)")}
                >
                  <Undo2 size={15} />
                </button>
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={redoLayoutChange}
                  disabled={historySize.future === 0 || saving}
                  title={t("floor.editorShell.redo", "Refazer (Ctrl+Shift+Z)")}
                >
                  <Redo2 size={15} />
                </button>
              </div>

              <div
                className="editor-shell-group"
                role="group"
                aria-label={t("floor.editorShell.zoomAria", "Zoom")}
              >
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={() => zoomBy(-0.1)}
                  title={t("floor.editorShell.zoomOut", "Afastar (-)")}
                >
                  <ZoomOut size={15} />
                </button>
                <strong className="editor-shell-zoom">
                  {Math.round(zoom * 100)}%
                </strong>
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={() => zoomBy(0.1)}
                  title={t("floor.editorShell.zoomIn", "Aproximar (+)")}
                >
                  <ZoomIn size={15} />
                </button>
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={fitStageToViewport}
                  title={t(
                    "floor.editorShell.fit",
                    "Encaixar a planta na tela (0)",
                  )}
                >
                  <Maximize2 size={15} />
                </button>
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={zoomToHundred}
                  title={t("floor.editorShell.zoomHundred", "Zoom 100%")}
                >
                  <span className="editor-shell-hundred">1:1</span>
                </button>
                <button
                  type="button"
                  className="editor-shell-tool"
                  disabled={!selectedTableId && !selectedObjectId}
                  onClick={centerOnSelection}
                  title={t(
                    "floor.editorShell.centerSelected",
                    "Centralizar seleção",
                  )}
                >
                  <Crosshair size={15} />
                </button>
              </div>

              <div
                className="editor-shell-group"
                role="group"
                aria-label={t("floor.editorShell.gridAria", "Grade")}
              >
                <button
                  type="button"
                  className={`editor-shell-tool${snapToGrid ? " is-active" : ""}`}
                  aria-pressed={snapToGrid}
                  onClick={() => setSnapToGrid((current) => !current)}
                  title={t("floor.editorShell.snap", "Encaixar na grade (G)")}
                >
                  <Magnet size={15} />
                </button>
                <input
                  type="number"
                  className="editor-shell-grid-size"
                  min={4}
                  max={80}
                  aria-label={t("floor.canvas.hint.gridSizeAria")}
                  title={t(
                    "floor.editorShell.gridSize",
                    "Tamanho da grade (px)",
                  )}
                  value={gridSize}
                  onChange={(event) => setGridSize(Number(event.target.value))}
                />
              </div>
            </div>

            <div className="editor-shell-cluster is-actions">
              <span
                className={`editor-shell-status${dirty ? " is-dirty" : ""}`}
                role="status"
              >
                <i aria-hidden="true" />
                {dirty
                  ? t("floor.editorShell.unsaved", "Alterações não salvas")
                  : t("floor.editorShell.saved", "Tudo salvo")}
              </span>
              <button
                type="button"
                className="editor-shell-preview"
                onClick={() => setOperationPreviewOpen(true)}
                title={t(
                  "floor.editorShell.previewTitle",
                  "Renderiza a planta com o motor operacional e estados simulados",
                )}
              >
                <Eye size={15} />
                {t("floor.editorShell.preview", "Visualizar em operação")}
              </button>
              <button
                type="button"
                className="editor-shell-save"
                onClick={requestSaveLayout}
                disabled={saving || !dirty}
                title={t(
                  "floor.editorShell.saveTitle",
                  "Salvar planta (Ctrl+S)",
                )}
              >
                <Save size={15} />
                {saving
                  ? t("floor.canvas.toolbar.saving")
                  : t("floor.editorShell.save", "Salvar planta")}
              </button>
              <button
                type="button"
                className="editor-shell-exit"
                onClick={handleExitEditor}
                disabled={saving}
                title={t("floor.editorShell.exitTitle", "Sair do editor")}
              >
                <LogOut size={15} />
                {t("floor.editorShell.exit", "Sair")}
              </button>
            </div>
          </div>
        )}

        {!editorMode && (
          <div className="floor-operation-strip">
            <label className="floor-table-search">
              <Search size={16} />
              <input
                value={tableSearch}
                onChange={(event) => setTableSearch(event.target.value)}
                placeholder={t("floor.canvas.strip.searchPlaceholder")}
              />
            </label>

            <label className="floor-status-filter">
              <SlidersHorizontal size={15} />
              <select
                value={statusFilter}
                onChange={(event) =>
                  setStatusFilter(event.target.value as TableStatus | "ALL")
                }
              >
                <option value="ALL">{t("floor.canvas.strip.allTables")}</option>
                {Object.keys(statusKeys).map((status) => (
                  <option key={status} value={status}>
                    {statusLabelOf(t, status as TableStatus)}
                  </option>
                ))}
              </select>
            </label>

            <div
              className="floor-map-navigation"
              role="toolbar"
              aria-label={t("floor.canvas.strip.navAria")}
            >
              <button
                type="button"
                className={editorTool === "select" ? "is-active" : ""}
                aria-pressed={editorTool === "select"}
                onClick={() => setEditorTool("select")}
                title={t("floor.canvas.strip.selectTool")}
              >
                <MousePointer2 size={15} />
              </button>
              <button
                type="button"
                className={editorTool === "pan" ? "is-active" : ""}
                aria-pressed={editorTool === "pan"}
                onClick={() => setEditorTool("pan")}
                title={t("floor.canvas.strip.panTool")}
              >
                <Hand size={15} />
              </button>
              <button
                type="button"
                onClick={() => zoomBy(-0.1)}
                title={t("floor.canvas.strip.zoomOut")}
              >
                <ZoomOut size={15} />
              </button>
              <strong>{Math.round(zoom * 100)}%</strong>
              <button
                type="button"
                onClick={() => zoomBy(0.1)}
                title={t("floor.canvas.strip.zoomIn")}
              >
                <ZoomIn size={15} />
              </button>
              <button
                type="button"
                onClick={fitStageToViewport}
                title={t("floor.canvas.strip.fit")}
              >
                <Maximize2 size={15} />
              </button>
            </div>

            <span className="floor-visible-count">
              {t("floor.canvas.strip.visibleCount", {
                visible: displayedVisualTables.length,
                total: tables.length,
              })}
            </span>
          </div>
        )}

        {mapKnownMissing && (
          <div className="floor-map-warning" role="alert">
            <div>
              <strong>{t("floor.canvas.warning.title")}</strong>
              <span>{t("floor.canvas.warning.body")}</span>
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => void handleCreateMissingMap()}
                disabled={saving}
              >
                {t("floor.canvas.warning.cta")}
              </button>
            )}
          </div>
        )}

        <DialogPresence>{editorMode && showCreateForm && (
          <div className="editor-shell-overlay" role="presentation">
            <DialogSurface as="form"
              className="floor-create-card editor-shell-dialog"
              onSubmit={handleCreateTable}
              ref={createTableDialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="floor-create-table-title"
              tabIndex={-1}
            >
              <div className="editor-shell-dialog-head">
                <div>
                  <span className="panel-kicker">
                    {t("floor.canvas.create.kicker")}
                  </span>
                  <strong id="floor-create-table-title">
                    {t("floor.canvas.create.title")}
                  </strong>
                </div>
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={closeCreateTableDialog}
                  aria-label={t("floor.editorShell.close", "Fechar")}
                  title={t("floor.editorShell.close", "Fechar")}
                >
                  <X size={15} />
                </button>
              </div>

              <label>
                {t("floor.canvas.create.code")}
                <input
                  autoFocus
                  data-autofocus
                  value={newTableDraft.code}
                  aria-invalid={Boolean(newTableCodeError)}
                  aria-describedby={
                    newTableCodeError
                      ? "floor-create-table-code-error"
                      : undefined
                  }
                  onBlur={() =>
                    setNewTableCodeError(
                      validateNewTableCode(newTableDraft.code),
                    )
                  }
                  onChange={(event) => {
                    const code = event.target.value;
                    setNewTableDraft((current) => ({
                      ...current,
                      code,
                    }));
                    setNewTableCodeError(
                      code.trim() ? validateNewTableCode(code) : null,
                    );
                  }}
                />
                {newTableCodeError && (
                  <span
                    id="floor-create-table-code-error"
                    className="editor-shell-field-error"
                    role="alert"
                  >
                    {newTableCodeError}
                  </span>
                )}
              </label>

              <label>
                {t("floor.canvas.create.name")}
                <input
                  value={newTableDraft.name}
                  onChange={(event) =>
                    setNewTableDraft((current) => ({
                      ...current,
                      name: event.target.value,
                    }))
                  }
                />
              </label>

              <label>
                {t("floor.canvas.create.seats")}
                <input
                  type="number"
                  min={1}
                  value={newTableDraft.capacity}
                  onChange={(event) =>
                    setNewTableDraft((current) => ({
                      ...current,
                      capacity: Number(event.target.value),
                    }))
                  }
                />
              </label>

              <label>
                {t("floor.canvas.create.min")}
                <input
                  type="number"
                  min={1}
                  value={newTableDraft.minCapacity}
                  onChange={(event) =>
                    setNewTableDraft((current) => ({
                      ...current,
                      minCapacity: Number(event.target.value),
                    }))
                  }
                />
              </label>

              <label>
                {t("floor.canvas.create.shape")}
                <select
                  value={newTableDraft.shape}
                  onChange={(event) =>
                    setNewTableDraft((current) => ({
                      ...current,
                      shape: event.target.value,
                    }))
                  }
                >
                  {shapeValues.map((value) => (
                    <option key={value} value={value}>
                      {shapeLabelOf(t, value)}
                    </option>
                  ))}
                </select>
              </label>

              <p className="editor-shell-dialog-note">
                {t(
                  "floor.editorShell.createNote",
                  "A mesa é criada de verdade e já entra na planta no ponto escolhido.",
                )}
              </p>

              <div className="editor-shell-dialog-actions">
                <button type="button" onClick={closeCreateTableDialog}>
                  {t("floor.editorShell.cancel", "Cancelar")}
                </button>
                <button type="submit" className="is-primary" disabled={saving}>
                  <Plus size={16} />
                  {t("floor.canvas.create.submit")}
                </button>
              </div>
            </DialogSurface>
          </div>
        )}</DialogPresence>

        <DialogPresence>{deleteConfirmOpen && selectedTable && (
          <FloorModal
            title={t("floor.editorShell.deleteTitle", "Excluir mesa")}
            body={t("floor.canvas.messages.confirmDelete", {
              table:
                selectedTable.name ??
                t("floor.common.table", { code: selectedTable.code }),
            })}
            onDismiss={() => setDeleteConfirmOpen(false)}
            actions={[
              {
                id: "cancel",
                label: t(
                  "floor.editorShell.validation.keepEditing",
                  "Continuar editando",
                ),
                tone: "neutral",
                onSelect: () => setDeleteConfirmOpen(false),
              },
              {
                id: "delete",
                label: t("floor.editorShell.deleteCta", "Excluir mesa"),
                tone: "danger",
                onSelect: () => void performDeleteSelectedTable(),
              },
            ]}
          />
        )}</DialogPresence>

        <DialogPresence>{exitConfirmOpen && (
          <FloorModal
            title={t("floor.editorShell.exitTitle", "Sair do editor")}
            body={t(
              "floor.editorShell.exitBody",
              "Existem alterações não salvas nesta planta.",
            )}
            onDismiss={() => setExitConfirmOpen(false)}
            actions={[
              {
                id: "stay",
                label: t(
                  "floor.editorShell.validation.keepEditing",
                  "Continuar editando",
                ),
                tone: "neutral",
                onSelect: () => setExitConfirmOpen(false),
              },
              {
                id: "discard",
                label: t(
                  "floor.editorShell.exitDiscard",
                  "Descartar alterações",
                ),
                tone: "danger",
                onSelect: () => {
                  setExitConfirmOpen(false);
                  cancelEditing();
                },
              },
              {
                id: "save-exit",
                label: t("floor.editorShell.exitSave", "Salvar e sair"),
                tone: "primary",
                onSelect: () => {
                  setExitConfirmOpen(false);
                  void handleSaveLayout().then((saved) => {
                    if (saved) cancelEditing();
                  });
                },
              },
            ]}
          />
        )}</DialogPresence>

        <DialogPresence>{operationPreviewOpen && (
          <EditorOperationPreview
            stageSize={stageSize}
            visualTables={visualTables}
            visualObjects={visualObjects}
            onClose={() => setOperationPreviewOpen(false)}
          />
        )}</DialogPresence>

        <DialogPresence>{editorMode && validationIssues && (
          <DialogSurface as="div"
            className="editor-shell-overlay"
            role="dialog"
            aria-modal="true"
            aria-label={t(
              "floor.editorShell.validation.title",
              "Revise antes de salvar",
            )}
          >
            <div className="editor-shell-dialog is-validation">
              <div className="editor-shell-dialog-head">
                <div>
                  <span className="panel-kicker is-warning">
                    <AlertTriangle size={13} />
                    {t("floor.editorShell.validation.kicker", "Validação")}
                  </span>
                  <strong>
                    {t(
                      "floor.editorShell.validation.title",
                      "Revise antes de salvar",
                    )}
                  </strong>
                </div>
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={() => setValidationIssues(null)}
                  aria-label={t("floor.editorShell.close", "Fechar")}
                  title={t("floor.editorShell.close", "Fechar")}
                >
                  <X size={15} />
                </button>
              </div>

              <p className="editor-shell-dialog-note">
                {t(
                  "floor.editorShell.validation.summary",
                  "Encontramos {{total}} ponto(s) que merecem atenção. Você pode corrigir agora ou salvar assim mesmo.",
                  { total: validationIssues.length },
                )}
              </p>

              <ul className="editor-shell-issues">
                {validationIssues.map((issue) => (
                  <li key={issue.id}>
                    <strong>{issue.label}</strong>
                    <span>{issue.detail}</span>
                  </li>
                ))}
              </ul>

              <div className="editor-shell-dialog-actions">
                <button type="button" onClick={() => setValidationIssues(null)}>
                  {t(
                    "floor.editorShell.validation.keepEditing",
                    "Continuar editando",
                  )}
                </button>
                <button
                  type="button"
                  className="is-primary"
                  onClick={() => {
                    setValidationIssues(null);
                    void handleSaveLayout();
                  }}
                  disabled={saving}
                >
                  <Save size={15} />
                  {t(
                    "floor.editorShell.validation.saveAnyway",
                    "Salvar assim mesmo",
                  )}
                </button>
              </div>
            </div>
          </DialogSurface>
        )}</DialogPresence>

        <div
          className={[
            editorMode
              ? "floor-map-layout editor-shell-body"
              : "floor-map-layout is-command",
            editorMode && libraryCollapsed ? "is-library-collapsed" : "",
            !editorMode && intelCollapsed ? "is-intel-collapsed" : "",
          ].join(" ")}
          style={
            {
              "--floor-viewport-height": `${viewportHeight}px`,
            } as CSSProperties
          }
        >
          {editorMode && !libraryCollapsed && (
            <aside
              className="editor-shell-library"
              aria-label={t(
                "floor.editorShell.libraryAria",
                "Biblioteca de objetos da planta",
              )}
            >
              <header className="editor-shell-library-head">
                <strong>{t("floor.editorShell.library", "Biblioteca")}</strong>
                <button
                  type="button"
                  className="editor-shell-tool"
                  onClick={() => setLibraryCollapsed(true)}
                  aria-label={t(
                    "floor.editorShell.hideLibrary",
                    "Recolher biblioteca (B)",
                  )}
                  title={t(
                    "floor.editorShell.hideLibrary",
                    "Recolher biblioteca (B)",
                  )}
                >
                  <PanelLeftClose size={15} />
                </button>
              </header>
              <p className="editor-shell-library-hint">
                {t(
                  "floor.editorShell.libraryHint",
                  "Clique para adicionar no centro ou arraste para o ponto exato.",
                )}
              </p>

              <div className="editor-shell-library-groups">
                {libraryCategories.map((category) => {
                  const CategoryIcon = category.icon;

                  return (
                    <section
                      key={category.key}
                      className="editor-shell-lib-group"
                    >
                      <h4>
                        <CategoryIcon size={13} />
                        {t(category.labelKey, category.labelDefault)}
                      </h4>
                      <div className="editor-shell-lib-items">
                        {category.items.map((item) => {
                          const ItemIcon = item.icon;
                          const label = libraryItemLabel(t, item);

                          return (
                            <button
                              key={item.id}
                              type="button"
                              draggable
                              onDragStart={(event) =>
                                handleLibraryDragStart(event, item)
                              }
                              onClick={() => handleLibraryItemClick(item)}
                              disabled={saving}
                              title={t(
                                "floor.editorShell.libraryItemTitle",
                                "{{label}} — clique para adicionar ou arraste para o salão",
                                { label },
                              )}
                            >
                              <ItemIcon size={15} />
                              <span>{label}</span>
                            </button>
                          );
                        })}
                      </div>
                      {category.key === "tables" && (
                        <button
                          type="button"
                          className="editor-shell-lib-utility"
                          onClick={handleRearrange}
                          disabled={saving}
                          title={t(
                            "floor.editorShell.rearrangeTitle",
                            "Redistribui todas as mesas em grade — dá para desfazer",
                          )}
                        >
                          <Undo2 size={14} />
                          {t(
                            "floor.editorShell.rearrange",
                            "Reorganizar mesas em grade",
                          )}
                        </button>
                      )}
                    </section>
                  );
                })}
              </div>
            </aside>
          )}

          {editorMode && libraryCollapsed && (
            <button
              type="button"
              className="editor-shell-library-rail"
              onClick={() => setLibraryCollapsed(false)}
              aria-label={t(
                "floor.editorShell.showLibrary",
                "Mostrar biblioteca (B)",
              )}
              title={t(
                "floor.editorShell.showLibrary",
                "Mostrar biblioteca (B)",
              )}
            >
              <PanelLeftOpen size={16} />
              <span>{t("floor.editorShell.library", "Biblioteca")}</span>
            </button>
          )}

          <div
            className={[
              "floor-map-viewport",
              editorMode ? "" : "is-command",
              editorTool === "pan" ? "is-pan-tool" : "",
            ].join(" ")}
            ref={viewportRef}
            onDragOver={handleViewportDragOver}
            onDrop={handleViewportDrop}
          >
            <div
              className="floor-map-stage-wrap"
              style={
                editorMode
                  ? ({
                      width: `${canvasSize.width * zoom}px`,
                      height: `${canvasSize.height * zoom}px`,
                      minWidth: "100%",
                      minHeight: `${viewportHeight}px`,
                    } as CSSProperties)
                  : ({
                      width: `${stageSize.width * zoom}px`,
                      height: `${stageSize.height * zoom}px`,
                    } as CSSProperties)
              }
            >
              <div
                className={
                  editorMode
                    ? "floor-map-stage gmap-stage is-editor"
                    : "floor-map-stage gmap-stage"
                }
                role="group"
                aria-label={
                  editorMode
                    ? t("floor.canvas.stage.editableAria")
                    : t("floor.canvas.stage.operationalAria")
                }
                ref={stageRef}
                style={
                  {
                    "--stage-width": `${editorMode ? canvasSize.width : stageSize.width}px`,
                    "--stage-height": `${editorMode ? canvasSize.height : stageSize.height}px`,
                    "--map-grid-size": `${Math.max(12, gridSize)}px`,
                    transform: `scale(${zoom})`,
                  } as CSSProperties
                }
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleNodePointerMove}
                onPointerUp={handleNodePointerUp}
                onPointerCancel={handleNodePointerUp}
              >
                <div className="gmap-floor" aria-hidden="true" />
                <div className="gmap-ambient" aria-hidden="true">
                  <i className="gmap-blob gmap-blob-a" />
                  <i className="gmap-blob gmap-blob-b" />
                </div>
                <div className="gmap-particles" aria-hidden="true">
                  {ambientParticles.map((particle, index) => (
                    <i
                      key={index}
                      style={{
                        left: `${particle.left}%`,
                        top: `${particle.top}%`,
                        width: `${particle.size}px`,
                        height: `${particle.size}px`,
                        animationDelay: `${particle.delay}s`,
                        animationDuration: `${particle.duration}s`,
                      }}
                    />
                  ))}
                </div>
                {editorMode && <div className="gmap-grid" aria-hidden="true" />}
                <div className="gmap-scene-label">
                  {activeMap?.name ?? t("floor.common.mainArea")}
                </div>

                {visualObjects.map((object) => {
                  const ObjectIcon = objectTypeIcons[object.type];
                  const isSlim = object.height <= 30 || object.width <= 30;
                  // No editor não existe dado operacional: sinais de área ficam
                  // restritos à visão de operação.
                  const areaSignal = editorMode
                    ? null
                    : getObjectAreaSignal(
                        object.type,
                        floorCockpit.areaSignals,
                      );

                  return (
                    <button
                      key={object.id}
                      type="button"
                      className={[
                        "gmap-object",
                        objectTypeClass(object.type),
                        areaSignal ? `area-tone-${areaSignal.tone}` : "",
                        isSlim ? "is-slim" : "",
                        selectedObjectId === object.id ? "is-selected" : "",
                        editorMode ? "is-draggable" : "",
                        object.locked ? "is-locked" : "",
                      ].join(" ")}
                      style={
                        {
                          "--x": `${object.x}px`,
                          "--y": `${object.y}px`,
                          "--w": `${object.width}px`,
                          "--h": `${object.height}px`,
                          "--r": `${object.rotation}deg`,
                          "--z": object.zIndex,
                        } as CSSProperties
                      }
                      onPointerDown={(event) =>
                        handleObjectPointerDown(event, object)
                      }
                      onPointerMove={handleNodePointerMove}
                      onPointerUp={handleNodePointerUp}
                      onPointerCancel={handleNodePointerUp}
                      aria-label={t("floor.canvas.selectAria", {
                        label: object.label,
                      })}
                    >
                      <span className="gmap-object-body">
                        {ObjectIcon && !isSlim && <ObjectIcon size={15} />}
                        {!editorMode && areaSignal && !isSlim && (
                          <span className="gmap-object-metric">
                            <b>{areaSignal.value}</b>
                            <small>
                              {t(
                                `floor.canvas.areaMetric.${areaObjectMetricLabel(areaSignal.key)}`,
                              )}
                            </small>
                          </span>
                        )}
                        <span className="gmap-object-copy">
                          <strong>{object.label}</strong>
                          {!editorMode && areaSignal && !isSlim && (
                            <small className="gmap-object-detail">
                              {areaSignal.detail}
                            </small>
                          )}
                        </span>
                      </span>

                      {!editorMode && object.type === "kitchen" && (
                        <span className="gmap-steam" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                      )}

                      {!editorMode && object.type === "bar" && (
                        <span className="gmap-shine" aria-hidden="true" />
                      )}

                      {!editorMode &&
                        (object.type === "entrance" ||
                          object.type === "door") && (
                          <span className="gmap-door-glow" aria-hidden="true" />
                        )}

                      {editorMode && object.locked && (
                        <span className="gmap-lock">
                          <Lock size={13} />
                        </span>
                      )}

                      {editorMode &&
                        selectedObjectId === object.id &&
                        !object.locked && (
                          <EditorHandles
                            onResizePointerDown={(event, handle) =>
                              handleTransformPointerDown(
                                event,
                                "object",
                                object.id,
                                object,
                                "resize",
                                handle,
                              )
                            }
                            onRotatePointerDown={(event) =>
                              handleTransformPointerDown(
                                event,
                                "object",
                                object.id,
                                object,
                                "rotate",
                              )
                            }
                          />
                        )}
                    </button>
                  );
                })}

                {visualTables.map((item) => {
                  // Regra do editor: planta é desenho, não operação. Nenhum
                  // timer, pedido ou status em tempo real aparece aqui.
                  const operational = editorMode
                    ? null
                    : getTableOperationalMeta(item.table);
                  const seats = seatPositions(
                    item.shape,
                    item.width,
                    item.height,
                    item.table.capacity,
                  );
                  const filledSeats = operational
                    ? Math.min(operational.partySize, seats.length)
                    : 0;
                  const dimmed =
                    !editorMode &&
                    hasActiveFilter &&
                    !matchedTableIds.has(item.table.id);
                  const status = item.table.status;
                  const intel = editorMode
                    ? undefined
                    : riskById.get(item.table.id);
                  const needsAttention = Boolean(
                    intel && intel.risk.level !== "calm",
                  );
                  const cockpitAction = editorMode
                    ? undefined
                    : actionByTableId.get(item.table.id);
                  const priority =
                    cockpitAction?.priority ??
                    priorityFromRisk(intel?.risk.level);
                  const tableLabel = t("floor.common.table", {
                    code: item.table.code,
                  });
                  const mapMetric = getMapTableMetric(
                    item.table,
                    operational,
                    t,
                  );

                  return (
                    <button
                      key={item.table.id}
                      type="button"
                      className={[
                        "gmap-table",
                        `shape-${item.shape}`,
                        editorMode ? "is-editor-node" : statusClass(status),
                        intel ? `risk-${intel.risk.level}` : "",
                        !editorMode && needsAttention ? "is-attention" : "",
                        !selectedObjectId && selectedTableId === item.table.id
                          ? "is-selected"
                          : "",
                        editorMode ? "is-draggable" : "",
                        item.locked ? "is-locked" : "",
                        dimmed ? "is-dimmed" : "",
                        operational ? "is-live" : "",
                        `priority-${priority}`,
                      ].join(" ")}
                      style={
                        {
                          "--x": `${item.x}px`,
                          "--y": `${item.y}px`,
                          "--w": `${item.width}px`,
                          "--h": `${item.height}px`,
                          "--r": `${item.rotation}deg`,
                          "--z": item.zIndex,
                          "--heat": intel ? intel.heat.toFixed(3) : "0",
                        } as CSSProperties
                      }
                      onPointerDown={(event) =>
                        handleNodePointerDown(event, item)
                      }
                      onPointerMove={handleNodePointerMove}
                      onPointerUp={handleNodePointerUp}
                      onPointerCancel={handleNodePointerUp}
                      aria-label={t("floor.canvas.selectAria", {
                        label: item.table.name ?? tableLabel,
                      })}
                    >
                      {!editorMode && (
                        <span className="gmap-halo" aria-hidden="true" />
                      )}

                      <span className="gmap-seats" aria-hidden="true">
                        {seats.map((seat, index) => (
                          <i
                            key={index}
                            className={index < filledSeats ? "is-filled" : ""}
                            style={{
                              transform: `translate(calc(-50% + ${roundNumber(seat.x)}px), calc(-50% + ${roundNumber(seat.y)}px)) rotate(${roundNumber(seat.angle)}deg)`,
                            }}
                          />
                        ))}
                      </span>

                      <span className="gmap-top">
                        <strong>{tableLabel}</strong>
                        <small>
                          {editorMode
                            ? shapeLabelOf(t, item.shape)
                            : shortStatusLabelOf(t, status)}
                        </small>
                        {!editorMode &&
                          (branchSettings?.showCustomerNameOnOccupiedTable ??
                            false) &&
                          operational?.customerName && (
                            <span className="gmap-customer">
                              {operational.customerName}
                            </span>
                          )}
                        {mapMetric.kind === "live" ? (
                          <em>
                            <Users size={11} />
                            {mapMetric.people}
                            {(branchSettings?.showTableTimers ?? true) && (
                              <>
                                <Clock size={11} />
                                {mapMetric.label}
                              </>
                            )}
                          </em>
                        ) : mapMetric.kind === "money" ? (
                          <em>
                            <Receipt size={11} />
                            {mapMetric.label}
                          </em>
                        ) : (
                          <em>
                            <Users size={11} />
                            {mapMetric.label}
                          </em>
                        )}
                      </span>

                      {viewMode === "xray" && intel && needsAttention && (
                        <span
                          className={`gmap-risk-badge level-${intel.risk.level}`}
                        >
                          {intel.risk.score}%
                        </span>
                      )}

                      {viewMode === "xray" && operational && (
                        <span className="gmap-xray-data" aria-hidden="true">
                          <b>{operational.elapsed}</b>
                          {operational.billCents > 0 && (
                            <i>{formatCompactMoney(operational.billCents)}</i>
                          )}
                          {operational.orders > 0 && (
                            <i>
                              {t("floor.canvas.xray.orders", {
                                count: operational.orders,
                              })}
                            </i>
                          )}
                          {operational.ready > 0 && (
                            <i className="is-ready">
                              {t("floor.canvas.xray.ready", {
                                count: operational.ready,
                              })}
                            </i>
                          )}
                        </span>
                      )}

                      {viewMode === "heatmap" && operational && intel && (
                        <span className="gmap-heat-badge">
                          {formatMoney(intel.meta.billCents)}
                        </span>
                      )}

                      {!editorMode && status === "BLOCKED" && (
                        <span className="gmap-blocked-veil" aria-hidden="true">
                          <Lock size={15} />
                        </span>
                      )}

                      {!editorMode &&
                        showReservationBadges &&
                        reservedTableIds.has(item.table.id) && (
                          <span
                            className="gmap-beacon is-reservation"
                            title={t("floor.canvas.reservationSoon")}
                            aria-hidden="true"
                          >
                            <CalendarClock size={12} />
                          </span>
                        )}

                      {!editorMode && status === "WAITING_SERVICE" && (
                        <span
                          className="gmap-beacon is-service"
                          aria-hidden="true"
                        >
                          <BellRing size={12} />
                        </span>
                      )}

                      {!editorMode && status === "WAITING_PAYMENT" && (
                        <span
                          className="gmap-beacon is-payment"
                          aria-hidden="true"
                        >
                          <Receipt size={12} />
                        </span>
                      )}

                      {!editorMode && status === "DIRTY" && (
                        <span
                          className="gmap-beacon is-dirty"
                          aria-hidden="true"
                        >
                          <Sparkles size={12} />
                        </span>
                      )}

                      {!editorMode && status === "ORDER_IN_PROGRESS" && (
                        <span className="gmap-steam" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                      )}

                      {!editorMode &&
                        operational &&
                        (operational.ready > 0 ||
                          operational.preparing > 0) && (
                          <span className="gmap-flags">
                            {operational.ready > 0 && (
                              <b className="is-ready">
                                <Sparkles size={11} />
                                {operational.ready}
                              </b>
                            )}
                            {operational.preparing > 0 && (
                              <b className="is-preparing">
                                <Soup size={11} />
                                {operational.preparing}
                              </b>
                            )}
                          </span>
                        )}

                      {editorMode && item.locked && (
                        <span className="gmap-lock">
                          <Lock size={13} />
                        </span>
                      )}

                      {editorMode &&
                        !selectedObjectId &&
                        selectedTableId === item.table.id &&
                        !item.locked && (
                          <EditorHandles
                            onResizePointerDown={(event, handle) =>
                              handleTransformPointerDown(
                                event,
                                "table",
                                item.table.id,
                                item,
                                "resize",
                                handle,
                              )
                            }
                            onRotatePointerDown={(event) =>
                              handleTransformPointerDown(
                                event,
                                "table",
                                item.table.id,
                                item,
                                "rotate",
                              )
                            }
                          />
                        )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {editorMode && (
            <aside
              className="floor-inspector editor-shell-props"
              aria-label={t("floor.canvas.inspector.aria")}
            >
              {selectedObject ? (
                <div className="selected-table-panel floor-object-inspector">
                  <div className="selected-status-orb is-object">
                    {(() => {
                      const OrbIcon =
                        objectTypeIcons[selectedObject.type] ?? Layers3;

                      return <OrbIcon size={24} />;
                    })()}
                  </div>

                  <div>
                    <span className="panel-kicker">
                      {selectedObject.type === "area"
                        ? t(
                            "floor.editorShell.props.zoneKicker",
                            "Zona do salão",
                          )
                        : t("floor.canvas.inspector.objectKicker")}
                    </span>
                    <h3>{selectedObject.label}</h3>
                    <p>
                      {editorObjectTypeLabel(t, selectedObject.type) ??
                        t("floor.objectType.salonObject")}
                    </p>
                  </div>

                  <div className="selected-table-grid">
                    <InfoTile
                      label={t("floor.canvas.inspector.type")}
                      value={
                        editorObjectTypeLabel(t, selectedObject.type) ??
                        selectedObject.type
                      }
                    />
                    <InfoTile
                      label={t("floor.canvas.inspector.layer")}
                      value={String(selectedObject.zIndex)}
                    />
                    <InfoTile
                      label={t("floor.canvas.inspector.size")}
                      value={`${Math.round(selectedObject.width)} x ${Math.round(selectedObject.height)}`}
                    />
                    <InfoTile
                      label={t("floor.canvas.inspector.rotation")}
                      value={t("floor.canvas.inspector.degrees", {
                        value: Math.round(selectedObject.rotation),
                      })}
                    />
                  </div>

                  <div className="floor-editor-section">
                    <span className="panel-kicker">
                      {t("floor.canvas.inspector.objectSection")}
                    </span>

                    <div className="floor-editor-form">
                      <label>
                        <span>{t("floor.canvas.inspector.name")}</span>
                        <input
                          value={selectedObject.label}
                          onChange={(event) =>
                            updateSelectedObject({ label: event.target.value })
                          }
                        />
                      </label>

                      {selectedObject.type !== "area" && (
                        <label>
                          <span>{t("floor.canvas.inspector.type")}</span>
                          <select
                            value={selectedObject.type}
                            onChange={(event) =>
                              updateSelectedObject({
                                type: event.target.value,
                                label:
                                  editorObjectTypeLabel(
                                    t,
                                    event.target.value,
                                  ) ?? selectedObject.label,
                              })
                            }
                          >
                            {(inspectorObjectTypes.includes(selectedObject.type)
                              ? inspectorObjectTypes
                              : [selectedObject.type, ...inspectorObjectTypes]
                            ).map((value) => (
                              <option key={value} value={value}>
                                {editorObjectTypeLabel(t, value) ?? value}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                  </div>

                  <div className="floor-editor-section">
                    <span className="panel-kicker">
                      {t("floor.canvas.inspector.position")}
                    </span>

                    <div className="floor-editor-form">
                      <label>
                        <span>X</span>
                        <input
                          type="number"
                          value={Math.round(selectedObject.x)}
                          onChange={(event) =>
                            updateSelectedObject({
                              x: snap(
                                numberFrom(
                                  event.target.value,
                                  selectedObject.x,
                                ),
                              ),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>Y</span>
                        <input
                          type="number"
                          value={Math.round(selectedObject.y)}
                          onChange={(event) =>
                            updateSelectedObject({
                              y: snap(
                                numberFrom(
                                  event.target.value,
                                  selectedObject.y,
                                ),
                              ),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>{t("floor.canvas.inspector.width")}</span>
                        <input
                          type="number"
                          min={28}
                          value={Math.round(selectedObject.width)}
                          onChange={(event) =>
                            updateSelectedObject({
                              width: Math.max(
                                28,
                                numberFrom(
                                  event.target.value,
                                  selectedObject.width,
                                ),
                              ),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>{t("floor.canvas.inspector.height")}</span>
                        <input
                          type="number"
                          min={18}
                          value={Math.round(selectedObject.height)}
                          onChange={(event) =>
                            updateSelectedObject({
                              height: Math.max(
                                18,
                                numberFrom(
                                  event.target.value,
                                  selectedObject.height,
                                ),
                              ),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>{t("floor.canvas.inspector.rotation")}</span>
                        <input
                          type="number"
                          value={Math.round(selectedObject.rotation)}
                          onChange={(event) =>
                            updateSelectedObject({
                              rotation: numberFrom(
                                event.target.value,
                                selectedObject.rotation,
                              ),
                            })
                          }
                        />
                      </label>

                      <label>
                        <span>{t("floor.canvas.inspector.layer")}</span>
                        <input
                          type="number"
                          value={selectedObject.zIndex}
                          onChange={(event) =>
                            updateSelectedObject({
                              zIndex: Number(event.target.value),
                            })
                          }
                        />
                      </label>
                    </div>

                    <div className="editor-inline-actions">
                      <button
                        type="button"
                        onClick={() => updateSelectedObject({ rotation: 0 })}
                      >
                        <RotateCcw size={15} />
                        {t("floor.canvas.inspector.resetRotation")}
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          updateSelectedObject({
                            locked: !selectedObject.locked,
                          })
                        }
                      >
                        <Lock size={15} />
                        {selectedObject.locked
                          ? t("floor.canvas.inspector.unlock")
                          : t("floor.canvas.inspector.lock")}
                      </button>
                    </div>

                    <div className="editor-inline-actions">
                      <button
                        type="button"
                        onClick={handleDuplicateSelectedObject}
                      >
                        <Copy size={15} />
                        {t("floor.canvas.inspector.duplicate")}
                      </button>
                    </div>
                  </div>

                  <div className="floor-editor-danger">
                    <strong>{t("floor.canvas.inspector.removeObject")}</strong>
                    <span>{t("floor.canvas.inspector.removeObjectHint")}</span>
                    <button type="button" onClick={handleDeleteSelectedObject}>
                      <Trash2 size={15} />
                      {t("floor.canvas.inspector.removeObject")}
                    </button>
                  </div>
                </div>
              ) : selectedTable ? (
                <div className="selected-table-panel">
                  <div className="selected-status-orb is-table">
                    <Armchair size={24} />
                  </div>

                  <div>
                    <span className="panel-kicker">
                      {t("floor.canvas.inspector.tableEditorKicker")}
                    </span>
                    <h3>
                      {selectedTable.name ??
                        t("floor.common.table", { code: selectedTable.code })}
                    </h3>
                    <p>
                      {t(
                        "floor.editorShell.props.tableSummary",
                        "Código {{code}} · {{seats}} lugares",
                        {
                          code: selectedTable.code,
                          seats: selectedTable.capacity,
                        },
                      )}
                    </p>
                  </div>

                  <div className="selected-table-grid">
                    <InfoTile
                      label={t("floor.canvas.inspector.code")}
                      value={selectedTable.code}
                    />
                    <InfoTile
                      label={t("floor.canvas.inspector.capacity")}
                      value={t("floor.common.seats", {
                        count: selectedTable.capacity,
                      })}
                    />
                    <InfoTile
                      label={t("floor.canvas.inspector.area")}
                      value={
                        selectedTable.floorArea?.name ??
                        t("floor.canvas.inspector.noArea")
                      }
                    />
                    {selectedVisualTable && (
                      <InfoTile
                        label={t("floor.canvas.create.shape")}
                        value={shapeLabelOf(t, selectedVisualTable.shape)}
                      />
                    )}
                  </div>

                  {selectedVisualTable && (
                    <>
                      <div className="floor-editor-section">
                        <span className="panel-kicker">
                          {t("floor.canvas.inspector.dataSection")}
                        </span>

                        <div className="floor-editor-form">
                          <label>
                            <span>{t("floor.canvas.create.code")}</span>
                            <input
                              value={tableDraft.code}
                              onChange={(event) =>
                                setTableDraft((current) => ({
                                  ...current,
                                  code: event.target.value,
                                }))
                              }
                            />
                          </label>

                          <label>
                            <span>{t("floor.canvas.create.name")}</span>
                            <input
                              value={tableDraft.name}
                              onChange={(event) =>
                                setTableDraft((current) => ({
                                  ...current,
                                  name: event.target.value,
                                }))
                              }
                            />
                          </label>

                          <label>
                            <span>{t("floor.canvas.create.seats")}</span>
                            <input
                              type="number"
                              min={1}
                              value={tableDraft.capacity}
                              onChange={(event) =>
                                setTableDraft((current) => ({
                                  ...current,
                                  capacity: Number(event.target.value),
                                }))
                              }
                            />
                          </label>

                          <label>
                            <span>{t("floor.canvas.create.min")}</span>
                            <input
                              type="number"
                              min={1}
                              value={tableDraft.minCapacity}
                              onChange={(event) =>
                                setTableDraft((current) => ({
                                  ...current,
                                  minCapacity: Number(event.target.value),
                                }))
                              }
                            />
                          </label>
                        </div>

                        <button
                          className="editor-wide-button"
                          onClick={() => void handleUpdateSelectedTable()}
                          disabled={saving}
                        >
                          {t("floor.canvas.inspector.saveTableData")}
                        </button>
                      </div>

                      <div className="floor-editor-section">
                        <span className="panel-kicker">
                          {t("floor.canvas.inspector.position")}
                        </span>

                        <div className="floor-editor-form">
                          <label>
                            <span>X</span>
                            <input
                              type="number"
                              value={Math.round(selectedVisualTable.x)}
                              onChange={(event) =>
                                updateSelectedLayout({
                                  x: snap(
                                    numberFrom(
                                      event.target.value,
                                      selectedVisualTable.x,
                                    ),
                                  ),
                                })
                              }
                            />
                          </label>

                          <label>
                            <span>Y</span>
                            <input
                              type="number"
                              value={Math.round(selectedVisualTable.y)}
                              onChange={(event) =>
                                updateSelectedLayout({
                                  y: snap(
                                    numberFrom(
                                      event.target.value,
                                      selectedVisualTable.y,
                                    ),
                                  ),
                                })
                              }
                            />
                          </label>

                          <label>
                            <span>{t("floor.canvas.inspector.width")}</span>
                            <input
                              type="number"
                              min={64}
                              value={Math.round(selectedVisualTable.width)}
                              onChange={(event) =>
                                updateSelectedLayout({
                                  width: Math.max(
                                    64,
                                    numberFrom(
                                      event.target.value,
                                      selectedVisualTable.width,
                                    ),
                                  ),
                                })
                              }
                            />
                          </label>

                          <label>
                            <span>{t("floor.canvas.inspector.height")}</span>
                            <input
                              type="number"
                              min={56}
                              value={Math.round(selectedVisualTable.height)}
                              onChange={(event) =>
                                updateSelectedLayout({
                                  height: Math.max(
                                    56,
                                    numberFrom(
                                      event.target.value,
                                      selectedVisualTable.height,
                                    ),
                                  ),
                                })
                              }
                            />
                          </label>

                          <label>
                            <span>{t("floor.canvas.inspector.rotation")}</span>
                            <input
                              type="number"
                              value={Math.round(selectedVisualTable.rotation)}
                              onChange={(event) =>
                                updateSelectedLayout({
                                  rotation: numberFrom(
                                    event.target.value,
                                    selectedVisualTable.rotation,
                                  ),
                                })
                              }
                            />
                          </label>

                          <label>
                            <span>{t("floor.canvas.inspector.layer")}</span>
                            <input
                              type="number"
                              value={selectedVisualTable.zIndex}
                              onChange={(event) =>
                                updateSelectedLayout({
                                  zIndex: Number(event.target.value),
                                })
                              }
                            />
                          </label>

                          <label>
                            <span>{t("floor.canvas.create.shape")}</span>
                            <select
                              value={selectedVisualTable.shape}
                              onChange={(event) =>
                                updateSelectedLayout({
                                  shape: event.target.value,
                                })
                              }
                            >
                              {shapeValues.map((value) => (
                                <option key={value} value={value}>
                                  {shapeLabelOf(t, value)}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>

                        <div className="editor-inline-actions">
                          <button
                            onClick={() =>
                              updateSelectedLayout({
                                rotation: 0,
                              })
                            }
                          >
                            <RotateCcw size={15} />
                            {t("floor.canvas.inspector.resetRotation")}
                          </button>

                          <button
                            onClick={() =>
                              updateSelectedLayout({
                                locked: !selectedVisualTable.locked,
                              })
                            }
                          >
                            <Lock size={15} />
                            {selectedVisualTable.locked
                              ? t("floor.canvas.inspector.unlock")
                              : t("floor.canvas.inspector.lock")}
                          </button>
                        </div>
                      </div>

                      <div className="floor-editor-danger">
                        <strong>
                          {t("floor.canvas.inspector.deleteTable")}
                        </strong>
                        <span>
                          {t("floor.canvas.inspector.deleteTableHint")}
                        </span>
                        <button
                          onClick={() => void handleDeleteSelectedTable()}
                          disabled={saving}
                        >
                          <Trash2 size={15} />
                          {t("floor.canvas.inspector.deleteTable")}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="floor-inspector-empty">
                  <Armchair size={34} />
                  <strong>{t("floor.canvas.inspector.emptyTitle")}</strong>
                  <span>{t("floor.canvas.inspector.emptyBody")}</span>
                </div>
              )}
            </aside>
          )}

          {!editorMode && (
            <FloorIntelPanel
              ranked={rankedTables}
              cockpit={floorCockpit}
              attentionCount={attentionCount}
              viewMode={viewMode}
              selectedTableId={selectedTableId}
              collapsed={intelCollapsed}
              onToggleCollapsed={() => setIntelCollapsed((current) => !current)}
              onPick={(id) => {
                selectTable(id);
                onOpenTable?.(id);
              }}
            />
          )}
        </div>

        {!editorMode && (
          <div className="floor-map-legend">
            <LegendItem
              status="AVAILABLE"
              label={t("floor.legend.available")}
            />
            <LegendItem status="OCCUPIED" label={t("floor.legend.occupied")} />
            <LegendItem
              status="ORDER_IN_PROGRESS"
              label={t("floor.legend.preparing")}
            />
            <LegendItem
              status="WAITING_PAYMENT"
              label={t("floor.legend.payment")}
            />
            <LegendItem status="DIRTY" label={t("floor.legend.dirty")} />
            <LegendItem status="BLOCKED" label={t("floor.legend.blocked")} />
          </div>
        )}

        {message && (
          <div className="operation-message" role="status">
            {message}
          </div>
        )}
      </div>
    </RemoteDataBoundary>
  );
}

type IntelRow = {
  table: RestaurantTable;
  meta: ReturnType<typeof tableMeta>;
  risk: ReturnType<typeof tableRisk>;
  heat: number;
};

function FloorIntelPanel({
  ranked,
  cockpit,
  attentionCount,
  viewMode,
  selectedTableId,
  collapsed,
  onToggleCollapsed,
  onPick,
}: {
  ranked: IntelRow[];
  cockpit: FloorCockpitSnapshot;
  attentionCount: number;
  viewMode: FloorViewMode;
  selectedTableId: string | null;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onPick: (tableId: string) => void;
}) {
  const { t } = useTranslation();
  // Central de decisao: agrupa por intencao em vez de uma lista plana.
  const actionGroups = (() => {
    const all = cockpit.actions;
    const now = all.filter((a) => a.priority === "high").slice(0, 4);
    const opportunities = all.filter((a) => a.kind === "opening").slice(0, 3);
    const risks = all
      .filter((a) => a.priority !== "high" && a.kind !== "opening")
      .slice(0, 4);
    return [
      { key: "now", label: t("floor.canvas.intel.groupNow"), rows: now },
      { key: "risk", label: t("floor.canvas.intel.groupRisks"), rows: risks },
      {
        key: "opp",
        label: t("floor.canvas.intel.groupOpportunities"),
        rows: opportunities,
      },
    ].filter((group) => group.rows.length > 0);
  })();
  const hasActions = actionGroups.some((group) => group.rows.length > 0);
  const topConsumptionRows = ranked
    .filter((row) => row.meta.occupied && row.meta.billCents > 0)
    .slice()
    .sort((a, b) => b.meta.billCents - a.meta.billCents)
    .slice(0, 4);

  const cleanModeCopy: Record<FloorViewMode, { title: string; hint: string }> =
    {
      operation: {
        title: t("floor.canvas.intel.opTitle"),
        hint: t("floor.canvas.intel.opHint"),
      },
      xray: {
        title: t("floor.canvas.intel.xrayTitle"),
        hint: t("floor.canvas.intel.xrayHint"),
      },
      heatmap: {
        title: t("floor.canvas.intel.heatTitle"),
        hint: t("floor.canvas.intel.heatHint"),
      },
    };
  const attentionSummary =
    attentionCount > 0
      ? t("floor.canvas.intel.attention", { count: attentionCount })
      : t("floor.canvas.intel.calm");

  if (collapsed) {
    return (
      <aside className="gmap-intel is-collapsed">
        <button
          type="button"
          onClick={onToggleCollapsed}
          title={t("floor.canvas.intel.expand")}
        >
          <Radar size={17} />
          <strong>{attentionCount}</strong>
          <span>{t("floor.scene.badgeAi")}</span>
          <ChevronRight size={15} />
        </button>
      </aside>
    );
  }

  return (
    <aside className="gmap-intel">
      <header className="gmap-intel-head">
        <div>
          <span className="gmap-intel-kicker">
            {cleanModeCopy[viewMode].title}
          </span>
          <strong className="gmap-intel-title">{attentionSummary}</strong>
        </div>
        <button
          type="button"
          className={
            attentionCount > 0 ? "gmap-intel-pip is-on" : "gmap-intel-pip"
          }
          onClick={onToggleCollapsed}
          title={t("floor.canvas.intel.collapse")}
        >
          <ChevronRight size={16} />
        </button>
      </header>

      <p className="gmap-intel-hint">{cleanModeCopy[viewMode].hint}</p>

      <div
        className="gmap-priority-summary"
        aria-label={t("floor.canvas.intel.prioritiesAria")}
      >
        {(["high", "medium", "low"] as const).map((priority) => (
          <span key={priority} className={`priority-${priority}`}>
            <b>{priorityLabelOf(t, priority)}</b>
            <strong>{cockpit.priorityCounts[priority]}</strong>
          </span>
        ))}
      </div>

      {hasActions ? (
        <div className="gmap-intel-groups">
          {actionGroups.map((group, groupIndex) => (
            <section
              key={group.key}
              className={`gmap-intel-group group-${group.key}`}
            >
              <span className="gmap-intel-group-label">{group.label}</span>
              <div className="gmap-intel-alerts">
                {group.rows.map((alert, rowIndex) => (
                  <button
                    key={alert.id}
                    type="button"
                    className={`gmap-intel-alert priority-${alert.priority}${
                      groupIndex === 0 && rowIndex === 0 ? " is-next" : ""
                    }`}
                    onClick={() => alert.tableId && onPick(alert.tableId)}
                    disabled={!alert.tableId}
                  >
                    <span
                      className={`gmap-intel-alert-dot priority-${alert.priority}`}
                    />
                    <span className="gmap-intel-alert-copy">
                      <strong>{alert.title}</strong>
                      <small>{alert.detail}</small>
                      <em>{alert.action}</em>
                    </span>
                    {alert.metric && (
                      <span className="gmap-intel-alert-metric">
                        {alert.metric}
                      </span>
                    )}
                    <ChevronRight size={15} />
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="gmap-intel-calm">
          <Radar size={18} />
          <strong>{t("floor.canvas.intel.noUrgent")}</strong>
          <span>{t("floor.canvas.intel.keepWatching")}</span>
        </div>
      )}

      <span className="gmap-intel-group-label gmap-resumo-label">
        {t("floor.canvas.intel.summary")}
      </span>
      <div
        className="gmap-area-pulse"
        aria-label={t("floor.canvas.intel.summaryAria")}
      >
        {Object.values(cockpit.areaSignals).map((signal) => (
          <article key={signal.key} className={`area-tone-${signal.tone}`}>
            <span>{signal.label}</span>
            <strong>{signal.value}</strong>
            <small>{signal.detail}</small>
          </article>
        ))}
      </div>

      {viewMode === "heatmap" && (
        <div className="gmap-intel-list" role="list">
          {topConsumptionRows.map((row) => {
            const label =
              row.table.name ??
              t("floor.common.table", { code: row.table.code });
            return (
              <button
                key={row.table.id}
                type="button"
                role="listitem"
                className={[
                  "gmap-intel-row",
                  statusClass(row.table.status),
                  `risk-${row.risk.level}`,
                  selectedTableId === row.table.id ? "is-selected" : "",
                ].join(" ")}
                onClick={() => onPick(row.table.id)}
              >
                <span className="gmap-intel-dot" />
                <span className="gmap-intel-row-main">
                  <strong>{label}</strong>
                  <small>
                    {row.meta.occupied
                      ? `${t("floor.common.people", { count: row.meta.partySize })} · ${row.meta.elapsedLabel}`
                      : statusLabelOf(t, row.table.status)}
                  </small>
                </span>
                <span className="gmap-intel-value">
                  {formatMoney(row.meta.billCents)}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}

function EditorHandles({
  onResizePointerDown,
  onRotatePointerDown,
}: {
  onResizePointerDown: (
    event: PointerEvent<HTMLElement>,
    handle: ResizeHandle,
  ) => void;
  onRotatePointerDown: (event: PointerEvent<HTMLElement>) => void;
}) {
  const handles: ResizeHandle[] = ["nw", "ne", "sw", "se"];

  return (
    <span className="map-transform-handles">
      {handles.map((handle) => (
        <span
          key={handle}
          className={`map-transform-handle handle-${handle}`}
          onPointerDown={(event) => onResizePointerDown(event, handle)}
        />
      ))}

      <span className="map-rotate-handle" onPointerDown={onRotatePointerDown}>
        <RotateCw size={13} />
      </span>
    </span>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="info-tile">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function LegendItem({ status, label }: { status: TableStatus; label: string }) {
  return (
    <span className="legend-item">
      <i className={statusClass(status)} />
      {label}
    </span>
  );
}

function buildVisualTable(
  table: RestaurantTable,
  index: number,
  activeMap: FloorMap | null,
): VisualTable {
  const mapObject =
    activeMap?.objects?.find(
      (object) =>
        object.tableId === table.id &&
        (object.type == null || safeFloorObjectType(object.type) === "table"),
    ) ?? null;

  const tableObject =
    table.floorObjects?.find(
      (object) =>
        object.floorMapId === activeMap?.id &&
        (object.tableId === table.id || !object.tableId) &&
        (object.type == null || safeFloorObjectType(object.type) === "table"),
    ) ?? null;
  const legacyObject = recordArray(toRecord(activeMap?.data).objects).find(
    (object) => {
      if (safeFloorObjectType(object.type) !== "table") return false;
      if (stringFrom(object.tableId, "") === table.id) return true;

      const tableCode = canonicalFloorTableCode(table.code);
      return [object.tableCode, object.code, object.id].some(
        (candidate) => canonicalFloorTableCode(candidate) === tableCode,
      );
    },
  );
  const object =
    (mapObject as unknown as Record<string, unknown> | null) ??
    (tableObject as unknown as Record<string, unknown> | null) ??
    legacyObject ??
    null;
  const legacyTopLeft = Boolean(legacyObject && object === legacyObject);
  const metadata = toRecord(object?.metadata);
  const fallback = fallbackPosition(index);
  const width = numberFrom(object?.width, fallback.width);
  const height = numberFrom(object?.height, fallback.height);
  const rawX = numberFrom(object?.x, fallback.x);
  const rawY = numberFrom(object?.y, fallback.y);

  return {
    table,
    x: rawX + (legacyTopLeft ? width / 2 : 0),
    y: rawY + (legacyTopLeft ? height / 2 : 0),
    width,
    height,
    rotation: numberFrom(object?.rotation, 0),
    zIndex: numberFrom(object?.zIndex, index + 10),
    shape: stringFrom(
      metadata.shape,
      stringFrom(object?.shape, fallback.shape),
    ),
    locked: Boolean(object?.locked),
    metadata,
    hasRealObject: Boolean(object),
  };
}

function buildVisualObject(
  object: Record<string, unknown>,
  index: number,
  t: TFunction,
  legacyTopLeft = false,
): FloorObjectLayout {
  const type = safeFloorObjectType(object.type);
  const width = numberFrom(
    object.width,
    type === "wall" || type === "divider" ? 220 : 120,
  );
  const height = numberFrom(
    object.height,
    type === "wall" || type === "divider" ? 18 : 64,
  );
  const rawX = numberFrom(object.x, 180 + index * 24);
  const rawY = numberFrom(object.y, 180 + index * 24);

  return {
    id: stringFrom(object.id, `legacy-${type}-${index}`),
    type,
    label:
      stringFrom(object.label, "") ||
      objectTypeLabelOf(t, type) ||
      t("floor.common.objectFallback"),
    x: rawX + (legacyTopLeft ? width / 2 : 0),
    y: rawY + (legacyTopLeft ? height / 2 : 0),
    width,
    height,
    rotation: numberFrom(object.rotation, 0),
    zIndex: numberFrom(object.zIndex, index + 1),
    locked: Boolean(object.locked),
    metadata: toRecord(object.metadata),
  };
}

function tableLayoutToInput(
  item: VisualTable,
  index: number,
  t: TFunction,
): FloorMapLayoutObjectInput {
  return {
    tableId: item.table.id,
    type: "table",
    label:
      item.table.name ?? t("floor.common.table", { code: item.table.code }),
    x: roundNumber(item.x),
    y: roundNumber(item.y),
    width: roundNumber(item.width),
    height: roundNumber(item.height),
    rotation: roundNumber(item.rotation),
    zIndex: item.zIndex || index + 10,
    locked: item.locked,
    metadata: {
      ...item.metadata,
      shape: item.shape,
    },
  };
}

function floorObjectToInput(
  object: FloorObjectLayout,
  index: number,
  t: TFunction,
): FloorMapLayoutObjectInput {
  return {
    tableId: null,
    type: object.type,
    label:
      object.label ||
      objectTypeLabelOf(t, object.type) ||
      t("floor.common.objectFallback"),
    x: roundNumber(object.x),
    y: roundNumber(object.y),
    width: roundNumber(object.width),
    height: roundNumber(object.height),
    rotation: roundNumber(object.rotation),
    zIndex: object.zIndex || index + 1,
    locked: object.locked,
    metadata: object.metadata,
  };
}

function fallbackPosition(index: number) {
  const columns = 4;
  const col = index % columns;
  const row = Math.floor(index / columns);

  return {
    x: 112 + col * 124 + (row % 2) * 20,
    y: 118 + row * 106,
    width: 94,
    height: 76,
    shape: row % 2 === 0 ? "round" : "square",
  };
}

function defaultLayout(metadata: Record<string, unknown> = {}): TableLayout {
  return {
    x: 112,
    y: 118,
    width: 94,
    height: 76,
    rotation: 0,
    zIndex: 10,
    shape: "round",
    locked: false,
    metadata,
  };
}

function statusClass(status: TableStatus) {
  return `table-status-${status.toLowerCase().replaceAll("_", "-")}`;
}

function priorityFromRisk(
  level?: ReturnType<typeof tableRisk>["level"],
): FloorPriority {
  if (level === "critical" || level === "high") return "high";
  if (level === "attention") return "medium";
  return "low";
}

function priorityScore(priority: FloorPriority) {
  if (priority === "high") return 3;
  if (priority === "medium") return 2;
  return 1;
}

function getObjectAreaSignal(
  type: string,
  signals: FloorCockpitSnapshot["areaSignals"],
) {
  if (type === "kitchen") return signals.kitchen;
  if (type === "bar") return signals.bar;
  if (type === "cashier") return signals.cashier;
  if (type === "entrance" || type === "door") return signals.entrance;
  return null;
}

function areaObjectMetricLabel(
  key: FloorCockpitSnapshot["areaSignals"][keyof FloorCockpitSnapshot["areaSignals"]]["key"],
) {
  if (key === "cashier") return "cashier";
  if (key === "entrance") return "entrance";
  return "default";
}

function getMapTableMetric(
  table: RestaurantTable,
  operational: ReturnType<typeof getTableOperationalMeta>,
  t: TFunction,
) {
  if (
    table.status === "WAITING_PAYMENT" &&
    operational?.remainingCents &&
    operational.remainingCents > 0
  ) {
    return {
      kind: "money" as const,
      label: formatCompactMoney(operational.remainingCents),
    };
  }

  if (operational) {
    return {
      kind: "live" as const,
      people: operational.partySize,
      label: operational.elapsed,
    };
  }

  return {
    kind: "capacity" as const,
    label: t("floor.common.seats", { count: table.capacity }),
  };
}

function getTableOperationalMeta(table: RestaurantTable) {
  const session = table.sessions?.[0];
  if (!session) return null;

  const orders = session.orders ?? [];
  const tickets = orders.flatMap((order) => order.kitchenTickets ?? []);

  return {
    partySize: session.partySize ?? table.capacity,
    customerName: session.customer?.name ?? null,
    elapsed: formatShortElapsed(session.openedAt),
    orders: orders.filter((order) => order.status !== "DRAFT").length,
    preparing: tickets.filter((ticket) =>
      ["OPEN", "IN_PREPARATION"].includes(ticket.status),
    ).length,
    ready: tickets.filter((ticket) => ticket.status === "READY").length,
    billCents: session.bill?.totalCents ?? 0,
    remainingCents: Math.max(
      0,
      (session.bill?.totalCents ?? 0) - (session.bill?.paidCents ?? 0),
    ),
  };
}

function formatShortElapsed(value: string) {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - new Date(value).getTime()) / 60_000),
  );
  // "0 min" nao e uma duracao: e o relogio antes de comecar a contar. Abaixo
  // de um minuto a mesa diz "< 1 min", igual ao resto da operacao.
  if (minutes < 1) return i18n.t("ui.time.underMinute");
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}`;
}

function objectTypeClass(type: string) {
  return `object-type-${type.toLowerCase().replaceAll("_", "-")}`;
}

function formatMoney(cents: number) {
  return formatCurrency(cents);
}

function formatCompactMoney(cents: number) {
  return formatCurrency(cents);
}

function createDraftObjectId() {
  return `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function radiansToDegrees(value: number) {
  return (value * 180) / Math.PI;
}

function numberFrom(value: unknown, fallback: number) {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }

  return fallback;
}

function stringFrom(value: unknown, fallback: string) {
  return typeof value === "string" && value.length > 0 ? value : fallback;
}

function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function floorMapDataWithoutLegacyGeometry(value: unknown) {
  const preserved = { ...toRecord(value) };
  delete preserved.objects;
  delete preserved.fixedObjects;
  return preserved;
}

function recordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is Record<string, unknown> =>
          Boolean(entry) && typeof entry === "object" && !Array.isArray(entry),
      )
    : [];
}

function safeFloorObjectType(value: unknown) {
  const type = stringFrom(value, "object")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");

  return type || "object";
}

function canonicalFloorTableCode(value: unknown) {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^(table|mesa)[\s_-]*/, "")
    .replace(/[^a-z0-9]/g, "");

  return /^\d+$/.test(normalized) ? String(Number(normalized)) : normalized;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

/* ---- Pré-visualização operacional ---------------------------------------- */

const PREVIEW_STATES = [
  { status: "OCCUPIED", tone: "var(--ros-table-occupied)" },
  { status: "AVAILABLE", tone: "var(--ros-table-available)" },
  { status: "WAITING_SERVICE", tone: "var(--ros-table-service)" },
  { status: "OCCUPIED", tone: "var(--ros-table-occupied)" },
  { status: "WAITING_PAYMENT", tone: "var(--ros-table-payment)" },
  { status: "AVAILABLE", tone: "var(--ros-table-available)" },
  { status: "DIRTY", tone: "var(--ros-table-dirty)" },
] as const;

/**
 * "Visualizar em operação": renderiza a planta em edição com o MESMO motor
 * do mapa operacional (SalonLiveScene) e estados simulados determinísticos.
 * Zero dados reais — é uma prova visual do que o salão vai ver.
 */
function EditorOperationPreview({
  stageSize,
  visualTables,
  visualObjects,
  onClose,
}: {
  stageSize: { width: number; height: number };
  visualTables: ReadonlyArray<{
    table: RestaurantTable;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
    zIndex: number;
    shape: string;
  }>;
  visualObjects: ReadonlyArray<{
    id: string;
    type: string;
    label?: string | null;
    x: number;
    y: number;
    width: number;
    height: number;
    rotation: number;
  }>;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  const previewStateLabel = (status: string) => {
    switch (status) {
      case "OCCUPIED":
        return t("floor.editorShell.previewState.occupied", "Ocupada");
      case "WAITING_SERVICE":
        return t("floor.editorShell.previewState.waiting", "Aguardando");
      case "WAITING_PAYMENT":
        return t("floor.editorShell.previewState.payment", "Conta");
      case "DIRTY":
        return t("floor.editorShell.previewState.dirty", "Limpeza");
      default:
        return t("floor.editorShell.previewState.free", "Livre");
    }
  };

  const geometry = useMemo(
    () => ({
      width: stageSize.width,
      height: stageSize.height,
      areas: visualObjects
        .filter(
          (object) => normalizeFloorObjectType(object.type).type === "area",
        )
        .map((object) => ({
          id: object.id,
          label: object.label ?? "",
          x: object.x - object.width / 2,
          y: object.y - object.height / 2,
          width: object.width,
          height: object.height,
        })),
      tables: visualTables.map((item) => ({
        id: item.table.id,
        x: item.x,
        y: item.y,
        width: item.width,
        height: item.height,
        rotation: item.rotation,
        zIndex: item.zIndex,
        shape: (item.shape === "round" || item.shape === "square"
          ? item.shape
          : "rect") as "round" | "square" | "rect",
        persisted: true,
      })),
      objects: visualObjects
        .filter(
          (object) => normalizeFloorObjectType(object.type).type !== "area",
        )
        .map((object) => {
          const { type } = normalizeFloorObjectType(object.type);
          return {
            id: object.id,
            type,
            label: object.label ?? "",
            x: object.x - object.width / 2,
            y: object.y - object.height / 2,
            width: object.width,
            height: object.height,
            rotation: object.rotation,
            synthetic: false,
            signal: null,
          };
        }),
    }),
    [stageSize, visualTables, visualObjects],
  );

  const telemetry = useMemo(() => {
    const map = new Map<string, SalonTableTelemetry>();
    visualTables.forEach((item, index) => {
      const state = PREVIEW_STATES[index % PREVIEW_STATES.length];
      const occupied =
        state.status === "OCCUPIED" ||
        state.status === "WAITING_SERVICE" ||
        state.status === "WAITING_PAYMENT";
      map.set(item.table.id, {
        id: item.table.id,
        code: item.table.code,
        name:
          item.table.name ?? t("floor.common.table", { code: item.table.code }),
        areaName: "",
        statusKey: state.status.toLowerCase().replaceAll("_", "-"),
        stateKey:
          state.status === "AVAILABLE"
            ? "free"
            : state.status === "WAITING_SERVICE"
              ? "waiting"
              : state.status === "WAITING_PAYMENT"
                ? "payment"
                : state.status === "DIRTY"
                  ? "cleaning"
                  : "occupied",
        statusLabel: previewStateLabel(state.status),
        tone: state.tone,
        capacity: item.table.capacity,
        partySize: occupied ? Math.max(1, item.table.capacity - 1) : 0,
        elapsedLabel: occupied ? "23min" : "",
        billLabel: formatCurrency(occupied ? 14_800 : 0),
        detailLabel: occupied
          ? `23min · ${formatCurrency(14_800)}`
          : previewStateLabel(state.status),
        occupied,
        free: state.status === "AVAILABLE",
        attention:
          state.status === "WAITING_SERVICE" ||
          state.status === "WAITING_PAYMENT",
        riskLevel: "calm",
        riskScore: 0,
        heat: 0,
        predictionLabel: null,
        customerName: null,
        showTimer: true,
        showCustomer: false,
        ai: false,
        reserved: false,
      });
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visualTables, t]);

  return (
    <DialogSurface as="div" className="floor-editor-preview" role="dialog" aria-modal="true">
      <header className="floor-editor-preview-bar">
        <Eye size={16} aria-hidden="true" />
        <strong>
          {t(
            "floor.editorShell.previewHeading",
            "Pré-visualização operacional",
          )}
        </strong>
        <span>
          {t(
            "floor.editorShell.previewNote",
            "Estados simulados — nenhuma operação real.",
          )}
        </span>
        <button type="button" onClick={onClose}>
          <X size={15} aria-hidden="true" />
          {t("floor.editorShell.close", "Fechar")}
        </button>
      </header>
      <div className="floor-editor-preview-scene ros-floor-v2 ros-floor-v3">
        <SalonLiveScene
          geometry={geometry}
          telemetry={telemetry}
          pending={false}
          viewMode="operation"
          selectedTableId={null}
          movements={[]}
          cameraStorageIdentity="editor-operation-preview"
          dimmedTableIds={EMPTY_TABLE_ID_SET}
          onSelectTable={() => undefined}
          onOpenTable={() => undefined}
          onOpenMovementQueue={() => undefined}
        />
      </div>
    </DialogSurface>
  );
}

const EMPTY_TABLE_ID_SET: ReadonlySet<string> = new Set();

function roundNumber(value: number) {
  return Math.round(value * 1000) / 1000;
}
