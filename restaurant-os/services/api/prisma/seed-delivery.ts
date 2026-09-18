import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type DeliveryStatus } from '@prisma/client';
import {
  DestructiveScriptGateError,
  type DestructiveScriptPlan,
  describeDestructivePlan,
  resolveDestructiveScriptPlan,
} from '../src/database/reset-target-gate';

/**
 * Semeia o módulo de ROTAS & ENTREGAS (delivery) com dados REAIS de São Paulo:
 * a filial ganha coordenadas reais (origem das rotas) e ~14 pedidos de entrega
 * espalhados por bairros reais com coordenadas reais, em status variados, mais
 * 3 entregadores. A lógica (rota/ETA/atribuição) roda 100% de verdade sobre
 * estes dados — semeados como todo o demo.
 *
 * ESTE SCRIPT APAGA ENTREGAS E ENTREGADORES, e ainda REESCREVE a coordenada da
 * filial. A versão anterior escolhia o alvo com `branch.findFirst()` — num banco
 * multi-tenant isso apagava a operação de entrega de um restaurante qualquer e
 * mudava o endereço dele para a Av. Paulista. Agora o alvo é declarado e o
 * padrão é dry-run; o julgamento de banco/escopo/gatilho é o mesmo gate de
 * `src/database/reset-target-gate.ts` que o reset operacional usa.
 *
 *   # ver o que aconteceria (não escreve nada)
 *   pnpm --filter @restaurant-os/api exec tsx prisma/seed-delivery.ts --tenant=demo --branch=matriz
 *   # executar de verdade
 *   pnpm --filter @restaurant-os/api exec tsx prisma/seed-delivery.ts --tenant=demo --branch=matriz --execute
 */

const SCRIPT_NAME = 'seed-delivery';

const minutesAgo = (min: number) => new Date(Date.now() - min * 60_000);

// Origem: restaurante na Av. Paulista (coordenada real).
const ORIGIN = { lat: -23.5613, lng: -46.656 };

type Stop = {
  customerName: string;
  phone: string;
  addressLine: string;
  neighborhood: string;
  lat: number;
  lng: number;
  items: Array<{ name: string; qty: number }>;
  totalCents: number;
  status: DeliveryStatus;
  placedMinAgo: number;
  dispatchedMinAgo?: number; // quando saiu p/ entrega (base do timer ao vivo)
  courier?: 0 | 1 | 2; // índice do entregador (quando ASSIGNED/DISPATCHED/DELIVERED)
};

