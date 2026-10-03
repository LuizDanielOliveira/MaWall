import { CouponType } from '@prisma/client';
import {
  COUPON_CUSTOMER_REASON,
  COUPON_ELIGIBILITY,
  COUPON_REFUSAL,
  customerReasonOf,
} from './coupon-rules';
import { CouponsService, CouponUnavailableException } from './coupons.service';

/**
 * O CUPOM QUE O DONO NAO CONSEGUIA USAR (02/10/2026).
 *
 * MEDIDO EM PRODUCAO em 01/10, loja `design`: o dono, logado na conta de
 * teste que ja tinha pedido as 18:24 UTC, via BEMVINDO10 (30%, so no 1o
 * pedido) como "Valido · Aplicar", a sacola dizia "BEMVINDO10 aplicado ·
 * Desconto de R$ 12,60", e o envio recusava com 422
 * PUBLIC_COUPON_UNAVAILABLE (log: `Cupom recusado (NOT_FIRST_ORDER)`) e uma
 * frase generica, sem saida. A regra estava certa; a cotacao nunca a
 * conferia, nem com a conta conhecida.
 *
 * O QUE ESTE ARQUIVO PRENDE:
 *
 *   1. COM conta, a cotacao aplica "so no 1o pedido" e a cota por pessoa —
 *      pelo historico DA CONTA sempre, e pelo telefone dela so quando ele foi
 *      PROVADO pelo codigo (conta de senha so declarou o numero) — e a
 *      sacola nao promete o que o envio recusa;
 *   2. o MOTIVO so atravessa com conta + cupom publico + cupom de quem pede;
 *   3. SEM conta, nada muda: mesmas consultas, `reason: null`, corpo do 422
 *      byte-identico ao de antes (o oraculo continua fechado);
 *   4. a lista de cupons responde a MESMA coisa que a sacola.
 */

const ESCOPO = { tenantId: 'tenant-1', branchId: 'branch-1' };
const AGORA = new Date('2026-10-01T22:50:00.000Z');
/** A conta do dono: o ticket guarda o telefone nacional, a conta o E.164. */
const TELEFONE_DA_CONTA = '+5511988887777';
const TELEFONE_DO_TICKET = '11988887777';
/**
 * As duas contas que a loja cria. A do CODIGO (OTP) provou ter o telefone; a
 * de SENHA so o declarou — e foi uma conta de senha (`.../password/register`
 * as 18:24:14) a do dono em 01/10. Antes do envio, o historico do TELEFONE so
 * e consultado para a primeira (ver `CouponIdentity.phoneProven`).
 */
const CONTA_DO_CODIGO = {
  phoneE164: TELEFONE_DA_CONTA,
  passwordChangedAt: null,
};
const CONTA_DE_SENHA = {
  phoneE164: TELEFONE_DA_CONTA,
  passwordChangedAt: new Date('2026-10-01T18:24:14.000Z'),
};

function cupom(patch: Record<string, unknown> = {}) {
  return {
    id: 'cupom-bemvindo',
    code: 'BEMVINDO10',
    type: CouponType.PERCENT,
    active: true,
    percentOff: 30,
    amountOffCents: null,
    minSubtotalCents: 0,
    startsAt: null,
    endsAt: null,
    maxRedemptions: 0,
    maxRedemptionsPerPhone: 0,
    redeemedCount: 0,
    appliesToPickup: true,
    appliesToDelivery: true,
    storeCustomerAccountId: null,
    firstOrderOnly: true,
    rewardProductId: null,
    isPublic: true,
    ...patch,
  };
}

