import { createHash } from 'node:crypto';
import {
  readFiscalField,
  type FiscalFieldReason,
  type ProductFiscalField,
} from './fiscal-codes';

/**
 * O CSV DO CONTADOR, puro: texto entra, linhas e erros saem (nota fiscal, F1).
 *
 * O contador entrega os codigos por categoria e, quando precisa, por produto
 * (D7). O arquivo vem do Excel ou do sistema dele, entao o parser aceita o que
 * o mundo real manda:
 *   - separador `;` (o Excel em portugues) ou `,`, decidido pelo cabecalho, e
 *     a linha `sep=;` que o Excel escreve as vezes no topo;
 *   - BOM do UTF-8, fim de linha CRLF, LF ou CR;
 *   - aspas com `""` dentro e quebra de linha dentro de aspas;
 *   - cabecalho sem acento, com espaco ou barra ("CST IBS/CBS"), em qualquer
 *     caixa, e as colunas em qualquer ordem;
 *   - o zero a esquerda que a planilha come (ver `FiscalCodeReading`).
 *
 * Colunas: TIPO, CATEGORIA, PRODUTO, SKU, NCM, CFOP, CSOSN, CST_ICMS, CEST,
 * ORIGEM, UNIDADE, CCLASSTRIB, CST_IBS_CBS e, opcional, GTIN. So as colunas de
 * codigo PRESENTES no cabecalho sao aplicadas; uma celula vazia numa coluna
 * presente limpa o campo (no produto, volta a herdar da categoria).
 *
 * Cada erro sai com a LINHA do arquivo (a que o contador ve no editor, com o
 * cabecalho na linha 1) e um codigo, nunca com texto do arquivo. A UNICA
 * coisa do arquivo que volta como texto e o nome das colunas ignoradas
 * (`ignoredColumns`, como no relatorio de liberacoes), para o contador saber
 * que a coluna existia: cortado em `FISCAL_CSV_MAX_IGNORED_NAME` caracteres,
 * sem caractere de controle, e a tela o mostra como texto puro (nunca HTML).
 */

/** Teto do texto: um cardapio grande cabe com folga em poucas dezenas de KiB. */
export const FISCAL_CSV_MAX_TEXT_BYTES = 512 * 1024;
/** Teto de linhas de dado. */
export const FISCAL_CSV_MAX_ROWS = 5_000;
/** Quantos erros voltam listados; o total vem a parte. */
export const FISCAL_CSV_MAX_LISTED_ERRORS = 200;
/** Teto do nome de cada coluna ignorada, e de quantas voltam. */
export const FISCAL_CSV_MAX_IGNORED_NAME = 40;
export const FISCAL_CSV_MAX_IGNORED_COLUMNS = 20;

export const FISCAL_CSV_COLUMNS = [
  'TIPO',
  'CATEGORIA',
  'PRODUTO',
  'SKU',
  'NCM',
  'CFOP',
  'CSOSN',
  'CST_ICMS',
  'CEST',
  'ORIGEM',
  'UNIDADE',
  'CCLASSTRIB',
  'CST_IBS_CBS',
  'GTIN',
  'ICMS_ALIQUOTA',
  'ICMS_REDUCAO_BASE',
  'FCP_ALIQUOTA',
  'FCP_REDUCAO_BASE',
  'ICMS_BENEFICIO',
  'PIS_CST',
  'PIS_ALIQUOTA',
  'COFINS_CST',
  'COFINS_ALIQUOTA',
  'PIS_COFINS_BASE',
  'IBS_UF_ALIQUOTA',
  'IBS_MUN_ALIQUOTA',
  'CBS_ALIQUOTA',
  'IBS_REDUCAO',
  'CBS_REDUCAO',
] as const;

export type FiscalCsvColumn = (typeof FISCAL_CSV_COLUMNS)[number];

