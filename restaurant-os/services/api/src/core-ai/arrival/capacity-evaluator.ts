import {
  estimateArrival,
  type ArrivalEstimate,
  type TravelSource,
} from './arrival-estimate';
import {
  forecastPrep,
  parseIsoMs,
  type PrepForecast,
  type PrepForecastConfig,
  type PrepItemInput,
  type PrepSampleInput,
  type PrepStationInput,
} from './prep-forecast';

/**
 * AVALIADOR DE CAPACIDADE — nucleo PURO da Sinapse Chegada.
 *
 * Pergunta que ele responde: "a loja consegue prometer a este endereco, agora,
 * dentro da janela que ela anuncia?" A resposta considera COZINHA (previsao de
 * preparo), COLETA (quando um entregador com bau livre esta disponivel),
 * DESLOCAMENTO (trajeto ate o endereco) e ATENDIMENTO na porta — nessa ordem,
 * cada trecho uma vez, via `estimateArrival`.
 *
 * ISOCRONA NAO E CAPACIDADE. Um endereco a 10 minutos de trajeto "cabe" na
 * isocrona de 30, e mesmo assim nao se consegue prometer 30 quando a cozinha
 * esta com 25 minutos de fila e o unico entregador volta em 20. Por isso o
 * avaliador nunca decide olhando so `travelSec`; o spec guarda o caso.
 *
 * TRES RESPOSTAS, NAO DUAS. `canPromise` e `true`, `false` ou `null`. `null`
 * significa que faltou dado indispensavel (`limiting: 'DATA'`, `missing`
 * nomeia o que faltou) — e nao "provavelmente sim". Frota vazia e FATO
 * (ninguem para entregar -> FLEET); frota sem hora de disponibilidade e
 * DADO FALTANTE (DATA). Sao coisas diferentes e recebem rotulos diferentes.
 *
 * PROMESSA COM A FAIXA ALTA. `withinPromise` compara a mediana com a janela;
 * `canPromise` compara o P80. Prometer pela mediana significa errar para mais
 * em quase metade dos pedidos; a promessa e um compromisso e usa a faixa alta.
 * Sem faixa observada (regra/fallback) as duas coincidem e `confidence` diz
 * 'RULE'.
 *
 * MODO. Em 'OBSERVE' o avaliador so mede: `recommendation` e sempre `null`,
 * mesmo quando a promessa nao cabe. Em 'RECOMMEND' ele devolve um texto
 * estruturado (codigo + minutos sugeridos + limitante) e NAO executa nada —
 * quem muda a promessa da loja e um humano, em outra camada.
 *
 * Atribuicao do limitante por contrafactual, em ordem fixa: se sem a espera
 * pelo entregador caberia -> FLEET; se sem o preparo caberia -> KITCHEN; se
 * sem o trajeto caberia -> DISTANCE; senao, o maior dos tres. E uma REGRA
 * configurada de leitura, nao uma inferencia sobre causa: diz qual trecho, se
 * fosse zero, faria a promessa caber.
 */

export type CapacityMode = 'OBSERVE' | 'RECOMMEND';
export type CapacityLimiting = 'KITCHEN' | 'FLEET' | 'DISTANCE' | 'DATA';
export type CapacityConfidence = 'INSUFFICIENT' | 'RULE' | 'OBSERVED';
export type CapacityRecommendationCode =
  'KEEP_PROMISE' | 'EXTEND_PROMISE' | 'DO_NOT_PROMISE' | 'COLLECT_DATA';

export interface CapacityCourierInput {
  courierId: string;
  /** Agora, ou o `returnDueAt` da corrida atual; `null` = hora desconhecida. */
  availableAt: string | null;
  capacityUnitsFree: number;
}

export interface CapacityInput {
  now: string;
  address: {
    travelSec: number | null;
    source: TravelSource;
  };
  basket: {
    items: PrepItemInput[];
    /** Ocupacao no bau; padrao = soma das quantidades. */
    units?: number;
  };
  kitchen: {
    stations: PrepStationInput[];
    samples: PrepSampleInput[];
    config: PrepForecastConfig;
  };
  fleet: CapacityCourierInput[];
  /** O que a loja promete ao cliente (minutos a partir de agora). */
  promiseWindow: { minMinutes: number; maxMinutes: number };
  mode: CapacityMode;
  collect?: {
    /** Padrao `DEFAULT_PICKUP_SLACK_SEC` (regra configurada, anotada em `notes`). */
    pickupSlackSec?: number;
    /** Padrao `DEFAULT_SERVICE_SEC` (regra configurada, anotada em `notes`). */
    serviceSec?: number;
  };
}

