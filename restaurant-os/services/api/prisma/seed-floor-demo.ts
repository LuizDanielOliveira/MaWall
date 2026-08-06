import { config as loadDotenv } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

/**
 * Semeia estados operacionais variados no salão (demo) para validar o Mapa do
 * Salão (Operação / Raio-X / Calor) e o app do garçom com dados "vivos".
 *
 * ESTE SCRIPT APAGA SESSÕES DE MESA. Antes de qualquer DELETE ele precisa
 * saber, sem adivinhar, CONTRA QUAL BANCO e CONTRA QUAL FILIAL está rodando:
 *
 *   - o banco tem de ser local (localhost / 127.0.0.1 / ::1 / postgres). Para
 *     um host remoto, exige ALLOW_REMOTE_SEED=SEED_FLOOR_DEMO **e**
 *     `--confirm-db=<nome do banco>` batendo com a própria DATABASE_URL;
 *   - o alvo é explícito: `--tenant=<slug>` e `--branch=<slug>`. O script nunca
 *     mais escolhe "a primeira filial que aparecer";
 *   - o padrão é DRY-RUN. Nenhum DELETE roda sem `--execute`;
 *   - se as sessões-alvo tiverem QUALQUER lançamento financeiro (pagamento,
 *     cobrança Pix, entrada de carteira), o script recusa. Um seed de demo de
 *     salão não tem autoridade para apagar dinheiro — e o banco também recusa,
 *     porque essas FKs são RESTRICT.
 *
 *   # ver o que aconteceria (não escreve nada)
 *   pnpm --dir services/api exec tsx prisma/seed-floor-demo.ts --tenant=demo --branch=matriz
 *   # executar de verdade
 *   pnpm --dir services/api exec tsx prisma/seed-floor-demo.ts --tenant=demo --branch=matriz --execute
 *   # apenas liberar as mesas-alvo
 *   pnpm --dir services/api exec tsx prisma/seed-floor-demo.ts --tenant=demo --branch=matriz --reset --execute
 */

/* ------------------------------------------------------------------ *
 * GATE DE AMBIENTE — puro, sem banco, para poder ser provado em teste.
 * ------------------------------------------------------------------ */

const LOCAL_DATABASE_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'postgres',
]);

const REMOTE_OVERRIDE_TOKEN = 'SEED_FLOOR_DEMO';

export class SeedGateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedGateError';
  }
}

export type FloorDemoPlanInput = {
  databaseUrl?: string;
  argv: readonly string[];
  allowRemote?: string;
};

export type FloorDemoPlan = {
  /** Host EFETIVO (respeita `?host=`), o mesmo que o driver vai discar. */
  host: string;
  /** Porta EFETIVA (respeita `?port=`); vazia quando a URL nao declara. */
  port: string;
  database: string;
  tenantSlug: string;
  branchSlug: string;
  /** true somente com `--execute`; sem ela nenhuma escrita acontece. */
  destructive: boolean;
  reset: boolean;
};

export function resolveFloorDemoPlan(input: FloorDemoPlanInput): FloorDemoPlan {
  const raw = input.databaseUrl?.trim();
  if (!raw) {
    throw new SeedGateError('DATABASE_URL nao configurado.');
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SeedGateError('DATABASE_URL nao e uma URL valida.');
  }

  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new SeedGateError(
      'DATABASE_URL precisa usar postgresql:// ou postgres://.',
    );
  }

  // O HOST QUE VALE E O QUE O DRIVER USA, NAO O QUE A URL PARECE DIZER.
  //
  // `pg-connection-string` copia os parametros de query para a configuracao e
  // so cai no hostname da URL quando NAO existe um `host` equivalente. Ou seja,
  // `postgresql://app@localhost:5432/db?host=db.producao.example.com` conecta na
  // PRODUCAO enquanto `url.hostname` diz `localhost`. Julgar o hostname aqui
  // deixaria o gate passar e ainda faria o log mentir sobre o alvo.
  //
  // Mesma armadilha vale para `?port=`. O gate resolve os dois exatamente como
  // o driver resolve, e e esse par que vai para a allowlist e para o log.
  const hostOverride = url.searchParams.get('host');
  const host = (hostOverride ?? url.hostname).toLowerCase();
  const port = url.searchParams.get('port') ?? url.port ?? '';
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) {
    throw new SeedGateError('DATABASE_URL precisa nomear um banco.');
  }

  if (!LOCAL_DATABASE_HOSTS.has(host)) {
    if (input.allowRemote !== REMOTE_OVERRIDE_TOKEN) {
      throw new SeedGateError(
        `Seed bloqueado: ${host} nao e um banco local. ` +
          `Defina ALLOW_REMOTE_SEED=${REMOTE_OVERRIDE_TOKEN} se tiver certeza absoluta.`,
      );
    }
    if (flagValue(input.argv, '--confirm-db') !== database) {
      throw new SeedGateError(
        `Seed bloqueado: banco remoto exige --confirm-db=${database} ` +
          'para provar que o alvo digitado e o alvo conectado.',
      );
    }
  }

  const tenantSlug = flagValue(input.argv, '--tenant');
  if (!tenantSlug) {
    throw new SeedGateError(
      'Alvo obrigatorio: --tenant=<slug>. Este seed nao escolhe mais "a primeira filial".',
    );
  }

  const branchSlug = flagValue(input.argv, '--branch');
  if (!branchSlug) {
    throw new SeedGateError(
      'Alvo obrigatorio: --branch=<slug>. Este seed nao escolhe mais "a primeira filial".',
    );
  }

  return {
    host,
    port,
    database,
    tenantSlug,
    branchSlug,
    destructive: input.argv.includes('--execute'),
    reset: input.argv.includes('--reset'),
  };
}

