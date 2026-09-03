/* -------------------------------------------------------------------------- */
/* Salao vivo — planta espacial operacional do restaurante.                    */
/* Usa coordenadas persistidas do FloorMap e projeta somente posicoes ausentes, */
/* mantendo zonas, objetos, estacoes e inteligencia sobre a operacao real.      */
/* Mesas/sessoes/pedidos/conta continuam vindo dos contratos operacionais.      */
/* -------------------------------------------------------------------------- */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BrainCircuit,
  Check,
  Edit3,
  Filter,
  Flame,
  Link2,
  List,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Minus,
  Move,
  Plus,
  MoreHorizontal,
  Radar,
  Scan,
  ScanLine,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  api,
  type AiVerdict,
  type FloorMap,
  type FloorObject,
  type RestaurantTable,
  type TableStatus,
} from "../../lib/api";
import { usePermissions } from "../../auth/permissions";
import { useEffectiveFeatureFlags } from "../../app/use-effective-feature-flags";
import { releaseCapabilityQueryPolicy } from "../../lib/effective-feature-flags";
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
import {
  formatCurrency,
  formatElapsed,
  formatTime,
  minutesSince,
} from "../../ui/formatters";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { useBranchSettingsContext } from "../../app/use-branch-settings-context";
import { useRealtime } from "../../realtime/use-realtime";
import { trapTabKey } from "../../lib/focus-trap";
import {
  floorMapRemoteState,
  type FloorMapAuthorityState,
} from "../../lib/floor-map-authority";
import {
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
  isRemoteDataRenderable,
  oldestRemoteUpdate,
  type RemoteDataSourceState,
} from "../../lib/remote-data-state";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { RemoteDataGroup } from "../remote-data/RemoteDataGroup";
import { SalonActionAlert } from "./SalonActionAlert";
import { ASSISTANT_AUTHORITY_UNCONFIRMED } from "./salon-action-error";
import { salonActivityColor, useSalonActivity } from "./salon-activity";
import { buildSalonDemoTables, SALON_DEMO_TICK_MS } from "./salon-demo";
import { normalizeFloorObjectType } from "./floor-object-types";
import { FloorModal } from "./FloorModal";
/*
 * A REGRA DE "QUAL E A PROXIMA ACAO" MORA FORA DA TELA.
 *
 * Ela decide dinheiro (cobrar o restante, liberar mesa paga, mandar rascunho
 * para producao antes de fechar a conta) e por isso e testada em `node --test`
 * contra estados montados a mao, sem React e sem rede. Aqui a tela so pinta o
 * que o resolvedor decidiu.
 */
import {
  openSessionOfTable,
  resolveTableInspectorAction,
  tableCanBeMergedAway,
  tableInspectorImpact,
  tableMergeTargets,
  tableMoveTargets,
  undoSnapshotOf,
  undoStillReversible,
  type TableMoveUndoSnapshot,
} from "../../lib/table-inspector-action";
/*
 * O catalogo fechado de acoes da IA e UM so, e mora com o modelo do Comando do
 * turno. O mapa do salao mantinha uma copia literal do par acao→permissao; duas
 * copias do mesmo mapa divergem em silencio, e a divergencia so aparece quando
 * o botao aceita um clique que o servidor recusa. Import de TIPO e funcao pura:
 * nao traz consulta, hook nem estado para dentro do chunk do salao.
 */
import { actionLabelKey, actionPermission } from "../brain/shift-command-model";
import {
  SalonLiveScene,
  type SalonSceneGeometry,
  type SalonSceneObjectSignal,
  type SalonTableTelemetry,
} from "./SalonLiveScene";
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
  /** `ai.decisionId` presente = abertura veio de uma recomendacao do cerebro. */
  onOpenTable: (tableId: string, ai?: { decisionId: string }) => void;
  onChangeStatus: (
    table: RestaurantTable,
    status: TableStatus,
  ) => Promise<void>;
  onEditMap: () => void;
  activeMap: FloorMap | null;
  activeMapAuthority: FloorMapAuthorityState;
  activeMapUpdatedAt: number;
  onRetryActiveMap: () => Promise<unknown> | unknown;
  onRemoteSourcesChange?: (sources: RemoteDataSourceState[]) => void;
};

/** Item do hero: recomendacao do cerebro (briefing) ou insight local (fallback). */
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

const statusLabelKeys: Record<TableStatus, string> = {
  AVAILABLE: "available",
  OCCUPIED: "occupied",
  WAITING_SERVICE: "waitingService",
  ORDER_IN_PROGRESS: "orderInProgress",
  WAITING_PAYMENT: "waitingPayment",
  DIRTY: "dirty",
  BLOCKED: "blocked",
};

function statusLabelOf(t: TFunction, status: TableStatus) {
  return t(`floor.status.${statusLabelKeys[status]}`);
}

const statusToneVar: Record<TableStatus, string> = {
  AVAILABLE: "var(--status-free)",
  OCCUPIED: "var(--status-occupied)",
  WAITING_SERVICE: "var(--status-waiting)",
  ORDER_IN_PROGRESS: "var(--status-production)",
  WAITING_PAYMENT: "var(--status-payment)",
  DIRTY: "var(--status-cleaning)",
  BLOCKED: "var(--status-blocked)",
};

/**
 * Paleta OPERACIONAL por estado (spec): livre=verde, ocupada=azul,
 * aguardando=amarelo, produção=laranja, conta=roxo, limpeza=cinza-azulado,
 * atenção=vermelho. Nunca só cor: texto+ícone acompanham.
 */
const stateToneVar: Record<SalonTableTelemetry["stateKey"], string> = {
  free: "var(--status-free)",
  occupied: "var(--status-occupied)",
  waiting: "var(--status-waiting)",
  producing: "var(--status-production)",
  ready: "var(--ros-success)",
  payment: "var(--status-payment)",
  cleaning: "var(--status-cleaning)",
  blocked: "var(--status-blocked)",
  attention: "var(--status-attention)",
};

const priorityDotColor: Record<FloorPriority, string> = {
  high: "var(--ros-danger)",
  medium: "var(--ros-warning)",
  low: "var(--ros-text-muted)",
};

const INSIGHT_ROTATION_MS = 4800;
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

const EMPTY_SALON_SPATIAL_PLAN: SalonSpatialPlan = {
  width: 0,
  height: 0,
  tables: [],
  objects: [],
  areas: [],
  persistedTableCount: 0,
  projectedTableCount: 0,
};

const spatialObjectLabelKeys: Record<string, string> = {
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
  text: "identification",
  entrance: "entrance",
  exit: "exit",
};

