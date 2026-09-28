/**
 * A CONFIGURACAO DA SINAPSE CHEGADA DA FILIAL — a parte PURA do painel
 * (Entregas V3 8.3). Sem React: recebe o DTO do servidor e o que o gerente
 * digitou, e devolve o que a tela desenha e o corpo do PUT.
 *
 * AS REGRAS DE HONESTIDADE moram aqui:
 *  - o modo EFETIVO e o menor de tres camadas (ambiente, chave do tenant e
 *    filial). A tela mostra as tres e diz qual segura o modo — nunca "ligado"
 *    quando a filial pediu ASSIST e o tenant nao liberou;
 *  - ASSIST so e escolhivel quando o teto permite; o motivo de nao poder vem
 *    do servidor (`ceilingLimitedBy`), nao de um palpite da tela;
 *  - mudar o modo exige motivo (o servidor recusa sem ele; a tela avisa antes);
 *  - o PUT leva so o que mudou, e `If-Match` e a revisao que a tela leu.
 */

export type SinapseArrivalMode = "OFF" | "OBSERVE" | "ASSIST";
export type SinapseModeLimit = "ENV" | "TENANT" | "BRANCH" | null;
/** Politicas de qualidade (8.5, PD9): WARN so avisa; as outras mudam o plano. */
export type SinapseQualityPolicy = "WARN" | "ENFORCE";
export type SinapseLoadPolicy = "WARN" | "SEPARATE";
export const SINAPSE_QUALITY_POLICIES: readonly SinapseQualityPolicy[] = [
  "WARN",
  "ENFORCE",
];
export const SINAPSE_LOAD_POLICIES: readonly SinapseLoadPolicy[] = [
  "WARN",
  "SEPARATE",
];
/** Roteirizador (8.6, PD7): desligado por padrao; MAPBOX exige orcamento. */
export type SinapseMatrixProvider = "OFF" | "MAPBOX";
export const SINAPSE_MATRIX_PROVIDERS: readonly SinapseMatrixProvider[] = [
  "OFF",
  "MAPBOX",
];
export const MATRIX_BUDGET_RANGE = { min: 0, max: 100_000 } as const;

export type SinapseArrivalRules = {
  waitAtStoreForReadyMaxSec: number;
  serviceSec: number;
  pickupSlackSec: number;
  returnToStore: boolean;
  stationParallelism: number;
  prepFallbackMinutes: number;
  estimateSpeedKmh: number;
  /** Padrao da filial (8.4): itens (aprox.) e paradas por corrida. */
  defaultCapacityUnits: number;
  defaultMaxStops: number;
  /** 8.5: ausentes num servidor anterior (valem WARN). */
  qualityLimitPolicy?: SinapseQualityPolicy;
  loadCompatibilityPolicy?: SinapseLoadPolicy;
  /** 8.6: ausentes num servidor anterior (valem OFF e 0). */
  matrixProvider?: SinapseMatrixProvider;
  matrixDailyElementBudget?: number;
};

/** O roteirizador agora (8.6): so leitura, do servidor. */
export type SinapseMatrixStatusDto = {
  status:
    | "DISABLED"
    | "OK"
    | "PARTIAL"
    | "UNAVAILABLE"
    | "QUOTA_EXHAUSTED"
    | "CIRCUIT_OPEN";
  disabledBy: "BRANCH" | "ENV" | "TOKEN" | null;
  until: string | null;
  envElementsPerMinute: number;
  tokenConfigured: boolean;
  usedToday: number;
  profile: "driving";
};

export type SinapseArrivalConfigDto = {
  revision: number;
  source: "DEFAULT" | "BRANCH";
  mode: {
    effective: SinapseArrivalMode;
    limitedBy: SinapseModeLimit;
    env: SinapseArrivalMode;
    tenantAssist: boolean;
    branch: SinapseArrivalMode;
    ceiling: SinapseArrivalMode;
    ceilingLimitedBy: "ENV" | "TENANT" | null;
  };
  rules: SinapseArrivalRules;
  defaults: SinapseArrivalRules;
  /** 8.6: `null` sem o adaptador; ausente em servidor anterior. */
  matrix?: SinapseMatrixStatusDto | null;
  updatedAt: string | null;
};

