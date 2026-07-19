import type { OccupancyForecast } from '../patterns/forecast.service';
import { buildLaborPlan, DEFAULT_STAFFING_RATIOS } from './labor-scheduling';

function forecast(
  overrides: Partial<OccupancyForecast> = {},
): OccupancyForecast {
  return {
    generatedAt: '2026-07-18T18:00:00.000Z',
    totalTables: 30,
    activeNow: 10,
    windows: [
      {
        atMin: 30,
        expectedActive: 18,
        expectedFree: 12,
        departures: 2,
        reservations: 6,
        walkins: 4,
      },
      {
        atMin: 60,
        expectedActive: 27,
        expectedFree: 3,
        departures: 3,
        reservations: 8,
        walkins: 4,
      },
    ],
    fillsInMin: 60,
    freeingBeforeFill: 3,
    staleSessions: 0,
    confidence: 0.8,
    ...overrides,
  };
}

describe('A4 — escala sugerida a partir do forecast', () => {
  it('dimensiona por razão com teto arredondado para cima e calcula deltas', () => {
    const plan = buildLaborPlan(forecast(), {
      now: new Date('2026-07-18T18:01:00.000Z'),
    });

    // Agora: 10 mesas → 2 garçons (10/8 ↑), 1 cozinha (10/12 ↑).
    expect(plan.now).toEqual({ activeTables: 10, waiters: 2, kitchen: 1 });

    const at30 = plan.windows[0];
    expect(at30.waiters).toBe(3); // 18/8 ↑
    expect(at30.kitchen).toBe(2); // 18/12 ↑
    expect(at30.waitersDelta).toBe(1);
    expect(at30.arrivals).toBe(10);

    const at60 = plan.windows[1];
    expect(at60.waiters).toBe(4); // 27/8 ↑
    expect(at60.kitchen).toBe(3); // 27/12 ↑

    expect(plan.peak).toEqual({ waiters: 4, kitchen: 3, atMin: 60 });
    expect(plan.confidence).toBe(0.8);
    expect(plan.basedOnForecastAt).toBe('2026-07-18T18:00:00.000Z');
  });

  it('casa vazia respeita os pisos mínimos e nunca sugere zero', () => {
    const plan = buildLaborPlan(
      forecast({
        activeNow: 0,
        windows: [
          {
            atMin: 30,
            expectedActive: 0,
            expectedFree: 30,
            departures: 0,
            reservations: 0,
            walkins: 0,
          },
        ],
      }),
    );
    expect(plan.now.waiters).toBe(DEFAULT_STAFFING_RATIOS.minWaiters);
    expect(plan.windows[0].kitchen).toBe(DEFAULT_STAFFING_RATIOS.minKitchen);
    expect(plan.peak.waiters).toBe(DEFAULT_STAFFING_RATIOS.minWaiters);
  });

  it('razões customizadas da filial substituem os defaults', () => {
    const plan = buildLaborPlan(forecast(), {
      ratios: { tablesPerWaiter: 4 },
    });
    expect(plan.windows[1].waiters).toBe(7); // 27/4 ↑
    expect(plan.ratios.tablesPerKitchen).toBe(
      DEFAULT_STAFFING_RATIOS.tablesPerKitchen,
    );
  });
});
