import {
  realizedActiveAt,
  scoreForecasts,
  type ForecastEntry,
  type SessionInterval,
} from './forecast-accuracy.service';

const NOW = new Date(2026, 6, 3, 22, 0, 0);
const min = (m: number) => new Date(NOW.getTime() + m * 60_000);

describe('realizedActiveAt', () => {
  const sessions: SessionInterval[] = [
    { openedAt: min(-120), closedAt: min(-30) }, // aberta -120..-30
    { openedAt: min(-90), closedAt: null }, // aberta desde -90, ainda aberta
    { openedAt: min(-10), closedAt: min(-5) }, // curta
  ];

  it('conta só sessões abertas no instante consultado', () => {
    expect(realizedActiveAt(sessions, min(-60), NOW)).toBe(2); // 1ª e 2ª
    expect(realizedActiveAt(sessions, min(-20), NOW)).toBe(1); // só a 2ª
    expect(realizedActiveAt(sessions, min(-7), NOW)).toBe(2); // 2ª + 3ª
  });

  it('instante no futuro → 0 (não há realizado)', () => {
    expect(realizedActiveAt(sessions, min(30), NOW)).toBe(0);
  });
});

describe('scoreForecasts (backtest puro)', () => {
  it('MAE = média do erro absoluto por janela vencida', () => {
    // Previsão feita 90min atrás; janelas +30/+60 já venceram.
    const forecasts: ForecastEntry[] = [
      {
        startsAt: min(-90),
        windows: [
          { atMin: 30, expectedActive: 5 }, // alvo -60min
          { atMin: 60, expectedActive: 8 }, // alvo -30min
          { atMin: 120, expectedActive: 9 }, // alvo +30min → futura, ignora
        ],
      },
    ];
    // Realizado: -60min = 2 sessões abertas; -30min = 0 (ambas já fecharam).
    const sessions: SessionInterval[] = [
      { openedAt: min(-120), closedAt: min(-40) },
      { openedAt: min(-100), closedAt: min(-50) },
    ];
    const score = scoreForecasts(forecasts, sessions, NOW);
    // erros: |5-2|=3, |8-0|=8 → MAE 5.5; janela futura (+120) não conta
    expect(score.samples).toBe(2);
    expect(score.maeMesas).toBe(5.5);
    expect(score.byHorizon['30'].samples).toBe(1);
    expect(score.byHorizon['120']).toBeUndefined();
  });

  it('bias positivo quando prevê mais cheio do que fica', () => {
    const forecasts: ForecastEntry[] = [
      { startsAt: min(-60), windows: [{ atMin: 30, expectedActive: 6 }] },
    ];
    const score = scoreForecasts(forecasts, [], NOW); // realizado 0
    expect(score.bias).toBe(6);
    expect(score.maeMesas).toBe(6);
  });

  it('sem janelas vencidas → métricas nulas honestas', () => {
    const forecasts: ForecastEntry[] = [
      { startsAt: min(-5), windows: [{ atMin: 30, expectedActive: 4 }] }, // alvo +25min
    ];
    const score = scoreForecasts(forecasts, [], NOW);
    expect(score.samples).toBe(0);
    expect(score.maeMesas).toBeNull();
    expect(score.directionalRate).toBeNull();
  });
});
