import { CouponType } from '@prisma/client';
import { CouponsService, CouponUnavailableException } from './coupons.service';

/**
 * OS DOIS FILTROS DE IDENTIDADE DO CUPOM (Loja App v5): o cupom preso a uma
 * conta (S-13) e o "so no primeiro pedido" (S-05), decididos ANTES de o ticket
 * existir. Sem banco: o que se mede e QUANDO o servico recusa e O QUE ele
 * consulta para decidir.
 */

const ESCOPO = { tenantId: 'tenant-1', branchId: 'branch-1' };
const AGORA = new Date('2026-09-29T12:00:00.000Z');

function cupom(patch: Record<string, unknown> = {}) {
  return {
    id: 'cupom-1',
    code: 'PRIMEIRA10',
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
    storeCustomerAccountId: null,
    firstOrderOnly: false,
    ...patch,
  };
}

function montar(linha: Record<string, unknown>, contagens: number[] = []) {
  const count = jest.fn();
  for (const valor of contagens) count.mockResolvedValueOnce(valor);
  count.mockResolvedValue(0);
  const prisma = {
    coupon: {
      findFirst: jest.fn().mockResolvedValue(linha),
      findMany: jest.fn().mockResolvedValue([]),
    },
    couponRedemption: { count: jest.fn().mockResolvedValue(0) },
    publicOrderTicket: { count },
    product: { findFirst: jest.fn().mockResolvedValue({ priceCents: 800 }) },
  };
  return { prisma, service: new CouponsService(prisma as never) };
}

const pedido = (patch: Record<string, unknown> = {}) => ({
  couponId: 'cupom-1',
  fulfillment: 'PICKUP' as const,
  subtotalCents: 10_000,
  deliveryFeeCents: 0,
  customerPhone: '11988887777',
  now: AGORA,
  ...patch,
});

describe('cupom preso a uma conta (S-13)', () => {
  const reward = () =>
    cupom({
      type: CouponType.FIXED,
      percentOff: null,
      amountOffCents: 1200,
      storeCustomerAccountId: 'conta-a',
      rewardProductId: 'produto-recompensa',
    });

  it('reward requires its product and caps one base unit at the current server price', async () => {
    const h = montar(reward());
    const input = pedido({
      accountId: 'conta-a',
      items: [{ productId: 'produto-recompensa', quantity: 3 }],
    });
    await expect(
      h.service.resolveForOrder(ESCOPO, input),
    ).resolves.toMatchObject({ discountCents: 800 });
    await expect(
      h.service.resolveForQuote(ESCOPO, { ...input, code: 'PRIMEIRA10' }),
    ).resolves.toMatchObject({
      discountCents: 800,
      rule: { amountOffCents: 800, rewardProductId: 'produto-recompensa' },
    });
    expect(h.prisma.product.findFirst).toHaveBeenCalledWith({
      where: {
        ...ESCOPO,
        id: 'produto-recompensa',
        isActive: true,
        isAvailable: true,
      },
      select: { priceCents: true },
    });
  });

  it.each([
    undefined,
    [],
    [{ productId: 'outro-produto', quantity: 1 }],
    [{ productId: 'produto-recompensa', quantity: 0 }],
  ])(
    'reward without the required product refuses quote and order: %s',
    async (items) => {
      const h = montar(reward());
      const input = pedido({ accountId: 'conta-a', items });
      await expect(
        h.service.resolveForQuote(ESCOPO, { ...input, code: 'PRIMEIRA10' }),
      ).resolves.toBeNull();
      await expect(
        h.service.resolveForOrder(ESCOPO, input),
      ).rejects.toBeInstanceOf(CouponUnavailableException);
      expect(h.prisma.product.findFirst).not.toHaveBeenCalled();
    },
  );

  it('reward product unavailable in this branch cannot discount another product', async () => {
    const h = montar(reward());
    h.prisma.product.findFirst.mockResolvedValue(null);
    await expect(
      h.service.resolveForOrder(
        ESCOPO,
        pedido({
          accountId: 'conta-a',
          items: [{ productId: 'produto-recompensa', quantity: 1 }],
        }),
      ),
    ).rejects.toBeInstanceOf(CouponUnavailableException);
  });

  it('sem sessao, ou com a sessao de outra conta, e recusado com a frase generica', async () => {
    const h = montar(cupom({ storeCustomerAccountId: 'conta-a' }));
    await expect(
      h.service.resolveForOrder(ESCOPO, pedido()),
    ).rejects.toBeInstanceOf(CouponUnavailableException);
    await expect(
      h.service.resolveForOrder(ESCOPO, pedido({ accountId: 'conta-b' })),
    ).rejects.toBeInstanceOf(CouponUnavailableException);
    await expect(
      h.service.resolveForOrder(ESCOPO, pedido({ accountId: 'conta-a' })),
    ).resolves.toMatchObject({ discountCents: 1_000 });
  });

  it('na cotacao o cupom de outra conta cai no `null` de "nao vale"', async () => {
    const h = montar(cupom({ storeCustomerAccountId: 'conta-a' }));
    await expect(
      h.service.resolveForQuote(ESCOPO, {
        code: 'PRIMEIRA10',
        fulfillment: 'PICKUP',
        subtotalCents: 10_000,
        deliveryFeeCents: 0,
        now: AGORA,
        accountId: null,
      }),
    ).resolves.toBeNull();
    await expect(
      h.service.resolveForQuote(ESCOPO, {
        code: 'PRIMEIRA10',
        fulfillment: 'PICKUP',
        subtotalCents: 10_000,
        deliveryFeeCents: 0,
        now: AGORA,
        accountId: 'conta-a',
      }),
    ).resolves.toMatchObject({ discountCents: 1_000 });
  });
});

