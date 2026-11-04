import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ValidationPipe } from '@nestjs/common';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import {
  normalizeProductGalleryImageUrls,
  PRODUCT_GALLERY_MAX_IMAGES,
} from './product-gallery';
import { ProductsService } from './products.service';

jest.mock('../fiscal/fiscal-configuration', () => ({
  beginFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
  recordFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
}));

const cases = JSON.parse(
  readFileSync(
    resolve(
      __dirname,
      '../../../../scripts/fixtures/product-gallery-urls.json',
    ),
    'utf8',
  ),
) as { accepted: string[]; rejected: string[] };

describe('product gallery public URL policy', () => {
  it.each(cases.accepted)('accepts a public image URL: %s', (value) => {
    const url = new URL(value.trim());
    url.hostname = url.hostname.replace(/\.$/, '');
    expect(normalizeProductGalleryImageUrls([value])).toEqual([url.toString()]);
  });

  it.each(cases.rejected)('rejects an unsafe image URL: %s', (value) => {
    expect(() => normalizeProductGalleryImageUrls([value])).toThrow();
  });

  it('rejects URL credentials without fetching media', () => {
    const credentialed = new URL(cases.accepted[0]);
    for (const [username, password] of [
      ['viewer', ''],
      ['', 'example-credential'],
      ['viewer', 'example-credential'],
    ]) {
      credentialed.username = username;
      credentialed.password = password;
      expect(() =>
        normalizeProductGalleryImageUrls([credentialed.href]),
      ).toThrow();
    }
  });

  it('enforces array, entry and serialized URL limits', () => {
    for (const value of [
      null,
      '',
      {},
      1,
      [null],
      [1],
      [{}],
      [[]],
      ['   '],
      Array.from(
        { length: 8 },
        (_, index) => `https://cdn.example.com/${index}`,
      ),
      [`https://cdn.example.com/${'a'.repeat(2048)}`],
      [`https://cdn.example.com/${'é'.repeat(1024)}`],
      new Array(2),
    ]) {
      expect(() => normalizeProductGalleryImageUrls(value)).toThrow();
    }
    const seven = Array.from(
      { length: PRODUCT_GALLERY_MAX_IMAGES },
      (_, index) => `https://cdn.example.com/${index}`,
    );
    expect(normalizeProductGalleryImageUrls(seven)).toEqual(seven);
    expect(normalizeProductGalleryImageUrls(undefined)).toEqual([]);
    expect(normalizeProductGalleryImageUrls([])).toEqual([]);
  });

  it('rejects canonical duplicates and preserves meaningful query and image order', () => {
    expect(() =>
      normalizeProductGalleryImageUrls([
        'https://cdn.example.com/dish',
        ' HTTPS://CDN.EXAMPLE.COM.:443/first/../dish ',
      ]),
    ).toThrow();
    const ordered = [
      'https://cdn.example.com/dish?width=1200&signature=abc',
      'https://cdn.example.com/dish?width=300&signature=abc',
    ];
    expect(normalizeProductGalleryImageUrls(ordered)).toEqual(ordered);
    expect(normalizeProductGalleryImageUrls([...ordered].reverse())).toEqual(
      [...ordered].reverse(),
    );
  });

  describe.each([CreateProductDto, UpdateProductDto])(
    '%p validation pipe',
    (metatype) => {
      const pipe = new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      const base = { name: 'Prato', priceCents: 1200 };
      it('retains valid galleries and permits omission and explicit clear', async () => {
        for (const gallery of [
          {},
          { galleryImageUrls: [] },
          { galleryImageUrls: [cases.accepted[1]] },
        ]) {
          const result: unknown = await pipe.transform(
            { ...base, ...gallery },
            { type: 'body', metatype },
          );
          expect(result).toEqual(
            expect.objectContaining({ ...base, ...gallery }),
          );
        }
      });
      it('rejects null, unsafe and duplicate values before the controller', async () => {
        for (const value of [
          null,
          cases.accepted[0],
          [cases.rejected[0]],
          [cases.accepted[0], cases.accepted[0]],
        ]) {
          await expect(
            pipe.transform(
              { ...base, galleryImageUrls: value },
              { type: 'body', metatype },
            ),
          ).rejects.toThrow();
        }
      });
    },
  );
});

