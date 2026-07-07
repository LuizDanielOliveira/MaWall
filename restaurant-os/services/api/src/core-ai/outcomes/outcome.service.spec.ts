import {
  aggregateResolution,
  evaluateDecisionOutcome,
  extractTableRefs,
  OUTCOME_MAX_AGE_MIN,
} from './outcome.service';

const DECIDED = new Date(2026, 6, 3, 20, 0, 0);
const at = (minutes: number) => new Date(DECIDED.getTime() + minutes * 60_000);

describe('evaluateDecisionOutcome (núcleo puro)', () => {
  const refs = [
    { ref: 'table:a', kind: 'table_service', tableId: 'a' },
    { ref: 'table:b', kind: 'table_payment', tableId: 'b' },
    { ref: 'table:c', kind: 'table_dirty', tableId: 'c' },
  ];

  it('resolve service por pedido, payment por liberação e dirty por limpeza', () => {
    const outcome = evaluateDecisionOutcome({
      decidedAt: DECIDED,
      now: at(40),
      refs,
      statusChanges: [
        // mesa b liberou (conta encerrada → suja) aos 12min
        {
          tableId: 'b',
          fromStatus: 'WAITING_PAYMENT',
          toStatus: 'DIRTY',
          createdAt: at(12),
        },
        // mesa c foi limpa aos 20min
        {
          tableId: 'c',
          fromStatus: 'DIRTY',
          toStatus: 'AVAILABLE',
          createdAt: at(20),
        },
      ],
      orders: [{ tableId: 'a', createdAt: at(6) }],
    });

    expect(outcome.observed).toBe(3);
    expect(outcome.resolved).toBe(3);
    expect(outcome.resolvedRate).toBe(1);
    expect(outcome.perRef.find((r) => r.tableId === 'a')?.minutes).toBe(6);
    expect(outcome.perRef.find((r) => r.tableId === 'b')?.minutes).toBe(12);
    expect(outcome.perRef.find((r) => r.tableId === 'c')?.minutes).toBe(20);
  });

  it('service também resolve quando a mesa sai de WAITING_SERVICE (atendida sem pedido)', () => {
    const outcome = evaluateDecisionOutcome({
      decidedAt: DECIDED,
      now: at(30),
      refs: [refs[0]],
      statusChanges: [
        {
          tableId: 'a',
          fromStatus: 'WAITING_SERVICE',
          toStatus: 'OCCUPIED',
          createdAt: at(4),
        },
      ],
      orders: [],
    });
    expect(outcome.perRef[0]).toMatchObject({ resolved: true, minutes: 4 });
  });

  it('evento FORA da janela (antes da decisão ou após 45min) não conta', () => {
    const outcome = evaluateDecisionOutcome({
      decidedAt: DECIDED,
      now: at(120),
      refs: [refs[0], refs[2]],
      statusChanges: [
        // limpeza só aos 50min → fora da janela de 45
        {
          tableId: 'c',
          fromStatus: 'DIRTY',
          toStatus: 'AVAILABLE',
          createdAt: at(OUTCOME_MAX_AGE_MIN + 5),
        },
      ],
      orders: [
        // pedido ANTES da decisão não é desfecho dela
        { tableId: 'a', createdAt: at(-3) },
      ],
    });
    expect(outcome.resolved).toBe(0);
    expect(outcome.resolvedRate).toBe(0);
  });
});

describe('extractTableRefs', () => {
  it('só refs table: citadas em grounded, com kind da evidência, sem duplicar', () => {
    const refs = extractTableRefs({
      evidence: [
        { ref: 'table:a', kind: 'table_payment' },
        { ref: 'load:b1', kind: 'load' },
      ],
      grounded: [
        { evidenceRefs: ['table:a'] },
        { evidenceRefs: ['table:a', 'load:b1'] },
        { evidenceRefs: ['table:x'] }, // sem evidência → fallback service
      ],
    });
    expect(refs).toEqual([
      { ref: 'table:a', kind: 'table_payment', tableId: 'a' },
      { ref: 'table:x', kind: 'table_service', tableId: 'x' },
    ]);
  });
});

describe('aggregateResolution', () => {
  it('agrega desfechos de várias decisões por kind, com média de minutos', () => {
    const summary = aggregateResolution([
      {
        outcome: {
          checkedAt: '',
          windowMin: 45,
          observed: 2,
          resolved: 1,
          resolvedRate: 0.5,
          perRef: [
            {
              ref: 'table:a',
              kind: 'table_service',
              tableId: 'a',
              resolved: true,
              minutes: 6,
            },
            {
              ref: 'table:b',
              kind: 'table_payment',
              tableId: 'b',
              resolved: false,
              minutes: null,
            },
          ],
        },
      },
      {
        outcome: {
          checkedAt: '',
          windowMin: 45,
          observed: 1,
          resolved: 1,
          resolvedRate: 1,
          perRef: [
            {
              ref: 'table:c',
              kind: 'table_service',
              tableId: 'c',
              resolved: true,
              minutes: 10,
            },
          ],
        },
      },
      { semOutcome: true },
      null,
    ]);

    expect(summary.observed).toBe(3);
    expect(summary.resolved).toBe(2);
    expect(summary.rate).toBe(0.67);
    expect(summary.avgMinutes).toBe(8);
    expect(summary.byKind.table_service).toMatchObject({
      observed: 2,
      resolved: 2,
      rate: 1,
    });
    expect(summary.byKind.table_payment).toMatchObject({
      observed: 1,
      resolved: 0,
      rate: 0,
    });
  });

  it('sem desfechos → resumo vazio honesto', () => {
    const summary = aggregateResolution([{}, null]);
    expect(summary).toMatchObject({
      observed: 0,
      resolved: 0,
      rate: null,
      avgMinutes: null,
    });
  });
});
