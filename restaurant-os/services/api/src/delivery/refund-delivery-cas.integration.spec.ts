import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PaymentMethod, Prisma, RefundIntentStatus } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import { RefundIntentService } from '../payments/refund-intent.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { onda3PreflightSnapshot } from '../testing/onda3-preflight-snapshot';
import { DeliveryService } from './delivery.service';

jest.setTimeout(90_000);

const TOTAL_CENTS = 4_200;
const PARTIAL_CENTS = 2_000;
const QUEUE_WINDOW_MS = 600;

type RefundIntentExecutionSeam = {
  executeClaimed(claim: unknown): Promise<void>;
};

function refundExecution(service: RefundIntentService) {
  return service as unknown as RefundIntentExecutionSeam;
}

/**
 * PX-02 + DL-01 against PostgreSQL, not a Prisma mock.
 *
 * A third connection holds the canonical row lock while two independent
 * services queue. Releasing it makes PostgreSQL choose a serial order and lets
 * us prove both interleavings instead of merely calling the methods in order.
 */
describe('PX-02 + DL-01 durable refund and delivery CAS', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let prismaControl: PrismaService;
  let tenantContext: TenantContextService;
  const tenantIds = new Set<string>();

  const tenantIt: typeof it = (
    name: unknown,
    callback?: unknown,
    timeout?: number,
  ) =>
    it(
      name as string,
      () =>
        tenantContext.runWithTenant(randomUUID(), callback as () => unknown),
      timeout,
    );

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
    tenantContext = new TenantContextService();
    prismaA = new PrismaService(config, tenantContext);
    prismaB = new PrismaService(config, tenantContext);
    prismaControl = new PrismaService(config, tenantContext);
    await Promise.all([
      prismaA.onModuleInit(),
      prismaB.onModuleInit(),
      prismaControl.onModuleInit(),
    ]);
  });

  afterEach(async () => {
    if (tenantIds.size === 0) return;
    for (const id of tenantIds) {
      await tenantContext.runWithTenant(id, async () => {
        await prismaControl.outboxEvent.deleteMany({ where: { tenantId: id } });
        await prismaControl.operationalAlert.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.refundIntent.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.paymentCharge.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.paymentReversal.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.externalPaymentRecord.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.idempotencyKey.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.publicOrderTicket.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.deliveryOrder.deleteMany({
          where: { tenantId: id },
        });
        await prismaControl.order.deleteMany({ where: { tenantId: id } });
        await prismaControl.cashRegister.deleteMany({
          where: { tenantId: id },
        });
      });
      await tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Remover tenant da fixture PX-02/DL-01 descartavel',
        },
        () => prismaControl.tenant.deleteMany({ where: { id } }),
      );
    }
    tenantIds.clear();
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  it('pins the applied migrations and accepts the full PostgreSQL preflight', () => {
    // A foto e tirada pelo globalSetup logo apos `prisma migrate deploy`, com o
    // banco descartavel ainda vazio. Medir aqui dentro era medir o banco DEPOIS
    // de N fixtures alheias: o veredito virava sorteio de ordem do Jest. A
    // exigencia continua identica, inclusive a aresta de dados.
    // Ver src/testing/onda3-preflight-snapshot.ts.
    expect(onda3PreflightSnapshot()).toEqual({
      ready: true,
      databaseMode: 'existing-database',
      findings: [],
    });
  });

  for (const [label, order] of [
    ['cancel queued first', 'cancel-first'],
    ['payment queued first', 'payment-first'],
  ] as const) {
    tenantIt(
      `serializes cancellation x payment with Bill -> Delivery locks (${label})`,
      async () => {
        const fixture = await seedFinancialDelivery(prismaControl);
        tenantIds.add(fixture.tenantId);
        const refunds = new RefundIntentService(
          prismaA,
          disabledProvider() as never,
          {} as never,
        );
        const cancel = deliveryService(prismaA, refunds).service;
        const payments = billsService(prismaB);
        const user = actor(fixture.tenantId, fixture.branchId, 'operator-race');

        const startCancel = () =>
          cancel.cancelDelivery(
            fixture.tenantId,
            fixture.branchId,
            fixture.deliveryId,
            { reason: 'Cliente desistiu antes da saida' },
            user.sub,
          );
        const startPayment = () =>
          payments.registerPayment(
            user,
            fixture.billId,
            { method: PaymentMethod.CASH, amountCents: PARTIAL_CENTS },
            `delivery-payment-${randomUUID()}`,
          );

        const outcomes = await queueBehindLock(
          prismaControl,
          (tx) =>
            tx.$queryRaw(
              Prisma.sql`SELECT "id" FROM "Bill"
                WHERE "id" = ${fixture.billId}
                  AND "tenantId" = ${fixture.tenantId}
                  AND "branchId" = ${fixture.branchId}
                FOR UPDATE`,
            ),
          order === 'cancel-first' ? startCancel : startPayment,
          order === 'cancel-first' ? startPayment : startCancel,
        );
        const [cancelOutcome, paymentOutcome] =
          order === 'cancel-first'
            ? outcomes
            : ([outcomes[1], outcomes[0]] as typeof outcomes);

        expect(
          [cancelOutcome, paymentOutcome].filter(isFulfilled),
        ).toHaveLength(1);
        const [bill, delivery, intentCount] = await Promise.all([
          prismaControl.bill.findUniqueOrThrow({
            where: { id: fixture.billId },
          }),
          prismaControl.deliveryOrder.findUniqueOrThrow({
            where: { id: fixture.deliveryId },
          }),
          prismaControl.refundIntent.count({
            where: { tenantId: fixture.tenantId },
          }),
        ]);
        expect(intentCount).toBe(0);
        expect(delivery.status === 'CANCELLED' && bill.paidCents > 0).toBe(
          false,
        );

        if (cancelOutcome.status === 'fulfilled') {
          expect(delivery.status).toBe('CANCELLED');
          expect(bill.paidCents).toBe(0);
          // O lado do pagamento tambem precisa sair pela porta do dominio. Sem
          // esta linha, o ramo "cancelamento venceu" nao olhava NADA do
          // perdedor: um pagamento morto por erro cru passaria por vitoria
          // limpa do cancelamento.
          expect(domainRefusal(paymentOutcome)).toMatchObject({
            code: 'DELIVERY_CANCELLED_PAYMENT_BLOCKED',
          });
        } else {
          expect(paymentOutcome.status).toBe('fulfilled');
          expect(delivery.status).toBe('PENDING');
          expect(bill.paidCents).toBe(PARTIAL_CENTS);
          expect(domainRefusal(cancelOutcome)).toMatchObject({
            code: 'DELIVERY_CANCEL_REQUIRES_REFUND',
          });
        }
      },
    );
  }

  tenantIt(
    'lets exactly one courier win concurrent assign and advances one version',
    async () => {
      const fixture = await seedOperationalDelivery(prismaControl, 'PENDING');
      tenantIds.add(fixture.tenantId);
      const serviceA = deliveryService(prismaA).service;
      const serviceB = deliveryService(prismaB).service;

      const outcomes = await queueBehindLock(
        prismaControl,
        (tx) =>
          tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "DeliveryOrder"
              WHERE "id" = ${fixture.deliveryId}
                AND "tenantId" = ${fixture.tenantId}
                AND "branchId" = ${fixture.branchId}
              FOR UPDATE`,
          ),
        () =>
          serviceA.assign(
            fixture.tenantId,
            fixture.branchId,
            fixture.deliveryId,
            fixture.courierAId,
            'operator-a',
            0,
          ),
        () =>
          serviceB.assign(
            fixture.tenantId,
            fixture.branchId,
            fixture.deliveryId,
            fixture.courierBId,
            'operator-b',
            0,
          ),
      );

      expect(outcomes.filter(isFulfilled)).toHaveLength(1);
      const delivery = await prismaControl.deliveryOrder.findUniqueOrThrow({
        where: { id: fixture.deliveryId },
      });
      expect(delivery.status).toBe('ASSIGNED');
      // O vencedor escreve DUAS vezes e o perdedor nenhuma: o CAS do assign
      // (+1) e a fila renumerada pelo otimizador, que desde as Entregas V3
      // (5.1) sobe a versao da linha que reordena (+1). O perdedor cai no CAS
      // antes de otimizar qualquer coisa — um 3 aqui seria ele escrevendo.
      expect(delivery.version).toBe(2);
      expect([fixture.courierAId, fixture.courierBId]).toContain(
        delivery.courierId,
      );
    },
  );

  tenantIt(
    'reassigns explicitly with reason, old courier fencing and version CAS',
    async () => {
      const fixture = await seedOperationalDelivery(prismaControl, 'PENDING');
      tenantIds.add(fixture.tenantId);
      const built = deliveryService(prismaA);

      const atribuida = await built.service.assign(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        fixture.courierAId,
        'operator-a',
        0,
      );
      // A versao que o assign devolve e a da linha DEPOIS da fila
      // renumerada (Entregas V3, 5.1): assign +1, otimizador +1.
      expect(atribuida.version).toBe(2);
      const trocada = await built.service.reassign(
        fixture.tenantId,
        fixture.branchId,
        fixture.deliveryId,
        fixture.courierBId,
        'Moto do primeiro entregador quebrou',
        'operator-a',
        atribuida.version,
      );

      const delivery = await prismaControl.deliveryOrder.findUniqueOrThrow({
        where: { id: fixture.deliveryId },
      });
      expect(delivery.courierId).toBe(fixture.courierBId);
      // A troca (+1) e a fila do entregador novo renumerada (+1).
      expect(delivery.version).toBe(4);
      expect(trocada.version).toBe(delivery.version);
      // O assign do setup e a chamada 0; o reassign sob prova e a ULTIMA.
      const auditPayload = built.audit.createWithin.mock.calls.at(-1)?.at(1);
      expect(auditPayload?.action).toBe('delivery.reassigned');
      expect(auditPayload?.metadata).toMatchObject({
        fromCourierId: fixture.courierAId,
        toCourierId: fixture.courierBId,
        reason: 'Moto do primeiro entregador quebrou',
        previousVersion: 2,
        version: 3,
      });
      // A versao VELHA continua recusada: o CAS da troca nao ficou frouxo.
      await expect(
        built.service.reassign(
          fixture.tenantId,
          fixture.branchId,
          fixture.deliveryId,
          fixture.courierAId,
          'Voltou a moto',
          'operator-a',
          atribuida.version,
        ),
      ).rejects.toMatchObject({
        response: { code: 'DELIVERY_VERSION_MISMATCH', currentVersion: 4 },
      });
    },
  );

  tenantIt('confirms courier return once under concurrent CAS', async () => {
    const fixture = await seedOperationalDelivery(prismaControl, 'DELIVERED');
    tenantIds.add(fixture.tenantId);
    const serviceA = deliveryService(prismaA).service;
    const serviceB = deliveryService(prismaB).service;

    const outcomes = await queueBehindLock(
      prismaControl,
      (tx) =>
        tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "DeliveryOrder"
            WHERE "id" = ${fixture.deliveryId}
              AND "tenantId" = ${fixture.tenantId}
              AND "branchId" = ${fixture.branchId}
            FOR UPDATE`,
        ),
      () =>
        serviceA.confirmReturn(
          fixture.tenantId,
          fixture.branchId,
          fixture.deliveryId,
          { actualReturnMeters: 3_100, note: 'Retorno A' },
          'operator-a',
        ),
      () =>
        serviceB.confirmReturn(
          fixture.tenantId,
          fixture.branchId,
          fixture.deliveryId,
          { actualReturnMeters: 3_200, note: 'Retorno B' },
          'operator-b',
        ),
    );

    expect(outcomes.filter(isFulfilled)).toHaveLength(1);
    const delivery = await prismaControl.deliveryOrder.findUniqueOrThrow({
      where: { id: fixture.deliveryId },
    });
    expect(delivery.returnedAt).not.toBeNull();
    expect(delivery.version).toBe(1);
    expect([3_100, 3_200]).toContain(delivery.returnDistanceMeters);
  });

  tenantIt(
    'deduplicates manual x cancel and lets one worker call the PSP once',
    async () => {
      const fixture = await seedPaidPublicCharge(prismaControl);
      tenantIds.add(fixture.tenantId);
      const provider = statefulProvider();
      const manual = new RefundIntentService(
        prismaA,
        provider as never,
        {} as never,
      );
      const cancellation = new RefundIntentService(
        prismaB,
        provider as never,
        {} as never,
      );

      const [manualResult, cancelResult] = await Promise.allSettled([
        manual.createForManualCharge({
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          paymentChargeId: fixture.chargeId,
          reason: 'Solicitacao manual simultanea',
          createdBy: 'operator-manual',
        }),
        prismaB.$transaction(async (tx) => {
          const cancelled = await tx.publicOrderTicket.updateMany({
            where: {
              id: fixture.ticketId,
              tenantId: fixture.tenantId,
              branchId: fixture.branchId,
              status: 'PENDING_REVIEW',
            },
            data: { status: 'CANCELLED_BY_CUSTOMER' },
          });
          expect(cancelled.count).toBe(1);
          return cancellation.createForPublicOrderWithin(tx, {
            tenantId: fixture.tenantId,
            branchId: fixture.branchId,
            publicOrderTicketId: fixture.ticketId,
            reason: 'Cliente cancelou no link',
            createdBy: 'public-order-cancel',
          });
        }),
      ]);
      expect(manualResult.status).toBe('fulfilled');
      expect(cancelResult.status).toBe('fulfilled');

      await expect(
        prismaControl.refundIntent.count({
          where: { paymentChargeId: fixture.chargeId },
        }),
      ).resolves.toBe(1);
      await expect(
        prismaControl.outboxEvent.count({
          where: {
            tenantId: fixture.tenantId,
            aggregateType: 'RefundIntent',
            eventType: 'payment.refund.requested',
          },
        }),
      ).resolves.toBe(1);

      const [workerA, workerB] = await Promise.all([
        manual.processDue(1),
        cancellation.processDue(1),
      ]);
      expect(workerA.claimed + workerB.claimed).toBe(1);
      expect(workerA.succeeded + workerB.succeeded).toBe(1);
      expect(provider.refundPixCharge).toHaveBeenCalledTimes(1);
      const refundRequest = provider.refundPixCharge.mock.calls.at(0)?.at(0);
      expect(refundRequest?.amountCents).toBe(TOTAL_CENTS);
      expect(refundRequest?.idempotencyKey).toMatch(/^refund-intent:/);

      const [intent, charge] = await Promise.all([
        prismaControl.refundIntent.findUniqueOrThrow({
          where: { paymentChargeId: fixture.chargeId },
        }),
        prismaControl.paymentCharge.findUniqueOrThrow({
          where: { id: fixture.chargeId },
        }),
      ]);
      expect(intent.status).toBe(RefundIntentStatus.SUCCEEDED);
      expect(intent.providerReceiptDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(intent.providerRefundedCents).toBe(TOTAL_CENTS);
      expect(charge.status).toBe('CANCELLED');
    },
  );

  for (const race of ['none', 'paid', 'paid-at'] as const) {
    tenantIt(
      `finishes an expired unpaid intent only with terminal PSP evidence (${race})`,
      async () => {
        const fixture = await seedPaidPublicCharge(prismaControl);
        tenantIds.add(fixture.tenantId);
        await prismaControl.paymentCharge.update({
          where: { id: fixture.chargeId },
          data: {
            provider: 'mercadopago',
            accountRef: 'test-collector',
            status: 'PENDING',
            paidAt: null,
          },
        });
        const charge = await prismaControl.paymentCharge.findUniqueOrThrow({
          where: { id: fixture.chargeId },
        });
        const provider = {
          provider: 'mercadopago',
          environment: 'sandbox',
          accountRef: 'test-collector',
          consultCharge: jest.fn(async () => {
            if (race !== 'none') {
              await prismaB.paymentCharge.update({
                where: { id: fixture.chargeId },
                data: {
                  paidAt: new Date(),
                  ...(race === 'paid' ? { status: 'PAID' as const } : {}),
                },
              });
            }
            return {
              providerChargeId: charge.providerChargeId,
              providerStatus: 'cancelled',
              paid: false,
              refundableChargeId: null,
              refundedChargeId: null,
              refundedCents: 0,
            };
          }),
          refundPixCharge: jest.fn(),
        };
        const reversePayment = jest.fn();
        const service = new RefundIntentService(
          prismaA,
          { enabled: () => false } as never,
          { reversePayment } as never,
          tenantContext,
          { for: async () => provider } as never,
        );
        const [created] = await service.createForPublicOrderTicket({
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          publicOrderTicketId: fixture.ticketId,
          reason: 'Pedido expirou sem pagamento',
          createdBy: 'test-expiry',
        });
        await prismaControl.paymentCharge.update({
          where: { id: fixture.chargeId },
          data: { status: 'EXPIRED' },
        });
        const result = await service.processDue(1);
        const completed = await prismaControl.refundIntent.findUniqueOrThrow({
          where: { id: created.id },
        });
        const after = await prismaControl.paymentCharge.findUniqueOrThrow({
          where: { id: fixture.chargeId },
        });
        expect(provider.refundPixCharge).not.toHaveBeenCalled();
        expect(reversePayment).not.toHaveBeenCalled();
        if (race === 'none') {
          expect(result).toMatchObject({
            claimed: 1,
            succeeded: 1,
            retried: 0,
          });
          expect(completed).toMatchObject({
            status: 'SUCCEEDED',
            outcome: 'NOT_CAPTURED',
            providerRefundedCents: 0,
          });
          expect(completed.providerConfirmedAt).not.toBeNull();
          expect(after).toMatchObject({ status: 'EXPIRED', paidAt: null });
          expect(await service.processDue(1)).toMatchObject({ claimed: 0 });
          expect(provider.consultCharge).toHaveBeenCalledTimes(1);
        } else {
          expect(result).toMatchObject({
            claimed: 1,
            succeeded: 0,
            retried: 1,
          });
          expect(completed).toMatchObject({
            status: 'RETRYING',
            outcome: null,
            lastErrorCode: 'REFUND_CHARGE_TARGET_CHANGED',
          });
          expect(after.paidAt).not.toBeNull();
          expect(after.status).toBe(race === 'paid' ? 'PAID' : 'EXPIRED');
        }
      },
    );
  }

  tenantIt(
    'recovers a real rollback after PSP success without a second refund',
    async () => {
      const fixture = await seedPaidPublicCharge(prismaControl);
      tenantIds.add(fixture.tenantId);
      const provider = statefulProvider();
      const healthy = new RefundIntentService(
        prismaA,
        provider as never,
        {} as never,
      );
      const created = await healthy.createForManualCharge({
        tenantId: fixture.tenantId,
        branchId: fixture.branchId,
        paymentChargeId: fixture.chargeId,
        reason: 'Crash recovery proof',
        createdBy: 'operator-crash',
      });
      const lockedBy = `crash-worker-${randomUUID()}`;
      const claimed = await prismaControl.refundIntent.update({
        where: { id: created.intent.id },
        data: {
          status: RefundIntentStatus.PROCESSING,
          attempts: { increment: 1 },
          lockedAt: new Date(),
          lockedBy,
        },
      });
      const claim = {
        id: claimed.id,
        tenantId: claimed.tenantId,
        branchId: claimed.branchId,
        paymentChargeId: claimed.paymentChargeId,
        deliveryOrderId: claimed.deliveryOrderId,
        publicOrderTicketId: claimed.publicOrderTicketId,
        reason: claimed.reason,
        amountCents: claimed.amountCents,
        provider: claimed.provider,
        providerChargeId: claimed.providerChargeId,
        attempts: claimed.attempts,
        lockedBy,
      };
      const crashing = new RefundIntentService(
        rollbackAfterCallback(prismaB),
        provider as never,
        {} as never,
      );

      await expect(
        refundExecution(crashing).executeClaimed(claim),
      ).rejects.toThrow('simulated-crash-before-local-commit');
      expect(provider.refundPixCharge).toHaveBeenCalledTimes(1);
      await expect(
        prismaControl.refundIntent.findUniqueOrThrow({
          where: { id: claimed.id },
          select: { status: true, completedAt: true },
        }),
      ).resolves.toEqual({
        status: RefundIntentStatus.PROCESSING,
        completedAt: null,
      });

      await expect(
        refundExecution(healthy).executeClaimed(claim),
      ).resolves.toBeUndefined();
      expect(provider.refundPixCharge).toHaveBeenCalledTimes(1);
      const recovered = await prismaControl.refundIntent.findUniqueOrThrow({
        where: { id: claimed.id },
      });
      expect(recovered.status).toBe(RefundIntentStatus.SUCCEEDED);
      expect(recovered.providerReceiptDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(recovered.providerRefundId).toBe('CANC_PROVIDER_1');
      await expect(
        prismaControl.outboxEvent.count({
          where: {
            tenantId: fixture.tenantId,
            aggregateId: claimed.id,
            eventType: 'payment.refund.completed',
          },
        }),
      ).resolves.toBe(1);
    },
  );
});