function montar(
  linha: Record<string, unknown> | null,
  opcoes: {
    /** Tickets por conta (1a contagem) e por telefone (2a). */
    tickets?: number[];
    /** Resgates de CADA cupom perguntado (por telefone ou pelos tickets). */
    resgates?: number;
    conta?: { phoneE164: string; passwordChangedAt: Date | null } | null;
    automaticos?: Record<string, unknown>[];
    /** Tickets da propria conta com o cupom (caminho da conta de senha). */
    ticketsDaConta?: string[];
  } = {},
) {
  const ticketCount = jest.fn();
  for (const valor of opcoes.tickets ?? []) {
    ticketCount.mockResolvedValueOnce(valor);
  }
  ticketCount.mockResolvedValue(0);
  const resgates = opcoes.resgates ?? 0;
  const prisma = {
    coupon: {
      findFirst: jest.fn().mockResolvedValue(linha),
      findMany: jest.fn().mockResolvedValue(opcoes.automaticos ?? []),
    },
    couponRedemption: {
      count: jest.fn().mockResolvedValue(resgates),
      groupBy: jest.fn(({ where }: { where: { couponId: { in: string[] } } }) =>
        Promise.resolve(
          resgates > 0
            ? where.couponId.in.map((couponId) => ({
                couponId,
                _count: { _all: resgates },
              }))
            : [],
        ),
      ),
    },
    publicOrderTicket: {
      count: ticketCount,
      findMany: jest
        .fn()
        .mockResolvedValue((opcoes.ticketsDaConta ?? []).map((id) => ({ id }))),
    },
    product: { findFirst: jest.fn() },
    storeCustomerAccount: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          opcoes.conta === undefined ? CONTA_DO_CODIGO : opcoes.conta,
        ),
    },
  };
  return { prisma, service: new CouponsService(prisma as never) };
}

const cotacao = (patch: Record<string, unknown> = {}) => ({
  code: 'bemvindo10',
  fulfillment: 'PICKUP' as const,
  subtotalCents: 4_200,
  deliveryFeeCents: 0,
  now: AGORA,
  ...patch,
});

const envio = (patch: Record<string, unknown> = {}) => ({
  couponId: 'cupom-bemvindo',
  fulfillment: 'PICKUP' as const,
  subtotalCents: 4_200,
  deliveryFeeCents: 0,
  customerPhone: TELEFONE_DO_TICKET,
  now: AGORA,
  ...patch,
});

describe('customerReasonOf — tres motivos, e so tres', () => {
  it('traduz so as situacoes DA CONTA; as do cupom ficam sem motivo', () => {
    expect(customerReasonOf(COUPON_REFUSAL.NOT_FIRST_ORDER)).toBe(
      COUPON_CUSTOMER_REASON.FIRST_ORDER_ONLY,
    );
    expect(customerReasonOf(COUPON_REFUSAL.PER_PHONE_CAP)).toBe(
      COUPON_CUSTOMER_REASON.PER_CUSTOMER_LIMIT,
    );
    expect(customerReasonOf(COUPON_REFUSAL.BELOW_MINIMUM)).toBe(
      COUPON_CUSTOMER_REASON.MIN_SUBTOTAL,
    );
    for (const refusal of [
      COUPON_REFUSAL.UNKNOWN,
      COUPON_REFUSAL.INACTIVE,
      COUPON_REFUSAL.NOT_STARTED,
      COUPON_REFUSAL.EXPIRED,
      COUPON_REFUSAL.WRONG_FULFILLMENT,
      COUPON_REFUSAL.GLOBAL_CAP,
      COUPON_REFUSAL.MALFORMED,
      COUPON_REFUSAL.NOTHING_TO_DISCOUNT,
      COUPON_REFUSAL.ACCOUNT_MISMATCH,
    ]) {
      expect(customerReasonOf(refusal)).toBeNull();
    }
  });
});

