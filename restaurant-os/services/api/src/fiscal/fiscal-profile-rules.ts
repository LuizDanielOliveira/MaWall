import {
  FISCAL_CODE_FIELDS,
  readFiscalCodes,
  type FiscalCodeField,
  type FiscalFieldError,
} from './fiscal-codes';

/**
 * O EMITENTE DA NOTA, sem Nest e sem Prisma (nota fiscal, passo F1).
 *
 * As mesmas regras das CHECKs de `BranchFiscalProfile` (migracao
 * `20261016140100_cadastro_fiscal`), conferidas ANTES do banco para que a tela
 * receba um codigo e uma frase, e nunca o 500 de uma CHECK violada.
 */

export const BRAZILIAN_STATES = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
] as const;

export type BrazilianState = (typeof BRAZILIAN_STATES)[number];

/** Codigo IBGE de cada UF: os dois primeiros digitos do codigo do municipio. */
export const STATE_IBGE_PREFIX: Record<BrazilianState, string> = {
  RO: '11',
  AC: '12',
  AM: '13',
  RR: '14',
  PA: '15',
  AP: '16',
  TO: '17',
  MA: '21',
  PI: '22',
  CE: '23',
  RN: '24',
  PB: '25',
  PE: '26',
  AL: '27',
  SE: '28',
  BA: '29',
  MG: '31',
  ES: '32',
  RJ: '33',
  SP: '35',
  PR: '41',
  SC: '42',
  RS: '43',
  MS: '50',
  MT: '51',
  GO: '52',
  DF: '53',
};

export function isBrazilianState(value: unknown): value is BrazilianState {
  return (
    typeof value === 'string' &&
    (BRAZILIAN_STATES as readonly string[]).includes(value)
  );
}

/** O municipio pertence a UF? (mesma regra da `_city_state_check`). */
export function cityBelongsToState(cityIbgeCode: string, state: string) {
  return (
    isBrazilianState(state) &&
    cityIbgeCode.slice(0, 2) === STATE_IBGE_PREFIX[state]
  );
}

/**
 * O CNPJ, inclusive o ALFANUMERICO (IN RFB 2.229/2024, desde julho de 2026):
 * doze posicoes de digito ou letra maiuscula e dois digitos verificadores.
 * Modulo 11 de sempre, com cada posicao valendo o codigo ASCII menos 48 (o
 * digito vale ele mesmo; "A" vale 17). A mesma conta da `_cnpj_check`.
 */
export function normalizeCnpj(raw: string) {
  return raw.replace(/[\s./-]/gu, '').toUpperCase();
}

export function isValidCnpj(cnpj: string) {
  if (!/^[0-9A-Z]{12}[0-9]{2}$/u.test(cnpj)) return false;
  if (/^(.)\1{13}$/u.test(cnpj)) return false;
  const value = (index: number) => cnpj.charCodeAt(index) - 48;
  const digit = (length: number) => {
    const weights =
      length === 12
        ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce(
      (total, weight, index) => total + value(index) * weight,
      0,
    );
    return ((11 - (sum % 11)) % 11) % 10;
  };
  return digit(12) === value(12) && digit(13) === value(13);
}

/** Linhas da conta que nao sao produto (`*_line_mode_check`). */
export const NON_PRODUCT_LINE_MODES = [
  'OMIT',
  'OTHER_EXPENSES',
  'ITEM',
] as const;
export type NonProductLineMode = (typeof NON_PRODUCT_LINE_MODES)[number];

export const NON_PRODUCT_LINES = {
  serviceFeeMode: 'SERVICE_FEE',
  deliveryFeeMode: 'DELIVERY_FEE',
  residualLineMode: 'RESIDUAL',
} as const;

export type NonProductLineKey =
  (typeof NON_PRODUCT_LINES)[keyof typeof NON_PRODUCT_LINES];

export const SEFAZ_ENVIRONMENTS = ['HOMOLOGACAO', 'PRODUCAO'] as const;
export type SefazEnvironment = (typeof SEFAZ_ENVIRONMENTS)[number];

/** O que o PUT do perfil pode gravar. O resto (empresa na Focus, certificado,
 * ligar) e do assistente do passo F6. */
