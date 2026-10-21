/**
 * OS CODIGOS FISCAIS DO ITEM, sem Nest e sem Prisma (nota fiscal, passo F1).
 *
 * Aqui mora o FORMATO dos codigos e parametros que o contador confirma,
 * a heranca campo a campo da categoria para o produto (D7) e a lista do que
 * falta para um produto sair na nota. A escolha tributaria e do contador;
 * o calculo deterministico fica em emission/nfce-tax.ts.
 *
 * As regras de formato sao as MESMAS das CHECKs da migracao
 * `20261016140100_cadastro_fiscal` (`*_codes_check`): o servico recusa antes,
 * com codigo e frase, para que o banco nunca precise recusar com 500.
 *
 * Um so lugar para a tela (PUT da categoria e do produto) e para o CSV do
 * contador: os dois caminhos aceitam e recusam exatamente o mesmo.
 */

/** Os codigos que a categoria e o produto guardam, na ordem do leiaute. */
export const FISCAL_CODE_FIELDS = [
  'ncm',
  'cfop',
  'csosn',
  'cstIcms',
  'cest',
  'origin',
  'unit',
  'cClassTrib',
  'cstIbsCbs',
  'icmsRate',
  'icmsBaseReduction',
  'fcpRate',
  'fcpBaseReduction',
  'icmsBenefitCode',
  'pisCst',
  'pisRate',
  'cofinsCst',
  'cofinsRate',
  'pisCofinsBaseMode',
  'ibsUfRate',
  'ibsMunRate',
  'cbsRate',
  'ibsReduction',
  'cbsReduction',
] as const;

/** Percentuais fornecidos pelo contador, em pontos percentuais (18 = 18%). */
export const FISCAL_RATE_FIELDS = [
  'icmsRate',
  'icmsBaseReduction',
  'fcpRate',
  'fcpBaseReduction',
  'pisRate',
  'cofinsRate',
  'ibsUfRate',
  'ibsMunRate',
  'cbsRate',
  'ibsReduction',
  'cbsReduction',
] as const;
export type FiscalRateField = (typeof FISCAL_RATE_FIELDS)[number];
export type FiscalTaxParameters = Partial<
  Record<
    | FiscalRateField
    | 'icmsBenefitCode'
    | 'pisCst'
    | 'cofinsCst'
    | 'pisCofinsBaseMode',
    string | null
  >
>;

export type FiscalCodeField = (typeof FISCAL_CODE_FIELDS)[number];

/** O produto guarda tambem o GTIN (codigo de barras), que nunca e herdado. */
export type ProductFiscalField = FiscalCodeField | 'gtin';

export type FiscalCodes = FiscalTaxParameters & {
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
  cstIcms: string | null;
  cest: string | null;
  origin: number | null;
  unit: string | null;
  cClassTrib: string | null;
  cstIbsCbs: string | null;
};

export type ProductFiscalCodes = FiscalCodes & { gtin: string | null };

/** Os codigos validos, na ordem do leiaute (mesmas listas da CHECK). */
export const CSOSN_VALUES = [
  '101',
  '102',
  '103',
  '201',
  '202',
  '203',
  '300',
  '400',
  '500',
  '900',
] as const;

export const CST_ICMS_VALUES = [
  '00',
  '02',
  '10',
  '15',
  '20',
  '30',
  '40',
  '41',
  '50',
  '51',
  '53',
  '60',
  '61',
  '70',
  '90',
] as const;

/**
 * Motivo de recusa de UM campo. A tela traduz pelo motivo; o servidor nunca
 * manda texto livre do contador de volta para a tela.
 */