// Bairros/coords reais de SP dentro de ~6km da Paulista.
const STOPS: Stop[] = [
  {
    customerName: 'Marina Alves',
    phone: '11 98811-2201',
    addressLine: 'Alameda Santos, 1200',
    neighborhood: 'Jardim Paulista',
    lat: -23.567,
    lng: -46.668,
    items: [
      { name: 'Burger Clássico', qty: 2 },
      { name: 'Batata', qty: 1 },
    ],
    totalCents: 9800,
    status: 'PENDING',
    placedMinAgo: 8,
  },
  {
    customerName: 'Rafael Costa',
    phone: '11 99722-3312',
    addressLine: 'Rua Augusta, 2100',
    neighborhood: 'Consolação',
    lat: -23.556,
    lng: -46.66,
    items: [{ name: 'Pizza Margherita', qty: 1 }],
    totalCents: 6500,
    status: 'PENDING',
    placedMinAgo: 6,
  },
  {
    customerName: 'Beatriz Lima',
    phone: '11 98120-4408',
    addressLine: 'Rua Haddock Lobo, 595',
    neighborhood: 'Cerqueira César',
    lat: -23.556,
    lng: -46.666,
    items: [
      { name: 'Salada Caesar', qty: 1 },
      { name: 'Suco', qty: 2 },
    ],
    totalCents: 5400,
    status: 'PENDING',
    placedMinAgo: 5,
  },
  {
    customerName: 'Diego Fernandes',
    phone: '11 99655-7789',
    addressLine: 'Av. Angélica, 1500',
    neighborhood: 'Higienópolis',
    lat: -23.543,
    lng: -46.656,
    items: [{ name: 'Combo Família', qty: 1 }],
    totalCents: 14200,
    status: 'PENDING',
    placedMinAgo: 12,
  },
  {
    customerName: 'Carla Souza',
    phone: '11 98433-1120',
    addressLine: 'Rua Teodoro Sampaio, 900',
    neighborhood: 'Pinheiros',
    lat: -23.559,
    lng: -46.686,
    items: [{ name: 'Sushi 20 peças', qty: 1 }],
    totalCents: 11900,
    status: 'PENDING',
    placedMinAgo: 4,
  },
  {
    customerName: 'Lucas Martins',
    phone: '11 99011-4456',
    addressLine: 'Rua Fradique Coutinho, 320',
    neighborhood: 'Vila Madalena',
    lat: -23.561,
    lng: -46.69,
    items: [{ name: 'Burger Veggie', qty: 2 }],
    totalCents: 8600,
    status: 'PENDING',
    placedMinAgo: 3,
  },

  {
    customerName: 'Priscila Rocha',
    phone: '11 98277-6634',
    addressLine: 'Av. Brigadeiro Faria Lima, 2000',
    neighborhood: 'Itaim Bibi',
    lat: -23.586,
    lng: -46.681,
    items: [{ name: 'Poke Salmão', qty: 2 }],
    totalCents: 10400,
    status: 'ASSIGNED',
    placedMinAgo: 18,
    courier: 0,
  },
  {
    customerName: 'André Nunes',
    phone: '11 99388-2245',
    addressLine: 'Rua Domingos de Morais, 1100',
    neighborhood: 'Vila Mariana',
    lat: -23.589,
    lng: -46.634,
    items: [{ name: 'Marmita Executiva', qty: 3 }],
    totalCents: 7200,
    status: 'ASSIGNED',
    placedMinAgo: 16,
    courier: 0,
  },
  {
    customerName: 'Fernanda Dias',
    phone: '11 98599-8890',
    addressLine: 'Rua Galvão Bueno, 400',
    neighborhood: 'Liberdade',
    lat: -23.559,
    lng: -46.635,
    items: [{ name: 'Yakisoba', qty: 2 }],
    totalCents: 8800,
    status: 'ASSIGNED',
    placedMinAgo: 15,
    courier: 0,
  },

  {
    customerName: 'Thiago Barros',
    phone: '11 99744-1102',
    addressLine: 'Rua Cardeal Arcoverde, 1800',
    neighborhood: 'Pinheiros',
    lat: -23.564,
    lng: -46.699,
    items: [
      { name: 'Pizza Calabresa', qty: 1 },
      { name: 'Refri 2L', qty: 1 },
    ],
    totalCents: 7900,
    status: 'DISPATCHED',
    placedMinAgo: 20,
    dispatchedMinAgo: 5,
    courier: 1,
  },
  {
    customerName: 'Juliana Prado',
    phone: '11 98066-5521',
    addressLine: 'Rua Turiassu, 900',
    neighborhood: 'Perdizes',
    lat: -23.537,
    lng: -46.677,
    items: [{ name: 'Risoto', qty: 2 }],
    totalCents: 9600,
    status: 'DISPATCHED',
    placedMinAgo: 24,
    dispatchedMinAgo: 8,
    courier: 1,
  },

  {
    customerName: 'Roberto Kimura',
    phone: '11 99233-7788',
    addressLine: 'Av. Ibirapuera, 3000',
    neighborhood: 'Moema',
    lat: -23.601,
    lng: -46.662,
    items: [{ name: 'Temaki Combo', qty: 1 }],
    totalCents: 6900,
    status: 'DISPATCHED',
    placedMinAgo: 28,
    dispatchedMinAgo: 11,
    courier: 2,
  },

  {
    customerName: 'Camila Freitas',
    phone: '11 98700-3341',
    addressLine: 'Rua Vergueiro, 2200',
    neighborhood: 'Paraíso',
    lat: -23.575,
    lng: -46.642,
    items: [{ name: 'Burger Duplo', qty: 1 }],
    totalCents: 5200,
    status: 'DELIVERED',
    placedMinAgo: 74,
    courier: 2,
  },
  {
    customerName: 'Gustavo Ramos',
    phone: '11 99500-2214',
    addressLine: 'Rua Heitor Penteado, 700',
    neighborhood: 'Sumaré',
    lat: -23.541,
    lng: -46.687,
    items: [{ name: 'Pastel + Caldo', qty: 4 }],
    totalCents: 4800,
    status: 'DELIVERED',
    placedMinAgo: 88,
    courier: 1,
  },
];

const COURIERS = [
  { name: 'Bruno Entregas', phone: '11 97000-1001', vehicle: 'MOTO' },
  { name: 'Sandra Express', phone: '11 97000-1002', vehicle: 'MOTO' },
  { name: 'Pedro Bike', phone: '11 97000-1003', vehicle: 'BIKE' },
];

