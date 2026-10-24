import { emptyFiscalCodes, type FiscalCodes } from './fiscal-codes';
import {
  fiscalTaxIssues,
  fiscalTaxRulesValidity,
  fiscalTaxRulesYearSupported,
} from './fiscal-tax-rules';

const context = { state: 'SP', date: new Date('2026-10-21T15:00:00Z') };
const normal: FiscalCodes = {
  ...emptyFiscalCodes(),
  ncm: '21069090',
  cfop: '5102',
  cstIcms: '00',
  origin: 0,
  unit: 'UN',
  icmsRate: '18.0000',
  fcpRate: '0.0000',
  pisCst: '01',
  pisRate: '1.6500',
  cofinsCst: '01',
  cofinsRate: '7.6000',
  pisCofinsBaseMode: 'NET_OF_ICMS',
  cstIbsCbs: '000',
  cClassTrib: '000001',
  ibsUfRate: '0.1000',
  ibsMunRate: '0.0000',
  cbsRate: '0.9000',
};

describe('regras tributarias NFC-e compartilhadas entre prontidao e emissao', () => {
  it.each([
    ['SP', '2026-10-01T02:59:59Z', '2026-09-30', 'SUPPORTED'],
    ['SP', '2026-10-01T03:00:00Z', '2026-10-01', 'UPDATE_DUE'],
    ['SP', '2027-01-01T02:59:59Z', '2026-12-31', 'UPDATE_DUE'],
    ['SP', '2027-01-01T03:00:00Z', '2027-01-01', 'BLOCKED'],
    ['AC', '2027-01-01T04:59:59Z', '2026-12-31', 'UPDATE_DUE'],
    ['AC', '2027-01-01T05:00:00Z', '2027-01-01', 'BLOCKED'],
    ['MT', '2027-01-01T03:59:59Z', '2026-12-31', 'UPDATE_DUE'],
    ['MT', '2027-01-01T04:00:00Z', '2027-01-01', 'BLOCKED'],
    ['SP', '2028-01-01T12:00:00Z', '2028-01-01', 'BLOCKED'],
  ])(
    'vigencia em %s no instante %s usa o dia civil %s',
    (state, instant, day, status) => {
      const taxContext = { state, date: new Date(instant) };
      expect(fiscalTaxRulesValidity(taxContext)).toMatchObject({
        version: 'nfce-rtc-periods-20261023-v2',
        supportedThrough: '2026-12-31',
        changesFrom: '2027-01-01',
        emissionDate: day,
        status,
        owner: 'MAWALL',
      });
      expect(fiscalTaxRulesYearSupported(taxContext)).toBe(
        status !== 'BLOCKED',
      );
    },
  );

  it.each([1, 2, 3, 4])(
    'CRT %s fora da vigencia nao pede que o contador preencha parametros de 2026',
    (regime) => {
      expect(
        fiscalTaxIssues(emptyFiscalCodes(), regime, {
          state: 'SP',
          date: new Date('2027-01-01T12:00:00Z'),
        }),
      ).toEqual([
        regime === 3
          ? { field: 'cbsRate', reason: 'CBS_REFERENCE_RATE_PENDING' }
          : { field: 'cstIbsCbs', reason: 'RTC_2027_REGIME_RULES_PENDING' },
        { field: 'cstIbsCbs', reason: 'RTC_2027_CALCULATION_PENDING' },
      ]);
    },
  );

  it('aceita configuracao normal completa sem inferir aliquotas', () => {
    expect(fiscalTaxIssues(normal, 3, context)).toEqual([]);
    expect(
      fiscalTaxIssues({ ...normal, icmsRate: null }, 3, context),
    ).toContainEqual({
      field: 'icmsRate',
      reason: 'TAX_PARAMETER_REQUIRED',
    });
  });

  it.each(['101', '201', '202', '203'])(
    'CSOSN %s continua proibido mesmo com aliquotas',
    (csosn) => {
      expect(fiscalTaxIssues({ ...normal, csosn }, 1, context)).toContainEqual({
        field: 'csosn',
        reason: 'NFCE_ICMS_NOT_ALLOWED',
      });
    },
  );

  it.each(['10', '30', '50', '51', '70'])(
    'CST ICMS %s nao e liberado por cadastro completo',
    (cstIcms) => {
      expect(
        fiscalTaxIssues({ ...normal, cstIcms }, 3, context),
      ).toContainEqual({
        field: 'cstIcms',
        reason: 'NFCE_ICMS_NOT_ALLOWED',
      });
    },
  );

  it('confere CFOP conforme ICMS e limita a excecao 5949 ao RS, sem impor a NFC-e a regra CEST do modelo55', () => {
    expect(
      fiscalTaxIssues({ ...normal, cfop: '5405' }, 3, context),
    ).toContainEqual({
      field: 'cfop',
      reason: 'NFCE_CFOP_INCOMPATIBLE',
    });
    const st = {
      ...normal,
      cstIcms: '60',
      cfop: '5405',
      icmsRate: null,
      fcpRate: null,
    };
    expect(fiscalTaxIssues(st, 3, context)).toEqual([]);
    expect(fiscalTaxIssues({ ...st, cest: '1700100' }, 3, context)).toEqual([]);
    expect(
      fiscalTaxIssues({ ...normal, cfop: '5949' }, 3, context),
    ).toContainEqual({
      field: 'cfop',
      reason: 'NFCE_CFOP_INCOMPATIBLE',
    });
    expect(
      fiscalTaxIssues({ ...normal, cfop: '5949', cstIcms: '90' }, 3, {
        ...context,
        state: 'RS',
      }),
    ).toEqual([]);
  });

  it.each([
    ['RS', '90', '5949'],
    ['ES', '90', '5949'],
    ['SP', '40', '5949'],
    ['AM', '40', '5949'],
    ['CE', '90', '5405'],
  ])(
    'excecao regional %s CST%s CFOP%s nao e generalizada para outro CST',
    (state, cstIcms, cfop) => {
      expect(
        fiscalTaxIssues(
          {
            ...normal,
            cstIcms,
            cfop,
            ...(cstIcms === '40' ? { icmsRate: null, fcpRate: null } : {}),
          },
          3,
          { ...context, state },
        ),
      ).toEqual([]);
      expect(
        fiscalTaxIssues({ ...normal, cstIcms: '00', cfop }, 3, {
          ...context,
          state,
        }),
      ).toContainEqual({ field: 'cfop', reason: 'NFCE_CFOP_INCOMPATIBLE' });
    },
  );

  it('MEI modelo65 aceita apenas CSOSN102/300 e CFOP5102', () => {
    const mei = { ...emptyFiscalCodes(), csosn: '102', cfop: '5102' };
    expect(fiscalTaxIssues(mei, 4, context)).toEqual([]);
    expect(fiscalTaxIssues({ ...mei, csosn: '300' }, 4, context)).toEqual([]);
    expect(
      fiscalTaxIssues({ ...mei, csosn: '500', cfop: '5405' }, 4, context),
    ).toEqual(
      expect.arrayContaining([
        { field: 'csosn', reason: 'NFCE_ICMS_NOT_ALLOWED' },
        { field: 'cfop', reason: 'NFCE_CFOP_INCOMPATIBLE' },
      ]),
    );
  });

  it('CST20 exige reducao ICMS e base FCP explicitamente, sem copiar a reducao do ICMS', () => {
    const reduced = { ...normal, cstIcms: '20', fcpRate: '2.0000' };
    expect(fiscalTaxIssues(reduced, 3, context)).toEqual(
      expect.arrayContaining([
        { field: 'icmsBaseReduction', reason: 'TAX_PARAMETER_REQUIRED' },
        { field: 'fcpBaseReduction', reason: 'TAX_PARAMETER_REQUIRED' },
      ]),
    );
    expect(
      fiscalTaxIssues(
        {
          ...reduced,
          icmsBaseReduction: '50.0000',
          fcpBaseReduction: '0.0000',
        },
        3,
        context,
      ),
    ).toEqual([]);
  });

  it('CSOSN900 com FCP proprio nao suportado bloqueia, nunca omite o FCP', () => {
    expect(
      fiscalTaxIssues(
        {
          ...normal,
          csosn: '900',
          fcpRate: '2.0000',
          fcpBaseReduction: '0.0000',
        },
        1,
        context,
      ),
    ).toContainEqual({
      field: 'fcpRate',
      reason: 'TAX_COMBINATION_UNSUPPORTED',
    });
  });

  it.each(['pis', 'cofins'] as const)(
    'CST de %s por quantidade/ST nao passa como pronto',
    (tax) => {
      for (const cst of ['03', '05']) {
        expect(
          fiscalTaxIssues({ ...normal, [tax + 'Cst']: cst }, 3, context),
        ).toContainEqual({
          field: tax + 'Cst',
          reason: 'TAX_COMBINATION_UNSUPPORTED',
        });
      }
    },
  );

  it('CRT2 exige ICMS normal mas nao impoe regime federal normal nem IBS/CBS de CRT3', () => {
    const crt2 = {
      ...emptyFiscalCodes(),
      cstIcms: '00',
      cfop: '5102',
      icmsRate: '18.0000',
      fcpRate: '0.0000',
    };
    expect(fiscalTaxIssues(crt2, 2, context)).toEqual([]);
    expect(fiscalTaxIssues(crt2, 3, context)).toContainEqual({
      field: 'pisCst',
      reason: 'TAX_PARAMETER_REQUIRED',
    });
  });

  it('base das contribuicoes e CST sao obrigatorios para rate cobrada, zero continua uma escolha explicita', () => {
    expect(
      fiscalTaxIssues({ ...normal, pisCofinsBaseMode: null }, 3, context),
    ).toContainEqual({
      field: 'pisCofinsBaseMode',
      reason: 'TAX_PARAMETER_REQUIRED',
    });
    expect(
      fiscalTaxIssues({ ...normal, pisRate: '0.0000' }, 3, context),
    ).toEqual([]);
    expect(
      fiscalTaxIssues({ ...normal, pisCst: '07' }, 3, context),
    ).toContainEqual({
      field: 'pisRate',
      reason: 'TAX_PARAMETER_INAPPLICABLE',
    });
  });

  it('confere classificacao oficial, modelo NFC-e, grupo extra e reducoes', () => {
    expect(
      fiscalTaxIssues(
        {
          ...normal,
          cstIbsCbs: '200',
          cClassTrib: '200047',
          ibsReduction: '40.0000',
          cbsReduction: '40.0000',
        },
        3,
        context,
      ),
    ).toEqual([]);
    expect(
      fiscalTaxIssues(
        {
          ...normal,
          cstIbsCbs: '200',
          cClassTrib: '200047',
          ibsReduction: '60.0000',
          cbsReduction: '40.0000',
        },
        3,
        context,
      ),
    ).toContainEqual({
      field: 'ibsReduction',
      reason: 'IBS_CBS_REDUCTION_MISMATCH',
    });
    expect(
      fiscalTaxIssues(
        { ...normal, cstIbsCbs: '400', cClassTrib: '400001' },
        3,
        context,
      ),
    ).toContainEqual({
      field: 'cClassTrib',
      reason: 'IBS_CBS_CLASSIFICATION_INVALID',
    });
    expect(
      fiscalTaxIssues(
        { ...normal, cstIbsCbs: '620', cClassTrib: '620006' },
        3,
        context,
      ),
    ).toContainEqual({
      field: 'cClassTrib',
      reason: 'TAX_COMBINATION_UNSUPPORTED',
    });
  });

  it('recusa percentual IBS/CBS divergente e dados de 2026 usados em 2027', () => {
    expect(
      fiscalTaxIssues({ ...normal, ibsUfRate: '0.2000' }, 3, context),
    ).toContainEqual({
      field: 'ibsUfRate',
      reason: 'IBS_CBS_RATE_MISMATCH',
    });
    expect(
      fiscalTaxIssues(normal, 3, {
        ...context,
        date: new Date('2027-01-01T12:00:00Z'),
      }),
    ).toContainEqual({
      field: 'cstIbsCbs',
      reason: 'RTC_2027_CALCULATION_PENDING',
    });
    // UTC ja virou o ano, mas o XML no Acre ainda tem data civil de 2026.
    expect(
      fiscalTaxIssues(normal, 3, {
        state: 'AC',
        date: new Date('2027-01-01T04:59:59Z'),
      }),
    ).toEqual([]);
    expect(
      fiscalTaxIssues(normal, 3, {
        state: 'AC',
        date: new Date('2027-01-01T05:00:00Z'),
      }),
    ).toContainEqual({
      field: 'cstIbsCbs',
      reason: 'RTC_2027_CALCULATION_PENDING',
    });
  });

  it.each(['0.9000', '8.8000', '100.0000', null])(
    'CBS informada como %s nao substitui publicacao normativa para 2027',
    (cbsRate) => {
      const issues = fiscalTaxIssues(
        { ...normal, ibsUfRate: '0.0500', ibsMunRate: '0.0500', cbsRate },
        3,
        { ...context, date: new Date('2027-01-01T12:00:00Z') },
      );
      expect(issues).toEqual([
        { field: 'cbsRate', reason: 'CBS_REFERENCE_RATE_PENDING' },
        { field: 'cstIbsCbs', reason: 'RTC_2027_CALCULATION_PENDING' },
      ]);
    },
  );

  it('identifica as aliquotas IBS antigas em 2027 sem pedir PIS/COFINS de 2026', () => {
    const issues = fiscalTaxIssues(
      { ...normal, pisCst: null, cofinsCst: null },
      3,
      { ...context, date: new Date('2027-01-01T12:00:00Z') },
    );
    expect(issues).toEqual([
      { field: 'cbsRate', reason: 'CBS_REFERENCE_RATE_PENDING' },
      { field: 'cstIbsCbs', reason: 'RTC_2027_CALCULATION_PENDING' },
      { field: 'ibsUfRate', reason: 'IBS_CBS_RATE_MISMATCH' },
      { field: 'ibsMunRate', reason: 'IBS_CBS_RATE_MISMATCH' },
    ]);
  });

  it('nao pede aliquota CBS para CST410 mas preserva a revisao da emissao2027', () => {
    expect(
      fiscalTaxIssues(
        { ...emptyFiscalCodes(), cstIbsCbs: '410', cClassTrib: '410999' },
        3,
        { ...context, date: new Date('2027-01-01T12:00:00Z') },
      ),
    ).toEqual([{ field: 'cstIbsCbs', reason: 'RTC_2027_CALCULATION_PENDING' }]);
  });
});
