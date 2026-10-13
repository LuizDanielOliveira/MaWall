import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  TenantIntegrationHarness,
  defineTenantIntegrationTest,
} from '../testing/tenant-integration-harness';
import { CheckpointService } from './checkpoint.service';
import { ProjectionRunner } from './projection.runner';
import type { Projection } from './projection.types';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('Projection application ledger PostgreSQL convergence gate', () => {
  const fixture = new TenantIntegrationHarness();
  const tenantId = `projection-ledger-${randomUUID()}`;
  const scoped = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => scoped);
  let prisma: PrismaService;
  let runner: ProjectionRunner;
  const names: string[] = [];
  beforeAll(async () => {
    // Two concurrent transactions plus a third connection observing pg_locks.
    prisma = new PrismaService(
      new ConfigService({ ...process.env, DATABASE_POOL_SIZE: 3 }),
      fixture.tenantContext,
    );
    await prisma.$connect();
    runner = new ProjectionRunner(prisma, new CheckpointService(prisma));
    await fixture.createTenant(prisma, {
      data: { id: tenantId, name: tenantId, slug: tenantId },
    });
  });
  afterAll(async () => {
    if (!prisma) return;
    await scoped.runInTenant(async () => {
      await prisma.projectionCheckpoint.deleteMany({
        where: { name: { in: names } },
      });
      await prisma.billStateView.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
    await prisma.onModuleDestroy();
  });

  function projection(): Projection {
    const name = `ledger-${randomUUID()}`;
    names.push(name);
    return {
      name,
      aggregateTypes: [name],
      handle: async (event, tx) => {
        await tx.billStateView.upsert({
          where: { billId: event.aggregateId },
          create: {
            billId: event.aggregateId,
            tenantId,
            status: 'OPEN',
            channel: 'DINE_IN',
            paidCents: 1,
            openedAt: event.occurredAt,
          },
          update: { paidCents: { increment: 1 } },
        });
      },
      reset: async (tx) => {
        await tx.billStateView.deleteMany({ where: { tenantId } });
      },
    };
  }
  function append(
    p: Projection,
    tx: Prisma.TransactionClient = prisma,
    aggregateId = randomUUID(),
    version = 1,
  ) {
    return tx.eventStoreEntry.create({
      data: {
        tenantId,
        aggregateType: p.name,
        aggregateId,
        aggregateVersion: version,
        eventType: 'probe.applied',
        payload: {},
      },
    });
  }
  async function waitForBarrier() {
    for (let attempt = 0; attempt < 150; attempt++) {
      const rows = await fixture.tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason:
            'Observar exclusivamente a barreira concorrente na fixture PostgreSQL descartável',
        },
        () => prisma.$queryRaw<Array<{ waiting: boolean }>>`
        SELECT EXISTS (SELECT 1 FROM pg_locks WHERE relation = '"EventStoreEntry"'::regclass
          AND mode = 'ShareLock' AND NOT granted) AS waiting`,
      );
      if (rows[0]?.waiting) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(
      'Expected registration/rebuild EventStore barrier was not observed',
    );
  }

  ti(
    'applies a lower sequence after its late commit, once, without decreasing high-water',
    async () => {
      const p = projection();
      await runner.catchUp(p);
      const inserted = deferred();
      const release = deferred();
      let lowId = '';
      const writer = prisma.$transaction(
        async (tx) => {
          const low = await append(p, tx);
          lowId = low.aggregateId;
          inserted.resolve();
          await release.promise;
        },
        { timeout: 15000 },
      );
      try {
        await inserted.promise;
        const high = await append(p);
        expect((await runner.catchUp(p, 1)).applied).toBe(1);
        release.resolve();
        await writer;
        const result = await runner.catchUp(p, 1);
        expect(result).toMatchObject({
          applied: 1,
          lastGlobalSeq: high.globalSequence,
          repairRequired: false,
        });
        expect((await runner.catchUp(p)).applied).toBe(0);
        expect(
          await prisma.billStateView.findUnique({ where: { billId: lowId } }),
        ).toMatchObject({ paidCents: 1 });
        expect(
          await prisma.projectionEventApplication.count({
            where: { projectionName: p.name, appliedAt: null },
          }),
        ).toBe(0);
      } finally {
        release.resolve();
        await writer;
      }
    },
  );

  ti(
    'registration waits for pre-subscription writers and catches both sides of the cut',
    async () => {
      const p = projection();
      const inserted = deferred();
      const release = deferred();
      const writer = prisma.$transaction(
        async (tx) => {
          await append(p, tx);
          inserted.resolve();
          await release.promise;
        },
        { timeout: 15000 },
      );
      let boot: Promise<unknown> | undefined;
      try {
        await inserted.promise;
        boot = runner.catchUp(p, 1);
        await waitForBarrier();
        release.resolve();
        await writer;
        await boot;
        await append(p);
        await runner.catchUp(p, 1);
        expect(
          await prisma.projectionEventApplication.count({
            where: { projectionName: p.name, appliedAt: { not: null } },
          }),
        ).toBe(2);
      } finally {
        release.resolve();
        await writer;
        await boot;
      }
    },
  );

  ti(
    'rollback of handler effects also rolls back receipt and high-water; retry converges',
    async () => {
      const p = projection();
      await runner.catchUp(p);
      const event = await append(p);
      const handle = p.handle.bind(p);
      p.handle = async (entry, tx) => {
        await handle(entry, tx);
        throw new Error('injected crash');
      };
      await expect(runner.catchUp(p)).rejects.toThrow('injected crash');
      expect(
        await prisma.billStateView.findUnique({
          where: { billId: event.aggregateId },
        }),
      ).toBeNull();
      expect(
        await prisma.projectionEventApplication.count({
          where: { projectionName: p.name, appliedAt: null },
        }),
      ).toBe(1);
      expect(await new CheckpointService(prisma).load(p.name)).toBe(0n);
      p.handle = handle;
      expect((await runner.catchUp(p)).applied).toBe(1);
    },
  );

  ti(
    'two runner replicas apply each event once and tolerate rolled-back sequence holes',
    async () => {
      const p = projection();
      await runner.catchUp(p);
      await expect(
        prisma.$transaction(async (tx) => {
          await append(p, tx);
          throw new Error('writer rollback');
        }),
      ).rejects.toThrow('writer rollback');
      for (let i = 0; i < 5; i++) await append(p);
      const replica = new ProjectionRunner(
        prisma,
        new CheckpointService(prisma),
      );
      const results = await Promise.all([
        runner.catchUp(p, 2),
        replica.catchUp(p, 1),
      ]);
      expect(results.reduce((total, item) => total + item.applied, 0)).toBe(5);
      expect(
        await prisma.projectionEventApplication.count({
          where: { projectionName: p.name },
        }),
      ).toBe(5);
    },
  );

  ti(
    'migrated cursor preserves views, declares repair required, then explicit rebuild recovers skipped history',
    async () => {
      const p = projection();
      const missed = await append(p);
      const old = await append(p);
      await prisma.projectionCheckpoint.create({
        data: {
          name: p.name,
          lastGlobalSeq: old.globalSequence,
          repairRequired: true,
        },
      });
      await p.handle(old, prisma);
      const result = await runner.catchUp(p);
      expect(result).toMatchObject({
        applied: 0,
        repairRequired: true,
        lastGlobalSeq: old.globalSequence,
      });
      expect(
        await prisma.billStateView.findUnique({
          where: { billId: missed.aggregateId },
        }),
      ).toBeNull();
      expect(
        await prisma.billStateView.findUnique({
          where: { billId: old.aggregateId },
        }),
      ).toMatchObject({ paidCents: 1 });
      expect((await runner.rebuild(p)).repairRequired).toBe(false);
      expect(
        await prisma.billStateView.findUnique({
          where: { billId: missed.aggregateId },
        }),
      ).toMatchObject({ paidCents: 1 });
      expect(
        await prisma.billStateView.findUnique({
          where: { billId: old.aggregateId },
        }),
      ).toMatchObject({ paidCents: 1 });
    },
  );

  ti(
    'rebuild generation includes an in-flight commit and remains restartable after failure',
    async () => {
      const p = projection();
      await runner.catchUp(p);
      await append(p);
      await runner.catchUp(p);
      const inserted = deferred();
      const release = deferred();
      const writer = prisma.$transaction(
        async (tx) => {
          await append(p, tx);
          inserted.resolve();
          await release.promise;
        },
        { timeout: 15000 },
      );
      let rebuilding: Promise<unknown> | undefined;
      try {
        await inserted.promise;
        rebuilding = runner.rebuild(p);
        await waitForBarrier();
        release.resolve();
        await writer;
        await rebuilding;
        expect(
          await prisma.projectionEventApplication.count({
            where: {
              projectionName: p.name,
              generation: 1,
              appliedAt: { not: null },
            },
          }),
        ).toBe(2);
        const original = p.handle.bind(p);
        p.handle = () => Promise.reject(new Error('rebuild crash'));
        await expect(runner.rebuild(p)).rejects.toThrow('rebuild crash');
        p.handle = original;
        expect((await runner.catchUp(p, 1)).applied).toBe(2);
        expect((await runner.catchUp(p)).applied).toBe(0);
      } finally {
        release.resolve();
        await writer;
        await rebuilding;
      }
    },
  );

  ti(
    'lost lease aborts the transaction after effects and discards post-commit callbacks',
    async () => {
      const p = projection();
      await runner.catchUp(p);
      const entry = await append(p);
      const controller = new AbortController();
      const notify = jest.fn();
      const original = p.handle.bind(p);
      p.handle = async (event, tx) => {
        await original(event, tx);
        prisma.deferAfterCommit(notify);
        controller.abort(new Error('lease lost'));
      };
      const execution = {
        signal: controller.signal,
        assertOwnedWithin: async () => {},
      };
      await expect(runner.catchUp(p, 1, execution as never)).rejects.toThrow(
        'lease lost',
      );
      expect(notify).not.toHaveBeenCalled();
      expect(
        await prisma.billStateView.findUnique({
          where: { billId: entry.aggregateId },
        }),
      ).toBeNull();
      expect(
        await prisma.projectionEventApplication.count({
          where: { projectionName: p.name, appliedAt: null },
        }),
      ).toBe(1);
      p.handle = original;
      await runner.catchUp(p);
    },
  );
});
