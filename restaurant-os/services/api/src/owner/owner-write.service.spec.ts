import { ConflictException, BadRequestException } from '@nestjs/common';
import { IntegrationConnectionStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { MerchantInterruption } from '../integrations/channel-merchant.service';
import { OwnerPublicStorePort } from './owner-public-store.port';
import type { StoreConnection, StoresInput } from './owner-stores.model';
import { WRITE_ERROR } from './owner-text';
import {
  OWNER_PAUSE_SCOPE,
  OWNER_REOPEN_SCOPE,
  OwnerWriteService,
} from './owner-write.service';
import type { OwnerCan } from './owner.types';

const NOW = Date.parse('2026-11-24T22:00:00.000Z');
const inMin = (minutes: number) =>
  new Date(NOW + minutes * 60_000).toISOString();
const BRAND = '11111111-1111-4111-8111-111111111111';
const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'dono@x.com',
} as JwtPayload;
const KEY = 'chave-12345678';

const ALL: OwnerCan = {
  sales: true,
  orders: true,
  menu: true,
  menuEdit: true,
  stores: true,
  storesPause: true,
  partnerPause: true,
  alerts: true,
  alertsAct: true,
  settings: true,
};

function connection(over: Partial<StoreConnection> = {}): StoreConnection {
  return {
    id: 'conn-1',
    publicId: 'pub-1',
    provider: 'ifood',
    brandId: BRAND,
    status: IntegrationConnectionStatus.ACTIVE,
    partner: {
      state: 'OPEN',
      pausedUntil: null,
      pauseDescription: null,
      reason: null,
    },
    interruptions: [],
    ...over,
  };
}

function storesInput(over: Partial<StoresInput> = {}): StoresInput {
  return {
    now: new Date(NOW),
    can: ALL,
    onlineEnabled: true,
    schedule: 'open',
    branchId: 'branch-1',
    branchName: 'Caserita',
    branchPausedUntil: null,
    mainPausedUntil: null,
    brands: [
      {
        id: BRAND,
        name: 'Dom Vitório',
        logoUrl: null,
        isActive: true,
        publicPausedUntil: null,
      },
    ],
    connections: [connection()],
    audit: [],
    userNames: new Map(),
    ...over,
  };
}