const COLUMN_FIELD: Partial<Record<FiscalCsvColumn, ProductFiscalField>> = {
  NCM: 'ncm',
  CFOP: 'cfop',
  CSOSN: 'csosn',
  CST_ICMS: 'cstIcms',
  CEST: 'cest',
  ORIGEM: 'origin',
  UNIDADE: 'unit',
  CCLASSTRIB: 'cClassTrib',
  CST_IBS_CBS: 'cstIbsCbs',
  GTIN: 'gtin',
  ICMS_ALIQUOTA: 'icmsRate',
  ICMS_REDUCAO_BASE: 'icmsBaseReduction',
  FCP_ALIQUOTA: 'fcpRate',
  FCP_REDUCAO_BASE: 'fcpBaseReduction',
  ICMS_BENEFICIO: 'icmsBenefitCode',
  PIS_CST: 'pisCst',
  PIS_ALIQUOTA: 'pisRate',
  COFINS_CST: 'cofinsCst',
  COFINS_ALIQUOTA: 'cofinsRate',
  PIS_COFINS_BASE: 'pisCofinsBaseMode',
  IBS_UF_ALIQUOTA: 'ibsUfRate',
  IBS_MUN_ALIQUOTA: 'ibsMunRate',
  CBS_ALIQUOTA: 'cbsRate',
  IBS_REDUCAO: 'ibsReduction',
  CBS_REDUCAO: 'cbsReduction',
};

/** Os nomes que o contador escreve para a mesma coluna. */
const COLUMN_ALIASES: Record<string, FiscalCsvColumn> = {
  ALIQUOTA_ICMS: 'ICMS_ALIQUOTA',
  REDUCAO_BASE_ICMS: 'ICMS_REDUCAO_BASE',
  ALIQUOTA_FCP: 'FCP_ALIQUOTA',
  REDUCAO_BASE_FCP: 'FCP_REDUCAO_BASE',
  BENEFICIO_ICMS: 'ICMS_BENEFICIO',
  CST_PIS: 'PIS_CST',
  ALIQUOTA_PIS: 'PIS_ALIQUOTA',
  CST_COFINS: 'COFINS_CST',
  ALIQUOTA_COFINS: 'COFINS_ALIQUOTA',
  BASE_PIS_COFINS: 'PIS_COFINS_BASE',
  ALIQUOTA_IBS_UF: 'IBS_UF_ALIQUOTA',
  ALIQUOTA_IBS_MUN: 'IBS_MUN_ALIQUOTA',
  ALIQUOTA_CBS: 'CBS_ALIQUOTA',
  REDUCAO_IBS: 'IBS_REDUCAO',
  REDUCAO_CBS: 'CBS_REDUCAO',
  TIPO: 'TIPO',
  CATEGORIA: 'CATEGORIA',
  PRODUTO: 'PRODUTO',
  SKU: 'SKU',
  CODIGO: 'SKU',
  CODIGO_PRODUTO: 'SKU',
  NCM: 'NCM',
  CFOP: 'CFOP',
  CSOSN: 'CSOSN',
  CST_ICMS: 'CST_ICMS',
  CST: 'CST_ICMS',
  CEST: 'CEST',
  ORIGEM: 'ORIGEM',
  ORIGEM_MERCADORIA: 'ORIGEM',
  UNIDADE: 'UNIDADE',
  UN: 'UNIDADE',
  UNID: 'UNIDADE',
  CCLASSTRIB: 'CCLASSTRIB',
  CCLASS_TRIB: 'CCLASSTRIB',
  CLASSTRIB: 'CCLASSTRIB',
  CST_IBS_CBS: 'CST_IBS_CBS',
  CST_IBSCBS: 'CST_IBS_CBS',
  GTIN: 'GTIN',
  ICMS_ALIQUOTA: 'ICMS_ALIQUOTA',
  ICMS_REDUCAO_BASE: 'ICMS_REDUCAO_BASE',
  FCP_ALIQUOTA: 'FCP_ALIQUOTA',
  FCP_REDUCAO_BASE: 'FCP_REDUCAO_BASE',
  ICMS_BENEFICIO: 'ICMS_BENEFICIO',
  PIS_CST: 'PIS_CST',
  PIS_ALIQUOTA: 'PIS_ALIQUOTA',
  COFINS_CST: 'COFINS_CST',
  COFINS_ALIQUOTA: 'COFINS_ALIQUOTA',
  PIS_COFINS_BASE: 'PIS_COFINS_BASE',
  IBS_UF_ALIQUOTA: 'IBS_UF_ALIQUOTA',
  IBS_MUN_ALIQUOTA: 'IBS_MUN_ALIQUOTA',
  CBS_ALIQUOTA: 'CBS_ALIQUOTA',
  IBS_REDUCAO: 'IBS_REDUCAO',
  CBS_REDUCAO: 'CBS_REDUCAO',
  EAN: 'GTIN',
  CODIGO_DE_BARRAS: 'GTIN',
};

