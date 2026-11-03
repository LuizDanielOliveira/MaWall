import { NotFoundException } from '@nestjs/common';
import { CouponType } from '@prisma/client';
import {
  closesAtOf,
  hashTableToken,
  PublicBranchesService,
} from './public-branches.service';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * FILIAIS IRMAS, CUPONS PUBLICOS E A MESA DO QR — o servico, sem banco.
 *
 * O que estes casos prendem: a coordenada so sai onde a filial ligou a
 * distancia (S-15), o cache e por TENANT e dura 25 s, a projecao do cupom e
 * fechada (S-05) e a mesa responde 404 UNIFORME para tudo que nao e uma mesa
 * desta loja com QR ativo (S-06).
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-a',
  slug: 'loja-a',
  name: 'Loja A',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

function prismaFalso(overrides: Record<string, unknown> = {}) {
  return {
    branchStorefrontSlug: {
      findMany: jest.fn().mockResolvedValue([
        { branchId: 'branch-a', slug: 'loja-a' },
        { branchId: 'branch-b', slug: 'loja-b' },
        { branchId: 'branch-off', slug: 'loja-off' },
      ]),
    },
    branch: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'branch-a',
          name: 'Centro',
          publicStoreLabel: null,
          addressLabel: 'Rua A, 1',
          latitude: -23.5,
          longitude: -46.6,
        },
        {
          id: 'branch-b',
          name: 'Barra',
          publicStoreLabel: 'Barra',
          addressLabel: null,
          latitude: -22.9,
          longitude: -43.2,
        },
      ]),
      findUnique: jest
        .fn()
        .mockResolvedValue({ timezone: 'America/Sao_Paulo' }),
    },
    branchSettings: {
      findMany: jest.fn().mockResolvedValue([
        {
          branchId: 'branch-a',
          publicShowDistance: false,
          publicStorePrepMinutesMin: 20,
          publicStorePrepMinutesMax: 40,
        },
        {
          branchId: 'branch-b',
          publicShowDistance: true,
          publicStorePrepMinutesMin: 15,
          publicStorePrepMinutesMax: 30,
        },
      ]),
      findFirst: jest.fn().mockResolvedValue({
        publicStorePausedUntil: null,
        publicOrderAcceptsTable: true,
      }),
    },
    branchOpeningHours: { findMany: jest.fn().mockResolvedValue([]) },
    branchOpeningException: { findMany: jest.fn().mockResolvedValue([]) },
    shift: { count: jest.fn().mockResolvedValue(1) },
    coupon: { findMany: jest.fn().mockResolvedValue([]) },
    tableQrToken: { findFirst: jest.fn().mockResolvedValue(null) },
    restaurantTable: { findFirst: jest.fn().mockResolvedValue(null) },
    tableSession: { count: jest.fn().mockResolvedValue(0) },
    ...overrides,
  };
}

describe('PublicBranchesService.siblings', () => {
  it('lista so as filiais que publicam, com coordenada apenas onde a distancia esta ligada', async () => {
    const prisma = prismaFalso();
    const service = new PublicBranchesService(prisma as never);
    const { branches } = await service.siblings(STORE);

    // `branch-off` tem slug ativo mas nao voltou de `branch.findMany`
    // (publicOrderingEnabled false): fora da lista.
    expect(branches.map((b) => b.slug)).toEqual(['loja-a', 'loja-b']);
    const [a, b] = branches;
    expect(a).not.toHaveProperty('latitude');
    expect(a).not.toHaveProperty('longitude');
    expect(a.label).toBe('Centro');
    expect(b).toMatchObject({
      latitude: -22.9,
      longitude: -43.2,
      label: 'Barra',
    });
    expect(b.prepMinutes).toEqual({ min: 15, max: 30 });
    // A consulta de filiais e presa aos ids dos slugs E a `publicOrderingEnabled`.
    expect(prisma.branch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant-1',
          publicOrderingEnabled: true,
          id: { in: ['branch-a', 'branch-b', 'branch-off'] },
        }) as unknown,
      }),
    );
  });

  it('cacheia por tenant: a segunda abertura nao volta ao banco', async () => {
    const prisma = prismaFalso();
    const service = new PublicBranchesService(prisma as never);
    await service.siblings(STORE);
    await service.siblings({ ...STORE, branchId: 'branch-b', slug: 'loja-b' });
    expect(prisma.branchStorefrontSlug.findMany).toHaveBeenCalledTimes(1);
    expect(await service.publishedBranchCount(STORE)).toBe(2);
  });

  it('a falha nao fica presa no cache', async () => {
    const prisma = prismaFalso({
      branchStorefrontSlug: {
        findMany: jest
          .fn()
          .mockRejectedValueOnce(new Error('banco piscou'))
          .mockResolvedValue([]),
      },
    });
    const service = new PublicBranchesService(prisma as never);
    await expect(service.siblings(STORE)).rejects.toThrow('banco piscou');
    await expect(service.siblings(STORE)).resolves.toEqual({
      etag: expect.any(String) as unknown,
      branches: [],
    });
  });
});

