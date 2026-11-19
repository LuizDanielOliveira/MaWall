import type { ConfigService } from '@nestjs/config';
import {
  PublicStoreVitrineService,
  siblingTaglineOf,
  VITRINE_OFF,
} from './public-store-vitrine.service';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * LOJA PUBLICA 2.0 (17/11/2026) — `siblingBrands`: as outras lojas da MESMA
 * filial na folha "N cardapios". Sem banco: cada delegate e um `jest.fn`.
 */

const AGORA = new Date('2026-11-17T22:00:00.000Z'); // 19h em Sao Paulo, terca

const LOJA = (brandId: string | null, slug: string): ResolvedStore => ({
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  brandId,
  slug,
  name: 'qualquer',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
});

function montar(over: { brandPausedUntil?: Date | null } = {}) {
  const prisma = {
    branchStorefrontSlug: {
      findMany: jest.fn().mockResolvedValue([
        { slug: 'caserita', brandId: null },
        { slug: 'dom-vitorio', brandId: 'dom' },
        { slug: 'sabor-da-pizza', brandId: 'sabor' },
        // Marca ativa SEM endereco ativo nao aparece (nao ha para onde ir).
      ]),
    },
    brand: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'dom',
          name: 'Dom Vitório',
          logoUrl: 'https://cdn/dom.png',
          description: 'Pizza napolitana\nsegunda linha nao entra',
        },
        { id: 'sabor', name: 'Sabor da Pizza', logoUrl: null, description: null },
        { id: 'sem-slug', name: 'Sem Endereço', logoUrl: null, description: null },
      ]),
      findFirst: jest.fn(
        (args: { where: { id: string } }) =>
          Promise.resolve({
            publicPausedUntil:
              args.where.id === 'sabor' ? (over.brandPausedUntil ?? null) : null,
          }),
      ),
    },
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        name: 'Caserita',
        publicStoreLogoUrl: null,
        publicStoreTagline: 'Comida caseira',
      }),
      findUnique: jest
        .fn()
        .mockResolvedValue({ timezone: 'America/Sao_Paulo' }),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicStorePausedUntil: null,
        mainStorePausedUntil: null,
      }),
    },
    // Aberta todos os dias, 18h-23h.
    branchOpeningHours: {
      findMany: jest.fn().mockResolvedValue(
        [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
          weekday,
          opensAt: '18:00',
          closesAt: '23:00',
        })),
      ),
    },
    branchOpeningException: { findMany: jest.fn().mockResolvedValue([]) },
    shift: { count: jest.fn().mockResolvedValue(0) },
  };
  const service = new PublicStoreVitrineService(
    prisma as never,
    { get: () => undefined } as unknown as ConfigService,
    { publishedBranchCount: jest.fn().mockResolvedValue(1) } as never,
  );
  return { prisma, service };
}

