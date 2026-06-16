import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

/**
 * Semeia estados operacionais variados no salão (demo) para validar o Mapa do
 * Salão (Operação / Raio-X / Calor) e o app do garçom com dados "vivos".
 *
 * Reexecutável: reseta as mesas-alvo (códigos 01..12) antes de semear.
 * Use `--reset` para apenas limpar e deixar tudo livre.
 *
 *   pnpm --filter @restaurant-os/api exec tsx prisma/seed-floor-demo.ts
 *   pnpm --filter @restaurant-os/api exec tsx prisma/seed-floor-demo.ts --reset
 */

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL,
});
const prisma = new PrismaClient({ adapter });

const minutesAgo = (min: number) => new Date(Date.now() - min * 60_000);

type TicketStatus = 'OPEN' | 'IN_PREPARATION' | 'READY' | 'DELIVERED';
type Scenario = {
  code: string;
  tableStatus:
    | 'OCCUPIED'
    | 'ORDER_IN_PROGRESS'
    | 'WAITING_PAYMENT'
    | 'WAITING_SERVICE'
    | 'DIRTY'
    | 'BLOCKED';
  openedMinAgo?: number;
  partySize?: number;
  orderAgeMin?: number; // idade do pedido (createdAt)
  items?: number;
  ticket?: TicketStatus | null; // estado da produção
  billCents?: number;
  billRequested?: boolean;
};

// Conjunto pensado para espalhar risco/calor pelo mapa.
const SCENARIOS: Scenario[] = [
  { code: '02', tableStatus: 'OCCUPIED', openedMinAgo: 6, partySize: 2 }, // recém-chegada, sem pedido
  { code: '03', tableStatus: 'ORDER_IN_PROGRESS', openedMinAgo: 14, partySize: 4, orderAgeMin: 11, items: 3, ticket: 'IN_PREPARATION', billCents: 8400 },
  { code: '04', tableStatus: 'WAITING_PAYMENT', openedMinAgo: 64, partySize: 3, orderAgeMin: 40, items: 4, ticket: 'DELIVERED', billCents: 21800, billRequested: true },
  { code: '05', tableStatus: 'DIRTY' },
  { code: '06', tableStatus: 'BLOCKED' },
  { code: '07', tableStatus: 'WAITING_SERVICE', openedMinAgo: 22, partySize: 2, orderAgeMin: 18, items: 2, ticket: 'READY', billCents: 9600 }, // item pronto + chamou
  { code: '08', tableStatus: 'ORDER_IN_PROGRESS', openedMinAgo: 52, partySize: 5, orderAgeMin: 24, items: 5, ticket: 'IN_PREPARATION', billCents: 17400 }, // crítica: pedido velho em produção
  { code: '09', tableStatus: 'OCCUPIED', openedMinAgo: 38, partySize: 4, orderAgeMin: 30, items: 3, ticket: 'DELIVERED', billCents: 14290 }, // ocupada há tempo, consumo alto
  { code: '10', tableStatus: 'OCCUPIED', openedMinAgo: 9, partySize: 6, orderAgeMin: 4, items: 2, ticket: 'IN_PREPARATION', billCents: 6200 },
];

const TARGET_CODES = [
  '02', '03', '04', '05', '06', '07', '08', '09', '10',
];

