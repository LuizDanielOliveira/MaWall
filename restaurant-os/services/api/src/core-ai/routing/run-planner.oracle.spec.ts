import { fromProviderMatrix } from './directional-matrix';
import {
  enumerateOptimal,
  planRuns,
  type PlanCourierInput,
  type PlanInput,
  type PlanStopInput,
} from './run-planner';

/**
 * ORACULO: heuristica contra forca bruta em instancias pequenas.
 *
 * `enumerateOptimal` percorre TODA particao ordenada das paradas entre os
 * entregadores usando a mesma funcao de avaliacao do planejador. Em 30
 * instancias com semente fixa (n <= 6, 1-2 entregadores, matriz DIRECIONAL
 * com assimetria aleatoria, com e sem volta a loja) o plano heuristico tem
 * que: (a) ser viavel sempre, com todas as paradas atribuidas; (b) quando
 * ambos tem zero violacoes e zero atraso, ficar dentro de 10% do otimo em
 * `totalTravelSec`.
 *
 * A distribuicao OBSERVADA nesta suite e registrada abaixo como asserts de
 * teto, para que uma regressao que ainda passe o 10% nao passe despercebida.
 */

const NOW = '2026-09-26T12:00:00.000Z';
const SEED = 20260926;
const INSTANCES = 30;

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

interface Instance {
  index: number;
  input: PlanInput;
}

function instance(index: number, random: () => number): Instance {
  const n = 3 + Math.floor(random() * 4); // 3..6 paradas
  const m = 1 + Math.floor(random() * 2); // 1..2 entregadores
  const size = n + 1;
  const durations: (number | null)[][] = [];
  const distances: (number | null)[][] = [];
  // Base simetrica 3-15 min + assimetria propria de cada sentido (0-8 min):
  // A->B e B->A raramente coincidem, como numa cidade com mao unica.
  const base: number[][] = Array.from({ length: size }, () =>
    Array<number>(size).fill(0),
  );
  for (let i = 0; i < size; i++) {
    for (let j = i + 1; j < size; j++) {
      base[i][j] = base[j][i] = 180 + Math.floor(random() * 720);
    }
  }
  for (let i = 0; i < size; i++) {
    const dRow: (number | null)[] = [];
    const mRow: (number | null)[] = [];
    for (let j = 0; j < size; j++) {
      if (i === j) {
        dRow.push(0);
        mRow.push(0);
        continue;
      }
      const sec = base[i][j] + Math.floor(random() * 480);
      dRow.push(sec);
      mRow.push(sec * 5);
    }
    durations.push(dRow);
    distances.push(mRow);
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
      matrix: fromProviderMatrix({ durations, distances, computedAt: NOW }),
      config: {
        timeBudgetMs: 2_000,
        waitAtStoreForReadyMaxSec: 600,
        returnToStore: random() < 0.5,
        seed: index,
      },
      clock: () => 0,
    },
  };
}

describe('planejador de corridas — oraculo (forca bruta, n <= 6)', () => {
  const random = lcg(SEED);
  const instances = Array.from({ length: INSTANCES }, (_, i) =>
    instance(i, random),
  );

  it('e viavel sempre e fica dentro de 10% do otimo em viagem (distribuicao observada como teto)', () => {
    const ratios: number[] = [];
    let exact = 0;
    for (const { index, input } of instances) {
      const plan = planRuns(input);
      const optimal = enumerateOptimal(input);
      expect(optimal).not.toBeNull();
      expect(plan.status).toBe('FEASIBLE');
      expect(plan.unassigned).toEqual([]);
      expect(plan.objective.hardViolations).toBe(0);
      expect(plan.objective.totalLateSec).toBe(0);
      expect(optimal!.objective.totalLateSec).toBe(0);
      expect(plan.runs.flatMap((r) => r.stops.map((s) => s.id)).sort()).toEqual(
        input.stops.map((s) => s.id).sort(),
      );
      // A heuristica nunca "vence" a forca bruta: ambos usam a mesma conta.
      expect(plan.objective.totalTravelSec).toBeGreaterThanOrEqual(
        optimal!.objective.totalTravelSec,
      );
      const ratio =
        plan.objective.totalTravelSec / optimal!.objective.totalTravelSec;
      ratios.push(ratio);
      if (plan.objective.totalTravelSec === optimal!.objective.totalTravelSec)
        exact += 1;
      // O objeto na assercao deixa o indice da instancia visivel na falha.
      expect({ index, ratio, withinTenPercent: ratio <= 1.1 }).toEqual({
        index,
        ratio,
        withinTenPercent: true,
      });
    }
    const worst = Math.max(...ratios);
    const mean = ratios.reduce((a, b) => a + b, 0) / ratios.length;
    /*
     * Distribuicao observada em 26/09/2026 com SEED=20260926 (30 instancias,
     * n de 3 a 6, m de 1 a 2, 12 com volta a loja): 30 de 30 no otimo exato;
     * razao pior 1.0000; razao media 1.0000; 551 ms para as 30 (plano +
     * oraculo). Nessas dimensoes as tres construcoes + busca local com
     * vizinhanca completa encontram o otimo.
     *
     * O CONTRATO e 10% (assert acima). Os tetos abaixo registram o observado
     * e servem de guarda de regressao: uma mudanca legitima na heuristica que
     * mova esses numeros atualiza-os aqui, com o novo valor observado e o
     * motivo — em vez de silenciosamente gastar a folga dos 10%.
     */
    expect(exact).toBeGreaterThanOrEqual(30);
    expect(worst).toBeLessThanOrEqual(1.0);
    expect(mean).toBeLessThanOrEqual(1.0);
  });

  it('o oraculo recusa instancias acima do teto de forca bruta', () => {
    const big = instance(99, lcg(1));
    big.input.stops = Array.from({ length: 8 }, (_, i) => ({
      id: `s${i + 1}`,
      readyAt: null,
      promisedAt: null,
      serviceSec: 60,
      units: 1,
    }));
    expect(() => enumerateOptimal(big.input)).toThrow(/ate 7 paradas/);
  });

  it('o oraculo respeita restricoes duras: devolve null quando nenhuma particao completa e viavel', () => {
    const { input } = instances[0];
    const impossible: PlanInput = {
      ...input,
      couriers: input.couriers.map((c) => ({
        ...c,
        capacityUnits: 1,
        maxStops: 1,
      })),
    };
    // n >= 3 paradas, ate 2 entregadores com 1 parada cada: nao cabe.
    expect(enumerateOptimal(impossible)).toBeNull();
    const plan = planRuns(impossible);
    expect(plan.status).toBe('INFEASIBLE');
    expect(plan.unassigned.length).toBeGreaterThan(0);
  });
});
