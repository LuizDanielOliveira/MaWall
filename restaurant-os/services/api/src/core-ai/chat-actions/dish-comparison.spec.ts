import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ChatActionService } from './chat-action.service';
import {
  COMPARISON_TTL_MS,
  COMPARISON_WRITE_PERMISSIONS,
  readComparisonVariants,
  signComparison,
  verifyComparison,
  type ComparisonToken,
} from './dish-comparison';

const permissions = [...COMPARISON_WRITE_PERMISSIONS];
const regionalization = {
  locale: 'pt-BR',
  currency: 'BRL',
  timeZone: 'America/Sao_Paulo',
};
const ctx = {
  tenantId: 'tenant',
  branchId: 'branch',
  subjectId: 'user',
  conversationId: 'conversation',
  permissions,
  regionalization,
};
const user = {
  tenantId: ctx.tenantId,
  branchId: ctx.branchId,
  sub: ctx.subjectId,
  email: 'test@example.invalid',
};
const variant = (name = 'Arroz especial', quantity = 100, priceReais = 20) => ({
  name,
  priceReais,
  category: 'Pratos',
  station: 'Cozinha',
  ingredients: [{ name: 'Arroz', quantity, unit: 'g' }],
});

function harness() {
  const rows = [
    {
      id: 'rice',
      name: 'Arroz',
      unit: 'KG',
      averageCostCents: 2000,
      currentStock: 10,
      isActive: true,
    },
  ];
  const prisma = {
    product: { findMany: jest.fn().mockResolvedValue([]) },
    category: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'cat', name: 'Pratos', isActive: true }]),
    },
    kitchenStation: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'station', name: 'Cozinha' }]),
    },
    ingredient: {
      findMany: jest
        .fn()
        .mockImplementation(() =>
          Promise.resolve(rows.map((row) => ({ ...row }))),
        ),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
        blockSaleWithoutStock: true,
      }),
    },
    aiChatConversation: {
      findFirst: jest.fn().mockResolvedValue({
        id: ctx.conversationId,
        requiredPermissions: permissions,
      }),
    },
    aiChatAction: {
      create: jest
        .fn()
        .mockImplementation(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ id: 'draft', status: 'PROPOSED', ...data }),
        ),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (callback: (tx: typeof prisma) => unknown) => callback(prisma),
  );
  const config = {
    get: (key: string) =>
      ({
        JWT_ACCESS_SECRET: 'test-secret',
        AI_MODE: 'confirm',
        AI_PROVIDER: 'anthropic',
      })[key],
  };
  const writes = {
    create: jest.fn(),
    update: jest.fn(),
    updateBranchSettings: jest.fn(),
  };
  const service = new ChatActionService(
    prisma as never,
    config as never,
    writes as never,
    writes as never,
    writes as never,
    writes as never,
    writes as never,
    writes as never,
  );
  const compare = () =>
    service.compareDishes(ctx, {
      variantes: [
        variant(),
        variant('Arroz maior', 150, 25),
        variant('Arroz promocional', 100, 15),
      ],
    });
  return { rows, prisma, service, writes, compare };
}

