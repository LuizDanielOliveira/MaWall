import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, UserStatus } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { MfaService } from './mfa.service';
import { MfaCryptoService } from './mfa-crypto.service';
import { TotpProviderService } from './totp-provider.service';
import { MfaFactorType } from './dto/mfa.dto';

jest.setTimeout(30_000);

const password = 'Disposable-auth-fixture-84';
const recoveryCode = 'A1B2C3D4E5F67890ABCD';
const hash = (raw: string) => createHash('sha256').update(raw).digest('hex');
function barrier() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

/**
 * Real PostgreSQL transactions, AuthService, UsersService, MFA and JWT signer.
 * Barriers delay signing/persistence only; no SQL result or lock is mocked.
 * There are no provider calls. All rows belong to disposable fixture tenants.
 */
describe('auth session generation — PostgreSQL concurrency', () => {
  let prisma: PrismaService;
  let otherPrisma: PrismaService;
  let config: ConfigService;
  let passwordHash: string;
  const tenantIds = new Set<string>();

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    config = configuration(process.env.DATABASE_URL);
    prisma = new PrismaService(config);
    otherPrisma = new PrismaService(config);
    await Promise.all([prisma.onModuleInit(), otherPrisma.onModuleInit()]);
    passwordHash = await argon2.hash(password);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await prisma.tenant.deleteMany({ where: { id: { in: [...tenantIds] } } });
    tenantIds.clear();
  });
  afterAll(async () => {
    await Promise.all([
      prisma?.onModuleDestroy(),
      otherPrisma?.onModuleDestroy(),
    ]);
  });

  function services(db: PrismaService) {
    const context = new TenantContextService(config);
    const audit = { create: () => Promise.resolve(undefined) };
    const users = new UsersService(
      db,
      audit as never,
      {} as never,
      {} as never,
      {} as never,
      context,
    );
    const mfa = new MfaService(
      db,
      config,
      new MfaCryptoService(config),
      new TotpProviderService(),
    );
    const jwt = new JwtService();
    const auth = new AuthService(
      users,
      jwt,
      config,
      audit as never,
      db,
      mfa,
      context,
    );
    return { auth, jwt, mfa };
  }

  async function seed() {
    const tenant = await prisma.tenant.create({
      data: {
        name: 'Session concurrency fixture',
        slug: `auth-${randomUUID()}`,
      },
    });
    tenantIds.add(tenant.id);
    const user = await prisma.user.create({
      data: {
        tenantId: tenant.id,
        name: 'Auth fixture',
        email: `auth-${randomUUID()}@mawall.invalid`,
        passwordHash,
        passwordConfiguredAt: new Date(),
        status: UserStatus.ACTIVE,
      },
    });
    const raw = randomUUID();
    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        authVersion: user.authVersion,
        tokenHash: hash(raw),
        expiresAt: new Date(Date.now() + 300_000),
      },
    });
    return { user, raw };
  }

  function pauseSigning(jwt: JwtService) {
    const entered = barrier();
    const resume = barrier();
    const sign = jwt.signAsync.bind(jwt);
    jest
      .spyOn(jwt, 'signAsync')
      .mockImplementationOnce(async (payload: object, options) => {
        entered.release();
        await resume.wait;
        return sign(payload, options);
      });
    return { entered: entered.wait, resume: resume.release };
  }

  async function assertRevoked(userId: string, generation: number) {
    expect(await prisma.refreshToken.count({ where: { userId } })).toBe(0);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } }))
        .authVersion,
    ).toBe(generation + 1);
  }

  it.each(['refresh', 'password', 'mfa'] as const)(
    'logout wins while %s is signing after verification',
    async (flow) => {
      const { user, raw } = await seed();
      const first = services(prisma);
      const second = services(otherPrisma);
      let challengeToken = '';
      if (flow === 'mfa') {
        await prisma.multiFactorCredential.create({
          data: {
            userId: user.id,
            secretCiphertext: Buffer.alloc(32, 1),
            secretIv: Buffer.alloc(12, 2),
            secretAuthTag: Buffer.alloc(16, 3),
            keyVersion: 1,
          },
        });
        await prisma.mfaRecoveryCode.create({
          data: { userId: user.id, codeHash: await argon2.hash(recoveryCode) },
        });
        const challenge = await first.mfa.createLoginChallenge(user, true);
        expect(challenge).not.toBeNull();
        challengeToken = challenge!.challengeToken;
      }
      const pause = pauseSigning(first.jwt);
      const pending =
        flow === 'refresh'
          ? first.auth.refresh(raw)
          : flow === 'password'
            ? first.auth.login(user.email, password)
            : first.auth.completeMfaLogin(challengeToken, {
                type: MfaFactorType.RECOVERY,
                code: recoveryCode,
              });
      const rejected = expect(pending).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      try {
        await pause.entered;
        if (flow === 'mfa') {
          expect(
            await prisma.mfaLoginChallenge.count({
              where: { userId: user.id, consumedAt: { not: null } },
            }),
          ).toBe(1);
          expect(
            await prisma.mfaRecoveryCode.count({
              where: { userId: user.id, usedAt: { not: null } },
            }),
          ).toBe(1);
        }
        await second.auth.logout(raw);
      } finally {
        pause.resume();
      }
      await rejected;
      await assertRevoked(user.id, user.authVersion);
    },
  );

  it('reuse of the parent revokes a child that is still signing', async () => {
    const { user, raw } = await seed();
    const first = services(prisma);
    const second = services(otherPrisma);
    const rotated = await first.auth.refresh(raw);
    const pause = pauseSigning(first.jwt);
    const pending = first.auth.refresh(rotated.refreshToken);
    const rejected = expect(pending).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    try {
      await pause.entered;
      await expect(second.auth.refresh(raw)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    } finally {
      pause.resume();
    }
    await rejected;
    await assertRevoked(user.id, user.authVersion);
  });

  it('User lock makes logout wait for rotation and then delete the committed successor', async () => {
    const { user, raw } = await seed();
    const first = services(prisma);
    const second = services(otherPrisma);
    const entered = barrier();
    const resume = barrier();
    let issuerPid = 0;
    type Subject = {
      id: string;
      tenantId: string;
      branchId: string | null;
      email: string;
      authVersion: number;
    };
    const issuer = first.auth as unknown as {
      issueRefreshToken: (
        tx: Prisma.TransactionClient,
        subject: Subject,
      ) => Promise<string>;
    };
    const persist = issuer.issueRefreshToken.bind(issuer);
    jest
      .spyOn(issuer, 'issueRefreshToken')
      .mockImplementationOnce(async (tx, subject) => {
        const [connection] = await tx.$queryRaw<Array<{ pid: number }>>(
          Prisma.sql`SELECT pg_backend_pid() AS pid`,
        );
        issuerPid = connection.pid;
        entered.release();
        await resume.wait;
        return persist(tx, subject);
      });
    const rotating = first.auth.refresh(raw);
    let logout: Promise<{ success: boolean }> | undefined;
    try {
      await entered.wait;
      logout = second.auth.logout(raw);
      let blocked = false;
      const deadline = Date.now() + 2_000;
      while (Date.now() < deadline) {
        const rows = await prisma.$queryRaw<Array<{ pid: number }>>(Prisma.sql`
          SELECT pid FROM pg_stat_activity WHERE ${issuerPid} = ANY(pg_blocking_pids(pid))
        `);
        if (rows.length > 0) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      expect(blocked).toBe(true);
    } finally {
      resume.release();
    }
    const pair = await rotating;
    await logout;
    await assertRevoked(user.id, user.authVersion);
    expect(
      first.jwt.decode<{ authVersion: number }>(pair.accessToken).authVersion,
    ).toBe(user.authVersion);
    await expect(first.auth.refresh(pair.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('two pre-read requests produce one CAS winner without revoking that winner', async () => {
    const { user, raw } = await seed();
    const first = services(prisma);
    const second = services(otherPrisma);
    const a = pauseSigning(first.jwt);
    const b = pauseSigning(second.jwt);
    const settled = Promise.allSettled([
      first.auth.refresh(raw),
      second.auth.refresh(raw),
    ]);
    try {
      await Promise.all([a.entered, b.entered]);
    } finally {
      a.resume();
      b.resume();
    }
    const results = await settled;
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const failed = results.find(
      (result) => result.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(UnauthorizedException);
    expect(
      await prisma.refreshToken.count({
        where: { userId: user.id, revokedAt: null },
      }),
    ).toBe(1);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .authVersion,
    ).toBe(user.authVersion);
  });

  it('rolls back the old-token CAS if successor persistence throws', async () => {
    const { raw } = await seed();
    const h = services(prisma);
    const issuer = h.auth as unknown as {
      issueRefreshToken: () => Promise<string>;
    };
    jest
      .spyOn(issuer, 'issueRefreshToken')
      .mockRejectedValueOnce(new Error('injected insert failure'));
    await expect(h.auth.refresh(raw)).rejects.toThrow(
      'injected insert failure',
    );
    expect(
      (
        await prisma.refreshToken.findUniqueOrThrow({
          where: { tokenHash: hash(raw) },
        })
      ).revokedAt,
    ).toBeNull();
    await expect(h.auth.refresh(raw)).resolves.toHaveProperty('refreshToken');
  });

  it('legacy/default-zero refreshes fail closed while new login persists the current generation', async () => {
    const { user } = await seed();
    const h = services(prisma);
    const legacy = randomUUID();
    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hash(legacy),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await expect(h.auth.refresh(legacy)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    const login = await h.auth.login(user.email, password);
    if (login.mfaRequired) throw new Error('unexpected challenge');
    const token = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hash(login.refreshToken) },
    });
    expect(token.authVersion).toBe(user.authVersion);
    expect(
      h.jwt.decode<{ authVersion: number }>(login.accessToken).authVersion,
    ).toBe(token.authVersion);
  });
});

function configuration(databaseUrl: string): ConfigService {
  const values: Record<string, unknown> = {
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_SIZE: 3,
    NODE_ENV: 'test',
    // This suite isolates session transactions; tenant scoping has independent integration coverage.
    TENANT_GUARD_MODE: 'off',
    JWT_ACCESS_SECRET: 'disposable-local-session-test-secret',
  };
  return {
    get: (key: string, fallback?: unknown) => values[key] ?? fallback,
    getOrThrow: (key: string) => {
      if (!(key in values))
        throw new Error(`Missing test configuration ${key}`);
      return values[key];
    },
  } as ConfigService;
}
