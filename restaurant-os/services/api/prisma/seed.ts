import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL não foi encontrada no .env');
}

const adapter = new PrismaPg({
  connectionString,
});

const prisma = new PrismaClient({
  adapter,
});

async function main() {
  const passwordHash = await argon2.hash('admin123');

  const tenant = await prisma.tenant.upsert({
    where: { slug: 'demo' },
    update: {},
    create: {
      name: 'Restaurante Demo',
      slug: 'demo',
    },
  });

  const branch = await prisma.branch.upsert({
    where: {
      tenantId_slug: {
        tenantId: tenant.id,
        slug: 'matriz',
      },
    },
    update: {},
    create: {
      tenantId: tenant.id,
      name: 'Matriz',
      slug: 'matriz',
    },
  });

  await prisma.user.upsert({
    where: { email: 'admin@demo.com' },
    update: {
      passwordHash,
      tenantId: tenant.id,
      branchId: branch.id,
      name: 'Administrador',
    },
    create: {
      tenantId: tenant.id,
      branchId: branch.id,
      name: 'Administrador',
      email: 'admin@demo.com',
      passwordHash,
    },
  });

  const categoryNames = [
    { name: 'Burgers', sortOrder: 1 },
    { name: 'Bebidas', sortOrder: 2 },
    { name: 'Drinks', sortOrder: 3 },
    { name: 'Sobremesas', sortOrder: 4 },
  ];

  for (const category of categoryNames) {
    const exists = await prisma.category.findFirst({
      where: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: category.name,
      },
    });

    if (!exists) {
      await prisma.category.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          name: category.name,
          sortOrder: category.sortOrder,
        },
      });
    }
  }

  const burgersCategory = await prisma.category.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      name: 'Burgers',
    },
  });

  const drinksCategory = await prisma.category.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      name: 'Drinks',
    },
  });

  const bebidasCategory = await prisma.category.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      name: 'Bebidas',
    },
  });

  const products = [
    {
      name: 'Burger Artesanal',
      description: 'Burger da casa com pão brioche, carne e queijo.',
      priceCents: 3490,
      categoryId: burgersCategory?.id,
    },
    {
      name: 'Batata Trufada',
      description: 'Porção de batata com finalização trufada.',
      priceCents: 2890,
      categoryId: burgersCategory?.id,
    },
    {
      name: 'Água sem Gás',
      description: 'Garrafa 500ml.',
      priceCents: 600,
      categoryId: bebidasCategory?.id,
    },
    {
      name: 'Drink Autoral',
      description: 'Drink especial da casa.',
      priceCents: 3200,
      categoryId: drinksCategory?.id,
    },
  ];

  for (const product of products) {
    const exists = await prisma.product.findFirst({
      where: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: product.name,
      },
    });

    if (!exists) {
      await prisma.product.create({
        data: {
          tenantId: tenant.id,
          branchId: branch.id,
          name: product.name,
          description: product.description,
          priceCents: product.priceCents,
          categoryId: product.categoryId,
        },
      });
    }
  }

  for (let i = 1; i <= 12; i++) {
    await prisma.restaurantTable.upsert({
      where: {
        branchId_code: {
          branchId: branch.id,
          code: String(i).padStart(2, '0'),
        },
      },
      update: {},
      create: {
        tenantId: tenant.id,
        branchId: branch.id,
        code: String(i).padStart(2, '0'),
        name: `Mesa ${i}`,
        capacity: i <= 8 ? 4 : 6,
      },
    });
  }

  const activeFloorMap = await prisma.floorMap.findFirst({
    where: {
      tenantId: tenant.id,
      branchId: branch.id,
      isActive: true,
    },
  });

  if (!activeFloorMap) {
    await prisma.floorMap.create({
      data: {
        tenantId: tenant.id,
        branchId: branch.id,
        name: 'Layout Principal',
        isActive: true,
        data: {
          version: 1,
          objects: Array.from({ length: 12 }).map((_, index) => ({
            id: `table_${String(index + 1).padStart(2, '0')}`,
            type: 'table',
            tableCode: String(index + 1).padStart(2, '0'),
            x: 80 + (index % 4) * 140,
            y: 80 + Math.floor(index / 4) * 120,
            width: 80,
            height: 80,
            rotation: 0,
            shape: 'round',
            capacity: index < 8 ? 4 : 6,
          })),
        },
      },
    });
  }

  console.log('Seed concluído.');
  console.log('Login: admin@demo.com');
  console.log('Senha: admin123');
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });