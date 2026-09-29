import {
  arcDurationSec,
  fromProviderMatrix,
  type DirectionalMatrix,
} from './directional-matrix';
import type { PlannedRun, RunPlan } from './plan-contract';
import {
  enumerateOptimal,
  planRuns,
  type OracleResult,
  type PlanCourierInput,
  type PlanInput,
  type PlanStopInput,
} from './run-planner';

/**
 * ORACULO DIRECIONAL COM ARCOS AUSENTES (Entregas V3, 8.1; desenho §4.4).
 *
 * O oraculo original (`run-planner.oracle.spec.ts`) so tem matrizes
 * completas: nenhuma celula `null`. Aqui, 40 instancias semeadas (n <= 6
 * paradas, m <= 2 entregadores, assimetria como la) com 10-20% das celulas
 * fora da diagonal SEM ROTA, incluindo em TODA instancia um par de mao unica
 * forcado (p -> q existe e e barato; q -> p nao existe) e, em uma de cada
 * quatro, uma parada ISOLADA (nenhuma celula entra nela).
 *
 * Quatro garantias, contra a forca bruta sobre a MESMA funcao de custo:
 *  1. viabilidade concorda: oraculo com atribuicao completa => plano
 *     FEASIBLE, tudo atribuido, viagem dentro de 10%; oraculo `null` => plano
 *     nao FEASIBLE e cada parada de fora nomeia MISSING_ARC ou capacidade;
 *  2. nenhum trecho atravessa celula `null`; todo `travelSecFromPrev` e a
 *     celula exata (nunca 0 entre pontos distintos, salvo o provedor dizer 0)
 *     e toda hora e a anterior + o trecho, em segundos inteiros;
 *  3. matriz TRANSPOSTA: a ordem muda e o oraculo continua concordando;
 *  4. pinos e capacidade por entregador: oraculo e planejador concordam, e a
 *     parada fixada so aparece com o seu entregador.
 */

const NOW = '2026-09-27T12:00:00.000Z';
const SEED = 20260927;
const INSTANCES = 40;

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

interface DirectedInstance {
  index: number;
  input: PlanInput;
  /** Celulas `null` fora da diagonal / total de celulas fora da diagonal. */
  nullCells: number;
  offDiagonal: number;
  /** Indices na matriz: `from -> to` existe (60 s), `to -> from` e null. */
  oneWay: { from: number; to: number };
  /** Indice na matriz da parada que ninguem alcanca; `null` sem isolada. */
  isolated: number | null;
  /** Celula que o provedor mediu como 0 s (mesmo predio); `null` sem. */
  zeroCell: [number, number] | null;
}

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length)];
}

function buildMatrix(durations: (number | null)[][]): DirectionalMatrix {
  return fromProviderMatrix({
    durations,
    distances: durations.map((row) =>
      row.map((sec) => (sec === null ? null : sec * 5)),
    ),
    computedAt: NOW,
  });
}

