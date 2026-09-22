import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  OrderChannel,
  PaymentChargeRail,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { Client } from 'pg';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { PAYMENT_ACCOUNT_MISMATCH_MARKER } from '../payments/payment-account-mismatch';
import { PAYMENT_METHOD_UNRESOLVED_MARKER } from '../payments/payment-method-unresolved';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { PublicOrderInboxService } from './public-order-inbox.service';

jest.setTimeout(60_000);

const REFUSALS = [
  { refusal: 'ACCOUNT_MISMATCH', marker: PAYMENT_ACCOUNT_MISMATCH_MARKER },
  { refusal: 'METHOD_UNRESOLVED', marker: PAYMENT_METHOD_UNRESOLVED_MARKER },
] as const;

describe.each(REFUSALS)(
  '$refusal preserves payment authority',
  ({ refusal, marker }) => {
    const harness = new TenantIntegrationHarness();
    const tenantId = randomUUID();
    const branchId = randomUUID();
    const fixture = {
      runInTenant: <T>(callback: () => T) =>
        harness.runInTenant(tenantId, callback),
    };
    const ti = defineTenantIntegrationTest(() => fixture);
    let prisma: PrismaService;
    let refusalPrisma: PrismaService;
    let locker: Client;
    let databaseName: string;
    let inbox: PublicOrderInboxService;
    let events: DomainEventsService;
    const emitToBranch = jest.fn();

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
      databaseName = disposableDb;
      prisma = harness.createPrisma(configService(databaseUrl));
      refusalPrisma = harness.createPrisma(configService(databaseUrl));
      locker = new Client({ connectionString: databaseUrl });
      await Promise.all([
        prisma.onModuleInit(),
        refusalPrisma.onModuleInit(),
        locker.connect(),
      ]);
      await harness.createTenant(prisma, {
        data: { id: tenantId, name: 'Account mismatch proof', slug: tenantId },
      });
      await fixture.runInTenant(() =>
        prisma.branch.create({
          data: {
            id: branchId,
            tenantId,
            name: 'Proof branch',
            slug: branchId,
          },
        }),
      );
      events = new DomainEventsService(
        refusalPrisma,
        configService(databaseUrl),
      );
      inbox = new PublicOrderInboxService(
        refusalPrisma,
        {} as never,
        { emitToBranch } as never,
        new AuditLogService(refusalPrisma),
        {} as never,
        {} as never,
        {} as never,
        events,
      );
    });

    beforeEach(() => emitToBranch.mockClear());

    afterAll(async () => {
      await locker?.end();
      if (prisma) {
        await fixture.runInTenant(async () => {
          await prisma.outboxEvent.deleteMany({ where: { tenantId } });
          await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
          await prisma.auditLog.deleteMany({ where: { tenantId } });
          await prisma.paymentCharge.deleteMany({ where: { tenantId } });
          await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
          await prisma.branch.deleteMany({ where: { tenantId } });
          await prisma.tenant.deleteMany({ where: { id: tenantId } });
        });
        await prisma.onModuleDestroy();
      }
      await refusalPrisma?.onModuleDestroy();
    });

    ti(
      'refuses a proven unpaid mismatch once and preserves the durable replay',
      async () => {
        const { ticketId, chargeId } = await seedMismatch();
        await expect(refuse(ticketId, chargeId)).resolves.toBe(true);
        await expect(refuse(ticketId, chargeId)).resolves.toBe(true);
        const ticket = await readTicket(ticketId);
        expect(ticket.status).toBe(PublicOrderTicketStatus.REJECTED);
        expect(emitToBranch).toHaveBeenCalledTimes(1);
        expect(
          await prisma.auditLog.count({
            where: {
              tenantId,
              branchId,
              entityId: ticketId,
              action: 'public_order.rejected',
            },
          }),
        ).toBe(1);
        expect(
          await prisma.eventStoreEntry.count({
            where: {
              tenantId,
              branchId,
              aggregateId: ticketId,
              eventType: 'public_order.rejected',
            },
          }),
        ).toBe(1);
        expect(
          await prisma.outboxEvent.count({
            where: {
              tenantId,
              branchId,
              aggregateId: ticketId,
              eventType: 'public_order.rejected',
            },
          }),
        ).toBe(1);
      },
    );

    ti(
      'rolls back refusal and audit if the durable event cannot be recorded',
      async () => {
        const { ticketId, chargeId } = await seedMismatch();
        const failure = jest
          .spyOn(events, 'appendWithin')
          .mockRejectedValueOnce(new Error('outbox unavailable'));
        try {
          await expect(refuse(ticketId, chargeId)).rejects.toThrow(
            'outbox unavailable',
          );
        } finally {
          failure.mockRestore();
        }
        expect((await readTicket(ticketId)).status).toBe(
          PublicOrderTicketStatus.PENDING_REVIEW,
        );
        expect(emitToBranch).not.toHaveBeenCalled();
        expect(
          await prisma.auditLog.count({
            where: { tenantId, branchId, entityId: ticketId },
          }),
        ).toBe(0);
        expect(
          await prisma.eventStoreEntry.count({
            where: { tenantId, branchId, aggregateId: ticketId },
          }),
        ).toBe(0);
        expect(
          await prisma.outboxEvent.count({
            where: { tenantId, branchId, aggregateId: ticketId },
          }),
        ).toBe(0);
      },
    );

    ti(
      'does not reject when the same payment is already confirmed',
      async () => {
        const { ticketId, chargeId } = await seedMismatch();
        await confirmPayment(chargeId);
        await expect(refuse(ticketId, chargeId)).resolves.toBe(false);
        expect((await readTicket(ticketId)).status).toBe(
          PublicOrderTicketStatus.PENDING_REVIEW,
        );
        expect(emitToBranch).not.toHaveBeenCalled();
      },
    );

    ti(
      're-reads payment after waiting for the ticket lock instead of rejecting a paid ticket',
      async () => {
        const { ticketId, chargeId } = await seedMismatch();
        await locker.query('BEGIN');
        await locker.query(
          'SELECT "id" FROM "PublicOrderTicket" WHERE "tenantId" = $1 AND "branchId" = $2 AND "id" = $3 FOR UPDATE',
          [tenantId, branchId, ticketId],
        );
        // Real PostgreSQL lock wait, not a mock or a timing guess. The refusal
        // sees FAILED before it blocks; payment commits while the lock is held.
        const pendingRefusal = refuse(ticketId, chargeId);
        const observedRefusal = Promise.allSettled([pendingRefusal]);
        try {
          await waitForDatabaseLockWaiter(locker, databaseName);
          await confirmPayment(chargeId);
        } finally {
          await locker.query('COMMIT');
        }
        const [outcome] = await observedRefusal;
        expect(outcome).toEqual({ status: 'fulfilled', value: false });
        expect((await readTicket(ticketId)).status).toBe(
          PublicOrderTicketStatus.PENDING_REVIEW,
        );
        expect(emitToBranch).not.toHaveBeenCalled();
        expect(
          await prisma.auditLog.count({
            where: {
              tenantId,
              branchId,
              entityId: ticketId,
              action: 'public_order.rejected',
            },
          }),
        ).toBe(0);
      },
    );

    function refuse(ticketId: string, chargeId: string) {
      return inbox.recusarPorContaPagamentoIncompativel(
        tenantId,
        branchId,
        ticketId,
        chargeId,
        refusal,
      );
    }

    function readTicket(ticketId: string) {
      return prisma.publicOrderTicket.findFirstOrThrow({
        where: { tenantId, branchId, id: ticketId },
      });
    }

    function confirmPayment(chargeId: string) {
      return prisma.paymentCharge.updateMany({
        where: { tenantId, branchId, id: chargeId },
        data: {
          status: 'PAID',
          paidAt: new Date(),
          providerChargeId: `mp-${chargeId}`,
          settleError: null,
        },
      });
    }

    async function seedMismatch() {
      const ticketId = randomUUID();
      const chargeId = randomUUID();
      await prisma.publicOrderTicket.create({
        data: {
          id: ticketId,
          tenantId,
          branchId,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomUUID(),
          channel: OrderChannel.TAKEAWAY,
          customerName: 'Payment authority proof',
          customerPhone: '11900000000',
          itemsSnapshot: [],
          subtotalCents: 100,
          totalCents: 100,
          menuEtag: 'proof',
          expiresAt: new Date(Date.now() + 3_600_000),
          sourceIpHash: 'proof',
          paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
          releasedToStoreAt: null,
        },
      });
      await prisma.paymentCharge.create({
        data: {
          id: chargeId,
          tenantId,
          branchId,
          publicOrderTicketId: ticketId,
          provider: 'mercadopago',
          rail: PaymentChargeRail.CARD,
          environment: 'production',
          accountRef: 'proof-account',
          amountCents: 100,
          status: 'FAILED',
          settleError: marker,
          createdBy: 'proof',
        },
      });
      return { ticketId, chargeId };
    }
  },
);

async function waitForDatabaseLockWaiter(client: Client, databaseName: string) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const result = await client.query<{ waiters: number }>(
      `SELECT COUNT(*)::int AS "waiters" FROM pg_stat_activity
       WHERE datname = $1 AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`,
      [databaseName],
    );
    if ((result.rows[0]?.waiters ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Refusal did not wait for the ticket authority lock');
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
