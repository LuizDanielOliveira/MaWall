import { createHash, randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  OrderChannel,
  PublicOrderTicketStatus,
  UnitOfMeasure,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { MetricsService } from '../observability/metrics.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { PagSeguroClient } from '../payments/pagseguro.client';
import { PaymentChargesService } from '../payments/payment-charges.service';
import { TenantContextService } from '../database/tenant-context.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { DirectOrderService } from '../orders/direct-order.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { PublicOrderInboxService } from './public-order-inbox.service';

jest.setTimeout(60_000);

/**
 * O ACEITE DO TICKET PUBLICO E UMA CONQUISTA, NAO UM CARIMBO.
 *
 * O ticket e a unica linha que a superficie anonima escreve; o aceite do
 * operador e o que transforma essa intencao em Order, comanda na cozinha,
 * conta no caixa e baixa de estoque. Enquanto o CAS do ticket (`updateMany`
 * condicional no status) acontecer DEPOIS da materializacao, dois operadores
 * clicando no mesmo pedido produzem DOIS agregados: um deles fica orfao — comida
 * sendo preparada, conta aberta em PAYMENT_REQUESTED e estoque baixado — sem
 * nenhum ticket apontando para ele. Ninguem descobre ate o fechamento do caixa.
 *
 * O invariante que estes testes prendem: NENHUM efeito PERSISTIDO sem vencer o
 * CAS. O perdedor de accept/accept e de accept/reject nao deixa linha nenhuma no
 * banco e nao emite evento nenhum.
 *
 * A palavra "persistido" e deliberada. O CAS mora na ULTIMA fase da transacao de
 * `DirectOrderService.create`, nao na primeira: o perdedor materializa tudo e so
 * entao descobre que perdeu. Quem garante o invariante e a ATOMICIDADE — o
 * `throw` reverte pedido, comanda, conta, estoque e eventos no mesmo rollback, e
 * o realtime so dispara depois do commit, que nunca acontece. Estes testes
 * verificam o estado FINAL do banco, que e o que importa para o invariante;
 * eles nao afirmam que o perdedor deixou de executar trabalho.
 *
 * Duas instancias de PrismaService = dois pools = duas conexoes Postgres. A
 * corrida e encenada por uma barreira deterministica (nao por sorteio de
 * agendamento): o lado A congela DEPOIS de ler o ticket e ANTES de materializar,
 * o lado B roda inteiro nesse intervalo, e so entao A e liberado.
 */
describe('aceite do ticket publico sob corrida', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let tenantContext: TenantContextService;
  let config: ConfigService;
  let realtime: RealtimeMock;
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
    prismaA = new PrismaService(config, tenantContext);
    prismaB = new PrismaService(config, tenantContext);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(() => {
    realtime = createRealtimeMock();
  });

  afterEach(async () => {
    if (tenantIds.size === 0) return;
    for (const tenantId of tenantIds) {
      await tenantContext.runWithTenant(tenantId, async () => {
        const scope = { tenantId };
        // O event store e o outbox seguram o tenant por `onDelete: Restrict`, e
        // `StockMovement.ingredient` tambem e Restrict: a ordem abaixo e obrigatoria,
        // senao o tenant vaza para o teste seguinte.
        await prismaB.outboxEvent.deleteMany({ where: scope });
        await prismaB.eventStoreEntry.deleteMany({ where: scope });
        await prismaB.auditLog.deleteMany({ where: scope });
        await prismaB.stockMovement.deleteMany({ where: scope });
        await prismaB.order.deleteMany({ where: scope });
        await prismaB.recipeItem.deleteMany({ where: scope });
        await prismaB.recipe.deleteMany({ where: scope });
        await prismaB.product.deleteMany({ where: scope });
        await prismaB.operationalAlert.deleteMany({ where: scope });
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
    'accept x accept: o perdedor nao materializa NADA nem notifica a cozinha',
    async () => {
      const store = await seedTicket(prismaB);
      tenantIds.add(store.tenantId);

      const gate = createGate();
      const inboxA = buildInbox(prismaA, realtime, config, gate);
      const inboxB = buildInbox(prismaB, realtime, config);
      const operatorA = operator(store, 'gerente.a@loja.tld');
      const operatorB = operator(store, 'gerente.b@loja.tld');

      // A ja leu o ticket como PENDING_REVIEW e esta parado na porta da
      // materializacao — exatamente o intervalo que o codigo atual deixa aberto.
      const sideA = swallow(
        tenantContext.runWithTenant(store.tenantId, () =>
          inboxA.accept(operatorA, store.ticketId),
        ),
      );
      await gate.hit;

      // B roda inteiro nesse intervalo: aceita, materializa e VENCE o ticket.
      const sideB = await tenantContext.runWithTenant(store.tenantId, () =>
        inboxB.accept(operatorB, store.ticketId),
      );

      gate.release();
      const resultA = await sideA;

      // 1. O perdedor recebe conflito.
      expect(resultA.failure).toBeInstanceOf(ConflictException);
      expect((resultA.failure as ConflictException).getStatus()).toBe(409);

      // 2. E, sobretudo, o perdedor nao deixa rastro. Este e o coracao do teste:
      //    um segundo Order/Bill/KitchenTicket aqui e comida saindo da cozinha
      //    para um pedido que ticket nenhum reconhece.
      const scope = { tenantId: store.tenantId, branchId: store.branchId };
      expect({
        pedidos: await prismaB.order.count({ where: scope }),
        itens: await prismaB.orderItem.count({ where: scope }),
        comandas: await prismaB.kitchenTicket.count({ where: scope }),
        contas: await prismaB.bill.count({ where: scope }),
        movimentos: await prismaB.stockMovement.count({ where: scope }),
      }).toEqual({
        pedidos: 1,
        itens: 1,
        comandas: 1,
        contas: 1,
        movimentos: 1,
      });

      // 3. Estoque baixado UMA vez. Duas baixas fazem o inventario mentir em
      //    silencio ate a contagem fisica do mes seguinte.
      const ingredient = await prismaB.ingredient.findUniqueOrThrow({
        where: { id: store.ingredientId },
        select: { currentStock: true },
      });
      expect(Number(ingredient.currentStock)).toBe(8);

      // 4. O ticket aponta para o pedido do VENCEDOR, e o token de acompanhamento
      //    do cliente continua o mesmo — o link que ele guardou nao pode morrer
      //    porque dois gerentes clicaram junto.
      const ticket = await prismaB.publicOrderTicket.findUniqueOrThrow({
        where: { id: store.ticketId },
        select: {
          status: true,
          orderId: true,
          reviewedBy: true,
          rejectReason: true,
          trackingTokenHash: true,
        },
      });
      expect(ticket).toEqual({
        status: PublicOrderTicketStatus.ACCEPTED,
        orderId: sideB.orderId,
        reviewedBy: operatorB.sub,
        rejectReason: null,
        trackingTokenHash: store.trackingTokenHash,
      });

      // 5. Nem notificacao. O KDS pos-commit e irreversivel: uma comanda anunciada
      //    para um pedido que nao existe mais e um cozinheiro trabalhando de graca.
      expect({
        cozinha: realtime.emitToKitchen.mock.calls.length,
        pedidoEnviado: branchEmissions(realtime, 'order.sent'),
        aceite: branchEmissions(realtime, 'public_order.accepted'),
      }).toEqual({ cozinha: 1, pedidoEnviado: 1, aceite: 1 });
    },
  );

  ti(
    'accept x reject: recusar durante o aceite nao deixa comida na cozinha',
    async () => {
      const store = await seedTicket(prismaB);
      tenantIds.add(store.tenantId);

      const gate = createGate();
      const inboxA = buildInbox(prismaA, realtime, config, gate);
      const inboxB = buildInbox(prismaB, realtime, config);
      const operatorA = operator(store, 'gerente.a@loja.tld');
      const operatorB = operator(store, 'gerente.b@loja.tld');

      const sideA = swallow(
        tenantContext.runWithTenant(store.tenantId, () =>
          inboxA.accept(operatorA, store.ticketId),
        ),
      );
      await gate.hit;

      // A recusa vence a corrida: o cliente ja viu REJECTED no acompanhamento.
      await tenantContext.runWithTenant(store.tenantId, () =>
        inboxB.reject(operatorB, store.ticketId, 'Fora da area de entrega'),
      );

      gate.release();
      const resultA = await sideA;

      expect(resultA.failure).toBeInstanceOf(ConflictException);
      expect((resultA.failure as ConflictException).getStatus()).toBe(409);

      // Pedido recusado nao pode virar comida. Se algum destes contadores subir,
      // a cozinha esta preparando um pedido que o cliente ja sabe que foi negado.
      const scope = { tenantId: store.tenantId, branchId: store.branchId };
      expect({
        pedidos: await prismaB.order.count({ where: scope }),
        comandas: await prismaB.kitchenTicket.count({ where: scope }),
        contas: await prismaB.bill.count({ where: scope }),
        movimentos: await prismaB.stockMovement.count({ where: scope }),
      }).toEqual({ pedidos: 0, comandas: 0, contas: 0, movimentos: 0 });

      const ingredient = await prismaB.ingredient.findUniqueOrThrow({
        where: { id: store.ingredientId },
        select: { currentStock: true },
      });
      expect(Number(ingredient.currentStock)).toBe(10);

      const ticket = await prismaB.publicOrderTicket.findUniqueOrThrow({
        where: { id: store.ticketId },
        select: { status: true, orderId: true, rejectReason: true },
      });
      expect(ticket).toEqual({
        status: PublicOrderTicketStatus.REJECTED,
        orderId: null,
        rejectReason: 'Fora da area de entrega',
      });

      expect({
        cozinha: realtime.emitToKitchen.mock.calls.length,
        pedidoEnviado: branchEmissions(realtime, 'order.sent'),
        aceite: branchEmissions(realtime, 'public_order.accepted'),
        recusa: branchEmissions(realtime, 'public_order.rejected'),
      }).toEqual({ cozinha: 0, pedidoEnviado: 0, aceite: 0, recusa: 1 });
    },
  );

  ti(
    'cancel x accept: se o cliente vence, nao nasce Order/KDS/conta/estoque e a trilha sai uma vez',
    async () => {
      const store = await seedTicket(prismaB);
      tenantIds.add(store.tenantId);

      const gate = createGate();
      const inboxA = buildInbox(prismaA, realtime, config, gate);
      const refundSettledCharge = jest.fn();
      const inboxB = buildInbox(prismaB, realtime, config, undefined, {
        charges: {
          refundSettledCharge,
          settleMigratedCharges: jest.fn(),
        } as never,
      });

      const sideA = swallow(
        tenantContext.runWithTenant(store.tenantId, () =>
          inboxA.accept(operator(store, 'gerente@loja.tld'), store.ticketId),
        ),
      );
      await gate.hit;

      await expect(
        tenantContext.runWithTenant(store.tenantId, () =>
          inboxB.cancelarPeloCliente(store, store.trackingTokenHash),
        ),
      ).resolves.toEqual({ status: 'CANCELADO' });

      gate.release();
      const resultA = await sideA;
      expect(resultA.failure).toBeInstanceOf(ConflictException);

      const scope = { tenantId: store.tenantId, branchId: store.branchId };
      expect({
        pedidos: await prismaB.order.count({ where: scope }),
        comandas: await prismaB.kitchenTicket.count({ where: scope }),
        contas: await prismaB.bill.count({ where: scope }),
        movimentos: await prismaB.stockMovement.count({ where: scope }),
      }).toEqual({ pedidos: 0, comandas: 0, contas: 0, movimentos: 0 });
      expect(
        Number(
          (
            await prismaB.ingredient.findUniqueOrThrow({
              where: { id: store.ingredientId },
              select: { currentStock: true },
            })
          ).currentStock,
        ),
      ).toBe(10);

      await expect(
        prismaB.publicOrderTicket.findUniqueOrThrow({
          where: { id: store.ticketId },
          select: { status: true, orderId: true },
        }),
      ).resolves.toEqual({
        status: PublicOrderTicketStatus.CANCELLED_BY_CUSTOMER,
        orderId: null,
      });

      expect({
        audit: await prismaB.auditLog.count({
          where: { ...scope, action: 'public_order.cancelled_by_customer' },
        }),
        eventos: await prismaB.eventStoreEntry.count({
          where: {
            ...scope,
            aggregateId: store.ticketId,
            eventType: 'public_order.cancelled_by_customer',
          },
        }),
        outbox: await prismaB.outboxEvent.count({
          where: {
            ...scope,
            aggregateId: store.ticketId,
            eventType: 'public_order.cancelled_by_customer',
          },
        }),
        realtime: branchEmissions(realtime, 'public_order.cancelled'),
        aceite: branchEmissions(realtime, 'public_order.accepted'),
        cozinha: realtime.emitToKitchen.mock.calls.length,
        estornos: refundSettledCharge.mock.calls.length,
      }).toEqual({
        audit: 1,
        eventos: 1,
        outbox: 1,
        realtime: 1,
        aceite: 0,
        cozinha: 0,
        estornos: 0,
      });

      // Retry pelo segundo pool: mesmo desfecho, nenhuma segunda trilha/notify.
      await expect(
        tenantContext.runWithTenant(store.tenantId, () =>
          inboxB.cancelarPeloCliente(store, store.trackingTokenHash),
        ),
      ).resolves.toEqual({ status: 'CANCELADO' });
      expect(
        await prismaB.eventStoreEntry.count({
          where: {
            ...scope,
            aggregateId: store.ticketId,
            eventType: 'public_order.cancelled_by_customer',
          },
        }),
      ).toBe(1);
      expect(branchEmissions(realtime, 'public_order.cancelled')).toBe(1);
    },
  );

  ti(
    'accept x cancel: se o aceite vence, cancelar devolve 409 sem estorno nem segunda trilha',
    async () => {
      const store = await seedTicket(prismaB);
      tenantIds.add(store.tenantId);
      const inboxA = buildInbox(prismaA, realtime, config);
      const refundSettledCharge = jest.fn();
      const inboxB = buildInbox(prismaB, realtime, config, undefined, {
        charges: {
          refundSettledCharge,
          settleMigratedCharges: jest.fn(),
        } as never,
      });

      await tenantContext.runWithTenant(store.tenantId, () =>
        inboxA.accept(operator(store, 'gerente@loja.tld'), store.ticketId),
      );
      await expect(
        tenantContext.runWithTenant(store.tenantId, () =>
          inboxB.cancelarPeloCliente(store, store.trackingTokenHash),
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      const scope = { tenantId: store.tenantId, branchId: store.branchId };
      expect({
        pedidos: await prismaB.order.count({ where: scope }),
        comandas: await prismaB.kitchenTicket.count({ where: scope }),
        contas: await prismaB.bill.count({ where: scope }),
        aceiteAudit: await prismaB.auditLog.count({
          where: { ...scope, action: 'public_order.accepted' },
        }),
        aceiteEvento: await prismaB.eventStoreEntry.count({
          where: {
            ...scope,
            aggregateId: store.ticketId,
            eventType: 'public_order.accepted',
          },
        }),
        cancelAudit: await prismaB.auditLog.count({
          where: { ...scope, action: 'public_order.cancelled_by_customer' },
        }),
        cancelOutbox: await prismaB.outboxEvent.count({
          where: {
            ...scope,
            aggregateId: store.ticketId,
            eventType: 'public_order.cancelled_by_customer',
          },
        }),
        cancelRealtime: branchEmissions(realtime, 'public_order.cancelled'),
        estornos: refundSettledCharge.mock.calls.length,
      }).toEqual({
        pedidos: 1,
        comandas: 1,
        contas: 1,
        aceiteAudit: 1,
        aceiteEvento: 1,
        cancelAudit: 0,
        cancelOutbox: 0,
        cancelRealtime: 0,
        estornos: 0,
      });
    },
  );

  ti('falha entre CAS e outbox reverte tambem ticket e auditoria', async () => {
    const store = await seedTicket(prismaB);
    tenantIds.add(store.tenantId);
    const inbox = buildInbox(prismaB, realtime, config, undefined, {
      events: {
        appendWithin: jest
          .fn()
          .mockRejectedValue(new Error('simulated-outbox-crash')),
      } as never,
    });

    await expect(
      tenantContext.runWithTenant(store.tenantId, () =>
        inbox.cancelarPeloCliente(store, store.trackingTokenHash),
      ),
    ).rejects.toThrow('simulated-outbox-crash');

    const scope = { tenantId: store.tenantId, branchId: store.branchId };
    await expect(
      prismaB.publicOrderTicket.findUniqueOrThrow({
        where: { id: store.ticketId },
        select: { status: true, reviewedAt: true },
      }),
    ).resolves.toEqual({
      status: PublicOrderTicketStatus.PENDING_REVIEW,
      reviewedAt: null,
    });
    expect({
      audit: await prismaB.auditLog.count({
        where: { ...scope, action: 'public_order.cancelled_by_customer' },
      }),
      eventos: await prismaB.eventStoreEntry.count({
        where: { ...scope, aggregateId: store.ticketId },
      }),
      outbox: await prismaB.outboxEvent.count({
        where: { ...scope, aggregateId: store.ticketId },
      }),
      realtime: branchEmissions(realtime, 'public_order.cancelled'),
    }).toEqual({ audit: 0, eventos: 0, outbox: 0, realtime: 0 });
  });

  ti('duas conexoes aceitando ao mesmo tempo produzem UM pedido', async () => {
    const store = await seedTicket(prismaB);
    tenantIds.add(store.tenantId);

    const inboxA = buildInbox(prismaA, realtime, config);
    const inboxB = buildInbox(prismaB, realtime, config);

    // Sem barreira: os dois lados largam juntos, em conexoes diferentes, e a
    // arbitragem fica com o Postgres. O contrato nao muda — um vence, o outro
    // recebe 409 e nao grava nada.
    const [sideA, sideB] = await Promise.allSettled([
      tenantContext.runWithTenant(store.tenantId, () =>
        inboxA.accept(operator(store, 'gerente.a@loja.tld'), store.ticketId),
      ),
      tenantContext.runWithTenant(store.tenantId, () =>
        inboxB.accept(operator(store, 'gerente.b@loja.tld'), store.ticketId),
      ),
    ]);

    const winners = [sideA, sideB].filter(
      (side) => side.status === 'fulfilled',
    );
    const losers = [sideA, sideB].filter((side) => side.status === 'rejected');
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0].reason).toBeInstanceOf(ConflictException);

    const scope = { tenantId: store.tenantId, branchId: store.branchId };
    expect({
      pedidos: await prismaB.order.count({ where: scope }),
      comandas: await prismaB.kitchenTicket.count({ where: scope }),
      contas: await prismaB.bill.count({ where: scope }),
    }).toEqual({ pedidos: 1, comandas: 1, contas: 1 });

    const ticket = await prismaB.publicOrderTicket.findUniqueOrThrow({
      where: { id: store.ticketId },
      select: { status: true, orderId: true },
    });
    expect(ticket).toEqual({
      status: PublicOrderTicketStatus.ACCEPTED,
      orderId: winners[0].value.orderId,
    });
  });

  /**
   * A contraprova do conserto: o claim nao pode ser "primeiro carimba, depois
   * cria". Se a materializacao falhar, o ticket tem que continuar ACEITAVEL —
   * senao um erro de cadastro consome o pedido do cliente para sempre, sem
   * pedido, sem recusa e sem motivo para mostrar a ele.
   */
  ti('materializacao que falha devolve o ticket para a fila', async () => {
    const store = await seedTicket(prismaB, { kitchenStation: false });
    tenantIds.add(store.tenantId);
    const inbox = buildInbox(prismaB, realtime, config);

    await expect(
      tenantContext.runWithTenant(store.tenantId, () =>
        inbox.accept(operator(store, 'gerente@loja.tld'), store.ticketId),
      ),
    ).rejects.toThrow('não tem nenhuma praça ativa');

    const ticket = await prismaB.publicOrderTicket.findUniqueOrThrow({
      where: { id: store.ticketId },
      select: { status: true, orderId: true, reviewedBy: true },
    });
    expect(ticket).toEqual({
      status: PublicOrderTicketStatus.PENDING_REVIEW,
      orderId: null,
      reviewedBy: null,
    });
    expect(
      await prismaB.order.count({
        where: { tenantId: store.tenantId, branchId: store.branchId },
      }),
    ).toBe(0);
  });

  ti(
    'reaceitar o mesmo ticket devolve 409 sem segundo conjunto de agregados',
    async () => {
      const store = await seedTicket(prismaB);
      tenantIds.add(store.tenantId);
      const inbox = buildInbox(prismaB, realtime, config);
      const user = operator(store, 'gerente@loja.tld');

      const first = await tenantContext.runWithTenant(store.tenantId, () =>
        inbox.accept(user, store.ticketId),
      );
      await expect(
        tenantContext.runWithTenant(store.tenantId, () =>
          inbox.accept(user, store.ticketId),
        ),
      ).rejects.toBeInstanceOf(ConflictException);

      const scope = { tenantId: store.tenantId, branchId: store.branchId };
      expect({
        pedidos: await prismaB.order.count({ where: scope }),
        contas: await prismaB.bill.count({ where: scope }),
        movimentos: await prismaB.stockMovement.count({ where: scope }),
      }).toEqual({ pedidos: 1, contas: 1, movimentos: 1 });

      const ticket = await prismaB.publicOrderTicket.findUniqueOrThrow({
        where: { id: store.ticketId },
        select: { orderId: true, trackingTokenHash: true },
      });
      expect(ticket).toEqual({
        orderId: first.orderId,
        trackingTokenHash: store.trackingTokenHash,
      });
    },
  );
});

type RealtimeMock = {
  emitToBranch: jest.Mock;
  emitToTenant: jest.Mock;
  emitToKitchen: jest.Mock;
  emitToBar: jest.Mock;
  emitToUser: jest.Mock;
};

function createRealtimeMock(): RealtimeMock {
  return {
    emitToBranch: jest.fn(),
    emitToTenant: jest.fn(),
    emitToKitchen: jest.fn(),
    emitToBar: jest.fn(),
    emitToUser: jest.fn(),
  };
}

/** `emitToBranch(tenantId, branchId, event, payload)` — o evento e o indice 2. */
function branchEmissions(realtime: RealtimeMock, event: string): number {
  return realtime.emitToBranch.mock.calls.filter(
    (call: unknown[]) => call[2] === event,
  ).length;
}

type Gate = {
  hit: Promise<void>;
  waitIfArmed(): Promise<void>;
  release(): void;
};

function createGate(): Gate {
  let armed = true;
  let resolveHit!: () => void;
  let resolveRelease!: () => void;
  const hit = new Promise<void>((resolve) => (resolveHit = resolve));
  const released = new Promise<void>((resolve) => (resolveRelease = resolve));
  return {
    hit,
    async waitIfArmed() {
      if (!armed) return;
      armed = false;
      resolveHit();
      await released;
    },
    release: () => resolveRelease(),
  };
}

/**
 * Congela o aceite entre a LEITURA do ticket e a MATERIALIZACAO.
 *
 * Proxy (e nao subclasse) para nao presumir nada sobre a forma interna do
 * `DirectOrderService`: o unico ponto de interesse e o instante em que `create`
 * e chamado — depois de o operador ter lido o ticket como PENDING_REVIEW.
 */
function gatedDirectOrders(
  directOrders: DirectOrderService,
  gate: Gate,
): DirectOrderService {
  return new Proxy(directOrders, {
    get(target, property, receiver) {
      if (property !== 'create') {
        return Reflect.get(target, property, receiver) as unknown;
      }
      const create = Reflect.get(target, property, target) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      return async (...args: unknown[]) => {
        await gate.waitIfArmed();
        return create.apply(target, args);
      };
    },
  });
}

/**
 * A caixa de entrada montada com os servicos REAIS de materializacao. Um
 * `DirectOrderService` dublê nao provaria nada: o que esta em jogo e onde o
 * claim cai em relacao a transacao que cria Order, comanda, conta e estoque.
 */
function buildInbox(
  prisma: PrismaService,
  realtime: RealtimeMock,
  config: ConfigService,
  gate?: Gate,
  overrides: {
    charges?: PaymentChargesService;
    events?: DomainEventsService;
  } = {},
): PublicOrderInboxService {
  const emitter = realtime as unknown as RealtimeService;
  const audit = new AuditLogService(prisma);
  const settings = new SettingsService(prisma, audit, emitter);
  const stock = new StockService(prisma, audit, emitter, settings);
  const events = overrides.events ?? new DomainEventsService(prisma, config);
  const directOrders = new DirectOrderService(
    prisma,
    stock,
    settings,
    events,
    emitter,
    audit,
  );
  return new PublicOrderInboxService(
    prisma,
    gate ? gatedDirectOrders(directOrders, gate) : directOrders,
    emitter,
    audit,
    // COBRANCA E SINAIS SAO OBRIGATORIOS, e o compilador nao avisa aqui.
    //
    // `ts-jest` roda em `isolatedModules`: transpila sem checar tipo, entao um
    // argumento faltando nao vira erro de compilacao — vira `undefined` e
    // explode em runtime, dentro da transacao, com uma mensagem que aponta para
    // o servico e nao para este arquivo. Ja custou tres investigacoes.
    //
    // Sao os objetos de PRODUCAO de proposito: um duble com `jest.fn()` faria
    // esta corrida passar por um caminho mais curto que o real, e o que esta
    // suite prova e exatamente o comportamento sob concorrencia.
    overrides.charges ??
      new PaymentChargesService(
        prisma,
        new PagSeguroClient(config),
        new BillsService(
          prisma,
          audit,
          emitter,
          settings,
          stock,
          new CashWalletService(prisma, audit, emitter),
          events,
        ),
      ),
    new PublicStorefrontSignalsService(new MetricsService()),
    // O roteirizador da promessa congelada (§A3/F5). Duble determinstico: esta
    // suite prova CONCORRENCIA no aceite, e uma chamada de rede aqui tornaria
    // o resultado dependente da Mapbox estar de pe. `straight` faz o medidor
    // devolver `etaMinutes: null`, entao a promessa nasce so com o preparo — o
    // que esta suite nao mede, mas continua exercitando o caminho.
    {
      route: () =>
        Promise.resolve({
          geometry: [],
          durationSec: 0,
          distanceMeters: 0,
          source: 'straight',
          liveTraffic: false,
        }),
    } as never,
    events,
    config,
  );
}

type Settled<T> = { value?: T; failure?: unknown };

async function swallow<T>(promise: Promise<T>): Promise<Settled<T>> {
  try {
    return { value: await promise };
  } catch (failure) {
    return { failure };
  }
}

function operator(
  store: { tenantId: string; branchId: string },
  email: string,
): JwtPayload {
  return {
    sub: randomUUID(),
    tenantId: store.tenantId,
    branchId: store.branchId,
    email,
  };
}

async function seedTicket(
  prisma: PrismaService,
  options: { kitchenStation?: boolean } = {},
) {
  const scope = new TenantContextService().current()?.scope;
  if (scope?.kind !== 'tenant')
    throw new Error('TenantScope de fixture ausente');
  const tenantId = scope.tenantId;
  const branchId = randomUUID();
  const productId = randomUUID();
  const categoryId = randomUUID();
  const kitchenStationId = randomUUID();
  const ingredientId = randomUUID();
  const recipeId = randomUUID();
  const withStation = options.kitchenStation !== false;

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
      // O consumo no envio e o unico timing que a venda direta com praca de
      // producao dispara — sem isto o estoque nao se mexeria e a prova de
      // "baixou duas vezes" ficaria muda.
      stockConsumptionTiming: 'ON_ORDER_SENT',
    },
  });
  await prisma.category.create({
    data: { id: categoryId, tenantId, branchId, name: 'Principais' },
  });
  if (withStation) {
    await prisma.kitchenStation.create({
      data: { id: kitchenStationId, tenantId, branchId, name: 'Cozinha' },
    });
  }
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      categoryId,
      kitchenStationId: withStation ? kitchenStationId : null,
      name: 'Hamburguer',
      priceCents: 2_290,
    },
  });
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: 'Pao',
      unit: UnitOfMeasure.UNIT,
      currentStock: 10,
    },
  });
  await prisma.recipe.create({
    data: { id: recipeId, tenantId, branchId, productId },
  });
  await prisma.recipeItem.create({
    data: { tenantId, branchId, recipeId, ingredientId, quantity: 1 },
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

  const trackingTokenHash = createHash('sha256')
    .update(randomUUID())
    .digest('base64url');
  const ticket = await prisma.publicOrderTicket.create({
    data: {
      tenantId,
      branchId,
      clientRequestId: randomUUID(),
      trackingTokenHash,
      status: PublicOrderTicketStatus.PENDING_REVIEW,
      channel: OrderChannel.TAKEAWAY,
      customerName: 'Maria',
      customerPhone: '11987654321',
      paymentIntent: 'CASH_ON_DELIVERY',
      itemsSnapshot: [
        {
          productId,
          name: 'Hamburguer',
          quantity: 2,
          unitPriceCents: 2_290,
          note: null,
          modifiers: [],
        },
      ],
      subtotalCents: 4_580,
      totalCents: 4_580,
      menuEtag: 'etag-de-teste',
      expiresAt: new Date(Date.now() + 6 * 3_600_000),
      sourceIpHash: createHash('sha256').update('203.0.113.10').digest('hex'),
    },
    select: { id: true },
  });

  return {
    tenantId,
    branchId,
    productId,
    ingredientId,
    ticketId: ticket.id,
    trackingTokenHash,
  };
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
