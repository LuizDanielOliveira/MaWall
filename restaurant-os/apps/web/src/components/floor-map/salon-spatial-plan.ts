/**
 * O PLANO ESPACIAL DO SALAO, fora do componente.
 *
 * `SalonView.tsx` tinha 4.703 linhas: inspector, lista de espera, reservas,
 * acoes da IA, menus e o mapa em si no mesmo escopo. Este modulo e o bloco
 * mais autocontido que dava para tirar sem tocar em `runPrimaryAction` (a
 * guarda unica de permissao): funcoes puras que traduzem o mapa persistido e
 * as mesas num plano de coordenadas para o desenho, sem React, sem hook e sem
 * rede — e por isso testaveis em `node --test` quando for a hora.
 */
import type { TFunction } from "i18next";
import type { FloorMap, FloorObject, RestaurantTable } from "../../lib/api";

/**
 * A PLANTA DO ESTUDIO E A PLANTA DO SALAO (10/09/2026).
 *
 * Descoberto depois de o Luiz insistir que o 2D nao respeitava o 3D: o
 * salvamento do estudio (`PUT /floor-maps/:id/studio`) grava numa tabela
 * PROPRIA — `floorMapStudio.layout` — e nunca toca nas linhas de `FloorObject`
 * nem em `FloorMap.data`. Sao dois armazenamentos distintos:
 *
 *   3D  -> GET /floor-maps/:id/studio  -> floorMapStudio.layout
 *   2D  -> GET /floor-maps/active      -> FloorMap.objects (linhas classicas)
 *
 * Por isso o mapa 2D dele "ficou como era antes": literalmente, ninguem nunca
 * escreveu ali depois que ele passou a desenhar no estudio. Nao era a projecao
 * inventando estacoes (isso era um segundo defeito, corrigido no #235) — era o
 * 2D lendo outra gaveta.
 *
 * A correcao NAO e fazer o estudio escrever nas duas: o salvamento do estudio
 * manda `metadata: {}` de proposito, para nunca carregar status de mesa, conta
 * ou objeto 2D junto do desenho. Quem tem de mudar e a LEITURA — quando existe
 * planta do estudio, ela e a planta, e o 2D a projeta.
 */

/** O minimo que o plano 2D precisa de um objeto do estudio. */
export type StudioPlanObject = {
  id: string;
  tableId?: string | null;
  type: string;
  label?: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation?: number;
  zIndex?: number;
  appearance?: { shape?: string } | null;
};
export type StudioPlanLayout = { objects?: unknown } | null | undefined;

/**
 * Devolve o mapa que o plano 2D deve ler. Sem planta do estudio, o mapa
 * classico continua valendo inteiro — e o caminho de quem nunca abriu o 3D.
 */
export function floorMapWithStudioLayout<T extends FloorMap>(
  activeMap: T,
  layout: StudioPlanLayout,
): T {
  const objects = Array.isArray(layout?.objects) ? layout.objects.filter(isRecord) : [];
  if (!objects.length) return activeMap;
  const data = isRecord(activeMap.data) ? activeMap.data : {};
  // As listas legadas somem junto: mante-las ressuscitaria movel que o dono ja
  // apagou no estudio, lado a lado com a planta nova.
  const { objects: _legacy, fixedObjects: _legacyFixed, ...rest } = data;
  const studioSettings = isRecord(rest.mawallStudio) ? rest.mawallStudio : {};
  return {
    ...activeMap,
    objects: objects.map((object, index) => {
      const appearance = isRecord(object.appearance) ? object.appearance : {};
      return {
        id: recordString(object.id, `studio-${index}`),
        floorMapId: activeMap.id,
        tableId: typeof object.tableId === 'string' ? object.tableId : null,
        type: safeSpatialType(object.type),
        label: typeof object.label === 'string' ? object.label : null,
        x: finiteNumber(object.x, 0),
        y: finiteNumber(object.y, 0),
        width: finiteNumber(object.width, 100),
        height: finiteNumber(object.height, 100),
        rotation: finiteNumber(object.rotation, 0),
        zIndex: Math.round(finiteNumber(object.zIndex, index + 2)),
        // `shape` e onde o plano 2D ja procurava a forma da mesa; a aparencia
        // do estudio e a unica fonte dela agora.
        metadata: { shape: recordString(appearance.shape, 'square') },
      } satisfies FloorObject;
    }),
    // O 2D passa a saber que esta planta tem dono, e para de inventar estacao.
    data: { ...rest, mawallStudio: { ...studioSettings, version: 1 } },
  };
}

export type SalonSpatialTable = {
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

export type SalonSpatialObject = {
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

export type SalonSpatialArea = {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

export type SalonSpatialPlan = {
  width: number;
  height: number;
  tables: SalonSpatialTable[];
  objects: SalonSpatialObject[];
  areas: SalonSpatialArea[];
  persistedTableCount: number;
  projectedTableCount: number;
};

export const EMPTY_SALON_SPATIAL_PLAN: SalonSpatialPlan = {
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

export function buildSalonSpatialPlan(
  tables: RestaurantTable[],
  activeMap: FloorMap,
  t: TFunction,
): SalonSpatialPlan {
  const mapData = isRecord(activeMap.data) ? activeMap.data : {};
  // O ESTUDIO E AUTORIDADE SOBRE A PLANTA, TAMBEM AQUI.
  //
  // `salon-studio-model` ja trata `mawallStudio.version === 1` como "o dono
  // desenhou este salao": a partir dai o 3D nao projeta mesa nenhuma que o
  // documento nao tenha. O mapa 2D nao tinha essa regra e continuava
  // inventando bar, cozinha, caixa e entrada em posicoes fixas sempre que nao
  // reconhecia um tipo — foi por isso que o salao do Luiz aparecia com "Caixa"
  // no canto e "Entrada" embaixo, enquanto o 3D mostrava o "Caixa compacto" e
  // a "Porta de vidro" que ele colocou.
  //
  // Com uma planta autoral, os dois passam a desenhar exatamente o mesmo
  // conjunto de objetos. A projecao continua existindo para plantas antigas,
  // que nunca passaram pelo estudio e ficariam sem estacao alguma.
  const studioSettings = isRecord(mapData.mawallStudio) ? mapData.mawallStudio : {};
  const authored = studioSettings.version === 1;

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
  const missing = (type: string) => !authored && !hasType(type);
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

  if (missing("bar"))
    addSynthetic(
      "projected-bar",
      "bar",
      t("floor.objectType.bar"),
      160,
      60,
      220,
      76,
    );
  if (missing("kitchen"))
    addSynthetic(
      "projected-kitchen",
      "kitchen",
      t("floor.objectType.kitchen"),
      width - 170,
      62,
      260,
      84,
    );
  if (missing("cashier"))
    addSynthetic(
      "projected-cashier",
      "cashier",
      t("floor.objectType.cashier"),
      width - 116,
      height - 50,
      156,
      62,
    );
  if (missing("entrance") && !hasType("door")) {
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
