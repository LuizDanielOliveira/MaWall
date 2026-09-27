import { createHash } from 'node:crypto';
import {
  arcDurationSec,
  arcMeters,
  type DirectionalMatrix,
} from './directional-matrix';
import {
  addObjective,
  compareObjective,
  emptyObjective,
  PLAN_VERSION,
  type PlanAlternative,
  type PlannedRun,
  type PlannedStop,
  type PlanObjective,
  type PlanStatus,
  type PlanViolation,
  type ReasonCode,
  type RunPlan,
  type UnassignedStop,
  type ViolationCode,
} from './plan-contract';
import type { LatLng } from './route-optimizer';

/**
 * PLANEJADOR DE CORRIDAS — nucleo PURO da Sinapse Chegada.
 *
 * Sem NestJS, sem banco, sem relogio de parede escondido: tudo que varia entra
 * pela porta (`now`, `clock`, `seed`) e a mesma entrada produz o mesmo plano.
 *
 * O que ele decide: quais paradas saem juntas, com qual entregador e em que
 * ordem, respeitando capacidade, numero maximo de paradas e prontidao (a
 * corrida so sai quando TODAS as suas paradas estao prontas — o entregador
 * nao volta para buscar o que faltou). O que ele NAO decide: nada de dinheiro,
 * presenca ou entrega concluida; isso e fato operacional de outra camada.
 *
 * Algoritmo, em ordem: (1) construcao por insercao mais barata VIAVEL, (2)
 * busca local limitada por tempo — relocate, swap, or-opt e 2-opt intra-
 * corrida — aceitando so melhoria estrita na ordem lexicografica, (3) ao
 * estourar o orcamento ou receber cancelamento, devolve o melhor ate ali com
 * status PARTIAL e violacao TIME_BUDGET.
 *
 * Por que TODA avaliacao recalcula a corrida inteira em vez de usar delta de
 * arestas: a matriz e direcional. O delta classico do 2-opt (troca duas
 * arestas, "o miolo nao muda") so vale com custo simetrico; numa reversao de
 * segmento com mao unica, TODOS os arcos internos trocam de direcao e de
 * preco. Recalcular O(n) por candidato custa pouco (corridas tem poucas
 * paradas) e elimina a classe inteira de bug "aceitou uma troca pior porque
 * so olhou as bordas". `run-planner.spec.ts` (E01) guarda o caso concreto.
 */

// ---------------------------------------------------------------- entrada

export interface PlanStopInput {
  id: string;
  /** ISO de quando a parada fica pronta para sair; `null` = desconhecido (nao restringe, e contado). */
  readyAt: string | null;
  /** ISO da promessa ao cliente; `null` = sem promessa (nao conta atraso). */
  promisedAt: string | null;
  /** Segundos parados na parada (estacionar, entregar, cobrar). */
  serviceSec: number;
  /** Ocupacao no bau (unidades abstratas comparaveis a `capacityUnits`). */
  units: number;
  /** Ids que precisam sair na MESMA corrida desta parada. */
  mustGoWith?: string[];
}

export interface PlanCourierInput {
  id: string;
  /** ISO: agora, ou o retorno previsto de quem esta na rua. */
  availableAt: string;
  /**
   * O que `availableAt` E: `now` = fato (o entregador esta na loja);
   * `returnDue` = PREVISAO de retorno de quem esta na rua. Omitido = `now`
   * (o contrato anterior). Uma previsao ja vencida nao vira fato: a saida e
   * calculada a partir de agora, e a corrida diz que a previsao venceu.
   */
  availableBasis?: 'now' | 'returnDue';
  capacityUnits: number;
  maxStops: number;
}

export interface PlanConfig {
  timeBudgetMs: number;
  /** Limite de corridas (nao vazias) no plano; padrao = numero de entregadores. */
  maxPlanRuns?: number;
  /** Espera maxima na loja por prontidao; acima disso e NOT_READY. */
  waitAtStoreForReadyMaxSec: number;
  returnToStore: boolean;
  seed?: number;
  /**
   * Fuso IANA da filial para as HORAS que aparecem nos motivos legiveis
   * (`reasons`, `detail`). Sem fuso as horas saem em UTC — e quem monta o
   * plano deve anotar isso. So apresentacao: nao entra em `id` nem em
   * `inputsVersion`, e nenhum calculo passa por ele.
   */
  timeZone?: string;
}

export interface PlanInput {
  now: string;
  origin: LatLng;
  stops: PlanStopInput[];
  couriers: PlanCourierInput[];
  /** Indice 0 = origem; 1..n = `stops` na ordem dada. */
  matrix: DirectionalMatrix;
  config: PlanConfig;
  /** Relogio monotono em ms para o orcamento (padrao: Date.now). Injetavel em teste. */
  clock?: () => number;
  cancel?: { cancelled: boolean };
}

export interface ExecutedPrefix {
  courierId: string;
  /** Paradas ja executadas, na ordem em que ACONTECERAM. */
  executedStopIds: string[];
  /** Indice na matriz de onde o entregador esta agora; 'origin' = ainda na loja. */
  currentPositionIndex: number | 'origin';
  nowIso: string;
}

/** Validade do plano a partir de `now`: transito e pedidos novos envelhecem rapido. */
export const PLAN_TTL_SEC = 120;
/** Teto do oraculo de forca bruta (n! x C(n+m-1, m-1) avaliacoes). */
export const ORACLE_MAX_STOPS = 7;
const MAX_ALTERNATIVES = 3;

// ------------------------------------------------------------ modelo interno

interface Stop {
  idx: number;
  matrixIndex: number;
  id: string;
  readyMs: number | null;
  promisedMs: number | null;
  serviceSec: number;
  units: number;
  group: number;
  /** Replan: parada a bordo de um entregador; nao sai dessa corrida. */
  lockedToCourier: number | null;
}

interface Courier {
  idx: number;
  id: string;
  availableMs: number;
  /** `availableAt` e previsao de retorno (nao fato): ver `PlanCourierInput`. */
  forecast: boolean;
  capacityUnits: number;
  maxStops: number;
  /** Indice na matriz de onde a corrida parte (0 = loja). */
  startIndex: number;
  /** Replan: ja saiu; prontidao nao se aplica e nenhuma parada entra ou sai. */
  onBoard: boolean;
  lockedPrefix: PlannedStop[];
  lockedDepartAt: string | null;
}

interface BudgetState {
  /** Fase em que o orcamento estourou (null = nao estourou). */
  hitPhase: string | null;
  cancelled: boolean;
}

