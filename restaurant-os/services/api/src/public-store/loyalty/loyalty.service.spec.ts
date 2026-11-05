import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  DeliveryStatus,
  OrderChannel,
  OrderStatus,
  Prisma,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
} from '@prisma/client';
import type { AuditLogService } from '../../audit/audit.service';
import type { PrismaService } from '../../database/prisma.service';
import {
  availableAtFor,
  isTerminalSuccess,
  levelFor,
  LOYALTY_KIND,
  LoyaltyService,
  ON_DELIVERY_MATURATION_MS,
  parseLevels,
  phonesMatch,
  pointsForOrder,
} from './loyalty.service';

/**
 * O que estes testes protegem (plano §8 B9 / S-03): o ponto nasce SO no
 * ENTREGUE, SO para o telefone da conta, UMA vez por pedido; o pago na porta
 * amadurece em 24 h; o teto do dia vale; dois resgates simultaneos produzem UM
 * cupom; o estorno reverte; a inatividade expira.
 *
 * O banco e em memoria e imita as duas coisas que o servico confia no
 * PostgreSQL: o indice parcial `(accountId, kind, ticketId)` (P2002 na
 * segunda escrita) e o `updateMany` condicional (o CAS). A trava consultiva
 * vira um mutex de transacoes — que e exatamente o que ela e.
 */

const AGORA = new Date('2026-10-05T18:00:00.000Z');
const TENANT = 'tenant-a';
const BRANCH = 'branch-1';
const CONTA = 'acc-1';
const FONE_CONTA = '+5511987654321';

type Row = Record<string, unknown>;

/** O pedaco dos argumentos do Prisma que o banco em memoria entende. */
type Args = {
  where?: Row;
  orderBy?: Row | Row[];
  select?: Row;
  take?: number;
  data?: Row;
  by?: string[];
  _count?: unknown;
  _sum?: Row;
  _max?: Row;
};

/**
 * O que o `where`/`orderBy` compara: numero, texto e data. Os operadores
 * relacionais sao os do JS (a data compara pelo `valueOf`), exatamente como
 * antes de o tipo existir.
 */
type Comparable = number | string | Date;

/**
 * Entrega o resultado como um metodo `async` do Prisma entregaria: o que
 * lancar vira promessa rejeitada, nunca excecao sincrona.
 */
function asAsync<T>(work: () => T): Promise<T> {
  return new Promise<T>((resolve) => resolve(work()));
}

function p2002() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

/** Casa um `where` simples: igualdade, `{ in }`, `{ not }`, `{ gt/gte/lt }`. */
function matches(row: Row, where: Row): boolean {
  for (const [key, cond] of Object.entries(where)) {
    // O filtro de relacao do cardapio (quem esta em praca inativa): os produtos
    // deste duble nao tem praca propria.
    if (key === 'kitchenStation') return false;
    const value = row[key];
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date)) {
      const v = value as Comparable;
      if ('in' in cond && !(cond.in as unknown[]).includes(value)) return false;
      if ('not' in cond) {
        if (
          cond.not === null
            ? value === null || value === undefined
            : value === cond.not
        )
          return false;
      }
      if ('gt' in cond && !(v > (cond.gt as Comparable))) return false;
      if ('gte' in cond && !(v >= (cond.gte as Comparable))) return false;
      if ('lt' in cond && !(v < (cond.lt as Comparable))) return false;
      if ('lte' in cond && !(v <= (cond.lte as Comparable))) return false;
      continue;
    }
    if (cond === null) {
      if (value !== null && value !== undefined) return false;
      continue;
    }
    if (value instanceof Date && cond instanceof Date) {
      if (value.getTime() !== cond.getTime()) return false;
      continue;
    }
    if (value !== cond) return false;
  }
  return true;
}

function pick(row: Row, select?: Row): Row {
  if (!select) return { ...row };
  const out: Row = {};
  for (const key of Object.keys(select)) out[key] = row[key] ?? null;
  return out;
}

type World = ReturnType<typeof buildWorld>;