function deliveryService(prisma: PrismaService, refunds?: RefundIntentService) {
  type AuditPayload = {
    action?: string;
    metadata?: Record<string, unknown>;
  };
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, AuditPayload]>()
      .mockResolvedValue(undefined),
  };
  const service = new DeliveryService(
    prisma,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    audit as unknown as AuditLogService,
    { emitToBranch: jest.fn() } as unknown as RealtimeService,
    billsService(prisma),
    undefined,
    refunds,
  );
  return { service, audit };
}

function billsService(prisma: PrismaService) {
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
      ensureBranchSettings: jest.fn().mockResolvedValue({
        allowCourtesy: false,
        requireCourtesyReason: true,
        requireOpenCashRegisterForPayments: false,
        allowPartialPayments: true,
        allowOverpayment: false,
        serviceFeePercent: 0,
        currencyCode: 'BRL',
        currencyLocale: 'pt-BR',
      }),
    } as unknown as SettingsService,
    {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
    } as unknown as StockService,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
}

function disabledProvider() {
  return {
    enabled: () => false,
    consultCharge: jest.fn(),
    refundPixCharge: jest.fn(),
  };
}

function statefulProvider() {
  let refunded = false;
  return {
    enabled: () => true,
    consultCharge: jest.fn(() =>
      Promise.resolve(
        refunded
          ? {
              paid: false,
              providerStatus: 'CANCELED',
              paidChargeId: null,
              canceledChargeId: 'CANC_PROVIDER_1',
              refundedCents: TOTAL_CENTS,
            }
          : {
              paid: true,
              providerStatus: 'PAID',
              paidChargeId: 'PAID_PROVIDER_1',
              canceledChargeId: null,
              refundedCents: 0,
            },
      ),
    ),
    refundPixCharge: jest.fn<
      Promise<{
        providerRefundId: string;
        refundedCents: number;
        status: string;
      }>,
      [{ amountCents?: number; idempotencyKey?: string }]
    >(async () => {
      await sleep(80);
      refunded = true;
      return {
        providerRefundId: 'CANC_PROVIDER_1',
        refundedCents: TOTAL_CENTS,
        status: 'CANCELED',
      };
    }),
  };
}

