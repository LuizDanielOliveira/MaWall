import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  CouponType,
  OrderChannel,
  OrderOrigin,
  UnitOfMeasure,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { DirectOrderService } from '../orders/direct-order.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { CouponsService } from './coupons.service';

jest.setTimeout(60_000);

/**
 * =====================================================================
 * D1 — O DEBITO DO CUPOM E UMA CONQUISTA, E A CONTA FECHA COM ELE.
 * =====================================================================
 *
 * DUAS COISAS QUE SO O POSTGRES PROVA, e por isso este arquivo existe alem dos
 * testes de unidade:
 *
 *   1. O TETO VALE SOB CONCORRENCIA. Ler `redeemedCount` e decidir em
 *      JavaScript passa em todo teste sequencial e libera os DOIS ultimos
 *      aceites simultaneos do mesmo cupom de R$ 50 — um check-then-act de
 *      manual. O que segura e o `UPDATE ... WHERE redeemed_count < N`, porque
 *      sob READ COMMITTED o Postgres reavalia o predicado depois que o
 *      concorrente comita. Isso nao tem como ser encenado com um duble.
 *   2. A CONTA FECHA. `subtotal = SOMA das linhas` e `total = subtotal + taxa
 *      de servico - desconto` sao as duas invariantes que o laudo
 *      `bills_integrity` confere e que o relatorio de reconciliacao do dono
 *      acusa quando quebram. Uma conta de link com cupom que as quebre aparece
 *      la como divergencia, sem dizer de onde veio.
 *
 * ESTE ARQUIVO TAMBEM E A DOCUMENTACAO EXECUTAVEL DO PONTO DE COSTURA. O aceite
 * do ticket publico vive em `PublicOrderInboxService` e e de outra frente; o
 * que ele precisa chamar esta escrito aqui, na forma exata:
 *
 *     await coupons.redeemOnAccept(tx, { tenantId, branchId }, {
 *       id: ticket.id,
 *       couponId: ticket.couponId,
 *       customerPhone: ticket.customerPhone,
 *     });
 *
 * dentro do callback `extend` de `DirectOrderService.create` — a MESMA
 * transacao que materializa o pedido e que conquista o ticket.
 */
