/**
 * PREVISAO DE PREPARO — nucleo PURO da Sinapse Chegada (sem NestJS, sem banco).
 *
 * Responde uma pergunta so: "se este pedido entrar agora, quando ele fica
 * pronto?" — e responde com duas horas (mediana e P80), a origem de cada uma
 * (`basis`) e o que faltou (`notes`). Quem le a resposta precisa saber se o
 * numero veio de OBSERVACAO recente, de REGRA configurada pela loja ou de um
 * FALLBACK conservador; um minuto "observado" e um minuto "chutado" nao valem
 * o mesmo na hora de prometer ao cliente.
 *
 * Tres decisoes de modelagem, todas deliberadas:
 *
 *  1. ITENS EM PARALELO NAO SE SOMAM. Uma estacao com paralelismo 4 assa quatro
 *     pizzas ao mesmo tempo; o tempo dela e o do item mais longo, nao a soma.
 *     Quando os itens excedem o paralelismo, viram FILAS: cada unidade e um
 *     trabalho, ordenado do mais longo para o mais curto e encaixado no slot
 *     que libera antes (list scheduling). Com trabalhos <= slots, isso reduz a
 *     "maior item"; com mais trabalhos, distribui sem somar tudo numa fila so.
 *     Estacoes distintas trabalham em paralelo entre si: pronto = max.
 *
 *  2. QUANTIS SO COM AMOSTRA. Mediana e P80 saem de observacoes recentes
 *     APENAS quando ha `minSamples` (padrao 20) para a chave mais especifica
 *     disponivel — (categoria, estacao), depois (categoria). Abaixo disso a
 *     estimativa e a regra configurada; sem regra, um fallback conservador
 *     rotulado como tal. Vinte e um piso de regra configurada, nao um limiar
 *     estatistico: abaixo dele, um unico dia atipico domina a mediana.
 *
 *  3. NADA CONTA DUAS VEZES. Fila a frente entra como espera ANTES da estacao
 *     comecar (uma vez); a duracao dos itens entra no escalonamento (uma vez);
 *     um id repetido na cesta e descartado com nota. Fila sem duracao media
 *     observada NAO vira zero calado: vira `waitSec: null` e nota "fila sem
 *     medicao", para o painel mostrar que a espera existe e nao foi estimada.
 *
 * Vocabulario: tudo aqui e ESTIMATIVA a partir de observacao ou de regra
 * configurada. Nao ha modelo ajustado; as constantes sao pisos operacionais.
 */

// ---------------------------------------------------------------- entrada

export type PrepBasis = 'observed' | 'rule' | 'fallback' | 'mixed';

export interface PrepItemInput {
  id: string;
  categoryId: string | null;
  stationId: string | null;
  /** Unidades a preparar; cada unidade e um trabalho no escalonamento. */
  quantity: number;
  /** Regra configurada (minutos por unidade) do item ou da categoria; `null` = sem regra. */
  ruleMinutes: number | null;
}

export interface PrepStationInput {
  id: string;
  /** Trabalhos simultaneos que a estacao comporta (>= 1). */
  parallelism: number;
  /** Tickets ja na fila desta estacao, antes deste pedido. */
  queueAhead: number;
  /** Duracao media observada por ticket nesta estacao; `null` = sem medicao. */
  avgTicketMinutes: number | null;
}

export interface PrepSampleInput {
  categoryId: string | null;
  stationId: string | null;
  /** Minutos observados do inicio ao pronto de um item. */
  minutes: number;
}

export interface PrepForecastConfig {
  /** Amostra minima para usar quantis observados; padrao `PREP_DEFAULT_MIN_SAMPLES`. */
  minSamples?: number;
  /** Minutos por unidade quando nao ha amostra nem regra (rotulado 'fallback'). */
  fallbackMinutes: number;
  /** false = a faixa P80 e desligada e `readyAtP80` repete `readyAtP50` (com nota). */
  quantileP80: boolean;
}

export interface PrepForecastInput {
  now: string;
  items: PrepItemInput[];
  stations: PrepStationInput[];
  /** Observacoes recentes (janela decidida por quem chama). */
  samples: PrepSampleInput[];
  config: PrepForecastConfig;
}

// ------------------------------------------------------------------ saida

