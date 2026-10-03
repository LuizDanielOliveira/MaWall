import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  CouponType,
  OrderChannel,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
  UnitOfMeasure,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { CouponsService } from '../coupons/coupons.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import type { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { DirectOrderService } from '../orders/direct-order.service';
import type { PaymentChargesService } from '../payments/payment-charges.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { PublicOrderInboxService } from './public-order-inbox.service';

jest.setTimeout(60_000);

/**
 * =====================================================================
 * E1 — O CUPOM FECHA DE PONTA A PONTA: o aceite REAL debita e a conta
 * nasce com o total que o cliente confirmou.
 * =====================================================================
 *
 * POR QUE ESTA SUITE EXISTE ALEM DE `coupon-redemption.integration.spec.ts`.
 * Aquela prova que `redeemOnAccept` funciona quando alguem o chama — e a
 * chamada la e escrita pelo proprio teste. Auditoria de 01/09/2026
 * (CACE-MONEY-01 e CACE-MONEY-02): NINGUEM o chamava em producao. O aceite
 * de verdade (`PublicOrderInboxService.aceitarTicket`) nao importava
 * `CouponsService`, nao lia `discountCents` nem `couponId` do ticket e
 * criava o pedido interno sem desconto. Resultado: cupom com teto de 50
 * valia infinitas vezes, a cota por telefone nunca disparava, e a `Bill`
 * nascia R$ 20 mais cara do que a tela que o cliente fechou e pagou.
 *
 * Aqui o aceite e o de PRODUCAO, montado com os servicos reais contra o
 * mesmo Postgres. Um duble no lugar do inbox provaria apenas que o duble
 * chama o que combinamos com ele — que e exatamente o que ficou sem prova
 * ate hoje.
 */