interface Ctx {
  stops: Stop[];
  couriers: Courier[];
  groups: number[][];
  matrix: DirectionalMatrix;
  config: PlanConfig;
  nowMs: number;
  maxPlanRuns: number;
  deadline: number;
  clock: () => number;
  cancel: { cancelled: boolean } | undefined;
  budget: BudgetState;
}

interface RunEval {
  objective: PlanObjective;
  hard: number;
  violations: PlanViolation[];
  run: PlannedRun;
}

interface Solution {
  /** Por indice de entregador: sequencia de indices de parada (sem o prefixo bloqueado). */
  seqs: number[][];
  evals: (RunEval | null)[];
  unassigned: Map<number, { code: ViolationCode; detail: string }>;
}

// ----------------------------------------------------------------- utilidades

function parseIso(value: string, label: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(
      `run-planner: ${label} nao e uma data ISO valida: ${value}`,
    );
  }
  return ms;
}

function iso(ms: number): string {
  return new Date(Math.round(ms)).toISOString();
}

/*
 * HORAS LEGIVEIS NO FUSO DA FILIAL (26/09/2026).
 *
 * As horas dos motivos ("pronta as 12:05", "saida adiada ... (12:05)") eram
 * `toISOString().slice(11, 16)`: UTC. Elas entram em `suggestion.reasons` e a
 * doca as mostra ao operador — em Sao Paulo, tres horas a frente do relogio
 * da parede. Com `PlanConfig.timeZone` a hora sai no fuso da filial; sem
 * fuso continua UTC, e e o chamador que anota isso.
 */
const hhmmFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * Um fuso IANA que o runtime reconhece, ou `null`. `Intl` lanca `RangeError`
 * para nome invalido; aqui isso vira "sem fuso", nunca excecao no plano.
 */
export function resolveTimeZone(
  timeZone: string | null | undefined,
): string | null {
  if (typeof timeZone !== 'string' || timeZone.trim().length === 0) return null;
  try {
    hhmmFormatter(timeZone);
    return timeZone;
  } catch {
    return null;
  }
}

function hhmmFormatter(timeZone: string): Intl.DateTimeFormat {
  let formatter = hhmmFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone,
    });
    hhmmFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** `HH:MM` no fuso dado; UTC quando nao ha fuso (ou ele nao e reconhecido). */
export function formatHhmm(ms: number, timeZone?: string | null): string {
  const resolved = resolveTimeZone(timeZone);
  if (!resolved) return iso(ms).slice(11, 16);
  return hhmmFormatter(resolved).format(new Date(Math.round(ms)));
}

function hhmm(ctx: Ctx, ms: number): string {
  return formatHhmm(ms, ctx.config.timeZone);
}

function minutes(sec: number): string {
  return `${Math.round(sec / 60)} min`;
}

