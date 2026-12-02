import { NotFoundException } from '@nestjs/common';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import type { ChannelMerchantService } from '../integrations/channel-merchant.service';
import type { StorefrontBrandsService } from './storefront-brands.service';
import {
  branchDayWindow,
  grantStateOf,
  partnerStateOf,
  StorefrontStoresService,
} from './storefront-stores.service';

/**
 * A CENTRAL POR LOJA (onda 3 do iFood por marca).
 *
 * Cada cartao junta o que e nosso (pedidos do dia, fila de aceite, retidos,
 * disputas, avaliacoes, autorizacao) com o que e do parceiro (loja aberta,
 * pausa). Os casos prendem: a lente recorta as conexoes; uma loja fora do ar
 * vira UNKNOWN sem derrubar as outras; "recebendo" exige ligada + autorizada +
 * lida ha pouco; o dinheiro so sai com `report.view`; "pausar todas" passa por
 * cada marca e depois pela principal (pausa SO dela, nunca a da filial), e a
 * marca que falha fica na linha dela.
 */

const DONO = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  permissions: ['settings.view', 'branch.manage', 'report.view'],
} as unknown as JwtPayload;
const AGORA = new Date('2026-11-05T15:00:00.000Z');
const HA_1_MIN = new Date(AGORA.getTime() - 60_000);
const HA_10_MIN = new Date(AGORA.getTime() - 10 * 60_000);
const DAQUI_20_DIAS = new Date(AGORA.getTime() + 20 * 86_400_000);
const DAQUI_3_DIAS = new Date(AGORA.getTime() + 3 * 86_400_000);
const OK = [
  {
    operation: 'delivery',
    salesChannel: 'IFOOD',
    state: 'OK',
    available: true,
  },
] as never;

const CONEXOES = [
  {
    id: 'conn-dom',
    publicId: 'pub-dom',
    provider: 'ifood',
    displayName: 'Dom Vitorio iFood',
    status: 'ACTIVE',
    brandId: 'dom',
    lastSuccessfulSyncAt: HA_1_MIN,
    lastErrorCode: null,
    adapterVersion: 1,
    executionRevision: 2,
    config: null,
  },
  {
    id: 'conn-sabor',
    publicId: 'pub-sabor',
    provider: 'ifood',
    displayName: 'Sabor iFood',
    status: 'ACTIVE',
    brandId: 'sabor',
    lastSuccessfulSyncAt: HA_10_MIN,
    lastErrorCode: 'IFOOD_EVENT_POLL_FAILED',
    adapterVersion: 1,
    executionRevision: 2,
    config: null,
  },
  {
    id: 'conn-main',
    publicId: 'pub-main',
    provider: 'ifood',
    displayName: 'Matriz iFood',
    status: 'DEGRADED',
    brandId: null,
    lastSuccessfulSyncAt: HA_1_MIN,
    lastErrorCode: null,
    adapterVersion: 1,
    executionRevision: 2,
    config: null,
  },
  {
    id: 'conn-draft',
    publicId: 'pub-draft',
    provider: 'ifood',
    displayName: 'Rascunho iFood',
    status: 'DRAFT',
    brandId: null,
    lastSuccessfulSyncAt: null,
    lastErrorCode: null,
    adapterVersion: 1,
    executionRevision: 1,
    config: null,
  },
];

type Mocks = ReturnType<typeof montar>;