describe('PublicBranchesService.publicCoupons (S-05)', () => {
  const AGORA = new Date('2026-09-29T12:00:00.000Z');
  const linha = (patch: Record<string, unknown>) => ({
    code: 'CUPOM',
    type: CouponType.PERCENT,
    active: true,
    isPublic: true,
    isWelcome: false,
    firstOrderOnly: false,
    headline: 'Titulo',
    description: null,
    percentOff: 10,
    amountOffCents: null,
    minSubtotalCents: 0,
    appliesToPickup: true,
    appliesToDelivery: true,
    startsAt: null,
    endsAt: null,
    maxRedemptions: 10,
    redeemedCount: 0,
    maxRedemptionsPerPhone: 1,
    storeCustomerAccountId: null,
    ...patch,
  });

  it('filtra vencido e esgotado em memoria e nunca publica os campos proibidos', async () => {
    const prisma = prismaFalso({
      coupon: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            linha({ code: 'VIVO' }),
            linha({ code: 'VENCIDO', endsAt: new Date(AGORA.getTime() - 1) }),
            linha({ code: 'ESGOTADO', maxRedemptions: 5, redeemedCount: 5 }),
          ]),
      },
    });
    const service = new PublicBranchesService(prisma as never);
    const { coupons } = await service.publicCoupons(STORE, AGORA);
    expect(coupons.map((c) => c.code)).toEqual(['VIVO']);
    const chaves = Object.keys(coupons[0]);
    for (const proibida of [
      'id',
      'maxRedemptions',
      'redeemedCount',
      'maxRedemptionsPerPhone',
    ]) {
      expect(chaves).not.toContain(proibida);
    }
    // A consulta ja pede so publico, ativo e sem dono, com tenant E filial.
    expect(prisma.coupon.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-a',
          brandId: null,
          isPublic: true,
          active: true,
          storeCustomerAccountId: null,
        },
      }),
    );
  });
});

describe('PublicBranchesService.resolveTable (S-06)', () => {
  const TOKEN = 'a'.repeat(32);

  it('responde 404 uniforme com capacidade fechada, mesa desligada, token mal formado ou desconhecido', async () => {
    const prisma = prismaFalso();
    const service = new PublicBranchesService(prisma as never);
    await expect(
      service.resolveTable(STORE, TOKEN, false),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.resolveTable(STORE, 'curto', true),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.resolveTable(STORE, TOKEN, true),
    ).rejects.toBeInstanceOf(NotFoundException);
    prisma.branchSettings.findFirst.mockResolvedValue({
      publicOrderAcceptsTable: false,
    });
    await expect(
      service.resolveTable(STORE, TOKEN, true),
    ).rejects.toBeInstanceOf(NotFoundException);
    // Nada de banco foi tocado com a capacidade fechada ou o token mal formado.
    expect(prisma.tableQrToken.findFirst).toHaveBeenCalledTimes(1);
  });

  it('devolve so o rotulo e se a mesa esta aberta — nunca o id', async () => {
    const prisma = prismaFalso({
      tableQrToken: {
        findFirst: jest.fn().mockResolvedValue({ tableId: 'mesa-12' }),
      },
      restaurantTable: {
        findFirst: jest.fn().mockResolvedValue({ code: '12', name: null }),
      },
      tableSession: { count: jest.fn().mockResolvedValue(1) },
    });
    const service = new PublicBranchesService(prisma as never);
    const mesa = await service.resolveTable(STORE, TOKEN, true);
    expect(mesa).toEqual({ tableLabel: 'Mesa 12', sessionOpen: true });
    expect(prisma.tableQrToken.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-a',
          tokenHash: hashTableToken(TOKEN),
          active: true,
        },
      }),
    );
    expect(hashTableToken(TOKEN)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('closesAtOf', () => {
  it('devolve o fim da faixa que cobre agora, no fuso da filial, inclusive a que atravessa a meia-noite', () => {
    // Segunda 2026-09-28 20:00 em Sao Paulo = 23:00Z.
    const seg20h = new Date('2026-09-28T23:00:00.000Z');
    const input = {
      now: seg20h,
      timezone: 'America/Sao_Paulo',
      windows: [{ weekday: 1, opensAt: '18:00', closesAt: '02:00' }],
      exceptions: [],
      pausedUntil: null,
      hasOpenShift: false,
    };
    expect(closesAtOf(input, seg20h)).toBe('02:00');
    // Terca 01:00 local (04:00Z): a faixa de segunda ainda cobre a madrugada.
    expect(closesAtOf(input, new Date('2026-09-29T04:00:00.000Z'))).toBe(
      '02:00',
    );
    // Terca 12:00 local: nenhuma faixa.
    expect(closesAtOf(input, new Date('2026-09-29T15:00:00.000Z'))).toBeNull();
  });
});
