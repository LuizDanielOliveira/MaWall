import {
  FACTORY_WITHHELD_PERMISSION_KEYS,
  factoryWithheldPermissionKeys,
} from '../auth/rbac-catalog';

/**
 * CLONE DOS CARGOS DA CONTA-MODELO, COM A POSTURA DE FÁBRICA APLICADA.
 *
 * Conta nova não passa pelo seed: `TenantsService.provision` acha a conta-modelo
 * (o tenant mais antigo que tem cargos) e copia os cargos dela. Numa instalação
 * viva, essa conta-modelo é uma conta REAL do mundo anterior à segregação de
 * função — a migração compatível `20260807230000` deu a ela
 * `cash_register.withdraw` e `cash_register.adjust` em todo cargo que tinha
 * `cash_register.manage`. Copiar tudo, portanto, é copiar o defeito: a conta
 * criada amanhã nasceria de novo com um par de mãos que confere a gaveta, tira
 * dinheiro dela e reescreve o saldo esperado.
 *
 * Este módulo existe para que a decisão fique em UM lugar chamado por
 * `provisionWithin`, e para que ela seja provável sem banco: `tx` aqui é a
 * fatia mínima do cliente Prisma que o clone usa, então o teste unitário roda o
 * MESMO código que a produção roda, não uma imitação dele.
 *
 * ESCOPO DE TENANT: `Permission` é catálogo GLOBAL (não tem `tenantId` no
 * schema — as chaves são as mesmas para todo mundo) e `RolePermission` deriva o
 * tenant do `Role`. O `tenantId` entra onde ele existe: em toda `Role` criada
 * aqui.
 */
export type TemplateRoleToClone = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  permissions: readonly { permissionId: string }[];
};

export type CloneTemplateRolesTx = {
  permission: {
    findMany(args: {
      where: { key: { in: string[] } };
      select: { id: true; key: true };
    }): Promise<{ id: string; key: string }[]>;
  };
  role: {
    create(args: {
      data: {
        tenantId: string;
        key: string;
        name: string;
        description: string | null;
        isSystem: boolean;
      };
    }): Promise<{ id: string }>;
  };
  rolePermission: {
    createMany(args: {
      data: { roleId: string; permissionId: string }[];
    }): Promise<unknown>;
  };
};

export type CloneTemplateRolesResult = {
  /** Id do cargo de dono já no tenant novo — vazio se o molde não tinha um. */
  ownerRoleId: string;
  /** `cargo:chave` de cada retenção efetivamente aplicada, para o journal. */
  withheld: string[];
};

export async function cloneTemplateRoles(
  tx: CloneTemplateRolesTx,
  input: {
    tenantId: string;
    roles: readonly TemplateRoleToClone[];
    ownerRoleTemplateId: string;
  },
): Promise<CloneTemplateRolesResult> {
  const withheldIdsByRole = await resolveWithheldIds(tx, input.roles);

  let ownerRoleId = '';
  const withheld: string[] = [];
  for (const role of input.roles) {
    const created = await tx.role.create({
      data: {
        tenantId: input.tenantId,
        key: role.key,
        name: role.name,
        description: role.description,
        isSystem: role.isSystem,
      },
    });
    if (role.id === input.ownerRoleTemplateId) {
      ownerRoleId = created.id;
    }

    const reter = withheldIdsByRole.get(role.key);
    let permissions = role.permissions;
    if (reter) {
      // `reter` é chave -> id; o que o molde carrega é ID. Comparar ids com
      // chaves não casaria NUNCA e a retenção seria letra morta — silenciosa,
      // que é o pior tipo.
      const idsRetidos = new Set(reter.values());
      permissions = role.permissions.filter(
        (rp) => !idsRetidos.has(rp.permissionId),
      );
      for (const [key, id] of reter) {
        if (role.permissions.some((rp) => rp.permissionId === id)) {
          withheld.push(`${role.key}:${key}`);
        }
      }
    }

    if (permissions.length > 0) {
      await tx.rolePermission.createMany({
        data: permissions.map((rp) => ({
          roleId: created.id,
          permissionId: rp.permissionId,
        })),
      });
    }
  }

  return { ownerRoleId, withheld };
}

/**
 * Traduz as chaves retidas em ids, uma consulta só, e apenas para os cargos que
 * o molde realmente tem.
 *
 * Chave que não existe no catálogo simplesmente não aparece no mapa — e é o
 * comportamento certo: num banco anterior à migração, `cash_register.adjust`
 * não existe porque o poder ainda mora dentro de `manage`; não há o que reter, e
 * a conta nova sai idêntica ao molde, como sempre saiu.
 */
async function resolveWithheldIds(
  tx: CloneTemplateRolesTx,
  roles: readonly TemplateRoleToClone[],
): Promise<Map<string, Map<string, string>>> {
  const alvos = roles.filter(
    (role) => factoryWithheldPermissionKeys(role.key).length > 0,
  );
  if (alvos.length === 0 || FACTORY_WITHHELD_PERMISSION_KEYS.length === 0) {
    return new Map();
  }

  const rows = await tx.permission.findMany({
    where: { key: { in: [...FACTORY_WITHHELD_PERMISSION_KEYS] } },
    select: { id: true, key: true },
  });
  const idByKey = new Map(rows.map((row) => [row.key, row.id]));

  const porCargo = new Map<string, Map<string, string>>();
  for (const role of alvos) {
    const chaveParaId = new Map<string, string>();
    for (const key of factoryWithheldPermissionKeys(role.key)) {
      const id = idByKey.get(key);
      if (id) {
        chaveParaId.set(key, id);
      }
    }
    if (chaveParaId.size > 0) {
      porCargo.set(role.key, chaveParaId);
    }
  }
  return porCargo;
}
