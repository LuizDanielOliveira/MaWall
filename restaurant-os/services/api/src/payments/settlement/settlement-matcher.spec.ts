import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseReleasedMoneyCsv } from './mercadopago-released-money.parser';
import {
  dayInOffset,
  expectedReleaseAt,
  matchSettlementRows,
  type SettlementChargeSnapshot,
  type SettlementRefundSnapshot,
} from './settlement-matcher';

const FIXTURE = join(
  __dirname,
  '../../../test/fixtures/providers/mercadopago/released-money-2026-09.csv',
);

const OFFSET = '-03:00';

function charge(
  overrides: Partial<SettlementChargeSnapshot> & { providerChargeId: string },
): SettlementChargeSnapshot {
  return {
    id: `charge-${overrides.providerChargeId}`,
    amountCents: 100,
    feeCents: null,
    netCents: null,
    status: 'SETTLED',
    rail: 'CARD',
    paidAt: new Date('2026-09-21T02:00:00.000Z'),
    settledAt: null,
    settlementDate: null,
    ...overrides,
  };
}

function refund(
  overrides: Partial<SettlementRefundSnapshot> & { paymentChargeId: string },
): SettlementRefundSnapshot {
  return {
    id: `refund-${overrides.paymentChargeId}`,
    amountCents: 100,
    providerRefundedCents: 100,
    status: 'SUCCEEDED',
    outcome: 'REFUNDED',
    providerConfirmedAt: new Date('2026-09-23T02:54:47.000Z'),
    ...overrides,
  };
}

const HEADER =
  'DATE;SOURCE_ID;DESCRIPTION;NET_CREDIT_AMOUNT;NET_DEBIT_AMOUNT;GROSS_AMOUNT;MP_FEE_AMOUNT;TAXES_AMOUNT;PAYMENT_METHOD;TRANSACTION_APPROVAL_DATE;BUSINESS_UNIT;SUB_UNIT;BALANCE_AMOUNT;PAYMENT_METHOD_TYPE;PURCHASE_ID';
const OPENING =
  '2026-09-01T00:00:00.000-03:00;;;0.32;0.00;0.32;0.00;0.00;;;;;0.32;;';
const CLOSING = ';;;0.32;0.00;0.32;0.00;0.00;;;;;0.00;;';

function report(lines: string[]) {
  return parseReleasedMoneyCsv(`${HEADER}\n${lines.join('\n')}\n`);
}

function paymentLine(
  sourceId: string,
  gross = '1.00',
  net = '0.96',
  fee = '-0.02',
) {
  return `2026-09-21T23:02:28.000-03:00;${sourceId};payment;${net};0.00;${gross};${fee};0.00;visa;2026-09-21T23:02:28.000-03:00;Mercado Pago;Checkouts;1.28;credit_card;`;
}

function refundLine(
  sourceId: string,
  gross = '-1.00',
  net = '0.96',
  fee = '0.02',
) {
  return `2026-09-22T23:54:47.000-03:00;${sourceId};refund;0.00;${net};${gross};${fee};0.00;visa;2026-09-22T23:54:47.000-03:00;Mercado Pago;Checkouts;0.32;credit_card;`;
}

const window = {
  windowStart: new Date('2026-09-01T03:00:00.000Z'),
  windowEnd: new Date('2026-09-26T02:59:59.999Z'),
  utcOffset: OFFSET,
};

