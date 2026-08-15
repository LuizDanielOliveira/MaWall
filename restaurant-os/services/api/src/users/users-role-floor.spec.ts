import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { SetUserRolesDto } from './dto/user.dto';
import { UsersService } from './users.service';

/**
 * PISO DE CARGO — o unico gesto de "remover" que a tela oferece e desmarcar os
 * cargos, e o servidor aceitava a lista vazia: o usuario ficava sem nenhum
 * `UserRole` (portanto sem nem `system.access`), continuava logando e caia num
 * produto onde toda secao nega acesso.
 *
 * Estes casos provam a recusa nas DUAS camadas, porque elas cobrem publicos
 * diferentes: o DTO fecha a porta HTTP, e o servico fecha a porta de qualquer
 * chamador interno (seed, job, provisionamento) que nunca encosta no DTO.
 */
describe('UsersService — piso de cargo (nenhum usuario sem cargo)', () => {
  const actor: JwtPayload = {
    sub: 'admin-1',
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    email: 'admin@tenant-a.example',
    authVersion: 1,
  };

  const ROLE_FLOOR_MESSAGE =
    'Um usuário precisa de pelo menos um cargo. Para tirar o acesso sem apagar a conta, use Desativar ou Bloquear — os cargos ficam salvos e voltam quando você reativar.';

  function setup() {
    const prisma = {
      user: {
        // `getUser` do alvo: existe e pertence ao tenant do ator.
        findFirst: jest.fn().mockResolvedValue({
          id: 'user-1',
          tenantId: 'tenant-a',
          email: 'alvo@tenant-a.example',
          status: 'ACTIVE',
        }),
        // Nenhuma colisao de e-mail: o `create` chega ate a checagem de cargos.
        count: jest.fn().mockResolvedValue(0),
      },
      role: { count: jest.fn().mockResolvedValue(0) },
      branch: { findFirst: jest.fn().mockResolvedValue({ id: 'branch-a' }) },
      $transaction: jest.fn(),
    };
    const authorization = {
      assertCanUseEmail: jest.fn().mockResolvedValue(undefined),
      assertCanManageUser: jest.fn().mockResolvedValue(undefined),
      assertCanAssignRoles: jest.fn().mockResolvedValue(undefined),
    };
    const service = new UsersService(
      prisma as never,
      {} as never,
      {} as never,
      authorization as never,
      {} as never,
    );
    return { service, prisma, authorization };
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('DTO: PUT /users/:id/roles com lista vazia reprova antes de chegar ao servico', async () => {
    const vazio = await validate(
      plainToInstance(SetUserRolesDto, { roleIds: [] }),
      { whitelist: true, forbidNonWhitelisted: true },
    );

    expect(JSON.stringify(vazio)).toContain('arrayNotEmpty');

    // Catraca do outro lado: a lista com um cargo continua passando, senao o
    // piso teria trocado o beco sem saida por um formulario que nunca salva.
    await expect(
      validate(plainToInstance(SetUserRolesDto, { roleIds: ['role-1'] }), {
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    ).resolves.toEqual([]);
  });

  it('setRoles: recusa a lista vazia mesmo sem passar pelo DTO e nao abre transacao', async () => {
    const { service, prisma, authorization } = setup();

    await expect(
      service.setRoles(actor, 'user-1', { roleIds: [] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.setRoles(actor, 'user-1', { roleIds: [] }),
    ).rejects.toThrow(ROLE_FLOOR_MESSAGE);

    // Nenhuma escrita foi tentada: a recusa acontece antes da transacao que
    // apaga os vinculos, entao nao existe janela em que o usuario fique vazio.
    expect(prisma.$transaction).not.toHaveBeenCalled();
    // E a autoridade continua sendo cobrada ANTES da validacao do corpo.
    expect(authorization.assertCanManageUser).toHaveBeenCalledWith(
      actor,
      'user-1',
    );
  });

  it('create: chamador interno com lista vazia tambem e recusado, sem criar usuario', async () => {
    const { service, prisma } = setup();

    await expect(
      service.create(actor, {
        name: 'Novo',
        email: 'novo@tenant-a.example',
        password: 'Senha-forte-123',
        roleIds: [],
      }),
    ).rejects.toThrow(ROLE_FLOOR_MESSAGE);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