export type FiscalCsvRowKind = 'CATEGORY' | 'PRODUCT';

export type FiscalCsvRow = {
  /** Linha do arquivo onde o registro comeca (cabecalho = 1). */
  line: number;
  kind: FiscalCsvRowKind;
  categoryName: string | null;
  productName: string | null;
  sku: string | null;
  /** So os campos das colunas presentes; `null` = celula vazia (limpa). */
  codes: Partial<Record<ProductFiscalField, string | number | null>>;
};

export type FiscalCsvErrorCode =
  | 'CSV_EMPTY'
  | 'CSV_TOO_LARGE'
  | 'CSV_TOO_MANY_ROWS'
  | 'CSV_UNCLOSED_QUOTE'
  | 'CSV_TYPE_COLUMN_MISSING'
  | 'CSV_NO_CODE_COLUMNS'
  | 'CSV_DUPLICATE_COLUMN'
  | 'CSV_COLUMN_COUNT'
  | 'CSV_TYPE_INVALID'
  | 'CSV_CATEGORY_REQUIRED'
  | 'CSV_PRODUCT_REQUIRED'
  | 'CSV_GTIN_ON_CATEGORY'
  | 'CSV_FIELD_INVALID'
  | 'CSV_CATEGORY_NOT_FOUND'
  | 'CSV_CATEGORY_AMBIGUOUS'
  | 'CSV_PRODUCT_NOT_FOUND'
  | 'CSV_PRODUCT_AMBIGUOUS'
  /** O SKU casou com um produto de outro nome que o PRODUTO da linha. */
  | 'CSV_PRODUCT_MISMATCH'
  /** A CATEGORIA da linha PRODUTO nao e a do produto casado. */
  | 'CSV_CATEGORY_MISMATCH'
  | 'CSV_DUPLICATE_TARGET';

export type FiscalCsvIssue = {
  /** Linha do arquivo; 0 para erro do arquivo inteiro. */
  line: number;
  code: FiscalCsvErrorCode;
  column?: FiscalCsvColumn;
  field?: ProductFiscalField;
  reason?: FiscalFieldReason;
};

export type FiscalCsvParse = {
  sha256: string;
  delimiter: ';' | ',';
  columns: FiscalCsvColumn[];
  /**
   * Colunas do cabecalho que o MaWall nao conhece (ignoradas). Texto do
   * arquivo, nao confiavel: a tela mostra como texto puro.
   */
  ignoredColumns: string[];
  /** Os campos de codigo que este arquivo aplica. */
  codeFields: ProductFiscalField[];
  /** Linhas de dado do arquivo (sem o cabecalho e sem linha em branco). */
  dataRows: number;
  rows: FiscalCsvRow[];
  errors: FiscalCsvIssue[];
};

/** sha256 do texto como chegou: a tela confere que gravou o que mostrou. */
export function fiscalCsvSha256(text: string) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Dobra para comparar nomes: sem acento, minusculo, espacos simples. */
export function foldName(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

function headerKey(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '');
}

type RawRecord = { line: number; cells: string[] };

/**
 * Tokenizador RFC 4180 tolerante. Devolve os registros com a linha fisica em
 * que cada um comeca, ou `null` quando uma aspa abre e nunca fecha.
 */