function instance(index: number, random: () => number): DirectedInstance {
  const withIsolated = index % 4 === 3;
  // A isolada precisa de n celulas nulas (tudo que entra nela) + o par de
  // mao unica: so cabe em 20% com n >= 5.
  const n = withIsolated
    ? 5 + Math.floor(random() * 2)
    : 3 + Math.floor(random() * 4);
  const m = 1 + Math.floor(random() * 2);
  const size = n + 1;
  const offDiagonal = size * (size - 1);
  const minNull = Math.ceil(0.1 * offDiagonal);
  const maxNull = Math.floor(0.2 * offDiagonal);

  // Base simetrica 3-15 min + assimetria propria de cada sentido (0-8 min),
  // como em ORACLE:48-73.
  const base: number[][] = Array.from({ length: size }, () =>
    Array<number>(size).fill(0),
  );
  for (let i = 0; i < size; i++) {
    for (let j = i + 1; j < size; j++) {
      base[i][j] = base[j][i] = 180 + Math.floor(random() * 720);
    }
  }
  const durations: (number | null)[][] = base.map((row, i) =>
    row.map((sec, j) => (i === j ? 0 : sec + Math.floor(random() * 480))),
  );

  const stopIndices = Array.from({ length: n }, (_, i) => i + 1);
  const isolated = withIsolated ? pick(stopIndices, random) : null;
  const pairCandidates = stopIndices.filter((i) => i !== isolated);
  const from = pick(pairCandidates, random);
  const to = pick(
    pairCandidates.filter((i) => i !== from),
    random,
  );
  // Mao unica forcada: ir e barato, voltar nao existe.
  durations[from][to] = 60;
  durations[to][from] = null;
  const protectedCell = (i: number, j: number): boolean =>
    i === from && j === to;
  if (isolated !== null) {
    for (let k = 0; k < size; k++) {
      if (k !== isolated) durations[k][isolated] = null;
    }
  }
  const countNull = (): number =>
    durations.reduce(
      (acc, row, i) =>
        acc + row.filter((cell, j) => i !== j && cell === null).length,
      0,
    );
  const target = minNull + Math.floor(random() * (maxNull - minNull + 1));
  let guard = 0;
  while (countNull() < target) {
    guard += 1;
    if (guard > 10_000) throw new Error('gerador: nao achou celula livre');
    const i = Math.floor(random() * size);
    const j = Math.floor(random() * size);
    if (i === j || durations[i][j] === null || protectedCell(i, j)) continue;
    durations[i][j] = null;
  }
  const nullCells = countNull();
  if (nullCells < minNull || nullCells > maxNull) {
    throw new Error(
      `gerador: instancia ${index} com ${nullCells} nulas fora de [${minNull}, ${maxNull}]`,
    );
  }
  // Uma em cada dez: o provedor mediu 0 s entre duas paradas (mesmo predio).
  let zeroCell: [number, number] | null = null;
  if (index % 10 === 5) {
    const candidates: [number, number][] = [];
    for (let i = 1; i < size; i++) {
      for (let j = 1; j < size; j++) {
        if (i !== j && durations[i][j] !== null && !protectedCell(i, j)) {
          candidates.push([i, j]);
        }
      }
    }
    zeroCell = pick(candidates, random);
    durations[zeroCell[0]][zeroCell[1]] = 0;
  }

  const stops: PlanStopInput[] = Array.from({ length: n }, (_, i) => ({
    id: `s${i + 1}`,
    readyAt: null,
    promisedAt: null,
    serviceSec: 60 + Math.floor(random() * 180),
    units: 1,
  }));
  const couriers: PlanCourierInput[] = Array.from({ length: m }, (_, i) => ({
    id: `c${i + 1}`,
    availableAt: NOW,
    capacityUnits: n,
    maxStops: n,
  }));
  return {
    index,
    input: {
      now: NOW,
      origin: { lat: -23.5613, lng: -46.656 },
      stops,
      couriers,
      matrix: buildMatrix(durations),
      config: {
        timeBudgetMs: 2_000,
        waitAtStoreForReadyMaxSec: 600,
        returnToStore: random() < 0.5,
        seed: index,
      },
      clock: () => 0,
    },
    nullCells,
    offDiagonal,
    oneWay: { from, to },
    isolated,
    zeroCell,
  };
}

function transposed(input: PlanInput): PlanInput {
  const size = input.matrix.size;
  const durations = Array.from({ length: size }, (_, i) =>
    Array.from({ length: size }, (_, j) => input.matrix.durationsSec[j][i]),
  );
  return { ...input, matrix: buildMatrix(durations) };
}

function matrixIndexOf(input: PlanInput, stopId: string): number {
  const index = input.stops.findIndex((s) => s.id === stopId);
  if (index < 0) throw new Error(`parada ${stopId} fora da entrada`);
  return index + 1;
}

/**
 * Garantia 2 para UMA corrida: cada trecho e a celula exata, nunca `null`,
 * e o relogio anda so pelo que a matriz mediu (mais o servico).
 */
function expectMeasuredLegs(input: PlanInput, run: PlannedRun): void {
  let prev = 0;
  let clockMs = Date.parse(run.departAt);
  let travel = 0;
  run.stops.forEach((stop, position) => {
    const index = matrixIndexOf(input, stop.id);
    const cell = arcDurationSec(input.matrix, prev, index);
    expect({ from: prev, to: index, measured: cell !== null }).toEqual({
      from: prev,
      to: index,
      measured: true,
    });
    expect(stop.sequence).toBe(position + 1);
    expect(stop.travelSecFromPrev).toBe(cell);
    // Zero so quando o provedor disse zero (a igualdade acima ja amarra).
    if (stop.travelSecFromPrev === 0) {
      expect(input.matrix.durationsSec[prev][index]).toBe(0);
    }
    expect(stop.arriveAt).not.toBeNull();
    expect(Date.parse(stop.arriveAt as string)).toBe(
      clockMs + (cell as number) * 1000,
    );
    expect(stop.lateSec).toBe(0);
    const service = input.stops[index - 1].serviceSec;
    expect(Date.parse(stop.departAt as string)).toBe(
      Date.parse(stop.arriveAt as string) + service * 1000,
    );
    travel += cell as number;
    clockMs = Date.parse(stop.departAt as string);
    prev = index;
  });
  if (input.config.returnToStore) {
    const back = arcDurationSec(input.matrix, prev, 0);
    expect(back).not.toBeNull();
    expect(run.returnSec).toBe(back);
    expect(Date.parse(run.returnAt as string)).toBe(
      clockMs + (back as number) * 1000,
    );
    travel += back as number;
  } else {
    expect(run.returnAt).toBeNull();
    expect(run.returnSec).toBeNull();
  }
  expect(run.totalTravelSec).toBe(travel);
  expect(Number.isInteger(run.totalTravelSec)).toBe(true);
}