function rollbackAfterCallback(prisma: PrismaService) {
  return new Proxy(prisma, {
    get(target, property): unknown {
      if (property === '$transaction') {
        return (callback: (tx: Prisma.TransactionClient) => unknown) =>
          target.$transaction(async (tx) => {
            await callback(tx);
            throw new Error('simulated-crash-before-local-commit');
          });
      }
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): unknown =>
        Reflect.apply(value, target, args) as unknown;
    },
  });
}

type Outcome =
  | { status: 'fulfilled'; value: unknown }
  | { status: 'rejected'; reason: unknown };

/**
 * O PERDEDOR DA CORRIDA TEM DE SAIR TIPADO.
 *
 * Ate 26/08/2026 esta prova chamava `getResponse()` direto no motivo da
 * rejeicao. Quando o cancelamento passou a morrer ANTES da corrida — com um
 * `RawSqlTenantScopeError` do tenant guard, que nao tem mapeamento HTTP e
 * chegaria ao operador como 500 opaco —, o veredito virou
 * `TypeError: getResponse is not a function`: uma frase que nao diz nada sobre
 * dinheiro e que mandou dois investigadores procurar erro de serializacao do
 * PostgreSQL. Exigir `ConflictException` primeiro faz a falha NOMEAR o erro cru
 * que chegou no lugar do 409 com codigo.
 */