function montar(over: { connections?: typeof CONEXOES } = {}) {
  const connectionFindMany = jest
    .fn()
    .mockImplementation(({ where }: { where: Record<string, unknown> }) => {
      const rows = over.connections ?? CONEXOES;
      return Promise.resolve(
        'brandId' in where
          ? rows.filter((row) => row.brandId === where.brandId)
          : rows,
      );
    });
  const prisma = {
    branch: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ timezone: 'America/Sao_Paulo', name: 'Caserita' }),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicStorePausedUntil: null,
        mainStorePausedUntil: null,
      }),
      upsert: jest.fn().mockResolvedValue({}),
    },
    brand: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'dom',
          name: 'Dom Vitorio',
          isActive: true,
          publicPausedUntil: null,
        },
        {
          id: 'sabor',
          name: 'Sabor que Vicia',
          isActive: true,
          publicPausedUntil: DAQUI_3_DIAS,
        },
      ]),
    },
    integrationConnection: { findMany: connectionFindMany },
    channelOrderLink: {
      groupBy: jest
        .fn()
        // 1a chamada: hoje; 2a: esperando aceite; 3a: retidos.
        .mockResolvedValueOnce([
          {
            connectionId: 'conn-dom',
            _count: { _all: 3 },
            _sum: { grossCents: 15_000 },
          },
          {
            connectionId: 'conn-main',
            _count: { _all: 1 },
            _sum: { grossCents: null },
          },
        ])
        .mockResolvedValueOnce([
          { connectionId: 'conn-dom', _count: { _all: 2 } },
        ])
        .mockResolvedValueOnce([
          { connectionId: 'conn-sabor', _count: { _all: 4 } },
        ])
        // Chamadas seguintes (outra leitura no mesmo teste): nada.
        .mockResolvedValue([]),
    },
    channelOrderDispute: {
      groupBy: jest
        .fn()
        .mockResolvedValue([
          { connectionId: 'conn-main', _count: { _all: 1 } },
        ]),
    },
    channelReview: {
      groupBy: jest
        .fn()
        .mockResolvedValue([{ connectionId: 'conn-dom', _count: { _all: 5 } }]),
    },
    integrationProductionGrant: {
      findMany: jest.fn().mockResolvedValue([
        {
          connectionId: 'conn-dom',
          expiresAt: DAQUI_20_DIAS,
          adapterVersion: 1,
          executionRevision: 2,
        },
        {
          connectionId: 'conn-sabor',
          expiresAt: DAQUI_3_DIAS,
          adapterVersion: 1,
          executionRevision: 2,
        },
        // A principal: o grant vivo mais recente vem primeiro (ordenado por fim).
        {
          connectionId: 'conn-main',
          expiresAt: DAQUI_20_DIAS,
          adapterVersion: 1,
          executionRevision: 2,
        },
        {
          connectionId: 'conn-main',
          expiresAt: HA_10_MIN,
          adapterVersion: 1,
          executionRevision: 2,
        },
      ]),
    },
  };
  const merchant = {
    status: jest.fn().mockImplementation((_user: unknown, publicId: string) =>
      publicId === 'pub-sabor'
        ? Promise.reject(
            Object.assign(new Error('fora do ar'), {
              code: 'IFOOD_MERCHANT_STATUS_FAILED',
            }),
          )
        : Promise.resolve(OK),
    ),
    listInterruptions: jest
      .fn()
      .mockImplementation((_user: unknown, publicId: string) =>
        Promise.resolve(
          publicId === 'pub-main'
            ? [
                {
                  id: 'int-1',
                  description: 'Pausa pelo MaWall: almoço',
                  start: HA_1_MIN.toISOString(),
                  end: DAQUI_3_DIAS.toISOString(),
                },
              ]
            : [],
        ),
      ),
  };
  const brands = {
    pauseBrand: jest.fn().mockImplementation((_user: unknown, id: string) =>
      Promise.resolve({
        pausedUntil: 'x',
        reason: null,
        branchPausedUntil: null,
        partnerStores: [{ publicId: `pub-${id}`, done: true }],
      }),
    ),
    pauseMainStorePartners: jest
      .fn()
      .mockResolvedValue([{ publicId: 'pub-main', done: true }]),
  };
  const audit = { create: jest.fn().mockResolvedValue({}) };
  const service = new StorefrontStoresService(
    prisma as unknown as PrismaService,
    brands as unknown as StorefrontBrandsService,
    audit as unknown as AuditLogService,
    merchant as unknown as ChannelMerchantService,
  );
  return { service, prisma, merchant, brands, audit };
}

