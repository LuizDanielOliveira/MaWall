/* -------------------------------------------------------------------------- */
/* Salão vivo — planta espacial operacional do restaurante.                    */
/* Usa coordenadas persistidas do FloorMap e projeta somente posições ausentes, */
/* mantendo zonas, objetos, estações e inteligência sobre a operação real.      */
/* Mesas/sessões/pedidos/conta continuam vindo dos contratos operacionais.      */
/* -------------------------------------------------------------------------- */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Armchair,
  ArrowRight,
  Banknote,
  Bath,
  BrainCircuit,
  CalendarClock,
  Check,
  ChefHat,
  Clock,
  DoorOpen,
  Edit3,
  Flame,
  Leaf,
  List,
  LogIn,
  Map as MapIcon,
  Maximize2,
  PanelTop,
  Plus,
  Radar,
  RotateCcw,
  ScanLine,
  Sofa,
  Users,
  Wine,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  api,
  type AiVerdict,
  type FloorMap,
  type FloorObject,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
import { usePermissions } from "../../auth/permissions";
import {
  buildFloorCockpit,
  buildSalonInsights,
  expectedStayFromProfile,
  salonKpis,
  tableHeatBy,
  heatModeLabel,
  tableMeta,
  tableRisk,
  tableTurnPrediction,
  EXPECTED_STAY_MIN,
  type FloorCockpitAction,
  type FloorPriority,
  type HeatMode,
  type TableMeta,
} from "../../lib/floor-intel";
import { formatCurrency, formatElapsed } from "../../ui/formatters";
import { useBranchSettingsContext } from "../../app/settings-context";
import { useRealtime } from "../../realtime/RealtimeProvider";
import { salonActivityColor, useSalonActivity } from "./salon-activity";
import "./salon.css";
import "../../features/floor/floor-v2.css";

type SalonViewMode = "operation" | "xray" | "heatmap";
type SalonSurfaceMode = "spatial" | "list";

const SALON_VIEW_MODES: readonly SalonViewMode[] = [
  "operation",
  "xray",
  "heatmap",
];
const SALON_HEAT_MODES: readonly HeatMode[] = [
  "consumo",
  "permanencia",
  "atraso",
  "movimento",
];

function nextRovingIndex(
  key: string,
  currentIndex: number,
  itemCount: number,
): number | null {
  if (key === "ArrowRight" || key === "ArrowDown") {
    return (currentIndex + 1) % itemCount;
  }
  if (key === "ArrowLeft" || key === "ArrowUp") {
    return (currentIndex - 1 + itemCount) % itemCount;
  }
  if (key === "Home") return 0;
  if (key === "End") return itemCount - 1;
  return null;
}

type SalonViewProps = {
  token: string | null;
  tables: RestaurantTable[];
  canEdit: boolean;
  /** `ai.decisionId` presente = abertura veio de uma recomendação do cérebro. */
  onOpenTable: (tableId: string, ai?: { decisionId: string }) => void;
  onEditMap: () => void;
};

/** Item do hero: recomendação do cérebro (briefing) ou insight local (fallback). */
type HeroItem = {
  id: string;
  text: string;
  cta: string | null;
  tableId: string | null;
  severity: "info" | "warning" | "critical";
  fromAi: boolean;
};

function extractTableRef(evidenceRefs: string[]): string | null {
  const ref = evidenceRefs.find((item) => item.startsWith("table:"));
  return ref ? ref.slice("table:".length) : null;
}

const statusLabel: Record<TableStatus, string> = {
  AVAILABLE: "Livre",
  OCCUPIED: "Ocupada",
  WAITING_SERVICE: "Chamando",
  ORDER_IN_PROGRESS: "Em preparo",
  WAITING_PAYMENT: "Pagamento",
  DIRTY: "Suja",
  BLOCKED: "Bloqueada",
};

const statusToneVar: Record<TableStatus, string> = {
  AVAILABLE: "var(--st-available)",
  OCCUPIED: "var(--st-occupied)",
  WAITING_SERVICE: "var(--st-service)",
  ORDER_IN_PROGRESS: "var(--st-progress)",
  WAITING_PAYMENT: "var(--st-payment)",
  DIRTY: "var(--st-dirty)",
  BLOCKED: "var(--st-blocked)",
};

const priorityDotColor: Record<FloorPriority, string> = {
  high: "var(--danger)",
  medium: "var(--warning)",
  low: "var(--muted)",
};

const INSIGHT_ROTATION_MS = 4800;
// The fit command must be able to show the complete 900px minimum plan inside
// a narrow phone viewport. Detail is progressively hidden by `zoomTier`, so a
// smaller overview scale remains legible without cropping the first columns.
const MIN_MAP_ZOOM = 0.25;
const MAX_MAP_ZOOM = 1.4;
const MAP_ZOOM_STEP = 0.1;

function clampMapZoom(value: number) {
  return Math.min(MAX_MAP_ZOOM, Math.max(MIN_MAP_ZOOM, value));
}

type SalonSpatialTable = {
  table: RestaurantTable;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  shape: "round" | "square" | "rect";
  persisted: boolean;
};

type SalonSpatialObject = {
  id: string;
  type: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  zIndex: number;
  metadata: Record<string, unknown>;
  synthetic: boolean;
};

type SalonSpatialArea = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

type SalonSpatialPlan = {
  width: number;
  height: number;
  tables: SalonSpatialTable[];
  objects: SalonSpatialObject[];
  areas: SalonSpatialArea[];
  persistedTableCount: number;
  projectedTableCount: number;
};

const spatialObjectLabels: Record<string, string> = {
  wall: "Parede",
  divider: "Divisória",
  door: "Porta",
  window: "Janela",
  bar: "Bar",
  kitchen: "Cozinha",
  cashier: "Caixa",
  bathroom: "Banheiro",
  plant: "Planta",
  sofa: "Sofá",
  area: "Área",
  text: "Identificação",
  entrance: "Entrada",
  exit: "Saída",
};

const spatialObjectIcons: Record<string, LucideIcon> = {
  bar: Wine,
  kitchen: ChefHat,
  cashier: Banknote,
  bathroom: Bath,
  entrance: DoorOpen,
  door: DoorOpen,
  exit: LogIn,
  window: PanelTop,
  plant: Leaf,
  sofa: Sofa,
  wall: PanelTop,
  divider: PanelTop,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function recordArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function finiteNumber(value: unknown, fallback: number) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function boundedNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
) {
  return Math.min(max, Math.max(min, finiteNumber(value, fallback)));
}

function recordString(value: unknown, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function canonicalTableCode(value: unknown) {
  const normalized = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^(table|mesa)[\s_-]*/, "")
    .replace(/[^a-z0-9]/g, "");

  return /^\d+$/.test(normalized) ? String(Number(normalized)) : normalized;
}

function safeSpatialType(value: unknown) {
  const type = recordString(value, "object")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  return type || "object";
}

function floorObjectRecord(object: FloorObject): Record<string, unknown> {
  return object as unknown as Record<string, unknown>;
}

function tableSourceFor(
  table: RestaurantTable,
  activeMap: FloorMap | null,
  legacyTables: Record<string, unknown>[],
) {
  const mapObject = activeMap?.objects?.find(
    (object) =>
      object.tableId === table.id &&
      (object.type == null || safeSpatialType(object.type) === "table"),
  );
  if (mapObject)
    return { source: floorObjectRecord(mapObject), legacyTopLeft: false };

  const tableObject = table.floorObjects?.find(
    (object) =>
      (object.tableId === table.id || !object.tableId) &&
      (object.type == null || safeSpatialType(object.type) === "table"),
  );
  if (tableObject)
    return { source: floorObjectRecord(tableObject), legacyTopLeft: false };

  const wantedCode = canonicalTableCode(table.code);
  const legacyObject = legacyTables.find((object) => {
    const objectType = safeSpatialType(object.type);
    if (objectType !== "table") return false;
    if (recordString(object.tableId) === table.id) return true;

    return [object.tableCode, object.code, object.id].some(
      (candidate) => canonicalTableCode(candidate) === wantedCode,
    );
  });

  return legacyObject
    ? { source: legacyObject, legacyTopLeft: true }
    : { source: null, legacyTopLeft: false };
}

function normalizeSpatialObject(
  source: Record<string, unknown>,
  index: number,
  legacyTopLeft: boolean,
): SalonSpatialObject | null {
  const type = safeSpatialType(source.type);
  if (type === "table") return null;

  const metadata = isRecord(source.metadata) ? source.metadata : {};
  const width = boundedNumber(
    source.width,
    type === "wall" || type === "divider" ? 220 : 130,
    12,
    720,
  );
  const height = boundedNumber(
    source.height,
    type === "wall" || type === "divider" ? 18 : 64,
    12,
    480,
  );
  const rawX = boundedNumber(source.x, 120 + index * 24, 0, 6_000);
  const rawY = boundedNumber(source.y, 100 + index * 24, 0, 6_000);
  const label = recordString(
    source.label,
    spatialObjectLabels[type] ?? "Objeto do salão",
  );

  return {
    id: recordString(source.id, `layout-object-${type}-${index}`),
    type,
    label,
    x: rawX + (legacyTopLeft ? width / 2 : 0),
    y: rawY + (legacyTopLeft ? height / 2 : 0),
    width,
    height,
    rotation: boundedNumber(source.rotation, 0, -360, 360),
    zIndex: Math.round(boundedNumber(source.zIndex, index + 2, 0, 500)),
    metadata,
    synthetic: false,
  };
}

