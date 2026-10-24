import { isValidCnpj } from '../fiscal-profile-rules';
import {
  ACQUIRER_CNPJ,
  PAYMENT_RULES,
  acquirerCnpj,
  cardBrandCode,
  cardGroupFor,
  onlineCardTPag,
  ifoodPaymentGroup,
  NfceIfoodPaymentError,
  type NfceIfoodPaymentEvidence,
  type PaymentRule,
} from './nfce-payment-group';

type MoneyRule = Extract<PaymentRule, { kind: 'MONEY' }>;

function money(method: keyof typeof PAYMENT_RULES): MoneyRule {
  const rule = PAYMENT_RULES[method];
  if (rule.kind !== 'MONEY') throw new Error(`${method} nao e dinheiro`);
  return rule;
}

const MP = '10573521000191';
const E2E = 'E18236120202610161915s0123456789';

describe('iFood fiscal payment evidence', () => {
  const evidence: NfceIfoodPaymentEvidence = {
    type: 'OFFLINE',
    method: 'CASH',
    brand: null,
    authorizationCode: null,
    acquirerDocument: null,
    walletName: null,
  };
  it.each([
    ['CASH', '01'],
    ['FOOD_VOUCHER', '10'],
    ['MEAL_VOUCHER', '11'],
    ['GIFT_CARD', '12'],
    ['DIGITAL_WALLET', '18'],
  ])('maps %s independently of the ledger', (method, tPag) => {
    expect(
      ifoodPaymentGroup({
        ...evidence,
        method: method as NfceIfoodPaymentEvidence['method'],
      }),
    ).toMatchObject({ rule: { tPag }, group: null });
  });
  it.each(['__proto__', 'constructor', 'OTHER', 'UNKNOWN'])(
    'rejects unknown payment %s',
    (method) => {
      expect(() =>
        ifoodPaymentGroup({
          ...evidence,
          method: method as NfceIfoodPaymentEvidence['method'],
        }),
      ).toThrow(NfceIfoodPaymentError);
    },
  );
  it('does not claim online cash or missing card authorization', () => {
    expect(() => ifoodPaymentGroup({ ...evidence, type: 'ONLINE' })).toThrow(
      'UNSUPPORTED',
    );
    expect(() =>
      ifoodPaymentGroup({
        ...evidence,
        type: 'ONLINE',
        method: 'CREDIT',
        acquirerDocument: MP,
      }),
    ).toThrow('EVIDENCE_REQUIRED');
  });
  it('keeps integrated PIX and explicit acquisition evidence', () => {
    expect(
      ifoodPaymentGroup({
        ...evidence,
        type: 'ONLINE',
        method: 'PIX',
        acquirerDocument: MP,
        authorizationCode: E2E,
      }),
    ).toMatchObject({
      rule: { tPag: '17' },
      group: {
        tipo_integracao: '1',
        cnpj_credenciadora: MP,
        numero_autorizacao: E2E,
      },
    });
  });
  it('marks subsidy separately from customer payment', () => {
    expect(
      ifoodPaymentGroup({ ...evidence, type: 'SUBSIDY', method: 'OTHER' }),
    ).toMatchObject({ rule: { tPag: '99' }, description: 'Subsidio iFood' });
  });
});

