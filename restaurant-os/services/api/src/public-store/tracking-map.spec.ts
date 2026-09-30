import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import type {
  QuotaReservation,
  QuoteQuotaStore,
} from '../common/quota-window.store';
import {
  buildTrackingMapUrl,
  monthKeyUtc,
  nextMonthStartUtc,
  PUBLIC_TRACKING_MAP_CAP_REACHED,
  TRACKING_MAP_CACHE_TTL_MS,
  TrackingMapService,
} from './tracking-map';

/**
 * O que estes testes protegem: a URL do mapa nunca leva o destino, o teto do
 * mes vale (e desliga a filial quando estoura), e o cache impede que o poll de
 * 25 s vire uma cobranca por poll.
 */

const AGORA = new Date('2026-10-15T14:30:00.000Z');
const LOJA = { latitude: -23.5613, longitude: -46.6565 };
const MOTO = { latitude: -23.55052012, longitude: -46.63330899 };

function configWith(token: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key === 'MAPBOX_PUBLIC_TOKEN' ? token : fallback,
    ),
  } as unknown as ConfigService;
}

/**
 * Contador em memoria com o contrato do `QuoteQuotaStore`. Os mocks sao
 * PROPRIEDADES (nao metodos da interface): a assercao segura o `jest.fn`
 * tipado, com os quatro parametros de `reserve` visiveis em `mock.calls`.
 */
function fakeQuota() {
  const used = new Map<string, number>();
  const reserve = jest.fn<
    Promise<QuotaReservation>,
    Parameters<QuoteQuotaStore['reserve']>
  >((key, limit) => {
    const atual = used.get(key) ?? 0;
    if (atual + 1 > limit) {
      return Promise.resolve({
        allowed: false,
        used: atual,
        limit,
        resetInMs: 1,
        degraded: false,
      });
    }
    used.set(key, atual + 1);
    return Promise.resolve({
      allowed: true,
      used: atual + 1,
      limit,
      resetInMs: 1,
      degraded: false,
    });
  });
  const quota = {
    reserve,
    used,
    peek: jest.fn<
      ReturnType<QuoteQuotaStore['peek']>,
      Parameters<QuoteQuotaStore['peek']>
    >(),
    close: jest.fn<
      ReturnType<QuoteQuotaStore['close']>,
      Parameters<QuoteQuotaStore['close']>
    >(),
  };
  return quota satisfies QuoteQuotaStore;
}

function fakePrisma(settingsOn = true) {
  const alerts: Array<Record<string, unknown>> = [];
  let showsMap = settingsOn;
  const prisma = {
    branchSettings: {
      updateMany: jest.fn(
        (args: { where: { publicTrackingShowsMap?: boolean } }) => {
          if (args.where.publicTrackingShowsMap === true && !showsMap) {
            return Promise.resolve({ count: 0 });
          }
          showsMap = false;
          return Promise.resolve({ count: 1 });
        },
      ),
    },
    operationalAlert: {
      findFirst: jest.fn(() =>
        Promise.resolve(alerts.length > 0 ? { id: 'a1' } : null),
      ),
      create: jest.fn((args: { data: Record<string, unknown> }) => {
        alerts.push(args.data);
        return Promise.resolve({ id: `a${alerts.length}` });
      }),
    },
  };
  return { prisma: prisma as unknown as PrismaService, alerts, mocks: prisma };
}

describe('buildTrackingMapUrl', () => {
  it('leva LOJA e ENTREGADOR, arredondados a 4 casas, e o token publico', () => {
    const url = buildTrackingMapUrl({
      store: LOJA,
      courier: MOTO,
      token: 'pk.abc',
    });
    const parsed = new URL(url);
    expect(parsed.host).toBe('api.mapbox.com');
    expect(
      parsed.pathname.startsWith('/styles/v1/mapbox/streets-v12/static/'),
    ).toBe(true);
    expect(parsed.searchParams.get('access_token')).toBe('pk.abc');
    const overlay = decodeURIComponent(
      parsed.pathname.split('/static/')[1].split('/auto/')[0],
    );
    expect(overlay).toBe(
      'pin-s-shop+e55e5e(-46.6565,-23.5613),pin-s-bicycle+3bb2d0(-46.6333,-23.5505)',
    );
    // Exatamente dois marcadores: nenhum terceiro ponto (o destino) cabe aqui.
    expect(overlay.match(/pin-s-/g)).toHaveLength(2);
    // Nem a posicao crua do entregador (8 casas) atravessa.
    expect(url).not.toContain('-23.55052012');
  });
});

describe('a janela do mes', () => {
  it('a chave leva o mes por escrito e a janela fecha na virada (UTC)', () => {
    expect(monthKeyUtc(AGORA)).toBe('2026-10');
    expect(nextMonthStartUtc(AGORA).toISOString()).toBe(
      '2026-11-01T00:00:00.000Z',
    );
    expect(
      nextMonthStartUtc(new Date('2026-12-31T23:59:59.000Z')).toISOString(),
    ).toBe('2027-01-01T00:00:00.000Z');
  });
});

