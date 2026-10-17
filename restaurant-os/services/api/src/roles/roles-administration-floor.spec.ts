import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { RolesService } from './roles.service';

/**
 * PISO DE ADMINISTRACAO — a metade que faltava do piso de cargo.
 *
 * O sistema ja proibia o ator de trocar o PROPRIO cargo
 * (`assertCanAssignRoles`) e ja exigia pelo menos um cargo por usuario
 * (`UsersService.setRoles`). Mas reescrever o CONTEUDO do cargo que o proprio
 * ator veste passava batido: desmarcar `role.manage`/`user.manage` num cargo
 * customizado ("Socio", "Gestor" — o caso normal, porque so `owner`/`admin` sao
 * protegidos) era aceito, as sessoes do portador eram derrubadas e ele voltava
 * sem poder conceder de volta o que nao possui mais. Sem outro administrador, a
 * conta so voltava por acesso ao banco.
 *
 * A invariante conta por PERMISSAO, nunca por chave de cargo: contar
 * `role.key in ('owner','admin')` e derrotavel por um cargo chamado "Admin" que
 * nao tem nada dentro.
 */
describe('RolesService — piso de administracao ativa', () => {
  const actor: JwtPayload = {
    sub: 'admin-1',
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    email: 'admin@tenant-a.example',
    authVersion: 1,
  };

  const FLOOR_MESSAGE =
    'Esta alteração deixaria o sistema sem nenhum administrador ativo. Dê a permissão a outro cargo ou usuário antes de removê-la daqui.';

  /**
   * `holders` responde a pergunta que a invariante faz ao banco, uma chamada
   * por chave e por momento (antes e depois da escrita). A ordem e determinada
   * pelo codigo: [antes:role.manage, antes:user.manage, depois:role.manage,
   * depois:user.manage].
   */
  function setup(holders: number[]) {
    const contagens = [...holders];
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      user: {
        count: jest.fn().mockImplementation(() => {
          const proximo = contagens.shift();
          return Promise.resolve(proximo ?? 0);
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      rolePermission: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      refreshToken: { deleteMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };

    const prisma = {
      role: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'role-socio',
          tenantId: 'tenant-a',
          // Chave FORA de PROTECTED_ROLE_KEYS: e exatamente o caso normal —
          // o dono que criou "Socio" em vez de usar o cargo clonado.
          key: 'socio',
          name: 'Socio',
          description: null,
          isSystem: false,
        }),
      },
      permission: {
        count: jest.fn().mockResolvedValue(1),
        findUnique: jest.fn().mockResolvedValue({ id: 'perm-system-access' }),
      },
      rolePermission: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ permission: { id: 'p1', key: 'order.view' } }]),
      },
      userRole: {
        findMany: jest.fn().mockResolvedValue([{ userId: 'user-1' }]),
      },
      $transaction: jest.fn(
        (cb: (client: unknown) => Promise<unknown>) => cb(tx) as Promise<void>,
      ),
    };

    const authorization = {
      assertCanManageRole: jest.fn().mockResolvedValue(undefined),
      assertCanGrantPermissions: jest.fn().mockResolvedValue(undefined),
    };
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = { emitToBranch: jest.fn(), disconnectUser: jest.fn() };

    const service = new RolesService(
      prisma as never,
      audit as never,
      realtime as never,
      authorization as never,
    );
    return { service, prisma, tx, audit, realtime };
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('recusa devolver recebimento ao cargo Garçom antes de alterar permissões', async () => {
    const { service, prisma, tx } = setup([1, 1, 1, 1]);
    prisma.role.findFirst.mockResolvedValue({
      id: 'role-waiter',
      tenantId: 'tenant-a',
      key: 'waiter',
      name: 'Garçom',
      description: null,
      isSystem: true,
    });
    // Primeiro count valida os IDs; o segundo detecta o grant financeiro.
    prisma.permission.count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    await expect(
      service.setPermissions(actor, 'role-waiter', {
        permissionIds: ['payment-register-id'],
      }),
    ).rejects.toThrow('O cargo Garçom solicita a conta.');
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(tx.rolePermission.deleteMany).not.toHaveBeenCalled();
  });

  it('permite editar permissões operacionais do Garçom', async () => {
    const { service, prisma, tx } = setup([1, 1, 1, 1]);
    prisma.role.findFirst.mockResolvedValue({
      id: 'role-waiter',
      tenantId: 'tenant-a',
      key: 'waiter',
      name: 'Garçom',
      description: null,
      isSystem: true,
    });
    prisma.permission.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    await service.setPermissions(actor, 'role-waiter', {
      permissionIds: ['p1'],
    });
    expect(tx.rolePermission.createMany).toHaveBeenCalled();
  });

  it('recusa a gravacao que zera os portadores de role.manage', async () => {
    const { service, tx, audit, realtime } = setup([1, 2, 0, 2]);

    await expect(
      service.setPermissions(actor, 'role-socio', { permissionIds: ['p1'] }),
    ).rejects.toThrow(new BadRequestException(FLOOR_MESSAGE));

    // O throw acontece DENTRO da transacao: a escrita ja emitida faz rollback,
    // e nada de auditoria/realtime chega a rodar.
    expect(tx.rolePermission.createMany).toHaveBeenCalled();
    expect(tx.refreshToken.deleteMany).not.toHaveBeenCalled();
    expect(audit.create).not.toHaveBeenCalled();
    expect(realtime.disconnectUser).not.toHaveBeenCalled();
  });

  it('recusa tambem quando quem zera e user.manage', async () => {
    const { service } = setup([2, 1, 2, 0]);

    await expect(
      service.setPermissions(actor, 'role-socio', { permissionIds: ['p1'] }),
    ).rejects.toThrow(new BadRequestException(FLOOR_MESSAGE));
  });

  it('a contagem que decide roda DEPOIS da escrita, dentro da transacao', async () => {
    const { service, tx } = setup([1, 1, 1, 1]);

    await service.setPermissions(actor, 'role-socio', {
      permissionIds: ['p1'],
    });

    const ordemDelete =
      tx.rolePermission.deleteMany.mock.invocationCallOrder[0];
    const ordemCreate =
      tx.rolePermission.createMany.mock.invocationCallOrder[0];
    const contagens = tx.user.count.mock.invocationCallOrder;
    // Duas antes do delete (fotografia) e duas depois do create (veredito).
    expect(contagens[0]).toBeLessThan(ordemDelete);
    expect(contagens[1]).toBeLessThan(ordemDelete);
    expect(contagens[2]).toBeGreaterThan(ordemCreate);
    expect(contagens[3]).toBeGreaterThan(ordemCreate);
    // E o lock de autoridade do tenant vem antes de tudo: sem ele, dois
    // writers esvaziariam a administracao cada um de um lado.
    expect(tx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(contagens[0]);
  });

  it('conta USUARIO ATIVO portando a chave, nao cargo com o nome certo', async () => {
    const { service, tx } = setup([1, 1, 1, 1]);

    await service.setPermissions(actor, 'role-socio', {
      permissionIds: ['p1'],
    });

    const primeiraContagem = tx.user.count.mock.calls[0] as unknown as [
      { where: { tenantId: string; status: string; roles: unknown } },
    ];
    const where = primeiraContagem[0].where;
    expect(where.tenantId).toBe('tenant-a');
    expect(where.status).toBe('ACTIVE');
    expect(JSON.stringify(where.roles)).toContain('role.manage');
    expect(JSON.stringify(where.roles)).not.toContain('"key":"owner"');
  });

  it('conta que JA estava sem administrador nao fica com todo salvamento travado', async () => {
    // Estado herdado ruim (o ultimo admin foi desativado por outro caminho): a
    // invariante defende a TRANSICAO, nao o estado. Travar aqui transformaria
    // um estado ruim em estado irreparavel pela UI.
    const { service, audit } = setup([0, 0, 0, 0]);

    await expect(
      service.setPermissions(actor, 'role-socio', { permissionIds: ['p1'] }),
    ).resolves.toBeDefined();
    expect(audit.create).toHaveBeenCalled();
  });

  /**
   * Chave reservada tem de contar como OCUPADA mesmo quando o cargo ainda nao
   * existe. Sem isto, um tenant sem o cargo clonado que criasse "Admin" pela
   * tela nasceria com `key: 'admin'` — que `PROTECTED_ROLE_KEYS` trata como
   * cargo do sistema: imune a edicao por acidente de nome, e capaz de derrotar
   * qualquer invariante que ainda olhe `role.key`.
   */
  it('criar cargo chamado "Admin" nao ocupa a chave reservada', async () => {
    const { service, prisma, tx } = setup([1, 1, 1, 1]);
    // Primeira leitura e a da busca de chave livre (nenhum cargo com
    // `admin_1`); a segunda ja e o `findOne` da resposta.
    prisma.role.findFirst.mockReset();
    prisma.role.findFirst.mockResolvedValueOnce(null).mockResolvedValue({
      id: 'role-novo',
      tenantId: 'tenant-a',
      key: 'admin_1',
      name: 'Admin',
      description: null,
      isSystem: false,
    });
    const create = jest.fn().mockResolvedValue({ id: 'role-novo' });
    (tx as unknown as { role: unknown }).role = { create };

    await service.create(actor, { name: 'Admin' });

    const criacao = create.mock.calls[0] as unknown as [
      { data: { key: string } },
    ];
    expect(criacao[0].data.key).toBe('admin_1');
    // A chave reservada nem chega a ser consultada: ela e recusada por regra,
    // nao por colisao encontrada no banco.
    const buscas = prisma.role.findFirst.mock.calls as unknown as [
      { where: { key?: string } },
    ][];
    expect(buscas.some((call) => call[0].where.key === 'admin')).toBe(false);
  });

  it('cargo protegido continua recusado antes de qualquer contagem', async () => {
    const { service, prisma, tx } = setup([1, 1, 1, 1]);
    prisma.role.findFirst.mockResolvedValue({
      id: 'role-owner',
      tenantId: 'tenant-a',
      key: 'owner',
      name: 'Proprietario',
      description: null,
      isSystem: true,
    });

    await expect(
      service.setPermissions(actor, 'role-owner', { permissionIds: ['p1'] }),
    ).rejects.toThrow(BadRequestException);
    expect(tx.user.count).not.toHaveBeenCalled();
  });
});