export interface CapacityRecommendation {
  code: CapacityRecommendationCode;
  /** Janela maxima que caberia pelo P80, arredondada para cima em blocos de 5 min. */
  suggestedMaxMinutes: number | null;
  limiting: CapacityLimiting | null;
  text: string;
}

export interface CapacityEvaluation {
  mode: CapacityMode;
  /** `null` quando faltou dado indispensavel — nunca "provavelmente sim". */
  canPromise: boolean | null;
  /** Chegada estimada pela mediana. */
  earliestArrivalAt: string | null;
  earliestArrivalAtP80: string | null;
  /** Mediana dentro de `promiseWindow.maxMinutes`. */
  withinPromise: boolean | null;
  limiting: CapacityLimiting | null;
  confidence: CapacityConfidence;
  /** Texto da recomendacao; sempre `null` em 'OBSERVE'. */
  recommendation: string | null;
  recommendationDetail: CapacityRecommendation | null;
  chosenCourierId: string | null;
  prep: PrepForecast | null;
  arrival: ArrivalEstimate | null;
  missing: string[];
  notes: string[];
}

/** Folga de coleta padrao (conferir, embalar, sair): regra configurada. */
export const DEFAULT_PICKUP_SLACK_SEC = 120;
/** Atendimento na porta padrao (estacionar, entregar, cobrar): regra configurada. */
export const DEFAULT_SERVICE_SEC = 180;
const SUGGESTION_STEP_MIN = 5;

function minutesBetween(fromMs: number, toMs: number): number {
  return Math.round(((toMs - fromMs) / 60_000) * 10) / 10;
}

function labelOf(limiting: CapacityLimiting | null): string {
  switch (limiting) {
    case 'KITCHEN':
      return 'cozinha';
    case 'FLEET':
      return 'frota';
    case 'DISTANCE':
      return 'distancia';
    case 'DATA':
      return 'dado faltante';
    default:
      return 'nenhum';
  }
}

interface FleetPick {
  courierId: string | null;
  availableAt: string | null;
  /** 'FLEET' = fato (ninguem cabe); 'DATA' = hora desconhecida; null = escolhido. */
  blocker: 'FLEET' | 'DATA' | null;
  notes: string[];
}

function pickCourier(
  fleet: CapacityCourierInput[],
  unitsNeeded: number,
): FleetPick {
  const notes: string[] = [];
  if (fleet.length === 0) {
    return {
      courierId: null,
      availableAt: null,
      blocker: 'FLEET',
      notes: ['frota vazia: nenhum entregador cadastrado para esta loja'],
    };
  }
  const withCapacity = fleet.filter(
    (c) =>
      Number.isFinite(c.capacityUnitsFree) &&
      c.capacityUnitsFree >= unitsNeeded,
  );
  if (withCapacity.length === 0) {
    return {
      courierId: null,
      availableAt: null,
      blocker: 'FLEET',
      notes: [
        `nenhum entregador com ${unitsNeeded} unidade(s) livre(s) no bau`,
      ],
    };
  }
  const withTime = withCapacity.filter((c) => c.availableAt !== null);
  const withoutTime = withCapacity.length - withTime.length;
  if (withTime.length === 0) {
    return {
      courierId: null,
      availableAt: null,
      blocker: 'DATA',
      notes: [
        `${withoutTime} entregador(es) com bau livre mas sem hora de disponibilidade conhecida`,
      ],
    };
  }
  if (withoutTime > 0) {
    notes.push(
      `${withoutTime} entregador(es) sem hora de disponibilidade ignorado(s) na escolha (poderiam estar livres antes)`,
    );
  }
  let best = withTime[0];
  let bestMs = parseIsoMs(best.availableAt as string, 'fleet.availableAt');
  for (const candidate of withTime.slice(1)) {
    const ms = parseIsoMs(candidate.availableAt as string, 'fleet.availableAt');
    if (ms < bestMs) {
      best = candidate;
      bestMs = ms;
    }
  }
  return {
    courierId: best.courierId,
    availableAt: best.availableAt,
    blocker: null,
    notes,
  };
}

