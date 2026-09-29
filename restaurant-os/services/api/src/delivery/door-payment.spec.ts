import { BadRequestException } from '@nestjs/common';
import { PublicOrderPaymentIntent } from '@prisma/client';
import {
  MAX_MONEY_INPUT_CENTS,
  MoneyInvariantError,
} from '@restaurant-os/money-core';
import { resolvePaymentIntent } from '../public-store/payment-intent';
import {
  COURIER_DECLARED_PAYMENT_METHODS,
  needsCourierDeclaration,
  readCourierDeclaration,
} from './courier-run';
import {
  stopPayment,
  type CourierStopPayment,
  type CourierStopPaymentMethod,
} from './courier-stop-payment';
import { buildCollectSummary, type RunStopInput } from './delivery-run-collect';
import {
  DOOR_DECLARATION_MAX_REVISIONS,
  DOOR_PAYMENT_OUTCOMES,
  DOOR_PAYMENT_REASON_CODES,
  DOOR_PAYMENT_STATES,
  declarationCorrectable,
  doorDeclarationCompatColumns,
  doorPaymentChoiceRequired,
  doorPaymentPolicy,
  doorPaymentView,
  onlineProofOf,
  paymentBasisRefusal,
  readDoorPaymentParts,
  validateDoorPayment,
  type DoorDeclarationRow,
  type DoorOnlineProof,
  type DoorPaymentAccepted,
  type DoorPaymentBasis,
  type DoorPaymentBill,
  type DoorPaymentCharge,
  type DoorPaymentInput,
  type DoorPaymentPolicy,
  type DoorPaymentRefusal,
  type DoorPaymentRow,
  type DoorPaymentSettings,
  type DoorPaymentTicket,
  type DoorPaymentValidation,
  type DoorPaymentView,
} from './door-payment';

/**
 * O PAGAMENTO NA PORTA, provado sem banco (incremento 4, passo 4.0).
 *
 * Tres tabelas fixam o contrato antes de qualquer servico o usar: a POLITICA
 * de formas por origem (PAY09), a MATRIZ de validacao da declaracao
 * (PAY01-PAY04, D11) e a PROJECAO da porta (PAY05) — esta comparada caso a
 * caso com `stopPayment`, que ela vai substituir no passo 4.2: onde a leitura
 * antiga estava certa as duas concordam campo a campo; onde ela deixava a
 * intencao online valer como prova (PAY05) as duas discordam, e o caso diz
 * como.
 */

const FIVE = [...COURIER_DECLARED_PAYMENT_METHODS];
const INTERNAL = doorPaymentPolicy('INTERNAL', null, null);
const PUBLIC_DEFAULT = doorPaymentPolicy('PUBLIC_LINK', null, null);
const IFOOD_PREPAID = doorPaymentPolicy('IFOOD', null, {
  hasLocalBill: false,
  prepaid: true,
});
const IFOOD_NO_BILL = doorPaymentPolicy('IFOOD', null, {
  hasLocalBill: false,
  prepaid: false,
});

function accepted(result: DoorPaymentValidation): DoorPaymentAccepted {
  if (!result.ok) {
    throw new Error(`esperava aceite, veio ${result.refusal.code}`);
  }
  return result.payment;
}

function refused(result: DoorPaymentValidation): DoorPaymentRefusal {
  if (result.ok) throw new Error('esperava recusa, veio aceite');
  return result.refusal;
}

// ---------------------------------------------------------------------------
// Politica (PAY09, D1)
// ---------------------------------------------------------------------------