describe('siblingBrandsOf', () => {
  it('na loja de uma marca: a principal e as outras marcas, sem a propria', async () => {
    const { service } = montar();
    const irmas = await service.siblingBrandsOf(LOJA('dom', 'dom-vitorio'), AGORA);
    expect(irmas).toEqual([
      {
        name: 'Caserita',
        slug: 'caserita',
        logoUrl: null,
        tagline: 'Comida caseira',
        open: true,
      },
      {
        name: 'Sabor da Pizza',
        slug: 'sabor-da-pizza',
        logoUrl: null,
        tagline: null,
        open: true,
      },
    ]);
  });

  it('na loja principal: so as marcas, com a frase da descricao em uma linha', async () => {
    const { service } = montar();
    const irmas = await service.siblingBrandsOf(LOJA(null, 'caserita'), AGORA);
    expect(irmas.map((irma) => irma.slug)).toEqual([
      'dom-vitorio',
      'sabor-da-pizza',
    ]);
    expect(irmas[0].tagline).toBe('Pizza napolitana');
    expect(irmas[0].logoUrl).toBe('https://cdn/dom.png');
  });

  it('marca pausada aparece FECHADA, pela mesma decisao do /status', async () => {
    const { service } = montar({
      brandPausedUntil: new Date(AGORA.getTime() + 40 * 60_000),
    });
    const irmas = await service.siblingBrandsOf(LOJA(null, 'caserita'), AGORA);
    expect(irmas.find((irma) => irma.slug === 'sabor-da-pizza')?.open).toBe(
      false,
    );
    expect(irmas.find((irma) => irma.slug === 'dom-vitorio')?.open).toBe(true);
  });

  it('toda consulta fica na filial (tenantId e branchId literais) e so marca ativa', async () => {
    const { service, prisma } = montar();
    await service.siblingBrandsOf(LOJA(null, 'caserita'), AGORA);
    expect(prisma.branchStorefrontSlug.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', branchId: 'branch-1', status: 'ACTIVE' },
      }),
    );
    expect(prisma.brand.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-1', branchId: 'branch-1', isActive: true },
      }),
    );
  });

  it('e cacheada por filial: duas lojas da mesma filial, uma montagem', async () => {
    const { service, prisma } = montar();
    await service.siblingBrandsOf(LOJA(null, 'caserita'), AGORA);
    await service.siblingBrandsOf(LOJA('dom', 'dom-vitorio'), AGORA);
    expect(prisma.branchStorefrontSlug.findMany).toHaveBeenCalledTimes(1);
  });

  it('falha no banco vira lista vazia, nunca loja fora do ar', async () => {
    const { service, prisma } = montar();
    prisma.branchStorefrontSlug.findMany.mockRejectedValueOnce(new Error('pg'));
    await expect(
      service.siblingBrandsOf(LOJA(null, 'caserita'), AGORA),
    ).resolves.toEqual([]);
    // A entrada morreu: a proxima requisicao tenta de novo.
    await expect(
      service.siblingBrandsOf(LOJA(null, 'caserita'), AGORA),
    ).resolves.toHaveLength(2);
  });

  it('a vitrine desligada publica lista vazia', () => {
    expect(VITRINE_OFF.siblingBrands).toEqual([]);
  });
});

describe('siblingTaglineOf', () => {
  it('primeira linha, espacos colapsados, ate 80 caracteres', () => {
    expect(siblingTaglineOf(null)).toBeNull();
    expect(siblingTaglineOf('   ')).toBeNull();
    expect(siblingTaglineOf('  Pizza   de\tverdade \nresto')).toBe(
      'Pizza de verdade',
    );
    // Sem reticencias e sem palavra partida: ficam as frases inteiras que cabem.
    expect(
      siblingTaglineOf(
        'A pizzaria do Dom: receitas da casa, massa caprichada e recheio generoso. Tradicional desde 1998.',
      ),
    ).toBe(
      'A pizzaria do Dom: receitas da casa, massa caprichada e recheio generoso.',
    );
    const semPonto = siblingTaglineOf(
      'Hot dog completao, X do jeitinho que voce gosta e burgers artesanais com bacon crocante de verdade',
    );
    expect(semPonto).toBe(
      'Hot dog completao, X do jeitinho que voce gosta e burgers artesanais com bacon',
    );
    // Nao termina em preposicao solta.
    expect(
      siblingTaglineOf(
        'Lanches artesanais, porcoes generosas e sobremesas da casa feitas com chocolate belga',
      ),
    ).toBe(
      'Lanches artesanais, porcoes generosas e sobremesas da casa feitas com chocolate',
    );
    expect(
      siblingTaglineOf(
        'Hot dog completao, X do jeitinho que voce gosta e burgers artesanais com muito bacon',
      ),
    ).toBe(
      'Hot dog completao, X do jeitinho que voce gosta e burgers artesanais com muito',
    );
    expect(siblingTaglineOf('a'.repeat(120))).toHaveLength(80);
  });
});
