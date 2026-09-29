import {
  basisChanges,
  basisHash,
  canonicalBasis,
  chooseStartPoint,
  planStartState,
  replanEstimates,
  replanLegs,
  replanLegTargets,
  replanRouteSeq,
  type KeptStop,
  type ReplanBasisStopInput,
} from './delivery-run-replan-plan';
import type { RunProgress } from './run-progress';

/**
 * O REPLANEJAMENTO, parte pura (Entregas V3 5.5), com os horarios do roteiro:
 * saida 20:00, A entregue 20:07, B cancelada 20:09, C na rua.
 */
const t = (hhmm: string, ss = '00') =>
  new Date(`2026-09-28T${hhmm}:${ss}.000Z`);

function stop(
  id: string,
  over: Partial<ReplanBasisStopInput> = {},
): ReplanBasisStopInput {
  return {
    id,
    code: `#${id}`,
    status: 'DISPATCHED',
    runId: 'run-1',
    courierId: 'courier-1',
    attemptNo: 1,
    latitude: -23.5,
    longitude: -46.6,
    routeSeq: 1,
    arrivedAt: null,
    deliveredAt: null,
    courierReportedDeliveredAt: null,
    cancelledAt: null,
    ...over,
  };
}

const RUN = {
  id: 'run-1',
  planRevision: 1,
  closedAt: null,
  returnedAt: null,
  courierReportedReturnAt: null,
};
const REF_A: RunProgress['reference'] = {
  kind: 'STOP_COMPLETED',
  deliveryId: 'A',
  at: t('20:07').toISOString(),
};