describe('doorPaymentPolicy — que formas esta porta aceita (§1.3, D1)', () => {
  const cases: Array<{
    name: string;
    origin: Parameters<typeof doorPaymentPolicy>[0];
    settings: DoorPaymentSettings | null;
    channel: Parameters<typeof doorPaymentPolicy>[2];
    release?: Parameters<typeof doorPaymentPolicy>[3];
    allowed: string[];
    refusal: DoorPaymentPolicy['refusal'];
    channelPrepaid: boolean;
  }> = [
    {
      name: 'balcao/telefone: as cinco formas de porta (D1)',
      origin: 'INTERNAL',
      settings: null,
      channel: null,
      allowed: FIVE,
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'balcao ignora as chaves do link publico',
      origin: 'INTERNAL',
      settings: {
        publicOrderAcceptsCashOnDelivery: false,
        publicOrderAcceptsCardOnDelivery: false,
        publicOrderAcceptsPixOnDelivery: false,
        publicOrderAcceptsVoucher: false,
      },
      channel: null,
      allowed: FIVE,
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'entrega avulsa sem pedido vale como balcao (D1)',
      origin: null,
      settings: null,
      channel: null,
      allowed: FIVE,
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'link publico sem chaves: as tres de porta ligadas, vale desligado',
      origin: 'PUBLIC_LINK',
      settings: null,
      channel: null,
      allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE', 'PIX_EXTERNAL'],
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'link publico com nulos le como ausente',
      origin: 'PUBLIC_LINK',
      settings: {
        publicOrderAcceptsCashOnDelivery: null,
        publicOrderAcceptsCardOnDelivery: null,
        publicOrderAcceptsPixOnDelivery: null,
        publicOrderAcceptsVoucher: null,
      },
      channel: null,
      allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE', 'PIX_EXTERNAL'],
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'link publico com tudo ligado (e a capability do vale): as cinco',
      origin: 'PUBLIC_LINK',
      settings: {
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsCardOnDelivery: true,
        publicOrderAcceptsPixOnDelivery: true,
        publicOrderAcceptsVoucher: true,
      },
      channel: null,
      release: { voucherOnDelivery: true },
      allowed: FIVE,
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'link publico sem dinheiro',
      origin: 'PUBLIC_LINK',
      settings: { publicOrderAcceptsCashOnDelivery: false },
      channel: null,
      allowed: ['CREDIT_MACHINE', 'DEBIT_MACHINE', 'PIX_EXTERNAL'],
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'link publico sem cartao: credito e debito saem juntos',
      origin: 'PUBLIC_LINK',
      settings: { publicOrderAcceptsCardOnDelivery: false },
      channel: null,
      allowed: ['CASH', 'PIX_EXTERNAL'],
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'link publico sem Pix na entrega',
      origin: 'PUBLIC_LINK',
      settings: { publicOrderAcceptsPixOnDelivery: false },
      channel: null,
      allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE'],
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'link publico com vale credenciado e a capability global ligada',
      origin: 'PUBLIC_LINK',
      settings: { publicOrderAcceptsVoucher: true },
      channel: null,
      release: { voucherOnDelivery: true },
      allowed: FIVE,
      refusal: null,
      channelPrepaid: false,
    },
    {
      /*
       * A REVISAO DO 4.0 PEDIU O ALINHAMENTO: o checkout so oferece vale com
       * `PUBLIC_VOUCHER_ON_DELIVERY` E a chave da filial. Com a capability
       * desligada a vitrine nao vende em vale, e a porta nao o aceita.
       */
      name: 'vale credenciado na filial com a capability global desligada: sem vale',
      origin: 'PUBLIC_LINK',
      settings: { publicOrderAcceptsVoucher: true },
      channel: null,
      release: { voucherOnDelivery: false },
      allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE', 'PIX_EXTERNAL'],
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'sem capability informada vale o padrao seguro: sem vale',
      origin: 'PUBLIC_LINK',
      settings: { publicOrderAcceptsVoucher: true },
      channel: null,
      allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE', 'PIX_EXTERNAL'],
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'balcao nao depende da capability do vale (D1)',
      origin: 'INTERNAL',
      settings: null,
      channel: null,
      release: { voucherOnDelivery: false },
      allowed: FIVE,
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'loja so-online: nenhuma forma de porta',
      origin: 'PUBLIC_LINK',
      settings: {
        publicOrderAcceptsCashOnDelivery: false,
        publicOrderAcceptsCardOnDelivery: false,
        publicOrderAcceptsPixOnDelivery: false,
        publicOrderAcceptsVoucher: false,
      },
      channel: null,
      allowed: [],
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'iFood com conta local e nao pre-pago: as cinco (D1)',
      origin: 'IFOOD',
      settings: null,
      channel: { hasLocalBill: true, prepaid: false },
      allowed: FIVE,
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'iFood com conta local e pre-pago nao informado: a conta manda',
      origin: 'IFOOD',
      settings: null,
      channel: { hasLocalBill: true, prepaid: null },
      allowed: FIVE,
      refusal: null,
      channelPrepaid: false,
    },
    {
      name: 'iFood pre-pago, mesmo com conta local: autoridade do parceiro',
      origin: 'IFOOD',
      settings: null,
      channel: { hasLocalBill: true, prepaid: true },
      allowed: [],
      refusal: 'COURIER_PAYMENT_PARTNER_AUTHORITY',
      channelPrepaid: true,
    },
    {
      name: 'iFood sem conta local, pre-pago',
      origin: 'IFOOD',
      settings: null,
      channel: { hasLocalBill: false, prepaid: true },
      allowed: [],
      refusal: 'COURIER_PAYMENT_PARTNER_AUTHORITY',
      channelPrepaid: true,
    },
    {
      name: 'iFood sem conta local, nao pre-pago',
      origin: 'IFOOD',
      settings: null,
      channel: { hasLocalBill: false, prepaid: false },
      allowed: [],
      refusal: 'COURIER_PAYMENT_PARTNER_AUTHORITY',
      channelPrepaid: false,
    },
    {
      name: 'iFood sem vinculo lido: autoridade do parceiro (nunca adivinha)',
      origin: 'IFOOD',
      settings: {
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsVoucher: true,
      },
      channel: null,
      allowed: [],
      refusal: 'COURIER_PAYMENT_PARTNER_AUTHORITY',
      channelPrepaid: false,
    },
  ];

  it.each(cases)('$name', (row) => {
    expect(
      doorPaymentPolicy(row.origin, row.settings, row.channel, row.release),
    ).toEqual({
      origin: row.origin,
      allowedMethods: row.allowed,
      refusal: row.refusal,
      channelPrepaid: row.channelPrepaid,
    });
  });

  it('no link publico, espelha o checkout: aceita na porta o que `resolvePaymentIntent` aceitaria na intencao', () => {
    /*
     * As mesmas quatro chaves passam pelos dois lados em todas as 81
     * combinacoes de ligado/desligado/ausente, com a capability global do
     * vale ligada e desligada (162). O checkout recusa com 400; a politica da
     * porta simplesmente nao lista a forma. A capability entra nos DOIS lados
     * como o checkout a combina: `release && chave da filial`.
     */
    const values = [true, false, undefined] as const;
    const intentFor = {
      CASH: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      CREDIT_MACHINE: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
      DEBIT_MACHINE: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
      PIX_EXTERNAL: PublicOrderPaymentIntent.PIX_ON_DELIVERY,
      VOUCHER: PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
    } as const;
    let combinations = 0;
    for (const capability of [true, false]) {
      for (const cash of values) {
        for (const card of values) {
          for (const pix of values) {
            for (const voucher of values) {
              combinations += 1;
              const policy = doorPaymentPolicy(
                'PUBLIC_LINK',
                {
                  publicOrderAcceptsCashOnDelivery: cash,
                  publicOrderAcceptsCardOnDelivery: card,
                  publicOrderAcceptsPixOnDelivery: pix,
                  publicOrderAcceptsVoucher: voucher,
                },
                null,
                { voucherOnDelivery: capability },
              );
              for (const method of COURIER_DECLARED_PAYMENT_METHODS) {
                let checkoutAccepts = true;
                try {
                  resolvePaymentIntent(
                    { paymentIntent: intentFor[method] },
                    5_000,
                    {
                      maxChangeCents: 0,
                      onlinePixEnabled: false,
                      voucherEnabled: capability && voucher === true,
                      cashOnDeliveryEnabled: cash,
                      cardOnDeliveryEnabled: card,
                      pixOnDeliveryEnabled: pix,
                      regionalization: { locale: 'pt-BR', currency: 'BRL' },
                    },
                  );
                } catch (error) {
                  expect(error).toBeInstanceOf(BadRequestException);
                  checkoutAccepts = false;
                }
                expect(policy.allowedMethods.includes(method)).toBe(
                  checkoutAccepts,
                );
              }
            }
          }
        }
      }
    }
    expect(combinations).toBe(162);
  });

  it('nunca lista forma que nao e de porta', () => {
    for (const policy of [INTERNAL, PUBLIC_DEFAULT, IFOOD_NO_BILL]) {
      for (const method of policy.allowedMethods) {
        expect(FIVE).toContain(method);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Matriz de validacao (§1.3)
// ---------------------------------------------------------------------------

describe('validateDoorPayment — a matriz da declaracao (§1.3)', () => {
  const DUE = 7_000;

  type Accept = {
    name: string;
    input: DoorPaymentInput;
    due?: number;
    policy?: DoorPaymentPolicy;
    expected: DoorPaymentAccepted;
  };
  const accepts: Accept[] = [
    {
      name: 'RECEIVED em dinheiro contado: sem nota, sem troco',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: 7_000 }],
      },
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: null }],
        receivedCents: 7_000,
        cashAmountCents: 7_000,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 0,
      },
    },
    {
      name: 'RECEIVED em dinheiro com nota de 100: troco 30 (PAY08)',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 }],
      },
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 }],
        receivedCents: 7_000,
        cashAmountCents: 7_000,
        cashTenderedCents: 10_000,
        changeCents: 3_000,
        openCents: 0,
      },
    },
    {
      name: 'RECEIVED com nota igual ao valor: troco zero',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 7_000 }],
      },
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 7_000 }],
        receivedCents: 7_000,
        cashAmountCents: 7_000,
        cashTenderedCents: 7_000,
        changeCents: 0,
        openCents: 0,
      },
    },
    {
      name: 'RECEIVED em Pix na porta (PAY01): nada de especie',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'PIX_EXTERNAL', amountCents: 7_000 }],
      },
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [
          { method: 'PIX_EXTERNAL', amountCents: 7_000, tenderedCents: null },
        ],
        receivedCents: 7_000,
        cashAmountCents: 0,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 0,
      },
    },
    {
      name: 'RECEIVED dividido: dinheiro 30 com nota 50 + debito 40 (PAY02)',
      input: {
        outcome: 'RECEIVED',
        parts: [
          { method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 },
          { method: 'DEBIT_MACHINE', amountCents: 4_000 },
        ],
      },
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [
          { method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 },
          { method: 'DEBIT_MACHINE', amountCents: 4_000, tenderedCents: null },
        ],
        receivedCents: 7_000,
        cashAmountCents: 3_000,
        cashTenderedCents: 5_000,
        changeCents: 2_000,
        openCents: 0,
      },
    },
    {
      name: 'RECEIVED em quatro partes, o teto',
      input: {
        outcome: 'RECEIVED',
        parts: [
          { method: 'CASH', amountCents: 1_000 },
          { method: 'CREDIT_MACHINE', amountCents: 2_000 },
          { method: 'DEBIT_MACHINE', amountCents: 2_000 },
          { method: 'VOUCHER', amountCents: 2_000 },
        ],
      },
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [
          { method: 'CASH', amountCents: 1_000, tenderedCents: null },
          { method: 'CREDIT_MACHINE', amountCents: 2_000, tenderedCents: null },
          { method: 'DEBIT_MACHINE', amountCents: 2_000, tenderedCents: null },
          { method: 'VOUCHER', amountCents: 2_000, tenderedCents: null },
        ],
        receivedCents: 7_000,
        cashAmountCents: 1_000,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 0,
      },
    },
    {
      name: 'dois cartoes de credito: so o dinheiro e limitado a uma parte',
      input: {
        outcome: 'RECEIVED',
        parts: [
          { method: 'CREDIT_MACHINE', amountCents: 3_500, tenderedCents: null },
          { method: 'CREDIT_MACHINE', amountCents: 3_500 },
        ],
      },
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [
          { method: 'CREDIT_MACHINE', amountCents: 3_500, tenderedCents: null },
          { method: 'CREDIT_MACHINE', amountCents: 3_500, tenderedCents: null },
        ],
        receivedCents: 7_000,
        cashAmountCents: 0,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 0,
      },
    },
    {
      name: 'PARTIAL 30 de 70 (PAY03): faltam 40',
      input: {
        outcome: 'PARTIAL',
        parts: [{ method: 'CASH', amountCents: 3_000 }],
      },
      expected: {
        outcome: 'PARTIAL',
        reasonCode: null,
        parts: [{ method: 'CASH', amountCents: 3_000, tenderedCents: null }],
        receivedCents: 3_000,
        cashAmountCents: 3_000,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 4_000,
      },
    },
    {
      name: 'PARTIAL com nota e motivo: troco da parte, motivo guardado',
      input: {
        outcome: 'PARTIAL',
        parts: [{ method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 }],
        reasonCode: 'CUSTOMER_REFUSED',
      },
      expected: {
        outcome: 'PARTIAL',
        reasonCode: 'CUSTOMER_REFUSED',
        parts: [{ method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 }],
        receivedCents: 3_000,
        cashAmountCents: 3_000,
        cashTenderedCents: 5_000,
        changeCents: 2_000,
        openCents: 4_000,
      },
    },
    {
      name: 'PARTIAL a um centavo do saldo',
      input: {
        outcome: 'PARTIAL',
        parts: [{ method: 'PIX_EXTERNAL', amountCents: 6_999 }],
        reasonCode: 'OTHER',
      },
      expected: {
        outcome: 'PARTIAL',
        reasonCode: 'OTHER',
        parts: [
          { method: 'PIX_EXTERNAL', amountCents: 6_999, tenderedCents: null },
        ],
        receivedCents: 6_999,
        cashAmountCents: 0,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 1,
      },
    },
    {
      name: 'NOT_RECEIVED (PAY04): nada recebido, o saldo inteiro em aberto',
      input: { outcome: 'NOT_RECEIVED' },
      expected: {
        outcome: 'NOT_RECEIVED',
        reasonCode: null,
        parts: [],
        receivedCents: 0,
        cashAmountCents: 0,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 7_000,
      },
    },
    {
      name: 'NOT_RECEIVED "Cliente diz que ja pagou" (D4), lista vazia vale como ausente',
      input: {
        outcome: 'NOT_RECEIVED',
        parts: [],
        reasonCode: 'CUSTOMER_CLAIMS_PAID_ONLINE',
      },
      expected: {
        outcome: 'NOT_RECEIVED',
        reasonCode: 'CUSTOMER_CLAIMS_PAID_ONLINE',
        parts: [],
        receivedCents: 0,
        cashAmountCents: 0,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 7_000,
      },
    },
    {
      name: 'METHOD_UNKNOWN: recebeu o saldo sem saber a forma',
      input: { outcome: 'METHOD_UNKNOWN', parts: null, reasonCode: null },
      expected: {
        outcome: 'METHOD_UNKNOWN',
        reasonCode: null,
        parts: [],
        receivedCents: 7_000,
        cashAmountCents: 0,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 0,
      },
    },
    {
      name: 'o teto de entrada de dinheiro da API ainda e aceito',
      input: {
        outcome: 'RECEIVED',
        parts: [
          {
            method: 'CASH',
            amountCents: MAX_MONEY_INPUT_CENTS,
            tenderedCents: MAX_MONEY_INPUT_CENTS,
          },
        ],
      },
      due: MAX_MONEY_INPUT_CENTS,
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [
          {
            method: 'CASH',
            amountCents: MAX_MONEY_INPUT_CENTS,
            tenderedCents: MAX_MONEY_INPUT_CENTS,
          },
        ],
        receivedCents: MAX_MONEY_INPUT_CENTS,
        cashAmountCents: MAX_MONEY_INPUT_CENTS,
        cashTenderedCents: MAX_MONEY_INPUT_CENTS,
        changeCents: 0,
        openCents: 0,
      },
    },
    {
      name: 'um centavo devido, um centavo recebido',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: 1 }],
      },
      due: 1,
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [{ method: 'CASH', amountCents: 1, tenderedCents: null }],
        receivedCents: 1,
        cashAmountCents: 1,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 0,
      },
    },
    {
      name: 'link publico: forma ligada passa',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'PIX_EXTERNAL', amountCents: 7_000 }],
      },
      policy: PUBLIC_DEFAULT,
      expected: {
        outcome: 'RECEIVED',
        reasonCode: null,
        parts: [
          { method: 'PIX_EXTERNAL', amountCents: 7_000, tenderedCents: null },
        ],
        receivedCents: 7_000,
        cashAmountCents: 0,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 0,
      },
    },
    {
      name: 'loja so-online ainda aceita NOT_RECEIVED (nao declara forma)',
      input: { outcome: 'NOT_RECEIVED', reasonCode: 'PAY_LATER' },
      policy: doorPaymentPolicy(
        'PUBLIC_LINK',
        {
          publicOrderAcceptsCashOnDelivery: false,
          publicOrderAcceptsCardOnDelivery: false,
          publicOrderAcceptsPixOnDelivery: false,
        },
        null,
      ),
      expected: {
        outcome: 'NOT_RECEIVED',
        reasonCode: 'PAY_LATER',
        parts: [],
        receivedCents: 0,
        cashAmountCents: 0,
        cashTenderedCents: null,
        changeCents: 0,
        openCents: 7_000,
      },
    },
  ];

  it.each(accepts)('aceita: $name', (row) => {
    const payment = accepted(
      validateDoorPayment(row.input, row.due ?? DUE, row.policy ?? INTERNAL),
    );
    expect(payment).toEqual(row.expected);
  });

  it('cada aceite respeita as invariantes das colunas (§1.2) e so tem centavos inteiros', () => {
    for (const row of accepts) {
      const due = row.due ?? DUE;
      const payment = accepted(
        validateDoorPayment(row.input, due, row.policy ?? INTERNAL),
      );
      // CHECK do banco: (outcome = NOT_RECEIVED) = (receivedCents = 0).
      expect(payment.outcome === 'NOT_RECEIVED').toBe(
        payment.receivedCents === 0,
      );
      expect(payment.receivedCents + payment.openCents).toBe(due);
      expect(payment.changeCents).toBeGreaterThanOrEqual(0);
      expect(payment.changeCents).toBe(
        payment.cashTenderedCents === null
          ? 0
          : payment.cashTenderedCents - payment.cashAmountCents,
      );
      if (payment.parts.length > 0) {
        expect(
          payment.parts.reduce((sum, part) => sum + part.amountCents, 0),
        ).toBe(payment.receivedCents);
      }
      for (const value of [
        payment.receivedCents,
        payment.cashAmountCents,
        payment.changeCents,
        payment.openCents,
        ...payment.parts.map((part) => part.amountCents),
      ]) {
        expect(Number.isSafeInteger(value)).toBe(true);
      }
    }
  });

  type Refuse = {
    name: string;
    input: DoorPaymentInput;
    due?: number | null;
    policy?: DoorPaymentPolicy;
    expected: Partial<DoorPaymentRefusal> & Pick<DoorPaymentRefusal, 'code'>;
  };
  const cashOnly = (amountCents: number, tenderedCents?: number) => ({
    method: 'CASH',
    amountCents,
    tenderedCents,
  });
  const refuses: Refuse[] = [
    {
      name: 'porta de parceiro pre-pago recusa ate "nao recebi"',
      input: { outcome: 'NOT_RECEIVED' },
      policy: IFOOD_PREPAID,
      expected: { code: 'COURIER_PAYMENT_PARTNER_AUTHORITY', status: 400 },
    },
    {
      name: 'porta de parceiro sem conta local recusa o recebimento',
      input: { outcome: 'RECEIVED', parts: [cashOnly(7_000)] },
      policy: IFOOD_NO_BILL,
      expected: { code: 'COURIER_PAYMENT_PARTNER_AUTHORITY', status: 400 },
    },
    {
      name: 'resultado fora da lista',
      input: { outcome: 'PAID' },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'OUTCOME',
        partIndex: null,
      },
    },
    {
      name: 'porta ja paga (saldo nulo) nao declara',
      input: { outcome: 'RECEIVED', parts: [cashOnly(7_000)] },
      due: null,
      expected: {
        code: 'COURIER_DECLARATION_NOT_ALLOWED',
        status: 400,
        message:
          'Esta entrega não tem pagamento na porta; não há forma a declarar.',
      },
    },
    {
      name: 'saldo zero nao declara nem "nao recebi"',
      input: { outcome: 'NOT_RECEIVED' },
      due: 0,
      expected: { code: 'COURIER_DECLARATION_NOT_ALLOWED' },
    },
    {
      name: 'motivo fora da lista',
      input: { outcome: 'NOT_RECEIVED', reasonCode: 'TIP' },
      expected: { code: 'COURIER_PAYMENT_INVALID', rule: 'REASON_CODE' },
    },
    {
      name: 'motivo em RECEIVED',
      input: {
        outcome: 'RECEIVED',
        parts: [cashOnly(7_000)],
        reasonCode: 'OTHER',
      },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'REASON_NOT_ALLOWED',
      },
    },
    {
      name: 'motivo em METHOD_UNKNOWN',
      input: { outcome: 'METHOD_UNKNOWN', reasonCode: 'OTHER' },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'REASON_NOT_ALLOWED',
      },
    },
    {
      name: 'NOT_RECEIVED com partes',
      input: { outcome: 'NOT_RECEIVED', parts: [cashOnly(100)] },
      expected: { code: 'COURIER_PAYMENT_INVALID', rule: 'PARTS_NOT_ALLOWED' },
    },
    {
      name: 'METHOD_UNKNOWN com partes',
      input: { outcome: 'METHOD_UNKNOWN', parts: [cashOnly(7_000)] },
      expected: { code: 'COURIER_PAYMENT_INVALID', rule: 'PARTS_NOT_ALLOWED' },
    },
    {
      name: 'RECEIVED sem partes',
      input: { outcome: 'RECEIVED' },
      expected: { code: 'COURIER_PAYMENT_INVALID', rule: 'PARTS_COUNT' },
    },
    {
      name: 'RECEIVED com lista vazia',
      input: { outcome: 'RECEIVED', parts: [] },
      expected: { code: 'COURIER_PAYMENT_INVALID', rule: 'PARTS_COUNT' },
    },
    {
      name: 'PARTIAL sem partes (0 < soma)',
      input: { outcome: 'PARTIAL', parts: [] },
      expected: { code: 'COURIER_PAYMENT_INVALID', rule: 'PARTS_COUNT' },
    },
    {
      name: 'cinco partes',
      input: {
        outcome: 'RECEIVED',
        parts: [
          { method: 'CREDIT_MACHINE', amountCents: 1_000 },
          { method: 'DEBIT_MACHINE', amountCents: 1_000 },
          { method: 'PIX_EXTERNAL', amountCents: 1_000 },
          { method: 'VOUCHER', amountCents: 1_000 },
          cashOnly(3_000),
        ],
      },
      expected: { code: 'COURIER_PAYMENT_INVALID', rule: 'PARTS_COUNT' },
    },
    ...[
      'PIX_ONLINE',
      'CARD_ONLINE',
      'COURTESY',
      'PENDING',
      'CHANNEL_PREPAID',
      'CARD_TERMINAL_CREDIT',
      'CARD_TERMINAL_DEBIT',
      'cash',
    ].map((method): Refuse => ({
      name: `forma ${method} nao e de porta`,
      input: {
        outcome: 'RECEIVED',
        parts: [{ method, amountCents: 7_000 }],
      },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'METHOD',
        partIndex: 0,
      },
    })),
    {
      name: 'Pix na porta com a chave desligada (PAY09)',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'PIX_EXTERNAL', amountCents: 7_000 }],
      },
      policy: doorPaymentPolicy(
        'PUBLIC_LINK',
        { publicOrderAcceptsPixOnDelivery: false },
        null,
      ),
      expected: {
        code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
        status: 400,
        method: 'PIX_EXTERNAL',
        allowed: ['CASH', 'CREDIT_MACHINE', 'DEBIT_MACHINE'],
        message: 'Esta loja não recebe Pix na entrega.',
      },
    },
    {
      name: 'vale sem credenciamento no link publico',
      input: {
        outcome: 'PARTIAL',
        parts: [{ method: 'VOUCHER', amountCents: 1_000 }],
      },
      policy: PUBLIC_DEFAULT,
      expected: {
        code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
        method: 'VOUCHER',
        message: 'Esta loja não recebe vale-refeição na entrega.',
      },
    },
    {
      name: 'segunda parte com forma desligada',
      input: {
        outcome: 'RECEIVED',
        parts: [
          cashOnly(3_000),
          { method: 'DEBIT_MACHINE', amountCents: 4_000 },
        ],
      },
      policy: doorPaymentPolicy(
        'PUBLIC_LINK',
        { publicOrderAcceptsCardOnDelivery: false },
        null,
      ),
      expected: {
        code: 'COURIER_PAYMENT_METHOD_NOT_ALLOWED',
        method: 'DEBIT_MACHINE',
        allowed: ['CASH', 'PIX_EXTERNAL'],
        message: 'Esta loja não passa cartão na entrega.',
      },
    },
    ...[
      ['zero', 0],
      ['negativo', -100],
      ['fracionado (ponto flutuante)', 70.5],
      ['acima do teto', MAX_MONEY_INPUT_CENTS + 1],
      ['NaN', Number.NaN],
      ['infinito', Number.POSITIVE_INFINITY],
    ].map(([label, amountCents]): Refuse => ({
      name: `valor ${String(label)}`,
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: Number(amountCents) }],
      },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'AMOUNT',
        partIndex: 0,
      },
    })),
    {
      name: 'nota em Pix',
      input: {
        outcome: 'RECEIVED',
        parts: [
          { method: 'PIX_EXTERNAL', amountCents: 7_000, tenderedCents: 7_000 },
        ],
      },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'TENDERED_NOT_CASH',
        partIndex: 0,
        message: 'A nota recebida só se declara em dinheiro.',
      },
    },
    {
      name: 'nota no cartao da segunda parte',
      input: {
        outcome: 'RECEIVED',
        parts: [
          cashOnly(3_000),
          {
            method: 'CREDIT_MACHINE',
            amountCents: 4_000,
            tenderedCents: 5_000,
          },
        ],
      },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'TENDERED_NOT_CASH',
        partIndex: 1,
      },
    },
    ...[
      ['zero', 0],
      ['fracionada', 10_000.5],
      ['acima do teto', MAX_MONEY_INPUT_CENTS + 1],
    ].map(([label, tenderedCents]): Refuse => ({
      name: `nota ${String(label)}`,
      input: {
        outcome: 'RECEIVED',
        parts: [cashOnly(7_000, Number(tenderedCents))],
      },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'TENDERED',
        partIndex: 0,
      },
    })),
    {
      name: 'nota menor que o valor em dinheiro',
      input: { outcome: 'RECEIVED', parts: [cashOnly(7_000, 5_000)] },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'TENDERED_BELOW_AMOUNT',
        partIndex: 0,
      },
    },
    {
      name: 'duas partes em dinheiro',
      input: {
        outcome: 'RECEIVED',
        parts: [cashOnly(3_000), cashOnly(4_000)],
      },
      expected: {
        code: 'COURIER_PAYMENT_INVALID',
        rule: 'CASH_PARTS',
        partIndex: 1,
      },
    },
    {
      name: 'RECEIVED que nao fecha o saldo (PAY02: so PARTIAL fica curto)',
      input: { outcome: 'RECEIVED', parts: [cashOnly(5_000)] },
      expected: {
        code: 'COURIER_PAYMENT_SUM_MISMATCH',
        dueCents: 7_000,
        sumCents: 5_000,
      },
    },
    {
      name: 'RECEIVED dividido que nao fecha',
      input: {
        outcome: 'RECEIVED',
        parts: [
          cashOnly(3_000, 5_000),
          { method: 'DEBIT_MACHINE', amountCents: 3_999 },
        ],
      },
      expected: {
        code: 'COURIER_PAYMENT_SUM_MISMATCH',
        dueCents: 7_000,
        sumCents: 6_999,
      },
    },
    {
      name: 'PARTIAL que cobre tudo e RECEIVED',
      input: { outcome: 'PARTIAL', parts: [cashOnly(7_000)] },
      expected: {
        code: 'COURIER_PAYMENT_SUM_MISMATCH',
        dueCents: 7_000,
        sumCents: 7_000,
        message:
          'A soma informada já cobre o valor a receber: declare como recebido.',
      },
    },
    {
      name: 'RECEIVED acima do saldo (D11: sem gorjeta)',
      input: { outcome: 'RECEIVED', parts: [cashOnly(8_000)] },
      expected: {
        code: 'COURIER_PAYMENT_EXCEEDS_DUE',
        status: 400,
        dueCents: 7_000,
        sumCents: 8_000,
      },
    },
    {
      name: 'PARTIAL acima do saldo',
      input: {
        outcome: 'PARTIAL',
        parts: [{ method: 'CREDIT_MACHINE', amountCents: 7_001 }],
      },
      expected: {
        code: 'COURIER_PAYMENT_EXCEEDS_DUE',
        dueCents: 7_000,
        sumCents: 7_001,
      },
    },
    {
      name: 'a nota nao conta na soma, o Pix a mais conta',
      input: {
        outcome: 'RECEIVED',
        parts: [
          cashOnly(7_000, 10_000),
          { method: 'PIX_EXTERNAL', amountCents: 100 },
        ],
      },
      expected: {
        code: 'COURIER_PAYMENT_EXCEEDS_DUE',
        dueCents: 7_000,
        sumCents: 7_100,
      },
    },
  ];

  it.each(refuses)('recusa: $name', (row) => {
    const refusal = refused(
      validateDoorPayment(
        row.input,
        row.due === undefined ? DUE : row.due,
        row.policy ?? INTERNAL,
      ),
    );
    expect(refusal).toMatchObject(row.expected);
  });

  it('as recusas levam so codigo, regra, forma e centavos — nada de PII — e mensagem em pt-BR', () => {
    const allowedKeys = new Set([
      'status',
      'code',
      'message',
      'rule',
      'partIndex',
      'method',
      'allowed',
      'dueCents',
      'sumCents',
    ]);
    for (const row of refuses) {
      const refusal = refused(
        validateDoorPayment(
          row.input,
          row.due === undefined ? DUE : row.due,
          row.policy ?? INTERNAL,
        ),
      );
      for (const key of Object.keys(refusal)) {
        expect(allowedKeys.has(key)).toBe(true);
      }
      expect(refusal.status).toBe(400);
      expect(refusal.message.length).toBeGreaterThan(10);
      expect(refusal.message).not.toMatch(/undefined|null|NaN/);
    }
  });

  it('o saldo e numero do servidor: nao inteiro ou negativo e defeito, e lanca', () => {
    const input: DoorPaymentInput = { outcome: 'NOT_RECEIVED' };
    expect(() => validateDoorPayment(input, 70.5, INTERNAL)).toThrow(
      MoneyInvariantError,
    );
    expect(() => validateDoorPayment(input, -1, INTERNAL)).toThrow(
      MoneyInvariantError,
    );
  });

  it('o vocabulario esta fixado', () => {
    expect([...DOOR_PAYMENT_OUTCOMES]).toEqual([
      'RECEIVED',
      'PARTIAL',
      'NOT_RECEIVED',
      'METHOD_UNKNOWN',
    ]);
    expect([...DOOR_PAYMENT_REASON_CODES]).toEqual([
      'CUSTOMER_REFUSED',
      'CARD_DECLINED',
      'CUSTOMER_CLAIMS_PAID_ONLINE',
      'PAY_LATER',
      'NO_CHANGE',
      'OTHER',
    ]);
    expect([...DOOR_PAYMENT_STATES]).toEqual([
      'DUE',
      'ONLINE_PENDING',
      'PAID',
      'COURTESY',
      'PARTNER',
      'UNKNOWN',
    ]);
    expect(DOOR_DECLARATION_MAX_REVISIONS).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Base (PAY06/PAY10), colunas de compatibilidade e partes gravadas
// ---------------------------------------------------------------------------

describe('paymentBasisRefusal — a base que o motoboy viu (§1.4)', () => {
  const due7000: DoorPaymentBasis = {
    dueCents: 7_000,
    state: 'DUE',
    declarationRevision: null,
  };
  const paid: DoorPaymentBasis = {
    dueCents: null,
    state: 'PAID',
    declarationRevision: null,
  };

  const basisCases: Array<{
    name: string;
    sent: DoorPaymentBasis;
    current: DoorPaymentBasis;
    paymentPresent: boolean;
    refused: boolean;
  }> = [
    {
      name: 'mesma base com pagamento: segue',
      sent: due7000,
      current: due7000,
      paymentPresent: true,
      refused: false,
    },
    {
      name: 'saldo mudou (R$ 100 virou R$ 60): recusa, nunca reinterpreta',
      sent: { ...due7000, dueCents: 10_000 },
      current: { ...due7000, dueCents: 6_000 },
      paymentPresent: true,
      refused: true,
    },
    {
      name: 'pago online no meio do caminho (PAY06): recusa',
      sent: due7000,
      current: paid,
      paymentPresent: true,
      refused: true,
    },
    {
      name: 'concluir sem pagamento numa porta que ficou paga: segue',
      sent: due7000,
      current: paid,
      paymentPresent: false,
      refused: false,
    },
    {
      name: 'concluir sem pagamento numa porta que passou a cobrar: recusa',
      sent: paid,
      current: due7000,
      paymentPresent: false,
      refused: true,
    },
    {
      name: 'online pendente visto e vigente, sem pagamento: segue',
      sent: {
        dueCents: 7_000,
        state: 'ONLINE_PENDING',
        declarationRevision: null,
      },
      current: {
        dueCents: 7_000,
        state: 'ONLINE_PENDING',
        declarationRevision: null,
      },
      paymentPresent: false,
      refused: false,
    },
    {
      name: 'no "Concluir", a revisao nao e comparada',
      sent: { ...due7000, declarationRevision: 1 },
      current: { ...due7000, declarationRevision: 2 },
      paymentPresent: true,
      refused: false,
    },
  ];

  it.each(basisCases)('$name', (row) => {
    const refusal = paymentBasisRefusal(row.sent, row.current, {
      paymentPresent: row.paymentPresent,
    });
    if (!row.refused) {
      expect(refusal).toBeNull();
      return;
    }
    expect(refusal).toEqual({
      status: 409,
      code: 'COURIER_PAYMENT_BASIS_CHANGED',
      current: row.current,
      message:
        'O pagamento desta entrega mudou. Confira o valor antes de concluir.',
    });
  });

  it('na correcao, a revisao e um CAS contra a ultima', () => {
    const current = { ...due7000, declarationRevision: 2 };
    expect(
      paymentBasisRefusal({ ...due7000, declarationRevision: 1 }, current, {
        paymentPresent: true,
        requireRevision: true,
      }),
    ).toMatchObject({ code: 'COURIER_PAYMENT_BASIS_CHANGED', current });
    expect(
      paymentBasisRefusal(current, current, {
        paymentPresent: true,
        requireRevision: true,
      }),
    ).toBeNull();
  });
});

describe('doorDeclarationCompatColumns — a projecao nas colunas de hoje (§1.2)', () => {
  const validate = (input: DoorPaymentInput) =>
    accepted(validateDoorPayment(input, 7_000, INTERNAL));

  it.each([
    {
      name: 'dinheiro com nota: forma e nota',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 }],
      },
      revision: 1,
      expected: {
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: 10_000,
      },
    },
    {
      name: 'dinheiro contado: a nota projetada e o proprio valor (troco zero)',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'CASH', amountCents: 7_000 }],
      },
      revision: 1,
      expected: {
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: 7_000,
      },
    },
    {
      name: 'debito: forma, sem nota',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'DEBIT_MACHINE', amountCents: 7_000 }],
      },
      revision: 1,
      expected: {
        courierDeclaredPaymentMethod: 'DEBIT_MACHINE',
        courierDeclaredTenderedCents: null,
      },
    },
    {
      name: 'dividido nao projeta',
      input: {
        outcome: 'RECEIVED',
        parts: [
          { method: 'CASH', amountCents: 3_000 },
          { method: 'DEBIT_MACHINE', amountCents: 4_000 },
        ],
      },
      revision: 1,
      expected: null,
    },
    {
      name: 'parcial nao projeta',
      input: {
        outcome: 'PARTIAL',
        parts: [{ method: 'CASH', amountCents: 3_000 }],
      },
      revision: 1,
      expected: null,
    },
    {
      name: 'nao recebido nao projeta',
      input: { outcome: 'NOT_RECEIVED' },
      revision: 1,
      expected: null,
    },
    {
      name: 'forma desconhecida nao projeta',
      input: { outcome: 'METHOD_UNKNOWN' },
      revision: 1,
      expected: null,
    },
    {
      name: 'revisao 2 nao reescreve as colunas',
      input: {
        outcome: 'RECEIVED',
        parts: [{ method: 'PIX_EXTERNAL', amountCents: 7_000 }],
      },
      revision: 2,
      expected: null,
    },
  ])('$name', (row) => {
    expect(
      doorDeclarationCompatColumns(validate(row.input), row.revision),
    ).toEqual(row.expected);
  });
});