export type FiscalProfileFields = {
  cnpj: string | null;
  stateRegistration: string | null;
  taxRegime: number | null;
  legalName: string | null;
  tradeName: string | null;
  addressStreet: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  addressDistrict: string | null;
  addressPostalCode: string | null;
  cityIbgeCode: string | null;
  cityName: string | null;
  state: string | null;
  nfceSeries: number;
  sefazEnvironment: SefazEnvironment;
  serviceFeeMode: NonProductLineMode;
  deliveryFeeMode: NonProductLineMode;
  residualLineMode: NonProductLineMode;
  nonProductLineCodes: Partial<
    Record<
      NonProductLineKey,
      Partial<Record<FiscalCodeField, string | number | null>>
    >
  > | null;
};

export type FiscalProfileField = keyof FiscalProfileFields;

export const FISCAL_PROFILE_FIELDS = [
  'cnpj',
  'stateRegistration',
  'taxRegime',
  'legalName',
  'tradeName',
  'addressStreet',
  'addressNumber',
  'addressComplement',
  'addressDistrict',
  'addressPostalCode',
  'cityIbgeCode',
  'cityName',
  'state',
  'nfceSeries',
  'sefazEnvironment',
  'serviceFeeMode',
  'deliveryFeeMode',
  'residualLineMode',
  'nonProductLineCodes',
] as const satisfies readonly FiscalProfileField[];

/**
 * O EMITENTE COMPLETO para a nota sair: os campos que a
 * `BranchFiscalProfile_enabled_check` exige do cadastro (nome fantasia e
 * complemento sao opcionais no leiaute). A empresa na Focus e o certificado
 * tambem sao exigidos para ligar, mas vem do assistente do F6.
 */
export const REQUIRED_PROFILE_FIELDS = [
  'cnpj',
  'stateRegistration',
  'taxRegime',
  'legalName',
  'addressStreet',
  'addressNumber',
  'addressDistrict',
  'addressPostalCode',
  'cityIbgeCode',
  'cityName',
  'state',
] as const satisfies readonly FiscalProfileField[];

export type ProfileFieldReason =
  | 'CNPJ_INVALID'
  | 'STATE_REGISTRATION_FORMAT'
  | 'TAX_REGIME_RANGE'
  | 'TEXT_TOO_SHORT'
  | 'TEXT_TOO_LONG'
  /** Caractere de controle (NUL e afins): o banco e a SEFAZ recusam. */
  | 'TEXT_INVALID'
  | 'POSTAL_CODE_FORMAT'
  | 'CITY_IBGE_FORMAT'
  | 'STATE_UNKNOWN'
  | 'CITY_STATE_MISMATCH'
  | 'NFCE_SERIES_RANGE'
  | 'SEFAZ_ENVIRONMENT_UNKNOWN'
  | 'LINE_MODE_UNKNOWN'
  | 'LINE_CODES_REQUIRED'
  | 'LINE_CODES_INVALID'
  | 'NOT_TEXT';

export type ProfileFieldError = {
  field: string;
  reason: ProfileFieldReason;
  codeField?: FiscalCodeField;
  codeReason?: FiscalFieldError['reason'];
};

const TEXT_LIMITS: Partial<Record<FiscalProfileField, [number, number]>> = {
  legalName: [2, 60],
  tradeName: [1, 60],
  addressStreet: [2, 60],
  addressNumber: [1, 60],
  addressComplement: [1, 60],
  addressDistrict: [2, 60],
  cityName: [2, 60],
};

/**
 * Le o que o PUT mandou. So os campos PRESENTES no corpo mudam (o cadastro e
 * salvo aos poucos); `null` limpa o campo. Devolve os valores normalizados e
 * os erros de formato de cada campo.
 */