describe('so no primeiro pedido (S-05)', () => {
  it('com conta: um ticket anterior da conta em QUALQUER filial gasta o primeiro', async () => {
    const h = montar(cupom({ firstOrderOnly: true }), [1]);
    await expect(
      h.service.resolveForOrder(ESCOPO, pedido({ accountId: 'conta-a' })),
    ).rejects.toBeInstanceOf(CouponUnavailableException);
    expect(h.prisma.publicOrderTicket.count).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        storeCustomerAccountId: 'conta-a',
        status: { notIn: ['REJECTED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'] },
      },
    });
  });

  /*
   * A CONTA NAO DECIDE SOZINHA (revisao adversarial 1b, M3): o cliente
   * habitual com trinta pedidos de visitante cria a conta, tem zero tickets
   * vinculados e levaria o "primeiro pedido" no trigesimo primeiro.
   */
  it('com conta NOVA (zero tickets) mas telefone que JA pediu nesta filial: recusa', async () => {
    const h = montar(cupom({ firstOrderOnly: true }), [0, 1]);
    await expect(
      h.service.resolveForOrder(ESCOPO, pedido({ accountId: 'conta-nova' })),
    ).rejects.toBeInstanceOf(CouponUnavailableException);
    expect(h.prisma.publicOrderTicket.count).toHaveBeenCalledTimes(2);
    expect(h.prisma.publicOrderTicket.count).toHaveBeenLastCalledWith({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        customerPhone: '11988887777',
        status: { notIn: ['REJECTED', 'EXPIRED', 'CANCELLED_BY_CUSTOMER'] },
      },
    });
  });

  it('com conta limpa E telefone limpo: passa — e o IP NAO e consultado (duas contas da mesma casa sao duas pessoas)', async () => {
    const h = montar(cupom({ firstOrderOnly: true }), [0, 0]);
    await expect(
      h.service.resolveForOrder(
        ESCOPO,
        pedido({ accountId: 'conta-nova', sourceIpHash: 'a'.repeat(64) }),
      ),
    ).resolves.toMatchObject({ couponId: 'cupom-1', discountCents: 1_000 });
    expect(h.prisma.publicOrderTicket.count).toHaveBeenCalledTimes(2);
    for (const [args] of h.prisma.publicOrderTicket.count.mock.calls) {
      expect(
        (args as { where: Record<string, unknown> }).where,
      ).not.toHaveProperty('sourceIpHash');
    }
  });

  it('sem conta: telefone limpo E IP limpo nas ultimas 24 h — os dois precisam passar', async () => {
    // Telefone ja pediu.
    const porTelefone = montar(cupom({ firstOrderOnly: true }), [1]);
    await expect(
      porTelefone.service.resolveForOrder(
        ESCOPO,
        pedido({ sourceIpHash: 'a'.repeat(64) }),
      ),
    ).rejects.toBeInstanceOf(CouponUnavailableException);

    // Telefone novo, mas o mesmo IP pediu hoje.
    const porIp = montar(cupom({ firstOrderOnly: true }), [0, 1]);
    await expect(
      porIp.service.resolveForOrder(
        ESCOPO,
        pedido({ sourceIpHash: 'a'.repeat(64) }),
      ),
    ).rejects.toBeInstanceOf(CouponUnavailableException);
    expect(porIp.prisma.publicOrderTicket.count).toHaveBeenLastCalledWith({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        sourceIpHash: 'a'.repeat(64),
        createdAt: { gte: new Date(AGORA.getTime() - 24 * 3_600_000) },
      },
    });

    // Os dois limpos: passa, e o desconto sai.
    const limpo = montar(cupom({ firstOrderOnly: true }), [0, 0]);
    await expect(
      limpo.service.resolveForOrder(
        ESCOPO,
        pedido({ sourceIpHash: 'a'.repeat(64) }),
      ),
    ).resolves.toMatchObject({ couponId: 'cupom-1', discountCents: 1_000 });
  });

  it('cupom comum nao consulta ticket nenhum', async () => {
    const h = montar(cupom());
    await h.service.resolveForOrder(ESCOPO, pedido());
    expect(h.prisma.publicOrderTicket.count).not.toHaveBeenCalled();
  });
});
