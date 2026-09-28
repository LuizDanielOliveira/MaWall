import {
  buildDispatchPlanDocument,
  planLegFromMeasurement,
  type MeasuredLeg,
} from './delivery-run-plan';

/**
 * A REVISAO 1 DO PLANO (Entregas V3 5.2): o documento que o despacho grava.
 * Geometria [lng, lat]; linha reta nunca vira rua.
 */
function perna(
  source: string,
  de: [number, number],
  para: [number, number],
  durationSec = 600,
): MeasuredLeg {
  return { geometry: [de, para], source, durationSec, distanceMeters: 2_000 };
}

const LOJA: [number, number] = [-46.63, -23.55];
const A: [number, number] = [-46.63, -23.53];
const B: [number, number] = [-46.62, -23.52];

describe('buildDispatchPlanDocument', () => {
  it('encadeia loja -> A -> B -> loja, com sequencia, tentativa e a saida', () => {
    const saida = new Date('2026-09-28T23:00:00.000Z');
    const doc = buildDispatchPlanDocument({
      departedAt: saida,
      stops: [
        { id: 'a', code: '#A', attemptNo: 1, leg: perna('osrm', LOJA, A) },
        { id: 'b', code: '#B', attemptNo: 2, leg: perna('mapbox', A, B, 360) },
      ],
      returnLeg: perna('osrm', B, LOJA, 540),
    });
    expect(doc).toMatchObject({
      revision: 1,
      baseRevision: 0,
      state: 'APPLIED',
      reason: 'DISPATCH',
      startPoint: { kind: 'STORE', at: '2026-09-28T23:00:00.000Z' },
      sequence: [
        { deliveryId: 'a', code: '#A', attemptNo: 1, sequence: 1 },
        { deliveryId: 'b', code: '#B', attemptNo: 2, sequence: 2 },
      ],
    });
    expect(doc.legs.map((leg) => [leg.from, leg.to])).toEqual([
      [{ kind: 'STORE' }, { kind: 'STOP', deliveryId: 'a' }],
      [
        { kind: 'STOP', deliveryId: 'a' },
        { kind: 'STOP', deliveryId: 'b' },
      ],
      [{ kind: 'STOP', deliveryId: 'b' }, { kind: 'STORE' }],
    ]);
    // [lng, lat], a ordem do roteirizador, preservada ponto a ponto.
    expect(doc.legs[1].geometry).toEqual([A, B]);
    expect(doc.legs[2]).toMatchObject({
      geometrySource: 'osrm',
      durationSec: 540,
      estimateBasis: 'ROUTER',
    });
  });

  it('sem volta medida, a perna da volta existe e diz que nao ha tracado', () => {
    const doc = buildDispatchPlanDocument({
      departedAt: new Date(),
      stops: [
        { id: 'a', code: '#A', attemptNo: 1, leg: perna('osrm', LOJA, A) },
      ],
      returnLeg: null,
    });
    expect(doc.legs[1]).toEqual({
      from: { kind: 'STOP', deliveryId: 'a' },
      to: { kind: 'STORE' },
      geometry: null,
      geometrySource: 'unavailable',
      durationSec: null,
      distanceMeters: null,
      estimateBasis: 'NONE',
    });
  });
});

describe('planLegFromMeasurement', () => {
  it('linha reta do roteirizador nao guarda geometria e e estimativa em linha reta', () => {
    const leg = planLegFromMeasurement(
      { kind: 'STORE' },
      { kind: 'STOP', deliveryId: 'a' },
      perna('straight', LOJA, A),
    );
    expect(leg).toMatchObject({
      geometry: null,
      geometrySource: 'straight',
      estimateBasis: 'STRAIGHT_LINE_ESTIMATE',
      durationSec: 600,
    });
  });

  it('fonte desconhecida nunca vira rua', () => {
    const leg = planLegFromMeasurement(
      { kind: 'STORE' },
      { kind: 'STOP', deliveryId: 'a' },
      perna('provedor-novo', LOJA, A),
    );
    expect(leg).toMatchObject({
      geometry: null,
      geometrySource: 'unavailable',
      estimateBasis: 'NONE',
    });
  });
});