export function readProfilePatch(input: Record<string, unknown>): {
  patch: Partial<FiscalProfileFields>;
  errors: ProfileFieldError[];
} {
  const patch: Partial<FiscalProfileFields> = {};
  const errors: ProfileFieldError[] = [];
  const set = <K extends FiscalProfileField>(
    field: K,
    value: FiscalProfileFields[K],
  ) => {
    patch[field] = value;
  };

  for (const field of FISCAL_PROFILE_FIELDS) {
    if (!(field in input) || input[field] === undefined) continue;
    const raw = input[field];

    if (field === 'nonProductLineCodes') {
      const result = readLineCodes(raw);
      if ('error' in result) errors.push(...result.error);
      else set('nonProductLineCodes', result.value);
      continue;
    }
    if (field === 'taxRegime') {
      if (raw === null) set('taxRegime', null);
      else if (Number.isInteger(raw) && Number(raw) >= 1 && Number(raw) <= 4)
        set('taxRegime', Number(raw));
      else errors.push({ field, reason: 'TAX_REGIME_RANGE' });
      continue;
    }
    if (field === 'nfceSeries') {
      // Serie: 890 a 999 sao reservadas (nota avulsa e contingencia SCAN).
      if (Number.isInteger(raw) && Number(raw) >= 0 && Number(raw) <= 889)
        set('nfceSeries', Number(raw));
      else errors.push({ field, reason: 'NFCE_SERIES_RANGE' });
      continue;
    }
    if (field === 'sefazEnvironment') {
      if (
        typeof raw === 'string' &&
        (SEFAZ_ENVIRONMENTS as readonly string[]).includes(raw)
      )
        set('sefazEnvironment', raw as SefazEnvironment);
      else errors.push({ field, reason: 'SEFAZ_ENVIRONMENT_UNKNOWN' });
      continue;
    }
    if (field in NON_PRODUCT_LINES) {
      if (
        typeof raw === 'string' &&
        (NON_PRODUCT_LINE_MODES as readonly string[]).includes(raw)
      )
        set(field as keyof typeof NON_PRODUCT_LINES, raw as NonProductLineMode);
      else errors.push({ field, reason: 'LINE_MODE_UNKNOWN' });
      continue;
    }

    // Os campos de texto: `null` ou texto vazio limpam.
    if (raw === null) {
      set(field, null);
      continue;
    }
    if (typeof raw !== 'string') {
      errors.push({ field, reason: 'NOT_TEXT' });
      continue;
    }
    const text = raw.trim().replace(/\s+/gu, ' ');
    if (text.length === 0) {
      set(field, null);
      continue;
    }
    // O espaco ja virou espaco simples; o controle que sobra (NUL, ESC...) o
    // Postgres recusa no TEXT com 500, e a nota nao tem onde mostrar.
    if (/\p{Cc}/u.test(text)) {
      errors.push({ field, reason: 'TEXT_INVALID' });
      continue;
    }
    switch (field) {
      case 'cnpj': {
        const cnpj = normalizeCnpj(text);
        if (isValidCnpj(cnpj)) set('cnpj', cnpj);
        else errors.push({ field, reason: 'CNPJ_INVALID' });
        break;
      }
      case 'stateRegistration': {
        // So digitos: a Focus recebe a IE como numero, e o emitente da NFC-e
        // e contribuinte do ICMS ("ISENTO" nao cabe).
        const digits = text.replace(/[\s./-]/gu, '');
        if (/^[0-9]{2,14}$/u.test(digits)) set('stateRegistration', digits);
        else errors.push({ field, reason: 'STATE_REGISTRATION_FORMAT' });
        break;
      }
      case 'addressPostalCode': {
        const digits = text.replace(/\D/gu, '');
        if (digits.length === 8) set('addressPostalCode', digits);
        else errors.push({ field, reason: 'POSTAL_CODE_FORMAT' });
        break;
      }
      case 'cityIbgeCode': {
        if (/^[0-9]{7}$/u.test(text)) set('cityIbgeCode', text);
        else errors.push({ field, reason: 'CITY_IBGE_FORMAT' });
        break;
      }
      case 'state': {
        const state = text.toUpperCase();
        if (isBrazilianState(state)) set('state', state);
        else errors.push({ field, reason: 'STATE_UNKNOWN' });
        break;
      }
      default: {
        const limits = TEXT_LIMITS[field];
        if (!limits) break;
        if (text.length < limits[0])
          errors.push({ field, reason: 'TEXT_TOO_SHORT' });
        else if (text.length > limits[1])
          errors.push({ field, reason: 'TEXT_TOO_LONG' });
        else set(field as 'legalName', text);
      }
    }
  }
  return { patch, errors };
}

