import {
  changeFundReturnedCents,
  collectCountOf,
  collectResultFromRevision,
  headFromLegacySummary,
  readRevisionBody,
  stopClosureRevision,
  stopSettlementRevision,
  type ClosureStopInput,
  type ReceiptHead,
  type ReceiptRevisionBody,
  type ReceiptRevisionStop,
} from './delivery-run-receipt';

/**
 * O RECIBO DA CORRIDA, MODULO PURO (Entregas V3 6.1). Sem banco: a contagem, o
 * fundo devolvido, a resposta reconstruida de uma revisao e a composicao do
 * fechamento pelo caminho unitario. O que so o Postgres prova (so de
 * acrescimo, CHECKs, a recuperacao depois de R2) esta em
 * `delivery-run-receipt.integration.spec.ts`.
 */

/** A regra como ela estava escrita em `DeliveryRunService.collectResponse`. */
function regraAntiga(received: number, cashSales: number, fund: number) {
  return Math.min(Math.max(received - cashSales, 0), fund);
}

describe('o fundo devolvido (D-E): movido para o modulo puro sem mudar a saida', () => {
  it('bate com a regra antiga em toda a grade de casos', () => {
    const valores = [0, 1, 999, 2_000, 3_000, 7_000, 9_000, 10_000, 12_345];
    for (const received of valores) {
      for (const cashSales of valores) {
        for (const fund of [0, 1_000, 3_000, 5_000]) {
          expect(
            changeFundReturnedCents({
              countedCashCents: received,
              cashSalesCents: cashSales,
              changeFundCents: fund,
            }),
          ).toBe(regraAntiga(received, cashSales, fund));
        }
      }
    }
  });

  it('o exemplo que fixa a regra: fundo 30, esperado 100, contado 90 → 20 de fundo', () => {
    expect(
      changeFundReturnedCents({
        countedCashCents: 9_000,
        cashSalesCents: 7_000,
        changeFundCents: 3_000,
      }),
    ).toBe(2_000);
  });
});

describe('a contagem do recolhimento (countKind)', () => {
  const base = {
    settlementOfPending: false,
    recounted: false,
    expectedCashCents: 10_000,
    receivedCashCents: 10_000,
    priorCountedCashCents: undefined,
    note: null,
  };

  it('o clique unico com esperado > 0 e CONFIRMED_EXPECTED', () => {
    expect(collectCountOf(base)).toEqual({
      countKind: 'CONFIRMED_EXPECTED',
      countedCashCents: 10_000,
      differenceCents: 0,
      countReason: null,
    });
  });

  it('o valor digitado e COUNTED, com a diferenca e o motivo', () => {
    expect(
      collectCountOf({
        ...base,
        recounted: true,
        receivedCashCents: 9_000,
        note: '  Faltou uma nota de 10  ',
      }),
    ).toEqual({
      countKind: 'COUNTED',
      countedCashCents: 9_000,
      differenceCents: -1_000,
      countReason: 'Faltou uma nota de 10',
    });
  });

  it('esperado zero sem valor digitado e NOT_APPLICABLE — nunca "Contado R$ 0,00"', () => {
    expect(
      collectCountOf({ ...base, expectedCashCents: 0, receivedCashCents: 0 }),
    ).toEqual({
      countKind: 'NOT_APPLICABLE',
      countedCashCents: null,
      differenceCents: null,
      countReason: null,
    });
  });

  it('o acerto sem contagem nova e CARRIED: o contado de antes, com o motivo de antes', () => {
    expect(
      collectCountOf({
        ...base,
        settlementOfPending: true,
        receivedCashCents: 9_000,
        priorCountedCashCents: 9_000,
        note: 'Faltou uma nota de 10',
      }),
    ).toEqual({
      countKind: 'CARRIED',
      countedCashCents: 9_000,
      differenceCents: -1_000,
      countReason: 'Faltou uma nota de 10',
    });
  });

  it('o acerto de quem nao tinha especie e continua sem especie segue NOT_APPLICABLE', () => {
    expect(
      collectCountOf({
        ...base,
        settlementOfPending: true,
        expectedCashCents: 0,
        receivedCashCents: 0,
        priorCountedCashCents: null,
      }),
    ).toMatchObject({ countKind: 'NOT_APPLICABLE', countedCashCents: null });
  });

  it('o acerto com recontagem vale como COUNTED', () => {
    expect(
      collectCountOf({
        ...base,
        settlementOfPending: true,
        recounted: true,
        receivedCashCents: 10_000,
        priorCountedCashCents: 9_000,
      }),
    ).toMatchObject({ countKind: 'COUNTED', differenceCents: 0 });
  });
});

