import { BadRequestException } from '@nestjs/common';
import { OrderChannel, PublicOrderPaymentIntent } from '@prisma/client';
import { resolvePanelPaymentIntent } from './direct-order.service';
import { doorPaymentMethodOf } from '../delivery/door-payment-method';

/*
 * A FORMA DE PAGAMENTO DO PEDIDO FEITO NO PAINEL (07/11/2026). O dono: "em
 * criar pedidos, tanto balcao, retirada e principalmente entrega, nao tem como
 * colocar opcao de pagamento, dai nao sai opcao de pagamento em lugar nenhum".
 *
 * A validacao e a MESMA do link (`resolvePaymentIntent`), com duas diferencas
 * fixadas aqui: online nunca se escolhe no painel, e os interruptores da
 * vitrine (dinheiro/cartao/Pix na porta) nao travam o operador.
 */
const SETTINGS = {
  publicOrderMaxChangeCents: 10_000,
  allowOverpayment: false,
  publicOrderAcceptsVoucher: false,
  locale: 'pt-BR',
  currency: 'BRL',
};

describe('forma de pagamento escolhida no painel', () => {
  it('cartao, Pix e dinheiro na porta valem em qualquer canal', () => {
    for (const channel of [
      OrderChannel.COUNTER,
      OrderChannel.TAKEAWAY,
      OrderChannel.DELIVERY,
    ] as const) {
      for (const intent of [
        PublicOrderPaymentIntent.CARD_ON_DELIVERY,
        PublicOrderPaymentIntent.PIX_ON_DELIVERY,
        PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      ]) {
        expect(
          resolvePanelPaymentIntent(
            { paymentIntent: intent },
            5000,
            channel,
            SETTINGS,
          ),
        ).toEqual({ paymentIntent: intent, cashTenderedCents: null });
      }
    }
  });

  it('online nao se escolhe no painel: comanda diria PAGO sem prova', () => {
    for (const intent of [
      PublicOrderPaymentIntent.PIX_ONLINE,
      PublicOrderPaymentIntent.CARD_ONLINE,
    ]) {
      expect(() =>
        resolvePanelPaymentIntent(
          { paymentIntent: intent },
          5000,
          OrderChannel.DELIVERY,
          SETTINGS,
        ),
      ).toThrow(BadRequestException);
    }
  });

  it('entrega em dinheiro: grava com quanto paga; o troco e conta do servidor', () => {
    expect(
      resolvePanelPaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 10_000,
        },
        8_000,
        OrderChannel.DELIVERY,
        SETTINGS,
      ),
    ).toEqual({
      paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      cashTenderedCents: 10_000,
    });
  });

  it('nota menor que o total, ou troco acima do teto da filial, recusa o pedido', () => {
    expect(() =>
      resolvePanelPaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 5_000,
        },
        8_000,
        OrderChannel.DELIVERY,
        SETTINGS,
      ),
    ).toThrow('menor que o total');
    expect(() =>
      resolvePanelPaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 20_000,
        },
        8_000,
        OrderChannel.DELIVERY,
        SETTINGS,
      ),
    ).toThrow('troco de até');
  });

  it('troco so em dinheiro: "paga com" no cartao e descartado', () => {
    expect(
      resolvePanelPaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
          cashTenderedCents: 10_000,
        },
        8_000,
        OrderChannel.DELIVERY,
        SETTINGS,
      ).cashTenderedCents,
    ).toBeNull();
  });

  it('balcao e retirada seguem a regra do caixa para troco (allowOverpayment)', () => {
    const cash = {
      paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      cashTenderedCents: 10_000,
    };
    expect(() =>
      resolvePanelPaymentIntent(cash, 8_000, OrderChannel.TAKEAWAY, SETTINGS),
    ).toThrow(BadRequestException);
    expect(
      resolvePanelPaymentIntent(cash, 8_000, OrderChannel.TAKEAWAY, {
        ...SETTINGS,
        allowOverpayment: true,
      }).cashTenderedCents,
    ).toBe(10_000);
  });

  it('vale so onde a filial se credenciou', () => {
    const voucher = {
      paymentIntent: PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
    };
    expect(() =>
      resolvePanelPaymentIntent(voucher, 5000, OrderChannel.COUNTER, SETTINGS),
    ).toThrow(BadRequestException);
    expect(
      resolvePanelPaymentIntent(voucher, 5000, OrderChannel.COUNTER, {
        ...SETTINGS,
        publicOrderAcceptsVoucher: true,
      }).paymentIntent,
    ).toBe(PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY);
  });

  it('a corrida recebe na porta pela mesma regra do link: cartao fica para o comprovante', () => {
    expect(doorPaymentMethodOf('CASH_ON_DELIVERY')).toBe('CASH');
    expect(doorPaymentMethodOf('PIX_ON_DELIVERY')).toBe('PIX_EXTERNAL');
    expect(doorPaymentMethodOf('VOUCHER_ON_DELIVERY')).toBe('VOUCHER');
    expect(doorPaymentMethodOf('CARD_ON_DELIVERY')).toBeNull();
    expect(doorPaymentMethodOf('PIX_ONLINE')).toBeNull();
    expect(doorPaymentMethodOf(null)).toBeNull();
  });
});