function readLineCodes(
  raw: unknown,
):
  | { value: FiscalProfileFields['nonProductLineCodes'] }
  | { error: ProfileFieldError[] } {
  if (raw === null) return { value: null };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      error: [{ field: 'nonProductLineCodes', reason: 'LINE_CODES_INVALID' }],
    };
  }
  const known = Object.values(NON_PRODUCT_LINES) as string[];
  const value: NonNullable<FiscalProfileFields['nonProductLineCodes']> = {};
  const errors: ProfileFieldError[] = [];
  for (const [line, codes] of Object.entries(raw as Record<string, unknown>)) {
    if (!known.includes(line) || !codes || typeof codes !== 'object') {
      errors.push({
        field: 'nonProductLineCodes',
        reason: 'LINE_CODES_INVALID',
      });
      continue;
    }
    const extra = Object.keys(codes).filter(
      (key) => !(FISCAL_CODE_FIELDS as readonly string[]).includes(key),
    );
    if (extra.length > 0) {
      errors.push({
        field: `nonProductLineCodes.${line}`,
        reason: 'LINE_CODES_INVALID',
      });
      continue;
    }
    const read = readFiscalCodes(
      codes as Partial<Record<FiscalCodeField, unknown>>,
      FISCAL_CODE_FIELDS,
    );
    for (const error of read.errors) {
      errors.push({
        field: `nonProductLineCodes.${line}`,
        reason: 'LINE_CODES_INVALID',
        codeField: error.field as FiscalCodeField,
        codeReason: error.reason,
      });
    }
    // So os codigos informados; a linha vazia nao vale como codigo.
    const filled = Object.fromEntries(
      Object.entries(read.codes).filter(([, code]) => code !== null),
    );
    value[line as NonProductLineKey] = filled;
  }
  return errors.length > 0 ? { error: errors } : { value };
}

/**
 * As regras que dependem de MAIS de um campo, sobre o resultado final (o
 * gravado com o patch por cima): municipio da UF, e linha em `ITEM` com os
 * codigos daquela linha.
 */
export function crossProfileErrors(
  merged: FiscalProfileFields,
): ProfileFieldError[] {
  const errors: ProfileFieldError[] = [];
  if (
    merged.cityIbgeCode &&
    merged.state &&
    !cityBelongsToState(merged.cityIbgeCode, merged.state)
  ) {
    errors.push({ field: 'cityIbgeCode', reason: 'CITY_STATE_MISMATCH' });
  }
  for (const [modeField, line] of Object.entries(NON_PRODUCT_LINES) as Array<
    [keyof typeof NON_PRODUCT_LINES, NonProductLineKey]
  >) {
    if (merged[modeField] !== 'ITEM') continue;
    const codes = merged.nonProductLineCodes?.[line];
    if (!codes || Object.keys(codes).length === 0) {
      errors.push({ field: modeField, reason: 'LINE_CODES_REQUIRED' });
    }
  }
  return errors;
}

export function missingProfileFields(
  profile:
    | Partial<Record<(typeof REQUIRED_PROFILE_FIELDS)[number], unknown>>
    | null
    | undefined,
): Array<(typeof REQUIRED_PROFILE_FIELDS)[number]> {
  return REQUIRED_PROFILE_FIELDS.filter((field) => {
    const value = profile?.[field];
    // `Char(n)` volta do banco com espaco a direita; so espaco e vazio.
    return (
      value === null ||
      value === undefined ||
      (typeof value === 'string' && value.trim().length === 0)
    );
  });
}

/** O perfil que ainda nao existe: o mesmo default das colunas do banco. */
export function defaultFiscalProfile(): FiscalProfileFields {
  return {
    cnpj: null,
    stateRegistration: null,
    taxRegime: null,
    legalName: null,
    tradeName: null,
    addressStreet: null,
    addressNumber: null,
    addressComplement: null,
    addressDistrict: null,
    addressPostalCode: null,
    cityIbgeCode: null,
    cityName: null,
    state: null,
    nfceSeries: 1,
    sefazEnvironment: 'HOMOLOGACAO',
    serviceFeeMode: 'OMIT',
    deliveryFeeMode: 'OTHER_EXPENSES',
    residualLineMode: 'OTHER_EXPENSES',
    nonProductLineCodes: null,
  };
}
