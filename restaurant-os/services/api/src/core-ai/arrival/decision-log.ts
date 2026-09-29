import { createHash } from 'node:crypto';

/**
 * REGISTRO DE DECISAO — nucleo PURO da Sinapse Chegada.
 *
 * Toda recomendacao do nucleo (plano de corrida, previsao de preparo,
 * capacidade, qualidade) vira um `DecisionRecord`: o que foi sugerido, as
 * alternativas, os motivos, a qualidade dos dados, o modo em que rodou, o que
 * o operador fez com ela e, depois, o que de fato aconteceu. Sem isso nao ha
 * como medir se a Sinapse acerta — e "acerta" aqui e uma comparacao entre
 * estimativa e observacao, registrada por pedido, nunca uma impressao.
 *
 * SEM PII, POR CONSTRUCAO. O registro so carrega ids. `redactPii` remove,
 * recursivamente, as chaves conhecidas por transportar dado pessoal (nome,
 * telefone, endereco*, customer*, documento, email) ANTES de qualquer coisa
 * ser digerida ou guardada. O digest das entradas e calculado sobre o objeto
 * ja redigido, em JSON canonico (chaves ordenadas, `undefined` fora): mesma
 * pergunta, mesmo digest, independente da ordem em que o chamador montou o
 * objeto — e dois pedidos iguais de clientes diferentes tem o MESMO digest,
 * porque o cliente nao e parte da pergunta.
 *
 * Metricas de resultado: erro de previsao (observado - estimado, em segundos,
 * positivo quando atrasou), cobertura da faixa P80 (fracao de casos em que o
 * observado ficou dentro do P80) e espera depois de pronto. Ausencia e `null`,
 * nunca 0: um pedido sem hora observada nao "acertou".
 */

export const DECISION_RECORD_VERSION = 1 as const;

export type DecisionKind =
  'RUN_PLAN' | 'PREP_FORECAST' | 'CAPACITY' | 'QUALITY';
export type DecisionMode = 'OBSERVE' | 'ASSIST' | 'AUTO';
export type OperatorAction = 'ACCEPTED' | 'OVERRIDDEN' | 'IGNORED';

export interface DecisionOutcome {
  observedAt: string | null;
  metrics: Record<string, number | null>;
}

export interface DecisionRecord {
  /** Deterministico: sha256 de (kind, at, tenantId, branchId, inputsDigest). */
  id: string;
  kind: DecisionKind;
  at: string;
  tenantId: string;
  branchId: string;
  /** Versao do formato das entradas (ex.: 'capacity.v1'); nao e o hash. */
  inputsVersion: string;
  /** sha256 do JSON canonico das entradas ja redigidas (sem PII). */
  inputsDigest: string;
  /** Estruturado, so ids e numeros. */
  recommendation: unknown;
  alternatives: unknown[];
  reasons: string[];
  dataQuality: Record<string, unknown>;
  mode: DecisionMode;
  operatorAction: OperatorAction | null;
  overrideReason: string | null;
  outcome: DecisionOutcome | null;
}

export interface BuildDecisionRecordInput {
  kind: DecisionKind;
  at: string;
  tenantId: string;
  branchId: string;
  /** Entradas cruas; sao redigidas antes do digest. Nunca sao guardadas no registro. */
  inputs: unknown;
  inputsVersion?: string;
  recommendation: unknown;
  alternatives?: unknown[];
  reasons?: string[];
  dataQuality?: Record<string, unknown>;
  mode: DecisionMode;
  operatorAction?: OperatorAction | null;
  overrideReason?: string | null;
  outcome?: DecisionOutcome | null;
}

// ------------------------------------------------------------------ redacao

/**
 * Chaves removidas por `redactPii`, comparadas em minusculas. Prefixos cobrem
 * variantes camelCase ("customerName", "addressLine1", "phoneNumber").
 */
const PII_EXACT_KEYS = new Set([
  'name',
  'nome',
  'fullname',
  'firstname',
  'lastname',
  'document',
  'documento',
  'cpf',
  'cnpj',
  'email',
]);
const PII_PREFIX_KEYS = [
  'phone',
  'telefone',
  'address',
  'endereco',
  'customer',
];

export function isPiiKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (PII_EXACT_KEYS.has(lower)) return true;
  return PII_PREFIX_KEYS.some((prefix) => lower.startsWith(prefix));
}

/**
 * Remove recursivamente chaves de PII. Arrays sao percorridos; `Date` vira ISO;
 * ciclos viram a string '[circular]' em vez de estourar a pilha. Valores
 * primitivos passam intactos — a redacao e por CHAVE, nao por conteudo, e o
 * chamador e responsavel por nao colocar dado pessoal em chaves neutras.
 */
export function redactPii(value: unknown): unknown {
  return redact(value, new WeakSet<object>());
}

function redact(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  if (seen.has(value)) return '[circular]';
  seen.add(value);
  if (Array.isArray(value)) {
    return value.map((entry) => redact(entry, seen));
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (isPiiKey(key)) continue;
    out[key] = redact(entry, seen);
  }
  return out;
}

// ------------------------------------------------------------------- digest