describe('partnerStateOf: o estado da loja no parceiro', () => {
  const agora = AGORA.getTime();

  it('sem resposta legivel do status OU da lista de pausas e UNKNOWN com o motivo', () => {
    expect(
      partnerStateOf(
        { unavailable: true, reason: 'ADAPTER_UNSUPPORTED' },
        [],
        agora,
      ),
    ).toEqual({
      state: 'UNKNOWN',
      pausedUntil: null,
      pauseDescription: null,
      reason: 'ADAPTER_UNSUPPORTED',
    });
    // Status OK mas pausas ilegiveis: nao e "aberta" de brinde.
    expect(
      partnerStateOf(
        OK,
        { unavailable: true, reason: 'IFOOD_INTERRUPTIONS_LIST_FAILED' },
        agora,
      ),
    ).toMatchObject({
      state: 'UNKNOWN',
      reason: 'IFOOD_INTERRUPTIONS_LIST_FAILED',
    });
    expect(partnerStateOf([], [], agora).state).toBe('UNKNOWN');
  });

  it('a pausa VIVA vence o status; a AGENDADA (comeca depois) nao e pausa agora', () => {
    const viva = {
      id: 'i',
      description: 'Pausa pelo MaWall',
      start: '2026-11-05T14:00:00Z',
      end: '2026-11-05T16:00:00Z',
    };
    const agendada = {
      id: 'j',
      description: 'Feriado',
      start: '2026-11-12T00:00:00Z',
      end: '2026-11-13T00:00:00Z',
    };
    expect(partnerStateOf(OK, [agendada] as never, agora).state).toBe('OPEN');
    expect(partnerStateOf(OK, [agendada, viva] as never, agora)).toEqual({
      state: 'PAUSED',
      pausedUntil: '2026-11-05T16:00:00Z',
      pauseDescription: 'Pausa pelo MaWall',
      reason: null,
    });
  });

  it('aberta quando o parceiro diz available, ou state OK sem dizer available; fechada com o motivo', () => {
    expect(
      partnerStateOf(
        [
          {
            operation: 'delivery',
            salesChannel: null,
            state: 'OK',
            available: null,
          },
        ] as never,
        [],
        agora,
      ).state,
    ).toBe('OPEN');
    expect(
      partnerStateOf(
        [
          {
            operation: 'delivery',
            salesChannel: null,
            state: 'CLOSED',
            available: false,
          },
        ] as never,
        [],
        agora,
      ),
    ).toMatchObject({ state: 'CLOSED', reason: 'CLOSED' });
  });
});

describe('grantStateOf: a faixa da autorizacao, como o console', () => {
  const conexao = { adapterVersion: 1, executionRevision: 2 };
  it('sem grant e NONE; vencido e EXPIRED; de outra revisao e STALE; senao a faixa de dias', () => {
    expect(grantStateOf(null, conexao, AGORA)).toBe('NONE');
    expect(
      grantStateOf(
        { expiresAt: HA_1_MIN, adapterVersion: 1, executionRevision: 2 },
        conexao,
        AGORA,
      ),
    ).toBe('EXPIRED');
    expect(
      grantStateOf(
        { expiresAt: DAQUI_20_DIAS, adapterVersion: 1, executionRevision: 1 },
        conexao,
        AGORA,
      ),
    ).toBe('STALE');
    expect(
      grantStateOf(
        { expiresAt: DAQUI_20_DIAS, adapterVersion: 1, executionRevision: 2 },
        conexao,
        AGORA,
      ),
    ).toBe('VALID');
    expect(
      grantStateOf(
        { expiresAt: DAQUI_3_DIAS, adapterVersion: 1, executionRevision: 2 },
        conexao,
        AGORA,
      ),
    ).toBe('EXPIRING');
  });
});

describe('branchDayWindow: o dia da filial em instantes UTC', () => {
  it('02:30 UTC em Sao Paulo ainda e o dia anterior, das 03:00 as 03:00 UTC', () => {
    const window = branchDayWindow(
      'America/Sao_Paulo',
      new Date('2026-11-05T02:30:00.000Z'),
    );
    expect(window.day).toBe('2026-11-04');
    expect(window.start.toISOString()).toBe('2026-11-04T03:00:00.000Z');
    expect(window.end.toISOString()).toBe('2026-11-05T03:00:00.000Z');
  });

  it('dia de 23 h na virada do horario de verao: o fim e a meia-noite seguinte no fuso, nao +24 h', () => {
    // Santiago entra no horario de verao em 2026-09-06: o dia 6 tem 23 horas.
    const window = branchDayWindow(
      'America/Santiago',
      new Date('2026-09-06T12:00:00.000Z'),
    );
    expect(window.day).toBe('2026-09-06');
    expect(window.start.toISOString()).toBe('2026-09-06T04:00:00.000Z');
    expect(window.end.toISOString()).toBe('2026-09-07T03:00:00.000Z');
  });
});

