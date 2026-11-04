import { PublicMenuService } from './public-menu.service';

describe('public menu gallery projection and cache', () => {
  it('includes an ordered gallery, changes the etag on replace/reorder/clear and keeps old media', async () => {
    const row = {
      id: 'p1',
      categoryId: null,
      name: 'Prato',
      description: 'Feito na casa',
      priceCents: 1200,
      imageUrl: 'https://cdn.example.com/cover.jpg',
      videoUrl: 'https://cdn.example.com/dish.mp4',
      galleryImageUrls: [
        'https://cdn.example.com/front',
        'https://cdn.example.com/side',
      ],
      isAvailable: true,
      preparationTimeMinutes: 10,
      privateField: 'must-not-be-public',
    };
    // A segunda consulta de produto pergunta quem esta em praca inativa.
    const findMany = jest.fn((args: { where: Record<string, unknown> }) =>
      Promise.resolve(args.where.kitchenStation ? [] : [{ ...row }]),
    );
    const service = new PublicMenuService({
      category: { findMany: jest.fn().mockResolvedValue([]) },
      product: { findMany },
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
    } as never);
    const store = { tenantId: 't1', branchId: 'b1' } as never;
    const first = await service.build(store);
    expect(first.categories[0].items[0]).toEqual(
      expect.objectContaining({
        galleryImageUrls: row.galleryImageUrls,
        imageUrl: row.imageUrl,
        videoUrl: row.videoUrl,
      }),
    );
    expect(first.categories[0].items[0]).not.toHaveProperty('privateField');
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 't1', branchId: 'b1', isActive: true },
        select: expect.objectContaining({ galleryImageUrls: true }) as unknown,
      }),
    );
    expect((await service.build(store)).etag).toBe(first.etag);
    row.galleryImageUrls = [...row.galleryImageUrls].reverse();
    const reordered = await service.build(store);
    expect(reordered.etag).not.toBe(first.etag);
    expect(reordered.categories[0].items[0].galleryImageUrls).toEqual(
      row.galleryImageUrls,
    );
    row.galleryImageUrls = ['https://cdn.example.com/new?format=auto'];
    const replaced = await service.build(store);
    expect(replaced.etag).not.toBe(reordered.etag);
    row.galleryImageUrls = [];
    const cleared = await service.build(store);
    expect(cleared.etag).not.toBe(replaced.etag);
    expect(cleared.categories[0].items[0].galleryImageUrls).toEqual([]);
    delete (row as { galleryImageUrls?: string[] }).galleryImageUrls;
    const legacy = await service.build(store);
    expect(legacy.etag).toBe(cleared.etag);
    expect(legacy.categories[0].items[0]).toEqual(
      expect.objectContaining({
        galleryImageUrls: [],
        imageUrl: row.imageUrl,
        videoUrl: row.videoUrl,
      }),
    );
  });
});