function buildSalonSpatialPlan(
  tables: RestaurantTable[],
  activeMap: FloorMap | null,
): SalonSpatialPlan {
  const mapData = isRecord(activeMap?.data) ? activeMap.data : {};
  const legacyObjects = recordArray(mapData.objects);
  const legacyFixedObjects = recordArray(mapData.fixedObjects);
  const columnCount = Math.max(
    3,
    Math.min(6, Math.ceil(Math.sqrt(Math.max(tables.length, 1) * 1.45))),
  );
  const rowCount = Math.max(1, Math.ceil(tables.length / columnCount));
  const dataWidth = boundedNumber(mapData.width, 0, 0, 6_000);
  const dataHeight = boundedNumber(mapData.height, 0, 0, 6_000);
  const initialWidth = Math.max(900, dataWidth, columnCount * 154 + 190);
  const initialHeight = Math.max(620, dataHeight, rowCount * 128 + 270);
  const horizontalStep =
    columnCount > 1 ? (initialWidth - 250) / (columnCount - 1) : 0;

  const spatialTables = tables.map<SalonSpatialTable>((table, index) => {
    const { source, legacyTopLeft } = tableSourceFor(
      table,
      activeMap,
      legacyObjects,
    );
    const metadata = source && isRecord(source.metadata) ? source.metadata : {};
    const fallbackWidth = index % 5 === 4 ? 112 : 94;
    const fallbackHeight = index % 5 === 4 ? 74 : 86;
    const width = boundedNumber(source?.width, fallbackWidth, 64, 240);
    const height = boundedNumber(source?.height, fallbackHeight, 58, 190);
    const fallbackX = 125 + (index % columnCount) * horizontalStep;
    const fallbackY = 178 + Math.floor(index / columnCount) * 128;
    const rawX = boundedNumber(source?.x, fallbackX, 0, 6_000);
    const rawY = boundedNumber(source?.y, fallbackY, 0, 6_000);
    const sourceShape = recordString(
      metadata.shape,
      recordString(source?.shape),
    );
    const shape: SalonSpatialTable["shape"] =
      sourceShape === "round" ||
      sourceShape === "square" ||
      sourceShape === "rect"
        ? sourceShape
        : width > height * 1.25
          ? "rect"
          : index % 3 === 0
            ? "round"
            : "square";

    return {
      table,
      x: Math.max(width / 2 + 22, rawX + (legacyTopLeft ? width / 2 : 0)),
      y: Math.max(height / 2 + 22, rawY + (legacyTopLeft ? height / 2 : 0)),
      width,
      height,
      rotation: boundedNumber(source?.rotation, 0, -360, 360),
      zIndex: Math.round(boundedNumber(source?.zIndex, index + 20, 10, 500)),
      shape,
      persisted: Boolean(source),
    };
  });

  const persistedObjects = (activeMap?.objects ?? []).filter(
    (object) =>
      !(
        object.tableId &&
        (object.type == null || safeSpatialType(object.type) === "table")
      ),
  );
  const singletonOperationalTypes = new Set([
    "bar",
    "kitchen",
    "cashier",
    "entrance",
    "exit",
  ]);
  const shouldKeepLegacyObject = (source: Record<string, unknown>) => {
    const type = safeSpatialType(source.type);
    const label = recordString(
      source.label,
      spatialObjectLabels[type] ?? "",
    ).toLowerCase();
    return !persistedObjects.some((object) => {
      const persistedType = safeSpatialType(object.type);
      const persistedLabel = recordString(
        object.label,
        spatialObjectLabels[persistedType] ?? "",
      ).toLowerCase();
      return (
        persistedType === type &&
        (singletonOperationalTypes.has(type) || persistedLabel === label)
      );
    });
  };
  const objectCandidates: Array<{
    source: Record<string, unknown>;
    legacyTopLeft: boolean;
  }> = [
    ...persistedObjects.map((object) => ({
      source: floorObjectRecord(object),
      legacyTopLeft: false,
    })),
    ...legacyFixedObjects
      .filter(shouldKeepLegacyObject)
      .map((source) => ({ source, legacyTopLeft: true })),
    ...legacyObjects
      .filter(
        (object) =>
          safeSpatialType(object.type) !== "table" &&
          shouldKeepLegacyObject(object),
      )
      .map((source) => ({ source, legacyTopLeft: true })),
  ];
  const seenObjects = new Set<string>();
  const spatialObjects = objectCandidates
    .map(({ source, legacyTopLeft }, index) =>
      normalizeSpatialObject(source, index, legacyTopLeft),
    )
    .filter((object): object is SalonSpatialObject => {
      if (!object) return false;
      const key = `${object.id}:${object.type}`;
      if (seenObjects.has(key)) return false;
      seenObjects.add(key);
      return true;
    });

  const bounds = [
    ...spatialTables.map((table) => ({
      right: table.x + table.width / 2,
      bottom: table.y + table.height / 2,
    })),
    ...spatialObjects.map((object) => ({
      right: object.x + object.width / 2,
      bottom: object.y + object.height / 2,
    })),
  ];
  const width = Math.ceil(
    Math.max(initialWidth, ...bounds.map((bound) => bound.right + 72)),
  );
  const height = Math.ceil(
    Math.max(initialHeight, ...bounds.map((bound) => bound.bottom + 82)),
  );

  const hasType = (type: string) =>
    spatialObjects.some((object) => object.type === type);
  const syntheticObjects: SalonSpatialObject[] = [];
  const addSynthetic = (
    id: string,
    type: string,
    label: string,
    x: number,
    y: number,
    objectWidth: number,
    objectHeight: number,
  ) => {
    syntheticObjects.push({
      id,
      type,
      label,
      x,
      y,
      width: objectWidth,
      height: objectHeight,
      rotation: 0,
      zIndex: 5,
      metadata: {},
      synthetic: true,
    });
  };

  if (!hasType("bar"))
    addSynthetic("projected-bar", "bar", "Bar", 160, 60, 220, 76);
  if (!hasType("kitchen"))
    addSynthetic(
      "projected-kitchen",
      "kitchen",
      "Cozinha",
      width - 170,
      62,
      260,
      84,
    );
  if (!hasType("cashier"))
    addSynthetic(
      "projected-cashier",
      "cashier",
      "Caixa",
      width - 116,
      height - 50,
      156,
      62,
    );
  if (!hasType("entrance") && !hasType("door")) {
    addSynthetic(
      "projected-entrance",
      "entrance",
      "Entrada",
      width / 2,
      height - 35,
      170,
      48,
    );
  }

  const savedAreaObjects = spatialObjects.filter(
    (object) => object.type === "area",
  );
  const areaGroups = new Map<
    string,
    { label: string; tables: SalonSpatialTable[] }
  >();
  for (const table of spatialTables) {
    const areaId = table.table.floorAreaId ?? "main";
    const group = areaGroups.get(areaId) ?? {
      label: table.table.floorArea?.name ?? "Salão principal",
      tables: [],
    };
    group.tables.push(table);
    areaGroups.set(areaId, group);
  }

  const computedAreas = Array.from(areaGroups.entries()).map<SalonSpatialArea>(
    ([id, group]) => {
      const left =
        Math.min(...group.tables.map((table) => table.x - table.width / 2)) -
        42;
      const top =
        Math.min(...group.tables.map((table) => table.y - table.height / 2)) -
        42;
      const right =
        Math.max(...group.tables.map((table) => table.x + table.width / 2)) +
        42;
      const bottom =
        Math.max(...group.tables.map((table) => table.y + table.height / 2)) +
        42;

      return {
        id: `area-${id}`,
        label: group.label,
        x: Math.max(22, left),
        y: Math.max(116, top),
        width: Math.min(width - 44, right) - Math.max(22, left),
        height: Math.min(height - 86, bottom) - Math.max(116, top),
      };
    },
  );
  const areas = savedAreaObjects.length
    ? savedAreaObjects.map((object) => ({
        id: object.id,
        label: object.label,
        x: object.x - object.width / 2,
        y: object.y - object.height / 2,
        width: object.width,
        height: object.height,
      }))
    : computedAreas;

  return {
    width,
    height,
    tables: spatialTables,
    objects: [
      ...spatialObjects.filter((object) => object.type !== "area"),
      ...syntheticObjects,
    ],
    areas,
    persistedTableCount: spatialTables.filter((table) => table.persisted)
      .length,
    projectedTableCount: spatialTables.filter((table) => !table.persisted)
      .length,
  };
}

