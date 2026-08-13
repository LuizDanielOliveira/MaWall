import { randomUUID } from 'node:crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PaymentMethod, Prisma } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import type { CompleteDeliveryDto } from './delivery.dto';
import { DeliveryService } from './delivery.service';

jest.setTimeout(30_000);

const TOTAL_CENTS = 4_000;

/**
 * BAIXA NA PORTA — o dinheiro da entrega entra UMA vez.
 *
 * A conta nao denuncia a duplicata: o fechamento escreve `paidCents` por valor
 * ABSOLUTO, entao dois recebimentos de R$ 40 deixam a conta com R$ 40 pagos e
 * o razao do caixa com R$ 80. A diferenca so aparece na conferencia do caixa,
 * com o nome de "quebra". Por isso o assert que importa aqui e a CONTAGEM de
 * ExternalPaymentRecord, nao o estado da conta.
 *
 * Duas conexoes reais: mock de Prisma nunca reproduz a corrida, porque a
 * corrida acontece entre dois snapshots do Postgres.
 */
describe('DeliveryService settlement concurrency', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let prismaControl: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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
    const config = configService(databaseUrl);
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([
      prismaA.onModuleInit(),
      prismaB.onModuleInit(),
      prismaControl.onModuleInit(),
    ]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Delivery settlement tenant',
        slug: `delivery-settlement-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // O razao financeiro nao e destrutivel por efeito colateral: recebimento
      // -> conta, recebimento -> chave e caixa -> filial sao RESTRICT. A limpeza
      // desce a arvore na mao; contar com o cascade do tenant quebra na FK.
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.cashRegister.deleteMany({ where: { tenantId } });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti(
    'duas baixas concorrentes gravam UM recebimento e o perdedor conflita',
    async () => {
      const fixture = await seedDispatchedDelivery(prismaControl, tenantId, 0);
      const gate = createGate();
      const winner = buildService(
        gatedPrisma(prismaA, gate, 'externalPaymentRecord', 'create'),
      );
      const loser = buildService(prismaB);
      const input: CompleteDeliveryDto = {
        paymentMethod: PaymentMethod.PIX_EXTERNAL,
      };

      // A entra na transacao e congela um instante antes de gravar o dinheiro.
      const sideA = swallow(
        winner.settle(fixture, input, 'operador-a', `settle-a-${randomUUID()}`),
      );
      await gate.hit;

      // B e o segundo clique: outra tela, outra chave de idempotencia.
      const sideB = swallow(
        loser.settle(fixture, input, 'operador-b', `settle-b-${randomUUID()}`),
      );
      await settledWithin(sideB, 800);
      gate.release();
      const outcomeA = await sideA;
      const outcomeB = await sideB;

      const payments = await prismaControl.externalPaymentRecord.findMany({
        where: { tenantId: fixture.tenantId, branchId: fixture.branchId },
        select: { id: true, amountCents: true, cashRegisterId: true },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].amountCents).toBe(TOTAL_CENTS);
      expect(payments[0].cashRegisterId).toBe(fixture.cashRegisterId);

      // O razao do caixa e onde a duplicata vira quebra.
      const registerTotal = await prismaControl.externalPaymentRecord.aggregate(
        {
          where: { cashRegisterId: fixture.cashRegisterId },
          _sum: { amountCents: true },
        },
      );
      expect(registerTotal._sum.amountCents).toBe(TOTAL_CENTS);

      expectNoFailure(outcomeA);
      expectConflict(outcomeB);
      expect(loser.audit.create).not.toHaveBeenCalled();

      const delivery = await prismaControl.deliveryOrder.findFirstOrThrow({
        where: { id: fixture.deliveryId },
      });
      expect(delivery.status).toBe('DELIVERED');
      expect(delivery.paymentStatus).toBe('PAID_AT_DOOR');
      expect(delivery.settlementPaymentId).toBe(payments[0].id);
      expect(delivery.amountReceivedCents).toBe(TOTAL_CENTS);

      const bill = await prismaControl.bill.findFirstOrThrow({
        where: { id: fixture.billId },
      });
      expect(bill.paidCents).toBe(TOTAL_CENTS);
      expect(bill.status).toBe('CLOSED');
    },
  );

  ti(
    'entrega ja paga fecha a conta uma vez e o perdedor conflita sem efeito',
    async () => {
      const fixture = await seedDispatchedDelivery(
        prismaControl,
        tenantId,
        TOTAL_CENTS,
      );
      const gate = createGate();
      const winner = buildService(gatedPrisma(prismaA, gate, 'bill', 'update'));
      const loser = buildService(prismaB);

      const sideA = swallow(
        winner.settle(fixture, {}, 'operador-a', `prepaid-a-${randomUUID()}`),
      );
      await gate.hit;

      const sideB = swallow(
        loser.settle(fixture, {}, 'operador-b', `prepaid-b-${randomUUID()}`),
      );
      await settledWithin(sideB, 800);
      gate.release();
      const outcomeA = await sideA;
      const outcomeB = await sideB;

      // Entrega pre-paga nao cria recebimento nenhum: o dinheiro ja entrou.
      await expect(
        prismaControl.externalPaymentRecord.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).resolves.toBe(0);

      expectNoFailure(outcomeA);
      expectConflict(outcomeB);
      expect(winner.audit.create).toHaveBeenCalledTimes(1);
      expect(loser.audit.create).not.toHaveBeenCalled();

      const delivery = await prismaControl.deliveryOrder.findFirstOrThrow({
        where: { id: fixture.deliveryId },
      });
      expect(delivery.paymentStatus).toBe('PREPAID');
      expect(delivery.settlementPaymentId).toBeNull();
    },
  );

  ti('repetir a mesma Idempotency-Key devolve a mesma baixa', async () => {
    const fixture = await seedDispatchedDelivery(prismaControl, tenantId, 0);
    const service = buildService(prismaControl);
    const key = `settle-retry-${randomUUID()}`;
    const input: CompleteDeliveryDto = {
      paymentMethod: PaymentMethod.CASH,
      tenderedCents: 5_000,
    };

    const first = await service.settle(fixture, input, 'operador-a', key);
    const replay = await service.settle(fixture, input, 'operador-a', key);

    expect(replay).toEqual(first);
    const payments = await prismaControl.externalPaymentRecord.findMany({
      where: { tenantId: fixture.tenantId },
      select: {
        id: true,
        amountCents: true,
        changeCents: true,
        idempotencyKeyId: true,
      },
    });
    expect(payments).toHaveLength(1);
    expect(payments[0].amountCents).toBe(TOTAL_CENTS);
    expect(payments[0].changeCents).toBe(1_000);
    // Sem esta linha o unique [tenantId, branchId, idempotencyKeyId] fica
    // inerte: NULL nao conflita com NULL no Postgres.
    expect(payments[0].idempotencyKeyId).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------

function buildService(prisma: PrismaService) {
  const auditMock = { create: jest.fn().mockResolvedValue(undefined) };
  const service = new DeliveryService(
    prisma,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    auditMock as unknown as AuditLogService,
    // A baixa avisa a Central pos-commit. O duplo silencioso basta: o que este
    // spec mede e o recebimento unico sob concorrencia, e a emissao tem prova
    // propria em `delivery-realtime.spec.ts`.
    {
      emitToBranch: jest.fn(),
    } as unknown as RealtimeService,
    // Fechamento canonico REAL sobre a transacao do delivery — so o estoque e
    // o outbox sao dublados. Este spec mede dinheiro, nao insumo, mas quem
    // fecha a conta continua sendo quem sempre fechou.
    billsService(prisma),
    new IdempotencyService(prisma),
  );
  return {
    settle: (
      fixture: { tenantId: string; branchId: string; deliveryId: string },
      input: CompleteDeliveryDto,
      actorId: string,
      idempotencyKey: string,
    ) =>
      service.completeDelivery(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        input,
        actor(fixture.tenantId, fixture.branchId, actorId),
        idempotencyKey,
      ),
    audit: auditMock,
  };
}

function billsService(prisma: PrismaService) {
  const stock = {
    consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
  } as unknown as StockService;
  return new BillsService(
    prisma,
    {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService,
    {
      ensureBranchSettings: jest.fn().mockResolvedValue({}),
    } as unknown as SettingsService,
    stock,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
}

function actor(tenantId: string, branchId: string, sub: string): JwtPayload {
  return {
    sub,
    tenantId,
    branchId,
    email: `${sub}@mawall.invalid`,
    authVersion: 1,
  };
}

function expectConflict(outcome: unknown) {
  expect(outcome).toBeInstanceOf(HttpException);
  expect((outcome as HttpException).getStatus()).toBe(HttpStatus.CONFLICT);
}

function expectNoFailure(outcome: unknown) {
  if (outcome instanceof Error) throw outcome;
}

// ---------------------------------------------------------------------------
// Gate de um lado so: A congela, B roda ou espera pela trava. Uma barreira
// simetrica travaria o teste DEPOIS da correcao, porque B nunca passaria.
// ---------------------------------------------------------------------------

type Gate = {
  hit: Promise<void>;
  waitIfArmed: () => Promise<void>;
  release: () => void;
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

type GatedDelegate = Record<string, (args: unknown) => Promise<unknown>>;

/** Congela a transacao imediatamente antes de `model.method`. */
function gatedTx(
  tx: Prisma.TransactionClient,
  gate: Gate,
  model: string,
  method: string,
) {
  return new Proxy(tx, {
    get(target, property) {
      if (property !== model) {
        return Reflect.get(target, property, target) as unknown;
      }
      const delegate = Reflect.get(target, property, target) as GatedDelegate;
      return new Proxy(delegate, {
        get(inner, innerProperty) {
          if (innerProperty !== method) {
            return Reflect.get(inner, innerProperty, inner) as unknown;
          }
          return async (args: unknown) => {
            await gate.waitIfArmed();
            return inner[method](args);
          };
        },
      });
    },
  });
}

/** Mesmo gate para o servico que abre a propria transacao. */
function gatedPrisma(
  prisma: PrismaService,
  gate: Gate,
  model: string,
  method: string,
): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property !== '$transaction') {
        return Reflect.get(target, property, target) as unknown;
      }
      return (
        handler: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options?: {
          maxWait?: number;
          timeout?: number;
          isolationLevel?: Prisma.TransactionIsolationLevel;
        },
      ) =>
        target.$transaction(
          (tx) => handler(gatedTx(tx, gate, model, method)),
          options,
        );
    },
  });
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

async function settledWithin(promise: Promise<unknown>, ms: number) {
  await Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

// ---------------------------------------------------------------------------

async function seedDispatchedDelivery(
  prisma: PrismaService,
  tenantId: string,
  paidCents: number,
) {
  const branchId = randomUUID();
  const orderId = randomUUID();
  const billId = randomUUID();
  const deliveryId = randomUUID();
  const cashRegisterId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `delivery-settlement-branch-${randomUUID()}`,
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: TOTAL_CENTS,
      totalCents: TOTAL_CENTS,
    },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      orderId,
      channel: 'DELIVERY',
      status: 'PAYMENT_REQUESTED',
      subtotalCents: TOTAL_CENTS,
      totalCents: TOTAL_CENTS,
      paidCents,
    },
  });
  await prisma.cashRegister.create({
    data: {
      id: cashRegisterId,
      tenantId,
      branchId,
      name: 'Caixa 1',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      orderId,
      code: `#D-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente da esquina',
      addressLine: 'Rua das Entregas, 100',
      latitude: -23.5,
      longitude: -46.6,
      totalCents: TOTAL_CENTS,
      status: 'DISPATCHED',
      dispatchedAt: new Date(),
    },
  });

  return { tenantId, branchId, orderId, billId, deliveryId, cashRegisterId };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