describe('cotacao COM conta: a sacola deixa de prometer o que o envio recusa', () => {
  it('o caso do dono: conta (de senha) que ja pediu ve FIRST_ORDER_ONLY, e nao "aplicado"', async () => {
    const h = montar(cupom(), { tickets: [1], conta: CONTA_DE_SENHA });
    await expect(
      h.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-dono' })),
    ).resolves.toEqual({
      coupon: null,
      reason: COUPON_CUSTOMER_REASON.FIRST_ORDER_ONLY,
      minSubtotalCents: null,
    });
    // A conta e lida no tenant, por id, e so viva — e o hash da senha NUNCA
    // e lido: so o carimbo que diz se houve senha.
    expect(h.prisma.storeCustomerAccount.findFirst).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', id: 'conta-dono', erasedAt: null },
      select: { phoneE164: true, passwordChangedAt: true },
    });
    // A conta conta na REDE inteira, como no envio.
    expect(h.prisma.publicOrderTicket.count).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        storeCustomerAccountId: 'conta-dono',
        status: { notIn: ['REJECTED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'] },
      },
    });
  });

  it('conta do CODIGO nova, mas o telefone (provado) ja pediu aqui: mesma recusa (regra M3 do envio)', async () => {
    const h = montar(cupom(), { tickets: [0, 1] });
    await expect(
      h.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-nova' })),
    ).resolves.toEqual({
      coupon: null,
      reason: COUPON_CUSTOMER_REASON.FIRST_ORDER_ONLY,
      minSubtotalCents: null,
    });
    expect(h.prisma.publicOrderTicket.count).toHaveBeenLastCalledWith({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        customerPhone: TELEFONE_DO_TICKET,
        status: { notIn: ['REJECTED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'] },
      },
    });
  });

  /*
   * O ORACULO QUE A SACOLA NAO PODE ABRIR. A conta de senha so DECLAROU o
   * telefone: qualquer um cria uma com o numero de outra pessoa. Se a cotacao
   * consultasse o historico desse numero, "FIRST_ORDER_ONLY" responderia, de
   * graca e sem pedido nenhum, "esta pessoa ja pediu nesta loja". Antes do
   * envio vale so o que e DA CONTA; o envio continua conferindo o telefone
   * digitado (M3) e, se recusar, explica — com a saida "remover cupom".
   */
  it('conta de SENHA nova com telefone que ja pediu: a sacola NAO pergunta pelo telefone; o envio continua recusando, com motivo', async () => {
    const h = montar(cupom(), { tickets: [0], conta: CONTA_DE_SENHA });
    const outcome = await h.service.quoteCoupon(
      ESCOPO,
      cotacao({ accountId: 'conta-de-senha' }),
    );
    expect(outcome).toMatchObject({
      reason: null,
      coupon: { discountCents: 1_260 },
    });
    // Uma contagem so — a da conta —, nenhuma por telefone.
    expect(h.prisma.publicOrderTicket.count).toHaveBeenCalledTimes(1);
    for (const [args] of h.prisma.publicOrderTicket.count.mock.calls) {
      expect(
        (args as { where: Record<string, unknown> }).where,
      ).not.toHaveProperty('customerPhone');
    }

    // O envio: conta limpa, telefone DIGITADO ja pediu → 422 com o motivo.
    const envioH = montar(cupom(), { tickets: [0, 1], conta: CONTA_DE_SENHA });
    await expect(
      envioH.service.resolveForOrder(
        ESCOPO,
        envio({ accountId: 'conta-de-senha' }),
      ),
    ).rejects.toMatchObject({
      response: { couponReason: COUPON_CUSTOMER_REASON.FIRST_ORDER_ONLY },
    });
  });

  it('primeiro pedido de verdade: aplica, sem motivo', async () => {
    const h = montar(cupom(), { tickets: [0, 0] });
    const outcome = await h.service.quoteCoupon(
      ESCOPO,
      cotacao({ accountId: 'conta-nova' }),
    );
    expect(outcome.reason).toBeNull();
    expect(outcome.coupon).toMatchObject({
      code: 'BEMVINDO10',
      discountCents: 1_260,
    });
  });

  it('cota esgotada, conta do CODIGO: PER_CUSTOMER_LIMIT, contada pelo telefone provado (a mesma conta do envio)', async () => {
    const h = montar(
      cupom({ firstOrderOnly: false, maxRedemptionsPerPhone: 1 }),
      {
        resgates: 1,
      },
    );
    await expect(
      h.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-dono' })),
    ).resolves.toEqual({
      coupon: null,
      reason: COUPON_CUSTOMER_REASON.PER_CUSTOMER_LIMIT,
      minSubtotalCents: null,
    });
    expect(h.prisma.couponRedemption.groupBy).toHaveBeenCalledWith({
      by: ['couponId'],
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        couponId: { in: ['cupom-bemvindo'] },
        customerPhone: TELEFONE_DO_TICKET,
      },
      _count: { _all: true },
    });
    expect(h.prisma.publicOrderTicket.findMany).not.toHaveBeenCalled();
  });

  it('cota esgotada, conta de SENHA: contada pelos resgates dos tickets DA CONTA, nunca pelo telefone', async () => {
    const h = montar(
      cupom({ firstOrderOnly: false, maxRedemptionsPerPhone: 1 }),
      {
        resgates: 1,
        conta: CONTA_DE_SENHA,
        ticketsDaConta: ['ticket-da-conta'],
      },
    );
    await expect(
      h.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-dono' })),
    ).resolves.toEqual({
      coupon: null,
      reason: COUPON_CUSTOMER_REASON.PER_CUSTOMER_LIMIT,
      minSubtotalCents: null,
    });
    expect(h.prisma.publicOrderTicket.findMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        storeCustomerAccountId: 'conta-dono',
        couponId: { in: ['cupom-bemvindo'] },
      },
      select: { id: true },
      take: 200,
    });
    expect(h.prisma.couponRedemption.groupBy).toHaveBeenCalledWith({
      by: ['couponId'],
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        couponId: { in: ['cupom-bemvindo'] },
        ticketId: { in: ['ticket-da-conta'] },
      },
      _count: { _all: true },
    });

    // Sem ticket da conta com o cupom: nenhum resgate a contar, aplica.
    const limpa = montar(
      cupom({ firstOrderOnly: false, maxRedemptionsPerPhone: 1 }),
      { resgates: 1, conta: CONTA_DE_SENHA },
    );
    await expect(
      limpa.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-dono' })),
    ).resolves.toMatchObject({ reason: null, coupon: { code: 'BEMVINDO10' } });
    expect(limpa.prisma.couponRedemption.groupBy).not.toHaveBeenCalled();
  });

  it('abaixo do piso publicado: MIN_SUBTOTAL', async () => {
    const h = montar(cupom({ firstOrderOnly: false, minSubtotalCents: 5_000 }));
    await expect(
      h.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-dono' })),
    ).resolves.toEqual({
      coupon: null,
      reason: COUPON_CUSTOMER_REASON.MIN_SUBTOTAL,
      // c7 (onda R1): o piso PUBLICO do cupom, para a sacola dizer quanto falta.
      minSubtotalCents: 5_000,
    });
  });

  it('"so no 1o pedido" VENCE o piso: nao manda comprar mais quem nunca vai poder usar', async () => {
    const h = montar(cupom({ minSubtotalCents: 5_000 }), { tickets: [1] });
    await expect(
      h.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-dono' })),
    ).resolves.toMatchObject({
      reason: COUPON_CUSTOMER_REASON.FIRST_ORDER_ONLY,
    });
  });

  it('cupom morto para todos (desligado) nao vira motivo — e nem consulta ticket', async () => {
    const h = montar(cupom({ active: false }), { tickets: [1] });
    await expect(
      h.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-dono' })),
    ).resolves.toEqual({ coupon: null, reason: null, minSubtotalCents: null });
    expect(h.prisma.publicOrderTicket.count).not.toHaveBeenCalled();
  });

  it('cupom NAO publico: a regra vale (a sacola nao promete), mas o motivo nao sai', async () => {
    const h = montar(cupom({ isPublic: false }), { tickets: [1] });
    await expect(
      h.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-dono' })),
    ).resolves.toEqual({ coupon: null, reason: null, minSubtotalCents: null });
  });

  it('cupom de OUTRA conta: generico, sem ler a conta nem tickets', async () => {
    const h = montar(cupom({ storeCustomerAccountId: 'conta-b' }), {
      tickets: [1],
    });
    await expect(
      h.service.quoteCoupon(ESCOPO, cotacao({ accountId: 'conta-dono' })),
    ).resolves.toEqual({ coupon: null, reason: null, minSubtotalCents: null });
    expect(h.prisma.publicOrderTicket.count).not.toHaveBeenCalled();
  });

  it('conta que nao resolve (apagada): segue o caminho do visitante, sem recusa a mais', async () => {
    const h = montar(cupom(), { tickets: [1], conta: null });
    const outcome = await h.service.quoteCoupon(
      ESCOPO,
      cotacao({ accountId: 'conta-apagada' }),
    );
    expect(outcome.reason).toBeNull();
    expect(outcome.coupon).toMatchObject({ discountCents: 1_260 });
    expect(h.prisma.publicOrderTicket.count).not.toHaveBeenCalled();
  });

  it('frete gratis automatico ja usado pela conta e PULADO na sacola (o mesmo defeito, sem codigo)', async () => {
    const automatico = cupom({
      id: 'frete-casa',
      code: 'FRETEGRATIS',
      type: CouponType.FREE_SHIPPING,
      percentOff: null,
      firstOrderOnly: false,
      maxRedemptionsPerPhone: 1,
    });
    const h = montar(null, { automaticos: [automatico], resgates: 1 });
    const outcome = await h.service.quoteCoupon(ESCOPO, {
      code: null,
      fulfillment: 'DELIVERY',
      subtotalCents: 4_200,
      deliveryFeeCents: 800,
      now: AGORA,
      accountId: 'conta-dono',
    });
    expect(outcome).toEqual({
      coupon: null,
      reason: null,
      minSubtotalCents: null,
    });

    // Visitante: o automatico continua aplicando como sempre (o envio decide).
    const anon = montar(null, { automaticos: [automatico], resgates: 1 });
    const anonimo = await anon.service.quoteCoupon(ESCOPO, {
      code: null,
      fulfillment: 'DELIVERY',
      subtotalCents: 4_200,
      deliveryFeeCents: 800,
      now: AGORA,
    });
    expect(anonimo.coupon).toMatchObject({
      code: 'FRETEGRATIS',
      discountCents: 800,
    });
    expect(anon.prisma.storeCustomerAccount.findFirst).not.toHaveBeenCalled();
  });
});

