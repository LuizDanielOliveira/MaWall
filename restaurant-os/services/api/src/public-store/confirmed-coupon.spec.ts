import { CouponUnavailableException } from '../coupons/coupons.service';
import { assertTokenCarriesConfirmedCoupon } from './confirmed-coupon';

/**
 * A REGRA PURA DO `confirmedCouponCode` (02/10/2026). O fluxo inteiro, com
 * cotador e servico de pedido reais, esta em `public-order-cupom.spec.ts`;
 * aqui fica cada ramo, sozinho, incluindo a MESA (que la exigiria montar a
 * admissao de mesa inteira).
 */

const COM_CUPOM = { couponId: 'cupom-bemvindo', couponCode: 'BEMVINDO10' };

function recusa(run: () => void) {
  try {
    run();
  } catch (error: unknown) {
    return {
      status: (error as { getStatus(): number }).getStatus(),
      body: (error as { getResponse(): unknown }).getResponse(),
      tipo: error,
    };
  }
  return null;
}

describe('assertTokenCarriesConfirmedCoupon', () => {
  it.each([
    ['ausente', {}],
    ['nulo', { confirmedCouponCode: null }],
    ['vazio', { confirmedCouponCode: '' }],
    ['so espaco', { confirmedCouponCode: '   ' }],
  ])(
    'campo %s: o caminho de antes, com ou sem cupom no token',
    (_rotulo, dto) => {
      expect(
        recusa(() => assertTokenCarriesConfirmedCoupon(dto, null, false)),
      ).toBeNull();
      expect(
        recusa(() => assertTokenCarriesConfirmedCoupon(dto, COM_CUPOM, false)),
      ).toBeNull();
      // Nem a mesa recusa quem nao declarou cupom.
      expect(
        recusa(() => assertTokenCarriesConfirmedCoupon(dto, null, true)),
      ).toBeNull();
    },
  );

  it('o mesmo cupom (normalizado): passa', () => {
    expect(
      recusa(() =>
        assertTokenCarriesConfirmedCoupon(
          { confirmedCouponCode: 'bem vindo10' },
          COM_CUPOM,
          false,
        ),
      ),
    ).toBeNull();
  });

  it.each([
    ['sem token', null],
    ['token sem cupom', { couponId: null, couponCode: null }],
    ['token com outro cupom', { couponId: 'outro', couponCode: 'FRETEGRATIS' }],
    // Token antigo (antes do campo `couponCode`) com cupom: nao da para
    // provar que e o mesmo — recotar e barato, cobrar errado nao.
    [
      'token com cupom sem codigo',
      { couponId: 'cupom-bemvindo', couponCode: null },
    ],
  ])('%s: 422 QUOTE_STALE', (_rotulo, token) => {
    const refused = recusa(() =>
      assertTokenCarriesConfirmedCoupon(
        { confirmedCouponCode: 'BEMVINDO10' },
        token,
        false,
      ),
    );
    expect(refused?.tipo).toBeInstanceOf(CouponUnavailableException);
    expect(refused).toMatchObject({
      status: 422,
      body: {
        code: 'PUBLIC_COUPON_UNAVAILABLE',
        couponReason: 'QUOTE_STALE',
      },
    });
  });

  it('mesa com cupom declarado: a recusa da MESA (409), nunca "recote"', () => {
    const refused = recusa(() =>
      assertTokenCarriesConfirmedCoupon(
        { confirmedCouponCode: 'BEMVINDO10' },
        null,
        true,
      ),
    );
    expect(refused).toMatchObject({
      status: 409,
      body: { code: 'PUBLIC_COUPON_UNAVAILABLE', fulfillment: 'TABLE' },
    });
    expect(refused?.body).not.toHaveProperty('couponReason');
  });

  it('a frase do QUOTE_STALE nao manda remover um cupom que continua valendo', () => {
    const body = new CouponUnavailableException(
      'QUOTE_STALE',
    ).getResponse() as {
      message: string;
    };
    expect(body.message).not.toMatch(/remova/i);
    expect(body.message).toMatch(/nada foi cobrado/);
    // E o generico continua byte a byte o de sempre.
    expect(new CouponUnavailableException().getResponse()).toEqual({
      code: 'PUBLIC_COUPON_UNAVAILABLE',
      message:
        'Não foi possível aplicar este cupom a este pedido. Confira ou remova o cupom antes de enviar novamente.',
    });
  });
});