function canonicalJson(value: unknown): string {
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

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** LCG deterministico (mesmo gerador dos specs de rota). */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function byId<T extends { id: string }>(a: T, b: T): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function subtractObjective(a: PlanObjective, b: PlanObjective): PlanObjective {
  return {
    hardViolations: a.hardViolations - b.hardViolations,
    totalLateSec: a.totalLateSec - b.totalLateSec,
    totalTravelSec: a.totalTravelSec - b.totalTravelSec,
    totalIdleSec: a.totalIdleSec - b.totalIdleSec,
  };
}

function roundObjective(o: PlanObjective): PlanObjective {
  return {
    hardViolations: o.hardViolations,
    totalLateSec: Math.round(o.totalLateSec),
    totalTravelSec: Math.round(o.totalTravelSec),
    totalIdleSec: Math.round(o.totalIdleSec),
  };
}

// ------------------------------------------------------------------ contexto

/** Uniao de grupos `mustGoWith` (union-find simples, ids desconhecidos ignorados com erro). */
function buildGroups(stops: PlanStopInput[]): number[] {
  const indexById = new Map(stops.map((s, i) => [s.id, i] as const));
  const parent = stops.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  stops.forEach((stop, i) => {
    for (const other of stop.mustGoWith ?? []) {
      const j = indexById.get(other);
      if (j === undefined) {
        throw new Error(
          `run-planner: parada ${stop.id} exige sair com ${other}, que nao esta na entrada`,
        );
      }
      const a = find(i);
      const b = find(j);
      if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
    }
  });
  return stops.map((_, i) => find(i));
}

interface CourierOverride {
  availableMs: number;
  startIndex: number;
  onBoard: boolean;
  lockedPrefix: PlannedStop[];
  lockedDepartAt: string | null;
  onBoardStopIds: string[];
}

function buildCtx(
  input: PlanInput,
  nowMs: number,
  overrides: Map<string, CourierOverride>,
  skipStopIds: Set<string>,
): Ctx {
  const { matrix, config } = input;
  if (!(config.timeBudgetMs >= 0)) {
    throw new Error('run-planner: timeBudgetMs precisa ser >= 0');
  }
  if (matrix.size !== input.stops.length + 1) {
    throw new Error(
      `run-planner: matriz de ${matrix.size} pontos para ${input.stops.length} paradas (esperado ${
        input.stops.length + 1
      }: origem + paradas)`,
    );
  }
  const ids = new Set<string>();
  for (const s of input.stops) {
    if (ids.has(s.id)) {
      throw new Error(`run-planner: parada duplicada na entrada: ${s.id}`);
    }
    ids.add(s.id);
  }
  const groupRoot = buildGroups(input.stops);
  const couriers: Courier[] = [...input.couriers].sort(byId).map((c, idx) => {
    const o = overrides.get(c.id);
    return {
      idx,
      id: c.id,
      availableMs: o
        ? o.availableMs
        : parseIso(c.availableAt, `couriers[${c.id}].availableAt`),
      // Replan: o entregador esta onde esta AGORA (fato), nao numa previsao.
      forecast: o ? false : c.availableBasis === 'returnDue',
      capacityUnits: c.capacityUnits,
      maxStops: c.maxStops,
      startIndex: o ? o.startIndex : 0,
      onBoard: o ? o.onBoard : false,
      lockedPrefix: o ? o.lockedPrefix : [],
      lockedDepartAt: o ? o.lockedDepartAt : null,
    };
  });
  const lockedTo = new Map<string, number>();
  for (const [courierId, o] of overrides) {
    const courier = couriers.find((c) => c.id === courierId);
    if (!courier) continue;
    for (const id of o.onBoardStopIds) lockedTo.set(id, courier.idx);
  }
  const stops: Stop[] = [];
  const rootToGroup = new Map<number, number>();
  const groups: number[][] = [];
  input.stops.forEach((s, i) => {
    if (skipStopIds.has(s.id)) return;
    let group = rootToGroup.get(groupRoot[i]);
    if (group === undefined) {
      group = groups.length;
      rootToGroup.set(groupRoot[i], group);
      groups.push([]);
    }
    const idx = stops.length;
    groups[group].push(idx);
    stops.push({
      idx,
      matrixIndex: i + 1,
      id: s.id,
      readyMs:
        s.readyAt === null
          ? null
          : parseIso(s.readyAt, `stops[${s.id}].readyAt`),
      promisedMs:
        s.promisedAt === null
          ? null
          : parseIso(s.promisedAt, `stops[${s.id}].promisedAt`),
      serviceSec: s.serviceSec,
      units: s.units,
      group,
      lockedToCourier: lockedTo.get(s.id) ?? null,
    });
  });
  const clock = input.clock ?? (() => Date.now());
  return {
    stops,
    couriers,
    groups,
    matrix,
    config,
    nowMs,
    maxPlanRuns: config.maxPlanRuns ?? couriers.length,
    deadline: clock() + config.timeBudgetMs,
    clock,
    cancel: input.cancel,
    budget: { hitPhase: null, cancelled: false },
  };
}

/** Verificado a cada iteracao das buscas; ao estourar, registra a fase e trava. */
function over(ctx: Ctx, phase: string): boolean {
  if (ctx.budget.hitPhase !== null) return true;
  if (ctx.cancel?.cancelled) {
    ctx.budget.hitPhase = phase;
    ctx.budget.cancelled = true;
    return true;
  }
  if (ctx.clock() >= ctx.deadline) {
    ctx.budget.hitPhase = phase;
    return true;
  }
  return false;
}

// ----------------------------------------------------------------- avaliacao

function pointLabel(ctx: Ctx, matrixIndex: number): string {
  if (matrixIndex === 0) return 'loja';
  const stop = ctx.stops.find((s) => s.matrixIndex === matrixIndex);
  return stop ? stop.id : `ponto#${matrixIndex}`;
}

/**
 * Avalia UMA corrida do zero: saida, chegadas, atraso, viagem, violacoes.
 * E a unica funcao de custo do modulo — construcao, busca local, oraculo e
 * replan passam todos por aqui, entao um numero visto no plano e sempre o
 * mesmo numero que a busca comparou.
 */
function evaluateRun(ctx: Ctx, courier: Courier, seq: number[]): RunEval {
  const violations: PlanViolation[] = [];
  const reasons: string[] = [];
  // Paralelo a `reasons` (R2-B6): todo motivo entra pelas duas portas juntas.
  const reasonCodes: ReasonCode[] = [];
  const explain = (text: string, code: ReasonCode): void => {
    reasons.push(text);
    reasonCodes.push(code);
  };
  const baseMs = Math.max(courier.availableMs, ctx.nowMs);
  /*
   * PREVISAO VENCIDA NAO E FATO (26/09/2026). O retorno previsto de quem esta
   * na rua ja passou e o entregador ainda nao voltou: a corrida e calculada
   * a partir de agora (o `max` acima), e diz isso. Nao se inventa atraso —
   * nao se sabe quando ele chega — e nao se afirma "disponivel agora".
   */
  if (courier.forecast && courier.availableMs < ctx.nowMs) {
    explain(
      `retorno previsto de ${courier.id} (${hhmm(ctx, courier.availableMs)}) vencido; entregador ainda em rota, saida calculada a partir de ${hhmm(ctx, ctx.nowMs)}`,
      {
        code: 'COURIER_RETURN_OVERDUE',
        params: {
          courierId: courier.id,
          returnDueAt: iso(courier.availableMs),
        },
      },
    );
  }
  let loadUnits = 0;
  let maxReadyMs = baseMs;
  let readyBlocker: Stop | null = null;
  for (const s of seq) {
    const stop = ctx.stops[s];
    loadUnits += stop.units;
    if (
      !courier.onBoard &&
      stop.readyMs !== null &&
      stop.readyMs > maxReadyMs
    ) {
      maxReadyMs = stop.readyMs;
      readyBlocker = stop;
    }
  }
  const totalStops = courier.lockedPrefix.length + seq.length;
  if (loadUnits > courier.capacityUnits) {
    violations.push({
      code: 'CAPACITY',
      courierId: courier.id,
      detail: `${courier.id}: capacidade ${courier.capacityUnits} unidades, corrida ficaria com ${loadUnits}`,
    });
  }
  if (totalStops > courier.maxStops) {
    violations.push({
      code: 'MAX_STOPS',
      courierId: courier.id,
      detail: `${courier.id}: maximo ${courier.maxStops} paradas por corrida, corrida ficaria com ${totalStops}`,
    });
  }
  const departMs = maxReadyMs;
  const idleSec = (departMs - baseMs) / 1000;
  const waitMax = ctx.config.waitAtStoreForReadyMaxSec;
  if (idleSec > waitMax + 1e-9) {
    for (const s of seq) {
      const stop = ctx.stops[s];
      if (
        stop.readyMs !== null &&
        (stop.readyMs - baseMs) / 1000 > waitMax + 1e-9
      ) {
        violations.push({
          code: 'NOT_READY',
          courierId: courier.id,
          stopId: stop.id,
          detail: `${stop.id} pronta as ${hhmm(ctx, stop.readyMs)}; ${courier.id} esperaria ${minutes(
            (stop.readyMs - baseMs) / 1000,
          )} na loja, acima do maximo de ${minutes(waitMax)}`,
        });
      }
    }
  } else if (idleSec > 0 && readyBlocker) {
    explain(
      `saida adiada ${minutes(idleSec)}: aguardando prontidao de ${readyBlocker.id} (${hhmm(
        ctx,
        readyBlocker.readyMs ?? departMs,
      )})`,
      {
        code: 'WAIT_READY',
        params: {
          stopId: readyBlocker.id,
          readyAt: iso(readyBlocker.readyMs ?? departMs),
        },
      },
    );
  }

  const stops: PlannedStop[] = [];
  let t = departMs;
  let prev = courier.startIndex;
  let travelSec = 0;
  let lateSec = 0;
  let scheduleBroken = false;
  seq.forEach((s, position) => {
    const stop = ctx.stops[s];
    const arc = arcDurationSec(ctx.matrix, prev, stop.matrixIndex);
    let legSec = 0;
    if (arc === null) {
      violations.push({
        code: 'MISSING_ARC',
        courierId: courier.id,
        stopId: stop.id,
        detail: `sem tempo de viagem na matriz para ${pointLabel(ctx, prev)} -> ${stop.id}`,
      });
      if (!scheduleBroken) {
        scheduleBroken = true;
        explain(
          `arco ${pointLabel(ctx, prev)} -> ${stop.id} ausente: horarios desta parada em diante nao sao estimativa`,
          {
            code: 'ARC_MISSING',
            params: {
              fromStopId: prev === 0 ? 'origin' : pointLabel(ctx, prev),
              stopId: stop.id,
            },
          },
        );
      }
    } else {
      legSec = arc;
    }
    travelSec += legSec;
    const arriveMs = t + legSec * 1000;
    const late =
      stop.promisedMs === null
        ? 0
        : Math.max(0, (arriveMs - stop.promisedMs) / 1000);
    lateSec += late;
    const wait =
      courier.onBoard || stop.readyMs === null
        ? 0
        : Math.max(0, (stop.readyMs - baseMs) / 1000);
    const departStopMs = arriveMs + stop.serviceSec * 1000;
    stops.push({
      id: stop.id,
      sequence: courier.lockedPrefix.length + position + 1,
      arriveAt: iso(arriveMs),
      departAt: iso(departStopMs),
      waitSec: Math.round(wait),
      lateSec: Math.round(late),
      travelSecFromPrev: Math.round(legSec),
      metersFromPrev:
        arc === null ? null : arcMeters(ctx.matrix, prev, stop.matrixIndex),
    });
    t = departStopMs;
    prev = stop.matrixIndex;
  });

  let returnAt: string | null = null;
  let returnSec: number | null = null;
  if (ctx.config.returnToStore && seq.length > 0) {
    const back = arcDurationSec(ctx.matrix, prev, 0);
    if (back === null) {
      violations.push({
        code: 'MISSING_ARC',
        courierId: courier.id,
        detail: `sem tempo de viagem na matriz para ${pointLabel(ctx, prev)} -> loja (retorno)`,
      });
    } else {
      travelSec += back;
      returnSec = Math.round(back);
      returnAt = iso(t + back * 1000);
    }
  }

  const prefixTravel = courier.lockedPrefix.reduce(
    (acc, s) => acc + s.travelSecFromPrev,
    0,
  );
  const prefixLate = courier.lockedPrefix.reduce(
    (acc, s) => acc + s.lateSec,
    0,
  );
  const objective: PlanObjective = {
    hardViolations: violations.length,
    totalLateSec: lateSec,
    totalTravelSec: travelSec,
    totalIdleSec: idleSec,
  };
  return {
    objective,
    hard: violations.length,
    violations,
    run: {
      courierId: courier.id,
      departAt: courier.lockedDepartAt ?? iso(departMs),
      stops: [...courier.lockedPrefix, ...stops],
      returnAt,
      returnSec,
      totalTravelSec: Math.round(prefixTravel + travelSec),
      totalLateSec: Math.round(prefixLate + lateSec),
      loadUnits,
      reasons,
      reasonCodes,
    },
  };
}

function solutionObjective(sol: Solution): PlanObjective {
  let total = emptyObjective();
  for (const ev of sol.evals) if (ev) total = addObjective(total, ev.objective);
  return total;
}

function openRuns(sol: Solution): number {
  return sol.seqs.filter((seq) => seq.length > 0).length;
}

// --------------------------------------------------------------- construcao

/**
 * Insere cada membro do grupo na melhor posicao viavel (uma parada de cada
 * vez, na ordem do grupo). `null` quando algum membro nao tem posicao viavel.
 */
function tryInsertGroup(
  ctx: Ctx,
  courier: Courier,
  seq: number[],
  members: number[],
): { seq: number[]; eval: RunEval } | null {
  let current = seq;
  let currentEval: RunEval | null = null;
  for (const member of members) {
    let best: { seq: number[]; eval: RunEval } | null = null;
    for (let p = 0; p <= current.length; p++) {
      const candidate = [...current.slice(0, p), member, ...current.slice(p)];
      const ev = evaluateRun(ctx, courier, candidate);
      if (ev.hard > 0) continue;
      if (!best || compareObjective(ev.objective, best.eval.objective) < 0) {
        best = { seq: candidate, eval: ev };
      }
    }
    if (!best) return null;
    current = best.seq;
    currentEval = best.eval;
  }
  return currentEval ? { seq: current, eval: currentEval } : null;
}

interface Insertion {
  courierIdx: number;
  seq: number[];
  eval: RunEval;
  delta: PlanObjective;
}

/** Melhor insercao de um grupo entre todos os entregadores que podem recebe-lo. */
function bestInsertion(
  ctx: Ctx,
  sol: Solution,
  group: number,
): Insertion | null {
  const members = ctx.groups[group];
  const open = openRuns(sol);
  let best: Insertion | null = null;
  for (const courier of ctx.couriers) {
    if (courier.onBoard) continue;
    const seq = sol.seqs[courier.idx];
    if (seq.length === 0 && open >= ctx.maxPlanRuns) continue;
    const trial = tryInsertGroup(ctx, courier, seq, members);
    if (!trial) continue;
    const before = sol.evals[courier.idx]?.objective ?? emptyObjective();
    const delta = subtractObjective(trial.eval.objective, before);
    if (!best || compareObjective(delta, best.delta) < 0) {
      best = {
        courierIdx: courier.idx,
        seq: trial.seq,
        eval: trial.eval,
        delta,
      };
    }
  }
  return best;
}

function apply(sol: Solution, ins: Insertion): void {
  sol.seqs[ins.courierIdx] = ins.seq;
  sol.evals[ins.courierIdx] = ins.eval;
}

/**
 * Por que este grupo nao coube: um motivo por entregador, com os numeros.
 * Se todos os entregadores barram pelo MESMO codigo, o codigo e esse; se os
 * motivos divergem, NO_COURIER com a lista. Nunca "nao coube" sem dizer por que.
 */
function diagnose(
  ctx: Ctx,
  sol: Solution,
  group: number,
): { code: ViolationCode; detail: string } {
  const members = ctx.groups[group];
  const label = members.map((m) => ctx.stops[m].id).join('+');
  const eligible = ctx.couriers.filter((c) => !c.onBoard);
  if (eligible.length === 0) {
    return {
      code: 'NO_COURIER',
      detail: `${label}: nenhum entregador disponivel para receber paradas`,
    };
  }
  const open = openRuns(sol);
  const perCourier: { code: ViolationCode; detail: string }[] = [];
  for (const courier of eligible) {
    const seq = sol.seqs[courier.idx];
    if (seq.length === 0 && open >= ctx.maxPlanRuns) {
      perCourier.push({
        code: 'NO_COURIER',
        detail: `${courier.id}: limite de ${ctx.maxPlanRuns} corrida(s) no plano ja atingido`,
      });
      continue;
    }
    const ev = evaluateRun(ctx, courier, [...seq, ...members]);
    const first = ev.violations[0];
    perCourier.push(
      first
        ? { code: first.code, detail: first.detail }
        : {
            code: 'NO_COURIER',
            detail: `${courier.id}: sem posicao viavel na corrida atual`,
          },
    );
  }
  const codes = new Set(perCourier.map((p) => p.code));
  const code: ViolationCode =
    codes.size === 1 ? perCourier[0].code : 'NO_COURIER';
  return {
    code,
    detail: `${label}: ${perCourier.map((p) => p.detail).join('; ')}`,
  };
}

type Strategy = 'cheapest' | 'promise-first' | 'seeded';

function markUnassigned(
  ctx: Ctx,
  sol: Solution,
  group: number,
  phase: string,
): void {
  if (ctx.budget.hitPhase !== null) {
    const label = ctx.groups[group].map((m) => ctx.stops[m].id).join('+');
    sol.unassigned.set(group, {
      code: 'TIME_BUDGET',
      detail: `${label}: nao avaliada — ${
        ctx.budget.cancelled
          ? 'cancelado pelo chamador'
          : 'orcamento de tempo esgotado'
      } durante ${phase}`,
    });
    return;
  }
  sol.unassigned.set(group, diagnose(ctx, sol, group));
}

function emptySolution(ctx: Ctx): Solution {
  const sol: Solution = {
    seqs: ctx.couriers.map(() => []),
    evals: ctx.couriers.map(() => null),
    unassigned: new Map(),
  };
  // Replan: paradas a bordo ja estao na corrida do seu entregador, na ordem antiga.
  for (const courier of ctx.couriers) {
    if (!courier.onBoard) continue;
    const seq = ctx.stops
      .filter((s) => s.lockedToCourier === courier.idx)
      .map((s) => s.idx);
    sol.seqs[courier.idx] = seq;
    sol.evals[courier.idx] = evaluateRun(ctx, courier, seq);
  }
  return sol;
}

function freeGroups(ctx: Ctx): number[] {
  return ctx.groups
    .map((_, g) => g)
    .filter((g) =>
      ctx.groups[g].every((m) => ctx.stops[m].lockedToCourier === null),
    );
}

function construct(ctx: Ctx, strategy: Strategy): Solution {
  const sol = emptySolution(ctx);
  const phase = `construcao (${strategy})`;
  let pending = freeGroups(ctx);
  if (strategy === 'cheapest') {
    while (pending.length > 0) {
      let chosen: { group: number; ins: Insertion } | null = null;
      const stuck: number[] = [];
      for (const group of pending) {
        if (over(ctx, phase)) break;
        const ins = bestInsertion(ctx, sol, group);
        if (!ins) {
          stuck.push(group);
          continue;
        }
        if (!chosen || compareObjective(ins.delta, chosen.ins.delta) < 0) {
          chosen = { group, ins };
        }
      }
      if (ctx.budget.hitPhase !== null) {
        for (const group of pending) markUnassigned(ctx, sol, group, phase);
        break;
      }
      for (const group of stuck) markUnassigned(ctx, sol, group, phase);
      pending = pending.filter((g) => !stuck.includes(g));
      if (!chosen) break;
      apply(sol, chosen.ins);
      pending = pending.filter((g) => g !== chosen.group);
    }
    return sol;
  }
  if (strategy === 'promise-first') {
    const key = (g: number): number => {
      const promises = ctx.groups[g]
        .map((m) => ctx.stops[m].promisedMs)
        .filter((p): p is number => p !== null);
      return promises.length ? Math.min(...promises) : Number.POSITIVE_INFINITY;
    };
    pending = [...pending].sort((a, b) => {
      const d = key(a) - key(b);
      if (d !== 0 && Number.isFinite(d)) return d;
      return ctx.stops[ctx.groups[a][0]].id < ctx.stops[ctx.groups[b][0]].id
        ? -1
        : 1;
    });
  } else {
    const random = seededRandom(ctx.config.seed ?? 0);
    pending = [...pending];
    for (let i = pending.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pending[i], pending[j]] = [pending[j], pending[i]];
    }
  }
  for (const group of pending) {
    if (over(ctx, phase)) {
      markUnassigned(ctx, sol, group, phase);
      continue;
    }
    const ins = bestInsertion(ctx, sol, group);
    if (ins) apply(sol, ins);
    else markUnassigned(ctx, sol, group, phase);
  }
  return sol;
}