function domainRefusal(outcome: Outcome): unknown {
  if (outcome.status === 'fulfilled') {
    throw new Error(
      'O lado que perdeu a corrida deveria ter sido recusado, e foi aceito',
    );
  }
  expect(outcome.reason).toBeInstanceOf(ConflictException);
  return (outcome.reason as ConflictException).getResponse();
}

function isFulfilled(outcome: Outcome) {
  return outcome.status === 'fulfilled';
}

async function queueBehindLock(
  control: PrismaService,
  lock: (tx: Prisma.TransactionClient) => Promise<unknown>,
  first: () => Promise<unknown>,
  second: () => Promise<unknown>,
): Promise<[Outcome, Outcome]> {
  let signalAcquired!: () => void;
  let signalRelease!: () => void;
  const acquired = new Promise<void>((resolve) => {
    signalAcquired = resolve;
  });
  const released = new Promise<void>((resolve) => {
    signalRelease = resolve;
  });
  const holder = control.$transaction(
    async (tx) => {
      await lock(tx);
      signalAcquired();
      await released;
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  const acquisitionFailure = await Promise.race([
    acquired.then(() => null),
    holder.then(
      () => new Error('holder ended before acquiring its row lock'),
      (error: unknown) =>
        error instanceof Error
          ? error
          : new Error('row-lock holder failed', { cause: error }),
    ),
  ]);
  if (acquisitionFailure) throw acquisitionFailure;
  const firstOutcome = reflect(first());
  await sleep(QUEUE_WINDOW_MS);
  const secondOutcome = reflect(second());
  await sleep(QUEUE_WINDOW_MS);
  signalRelease();
  await holder;
  return Promise.all([firstOutcome, secondOutcome]);
}

async function reflect(promise: Promise<unknown>): Promise<Outcome> {
  try {
    return { status: 'fulfilled', value: await promise };
  } catch (reason) {
    return { status: 'rejected', reason };
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function seedFinancialDelivery(prisma: PrismaService) {
  const tenantId = fixtureTenantId();
  const branchId = randomUUID();
  const orderId = randomUUID();
  const billId = randomUUID();
  const deliveryId = randomUUID();
  await seedTenant(prisma, tenantId, branchId, 'financial-race');
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `PXDL-${randomUUID().slice(0, 8)}`,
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
      items: {
        create: {
          nameSnapshot: 'Pedido de corrida',
          quantity: 1,
          unitPriceCents: TOTAL_CENTS,
          totalCents: TOTAL_CENTS,
        },
      },
    },
  });
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      orderId,
      code: `#R-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente corrida financeira',
      addressLine: 'Rua do Lock, 42',
      latitude: -23.5,
      longitude: -46.6,
      totalCents: TOTAL_CENTS,
      status: 'PENDING',
    },
  });
  return { tenantId, branchId, orderId, billId, deliveryId };
}

async function seedOperationalDelivery(
  prisma: PrismaService,
  status: 'PENDING' | 'DELIVERED',
) {
  const tenantId = fixtureTenantId();
  const branchId = randomUUID();
  const courierAId = randomUUID();
  const courierBId = randomUUID();
  const deliveryId = randomUUID();
  await seedTenant(prisma, tenantId, branchId, 'delivery-cas');
  await prisma.courier.createMany({
    data: [
      {
        id: courierAId,
        tenantId,
        branchId,
        name: 'Courier A',
        status: status === 'DELIVERED' ? 'ON_ROUTE' : 'AVAILABLE',
      },
      {
        id: courierBId,
        tenantId,
        branchId,
        name: 'Courier B',
        status: 'AVAILABLE',
      },
    ],
  });
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      code: `#CAS-${randomUUID().slice(0, 6)}`,
      customerName: 'Cliente CAS',
      addressLine: 'Rua da Versao, 1',
      latitude: -23.51,
      longitude: -46.61,
      totalCents: TOTAL_CENTS,
      status,
      courierId: status === 'DELIVERED' ? courierAId : null,
      deliveredAt: status === 'DELIVERED' ? new Date() : null,
      settledAt: status === 'DELIVERED' ? new Date() : null,
      distanceMeters: status === 'DELIVERED' ? 3_000 : null,
    },
  });
  return { tenantId, branchId, courierAId, courierBId, deliveryId };
}

