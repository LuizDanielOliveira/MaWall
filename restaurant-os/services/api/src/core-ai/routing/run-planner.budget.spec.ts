import { fromProviderMatrix } from './directional-matrix';
import {
  planRuns,
  type PlanCourierInput,
  type PlanInput,
  type PlanStopInput,
} from './run-planner';

/**
 * ORCAMENTO DE TEMPO E CANCELAMENTO.
 *
 * O planejador roda dentro de uma requisicao ou de um job com prazo; quando o
 * prazo acaba ele devolve o MELHOR PLANO ATE ALI, marcado PARTIAL com
 * TIME_BUDGET — nunca uma excecao, nunca um plano "completo" que na verdade
 * nao terminou a busca, e nunca uma parada sumida. O relogio e injetado para
 * o teste controlar exatamente quando o orcamento estoura.
 */

const NOW = '2026-09-26T12:00:00.000Z';

function seededMatrix(n: number, seed: number) {
  let state = seed >>> 0;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const size = n + 1;
  const durations: (number | null)[][] = [];
  for (let i = 0; i < size; i++) {
    const row: (number | null)[] = [];
    for (let j = 0; j < size; j++) {
      row.push(i === j ? 0 : 120 + Math.floor(random() * 900));
    }
    durations.push(row);
  }
  return fromProviderMatrix({ durations, computedAt: NOW });
}