function stop(
  overrides: Partial<ReceiptRevisionStop> = {},
): ReceiptRevisionStop {
  return {
    deliveryId: 'd-a',
    code: '#D-A',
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
    paymentIds: ['pay-a'],
    cashRegisterId: 'caixa-1',
    declaration: null,
    ...overrides,
  };
}

function body(
  overrides: Partial<ReceiptRevisionBody> = {},
): ReceiptRevisionBody {
  return {
    schema: 2,
    collectedAt: '2026-09-27T20:00:00.000Z',
    returnedAt: '2026-09-27T20:00:00.000Z',
    summaryVersion: 'v',
    alreadySettledCents: 0,
    electronic: [],
    notReceived: [],
    stops: [stop()],
    stopsChanged: ['d-a'],
    resolvedPendingReason: null,
    closedByStopId: null,
    legacyMaterialized: false,
    supersedesLegacyReceiptId: null,
    ...overrides,
  };
}

describe('a resposta do gesto reconstruida da revisao dele (B03)', () => {
  const revisao = {
    id: 'cmd-1',
    runId: 'run-1',
    kind: 'COLLECT',
    settlement: 'PENDING',
    settlementPendingReason: 'CASH_REGISTER_CLOSED',
    countedCashCents: 9_000,
    differenceCents: -1_000,
    cashSalesCents: 7_000,
    changeFundCents: 3_000,
    body: body({
      stops: [
        stop({ settled: false, paymentStatus: 'PENDING', paymentIds: [] }),
      ],
    }),
  };

  it('devolve os mesmos numeros que o recolhimento respondeu', () => {
    expect(collectResultFromRevision(revisao)).toEqual({
      ok: true,
      receiptId: 'cmd-1',
      runId: 'run-1',
      collectedAt: '2026-09-27T20:00:00.000Z',
      returnedAt: '2026-09-27T20:00:00.000Z',
      settlement: 'PENDING',
      settlementPendingReason: 'CASH_REGISTER_CLOSED',
      cashCollectedCents: 9_000,
      changeFundReturnedCents: 2_000,
      differenceCents: -1_000,
      closed: false,
      stops: [
        {
          deliveryId: 'd-a',
          settled: false,
          paymentStatus: 'PENDING',
          receivedCents: 7_000,
          changeCents: 3_000,
        },
      ],
    });
  });

  it('sem especie (NOT_APPLICABLE) responde zero, como o v1 respondia', () => {
    expect(
      collectResultFromRevision({
        ...revisao,
        settlement: 'SETTLED',
        settlementPendingReason: null,
        countedCashCents: null,
        differenceCents: null,
        cashSalesCents: 0,
        changeFundCents: null,
      }),
    ).toMatchObject({
      cashCollectedCents: 0,
      differenceCents: 0,
      changeFundReturnedCents: 0,
      closed: true,
    });
  });

  it('revisao que nao e de recolhimento, ou corpo ilegivel, cai no adaptador v1', () => {
    expect(
      collectResultFromRevision({ ...revisao, kind: 'STOP_SETTLEMENT' }),
    ).toBeNull();
    expect(
      collectResultFromRevision({ ...revisao, body: { schema: 1 } }),
    ).toBeNull();
    expect(readRevisionBody({ schema: 2, stops: [{ deliveryId: 1 }] })).toBe(
      null,
    );
  });
});

function row(overrides: Partial<ClosureStopInput> = {}): ClosureStopInput {
  return {
    deliveryId: 'd-a',
    code: '#D-A',
    status: 'DELIVERED',
    settledAt: new Date('2026-09-27T21:00:00.000Z'),
    paymentStatus: 'PAID_AT_DOOR',
    amountReceivedCents: 7_000,
    changeCents: 3_000,
    totalCents: 7_000,
    bill: { totalCents: 7_000, paidCents: 7_000 },
    payments: [
      {
        id: 'pay-a',
        method: 'CASH',
        amountCents: 7_000,
        tenderedCents: 10_000,
        changeCents: 3_000,
        cashRegisterId: 'caixa-1',
      },
    ],
    declaration: null,
    ...overrides,
  };
}