// -------------------------------------------------------------- busca local

interface Move {
  /** Corridas afetadas com a nova sequencia e avaliacao. */
  changes: { courierIdx: number; seq: number[]; eval: RunEval }[];
  total: PlanObjective;
}

function tryMove(
  ctx: Ctx,
  sol: Solution,
  base: PlanObjective,
  changes: { courierIdx: number; seq: number[] }[],
): Move | null {
  let total = base;
  const evaluated: Move['changes'] = [];
  for (const change of changes) {
    const courier = ctx.couriers[change.courierIdx];
    const before = sol.evals[change.courierIdx];
    const ev = evaluateRun(ctx, courier, change.seq);
    if (ev.hard > (before?.hard ?? 0)) return null;
    total = addObjective(
      subtractObjective(total, before?.objective ?? emptyObjective()),
      ev.objective,
    );
    evaluated.push({
      courierIdx: change.courierIdx,
      seq: change.seq,
      eval: ev,
    });
  }
  return { changes: evaluated, total };
}

function better(
  candidate: Move | null,
  best: Move | null,
  current: PlanObjective,
): Move | null {
  if (!candidate) return best;
  if (compareObjective(candidate.total, current) >= 0) return best;
  if (!best || compareObjective(candidate.total, best.total) < 0)
    return candidate;
  return best;
}