describe('overview: um cartao por loja', () => {
  it('junta o nosso com o do parceiro, loja a loja, e uma fora do ar nao derruba as outras', async () => {
    const { service, prisma, merchant } = montar();
    jest.useFakeTimers({
      now: AGORA,
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });
    try {
      const result = await service.overview(DONO, {}, { seesMoney: true });
      expect(result.day).toBe('2026-11-05');
      expect(result.stores.map((store) => store.connection.publicId)).toEqual([
        'pub-dom',
        'pub-sabor',
        'pub-main',
        'pub-draft',
      ]);
      const [dom, sabor, main, draft] = result.stores;
      expect(dom).toMatchObject({
        connection: { brandName: 'Dom Vitorio', status: 'ACTIVE' },
        receiving: true,
        partner: { state: 'OPEN' },
        today: { orders: 3, grossCents: 15_000 },
        awaiting: 2,
        held: 0,
        disputes: 0,
        reviewsUnanswered: 5,
        grant: { state: 'VALID', daysLeft: 20 },
      });
      // Sem leitura ha 10 min e com a autorizacao vencendo em 3 dias: nao esta
      // recebendo, e o parceiro fora do ar vira UNKNOWN com o codigo.
      expect(sabor).toMatchObject({
        receiving: false,
        partner: { state: 'UNKNOWN', reason: 'IFOOD_MERCHANT_STATUS_FAILED' },
        held: 4,
        grant: { state: 'EXPIRING', daysLeft: 3 },
        publicStore: { pausedUntil: DAQUI_3_DIAS.toISOString(), live: true },
      });
      // A principal: pausada no parceiro (a pausa vence o OK), soma sem bruto
      // conhecido nao quebra, e o grant vivo e o que vence mais tarde.
      expect(main).toMatchObject({
        connection: { brandId: null, brandName: null },
        partner: { state: 'PAUSED', pausedUntil: DAQUI_3_DIAS.toISOString() },
        today: { orders: 1, grossCents: 0 },
        disputes: 1,
        grant: { state: 'VALID', daysLeft: 20 },
      });
      // Rascunho: nao se pergunta ao parceiro, e sem grant e NONE.
      expect(draft).toMatchObject({
        receiving: false,
        partner: { state: 'UNKNOWN', reason: 'CONNECTION_NOT_LIVE' },
        grant: { state: 'NONE' },
      });
      expect(merchant.status).toHaveBeenCalledTimes(3);
      expect(result.totals).toEqual({
        stores: 4,
        receiving: 2,
        // Pausada no parceiro (principal) ou no link (Sabor): as duas contam.
        paused: 2,
        orders: 4,
        grossCents: 15_000,
        awaiting: 2,
        held: 4,
        disputes: 1,
        reviewsUnanswered: 5,
      });
      // Toda consulta nossa carrega o escopo e so as conexoes vivas.
      const chamadas = prisma.channelOrderLink.groupBy.mock.calls as Array<
        [{ where: Record<string, unknown> }]
      >;
      expect(chamadas).toHaveLength(3);
      for (const call of chamadas) {
        expect(call[0].where).toMatchObject({
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          connectionId: {
            in: ['conn-dom', 'conn-sabor', 'conn-main', 'conn-draft'],
          },
        });
      }
    } finally {
      jest.useRealTimers();
    }
  });

  it('sem report.view o dinheiro nao sai: bruto nulo no cartao e no total', async () => {
    const { service } = montar();
    const result = await service.overview(DONO, {}, { seesMoney: false });
    expect(result.stores[0].today).toEqual({ orders: 3, grossCents: null });
    expect(result.totals.grossCents).toBeNull();
    expect(result.totals.orders).toBe(4);
  });

  it('a lente recorta: "none" e a principal, uuid e a marca', async () => {
    const { service, prisma } = montar();
    await service.overview(DONO, { brandId: 'none' }, { seesMoney: true });
    expect(prisma.integrationConnection.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ brandId: null }) as unknown,
      }),
    );
    await service.overview(DONO, { brandId: 'dom' }, { seesMoney: true });
    expect(prisma.integrationConnection.findMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ brandId: 'dom' }) as unknown,
      }),
    );
  });

  it('a pausa da FILIAL aparece em todo cartao, e a da loja principal so no dela', async () => {
    const { service, prisma } = montar();
    const daqui1h = new Date(Date.now() + 3_600_000);
    prisma.branchSettings.findFirst.mockResolvedValue({
      publicStorePausedUntil: null,
      mainStorePausedUntil: daqui1h,
    });
    const result = await service.overview(DONO, {}, { seesMoney: true });
    const [dom, , main] = result.stores;
    expect(dom.publicStore.pausedUntil).toBeNull();
    expect(main.publicStore.pausedUntil).toBe(daqui1h.toISOString());
    prisma.branchSettings.findFirst.mockResolvedValue({
      publicStorePausedUntil: daqui1h,
      mainStorePausedUntil: null,
    });
    const comFilial = await service.overview(DONO, {}, { seesMoney: true });
    expect(comFilial.branchPausedUntil).toBe(daqui1h.toISOString());
    expect(
      comFilial.stores.every(
        (store) =>
          store.publicStore.branchPausedUntil === daqui1h.toISOString(),
      ),
    ).toBe(true);
  });

  it('sem o modulo de integracoes no processo, todo parceiro e UNKNOWN e a tela ainda monta', async () => {
    const { prisma, brands, audit } = montar();
    const service = new StorefrontStoresService(
      prisma as unknown as PrismaService,
      brands as unknown as StorefrontBrandsService,
      audit as unknown as AuditLogService,
    );
    const result = await service.overview(DONO, {}, { seesMoney: true });
    expect(
      result.stores.every((store) => store.partner.state === 'UNKNOWN'),
    ).toBe(true);
    expect(result.stores[0].partner.reason).toBe('INTEGRATIONS_UNAVAILABLE');
  });
});

