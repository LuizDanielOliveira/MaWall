import { UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { AuthService } from './auth.service';
import { MfaFactorType } from './dto/mfa.dto';
import type { JwtPayload } from './auth.types';

jest.mock('argon2', () => ({ verify: jest.fn().mockResolvedValue(true) }));

const hash = (raw: string) => createHash('sha256').update(raw).digest('hex');
const original = 'initial-test-refresh';

function barrier() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

type Token = {
  id: string;
  userId: string;
  authVersion: number;
  tokenHash: string;
  revokedAt: Date | null;
  expiresAt: Date;
};

/** Stateful rollback/serialization double; PostgreSQL semantics have a separate integration suite. */
function setup(generation = 3) {
  const user = {
    id: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'owner@example.invalid',
    name: 'Owner',
    status: 'ACTIVE',
    authVersion: generation,
    passwordHash: 'verified-test-hash',
    passwordConfiguredAt: new Date(),
    failedLoginAttempts: 0,
    loginLockedUntil: null,
    roles: [],
    permissions: [],
  };
  let tokens = new Map<string, Token>([
    [
      hash(original),
      {
        id: 'refresh-1',
        userId: user.id,
        authVersion: generation,
        tokenHash: hash(original),
        revokedAt: null,
        expiresAt: new Date(Date.now() + 60_000),
      },
    ],
  ]);
  let tail = Promise.resolve();
  let failCreate = false;
  const writes: string[] = [];
  const prisma = {
    $queryRaw: jest.fn(() => {
      writes.push('lock-user');
      return Promise.resolve([
        { authVersion: user.authVersion, status: user.status },
      ]);
    }),
    user: {
      findUnique: jest.fn(() => Promise.resolve({ ...user })),
      update: jest.fn(
        ({ data }: { data: { authVersion?: { increment: number } } }) => {
          writes.push('update-user');
          if (data.authVersion) user.authVersion += data.authVersion.increment;
          return Promise.resolve({ ...user });
        },
      ),
    },
    refreshToken: {
      findFirst: jest.fn(({ where }: { where: { tokenHash: string } }) => {
        const row = tokens.get(where.tokenHash);
        return Promise.resolve(
          row
            ? {
                ...row,
                user: { tenantId: user.tenantId, branchId: user.branchId },
              }
            : null,
        );
      }),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: {
            id: string;
            tokenHash: string;
            authVersion: number;
            expiresAt: { gt: Date };
          };
          data: { revokedAt: Date };
        }) => {
          const row = tokens.get(where.tokenHash);
          if (
            !row ||
            row.id !== where.id ||
            row.revokedAt ||
            row.authVersion !== where.authVersion ||
            row.expiresAt <= where.expiresAt.gt
          )
            return Promise.resolve({ count: 0 });
          writes.push('rotate-token');
          row.revokedAt = data.revokedAt;
          return Promise.resolve({ count: 1 });
        },
      ),
      deleteMany: jest.fn(
        ({
          where,
        }: {
          where: {
            userId?: string;
            tokenHash?: string;
            expiresAt?: { lt: Date };
          };
        }) => {
          writes.push('delete-tokens');
          let count = 0;
          for (const [key, row] of tokens) {
            if (where.userId && row.userId !== where.userId) continue;
            if (where.tokenHash && key !== where.tokenHash) continue;
            if (where.expiresAt && row.expiresAt >= where.expiresAt.lt)
              continue;
            tokens.delete(key);
            count++;
          }
          return Promise.resolve({ count });
        },
      ),
      create: jest.fn(({ data }: { data: Omit<Token, 'id' | 'revokedAt'> }) => {
        if (failCreate) return Promise.reject(new Error('insert failed'));
        writes.push('create-token');
        const token = {
          ...data,
          id: `refresh-${tokens.size + 1}`,
          revokedAt: null,
        };
        tokens.set(data.tokenHash, token);
        return Promise.resolve(token);
      }),
    },
    $transaction: async <T>(
      operation: (tx: unknown) => Promise<T>,
    ): Promise<T> => {
      const previous = tail;
      const turn = barrier();
      tail = turn.wait;
      await previous;
      const beforeTokens = new Map(
        [...tokens].map(([key, value]) => [key, { ...value }]),
      );
      const beforeUser = { ...user };
      try {
        return await operation(prisma);
      } catch (error) {
        tokens = beforeTokens;
        Object.assign(user, beforeUser);
        throw error;
      } finally {
        turn.release();
      }
    },
  };
  const jwt = {
    signAsync: jest.fn((payload: JwtPayload) =>
      Promise.resolve(`access-v${payload.authVersion}`),
    ),
  };
  const audit = { create: jest.fn().mockResolvedValue(undefined) };
  const mfa = {
    createLoginChallenge: jest.fn().mockResolvedValue(null),
    completeLoginChallenge: jest.fn(() =>
      Promise.resolve({
        user: { ...user },
        remember: true,
        verifiedAt: 1_800_000_000,
      }),
    ),
  };
  const service = new AuthService(
    {
      findByEmail: () => Promise.resolve({ ...user }),
      findAuthUserById: () =>
        Promise.resolve(user.status === 'ACTIVE' ? { ...user } : null),
    } as never,
    jwt as never,
    {
      get: (_key: string, fallback?: unknown) => fallback,
      getOrThrow: () => 'test-secret',
    } as never,
    audit as never,
    prisma as never,
    mfa as never,
  );
  return {
    service,
    user,
    prisma,
    jwt,
    audit,
    writes,
    tokens: () => [...tokens.values()],
    failNextCreate: (value: boolean) => {
      failCreate = value;
    },
    pauseSigning() {
      const entered = barrier();
      const resume = barrier();
      jwt.signAsync.mockImplementationOnce(async (payload) => {
        entered.release();
        await resume.wait;
        return `access-v${payload.authVersion}`;
      });
      return { entered: entered.wait, resume: resume.release };
    },
  };
}