function canReceive(
  ctx: Ctx,
  sol: Solution,
  target: Courier,
  sourceIdx: number,
  sourceLeftEmpty: boolean,
): boolean {
  if (target.onBoard) return false;
  if (sol.seqs[target.idx].length > 0) return true;
  const open = openRuns(sol) - (sourceLeftEmpty ? 1 : 0);
  return open < ctx.maxPlanRuns || target.idx === sourceIdx;
}

function relocateMoves(
  ctx: Ctx,
  sol: Solution,
  current: PlanObjective,
): Move | null {
  let best: Move | null = null;
  for (const source of ctx.couriers) {
    const seq = sol.seqs[source.idx];
    for (let i = 0; i < seq.length; i++) {
      if (over(ctx, 'busca local (relocate)')) return best;
      const stop = ctx.stops[seq[i]];
      const members = ctx.groups[stop.group];
      for (const target of ctx.couriers) {
        if (target.idx === source.idx) {
          // Dentro da mesma corrida: uma parada muda de posicao (grupo pode ficar).
          const without = seq.filter((_, k) => k !== i);
          for (let p = 0; p <= without.length; p++) {
            if (p === i) continue;
            const candidate = [
              ...without.slice(0, p),
              seq[i],
              ...without.slice(p),
            ];
            best = better(
              tryMove(ctx, sol, current, [
                { courierIdx: source.idx, seq: candidate },
              ]),
              best,
              current,
            );
          }
          continue;
        }
        if (source.onBoard || stop.lockedToCourier !== null) continue;
        // Entre corridas o grupo inteiro vai junto (mustGoWith).
        if (members.length > 1 && members[0] !== stop.idx) continue;
        const remaining = seq.filter((s) => !members.includes(s));
        if (!canReceive(ctx, sol, target, source.idx, remaining.length === 0))
          continue;
        const trial = tryInsertGroup(
          ctx,
          target,
          sol.seqs[target.idx],
          members,
        );
        if (!trial) continue;
        best = better(
          tryMove(ctx, sol, current, [
            { courierIdx: source.idx, seq: remaining },
            { courierIdx: target.idx, seq: trial.seq },
          ]),
          best,
          current,
        );
      }
    }
  }
  return best;
}

