import {
  arcDurationSec,
  arcMeters,
  arcSource,
  fromHaversineEstimate,
  fromProviderMatrix,
  mergeProviderBlocks,
  mergeWithEstimates,
} from './directional-matrix';
import { planRuns } from './run-planner';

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

describe('matriz direcional — mergeProviderBlocks: sem rota nao e "nao sei" (V3-AI01, 8.1)', () => {
  // Tres pontos a ~1 km um do outro: a estimativa tem numero para todo par.
  const points = [
    { lat: -23.5613, lng: -46.656 },
    { lat: -23.5613, lng: -46.646 },
    { lat: -23.5703, lng: -46.656 },
  ];
  const estimate = () =>
    fromHaversineEstimate(points, {
      speedKmh: 25,
      detourFactor: 1.3,
      computedAt: '2026-09-27T11:59:00.000Z',
    });

  it('celula COBERTA com null fica null e unreachable; a nao coberta recebe a estimativa rotulada; as contagens batem', () => {
    const base = estimate();
    // O provedor respondeu a linha da loja: loja -> p1 em 2 min, loja -> p2
    // SEM ROTA. Nada foi perguntado sobre as demais celulas.
    const merged = mergeProviderBlocks(base, [
      {
        sources: [0],
        destinations: [1, 2],
        durations: [[120, null]],
        distances: [[900, null]],
        computedAt: AT,
      },
    ]);
    expect(merged.source).toBe('mixed');
    expect(arcDurationSec(merged, 0, 1)).toBe(120);
    expect(arcMeters(merged, 0, 1)).toBe(900);
    expect(arcSource(merged, 0, 1)).toBe('provider');
    // Evidencia de "nao ha rota": continua ausente, e diz por que.
    expect(arcDurationSec(merged, 0, 2)).toBeNull();
    expect(arcMeters(merged, 0, 2)).toBeNull();
    expect(arcSource(merged, 0, 2)).toBe('unreachable');
    // Nao coberta: a estimativa, com o rotulo dela (tempo e metros juntos).
    for (const [i, j] of [
      [1, 0],
      [1, 2],
      [2, 0],
      [2, 1],
    ]) {
      expect(arcDurationSec(merged, i, j)).toBe(arcDurationSec(base, i, j));
      expect(arcMeters(merged, i, j)).toBe(arcMeters(base, i, j));
      expect(arcSource(merged, i, j)).toBe('estimate');
    }
    // Diagonal nao e arco: zero, sem rotulo.
    expect(merged.cellSource?.map((row, i) => row[i])).toEqual([
      null,
      null,
      null,
    ]);
    // Contagens exatas: 6 arcos = 1 do provedor + 1 sem rota + 4 estimados.
    expect(merged.quality).toEqual({
      missingArcs: 1,
      estimatedArcs: 4,
      unreachableArcs: 1,
    });
    const labels = merged.cellSource!.flat();
    expect(labels.filter((l) => l === 'provider')).toHaveLength(1);
    // O bloco e mais novo que a estimativa: e ele que data a matriz.
    expect(merged.computedAt).toBe(AT);

    // O contraste que motivou a funcao: `mergeWithEstimates` enche a mesma
    // celula "sem rota" com a linha reta.
    const legacy = mergeWithEstimates(
      fromProviderMatrix({
        durations: [
          [0, 120, null],
          [null, 0, null],
          [null, null, 0],
        ],
        computedAt: AT,
      }),
      base,
    );
    expect(arcDurationSec(legacy, 0, 2)).toBe(arcDurationSec(base, 0, 2));
  });

  it('o planejador nunca atravessa a celula sem rota que a estimativa teria preenchido', () => {
    const base = estimate();
    const merged = mergeProviderBlocks(base, [
      {
        sources: [0, 1, 2],
        destinations: [2],
        // Ninguem chega em p2 pela malha.
        durations: [[null], [null], [0]],
        computedAt: AT,
      },
    ]);
    expect(merged.quality.unreachableArcs).toBe(2);
    const plan = planRuns({
      now: AT,
      origin: points[0],
      stops: ['p1', 'p2'].map((id) => ({
        id,
        readyAt: null,
        promisedAt: null,
        serviceSec: 60,
        units: 1,
      })),
      couriers: [{ id: 'c1', availableAt: AT, capacityUnits: 5, maxStops: 5 }],
      matrix: merged,
      config: {
        timeBudgetMs: 1_000,
        waitAtStoreForReadyMaxSec: 600,
        returnToStore: true,
      },
      clock: () => 0,
    });
    expect(plan.unassigned.map((u) => u.id)).toEqual(['p2']);
    expect(plan.violations[0]).toMatchObject({
      code: 'MISSING_ARC',
      stopId: 'p2',
    });
    expect(plan.status).toBe('PARTIAL');
  });

  it('metros do provedor ou nada: sem distances o metro fica null (nunca o da estimativa); valor invalido coberto e sem rota', () => {
    const base = estimate();
    const merged = mergeProviderBlocks(base, [
      {
        sources: [1, 2],
        destinations: [0, 1],
        durations: [
          [300, 0],
          [Number.NaN, -1],
        ],
      },
    ]);
    expect(arcDurationSec(merged, 1, 0)).toBe(300);
    expect(arcMeters(merged, 1, 0)).toBeNull();
    expect(arcSource(merged, 1, 0)).toBe('provider');
    // (1,1) e diagonal: o bloco nao a muda.
    expect(arcDurationSec(merged, 1, 1)).toBe(0);
    expect(merged.cellSource?.[1][1]).toBeNull();
    // NaN e -1 do provedor sao "sem rota", nunca um tempo.
    expect(arcDurationSec(merged, 2, 0)).toBeNull();
    expect(arcDurationSec(merged, 2, 1)).toBeNull();
    expect(arcSource(merged, 2, 0)).toBe('unreachable');
    expect(arcSource(merged, 2, 1)).toBe('unreachable');
    // Sem bloco datado, a matriz fica com a hora da estimativa.
    expect(merged.computedAt).toBe(base.computedAt);
    expect(merged.quality).toEqual({
      missingArcs: 2,
      estimatedArcs: 3,
      unreachableArcs: 2,
    });
  });

  it('sem bloco e tudo estimativa rotulada; cobertura total e provider; o bloco posterior vence e data a matriz', () => {
    const base = estimate();
    const none = mergeProviderBlocks(base, []);
    expect(none.source).toBe('estimate');
    expect(none.quality).toEqual({
      missingArcs: 0,
      estimatedArcs: 6,
      unreachableArcs: 0,
    });
    expect(none.durationsSec).toEqual(base.durationsSec);

    const full = [0, 1, 2];
    const first = mergeProviderBlocks(base, [
      {
        sources: full,
        destinations: full,
        durations: [
          [0, 60, 70],
          [80, 0, 90],
          [100, 110, 0],
        ],
        computedAt: '2026-09-27T11:00:00.000Z',
      },
      {
        // Mais novo: p1 -> p2 fechou; loja -> p2 ficou mais rapido.
        sources: [0, 1],
        destinations: [2],
        durations: [[50], [null]],
        computedAt: '2026-09-27T11:30:00.000Z',
      },
    ]);
    expect(first.source).toBe('provider');
    expect(arcDurationSec(first, 0, 2)).toBe(50);
    expect(arcDurationSec(first, 1, 2)).toBeNull();
    expect(arcSource(first, 1, 2)).toBe('unreachable');
    expect(first.quality).toEqual({
      missingArcs: 1,
      estimatedArcs: 0,
      unreachableArcs: 1,
    });
    expect(first.computedAt).toBe('2026-09-27T11:30:00.000Z');

    // A ordem importa: o posterior "reabre" a celula fechada antes.
    const reopened = mergeProviderBlocks(base, [
      {
        sources: [1],
        destinations: [2],
        durations: [[null]],
        computedAt: '2026-09-27T11:00:00.000Z',
      },
      {
        sources: [1],
        destinations: [2],
        durations: [[95]],
        computedAt: '2026-09-27T10:00:00.000Z',
      },
    ]);
    expect(arcDurationSec(reopened, 1, 2)).toBe(95);
    expect(arcSource(reopened, 1, 2)).toBe('provider');
    expect(reopened.quality.unreachableArcs).toBe(0);
    // Data: o bloco MAIS RECENTE, nao o ultimo da lista.
    expect(reopened.computedAt).toBe('2026-09-27T11:00:00.000Z');
  });

  it('as fabricas antigas continuam sem rotulo (e arcSource nao inventa um); entradas erradas sao erro do chamador', () => {
    const base = estimate();
    expect(base.cellSource).toBeUndefined();
    expect(arcSource(base, 0, 1)).toBeNull();
    const provider = fromProviderMatrix({
      durations: [
        [0, 60, null],
        [60, 0, 60],
        [60, 60, 0],
      ],
      computedAt: AT,
    });
    expect(provider.cellSource).toBeUndefined();
    expect(provider.quality.unreachableArcs).toBeUndefined();
    expect(mergeWithEstimates(provider, base).cellSource).toBeUndefined();

    // Base do provedor passada como "estimativa" rotularia medida como chute.
    expect(() => mergeProviderBlocks(provider, [])).toThrow(/base estimada/);
    expect(() =>
      mergeProviderBlocks(base, [
        { sources: [3], destinations: [0], durations: [[60]] },
      ]),
    ).toThrow(/fora da matriz/);
    expect(() =>
      mergeProviderBlocks(base, [
        { sources: [0], destinations: [1, 2], durations: [[60]] },
      ]),
    ).toThrow(/1 x 2/);
    expect(() =>
      mergeProviderBlocks(base, [
        {
          sources: [0],
          destinations: [1],
          durations: [[60]],
          distances: [[1], [2]],
        },
      ]),
    ).toThrow(/distances do bloco/);
  });
});