function setup(
  options: {
    input?: StoresInput;
    can?: OwnerCan;
    live?: MerchantInterruption[];
    closesAt?: Date | null;
  } = {},
) {
  const calls: string[] = [];
  const reader = {
    scope: () => ({ tenantId: 'tenant-1', branchId: 'branch-1' }),
    schedule: jest.fn(() =>
      Promise.resolve().then(() => ({
        state: 'open' as const,
        hasHours: options.closesAt !== null,
        opensAt: null,
        closesAt: options.closesAt === undefined ? null : options.closesAt,
      })),
    ),
    read: jest.fn(() =>
      Promise.resolve().then(() => options.input ?? storesInput()),
    ),
    timeZone: jest.fn(() => Promise.resolve().then(() => 'America/Sao_Paulo')),
  };
  const read = {
    canOf: jest.fn(() => options.can ?? ALL),
    release: () => ({ PUBLIC_STOREFRONT: true }),
    forgetHome: jest.fn(),
    storesView: jest.fn(() =>
      Promise.resolve().then(() => ({
        asOf: new Date(NOW).toISOString(),
        stores: [],
        closesAt: null,
      })),
    ),
  };
  const publicStore = {
    pauseBrandOnline: jest.fn((_u, _b, minutes: number) =>
      Promise.resolve().then(() => {
        calls.push(`online:${minutes}`);
        return { pausedUntil: minutes > 0 ? inMin(minutes) : null };
      }),
    ),
    pauseMainOnline: jest.fn((_u, minutes: number) =>
      Promise.resolve().then(() => {
        calls.push(`main-online:${minutes}`);
        return { pausedUntil: minutes > 0 ? inMin(minutes) : null };
      }),
    ),
    reopenAllOnline: jest.fn(() =>
      Promise.resolve().then(() => {
        calls.push('all-online:0');
      }),
    ),
  };
  const idempotency = {
    run: jest.fn((run: { handler: (c: { id: string }) => unknown }) =>
      Promise.resolve().then(() => run.handler({ id: 'cmd-1' })),
    ),
  };
  const merchant = {
    forget: jest.fn(),
    listInterruptions: jest.fn(() =>
      Promise.resolve().then(() => options.live ?? []),
    ),
    createInterruption: jest.fn(() =>
      Promise.resolve().then(() => {
        calls.push('create');
        return { id: 'int-new' };
      }),
    ),
    deleteInterruption: jest.fn((_u, _p, id: string) =>
      Promise.resolve().then(() => {
        calls.push(`delete:${id}`);
        return { removed: true };
      }),
    ),
  };
  const service = new OwnerWriteService(
    reader as never,
    read as never,
    publicStore as never,
    idempotency as never,
    merchant as never,
  );
  return { service, reader, read, publicStore, idempotency, merchant, calls };
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('pausar pelo app do dono', () => {
  it('D1: so a loja online -> so a escrita da loja online; o iFood nao e tocado', async () => {
    const { service, publicStore, merchant } = setup();
    const result = await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['online'], minutes: 60 },
      KEY,
    );
    expect(publicStore.pauseBrandOnline).toHaveBeenCalledWith(USER, BRAND, 60);
    expect(merchant.createInterruption).not.toHaveBeenCalled();
    expect(merchant.deleteInterruption).not.toHaveBeenCalled();
    expect(result.results).toEqual([
      {
        storeId: BRAND,
        channel: 'online',
        ok: true,
        state: 'paused',
        until: inMin(60),
        error: null,
      },
    ]);
  });

  it('D1: na loja sem marca, so a loja online tambem nao fecha o parceiro', async () => {
    const { service, publicStore, merchant } = setup({
      input: storesInput({
        brands: [],
        connections: [connection({ brandId: null })],
      }),
    });
    await service.pause(
      USER,
      [],
      { storeIds: ['main'], channels: ['online'], minutes: 30 },
      KEY,
    );
    expect(publicStore.pauseMainOnline).toHaveBeenCalledWith(USER, 30);
    expect(merchant.createInterruption).not.toHaveBeenCalled();
  });

  it('D1: so o iFood -> a loja online nao e tocada', async () => {
    const { service, publicStore, merchant } = setup();
    const result = await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['ifood'], minutes: 60 },
      KEY,
    );
    expect(publicStore.pauseBrandOnline).not.toHaveBeenCalled();
    expect(merchant.createInterruption).toHaveBeenCalledWith(USER, 'pub-1', {
      description: 'Pausa pelo MaWall',
      minutes: 60,
    });
    expect(result.results[0]).toMatchObject({
      channel: 'ifood',
      ok: true,
      state: 'paused',
      until: inMin(60),
    });
  });

  it('D4: prolongar cria a pausa nova ANTES de apagar a curta (nossa)', async () => {
    const { service, calls } = setup({
      live: [
        {
          id: 'int-short',
          description: 'Pausa pelo MaWall',
          start: inMin(-10),
          end: inMin(20),
        },
      ],
    });
    const result = await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['ifood'], minutes: 120 },
      KEY,
    );
    expect(calls).toEqual(['create', 'delete:int-short']);
    expect(result.results[0]).toMatchObject({ ok: true, until: inMin(120) });
  });

  it('D4: o parceiro recusa a sobreposicao -> a curta fica, nada e apagado, a linha diz', async () => {
    const { service, merchant } = setup({
      live: [
        {
          id: 'int-short',
          description: 'Pausa pelo MaWall',
          start: inMin(-10),
          end: inMin(20),
        },
      ],
    });
    merchant.createInterruption.mockRejectedValueOnce(
      new ConflictException({
        code: 'IFOOD_INTERRUPTION_OVERLAP',
        message: 'x',
      }),
    );
    const result = await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['ifood'], minutes: 120 },
      KEY,
    );
    expect(merchant.deleteInterruption).not.toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({
      ok: false,
      state: 'paused',
      until: inMin(20),
      error: { code: 'IFOOD_INTERRUPTION_OVERLAP' },
    });
    expect(result.results[0].error?.message).toContain('segue pausada até');
  });

  it('D4: pausa de FORA mais curta nunca e apagada, nem depois de criar a nossa', async () => {
    const { service, merchant } = setup({
      live: [
        {
          id: 'int-ext',
          description: 'Falta de entregador',
          start: inMin(-10),
          end: inMin(20),
        },
      ],
    });
    await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['ifood'], minutes: 120 },
      KEY,
    );
    expect(merchant.createInterruption).toHaveBeenCalled();
    expect(merchant.deleteInterruption).not.toHaveBeenCalled();
  });

  it('pausa viva que ja cobre o pedido: nada e escrito', async () => {
    const { service, merchant } = setup({
      live: [
        {
          id: 'int-long',
          description: 'Pausa pelo MaWall',
          start: inMin(-10),
          end: inMin(240),
        },
      ],
    });
    const result = await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['ifood'], minutes: 60 },
      KEY,
    );
    expect(merchant.createInterruption).not.toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({ ok: true, until: inMin(240) });
  });

  it('loja fechada pelo parceiro: nao se pausa por cima', async () => {
    const { service, merchant } = setup({
      input: storesInput({
        connections: [
          connection({
            partner: {
              state: 'CLOSED',
              pausedUntil: null,
              pauseDescription: null,
              reason: 'CLOSED',
            },
          }),
        ],
      }),
    });
    const result = await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['ifood'], minutes: 60 },
      KEY,
    );
    expect(merchant.createInterruption).not.toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({
      ok: false,
      state: 'closed',
      error: {
        code: 'PARTNER_CLOSED',
        message: WRITE_ERROR.partnerClosed('ifood'),
      },
    });
  });

  it('permissao negada no parceiro: linha FORBIDDEN e nenhuma chamada a ele; o resto segue', async () => {
    const { service, merchant, publicStore } = setup({
      can: { ...ALL, partnerPause: false },
    });
    const result = await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['online', 'ifood'], minutes: 60 },
      KEY,
    );
    expect(merchant.createInterruption).not.toHaveBeenCalled();
    expect(publicStore.pauseBrandOnline).toHaveBeenCalled();
    expect(
      result.results.map((row) => [
        row.channel,
        row.ok,
        row.error?.code ?? null,
      ]),
    ).toEqual([
      ['online', true, null],
      ['ifood', false, 'FORBIDDEN'],
    ]);
  });

  it('uma falha nao derruba o que ja deu certo', async () => {
    const { service, merchant } = setup();
    merchant.createInterruption.mockRejectedValueOnce(
      new BadRequestException({
        code: 'NINETYNINE_FOOD_RATE_LIMIT',
        message: 'x',
      }),
    );
    const result = await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['online', 'ifood'], minutes: 60 },
      KEY,
    );
    expect(result.results[0].ok).toBe(true);
    expect(result.results[1]).toMatchObject({
      ok: false,
      state: 'open',
      error: { code: 'NINETYNINE_FOOD_RATE_LIMIT' },
    });
  });

  it('canal que a loja nao tem nao vira linha; loja que nao existe vira', async () => {
    const { service } = setup();
    const result = await service.pause(
      USER,
      [],
      {
        storeIds: [BRAND, '33333333-3333-4333-8333-333333333333'],
        channels: ['ninetynine', 'online'],
        minutes: 30,
      },
      KEY,
    );
    expect(
      result.results.map((row) => [row.storeId, row.channel, row.ok]),
    ).toEqual([
      [BRAND, 'online', true],
      ['33333333-3333-4333-8333-333333333333', 'online', false],
      ['33333333-3333-4333-8333-333333333333', 'ninetynine', false],
    ]);
  });

  it('"ate fechar hoje" usa o fechamento da agenda', async () => {
    const { service, publicStore } = setup({
      closesAt: new Date(NOW + 95 * 60_000 + 10_000),
    });
    await service.pause(
      USER,
      [],
      { storeIds: [BRAND], channels: ['online'], untilClose: true },
      KEY,
    );
    expect(publicStore.pauseBrandOnline).toHaveBeenCalledWith(USER, BRAND, 96);
  });

  it('"ate fechar hoje" sem horario cadastrado responde 400 com a frase', async () => {
    const { service, idempotency } = setup({ closesAt: null });
    await expect(
      service.pause(
        USER,
        [],
        { storeIds: [BRAND], channels: ['online'], untilClose: true },
        KEY,
      ),
    ).rejects.toMatchObject({
      response: { code: 'OWNER_PAUSE_NO_CLOSING_TIME' },
    });
    expect(idempotency.run).not.toHaveBeenCalled();
  });

  it('prazo obrigatorio: nem minutos nem "ate fechar" -> 400', async () => {
    const { service } = setup();
    await expect(
      service.pause(USER, [], { storeIds: [BRAND], channels: ['online'] }, KEY),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('roda no kernel de idempotencia de dominio com a chave e o escopo', async () => {
    const { service, idempotency, read } = setup();
    const dto = {
      storeIds: [BRAND],
      channels: ['online' as const],
      minutes: 60,
    };
    await service.pause(USER, [], dto, KEY);
    expect(idempotency.run).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        scope: OWNER_PAUSE_SCOPE,
        key: KEY,
        request: dto,
      }),
    );
    expect(read.forgetHome).toHaveBeenCalledWith('tenant-1', 'branch-1');
  });
});

