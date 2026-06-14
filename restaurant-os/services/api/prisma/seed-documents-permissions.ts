/**
 * Script pontual: cria as permissões de documentos/impressão e as vincula aos
 * cargos existentes, SEM rodar o seed completo (que reconstrói dados de demo).
 * Uso: pnpm --dir services/api exec tsx prisma/seed-documents-permissions.ts
 */
import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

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

async function main() {
  const records = new Map<string, string>();
  for (const permission of permissions) {
    const record = await prisma.permission.upsert({
      where: { key: permission.key },
      update: { name: permission.name, module: 'document' },
      create: { key: permission.key, name: permission.name, module: 'document' },
    });
    records.set(permission.key, record.id);
  }

  const roles = await prisma.role.findMany();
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
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