const UNPLACED_BY_DATA_OR_LOAD =
  /sem tempo de viagem na matriz|capacidade \d+ unidades|maximo \d+ paradas/;

interface Agreement {
  plan: RunPlan;
  optimal: OracleResult | null;
  ratio: number | null;
}

/** Garantias 1 e 2 para uma entrada; devolve o que o chamador ainda quer olhar. */
function expectAgreement(
  label: string,
  input: PlanInput,
  planned?: RunPlan,
): Agreement {
  const plan = planned ?? planRuns(input);
  const optimal = enumerateOptimal(input);
  for (const run of plan.runs) expectMeasuredLegs(input, run);
  for (const run of optimal?.runs ?? []) expectMeasuredLegs(input, run);
  if (optimal) {
    // O objeto na assercao deixa a instancia visivel na falha.
    expect({ label, status: plan.status, unassigned: plan.unassigned }).toEqual(
      { label, status: 'FEASIBLE', unassigned: [] },
    );
    expect(plan.objective.hardViolations).toBe(0);
    expect(plan.runs.flatMap((r) => r.stops.map((s) => s.id)).sort()).toEqual(
      input.stops.map((s) => s.id).sort(),
    );
    // A heuristica nunca "vence" a forca bruta: ambos usam a mesma conta.
    expect(plan.objective.totalTravelSec).toBeGreaterThanOrEqual(
      optimal.objective.totalTravelSec,
    );
    const ratio =
      optimal.objective.totalTravelSec === 0
        ? plan.objective.totalTravelSec === 0
          ? 1
          : Number.POSITIVE_INFINITY
        : plan.objective.totalTravelSec / optimal.objective.totalTravelSec;
    expect({ label, ratio, withinTenPercent: ratio <= 1.1 }).toEqual({
      label,
      ratio,
      withinTenPercent: true,
    });
    return { plan, optimal, ratio };
  }
  expect({ label, feasible: plan.status === 'FEASIBLE' }).toEqual({
    label,
    feasible: false,
  });
  expect(plan.unassigned.length).toBeGreaterThan(0);
  for (const unplaced of plan.unassigned) {
    const reason = unplaced.reason;
    expect({
      label,
      reason,
      named: UNPLACED_BY_DATA_OR_LOAD.test(reason),
    }).toEqual({ label, reason, named: true });
    const codes = plan.violations
      .filter((v) => v.stopId === unplaced.id)
      .map((v) => v.code);
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      expect(['MISSING_ARC', 'CAPACITY', 'MAX_STOPS', 'NO_COURIER']).toContain(
        code,
      );
    }
  }
  return { plan, optimal, ratio: null };
}

function signature(runs: readonly PlannedRun[]): string {
  return [...runs]
    .map((r) => `${r.courierId}:${r.stops.map((s) => s.id).join('>')}`)
    .sort()
    .join('|');
}

/**
 * O OBSERVADO em 27/09/2026 (SEED=20260927), guardado como piso/teto de
 * regressao — o CONTRATO e o de `expectAgreement` (concordancia e 10%).
 * Uma mudanca legitima na heuristica que mova estes numeros os atualiza aqui,
 * com o novo valor e o motivo, em vez de gastar a folga dos 10% em silencio.
 *
 * Antes do reparo e da reordenacao exata (8.1), este spec reprovava em tres
 * pontos que o oraculo original (matriz completa) nao via: instancia 2
 * (1 entregador, 6 paradas) a 11,3% do otimo — a busca presa entre ordens
 * separadas por arcos sem rota; instancia 14 transposta e instancia 22 com
 * capacidade, com uma parada que a loja nao alcanca deixada de fora como
 * MISSING_ARC embora o oraculo achasse o plano completo.
 */
