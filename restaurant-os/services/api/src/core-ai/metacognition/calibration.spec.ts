import {
  assessCalibration,
  calibrationNote,
  type DomainInput,
} from './calibration';

const NOW = new Date('2026-07-06T20:00:00Z');

function dom(
  over: Partial<DomainInput> & { domain: string; label: string },
): DomainInput {
  return { sample: 10, accuracy: 0.8, metricLabel: 'resolvidas', ...over };
}

describe('calibration (núcleo puro)', () => {
  it('confia com amostra + boa acurácia; é cego com pouca amostra', () => {
    const a = assessCalibration(
      [
        dom({
          domain: 'forecast',
          label: 'Previsão',
          sample: 200,
          accuracy: 0.75,
        }),
        dom({
          domain: 'rec:table',
          label: 'Ações de mesa',
          sample: 2,
          accuracy: 0.9,
        }),
      ],
      NOW,
    );
    const forecast = a.domains.find((d) => d.domain === 'forecast')!;
    const table = a.domains.find((d) => d.domain === 'rec:table')!;
    expect(forecast.trust).toBe('trusted');
    expect(table.trust).toBe('blind'); // amostra 2 < 5
    expect(a.gaps).toContain('Ações de mesa');
    expect(a.curiosities.length).toBe(1);
  });

  it('acurácia medíocre com amostra vira "tentative" (ainda calibrando)', () => {
    const a = assessCalibration(
      [dom({ domain: 'x', label: 'X', sample: 20, accuracy: 0.4 })],
      NOW,
    );
    expect(a.domains[0].trust).toBe('tentative');
    expect(a.domains[0].note).toContain('ainda calibrando');
  });

  it('headline honesta reflete o que confia e o que não sabe', () => {
    const a = assessCalibration(
      [
        dom({
          domain: 'forecast',
          label: 'Previsão',
          sample: 100,
          accuracy: 0.8,
        }),
        dom({
          domain: 'rec:pay',
          label: 'Ações de pagamento',
          sample: 1,
          accuracy: null,
        }),
      ],
      NOW,
    );
    expect(a.headline.toLowerCase()).toContain('confio em previsão');
    expect(a.headline.toLowerCase()).toContain('ainda aprendendo');
    expect(calibrationNote(a).toLowerCase()).toContain('não confiar');
  });

  it('confiança agregada pondera por amostra (ignora os cegos)', () => {
    const a = assessCalibration(
      [
        dom({ domain: 'a', label: 'A', sample: 100, accuracy: 0.9 }),
        dom({ domain: 'b', label: 'B', sample: 100, accuracy: 0.5 }),
        dom({ domain: 'c', label: 'C', sample: 1, accuracy: 0.1 }), // cego → fora
      ],
      NOW,
    );
    expect(a.overallConfidence).toBeCloseTo(0.7, 5); // (0.9+0.5)/2
  });

  it('tudo com pouca amostra → assume que está aprendendo', () => {
    const a = assessCalibration(
      [dom({ domain: 'a', label: 'A', sample: 1 })],
      NOW,
    );
    expect(a.blindCount).toBe(1);
    expect(a.overallConfidence).toBeNull();
    expect(a.headline.toLowerCase()).toContain('aprendendo');
  });
});