function swapMoves(
  ctx: Ctx,
  sol: Solution,
  current: PlanObjective,
): Move | null {
  let best: Move | null = null;
  for (const a of ctx.couriers) {
    const seqA = sol.seqs[a.idx];
    for (let i = 0; i < seqA.length; i++) {
      for (const b of ctx.couriers) {
        if (b.idx < a.idx) continue;
        const seqB = sol.seqs[b.idx];
        for (let j = a.idx === b.idx ? i + 1 : 0; j < seqB.length; j++) {
          if (over(ctx, 'busca local (swap)')) return best;
          if (a.idx === b.idx) {
            const candidate = [...seqA];
            [candidate[i], candidate[j]] = [candidate[j], candidate[i]];
            best = better(
              tryMove(ctx, sol, current, [
                { courierIdx: a.idx, seq: candidate },
              ]),
              best,
              current,
            );
            continue;
          }
          const sa = ctx.stops[seqA[i]];
          const sb = ctx.stops[seqB[j]];
          if (a.onBoard || b.onBoard) continue;
          if (
            ctx.groups[sa.group].length > 1 ||
            ctx.groups[sb.group].length > 1
          )
            continue;
          if (sa.lockedToCourier !== null || sb.lockedToCourier !== null)
            continue;
          const newA = [...seqA];
          newA[i] = seqB[j];
          const newB = [...seqB];
          newB[j] = seqA[i];
          best = better(
            tryMove(ctx, sol, current, [
              { courierIdx: a.idx, seq: newA },
              { courierIdx: b.idx, seq: newB },
            ]),
            best,
            current,
          );
        }
      }
    }
  }
  return best;
}

/** Or-opt: segmento de 1-3 paradas reposicionado na mesma corrida, nas duas orientacoes. */
function orOptMoves(
  ctx: Ctx,
  sol: Solution,
  current: PlanObjective,
): Move | null {
  let best: Move | null = null;
  for (const courier of ctx.couriers) {
    const seq = sol.seqs[courier.idx];
    for (let len = 1; len <= 3; len++) {
      for (let i = 0; i + len <= seq.length; i++) {
        const segment = seq.slice(i, i + len);
        const rest = [...seq.slice(0, i), ...seq.slice(i + len)];
        for (let p = 0; p <= rest.length; p++) {
          if (over(ctx, 'busca local (or-opt)')) return best;
          for (const piece of len > 1
            ? [segment, [...segment].reverse()]
            : [segment]) {
            if (p === i && piece === segment) continue;
            const candidate = [...rest.slice(0, p), ...piece, ...rest.slice(p)];
            best = better(
              tryMove(ctx, sol, current, [
                { courierIdx: courier.idx, seq: candidate },
              ]),
              best,
              current,
            );
          }
        }
      }
    }
  }
  return best;
}

/**
 * 2-opt intra-corrida: reverte `seq[i..k]`. A avaliacao e a corrida inteira
 * recalculada — com matriz direcional, cada arco interno do segmento troca de
 * sentido e o "delta das duas bordas" do 2-opt simetrico mente.
 */
function twoOptMoves(
  ctx: Ctx,
  sol: Solution,
  current: PlanObjective,
): Move | null {
  let best: Move | null = null;
  for (const courier of ctx.couriers) {
    const seq = sol.seqs[courier.idx];
    for (let i = 0; i < seq.length - 1; i++) {
      for (let k = i + 1; k < seq.length; k++) {
        if (over(ctx, 'busca local (2-opt)')) return best;
        const candidate = [
          ...seq.slice(0, i),
          ...seq.slice(i, k + 1).reverse(),
          ...seq.slice(k + 1),
        ];
        best = better(
          tryMove(ctx, sol, current, [
            { courierIdx: courier.idx, seq: candidate },
          ]),
          best,
          current,
        );
      }
    }
  }
  return best;
}

function improve(ctx: Ctx, sol: Solution): void {
  const neighborhoods = [relocateMoves, swapMoves, orOptMoves, twoOptMoves];
  let guard = 0;
  while (guard < 10_000) {
    guard += 1;
    if (over(ctx, 'busca local')) return;
    const current = solutionObjective(sol);
    let applied = false;
    for (const neighborhood of neighborhoods) {
      const move = neighborhood(ctx, sol, current);
      if (ctx.budget.hitPhase !== null) return;
      if (!move) continue;
      for (const change of move.changes) {
        sol.seqs[change.courierIdx] = change.seq;
        sol.evals[change.courierIdx] = change.eval;
      }
      applied = true;
      break;
    }
    if (!applied) return;
  }
}

// ------------------------------------------------------------------ montagem

function hashInputs(input: PlanInput): { inputsVersion: string; id: string } {
  // O fuso e apresentacao (horas nos motivos), nao entrada do plano: duas
  // filiais com a mesma pergunta em fusos diferentes tem o mesmo plano.
  // `undefined` sai do JSON canonico.
  const config: PlanConfig = { ...input.config, timeZone: undefined };
  const inputsVersion = sha256(
    canonicalJson({
      stops: input.stops,
      couriers: input.couriers,
      matrixComputedAt: input.matrix.computedAt,
      config,
    }),
  );
  const id = `plan_${sha256(
    canonicalJson({
      inputsVersion,
      seed: input.config.seed ?? 0,
      now: input.now,
      origin: input.origin,
    }),
  ).slice(0, 32)}`;
  return { inputsVersion, id };
}

