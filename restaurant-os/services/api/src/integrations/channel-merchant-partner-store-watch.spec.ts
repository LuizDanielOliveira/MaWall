import { ForbiddenException } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import {
  partnerStoreReader,
  unregisterPartnerStoreReader,
} from '../operational-alerts/partner-store-watch';
import {
  BRAND_OFF_INTERRUPTION_DESCRIPTION,
  BRAND_PAUSE_INTERRUPTION_DESCRIPTION,
} from '../public-store/storefront-brands.service';
import { partnerStateOf } from '../public-store/storefront-stores.service';
import {
  ChannelMerchantService,
  MAWALL_PAUSE_DESCRIPTIONS,
  PARTNER_STORE_WATCH_FAILURE_BACKOFF_MS,
  PARTNER_STORE_WATCH_MAX_AGE_MS,
  partnerStoreVerdict,
  type MerchantInterruption,
  type MerchantOperationState,
} from './channel-merchant.service';

/**
 * O LEITOR DO VIGIA (app do dono, S2): o motor de alertas pergunta, sem
 * usuario, o estado de cada loja no parceiro. O que se prova aqui e o que
 * custaria caro se errasse: chamada a mais ao parceiro (taxa de uso do iFood),
 * pausa nossa confundida com pausa de fora (alerta falso no celular do dono) e
 * a copia da regra da central por loja divergindo da original.
 */

type AnyRecord = Record<string, any>;

const T0 = Date.parse('2026-11-20T15:00:00.000Z');
const SCOPE = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  publicIds: ['public-1'],
};
const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;
const CONNECTION = {
  id: 'conn-1',
  publicId: 'public-1',
  provider: 'ifood',
  brandId: 'brand-dom',
  adapterVersion: 1,
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  secretRef: null,
  config: { merchantId: 'merchant-1' },
};
const OPEN_STATUS = [
  {
    operation: 'DELIVERY',
    state: 'OK',
    available: true,
    validations: [{ id: 'is-connected', state: 'OK' }],
  },
];
const CLOSED_STATUS = [
  {
    operation: 'DELIVERY',
    state: 'CLOSED',
    available: false,
    validations: [
      { id: 'is-connected', state: 'OK', message: 'Loja conectada' },
      {
        id: 'opening-hours',
        state: 'CLOSED',
        message: 'Fora do horário de funcionamento',
      },
    ],
  },
];

function build(adapter: AnyRecord, trail: AnyRecord[] = []) {
  const connections = {
    assertManagementScope: jest.fn<void, [unknown]>(),
    findScoped: jest.fn(() => Promise.resolve(CONNECTION)),
    context: jest.fn(() => ({ connectionId: 'conn-1' })),
  };
  const audit: AnyRecord = {
    create: jest.fn(() => Promise.resolve({})),
    findMany: jest.fn(() => Promise.resolve(trail)),
  };
  const service = new ChannelMerchantService(
    connections as never,
    { get: jest.fn(() => adapter) } as never,
    audit as never,
    { assert: jest.fn() } as never,
  );
  service.onModuleInit();
  return { service, connections, audit };
}

/** O leitor como o motor o ve: o registro de processo, sem o servico na mao. */
function read() {
  const reader = partnerStoreReader();
  if (!reader) throw new Error('leitor nao registrado');
  return reader(SCOPE);
}

let now = T0;
beforeEach(() => {
  now = T0;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
  jest.restoreAllMocks();
  const registered = partnerStoreReader();
  if (registered) unregisterPartnerStoreReader(registered);
});

