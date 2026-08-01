import { BadRequestException } from '@nestjs/common';
import { AccountActionTokenType } from '@prisma/client';
import { createHash } from 'node:crypto';
import { IdentityActionService } from './identity-action.service';

describe('IdentityActionService', () => {
  function setup(config: Record<string, unknown> = {}) {
    type UpdateManyArgs = {
      where: {
        userId: string;
        type: AccountActionTokenType;
        consumedAt: null;
        revokedAt: null;
      };
      data: { revokedAt: Date };
    };
    type CreateTokenArgs = { data: { tokenHash: string } };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      accountActionToken: {
        updateMany: jest
          .fn<Promise<{ count: number }>, [UpdateManyArgs]>()
          .mockResolvedValue({ count: 1 }),
        create: jest
          .fn<Promise<{ id: string }>, [CreateTokenArgs]>()
          .mockResolvedValue({ id: 'action-1' }),
        findUnique: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
        update: jest.fn().mockResolvedValue({ id: 'user-1' }),
      },
      refreshToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const prisma = {
      // A recuperacao de senha resolve o TENANT primeiro: o e-mail e unico
      // globalmente, mas `User` continua tenant-scoped, entao procurar o
      // usuario sem a raiz devolveria o registro de outro inquilino. Sem
      // tenant, nao ha usuario — e e assim que o teste representa "e-mail
      // inexistente".
      tenant: { findFirst: jest.fn().mockResolvedValue({ id: 'tenant-1' }) },
      user: { findUnique: jest.fn(), findFirst: jest.fn() },
      $transaction: jest.fn((work: (client: typeof tx) => unknown) => work(tx)),
    };
    const configService = {
      get: jest.fn((key: string, fallback?: unknown) =>
        Object.prototype.hasOwnProperty.call(config, key)
          ? config[key]
          : fallback,
      ),
    };
    const audit = {
      createWithin: jest.fn().mockResolvedValue({ id: 'audit-1' }),
    };
    const service = new IdentityActionService(
      prisma as never,
      configService as never,
      audit as never,
    );
    return { service, prisma, tx, audit };
  }

  it('persists only a hash and revokes an older live token', async () => {
    const { service, tx } = setup();

    const issued = await service.issueWithin(tx as never, {
      userId: 'user-1',
      type: AccountActionTokenType.OWNER_INVITE,
      createdBy: 'platform@example.com',
    });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      tx.accountActionToken.updateMany.mock.invocationCallOrder[0],
    );
    expect(
      tx.accountActionToken.updateMany.mock.invocationCallOrder[0],
    ).toBeLessThan(tx.accountActionToken.create.mock.invocationCallOrder[0]);
    expect(issued.token).toMatch(/^[A-Za-z0-9_-]{64}$/);
    const updateManyArgs = tx.accountActionToken.updateMany.mock.calls[0]?.[0];
    expect(updateManyArgs?.where).toEqual({
      userId: 'user-1',
      type: AccountActionTokenType.OWNER_INVITE,
      consumedAt: null,
      revokedAt: null,
    });
    expect(updateManyArgs?.data.revokedAt).toBeInstanceOf(Date);
    const data = tx.accountActionToken.create.mock.calls[0]?.[0]?.data;
    expect(data?.tokenHash).toBe(
      createHash('sha256').update(issued.token).digest('hex'),
    );
    expect(JSON.stringify(data)).not.toContain(issued.token);
  });

  it('places the one-time secret in the URL fragment instead of the request query', () => {
    const { service } = setup({ FRONTEND_URL: 'https://app.example.com' });
    const actionUrl = service.actionUrl(
      { token: 'A'.repeat(64), expiresAt: new Date() },
      AccountActionTokenType.OWNER_INVITE,
    );
    const parsed = new URL(actionUrl);

    expect(parsed.search).toBe('');
    expect(parsed.hash).toContain(`token=${'A'.repeat(64)}`);
    expect(parsed.hash).toContain('mode=invite');
  });

  it('does not disclose whether a recovery email exists', async () => {
    const { service, prisma, tx } = setup({
      NODE_ENV: 'development',
      AUTH_ACTION_LINK_DEV_EXPOSE: 'true',
    });
    prisma.tenant.findFirst.mockResolvedValue(null);
    prisma.user.findFirst.mockResolvedValue(null);

    const response = await service.requestPasswordReset(
      'missing@example.com',
      '127.0.0.1',
    );
    expect(response.accepted).toBe(true);
    expect(typeof response.message).toBe('string');
    expect(tx.accountActionToken.create).not.toHaveBeenCalled();
  });

  it('does not mint unreachable tokens in production without an email transport', async () => {
    const { service, prisma, tx } = setup({
      NODE_ENV: 'production',
      AUTH_ACTION_LINK_DEV_EXPOSE: 'true',
      FRONTEND_URL: 'https://app.example.com',
    });
    // O usuario EXISTE. O ponto do teste e que, sem transporte de e-mail em
    // producao, o servico nem chega a procura-lo: um token que ninguem recebe
    // e um link vivo criado a esmo.
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      status: 'ACTIVE',
    });

    const result = await service.requestPasswordReset(
      'user@example.com',
      '127.0.0.1',
    );

    expect(result).not.toHaveProperty('previewUrl');
    expect(result).not.toHaveProperty('expiresAt');
    // Nenhuma das duas consultas roda — nem a raiz do tenant, nem o usuario.
    expect(prisma.tenant.findFirst).not.toHaveBeenCalled();
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(tx.accountActionToken.create).not.toHaveBeenCalled();
  });

  it('consumes the token exactly once and revokes every active session', async () => {
    const { service, tx, audit } = setup();
    tx.accountActionToken.findUnique.mockResolvedValue({
      id: 'action-1',
      userId: 'user-1',
      type: AccountActionTokenType.PASSWORD_RESET,
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      revokedAt: null,
      user: {
        id: 'user-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        email: 'waiter@example.com',
        name: 'Waiter',
        status: 'ACTIVE',
        roles: [{ role: { key: 'waiter' } }],
      },
    });

    await expect(
      service.complete('A'.repeat(64), 'Safe-passphrase-2026'),
    ).resolves.toEqual({ success: true });

    expect(tx.accountActionToken.updateMany.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'action-1',
          consumedAt: null,
          revokedAt: null,
        }),
        data: { consumedAt: expect.any(Date) },
      }),
    );
    expect(tx.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        // Chave COMPOSTA: `User` e tenant-scoped, e atualizar so por `id`
        // dependeria de o uuid nunca colidir entre inquilinos.
        where: expect.objectContaining({
          tenantId_id: { tenantId: 'tenant-1', id: 'user-1' },
        }),
        data: expect.objectContaining({
          passwordHash: expect.any(String),
          passwordConfiguredAt: expect.any(Date),
          authVersion: { increment: 1 },
          // Redefinir a senha libera o bloqueio por tentativas. Sem isto o
          // usuario acertaria a senha nova e continuaria trancado — e o
          // caminho de recuperacao que existe justamente para destravar.
          failedLoginAttempts: 0,
          loginLockedUntil: null,
        }),
      }),
    );
    expect(tx.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
    });
    expect(audit.createWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ action: 'auth.password_reset_completed' }),
    );
  });

  it('rejects an expired token without changing the password', async () => {
    const { service, tx } = setup();
    tx.accountActionToken.findUnique.mockResolvedValue({
      id: 'action-1',
      userId: 'user-1',
      type: AccountActionTokenType.PASSWORD_RESET,
      expiresAt: new Date(Date.now() - 1),
      consumedAt: null,
      revokedAt: null,
      user: { status: 'ACTIVE' },
    });

    await expect(
      service.complete('B'.repeat(64), 'Safe-passphrase-2026'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.update).not.toHaveBeenCalled();
  });
});
