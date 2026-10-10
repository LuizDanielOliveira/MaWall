import { createHash } from 'node:crypto';
import { decimalTextToCents } from './money-text';

/**
 * O RELATORIO DE LIBERACOES DO MERCADO PAGO, lido por uma LISTA FECHADA.
 *
 * Modulo PURO: sem Nest, sem banco, sem rede. Recebe o texto de um CSV com
 * separador `;` e devolve linhas normalizadas (ids, datas, centavos, status),
 * prontas para o casador e para o banco.
 *
 * A propriedade que importa esta na primeira constante: o parser so LE as
 * quinze colunas abaixo. Qualquer outra coluna que o relatorio real traga —
 * inclusive nome, e-mail ou documento do pagador, que a transcricao de
 * 25/09/2026 nao mostrou mas o CSV completo pode ter — e descartada por
 * construcao: o valor nunca e copiado para estrutura nenhuma, e so o NOME da
 * coluna aparece em `ignoredColumns`, para o operador saber que ela existia.
 * "Sem dado pessoal" vira assim algo que um teste prova (ver o spec), e nao
 * uma promessa sobre o arquivo que alguem escolheu enviar.
 *
 * A lista e POSICIONAL (indice do cabecalho), e por isso a propriedade so
 * vale para linha com a MESMA largura do cabecalho: numa linha com um `;` a
 * menos, o valor de uma coluna de pagador que venha depois da lista desliza
 * para a posicao de `PURCHASE_ID`. Linha de largura diferente e portanto
 * RECUSADA (erro com o numero da linha, nunca com a celula), e nao avisada.
 *
 * O CONTRATO COM O BANCO tambem e do parser: a tabela exige data e descricao
 * em toda linha do razao (`PaymentSettlementEntry_ledger_dated_check` e
 * `_description_check`). Uma linha do razao sem data legivel (o Excel regrava
 * `DATE` como `21/09/2026 23:02:28` ao salvar) ou com `SOURCE_ID` e sem
 * `DESCRIPTION` e recusada AQUI, com o numero da linha, para o operador
 * receber 400 e nao um 500 do CHECK na gravacao. Campo textual que persiste
 * tem teto de `SETTLEMENT_MAX_TEXT_CELL` caracteres, como `ignoredColumns`.
 *
 * As colunas e a forma das linhas vem de
 * docs/releases/evidence/mercadopago-released-money-report-transcription-2026-09-25.json.
 * Ate o titular fornecer o CSV real (B4), essa transcricao e a unica fonte, e
 * por isso o parser valida o cabecalho pelas colunas OBRIGATORIAS e tolera as
 * demais em qualquer ordem.
 */
export const MERCADOPAGO_RELEASED_MONEY_COLUMNS = [
  'DATE',
  'SOURCE_ID',
  'DESCRIPTION',
  'NET_CREDIT_AMOUNT',
  'NET_DEBIT_AMOUNT',
  'GROSS_AMOUNT',
  'MP_FEE_AMOUNT',
  'TAXES_AMOUNT',
  'PAYMENT_METHOD',
  'TRANSACTION_APPROVAL_DATE',
  'BUSINESS_UNIT',
  'SUB_UNIT',
  'BALANCE_AMOUNT',
  'PAYMENT_METHOD_TYPE',
  'PURCHASE_ID',
] as const;

export type ReleasedMoneyColumn =
  (typeof MERCADOPAGO_RELEASED_MONEY_COLUMNS)[number];

/** Sem estas o arquivo nao e um relatorio de liberacoes: nao ha o que casar. */
export const REQUIRED_COLUMNS: readonly ReleasedMoneyColumn[] = [
  'DATE',
  'SOURCE_ID',
  'DESCRIPTION',
  'GROSS_AMOUNT',
  'NET_CREDIT_AMOUNT',
  'NET_DEBIT_AMOUNT',
  'MP_FEE_AMOUNT',
];

