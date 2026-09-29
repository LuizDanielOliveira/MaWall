import {
  applyConflicts,
  approvalMismatch,
  planApplicationDigest,
  readApprovedRun,
  withApplication,
  type LockedCourierFacts,
  type LockedStopFacts,
} from './arrival-plan-application';
import type { DecisionRecord } from './decision-log';

/**
 * AS REGRAS PURAS DE "DESPACHAR ESTA CORRIDA" (Entregas V3 8.7). O servico
 * le e escreve; aqui mora o que a decisao aprovou, se o pedido e o aprovado e
 * o que os fatos travados impedem — tudo ou nada, com cada conflito nomeado.
 */

function record(overrides: Record<string, unknown> = {}) {
  return {
    mode: 'ASSIST',
    recommendation: {
      plan: {
        id: 'plan-1',
        expiresAt: '2026-09-28T12:02:00.000Z',
        runs: [
          {
            courierId: 'k1',
            stops: [{ id: 'b' }, { id: 'a' }],
          },
        ],
      },
      suggestion: {
        kind: 'DEPART_NOW',
        courierId: 'k1',
        stopIds: ['b', 'a'],
        applicable: true,
      },
      stops: [
        { id: 'a', version: 3, pinnedCourierId: 'k1' },
        { id: 'b', version: 1, pinnedCourierId: null },
        { id: 'c', version: 9, pinnedCourierId: 'k2' },
      ],
    },
    ...overrides,
  };
}

describe('readApprovedRun — o que a decisao aprovou', () => {
  it('le entregador, a ORDEM do plano, as versoes e os pinos dele', () => {
    const read = readApprovedRun('dec-1', record());
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.run).toMatchObject({
      decisionId: 'dec-1',
      planId: 'plan-1',
      courierId: 'k1',
      stopIds: ['b', 'a'],
      expiresAt: '2026-09-28T12:02:00.000Z',
    });
    expect([...read.run.versions.entries()]).toEqual([
      ['a', 3],
      ['b', 1],
      ['c', 9],
    ]);
    expect([...read.run.pinnedStopIds]).toEqual(['a']);
  });

  it('decisao fora do ASSIST nao foi mostrada a ninguem', () => {
    expect(readApprovedRun('d', record({ mode: 'OBSERVE' }))).toMatchObject({
      ok: false,
      code: 'SINAPSE_DECISION_NOT_SHOWN',
    });
  });

  it.each([
    ['espera (WAIT_FOR_READY)', { kind: 'WAIT_FOR_READY', applicable: false }],
    ['DEPART_NOW nao aplicavel', { kind: 'DEPART_NOW', applicable: false }],
    ['sem o campo applicable (registro antigo)', { applicable: undefined }],
  ])('%s nao e aplicavel', (_name, patch) => {
    const base = record();
    const rec = {
      ...base,
      recommendation: {
        ...base.recommendation,
        suggestion: { ...base.recommendation.suggestion, ...patch },
      },
    };
    expect(readApprovedRun('d', rec)).toMatchObject({
      ok: false,
      code: 'SINAPSE_NOT_APPLICABLE',
    });
  });

  it('registro anterior a 8.7 (sem versoes) nao e aplicavel: nao ha como provar que a parada e a mesma', () => {
    const base = record();
    const semParadas: Partial<typeof base.recommendation> = {
      ...base.recommendation,
    };
    delete semParadas.stops;
    expect(
      readApprovedRun('d', { ...base, recommendation: semParadas }),
    ).toMatchObject({ ok: false, code: 'SINAPSE_NOT_APPLICABLE' });
  });
});

describe('approvalMismatch — o pedido e exatamente o aprovado', () => {
  const approved = { planId: 'p', courierId: 'k1', stopIds: ['b', 'a'] };

  it('igual: nada diverge', () => {
    expect(approvalMismatch(approved, { ...approved })).toEqual([]);
  });

  it('a ordem invertida, outro entregador e outro plano sao divergencias', () => {
    expect(
      approvalMismatch(approved, {
        planId: 'q',
        courierId: 'k2',
        stopIds: ['a', 'b'],
      }),
    ).toEqual(['planId', 'courierId', 'stopIds']);
  });
});

