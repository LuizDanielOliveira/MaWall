import { CouponType } from '@prisma/client';
import {
  COUPON_REFUSAL,
  decideCoupon,
  discountFor,
  normalizeCouponCode,
  totalWithCoupon,
  type CouponContext,
  type CouponSnapshot,
} from './coupon-rules';

/**
 * A REGRA DO CUPOM, medida sem banco.
 *
 * Ela e a mesma decisao em tres momentos (cotacao, envio, aceite) e por isso
 * mora sozinha num modulo puro. O que estes casos prendem nao e "a funcao
 * devolve um numero": e cada uma das escolhas de DINHEIRO que ela carrega, na
 * forma "com a implementacao errada, quanto o restaurante perde".
 */

const AGORA = new Date('2026-08-11T15:00:00.000Z');

function cupom(patch: Partial<CouponSnapshot> = {}): CouponSnapshot {
  return {
    id: 'cupom-1',
    code: 'BEMVINDO10',
    type: CouponType.PERCENT,
    active: true,
    percentOff: 10,
    amountOffCents: null,
    minSubtotalCents: 0,
    startsAt: null,
    endsAt: null,
    maxRedemptions: 0,
    maxRedemptionsPerPhone: 0,
    redeemedCount: 0,
    appliesToPickup: true,
    appliesToDelivery: true,
    ...patch,
  };
}

function pedido(patch: Partial<CouponContext> = {}): CouponContext {
  return {
    subtotalCents: 10_000,
    deliveryFeeCents: 800,
    fulfillment: 'DELIVERY',
    now: AGORA,
    phoneRedemptions: null,
    ...patch,
  };
}

describe('normalizacao do codigo', () => {
  it('trata as tres formas que um celular produz como a MESMA promocao', () => {
    // Corretor automatico, caps lock e o espaco que o teclado insere ao colar.
    // Tratar as tres como codigos diferentes e como um cupom que "as vezes
    // funciona" vira uma reclamacao que ninguem consegue reproduzir.
    expect(normalizeCouponCode('bemvindo10')).toBe('BEMVINDO10');
    expect(normalizeCouponCode(' BemVindo 10 ')).toBe('BEMVINDO10');
    expect(normalizeCouponCode('BEMVÍNDO10')).toBe('BEMVINDO10');
  });

  it('devolve vazio para o que nao e texto, em vez de estourar', () => {
    expect(normalizeCouponCode(undefined)).toBe('');
    expect(normalizeCouponCode(null)).toBe('');
    expect(normalizeCouponCode(42)).toBe('');
  });
});

describe('quanto o cupom tira', () => {
  it('percentual arredonda PARA BAIXO, e a direcao e uma decisao', () => {
    // 15% de R$ 33,33 = 499,95 centavos. Arredondar para cima daria 500 e a
    // loja pagaria o centavo em todo pedido do dia — a diferenca e minuscula e
    // o que importa e ela ser escolhida em vez de herdada de um `Math.round`
    // que ninguem escreveu de proposito.
    const off = discountFor(cupom({ percentOff: 15 }), {
      subtotalCents: 3_333,
      deliveryFeeCents: 0,
    });
    expect(off).toBe(499);
  });

  it('nunca tira mais que a COMIDA, mesmo com cupom maior que o pedido', () => {
    // R$ 50 de desconto numa sacola de R$ 30 com R$ 8 de entrega. Sem o teto, o
    // total iria a -R$ 12: o restaurante pagando o motoboy para entregar comida
    // que ele deu de graca. Com o teto, o cliente ganha a comida e continua
    // pagando a entrega.
    const off = discountFor(
      cupom({
        type: CouponType.FIXED,
        percentOff: null,
        amountOffCents: 5_000,
      }),
      { subtotalCents: 3_000, deliveryFeeCents: 800 },
    );
    expect(off).toBe(3_000);
    expect(
      totalWithCoupon({
        subtotalCents: 3_000,
        deliveryFeeCents: 800,
        discountCents: off as number,
      }),
    ).toBe(800);
  });

  it('frete gratis tira EXATAMENTE a taxa, nem um centavo alem', () => {
    const off = discountFor(
      cupom({ type: CouponType.FREE_SHIPPING, percentOff: null }),
      { subtotalCents: 10_000, deliveryFeeCents: 1_250 },
    );
    // Um "frete gratis" que tirasse mais que o frete estaria descontando
    // comida com o nome errado, e o relatorio do dono contaria promocao de
    // logistica como promocao de cardapio.
    expect(off).toBe(1_250);
  });

  it('cupom mal cadastrado nao vira desconto zero em silencio', () => {
    // PERCENT sem percentual e FIXED sem valor tem CHECK no banco. Aqui a
    // recusa e LEGIVEL: `null` sobe como MALFORMED e o dono descobre pela
    // mensagem em vez de por uma violacao de constraint na tela.
    expect(discountFor(cupom({ percentOff: null }), pedido())).toBeNull();
    expect(
      discountFor(
        cupom({
          type: CouponType.FIXED,
          percentOff: null,
          amountOffCents: null,
        }),
        pedido(),
      ),
    ).toBeNull();
  });
});

