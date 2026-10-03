import { CouponType } from '@prisma/client';
import {
  deriveFreeAboveCents,
  isLiveWindow,
  isNewProduct,
  isPubliclyListable,
  loyaltyLevelsOf,
  projectPublicCoupon,
  projectWelcomeCoupon,
  publicScheduleOf,
  ratingOf,
  storefrontEmojiProblem,
  tenantRefOf,
  vitrineArtProblem,
  vitrineTargetProblem,
  type PublicCouponRow,
} from './storefront-vitrine';

/**
 * AS REGRAS PURAS DA VITRINE v5, medidas sem banco.
 *
 * Cada caso prende uma decisao do plano (§2/§3.2, D11/D12/D22/D27, S-05/S-07/
 * S-12/S-14): o que a loja publica, o que ela NUNCA publica, e o que o dono
 * pode cadastrar.
 */

const AGORA = new Date('2026-09-29T12:00:00.000Z');

function cupom(patch: Partial<PublicCouponRow> = {}): PublicCouponRow {
  return {
    code: 'BEMVINDO10',
    type: CouponType.PERCENT,
    active: true,
    isPublic: true,
    isWelcome: false,
    firstOrderOnly: false,
    headline: '10% no primeiro pedido',
    description: null,
    percentOff: 10,
    amountOffCents: null,
    minSubtotalCents: 3_000,
    appliesToPickup: true,
    appliesToDelivery: true,
    startsAt: null,
    endsAt: new Date('2026-12-31T00:00:00.000Z'),
    maxRedemptions: 100,
    redeemedCount: 3,
    maxRedemptionsPerPhone: 1,
    storeCustomerAccountId: null,
    ...patch,
  };
}

describe('emoji da vitrine (S-12)', () => {
  it('aceita emoji simples, com tom de pele, com seletor e profissao por ZWJ', () => {
    // 1, 2, 2 e 3 pontos de codigo — todos dentro do teto de 4.
    for (const emoji of ['🍕', '👍🏽', '❤️', '👩‍🍳']) {
      expect(storefrontEmojiProblem(emoji)).toBeNull();
    }
    // A familia de tres (5 pontos) passa do teto: nao e "um emoji".
    expect(storefrontEmojiProblem('👨‍👩‍👧')).toMatch(/ate 4/);
  });

  it('recusa texto, vazio, controle bidirecional e mais de 4 pontos de codigo', () => {
    expect(storefrontEmojiProblem('')).not.toBeNull();
    expect(storefrontEmojiProblem('A')).not.toBeNull();
    expect(storefrontEmojiProblem('pizza')).not.toBeNull();
    // U+202E (RIGHT-TO-LEFT OVERRIDE) inverteria o titulo ao lado do emoji.
    expect(storefrontEmojiProblem('‮🍕')).toMatch(/direcao/);
    expect(storefrontEmojiProblem('⁦🍕')).toMatch(/direcao/);
    // Cinco pictogramas: um banner nao e um teclado de emoji.
    expect(storefrontEmojiProblem('🍕🍔🍟🌭🥤')).toMatch(/ate 4/);
    // So componente, sem pictograma: invisivel na tela.
    expect(storefrontEmojiProblem('‍')).not.toBeNull();
    expect(storefrontEmojiProblem(null)).not.toBeNull();
  });
});

describe('tenantRef (S-07)', () => {
  it('e opaco, estavel para o mesmo tenant e nunca contem o id', () => {
    const tenantId = '2f1b9d4e-7c3a-4a1e-9f6b-1c2d3e4f5a6b';
    const ref = tenantRefOf(tenantId, 'segredo');
    expect(ref).toHaveLength(22);
    expect(ref).toBe(tenantRefOf(tenantId, 'segredo'));
    expect(ref).not.toContain('2f1b9d4e');
    // Outro tenant, outra referencia; outra chave, outra referencia.
    expect(tenantRefOf('outro', 'segredo')).not.toBe(ref);
    expect(tenantRefOf(tenantId, 'outra-chave')).not.toBe(ref);
  });
});