/**
 * MARCAS NO RESUMO (20/11/2026, app do dono S4). O cartao e por CONEXAO: uma
 * marca sem loja no parceiro nao aparecia em lugar nenhum, e quem so tem
 * `settings.view` nao lista marcas (a rota pede `branch.manage`). As marcas
 * saem da MESMA consulta que o resumo ja fazia, so com mais colunas.
 */
describe('overview: marcas e loja principal (aditivo)', () => {
  const HA_1_H = new Date(AGORA.getTime() - 3_600_000);
  const DAQUI_40_MIN = new Date(AGORA.getTime() + 40 * 60_000);
  const MARCAS = [
    {
      id: 'dom',
      name: 'Dom Vitorio',
      logoUrl: 'https://cdn.example/dom-logo.webp',
      coverUrl: 'https://cdn.example/dom-capa.webp',
      accentColor: '#aa3322',
      isActive: true,
      publicPausedUntil: null,
      publicPauseReason: null,
    },
    {
      id: 'sabor',
      name: 'Sabor que Vicia',
      logoUrl: null,
      coverUrl: null,
      accentColor: null,
      isActive: true,
      publicPausedUntil: DAQUI_3_DIAS,
      publicPauseReason: 'reforma',
    },
    // Sem conexao nenhuma: nao tem cartao, mas tem que aparecer em `brands`.
    {
      id: 'nova',
      name: 'Marca Nova',
      logoUrl: '/uploads/nova.png',
      coverUrl: null,
      accentColor: '#112233',
      isActive: false,
      // Pausa que JA venceu: a coluna fica com o fim, e o motivo velho junto.
      publicPausedUntil: HA_1_H,
      publicPauseReason: 'ontem lotou',
    },
  ];

  function comMarcas(settings?: {
    mainStorePausedUntil: Date | null;
    mainStorePauseReason: string | null;
  }) {
    const h = montar();
    h.prisma.brand.findMany.mockResolvedValue(MARCAS);
    h.prisma.branchSettings.findFirst.mockResolvedValue({
      publicStorePausedUntil: null,
      mainStorePausedUntil: null,
      mainStorePauseReason: null,
      ...settings,
    });
    return h;
  }

  async function noRelogio<T>(run: () => Promise<T>) {
    jest.useFakeTimers({
      now: AGORA,
      doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'],
    });
    try {
      return await run();
    } finally {
      jest.useRealTimers();
    }
  }

  it('marca sem conexao aparece em brands, com logo, capa e cor crus; desligada vem marcada, nao some', async () => {
    const { service } = comMarcas();
    const result = await noRelogio(() =>
      service.overview(DONO, {}, { seesMoney: true }),
    );
    expect(result.brands).toEqual([
      {
        id: 'dom',
        name: 'Dom Vitorio',
        logoUrl: 'https://cdn.example/dom-logo.webp',
        coverUrl: 'https://cdn.example/dom-capa.webp',
        accentColor: '#aa3322',
        isActive: true,
        publicPausedUntil: null,
        publicPauseReason: null,
      },
      {
        id: 'sabor',
        name: 'Sabor que Vicia',
        logoUrl: null,
        coverUrl: null,
        accentColor: null,
        isActive: true,
        publicPausedUntil: DAQUI_3_DIAS.toISOString(),
        publicPauseReason: 'reforma',
      },
      {
        id: 'nova',
        name: 'Marca Nova',
        logoUrl: '/uploads/nova.png',
        coverUrl: null,
        accentColor: '#112233',
        isActive: false,
        // Vencida: nula, e o motivo de ontem some junto.
        publicPausedUntil: null,
        publicPauseReason: null,
      },
    ]);
    // A marca nova nao ganhou cartao: os cartoes seguem um por conexao.
    expect(result.stores.map((store) => store.connection.brandId)).toEqual([
      'dom',
      'sabor',
      null,
      null,
    ]);
  });

  it('loja principal pausada sai em mainStore com o motivo; sem pausa viva, os dois nulos', async () => {
    const pausada = comMarcas({
      mainStorePausedUntil: DAQUI_40_MIN,
      mainStorePauseReason: 'lotados',
    });
    const result = await noRelogio(() =>
      pausada.service.overview(DONO, {}, { seesMoney: true }),
    );
    expect(result.mainStore).toEqual({
      pausedUntil: DAQUI_40_MIN.toISOString(),
      pauseReason: 'lotados',
    });

    const vencida = comMarcas({
      mainStorePausedUntil: HA_1_H,
      mainStorePauseReason: 'lotados',
    });
    const depois = await noRelogio(() =>
      vencida.service.overview(DONO, {}, { seesMoney: true }),
    );
    expect(depois.mainStore).toEqual({ pausedUntil: null, pauseReason: null });
  });

  it('a lente recorta brands: uuid so aquela marca (mesmo desligada), "none" nenhuma; mainStore vem sempre', async () => {
    const { service } = comMarcas({
      mainStorePausedUntil: DAQUI_40_MIN,
      mainStorePauseReason: null,
    });
    const soNova = await noRelogio(() =>
      service.overview(DONO, { brandId: 'nova' }, { seesMoney: true }),
    );
    expect(soNova.brands.map((brand) => brand.id)).toEqual(['nova']);
    expect(soNova.stores).toEqual([]);
    expect(soNova.mainStore.pausedUntil).toBe(DAQUI_40_MIN.toISOString());

    const soDom = await noRelogio(() =>
      service.overview(DONO, { brandId: 'dom' }, { seesMoney: true }),
    );
    expect(soDom.brands.map((brand) => brand.id)).toEqual(['dom']);

    const principal = await noRelogio(() =>
      service.overview(DONO, { brandId: 'none' }, { seesMoney: true }),
    );
    expect(principal.brands).toEqual([]);
    expect(principal.mainStore.pausedUntil).toBe(DAQUI_40_MIN.toISOString());

    const inexistente = await noRelogio(() =>
      service.overview(
        DONO,
        { brandId: '00000000-0000-4000-8000-000000000000' },
        { seesMoney: true },
      ),
    );
    expect(inexistente.brands).toEqual([]);
  });

  it('nenhuma consulta nova: uma leitura de marcas, uma de ajustes, so com mais colunas', async () => {
    const { service, prisma } = comMarcas();
    await noRelogio(() => service.overview(DONO, {}, { seesMoney: true }));
    expect(prisma.brand.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.branchSettings.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.branch.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.integrationConnection.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.channelOrderLink.groupBy).toHaveBeenCalledTimes(3);
    expect(prisma.channelOrderDispute.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.channelReview.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.integrationProductionGrant.findMany).toHaveBeenCalledTimes(1);
    // A de marcas e a de sempre: o mesmo escopo, sem relacao nem filtro novo.
    expect(prisma.brand.findMany).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-1', branchId: 'branch-1' },
      select: {
        id: true,
        name: true,
        logoUrl: true,
        coverUrl: true,
        accentColor: true,
        isActive: true,
        publicPausedUntil: true,
        publicPauseReason: true,
      },
      orderBy: [{ createdAt: 'asc' }],
    });
  });

  it('a parte antiga da resposta nao muda: as mesmas chaves no topo, no cartao e nos totais', async () => {
    const { service } = comMarcas();
    const result = await noRelogio(() =>
      service.overview(DONO, {}, { seesMoney: false }),
    );
    expect(Object.keys(result)).toEqual([
      'generatedAt',
      'day',
      'branchName',
      'branchPausedUntil',
      'stores',
      'totals',
      'brands',
      'mainStore',
    ]);
    for (const store of result.stores) {
      expect(Object.keys(store)).toEqual([
        'connection',
        'receiving',
        'partner',
        'publicStore',
        'today',
        'awaiting',
        'held',
        'disputes',
        'reviewsUnanswered',
        'grant',
      ]);
    }
    // O cartao da Sabor segue com a pausa da marca e o "no ar" de antes.
    expect(result.stores[1].publicStore).toEqual({
      pausedUntil: DAQUI_3_DIAS.toISOString(),
      branchPausedUntil: null,
      live: true,
    });
    // Sem `report.view`, nada de dinheiro, nem nas marcas (nao ha campo de valor).
    expect(result.totals.grossCents).toBeNull();
    expect(JSON.stringify(result.brands)).not.toMatch(/Cents/);
  });
});