export interface PrepStationForecast {
  /** `null` agrupa itens sem estacao cadastrada (tratados em serie). */
  stationId: string | null;
  /** Quando a estacao comeca este pedido: `now` + espera da fila a frente. */
  startsAt: string;
  /** Pronto pela mediana. */
  readyAt: string;
  /** Pronto pela faixa alta (P80); igual a `readyAt` quando nao ha faixa. */
  readyAtP80: string;
  basis: PrepBasis;
  /** Espera pela fila a frente; `null` quando ha fila mas nenhuma medicao. */
  waitSec: number | null;
  /** Menor amostra entre os itens observados desta estacao; 0 sem observados. */
  sampleSize: number;
  itemIds: string[];
}

export interface PrepForecast {
  /** O `now` que o chamador passou; toda hora daqui e relativa a ele. */
  basedOnNow: string;
  readyAtP50: string;
  readyAtP80: string;
  basis: PrepBasis;
  /**
   * Menor amostra entre os itens estimados por observacao (elo mais fraco).
   * 0 quando nenhum item usou observacao.
   */
  sampleSize: number;
  perStation: PrepStationForecast[];
  /**
   * `readyAtP80 - readyAtP50` em segundos. Com basis 'rule'/'fallback' vale 0
   * porque nao existe faixa observada — 0 aqui e "sem faixa medida", nunca
   * "certeza"; `basis` e `notes` carregam essa distincao.
   */
  uncertaintySec: number;
  notes: string[];
}

export const PREP_DEFAULT_MIN_SAMPLES = 20;
export const PREP_P50_QUANTILE = 0.5;
export const PREP_P80_QUANTILE = 0.8;

// ----------------------------------------------------------------- utilidades
// Compartilhadas pelo nucleo de chegada (arrival-estimate, capacity-evaluator,
// arrival-quality): mesma regra de parse e de arredondamento em todo lugar.

export function parseIsoMs(value: string, label: string): number {
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) {
    throw new Error(`arrival: ${label} nao e uma data ISO valida: ${value}`);
  }
  return ms;
}

export function isoFromMs(ms: number): string {
  return new Date(Math.round(ms)).toISOString();
}

/**
 * Quantil por posto (nearest-rank), sem interpolacao: indice ceil(n*q)-1 do
 * vetor ordenado. Mesma convencao de `evals/offline-eval.ts`. Sem interpolar,
 * o valor devolvido e sempre uma observacao real, nunca um numero que ninguem
 * mediu.
 */
export function quantileNearestRank(values: number[], q: number): number {
  if (values.length === 0) {
    throw new Error('arrival: quantil de vetor vazio');
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * q) - 1),
  );
  return sorted[index];
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

// ------------------------------------------------------------ modelo interno

type ItemBasis = Exclude<PrepBasis, 'mixed'>;

interface ItemEstimate {
  item: PrepItemInput;
  /** Trabalhos (unidades) desta linha; quantity fracionaria e arredondada para cima. */
  jobs: number;
  p50Min: number;
  p80Min: number;
  basis: ItemBasis;
  sampleSize: number;
}

interface SampleIndex {
  byCategoryStation: Map<string, number[]>;
  byCategory: Map<string, number[]>;
}

function indexSamples(samples: PrepSampleInput[]): SampleIndex {
  const byCategoryStation = new Map<string, number[]>();
  const byCategory = new Map<string, number[]>();
  for (const sample of samples) {
    if (sample.categoryId === null) continue;
    if (!isFiniteNonNegative(sample.minutes)) continue;
    const categoryKey = sample.categoryId;
    push(byCategory, categoryKey, sample.minutes);
    if (sample.stationId !== null) {
      push(
        byCategoryStation,
        `${categoryKey}|${sample.stationId}`,
        sample.minutes,
      );
    }
  }
  return { byCategoryStation, byCategory };
}

function push(map: Map<string, number[]>, key: string, value: number): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function observedFor(
  item: PrepItemInput,
  index: SampleIndex,
  minSamples: number,
): number[] | null {
  if (item.categoryId === null) return null;
  if (item.stationId !== null) {
    const specific = index.byCategoryStation.get(
      `${item.categoryId}|${item.stationId}`,
    );
    if (specific && specific.length >= minSamples) return specific;
  }
  const byCategory = index.byCategory.get(item.categoryId);
  if (byCategory && byCategory.length >= minSamples) return byCategory;
  return null;
}

