import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import {
  FocusNfeError,
  type FiscalIssuerPort,
} from './emission/focus-nfe.port';
import { FiscalEmailService } from './fiscal-email.service';

jest.setTimeout(60_000);
const EMAIL = 'cliente@example.com';
const KEY = 'fiscal-email-gesture';

describe('email fiscal com claim duravel e Focus fora da transacao', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let otherBranchId: string;
  let documentId: string;
  let actor: JwtPayload;
  const ti = defineTenantIntegrationTest(() => ({
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  }));

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database context is required');
    const values: Record<string, unknown> = {
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_SIZE: 5,
      NODE_ENV: 'test',
    };
    prisma = harness.createPrisma({
      get: (key: string, fallback?: unknown) => values[key] ?? fallback,
      getOrThrow: (key: string) => values[key],
    } as unknown as ConfigService);
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: { id: tenantId, name: 'Fiscal email', slug: `email-${tenantId}` },
    });
    await harness.runInTenant(tenantId, async () => {
      const branch = await prisma.branch.create({
        data: { tenantId, name: 'Principal', slug: `email-${randomUUID()}` },
      });
      branchId = branch.id;
      otherBranchId = (
        await prisma.branch.create({
          data: { tenantId, name: 'Outra', slug: `email-${randomUUID()}` },
        })
      ).id;
      const scope = { tenantId, branchId };
      await prisma.branchFiscalProfile.create({
        data: { ...scope, cnpj: '11222333000181', issuerCompanyRef: '42' },
      });
      const order = await prisma.order.create({
        data: {
          ...scope,
          channel: 'TAKEAWAY',
          createdBy: randomUUID(),
          totalCents: 100,
        },
      });
      const bill = await prisma.bill.create({
        data: {
          ...scope,
          orderId: order.id,
          channel: 'TAKEAWAY',
          totalCents: 100,
        },
      });
      const number = 100_000 + Math.floor(Math.random() * 800_000_000);
      documentId = randomUUID();
      await prisma.fiscalDocument.create({
        data: {
          ...scope,
          id: documentId,
          billId: bill.id,
          providerRef: `mw${documentId.replaceAll('-', '')}`,
          sefazEnvironment: 'HOMOLOGACAO',
          status: 'AUTHORIZED',
          totalCents: 100,
          presenceIndicator: 1,
          series: 1,
          number,
          accessKey: `3526101122233300018165001${String(number).padStart(9, '0')}1123456789`,
          authorizationProtocol: '135260000000001',
          authorizedAt: new Date(),
          cancellableUntil: new Date(Date.now() + 30 * 60_000),
        },
      });
    });
    actor = {
      sub: randomUUID(),
      tenantId,
      branchId,
      email: 'operator@mawall.invalid',
    };
  });

  afterEach(async () => {
    await harness.runInTenant(tenantId, async () => {
      await prisma.fiscalDocumentEvent.deleteMany({
        where: { tenantId, branchId },
      });
      await prisma.fiscalDocument.deleteMany({ where: { tenantId, branchId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId, branchId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });
  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  function setup() {
    const emailNfce = jest
      .fn<Promise<void>, unknown[]>()
      .mockImplementation(async () => {
        expect(prisma.hasAmbientTransaction()).toBe(false);
        // A rede so parte depois que o claim pode ser lido fora de transacao.
        expect(
          await prisma.idempotencyKey.count({
            where: {
              tenantId,
              branchId,
              scope: 'fiscal.email',
              status: 'IN_PROGRESS',
            },
          }),
        ).toBeGreaterThan(0);
      });
    const service = new FiscalEmailService(
      prisma,
      { emailNfce } as unknown as FiscalIssuerPort,
      { tokenFor: () => ({ token: 'test-only-company-token' }) },
      new IdempotencyService(prisma),
    );
    return { service, emailNfce };
  }

  ti(
    'concorrencia e replay normalizado fazem um envio e nenhum destinatario entra no journal',
    async () => {
      const f = setup();
      const results = await Promise.allSettled(
        Array.from({ length: 6 }, () =>
          f.service.send(actor, documentId, [EMAIL, EMAIL], KEY),
        ),
      );
      expect(results.some((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      expect(f.emailNfce).toHaveBeenCalledTimes(1);
      expect(
        await f.service.send(actor, documentId, [` ${EMAIL} `], KEY),
      ).toEqual({ queued: true });
      expect(f.emailNfce).toHaveBeenCalledTimes(1);
      const rows = await prisma.idempotencyKey.findMany({
        where: { tenantId, branchId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        status: 'COMPLETED',
        response: { queued: true },
        resourceId: documentId,
      });
      const events = await prisma.fiscalDocumentEvent.findMany({
        where: { tenantId, branchId, documentId },
      });
      expect(events).toHaveLength(1);
      expect(JSON.stringify({ rows, events })).not.toContain(EMAIL);
      expect(JSON.stringify({ rows, events })).not.toContain(
        'test-only-company-token',
      );
      await expect(
        f.service.send(actor, documentId, ['outro@example.com'], KEY),
      ).rejects.toThrow('payload diferente');
      expect(f.emailNfce).toHaveBeenCalledTimes(1);
    },
  );

  ti(
    'falha real no evento depois de Focus aceitar preserva claim; mesma chave nunca reenvia',
    async () => {
      const f = setup();
      // Fault injection no Postgres: actorId do evento e varchar(64). O claim
      // aceita o hash da identidade; o evento posterior deve falhar no banco.
      const faultActor = { ...actor, sub: 'x'.repeat(65) };
      await expect(
        f.service.send(faultActor, documentId, [EMAIL], KEY),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_EMAIL_UNKNOWN' },
      });
      const row = await prisma.idempotencyKey.findFirstOrThrow({
        where: { tenantId, branchId },
      });
      expect(row.status).toBe('IN_PROGRESS');
      expect(
        await prisma.fiscalDocumentEvent.count({
          where: { tenantId, branchId, documentId },
        }),
      ).toBe(0);
      await prisma.idempotencyKey.updateMany({
        where: { tenantId, branchId, id: row.id },
        data: {
          lockedAt: new Date(0),
          leaseExpiresAt: new Date(0),
          expiresAt: new Date(0),
        },
      });
      await expect(
        f.service.send(faultActor, documentId, [EMAIL], KEY),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_EMAIL_UNKNOWN' },
      });
      expect(f.emailNfce).toHaveBeenCalledTimes(1);
    },
  );

  ti('timeout do provedor nao libera a mesma chave para envio', async () => {
    const f = setup();
    f.emailNfce.mockRejectedValueOnce(new FocusNfeError('UNKNOWN_OUTCOME'));
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(
        f.service.send(actor, documentId, [EMAIL], KEY),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_EMAIL_UNKNOWN' },
      });
    }
    expect(f.emailNfce).toHaveBeenCalledTimes(1);
  });

  ti(
    'outra filial nao le a nota nem o receipt; outro operador tem gesto proprio',
    async () => {
      const f = setup();
      await f.service.send(actor, documentId, [EMAIL], KEY);
      await expect(
        f.service.send(
          { ...actor, branchId: otherBranchId },
          documentId,
          [EMAIL],
          KEY,
        ),
      ).rejects.toMatchObject({
        response: { code: 'FISCAL_DOCUMENT_NOT_FOUND' },
      });
      expect(f.emailNfce).toHaveBeenCalledTimes(1);
      await f.service.send(
        { ...actor, sub: randomUUID() },
        documentId,
        [EMAIL],
        KEY,
      );
      expect(f.emailNfce).toHaveBeenCalledTimes(2);
      expect(
        await prisma.idempotencyKey.count({ where: { tenantId, branchId } }),
      ).toBe(2);
    },
  );
});