describe('readDoorPaymentParts — as partes gravadas em Json', () => {
  it('ida e volta pelo Json devolve as mesmas partes', () => {
    const payment = accepted(
      validateDoorPayment(
        {
          outcome: 'RECEIVED',
          parts: [
            { method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 },
            { method: 'DEBIT_MACHINE', amountCents: 4_000 },
          ],
        },
        7_000,
        INTERNAL,
      ),
    );
    const stored: unknown = JSON.parse(JSON.stringify(payment.parts));
    expect(readDoorPaymentParts(stored)).toEqual(payment.parts);
    expect(readDoorPaymentParts([])).toEqual([]);
    expect(
      readDoorPaymentParts([{ method: 'VOUCHER', amountCents: 10 }]),
    ).toEqual([{ method: 'VOUCHER', amountCents: 10, tenderedCents: null }]);
  });

  it.each([
    ['nao e lista', { method: 'CASH', amountCents: 1 }],
    ['nulo', null],
    ['entrada que nao e objeto', ['CASH']],
    ['entrada lista', [['CASH', 1]]],
    ['forma online', [{ method: 'PIX_ONLINE', amountCents: 1 }]],
    ['valor fracionado', [{ method: 'CASH', amountCents: 1.5 }]],
    ['valor texto', [{ method: 'CASH', amountCents: '100' }]],
    ['nota zero', [{ method: 'CASH', amountCents: 1, tenderedCents: 0 }]],
  ])('%s → nulo', (_label, value) => {
    expect(readDoorPaymentParts(value)).toBeNull();
  });
});

