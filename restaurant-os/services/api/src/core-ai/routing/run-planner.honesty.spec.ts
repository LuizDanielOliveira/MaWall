import {
  fromProviderMatrix,
  type DirectionalMatrix,
} from './directional-matrix';
import type { RunPlan } from './plan-contract';
import {
  enumerateOptimal,
  evaluateAssignment,
  planRuns,
  replanRemaining,
  type PlanCourierInput,
  type PlanInput,
  type PlanStopInput,
} from './run-planner';

/**
 * NUCLEO HONESTO (Entregas V3, 8.1) — o que o planejador NAO pode inventar.
 *
 * Replan: um arco que falta nao vira perna de zero segundo. Ate 8.1 a
 * avaliacao somava `legSec = 0` no arco ausente e seguia carimbando
 * `arriveAt`, e a doca mostraria "chegada ~HH:MM" calculada sem o trecho.
 */

const NOW = '2026-09-27T12:00:00.000Z';
const ORIGIN = { lat: -23.5613, lng: -46.656 };

const at = (minutes: number): string =>
  new Date(Date.parse(NOW) + minutes * 60_000).toISOString();

/** Matriz em MINUTOS (legivel no spec); metros ficticios proporcionais. */
function matrixMin(rows: (number | null)[][]): DirectionalMatrix {
  return fromProviderMatrix({
    durations: rows.map((r) => r.map((v) => (v === null ? null : v * 60))),
    distances: rows.map((r) => r.map((v) => (v === null ? null : v * 300))),
    computedAt: NOW,
  });
}

function stop(id: string, extra: Partial<PlanStopInput> = {}): PlanStopInput {
  return {
    id,
    readyAt: null,
    promisedAt: null,
    serviceSec: 120,
    units: 1,
    ...extra,
  };
}

function courier(
  id: string,
  extra: Partial<PlanCourierInput> = {},
): PlanCourierInput {
  return { id, availableAt: NOW, capacityUnits: 10, maxStops: 10, ...extra };
}

function input(
  partial: Partial<PlanInput> & Pick<PlanInput, 'stops' | 'matrix'>,
): PlanInput {
  return {
    now: NOW,
    origin: ORIGIN,
    couriers: [courier('c1')],
    config: {
      timeBudgetMs: 5_000,
      waitAtStoreForReadyMaxSec: 600,
      returnToStore: true,
      seed: 7,
    },
    clock: () => 0,
    ...partial,
  };
}

describe('replan — arco ausente nao vira perna de zero segundo (V3-AI01)', () => {
  // Plano original: loja -> s1 -> s2 -> s3 -> loja, 1 min cada trecho.
  const firstMatrix = matrixMin([
    [0, 1, 9, 9],
    [9, 0, 1, 5],
    [9, 5, 0, 1],
    [1, 9, 5, 0],
  ]);
  // Na rua, depois de entregar s1: ninguem chega em s2 (toda celula que
  // entra nela e `null`). De s2 para s3 e 1 min; de s1 para s3, 10 min.
  const replanMatrix = matrixMin([
    [0, 3, null, 5],
    [3, 0, null, 10],
    [10, 1, 0, 1],
    [3, 2, null, 0],
  ]);
  const stops = [stop('s1'), stop('s2'), stop('s3')];

  it('arriveAt, departAt e lateSec sao null a partir do primeiro ARC_MISSING; o trecho ausente nao tem duracao; a volta nao tem hora', () => {
    const first = planRuns(input({ stops, matrix: firstMatrix }));
    expect(first.status).toBe('FEASIBLE');
    expect(first.runs[0].stops.map((s) => s.id)).toEqual(['s1', 's2', 's3']);

    const replanned = replanRemaining(
      input({ stops, matrix: replanMatrix }),
      first,
      {
        courierId: 'c1',
        executedStopIds: ['s1'],
        currentPositionIndex: 1,
        nowIso: at(5),
      },
    );
    const run = replanned.runs[0];
    expect(run.stops.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    const [s1, s2, s3] = run.stops;

    // O prefixo executado e copiado como estava (horas reais do plano antigo).
    expect(s1).toEqual(first.runs[0].stops[0]);
    expect(s1.arriveAt).not.toBeNull();

    // s2: o arco s1 -> s2 nao existe. Sem ele nao ha chegada, saida nem
    // atraso — e o trecho nao "dura zero".
    expect(s2).toMatchObject({
      arriveAt: null,
      departAt: null,
      lateSec: null,
      travelSecFromPrev: null,
      metersFromPrev: null,
    });
    // s3: o trecho s2 -> s3 existe (1 min), mas a hora continua
    // desconhecida — ela dependeria da chegada em s2.
    expect(s3).toMatchObject({
      arriveAt: null,
      departAt: null,
      lateSec: null,
      travelSecFromPrev: 60,
      metersFromPrev: 300,
    });
    // A volta tem duracao (s3 -> loja, 3 min) mas nao tem hora.
    expect(run.returnSec).toBe(180);
    expect(run.returnAt).toBeNull();

    // O motivo diz onde o relogio parou, nas duas portas (frase e codigo).
    expect(run.reasonCodes).toEqual([
      { code: 'PREFIX_LOCKED', params: { count: 1 } },
      { code: 'ARC_MISSING', params: { fromStopId: 's1', stopId: 's2' } },
    ]);
    expect(run.reasons).toHaveLength(run.reasonCodes.length);
    // A posicao atual (a ultima executada) tem nome: ate 8.1 saia "ponto#1",
    // porque o replan tira as executadas da lista onde o nome era procurado.
    expect(run.reasons[0]).toContain('a partir de s1');
    expect(run.reasons[1]).toContain('arco s1 -> s2 ausente');
    expect(replanned.violations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'MISSING_ARC', stopId: 's2' }),
      ]),
    );
    expect(replanned.status).toBe('INFEASIBLE');
    // Nenhuma hora inventada no documento inteiro: toda hora nao nula da
    // corrida veio de um trecho medido.
    expect(
      run.stops.filter((s) => s.arriveAt !== null).map((s) => s.id),
    ).toEqual(['s1']);
  });
});