export const SINAPSE_MODES: readonly SinapseArrivalMode[] = [
  "OFF",
  "OBSERVE",
  "ASSIST",
];

/** As regras numericas, na ordem da tela, com a unidade e a faixa do servidor. */
export const SINAPSE_NUMBER_RULES = [
  {
    key: "waitAtStoreForReadyMaxSec",
    unit: "min",
    scale: 60,
    min: 0,
    max: 3600,
  },
  { key: "serviceSec", unit: "min", scale: 60, min: 30, max: 1200 },
  { key: "pickupSlackSec", unit: "min", scale: 60, min: 0, max: 900 },
  { key: "stationParallelism", unit: "count", scale: 1, min: 1, max: 20 },
  { key: "prepFallbackMinutes", unit: "min", scale: 1, min: 1, max: 120 },
  { key: "estimateSpeedKmh", unit: "kmh", scale: 1, min: 5, max: 80 },
  { key: "defaultCapacityUnits", unit: "items", scale: 1, min: 1, max: 50 },
  { key: "defaultMaxStops", unit: "stops", scale: 1, min: 1, max: 10 },
] as const;

export type SinapseNumberRuleKey = (typeof SINAPSE_NUMBER_RULES)[number]["key"];

/** O que o gerente esta editando. Numeros como texto: o campo e livre. */
export type SinapseArrivalDraft = {
  mode: SinapseArrivalMode;
  reason: string;
  returnToStore: boolean;
  numbers: Record<SinapseNumberRuleKey, string>;
  qualityLimitPolicy: SinapseQualityPolicy;
  loadCompatibilityPolicy: SinapseLoadPolicy;
  matrixProvider: SinapseMatrixProvider;
  /** Elementos por dia, como texto (campo livre). */
  matrixBudget: string;
};

const RANK: Record<SinapseArrivalMode, number> = {
  OFF: 0,
  OBSERVE: 1,
  ASSIST: 2,
};

function display(value: number, scale: number): string {
  const shown = value / scale;
  return Number.isInteger(shown) ? String(shown) : shown.toFixed(1);
}

export function draftFromConfig(
  dto: SinapseArrivalConfigDto,
): SinapseArrivalDraft {
  const numbers = {} as Record<SinapseNumberRuleKey, string>;
  for (const rule of SINAPSE_NUMBER_RULES) {
    numbers[rule.key] = display(dto.rules[rule.key], rule.scale);
  }
  return {
    mode: dto.mode.branch,
    reason: "",
    returnToStore: dto.rules.returnToStore,
    numbers,
    qualityLimitPolicy: dto.rules.qualityLimitPolicy ?? "WARN",
    loadCompatibilityPolicy: dto.rules.loadCompatibilityPolicy ?? "WARN",
    matrixProvider: dto.rules.matrixProvider ?? "OFF",
    matrixBudget: String(dto.rules.matrixDailyElementBudget ?? 0),
  };
}

/** Um modo pode ser escolhido? Subir acima do teto nao; descer sempre pode. */
export function modeSelectable(
  dto: SinapseArrivalConfigDto,
  mode: SinapseArrivalMode,
): boolean {
  if (mode !== "ASSIST") return true;
  return RANK[mode] <= RANK[dto.mode.ceiling];
}

export type SinapseDraftProblem =
  | {
      field: SinapseNumberRuleKey;
      kind: "invalid" | "range";
      min: number;
      max: number;
    }
  | { field: "reason"; kind: "required" }
  | { field: "mode"; kind: "aboveCeiling" }
  | { field: "matrixBudget"; kind: "range" | "requiredForProvider" };