describe('cotacao SEM conta: nada muda (o oraculo continua fechado)', () => {
  it('mesmo cupom publico de 1o pedido: aplica como antes, sem ler conta nem ticket', async () => {
    const h = montar(cupom(), { tickets: [1] });
    const outcome = await h.service.quoteCoupon(ESCOPO, cotacao());
    expect(outcome.reason).toBeNull();
    expect(outcome.coupon).toMatchObject({ discountCents: 1_260 });
    expect(h.prisma.storeCustomerAccount.findFirst).not.toHaveBeenCalled();
    expect(h.prisma.publicOrderTicket.count).not.toHaveBeenCalled();
    expect(h.prisma.couponRedemption.count).not.toHaveBeenCalled();
    // E `resolveForQuote`, a porta antiga, devolve o mesmo cupom.
    await expect(h.service.resolveForQuote(ESCOPO, cotacao())).resolves.toEqual(
      outcome.coupon,
    );
  });

  it('abaixo do piso: recusa SEM motivo para o visitante', async () => {
    const h = montar(cupom({ firstOrderOnly: false, minSubtotalCents: 5_000 }));
    await expect(h.service.quoteCoupon(ESCOPO, cotacao())).resolves.toEqual({
      coupon: null,
      reason: null,
      minSubtotalCents: null,
    });
  });
});