describe('product gallery persistence through ProductsService', () => {
  const user = { sub: 'u1', tenantId: 't1', branchId: 'b1' } as never;
  const cover = 'https://cdn.example.com/cover.jpg';
  const video = 'https://cdn.example.com/dish.mp4';
  function harness() {
    let stored: Record<string, unknown> | null = null;
    const product = {
      findFirst: jest.fn(({ where }: { where: { id?: string } }) =>
        Promise.resolve(where.id ? stored : null),
      ),
      findMany: jest.fn(() => Promise.resolve(stored ? [stored] : [])),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        stored = { id: 'p1', recipe: null, ...data };
        return Promise.resolve(stored);
      }),
      updateMany: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        stored = { ...stored, ...data };
        return Promise.resolve({ count: 1 });
      }),
    };
    const realtime = { emitToBranch: jest.fn() };
    const service = new ProductsService(
      {
        product,
        kitchenStation: { findMany: jest.fn().mockResolvedValue([]) },
        $transaction: (
          run: (tx: { product: typeof product }) => Promise<unknown>,
        ) => run({ product }),
      } as never,
      realtime as never,
      {} as never,
    );
    return { service, product, realtime };
  }

  it('creates normalized ordered images, returns them and explicitly selects them in the list', async () => {
    const { service, product } = harness();
    const input = [cases.accepted[2], cases.accepted[0]];
    const expected = [
      'https://cdn.example.com/dish?width=1200&format=webp',
      cases.accepted[0],
    ];
    const created = await service.create(user, {
      name: 'Prato',
      priceCents: 1200,
      imageUrl: cover,
      videoUrl: video,
      galleryImageUrls: input,
    });
    expect(created).toEqual(
      expect.objectContaining({
        galleryImageUrls: expected,
        imageUrl: cover,
        videoUrl: video,
      }),
    );
    expect(product.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          galleryImageUrls: expected,
        }) as unknown,
      }),
    );
    expect(await service.findAll(user)).toEqual([
      expect.objectContaining({ galleryImageUrls: expected }),
    ]);
    expect(product.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 't1', branchId: 'b1' },
        select: expect.objectContaining({ galleryImageUrls: true }) as unknown,
      }),
    );
  });

  it('reorders and clears only the gallery, while an old client patch preserves it', async () => {
    const { service, product } = harness();
    await service.create(user, {
      name: 'Prato',
      priceCents: 1200,
      imageUrl: cover,
      videoUrl: video,
      galleryImageUrls: cases.accepted.slice(0, 2),
    });
    const reversed = cases.accepted.slice(0, 2).reverse();
    expect(
      await service.update(user, 'p1', { galleryImageUrls: reversed }),
    ).toEqual(
      expect.objectContaining({
        galleryImageUrls: reversed,
        imageUrl: cover,
        videoUrl: video,
      }),
    );
    expect(
      await service.update(user, 'p1', { description: 'Nova descrição' }),
    ).toEqual(expect.objectContaining({ galleryImageUrls: reversed }));
    expect(product.updateMany).toHaveBeenLastCalledWith({
      where: expect.objectContaining({
        id: 'p1',
        tenantId: 't1',
        branchId: 'b1',
      }) as unknown,
      data: { description: 'Nova descrição' },
    });
    expect(await service.update(user, 'p1', { galleryImageUrls: [] })).toEqual(
      expect.objectContaining({
        galleryImageUrls: [],
        imageUrl: cover,
        videoUrl: video,
      }),
    );
  });

  it('defaults old create requests to an empty gallery', async () => {
    const { service } = harness();
    expect(
      await service.create(user, {
        name: 'Prato',
        priceCents: 1200,
        imageUrl: cover,
      }),
    ).toEqual(
      expect.objectContaining({
        galleryImageUrls: [],
        imageUrl: cover,
        videoUrl: null,
      }),
    );
  });

  it('rejects malformed direct service calls without writes or events', async () => {
    const { service, product, realtime } = harness();
    for (const value of [
      null,
      [cases.rejected[0]],
      [cases.accepted[0], cases.accepted[0]],
    ]) {
      await expect(
        service.create(user, {
          name: 'Prato',
          priceCents: 1200,
          galleryImageUrls: value,
        } as never),
      ).rejects.toThrow();
    }
    expect(product.create).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
    await service.create(user, { name: 'Prato', priceCents: 1200 });
    realtime.emitToBranch.mockClear();
    for (const value of [
      null,
      [cases.rejected[0]],
      [cases.accepted[0], cases.accepted[0]],
    ]) {
      await expect(
        service.update(user, 'p1', { galleryImageUrls: value } as never),
      ).rejects.toThrow();
    }
    expect(product.updateMany).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
  });
});
