import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MERCADOPAGO_RELEASED_MONEY_COLUMNS,
  parseReleasedMoneyCsv,
  REQUIRED_COLUMNS,
  SETTLEMENT_MAX_LINES,
  SETTLEMENT_MAX_TEXT_BYTES,
  SettlementCsvError,
  sha256Hex,
  splitSemicolonLine,
} from './mercadopago-released-money.parser';

const FIXTURE = join(
  __dirname,
  '../../../test/fixtures/providers/mercadopago/released-money-2026-09.csv',
);
const fixtureText = () => readFileSync(FIXTURE, 'utf8');

const HEADER = MERCADOPAGO_RELEASED_MONEY_COLUMNS.join(';');

function csv(lines: string[]): string {
  return `${HEADER}\n${lines.join('\n')}\n`;
}

const OPENING =
  '2026-09-01T00:00:00.000-03:00;;;0.32;0.00;0.32;0.00;0.00;;;;;0.32;;';
const CLOSING = ';;;0.32;0.00;0.32;0.00;0.00;;;;;0.00;;';
const PAYMENT =
  '2026-09-21T23:02:28.000-03:00;180264030918;payment;0.96;0.00;1.00;-0.02;0.00;visa;2026-09-21T23:02:28.000-03:00;Mercado Pago;Checkouts;1.28;credit_card;';

