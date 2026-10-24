import { goldenJson } from '../../../test/provider-harness';
import {
  HOMOLOGATION_ITEM_TEXT,
  NFCE_BUILD_ERROR,
  NfceBuildError,
  buildNfceBody,
  isValidCpf,
  type NfceBuildErrorCode,
  type NfceEmitter,
  type NfceProductLine,
  type NfceSale,
} from './nfce-payload';

type BodyGolden = { origem: string; corpo: Record<string, unknown> };

function golden(name: string) {
  return goldenJson<BodyGolden>('focus-nfe', name);
}

/** Byte a byte: as chaves na ordem do leiaute, os valores como texto. */
function sameBytes(body: unknown, name: string) {
  return JSON.stringify(body) === JSON.stringify(golden(name).corpo);
}

const REF = 'mw11111111aaaa4bbb8ccc000000000001';

const SIMPLES_SP: NfceEmitter = {
  cnpj: '11.222.333/0001-81',
  taxRegime: 1,
  state: 'SP',
  sefazEnvironment: 'PRODUCAO',
  serviceFeeMode: 'OTHER_EXPENSES',
  deliveryFeeMode: 'OTHER_EXPENSES',
  residualLineMode: 'OTHER_EXPENSES',
  nonProductLineCodes: null,
};

const LANCHES = {
  ncm: '21069090',
  cfop: '5102',
  csosn: '102',
  origin: 0,
  unit: 'UN',
};

const BEBIDAS = {
  ncm: '20091200',
  cfop: '5405',
  csosn: '500',
  cest: '1700100',
  origin: 0,
  unit: 'UN',
};

function burger(overrides: Partial<NfceProductLine> = {}): NfceProductLine {
  return {
    kind: 'PRODUCT',
    productId: '6f1c2a10-0000-4000-8000-000000000001',
    sku: 'XBURGER',
    description: 'X-Burger',
    quantity: 2,
    totalCents: 5000,
    productCodes: { ncm: '16025000', gtin: '7891000315507' },
    categoryCodes: LANCHES,
    ...overrides,
  };
}

/** Cenario A: mesa, Simples, dinheiro com troco e Point Mini vinculada. */
function mesa(overrides: Partial<NfceSale> = {}): NfceSale {
  return {
    ref: REF,
    issuedAt: new Date('2026-10-16T23:15:00.000Z'),
    channel: 'DINE_IN',
    origin: 'INTERNAL',
    emitter: SIMPLES_SP,
    lines: [
      burger(),
      {
        kind: 'PRODUCT',
        productId: '6f1c2a10-0000-4000-8000-000000000002',
        sku: null,
        description: 'Suco de laranja',
        quantity: 1,
        totalCents: 1000,
        productCodes: null,
        categoryCodes: BEBIDAS,
      },
    ],
    serviceFeeCents: 600,
    discountCents: 500,
    payments: [
      { method: 'CASH', amountCents: 2100, changeCents: 900 },
      {
        method: 'DEBIT_MACHINE',
        amountCents: 4000,
        card: {
          provider: 'mercadopago',
          brand: 'debvisa',
          authorizationCode: '123456',
          acquirerReference: '000123456789',
        },
      },
    ],
    recipient: { taxId: '529.982.247-25', name: 'Maria Silva' },
    ...overrides,
  };
}

const NORMAL_MT: NfceEmitter = {
  cnpj: '12345678000195',
  taxRegime: 3,
  state: 'MT',
  sefazEnvironment: 'PRODUCAO',
  serviceFeeMode: 'OMIT',
  deliveryFeeMode: 'ITEM',
  residualLineMode: 'OTHER_EXPENSES',
  nonProductLineCodes: {
    DELIVERY_FEE: {
      ncm: '21069090',
      cfop: '5102',
      cstIcms: '41',
      origin: 0,
      unit: 'UN',
      cClassTrib: '410999',
      cstIbsCbs: '410',
      pisCst: '07',
      cofinsCst: '07',
    },
  },
};

const ENDERECO = {
  street: 'Rua das Flores',
  number: '100',
  complement: 'Apto 2',
  district: 'Centro',
  cityName: 'Cuiaba',
  cityIbgeCode: '5103403',
  state: 'mt',
  postalCode: '78005-000',
};

/** Cenario B: entrega, regime normal, Pix dinamico com endToEndId. */
function entrega(overrides: Partial<NfceSale> = {}): NfceSale {
  return {
    ref: REF,
    issuedAt: new Date('2026-10-16T23:15:00.000Z'),
    channel: 'DELIVERY',
    origin: 'PUBLIC_LINK',
    emitter: NORMAL_MT,
    lines: [
      {
        kind: 'PRODUCT',
        productId: '6f1c2a10-0000-4000-8000-000000000003',
        sku: 'PIZZA-CAL',
        description: 'Pizza calabresa',
        quantity: 1,
        totalCents: 7990,
        productCodes: null,
        categoryCodes: {
          ncm: '19059090',
          cfop: '5102',
          cstIcms: '90',
          origin: 0,
          unit: 'UN',
          cClassTrib: '000001',
          cstIbsCbs: '000',
          icmsRate: '18.0000',
          fcpRate: '0.0000',
          pisCst: '01',
          pisRate: '1.6500',
          cofinsCst: '01',
          cofinsRate: '7.6000',
          pisCofinsBaseMode: 'NET_OF_ICMS',
          ibsUfRate: '0.1000',
          ibsMunRate: '0.0000',
          cbsRate: '0.9000',
        },
      },
      {
        kind: 'PRODUCT',
        productId: '6f1c2a10-0000-4000-8000-000000000004',
        sku: 'REFRI-LATA',
        description: 'Refrigerante lata',
        quantity: 2,
        totalCents: 1200,
        productCodes: null,
        categoryCodes: {
          ncm: '22021000',
          cfop: '5405',
          cstIcms: '60',
          cest: '0300700',
          origin: 0,
          unit: 'UN',
          cClassTrib: '000001',
          cstIbsCbs: '000',
          pisCst: '04',
          cofinsCst: '04',
          ibsUfRate: '0.1000',
          ibsMunRate: '0.0000',
          cbsRate: '0.9000',
        },
      },
      { kind: 'DELIVERY_FEE', description: 'Taxa de entrega', totalCents: 800 },
    ],
    serviceFeeCents: 0,
    discountCents: 0,
    payments: [
      {
        method: 'PIX_ONLINE',
        amountCents: 9990,
        pix: {
          provider: 'mercadopago',
          endToEndId: 'E18236120202610161915s0123456789',
        },
      },
    ],
    recipient: {
      taxId: '111.444.777-35',
      name: 'Joao Souza',
      address: ENDERECO,
    },
    ...overrides,
  };
}

