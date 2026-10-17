import { readFiscalIssuanceCeiling } from './fiscal-issuance-ceiling';
import {
  cityBelongsToState,
  crossProfileErrors,
  defaultFiscalProfile,
  isValidCnpj,
  missingProfileFields,
  normalizeCnpj,
  readProfilePatch,
  REQUIRED_PROFILE_FIELDS,
} from './fiscal-profile-rules';

describe('o emitente da nota (regras do cadastro fiscal)', () => {
  it('confere o CNPJ numerico e o alfanumerico pelo modulo 11 da Receita', () => {
    // O exemplo oficial do CNPJ alfanumerico (IN RFB 2.229/2024).
    expect(isValidCnpj('12ABC34501DE35')).toBe(true);
    expect(isValidCnpj('11222333000181')).toBe(true);
    expect(isValidCnpj(normalizeCnpj('11.222.333/0001-81'))).toBe(true);
    expect(isValidCnpj(normalizeCnpj('12.abc.345/01de-35'))).toBe(true);

    expect(isValidCnpj('12ABC34501DE36')).toBe(false);
    expect(isValidCnpj('11222333000182')).toBe(false);
    expect(isValidCnpj('12ABC34501DE3A')).toBe(false);
    // Catorze iguais passam no modulo 11 e nao sao CNPJ.
    expect(isValidCnpj('00000000000000')).toBe(false);
  });

  it('casa o municipio com a UF pelo prefixo IBGE', () => {
    expect(cityBelongsToState('3550308', 'SP')).toBe(true);
    expect(cityBelongsToState('3304557', 'RJ')).toBe(true);
    expect(cityBelongsToState('3550308', 'RJ')).toBe(false);
    expect(cityBelongsToState('3550308', 'XX')).toBe(false);
  });

  it('le so os campos presentes, normaliza e deixa null limpar', () => {
    const { patch, errors } = readProfilePatch({
      cnpj: '11.222.333/0001-81',
      stateRegistration: '123.456.789.110',
      taxRegime: 1,
      legalName: '  Cantina   da Praca  LTDA ',
      addressPostalCode: '01310-100',
      state: 'sp',
      tradeName: null,
      addressComplement: '',
    });
    expect(errors).toEqual([]);
    expect(patch).toEqual({
      cnpj: '11222333000181',
      stateRegistration: '123456789110',
      taxRegime: 1,
      legalName: 'Cantina da Praca LTDA',
      addressPostalCode: '01310100',
      state: 'SP',
      tradeName: null,
      addressComplement: null,
    });
    expect('cityName' in patch).toBe(false);
  });

  it('recusa cada campo fora do formato com o motivo, sem gravar nenhum', () => {
    const { patch, errors } = readProfilePatch({
      cnpj: '11222333000182',
      stateRegistration: 'ISENTO',
      taxRegime: 5,
      legalName: 'X',
      addressPostalCode: '0131010',
      cityIbgeCode: '355030',
      state: 'XX',
      nfceSeries: 890,
      sefazEnvironment: 'TESTE',
      serviceFeeMode: 'GORJETA',
    });
    expect(patch).toEqual({});
    expect(errors).toEqual([
      { field: 'cnpj', reason: 'CNPJ_INVALID' },
      { field: 'stateRegistration', reason: 'STATE_REGISTRATION_FORMAT' },
      { field: 'taxRegime', reason: 'TAX_REGIME_RANGE' },
      { field: 'legalName', reason: 'TEXT_TOO_SHORT' },
      { field: 'addressPostalCode', reason: 'POSTAL_CODE_FORMAT' },
      { field: 'cityIbgeCode', reason: 'CITY_IBGE_FORMAT' },
      { field: 'state', reason: 'STATE_UNKNOWN' },
      { field: 'nfceSeries', reason: 'NFCE_SERIES_RANGE' },
      { field: 'sefazEnvironment', reason: 'SEFAZ_ENVIRONMENT_UNKNOWN' },
      { field: 'serviceFeeMode', reason: 'LINE_MODE_UNKNOWN' },
    ]);
  });

  it('recusa caractere de controle no texto e aceita o espaco que o Excel cola', () => {
    const { patch, errors } = readProfilePatch({
      legalName: 'Cantina\u0000 da Praca',
      tradeName: 'Cantina\u007f',
      addressDistrict: 'Bela\tVista\r\n',
      cityName: 'Sao\u00a0Paulo',
    });
    expect(errors).toEqual([
      { field: 'legalName', reason: 'TEXT_INVALID' },
      { field: 'tradeName', reason: 'TEXT_INVALID' },
    ]);
    // Tab, quebra e espaco duro sao espaco: viram um so, nada e recusado.
    expect(patch).toEqual({
      addressDistrict: 'Bela Vista',
      cityName: 'Sao Paulo',
    });
  });

  it('o tamanho e do servico, com motivo (o DTO nao recusa sem codigo)', () => {
    expect(readProfilePatch({ legalName: 'X'.repeat(500) }).errors).toEqual([
      { field: 'legalName', reason: 'TEXT_TOO_LONG' },
    ]);
  });

  it('as linhas sem produto: so as tres chaves, codigos no mesmo crivo do item', () => {
    expect(
      readProfilePatch({
        nonProductLineCodes: {
          SERVICE_FEE: { ncm: '0000.0000', cfop: '5102', unit: 'un' },
        },
      }),
    ).toEqual({
      patch: {
        nonProductLineCodes: {
          SERVICE_FEE: { ncm: '00000000', cfop: '5102', unit: 'UN' },
        },
      },
      errors: [],
    });
    expect(
      readProfilePatch({
        nonProductLineCodes: {
          GORJETA: { ncm: '00000000' },
          DELIVERY_FEE: { cfop: '6102' },
          RESIDUAL: { ncm: '00000000', aliquota: 7 },
        },
      }).errors,
    ).toEqual([
      { field: 'nonProductLineCodes', reason: 'LINE_CODES_INVALID' },
      {
        field: 'nonProductLineCodes.DELIVERY_FEE',
        reason: 'LINE_CODES_INVALID',
        codeField: 'cfop',
        codeReason: 'CFOP_NOT_INTERNAL_SALE',
      },
      { field: 'nonProductLineCodes.RESIDUAL', reason: 'LINE_CODES_INVALID' },
    ]);
  });

  it('cruza os campos sobre o resultado final: UF do municipio e ITEM com codigos', () => {
    const base = defaultFiscalProfile();
    expect(
      crossProfileErrors({ ...base, cityIbgeCode: '3550308', state: 'RJ' }),
    ).toEqual([{ field: 'cityIbgeCode', reason: 'CITY_STATE_MISMATCH' }]);
    expect(crossProfileErrors({ ...base, serviceFeeMode: 'ITEM' })).toEqual([
      { field: 'serviceFeeMode', reason: 'LINE_CODES_REQUIRED' },
    ]);
    expect(
      crossProfileErrors({
        ...base,
        serviceFeeMode: 'ITEM',
        nonProductLineCodes: { SERVICE_FEE: { ncm: '00000000' } },
      }),
    ).toEqual([]);
  });

  it('o perfil vazio lista tudo o que falta; o completo, nada', () => {
    expect(missingProfileFields(null)).toEqual([...REQUIRED_PROFILE_FIELDS]);
    expect(
      missingProfileFields({
        cnpj: '11222333000181',
        stateRegistration: '123456789110',
        taxRegime: 1,
        legalName: 'Cantina da Praca LTDA',
        addressStreet: 'Avenida Paulista',
        addressNumber: '1000',
        addressDistrict: 'Bela Vista',
        addressPostalCode: '01310100',
        cityIbgeCode: '3550308',
        cityName: 'Sao Paulo',
        state: '  ',
      }),
    ).toEqual(['state']);
  });
});