export type FiscalFieldReason =
  | 'NCM_FORMAT'
  | 'CFOP_FORMAT'
  | 'CFOP_NOT_INTERNAL_SALE'
  | 'CSOSN_UNKNOWN'
  | 'CST_ICMS_UNKNOWN'
  | 'CEST_FORMAT'
  | 'ORIGIN_RANGE'
  | 'UNIT_FORMAT'
  | 'CCLASSTRIB_FORMAT'
  | 'CST_IBS_CBS_FORMAT'
  | 'GTIN_FORMAT'
  | 'TAX_RATE_FORMAT'
  | 'TAX_RATE_RANGE'
  | 'CONTRIBUTION_CST_UNKNOWN'
  | 'CONTRIBUTION_BASE_MODE_UNKNOWN'
  | 'ICMS_BENEFIT_FORMAT'
  | 'NOT_TEXT';

export type FiscalFieldError = {
  field: ProductFiscalField;
  reason: FiscalFieldReason;
};

/**
 * Como ler o que veio:
 *  - `strict` (a tela): so tira pontuacao e espaco ("2202.10.00" e o NCM
 *    22021000, "5.102" e o CFOP 5102);
 *  - `spreadsheet` (o CSV do contador): alem disso devolve o ZERO A ESQUERDA
 *    que a planilha come. O Excel abre "04069000" (queijo) como o numero
 *    4069000, e o contador exporta assim sem ver; um NCM de 7 digitos nao
 *    existe, entao o unico significado possivel e o zero perdido. So vale para
 *    os codigos de tamanho fixo cujo valor pode comecar por zero, e so ate
 *    onde o codigo devolvido PODE existir (ver `SPREADSHEET_PAD`): nunca se
 *    inventa codigo.
 */
export type FiscalCodeReading = 'strict' | 'spreadsheet';

/**
 * Quantos zeros a planilha pode ter comido, campo a campo:
 *  - NCM e CEST: no maximo UM. Nenhum NCM comeca por "00" (os capitulos vao
 *    de 01 a 97) e nenhum CEST tambem (os segmentos vao de 01 a 28). Um NCM de
 *    6 digitos e o codigo SH truncado, nao zero perdido: recusa.
 *  - CST do ICMS: ate dois ("0" e o "00", "2" e o "02"); a lista fecha o resto.
 *  - CST do IBS/CBS e cClassTrib (que comeca pelo CST): os unicos CST do
 *    IBS/CBS que comecam por zero sao 000, 010 e 011, entao o zero so volta
 *    quando o codigo devolvido comeca por um deles ("1" e o cClassTrib 000001,
 *    "10001" e o 010001; "1001" seria o 001001, que nao existe: recusa).
 */
type SpreadsheetPad = { size: number; maxZeros: number; prefixes?: string[] };

const IBS_CBS_CST_WITH_LEADING_ZERO = ['000', '010', '011'];

const SPREADSHEET_PAD: Partial<Record<FiscalCodeField, SpreadsheetPad>> = {
  ncm: { size: 8, maxZeros: 1 },
  cest: { size: 7, maxZeros: 1 },
  cstIcms: { size: 2, maxZeros: 2 },
  cClassTrib: {
    size: 6,
    maxZeros: 5,
    prefixes: IBS_CBS_CST_WITH_LEADING_ZERO,
  },
  cstIbsCbs: {
    size: 3,
    maxZeros: 2,
    prefixes: IBS_CBS_CST_WITH_LEADING_ZERO,
  },
};

function digitsOnly(value: string) {
  return value.replace(/[\s.\-/]/gu, '');
}

function padded(
  field: FiscalCodeField,
  digits: string,
  reading: FiscalCodeReading,
) {
  const pad = SPREADSHEET_PAD[field];
  if (reading !== 'spreadsheet' || pad === undefined) return digits;
  if (!/^[0-9]+$/u.test(digits) || digits.length >= pad.size) return digits;
  if (pad.size - digits.length > pad.maxZeros) return digits;
  const restored = digits.padStart(pad.size, '0');
  // Fora dos prefixos possiveis, devolve como veio: o formato recusa.
  if (pad.prefixes && !pad.prefixes.some((p) => restored.startsWith(p))) {
    return digits;
  }
  return restored;
}

type FieldResult<T> = { value: T | null } | { error: FiscalFieldReason };