export function SalonView({
  token,
  tables,
  canEdit,
  onOpenTable,
  onEditMap,
}: SalonViewProps) {
  const { settings: branchSettings } = useBranchSettingsContext();
  const { can } = usePermissions();
  const { connected: realtimeActive } = useRealtime();
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<SalonViewMode>("operation");
  const [heatMode, setHeatMode] = useState<HeatMode>("consumo");
  const [insightIdx, setInsightIdx] = useState(0);
  const [verdictByDecision, setVerdictByDecision] = useState<
    Record<string, AiVerdict>
  >({});
  const [mapZoom, setMapZoom] = useState(() =>
    window.matchMedia?.("(max-width: 820px)").matches ? MIN_MAP_ZOOM : 1,
  );
  const [isMapLayoutReady, setIsMapLayoutReady] = useState(false);
  const [surfaceMode, setSurfaceMode] = useState<SalonSurfaceMode>("spatial");
  const [isMapPanning, setIsMapPanning] = useState(false);
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);

  function handleViewModeKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentMode: SalonViewMode,
  ) {
    const nextIndex = nextRovingIndex(
      event.key,
      SALON_VIEW_MODES.indexOf(currentMode),
      SALON_VIEW_MODES.length,
    );
    if (nextIndex === null) return;
    event.preventDefault();
    const nextMode = SALON_VIEW_MODES[nextIndex];
    if (!nextMode) return;
    setViewMode(nextMode);
    window.requestAnimationFrame(() =>
      document
        .getElementById(`salon-view-mode-${nextMode}`)
        ?.focus({ preventScroll: true }),
    );
  }

  function handleHeatModeKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentMode: HeatMode,
  ) {
    const nextIndex = nextRovingIndex(
      event.key,
      SALON_HEAT_MODES.indexOf(currentMode),
      SALON_HEAT_MODES.length,
    );
    if (nextIndex === null) return;
    event.preventDefault();
    const nextMode = SALON_HEAT_MODES[nextIndex];
    if (!nextMode) return;
    setHeatMode(nextMode);
    window.requestAnimationFrame(() =>
      document
        .getElementById(`salon-heat-mode-${nextMode}`)
        ?.focus({ preventScroll: true }),
    );
  }

  const mapViewportRef = useRef<HTMLDivElement>(null);
  const tableButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const panOriginRef = useRef({ x: 0, y: 0, left: 0, top: 0 });
  const isMapPanningRef = useRef(false);

  // Cérebro operacional: mesmo queryKey da aba IA → decisão compartilhada,
  // sem duplicar chamadas ao Claude nem inflar o AiDecisionLog.
  const canUseAi = can("report.view");
  const briefingQuery = useQuery({
    queryKey: ["assistant", "briefing"],
    queryFn: () => api.assistantBriefing(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 45_000,
    // Passo 1: dirigido por evento (realtime-query-router invalida ["assistant"]);
    // o intervalo é só heartbeat lento, e o backend dedupa a decisão por hash.
    refetchInterval: realtimeActive ? 2 * 60_000 : 45_000,
  });
  const learningQuery = useQuery({
    queryKey: ["ai-learning"],
    queryFn: () => api.assistantLearning(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 60_000,
  });
  const evalQuery = useQuery({
    queryKey: ["assistant", "eval"],
    queryFn: () => api.assistantEval(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 60_000,
  });

  // Memória temporal (Fase 8-A): perfil aprendido + previsão de ocupação.
  const profileQuery = useQuery({
    queryKey: ["brain", "profile"],
    queryFn: () => api.brainProfile(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 5 * 60_000,
  });
  const forecastQuery = useQuery({
    queryKey: ["brain", "forecast"],
    queryFn: () => api.brainForecast(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
  const operatingProfile = profileQuery.data ?? null;
  const occupancyForecast = forecastQuery.data ?? null;

  // Ações com um clique (Fase 8-C): recomendações executáveis do catálogo.
  const recommendationsQuery = useQuery({
    queryKey: ["assistant", "recommendations"],
    queryFn: () => api.assistantRecommendations(token as string),
    enabled: Boolean(token) && canUseAi,
    staleTime: 20_000,
    refetchInterval: 60_000,
  });
  const actionRecommendations = recommendationsQuery.data ?? [];

  const actionPermission: Record<string, string> = {
    "table.request_bill": "bill.request_payment",
    "table.mark_clean": "table.manage",
  };

  const applyMutation = useMutation({
    mutationFn: (id: string) =>
      api.applyAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["tables"] });
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });
  const dismissMutation = useMutation({
    mutationFn: (id: string) =>
      api.dismissAssistantRecommendation(token as string, id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });
  const actionBusy = applyMutation.isPending || dismissMutation.isPending;

  // Permanência esperada da mesa: mediana APRENDIDA do bucket (dia×hora×grupo);
  // sem perfil/amostra, cai no baseline fixo.
  const expectedStayFor = useCallback(
    (table: RestaurantTable, meta: TableMeta) => {
      const session = table.sessions?.[0];
      if (!session) return null;
      return expectedStayFromProfile(
        operatingProfile,
        new Date(session.openedAt),
        meta.partySize || table.capacity,
      );
    },
    [operatingProfile],
  );

  const briefing = canUseAi ? (briefingQuery.data ?? null) : null;
  const decisionId = briefing?.decisionId ?? null;
  const givenVerdict = decisionId ? verdictByDecision[decisionId] : undefined;

  const feedbackMutation = useMutation({
    mutationFn: (input: {
      decisionLogId: string;
      verdict: AiVerdict;
      statementRef?: string;
    }) => api.assistantFeedback(token as string, input),
    onSuccess: (_data, input) => {
      setVerdictByDecision((prev) => ({
        ...prev,
        [input.decisionLogId]: input.verdict,
      }));
      queryClient.invalidateQueries({ queryKey: ["assistant", "eval"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });

  // Relógio de 30s: mantém tempos ("2h13") vivos mesmo sem evento novo.
  const [, setClockTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(
      () => setClockTick((tick) => tick + 1),
      30_000,
    );
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const id = window.setInterval(
      () => setInsightIdx((current) => current + 1),
      INSIGHT_ROTATION_MS,
    );
    return () => window.clearInterval(id);
  }, []);

  const activeMapQuery = useQuery({
    queryKey: ["floor-map", "active"],
    queryFn: () => api.activeFloorMap(token as string),
    enabled: Boolean(token),
    retry: false,
  });
  const layoutName = activeMapQuery.data?.name ?? "Layout principal";

  const sortedTables = useMemo(
    () =>
      tables
        .slice()
        .sort(
          (a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code),
        ),
    [tables],
  );

  const spatialPlan = useMemo(
    () => buildSalonSpatialPlan(sortedTables, activeMapQuery.data ?? null),
    [activeMapQuery.data, sortedTables],
  );

  useEffect(() => {
    if (
      selectedTableId &&
      !spatialPlan.tables.some((item) => item.table.id === selectedTableId)
    ) {
      setSelectedTableId(null);
    }
  }, [selectedTableId, spatialPlan.tables]);

  const rows = useMemo(
    () =>
      sortedTables.map((table) => {
        const meta = tableMeta(table);
        return {
          table,
          meta,
          risk: tableRisk(table, meta),
          heat: tableHeatBy(table, meta, heatMode),
          prediction: tableTurnPrediction(
            table,
            meta,
            expectedStayFor(table, meta) ?? EXPECTED_STAY_MIN,
          ),
        };
      }),
    [sortedTables, heatMode, expectedStayFor],
  );

  const rowByTableId = useMemo(
    () => new Map(rows.map((row) => [row.table.id, row])),
    [rows],
  );

  const kpis = useMemo(
    () => salonKpis(tables, expectedStayFor),
    [tables, expectedStayFor],
  );
  const cockpit = useMemo(() => buildFloorCockpit(tables), [tables]);

  // Hero: recomendações REAIS do cérebro (guard + aprendizado aplicados);
  // regras locais entram só como fallback quando o briefing não tem nada.
  const heroItems = useMemo<HeroItem[]>(() => {
    const tableIds = new Set(tables.map((table) => table.id));
    const fromAi: HeroItem[] = (briefing?.recommendations ?? []).map(
      (statement, index) => {
        const tableId = extractTableRef(statement.evidenceRefs);
        return {
          id: `ai-${briefing?.decisionId}-${index}`,
          text: statement.text,
          cta: tableId ? "Ir até a mesa" : null,
          tableId: tableId && tableIds.has(tableId) ? tableId : null,
          severity: statement.severity ?? "info",
          fromAi: true,
        };
      },
    );
    if (fromAi.length > 0) return fromAi;
    return buildSalonInsights(tables, kpis).map((insight) => ({
      id: insight.id,
      text: insight.text,
      cta: insight.cta,
      tableId: insight.tableId,
      severity: "info" as const,
      fromAi: false,
    }));
  }, [briefing, tables, kpis]);
  const insight = heroItems[insightIdx % heroItems.length];

  // Mesas citadas pelo cérebro no briefing atual → selo "IA" no card.
  const aiTableIds = useMemo(() => {
    const ids = new Set<string>();
    for (const statement of briefing?.recommendations ?? []) {
      const tableId = extractTableRef(statement.evidenceRefs);
      if (tableId) ids.add(tableId);
    }
    return ids;
  }, [briefing]);

  const activity = useSalonActivity(tables);

  const priorities = cockpit.actions.filter(
    (action) => action.priority === "high",
  );
  const risks = cockpit.actions.filter(
    (action) => action.priority !== "high" && action.kind !== "opening",
  );
  const actionCount = priorities.length + risks.length;

  const showTimers = branchSettings?.showTableTimers ?? true;
  const showCustomerName =
    branchSettings?.showCustomerNameOnOccupiedTable ?? false;
  const showReservationBadges =
    branchSettings?.showReservationBadgesOnMap ?? true;

  const reservationsQuery = useQuery({
    queryKey: ["floor-reservations"],
    queryFn: () => api.reservations(token as string, { status: "CONFIRMED" }),
    enabled: Boolean(token) && showReservationBadges,
    staleTime: 60_000,
  });

  // Mesas com reserva confirmada começando entre -15min e +2h.
  const reservedTableIds = useMemo(() => {
    const ids = new Set<string>();
    if (!showReservationBadges) return ids;
    const now = Date.now();
    for (const reservation of reservationsQuery.data ?? []) {
      if (!reservation.tableId || reservation.status !== "CONFIRMED") continue;
      const startsAt = new Date(reservation.startsAt).getTime();
      if (startsAt >= now - 15 * 60_000 && startsAt <= now + 120 * 60_000) {
        ids.add(reservation.tableId);
      }
    }
    return ids;
  }, [reservationsQuery.data, showReservationBadges]);

  const freeLabel = `${kpis.freeSeats} lugares livres`;

  const setZoomAroundPoint = useCallback(
    (requestedZoom: number, clientX?: number, clientY?: number) => {
      const viewport = mapViewportRef.current;
      const nextZoom = Math.round(clampMapZoom(requestedZoom) * 100) / 100;
      if (!viewport || nextZoom === mapZoom) return;

      const bounds = viewport.getBoundingClientRect();
      const anchorX =
        (clientX ?? bounds.left + viewport.clientWidth / 2) - bounds.left;
      const anchorY =
        (clientY ?? bounds.top + viewport.clientHeight / 2) - bounds.top;
      const contentX = (viewport.scrollLeft + anchorX) / mapZoom;
      const contentY = (viewport.scrollTop + anchorY) / mapZoom;

      setMapZoom(nextZoom);
      window.requestAnimationFrame(() => {
        viewport.scrollLeft = contentX * nextZoom - anchorX;
        viewport.scrollTop = contentY * nextZoom - anchorY;
      });
    },
    [mapZoom],
  );

  const resetMapZoom = useCallback(() => {
    const viewport = mapViewportRef.current;
    setMapZoom(1);
    window.requestAnimationFrame(() => {
      if (!viewport) return;
      viewport.scrollTo({
        left: Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2),
        top: 0,
      });
    });
  }, []);

  const fitMapToViewport = useCallback(() => {
    const viewport = mapViewportRef.current;
    if (!viewport) return;

    const widthRatio = (viewport.clientWidth - 40) / spatialPlan.width;
    const heightRatio = (viewport.clientHeight - 40) / spatialPlan.height;
    const fittedZoom = clampMapZoom(Math.min(1, widthRatio, heightRatio));
    setMapZoom(Math.round(fittedZoom * 100) / 100);
    window.requestAnimationFrame(() => {
      viewport.scrollTo({
        left: Math.max(0, (viewport.scrollWidth - viewport.clientWidth) / 2),
        top: 0,
      });
    });
  }, [spatialPlan.height, spatialPlan.width]);

  /**
   * Selecting a table is a read-only change to the operational context rail.
   * Keep it completely independent from the camera: browsers may otherwise
   * scroll a focused button inside an overflow container, which makes the
   * whole floor appear to jump even though its persisted coordinates did not
   * change.
   */
  const selectTableWithoutMovingMap = useCallback((tableId: string) => {
    const viewport = mapViewportRef.current;
    const camera = viewport
      ? { left: viewport.scrollLeft, top: viewport.scrollTop }
      : null;

    setSelectedTableId(tableId);
    if (!viewport || !camera) return;

    window.requestAnimationFrame(() => {
      viewport.scrollLeft = camera.left;
      viewport.scrollTop = camera.top;
    });
  }, []);

  useLayoutEffect(() => {
    if (
      activeMapQuery.isPending ||
      surfaceMode !== "spatial" ||
      spatialPlan.tables.length === 0
    ) {
      setIsMapLayoutReady(false);
      return;
    }

    // Keep the plan visually hidden until both the persisted geometry and its
    // fitted scale have settled. This avoids painting the fallback grid at 1x
    // and moving every table after the floor-map request resolves.
    setIsMapLayoutReady(false);
    let revealFrame = 0;
    const fitFrame = window.requestAnimationFrame(() => {
      fitMapToViewport();
      revealFrame = window.requestAnimationFrame(() => {
        setIsMapLayoutReady(true);
      });
    });

    return () => {
      window.cancelAnimationFrame(fitFrame);
      window.cancelAnimationFrame(revealFrame);
    };
  }, [
    activeMapQuery.isPending,
    fitMapToViewport,
    spatialPlan.tables.length,
    surfaceMode,
  ]);

  useEffect(() => {
    if (!isMapLayoutReady || surfaceMode !== "spatial") return;

    // Reframe only when the browser viewport itself changes. Observing the map
    // element coupled contextual UI changes (rail height, page scrollbar and
    // shell transitions) to fitMapToViewport, resetting zoom and scroll every
    // time a table was selected. The explicit "Ajustar" control remains the
    // source of truth for every other camera change.
    let frame = 0;
    const handleViewportResize = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(fitMapToViewport);
    };

    window.addEventListener("resize", handleViewportResize, { passive: true });
    return () => {
      window.removeEventListener("resize", handleViewportResize);
      window.cancelAnimationFrame(frame);
    };
  }, [fitMapToViewport, isMapLayoutReady, surfaceMode]);

  const panMapByKeyboard = useCallback((left: number, top: number) => {
    const reducedMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    mapViewportRef.current?.scrollBy({
      left,
      top,
      behavior: reducedMotion ? "auto" : "smooth",
    });
  }, []);

  const focusSpatialNeighbor = useCallback(
    (
      tableId: string,
      direction: "ArrowLeft" | "ArrowRight" | "ArrowUp" | "ArrowDown",
    ) => {
      const current = spatialPlan.tables.find(
        (item) => item.table.id === tableId,
      );
      if (!current) return;

      const horizontal =
        direction === "ArrowLeft" || direction === "ArrowRight";
      const positive = direction === "ArrowRight" || direction === "ArrowDown";
      const candidates = spatialPlan.tables
        .filter((candidate) => {
          if (candidate.table.id === tableId) return false;
          const primaryDelta = horizontal
            ? candidate.x - current.x
            : candidate.y - current.y;
          return positive ? primaryDelta > 8 : primaryDelta < -8;
        })
        .map((candidate) => {
          const primaryDistance = Math.abs(
            horizontal ? candidate.x - current.x : candidate.y - current.y,
          );
          const secondaryDistance = Math.abs(
            horizontal ? candidate.y - current.y : candidate.x - current.x,
          );
          return {
            candidate,
            score: primaryDistance + secondaryDistance * 0.72,
          };
        })
        .sort((left, right) => left.score - right.score);
      const next = candidates[0]?.candidate;
      if (!next) return;

      selectTableWithoutMovingMap(next.table.id);
      const button = tableButtonRefs.current.get(next.table.id);
      button?.focus({ preventScroll: true });
    },
    [selectTableWithoutMovingMap, spatialPlan.tables],
  );

  const handleMapWheel = useCallback(
    (event: ReactWheelEvent<HTMLDivElement>) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const direction = event.deltaY < 0 ? 1 : -1;
      setZoomAroundPoint(
        mapZoom + direction * MAP_ZOOM_STEP,
        event.clientX,
        event.clientY,
      );
    },
    [mapZoom, setZoomAroundPoint],
  );

  const handleMapPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0 || event.pointerType !== "mouse") return;
      const target = event.target as HTMLElement;
      if (target.closest("button, a, input, select, textarea")) return;

      const viewport = mapViewportRef.current;
      if (
        !viewport ||
        (viewport.scrollWidth <= viewport.clientWidth &&
          viewport.scrollHeight <= viewport.clientHeight)
      ) {
        return;
      }

      panOriginRef.current = {
        x: event.clientX,
        y: event.clientY,
        left: viewport.scrollLeft,
        top: viewport.scrollTop,
      };
      isMapPanningRef.current = true;
      setIsMapPanning(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [],
  );

  const handleMapPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!isMapPanningRef.current) return;
      const viewport = mapViewportRef.current;
      if (!viewport) return;
      viewport.scrollLeft =
        panOriginRef.current.left - (event.clientX - panOriginRef.current.x);
      viewport.scrollTop =
        panOriginRef.current.top - (event.clientY - panOriginRef.current.y);
    },
    [],
  );

  const finishMapPan = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      isMapPanningRef.current = false;
      setIsMapPanning(false);
    },
    [],
  );

  const operationalSignalForObject = (type: string) => {
    if (type === "bar") return cockpit.areaSignals.bar;
    if (type === "kitchen") return cockpit.areaSignals.kitchen;
    if (type === "cashier") return cockpit.areaSignals.cashier;
    if (type === "entrance" || type === "door")
      return cockpit.areaSignals.entrance;
    return null;
  };

  const selectedLayout = selectedTableId
    ? (spatialPlan.tables.find((item) => item.table.id === selectedTableId) ??
      null)
    : null;
  const selectedRow = selectedTableId
    ? (rowByTableId.get(selectedTableId) ?? null)
    : null;
  const selectedTable = selectedLayout?.table ?? null;
  const selectedStatus = selectedTable
    ? statusLabel[selectedTable.status]
    : null;
  const selectedCustomer = selectedTable?.sessions?.[0]?.customer?.name ?? null;
  const radarActions = [...priorities, ...risks].slice(0, 4);
  const zoomTier =
    mapZoom < 0.7 ? "overview" : mapZoom < 1 ? "standard" : "detail";

  return (
    <div
      className={`salon-page ros-floor-v2 view-${viewMode}`}
      data-ui-version="2"
    >
      {/* Um único comando espacial; o título da rota permanece no AppShell. */}
      <div
        className="salon-controlbar"
        aria-label="Ferramentas do radar do salão"
      >
        <div className="salon-controlbar-actions">
          <div
            className="ds-tabs"
            role="radiogroup"
            aria-label="Camada do radar"
            aria-orientation="horizontal"
          >
            <button
              type="button"
              id="salon-view-mode-operation"
              role="radio"
              aria-checked={viewMode === "operation"}
              tabIndex={viewMode === "operation" ? 0 : -1}
              className={
                viewMode === "operation" ? "ds-tab is-active" : "ds-tab"
              }
              onClick={() => setViewMode("operation")}
              onKeyDown={(event) => handleViewModeKeyDown(event, "operation")}
            >
              <Radar size={14} />
              Agora
            </button>
            <button
              type="button"
              id="salon-view-mode-xray"
              role="radio"
              aria-checked={viewMode === "xray"}
              tabIndex={viewMode === "xray" ? 0 : -1}
              className={viewMode === "xray" ? "ds-tab is-active" : "ds-tab"}
              onClick={() => setViewMode("xray")}
              onKeyDown={(event) => handleViewModeKeyDown(event, "xray")}
            >
              <ScanLine size={14} />
              Riscos
            </button>
            <button
              type="button"
              id="salon-view-mode-heatmap"
              role="radio"
              aria-checked={viewMode === "heatmap"}
              tabIndex={viewMode === "heatmap" ? 0 : -1}
              className={viewMode === "heatmap" ? "ds-tab is-active" : "ds-tab"}
              onClick={() => setViewMode("heatmap")}
              onKeyDown={(event) => handleViewModeKeyDown(event, "heatmap")}
            >
              <Flame size={14} />
              Fluxo
            </button>
          </div>

          {viewMode === "heatmap" && (
            <div
              className="ds-tabs salon-heat-filter"
              role="radiogroup"
              aria-label="Dimensão do calor"
              aria-orientation="horizontal"
            >
              {SALON_HEAT_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  id={`salon-heat-mode-${mode}`}
                  role="radio"
                  aria-checked={heatMode === mode}
                  tabIndex={heatMode === mode ? 0 : -1}
                  className={heatMode === mode ? "ds-tab is-active" : "ds-tab"}
                  onClick={() => setHeatMode(mode)}
                  onKeyDown={(event) => handleHeatModeKeyDown(event, mode)}
                >
                  {heatModeLabel[mode]}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="salon-command-summary" aria-label="Resumo do salão">
          <span>
            <b>{kpis.activeTables}</b>/{kpis.totalTables} ocupadas
          </span>
          <i aria-hidden="true" />
          <span>
            <b>{kpis.freeSeats}</b> lugares livres
          </span>
        </div>

        <div className="salon-command-actions">
          <div
            className="salon-surface-switch"
            role="group"
            aria-label="Forma de visualizar o salão"
          >
            <button
              type="button"
              className={surfaceMode === "spatial" ? "is-active" : ""}
              aria-pressed={surfaceMode === "spatial"}
              onClick={() => setSurfaceMode("spatial")}
            >
              <MapIcon size={15} />
              Planta
            </button>
            <button
              type="button"
              className={surfaceMode === "list" ? "is-active" : ""}
              aria-pressed={surfaceMode === "list"}
              onClick={() => setSurfaceMode("list")}
            >
              <List size={15} />
              Lista
            </button>
          </div>
          {surfaceMode === "spatial" && (
            <div
              className="salon-map-tools"
              role="group"
              aria-label="Zoom do mapa"
            >
              <button
                type="button"
                className="salon-map-tool"
                onClick={() => setZoomAroundPoint(mapZoom - MAP_ZOOM_STEP)}
                disabled={mapZoom <= MIN_MAP_ZOOM}
                aria-label="Diminuir zoom"
              >
                <ZoomOut size={16} />
              </button>
              <button
                type="button"
                className="salon-map-zoom-value"
                onClick={resetMapZoom}
                aria-label={`Zoom em ${Math.round(mapZoom * 100)}%. Restaurar para 100%`}
              >
                <span aria-live="polite">{Math.round(mapZoom * 100)}%</span>
              </button>
              <button
                type="button"
                className="salon-map-tool"
                onClick={() => setZoomAroundPoint(mapZoom + MAP_ZOOM_STEP)}
                disabled={mapZoom >= MAX_MAP_ZOOM}
                aria-label="Aumentar zoom"
              >
                <ZoomIn size={16} />
              </button>
              <button
                type="button"
                className="salon-map-fit"
                onClick={fitMapToViewport}
                aria-label="Enquadrar todo o salão"
              >
                <Maximize2 size={15} />
                Ajustar
              </button>
            </div>
          )}
          {canEdit && (
            <button
              type="button"
              className="ds-btn ds-btn-secondary ds-btn-md"
              onClick={onEditMap}
            >
              <Edit3 size={15} />
              Editar planta
            </button>
          )}
        </div>
      </div>

      <div className="salon-body">
        {/* Piso do salão */}
        <section className="salon-floor">
          <div className="salon-floor-head">
            <div className="salon-floor-kicker">
              <span className="salon-blip" aria-hidden="true" />
              <span>
                <strong>{layoutName}</strong>
                <small>
                  {spatialPlan.persistedTableCount} mesas ancoradas
                  {spatialPlan.projectedTableCount > 0
                    ? ` · ${spatialPlan.projectedTableCount} aguardam posição definitiva`
                    : " · planta sincronizada"}
                </small>
              </span>
            </div>
            <div className="salon-floor-head-tools">
              {occupancyForecast && occupancyForecast.fillsInMin !== null && (
                <div className="salon-forecast">
                  <BrainCircuit size={15} aria-hidden="true" />
                  <span>
                    <strong>
                      Capacidade em ~{occupancyForecast.fillsInMin} min
                    </strong>
                    <small>
                      {Math.round(occupancyForecast.confidence * 100)}% de
                      confiança
                    </small>
                  </span>
                </div>
              )}
              <div className="salon-occ">
                <div className="salon-occ-copy">
                  <strong>{kpis.occupancyPct}% ocupado</strong>
                  <span>{freeLabel}</span>
                </div>
                <div
                  className="salon-occ-bar"
                  role="progressbar"
                  aria-valuenow={kpis.occupancyPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Ocupação do salão"
                >
                  <i style={{ width: `${kpis.occupancyPct}%` }} />
                </div>
              </div>
            </div>
          </div>

          {surfaceMode === "spatial" ? (
            <div
              ref={mapViewportRef}
              className={[
                "salon-map-viewport",
                isMapPanning ? "is-panning" : "",
                isMapLayoutReady ? "is-layout-ready" : "is-layout-pending",
              ]
                .filter(Boolean)
                .join(" ")}
              role="region"
              aria-label="Mapa navegável do salão"
              aria-describedby="salon-map-navigation-hint"
              tabIndex={0}
              onWheel={handleMapWheel}
              onPointerDown={handleMapPointerDown}
              onPointerMove={handleMapPointerMove}
              onPointerUp={finishMapPan}
              onPointerCancel={finishMapPan}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === "+" || event.key === "=") {
                  event.preventDefault();
                  setZoomAroundPoint(mapZoom + MAP_ZOOM_STEP);
                } else if (event.key === "-") {
                  event.preventDefault();
                  setZoomAroundPoint(mapZoom - MAP_ZOOM_STEP);
                } else if (event.key === "0") {
                  event.preventDefault();
                  resetMapZoom();
                } else if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  panMapByKeyboard(-96, 0);
                } else if (event.key === "ArrowRight") {
                  event.preventDefault();
                  panMapByKeyboard(96, 0);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  panMapByKeyboard(0, -96);
                } else if (event.key === "ArrowDown") {
                  event.preventDefault();
                  panMapByKeyboard(0, 96);
                } else if (
                  event.key.toLowerCase() === "f" ||
                  event.key === "Home"
                ) {
                  event.preventDefault();
                  fitMapToViewport();
                }
              }}
            >
              {!isMapLayoutReady && (
                <div
                  className="salon-map-loading"
                  role="status"
                  aria-live="polite"
                >
                  <MapIcon size={18} aria-hidden="true" />
                  <span>Organizando planta…</span>
                </div>
              )}
              <div
                className="salon-map-stage"
                aria-hidden={!isMapLayoutReady}
                style={
                  {
                    "--salon-map-scale": mapZoom,
                    width: `${spatialPlan.width * mapZoom + 40}px`,
                    height: `${spatialPlan.height * mapZoom + 40}px`,
                    minWidth: "100%",
                    minHeight: "100%",
                  } as CSSProperties
                }
              >
                <div
                  className="salon-map-canvas"
                  data-zoom-tier={zoomTier}
                  style={
                    {
                      width: `${spatialPlan.width}px`,
                      height: `${spatialPlan.height}px`,
                      left: `max(20px, calc((100% - ${spatialPlan.width * mapZoom}px) / 2))`,
                    } as CSSProperties
                  }
                >
                  <div className="salon-plan">
                    <div className="salon-plan-surface" aria-hidden="true" />

                    {spatialPlan.areas.map((area) => (
                      <div
                        key={area.id}
                        className="salon-plan-area"
                        style={
                          {
                            "--x": `${area.x}px`,
                            "--y": `${area.y}px`,
                            "--w": `${area.width}px`,
                            "--h": `${area.height}px`,
                          } as CSSProperties
                        }
                        aria-hidden="true"
                      >
                        <span>{area.label}</span>
                      </div>
                    ))}

                    {spatialPlan.objects.map((object) => {
                      const ObjectIcon =
                        spatialObjectIcons[object.type] ?? Armchair;
                      const signal = operationalSignalForObject(object.type);
                      const isSlim = object.width <= 30 || object.height <= 30;

                      return (
                        <div
                          key={object.id}
                          data-floor-object-id={object.id}
                          className={[
                            "salon-plan-object",
                            `object-${object.type}`,
                            isSlim ? "is-slim" : "",
                            object.synthetic ? "is-projected" : "is-saved",
                          ]
                            .filter(Boolean)
                            .join(" ")}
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
                          role="img"
                          aria-label={`${object.label}${signal ? `: ${signal.detail}` : ""}${
                            object.synthetic
                              ? ". Posição operacional projetada."
                              : ""
                          }`}
                        >
                          {!isSlim && (
                            <ObjectIcon size={18} aria-hidden="true" />
                          )}
                          <span className="salon-plan-object-copy">
                            <strong>{object.label}</strong>
                            {signal && (
                              <small>
                                <b>{signal.value}</b> · {signal.detail}
                              </small>
                            )}
                            {!signal && object.synthetic && (
                              <small>posição sugerida</small>
                            )}
                          </span>
                        </div>
                      );
                    })}

                    <div
                      className="salon-plan-tables"
                      role="listbox"
                      aria-label={`Mesas na planta espacial de ${layoutName}`}
                    >
                      {spatialPlan.tables.map((layout, index) => {
                        const row = rowByTableId.get(layout.table.id);
                        if (!row) return null;

                        const { table, meta, risk, heat, prediction } = row;
                        const isFree = table.status === "AVAILABLE";
                        const isOccupied = meta.occupied;
                        const attention =
                          table.status === "WAITING_SERVICE" ||
                          table.status === "WAITING_PAYMENT" ||
                          (isOccupied &&
                            meta.orders === 0 &&
                            meta.elapsedMin > 7);
                        const customerName =
                          table.sessions?.[0]?.customer?.name ?? null;
                        const tableName = table.name ?? `Mesa ${table.code}`;
                        const status = statusLabel[table.status];
                        const operationalDetail = isOccupied
                          ? `${showTimers ? `${meta.elapsedLabel}, ` : ""}${formatCurrency(meta.billCents)}`
                          : isFree
                            ? "livre para abrir atendimento"
                            : status.toLowerCase();

                        return (
                          <button
                            key={table.id}
                            data-floor-table-id={table.id}
                            ref={(node) => {
                              if (node)
                                tableButtonRefs.current.set(table.id, node);
                              else tableButtonRefs.current.delete(table.id);
                            }}
                            type="button"
                            role="option"
                            aria-selected={selectedTableId === table.id}
                            tabIndex={
                              selectedTableId === table.id ||
                              (selectedTableId === null && index === 0)
                                ? 0
                                : -1
                            }
                            aria-label={`${tableName}, ${status}, ${table.capacity} lugares, ${operationalDetail}`}
                            className={[
                              "salon-plan-table",
                              `shape-${layout.shape}`,
                              `status-${table.status.toLowerCase().replaceAll("_", "-")}`,
                              `risk-${risk.level}`,
                              isFree ? "is-free" : "",
                              isOccupied ? "is-occupied" : "",
                              attention ? "is-attention" : "",
                              selectedTableId === table.id ? "is-selected" : "",
                              layout.width < 76 || layout.height < 66
                                ? "is-micro"
                                : "",
                              layout.persisted ? "is-saved" : "is-projected",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            style={
                              {
                                "--x": `${layout.x}px`,
                                "--y": `${layout.y}px`,
                                "--w": `${layout.width}px`,
                                "--h": `${layout.height}px`,
                                "--r": `${layout.rotation}deg`,
                                "--z": layout.zIndex,
                                "--tone": statusToneVar[table.status],
                                "--heat": heat.toFixed(3),
                              } as CSSProperties
                            }
                            onPointerDown={(event) => {
                              if (!event.isPrimary || event.button !== 0)
                                return;
                              // Focus first with preventScroll. Keeping the pointer
                              // event uncancelled preserves native click and
                              // double-click activation in every browser; the
                              // selection helper restores the captured camera in
                              // the next frame if a browser still tries to pan.
                              event.currentTarget.focus({
                                preventScroll: true,
                              });
                            }}
                            onFocus={() =>
                              selectTableWithoutMovingMap(table.id)
                            }
                            onKeyDown={(event) => {
                              if (
                                event.key === "ArrowLeft" ||
                                event.key === "ArrowRight" ||
                                event.key === "ArrowUp" ||
                                event.key === "ArrowDown"
                              ) {
                                event.preventDefault();
                                focusSpatialNeighbor(table.id, event.key);
                              } else if (
                                event.key === "Home" ||
                                event.key === "End"
                              ) {
                                event.preventDefault();
                                const target =
                                  event.key === "Home"
                                    ? spatialPlan.tables[0]
                                    : spatialPlan.tables[
                                        spatialPlan.tables.length - 1
                                      ];
                                if (target) {
                                  selectTableWithoutMovingMap(target.table.id);
                                  tableButtonRefs.current
                                    .get(target.table.id)
                                    ?.focus({ preventScroll: true });
                                }
                              }
                            }}
                            onClick={() =>
                              selectTableWithoutMovingMap(table.id)
                            }
                            onDoubleClick={() => onOpenTable(table.id)}
                            title="Selecionar mesa. Clique duas vezes para abrir o atendimento."
                          >
                            {(aiTableIds.has(table.id) ||
                              (showReservationBadges &&
                                reservedTableIds.has(table.id))) && (
                              <span
                                className="salon-plan-table-badges"
                                aria-hidden="true"
                              >
                                {aiTableIds.has(table.id) && (
                                  <span
                                    className="is-ai"
                                    title="Mesa citada pela inteligência operacional"
                                  >
                                    <BrainCircuit size={10} />
                                  </span>
                                )}
                                {showReservationBadges &&
                                  reservedTableIds.has(table.id) && (
                                    <span
                                      className="is-reserved"
                                      title="Reserva próxima"
                                    >
                                      <CalendarClock size={10} />
                                    </span>
                                  )}
                              </span>
                            )}

                            <span className="salon-plan-table-status">
                              <i aria-hidden="true" />
                              {status}
                            </span>
                            <strong className="salon-plan-table-name">
                              {tableName}
                            </strong>
                            <span className="salon-plan-table-capacity">
                              <Users size={11} aria-hidden="true" />
                              {table.capacity}
                            </span>

                            {showCustomerName && customerName && (
                              <span className="salon-plan-table-customer">
                                {customerName}
                              </span>
                            )}

                            {isOccupied ? (
                              <span className="salon-plan-table-metric">
                                {showTimers && (
                                  <span>
                                    <Clock size={10} aria-hidden="true" />
                                    {meta.elapsedLabel}
                                  </span>
                                )}
                                <b>{formatCurrency(meta.billCents)}</b>
                              </span>
                            ) : isFree ? (
                              <span className="salon-plan-table-open">
                                <Plus size={11} aria-hidden="true" />
                                Abrir
                              </span>
                            ) : null}

                            {viewMode === "xray" &&
                              prediction &&
                              isOccupied && (
                                <span
                                  className="salon-plan-table-prediction"
                                  title={prediction.label}
                                >
                                  <RotateCcw size={10} aria-hidden="true" />
                                  {prediction.label}
                                </span>
                              )}

                            {viewMode === "xray" && risk.level !== "calm" && (
                              <span
                                className={`salon-plan-risk level-${risk.level}`}
                              >
                                {risk.score}%
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {spatialPlan.tables.length === 0 && (
                      <div className="salon-plan-empty">
                        <MapIcon size={24} aria-hidden="true" />
                        <strong>Nenhuma mesa configurada</strong>
                        <span>
                          Use o editor para desenhar a primeira planta do salão.
                        </span>
                        {canEdit && (
                          <button type="button" onClick={onEditMap}>
                            <Edit3 size={14} />
                            Editar mapa
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <span
                id="salon-map-navigation-hint"
                className="salon-map-navigation-hint"
              >
                Ctrl + rolar para ampliar · arraste o fundo ou use as setas para
                navegar · F ajusta a planta
              </span>
            </div>
          ) : (
            <div
              className="salon-table-list"
              aria-label={`Mesas de ${layoutName}`}
            >
              <div className="salon-table-list-head" aria-hidden="true">
                <span>Mesa</span>
                <span>Estado</span>
                <span>Atendimento</span>
                <span>Conta</span>
                <span />
              </div>
              {rows.map(({ table, meta, risk, prediction }) => {
                const tableName = table.name ?? `Mesa ${table.code}`;
                const customerName =
                  table.sessions?.[0]?.customer?.name ?? null;
                return (
                  <button
                    key={table.id}
                    type="button"
                    className={
                      selectedTableId === table.id
                        ? "salon-table-list-row is-selected"
                        : "salon-table-list-row"
                    }
                    onClick={() => setSelectedTableId(table.id)}
                    onDoubleClick={() => onOpenTable(table.id)}
                    aria-label={`${tableName}, ${statusLabel[table.status]}. Selecionar; clique duas vezes para abrir.`}
                  >
                    <span className="salon-table-list-identity">
                      <i
                        style={
                          {
                            "--tone": statusToneVar[table.status],
                          } as CSSProperties
                        }
                      >
                        {table.code}
                      </i>
                      <span>
                        <strong>{tableName}</strong>
                        <small>
                          {table.floorArea?.name ?? "Salão principal"}
                        </small>
                      </span>
                    </span>
                    <span
                      className="salon-table-list-status"
                      style={
                        {
                          "--tone": statusToneVar[table.status],
                        } as CSSProperties
                      }
                    >
                      <i aria-hidden="true" />
                      {statusLabel[table.status]}
                    </span>
                    <span className="salon-table-list-service">
                      <strong>
                        {customerName ??
                          (meta.occupied
                            ? `${meta.partySize || 0} pessoas`
                            : "Pronta para receber")}
                      </strong>
                      <small>
                        {meta.occupied
                          ? meta.elapsedLabel
                          : (prediction?.label ?? "Sem sessão ativa")}
                      </small>
                    </span>
                    <span className="salon-table-list-bill">
                      <strong>{formatCurrency(meta.billCents)}</strong>
                      <small>
                        {risk.level === "calm"
                          ? "Fluxo normal"
                          : `Atenção ${risk.score}%`}
                      </small>
                    </span>
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                );
              })}
              {rows.length === 0 && (
                <div className="salon-list-empty">
                  <MapIcon size={22} />
                  Nenhuma mesa configurada.
                </div>
              )}
            </div>
          )}
        </section>

        {/* Trilho de inteligência */}
        <aside className="salon-rail">
          <section
            className={
              selectedTable && selectedRow
                ? "salon-context is-active"
                : "salon-context"
            }
            aria-live="polite"
          >
            {selectedTable && selectedRow ? (
              <>
                <header className="salon-context-head">
                  <span
                    className="salon-context-code"
                    style={
                      {
                        "--tone": statusToneVar[selectedTable.status],
                      } as CSSProperties
                    }
                  >
                    {selectedTable.code}
                  </span>
                  <span className="salon-context-title">
                    <small>{selectedStatus}</small>
                    <strong>
                      {selectedTable.name ?? `Mesa ${selectedTable.code}`}
                    </strong>
                    {selectedCustomer && <span>{selectedCustomer}</span>}
                  </span>
                  <button
                    type="button"
                    className="salon-context-close"
                    onClick={() => setSelectedTableId(null)}
                    aria-label="Fechar detalhes da mesa"
                  >
                    <X size={17} />
                  </button>
                </header>
                <div className="salon-context-metrics">
                  <span>
                    <small>Pessoas</small>
                    <strong>
                      {selectedRow.meta.partySize || 0}/{selectedTable.capacity}
                    </strong>
                  </span>
                  <span>
                    <small>Tempo</small>
                    <strong>
                      {selectedRow.meta.occupied
                        ? selectedRow.meta.elapsedLabel
                        : "Livre"}
                    </strong>
                  </span>
                  <span>
                    <small>Conta</small>
                    <strong>
                      {formatCurrency(selectedRow.meta.billCents)}
                    </strong>
                  </span>
                </div>
                <div className="salon-context-signal">
                  <span className={`level-${selectedRow.risk.level}`}>
                    {selectedRow.risk.level === "calm"
                      ? "Fluxo normal"
                      : `Atenção ${selectedRow.risk.score}%`}
                  </span>
                  {selectedRow.prediction && (
                    <small>{selectedRow.prediction.label}</small>
                  )}
                </div>
                <button
                  type="button"
                  className="salon-context-open"
                  onClick={() => onOpenTable(selectedTable.id)}
                >
                  Abrir atendimento
                  <ArrowRight size={16} />
                </button>
              </>
            ) : (
              <div className="salon-context-empty">
                <span>
                  <Radar size={18} />
                </span>
                <div>
                  <strong>Radar espacial</strong>
                  <small>
                    Selecione uma mesa para ler o contexto sem sair da planta.
                  </small>
                </div>
              </div>
            )}
          </section>

          <div className="salon-hero">
            <div className="salon-hero-top">
              <span className="salon-hero-kicker">
                <i aria-hidden="true" />
                Inteligência ao vivo
              </span>
              <span className="salon-hero-badges">
                {insight?.fromAi && (
                  <span
                    className="salon-hero-source"
                    title={
                      briefing?.source === "llm"
                        ? "Recomendação redigida pelo Claude sobre evidência real, validada pelo guard"
                        : "Recomendação determinística sobre evidência real, validada pelo guard"
                    }
                  >
                    <BrainCircuit size={12} />
                    {briefing?.source === "llm" ? "IA · Claude" : "IA · regras"}
                  </span>
                )}
                <span className="salon-hero-pill">
                  {actionCount} {actionCount === 1 ? "ação" : "ações"}
                </span>
              </span>
            </div>
            <div className="salon-hero-insight">
              <span
                className={`salon-hero-radar severity-${insight?.severity ?? "info"}`}
                aria-hidden="true"
              >
                <Radar size={17} />
              </span>
              <p>{insight?.text}</p>
            </div>
            <div className="salon-hero-actions">
              <button
                type="button"
                className="salon-hero-cta"
                onClick={() => {
                  if (!insight?.tableId) return;
                  onOpenTable(
                    insight.tableId,
                    insight.fromAi && decisionId ? { decisionId } : undefined,
                  );
                }}
                disabled={!insight?.tableId}
              >
                {insight?.cta ?? "Ver no salão"}
                <ArrowRight size={14} />
              </button>
              {insight?.fromAi && decisionId && !givenVerdict && (
                <span className="salon-hero-verdicts">
                  <button
                    type="button"
                    title="A recomendação foi útil e será resolvida"
                    disabled={feedbackMutation.isPending}
                    onClick={() =>
                      feedbackMutation.mutate({
                        decisionLogId: decisionId,
                        verdict: "ACCEPTED",
                        statementRef: insight.tableId
                          ? `table:${insight.tableId}`
                          : undefined,
                      })
                    }
                  >
                    <Check size={13} />
                    Resolver
                  </button>
                  <button
                    type="button"
                    title="A recomendação não se aplica agora"
                    disabled={feedbackMutation.isPending}
                    onClick={() =>
                      feedbackMutation.mutate({
                        decisionLogId: decisionId,
                        verdict: "REJECTED",
                        statementRef: insight.tableId
                          ? `table:${insight.tableId}`
                          : undefined,
                      })
                    }
                  >
                    <X size={13} />
                    Ignorar
                  </button>
                </span>
              )}
              {insight?.fromAi && givenVerdict && (
                <span className="salon-hero-verdict-done">
                  <Check size={12} />
                  {givenVerdict === "ACCEPTED"
                    ? "Marcada para resolver"
                    : "Ignorada"}{" "}
                  · a IA aprende
                </span>
              )}
            </div>
            <div className="salon-hero-divider" aria-hidden="true" />
            <div className="salon-hero-kpis">
              <div>
                <span>Ticket médio</span>
                <strong>{formatCurrency(kpis.avgTicketCents)}</strong>
              </div>
              <div>
                <span>Tempo médio</span>
                <strong>
                  {kpis.avgStayMin ? formatElapsed(kpis.avgStayMin) : "—"}
                </strong>
              </div>
              <div>
                <span>{kpis.staleSessions > 0 ? "Revisar" : "Liberando"}</span>
                <strong>
                  {kpis.staleSessions > 0
                    ? `${kpis.staleSessions} ${kpis.staleSessions === 1 ? "sessão" : "sessões"}`
                    : `${kpis.releasingSoon} ${kpis.releasingSoon === 1 ? "mesa" : "mesas"}`}
                </strong>
              </div>
            </div>
            {canUseAi && learningQuery.data && (
              <div className="salon-hero-memory">
                <BrainCircuit size={12} />
                Memória da filial: {learningQuery.data.decisions} decisões ·{" "}
                {learningQuery.data.feedbacks} vereditos
                {evalQuery.data?.acceptanceRate != null &&
                  ` · ${Math.round(evalQuery.data.acceptanceRate * 100)}% aceitação`}
                {evalQuery.data?.resolution &&
                  evalQuery.data.resolution.rate !== null &&
                  ` · ${Math.round(evalQuery.data.resolution.rate * 100)}% resolvidas${
                    evalQuery.data.resolution.avgMinutes
                      ? ` em ~${evalQuery.data.resolution.avgMinutes}min`
                      : ""
                  }`}
              </div>
            )}
          </div>

          <section className="salon-card salon-radar-stream">
            <div className="salon-card-head">
              <span className="salon-card-kicker">
                <ScanLine size={14} />
                Próximos movimentos
              </span>
              <span className="salon-priority-counts">
                {radarActions.length} sinais
              </span>
            </div>
            <div className="salon-card-rows">
              {radarActions.length === 0 ? (
                <div className="salon-card-calm">
                  <Check size={15} />
                  Salão em ritmo normal.
                </div>
              ) : (
                radarActions.map((action) => (
                  <ActionRow
                    key={action.id}
                    action={action}
                    onOpenTable={onOpenTable}
                  />
                ))
              )}
            </div>
            {activity.length > 0 && (
              <div
                className="salon-stream-foot"
                aria-label="Movimentos recentes"
              >
                {activity.slice(0, 3).map((entry) => (
                  <span key={entry.id}>
                    <i style={{ background: salonActivityColor[entry.kind] }} />
                    <b>{entry.text}</b>
                    {entry.amount && <em>{entry.amount}</em>}
                  </span>
                ))}
              </div>
            )}
          </section>

          {canUseAi && actionRecommendations.length > 0 && (
            <div className="salon-card salon-actions-card">
              <div className="salon-card-head">
                <span className="salon-card-kicker is-accent">
                  <BrainCircuit size={12} />
                  Ações do cérebro
                </span>
                <span className="salon-actions-hint">1 clique · auditado</span>
              </div>
              <div className="salon-card-rows">
                {actionRecommendations.slice(0, 3).map((recommendation) => {
                  const allowed = can(
                    actionPermission[recommendation.actionKey] ?? "report.view",
                  );
                  return (
                    <div key={recommendation.id} className="salon-action-row">
                      <button
                        type="button"
                        className="salon-action-copy"
                        onClick={() =>
                          onOpenTable(recommendation.actionData.tableId, {
                            decisionId: recommendation.actionData.decisionId,
                          })
                        }
                        title="Abrir a mesa"
                      >
                        <strong>{recommendation.title}</strong>
                        <small>{recommendation.description}</small>
                      </button>
                      <span className="salon-action-buttons">
                        {allowed && (
                          <button
                            type="button"
                            className="ds-btn ds-btn-primary ds-btn-sm"
                            disabled={actionBusy}
                            onClick={() =>
                              applyMutation.mutate(recommendation.id)
                            }
                          >
                            Aplicar
                          </button>
                        )}
                        <button
                          type="button"
                          className="salon-action-dismiss"
                          title="Descartar (a IA aprende)"
                          disabled={actionBusy}
                          onClick={() =>
                            dismissMutation.mutate(recommendation.id)
                          }
                        >
                          <X size={14} />
                        </button>
                      </span>
                    </div>
                  );
                })}
                {applyMutation.isError && (
                  <div className="salon-card-empty">
                    {applyMutation.error instanceof Error
                      ? applyMutation.error.message
                      : "Não foi possível aplicar — o salão mudou."}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="salon-card">
            <div className="salon-card-head">
              <span className="salon-card-kicker is-danger">
                Prioridade agora
              </span>
              <div className="salon-priority-counts">
                <span style={{ color: "var(--danger)" }}>
                  <i style={{ background: "var(--danger)" }} />
                  {cockpit.priorityCounts.high}
                </span>
                <span style={{ color: "var(--warning)" }}>
                  <i style={{ background: "var(--warning)" }} />
                  {cockpit.priorityCounts.medium}
                </span>
                <span style={{ color: "var(--muted)" }}>
                  <i style={{ background: "var(--muted)" }} />
                  {cockpit.priorityCounts.low}
                </span>
              </div>
            </div>
            <div className="salon-card-rows">
              {priorities.length === 0 ? (
                <div className="salon-card-calm">
                  <Check size={15} />
                  Todas as mesas atendidas.
                </div>
              ) : (
                priorities
                  .slice(0, 4)
                  .map((action) => (
                    <ActionRow
                      key={action.id}
                      action={action}
                      onOpenTable={onOpenTable}
                    />
                  ))
              )}
            </div>
          </div>

          <div className="salon-card">
            <div className="salon-card-head">
              <span className="salon-card-kicker is-warning">Riscos</span>
            </div>
            <div className="salon-card-rows">
              {risks.length === 0 ? (
                <div className="salon-card-empty">
                  Nenhum risco aberto no momento.
                </div>
              ) : (
                risks
                  .slice(0, 4)
                  .map((action) => (
                    <ActionRow
                      key={action.id}
                      action={action}
                      onOpenTable={onOpenTable}
                    />
                  ))
              )}
            </div>
          </div>

          <div className="salon-card">
            <div className="salon-card-head">
              <span className="salon-card-kicker is-live">
                <i aria-hidden="true" />
                Atividade ao vivo
              </span>
            </div>
            <div className="salon-feed">
              {activity.length === 0 ? (
                <div className="salon-card-empty">
                  Aguardando movimento do salão…
                </div>
              ) : (
                activity.map((entry) => (
                  <div key={entry.id} className="salon-feed-row">
                    <span
                      className="salon-feed-dot"
                      style={{ background: salonActivityColor[entry.kind] }}
                    />
                    <span className="salon-feed-text">{entry.text}</span>
                    {entry.amount && <b>{entry.amount}</b>}
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Legenda */}
      <div className="salon-legend">
        <LegendDot tone="var(--st-available)" label="Disponível" />
        <LegendDot tone="var(--st-occupied)" label="Ocupada" />
        <LegendDot tone="var(--st-progress)" label="Em preparo" />
        <LegendDot tone="var(--st-payment)" label="Pagamento" />
        <LegendDot tone="var(--st-dirty)" label="Suja" />
        <LegendDot tone="var(--st-blocked)" label="Bloqueada" />
      </div>
    </div>
  );
}

function ActionRow({
  action,
  onOpenTable,
}: {
  action: FloorCockpitAction;
  onOpenTable: (tableId: string) => void;
}) {
  return (
    <button
      type="button"
      className="salon-row"
      onClick={() => action.tableId && onOpenTable(action.tableId)}
      disabled={!action.tableId}
    >
      <span
        className="salon-row-dot"
        style={{ background: priorityDotColor[action.priority] }}
      />
      <span className="salon-row-copy">
        <strong>{action.title}</strong>
        <small>{action.detail}</small>
      </span>
      <em>{action.action}</em>
    </button>
  );
}

function LegendDot({ tone, label }: { tone: string; label: string }) {
  return (
    <span className="salon-legend-item">
      <i style={{ background: tone }} />
      {label}
    </span>
  );
}
