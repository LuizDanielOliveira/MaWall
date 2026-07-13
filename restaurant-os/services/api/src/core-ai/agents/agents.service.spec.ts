import { isForecastDegraded } from './agents.service';

describe('saúde da previsão dos agentes', () => {
  it('não condena uma mira com pouca amostra', () => {
    expect(
      isForecastDegraded(
        { samples: 12, maeMesas: 8, directionalRate: 0.1 },
        16,
      ),
    ).toBe(false);
  });

  it('declara degradação quando erro ou direção ficam fora do limite', () => {
    expect(
      isForecastDegraded(
        { samples: 324, maeMesas: 12.1, directionalRate: 0.12 },
        16,
      ),
    ).toBe(true);
    expect(
      isForecastDegraded(
        { samples: 80, maeMesas: 1.2, directionalRate: 0.8 },
        16,
      ),
    ).toBe(false);
  });
});