/**
 * Le UM campo. `undefined` e `null` e texto vazio viram `null` ("nao
 * informado": no produto, herda da categoria).
 */
export function readFiscalField(
  field: ProductFiscalField,
  raw: unknown,
  reading: FiscalCodeReading = 'strict',
): FieldResult<string | number> {
  if (raw === undefined || raw === null) return { value: null };
  if (field === 'origin') return readOrigin(raw);
  if (typeof raw !== 'string') return { error: 'NOT_TEXT' };
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { value: null };

  if ((FISCAL_RATE_FIELDS as readonly string[]).includes(field)) {
    return readFiscalRate(trimmed);
  }
  if (field === 'pisCofinsBaseMode') {
    return ['NET_OF_ICMS', 'NET_OF_ICMS_FCP', 'GROSS'].includes(trimmed)
      ? { value: trimmed }
      : { error: 'CONTRIBUTION_BASE_MODE_UNKNOWN' };
  }
  if (field === 'icmsBenefitCode') {
    return /^[A-Z0-9]{8,10}$/u.test(trimmed)
      ? { value: trimmed }
      : { error: 'ICMS_BENEFIT_FORMAT' };
  }
  if (field === 'pisCst' || field === 'cofinsCst') {
    const cst = reading === 'spreadsheet' ? trimmed.padStart(2, '0') : trimmed;
    return [
      '01',
      '02',
      '03',
      '04',
      '05',
      '06',
      '07',
      '08',
      '09',
      '49',
      '99',
    ].includes(cst)
      ? { value: cst }
      : { error: 'CONTRIBUTION_CST_UNKNOWN' };
  }

  if (field === 'unit') {
    const unit = trimmed.toUpperCase();
    return /^[A-Z0-9]{1,6}$/u.test(unit)
      ? { value: unit }
      : { error: 'UNIT_FORMAT' };
  }
  if (field === 'gtin') {
    const gtin = digitsOnly(trimmed);
    // "SEM GTIN" e o que a nota leva quando nao ha codigo de barras: na
    // planilha do contador ele aparece escrito, e significa coluna vazia.
    if (/^SEM\s*GTIN$/iu.test(trimmed)) return { value: null };
    // Tamanho e digito verificador: a SEFAZ recusa o GTIN com DV errado, e o
    // erro de digitacao (ou o GTIN que o Excel cortou) so apareceria na
    // primeira nota.
    return /^([0-9]{8}|[0-9]{12,14})$/u.test(gtin) && gtinCheckDigitOk(gtin)
      ? { value: gtin }
      : { error: 'GTIN_FORMAT' };
  }

  const digits = padded(field, digitsOnly(trimmed), reading);
  switch (field) {
    case 'ncm':
      return /^[0-9]{8}$/u.test(digits)
        ? { value: digits }
        : { error: 'NCM_FORMAT' };
    case 'cfop':
      if (!/^[0-9]{4}$/u.test(digits)) return { error: 'CFOP_FORMAT' };
      // NFC-e e sempre venda dentro da UF: CFOP de saida interna, 5xxx.
      return digits.startsWith('5')
        ? { value: digits }
        : { error: 'CFOP_NOT_INTERNAL_SALE' };
    case 'csosn':
      return (CSOSN_VALUES as readonly string[]).includes(digits)
        ? { value: digits }
        : { error: 'CSOSN_UNKNOWN' };
    case 'cstIcms':
      return (CST_ICMS_VALUES as readonly string[]).includes(digits)
        ? { value: digits }
        : { error: 'CST_ICMS_UNKNOWN' };
    case 'cest':
      return /^[0-9]{7}$/u.test(digits)
        ? { value: digits }
        : { error: 'CEST_FORMAT' };
    case 'cClassTrib':
      return /^[0-9]{6}$/u.test(digits)
        ? { value: digits }
        : { error: 'CCLASSTRIB_FORMAT' };
    case 'cstIbsCbs':
      return /^[0-9]{3}$/u.test(digits)
        ? { value: digits }
        : { error: 'CST_IBS_CBS_FORMAT' };
  }
  return { error: 'NOT_TEXT' };
}

