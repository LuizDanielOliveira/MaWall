import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  compareIngredientLockOrder,
  consumeIfAvailable,
} from './consume-if-available';

describe('consumeIfAvailable', () => {
  const scope = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    ingredientId: 'ingredient-1',
    ingredientName: 'Carne',
  };

  function txWith(overrides: Record<string, jest.Mock>) {
    return {
      ingredient: {
        update: jest.fn(),
        updateMany: jest.fn(),
        findFirstOrThrow: jest.fn(),
        ...overrides,
      },
    };
  }

  it('sem piso cruza o zero, mas nunca o tenant', async () => {
    const row = { id: 'ingredient-1', currentStock: new Prisma.Decimal(-1) };
    const tx = txWith({
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: jest.fn().mockResolvedValue(row),
    });

    await expect(
      consumeIfAvailable(tx as never, {
        ...scope,
        quantity: new Prisma.Decimal(2),
        enforceFloor: false,
      }),
    ).resolves.toBe(row);

    // A filial que escolheu allowNegativeStock continua podendo cruzar o zero:
    // nao ha clausula de saldo no WHERE. O que NAO afrouxa e o escopo — um id
    // sozinho nao prova a quem a linha pertence, e este caminho nao pode ser a
    // porta que o caminho com piso fecha.
    expect(tx.ingredient.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'ingredient-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      },
      data: { currentStock: { decrement: new Prisma.Decimal(2) } },
    });
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('sem piso, alvo de outra filial recusa a baixa', async () => {
    const tx = txWith({
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    });

    await expect(
      consumeIfAvailable(tx as never, {
        ...scope,
        quantity: new Prisma.Decimal(2),
        enforceFloor: false,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.ingredient.findFirstOrThrow).not.toHaveBeenCalled();
  });

  it('com piso a condicao viaja DENTRO do UPDATE', async () => {
    const row = { id: 'ingredient-1', currentStock: new Prisma.Decimal(1) };
    const tx = txWith({
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirstOrThrow: jest.fn().mockResolvedValue(row),
    });

    await expect(
      consumeIfAvailable(tx as never, {
        ...scope,
        quantity: new Prisma.Decimal(2),
        enforceFloor: true,
      }),
    ).resolves.toBe(row);

    // Nao ha precheck: a comparacao e uma clausula do proprio UPDATE, avaliada
    // pelo Postgres sobre a versao corrente da linha.
    expect(tx.ingredient.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'ingredient-1',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        currentStock: { gte: new Prisma.Decimal(2) },
      },
      data: { currentStock: { decrement: new Prisma.Decimal(2) } },
    });
    expect(tx.ingredient.update).not.toHaveBeenCalled();
  });

  it('zero linhas afetadas recusa a baixa', async () => {
    const tx = txWith({
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    });

    await expect(
      consumeIfAvailable(tx as never, {
        ...scope,
        quantity: new Prisma.Decimal(2),
        enforceFloor: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Nada foi lido depois da recusa: o chamador aborta a transacao inteira.
    expect(tx.ingredient.findFirstOrThrow).not.toHaveBeenCalled();
  });
});

describe('compareIngredientLockOrder', () => {
  it('e uma ordem total sobre os ids', () => {
    expect(['c', 'a', 'b'].sort(compareIngredientLockOrder)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(compareIngredientLockOrder('a', 'a')).toBe(0);
    expect(compareIngredientLockOrder('a', 'b')).toBe(-1);
    expect(compareIngredientLockOrder('b', 'a')).toBe(1);
  });
});