export type SinapseArrivalBody = Partial<SinapseArrivalRules> & {
  mode?: SinapseArrivalMode;
  reason?: string;
};

/**
 * O corpo do PUT: so o que mudou em relacao ao que o servidor mostrou, ou os
 * problemas que o impedem. `body: null` com lista vazia = nada a salvar.
 */
export function buildArrivalBody(
  dto: SinapseArrivalConfigDto,
  draft: SinapseArrivalDraft,
): { body: SinapseArrivalBody | null; problems: SinapseDraftProblem[] } {
  const problems: SinapseDraftProblem[] = [];
  const body: SinapseArrivalBody = {};
  for (const rule of SINAPSE_NUMBER_RULES) {
    const raw = draft.numbers[rule.key].trim().replace(",", ".");
    const parsed = raw === "" ? Number.NaN : Number(raw);
    const value = Math.round(parsed * rule.scale);
    if (!Number.isFinite(parsed)) {
      problems.push({
        field: rule.key,
        kind: "invalid",
        min: rule.min,
        max: rule.max,
      });
      continue;
    }
    if (value < rule.min || value > rule.max) {
      problems.push({
        field: rule.key,
        kind: "range",
        min: rule.min,
        max: rule.max,
      });
      continue;
    }
    if (value !== dto.rules[rule.key]) body[rule.key] = value;
  }
  if (draft.returnToStore !== dto.rules.returnToStore) {
    body.returnToStore = draft.returnToStore;
  }
  if (draft.qualityLimitPolicy !== (dto.rules.qualityLimitPolicy ?? "WARN")) {
    body.qualityLimitPolicy = draft.qualityLimitPolicy;
  }
  if (
    draft.loadCompatibilityPolicy !==
    (dto.rules.loadCompatibilityPolicy ?? "WARN")
  ) {
    body.loadCompatibilityPolicy = draft.loadCompatibilityPolicy;
  }
  // Roteirizador (8.6): MAPBOX sem orcamento seria chamada paga sem teto.
  const budgetText = draft.matrixBudget.trim();
  const budget = budgetText === "" ? 0 : Number(budgetText);
  if (
    !Number.isInteger(budget) ||
    budget < MATRIX_BUDGET_RANGE.min ||
    budget > MATRIX_BUDGET_RANGE.max
  ) {
    problems.push({ field: "matrixBudget", kind: "range" });
  } else {
    if (draft.matrixProvider === "MAPBOX" && budget <= 0) {
      problems.push({ field: "matrixBudget", kind: "requiredForProvider" });
    }
    if (budget !== (dto.rules.matrixDailyElementBudget ?? 0)) {
      body.matrixDailyElementBudget = budget;
    }
  }
  if (draft.matrixProvider !== (dto.rules.matrixProvider ?? "OFF")) {
    body.matrixProvider = draft.matrixProvider;
  }
  if (draft.mode !== dto.mode.branch) {
    if (!modeSelectable(dto, draft.mode)) {
      problems.push({ field: "mode", kind: "aboveCeiling" });
    }
    const reason = draft.reason.trim();
    if (reason.length < 3) problems.push({ field: "reason", kind: "required" });
    body.mode = draft.mode;
    body.reason = reason;
  }
  if (problems.length > 0) return { body: null, problems };
  return { body: Object.keys(body).length > 0 ? body : null, problems };
}

/** O `If-Match` da revisao lida: ETag forte. */
export function arrivalIfMatch(dto: SinapseArrivalConfigDto): string {
  return `"${dto.revision}"`;
}

/**
 * A frase do modo efetivo: qual camada segura, quando segura. Chave do
 * catalogo `settings.sinapseArrival.effective.*`.
 */