describe('cupom: debito sob concorrencia e conta fechada', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let config: ConfigService;
  let tenantContext: TenantContextService;
  const tenantIds = new Set<string>();

  /** Teste de integração inteiro sob um TenantScope exclusivo. */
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
    // Duas instancias = dois pools = duas conexoes Postgres de verdade. Uma so
    // serializaria as duas transacoes no mesmo cliente e a corrida nao
    // existiria.
    prismaA = new PrismaService(config, tenantContext);
    prismaB = new PrismaService(config, tenantContext);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  afterEach(async () => {
    if (tenantIds.size === 0) return;
    for (const tenantId of tenantIds) {
      await tenantContext.runWithTenant(tenantId, async () => {
        const scope = { tenantId };
        await prismaB.couponRedemption.deleteMany({ where: scope });
        await prismaB.outboxEvent.deleteMany({ where: scope });
        await prismaB.eventStoreEntry.deleteMany({ where: scope });
        await prismaB.stockMovement.deleteMany({ where: scope });
        await prismaB.publicOrderTicket.deleteMany({ where: scope });
        await prismaB.order.deleteMany({ where: scope });
        await prismaB.coupon.deleteMany({ where: scope });
        await prismaB.product.deleteMany({ where: scope });
        await prismaB.ingredient.deleteMany({ where: scope });
        await prismaB.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti(
    'o ULTIMO cupom vai para um so: o perdedor nao debita e nao materializa',
    async () => {
      const loja = await seed(prismaB, { maxRedemptions: 1 });
      tenantIds.add(loja.tenantId);

      const ticketA = await seedTicket(prismaB, loja, '11988887777');
      const ticketB = await seedTicket(prismaB, loja, '11977776666');

      // Os dois aceites saem ao mesmo tempo, em conexoes diferentes, contra um
      // cupom que so tem UM uso.
      const [ladoA, ladoB] = await Promise.allSettled([
        aceitar(prismaA, config, loja, ticketA),
        aceitar(prismaB, config, loja, ticketB),
      ]);

      const vencedores = [ladoA, ladoB].filter((r) => r.status === 'fulfilled');
      const perdedores = [ladoA, ladoB].filter((r) => r.status === 'rejected');
      expect(vencedores).toHaveLength(1);
      expect(perdedores).toHaveLength(1);

      const cupom = await prismaB.coupon.findFirst({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: loja.couponId,
        },
        select: { redeemedCount: true },
      });
      // A CONTA CERTA: um debito, nao dois. Sem o CAS os dois `UPDATE` liam 0,
      // escreviam 1, e o cupom de uso unico teria sido usado duas vezes com o
      // contador dizendo que foi uma.
      expect(cupom?.redeemedCount).toBe(1);

      const redencoes = await prismaB.couponRedemption.count({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          couponId: loja.couponId,
        },
      });
      expect(redencoes).toBe(1);

      // O PERDEDOR NAO DEIXOU RASTRO. O `throw` do debito reverte pedido,
      // comanda, conta e baixa de estoque no mesmo rollback: comida sendo
      // preparada por um aceite que falhou seria pior que a promocao perdida.
      const pedidos = await prismaB.order.count({
        where: { tenantId: loja.tenantId, branchId: loja.branchId },
      });
      expect(pedidos).toBe(1);
    },
  );

  ti(
    'o teto por TELEFONE recusa o segundo pedido da mesma pessoa',
    async () => {
      const loja = await seed(prismaB, {
        maxRedemptions: 0,
        maxRedemptionsPerPhone: 1,
      });
      tenantIds.add(loja.tenantId);

      const primeiro = await seedTicket(prismaB, loja, '11988887777');
      await aceitar(prismaB, config, loja, primeiro);

      // Mesma pessoa, cupom sem teto global. O teto pessoal e o unico freio — e
      // ele e lido de `CouponRedemption`, nao varrendo pedido por telefone.
      await expect(
        coupons(prismaB).resolveForOrder(loja, {
          couponId: loja.couponId,
          fulfillment: 'PICKUP',
          subtotalCents: 10_000,
          deliveryFeeCents: 0,
          customerPhone: '11988887777',
        }),
      ).rejects.toMatchObject({ status: 422 });

      // Outra pessoa continua conseguindo.
      await expect(
        coupons(prismaB).resolveForOrder(loja, {
          couponId: loja.couponId,
          fulfillment: 'PICKUP',
          subtotalCents: 10_000,
          deliveryFeeCents: 0,
          customerPhone: '11977776666',
        }),
      ).resolves.toMatchObject({ discountCents: 1_000 });
    },
  );

  ti(
    'a Bill fecha com subtotal + taxa - desconto, e bate com o total do ticket',
    async () => {
      const loja = await seed(prismaB, { maxRedemptions: 0 });
      tenantIds.add(loja.tenantId);

      const ticket = await seedTicket(prismaB, loja, '11988887777', {
        deliveryFeeCents: 800,
        discountCents: 1_000,
      });

      const criado = await aceitar(prismaB, config, loja, ticket, {
        extraFeeCents: 800,
      });

      const bill = await prismaB.bill.findFirst({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: criado.billId,
        },
        select: {
          subtotalCents: true,
          serviceFeeCents: true,
          discountCents: true,
          totalCents: true,
        },
      });
      const linhas = await prismaB.billItem.findMany({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          billId: criado.billId,
        },
        select: { nameSnapshot: true, totalCents: true },
      });

      const somaDasLinhas = linhas.reduce(
        (total, linha) => total + linha.totalCents,
        0,
      );

      // R$ 100 de comida + R$ 8 de entrega, as duas como LINHA da conta.
      expect(somaDasLinhas).toBe(10_800);
      expect(linhas.map((linha) => linha.nameSnapshot)).toContain(
        'Taxa de entrega',
      );
      // O desconto NAO e linha: se fosse, ele entraria no subtotal e a formula do
      // total o subtrairia de novo — a mesma promocao contada duas vezes.
      expect(linhas.every((linha) => linha.totalCents > 0)).toBe(true);

      // Invariante 1: subtotal = soma das linhas.
      expect(bill?.subtotalCents).toBe(somaDasLinhas);
      // Invariante 2: total = subtotal + taxa de servico - desconto.
      expect(bill?.totalCents).toBe(
        (bill?.subtotalCents ?? 0) +
          (bill?.serviceFeeCents ?? 0) -
          (bill?.discountCents ?? 0),
      );
      expect(bill?.discountCents).toBe(1_000);
      expect(bill?.totalCents).toBe(9_800);

      // E o numero que o CLIENTE fechou na tela, congelado no ticket, e o mesmo
      // que a conta cobra. Divergir aqui e como o caixa fecha o dia com uma
      // diferenca exatamente do tamanho das promocoes.
      const gravado = await prismaB.publicOrderTicket.findFirst({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: ticket.id,
        },
        select: { totalCents: true, discountCents: true },
      });
      expect(gravado?.totalCents).toBe(bill?.totalCents);
      expect(gravado?.discountCents).toBe(bill?.discountCents);
    },
  );

  ti('cupom sem teto nunca e recusado por teto', async () => {
    const loja = await seed(prismaB, { maxRedemptions: 0 });
    tenantIds.add(loja.tenantId);

    // `maxRedemptions: 0` significa SEM teto. Um `redeemedCount < 0` no `where`
    // nunca casaria e recusaria todo cupom ilimitado — que e a maioria deles.
    for (let i = 0; i < 3; i += 1) {
      const ticket = await seedTicket(prismaB, loja, `1198888000${i}`);
      await aceitar(prismaB, config, loja, ticket);
    }

    const cupom = await prismaB.coupon.findFirst({
      where: {
        tenantId: loja.tenantId,
        branchId: loja.branchId,
        id: loja.couponId,
      },
      select: { redeemedCount: true },
    });
    expect(cupom?.redeemedCount).toBe(3);
  });
});