/** Decimal exato: nunca aceita expoente, sinal, arredondamento ou separador de milhar. */
export function readFiscalRate(raw: string): FieldResult<string> {
  if (!/^\d{1,3}(?:[.,]\d{1,4})?$/u.test(raw))
    return { error: 'TAX_RATE_FORMAT' };
  const [whole, fraction = ''] = raw.replace(',', '.').split('.');
  const scaled = BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0'));
  if (scaled > 1_000_000n) return { error: 'TAX_RATE_RANGE' };
  return { value: `${Number(whole)}.${fraction.padEnd(4, '0')}` };
}

/**
 * Digito verificador GS1 (GTIN-8, 12, 13 e 14): da direita para a esquerda,
 * sem o ultimo digito, os pesos alternam 3 e 1; o DV completa a soma ate o
 * proximo multiplo de 10.
 */
export function gtinCheckDigitOk(gtin: string) {
  const digits = [...gtin].map(Number);
  const check = digits.pop();
  let sum = 0;
  digits.reverse().forEach((digit, index) => {
    sum += digit * (index % 2 === 0 ? 3 : 1);
  });
  return (10 - (sum % 10)) % 10 === check;
}

function readOrigin(raw: unknown): FieldResult<number> {
  const text =
    typeof raw === 'number'
      ? String(raw)
      : typeof raw === 'string'
        ? raw.trim()
        : null;
  if (text === null) return { error: 'ORIGIN_RANGE' };
  if (text.length === 0) return { value: null };
  return /^[0-8]$/u.test(text)
    ? { value: Number(text) }
    : { error: 'ORIGIN_RANGE' };
}

/**
 * Le um conjunto de codigos. So os campos de `fields` entram no resultado (o
 * CSV aplica so as colunas que existem no cabecalho); os outros nao aparecem.
 */
export function readFiscalCodes<F extends ProductFiscalField>(
  input: Partial<Record<F, unknown>>,
  fields: readonly F[],
  reading: FiscalCodeReading = 'strict',
): {
  codes: Partial<Record<F, string | number | null>>;
  errors: FiscalFieldError[];
} {
  const codes: Partial<Record<F, string | number | null>> = {};
  const errors: FiscalFieldError[] = [];
  for (const field of fields) {
    const result = readFiscalField(field, input[field], reading);
    if ('error' in result) errors.push({ field, reason: result.error });
    else codes[field] = result.value;
  }
  return { codes, errors };
}

export function emptyFiscalCodes(): FiscalCodes {
  return {
    ncm: null,
    cfop: null,
    csosn: null,
    cstIcms: null,
    cest: null,
    origin: null,
    unit: null,
    cClassTrib: null,
    cstIbsCbs: null,
    icmsRate: null,
    icmsBaseReduction: null,
    fcpRate: null,
    fcpBaseReduction: null,
    icmsBenefitCode: null,
    pisCst: null,
    pisRate: null,
    cofinsCst: null,
    cofinsRate: null,
    pisCofinsBaseMode: null,
    ibsUfRate: null,
    ibsMunRate: null,
    cbsRate: null,
    ibsReduction: null,
    cbsReduction: null,
  };
}

/** Codigos e parametros tributarios de uma categoria, produto ou linha vazia. */
export function pickFiscalCodes(
  row: Partial<Record<FiscalCodeField, unknown>> | null | undefined,
): FiscalCodes {
  const codes = emptyFiscalCodes();
  if (!row) return codes;
  for (const field of FISCAL_CODE_FIELDS) {
    const value = row[field];
    if (field === 'origin') {
      codes.origin = typeof value === 'number' ? value : null;
    } else {
      codes[field] = typeof value === 'string' ? value.trim() || null : null;
    }
  }
  return codes;
}

export function hasAnyFiscalCode(
  codes: Partial<Record<ProductFiscalField, unknown>>,
) {
  return Object.values(codes).some(
    (value) => value !== null && value !== undefined,
  );
}

