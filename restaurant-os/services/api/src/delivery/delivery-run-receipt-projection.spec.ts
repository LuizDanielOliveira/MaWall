import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import type { CourierPayConfig } from './courier-pay';
import { buildDeliveryRunDto } from './delivery-run-collect';
import {
  custodyOf,
  financialStateOf,
  legacyRevisionsFromSummary,
  receiptRevisionsOf,
  RUN_FINANCIAL_STATES,
  shortCodeOf,
  type ReceiptRevisionBody,
  type ReceiptRevisionRecord,
  type ReceiptRevisionStop,
  type StoredReceiptRevisionRow,
} from './delivery-run-receipt';
import {
  buildRunReceiptProjection,
  receiptUserIdsOf,
  receiptV1FieldsOf,
  runHistoryItemOf,
  toCourierView,
  type RunReceiptHead,
  type RunReceiptStop,
} from './delivery-run-receipt-projection';

/**
 * O RECIBO CANONICO DA CORRIDA, SEM BANCO (Entregas V3 6.2).
 *
 * A projecao, o estado financeiro (os sete da secao 7), o adaptador do legado
 * (P2), a visao do entregador (P4) e a fronteira entre custodia e
 * remuneracao (FIN07) — cada regra num caso, com os numeros escritos.
 */

const DISPATCHED = new Date('2026-09-27T18:00:00.000Z');
const DELIVERED = new Date('2026-09-27T18:20:00.000Z');
const COLLECTED = new Date('2026-09-27T18:45:00.000Z');
const SETTLED_AT = new Date('2026-09-28T09:10:00.000Z');

const RUN_ID = '8f0e5b4a-1c2d-4e3f-9a8b-7c6d5e4faa11';
const R1 = 'c0ffee00-0000-4000-8000-0000000000b1';
const R2 = 'c0ffee00-0000-4000-8000-0000000000b2';
const OPERATOR = 'a1b2c3d4-0000-4000-8000-00000000cafe';
const OPERATOR_NAME = 'Operadora Ana';
const DISPATCHER = 'a1b2c3d4-0000-4000-8000-00000000d15b';
const REASON = 'Faltou uma nota de 10';
const PAYMENT_A = 'pay-a-7f7f7f';
const REGISTER = 'caixa-9e9e9e';

/** A: dinheiro, R$ 70 com nota de 100. B: pre-pago online, R$ 50. Fundo R$ 30. */
const A = 'd-a';
const B = 'd-b';

function head(over: Partial<RunReceiptHead> = {}): RunReceiptHead {
  return {
    id: RUN_ID,
    version: 1,
    courierId: 'courier-1',
    dispatchedAt: DISPATCHED,
    changeFundCents: 3_000,
    returnDueAt: null,
    courierReportedReturnAt: null,
    returnedAt: null,
    collectedAt: null,
    collectionReceiptId: null,
    settlementPendingReason: null,
    closedAt: null,
    dispatchedBy: DISPATCHER,
    returnedBy: null,
    returnSource: null,
    collectedBy: null,
    collectionSummary: null,
    courier: { id: 'courier-1', name: 'Joao da moto' },
    ...over,
  };
}

function stop(
  deliveryId: string,
  over: Partial<RunReceiptStop> = {},
): RunReceiptStop {
  return {
    deliveryId,
    routeSeq: deliveryId === A ? 1 : 2,
    status: 'DELIVERED',
    settledAt: null,
    returnedAt: null,
    courierReportedReturnAt: DELIVERED,
    returnDueAt: null,
    paymentStatus: 'PENDING',
    paymentMethod: null,
    totalCents: 7_000,
    amountReceivedCents: null,
    changeCents: 0,
    courierDeclaredPaymentMethod: null,
    courierDeclaredTenderedCents: null,
    bill: { totalCents: 7_000, paidCents: 0 },
    ticket: { paymentIntent: 'CASH_ON_DELIVERY', cashTenderedCents: 10_000 },
    requiresCode: false,
    partnerPrepaid: false,
    code: deliveryId === A ? '#D-1042' : '#D-1045',
    totalTravelMeters: null,
    distanceMeters: 2_100,
    plannedLegMeters: null,
    deliveryFeeCents: 800,
    ...over,
  };
}

/** As duas paradas da corrida, antes de qualquer acerto. */
function stopsBefore(): RunReceiptStop[] {
  return [
    stop(A),
    stop(B, {
      totalCents: 5_000,
      paymentStatus: 'PREPAID',
      bill: { totalCents: 5_000, paidCents: 5_000 },
      ticket: { paymentIntent: 'PIX_ONLINE', cashTenderedCents: null },
    }),
  ];
}

function revisionStop(
  deliveryId: string,
  over: Partial<ReceiptRevisionStop> = {},
): ReceiptRevisionStop {
  return {
    deliveryId,
    code: deliveryId === A ? '#D-1042' : '#D-1045',
    kind: deliveryId === A ? 'CASH' : 'PREPAID',
    remainingCents: deliveryId === A ? 7_000 : 0,
    parts:
      deliveryId === A
        ? [
            {
              method: 'CASH',
              amountCents: 7_000,
              tenderedCents: 10_000,
              changeCents: 3_000,
            },
          ]
        : [],
    declared: false,
    declaredTenderedCents: null,
    settled: false,
    paymentStatus: deliveryId === A ? 'PENDING' : 'PREPAID',
    receivedCents: null,
    changeCents: 0,
    paymentIds: [],
    cashRegisterId: null,
    declaration: null,
    ...over,
  };
}

