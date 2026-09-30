import { CouponType } from '@prisma/client';
import {
  COUPON_DRAFT_REFUSAL,
  couponLifecycle,
  refuseCouponDraft,
  type CouponDraft,
} from './coupon-admin-rules';

/**
 * O CADASTRO, medido sem banco e sem Nest.
 *
 * Cada caso abaixo espelha um CHECK da migracao. O que ele prende nao e "a
 * funcao devolve um objeto": e que o dono recebe uma FRASE em vez de uma
 * violacao de constraint — a diferenca entre corrigir o campo e abrir chamado.
 */

const AGORA = new Date('2026-08-28T12:00:00.000Z');

function rascunho(patch: Partial<CouponDraft> = {}): CouponDraft {
  return {
    code: 'BEMVINDO10',
    type: CouponType.PERCENT,
    percentOff: 10,
    amountOffCents: null,
    minSubtotalCents: 0,
    startsAt: null,
    endsAt: null,
    maxRedemptions: 0,
    maxRedemptionsPerPhone: 1,
    appliesToPickup: true,
    appliesToDelivery: true,
    // Loja App v5: os defaults das colunas novas.
    isPublic: false,
    isWelcome: false,
    firstOrderOnly: false,
    headline: null,
    description: null,
    ...patch,
  };
}

describe('o cupom que pode nascer', () => {
  it('aceita os tres tipos com o valor que cada um exige', () => {
    expect(refuseCouponDraft(rascunho())).toBeNull();
    expect(
      refuseCouponDraft(
        rascunho({
          type: CouponType.FIXED,
          percentOff: null,
          amountOffCents: 1_500,
        }),
      ),
    ).toBeNull();
    expect(
      refuseCouponDraft(
        rascunho({ type: CouponType.FREE_SHIPPING, percentOff: null }),
      ),
    ).toBeNull();
  });

  it('normaliza o codigo antes de medir o tamanho', () => {
    // "bem vindo" tem 8 letras uteis: o espaco nao conta, porque ele nao chega
    // ao banco. Recusar aqui seria recusar o que a escrita aceitaria.
    expect(refuseCouponDraft(rascunho({ code: 'bem vindo' }))).toBeNull();
  });
});