describe('vigia da loja no parceiro (leitor do ChannelMerchantService)', () => {
  it('registra no boot e le sem usuario: loja aberta e OPEN, sem ler as pausas', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(OPEN_STATUS)),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    const { connections } = build(adapter);
    const [reading] = await read();
    expect(reading).toEqual({
      connectionPublicId: 'public-1',
      provider: 'ifood',
      brandId: 'brand-dom',
      state: 'OPEN',
      reason: null,
      pausedUntil: null,
      pausedByUs: false,
    });
    // O escopo vem do motor (tenant e filial), nunca de um JwtPayload.
    expect(connections.findScoped).toHaveBeenCalledWith(
      'tenant-1',
      'branch-1',
      'public-1',
    );
    expect(adapter.listInterruptions).not.toHaveBeenCalled();
  });

  it('dois ciclos dentro do cache nao chamam o parceiro duas vezes', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(CLOSED_STATUS)),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    build(adapter);
    await read();
    now += 10_000;
    await read();
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(1);
  });

  it('divide o cache com o painel: o GET da tela de 10 s atras serve ao vigia', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(OPEN_STATUS)),
    };
    const { service } = build(adapter);
    await service.status(USER, 'public-1');
    now += 10_000;
    const [reading] = await read();
    expect(reading.state).toBe('OPEN');
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
  });

  it('fechada sem pausa e CLOSED com a frase do parceiro como motivo', async () => {
    build({
      fetchMerchantStatus: jest.fn(() => Promise.resolve(CLOSED_STATUS)),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    });
    const [reading] = await read();
    expect(reading.state).toBe('CLOSED');
    expect(reading.reason).toBe('Fora do horário de funcionamento');
  });

  it('pausa com a descricao-base do MaWall e nossa, sem precisar da auditoria', async () => {
    const { audit } = build({
      fetchMerchantStatus: jest.fn(() => Promise.resolve(CLOSED_STATUS)),
      listInterruptions: jest.fn(() =>
        Promise.resolve([
          {
            id: 'p-1',
            description: 'Pausa pelo MaWall: chuva forte',
            start: '2026-11-20T14:50:00.000Z',
            end: '2026-11-20T15:30:00.000Z',
          },
        ]),
      ),
    });
    const [reading] = await read();
    expect(reading).toEqual(
      expect.objectContaining({
        state: 'PAUSED',
        pausedByUs: true,
        pausedUntil: '2026-11-20T15:30:00.000Z',
        reason: 'Pausa pelo MaWall: chuva forte',
      }),
    );
    expect(audit.findMany).not.toHaveBeenCalled();
  });

  it('pausa de Integracoes (motivo livre) e nossa quando a ultima linha da trilha com aquele id e a criacao', async () => {
    const pause = {
      id: 'p-9',
      description: 'Sem gás',
      start: '2026-11-20T14:50:00.000Z',
      end: '2026-11-20T15:30:00.000Z',
    };
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(CLOSED_STATUS)),
      listInterruptions: jest.fn(() => Promise.resolve([pause])),
    };
    const { audit } = build(adapter, [
      {
        action: 'channel_merchant.interruption_created',
        after: { interruptionId: 'p-9' },
      },
    ]);
    const [ours] = await read();
    expect(ours.pausedByUs).toBe(true);
    expect(audit.findMany).toHaveBeenCalledWith('tenant-1', 'branch-1', {
      entity: 'IntegrationConnection',
      entityId: 'conn-1',
      action: 'channel_merchant.interruption_',
      limit: 20,
    });
  });

  it('a mesma pausa de id fixo (99Food) depois de uma reabertura nossa e de fora', async () => {
    build(
      {
        fetchMerchantStatus: jest.fn(() => Promise.resolve(CLOSED_STATUS)),
        listInterruptions: jest.fn(() =>
          Promise.resolve([
            {
              id: 'closed',
              description: 'Loja fechada na 99Food ate reabrir',
              start: null,
              end: null,
            },
          ]),
        ),
      },
      [
        {
          action: 'channel_merchant.interruption_removed',
          after: { interruptionId: 'closed' },
        },
        {
          action: 'channel_merchant.interruption_created',
          after: { interruptionId: 'closed' },
        },
      ],
    );
    const [reading] = await read();
    expect(reading.state).toBe('PAUSED');
    expect(reading.pausedByUs).toBe(false);
    expect(reading.pausedUntil).toBeNull();
  });

  it('erro do parceiro vira UNKNOWN e o vigia so volta ao parceiro depois do piso', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() =>
        Promise.reject(
          Object.assign(new Error('x'), { code: 'IFOOD_FORBIDDEN' }),
        ),
      ),
    };
    const { service } = build(adapter);
    const [first] = await read();
    expect(first).toEqual(
      expect.objectContaining({ state: 'UNKNOWN', reason: 'IFOOD_FORBIDDEN' }),
    );
    // Um ciclo do motor depois: a falha de 1 min atras ainda vale como leitura.
    now += 60_000;
    const [second] = await read();
    expect(second).toEqual(
      expect.objectContaining({ state: 'UNKNOWN', reason: 'IFOOD_FORBIDDEN' }),
    );
    // Mesmo com o cache apagado (uma escrita por outro caminho), o piso segura.
    service.forget('tenant-1', 'conn-1');
    now += 60_000;
    const [third] = await read();
    expect(third.reason).toBe('WATCH_BACKOFF');
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);

    now += PARTNER_STORE_WATCH_FAILURE_BACKOFF_MS;
    await read();
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);
  });

  it('cinco ciclos seguidos de 60 s com a loja aberta: UMA chamada ao parceiro', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(OPEN_STATUS)),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    build(adapter);
    for (let cycle = 0; cycle < 5; cycle += 1) {
      const [reading] = await read();
      expect(reading.state).toBe('OPEN');
      now += 60_000;
    }
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
    expect(adapter.listInterruptions).not.toHaveBeenCalled();
  });

  it('passados 5 min da ultima leitura, o vigia chama de novo', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(OPEN_STATUS)),
    };
    build(adapter);
    await read();
    now += PARTNER_STORE_WATCH_MAX_AGE_MS - 1;
    await read();
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
    now += 1;
    await read();
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);
  });

  it('leitura fresca do painel (loja reaberta pela tela) e reaproveitada pelo vigia, sem chamar', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn<Promise<unknown>, []>(() =>
        Promise.resolve(CLOSED_STATUS),
      ),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    const { service } = build(adapter);
    const [closed] = await read();
    expect(closed.state).toBe('CLOSED');
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);

    // Dois minutos depois o dono reabre pela tela; o GET seguinte do painel
    // (cache dele de 30 s ja vencido) traz a loja aberta.
    now += 120_000;
    adapter.fetchMerchantStatus.mockImplementation(() =>
      Promise.resolve(OPEN_STATUS),
    );
    await service.status(USER, 'public-1');
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);

    // O ciclo seguinte do motor ve a loja aberta sem uma chamada a mais.
    now += 60_000;
    const [reopened] = await read();
    expect(reopened.state).toBe('OPEN');
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);
  });

  it('loja fechada segue fechada entre leituras: 5 ciclos, uma chamada de status e uma de pausas', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(CLOSED_STATUS)),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    build(adapter);
    for (let cycle = 0; cycle < 5; cycle += 1) {
      const [reading] = await read();
      expect(reading.state).toBe('CLOSED');
      now += 60_000;
    }
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(1);
  });

  it('pausa reaproveitada que acabou no intervalo nao conta mais como pausa', async () => {
    build({
      fetchMerchantStatus: jest.fn(() => Promise.resolve(CLOSED_STATUS)),
      listInterruptions: jest.fn(() =>
        Promise.resolve([
          {
            id: 'p-1',
            description: 'Falta de entregador',
            start: '2026-11-20T14:50:00.000Z',
            end: '2026-11-20T15:02:00.000Z',
          },
        ]),
      ),
    });
    const [paused] = await read();
    expect(paused.state).toBe('PAUSED');
    now += 3 * 60_000;
    const [after] = await read();
    expect(after.state).toBe('CLOSED');
  });

  it('o piso do vigia nao vale para o painel', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() =>
        Promise.reject(Object.assign(new Error('x'), { code: 'IFOOD_DOWN' })),
      ),
    };
    const { service } = build(adapter);
    await read();
    now += 10_000;
    await service.status(USER, 'public-1');
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);
  });

  it('provider fora do release vira UNKNOWN com o codigo, sem chamar o parceiro', async () => {
    const adapter = { fetchMerchantStatus: jest.fn() };
    const { connections } = build(adapter);
    connections.assertManagementScope.mockImplementation(() => {
      throw new ForbiddenException({
        code: 'INTEGRATION_MANAGEMENT_PROVIDER_DISABLED',
      });
    });
    const [reading] = await read();
    expect(reading).toEqual(
      expect.objectContaining({
        state: 'UNKNOWN',
        reason: 'INTEGRATION_MANAGEMENT_PROVIDER_DISABLED',
        provider: null,
      }),
    );
    expect(adapter.fetchMerchantStatus).not.toHaveBeenCalled();
  });

  it('desligar o modulo tira o leitor do processo', () => {
    const { service } = build({});
    expect(partnerStoreReader()).not.toBeNull();
    service.onModuleDestroy();
    expect(partnerStoreReader()).toBeNull();
  });

  it('as descricoes-base copiadas continuam iguais as da pausa da marca', () => {
    expect([...MAWALL_PAUSE_DESCRIPTIONS].sort()).toEqual(
      [
        BRAND_PAUSE_INTERRUPTION_DESCRIPTION,
        BRAND_OFF_INTERRUPTION_DESCRIPTION,
      ].sort(),
    );
  });
});