describe('declarationCorrectable — D2', () => {
  const base = {
    stopStatus: 'DELIVERED' as const,
    settledAt: null,
    runCollectedAt: null,
    latestRevision: 1,
  };
  it.each([
    {
      name: 'entregue, sem baixa, sem recolher, revisao 1',
      ctx: base,
      ok: true,
    },
    {
      name: 'revisao 2 ainda corrige',
      ctx: { ...base, latestRevision: 2 },
      ok: true,
    },
    {
      name: 'revisao 3 e o teto',
      ctx: { ...base, latestRevision: 3 },
      ok: false,
    },
    {
      name: 'baixada',
      ctx: { ...base, settledAt: new Date('2026-09-27T20:00:00Z') },
      ok: false,
    },
    {
      name: 'corrida recolhida',
      ctx: { ...base, runCollectedAt: new Date('2026-09-27T20:00:00Z') },
      ok: false,
    },
    {
      name: 'ainda na rua',
      ctx: { ...base, stopStatus: 'DISPATCHED' as const },
      ok: false,
    },
    {
      name: 'status nao trazido pelo chamador',
      ctx: { ...base, stopStatus: undefined },
      ok: false,
    },
  ])('$name', (row) => {
    expect(declarationCorrectable(row.ctx)).toBe(row.ok);
  });
});

