import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useBranchSettingsContext } from "../../app/settings-context";
import { formatCurrency, formatTime } from "../../ui/formatters";
import {
  Armchair,
  Banknote,
  Bath,
  BellRing,
  CalendarClock,
  ChefHat,
  ChevronRight,
  Clock,
  Copy,
  DoorOpen,
  Edit3,
  Flame,
  Grip,
  Hand,
  Layers3,
  Leaf,
  Lock,
  LogIn,
  LogOut,
  Maximize2,
  Minimize2,
  MousePointer2,
  PanelTop,
  Plus,
  Radar,
  Receipt,
  RotateCcw,
  RotateCw,
  Save,
  ScanLine,
  Search,
  SlidersHorizontal,
  Sofa,
  Soup,
  Sparkles,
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
  type FormEvent,
  type PointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  ApiError,
  api,
  type FloorMap,
  type FloorMapLayoutObjectInput,
  type FloorObject,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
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
import "../../features/floor/editor-v2.css";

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

function statusHintOf(t: TFunction, status: TableStatus) {
  return t(`floor.canvas.statusHint.${statusKeys[status]}`);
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

const objectPresets: Array<{
  type: string;
  width: number;
  height: number;
}> = [
  { type: "wall", width: 220, height: 18 },
  { type: "divider", width: 180, height: 14 },
  { type: "door", width: 72, height: 18 },
  { type: "window", width: 120, height: 16 },
  { type: "bar", width: 180, height: 72 },
  { type: "kitchen", width: 190, height: 90 },
  { type: "cashier", width: 96, height: 72 },
  { type: "bathroom", width: 112, height: 76 },
  { type: "plant", width: 54, height: 54 },
  { type: "sofa", width: 150, height: 62 },
  { type: "area", width: 260, height: 150 },
  { type: "text", width: 140, height: 42 },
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
  onChangeStatus,
  onRefresh,
  canEdit = false,
  onEditorModeChange,
  defaultEditorMode = false,
}: FloorMapCanvasProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const pointerRef = useRef<PointerDraft | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const { settings: branchSettings } = useBranchSettingsContext();

  const [editorMode, setEditorMode] = useState(defaultEditorMode);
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

  const activeMapQuery = useQuery({
    queryKey: ["floor-map", "active"],
    queryFn: () => api.activeFloorMap(token as string),
    enabled: Boolean(token),
    retry: false,
  });

  const activeMap = activeMapQuery.data ?? null;

  const showReservationBadges =
    branchSettings?.showReservationBadgesOnMap ?? true;
  const reservationsQuery = useQuery({
    queryKey: ["floor-reservations"],
    queryFn: () => api.reservations(token as string, { status: "CONFIRMED" }),
    enabled: Boolean(token) && showReservationBadges,
    staleTime: 60_000,
  });

  // Mesas com reserva confirmada comecando entre -15min e +2h (badge no mapa).
  const reservedTableIds = useMemo(() => {
    const ids = new Set<string>();
    if (!showReservationBadges) return ids;
    const now = Date.now();
    for (const r of reservationsQuery.data ?? []) {
      if (!r.tableId || r.status !== "CONFIRMED") continue;
      const startsAt = new Date(r.startsAt).getTime();
      if (startsAt >= now - 15 * 60_000 && startsAt <= now + 120 * 60_000) {
        ids.add(r.tableId);
      }
    }
    return ids;
  }, [reservationsQuery.data, showReservationBadges]);

  const baseVisualTables = useMemo(() => {
    return tables
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code))
      .map((table, index) => buildVisualTable(table, index, activeMap));
  }, [tables, activeMap]);

  const baseFloorObjects = useMemo(() => {
    return (activeMap?.objects ?? [])
      .filter(
        (object) => !object.tableId && (object.type ?? "object") !== "table",
      )
      .map((object, index) => buildVisualObject(object, index, t));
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
      };
    });

    setDraftLayouts(next);
    setSelectedObjectId(null);
    setDirty(false);
    setMessage(null);
  }, [activeMap?.id, activeMap?.version, tables.length]);

  useEffect(() => {
    const next: Record<string, FloorObjectLayout> = {};

    baseFloorObjects.forEach((object) => {
      next[object.id] = object;
    });

    setDraftObjects(next);
  }, [baseFloorObjects]);

  useEffect(() => {
    setNewTableDraft(createEmptyNewTableDraft(tables.length, t));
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
  }, [selectedTable?.id]);

  const stageSize = useMemo(() => {
    const bounds = [...visualTables, ...visualObjects].map((item) => ({
      left: item.x - item.width / 2,
      right: item.x + item.width / 2,
      top: item.y - item.height / 2,
      bottom: item.y + item.height / 2,
    }));

    const maxX = bounds.length
      ? Math.max(...bounds.map((item) => item.right))
      : 0;
    const maxY = bounds.length
      ? Math.max(...bounds.map((item) => item.bottom))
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

    if (bounds.length === 0) {
      return {
        width: numberFrom(activeMap?.data?.width, EMPTY_STAGE_WIDTH),
        height: numberFrom(activeMap?.data?.height, EMPTY_STAGE_HEIGHT),
      };
    }

    return { width: contentWidth, height: contentHeight };
  }, [activeMap?.data, editorMode, visualObjects, visualTables]);

  const viewportHeight = useMemo(() => {
    const minHeight = editorMode ? 420 : 360;
    const maxHeight = editorMode ? 600 : 520;
    const preferredHeight = stageSize.height * zoom;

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

  const fitZoom = useMemo(() => {
    if (viewportSize.width === 0 || viewportSize.height === 0) return 1;

    const horizontal = (viewportSize.width - 40) / stageSize.width;
    const vertical = (viewportSize.height - 40) / stageSize.height;

    return roundNumber(clamp(Math.min(horizontal, vertical), 0.34, 1.45));
  }, [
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
    if (activeMap) return activeMap;

    if (!token) {
      throw new Error(t("floor.canvas.messages.tokenMissing"));
    }

    return api.createFloorMap(token, {
      name: t("floor.canvas.newMapName"),
      isActive: true,
      data: {
        version: 1,
        width: EMPTY_STAGE_WIDTH,
        height: EMPTY_STAGE_HEIGHT,
        theme: "clean-operational",
      },
    });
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

  async function handleCreateTable(event: FormEvent) {
    event.preventDefault();

    if (!token) {
      setMessage(t("floor.canvas.messages.tokenMissing"));
      return;
    }

    if (!newTableDraft.code.trim()) {
      setMessage(t("floor.canvas.messages.codeRequired"));
      return;
    }

    const duplicate = tables.some(
      (table) =>
        table.code.trim().toLowerCase() ===
        newTableDraft.code.trim().toLowerCase(),
    );

    if (duplicate) {
      setMessage(t("floor.canvas.messages.duplicateCode"));
      return;
    }

    setSaving(true);
    setMessage(null);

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

      const createdLayout: TableLayout = {
        x: snap(newTableDraft.x),
        y: snap(newTableDraft.y),
        width: Math.max(64, newTableDraft.width),
        height: Math.max(56, newTableDraft.height),
        rotation: 0,
        zIndex: tables.length + 20,
        shape: newTableDraft.shape,
        locked: false,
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

      await api.saveFloorMapLayout(token, map.id, {
        expectedVersion: Number(map.version),
        objects: [...floorObjects, ...tableObjects],
        data: {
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
          objectsCount: floorObjects.length + tableObjects.length,
        },
      });

      setDraftLayouts((current) => ({
        ...current,
        [table.id]: createdLayout,
      }));

      setShowCreateForm(false);
      setSelectedObjectId(null);
      setDirty(false);
      onSelectTable(table.id);

      await refreshMap();

      setMessage(t("floor.canvas.messages.tableCreated"));
    } catch (err) {
      if (await recoverFromLayoutConflict(err)) return;
      setMessage(
        err instanceof Error
          ? err.message
          : t("floor.canvas.messages.createError"),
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
        err instanceof Error
          ? err.message
          : t("floor.canvas.messages.updateError"),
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

    const confirmed = window.confirm(
      t("floor.canvas.messages.confirmDelete", {
        table:
          selectedTable.name ??
          t("floor.common.table", { code: selectedTable.code }),
      }),
    );

    if (!confirmed) return;

    setSaving(true);
    setMessage(null);

    try {
      await api.deleteTable(token, selectedTable.id);
      await refreshMap();
      setMessage(t("floor.canvas.messages.tableDeleted"));
    } catch (err) {
      setMessage(
        err instanceof Error
          ? err.message
          : t("floor.canvas.messages.deleteError"),
      );
    } finally {
      setSaving(false);
    }
  }

  function handleRearrange() {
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

      await api.saveFloorMapLayout(token, map.id, {
        expectedVersion: Number(map.version),
        objects: [...floorObjects, ...tableObjects],
        data: {
          version: Number(map.version) + 1,
          width: stageSize.width,
          height: stageSize.height,
          theme: "clean-operational",
          objectsCount: floorObjects.length + tableObjects.length,
        },
      });

      setEditorMode(false);
      setSelectedObjectId(null);
      setDirty(false);
      await refreshMap();
      setMessage(t("floor.canvas.messages.layoutSaved"));
    } catch (err) {
      if (await recoverFromLayoutConflict(err)) return;
      setMessage(
        err instanceof Error
          ? err.message
          : t("floor.canvas.messages.saveError"),
      );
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
    setMessage(null);
  }

  function updateSelectedLayout(patch: Partial<TableLayout>) {
    if (!selectedTableId || selectedObjectId) return;

    setDraftLayouts((current) => ({
      ...current,
      [selectedTableId]: {
        ...(current[selectedTableId] ?? defaultLayout()),
        ...patch,
      },
    }));

    setDirty(true);
  }

  function updateSelectedObject(patch: Partial<FloorObjectLayout>) {
    if (!selectedObjectId) return;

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

  function handleAddObject(type: string) {
    const preset =
      objectPresets.find((item) => item.type === type) ?? objectPresets[0];
    const center = getViewportCenter();
    const id = createDraftObjectId();
    const maxZIndex = Math.max(
      20,
      ...visualTables.map((item) => item.zIndex),
      ...visualObjects.map((item) => item.zIndex),
    );

    setDraftObjects((current) => ({
      ...current,
      [id]: {
        id,
        type: preset.type,
        label:
          objectTypeLabelOf(t, preset.type) ?? t("floor.common.objectFallback"),
        x: snap(center.x),
        y: snap(center.y),
        width: preset.width,
        height: preset.height,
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

  function handleDuplicateSelectedObject() {
    if (!selectedObject) return;

    const id = createDraftObjectId();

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

    setDraftObjects((current) => {
      const next = { ...current };
      delete next[selectedObjectId];

      return next;
    });

    setSelectedObjectId(null);
    setDirty(true);
    setMessage(t("floor.canvas.messages.objectRemoved"));
  }

  function zoomBy(delta: number) {
    setAutoFit(false);
    setZoom((current) => roundNumber(clamp(current + delta, 0.34, 1.6)));
  }

  function fitStageToViewport() {
    setAutoFit(true);
    setZoom(fitZoom);
    viewportRef.current?.scrollTo({ left: 0, top: 0, behavior: "smooth" });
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
        const previous = current[targetId] ?? defaultLayout();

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

  const mapUnavailable = activeMapQuery.isError && !activeMap;

  return (
    <div
      className={[
        "floor-map-shell floor-editor-v2",
        editorMode ? "is-editor" : "is-command",
        !editorMode ? `view-${viewMode}` : "",
      ].join(" ")}
      aria-busy={saving || activeMapQuery.isLoading}
    >
      <div className="floor-map-toolbar">
        <div>
          <strong>{t("floor.canvas.toolbar.title")}</strong>
          <span>
            {t("floor.canvas.toolbar.tables", { count: tables.length })} ·{" "}
            {t("floor.canvas.toolbar.areas", { count: areaCount || 1 })} ·{" "}
            {editorMode
              ? t("floor.canvas.toolbar.modeEdit")
              : t("floor.canvas.toolbar.modeLive")}
          </span>
        </div>

        {!editorMode && (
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
        )}

        {!editorMode && viewMode === "heatmap" && (
          <div
            className="gmap-heat-filter"
            role="group"
            aria-label={t("floor.canvas.toolbar.heatAria")}
            title={heatModeHint[heatMode]}
          >
            {(
              ["consumo", "permanencia", "atraso", "movimento"] as HeatMode[]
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

          {!editorMode && (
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
          )}

          {!editorMode && canEdit && (
            <button
              className="map-action-button is-primary"
              onClick={() => setEditorMode(true)}
              disabled={saving}
            >
              <Edit3 size={15} />
              {t("floor.canvas.toolbar.editMap")}
            </button>
          )}

          {editorMode && (
            <>
              <button
                className="map-action-button"
                onClick={() => setShowCreateForm((current) => !current)}
                disabled={saving}
              >
                <Plus size={15} />
                {t("floor.canvas.toolbar.newTable")}
              </button>

              <button
                className="map-action-button"
                onClick={handleRearrange}
                disabled={saving}
              >
                <Undo2 size={15} />
                {t("floor.canvas.toolbar.rearrange")}
              </button>

              <button
                className="map-action-button"
                onClick={cancelEditing}
                disabled={saving}
              >
                <X size={15} />
                {t("floor.canvas.toolbar.cancel")}
              </button>

              <button
                className="map-action-button is-primary"
                onClick={() => void handleSaveLayout()}
                disabled={saving || !dirty}
              >
                <Save size={15} />
                {saving
                  ? t("floor.canvas.toolbar.saving")
                  : t("floor.canvas.toolbar.saveLayout")}
              </button>
            </>
          )}
        </div>
      </div>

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

      {mapUnavailable && (
        <div className="floor-map-warning" role="alert">
          <div>
            <strong>{t("floor.canvas.warning.title")}</strong>
            <span>{t("floor.canvas.warning.body")}</span>
          </div>
          <button
            onClick={() => {
              void ensureActiveMap().then(refreshMap);
            }}
            disabled={saving}
          >
            {t("floor.canvas.warning.cta")}
          </button>
        </div>
      )}

      {editorMode && (
        <div className="floor-edit-hint">
          <Grip size={16} />
          <span>{t("floor.canvas.hint.drag")}</span>
          <div
            className="floor-tool-toggle"
            role="toolbar"
            aria-label={t("floor.canvas.hint.toolAria")}
          >
            <button
              className={editorTool === "select" ? "is-active" : ""}
              aria-pressed={editorTool === "select"}
              onClick={() => setEditorTool("select")}
              title={t("floor.canvas.hint.selectTitle")}
              type="button"
            >
              <MousePointer2 size={15} />
            </button>
            <button
              className={editorTool === "pan" ? "is-active" : ""}
              aria-pressed={editorTool === "pan"}
              onClick={() => setEditorTool("pan")}
              title={t("floor.canvas.hint.panTitle")}
              type="button"
            >
              <Hand size={15} />
            </button>
          </div>
          <label>
            <input
              type="checkbox"
              checked={snapToGrid}
              onChange={(event) => setSnapToGrid(event.target.checked)}
            />
            {t("floor.canvas.hint.snap")}
          </label>
          <input
            type="number"
            min={4}
            max={80}
            aria-label={t("floor.canvas.hint.gridSizeAria")}
            value={gridSize}
            onChange={(event) => setGridSize(Number(event.target.value))}
          />
          <div
            className="floor-zoom-controls"
            role="toolbar"
            aria-label={t("floor.canvas.hint.zoomAria")}
          >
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
        </div>
      )}

      {editorMode && (
        <div
          className="floor-object-palette"
          role="toolbar"
          aria-label={t("floor.canvas.palette.aria")}
        >
          <span className="panel-kicker">
            {t("floor.canvas.palette.kicker")}
          </span>
          <div>
            {objectPresets.map((preset) => (
              <button
                key={preset.type}
                type="button"
                onClick={() => handleAddObject(preset.type)}
                disabled={saving}
              >
                <Plus size={14} />
                {objectTypeLabelOf(t, preset.type) ??
                  t("floor.common.objectFallback")}
              </button>
            ))}
          </div>
        </div>
      )}

      {editorMode && showCreateForm && (
        <form className="floor-create-card" onSubmit={handleCreateTable}>
          <div>
            <span className="panel-kicker">
              {t("floor.canvas.create.kicker")}
            </span>
            <strong>{t("floor.canvas.create.title")}</strong>
          </div>

          <label>
            {t("floor.canvas.create.code")}
            <input
              value={newTableDraft.code}
              onChange={(event) =>
                setNewTableDraft((current) => ({
                  ...current,
                  code: event.target.value,
                }))
              }
            />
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

          <button type="submit" disabled={saving}>
            <Plus size={16} />
            {t("floor.canvas.create.submit")}
          </button>
        </form>
      )}

      <div
        className={[
          editorMode ? "floor-map-layout" : "floor-map-layout is-command",
          !editorMode && intelCollapsed ? "is-intel-collapsed" : "",
        ].join(" ")}
        style={
          {
            "--floor-viewport-height": `${viewportHeight}px`,
          } as CSSProperties
        }
      >
        <div
          className={[
            "floor-map-viewport",
            editorMode ? "" : "is-command",
            editorTool === "pan" ? "is-pan-tool" : "",
          ].join(" ")}
          ref={viewportRef}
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
                const areaSignal = getObjectAreaSignal(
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

                    {object.type === "kitchen" && (
                      <span className="gmap-steam" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                    )}

                    {object.type === "bar" && (
                      <span className="gmap-shine" aria-hidden="true" />
                    )}

                    {(object.type === "entrance" || object.type === "door") && (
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
                const operational = getTableOperationalMeta(item.table);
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
                const intel = riskById.get(item.table.id);
                const needsAttention = Boolean(
                  intel && intel.risk.level !== "calm",
                );
                const cockpitAction = actionByTableId.get(item.table.id);
                const priority =
                  cockpitAction?.priority ??
                  priorityFromRisk(intel?.risk.level);
                const tableLabel = t("floor.common.table", {
                  code: item.table.code,
                });
                const mapMetric = getMapTableMetric(item.table, operational, t);

                return (
                  <button
                    key={item.table.id}
                    type="button"
                    className={[
                      "gmap-table",
                      `shape-${item.shape}`,
                      statusClass(status),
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
                    <span className="gmap-halo" aria-hidden="true" />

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
                      <small>{shortStatusLabelOf(t, status)}</small>
                      {(branchSettings?.showCustomerNameOnOccupiedTable ??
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

                    {status === "BLOCKED" && (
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
                      <span className="gmap-beacon is-dirty" aria-hidden="true">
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
                      (operational.ready > 0 || operational.preparing > 0) && (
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
            className="floor-inspector"
            aria-label={t("floor.canvas.inspector.aria")}
          >
            {editorMode && selectedObject ? (
              <div className="selected-table-panel floor-object-inspector">
                <div className="selected-status-orb is-object">
                  <Layers3 size={24} />
                </div>

                <div>
                  <span className="panel-kicker">
                    {t("floor.canvas.inspector.objectKicker")}
                  </span>
                  <h3>{selectedObject.label}</h3>
                  <p>
                    {objectTypeLabelOf(t, selectedObject.type) ??
                      t("floor.objectType.salonObject")}
                  </p>
                </div>

                <div className="selected-table-grid">
                  <InfoTile
                    label={t("floor.canvas.inspector.type")}
                    value={
                      objectTypeLabelOf(t, selectedObject.type) ??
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

                    <label>
                      <span>{t("floor.canvas.inspector.type")}</span>
                      <select
                        value={selectedObject.type}
                        onChange={(event) =>
                          updateSelectedObject({
                            type: event.target.value,
                            label:
                              objectTypeLabelOf(t, event.target.value) ??
                              selectedObject.label,
                          })
                        }
                      >
                        {Object.keys(objectTypeKeys).map((value) => (
                          <option key={value} value={value}>
                            {objectTypeLabelOf(t, value)}
                          </option>
                        ))}
                      </select>
                    </label>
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
                              numberFrom(event.target.value, selectedObject.x),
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
                              numberFrom(event.target.value, selectedObject.y),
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
                        updateSelectedObject({ locked: !selectedObject.locked })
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
                <div
                  className={`selected-status-orb ${statusClass(selectedTable.status)}`}
                >
                  <Armchair size={24} />
                </div>

                <div>
                  <span className="panel-kicker">
                    {editorMode
                      ? t("floor.canvas.inspector.tableEditorKicker")
                      : t("floor.canvas.inspector.tableSelectedKicker")}
                  </span>
                  <h3>
                    {selectedTable.name ??
                      t("floor.common.table", { code: selectedTable.code })}
                  </h3>
                  <p>{statusHintOf(t, selectedTable.status)}</p>
                </div>

                <div className="selected-table-grid">
                  <InfoTile
                    label={t("floor.canvas.inspector.code")}
                    value={selectedTable.code}
                  />
                  <InfoTile
                    label={t("floor.canvas.inspector.status")}
                    value={statusLabelOf(t, selectedTable.status)}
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
                </div>

                {editorMode && selectedVisualTable && (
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
                      <strong>{t("floor.canvas.inspector.deleteTable")}</strong>
                      <span>{t("floor.canvas.inspector.deleteTableHint")}</span>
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

                {!editorMode && selectedTable.sessions?.[0] && (
                  <div className="session-mini-card">
                    <Users size={18} />
                    <div>
                      <strong>{t("floor.canvas.inspector.sessionOpen")}</strong>
                      <span>
                        {t("floor.common.people", {
                          count:
                            selectedTable.sessions[0].partySize ??
                            selectedTable.capacity,
                        })}{" "}
                        · {formatTime(selectedTable.sessions[0].openedAt)}
                      </span>
                    </div>
                  </div>
                )}

                {!editorMode && (
                  <SelectedActions
                    table={selectedTable}
                    onChangeStatus={onChangeStatus}
                  />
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

      <div className="floor-map-legend">
        <LegendItem status="AVAILABLE" label={t("floor.legend.available")} />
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

      {message && (
        <div className="operation-message" role="status">
          {message}
        </div>
      )}
    </div>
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

function SelectedActions({
  table,
  onChangeStatus,
}: {
  table: RestaurantTable;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const currentSession = table.sessions?.[0] ?? null;
  const hasOpenSession = Boolean(table.currentSessionId || currentSession);

  const canBlock = !hasOpenSession && table.status !== "BLOCKED";
  const canRelease = !hasOpenSession && table.status === "BLOCKED";
  const canClean = !hasOpenSession && table.status === "DIRTY";
  const canCallService = !hasOpenSession && table.status === "AVAILABLE";

  return (
    <div className="selected-actions">
      {hasOpenSession && (
        <div className="operational-hint">
          {t("floor.canvas.actions.openSessionHint")}
        </div>
      )}

      {canBlock && (
        <button onClick={() => void onChangeStatus(table, "BLOCKED")}>
          {t("floor.canvas.actions.block")}
        </button>
      )}

      {canRelease && (
        <button onClick={() => void onChangeStatus(table, "AVAILABLE")}>
          {t("floor.canvas.actions.release")}
        </button>
      )}

      {canClean && (
        <button onClick={() => void onChangeStatus(table, "AVAILABLE")}>
          {t("floor.canvas.actions.clean")}
        </button>
      )}

      {canCallService && (
        <button onClick={() => void onChangeStatus(table, "WAITING_SERVICE")}>
          {t("floor.canvas.actions.callService")}
        </button>
      )}
    </div>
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
        object.tableId === table.id && (object.type ?? "table") === "table",
    ) ?? null;

  const tableObject = table.floorObjects?.[0] ?? null;
  const object = mapObject ?? tableObject;
  const metadata = toRecord(object?.metadata);
  const fallback = fallbackPosition(index);

  return {
    table,
    x: numberFrom(object?.x, fallback.x),
    y: numberFrom(object?.y, fallback.y),
    width: numberFrom(object?.width, fallback.width),
    height: numberFrom(object?.height, fallback.height),
    rotation: numberFrom(object?.rotation, 0),
    zIndex: numberFrom(object?.zIndex, index + 10),
    shape: stringFrom(metadata.shape, fallback.shape),
    locked: Boolean(object?.locked),
    hasRealObject: Boolean(object),
  };
}

function buildVisualObject(
  object: FloorObject,
  index: number,
  t: TFunction,
): FloorObjectLayout {
  const type = object.type ?? "object";

  return {
    id: object.id,
    type,
    label:
      object.label ??
      objectTypeLabelOf(t, type) ??
      t("floor.common.objectFallback"),
    x: numberFrom(object.x, 180 + index * 24),
    y: numberFrom(object.y, 180 + index * 24),
    width: numberFrom(object.width, 120),
    height: numberFrom(object.height, 64),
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

function defaultLayout(): TableLayout {
  return {
    x: 112,
    y: 118,
    width: 94,
    height: 76,
    rotation: 0,
    zIndex: 10,
    shape: "round",
    locked: false,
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
  return formatCurrency(cents, undefined, { maximumFractionDigits: 0 });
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

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function roundNumber(value: number) {
  return Math.round(value * 1000) / 1000;
}