describe('a copia da regra da central por loja (partnerStoreVerdict x partnerStateOf)', () => {
  const op = (
    state: string,
    available: boolean | null,
  ): MerchantOperationState => ({
    operation: 'DELIVERY',
    salesChannel: null,
    state,
    available,
    validations: [],
  });
  const pause = (
    id: string,
    start: string | null,
    end: string | null,
  ): MerchantInterruption => ({ id, description: `pausa ${id}`, start, end });
  const cases: Array<
    [string, MerchantOperationState[], MerchantInterruption[]]
  > = [
    ['aberta por available', [op('WARNING', true)], []],
    ['aberta por OK sem available', [op('OK', null)], []],
    ['fechada', [op('CLOSED', false)], []],
    ['OK mas available false', [op('OK', false)], []],
    ['status vazio', [], []],
    [
      'pausa vence o status',
      [op('OK', true)],
      [pause('a', '2026-11-20T14:00:00.000Z', '2026-11-20T16:00:00.000Z')],
    ],
    [
      'pausa agendada para depois nao conta',
      [op('OK', true)],
      [pause('b', '2026-11-20T18:00:00.000Z', '2026-11-20T19:00:00.000Z')],
    ],
    [
      'duas pausas: a que acaba mais tarde',
      [op('CLOSED', false)],
      [
        pause('c', null, '2026-11-20T15:30:00.000Z'),
        pause('d', '2026-11-20T14:00:00.000Z', '2026-11-20T17:00:00.000Z'),
      ],
    ],
    ['pausa sem fim', [op('CLOSED', false)], [pause('e', null, null)]],
  ];

  it.each(cases)('%s', (_name, status, interruptions) => {
    const original = partnerStateOf(status, interruptions, T0);
    const copy = partnerStoreVerdict(status, interruptions, T0);
    expect(copy.state).toBe(original.state);
    if (copy.state === 'PAUSED') {
      expect(copy.pause.end).toBe(original.pausedUntil);
      expect(copy.pause.description).toBe(original.pauseDescription);
    }
  });
});