describe('o cupom que nao pode nascer', () => {
  it('tipo sem o proprio valor — o desconto de zero que o dono acha que criou', () => {
    expect(refuseCouponDraft(rascunho({ percentOff: null }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.PERCENT_REQUIRED,
    );
    expect(
      refuseCouponDraft(rascunho({ type: CouponType.FIXED, percentOff: null }))
        ?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.AMOUNT_REQUIRED);
  });

  it('desconto acima do teto do proprio tipo', () => {
    expect(refuseCouponDraft(rascunho({ percentOff: 101 }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.PERCENT_OUT_OF_RANGE,
    );
    // Zero por cento nao e promocao: e um cupom que o cliente aplica e que nao
    // tira nada, e o suporte recebe a ligacao.
    expect(refuseCouponDraft(rascunho({ percentOff: 0 }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.PERCENT_OUT_OF_RANGE,
    );
    expect(
      refuseCouponDraft(
        rascunho({
          type: CouponType.FIXED,
          percentOff: null,
          amountOffCents: 10_000_001,
        }),
      )?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.AMOUNT_OUT_OF_RANGE);
  });

  it('dois valores no mesmo cupom — a conta teria duas respostas', () => {
    expect(refuseCouponDraft(rascunho({ amountOffCents: 500 }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.VALUE_NOT_FOR_TYPE,
    );
    expect(
      refuseCouponDraft(rascunho({ type: CouponType.FREE_SHIPPING }))?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.VALUE_NOT_FOR_TYPE);
  });

  it('janela invertida: uma promocao anunciada que nunca vale', () => {
    expect(
      refuseCouponDraft(
        rascunho({
          startsAt: new Date('2026-09-10T00:00:00.000Z'),
          endsAt: new Date('2026-09-01T00:00:00.000Z'),
        }),
      )?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.WINDOW_INVERTED);

    // Comeco e fim no MESMO instante e o mesmo defeito com outra cara: o
    // CHECK do banco e `<`, nao `<=`.
    expect(
      refuseCouponDraft(rascunho({ startsAt: AGORA, endsAt: new Date(AGORA) }))
        ?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.WINDOW_INVERTED);
  });

  it('sem modalidade nenhuma', () => {
    expect(
      refuseCouponDraft(
        rascunho({ appliesToPickup: false, appliesToDelivery: false }),
      )?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.NO_FULFILLMENT);
  });

  it('codigo curto demais ou com simbolo que o celular esconde', () => {
    expect(refuseCouponDraft(rascunho({ code: 'X1' }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.CODE_TOO_SHORT,
    );
    expect(refuseCouponDraft(rascunho({ code: '10%OFF' }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.CODE_CHARSET,
    );
  });

  it('devolve UM problema por vez, e o primeiro e o do campo de cima', () => {
    // Formulario de onze campos que acende onze erros de uma vez ensina a
    // ignorar todos eles.
    const problema = refuseCouponDraft(
      rascunho({
        code: 'X',
        percentOff: null,
        appliesToPickup: false,
        appliesToDelivery: false,
      }),
    );
    expect(problema?.reason).toBe(COUPON_DRAFT_REFUSAL.CODE_TOO_SHORT);
    expect(problema?.message.length).toBeGreaterThan(20);
  });
});

describe('o rotulo da linha', () => {
  const janela = {
    startsAt: new Date('2026-08-20T00:00:00.000Z'),
    endsAt: new Date('2026-09-20T00:00:00.000Z'),
  };

  it('vencido vence desligado', () => {
    // Um cupom pausado que ja passou da data nao volta a valer quando alguem
    // reativa. A tela precisa dizer isso ANTES do clique.
    expect(
      couponLifecycle(
        {
          ...janela,
          endsAt: new Date('2026-08-01T00:00:00.000Z'),
          active: false,
        },
        AGORA,
      ),
    ).toBe('EXPIRED');
  });

  it('separa pausado, agendado e no ar', () => {
    expect(couponLifecycle({ ...janela, active: false }, AGORA)).toBe('PAUSED');
    expect(
      couponLifecycle(
        {
          ...janela,
          startsAt: new Date('2026-09-01T00:00:00.000Z'),
          active: true,
        },
        AGORA,
      ),
    ).toBe('SCHEDULED');
    expect(couponLifecycle({ ...janela, active: true }, AGORA)).toBe('ACTIVE');
    expect(
      couponLifecycle({ startsAt: null, endsAt: null, active: true }, AGORA),
    ).toBe('ACTIVE');
  });

  it('o fim e EXCLUSIVO, como em decideCoupon', () => {
    // "ate as 15h" nao vale as 15h em ponto — a mesma leitura de `endsAt` que a
    // regra de aplicacao usa. Duas leituras diferentes fariam a lista dizer
    // "no ar" para um cupom que a loja ja esta recusando.
    expect(
      couponLifecycle({ startsAt: null, endsAt: AGORA, active: true }, AGORA),
    ).toBe('EXPIRED');
  });
});

/**
 * O CUPOM PUBLICO E O DE BOAS-VINDAS (Loja App v5, §2.7): uma promocao
 * ANUNCIADA na loja precisa do que um anuncio precisa — titulo, teto, fim e
 * cota —, e a faixa de boas-vindas so faz sentido publica e de primeiro pedido.
 */
describe('o cupom publico e o de boas-vindas', () => {
  const publico = (patch: Partial<CouponDraft> = {}) =>
    rascunho({
      isPublic: true,
      headline: '10% no primeiro pedido',
      maxRedemptions: 100,
      endsAt: new Date('2026-12-31T00:00:00.000Z'),
      maxRedemptionsPerPhone: 1,
      ...patch,
    });

  it('aceita o publico completo e o de boas-vindas completo', () => {
    expect(refuseCouponDraft(publico())).toBeNull();
    expect(
      refuseCouponDraft(publico({ isWelcome: true, firstOrderOnly: true })),
    ).toBeNull();
  });

  it('publico exige titulo, teto global, data de fim e cota por telefone', () => {
    expect(refuseCouponDraft(publico({ headline: '  ' }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.PUBLIC_REQUIRES_HEADLINE,
    );
    expect(refuseCouponDraft(publico({ maxRedemptions: 0 }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.PUBLIC_REQUIRES_CAP,
    );
    expect(refuseCouponDraft(publico({ endsAt: null }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.PUBLIC_REQUIRES_END,
    );
    expect(
      refuseCouponDraft(publico({ maxRedemptionsPerPhone: 0 }))?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.PUBLIC_REQUIRES_PHONE_CAP);
  });

  it('boas-vindas exige publico e primeiro pedido', () => {
    expect(
      refuseCouponDraft(rascunho({ isWelcome: true, firstOrderOnly: true }))
        ?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.WELCOME_REQUIRES_PUBLIC);
    expect(refuseCouponDraft(publico({ isWelcome: true }))?.reason).toBe(
      COUPON_DRAFT_REFUSAL.WELCOME_REQUIRES_FIRST_ORDER,
    );
  });

  it('titulo e descricao respeitam as colunas', () => {
    expect(
      refuseCouponDraft(publico({ headline: 'x'.repeat(49) }))?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.HEADLINE_TOO_LONG);
    expect(
      refuseCouponDraft(publico({ description: 'x'.repeat(121) }))?.reason,
    ).toBe(COUPON_DRAFT_REFUSAL.DESCRIPTION_TOO_LONG);
  });

  it('o cupom nao-publico continua livre das exigencias do anuncio', () => {
    expect(
      refuseCouponDraft(rascunho({ maxRedemptions: 0, endsAt: null })),
    ).toBeNull();
  });
});