describe('STOP_CLOSURE: a corrida nunca recolhida, fechada pelas baixas', () => {
  it('compoe por categoria, sem total geral e sem contagem', () => {
    const revisao = stopClosureRevision({
      stops: [
        row(),
        row({
          deliveryId: 'd-b',
          code: '#D-B',
          amountReceivedCents: 5_000,
          changeCents: 0,
          totalCents: 5_000,
          bill: { totalCents: 5_000, paidCents: 5_000 },
          payments: [
            {
              id: 'pay-b1',
              method: 'CASH',
              amountCents: 2_000,
              tenderedCents: 2_000,
              changeCents: 0,
              cashRegisterId: 'caixa-2',
            },
            {
              id: 'pay-b2',
              method: 'PIX_EXTERNAL',
              amountCents: 3_000,
              tenderedCents: 3_000,
              changeCents: 0,
              cashRegisterId: 'caixa-2',
            },
          ],
        }),
        row({
          deliveryId: 'd-c',
          code: '#D-C',
          paymentStatus: 'PREPAID',
          amountReceivedCents: 0,
          changeCents: 0,
          totalCents: 4_000,
          bill: { totalCents: 4_000, paidCents: 4_000 },
          payments: [],
        }),
        row({
          deliveryId: 'd-x',
          code: '#D-X',
          status: 'CANCELLED',
          settledAt: null,
          payments: [],
        }),
      ],
      settledStop: null,
      changeFundCents: 3_000,
      returnedAt: new Date('2026-09-27T21:05:00.000Z'),
      resolvedPendingReason: null,
    });

    expect(revisao).toMatchObject({
      settlement: 'SETTLED',
      settlementPendingReason: null,
      countKind: 'NONE',
      countedCashCents: null,
      differenceCents: null,
      countReason: null,
      cashSalesCents: 9_000,
      expectedCashCents: 12_000,
      changeFundCents: 3_000,
      prepaidCents: 4_000,
      electronicCents: 3_000,
      notReceivedCents: 0,
      cashRegisterIds: ['caixa-1', 'caixa-2'],
    });
    expect(revisao.body.stops.map((s) => [s.deliveryId, s.kind])).toEqual([
      ['d-a', 'CASH'],
      ['d-b', 'ELECTRONIC'],
      ['d-c', 'PREPAID'],
      ['d-x', 'CANCELLED'],
    ]);
    // D-D: a parada dividida guarda as duas referencias.
    expect(revisao.body.stops[1].paymentIds).toEqual(['pay-b1', 'pay-b2']);
    expect(revisao.body.stopsChanged).toEqual(['d-a', 'd-b', 'd-c']);
  });

  it('a baixa DESTA transacao entra com as referencias dela, nao com a releitura', () => {
    const revisao = stopClosureRevision({
      stops: [row({ payments: [] })],
      settledStop: {
        deliveryId: 'd-a',
        paymentIds: ['pay-exata'],
        cashRegisterId: 'caixa-9',
        parts: [
          {
            method: 'CASH',
            amountCents: 7_000,
            tenderedCents: 7_000,
            changeCents: 0,
          },
        ],
        commandId: 'journal-1',
      },
      changeFundCents: null,
      returnedAt: null,
      resolvedPendingReason: null,
    });
    expect(revisao.body.stops[0]).toMatchObject({
      paymentIds: ['pay-exata'],
      cashRegisterId: 'caixa-9',
    });
    expect(revisao.body.closedByStopId).toBe('d-a');
    expect(revisao.expectedCashCents).toBe(7_000);
    expect(revisao.cashRegisterIds).toEqual(['caixa-9']);
  });
});