async function seedPaidPublicCharge(prisma: PrismaService) {
  const tenantId = fixtureTenantId();
  const branchId = randomUUID();
  const ticketId = randomUUID();
  const chargeId = randomUUID();
  await seedTenant(prisma, tenantId, branchId, 'refund-worker');
  await prisma.publicOrderTicket.create({
    data: {
      id: ticketId,
      tenantId,
      branchId,
      clientRequestId: randomUUID(),
      trackingTokenHash: randomUUID().replaceAll('-', ''),
      status: 'PENDING_REVIEW',
      channel: 'DELIVERY',
      customerName: 'Cliente do estorno',
      customerPhone: '+5511999999999',
      paymentIntent: 'PIX_ONLINE',
      itemsSnapshot: [],
      subtotalCents: TOTAL_CENTS,
      totalCents: TOTAL_CENTS,
      menuEtag: `etag-${randomUUID()}`,
      expiresAt: new Date(Date.now() + 60_000),
      sourceIpHash: randomUUID().replaceAll('-', ''),
    },
  });
  await prisma.paymentCharge.create({
    data: {
      id: chargeId,
      tenantId,
      branchId,
      publicOrderTicketId: ticketId,
      provider: 'pagseguro',
      providerChargeId: `ORDE_${randomUUID().replaceAll('-', '')}`,
      environment: 'sandbox',
      amountCents: TOTAL_CENTS,
      status: 'PAID',
      paidAt: new Date(),
      createdBy: 'integration-actor',
    },
  });
  return { tenantId, branchId, ticketId, chargeId };
}

async function seedTenant(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
  label: string,
) {
  await new TenantContextService().runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Criar tenant global da fixture PX-02/DL-01 descartavel',
    },
    () =>
      prisma.tenant.create({
        data: {
          id: tenantId,
          name: `PXDL ${label}`,
          slug: `pxdl-${label}-${randomUUID()}`,
        },
      }),
  );
  await new TenantContextService().runWithTenant(tenantId, () =>
    prisma.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Principal',
        slug: `pxdl-${label}-branch-${randomUUID()}`,
        latitude: -23.5,
        longitude: -46.6,
      },
    }),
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

function fixtureTenantId() {
  const scope = new TenantContextService().current()?.scope;
  if (scope?.kind !== 'tenant') {
    throw new Error('TenantScope de fixture ausente');
  }
  return scope.tenantId;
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