function buildWorld(seed: {
  program?: Row | null;
  tickets?: Row[];
  orders?: Row[];
  deliveries?: Row[];
  accounts?: Row[];
  rewards?: Row[];
  products?: Row[];
  refunds?: Row[];
}) {
  const tables: Record<string, Row[]> = {
    loyaltyProgram: seed.program === null ? [] : [seed.program ?? programRow()],
    publicOrderTicket: [...(seed.tickets ?? [])],
    order: [...(seed.orders ?? [])],
    deliveryOrder: [...(seed.deliveries ?? [])],
    storeCustomerAccount: [...(seed.accounts ?? [accountRow()])],
    loyaltyLedgerEntry: [],
    loyaltyReward: [...(seed.rewards ?? [])],
    product: [...(seed.products ?? [])],
    category: [],
    productModifierGroup: [],
    modifierGroup: [],
    modifier: [],
    branchSettings: [],
    orderItem: [],
    coupon: [],
    refundIntent: [...(seed.refunds ?? [])],
    // O catalogo pergunta se a filial tem praca ativa antes de vender.
    kitchenStation: [
      {
        id: 'station-1',
        tenantId: TENANT,
        branchId: BRANCH,
        name: 'Cozinha',
        type: 'KITCHEN',
        sortOrder: 0,
        isActive: true,
      },
    ],
  };
  let ids = 0;
  const nextId = (prefix: string) => `${prefix}-${++ids}`;

  const delegate = (name: string) => ({
    findFirst: jest.fn((args: Args) =>
      asAsync(() => {
        let rows = tables[name].filter((row) => matches(row, args.where ?? {}));
        if (args.orderBy) rows = ordered(rows, args.orderBy);
        return rows[0] ? pick(rows[0], args.select) : null;
      }),
    ),
    findMany: jest.fn((args: Args) =>
      asAsync(() => {
        let rows = tables[name].filter((row) => matches(row, args.where ?? {}));
        if (args.orderBy) rows = ordered(rows, args.orderBy);
        if (args.take) rows = rows.slice(0, args.take);
        return rows.map((row) => pick(row, args.select));
      }),
    ),
    count: jest.fn((args: Args) =>
      asAsync(
        () =>
          tables[name].filter((row) => matches(row, args.where ?? {})).length,
      ),
    ),
    create: jest.fn((args: Args) =>
      asAsync(() => {
        const row: Row = { id: nextId(name), createdAt: AGORA, ...args.data };
        if (name === 'loyaltyLedgerEntry' && row.ticketId) {
          const dup = tables[name].some(
            (r) =>
              r.accountId === row.accountId &&
              r.kind === row.kind &&
              r.ticketId === row.ticketId,
          );
          if (dup) throw p2002();
        }
        if (name === 'coupon') {
          const dup = tables[name].some(
            (r) =>
              r.tenantId === row.tenantId &&
              r.branchId === row.branchId &&
              r.code === row.code,
          );
          if (dup) throw p2002();
        }
        tables[name].push(row);
        return pick(row, args.select);
      }),
    ),
    updateMany: jest.fn((args: Args) =>
      asAsync(() => {
        const hit = tables[name].filter((row) =>
          matches(row, args.where ?? {}),
        );
        for (const row of hit) {
          for (const [key, op] of Object.entries(args.data as Row)) {
            if (op && typeof op === 'object' && 'increment' in op)
              row[key] = ((row[key] ?? 0) as number) + (op.increment as number);
            else if (op && typeof op === 'object' && 'decrement' in op)
              row[key] = ((row[key] ?? 0) as number) - (op.decrement as number);
            else row[key] = op;
          }
        }
        return { count: hit.length };
      }),
    ),
    deleteMany: jest.fn((args: Args) =>
      asAsync(() => {
        const before = tables[name].length;
        tables[name] = tables[name].filter(
          (row) => !matches(row, args.where ?? {}),
        );
        return { count: before - tables[name].length };
      }),
    ),
    aggregate: jest.fn((args: Args) =>
      asAsync(() => {
        const rows = tables[name].filter((row) =>
          matches(row, args.where ?? {}),
        );
        const out: Row = {};
        if (args._sum) {
          const sum: Row = {};
          for (const key of Object.keys(args._sum)) {
            sum[key] = rows.length
              ? rows.reduce((s, r) => s + ((r[key] ?? 0) as number), 0)
              : null;
          }
          out._sum = sum;
        }
        if (args._max) {
          const max: Row = {};
          for (const key of Object.keys(args._max)) {
            const vals = rows.map((r) => r[key]).filter((v) => v != null);
            max[key] = vals.length
              ? vals.reduce((a, b) =>
                  (a as Comparable) > (b as Comparable) ? a : b,
                )
              : null;
          }
          out._max = max;
        }
        return out;
      }),
    ),
    groupBy: jest.fn((args: Args) =>
      asAsync(() => {
        const by = args.by as string[];
        const rows = tables[name].filter((row) =>
          matches(row, args.where ?? {}),
        );
        const groups = new Map<string, Row>();
        for (const row of rows) {
          const key = by.map((k) => row[k]).join('::');
          const group: Row =
            groups.get(key) ??
            Object.fromEntries(by.map((k): [string, unknown] => [k, row[k]]));
          if (args._count) {
            const count = group._count as { _all: number } | undefined;
            group._count = { _all: (count?._all ?? 0) + 1 };
          }
          if (args._max) {
            const max = (group._max ?? {}) as Row;
            group._max = max;
            for (const k of Object.keys(args._max)) {
              const v = row[k];
              if (
                v != null &&
                (max[k] == null || (v as Comparable) > (max[k] as Comparable))
              )
                max[k] = v;
            }
          }
          groups.set(key, group);
        }
        return [...groups.values()];
      }),
    ),
  });

  const delegates = Object.fromEntries(
    Object.keys(tables).map((n) => [n, delegate(n)]),
  );
  // A trava consultiva por conta e, para o teste, um mutex de transacoes:
  // uma transacao por vez, na ordem em que chegaram.
  let fila: Promise<unknown> = Promise.resolve();
  const $transaction = jest.fn((cb: (tx: Row) => Promise<unknown>) => {
    const run = fila.then(() =>
      cb({
        ...delegates,
        $queryRaw: jest.fn(() => Promise.resolve([{ locked: false }])),
      }),
    );
    fila = run.catch(() => undefined);
    return run;
  });

  const prisma = { ...delegates, $transaction } as unknown as PrismaService &
    Row;
  return { prisma, tables };
}

function ordered(rows: Row[], orderBy: Row | Row[]) {
  const specs = Array.isArray(orderBy) ? orderBy : [orderBy];
  return [...rows].sort((a, b) => {
    for (const spec of specs) {
      const [key, dir] = Object.entries(spec)[0];
      const av = a[key];
      const bv = b[key];
      if (av === bv) continue;
      const cmp = (av as Comparable) > (bv as Comparable) ? 1 : -1;
      return dir === 'desc' ? -cmp : cmp;
    }
    return 0;
  });
}