export function effectiveModeKey(dto: SinapseArrivalConfigDto): string {
  if (dto.mode.effective === "ASSIST")
    return "settings.sinapseArrival.effective.assist";
  switch (dto.mode.limitedBy) {
    case "ENV":
      return dto.mode.env === "OFF"
        ? "settings.sinapseArrival.effective.envOff"
        : "settings.sinapseArrival.effective.envObserve";
    case "TENANT":
      return "settings.sinapseArrival.effective.tenant";
    default:
      return dto.mode.effective === "OFF"
        ? "settings.sinapseArrival.effective.branchOff"
        : "settings.sinapseArrival.effective.branchObserve";
  }
}

/**
 * A CAPACIDADE DE CADA ENTREGADOR (8.4). Em branco = herda o padrao da
 * filial (`null` no servidor). A tela mostra o padrao ao lado, e o PATCH
 * leva so o que mudou — nunca campo de remuneracao.
 */
export type CourierCapacityRow = {
  id: string;
  name: string;
  vehicle: string;
  isActive: boolean;
  capacityUnits?: number | null;
  maxStops?: number | null;
};

export type CourierCapacityDraft = { capacityUnits: string; maxStops: string };

export const COURIER_CAPACITY_RANGE = {
  capacityUnits: { min: 1, max: 50 },
  maxStops: { min: 1, max: 10 },
} as const;

export function courierCapacityDraft(
  row: CourierCapacityRow,
): CourierCapacityDraft {
  return {
    capacityUnits: row.capacityUnits == null ? "" : String(row.capacityUnits),
    maxStops: row.maxStops == null ? "" : String(row.maxStops),
  };
}

export function buildCourierCapacityBody(
  row: CourierCapacityRow,
  draft: CourierCapacityDraft,
): {
  body: { capacityUnits?: number | null; maxStops?: number | null } | null;
  problems: Array<"capacityUnits" | "maxStops">;
} {
  const body: { capacityUnits?: number | null; maxStops?: number | null } = {};
  const problems: Array<"capacityUnits" | "maxStops"> = [];
  for (const key of ["capacityUnits", "maxStops"] as const) {
    const raw = draft[key].trim();
    const next = raw === "" ? null : Number(raw);
    const range = COURIER_CAPACITY_RANGE[key];
    if (
      next !== null &&
      !(Number.isInteger(next) && next >= range.min && next <= range.max)
    ) {
      problems.push(key);
      continue;
    }
    if (next !== (row[key] ?? null)) body[key] = next;
  }
  if (problems.length > 0) return { body: null, problems };
  return { body: Object.keys(body).length > 0 ? body : null, problems };
}

/*
 * QUALIDADE NA CHEGADA (8.5, V3-AI05): embalagens e regras por categoria ou
 * produto. O limite e REGRA OPERACIONAL da loja ("aguenta ate N minutos
 * depois de pronto"): a tela nao fala de temperatura nem de garantia.
 * As marcas seguem a forma do servidor (sem acento, maiuscula, `_`); a tela
 * so avisa antes — quem decide e o servidor.
 */
export type SinapseQualityTargetType = "CATEGORY" | "PRODUCT";

export type SinapsePackagingRow = {
  id: string;
  name: string;
  maxMinutesAfterReady: number | null;
  tags: string[];
  incompatibleTags: string[];
  isActive: boolean;
  revision: number;
};

export type SinapseQualityRuleRow = {
  id: string;
  targetType: SinapseQualityTargetType;
  targetId: string;
  targetName: string | null;
  targetMissing: boolean;
  packagingProfileId: string | null;
  maxMinutesAfterReady: number | null;
  tags: string[];
  isActive: boolean;
  revision: number;
};

export type SinapseQualityConfigDto = {
  packaging: SinapsePackagingRow[];
  rules: SinapseQualityRuleRow[];
  targets: {
    categories: Array<{ id: string; name: string }>;
    products: Array<{ id: string; name: string; categoryId: string | null }>;
    truncated: boolean;
  };
};

export const QUALITY_LIMIT_RANGE = { min: 1, max: 240 } as const;
export const QUALITY_TAGS_MAX = 8;
const TAG_PATTERN = /^[A-Z0-9_]{1,24}$/u;