/** JSON canonico: chaves ordenadas, `undefined` omitido. Mesma regra do run-planner. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

export function digestInputs(inputs: unknown): string {
  return sha256Hex(canonicalJson(redactPii(inputs)));
}

// ----------------------------------------------------------------- registro

export function buildDecisionRecord(
  input: BuildDecisionRecordInput,
): DecisionRecord {
  if (!Number.isFinite(Date.parse(input.at))) {
    throw new Error(`decision-log: at nao e uma data ISO valida: ${input.at}`);
  }
  const inputsDigest = digestInputs(input.inputs);
  const inputsVersion =
    input.inputsVersion ??
    `${input.kind.toLowerCase().replace(/_/g, '-')}.v${DECISION_RECORD_VERSION}`;
  const id = `dec_${sha256Hex(
    canonicalJson({
      kind: input.kind,
      at: input.at,
      tenantId: input.tenantId,
      branchId: input.branchId,
      inputsDigest,
    }),
  ).slice(0, 32)}`;
  return {
    id,
    kind: input.kind,
    at: input.at,
    tenantId: input.tenantId,
    branchId: input.branchId,
    inputsVersion,
    inputsDigest,
    recommendation: redactPii(input.recommendation),
    alternatives: (input.alternatives ?? []).map(redactPii),
    reasons: [...(input.reasons ?? [])],
    dataQuality: redactPii(input.dataQuality ?? {}) as Record<string, unknown>,
    mode: input.mode,
    operatorAction: input.operatorAction ?? null,
    overrideReason: input.overrideReason ?? null,
    outcome: input.outcome ?? null,
  };
}

/** Novo registro com a acao do operador; o original nao e mutado. */
export function withOperatorAction(
  record: DecisionRecord,
  action: OperatorAction,
  overrideReason: string | null = null,
): DecisionRecord {
  return {
    ...record,
    operatorAction: action,
    overrideReason: action === 'OVERRIDDEN' ? overrideReason : null,
  };
}

/** Novo registro com o resultado observado; o original nao e mutado. */
export function withOutcome(
  record: DecisionRecord,
  outcome: DecisionOutcome,
): DecisionRecord {
  return {
    ...record,
    outcome: { ...outcome, metrics: { ...outcome.metrics } },
  };
}

// ----------------------------------------------------------------- metricas

/**
 * Erro de previsao em segundos: observado - estimado. Positivo = aconteceu
 * depois do estimado (atrasou). `null` quando falta qualquer das horas.
 */
export function forecastErrorSec(
  estimatedAt: string | null | undefined,
  observedAt: string | null | undefined,
): number | null {
  if (!estimatedAt || !observedAt) return null;
  const estimated = Date.parse(estimatedAt);
  const observed = Date.parse(observedAt);
  if (!Number.isFinite(estimated) || !Number.isFinite(observed)) return null;
  return Math.round((observed - estimated) / 1000);
}

/**
 * 1 quando o observado ficou dentro da faixa P80 (observado <= P80), 0 quando
 * estourou, `null` sem uma das horas. Numerico para entrar em `metrics`.
 */
export function withinP80(
  p80At: string | null | undefined,
  observedAt: string | null | undefined,
): 0 | 1 | null {
  const error = forecastErrorSec(p80At, observedAt);
  if (error === null) return null;
  return error <= 0 ? 1 : 0;
}

/**
 * Espera do alimento depois de pronto: saida - pronto, em segundos. `null` sem
 * uma das horas, e `null` tambem quando a saida registrada e ANTERIOR ao
 * pronto — isso e inconsistencia de registro, nao "espera negativa".
 */
export function holdAfterReadySec(
  readyAt: string | null | undefined,
  departAt: string | null | undefined,
): number | null {
  const diff = forecastErrorSec(readyAt, departAt);
  if (diff === null || diff < 0) return null;
  return diff;
}

export interface P80Coverage {
  covered: number;
  total: number;
  /** `null` quando nao ha caso com as duas horas (0/0 nao e 0%). */
  rate: number | null;
}

/** Cobertura da faixa P80 sobre casos com estimativa E observacao. */
export function p80Coverage(
  cases: Array<{
    p80At: string | null | undefined;
    observedAt: string | null | undefined;
  }>,
): P80Coverage {
  let covered = 0;
  let total = 0;
  for (const c of cases) {
    const hit = withinP80(c.p80At, c.observedAt);
    if (hit === null) continue;
    total += 1;
    covered += hit;
  }
  return {
    covered,
    total,
    rate: total === 0 ? null : Math.round((covered / total) * 1000) / 1000,
  };
}

export interface ArrivalOutcomeInput {
  readyAtP50: string | null;
  readyAtP80: string | null;
  arriveAtP50: string | null;
  arriveAtP80: string | null;
  observedReadyAt: string | null;
  observedDepartAt: string | null;
  observedArriveAt: string | null;
}

/**
 * Metricas padrao de um pedido: erro de pronto e de chegada (mediana), se o
 * observado ficou dentro do P80 e a espera depois de pronto. Tudo `null` na
 * ausencia da hora correspondente.
 */
export function arrivalOutcomeMetrics(
  input: ArrivalOutcomeInput,
): Record<string, number | null> {
  return {
    readyErrorSec: forecastErrorSec(input.readyAtP50, input.observedReadyAt),
    readyWithinP80: withinP80(input.readyAtP80, input.observedReadyAt),
    arriveErrorSec: forecastErrorSec(input.arriveAtP50, input.observedArriveAt),
    arriveWithinP80: withinP80(input.arriveAtP80, input.observedArriveAt),
    holdAfterReadySec: holdAfterReadySec(
      input.observedReadyAt,
      input.observedDepartAt,
    ),
  };
}