function programRow(over: Row = {}): Row {
  return {
    id: 'prog-1',
    tenantId: TENANT,
    enabled: true,
    name: 'Clube',
    pointsPerReal: 1,
    ratingBonusPoints: 20,
    maxPointsPerDay: 500,
    levels: [
      { name: 'Maré', minPoints: 0 },
      { name: 'Onda', minPoints: 100 },
    ],
    pointsExpireMonths: 12,
    ...over,
  };
}

function accountRow(over: Row = {}): Row {
  return {
    id: CONTA,
    tenantId: TENANT,
    phoneE164: FONE_CONTA,
    pointsBalance: 0,
    erasedAt: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    ...over,
  };
}

function ticketRow(over: Row = {}): Row {
  return {
    id: 'tk-1',
    tenantId: TENANT,
    branchId: BRANCH,
    status: PublicOrderTicketStatus.ACCEPTED,
    channel: OrderChannel.TAKEAWAY,
    orderId: 'ord-1',
    totalCents: 12_990,
    subtotalCents: 12_990,
    discountCents: 0,
    paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
    customerPhone: '11987654321',
    storeCustomerAccountId: CONTA,
    createdAt: new Date(AGORA.getTime() - 3_600_000),
    reviewedAt: new Date(AGORA.getTime() - 3_000_000),
    ...over,
  };
}

function config(customerLogin = true, coupon = true): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'PUBLIC_STOREFRONT' || key === 'PUBLIC_STORE_ENABLED')
        return 'true';
      if (key === 'PUBLIC_COUPON') return coupon ? 'true' : 'false';
      if (key === 'PUBLIC_CUSTOMER_LOGIN')
        return customerLogin ? 'true' : 'false';
      return fallback;
    }),
  } as unknown as ConfigService;
}

function service(world: World) {
  return new LoyaltyService(world.prisma, config());
}

describe('as regras puras do clube', () => {
  it('phonesMatch: o telefone do pedido e o da conta sao a MESMA linha, em qualquer grafia', () => {
    expect(phonesMatch('11987654321', FONE_CONTA)).toBe(true);
    expect(phonesMatch('(11) 98765-4321', FONE_CONTA)).toBe(true);
    expect(phonesMatch('5511987654321', FONE_CONTA)).toBe(true);
    expect(phonesMatch('11987654322', FONE_CONTA)).toBe(false);
    expect(phonesMatch('1133334444', FONE_CONTA)).toBe(false);
    expect(phonesMatch('', FONE_CONTA)).toBe(false);
    expect(phonesMatch('11987654321', null)).toBe(false);
  });

  it('pointsForOrder: floor por real sobre subtotal - desconto, nunca a taxa', () => {
    expect(pointsForOrder(12_990, 0, 1)).toBe(129);
    expect(pointsForOrder(12_990, 2_000, 1)).toBe(109);
    expect(pointsForOrder(12_990, 0, 3)).toBe(387);
    expect(pointsForOrder(99, 0, 1)).toBe(0);
    expect(pointsForOrder(1_000, 5_000, 1)).toBe(0);
  });

  it('availableAtFor: online vale agora, na porta amadurece em 24 h', () => {
    expect(availableAtFor(PublicOrderPaymentIntent.PIX_ONLINE, AGORA)).toEqual(
      AGORA,
    );
    expect(availableAtFor(PublicOrderPaymentIntent.CARD_ONLINE, AGORA)).toEqual(
      AGORA,
    );
    for (const intent of [
      PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      PublicOrderPaymentIntent.CARD_ON_DELIVERY,
      PublicOrderPaymentIntent.PIX_ON_DELIVERY,
    ]) {
      expect(availableAtFor(intent, AGORA).getTime()).toBe(
        AGORA.getTime() + ON_DELIVERY_MATURATION_MS,
      );
    }
  });

  it('isTerminalSuccess: a MESMA pergunta da tela — ENTREGUE, e nada antes', () => {
    const ticket = ticketRow();
    expect(
      isTerminalSuccess(
        ticket as never,
        { status: OrderStatus.DELIVERED },
        null,
      ),
    ).toBe(true);
    expect(
      isTerminalSuccess(ticket as never, { status: OrderStatus.READY }, null),
    ).toBe(false);
    expect(isTerminalSuccess(ticket as never, null, null)).toBe(false);
    const entrega = ticketRow({ channel: OrderChannel.DELIVERY });
    expect(
      isTerminalSuccess(
        entrega as never,
        { status: OrderStatus.DELIVERED },
        { status: DeliveryStatus.DISPATCHED },
      ),
    ).toBe(false);
    expect(
      isTerminalSuccess(
        entrega as never,
        { status: OrderStatus.READY },
        { status: DeliveryStatus.DELIVERED },
      ),
    ).toBe(true);
    expect(
      isTerminalSuccess(
        ticketRow({ status: PublicOrderTicketStatus.PENDING_REVIEW }) as never,
        null,
        null,
      ),
    ).toBe(false);
  });

  it('niveis: lista ascendente, e o nivel e o ultimo alcancado', () => {
    const levels = parseLevels([
      { name: 'Onda', minPoints: 100 },
      { name: 'Maré', minPoints: 0 },
      { name: 'Tsunami', minPoints: 1000 },
      { lixo: true },
    ] as never);
    expect(levels.map((l) => l.name)).toEqual(['Maré', 'Onda', 'Tsunami']);
    expect(levelFor(levels, 0)).toBe('Maré');
    expect(levelFor(levels, 150)).toBe('Onda');
    expect(levelFor([], 150)).toBeNull();
  });
});

