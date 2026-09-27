import {
  arcDurationSec,
  arcMeters,
  fromHaversineEstimate,
  fromProviderMatrix,
  mergeWithEstimates,
} from './directional-matrix';

const AT = '2026-09-26T12:00:00.000Z';

describe('matriz direcional (D1)', () => {
  it('fromProviderMatrix guarda as duas direcoes separadas e conta os arcos ausentes', () => {
    const matrix = fromProviderMatrix({
      durations: [
        [0, 120, null],
        [720, 0, 300],
        [null, 300, 0],
      ],
      distances: [
        [0, 900, null],
        [4000, 0, 1500],
        [null, 1500, 0],
      ],
      computedAt: AT,
    });
    expect(matrix.size).toBe(3);
    expect(matrix.source).toBe('provider');
    expect(matrix.computedAt).toBe(AT);
    // Mao unica: A->B (2 min) e B->A (12 min) convivem sem espelhamento.
    expect(arcDurationSec(matrix, 0, 1)).toBe(120);
    expect(arcDurationSec(matrix, 1, 0)).toBe(720);
    expect(arcMeters(matrix, 1, 0)).toBe(4000);
    // Ausente continua ausente: nem 0, nem Infinity.
    expect(arcDurationSec(matrix, 0, 2)).toBeNull();
    expect(arcMeters(matrix, 0, 2)).toBeNull();
    expect(matrix.quality).toEqual({ missingArcs: 2, estimatedArcs: 0 });
  });

  it('celula invalida do provedor (NaN, negativo, Infinity, string) vira ausente, nunca numero', () => {
    const matrix = fromProviderMatrix({
      durations: [
        [0, Number.NaN, -1],
        [Number.POSITIVE_INFINITY, 0, '90' as unknown as number],
        [60, 60, 0],
      ],
      computedAt: AT,
    });
    expect(arcDurationSec(matrix, 0, 1)).toBeNull();
    expect(arcDurationSec(matrix, 0, 2)).toBeNull();
    expect(arcDurationSec(matrix, 1, 0)).toBeNull();
    expect(arcDurationSec(matrix, 1, 2)).toBeNull();
    expect(arcDurationSec(matrix, 2, 0)).toBe(60);
    expect(matrix.quality.missingArcs).toBe(4);
    // Sem `distances` no payload, metros sao todos ausentes (nao zero).
    expect(arcMeters(matrix, 2, 0)).toBeNull();
  });

  it('rejeita matriz nao quadrada ou distances de outro tamanho', () => {
    expect(() =>
      fromProviderMatrix({ durations: [[0, 1], [1]], computedAt: AT }),
    ).toThrow(/quadrada/);
    expect(() =>
      fromProviderMatrix({
        durations: [
          [0, 1],
          [1, 0],
        ],
        distances: [[0]],
        computedAt: AT,
      }),
    ).toThrow(/tamanhos diferentes/);
  });

  it('fromHaversineEstimate e completa, simetrica e marcada como estimativa', () => {
    const points = [
      { lat: -23.5613, lng: -46.656 },
      { lat: -23.5613, lng: -46.646 }, // ~1 km a leste
      { lat: -23.5703, lng: -46.656 }, // ~1 km ao sul
    ];
    const matrix = fromHaversineEstimate(points, {
      speedKmh: 18,
      detourFactor: 1.3,
      computedAt: AT,
    });
    expect(matrix.source).toBe('estimate');
    expect(matrix.quality).toEqual({ missingArcs: 0, estimatedArcs: 6 });
    const ab = arcDurationSec(matrix, 0, 1);
    expect(ab).not.toBeNull();
    expect(ab).toBeCloseTo(arcDurationSec(matrix, 1, 0) as number, 6);
    // 1 km reto x 1.3 = 1.3 km a 18 km/h = 260 s (tolerancia pela geodesia).
    expect(ab as number).toBeGreaterThan(240);
    expect(ab as number).toBeLessThan(280);
    expect(arcMeters(matrix, 0, 1) as number).toBeGreaterThan(1200);
    expect(arcDurationSec(matrix, 1, 1)).toBe(0);
  });

  it('fromHaversineEstimate rejeita velocidade ou sinuosidade nao positivas', () => {
    expect(() =>
      fromHaversineEstimate([], { speedKmh: 0, detourFactor: 1.3 }),
    ).toThrow(/positivos/);
  });

  it('mergeWithEstimates preenche so o que faltava, conta e marca mixed', () => {
    const provider = fromProviderMatrix({
      durations: [
        [0, 120, null],
        [720, 0, null],
        [null, 300, 0],
      ],
      distances: [
        [0, 900, null],
        [4000, 0, null],
        [null, 1500, 0],
      ],
      computedAt: AT,
    });
    const estimate = fromHaversineEstimate(
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0.01 },
        { lat: 0.01, lng: 0 },
      ],
      {
        speedKmh: 18,
        detourFactor: 1.3,
        computedAt: '2026-09-26T11:00:00.000Z',
      },
    );
    const merged = mergeWithEstimates(provider, estimate);
    expect(merged.source).toBe('mixed');
    // O provedor manda onde respondeu: a mao unica sobrevive a mistura.
    expect(arcDurationSec(merged, 0, 1)).toBe(120);
    expect(arcDurationSec(merged, 1, 0)).toBe(720);
    expect(arcMeters(merged, 0, 1)).toBe(900);
    // Onde faltava, entra a estimativa — tempo E metros da mesma fonte.
    expect(arcDurationSec(merged, 0, 2)).toBe(arcDurationSec(estimate, 0, 2));
    expect(arcMeters(merged, 0, 2)).toBe(arcMeters(estimate, 0, 2));
    expect(merged.quality).toEqual({ missingArcs: 0, estimatedArcs: 3 });
    // computedAt e o do provedor: e o transito que envelhece, nao a geodesia.
    expect(merged.computedAt).toBe(AT);
  });

  it('mergeWithEstimates sem nada faltando devolve a fonte original, nao "mixed"', () => {
    const provider = fromProviderMatrix({
      durations: [
        [0, 60],
        [90, 0],
      ],
      computedAt: AT,
    });
    const estimate = fromHaversineEstimate(
      [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0.01 },
      ],
      { speedKmh: 18, detourFactor: 1.3 },
    );
    const merged = mergeWithEstimates(provider, estimate);
    expect(merged.source).toBe('provider');
    expect(merged.quality).toEqual({ missingArcs: 0, estimatedArcs: 0 });
    expect(arcDurationSec(merged, 1, 0)).toBe(90);
  });

  it('mergeWithEstimates mantem ausente o que nenhuma fonte tem e rejeita tamanhos diferentes', () => {
    const provider = fromProviderMatrix({
      durations: [
        [0, null],
        [null, 0],
      ],
      computedAt: AT,
    });
    const alsoMissing = fromProviderMatrix({
      durations: [
        [0, null],
        [45, 0],
      ],
      computedAt: AT,
    });
    const merged = mergeWithEstimates(provider, alsoMissing);
    expect(arcDurationSec(merged, 0, 1)).toBeNull();
    expect(arcDurationSec(merged, 1, 0)).toBe(45);
    expect(merged.quality).toEqual({ missingArcs: 1, estimatedArcs: 1 });
    expect(() =>
      mergeWithEstimates(
        provider,
        fromProviderMatrix({ durations: [[0]], computedAt: AT }),
      ),
    ).toThrow(/tamanhos diferentes/);
  });

  it('arcDurationSec fora da matriz e ausente, nao undefined nem NaN', () => {
    const matrix = fromProviderMatrix({ durations: [[0]], computedAt: AT });
    expect(arcDurationSec(matrix, 0, 5)).toBeNull();
    expect(arcDurationSec(matrix, 5, 0)).toBeNull();
    expect(arcMeters(matrix, 3, 3)).toBe(0);
  });
});