// ---------------------------------------------------------------------------
// A projecao da porta (PAY05) contra `stopPayment`
// ---------------------------------------------------------------------------

type ViewCase = {
  name: string;
  row?: DoorPaymentRow;
  ticket?: DoorPaymentTicket & { cashChangeCents: number | null };
  bill?: DoorPaymentBill;
  charges?: DoorPaymentCharge[];
  policy?: DoorPaymentPolicy;
};

const entrega = (overrides: Partial<DoorPaymentRow> = {}): DoorPaymentRow => ({
  totalCents: 5_080,
  paymentStatus: 'PENDING',
  paymentMethod: null,
  ...overrides,
});

function viewOf(item: ViewCase): DoorPaymentView {
  return doorPaymentView({
    row: item.row,
    ticket: item.ticket,
    bill: item.bill,
    ticketCharges: item.charges,
    policy: item.policy ?? INTERNAL,
  });
}

function compat(view: DoorPaymentView) {
  return {
    method: view.method,
    changeForCents: view.changeForCents,
    totalCents: view.totalCents,
    declared: view.declared,
    needsDeclaration: view.needsDeclaration,
  };
}

/**
 * A LEITURA DE ANTES DO 4.2, congelada aqui como referencia. Ate o 4.2 ela
 * era o corpo de `stopPayment`; o 4.2 trocou esse corpo pela projecao de
 * `doorPaymentView`, e as tabelas abaixo continuam comparando as DUAS leituras
 * caso a caso (onde concordam e, no PAY05, onde tinham de discordar). Copia
 * literal da logica de `courier-stop-payment.ts` em ca38bed6.
 */
