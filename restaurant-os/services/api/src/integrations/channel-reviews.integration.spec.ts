import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { ChannelReviewsService } from './channel-reviews.service';
import { IntegrationKillSwitchService } from './integration-kill-switch.service';

jest.setTimeout(90_000);

function latch() {
  let release: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe('Review live receipts and concurrency (PostgreSQL)', () => {
  const fixture = new TenantIntegrationHarness();
  let prisma: PrismaService;
  beforeAll(async () => {
    const url = process.env.DATABASE_URL;
    if (
      !url ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable database required');
    prisma = fixture.createPrisma({
      getOrThrow: () => url,
      get: (key: string, fallback: unknown) =>
        key === 'DATABASE_URL' ? url : key === 'NODE_ENV' ? 'test' : fallback,
    } as ConfigService);
    await prisma.onModuleInit();
  });
  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  async function store() {
    const tenantId = randomUUID(),
      branchId = randomUUID(),
      connectionId = randomUUID(),
      publicId = randomUUID();
    await fixture.createTenant(prisma, {
      data: { id: tenantId, name: 'Review fixture', slug: randomUUID() },
    });
    await fixture.runInTenant(tenantId, async () => {
      await prisma.branch.create({
        data: { id: branchId, tenantId, name: 'Branch', slug: randomUUID() },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          tenantId,
          branchId,
          publicId,
          provider: 'ifood',
          adapterVersion: 1,
          executionRevision: 1,
          displayName: 'Review fixture',
          mode: 'READ_ONLY',
          status: 'ACTIVE',
          config: { merchantId: 'fixture-merchant' },
        },
      });
      await prisma.integrationAuthorityPolicy.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          entityType: 'ORDER',
          authorityMode: 'RESTAURANT_OS_SOR',
          ownsOrderLifecycle: true,
          reason: 'Review fixture',
        },
      });
    });
    const user = { sub: randomUUID(), tenantId, branchId } as JwtPayload;
    return {
      tenantId,
      branchId,
      connectionId,
      publicId,
      user,
      run: <T>(fn: () => Promise<T>) => fixture.runInTenant(tenantId, fn),
    };
  }
  function service(answerReview: jest.Mock, onLookup = () => {}) {
    return new ChannelReviewsService(
      prisma,
      {
        context: (connection: {
          id: string;
          tenantId: string;
          branchId: string;
          config: unknown;
          executionRevision: number;
        }) => ({
          connectionId: connection.id,
          tenantId: connection.tenantId,
          branchId: connection.branchId,
          config: connection.config,
          executionRevision: connection.executionRevision,
        }),
      } as never,
      {
        get: () => {
          onLookup();
          return { answerReview };
        },
      } as never,
      { emitToBranch: jest.fn() } as never,
      { create: jest.fn() } as never,
      new IntegrationKillSwitchService(prisma),
    );
  }

  it('two live requests and the queue cannot overwrite the same in-flight receipt', async () => {
    const s = await store();
    const entered = latch(),
      finish = latch();
    await s.run(() =>
      prisma.channelReview.create({
        data: {
          id: 'local-' + s.connectionId,
          tenantId: s.tenantId,
          branchId: s.branchId,
          connectionId: s.connectionId,
          externalId: 'review',
          answered: false,
          payload: {},
        },
      }),
    );
    const send = jest.fn(async () => {
      entered.release();
      await finish.promise;
      return { ok: true };
    });
    const first = s.run(() =>
      service(send).liveAnswer(
        s.user,
        'review',
        'Obrigado pelo retorno!',
        s.connectionId,
      ),
    );
    await entered.promise;
    try {
      await expect(
        s.run(() =>
          service(send).liveAnswer(
            s.user,
            'review',
            'Outra resposta valida',
            s.connectionId,
          ),
        ),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        s.run(() =>
          service(send).answer(
            s.user,
            'local-' + s.connectionId,
            'Outra resposta valida',
          ),
        ),
      ).rejects.toMatchObject({ status: 409 });
    } finally {
      finish.release();
    }
    await first;
    const journal = await s.run(() =>
      prisma.providerCommandJournal.findMany({
        where: { tenantId: s.tenantId },
      }),
    );
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({
      status: 'SUCCEEDED',
      executionRevision: 1,
      maxAttempts: 1,
      attempts: 1,
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('public store identity selects the scoped connection and cannot reach another tenant', async () => {
    const current = await store(),
      foreign = await store();
    const send = jest
      .fn<Promise<{ ok: boolean }>, [unknown]>()
      .mockResolvedValue({ ok: true });
    await expect(
      current.run(() =>
        service(send).liveAnswer(
          current.user,
          'review',
          'Obrigado pelo retorno!',
          undefined,
          foreign.publicId,
        ),
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(send).not.toHaveBeenCalled();
    await expect(
      current.run(() =>
        service(send).liveAnswer(
          current.user,
          'review',
          'Obrigado pelo retorno!',
          undefined,
          current.publicId,
        ),
      ),
    ).resolves.toMatchObject({ ok: true, connectionId: current.connectionId });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({
      tenantId: current.tenantId,
      branchId: current.branchId,
      connectionId: current.connectionId,
    });
  });

  it('a queued request wins before the live route, without a second dispatch', async () => {
    const s = await store();
    const send = jest.fn();
    const review = await s.run(() =>
      prisma.channelReview.create({
        data: {
          tenantId: s.tenantId,
          branchId: s.branchId,
          connectionId: s.connectionId,
          externalId: 'review',
          answered: false,
          payload: {},
        },
      }),
    );
    await s.run(() =>
      service(send).answer(s.user, review.id, 'Obrigado pelo retorno!'),
    );
    await expect(
      s.run(() =>
        service(send).liveAnswer(
          s.user,
          'review',
          'Outra resposta valida',
          s.connectionId,
        ),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(send).not.toHaveBeenCalled();
    const journal = await s.run(() =>
      prisma.providerCommandJournal.findMany({
        where: { tenantId: s.tenantId },
      }),
    );
    expect(journal).toHaveLength(1);
    expect(journal[0]).toMatchObject({
      status: 'PENDING',
      executionRevision: 1,
    });
  });

  it('pause committed while the live request waits for the connection lock prevents publication', async () => {
    const s = await store();
    const locked = latch(),
      lookedUp = latch(),
      release = latch();
    const send = jest.fn();
    const pausing = s.run(() =>
      prisma.$transaction(
        async (tx) => {
          await tx.$queryRaw(
            Prisma.sql`SELECT "id" FROM "IntegrationConnection" WHERE "id" = ${s.connectionId} AND "tenantId" = ${s.tenantId} FOR UPDATE`,
          );
          locked.release();
          await release.promise;
          await tx.integrationConnection.updateMany({
            where: { id: s.connectionId, tenantId: s.tenantId },
            data: { status: 'PAUSED' },
          });
        },
        { timeout: 15_000 },
      ),
    );
    await locked.promise;
    const sending = s.run(() =>
      service(send, lookedUp.release).liveAnswer(
        s.user,
        'review',
        'Obrigado pelo retorno!',
        s.connectionId,
      ),
    );
    const assertion = expect(sending).rejects.toMatchObject({
      response: { code: 'INTEGRATION_EFFECT_BLOCKED' },
    });
    await lookedUp.promise;
    release.release();
    await pausing;
    await assertion;
    expect(send).not.toHaveBeenCalled();
    expect(
      await s.run(() =>
        prisma.providerCommandJournal.count({
          where: { tenantId: s.tenantId },
        }),
      ),
    ).toBe(0);
  });

  it('an arbitrary external review ID cannot select a connection from another tenant', async () => {
    const first = await store(),
      second = await store();
    const send = jest.fn();
    await expect(
      first.run(() =>
        service(send).liveAnswer(
          first.user,
          'review',
          'Obrigado pelo retorno!',
          second.connectionId,
        ),
      ),
    ).rejects.toMatchObject({
      response: { code: 'CHANNEL_REVIEW_NO_CONNECTION' },
    });
    expect(send).not.toHaveBeenCalled();
  });
});