describe('EVO40 comparison: deterministic shared snapshot and separate confirmation', () => {
  it('calculates three variants from one read, never creates business data or a draft, and hides token from provider', async () => {
    const h = harness();
    const result = await h.compare();
    expect(result.card).toMatchObject({
      id: expect.stringMatching(/^preview:/) as unknown,
      status: 'PREVIEW',
      actionKey: 'menu.compare_dishes',
    });
    expect(
      result.card.comparacao?.variantes.map((item) => [
        item.custoInsumosCents,
        item.contribuicaoParcialCents,
        item.cmvPercent,
        item.porcoes,
      ]),
    ).toEqual([
      [200, 1800, 10, 100],
      [300, 2200, 12, 66],
      [200, 1300, 13.33, 100],
    ]);
    expect(h.prisma.ingredient.findMany).toHaveBeenCalledTimes(1);
    expect(h.prisma.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ isolationLevel: 'RepeatableRead' }),
    );
    expect(h.prisma.aiChatAction.create).not.toHaveBeenCalled();
    expect(h.writes.create).not.toHaveBeenCalled();
    expect(JSON.stringify(result.output)).not.toContain(
      result.card.comparacao!.snapshotToken,
    );
    expect(result.card.avisos[0]).toContain('não é lucro líquido');
  });
  it('selecting only creates a normal draft associated with the original conversation', async () => {
    const h = harness();
    const { card } = await h.compare();
    const prepared = await h.service.selectDishComparison(
      user,
      permissions,
      card.comparacao!.snapshotToken,
      1,
    );
    expect(prepared).toMatchObject({ id: 'draft', status: 'PROPOSED' });
    expect(h.prisma.aiChatAction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        conversationId: ctx.conversationId,
        payload: expect.objectContaining({
          priceCents: 2500,
          recipe: [
            { ingredientId: 'rice', newIngredientIndex: null, quantity: 0.15 },
          ],
        }) as unknown,
      }) as unknown,
    });
    expect(h.writes.create).not.toHaveBeenCalled();
  });
  it.each(['averageCostCents', 'currentStock'] as const)(
    'rejects changed %s before selection and confirmation',
    async (field) => {
      const h = harness();
      const { card } = await h.compare();
      await h.service.selectDishComparison(
        user,
        permissions,
        card.comparacao!.snapshotToken,
        0,
      );
      const data = (
        h.prisma.aiChatAction.create.mock.calls as unknown as Array<
          [{ data: Record<string, unknown> }]
        >
      )[0][0].data;
      h.prisma.aiChatAction.findFirst.mockResolvedValue({
        id: 'draft',
        status: 'PROPOSED',
        ...data,
      });
      h.rows[0][field] += 1;
      await expect(
        h.service.selectDishComparison(
          user,
          permissions,
          card.comparacao!.snapshotToken,
          0,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        h.service.confirm(user, permissions, 'draft'),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(h.prisma.aiChatAction.updateMany).not.toHaveBeenCalled();
    },
  );
  it('does not call incomplete cost zero or contribution profit, and refuses selection', async () => {
    const h = harness();
    h.rows[0].averageCostCents = 0;
    const { card } = await h.compare();
    expect(card.comparacao!.variantes[0]).toMatchObject({
      status: 'faltam_dados',
      custoInsumosCents: null,
      contribuicaoParcialCents: null,
      cmvPercent: null,
    });
    await expect(
      h.service.selectDishComparison(
        user,
        permissions,
        card.comparacao!.snapshotToken,
        0,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(h.prisma.aiChatAction.create).not.toHaveBeenCalled();
  });
  it('surfaces incompatible units rather than inventing conversion', async () => {
    const h = harness();
    const a = variant();
    a.ingredients[0].unit = 'l';
    const { card } = await h.service.compareDishes(ctx, {
      variantes: [a, variant('Outra')],
    });
    expect(card.comparacao!.variantes[0]).toMatchObject({
      status: 'faltam_dados',
      custoInsumosCents: null,
    });
    expect(card.comparacao!.variantes[0].dadosFaltantes.join(' ')).toMatch(
      /informe a quantidade em kg/,
    );
  });
  it.each(['tenantId', 'branchId', 'sub'] as const)(
    'rejects a token used by another %s',
    async (field) => {
      const h = harness();
      const { card } = await h.compare();
      await expect(
        h.service.selectDishComparison(
          { ...user, [field]: 'other' },
          permissions,
          card.comparacao!.snapshotToken,
          0,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );
  it('rejects revoked permission and an altered permission set', async () => {
    const h = harness();
    const { card } = await h.compare();
    await expect(
      h.service.selectDishComparison(
        user,
        permissions.filter((p) => p !== 'inventory.manage'),
        card.comparacao!.snapshotToken,
        0,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.selectDishComparison(
        user,
        [...permissions, 'settings.manage'],
        card.comparacao!.snapshotToken,
        0,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
  it('does not disclose an already executed comparison draft after read permission is revoked', async () => {
    const h = harness();
    h.prisma.aiChatAction.findFirst.mockResolvedValue({
      status: 'EXECUTED',
      actionKey: 'menu.create_dish',
      payload: { recipe: [{}], comparisonSource: {} },
    });
    await expect(
      h.service.confirm(
        user,
        permissions.filter((permission) => permission !== 'inventory.view'),
        'draft',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.prisma.aiChatAction.updateMany).not.toHaveBeenCalled();
  });
  it('does not silently approve a truncated catalog', async () => {
    const h = harness();
    h.prisma.product.findMany.mockResolvedValue(
      Array.from({ length: 2001 }, (_, i) => ({
        id: String(i),
        name: String(i),
      })),
    );
    await expect(h.compare()).rejects.toThrow('Nenhum snapshot parcial');
  });
});

describe('bounded signed comparison receipt', () => {
  const value = {
    version: 1,
    expiresAt: Date.now() + COMPARISON_TTL_MS,
    variantes: [variant(), variant('B')],
  } as unknown as ComparisonToken;
  it('rejects modification, expiry, different signing key and oversized token', () => {
    const token = signComparison(value, 'secret');
    expect(verifyComparison(token, 'secret')).toMatchObject({ version: 1 });
    expect(() => verifyComparison(`x${token.slice(1)}`, 'secret')).toThrow(
      ConflictException,
    );
    expect(() => verifyComparison(token, 'other')).toThrow(ConflictException);
    expect(() => verifyComparison(token, 'secret', value.expiresAt)).toThrow(
      ConflictException,
    );
    expect(() => verifyComparison('a'.repeat(40000), 'secret')).toThrow(
      ConflictException,
    );
  });
  it.each([
    { variantes: [] },
    { variantes: [variant()] },
    { variantes: [variant(), variant(), variant(), variant()] },
  ])('rejects unsupported variant count %#', ({ variantes }) => {
    expect(() => readComparisonVariants({ variantes })).toThrow();
  });
  it('bounds bytes and lines before database/provider work', () => {
    expect(() =>
      readComparisonVariants({
        variantes: [variant('a'.repeat(21000)), variant()],
      }),
    ).toThrow();
    expect(() =>
      readComparisonVariants({
        variantes: [
          {
            ...variant(),
            ingredients: Array(41).fill(variant().ingredients[0]),
          },
          variant(),
        ],
      }),
    ).toThrow();
  });
});