describe('a ordem entre somar a taxa e descontar', () => {
  it('desconta DEPOIS de somar a entrega — um cupom de 100% nao entrega de graca', () => {
    // Se o desconto fosse aplicado antes da taxa, o total de um cupom de 100%
    // seria zero e a loja pagaria o entregador do proprio bolso. Aqui o cliente
    // leva a comida de graca e a entrega continua sendo dele.
    const total = totalWithCoupon({
      subtotalCents: 4_000,
      deliveryFeeCents: 900,
      discountCents: 4_000,
    });
    expect(total).toBe(900);
  });

  it('o total tem piso em zero: a conta nunca fica devendo ao cliente', () => {
    expect(
      totalWithCoupon({
        subtotalCents: 1_000,
        deliveryFeeCents: 0,
        discountCents: 9_999,
      }),
    ).toBe(0);
  });
});

describe('quando o cupom NAO vale', () => {
  it('desligado pelo dono', () => {
    const decision = decideCoupon(cupom({ active: false }), pedido());
    expect(decision).toEqual({
      applied: false,
      reason: COUPON_REFUSAL.INACTIVE,
    });
  });

  it('fora da janela — antes de comecar e depois de acabar', () => {
    const antes = decideCoupon(
      cupom({ startsAt: new Date('2026-08-12T00:00:00.000Z') }),
      pedido(),
    );
    expect(antes).toEqual({
      applied: false,
      reason: COUPON_REFUSAL.NOT_STARTED,
    });

    // `endsAt` e exclusivo: um cupom que termina as 15h nao vale as 15h em
    // ponto. O contrario deixaria a promocao viva por um instante depois da
    // hora que o dono anunciou, e "ate as 15h" e a frase que o cliente leu.
    const depois = decideCoupon(cupom({ endsAt: AGORA }), pedido());
    expect(depois).toEqual({ applied: false, reason: COUPON_REFUSAL.EXPIRED });
  });

  it('modalidade errada: um cupom so de entrega nao vale na retirada', () => {
    const decision = decideCoupon(
      cupom({ appliesToPickup: false }),
      pedido({ fulfillment: 'PICKUP', deliveryFeeCents: 0 }),
    );
    expect(decision).toEqual({
      applied: false,
      reason: COUPON_REFUSAL.WRONG_FULFILLMENT,
    });
  });

  it('teto global atingido — a comparacao e `>=`, nao `>`', () => {
    // Com teto 10 e 10 debitados, o proximo seria o DECIMO PRIMEIRO. Um `>`
    // aqui entregaria sempre um cupom a mais do que o dono autorizou; num cupom
    // de R$ 50 isso e R$ 50 por promocao, todo mes, sem ninguem notar.
    const decision = decideCoupon(
      cupom({ maxRedemptions: 10, redeemedCount: 10 }),
      pedido(),
    );
    expect(decision).toEqual({
      applied: false,
      reason: COUPON_REFUSAL.GLOBAL_CAP,
    });

    expect(
      decideCoupon(cupom({ maxRedemptions: 10, redeemedCount: 9 }), pedido()),
    ).toMatchObject({ applied: true });
  });

  it('teto por telefone so e conferido quando existe telefone', () => {
    const cota = cupom({ maxRedemptionsPerPhone: 1 });

    // Na COTACAO nao ha telefone. `null` nao e zero: zero afirmaria que aquela
    // pessoa nunca usou, e a cotacao anonima nao tem como saber quem esta do
    // outro lado. Recusar aqui esconderia a promocao de todo mundo.
    expect(
      decideCoupon(cota, pedido({ phoneRedemptions: null })),
    ).toMatchObject({ applied: true });

    // No ENVIO o telefone existe e a cota vale.
    expect(decideCoupon(cota, pedido({ phoneRedemptions: 1 }))).toEqual({
      applied: false,
      reason: COUPON_REFUSAL.PER_PHONE_CAP,
    });
  });

  it('abaixo do piso de subtotal', () => {
    const decision = decideCoupon(
      cupom({ minSubtotalCents: 12_000 }),
      pedido({ subtotalCents: 11_999 }),
    );
    expect(decision).toEqual({
      applied: false,
      reason: COUPON_REFUSAL.BELOW_MINIMUM,
    });
  });

  it('frete gratis na retirada nao gasta uma redencao para dar zero', () => {
    // O desconto seria zero (nao ha frete). Registrar o cupom mesmo assim
    // debitaria o teto global e o teto por telefone no aceite — o cliente
    // perderia o direito a promocao sem ter recebido nada por ela.
    const decision = decideCoupon(
      cupom({ type: CouponType.FREE_SHIPPING, percentOff: null }),
      pedido({ fulfillment: 'PICKUP', deliveryFeeCents: 0 }),
    );
    expect(decision).toEqual({
      applied: false,
      reason: COUPON_REFUSAL.NOTHING_TO_DISCOUNT,
    });
  });

  it('a condicao do CUPOM e avaliada antes da condicao do PEDIDO', () => {
    // Cupom vencido usado num pedido abaixo do piso. O motivo registrado
    // precisa ser a DATA: quem investigar comecando pelo valor do pedido vai
    // mexer no piso da promocao e o cupom continuara vencido.
    const decision = decideCoupon(
      cupom({
        endsAt: new Date('2026-08-01T00:00:00.000Z'),
        minSubtotalCents: 50_000,
      }),
      pedido({ subtotalCents: 1_000 }),
    );
    expect(decision).toEqual({
      applied: false,
      reason: COUPON_REFUSAL.EXPIRED,
    });
  });
});
