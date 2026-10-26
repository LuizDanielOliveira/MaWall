import { UnauthorizedException } from '@nestjs/common';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PROVISIONAL_CREDENTIAL_TTL_HOURS } from './provisional-credential';

const issuedAt = new Date('2026-10-01T00:00:00Z');
const expiresAt =
  issuedAt.getTime() + PROVISIONAL_CREDENTIAL_TTL_HOURS * 3_600_000;

function setup() {
  const user = {
    id: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'synthetic@example.invalid',
    name: 'Synthetic',
    authVersion: 1,
    status: 'ACTIVE',
    operationalView: 'FULL',
    roles: [],
    permissions: [],
    financialRolePermissions: [],
    passwordConfiguredAt: null as Date | null,
    provisionalPasswordAt: issuedAt as Date | null,
  };
  const payload = {
    sub: user.id,
    tenantId: user.tenantId,
    branchId: user.branchId,
    email: user.email,
    authVersion: 1,
  };
  const tx = {
    $queryRaw: jest.fn(() => Promise.resolve([user])),
    refreshToken: {
      findFirst: jest.fn(() =>
        Promise.resolve({
          id: 'refresh-1',
          userId: user.id,
          user: { tenantId: user.tenantId, branchId: user.branchId },
          authVersion: 1,
          revokedAt: null,
          expiresAt: new Date(expiresAt + 7 * 86_400_000),
        }),
      ),
      create: jest.fn(() => Promise.resolve({})),
      deleteMany: jest.fn(() => Promise.resolve({ count: 1 })),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn(
      (operation: (client: typeof tx) => Promise<unknown>) => operation(tx),
    ),
  };
  const tenant = {
    runWithSystemScope: (_scope: unknown, fn: () => unknown) => fn(),
    bindAuthenticatedTenant: jest.fn(),
  };
  const users = new UsersService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    tenant as never,
  );
  const jwt = {
    signAsync: jest.fn(() => Promise.resolve('synthetic-access')),
    verifyAsync: jest.fn(() => Promise.resolve(payload)),
  };
  const config = {
    get: jest.fn((_key: string, fallback?: unknown) => fallback),
    getOrThrow: jest.fn(() => 'synthetic-secret'),
  };
  const auth = new AuthService(
    users,
    jwt as never,
    config as never,
    {} as never,
    prisma as never,
    {} as never,
    tenant as never,
  );
  const guard = new JwtAuthGuard(
    jwt as never,
    config as never,
    users,
    tenant as never,
    auth,
    {} as never,
  );
  const context = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => ({
        headers: { authorization: 'Bearer synthetic' },
        method: 'GET',
        path: '/orders',
      }),
    }),
  };
  return { user, prisma, users, auth, guard, context, jwt };
}

describe('provisional password expiry applies to existing sessions', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(expiresAt - 1_000);
  });
  afterEach(() => jest.useRealTimers());

  it('stops renewing a refresh token once the provisional credential expires', async () => {
    const h = setup();
    await expect(h.auth.refresh('synthetic-refresh')).resolves.toMatchObject({
      accessToken: 'synthetic-access',
    });
    jest.clearAllMocks();
    jest.setSystemTime(expiresAt + 1);
    await expect(h.auth.refresh('synthetic-refresh')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(h.jwt.signAsync).not.toHaveBeenCalled();
    expect(h.prisma.refreshToken.create).not.toHaveBeenCalled();
  });

  it('rejects an already issued JWT at the next authenticated request', async () => {
    const h = setup();
    await expect(h.guard.canActivate(h.context as never)).resolves.toBe(true);
    jest.setSystemTime(expiresAt + 1);
    await expect(
      h.guard.canActivate(h.context as never),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('makes realtime revalidation see the expired user as revoked', async () => {
    const h = setup();
    jest.setSystemTime(expiresAt + 1);
    await expect(h.users.findAuthUserById(h.user.id)).resolves.toBeNull();
    expect(h.prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('rechecks expiry under the session issuance lock if signing crosses the deadline', async () => {
    const h = setup();
    h.jwt.signAsync.mockImplementation(() => {
      jest.setSystemTime(expiresAt + 1);
      return Promise.resolve('synthetic-access');
    });
    await expect(h.auth.refresh('synthetic-refresh')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(h.prisma.refreshToken.create).not.toHaveBeenCalled();
    expect(h.prisma.refreshToken.updateMany).not.toHaveBeenCalled();
  });

  it('preserves sessions after the user has configured their own password', async () => {
    const h = setup();
    h.user.passwordConfiguredAt = new Date(expiresAt - 1_000);
    jest.setSystemTime(expiresAt + 1);
    await expect(h.guard.canActivate(h.context as never)).resolves.toBe(true);
    await expect(h.auth.refresh('synthetic-refresh')).resolves.toMatchObject({
      accessToken: 'synthetic-access',
    });
  });

  it('preserves the existing inclusive 72-hour boundary', async () => {
    const h = setup();
    jest.setSystemTime(expiresAt);
    await expect(h.guard.canActivate(h.context as never)).resolves.toBe(true);
    await expect(h.auth.refresh('synthetic-refresh')).resolves.toMatchObject({
      accessToken: 'synthetic-access',
    });
  });

  it('does not retroactively expire legacy identities without a provisional timestamp', async () => {
    const h = setup();
    h.user.provisionalPasswordAt = null;
    jest.setSystemTime(expiresAt + 1);
    await expect(h.users.findAuthUserById(h.user.id)).resolves.not.toBeNull();
  });
});
