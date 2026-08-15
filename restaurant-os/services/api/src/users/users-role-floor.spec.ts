import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { OperationalView } from '@prisma/client';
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
  const STREET_FLOOR_MESSAGE =
    'Desligar a visão de rua deixaria este usuário sem nenhum cargo. Dê outro cargo a ele antes de desligar a visão — ou use Desativar/Bloquear para tirar o acesso sem apagar a conta.';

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
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = { disconnectUser: jest.fn(), emitToBranch: jest.fn() };
    const service = new UsersService(
      prisma as never,
      audit as never,
      realtime as never,
      authorization as never,
      {} as never,
    );
    return { service, prisma, authorization, audit, realtime };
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

  /**
   * MESMO PISO, OUTRA PORTA — e a que ninguem digita.
   *
   * `PATCH /users/:id` com `operationalView=FULL` DESANEXA o cargo
   * `street_vendor` sem que o ator tenha citado cargo nenhum. Em quem so tinha
   * esse cargo, o desligamento entrega exatamente a conta viva e vazia que
   * `setRoles` passou a recusar. A cobranca mora DENTRO da transacao
   * (`assertStillHasRoleWithin`), depois do delete, entao o throw e o que
   * desfaz o desligamento.
   *
   * Este caso e o par unitario da prova de banco em
   * `users-last-owner.integration.spec.ts`, e existe aqui porque a interacao
   * ja custou um vermelho: a fixture de
   * `database/cash-duty-segregation-cli.integration.spec.ts` dava ao usuario o
   * cargo de rua como UNICO cargo e a regra recusou a troca de visao,
   * corretamente. Pinado aqui, quem mexer no sync da visao ve o motivo na
   * suite rapida, sem Postgres.
   */
  it('update: desligar a visao de rua do unico cargo e recusado dentro da transacao', async () => {
    const { service, prisma, audit, realtime } = setup();
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      user: {
        update: jest.fn().mockResolvedValue({ id: 'user-1', authVersion: 1 }),
        updateMany: jest.fn(),
      },
      role: { findFirst: jest.fn().mockResolvedValue({ id: 'role-street' }) },
      userRole: {
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
        // O vinculo que morreu era o unico: e este COUNT que o piso le.
        count: jest.fn().mockResolvedValue(0),
      },
      refreshToken: { deleteMany: jest.fn() },
    };
    prisma.$transaction.mockImplementation(
      (run: (client: typeof tx) => unknown) => run(tx),
    );

    await expect(
      service.update(actor, 'user-1', {
        operationalView: OperationalView.FULL,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update(actor, 'user-1', {
        operationalView: OperationalView.FULL,
      }),
    ).rejects.toThrow(STREET_FLOOR_MESSAGE);

    // O desligamento chegou a ser ESCRITO — o piso julga o estado gravado, nao
    // a intencao — e nenhuma consequencia irreversivel saiu junto: sem bump de
    // authVersion, sem apagar refresh token, sem derrubar socket, sem trilha.
    expect(tx.userRole.deleteMany).toHaveBeenCalled();
    expect(tx.user.updateMany).not.toHaveBeenCalled();
    expect(tx.refreshToken.deleteMany).not.toHaveBeenCalled();
    expect(realtime.disconnectUser).not.toHaveBeenCalled();
    expect(audit.create).not.toHaveBeenCalled();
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
