import {
  cloneTemplateRoles,
  type CloneTemplateRolesTx,
  type TemplateRoleToClone,
} from './clone-template-roles';

/**
 * O CLONE DA CONTA-MODELO É ONDE A SEGREGAÇÃO DE FUNÇÃO NASCE (ou não nasce).
 *
 * Numa instalação viva, conta nova NÃO passa pelo seed: ela copia os cargos do
 * tenant mais antigo que tem cargos — uma conta real, já contemplada pela
 * migração compatível e portanto com `cash_register.adjust` no Caixa. Tirar a
 * chave de `SEED_ROLES` sozinho seria cosmético: o molde a devolveria.
 *
 * Estes testes rodam o MESMO código que `provisionWithin` roda; o `tx` é a
 * fatia mínima do cliente Prisma que o clone toca, com as escritas gravadas
 * para conferência. Nada é imitado — só o banco.
 */

const PERM = {
  'system.access': 'perm-system-access',
  'cash_register.view': 'perm-cash-view',
  'cash_register.manage': 'perm-cash-manage',
  'cash_register.withdraw': 'perm-cash-withdraw',
  'cash_register.adjust': 'perm-cash-adjust',
  'bill.close': 'perm-bill-close',
} as const;

describe('clone dos cargos da conta-modelo', () => {
  it('o Caixa da conta nova NÃO herda o ajuste do molde — mas mantém conferir e sangrar', async () => {
    const tx = fakeTx();
    const result = await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [moldeCaixaPreSeparacao()],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.permissionsOf('cashier')).toEqual([
      'system.access',
      'cash_register.view',
      'cash_register.manage',
      'cash_register.withdraw',
      'bill.close',
    ]);
    expect(result.withheld).toEqual(['cashier:cash_register.adjust']);
  });

  it('a retenção é por CARGO: o Dono do molde clona íntegro, ajuste inclusive', async () => {
    const tx = fakeTx();
    await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [moldeOwner(), moldeCaixaPreSeparacao()],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.permissionsOf('owner')).toContain('cash_register.adjust');
    expect(tx.permissionsOf('cashier')).not.toContain('cash_register.adjust');
  });

  it('cargo que o DONO criou clona íntegro — o produto não reescreve o RBAC do cliente', async () => {
    const tx = fakeTx();
    // Mesmo nome humano, chave própria: é um cargo do cliente, não o Caixa de
    // fábrica. Reter algo aqui seria o produto decidindo no lugar dele.
    await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [
        {
          ...moldeCaixaPreSeparacao(),
          id: 'role-custom',
          key: 'caixa-noturno',
          isSystem: false,
        },
      ],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.permissionsOf('caixa-noturno')).toContain('cash_register.adjust');
  });

  it('devolve o id do cargo de dono JÁ no tenant novo', async () => {
    const tx = fakeTx();
    const result = await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [moldeOwner(), moldeCaixaPreSeparacao()],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(result.ownerRoleId).toBe(tx.createdIdOf('owner'));
    expect(result.ownerRoleId).not.toBe('role-owner-molde');
  });

  it('todo cargo criado carrega o tenantId da conta nova', async () => {
    const tx = fakeTx();
    await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [moldeOwner(), moldeCaixaPreSeparacao()],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.createdRoles.map((role) => role.tenantId)).toEqual([
      'tenant-novo',
      'tenant-novo',
    ]);
  });

  it('molde ANTERIOR à migração: sem a chave no catálogo, não há o que reter e nada quebra', async () => {
    // Banco onde `20260807230000` ainda não rodou: o poder de ajustar ainda
    // mora dentro de `manage` e `cash_register.adjust` não existe. A conta nova
    // sai idêntica ao molde, como sempre saiu.
    const tx = fakeTx({ catalogo: ['cash_register.withdraw'] });
    const molde = moldeCaixaPreSeparacao();
    const semAjuste = {
      ...molde,
      permissions: molde.permissions.filter(
        (rp) => rp.permissionId !== PERM['cash_register.adjust'],
      ),
    };

    const result = await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [semAjuste],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.permissionsOf('cashier')).toEqual([
      'system.access',
      'cash_register.view',
      'cash_register.manage',
      'cash_register.withdraw',
      'bill.close',
    ]);
    expect(result.withheld).toEqual([]);
  });

  it('cargo sem permissão nenhuma não emite escrita vazia', async () => {
    const tx = fakeTx();
    await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [
        {
          id: 'role-vazio',
          key: 'viewer',
          name: 'Visualizador',
          description: null,
          isSystem: true,
          permissions: [],
        },
      ],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.createManyCalls).toBe(0);
  });

  it('a consulta de tradução das chaves acontece UMA vez, não por cargo', async () => {
    const tx = fakeTx();
    await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [moldeOwner(), moldeCaixaPreSeparacao()],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.permissionFindManyCalls).toBe(1);
  });

  it('molde sem cargo retido E sem cargo de dono não consulta o catálogo', async () => {
    const tx = fakeTx();
    await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [
        {
          ...moldeOwner(),
          id: 'role-gestor',
          key: 'gestor',
          isSystem: false,
        },
      ],
      // O molde deste banco não tem cargo de dono: nada a reconciliar, nada a
      // reter, nenhuma ida ao banco.
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.permissionFindManyCalls).toBe(0);
    expect(tx.permissionsOf('gestor')).toContain('cash_register.adjust');
  });

  /**
   * O DEFEITO DE RAIZ DA MADRUGADA: uma chave criada fora de migração (as nove
   * `document.*` nasceram num script manual) não existe no molde, e o cargo
   * `owner` clonado nascia sem ela. Como `owner` é protegido, a tela recusa a
   * edição — o dono levava 403 ao imprimir e não havia conserto pelo produto.
   */
  it('o Dono da conta nova recebe o CATÁLOGO, não o snapshot incompleto do molde', async () => {
    const tx = fakeTx();
    const moldeIncompleto: TemplateRoleToClone = {
      ...moldeOwner(),
      // O molde tem só o acesso base: foi clonado antes de as demais chaves
      // existirem no catálogo.
      permissions: [{ permissionId: PERM['system.access'] }],
    };

    await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [moldeIncompleto],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    // Tudo que existe no catálogo deste banco entra, não só o que o molde tinha.
    expect(tx.permissionsOf('owner')).toEqual(
      expect.arrayContaining([
        'system.access',
        'cash_register.view',
        'cash_register.manage',
        'cash_register.withdraw',
        'cash_register.adjust',
        'bill.close',
      ]),
    );
  });

  it('reconciliar o Dono não inventa chave que o banco ainda não tem', async () => {
    // Banco anterior à migração: só duas chaves existem em `Permission`.
    const tx = fakeTx({ catalogo: ['system.access', 'bill.close'] });

    await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [moldeOwner()],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.permissionsOf('owner').sort()).toEqual([
      'bill.close',
      'system.access',
    ]);
  });

  it('a reconciliação do Dono e a retenção do Caixa cabem na MESMA consulta', async () => {
    const tx = fakeTx();
    await cloneTemplateRoles(tx.client, {
      tenantId: 'tenant-novo',
      roles: [moldeOwner(), moldeCaixaPreSeparacao()],
      ownerRoleTemplateId: 'role-owner-molde',
    });

    expect(tx.permissionFindManyCalls).toBe(1);
    expect(tx.permissionsOf('cashier')).not.toContain('cash_register.adjust');
  });
});