/** O documento sem o carimbo de relogio de parede (`computedAt`). */
function comparable(plan: RunPlan): Omit<RunPlan, 'computedAt'> {
  const { computedAt, ...rest } = plan;
  void computedAt;
  return rest;
}

const carrierOf = (plan: { runs: RunPlan['runs'] }, stopId: string) =>
  plan.runs.find((r) => r.stops.some((s) => s.id === stopId))?.courierId;

describe('entradas opcionais de 8.1 — ausentes, nada muda', () => {
  const matrix = matrixMin([
    [0, 3, 4, 5],
    [3, 0, 1, 2],
    [4, 1, 0, 1],
    [5, 2, 1, 0],
  ]);
  const base = (): PlanInput =>
    input({
      stops: [stop('s1'), stop('s2'), stop('s3')],
      matrix,
      couriers: [courier('c1'), courier('c2')],
    });

  it('pino e travas ausentes (ou undefined) dao o MESMO plano, com o mesmo id; travas desligadas explicitas dao as mesmas corridas', () => {
    const plain = planRuns(base());
    const withUndefined = planRuns({
      ...base(),
      stops: base().stops.map((s) => ({
        ...s,
        pinnedCourierId: undefined,
        qualityLimitSec: undefined,
        loadTags: undefined,
        incompatibleLoadTags: undefined,
      })),
      config: {
        ...base().config,
        enforceQualityLimit: undefined,
        separateIncompatibleLoads: undefined,
      },
    });
    expect(comparable(withUndefined)).toEqual(comparable(plain));
    const off = planRuns({
      ...base(),
      stops: base().stops.map((s) => ({
        ...s,
        qualityLimitSec: 60,
        loadTags: ['HOT'],
        incompatibleLoadTags: ['HOT'],
      })),
      config: {
        ...base().config,
        enforceQualityLimit: false,
        separateIncompatibleLoads: false,
      },
    });
    // Travas desligadas: os dados de qualidade e carga nao mudam nada.
    expect(off.runs).toEqual(plain.runs);
    expect(off.status).toBe(plain.status);
    expect(off.objective).toEqual(plain.objective);
  });
});

