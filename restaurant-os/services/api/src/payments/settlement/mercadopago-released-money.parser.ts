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

export type SettlementParseWarningCode =
  | 'UNKNOWN_DESCRIPTION'
  | 'ROW_WIDTH_MISMATCH'
  | 'UNREADABLE_AMOUNT'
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
 * nossos, da lista fechada) e contagens — nunca uma celula do arquivo.
 */
export class SettlementCsvError extends Error {
  constructor(
    readonly code: SettlementCsvErrorCode,
    message: string,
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

function textOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseInstant(value: string): Date | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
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
      warnings.push({ line: lineNumber, code: 'ROW_WIDTH_MISMATCH' });
    }

    const amount = (column: ReleasedMoneyColumn): number => {
      const cell = cellOf(cells, column);
      if (cell.trim() === '') return 0;
      const cents = decimalTextToCents(cell);
      if (cents === null) {
        warnings.push({ line: lineNumber, code: 'UNREADABLE_AMOUNT' });
        return 0;
      }
      return cents;
    };
    const optionalAmount = (column: ReleasedMoneyColumn): number | null => {
      if (!position.has(column)) return null;
      const cell = cellOf(cells, column);
      if (cell.trim() === '') return null;
      const cents = decimalTextToCents(cell);
      if (cents === null) {
        warnings.push({ line: lineNumber, code: 'UNREADABLE_AMOUNT' });
        return null;
      }
      return cents;
    };

    const sourceId = textOrNull(cellOf(cells, 'SOURCE_ID'));
    const description = cellOf(cells, 'DESCRIPTION').trim().toLowerCase();
    const kind = classify(sourceId, description);
    if (kind === 'IGNORED') {
      warnings.push({ line: lineNumber, code: 'UNKNOWN_DESCRIPTION' });
    }

    const dateText = cellOf(cells, 'DATE');
    const occurredAt = parseInstant(dateText);
    if (dateText.trim() !== '' && occurredAt === null) {
      warnings.push({ line: lineNumber, code: 'UNREADABLE_DATE' });
    }
    const settlementDay = DAY_PREFIX.test(dateText.trim())
      ? dateText.trim().slice(0, 10)
      : null;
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
