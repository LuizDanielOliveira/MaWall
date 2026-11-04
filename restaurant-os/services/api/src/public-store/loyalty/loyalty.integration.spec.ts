import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  OrderChannel,
  OrderStatus,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { TenantContextService } from '../../database/tenant-context.service';
import { LoyaltyService, ON_DELIVERY_MATURATION_MS } from './loyalty.service';
import { StoreOrderReviewService } from '../reviews/store-order-review.service';
import {
  CouponsService,
  CouponUnavailableException,
} from '../../coupons/coupons.service';

jest.setTimeout(60_000);

/**
 * O CLUBE CONTRA O POSTGRES DE VERDADE — as duas coisas que o teste unitario
 * so imita:
 *
 *   1. o indice parcial `LoyaltyLedgerEntry_one_per_ticket_kind_key` e o CHECK
 *      `pointsBalance >= 0` fazem o credito ser UMA vez por pedido e o saldo
 *      nunca ficar negativo;
 *   2. dois resgates SIMULTANEOS, em DUAS conexoes, com saldo para um so:
 *      `pg_advisory_xact_lock` por conta + `updateMany` CAS produzem UM cupom,
 *      UM lancamento REDEEM e UM debito. O outro recebe 409.
 *
 * Duas instancias de `PrismaService` = dois pools = duas conexoes: a corrida
 * e real, nao um mutex do teste.
 */