describe('janela e selo "novo"', () => {
  it('a janela e [startsAt, endsAt): datas nulas nao limitam', () => {
    expect(isLiveWindow(AGORA, { startsAt: null, endsAt: null })).toBe(true);
    expect(
      isLiveWindow(AGORA, {
        startsAt: new Date(AGORA.getTime() + 1),
        endsAt: null,
      }),
    ).toBe(false);
    expect(isLiveWindow(AGORA, { startsAt: null, endsAt: AGORA })).toBe(false);
    expect(
      isLiveWindow(AGORA, {
        startsAt: AGORA,
        endsAt: new Date(AGORA.getTime() + 1),
      }),
    ).toBe(true);
  });

  it('o selo "novo" respeita a janela da filial e desliga em zero', () => {
    const ontem = new Date(AGORA.getTime() - 86_400_000);
    expect(isNewProduct(ontem, AGORA, 14)).toBe(true);
    expect(isNewProduct(ontem, AGORA, 1)).toBe(false);
    expect(isNewProduct(ontem, AGORA, 0)).toBe(false);
  });
});

describe('cupons publicos (S-05)', () => {
  it('lista so o publico, ativo, na janela, sem dono e nao esgotado', () => {
    expect(isPubliclyListable(cupom(), AGORA)).toBe(true);
    expect(isPubliclyListable(cupom({ isPublic: false }), AGORA)).toBe(false);
    expect(isPubliclyListable(cupom({ active: false }), AGORA)).toBe(false);
    expect(
      isPubliclyListable(
        cupom({ endsAt: new Date(AGORA.getTime() - 1) }),
        AGORA,
      ),
    ).toBe(false);
    expect(
      isPubliclyListable(cupom({ storeCustomerAccountId: 'conta-1' }), AGORA),
    ).toBe(false);
    expect(
      isPubliclyListable(cupom({ maxRedemptions: 3, redeemedCount: 3 }), AGORA),
    ).toBe(false);
  });

  it('a projecao NUNCA carrega id, teto, contador ou cota por telefone', () => {
    const projected = projectPublicCoupon(cupom()) as Record<string, unknown>;
    expect(Object.keys(projected).sort()).toEqual(
      [
        'amountOffCents',
        'appliesToDelivery',
        'appliesToPickup',
        'code',
        'description',
        'endsAt',
        'firstOrderOnly',
        'headline',
        'isWelcome',
        'minSubtotalCents',
        'percentOff',
        'type',
      ].sort(),
    );
    for (const forbidden of [
      'id',
      'maxRedemptions',
      'redeemedCount',
      'maxRedemptionsPerPhone',
      'storeCustomerAccountId',
    ]) {
      expect(projected).not.toHaveProperty(forbidden);
    }
    expect(projected.endsAt).toBe('2026-12-31T00:00:00.000Z');
  });

  it('o cupom de boas-vindas do cabecalho tem a mesma disciplina', () => {
    const welcome = projectWelcomeCoupon(
      cupom({ isWelcome: true, firstOrderOnly: true }),
    ) as Record<string, unknown>;
    expect(Object.keys(welcome).sort()).toEqual(
      [
        'amountOffCents',
        'code',
        'endsAt',
        'firstOrderOnly',
        'headline',
        'minSubtotalCents',
        'percentOff',
      ].sort(),
    );
  });
});

describe('frete gratis acima de X, DERIVADO do motor de cupons (D11)', () => {
  const frete = (patch: Partial<PublicCouponRow> = {}) =>
    cupom({
      type: CouponType.FREE_SHIPPING,
      percentOff: null,
      maxRedemptionsPerPhone: 0,
      maxRedemptions: 0,
      appliesToDelivery: true,
      endsAt: null,
      ...patch,
    });

  it('publica o MENOR piso entre os automaticos vivos', () => {
    expect(
      deriveFreeAboveCents(
        [
          frete({ minSubtotalCents: 8_000 }),
          frete({ minSubtotalCents: 5_000 }),
        ],
        AGORA,
      ),
    ).toBe(5_000);
  });

  it('ignora o que nao e promocao da casa: com cota, com dono, pausado, vencido, esgotado, nao-frete', () => {
    expect(
      deriveFreeAboveCents(
        [
          frete({ maxRedemptionsPerPhone: 1 }),
          frete({ storeCustomerAccountId: 'conta' }),
          frete({ active: false }),
          frete({ endsAt: new Date(AGORA.getTime() - 1) }),
          frete({ maxRedemptions: 2, redeemedCount: 2 }),
          frete({ type: CouponType.PERCENT, percentOff: 10 }),
          frete({ appliesToDelivery: false }),
        ],
        AGORA,
      ),
    ).toBeNull();
  });
});