describe('relatorio de liberacoes do Mercado Pago: parser', () => {
  it('le a fixture transcrita: 14 linhas, 12 do razao, saldo 0,32 -> 0,32 consistente', () => {
    const report = parseReleasedMoneyCsv(fixtureText());

    expect(report.columns).toEqual([...MERCADOPAGO_RELEASED_MONEY_COLUMNS]);
    expect(report.ignoredColumns).toEqual([]);
    expect(report.rows).toHaveLength(14);
    expect(report.ledgerRowCount).toBe(12);
    expect(report.openingBalanceCents).toBe(32);
    expect(report.closingBalanceCents).toBe(32);
    expect(report.balanceConsistent).toBe(true);
    expect(report.utcOffset).toBe('-03:00');
    expect(report.warnings).toEqual([]);

    const kinds = report.rows.map((row) => row.kind);
    expect(kinds.filter((kind) => kind === 'PAYMENT')).toHaveLength(3);
    expect(kinds.filter((kind) => kind === 'REFUND')).toHaveLength(3);
    expect(kinds.filter((kind) => kind === 'RESERVE')).toHaveLength(6);
    expect(kinds.filter((kind) => kind === 'BALANCE_ROW')).toHaveLength(2);

    expect(report.periodStart?.toISOString()).toBe('2026-09-01T03:00:00.000Z');
    expect(report.periodEnd?.toISOString()).toBe('2026-09-25T14:34:47.000Z');
  });

  it('normaliza a linha de pagamento: centavos com sinal, dia pelo prefixo do DATE, campos textuais', () => {
    const report = parseReleasedMoneyCsv(csv([OPENING, PAYMENT, CLOSING]));
    const payment = report.rows[1];

    expect(payment).toMatchObject({
      lineNumber: 3,
      kind: 'PAYMENT',
      sourceId: '180264030918',
      description: 'payment',
      settlementDay: '2026-09-21',
      grossCents: 100,
      netCreditCents: 96,
      netDebitCents: 0,
      feeCents: -2,
      taxesCents: 0,
      balanceCents: 128,
      paymentMethod: 'visa',
      paymentMethodType: 'credit_card',
      businessUnit: 'Mercado Pago',
      subUnit: 'Checkouts',
      purchaseId: null,
    });
    // 23:02 de 21/09 em -03:00 e 02:02 UTC de 22/09: o dia vem do TEXTO, nao do UTC.
    expect(payment.occurredAt?.toISOString()).toBe('2026-09-22T02:02:28.000Z');
    expect(payment.settlementDay).toBe('2026-09-21');
  });

  it('linhas de saldo: sem SOURCE_ID e sem DESCRIPTION viram BALANCE_ROW, descricao `balance`, fora do razao', () => {
    const report = parseReleasedMoneyCsv(csv([OPENING, PAYMENT, CLOSING]));
    const [opening, , closing] = report.rows;
    expect(opening).toMatchObject({
      kind: 'BALANCE_ROW',
      description: 'balance',
      sourceId: null,
      settlementDay: '2026-09-01',
    });
    expect(closing).toMatchObject({
      kind: 'BALANCE_ROW',
      description: 'balance',
      sourceId: null,
      occurredAt: null,
      settlementDay: null,
    });
    expect(report.ledgerRowCount).toBe(1);
    // 0,32 + 0,96 - 0 = 1,28 != 0,32: com um pagamento sem estorno o saldo NAO fecha.
    expect(report.balanceConsistent).toBe(false);
  });

  it('o par reserve_for_refund se anula e o refund devolve a taxa com sinal positivo', () => {
    const report = parseReleasedMoneyCsv(fixtureText());
    const reserves = report.rows.filter((row) => row.kind === 'RESERVE');
    const net = reserves.reduce(
      (sum, row) => sum + row.netCreditCents - row.netDebitCents,
      0,
    );
    expect(net).toBe(0);
    const refund = report.rows.find((row) => row.kind === 'REFUND');
    expect(refund).toMatchObject({
      grossCents: -100,
      netDebitCents: 96,
      feeCents: 2,
    });
  });

  it('cabecalho fora de ordem e com aspas continua sendo lido pela lista, nao pela posicao', () => {
    const shuffled = [
      'DESCRIPTION',
      'GROSS_AMOUNT',
      'DATE',
      'MP_FEE_AMOUNT',
      'SOURCE_ID',
      'NET_DEBIT_AMOUNT',
      'NET_CREDIT_AMOUNT',
    ].join(';');
    const text = `${shuffled}\n"payment";"1.00";"2026-09-21T23:02:28.000-03:00";"-0.02";"180264030918";"0.00";"0.96"\n`;
    const report = parseReleasedMoneyCsv(text);
    expect(report.rows[0]).toMatchObject({
      kind: 'PAYMENT',
      sourceId: '180264030918',
      grossCents: 100,
      feeCents: -2,
      netCreditCents: 96,
      settlementDay: '2026-09-21',
      paymentMethod: null,
      balanceCents: null,
    });
    expect(report.warnings.map((warning) => warning.code)).toEqual([
      'BALANCE_ROWS_MISSING',
    ]);
  });

  it('decimal com virgula tambem vira centavo, e valor ilegivel vira zero com aviso', () => {
    const report = parseReleasedMoneyCsv(
      csv([
        OPENING,
        '2026-09-21T23:02:28.000-03:00;1;payment;0,96;0.00;1,00;-0,02;0.00;;;;;;;',
        '2026-09-21T23:02:28.000-03:00;2;payment;abc;0.00;1.00;-0.02;0.00;;;;;;;',
        CLOSING,
      ]),
    );
    expect(report.rows[1]).toMatchObject({
      grossCents: 100,
      netCreditCents: 96,
      feeCents: -2,
    });
    expect(report.rows[2]).toMatchObject({ netCreditCents: 0 });
    expect(report.warnings).toContainEqual({
      line: 4,
      code: 'UNREADABLE_AMOUNT',
    });
  });

  it('descricao desconhecida vira IGNORED com aviso; BOM e CRLF sao tolerados', () => {
    const text = `\uFEFF${HEADER}\r\n${OPENING}\r\n2026-09-21T23:02:28.000-03:00;9;chargeback;0.00;1.00;-1.00;0.00;0.00;;;;;;;\r\n${CLOSING}\r\n`;
    const report = parseReleasedMoneyCsv(text);
    expect(report.rows[1]).toMatchObject({
      kind: 'IGNORED',
      description: 'chargeback',
    });
    expect(report.warnings).toContainEqual({
      line: 3,
      code: 'UNKNOWN_DESCRIPTION',
    });
  });

  it('acusa a quebra do saldo corrente na primeira linha que nao fecha', () => {
    const broken = PAYMENT.replace(';1.28;', ';9.99;');
    const report = parseReleasedMoneyCsv(csv([OPENING, broken, CLOSING]));
    expect(report.warnings).toContainEqual({
      line: 3,
      code: 'RUNNING_BALANCE_BREAK',
    });
  });

  it('cabecalho sem coluna obrigatoria: erro com codigo e so NOMES na mensagem', () => {
    const header = MERCADOPAGO_RELEASED_MONEY_COLUMNS.filter(
      (column) => column !== 'GROSS_AMOUNT' && column !== 'SOURCE_ID',
    ).join(';');
    let caught: unknown;
    try {
      parseReleasedMoneyCsv(`${header}\n${OPENING}\n`);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(SettlementCsvError);
    expect((caught as SettlementCsvError).code).toBe(
      'SETTLEMENT_CSV_HEADER_UNKNOWN',
    );
    expect((caught as SettlementCsvError).message).toContain('SOURCE_ID');
    expect((caught as SettlementCsvError).message).toContain('GROSS_AMOUNT');
    expect(REQUIRED_COLUMNS).toContain('GROSS_AMOUNT');
  });

  /** O codigo do erro do parser, ou `null` quando ele nao lanca. */
  function codeOf(text: string): string | null {
    try {
      parseReleasedMoneyCsv(text);
      return null;
    } catch (error) {
      return error instanceof SettlementCsvError ? error.code : 'OUTRO';
    }
  }

  it('texto vazio, sem `;` ou sem linhas responde SETTLEMENT_CSV_INVALID', () => {
    for (const text of ['', '\n\n', 'DATE,SOURCE_ID\n', `${HEADER}\n`]) {
      expect(codeOf(text)).toBe('SETTLEMENT_CSV_INVALID');
    }
  });

  it('coluna repetida no cabecalho e recusada', () => {
    expect(codeOf(`${HEADER};DATE\n${OPENING};x\n`)).toBe(
      'SETTLEMENT_CSV_INVALID',
    );
  });

  it('tetos: texto acima de 5 MiB ou acima de 50 mil linhas responde SETTLEMENT_FILE_TOO_LARGE', () => {
    const huge = `${HEADER}\n${'x'.repeat(SETTLEMENT_MAX_TEXT_BYTES)}\n`;
    expect(codeOf(huge)).toBe('SETTLEMENT_FILE_TOO_LARGE');
    const tall = `${HEADER}\n${'\n'.repeat(SETTLEMENT_MAX_LINES + 1)}`;
    expect(codeOf(tall)).toBe('SETTLEMENT_FILE_TOO_LARGE');
  });

  it('sha256 e deterministico e distingue CRLF de LF (o hash e do arquivo, nao do conteudo normalizado)', () => {
    const lf = fixtureText();
    const crlf = lf.replace(/\n/gu, '\r\n');
    expect(sha256Hex(lf)).toBe(sha256Hex(lf));
    expect(sha256Hex(lf)).toMatch(/^[0-9a-f]{64}$/u);
    expect(sha256Hex(crlf)).not.toBe(sha256Hex(lf));
  });

  it('PROVA DE NAO-VAZAMENTO: colunas de pagador sao descartadas por construcao — nem o valor sobrevive no resultado', () => {
    const payerName = 'FULANO SENTINELA DA SILVA';
    const payerEmail = 'sentinela@example.test';
    const payerDoc = '123.456.789-09';
    const header = `${HEADER};PAYER_NAME;PAYER_EMAIL;PAYER_DOC`;
    const text = [
      header,
      `${OPENING};;;`,
      `${PAYMENT};${payerName};${payerEmail};${payerDoc}`,
      `${CLOSING};;;`,
      '',
    ].join('\n');

    const report = parseReleasedMoneyCsv(text);

    expect(report.ignoredColumns).toEqual([
      'PAYER_NAME',
      'PAYER_EMAIL',
      'PAYER_DOC',
    ]);
    const serialized = JSON.stringify(report);
    for (const secret of [
      payerName,
      payerEmail,
      payerDoc,
      'SENTINELA',
      'example.test',
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(report.rows[1]).toMatchObject({
      kind: 'PAYMENT',
      sourceId: '180264030918',
    });
    expect(Object.keys(report.rows[1]).sort()).toEqual(
      [
        'approvedAt',
        'balanceCents',
        'businessUnit',
        'description',
        'feeCents',
        'grossCents',
        'kind',
        'lineNumber',
        'netCreditCents',
        'netDebitCents',
        'occurredAt',
        'paymentMethod',
        'paymentMethodType',
        'purchaseId',
        'settlementDay',
        'sourceId',
        'subUnit',
        'taxesCents',
      ].sort(),
    );
  });

  it('largura diferente do cabecalho e avisada, e a celula ausente vale vazio', () => {
    const report = parseReleasedMoneyCsv(
      csv([
        OPENING,
        '2026-09-21T23:02:28.000-03:00;7;payment;0.96;0.00;1.00;-0.02',
        CLOSING,
      ]),
    );
    expect(report.warnings).toContainEqual({
      line: 3,
      code: 'ROW_WIDTH_MISMATCH',
    });
    expect(report.rows[1]).toMatchObject({
      kind: 'PAYMENT',
      paymentMethod: null,
      balanceCents: null,
    });
  });

  it('splitSemicolonLine respeita aspas e aspas duplicadas', () => {
    expect(splitSemicolonLine('a;"b;c";"d""e";f ')).toEqual([
      'a',
      'b;c',
      'd"e',
      'f',
    ]);
  });
});