/** O Caixa do mundo anterior: a migração compatível deu-lhe as duas chaves. */
function moldeCaixaPreSeparacao(): TemplateRoleToClone {
  return {
    id: 'role-cashier-molde',
    key: 'cashier',
    name: 'Caixa',
    description: 'Fecha contas e registra pagamentos externos.',
    isSystem: true,
    permissions: [
      { permissionId: PERM['system.access'] },
      { permissionId: PERM['cash_register.view'] },
      { permissionId: PERM['cash_register.manage'] },
      { permissionId: PERM['cash_register.withdraw'] },
      { permissionId: PERM['cash_register.adjust'] },
      { permissionId: PERM['bill.close'] },
    ],
  };
}

function moldeOwner(): TemplateRoleToClone {
  return {
    id: 'role-owner-molde',
    key: 'owner',
    name: 'Proprietário',
    description: 'Acesso total ao sistema.',
    isSystem: true,
    permissions: Object.values(PERM).map((permissionId) => ({ permissionId })),
  };
}

type ChavePermissao = keyof typeof PERM;

function fakeTx(options: { catalogo?: ChavePermissao[] } = {}) {
  const catalogo = options.catalogo ?? (Object.keys(PERM) as ChavePermissao[]);
  const keyById = new Map(
    Object.entries(PERM).map(([key, id]) => [id, key as ChavePermissao]),
  );
  const createdRoles: { id: string; key: string; tenantId: string }[] = [];
  const grants = new Map<string, string[]>();
  let permissionFindManyCalls = 0;
  let createManyCalls = 0;

  const client: CloneTemplateRolesTx = {
    permission: {
      findMany: (args) => {
        permissionFindManyCalls += 1;
        return Promise.resolve(
          catalogo
            .filter((key) => args.where.key.in.includes(key))
            .map((key) => ({ id: PERM[key], key })),
        );
      },
    },
    role: {
      create: (args) => {
        const created = {
          id: `novo-${args.data.key}`,
          key: args.data.key,
          tenantId: args.data.tenantId,
        };
        createdRoles.push(created);
        return Promise.resolve({ id: created.id });
      },
    },
    rolePermission: {
      createMany: (args) => {
        createManyCalls += 1;
        for (const row of args.data) {
          const atual = grants.get(row.roleId) ?? [];
          atual.push(keyById.get(row.permissionId) ?? row.permissionId);
          grants.set(row.roleId, atual);
        }
        return Promise.resolve({ count: args.data.length });
      },
    },
  };

  return {
    client,
    createdRoles,
    get permissionFindManyCalls() {
      return permissionFindManyCalls;
    },
    get createManyCalls() {
      return createManyCalls;
    },
    createdIdOf: (roleKey: string) =>
      createdRoles.find((role) => role.key === roleKey)?.id,
    permissionsOf: (roleKey: string) => {
      const id = createdRoles.find((role) => role.key === roleKey)?.id;
      if (!id) {
        throw new Error(`Cargo não clonado: ${roleKey}`);
      }
      return grants.get(id) ?? [];
    },
  };
}
