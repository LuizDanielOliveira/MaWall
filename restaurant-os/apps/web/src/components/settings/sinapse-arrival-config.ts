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
  | { field: "mode"; kind: "aboveCeiling" };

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
