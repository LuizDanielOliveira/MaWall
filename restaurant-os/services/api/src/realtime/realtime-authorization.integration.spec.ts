import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import type { ConfigService } from '@nestjs/config';
import type { AuthUser } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { UsersService } from '../users/users.service';
import { RealtimeGateway } from './realtime.gateway';

jest.setTimeout(90_000);

describe('Realtime authorization: measured isolated PostgreSQL', () => {
  let prisma: PrismaService;
  let context: TenantContextService;
  let users: UsersService;
  let tenantId: string;
  let identities: AuthUser[];
  let config: ConfigService;
  const fixtureScope = {
    name: 'test-fixture' as const,
    owner: 'TenantIsolationTestHarness',
    reason: 'Synthetic realtime authorization benchmark',
  };

  beforeAll(async () => {
    if (!/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? ''))
      throw new Error('Disposable database required');
    config = {
      get: (key: string, fallback?: unknown) =>
        key === 'DATABASE_URL'
          ? process.env.DATABASE_URL
          : key === 'DATABASE_POOL_SIZE'
            ? 4
            : key === 'NODE_ENV'
              ? 'test'
              : key === 'TENANT_GUARD_MODE'
                ? 'enforce'
                : fallback,
      getOrThrow: () => process.env.DATABASE_URL,
    } as ConfigService;
    context = new TenantContextService(config);
    prisma = new PrismaService(config, context);
    await prisma.onModuleInit();
    users = new UsersService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      context,
    );
    const ids = await context.runWithSystemScope(fixtureScope, async () => {
      const tenant = await prisma.tenant.create({
        data: { name: 'Synthetic realtime', slug: randomUUID() },
      });
      tenantId = tenant.id;
      const branch = await prisma.branch.create({
        data: { tenantId, name: 'Synthetic', slug: randomUUID() },
      });
      const data = Array.from({ length: 25 }, () => ({
        id: randomUUID(),
        tenantId,
        branchId: branch.id,
        name: 'Synthetic user',
        email: `${randomUUID()}@mawall.invalid`,
        passwordHash: 'not-a-login-credential',
      }));
      await prisma.user.createMany({ data });
      return data.map((row) => row.id);
    });
    identities = (await Promise.all(
      ids.map((id) => users.findAuthUserById(id)),
    )) as AuthUser[];
  });

  afterAll(async () => {
    if (prisma) {
      await context.runWithSystemScope(fixtureScope, () =>
        prisma.tenant.deleteMany({ where: { id: tenantId } }),
      );
      await prisma.onModuleDestroy();
    }
  });

  function harness(lookup: (id: string) => Promise<AuthUser | null>) {
    const gateway = new RealtimeGateway(
      {} as never,
      {} as never,
      config,
      { findAuthUserById: lookup } as never,
      prisma,
      context,
    );
    const access = gateway as unknown as {
      authorizationFingerprint(user: AuthUser): string;
      revalidateConnectedClients(): Promise<void>;
    };
    const sockets = Array.from({ length: 250 }, (_, index) => {
      const user = identities[index % identities.length];
      return {
        id: `socket-${index}`,
        data: {
          user,
          tokenExpiresAtMs: Date.now() + 60_000,
          authorizationFingerprint: access.authorizationFingerprint(user),
        },
        emit: jest.fn(),
        disconnect: jest.fn(),
      };
    });
    gateway.server = {
      sockets: new Map(sockets.map((socket) => [socket.id, socket])),
    } as never;
    return { gateway, access, sockets };
  }

  it('records calls, concurrency and local latency for repeated connections', async () => {
    let calls = 0;
    let active = 0;
    let maxInFlight = 0;
    const latencies: number[] = [];
    const h = harness(async (id) => {
      calls++;
      active++;
      maxInFlight = Math.max(maxInFlight, active);
      const start = performance.now();
      try {
        return await users.findAuthUserById(id);
      } finally {
        active--;
        latencies.push(performance.now() - start);
      }
    });
    const samples: Array<Record<string, number>> = [];
    for (let sample = 0; sample < 6; sample++) {
      calls = 0;
      maxInFlight = 0;
      latencies.length = 0;
      const start = performance.now();
      await h.access.revalidateConnectedClients();
      const wallMs = performance.now() - start;
      expect(calls).toBe(25);
      expect(maxInFlight).toBeLessThanOrEqual(4);
      if (sample > 0) {
        const sorted = [...latencies].sort((a, b) => a - b);
        samples.push({
          calls,
          maxInFlight,
          wallMs,
          queryP50Ms: sorted[Math.floor(sorted.length * 0.5)],
          queryP95Ms:
            sorted[
              Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)
            ],
        });
      }
    }
    expect(
      h.sockets.every((socket) => socket.disconnect.mock.calls.length === 0),
    ).toBe(true);
    if (process.env.REALTIME_BENCHMARK_OUTPUT)
      writeFileSync(
        process.env.REALTIME_BENCHMARK_OUTPUT,
        JSON.stringify(
          {
            schemaVersion: 1,
            observedAt: new Date().toISOString(),
            node: process.version,
            platform: process.platform,
            fixture: {
              sockets: 250,
              users: 25,
              poolSize: 4,
              measuredSweeps: 5,
              warmups: 1,
            },
            limits:
              'Local PostgreSQL over WSL; query latency includes pool wait, not production or RUM. Synthetic users have no roles. No Redis/network socket transport in this harness.',
            samples,
          },
          null,
          2,
        ),
      );
  });

  it('revokes every replica after an actual auth generation change, and rejects stale reconnects', async () => {
    const first = harness((id) => users.findAuthUserById(id));
    const second = harness((id) => users.findAuthUserById(id));
    const affected = identities[0];
    await context.runWithTenant(tenantId, () =>
      prisma.user.updateMany({
        where: { tenantId, id: affected.id },
        data: { authVersion: { increment: 1 } },
      }),
    );
    await Promise.all([
      first.access.revalidateConnectedClients(),
      second.access.revalidateConnectedClients(),
    ]);
    for (const h of [first, second])
      for (const socket of h.sockets) {
        expect(socket.disconnect.mock.calls.length).toBe(
          socket.data.user.id === affected.id ? 1 : 0,
        );
      }
    const client = {
      id: 'reconnect',
      data: {},
      handshake: {
        auth: { token: 'synthetic-signed-payload-double' },
        headers: {},
      },
      emit: jest.fn(),
      disconnect: jest.fn(),
      join: jest.fn(),
      use: jest.fn(),
    };
    const reconnect = new RealtimeGateway(
      {} as never,
      {
        verifyAsync: () =>
          Promise.resolve({
            sub: affected.id,
            tenantId,
            branchId: affected.branchId,
            email: affected.email,
            authVersion: affected.authVersion,
            exp: Math.floor(Date.now() / 1000) + 60,
          }),
      } as never,
      config,
      users,
      prisma,
      context,
    );
    await reconnect.handleConnection(client as never);
    expect(client.disconnect).toHaveBeenCalledWith(true);
    expect(client.join).not.toHaveBeenCalled();
  });
});