async function main() {
  const reset = process.argv.includes('--reset');

  const branch = await prisma.branch.findFirst();
  if (!branch) throw new Error('Nenhuma filial encontrada — rode o seed principal antes.');
  const { tenantId, id: branchId } = branch;

  const user = await prisma.user.findFirst({
    where: { tenantId, status: 'ACTIVE' },
  });
  if (!user) throw new Error('Nenhum usuário ativo encontrado.');

  const tables = await prisma.restaurantTable.findMany({
    where: { branchId, code: { in: TARGET_CODES } },
  });
  const tableByCode = new Map(tables.map((t) => [t.code, t]));

  // 1) Reset: apaga sessões abertas das mesas-alvo (cascata limpa pedidos/contas) e libera.
  for (const code of TARGET_CODES) {
    const table = tableByCode.get(code);
    if (!table) continue;
    await prisma.tableSession.deleteMany({
      where: { tableId: table.id, status: 'OPEN' },
    });
    await prisma.restaurantTable.update({
      where: { id: table.id },
      data: { status: 'AVAILABLE', currentSessionId: null },
    });
  }

  if (reset) {
    console.log(`Reset: ${TARGET_CODES.length} mesas liberadas.`);
    return;
  }

  // Produtos vendáveis com estação (para gerar tickets de produção).
  const products = await prisma.product.findMany({
    where: { branchId, isActive: true, kitchenStationId: { not: null } },
    take: 10,
  });
  if (products.length === 0) throw new Error('Sem produtos com estação para semear pedidos.');
  const pick = (i: number) => products[i % products.length];

  // 2) Semeia os cenários.
  for (const sc of SCENARIOS) {
    const table = tableByCode.get(sc.code);
    if (!table) continue;

    // Sem sessão: só status (suja / bloqueada).
    if (sc.tableStatus === 'DIRTY' || sc.tableStatus === 'BLOCKED') {
      await prisma.restaurantTable.update({
        where: { id: table.id },
        data: { status: sc.tableStatus, currentSessionId: null },
      });
      continue;
    }

    const openedAt = minutesAgo(sc.openedMinAgo ?? 10);
    const session = await prisma.tableSession.create({
      data: {
        tenantId,
        branchId,
        tableId: table.id,
        status: 'OPEN',
        partySize: sc.partySize ?? 2,
        openedBy: user.id,
        openedAt,
        createdAt: openedAt,
      },
    });

    await prisma.restaurantTable.update({
      where: { id: table.id },
      data: { status: sc.tableStatus, currentSessionId: session.id },
    });

    // Pedido + itens + ticket (quando houver).
    if (sc.items && sc.ticket) {
      const orderAt = minutesAgo(sc.orderAgeMin ?? 8);
      const delivered = sc.ticket === 'DELIVERED';
      const orderStatus = delivered ? 'DELIVERED' : 'IN_PREPARATION';
      const itemStatus = delivered
        ? 'DELIVERED'
        : sc.ticket === 'READY'
          ? 'READY'
          : 'IN_PREPARATION';

      const order = await prisma.order.create({
        data: {
          tenantId,
          branchId,
          tableSessionId: session.id,
          status: orderStatus,
          createdBy: user.id,
          sentAt: orderAt,
          createdAt: orderAt,
        },
      });

      const stationId = pick(0).kitchenStationId as string;
      const createdItems = [];
      for (let i = 0; i < sc.items; i++) {
        const product = pick(i);
        const item = await prisma.orderItem.create({
          data: {
            tenantId,
            branchId,
            orderId: order.id,
            productId: product.id,
            kitchenStationId: product.kitchenStationId,
            quantity: 1,
            unitPriceCents: product.priceCents,
            status: itemStatus,
            sentAt: orderAt,
            startedAt: sc.ticket === 'OPEN' ? null : orderAt,
            readyAt: itemStatus === 'READY' || delivered ? minutesAgo((sc.orderAgeMin ?? 8) - 4) : null,
            deliveredAt: delivered ? minutesAgo((sc.orderAgeMin ?? 8) - 6) : null,
            createdAt: orderAt,
          },
        });
        createdItems.push(item);
      }

      const ticket = await prisma.kitchenTicket.create({
        data: {
          tenantId,
          branchId,
          orderId: order.id,
          kitchenStationId: stationId,
          status: sc.ticket,
          startedAt: sc.ticket === 'OPEN' ? null : orderAt,
          readyAt: sc.ticket === 'READY' || delivered ? minutesAgo((sc.orderAgeMin ?? 8) - 4) : null,
          deliveredAt: delivered ? minutesAgo((sc.orderAgeMin ?? 8) - 6) : null,
          createdAt: orderAt,
        },
      });
      await prisma.kitchenTicketItem.createMany({
        data: createdItems.map((it) => ({
          kitchenTicketId: ticket.id,
          orderItemId: it.id,
        })),
      });
    }

    // Conta.
    if (sc.billCents && sc.billCents > 0) {
      const subtotal = Math.round(sc.billCents / 1.1);
      await prisma.bill.create({
        data: {
          tenantId,
          branchId,
          tableSessionId: session.id,
          status: sc.billRequested ? 'PAYMENT_REQUESTED' : 'OPEN',
          subtotalCents: subtotal,
          serviceFeeCents: sc.billCents - subtotal,
          totalCents: sc.billCents,
          createdAt: openedAt,
        },
      });
    }
  }

  console.log(`Semeados ${SCENARIOS.length} cenários de salão (mesas ${TARGET_CODES.join(', ')}).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
