import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { StorefrontBannersService } from './storefront-banners.service';
import { StorefrontStoriesService } from './storefront-stories.service';
import {
  STOREFRONT_IMAGE_ORIGIN_REJECTED,
  STOREFRONT_IMAGE_STORAGE_UNAVAILABLE,
} from './storefront-image-url';

/**
 * OS DESTAQUES DA VITRINE — as regras do cadastro, sem banco.
 *
 * Cada caso prende uma recusa LEGIVEL que, sem ele, chegaria ao dono como um
 * CHECK em ingles: teto por filial, imagem OU gradiente+emoji, destino
 * existindo NESTA filial, emoji de verdade, origem da imagem (S-12) e a ordem
 * como conjunto exato.
 */

const DONO: JwtPayload = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

function montar(
  input: {
    banners?: number;
    mediaBase?: string;
    product?: { id: string } | null;
    category?: { id: string } | null;
    coupon?: { code: string } | null;
  } = {},
) {
  const criados: Array<Record<string, unknown>> = [];
  const trilhas: Array<Record<string, unknown>> = [];
  const prisma = {
    storefrontBanner: {
      count: jest.fn().mockResolvedValue(input.banners ?? 0),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([{ id: 'b1' }, { id: 'b2' }]),
      create: jest
        .fn()
        .mockImplementation((args: { data: Record<string, unknown> }) => {
          criados.push(args.data);
          return Promise.resolve({
            id: 'novo',
            ...args.data,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    storefrontStory: {
      count: jest.fn().mockResolvedValue(0),
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest
        .fn()
        .mockImplementation((args: { data: Record<string, unknown> }) => {
          criados.push(args.data);
          return Promise.resolve({
            id: 'novo',
            ...args.data,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }),
    },
    product: { findFirst: jest.fn().mockResolvedValue(input.product ?? null) },
    category: {
      findFirst: jest.fn().mockResolvedValue(input.category ?? null),
    },
    coupon: { findFirst: jest.fn().mockResolvedValue(input.coupon ?? null) },
    $transaction: jest
      .fn()
      .mockImplementation((ops: unknown[]) => Promise.all(ops)),
  };
  const audit = {
    create: jest.fn((row: Record<string, unknown>) => {
      trilhas.push(row);
      return Promise.resolve(undefined);
    }),
  } as unknown as AuditLogService;
  const config = {
    get: (key: string) =>
      key === 'MEDIA_PUBLIC_BASE_URL' ? input.mediaBase : undefined,
  } as unknown as ConfigService;
  return {
    prisma,
    criados,
    trilhas,
    banners: new StorefrontBannersService(prisma as never, audit, config),
    stories: new StorefrontStoriesService(prisma as never, audit, config),
  };
}

async function codigoDaRecusa(acao: () => Promise<unknown>) {
  try {
    await acao();
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const body = (error as BadRequestException).getResponse();
    return typeof body === 'string'
      ? body
      : ((body as { code?: string; message?: string }).code ??
          (body as { message?: string }).message ??
          '');
  }
  throw new Error('esperava recusa');
}

describe('StorefrontBannersService', () => {
  it('cria com gradiente + emoji, destino NONE, no fim da fila, e audita', async () => {
    const h = montar();
    const banner = await h.banners.create(DONO, {
      title: '  Combo da casa ',
      gradientKey: 'ember',
      emoji: '🍕',
    });
    expect(banner).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      title: 'Combo da casa',
      gradientKey: 'ember',
      emoji: '🍕',
      targetKind: 'NONE',
      targetRef: null,
      active: true,
      sortOrder: 0,
      imageUrl: null,
      focalX: null,
    });
    expect(h.trilhas[0]).toMatchObject({
      action: 'storefront.banner_created',
      entity: 'StorefrontBanner',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
  });

  it('recusa o setimo banner', async () => {
    const h = montar({ banners: 6 });
    expect(
      await codigoDaRecusa(() =>
        h.banners.create(DONO, {
          title: 'x',
          gradientKey: 'ember',
          emoji: '🍕',
        }),
      ),
    ).toMatch(/ate 6 banners/);
  });

  it('exige imagem OU gradiente+emoji, e um emoji de verdade', async () => {
    const h = montar();
    expect(
      await codigoDaRecusa(() => h.banners.create(DONO, { title: 'x' })),
    ).toMatch(/imagem ou um gradiente/);
    expect(
      await codigoDaRecusa(() =>
        h.banners.create(DONO, {
          title: 'x',
          gradientKey: 'ember',
          emoji: 'abc',
        }),
      ),
    ).toMatch(/nao e um emoji/);
    expect(
      await codigoDaRecusa(() =>
        h.banners.create(DONO, {
          title: 'x',
          gradientKey: 'ember',
          emoji: '‮🍕',
        }),
      ),
    ).toMatch(/direcao/);
  });

  it('a imagem so grava vinda do armazenamento da plataforma (S-12)', async () => {
    const semStorage = montar();
    expect(
      await codigoDaRecusa(() =>
        semStorage.banners.create(DONO, {
          title: 'x',
          imageUrl: 'https://cdn.x/a.png',
        }),
      ),
    ).toBe(STOREFRONT_IMAGE_STORAGE_UNAVAILABLE);

    const comStorage = montar({ mediaBase: 'https://media.mawall.app' });
    expect(
      await codigoDaRecusa(() =>
        comStorage.banners.create(DONO, {
          title: 'x',
          imageUrl: 'https://outro.host/a.png',
        }),
      ),
    ).toBe(STOREFRONT_IMAGE_ORIGIN_REJECTED);
    expect(
      await codigoDaRecusa(() =>
        comStorage.banners.create(DONO, {
          title: 'x',
          imageUrl: 'http://media.mawall.app/a.png',
        }),
      ),
    ).toBe(STOREFRONT_IMAGE_ORIGIN_REJECTED);

    const criado = await comStorage.banners.create(DONO, {
      title: 'x',
      imageUrl: 'https://media.mawall.app/store-cover/a.png',
      focalX: 0.2,
    });
    expect(criado).toMatchObject({
      imageUrl: 'https://media.mawall.app/store-cover/a.png',
      focalX: 0.2,
      focalY: 0.5,
    });
  });

  it('o destino precisa existir NESTA filial; URL nao existe; SCREEN so coupons|orders', async () => {
    const h = montar({ product: null, coupon: { code: 'NATAL10' } });
    expect(
      await codigoDaRecusa(() =>
        h.banners.create(DONO, {
          title: 'x',
          gradientKey: 'ember',
          emoji: '🍕',
          targetKind: 'PRODUCT',
          targetRef: 'produto-de-outra-loja',
        }),
      ),
    ).toMatch(/produto/);
    expect(h.prisma.product.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          id: 'produto-de-outra-loja',
          isActive: true,
        },
      }),
    );
    expect(
      await codigoDaRecusa(() =>
        h.banners.create(DONO, {
          title: 'x',
          gradientKey: 'ember',
          emoji: '🍕',
          targetKind: 'URL' as never,
          targetRef: 'https://phishing',
        }),
      ),
    ).toMatch(/Destino desconhecido/);
    expect(
      await codigoDaRecusa(() =>
        h.banners.create(DONO, {
          title: 'x',
          gradientKey: 'ember',
          emoji: '🍕',
          targetKind: 'SCREEN',
          targetRef: 'admin',
        }),
      ),
    ).toMatch(/Tela desconhecida/);
    // Cupom vai gravado NORMALIZADO.
    const comCupom = await h.banners.create(DONO, {
      title: 'x',
      gradientKey: 'ember',
      emoji: '🍕',
      targetKind: 'COUPON',
      targetRef: 'natal 10',
    });
    expect(comCupom.targetRef).toBe('NATAL10');
  });

  it('janela invertida e recusada', async () => {
    const h = montar();
    expect(
      await codigoDaRecusa(() =>
        h.banners.create(DONO, {
          title: 'x',
          gradientKey: 'ember',
          emoji: '🍕',
          startsAt: '2026-10-02T00:00:00.000Z',
          endsAt: '2026-10-01T00:00:00.000Z',
        }),
      ),
    ).toMatch(/fim do destaque/);
  });

  it('a ordem precisa ser o conjunto exato dos banners da filial', async () => {
    const h = montar();
    expect(await codigoDaRecusa(() => h.banners.reorder(DONO, ['b1']))).toMatch(
      /exatamente os banners/,
    );
    expect(
      await codigoDaRecusa(() => h.banners.reorder(DONO, ['b1', 'b1'])),
    ).toMatch(/exatamente os banners/);
    await h.banners.reorder(DONO, ['b2', 'b1']);
    expect(h.prisma.storefrontBanner.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', branchId: 'branch-1', id: 'b2' },
      data: { sortOrder: 0 },
    });
    expect(h.trilhas.at(-1)).toMatchObject({
      action: 'storefront.banners_reordered',
    });
  });
});

describe('StorefrontStoriesService', () => {
  it('exige destino de produto ou categoria existente, e grava o id conferido', async () => {
    const h = montar({ category: { id: 'cat-1' } });
    expect(
      await codigoDaRecusa(() =>
        h.stories.create(DONO, {
          label: 'Novidades',
          gradientKey: 'flan',
          emoji: '🍮',
          targetKind: 'PRODUCT',
          targetRef: 'nao-existe',
        }),
      ),
    ).toMatch(/produto/);
    const story = await h.stories.create(DONO, {
      label: 'Sobremesas',
      gradientKey: 'flan',
      emoji: '🍮',
      targetKind: 'CATEGORY',
      targetRef: 'cat-1',
    });
    expect(story).toMatchObject({
      targetKind: 'CATEGORY',
      targetRef: 'cat-1',
      label: 'Sobremesas',
    });
    expect(h.trilhas.at(-1)).toMatchObject({
      action: 'storefront.story_created',
    });
  });
});
