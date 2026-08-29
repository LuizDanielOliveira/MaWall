import { Prisma } from '@prisma/client';
import {
  ORDER_ITEM_RELEASE_REFERENCE,
  preparationStartedItemIds,
  releaseOrderItemsWithin,
} from './release-order-items';

/**
 * Devolucao ao estoque do pedido cancelado pelo parceiro.
 *
 * O que esta suite prende:
 *  1. a devolucao e o INVERSO do movimento congelado (quantidade e custo do
 *     `SALE_CONSUMPTION`), como `ADJUSTMENT` com referencia ao item — nunca
 *     a receita viva;
 *  2. IDEMPOTENTE: a segunda chamada encontra o ajuste e nao soma de novo;
 *  3. pedido em preparo NAO devolve (desperdicio, nao estoque), e a recusa
 *     le os carimbos de tempo — que sobrevivem ao item virar CANCELLED;
 *  4. `stockConsumedAt` NAO e apagado: a baixa aconteceu, a devolucao e
 *     outro fato no razao.
 */

type Args = Record<string, unknown>;

type ItemRow = {
  id: string;
  orderId: string;
  tenantId: string;
  branchId: string;
  status: string;
  stockConsumedAt: Date | null;
  startedAt: Date | null;
  readyAt: Date | null;
  deliveredAt: Date | null;
};

type MovementRow = {
  id: string;
  tenantId: string;
  branchId: string;
  ingredientId: string;
  type: string;
  quantity: Prisma.Decimal;
  unitCostCents: number | null;
  totalCostCents: number | null;
  reason: string | null;
  referenceType: string | null;
  referenceId: string | null;
};

const SCOPE = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  orderId: 'order-1',
};

function item(overrides: Partial<ItemRow> = {}): ItemRow {
  return {
    id: 'item-1',
    orderId: 'order-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    status: 'CANCELLED',
    stockConsumedAt: new Date('2026-08-22T12:00:00.000Z'),
    startedAt: null,
    readyAt: null,
    deliveredAt: null,
    ...overrides,
  };
}

function consumption(
  orderItemId: string,
  ingredientId: string,
  quantity: number,
): MovementRow {
  return {
    id: `mv-${orderItemId}-${ingredientId}`,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    ingredientId,
    type: 'SALE_CONSUMPTION',
    quantity: new Prisma.Decimal(-quantity),
    unitCostCents: 250,
    totalCostCents: Math.round(250 * quantity),
    reason: 'Consumo de Prato',
    referenceType: 'ORDER_ITEM',
    referenceId: orderItemId,
  };
}