type Loja = {
  tenantId: string;
  branchId: string;
  productId: string;
  couponId: string;
};

function coupons(prisma: PrismaService) {
  return new CouponsService(prisma);
}

/**
 * O ACEITE, escrito como o `PublicOrderInboxService` precisa escreve-lo.
 *
 * O debito mora DENTRO do callback `extend`, que e a ultima fase da transacao
 * de `DirectOrderService.create`. Fora dela, um debito com o pedido revertido
 * some com a promocao sem ninguem comer nada, e um pedido materializado com o
 * debito revertido da o cupom de graca para sempre.
 */
async function aceitar(
  prisma: PrismaService,
  config: ConfigService,
  loja: Loja,
  ticket: { id: string; customerPhone: string; discountCents: number },
  options: { extraFeeCents?: number } = {},
) {
  const audit = new AuditLogService(prisma);
  // O emissor e um duble porque o que esta suite prova e o que ficou GRAVADO,
  // e nao quem foi avisado. Precisa das duas portas: `create` emite para a
  // filial sempre e para a cozinha quando ha praca — um duble sem `emitToKitchen`
  // passaria hoje e quebraria no dia em que o produto do seed ganhasse praca.
  const realtime = {
    emitToBranch: jest.fn(),
    emitToKitchen: jest.fn(),
  } as unknown as RealtimeService;
  const settings = new SettingsService(prisma, audit, realtime);
  const stock = new StockService(prisma, audit, realtime, settings);
  const events = new DomainEventsService(prisma, config);
  const directOrders = new DirectOrderService(
    prisma,
    stock,
    settings,
    events,
    realtime,
    audit,
  );
  const service = coupons(prisma);

  const user: JwtPayload = {
    sub: randomUUID(),
    tenantId: loja.tenantId,
    branchId: loja.branchId,
    email: 'gerente@loja.tld',
  };

  // `create` devolve `{ order, extension }`: `order` e o agregado completo do
  // Prisma e `extension` e o que o callback retornou. O agregado com os ids
  // (`billId`) e o que o callback recebe, entao ele volta por `extension`.
  const { extension } = await directOrders.create(
    user,
    {
      channel: OrderChannel.TAKEAWAY,
      origin: OrderOrigin.PUBLIC_LINK,
      customerName: 'Cliente',
      customerPhone: ticket.customerPhone,
      extraFeeCents: options.extraFeeCents ?? 0,
      // O desconto CONGELADO no ticket, e nao um recalculo: o cliente fechou a
      // tela com este numero.
      discountCents: ticket.discountCents,
      items: [{ productId: loja.productId, quantity: 2 }],
    },
    async (tx, order) => {
      await service.redeemOnAccept(
        tx,
        { tenantId: loja.tenantId, branchId: loja.branchId },
        {
          id: ticket.id,
          couponId: loja.couponId,
          customerPhone: ticket.customerPhone,
        },
      );
      await tx.publicOrderTicket.updateMany({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: ticket.id,
        },
        data: { status: 'ACCEPTED', orderId: order.orderId },
      });
      return order;
    },
  );

  return extension;
}

