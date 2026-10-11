import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ledgerFamily,
  MERCADOPAGO_RELEASED_MONEY_COLUMNS,
  parseAmountCell,
  parseReleasedMoneyCsv,
  REQUIRED_COLUMNS,
  SETTLEMENT_MAX_LINES,
  SETTLEMENT_MAX_TEXT_BYTES,
  SETTLEMENT_MAX_TEXT_CELL,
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

  it('DATE sem offset e lida no fuso do relatorio (-03:00), nunca no fuso do servidor', () => {
    // O mesmo pagamento da linha acima, com a hora impressa sem `-03:00`. Na
    // Railway (UTC) `new Date('2026-09-21T23:02:28')` seria 23:02 UTC — tres
    // horas fora da janela — e o processo de teste pode ter qualquer TZ.
    const naive = PAYMENT.replaceAll(
      '2026-09-21T23:02:28.000-03:00',
      '2026-09-21T23:02:28',
    );
    const report = parseReleasedMoneyCsv(csv([OPENING, naive, CLOSING]));
    const payment = report.rows[1];
    expect(payment.occurredAt?.toISOString()).toBe('2026-09-22T02:02:28.000Z');
    expect(payment.approvedAt?.toISOString()).toBe('2026-09-22T02:02:28.000Z');
    expect(payment.settlementDay).toBe('2026-09-21');
    // So a data: meia-noite de Brasilia.
    const dateOnly = PAYMENT.replace(
      '2026-09-21T23:02:28.000-03:00',
      '2026-09-21',
    );
    expect(
      parseReleasedMoneyCsv(
        csv([OPENING, dateOnly, CLOSING]),
      ).rows[1].occurredAt?.toISOString(),
    ).toBe('2026-09-21T03:00:00.000Z');
    // Com offset impresso, o offset impresso vale (inclusive outro).
    const utc = PAYMENT.replace(
      '2026-09-21T23:02:28.000-03:00',
      '2026-09-21T23:02:28.000Z',
    );
    expect(
      parseReleasedMoneyCsv(
        csv([OPENING, utc, CLOSING]),
      ).rows[1].occurredAt?.toISOString(),
    ).toBe('2026-09-21T23:02:28.000Z');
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

  it('decimal com virgula tambem vira centavo; celula vazia e zero', () => {
    const report = parseReleasedMoneyCsv(
      csv([
        OPENING,
        '2026-09-21T23:02:28.000-03:00;1;payment;0,96;;1,00;-0,02;0.00;;;;;;;',
        CLOSING,
      ]),
    );
    expect(report.rows[1]).toMatchObject({
      grossCents: 100,
      netCreditCents: 96,
      netDebitCents: 0,
      feeCents: -2,
    });
  });

  describe('valor ilegivel RECUSA o arquivo com linha e coluna — nunca vira zero (09/10/2026)', () => {
    const line = (net: string, gross = '1.00') =>
      `2026-09-21T23:02:28.000-03:00;2;payment;${net};0.00;${gross};-0.02;0.00;;;;;;;`;

    it.each([
      ['texto', 'abc', 'NET_CREDIT_AMOUNT'],
      ['milhar do Excel pt-BR', '1.234,56', 'NET_CREDIT_AMOUNT'],
      ['milhar en-US', '1,234.56', 'NET_CREDIT_AMOUNT'],
      ['tres casas', '0.005', 'NET_CREDIT_AMOUNT'],
      ['moeda', 'R$ 0,96', 'NET_CREDIT_AMOUNT'],
    ])('%s (%s) em %s', (_label, value, column) => {
      let caught: unknown;
      try {
        parseReleasedMoneyCsv(csv([OPENING, line(value), CLOSING]));
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(SettlementCsvError);
      const error = caught as SettlementCsvError;
      expect(error.code).toBe('SETTLEMENT_CSV_INVALID');
      expect(error.line).toBe(3);
      expect(error.message).toContain(column);
      // A celula nunca volta na mensagem.
      expect(error.message).not.toContain(value);
    });

    it('vale para a coluna de bruto e para a linha de SALDO tambem', () => {
      expect(() =>
        parseReleasedMoneyCsv(csv([OPENING, line('0.96', '1,00,0'), CLOSING])),
      ).toThrow(/linha 3 .*GROSS_AMOUNT/u);
      const brokenOpening = OPENING.replace(
        ';0.32;0.00;0.32;',
        ';0.32;0.00;0,3,2;',
      );
      expect(() =>
        parseReleasedMoneyCsv(csv([brokenOpening, PAYMENT, CLOSING])),
      ).toThrow(/linha 2 .*GROSS_AMOUNT/u);
    });

    it('parseAmountCell: vazio e null, valido e centavo, ilegivel lanca', () => {
      expect(parseAmountCell('', 'GROSS_AMOUNT', 5)).toBeNull();
      expect(parseAmountCell(' -12,30 ', 'GROSS_AMOUNT', 5)).toBe(-1230);
      expect(parseAmountCell('7', 'GROSS_AMOUNT', 5)).toBe(700);
      expect(() => parseAmountCell('1e3', 'GROSS_AMOUNT', 5)).toThrow(
        SettlementCsvError,
      );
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

  it('familia da linha pelo glossario: chargeback/disputa/mediacao e saque/payout tem familia propria', () => {
    expect(ledgerFamily('payment')).toBe('PAYMENT');
    expect(ledgerFamily('refund')).toBe('REFUND');
    expect(ledgerFamily('reserve_for_refund')).toBe('RESERVE');
    for (const description of [
      'chargeback',
      'chargeback_cancel',
      'dispute',
      'mediation',
      'mediation_cancel',
      'reserve_for_dispute',
    ])
      expect(ledgerFamily(description)).toBe('CHARGEBACK');
    for (const description of ['withdrawal', 'withdrawal_cancel', 'payout'])
      expect(ledgerFamily(description)).toBe('WITHDRAWAL');
    expect(ledgerFamily('shipping')).toBe('OTHER');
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

  /** O erro inteiro do parser; falha o teste se ele NAO lancar. */
  function errorOf(text: string): SettlementCsvError {
    try {
      parseReleasedMoneyCsv(text);
    } catch (error) {
      if (error instanceof SettlementCsvError) return error;
      throw error;
    }
    throw new Error('o parser aceitou um arquivo que devia recusar');
  }

  describe('linha do razao que o banco nao aceitaria e recusada AQUI, com o numero da linha e nunca a celula', () => {
    const BR_DATE = '21/09/2026 23:02:28';

    it('pagamento sem DATE: SETTLEMENT_CSV_INVALID na linha 3, nada de aviso-e-segue', () => {
      const error = errorOf(
        csv([
          OPENING,
          ';180264030918;payment;0.96;0.00;1.00;-0.02;0.00;visa;;Mercado Pago;Checkouts;1.28;credit_card;',
          CLOSING,
        ]),
      );
      expect(error.code).toBe('SETTLEMENT_CSV_INVALID');
      expect(error.line).toBe(3);
      expect(error.message).toContain('linha 3');
      expect(error.message).toContain('DATE');
      expect(error.message).not.toContain('180264030918');
    });

    it('DATE no formato que o Excel grava ao salvar de novo (21/09/2026 23:02:28) e recusada, e a celula nao vai na mensagem', () => {
      const error = errorOf(
        csv([
          OPENING,
          `${BR_DATE};180264030918;payment;0.96;0.00;1.00;-0.02;0.00;visa;${BR_DATE};Mercado Pago;Checkouts;1.28;credit_card;`,
          CLOSING,
        ]),
      );
      expect(error.code).toBe('SETTLEMENT_CSV_INVALID');
      expect(error.line).toBe(3);
      expect(error.message).not.toContain(BR_DATE);
      expect(error.message).not.toContain('21/09');
    });

    it('SOURCE_ID presente e DESCRIPTION vazia: recusada na linha, em vez de IGNORED com descricao vazia', () => {
      const error = errorOf(
        csv([
          OPENING,
          '2026-09-21T23:02:28.000-03:00;180264030918;;0.96;0.00;1.00;-0.02;0.00;visa;;Mercado Pago;Checkouts;1.28;credit_card;',
          CLOSING,
        ]),
      );
      expect(error.code).toBe('SETTLEMENT_CSV_INVALID');
      expect(error.line).toBe(3);
      expect(error.message).toContain('DESCRIPTION');
    });

    it('refund, reserve e linha ignorada tambem exigem data; a descricao desconhecida nao abre excecao', () => {
      for (const description of [
        'refund',
        'reserve_for_refund',
        'chargeback',
      ]) {
        const error = errorOf(
          csv([
            OPENING,
            `;9;${description};0.00;0.96;-1.00;0.02;0.00;;;;;0.32;;`,
            CLOSING,
          ]),
        );
        expect(error.code).toBe('SETTLEMENT_CSV_INVALID');
        expect(error.line).toBe(3);
      }
    });

    it('linha de SALDO com data ilegivel continua gravavel: aviso UNREADABLE_DATE, sem erro', () => {
      const report = parseReleasedMoneyCsv(
        csv([
          `${BR_DATE};;;0.32;0.00;0.32;0.00;0.00;;;;;0.32;;`,
          PAYMENT,
          CLOSING,
        ]),
      );
      expect(report.rows[0]).toMatchObject({
        kind: 'BALANCE_ROW',
        occurredAt: null,
        settlementDay: null,
      });
      expect(report.warnings).toContainEqual({
        line: 2,
        code: 'UNREADABLE_DATE',
      });
      // A linha de pagamento (bem formada) nao foi tocada.
      expect(report.rows[1]).toMatchObject({
        kind: 'PAYMENT',
        settlementDay: '2026-09-21',
      });
    });

    it('a fixture inteira continua passando: nenhuma linha do razao dela cai na recusa', () => {
      expect(codeOf(fixtureText())).toBeNull();
    });
  });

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

  it('largura diferente do cabecalho e RECUSADA com o numero da linha e as contagens — a posicao das colunas deixa de valer', () => {
    const error = errorOf(
      csv([
        OPENING,
        '2026-09-21T23:02:28.000-03:00;7;payment;0.96;0.00;1.00;-0.02',
        CLOSING,
      ]),
    );
    expect(error.code).toBe('SETTLEMENT_CSV_INVALID');
    expect(error.line).toBe(3);
    expect(error.message).toBe('A linha 3 tem 7 colunas e o cabecalho tem 15.');
    // Uma coluna a MAIS tambem: a celula extra empurraria as seguintes.
    expect(errorOf(csv([OPENING, `${PAYMENT};extra`, CLOSING])).message).toBe(
      'A linha 3 tem 16 colunas e o cabecalho tem 15.',
    );
  });

  it('PROVA DE NAO-VAZAMENTO em linha DESALINHADA: um `;` a menos com PAYER_* depois da lista, ou um `;` a mais com PAYER_* antes — o sentinela nao sobrevive nem na mensagem', () => {
    const payerName = 'FULANO SENTINELA DA SILVA';
    const payerEmail = 'sentinela@example.test';

    // (a) Pagador DEPOIS da lista e a linha perde um `;`: sem a recusa, o nome
    // deslizaria para a posicao de PURCHASE_ID e seria persistido.
    const after = [
      `${HEADER};PAYER_NAME;PAYER_EMAIL`,
      `${OPENING};;`,
      `${PAYMENT.replace(/;$/u, '')};${payerName};${payerEmail}`,
      `${CLOSING};;`,
      '',
    ].join('\n');
    const errorAfter = errorOf(after);
    expect(errorAfter.code).toBe('SETTLEMENT_CSV_INVALID');
    expect(errorAfter.line).toBe(3);

    // (b) Pagador ANTES da lista e a linha ganha um `;`: o valor do pagador
    // empurraria as celulas seguintes para dentro da lista.
    const before = [
      `PAYER_NAME;${HEADER}`,
      `;${OPENING}`,
      `${payerName};;${PAYMENT}`,
      `;${CLOSING}`,
      '',
    ].join('\n');
    const errorBefore = errorOf(before);
    expect(errorBefore.code).toBe('SETTLEMENT_CSV_INVALID');
    expect(errorBefore.line).toBe(3);

    for (const error of [errorAfter, errorBefore]) {
      const serialized = JSON.stringify({
        code: error.code,
        line: error.line,
        message: error.message,
        name: error.name,
      });
      for (const secret of [
        payerName,
        payerEmail,
        'SENTINELA',
        'example.test',
      ]) {
        expect(serialized).not.toContain(secret);
      }
    }
  });

  it('campo textual vindo do arquivo tem teto de 64 caracteres, como ignoredColumns', () => {
    const longDescription = 'x'.repeat(100_000);
    const longMethod = 'm'.repeat(200);
    const longSourceId = '9'.repeat(300);
    const report = parseReleasedMoneyCsv(
      csv([
        OPENING,
        `2026-09-21T23:02:28.000-03:00;${longSourceId};${longDescription};0.00;0.00;0.00;0.00;0.00;${longMethod};;${longMethod};${longMethod};0.32;${longMethod};${longMethod}`,
        CLOSING,
      ]),
    );
    const row = report.rows[1];
    expect(row.kind).toBe('IGNORED');
    expect(row.description).toBe('x'.repeat(SETTLEMENT_MAX_TEXT_CELL));
    expect(row.sourceId).toBe('9'.repeat(SETTLEMENT_MAX_TEXT_CELL));
    for (const field of [
      row.paymentMethod,
      row.paymentMethodType,
      row.businessUnit,
      row.subUnit,
      row.purchaseId,
    ]) {
      expect(field).toBe('m'.repeat(SETTLEMENT_MAX_TEXT_CELL));
    }
    // 100 mil caracteres entraram; menos de 4 mil saem (3 linhas + cabecalho).
    expect(JSON.stringify(report).length).toBeLessThan(4_000);
  });

  it('o NOME de uma coluna ignorada tambem tem teto de 64 (ele vai para o recibo)', () => {
    // O cabecalho e texto do arquivo como qualquer celula: um nome de 5 mil
    // caracteres viraria 5 mil caracteres persistidos no recibo do import.
    const longName = `EXTRA_${'N'.repeat(5_000)}`;
    const report = parseReleasedMoneyCsv(
      [
        `${HEADER};${longName}`,
        `${OPENING};`,
        `${PAYMENT};valor`,
        `${CLOSING};`,
        '',
      ].join('\n'),
    );
    expect(report.ignoredColumns).toEqual([longName.slice(0, 64)]);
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
