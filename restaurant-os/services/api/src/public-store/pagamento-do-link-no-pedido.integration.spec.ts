import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  OrderChannel,
  OrderOrigin,
  OrderStatus,
  PaymentChargeRail,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import type { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { DirectOrderService } from '../orders/direct-order.service';
import { OrderQueryDto } from '../orders/dto/order-query.dto';
import { OrdersService } from '../orders/orders.service';
import type { PaymentChargesService } from '../payments/payment-charges.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { PublicOrderInboxService } from './public-order-inbox.service';

jest.setTimeout(120_000);

/**
 * COMO O PEDIDO DO LINK FOI PAGO, NA TELA DE PEDIDOS (Onda 2, PR S2), no banco.
 *
 * O ticket guarda a forma e o "paga com"; o aceite liga o ticket ao pedido
 * (`PublicOrderTicket.orderId`) e NAO copia nada para ele. Aqui o ticket e
 * aceito pelo servico de producao e o pedido e lido pela lista (pagina e
 * cursor) e pelo detalhe: `linkPayment` tem de trazer forma, troco e se a
 * cobranca online foi paga — e nada de dinheiro pode mudar por causa da
 * leitura.
 *
 * As duas posicoes de `publicOrderPaymentFirst`:
 *   - LIGADA (o padrao): o ticket de Pix nasce retido e so entra na fila
 *     quando a cobranca e paga (`releaseAfterPayment`) — chega com
 *     `onlinePaid: true`;
 *   - DESLIGADA: o ticket de Pix entra na fila pendente (`onlinePaid: false`),
 *     pode ser aceito assim, e vira `true` quando o Pix cai.
 *
 * O ticket e gravado como `PublicOrderService.create` o grava em cada
 * posicao (retido = `releasedToStoreAt` nulo); a liquidacao do provedor e
 * simulada marcando a cobranca `PAID`, que e o que o webhook grava.
 */
describe('pagamento do link no pedido aceito (banco real)', () => {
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
        // A devolucao trava a cobranca, a filial e o tenant (Restrict).
        await prisma.refundIntent.deleteMany({ where: scope });
        await prisma.paymentCharge.deleteMany({ where: scope });
        await prisma.outboxEvent.deleteMany({ where: scope });
        await prisma.eventStoreEntry.deleteMany({ where: scope });
        await prisma.stockMovement.deleteMany({ where: scope });
        await prisma.deliveryOrder.deleteMany({ where: scope });
        await prisma.publicOrderTicket.deleteMany({ where: scope });
        await prisma.order.deleteMany({ where: scope });
        await prisma.auditLog.deleteMany({ where: scope });
        await prisma.product.deleteMany({ where: scope });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  const cursor = () => ({
    limit: 50,
    asOf: new Date(Date.now() + 60_000),
    after: null,
    scope: 'pagamento-do-link',
    expiresAt: Date.now() + 60_000,
  });

  /** O `linkPayment` do pedido nas tres portas de leitura, que tem de concordar. */
  async function linkPaymentNasTresPortas(
    orders: OrdersService,
    loja: Loja,
    orderId: string,
  ) {
    const user = operador(loja);
    const pagina = await orders.findAll(user, new OrderQueryDto());
    const porCursor = await orders.findCursorPage(
      user,
      new OrderQueryDto(),
      cursor(),
    );
    const detalhe = await orders.findOne(user, orderId);
    const daPagina = pagina.data.find((row) => row.id === orderId);
    const doCursor = porCursor.find((row) => row.id === orderId);
    expect(daPagina?.linkPayment).toEqual(detalhe.linkPayment);
    expect(doCursor?.linkPayment).toEqual(detalhe.linkPayment);
    return detalhe.linkPayment;
  }

  async function dinheiroDoPedido(loja: Loja, orderId: string) {
    const scope = { tenantId: loja.tenantId, branchId: loja.branchId };
    const bill = await prisma.bill.findFirstOrThrow({
      where: { ...scope, orderId },
      select: { id: true, totalCents: true, paidCents: true, status: true },
    });
    return {
      bill,
      pagamentos: await prisma.externalPaymentRecord.count({ where: scope }),
      movimentosDeCaixa: await prisma.cashMovement.count({ where: scope }),
      cobrancas: await prisma.paymentCharge.findMany({
        where: scope,
        select: { id: true, status: true, billId: true },
        orderBy: { id: 'asc' },
      }),
    };
  }

  ti(
    'dinheiro com troco: lista, cursor e detalhe trazem forma e "paga com"; nada e copiado e nada de dinheiro muda',
    async () => {
      const loja = await seed(prisma, { pagamentoAntes: true });
      tenantIds.add(loja.tenantId);
      const ticket = await seedTicket(prisma, loja, {
        intent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
        tenderedCents: 10_000,
      });
      const { inbox, orders } = montar(prisma, config);

      const fila = await inbox.list(operador(loja));
      expect(fila.find((item) => item.id === ticket.id)?.onlinePaid).toBeNull();

      const aceito = await inbox.accept(operador(loja), ticket.id);
      const antes = await dinheiroDoPedido(loja, aceito.orderId);

      expect(
        await linkPaymentNasTresPortas(orders, loja, aceito.orderId),
      ).toEqual({
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: 10_000,
        onlinePaid: null,
      });

      // Nada foi copiado para o pedido: a forma do painel continua vazia.
      const pedido = await prisma.order.findFirstOrThrow({
        where: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          id: aceito.orderId,
        },
        select: { paymentIntent: true, cashTenderedCents: true },
      });
      expect(pedido).toEqual({ paymentIntent: null, cashTenderedCents: null });

      // A leitura nao mexe em dinheiro: conta, pagamentos, caixa e cobrancas
      // iguais antes e depois das tres leituras.
      expect(await dinheiroDoPedido(loja, aceito.orderId)).toEqual(antes);
      expect(antes.bill).toMatchObject({ totalCents: 6490, paidCents: 0 });
      expect(antes.pagamentos).toBe(0);
    },
  );

  ti(
    'opcao LIGADA: o Pix retido nao aparece; pago e liberado, chega na fila e no pedido com onlinePaid true',
    async () => {
      const loja = await seed(prisma, { pagamentoAntes: true });
      tenantIds.add(loja.tenantId);
      const ticket = await seedTicket(prisma, loja, {
        intent: PublicOrderPaymentIntent.PIX_ONLINE,
        retido: true,
        cobranca: 'PENDING',
      });
      const { inbox, orders } = montar(prisma, config);

      // Retido: fora da fila, com ou sem Pix pendente.
      expect(
        (await inbox.list(operador(loja))).map((item) => item.id),
      ).not.toContain(ticket.id);

      // O provedor confirma, e a liberacao poe o ticket na fila.
      await pagarCobrancaDoTicket(prisma, loja, ticket.id);
      await inbox.releaseAfterPayment({
        tenantId: loja.tenantId,
        branchId: loja.branchId,
        ticketId: ticket.id,
      });
      const fila = await inbox.list(operador(loja));
      expect(fila.find((item) => item.id === ticket.id)?.onlinePaid).toBe(true);

      // O aceite migra a cobranca paga para a conta do pedido: o pago vem de
      // la, e nao mais do ticket.
      const aceito = await inbox.accept(operador(loja), ticket.id);
      const { bill, cobrancas } = await dinheiroDoPedido(loja, aceito.orderId);
      expect(cobrancas).toMatchObject([{ status: 'PAID', billId: bill.id }]);
      expect(
        await linkPaymentNasTresPortas(orders, loja, aceito.orderId),
      ).toEqual({
        paymentIntent: 'PIX_ONLINE',
        cashTenderedCents: null,
        onlinePaid: true,
      });
    },
  );

  ti(
    'opcao DESLIGADA: Pix pendente aparece com onlinePaid false, segue false no pedido aceito e vira true quando o Pix cai',
    async () => {
      const loja = await seed(prisma, { pagamentoAntes: false });
      tenantIds.add(loja.tenantId);
      const ticket = await seedTicket(prisma, loja, {
        intent: PublicOrderPaymentIntent.PIX_ONLINE,
        cobranca: 'PENDING',
      });
      const { inbox, orders } = montar(prisma, config);

      const fila = await inbox.list(operador(loja));
      expect(fila.find((item) => item.id === ticket.id)?.onlinePaid).toBe(
        false,
      );

      // O aceite de Pix pendente e permitido de proposito; a cobranca fica no
      // ticket e a conta nasce em aberto.
      const aceito = await inbox.accept(operador(loja), ticket.id);
      expect(
        await linkPaymentNasTresPortas(orders, loja, aceito.orderId),
      ).toEqual({
        paymentIntent: 'PIX_ONLINE',
        cashTenderedCents: null,
        onlinePaid: false,
      });

      // O cliente paga depois do aceite: a cobranca, ainda no ticket, vira
      // PAID — e o pedido e o historico da fila passam a dizer pago.
      await pagarCobrancaDoTicket(prisma, loja, ticket.id);
      const depois = await linkPaymentNasTresPortas(
        orders,
        loja,
        aceito.orderId,
      );
      expect(depois?.onlinePaid).toBe(true);
      const historico = await inbox.list(
        operador(loja),
        PublicOrderTicketStatus.ACCEPTED,
      );
      expect(historico.find((item) => item.id === ticket.id)?.onlinePaid).toBe(
        true,
      );
      expect(JSON.stringify(historico)).not.toContain('orderId');
    },
  );

  ti(
    'pedido de outra origem: linkPayment null e a forma do painel intacta',
    async () => {
      const loja = await seed(prisma, { pagamentoAntes: true });
      tenantIds.add(loja.tenantId);
      const balcao = await pedidoDoPainel(prisma, loja);
      const { orders } = montar(prisma, config);

      const pagina = await orders.findAll(operador(loja), new OrderQueryDto());
      const linha = pagina.data.find((row) => row.id === balcao.id);
      expect(linha?.linkPayment).toBeNull();
      expect(linha?.paymentIntent).toBe('CASH_ON_DELIVERY');
      expect(linha?.cashTenderedCents).toBe(5_000);
      expect(
        (await orders.findOne(operador(loja), balcao.id)).linkPayment,
      ).toBeNull();
    },
  );

  /*
   * AS EXCLUSOES QUE PROTEGEM O DINHEIRO, CONTRA O BANCO. O MESMO pedido de
   * Pix aceito sem pagamento recebe, um por vez, uma cobranca que difere da
   * cobranca que PROVA pago em UM atributo — e cada uma tem de deixar
   * `onlinePaid` falso. O controle (a cobranca que prova) vem antes, para o
   * falso de cada caso ser do atributo, e nao da massa.
   */
  ti(
    'cada cobranca que nao prova dinheiro deixa onlinePaid false; cartao online liquidado diz true',
    async () => {
      const loja = await seed(prisma, { pagamentoAntes: false });
      tenantIds.add(loja.tenantId);
      const { inbox, orders } = montar(prisma, config);
      const scope = { tenantId: loja.tenantId, branchId: loja.branchId };
      const pix = await seedTicket(prisma, loja, {
        intent: PublicOrderPaymentIntent.PIX_ONLINE,
      });
      const aceito = await inbox.accept(operador(loja), pix.id);
      const { bill } = await dinheiroDoPedido(loja, aceito.orderId);
      const onlinePaid = async () => {
        const link = await linkPaymentNasTresPortas(
          orders,
          loja,
          aceito.orderId,
        );
        return link?.onlinePaid;
      };
      /** Cobranca na conta do pedido: por padrao, a que PROVA pago. */
      const naConta = (
        diferenca: {
          status?: 'PAID' | 'SETTLED' | 'DISPUTED' | 'CHARGED_BACK';
          rail?: PaymentChargeRail;
          amountCents?: number;
          settleError?: string;
        } = {},
      ) => {
        return prisma.paymentCharge.create({
          data: {
            tenantId: loja.tenantId,
            branchId: loja.branchId,
            billId: bill.id,
            provider: 'mercadopago',
            rail: diferenca.rail ?? PaymentChargeRail.PIX,
            amountCents: diferenca.amountCents ?? TOTAL,
            status: diferenca.status ?? 'PAID',
            paidAt: new Date(),
            settleError: diferenca.settleError ?? null,
            createdBy: 'pagamento-do-link',
          },
          select: { id: true },
        });
      };
      const limpar = async () => {
        await prisma.refundIntent.deleteMany({ where: scope });
        await prisma.paymentCharge.deleteMany({ where: scope });
      };

      // Controle: sem cobranca, falso; com a cobranca que prova, verdadeiro.
      expect(await onlinePaid()).toBe(false);
      await naConta();
      expect(await onlinePaid()).toBe(true);
      await limpar();

      // (a) Devolucao pedida sobre a cobranca migrada.
      const devolvida = await naConta();
      await prisma.refundIntent.create({
        data: {
          tenantId: loja.tenantId,
          branchId: loja.branchId,
          billId: bill.id,
          paymentChargeId: devolvida.id,
          commandId: randomUUID(),
          reason: 'devolucao pedida (fixture)',
          amountCents: TOTAL,
          provider: 'mercadopago',
          createdBy: 'pagamento-do-link',
        },
      });
      expect(await onlinePaid()).toBe(false);
      await limpar();

      // (b) e (c) Dinheiro contestado e dinheiro que saiu por forca.
      for (const status of ['DISPUTED', 'CHARGED_BACK'] as const) {
        await naConta({ status });
        expect(await onlinePaid()).toBe(false);
        await limpar();
      }

      // (d) Outra filial do mesmo tenant: o banco nem deixa a cobranca dela
      // apontar para a conta ou o ticket desta (chave estrangeira composta
      // com a filial). O escopo por filial do `where` e a segunda trava.
      const outra = await prisma.branch.create({
        data: {
          tenantId: loja.tenantId,
          name: 'Outra',
          slug: `outra-${randomUUID()}`,
        },
        select: { id: true },
      });
      for (const alvo of [
        { billId: bill.id },
        { publicOrderTicketId: pix.id },
      ]) {
        await expect(
          prisma.paymentCharge.create({
            data: {
              tenantId: loja.tenantId,
              branchId: outra.id,
              ...alvo,
              provider: 'mercadopago',
              amountCents: TOTAL,
              status: 'PAID',
              paidAt: new Date(),
              createdBy: 'pagamento-do-link',
            },
          }),
        ).rejects.toThrow();
      }
      expect(await onlinePaid()).toBe(false);

      // (e) Valor parcial (um Pix do painel por parte da conta).
      await naConta({ amountCents: 2_000 });
      expect(await onlinePaid()).toBe(false);
      await limpar();

      // (f) Trilho errado: cartao pago para uma intencao de Pix.
      await naConta({ rail: PaymentChargeRail.CARD });
      expect(await onlinePaid()).toBe(false);
      await limpar();

      // (g) Estorno antigo, de antes do RefundIntent: a linha segue SETTLED
      // (ou PAID) com o marcador em `settleError` e o dinheiro ja devolvido
      // ou a meio caminho.
      for (const settleError of [
        'REFUND_UNSETTLED:6490:reembolso-antigo',
        'REFUND_ATTEMPT:6490',
      ]) {
        await naConta({ status: 'SETTLED', settleError });
        expect(await onlinePaid()).toBe(false);
        await limpar();
      }
      // E um `settleError` que nao e de estorno nao tira o pago.
      await naConta({ status: 'SETTLED', settleError: 'SETTLE_BLOCKED:caixa' });
      expect(await onlinePaid()).toBe(true);
      await limpar();

      // O positivo do outro trilho: cartao online pago, migrado no aceite e
      // depois liquidado no razao (SETTLED).
      const cartao = await seedTicket(prisma, loja, {
        intent: PublicOrderPaymentIntent.CARD_ONLINE,
        cobranca: 'PAID',
        trilho: PaymentChargeRail.CARD,
      });
      const cartaoAceito = await inbox.accept(operador(loja), cartao.id);
      const contaDoCartao = await dinheiroDoPedido(loja, cartaoAceito.orderId);
      const liquidadas = await prisma.paymentCharge.updateMany({
        where: { ...scope, billId: contaDoCartao.bill.id, status: 'PAID' },
        data: { status: 'SETTLED', settledAt: new Date() },
      });
      expect(liquidadas.count).toBe(1);
      expect(
        await linkPaymentNasTresPortas(orders, loja, cartaoAceito.orderId),
      ).toEqual({
        paymentIntent: 'CARD_ONLINE',
        cashTenderedCents: null,
        onlinePaid: true,
      });
    },
  );

  ti(
    'numero fixo de consultas: a pagina cheia tem a conta exata, e a menor nunca custa mais',
    async () => {
      const loja = await seed(prisma, { pagamentoAntes: true });
      tenantIds.add(loja.tenantId);
      const { inbox } = montar(prisma, config);
      const tickets = [
        await seedTicket(prisma, loja, {
          intent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          tenderedCents: 10_000,
        }),
        await seedTicket(prisma, loja, {
          intent: PublicOrderPaymentIntent.PIX_ONLINE,
          cobranca: 'PAID',
        }),
        await seedTicket(prisma, loja, {
          intent: PublicOrderPaymentIntent.PIX_ONLINE,
          cobranca: 'PAID',
        }),
        await seedTicket(prisma, loja, {
          intent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
        }),
      ];
      for (const ticket of tickets) {
        await inbox.accept(operador(loja), ticket.id);
      }
      await pedidoDoPainel(prisma, loja);

      const calls: string[] = [];
      const watched = new Set([
        'order',
        'publicOrderTicket',
        'paymentCharge',
        'bill',
      ]);
      const counting = new Proxy(prisma, {
        get(target, prop) {
          const value = Reflect.get(target, prop, target) as unknown;
          if (typeof prop === 'string' && watched.has(prop)) {
            return new Proxy(value as object, {
              get(delegate, op) {
                const fn = Reflect.get(delegate, op, delegate) as unknown;
                return typeof fn === 'function'
                  ? (...args: unknown[]) => {
                      calls.push(`${prop}.${String(op)}`);
                      return (fn as (...a: unknown[]) => unknown).apply(
                        delegate,
                        args,
                      );
                    }
                  : fn;
              },
            });
          }
          return typeof value === 'function'
            ? (value as (...a: unknown[]) => unknown).bind(target)
            : value;
        },
      });
      const watchedOrders = new OrdersService(
        counting,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const tally = () =>
        calls.reduce<Record<string, number>>((acc, call) => {
          acc[call] = (acc[call] ?? 0) + 1;
          return acc;
        }, {});
      const run = async (limit: number) => {
        calls.length = 0;
        const query = Object.assign(new OrderQueryDto(), { page: 1, limit });
        const result = await watchedOrders.findAll(operador(loja), query);
        return { rows: result.data.length, tally: tally() };
      };

      // A pagina inteira: 4 pedidos do link (2 com Pix online) e 1 do painel.
      const full = await run(50);
      expect(full.rows).toBe(5);
      expect(full.tally).toEqual({
        'order.findMany': 1,
        'order.count': 1,
        'publicOrderTicket.findMany': 1,
        'paymentCharge.findMany': 1,
      });
      for (const limit of [1, 2, 3]) {
        const small = await run(limit);
        for (const [call, count] of Object.entries(small.tally)) {
          expect(count).toBeLessThanOrEqual(full.tally[call] ?? 0);
        }
      }

      // A fila do link: uma leitura de cobranca para a pagina, nenhuma de
      // conta na fila de agora, quantos tickets online houver.
      for (let novo = 0; novo < 3; novo += 1) {
        await seedTicket(prisma, loja, {
          intent: PublicOrderPaymentIntent.PIX_ONLINE,
          cobranca: 'PAID',
        });
      }
      const { inbox: watchedInbox } = montar(counting, config);
      calls.length = 0;
      const fila = await watchedInbox.list(operador(loja));
      expect(fila.filter((item) => item.onlinePaid === true)).toHaveLength(3);
      expect(tally()).toEqual({
        'publicOrderTicket.findMany': 1,
        'paymentCharge.findMany': 1,
      });
    },
  );
});

type Loja = { tenantId: string; branchId: string; produtoId: string };

const TOTAL = 6490;

const operador = (loja: Loja): JwtPayload => ({
  sub: randomUUID(),
  tenantId: loja.tenantId,
  branchId: loja.branchId,
  email: 'gerente@loja.tld',
});

function montar(prisma: PrismaService, config: ConfigService) {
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
  // A liquidacao depois do commit fica de fora: ela le o provedor, e esta
  // prova e sobre o que a tela le, nao sobre o razao.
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
  );
  const orders = new OrdersService(
    prisma,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { inbox, orders };
}

async function seed(
  prisma: PrismaService,
  options: { pagamentoAntes: boolean },
): Promise<Loja> {
  const scope = new TenantContextService().current()?.scope;
  if (scope?.kind !== 'tenant')
    throw new Error('TenantScope de fixture ausente');
  const tenantId = scope.tenantId;
  const branchId = randomUUID();
  const categoryId = randomUUID();
  const kitchenStationId = randomUUID();
  const produtoId = randomUUID();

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
      latitude: -23.5505,
      longitude: -46.6333,
    },
  });
  await prisma.branchSettings.create({
    data: {
      tenantId,
      branchId,
      publicOrderAcceptsPickup: true,
      publicOrderAcceptsDelivery: true,
      publicOrderPaymentFirst: options.pagamentoAntes,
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
      id: produtoId,
      tenantId,
      branchId,
      categoryId,
      kitchenStationId,
      name: 'Pizza',
      priceCents: TOTAL,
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

  return { tenantId, branchId, produtoId };
}

/**
 * O ticket de retirada como `PublicOrderService.create` o grava: uma pizza de
 * R$ 64,90, a forma escolhida, o "paga com" e o troco congelado no dinheiro
 * (a restricao `money01` exige `troco = paga com - total`), e a cobranca do
 * link no ticket com o total EXATO. `retido` e a filial que exige pagar antes:
 * `releasedToStoreAt` nulo ate a liquidacao.
 */
async function seedTicket(
  prisma: PrismaService,
  loja: Loja,
  options: {
    intent: PublicOrderPaymentIntent;
    tenderedCents?: number;
    retido?: boolean;
    cobranca?: 'PENDING' | 'PAID';
    trilho?: PaymentChargeRail;
  },
) {
  const ticket = await prisma.publicOrderTicket.create({
    data: {
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      clientRequestId: randomUUID(),
      trackingTokenHash: randomUUID(),
      channel: OrderChannel.TAKEAWAY,
      customerName: 'Cliente',
      customerPhone: '11988887777',
      paymentIntent: options.intent,
      cashTenderedCents: options.tenderedCents ?? null,
      cashChangeCents:
        options.tenderedCents === undefined
          ? null
          : options.tenderedCents - TOTAL,
      ...(options.retido ? { releasedToStoreAt: null } : {}),
      itemsSnapshot: [
        {
          productId: loja.produtoId,
          name: 'Pizza',
          quantity: 1,
          unitPriceCents: TOTAL,
          note: null,
          modifiers: [],
        },
      ],
      subtotalCents: TOTAL,
      deliveryFeeCents: 0,
      discountCents: 0,
      totalCents: TOTAL,
      menuEtag: 'etag-de-teste',
      expiresAt: new Date(Date.now() + 6 * 3_600_000),
      sourceIpHash: randomUUID(),
    },
    select: { id: true },
  });
  if (options.cobranca) {
    await prisma.paymentCharge.create({
      data: {
        tenantId: loja.tenantId,
        branchId: loja.branchId,
        publicOrderTicketId: ticket.id,
        provider: 'mercadopago',
        rail: options.trilho ?? PaymentChargeRail.PIX,
        amountCents: TOTAL,
        status: options.cobranca,
        ...(options.cobranca === 'PAID' ? { paidAt: new Date() } : {}),
        createdBy: 'pagamento-do-link',
      },
    });
  }
  return ticket;
}

/** O que o webhook do provedor grava quando o Pix do ticket e pago. */
async function pagarCobrancaDoTicket(
  prisma: PrismaService,
  loja: Loja,
  ticketId: string,
) {
  const pagas = await prisma.paymentCharge.updateMany({
    where: {
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      publicOrderTicketId: ticketId,
      status: 'PENDING',
    },
    data: { status: 'PAID', paidAt: new Date() },
  });
  expect(pagas.count).toBe(1);
}

/** Pedido de balcao feito no painel, com a forma do painel (dinheiro). */
async function pedidoDoPainel(prisma: PrismaService, loja: Loja) {
  return prisma.order.create({
    data: {
      tenantId: loja.tenantId,
      branchId: loja.branchId,
      origin: OrderOrigin.INTERNAL,
      channel: OrderChannel.TAKEAWAY,
      status: OrderStatus.SENT,
      createdBy: 'pagamento-do-link',
      customerName: 'Balcao',
      subtotalCents: 4_000,
      totalCents: 4_000,
      paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      cashTenderedCents: 5_000,
    },
    select: { id: true },
  });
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
      // Pix online LIGADO: e o que deixa o aceite levar o Pix pendente da
      // filial que nao exige pagar antes (desligado, so o pago atravessa).
      if (key === 'PUBLIC_PIX_ONLINE') return 'true';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
