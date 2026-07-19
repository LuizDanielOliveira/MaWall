import type {
  ForecastWindow,
  OccupancyForecast,
} from '../patterns/forecast.service';

/**
 * A4 — escala sugerida a partir da previsão de ocupação (núcleo PURO).
 *
 * Transforma cada janela do forecast em necessidade de equipe por função,
 * com razões declaradas (mesas por garçom / por praça de cozinha) e pisos
 * mínimos. Determinístico e transparente: cada número carrega o racional.
 * As razões podem vir da configuração da filial; os defaults são
 * conservadores para casas de porte médio.
 */

export interface StaffingRatios {
  /** Mesas ativas atendidas por garçom antes da fila degradar. */
  tablesPerWaiter: number;
  /** Mesas ativas por praça de cozinha (chapa+montagem contam juntas). */
  tablesPerKitchen: number;
  /** Pisos com casa aberta. */
  minWaiters: number;
  minKitchen: number;
}

export const DEFAULT_STAFFING_RATIOS: StaffingRatios = {
  tablesPerWaiter: 8,
  tablesPerKitchen: 12,
  minWaiters: 1,
  minKitchen: 1,
};

export interface LaborWindowPlan {
  atMin: number;
  expectedActiveTables: number;
  arrivals: number;
  departures: number;
  waiters: number;
  kitchen: number;
  /** Pico da janela em relação ao agora (positivo = precisa reforço). */
  waitersDelta: number;
  kitchenDelta: number;
}

export interface LaborPlan {
  generatedAt: string;
  basedOnForecastAt: string;
  confidence: number;
  ratios: StaffingRatios;
  now: { activeTables: number; waiters: number; kitchen: number };
  windows: LaborWindowPlan[];
  /** Maior necessidade da janela coberta — o "dimensione para isto". */
  peak: { waiters: number; kitchen: number; atMin: number };
}

function needFor(tables: number, ratio: number, minimum: number): number {
  if (tables <= 0) return minimum;
  return Math.max(minimum, Math.ceil(tables / ratio));
}

function planWindow(
  window: ForecastWindow,
  ratios: StaffingRatios,
  nowWaiters: number,
  nowKitchen: number,
): LaborWindowPlan {
  const waiters = needFor(
    window.expectedActive,
    ratios.tablesPerWaiter,
    ratios.minWaiters,
  );
  const kitchen = needFor(
    window.expectedActive,
    ratios.tablesPerKitchen,
    ratios.minKitchen,
  );
  return {
    atMin: window.atMin,
    expectedActiveTables: window.expectedActive,
    arrivals: window.reservations + window.walkins,
    departures: window.departures,
    waiters,
    kitchen,
    waitersDelta: waiters - nowWaiters,
    kitchenDelta: kitchen - nowKitchen,
  };
}

export function buildLaborPlan(
  forecast: OccupancyForecast,
  options: { now?: Date; ratios?: Partial<StaffingRatios> } = {},
): LaborPlan {
  const ratios: StaffingRatios = {
    ...DEFAULT_STAFFING_RATIOS,
    ...options.ratios,
  };
  const nowWaiters = needFor(
    forecast.activeNow,
    ratios.tablesPerWaiter,
    ratios.minWaiters,
  );
  const nowKitchen = needFor(
    forecast.activeNow,
    ratios.tablesPerKitchen,
    ratios.minKitchen,
  );

  const windows = forecast.windows.map((window) =>
    planWindow(window, ratios, nowWaiters, nowKitchen),
  );

  const peak = windows.reduce(
    (best, window) =>
      window.waiters > best.waiters ||
      (window.waiters === best.waiters && window.kitchen > best.kitchen)
        ? {
            waiters: window.waiters,
            kitchen: window.kitchen,
            atMin: window.atMin,
          }
        : best,
    { waiters: nowWaiters, kitchen: nowKitchen, atMin: 0 },
  );

  return {
    generatedAt: (options.now ?? new Date()).toISOString(),
    basedOnForecastAt: forecast.generatedAt,
    confidence: forecast.confidence,
    ratios,
    now: {
      activeTables: forecast.activeNow,
      waiters: nowWaiters,
      kitchen: nowKitchen,
    },
    windows,
    peak,
  };
}