function runsOf(ctx: Ctx, sol: Solution): PlannedRun[] {
  return ctx.couriers
    .map((c) => sol.evals[c.idx])
    .filter((ev): ev is RunEval => ev !== null && ev.run.stops.length > 0)
    .map((ev) => ev.run);
}

function signature(runs: PlannedRun[]): string {
  return runs
    .map((r) => `${r.courierId}:${r.stops.map((s) => s.id).join('>')}`)
    .join('|');
}

function rankSolutions(a: { sol: Solution }, b: { sol: Solution }): number {
  const ua = a.sol.unassigned.size - b.sol.unassigned.size;
  if (ua !== 0) return ua;
  return compareObjective(solutionObjective(a.sol), solutionObjective(b.sol));
}

const STRATEGY_LABEL: Record<Strategy, string> = {
  cheapest: 'insercao-mais-barata',
  'promise-first': 'promessa-primeiro',
  seeded: 'ordem-semeada',
};

function assemble(
  input: PlanInput,
  ctx: Ctx,
  nowIso: string,
  executedPrefixLocked: boolean,
): RunPlan {
  const strategies: Strategy[] = ['cheapest', 'promise-first', 'seeded'];
  const built = strategies.map((strategy) => ({
    strategy,
    sol: construct(ctx, strategy),
  }));
  for (const item of built) {
    if (ctx.budget.hitPhase !== null) break;
    improve(ctx, item.sol);
  }
  built.sort(
    (a, b) =>
      rankSolutions(a, b) ||
      strategies.indexOf(a.strategy) - strategies.indexOf(b.strategy),
  );
  const main = built[0];
  const mainRuns = runsOf(ctx, main.sol);
  const mainSignature = signature(mainRuns);
  const mainUnassigned = [...main.sol.unassigned.keys()].sort().join(',');

  const alternatives: PlanAlternative[] = [];
  const seen = new Set([mainSignature]);
  for (const item of built.slice(1)) {
    if ([...item.sol.unassigned.keys()].sort().join(',') !== mainUnassigned)
      continue;
    const runs = runsOf(ctx, item.sol);
    const sig = signature(runs);
    if (seen.has(sig)) continue;
    seen.add(sig);
    alternatives.push({
      label: STRATEGY_LABEL[item.strategy],
      objective: roundObjective(solutionObjective(item.sol)),
      runs,
    });
    if (alternatives.length >= MAX_ALTERNATIVES) break;
  }

  const unassigned: UnassignedStop[] = [];
  const violations: PlanViolation[] = [];
  let constraintBlocked = false;
  let dataBlocked = false;
  for (const [group, diag] of [...main.sol.unassigned.entries()].sort(
    (a, b) => a[0] - b[0],
  )) {
    for (const m of ctx.groups[group]) {
      const stop = ctx.stops[m];
      unassigned.push({ id: stop.id, reason: diag.detail });
      violations.push({
        code: diag.code,
        detail: diag.detail,
        stopId: stop.id,
      });
    }
    if (diag.code === 'MISSING_ARC' || diag.code === 'TIME_BUDGET')
      dataBlocked = true;
    else constraintBlocked = true;
  }
  for (const ev of main.sol.evals) {
    if (ev) violations.push(...ev.violations);
  }
  if (ctx.budget.hitPhase !== null) {
    violations.push({
      code: 'TIME_BUDGET',
      detail: ctx.budget.cancelled
        ? `cancelado pelo chamador durante ${ctx.budget.hitPhase}; devolvido o melhor plano ate ali`
        : `orcamento de ${ctx.config.timeBudgetMs} ms esgotado durante ${ctx.budget.hitPhase}; devolvido o melhor plano ate ali`,
    });
  }
  const objective = roundObjective(solutionObjective(main.sol));
  let status: PlanStatus = 'FEASIBLE';
  if (constraintBlocked || objective.hardViolations > 0) status = 'INFEASIBLE';
  else if (dataBlocked || ctx.budget.hitPhase !== null) status = 'PARTIAL';

  const { inputsVersion, id } = hashInputs(input);
  return {
    id,
    version: PLAN_VERSION,
    computedAt: new Date().toISOString(),
    basedOnNow: nowIso,
    expiresAt: iso(ctx.nowMs + PLAN_TTL_SEC * 1000),
    inputsVersion,
    status,
    runs: mainRuns,
    unassigned,
    violations,
    objective,
    alternatives,
    dataQuality: {
      matrixSource: ctx.matrix.source,
      missingArcs: ctx.matrix.quality.missingArcs,
      stopsWithoutReadyAt: ctx.stops.filter((s) => s.readyMs === null).length,
      stopsWithoutPromise: ctx.stops.filter((s) => s.promisedMs === null)
        .length,
    },
    executedPrefixLocked,
  };
}

// ------------------------------------------------------------------ API

export function planRuns(input: PlanInput): RunPlan {
  const nowMs = parseIso(input.now, 'now');
  const ctx = buildCtx(input, nowMs, new Map(), new Set());
  return assemble(input, ctx, iso(nowMs), false);
}

/**
 * Replaneja o que falta sem tocar no que ja aconteceu.
 *
 * Para cada entregador informado: o prefixo executado e COPIADO do plano
 * anterior (mesmos horarios, mesma ordem em que foi informado — nunca
 * reordenado nem recalculado); quem ja saiu (`currentPositionIndex` numerico
 * ou algum executado) esta com o restante da SUA corrida a bordo, entao essas
 * paradas continuam com ele e so a ordem e reotimizada a partir de onde ele
 * esta; quem ainda esta na loja sem nada executado devolve suas paradas ao
 * conjunto livre. Todo o resto (outros entregadores, paradas novas, antes nao
 * atribuidas) e replanejado normalmente.
 *
 * `input` e a entrada ATUAL (matriz cujo indice 1..n segue `input.stops`);
 * paradas executadas podem ou nao constar nela — sao ignoradas.
 */