describe('a base conferida do replanejamento', () => {
  it('e canonica: a mesma base em outra ordem da o mesmo hash', () => {
    const a = canonicalBasis({
      run: RUN,
      stops: [stop('C'), stop('A', { status: 'DELIVERED' })],
      reference: REF_A,
    });
    const b = canonicalBasis({
      run: RUN,
      stops: [stop('A', { status: 'DELIVERED' }), stop('C')],
      reference: REF_A,
    });
    expect(a.stops.map((s) => s.id)).toEqual(['A', 'C']);
    expect(basisHash(a)).toBe(basisHash(b));
    expect(basisHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('muda com endereco, situacao, corrida e revisao — cada mudanca numa frase', () => {
    const before = canonicalBasis({
      run: RUN,
      stops: [stop('A'), stop('C')],
      reference: REF_A,
    });
    const after = canonicalBasis({
      run: { ...RUN, planRevision: 2 },
      stops: [
        stop('A', { status: 'DELIVERED', deliveredAt: t('20:10') }),
        stop('C', { latitude: -23.51 }),
      ],
      reference: REF_A,
    });
    expect(basisHash(after)).not.toBe(basisHash(before));
    const labels = basisChanges(before, after).map((c) => c.label);
    expect(labels).toEqual([
      'A corrida já tem outro plano (revisão 2).',
      '#A foi entregue.',
      'O endereço de #C mudou.',
    ]);
  });

  it('a parada que saiu da corrida e dita, e a que entrou tambem', () => {
    const before = canonicalBasis({
      run: RUN,
      stops: [stop('A'), stop('C')],
      reference: REF_A,
    });
    const after = canonicalBasis({
      run: RUN,
      stops: [stop('A'), stop('D')],
      reference: REF_A,
    });
    expect(basisChanges(before, after)).toEqual([
      {
        deliveryId: 'C',
        field: 'runId',
        before: 'run-1',
        after: null,
        label: '#C saiu desta corrida.',
      },
      {
        deliveryId: 'D',
        field: 'runId',
        before: null,
        after: 'run-1',
        label: '#D entrou nesta corrida.',
      },
    ]);
  });

  it('um fato novo de partida sem outra mudanca tambem e dito', () => {
    const before = canonicalBasis({
      run: RUN,
      stops: [stop('C')],
      reference: REF_A,
    });
    const after = canonicalBasis({
      run: RUN,
      stops: [stop('C')],
      reference: { ...REF_A, at: t('20:08').toISOString() },
    });
    expect(basisChanges(before, after).map((c) => c.field)).toEqual([
      'startFact',
    ]);
  });
});

describe('o ponto de partida', () => {
  const stops = new Map([
    ['A', { lat: -23.51, lng: -46.61, code: '#A' }],
    ['C', { lat: -23.53, lng: -46.63, code: '#C' }],
  ]);
  const base = {
    option: 'AUTO' as const,
    reference: REF_A,
    store: { lat: -23.5, lng: -46.6 },
    stops,
    appliedStart: null,
    now: t('20:10'),
  };

  it('GPS fresco e mais novo que o ultimo fato: parte do ponto observado', () => {
    const chosen = chooseStartPoint({
      ...base,
      gps: { lat: -23.52, lng: -46.62, at: t('20:09', '50') },
    });
    expect(chosen.fromGps).toBe(true);
    expect(chosen.anchor).toEqual({ kind: 'POINT' });
    expect(chosen.startPoint).toMatchObject({
      kind: 'POINT',
      at: t('20:09', '50').toISOString(),
      ageSec: 10,
      lat: -23.52,
      lng: -46.62,
    });
  });

  it('GPS mais velho que o ultimo fato, velho demais ou recusado: o ultimo fato', () => {
    for (const [gpsAt, option] of [
      [t('20:06'), 'AUTO'],
      [t('20:06', '30'), 'AUTO'],
      [t('20:09', '50'), 'LAST_FACT'],
    ] as const) {
      const chosen = chooseStartPoint({
        ...base,
        option,
        gps: { lat: -23.52, lng: -46.62, at: gpsAt },
      });
      expect(chosen.fromGps).toBe(false);
      expect(chosen.anchor).toEqual({ kind: 'STOP', deliveryId: 'A' });
      expect(chosen.coords).toEqual({ lat: -23.51, lng: -46.61 });
    }
    const stale = chooseStartPoint({
      ...base,
      now: t('20:13'),
      gps: { lat: -23.52, lng: -46.62, at: t('20:09', '50') },
    });
    expect(stale.fromGps).toBe(false);
  });

  it('GPS pedido sem GPS valido cai no ultimo fato e diz por que', () => {
    const chosen = chooseStartPoint({ ...base, option: 'GPS', gps: null });
    expect(chosen.anchor).toEqual({ kind: 'STOP', deliveryId: 'A' });
    expect(chosen.limitations).toEqual(['GPS_UNAVAILABLE']);
  });

  it('sem parada concluida, a loja; a partida do plano anterior vale quando ele e a referencia', () => {
    const loja = chooseStartPoint({
      ...base,
      reference: { kind: 'STORE_DEPARTURE', at: t('20:00').toISOString() },
      gps: null,
    });
    expect(loja.anchor).toEqual({ kind: 'STORE' });
    expect(loja.coords).toEqual({ lat: -23.5, lng: -46.6 });
    const anterior = chooseStartPoint({
      ...base,
      reference: { kind: 'REPLAN_START', at: t('20:09', '50').toISOString() },
      appliedStart: {
        kind: 'POINT',
        at: t('20:09', '50').toISOString(),
        lat: -23.52,
        lng: -46.62,
      },
      gps: null,
    });
    expect(anterior.anchor).toEqual({ kind: 'POINT' });
    expect(anterior.coords).toEqual({ lat: -23.52, lng: -46.62 });
  });
});

describe('o estado do plano novo', () => {
  const onPlanToC: Pick<RunProgress, 'next' | 'activeLeg'> = {
    next: { kind: 'STOP', deliveryId: 'C' },
    activeLeg: {
      kind: 'TO_STOP',
      toDeliveryId: 'C',
      from: { kind: 'STOP', deliveryId: 'A' },
      startsAt: t('20:07').toISOString(),
      startsAtBasis: 'STOP_COMPLETED',
      geometry: null,
      geometryQuality: 'NONE',
      durationSec: null,
      positionState: 'ON_PLAN',
    },
  };

  it('GPS: no plano, desde a observacao', () => {
    expect(
      planStartState({ fromGps: true, firstTarget: 'D', progress: onPlanToC }),
    ).toBe('ON_PLAN');
  });

  it('do ultimo fato: no plano so quando ja ia para o mesmo destino', () => {
    expect(
      planStartState({ fromGps: false, firstTarget: 'C', progress: onPlanToC }),
    ).toBe('ON_PLAN');
    expect(
      planStartState({ fromGps: false, firstTarget: 'D', progress: onPlanToC }),
    ).toBe('UNCERTAIN');
    // RUN06: depois de A ele ia para B (cancelada): incerto.
    expect(
      planStartState({
        fromGps: false,
        firstTarget: 'C',
        progress: {
          ...onPlanToC,
          activeLeg: { ...onPlanToC.activeLeg!, positionState: 'UNCERTAIN' },
        },
      }),
    ).toBe('UNCERTAIN');
  });
});

describe('pernas, horarios e posicao na rua', () => {
  const keep: KeptStop[] = [
    {
      id: 'C',
      code: '#C',
      attemptNo: 1,
      lat: -23.53,
      lng: -46.63,
      promisedDeadlineAt: t('20:20'),
    },
    {
      id: 'D',
      code: '#D',
      attemptNo: 2,
      lat: -23.54,
      lng: -46.64,
      promisedDeadlineAt: t('20:25'),
    },
  ];

  it('as pernas saem da partida, passam pelas mantidas e voltam a loja', () => {
    expect(replanLegTargets({ kind: 'POINT' }, keep)).toEqual([
      { from: { kind: 'POINT' }, to: { kind: 'STOP', deliveryId: 'C' } },
      {
        from: { kind: 'STOP', deliveryId: 'C' },
        to: { kind: 'STOP', deliveryId: 'D' },
      },
      { from: { kind: 'STOP', deliveryId: 'D' }, to: { kind: 'STORE' } },
    ]);
    // So a volta, quando nada ficou.
    expect(replanLegTargets({ kind: 'STOP', deliveryId: 'A' }, [])).toEqual([
      { from: { kind: 'STOP', deliveryId: 'A' }, to: { kind: 'STORE' } },
    ]);
  });

  it('os horarios somam as pernas a partir do relogio do plano, contra a promessa', () => {
    const legs = replanLegs(replanLegTargets({ kind: 'POINT' }, keep), [
      {
        geometry: [
          [0, 0],
          [1, 1],
          [2, 2],
        ],
        source: 'osrm',
        durationSec: 600,
        distanceMeters: 3000,
      },
      {
        geometry: [
          [2, 2],
          [3, 3],
        ],
        source: 'straight',
        durationSec: 540,
        distanceMeters: 2000,
      },
      {
        geometry: [
          [3, 3],
          [4, 4],
          [5, 5],
        ],
        source: 'mapbox',
        durationSec: 300,
        distanceMeters: 1500,
      },
    ]);
    expect(legs.map((leg) => leg.estimateBasis)).toEqual([
      'ROUTER',
      'STRAIGHT_LINE_ESTIMATE',
      'ROUTER',
    ]);
    // Linha reta nao guarda geometria de rua.
    expect(legs[1].geometry).toBeNull();
    const estimates = replanEstimates(legs, keep, t('20:10'));
    expect(estimates.stops).toEqual([
      {
        deliveryId: 'C',
        etaAt: t('20:20').toISOString(),
        promisedAt: t('20:20').toISOString(),
        lateSec: 0,
      },
      {
        deliveryId: 'D',
        etaAt: t('20:29').toISOString(),
        promisedAt: t('20:25').toISOString(),
        lateSec: 240,
      },
    ]);
    expect(estimates.returnEtaAt).toBe(t('20:34').toISOString());
  });

  it('perna sem medicao para a soma dali em diante', () => {
    const legs = replanLegs(replanLegTargets({ kind: 'POINT' }, keep), [
      null,
      {
        geometry: [
          [2, 2],
          [3, 3],
          [4, 4],
        ],
        source: 'osrm',
        durationSec: 540,
        distanceMeters: 2000,
      },
      null,
    ]);
    const estimates = replanEstimates(legs, keep, t('20:10'));
    expect(estimates.stops.map((s) => s.etaAt)).toEqual([null, null]);
    expect(estimates.returnEtaAt).toBeNull();
  });

  it('as mantidas ficam depois das que nao ficam, na ordem nova', () => {
    const seq = replanRouteSeq(['D', 'C'], [{ routeSeq: 1 }, { routeSeq: 2 }]);
    expect([...seq.entries()]).toEqual([
      ['D', 3],
      ['C', 4],
    ]);
  });
});
