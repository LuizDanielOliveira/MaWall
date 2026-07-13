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

  function createService() {
    const auditLogService = { create: jest.fn() };
    const realtimeService = { emitToBranch: jest.fn() };
    const prisma = { $transaction: jest.fn() };
    const settingsService = {
      ensureBranchSettings: jest
        .fn()
        .mockResolvedValue({ allowNegativeStock: true }),
    };
    const service = new StockService(
      prisma as never,
      auditLogService as never,
      realtimeService as never,
      settingsService as never,
    );

    return {
      service,
      prisma,
      auditLogService,
      realtimeService,
      settingsService,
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

    expect(tx.ingredient.update).toHaveBeenCalledWith({
      where: { id: 'ingredient-1' },
      data: { currentStock: new Prisma.Decimal(9.7) },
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