describe('AuthService session generation', () => {
  it.each(['refresh', 'password', 'mfa'] as const)(
    'logout fences an in-flight %s before persistence',
    async (flow) => {
      const h = setup();
      const pause = h.pauseSigning();
      const pending =
        flow === 'refresh'
          ? h.service.refresh(original)
          : flow === 'password'
            ? h.service.login(h.user.email, 'correct-password')
            : h.service.completeMfaLogin('verified-challenge', {
                type: MfaFactorType.TOTP,
                code: '123456',
              });
      const rejected = expect(pending).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      await pause.entered;
      await h.service.logout(original);
      expect(h.user.authVersion).toBe(4);
      pause.resume();
      await rejected;
      expect(h.tokens()).toHaveLength(0);
      expect(h.prisma.refreshToken.create).not.toHaveBeenCalled();
      expect(h.writes.indexOf('update-user')).toBeLessThan(
        h.writes.indexOf('delete-tokens'),
      );
    },
  );

  it('reuse revocation fences an in-flight successor rotation', async () => {
    const h = setup();
    const first = await h.service.refresh(original);
    const pause = h.pauseSigning();
    const pending = h.service.refresh(first.refreshToken);
    const rejected = expect(pending).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await pause.entered;
    await expect(h.service.refresh(original)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    pause.resume();
    await rejected;
    expect(h.tokens()).toHaveLength(0);
    expect(h.user.authVersion).toBe(4);
    expect(h.audit.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.refresh_reuse_detected' }),
    );
  });

  it('two requests that observed the unused token keep CAS winner/401 behavior', async () => {
    const h = setup();
    const both = barrier();
    const resume = barrier();
    let signers = 0;
    h.jwt.signAsync.mockImplementation(async () => {
      if (++signers === 2) both.release();
      await resume.wait;
      return 'access';
    });
    const results = Promise.allSettled([
      h.service.refresh(original),
      h.service.refresh(original),
    ]);
    await both.wait;
    resume.release();
    const settled = await results;
    expect(
      settled.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const failure = settled.find(
      (result) => result.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(failure.reason).toBeInstanceOf(UnauthorizedException);
    expect(h.tokens().filter((token) => !token.revokedAt)).toHaveLength(1);
    expect(h.user.authVersion).toBe(3);
  });

  it('rolls CAS back when successor persistence fails, allowing a legitimate retry', async () => {
    const h = setup();
    h.failNextCreate(true);
    await expect(h.service.refresh(original)).rejects.toThrow('insert failed');
    expect(h.tokens()).toMatchObject([{ revokedAt: null, authVersion: 3 }]);
    h.failNextCreate(false);
    const retry = await h.service.refresh(original);
    expect(
      h.tokens().find((token) => token.tokenHash === hash(retry.refreshToken))
        ?.authVersion,
    ).toBe(3);
  });

  it('rejects a stale persisted generation rather than upgrading it', async () => {
    const h = setup();
    h.user.authVersion = 4;
    await expect(h.service.refresh(original)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(h.jwt.signAsync).not.toHaveBeenCalled();
    expect(h.tokens()).toHaveLength(0);
  });

  it('rejects sentinel-zero tokens without authorizing reuse revocation', async () => {
    const h = setup(0);
    h.user.authVersion = 1;
    await expect(h.service.refresh(original)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(h.jwt.signAsync).not.toHaveBeenCalled();
    expect(h.prisma.user.update).not.toHaveBeenCalled();
  });

  it('checks active status again at the persistence boundary', async () => {
    const h = setup();
    const pause = h.pauseSigning();
    const pending = h.service.login(h.user.email, 'correct-password');
    const rejected = expect(pending).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await pause.entered;
    h.user.status = 'INACTIVE';
    pause.resume();
    await rejected;
    expect(h.prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('a revocation after issuance invalidates both members of the pair', async () => {
    const h = setup();
    const pair = await h.service.login(h.user.email, 'correct-password');
    expect(pair.mfaRequired).toBe(false);
    if (pair.mfaRequired) throw new Error('unexpected challenge');
    expect(
      h.tokens().find((token) => token.tokenHash === hash(pair.refreshToken))
        ?.authVersion,
    ).toBe(3);
    await h.service.logout(pair.refreshToken);
    expect(h.user.authVersion).toBe(4);
    expect(pair.accessToken).toBe('access-v3');
    await expect(h.service.refresh(pair.refreshToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
