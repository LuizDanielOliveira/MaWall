import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeProductVideoUrl } from './product-video';
import { ProductsService } from './products.service';

jest.mock('../fiscal/fiscal-configuration', () => ({
  beginFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
  recordFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
}));

const cases = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../../../scripts/fixtures/product-video-urls.json'),
    'utf8',
  ),
) as {
  accepted: string[];
  rejected: string[];
};

describe('product video public URL policy', () => {
  it.each(cases.accepted)('accepts a direct video URL: %s', (url) => {
    expect(normalizeProductVideoUrl(url)).toBe(new URL(url.trim()).toString());
  });
  it.each(cases.rejected)('rejects an unsafe or unsupported URL: %s', (url) => {
    expect(() => normalizeProductVideoUrl(url)).toThrow();
  });
  it('rejects username, password and combined URL credentials', () => {
    for (const [username, password] of [
      ['viewer', ''],
      ['', 'example-credential'],
      ['viewer', 'example-credential'],
    ]) {
      const credentialed = new URL(cases.accepted[0]);
      credentialed.username = username;
      credentialed.password = password;
      expect(() => normalizeProductVideoUrl(credentialed.href)).toThrow();
    }
  });
  it.each([null, undefined, '', '   '])(
    'supports an absent video: %s',
    (url) => {
      expect(normalizeProductVideoUrl(url)).toBeNull();
    },
  );
  it('rejects oversized and nonstring values', () => {
    for (const value of [
      3,
      {},
      [],
      `https://cdn.example.com/${'a'.repeat(2048)}.mp4`,
      `https://cdn.example.com/${'é'.repeat(1024)}.mp4`,
    ]) {
      expect(() => normalizeProductVideoUrl(value)).toThrow();
    }
  });
});

describe('product video persistence', () => {
  const user = { sub: 'u1', tenantId: 't1', branchId: 'b1' };
  function harness() {
    const product = {
      // O nome e conferido por `findMany` (lojas que se cruzam).
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue({
        id: 'p1',
        name: 'Prato',
        sku: null,
        priceCents: 1000,
        videoUrl: cases.accepted[0],
      }),
      create: jest.fn().mockResolvedValue({ id: 'p1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    };
    const service = new ProductsService(
      {
        product,
        $transaction: (
          run: (tx: { product: typeof product }) => Promise<unknown>,
        ) => run({ product }),
      } as never,
      { emitToBranch: jest.fn() } as never,
      {} as never,
    );
    jest.spyOn(service, 'findOne').mockResolvedValue({ id: 'p1' } as never);
    return { service, product };
  }
  it('stores a normalized URL on creation and leaves an absent video null', async () => {
    const { service, product } = harness();
    product.findFirst.mockResolvedValue(null);
    await service.create(user as never, {
      name: 'Prato',
      priceCents: 1000,
      videoUrl: cases.accepted[2],
    });
    expect(product.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          videoUrl: 'https://cdn.example.com/dish.MP4?version=2',
        }) as unknown,
      }),
    );
    await service.create(user as never, { name: 'Prato', priceCents: 1000 });
    expect(product.create).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ videoUrl: null }) as unknown,
      }),
    );
  });
  it('replaces and removes video while an omitted patch preserves it', async () => {
    const { service, product } = harness();
    await service.update(user as never, 'p1', { videoUrl: cases.accepted[1] });
    expect(product.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({
        id: 'p1',
        tenantId: 't1',
        branchId: 'b1',
      }) as unknown,
      data: { videoUrl: cases.accepted[1] },
    });
    await service.update(user as never, 'p1', { videoUrl: null });
    expect(product.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({
        id: 'p1',
        tenantId: 't1',
        branchId: 'b1',
      }) as unknown,
      data: { videoUrl: null },
    });
    await service.update(user as never, 'p1', { description: 'Atualizada' });
    expect(product.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({
        id: 'p1',
        tenantId: 't1',
        branchId: 'b1',
      }) as unknown,
      data: { description: 'Atualizada' },
    });
  });
  it('never persists an unsupported video', async () => {
    const { service, product } = harness();
    await expect(
      service.update(user as never, 'p1', { videoUrl: cases.rejected[0] }),
    ).rejects.toThrow();
    expect(product.updateMany).not.toHaveBeenCalled();
    product.findFirst.mockResolvedValue(null);
    await expect(
      service.create(user as never, {
        name: 'Prato',
        priceCents: 1000,
        videoUrl: cases.rejected[0],
      }),
    ).rejects.toThrow();
    expect(product.create).not.toHaveBeenCalled();
  });
});
