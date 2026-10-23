import {
  fiscalTaxPeriod,
  fiscalTaxRuleDay,
  isFiscalTaxPeriodIssue,
} from './fiscal-tax-period';

describe('registro temporal da RTC, independente da configuracao do contribuinte', () => {
  const forDay = (day: string, taxRegime = 3) =>
    fiscalTaxPeriod({
      state: 'SP',
      date: new Date(`${day}T12:00:00Z`),
      taxRegime,
    });

  it('preserva os parametros publicados de 2026', () => {
    expect(forDay('2026-12-31')).toEqual({
      periodId: 'RTC_2026',
      effectiveFrom: '2026-01-01',
      effectiveThrough: '2026-12-31',
      rates: { ibsUf: '0.1000', ibsMun: '0.0000', cbs: '0.9000' },
      contributions: 'PIS_COFINS_2026',
      totalComposition: 'RTC_INFORMATIONAL_2026',
      blockers: [],
    });
  });

  it.each(['2027-01-01', '2028-12-31'])(
    'publicacao de IBS nao inventa CBS nem habilita emissao em %s',
    (day) => {
      expect(forDay(day)).toEqual({
        periodId: 'RTC_2027_2028',
        effectiveFrom: '2027-01-01',
        effectiveThrough: '2028-12-31',
        rates: { ibsUf: '0.0500', ibsMun: '0.0500', cbs: null },
        contributions: 'ENDED_2027',
        totalComposition: 'RTC_INCLUDED_IN_PRODUCT',
        blockers: [
          { reason: 'CBS_REFERENCE_RATE_PENDING', owner: 'REGULATOR' },
          { reason: 'RTC_2027_CALCULATION_PENDING', owner: 'MAWALL' },
        ],
      });
    },
  );

  it.each([1, 2, 4])(
    'CRT%s nao herda automaticamente a matriz do CRT3',
    (crt) => {
      expect(forDay('2027-01-01', crt).blockers).toEqual([
        { reason: 'RTC_2027_REGIME_RULES_PENDING', owner: 'REGULATOR' },
        { reason: 'RTC_2027_CALCULATION_PENDING', owner: 'MAWALL' },
      ]);
    },
  );

  it('nao projeta aliquotas transitorias para 2029', () => {
    expect(forDay('2029-01-01')).toMatchObject({
      periodId: 'NOT_IMPLEMENTED',
      rates: { ibsUf: null, ibsMun: null, cbs: null },
      blockers: [{ reason: 'RTC_PERIOD_NOT_IMPLEMENTED', owner: 'MAWALL' }],
    });
  });

  it('nao atribui a matriz de2026 a uma data historica anterior', () => {
    expect(forDay('2025-12-31')).toMatchObject({
      periodId: 'NOT_IMPLEMENTED',
      rates: { ibsUf: null, ibsMun: null, cbs: null },
      blockers: [{ reason: 'RTC_PERIOD_NOT_IMPLEMENTED', owner: 'MAWALL' }],
    });
  });

  it('respostas mutadas por consumidores nao modificam o registro legal', () => {
    const result = forDay('2027-01-01');
    result.rates.cbs = '8.8000';
    result.blockers.length = 0;
    expect(forDay('2027-01-01').rates.cbs).toBeNull();
    expect(forDay('2027-01-01').blockers).toHaveLength(2);
  });

  it('separa pendencias de periodo dos erros de preenchimento', () => {
    expect(isFiscalTaxPeriodIssue('CBS_REFERENCE_RATE_PENDING')).toBe(true);
    expect(isFiscalTaxPeriodIssue('TAX_PARAMETER_REQUIRED')).toBe(false);
  });

  it.each([
    { state: 'ZZ', date: new Date('2027-01-01T03:00:00Z') },
    { state: null, date: new Date('2027-01-01T03:00:00Z') },
    { state: 'SP', date: new Date('invalid') },
  ])('contexto invalido nao inventa data civil ou matriz', (context) => {
    expect(fiscalTaxRuleDay(context)).toBeUndefined();
    expect(fiscalTaxPeriod(context)).toMatchObject({
      periodId: 'NOT_IMPLEMENTED',
      rates: { ibsUf: null, ibsMun: null, cbs: null },
      blockers: [{ reason: 'TAX_ISSUANCE_CONTEXT_INVALID', owner: 'MAWALL' }],
    });
  });
});