function tokenize(text: string, delimiter: string): RawRecord[] | null {
  const records: RawRecord[] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  let line = 1;
  let recordLine = 1;
  let index = 0;

  const endRecord = () => {
    cells.push(cell);
    records.push({ line: recordLine, cells });
    cells = [];
    cell = '';
  };

  while (index < text.length) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 2;
          continue;
        }
        quoted = false;
        index += 1;
        continue;
      }
      if (char === '\r' || char === '\n') {
        // Quebra de linha dentro de aspas e parte da celula, e conta linha.
        if (char === '\r' && text[index + 1] === '\n') index += 1;
        cell += '\n';
        line += 1;
        index += 1;
        continue;
      }
      cell += char;
      index += 1;
      continue;
    }
    if (char === '"' && cell.trim().length === 0) {
      quoted = true;
      cell = '';
      index += 1;
      continue;
    }
    if (char === delimiter) {
      cells.push(cell);
      cell = '';
      index += 1;
      continue;
    }
    if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      endRecord();
      line += 1;
      recordLine = line;
      index += 1;
      continue;
    }
    cell += char;
    index += 1;
  }
  if (quoted) return null;
  if (cell.length > 0 || cells.length > 0) endRecord();
  return records;
}

/** `;` ou `,`: o que mais aparece FORA de aspas no cabecalho; empate e `;`. */
function detectDelimiter(headerLine: string): ';' | ',' {
  let semicolons = 0;
  let commas = 0;
  let quoted = false;
  for (const char of headerLine) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === ';') semicolons += 1;
    else if (!quoted && char === ',') commas += 1;
  }
  return commas > semicolons ? ',' : ';';
}

/** O nome da coluna ignorada, sem controle e cortado (texto nao confiavel). */
function ignoredColumnName(raw: string) {
  return raw
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, FISCAL_CSV_MAX_IGNORED_NAME);
}

function readKind(raw: string): FiscalCsvRowKind | null {
  const key = headerKey(raw);
  if (key === 'CATEGORIA' || key === 'CATEGORY') return 'CATEGORY';
  if (key === 'PRODUTO' || key === 'PRODUCT') return 'PRODUCT';
  return null;
}