/** A marca na forma do servidor, ou `null` quando nao sobra marca valida. */
export function normalizeQualityTag(raw: string): string | null {
  const tag = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/gu, "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/gu, "_");
  return TAG_PATTERN.test(tag) ? tag : null;
}

/** "quente, congelado" -> marcas unicas ordenadas e as que nao servem. */
export function parseQualityTags(text: string): {
  tags: string[];
  invalid: string[];
} {
  const tags = new Set<string>();
  const invalid: string[] = [];
  for (const part of text.split(/[,;]/u)) {
    if (part.trim() === "") continue;
    const tag = normalizeQualityTag(part);
    if (tag) tags.add(tag);
    else invalid.push(part.trim());
  }
  return { tags: [...tags].sort(), invalid };
}

export function formatQualityTags(tags: readonly string[]): string {
  return tags.join(", ");
}

export type QualityProblem =
  | "name"
  | "limit"
  | "tags"
  | "incompatibleTags"
  | "conflict"
  | "target"
  | "empty";

export type PackagingDraft = {
  name: string;
  limit: string;
  tags: string;
  incompatibleTags: string;
  isActive: boolean;
};

export type PackagingBody = {
  name?: string;
  maxMinutesAfterReady?: number | null;
  tags?: string[];
  incompatibleTags?: string[];
  isActive?: boolean;
};

export function packagingDraft(row: SinapsePackagingRow | null): PackagingDraft {
  return {
    name: row?.name ?? "",
    limit: row?.maxMinutesAfterReady == null ? "" : String(row.maxMinutesAfterReady),
    tags: formatQualityTags(row?.tags ?? []),
    incompatibleTags: formatQualityTags(row?.incompatibleTags ?? []),
    isActive: row?.isActive ?? true,
  };
}

function parseLimit(raw: string): number | null | "invalid" {
  const text = raw.trim();
  if (text === "") return null;
  const value = Number(text);
  return Number.isInteger(value) &&
    value >= QUALITY_LIMIT_RANGE.min &&
    value <= QUALITY_LIMIT_RANGE.max
    ? value
    : "invalid";
}

function sameTags(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((tag, i) => tag === b[i]);
}

/**
 * O corpo do POST (sem linha) ou do PUT (so o que mudou), ou os problemas.
 * `body: null` com lista vazia = nada a salvar.
 */
export function buildPackagingBody(
  row: SinapsePackagingRow | null,
  draft: PackagingDraft,
): { body: PackagingBody | null; problems: QualityProblem[] } {
  const problems: QualityProblem[] = [];
  const name = draft.name.trim().replace(/\s+/gu, " ");
  if (name.length < 1 || name.length > 60) problems.push("name");
  const limit = parseLimit(draft.limit);
  if (limit === "invalid") problems.push("limit");
  const tags = parseQualityTags(draft.tags);
  if (tags.invalid.length > 0 || tags.tags.length > QUALITY_TAGS_MAX)
    problems.push("tags");
  const incompatible = parseQualityTags(draft.incompatibleTags);
  if (
    incompatible.invalid.length > 0 ||
    incompatible.tags.length > QUALITY_TAGS_MAX
  )
    problems.push("incompatibleTags");
  if (tags.tags.some((tag) => incompatible.tags.includes(tag)))
    problems.push("conflict");
  if (problems.length > 0) return { body: null, problems };
  const next = {
    name,
    maxMinutesAfterReady: limit as number | null,
    tags: tags.tags,
    incompatibleTags: incompatible.tags,
  };
  if (!row) return { body: next, problems };
  const body: PackagingBody = {};
  if (next.name !== row.name) body.name = next.name;
  if (next.maxMinutesAfterReady !== row.maxMinutesAfterReady)
    body.maxMinutesAfterReady = next.maxMinutesAfterReady;
  if (!sameTags(next.tags, row.tags)) body.tags = next.tags;
  if (!sameTags(next.incompatibleTags, row.incompatibleTags))
    body.incompatibleTags = next.incompatibleTags;
  if (draft.isActive !== row.isActive) body.isActive = draft.isActive;
  return { body: Object.keys(body).length > 0 ? body : null, problems };
}