function stops(n: number): PlanStopInput[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i + 1}`,
    readyAt: null,
    promisedAt: null,
    serviceSec: 120,
    units: 1,
  }));
}

const couriers: PlanCourierInput[] = [
  { id: 'c1', availableAt: NOW, capacityUnits: 10, maxStops: 10 },
  { id: 'c2', availableAt: NOW, capacityUnits: 10, maxStops: 10 },
];

function build(n: number, extra: Partial<PlanInput> = {}): PlanInput {
  return {
    now: NOW,
    origin: { lat: -23.5613, lng: -46.656 },
    stops: stops(n),
    couriers,
    matrix: seededMatrix(n, 11),
    config: {
      timeBudgetMs: 1_000,
      waitAtStoreForReadyMaxSec: 600,
      returnToStore: true,
      seed: 3,
    },
    ...extra,
  };
}

/** Toda parada esta em exatamente um lugar: numa corrida ou em `unassigned`. */
function expectNothingLost(plan: ReturnType<typeof planRuns>, n: number) {
  const placed = plan.runs.flatMap((r) => r.stops.map((s) => s.id));
  const all = [...placed, ...plan.unassigned.map((u) => u.id)].sort();
  expect(all).toEqual(stops(n).map((s) => s.id));
}

describe('planejador de corridas — orcamento de tempo (clock injetado)', () => {
  it('relogio que avanca 1 ms por consulta e orcamento de 3 ms: PARTIAL com TIME_BUDGET e nada perdido', () => {
    let ticks = 0;
    const plan = planRuns(
      build(6, {
        clock: () => {
          ticks += 1;
          return ticks;
        },
        config: {
          timeBudgetMs: 3,
          waitAtStoreForReadyMaxSec: 600,
          returnToStore: true,
          seed: 3,
        },
      }),
    );
    expect(plan.status).toBe('PARTIAL');
    const budget = plan.violations.filter((v) => v.code === 'TIME_BUDGET');
    expect(budget.length).toBeGreaterThanOrEqual(1);
    expect(budget.at(-1)?.detail).toMatch(
      /orcamento de 3 ms esgotado durante .*; devolvido o melhor plano ate ali/,
    );
    expectNothingLost(plan, 6);
    // O que ficou de fora por falta de tempo diz isso, nao finge restricao.
    for (const u of plan.unassigned) {
      expect(u.reason).toMatch(/orcamento de tempo esgotado/);
    }
    expect(plan.objective.hardViolations).toBe(0);
  });

  it('orcamento acaba depois da construcao: todas atribuidas, busca local cortada, melhor-ate-ali', () => {
    // Relogio parado durante a construcao e "estourado" depois de N consultas.
    let calls = 0;
    const plan = planRuns(
      build(7, {
        clock: () => {
          calls += 1;
          return calls > 60 ? 1_000_000 : 0;
        },
        config: {
          timeBudgetMs: 100,
          waitAtStoreForReadyMaxSec: 600,
          returnToStore: true,
          seed: 3,
        },
      }),
    );
    expect(plan.status).toBe('PARTIAL');
    expect(plan.unassigned).toEqual([]);
    expectNothingLost(plan, 7);
    const budget = plan.violations.find((v) => v.code === 'TIME_BUDGET');
    expect(budget?.detail).toMatch(/busca local|construcao/);
    expect(plan.runs.length).toBeGreaterThan(0);
    expect(plan.objective.hardViolations).toBe(0);
  });

  it('o melhor-ate-ali nunca e pior do que o plano completo da mesma entrada em violacoes duras, e o completo nao e pior em objetivo', () => {
    // Mesma config nos dois (inclusive timeBudgetMs, que entra na inputsVersion);
    // so o relogio difere — e relogio nao e entrada do plano.
    const full = planRuns(
      build(7, {
        clock: () => 0,
        config: {
          timeBudgetMs: 100,
          waitAtStoreForReadyMaxSec: 600,
          returnToStore: true,
          seed: 3,
        },
      }),
    );
    expect(full.status).toBe('FEASIBLE');
    expect(full.violations).toEqual([]);
    let calls = 0;
    const cut = planRuns(
      build(7, {
        clock: () => {
          calls += 1;
          return calls > 80 ? 1_000_000 : 0;
        },
        config: {
          timeBudgetMs: 100,
          waitAtStoreForReadyMaxSec: 600,
          returnToStore: true,
          seed: 3,
        },
      }),
    );
    expect(cut.status).toBe('PARTIAL');
    expect(cut.objective.hardViolations).toBe(0);
    // Mais tempo de busca nunca devolve resultado pior: a busca so aceita melhoria estrita.
    expect(full.objective.totalLateSec).toBeLessThanOrEqual(
      cut.objective.totalLateSec,
    );
    if (full.objective.totalLateSec === cut.objective.totalLateSec) {
      expect(
        full.objective.totalTravelSec + full.objective.totalIdleSec,
      ).toBeLessThanOrEqual(
        cut.objective.totalTravelSec + cut.objective.totalIdleSec,
      );
    }
    // O id e da PERGUNTA (entradas + semente), nao da resposta: os dois planos tem o mesmo id
    // e se distinguem por status/violations — quem persiste precisa guardar os dois campos.
    expect(cut.id).toBe(full.id);
  });

  it('orcamento zero com relogio andando: tudo fica de fora, explicado, sem excecao', () => {
    let ticks = 0;
    const plan = planRuns(
      build(4, {
        clock: () => {
          ticks += 1;
          return ticks;
        },
        config: {
          timeBudgetMs: 0,
          waitAtStoreForReadyMaxSec: 600,
          returnToStore: false,
          seed: 3,
        },
      }),
    );
    expect(plan.status).toBe('PARTIAL');
    expect(plan.runs).toEqual([]);
    expect(plan.unassigned).toHaveLength(4);
    expectNothingLost(plan, 4);
    expect(plan.violations.every((v) => v.code === 'TIME_BUDGET')).toBe(true);
  });

  it('cancelamento pelo chamador devolve PARTIAL dizendo que foi cancelado', () => {
    const cancel = { cancelled: false };
    let calls = 0;
    const plan = planRuns(
      build(5, {
        cancel,
        clock: () => {
          calls += 1;
          // Simula o chamador desistindo no meio: a partir da 30a consulta.
          if (calls === 30) cancel.cancelled = true;
          return 0;
        },
      }),
    );
    expect(plan.status).toBe('PARTIAL');
    const budget = plan.violations.find((v) => v.code === 'TIME_BUDGET');
    expect(budget?.detail).toMatch(/cancelado pelo chamador durante/);
    expectNothingLost(plan, 5);
  });

  it('com orcamento folgado e relogio real, o plano termina FEASIBLE sem TIME_BUDGET', () => {
    const plan = planRuns(build(8));
    expect(plan.status).toBe('FEASIBLE');
    expect(plan.violations).toEqual([]);
    expect(plan.unassigned).toEqual([]);
    expectNothingLost(plan, 8);
  });
});
