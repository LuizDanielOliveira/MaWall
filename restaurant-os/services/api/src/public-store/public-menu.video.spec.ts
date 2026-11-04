import { PublicMenuService } from './public-menu.service';

describe('public menu product video', () => {
  it('projects only the optional URL, preserves the photo and invalidates the etag when video changes', async () => {
    const row = {
      id: 'p1',
      categoryId: null,
      name: 'Prato',
      description: 'Feito na casa',
      priceCents: 1200,
      imageUrl: 'https://cdn.example.com/dish.jpg',
      videoUrl: 'https://cdn.example.com/dish.mp4',
      isAvailable: true,
      preparationTimeMinutes: 10,
    };
    // A segunda consulta de produto pergunta quem esta em praca inativa.
    const productQuery = jest
      .fn()
      .mockImplementation((args: { where: Record<string, unknown> }) =>
        Promise.resolve(args.where.kitchenStation ? [] : [{ ...row }]),
      );
    const prisma = {
      category: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany: productQuery },
      kitchenStation: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 's1', name: 'Cozinha', type: 'KITCHEN', sortOrder: 0 },
          ]),
      },
      productModifierGroup: { findMany: jest.fn().mockResolvedValue([]) },
      modifierGroup: { findMany: jest.fn().mockResolvedValue([]) },
      orderItem: { groupBy: jest.fn().mockResolvedValue([]) },
      // Loja App v5: a janela do selo "novo" vem de BranchSettings.
      branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const service = new PublicMenuService(prisma as never);
    const store = { tenantId: 't1', branchId: 'b1' } as never;
    const first = await service.build(store);
    expect(first.categories[0].items[0]).toEqual(
      expect.objectContaining({
        imageUrl: row.imageUrl,
        videoUrl: row.videoUrl,
      }),
    );
    expect(productQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 't1', branchId: 'b1', isActive: true },
        select: expect.objectContaining({ videoUrl: true }) as unknown,
      }),
    );
    row.videoUrl = 'https://cdn.example.com/dish.webm';
    const second = await service.build(store);
    expect(second.etag).not.toBe(first.etag);
    delete (row as { videoUrl?: string }).videoUrl;
    const legacy = await service.build(store);
    expect(legacy.categories[0].items[0].videoUrl).toBeNull();
    expect(legacy.categories[0].items[0].imageUrl).toBe(row.imageUrl);
  });
});