describe('pino: parada fixada so sai com o seu entregador (desenho §3.4)', () => {
  // s1 e s2 grudadas; c1 e c2 identicos. Sem pino, uma corrida so.
  const matrix = matrixMin([
    [0, 3, 3],
    [3, 0, 1],
    [3, 1, 0],
  ]);
  const base = (
    stops: PlanStopInput[],
    couriers = [courier('c1'), courier('c2')],
  ) => input({ stops, matrix, couriers });

  it('o planejador e o oraculo poem a parada fixada com o entregador dela, mesmo quando outro sairia igual', () => {
    const free = planRuns(base([stop('s1'), stop('s2')]));
    expect(carrierOf(free, 's1')).toBe('c1');
    const pinnedInput = base([
      stop('s1', { pinnedCourierId: 'c2' }),
      stop('s2'),
    ]);
    const pinned = planRuns(pinnedInput);
    expect(pinned.status).toBe('FEASIBLE');
    expect(carrierOf(pinned, 's1')).toBe('c2');
    const optimal = enumerateOptimal(pinnedInput);
    expect(optimal && carrierOf(optimal, 's1')).toBe('c2');
    expect(pinned.objective.totalTravelSec).toBe(
      optimal?.objective.totalTravelSec,
    );
    // A conta unica acusa quem poe a parada fixada com outro entregador.
    const wrong = evaluateAssignment(pinnedInput, [
      { courierId: 'c1', stopIds: ['s1', 's2'] },
    ]);
    expect(wrong.violations).toEqual([
      expect.objectContaining({
        code: 'NO_COURIER',
        stopId: 's1',
        courierId: 'c1',
        detail: 's1 fixada em c2; c1 nao pode leva-la',
      }),
    ]);
  });

  it('entregador fixado fora da entrada: a parada fica de fora como NO_COURIER, dito; o oraculo concorda', () => {
    const input = base([stop('s1', { pinnedCourierId: 'c9' }), stop('s2')]);
    const plan = planRuns(input);
    expect(plan.unassigned).toEqual([
      { id: 's1', reason: 's1: s1 fixada em c9, que nao esta na entrada' },
    ]);
    expect(plan.violations[0]).toMatchObject({
      code: 'NO_COURIER',
      stopId: 's1',
    });
    expect(plan.status).toBe('INFEASIBLE');
    expect(ids(plan)).toEqual([['s2']]);
    expect(enumerateOptimal(input)).toBeNull();
  });

  it('entregador fixado sem espaco: a parada fica de fora com o codigo da restricao — nunca com outro, nunca numa corrida que viola', () => {
    const input = base(
      [stop('s1', { pinnedCourierId: 'c2', units: 5 }), stop('s2')],
      [courier('c1'), courier('c2', { capacityUnits: 3 })],
    );
    const plan = planRuns(input);
    expect(plan.unassigned.map((u) => u.id)).toEqual(['s1']);
    expect(plan.violations[0]).toMatchObject({
      code: 'CAPACITY',
      stopId: 's1',
    });
    expect(plan.objective.hardViolations).toBe(0);
    expect(carrierOf(plan, 's1')).toBeUndefined();
    expect(enumerateOptimal(input)).toBeNull();
  });

  it('grupo mustGoWith fixado em entregadores diferentes e impossivel, e diz por que', () => {
    const plan = planRuns(
      base([
        stop('s1', { pinnedCourierId: 'c1', mustGoWith: ['s2'] }),
        stop('s2', { pinnedCourierId: 'c2' }),
      ]),
    );
    expect(plan.runs).toEqual([]);
    expect(plan.unassigned.map((u) => u.reason)).toEqual([
      's1+s2: paradas que saem juntas fixadas em entregadores diferentes (c1 e c2)',
      's1+s2: paradas que saem juntas fixadas em entregadores diferentes (c1 e c2)',
    ]);
  });
});

