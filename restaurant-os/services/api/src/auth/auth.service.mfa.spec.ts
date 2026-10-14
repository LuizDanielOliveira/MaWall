import type { JwtPayload } from './auth.types';
import { MfaFactorType } from './dto/mfa.dto';
import { AuthService } from './auth.service';

describe('AuthService MFA token semantics', () => {
  const authUser = {
    id: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'owner@example.com',
    name: 'Owner',
    authVersion: 4,
    roles: ['OWNER'],
    permissions: ['role.manage'],
  };
  const actor: JwtPayload = {
    sub: authUser.id,
    tenantId: authUser.tenantId,
    branchId: authUser.branchId,
    email: authUser.email,
    authVersion: authUser.authVersion,
  };

  function setup() {
    const signedPayloads: JwtPayload[] = [];
    const signAsync = jest.fn((payload: JwtPayload) => {
      signedPayloads.push(payload);
      return Promise.resolve('access-token');
    });
    const jwtService = {
      signAsync,
    };
    const usersService = {
      findAuthUserById: jest.fn().mockResolvedValue(authUser),
    };
    const prisma = {
      $queryRaw: jest
        .fn()
        .mockResolvedValue([
          { authVersion: authUser.authVersion, status: 'ACTIVE' },
        ]),
      $transaction: jest.fn(
        (operation: (tx: unknown) => Promise<unknown>): Promise<unknown> =>
          operation(prisma),
      ),
      refreshToken: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'refresh-1',
          userId: authUser.id,
          authVersion: authUser.authVersion,
          user: { tenantId: authUser.tenantId },
          // A rotacao passou a exigir estes campos: ela MARCA `revokedAt` em vez
          // de apagar, para que reapresentar um token ja trocado seja detectavel
          // como reuso (auditoria A13).
          revokedAt: null,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000),
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue({ id: 'refresh-2' }),
      },
    };
    const mfaService = {
      stepUp: jest.fn().mockResolvedValue({ verifiedAt: 1_800_000_000 }),
    };
    const configService = {
      get: jest.fn((key: string, fallback?: string) => {
        if (key === 'JWT_ACCESS_EXPIRES_IN') return '15m';
        if (key === 'JWT_REFRESH_EXPIRES_IN') return '7d';
        return fallback;
      }),
      getOrThrow: jest.fn().mockReturnValue('access-secret'),
    };
    const service = new AuthService(
      usersService as never,
      jwtService as never,
      configService as never,
      { create: jest.fn() } as never,
      prisma as never,
      mfaService as never,
    );
    return { service, signedPayloads };
  }

  it('does not preserve a step-up proof through refresh', async () => {
    const { service, signedPayloads } = setup();

    await service.stepUp(actor, {
      type: MfaFactorType.TOTP,
      code: '123456',
    });
    await service.refresh('raw-refresh-token');

    const [firstPayload, refreshedPayload] = signedPayloads;
    expect(firstPayload).toMatchObject({
      mfaVerifiedAt: 1_800_000_000,
      amr: ['pwd', 'mfa'],
    });
    expect(refreshedPayload).toMatchObject({ amr: ['pwd'] });
    expect(refreshedPayload).not.toHaveProperty('mfaVerifiedAt');
  });
});
