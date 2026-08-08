/**
 * Script pontual: cria as permissões de documentos/impressão e as vincula aos
 * cargos, SEM rodar o seed completo (que reconstrói dados de demo).
 *
 * ISTO É ESCRITA DE AUTORIDADE. A versão anterior fazia `role.findMany()` sem
 * `where` e concedia o conjunto fixo a TODO cargo de TODO tenant do banco: um
 * restaurante que tivesse removido `document.print_cash` do caixa de propósito
 * recebia a permissão de volta sem que ninguém pedisse — e sem gate de host,
 * sem alvo e sem dry-run, bastava um `tsx` apontado para o banco errado.
 *
 * O alvo para no TENANT, não na filial: cargo é `@@unique([tenantId, key])` e
 * não tem `branchId`. Pedir `--branch` aqui seria uma confirmação que o script
 * não pode honrar — o log diria "filial=matriz" enquanto escreve para o tenant
 * inteiro.
 *
 *   # ver o que seria concedido (não escreve nada)
 *   pnpm --dir services/api exec tsx prisma/seed-documents-permissions.ts --tenant=demo
 *   # aplicar em um tenant
 *   pnpm --dir services/api exec tsx prisma/seed-documents-permissions.ts --tenant=demo --execute
 *   # aplicar em TODOS os tenants do banco (script de plataforma, declarado)
 *   pnpm --dir services/api exec tsx prisma/seed-documents-permissions.ts --whole-environment --execute
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  DestructiveScriptGateError,
  type DestructiveScriptPlan,
  describeDestructivePlan,
  resolveDestructiveScriptPlan,
} from '../src/database/reset-target-gate';

const SCRIPT_NAME = 'seed-documents-permissions';

const permissions = [
  { key: 'document.view', name: 'Visualizar documentos' },
  { key: 'document.print', name: 'Imprimir documentos' },
  { key: 'document.reprint', name: 'Reimprimir documentos' },
  { key: 'document.print_kitchen', name: 'Imprimir comanda da cozinha' },
  { key: 'document.print_bar', name: 'Imprimir comanda do bar' },
  { key: 'document.print_bill', name: 'Imprimir conta / recibo' },
  { key: 'document.print_cash', name: 'Imprimir resumo de caixa' },
  { key: 'document.print_report', name: 'Imprimir relatório' },
  { key: 'document.print_purchase_order', name: 'Imprimir pedido de compra' },
];

const ALL = permissions.map((p) => p.key);
const roleGrants: Record<string, string[]> = {
  owner: ALL,
  manager: ALL,
  waiter: ['document.view', 'document.print', 'document.print_bill'],
  kitchen: ['document.view', 'document.print', 'document.print_kitchen'],
  bar: ['document.view', 'document.print', 'document.print_bar'],
  cashier: [
    'document.view',
    'document.print',
    'document.reprint',
    'document.print_bill',
    'document.print_cash',
  ],
  stock: ['document.view', 'document.print', 'document.print_purchase_order'],
};

type RoleLike = { id: string; key: string };

export async function seedDocumentsPermissions(
  prisma: PrismaClient,
  plan: DestructiveScriptPlan,
) {
  const wholeEnvironment = plan.scope === 'whole-environment';

  let tenantId: string | undefined;
  if (!wholeEnvironment) {
    const tenant = await prisma.tenant.findFirst({
      where: { slug: plan.tenantSlug },
      select: { id: true },
    });
    if (!tenant) {
      throw new DestructiveScriptGateError(
        `Tenant "${plan.tenantSlug}" nao existe neste banco — nada foi tocado.`,
      );
    }
    // Resolver ANTES de consultar cargos: um slug inexistente resolveria para
    // `undefined`, o Prisma trataria como "sem filtro" e a varredura global
    // voltaria pela porta dos fundos.
    tenantId = tenant.id;
  }

  const roles = (await prisma.role.findMany(
    wholeEnvironment
      ? { select: { id: true, key: true } }
      : { where: { tenantId }, select: { id: true, key: true } },
  )) as unknown as RoleLike[];

  const plannedLinks = roles.reduce(
    (total, role) => total + (roleGrants[role.key]?.length ?? 0),
    0,
  );

  if (!plan.execute) {
    console.log(
      `[${SCRIPT_NAME}] DRY-RUN: ${permissions.length} permissoes e ${plannedLinks} ` +
        `vinculo(s) em ${roles.length} cargo(s) seriam gravados. NADA escrito. ` +
        'Repita com --execute para aplicar.',
    );
    return {
      executed: false,
      roles: roles.length,
      links: plannedLinks,
    };
  }

  const records = new Map<string, string>();
  for (const permission of permissions) {
    // `Permission` e catalogo de plataforma (sem tenantId no schema): a chave e
    // global por definicao. O que e por tenant e o VINCULO, abaixo.
    const record = await prisma.permission.upsert({
      where: { key: permission.key },
      update: { name: permission.name, module: 'document' },
      create: {
        key: permission.key,
        name: permission.name,
        module: 'document',
      },
    });
    records.set(permission.key, record.id);
  }

  let links = 0;
  for (const role of roles) {
    const grants = roleGrants[role.key];
    if (!grants) continue;
    for (const key of grants) {
      const permissionId = records.get(key);
      if (!permissionId) continue;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
      links += 1;
    }
  }

  console.log(
    `OK: ${permissions.length} permissões garantidas, ${links} vínculos de cargo em ${roles.length} cargos.`,
  );

  return { executed: true, roles: roles.length, links };
}

async function main() {
  const plan = resolveDestructiveScriptPlan({
    scriptName: SCRIPT_NAME,
    databaseUrl: process.env.DATABASE_URL,
    argv: process.argv.slice(2),
    // Script de PLATAFORMA: atravessar tenants e um uso legitimo (uma permissao
    // nova precisa chegar a todo mundo), mas so quando declarado na linha de
    // comando — nunca como padrao silencioso.
    allowWholeEnvironment: true,
    scopeGranularity: 'tenant',
  });
  console.log(describeDestructivePlan(plan));

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await seedDocumentsPermissions(prisma, plan);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof DestructiveScriptGateError ? error.message : error,
    );
    process.exitCode = 1;
  });
}