describe('reabrir pelo app do dono', () => {
  it('D3: apaga so a pausa do MaWall; a de fora fica e a linha diz ate quando', async () => {
    const { service, merchant } = setup({
      input: storesInput({
        connections: [
          connection({
            partner: {
              state: 'PAUSED',
              pausedUntil: inMin(300),
              pauseDescription: 'Reforma',
              reason: null,
            },
          }),
        ],
      }),
      live: [
        {
          id: 'int-ours',
          description: 'Pausa pelo MaWall',
          start: inMin(-10),
          end: inMin(50),
        },
        {
          id: 'int-ext',
          description: 'Reforma',
          start: inMin(-60),
          end: inMin(300),
        },
      ],
    });
    const result = await service.reopen(
      USER,
      [],
      { storeIds: [BRAND], channels: ['ifood'] },
      KEY,
    );
    expect(merchant.deleteInterruption).toHaveBeenCalledTimes(1);
    expect(merchant.deleteInterruption).toHaveBeenCalledWith(
      USER,
      'pub-1',
      'int-ours',
    );
    expect(result.results[0]).toMatchObject({
      ok: false,
      state: 'paused',
      until: inMin(300),
      error: {
        code: 'PAUSED_OUTSIDE',
        message: WRITE_ERROR.pausedOutside('ifood'),
      },
    });
  });

  it('D3: pausa de penalidade do parceiro nunca e apagada', async () => {
    const { service, merchant } = setup({
      input: storesInput({
        connections: [
          connection({
            partner: {
              state: 'PAUSED',
              pausedUntil: inMin(30),
              pauseDescription: 'Pausa pelo MaWall',
              reason: null,
            },
          }),
        ],
      }),
      live: [
        {
          id: 'int-pen',
          description: 'Pausa pelo MaWall',
          start: inMin(-10),
          end: inMin(30),
          reopenable: false,
        },
      ],
    });
    await service.reopen(
      USER,
      [],
      { storeIds: [BRAND], channels: ['ifood'] },
      KEY,
    );
    expect(merchant.deleteInterruption).not.toHaveBeenCalled();
  });

  it('reabre a pausa criada ha segundos que a lista do parceiro ainda nao mostra (id da auditoria)', async () => {
    const { service, merchant } = setup({
      input: storesInput({
        audit: [
          {
            action: 'channel_merchant.interruption_created',
            entity: 'IntegrationConnection',
            entityId: 'conn-1',
            userId: 'user-1',
            after: { interruptionId: 'int-just', end: inMin(60) },
            createdAt: new Date(NOW - 5_000),
          },
        ],
      }),
      live: [],
    });
    const result = await service.reopen(
      USER,
      [],
      { storeIds: [BRAND], channels: ['ifood'] },
      KEY,
    );
    expect(merchant.deleteInterruption).toHaveBeenCalledWith(
      USER,
      'pub-1',
      'int-just',
    );
    expect(result.results[0]).toMatchObject({ ok: true, state: 'open' });
  });

  it('D1: reabrir so a loja online nao toca o iFood', async () => {
    const { service, merchant, publicStore } = setup({
      input: storesInput({
        brands: [
          {
            id: BRAND,
            name: 'Dom Vitório',
            logoUrl: null,
            isActive: true,
            publicPausedUntil: new Date(NOW + 30 * 60_000),
          },
        ],
      }),
    });
    const result = await service.reopen(
      USER,
      [],
      { storeIds: [BRAND], channels: ['online'] },
      KEY,
    );
    expect(publicStore.pauseBrandOnline).toHaveBeenCalledWith(USER, BRAND, 0);
    expect(merchant.listInterruptions).not.toHaveBeenCalled();
    expect(merchant.deleteInterruption).not.toHaveBeenCalled();
    expect(result.results[0]).toMatchObject({ ok: true, state: 'open' });
  });

  it('pausa de todas as lojas online so sai quando o pedido cobre todas', async () => {
    const branchPause = new Date(NOW + 30 * 60_000);
    const two = storesInput({
      branchPausedUntil: branchPause,
      brands: [
        {
          id: BRAND,
          name: 'Dom Vitório',
          logoUrl: null,
          isActive: true,
          publicPausedUntil: null,
        },
        {
          id: '44444444-4444-4444-8444-444444444444',
          name: 'Sabor',
          logoUrl: null,
          isActive: true,
          publicPausedUntil: null,
        },
      ],
    });
    const one = setup({ input: two });
    const partial = await one.service.reopen(
      USER,
      [],
      { storeIds: [BRAND], channels: ['online'] },
      KEY,
    );
    expect(one.publicStore.reopenAllOnline).not.toHaveBeenCalled();
    expect(partial.results[0]).toMatchObject({
      ok: false,
      error: { code: 'BRANCH_PAUSE' },
    });

    const all = setup({ input: two });
    const full = await all.service.reopen(
      USER,
      [],
      {
        storeIds: [BRAND, '44444444-4444-4444-8444-444444444444'],
        channels: ['online'],
      },
      KEY,
    );
    expect(all.publicStore.reopenAllOnline).toHaveBeenCalledTimes(1);
    expect(full.results.every((row) => row.ok)).toBe(true);
  });

  it('usa o escopo proprio do reabrir', async () => {
    const { service, idempotency } = setup();
    await service.reopen(
      USER,
      [],
      { storeIds: [BRAND], channels: ['online'] },
      KEY,
    );
    expect(idempotency.run).toHaveBeenCalledWith(
      expect.objectContaining({ scope: OWNER_REOPEN_SCOPE }),
    );
  });
});

