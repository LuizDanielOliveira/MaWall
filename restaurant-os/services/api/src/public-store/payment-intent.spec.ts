import { BadRequestException } from '@nestjs/common';
import { PublicOrderPaymentIntent } from '@prisma/client';
import { resolvePaymentIntent } from './payment-intent';

const LIMITS = {
  maxChangeCents: 10_000,
  onlinePixEnabled: false,
  regionalization: { locale: 'pt-BR', currency: 'BRL' },
};

/**
 * Troco é a única parte do pedido que o cliente não pode calcular sozinho — não
 * por incapacidade, mas porque o valor que ele enxerga pode estar velho. Estes
 * testes fixam quem faz a conta e o que acontece quando o número não fecha.
 */
describe('intenção de pagamento do link público', () => {
  it('calcula o troco no servidor a partir do valor entregue', () => {
    expect(
      resolvePaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 5_000,
        },
        3_250,
        LIMITS,
      ),
    ).toEqual({
      paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      cashTenderedCents: 5_000,
      cashChangeCents: 1_750,
    });
  });

  it('ignora qualquer troco que venha do cliente', () => {
    // O DTO nem expõe o campo, mas o serviço é chamado com o objeto inteiro:
    // se um dia alguém adicionar `cashChangeCents` ao corpo, esta função
    // continua sendo a única fonte do número.
    const forjado = {
      paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      cashTenderedCents: 5_000,
      // O cliente pede R$ 49,00 de troco num pedido de R$ 32,50 pago com R$ 50.
      cashChangeCents: 4_900,
    } as never;

    // O servidor devolve 17,50 — a conta certa —, não os 49,00 pedidos.
    expect(resolvePaymentIntent(forjado, 3_250, LIMITS).cashChangeCents).toBe(
      1_750,
    );
  });

  it('trata "levo contado" como resposta legítima, não como zero', () => {
    // `null` e `0` são coisas diferentes: um diz "não preciso de troco", o
    // outro seria um valor informado errado.
    for (const tendered of [null, undefined]) {
      expect(
        resolvePaymentIntent(
          {
            paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
            cashTenderedCents: tendered,
          },
          3_250,
          LIMITS,
        ),
      ).toEqual({
        paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
        cashTenderedCents: null,
        cashChangeCents: null,
      });
    }
  });

  it('recusa valor menor que o total, sem culpar o cliente', () => {
    expect(() =>
      resolvePaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 1_000,
        },
        3_250,
        LIMITS,
      ),
    ).toThrow('menor que o total');
  });

  it('recusa troco acima do teto da loja', () => {
    // Um pedido de R$ 5 pago com R$ 200 não é um cliente: é um pedido de saque.
    expect(() =>
      resolvePaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 20_000,
        },
        500,
        LIMITS,
      ),
    ).toThrow(BadRequestException);
  });

  it('formata o teto com locale e moeda explícitos da filial', () => {
    expect(() =>
      resolvePaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 20_000,
        },
        500,
        {
          ...LIMITS,
          regionalization: { locale: 'en-US', currency: 'USD' },
        },
      ),
    ).toThrow('$100.00');
  });

  it('não grava troco quando o pagamento não é em dinheiro', () => {
    // Aceitar o campo em cartão gravaria um número que ninguém vai honrar.
    for (const intent of [
      PublicOrderPaymentIntent.CARD_ON_DELIVERY,
      PublicOrderPaymentIntent.PIX_ON_DELIVERY,
    ]) {
      expect(
        resolvePaymentIntent(
          { paymentIntent: intent, cashTenderedCents: 50_000 },
          3_250,
          LIMITS,
        ),
      ).toEqual({
        paymentIntent: intent,
        cashTenderedCents: null,
        cashChangeCents: null,
      });
    }
  });

  it('recusa Pix online enquanto o estorno não existir', () => {
    // `PagSeguroClient` não tem `refund`: um pedido pago que o restaurante
    // recusa viraria estorno manual no painel, com o cliente no telefone.
    expect(() =>
      resolvePaymentIntent(
        { paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE },
        3_250,
        LIMITS,
      ),
    ).toThrow('ainda nao esta disponivel');
  });

  it('aceita Pix online quando a loja for habilitada — o valor já existe', () => {
    // Contraprova: o bloqueio é de CONFIGURAÇÃO, não de enum ausente. Sem isto,
    // o teste acima passaria mesmo se o valor tivesse sido removido.
    expect(
      resolvePaymentIntent(
        { paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE },
        3_250,
        { ...LIMITS, onlinePixEnabled: true },
      ).paymentIntent,
    ).toBe(PublicOrderPaymentIntent.PIX_ONLINE);
  });
});