/** Alvo resolvido em uma linha, sem usuario nem senha da connection string. */
export function describeFloorDemoPlan(plan: FloorDemoPlan): string {
  return (
    `[seed-floor-demo] alvo tenant=${plan.tenantSlug} filial=${plan.branchSlug} ` +
    `banco=${plan.database}@${plan.host}${plan.port ? `:${plan.port}` : ''} ` +
    `modo=${plan.destructive ? 'EXECUTAR' : 'DRY-RUN'}` +
    `${plan.reset ? ' acao=apenas-reset' : ''}`
  );
}

function flagValue(argv: readonly string[], name: string): string {
  const prefix = `${name}=`;
  const hit = argv.find((argument) => argument.startsWith(prefix));
  return hit ? hit.slice(prefix.length).trim() : '';
}

/* ------------------------------------------------------------------ *
 * CENÁRIOS
 * ------------------------------------------------------------------ */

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

export async function seedFloorDemo(prisma: PrismaClient, plan: FloorDemoPlan) {
  const tenant = await prisma.tenant.findUnique({
    where: { slug: plan.tenantSlug },
    select: { id: true },
  });
  if (!tenant) {
    throw new SeedGateError(
      `Tenant "${plan.tenantSlug}" nao existe neste banco — nada foi tocado.`,
    );
  }
  const tenantId = tenant.id;

  const branch = await prisma.branch.findFirst({
    where: { tenantId, slug: plan.branchSlug },
    select: { id: true },
  });
  if (!branch) {
    throw new SeedGateError(
      `Filial "${plan.branchSlug}" nao existe no tenant "${plan.tenantSlug}" — nada foi tocado.`,
    );
  }
  const branchId = branch.id;

  const user = await prisma.user.findFirst({
    where: { tenantId, status: 'ACTIVE' },
  });
  if (!user) throw new Error('Nenhum usuário ativo encontrado.');

  const tables = await prisma.restaurantTable.findMany({
    where: { tenantId, branchId, code: { in: TARGET_CODES } },
  });
  const tableByCode = new Map(tables.map((t) => [t.code, t]));
  const tableIds = tables.map((t) => t.id);

  const openSessions = await prisma.tableSession.findMany({
    where: { tenantId, branchId, tableId: { in: tableIds }, status: 'OPEN' },
    select: { id: true },
  });
  const sessionIds = openSessions.map((session) => session.id);

  const bills = await prisma.bill.findMany({
    where: { tenantId, branchId, tableSessionId: { in: sessionIds } },
    select: { id: true },
  });
  const billIds = bills.map((bill) => bill.id);

  const [payments, charges, walletEntries] = await Promise.all([
    prisma.externalPaymentRecord.count({
      where: { tenantId, branchId, billId: { in: billIds } },
    }),
    prisma.paymentCharge.count({
      where: { tenantId, branchId, billId: { in: billIds } },
    }),
    prisma.cashWalletEntry.count({
      where: { tenantId, branchId, payment: { billId: { in: billIds } } },
    }),
  ]);

  const moneyRows = payments + charges + walletEntries;
  if (moneyRows > 0) {
    throw new SeedGateError(
      `Seed recusado: as sessoes-alvo carregam ${moneyRows} lancamento(s) financeiro(s) ` +
        `(${payments} pagamento(s), ${charges} cobranca(s), ${walletEntries} entrada(s) de carteira). ` +
        'Um seed de demo nao apaga dinheiro; estorne ou remova o lancamento manualmente antes.',
    );
  }

  console.log(
    `[seed-floor-demo] mesas-alvo=${tables.length} sessoes-abertas=${sessionIds.length} ` +
      `contas=${billIds.length} lancamentos-financeiros=0`,
  );

  if (!plan.destructive) {
    console.log(
      '[seed-floor-demo] DRY-RUN: nada foi escrito. Repita com --execute para aplicar.',
    );
    return;
  }

  // 1) Reset: apaga as sessões abertas das mesas-alvo e libera. Em UMA
  //    transação — antes isso era um loop solto, e o primeiro erro de FK no
  //    meio deixava metade das mesas liberadas e metade não.
  await prisma.$transaction(async (tx) => {
    await tx.tableSession.deleteMany({
      where: { tenantId, branchId, tableId: { in: tableIds }, status: 'OPEN' },
    });
    await tx.restaurantTable.updateMany({
      where: { tenantId, branchId, id: { in: tableIds } },
      data: { status: 'AVAILABLE', currentSessionId: null },
    });
  });

  if (plan.reset) {
    console.log(`Reset: ${tables.length} mesas liberadas.`);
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

async function main() {
  loadDotenv();

  // O gate roda ANTES de existir um PrismaClient. Nao ha caminho em que um
  // DELETE preceda a validacao do alvo.
  const plan = resolveFloorDemoPlan({
    databaseUrl: process.env.DATABASE_URL,
    argv: process.argv.slice(2),
    allowRemote: process.env.ALLOW_REMOTE_SEED,
  });
  console.log(describeFloorDemoPlan(plan));

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await seedFloorDemo(prisma, plan);
  } finally {
    await prisma.$disconnect();
  }
}

// Importar este arquivo (em teste, por exemplo) NAO pode disparar o seed.
if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof SeedGateError ? error.message : error,
    );
    process.exitCode = 1;
  });
}
