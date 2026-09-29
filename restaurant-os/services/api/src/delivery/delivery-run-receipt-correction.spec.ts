import {
  countCorrectionRefusal,
  countCorrectionResultFromRevision,
  countCorrectionRevision,
  countOriginsOf,
  headFromLegacySummary,
  readRevisionBody,
  receiptDeclarationRefOf,
  stopClosureRevision,
  stopSettlementRevision,
  type ClosureStopInput,
  type ReceiptHead,
  type ReceiptRevisionBody,
  type ReceiptRevisionStop,
} from './delivery-run-receipt';
import type { RunStopDeclarationInput } from './delivery-run-collect-plan';

/**
 * A CORRECAO DA CONTAGEM (Entregas V3 6.5, FIN03) e A DECLARACAO DA PORTA NO
 * RECIBO — modulo puro, sem banco.
 *
 * A correcao e um fato NOVO: uma revisao `COUNT_CORRECTION` que copia a
 * composicao da cabeca, troca so a contagem (`CORRECTED`) e mede a diferenca
 * contra o esperado DA CABECA. Nada de pagamento, conta, parada ou caixa: a
 * revisao descreve, nao move. O que so o Postgres prova (so de acrescimo,
 * trava da corrida, corrida concorrente com o "Acertar agora") esta em
 * `delivery-run-receipt-correction.integration.spec.ts`.
 */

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
    declared: true,
    declaredTenderedCents: 10_000,
    settled: false,
    paymentStatus: 'PENDING',
    receivedCents: null,
    changeCents: 0,
    paymentIds: [],
    cashRegisterId: null,
    declaration: { id: 'decl-a', revision: 1 },
    ...overrides,
  };
}

function body(
  overrides: Partial<ReceiptRevisionBody> = {},
): ReceiptRevisionBody {
  return {
    schema: 2,
    collectedAt: '2026-09-28T12:41:00.000Z',
    returnedAt: '2026-09-28T12:40:00.000Z',
    summaryVersion: 'sv-1',
    alreadySettledCents: 0,
    electronic: [
      {
        deliveryId: 'd-b',
        method: 'PIX_EXTERNAL',
        cents: 3_500,
        declared: true,
      },
    ],
    notReceived: [{ deliveryId: 'd-c', remainingCents: 2_000 }],
    stops: [stop()],
    stopsChanged: ['d-a'],
    resolvedPendingReason: 'CASH_REGISTER_CLOSED',
    closedByStopId: 'd-a',
    legacyMaterialized: true,
    supersedesLegacyReceiptId: null,
    ...overrides,
  };
}

/** R1: caixa fechado, 90 contados contra 100, com motivo. */
const cabeca: ReceiptHead = {
  id: 'r1',
  expectedCashCents: 10_000,
  countKind: 'COUNTED',
  countedCashCents: 9_000,
  differenceCents: -1_000,
  countReason: 'Faltou uma nota de 10',
  cashSalesCents: 7_000,
  changeFundCents: 3_000,
  prepaidCents: 5_000,
  electronicCents: 3_500,
  body: body(),
};