describe('pauseAll: pausar (e reabrir) todas', () => {
  it('passa por cada marca, depois pela principal, e pausa SO a loja principal, nunca a filial', async () => {
    const { service, prisma, brands, audit } = montar();
    prisma.brand.findMany.mockResolvedValue([
      { id: 'dom', name: 'Dom Vitorio' },
      { id: 'sabor', name: 'Sabor que Vicia' },
    ]);
    const result = await service.pauseAll(DONO, {
      minutes: 40,
      reason: 'lotados',
    });
    const pausadas = brands.pauseBrand.mock.calls as Array<[unknown, string]>;
    expect(pausadas.map((call) => call[1])).toEqual(['dom', 'sabor']);
    expect(brands.pauseBrand).toHaveBeenCalledWith(DONO, 'dom', {
      minutes: 40,
      reason: 'lotados',
      partner: true,
      publicStore: true,
    });
    expect(brands.pauseMainStorePartners).toHaveBeenCalledWith(
      DONO,
      40,
      'lotados',
    );
    // A pausa gravada e a da loja PRINCIPAL; a da filial inteira fica como esta.
    expect(prisma.branchSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          mainStorePausedUntil: expect.any(Date) as unknown,
          mainStorePauseReason: 'lotados',
        }) as unknown,
      }),
    );
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'storefront.main_store_paused' }),
    );
    expect(result.stores.map((store) => store.brandId)).toEqual([
      null,
      'dom',
      'sabor',
    ]);
    expect(result.stores[0].pausedUntil).not.toBeNull();
    expect(result.stores.every((store) => store.error === null)).toBe(true);
  });

  it('so o parceiro: nenhum link e tocado', async () => {
    const { service, prisma, brands } = montar();
    prisma.brand.findMany.mockResolvedValue([
      { id: 'dom', name: 'Dom Vitorio' },
    ]);
    const result = await service.pauseAll(DONO, {
      minutes: 0,
      publicStore: false,
    });
    expect(prisma.branchSettings.upsert).not.toHaveBeenCalled();
    expect(brands.pauseBrand).toHaveBeenCalledWith(
      DONO,
      'dom',
      expect.objectContaining({ minutes: 0, publicStore: false }),
    );
    expect(brands.pauseMainStorePartners).toHaveBeenCalledWith(
      DONO,
      0,
      undefined,
    );
    expect(result.stores[0].pausedUntil).toBeNull();
  });

  it('target main: so a principal, sem passar pelas marcas', async () => {
    const { service, prisma, brands } = montar();
    const result = await service.pauseAll(DONO, {
      minutes: 30,
      target: 'main',
    });
    expect(prisma.brand.findMany).not.toHaveBeenCalled();
    expect(brands.pauseBrand).not.toHaveBeenCalled();
    expect(brands.pauseMainStorePartners).toHaveBeenCalledWith(
      DONO,
      30,
      undefined,
    );
    expect(result.target).toBe('main');
    expect(result.stores).toHaveLength(1);
  });

  // D1: "Loja online" da loja principal pausava junto o iFood e a 99Food sem
  // marca. Com `partner: false`, so o link e tocado, ao pausar e ao reabrir.
  it('partner false no alvo main: pausa so o link, sem interrupcao no parceiro', async () => {
    const { service, prisma, brands, audit } = montar();
    const result = await service.pauseAll(DONO, {
      minutes: 30,
      target: 'main',
      partner: false,
    });
    expect(brands.pauseMainStorePartners).not.toHaveBeenCalled();
    expect(brands.pauseBrand).not.toHaveBeenCalled();
    expect(prisma.branchSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          mainStorePausedUntil: expect.any(Date) as unknown,
        }) as unknown,
      }),
    );
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'storefront.main_store_paused' }),
    );
    expect(result.partner).toBe(false);
    expect(result.stores).toHaveLength(1);
    expect(result.stores[0].pausedUntil).not.toBeNull();
    expect(result.stores[0].partnerStores).toEqual([]);
  });

  it('partner false no alvo main: reabrir so o link, sem tentar despausar o parceiro', async () => {
    const { service, prisma, brands, audit } = montar();
    const result = await service.pauseAll(DONO, {
      minutes: 0,
      target: 'main',
      partner: false,
    });
    expect(brands.pauseMainStorePartners).not.toHaveBeenCalled();
    expect(prisma.branchSettings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          mainStorePausedUntil: null,
        }) as unknown,
      }),
    );
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'storefront.main_store_resumed' }),
    );
    expect(result.stores[0].pausedUntil).toBeNull();
    expect(result.stores[0].partnerStores).toEqual([]);
  });

  it('partner false em todas: cada marca vai com partner false', async () => {
    const { service, prisma, brands } = montar();
    prisma.brand.findMany.mockResolvedValue([
      { id: 'dom', name: 'Dom Vitorio' },
    ]);
    await service.pauseAll(DONO, { minutes: 20, partner: false });
    expect(brands.pauseBrand).toHaveBeenCalledWith(
      DONO,
      'dom',
      expect.objectContaining({ minutes: 20, partner: false }),
    );
    expect(brands.pauseMainStorePartners).not.toHaveBeenCalled();
  });

  it('partner ausente ou true: o comportamento de antes (o parceiro vai junto)', async () => {
    for (const partner of [undefined, true]) {
      const { service, brands } = montar();
      const result = await service.pauseAll(DONO, {
        minutes: 0,
        target: 'main',
        ...(partner === undefined ? {} : { partner }),
      });
      expect(brands.pauseMainStorePartners).toHaveBeenCalledWith(
        DONO,
        0,
        undefined,
      );
      expect(result.partner).toBe(true);
      expect(result.stores[0].partnerStores).toEqual([
        { publicId: 'pub-main', done: true },
      ]);
    }
  });

  it('a marca que falha fica na linha dela e as outras seguem', async () => {
    const { service, prisma, brands } = montar();
    prisma.brand.findMany.mockResolvedValue([
      { id: 'dom', name: 'Dom Vitorio' },
      { id: 'sabor', name: 'Sabor que Vicia' },
    ]);
    brands.pauseBrand.mockImplementationOnce(() =>
      Promise.reject(new NotFoundException('Marca nao encontrada')),
    );
    const result = await service.pauseAll(DONO, { minutes: 15 });
    expect(result.stores.map((store) => [store.brandId, store.error])).toEqual([
      [null, null],
      ['dom', 'Marca nao encontrada'],
      ['sabor', null],
    ]);
    expect(brands.pauseMainStorePartners).toHaveBeenCalled();
  });
});

