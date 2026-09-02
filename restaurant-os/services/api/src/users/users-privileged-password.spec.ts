import { BadRequestException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { UsersService } from './users.service';

/**
 * SENHA FORTE POR PERMISSAO EFETIVA, E NAO POR NOME DE CARGO.
 *
 * Achado AUTH-03 (auditoria de 02/09/2026): `PRIVILEGED_ROLE_KEYS =
 * ['owner','admin','manager']` era a unica porta para o estimador zxcvbn. Um
 * cargo criado pelo cliente recebe chave derivada do nome ("lider-de-loja") e
 * nunca era privilegiado — mesmo carregando `user.manage`, `role.manage` ou
 * `cash_register.adjust`. E `setRoles` promovia sem reavaliar: a senha de 8
 * caracteres do garcom continuava valendo quando ele virava gerente.
 *
 * Estes casos provam as duas metades: a decisao passa a olhar as PERMISSOES
 * dos cargos, e a promocao que cruza o limiar invalida a senha aceita sob o
 * piso mais fraco, exigindo redefinicao avaliada como privilegiada.
 */
describe('UsersService — senha forte por permissao efetiva', () => {
  const actor: JwtPayload = {
    sub: 'admin-1',
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    email: 'admin@tenant-a.example',
    authVersion: 1,
  };

  type RoleRow = {
    id: string;
    key: string;
    permissions: Array<{ permission: { key: string } }>;
  };

  const LIDER_DE_LOJA: RoleRow = {
    id: 'role-lider',
    // Chave derivada do nome: NUNCA cai em owner/admin/manager.
    key: 'lider-de-loja',
    permissions: [
      { permission: { key: 'system.access' } },
      { permission: { key: 'user.manage' } },
      { permission: { key: 'cash_register.adjust' } },
    ],
  };
  const GARCOM: RoleRow = {
    id: 'role-garcom',
    key: 'waiter',
    permissions: [
      { permission: { key: 'system.access' } },
      { permission: { key: 'order.create' } },
    ],
  };

  function setup(input: { currentRoles: RoleRow[]; targetRoles: RoleRow[] }) {
    const byId = new Map(
      [...input.currentRoles, ...input.targetRoles].map((role) => [
        role.id,
        role,
      ]),
    );
    const resolveRoles = (args: { where: { id?: { in: string[] } } }) =>
      Promise.resolve(
        (args.where.id?.in ?? [])
          .map((id) => byId.get(id))
          .filter((role): role is RoleRow => Boolean(role)),
      );
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      user: {
        findFirst: jest.fn().mockResolvedValue({
          status: 'ACTIVE',
          roles: input.currentRoles.map((role) => ({
            role: { key: role.key },
          })),
        }),
        count: jest.fn().mockResolvedValue(1),
        create: jest.fn().mockResolvedValue({ id: 'user-1' }),
        // Tipado porque o teste LE `mock.calls`: sem os genericos a leitura
        // seria `any` e cairia no orcamento de lint da API.
        update: jest
          .fn<Promise<{ id: string }>, [{ data: Record<string, unknown> }]>()
          .mockResolvedValue({ id: 'user-1' }),
      },
      role: { findMany: jest.fn(resolveRoles) },
      userRole: {
        findMany: jest
          .fn()
          .mockResolvedValue(input.currentRoles.map((role) => ({ role }))),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      refreshToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
      accountActionToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const prisma = {
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'user-1',
          tenantId: 'tenant-a',
          email: 'alvo@tenant-a.example',
          name: 'Alvo',
          status: 'ACTIVE',
          roles: [],
        }),
        count: jest.fn().mockResolvedValue(0),
      },
      role: {
        count: jest.fn((args: { where: { id: { in: string[] } } }) =>
          Promise.resolve(new Set(args.where.id.in).size),
        ),
        findMany: jest.fn(resolveRoles),
      },
      userRole: {
        findMany: jest
          .fn()
          .mockResolvedValue(input.currentRoles.map((role) => ({ role }))),
      },
      branch: { findFirst: jest.fn().mockResolvedValue({ id: 'branch-a' }) },
      // Toggle "Exigir senha forte" da filial desligado: so a camada
      // privilegiada decide nestes casos.
      branchSettings: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((work: (client: typeof tx) => unknown) => work(tx)),
    };
    const authorization = {
      assertCanUseEmail: jest.fn().mockResolvedValue(undefined),
      assertCanManageUser: jest.fn().mockResolvedValue(undefined),
      assertCanAssignRoles: jest.fn().mockResolvedValue(undefined),
    };
    const audit = {
      // Mesma razao do `user.update`: o teste le `mock.calls`.
      create: jest
        .fn<
          Promise<void>,
          [{ action: string; metadata?: Record<string, unknown> }]
        >()
        .mockResolvedValue(undefined),
    };
    const realtime = { disconnectUser: jest.fn(), emitToBranch: jest.fn() };
    const capacity = {
      assertUserActivationAllowedWithin: jest.fn().mockResolvedValue(undefined),
    };
    const service = new UsersService(
      prisma as never,
      audit as never,
      realtime as never,
      authorization as never,
      capacity as never,
    );
    // `findOneDetail` no fim de `setRoles` le o usuario de novo; o teste nao
    // esta interessado nessa projecao.
    jest
      .spyOn(service, 'findOneDetail')
      .mockResolvedValue({ id: 'user-1' } as never);
    return { service, prisma, tx, audit };
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('create: cargo personalizado com user.manage exige senha forte, mesmo sem chave owner/admin/manager', async () => {
    const { service, prisma } = setup({
      currentRoles: [],
      targetRoles: [LIDER_DE_LOJA],
    });

    const refusal = await service
      .create(actor, {
        name: 'Lider',
        email: 'lider@tenant-a.example',
        password: 'senha1234',
        roleIds: [LIDER_DE_LOJA.id],
      })
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(BadRequestException);
    expect((refusal as BadRequestException).message).toMatch(
      /conta privilegiada/i,
    );
    // Recusa ANTES de qualquer escrita.
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('create: cargo so operacional continua aceitando a senha comum', async () => {
    const { service, prisma } = setup({
      currentRoles: [],
      targetRoles: [GARCOM],
    });

    await service.create(actor, {
      name: 'Garcom',
      email: 'garcom@tenant-a.example',
      password: 'senha1234',
      roleIds: [GARCOM.id],
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('setRoles: a promocao que cruza o limiar privilegiado invalida a senha e exige redefinicao', async () => {
    const { service, tx, audit } = setup({
      currentRoles: [GARCOM],
      targetRoles: [LIDER_DE_LOJA],
    });

    const result = (await service.setRoles(actor, 'user-1', {
      roleIds: [LIDER_DE_LOJA.id],
    })) as { passwordResetRequired?: boolean };

    expect(result.passwordResetRequired).toBe(true);
    const userUpdate = tx.user.update.mock.calls.at(0)?.at(0) as {
      data: Record<string, unknown>;
    };
    // A senha aceita como "garcom" NAO foi avaliada pelo piso privilegiado:
    // ela deixa de valer aqui, e nao na proxima auditoria.
    expect(userUpdate.data).toMatchObject({
      passwordConfiguredAt: null,
      provisionalPasswordAt: null,
      authVersion: { increment: 1 },
    });
    // Nenhum link antigo sobrevive como segunda chave da conta promovida.
    expect(tx.accountActionToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', consumedAt: null, revokedAt: null },
      }),
    );
    const auditCall = audit.create.mock.calls.at(0)?.at(0) as {
      action: string;
      metadata?: Record<string, unknown>;
    };
    expect(auditCall.action).toBe('user.roles_updated');
    expect(auditCall.metadata).toMatchObject({
      passwordResetRequired: true,
    });
  });

  it('setRoles: quem ja era privilegiado troca de cargo sem perder a senha', async () => {
    const { service, tx } = setup({
      currentRoles: [LIDER_DE_LOJA],
      targetRoles: [LIDER_DE_LOJA, GARCOM],
    });

    const result = (await service.setRoles(actor, 'user-1', {
      roleIds: [LIDER_DE_LOJA.id, GARCOM.id],
    })) as { passwordResetRequired?: boolean };

    expect(result.passwordResetRequired).toBe(false);
    const userUpdate = tx.user.update.mock.calls.at(0)?.at(0) as {
      data: Record<string, unknown>;
    };
    expect(userUpdate.data).not.toHaveProperty('passwordConfiguredAt');
  });

  it('setRoles: rebaixar um privilegiado para operacional tambem nao mexe na senha', async () => {
    const { service, tx } = setup({
      currentRoles: [LIDER_DE_LOJA],
      targetRoles: [GARCOM],
    });

    const result = (await service.setRoles(actor, 'user-1', {
      roleIds: [GARCOM.id],
    })) as { passwordResetRequired?: boolean };

    expect(result.passwordResetRequired).toBe(false);
    const userUpdate = tx.user.update.mock.calls.at(0)?.at(0) as {
      data: Record<string, unknown>;
    };
    expect(userUpdate.data).not.toHaveProperty('passwordConfiguredAt');
  });
});