function body(over: Partial<ReceiptRevisionBody> = {}): ReceiptRevisionBody {
  return {
    schema: 2,
    collectedAt: COLLECTED.toISOString(),
    returnedAt: COLLECTED.toISOString(),
    summaryVersion: 'v'.repeat(64),
    alreadySettledCents: 0,
    electronic: [],
    notReceived: [],
    stops: [revisionStop(A), revisionStop(B)],
    stopsChanged: [],
    resolvedPendingReason: null,
    closedByStopId: null,
    legacyMaterialized: false,
    supersedesLegacyReceiptId: null,
    ...over,
  };
}

function row(
  over: Partial<StoredReceiptRevisionRow> & {
    body?: ReceiptRevisionBody;
  } = {},
): StoredReceiptRevisionRow {
  return {
    id: R1,
    seq: 1,
    kind: 'COLLECT',
    supersedesId: null,
    commandId: R1,
    actorId: OPERATOR,
    createdAt: COLLECTED,
    settlement: 'PENDING',
    settlementPendingReason: 'CASH_REGISTER_CLOSED',
    expectedCashCents: 10_000,
    countKind: 'COUNTED',
    countedCashCents: 9_000,
    differenceCents: -1_000,
    countReason: REASON,
    cashSalesCents: 7_000,
    changeFundCents: 3_000,
    prepaidCents: 5_000,
    electronicCents: 0,
    notReceivedCents: 0,
    cashRegisterIds: [],
    ...over,
    body: over.body ?? body(),
  };
}

const FIXED_600: CourierPayConfig = {
  payModel: 'FIXED_PER_DELIVERY',
  payFixedCents: 600,
  payPerKmCents: null,
  payPercentBps: null,
  payZoneCents: [],
};

const UNSET: CourierPayConfig = {
  payModel: 'UNSET',
  payFixedCents: null,
  payPerKmCents: null,
  payPercentBps: null,
  payZoneCents: [],
};

const NAMES = new Map([
  [OPERATOR, OPERATOR_NAME],
  [DISPATCHER, 'Despachante Bia'],
]);

/** FIN05: caixa fechado. R1 PENDENTE, 90 contados de 100, com motivo. */
function pendingProjection(pay: CourierPayConfig = FIXED_600) {
  return buildRunReceiptProjection({
    head: head({
      version: 2,
      returnedAt: COLLECTED,
      returnedBy: OPERATOR,
      returnSource: 'COLLECT',
      collectedAt: COLLECTED,
      collectedBy: OPERATOR,
      collectionReceiptId: R1,
      settlementPendingReason: 'CASH_REGISTER_CLOSED',
    }),
    stops: stopsBefore().map((item) => ({ ...item, returnedAt: COLLECTED })),
    revisionRows: [row()],
    names: NAMES,
    pay: { config: pay, deliveryConfig: null },
  });
}

/** O acerto (R2) com o caixa aberto: CARRIED 9000, pagamento de A no caixa. */
function settledProjection() {
  const settledA = revisionStop(A, {
    settled: true,
    paymentStatus: 'PAID_AT_DOOR',
    receivedCents: 7_000,
    changeCents: 3_000,
    paymentIds: [PAYMENT_A],
    cashRegisterId: REGISTER,
  });
  const settledB = revisionStop(B, { settled: true });
  return buildRunReceiptProjection({
    head: head({
      version: 3,
      returnedAt: COLLECTED,
      returnedBy: OPERATOR,
      returnSource: 'COLLECT',
      collectedAt: COLLECTED,
      collectedBy: OPERATOR,
      collectionReceiptId: R2,
      closedAt: SETTLED_AT,
    }),
    stops: [
      stop(A, {
        settledAt: SETTLED_AT,
        returnedAt: COLLECTED,
        paymentStatus: 'PAID_AT_DOOR',
        amountReceivedCents: 7_000,
        changeCents: 3_000,
        bill: { totalCents: 7_000, paidCents: 7_000 },
      }),
      stop(B, {
        settledAt: SETTLED_AT,
        returnedAt: COLLECTED,
        totalCents: 5_000,
        paymentStatus: 'PREPAID',
        bill: { totalCents: 5_000, paidCents: 5_000 },
        ticket: { paymentIntent: 'PIX_ONLINE', cashTenderedCents: null },
      }),
    ],
    revisionRows: [
      row(),
      row({
        id: R2,
        seq: 2,
        kind: 'SETTLEMENT',
        supersedesId: R1,
        commandId: R2,
        createdAt: SETTLED_AT,
        settlement: 'SETTLED',
        settlementPendingReason: null,
        countKind: 'CARRIED',
        cashRegisterIds: [REGISTER],
        body: body({
          stops: [settledA, settledB],
          stopsChanged: [A, B],
          resolvedPendingReason: 'CASH_REGISTER_CLOSED',
        }),
      }),
    ],
    names: NAMES,
    pay: { config: FIXED_600, deliveryConfig: null },
  });
}

/** Todo valor de texto da arvore, com o caminho. */
function strings(value: unknown, path = '$'): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => strings(item, `${path}[${index}]`));
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) =>
      strings(item, `${path}.${key}`),
    );
  }
  return [];
}

