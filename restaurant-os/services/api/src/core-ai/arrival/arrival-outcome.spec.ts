import {
  evaluateOutcome,
  OUTCOME_FINAL_AFTER_MS,
  outcomeMirror,
  percentile,
  predictionOf,
  summarizeOutcomes,
  type OutcomePrediction,
  type OutcomeRunFacts,
  type OutcomeStopFacts,
} from './arrival-outcome';

/**
 * O RESULTADO DA SUGESTAO DE SAIDA, O NUCLEO PURO (Entregas V3 8.8, AI10).
 *
 * Cada caso e um desfecho que a filial produz de verdade: a corrida aplicada
 * com o "Entreguei" e o Recolher, a baixa legada sem relato, o cancelamento,
 * a sugestao que ninguem seguiu, a corrida manual igual e a diferente, e o
 * despacho legado sem identidade de corrida. Nenhuma hora e inventada: a
 * ausencia tem nome, e o digest so muda quando um fato muda.
 */

const T0 = Date.parse('2026-09-28T20:00:00.000Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000);
const iso = (minutes: number) => at(minutes).toISOString();

function record(over: Record<string, unknown> = {}) {
  return {
    mode: 'ASSIST',
    operatorAction: null,
    recommendation: {
      plan: {
        id: 'plan-1',
        dataQuality: { matrixSource: 'provider' },
        runs: [
          {
            courierId: 'k1',
            departAt: iso(1),
            stops: [
              { id: 'a', sequence: 1, arriveAt: iso(10) },
              { id: 'b', sequence: 2, arriveAt: iso(18) },
            ],
          },
        ],
      },
      suggestion: {
        kind: 'DEPART_NOW',
        courierId: 'k1',
        stopIds: ['a', 'b'],
        departAt: iso(1),
      },
      stops: [
        {
          id: 'a',
          readyAt: iso(-3),
          readyAtP80: null,
          readyBasis: 'observed',
        },
        {
          id: 'b',
          readyAt: iso(0),
          readyAtP80: iso(2),
          readyBasis: 'forecast',
        },
      ],
    },
    ...over,
  };
}

const prediction = (over: Record<string, unknown> = {}) =>
  predictionOf('dec-1', at(0), record(over)) as OutcomePrediction;

function stop(
  id: string,
  over: Partial<OutcomeStopFacts> = {},
): OutcomeStopFacts {
  return {
    id,
    status: 'ASSIGNED',
    courierId: 'k1',
    runId: null,
    dispatchedAt: null,
    arrivedAt: null,
    deliveredAt: null,
    courierReportedDeliveredAt: null,
    settledAt: null,
    cancelledAt: null,
    readyAt: null,
    ...over,
  };
}

function run(over: Partial<OutcomeRunFacts> = {}): OutcomeRunFacts {
  return {
    id: 'run-1',
    courierId: 'k1',
    dispatchedAt: at(2),
    planDecisionId: 'dec-1',
    returnedAt: null,
    courierReportedReturnAt: null,
    returnSource: null,
    stopIds: ['a', 'b'],
    ...over,
  };
}

/** Saiu na corrida `run-1`, entregue pelo link do entregador. */
const deliveredByCourier = (id: string, minute: number) =>
  stop(id, {
    status: 'DELIVERED',
    runId: 'run-1',
    dispatchedAt: at(2),
    arrivedAt: at(minute - 1),
    deliveredAt: at(minute),
    courierReportedDeliveredAt: at(minute),
    readyAt: at(-3),
  });

describe('predictionOf — a previsao guardada no registro', () => {
  it('le entregador, paradas na ordem, saida, chegada do plano, prontidao com base e P80, e a fonte da matriz', () => {
    expect(prediction()).toEqual({
      decisionId: 'dec-1',
      decidedAt: iso(0),
      kind: 'DEPART_NOW',
      courierId: 'k1',
      stopIds: ['a', 'b'],
      departAt: iso(1),
      matrixSource: 'provider',
      operatorAction: null,
      stops: [
        {
          id: 'a',
          readyAt: iso(-3),
          readyAtP80: null,
          readyBasis: 'observed',
          arriveAt: iso(10),
        },
        {
          id: 'b',
          readyAt: iso(0),
          readyAtP80: iso(2),
          readyBasis: 'forecast',
          arriveAt: iso(18),
        },
      ],
    });
  });

  it('sem sugestao, sem paradas ou forma desconhecida: nada a avaliar', () => {
    const base = record();
    expect(predictionOf('d', at(0), null)).toBeNull();
    expect(predictionOf('d', at(0), { recommendation: null })).toBeNull();
    expect(
      predictionOf('d', at(0), {
        recommendation: { ...base.recommendation, suggestion: null },
      }),
    ).toBeNull();
    expect(
      predictionOf('d', at(0), {
        recommendation: {
          ...base.recommendation,
          suggestion: { ...base.recommendation.suggestion, stopIds: [] },
        },
      }),
    ).toBeNull();
  });

  it('registro anterior ao 8.8 (sem P80) e base desconhecida continuam legiveis', () => {
    const base = record();
    const old = predictionOf('d', at(0), {
      recommendation: {
        ...base.recommendation,
        stops: [{ id: 'a', readyAt: null, readyBasis: 'algo' }],
      },
    });
    expect(old?.stops[0]).toEqual({
      id: 'a',
      readyAt: null,
      readyAtP80: null,
      readyBasis: 'unknown',
      arriveAt: iso(10),
    });
    expect(old?.stops[1]).toMatchObject({ id: 'b', readyAt: null });
  });
});

describe('evaluateOutcome — o que aconteceu, com a base de cada fato', () => {
  it('APLICADA, "Entreguei" nas duas e o Recolher: entrega pela conclusao fisica (courier_report), volta como teto, FINAL', () => {
    const result = evaluateOutcome({
      prediction: prediction(),
      stops: [deliveredByCourier('a', 12), deliveredByCourier('b', 20)],
      runs: [
        run({
          returnedAt: at(40),
          courierReportedReturnAt: at(35),
          returnSource: 'COLLECT',
        }),
      ],
      appliedRunId: 'run-1',
      now: at(41),
    });
    expect(result.followed).toBe('APPLIED');
    expect(result.runId).toBe('run-1');
    expect(result.stops[0]).toMatchObject({
      id: 'a',
      observed: {
        readyAt: iso(-3),
        departedAt: iso(2),
        arrivedAt: iso(11),
        deliveredAt: iso(12),
      },
      basis: {
        ready: 'ticket',
        departed: 'run',
        arrived: 'courier_report',
        delivered: 'courier_report',
      },
      absent: null,
      terminal: true,
      readyErrorSec: 0,
      arriveErrorSec: 60,
      departErrorSec: 60,
      holdAfterReadySec: 300,
    });
    // P80 so da parada com previsao: pronto as -3 dentro do P80 (+2).
    expect(result.stops[1].readyWithinP80).toBe(1);
    expect(result.stops[0].readyWithinP80).toBeNull();
    expect(result.run.return).toEqual({
      reportedAt: iso(35),
      reportedBasis: 'reported',
      returnedAt: iso(40),
      returnedBasis: 'collect_upper_bound',
      source: 'COLLECT',
    });
    expect(result).toMatchObject({
      status: 'FINAL',
      finalReason: 'RUN_COMPLETED',
    });
    expect(result.metrics).toEqual({
      matrixSource: 'provider',
      departErrorSec: 60,
      stopsTotal: 2,
      stopsDelivered: 2,
      stopsPhysicalUnknown: 0,
      stopsCancelled: 0,
      stopsNotDispatched: 0,
    });
  });

  it('entregue mas a corrida ainda nao voltou: continua ABERTA (ate voltar ou 6 h)', () => {
    const result = evaluateOutcome({
      prediction: prediction(),
      stops: [deliveredByCourier('a', 12), deliveredByCourier('b', 20)],
      runs: [run()],
      appliedRunId: 'run-1',
      now: at(30),
    });
    expect(result).toMatchObject({ status: 'OPEN', finalReason: null });
    expect(result.run.return).toMatchObject({
      returnedAt: null,
      returnedBasis: null,
    });
  });

  it('baixa legada sem "Entreguei": PHYSICAL_TIME_UNKNOWN — nunca settledAt como entrega, nunca a chegada da baixa', () => {
    const legacy = stop('a', {
      status: 'DELIVERED',
      runId: 'run-1',
      dispatchedAt: at(2),
      // A baixa grava deliveredAt e arrivedAt no instante do processamento.
      deliveredAt: at(55),
      arrivedAt: at(55),
      settledAt: at(55),
    });
    const result = evaluateOutcome({
      prediction: prediction(),
      stops: [legacy, deliveredByCourier('b', 20)],
      runs: [run({ returnedAt: at(56) })],
      appliedRunId: 'run-1',
      now: at(60),
    });
    expect(result.stops[0]).toMatchObject({
      observed: { deliveredAt: null, arrivedAt: null },
      basis: { delivered: null, arrived: null },
      absent: 'PHYSICAL_TIME_UNKNOWN',
      terminal: true,
      arriveErrorSec: null,
    });
    expect(result.metrics.stopsPhysicalUnknown).toBe(1);
    // Terminal e a corrida voltou: FINAL, com a ausencia dita.
    expect(result.finalReason).toBe('RUN_COMPLETED');
  });

  it('"Cheguei" pelo link antes da baixa: a chegada vale (relato); a entrega nao', () => {
    const result = evaluateOutcome({
      prediction: prediction(),
      stops: [
        stop('a', {
          status: 'DELIVERED',
          runId: 'run-1',
          dispatchedAt: at(2),
          arrivedAt: at(11),
          deliveredAt: at(50),
          settledAt: at(50),
        }),
      ],
      runs: [run()],
      appliedRunId: 'run-1',
      now: at(60),
    });
    expect(result.stops[0].observed).toMatchObject({
      arrivedAt: iso(11),
      deliveredAt: null,
    });
    expect(result.stops[0].absent).toBe('PHYSICAL_TIME_UNKNOWN');
  });

  it('cancelada nao e visita; tudo cancelado antes de sair e FINAL RUN_CANCELLED', () => {
    const cancelled = (id: string) =>
      stop(id, { status: 'CANCELLED', cancelledAt: at(5), courierId: null });
    const partial = evaluateOutcome({
      prediction: prediction(),
      stops: [deliveredByCourier('a', 12), cancelled('b')],
      runs: [run({ returnedAt: at(40) })],
      appliedRunId: 'run-1',
      now: at(41),
    });
    expect(partial.stops[1]).toMatchObject({
      absent: 'CANCELLED',
      terminal: true,
      observed: { arrivedAt: null, deliveredAt: null },
    });
    expect(partial.finalReason).toBe('RUN_COMPLETED');
    const all = evaluateOutcome({
      prediction: prediction(),
      stops: [cancelled('a'), cancelled('b')],
      runs: [],
      appliedRunId: null,
      now: at(6),
    });
    expect(all).toMatchObject({
      followed: 'NOT_DISPATCHED',
      status: 'FINAL',
      finalReason: 'RUN_CANCELLED',
    });
  });

  it('ninguem saiu: NOT_DISPATCHED aberta ate 6 h; depois FINAL com o motivo', () => {
    const input = {
      prediction: prediction({ operatorAction: 'IGNORED' }),
      stops: [stop('a'), stop('b', { status: 'PENDING', courierId: null })],
      runs: [],
      appliedRunId: null,
    };
    const early = evaluateOutcome({ ...input, now: at(30) });
    expect(early).toMatchObject({
      followed: 'NOT_DISPATCHED',
      status: 'OPEN',
      runId: null,
    });
    expect(early.stops.map((item) => item.absent)).toEqual([
      'NOT_DISPATCHED',
      'NOT_DISPATCHED',
    ]);
    const late = evaluateOutcome({
      ...input,
      now: new Date(T0 + OUTCOME_FINAL_AFTER_MS),
    });
    expect(late).toMatchObject({
      status: 'FINAL',
      finalReason: 'NOT_DISPATCHED',
    });
  });

  it('corrida manual com o mesmo entregador, a mesma composicao e a mesma ordem: MANUAL_SAME', () => {
    const result = evaluateOutcome({
      prediction: prediction(),
      stops: [deliveredByCourier('a', 12), deliveredByCourier('b', 20)],
      runs: [run({ planDecisionId: null })],
      appliedRunId: null,
      now: at(30),
    });
    expect(result).toMatchObject({ followed: 'MANUAL_SAME', runId: 'run-1' });
  });

  it('outro entregador, outra ordem, parada a mais ou corridas separadas: MANUAL_DIFFERENT', () => {
    const cases: Array<[string, OutcomeRunFacts[], OutcomeStopFacts[]]> = [
      [
        'outro entregador',
        [run({ planDecisionId: null, courierId: 'k2' })],
        [deliveredByCourier('a', 12), deliveredByCourier('b', 20)],
      ],
      [
        'outra ordem',
        [run({ planDecisionId: null, stopIds: ['b', 'a'] })],
        [deliveredByCourier('a', 12), deliveredByCourier('b', 20)],
      ],
      [
        'parada a mais',
        [run({ planDecisionId: null, stopIds: ['a', 'b', 'c'] })],
        [deliveredByCourier('a', 12), deliveredByCourier('b', 20)],
      ],
      [
        'so uma saiu',
        [run({ planDecisionId: null, stopIds: ['a'] })],
        [deliveredByCourier('a', 12), stop('b')],
      ],
      [
        'corridas separadas',
        [
          run({ planDecisionId: null, stopIds: ['a'] }),
          run({ id: 'run-2', planDecisionId: null, stopIds: ['b'] }),
        ],
        [
          deliveredByCourier('a', 12),
          { ...deliveredByCourier('b', 20), runId: 'run-2' },
        ],
      ],
    ];
    for (const [label, runs, stops] of cases) {
      const result = evaluateOutcome({
        prediction: prediction(),
        stops,
        runs,
        appliedRunId: null,
        now: at(30),
      });
      expect([label, result.followed]).toEqual([label, 'MANUAL_DIFFERENT']);
      expect(result.runId).toBe('run-1');
    }
  });

  it('saiu sem identidade de corrida (legado): UNKNOWN, sem corrida inventada', () => {
    const result = evaluateOutcome({
      prediction: prediction(),
      stops: [
        stop('a', { status: 'DISPATCHED', dispatchedAt: at(3) }),
        stop('b', { status: 'DISPATCHED', dispatchedAt: at(3) }),
      ],
      runs: [],
      appliedRunId: null,
      now: at(30),
    });
    expect(result).toMatchObject({ followed: 'UNKNOWN', runId: null });
    expect(result.stops[0].basis.departed).toBe('stop');
    expect(result.run.actual).toBeNull();
  });

  it('parada que sumiu do banco e ausencia dita (STOP_GONE), nao entrega', () => {
    const result = evaluateOutcome({
      prediction: prediction(),
      stops: [deliveredByCourier('a', 12)],
      runs: [run({ returnedAt: at(40) })],
      appliedRunId: 'run-1',
      now: at(41),
    });
    expect(result.stops[1]).toMatchObject({
      id: 'b',
      absent: 'STOP_GONE',
      observed: { deliveredAt: null },
    });
  });

  it('o digest e dos fatos: a mesma avaliacao em outra hora nao muda; um fato novo muda', () => {
    const base = {
      prediction: prediction(),
      stops: [deliveredByCourier('a', 12), deliveredByCourier('b', 20)],
      runs: [run()],
      appliedRunId: 'run-1',
    };
    const first = evaluateOutcome({ ...base, now: at(30) });
    const again = evaluateOutcome({ ...base, now: at(31) });
    expect(again.factsDigest).toBe(first.factsDigest);
    expect(first.factsDigest).toMatch(/^[0-9a-f]{64}$/);
    const returned = evaluateOutcome({
      ...base,
      runs: [run({ returnedAt: at(40) })],
      now: at(41),
    });
    expect(returned.factsDigest).not.toBe(first.factsDigest);
  });

  it('o espelho no registro: numeros, a revisao e o motivo — sem paradas nem horas de cliente', () => {
    const evaluation = evaluateOutcome({
      prediction: prediction(),
      stops: [deliveredByCourier('a', 12), deliveredByCourier('b', 20)],
      runs: [run({ returnedAt: at(40) })],
      appliedRunId: 'run-1',
      now: at(41),
    });
    expect(outcomeMirror(evaluation, 2, at(42))).toEqual({
      observedAt: iso(42),
      followed: 'APPLIED',
      revision: 2,
      finalReason: 'RUN_COMPLETED',
      metrics: {
        readyErrorSecP50: -180,
        arriveErrorSecP50: 60,
        departErrorSec: 60,
        stopsDelivered: 2,
        stopsPhysicalUnknown: 0,
        stopsCancelled: 0,
      },
    });
  });
});

describe('summarizeOutcomes — agregados, nunca linhas', () => {
  it('conta o que foi seguido, erros por base e por fonte, P80 e as ausencias', () => {
    const applied = evaluateOutcome({
      prediction: prediction(),
      stops: [deliveredByCourier('a', 12), deliveredByCourier('b', 20)],
      runs: [run({ returnedAt: at(40) })],
      appliedRunId: 'run-1',
      now: at(41),
    });
    const ignored = evaluateOutcome({
      prediction: prediction({ operatorAction: 'IGNORED' }),
      stops: [stop('a'), stop('b')],
      runs: [],
      appliedRunId: null,
      now: at(30),
    });
    const summary = summarizeOutcomes(
      [applied, ignored].map((item) => ({
        followed: item.followed,
        status: item.status,
        stops: item.stops,
        metrics: item.metrics,
      })),
    );
    expect(summary).toEqual({
      decisions: 2,
      final: 1,
      open: 1,
      followed: {
        APPLIED: 1,
        MANUAL_SAME: 0,
        MANUAL_DIFFERENT: 0,
        NOT_DISPATCHED: 1,
        UNKNOWN: 0,
      },
      readyErrorByBasis: {
        observed: { n: 1, p50Sec: 0, p90Sec: 0 },
        forecast: { n: 1, p50Sec: -180, p90Sec: -180 },
        unknown: { n: 0, p50Sec: null, p90Sec: null },
      },
      arriveErrorByMatrixSource: {
        provider: { n: 2, p50Sec: 60, p90Sec: 60 },
      },
      departError: { n: 1, p50Sec: 60, p90Sec: 60 },
      p80: { covered: 1, total: 1, rate: 1 },
      stops: {
        total: 4,
        deliveredWithPhysicalTime: 2,
        physicalTimeUnknown: 0,
        cancelled: 0,
        notDispatched: 2,
      },
    });
  });

  it('sem linha: tudo zero ou nulo — 0/0 nao vira 0%', () => {
    const empty = summarizeOutcomes([]);
    expect(empty.decisions).toBe(0);
    expect(empty.p80).toEqual({ covered: 0, total: 0, rate: null });
    expect(empty.departError).toEqual({ n: 0, p50Sec: null, p90Sec: null });
    expect(empty.arriveErrorByMatrixSource).toEqual({});
  });

  it('linha de forma estranha nao derruba o resumo', () => {
    const summary = summarizeOutcomes([
      { followed: 'OUTRA', status: 'OPEN', stops: null, metrics: null },
      { followed: 'APPLIED', status: 'FINAL', stops: [{}], metrics: {} },
    ]);
    expect(summary.decisions).toBe(2);
    expect(summary.followed.APPLIED).toBe(1);
    expect(summary.stops.total).toBe(1);
  });
});

describe('percentile — posto mais proximo', () => {
  it('p50 e p90 de uma amostra; vazio e null', () => {
    const values = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
    expect(percentile(values, 0.5)).toBe(5);
    expect(percentile(values, 0.9)).toBe(9);
    expect(percentile([42], 0.9)).toBe(42);
    expect(percentile([], 0.5)).toBeNull();
  });
});