function legacyStopPayment(
  row: DoorPaymentRow | undefined,
  ticket: (DoorPaymentTicket & { cashChangeCents: number | null }) | undefined,
  bill: DoorPaymentBill | undefined,
): CourierStopPayment {
  if (!row) {
    return {
      method: 'UNKNOWN',
      changeForCents: null,
      totalCents: null,
      declared: null,
      needsDeclaration: false,
    };
  }
  const declared = readCourierDeclaration(row);
  const remaining = bill
    ? Math.max(0, bill.totalCents - bill.paidCents)
    : row.totalCents;
  const onlineIntent =
    ticket?.paymentIntent === 'PIX_ONLINE' ||
    ticket?.paymentIntent === 'CARD_ONLINE';
  const paid =
    row.paymentStatus === 'PREPAID' ||
    (bill !== undefined ? remaining === 0 : onlineIntent);
  if (paid) {
    return {
      method: 'PREPAID',
      changeForCents: null,
      totalCents: null,
      declared,
      needsDeclaration: false,
    };
  }
  if (row.paymentMethod === 'COURTESY') {
    return {
      method: 'COURTESY',
      changeForCents: null,
      totalCents: null,
      declared,
      needsDeclaration: false,
    };
  }
  const method: CourierStopPaymentMethod =
    ticket?.paymentIntent === 'CASH_ON_DELIVERY' ||
    ticket?.paymentIntent === 'CARD_ON_DELIVERY' ||
    ticket?.paymentIntent === 'PIX_ON_DELIVERY' ||
    ticket?.paymentIntent === 'VOUCHER_ON_DELIVERY'
      ? ticket.paymentIntent
      : row.paymentMethod === 'CASH'
        ? 'CASH_ON_DELIVERY'
        : row.paymentMethod === 'CREDIT_MACHINE' ||
            row.paymentMethod === 'DEBIT_MACHINE'
          ? 'CARD_ON_DELIVERY'
          : row.paymentMethod === 'PIX_EXTERNAL'
            ? 'PIX_ON_DELIVERY'
            : row.paymentMethod === 'VOUCHER'
              ? 'VOUCHER_ON_DELIVERY'
              : 'UNKNOWN';
  const changeForCents =
    method === 'CASH_ON_DELIVERY' ? (ticket?.cashTenderedCents ?? null) : null;
  return {
    method,
    changeForCents,
    totalCents: remaining,
    declared,
    needsDeclaration: needsCourierDeclaration(
      { method, changeForCents, totalCents: remaining },
      declared,
    ),
  };
}

const oldOf = (item: ViewCase) =>
  legacyStopPayment(item.row, item.ticket, item.bill);

/**
 * O `stopPayment` DE HOJE (4.2) E a projecao da vista, com as mesmas cobrancas
 * e a mesma politica: um calculador so (FIN06).
 */
const newOf = (item: ViewCase) =>
  stopPayment(item.row, item.ticket, item.bill, {
    ticketCharges: item.charges,
    policy: item.policy ?? INTERNAL,
  });

describe('doorPaymentView — onde a leitura antiga estava certa, as duas concordam', () => {
  const at = new Date('2026-09-26T20:00:00.000Z');
  const agree: Array<ViewCase & { state: DoorPaymentView['state'] }> = [
    { name: 'sem linha', state: 'UNKNOWN' },
    {
      name: 'dinheiro com nota combinada',
      row: entrega({ paymentMethod: 'CASH' }),
      ticket: {
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: 7_000,
        cashChangeCents: 1_920,
      },
      state: 'DUE',
    },
    {
      name: 'dinheiro sem nota: pede declaracao',
      row: entrega({ paymentMethod: 'CASH' }),
      ticket: { paymentIntent: 'CASH_ON_DELIVERY', cashChangeCents: 1_920 },
      state: 'DUE',
    },
    {
      name: 'o que falta da conta vence o total',
      row: entrega({ totalCents: 12_000, paymentMethod: 'CASH' }),
      ticket: { paymentIntent: 'CASH_ON_DELIVERY', cashChangeCents: null },
      bill: { totalCents: 12_000, paidCents: 5_000 },
      state: 'DUE',
    },
    {
      name: 'cartao na porta pede credito x debito',
      row: entrega(),
      ticket: { paymentIntent: 'CARD_ON_DELIVERY', cashChangeCents: null },
      state: 'DUE',
    },
    {
      name: 'balcao com debito gravado',
      row: entrega({ paymentMethod: 'DEBIT_MACHINE' }),
      state: 'DUE',
    },
    {
      name: 'balcao em dinheiro sem ticket',
      row: entrega({ paymentMethod: 'CASH' }),
      state: 'DUE',
    },
    {
      name: 'Pix na porta nao pergunta nada',
      row: entrega({ paymentMethod: 'PIX_EXTERNAL' }),
      state: 'DUE',
    },
    {
      name: 'vale na porta',
      row: entrega({ paymentMethod: 'VOUCHER' }),
      state: 'DUE',
    },
    {
      name: 'intencao de vale no ticket',
      row: entrega(),
      ticket: { paymentIntent: 'VOUCHER_ON_DELIVERY', cashChangeCents: null },
      state: 'DUE',
    },
    {
      name: 'balcao sem forma nenhuma: pergunta',
      row: entrega(),
      state: 'DUE',
    },
    {
      name: 'carimbo PREPAID da baixa',
      row: entrega({ paymentStatus: 'PREPAID' }),
      state: 'PAID',
    },
    {
      name: 'conta sem saldo',
      row: entrega(),
      bill: { totalCents: 5_080, paidCents: 5_080 },
      state: 'PAID',
    },
    {
      name: 'conta paga a mais nao vira saldo negativo',
      row: entrega(),
      bill: { totalCents: 5_080, paidCents: 6_000 },
      state: 'PAID',
    },
    {
      name: 'Pix online com conta sem saldo',
      row: entrega(),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      bill: { totalCents: 5_080, paidCents: 5_080 },
      state: 'PAID',
    },
    {
      name: 'Pix online SEM conta com cobranca PAID',
      row: entrega(),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      charges: [{ status: 'EXPIRED' }, { status: 'PAID' }],
      state: 'PAID',
    },
    {
      name: 'cartao online SEM conta com cobranca SETTLED',
      row: entrega(),
      ticket: { paymentIntent: 'CARD_ONLINE', cashChangeCents: null },
      charges: [{ status: 'SETTLED' }],
      state: 'PAID',
    },
    {
      name: 'Pix online com conta EM ABERTO: cobra o saldo e pergunta',
      row: entrega({ totalCents: 12_000 }),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      bill: { totalCents: 12_000, paidCents: 5_000 },
      state: 'ONLINE_PENDING',
    },
    {
      name: 'cartao online com conta em aberto',
      row: entrega({ totalCents: 12_000 }),
      ticket: { paymentIntent: 'CARD_ONLINE', cashChangeCents: null },
      bill: { totalCents: 12_000, paidCents: 5_000 },
      state: 'ONLINE_PENDING',
    },
    {
      name: 'conta em aberto vence cobranca paga ainda nao registrada',
      row: entrega({ totalCents: 12_000 }),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      bill: { totalCents: 12_000, paidCents: 5_000 },
      charges: [{ status: 'PAID' }],
      state: 'ONLINE_PENDING',
    },
    {
      name: 'carimbo PREPAID vence conta em aberto',
      row: entrega({ paymentStatus: 'PREPAID' }),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      bill: { totalCents: 5_080, paidCents: 0 },
      state: 'PAID',
    },
    {
      name: 'cortesia',
      row: entrega({ paymentMethod: 'COURTESY' }),
      state: 'COURTESY',
    },
    {
      name: 'declaracao gravada desce e para de pedir',
      row: entrega({
        paymentMethod: 'CREDIT_MACHINE',
        courierDeclaredPaymentMethod: 'DEBIT_MACHINE',
        courierDeclaredTenderedCents: null,
        courierDeclaredAt: at,
      }),
      state: 'DUE',
    },
    {
      name: 'declaracao em dinheiro com nota',
      row: entrega({
        paymentMethod: 'CASH',
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: 10_000,
        courierDeclaredAt: at,
      }),
      state: 'DUE',
    },
    {
      name: 'declaracao antiga numa porta ja paga continua visivel',
      row: entrega({
        paymentStatus: 'PREPAID',
        courierDeclaredPaymentMethod: 'CASH',
        courierDeclaredTenderedCents: null,
        courierDeclaredAt: at,
      }),
      state: 'PAID',
    },
    {
      name: 'iFood com conta local nao pre-paga: a conta manda',
      row: entrega({ paymentMethod: 'CASH' }),
      bill: { totalCents: 5_080, paidCents: 1_000 },
      policy: doorPaymentPolicy('IFOOD', null, {
        hasLocalBill: true,
        prepaid: false,
      }),
      state: 'DUE',
    },
    {
      name: 'iFood com conta local quitada pelo repasse',
      row: entrega(),
      bill: { totalCents: 5_080, paidCents: 5_080 },
      policy: IFOOD_PREPAID,
      state: 'PAID',
    },
    {
      name: 'link publico com as formas de hoje ligadas',
      row: entrega(),
      ticket: { paymentIntent: 'CARD_ON_DELIVERY', cashChangeCents: null },
      policy: PUBLIC_DEFAULT,
      state: 'DUE',
    },
  ];

  it.each(agree)('$name', (item) => {
    const view = viewOf(item);
    expect(compat(view)).toEqual(oldOf(item));
    expect(newOf(item)).toEqual(compat(view));
    expect(view.state).toBe(item.state);
  });
});