const SIMPLES_EXCESSO_HOMOLOG: NfceEmitter = {
  cnpj: '11222333000181',
  taxRegime: 2,
  state: 'SP',
  sefazEnvironment: 'HOMOLOGACAO',
  serviceFeeMode: 'OMIT',
  deliveryFeeMode: 'OTHER_EXPENSES',
  residualLineMode: 'OTHER_EXPENSES',
  nonProductLineCodes: null,
};

/** Cenario C: balcao, homologacao, servico fora da nota, vale e Smart. */
function balcao(overrides: Partial<NfceSale> = {}): NfceSale {
  return {
    ref: REF,
    issuedAt: new Date('2026-10-16T15:00:00.000Z'),
    channel: 'COUNTER',
    origin: 'INTERNAL',
    emitter: SIMPLES_EXCESSO_HOMOLOG,
    lines: [
      {
        kind: 'PRODUCT',
        productId: '6f1c2a10-0000-4000-8000-000000000005',
        sku: 'PF-DIA',
        description: 'Prato do dia',
        quantity: 3,
        totalCents: 10000,
        productCodes: null,
        categoryCodes: {
          ncm: '21069090',
          cfop: '5102',
          cstIcms: '41',
          origin: 0,
          unit: 'UN',
        },
      },
      {
        kind: 'RESIDUAL',
        description: 'Outros valores do canal',
        totalCents: 150,
      },
    ],
    serviceFeeCents: 1000,
    discountCents: 0,
    payments: [
      { method: 'COURTESY', amountCents: 500 },
      { method: 'VOUCHER', amountCents: 3000 },
      { method: 'PENDING', amountCents: 200 },
      {
        method: 'CARD_TERMINAL_CREDIT',
        amountCents: 7650,
        card: {
          provider: 'mercadopago',
          brand: 'master',
          authorizationCode: '987654',
        },
      },
    ],
    recipient: null,
    ...overrides,
  };
}

function buildError(sale: NfceSale): NfceBuildError {
  try {
    buildNfceBody(sale);
  } catch (error) {
    if (error instanceof NfceBuildError) return error;
    throw error;
  }
  throw new Error('O montador devia ter recusado.');
}

function expectRefusal(sale: NfceSale, code: NfceBuildErrorCode) {
  const error = buildError(sale);
  expect(error.code).toBe(code);
  return error;
}