/** 5 MiB de texto: um mes de loja grande cabe com folga; um dump nao. */
export const SETTLEMENT_MAX_TEXT_BYTES = 5 * 1024 * 1024;
export const SETTLEMENT_MAX_LINES = 50_000;
/**
 * Teto de um campo textual vindo do arquivo (sourceId, description de linha
 * ignorada, metodo, unidade, purchaseId): o maior valor real tem ~15
 * caracteres; 64 e o mesmo corte de `ignoredColumns`. Sem isto uma celula de
 * 100 mil caracteres seria gravada e devolvida inteira pela leitura paginada.
 */
export const SETTLEMENT_MAX_TEXT_CELL = 64;

export type SettlementRowKind =
  'PAYMENT' | 'REFUND' | 'RESERVE' | 'BALANCE_ROW' | 'IGNORED';

export type NormalizedSettlementRow = {
  /** Linha fisica no arquivo; o cabecalho e a 1. */
  lineNumber: number;
  kind: SettlementRowKind;
  sourceId: string | null;
  /** `DESCRIPTION` em minusculas; `balance` para as linhas de saldo. */
  description: string;
  occurredAt: Date | null;
  approvedAt: Date | null;
  /** `YYYY-MM-DD` como impresso em `DATE`, no fuso do relatorio. */
  settlementDay: string | null;
  grossCents: number;
  netCreditCents: number;
  netDebitCents: number;
  /** Com o sinal do relatorio: negativa no pagamento, positiva no estorno. */
  feeCents: number;
  taxesCents: number;
  balanceCents: number | null;
  paymentMethod: string | null;
  paymentMethodType: string | null;
  businessUnit: string | null;
  subUnit: string | null;
  purchaseId: string | null;
};

/**
 * Avisos sao para o que PODE ser gravado e conferido depois. Largura de linha
 * diferente do cabecalho e linha do razao sem data ou descricao nao estao
 * aqui de proposito: sao erros (ver `SettlementCsvError`), porque o banco nao
 * as aceita e a posicao das colunas deixa de valer.
 */
/**
 * `UNREADABLE_AMOUNT` deixou de ser aviso em 09/10/2026: valor ilegivel virava
 * ZERO e a linha seguia — um pagamento de R$ 1.234,56 regravado pelo Excel
 * entrava como R$ 0,00 e so o casador, se houvesse cobranca, acusava. Agora e
 * erro com a linha e a coluna (ver `parseAmountCell`). O codigo continua no
 * tipo so para ler resumos antigos ja gravados.
 */
export type SettlementParseWarningCode =
  | 'UNKNOWN_DESCRIPTION'
  | 'UNREADABLE_AMOUNT'
  /** So em linha de SALDO: no razao, data ilegivel e erro. */
  | 'UNREADABLE_DATE'
  | 'RUNNING_BALANCE_BREAK'
  | 'BALANCE_ROWS_MISSING';

export type SettlementParseWarning = {
  line: number;
  code: SettlementParseWarningCode;
};

export type ParsedReleasedMoneyReport = {
  /** Colunas conhecidas presentes, na ordem do arquivo. */
  columns: ReleasedMoneyColumn[];
  /** So NOMES de colunas fora da lista; nunca um valor. */
  ignoredColumns: string[];
  rows: NormalizedSettlementRow[];
  /** Linhas que nao sao de saldo. */
  ledgerRowCount: number;
  openingBalanceCents: number | null;
  closingBalanceCents: number | null;
  /** `abertura + creditos - debitos = fechamento` sobre as linhas do razao. */
  balanceConsistent: boolean;
  /** Primeiro e ultimo instante datados do arquivo. */
  periodStart: Date | null;
  periodEnd: Date | null;
  /** Offset impresso nas datas (`-03:00`), para o servico fechar o dia. */
  utcOffset: string;
  warnings: SettlementParseWarning[];
};