describe('STOP_SETTLEMENT: a pendencia acertada na unidade', () => {
  const cabeca: ReceiptHead = {
    id: 'r1',
    expectedCashCents: 10_000,
    countKind: 'COUNTED',
    countedCashCents: 9_000,
    differenceCents: -1_000,
    countReason: 'Faltou uma nota de 10',
    cashSalesCents: 7_000,
    changeFundCents: 3_000,
    prepaidCents: 0,
    electronicCents: 0,
    body: body({
      stops: [
        stop(),
        stop({
          deliveryId: 'd-b',
          code: '#D-B',
          kind: 'NOT_RECEIVED',
          remainingCents: 5_000,
          parts: [],
          settled: false,
          paymentStatus: 'PENDING',
          receivedCents: null,
          changeCents: 0,
          paymentIds: [],
          cashRegisterId: null,
        }),
      ],
      notReceived: [{ deliveryId: 'd-b', remainingCents: 5_000 }],
    }),
  };

  it('a contagem e a custodia sao as da cabeca; a parada acertada muda sozinha', () => {
    const revisao = stopSettlementRevision({
      head: cabeca,
      stops: [
        row(),
        row({
          deliveryId: 'd-b',
          code: '#D-B',
          amountReceivedCents: 5_000,
          changeCents: 0,
          payments: [],
        }),
      ],
      settledStop: {
        deliveryId: 'd-b',
        paymentIds: ['pay-b'],
        cashRegisterId: 'caixa-1',
        parts: [
          {
            method: 'PIX_EXTERNAL',
            amountCents: 5_000,
            tenderedCents: 5_000,
            changeCents: 0,
          },
        ],
        commandId: null,
      },
      returnedAt: null,
      resolvedPendingReason: 'STOP_NOT_RECEIVED',
    });

    expect(revisao).toMatchObject({
      settlement: 'SETTLED',
      expectedCashCents: 10_000,
      countKind: 'CARRIED',
      countedCashCents: 9_000,
      differenceCents: -1_000,
      countReason: 'Faltou uma nota de 10',
      cashSalesCents: 7_000,
      notReceivedCents: 0,
      cashRegisterIds: ['caixa-1'],
    });
    expect(revisao.body.stopsChanged).toEqual(['d-b']);
    expect(revisao.body.notReceived).toEqual([]);
    expect(revisao.body.stops[0]).toEqual(cabeca.body.stops[0]);
    expect(revisao.body.stops[1]).toMatchObject({
      kind: 'NOT_RECEIVED',
      settled: true,
      paymentIds: ['pay-b'],
      paymentStatus: 'PAID_AT_DOOR',
    });
    // A cabeca nao foi tocada (so de acrescimo tambem em memoria).
    expect(cabeca.body.stops[1].settled).toBe(false);
    expect(cabeca.body.notReceived).toHaveLength(1);
  });

  it('cabeca sem especie continua sem contagem', () => {
    const revisao = stopSettlementRevision({
      head: {
        ...cabeca,
        countKind: 'NOT_APPLICABLE',
        countedCashCents: null,
        differenceCents: null,
        countReason: null,
      },
      stops: [row()],
      settledStop: null,
      returnedAt: null,
      resolvedPendingReason: null,
    });
    expect(revisao).toMatchObject({
      countKind: 'NOT_APPLICABLE',
      countedCashCents: null,
      differenceCents: null,
    });
  });
});

describe('a corrida recolhida antes da tabela (P2): o recibo v1 lido como cabeca', () => {
  it('traz o contado, o motivo e a parada com a primeira referencia', () => {
    const cabeca = headFromLegacySummary({
      schema: 1,
      receiptId: 'cmd-v1',
      collectedAt: '2026-09-26T20:00:00.000Z',
      returnedAt: '2026-09-26T20:00:00.000Z',
      expectedCashCents: 10_000,
      receivedCashCents: 9_000,
      differenceCents: -1_000,
      note: 'Faltou uma nota de 10',
      cashSalesCents: 7_000,
      changeFundCents: 3_000,
      prepaidCents: 5_000,
      electronic: [],
      notReceived: [],
      stops: [
        {
          deliveryId: 'd-a',
          code: '#D-A',
          kind: 'CASH',
          remainingCents: 7_000,
          parts: [],
          declared: false,
          declaredTenderedCents: null,
          settled: false,
          paymentStatus: 'PENDING',
          receivedCents: null,
          changeCents: 0,
          paymentId: null,
        },
      ],
    });
    expect(cabeca).toMatchObject({
      id: null,
      countKind: 'CARRIED',
      countedCashCents: 9_000,
      differenceCents: -1_000,
      countReason: 'Faltou uma nota de 10',
      cashSalesCents: 7_000,
      changeFundCents: 3_000,
      prepaidCents: 5_000,
    });
    expect(cabeca?.body.supersedesLegacyReceiptId).toBe('cmd-v1');
    expect(cabeca?.body.stops[0]).toMatchObject({
      deliveryId: 'd-a',
      paymentIds: [],
    });
  });

  it('esperado e contado zero sem motivo e "nada em especie"; JSON fora do schema 1 nao e cabeca', () => {
    expect(
      headFromLegacySummary({
        schema: 1,
        receiptId: 'x',
        expectedCashCents: 0,
        receivedCashCents: 0,
      }),
    ).toMatchObject({ countKind: 'NOT_APPLICABLE', countedCashCents: null });
    expect(headFromLegacySummary({ schema: 2 })).toBeNull();
    expect(headFromLegacySummary(null)).toBeNull();
  });
});