describe('o teto global da nota (D9)', () => {
  const config = (values: Record<string, string>) => ({
    get: <T>(key: string) => values[key] as T | undefined,
  });

  it('fecha por padrao: sem variavel nada liga e producao nao entra', () => {
    expect(readFiscalIssuanceCeiling(config({}))).toEqual({
      open: false,
      environment: 'homologation',
      productionAllowed: false,
    });
    expect(readFiscalIssuanceCeiling(undefined).open).toBe(false);
  });

  it('homologacao aberta nao libera a SEFAZ de producao', () => {
    expect(
      readFiscalIssuanceCeiling(
        config({
          NFCE_ISSUANCE_ENABLED: 'true',
          NFCE_ISSUANCE_ENV: 'homologation',
          NFCE_CERTIFICATION_STATE: 'HOMOLOGATION_CERTIFIED',
        }),
      ),
    ).toEqual({
      open: true,
      environment: 'homologation',
      productionAllowed: false,
    });
  });

  it('so producao certificada e ligada libera producao', () => {
    const production = {
      NFCE_ISSUANCE_ENABLED: 'true',
      NFCE_ISSUANCE_ENV: 'production',
      NFCE_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
    };
    expect(
      readFiscalIssuanceCeiling(config(production)).productionAllowed,
    ).toBe(true);
    expect(
      readFiscalIssuanceCeiling(
        config({ ...production, NFCE_CERTIFICATION_STATE: 'UNVERIFIED' }),
      ).productionAllowed,
    ).toBe(false);
    expect(
      readFiscalIssuanceCeiling(
        config({ ...production, NFCE_ISSUANCE_ENABLED: 'false' }),
      ).productionAllowed,
    ).toBe(false);
  });
});