export type SettlementCsvErrorCode =
  | 'SETTLEMENT_CSV_INVALID'
  | 'SETTLEMENT_CSV_HEADER_UNKNOWN'
  | 'SETTLEMENT_FILE_TOO_LARGE';

/**
 * Erro do parser com codigo estavel. A mensagem so cita NOMES de colunas (os
 * nossos, da lista fechada), contagens e o NUMERO da linha — nunca uma celula
 * do arquivo. `line` e a linha fisica (cabecalho = 1) quando a recusa e de
 * uma linha, para a tela apontar onde olhar.
 */
export class SettlementCsvError extends Error {
  constructor(
    readonly code: SettlementCsvErrorCode,
    message: string,
    readonly line: number | null = null,
  ) {
    super(message);
    this.name = 'SettlementCsvError';
  }
}

const DEFAULT_UTC_OFFSET = '-03:00';
const DAY_PREFIX = /^\d{4}-\d{2}-\d{2}/u;
const OFFSET_SUFFIX = /([+-]\d{2}:\d{2}|Z)$/u;

/**
 * SHA-256 (hex) do texto EXATO. CRLF e LF produzem hashes diferentes de
 * proposito: o hash identifica o ARQUIVO que o operador enviou, e a tela manda
 * o texto como o FileReader o leu, sem normalizar.
 */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Split por `;` respeitando aspas (mesma forma do CSV financeiro do iFood). */
export function splitSemicolonLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (char === ';' && !quoted) {
      cells.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}

/** Celula textual aparada e CORTADA no teto; vazia vira `null`. */
function textOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, SETTLEMENT_MAX_TEXT_CELL) : null;
}

const LOCAL_DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/u;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/**
 * Instante de uma celula de data. SEM offset impresso, a hora e lida no fuso
 * do relatorio (Brasilia), nunca no fuso do SERVIDOR: `new Date('2026-09-21T23:02:28')`
 * e hora local do processo, e na Railway (UTC) viraria 23:02 UTC — tres horas
 * de diferenca na janela da conciliacao — enquanto `settlementDay` (o prefixo
 * do texto) continuaria dizendo 21/09. So data, sem hora, vira meia-noite no
 * mesmo fuso, pelo mesmo motivo.
 */