const OBSERVED = {
  // 40 originais: 30 com atribuicao completa (todas no otimo exato), 10 sem
  // (as 10 com parada isolada).
  original: { feasible: 30, infeasible: 10, exactAtLeast: 30, worstAtMost: 1 },
  // 40 transpostas: 33 com atribuicao completa (a isolada vira "sumidouro":
  // sem volta a loja, ela pode ser a ultima), 32 no otimo exato; a pior a
  // 7,9% (instancia 29). Das 30 comparaveis, as 30 mudam de ordem.
  transposed: {
    feasible: 33,
    exactAtLeast: 32,
    worstAtMost: 1.079,
    comparable: 30,
    changed: 30,
  },
  // 23 instancias com 2 entregadores, capacidade apertada num deles e um
  // pino: 17 com atribuicao completa, 16 no otimo exato, a pior a 5,6%.
  pinned: { checked: 23, feasible: 17, exactAtLeast: 16, worstAtMost: 1.0564 },
};

describe('planejador de corridas — oraculo DIRECIONAL com arcos ausentes (40 instancias, n <= 6)', () => {
  const random = lcg(SEED);
  const instances = Array.from({ length: INSTANCES }, (_, i) =>
    instance(i, random),
  );
  // O plano da instancia original e lido por 1-2 e por 3: calculado uma vez.
  const originalPlans = new Map<number, RunPlan>();
  const originalPlan = (item: DirectedInstance): RunPlan => {
    let plan = originalPlans.get(item.index);
    if (!plan) {
      plan = planRuns(item.input);
      originalPlans.set(item.index, plan);
    }
    return plan;
  };

  it('o gerador cumpre o desenho: 10-20% de celulas sem rota, mao unica em todas, isolada em uma de cada quatro', () => {
    for (const item of instances) {
      const rate = item.nullCells / item.offDiagonal;
      expect(rate).toBeGreaterThanOrEqual(0.1);
      expect(rate).toBeLessThanOrEqual(0.2);
      const { from, to } = item.oneWay;
      expect(arcDurationSec(item.input.matrix, from, to)).toBe(60);
      expect(arcDurationSec(item.input.matrix, to, from)).toBeNull();
      expect(item.input.stops.length).toBeLessThanOrEqual(6);
      expect(item.input.couriers.length).toBeLessThanOrEqual(2);
      if (item.isolated !== null) {
        for (let k = 0; k < item.input.matrix.size; k++) {
          if (k === item.isolated) continue;
          expect(
            arcDurationSec(item.input.matrix, k, item.isolated),
          ).toBeNull();
        }
      }
    }
    expect(instances.filter((i) => i.isolated !== null)).toHaveLength(10);
    expect(instances.filter((i) => i.zeroCell !== null)).toHaveLength(4);
    expect(new Set(instances.map((i) => i.input.couriers.length))).toEqual(
      new Set([1, 2]),
    );
  });

  it('1 e 2: viabilidade concorda com a forca bruta e nenhum trecho atravessa celula sem rota (distribuicao observada como teto)', () => {
    const ratios: number[] = [];
    let feasible = 0;
    let infeasible = 0;
    for (const item of instances) {
      const { plan, optimal, ratio } = expectAgreement(
        `instancia ${item.index}`,
        item.input,
        originalPlan(item),
      );
      if (optimal) {
        feasible += 1;
        ratios.push(ratio as number);
      } else {
        infeasible += 1;
      }
      // A isolada nunca sai: nenhuma ordem chega nela.
      if (item.isolated !== null) {
        const isolatedId = item.input.stops[item.isolated - 1].id;
        expect(optimal).toBeNull();
        expect(plan.unassigned.map((u) => u.id)).toContain(isolatedId);
        expect(plan.violations.find((v) => v.stopId === isolatedId)?.code).toBe(
          'MISSING_ARC',
        );
        expect(plan.status).toBe('PARTIAL');
      }
    }
    expect({ feasible, infeasible }).toEqual({
      feasible: OBSERVED.original.feasible,
      infeasible: OBSERVED.original.infeasible,
    });
    expect(ratios.filter((r) => r === 1).length).toBeGreaterThanOrEqual(
      OBSERVED.original.exactAtLeast,
    );
    expect(Math.max(...ratios)).toBeLessThanOrEqual(
      OBSERVED.original.worstAtMost,
    );
  });

  it('3: matriz transposta — a mao unica troca de sentido, a ordem muda e o oraculo continua concordando', () => {
    const ratios: number[] = [];
    let changed = 0;
    let comparable = 0;
    for (const item of instances) {
      const original = originalPlan(item);
      const flipped = transposed(item.input);
      const { from, to } = item.oneWay;
      // Transposta: o par de mao unica agora so anda no outro sentido.
      expect(arcDurationSec(flipped.matrix, to, from)).toBe(60);
      expect(arcDurationSec(flipped.matrix, from, to)).toBeNull();
      const { plan, optimal, ratio } = expectAgreement(
        `instancia ${item.index} transposta`,
        flipped,
      );
      if (optimal) ratios.push(ratio as number);
      if (optimal && original.status === 'FEASIBLE') {
        comparable += 1;
        if (signature(plan.runs) !== signature(original.runs)) changed += 1;
      }
    }
    expect(ratios).toHaveLength(OBSERVED.transposed.feasible);
    expect(ratios.filter((r) => r === 1).length).toBeGreaterThanOrEqual(
      OBSERVED.transposed.exactAtLeast,
    );
    expect(Math.max(...ratios)).toBeLessThanOrEqual(
      OBSERVED.transposed.worstAtMost,
    );
    expect({ comparable, changed }).toEqual({
      comparable: OBSERVED.transposed.comparable,
      changed: OBSERVED.transposed.changed,
    });
  });

  it('4: pinos e capacidade por entregador — oraculo e planejador concordam, e a parada fixada so sai com o seu entregador', () => {
    const pinRandom = lcg(SEED + 4);
    const ratios: number[] = [];
    let checked = 0;
    let feasible = 0;
    for (const item of instances) {
      if (item.input.couriers.length < 2) continue;
      checked += 1;
      const units = item.input.stops.map(() => 1 + Math.floor(pinRandom() * 3));
      const total = units.reduce((a, b) => a + b, 0);
      const candidates = item.input.stops
        .map((s, i) => ({ id: s.id, index: i + 1 }))
        .filter((s) => s.index !== item.isolated);
      const pinned = pick(candidates, pinRandom);
      const pinnedCourier = pick(['c1', 'c2'], pinRandom);
      const input: PlanInput = {
        ...item.input,
        stops: item.input.stops.map((s, i) => ({
          ...s,
          units: units[i],
          ...(s.id === pinned.id ? { pinnedCourierId: pinnedCourier } : {}),
        })),
        couriers: [
          // c1 apertado (metade da carga), c2 folgado.
          {
            ...item.input.couriers[0],
            capacityUnits: Math.ceil(total / 2),
          },
          { ...item.input.couriers[1], capacityUnits: total },
        ],
      };
      const label = `instancia ${item.index} com pino ${pinned.id}->${pinnedCourier}`;
      const { plan, optimal, ratio } = expectAgreement(label, input);
      const carrier = (runs: readonly PlannedRun[]) =>
        runs.find((r) => r.stops.some((s) => s.id === pinned.id))?.courierId;
      if (optimal) {
        feasible += 1;
        ratios.push(ratio as number);
        expect({ label, oracle: carrier(optimal.runs) }).toEqual({
          label,
          oracle: pinnedCourier,
        });
        expect({ label, plan: carrier(plan.runs) }).toEqual({
          label,
          plan: pinnedCourier,
        });
      } else {
        // Fora do plano, ou com o seu entregador — nunca com outro.
        expect([undefined, pinnedCourier]).toContain(carrier(plan.runs));
      }
      for (const run of plan.runs) {
        const load = run.stops.reduce(
          (acc, s) => acc + units[matrixIndexOf(input, s.id) - 1],
          0,
        );
        expect(run.loadUnits).toBe(load);
        const capacity = input.couriers.find(
          (c) => c.id === run.courierId,
        )!.capacityUnits;
        expect(load).toBeLessThanOrEqual(capacity);
      }
    }
    expect({ checked, feasible }).toEqual({
      checked: OBSERVED.pinned.checked,
      feasible: OBSERVED.pinned.feasible,
    });
    expect(ratios.filter((r) => r === 1).length).toBeGreaterThanOrEqual(
      OBSERVED.pinned.exactAtLeast,
    );
    expect(Math.max(...ratios)).toBeLessThanOrEqual(
      OBSERVED.pinned.worstAtMost,
    );
  });
});
