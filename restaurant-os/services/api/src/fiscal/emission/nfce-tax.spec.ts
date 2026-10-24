import { emptyFiscalCodes, type FiscalCodes } from '../fiscal-codes';
import { calculateNfceItemTaxes, NfceTaxCalculationError } from './nfce-tax';

const context = { state: 'SP', date: new Date('2026-10-23T12:00:00Z') };

const normal: FiscalCodes = {
  ...emptyFiscalCodes(),
  cstIcms: '00',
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

describe('calculo fiscal exato em centavos e aliquotas decimais', () => {
  it('deduz ICMS e contribuicoes antes do IBS/CBS: exemplo independente de 100 reais', () => {
    expect(calculateNfceItemTaxes(normal, 3, 10_000, context)).toMatchObject({
      icms_base_calculo: '100.00',
      icms_valor: '18.00',
      pis_base_calculo: '82.00',
      pis_valor: '1.35',
      cofins_base_calculo: '82.00',
      cofins_valor: '6.23',
      ibs_cbs_base_calculo: '74.42',
      ibs_uf_valor: '0.07',
      ibs_mun_valor: '0.00',
      ibs_valor_total: '0.07',
      cbs_valor: '0.67',
    });
  });

  it('bases de ICMS e FCP independentes; PIS/COFINS segue a escolha documentada', () => {
    const codes = {
      ...normal,
      cstIcms: '20',
      icmsBaseReduction: '50.0000',
      fcpRate: '2.0000',
      fcpBaseReduction: '0.0000',
      pisCofinsBaseMode: 'NET_OF_ICMS_FCP' as const,
    };
    expect(calculateNfceItemTaxes(codes, 3, 10_000, context)).toMatchObject({
      icms_base_calculo: '50.00',
      icms_valor: '9.00',
      fcp_base_calculo: '100.00',
      fcp_valor: '2.00',
      pis_base_calculo: '89.00',
      pis_valor: '1.47',
      cofins_valor: '6.76',
      ibs_cbs_base_calculo: '80.77',
      cbs_valor: '0.73',
    });
    expect(
      calculateNfceItemTaxes(
        { ...codes, pisCofinsBaseMode: 'GROSS' },
        3,
        10_000,
        context,
      ),
    ).toMatchObject({
      pis_base_calculo: '100.00',
      pis_valor: '1.65',
      cofins_valor: '7.60',
      ibs_cbs_base_calculo: '79.75',
    });
  });

  it('calcula CST200 com reducao40 sem alterar rate nominal nem usar ponto flutuante', () => {
    expect(
      calculateNfceItemTaxes(
        {
          ...normal,
          cstIbsCbs: '200',
          cClassTrib: '200047',
          ibsReduction: '40.0000',
          cbsReduction: '40.0000',
        },
        3,
        10_000,
        context,
      ),
    ).toMatchObject({
      ibs_uf_aliquota: '0.1000',
      ibs_uf_percentual_reducao_aliquota: '40.0000',
      ibs_uf_aliquota_efetiva: '0.0600',
      ibs_uf_valor: '0.04',
      cbs_aliquota_efetiva: '0.5400',
      cbs_valor: '0.40',
    });
  });

  it('arredonda exatamente meio centavo para cima e nao altera centavos abaixo do limite', () => {
    const codes = {
      ...emptyFiscalCodes(),
      cstIcms: '00',
      icmsRate: '50.0000',
      fcpRate: '0.0000',
    };
    expect(calculateNfceItemTaxes(codes, 2, 1, context).icms_valor).toBe(
      '0.01',
    );
    expect(
      calculateNfceItemTaxes({ ...codes, icmsRate: '49.9999' }, 2, 1, context)
        .icms_valor,
    ).toBe('0.00');
    expect(
      calculateNfceItemTaxes(
        { ...codes, icmsRate: '100.0000' },
        2,
        Number.MAX_SAFE_INTEGER,
        context,
      ).icms_valor,
    ).toBe('90071992547409.91');
  });

  it('nao cria grupo de valores para CST410 ou contribuições sem tributacao', () => {
    const result = calculateNfceItemTaxes(
      {
        ...normal,
        cstIcms: '41',
        pisCst: '07',
        cofinsCst: '07',
        cstIbsCbs: '410',
        cClassTrib: '410999',
      },
      3,
      100,
      context,
    );
    expect(result).toEqual({
      pis_situacao_tributaria: '07',
      cofins_situacao_tributaria: '07',
      ibs_cbs_situacao_tributaria: '410',
      ibs_cbs_classificacao_tributaria: '410999',
    });
  });

  it('nunca envia base negativa quando parametros individualmente validos sao inconsistentes entre si', () => {
    expect(() =>
      calculateNfceItemTaxes(
        { ...normal, pisCofinsBaseMode: 'GROSS', pisRate: '100.0000' },
        3,
        10000,
        context,
      ),
    ).toThrow(NfceTaxCalculationError);
  });

  it.each(['0.9000', '8.8000', null])(
    'bloqueia calculo2027 com CBS %s mesmo se o chamador pular a validacao',
    (cbsRate) => {
      expect(() =>
        calculateNfceItemTaxes(
          { ...normal, ibsUfRate: '0.0500', ibsMunRate: '0.0500', cbsRate },
          3,
          10000,
          { ...context, date: new Date('2027-01-01T03:00:00Z') },
        ),
      ).toThrow('CBS_REFERENCE_RATE_PENDING');
    },
  );

  it.each([
    ['SP', '2027-01-01T03:00:00Z'],
    ['MT', '2027-01-01T04:00:00Z'],
    ['AC', '2027-01-01T05:00:00Z'],
  ])('calculo respeita virada civil da UF %s', (state, midnight) => {
    const date = new Date(midnight);
    expect(
      calculateNfceItemTaxes(normal, 3, 10000, {
        state,
        date: new Date(date.getTime() - 1),
      }).cbs_valor,
    ).toBe('0.67');
    expect(() =>
      calculateNfceItemTaxes(normal, 3, 10000, { state, date }),
    ).toThrow('RTC_2027_CALCULATION_PENDING');
  });

  it('recusa contexto ausente, data invalida e UF desconhecida', () => {
    for (const invalid of [
      undefined,
      { date: new Date('invalid'), state: 'SP' },
      { date: context.date, state: 'ZZ' },
    ]) {
      expect(() =>
        calculateNfceItemTaxes(
          normal,
          3,
          10000,
          invalid as unknown as typeof context,
        ),
      ).toThrow('Fiscal issuance date and UF are required');
    }
  });
});