/**
 * A HERANCA, campo a campo (D7): o campo vazio do produto vem da categoria.
 * `inherited` diz quais vieram da categoria, para a tela mostrar "herdado de
 * Bebidas" ao lado de cada um.
 */
export function effectiveFiscalCodes(
  product: Partial<Record<FiscalCodeField, unknown>> | null | undefined,
  category: Partial<Record<FiscalCodeField, unknown>> | null | undefined,
): { codes: FiscalCodes; inherited: FiscalCodeField[] } {
  const own = pickFiscalCodes(product);
  const parent = pickFiscalCodes(category);
  const codes = emptyFiscalCodes();
  const inherited: FiscalCodeField[] = [];
  for (const field of FISCAL_CODE_FIELDS) {
    if (own[field] != null) {
      setCode(codes, field, own[field]);
    } else if (parent[field] != null) {
      setCode(codes, field, parent[field]);
      inherited.push(field);
    }
  }
  return { codes, inherited };
}

function setCode(
  codes: FiscalCodes,
  field: FiscalCodeField,
  value: string | number | null,
) {
  (codes as Record<FiscalCodeField, string | number | null>)[field] = value;
}

/**
 * O QUE O ITEM PRECISA TER para sair na nota, pelo regime da filial (CRT):
 *  - sempre: NCM, CFOP, origem e unidade;
 *  - CSOSN so no Simples (1) e no MEI (4): o leiaute aceita CSOSN apenas com
 *    CRT 1 ou 4, e a SEFAZ recusa com outro CRT;
 *  - CST do ICMS no regime normal (3) e no Simples com excesso de sublimite
 *    (2), que recolhe o ICMS pelo regime normal;
 *  - so no regime normal (3): cClassTrib e CST do IBS/CBS, obrigatorios desde
 *    03/08/2026 (NT 2025.002). No Simples (1 e 2) e no MEI so em 2027, com
 *    nota tecnica propria (fatos externos E2).
 * Regime ainda nao informado conta como Simples (a maioria dos restaurantes),
 * e a prontidao acusa o regime que falta no emitente.
 * CEST e opcional aqui: so existe para mercadoria com substituicao tributaria,
 * e quem sabe e o contador.
 */
export function requiredFiscalFields(
  taxRegime: number | null | undefined,
): FiscalCodeField[] {
  if (taxRegime === 3) {
    return [
      'ncm',
      'cfop',
      'cstIcms',
      'origin',
      'unit',
      'cClassTrib',
      'cstIbsCbs',
    ];
  }
  if (taxRegime === 2) {
    return ['ncm', 'cfop', 'cstIcms', 'origin', 'unit'];
  }
  return ['ncm', 'cfop', 'csosn', 'origin', 'unit'];
}

export function missingFiscalFields(
  codes: FiscalCodes,
  taxRegime: number | null | undefined,
): FiscalCodeField[] {
  return requiredFiscalFields(taxRegime).filter(
    (field) => codes[field] === null,
  );
}

/** Igualdade dos codigos de `fields` entre o que esta gravado e o que chegou. */
export function sameFiscalCodes<F extends ProductFiscalField>(
  current: Partial<Record<F, unknown>> | null | undefined,
  next: Partial<Record<F, unknown>>,
  fields: readonly F[],
) {
  return fields.every(
    (field) => normalized(current?.[field]) === normalized(next[field]),
  );
}

/** Os campos de `fields` que mudam do gravado para o que chegou. */
export function changedFiscalFields<F extends ProductFiscalField>(
  current: Partial<Record<F, unknown>> | null | undefined,
  next: Partial<Record<F, unknown>>,
  fields: readonly F[],
): F[] {
  return fields.filter(
    (field) => normalized(current?.[field]) !== normalized(next[field]),
  );
}

function normalized(value: unknown) {
  if (value === undefined || value === null) return null;
  // `Char(n)` volta do banco com espaco a direita quando o valor e menor.
  return typeof value === 'string' ? value.trim() || null : value;
}
