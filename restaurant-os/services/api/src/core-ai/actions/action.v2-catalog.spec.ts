import { ActionService } from './action.service';

/**
 * A2 — catálogo v2: materialização a partir de evidências não-mesa
 * (deadline/menu/stock), snapshot com precondições e dedupe por alvo.
 */

function buildHarness(overrides: {
  deadline?: unknown;
  ticketItem?: unknown;
  matrix?: unknown;
  forecast?: unknown;
  ingredient?: unknown;
  alive?: Array<{ actionKey: string; actionData: unknown }>;
}) {
  const created: Array<Record<string, unknown>> = [];
  type RecommendationCreateArgs = { data: Record<string, unknown> };
  const tx = {
    aiRecommendation: {
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      create: jest.fn(
        ({ data }: RecommendationCreateArgs): Promise<{ id: string }> => {
          created.push(data);
          return Promise.resolve({ id: `rec-${created.length}` });
        },
      ),
    },
  };
  const prisma = {
    aiRecommendation: {
      findMany: jest.fn().mockResolvedValue(overrides.alive ?? []),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    operationalDeadline: {
      findFirst: jest.fn().mockResolvedValue(overrides.deadline ?? null),
    },
    kitchenTicketItem: {
      findFirst: jest.fn().mockResolvedValue(overrides.ticketItem ?? null),
    },
    product: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          overrides.matrix
            ? { updatedAt: new Date('2026-07-18T10:00:00Z') }
            : null,
        ),
    },
    ingredient: {
      findFirst: jest.fn().mockResolvedValue(overrides.ingredient ?? null),
    },
    restaurantTable: { findFirst: jest.fn().mockResolvedValue(null) },
    tableSession: { findFirst: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(
      (fn: (transaction: typeof tx) => unknown): Promise<unknown> =>
        Promise.resolve(fn(tx)),
    ),
  };
  const usage = {
    reserveWithin: jest.fn().mockResolvedValue({ status: 'RESERVED' }),
    finalizeWithin: jest.fn().mockResolvedValue({ expired: false }),
    releaseWithin: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const menuIntel = {
    currentMatrix: jest.fn().mockResolvedValue(overrides.matrix ?? null),
  };
  const demand = {
    currentForecast: jest.fn().mockResolvedValue(overrides.forecast ?? null),
  };
  const exposure = { markExposed: jest.fn().mockResolvedValue(undefined) };

  const service = new ActionService(
    prisma as never,
    { create: jest.fn() } as never,
    { findAuthUserById: jest.fn() } as never,
    {} as never,
    {} as never,
    usage as never,
    { prioritizeTicket: jest.fn() } as never,
    { updateAvailability: jest.fn() } as never,
    { createPurchaseOrder: jest.fn() } as never,
    menuIntel as never,
    demand as never,
    undefined,
    exposure as never,
  );

  return { service, created, prisma, tx, exposure };
}

const NOW = new Date('2026-07-18T12:00:00Z');

describe('A2 — materialização do catálogo v2', () => {
  it('peekPending e leitura pura e omite recomendacoes vencidas', async () => {
    const { service, prisma, exposure } = buildHarness({ alive: [] });

    await service.peekPending('t1', 'b1', NOW);

    expect(prisma.aiRecommendation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 't1',
          branchId: 'b1',
          status: 'PENDING',
          expiresAt: { gt: NOW },
        }),
      }),
    );
    expect(prisma.aiRecommendation.updateMany).not.toHaveBeenCalled();
    expect(exposure.markExposed).not.toHaveBeenCalled();
  });

  it('job expira recomendacoes vencidas sob o mesmo fence', async () => {
    const { service, tx, exposure } = buildHarness({ alive: [] });
    const execution = {
      signal: new AbortController().signal,
      assertOwnedWithin: jest.fn().mockResolvedValue(undefined),
    };

    await service.expireDueRecommendations(NOW, execution as never);

    expect(execution.assertOwnedWithin).toHaveBeenCalledTimes(1);
    expect(tx.aiRecommendation.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: { not: '' },
        status: 'PENDING',
        expiresAt: { lte: NOW },
      },
      data: { status: 'EXPIRED' },
    });
    expect(exposure.markExposed).not.toHaveBeenCalled();
  });

  it('deadline estourado vira "priorizar preparo" com snapshot do ticket', async () => {
    const { service, created } = buildHarness({
      deadline: { streamId: 'oi-1' },
      ticketItem: {
        kitchenTicket: {
          id: 'tk-1',
          status: 'OPEN',
          updatedAt: new Date('2026-07-18T11:55:00Z'),
          kitchenStation: { type: 'KITCHEN' },
        },
      },
    });

    await service.materializeFromBriefing(
      't1',
      'b1',
      'dec-1',
      [],
      [
        {
          ref: 'deadline:d1',
          kind: 'deadline_breach',
          summary: 'Prazo estourado',
        },
      ],
      NOW,
    );

    expect(created).toHaveLength(1);
    expect(created[0].actionKey).toBe('kitchen.prioritize_ticket');
    const data = created[0].actionData as Record<string, unknown>;
    expect(data.deadlineId).toBe('d1');
    expect(data.ticketId).toBe('tk-1');
    expect(data.ticketScope).toBe('kitchen');
    expect(data.expectedTicketStatus).toBe('OPEN');
  });

  it('estação BAR gera escopo bar', async () => {
    const { service, created } = buildHarness({
      deadline: { streamId: 'oi-2' },
      ticketItem: {
        kitchenTicket: {
          id: 'tk-2',
          status: 'IN_PREPARATION',
          updatedAt: new Date('2026-07-18T11:50:00Z'),
          kitchenStation: { type: 'BAR' },
        },
      },
    });

    await service.materializeFromBriefing(
      't1',
      'b1',
      'dec-2',
      [],
      [{ ref: 'deadline:d2', kind: 'deadline_breach', summary: 'Prazo' }],
      NOW,
    );

    expect(created).toHaveLength(1);
    expect((created[0].actionData as Record<string, unknown>).ticketScope).toBe(
      'bar',
    );
  });

  it('menu: só "dog" vira pausa — plowhorse não gera recomendação', async () => {
    const plowhorse = buildHarness({
      matrix: {
        items: [{ productId: 'p1', classification: 'plowhorse' }],
      },
    });
    await plowhorse.service.materializeFromBriefing(
      't1',
      'b1',
      'dec-3',
      [],
      [{ ref: 'menu:p1', kind: 'menu', summary: 'Popular, margem baixa' }],
      NOW,
    );
    expect(plowhorse.created).toHaveLength(0);

    const dog = buildHarness({
      matrix: { items: [{ productId: 'p1', classification: 'dog' }] },
    });
    await dog.service.materializeFromBriefing(
      't1',
      'b1',
      'dec-3',
      [],
      [{ ref: 'menu:p1', kind: 'menu', summary: 'Pouca saída' }],
      NOW,
    );
    expect(dog.created).toHaveLength(1);
    expect(dog.created[0].actionKey).toBe('menu.pause_item');
    const data = dog.created[0].actionData as Record<string, unknown>;
    expect(data.productId).toBe('p1');
    expect(data.expectedAvailable).toBe(true);
  });

  it('stock em risco com sugestão vira rascunho de compra com qty/custo da previsão', async () => {
    const { service, created } = buildHarness({
      forecast: {
        items: [
          {
            ingredientId: 'i1',
            risk: 'watch',
            suggestQty: 7.5,
            averageCostCents: 312,
          },
        ],
      },
      ingredient: { id: 'i1' },
    });

    await service.materializeFromBriefing(
      't1',
      'b1',
      'dec-4',
      [],
      [{ ref: 'stock:i1', kind: 'stock', summary: 'Risco de ruptura' }],
      NOW,
    );

    expect(created).toHaveLength(1);
    expect(created[0].actionKey).toBe('inventory.create_purchase_draft');
    const data = created[0].actionData as Record<string, unknown>;
    expect(data.ingredientId).toBe('i1');
    expect(data.quantity).toBe(7.5);
    expect(data.unitCostCents).toBe(312);
  });

  it('stock com risco ok não gera compra', async () => {
    const { service, created } = buildHarness({
      forecast: {
        items: [
          {
            ingredientId: 'i1',
            risk: 'ok',
            suggestQty: 3,
            averageCostCents: 100,
          },
        ],
      },
      ingredient: { id: 'i1' },
    });
    await service.materializeFromBriefing(
      't1',
      'b1',
      'dec-5',
      [],
      [{ ref: 'stock:i1', kind: 'stock', summary: 'ok' }],
      NOW,
    );
    expect(created).toHaveLength(0);
  });

  it('dedupe por alvo: recomendação viva com actionData v2 bloqueia duplicata', async () => {
    const { service, created } = buildHarness({
      forecast: {
        items: [
          {
            ingredientId: 'i1',
            risk: 'rupture',
            suggestQty: 4,
            averageCostCents: 200,
          },
        ],
      },
      ingredient: { id: 'i1' },
      alive: [
        {
          actionKey: 'inventory.create_purchase_draft',
          actionData: {
            actionKey: 'inventory.create_purchase_draft',
            ref: 'stock:i1',
            decisionId: 'dec-old',
            ingredientId: 'i1',
            quantity: 4,
            unitCostCents: 200,
          },
        },
      ],
    });

    await service.materializeFromBriefing(
      't1',
      'b1',
      'dec-6',
      [],
      [{ ref: 'stock:i1', kind: 'stock', summary: 'Risco' }],
      NOW,
    );
    expect(created).toHaveLength(0);
  });
});