describe('COUNT_CORRECTION: a correcao e uma revisao nova, so da contagem', () => {
  it('copia a composicao da cabeca e troca so a contagem, medida contra o esperado DELA', () => {
    const revisao = countCorrectionRevision({
      head: cabeca,
      countedCashCents: 9_500,
      reason: '  Nota de 5 achada na mochila  ',
      settlement: 'PENDING',
      settlementPendingReason: 'CASH_REGISTER_CLOSED',
    });
    expect(revisao).toEqual({
      settlement: 'PENDING',
      settlementPendingReason: 'CASH_REGISTER_CLOSED',
      expectedCashCents: 10_000,
      countKind: 'CORRECTED',
      countedCashCents: 9_500,
      // Contado menos o esperado DA CABECA: registrada, nunca ajustada.
      differenceCents: -500,
      countReason: 'Nota de 5 achada na mochila',
      cashSalesCents: 7_000,
      changeFundCents: 3_000,
      prepaidCents: 5_000,
      electronicCents: 3_500,
      notReceivedCents: 2_000,
      // Nenhum pagamento descrito aqui: nenhum caixa.
      cashRegisterIds: [],
      body: {
        ...cabeca.body,
        // Nenhuma parada mudou, e a correcao nao encerra pendencia nenhuma.
        stopsChanged: [],
        resolvedPendingReason: null,
        closedByStopId: null,
        legacyMaterialized: false,
        supersedesLegacyReceiptId: null,
      },
    });
  });

  it('nao toca a cabeca (so de acrescimo tambem em memoria)', () => {
    const antes = structuredClone(cabeca);
    const revisao = countCorrectionRevision({
      head: cabeca,
      countedCashCents: 12_000,
      reason: 'Recontado',
      settlement: 'SETTLED',
      settlementPendingReason: null,
    });
    expect(cabeca).toEqual(antes);
    expect(revisao.differenceCents).toBe(2_000);
    expect(revisao.body.stops[0]).not.toBe(cabeca.body.stops[0]);
    expect(revisao.body.stops[0].parts[0]).not.toBe(
      cabeca.body.stops[0].parts[0],
    );
  });

  it('a cabeca v1 (legado, sem linha) e sucedida pelo id do recibo v1', () => {
    const legado = headFromLegacySummary({
      schema: 1,
      receiptId: 'recibo-v1',
      expectedCashCents: 10_000,
      receivedCashCents: 9_000,
      differenceCents: -1_000,
      note: 'faltou',
      cashSalesCents: 7_000,
      changeFundCents: 3_000,
      prepaidCents: 0,
      stops: [],
    });
    expect(legado).not.toBeNull();
    const revisao = countCorrectionRevision({
      head: legado!,
      countedCashCents: 10_000,
      reason: 'A nota estava no bolso',
      settlement: 'SETTLED',
      settlementPendingReason: null,
    });
    expect(revisao.body.supersedesLegacyReceiptId).toBe('recibo-v1');
    expect(revisao).toMatchObject({
      countKind: 'CORRECTED',
      countedCashCents: 10_000,
      differenceCents: 0,
    });
  });

  it('cabeca sem esperado nao vira correcao (a CHECK do banco recusaria)', () => {
    expect(() =>
      countCorrectionRevision({
        head: { ...cabeca, expectedCashCents: null },
        countedCashCents: 1,
        reason: 'x y z',
        settlement: 'SETTLED',
        settlementPendingReason: null,
      }),
    ).toThrow();
  });
});

describe('quando a correcao e recusada (409, antes de qualquer escrita)', () => {
  const base = {
    head: cabeca,
    headReceiptId: 'r1',
    baseReceiptId: 'r1',
    countedCashCents: 9_500,
  };

  it('a revisao que o operador viu nao e mais a cabeca', () => {
    expect(countCorrectionRefusal({ ...base, baseReceiptId: 'r0' })).toBe(
      'DELIVERY_RUN_RECEIPT_REVISION_CONFLICT',
    );
  });

  it('sem contagem registrada nao ha o que corrigir', () => {
    expect(
      countCorrectionRefusal({ ...base, head: null, headReceiptId: null }),
    ).toBe('DELIVERY_RUN_NOT_COLLECTED');
    for (const countKind of ['NONE', 'NOT_APPLICABLE'] as const) {
      expect(
        countCorrectionRefusal({
          ...base,
          head: {
            ...cabeca,
            countKind,
            countedCashCents: null,
            differenceCents: null,
          },
        }),
      ).toBe('DELIVERY_RUN_NOT_COLLECTED');
    }
  });

  it('o mesmo valor da contagem atual nao e correcao', () => {
    expect(countCorrectionRefusal({ ...base, countedCashCents: 9_000 })).toBe(
      'DELIVERY_RUN_COUNT_NO_CHANGE',
    );
  });

  it('valor novo sobre a cabeca vista passa; a contagem mantida (CARRIED) tambem se corrige', () => {
    expect(countCorrectionRefusal(base)).toBeNull();
    expect(
      countCorrectionRefusal({
        ...base,
        head: { ...cabeca, countKind: 'CARRIED' },
      }),
    ).toBeNull();
  });
});

describe('a resposta da correcao, reconstruida da revisao dela (resposta perdida)', () => {
  const linha = {
    id: 'cmd-corr',
    runId: 'run-1',
    seq: 3,
    kind: 'COUNT_CORRECTION',
    supersedesId: 'r2',
    expectedCashCents: 10_000,
    countedCashCents: 9_500,
    differenceCents: -500,
  };

  it('devolve os numeros da revisao do proprio gesto', () => {
    expect(countCorrectionResultFromRevision(linha)).toEqual({
      ok: true,
      runId: 'run-1',
      receiptId: 'cmd-corr',
      seq: 3,
      supersedesId: 'r2',
      expectedCashCents: 10_000,
      countedCashCents: 9_500,
      differenceCents: -500,
    });
  });

  it('linha de outro tipo, ou sem contagem, nao e resposta de correcao', () => {
    expect(
      countCorrectionResultFromRevision({ ...linha, kind: 'SETTLEMENT' }),
    ).toBeNull();
    expect(
      countCorrectionResultFromRevision({ ...linha, countedCashCents: null }),
    ).toBeNull();
  });
});

