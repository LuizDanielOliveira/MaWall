import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  assertTerminalOrdersGrantWithin,
  TERMINAL_CERTIFICATION_CASES,
  type TerminalOrdersEvidence,
} from './terminal-orders-authorization';
import { TerminalOrdersGrantsService } from './terminal-orders-grants.service';
import { PaymentTerminalsOrdersService } from './payment-terminals-orders.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PointOrdersProvider } from './point-orders.port';

jest.setTimeout(60_000);

describe('Terminal Orders grants with real database and tenant enforcement', () => {
  let prisma: PrismaService;
  let service: TerminalOrdersGrantsService;
  let tenantId: string;
  let branchId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: (callback) => harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  const evidence: TerminalOrdersEvidence = {
    version: 1,
    environment: 'production',
    accountRef: '123456',
    testedAt: new Date(Date.now() - 3_600_000).toISOString(),
    cases: Object.fromEntries(
      TERMINAL_CERTIFICATION_CASES.map((key) => [
        key,
        `local-fixture/no-provider-proof/${key}`,
      ]),
    ) as TerminalOrdersEvidence['cases'],
  };
  const scope = () => ({
    tenantId,
    branchId,
    accountRef: '123456',
    environment: 'production',
  });
  const issue = () =>
    service.issue({
      ...scope(),
      actorId: 'local-fixture-admin',
      reason: 'Disposable database fixture only',
      evidence,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database context is required');
    const config = new ConfigService({
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_SIZE: 4,
      NODE_ENV: 'test',
      TENANT_GUARD_MODE: 'enforce',
      TERMINAL_ORDERS_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
    });
    prisma = harness.createPrisma(config);
    await prisma.onModuleInit();
    service = new TerminalOrdersGrantsService(
      prisma,
      new AuditLogService(prisma),
      config,
    );
  });
  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Local grant fixture',
        slug: `grant-${tenantId}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      const branch = await prisma.branch.create({
        data: { tenantId, name: 'Fixture', slug: randomUUID() },
      });
      branchId = branch.id;
      await prisma.paymentProviderAccount.create({
        data: {
          tenantId,
          branchId,
          provider: 'mercadopago',
          status: 'ACTIVE',
          credentialRef: 'local-disposable-fixture-not-a-provider-token',
          externalAccountRef: '123456',
          environment: 'production',
        },
      });
    });
  });
  afterEach(async () =>
    tenantFixture.runInTenant(async () => {
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.terminalOrdersGrant.deleteMany({ where: { tenantId } });
      await prisma.paymentTerminal.deleteMany({ where: { tenantId } });
      await prisma.paymentProviderAccount.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }),
  );
  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  function setupHarness(mode: 'PDV' | 'STANDALONE' = 'PDV') {
    const device = {
      id: 'LOCAL__FIXTURE',
      operatingMode: mode,
      storeId: null,
      posId: null,
      externalPosId: null,
    };
    const listTerminals = jest
      .fn()
      .mockResolvedValue({ terminals: [device], total: 1 });
    const setOperatingMode = jest.fn().mockResolvedValue(undefined);
    const provider = {
      environment: 'sandbox',
      accountRef: '123456',
      listTerminals,
      setOperatingMode,
    } as unknown as PointOrdersProvider;
    const registry = { for: jest.fn().mockResolvedValue(provider) };
    const terminals = new PaymentTerminalsOrdersService(
      prisma,
      registry,
      new ConfigService({ NODE_ENV: 'test', TERMINAL_ORDERS: 'true' }),
      harness.tenantContext,
      new AuditLogService(prisma),
    );
    const user = { sub: 'local-operator', tenantId, branchId } as JwtPayload;
    return {
      terminals,
      user,
      device,
      provider,
      listTerminals,
      setOperatingMode,
    };
  }

  ti(
    'Orders pairing stays out of service until provider verification and does not call the legacy protocol',
    async () => {
      const h = setupHarness();
      const paired = await h.terminals.pair(h.user, {
        deviceId: h.device.id,
        label: 'Local terminal',
        family: 'SMART',
      });
      const id = paired.terminals[0].publicId;
      expect(paired.terminals[0].inService).toBe(false);
      expect(h.setOperatingMode).not.toHaveBeenCalled();
      const ready = await h.terminals.verify(h.user, id);
      expect(ready.terminals[0]).toMatchObject({
        inService: true,
        readiness: 'READY',
        setupInProgress: false,
      });
      const changedFamily = await h.terminals.update(h.user, id, {
        family: 'PRO',
      });
      expect(changedFamily.terminals[0]).toMatchObject({
        family: 'PRO',
        inService: false,
      });
      const verifiedAgain = await h.terminals.verify(h.user, id);
      expect(verifiedAgain.terminals[0].inService).toBe(true);
      const available = await h.terminals.available(h.user);
      expect(available.terminals).toEqual([
        {
          publicId: id,
          label: 'Local terminal',
          family: 'PRO',
          isDefault: false,
          readiness: 'READY',
        },
      ]);
      expect(
        (await h.terminals.available({ ...h.user, branchId: randomUUID() }))
          .terminals,
      ).toEqual([]);
      await expect(
        h.terminals.verify({ ...h.user, branchId: randomUUID() }, id),
      ).rejects.toThrow('nao encontrada');
    },
  );

  ti(
    'setup lease blocks concurrent verification and unpair while a mode request is in flight',
    async () => {
      const h = setupHarness();
      const paired = await h.terminals.pair(h.user, {
        deviceId: h.device.id,
        label: 'Local terminal',
        family: 'SMART',
      });
      const id = paired.terminals[0].publicId;
      let continueMode!: () => void;
      let modeStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        modeStarted = resolve;
      });
      h.setOperatingMode.mockImplementation(() => {
        modeStarted();
        return new Promise<void>((resolve) => {
          continueMode = resolve;
        });
      });
      const setup = h.terminals.setup(h.user, id);
      await started;
      try {
        await expect(h.terminals.verify(h.user, id)).rejects.toThrow('Aguarde');
        await expect(h.terminals.unpair(h.user, id)).rejects.toThrow('Aguarde');
        expect((await h.terminals.panel(h.user)).terminals[0]).toMatchObject({
          inService: false,
          setupInProgress: true,
        });
      } finally {
        continueMode();
        await setup;
      }
      expect(h.setOperatingMode).toHaveBeenCalledTimes(1);
      expect(
        (await h.terminals.verify(h.user, id)).terminals[0].readiness,
      ).toBe('READY');
    },
  );

  ti(
    'a stale provider response cannot overwrite a newer setup lease',
    async () => {
      const h = setupHarness();
      const paired = await h.terminals.pair(h.user, {
        deviceId: h.device.id,
        label: 'Local terminal',
        family: 'SMART',
      });
      const id = paired.terminals[0].publicId;
      let continueList!: () => void;
      let listStarted!: () => void;
      const started = new Promise<void>((resolve) => {
        listStarted = resolve;
      });
      h.listTerminals.mockImplementation(() => {
        listStarted();
        return new Promise((resolve) => {
          continueList = () => resolve({ terminals: [h.device], total: 1 });
        });
      });
      const verify = h.terminals.verify(h.user, id);
      const result = expect(verify).rejects.toThrow('configuracao mudou');
      await started;
      await prisma.paymentTerminal.updateMany({
        where: { tenantId, branchId, publicId: id },
        data: {
          setupOperation: 'newer-operation',
          setupOperationUntil: new Date(Date.now() + 60_000),
        },
      });
      continueList();
      await result;
      expect(
        await prisma.paymentTerminal.findFirst({
          where: { tenantId, branchId, publicId: id },
        }),
      ).toMatchObject({ inService: false, setupOperation: 'newer-operation' });
    },
  );

  ti(
    'production setup explains missing store/POS and performs no mode mutation',
    async () => {
      const h = setupHarness();
      const paired = await h.terminals.pair(h.user, {
        deviceId: h.device.id,
        label: 'Local terminal',
        family: 'PRO',
      });
      Object.assign(h.provider, { environment: 'production' });
      await expect(
        h.terminals.setup(h.user, paired.terminals[0].publicId),
      ).rejects.toThrow('Associe a maquininha');
      expect(h.setOperatingMode).not.toHaveBeenCalled();
    },
  );

  ti(
    'absent, expired and revoked authorizations fail; grant and revocation are audited',
    async () => {
      await expect(service.overview({ tenantId, branchId })).resolves.toEqual({
        tenantId,
        certificationConfigured: true,
        grants: [],
      });
      await expect(
        assertTerminalOrdersGrantWithin(prisma, scope()),
      ).rejects.toThrow();
      const grant = await issue();
      const grantedOverview = await service.overview({ tenantId, branchId });
      expect(grantedOverview.tenantId).toBe(tenantId);
      expect(grantedOverview.grants).toHaveLength(1);
      expect(grantedOverview.grants[0]).toMatchObject({
        id: grant.id,
        tenantId,
        branchId,
        grantedBy: 'local-fixture-admin',
        revokedBy: null,
        reason: 'Disposable database fixture only',
        evidenceRef: JSON.stringify(evidence),
        evidence,
        live: true,
      });
      await expect(
        assertTerminalOrdersGrantWithin(prisma, scope()),
      ).resolves.toBe(grant.id);
      await expect(
        assertTerminalOrdersGrantWithin(
          prisma,
          scope(),
          new Date(grant.expiresAt.getTime()),
        ),
      ).rejects.toThrow();
      await service.revoke({
        ...scope(),
        grantId: grant.id,
        actorId: 'local-fixture-admin',
        reason: 'Revoked in disposable fixture',
      });
      const revokedOverview = await service.overview({ tenantId, branchId });
      expect(revokedOverview.tenantId).toBe(tenantId);
      expect(revokedOverview.grants[0]).toMatchObject({
        id: grant.id,
        grantedBy: 'local-fixture-admin',
        revokedBy: 'local-fixture-admin',
        evidence,
        live: false,
      });
      await expect(
        assertTerminalOrdersGrantWithin(prisma, scope()),
      ).rejects.toThrow();
      const audit = await prisma.auditLog.findMany({
        where: { tenantId, entityId: grant.id },
        select: { action: true },
      });
      expect(audit.map((row) => row.action).sort()).toEqual([
        'payment.terminal_orders.granted',
        'payment.terminal_orders.revoked',
      ]);
    },
  );

  ti(
    'overview checks the branch tenant even during cross-tenant platform reads',
    async () => {
      const otherTenantId = randomUUID();
      await harness.createTenant(prisma, {
        data: {
          id: otherTenantId,
          name: 'Other local grant fixture',
          slug: `other-grant-${otherTenantId}`,
        },
      });
      try {
        const otherBranch = await harness.runInTenant(otherTenantId, () =>
          prisma.branch.create({
            data: {
              tenantId: otherTenantId,
              name: 'Other tenant branch',
              slug: randomUUID(),
            },
          }),
        );
        await harness.tenantContext.runWithSystemScope(
          {
            name: 'test-fixture',
            owner: 'TenantIsolationTestHarness',
            reason:
              'Conferir filtros de tenant da leitura administrativa no banco descartavel',
          },
          async () => {
            await expect(
              service.overview({ tenantId, branchId: randomUUID() }),
            ).rejects.toThrow('Filial nao encontrada');
            await expect(
              service.overview({ tenantId, branchId: otherBranch.id }),
            ).rejects.toThrow('Filial nao encontrada');
            await expect(
              service.overview({
                tenantId: otherTenantId,
                branchId: otherBranch.id,
              }),
            ).resolves.toEqual({
              tenantId: otherTenantId,
              certificationConfigured: true,
              grants: [],
            });
          },
        );
      } finally {
        await harness.runInTenant(otherTenantId, async () => {
          await prisma.branch.deleteMany({
            where: { tenantId: otherTenantId },
          });
          await prisma.tenant.deleteMany({ where: { id: otherTenantId } });
        });
      }
    },
  );

  ti(
    'scope cannot borrow a neighboring branch or another provider account',
    async () => {
      await issue();
      const other = await prisma.branch.create({
        data: { tenantId, name: 'Other', slug: randomUUID() },
      });
      await expect(
        assertTerminalOrdersGrantWithin(prisma, {
          ...scope(),
          branchId: other.id,
        }),
      ).rejects.toThrow();
      await expect(
        assertTerminalOrdersGrantWithin(prisma, {
          ...scope(),
          accountRef: '987654',
        }),
      ).rejects.toThrow();
      await expect(
        assertTerminalOrdersGrantWithin(prisma, {
          ...scope(),
          tenantId: randomUUID(),
        }),
      ).rejects.toThrow();
    },
  );

  ti(
    'replacement serializes and leaves one live grant; revocation between reservation and send is observed',
    async () => {
      const grants = await Promise.all([issue(), issue()]);
      const live = await prisma.terminalOrdersGrant.findMany({
        where: { tenantId, branchId, revokedAt: null },
      });
      expect(live).toHaveLength(1);
      expect(grants.map((grant) => grant.id)).toContain(live[0].id);
      const reservedUnder = await assertTerminalOrdersGrantWithin(
        prisma,
        scope(),
      );
      await service.revoke({
        ...scope(),
        grantId: reservedUnder!,
        actorId: 'local-fixture-admin',
        reason: 'Concurrent revocation before dispatch',
      });
      await expect(
        assertTerminalOrdersGrantWithin(prisma, scope()),
      ).rejects.toThrow();
    },
  );

  ti(
    'sandbox account, incomplete evidence and missing production certification cannot create grants',
    async () => {
      await expect(
        service.issue({
          ...scope(),
          actorId: 'fixture',
          reason: 'Local invalid proof fixture',
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          evidence: { ...evidence, cases: {} } as TerminalOrdersEvidence,
        }),
      ).rejects.toThrow();
      const closed = new TerminalOrdersGrantsService(
        prisma,
        new AuditLogService(prisma),
        new ConfigService({ NODE_ENV: 'test' }),
      );
      await expect(
        closed.issue({
          ...scope(),
          actorId: 'fixture',
          reason: 'Local invalid proof fixture',
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          evidence,
        }),
      ).rejects.toThrow('certificacao');
      await prisma.paymentProviderAccount.updateMany({
        where: { tenantId, branchId },
        data: { environment: 'sandbox' },
      });
      await expect(issue()).rejects.toThrow('conta de producao');
      expect(
        await prisma.terminalOrdersGrant.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );
});