describe('envio: o 422 ganha `couponReason` nas MESMAS condicoes', () => {
  const generico = new CouponUnavailableException().getResponse();

  async function corpoDaRecusa(promise: Promise<unknown>) {
    try {
      await promise;
    } catch (error) {
      expect(error).toBeInstanceOf(CouponUnavailableException);
      return (error as CouponUnavailableException).getResponse();
    }
    throw new Error('esperava 422');
  }

  it('conta que ja pediu + cupom publico: FIRST_ORDER_ONLY no corpo', async () => {
    const h = montar(cupom(), { tickets: [1] });
    const corpo = await corpoDaRecusa(
      h.service.resolveForOrder(ESCOPO, envio({ accountId: 'conta-dono' })),
    );
    expect(corpo).toEqual({
      ...(generico as object),
      couponReason: COUPON_CUSTOMER_REASON.FIRST_ORDER_ONLY,
    });
  });

  it('cota por telefone e piso tambem explicam, com conta', async () => {
    const cota = montar(
      cupom({ firstOrderOnly: false, maxRedemptionsPerPhone: 1 }),
      { resgates: 1 },
    );
    await expect(
      corpoDaRecusa(
        cota.service.resolveForOrder(
          ESCOPO,
          envio({ accountId: 'conta-dono' }),
        ),
      ),
    ).resolves.toMatchObject({
      couponReason: COUPON_CUSTOMER_REASON.PER_CUSTOMER_LIMIT,
    });

    const piso = montar(
      cupom({ firstOrderOnly: false, minSubtotalCents: 5_000 }),
    );
    await expect(
      corpoDaRecusa(
        piso.service.resolveForOrder(
          ESCOPO,
          envio({ accountId: 'conta-dono' }),
        ),
      ),
    ).resolves.toMatchObject({
      couponReason: COUPON_CUSTOMER_REASON.MIN_SUBTOTAL,
      // c7: o 422 do envio leva o mesmo piso publico.
      minSubtotalCents: 5_000,
    });
  });

  it('visitante: o corpo e BYTE-IDENTICO ao de antes, sem `couponReason`', async () => {
    const h = montar(cupom(), { tickets: [1] });
    const corpo = await corpoDaRecusa(
      h.service.resolveForOrder(
        ESCOPO,
        envio({ sourceIpHash: 'a'.repeat(64) }),
      ),
    );
    expect(JSON.stringify(corpo)).toBe(JSON.stringify(generico));
  });

  it('cupom nao publico, com conta: generico', async () => {
    const h = montar(cupom({ isPublic: false }), { tickets: [1] });
    const corpo = await corpoDaRecusa(
      h.service.resolveForOrder(ESCOPO, envio({ accountId: 'conta-dono' })),
    );
    expect(corpo).toEqual(generico);
  });

  it('cupom desligado e de 1o pedido, com conta: generico — o motivo verdadeiro nao e "1o pedido"', async () => {
    const h = montar(cupom({ active: false }), { tickets: [1] });
    const corpo = await corpoDaRecusa(
      h.service.resolveForOrder(ESCOPO, envio({ accountId: 'conta-dono' })),
    );
    expect(corpo).toEqual(generico);
  });
});