describe('o ganho por pedido (creditTerminalSuccess)', () => {
  const alvo = {
    tenantId: TENANT,
    branchId: BRANCH,
    ticketId: 'tk-1',
    now: AGORA,
  };

  it('NAO credita no ACEITE (pedido ainda em preparo)', async () => {
    const world = buildWorld({
      tickets: [ticketRow()],
      orders: [
        {
          id: 'ord-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.IN_PREPARATION,
        },
      ],
    });
    await expect(service(world).creditTerminalSuccess(alvo)).resolves.toBe(0);
    expect(world.tables.loyaltyLedgerEntry).toHaveLength(0);
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(0);
  });

  it('credita UMA vez no ENTREGUE — a segunda chamada e um no-op pelo indice parcial', async () => {
    const world = buildWorld({
      tickets: [ticketRow()],
      orders: [
        {
          id: 'ord-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
      ],
    });
    const svc = service(world);
    await expect(svc.creditTerminalSuccess(alvo)).resolves.toBe(129);
    await expect(svc.creditTerminalSuccess(alvo)).resolves.toBe(0);
    expect(world.tables.loyaltyLedgerEntry).toHaveLength(1);
    expect(world.tables.loyaltyLedgerEntry[0]).toMatchObject({
      kind: LOYALTY_KIND.EARN_ORDER,
      deltaPoints: 129,
      ticketId: 'tk-1',
      accountId: CONTA,
      branchId: BRANCH,
    });
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(129);
  });

  it('pago NA PORTA amadurece em 24 h; pago ONLINE vale agora', async () => {
    const world = buildWorld({
      tickets: [
        ticketRow(),
        ticketRow({
          id: 'tk-2',
          orderId: 'ord-2',
          paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        }),
      ],
      orders: [
        {
          id: 'ord-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
        {
          id: 'ord-2',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
      ],
    });
    const svc = service(world);
    await svc.creditTerminalSuccess(alvo);
    await svc.creditTerminalSuccess({ ...alvo, ticketId: 'tk-2' });
    const [porta, online] = world.tables.loyaltyLedgerEntry;
    expect((porta.availableAt as Date).getTime()).toBe(
      AGORA.getTime() + ON_DELIVERY_MATURATION_MS,
    );
    expect((online.availableAt as Date).getTime()).toBe(AGORA.getTime());
    // O saldo TOTAL soma os dois; o DISPONIVEL so o online.
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(258);
    await expect(
      svc.summaryFor({ tenantId: TENANT, accountId: CONTA, now: AGORA }),
    ).resolves.toEqual({
      points: 129,
      level: 'Onda',
      nextReward: null,
    });
  });

  it('telefone do pedido diferente do da conta: nada (a regra que mata o telefone inventado)', async () => {
    const world = buildWorld({
      tickets: [ticketRow({ customerPhone: '11900000000' })],
      orders: [
        {
          id: 'ord-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
      ],
    });
    await expect(service(world).creditTerminalSuccess(alvo)).resolves.toBe(0);
    expect(world.tables.loyaltyLedgerEntry).toHaveLength(0);
  });

  it('teto do dia: o excedente e cortado, e um ganho seguinte no mesmo dia rende 0', async () => {
    const world = buildWorld({
      program: programRow({ maxPointsPerDay: 100 }),
      tickets: [ticketRow(), ticketRow({ id: 'tk-2', orderId: 'ord-2' })],
      orders: [
        {
          id: 'ord-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
        {
          id: 'ord-2',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
      ],
    });
    const svc = service(world);
    await expect(svc.creditTerminalSuccess(alvo)).resolves.toBe(100);
    await expect(
      svc.creditTerminalSuccess({ ...alvo, ticketId: 'tk-2' }),
    ).resolves.toBe(0);
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(100);
  });

  it('programa desligado, ticket sem conta ou conta anonimizada: nada', async () => {
    const desligado = buildWorld({
      program: programRow({ enabled: false }),
      tickets: [ticketRow()],
      orders: [
        {
          id: 'ord-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
      ],
    });
    await expect(service(desligado).creditTerminalSuccess(alvo)).resolves.toBe(
      0,
    );

    const semConta = buildWorld({
      tickets: [ticketRow({ storeCustomerAccountId: null })],
      orders: [
        {
          id: 'ord-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
      ],
    });
    await expect(service(semConta).creditTerminalSuccess(alvo)).resolves.toBe(
      0,
    );

    const apagada = buildWorld({
      accounts: [
        accountRow({ erasedAt: AGORA, phoneE164: '#0123456789abcde' }),
      ],
      tickets: [ticketRow()],
      orders: [
        {
          id: 'ord-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
      ],
    });
    await expect(service(apagada).creditTerminalSuccess(alvo)).resolves.toBe(0);
  });

  it('a varredura credita o que chegou ao ENTREGUE e ignora o que nao chegou — e e idempotente', async () => {
    const world = buildWorld({
      tickets: [
        ticketRow(),
        ticketRow({
          id: 'tk-2',
          orderId: 'ord-2',
          channel: OrderChannel.DELIVERY,
        }),
        ticketRow({ id: 'tk-3', orderId: 'ord-3' }),
      ],
      orders: [
        {
          id: 'ord-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.DELIVERED,
        },
        {
          id: 'ord-2',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.READY,
        },
        {
          id: 'ord-3',
          tenantId: TENANT,
          branchId: BRANCH,
          status: OrderStatus.READY,
        },
      ],
      deliveries: [
        {
          orderId: 'ord-2',
          tenantId: TENANT,
          branchId: BRANCH,
          status: DeliveryStatus.DELIVERED,
        },
      ],
    });
    const svc = service(world);
    const primeira = await svc.sweepEarn(AGORA);
    expect(primeira).toEqual({ branches: 1, earned: 2, failed: 0 });
    const segunda = await svc.sweepEarn(AGORA);
    expect(segunda).toEqual({ branches: 1, earned: 0, failed: 0 });
    expect(
      world.tables.loyaltyLedgerEntry.map((e) => e.ticketId).sort(),
    ).toEqual(['tk-1', 'tk-2']);
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(258);
  });
});

describe('o bonus da avaliacao (creditReviewBonus)', () => {
  const bonus = {
    tenantId: TENANT,
    branchId: BRANCH,
    ticketId: 'tk-1',
    reviewId: 'rev-1',
    accountId: CONTA,
    customerPhone: '11987654321',
    now: AGORA,
  };

  it('+ratingBonusPoints no proprio pedido, uma vez, valendo agora', async () => {
    const world = buildWorld({});
    const svc = service(world);
    await expect(svc.creditReviewBonus(bonus)).resolves.toBe(20);
    await expect(svc.creditReviewBonus(bonus)).resolves.toBe(0);
    expect(world.tables.loyaltyLedgerEntry).toHaveLength(1);
    expect(world.tables.loyaltyLedgerEntry[0]).toMatchObject({
      kind: LOYALTY_KIND.EARN_REVIEW,
      deltaPoints: 20,
      reviewId: 'rev-1',
      ticketId: 'tk-1',
      availableAt: AGORA,
    });
  });

  it('sem conta, telefone diferente ou bonus zero: nada', async () => {
    await expect(
      service(buildWorld({})).creditReviewBonus({ ...bonus, accountId: null }),
    ).resolves.toBe(0);
    await expect(
      service(buildWorld({})).creditReviewBonus({
        ...bonus,
        customerPhone: '11900000000',
      }),
    ).resolves.toBe(0);
    await expect(
      service(
        buildWorld({ program: programRow({ ratingBonusPoints: 0 }) }),
      ).creditReviewBonus(bonus),
    ).resolves.toBe(0);
  });
});

describe('o resgate (redeem)', () => {
  const store = { tenantId: TENANT, branchId: BRANCH };
  const seed = () =>
    buildWorld({
      accounts: [accountRow({ pointsBalance: 300 })],
      rewards: [
        {
          id: 'rw-1',
          tenantId: TENANT,
          name: 'Refrigerante 2L',
          emoji: null,
          imageUrl: null,
          costPoints: 300,
          productId: 'prod-1',
          active: true,
          sortOrder: 0,
        },
      ],
      products: [
        {
          id: 'prod-1',
          tenantId: TENANT,
          branchId: BRANCH,
          priceCents: 1_290,
          isActive: true,
          isAvailable: true,
        },
      ],
    });

  it('produz UM cupom FIXED de uso unico preso a conta e debita o saldo', async () => {
    const world = seed();
    const resultado = await service(world).redeem(
      store,
      { accountId: CONTA },
      'rw-1',
      AGORA,
    );
    expect(resultado).toMatchObject({ costPoints: 300, remainingPoints: 0 });
    expect(resultado.couponCode).toMatch(/^CLUBE-[A-Z2-9]{8}$/);
    expect(world.tables.coupon).toHaveLength(1);
    expect(world.tables.coupon[0]).toMatchObject({
      tenantId: TENANT,
      branchId: BRANCH,
      type: 'FIXED',
      amountOffCents: 1_290,
      minSubtotalCents: 0,
      rewardProductId: 'prod-1',
      maxRedemptions: 1,
      maxRedemptionsPerPhone: 1,
      storeCustomerAccountId: CONTA,
      isPublic: false,
      active: true,
    });
    expect(world.tables.loyaltyLedgerEntry[0]).toMatchObject({
      kind: LOYALTY_KIND.REDEEM,
      deltaPoints: -300,
      rewardId: 'rw-1',
      couponId: world.tables.coupon[0].id,
    });
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(0);
  });

  it('na loja de uma marca separada, a COPIA do produto vale pelo original da recompensa', async () => {
    // A recompensa aponta para o original (da filial); o cardapio daquela loja
    // traz a copia, com `sourceProductId`. Catalogo e resgate aceitam a copia,
    // e o cupom continua apontando para o original: a cotacao tambem aceita.
    const world = seed();
    world.tables.loyaltyReward[0].productId = 'prod-orig';
    world.tables.product[0].sourceProductId = 'prod-orig';
    const svc = service(world);
    const catalog = await svc.catalogFor(store, CONTA, AGORA);
    expect(catalog?.rewards[0]).toMatchObject({ id: 'rw-1', available: true });
    const resultado = await svc.redeem(
      store,
      { accountId: CONTA },
      'rw-1',
      AGORA,
    );
    expect(resultado).toMatchObject({ costPoints: 300, remainingPoints: 0 });
    // O cupom nasce apontando para a COPIA: e ela que o carrinho daquela loja
    // traz, e a cotacao encontra o brinde pelo caminho de sempre.
    expect(world.tables.coupon[0]).toMatchObject({
      amountOffCents: 1_290,
      rewardProductId: 'prod-1',
    });
  });

  it('PUBLIC_COUPON desligado recusa antes do debito e mantem o catalogo sem resgates acionaveis', async () => {
    const world = seed();
    const svc = new LoyaltyService(world.prisma, config(true, false));
    const catalog = await svc.catalogFor(store, CONTA, AGORA);
    expect(catalog?.rewards[0]).toMatchObject({
      available: true,
      canRedeem: false,
    });
    await expect(
      svc.redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
    ).rejects.toMatchObject({ response: { code: 'LOYALTY_REDEEM_DISABLED' } });
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(300);
    expect((world.prisma.$transaction as jest.Mock).mock.calls).toHaveLength(0);
  });

  it.each(['required-option', 'hidden-category', 'paused-builder'])(
    'nao debita produto recusado pelo catalogo canonico: %s',
    async (reason) => {
      const world = seed();
      if (reason === 'hidden-category')
        world.tables.product[0].categoryId = 'hidden-category';
      else {
        world.tables.productModifierGroup.push({
          tenantId: TENANT,
          branchId: BRANCH,
          productId: 'prod-1',
          modifierGroupId: 'group-1',
          sortOrder: 0,
        });
        world.tables.modifierGroup.push({
          id: 'group-1',
          tenantId: TENANT,
          branchId: BRANCH,
          name: 'Escolha',
          description: null,
          sortOrder: 0,
          isRequired: true,
          minSelected: 1,
          maxSelected: reason === 'paused-builder' ? 2 : 1,
          isActive: reason !== 'paused-builder',
          builderRole: reason === 'paused-builder' ? 'HALVES' : 'STANDARD',
          pricingMode:
            reason === 'paused-builder' ? 'MAX_OF_SELECTED' : 'ADDITIVE',
        });
        if (reason === 'paused-builder')
          world.tables.product[0].builderKind = 'HALF_AND_HALF';
        world.tables.modifier.push({
          id: 'option-1',
          tenantId: TENANT,
          branchId: BRANCH,
          modifierGroupId: 'group-1',
          name: 'Pausado',
          priceCents: 0,
          isActive: false,
          sortOrder: 0,
        });
      }
      const svc = service(world);
      const catalog = await svc.catalogFor(store, CONTA, AGORA);
      expect(catalog?.rewards.some((reward) => reward.canRedeem)).toBe(false);
      await expect(
        svc.redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
      ).rejects.toMatchObject({
        response: { code: 'LOYALTY_REWARD_UNAVAILABLE' },
      });
      expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(300);
      expect(world.tables.coupon).toHaveLength(0);
    },
  );

  it('recompensa removida ou programa desligado devolve recusa definitiva reconhecivel sem debito', async () => {
    for (const hideProgram of [false, true]) {
      const world = seed();
      if (hideProgram) world.tables.loyaltyProgram[0].enabled = false;
      else world.tables.loyaltyReward[0].active = false;
      await expect(
        service(world).redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
      ).rejects.toMatchObject({
        status: 404,
        response: { code: 'LOYALTY_REWARD_UNAVAILABLE' },
      });
      expect((world.prisma.$transaction as jest.Mock).mock.calls).toHaveLength(
        0,
      );
    }
  });

  it('dois resgates SIMULTANEOS com saldo para um: UM cupom, UM debito, o outro 409', async () => {
    const world = seed();
    const svc = service(world);
    const resultados = await Promise.allSettled([
      svc.redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
      svc.redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
    ]);
    const ok = resultados.filter((r) => r.status === 'fulfilled');
    const falhou = resultados.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(falhou).toHaveLength(1);
    const recusa: unknown = falhou[0].reason;
    expect(recusa).toBeInstanceOf(ConflictException);
    expect((recusa as ConflictException).getResponse()).toMatchObject({
      code: 'LOYALTY_INSUFFICIENT_POINTS',
    });
    expect(world.tables.coupon).toHaveLength(1);
    expect(world.tables.loyaltyLedgerEntry).toHaveLength(1);
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(0);
  });

  it.each([
    { branchId: 'other-branch' },
    { isAvailable: false },
    { priceCents: 0 },
  ])('does not debit for an unavailable branch product: %s', async (change) => {
    const world = seed();
    Object.assign(world.tables.product[0], change);
    await expect(
      service(world).redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
    ).rejects.toMatchObject({
      response: { code: 'LOYALTY_REWARD_UNAVAILABLE' },
    });
    expect(world.tables.coupon).toHaveLength(0);
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(300);
  });

  it('catalog preserves owned product coupons after reward changes and excludes other accounts and branches', async () => {
    const world = seed();
    const svc = service(world);
    const redeemed = await svc.redeem(
      store,
      { accountId: CONTA },
      'rw-1',
      AGORA,
    );
    world.tables.coupon[0].redeemedCount = 0;
    const ownCoupon = { ...world.tables.coupon[0] };
    world.tables.coupon.push(
      {
        ...ownCoupon,
        code: 'OTHER-ACCOUNT',
        storeCustomerAccountId: 'acc-other',
      },
      { ...ownCoupon, code: 'OTHER-BRANCH', branchId: 'branch-other' },
      { ...ownCoupon, code: 'USED', redeemedCount: 1 },
      { ...ownCoupon, code: 'EXPIRED', endsAt: new Date(AGORA.getTime() - 1) },
    );
    world.tables.loyaltyReward[0].productId = 'changed-product';
    const catalog = await svc.catalogFor(store, CONTA, AGORA);
    expect(catalog?.points).toBe(0);
    expect(catalog?.rewards).toEqual([]);
    expect(catalog?.coupons).toEqual([
      expect.objectContaining({
        code: redeemed.couponCode,
        productId: 'prod-1',
        amountOffCents: 1290,
      }),
    ]);
  });

  it('pontos IMATUROS nao pagam resgate: saldo 300 com 200 em carencia recusa custo 300', async () => {
    const world = seed();
    world.tables.loyaltyLedgerEntry.push({
      id: 'e-imaturo',
      tenantId: TENANT,
      branchId: BRANCH,
      accountId: CONTA,
      kind: LOYALTY_KIND.EARN_ORDER,
      deltaPoints: 200,
      availableAt: new Date(AGORA.getTime() + 3_600_000),
      ticketId: 'tk-x',
      createdAt: AGORA,
    });
    await expect(
      service(world).redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
    ).rejects.toMatchObject({
      response: { code: 'LOYALTY_INSUFFICIENT_POINTS' },
    });
    expect(world.tables.coupon).toHaveLength(0);
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(300);
  });

  it('programa e cupons desligados nao escondem recibos emitidos da conta; nenhum novo resgate e permitido', async () => {
    const world = seed();
    const redeemed = await service(world).redeem(
      store,
      { accountId: CONTA },
      'rw-1',
      AGORA,
    );
    world.tables.coupon[0].redeemedCount = 0;
    world.tables.loyaltyProgram[0].enabled = false;
    const svc = new LoyaltyService(world.prisma, config(true, false));
    const catalog = await svc.catalogFor(store, CONTA, AGORA);
    expect(catalog).toMatchObject({
      enabled: false,
      rewards: [],
      points: 0,
      coupons: [{ code: redeemed.couponCode, productId: 'prod-1' }],
    });
    await expect(
      svc.redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
    ).rejects.toMatchObject({ response: { code: 'LOYALTY_REDEEM_DISABLED' } });
    expect(await svc.catalogFor(store, 'other-account', AGORA)).toBeNull();
    expect(world.tables.coupon).toHaveLength(1);
  });

  it('recompensa inativa ou produto inativo: sem cupom e sem debito', async () => {
    const inativa = seed();
    inativa.tables.loyaltyReward[0].active = false;
    await expect(
      service(inativa).redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
    ).rejects.toMatchObject({
      status: 404,
    });
    const produtoFora = seed();
    produtoFora.tables.product[0].isActive = false;
    await expect(
      service(produtoFora).redeem(store, { accountId: CONTA }, 'rw-1', AGORA),
    ).rejects.toMatchObject({
      response: { code: 'LOYALTY_REWARD_UNAVAILABLE' },
    });
    expect(produtoFora.tables.storeCustomerAccount[0].pointsBalance).toBe(300);
  });
});

describe('a reversao pelo estorno (sweepReverse)', () => {
  it('estorno REFUNDED de ticket com EARN_ORDER: REVERSE ate o saldo, uma vez', async () => {
    const world = buildWorld({
      accounts: [accountRow({ pointsBalance: 100 })],
      refunds: [
        {
          id: 'ri-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: 'SUCCEEDED',
          outcome: 'REFUNDED',
          publicOrderTicketId: 'tk-1',
          completedAt: new Date(AGORA.getTime() - 60_000),
        },
      ],
    });
    // A conta ganhou 129 e ja gastou 29: so 100 restam para devolver.
    world.tables.loyaltyLedgerEntry.push({
      id: 'e-1',
      tenantId: TENANT,
      branchId: BRANCH,
      accountId: CONTA,
      kind: LOYALTY_KIND.EARN_ORDER,
      deltaPoints: 129,
      availableAt: AGORA,
      ticketId: 'tk-1',
      createdAt: AGORA,
    });
    const svc = service(world);
    await expect(svc.sweepReverse(AGORA)).resolves.toEqual({
      branches: 1,
      reversed: 1,
      failed: 0,
    });
    await expect(svc.sweepReverse(AGORA)).resolves.toEqual({
      branches: 1,
      reversed: 0,
      failed: 0,
    });
    const reverso = world.tables.loyaltyLedgerEntry.find(
      (e) => e.kind === LOYALTY_KIND.REVERSE,
    );
    expect(reverso).toMatchObject({
      deltaPoints: -100,
      ticketId: 'tk-1',
      accountId: CONTA,
    });
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(0);
  });

  it('estorno NAO_CAPTURED ou ticket sem ganho: nada a reverter', async () => {
    const world = buildWorld({
      refunds: [
        {
          id: 'ri-1',
          tenantId: TENANT,
          branchId: BRANCH,
          status: 'SUCCEEDED',
          outcome: 'NOT_CAPTURED',
          publicOrderTicketId: 'tk-1',
          completedAt: AGORA,
        },
        {
          id: 'ri-2',
          tenantId: TENANT,
          branchId: BRANCH,
          status: 'SUCCEEDED',
          outcome: 'REFUNDED',
          publicOrderTicketId: 'tk-9',
          completedAt: AGORA,
        },
      ],
    });
    await expect(service(world).sweepReverse(AGORA)).resolves.toEqual({
      branches: 1,
      reversed: 0,
      failed: 0,
    });
    expect(world.tables.loyaltyLedgerEntry).toHaveLength(0);
  });
});

describe('a expiracao por inatividade (sweepExpire)', () => {
  it('conta com saldo e sem ganho no periodo perde tudo num EXPIRE; conta ativa fica', async () => {
    const antiga = new Date(AGORA);
    antiga.setUTCMonth(antiga.getUTCMonth() - 13);
    const world = buildWorld({
      accounts: [
        accountRow({ id: 'acc-parada', pointsBalance: 80 }),
        accountRow({
          id: 'acc-ativa',
          pointsBalance: 50,
          phoneE164: '+5511900000001',
        }),
        accountRow({
          id: 'acc-zero',
          pointsBalance: 0,
          phoneE164: '+5511900000002',
        }),
      ],
    });
    world.tables.loyaltyLedgerEntry.push(
      {
        id: 'e-a',
        tenantId: TENANT,
        branchId: BRANCH,
        accountId: 'acc-parada',
        kind: LOYALTY_KIND.EARN_ORDER,
        deltaPoints: 80,
        availableAt: antiga,
        ticketId: 'tk-a',
        createdAt: antiga,
      },
      {
        id: 'e-b',
        tenantId: TENANT,
        branchId: BRANCH,
        accountId: 'acc-ativa',
        kind: LOYALTY_KIND.EARN_ORDER,
        deltaPoints: 50,
        availableAt: AGORA,
        ticketId: 'tk-b',
        createdAt: new Date(AGORA.getTime() - 86_400_000),
      },
    );
    const svc = service(world);
    await expect(svc.sweepExpire(AGORA)).resolves.toEqual({
      tenants: 1,
      expired: 1,
      failed: 0,
    });
    const parada = world.tables.storeCustomerAccount.find(
      (a) => a.id === 'acc-parada',
    )!;
    const ativa = world.tables.storeCustomerAccount.find(
      (a) => a.id === 'acc-ativa',
    )!;
    expect(parada.pointsBalance).toBe(0);
    expect(ativa.pointsBalance).toBe(50);
    const expire = world.tables.loyaltyLedgerEntry.find(
      (e) => e.kind === LOYALTY_KIND.EXPIRE,
    );
    expect(expire).toMatchObject({ accountId: 'acc-parada', deltaPoints: -80 });
    // EXPIRE e da conta inteira: sem filial (branchOptional).
    expect(expire!.branchId ?? null).toBeNull();
    // Segunda passada: nada mais a expirar.
    await expect(svc.sweepExpire(AGORA)).resolves.toEqual({
      tenants: 1,
      expired: 0,
      failed: 0,
    });
  });

  it('pointsExpireMonths = 0: nunca expira', async () => {
    const world = buildWorld({
      program: programRow({ pointsExpireMonths: 0 }),
      accounts: [accountRow({ pointsBalance: 80 })],
    });
    await expect(service(world).sweepExpire(AGORA)).resolves.toEqual({
      tenants: 0,
      expired: 0,
      failed: 0,
    });
    expect(world.tables.storeCustomerAccount[0].pointsBalance).toBe(80);
  });
});

describe('o lado do dono', () => {
  const user = {
    sub: 'user-1',
    tenantId: TENANT,
    branchId: BRANCH,
    email: 'dono@loja.tld',
  } as never;

  it('ligar o clube exige PUBLIC_CUSTOMER_LOGIN resolvido', async () => {
    const world = buildWorld({ program: null });
    const svc = new LoyaltyService(world.prisma, config(false));
    await expect(
      svc.updateProgram(user, { enabled: true }),
    ).rejects.toMatchObject({
      response: { code: 'LOYALTY_REQUIRES_CUSTOMER_LOGIN' },
    });
    // Salvar DESLIGADO continua permitido — e cria o programa.
    const view = await svc.updateProgram(user, {
      enabled: false,
      name: 'Clube Maré',
      pointsPerReal: 2,
    });
    expect(view).toMatchObject({
      enabled: false,
      name: 'Clube Maré',
      pointsPerReal: 2,
      customerLoginResolved: false,
    });
    expect(world.tables.loyaltyProgram).toHaveLength(1);
  });

  it('niveis precisam ser crescentes e ate 5', async () => {
    const world = buildWorld({});
    const svc = service(world);
    await expect(
      svc.updateProgram(user, {
        levels: [
          { name: 'A', minPoints: 0 },
          { name: 'B', minPoints: 0 },
        ],
      }),
    ).rejects.toMatchObject({ status: 400 });
    const view = await svc.updateProgram(user, {
      levels: [
        { name: 'B', minPoints: 100 },
        { name: 'A', minPoints: 0 },
      ],
    });
    expect(view.levels).toEqual([
      { name: 'A', minPoints: 0 },
      { name: 'B', minPoints: 100 },
    ]);
  });

  it('recompensa exige produto ativo da rede; CRUD audita', async () => {
    const audit = {
      create: jest.fn<
        Promise<undefined>,
        Parameters<AuditLogService['create']>
      >(() => Promise.resolve(undefined)),
    };
    const world = buildWorld({
      products: [
        {
          id: 'prod-1',
          tenantId: TENANT,
          branchId: BRANCH,
          priceCents: 1_290,
          isActive: true,
        },
      ],
    });
    const svc = new LoyaltyService(world.prisma, config(), audit as never);
    await expect(
      svc.createReward(user, {
        name: 'X',
        costPoints: 10,
        productId: 'prod-inexistente',
      }),
    ).rejects.toMatchObject({ status: 400 });
    const criada = await svc.createReward(user, {
      name: 'Refri',
      costPoints: 300,
      productId: 'prod-1',
      emoji: '🥤',
    });
    expect(criada).toMatchObject({
      name: 'Refri',
      costPoints: 300,
      active: true,
      emoji: '🥤',
    });
    const editada = await svc.updateReward(user, criada.id, { active: false });
    expect(editada.active).toBe(false);
    await expect(svc.deleteReward(user, criada.id)).resolves.toEqual({
      deleted: true,
    });
    expect(audit.create.mock.calls.map(([entry]) => entry.action)).toEqual([
      'loyalty.reward_created',
      'loyalty.reward_updated',
      'loyalty.reward_deleted',
    ]);
    expect(world.tables.loyaltyReward).toHaveLength(0);
  });
});