export function parseFiscalCodesCsv(input: string): FiscalCsvParse {
  const sha256 = fiscalCsvSha256(input);
  const base = {
    sha256,
    delimiter: ';' as const,
    columns: [] as FiscalCsvColumn[],
    ignoredColumns: [] as string[],
    codeFields: [] as ProductFiscalField[],
    dataRows: 0,
    rows: [] as FiscalCsvRow[],
  };
  const fail = (code: FiscalCsvErrorCode): FiscalCsvParse => ({
    ...base,
    errors: [{ line: 0, code }],
  });

  if (Buffer.byteLength(input, 'utf8') > FISCAL_CSV_MAX_TEXT_BYTES) {
    return fail('CSV_TOO_LARGE');
  }

  let text = input.replace(/^\uFEFF/u, '');
  let lineOffset = 0;
  const separatorHint = /^sep=([;,])\s*(\r\n|\n|\r)/iu.exec(text);
  let forcedDelimiter: ';' | ',' | null = null;
  if (separatorHint) {
    forcedDelimiter = separatorHint[1] as ';' | ',';
    text = text.slice(separatorHint[0].length);
    lineOffset = 1;
  }
  if (text.trim().length === 0) return fail('CSV_EMPTY');

  const firstLine = text.split(/\r\n|\n|\r/u, 1)[0] ?? '';
  const delimiter = forcedDelimiter ?? detectDelimiter(firstLine);
  const tokenized = tokenize(text, delimiter);
  if (!tokenized) return { ...fail('CSV_UNCLOSED_QUOTE'), delimiter };

  const records = tokenized
    .map((record) => ({
      line: record.line + lineOffset,
      cells: record.cells.map((value) => value.trim()),
    }))
    .filter((record) => record.cells.some((value) => value.length > 0));
  if (records.length === 0) return { ...fail('CSV_EMPTY'), delimiter };

  const [header, ...data] = records;
  const errors: FiscalCsvIssue[] = [];
  const columnAt: Array<FiscalCsvColumn | null> = [];
  const columns: FiscalCsvColumn[] = [];
  const ignoredColumns: string[] = [];
  for (const raw of header.cells) {
    const column = COLUMN_ALIASES[headerKey(raw)] ?? null;
    if (column && columns.includes(column)) {
      errors.push({ line: header.line, code: 'CSV_DUPLICATE_COLUMN', column });
      columnAt.push(null);
      continue;
    }
    columnAt.push(column);
    if (column) columns.push(column);
    else if (raw.length > 0) {
      const name = ignoredColumnName(raw);
      if (
        name.length > 0 &&
        ignoredColumns.length < FISCAL_CSV_MAX_IGNORED_COLUMNS
      ) {
        ignoredColumns.push(name);
      }
    }
  }
  const codeFields = columns
    .map((column) => COLUMN_FIELD[column])
    .filter((field): field is ProductFiscalField => field !== undefined);
  const parsed = {
    ...base,
    delimiter,
    columns,
    ignoredColumns,
    codeFields,
    dataRows: data.length,
  };

  if (!columns.includes('TIPO')) {
    errors.push({ line: header.line, code: 'CSV_TYPE_COLUMN_MISSING' });
  }
  if (codeFields.length === 0) {
    errors.push({ line: header.line, code: 'CSV_NO_CODE_COLUMNS' });
  }
  if (errors.length > 0) return { ...parsed, errors };
  if (data.length > FISCAL_CSV_MAX_ROWS) {
    return { ...parsed, errors: [{ line: 0, code: 'CSV_TOO_MANY_ROWS' }] };
  }
  if (data.length === 0) {
    return { ...parsed, errors: [{ line: 0, code: 'CSV_EMPTY' }] };
  }

  const rows: FiscalCsvRow[] = [];
  for (const record of data) {
    // Celula a mais so conta quando tem conteudo: o Excel deixa `;` sobrando
    // no fim da linha.
    const extra = record.cells
      .slice(columnAt.length)
      .some((value) => value.length > 0);
    if (extra) {
      errors.push({ line: record.line, code: 'CSV_COLUMN_COUNT' });
      continue;
    }
    const cell = (column: FiscalCsvColumn) => {
      const index = columnAt.indexOf(column);
      const value = index >= 0 ? (record.cells[index] ?? '') : '';
      return value.length > 0 ? value : null;
    };

    const kind = readKind(cell('TIPO') ?? '');
    if (!kind) {
      errors.push({
        line: record.line,
        code: 'CSV_TYPE_INVALID',
        column: 'TIPO',
      });
      continue;
    }
    const categoryName = cell('CATEGORIA');
    const productName = cell('PRODUTO');
    const sku = cell('SKU');
    if (kind === 'CATEGORY' && !categoryName) {
      errors.push({
        line: record.line,
        code: 'CSV_CATEGORY_REQUIRED',
        column: 'CATEGORIA',
      });
      continue;
    }
    if (kind === 'PRODUCT' && !productName && !sku) {
      errors.push({
        line: record.line,
        code: 'CSV_PRODUCT_REQUIRED',
        column: 'PRODUTO',
      });
      continue;
    }

    const codes: FiscalCsvRow['codes'] = {};
    let rowValid = true;
    for (const column of columns) {
      const field = COLUMN_FIELD[column];
      if (!field) continue;
      if (field === 'gtin' && kind === 'CATEGORY') {
        if (cell(column)) {
          errors.push({
            line: record.line,
            code: 'CSV_GTIN_ON_CATEGORY',
            column,
          });
          rowValid = false;
        }
        continue;
      }
      const result = readFiscalField(field, cell(column) ?? '', 'spreadsheet');
      if ('error' in result) {
        errors.push({
          line: record.line,
          code: 'CSV_FIELD_INVALID',
          column,
          field,
          reason: result.error,
        });
        rowValid = false;
      } else {
        codes[field] = result.value;
      }
    }
    if (!rowValid) continue;
    rows.push({
      line: record.line,
      kind,
      categoryName,
      productName,
      sku,
      codes,
    });
  }

  return { ...parsed, rows, errors };
}