describe('a porta da loja online', () => {
  it('chama as escritas da loja publica SEMPRE com partner:false', async () => {
    const pauseAll = jest.fn(() =>
      Promise.resolve().then(() => ({
        stores: [{ pausedUntil: '2026-11-24T23:00:00.000Z' }],
      })),
    );
    const pauseBrand = jest.fn(() =>
      Promise.resolve().then(() => ({ pausedUntil: null })),
    );
    const pausePublicStore = jest.fn(() =>
      Promise.resolve().then(() => undefined),
    );
    const byClass = new Map<unknown, unknown>();
    const moduleRef = {
      get: (type: { name: string }) => byClass.get(type.name),
    };
    byClass.set('StorefrontStoresService', { pauseAll });
    byClass.set('StorefrontBrandsService', { pauseBrand });
    byClass.set('StorefrontAdminService', { pausePublicStore });
    const port = new OwnerPublicStorePort(moduleRef as never);
    await port.pauseMainOnline(USER, 60);
    await port.pauseBrandOnline(USER, BRAND, 0);
    await port.reopenAllOnline(USER);
    expect(pauseAll).toHaveBeenCalledWith(USER, {
      minutes: 60,
      target: 'main',
      publicStore: true,
      partner: false,
    });
    expect(pauseBrand).toHaveBeenCalledWith(USER, BRAND, {
      minutes: 0,
      partner: false,
      publicStore: true,
    });
    expect(pausePublicStore).toHaveBeenCalledWith(USER, 0);
  });
});