export function replanRemaining(
  input: PlanInput,
  plan: RunPlan,
  executed: ExecutedPrefix | ExecutedPrefix[],
): RunPlan {
  const records = Array.isArray(executed) ? executed : [executed];
  if (records.length === 0) {
    throw new Error(
      'run-planner: replanRemaining sem nenhum prefixo executado',
    );
  }
  const nowMs = Math.max(
    ...records.map((r) => parseIso(r.nowIso, 'executed.nowIso')),
  );
  const overrides = new Map<string, CourierOverride>();
  const skip = new Set<string>();
  const inputIds = new Set(input.stops.map((s) => s.id));
  for (const record of records) {
    const run = plan.runs.find((r) => r.courierId === record.courierId);
    if (!run) {
      throw new Error(
        `run-planner: entregador ${record.courierId} nao tem corrida no plano ${plan.id}`,
      );
    }
    if (overrides.has(record.courierId)) {
      throw new Error(
        `run-planner: prefixo executado repetido para ${record.courierId}`,
      );
    }
    const byStopId = new Map(run.stops.map((s) => [s.id, s] as const));
    const lockedPrefix: PlannedStop[] = record.executedStopIds.map((id, i) => {
      const old = byStopId.get(id);
      if (!old) {
        throw new Error(
          `run-planner: parada executada ${id} nao pertence a corrida de ${record.courierId} no plano ${plan.id}`,
        );
      }
      skip.add(id);
      return { ...old, sequence: i + 1 };
    });
    if (record.currentPositionIndex !== 'origin') {
      const index = record.currentPositionIndex;
      if (!Number.isInteger(index) || index < 0 || index >= input.matrix.size) {
        throw new Error(
          `run-planner: currentPositionIndex ${String(index)} fora da matriz (${input.matrix.size} pontos)`,
        );
      }
    }
    const onBoard =
      lockedPrefix.length > 0 || record.currentPositionIndex !== 'origin';
    const onBoardStopIds = onBoard
      ? run.stops.map((s) => s.id).filter((id) => !skip.has(id))
      : [];
    for (const id of onBoardStopIds) {
      if (!inputIds.has(id)) {
        throw new Error(
          `run-planner: parada ${id} esta a bordo de ${record.courierId} mas nao consta na entrada do replan`,
        );
      }
    }
    overrides.set(record.courierId, {
      availableMs: nowMs,
      startIndex:
        record.currentPositionIndex === 'origin'
          ? 0
          : record.currentPositionIndex,
      onBoard,
      lockedPrefix,
      lockedDepartAt: onBoard ? run.departAt : null,
      onBoardStopIds,
    });
  }
  const ctx = buildCtx(input, nowMs, overrides, skip);
  const result = assemble(input, ctx, iso(nowMs), true);
  for (const run of result.runs) {
    const o = overrides.get(run.courierId);
    if (!o || !o.onBoard) continue;
    run.reasons.unshift(
      `prefixo executado (${o.lockedPrefix.length} parada(s)) copiado do plano ${plan.id}; restante recalculado a partir de ${pointLabel(
        ctx,
        o.startIndex,
      )} as ${hhmm(ctx, nowMs)}`,
    );
    run.reasonCodes.unshift({
      code: 'PREFIX_LOCKED',
      params: { count: o.lockedPrefix.length },
    });
  }
  return result;
}

export interface OracleResult {
  objective: PlanObjective;
  runs: PlannedRun[];
}

/**
 * Forca bruta sobre a MESMA funcao de avaliacao: enumera toda particao
 * ordenada das paradas entre os entregadores (n! x C(n+m-1, m-1) folhas) e
 * devolve o melhor plano sem violacao dura com TODAS as paradas atribuidas;
 * `null` se nao existe. So para specs (n <= ORACLE_MAX_STOPS).
 */
export function enumerateOptimal(input: PlanInput): OracleResult | null {
  if (input.stops.length > ORACLE_MAX_STOPS) {
    throw new Error(
      `run-planner: enumerateOptimal aceita ate ${ORACLE_MAX_STOPS} paradas (recebeu ${input.stops.length})`,
    );
  }
  const nowMs = parseIso(input.now, 'now');
  const ctx = buildCtx(
    { ...input, clock: () => 0, cancel: undefined },
    nowMs,
    new Map(),
    new Set(),
  );
  ctx.deadline = Number.POSITIVE_INFINITY;
  const m = ctx.couriers.length;
  const n = ctx.stops.length;
  if (m === 0)
    return n === 0 ? { objective: emptyObjective(), runs: [] } : null;
  const seqs: number[][] = ctx.couriers.map(() => []);
  let best: { objective: PlanObjective; runs: PlannedRun[] } | null = null;

  const leaf = (): void => {
    if (openRuns({ seqs, evals: [], unassigned: new Map() }) > ctx.maxPlanRuns)
      return;
    let total = emptyObjective();
    const runs: PlannedRun[] = [];
    for (const courier of ctx.couriers) {
      const seq = seqs[courier.idx];
      const groupsHere = new Set(seq.map((s) => ctx.stops[s].group));
      for (const g of groupsHere) {
        if (ctx.groups[g].some((member) => !seq.includes(member))) return;
      }
      if (seq.length === 0) continue;
      const ev = evaluateRun(ctx, courier, seq);
      if (ev.hard > 0) return;
      total = addObjective(total, ev.objective);
      runs.push(ev.run);
    }
    if (!best || compareObjective(total, best.objective) < 0) {
      best = { objective: total, runs };
    }
  };

  const place = (stopIdx: number): void => {
    if (stopIdx === n) {
      leaf();
      return;
    }
    for (let c = 0; c < m; c++) {
      const seq = seqs[c];
      for (let p = 0; p <= seq.length; p++) {
        seq.splice(p, 0, stopIdx);
        place(stopIdx + 1);
        seq.splice(p, 1);
      }
    }
  };
  place(0);
  if (!best) return null;
  const found: { objective: PlanObjective; runs: PlannedRun[] } = best;
  return { objective: roundObjective(found.objective), runs: found.runs };
}

/**
 * Avalia uma atribuicao dada (ids por entregador) com a mesma funcao de custo
 * do planejador. Para specs e para o painel mostrar "quanto custaria a ordem
 * que o operador quer" sem reimplementar a conta.
 */
export function evaluateAssignment(
  input: PlanInput,
  assignment: Array<{ courierId: string; stopIds: string[] }>,
): {
  objective: PlanObjective;
  runs: PlannedRun[];
  violations: PlanViolation[];
} {
  const nowMs = parseIso(input.now, 'now');
  const ctx = buildCtx(
    { ...input, clock: () => 0, cancel: undefined },
    nowMs,
    new Map(),
    new Set(),
  );
  let total = emptyObjective();
  const runs: PlannedRun[] = [];
  const violations: PlanViolation[] = [];
  for (const entry of assignment) {
    const courier = ctx.couriers.find((c) => c.id === entry.courierId);
    if (!courier)
      throw new Error(
        `run-planner: entregador ${entry.courierId} nao esta na entrada`,
      );
    const seq = entry.stopIds.map((id) => {
      const stop = ctx.stops.find((s) => s.id === id);
      if (!stop)
        throw new Error(`run-planner: parada ${id} nao esta na entrada`);
      return stop.idx;
    });
    const ev = evaluateRun(ctx, courier, seq);
    total = addObjective(total, ev.objective);
    runs.push(ev.run);
    violations.push(...ev.violations);
  }
  return { objective: roundObjective(total), runs, violations };
}