function estimateItem(
  item: PrepItemInput,
  index: SampleIndex,
  config: Required<PrepForecastConfig>,
): ItemEstimate {
  const jobs = Math.ceil(item.quantity);
  const observed = observedFor(item, index, config.minSamples);
  if (observed) {
    const p50 = quantileNearestRank(observed, PREP_P50_QUANTILE);
    const p80 = config.quantileP80
      ? quantileNearestRank(observed, PREP_P80_QUANTILE)
      : p50;
    return {
      item,
      jobs,
      p50Min: p50,
      p80Min: Math.max(p50, p80),
      basis: 'observed',
      sampleSize: observed.length,
    };
  }
  if (isFiniteNonNegative(item.ruleMinutes)) {
    return {
      item,
      jobs,
      p50Min: item.ruleMinutes,
      p80Min: item.ruleMinutes,
      basis: 'rule',
      sampleSize: 0,
    };
  }
  return {
    item,
    jobs,
    p50Min: config.fallbackMinutes,
    p80Min: config.fallbackMinutes,
    basis: 'fallback',
    sampleSize: 0,
  };
}

/**
 * Makespan por list scheduling (LPT): trabalhos do mais longo ao mais curto,
 * cada um no slot que libera antes. Com trabalhos <= slots o resultado e o
 * maior trabalho — "itens em paralelo nao se somam". Determinismo: desempate
 * pela ordem de entrada (sort estavel) e pelo slot de menor indice.
 */
export function makespanMinutes(
  durationsMinutes: number[],
  parallelism: number,
): number {
  if (durationsMinutes.length === 0) return 0;
  const slots = new Array<number>(Math.max(1, Math.floor(parallelism))).fill(0);
  const ordered = [...durationsMinutes].sort((a, b) => b - a);
  for (const duration of ordered) {
    let best = 0;
    for (let i = 1; i < slots.length; i++) {
      if (slots[i] < slots[best]) best = i;
    }
    slots[best] += duration;
  }
  return Math.max(...slots);
}

function combineBasis(bases: ItemBasis[]): PrepBasis {
  const distinct = new Set(bases);
  if (distinct.size === 1) return bases[0];
  if (distinct.size === 0) return 'fallback';
  return 'mixed';
}

function minSample(estimates: ItemEstimate[]): number {
  const observed = estimates.filter((e) => e.basis === 'observed');
  if (observed.length === 0) return 0;
  return Math.min(...observed.map((e) => e.sampleSize));
}

// -------------------------------------------------------------------- nucleo