export type RuleDraft = {
  targetType: SinapseQualityTargetType;
  targetId: string;
  packagingProfileId: string;
  limit: string;
  tags: string;
  isActive: boolean;
};

export type RuleBody = {
  targetType?: SinapseQualityTargetType;
  targetId?: string;
  packagingProfileId?: string | null;
  maxMinutesAfterReady?: number | null;
  tags?: string[];
  isActive?: boolean;
};

export function ruleDraft(row: SinapseQualityRuleRow | null): RuleDraft {
  return {
    targetType: row?.targetType ?? "CATEGORY",
    targetId: row?.targetId ?? "",
    packagingProfileId: row?.packagingProfileId ?? "",
    limit: row?.maxMinutesAfterReady == null ? "" : String(row.maxMinutesAfterReady),
    tags: formatQualityTags(row?.tags ?? []),
    isActive: row?.isActive ?? true,
  };
}

/** O alvo nao muda numa regra existente: outro alvo e outra regra. */
export function buildRuleBody(
  row: SinapseQualityRuleRow | null,
  draft: RuleDraft,
): { body: RuleBody | null; problems: QualityProblem[] } {
  const problems: QualityProblem[] = [];
  if (!row && draft.targetId.trim() === "") problems.push("target");
  const limit = parseLimit(draft.limit);
  if (limit === "invalid") problems.push("limit");
  const tags = parseQualityTags(draft.tags);
  if (tags.invalid.length > 0 || tags.tags.length > QUALITY_TAGS_MAX)
    problems.push("tags");
  const packagingProfileId = draft.packagingProfileId.trim() || null;
  if (
    limit === null &&
    packagingProfileId === null &&
    tags.invalid.length === 0 &&
    tags.tags.length === 0
  )
    problems.push("empty");
  if (problems.length > 0) return { body: null, problems };
  const next = {
    packagingProfileId,
    maxMinutesAfterReady: limit as number | null,
    tags: tags.tags,
  };
  if (!row) {
    return {
      body: {
        targetType: draft.targetType,
        targetId: draft.targetId.trim(),
        ...next,
      },
      problems,
    };
  }
  const body: RuleBody = {};
  if (next.packagingProfileId !== row.packagingProfileId)
    body.packagingProfileId = next.packagingProfileId;
  if (next.maxMinutesAfterReady !== row.maxMinutesAfterReady)
    body.maxMinutesAfterReady = next.maxMinutesAfterReady;
  if (!sameTags(next.tags, row.tags)) body.tags = next.tags;
  if (draft.isActive !== row.isActive) body.isActive = draft.isActive;
  return { body: Object.keys(body).length > 0 ? body : null, problems };
}

/** `If-Match` da linha (embalagem ou regra): ETag forte da revisao lida. */
export function qualityRowIfMatch(row: { revision: number }): string {
  return `"${row.revision}"`;
}

/**
 * A FRASE DO ROTEIRIZADOR (8.6): qual trava segura (filial, ambiente, token)
 * ou em que estado ele esta. Chave de `settings.sinapseArrival.router.status`.
 */
export function matrixStatusKey(
  matrix: SinapseMatrixStatusDto | null | undefined,
): string {
  const base = "settings.sinapseArrival.router.status";
  if (!matrix) return `${base}.unknown`;
  if (matrix.status === "DISABLED") {
    switch (matrix.disabledBy) {
      case "ENV":
        return `${base}.disabledEnv`;
      case "TOKEN":
        return `${base}.disabledToken`;
      default:
        return `${base}.disabledBranch`;
    }
  }
  return `${base}.${matrix.status}`;
}