describe('applyConflicts — tudo ou nada, cada conflito nomeado', () => {
  const approved = {
    courierId: 'k1',
    stopIds: ['a', 'b'],
    versions: new Map([
      ['a', 3],
      ['b', 1],
    ]),
  };
  const stop = (
    id: string,
    patch: Partial<LockedStopFacts> = {},
  ): LockedStopFacts => ({
    id,
    row: {
      status: id === 'a' ? 'ASSIGNED' : 'PENDING',
      courierId: id === 'a' ? 'k1' : null,
      version: id === 'a' ? 3 : 1,
    },
    eligibility: null,
    partnerDriverLive: false,
    units: 1,
    ...patch,
  });
  const courier = (
    patch: Partial<LockedCourierFacts> = {},
  ): LockedCourierFacts => ({
    courierId: 'k1',
    exists: true,
    isActive: true,
    status: 'AVAILABLE',
    capacityUnits: 6,
    maxStops: 4,
    activeRun: null,
    assignedStopIds: ['a'],
    ...patch,
  });

  it('fatos iguais ao aprovado: nenhum conflito', () => {
    expect(applyConflicts(approved, [stop('a'), stop('b')], courier())).toEqual(
      [],
    );
  });

  it('parada tomada por outro, cancelada ou com versao nova', () => {
    const conflicts = applyConflicts(
      approved,
      [
        stop('a', {
          row: { status: 'ASSIGNED', courierId: 'k9', version: 4 },
        }),
        stop('b', {
          row: { status: 'CANCELLED', courierId: null, version: 2 },
        }),
      ],
      courier({ assignedStopIds: [] }),
    );
    expect(conflicts).toEqual([
      {
        code: 'STOP_TAKEN',
        stopId: 'a',
        current: { status: 'ASSIGNED', courierId: 'k9' },
      },
      { code: 'STOP_CANCELLED', stopId: 'b', current: { status: 'CANCELLED' } },
    ]);
  });

  it('prontidao, agenda, parceiro e motoboy do parceiro vem do predicado unico', () => {
    const conflicts = applyConflicts(
      approved,
      [
        stop('a', { eligibility: 'ORDER_NOT_READY' }),
        stop('b', {
          eligibility: 'SCHEDULED_NOT_DUE',
          partnerDriverLive: true,
        }),
      ],
      courier(),
    );
    expect(conflicts.map((c) => [c.code, c.stopId])).toEqual([
      ['ORDER_NOT_READY', 'a'],
      ['SCHEDULED_NOT_DUE', 'b'],
      ['PARTNER_DRIVER_LIVE', 'b'],
    ]);
  });

  it('PD2: a fila dele ganhou parada — COMPOSITION_CHANGED com as extras', () => {
    expect(
      applyConflicts(
        approved,
        [stop('a'), stop('b')],
        courier({
          assignedStopIds: ['a', 'z', 'c'],
        }),
      ),
    ).toEqual([
      {
        code: 'COMPOSITION_CHANGED',
        courierId: 'k1',
        current: { extraStopIds: ['c', 'z'] },
      },
    ]);
  });

  it('presenca (a regra de 5.1), cadastro e carga', () => {
    const conflicts = applyConflicts(
      approved,
      [stop('a', { units: 4 }), stop('b', { units: 3 })],
      courier({
        isActive: false,
        activeRun: { runId: 'r1', phase: 'ON_ROUTE', openStops: 2 },
        capacityUnits: 6,
        maxStops: 1,
      }),
    );
    expect(conflicts).toEqual([
      {
        code: 'COURIER_INACTIVE',
        courierId: 'k1',
        current: { status: 'AVAILABLE' },
      },
      {
        code: 'COURIER_NOT_PRESENT',
        courierId: 'k1',
        current: { runId: 'r1', phase: 'ON_ROUTE', openStops: 2 },
      },
      {
        code: 'CAPACITY',
        courierId: 'k1',
        current: { unit: 'ITEMS_APPROX', load: 7, limit: 6 },
      },
      {
        code: 'MAX_STOPS',
        courierId: 'k1',
        current: { stops: 2, maxStops: 1 },
      },
    ]);
  });

  it('parada que nao existe mais e tomada, sem inventar estado', () => {
    expect(
      applyConflicts(approved, [stop('a')], courier()).find(
        (c) => c.stopId === 'b',
      ),
    ).toEqual({ code: 'STOP_TAKEN', stopId: 'b', current: { status: null } });
  });
});

describe('planApplicationDigest — a prova do que saiu', () => {
  const base = {
    courierId: 'k1',
    stopIds: ['b', 'a'],
    versions: new Map([
      ['a', 3],
      ['b', 1],
    ]),
    legs: [
      {
        source: 'mapbox',
        geometry: [
          [1, 2],
          [3, 4],
        ],
      },
      {
        source: 'straight',
        geometry: [
          [3, 4],
          [5, 6],
        ],
      },
    ],
    returnLeg: {
      source: 'mapbox',
      geometry: [
        [5, 6],
        [1, 2],
      ],
    },
  };

  it('e deterministico e hexadecimal de 64', () => {
    expect(planApplicationDigest(base)).toBe(planApplicationDigest(base));
    expect(planApplicationDigest(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it.each([
    ['outra ordem', { stopIds: ['a', 'b'] }],
    [
      'outra versao',
      {
        versions: new Map([
          ['a', 4],
          ['b', 1],
        ]),
      },
    ],
    ['outro tracado', { legs: [base.legs[1], base.legs[0]] }],
    [
      'outra fonte da volta',
      { returnLeg: { ...base.returnLeg, source: 'straight' } },
    ],
    ['outro entregador', { courierId: 'k2' }],
  ])('%s muda o digest', (_name, patch) => {
    expect(planApplicationDigest({ ...base, ...patch })).not.toBe(
      planApplicationDigest(base),
    );
  });
});

describe('withApplication', () => {
  it('ACCEPTED e a corrida, sem mutar o original', () => {
    const original = {
      operatorAction: null,
      overrideReason: null,
    } as unknown as DecisionRecord;
    const next = withApplication(original, {
      runId: 'run-1',
      appliedAt: '2026-09-28T12:00:30.000Z',
      appliedBy: 'user-1',
      planDigest: 'f'.repeat(64),
    });
    expect(next).toMatchObject({
      operatorAction: 'ACCEPTED',
      application: { runId: 'run-1', appliedBy: 'user-1' },
    });
    expect(original.operatorAction).toBeNull();
  });
});
