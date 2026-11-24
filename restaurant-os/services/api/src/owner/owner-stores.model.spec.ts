import { IntegrationConnectionStatus } from '@prisma/client';
import {
  buildStores,
  sellingCount,
  storeFrames,
  storeIssues,
  type StoreConnection,
  type StoresInput,
} from './owner-stores.model';
import { NOTE } from './owner-text';
import type { OwnerCan } from './owner.types';

const NOW = new Date('2026-11-24T22:00:00.000Z');
const inMin = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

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

const BRAND_A = '11111111-1111-4111-8111-111111111111';
const BRAND_OFF = '22222222-2222-4222-8222-222222222222';

function connection(over: Partial<StoreConnection>): StoreConnection {
  return {
    id: 'conn-1',
    publicId: 'pub-1',
    provider: 'ifood',
    brandId: BRAND_A,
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

function input(over: Partial<StoresInput> = {}): StoresInput {
  return {
    now: NOW,
    can: ALL,
    onlineEnabled: true,
    schedule: 'open',
    branchId: 'branch-1',
    branchName: 'Caserita',
    branchPausedUntil: null,
    mainPausedUntil: null,
    brands: [
      {
        id: BRAND_A,
        name: 'Dom Vitório',
        logoUrl: 'https://cdn/logo.png',
        isActive: true,
        publicPausedUntil: null,
      },
    ],
    connections: [connection({})],
    audit: [],
    userNames: new Map(),
    ...over,
  };
}

describe('matriz loja x canal do app do dono', () => {
  it('devolve exatamente as chaves do contrato em cada canal', () => {
    const [store] = buildStores(input());
    expect(Object.keys(store).sort()).toEqual(
      ['channels', 'id', 'logoUrl', 'name'].sort(),
    );
    for (const channel of store.channels) {
      expect(Object.keys(channel).sort()).toEqual(
        [
          'byName',
          'canPause',
          'canReopen',
          'key',
          'note',
          'since',
          'state',
          'until',
        ].sort(),
      );
    }
    expect(store.channels.map((channel) => channel.key)).toEqual([
      'online',
      'ifood',
    ]);
  });

  it('so lista canal conectado: sem 99Food ligada, nao ha linha de 99Food', () => {
    const [store] = buildStores(input());
    expect(store.channels.some((channel) => channel.key === 'ninetynine')).toBe(
      false,
    );
  });

  it('loja online pausada traz quem e quando SO pela auditoria', () => {
    const until = inMin(30);
    const stores = buildStores(
      input({
        brands: [
          {
            id: BRAND_A,
            name: 'Dom Vitório',
            logoUrl: null,
            isActive: true,
            publicPausedUntil: until,
          },
        ],
        audit: [
          {
            action: 'storefront.brand_paused',
            entity: 'Brand',
            entityId: BRAND_A,
            userId: 'user-9',
            after: { until: until.toISOString(), minutes: 30 },
            createdAt: inMin(-5),
          },
        ],
        userNames: new Map([['user-9', 'Luiz']]),
      }),
    );
    const online = stores[0].channels[0];
    expect(online).toMatchObject({
      state: 'paused',
      until: until.toISOString(),
      since: inMin(-5).toISOString(),
      byName: 'Luiz',
      canReopen: true,
    });
  });

  it('sem linha de auditoria que case, `since` e `byName` ficam nulos (nunca "por voce")', () => {
    const until = inMin(30);
    const stores = buildStores(
      input({
        brands: [
          {
            id: BRAND_A,
            name: 'Dom Vitório',
            logoUrl: null,
            isActive: true,
            publicPausedUntil: until,
          },
        ],
        audit: [
          {
            action: 'storefront.brand_paused',
            entity: 'Brand',
            entityId: BRAND_A,
            userId: 'user-9',
            // Outra pausa (outro fim): nao prova esta.
            after: { until: inMin(90).toISOString() },
            createdAt: inMin(-50),
          },
        ],
        userNames: new Map([['user-9', 'Luiz']]),
      }),
    );
    expect(stores[0].channels[0]).toMatchObject({ since: null, byName: null });
  });

  it('pausa do parceiro feita FORA do MaWall: sem reabrir daqui, com a frase e o inicio que o parceiro deu', () => {
    const stores = buildStores(
      input({
        connections: [
          connection({
            partner: {
              state: 'PAUSED',
              pausedUntil: inMin(60).toISOString(),
              pauseDescription: 'Falta de entregador',
              reason: null,
            },
            interruptions: [
              {
                id: 'int-ext',
                description: 'Falta de entregador',
                start: inMin(-10).toISOString(),
                end: inMin(60).toISOString(),
              },
            ],
          }),
        ],
      }),
    );
    const ifood = stores[0].channels[1];
    expect(ifood).toMatchObject({
      key: 'ifood',
      state: 'paused',
      since: inMin(-10).toISOString(),
      byName: null,
      canPause: false,
      canReopen: false,
      note: NOTE.pausedOutside('ifood'),
    });
  });

  it('pausa do parceiro criada pelo app (auditoria da conexao) pode ser reaberta e diz quem', () => {
    const stores = buildStores(
      input({
        connections: [
          connection({
            partner: {
              state: 'PAUSED',
              pausedUntil: inMin(60).toISOString(),
              pauseDescription: 'Motivo digitado',
              reason: null,
            },
            interruptions: [
              {
                id: 'int-ours',
                description: 'Motivo digitado',
                start: inMin(-1).toISOString(),
                end: inMin(60).toISOString(),
              },
            ],
          }),
        ],
        audit: [
          {
            action: 'channel_merchant.interruption_created',
            entity: 'IntegrationConnection',
            entityId: 'conn-1',
            userId: 'user-9',
            after: { interruptionId: 'int-ours' },
            createdAt: inMin(-1),
          },
        ],
        userNames: new Map([['user-9', 'Luiz']]),
      }),
    );
    expect(stores[0].channels[1]).toMatchObject({
      state: 'paused',
      canReopen: true,
      canPause: true,
      byName: 'Luiz',
      note: null,
    });
  });

  it('loja fechada pelo proprio parceiro nao oferece pausar nem reabrir', () => {
    const stores = buildStores(
      input({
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
    );
    expect(stores[0].channels[1]).toMatchObject({
      state: 'closed',
      canPause: false,
      canReopen: false,
      note: NOTE.partnerClosed('ifood'),
    });
  });

  it('99Food: a frase de que ela so fecha ate reabrir', () => {
    const stores = buildStores(
      input({
        connections: [connection({ provider: 'ninetynine-food' })],
      }),
    );
    expect(stores[0].channels[1]).toMatchObject({
      key: 'ninetynine',
      state: 'open',
      note: NOTE.ninetynineNoDeadline,
    });
  });

  it('sem a permissao do parceiro, o canal so se ve', () => {
    const stores = buildStores(input({ can: { ...ALL, partnerPause: false } }));
    expect(stores[0].channels[1]).toMatchObject({
      canPause: false,
      canReopen: false,
      note: NOTE.partnerNotAllowed('ifood'),
    });
  });

  it('conexao desligada vira `offline`, nunca "aberta"', () => {
    const stores = buildStores(
      input({
        connections: [
          connection({
            status: IntegrationConnectionStatus.PAUSED,
            partner: {
              state: 'UNKNOWN',
              pausedUntil: null,
              pauseDescription: null,
              reason: 'CONNECTION_NOT_LIVE',
            },
          }),
        ],
      }),
    );
    expect(stores[0].channels[1].state).toBe('offline');
  });

  it('loja online fora do horario e `closed`', () => {
    const stores = buildStores(input({ schedule: 'closed' }));
    expect(stores[0].channels[0]).toMatchObject({
      state: 'closed',
      note: NOTE.onlineOutsideHours,
    });
  });

  it('ordem: marcas ligadas, a loja sem marca (quando existe) e as desligadas no fim', () => {
    const data = input({
      brands: [
        {
          id: BRAND_A,
          name: 'Dom Vitório',
          logoUrl: null,
          isActive: true,
          publicPausedUntil: null,
        },
        {
          id: BRAND_OFF,
          name: 'Velha',
          logoUrl: null,
          isActive: false,
          publicPausedUntil: null,
        },
      ],
      connections: [
        connection({}),
        connection({ id: 'c2', publicId: 'p2', brandId: null }),
      ],
    });
    const stores = buildStores(data);
    expect(stores.map((store) => store.id)).toEqual([
      BRAND_A,
      'main',
      BRAND_OFF,
    ]);
    expect(stores[1].name).toBe('Caserita');
    const off = stores[2];
    expect(off.channels[0]).toMatchObject({
      state: 'offline',
      canPause: false,
      note: NOTE.onlineOff,
    });
    // A desligada nao conta nem vira problema do inicio.
    const frames = storeFrames(data);
    expect(sellingCount(stores, frames)).toEqual({ total: 2, selling: 2 });
    expect(storeIssues(stores, frames)).toEqual([]);
  });

  it('os problemas do inicio sao os canais ligados que nao estao vendendo', () => {
    const data = input({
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
    });
    const stores = buildStores(data);
    expect(storeIssues(stores, storeFrames(data))).toEqual([
      {
        storeId: BRAND_A,
        storeName: 'Dom Vitório',
        channel: 'ifood',
        state: 'closed',
        until: null,
        since: null,
        byName: null,
      },
    ]);
  });
});
