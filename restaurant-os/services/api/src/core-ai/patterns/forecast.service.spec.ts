import { buildOccupancyForecast, FALLBACK_STAY_MIN } from './forecast.service';
import type { OperatingProfile } from './pattern.service';

/** Quinta-feira 20h. */
const NOW = new Date(2026, 5, 25, 20, 0, 0);

function profileWith(over: Partial<OperatingProfile> = {}): OperatingProfile {
  return {
    version: 1,
    computedAt: NOW.toISOString(),
    windowDays: 60,
    sessionsSampled: 100,
    stayByBucket: {
      'any|jantar|3-4': { medianMin: 60, sample: 20 },
    },
    stayOverallMin: 60,
    cleaningMedianMin: 6,
    paymentMedianMin: 10,
    prepByStation: {},
    ticketByDaypart: {},
    occupancyCurve: {},
    ...over,
  };
}

function activeSession(elapsedMin: number, partySize = 4) {
  return {
    openedAt: new Date(NOW.getTime() - elapsedMin * 60_000),
    partySize,
  };
}

describe('forecast.service (núcleo puro)', () => {
  it('sem perfil: usa fallback de permanência e confiança baixa', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 10,
      activeSessions: [activeSession(FALLBACK_STAY_MIN + 10)],
      reservations: [],
      profile: null,
    });

    // sessão já além do esperado → sai na primeira janela
    expect(forecast.windows[0].departures).toBe(1);
    expect(forecast.confidence).toBeLessThan(0.3);
    expect(forecast.fillsInMin).toBeNull();
  });

  it('saídas previstas seguem o perfil: sessão de 30min com mediana 60 sai em ~30min', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 10,
      activeSessions: [activeSession(30)],
      reservations: [],
      profile: profileWith(),
    });

    expect(forecast.windows.find((w) => w.atMin === 30)?.departures).toBe(1);
    expect(forecast.activeNow).toBe(1);
  });

  it('sessão zumbi continua ocupando mesa, mas não vira liberação iminente', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 10,
      activeSessions: [activeSession(13 * 60)],
      reservations: [],
      profile: profileWith(),
    });

    expect(forecast.activeNow).toBe(1);
    expect(forecast.staleSessions).toBe(1);
    expect(forecast.windows.every((window) => window.departures === 0)).toBe(
      true,
    );
    expect(forecast.confidence).toBeLessThan(0.3);
  });

  it('reservas confirmadas na janela contam como chegada', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 4,
      activeSessions: [activeSession(5), activeSession(5), activeSession(5)],
      reservations: [
        { startsAt: new Date(NOW.getTime() + 20 * 60_000) },
        { startsAt: new Date(NOW.getTime() + 50 * 60_000) },
      ],
      profile: profileWith(),
    });

    const at30 = forecast.windows.find((w) => w.atMin === 30)!;
    expect(at30.reservations).toBe(1);
    // 3 ativas − 0 saídas + 1 reserva = 4 de 4 → lota em 30min
    expect(forecast.fillsInMin).toBe(30);
  });

  it('walk-in vem do delta da curva histórica (amostra mínima 3)', () => {
    const curve: OperatingProfile['occupancyCurve'] = {
      '4|20': { avgActive: 4, sample: 5 },
      '4|21': { avgActive: 8, sample: 5 },
    };
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 20,
      activeSessions: [activeSession(5)],
      reservations: [],
      profile: profileWith({ occupancyCurve: curve }),
    });

    const at60 = forecast.windows.find((w) => w.atMin === 60)!;
    expect(at60.walkins).toBe(4); // 8 − 4 do padrão
  });

  it('previsão nunca excede o total de mesas nem fica negativa', () => {
    const forecast = buildOccupancyForecast({
      now: NOW,
      totalTables: 2,
      activeSessions: [activeSession(5), activeSession(5)],
      reservations: [
        { startsAt: new Date(NOW.getTime() + 10 * 60_000) },
        { startsAt: new Date(NOW.getTime() + 10 * 60_000) },
      ],
      profile: profileWith(),
    });

    for (const window of forecast.windows) {
      expect(window.expectedActive).toBeGreaterThanOrEqual(0);
      expect(window.expectedActive).toBeLessThanOrEqual(2);
    }
  });
});