describe('doorPaymentView — PAY05: a intencao online sozinha nunca e "pago"', () => {
  const differ: Array<
    ViewCase & {
      expected: Pick<
        DoorPaymentView,
        | 'state'
        | 'method'
        | 'totalCents'
        | 'dueCents'
        | 'needsDeclaration'
        | 'proven'
      >;
    }
  > = [
    {
      name: 'Pix online sem conta e sem cobranca: ONLINE_PENDING, cobra o total',
      row: entrega(),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      expected: {
        state: 'ONLINE_PENDING',
        method: 'UNKNOWN',
        totalCents: 5_080,
        dueCents: 5_080,
        needsDeclaration: true,
        proven: { paidCents: 0, online: 'NONE' },
      },
    },
    {
      name: 'cartao online sem conta com cobranca PENDING',
      row: entrega(),
      ticket: { paymentIntent: 'CARD_ONLINE', cashChangeCents: null },
      charges: [{ status: 'PENDING' }],
      expected: {
        state: 'ONLINE_PENDING',
        method: 'UNKNOWN',
        totalCents: 5_080,
        dueCents: 5_080,
        needsDeclaration: true,
        proven: { paidCents: 0, online: 'PENDING' },
      },
    },
    {
      name: 'Pix online sem conta com cobrancas mortas (expirada, falha, cancelada)',
      row: entrega(),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      charges: [
        { status: 'EXPIRED' },
        { status: 'FAILED' },
        { status: 'CANCELLED' },
      ],
      expected: {
        state: 'ONLINE_PENDING',
        method: 'UNKNOWN',
        totalCents: 5_080,
        dueCents: 5_080,
        needsDeclaration: true,
        proven: { paidCents: 0, online: 'NONE' },
      },
    },
    {
      name: 'Pix online sem conta, cobranca em disputa: nao prova',
      row: entrega(),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      charges: [{ status: 'DISPUTED' }],
      expected: {
        state: 'ONLINE_PENDING',
        method: 'UNKNOWN',
        totalCents: 5_080,
        dueCents: 5_080,
        needsDeclaration: true,
        proven: { paidCents: 0, online: 'PENDING' },
      },
    },
    {
      name: 'Pix online sem conta, forma de balcao gravada em dinheiro',
      row: entrega({ paymentMethod: 'CASH' }),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      expected: {
        state: 'ONLINE_PENDING',
        method: 'CASH_ON_DELIVERY',
        totalCents: 5_080,
        dueCents: 5_080,
        needsDeclaration: true,
        proven: { paidCents: 0, online: 'NONE' },
      },
    },
    {
      name: 'Pix online sem conta numa cortesia: cortesia, nao "pago"',
      row: entrega({ paymentMethod: 'COURTESY' }),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
      expected: {
        state: 'COURTESY',
        method: 'COURTESY',
        totalCents: null,
        dueCents: null,
        needsDeclaration: false,
        proven: { paidCents: 0, online: 'NONE' },
      },
    },
  ];

  it.each(differ)('$name', (item) => {
    // A leitura antiga dizia "Ja pago" em todos estes casos.
    expect(oldOf(item)).toMatchObject({ method: 'PREPAID', totalCents: null });
    const view = viewOf(item);
    expect(view).toMatchObject(item.expected);
    // E o `stopPayment` de hoje ja diz o que a vista diz (4.2).
    expect(newOf(item)).toEqual(compat(view));
    expect(view.state).not.toBe('PAID');
    expect(doorPaymentChoiceRequired(view.state)).toBe(
      view.state === 'ONLINE_PENDING',
    );
  });

  it('os tres casos do plano de teste (§7, PAY05)', () => {
    const pix = { paymentIntent: 'PIX_ONLINE' as const };
    expect(
      doorPaymentView({
        row: entrega(),
        ticket: pix,
        bill: undefined,
        policy: INTERNAL,
      }).state,
    ).toBe('ONLINE_PENDING');
    expect(
      doorPaymentView({
        row: entrega(),
        ticket: pix,
        bill: undefined,
        ticketCharges: [{ status: 'PAID' }],
        policy: INTERNAL,
      }).state,
    ).toBe('PAID');
    const withBalance = doorPaymentView({
      row: entrega(),
      ticket: pix,
      bill: { totalCents: 5_080, paidCents: 80 },
      ticketCharges: [{ status: 'PAID' }],
      policy: INTERNAL,
    });
    expect(withBalance).toMatchObject({
      state: 'ONLINE_PENDING',
      dueCents: 5_000,
      proven: { paidCents: 80, online: 'PAID' },
    });
  });
});

describe('doorPaymentView — a politica decide: nunca convida declaracao que seria recusada (PAY09)', () => {
  const differ: Array<
    ViewCase & {
      expected: Pick<
        DoorPaymentView,
        | 'state'
        | 'method'
        | 'totalCents'
        | 'needsDeclaration'
        | 'allowedMethods'
      >;
    }
  > = [
    {
      name: 'iFood pago no aplicativo sem conta local: nada a cobrar',
      row: entrega({ paymentMethod: 'CHANNEL_PREPAID' }),
      policy: IFOOD_PREPAID,
      expected: {
        state: 'PARTNER',
        method: 'PREPAID',
        totalCents: null,
        needsDeclaration: false,
        allowedMethods: [],
      },
    },
    {
      name: 'iFood sem conta local e nao pre-pago: mostra o valor, nao pede declaracao',
      row: entrega(),
      policy: IFOOD_NO_BILL,
      expected: {
        state: 'PARTNER',
        method: 'UNKNOWN',
        totalCents: 5_080,
        needsDeclaration: false,
        allowedMethods: [],
      },
    },
    {
      name: 'iFood pre-pago com conta local ainda em aberto: o parceiro responde',
      row: entrega(),
      bill: { totalCents: 5_080, paidCents: 0 },
      policy: doorPaymentPolicy('IFOOD', null, {
        hasLocalBill: true,
        prepaid: true,
      }),
      expected: {
        state: 'PARTNER',
        method: 'PREPAID',
        totalCents: null,
        needsDeclaration: false,
        allowedMethods: [],
      },
    },
    {
      name: 'loja so-online: cartao na porta sem forma aceita nao pede declaracao',
      row: entrega(),
      ticket: { paymentIntent: 'CARD_ON_DELIVERY', cashChangeCents: null },
      policy: doorPaymentPolicy(
        'PUBLIC_LINK',
        {
          publicOrderAcceptsCashOnDelivery: false,
          publicOrderAcceptsCardOnDelivery: false,
          publicOrderAcceptsPixOnDelivery: false,
        },
        null,
      ),
      expected: {
        state: 'DUE',
        method: 'CARD_ON_DELIVERY',
        totalCents: 5_080,
        needsDeclaration: false,
        allowedMethods: [],
      },
    },
    {
      name: 'pedido de valor zero sem conta: nada a declarar',
      row: entrega({ totalCents: 0 }),
      ticket: { paymentIntent: 'CARD_ON_DELIVERY', cashChangeCents: null },
      expected: {
        state: 'DUE',
        method: 'CARD_ON_DELIVERY',
        totalCents: 0,
        needsDeclaration: false,
        allowedMethods: FIVE,
      },
    },
  ];

  it.each(differ)('$name', (item) => {
    const view = viewOf(item);
    expect(view).toMatchObject(item.expected);
    // A leitura antiga pedia declaracao (ou cobrava) nestas portas.
    expect(compat(view)).not.toEqual(oldOf(item));
    expect(newOf(item)).toEqual(compat(view));
  });

  it('a declaracao nessas portas seria mesmo recusada', () => {
    const cash = {
      outcome: 'RECEIVED',
      parts: [{ method: 'CASH', amountCents: 5_080 }],
    };
    const card = {
      outcome: 'RECEIVED',
      parts: [{ method: 'CREDIT_MACHINE', amountCents: 5_080 }],
    };
    expect(refused(validateDoorPayment(cash, 5_080, IFOOD_NO_BILL)).code).toBe(
      'COURIER_PAYMENT_PARTNER_AUTHORITY',
    );
    expect(
      refused(
        validateDoorPayment(
          card,
          5_080,
          doorPaymentPolicy(
            'PUBLIC_LINK',
            { publicOrderAcceptsCardOnDelivery: false },
            null,
          ),
        ),
      ).code,
    ).toBe('COURIER_PAYMENT_METHOD_NOT_ALLOWED');
    expect(refused(validateDoorPayment(card, 0, INTERNAL)).code).toBe(
      'COURIER_DECLARATION_NOT_ALLOWED',
    );
  });
});