/** Toda folha da arvore (numero, texto, booleano, nulo), com o caminho. */
function leaves(value: unknown, path = '$'): Map<string, unknown> {
  const out = new Map<string, unknown>();
  const walk = (node: unknown, at: string) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${at}[${index}]`));
    } else if (node && typeof node === 'object') {
      for (const [key, item] of Object.entries(node))
        walk(item, `${at}.${key}`);
    } else {
      out.set(at, node);
    }
  };
  walk(value, path);
  return out;
}

/**
 * O "SETTLED" FALSO (secao 7, FIN05): nenhum texto da projecao diz que a
 * corrida pendente foi acertada, nenhum relogio de acerto ou fechamento esta
 * preenchido e nenhuma parada aparece acertada.
 */
function falseSettled(projection: unknown): string[] {
  const hits = strings(projection)
    .filter(([, value]) => value === 'SETTLED' || value.startsWith('SETTLED_'))
    .map(([path, value]) => `${path}=${value}`);
  for (const [path, value] of leaves(projection)) {
    if (/\.(closed|settled)$/.test(path) && value === true) {
      hits.push(`${path}=true`);
    }
    if (/\.(closedAt|settledAt)$/.test(path) && value !== null) {
      hits.push(`${path}=${JSON.stringify(value)}`);
    }
    if (path.endsWith('.phase') && value === 'CLOSED') hits.push(path);
  }
  return hits;
}

describe('o estado financeiro da corrida (secao 7)', () => {
  const settledRecord = (
    stops: ReceiptRevisionStop[],
    over: Partial<ReceiptRevisionRecord> = {},
  ) => ({
    partial: false,
    body: body({ stops }),
    cashSalesCents: 0,
    electronicCents: 0,
    notReceivedCents: 0,
    cashRegisterIds: [] as string[],
    ...over,
  });

  it.each([
    [
      'NOT_COLLECTED',
      { collectedAt: null, closedAt: null, settlementPendingReason: null },
      [],
    ],
    [
      'PENDING_REGISTER_CLOSED',
      {
        collectedAt: COLLECTED,
        closedAt: null,
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
      },
      [],
    ],
    [
      'PENDING_NOT_RECEIVED',
      {
        collectedAt: COLLECTED,
        closedAt: null,
        settlementPendingReason: 'STOP_NOT_RECEIVED',
      },
      [],
    ],
    [
      'PENDING_OTHER',
      {
        collectedAt: COLLECTED,
        closedAt: null,
        settlementPendingReason: 'DOOR_PAYMENT_DISPUTED',
      },
      [],
    ],
    [
      'CLOSED_BY_STOP_SETTLEMENT',
      {
        collectedAt: null,
        closedAt: SETTLED_AT,
        settlementPendingReason: null,
      },
      [
        settledRecord([
          revisionStop(A, { settled: true, paymentIds: [PAYMENT_A] }),
        ]),
      ],
    ],
    [
      'SETTLED',
      {
        collectedAt: COLLECTED,
        closedAt: SETTLED_AT,
        settlementPendingReason: null,
      },
      [
        settledRecord(
          [revisionStop(A, { settled: true, paymentIds: [PAYMENT_A] })],
          { cashSalesCents: 7_000, cashRegisterIds: [REGISTER] },
        ),
      ],
    ],
    [
      'SETTLED_NOTHING_TO_RECEIVE',
      {
        collectedAt: COLLECTED,
        closedAt: SETTLED_AT,
        settlementPendingReason: null,
      },
      [
        settledRecord([
          revisionStop(B, { settled: true }),
          revisionStop('d-c', { kind: 'CANCELLED', settled: false }),
        ]),
      ],
    ],
  ] as const)('%s', (expected, runHead, revisions) => {
    expect(financialStateOf(runHead, revisions)).toBe(expected);
  });

  it('sao exatamente os sete estados do projeto', () => {
    expect([...RUN_FINANCIAL_STATES].sort()).toEqual(
      [
        'CLOSED_BY_STOP_SETTLEMENT',
        'NOT_COLLECTED',
        'PENDING_NOT_RECEIVED',
        'PENDING_OTHER',
        'PENDING_REGISTER_CLOSED',
        'SETTLED',
        'SETTLED_NOTHING_TO_RECEIVE',
      ].sort(),
    );
  });

  it('na duvida (revisao parcial do legado, parada acertada antes) diz SETTLED, o valor antigo, e nunca "nada a receber"', () => {
    const closed = {
      collectedAt: COLLECTED,
      closedAt: SETTLED_AT,
      settlementPendingReason: null,
    };
    expect(
      financialStateOf(closed, [
        settledRecord([revisionStop(B)], { partial: true, body: null }),
      ]),
    ).toBe('SETTLED');
    expect(
      financialStateOf(closed, [
        settledRecord([revisionStop(A, { kind: 'SETTLED', settled: true })]),
      ]),
    ).toBe('SETTLED');
    expect(financialStateOf(closed, [])).toBe('SETTLED');
  });

  it('um motivo de pendencia na linha nunca vira acertada enquanto closedAt for nulo', () => {
    for (const reason of [
      'CASH_REGISTER_CLOSED',
      'STOP_NOT_RECEIVED',
      'OUTRO',
      null,
    ]) {
      const state = financialStateOf(
        {
          collectedAt: COLLECTED,
          closedAt: null,
          settlementPendingReason: reason,
        },
        [settledRecord([revisionStop(B, { settled: true })])],
      );
      expect(state.startsWith('PENDING_')).toBe(true);
    }
  });
});

describe('a custodia de uma revisao', () => {
  it('FIN04 com fundo de 30: esperado 3000 e so custodia — confirmado, fundo devolvido 3000, vendas 0', () => {
    const custody = custodyOf({
      id: R1,
      seq: 1,
      expectedCashCents: 3_000,
      countKind: 'CONFIRMED_EXPECTED',
      countedCashCents: 3_000,
      differenceCents: 0,
      countReason: null,
      cashSalesCents: 0,
      changeFundCents: 3_000,
    });
    expect(custody).toEqual({
      expectedCashCents: 3_000,
      cashSalesCents: 0,
      changeFundCents: 3_000,
      changeFundReturnedCents: 3_000,
      count: {
        kind: 'CONFIRMED_EXPECTED',
        countedCashCents: 3_000,
        differenceCents: 0,
        reason: null,
        hasReason: false,
        fromSeq: 1,
        fromReceiptId: R1,
      },
    });
  });

  it('FIN04 sem fundo: NOT_APPLICABLE, sem contado e sem fundo devolvido — nunca "contado R$ 0,00"', () => {
    const custody = custodyOf({
      id: R1,
      seq: 1,
      expectedCashCents: 0,
      countKind: 'NOT_APPLICABLE',
      countedCashCents: null,
      differenceCents: null,
      countReason: null,
      cashSalesCents: 0,
      changeFundCents: null,
    });
    expect(custody.count).toMatchObject({
      kind: 'NOT_APPLICABLE',
      countedCashCents: null,
      differenceCents: null,
    });
    expect(custody.changeFundReturnedCents).toBeNull();
  });

  it('a regra do fundo devolvido e a unica (90 contados, vendas 70, fundo 30 -> 20)', () => {
    const custody = custodyOf({
      id: R1,
      seq: 1,
      expectedCashCents: 10_000,
      countKind: 'COUNTED',
      countedCashCents: 9_000,
      differenceCents: -1_000,
      countReason: REASON,
      cashSalesCents: 7_000,
      changeFundCents: 3_000,
    });
    expect(custody.changeFundReturnedCents).toBe(2_000);
    expect(custody.count).toMatchObject({ reason: REASON, hasReason: true });
  });
});

describe('o adaptador do legado (P2)', () => {
  const legacyJson = {
    schema: 1,
    receiptId: 'legacy-r2',
    previousReceiptIds: ['legacy-r1'],
    previousCollections: [
      {
        receiptId: 'legacy-r1',
        collectedAt: COLLECTED.toISOString(),
        collectedBy: OPERATOR,
        expectedCashCents: 10_000,
        receivedCashCents: 9_000,
        differenceCents: -1_000,
        note: REASON,
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
      },
    ],
    runId: RUN_ID,
    collectedAt: COLLECTED.toISOString(),
    collectedBy: OPERATOR,
    returnedAt: COLLECTED.toISOString(),
    settlement: 'SETTLED',
    settlementPendingReason: null,
    summaryVersion: 'v'.repeat(64),
    expectedCashCents: 10_000,
    receivedCashCents: 9_000,
    differenceCents: -1_000,
    note: REASON,
    cashSalesCents: 7_000,
    changeFundCents: 3_000,
    prepaidCents: 5_000,
    alreadySettledCents: 0,
    electronic: [],
    notReceived: [],
    stops: [
      {
        deliveryId: A,
        code: '#D-1042',
        kind: 'CASH',
        remainingCents: 7_000,
        parts: [
          {
            method: 'CASH',
            amountCents: 7_000,
            tenderedCents: 10_000,
            changeCents: 3_000,
          },
        ],
        declared: false,
        declaredTenderedCents: null,
        settled: true,
        paymentStatus: 'PAID_AT_DOOR',
        receivedCents: 7_000,
        changeCents: 3_000,
        paymentId: PAYMENT_A,
      },
    ],
    closed: true,
    legacyMaterialized: false,
  };

  it('os recolhimentos anteriores viram revisoes parciais; o JSON e a ultima, inteira', () => {
    const records = legacyRevisionsFromSummary(legacyJson, {
      closedAt: SETTLED_AT,
    });
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({
      id: 'legacy-r1',
      seq: null,
      kind: 'COLLECT',
      supersedesId: null,
      actorId: OPERATOR,
      at: COLLECTED.toISOString(),
      settlement: 'PENDING',
      settlementPendingReason: 'CASH_REGISTER_CLOSED',
      expectedCashCents: 10_000,
      countKind: 'COUNTED',
      countedCashCents: 9_000,
      differenceCents: -1_000,
      countReason: REASON,
      // O v1 so guardou o cabecalho: o resto e nulo, nao zero.
      cashSalesCents: null,
      prepaidCents: null,
      electronicCents: null,
      body: null,
      partial: true,
      legacy: true,
    });
    expect(records[1]).toMatchObject({
      id: 'legacy-r2',
      kind: 'SETTLEMENT',
      supersedesId: 'legacy-r1',
      // A hora do meio o v1 nao diz; a do acerto que fechou e closedAt.
      at: SETTLED_AT.toISOString(),
      actorId: null,
      settlement: 'SETTLED',
      countKind: 'CARRIED',
      countedCashCents: 9_000,
      cashSalesCents: 7_000,
      changeFundCents: 3_000,
      prepaidCents: 5_000,
      partial: false,
      legacy: true,
    });
    expect(records[1].body?.stops).toEqual([
      expect.objectContaining({
        deliveryId: A,
        paymentIds: [PAYMENT_A],
        settled: true,
      }),
    ]);
  });

  it('nada em especie no v1 (0 esperado, 0 recebido) e NOT_APPLICABLE, sem contado', () => {
    const [record] = legacyRevisionsFromSummary({
      ...legacyJson,
      previousCollections: [],
      expectedCashCents: 0,
      receivedCashCents: 0,
      differenceCents: 0,
      note: null,
      cashSalesCents: 0,
      changeFundCents: 0,
    });
    expect(record).toMatchObject({
      kind: 'COLLECT',
      countKind: 'NOT_APPLICABLE',
      countedCashCents: null,
      differenceCents: null,
      at: COLLECTED.toISOString(),
      actorId: OPERATOR,
    });
  });

  it('JSON fora do schema 1 nao vira revisao', () => {
    expect(legacyRevisionsFromSummary(null)).toEqual([]);
    expect(legacyRevisionsFromSummary({ schema: 2 })).toEqual([]);
    expect(
      legacyRevisionsFromSummary({ ...legacyJson, receivedCashCents: 'x' }),
    ).toEqual([]);
  });

  it('a primeira revisao da tabela que sucede um recibo v1 recebe o legado ATE ele, e so ele', () => {
    const stopSettlement = row({
      id: 'table-1',
      kind: 'STOP_SETTLEMENT',
      commandId: 'journal-1',
      settlement: 'SETTLED',
      settlementPendingReason: null,
      countKind: 'CARRIED',
      body: body({ supersedesLegacyReceiptId: 'legacy-r2' }),
    });
    const merged = receiptRevisionsOf({
      rows: [stopSettlement],
      legacySummary: legacyJson,
      collectedAt: COLLECTED,
      closedAt: SETTLED_AT,
    });
    expect(merged.map((record) => [record.id, record.legacy])).toEqual([
      ['legacy-r1', true],
      ['legacy-r2', true],
      ['table-1', false],
    ]);

    // O recolhimento depois da tabela reescreve o espelho v1: a cabeca do
    // JSON passa a ser a propria revisao, e o legado vai so ate o que ela
    // sucede.
    const rewritten = {
      ...legacyJson,
      receiptId: 'table-1',
      previousReceiptIds: ['legacy-r1', 'legacy-r2'],
      previousCollections: [
        ...legacyJson.previousCollections,
        { ...legacyJson.previousCollections[0], receiptId: 'legacy-r2' },
      ],
    };
    const afterCollect = receiptRevisionsOf({
      rows: [
        row({
          id: 'table-1',
          kind: 'SETTLEMENT',
          settlement: 'SETTLED',
          settlementPendingReason: null,
          body: body({ supersedesLegacyReceiptId: 'legacy-r2' }),
        }),
      ],
      legacySummary: rewritten,
      collectedAt: COLLECTED,
      closedAt: SETTLED_AT,
    });
    expect(afterCollect.map((record) => record.id)).toEqual([
      'legacy-r1',
      'legacy-r2',
      'table-1',
    ]);
    expect(afterCollect[1].partial).toBe(true);
  });

  it('a corrida recolhida antes da tabela e lida inteira pelo adaptador (legacy: true, revisoes parciais)', () => {
    const projection = buildRunReceiptProjection({
      head: head({
        returnedAt: COLLECTED,
        collectedAt: COLLECTED,
        collectedBy: OPERATOR,
        collectionReceiptId: 'legacy-r2',
        collectionSummary: legacyJson,
        closedAt: SETTLED_AT,
      }),
      stops: [stop(A, { settledAt: SETTLED_AT, returnedAt: COLLECTED })],
      revisionRows: [],
      names: NAMES,
      pay: { config: FIXED_600, deliveryConfig: null },
    });
    expect(projection.legacy).toBe(true);
    expect(projection.revisions.map((r) => [r.receiptId, r.partial])).toEqual([
      ['legacy-r1', true],
      ['legacy-r2', false],
    ]);
    expect(projection.current).toMatchObject({
      source: 'REVISION',
      receiptId: 'legacy-r2',
      seq: null,
      ledgerRefs: { paymentIds: [PAYMENT_A] },
    });
    // O contado do acerto vem da primeira contagem (a parcial).
    expect(projection.current.custody.count).toMatchObject({
      kind: 'CARRIED',
      countedCashCents: 9_000,
      fromReceiptId: 'legacy-r1',
      fromSeq: null,
    });
    expect(projection.state.financial).toBe('SETTLED');
  });
});

describe('a projecao', () => {
  it('FIN05: a corrida recolhida com o caixa fechado e PENDING_REGISTER_CLOSED e NADA na projecao diz SETTLED', () => {
    const projection = pendingProjection();
    expect(projection.state).toEqual({
      financial: 'PENDING_REGISTER_CLOSED',
      settlement: 'PENDING',
      pendingReason: 'CASH_REGISTER_CLOSED',
    });
    expect(projection.run.phase).toBe('AT_STORE');
    expect(projection.times).toMatchObject({
      collectedAt: COLLECTED.toISOString(),
      returnedAt: COLLECTED.toISOString(),
      returnSource: 'COLLECT',
      settledAt: null,
      closedAt: null,
    });
    expect(projection.revisions.map((r) => r.settlement)).toEqual(['PENDING']);
    expect(falseSettled(projection)).toEqual([]);
    // O detector nao e vazio: a mesma corrida DEPOIS do acerto e pega nele.
    expect(falseSettled(settledProjection())).toEqual(
      expect.arrayContaining([
        '$.state.financial=SETTLED',
        '$.state.settlement=SETTLED',
        '$.revisions[1].settlement=SETTLED',
        `$.times.closedAt=${JSON.stringify(SETTLED_AT.toISOString())}`,
        '$.current.stops[0].settled=true',
      ]),
    );
    // Os campos v1 tambem dizem PENDENTE.
    expect(
      falseSettled(
        receiptV1FieldsOf(
          {
            ...head({
              collectedAt: COLLECTED,
              collectedBy: OPERATOR,
              collectionReceiptId: R1,
              settlementPendingReason: 'CASH_REGISTER_CLOSED',
            }),
            collectionSummary: {
              schema: 1,
              receiptId: R1,
              settlement: 'PENDING',
              closed: false,
            },
          },
          R1,
        ),
      ),
    ).toEqual([]);
  });

  it('a projecao traz nomes (nunca o id no lugar do nome), os quatro relogios e a contagem com motivo', () => {
    const projection = pendingProjection();
    expect(projection.run).toEqual({
      id: RUN_ID,
      code: '4FAA11',
      courier: { id: 'courier-1', name: 'Joao da moto' },
      dispatchedAt: DISPATCHED.toISOString(),
      dispatchedBy: { kind: 'USER', id: DISPATCHER, name: 'Despachante Bia' },
      phase: 'AT_STORE',
      stopCount: 2,
      version: 2,
    });
    expect(projection.times.collectedBy).toEqual({
      kind: 'USER',
      id: OPERATOR,
      name: OPERATOR_NAME,
    });
    expect(projection.current).toMatchObject({
      source: 'REVISION',
      receiptId: R1,
      receiptCode: shortCodeOf(R1),
      seq: 1,
      custody: {
        expectedCashCents: 10_000,
        cashSalesCents: 7_000,
        changeFundCents: 3_000,
        changeFundReturnedCents: 2_000,
        count: {
          kind: 'COUNTED',
          countedCashCents: 9_000,
          differenceCents: -1_000,
          reason: REASON,
          hasReason: true,
          fromSeq: 1,
        },
      },
      prepaid: [
        {
          deliveryId: B,
          stopCode: '#D-1045',
          cents: 5_000,
          proof: 'BILL_ZERO_BALANCE',
        },
      ],
      unknown: [],
    });
  });

  it('o acerto (R2) mostra R1 como estava, o CARRIED apontando para R1, e as referencias do razao', () => {
    const projection = settledProjection();
    expect(projection.state.financial).toBe('SETTLED');
    expect(projection.revisions).toHaveLength(2);
    expect(projection.revisions[0]).toMatchObject({
      receiptId: R1,
      seq: 1,
      kind: 'COLLECT',
      settlement: 'PENDING',
      pendingReason: 'CASH_REGISTER_CLOSED',
      actor: { kind: 'USER', name: OPERATOR_NAME },
      custody: { count: { kind: 'COUNTED', countedCashCents: 9_000 } },
      stopsChanged: [],
    });
    expect(projection.revisions[1]).toMatchObject({
      receiptId: R2,
      seq: 2,
      kind: 'SETTLEMENT',
      supersedes: R1,
      settlement: 'SETTLED',
      custody: {
        count: {
          kind: 'CARRIED',
          countedCashCents: 9_000,
          reason: REASON,
          fromSeq: 1,
          fromReceiptId: R1,
        },
      },
      stopsChanged: [
        { deliveryId: A, stopCode: '#D-1042' },
        { deliveryId: B, stopCode: '#D-1045' },
      ],
    });
    expect(projection.current.ledgerRefs).toEqual({
      paymentIds: [PAYMENT_A],
      cashRegisterIds: [REGISTER],
      commandId: R2,
    });
    expect(projection.current.stops[0]).toMatchObject({
      deliveryId: A,
      settled: true,
      paymentIds: [PAYMENT_A],
      cashRegisterId: REGISTER,
    });
  });

  it('antes do recolhimento, current e o resumo AO VIVO do mesmo nucleo do painel', () => {
    const stops = stopsBefore();
    const runHead = head();
    const projection = buildRunReceiptProjection({
      head: runHead,
      stops,
      revisionRows: [],
      names: NAMES,
      pay: { config: FIXED_600, deliveryConfig: null },
    });
    const panel = buildDeliveryRunDto(runHead, stops).collect;
    expect(projection.state.financial).toBe('NOT_COLLECTED');
    expect(projection.current.source).toBe('LIVE');
    expect(projection.current.custody).toEqual({
      expectedCashCents: panel.expectedCashCents,
      cashSalesCents: panel.cashSalesCents,
      changeFundCents: 3_000,
      changeFundReturnedCents: null,
      count: null,
    });
    expect(projection.current.custody.expectedCashCents).toBe(10_000);
    expect(projection.current.electronic).toEqual([]);
    expect(projection.current.prepaid).toEqual([
      expect.objectContaining({ deliveryId: B, cents: 5_000 }),
    ]);
  });

  it('a forma eletronica diz de onde veio: declarada pelo entregador, resolvida pelo operador, intencao do pedido', () => {
    const pix = {
      method: 'PIX_EXTERNAL' as const,
      amountCents: 5_000,
      tenderedCents: 5_000,
      changeCents: 0,
    };
    const projection = buildRunReceiptProjection({
      head: head({
        returnedAt: COLLECTED,
        collectedAt: COLLECTED,
        collectedBy: OPERATOR,
        collectionReceiptId: R1,
        closedAt: COLLECTED,
      }),
      stops: [
        stop(A, { courierDeclaredPaymentMethod: 'DEBIT_MACHINE' }),
        stop(B, {
          ticket: { paymentIntent: 'PIX_ON_DELIVERY', cashTenderedCents: null },
        }),
        stop('d-c', { ticket: null, code: '#D-1050' }),
      ],
      revisionRows: [
        row({
          settlement: 'SETTLED',
          settlementPendingReason: null,
          countKind: 'CONFIRMED_EXPECTED',
          countedCashCents: 3_000,
          differenceCents: 0,
          countReason: null,
          expectedCashCents: 3_000,
          cashSalesCents: 0,
          electronicCents: 17_000,
          body: body({
            electronic: [
              {
                deliveryId: A,
                method: 'DEBIT_MACHINE',
                cents: 7_000,
                declared: true,
              },
              {
                deliveryId: B,
                method: 'PIX_EXTERNAL',
                cents: 5_000,
                declared: false,
              },
              {
                deliveryId: 'd-c',
                method: 'CREDIT_MACHINE',
                cents: 5_000,
                declared: true,
              },
            ],
            stops: [
              revisionStop(A, { kind: 'ELECTRONIC', settled: true }),
              revisionStop(B, {
                kind: 'ELECTRONIC',
                parts: [pix],
                settled: true,
              }),
              revisionStop('d-c', {
                code: '#D-1050',
                kind: 'ELECTRONIC',
                settled: true,
              }),
            ],
          }),
        }),
      ],
      names: NAMES,
      pay: { config: FIXED_600, deliveryConfig: null },
    });
    expect(
      projection.current.electronic.map((entry) => [
        entry.stopCode,
        entry.source,
      ]),
    ).toEqual([
      ['#D-1042', 'COURIER_DECLARED'],
      ['#D-1045', 'ORDER_INTENT'],
      ['#D-1050', 'OPERATOR_RESOLVED'],
    ]);
  });

  it('os ids a nomear sao so de usuario, num lote, sem entregador nem processo', () => {
    expect(
      receiptUserIdsOf(
        {
          dispatchedBy: DISPATCHER,
          returnedBy: 'courier:courier-1',
          collectedBy: OPERATOR,
        },
        [
          { actorId: OPERATOR },
          { actorId: 'system:repair-job' },
          { actorId: null },
        ],
      ),
    ).toEqual([OPERATOR, DISPATCHER].sort());
  });

  it('a linha do historico traz os MESMOS numeros de current e o mesmo estado, sem paradas', () => {
    const projection = settledProjection();
    const item = runHistoryItemOf({
      run: {
        id: RUN_ID,
        courier: { id: 'courier-1', name: 'Joao da moto' },
        dispatchedAt: DISPATCHED,
        returnedAt: COLLECTED,
        collectedAt: COLLECTED,
        closedAt: SETTLED_AT,
        settlementPendingReason: null,
        collectionSummary: null,
      },
      revisionRows: [
        row(),
        row({
          id: R2,
          seq: 2,
          kind: 'SETTLEMENT',
          settlement: 'SETTLED',
          settlementPendingReason: null,
          countKind: 'CARRIED',
          cashRegisterIds: [REGISTER],
        }),
      ],
      stopCount: 2,
    });
    expect(item).toEqual({
      runId: RUN_ID,
      code: projection.run.code,
      courier: projection.run.courier,
      dispatchedAt: projection.run.dispatchedAt,
      returnedAt: projection.times.returnedAt,
      collectedAt: projection.times.collectedAt,
      closedAt: projection.times.closedAt,
      stopCount: projection.run.stopCount,
      financialState: projection.state.financial,
      pendingReason: projection.state.pendingReason,
      expectedCashCents: projection.current.custody.expectedCashCents,
      countedCashCents: projection.current.custody.count?.countedCashCents,
      differenceCents: projection.current.custody.count?.differenceCents,
      revisionCount: projection.revisions.length,
      latestReceiptId: projection.current.receiptId,
      legacy: false,
    });
    expect(JSON.stringify(item)).not.toContain('#D-');
  });
});

describe('FIN07: custodia e remuneracao sao irmas', () => {
  it('falta de 10 e ganho de 12 ficam lado a lado: nenhum campo vale 2, "pago" nao e rastreado', () => {
    const projection = pendingProjection();
    expect(projection.current.custody.count?.differenceCents).toBe(-1_000);
    expect(projection.remuneration).toEqual({
      state: 'CALCULATED',
      cents: 1_200,
      calculatedCents: null,
      model: 'FIXED_PER_DELIVERY',
      perStop: [
        { deliveryId: A, stopCode: '#D-1042', cents: 600, reasonCode: null },
        { deliveryId: B, stopCode: '#D-1045', cents: 600, reasonCode: null },
      ],
      reasons: [],
      paid: 'NOT_TRACKED',
    });
    // Nenhum numero da projecao e a compensacao de um pelo outro.
    const numbers = [...leaves(projection).values()].filter(
      (value): value is number => typeof value === 'number',
    );
    expect(numbers).not.toContain(200);
    expect(numbers).not.toContain(-200);
    // E nenhuma chave combina os dois blocos.
    expect(Object.keys(projection).sort()).toEqual(
      [
        'current',
        'legacy',
        'remuneration',
        'revisions',
        'run',
        'schema',
        'scope',
        'state',
        'times',
      ].sort(),
    );
  });

  it('UNSET da UNAVAILABLE com o motivo, e a custodia nao muda uma virgula', () => {
    const fixed = pendingProjection(FIXED_600);
    const unset = pendingProjection(UNSET);
    expect(unset.remuneration).toMatchObject({
      state: 'UNAVAILABLE',
      cents: null,
      model: 'UNSET',
      reasons: [{ code: 'PAY_MODEL_UNSET', zone: null }],
      paid: 'NOT_TRACKED',
    });
    expect(unset.current).toEqual(fixed.current);
    expect(unset.revisions).toEqual(fixed.revisions);
    expect(unset.state).toEqual(fixed.state);
  });

  it('antes da volta a remuneracao e ESTIMADA; toda parada cancelada nao tem remuneracao a mostrar', () => {
    const estimated = buildRunReceiptProjection({
      head: head(),
      stops: stopsBefore(),
      revisionRows: [],
      names: NAMES,
      pay: { config: FIXED_600, deliveryConfig: null },
    });
    expect(estimated.remuneration).toMatchObject({
      state: 'ESTIMATED',
      cents: 1_200,
    });
    const cancelled = buildRunReceiptProjection({
      head: head(),
      stops: stopsBefore().map((item) => ({
        ...item,
        status: 'CANCELLED' as const,
      })),
      revisionRows: [],
      names: NAMES,
      pay: { config: FIXED_600, deliveryConfig: null },
    });
    expect(cancelled.remuneration).toMatchObject({
      state: 'NOT_APPLICABLE',
      cents: null,
      perStop: [
        { deliveryId: A, cents: null, reasonCode: 'NOT_DELIVERED' },
        { deliveryId: B, cents: null, reasonCode: 'NOT_DELIVERED' },
      ],
    });
  });
});

describe('a visao do entregador (P4)', () => {
  const staff = settledProjection();
  const courier = toCourierView(staff);
  const serialized = JSON.stringify(courier);

  it('omite quem operou, o texto do motivo e as referencias do razao', () => {
    for (const forbidden of [
      OPERATOR,
      OPERATOR_NAME,
      DISPATCHER,
      'Despachante Bia',
      REASON,
      PAYMENT_A,
      REGISTER,
      'Joao da moto',
    ]) {
      expect({ forbidden, found: serialized.includes(forbidden) }).toEqual({
        forbidden,
        found: false,
      });
    }
    expect(courier.times.collectedBy).toEqual({ kind: 'USER' });
    expect(courier.revisions[0].actor).toEqual({ kind: 'USER' });
    expect(courier.current.custody.count).toMatchObject({ hasReason: true });
    expect(courier.current.custody.count).not.toHaveProperty('reason');
    expect(courier.current).not.toHaveProperty('ledgerRefs');
    expect(courier.run).not.toHaveProperty('courier');
    expect(courier.scope).toBe('COURIER');
  });

  it('todo numero que o entregador ve e IDENTICO ao da equipe, no mesmo lugar', () => {
    const staffLeaves = leaves(staff);
    const courierLeaves = leaves(courier);
    const shared = [...courierLeaves.entries()].filter(
      ([path]) => path !== '$.scope',
    );
    expect(shared.length).toBeGreaterThan(40);
    const different = shared.filter(
      ([path, value]) =>
        !staffLeaves.has(path) || staffLeaves.get(path) !== value,
    );
    // O tipo do ator fica no mesmo caminho; o id e o nome saem.
    expect(different).toEqual([]);
    const numeric = shared.filter(([, value]) => typeof value === 'number');
    expect(numeric.length).toBeGreaterThan(15);
  });

  it('e so COPIA: mudar a projecao depois nao muda a visao ja montada, e vice-versa', () => {
    const copy = toCourierView(staff);
    copy.current.custody.expectedCashCents = 1;
    expect(staff.current.custody.expectedCashCents).toBe(10_000);
  });
});

describe('a fronteira de importacao (FIN07)', () => {
  const read = (file: string) => readFileSync(join(__dirname, file), 'utf8');
  const importsOf = (file: string) => {
    const source = ts.createSourceFile(
      file,
      read(file),
      ts.ScriptTarget.Latest,
      true,
    );
    return source.statements
      .filter(ts.isImportDeclaration)
      .map((statement) => (statement.moduleSpecifier as ts.StringLiteral).text);
  };

  it('a custodia (delivery-run-receipt.ts) nao importa courier-pay nem a remuneracao', () => {
    const imports = importsOf('delivery-run-receipt.ts');
    expect(imports).not.toContain('./courier-pay');
    expect(imports).not.toContain('./delivery-run-remuneration');
    expect(imports).not.toContain('./delivery-run-receipt-projection');
  });

  it('a remuneracao nao importa a custodia e nao nomeia contagem, diferenca ou esperado', () => {
    const imports = importsOf('delivery-run-remuneration.ts');
    expect(imports).not.toContain('./delivery-run-receipt');
    const code = read('delivery-run-remuneration.ts');
    for (const name of [
      'differenceCents',
      'countedCashCents',
      'expectedCashCents',
      'custody',
    ]) {
      expect({ name, found: code.includes(name) }).toEqual({
        name,
        found: false,
      });
    }
  });

  it('a projecao nao faz conta nenhuma: nenhum operador aritmetico no arquivo', () => {
    const file = 'delivery-run-receipt-projection.ts';
    const source = ts.createSourceFile(
      file,
      read(file),
      ts.ScriptTarget.Latest,
      true,
    );
    const arithmetic = new Set([
      ts.SyntaxKind.PlusToken,
      ts.SyntaxKind.MinusToken,
      ts.SyntaxKind.AsteriskToken,
      ts.SyntaxKind.SlashToken,
      ts.SyntaxKind.PlusEqualsToken,
      ts.SyntaxKind.MinusEqualsToken,
    ]);
    const found: string[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isBinaryExpression(node) &&
        arithmetic.has(node.operatorToken.kind)
      ) {
        found.push(node.getText(source));
      }
      if (
        ts.isPrefixUnaryExpression(node) &&
        node.operator === ts.SyntaxKind.MinusToken &&
        !ts.isNumericLiteral(node.operand)
      ) {
        found.push(node.getText(source));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(found).toEqual([]);
  });
});