function attributeLimiting(
  nowMs: number,
  arrival: ArrivalEstimate,
  courierAvailableAt: string,
  promiseMaxMs: number,
): CapacityLimiting {
  const readyP80Ms = parseIsoMs(arrival.readyAtP80 as string, 'readyAtP80');
  const arriveP80Ms = parseIsoMs(arrival.arriveAtP80 as string, 'arriveAtP80');
  const courierMs = Math.max(
    nowMs,
    parseIsoMs(courierAvailableAt, 'courierAvailableAt'),
  );
  const prepSec = Math.max(0, (readyP80Ms - nowMs) / 1000);
  const waitSec = Math.max(0, (courierMs - Math.max(readyP80Ms, nowMs)) / 1000);
  const travelSec = arrival.components.travelSec ?? 0;
  const totalSec = (arriveP80Ms - nowMs) / 1000;
  const budgetSec = (promiseMaxMs - nowMs) / 1000;
  if (totalSec - waitSec <= budgetSec) return 'FLEET';
  if (totalSec - prepSec <= budgetSec) return 'KITCHEN';
  if (totalSec - travelSec <= budgetSec) return 'DISTANCE';
  if (prepSec >= waitSec && prepSec >= travelSec) return 'KITCHEN';
  if (waitSec >= travelSec) return 'FLEET';
  return 'DISTANCE';
}

function roundUpToStep(minutes: number): number {
  return Math.ceil(minutes / SUGGESTION_STEP_MIN) * SUGGESTION_STEP_MIN;
}