describe('montador da NFC-e no formato da Focus NFe', () => {
  it.each([1, 2, 3, 4])(
    'CRT %s recusa o periodo antes de exigir configuracao tributaria de itens',
    (taxRegime) => {
      const error = expectRefusal(
        mesa({
          issuedAt: new Date('2027-01-01T03:00:00Z'),
          emitter: { ...SIMPLES_SP, taxRegime },
          lines: [burger({ categoryCodes: null, productCodes: null })],
        }),
        NFCE_BUILD_ERROR.TAX_PERIOD_BLOCKED,
      );
      expect(error.detail).toEqual({
        taxRulesVersion: 'nfce-rtc-periods-20261023-v2',
        supportedThrough: '2026-12-31',
        emissionDate: '2027-01-01',
        fields: [
          taxRegime === 3
            ? 'CBS_REFERENCE_RATE_PENDING'
            : 'RTC_2027_REGIME_RULES_PENDING',
          'RTC_2027_CALCULATION_PENDING',
        ],
      });
    },
  );

  it.each([
    ['SP', '2027-01-01T02:59:59Z', '2027-01-01T03:00:00Z'],
    ['MT', '2027-01-01T03:59:59Z', '2027-01-01T04:00:00Z'],
    ['AC', '2027-01-01T04:59:59Z', '2027-01-01T05:00:00Z'],
  ])(
    'emissao em %s preserva total e arredondamento de 2026 ate a virada civil',
    (state, before, after) => {
      const emitter = { ...SIMPLES_SP, state };
      const body = buildNfceBody(mesa({ emitter, issuedAt: new Date(before) }));
      expect(body.totalCents).toBe(6100);
      expect(body.body.data_emissao).toContain('2026-12-31T23:59:59');
      expectRefusal(
        mesa({ emitter, issuedAt: new Date(after) }),
        NFCE_BUILD_ERROR.TAX_PERIOD_BLOCKED,
      );
    },
  );

  it('mesa no Simples com servico, desconto, troco e Point Mini: o corpo e o golden byte a byte', () => {
    const result = buildNfceBody(mesa());
    expect(
      sameBytes(result.body, 'nfce-corpo-mesa-simples-dinheiro-mini.json'),
    ).toBe(true);
    expect(result.totalCents).toBe(6100);
    expect(result.presenceIndicator).toBe(1);
    expect(result.recipientTaxId).toBe('52998224725');
    expect(result.adjustments).toEqual([]);
  });

  it('entrega no regime normal com Pix dinamico e taxa como item: o corpo e o golden byte a byte', () => {
    const result = buildNfceBody(entrega());
    expect(sameBytes(result.body, 'nfce-corpo-delivery-normal-pix.json')).toBe(
      true,
    );
    expect(result.totalCents).toBe(9990);
    expect(result.presenceIndicator).toBe(4);
    expect(result.recipientTaxId).toBe('11144477735');
    expect(result.adjustments).toEqual([]);
  });

  it('balcao em homologacao com servico fora da nota, cortesia, vale e Smart: o corpo e o golden byte a byte', () => {
    const result = buildNfceBody(balcao());
    expect(
      sameBytes(result.body, 'nfce-corpo-balcao-homologacao-vale-smart.json'),
    ).toBe(true);
    expect(result.totalCents).toBe(9650);
    expect(result.adjustments).toEqual([
      { kind: 'LINE_OMITTED', line: 'SERVICE_FEE', cents: 1000 },
      { kind: 'COURTESY_AS_DISCOUNT', cents: 500 },
      {
        kind: 'PAYMENT_TRIMMED',
        paymentIndex: 1,
        cents: 1000,
        integrated: false,
      },
    ]);
  });

  it('o mesmo pedido com a mesma hora da o mesmo corpo; com hora nova, so data_emissao muda', () => {
    expect(JSON.stringify(buildNfceBody(mesa()).body)).toBe(
      JSON.stringify(buildNfceBody(mesa()).body),
    );
    // O reenvio do mesmo ref depois de 5 min monta com hora nova (rejeicao
    // 704): o resto do corpo e o mesmo.
    const first = buildNfceBody(mesa()).body;
    const later = buildNfceBody(
      mesa({ issuedAt: new Date('2026-10-16T23:25:00.000Z') }),
    ).body;
    expect(later.data_emissao).toBe('2026-10-16T20:25:00-03:00');
    expect({ ...later, data_emissao: null }).toEqual({
      ...first,
      data_emissao: null,
    });
  });

  describe('os dois defeitos medidos do montador antigo', () => {
    it('conta com taxa de servico fecha em cada modo do perfil', () => {
      // OTHER_EXPENSES: o golden da mesa. ITEM: a taxa vira linha propria.
      const asItem = buildNfceBody(
        mesa({
          emitter: {
            ...SIMPLES_SP,
            serviceFeeMode: 'ITEM',
            nonProductLineCodes: {
              SERVICE_FEE: {
                ncm: '21069090',
                cfop: '5102',
                csosn: '102',
                origin: 0,
                unit: 'UN',
              },
            },
          },
        }),
      );
      const items = asItem.body.items as Array<Record<string, string>>;
      expect(items.map((item) => item.codigo_produto)).toEqual([
        'XBURGER',
        '6f1c2a10-0000-4000-8000-000000000002',
        'TAXA-SERVICO',
      ]);
      expect(items[2].valor_bruto).toBe('6.00');
      expect(asItem.totalCents).toBe(6100);
      // OMIT: a nota vale 55,00 e os 6,00 saem do dinheiro, nunca do cartao.
      const omitted = buildNfceBody(
        mesa({ emitter: { ...SIMPLES_SP, serviceFeeMode: 'OMIT' } }),
      );
      expect(omitted.totalCents).toBe(5500);
      expect(omitted.body.formas_pagamento).toEqual([
        { forma_pagamento: '01', valor_pagamento: '24.00' },
        {
          forma_pagamento: '04',
          valor_pagamento: '40.00',
          tipo_integracao: '2',
          cnpj_credenciadora: '10573521000191',
          bandeira_operadora: '01',
          numero_autorizacao: '123456',
        },
      ]);
      expect(omitted.body.valor_troco).toBe('9.00');
    });

    it('vale-refeicao sai como 11', () => {
      const body = buildNfceBody(balcao()).body;
      const formas = body.formas_pagamento as Array<Record<string, string>>;
      expect(formas[0].forma_pagamento).toBe('11');
      expect(formas.some((forma) => forma.forma_pagamento === '05')).toBe(
        false,
      );
    });
  });

  describe('a taxa fora da nota sai do pagamento', () => {
    it('so com cartao, sai do cartao', () => {
      const result = buildNfceBody(
        mesa({
          emitter: { ...SIMPLES_SP, serviceFeeMode: 'OMIT' },
          payments: [{ method: 'CREDIT_MACHINE', amountCents: 6100 }],
        }),
      );
      expect(result.body.formas_pagamento).toEqual([
        {
          forma_pagamento: '03',
          valor_pagamento: '55.00',
          tipo_integracao: '2',
        },
      ]);
    });

    it('o pagamento sem grupo de cartao paga a taxa primeiro e, zerado, deixa a nota', () => {
      const result = buildNfceBody(
        mesa({
          emitter: { ...SIMPLES_SP, serviceFeeMode: 'OMIT' },
          payments: [
            { method: 'PIX_EXTERNAL', amountCents: 600 },
            {
              method: 'CREDIT_MACHINE',
              amountCents: 5500,
              card: null,
            },
          ],
        }),
      );
      expect(result.body.formas_pagamento).toEqual([
        {
          forma_pagamento: '03',
          valor_pagamento: '55.00',
          tipo_integracao: '2',
        },
      ]);
      expect(result.adjustments).toEqual([
        { kind: 'LINE_OMITTED', line: 'SERVICE_FEE', cents: 600 },
        {
          kind: 'PAYMENT_TRIMMED',
          paymentIndex: 0,
          cents: 600,
          integrated: false,
        },
      ]);
    });

    const CARTAO_INTEGRADO = {
      provider: 'mercadopago',
      brand: 'master',
      cardType: 'credit',
      authorizationCode: 'ABC123',
    } as const;

    it('entre cartoes, sai do nao integrado (maquininha) antes do integrado', () => {
      const result = buildNfceBody(
        mesa({
          emitter: { ...SIMPLES_SP, serviceFeeMode: 'OMIT' },
          payments: [
            { method: 'CREDIT_MACHINE', amountCents: 3000, card: null },
            {
              method: 'CARD_ONLINE',
              amountCents: 3100,
              card: CARTAO_INTEGRADO,
            },
          ],
        }),
      );
      const formas = result.body.formas_pagamento as Array<
        Record<string, string>
      >;
      expect(
        formas.map((forma) => [forma.tipo_integracao, forma.valor_pagamento]),
      ).toEqual([
        ['2', '24.00'],
        ['1', '31.00'],
      ]);
      expect(result.adjustments).toContainEqual({
        kind: 'PAYMENT_TRIMMED',
        paymentIndex: 0,
        cents: 600,
        integrated: false,
      });
    });

    it('so com cartao integrado, o corte cai nele e o ajuste marca integrated (Convenio ICMS 134/2016)', () => {
      const result = buildNfceBody(
        mesa({
          emitter: { ...SIMPLES_SP, serviceFeeMode: 'OMIT' },
          payments: [
            {
              method: 'CARD_ONLINE',
              amountCents: 6100,
              card: CARTAO_INTEGRADO,
            },
          ],
        }),
      );
      const formas = result.body.formas_pagamento as Array<
        Record<string, string>
      >;
      expect([formas[0].tipo_integracao, formas[0].valor_pagamento]).toEqual([
        '1',
        '55.00',
      ]);
      expect(result.adjustments).toContainEqual({
        kind: 'PAYMENT_TRIMMED',
        paymentIndex: 0,
        cents: 600,
        integrated: true,
      });
    });
  });

  describe('heranca dos codigos categoria -> produto (D7)', () => {
    it('o campo do produto vence, o vazio vem da categoria', () => {
      const items = buildNfceBody(mesa()).body.items as Array<
        Record<string, string>
      >;
      expect(items[0].codigo_ncm).toBe('16025000');
      expect(items[0].cfop).toBe('5102');
      expect(items[0].icms_situacao_tributaria).toBe('102');
    });

    it('produto sem categoria e sem codigo proprio e recusado com os campos que faltam', () => {
      const error = expectRefusal(
        mesa({ lines: [burger({ productCodes: null, categoryCodes: null })] }),
        NFCE_BUILD_ERROR.ITEM_CODES_MISSING,
      );
      expect(error.detail).toEqual({
        lineIndex: 0,
        fields: ['ncm', 'cfop', 'csosn', 'origin', 'unit'],
      });
    });

    it('regime normal sem cClassTrib e recusado (IBS/CBS obrigatorio no CRT 3)', () => {
      const sale = entrega();
      const pizza = sale.lines[0] as NfceProductLine;
      const error = expectRefusal(
        {
          ...sale,
          lines: [
            {
              ...pizza,
              categoryCodes: { ...pizza.categoryCodes, cClassTrib: null },
            },
          ],
        },
        NFCE_BUILD_ERROR.ITEM_CODES_MISSING,
      );
      expect(error.detail.fields).toEqual(['cClassTrib']);
    });

    it('no Simples o IBS/CBS nao vai na nota, mesmo cadastrado (so em 2027)', () => {
      const items = buildNfceBody(
        mesa({
          lines: [
            burger({
              categoryCodes: {
                ...LANCHES,
                cClassTrib: '000001',
                cstIbsCbs: '000',
              },
            }),
          ],
          serviceFeeCents: 0,
          discountCents: 0,
          payments: [{ method: 'CASH', amountCents: 5000 }],
        }),
      ).body.items as Array<Record<string, string>>;
      expect(Object.keys(items[0])).not.toContain(
        'ibs_cbs_situacao_tributaria',
      );
      expect(Object.keys(items[0])).not.toContain(
        'ibs_cbs_classificacao_tributaria',
      );
    });
  });

  describe('parametros tributarios confirmados antes do calculo', () => {
    it('calcula tributos depois do desconto e das despesas, sem alterar total pago em2026', () => {
      const sale = entrega();
      const pizza = sale.lines[0] as NfceProductLine;
      const result = buildNfceBody({
        ...sale,
        emitter: { ...sale.emitter, serviceFeeMode: 'OTHER_EXPENSES' },
        lines: [{ ...pizza, totalCents: 10_000 }],
        serviceFeeCents: 2000,
        discountCents: 1000,
        payments: [{ method: 'CASH', amountCents: 11_000 }],
      });
      expect(
        (result.body.items as Array<Record<string, string>>)[0],
      ).toMatchObject({
        valor_bruto: '100.00',
        valor_desconto: '10.00',
        valor_outras_despesas: '20.00',
        icms_base_calculo: '110.00',
        icms_valor: '19.80',
        pis_base_calculo: '90.20',
        pis_valor: '1.49',
        cofins_valor: '6.86',
        ibs_cbs_base_calculo: '81.85',
        ibs_uf_valor: '0.08',
        cbs_valor: '0.74',
      });
      expect(result.totalCents).toBe(11_000);
    });

    it('CST que pede aliquota (00) sem o parametro e recusado com o campo', () => {
      const sale = entrega();
      const pizza = sale.lines[0] as NfceProductLine;
      const error = expectRefusal(
        {
          ...sale,
          lines: [
            {
              ...pizza,
              categoryCodes: {
                ...pizza.categoryCodes,
                cstIcms: '00',
                icmsRate: null,
              },
            },
            sale.lines[2],
          ],
          payments: [{ method: 'PIX_ONLINE', amountCents: 8790, pix: null }],
        },
        NFCE_BUILD_ERROR.ITEM_TAX_CONFIGURATION_INVALID,
      );
      expect(error.detail).toMatchObject({
        lineIndex: 0,
        fields: ['icmsRate'],
      });
    });

    it('CSOSN com credito ou substituicao (101, 201) e recusado', () => {
      for (const csosn of ['101', '201']) {
        expectRefusal(
          mesa({ lines: [burger({ productCodes: { csosn } })] }),
          NFCE_BUILD_ERROR.ITEM_TAX_CONFIGURATION_INVALID,
        );
      }
    });
  });

  describe('linhas sem produto', () => {
    it('taxa como item sem os codigos do perfil e recusada com a linha', () => {
      const error = expectRefusal(
        entrega({ emitter: { ...NORMAL_MT, nonProductLineCodes: null } }),
        NFCE_BUILD_ERROR.LINE_CODES_MISSING,
      );
      expect(error.detail.line).toBe('DELIVERY_FEE');
    });

    it('linha de valor zero sai da nota e fica no ajuste', () => {
      const result = buildNfceBody(
        mesa({
          lines: [...mesa().lines, burger({ totalCents: 0, sku: 'BRINDE' })],
        }),
      );
      expect((result.body.items as unknown[]).length).toBe(2);
      expect(result.adjustments).toEqual([
        { kind: 'ZERO_LINE_SKIPPED', lineIndex: 2 },
      ]);
    });

    it('conta so de taxa nao gera nota', () => {
      expectRefusal(
        entrega({
          lines: [
            { kind: 'DELIVERY_FEE', description: 'Taxa', totalCents: 800 },
          ],
          payments: [{ method: 'CASH', amountCents: 800 }],
          emitter: { ...NORMAL_MT, deliveryFeeMode: 'OTHER_EXPENSES' },
        }),
        NFCE_BUILD_ERROR.EMPTY_SALE,
      );
    });
  });

  describe('destinatario e indPres por canal', () => {
    it('balcao e retirada sao presenciais (1) e o destinatario e opcional', () => {
      for (const channel of ['COUNTER', 'TAKEAWAY'] as const) {
        const result = buildNfceBody(mesa({ channel, recipient: null }));
        expect(result.presenceIndicator).toBe(1);
        expect(result.recipientTaxId).toBeNull();
        expect(Object.keys(result.body)).not.toContain('cpf_destinatario');
      }
    });

    it('CNPJ do destinatario vai como cnpj_destinatario', () => {
      const body = buildNfceBody(
        mesa({ recipient: { taxId: '12.345.678/0001-95', name: 'Empresa' } }),
      ).body;
      expect(body.cnpj_destinatario).toBe('12345678000195');
      expect(Object.keys(body)).not.toContain('cpf_destinatario');
    });

    it('CPF com digito errado e recusado', () => {
      expect(isValidCpf('52998224725')).toBe(true);
      expect(isValidCpf('52998224724')).toBe(false);
      expect(isValidCpf('11111111111')).toBe(false);
      expectRefusal(
        mesa({ recipient: { taxId: '529.982.247-24' } }),
        NFCE_BUILD_ERROR.RECIPIENT_INVALID,
      );
    });

    it('entrega sem destinatario e recusada', () => {
      expectRefusal(
        entrega({ recipient: null }),
        NFCE_BUILD_ERROR.DELIVERY_RECIPIENT_REQUIRED,
      );
    });

    it('entrega sem endereco completo e recusada com o que falta', () => {
      const error = expectRefusal(
        entrega({
          recipient: {
            taxId: '11144477735',
            address: { ...ENDERECO, number: ' ', postalCode: '7800' },
          },
        }),
        NFCE_BUILD_ERROR.DELIVERY_ADDRESS_REQUIRED,
      );
      expect(error.detail.fields).toEqual(['number', 'postalCode']);
    });

    it('em homologacao o nome do destinatario e o texto da SEFAZ e o primeiro item tambem', () => {
      const body = buildNfceBody(
        mesa({ emitter: { ...SIMPLES_SP, sefazEnvironment: 'HOMOLOGACAO' } }),
      ).body;
      expect(body.nome_destinatario).toBe(
        'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL',
      );
      const items = body.items as Array<Record<string, string>>;
      expect(items[0].descricao).toBe(HOMOLOGATION_ITEM_TEXT);
      expect(items[1].descricao).toBe('Suco de laranja');
    });
  });

  describe('pagamentos', () => {
    it('Pix do QR sem endToEndId sai nao integrado e fica no ajuste', () => {
      const result = buildNfceBody(
        entrega({
          payments: [
            {
              method: 'PIX_ONLINE',
              amountCents: 9990,
              pix: { provider: 'mercadopago', endToEndId: null },
            },
          ],
        }),
      );
      expect(result.body.formas_pagamento).toEqual([
        {
          forma_pagamento: '17',
          valor_pagamento: '99.90',
          tipo_integracao: '2',
        },
      ]);
      expect(result.adjustments).toEqual([
        {
          kind: 'CARD_NOT_INTEGRATED',
          paymentIndex: 0,
          reason: 'PIX_WITHOUT_END_TO_END',
        },
      ]);
    });

    it('cartao online de debito sai 04', () => {
      const formas = buildNfceBody(
        entrega({
          payments: [
            {
              method: 'CARD_ONLINE',
              amountCents: 9990,
              card: {
                provider: 'mercadopago',
                brand: 'debelo',
                cardType: 'debit',
                authorizationCode: 'XYZ123',
              },
            },
          ],
        }),
      ).body.formas_pagamento as Array<Record<string, string>>;
      expect(formas[0].forma_pagamento).toBe('04');
      expect(formas[0].tipo_integracao).toBe('1');
    });

    it('repasse de marketplace esta fora da nota (pedido do iFood)', () => {
      const error = expectRefusal(
        mesa({ payments: [{ method: 'CHANNEL_PREPAID', amountCents: 6100 }] }),
        NFCE_BUILD_ERROR.PAYMENT_OUT_OF_SCOPE,
      );
      expect(error.detail.paymentIndex).toBe(0);
    });

    it('troco so no dinheiro', () => {
      expectRefusal(
        mesa({
          payments: [
            { method: 'PIX_EXTERNAL', amountCents: 6100, changeCents: 100 },
          ],
        }),
        NFCE_BUILD_ERROR.CHANGE_NOT_CASH,
      );
    });

    it('pagamento que nao fecha com a nota e recusado com os dois valores', () => {
      const error = expectRefusal(
        mesa({ payments: [{ method: 'CASH', amountCents: 6000 }] }),
        NFCE_BUILD_ERROR.PAYMENT_MISMATCH,
      );
      expect(error.detail).toEqual({ expectedCents: 6100, paidCents: 6000 });
    });

    it('com a taxa fora da nota, a recusa traz o que a conta pedia e o que entrou, nunca negativo', () => {
      // Nota 55,00 mais 6,00 de servico fora dela; so 3,00 entraram.
      const error = expectRefusal(
        mesa({
          emitter: { ...SIMPLES_SP, serviceFeeMode: 'OMIT' },
          payments: [{ method: 'CASH', amountCents: 300 }],
        }),
        NFCE_BUILD_ERROR.PAYMENT_MISMATCH,
      );
      expect(error.detail).toEqual({ expectedCents: 6100, paidCents: 300 });
    });

    it('pagamento estornado por inteiro (zero) sai da nota e fica no ajuste', () => {
      const result = buildNfceBody(
        mesa({
          payments: [
            { method: 'CREDIT_MACHINE', amountCents: 0, card: null },
            { method: 'CASH', amountCents: 6100 },
          ],
        }),
      );
      expect(result.body.formas_pagamento).toEqual([
        { forma_pagamento: '01', valor_pagamento: '61.00' },
      ]);
      expect(result.adjustments).toEqual([
        { kind: 'ZERO_PAYMENT_SKIPPED', paymentIndex: 0 },
      ]);
    });

    it('troco sem valor pago e conta torta: recusado', () => {
      const error = expectRefusal(
        mesa({
          payments: [
            { method: 'CASH', amountCents: 0, changeCents: 100 },
            { method: 'CASH', amountCents: 6100 },
          ],
        }),
        NFCE_BUILD_ERROR.AMOUNT_INVALID,
      );
      expect(error.detail.paymentIndex).toBe(0);
    });

    it('so cortesia e pendente: nenhum pagamento de verdade', () => {
      expectRefusal(
        mesa({
          discountCents: 0,
          serviceFeeCents: 0,
          payments: [
            { method: 'COURTESY', amountCents: 3000 },
            { method: 'PENDING', amountCents: 3000 },
          ],
        }),
        NFCE_BUILD_ERROR.NO_PAYMENT,
      );
    });
  });

  describe('origem do pedido e intermediador', () => {
    const marketplace = {
      provider: 'IFOOD' as const,
      merchantId: 'merchant-1',
      orderId: 'order-1',
      intermediaryCnpj: '14380200000121',
      sourceChecksum: 'a'.repeat(64),
    };
    const evidence = {
      type: 'OFFLINE' as const,
      method: 'CASH' as const,
      brand: null,
      authorizationCode: null,
      acquirerDocument: null,
      walletName: null,
    };
    const ifoodSale = (overrides: Partial<NfceSale> = {}): NfceSale =>
      mesa({
        origin: 'IFOOD',
        channel: 'TAKEAWAY',
        marketplace,
        serviceFeeCents: 0,
        discountCents: 0,
        lines: [burger({ totalCents: 5000, discountCents: 1000 })],
        payments: [{ method: 'IFOOD', amountCents: 4000, ifood: evidence }],
        ...overrides,
      });

    it('declara intermediador e preserva desconto do item sem descontar subsidio', () => {
      const result = buildNfceBody(
        ifoodSale({
          payments: [
            {
              method: 'IFOOD',
              amountCents: 3000,
              changeCents: 2000,
              ifood: evidence,
            },
            {
              method: 'IFOOD',
              amountCents: 1000,
              ifood: { ...evidence, type: 'SUBSIDY', method: 'OTHER' },
            },
          ],
        }),
      );
      expect(result.totalCents).toBe(4000);
      expect(result.body).toMatchObject({
        indicador_intermediario: '1',
        cnpj_intermediario: marketplace.intermediaryCnpj,
        id_intermediario: marketplace.merchantId,
        valor_troco: '20.00',
        items: [
          expect.objectContaining({
            valor_bruto: '50.00',
            valor_desconto: '10.00',
          }),
        ],
        formas_pagamento: [
          { forma_pagamento: '01', valor_pagamento: '50.00' },
          {
            forma_pagamento: '99',
            valor_pagamento: '10.00',
            descricao_pagamento: 'Subsidio iFood',
          },
        ],
      });
    });

    it('nao usa o CNPJ comercial como credenciadora nem converte online em POS', () => {
      const online = {
        ...evidence,
        type: 'ONLINE' as const,
        method: 'CREDIT' as const,
        brand: 'VISA',
        authorizationCode: '123456',
        acquirerDocument: '10573521000191',
      };
      const result = buildNfceBody(
        ifoodSale({
          payments: [{ method: 'IFOOD', amountCents: 4000, ifood: online }],
        }),
      );
      expect(result.body.formas_pagamento).toEqual([
        {
          forma_pagamento: '03',
          valor_pagamento: '40.00',
          tipo_integracao: '1',
          cnpj_credenciadora: '10573521000191',
          numero_autorizacao: '123456',
          bandeira_operadora: '01',
        },
      ]);
      expectRefusal(
        ifoodSale({
          payments: [
            {
              method: 'IFOOD',
              amountCents: 4000,
              ifood: { ...online, acquirerDocument: null },
            },
          ],
        }),
        NFCE_BUILD_ERROR.IFOOD_PAYMENT_EVIDENCE_REQUIRED,
      );
    });

    it('combina desconto individual e global sem reaplicar nenhum dos dois', () => {
      const result = buildNfceBody(
        ifoodSale({
          lines: [
            burger({ totalCents: 5000, discountCents: 1000 }),
            burger({ productId: 'outro', totalCents: 1000 }),
          ],
          discountCents: 500,
          payments: [{ method: 'IFOOD', amountCents: 4500, ifood: evidence }],
        }),
      );
      expect(result.totalCents).toBe(4500);
      expect(result.body.items).toMatchObject([
        { valor_desconto: '14.00' },
        { valor_desconto: '1.00' },
      ]);
    });

    it('rateia frete mesmo quando todos os produtos receberam desconto integral', () => {
      const result = buildNfceBody(
        ifoodSale({
          lines: [
            burger({ totalCents: 5000, discountCents: 5000 }),
            {
              kind: 'DELIVERY_FEE',
              description: 'Entrega',
              totalCents: 500,
              discountCents: 100,
            },
          ],
          payments: [{ method: 'IFOOD', amountCents: 400, ifood: evidence }],
        }),
      );
      expect(result.totalCents).toBe(400);
      expect(result.body.items).toMatchObject([
        { valor_desconto: '50.00', valor_outras_despesas: '4.00' },
      ]);
    });

    it('recusa desconto individual acima do produto e fato fiscal fora de iFood', () => {
      expectRefusal(
        ifoodSale({ lines: [burger({ totalCents: 100, discountCents: 101 })] }),
        NFCE_BUILD_ERROR.LINE_INVALID,
      );
      expectRefusal(
        ifoodSale({ origin: 'INTERNAL' }),
        NFCE_BUILD_ERROR.MARKETPLACE_INVALID,
      );
    });
    it('iFood sem identidade e comprovacao fiscal e recusado antes do envio', () => {
      const error = expectRefusal(
        entrega({
          origin: 'IFOOD',
          payments: [{ method: 'CASH', amountCents: 9990 }],
        }),
        NFCE_BUILD_ERROR.MARKETPLACE_INVALID,
      );
      expect(error.detail).toEqual({});
    });

    it('nao usa pagamento local para fingir evidencias fiscais iFood', () => {
      for (const channel of ['DINE_IN', 'TAKEAWAY'] as const) {
        expectRefusal(
          mesa({
            channel,
            origin: 'IFOOD',
            payments: [{ method: 'CREDIT_MACHINE', amountCents: 6100 }],
          }),
          NFCE_BUILD_ERROR.MARKETPLACE_INVALID,
        );
      }
    });

    it('entrega do link proprio e a do telefone (salao) saem sem intermediador (0)', () => {
      for (const origin of ['PUBLIC_LINK', 'INTERNAL'] as const) {
        const body = buildNfceBody(entrega({ origin })).body;
        expect(body.presenca_comprador).toBe('4');
        expect(body.indicador_intermediario).toBe('0');
      }
    });

    it('retirada pedida pelo link sai presencial (1), sem intermediador nem endereco (A CONFIRMAR no T4)', () => {
      const result = buildNfceBody(
        mesa({ channel: 'TAKEAWAY', origin: 'PUBLIC_LINK', recipient: null }),
      );
      expect(result.presenceIndicator).toBe(1);
      expect(Object.keys(result.body)).not.toContain('indicador_intermediario');
      expect(Object.keys(result.body)).not.toContain('logradouro_destinatario');
    });
  });

  describe('IBS/CBS no regime normal: classificacao e valores explicitos', () => {
    function withPizzaIbsCbs(
      cstIbsCbs: string,
      cClassTrib: string,
      parameters: Record<string, string | null> = {},
    ) {
      const sale = entrega();
      const pizza = sale.lines[0] as NfceProductLine;
      return buildNfceBody({
        ...sale,
        lines: [
          {
            ...pizza,
            categoryCodes: {
              ...pizza.categoryCodes,
              cstIbsCbs,
              cClassTrib,
              ...parameters,
            },
          },
          ...sale.lines.slice(1),
        ],
      });
    }

    it('CST 410 permitido na NFC-e vai sem grupo de valores', () => {
      const result = withPizzaIbsCbs('410', '410999', {
        ibsUfRate: null,
        ibsMunRate: null,
        cbsRate: null,
      });
      const items = result.body.items as Array<Record<string, string>>;
      expect(items[0]).toMatchObject({
        ibs_cbs_situacao_tributaria: '410',
        ibs_cbs_classificacao_tributaria: '410999',
      });
      expect(items[0]).not.toHaveProperty('ibs_cbs_base_calculo');
      expect(result.adjustments).toEqual([]);
    });

    it('CST 400 nao tem classificacao permitida na NFC-e na tabela oficial', () => {
      expect(() => withPizzaIbsCbs('400', '400001')).toThrow(NfceBuildError);
    });

    it('CST 200 de bares e restaurantes calcula a reducao confirmada, sem retirar o tributo', () => {
      const result = withPizzaIbsCbs('200', '200047', {
        ibsReduction: '40.0000',
        cbsReduction: '40.0000',
      });
      const items = result.body.items as Array<Record<string, string>>;
      // 79,90 - ICMS 14,38 - PIS 1,08 - COFINS 4,98 = base 59,46.
      expect(items[0]).toMatchObject({
        ibs_cbs_base_calculo: '59.46',
        ibs_uf_aliquota_efetiva: '0.0600',
        ibs_uf_valor: '0.04',
        cbs_aliquota_efetiva: '0.5400',
        cbs_valor: '0.32',
      });
      expect(result.adjustments).toEqual([]);
      // No periodo de 2026, IBS/CBS nao acrescem o valor da nota.
      expect(result.totalCents).toBe(9990);
    });

    it('grupo tributario incompleto e recusado, nunca silenciosamente omitido', () => {
      expect(() =>
        withPizzaIbsCbs('000', '000001', { ibsUfRate: null }),
      ).toThrow(NfceBuildError);
      expect(() => withPizzaIbsCbs('200', '200047')).toThrow(NfceBuildError);
    });
  });

  describe('desconto que passa dos itens cobriu taxa', () => {
    it('cortesia de 65,00 numa conta de 60,00 com 6,00 de servico em outras despesas: a nota vale 1,00', () => {
      const result = buildNfceBody(
        mesa({
          discountCents: 0,
          payments: [
            { method: 'COURTESY', amountCents: 6500 },
            { method: 'CASH', amountCents: 100 },
          ],
        }),
      );
      expect(result.totalCents).toBe(100);
      const items = result.body.items as Array<Record<string, string>>;
      expect(items.map((item) => item.valor_desconto)).toEqual([
        '50.00',
        '10.00',
      ]);
      const others = items.reduce(
        (acc, item) =>
          acc + Math.round(Number(item.valor_outras_despesas) * 100),
        0,
      );
      expect(others).toBe(100);
      expect(result.body.formas_pagamento).toEqual([
        { forma_pagamento: '01', valor_pagamento: '1.00' },
      ]);
      expect(result.adjustments).toEqual([
        { kind: 'COURTESY_AS_DISCOUNT', cents: 6500 },
        { kind: 'DISCOUNT_ON_FEES', otherExpensesCents: 500, omittedCents: 0 },
      ]);
    });

    it('com o servico fora da nota, a sobra da cortesia paga a taxa e a nota zerada e recusada como zero, nao como desconto', () => {
      expectRefusal(
        mesa({
          emitter: { ...SIMPLES_SP, serviceFeeMode: 'OMIT' },
          discountCents: 0,
          payments: [
            { method: 'COURTESY', amountCents: 6500 },
            { method: 'CASH', amountCents: 100 },
          ],
        }),
        NFCE_BUILD_ERROR.NON_POSITIVE_TOTAL,
      );
    });
  });

  describe('entradas invalidas', () => {
    it('ref fora da forma da casa', () => {
      expectRefusal(
        mesa({ ref: 'referencia_000899' }),
        NFCE_BUILD_ERROR.REF_INVALID,
      );
    });

    it('emitente com CNPJ, regime ou UF invalidos aponta os campos', () => {
      const error = expectRefusal(
        mesa({
          emitter: {
            ...SIMPLES_SP,
            cnpj: '11222333000180',
            taxRegime: 5,
            state: 'XX',
          },
        }),
        NFCE_BUILD_ERROR.EMITTER_INVALID,
      );
      expect(error.detail.fields).toEqual(['cnpj', 'taxRegime', 'state']);
    });

    it('desconto maior que os itens e as taxas juntos e recusado', () => {
      // Itens 60,00 e servico 6,00 em outras despesas: 66,01 nao cabe.
      expectRefusal(
        mesa({
          discountCents: 6601,
          payments: [{ method: 'CASH', amountCents: 1 }],
        }),
        NFCE_BUILD_ERROR.DISCOUNT_EXCEEDS_ITEMS,
      );
    });

    it('valor que nao e centavo inteiro e recusado', () => {
      expectRefusal(
        mesa({ discountCents: 1.5 }),
        NFCE_BUILD_ERROR.AMOUNT_INVALID,
      );
      expectRefusal(
        mesa({ lines: [burger({ quantity: 0 })] }),
        NFCE_BUILD_ERROR.LINE_INVALID,
      );
    });

    it('texto de cardapio fora do Latin-1 (emoji, aspas curvas, travessao) nao chega a nota', () => {
      const result = buildNfceBody(
        mesa({
          lines: [
            burger({
              description: 'Pizza \u{1f355} \u201cespecial\u201d \u2013 grande',
              sku: 'PIZZA\u2122-G',
            }),
            mesa().lines[1],
          ],
          recipient: {
            taxId: '529.982.247-25',
            name: 'Jos\u00e9 \u{1f600} D\u2019Avila',
          },
        }),
      );
      const items = result.body.items as Array<Record<string, string>>;
      expect(items[0].descricao).toBe('Pizza "especial" - grande');
      expect(items[0].codigo_produto).toBe('PIZZA-G');
      expect(result.body.nome_destinatario).toBe("Jos\u00e9 D'Avila");
      // O TString do leiaute: so [ -\u00ff].
      const LATIN1 = /^[ -\u00ff]*$/u;
      for (const text of [
        items[0].descricao,
        items[0].codigo_produto,
        result.body.nome_destinatario as string,
      ]) {
        expect(LATIN1.test(text)).toBe(true);
      }
    });

    it('descricao feita so de emoji nao sobra nada: LINE_INVALID na linha', () => {
      const error = expectRefusal(
        mesa({ lines: [burger({ description: '\u{1f355}\u{1f525}\ufe0f' })] }),
        NFCE_BUILD_ERROR.LINE_INVALID,
      );
      expect(error.detail.lineIndex).toBe(0);
    });

    it('a recusa nunca carrega dado da conta na mensagem', () => {
      const error = expectRefusal(
        mesa({ recipient: { taxId: '529.982.247-24', name: 'Maria Silva' } }),
        NFCE_BUILD_ERROR.RECIPIENT_INVALID,
      );
      expect(error.message).not.toContain('529');
      expect(error.message).not.toContain('Maria');
    });
  });
});