function spatialObjectLabel(t: TFunction, type: string): string | undefined {
  const key = spatialObjectLabelKeys[type];
  return key ? t(`floor.objectType.${key}`) : undefined;
}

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
      (!activeMap || object.floorMapId === activeMap.id) &&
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
  t: TFunction,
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
    spatialObjectLabel(t, type) ?? t("floor.objectType.salonObject"),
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
  activeMap: FloorMap,
  t: TFunction,
): SalonSpatialPlan {
  const mapData = isRecord(activeMap.data) ? activeMap.data : {};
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

  const persistedObjects = (activeMap.objects ?? []).filter(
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
      spatialObjectLabel(t, type) ?? "",
    ).toLowerCase();
    return !persistedObjects.some((object) => {
      const persistedType = safeSpatialType(object.type);
      const persistedLabel = recordString(
        object.label,
        spatialObjectLabel(t, persistedType) ?? "",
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
      normalizeSpatialObject(source, index, legacyTopLeft, t),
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
    addSynthetic(
      "projected-bar",
      "bar",
      t("floor.objectType.bar"),
      160,
      60,
      220,
      76,
    );
  if (!hasType("kitchen"))
    addSynthetic(
      "projected-kitchen",
      "kitchen",
      t("floor.objectType.kitchen"),
      width - 170,
      62,
      260,
      84,
    );
  if (!hasType("cashier"))
    addSynthetic(
      "projected-cashier",
      "cashier",
      t("floor.objectType.cashier"),
      width - 116,
      height - 50,
      156,
      62,
    );
  if (!hasType("entrance") && !hasType("door")) {
    addSynthetic(
      "projected-entrance",
      "entrance",
      t("floor.objectType.entrance"),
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
      label: table.table.floorArea?.name ?? t("floor.common.mainArea"),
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

type SalonFocus =
  | "all"
  | "free"
  | "occupied"
  | "service"
  | "producing"
  | "payment"
  | "cleaning"
  | "action";

/** Ordem da spec: Todas · Livres · Ocupadas · Aguardando · Produção · Conta · Limpeza · Atenção. */
const SALON_FOCUSES: readonly SalonFocus[] = [
  "all",
  "free",
  "occupied",
  "service",
  "producing",
  "payment",
  "cleaning",
  "action",
];

function tableHasProducingOrders(table: RestaurantTable): boolean {
  const orders =
    table.sessions?.find((session) => session.status === "OPEN")?.orders ?? [];
  return orders.some(
    (order) =>
      order.status === "SENT" ||
      order.status === "IN_PREPARATION" ||
      order.status === "PARTIALLY_READY",
  );
}

/** Spotlight dims tables that do not match the selected operational focus. */
function tableMatchesFocus(
  focus: SalonFocus,
  table: RestaurantTable,
  meta: TableMeta,
  riskLevel: string,
): boolean {
  switch (focus) {
    case "service":
      return table.status === "WAITING_SERVICE";
    case "payment":
      return table.status === "WAITING_PAYMENT";
    case "free":
      return table.status === "AVAILABLE";
    case "occupied":
      return meta.occupied;
    case "producing":
      return meta.occupied && tableHasProducingOrders(table);
    case "cleaning":
      return table.status === "DIRTY";
    case "action":
      return (
        table.status === "WAITING_SERVICE" ||
        table.status === "WAITING_PAYMENT" ||
        table.status === "DIRTY" ||
        riskLevel === "high" ||
        riskLevel === "critical" ||
        (table.status === "OCCUPIED" &&
          meta.orders === 0 &&
          meta.elapsedMin > 7)
      );
    default:
      return true;
  }
}

/** "Próxima ação" sugerida por estado — coluna da visualização em lista. */
function nextActionLabelOf(
  t: TFunction,
  table: RestaurantTable,
  meta: TableMeta,
): string {
  switch (table.status) {
    case "AVAILABLE":
      return t("floor.nextAction.open");
    case "WAITING_SERVICE":
      return t("floor.nextAction.attend");
    case "WAITING_PAYMENT":
      return t("floor.nextAction.closeBill");
    case "DIRTY":
      return t("floor.nextAction.clean");
    case "BLOCKED":
      return t("floor.nextAction.unblock");
    default: {
      const orders =
        table.sessions?.find((session) => session.status === "OPEN")?.orders ??
        [];
      if (orders.some((order) => order.status === "READY")) {
        return t("floor.nextAction.serve");
      }
      if (tableHasProducingOrders(table)) return t("floor.nextAction.follow");
      return meta.orders === 0
        ? t("floor.nextAction.takeOrder")
        : t("floor.nextAction.addOrder");
    }
  }
}

/** Filtros adicionais (Filtros · N): área, tempo aberto e faixa de consumo. */
type SalonExtraFilters = {
  areaId: string;
  minOpenMin: number;
  minBillCents: number;
};

const SALON_EXTRA_DEFAULTS: SalonExtraFilters = {
  areaId: "ALL",
  minOpenMin: 0,
  minBillCents: 0,
};

export function SalonView({
  token,
  tables: liveTables,
  canEdit,
  onOpenTable,
  onChangeStatus: changeStatusProp,
  onEditMap,
  activeMap,
  activeMapAuthority,
  activeMapUpdatedAt,
  onRetryActiveMap,
  onRemoteSourcesChange,
}: SalonViewProps) {
  const { t } = useTranslation();
  const online = useOnlineStatus();
  const mapState = floorMapRemoteState(activeMapAuthority);
  const mapDataVisible = Boolean(activeMap && isRemoteDataRenderable(mapState));

  // Demonstração (?demo=1): estado realista da spec, sem tocar a operação.
  const demoMode = useMemo(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("demo") === "1",
    [],
  );
  // Demonstração VIVA: uma mesa avança no ciclo a cada tick (~4s); ciclo
  // completo ≈32s. Respeita prefers-reduced-motion congelando as transições.
  const [demoTick, setDemoTick] = useState(0);
  useEffect(() => {
    if (!demoMode) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }
    const timer = window.setInterval(
      () => setDemoTick((tick) => tick + 1),
      SALON_DEMO_TICK_MS,
    );
    return () => window.clearInterval(timer);
  }, [demoMode]);

  const demoTables = useMemo(
    () => (demoMode ? buildSalonDemoTables(demoTick) : null),
    [demoMode, demoTick],
  );
  const tables = demoMode && demoTables ? demoTables : liveTables;

  // Demo é somente-leitura de verdade: nenhuma quick action (inspector da
  // cena ou drawer) pode disparar PATCH real contra mesas fictícias.
  const onChangeStatus = useCallback<SalonViewProps["onChangeStatus"]>(
    async (table, status) => {
      if (demoMode) return;
      await changeStatusProp(table, status);
    },
    [demoMode, changeStatusProp],
  );
  const { regionalization, settings: branchSettings } =
    useBranchSettingsContext();
  const { can } = usePermissions();
  /*
   * AUTORIDADE LIDA NO INSTANTE DO CLIQUE.
   *
   * `can` e recriado a cada render, entao um handler guardado em `useCallback`
   * (ou dentro de um modal aberto ha um minuto) carrega a leitura do render em
   * que nasceu. Perfil revogado no meio do turno continuaria valendo ali. O ref
   * abaixo aponta sempre para a leitura mais recente, e `canNow` e o unico
   * caminho usado por handler — a renderizacao pode seguir com `can`, porque
   * ela ja reexecuta sozinha quando o perfil muda.
   */
  const permissionReadRef = useRef(can);
  useEffect(() => {
    permissionReadRef.current = can;
  });
  const canNow = useCallback(
    (permission: string) => permissionReadRef.current(permission),
    [],
  );
  const { connected: realtimeActive } = useRealtime();
  const queryClient = useQueryClient();
  const [viewMode, setViewMode] = useState<SalonViewMode>("operation");
  const [heatMode, setHeatMode] = useState<HeatMode>("consumo");
  const [insightIdx, setInsightIdx] = useState(0);
  const [verdictByDecision, setVerdictByDecision] = useState<
    Record<string, AiVerdict>
  >({});
  // Mobile começa em lista (spec 24): planta inteira em miniatura não ajuda.
  const [surfaceMode, setSurfaceMode] = useState<SalonSurfaceMode>(() =>
    typeof window !== "undefined" && window.innerWidth < 700
      ? "list"
      : "spatial",
  );
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [isMovementQueueOpen, setIsMovementQueueOpen] = useState(false);
  const [focusMode, setFocusMode] = useState<SalonFocus>("all");
  const [locatorOpen, setLocatorOpen] = useState(false);
  const [locatorQuery, setLocatorQuery] = useState("");
  const [locatorActiveIndex, setLocatorActiveIndex] = useState(0);
  const [locateRequest, setLocateRequest] = useState<{
    tableId: string;
    nonce: number;
  } | null>(null);
  const [operationMessage, setOperationMessage] = useState<string | null>(null);
  // Filtros adicionais + interações novas (spec mapa operacional)
  const [extraFloor, setExtraFloor] =
    useState<SalonExtraFilters>(SALON_EXTRA_DEFAULTS);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [filtersRowOpen, setFiltersRowOpen] = useState(false);
  const [fitNonce, setFitNonce] = useState(0);
  /*
   * O MAPA E O SELETOR DE DESTINO — mover e juntar viram um modo dele.
   *
   * Antes o destino saia de um `select` de 200px que listava codigos de mesa
   * fora de qualquer ordem espacial. Quem opera nao pensa "mesa 7": pensa
   * "aquela mesa perto da janela". Com o mapa em modo de selecao a escolha e
   * feita onde a informacao ja esta.
   */
  const [pickMode, setPickMode] = useState<"move" | "merge" | null>(null);
  const [inspectorMenuOpen, setInspectorMenuOpen] = useState(false);
  const [moveConfirm, setMoveConfirm] = useState<{
    fromCode: string;
    toCode: string;
    toTableId: string;
    sessionId: string;
  } | null>(null);
  const [mergeConfirm, setMergeConfirm] = useState<{
    fromCode: string;
    toCode: string;
    sourceSessionId: string;
    targetSessionId: string;
  } | null>(null);
  const [cancelConfirm, setCancelConfirm] = useState<{
    tableLabel: string;
    sessionId: string;
  } | null>(null);
  /*
   * DESFAZER ENQUANTO A CONTA NAO ANDOU.
   *
   * Mover e reversivel: basta mover de volta. Mas so ate a conta mudar — depois
   * de um item novo ou de um pagamento, "voltar" deixa de ser a operacao
   * inversa. A fotografia abaixo e o que `undoStillReversible` compara.
   */
  const [moveUndo, setMoveUndo] = useState<{
    snapshot: TableMoveUndoSnapshot;
    toTableId: string;
    toCode: string;
    fromCode: string;
  } | null>(null);
  // "Ver última conta" da mesa suja: busca a conta mais recente da mesa.
  const [lastBillTableId, setLastBillTableId] = useState<string | null>(null);
  const [fsOpen, setFsOpen] = useState(false);
  const [listSort, setListSort] = useState<
    "default" | "wait" | "open" | "bill" | "payment"
  >("default");
  const [openParty, setOpenParty] = useState(2);
  const [openCustomer, setOpenCustomer] = useState("");
  const movementDrawerRef = useRef<HTMLElement>(null);
  const locatorRef = useRef<HTMLElement>(null);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);
  const inspectorMenuRef = useRef<HTMLDivElement>(null);
  const inspectorMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const locatorReturnFocusRef = useRef<HTMLElement | null>(null);

  const openMovementQueue = useCallback(() => {
    setIsMovementQueueOpen(true);
  }, []);

  const closeMovementQueue = useCallback(() => {
    setIsMovementQueueOpen(false);
  }, []);

  useDialogLifecycle(
    movementDrawerRef,
    closeMovementQueue,
    isMovementQueueOpen,
  );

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

  // Cerebro operacional: mesmo queryKey da aba IA → decisao compartilhada,
  // sem duplicar chamadas ao Claude nem inflar o AiDecisionLog.
  //
  // AI_MODE fora de read-only/autonomous (a MESMA lista que o guard de
  // /assistant e /brain cobra no servidor) = modulo desligado pelo release:
  // nenhuma destas consultas monta e a fonte reporta `unavailable` — 404 do
  // guard nao e falha de dados. Resposta sem `releaseCapabilities` mantem o
  // comportamento atual (consultar; falha real segue visivel).
  const effectiveFlags = useEffectiveFeatureFlags();
  const aiReleasePolicy = releaseCapabilityQueryPolicy(
    effectiveFlags,
    "AI_MODE",
    ["read-only", "autonomous"],
  );
  const canUseAi = can("report.view") && aiReleasePolicy === "mount";
  const briefingQuery = useQuery({
    queryKey: ["assistant", "briefing"],
    queryFn: () => api.assistantBriefing(token as string),
    enabled: Boolean(token) && canUseAi && mapDataVisible,
    staleTime: 45_000,
    // Passo 1: dirigido por evento (realtime-query-router invalida ["assistant"]);
    // o intervalo e so heartbeat lento, e o backend dedupa a decisao por hash.
    refetchInterval: realtimeActive ? 2 * 60_000 : 45_000,
    refetchIntervalInBackground: false,
  });
  // Cadencia garantida < staleAfterMs (5min) para toda fonte do aiState:
  // W/2 de retaguarda impede o "stale-refetch" permanente quando nenhum
  // evento invalida estas chaves. Fonte desabilitada nao poll (enabled).
  const learningQuery = useQuery({
    queryKey: ["ai-learning"],
    queryFn: () => api.assistantLearning(token as string),
    enabled: Boolean(token) && canUseAi && mapDataVisible,
    staleTime: 60_000,
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });
  const evalQuery = useQuery({
    queryKey: ["assistant", "eval"],
    queryFn: () => api.assistantEval(token as string),
    enabled: Boolean(token) && canUseAi && mapDataVisible,
    staleTime: 60_000,
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });

  // Memoria temporal (Fase 8-A): perfil aprendido + previsao de ocupacao.
  const profileQuery = useQuery({
    queryKey: ["brain", "profile"],
    queryFn: () => api.brainProfile(token as string),
    enabled: Boolean(token) && canUseAi && mapDataVisible,
    staleTime: 5 * 60_000,
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });
  const forecastQuery = useQuery({
    queryKey: ["brain", "forecast"],
    queryFn: () => api.brainForecast(token as string),
    enabled: Boolean(token) && canUseAi && mapDataVisible,
    staleTime: 60_000,
    refetchInterval: 150_000,
    refetchIntervalInBackground: false,
  });

  // Acoes com um clique (Fase 8-C): recomendacoes executaveis do catalogo.
  const recommendationsQuery = useQuery({
    queryKey: ["assistant", "recommendations"],
    queryFn: () => api.assistantRecommendations(token as string),
    enabled: Boolean(token) && canUseAi && mapDataVisible,
    staleTime: 20_000,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const aiSourceEnabled = Boolean(token) && canUseAi && mapDataVisible;
  const aiSignals = [
    briefingQuery,
    learningQuery,
    evalQuery,
    profileQuery,
    forecastQuery,
    recommendationsQuery,
  ];
  const aiState = deriveRemoteDataState({
    signals: aiSignals,
    hasData:
      aiSourceEnabled && aiSignals.every((query) => query.data !== undefined),
    isEmpty: false,
    online,
    unavailable: !aiSourceEnabled,
    staleAfterMs: 5 * 60_000,
  });
  const aiDataVisible = isRemoteDataRenderable(aiState);
  const aiAuthorityKnown = isRemoteAuthorityKnown(aiState);
  const aiUpdatedAt = oldestRemoteUpdate(aiSignals);
  const operatingProfile =
    aiDataVisible && profileQuery.data ? profileQuery.data : null;
  const occupancyForecast =
    aiDataVisible && forecastQuery.data ? forecastQuery.data : null;
  const learning = aiDataVisible ? (learningQuery.data ?? null) : null;
  const assistantEval = aiDataVisible ? (evalQuery.data ?? null) : null;
  const actionRecommendations = aiDataVisible
    ? (recommendationsQuery.data ?? [])
    : [];

  const applyMutation = useMutation({
    mutationFn: (id: string) => {
      if (!aiAuthorityKnown) throw new Error(ASSISTANT_AUTHORITY_UNCONFIRMED);
      return api.applyAssistantRecommendation(token as string, id);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["tables"] });
      queryClient.invalidateQueries({ queryKey: ["bills"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });
  const dismissMutation = useMutation({
    mutationFn: (id: string) => {
      if (!aiAuthorityKnown) throw new Error(ASSISTANT_AUTHORITY_UNCONFIRMED);
      return api.dismissAssistantRecommendation(token as string, id);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["assistant"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });
  const actionBusy = applyMutation.isPending || dismissMutation.isPending;

  // Expected table stay: learned median for the day, hour and party-size bucket;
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

  const briefing =
    canUseAi && aiDataVisible ? (briefingQuery.data ?? null) : null;
  const decisionId = briefing?.decisionId ?? null;
  const givenVerdict = decisionId ? verdictByDecision[decisionId] : undefined;

  const feedbackMutation = useMutation({
    mutationFn: (input: {
      decisionLogId: string;
      verdict: AiVerdict;
      statementRef?: string;
    }) => {
      if (!aiAuthorityKnown) throw new Error(ASSISTANT_AUTHORITY_UNCONFIRMED);
      return api.assistantFeedback(token as string, input);
    },
    onSuccess: (_data, input) => {
      setVerdictByDecision((prev) => ({
        ...prev,
        [input.decisionLogId]: input.verdict,
      }));
      queryClient.invalidateQueries({ queryKey: ["assistant", "eval"] });
      queryClient.invalidateQueries({ queryKey: ["ai-learning"] });
    },
  });

  // Relogio de 30s: mantem tempos ("2h13") vivos mesmo sem evento novo.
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

  const layoutName = activeMap?.name ?? t("floor.common.defaultLayout");
  const cameraStorageIdentity = useMemo(() => {
    const branchId =
      activeMap?.branchId ?? tables[0]?.branchId ?? "unknown-branch";
    return `${branchId}:${activeMap?.id ?? "missing"}:${activeMap?.version ?? 0}`;
  }, [activeMap, tables]);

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
    () =>
      activeMap
        ? buildSalonSpatialPlan(sortedTables, activeMap, t)
        : EMPTY_SALON_SPATIAL_PLAN,
    [activeMap, sortedTables, t],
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

  // Hero: recomendacoes REAIS do cerebro (guard + aprendizado aplicados);
  // regras locais entram so como fallback quando o briefing nao tem nada.
  const heroItems = useMemo<HeroItem[]>(() => {
    const tableIds = new Set(tables.map((table) => table.id));
    const fromAi: HeroItem[] = (briefing?.recommendations ?? []).map(
      (statement, index) => {
        const tableId = extractTableRef(statement.evidenceRefs);
        return {
          id: `ai-${briefing?.decisionId}-${index}`,
          text: statement.text,
          cta: tableId ? t("floor.hero.goToTable") : null,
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
  }, [briefing, tables, kpis, t]);
  const insight = heroItems[insightIdx % heroItems.length];

  // Mesas citadas pelo cerebro no briefing atual → selo "IA" no card.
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
  const canManageReservations = can("reservation.manage");
  const canManageWaitlist = can("waitlist.manage");
  const reservationsSourceEnabled =
    Boolean(token) && canManageReservations && mapDataVisible;
  const waitlistSourceEnabled =
    Boolean(token) && canManageWaitlist && mapDataVisible;

  const reservationsQuery = useQuery({
    queryKey: ["floor-reservations"],
    queryFn: () => api.reservations(token as string, { status: "CONFIRMED" }),
    enabled: reservationsSourceEnabled,
    staleTime: 60_000,
    // Cadencia garantida < staleAfterMs (2min); fonte desligada nao poll.
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  const waitlistQuery = useQuery({
    queryKey: ["floor-waitlist"],
    queryFn: () => api.waitlist(token as string),
    enabled: waitlistSourceEnabled,
    staleTime: 20_000,
    // Cadencia garantida < staleAfterMs (60s); fonte desligada nao poll.
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const reservationsState = deriveRemoteDataState({
    signals: [reservationsQuery],
    hasData: reservationsSourceEnabled && reservationsQuery.data !== undefined,
    isEmpty:
      reservationsSourceEnabled &&
      reservationsQuery.data !== undefined &&
      reservationsQuery.data.length === 0,
    online,
    unavailable: !reservationsSourceEnabled,
    staleAfterMs: 2 * 60_000,
  });
  const waitlistState = deriveRemoteDataState({
    signals: [waitlistQuery],
    hasData: waitlistSourceEnabled && waitlistQuery.data !== undefined,
    isEmpty:
      waitlistSourceEnabled &&
      waitlistQuery.data !== undefined &&
      waitlistQuery.data.length === 0,
    online,
    unavailable: !waitlistSourceEnabled,
    staleAfterMs: 60_000,
  });
  const reservationsDataVisible = isRemoteDataRenderable(reservationsState);
  const waitlistDataVisible = isRemoteDataRenderable(waitlistState);
  const reservationsAuthorityKnown = isRemoteAuthorityKnown(reservationsState);
  const waitlistAuthorityKnown = isRemoteAuthorityKnown(waitlistState);
  // A ausencia de dados continua uma lista vazia, mas ela precisa ter
  // identidade estavel: recria-la a cada render faria os derivados do salao
  // parecerem alterados mesmo quando a fonte remota nao mudou.
  const reservationRows = useMemo(
    () => (reservationsDataVisible ? (reservationsQuery.data ?? []) : []),
    [reservationsDataVisible, reservationsQuery.data],
  );
  const waitlistRows = useMemo(
    () => (waitlistDataVisible ? (waitlistQuery.data ?? []) : []),
    [waitlistDataVisible, waitlistQuery.data],
  );
  const auxiliaryRemoteSources = useMemo<RemoteDataSourceState[]>(
    () => [
      {
        state: reservationsState,
        updatedAt: reservationsQuery.dataUpdatedAt,
        enabled: reservationsSourceEnabled,
      },
      {
        state: waitlistState,
        updatedAt: waitlistQuery.dataUpdatedAt,
        enabled: waitlistSourceEnabled,
      },
      {
        state: aiState,
        updatedAt: aiUpdatedAt,
        enabled: aiSourceEnabled,
      },
    ],
    [
      aiSourceEnabled,
      aiState,
      aiUpdatedAt,
      reservationsQuery.dataUpdatedAt,
      reservationsSourceEnabled,
      reservationsState,
      waitlistQuery.dataUpdatedAt,
      waitlistSourceEnabled,
      waitlistState,
    ],
  );
  useEffect(() => {
    onRemoteSourcesChange?.(auxiliaryRemoteSources);
  }, [auxiliaryRemoteSources, onRemoteSourcesChange]);

  const lastBillQuery = useQuery({
    queryKey: ["floor-last-bill", lastBillTableId],
    queryFn: async () => {
      const page = await api.bills(token as string, {
        tableId: lastBillTableId as string,
        sort: "recent",
        limit: 1,
      });
      return page.data?.[0] ?? null;
    },
    enabled: Boolean(token && lastBillTableId),
  });

  // Faixa segmentada do topo: um resumo operacional único, sem cards grandes.
  const commandStrip = useMemo(() => {
    let people = 0;
    let waitingService = 0;
    let billsRequested = 0;
    let cleaning = 0;
    for (const table of tables) {
      if (table.status === "WAITING_SERVICE") waitingService += 1;
      if (table.status === "WAITING_PAYMENT") billsRequested += 1;
      if (table.status === "DIRTY") cleaning += 1;
      const openSession = table.sessions?.find(
        (session) => session.status === "OPEN",
      );
      if (openSession?.partySize) people += openSession.partySize;
    }
    const queuePeople = waitlistRows
      .filter((entry) => entry.status === "WAITING")
      .reduce((total, entry) => total + (entry.partySize ?? 0), 0);
    return { people, waitingService, billsRequested, cleaning, queuePeople };
  }, [tables, waitlistRows]);

  const invalidateGuestOperation = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["tables"] }),
      queryClient.invalidateQueries({ queryKey: ["table-sessions"] }),
      queryClient.invalidateQueries({ queryKey: ["floor-waitlist"] }),
      queryClient.invalidateQueries({ queryKey: ["waitlist"] }),
      queryClient.invalidateQueries({ queryKey: ["floor-reservations"] }),
      queryClient.invalidateQueries({ queryKey: ["reservations"] }),
    ]);
  }, [queryClient]);

  const callWaitlistMutation = useMutation({
    mutationFn: (entryId: string) => {
      if (!waitlistAuthorityKnown) {
        throw new Error("waitlist_authority_unconfirmed");
      }
      return api.callWaitlist(token as string, entryId);
    },
    onSuccess: async (entry) => {
      setOperationMessage(t("floor.operations.called", { name: entry.name }));
      await invalidateGuestOperation();
    },
  });

  const seatWaitlistMutation = useMutation({
    mutationFn: ({
      entryId,
      tableId,
    }: {
      entryId: string;
      tableId: string;
    }) => {
      if (!waitlistAuthorityKnown) {
        throw new Error("waitlist_authority_unconfirmed");
      }
      return api.seatWaitlist(token as string, entryId, tableId);
    },
    onSuccess: async (result) => {
      setOperationMessage(
        t("floor.operations.seated", { name: result.waitlist.name }),
      );
      await invalidateGuestOperation();
    },
  });

  const seatReservationMutation = useMutation({
    mutationFn: ({
      reservationId,
      tableId,
    }: {
      reservationId: string;
      tableId: string;
    }) => {
      if (!reservationsAuthorityKnown) {
        throw new Error("reservation_authority_unconfirmed");
      }
      return api.seatReservation(token as string, reservationId, tableId);
    },
    onSuccess: async (result) => {
      setOperationMessage(
        t("floor.operations.seated", { name: result.reservation.name }),
      );
      await invalidateGuestOperation();
    },
  });

  const transferMutation = useMutation({
    mutationFn: ({
      sessionId,
      tableId,
    }: {
      sessionId: string;
      tableId: string;
      /** Movimento de volta: nao abre uma nova janela de "Desfazer". */
      undoing?: boolean;
      /** A faixa de desfazer ja diz o que aconteceu; nao repetir embaixo. */
      undoOffered?: boolean;
      toCode?: string;
    }) =>
      api.transferTableSession(token as string, sessionId, {
        toTableId: tableId,
        reason: t("floor.operations.transferReason"),
      }),
    onSuccess: async (session, variables) => {
      setSelectedTableId(session.tableId);
      if (variables.undoing) {
        setMoveUndo(null);
        setOperationMessage(
          t("floor.undo.done", { to: variables.toCode ?? "" }),
        );
      } else if (!variables.undoOffered) {
        // Sem faixa de desfazer, o aviso do rodape e a unica confirmacao de
        // que o movimento aconteceu.
        setOperationMessage(
          t("floor.undo.moved", { to: variables.toCode ?? "" }),
        );
      }
      await invalidateGuestOperation();
    },
  });

  const mergeMutation = useMutation({
    mutationFn: ({
      sourceSessionId,
      targetSessionId,
    }: {
      sourceSessionId: string;
      targetSessionId: string;
      toCode?: string;
    }) =>
      api.mergeTableSession(token as string, sourceSessionId, {
        targetSessionId,
        reason: t("floor.operations.mergeReason"),
      }),
    onSuccess: async (result, variables) => {
      // Juntar NAO tem inverso no servidor: a sessao de origem e encerrada e os
      // itens passam para a outra conta. Por isso aqui nao nasce "Desfazer" —
      // a promessa mora na confirmacao, que avisa antes.
      setMoveUndo(null);
      setOperationMessage(
        t("floor.undo.merged", { to: variables.toCode ?? "" }),
      );
      setSelectedTableId(result.session.tableId);
      await invalidateGuestOperation();
    },
  });

  const cancelSessionMutation = useMutation({
    mutationFn: (sessionId: string) =>
      api.cancelTableSession(token as string, sessionId, {
        reason: t("floor.cancelConfirm.reason"),
      }),
    onSuccess: async () => {
      setMoveUndo(null);
      setOperationMessage(t("floor.cancelConfirm.lead"));
      await invalidateGuestOperation();
    },
  });

  // Abertura rápida de mesa direto no drawer (sem navegar para outra página).
  const openSessionMutation = useMutation({
    mutationFn: (input: {
      tableId: string;
      partySize: number;
      note?: string;
      /** Acao principal da mesa livre: abrir E seguir para o pedido. */
      thenOrder?: boolean;
    }) =>
      api.openTableSession(token as string, {
        tableId: input.tableId,
        partySize: input.partySize,
        note: input.note,
      }),
    onSuccess: async (_session, variables) => {
      setOperationMessage(t("floor.quickOpen.done"));
      setOpenCustomer("");
      await invalidateGuestOperation();
      // O caminho comum nao e abrir a mesa e depois procurar onde clicar: e
      // abrir e comecar a lancar itens. A navegacao vem DEPOIS do sucesso, para
      // uma abertura recusada nao deixar o operador numa tela de pedido orfa.
      if (variables.thenOrder) onOpenTable(variables.tableId);
    },
  });

  // Mesas com reserva confirmada comecando entre -15min e +2h.
  const reservedTableIds = useMemo(() => {
    const ids = new Set<string>();
    if (!showReservationBadges) return ids;
    const now = Date.now();
    for (const reservation of reservationRows) {
      if (!reservation.tableId || reservation.status !== "CONFIRMED") continue;
      const startsAt = new Date(reservation.startsAt).getTime();
      if (startsAt >= now - 15 * 60_000 && startsAt <= now + 120 * 60_000) {
        ids.add(reservation.tableId);
      }
    }
    return ids;
  }, [reservationRows, showReservationBadges]);

  const freeLabel = t("floor.controls.freeSeats", { count: kpis.freeSeats });

  // Fluxo: atividade dos últimos 10 minutos (rastros discretos, sem loop).
  const recentFlow = useMemo(() => {
    const cutoff = Date.now() - 10 * 60_000;
    return activity.filter((entry) => entry.at >= cutoff);
  }, [activity]);
  const flowTableIds = useMemo(
    () => new Set(recentFlow.map((entry) => entry.tableId)),
    [recentFlow],
  );

  // Mudança de estado = halo curto na PRÓPRIA mesa (2 pulsos, sem loop).
  const previousStatusesRef = useRef<Map<string, string> | null>(null);
  const [changedTableIds, setChangedTableIds] = useState<Set<string>>(
    () => new Set(),
  );
  useEffect(() => {
    const current = new Map(tables.map((table) => [table.id, table.status]));
    const previous = previousStatusesRef.current;
    previousStatusesRef.current = current;
    if (!previous) return;
    const changed = new Set<string>();
    for (const [id, status] of current) {
      const before = previous.get(id);
      if (before && before !== status) changed.add(id);
    }
    if (changed.size === 0) return;
    setChangedTableIds(changed);
    const timer = window.setTimeout(() => setChangedTableIds(new Set()), 1_500);
    return () => window.clearTimeout(timer);
  }, [tables]);

  const pulsingTableIds = useMemo(() => {
    if (changedTableIds.size === 0) return flowTableIds;
    return new Set([...flowTableIds, ...changedTableIds]);
  }, [flowTableIds, changedTableIds]);

  const selectedLayout = selectedTableId
    ? (spatialPlan.tables.find((item) => item.table.id === selectedTableId) ??
      null)
    : null;
  const selectedRow = selectedTableId
    ? (rowByTableId.get(selectedTableId) ?? null)
    : null;
  const selectedTable = selectedLayout?.table ?? null;
  const selectedStatus = selectedTable
    ? statusLabelOf(t, selectedTable.status)
    : null;
  const selectedCustomer = selectedTable?.sessions?.[0]?.customer?.name ?? null;
  const selectedSessionId =
    selectedTable?.sessions?.find((session) => session.status === "OPEN")?.id ??
    selectedTable?.currentSessionId ??
    null;
  /*
   * A ACAO PRINCIPAL, e SO ela, no corpo do painel.
   *
   * `can` (leitura do render) e o certo aqui: a permissao entra na decisao de
   * DESENHAR o botao aceso ou apagado, e o React redesenha sozinho quando o
   * perfil muda. O clique volta a ler por `canNow` antes de disparar.
   */
  const primary = useMemo(
    () =>
      selectedTable ? resolveTableInspectorAction(selectedTable, can) : null,
    [selectedTable, can],
  );
  const selectedImpact = useMemo(
    () => (selectedTable ? tableInspectorImpact(selectedTable) : null),
    [selectedTable],
  );
  /*
   * "Tem certeza?" nao e confirmacao — e um pedagio.
   *
   * O que faz o operador decidir e o que VAI JUNTO: quantas pessoas, quantos
   * pedidos, quanto de conta. Cada linha abaixo e conferivel contra a mesa
   * antes do toque. A linha do dinheiro diz "nao visivel para o seu perfil"
   * quando falta `bill.view`, porque ausencia de dado nao e R$ 0,00.
   */
  const consequenceLines = useMemo(() => {
    if (!selectedImpact) return [];
    const lines: string[] = [];
    if (selectedImpact.partySize > 0) {
      lines.push(
        t("floor.consequence.people", { count: selectedImpact.partySize }),
      );
    }
    if (selectedImpact.orders > 0) {
      lines.push(
        t("floor.consequence.orders", { count: selectedImpact.orders }),
      );
    }
    if (selectedImpact.draftUnits > 0) {
      lines.push(
        t("floor.consequence.draft", { count: selectedImpact.draftUnits }),
      );
    }
    lines.push(
      selectedImpact.billKnown
        ? t("floor.consequence.bill", {
            amount: formatCurrency(selectedImpact.billCents),
          })
        : t("floor.consequence.billUnknown"),
    );
    return lines;
  }, [selectedImpact, t]);

  const undoTable = moveUndo
    ? (tables.find((table) => table.id === moveUndo.toTableId) ?? null)
    : null;
  /*
   * A oferta pertence a MESA QUE RECEBEU, nao a qualquer mesa selecionada.
   *
   * Sem esse recorte, "Desfazer" acompanharia o operador pelo salao inteiro e
   * apareceria no painel de uma mesa que nada tem a ver com o movimento — um
   * botao que promete reverter algo que aquela tela nao mostra.
   */
  const undoOffer =
    moveUndo &&
    selectedTableId === moveUndo.toTableId &&
    undoStillReversible(moveUndo.snapshot, undoTable)
      ? moveUndo
      : null;

  /*
   * O UNICO BOTAO CHEIO DO PAINEL.
   *
   * Cada ramo rele a permissao que o resolvedor exigiu ANTES de disparar; o
   * botao desenhado apagado e a cortesia, esta releitura e a guarda.
   */
  const runPrimaryAction = useCallback(() => {
    if (!selectedTable || !primary) return;
    const { action } = primary;
    if (action.requiredPermissions.some((permission) => !canNow(permission))) {
      return;
    }
    switch (action.kind) {
      case "finish-cleaning":
      case "unblock":
        void onChangeStatus(selectedTable, "AVAILABLE");
        return;
      case "open-and-order":
        openSessionMutation.mutate({
          tableId: selectedTable.id,
          partySize: openParty,
          note: openCustomer.trim()
            ? t("floor.quickOpen.customerNote", { name: openCustomer.trim() })
            : undefined,
          thenOrder: true,
        });
        return;
      default:
        // Lancar item, revisar rascunho, cobrar e liberar acontecem na TELA DA
        // MESA, dentro do shell. O inspector leva ate la; nao reimplementa.
        onOpenTable(selectedTable.id);
    }
  }, [
    canNow,
    onChangeStatus,
    onOpenTable,
    openCustomer,
    openParty,
    openSessionMutation,
    primary,
    selectedTable,
    t,
  ]);

  // Gaveta de acoes raras: Esc e clique fora fecham, e o foco volta ao gatilho
  // — senao o teclado fica preso num menu que a tela ja considera fechado.
  useEffect(() => {
    if (!inspectorMenuOpen) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (inspectorMenuRef.current?.contains(target)) return;
      if (inspectorMenuTriggerRef.current?.contains(target)) return;
      setInspectorMenuOpen(false);
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setInspectorMenuOpen(false);
      inspectorMenuTriggerRef.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [inspectorMenuOpen]);

  // Esc sai do modo de escolha de qualquer lugar da tela. Sem isso, o unico
  // jeito de desistir e achar o botao do aviso — e o mapa fica preso num modo
  // que o operador nao lembra como entrou.
  useEffect(() => {
    if (!pickMode) return;
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setPickMode(null);
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [pickMode]);

  const startPick = useCallback(
    (mode: "move" | "merge") => {
      const permission =
        mode === "move" ? "table.session.transfer" : "table.session.merge";
      if (!canNow(permission)) return;
      setInspectorMenuOpen(false);
      setOperationMessage(null);
      // O painel RECOLHE: o mapa vira a tela inteira da escolha, que e o ponto
      // de usar o mapa em vez de um seletor.
      setPickMode(mode);
    },
    [canNow],
  );
  const nextWaitlist = useMemo(
    () =>
      waitlistRows.find(
        (entry) => entry.status === "WAITING" || entry.status === "CALLED",
      ) ?? null,
    [waitlistRows],
  );
  const reservationToSeat = useMemo(() => {
    if (!selectedTable || selectedTable.status !== "AVAILABLE") return null;
    const now = Date.now();
    return (
      reservationRows
        .filter((reservation) => {
          if (reservation.status !== "CONFIRMED") return false;
          if (reservation.partySize > selectedTable.capacity) return false;
          if (reservation.tableId && reservation.tableId !== selectedTable.id) {
            return false;
          }
          const startsAt = new Date(reservation.startsAt).getTime();
          return (
            startsAt >= now - 30 * 60_000 && startsAt <= now + 120 * 60_000
          );
        })
        .sort((left, right) => {
          const leftAssigned = left.tableId === selectedTable.id ? 0 : 1;
          const rightAssigned = right.tableId === selectedTable.id ? 0 : 1;
          return (
            leftAssigned - rightAssigned ||
            new Date(left.startsAt).getTime() -
              new Date(right.startsAt).getTime()
          );
        })[0] ?? null
    );
  }, [reservationRows, selectedTable]);
  const transferTargets = useMemo(
    () => tableMoveTargets(tables, selectedTableId),
    [selectedTableId, tables],
  );
  const mergeTargets = useMemo(
    () => tableMergeTargets(tables, selectedTableId),
    [selectedTableId, tables],
  );
  const pickTargets = pickMode === "move" ? transferTargets : mergeTargets;
  const eligibleTableIds = useMemo(
    () => (pickMode ? new Set(pickTargets.map((table) => table.id)) : null),
    [pickMode, pickTargets],
  );
  const operationBusy =
    demoMode ||
    callWaitlistMutation.isPending ||
    seatWaitlistMutation.isPending ||
    seatReservationMutation.isPending ||
    transferMutation.isPending ||
    mergeMutation.isPending ||
    cancelSessionMutation.isPending ||
    openSessionMutation.isPending;
  const operationError = [
    callWaitlistMutation.error,
    seatWaitlistMutation.error,
    seatReservationMutation.error,
    transferMutation.error,
    mergeMutation.error,
    cancelSessionMutation.error,
    openSessionMutation.error,
  ].find(Boolean);

  useEffect(() => {
    setOperationMessage(null);
    setOpenParty(2);
    setOpenCustomer("");
    // Fechar o drawer ou trocar de mesa cancela o modo de escolha no mapa —
    // sem estado de picking invisivel esperando o proximo clique.
    setPickMode(null);
    setInspectorMenuOpen(false);
  }, [selectedTableId]);

  // Esc/saída da tela cheia do navegador fecha o modo salão junto.
  useEffect(() => {
    if (!fsOpen) return;
    function onFullscreenChange() {
      if (!document.fullscreenElement) setFsOpen(false);
    }
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () =>
      document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, [fsOpen]);

  const radarActions = [...priorities, ...risks].slice(0, 4);

  const liveGeometry = useMemo<SalonSceneGeometry>(() => {
    return {
      width: spatialPlan.width,
      height: spatialPlan.height,
      areas: spatialPlan.areas,
      tables: spatialPlan.tables.map(({ table, ...geometry }) => ({
        id: table.id,
        ...geometry,
      })),
      objects: spatialPlan.objects.map((object) => {
        // Tipos legados/aliases viram canônicos ANTES de renderizar — as
        // variantes arquitetônicas e sinais funcionam para plantas antigas.
        const { type } = normalizeFloorObjectType(object.type);
        return {
          id: object.id,
          type,
          label: object.label,
          x: object.x,
          y: object.y,
          width: object.width,
          height: object.height,
          rotation: object.rotation,
          synthetic: object.synthetic,
          signal: null,
        };
      }),
    };
  }, [spatialPlan]);

  const liveObjectSignals = useMemo(() => {
    const signals = new Map<string, SalonSceneObjectSignal>();
    for (const object of spatialPlan.objects) {
      const { type } = normalizeFloorObjectType(object.type);
      const signal =
        type === "bar"
          ? cockpit.areaSignals.bar
          : type === "kitchen"
            ? cockpit.areaSignals.kitchen
            : type === "cashier"
              ? cockpit.areaSignals.cashier
              : type === "entrance" || type === "door"
                ? cockpit.areaSignals.entrance
                : null;
      if (signal) {
        signals.set(object.id, {
          value: signal.value,
          detail: signal.detail,
        });
      }
    }
    return signals;
  }, [cockpit.areaSignals, spatialPlan.objects]);

  // Rastros breves (≤8s) mesa→cozinha/caixa no modo Fluxo; um timeout único
  // poda os expirados sem re-render contínuo.
  const [trailTick, setTrailTick] = useState(0);
  const flowTrails = useMemo(() => {
    // Fluxos breves valem em TODOS os modos (pedido→cozinha, conta→caixa).
    void trailTick;
    const cutoff = Date.now() - 8_000;
    const kitchen = liveGeometry.objects.find(
      (object) => object.type === "kitchen",
    );
    const cashier = liveGeometry.objects.find(
      (object) => object.type === "cashier",
    );
    const trails: { id: string; fromTableId: string; toObjectId: string }[] =
      [];
    for (const entry of recentFlow) {
      if (entry.at < cutoff) continue;
      const target =
        entry.kind === "pay" || entry.kind === "closed"
          ? cashier
          : entry.kind === "order" || entry.kind === "ready"
            ? kitchen
            : null;
      if (target) {
        trails.push({
          id: entry.id,
          fromTableId: entry.tableId,
          toObjectId: target.id,
        });
      }
    }
    return trails;
  }, [recentFlow, liveGeometry.objects, trailTick]);

  useEffect(() => {
    if (flowTrails.length === 0) return;
    const timer = window.setTimeout(() => setTrailTick((n) => n + 1), 8_400);
    return () => window.clearTimeout(timer);
  }, [flowTrails]);

  const liveTelemetry = useMemo(() => {
    const telemetry = new Map<string, SalonTableTelemetry>();
    for (const { table, meta, risk, heat, prediction } of rows) {
      const occupied = meta.occupied;

      // Segunda linha do nó, por estado (spec): livre = lugares; aguardando =
      // tempo; produção/pronto = etapa; conta = valor; limpeza/bloqueio = puro.
      const openOrders =
        table.sessions?.find((session) => session.status === "OPEN")?.orders ??
        [];
      const producing = openOrders.some(
        (order) =>
          order.status === "SENT" ||
          order.status === "IN_PREPARATION" ||
          order.status === "PARTIALLY_READY",
      );
      const readyToServe = openOrders.some((order) => order.status === "READY");
      let detailLabel: string;
      // Estado OPERACIONAL (inclui produção/pronto): dirige cor, ícone e texto.
      let stateKey: SalonTableTelemetry["stateKey"];
      let stateLabel = statusLabelOf(t, table.status);
      if (table.status === "AVAILABLE") {
        detailLabel = t("floor.scene.seats", { count: table.capacity });
        stateKey = "free";
      } else if (table.status === "WAITING_SERVICE") {
        detailLabel = `${meta.elapsedLabel}`;
        stateKey = "waiting";
      } else if (table.status === "WAITING_PAYMENT") {
        detailLabel = `${formatCurrency(meta.billCents)} · ${meta.elapsedLabel}`;
        stateKey = "payment";
      } else if (occupied && readyToServe) {
        detailLabel = showTimers ? meta.elapsedLabel : "";
        stateKey = "ready";
        stateLabel = t("floor.state.ready");
      } else if (occupied && producing) {
        detailLabel = showTimers ? meta.elapsedLabel : "";
        stateKey = "producing";
        stateLabel = t("floor.state.producing");
      } else if (occupied) {
        detailLabel = `${showTimers ? `${meta.elapsedLabel} · ` : ""}${formatCurrency(meta.billCents)}`;
        stateKey = "occupied";
      } else if (table.status === "DIRTY") {
        detailLabel = statusLabelOf(t, table.status);
        stateKey = "cleaning";
      } else if (table.status === "BLOCKED") {
        detailLabel = statusLabelOf(t, table.status);
        stateKey = "blocked";
      } else {
        detailLabel = statusLabelOf(t, table.status);
        stateKey = "occupied";
      }

      telemetry.set(table.id, {
        id: table.id,
        code: table.code,
        name: table.name ?? t("floor.common.table", { code: table.code }),
        areaName: table.floorArea?.name ?? t("floor.common.mainArea"),
        statusKey: table.status.toLowerCase().replaceAll("_", "-"),
        statusLabel: stateLabel,
        stateKey,
        tone: stateToneVar[stateKey],
        capacity: table.capacity,
        partySize: meta.partySize || 0,
        elapsedLabel: meta.elapsedLabel,
        billLabel: formatCurrency(meta.billCents),
        detailLabel,
        occupied,
        free: table.status === "AVAILABLE",
        attention:
          table.status === "WAITING_SERVICE" ||
          table.status === "WAITING_PAYMENT" ||
          (occupied && meta.orders === 0 && meta.elapsedMin > 7),
        riskLevel: risk.level,
        riskScore: risk.score,
        heat,
        predictionLabel: prediction?.label ?? null,
        customerName: table.sessions?.[0]?.customer?.name ?? null,
        showTimer: showTimers,
        showCustomer: showCustomerName,
        ai: aiTableIds.has(table.id),
        reserved: showReservationBadges && reservedTableIds.has(table.id),
      });
    }
    return telemetry;
  }, [
    aiTableIds,
    reservedTableIds,
    rows,
    showCustomerName,
    showReservationBadges,
    showTimers,
    t,
  ]);

  // Spotlight: mesas fora do foco/filtros ficam esmaecidas (nunca somem).
  const dimmedTableIds = useMemo(() => {
    const dimmed = new Set<string>();

    // Mover/juntar: enquanto o mapa e o seletor, os filtros normais saem de
    // cena e so a elegibilidade decide. Esmaecer as inelegiveis e METADE da
    // mensagem; a outra e o anel de `is-eligible` nas que servem.
    if (eligibleTableIds) {
      for (const { table } of rows) {
        if (table.id !== selectedTableId && !eligibleTableIds.has(table.id)) {
          dimmed.add(table.id);
        }
      }
      return dimmed;
    }

    for (const { table, meta, risk } of rows) {
      if (
        focusMode !== "all" &&
        !tableMatchesFocus(focusMode, table, meta, risk.level)
      ) {
        dimmed.add(table.id);
        continue;
      }
      if (
        extraFloor.areaId !== "ALL" &&
        table.floorAreaId !== extraFloor.areaId
      ) {
        dimmed.add(table.id);
        continue;
      }
      if (
        extraFloor.minOpenMin > 0 &&
        (!meta.occupied || meta.elapsedMin < extraFloor.minOpenMin)
      ) {
        dimmed.add(table.id);
        continue;
      }
      if (
        extraFloor.minBillCents > 0 &&
        meta.billCents < extraFloor.minBillCents
      ) {
        dimmed.add(table.id);
        continue;
      }
      // Modo Riscos: só as mesas com prioridade real permanecem em destaque.
      if (
        viewMode === "xray" &&
        risk.level === "calm" &&
        table.status !== "WAITING_SERVICE" &&
        table.status !== "WAITING_PAYMENT" &&
        table.status !== "DIRTY"
      ) {
        dimmed.add(table.id);
      }
    }
    return dimmed;
  }, [
    focusMode,
    rows,
    extraFloor,
    viewMode,
    eligibleTableIds,
    selectedTableId,
  ]);

  const focusCounts = useMemo(() => {
    const counts: Record<SalonFocus, number> = {
      all: rows.length,
      free: 0,
      occupied: 0,
      service: 0,
      producing: 0,
      payment: 0,
      cleaning: 0,
      action: 0,
    };
    for (const { table, meta, risk } of rows) {
      for (const focus of SALON_FOCUSES) {
        if (
          focus !== "all" &&
          tableMatchesFocus(focus, table, meta, risk.level)
        ) {
          counts[focus] += 1;
        }
      }
    }
    return counts;
  }, [rows]);

  const floorAreas = useMemo(() => {
    const areas = new Map<string, string>();
    for (const table of tables) {
      if (table.floorAreaId) {
        areas.set(
          table.floorAreaId,
          table.floorArea?.name ?? t("floor.common.mainArea"),
        );
      }
    }
    return [...areas.entries()].map(([id, name]) => ({ id, name }));
  }, [tables, t]);

  const extraFloorCount =
    (extraFloor.areaId !== "ALL" ? 1 : 0) +
    (extraFloor.minOpenMin > 0 ? 1 : 0) +
    (extraFloor.minBillCents > 0 ? 1 : 0);

  // Visualização em lista: ordenação operacional escolhida pelo supervisor.
  const listRows = useMemo(() => {
    const sorted = [...rows];
    switch (listSort) {
      case "wait":
        sorted.sort(
          (a, b) =>
            Number(b.table.status === "WAITING_SERVICE") -
              Number(a.table.status === "WAITING_SERVICE") ||
            b.meta.elapsedMin - a.meta.elapsedMin,
        );
        break;
      case "open":
        sorted.sort((a, b) => b.meta.elapsedMin - a.meta.elapsedMin);
        break;
      case "payment":
        sorted.sort(
          (a, b) =>
            Number(b.table.status === "WAITING_PAYMENT") -
              Number(a.table.status === "WAITING_PAYMENT") ||
            b.meta.elapsedMin - a.meta.elapsedMin,
        );
        break;
      case "bill":
        sorted.sort((a, b) => b.meta.billCents - a.meta.billCents);
        break;
      default:
        break;
    }
    return sorted;
  }, [rows, listSort]);

  /*
   * O CLIQUE NO MAPA E A ESCOLHA DO DESTINO.
   *
   * Duas correcoes em relacao ao modo antigo:
   *
   * 1. Tocar numa mesa INELEGIVEL nao cancela mais o modo. Antes o
   *    `setMergePicking(false)` rodava antes da validacao, entao errar o alvo
   *    derrubava a operacao em silencio e o proximo toque ja selecionava outra
   *    mesa — o operador nao tinha como saber o que aconteceu.
   * 2. A permissao e relida AQUI, no toque, e nao no render que desenhou o
   *    item do menu.
   */
  const handleSceneSelect = useCallback(
    (tableId: string | null) => {
      if (pickMode) {
        if (!tableId) return;
        if (!selectedSessionId || !selectedTable) {
          setPickMode(null);
          return;
        }
        const pool = pickMode === "move" ? transferTargets : mergeTargets;
        const target = pool.find((table) => table.id === tableId);
        if (!target) return;

        if (pickMode === "move") {
          if (!canNow("table.session.transfer")) {
            setPickMode(null);
            return;
          }
          setPickMode(null);
          setMoveConfirm({
            fromCode: selectedTable.code,
            toCode: target.code,
            toTableId: target.id,
            sessionId: selectedSessionId,
          });
          return;
        }

        if (!canNow("table.session.merge")) {
          setPickMode(null);
          return;
        }
        const targetSessionId = openSessionOfTable(target)?.id;
        if (!targetSessionId) return;
        setPickMode(null);
        setMergeConfirm({
          fromCode: selectedTable.code,
          toCode: target.code,
          sourceSessionId: selectedSessionId,
          targetSessionId,
        });
        return;
      }
      setSelectedTableId(tableId);
    },
    [
      canNow,
      pickMode,
      selectedSessionId,
      selectedTable,
      transferTargets,
      mergeTargets,
    ],
  );

  const normalizedLocatorQuery = locatorQuery
    .trim()
    .toLocaleLowerCase(regionalization!.locale)
    .replace(/^mesa\s+/, "");
  const locatorResults = useMemo(() => {
    const candidates = rows.filter(({ table }) => {
      if (!normalizedLocatorQuery) return true;
      const sessions = table.sessions ?? [];
      const searchable = [
        table.code,
        table.name,
        table.floorArea?.name,
        statusLabelOf(t, table.status),
        ...sessions.flatMap((session) => [
          session.id,
          session.waiterId,
          session.customer?.name,
          session.bill?.id,
          ...(session.orders ?? []).flatMap((order) => [
            order.id,
            order.status,
          ]),
        ]),
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase(regionalization!.locale);
      return searchable.includes(normalizedLocatorQuery);
    });
    return candidates.slice(0, 8);
  }, [normalizedLocatorQuery, regionalization, rows, t]);

  const closeLocator = useCallback(() => {
    setLocatorOpen(false);
    setLocatorQuery("");
    setLocatorActiveIndex(0);
    window.requestAnimationFrame(() => {
      const target = locatorReturnFocusRef.current ?? moreTriggerRef.current;
      target?.focus({ preventScroll: true });
      locatorReturnFocusRef.current = null;
    });
  }, []);

  const locateTable = useCallback(
    (tableId: string) => {
      setSurfaceMode("spatial");
      setSelectedTableId(tableId);
      setLocateRequest((current) => ({
        tableId,
        nonce: (current?.nonce ?? 0) + 1,
      }));
      closeLocator();
    },
    [closeLocator],
  );

  useDialogLifecycle(locatorRef, closeLocator, locatorOpen);

  useEffect(() => {
    const openLocator = (event: KeyboardEvent) => {
      const target = event.target;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      const commandShortcut =
        (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
      if ((event.key !== "/" || isTyping) && !commandShortcut) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      locatorReturnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : moreTriggerRef.current;
      setMoreMenuOpen(false);
      setLocatorOpen(true);
    };
    window.addEventListener("keydown", openLocator, { capture: true });
    return () =>
      window.removeEventListener("keydown", openLocator, { capture: true });
  }, []);

  return (
    <RemoteDataBoundary
      state={mapState}
      updatedAt={activeMapUpdatedAt}
      surface="salon-floor-map"
      onRetry={onRetryActiveMap}
      blockInteractionWhenStale
      empty={
        <section className="panel panel-large floor-page-panel" role="status">
          <div className="empty-state floor-empty-state">
            <strong>{t("floor.canvas.warning.title")}</strong>
            <p>{t("floor.canvas.warning.body")}</p>
            {canEdit && (
              <button
                type="button"
                className="map-action-button is-primary"
                onClick={onEditMap}
              >
                {t("floor.canvas.warning.cta")}
              </button>
            )}
          </div>
        </section>
      }
    >
      <div
        className={`salon-page ros-floor-v2 ros-floor-v3 view-${viewMode}`}
        data-ui-version="4"
      >
        {/*
          Fontes AUXILIARES so anunciam desfecho (falha, indisponivel, stale)
          — nunca o proprio carregamento. A faixa de "carregando" destas
          fontes aparecia por ~1s no boot e sumia, roubando ~76px do mapa nos
          dois sentidos: CLS acima do orcamento e re-fit da camera. O mapa,
          fonte primaria, ja comunica o proprio loading no boundary externo.
        */}
        <div className="salon-remote-source-notices" aria-live="polite">
          <RemoteDataGroup
            layout="parallel"
            sources={[
              {
                state: reservationsState,
                updatedAt: reservationsQuery.dataUpdatedAt,
                surface: "salon-reservations",
                onRetry: () => reservationsQuery.refetch(),
                enabled:
                  reservationsSourceEnabled &&
                  reservationsState !== "ready" &&
                  reservationsState !== "ready-empty" &&
                  reservationsState !== "initial-loading",
              },
              {
                state: waitlistState,
                updatedAt: waitlistQuery.dataUpdatedAt,
                surface: "salon-waitlist",
                onRetry: () => waitlistQuery.refetch(),
                enabled:
                  waitlistSourceEnabled &&
                  waitlistState !== "ready" &&
                  waitlistState !== "ready-empty" &&
                  waitlistState !== "initial-loading",
              },
              {
                state: aiState,
                updatedAt: aiUpdatedAt,
                surface: "salon-assistant",
                onRetry: () =>
                  Promise.all(aiSignals.map((query) => query.refetch())),
                enabled:
                  aiSourceEnabled &&
                  aiState !== "ready" &&
                  aiState !== "ready-empty" &&
                  aiState !== "initial-loading",
              },
            ]}
          >
            {null}
          </RemoteDataGroup>
        </div>
        {/* Um unico comando espacial; o titulo da rota permanece no AppShell. */}
        <div
          className="salon-controlbar"
          aria-label={t("floor.controls.toolbarAria")}
        >
          <div className="salon-controlbar-actions">
            <div
              className="ds-tabs"
              role="radiogroup"
              aria-label={t("floor.controls.layerAria")}
              aria-orientation="horizontal"
            >
              <button
                type="button"
                id="salon-view-mode-operation"
                title={t("floor.controls.modeNow")}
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
                {t("floor.controls.modeNow")}
              </button>
              <button
                type="button"
                id="salon-view-mode-xray"
                title={t("floor.controls.modeRisks")}
                role="radio"
                aria-checked={viewMode === "xray"}
                tabIndex={viewMode === "xray" ? 0 : -1}
                className={viewMode === "xray" ? "ds-tab is-active" : "ds-tab"}
                onClick={() => setViewMode("xray")}
                onKeyDown={(event) => handleViewModeKeyDown(event, "xray")}
              >
                <ScanLine size={14} />
                {t("floor.controls.modeRisks")}
              </button>
              <button
                type="button"
                id="salon-view-mode-heatmap"
                title={t("floor.controls.modeFlow")}
                role="radio"
                aria-checked={viewMode === "heatmap"}
                tabIndex={viewMode === "heatmap" ? 0 : -1}
                className={
                  viewMode === "heatmap" ? "ds-tab is-active" : "ds-tab"
                }
                onClick={() => setViewMode("heatmap")}
                onKeyDown={(event) => handleViewModeKeyDown(event, "heatmap")}
              >
                <Flame size={14} />
                {t("floor.controls.modeFlow")}
              </button>
            </div>

            {viewMode === "heatmap" && (
              <div
                className="ds-tabs salon-heat-filter"
                role="radiogroup"
                aria-label={t("floor.controls.heatAria")}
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
                    className={
                      heatMode === mode ? "ds-tab is-active" : "ds-tab"
                    }
                    onClick={() => setHeatMode(mode)}
                    onKeyDown={(event) => handleHeatModeKeyDown(event, mode)}
                  >
                    {heatModeLabel[mode]}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Ações espaciais essenciais; o restante vive em "Mais". */}
          <div className="salon-command-actions">
            <button
              type="button"
              className="ds-btn ds-btn-secondary ds-btn-md salon-fit-action"
              title={t("floor.scene.fit")}
              aria-label={t("floor.scene.fit")}
              onClick={() => setFitNonce((n) => n + 1)}
            >
              <Scan size={15} />
              <span>{t("floor.scene.fit")}</span>
            </button>
            {/* "Editar planta" é ação SECUNDÁRIA: vive no menu Mais. */}
            <div className="salon-more-anchor">
              <button
                ref={moreTriggerRef}
                type="button"
                className="ds-btn ds-btn-secondary ds-btn-md is-icon"
                aria-label={t("floor.controls.more")}
                aria-expanded={moreMenuOpen}
                onClick={() => setMoreMenuOpen((current) => !current)}
              >
                <MoreHorizontal size={16} />
              </button>
              {moreMenuOpen && (
                <div
                  className="salon-more-menu"
                  role="menu"
                  aria-label={t("floor.controls.more")}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      locatorReturnFocusRef.current = moreTriggerRef.current;
                      setMoreMenuOpen(false);
                      setLocatorOpen(true);
                    }}
                  >
                    <Search size={14} />
                    {t("floor.locator.open", "Localizar mesa")}
                    <kbd>⌘K</kbd>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={surfaceMode === "spatial"}
                    onClick={() => {
                      setSurfaceMode("spatial");
                      setMoreMenuOpen(false);
                    }}
                  >
                    <MapIcon size={14} />
                    {t("floor.controls.plan")}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={surfaceMode === "list"}
                    onClick={() => {
                      setSurfaceMode("list");
                      setMoreMenuOpen(false);
                    }}
                  >
                    <List size={14} />
                    {t("floor.controls.list")}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-expanded={filtersRowOpen}
                    onClick={() => {
                      setFiltersRowOpen((current) => !current);
                      setMoreMenuOpen(false);
                    }}
                  >
                    <Filter size={14} />
                    {focusMode !== "all" || extraFloorCount > 0
                      ? t("floor.extraFilters.count", {
                          count:
                            (focusMode !== "all" ? 1 : 0) + extraFloorCount,
                        })
                      : t("floor.extraFilters.label")}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setFsOpen(true);
                      const root = document.documentElement;
                      if (
                        !document.fullscreenElement &&
                        root.requestFullscreen
                      ) {
                        void root.requestFullscreen().catch(() => undefined);
                      }
                    }}
                  >
                    <Maximize2 size={14} />
                    {t("floor.fs.enter")}
                  </button>
                  {radarActions.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        openMovementQueue();
                      }}
                    >
                      <ScanLine size={14} />
                      {t("floor.drawer.fullQueue")}
                    </button>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onEditMap();
                      }}
                    >
                      <Edit3 size={14} />
                      {t("floor.controls.editPlan")}
                    </button>
                  )}
                  {/* Demonstração fora da produção: só DEV (ou para SAIR dela). */}
                  {(import.meta.env.DEV || demoMode) && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const params = new URLSearchParams(
                          window.location.search,
                        );
                        if (demoMode) params.delete("demo");
                        else params.set("demo", "1");
                        const query = params.toString();
                        window.location.assign(
                          `${window.location.pathname}${query ? `?${query}` : ""}`,
                        );
                      }}
                    >
                      <Sparkles size={14} />
                      {demoMode ? t("floor.demo.exit") : t("floor.demo.enter")}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Linha 2 — SÓ ao clicar em Filtros: reserva espaço real (slide),
            nunca um overlay sobre a planta. */}
          {filtersRowOpen && (
            <div className="salon-filters-row">
              <div
                className="salon-focus-chips is-inline"
                role="radiogroup"
                aria-label={t("floor.focus.aria")}
              >
                {SALON_FOCUSES.map((focus) => {
                  const count = focus === "all" ? 0 : focusCounts[focus];
                  return (
                    <button
                      key={focus}
                      type="button"
                      role="radio"
                      aria-checked={focusMode === focus}
                      className={`salon-focus-chip${focusMode === focus ? " is-active" : ""}`}
                      onClick={() => setFocusMode(focus)}
                    >
                      {t(`floor.focus.${focus}`)}
                      {count > 0 && <b>{count}</b>}
                    </button>
                  );
                })}
              </div>

              <div className="salon-filters-extras">
                <select
                  value={extraFloor.areaId}
                  aria-label={t("floor.extraFilters.area")}
                  onChange={(event) =>
                    setExtraFloor((current) => ({
                      ...current,
                      areaId: event.target.value,
                    }))
                  }
                >
                  <option value="ALL">
                    {t("floor.extraFilters.allAreas")}
                  </option>
                  {floorAreas.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </select>
                <select
                  value={extraFloor.minOpenMin}
                  aria-label={t("floor.extraFilters.openTime")}
                  onChange={(event) =>
                    setExtraFloor((current) => ({
                      ...current,
                      minOpenMin: Number(event.target.value),
                    }))
                  }
                >
                  <option value={0}>
                    {t("floor.extraFilters.openTime")}:{" "}
                    {t("floor.extraFilters.any")}
                  </option>
                  <option value={15}>
                    {t("floor.extraFilters.over", { minutes: 15 })}
                  </option>
                  <option value={30}>
                    {t("floor.extraFilters.over", { minutes: 30 })}
                  </option>
                  <option value={60}>
                    {t("floor.extraFilters.over", { minutes: 60 })}
                  </option>
                </select>
                <select
                  value={extraFloor.minBillCents}
                  aria-label={t("floor.extraFilters.spend")}
                  onChange={(event) =>
                    setExtraFloor((current) => ({
                      ...current,
                      minBillCents: Number(event.target.value),
                    }))
                  }
                >
                  <option value={0}>
                    {t("floor.extraFilters.spend")}:{" "}
                    {t("floor.extraFilters.any")}
                  </option>
                  <option value={5_000}>{formatCurrency(5_000)}+</option>
                  <option value={10_000}>{formatCurrency(10_000)}+</option>
                  <option value={20_000}>{formatCurrency(20_000)}+</option>
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setExtraFloor(SALON_EXTRA_DEFAULTS);
                    setFocusMode("all");
                  }}
                >
                  {t("floor.extraFilters.clear")}
                </button>
              </div>
            </div>
          )}
        </div>

        {demoMode && (
          <span className="salon-demo-chip is-standalone" role="status">
            <Sparkles size={12} aria-hidden="true" />
            {t("floor.demo.banner")}
          </span>
        )}

        {locatorOpen && (
          <div
            className="salon-locator-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) closeLocator();
            }}
          >
            <section
              ref={locatorRef}
              className="salon-locator"
              role="dialog"
              aria-modal="true"
              aria-labelledby="salon-locator-title"
              tabIndex={-1}
            >
              <header>
                <span>
                  <Search size={17} aria-hidden="true" />
                  <strong id="salon-locator-title">
                    {t("floor.locator.title", "Localizar mesa")}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={closeLocator}
                  aria-label={t("floor.locator.close", "Fechar localizador")}
                >
                  <X size={17} aria-hidden="true" />
                </button>
              </header>
              <label className="salon-locator-field">
                <span className="sr-only">
                  {t("floor.locator.inputLabel", "Buscar mesa")}
                </span>
                <Search size={16} aria-hidden="true" />
                <input
                  data-autofocus
                  type="search"
                  role="combobox"
                  value={locatorQuery}
                  placeholder={t(
                    "floor.locator.placeholder",
                    "Código, nome, cliente, pedido ou status",
                  )}
                  autoComplete="off"
                  aria-expanded="true"
                  aria-autocomplete="list"
                  aria-controls="salon-locator-results"
                  aria-activedescendant={
                    locatorResults[locatorActiveIndex]
                      ? `salon-locator-result-${locatorResults[locatorActiveIndex].table.id}`
                      : undefined
                  }
                  onChange={(event) => {
                    setLocatorQuery(event.target.value);
                    setLocatorActiveIndex(0);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setLocatorActiveIndex((current) =>
                        locatorResults.length === 0
                          ? 0
                          : (current + 1) % locatorResults.length,
                      );
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setLocatorActiveIndex((current) =>
                        locatorResults.length === 0
                          ? 0
                          : (current - 1 + locatorResults.length) %
                            locatorResults.length,
                      );
                    } else if (
                      event.key === "Enter" &&
                      locatorResults[locatorActiveIndex]
                    ) {
                      event.preventDefault();
                      locateTable(locatorResults[locatorActiveIndex].table.id);
                    }
                  }}
                />
                <kbd>ESC</kbd>
              </label>
              <div
                id="salon-locator-results"
                className="salon-locator-results"
                role="listbox"
                aria-label={t("floor.locator.results", "Resultados de mesas")}
              >
                {locatorResults.map(({ table, meta }, index) => (
                  <button
                    key={table.id}
                    id={`salon-locator-result-${table.id}`}
                    type="button"
                    role="option"
                    aria-selected={index === locatorActiveIndex}
                    className={index === locatorActiveIndex ? "is-active" : ""}
                    onMouseEnter={() => setLocatorActiveIndex(index)}
                    onClick={() => locateTable(table.id)}
                  >
                    <span className="salon-locator-code">{table.code}</span>
                    <span>
                      <strong>
                        {table.name ??
                          t("floor.common.table", { code: table.code })}
                      </strong>
                      <small>
                        {table.floorArea?.name ?? t("floor.common.mainArea")}
                      </small>
                    </span>
                    <span className="salon-locator-status">
                      <i
                        aria-hidden="true"
                        style={{
                          background: statusToneVar[table.status],
                        }}
                      />
                      {statusLabelOf(t, table.status)}
                      {meta.occupied ? ` · ${meta.elapsedLabel}` : ""}
                    </span>
                  </button>
                ))}
                {locatorResults.length === 0 && (
                  <p role="status">
                    {t(
                      "floor.locator.empty",
                      "Nenhuma mesa corresponde a esta busca.",
                    )}
                  </p>
                )}
              </div>
              <footer>
                <span>
                  <kbd>↑</kbd>
                  <kbd>↓</kbd>
                  {t("floor.locator.navigate", "navegar")}
                </span>
                <span>
                  <kbd>↵</kbd>
                  {t("floor.locator.select", "selecionar")}
                </span>
              </footer>
            </section>
          </div>
        )}

        <div className="salon-body">
          {/* Piso do salao */}
          <section className="salon-floor">
            <div className="salon-floor-head">
              <div className="salon-floor-kicker">
                <span className="salon-blip" aria-hidden="true" />
                <span>
                  <strong>{layoutName}</strong>
                  <small>
                    {t("floor.head.anchored", {
                      count: spatialPlan.persistedTableCount,
                    })}
                    {spatialPlan.projectedTableCount > 0
                      ? ` · ${t("floor.head.awaiting", { count: spatialPlan.projectedTableCount })}`
                      : ` · ${t("floor.head.synced")}`}
                  </small>
                </span>
              </div>
              <div className="salon-floor-head-tools">
                {occupancyForecast && occupancyForecast.fillsInMin !== null && (
                  <div className="salon-forecast">
                    <BrainCircuit size={15} aria-hidden="true" />
                    <span>
                      <strong>
                        {t("floor.head.forecastCapacity", {
                          minutes: occupancyForecast.fillsInMin,
                        })}
                      </strong>
                      <small>
                        {t("floor.head.forecastConfidence", {
                          percent: Math.round(
                            occupancyForecast.confidence * 100,
                          ),
                        })}
                      </small>
                    </span>
                  </div>
                )}
                <div className="salon-occ">
                  <div className="salon-occ-copy">
                    <strong>
                      {t("floor.head.occupied", {
                        percent: kpis.occupancyPct,
                      })}
                    </strong>
                    <span>{freeLabel}</span>
                  </div>
                  <div
                    className="salon-occ-bar"
                    role="progressbar"
                    aria-valuenow={kpis.occupancyPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={t("floor.head.occupancyAria")}
                  >
                    <i style={{ width: `${kpis.occupancyPct}%` }} />
                  </div>
                </div>
              </div>
            </div>

            {/* Escolher o destino no mapa exige VER o mapa: o painel recolhe. */}
            {selectedTable &&
              selectedRow &&
              !isMovementQueueOpen &&
              !pickMode && (
                <aside
                  className="salon-table-drawer"
                  data-floor-inspector={selectedTable.id}
                  role="dialog"
                  aria-label={t("floor.operations.aria", {
                    table: selectedTable.name ?? selectedTable.code,
                  })}
                >
                  <header className="salon-table-drawer-head">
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
                    <span className="salon-table-drawer-title">
                      <small>{selectedStatus}</small>
                      <strong>
                        {selectedTable.name ??
                          t("floor.common.table", { code: selectedTable.code })}
                      </strong>
                      {selectedCustomer && <span>{selectedCustomer}</span>}
                    </span>
                    {/*
                    AS ACOES RARAS SAEM DO CORPO DO PAINEL.

                    Mover, juntar, bloquear e cancelar sao decisoes de excecao;
                    quando ficavam lado a lado com "Adicionar pedido", tudo
                    parecia ter o mesmo peso e o operador precisava LER a tela
                    inteira para achar o passo obvio. Aqui elas continuam a um
                    toque de distancia, mas fora da disputa visual.
                  */}
                    <div className="salon-inspector-menu-anchor">
                      <button
                        ref={inspectorMenuTriggerRef}
                        type="button"
                        className="salon-inspector-menu-trigger"
                        aria-label={t("floor.inspector.menu")}
                        aria-haspopup="menu"
                        aria-expanded={inspectorMenuOpen}
                        onClick={() =>
                          setInspectorMenuOpen((current) => !current)
                        }
                      >
                        <MoreHorizontal size={16} />
                      </button>
                      {inspectorMenuOpen && (
                        <div
                          ref={inspectorMenuRef}
                          className="salon-inspector-menu"
                          role="menu"
                          aria-label={t("floor.inspector.menuSection")}
                        >
                          {selectedSessionId &&
                            can("table.session.transfer") && (
                              <button
                                type="button"
                                role="menuitem"
                                disabled={
                                  operationBusy || transferTargets.length === 0
                                }
                                onClick={() => startPick("move")}
                              >
                                <Move size={14} aria-hidden="true" />
                                {transferTargets.length === 0
                                  ? t("floor.pick.noneMove")
                                  : t("floor.inspector.move")}
                              </button>
                            )}
                          {selectedSessionId &&
                            can("table.session.merge") &&
                            tableCanBeMergedAway(selectedTable) && (
                              <button
                                type="button"
                                role="menuitem"
                                disabled={
                                  operationBusy || mergeTargets.length === 0
                                }
                                onClick={() => startPick("merge")}
                              >
                                <Link2 size={14} aria-hidden="true" />
                                {mergeTargets.length === 0
                                  ? t("floor.pick.noneMerge")
                                  : t("floor.inspector.merge")}
                              </button>
                            )}
                          {(selectedTable.status === "OCCUPIED" ||
                            selectedTable.status === "ORDER_IN_PROGRESS" ||
                            selectedTable.status === "WAITING_SERVICE") && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={operationBusy}
                              onClick={() => {
                                setInspectorMenuOpen(false);
                                void onChangeStatus(
                                  selectedTable,
                                  "WAITING_PAYMENT",
                                );
                              }}
                            >
                              {t("floor.inspector.requestBill")}
                            </button>
                          )}
                          {selectedTable.status === "AVAILABLE" && (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={operationBusy}
                              onClick={() => {
                                setInspectorMenuOpen(false);
                                void onChangeStatus(selectedTable, "BLOCKED");
                              }}
                            >
                              {t("floor.inspector.block")}
                            </button>
                          )}
                          {can("bill.view") && (
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setInspectorMenuOpen(false);
                                setLastBillTableId(selectedTable.id);
                              }}
                            >
                              {t("floor.inspector.lastBill")}
                            </button>
                          )}
                          {/*
                          O servidor so aceita cancelar sessao SEM pedido
                          enviado (table-sessions.service.ts). Oferecer sempre
                          seria prometer um gesto que volta 400 — e justamente
                          na mesa que ja tem consumo.
                        */}
                          {selectedSessionId &&
                            can("table.session.close") &&
                            selectedImpact &&
                            selectedImpact.orders === 0 &&
                            selectedImpact.paidCents === 0 && (
                              <button
                                type="button"
                                role="menuitem"
                                className="is-danger"
                                disabled={operationBusy}
                                onClick={() => {
                                  setInspectorMenuOpen(false);
                                  setCancelConfirm({
                                    tableLabel:
                                      selectedTable.name ?? selectedTable.code,
                                    sessionId: selectedSessionId,
                                  });
                                }}
                              >
                                {t("floor.inspector.cancelSession")}
                              </button>
                            )}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      className="salon-context-close"
                      data-floor-inspector-close
                      onClick={() => setSelectedTableId(null)}
                      aria-label={t("floor.drawer.closeContext")}
                    >
                      <X size={16} />
                    </button>
                  </header>

                  <div className="salon-context-metrics">
                    <span>
                      <small>{t("floor.common.peopleLabel")}</small>
                      <strong>
                        {selectedRow.meta.partySize || 0}/
                        {selectedTable.capacity}
                      </strong>
                    </span>
                    <span>
                      <small>{t("floor.common.timeLabel")}</small>
                      <strong>
                        {selectedRow.meta.occupied
                          ? selectedRow.meta.elapsedLabel
                          : t("floor.common.freeLabel")}
                      </strong>
                    </span>
                    <span>
                      <small>{t("floor.common.billLabel")}</small>
                      <strong>
                        {formatCurrency(selectedRow.meta.billCents)}
                      </strong>
                    </span>
                  </div>

                  {(() => {
                    const openSession = selectedTable.sessions?.find(
                      (session) => session.status === "OPEN",
                    );
                    const orders = openSession?.orders ?? [];
                    if (orders.length === 0) return null;
                    const producing = orders.some(
                      (order) =>
                        order.status === "SENT" ||
                        order.status === "IN_PREPARATION" ||
                        order.status === "PARTIALLY_READY",
                    );
                    const ready = orders.some(
                      (order) => order.status === "READY",
                    );
                    return (
                      <p className="salon-table-drawer-orders">
                        <strong>
                          {t("floor.drawerCtx.orders", {
                            count: orders.length,
                          })}
                        </strong>
                        <span>
                          {ready
                            ? t("floor.drawerCtx.ready")
                            : producing
                              ? t("floor.drawerCtx.producing")
                              : t("floor.drawerCtx.served")}
                        </span>
                      </p>
                    );
                  })()}

                  {selectedTable.status === "AVAILABLE" &&
                  can("table.session.open") ? (
                    <div className="salon-quick-open">
                      <strong>{t("floor.quickOpen.title")}</strong>
                      <div className="salon-quick-open-party">
                        <span>{t("floor.quickOpen.people")}</span>
                        <button
                          type="button"
                          aria-label={t("floor.quickOpen.less")}
                          disabled={openParty <= 1}
                          onClick={() =>
                            setOpenParty((n) => Math.max(1, n - 1))
                          }
                        >
                          <Minus size={14} />
                        </button>
                        <b>{openParty}</b>
                        <button
                          type="button"
                          aria-label={t("floor.quickOpen.more")}
                          disabled={openParty >= selectedTable.capacity}
                          onClick={() =>
                            setOpenParty((n) =>
                              Math.min(selectedTable.capacity, n + 1),
                            )
                          }
                        >
                          <Plus size={14} />
                        </button>
                        <small>
                          {t("floor.quickOpen.capacity", {
                            count: selectedTable.capacity,
                          })}
                        </small>
                      </div>
                      <input
                        type="text"
                        value={openCustomer}
                        maxLength={80}
                        placeholder={t("floor.quickOpen.customer")}
                        onChange={(event) =>
                          setOpenCustomer(event.target.value)
                        }
                      />
                    </div>
                  ) : null}

                  {/*
                  UMA ACAO PRINCIPAL, E ELA MUDA COM O ESTADO.

                  O rotulo carrega o numero ("Revisar e enviar 2 itens") ou o
                  valor ("Receber R$ 27,50 restantes") porque e isso que o
                  operador confere antes de tocar. `count` vai SEMPRE junto do
                  plural: sem ele o i18next devolve a variante `_other` e a tela
                  escreve "1 itens".
                */}
                  {primary && (
                    <button
                      type="button"
                      data-floor-primary-action={primary.state}
                      className="salon-inspector-primary"
                      disabled={operationBusy || !primary.action.allowed}
                      onClick={runPrimaryAction}
                    >
                      {t(primary.action.labelKey, {
                        count: primary.action.count ?? 0,
                        amount: formatCurrency(primary.action.amountCents ?? 0),
                      })}
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  )}

                  {primary && !primary.action.allowed && (
                    <p className="salon-inspector-denied">
                      {t("floor.inspector.denied")}
                    </p>
                  )}

                  {/* Mesa livre: abrir sem sair do mapa continua existindo, agora
                    como escolha secundaria de quem so organiza o salao. */}
                  {selectedTable.status === "AVAILABLE" &&
                    can("table.session.open") && (
                      <button
                        type="button"
                        className="salon-quick-open-alt"
                        disabled={operationBusy}
                        onClick={() => {
                          if (!canNow("table.session.open")) return;
                          openSessionMutation.mutate({
                            tableId: selectedTable.id,
                            partySize: openParty,
                            note: openCustomer.trim()
                              ? t("floor.quickOpen.customerNote", {
                                  name: openCustomer.trim(),
                                })
                              : undefined,
                          });
                        }}
                      >
                        {t("floor.quickOpen.cta")}
                      </button>
                    )}

                  {undoOffer && (
                    <p className="salon-undo-strip" role="status">
                      {t("floor.undo.moved", { to: undoOffer.toCode })}
                      <button
                        type="button"
                        disabled={operationBusy}
                        onClick={() => {
                          if (!canNow("table.session.transfer")) return;
                          transferMutation.mutate({
                            sessionId: undoOffer.snapshot.sessionId,
                            tableId: undoOffer.snapshot.fromTableId,
                            undoing: true,
                            toCode: undoOffer.fromCode,
                          });
                        }}
                      >
                        {t("floor.undo.action")}
                      </button>
                    </p>
                  )}

                  <div className="salon-guest-operation-actions">
                    {selectedTable.status === "AVAILABLE" &&
                      reservationToSeat &&
                      can("reservation.manage") &&
                      reservationsAuthorityKnown && (
                        <button
                          type="button"
                          className="is-primary"
                          disabled={operationBusy}
                          onClick={() =>
                            seatReservationMutation.mutate({
                              reservationId: reservationToSeat.id,
                              tableId: selectedTable.id,
                            })
                          }
                        >
                          {t("floor.operations.seatReservation", {
                            name: reservationToSeat.name,
                            count: reservationToSeat.partySize,
                          })}
                        </button>
                      )}

                    {selectedTable.status === "AVAILABLE" &&
                      nextWaitlist &&
                      can("waitlist.manage") &&
                      waitlistAuthorityKnown && (
                        <span className="salon-guest-operation-group">
                          {nextWaitlist.status === "WAITING" && (
                            <button
                              type="button"
                              disabled={operationBusy}
                              onClick={() =>
                                callWaitlistMutation.mutate(nextWaitlist.id)
                              }
                            >
                              {t("floor.operations.callNext", {
                                name: nextWaitlist.name,
                              })}
                            </button>
                          )}
                          <button
                            type="button"
                            className="is-primary"
                            disabled={
                              operationBusy ||
                              nextWaitlist.partySize > selectedTable.capacity
                            }
                            title={
                              nextWaitlist.partySize > selectedTable.capacity
                                ? t("floor.operations.capacityMismatch")
                                : undefined
                            }
                            onClick={() =>
                              seatWaitlistMutation.mutate({
                                entryId: nextWaitlist.id,
                                tableId: selectedTable.id,
                              })
                            }
                          >
                            {t("floor.operations.seatNext", {
                              name: nextWaitlist.name,
                              count: nextWaitlist.partySize,
                            })}
                          </button>
                        </span>
                      )}

                    {/*
                    MOVER E JUNTAR SAIRAM DAQUI.

                    Ate 17/08/2026 os dois viviam neste corpo como um par de
                    `select` com o mesmo peso de "Adicionar pedido" — duas
                    operacoes raras, uma delas irreversivel, competindo com a
                    acao que acontece o dia inteiro. Agora moram em "•••", e o
                    destino e escolhido TOCANDO NO MAPA, que e a unica coisa que
                    esta tela tem e um formulario nao tem.
                  */}
                  </div>

                  {/*
                  "Mesa limpa", "Desbloquear" e "Solicitar conta" nao sao mais
                  botoes soltos aqui: os dois primeiros VIRARAM a acao principal
                  no estado deles, e marcar conta solicitada e uma decisao
                  ocasional que passou para "•••". Sobra a informacao — ha quanto
                  tempo a mesa espera limpeza — que e leitura, nao comando.
                */}
                  {selectedTable.status === "DIRTY" &&
                    selectedTable.updatedAt && (
                      <div className="salon-drawer-status-actions">
                        <span className="salon-dirty-since">
                          {t("floor.drawerCtx.dirtySince", {
                            elapsed: formatElapsed(
                              minutesSince(selectedTable.updatedAt),
                            ),
                          })}
                        </span>
                      </div>
                    )}

                  {(operationMessage || operationError) && (
                    <p
                      className={operationError ? "is-error" : "is-success"}
                      role={operationError ? "alert" : "status"}
                    >
                      {operationError instanceof Error
                        ? operationError.message
                        : operationError
                          ? t("floor.operations.failed")
                          : operationMessage}
                    </p>
                  )}
                </aside>
              )}

            {/*
              O MAPA EM MODO DE SELECAO PRECISA DIZER TRES COISAS.

              Qual operacao esta em curso, o que fazer agora, e QUANTAS mesas
              servem. O terceiro numero e o que evita o operador ficar tocando
              em mesas esmaecidas sem entender por que nada acontece — e ele e
              o texto que acompanha a cor, para o destaque nunca ser SO cor.
            */}
            {pickMode && selectedTable && (
              <div
                className="salon-pick-banner"
                role="status"
                aria-label={t("floor.pick.aria")}
              >
                {pickMode === "move" ? (
                  <Move size={16} aria-hidden="true" />
                ) : (
                  <Link2 size={16} aria-hidden="true" />
                )}
                <span>
                  <strong>
                    {pickMode === "move"
                      ? t("floor.pick.moveBadge")
                      : t("floor.pick.mergeBadge")}
                  </strong>
                  <small>
                    {pickMode === "move"
                      ? t("floor.pick.moveHint", {
                          table: selectedTable.name ?? selectedTable.code,
                        })
                      : t("floor.pick.mergeHint", {
                          table: selectedTable.name ?? selectedTable.code,
                        })}{" "}
                    <em>
                      {t("floor.pick.eligible", { count: pickTargets.length })}
                    </em>
                  </small>
                </span>
                <button type="button" onClick={() => setPickMode(null)}>
                  {t("floor.pick.cancel")}
                </button>
              </div>
            )}

            {surfaceMode === "spatial" && (
              <div className="salon-floor-stage">
                {viewMode === "xray" && !selectedTable && (
                  <div
                    className="salon-mode-panel is-risks is-docked"
                    role="complementary"
                  >
                    <strong>{t("floor.risksPanel.title")}</strong>
                    {cockpit.actions.length === 0 ? (
                      <p>{t("floor.risksPanel.empty")}</p>
                    ) : (
                      <ul>
                        {cockpit.actions.slice(0, 5).map((action) => (
                          <li key={action.id}>
                            <span>
                              <b>{action.title}</b>
                              <small>{action.detail}</small>
                            </span>
                            {action.tableId && (
                              <button
                                type="button"
                                onClick={() => locateTable(action.tableId!)}
                              >
                                {t("floor.risksPanel.locate")}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {viewMode === "heatmap" && !selectedTable && (
                  <div
                    className="salon-mode-panel is-flow is-docked"
                    role="complementary"
                  >
                    <strong>{t("floor.flowPanel.title")}</strong>
                    {recentFlow.length === 0 ? (
                      <p>{t("floor.flowPanel.empty")}</p>
                    ) : (
                      <ul>
                        {recentFlow.slice(0, 6).map((entry) => (
                          <li key={entry.id}>
                            <span>
                              <b>
                                {rowByTableId.get(entry.tableId)?.table.code ??
                                  "—"}{" "}
                                · {entry.text}
                              </b>
                              <small>
                                {formatTime(entry.at)}
                                {entry.amount ? ` · ${entry.amount}` : ""}
                                {" · "}
                                {t("floor.flowPanel.origin", "Sincronização")}
                              </small>
                            </span>
                            <button
                              type="button"
                              onClick={() => locateTable(entry.tableId)}
                            >
                              {t("floor.risksPanel.locate")}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {!fsOpen && (
                  <SalonLiveScene
                    geometry={liveGeometry}
                    telemetry={liveTelemetry}
                    objectSignals={liveObjectSignals}
                    pending={mapState === "initial-loading"}
                    viewMode={viewMode}
                    selectedTableId={selectedTableId}
                    movements={radarActions}
                    dimmedTableIds={dimmedTableIds}
                    eligibleTableIds={eligibleTableIds ?? undefined}
                    pulsingTableIds={pulsingTableIds}
                    flowTrails={flowTrails}
                    drawerOpen={Boolean(selectedTable)}
                    fitNonce={fitNonce}
                    cameraStorageIdentity={`${cameraStorageIdentity}:operation`}
                    locateRequest={locateRequest}
                    onSelectTable={handleSceneSelect}
                    onOpenTable={onOpenTable}
                    onOpenMovementQueue={openMovementQueue}
                  />
                )}
              </div>
            )}

            {surfaceMode === "list" && (
              <div
                className="salon-table-list"
                aria-label={t("floor.list.aria", { layout: layoutName })}
              >
                <div className="salon-table-list-sort">
                  <label>
                    <span>{t("floor.list.sortLabel")}</span>
                    <select
                      value={listSort}
                      onChange={(event) =>
                        setListSort(event.target.value as typeof listSort)
                      }
                    >
                      <option value="default">
                        {t("floor.list.sortDefault")}
                      </option>
                      <option value="wait">{t("floor.list.sortWait")}</option>
                      <option value="open">{t("floor.list.sortOpen")}</option>
                      <option value="payment">
                        {t("floor.list.sortPayment")}
                      </option>
                      <option value="bill">{t("floor.list.sortBill")}</option>
                    </select>
                  </label>
                </div>
                <div className="salon-table-list-head" aria-hidden="true">
                  <span>{t("floor.list.colTable")}</span>
                  <span>{t("floor.list.colStatus")}</span>
                  <span>{t("floor.list.colPeople")}</span>
                  <span>{t("floor.list.colService")}</span>
                  <span>{t("floor.list.colBill")}</span>
                  <span>{t("floor.list.colNext")}</span>
                  <span />
                </div>
                {listRows.map(({ table, meta, risk, prediction }) => {
                  const tableName =
                    table.name ?? t("floor.common.table", { code: table.code });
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
                      aria-label={t("floor.list.rowAria", {
                        table: tableName,
                        status: statusLabelOf(t, table.status),
                      })}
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
                            {table.floorArea?.name ??
                              t("floor.common.mainArea")}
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
                        {statusLabelOf(t, table.status)}
                      </span>
                      <span className="salon-table-list-people">
                        {meta.occupied
                          ? `${meta.partySize || 0}/${table.capacity}`
                          : `${table.capacity}`}
                      </span>
                      <span className="salon-table-list-service">
                        <strong>
                          {customerName ??
                            (meta.occupied
                              ? t("floor.common.people", {
                                  count: meta.partySize || 0,
                                })
                              : t("floor.list.readyToReceive"))}
                        </strong>
                        <small>
                          {meta.occupied
                            ? meta.elapsedLabel
                            : (prediction?.label ??
                              t("floor.list.noActiveSession"))}
                        </small>
                      </span>
                      <span className="salon-table-list-bill">
                        <strong>{formatCurrency(meta.billCents)}</strong>
                        <small>
                          {risk.level === "calm"
                            ? t("floor.risk.calm")
                            : t("floor.risk.attention", { score: risk.score })}
                        </small>
                      </span>
                      <span className="salon-table-list-next">
                        {nextActionLabelOf(t, table, meta)}
                      </span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  );
                })}
                {rows.length === 0 && (
                  <div className="salon-list-empty">
                    <MapIcon size={22} />
                    {t("floor.list.empty")}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Trilho de inteligencia */}
          {isMovementQueueOpen && (
            <button
              type="button"
              className="salon-live-drawer-scrim"
              onClick={closeMovementQueue}
              aria-label={t("floor.drawer.closeQueue")}
              tabIndex={-1}
            />
          )}

          {isMovementQueueOpen && (
            <aside
              ref={movementDrawerRef}
              className="salon-rail is-drawer-open"
              data-floor-movement-drawer
              role="dialog"
              aria-modal="true"
              aria-label={t("floor.drawer.queueAria")}
              tabIndex={-1}
            >
              <header className="salon-live-drawer-head">
                <span>
                  <ScanLine size={15} aria-hidden="true" />
                  <span>
                    <small>{t("floor.drawer.radarKicker")}</small>
                    <strong>{t("floor.drawer.fullQueue")}</strong>
                  </span>
                </span>
                <button
                  type="button"
                  data-autofocus
                  onClick={closeMovementQueue}
                  aria-label={t("floor.drawer.closeQueue")}
                >
                  <X size={17} />
                </button>
              </header>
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
                          {selectedTable.name ??
                            t("floor.common.table", {
                              code: selectedTable.code,
                            })}
                        </strong>
                        {selectedCustomer && <span>{selectedCustomer}</span>}
                      </span>
                      <button
                        type="button"
                        className="salon-context-close"
                        onClick={() => setSelectedTableId(null)}
                        aria-label={t("floor.drawer.closeContext")}
                      >
                        <X size={17} />
                      </button>
                    </header>
                    <div className="salon-context-metrics">
                      <span>
                        <small>{t("floor.common.peopleLabel")}</small>
                        <strong>
                          {selectedRow.meta.partySize || 0}/
                          {selectedTable.capacity}
                        </strong>
                      </span>
                      <span>
                        <small>{t("floor.common.timeLabel")}</small>
                        <strong>
                          {selectedRow.meta.occupied
                            ? selectedRow.meta.elapsedLabel
                            : t("floor.common.freeLabel")}
                        </strong>
                      </span>
                      <span>
                        <small>{t("floor.common.billLabel")}</small>
                        <strong>
                          {formatCurrency(selectedRow.meta.billCents)}
                        </strong>
                      </span>
                    </div>
                    <div className="salon-context-signal">
                      <span className={`level-${selectedRow.risk.level}`}>
                        {selectedRow.risk.level === "calm"
                          ? t("floor.risk.calm")
                          : t("floor.risk.attention", {
                              score: selectedRow.risk.score,
                            })}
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
                      {t("floor.common.openService")}
                      <ArrowRight size={16} />
                    </button>
                  </>
                ) : (
                  <div className="salon-context-empty">
                    <span>
                      <Radar size={18} />
                    </span>
                    <div>
                      <strong>{t("floor.drawer.emptyTitle")}</strong>
                      <small>{t("floor.drawer.emptyHint")}</small>
                    </div>
                  </div>
                )}
              </section>

              <div className="salon-hero">
                <div className="salon-hero-top">
                  <span className="salon-hero-kicker">
                    <i aria-hidden="true" />
                    {t("floor.hero.kicker")}
                  </span>
                  <span className="salon-hero-badges">
                    {insight?.fromAi && (
                      <span
                        className="salon-hero-source"
                        title={
                          briefing?.source === "llm"
                            ? t("floor.hero.sourceLlmTitle")
                            : t("floor.hero.sourceRulesTitle")
                        }
                      >
                        <BrainCircuit size={12} />
                        {briefing?.source === "llm"
                          ? t("floor.hero.sourceLlm")
                          : t("floor.hero.sourceRules")}
                      </span>
                    )}
                    <span className="salon-hero-pill">
                      {t("floor.hero.actions", { count: actionCount })}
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
                        insight.fromAi && decisionId
                          ? { decisionId }
                          : undefined,
                      );
                    }}
                    disabled={!insight?.tableId}
                  >
                    {insight?.cta ?? t("floor.hero.seeSalon")}
                    <ArrowRight size={14} />
                  </button>
                  {insight?.fromAi && decisionId && !givenVerdict && (
                    <span className="salon-hero-verdicts">
                      <button
                        type="button"
                        title={t("floor.hero.resolveTitle")}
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
                        {t("floor.hero.resolve")}
                      </button>
                      <button
                        type="button"
                        title={t("floor.hero.ignoreTitle")}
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
                        {t("floor.hero.ignore")}
                      </button>
                    </span>
                  )}
                  {insight?.fromAi && givenVerdict && (
                    <span className="salon-hero-verdict-done">
                      <Check size={12} />
                      {givenVerdict === "ACCEPTED"
                        ? t("floor.hero.markedResolve")
                        : t("floor.hero.ignored")}{" "}
                      {t("floor.hero.aiLearns")}
                    </span>
                  )}
                </div>
                <div className="salon-hero-divider" aria-hidden="true" />
                <div className="salon-hero-kpis">
                  <div>
                    <span>{t("floor.hero.avgTicket")}</span>
                    <strong>{formatCurrency(kpis.avgTicketCents)}</strong>
                  </div>
                  <div>
                    <span>{t("floor.hero.avgTime")}</span>
                    <strong>
                      {kpis.avgStayMin ? formatElapsed(kpis.avgStayMin) : "—"}
                    </strong>
                  </div>
                  <div>
                    <span>
                      {kpis.staleSessions > 0
                        ? t("floor.hero.review")
                        : t("floor.hero.releasing")}
                    </span>
                    <strong>
                      {kpis.staleSessions > 0
                        ? t("floor.hero.staleSessions", {
                            count: kpis.staleSessions,
                          })
                        : t("floor.hero.releasingTables", {
                            count: kpis.releasingSoon,
                          })}
                    </strong>
                  </div>
                </div>
                {canUseAi && learning && (
                  <div className="salon-hero-memory">
                    <BrainCircuit size={12} />
                    {t("floor.hero.memory", {
                      decisions: learning.decisions,
                      feedbacks: learning.feedbacks,
                    })}
                    {assistantEval?.acceptanceRate != null &&
                      ` · ${t("floor.hero.memoryAcceptance", { percent: Math.round(assistantEval.acceptanceRate * 100) })}`}
                    {assistantEval?.resolution &&
                      assistantEval.resolution.rate !== null &&
                      ` · ${t("floor.hero.memoryResolved", { percent: Math.round(assistantEval.resolution.rate * 100) })}${
                        assistantEval.resolution.avgMinutes
                          ? ` ${t("floor.hero.memoryResolvedIn", { minutes: assistantEval.resolution.avgMinutes })}`
                          : ""
                      }`}
                  </div>
                )}
              </div>

              <section className="salon-card salon-radar-stream">
                <div className="salon-card-head">
                  <span className="salon-card-kicker">
                    <ScanLine size={14} />
                    {t("floor.stream.kicker")}
                  </span>
                  <span className="salon-priority-counts">
                    {t("floor.stream.signals", { count: radarActions.length })}
                  </span>
                </div>
                <div className="salon-card-rows">
                  {radarActions.length === 0 ? (
                    <div className="salon-card-calm">
                      <Check size={15} />
                      {t("floor.stream.calm")}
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
                    aria-label={t("floor.stream.recentAria")}
                  >
                    {activity.slice(0, 3).map((entry) => (
                      <span key={entry.id}>
                        <i
                          style={{ background: salonActivityColor[entry.kind] }}
                        />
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
                      {t("floor.brain.kicker")}
                    </span>
                    <span className="salon-actions-hint">
                      {t("floor.brain.hint")}
                    </span>
                  </div>
                  <div className="salon-card-rows">
                    {actionRecommendations.slice(0, 3).map((recommendation) => {
                      const allowed = can(
                        actionPermission(recommendation.actionKey),
                      );
                      /*
                       * O BOTAO DIZ O QUE FAZ, tambem aqui.
                       *
                       * "Aplicar" nao conta o que vai mudar, em que mesa, nem
                       * se da para voltar — o mesmo defeito que saiu da tela de
                       * IA em 16/08/2026. O rotulo vem do MESMO catalogo que a
                       * outra tela usa, para as duas nunca prometerem coisas
                       * diferentes sobre a mesma acao.
                       */
                      const labelKey = actionLabelKey(recommendation.actionKey);
                      return (
                        <div
                          key={recommendation.id}
                          className="salon-action-row"
                        >
                          <button
                            type="button"
                            className="salon-action-copy"
                            onClick={() => {
                              const tableId = recommendation.actionData.tableId;
                              if (!tableId) return;
                              onOpenTable(tableId, {
                                decisionId:
                                  recommendation.actionData.decisionId,
                              });
                            }}
                            title={t("floor.brain.openTable")}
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
                                {labelKey
                                  ? t(labelKey)
                                  : t("floor.brain.apply")}
                              </button>
                            )}
                            <button
                              type="button"
                              className="salon-action-dismiss"
                              title={t("floor.brain.dismissTitle")}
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
                      <SalonActionAlert
                        error={applyMutation.error}
                        fallbackKey="floor.brain.applyError"
                      />
                    )}
                    {/* Descartar que falha em silencio deixava o card na tela e
                        o operador tocando de novo. Mesmo bloco de alerta. */}
                    {dismissMutation.isError && (
                      <SalonActionAlert
                        error={dismissMutation.error}
                        fallbackKey="floor.brain.dismissError"
                      />
                    )}
                  </div>
                </div>
              )}

              <div className="salon-card">
                <div className="salon-card-head">
                  <span className="salon-card-kicker is-danger">
                    {t("floor.cards.priorityNow")}
                  </span>
                  <div className="salon-priority-counts">
                    <span style={{ color: "var(--ros-danger)" }}>
                      <i style={{ background: "var(--ros-danger)" }} />
                      {cockpit.priorityCounts.high}
                    </span>
                    <span style={{ color: "var(--ros-warning)" }}>
                      <i style={{ background: "var(--ros-warning)" }} />
                      {cockpit.priorityCounts.medium}
                    </span>
                    <span style={{ color: "var(--ros-text-muted)" }}>
                      <i style={{ background: "var(--ros-text-muted)" }} />
                      {cockpit.priorityCounts.low}
                    </span>
                  </div>
                </div>
                <div className="salon-card-rows">
                  {priorities.length === 0 ? (
                    <div className="salon-card-calm">
                      <Check size={15} />
                      {t("floor.cards.allServed")}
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
                  <span className="salon-card-kicker is-warning">
                    {t("floor.cards.risks")}
                  </span>
                </div>
                <div className="salon-card-rows">
                  {risks.length === 0 ? (
                    <div className="salon-card-empty">
                      {t("floor.cards.noRisks")}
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
                    {t("floor.cards.liveActivity")}
                  </span>
                </div>
                <div className="salon-feed">
                  {activity.length === 0 ? (
                    <div className="salon-card-empty">
                      {t("floor.cards.waitingMovement")}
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
          )}
        </div>

        {lastBillTableId && (
          <FloorModal
            title={t("floor.lastBill.title", "Última conta da mesa")}
            body={
              lastBillQuery.isLoading
                ? t("floor.lastBill.loading", "Buscando a conta mais recente…")
                : lastBillQuery.isError
                  ? t(
                      "floor.lastBill.error",
                      "Não foi possível buscar a conta agora. Verifique a conexão e tente novamente.",
                    )
                  : lastBillQuery.data
                    ? t("floor.lastBill.summary", {
                        total: formatCurrency(
                          lastBillQuery.data.totalCents ?? 0,
                        ),
                        paid: formatCurrency(lastBillQuery.data.paidCents ?? 0),
                        closedAt: lastBillQuery.data.closedAt
                          ? formatTime(lastBillQuery.data.closedAt)
                          : t("floor.lastBill.stillOpen", "ainda aberta"),
                        defaultValue:
                          "Total {{total}} · Pago {{paid}} · Fechada às {{closedAt}}",
                      })
                    : t(
                        "floor.lastBill.none",
                        "Nenhuma conta registrada para esta mesa.",
                      )
            }
            onDismiss={() => setLastBillTableId(null)}
            actions={[
              ...(lastBillQuery.isError
                ? [
                    {
                      id: "retry",
                      label: t("floor.lastBill.retry", "Tentar novamente"),
                      tone: "primary" as const,
                      onSelect: () => void lastBillQuery.refetch(),
                    },
                  ]
                : []),
              {
                id: "close",
                label: t("floor.lastBill.close", "Fechar"),
                tone: "neutral",
                onSelect: () => setLastBillTableId(null),
              },
            ]}
          />
        )}

        {moveConfirm && (
          <FloorModal
            title={t("floor.moveConfirm.title", {
              from: moveConfirm.fromCode,
              to: moveConfirm.toCode,
            })}
            body={t("floor.moveConfirm.lead")}
            details={consequenceLines}
            footnote={t("floor.moveConfirm.free", {
              from: moveConfirm.fromCode,
            })}
            onDismiss={() => setMoveConfirm(null)}
            actions={[
              {
                id: "cancel",
                label: t("floor.moveConfirm.cancel"),
                tone: "neutral",
                onSelect: () => setMoveConfirm(null),
              },
              {
                id: "move",
                label: t("floor.moveConfirm.confirm"),
                tone: "primary",
                onSelect: () => {
                  setMoveConfirm(null);
                  if (!canNow("table.session.transfer")) return;
                  // A fotografia sai ANTES do PATCH: depois dele o payload ja
                  // e o da mesa nova, e "como estava" nao existiria mais.
                  const snapshot = undoSnapshotOf(
                    selectedTable,
                    selectedTable?.id ?? "",
                  );
                  if (snapshot) {
                    setMoveUndo({
                      snapshot,
                      toTableId: moveConfirm.toTableId,
                      toCode: moveConfirm.toCode,
                      fromCode: moveConfirm.fromCode,
                    });
                  }
                  transferMutation.mutate({
                    sessionId: moveConfirm.sessionId,
                    tableId: moveConfirm.toTableId,
                    toCode: moveConfirm.toCode,
                    undoOffered: Boolean(snapshot),
                  });
                },
              },
            ]}
          />
        )}

        {mergeConfirm && (
          <FloorModal
            title={t("floor.mergeConfirm.title", {
              from: mergeConfirm.fromCode,
              to: mergeConfirm.toCode,
            })}
            body={t("floor.mergeConfirm.lead", { to: mergeConfirm.toCode })}
            details={consequenceLines}
            /*
              Juntar NAO tem inverso: a sessao de origem e encerrada e os itens
              passam para a outra conta. A ressalva vem ANTES do toque, porque
              depois nao ha botao que resolva.
            */
            footnote={`${t("floor.mergeConfirm.closes", {
              from: mergeConfirm.fromCode,
            })} ${t("floor.mergeConfirm.irreversible")}`}
            onDismiss={() => setMergeConfirm(null)}
            actions={[
              {
                id: "cancel",
                label: t("floor.mergeConfirm.cancel"),
                tone: "neutral",
                onSelect: () => setMergeConfirm(null),
              },
              {
                id: "merge",
                label: t("floor.mergeConfirm.confirm"),
                tone: "primary",
                onSelect: () => {
                  setMergeConfirm(null);
                  if (!canNow("table.session.merge")) return;
                  mergeMutation.mutate({
                    sourceSessionId: mergeConfirm.sourceSessionId,
                    targetSessionId: mergeConfirm.targetSessionId,
                    toCode: mergeConfirm.toCode,
                  });
                },
              },
            ]}
          />
        )}

        {cancelConfirm && (
          <FloorModal
            title={t("floor.cancelConfirm.title", {
              table: cancelConfirm.tableLabel,
            })}
            body={t("floor.cancelConfirm.lead")}
            details={[t("floor.cancelConfirm.clean")]}
            onDismiss={() => setCancelConfirm(null)}
            actions={[
              {
                id: "keep",
                label: t("floor.cancelConfirm.keep"),
                tone: "neutral",
                onSelect: () => setCancelConfirm(null),
              },
              {
                id: "cancel-session",
                label: t("floor.cancelConfirm.confirm"),
                tone: "danger",
                onSelect: () => {
                  setCancelConfirm(null);
                  if (!canNow("table.session.close")) return;
                  cancelSessionMutation.mutate(cancelConfirm.sessionId);
                },
              },
            ]}
          />
        )}

        {/* Modo fullscreen do salão: monitor de operação, leitura à distância. */}
        {fsOpen && (
          <div
            className="salon-fs-overlay"
            role="dialog"
            aria-modal="true"
            aria-label={t("floor.fs.title")}
            tabIndex={-1}
            onKeyDown={trapTabKey}
          >
            <header className="salon-fs-topbar">
              <strong>{t("floor.fs.title")}</strong>
              <span className="salon-fs-counts" role="status">
                <span>
                  <b>
                    {kpis.activeTables}/{kpis.totalTables}
                  </b>
                  {t("floor.strip.occupancy")}
                </span>
                <span
                  className={commandStrip.waitingService > 0 ? "is-alert" : ""}
                >
                  <b>{commandStrip.waitingService}</b>
                  {t("floor.strip.waiting")}
                </span>
                <span
                  className={commandStrip.billsRequested > 0 ? "is-accent" : ""}
                >
                  <b>{commandStrip.billsRequested}</b>
                  {t("floor.strip.bills")}
                </span>
                <span>
                  <b>{commandStrip.cleaning}</b>
                  {t("floor.strip.cleaning")}
                </span>
              </span>
              <SalonFsClock />
              <span
                className={`salon-fs-live${realtimeActive ? " is-on" : ""}`}
                role="status"
              >
                {realtimeActive ? t("floor.fs.live") : t("floor.fs.offline")}
              </span>
              <button
                type="button"
                className="salon-fs-exit"
                onClick={() => {
                  if (document.fullscreenElement) {
                    void document.exitFullscreen().catch(() => undefined);
                  }
                  setFsOpen(false);
                }}
              >
                <Minimize2 size={16} aria-hidden="true" />
                {t("floor.fs.exit")}
              </button>
            </header>
            <div className="salon-fs-scene">
              <SalonLiveScene
                geometry={liveGeometry}
                telemetry={liveTelemetry}
                objectSignals={liveObjectSignals}
                pending={mapState === "initial-loading"}
                viewMode={viewMode}
                selectedTableId={selectedTableId}
                movements={radarActions}
                dimmedTableIds={dimmedTableIds}
                eligibleTableIds={eligibleTableIds ?? undefined}
                pulsingTableIds={pulsingTableIds}
                flowTrails={flowTrails}
                quickView
                cameraStorageIdentity={`${cameraStorageIdentity}:fullscreen`}
                locateRequest={locateRequest}
                onSelectTable={handleSceneSelect}
                onOpenTable={onOpenTable}
                onOpenMovementQueue={openMovementQueue}
              />
            </div>
          </div>
        )}

        {/* Legenda */}
        <div className="salon-legend">
          <LegendDot
            tone="var(--ros-table-available)"
            label={t("floor.legend.available")}
          />
          <LegendDot
            tone="var(--ros-table-occupied)"
            label={t("floor.legend.occupied")}
          />
          <LegendDot
            tone="var(--ros-table-progress)"
            label={t("floor.legend.preparing")}
          />
          <LegendDot
            tone="var(--ros-table-payment)"
            label={t("floor.legend.payment")}
          />
          <LegendDot
            tone="var(--ros-table-dirty)"
            label={t("floor.legend.dirty")}
          />
          <LegendDot
            tone="var(--ros-table-blocked)"
            label={t("floor.legend.blocked")}
          />
        </div>
      </div>
    </RemoteDataBoundary>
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

/** Relógio do modo fullscreen (atualiza a cada 30s — sem repaint contínuo). */
function SalonFsClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="salon-fs-clock">{formatTime(now)}</span>;
}