describe('TrackingMapService', () => {
  const base = {
    tenantId: 't1',
    branchId: 'b1',
    ticketId: 'tk1',
    store: LOJA,
    courier: MOTO,
    monthlyCap: 2,
    now: AGORA,
  };

  it('sem MAPBOX_PUBLIC_TOKEN (ou com token que nao e pk.*) nao ha mapa e nada e contado', async () => {
    const quota = fakeQuota();
    for (const token of ['', 'sk.secreto']) {
      const service = new TrackingMapService(
        fakePrisma().prisma,
        configWith(token),
        quota,
      );
      await expect(service.imageUrlFor(base)).resolves.toEqual({
        url: null,
        reason: 'no-token',
      });
    }
    expect(quota.reserve).not.toHaveBeenCalled();
  });

  it('teto 0 = mapa desligado, sem contar', async () => {
    const quota = fakeQuota();
    const service = new TrackingMapService(
      fakePrisma().prisma,
      configWith('pk.x'),
      quota,
    );
    await expect(
      service.imageUrlFor({ ...base, monthlyCap: 0 }),
    ).resolves.toEqual({ url: null, reason: 'cap-off' });
    expect(quota.reserve).not.toHaveBeenCalled();
  });

  it('cache por ticket: o poll de 25 s reusa a URL e conta UMA vez por minuto', async () => {
    const quota = fakeQuota();
    const service = new TrackingMapService(
      fakePrisma().prisma,
      configWith('pk.x'),
      quota,
    );

    const primeira = await service.imageUrlFor(base);
    expect(primeira).toMatchObject({ source: 'fresh' });
    const aos25 = await service.imageUrlFor({
      ...base,
      now: new Date(AGORA.getTime() + 25_000),
      // A moto andou: a URL cacheada continua valendo dentro do TTL.
      courier: { latitude: -23.56, longitude: -46.64 },
    });
    expect(aos25).toEqual({
      url: (primeira as { url: string }).url,
      source: 'cache',
    });
    const aos50 = await service.imageUrlFor({
      ...base,
      now: new Date(AGORA.getTime() + 50_000),
    });
    expect(aos50).toMatchObject({ source: 'cache' });
    expect(quota.reserve).toHaveBeenCalledTimes(1);

    // Vencido o TTL, uma URL nova e uma contagem nova.
    const depois = await service.imageUrlFor({
      ...base,
      now: new Date(AGORA.getTime() + TRACKING_MAP_CACHE_TTL_MS),
    });
    expect(depois).toMatchObject({ source: 'fresh' });
    expect(quota.reserve).toHaveBeenCalledTimes(2);
    expect(quota.reserve.mock.calls[0][0]).toBe('tracking-map:t1:b1:2026-10');
    expect(quota.reserve.mock.calls[0][1]).toBe(2);
    // A janela e o resto do mes, em ms.
    expect(quota.reserve.mock.calls[0][2]).toBe(
      nextMonthStartUtc(AGORA).getTime() - AGORA.getTime(),
    );
    expect(service.cacheSize()).toBe(1);
  });

  it('tickets diferentes sao contados separadamente (a chave do cache e o ticket)', async () => {
    const quota = fakeQuota();
    const service = new TrackingMapService(
      fakePrisma().prisma,
      configWith('pk.x'),
      quota,
    );
    await service.imageUrlFor(base);
    await service.imageUrlFor({ ...base, ticketId: 'tk2' });
    expect(quota.reserve).toHaveBeenCalledTimes(2);
    expect(service.cacheSize()).toBe(2);
  });

  it('estourou o teto: sem URL, filial DESLIGADA (CAS) e UM alerta na Central', async () => {
    const quota = fakeQuota();
    const world = fakePrisma();
    const service = new TrackingMapService(
      world.prisma,
      configWith('pk.x'),
      quota,
    );

    await service.imageUrlFor({ ...base, ticketId: 'a' });
    await service.imageUrlFor({ ...base, ticketId: 'b' });
    const terceiro = await service.imageUrlFor({ ...base, ticketId: 'c' });
    expect(terceiro).toEqual({ url: null, reason: 'cap-reached' });

    expect(world.mocks.branchSettings.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 't1', branchId: 'b1', publicTrackingShowsMap: true },
      data: { publicTrackingShowsMap: false },
    });
    expect(world.alerts).toHaveLength(1);
    expect(world.alerts[0]).toMatchObject({
      tenantId: 't1',
      branchId: 'b1',
      type: PUBLIC_TRACKING_MAP_CAP_REACHED,
      severity: 'WARNING',
      entity: 'BranchSettings',
      entityId: 'b1',
    });

    // Um quarto estouro (outra replica, outro ticket): o CAS ve count 0 e
    // NAO alerta de novo.
    const quarto = await service.imageUrlFor({ ...base, ticketId: 'd' });
    expect(quarto).toEqual({ url: null, reason: 'cap-reached' });
    expect(world.alerts).toHaveLength(1);
  });

  it('contador indisponivel = fail-closed: sem mapa, sem derrubar a resposta', async () => {
    const quota = fakeQuota();
    quota.reserve.mockRejectedValueOnce(new Error('redis down'));
    const service = new TrackingMapService(
      fakePrisma().prisma,
      configWith('pk.x'),
      quota,
    );
    await expect(service.imageUrlFor(base)).resolves.toEqual({
      url: null,
      reason: 'store-error',
    });
    // Sem contador injetado, idem.
    const semContador = new TrackingMapService(
      fakePrisma().prisma,
      configWith('pk.x'),
    );
    await expect(semContador.imageUrlFor(base)).resolves.toEqual({
      url: null,
      reason: 'store-error',
    });
  });
});