describe('cupom no aceite real: debito, teto, cota e conta fechada', () => {
  let prisma: PrismaService;
  let config: ConfigService;
  let tenantContext: TenantContextService;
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
    prisma = new PrismaService(config, tenantContext);
    await prisma.onModuleInit();
  });

  afterEach(async () => {
    for (const tenantId of tenantIds) {
      await tenantContext.runWithTenant(tenantId, async () => {
        const scope = { tenantId };
        // F5 (onda R1): a cobranca paga migrou para a conta do pedido e a
        // prende por RESTRICT — sai antes de pedido e conta.
        await prisma.paymentCharge.deleteMany({ where: scope });
        await prisma.couponRedemption.deleteMany({ where: scope });
        await prisma.outboxEvent.deleteMany({ where: scope });
        await prisma.eventStoreEntry.deleteMany({ where: scope });
        await prisma.stockMovement.deleteMany({ where: scope });
        await prisma.deliveryOrder.deleteMany({ where: scope });
        await prisma.publicOrderTicket.deleteMany({ where: scope });
        await prisma.order.deleteMany({ where: scope });
        await prisma.auditLog.deleteMany({ where: scope });
        await prisma.coupon.deleteMany({ where: scope });
        await prisma.productModifierGroup.deleteMany({ where: scope });
        await prisma.modifier.deleteMany({ where: scope });
        await prisma.modifierGroup.deleteMany({ where: scope });
        await prisma.product.deleteMany({ where: scope });
        await prisma.ingredient.deleteMany({ where: scope });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    'o aceite debita o cupom: linha em CouponRedemption e contador movido',
    async () => {
      const loja = await seed(prisma, { maxRedemptions: 0 });
      tenantIds.add(loja.tenantId);
      const ticket = await seedTicket(prisma, loja, '11988887777');

      const { inbox } = montarInbox(prisma, config);
      await inbox.accept(operador(loja), ticket.id);

      // ANTES DESTA CORRECAO os dois numeros abaixo eram ZERO para sempre — o
      // relatorio do dono mostrava "0 resgates" enquanto o desconto saia em
      // todos os pedidos.
      await expect(
        prisma.couponRedemption.findMany({
          where: { tenantId: loja.tenantId, branchId: loja.branchId },
          select: { couponId: true, ticketId: true, customerPhone: true },
        }),
      ).resolves.toEqual([
        {
          couponId: loja.couponId,
          ticketId: ticket.id,
          customerPhone: '11988887777',
        },
      ]);
      await expect(
        prisma.coupon.findFirst({
          where: {
            tenantId: loja.tenantId,
            branchId: loja.branchId,
            id: loja.couponId,
          },
          select: { redeemedCount: true },
        }),
      ).resolves.toEqual({ redeemedCount: 1 });
    },
  );

  ti(
    'o teto global vale: o segundo aceite do ultimo cupom e recusado e nao materializa',
    async () => {
      const loja = await seed(prisma, { maxRedemptions: 1 });
      tenantIds.add(loja.tenantId);
      const primeiro = await seedTicket(prisma, loja, '11988887777');
      const segundo = await seedTicket(prisma, loja, '11977776666');

      const { inbox } = montarInbox(prisma, config);
      await inbox.accept(operador(loja), primeiro.id);

      // 409 e nao 422: o cupom EXISTIA e VALIA quando o cliente enviou; ele
      // acabou entre o envio e o aceite. Conflito de estado, e o operador
      // decide (ligar, recusar, aceitar sem promocao noutro pedido).
      await expect(
        inbox.accept(operador(loja), segundo.id),
      ).rejects.toMatchObject({ status: 409 });

      const escopo = { tenantId: loja.tenantId, branchId: loja.branchId };
      // O PERDEDOR NAO DEIXOU RASTRO: o throw do debito reverte pedido, comanda,
      // conta e baixa de estoque no mesmo rollback, e o ticket continua na fila
      // para o operador decidir.
      expect(await prisma.order.count({ where: escopo })).toBe(1);
      expect(await prisma.couponRedemption.count({ where: escopo })).toBe(1);
      await expect(
        prisma.publicOrderTicket.findFirst({
          where: { ...escopo, id: segundo.id },
          select: { status: true, orderId: true },
        }),
      ).resolves.toEqual({
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        orderId: null,
      });
      await expect(
        prisma.coupon.findFirst({
          where: { ...escopo, id: loja.couponId },
          select: { redeemedCount: true },
        }),
      ).resolves.toEqual({ redeemedCount: 1 });
    },
  );

  /*
   * F5 (revisao de pagamento da onda R0; corrigido na onda R1, 02/10/2026):
   * o teto global no ACEITE nunca recusa um pedido JA PAGO. Os dois clientes
   * pagaram com o desconto que a tela mostrou (o debito e no aceite, nao no
   * envio); recusar o segundo aceite deixava o pedido pago parado na fila ate
   * vencer e ser estornado. Com dinheiro na conta, o desconto congelado e
   * honrado e o contador passa do teto (o estouro em voo, registrado em log).
   * O caso SEM pagamento continua recusado — e o teste logo acima.
   */
  ti(
    'F5: pedido JA PAGO honra o desconto congelado mesmo com o teto global batido',
    async () => {
      const loja = await seed(prisma, { maxRedemptions: 1 });
      tenantIds.add(loja.tenantId);
      const primeiro = await seedTicketPago(prisma, loja, '11988887777');
      const segundo = await seedTicketPago(prisma, loja, '11977776666');

      const { inbox } = montarInbox(prisma, config);
      await inbox.accept(operador(loja), primeiro.id);
      await expect(
        inbox.accept(operador(loja), segundo.id),
      ).resolves.toMatchObject({ ticketId: segundo.id });

      const escopo = { tenantId: loja.tenantId, branchId: loja.branchId };
      expect(await prisma.order.count({ where: escopo })).toBe(2);
      expect(await prisma.couponRedemption.count({ where: escopo })).toBe(2);
      await expect(
        prisma.coupon.findFirst({
          where: { ...escopo, id: loja.couponId },
          select: { redeemedCount: true },
        }),
      ).resolves.toEqual({ redeemedCount: 2 });
      // O dinheiro foi para a conta do pedido (nada ficou preso no ticket).
      expect(
        await prisma.paymentCharge.count({
          where: { ...escopo, publicOrderTicketId: { not: null } },
        }),
      ).toBe(0);
    },
  );

  ti(
    'F5 (corrida): dois aceites SIMULTANEOS do ultimo uso, os dois pagos — os dois viram pedido',
    async () => {
      const loja = await seed(prisma, { maxRedemptions: 1 });
      tenantIds.add(loja.tenantId);
      const a = await seedTicketPago(prisma, loja, '11988887777');
      const b = await seedTicketPago(prisma, loja, '11977776666');

      const { inbox } = montarInbox(prisma, config);
      const results = await Promise.allSettled([
        inbox.accept(operador(loja), a.id),
        inbox.accept(operador(loja), b.id),
      ]);
      expect(results.map((result) => result.status)).toEqual([
        'fulfilled',
        'fulfilled',
      ]);
      const escopo = { tenantId: loja.tenantId, branchId: loja.branchId };
      expect(await prisma.order.count({ where: escopo })).toBe(2);
      await expect(
        prisma.coupon.findFirst({
          where: { ...escopo, id: loja.couponId },
          select: { redeemedCount: true },
        }),
      ).resolves.toEqual({ redeemedCount: 2 });
      await expect(
        prisma.publicOrderTicket.count({
          where: { ...escopo, status: PublicOrderTicketStatus.ACCEPTED },
        }),
      ).resolves.toBe(2);
    },
  );

  ti(
    'F5: com teto batido, o pedido NAO pago continua recusado mesmo ao lado de um pago',
    async () => {
      const loja = await seed(prisma, { maxRedemptions: 1 });
      tenantIds.add(loja.tenantId);
      const pago = await seedTicketPago(prisma, loja, '11988887777');
      const naPorta = await seedTicket(prisma, loja, '11977776666');

      const { inbox } = montarInbox(prisma, config);
      await inbox.accept(operador(loja), pago.id);
      await expect(
        inbox.accept(operador(loja), naPorta.id),
      ).rejects.toMatchObject({ status: 409 });
      const escopo = { tenantId: loja.tenantId, branchId: loja.branchId };
      expect(await prisma.order.count({ where: escopo })).toBe(1);
      await expect(
        prisma.coupon.findFirst({
          where: { ...escopo, id: loja.couponId },
          select: { redeemedCount: true },
        }),
      ).resolves.toEqual({ redeemedCount: 1 });
    },
  );

  ti(
    'a cota por telefone vale: depois do aceite, o mesmo telefone nao aplica de novo',
    async () => {
      const loja = await seed(prisma, {
        maxRedemptions: 0,
        maxRedemptionsPerPhone: 1,
      });
      tenantIds.add(loja.tenantId);
      const ticket = await seedTicket(prisma, loja, '11988887777');

      const { inbox, coupons } = montarInbox(prisma, config);
      await inbox.accept(operador(loja), ticket.id);

      /*
       * A COTA POR PESSOA E CONFERIDA NO ENVIO (`resolveForOrder`, chamado por
       * `PublicOrderService.create`), lendo `CouponRedemption`. Ate esta
       * correcao a tabela ficava vazia porque o aceite nunca escrevia nela —
       * entao `phoneRedemptions` era sempre 0 e a cota de "uma vez por
       * telefone" nunca disparava. Agora o segundo pedido da mesma pessoa e
       * recusado no envio, com a resposta generica de cupom (422).
       */
      await expect(
        coupons.resolveForOrder(loja, {
          couponId: loja.couponId,
          fulfillment: 'PICKUP',
          subtotalCents: 10_000,
          deliveryFeeCents: 0,
          customerPhone: '11988887777',
        }),
      ).rejects.toMatchObject({ status: 422 });

      // Outra pessoa continua conseguindo: a cota e por telefone, nao global.
      await expect(
        coupons.resolveForOrder(loja, {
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
    'a conta interna fecha no MESMO total que o cliente viu (retirada)',
    async () => {
      const loja = await seed(prisma, { maxRedemptions: 0 });
      tenantIds.add(loja.tenantId);
      // R$ 100 de comida, R$ 10 de cupom: o cliente fechou a tela com R$ 90.
      const ticket = await seedTicket(prisma, loja, '11988887777', {
        discountCents: 1_000,
      });

      const { inbox } = montarInbox(prisma, config);
      const aceito = await inbox.accept(operador(loja), ticket.id);

      await expectContaFechada(prisma, loja, aceito.orderId, {
        subtotalCents: 10_000,
        discountCents: 1_000,
        totalCents: 9_000,
      });
    },
  );

  ti(
    'a conta interna fecha no MESMO total que o cliente viu (entrega com taxa)',
    async () => {
      const loja = await seed(prisma, { maxRedemptions: 0 });
      tenantIds.add(loja.tenantId);
      /*
       * O CENARIO EXATO DO ACHADO: R$ 100 de comida + R$ 8 de entrega - R$ 20 de
       * cupom = R$ 88. Ate esta correcao a conta nascia com R$ 108 (comida +
       * taxa, sem o desconto): a entrega nao podia ser baixada como pre-paga e o
       * entregador cobrava R$ 20 na porta por um desconto que a loja concedeu.
       */
      const ticket = await seedTicket(prisma, loja, '11988887777', {
        entrega: true,
        deliveryFeeCents: 800,
        discountCents: 2_000,
      });

      const { inbox } = montarInbox(prisma, config);
      const aceito = await inbox.accept(operador(loja), ticket.id);
      expect(aceito.deliveryCreated).toBe(true);

      await expectContaFechada(prisma, loja, aceito.orderId, {
        subtotalCents: 10_800,
        discountCents: 2_000,
        totalCents: 8_800,
      });
      // E a corrida sai com o numero que o entregador vai cobrar (ou nao) na
      // porta: o total LIQUIDO, nao a comida mais taxa.
      await expect(
        prisma.deliveryOrder.findFirst({
          where: {
            tenantId: loja.tenantId,
            branchId: loja.branchId,
            orderId: aceito.orderId,
          },
          select: { totalCents: true, deliveryFeeCents: true },
        }),
      ).resolves.toEqual({ totalCents: 8_800, deliveryFeeCents: 800 });
    },
  );

  ti(
    'total divergente derruba o aceite em vez de virar cobranca a maior',
    async () => {
      const loja = await seed(prisma, { maxRedemptions: 0 });
      tenantIds.add(loja.tenantId);
      /*
       * O CASO REAL DE DIVERGENCIA. O ticket congelou "hamburguer + bacon" a
       * R$ 55,00 a unidade; entre o envio e o aceite o dono subiu o bacon de
       * R$ 5 para R$ 7. A conferencia de preco do aceite olha so o produto BASE
       * (R$ 50, inalterado) e deixa passar; a materializacao recalcula do banco
       * e chega a R$ 114 de comida em vez de R$ 110. Ate esta correcao a conta
       * nascia com esse numero em silencio. O aceite nunca pode materializar uma
       * conta com valor diferente do que o cliente confirmou: divergencia
       * derruba a transacao inteira, e o operador ve o motivo em vez de o caixa
       * fechar o dia com diferenca.
       */
      const bacon = await seedComplemento(prisma, loja, 500);
      const ticket = await seedTicket(prisma, loja, '11988887777', {
        discountCents: 1_000,
        complemento: bacon,
      });
      await prisma.modifier.updateMany({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: bacon.id,
        },
        data: { priceCents: 700 },
      });

      const { inbox } = montarInbox(prisma, config);
      await expect(
        inbox.accept(operador(loja), ticket.id),
      ).rejects.toMatchObject({ status: 409 });

      const escopo = { tenantId: loja.tenantId, branchId: loja.branchId };
      expect(await prisma.order.count({ where: escopo })).toBe(0);
      expect(await prisma.bill.count({ where: escopo })).toBe(0);
      expect(await prisma.couponRedemption.count({ where: escopo })).toBe(0);
      await expect(
        prisma.publicOrderTicket.findFirst({
          where: { ...escopo, id: ticket.id },
          select: { status: true, orderId: true },
        }),
      ).resolves.toEqual({
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        orderId: null,
      });
    },
  );

  ti(
    'sem o servico de cupom no processo, o aceite de pedido com cupom falha fechado',
    async () => {
      const loja = await seed(prisma, { maxRedemptions: 0 });
      tenantIds.add(loja.tenantId);
      const comCupom = await seedTicket(prisma, loja, '11988887777');
      const semCupom = await seedTicket(prisma, loja, '11977776666', {
        couponId: null,
        discountCents: 0,
      });

      /*
       * A dependencia e `@Optional()` porque dezenas de specs constroem o inbox
       * a mao. O preco de "opcional" nao pode ser "cupom de graca para sempre":
       * um processo montado sem o servico recusa o aceite do pedido COM cupom e
       * segue aceitando o pedido SEM cupom, que nao tem nada a debitar.
       */
      const { inbox } = montarInbox(prisma, config, { semCupons: true });
      await expect(
        inbox.accept(operador(loja), comCupom.id),
      ).rejects.toMatchObject({ status: 503 });
      const escopo = { tenantId: loja.tenantId, branchId: loja.branchId };
      expect(await prisma.order.count({ where: escopo })).toBe(0);

      await expect(
        inbox.accept(operador(loja), semCupom.id),
      ).resolves.toMatchObject({ ticketId: semCupom.id });
      expect(await prisma.order.count({ where: escopo })).toBe(1);
      expect(await prisma.couponRedemption.count({ where: escopo })).toBe(0);
    },
  );
});

type Loja = {
  tenantId: string;
  branchId: string;
  productId: string;
  couponId: string;
};

function operador(loja: Loja): JwtPayload {
  return {
    sub: randomUUID(),
    tenantId: loja.tenantId,
    branchId: loja.branchId,
    email: 'gerente@loja.tld',
  };
}

/**
 * O inbox de PRODUCAO, com materializacao real. Dubles apenas onde o que se
 * mede nao passa: tempo real, cobranca online (nenhum caso aqui pre-paga),
 * sinais e roteador (a filial nao tem coordenada, entao a promessa sai so com
 * o preparo e o roteador nunca e chamado).
 */
function montarInbox(
  prisma: PrismaService,
  config: ConfigService,
  options: { semCupons?: boolean } = {},
) {
  const realtime = {
    emitToBranch: jest.fn(),
    emitToTenant: jest.fn(),
    emitToKitchen: jest.fn(),
    emitToBar: jest.fn(),
    emitToUser: jest.fn(),
  } as unknown as RealtimeService;
  const audit = new AuditLogService(prisma);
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
  const coupons = new CouponsService(prisma);
  const charges = {
    refundSettledCharge: jest.fn(),
    settleMigratedCharges: jest.fn().mockResolvedValue(undefined),
  } as unknown as PaymentChargesService;
  const signals = {
    ticketAccepted: jest.fn(),
    ticketRejectedByOperator: jest.fn(),
    ticketCancelledByCustomer: jest.fn(),
  } as unknown as PublicStorefrontSignalsService;
  const inbox = new PublicOrderInboxService(
    prisma,
    directOrders,
    realtime,
    audit,
    charges,
    signals,
    { route: jest.fn() } as never,
    undefined,
    config,
    undefined,
    undefined,
    options.semCupons ? undefined : coupons,
  );
  return { inbox, coupons };
}

async function expectContaFechada(
  prisma: PrismaService,
  loja: Loja,
  orderId: string,
  esperado: {
    subtotalCents: number;
    discountCents: number;
    totalCents: number;
  },
) {
  const escopo = { tenantId: loja.tenantId, branchId: loja.branchId };
  const order = await prisma.order.findFirstOrThrow({
    where: { ...escopo, id: orderId },
    select: { totalCents: true, bill: { select: { id: true } } },
  });
  const bill = await prisma.bill.findFirstOrThrow({
    where: { ...escopo, id: order.bill?.id },
    select: {
      subtotalCents: true,
      serviceFeeCents: true,
      discountCents: true,
      totalCents: true,
    },
  });
  const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
    where: { ...escopo, orderId },
    select: { totalCents: true, discountCents: true },
  });

  // Invariantes do laudo `bills_integrity`: total = subtotal + servico -
  // desconto, e o desconto e coluna, nao linha negativa.
  expect(bill).toEqual({
    subtotalCents: esperado.subtotalCents,
    serviceFeeCents: 0,
    discountCents: esperado.discountCents,
    totalCents: esperado.totalCents,
  });
  expect(order.totalCents).toBe(esperado.totalCents);
  // E O NUMERO QUE O CLIENTE FECHOU NA TELA e o numero que a conta cobra.
  expect(ticket).toEqual({
    totalCents: bill.totalCents,
    discountCents: bill.discountCents,
  });
  // A auditoria do aceite carrega o total do ticket — que agora e o mesmo da
  // conta, e nao mais um numero diferente gravado "para conferencia".
  await expect(
    prisma.auditLog.findFirst({
      where: { ...escopo, action: 'public_order.accepted' },
      select: { metadata: true },
    }),
  ).resolves.toMatchObject({
    metadata: { orderId, totalCents: esperado.totalCents },
  });
}

async function seed(
  prisma: PrismaService,
  coupon: { maxRedemptions: number; maxRedemptionsPerPhone?: number },
): Promise<Loja> {
  const scope = new TenantContextService().current()?.scope;
  if (scope?.kind !== 'tenant')
    throw new Error('TenantScope de fixture ausente');
  const tenantId = scope.tenantId;
  const branchId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const couponId = randomUUID();
  const kitchenStationId = randomUUID();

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
    data: {
      tenantId,
      branchId,
      publicOrderAcceptsPickup: true,
      publicOrderAcceptsDelivery: true,
    },
  });
  await prisma.category.create({
    data: { id: categoryId, tenantId, branchId, name: 'Principais' },
  });
  await prisma.kitchenStation.create({
    data: { id: kitchenStationId, tenantId, branchId, name: 'Cozinha' },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      categoryId,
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

type Complemento = {
  id: string;
  groupName: string;
  name: string;
  priceCents: number;
};

/** Um grupo opcional com um unico complemento pago, ligado ao produto. */
async function seedComplemento(
  prisma: PrismaService,
  loja: Loja,
  priceCents: number,
): Promise<Complemento> {
  const modifierGroupId = randomUUID();
  const id = randomUUID();
  await prisma.modifierGroup.create({
    data: {
      id: modifierGroupId,
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      name: 'Adicionais',
      minSelected: 0,
      maxSelected: 1,
    },
  });
  await prisma.modifier.create({
    data: {
      id,
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      modifierGroupId,
      name: 'Bacon',
      priceCents,
    },
  });
  await prisma.productModifierGroup.create({
    data: {
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      productId: loja.productId,
      modifierGroupId,
    },
  });
  return { id, groupName: 'Adicionais', name: 'Bacon', priceCents };
}

/**
 * O ticket como `PublicOrderService.create` o grava: itens congelados (com o
 * complemento embutido no preco unitario, quando ha), desconto congelado e
 * `totalCents = subtotal + taxa - desconto` — a restricao `money01` do banco
 * nao deixa gravar outra coisa.
 */
async function seedTicket(
  prisma: PrismaService,
  loja: Loja,
  customerPhone: string,
  money: {
    entrega?: boolean;
    deliveryFeeCents?: number;
    discountCents?: number;
    couponId?: string | null;
    complemento?: Complemento;
  } = {},
) {
  const deliveryFeeCents = money.deliveryFeeCents ?? 0;
  const discountCents = money.discountCents ?? 1_000;
  const couponId =
    money.couponId === undefined ? loja.couponId : money.couponId;
  const unitPriceCents = 5_000 + (money.complemento?.priceCents ?? 0);
  const subtotalCents = unitPriceCents * 2;
  const ticket = await prisma.publicOrderTicket.create({
    data: {
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      clientRequestId: randomUUID(),
      trackingTokenHash: randomUUID(),
      channel: money.entrega ? OrderChannel.DELIVERY : OrderChannel.TAKEAWAY,
      customerName: 'Cliente',
      customerPhone,
      paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      ...(money.entrega
        ? {
            addressLabel: 'Rua das Acacias, 412 — Vila Mariana',
            addressDistrict: 'Vila Mariana',
            latitude: -23.5885,
            longitude: -46.6345,
            distanceMeters: 2_000,
          }
        : {}),
      itemsSnapshot: [
        {
          productId: loja.productId,
          name: 'Hamburguer',
          quantity: 2,
          unitPriceCents,
          note: null,
          modifiers: money.complemento
            ? [
                {
                  modifierId: money.complemento.id,
                  groupName: money.complemento.groupName,
                  name: money.complemento.name,
                  priceCents: money.complemento.priceCents,
                  quantity: 1,
                },
              ]
            : [],
        },
      ],
      subtotalCents,
      deliveryFeeCents,
      discountCents,
      couponId,
      totalCents: subtotalCents + deliveryFeeCents - discountCents,
      menuEtag: 'etag-de-teste',
      expiresAt: new Date(Date.now() + 6 * 3_600_000),
      sourceIpHash: randomUUID(),
    },
    select: { id: true },
  });
  return { id: ticket.id, customerPhone };
}

/**
 * F5: o ticket de Pix online JA PAGO — liberado para a loja (o pagamento
 * entrou) e com a cobranca PAID presa ao ticket, como o webhook a deixa. O
 * valor e o total do ticket (comida menos o desconto congelado).
 */
async function seedTicketPago(
  prisma: PrismaService,
  loja: Loja,
  customerPhone: string,
) {
  const ticket = await seedTicket(prisma, loja, customerPhone);
  await prisma.publicOrderTicket.updateMany({
    where: { tenantId: loja.tenantId, branchId: loja.branchId, id: ticket.id },
    data: {
      paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
      releasedToStoreAt: new Date(),
    },
  });
  await prisma.paymentCharge.create({
    data: {
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      publicOrderTicketId: ticket.id,
      provider: 'mercadopago',
      amountCents: 9_000,
      status: 'PAID',
      paidAt: new Date(),
      createdBy: 'f5-proof',
    },
  });
  return ticket;
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'PUBLIC_STORE_ENABLED') return 'true';
      if (key === 'PUBLIC_STOREFRONT') return 'true';
      if (key === 'PUBLIC_PICKUP') return 'true';
      if (key === 'DELIVERY_ENABLED') return 'true';
      if (key === 'PUBLIC_DELIVERY') return 'true';
      if (key === 'PUBLIC_COUPON') return 'true';
      if (key === 'PUBLIC_PIX_ONLINE') return 'false';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