/** Um banco minusculo em memoria: o que importa e o filtro e a chave unica. */
function harness(input: {
  items: ItemRow[];
  movements: MovementRow[];
  tickets?: Array<{
    status: string;
    readyAt: Date | null;
    deliveredAt: Date | null;
    items: Array<{ orderItemId: string }>;
  }>;
  stock?: Record<string, number>;
}) {
  const movements = [...input.movements];
  const stock: Record<string, number> = { ...(input.stock ?? {}) };
  const matchesOr = (row: Record<string, unknown>, or: Args[]) =>
    or.some((clause) =>
      Object.entries(clause).every(([key, expected]) => {
        const value = row[key];
        if (expected && typeof expected === 'object' && 'in' in expected) {
          return (expected as { in: unknown[] }).in.includes(value);
        }
        if (expected && typeof expected === 'object' && 'not' in expected) {
          return value !== expected.not;
        }
        return value === expected;
      }),
    );
  const tx = {
    orderItem: {
      findMany: jest.fn((args: { where: Args }) => {
        const where = args.where;
        return Promise.resolve(
          input.items.filter((row) => {
            if (row.tenantId !== where.tenantId) return false;
            if (row.branchId !== where.branchId) return false;
            if (row.orderId !== where.orderId) return false;
            if (
              where.id &&
              !(where.id as { in: string[] }).in.includes(row.id)
            ) {
              return false;
            }
            if (where.stockConsumedAt && row.stockConsumedAt === null) {
              return false;
            }
            if (where.OR && !matchesOr(row, where.OR as Args[])) return false;
            return true;
          }),
        );
      }),
    },
    kitchenTicket: {
      findMany: jest.fn((args: { where: Args }) =>
        Promise.resolve(
          (input.tickets ?? []).filter((ticket) =>
            matchesOr(ticket, args.where.OR as Args[]),
          ),
        ),
      ),
    },
    stockMovement: {
      findMany: jest.fn((args: { where: Args }) =>
        Promise.resolve(
          movements.filter(
            (row) =>
              row.tenantId === args.where.tenantId &&
              row.type === args.where.type &&
              row.referenceType === args.where.referenceType &&
              row.referenceId === args.where.referenceId,
          ),
        ),
      ),
      findFirst: jest.fn((args: { where: Args }) =>
        Promise.resolve(
          movements.find(
            (row) =>
              row.tenantId === args.where.tenantId &&
              row.ingredientId === args.where.ingredientId &&
              row.type === args.where.type &&
              row.referenceType === args.where.referenceType &&
              row.referenceId === args.where.referenceId,
          ) ?? null,
        ),
      ),
      create: jest.fn((args: { data: Omit<MovementRow, 'id'> }) => {
        const row = { ...args.data, id: `mv-${movements.length + 1}` };
        movements.push(row);
        return Promise.resolve({ id: row.id });
      }),
    },
    ingredient: {
      updateMany: jest.fn((args: { where: Args; data: Args }) => {
        const id = args.where.id as string;
        if (!(id in stock)) return Promise.resolve({ count: 0 });
        const increment = (
          args.data.currentStock as { increment: Prisma.Decimal }
        ).increment;
        stock[id] += Number(increment);
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  return { tx, movements, stock };
}

describe('releaseOrderItemsWithin', () => {
  it('devolve o inverso de cada SALE_CONSUMPTION congelado, como ADJUSTMENT referenciando o item', async () => {
    const h = harness({
      items: [item()],
      movements: [
        consumption('item-1', 'ing-farinha', 0.5),
        consumption('item-1', 'ing-queijo', 0.2),
      ],
      stock: { 'ing-farinha': 10, 'ing-queijo': 3 },
    });

    const outcome = await releaseOrderItemsWithin(
      h.tx as never,
      SCOPE,
      ['item-1'],
      'Devolucao: cancelado pelo parceiro',
    );

    expect(outcome.outcome).toBe('RELEASED');
    if (outcome.outcome !== 'RELEASED') return;
    expect(outcome.lines).toHaveLength(2);
    expect(outcome.alreadyReleased).toEqual([]);
    // Saldo de volta ao que era antes da baixa.
    expect(h.stock).toEqual({ 'ing-farinha': 10.5, 'ing-queijo': 3.2 });
    const releases = h.movements.filter(
      (row) => row.referenceType === ORDER_ITEM_RELEASE_REFERENCE,
    );
    expect(releases).toHaveLength(2);
    for (const release of releases) {
      expect(release.type).toBe('ADJUSTMENT');
      expect(release.referenceId).toBe('item-1');
      expect(Number(release.quantity)).toBeGreaterThan(0);
      // Custo CONGELADO da baixa, nao a media de agora.
      expect(release.unitCostCents).toBe(250);
      expect(release.reason).toMatch(/cancelado pelo parceiro/);
      expect(release.tenantId).toBe('tenant-1');
    }
    // Toda escrita no ingrediente carrega tenant e filial.
    for (const call of h.tx.ingredient.updateMany.mock.calls) {
      expect(call[0].where).toMatchObject({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      });
    }
  });

  it('e idempotente: a segunda chamada nao devolve de novo', async () => {
    const h = harness({
      items: [item()],
      movements: [consumption('item-1', 'ing-farinha', 0.5)],
      stock: { 'ing-farinha': 10 },
    });

    const first = await releaseOrderItemsWithin(
      h.tx as never,
      SCOPE,
      ['item-1'],
      'x',
    );
    const second = await releaseOrderItemsWithin(
      h.tx as never,
      SCOPE,
      ['item-1', 'item-1'],
      'x',
    );

    expect(first.outcome).toBe('RELEASED');
    expect(second).toEqual({
      outcome: 'RELEASED',
      lines: [],
      alreadyReleased: ['item-1'],
    });
    expect(h.stock['ing-farinha']).toBe(10.5);
    expect(
      h.movements.filter(
        (row) => row.referenceType === ORDER_ITEM_RELEASE_REFERENCE,
      ),
    ).toHaveLength(1);
  });

  it('pedido em preparo NAO devolve — e o carimbo vale mesmo com o item ja CANCELLED', async () => {
    const h = harness({
      items: [
        item({ id: 'item-1' }),
        // Cancelado DEPOIS de ter ido para a chapa: o status ja nao diz, o
        // `startedAt` diz.
        item({
          id: 'item-2',
          status: 'CANCELLED',
          startedAt: new Date('2026-08-22T12:05:00.000Z'),
        }),
      ],
      movements: [
        consumption('item-1', 'ing-farinha', 0.5),
        consumption('item-2', 'ing-farinha', 0.5),
      ],
      stock: { 'ing-farinha': 10 },
    });

    const outcome = await releaseOrderItemsWithin(
      h.tx as never,
      SCOPE,
      ['item-1', 'item-2'],
      'x',
    );

    expect(outcome).toEqual({
      outcome: 'PREPARATION_STARTED',
      startedItemIds: ['item-2'],
    });
    expect(h.stock['ing-farinha']).toBe(10);
    expect(h.tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it('comanda READY/DELIVERED tambem trava; comanda IN_PREPARATION sozinha nao (e o estado de nascimento)', async () => {
    const started = await preparationStartedItemIds(
      harness({
        items: [item()],
        movements: [],
        tickets: [
          {
            status: 'IN_PREPARATION',
            readyAt: null,
            deliveredAt: null,
            items: [{ orderItemId: 'item-1' }],
          },
        ],
      }).tx as never,
      SCOPE,
    );
    expect(started).toEqual([]);

    const ready = await preparationStartedItemIds(
      harness({
        items: [item()],
        movements: [],
        tickets: [
          {
            status: 'CANCELLED',
            readyAt: new Date('2026-08-22T12:10:00.000Z'),
            deliveredAt: null,
            items: [{ orderItemId: 'item-1' }],
          },
        ],
      }).tx as never,
      SCOPE,
    );
    expect(ready).toEqual(['item-1']);
  });

  it('item sem baixa registrada nao tem o que devolver', async () => {
    const h = harness({
      items: [item({ stockConsumedAt: null })],
      movements: [],
    });
    await expect(
      releaseOrderItemsWithin(h.tx as never, SCOPE, ['item-1'], 'x'),
    ).resolves.toEqual({ outcome: 'NOTHING_TO_RELEASE' });
    await expect(
      releaseOrderItemsWithin(h.tx as never, SCOPE, [], 'x'),
    ).resolves.toEqual({ outcome: 'NOTHING_TO_RELEASE' });
  });
});