describe('resumos por loja (espelho local)', () => {
  function comResumos(): Mocks {
    const h = montar();
    h.prisma.channelReview.groupBy = jest
      .fn()
      .mockResolvedValueOnce([
        // 10 avaliacoes, 5 com nota (media 4) e 2 avaliacoes com nota 2.
        {
          connectionId: 'conn-dom',
          _count: { _all: 10, rating: 5 },
          _avg: { rating: 4 },
        },
        {
          connectionId: 'conn-sabor',
          _count: { _all: 2, rating: 2 },
          _avg: { rating: 2 },
        },
      ])
      .mockResolvedValueOnce([
        { connectionId: 'conn-dom', _count: { _all: 3 } },
      ]);
    h.prisma.channelOrderLink.groupBy = jest.fn().mockResolvedValue([
      {
        connectionId: 'conn-dom',
        _count: { _all: 4 },
        _sum: {
          grossCents: 20_000,
          deliveryFeeCents: 1_000,
          commissionCents: 2_400,
          paymentFeeCents: 600,
          netCents: 17_000,
        },
      },
    ]);
    return h;
  }

  it('avaliacoes: a media total pesa pelas AVALIADAS, nao pelo total', async () => {
    const { service } = comResumos();
    const result = await service.reviewsSummary(DONO, { days: 30 });
    expect(
      result.stores.map((store) => [
        store.brandName,
        store.reviews,
        store.unanswered,
      ]),
    ).toEqual([
      ['Dom Vitorio', 10, 3],
      ['Sabor que Vicia', 2, 0],
      [null, 0, 0],
      [null, 0, 0],
    ]);
    // (4 x 5 + 2 x 2) / 7, e nao (4 x 10 + 2 x 2) / 12.
    expect(result.totals).toEqual({
      reviews: 12,
      averageRating: (4 * 5 + 2 * 2) / 7,
      unanswered: 3,
    });
  });

  it('repasse: soma por loja e total, com a marca cruzada em memoria', async () => {
    const { service, prisma } = comResumos();
    const result = await service.financeSummary(DONO, { brandId: 'dom' });
    expect(result.stores).toEqual([
      {
        publicId: 'pub-dom',
        provider: 'ifood',
        displayName: 'Dom Vitorio iFood',
        brandId: 'dom',
        brandName: 'Dom Vitorio',
        orders: 4,
        grossCents: 20_000,
        deliveryFeeCents: 1_000,
        commissionCents: 2_400,
        paymentFeeCents: 600,
        netCents: 17_000,
      },
    ]);
    expect(result.totals.netCents).toBe(17_000);
    // Sem relacao no select: a marca vem de uma consulta propria.
    const selecoes = prisma.integrationConnection.findMany.mock.calls as Array<
      [{ select: Record<string, unknown> }]
    >;
    expect(selecoes.every((call) => !('brand' in call[0].select))).toBe(true);
  });
});