describe('publicEligibility — a lista diz o mesmo que a sacola', () => {
  const lista = [
    { id: 'bemvindo', firstOrderOnly: true, maxRedemptionsPerPhone: 1 },
    { id: 'semana', firstOrderOnly: false, maxRedemptionsPerPhone: 2 },
    { id: 'sempre', firstOrderOnly: false, maxRedemptionsPerPhone: 0 },
  ];

  it('conta que ja pediu e usou "semana" duas vezes', async () => {
    const h = montar(null, { tickets: [1] });
    h.prisma.couponRedemption.groupBy.mockResolvedValue([
      { couponId: 'semana', _count: { _all: 2 } },
    ]);
    const mapa = await h.service.publicEligibility(
      ESCOPO,
      'conta-dono',
      lista,
      AGORA,
    );
    expect(Object.fromEntries(mapa ?? [])).toEqual({
      bemvindo: COUPON_ELIGIBILITY.FIRST_ORDER_USED,
      semana: COUPON_ELIGIBILITY.LIMIT_REACHED,
      sempre: COUPON_ELIGIBILITY.ELIGIBLE,
    });
    // Uma agregacao so dos resgates, presa a filial e ao telefone da conta.
    expect(h.prisma.couponRedemption.groupBy).toHaveBeenCalledWith({
      by: ['couponId'],
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        customerPhone: TELEFONE_DO_TICKET,
        couponId: { in: ['bemvindo', 'semana'] },
      },
      _count: { _all: true },
    });
  });

  it('conta nova: tudo ELIGIBLE', async () => {
    const h = montar(null, { tickets: [0, 0] });
    h.prisma.couponRedemption.groupBy.mockResolvedValue([]);
    const mapa = await h.service.publicEligibility(
      ESCOPO,
      'conta-nova',
      lista,
      AGORA,
    );
    expect([...(mapa?.values() ?? [])]).toEqual([
      COUPON_ELIGIBILITY.ELIGIBLE,
      COUPON_ELIGIBILITY.ELIGIBLE,
      COUPON_ELIGIBILITY.ELIGIBLE,
    ]);
  });

  it('conta de SENHA: a lista usa so o historico DA CONTA (sem perguntar pelo telefone declarado)', async () => {
    const h = montar(null, {
      tickets: [0],
      conta: CONTA_DE_SENHA,
      ticketsDaConta: [],
    });
    const mapa = await h.service.publicEligibility(
      ESCOPO,
      'conta-de-senha',
      lista,
      AGORA,
    );
    expect(Object.fromEntries(mapa ?? [])).toEqual({
      bemvindo: COUPON_ELIGIBILITY.ELIGIBLE,
      semana: COUPON_ELIGIBILITY.ELIGIBLE,
      sempre: COUPON_ELIGIBILITY.ELIGIBLE,
    });
    expect(h.prisma.publicOrderTicket.count).toHaveBeenCalledTimes(1);
    expect(h.prisma.publicOrderTicket.count).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        storeCustomerAccountId: 'conta-de-senha',
        status: { notIn: ['REJECTED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'] },
      },
    });
    // Nenhum ticket da conta com cupom de cota: nem chega a agregar resgates.
    expect(h.prisma.couponRedemption.groupBy).not.toHaveBeenCalled();

    // A mesma conta, com um pedido seu: o boas-vindas sai FIRST_ORDER_USED.
    const pediu = montar(null, { tickets: [1], conta: CONTA_DE_SENHA });
    const depois = await pediu.service.publicEligibility(
      ESCOPO,
      'conta-de-senha',
      lista,
      AGORA,
    );
    expect(depois?.get('bemvindo')).toBe(COUPON_ELIGIBILITY.FIRST_ORDER_USED);
  });

  it('sem cupom de 1o pedido nem cota, nao consulta ticket nem resgate', async () => {
    const h = montar(null, { tickets: [1] });
    await h.service.publicEligibility(
      ESCOPO,
      'conta-dono',
      [{ id: 'sempre', firstOrderOnly: false, maxRedemptionsPerPhone: 0 }],
      AGORA,
    );
    expect(h.prisma.publicOrderTicket.count).not.toHaveBeenCalled();
    expect(h.prisma.couponRedemption.groupBy).not.toHaveBeenCalled();
  });

  it('conta que nao resolve: `null` (a lista sai anonima)', async () => {
    const h = montar(null, { conta: null });
    await expect(
      h.service.publicEligibility(ESCOPO, 'conta-apagada', lista, AGORA),
    ).resolves.toBeNull();
  });
});
