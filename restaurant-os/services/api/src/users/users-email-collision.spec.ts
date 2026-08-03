import { ConflictException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { TenantContextService } from '../database/tenant-context.service';
import {
  createTenantGuardHook,
  readTenantGuardViolations,
  resetTenantGuardViolations,
  TenantIsolationViolationError,
  type TenantGuardMode,
} from '../database/tenant-guard.extension';
import { UsersService } from './users.service';

/**
 * A checagem de e-mail duplicado e o unico acesso LEGITIMO e deliberadamente
 * global do modulo: `User.email` e unique no banco inteiro, entao detectar a
 * colisao exige perguntar por todos os tenants. Estes casos exercitam o servico
 * atraves do guard REAL em `enforce` — o modo para o qual producao vai migrar —
 * para provar que a pergunta continua sendo feita sem trazer a linha alheia.
 */
describe('UsersService — colisao global de e-mail sob o guard de tenant', () => {
  const actor: JwtPayload = {
    sub: 'admin-1',
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    email: 'admin@tenant-a.example',
    authVersion: 1,
  };

  const SHARED_EMAIL = 'compartilhado@example.com';
  const foreignUser = {
    id: 'user-b',
    tenantId: 'tenant-b',
    email: SHARED_EMAIL,
  };
  const ownUser = { id: 'user-a', tenantId: 'tenant-a', email: 'a@a.example' };

  function setup(mode: TenantGuardMode = 'enforce', rows = [foreignUser]) {
    const tenantContext = new TenantContextService();
    const guard = createTenantGuardHook({
      tenantContext,
      mode,
      scopedModels: new Set(['User']),
      logger: { error: jest.fn(), warn: jest.fn() },
    });

    // Cada delegate passa pelo hook real, entao o spec mede o comportamento do
    // guard e nao uma imitacao dele.
    const through = (operation: string, args: unknown, run: () => unknown) =>
      guard({
        model: 'User',
        operation,
        args,
        query: () => Promise.resolve(run()),
      });
    const byEmail = (args: unknown) => {
      const where = (
        args as { where?: { email?: string; id?: { not?: string } } }
      )?.where;
      return rows.filter(
        (row) =>
          row.email === where?.email &&
          (where?.id?.not === undefined || row.id !== where.id.not),
      );
    };

    const prisma = {
      user: {
        count: jest.fn((args: unknown) =>
          through('count', args, () => byEmail(args).length),
        ),
        findUnique: jest.fn((args: unknown) =>
          through('findUnique', args, () => byEmail(args)[0] ?? null),
        ),
        findFirst: jest.fn((args: unknown) =>
          through('findFirst', args, () => ownUser),
        ),
      },
    };
    const authorization = {
      assertCanUseEmail: jest.fn().mockResolvedValue(undefined),
      assertCanManageUser: jest.fn().mockResolvedValue(undefined),
    };

    const service = new UsersService(
      prisma as never,
      {} as never,
      {} as never,
      authorization as never,
      {} as never,
    );
    return { service, prisma, tenantContext, guard };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    resetTenantGuardViolations();
  });

  it('create: e-mail usado em OUTRO tenant responde 409, nao violacao de isolamento', async () => {
    const { service, prisma, tenantContext } = setup('enforce');

    await expect(
      tenantContext.runWithTenant('tenant-a', () =>
        service.create(actor, {
          email: SHARED_EMAIL,
          name: 'Novo',
          password: 'Senha-forte-123',
          roleIds: [],
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    // O guard tem de ficar silencioso: nenhuma linha de outro tenant foi tocada.
    expect(readTenantGuardViolations()).toEqual([]);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.count).toHaveBeenCalledWith({
      where: { email: SHARED_EMAIL },
    });
  });

  it('create: colisao dentro do PROPRIO tenant continua sendo 409', async () => {
    const { service, tenantContext } = setup('enforce', [ownUser]);

    await expect(
      tenantContext.runWithTenant('tenant-a', () =>
        service.create(actor, {
          email: ownUser.email,
          name: 'Novo',
          password: 'Senha-forte-123',
          roleIds: [],
        }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('update: troca para e-mail de outro tenant responde 409, nao violacao', async () => {
    const { service, prisma, tenantContext } = setup('enforce');

    await expect(
      tenantContext.runWithTenant('tenant-a', () =>
        service.update(actor, ownUser.id, { email: SHARED_EMAIL }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(readTenantGuardViolations()).toEqual([]);
    expect(prisma.user.count).toHaveBeenCalledWith({
      where: { email: SHARED_EMAIL, id: { not: ownUser.id } },
    });
  });

  // Catraca da correcao: se alguem devolver a leitura de LINHA para o check, o
  // guard passa a barrar um fluxo legitimo em producao. Este caso prova que o
  // perigo e real, e nao uma precaucao teorica.
  it('a forma antiga (leitura da linha) estouraria o guard em enforce', async () => {
    const { prisma, tenantContext } = setup('enforce');

    await expect(
      tenantContext.runWithTenant('tenant-a', () =>
        prisma.user.findUnique({ where: { email: SHARED_EMAIL } }),
      ),
    ).rejects.toBeInstanceOf(TenantIsolationViolationError);

    expect(readTenantGuardViolations()).toEqual([
      { model: 'User', operation: 'findUnique', kind: 'result', count: 1 },
    ]);
  });
});