describe('doorPaymentView — invariantes, base e declaracao', () => {
  const raw: Array<Omit<ViewCase, 'name'>> = [
    {},
    { row: entrega() },
    { row: entrega({ paymentStatus: 'PREPAID' }) },
    { row: entrega({ paymentMethod: 'COURTESY' }) },
    {
      row: entrega(),
      ticket: { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
    },
    {
      row: entrega({ paymentMethod: 'CASH' }),
      ticket: {
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: 10_000,
        cashChangeCents: 4_920,
      },
      bill: { totalCents: 5_080, paidCents: 80 },
    },
    { row: entrega(), policy: IFOOD_NO_BILL },
    { row: entrega(), policy: IFOOD_PREPAID },
  ];
  const samples: ViewCase[] = raw.map((item, index) => ({
    name: `amostra ${index}`,
    ...item,
  }));

  it('`totalCents === dueCents`, `expected === method`, a base espelha o estado', () => {
    for (const item of samples) {
      const view = viewOf(item);
      expect(view.totalCents).toBe(view.dueCents);
      expect(view.expected).toBe(view.method);
      expect(view.basis).toEqual({
        dueCents: view.dueCents,
        state: view.state,
        declarationRevision: null,
      });
      if (view.state === 'PAID' || view.state === 'COURTESY') {
        expect(view.dueCents).toBeNull();
        expect(view.needsDeclaration).toBe(false);
      }
      expect(view.allowedMethods).toEqual(
        item.row ? [...(item.policy ?? INTERNAL).allowedMethods] : [],
      );
      expect(DOOR_PAYMENT_STATES).toContain(view.state);
    }
  });

  const declarationRow = (
    overrides: Partial<DoorDeclarationRow> = {},
  ): DoorDeclarationRow => ({
    id: 'decl-2',
    revision: 2,
    outcome: 'PARTIAL',
    reasonCode: 'CUSTOMER_REFUSED',
    parts: [{ method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 }],
    receivedCents: 3_000,
    changeCents: 2_000,
    createdAt: new Date('2026-09-27T20:15:00.000Z'),
    ...overrides,
  });

  it('a ultima revisao desce inteira, entra na base e encerra o convite', () => {
    const view = doorPaymentView({
      row: entrega({ status: 'DELIVERED', settledAt: null }),
      ticket: { paymentIntent: 'CARD_ON_DELIVERY' },
      bill: { totalCents: 7_000, paidCents: 0 },
      declaration: declarationRow(),
      policy: INTERNAL,
      runCollectedAt: null,
    });
    expect(view.declaration).toEqual({
      id: 'decl-2',
      revision: 2,
      outcome: 'PARTIAL',
      reasonCode: 'CUSTOMER_REFUSED',
      parts: [{ method: 'CASH', amountCents: 3_000, tenderedCents: 5_000 }],
      receivedCents: 3_000,
      changeCents: 2_000,
      at: '2026-09-27T20:15:00.000Z',
      correctable: true,
    });
    expect(view.basis).toEqual({
      dueCents: 7_000,
      state: 'DUE',
      declarationRevision: 2,
    });
    // Cartao na porta pediria credito x debito — mas ja foi declarado.
    expect(view.needsDeclaration).toBe(false);
  });

  it('D2 na projecao: teto de revisoes, corrida recolhida e status ausente nao corrigem', () => {
    const base = {
      ticket: undefined,
      bill: { totalCents: 7_000, paidCents: 0 },
      policy: INTERNAL,
    };
    expect(
      doorPaymentView({
        ...base,
        row: entrega({ status: 'DELIVERED' }),
        declaration: declarationRow({ revision: 3 }),
      }).declaration?.correctable,
    ).toBe(false);
    expect(
      doorPaymentView({
        ...base,
        row: entrega({ status: 'DELIVERED' }),
        declaration: declarationRow(),
        runCollectedAt: new Date('2026-09-27T21:00:00.000Z'),
      }).declaration?.correctable,
    ).toBe(false);
    expect(
      doorPaymentView({
        ...base,
        row: entrega(),
        declaration: declarationRow(),
      }).declaration?.correctable,
    ).toBe(false);
  });

  it('linha de declaracao que ninguem desta casa escreveu nao vira declaracao inventada', () => {
    const view = doorPaymentView({
      row: entrega({ status: 'DELIVERED' }),
      ticket: undefined,
      bill: undefined,
      declaration: declarationRow({ outcome: 'TIP', reasonCode: 'X' }),
      policy: INTERNAL,
    });
    expect(view.declaration).toBeNull();
    const garbled = doorPaymentView({
      row: entrega({ status: 'DELIVERED' }),
      ticket: undefined,
      bill: undefined,
      declaration: declarationRow({ parts: 'x', reasonCode: 'X' }),
      policy: INTERNAL,
    });
    expect(garbled.declaration).toMatchObject({ parts: [], reasonCode: null });
  });

  const proofCases: Array<{
    name: string;
    charges: DoorPaymentCharge[];
    online: DoorOnlineProof;
  }> = [
    { name: 'nenhuma cobranca', charges: [], online: 'NONE' },
    { name: 'pendente', charges: [{ status: 'PENDING' }], online: 'PENDING' },
    {
      name: 'em disputa nao prova',
      charges: [{ status: 'DISPUTED' }],
      online: 'PENDING',
    },
    {
      name: 'mortas nao provam',
      charges: [
        { status: 'EXPIRED' },
        { status: 'FAILED' },
        { status: 'CANCELLED' },
        { status: 'CHARGED_BACK' },
      ],
      online: 'NONE',
    },
    {
      name: 'uma paga entre outras',
      charges: [{ status: 'PENDING' }, { status: 'PAID' }],
      online: 'PAID',
    },
    { name: 'liquidada', charges: [{ status: 'SETTLED' }], online: 'PAID' },
  ];

  it.each(proofCases)('prova online: $name → $online', (row) => {
    expect(onlineProofOf(row.charges)).toBe(row.online);
  });
});

// ---------------------------------------------------------------------------
// PAY08 — a conta da especie, de ponta a ponta, sem banco
// ---------------------------------------------------------------------------

describe('PAY08 — fundo 30, A em dinheiro com nota de 100, B pago online', () => {
  it('a declaracao aceita na porta e o recolhimento de hoje fecham a mesma especie', () => {
    const policy = PUBLIC_DEFAULT;
    const changeFundCents = 3_000;

    // Parada A: deve 70, o motoboy declara dinheiro com nota de 100.
    const rowA: DoorPaymentRow = {
      totalCents: 7_000,
      paymentStatus: 'PENDING',
      paymentMethod: 'CASH',
      status: 'DISPATCHED',
    };
    const ticketA = {
      paymentIntent: 'CASH_ON_DELIVERY' as const,
      cashTenderedCents: 10_000,
    };
    const billA = { totalCents: 7_000, paidCents: 0 };
    const viewA = doorPaymentView({
      row: rowA,
      ticket: ticketA,
      bill: billA,
      policy,
    });
    expect(viewA).toMatchObject({
      state: 'DUE',
      dueCents: 7_000,
      changeForCents: 10_000,
    });
    const a = accepted(
      validateDoorPayment(
        {
          outcome: 'RECEIVED',
          parts: [
            { method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 },
          ],
        },
        viewA.dueCents,
        policy,
      ),
    );
    expect(a).toMatchObject({
      receivedCents: 7_000,
      cashAmountCents: 7_000,
      cashTenderedCents: 10_000,
      changeCents: 3_000,
    });

    // Parada B: 50 ja pagos por Pix online (conta quitada). Nada a declarar.
    const billB = { totalCents: 5_000, paidCents: 5_000 };
    const viewB = doorPaymentView({
      row: {
        totalCents: 5_000,
        paymentStatus: 'PENDING',
        paymentMethod: null,
        status: 'DISPATCHED',
      },
      ticket: { paymentIntent: 'PIX_ONLINE' },
      bill: billB,
      ticketCharges: [{ status: 'SETTLED' }],
      policy,
    });
    expect(viewB).toMatchObject({
      state: 'PAID',
      dueCents: null,
      proven: { paidCents: 5_000, online: 'PAID' },
    });
    expect(
      refused(
        validateDoorPayment(
          {
            outcome: 'RECEIVED',
            parts: [{ method: 'CASH', amountCents: 5_000 }],
          },
          viewB.dueCents,
          policy,
        ),
      ).code,
    ).toBe('COURIER_DECLARATION_NOT_ALLOWED');

    // O recolhimento de HOJE (o unico calculador) le a projecao nas colunas.
    const columnsA = doorDeclarationCompatColumns(a, 1);
    if (columnsA === null) throw new Error('A deveria projetar nas colunas');
    expect(columnsA).toEqual({
      courierDeclaredPaymentMethod: 'CASH',
      courierDeclaredTenderedCents: 10_000,
    });
    const stop = (
      overrides: Partial<RunStopInput> & { deliveryId: string },
    ): RunStopInput => ({
      routeSeq: null,
      status: 'DELIVERED',
      settledAt: null,
      returnedAt: null,
      courierReportedReturnAt: null,
      returnDueAt: null,
      paymentStatus: 'PENDING',
      paymentMethod: null,
      totalCents: 0,
      amountReceivedCents: null,
      changeCents: 0,
      courierDeclaredPaymentMethod: null,
      courierDeclaredTenderedCents: null,
      bill: null,
      ticket: null,
      requiresCode: false,
      partnerPrepaid: false,
      ...overrides,
    });
    const { collect, plan } = buildCollectSummary(
      [
        stop({
          deliveryId: 'A',
          routeSeq: 1,
          totalCents: 7_000,
          paymentMethod: 'CASH',
          bill: billA,
          ticket: ticketA,
          ...columnsA,
        }),
        stop({
          deliveryId: 'B',
          routeSeq: 2,
          totalCents: 5_000,
          bill: billB,
          ticket: { paymentIntent: 'PIX_ONLINE', cashTenderedCents: null },
        }),
      ],
      { changeFundCents, collectedAt: null, settlementPendingReason: null },
    );
    expect(plan.map((item) => item.kind)).toEqual(['CASH', 'PREPAID']);
    expect(plan[0].parts).toEqual([
      {
        method: 'CASH',
        amountCents: a.cashAmountCents,
        tenderedCents: a.cashTenderedCents,
        changeCents: a.changeCents,
      },
    ]);
    expect(collect).toMatchObject({
      expectedCashCents: 10_000,
      cashSalesCents: 7_000,
      changeFundCents: 3_000,
      prepaidCents: 5_000,
      electronic: [],
      unknown: [],
    });

    // A aritmetica, em centavos inteiros: especie = vendas + fundo + custodia
    // (zero aqui), e o pre-pago fica de fora, informado separado.
    const custodyCents = 0;
    expect(collect.expectedCashCents).toBe(
      collect.cashSalesCents + collect.changeFundCents + custodyCents,
    );
    // Na mao do motoboy: saiu com 30, deu 30 de troco, recebeu a nota de 100.
    expect(
      changeFundCents -
        a.changeCents +
        (a.cashTenderedCents ?? a.cashAmountCents),
    ).toBe(collect.expectedCashCents);
    expect(collect.prepaidCents).toBe(billB.paidCents);
  });
});