describe('travas opcionais: qualidade (ENFORCE) e carga incompativel (SEPARATE)', () => {
  // Mais barato: loja -> s2 -> s1 (4 min de viagem), mas s1 chega 6 min
  // depois de pronta. loja -> s1 -> s2 roda 13 min e s1 chega em 3.
  const matrix = matrixMin([
    [0, 3, 2],
    [3, 0, 10],
    [2, 2, 0],
  ]);
  const qualityInput = (limitMin: number, enforce: boolean): PlanInput =>
    input({
      stops: [
        stop('s1', { readyAt: NOW, qualityLimitSec: limitMin * 60 }),
        stop('s2', { readyAt: NOW }),
      ],
      matrix,
      config: {
        timeBudgetMs: 5_000,
        waitAtStoreForReadyMaxSec: 600,
        returnToStore: false,
        seed: 7,
        enforceQualityLimit: enforce,
      },
    });

  it('ENFORCE troca a ordem mais barata pela que cumpre o limite; desligada, a mais barata; o oraculo concorda', () => {
    const warn = planRuns(qualityInput(4, false));
    expect(ids(warn)).toEqual([['s2', 's1']]);
    const enforced = qualityInput(4, true);
    const plan = planRuns(enforced);
    expect(plan.status).toBe('FEASIBLE');
    expect(ids(plan)).toEqual([['s1', 's2']]);
    const optimal = enumerateOptimal(enforced);
    expect(optimal?.runs.map((r) => r.stops.map((s) => s.id))).toEqual([
      ['s1', 's2'],
    ]);
    expect(plan.objective).toEqual(optimal?.objective);
  });

  it('limite impossivel: a parada fica de fora como QUALITY_LIMIT, com os minutos', () => {
    const plan = planRuns(qualityInput(2, true));
    expect(plan.unassigned.map((u) => u.id)).toEqual(['s1']);
    expect(plan.violations[0]).toMatchObject({
      code: 'QUALITY_LIMIT',
      stopId: 's1',
    });
    expect(plan.unassigned[0].reason).toContain(
      's1 chegaria 3 min depois de pronta, acima do limite de 2 min',
    );
    expect(plan.status).toBe('INFEASIBLE');
    expect(enumerateOptimal(qualityInput(2, true))).toBeNull();
  });

  it('sem readyAt nao ha como medir: a trava nao acusa nada', () => {
    const plan = planRuns({
      ...qualityInput(1, true),
      stops: [stop('s1', { readyAt: null, qualityLimitSec: 60 }), stop('s2')],
    });
    expect(plan.status).toBe('FEASIBLE');
    expect(plan.unassigned).toEqual([]);
  });

  it('SEPARATE separa cargas incompativeis em corridas diferentes; com um entregador so, uma fica de fora como LOAD_INCOMPATIBLE', () => {
    const near = matrixMin([
      [0, 3, 3],
      [3, 0, 1],
      [3, 1, 0],
    ]);
    const stops = [
      stop('quente', { loadTags: ['HOT'] }),
      stop('gelado', { loadTags: ['FROZEN'], incompatibleLoadTags: ['HOT'] }),
    ];
    const two = (separate: boolean): PlanInput =>
      input({
        stops,
        matrix: near,
        couriers: [courier('c1'), courier('c2')],
        config: {
          timeBudgetMs: 5_000,
          waitAtStoreForReadyMaxSec: 600,
          returnToStore: false,
          seed: 7,
          separateIncompatibleLoads: separate,
        },
      });
    expect(planRuns(two(false)).runs).toHaveLength(1);
    const split = planRuns(two(true));
    expect(split.status).toBe('FEASIBLE');
    expect(split.runs).toHaveLength(2);
    expect(enumerateOptimal(two(true))?.runs).toHaveLength(2);

    const alone = planRuns({ ...two(true), couriers: [courier('c1')] });
    expect(alone.runs).toHaveLength(1);
    expect(alone.unassigned).toHaveLength(1);
    expect(alone.violations[0]).toMatchObject({ code: 'LOAD_INCOMPATIBLE' });
    expect(alone.unassigned[0].reason).toContain(
      'nao podem sair na mesma corrida (carga incompativel: HOT)',
    );
    expect(alone.status).toBe('INFEASIBLE');
  });

  it('com as travas ligadas, oraculo e planejador concordam em instancias semeadas', () => {
    let state = 20260927 >>> 0;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000;
    };
    let feasible = 0;
    for (let k = 0; k < 12; k++) {
      const n = 3 + Math.floor(random() * 3);
      const size = n + 1;
      const rows = Array.from({ length: size }, (_, i) =>
        Array.from({ length: size }, (_, j) =>
          i === j ? 0 : 1 + Math.floor(random() * 8),
        ),
      );
      const tags = ['HOT', 'FROZEN', 'DRY'];
      const stops = Array.from({ length: n }, (_, i) => {
        const tag = tags[Math.floor(random() * tags.length)];
        return stop(`s${i + 1}`, {
          readyAt: NOW,
          qualityLimitSec: (6 + Math.floor(random() * 12)) * 60,
          loadTags: [tag],
          incompatibleLoadTags: tag === 'FROZEN' ? ['HOT'] : [],
        });
      });
      const seeded: PlanInput = input({
        stops,
        matrix: matrixMin(rows),
        couriers: [courier('c1'), courier('c2')],
        config: {
          timeBudgetMs: 5_000,
          waitAtStoreForReadyMaxSec: 600,
          returnToStore: random() < 0.5,
          seed: k,
          enforceQualityLimit: true,
          separateIncompatibleLoads: true,
        },
      });
      const plan = planRuns(seeded);
      const optimal = enumerateOptimal(seeded);
      if (optimal) {
        feasible += 1;
        expect({ k, status: plan.status }).toEqual({ k, status: 'FEASIBLE' });
        const ratio =
          plan.objective.totalTravelSec / optimal.objective.totalTravelSec;
        expect({ k, within: ratio <= 1.1 }).toEqual({ k, within: true });
      } else {
        expect({ k, feasible: plan.status === 'FEASIBLE' }).toEqual({
          k,
          feasible: false,
        });
        for (const v of plan.violations.filter((x) => x.stopId)) {
          expect([
            'QUALITY_LIMIT',
            'LOAD_INCOMPATIBLE',
            'NO_COURIER',
          ]).toContain(v.code);
        }
      }
    }
    // As duas saidas acontecem nas 12 instancias.
    expect(feasible).toBeGreaterThan(0);
    expect(feasible).toBeLessThan(12);
  });
});

const ids = (plan: { runs: { stops: { id: string }[] }[] }): string[][] =>
  plan.runs.map((r) => r.stops.map((s) => s.id));
