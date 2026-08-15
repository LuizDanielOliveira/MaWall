import {
  FACTORY_WITHHELD_PERMISSION_KEYS,
  PERMISSION_KEYS,
  factoryWithheldPermissionKeys,
} from '../auth/rbac-catalog';

/**
 * CLONE DOS CARGOS DO MOLDE, COM A POSTURA DE FÁBRICA APLICADA.
 *
 * Conta nova não passa pelo seed: `TenantsService.provision` monta o molde e
 * este módulo o grava. O molde carregava o mundo anterior à segregação de
 * função — a migração compatível `20260807230000` deu `cash_register.withdraw`
 * e `cash_register.adjust` a todo cargo que tinha `cash_register.manage`.
 * Copiar tudo, portanto, é copiar o defeito: a conta criada amanhã nasceria de
 * novo com um par de mãos que confere a gaveta, tira dinheiro dela e reescreve
 * o saldo esperado.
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
 *
 * O CARGO DE DONO NÃO É CLONADO, É RECONCILIADO. A definição de `owner` é
 * "acesso total" (`SEED_ROLES`), então gravar o SNAPSHOT que veio no molde é o
 * defeito de raiz: uma chave criada fora de migração — foi o caso das nove
 * `document.*`, que nasceram num script manual — simplesmente não existe no
 * snapshot, e o dono da conta nova nasce sem ela. Como `owner` é `protected`, a
 * tela recusa a edição: nem ele nem ninguém conserta pelo produto. Reconciliar
 * com `PERMISSION_KEYS` aqui, no WRITER, fecha isso independentemente de quem
 * montou o molde. É a segunda camada da mesma regra: `factory-roles.ts` já
 * troca a antiga leitura cross-tenant por `SEED_ROLES` versionado, e esta linha
 * garante que nenhum outro chamador — futuro ou de teste — consiga gravar um
 * dono mutilado. A retenção de fábrica continua aplicada por cima, uniforme
 * (hoje ela só nomeia `cashier`).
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
  const idByKey = await resolveCatalogIds(tx, input);
  const withheldIdsByRole = resolveWithheldIds(input.roles, idByKey);
  // Ids do catálogo INTEIRO, para o cargo de dono. Chave que não existe neste
  // banco (migração ainda não rodou) simplesmente não entra: reconciliar não
  // pode inventar linha em `Permission`.
  const catalogIds = PERMISSION_KEYS.map((key) => idByKey.get(key)).filter(
    (id): id is string => id !== undefined,
  );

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
    const isOwnerTemplate = role.id === input.ownerRoleTemplateId;
    if (isOwnerTemplate) {
      ownerRoleId = created.id;
    }

    // O dono parte do catálogo, não do snapshot; todo o resto parte do molde,
    // porque cargo que o cliente ajustou é decisão dele e o produto não
    // reescreve o RBAC de ninguém.
    const base =
      isOwnerTemplate && catalogIds.length > 0
        ? catalogIds.map((permissionId) => ({ permissionId }))
        : role.permissions;

    const reter = withheldIdsByRole.get(role.key);
    let permissions = base;
    if (reter) {
      // `reter` é chave -> id; o que o molde carrega é ID. Comparar ids com
      // chaves não casaria NUNCA e a retenção seria letra morta — silenciosa,
      // que é o pior tipo.
      const idsRetidos = new Set(reter.values());
      permissions = base.filter((rp) => !idsRetidos.has(rp.permissionId));
      for (const [key, id] of reter) {
        if (base.some((rp) => rp.permissionId === id)) {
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
 * UMA consulta para os dois usos: as chaves retidas (que precisam virar ids
 * para a filtragem) e o catálogo inteiro (que reconstrói o cargo de dono).
 *
 * Só vai ao banco quando há de fato o que resolver: molde sem cargo retido e
 * sem cargo de dono não paga consulta nenhuma.
 */
async function resolveCatalogIds(
  tx: CloneTemplateRolesTx,
  input: {
    roles: readonly TemplateRoleToClone[];
    ownerRoleTemplateId: string;
  },
): Promise<Map<string, string>> {
  const wanted = new Set<string>();
  if (input.roles.some((role) => role.id === input.ownerRoleTemplateId)) {
    for (const key of PERMISSION_KEYS) wanted.add(key);
  }
  const temRetencao =
    FACTORY_WITHHELD_PERMISSION_KEYS.length > 0 &&
    input.roles.some(
      (role) => factoryWithheldPermissionKeys(role.key).length > 0,
    );
  if (temRetencao) {
    for (const key of FACTORY_WITHHELD_PERMISSION_KEYS) wanted.add(key);
  }
  if (wanted.size === 0) return new Map();

  const rows = await tx.permission.findMany({
    where: { key: { in: [...wanted] } },
    select: { id: true, key: true },
  });
  return new Map(rows.map((row) => [row.key, row.id]));
}

/**
 * Traduz as chaves retidas em ids, apenas para os cargos que o molde realmente
 * tem.
 *
 * Chave que não existe no catálogo simplesmente não aparece no mapa — e é o
 * comportamento certo: num banco anterior à migração, `cash_register.adjust`
 * não existe porque o poder ainda mora dentro de `manage`; não há o que reter, e
 * a conta nova sai idêntica ao molde, como sempre saiu.
 */
function resolveWithheldIds(
  roles: readonly TemplateRoleToClone[],
  idByKey: Map<string, string>,
): Map<string, Map<string, string>> {
  const porCargo = new Map<string, Map<string, string>>();
  if (FACTORY_WITHHELD_PERMISSION_KEYS.length === 0) return porCargo;

  for (const role of roles) {
    const chaves = factoryWithheldPermissionKeys(role.key);
    if (chaves.length === 0) continue;
    const chaveParaId = new Map<string, string>();
    for (const key of chaves) {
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
