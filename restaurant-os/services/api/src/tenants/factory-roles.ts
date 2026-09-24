import { BadRequestException } from '@nestjs/common';
import { PERMISSION_CATALOG, SEED_ROLES } from '../auth/rbac-catalog';
import type { TemplateRoleToClone } from './clone-template-roles';

/**
 * A FÁBRICA DE CARGOS DE UMA CONTA NOVA É CÓDIGO VERSIONADO, NÃO UM VIZINHO.
 *
 * Até aqui, o "molde" de uma conta nova era o resultado de
 * `tenant.findFirst({ where: { roles: { some: {} } }, orderBy: { createdAt:
 * 'asc' } })` — ou seja, o tenant MAIS ANTIGO que tivesse qualquer cargo.
 * Nenhuma âncora: nem slug, nem flag, nem constante. Bastava a conta semeada
 * sair do banco (rollback de demo, limpeza, retenção de dados) para que o
 * próximo tenant mais antigo — uma conta de CLIENTE REAL — virasse a fábrica.
 * Os cargos inventados por aquele cliente, com o conjunto de permissões dele,
 * passariam a nascer em toda conta nova da plataforma, inclusive nas dos
 * concorrentes dele.
 *
 * Ancorar por slug seria uma âncora melhor, não uma correção: `slug` é mutável,
 * a conta semeada é uma conta demo real que ops mexe, e continuaria havendo
 * LEITURA CROSS-TENANT dentro do provisionamento — ler as linhas de um tenant
 * para montar outro.
 *
 * Então a consulta some. `SEED_ROLES` é a mesma definição que `prisma/seed.ts`
 * usa e que `rbac-catalog.spec.ts` já confere nos dois sentidos; a única coisa
 * que ainda vem do banco é o id de cada permissão do catálogo GLOBAL
 * (`Permission` não tem `tenantId`: as chaves são as mesmas para todo mundo).
 *
 * NENHUM CARGO NASCE MUTILADO. Se uma chave de `SEED_ROLES` ainda não existe na
 * tabela `Permission` (banco cujo catálogo está atrás do código — um ambiente
 * que rodou só as migrações, sem o seed), a linha é materializada a partir de
 * `PERMISSION_CATALOG`, a MESMA fonte versionada que `prisma/seed.ts` usa.
 * `Permission` é catálogo GLOBAL — não tem `tenantId` no schema (classe
 * `global` no contrato de isolamento) —, então isso não cruza tenant nenhum.
 *
 * Descartar a chave em silêncio é que não é opção: produziria um gerente sem
 * uma faculdade que o código afirma que ele tem, e ninguém descobriria antes do
 * primeiro botão cinza. Chave que nem no `PERMISSION_CATALOG` existe derruba o
 * provisionamento — aí o defeito é do código, e `rbac-catalog.spec.ts` já o
 * proíbe nos dois sentidos.
 */

/** Cliente mínimo que a fábrica consome (o teste roda o MESMO código). */
export type FactoryRolesDb = {
  permission: {
    findMany(args: {
      where: { key: { in: string[] } };
      select: { id: true; key: true };
    }): Promise<{ id: string; key: string }[]>;
    createMany(args: {
      data: { key: string; name: string; module: string }[];
      skipDuplicates: true;
    }): Promise<{ count: number }>;
  };
};

export type FactoryRoles = {
  roles: TemplateRoleToClone[];
  /** Sempre presente: `owner` é obrigatório em `SEED_ROLES`. */
  ownerRoleTemplate: { id: string };
};

/** Id sintético do cargo de fábrica: estável, sem nenhum tenant por trás. */
export function factoryRoleId(key: string): string {
  return `factory:${key}`;
}

export async function resolveFactoryRoles(
  db: FactoryRolesDb,
): Promise<FactoryRoles> {
  const wanted = [
    ...new Set(SEED_ROLES.flatMap((role) => [...role.permissions])),
  ];
  const rows = await db.permission.findMany({
    where: { key: { in: wanted } },
    select: { id: true, key: true },
  });
  const idByKey = new Map(rows.map((row) => [row.key, row.id]));

  const missing = wanted.filter((key) => !idByKey.has(key));
  if (missing.length > 0) {
    const catalog = new Map(
      PERMISSION_CATALOG.map((permission) => [permission.key, permission]),
    );
    const unknown = missing.filter((key) => !catalog.has(key));
    if (unknown.length > 0) {
      // Chave que `SEED_ROLES` pede e `PERMISSION_CATALOG` não define: defeito
      // do código, não do banco. Nada a materializar — recusa.
      throw new BadRequestException(
        `Cargo de fábrica pede permissão fora do catálogo: ${unknown.join(', ')}.`,
      );
    }
    // O catálogo é global: provisionamentos de runs/tenants diferentes também
    // disputam estas chaves. Um upsert com update vazio pode virar SELECT +
    // INSERT no Prisma e perder a corrida. ON CONFLICT DO NOTHING converge no
    // banco sem trocar o id ou os metadados de uma permissão já persistida.
    await db.permission.createMany({
      data: missing.map((key) => {
        const definition = catalog.get(
          key,
        ) as (typeof PERMISSION_CATALOG)[number];
        return {
          key,
          name: definition.name,
          module: definition.module,
        };
      }),
      skipDuplicates: true,
    });
    // Uma chamada concorrente pode ter criado a linha. Só os ids lidos depois
    // do INSERT são autoridade para os vínculos RolePermission da conta nova.
    const persisted = await db.permission.findMany({
      where: { key: { in: missing } },
      select: { id: true, key: true },
    });
    for (const row of persisted) {
      idByKey.set(row.key, row.id);
    }
    const unresolved = missing.filter((key) => !idByKey.has(key));
    if (unresolved.length > 0) {
      throw new BadRequestException(
        `Catálogo de permissões incompleto após materialização: ${unresolved.join(', ')}.`,
      );
    }
  }

  const roles: TemplateRoleToClone[] = SEED_ROLES.map((role) => ({
    id: factoryRoleId(role.key),
    key: role.key,
    name: role.name,
    description: role.description,
    // Cargo de fábrica é de sistema: o mesmo que `prisma/seed.ts` grava.
    isSystem: true,
    permissions: role.permissions.map((key) => ({
      // `idByKey.get` já foi provado acima; o `!` aqui é a leitura de um
      // invariante, não uma aposta.
      permissionId: idByKey.get(key) as string,
    })),
  }));

  const owner = roles.find((role) => role.key === 'owner');
  if (!owner) {
    // Inalcançável com o catálogo atual, e é exatamente por isso que precisa
    // gritar se alguém remover `owner` de `SEED_ROLES`: sem cargo de dono a
    // conta nasce sem ninguém que possa administrá-la.
    throw new BadRequestException(
      'SEED_ROLES não define o cargo `owner`: a conta nova nasceria sem dono.',
    );
  }
  return { roles, ownerRoleTemplate: { id: owner.id } };
}