export function evaluateCapacity(input: CapacityInput): CapacityEvaluation {
  const nowMs = parseIsoMs(input.now, 'now');
  const notes: string[] = [];
  const missing: string[] = [];

  if (
    !Number.isFinite(input.promiseWindow.maxMinutes) ||
    input.promiseWindow.maxMinutes <= 0
  ) {
    missing.push('promiseWindow.maxMinutes');
  }
  if (input.basket.items.length === 0) missing.push('basket.items');
  if (input.address.travelSec === null) missing.push('address.travelSec');

  const pickupSlackSec =
    input.collect?.pickupSlackSec ?? DEFAULT_PICKUP_SLACK_SEC;
  const serviceSec = input.collect?.serviceSec ?? DEFAULT_SERVICE_SEC;
  if (input.collect?.pickupSlackSec === undefined) {
    notes.push(
      `folga de coleta padrao de ${DEFAULT_PICKUP_SLACK_SEC}s (regra configurada)`,
    );
  }
  if (input.collect?.serviceSec === undefined) {
    notes.push(
      `atendimento na porta padrao de ${DEFAULT_SERVICE_SEC}s (regra configurada)`,
    );
  }

  const prep =
    input.basket.items.length > 0
      ? forecastPrep({
          now: input.now,
          items: input.basket.items,
          stations: input.kitchen.stations,
          samples: input.kitchen.samples,
          config: input.kitchen.config,
        })
      : null;

  const unitsNeeded =
    input.basket.units ??
    input.basket.items.reduce(
      (sum, item) =>
        sum + (Number.isFinite(item.quantity) ? Math.max(0, item.quantity) : 0),
      0,
    );
  const fleet = pickCourier(input.fleet, unitsNeeded);
  notes.push(...fleet.notes);
  if (fleet.blocker === 'DATA') missing.push('fleet.availableAt');

  const arrival =
    prep !== null
      ? estimateArrival({
          now: input.now,
          prep,
          collectWindow: {
            courierAvailableAt: fleet.availableAt,
            pickupSlackSec,
          },
          travelSec: input.address.travelSec,
          travelSource: input.address.source,
          serviceSec,
        })
      : null;

  const base = {
    mode: input.mode,
    chosenCourierId: fleet.courierId,
    prep,
    arrival,
    notes,
  };

  // Frota vazia ou sem bau livre e FATO: nao se promete o que ninguem leva.
  if (fleet.blocker === 'FLEET') {
    const detail: CapacityRecommendation = {
      code: 'DO_NOT_PROMISE',
      suggestedMaxMinutes: null,
      limiting: 'FLEET',
      text: `Sem entregador disponivel para este pedido (${fleet.notes.join('; ')}). Nao ha base para prometer horario. Nada foi alterado.`,
    };
    return {
      ...base,
      canPromise: false,
      earliestArrivalAt: null,
      earliestArrivalAtP80: null,
      withinPromise: false,
      limiting: 'FLEET',
      confidence: prep?.basis === 'observed' ? 'OBSERVED' : 'RULE',
      recommendation: input.mode === 'RECOMMEND' ? detail.text : null,
      recommendationDetail: input.mode === 'RECOMMEND' ? detail : null,
      missing,
    };
  }

  if (
    missing.length > 0 ||
    arrival === null ||
    arrival.arriveAtP50 === null ||
    arrival.arriveAtP80 === null
  ) {
    if (arrival) {
      for (const field of arrival.missing) {
        const name =
          field === 'courierAvailableAt' ? 'fleet.availableAt' : field;
        if (!missing.includes(name)) missing.push(name);
      }
    }
    const detail: CapacityRecommendation = {
      code: 'COLLECT_DATA',
      suggestedMaxMinutes: null,
      limiting: 'DATA',
      text: `Sem dado indispensavel (${missing.join(', ')}): nao ha base para prometer nem para recusar. Nada foi alterado.`,
    };
    return {
      ...base,
      canPromise: null,
      earliestArrivalAt: arrival?.arriveAtP50 ?? null,
      earliestArrivalAtP80: arrival?.arriveAtP80 ?? null,
      withinPromise: null,
      limiting: 'DATA',
      confidence: 'INSUFFICIENT',
      recommendation: input.mode === 'RECOMMEND' ? detail.text : null,
      recommendationDetail: input.mode === 'RECOMMEND' ? detail : null,
      missing,
    };
  }

  const promiseMaxMs = nowMs + input.promiseWindow.maxMinutes * 60_000;
  const arriveP50Ms = parseIsoMs(arrival.arriveAtP50, 'arriveAtP50');
  const arriveP80Ms = parseIsoMs(arrival.arriveAtP80, 'arriveAtP80');
  const withinPromise = arriveP50Ms <= promiseMaxMs;
  const canPromise = arriveP80Ms <= promiseMaxMs;
  const limiting = canPromise
    ? null
    : attributeLimiting(
        nowMs,
        arrival,
        fleet.availableAt as string,
        promiseMaxMs,
      );
  const confidence: CapacityConfidence =
    prep?.basis === 'observed' && input.address.source === 'matrix'
      ? 'OBSERVED'
      : 'RULE';

  if (
    Number.isFinite(input.promiseWindow.minMinutes) &&
    arriveP80Ms < nowMs + input.promiseWindow.minMinutes * 60_000
  ) {
    notes.push(
      `chegada estimada antes do minimo prometido (${input.promiseWindow.minMinutes} min): sem restricao, apenas registrado`,
    );
  }

  const p50Min = minutesBetween(nowMs, arriveP50Ms);
  const p80Min = minutesBetween(nowMs, arriveP80Ms);
  let detail: CapacityRecommendation | null = null;
  if (input.mode === 'RECOMMEND') {
    detail = canPromise
      ? {
          code: 'KEEP_PROMISE',
          suggestedMaxMinutes: input.promiseWindow.maxMinutes,
          limiting: null,
          text: `Promessa de ${input.promiseWindow.minMinutes}-${input.promiseWindow.maxMinutes} min cabe: chegada estimada em ${p50Min} min (P80 ${p80Min} min). Limitante: nenhum. Nada foi alterado.`,
        }
      : {
          code: 'EXTEND_PROMISE',
          suggestedMaxMinutes: roundUpToStep(p80Min),
          limiting,
          text: `Promessa de ${input.promiseWindow.maxMinutes} min nao cabe: chegada estimada em ${p50Min} min (P80 ${p80Min} min); limitante ${labelOf(limiting)}. Sugestao: informar ate ${roundUpToStep(p80Min)} min. Nada foi alterado.`,
        };
  }

  return {
    ...base,
    canPromise,
    earliestArrivalAt: arrival.arriveAtP50,
    earliestArrivalAtP80: arrival.arriveAtP80,
    withinPromise,
    limiting,
    confidence,
    recommendation: detail?.text ?? null,
    recommendationDetail: detail,
    missing,
  };
}