describe('nota da loja (S-14) e clube', () => {
  it('so publica com o interruptor ligado e o minimo de avaliacoes', () => {
    expect(
      ratingOf({ showRating: false, minReviews: 10, sum: 45, count: 10 }),
    ).toBeNull();
    expect(
      ratingOf({ showRating: true, minReviews: 10, sum: 45, count: 9 }),
    ).toBeNull();
    expect(
      ratingOf({ showRating: true, minReviews: 10, sum: 46, count: 10 }),
    ).toEqual({ average: 4.6, count: 10 });
  });

  it('os niveis do clube saneiam JSON invalido e ordenam por pontos', () => {
    expect(loyaltyLevelsOf(null)).toEqual([]);
    expect(loyaltyLevelsOf('x')).toEqual([]);
    expect(
      loyaltyLevelsOf([
        { name: 'Ouro', minPoints: 500 },
        { name: 'Maré', minPoints: 0 },
        { name: 42, minPoints: 1 },
        { name: 'Negativo', minPoints: -1 },
      ]),
    ).toEqual([
      { name: 'Maré', minPoints: 0 },
      { name: 'Ouro', minPoints: 500 },
    ]);
  });
});

describe('a janela de agendamento publicada', () => {
  it('cai nos defaults do schema e recusa slot fora do vocabulario', () => {
    // `enabled` cai em `false`: o default do schema desde 03/10/2026 (R4,
    // agendamento desligado por decisao do dono).
    expect(publicScheduleOf({})).toEqual({
      enabled: false,
      minLeadMinutes: 30,
      maxDays: 7,
      slotMinutes: 30,
    });
    expect(
      publicScheduleOf({
        publicScheduleEnabled: false,
        publicScheduleMinLeadMinutes: 45,
        publicScheduleMaxDays: 3,
        publicScheduleSlotMinutes: 45,
      }),
    ).toEqual({
      enabled: false,
      minLeadMinutes: 45,
      maxDays: 3,
      slotMinutes: 30,
    });
  });
});

describe('destino e arte de banner/story (D27)', () => {
  const allowed = [
    'PRODUCT',
    'CATEGORY',
    'COUPON',
    'BUILDER',
    'SCREEN',
    'NONE',
  ];

  it('URL nao existe; SCREEN aceita so coupons|orders; NONE/BUILDER sem referencia', () => {
    expect(
      vitrineTargetProblem({
        targetKind: 'URL',
        targetRef: 'https://x',
        allowed,
      }),
    ).not.toBeNull();
    expect(
      vitrineTargetProblem({
        targetKind: 'SCREEN',
        targetRef: 'coupons',
        allowed,
      }),
    ).toBeNull();
    expect(
      vitrineTargetProblem({
        targetKind: 'SCREEN',
        targetRef: 'admin',
        allowed,
      }),
    ).not.toBeNull();
    expect(
      vitrineTargetProblem({ targetKind: 'NONE', targetRef: null, allowed }),
    ).toBeNull();
    expect(
      vitrineTargetProblem({ targetKind: 'NONE', targetRef: 'x', allowed }),
    ).not.toBeNull();
    expect(
      vitrineTargetProblem({ targetKind: 'PRODUCT', targetRef: '', allowed }),
    ).not.toBeNull();
  });

  it('imagem OU gradiente+emoji, nunca os dois e nunca nenhum', () => {
    expect(
      vitrineArtProblem({
        imageUrl: 'https://cdn/x.png',
        gradientKey: null,
        emoji: null,
      }),
    ).toBeNull();
    expect(
      vitrineArtProblem({ imageUrl: null, gradientKey: 'ember', emoji: '🍕' }),
    ).toBeNull();
    expect(
      vitrineArtProblem({
        imageUrl: 'https://cdn/x.png',
        gradientKey: 'ember',
        emoji: '🍕',
      }),
    ).not.toBeNull();
    expect(
      vitrineArtProblem({ imageUrl: null, gradientKey: null, emoji: null }),
    ).not.toBeNull();
    expect(
      vitrineArtProblem({ imageUrl: null, gradientKey: 'neon', emoji: '🍕' }),
    ).toMatch(/Gradiente desconhecido/);
    expect(
      vitrineArtProblem({ imageUrl: null, gradientKey: 'ember', emoji: null }),
    ).toMatch(/emoji/);
    expect(
      vitrineArtProblem({ imageUrl: null, gradientKey: 'ember', emoji: 'abc' }),
    ).toMatch(/nao e um emoji/);
  });
});
