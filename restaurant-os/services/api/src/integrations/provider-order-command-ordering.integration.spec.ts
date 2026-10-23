import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  ProviderCommandStatus,
  ProviderCommandType,
} from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { IfoodAdapter } from './adapters/ifood.adapter';
import type { HttpRequest } from './contracts/integration-adapter';
import { InMemoryIfoodOrderReadStore } from './ifood-order-read-ledger';
import { resolveAuthority } from './integration-authority';
import {
  applyPartnerOrderStatus,
  drainProviderCommands,
  prismaProviderCommandStore,
} from './integration-sync.service';
import {
  ScriptedSecretResolver,
  ScriptedTransport,
  goldenJson,
  type ScriptEntry,
} from '../../test/provider-harness';

/**
 * Real journal/claim/drain and iFood adapter over disposable PostgreSQL.
 * Only the HTTP wire and credential resolver are scripted. A promise barrier
 * holds one response, so another drainer can run without sleeps or clock races.
 * This does not certify live iFood authorization or provider-side effects.
 */
describe('order journal predecessor ordering (PostgreSQL)', () => {
  const fixture = new TenantIntegrationHarness();
  const ti = defineTenantIntegrationTest(() => ({
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  }));
  const merchantRef = 'MERCHANT-ORDERING-PLACEHOLDER';
  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    if (
      !connectionString ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database context is required');
    prisma = fixture.createPrisma(configService(connectionString));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Order ordering',
        slug: `ordering-${tenantId}`,
      },
    });
    await fixture.runInTenant(tenantId, async () => {
      await prisma.branch.create({
        data: { id: branchId, tenantId, name: 'Principal', slug: branchId },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          publicId: randomUUID(),
          tenantId,
          branchId,
          provider: 'ifood',
          adapterVersion: 1,
          executionRevision: 2,
          displayName: 'Ordering fixture',
          mode: IntegrationMode.SHADOW_READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          config: { merchantId: merchantRef },
        },
      });
      await prisma.integrationAuthorityPolicy.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          entityType: IntegrationEntityType.ORDER,
          authorityMode: IntegrationAuthorityMode.ASSISTED_WRITE,
          reason: 'Disposable fixture allows scripted provider commands',
        },
      });
    });
  });

  afterEach(async () => {
    await fixture.runInTenant(tenantId, async () => {
      await prisma.integrationConnection.deleteMany({ where: { tenantId } });
      await prisma.branch.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  function wire(preparationReply: ScriptEntry = { status: 202 }) {
    const calls: HttpRequest[] = [];
    let hold: {
      entered: ReturnType<typeof signal>;
      release: ReturnType<typeof signal>;
    } | null = null;
    const scripted = new ScriptedTransport({
      '/oauth/token': [
        { status: 200, body: goldenJson('ifood', 'token-ok.json') },
      ],
      '/startPreparation': [preparationReply],
      '/dispatch': [{ status: 202 }],
      '/confirm': [{ status: 202 }],
      '/readyToPickup': [{ status: 202 }],
      '/requestCancellation': [{ status: 202 }],
      '/events/acknowledgment': [{ status: 202 }],
    });
    const adapter = new IfoodAdapter(
      new ScriptedSecretResolver(
        JSON.stringify({
          clientId: 'ORDERING-CLIENT-PLACEHOLDER',
          clientSecret: 'ORDERING-SECRET-PLACEHOLDER',
        }),
      ),
      {
        async request(request) {
          calls.push(request);
          if (request.url.endsWith('/startPreparation') && hold) {
            hold.entered.resolve();
            await hold.release.promise;
          }
          return scripted.request(request);
        },
      },
      undefined,
      undefined,
      new InMemoryIfoodOrderReadStore(),
    );
    return {
      adapter,
      requests: () => calls,
      actions: () =>
        calls
          .filter((call) => call.url.includes('/order/v1.0/orders/'))
          .map((call) => call.url.split('/orders/')[1]),
      holdPreparation: () => {
        hold = { entered: signal(), release: signal() };
        return hold;
      },
    };
  }

  function drain(
    adapter: IfoodAdapter,
    now = new Date(),
    productionRevision?: number,
  ) {
    return drainProviderCommands(
      prisma,
      adapter,
      {
        tenantId,
        branchId,
        connectionId,
        executionRevision: productionRevision ?? 2,
        ...(productionRevision === undefined
          ? {}
          : { ifoodProductionExecution: true }),
        secretRef: 'secret://ifood/ordering-placeholder',
        config: { merchantId: merchantRef },
      },
      { id: connectionId, tenantId },
      now,
    );
  }

  function enqueue(type: ProviderCommandType, externalId = 'order-1') {
    return prisma.providerCommandJournal.create({
      data: {
        tenantId,
        branchId,
        connectionId,
        merchantRef,
        executionRevision: 2,
        type,
        externalId,
        idempotencyKey: `${externalId}:${type}`,
        requestedBy: 'ordering-fixture',
      },
    });
  }

  function partnerReady(externalId = 'order-1') {
    return prisma.$transaction((tx) =>
      applyPartnerOrderStatus(
        tx,
        { id: connectionId, tenantId, branchId },
        {
          existing: { orderId: null, externalStatus: 'CONFIRMED' },
          externalId,
          externalStatus: 'READY',
          merchantRef,
          decision: resolveAuthority(null),
          executionRevision: 2,
          cancellation: null,
          now: new Date(),
        },
      ),
    );
  }

  ti(
    'two drainers do not send dispatch while the earlier preparation request is in flight',
    async () => {
      const transport = wire();
      const preparation = await enqueue(ProviderCommandType.START_PREPARATION);
      const dispatch = await enqueue(ProviderCommandType.DISPATCH_ORDER);
      const held = transport.holdPreparation();
      const first = drain(transport.adapter);
      await Promise.race([
        held.entered.promise,
        first.then(() => {
          throw new Error('First drain ended without entering preparation');
        }),
      ]);
      try {
        await drain(transport.adapter);
        expect(transport.actions()).toEqual(['order-1/startPreparation']);
        const rows = await prisma.providerCommandJournal.findMany({
          where: {
            tenantId,
            connectionId,
            id: { in: [preparation.id, dispatch.id] },
          },
          orderBy: [{ createdAt: 'asc' }, { sequence: 'asc' }],
        });
        expect(rows.map((row) => row.status)).toEqual([
          ProviderCommandStatus.IN_FLIGHT,
          ProviderCommandStatus.PENDING,
        ]);
      } finally {
        held.release.resolve();
        await first;
      }
      await drain(transport.adapter);
      expect(transport.actions()).toEqual([
        'order-1/startPreparation',
        'order-1/dispatch',
      ]);
      await expect(
        prisma.providerCommandJournal.count({
          where: {
            tenantId,
            connectionId,
            status: ProviderCommandStatus.SUCCEEDED,
          },
        }),
      ).resolves.toBe(2);
      await drain(transport.adapter);
      expect(transport.actions()).toHaveLength(2);
    },
    30_000,
  );

  for (const status of [
    ProviderCommandStatus.PENDING,
    ProviderCommandStatus.FAILED,
    ProviderCommandStatus.REJECTED,
  ]) {
    ti(
      `${status} preparation stays held until a partner ready event proves progression`,
      async () => {
        const transport = wire();
        const preparation = await enqueue(
          ProviderCommandType.START_PREPARATION,
        );
        const dispatch = await enqueue(ProviderCommandType.DISPATCH_ORDER);
        const unrelated = await enqueue(
          ProviderCommandType.START_PREPARATION,
          'order-2',
        );
        await prisma.providerCommandJournal.updateMany({
          where: { tenantId, id: { in: [preparation.id, unrelated.id] } },
          data: {
            status,
            lastError: 'previous outcome unconfirmed',
            nextAttemptAt: new Date(Date.now() + 60_000),
          },
        });
        await drain(transport.adapter);
        expect(transport.actions()).toEqual([]);
        await partnerReady();
        await expect(
          prisma.providerCommandJournal.findFirstOrThrow({
            where: { tenantId, id: preparation.id },
          }),
        ).resolves.toMatchObject({
          status: ProviderCommandStatus.SUCCEEDED,
          providerRef: 'partner-event:READY',
        });
        await expect(
          prisma.providerCommandJournal.findFirstOrThrow({
            where: { tenantId, id: unrelated.id },
          }),
        ).resolves.toMatchObject({ status, providerRef: null });
        await drain(transport.adapter);
        expect(transport.actions()).toEqual(['order-1/dispatch']);
        await expect(
          prisma.providerCommandJournal.findFirstOrThrow({
            where: { tenantId, id: dispatch.id },
          }),
        ).resolves.toMatchObject({
          status: ProviderCommandStatus.SUCCEEDED,
          attempts: 1,
        });
      },
      30_000,
    );
  }

  ti(
    'a late rejected preparation response cannot overwrite the partner ready proof',
    async () => {
      const transport = wire({ status: 409 });
      const preparation = await enqueue(ProviderCommandType.START_PREPARATION);
      await enqueue(ProviderCommandType.DISPATCH_ORDER);
      const held = transport.holdPreparation();
      const first = drain(transport.adapter);
      await Promise.race([
        held.entered.promise,
        first.then(() => {
          throw new Error('First drain ended without entering preparation');
        }),
      ]);
      try {
        await partnerReady();
      } finally {
        held.release.resolve();
        await first;
      }
      await drain(transport.adapter);
      expect(transport.actions()).toEqual([
        'order-1/startPreparation',
        'order-1/dispatch',
      ]);
      await expect(
        prisma.providerCommandJournal.findFirstOrThrow({
          where: { tenantId, id: preparation.id },
        }),
      ).resolves.toMatchObject({
        status: ProviderCommandStatus.SUCCEEDED,
        providerRef: 'partner-event:READY',
        lastError: null,
      });
    },
    30_000,
  );

  ti(
    'twenty held orders do not starve a newer independent order',
    async () => {
      const transport = wire();
      for (let index = 0; index < 20; index++) {
        const predecessor = await enqueue(
          ProviderCommandType.START_PREPARATION,
          `held-${index}`,
        );
        await prisma.providerCommandJournal.updateMany({
          where: { tenantId, id: predecessor.id },
          data: {
            status: ProviderCommandStatus.FAILED,
            lastError: 'unknown previous outcome',
          },
        });
        await enqueue(ProviderCommandType.DISPATCH_ORDER, `held-${index}`);
      }
      await enqueue(ProviderCommandType.ACCEPT_ORDER, 'independent');
      await drain(transport.adapter);
      expect(transport.actions()).toEqual(['independent/confirm']);
      await expect(
        prisma.providerCommandJournal.count({
          where: {
            tenantId,
            connectionId,
            type: ProviderCommandType.DISPATCH_ORDER,
            status: ProviderCommandStatus.PENDING,
            attempts: 0,
          },
        }),
      ).resolves.toBe(20);
    },
    30_000,
  );

  ti(
    'a transport-unknown preparation is not replayed and does not release dispatch',
    async () => {
      const transport = wire({ kind: 'connection-drop' });
      const preparation = await enqueue(ProviderCommandType.START_PREPARATION);
      await enqueue(ProviderCommandType.DISPATCH_ORDER);
      await drain(transport.adapter);
      await drain(transport.adapter);
      expect(transport.actions()).toEqual(['order-1/startPreparation']);
      await expect(
        prisma.providerCommandJournal.findFirstOrThrow({
          where: { tenantId, id: preparation.id },
        }),
      ).resolves.toMatchObject({
        status: ProviderCommandStatus.FAILED,
        attempts: 1,
      });
      await partnerReady();
      await drain(transport.adapter);
      expect(transport.actions()).toEqual([
        'order-1/startPreparation',
        'order-1/dispatch',
      ]);
    },
    30_000,
  );

  ti(
    'an orphaned in-flight preparation is not replayed after its claim expires',
    async () => {
      const transport = wire();
      const preparation = await enqueue(ProviderCommandType.START_PREPARATION);
      await enqueue(ProviderCommandType.DISPATCH_ORDER);
      const now = new Date();
      await prisma.providerCommandJournal.updateMany({
        where: { tenantId, id: preparation.id },
        data: {
          status: ProviderCommandStatus.IN_FLIGHT,
          updatedAt: new Date(now.getTime() - 6 * 60_000),
        },
      });
      await drain(transport.adapter, now);
      expect(transport.actions()).toEqual([]);
      await expect(
        prisma.providerCommandJournal.findFirstOrThrow({
          where: { tenantId, id: preparation.id },
        }),
      ).resolves.toMatchObject({
        status: ProviderCommandStatus.FAILED,
        lastError: 'PROVIDER_COMMAND_OUTCOME_UNKNOWN_AFTER_CLAIM_EXPIRY',
      });
      await expect(
        prismaProviderCommandStore(prisma, tenantId).writeOutcome(
          preparation,
          {
            status: ProviderCommandStatus.SUCCEEDED,
            attempts: 1,
            nextAttemptAt: null,
            providerRef: 'late-worker-response',
            lastError: null,
            respondedAt: now,
            requiresReconciliation: false,
          },
          now,
        ),
      ).resolves.toBe(false);
      await drain(transport.adapter, now);
      expect(transport.actions()).toEqual([]);
      await partnerReady();
      await drain(transport.adapter, now);
      expect(transport.actions()).toEqual(['order-1/dispatch']);
    },
    30_000,
  );

  ti(
    'an orphaned replay-safe acknowledgment can be retried once',
    async () => {
      const transport = wire();
      const ack = await enqueue(
        ProviderCommandType.ACKNOWLEDGE_EVENTS,
        'events-fixture',
      );
      const now = new Date();
      await prisma.providerCommandJournal.updateMany({
        where: { tenantId, id: ack.id },
        data: {
          status: ProviderCommandStatus.IN_FLIGHT,
          updatedAt: new Date(now.getTime() - 6 * 60_000),
          payload: { eventIds: ['EVENT-ORDERING-PLACEHOLDER'] },
        },
      });
      await drain(transport.adapter, now);
      await drain(transport.adapter, now);
      expect(
        transport
          .requests()
          .filter((request) => request.url.endsWith('/events/acknowledgment')),
      ).toHaveLength(1);
      await expect(
        prisma.providerCommandJournal.findFirstOrThrow({
          where: { tenantId, id: ack.id },
        }),
      ).resolves.toMatchObject({
        status: ProviderCommandStatus.SUCCEEDED,
        attempts: 1,
      });
      expect(transport.actions()).toEqual([]);
    },
    30_000,
  );

  ti(
    'older revision and legacy pending predecessors cannot starve a current independent order',
    async () => {
      const transport = wire();
      const successors: string[] = [];
      for (let index = 0; index < 20; index++) {
        const predecessor = await enqueue(
          ProviderCommandType.START_PREPARATION,
          `old-${index}`,
        );
        if (index % 2 === 0)
          await prisma.providerCommandJournal.updateMany({
            where: { tenantId, id: predecessor.id },
            data: { executionRevision: null },
          });
        const successor = await enqueue(
          ProviderCommandType.DISPATCH_ORDER,
          `old-${index}`,
        );
        successors.push(successor.id);
      }
      const independent = await enqueue(
        ProviderCommandType.ACCEPT_ORDER,
        'independent',
      );
      await prisma.integrationConnection.updateMany({
        where: { tenantId, id: connectionId },
        data: { executionRevision: 3 },
      });
      await prisma.providerCommandJournal.updateMany({
        where: { tenantId, id: { in: [...successors, independent.id] } },
        data: { executionRevision: 3 },
      });
      await drain(transport.adapter, new Date(), 3);
      expect(transport.actions()).toEqual(['independent/confirm']);
      await expect(
        prisma.providerCommandJournal.count({
          where: {
            tenantId,
            connectionId,
            id: { in: successors },
            status: ProviderCommandStatus.PENDING,
            attempts: 0,
          },
        }),
      ).resolves.toBe(20);
    },
    30_000,
  );

  ti(
    'unknown progression does not block an independent cancellation request',
    async () => {
      const transport = wire();
      const preparation = await enqueue(ProviderCommandType.START_PREPARATION);
      await enqueue(ProviderCommandType.DISPATCH_ORDER);
      const cancellation = await enqueue(
        ProviderCommandType.REQUEST_CANCELLATION,
      );
      await prisma.providerCommandJournal.updateMany({
        where: { tenantId, id: preparation.id },
        data: {
          status: ProviderCommandStatus.FAILED,
          lastError: 'unknown effect',
        },
      });
      await prisma.providerCommandJournal.updateMany({
        where: { tenantId, id: cancellation.id },
        data: {
          payload: {
            description: 'Customer requested cancellation',
            code: '501',
          },
        },
      });
      await drain(transport.adapter);
      expect(transport.actions()).toEqual(['order-1/requestCancellation']);
      await expect(
        prisma.providerCommandJournal.findFirstOrThrow({
          where: { tenantId, id: cancellation.id },
        }),
      ).resolves.toMatchObject({ status: ProviderCommandStatus.SUCCEEDED });
    },
    30_000,
  );

  ti(
    'an ambient transaction cannot claim or send before commit and rollback leaves the queue intact',
    async () => {
      const transport = wire();
      const preparation = await enqueue(ProviderCommandType.START_PREPARATION);
      const rollback = new Error('intentional rollback');
      await expect(
        prisma.$transaction((tx) =>
          prisma.runWithTransaction(tx, async () => {
            await expect(
              prismaProviderCommandStore(prisma, tenantId).claim(preparation),
            ).resolves.toBe(false);
            await drain(transport.adapter);
            expect(transport.actions()).toEqual([]);
            throw rollback;
          }),
        ),
      ).rejects.toBe(rollback);
      expect(transport.actions()).toEqual([]);
      await expect(
        prisma.providerCommandJournal.findFirstOrThrow({
          where: { tenantId, id: preparation.id },
        }),
      ).resolves.toMatchObject({
        status: ProviderCommandStatus.PENDING,
        attempts: 0,
      });
    },
    30_000,
  );

  ti(
    'a predecessor in retry backoff blocks only its own order',
    async () => {
      const transport = wire();
      const preparation = await enqueue(ProviderCommandType.START_PREPARATION);
      const dispatch = await enqueue(ProviderCommandType.DISPATCH_ORDER);
      await enqueue(ProviderCommandType.ACCEPT_ORDER, 'order-2');
      const now = new Date();
      await prisma.providerCommandJournal.updateMany({
        where: { tenantId, id: preparation.id },
        data: { attempts: 1, nextAttemptAt: new Date(now.getTime() + 60_000) },
      });
      await drain(transport.adapter, now);
      expect(transport.actions()).toEqual(['order-2/confirm']);
      await expect(
        prisma.providerCommandJournal.findFirstOrThrow({
          where: { tenantId, id: dispatch.id },
          select: { status: true, attempts: true },
        }),
      ).resolves.toEqual({
        status: ProviderCommandStatus.PENDING,
        attempts: 0,
      });
      await drain(transport.adapter, new Date(now.getTime() + 60_001));
      expect(transport.actions()).toEqual([
        'order-2/confirm',
        'order-1/startPreparation',
        'order-1/dispatch',
      ]);
    },
    30_000,
  );
});

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function configService(connectionString: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}
