import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { MfaFactorType } from './dto/mfa.dto';
import { MfaService } from './mfa.service';

const verifyMock = jest.fn();

describe('MfaService concurrency and recovery', () => {
  const user = {
    id: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'owner@example.com',
    name: 'Owner',
    authVersion: 3,
    status: UserStatus.ACTIVE,
  };

  function setup() {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: user.id }]),
      mfaLoginChallenge: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        create: jest.fn(),
      },
      multiFactorCredential: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      mfaRecoveryCode: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      auditLog: { create: jest.fn().mockResolvedValue({ id: 'audit-1' }) },
    };
    const prisma = {
      multiFactorCredential: {
        findUnique: jest.fn().mockResolvedValue({
          userId: user.id,
          secretCiphertext: Buffer.from('cipher'),
          secretIv: Buffer.alloc(12),
          secretAuthTag: Buffer.alloc(16),
          keyVersion: 1,
          lastUsedTimeStep: null,
        }),
      },
      mfaRecoveryCode: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      mfaLoginChallenge: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'challenge-1',
          userId: user.id,
          tokenHash: 'hash',
          authVersion: user.authVersion,
          remember: false,
          // A COLUNA GUARDA O PSEUDONIMO, nao o endereco. O `127.0.0.1` saiu
          // daqui porque saiu do banco: `MfaLoginChallenge.ip` virou `ipRef`
          // e a transformacao passou a acontecer na ESCRITA do desafio.
          ipRef: 'ab'.repeat(12),
          expiresAt: new Date(Date.now() + 60_000),
          consumedAt: null,
          user,
        }),
      },
      user: {
        // `stepUp` passou a ler o lockout da conta antes de avaliar o fator.
        findUnique: jest.fn().mockResolvedValue({
          failedLoginAttempts: 0,
          loginLockedUntil: null,
        }),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const crypto = {
      decrypt: jest.fn().mockReturnValue('BASE32SECRETBASE32SECRET'),
      encrypt: jest.fn(),
      needsRotation: jest.fn().mockReturnValue(false),
    };
    const totp = { verify: verifyMock };
    const service = new MfaService(
      prisma as never,
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      crypto as never,
      totp as never,
    );
    return { service, prisma, tx };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    verifyMock.mockResolvedValue({
      valid: true,
      delta: 0,
      epoch: 1_800_000_000,
      timeStep: 60_000_000,
    });
  });

  it('allows only one concurrent consumer of a login challenge', async () => {
    const { service, tx } = setup();
    tx.mfaLoginChallenge.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });

    const attempts = await Promise.allSettled([
      service.completeLoginChallenge('challenge-token', {
        type: MfaFactorType.TOTP,
        code: '123456',
      }),
      service.completeLoginChallenge('challenge-token', {
        type: MfaFactorType.TOTP,
        code: '123456',
      }),
    ]);

    expect(
      attempts.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(1);
    expect(attempts.filter(({ status }) => status === 'rejected')).toHaveLength(
      1,
    );
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
    const auditCalls = tx.auditLog.create.mock.calls as unknown as Array<
      [{ data: { metadata: { ipRef: string } } }]
    >;
    const auditPayload = auditCalls[0][0];
    expect(auditPayload.data.metadata.ipRef).toMatch(/^[0-9a-f]{24}$/);
    expect(JSON.stringify(auditPayload)).not.toContain('127.0.0.1');
    expect(auditPayload?.data.metadata).not.toHaveProperty('ip');
  });

  it('rejects replay when the TOTP timestep CAS has already advanced', async () => {
    const { service, tx } = setup();
    tx.multiFactorCredential.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const actor = { sub: user.id, ...user };

    const accepted = await service.stepUp(actor, {
      type: MfaFactorType.TOTP,
      code: '123456',
    });
    expect(typeof accepted.verifiedAt).toBe('number');
    await expect(
      service.stepUp(actor, { type: MfaFactorType.TOTP, code: '123456' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('consumes a recovery code exactly once', async () => {
    const { service, prisma, tx } = setup();
    const normalized = '0123456789ABCDEF0123';
    const codeHash = await argon2.hash(normalized);
    prisma.mfaRecoveryCode.findMany.mockResolvedValue([
      { id: 'recovery-1', codeHash },
    ]);
    tx.mfaRecoveryCode.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    const factor = {
      type: MfaFactorType.RECOVERY,
      code: '01234-56789-ABCDE-F0123',
    };
    const actor = { sub: user.id, ...user };

    const accepted = await service.stepUp(actor, factor);
    expect(typeof accepted.verifiedAt).toBe('number');
    await expect(service.stepUp(actor, factor)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(tx.mfaRecoveryCode.updateMany).toHaveBeenCalledTimes(2);
  });

  it('fails the factor operation when transactional audit fails', async () => {
    const { service, tx } = setup();
    tx.auditLog.create.mockRejectedValueOnce(new Error('audit unavailable'));
    const actor = { sub: user.id, ...user };

    await expect(
      service.stepUp(actor, { type: MfaFactorType.TOTP, code: '123456' }),
    ).rejects.toThrow('audit unavailable');
    expect(tx.multiFactorCredential.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('does not promote enrollment A when a locked enrollment B replaced it', async () => {
    const enrollmentAUpdatedAt = new Date('2026-07-13T04:00:00.000Z');
    const enrollmentBUpdatedAt = new Date('2026-07-13T04:01:00.000Z');
    const enrollmentA = {
      userId: user.id,
      secretCiphertext: Uint8Array.from([1]),
      secretIv: new Uint8Array(12),
      secretAuthTag: new Uint8Array(16),
      keyVersion: 1,
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date('2026-07-13T03:59:00.000Z'),
      updatedAt: enrollmentAUpdatedAt,
      user: {
        id: user.id,
        tenantId: user.tenantId,
        branchId: user.branchId,
        status: UserStatus.ACTIVE,
      },
    };
    const currentEnrollmentUpdatedAt = enrollmentBUpdatedAt;
    let claimedUserId: string | undefined;
    let claimedUpdatedAt: Date | undefined;
    let claimedExpiry: Date | undefined;
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ id: user.id }]),
      user: {
        findUnique: jest.fn().mockResolvedValue({ status: UserStatus.ACTIVE }),
      },
      mfaEnrollment: {
        deleteMany: jest.fn(
          (args: {
            where: {
              userId: string;
              updatedAt: Date;
              expiresAt: { gt: Date };
            };
          }): Promise<{ count: number }> => {
            claimedUserId = args.where.userId;
            claimedUpdatedAt = args.where.updatedAt;
            claimedExpiry = args.where.expiresAt.gt;
            return Promise.resolve({
              count:
                args.where.updatedAt.getTime() ===
                currentEnrollmentUpdatedAt.getTime()
                  ? 1
                  : 0,
            });
          },
        ),
      },
    };
    const prisma = {
      mfaEnrollment: {
        findUnique: jest.fn().mockResolvedValue(enrollmentA),
      },
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
        callback(tx),
      ),
    };
    const crypto = {
      decrypt: jest.fn().mockReturnValue('BASE32SECRETBASE32SECRET'),
      encrypt: jest.fn().mockReturnValue({
        secretCiphertext: Uint8Array.from([2]),
        secretIv: new Uint8Array(12),
        secretAuthTag: new Uint8Array(16),
        keyVersion: 1,
      }),
    };
    const service = new MfaService(
      prisma as never,
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      crypto as never,
      { verify: verifyMock } as never,
    );

    await expect(
      service.confirmEnrollment(user.id, '123456'),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.mfaEnrollment.deleteMany).toHaveBeenCalledTimes(1);
    expect(claimedUserId).toBe(user.id);
    expect(claimedUpdatedAt).toBe(enrollmentAUpdatedAt);
    expect(claimedExpiry).toBeInstanceOf(Date);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.user.findUnique.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER,
    );
    expect(currentEnrollmentUpdatedAt).toBe(enrollmentBUpdatedAt);
  });
});
