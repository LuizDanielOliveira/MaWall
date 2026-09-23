import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { listChargesNeedingAttention } from './payment-attention.query';

jest.setTimeout(60_000);

describe('payment attention: persisted refund identity after dismissed alert', () => {
  const harness = new TenantIntegrationHarness();
  const tenants: string[] = [];
  let prisma: PrismaService;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(
      new ConfigService({
        DATABASE_URL: databaseUrl,
        DATABASE_POOL_SIZE: 4,
        NODE_ENV: 'test',
        TENANT_GUARD_MODE: 'enforce',
      }),
    );
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    if (!prisma) return;
    for (const tenantId of tenants) {
      await harness.runInTenant(tenantId, async () => {
        await prisma.operationalAlert.deleteMany({ where: { tenantId } });
        await prisma.refundIntent.deleteMany({ where: { tenantId } });
        await prisma.paymentCharge.deleteMany({ where: { tenantId } });
        await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
    await prisma.onModuleDestroy();
  });

  async function tenant() {
    const tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Attention fixture',
        slug: `attention-${tenantId}`,
      },
    });
    tenants.push(tenantId);
    return tenantId;
  }

  async function seed(tenantId: string) {
    return harness.runInTenant(tenantId, async () => {
      const branch = await prisma.branch.create({
        data: { tenantId, name: 'Attention branch', slug: randomUUID() },
      });
      const ticket = await prisma.publicOrderTicket.create({
        data: {
          tenantId,
          branchId: branch.id,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomUUID(),
          channel: 'TAKEAWAY',
          customerName: 'Fixture',
          customerPhone: '11999990000',
          paymentIntent: 'PIX_ONLINE',
          itemsSnapshot: [],
          subtotalCents: 100,
          totalCents: 100,
          menuEtag: 'fixture',
          expiresAt: new Date(),
          sourceIpHash: 'fixture',
        },
      });
      const charge = await prisma.paymentCharge.create({
        data: {
          tenantId,
          branchId: branch.id,
          publicOrderTicketId: ticket.id,
          provider: 'mercadopago',
          amountCents: 100,
          status: 'EXPIRED',
          createdBy: 'fixture',
        },
      });
      const intent = await prisma.refundIntent.create({
        data: {
          tenantId,
          branchId: branch.id,
          publicOrderTicketId: ticket.id,
          paymentChargeId: charge.id,
          commandId: randomUUID(),
          reason: 'Isolated review fixture',
          amountCents: 100,
          provider: 'mercadopago',
          createdBy: 'fixture',
          status: 'DEAD_LETTER',
          deadLetteredAt: new Date(),
          attempts: 8,
        },
      });
      const alert = await prisma.operationalAlert.create({
        data: {
          tenantId,
          branchId: branch.id,
          severity: 'CRITICAL',
          status: 'DISMISSED',
          type: 'PAYMENT_REFUND_DEAD_LETTER',
          title: 'Fixture',
          message: 'Fixture',
          entity: 'RefundIntent',
          entityId: intent.id,
        },
      });
      return {
        tenantId,
        branchId: branch.id,
        chargeId: charge.id,
        intentId: intent.id,
        ticketId: ticket.id,
        alertId: alert.id,
      };
    });
  }

  function page(fixture: { tenantId: string; branchId: string }) {
    const user: JwtPayload = {
      sub: 'fixture',
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      email: 'fixture@example.test',
    };
    return harness.runInTenant(fixture.tenantId, () =>
      listChargesNeedingAttention(prisma, user, {
        kind: 'REFUND_DEAD_LETTER',
        page: 1,
        limit: 50,
      }),
    );
  }

  it('returns the exact intent for a ticket without bill, excludes other branches/tenants, and follows current state', async () => {
    const firstTenant = await tenant();
    const own = await seed(firstTenant);
    const otherBranch = await seed(firstTenant);
    const otherTenant = await seed(await tenant());
    for (const fixture of [own, otherBranch, otherTenant]) {
      const result = await page(fixture);
      expect(result.total).toBe(1);
      expect(result.data).toHaveLength(1);
      expect(result.data[0]).toMatchObject({
        id: fixture.chargeId,
        billId: null,
        publicOrderTicketId: fixture.ticketId,
        refundIntent: { id: fixture.intentId, status: 'DEAD_LETTER' },
        attention: 'REFUND_DEAD_LETTER',
      });
      expect(result.summary.byKind.REFUND_DEAD_LETTER).toBe(1);
    }
    await harness.runInTenant(own.tenantId, () =>
      prisma.refundIntent.updateMany({
        where: {
          tenantId: own.tenantId,
          branchId: own.branchId,
          id: own.intentId,
        },
        data: { status: 'RETRYING', deadLetteredAt: null },
      }),
    );
    const refreshed = await page(own);
    expect(refreshed.total).toBe(0);
    expect(refreshed.data).toEqual([]);
    expect(refreshed.summary.byKind.REFUND_DEAD_LETTER).toBe(0);
    const alert = await harness.runInTenant(own.tenantId, () =>
      prisma.operationalAlert.findFirstOrThrow({
        where: {
          tenantId: own.tenantId,
          branchId: own.branchId,
          id: own.alertId,
        },
      }),
    );
    expect(alert.status).toBe('DISMISSED');
    expect((await page(otherBranch)).data[0].refundIntent?.id).toBe(
      otherBranch.intentId,
    );
    expect((await page(otherTenant)).data[0].refundIntent?.id).toBe(
      otherTenant.intentId,
    );
  });
});
