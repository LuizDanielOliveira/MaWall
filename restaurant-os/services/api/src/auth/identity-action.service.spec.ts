import { BadRequestException } from '@nestjs/common';
import { AccountActionTokenType } from '@prisma/client';
import { createHash } from 'node:crypto';
import { IdentityActionService } from './identity-action.service';

describe('IdentityActionService', () => {
  function setup(config: Record<string, unknown> = {}) {
    type UpdateManyArgs = {
      where: {
        userId?: string;
        id?: string;
        type?: AccountActionTokenType;
        consumedAt: null;
        revokedAt: null;
      };
      data: { revokedAt?: Date; consumedAt?: Date };
    };
    type CreateTokenArgs = { data: { tokenHash: string } };
    type UserUpdateArgs = {
      where: { tenantId_id: { tenantId: string; id: string } };
      data: {
        passwordHash: string;
        passwordConfiguredAt: Date;
        provisionalPasswordAt: Date | null;
        authVersion: { increment: number };
        failedLoginAttempts: number;
        loginLockedUntil: null;
      };
    };
    type AuditPayload = {
      action: string;
      metadata?: Record<string, unknown>;
    };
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
        // Nenhum link vigente: a recuperacao publica emite normalmente. Os
        // casos com link vivo moram em `identity-action.public-reset.spec.ts`.
        findFirst: jest.fn().mockResolvedValue(null),
      },
      user: {
        findUnique: jest.fn(),
        update: jest
          .fn<Promise<{ id: string }>, [UserUpdateArgs]>()
          .mockResolvedValue({ id: 'user-1' }),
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
      createWithin: jest
        .fn<Promise<{ id: string }>, [unknown, AuditPayload]>()
        .mockResolvedValue({ id: 'audit-1' }),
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

  /**
   * A chave do lock de emissao e por usuario E por tipo: um lock global
   * serializaria clientes distintos, e um lock so por usuario deixaria convite
   * e recuperacao correrem juntos sobre o mesmo indice parcial. Antes so o
   * TEXTO do template era conferido (identity-action-security-contract).
   */
  it('serializa a emissao por usuario e por tipo de acao, e so isso', async () => {
    const { service, tx } = setup();
    const issue = (userId: string, type: AccountActionTokenType) =>
      service.issueWithin(tx as never, {
        userId,
        type,
        createdBy: 'platform@example.com',
      });

    await issue('user-1', AccountActionTokenType.OWNER_INVITE);
    await issue('user-1', AccountActionTokenType.OWNER_INVITE);
    await issue('user-1', AccountActionTokenType.PASSWORD_RESET);
    await issue('user-2', AccountActionTokenType.OWNER_INVITE);

    const keys = tx.$queryRaw.mock.calls.map((call: unknown[]) => {
      const sql = call[0] as { sql: string; values: unknown[] };
      expect(sql.sql).toContain('pg_advisory_xact_lock');
      return sql.values;
    });
    expect(keys).toEqual([
      ['identity-action-issue:user-1:OWNER_INVITE'],
      ['identity-action-issue:user-1:OWNER_INVITE'],
      ['identity-action-issue:user-1:PASSWORD_RESET'],
      ['identity-action-issue:user-2:OWNER_INVITE'],
    ]);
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

  it('pseudonymizes recovery IP in the transactional audit', async () => {
    const { service, prisma, audit } = setup({
      NODE_ENV: 'development',
      AUTH_ACTION_LINK_DEV_EXPOSE: 'true',
      LOG_PSEUDONYM_KEY: 'k'.repeat(32),
    });
    prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      status: 'ACTIVE',
    });

    await service.requestPasswordReset('user@example.com', '203.0.113.42');

    const auditPayload = audit.createWithin.mock.calls.at(0)?.at(1);
    const auditMetadata: unknown = auditPayload?.metadata;
    const requestedIpRef: unknown =
      auditMetadata && typeof auditMetadata === 'object'
        ? Reflect.get(auditMetadata, 'requestedIpRef')
        : undefined;
    expect(typeof requestedIpRef).toBe('string');
    expect(requestedIpRef).toMatch(/^[0-9a-f]{24}$/);
    expect(JSON.stringify(auditPayload)).not.toContain('203.0.113.42');
    expect(auditMetadata).not.toHaveProperty('requestedIp');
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

  /**
   * O defeito nao era o token que nao nasce — era a FRASE que dizia que nasceu.
   *
   * Sem provedor de e-mail, nao emitir e a decisao certa; afirmar que "as
   * instrucoes serao enviadas" e o que deixava um funcionario esperando um
   * e-mail inexistente em vez de procurar o gerente. Este teste trava a
   * honestidade da resposta, e nao o formato dela.
   */
  it('em producao nao promete envio: diz que a recuperacao por e-mail nao esta ativa', async () => {
    const { service } = setup({
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://app.example.com',
    });

    const result = await service.requestPasswordReset(
      'user@example.com',
      '127.0.0.1',
    );

    expect(result.accepted).toBe(false);
    expect(result).toMatchObject({ code: 'PASSWORD_RESET_EMAIL_UNAVAILABLE' });
    // Nenhuma variacao de "enviado/enviaremos" pode sobrar na frase: e
    // exatamente a promessa que nao pode ser cumprida.
    expect(result.message).not.toMatch(/enviad|enviar|enviare/i);
    // E a saida que existe DE VERDADE tem de estar dita, senao a tela troca uma
    // mentira por um beco sem saida.
    expect(result.message).toMatch(/redefinir sua senha/i);
  });

  /**
   * Honestidade NAO pode custar a nao-enumeracao.
   *
   * `GENERIC_ACCEPTED` existia para impedir que esta tela virasse um oraculo de
   * "este e-mail tem conta aqui?". A resposta honesta e devolvida antes de
   * qualquer consulta, entao ela e identica para conta ativa e para endereco
   * inventado — inclusive quando o mock de usuario responderia com um registro.
   */
  it('a resposta de producao e identica para conta existente e inexistente', async () => {
    const existente = setup({ NODE_ENV: 'production' });
    existente.prisma.user.findFirst.mockResolvedValue({
      id: 'user-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      status: 'ACTIVE',
    });
    const inexistente = setup({ NODE_ENV: 'production' });
    inexistente.prisma.tenant.findFirst.mockResolvedValue(null);
    inexistente.prisma.user.findFirst.mockResolvedValue(null);

    const comConta = await existente.service.requestPasswordReset(
      'user@example.com',
      '127.0.0.1',
    );
    const semConta = await inexistente.service.requestPasswordReset(
      'ninguem@example.com',
      '127.0.0.1',
    );

    expect(JSON.stringify(comConta)).toBe(JSON.stringify(semConta));
    // E nenhum dos dois caminhos toca o banco: sem consulta nao ha nem sequer
    // diferenca de TEMPO de resposta para medir.
    expect(existente.prisma.user.findFirst).not.toHaveBeenCalled();
    expect(inexistente.prisma.user.findFirst).not.toHaveBeenCalled();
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
        roles: [{ role: { key: 'waiter', permissions: [] } }],
      },
    });

    await expect(
      service.complete('A'.repeat(64), 'Safe-passphrase-2026'),
    ).resolves.toEqual({ success: true });

    const consumed = tx.accountActionToken.updateMany.mock.calls.at(0)?.at(0);
    expect(consumed?.where.id).toBe('action-1');
    expect(consumed?.where.consumedAt).toBeNull();
    expect(consumed?.where.revokedAt).toBeNull();
    expect(consumed?.data.consumedAt).toBeInstanceOf(Date);
    const userUpdate = tx.user.update.mock.calls.at(0)?.at(0);
    expect(typeof userUpdate?.data.passwordHash).toBe('string');
    expect(userUpdate?.data.passwordConfiguredAt).toBeInstanceOf(Date);
    expect(userUpdate).toEqual({
      // Chave COMPOSTA: `User` e tenant-scoped, e atualizar so por `id`
      // dependeria de o uuid nunca colidir entre inquilinos.
      where: {
        tenantId_id: { tenantId: 'tenant-1', id: 'user-1' },
      },
      data: {
        passwordHash: userUpdate?.data.passwordHash,
        passwordConfiguredAt: userUpdate?.data.passwordConfiguredAt,
        // O TITULAR ASSUMIU: a marca da credencial entregue pela plataforma
        // cai aqui, e nao em lugar nenhum — ver `provisional-credential.ts`.
        provisionalPasswordAt: null,
        authVersion: { increment: 1 },
        // Redefinir a senha libera o bloqueio por tentativas. Sem isto o
        // usuario acertaria a senha nova e continuaria trancado — e o
        // caminho de recuperacao que existe justamente para destravar.
        failedLoginAttempts: 0,
        loginLockedUntil: null,
      },
    });
    expect(tx.refreshToken.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
    });
    const auditCall = audit.createWithin.mock.calls.at(0);
    expect(auditCall?.at(0)).toBe(tx);
    expect(auditCall?.at(1)?.action).toBe('auth.password_reset_completed');
  });

  it('refuses a weak owner password with the missing requirements, without burning the invite', async () => {
    const { service, tx } = setup();
    tx.accountActionToken.findUnique.mockResolvedValue({
      id: 'action-1',
      userId: 'user-1',
      type: AccountActionTokenType.OWNER_INVITE,
      expiresAt: new Date(Date.now() + 60_000),
      consumedAt: null,
      revokedAt: null,
      user: {
        id: 'user-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        email: 'dono@demo.com',
        name: 'Dono Demo',
        status: 'ACTIVE',
        roles: [{ role: { key: 'owner', permissions: [] } }],
      },
    });

    // 8 caracteres: passa na regra que a tela antiga prometia e reprova na
    // politica real. O corpo do 400 precisa dizer o que falta.
    const refusal = await service
      .complete('C'.repeat(64), 'admin123')
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(BadRequestException);
    const response = (refusal as BadRequestException).getResponse() as {
      code?: string;
      message?: string;
      requirements?: string[];
    };
    expect(response.code).toBe('PRIVILEGED_PASSWORD_WEAK');
    expect(response.message).toContain('conta privilegiada');
    expect(response.message).toContain('mínimo é 3');
    expect(response.requirements?.length).toBeGreaterThan(0);
    // O convite continua valido: senha fraca nao pode consumir o token e
    // deixar o dono sem caminho de volta.
    expect(tx.accountActionToken.updateMany).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
  });

  /**
   * AUTH-03 (02/09/2026): a chave do cargo era a unica porta para a politica
   * forte. Um cargo criado pelo cliente com `role.manage` passava pelo piso
   * comum de 8 caracteres — e `role.manage` e a permissao que devolve
   * qualquer outra a qualquer um.
   */
  it('recusa senha fraca para cargo personalizado com permissao privilegiada', async () => {
    const { service, tx } = setup();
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
        email: 'lider@demo.com',
        name: 'Lider de Loja',
        status: 'ACTIVE',
        roles: [
          {
            role: {
              key: 'lider-de-loja',
              permissions: [
                { permission: { key: 'system.access' } },
                { permission: { key: 'role.manage' } },
              ],
            },
          },
        ],
      },
    });

    const refusal = await service
      .complete('D'.repeat(64), 'senha1234')
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(BadRequestException);
    expect(
      ((refusal as BadRequestException).getResponse() as { code?: string })
        .code,
    ).toBe('PRIVILEGED_PASSWORD_WEAK');
    expect(tx.accountActionToken.updateMany).not.toHaveBeenCalled();
    expect(tx.user.update).not.toHaveBeenCalled();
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