function parseInstant(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const normalized = LOCAL_DATE_TIME.test(trimmed)
    ? `${trimmed}${DEFAULT_UTC_OFFSET}`
    : LOCAL_DATE.test(trimmed)
      ? `${trimmed}T00:00:00.000${DEFAULT_UTC_OFFSET}`
      : trimmed;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Valor monetario de celula: digitos, sinal opcional e no maximo DUAS casas
 * (ponto ou virgula). Nada de separador de milhar, moeda, espaco interno ou
 * terceira casa — `1.234,56`, `R$ 10`, `1,234.56` e `0.005` sao ilegiveis, e
 * ilegivel e RECUSADO, nunca arredondado nem lido como zero.
 */
const AMOUNT_CELL = /^-?\d{1,12}(?:[.,]\d{1,2})?$/u;

/** `null` = celula vazia; numero = centavos; lanca se ilegivel. */
export function parseAmountCell(
  cell: string,
  column: ReleasedMoneyColumn,
  lineNumber: number,
): number | null {
  const trimmed = cell.trim();
  if (trimmed === '') return null;
  const cents = AMOUNT_CELL.test(trimmed) ? decimalTextToCents(trimmed) : null;
  if (cents === null || !Number.isSafeInteger(cents)) {
    throw new SettlementCsvError(
      'SETTLEMENT_CSV_INVALID',
      `A linha ${lineNumber} tem valor ilegivel em ${column} (esperado 1234.56, com no maximo duas casas e sem separador de milhar). Baixe o relatorio de novo sem abrir no Excel.`,
      lineNumber,
    );
  }
  return cents;
}

/**
 * FAMILIA de uma linha do razao fora de pagamento/estorno/reserva de estorno,
 * pela `DESCRIPTION` do glossario do Mercado Pago. Nao muda o status (continua
 * IGNORED, "atencao" na tela): muda ONDE o dinheiro dela entra no fechamento do
 * dia — chargeback/disputa e saque sao saidas reais da conta, e ate 09/10/2026
 * nao entravam em total nenhum.
 */
export type SettlementLedgerFamily =
  'PAYMENT' | 'REFUND' | 'RESERVE' | 'CHARGEBACK' | 'WITHDRAWAL' | 'OTHER';

const CHARGEBACK_DESCRIPTIONS = new Set([
  'chargeback',
  'chargeback_cancel',
  'dispute',
  'dispute_cancel',
  'mediation',
  'mediation_cancel',
  'reserve_for_dispute',
  'reserve_for_cbk_cross_recovery',
]);
const WITHDRAWAL_DESCRIPTIONS = new Set([
  'withdrawal',
  'withdrawal_cancel',
  'payout',
  'payout_cancel',
]);

export function ledgerFamily(description: string): SettlementLedgerFamily {
  if (description === 'payment') return 'PAYMENT';
  if (description === 'refund') return 'REFUND';
  if (description === 'reserve_for_refund') return 'RESERVE';
  if (CHARGEBACK_DESCRIPTIONS.has(description)) return 'CHARGEBACK';
  if (WITHDRAWAL_DESCRIPTIONS.has(description)) return 'WITHDRAWAL';
  return 'OTHER';
}

function classify(
  sourceId: string | null,
  description: string,
): SettlementRowKind {
  if (
    sourceId === null &&
    (description === '' || description.includes('balance'))
  ) {
    return 'BALANCE_ROW';
  }
  if (description === 'payment') return 'PAYMENT';
  if (description === 'refund') return 'REFUND';
  if (description === 'reserve_for_refund') return 'RESERVE';
  return 'IGNORED';
}

export function parseReleasedMoneyCsv(text: string): ParsedReleasedMoneyReport {
  if (Buffer.byteLength(text, 'utf8') > SETTLEMENT_MAX_TEXT_BYTES) {
    throw new SettlementCsvError(
      'SETTLEMENT_FILE_TOO_LARGE',
      `O relatorio passa de ${SETTLEMENT_MAX_TEXT_BYTES} bytes.`,
    );
  }
  const physicalLines = text.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  if (physicalLines.length > SETTLEMENT_MAX_LINES) {
    throw new SettlementCsvError(
      'SETTLEMENT_FILE_TOO_LARGE',
      `O relatorio passa de ${SETTLEMENT_MAX_LINES} linhas.`,
    );
  }

  const headerIndex = physicalLines.findIndex((line) => line.trim().length > 0);
  if (headerIndex < 0) {
    throw new SettlementCsvError(
      'SETTLEMENT_CSV_INVALID',
      'O arquivo esta vazio.',
    );
  }
  const headerCells = splitSemicolonLine(physicalLines[headerIndex]).map(
    (cell) => cell.replace(/^\uFEFF/u, '').toUpperCase(),
  );
  if (headerCells.length < 2) {
    throw new SettlementCsvError(
      'SETTLEMENT_CSV_INVALID',
      'O cabecalho nao usa `;` como separador.',
    );
  }

  const known = new Set<string>(MERCADOPAGO_RELEASED_MONEY_COLUMNS);
  const position = new Map<ReleasedMoneyColumn, number>();
  const columns: ReleasedMoneyColumn[] = [];
  const ignoredColumns: string[] = [];
  headerCells.forEach((name, index) => {
    if (known.has(name)) {
      const column = name as ReleasedMoneyColumn;
      if (position.has(column)) {
        throw new SettlementCsvError(
          'SETTLEMENT_CSV_INVALID',
          `A coluna ${column} aparece duas vezes no cabecalho.`,
        );
      }
      position.set(column, index);
      columns.push(column);
      return;
    }
    // So o nome, e cortado: um "nome de coluna" de 500 caracteres seria a
    // primeira linha de dados de um arquivo sem cabecalho.
    ignoredColumns.push(name.slice(0, 64));
  });
  const missing = REQUIRED_COLUMNS.filter((column) => !position.has(column));
  if (missing.length > 0) {
    throw new SettlementCsvError(
      'SETTLEMENT_CSV_HEADER_UNKNOWN',
      `Cabecalho sem as colunas obrigatorias: ${missing.join(', ')}.`,
    );
  }

  const warnings: SettlementParseWarning[] = [];
  const rows: NormalizedSettlementRow[] = [];
  let utcOffset: string | null = null;

  const cellOf = (cells: string[], column: ReleasedMoneyColumn): string => {
    const index = position.get(column);
    if (index === undefined) return '';
    return cells[index] ?? '';
  };

  for (let index = headerIndex + 1; index < physicalLines.length; index += 1) {
    const raw = physicalLines[index];
    if (raw.trim().length === 0) continue;
    const lineNumber = index + 1;
    const cells = splitSemicolonLine(raw);
    if (cells.length !== headerCells.length) {
      // Posicao so vale com a mesma largura: com um `;` a menos, a celula de
      // uma coluna ignorada (de pagador, por exemplo) cairia numa posicao da
      // lista. Recusar e a unica forma de a lista fechada valer para TODA
      // linha; a mensagem leva contagens e o numero da linha, nunca a celula.
      throw new SettlementCsvError(
        'SETTLEMENT_CSV_INVALID',
        `A linha ${lineNumber} tem ${cells.length} colunas e o cabecalho tem ${headerCells.length}.`,
        lineNumber,
      );
    }

    const amount = (column: ReleasedMoneyColumn): number =>
      parseAmountCell(cellOf(cells, column), column, lineNumber) ?? 0;
    const optionalAmount = (column: ReleasedMoneyColumn): number | null =>
      position.has(column)
        ? parseAmountCell(cellOf(cells, column), column, lineNumber)
        : null;

    const sourceId = textOrNull(cellOf(cells, 'SOURCE_ID'));
    const description = cellOf(cells, 'DESCRIPTION')
      .trim()
      .toLowerCase()
      .slice(0, SETTLEMENT_MAX_TEXT_CELL);
    const kind = classify(sourceId, description);
    if (kind === 'IGNORED') {
      warnings.push({ line: lineNumber, code: 'UNKNOWN_DESCRIPTION' });
    }

    const dateText = cellOf(cells, 'DATE');
    const occurredAt = parseInstant(dateText);
    const settlementDay = DAY_PREFIX.test(dateText.trim())
      ? dateText.trim().slice(0, 10)
      : null;

    if (kind !== 'BALANCE_ROW') {
      /*
       * O que o banco exige de toda linha do razao, cobrado AQUI para virar
       * 400 com o numero da linha (e nao 500 do CHECK dentro da transacao):
       * descricao presente (`SOURCE_ID` sem `DESCRIPTION` nao e classificavel)
       * e data legivel em `DATE`, com o dia no prefixo `AAAA-MM-DD` — o
       * `21/09/2026 23:02:28` que o Excel grava ao salvar de novo cai aqui.
       */
      if (description === '') {
        throw new SettlementCsvError(
          'SETTLEMENT_CSV_INVALID',
          `A linha ${lineNumber} tem SOURCE_ID e nao tem DESCRIPTION.`,
          lineNumber,
        );
      }
      if (occurredAt === null || settlementDay === null) {
        throw new SettlementCsvError(
          'SETTLEMENT_CSV_INVALID',
          `A linha ${lineNumber} nao tem data legivel em DATE (esperado AAAA-MM-DDTHH:MM:SS.mmm-03:00).`,
          lineNumber,
        );
      }
    } else if (dateText.trim() !== '' && occurredAt === null) {
      // Linha de saldo pode vir sem data (o fechamento vem); com data ilegivel
      // ela ainda e gravavel, entao e aviso.
      warnings.push({ line: lineNumber, code: 'UNREADABLE_DATE' });
    }
    if (occurredAt && utcOffset === null) {
      utcOffset = OFFSET_SUFFIX.exec(dateText.trim())?.[1] ?? null;
    }

    rows.push({
      lineNumber,
      kind,
      sourceId,
      description:
        kind === 'BALANCE_ROW' && description === '' ? 'balance' : description,
      occurredAt,
      approvedAt: position.has('TRANSACTION_APPROVAL_DATE')
        ? parseInstant(cellOf(cells, 'TRANSACTION_APPROVAL_DATE'))
        : null,
      settlementDay,
      grossCents: amount('GROSS_AMOUNT'),
      netCreditCents: amount('NET_CREDIT_AMOUNT'),
      netDebitCents: amount('NET_DEBIT_AMOUNT'),
      feeCents: amount('MP_FEE_AMOUNT'),
      taxesCents: position.has('TAXES_AMOUNT') ? amount('TAXES_AMOUNT') : 0,
      balanceCents: optionalAmount('BALANCE_AMOUNT'),
      paymentMethod: textOrNull(cellOf(cells, 'PAYMENT_METHOD')),
      paymentMethodType: textOrNull(cellOf(cells, 'PAYMENT_METHOD_TYPE')),
      businessUnit: textOrNull(cellOf(cells, 'BUSINESS_UNIT')),
      subUnit: textOrNull(cellOf(cells, 'SUB_UNIT')),
      purchaseId: textOrNull(cellOf(cells, 'PURCHASE_ID')),
    });
  }

  if (rows.length === 0) {
    throw new SettlementCsvError(
      'SETTLEMENT_CSV_INVALID',
      'O arquivo tem cabecalho e nenhuma linha.',
    );
  }

  const ledger = rows.filter((row) => row.kind !== 'BALANCE_ROW');
  const first = rows[0];
  const last = rows[rows.length - 1];
  const openingBalanceCents =
    first.kind === 'BALANCE_ROW'
      ? first.netCreditCents - first.netDebitCents
      : null;
  const closingBalanceCents =
    last.kind === 'BALANCE_ROW' && last !== first
      ? last.netCreditCents - last.netDebitCents
      : null;
  if (openingBalanceCents === null || closingBalanceCents === null) {
    warnings.push({ line: 0, code: 'BALANCE_ROWS_MISSING' });
  }

  let credits = 0;
  let debits = 0;
  for (const row of ledger) {
    credits += row.netCreditCents;
    debits += row.netDebitCents;
  }
  const balanceConsistent =
    openingBalanceCents !== null &&
    closingBalanceCents !== null &&
    openingBalanceCents + credits - debits === closingBalanceCents;

  // O saldo corrente por linha e uma segunda conferencia, independente da
  // primeira: cada linha do razao deve fechar em `anterior + credito - debito`.
  if (openingBalanceCents !== null && position.has('BALANCE_AMOUNT')) {
    let running = openingBalanceCents;
    for (const row of ledger) {
      running += row.netCreditCents - row.netDebitCents;
      if (row.balanceCents !== null && row.balanceCents !== running) {
        warnings.push({ line: row.lineNumber, code: 'RUNNING_BALANCE_BREAK' });
        break;
      }
    }
  }

  const instants = rows
    .map((row) => row.occurredAt)
    .filter((value): value is Date => value !== null)
    .map((value) => value.getTime());

  return {
    columns,
    ignoredColumns,
    rows,
    ledgerRowCount: ledger.length,
    openingBalanceCents,
    closingBalanceCents,
    balanceConsistent,
    periodStart: instants.length > 0 ? new Date(Math.min(...instants)) : null,
    periodEnd: instants.length > 0 ? new Date(Math.max(...instants)) : null,
    utcOffset: utcOffset ?? DEFAULT_UTC_OFFSET,
    warnings,
  };
}