export function forecastPrep(input: PrepForecastInput): PrepForecast {
  const nowMs = parseIsoMs(input.now, 'now');
  const config: Required<PrepForecastConfig> = {
    minSamples: input.config.minSamples ?? PREP_DEFAULT_MIN_SAMPLES,
    fallbackMinutes: input.config.fallbackMinutes,
    quantileP80: input.config.quantileP80,
  };
  if (!isFiniteNonNegative(config.fallbackMinutes)) {
    throw new Error(
      `arrival: config.fallbackMinutes invalido: ${String(
        input.config.fallbackMinutes,
      )}`,
    );
  }
  const notes: string[] = [];
  const index = indexSamples(input.samples);

  // Itens validos, sem repeticao de id (nunca contar preparo duas vezes).
  const seen = new Set<string>();
  const estimates: ItemEstimate[] = [];
  for (const item of input.items) {
    if (seen.has(item.id)) {
      notes.push(`item ${item.id} repetido na cesta: contado uma vez`);
      continue;
    }
    seen.add(item.id);
    if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
      notes.push(
        `item ${item.id} com quantidade invalida (${String(
          item.quantity,
        )}): ignorado`,
      );
      continue;
    }
    estimates.push(estimateItem(item, index, config));
  }

  if (estimates.length === 0) {
    notes.push('sem itens para preparar: pronto = agora, sem base observada');
    const now = isoFromMs(nowMs);
    return {
      basedOnNow: now,
      readyAtP50: now,
      readyAtP80: now,
      basis: 'fallback',
      sampleSize: 0,
      perStation: [],
      uncertaintySec: 0,
      notes,
    };
  }

  // Agrupamento por estacao (null = sem estacao), na ordem de primeira aparicao.
  const stationsById = new Map(input.stations.map((s) => [s.id, s]));
  const groups = new Map<string | null, ItemEstimate[]>();
  for (const estimate of estimates) {
    const key =
      estimate.item.stationId !== null &&
      stationsById.has(estimate.item.stationId)
        ? estimate.item.stationId
        : null;
    if (key === null && estimate.item.stationId !== null) {
      notes.push(
        `estacao ${estimate.item.stationId} do item ${estimate.item.id} nao cadastrada: tratada em serie, fila desconhecida`,
      );
    }
    const list = groups.get(key);
    if (list) list.push(estimate);
    else groups.set(key, [estimate]);
  }

  const perStation: PrepStationForecast[] = [];
  for (const [stationId, group] of groups) {
    const station = stationId === null ? null : stationsById.get(stationId);
    let parallelism = 1;
    let waitSec: number | null = 0;
    if (station) {
      if (Number.isFinite(station.parallelism) && station.parallelism >= 1) {
        parallelism = Math.floor(station.parallelism);
      } else {
        notes.push(
          `estacao ${station.id} com paralelismo invalido (${String(
            station.parallelism,
          )}): tratada em serie`,
        );
      }
      const queue = Number.isFinite(station.queueAhead)
        ? Math.max(0, station.queueAhead)
        : 0;
      if (queue > 0) {
        if (
          station.avgTicketMinutes !== null &&
          isFiniteNonNegative(station.avgTicketMinutes)
        ) {
          waitSec = Math.round(
            ((queue * station.avgTicketMinutes) / parallelism) * 60,
          );
        } else {
          waitSec = null;
          notes.push(
            `fila sem medicao: estacao ${station.id} tem ${queue} ticket(s) a frente e nenhuma duracao media observada; espera nao estimada`,
          );
        }
      }
    } else if (stationId === null) {
      waitSec = null;
      notes.push(
        `${group.length} item(ns) sem estacao cadastrada: tratados em serie, fila desconhecida`,
      );
    }

    const p50Jobs: number[] = [];
    const p80Jobs: number[] = [];
    for (const estimate of group) {
      for (let i = 0; i < estimate.jobs; i++) {
        p50Jobs.push(estimate.p50Min);
        p80Jobs.push(estimate.p80Min);
      }
    }
    const startsMs = nowMs + (waitSec ?? 0) * 1000;
    const readyMs = startsMs + makespanMinutes(p50Jobs, parallelism) * 60_000;
    const readyP80Ms =
      startsMs + makespanMinutes(p80Jobs, parallelism) * 60_000;
    perStation.push({
      stationId,
      startsAt: isoFromMs(startsMs),
      readyAt: isoFromMs(readyMs),
      readyAtP80: isoFromMs(Math.max(readyMs, readyP80Ms)),
      basis: combineBasis(group.map((e) => e.basis)),
      waitSec,
      sampleSize: minSample(group),
      itemIds: group.map((e) => e.item.id),
    });
  }

  // Estacoes distintas trabalham em paralelo: pronto do pedido = a mais tardia.
  const readyP50Ms = Math.max(
    ...perStation.map((s) => parseIsoMs(s.readyAt, 'perStation.readyAt')),
  );
  const readyP80Ms = Math.max(
    ...perStation.map((s) => parseIsoMs(s.readyAtP80, 'perStation.readyAtP80')),
  );

  const observedCount = estimates.filter((e) => e.basis === 'observed').length;
  const ruleCount = estimates.filter((e) => e.basis === 'rule').length;
  const fallbackCount = estimates.filter((e) => e.basis === 'fallback').length;
  if (observedCount > 0) {
    notes.push(
      `${observedCount} item(ns) com estimativa observada (amostra minima ${config.minSamples})`,
    );
  }
  if (ruleCount > 0) {
    notes.push(
      `${ruleCount} item(ns) sem amostra suficiente: regra configurada`,
    );
  }
  if (fallbackCount > 0) {
    notes.push(
      `${fallbackCount} item(ns) sem amostra e sem regra: fallback conservador de ${config.fallbackMinutes} min por unidade`,
    );
  }
  if (!config.quantileP80) {
    notes.push(
      'faixa P80 desligada por configuracao: readyAtP80 repete readyAtP50',
    );
  }

  return {
    basedOnNow: isoFromMs(nowMs),
    readyAtP50: isoFromMs(readyP50Ms),
    readyAtP80: isoFromMs(readyP80Ms),
    basis: combineBasis(estimates.map((e) => e.basis)),
    sampleSize: minSample(estimates),
    perStation,
    uncertaintySec: Math.round((readyP80Ms - readyP50Ms) / 1000),
    notes,
  };
}