export async function seedDelivery(
  prisma: PrismaClient,
  plan: DestructiveScriptPlan,
) {
  // O ALVO É DECLARADO, NUNCA DESCOBERTO. `branch.findFirst()` (com ou sem o
  // desvio pelo `admin@demo.com`) devolve uma filial arbitrária quando há mais
  // de um tenant no banco — e o primeiro efeito deste script é apagar as
  // entregas dela.
  const tenant = await prisma.tenant.findFirst({
    where: { slug: plan.tenantSlug },
    select: { id: true },
  });
  if (!tenant) {
    throw new DestructiveScriptGateError(
      `Tenant "${plan.tenantSlug}" nao existe neste banco — nada foi tocado.`,
    );
  }
  const tenantId = tenant.id;

  const branch = await prisma.branch.findFirst({
    where: { tenantId, slug: plan.branchSlug },
    select: { id: true, name: true },
  });
  if (!branch) {
    throw new DestructiveScriptGateError(
      `Filial "${plan.branchSlug}" nao existe no tenant "${plan.tenantSlug}" — nada foi tocado.`,
    );
  }
  const branchId = branch.id;

  const [existingOrders, existingCouriers] = await Promise.all([
    prisma.deliveryOrder.count({ where: { tenantId, branchId } }),
    prisma.courier.count({ where: { tenantId, branchId } }),
  ]);

  console.log(
    `[${SCRIPT_NAME}] filial=${branch.name} entregas-a-apagar=${existingOrders} ` +
      `entregadores-a-apagar=${existingCouriers} entregas-a-semear=${STOPS.length}`,
  );

  if (!plan.execute) {
    console.log(
      `[${SCRIPT_NAME}] DRY-RUN: nada foi escrito. Repita com --execute para aplicar.`,
    );
    return { seeded: 0, deleted: 0 };
  }

  // Origem das rotas: coordenadas reais da filial (+ endereço legível coerente).
  await prisma.branch.update({
    where: { id: branchId },
    data: {
      latitude: ORIGIN.lat,
      longitude: ORIGIN.lng,
      addressLabel: 'Avenida Paulista, 1578, Bela Vista, São Paulo, SP',
    },
  });

  // Idempotente: limpa entregas/entregadores da filial antes de semear. O
  // `where` carrega `tenantId` além de `branchId`: id de filial é um uuid e não
  // vaza entre tenants, mas o filtro completo é o que faz o gate de escopo e a
  // leitura humana concordarem sobre o alvo.
  await prisma.deliveryOrder.deleteMany({ where: { tenantId, branchId } });
  await prisma.courier.deleteMany({ where: { tenantId, branchId } });

  const couriers = [];
  for (const c of COURIERS) {
    const created = await prisma.courier.create({
      data: {
        tenantId,
        branchId,
        name: c.name,
        phone: c.phone,
        vehicle: c.vehicle,
        status: 'AVAILABLE',
      },
    });
    couriers.push(created);
  }

  let seq = 1041;
  let count = 0;
  for (const s of STOPS) {
    const placedAt = minutesAgo(s.placedMinAgo);
    const courierId = s.courier != null ? couriers[s.courier].id : null;
    await prisma.deliveryOrder.create({
      data: {
        tenantId,
        branchId,
        code: `#D-${seq++}`,
        customerName: s.customerName,
        phone: s.phone,
        addressLine: s.addressLine,
        neighborhood: s.neighborhood,
        latitude: s.lat,
        longitude: s.lng,
        items: s.items,
        totalCents: s.totalCents,
        status: s.status,
        courierId,
        placedAt,
        assignedAt:
          s.status !== 'PENDING' ? minutesAgo(s.placedMinAgo - 2) : null,
        dispatchedAt:
          s.status === 'DISPATCHED' || s.status === 'DELIVERED'
            ? minutesAgo(s.dispatchedMinAgo ?? Math.max(1, s.placedMinAgo - 6))
            : null,
        // OS DOIS CARIMBOS NASCEM JUNTOS, COMO NA BAIXA DE VERDADE.
        //
        // Ate aqui a semente gravava so `deliveredAt`, e com isso PRODUZIA a
        // unica forma que nenhum caminho de producao produz: entregue com
        // `settledAt` nulo — "dinheiro na rua". Toda base semeada (demo, dev,
        // homologacao) nascia com duas entregas nesse estado, e nela os
        // predicados de dinheiro respondiam diferente dos de producao. A
        // semente descreve uma entrega CONCLUIDA: concluida e recebida.
        deliveredAt:
          s.status === 'DELIVERED' ? minutesAgo(s.placedMinAgo - 40) : null,
        settledAt:
          s.status === 'DELIVERED' ? minutesAgo(s.placedMinAgo - 40) : null,
      },
    });
    count += 1;
  }

  // Entregadores com rota ativa ficam ON_ROUTE.
  const onRoute = new Set(
    STOPS.filter((s) => s.status === 'DISPATCHED' && s.courier != null).map(
      (s) => s.courier,
    ),
  );
  for (const idx of onRoute) {
    if (idx != null) {
      await prisma.courier.update({
        where: { id: couriers[idx].id },
        data: { status: 'ON_ROUTE' },
      });
    }
  }

  console.log(
    `Semeado: filial ${branch.name} @ (${ORIGIN.lat}, ${ORIGIN.lng})`,
  );
  console.log(
    `  ${couriers.length} entregadores, ${count} entregas (${STOPS.filter((s) => s.status === 'PENDING').length} pendentes)`,
  );

  return { seeded: count, deleted: existingOrders + existingCouriers };
}

async function main() {
  // O gate roda ANTES de existir um PrismaClient.
  const plan = resolveDestructiveScriptPlan({
    scriptName: SCRIPT_NAME,
    databaseUrl: process.env.DATABASE_URL,
    argv: process.argv.slice(2),
  });
  console.log(describeDestructivePlan(plan));

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await seedDelivery(prisma, plan);
  } finally {
    await prisma.$disconnect();
  }
}

// Importar este arquivo (em teste, por exemplo) NAO pode disparar o seed.
if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof DestructiveScriptGateError ? error.message : error,
    );
    process.exitCode = 1;
  });
}