describe('casador do relatorio de liberacoes', () => {
  it('CASO-ESPELHO da transcricao: 3 MATCHED, 3 REFUND_MATCHED, 6 RESERVE, 2 BALANCE_ROW, saldo 32 -> 32', () => {
    const parsed = parseReleasedMoneyCsv(readFileSync(FIXTURE, 'utf8'));
    const charges = [
      charge({
        providerChargeId: '180264030918',
        rail: 'CARD',
        paidAt: new Date('2026-09-22T02:02:28.000Z'),
      }),
      charge({
        providerChargeId: '180561088968',
        rail: 'CARD',
        paidAt: new Date('2026-09-23T22:15:43.000Z'),
      }),
      charge({
        providerChargeId: '180817615060',
        rail: 'PIX',
        paidAt: new Date('2026-09-25T14:32:40.000Z'),
      }),
    ];
    const refunds = charges.map((item) => refund({ paymentChargeId: item.id }));

    const { rows, summary } = matchSettlementRows(
      parsed,
      charges,
      refunds,
      window,
    );

    expect(summary.byStatus).toEqual({
      MATCHED: 3,
      UNMATCHED_NO_CHARGE: 0,
      AMOUNT_MISMATCH: 0,
      REFUND_MATCHED: 3,
      REFUND_MISMATCH: 0,
      REFUND_WITHOUT_INTENT: 0,
      RESERVE: 6,
      BALANCE_ROW: 2,
      IGNORED: 0,
    });
    expect(summary.openingBalanceCents).toBe(32);
    expect(summary.closingBalanceCents).toBe(32);
    expect(summary.balanceConsistent).toBe(true);
    expect(summary.chargesWithoutRelease).toEqual([]);
    // Taxa nula na cobranca nao vira divergencia: vira aviso, um por pagamento.
    expect(summary.warnings).toEqual([
      'FEE_UNREPORTED:180264030918',
      'FEE_UNREPORTED:180561088968',
      'FEE_UNREPORTED:180817615060',
    ]);
    // Liquido do periodo: 0,96+0,96+0,99 liberado, o mesmo devolvido, taxa liquida zero.
    expect(summary.creditsCents).toBe(291);
    expect(summary.debitsCents).toBe(291);
    expect(summary.feesCents).toBe(0);
    expect(summary.days.map((day) => day.day)).toEqual([
      '2026-09-21',
      '2026-09-22',
      '2026-09-23',
      '2026-09-25',
    ]);
    expect(summary.days[0]).toMatchObject({
      day: '2026-09-21',
      matched: 1,
      creditsCents: 96,
      feesCents: -2,
    });
    expect(summary.days[1]).toMatchObject({
      day: '2026-09-22',
      refundMatched: 1,
      reserve: 2,
      debitsCents: 96,
      feesCents: 2,
    });
    expect(summary.days[3]).toMatchObject({
      day: '2026-09-25',
      matched: 1,
      refundMatched: 1,
      reserve: 2,
      creditsCents: 99,
      debitsCents: 99,
    });

    const refundRow = rows.find((row) => row.kind === 'REFUND');
    expect(refundRow).toMatchObject({
      matchStatus: 'REFUND_MATCHED',
      paymentChargeId: 'charge-180264030918',
      refundIntentId: 'refund-charge-180264030918',
      mismatchDetail: null,
    });
    const reserveRow = rows.find((row) => row.kind === 'RESERVE');
    expect(reserveRow).toMatchObject({
      matchStatus: 'RESERVE',
      paymentChargeId: 'charge-180264030918',
    });
  });

  it('SOURCE_ID sem cobranca no escopo (inclusive de outra filial, que nem chega aqui) = UNMATCHED_NO_CHARGE', () => {
    const parsed = report([OPENING, paymentLine('999'), CLOSING]);
    const { rows, summary } = matchSettlementRows(parsed, [], [], window);
    expect(rows[1]).toMatchObject({
      matchStatus: 'UNMATCHED_NO_CHARGE',
      paymentChargeId: null,
    });
    expect(summary.byStatus.UNMATCHED_NO_CHARGE).toBe(1);
    expect(summary.days[0]).toMatchObject({ unmatchedNoCharge: 1 });
  });

  it('bruto diferente do valor da cobranca = AMOUNT_MISMATCH com GROSS:<csv>/<cobranca>', () => {
    const parsed = report([OPENING, paymentLine('1', '1.50', '1.46'), CLOSING]);
    const { rows } = matchSettlementRows(
      parsed,
      [charge({ providerChargeId: '1' })],
      [],
      window,
    );
    expect(rows[1]).toMatchObject({
      matchStatus: 'AMOUNT_MISMATCH',
      paymentChargeId: 'charge-1',
      mismatchDetail: 'GROSS:150/100',
    });
  });

  it('taxa conhecida e diferente = AMOUNT_MISMATCH com FEE; taxa nula = MATCHED com aviso', () => {
    const parsed = report([
      OPENING,
      paymentLine('1'),
      paymentLine('2'),
      CLOSING,
    ]);
    const { rows, summary } = matchSettlementRows(
      parsed,
      [
        charge({ providerChargeId: '1', feeCents: 5 }),
        charge({ providerChargeId: '2', feeCents: null }),
      ],
      [],
      window,
    );
    expect(rows[1]).toMatchObject({
      matchStatus: 'AMOUNT_MISMATCH',
      mismatchDetail: 'FEE:2/5',
    });
    expect(rows[2]).toMatchObject({
      matchStatus: 'MATCHED',
      mismatchDetail: null,
    });
    expect(summary.warnings).toEqual(['FEE_UNREPORTED:2']);
  });

  it('taxa conhecida e IGUAL a do relatorio = MATCHED sem aviso', () => {
    // Liquido coerente com a taxa (1,00 - 0,02): desde 09/10/2026 o liquido
    // tambem e conferido contra o razao quando a taxa e conhecida.
    const parsed = report([OPENING, paymentLine('1', '1.00', '0.98'), CLOSING]);
    const { rows, summary } = matchSettlementRows(
      parsed,
      [charge({ providerChargeId: '1', feeCents: 2 })],
      [],
      window,
    );
    expect(rows[1]).toMatchObject({ matchStatus: 'MATCHED' });
    expect(summary.warnings).toEqual([]);
  });

  it('provedor liberou dinheiro de cobranca que o razao nao considera paga = AMOUNT_MISMATCH STATUS:<status>', () => {
    const parsed = report([OPENING, paymentLine('1'), CLOSING]);
    const { rows } = matchSettlementRows(
      parsed,
      [charge({ providerChargeId: '1', status: 'EXPIRED' })],
      [],
      window,
    );
    expect(rows[1]).toMatchObject({
      matchStatus: 'AMOUNT_MISMATCH',
      mismatchDetail: 'STATUS:EXPIRED',
    });
  });

  it('refund sem RefundIntent = REFUND_WITHOUT_INTENT; sem cobranca = UNMATCHED_NO_CHARGE (detalhe REFUND)', () => {
    const parsed = report([OPENING, refundLine('1'), refundLine('2'), CLOSING]);
    const { rows } = matchSettlementRows(
      parsed,
      [charge({ providerChargeId: '1' })],
      [],
      window,
    );
    expect(rows[1]).toMatchObject({
      matchStatus: 'REFUND_WITHOUT_INTENT',
      paymentChargeId: 'charge-1',
    });
    expect(rows[2]).toMatchObject({
      matchStatus: 'UNMATCHED_NO_CHARGE',
      mismatchDetail: 'REFUND',
    });
  });

  it('refund com valor ou estado diferente da intencao = REFUND_MISMATCH', () => {
    const parsed = report([
      OPENING,
      refundLine('1', '-0.50', '0.48', '0.01'),
      refundLine('2'),
      CLOSING,
    ]);
    const charges = [
      charge({ providerChargeId: '1' }),
      charge({ providerChargeId: '2' }),
    ];
    const refunds = [
      refund({ paymentChargeId: 'charge-1' }),
      refund({
        paymentChargeId: 'charge-2',
        status: 'DEAD_LETTER',
        outcome: null,
        providerRefundedCents: null,
      }),
    ];
    const { rows } = matchSettlementRows(parsed, charges, refunds, window);
    expect(rows[1]).toMatchObject({
      matchStatus: 'REFUND_MISMATCH',
      mismatchDetail: 'GROSS:50/100',
    });
    expect(rows[2]).toMatchObject({
      matchStatus: 'REFUND_MISMATCH',
      mismatchDetail: 'STATUS:DEAD_LETTER',
    });
  });

  it('SOURCE_ID liberado DUAS vezes no arquivo: a segunda linha e AMOUNT_MISMATCH DUPLICATE_RELEASE, com aviso, e conta como diferenca do dia', () => {
    const parsed = report([
      OPENING,
      paymentLine('1', '1.00', '0.98'),
      paymentLine('1', '1.00', '0.98'),
      paymentLine('2', '1.00', '0.98'),
      CLOSING,
    ]);
    const { rows, summary } = matchSettlementRows(
      parsed,
      [
        charge({ providerChargeId: '1', feeCents: 2 }),
        charge({ providerChargeId: '2', feeCents: 2 }),
      ],
      [],
      window,
    );
    expect(rows[1]).toMatchObject({
      matchStatus: 'MATCHED',
      paymentChargeId: 'charge-1',
      mismatchDetail: null,
    });
    expect(rows[2]).toMatchObject({
      matchStatus: 'AMOUNT_MISMATCH',
      paymentChargeId: 'charge-1',
      mismatchDetail: 'DUPLICATE_RELEASE',
    });
    expect(rows[3]).toMatchObject({ matchStatus: 'MATCHED' });
    expect(summary.byStatus).toMatchObject({
      MATCHED: 2,
      AMOUNT_MISMATCH: 1,
    });
    expect(summary.warnings).toEqual(['DUPLICATE_SOURCE_ID:1']);
    // O liquido do arquivo e o que o arquivo diz (3 x 0,98); a diferenca
    // aparece na coluna certa do dia, nao escondida no total.
    expect(summary.creditsCents).toBe(294);
    expect(summary.days[0]).toMatchObject({
      day: '2026-09-21',
      rows: 3,
      matched: 2,
      amountMismatch: 1,
    });
    // Um arquivo do proprio provedor com a dobra fecharia o saldo: o casador e
    // o unico ponto que acusa (a linha vale 0,32 + 3 x 0,98 = 3,26 e o
    // fechamento diz 0,32, entao aqui o saldo NAO fecha — o que so reforca).
    expect(summary.balanceConsistent).toBe(false);
  });

  it('SOURCE_ID liberado duas vezes SEM cobranca: as duas sao UNMATCHED_NO_CHARGE, a segunda com DUPLICATE_RELEASE e aviso', () => {
    const parsed = report([
      OPENING,
      paymentLine('9'),
      paymentLine('9'),
      CLOSING,
    ]);
    const { rows, summary } = matchSettlementRows(parsed, [], [], window);
    expect(rows[1]).toMatchObject({
      matchStatus: 'UNMATCHED_NO_CHARGE',
      mismatchDetail: null,
    });
    expect(rows[2]).toMatchObject({
      matchStatus: 'UNMATCHED_NO_CHARGE',
      mismatchDetail: 'DUPLICATE_RELEASE',
    });
    expect(summary.byStatus.UNMATCHED_NO_CHARGE).toBe(2);
    expect(summary.warnings).toEqual(['DUPLICATE_SOURCE_ID:9']);
  });

  it('estorno do mesmo SOURCE_ID duas vezes: o primeiro casa o RefundIntent, o segundo e REFUND_MISMATCH DUPLICATE_RELEASE', () => {
    const parsed = report([
      OPENING,
      paymentLine('1', '1.00', '0.98'),
      refundLine('1'),
      refundLine('1'),
      CLOSING,
    ]);
    const charges = [charge({ providerChargeId: '1', feeCents: 2 })];
    const { rows, summary } = matchSettlementRows(
      parsed,
      charges,
      [refund({ paymentChargeId: 'charge-1' })],
      window,
    );
    expect(rows[2]).toMatchObject({
      matchStatus: 'REFUND_MATCHED',
      refundIntentId: 'refund-charge-1',
    });
    expect(rows[3]).toMatchObject({
      matchStatus: 'REFUND_MISMATCH',
      paymentChargeId: 'charge-1',
      refundIntentId: 'refund-charge-1',
      mismatchDetail: 'DUPLICATE_RELEASE',
    });
    expect(summary.byStatus).toMatchObject({
      MATCHED: 1,
      REFUND_MATCHED: 1,
      REFUND_MISMATCH: 1,
    });
    expect(summary.warnings).toEqual(['DUPLICATE_SOURCE_ID:1']);
    // O par de reservas da fixture (mesmo id, credito e debito) NAO e dobra:
    // reservas ficam fora da conta.
    const fixture = parseReleasedMoneyCsv(readFileSync(FIXTURE, 'utf8'));
    expect(
      matchSettlementRows(fixture, [], [], window).summary.warnings,
    ).toEqual([]);
  });

  it('cobranca paga dentro da janela e ausente do relatorio = cobranca sem liberacao, no dia do pagamento (offset do relatorio)', () => {
    const parsed = report([OPENING, paymentLine('1'), CLOSING]);
    const charges = [
      charge({ providerChargeId: '1' }),
      // 23:30 de 10/09 em -03:00 = 02:30 UTC de 11/09: o dia e 10/09.
      charge({
        providerChargeId: '999999999999',
        paidAt: new Date('2026-09-11T02:30:00.000Z'),
      }),
      charge({
        providerChargeId: 'fora',
        paidAt: new Date('2026-10-02T12:00:00.000Z'),
      }),
      charge({
        providerChargeId: 'pendente',
        status: 'PENDING',
        paidAt: new Date('2026-09-11T02:30:00.000Z'),
      }),
      charge({
        providerChargeId: 'cb',
        status: 'CHARGED_BACK',
        paidAt: new Date('2026-09-11T02:30:00.000Z'),
      }),
    ];
    const { summary } = matchSettlementRows(parsed, charges, [], window);
    expect(summary.chargesWithoutRelease).toEqual([
      expect.objectContaining({
        id: 'charge-999999999999',
        providerChargeId: '999999999999',
        day: '2026-09-10',
      }),
    ]);
    expect(summary.days.find((day) => day.day === '2026-09-10')).toMatchObject({
      chargesWithoutRelease: 1,
      rows: 0,
    });
    expect(summary.days.find((day) => day.day === '2026-09-21')).toMatchObject({
      matched: 1,
      chargesWithoutRelease: 0,
    });
  });

  it('cartao pago na janela com liberacao prevista DEPOIS dela (money_release_date) nao e cobranca sem liberacao', () => {
    // Conta com recebimento em 30 dias: paga em 10/09, libera em 10/10. O
    // relatorio de setembro esta certo em nao mostra-la.
    const parsed = report([OPENING, paymentLine('1'), CLOSING]);
    const charges = [
      charge({ providerChargeId: '1' }),
      charge({
        providerChargeId: 'cartao-30d',
        paidAt: new Date('2026-09-10T15:00:00.000Z'),
        settlementDate: new Date('2026-10-10T15:00:00.000Z'),
      }),
    ];
    const { summary } = matchSettlementRows(parsed, charges, [], window);
    expect(summary.chargesWithoutRelease).toEqual([]);
    expect(
      summary.days.reduce((total, day) => total + day.chargesWithoutRelease, 0),
    ).toBe(0);
  });

  it('cobranca paga ANTES da janela com liberacao prevista DENTRO dela e ausente = sem liberacao no dia previsto', () => {
    const parsed = report([OPENING, paymentLine('1'), CLOSING]);
    const charges = [
      charge({ providerChargeId: '1' }),
      // Paga em agosto; o provedor disse que libera 20/09 13:00 (-03:00).
      charge({
        providerChargeId: 'agosto',
        paidAt: new Date('2026-08-21T15:00:00.000Z'),
        settlementDate: new Date('2026-09-20T16:00:00.000Z'),
      }),
    ];
    const { summary } = matchSettlementRows(parsed, charges, [], window);
    expect(summary.chargesWithoutRelease).toEqual([
      expect.objectContaining({
        providerChargeId: 'agosto',
        paidAt: '2026-08-21T15:00:00.000Z',
        expectedReleaseAt: '2026-09-20T16:00:00.000Z',
        day: '2026-09-20',
      }),
    ]);
    expect(summary.days.find((day) => day.day === '2026-09-20')).toMatchObject({
      chargesWithoutRelease: 1,
    });
  });

  it('sem money_release_date a liberacao esperada e o pagamento (comportamento anterior)', () => {
    const paidAt = new Date('2026-09-11T02:30:00.000Z');
    expect(expectedReleaseAt({ paidAt, settlementDate: null })).toBe(paidAt);
    const release = new Date('2026-10-11T02:30:00.000Z');
    expect(expectedReleaseAt({ paidAt, settlementDate: release })).toBe(
      release,
    );
    expect(expectedReleaseAt({ paidAt: null, settlementDate: null })).toBe(
      null,
    );
  });

  it('sem janela nao ha cobranca sem liberacao: a ausencia nao prova nada', () => {
    const parsed = report([OPENING, paymentLine('1'), CLOSING]);
    const { summary } = matchSettlementRows(
      parsed,
      [charge({ providerChargeId: '2' })],
      [],
      { windowStart: null, windowEnd: null, utcOffset: OFFSET },
    );
    expect(summary.chargesWithoutRelease).toEqual([]);
  });

  describe('liquido contra o razao (09/10/2026)', () => {
    it('taxa conhecida e liquido do relatorio diferente de bruto - taxa = AMOUNT_MISMATCH NET', () => {
      // 1,00 bruto, taxa 0,02, mas so 0,96 creditado: 0,02 sumiram fora da
      // taxa (antecipacao, juros). Antes passava como MATCHED.
      const parsed = report([OPENING, paymentLine('1'), CLOSING]);
      const { rows } = matchSettlementRows(
        parsed,
        [charge({ providerChargeId: '1', feeCents: 2 })],
        [],
        window,
      );
      expect(rows[1]).toMatchObject({
        matchStatus: 'AMOUNT_MISMATCH',
        paymentChargeId: 'charge-1',
        mismatchDetail: 'NET:96/98',
      });
    });

    it('o liquido do provedor (netCents) vale mais que bruto - taxa; igual = MATCHED', () => {
      const parsed = report([OPENING, paymentLine('1'), CLOSING]);
      const { rows } = matchSettlementRows(
        parsed,
        [charge({ providerChargeId: '1', feeCents: 2, netCents: 96 })],
        [],
        window,
      );
      expect(rows[1]).toMatchObject({ matchStatus: 'MATCHED' });
      const other = matchSettlementRows(
        parsed,
        [charge({ providerChargeId: '1', netCents: 95 })],
        [],
        window,
      );
      expect(other.rows[1]).toMatchObject({
        matchStatus: 'AMOUNT_MISMATCH',
        mismatchDetail: 'NET:96/95',
      });
    });

    it('imposto retido (TAXES_AMOUNT) volta antes de comparar: nao e tarifa da cobranca', () => {
      const line =
        '2026-09-21T23:02:28.000-03:00;1;payment;0.93;0.00;1.00;-0.02;-0.05;visa;2026-09-21T23:02:28.000-03:00;Mercado Pago;Checkouts;1.25;credit_card;';
      const parsed = report([OPENING, line, CLOSING]);
      const { rows } = matchSettlementRows(
        parsed,
        [charge({ providerChargeId: '1', feeCents: 2 })],
        [],
        window,
      );
      expect(rows[1]).toMatchObject({ matchStatus: 'MATCHED' });
    });

    it('sem taxa nem liquido no razao nao ha o que comparar: MATCHED com FEE_UNREPORTED', () => {
      const parsed = report([OPENING, paymentLine('1'), CLOSING]);
      const { rows, summary } = matchSettlementRows(
        parsed,
        [charge({ providerChargeId: '1' })],
        [],
        window,
      );
      expect(rows[1]).toMatchObject({ matchStatus: 'MATCHED' });
      expect(summary.warnings).toEqual(['FEE_UNREPORTED:1']);
    });
  });

  it('chargeback e saque continuam IGNORED (atencao) mas entram no fechamento do dia', () => {
    const at = '2026-09-23T10:00:00.000-03:00';
    const chargeback = `${at};1;chargeback;0.00;0.98;-0.98;0.00;0.00;visa;${at};Mercado Pago;Checkouts;;credit_card;`;
    const chargebackCancel = `${at};1;chargeback_cancel;0.50;0.00;0.50;0.00;0.00;visa;${at};Mercado Pago;Checkouts;;credit_card;`;
    const payout = `${at};77;payout;0.00;0.20;-0.20;0.00;0.00;;${at};Mercado Pago;;;;`;
    const shipping = `${at};78;shipping;0.00;0.03;-0.03;0.00;0.00;;${at};Mercado Pago;;;;`;
    const parsed = report([
      OPENING,
      paymentLine('1', '1.00', '0.98'),
      chargeback,
      chargebackCancel,
      payout,
      shipping,
      CLOSING,
    ]);
    const { rows, summary } = matchSettlementRows(
      parsed,
      [charge({ providerChargeId: '1', feeCents: 2 })],
      [],
      window,
    );
    expect(rows.slice(2, 6).map((row) => row.matchStatus)).toEqual([
      'IGNORED',
      'IGNORED',
      'IGNORED',
      'IGNORED',
    ]);
    const day = summary.days.find((entry) => entry.day === '2026-09-23');
    expect(day).toMatchObject({
      ignored: 4,
      chargebacks: 2,
      chargebackDebitsCents: 98,
      chargebackCreditsCents: 50,
      withdrawals: 1,
      withdrawalDebitsCents: 20,
      otherDebitsCents: 3,
      creditsCents: 0,
      debitsCents: 0,
      netCents: -98 + 50 - 20 - 3,
    });
    expect(summary.chargebackDebitsCents).toBe(98);
    expect(summary.withdrawalDebitsCents).toBe(20);
    // O saldo do periodo e a soma dos dias: pagamento 0,98 menos o resto.
    expect(summary.netCents).toBe(98 - 98 + 50 - 20 - 3);
  });

  it('o saldo dos dias fecha abertura -> fechamento quando o arquivo fecha', () => {
    const fixture = parseReleasedMoneyCsv(readFileSync(FIXTURE, 'utf8'));
    const { summary } = matchSettlementRows(fixture, [], [], window);
    expect(summary.balanceConsistent).toBe(true);
    expect((summary.openingBalanceCents ?? 0) + summary.netCents).toBe(
      summary.closingBalanceCents,
    );
  });

  describe('conta Mercado Pago compartilhada entre filiais do mesmo tenant (09/10/2026)', () => {
    it('cobranca da filial irma casa (sem id de FK) e marca a filial; a propria casa com id; a desconhecida segue sem cobranca', () => {
      const parsed = report([
        OPENING,
        paymentLine('own', '1.00', '0.98'),
        paymentLine('sib', '1.00', '0.98'),
        refundLine('sib', '-1.00', '0.98'),
        paymentLine('ghost', '1.00', '0.98'),
        CLOSING,
      ]);
      const charges = [
        charge({ providerChargeId: 'own', branchId: 'b-own', feeCents: 2 }),
        charge({ providerChargeId: 'sib', branchId: 'b-sib', feeCents: 2 }),
      ];
      const { rows, summary } = matchSettlementRows(
        parsed,
        charges,
        [refund({ paymentChargeId: 'charge-sib' })],
        { ...window, ownBranchId: 'b-own' },
      );
      expect(rows[1]).toMatchObject({
        matchStatus: 'MATCHED',
        paymentChargeId: 'charge-own',
        mismatchDetail: null,
      });
      expect(rows[2]).toMatchObject({
        matchStatus: 'MATCHED',
        paymentChargeId: null,
        mismatchDetail: 'SIBLING_BRANCH:b-sib',
      });
      expect(rows[3]).toMatchObject({
        matchStatus: 'REFUND_MATCHED',
        paymentChargeId: null,
        refundIntentId: null,
        mismatchDetail: 'SIBLING_BRANCH:b-sib',
      });
      expect(rows[4]).toMatchObject({ matchStatus: 'UNMATCHED_NO_CHARGE' });
      expect(summary.byStatus.UNMATCHED_NO_CHARGE).toBe(1);
    });

    it('divergencia em cobranca irma mantem o detalhe e acrescenta a filial', () => {
      const parsed = report([
        OPENING,
        paymentLine('sib', '0.50', '0.48'),
        CLOSING,
      ]);
      const { rows } = matchSettlementRows(
        parsed,
        [charge({ providerChargeId: 'sib', branchId: 'b-sib' })],
        [],
        { ...window, ownBranchId: 'b-own' },
      );
      expect(rows[1]).toMatchObject({
        matchStatus: 'AMOUNT_MISMATCH',
        paymentChargeId: null,
        mismatchDetail: 'GROSS:50/100;SIBLING_BRANCH:b-sib',
      });
    });
  });

  it('balanceCheck: verdadeiro quando o saldo fecha, falso quando nao', () => {
    const ok = report([OPENING, paymentLine('1'), refundLine('1'), CLOSING]);
    expect(
      matchSettlementRows(ok, [], [], window).summary.balanceConsistent,
    ).toBe(true);
    const broken = report([OPENING, paymentLine('1'), CLOSING]);
    expect(
      matchSettlementRows(broken, [], [], window).summary.balanceConsistent,
    ).toBe(false);
  });

  it('dayInOffset agrupa pelo fuso do relatorio', () => {
    expect(dayInOffset(new Date('2026-09-22T02:02:28.000Z'), '-03:00')).toBe(
      '2026-09-21',
    );
    expect(dayInOffset(new Date('2026-09-22T02:02:28.000Z'), 'Z')).toBe(
      '2026-09-22',
    );
    expect(dayInOffset(new Date('2026-09-21T22:30:00.000Z'), '+02:00')).toBe(
      '2026-09-22',
    );
  });
});