async function seed(
  prisma: PrismaService,
  coupon: {
    maxRedemptions: number;
    maxRedemptionsPerPhone?: number;
  },
): Promise<Loja> {
  const scope = new TenantContextService().current()?.scope;
  if (scope?.kind !== 'tenant')
    throw new Error('TenantScope de fixture ausente');
  const tenantId = scope.tenantId;
  const branchId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const couponId = randomUUID();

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
  await prisma.branchSettings.create({
    data: { tenantId, branchId, publicOrderAcceptsPickup: true },
  });
  await prisma.category.create({
    data: { id: categoryId, tenantId, branchId, name: 'Principais' },
  });
  const kitchenStationId = randomUUID();
  await prisma.kitchenStation.create({
    data: { id: kitchenStationId, tenantId, branchId, name: 'Cozinha' },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      categoryId,
      // COM praca de producao, e nao sem: `DirectOrderService` recusa um
      // preparado sem praca ("precisa de uma praça de produção"), e trocar o
      // tipo do produto so para encurtar o seed faria esta suite medir um
      // caminho que o aceite do link nunca percorre.
      kitchenStationId,
      name: 'Hamburguer',
      priceCents: 5_000,
    },
  });
  await prisma.ingredient.create({
    data: {
      id: randomUUID(),
      tenantId,
      branchId,
      name: 'Pao',
      unit: UnitOfMeasure.UNIT,
      currentStock: 100,
    },
  });
  await prisma.shift.create({
    data: {
      tenantId,
      branchId,
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: randomUUID(),
    },
  });
  await prisma.coupon.create({
    data: {
      id: couponId,
      tenantId,
      branchId,
      code: 'BEMVINDO10',
      type: CouponType.PERCENT,
      percentOff: 10,
      maxRedemptions: coupon.maxRedemptions,
      maxRedemptionsPerPhone: coupon.maxRedemptionsPerPhone ?? 0,
    },
  });

  return { tenantId, branchId, productId, couponId };
}

async function seedTicket(
  prisma: PrismaService,
  loja: Loja,
  customerPhone: string,
  money: { deliveryFeeCents?: number; discountCents?: number } = {},
) {
  const deliveryFeeCents = money.deliveryFeeCents ?? 0;
  const discountCents = money.discountCents ?? 1_000;
  const ticket = await prisma.publicOrderTicket.create({
    data: {
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      clientRequestId: randomUUID(),
      trackingTokenHash: randomUUID(),
      channel: OrderChannel.TAKEAWAY,
      customerName: 'Cliente',
      customerPhone,
      paymentIntent: 'CARD_ON_DELIVERY',
      itemsSnapshot: [
        {
          productId: loja.productId,
          name: 'Hamburguer',
          quantity: 2,
          unitPriceCents: 5_000,
          note: null,
          modifiers: [],
        },
      ],
      subtotalCents: 10_000,
      deliveryFeeCents,
      discountCents,
      couponId: loja.couponId,
      totalCents: 10_000 + deliveryFeeCents - discountCents,
      menuEtag: 'etag-de-teste',
      expiresAt: new Date(Date.now() + 6 * 3_600_000),
      sourceIpHash: randomUUID(),
    },
    select: { id: true },
  });
  return { id: ticket.id, customerPhone, discountCents };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