describe('clube de pontos sob o banco', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantContext: TenantContextService;
  let config: ConfigService;
  const tenantIds = new Set<string>();

  function ti(name: string, callback: () => Promise<void>) {
    it(name, () => tenantContext.runWithTenant(randomUUID(), callback));
  }

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    config = configService(databaseUrl);
    tenantContext = new TenantContextService();
    prismaA = new PrismaService(config, tenantContext);
    prismaB = new PrismaService(config, tenantContext);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  afterEach(async () => {
    for (const tenantId of tenantIds) {
      await tenantContext.runWithTenant(tenantId, async () => {
        const scope = { tenantId };
        // Ordem obrigatoria: razao e cupom apontam para a conta (RESTRICT),
        // recompensa aponta para produto (RESTRICT), ticket aponta para conta.
        await prismaB.loyaltyLedgerEntry.deleteMany({ where: scope });
        await prismaB.coupon.deleteMany({ where: scope });
        await prismaB.loyaltyReward.deleteMany({ where: scope });
        await prismaB.loyaltyProgram.deleteMany({ where: scope });
        await prismaB.publicOrderTicket.deleteMany({ where: scope });
        await prismaB.order.deleteMany({ where: scope });
        await prismaB.storeCustomerAccount.deleteMany({ where: scope });
        await prismaB.product.deleteMany({ where: scope });
        await prismaB.auditLog.deleteMany({ where: scope });
        await prismaB.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  async function reviewWorld() {
    const world = await seed(prismaB, {
      paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
    });
    tenantIds.add(world.tenantId);
    await prismaB.branchSettings.updateMany({
      where: { tenantId: world.tenantId, branchId: world.branchId },
      data: { publicReviewsEnabled: true },
    });
    await prismaB.order.updateMany({
      where: {
        tenantId: world.tenantId,
        branchId: world.branchId,
        id: world.orderId,
      },
      data: { status: OrderStatus.DELIVERED },
    });
    return world;
  }

  async function reviewFacts(world: Awaited<ReturnType<typeof reviewWorld>>) {
    const scope = { tenantId: world.tenantId, branchId: world.branchId };
    return {
      reviews: await prismaB.storeOrderReview.findMany({
        where: { ...scope, ticketId: world.ticketId },
      }),
      settings: await prismaB.branchSettings.findFirstOrThrow({ where: scope }),
      entries: await prismaB.loyaltyLedgerEntry.findMany({
        where: { ...scope, accountId: world.accountId, kind: 'EARN_REVIEW' },
      }),
      account: await prismaB.storeCustomerAccount.findFirstOrThrow({
        where: { tenantId: world.tenantId, id: world.accountId },
      }),
    };
  }

  ti(
    'review credit failure rolls back review, aggregate, ledger and balance; retry and reopening retain one bonus',
    async () => {
      const world = await reviewWorld();
      const store = { tenantId: world.tenantId, branchId: world.branchId };
      const loyalty = new LoyaltyService(prismaA, config);
      const actualCredit = loyalty.creditReviewBonus.bind(loyalty);
      const fail = jest
        .spyOn(loyalty, 'creditReviewBonus')
        .mockImplementationOnce(async (input, tx) => {
          expect(tx).toBeDefined();
          expect(await actualCredit(input, tx)).toBe(20);
          // Fail after real INSERT + balance update, before the shared commit.
          throw new Error('lost database operation');
        });
      const service = new StoreOrderReviewService(prismaA, loyalty);
      const draft = { rating: 5, tags: ['SABOR'], comment: 'Bom' };
      await expect(
        service.submit(store, world.trackingTokenHash, draft),
      ).rejects.toThrow('lost database operation');
      const rolledBack = await reviewFacts(world);
      expect(rolledBack.reviews).toHaveLength(0);
      expect(rolledBack.entries).toHaveLength(0);
      expect(rolledBack.settings).toMatchObject({
        publicRatingSum: 0,
        publicRatingCount: 0,
      });
      expect(rolledBack.account.pointsBalance).toBe(0);
      fail.mockRestore();
      expect(
        await service.submit(store, world.trackingTokenHash, draft),
      ).toEqual({ rating: 5, tags: ['SABOR'], thanksPoints: 20 });
      // Simulate a lost response and a new process/tab. Reading never recredits.
      const reopened = new StoreOrderReviewService(
        prismaB,
        new LoyaltyService(prismaB, config),
      );
      await prismaB.loyaltyProgram.updateMany({
        where: { tenantId: world.tenantId },
        data: { ratingBonusPoints: 99, enabled: false },
      });
      expect(
        await reopened.eligibility(
          store,
          world.trackingTokenHash,
          new Date(),
          true,
        ),
      ).toEqual({ canReview: false, review: { rating: 5, thanksPoints: 20 } });
      expect(
        await reopened.submit(store, world.trackingTokenHash, draft),
      ).toEqual({ rating: 5, tags: ['SABOR'], thanksPoints: 20 });
      const committed = await reviewFacts(world);
      expect(committed.reviews).toHaveLength(1);
      expect(committed.entries).toHaveLength(1);
      expect(committed.entries[0]).toMatchObject({
        deltaPoints: 20,
        reviewId: committed.reviews[0].id,
        ticketId: world.ticketId,
      });
      expect(committed.settings).toMatchObject({
        publicRatingSum: 5,
        publicRatingCount: 1,
      });
      expect(committed.account.pointsBalance).toBe(20);
    },
  );

  ti(
    'two simultaneous review submissions in separate pools commit one review and one bonus',
    async () => {
      const world = await reviewWorld();
      const store = { tenantId: world.tenantId, branchId: world.branchId };
      const services = [prismaA, prismaB].map(
        (db) => new StoreOrderReviewService(db, new LoyaltyService(db, config)),
      );
      const receipts = await Promise.all(
        services.map((service) =>
          tenantContext.runWithTenant(world.tenantId, () =>
            service.submit(store, world.trackingTokenHash, { rating: 4 }),
          ),
        ),
      );
      expect(receipts).toEqual([
        { rating: 4, tags: [], thanksPoints: 20 },
        { rating: 4, tags: [], thanksPoints: 20 },
      ]);
      const state = await reviewFacts(world);
      expect(state.reviews).toHaveLength(1);
      expect(state.entries).toHaveLength(1);
      expect(state.account.pointsBalance).toBe(20);
      expect(state.settings).toMatchObject({
        publicRatingSum: 4,
        publicRatingCount: 1,
      });
    },
  );

  for (const mode of ['disabled', 'daily-cap'] as const) {
    ti(
      `${mode} persists a zero-bonus review without retroactive credit`,
      async () => {
        const world = await reviewWorld();
        const store = { tenantId: world.tenantId, branchId: world.branchId };
        const service = new StoreOrderReviewService(
          prismaA,
          new LoyaltyService(prismaA, config),
        );
        if (mode === 'disabled')
          await prismaB.loyaltyProgram.updateMany({
            where: { tenantId: world.tenantId },
            data: { enabled: false },
          });
        else {
          await prismaB.loyaltyLedgerEntry.create({
            data: {
              ...store,
              accountId: world.accountId,
              kind: 'EARN_ORDER',
              deltaPoints: 500,
              availableAt: new Date(),
              ticketId: world.ticketId,
            },
          });
          await prismaB.storeCustomerAccount.updateMany({
            where: { tenantId: world.tenantId, id: world.accountId },
            data: { pointsBalance: 500 },
          });
        }
        expect(
          (await service.submit(store, world.trackingTokenHash, { rating: 3 }))
            .thanksPoints,
        ).toBe(0);
        await prismaB.loyaltyProgram.updateMany({
          where: { tenantId: world.tenantId },
          data: { enabled: true, ratingBonusPoints: 99, maxPointsPerDay: 1000 },
        });
        expect(
          (await service.submit(store, world.trackingTokenHash, { rating: 3 }))
            .thanksPoints,
        ).toBe(0);
        const state = await reviewFacts(world);
        expect(state.reviews).toHaveLength(1);
        expect(state.entries).toHaveLength(0);
        expect(state.settings).toMatchObject({
          publicRatingSum: 3,
          publicRatingCount: 1,
        });
      },
    );
  }

  ti(
    'credita UMA vez no ENTREGUE, com maturacao de 24 h para o pago na porta',
    async () => {
      const world = await seed(prismaB, {
        paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      });
      tenantIds.add(world.tenantId);
      const svc = new LoyaltyService(prismaA, config);
      const agora = new Date();

      const alvo = {
        tenantId: world.tenantId,
        branchId: world.branchId,
        ticketId: world.ticketId,
        now: agora,
      };
      // Em preparo: nada.
      expect(await svc.creditTerminalSuccess(alvo)).toBe(0);

      await prismaB.order.update({
        where: { id: world.orderId },
        data: { status: OrderStatus.DELIVERED },
      });
      expect(await svc.creditTerminalSuccess(alvo)).toBe(129);
      // Replay (o gancho E a varredura chamam a mesma funcao): o indice parcial
      // segura a segunda escrita.
      expect(await svc.creditTerminalSuccess(alvo)).toBe(0);
      expect(await svc.sweepEarn(agora)).toMatchObject({
        earned: 0,
        failed: 0,
      });

      const lancamentos = await prismaB.loyaltyLedgerEntry.findMany({
        where: { tenantId: world.tenantId, accountId: world.accountId },
      });
      expect(lancamentos).toHaveLength(1);
      expect(lancamentos[0]).toMatchObject({
        kind: 'EARN_ORDER',
        deltaPoints: 129,
        ticketId: world.ticketId,
      });
      expect(lancamentos[0].availableAt.getTime() - agora.getTime()).toBe(
        ON_DELIVERY_MATURATION_MS,
      );

      const conta = await prismaB.storeCustomerAccount.findUniqueOrThrow({
        where: { id: world.accountId },
        select: { pointsBalance: true },
      });
      expect(conta.pointsBalance).toBe(129);
      // Disponivel: nada ainda (carencia); total: 129.
      expect(
        await svc.summaryFor({
          tenantId: world.tenantId,
          accountId: world.accountId,
          now: agora,
        }),
      ).toEqual({
        points: 0,
        level: null,
        nextReward: { name: 'Refrigerante', costPoints: 300 },
      });
    },
  );

  ti(
    'dois resgates SIMULTANEOS em duas conexoes: UM cupom, UM REDEEM, UM debito, o outro 409',
    async () => {
      const world = await seed(prismaB, {
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        pointsBalance: 300,
      });
      tenantIds.add(world.tenantId);
      const svcA = new LoyaltyService(prismaA, config);
      const svcB = new LoyaltyService(prismaB, config);
      const store = { tenantId: world.tenantId, branchId: world.branchId };
      const conta = { accountId: world.accountId };

      const resultados = await Promise.allSettled([
        tenantContext.runWithTenant(world.tenantId, () =>
          svcA.redeem(store, conta, world.rewardId),
        ),
        tenantContext.runWithTenant(world.tenantId, () =>
          svcB.redeem(store, conta, world.rewardId),
        ),
      ]);
      const ok = resultados.filter((r) => r.status === 'fulfilled');
      const falhou = resultados.filter((r) => r.status === 'rejected');
      expect(ok).toHaveLength(1);
      expect(falhou).toHaveLength(1);
      expect(falhou[0].reason).toBeInstanceOf(ConflictException);
      expect(ok[0].value.couponCode).toMatch(/^CLUBE-[A-Z2-9]{8}$/);

      const cupons = await prismaB.coupon.findMany({
        where: {
          tenantId: world.tenantId,
          storeCustomerAccountId: world.accountId,
        },
      });
      expect(cupons).toHaveLength(1);
      expect(cupons[0]).toMatchObject({
        type: 'FIXED',
        amountOffCents: 1_290,
        maxRedemptions: 1,
        maxRedemptionsPerPhone: 1,
        branchId: world.branchId,
      });
      const redeems = await prismaB.loyaltyLedgerEntry.findMany({
        where: {
          tenantId: world.tenantId,
          accountId: world.accountId,
          kind: 'REDEEM',
        },
      });
      expect(redeems).toHaveLength(1);
      expect(redeems[0]).toMatchObject({
        deltaPoints: -300,
        couponId: cupons[0].id,
        rewardId: world.rewardId,
      });
      const saldo = await prismaB.storeCustomerAccount.findUniqueOrThrow({
        where: { id: world.accountId },
        select: { pointsBalance: true },
      });
      expect(saldo.pointsBalance).toBe(0);
    },
  );
  ti(
    'reward remains product-bound in the database, catalog and final order after price or reward changes',
    async () => {
      const world = await seed(prismaB, {
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        pointsBalance: 300,
      });
      tenantIds.add(world.tenantId);
      const store = { tenantId: world.tenantId, branchId: world.branchId };
      const loyalty = new LoyaltyService(prismaA, config);
      const receipt = await loyalty.redeem(
        store,
        { accountId: world.accountId },
        world.rewardId,
      );
      const coupon = await prismaB.coupon.findFirstOrThrow({
        where: { ...store, code: receipt.couponCode },
      });
      expect(coupon.rewardProductId).toBe(world.productId);
      const other = await prismaB.product.create({
        data: { ...store, name: 'Outro produto', priceCents: 5000 },
      });
      await prismaB.loyaltyReward.update({
        where: { id: world.rewardId },
        data: { productId: other.id },
      });
      await prismaB.product.update({
        where: { id: world.productId },
        data: { priceCents: 800 },
      });
      const catalog = await loyalty.catalogFor(store, world.accountId);
      expect(catalog?.coupons).toEqual([
        expect.objectContaining({
          code: receipt.couponCode,
          productId: world.productId,
        }),
      ]);
      await prismaB.loyaltyProgram.updateMany({
        where: { tenantId: world.tenantId },
        data: { enabled: false },
      });
      const paused = await loyalty.catalogFor(store, world.accountId);
      expect(paused).toMatchObject({
        enabled: false,
        rewards: [],
        coupons: [{ code: receipt.couponCode, productId: world.productId }],
      });
      await expect(
        loyalty.redeem(store, { accountId: world.accountId }, world.rewardId),
      ).rejects.toMatchObject({
        response: { code: 'LOYALTY_REWARD_UNAVAILABLE' },
      });
      const coupons = new CouponsService(prismaA);
      const input = {
        couponId: coupon.id,
        accountId: world.accountId,
        customerPhone: '+5511987654321',
        fulfillment: 'PICKUP' as const,
        subtotalCents: 9000,
        deliveryFeeCents: 0,
      };
      await expect(
        coupons.resolveForOrder(store, {
          ...input,
          items: [{ productId: other.id, quantity: 1 }],
        }),
      ).rejects.toBeInstanceOf(CouponUnavailableException);
      await expect(
        coupons.resolveForOrder(store, {
          ...input,
          items: [{ productId: world.productId, quantity: 3 }],
        }),
      ).resolves.toMatchObject({ discountCents: 800 });
      await expect(
        coupons.resolveForOrder(store, {
          ...input,
          accountId: null,
          items: [{ productId: world.productId, quantity: 1 }],
        }),
      ).rejects.toBeInstanceOf(CouponUnavailableException);
    },
  );

  ti(
    'foreign branch product cannot become a reward coupon even through direct database update',
    async () => {
      const world = await seed(prismaB, {
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        pointsBalance: 300,
      });
      tenantIds.add(world.tenantId);
      const branch = await prismaB.branch.create({
        data: {
          tenantId: world.tenantId,
          name: 'Outra filial',
          slug: `other-${randomUUID()}`,
        },
      });
      const product = await prismaB.product.create({
        data: {
          tenantId: world.tenantId,
          branchId: branch.id,
          name: 'Outra filial',
          priceCents: 100,
        },
      });
      const store = { tenantId: world.tenantId, branchId: world.branchId };
      const loyalty = new LoyaltyService(prismaA, config);
      const receipt = await loyalty.redeem(
        store,
        { accountId: world.accountId },
        world.rewardId,
      );
      const coupon = await prismaB.coupon.findFirstOrThrow({
        where: { ...store, code: receipt.couponCode },
      });
      await expect(
        prismaB.coupon.update({
          where: { id: coupon.id },
          data: { rewardProductId: product.id },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
      await expect(
        prismaB.coupon.update({
          where: { id: coupon.id },
          data: { isPublic: true },
        }),
      ).rejects.toThrow();
      expect(
        (await prismaB.coupon.findUniqueOrThrow({ where: { id: coupon.id } }))
          .rewardProductId,
      ).toBe(world.productId);
    },
  );
});

async function seed(
  prisma: PrismaService,
  options: { paymentIntent: PublicOrderPaymentIntent; pointsBalance?: number },
) {
  const scope = new TenantContextService().current()?.scope;
  if (scope?.kind !== 'tenant')
    throw new Error('TenantScope de fixture ausente');
  const tenantId = scope.tenantId;
  const branchId = randomUUID();
  const productId = randomUUID();
  const accountId = randomUUID();
  const orderId = randomUUID();

  await new TenantContextService().runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Criar tenant global da fixture no banco descartavel',
    },
    () =>
      prisma.tenant.create({
        data: { id: tenantId, name: 'Restaurante', slug: `t-${randomUUID()}` },
      }),
  );
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Centro',
      slug: 'centro',
      publicOrderingEnabled: true,
    },
  });
  await prisma.branchSettings.create({ data: { tenantId, branchId } });
  // Sem nenhuma praca ativa o cardapio da filial sai esgotado.
  await prisma.kitchenStation.create({
    data: { tenantId, branchId, name: 'Cozinha' },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Refrigerante 2L',
      priceCents: 1_290,
    },
  });
  await prisma.storeCustomerAccount.create({
    data: {
      id: accountId,
      tenantId,
      phoneE164: '+5511987654321',
      pointsBalance: options.pointsBalance ?? 0,
    },
  });
  await prisma.loyaltyProgram.create({
    data: {
      tenantId,
      enabled: true,
      name: 'Clube',
      pointsPerReal: 1,
      maxPointsPerDay: 500,
    },
  });
  const reward = await prisma.loyaltyReward.create({
    data: { tenantId, name: 'Refrigerante', costPoints: 300, productId },
    select: { id: true },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      channel: OrderChannel.TAKEAWAY,
      status: OrderStatus.IN_PREPARATION,
      createdBy: randomUUID(),
      subtotalCents: 12_990,
      totalCents: 12_990,
    },
  });
  const ticket = await prisma.publicOrderTicket.create({
    data: {
      tenantId,
      branchId,
      clientRequestId: randomUUID(),
      trackingTokenHash: randomUUID().replace(/-/g, '').padEnd(64, '0'),
      status: PublicOrderTicketStatus.ACCEPTED,
      channel: OrderChannel.TAKEAWAY,
      customerName: 'Maria',
      customerPhone: '11987654321',
      paymentIntent: options.paymentIntent,
      itemsSnapshot: [
        {
          productId,
          name: 'Refrigerante 2L',
          quantity: 1,
          unitPriceCents: 12_990,
          note: null,
          modifiers: [],
        },
      ],
      subtotalCents: 12_990,
      totalCents: 12_990,
      menuEtag: 'etag-de-teste',
      expiresAt: new Date(Date.now() + 6 * 3_600_000),
      sourceIpHash: 'a'.repeat(64),
      reviewedAt: new Date(),
      orderId,
      storeCustomerAccountId: accountId,
    },
    select: { id: true, trackingTokenHash: true },
  });
  return {
    tenantId,
    branchId,
    productId,
    accountId,
    orderId,
    ticketId: ticket.id,
    trackingTokenHash: ticket.trackingTokenHash,
    rewardId: reward.id,
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      if (
        key === 'PUBLIC_STOREFRONT' ||
        key === 'PUBLIC_STORE_ENABLED' ||
        key === 'PUBLIC_COUPON'
      )
        return 'true';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