describe('formas de pagamento da NFC-e e grupo de cartao', () => {
  it('os CNPJs das credenciadoras passam no digito verificador', () => {
    for (const cnpj of ACQUIRER_CNPJ.values()) {
      expect(isValidCnpj(cnpj)).toBe(true);
    }
    expect(acquirerCnpj('Mercado Pago')).toBe(MP);
    expect(acquirerCnpj('mercado_pago')).toBe(MP);
    expect(acquirerCnpj('PAGSEGURO')).toBe('08561701000101');
    expect(acquirerCnpj('stone')).toBeNull();
    expect(acquirerCnpj(null)).toBeNull();
  });

  it('traduz a bandeira do provedor para o tBand; a desconhecida vira 99', () => {
    expect(cardBrandCode('debvisa')).toBe('01');
    expect(cardBrandCode('master')).toBe('02');
    expect(cardBrandCode('MASTERCARD')).toBe('02');
    expect(cardBrandCode('elo')).toBe('06');
    expect(cardBrandCode('debelo')).toBe('06');
    expect(cardBrandCode('hipercard')).toBe('07');
    expect(cardBrandCode('ticket')).toBe('27');
    expect(cardBrandCode('bandeira-nova')).toBe('99');
    expect(cardBrandCode('constructor')).toBe('99');
    expect(cardBrandCode('')).toBeNull();
    expect(cardBrandCode(null)).toBeNull();
  });

  it('vale-refeicao e 11, nunca 05 (o defeito medido do montador antigo)', () => {
    expect(money('VOUCHER').tPag).toBe('11');
    expect(money('VOUCHER').group).toBe('NONE');
  });

  it('cada meio da casa tem destino na nota: Pix na chave e estatico (20), Pix do QR e dinamico (17)', () => {
    expect(money('CASH').tPag).toBe('01');
    expect(money('PIX_EXTERNAL').tPag).toBe('20');
    expect(money('PIX_ONLINE')).toEqual({
      kind: 'MONEY',
      tPag: '17',
      group: 'PIX_DYNAMIC',
      integration: 1,
    });
    expect(money('CREDIT_MACHINE').integration).toBe(2);
    expect(money('DEBIT_MACHINE').tPag).toBe('04');
    expect(money('CARD_TERMINAL_CREDIT').integration).toBe(1);
    expect(money('CARD_TERMINAL_DEBIT').tPag).toBe('04');
    expect(PAYMENT_RULES.COURTESY.kind).toBe('DISCOUNT');
    expect(PAYMENT_RULES.PENDING.kind).toBe('IGNORED');
    expect(PAYMENT_RULES.CHANNEL_PREPAID.kind).toBe('OUT_OF_SCOPE');
  });

  it('cartao online: debito so quando a evidencia diz debito', () => {
    expect(
      onlineCardTPag({
        provider: 'mercadopago',
        brand: 'visa',
        authorizationCode: '1',
        cardType: 'debit',
      }),
    ).toBe('04');
    expect(
      onlineCardTPag({
        provider: 'mercadopago',
        brand: 'visa',
        authorizationCode: '1',
        cardType: 'credit',
      }),
    ).toBe('03');
    expect(onlineCardTPag(null)).toBe('03');
  });

  it('Point Mini vinculada: nao integrada (2), com CNPJ, bandeira e autorizacao do comprovante', () => {
    const result = cardGroupFor(money('DEBIT_MACHINE'), {
      card: {
        provider: 'mercadopago',
        brand: 'debmaster',
        authorizationCode: '654321',
      },
    });
    expect(result).toEqual({
      group: {
        tipo_integracao: '2',
        cnpj_credenciadora: MP,
        bandeira_operadora: '02',
        numero_autorizacao: '654321',
      },
      downgrade: null,
    });
  });

  it('maquininha manual sem comprovante: so o tipo 2, nada inventado', () => {
    expect(cardGroupFor(money('CREDIT_MACHINE'), {})).toEqual({
      group: { tipo_integracao: '2' },
      downgrade: null,
    });
  });

  it('sem codigo de autorizacao, o NSU do comprovante vai no lugar', () => {
    const { group } = cardGroupFor(money('CREDIT_MACHINE'), {
      card: {
        provider: 'mercadopago',
        brand: 'visa',
        authorizationCode: null,
        acquirerReference: '000123456789',
      },
    });
    expect(group?.numero_autorizacao).toBe('000123456789');
  });

  it('Smart integrada com autorizacao: tipo 1 com CNPJ, bandeira e cAut', () => {
    expect(
      cardGroupFor(money('CARD_TERMINAL_CREDIT'), {
        card: {
          provider: 'mercadopago',
          brand: 'novabandeira',
          authorizationCode: 'A1B2C3',
        },
      }),
    ).toEqual({
      group: {
        tipo_integracao: '1',
        cnpj_credenciadora: MP,
        bandeira_operadora: '99',
        numero_autorizacao: 'A1B2C3',
      },
      downgrade: null,
    });
  });

  it('Smart sem autorizacao vira nao integrada, e a rejeicao 391 nunca acontece por dado ausente', () => {
    expect(
      cardGroupFor(money('CARD_TERMINAL_DEBIT'), {
        card: {
          provider: 'mercadopago',
          brand: 'debvisa',
          authorizationCode: '  ',
        },
      }),
    ).toEqual({
      group: {
        tipo_integracao: '2',
        cnpj_credenciadora: MP,
        bandeira_operadora: '01',
      },
      downgrade: 'MISSING_AUTHORIZATION',
    });
  });

  it('credenciadora sem CNPJ conhecido vira nao integrada', () => {
    const result = cardGroupFor(money('CARD_ONLINE'), {
      card: { provider: 'stone', brand: 'visa', authorizationCode: '111' },
    });
    expect(result.downgrade).toBe('UNKNOWN_ACQUIRER');
    expect(result.group?.tipo_integracao).toBe('2');
    expect(result.group?.cnpj_credenciadora).toBeUndefined();
  });

  it('Pix dinamico com endToEndId: tipo 1 e a autorizacao e o endToEndId', () => {
    expect(
      cardGroupFor(money('PIX_ONLINE'), {
        pix: { provider: 'mercadopago', endToEndId: E2E },
      }),
    ).toEqual({
      group: {
        tipo_integracao: '1',
        cnpj_credenciadora: MP,
        numero_autorizacao: E2E,
      },
      downgrade: null,
    });
  });

  it('Pix dinamico sem endToEndId (ou com um torto) vira nao integrado', () => {
    for (const endToEndId of [null, 'E123', `${E2E}x`]) {
      expect(
        cardGroupFor(money('PIX_ONLINE'), {
          pix: { provider: 'mercadopago', endToEndId },
        }),
      ).toEqual({
        group: { tipo_integracao: '2' },
        downgrade: 'PIX_WITHOUT_END_TO_END',
      });
    }
  });

  it('dinheiro, Pix na chave e vale nao levam grupo de cartao', () => {
    for (const method of ['CASH', 'PIX_EXTERNAL', 'VOUCHER'] as const) {
      expect(cardGroupFor(money(method), {})).toEqual({
        group: null,
        downgrade: null,
      });
    }
  });
});