describe('de onde vem o contado depois de uma correcao', () => {
  it('a correcao conta de novo; o acerto seguinte mantem o corrigido', () => {
    expect(
      countOriginsOf([
        { id: 'r1', seq: 1, countKind: 'COUNTED' },
        { id: 'r2', seq: 2, countKind: 'CORRECTED' },
        { id: 'r3', seq: 3, countKind: 'CARRIED' },
      ]),
    ).toEqual([
      { seq: 1, receiptId: 'r1' },
      { seq: 2, receiptId: 'r2' },
      { seq: 2, receiptId: 'r2' },
    ]);
  });
});

// ---------------------------------------------------------------------------
// A DECLARACAO DA PORTA NO RECIBO (Entregas V3 4.x -> 6): a identidade da
// revisao da declaracao da tentativa atual, lida pelo MESMO caminho do
// Recolher (`runStopDeclarationOf`), e nao mais `declaration: null`.
// ---------------------------------------------------------------------------

function row(overrides: Partial<ClosureStopInput> = {}): ClosureStopInput {
  return {
    deliveryId: 'd-a',
    code: '#D-A',
    status: 'DELIVERED',
    settledAt: new Date('2026-09-28T13:00:00.000Z'),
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
    declaration: { id: 'decl-a2', revision: 2 },
    ...overrides,
  };
}

describe('a declaracao da porta entra no recibo, por id e revisao', () => {
  it('so a identidade: id e revisao, e nada da declaracao inteira', () => {
    const lida: RunStopDeclarationInput = {
      id: 'decl-1',
      revision: 2,
      outcome: 'RECEIVED',
      reasonCode: null,
      parts: [],
      receivedCents: 1,
      cashAmountCents: 1,
      cashTenderedCents: null,
      changeCents: 0,
    };
    expect(receiptDeclarationRefOf(lida)).toEqual({
      id: 'decl-1',
      revision: 2,
    });
    expect(receiptDeclarationRefOf(null)).toBeNull();
    expect(receiptDeclarationRefOf(undefined)).toBeNull();
  });

  it('STOP_CLOSURE leva a declaracao de cada parada relida', () => {
    const revisao = stopClosureRevision({
      stops: [
        row(),
        row({ deliveryId: 'd-b', code: '#D-B', declaration: null }),
      ],
      settledStop: null,
      changeFundCents: null,
      returnedAt: null,
      resolvedPendingReason: null,
    });
    expect(revisao.body.stops.map((s) => s.declaration)).toEqual([
      { id: 'decl-a2', revision: 2 },
      null,
    ]);
  });

  it('STOP_SETTLEMENT: a parada acertada agora leva a declaracao relida; as outras ficam como estavam', () => {
    const revisao = stopSettlementRevision({
      head: {
        ...cabeca,
        body: body({
          stops: [
            stop({ declaration: null }),
            stop({
              deliveryId: 'd-z',
              code: '#D-Z',
              settled: true,
              declaration: { id: 'decl-z', revision: 1 },
            }),
          ],
        }),
      },
      stops: [
        row(),
        row({ deliveryId: 'd-z', code: '#D-Z', declaration: null }),
      ],
      settledStop: null,
      returnedAt: null,
      resolvedPendingReason: null,
    });
    expect(revisao.body.stopsChanged).toEqual(['d-a']);
    expect(revisao.body.stops.map((s) => s.declaration)).toEqual([
      { id: 'decl-a2', revision: 2 },
      { id: 'decl-z', revision: 1 },
    ]);
  });

  it('o corpo gravado devolve a identidade; forma estranha vira nula, nunca inventada', () => {
    const lido = readRevisionBody(
      body({
        stops: [
          stop(),
          stop({ deliveryId: 'd-b', declaration: null }),
          {
            ...stop({ deliveryId: 'd-c' }),
            // Lixo que nenhum escritor grava: nao vira declaracao.
            declaration: { id: 7, revision: 'um' } as never,
          },
        ],
      }),
    );
    expect(lido?.stops.map((s) => s.declaration)).toEqual([
      { id: 'decl-a', revision: 1 },
      null,
      null,
    ]);
    // A linha anterior ao 4.x (sem a chave) le como nula.
    const semChave = { ...stop() } as Partial<ReceiptRevisionStop>;
    delete semChave.declaration;
    expect(
      readRevisionBody(body({ stops: [semChave as never] }) as never)?.stops[0]
        .declaration,
    ).toBeNull();
  });
});
