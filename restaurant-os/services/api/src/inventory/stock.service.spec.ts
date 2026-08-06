import {
  OrderItemStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
} from '@prisma/client';
import { StockService } from './stock.service';

describe('StockService', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService(
    settings: Record<string, unknown> = { allowNegativeStock: true },
  ) {
    const auditLogService = { create: jest.fn() };
    const realtimeService = { emitToBranch: jest.fn() };
    const prisma = { $transaction: jest.fn() };
    const settingsService = {
      ensureBranchSettings: jest.fn().mockResolvedValue(settings),
    };
    const channelAvailability = { propagate: jest.fn() };
    const service = new StockService(
      prisma as never,
      auditLogService as never,
      realtimeService as never,
      settingsService as never,
      channelAvailability as never,
    );

    return {
      service,
      prisma,
      auditLogService,
      realtimeService,
      settingsService,
      channelAvailability,
    };
  }

  it('consumes each recipe ingredient proportionally to the delivered item', async () => {
    const { service } = createService();
    const tx = {
      orderItem: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'item-1',
          status: OrderItemStatus.DELIVERED,
          quantity: 2,
          stockConsumedAt: null,
          product: {
            name: 'Hambúrguer',
            recipe: {
              items: [
                {
                  ingredientId: 'ingredient-1',
                  quantity: new Prisma.Decimal(0.15),
                  ingredient: {
                    id: 'ingredient-1',
                    name: 'Carne',
                    unit: UnitOfMeasure.KG,
                    currentStock: new Prisma.Decimal(10),
                    minimumStock: new Prisma.Decimal(1),
                    averageCostCents: 3_000,
                  },
                },
              ],
            },
          },
        }),
        update: jest.fn(),
      },
      ingredient: {
        // Mesmo sem piso a baixa e escopada por tenant/filial, entao o duplo
        // precisa do par `updateMany` (decide) + `findFirstOrThrow` (le a linha
        // que o UPDATE deixou travada).
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findFirstOrThrow: jest.fn().mockResolvedValue({
          id: 'ingredient-1',
          name: 'Carne',
          unit: UnitOfMeasure.KG,
          currentStock: new Prisma.Decimal(9.7),
          minimumStock: new Prisma.Decimal(1),
          averageCostCents: 3_000,
        }),
        update: jest.fn().mockResolvedValue({
          id: 'ingredient-1',
          name: 'Carne',
          unit: UnitOfMeasure.KG,
          currentStock: new Prisma.Decimal(9.7),
          minimumStock: new Prisma.Decimal(1),
          averageCostCents: 3_000,
        }),
      },
      stockMovement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'movement-1' }),
      },
      operationalAlert: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    const result = await service.consumeOrderItems(tx as never, user as never, [
      'item-1',
    ]);

    // Incremento atomico: o saldo novo e calculado pelo Postgres sobre a linha
    // travada pelo UPDATE, nao por uma constante vinda de leitura que pode ter
    // envelhecido (lost update). Sem piso nao ha clausula de saldo no WHERE —
    // mas o escopo de tenant/filial fica, porque um id sozinho nao prova posse.
    expect(tx.ingredient.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'ingredient-1',
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
      data: { currentStock: { decrement: new Prisma.Decimal(0.3) } },
    });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: StockMovementType.SALE_CONSUMPTION,
        quantity: new Prisma.Decimal(-0.3),
        referenceType: 'ORDER_ITEM',
        referenceId: 'item-1',
      }) as unknown,
    });
    expect(tx.orderItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { stockConsumedAt: expect.any(Date) as unknown },
    });
    expect(result).toEqual([
      expect.objectContaining({
        ingredientId: 'ingredient-1',
        quantity: 0.3,
        currentStock: 9.7,
      }),
    ]);
  });

  /**
   * O PISO. Com blockSaleWithoutStock ligado a baixa e CONDICIONAL: o UPDATE
   * carrega o `currentStock >= consumido` e, se nao afetar linha, a venda e
   * recusada — sem movimento no razao e sem marcar o item como consumido, para
   * que a transacao inteira do chamador role para tras.
   */
  it('recusa a baixa quando o piso do estoque bloqueia a venda', async () => {
    const { service } = createService({
      allowNegativeStock: false,
      blockSaleWithoutStock: true,
    });
    const tx = {
      orderItem: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'item-1',
          status: OrderItemStatus.DELIVERED,
          quantity: 1,
          stockConsumedAt: null,
          product: {
            name: 'Hambúrguer',
            recipe: {
              items: [
                {
                  ingredientId: 'ingredient-1',
                  quantity: new Prisma.Decimal(1),
                  ingredient: {
                    id: 'ingredient-1',
                    name: 'Carne',
                    unit: UnitOfMeasure.KG,
                    // A leitura ainda diz que ha lastro; quem manda e o UPDATE.
                    currentStock: new Prisma.Decimal(1),
                    minimumStock: new Prisma.Decimal(0),
                    averageCostCents: 3_000,
                  },
                },
              ],
            },
          },
        }),
        update: jest.fn(),
      },
      ingredient: {
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        findFirstOrThrow: jest.fn(),
      },
      stockMovement: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
      operationalAlert: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    await expect(
      service.consumeOrderItems(tx as never, user as never, ['item-1']),
    ).rejects.toThrow('Estoque insuficiente');

    expect(tx.ingredient.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'ingredient-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        currentStock: { gte: new Prisma.Decimal(1) },
      },
      data: { currentStock: { decrement: new Prisma.Decimal(1) } },
    });
    expect(tx.ingredient.update).not.toHaveBeenCalled();
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
    expect(tx.orderItem.update).not.toHaveBeenCalled();
  });

  it('does not consume stock again when the order item was already processed', async () => {
    const { service } = createService();
    const tx = {
      orderItem: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'item-1',
          status: OrderItemStatus.DELIVERED,
          quantity: 1,
          stockConsumedAt: new Date(),
          product: { name: 'Produto', recipe: null },
        }),
        update: jest.fn(),
      },
      ingredient: { update: jest.fn() },
      stockMovement: { findFirst: jest.fn(), create: jest.fn() },
      operationalAlert: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    await expect(
      service.consumeOrderItems(tx as never, user as never, ['item-1']),
    ).resolves.toEqual([]);
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
    expect(tx.orderItem.update).not.toHaveBeenCalled();
  });

  it('marks products without a recipe as processed without creating movements', async () => {
    const { service } = createService();
    const tx = {
      orderItem: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'item-1',
          status: OrderItemStatus.DELIVERED,
          quantity: 1,
          stockConsumedAt: null,
          product: { name: 'Serviço', recipe: null },
        }),
        update: jest.fn(),
      },
      ingredient: { update: jest.fn() },
      stockMovement: { findFirst: jest.fn(), create: jest.fn() },
      operationalAlert: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
    };

    await expect(
      service.consumeOrderItems(tx as never, user as never, ['item-1']),
    ).resolves.toEqual([]);
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
    expect(tx.orderItem.update).toHaveBeenCalledWith({
      where: { id: 'item-1' },
      data: { stockConsumedAt: expect.any(Date) as unknown },
    });
  });

  /**
   * O 86 ATRAVESSA A PORTA.
   *
   * A blindagem de estoque ja marcava o produto como indisponivel no cardapio
   * local, e o marketplace seguia vendendo o mesmo prato ate alguem republicar
   * o cardapio a mao: o pedido entrava, a cozinha nao tinha o que produzir e a
   * loja pagava cancelamento.
   */
  describe('propagacao do 86 para os canais', () => {
    function txWithoutStock(affected: Array<{ id: string }>) {
      return {
        orderItem: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'item-1',
            status: OrderItemStatus.DELIVERED,
            quantity: 1,
            stockConsumedAt: null,
            product: {
              name: 'Hambúrguer',
              recipe: {
                items: [
                  {
                    ingredientId: 'ingredient-1',
                    quantity: new Prisma.Decimal(1),
                    ingredient: {
                      id: 'ingredient-1',
                      name: 'Carne',
                      unit: UnitOfMeasure.KG,
                      currentStock: new Prisma.Decimal(1),
                      minimumStock: new Prisma.Decimal(1),
                      averageCostCents: 3_000,
                    },
                  },
                ],
              },
            },
          }),
          update: jest.fn(),
        },
        ingredient: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findFirstOrThrow: jest.fn().mockResolvedValue({
            id: 'ingredient-1',
            name: 'Carne',
            unit: UnitOfMeasure.KG,
            currentStock: new Prisma.Decimal(0),
            minimumStock: new Prisma.Decimal(1),
            averageCostCents: 3_000,
          }),
          update: jest.fn(),
        },
        stockMovement: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({ id: 'movement-1' }),
        },
        operationalAlert: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn(),
          update: jest.fn(),
        },
        product: {
          findMany: jest.fn().mockResolvedValue(affected),
          updateMany: jest.fn().mockResolvedValue({ count: affected.length }),
        },
      };
    }

    it('produto que fica sem lastro sai do ar tambem no canal', async () => {
      const { service, channelAvailability } = createService({
        allowNegativeStock: true,
        autoMarkProductUnavailableWithoutStock: true,
      });
      const tx = txWithoutStock([{ id: 'produto-1' }, { id: 'produto-2' }]);

      await service.consumeOrderItems(tx as never, user as never, ['item-1']);

      expect(channelAvailability.propagate).toHaveBeenCalledTimes(1);
      const [db, scope, productIds, available, context] = channelAvailability
        .propagate.mock.calls[0] as unknown[];
      // Na MESMA transacao da baixa: se a baixa der rollback, a pausa some
      // junto e nunca pausamos no iFood um produto que continuou disponivel.
      expect(db).toBe(tx);
      expect(scope).toEqual({ tenantId: 'tenant-1', branchId: 'branch-1' });
      expect(productIds).toEqual(['produto-1', 'produto-2']);
      expect(available).toBe(false);
      expect(context).toMatchObject({ requestedBy: 'estoque-sem-lastro' });
    });

    it('com a blindagem DESLIGADA nada e propagado', async () => {
      const { service, channelAvailability } = createService({
        allowNegativeStock: true,
        autoMarkProductUnavailableWithoutStock: false,
      });
      const tx = txWithoutStock([{ id: 'produto-1' }]);

      await service.consumeOrderItems(tx as never, user as never, ['item-1']);

      expect(tx.product.updateMany).not.toHaveBeenCalled();
      expect(channelAvailability.propagate).not.toHaveBeenCalled();
    });

    it('nenhum produto afetado nao chama a propagacao', async () => {
      const { service, channelAvailability } = createService({
        allowNegativeStock: true,
        autoMarkProductUnavailableWithoutStock: true,
      });
      const tx = txWithoutStock([]);

      await service.consumeOrderItems(tx as never, user as never, ['item-1']);

      expect(tx.product.updateMany).not.toHaveBeenCalled();
      expect(channelAvailability.propagate).not.toHaveBeenCalled();
    });
  });

  it('updates the weighted average cost on a manual stock entry', async () => {
    const { service, prisma } = createService();
    const ingredient = {
      id: 'ingredient-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      name: 'Carne',
      unit: UnitOfMeasure.KG,
      currentStock: new Prisma.Decimal(10),
      minimumStock: new Prisma.Decimal(1),
      averageCostCents: 1_000,
      isActive: true,
    };
    const updatedIngredient = {
      ...ingredient,
      currentStock: new Prisma.Decimal(20),
      averageCostCents: 1_500,
    };
    const movement = {
      id: 'movement-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      ingredientId: ingredient.id,
      type: StockMovementType.MANUAL_IN,
      quantity: new Prisma.Decimal(10),
      unitCostCents: 2_000,
      totalCostCents: 20_000,
      reason: 'Compra local',
      referenceType: 'MANUAL_ADJUSTMENT',
      referenceId: null,
      createdBy: user.sub,
      createdAt: new Date(),
    };
    const tx = {
      // getIngredient tranca a linha antes de ler (FOR UPDATE).
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ingredient-1' }]),
      ingredient: {
        findFirst: jest.fn().mockResolvedValue(ingredient),
        update: jest.fn().mockResolvedValue(updatedIngredient),
      },
      stockMovement: {
        create: jest.fn().mockResolvedValue(movement),
      },
      operationalAlert: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
        update: jest.fn(),
      },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
    );

    await service.manualIn(user as never, {
      ingredientId: ingredient.id,
      quantity: 10,
      unitCostCents: 2_000,
      reason: 'Compra local',
    });

    expect(tx.ingredient.update).toHaveBeenCalledWith({
      where: { id: ingredient.id },
      data: {
        currentStock: new Prisma.Decimal(20),
        averageCostCents: 1_500,
      },
    });
  });
});
