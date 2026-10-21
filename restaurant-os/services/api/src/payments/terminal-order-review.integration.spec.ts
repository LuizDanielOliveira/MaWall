import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { PAYMENT_CHARGE_STUCK } from '../operational-alerts/alert.constants';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { MercadoPagoPixClient } from './mercadopago.client';
import { PagSeguroClient } from './pagseguro.client';
import { PaymentChargesService } from './payment-charges.service';
import { PaymentsController } from './payments.controller';
import type {
  PointOrderSnapshot,
  PointOrdersProvider,
  PointPaymentHit,
} from './point-orders.port';
import { RefundIntentService } from './refund-intent.service';
import { TerminalOrderReviewService } from './terminal-order-review.service';
import { listChargesNeedingAttention } from './payment-attention.query';

jest.setTimeout(90_000);

describe('Terminal operator recovery with real journal and ledger (PK10)', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let user: JwtPayload;
  const ti = defineTenantIntegrationTest(() => ({
    runInTenant: (fn) => harness.runInTenant(tenantId, fn),
  }));
  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database required');
    prisma = harness.createPrisma(
      new ConfigService({
        DATABASE_URL: process.env.DATABASE_URL,
        DATABASE_POOL_SIZE: 6,
        NODE_ENV: 'test',
        TENANT_GUARD_MODE: 'enforce',
      }),
    );
    await prisma.onModuleInit();
  });
  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: { id: tenantId, name: 'Review fixture', slug: randomUUID() },
    });
    await harness.runInTenant(tenantId, async () => {
      branchId = (
        await prisma.branch.create({
          data: { tenantId, name: 'Fixture', slug: randomUUID() },
        })
      ).id;
    });
    user = {
      sub: 'review-fixture',
      tenantId,
      branchId,
      email: 'review@mawall.invalid',
      authVersion: 1,
    };
  });
  afterEach(async () =>
    harness.runInTenant(tenantId, async () => {
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.refundIntent.deleteMany({ where: { tenantId } });
      await prisma.paymentReversal.deleteMany({ where: { tenantId } });
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.paymentCharge.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }),
  );
  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  async function setup(late = false) {
    const table = await prisma.restaurantTable.create({
      data: {
        tenantId,
        branchId,
        code: randomUUID().slice(0, 8),
        capacity: 4,
        status: 'OCCUPIED',
      },
    });
    const session = await prisma.tableSession.create({
      data: {
        tenantId,
        branchId,
        tableId: table.id,
        status: 'OPEN',
        openedBy: user.sub,
      },
    });
    await prisma.restaurantTable.update({
      where: { id: table.id },
      data: { currentSessionId: session.id },
    });
    const bill = await prisma.bill.create({
      data: {
        tenantId,
        branchId,
        tableSessionId: session.id,
        status: 'PAYMENT_REQUESTED',
        subtotalCents: 4500,
        totalCents: 4500,
      },
    });
    await prisma.billItem.create({
      data: {
        tenantId,
        branchId,
        billId: bill.id,
        nameSnapshot: 'Fixture',
        quantity: 1,
        unitPriceCents: 4500,
        totalCents: 4500,
      },
    });
    const paymentId = String(Math.floor(Math.random() * 1e10) + 1e10);
    const charge = await prisma.paymentCharge.create({
      data: {
        tenantId,
        branchId,
        billId: bill.id,
        provider: 'mercadopago',
        rail: 'TERMINAL',
        environment: 'sandbox',
        accountRef: '123456',
        amountCents: 4500,
        status: late ? 'CANCELLED' : 'PENDING',
        createdBy: user.sub,
        terminalProtocol: 'orders',
        terminalIntentId: `ORD${randomUUID().replaceAll('-', '')}`,
        terminalDeviceId: `DEVICE_${randomUUID()}`,
        terminalOrderStatus: late ? 'processed' : 'action_required',
        terminalDispatchedAt: new Date(),
        ...(late
          ? {
              providerChargeId: paymentId,
              settleError: 'TERMINAL_LATE_PAYMENT',
              terminalWatchUntil: new Date(Date.now() + 86400000),
            }
          : {}),
      },
    });
    const state = {
      paid: late,
      refunded: false,
      searchFailure: false,
      orderStatus: late ? 'processed' : 'action_required',
      duplicate: false,
    };
    const hit = (): PointPaymentHit => ({
      providerPaymentId: paymentId,
      accountRef: '123456',
      liveMode: false,
      currency: 'BRL',
      status: 'approved',
      statusDetail: 'accredited',
      amountCents: 4500,
      approvedAt: new Date().toISOString(),
      cardType: 'debit',
      cardBrand: 'visa',
      cardLast4: '1234',
      installments: 1,
      authorizationCode: '123456',
      acquirerReference: '123456',
      externalReference: charge.id,
      tableHint: null,
      pointOfInteractionType: 'POINT',
      feeCents: 0,
      netCents: 4500,
      settlementDate: null,
    });
    const refundOrder = jest.fn().mockResolvedValue('REFUND_REQUESTED');
    const search = jest.fn(() => {
      if (state.searchFailure) throw new Error('provider unavailable');
      return Promise.resolve(
        state.paid
          ? state.duplicate
            ? [hit(), { ...hit(), providerPaymentId: '99999' }]
            : [hit()]
          : [],
      );
    });
    const provider = {
      provider: 'mercadopago',
      environment: 'sandbox',
      accountRef: '123456',
      searchPaymentsByExternalReference: search,
      refundOrder,
      getOrder: jest.fn((): Promise<PointOrderSnapshot> =>
        Promise.resolve({
          orderId: charge.terminalIntentId!,
          externalReference: charge.id,
          terminalId: charge.terminalDeviceId,
          status: (state.refunded
            ? 'refunded'
            : state.orderStatus) as PointOrderSnapshot['status'],
          statusDetail: null,
          version: null,
          createdAt: new Date().toISOString(),
          expiresAt: null,
          payment: state.paid
            ? {
                transactionId: 'PAYFIXTURE',
                referenceId: paymentId,
                amountCents: 4500,
                paidCents: 4500,
                refundedCents: state.refunded ? 4500 : 0,
                status: state.refunded ? 'refunded' : 'processed',
                statusDetail: 'accredited',
                methodId: 'debvisa',
                methodType: 'debit_card',
                installments: 1,
                last4: '1234',
              }
            : null,
        }),
      ),
    } as unknown as PointOrdersProvider;
    const registry = { for: jest.fn().mockResolvedValue(provider) };
    const transport = {
      request: jest.fn(() =>
        Promise.resolve({
          status: 200,
          headers: {},
          body: {
            id: Number(paymentId),
            status: state.refunded ? 'refunded' : 'approved',
            status_detail: state.refunded ? 'refunded' : 'accredited',
            transaction_amount: 45,
            transaction_amount_refunded: state.refunded ? 45 : 0,
            collector_id: 123456,
            live_mode: false,
            currency_id: 'BRL',
            captured: true,
            payment_type_id: 'debit_card',
            payment_method_id: 'debvisa',
            authorization_code: '123456',
            installments: 1,
            external_reference: charge.id,
            card: { last_four_digits: '1234' },
            transaction_details: { acquirer_reference: '123456' },
          },
        }),
      ),
    };
    const pix = new MercadoPagoPixClient(
      {
        accessToken: 'TEST-local-fixture-only',
        accountRef: '123456',
        environment: 'sandbox',
        notificationUrl: 'https://mawall.invalid/callback',
      },
      transport,
    );
    const pixRegistry = {
      for: () => Promise.resolve(pix),
      availableFor: () => Promise.resolve(true),
    };
    const audit = new AuditLogService(prisma);
    const settingsState = {
      blockBillRequestWithPendingProduction: false,
      allowCourtesy: false,
      requireCourtesyReason: true,
      requireOpenCashRegisterForPayments: false,
      allowPartialPayments: true,
      allowOverpayment: false,
      allowDiscounts: true,
      requireDiscountReason: false,
      defaultDiscountLimitPercent: 100,
      serviceFeePercent: 0,
    };
    const settings = {
      ensureBranchSettings: () => Promise.resolve(settingsState),
      getBranchSettings: () => Promise.resolve(settingsState),
      getRegionalization: () =>
        Promise.resolve({
          tenantId,
          branchId,
          timeZone: 'America/Sao_Paulo',
          currency: 'BRL',
          locale: 'pt-BR',
        }),
    };
    const bills = new BillsService(
      prisma,
      audit,
      { emitToBranch: jest.fn(), emitToSession: jest.fn() } as never,
      settings as never,
      { consumeOrderItemsAtTiming: jest.fn() } as never,
      { holdWithin: jest.fn(), lockEntryForCompensation: jest.fn() } as never,
      NOOP_DOMAIN_EVENTS,
      new IdempotencyService(prisma),
    );
    const pagseguro = new PagSeguroClient(new ConfigService({}), transport);
    const refunds = new RefundIntentService(
      prisma,
      pagseguro,
      bills,
      harness.tenantContext,
      pixRegistry,
      registry,
    );
    const alerts = new OperationalAlertsService(
      prisma,
      audit,
      { emitToBranch: jest.fn() } as never,
      settings as never,
    );
    const charges = new PaymentChargesService(
      prisma,
      pagseguro,
      bills,
      harness.tenantContext,
      refunds,
      pixRegistry,
      undefined,
      undefined,
      undefined,
      alerts,
      registry,
      audit,
    );
    const review = new TerminalOrderReviewService(
      prisma,
      charges,
      refunds,
      audit,
      registry,
    );
    const controller = new PaymentsController(
      charges,
      new IdempotencyService(prisma),
      { require: jest.fn() } as never,
      undefined,
      prisma,
      refunds,
      undefined,
      review,
    );
    return {
      bill,
      charge,
      paymentId,
      state,
      provider,
      registry,
      search,
      refundOrder,
      transport,
      bills,
      refunds,
      charges,
      review,
      controller,
      settingsState,
    };
  }
  const row = (id: string) =>
    prisma.paymentCharge.findFirstOrThrow({
      where: { tenantId, branchId, id },
    });
  const records = (billId: string) =>
    prisma.externalPaymentRecord.findMany({
      where: { tenantId, branchId, billId },
    });
  const assertCommandReceipt = async (
    key: string,
    scope: string,
    chargeId: string,
  ) => {
    const receipts = await prisma.idempotencyKey.findMany({
      where: { tenantId, key },
    });
    expect(receipts).toEqual([
      expect.objectContaining({
        scope: `branch:${branchId}:${scope}`,
        status: 'COMPLETED',
        resourceType: 'PaymentCharge',
        resourceId: chargeId,
      }),
    ]);
  };
  const openAlert = (chargeId: string) =>
    prisma.operationalAlert.create({
      data: {
        tenantId,
        branchId,
        type: PAYMENT_CHARGE_STUCK,
        severity: 'CRITICAL',
        title: 'Late capture',
        message: 'Requires review',
        entity: 'PaymentCharge',
        entityId: chargeId,
      },
    });
  const activeAlerts = (chargeId: string) =>
    prisma.operationalAlert.count({
      where: {
        tenantId,
        branchId,
        entity: 'PaymentCharge',
        entityId: chargeId,
        status: { in: ['OPEN', 'ACKNOWLEDGED'] },
      },
    });

  ti(
    '[S52/S54] provider approval wins either verdict and replay records one payment',
    async () => {
      const f = await setup();
      f.state.paid = true;
      const key = randomUUID();
      const result = await f.controller.reviewTerminalCharge(
        user,
        f.charge.id,
        { verdict: 'not_approved_on_device' },
        key,
      );
      expect(result.phase).toBe('SETTLED');
      expect(await records(f.bill.id)).toHaveLength(1);
      f.state.searchFailure = true;
      expect(
        (
          await f.controller.reviewTerminalCharge(
            user,
            f.charge.id,
            { verdict: 'not_approved_on_device' },
            key,
          )
        ).phase,
      ).toBe('SETTLED');
      expect(await records(f.bill.id)).toHaveLength(1);
      await assertCommandReceipt(
        key,
        'payment.terminal-charge.review',
        f.charge.id,
      );
    },
  );
  ti(
    '[S53] reported approval without a provider payment remains PENDING',
    async () => {
      const f = await setup();
      expect(
        (
          await f.controller.reviewTerminalCharge(
            user,
            f.charge.id,
            { verdict: 'approved_on_device' },
            randomUUID(),
          )
        ).phase,
      ).toBe('REVIEW_SEARCHING');
      expect((await row(f.charge.id)).status).toBe('PENDING');
      expect(await records(f.bill.id)).toHaveLength(0);
    },
  );
  ti(
    '[S55] not approved releases only after successful search and preserves watch',
    async () => {
      const f = await setup();
      expect(
        (
          await f.controller.reviewTerminalCharge(
            user,
            f.charge.id,
            { verdict: 'not_approved_on_device' },
            randomUUID(),
          )
        ).phase,
      ).toBe('RELEASED');
      expect(
        (await row(f.charge.id)).terminalWatchUntil!.getTime(),
      ).toBeGreaterThan(Date.now() + 86300000);
      expect(
        await prisma.auditLog.count({
          where: {
            tenantId,
            branchId,
            action: 'payment.terminal_charge.reviewed',
          },
        }),
      ).toBe(1);
    },
  );
  ti('provider outage cannot release a pending charge', async () => {
    const f = await setup();
    f.state.searchFailure = true;
    await expect(
      f.controller.reviewTerminalCharge(
        user,
        f.charge.id,
        { verdict: 'not_approved_on_device' },
        randomUUID(),
      ),
    ).rejects.toThrow();
    expect((await row(f.charge.id)).status).toBe('PENDING');
  });
  ti('foreign branch and changed account fail without mutation', async () => {
    const f = await setup();
    await expect(
      f.review.prepare({ ...user, branchId: randomUUID() }, f.charge.id),
    ).rejects.toThrow();
    f.registry.for.mockResolvedValue({ ...f.provider, accountRef: 'other' });
    await expect(f.review.prepare(user, f.charge.id)).rejects.toThrow();
    expect(f.search).not.toHaveBeenCalled();
  });
  ti('ambiguous provider captures remain held', async () => {
    const f = await setup();
    f.state.paid = true;
    f.state.duplicate = true;
    await expect(
      f.controller.reviewTerminalCharge(
        user,
        f.charge.id,
        { verdict: 'not_approved_on_device' },
        randomUUID(),
      ),
    ).rejects.toThrow();
    expect((await row(f.charge.id)).status).toBe('PENDING');
  });
  ti(
    '[S63] late adoption uses normal settlement once and preserves branch scope',
    async () => {
      const f = await setup(true);
      await openAlert(f.charge.id);
      const key = randomUUID();
      expect(
        (await f.controller.adoptLateTerminalPayment(user, f.charge.id, key))
          .phase,
      ).toBe('SETTLED');
      expect(
        (await f.controller.adoptLateTerminalPayment(user, f.charge.id, key))
          .phase,
      ).toBe('SETTLED');
      expect(await records(f.bill.id)).toHaveLength(1);
      expect(await activeAlerts(f.charge.id)).toBe(0);
      await assertCommandReceipt(
        key,
        'payment.terminal-charge.late-adopt',
        f.charge.id,
      );
    },
  );
  ti('adoption refuses a paid/closed target without rearming', async () => {
    const f = await setup(true);
    await prisma.bill.update({
      where: { id: f.bill.id },
      data: { status: 'CLOSED', closedAt: new Date() },
    });
    await expect(
      f.controller.adoptLateTerminalPayment(user, f.charge.id, randomUUID()),
    ).rejects.toThrow();
    expect((await row(f.charge.id)).status).toBe('CANCELLED');
  });
  ti(
    '[S63/S65] queued late refund blocks adoption, 201 stays pending, GET confirmation completes without invented ledger',
    async () => {
      const f = await setup(true);
      await openAlert(f.charge.id);
      const key = randomUUID();
      const result = await f.controller.refundLateTerminalPayment(
        user,
        f.charge.id,
        { reason: 'Cliente recebeu outro meio' },
        key,
      );
      expect(result.queued).toBe(true);
      expect(
        await f.controller.refundLateTerminalPayment(
          user,
          f.charge.id,
          { reason: 'Cliente recebeu outro meio' },
          key,
        ),
      ).toEqual(result);
      await assertCommandReceipt(
        key,
        'payment.terminal-charge.late-refund',
        f.charge.id,
      );
      expect(
        (
          await listChargesNeedingAttention(prisma, user, {
            page: 1,
            limit: 10,
            kind: 'REFUND_IN_FLIGHT',
          })
        ).data.map((charge) => charge.id),
      ).toContain(f.charge.id);
      await expect(
        f.controller.adoptLateTerminalPayment(user, f.charge.id, randomUUID()),
      ).rejects.toThrow();
      await f.refunds.processDue();
      expect(f.refundOrder).toHaveBeenCalledWith({
        orderId: f.charge.terminalIntentId,
        idempotencyKey: `refund-intent:${result.refundIntentId}`,
      });
      expect(
        (
          await prisma.refundIntent.findFirstOrThrow({
            where: { tenantId, id: result.refundIntentId },
          })
        ).status,
      ).toBe('RETRYING');
      expect(await activeAlerts(f.charge.id)).toBe(1);
      f.state.refunded = true;
      await prisma.refundIntent.update({
        where: { id: result.refundIntentId },
        data: { nextAttemptAt: new Date(0) },
      });
      await f.refunds.processDue();
      expect(
        (
          await prisma.refundIntent.findFirstOrThrow({
            where: { tenantId, id: result.refundIntentId },
          })
        ).status,
      ).toBe('SUCCEEDED');
      expect(f.refundOrder).toHaveBeenCalledTimes(1);
      expect(await records(f.bill.id)).toHaveLength(0);
      expect(await prisma.paymentReversal.count({ where: { tenantId } })).toBe(
        0,
      );
      expect((await f.review.view(user, f.charge.id)).phase).toBe('REFUNDED');
      expect(await activeAlerts(f.charge.id)).toBe(0);
      expect(
        await f.charges.settleFromTerminalOrderNotice(
          f.charge.terminalIntentId!,
          '123456',
        ),
      ).toBe('OK');
      // A reconsulta tambem pode repetir um retrato anterior depois do estorno.
      f.state.refunded = false;
      expect(
        await f.charges.settleFromTerminalOrderNotice(
          f.charge.terminalIntentId!,
          '123456',
        ),
      ).toBe('OK');
      expect((await row(f.charge.id)).settleError).toBeNull();
      expect((await f.review.view(user, f.charge.id)).phase).toBe('REFUNDED');
      expect(
        (
          await listChargesNeedingAttention(prisma, user, {
            page: 1,
            limit: 10,
          })
        ).data,
      ).toHaveLength(0);
      expect(await records(f.bill.id)).toHaveLength(0);
      expect(await activeAlerts(f.charge.id)).toBe(0);
    },
  );
  ti(
    '[S67] live terminal blocks discount and service fee total changes',
    async () => {
      const f = await setup();
      await expect(
        f.bills.applyDiscount(user, f.bill.id, { discountCents: 100 }),
      ).rejects.toMatchObject({
        response: { code: 'TERMINAL_CHARGE_LIVE_LOCK' },
      });
      await prisma.bill.update({
        where: { id: f.bill.id },
        data: { status: 'OPEN' },
      });
      f.settingsState.serviceFeePercent = 10;
      await expect(
        f.bills.requestPayment(user, f.bill.id, {}),
      ).rejects.toMatchObject({
        response: { code: 'TERMINAL_CHARGE_LIVE_LOCK' },
      });
      expect(
        (
          await prisma.bill.findFirstOrThrow({
            where: { tenantId, id: f.bill.id },
          })
        ).totalCents,
      ).toBe(4500);
    },
  );

  ti('competing adopt and refund decisions cannot both commit', async () => {
    const f = await setup(true);
    const proof = await f.review.prepare(user, f.charge.id);
    const outcomes = await Promise.allSettled([
      prisma.$transaction((tx) => f.review.adoptWithin(tx, user, proof)),
      prisma.$transaction((tx) =>
        f.review.refundWithin(tx, user, proof, 'Duplicate operator decision'),
      ),
    ]);
    expect(
      outcomes.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const changed = await row(f.charge.id);
    const refundCount = await prisma.refundIntent.count({
      where: { tenantId, branchId, paymentChargeId: f.charge.id },
    });
    expect(
      changed.status === 'PENDING' ? refundCount === 0 : refundCount === 1,
    ).toBe(true);
  });

  ti(
    'orphan order reference is read at provider before atomic link and refund journal',
    async () => {
      const f = await setup(true);
      await prisma.paymentCharge.update({
        where: { id: f.charge.id },
        data: { terminalIntentId: null },
      });
      await expect(
        f.controller.refundLateTerminalPayment(
          user,
          f.charge.id,
          { reason: 'Refund orphan' },
          randomUUID(),
        ),
      ).rejects.toMatchObject({
        response: { code: 'TERMINAL_ORDER_REFERENCE_REQUIRED' },
      });
      await expect(
        f.controller.refundLateTerminalPayment(
          user,
          f.charge.id,
          { reason: 'Refund orphan', orderId: 'ORDforeign' },
          randomUUID(),
        ),
      ).rejects.toMatchObject({
        response: { code: 'TERMINAL_REVIEW_IDENTITY_MISMATCH' },
      });
      const result = await f.controller.refundLateTerminalPayment(
        user,
        f.charge.id,
        { reason: 'Refund orphan', orderId: f.charge.terminalIntentId! },
        randomUUID(),
      );
      expect(result.queued).toBe(true);
      expect((await row(f.charge.id)).terminalIntentId).toBe(
        f.charge.terminalIntentId,
      );
      expect(
        await prisma.refundIntent.count({
          where: { tenantId, branchId, paymentChargeId: f.charge.id },
        }),
      ).toBe(1);
      expect(f.refundOrder).not.toHaveBeenCalled();
    },
  );

  ti(
    '[S65] orphan adoption retains verified order reference for subsequent settled refund exactly once',
    async () => {
      const f = await setup(true);
      await prisma.paymentCharge.update({
        where: { id: f.charge.id },
        data: { terminalIntentId: null },
      });
      await expect(
        f.controller.adoptLateTerminalPayment(user, f.charge.id, randomUUID()),
      ).rejects.toMatchObject({
        response: { code: 'TERMINAL_ORDER_REFERENCE_REQUIRED' },
      });
      await f.controller.adoptLateTerminalPayment(
        user,
        f.charge.id,
        randomUUID(),
        { orderId: f.charge.terminalIntentId! },
      );
      const queued = await f.refunds.createForManualCharge({
        tenantId,
        branchId,
        paymentChargeId: f.charge.id,
        reason: 'Full return',
        createdBy: user.sub,
      });
      await f.refunds.processDue();
      expect(f.refundOrder).toHaveBeenCalledTimes(1);
      f.state.refunded = true;
      await prisma.refundIntent.update({
        where: { id: queued.intent.id },
        data: { nextAttemptAt: new Date(0) },
      });
      await f.refunds.processDue();
      await f.refunds.processDue();
      expect(
        (
          await prisma.refundIntent.findFirstOrThrow({
            where: { tenantId, id: queued.intent.id },
          })
        ).status,
      ).toBe('SUCCEEDED');
      expect(
        await prisma.paymentReversal.count({
          where: { tenantId, branchId, billId: f.bill.id },
        }),
      ).toBe(1);
      expect((await row(f.charge.id)).terminalOrderStatus).toBe('refunded');
      expect(await records(f.bill.id)).toHaveLength(1);
    },
  );

  ti(
    'live reload finds pending charges by bill and excludes settled history',
    async () => {
      const f = await setup();
      await prisma.paymentCharge.update({
        where: { id: f.charge.id },
        data: { terminalOrderStatus: 'at_terminal' },
      });
      expect(
        (await f.review.live(user, f.bill.id)).charges.map(
          (charge) => charge.chargeId,
        ),
      ).toEqual([f.charge.id]);
      expect((await f.review.live(user, randomUUID())).charges).toHaveLength(0);
      await prisma.paymentCharge.update({
        where: { id: f.charge.id },
        data: { status: 'SETTLED', settledAt: new Date(), paidAt: new Date() },
      });
      expect((await f.review.live(user, f.bill.id)).charges).toHaveLength(0);
    },
  );
  ti(
    'manual reversal cannot race the Orders refund between PSP preflight and response',
    async () => {
      const f = await setup(true);
      await f.controller.adoptLateTerminalPayment(
        user,
        f.charge.id,
        randomUUID(),
      );
      const [payment] = await records(f.bill.id);
      const queued = await f.refunds.createForManualCharge({
        tenantId,
        branchId,
        paymentChargeId: f.charge.id,
        reason: 'Return',
        createdBy: user.sub,
      });
      f.refundOrder.mockImplementationOnce(async () => {
        await expect(
          f.bills.reversePayment(
            user,
            f.bill.id,
            payment.id,
            {
              kind: 'REFUND',
              amountCents: 4500,
              reason: 'Concurrent manual reversal',
              providerReference: 'manual-proof',
            },
            randomUUID(),
          ),
        ).rejects.toMatchObject({
          response: { code: 'TERMINAL_REFUND_IN_PROGRESS' },
        });
        return 'REFUND_REQUESTED';
      });
      await f.refunds.processDue();
      expect(f.refundOrder).toHaveBeenCalledTimes(1);
      expect(
        await prisma.paymentReversal.count({ where: { tenantId, branchId } }),
      ).toBe(0);
      f.state.refunded = true;
      await prisma.refundIntent.update({
        where: { id: queued.intent.id },
        data: { nextAttemptAt: new Date(0) },
      });
      await f.refunds.processDue();
      expect(
        await prisma.paymentReversal.count({ where: { tenantId, branchId } }),
      ).toBe(1);
      expect(
        (
          await prisma.refundIntent.findFirstOrThrow({
            where: { tenantId, branchId, id: queued.intent.id },
          })
        ).status,
      ).toBe('SUCCEEDED');
    },
  );
  ti(
    'provider-confirmed refund still compensates once when the Orders journal is in dead letter',
    async () => {
      const f = await setup(true);
      await f.controller.adoptLateTerminalPayment(
        user,
        f.charge.id,
        randomUUID(),
      );
      const queued = await f.refunds.createForManualCharge({
        tenantId,
        branchId,
        paymentChargeId: f.charge.id,
        reason: 'Return',
        createdBy: user.sub,
      });
      await prisma.refundIntent.update({
        where: { id: queued.intent.id },
        data: {
          status: 'DEAD_LETTER',
          deadLetteredAt: new Date(),
          attempts: 8,
        },
      });
      f.state.refunded = true;
      expect(
        await f.charges.settleFromTerminalOrderNotice(
          f.charge.terminalIntentId!,
          '123456',
        ),
      ).toBe('OK');
      expect(
        await f.charges.settleFromTerminalOrderNotice(
          f.charge.terminalIntentId!,
          '123456',
        ),
      ).toBe('OK');
      expect(
        await prisma.paymentReversal.count({ where: { tenantId, branchId } }),
      ).toBe(1);
      expect(f.refundOrder).not.toHaveBeenCalled();
      expect((await row(f.charge.id)).settleError).toBeNull();
    },
  );
  ti(
    'attention and recovery surface include closed late captures and exclude another branch',
    async () => {
      const f = await setup(true);
      expect(
        (
          await listChargesNeedingAttention(prisma, user, {
            page: 1,
            limit: 10,
          })
        ).data[0].attention,
      ).toBe('TERMINAL_LATE_PAYMENT');
      expect((await f.review.live(user)).charges).toHaveLength(1);
      expect(
        (await f.review.live({ ...user, branchId: randomUUID() })).charges,
      ).toHaveLength(0);
    },
  );
});
