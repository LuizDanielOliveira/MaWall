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
  PARTNER_STORE_WATCH_BLOCKED_BACKOFF_MS,
  PARTNER_STORE_WATCH_FAILURE_BACKOFF_MS,
  PARTNER_STORE_WATCH_FAILURE_BACKOFF_STEPS_MS,
  PARTNER_STORE_WATCH_MAX_AGE_MS,
  PARTNER_STORE_WATCH_RECHECK_MAX_AGE_MS,
  partnerStoreVerdict,
  type MerchantInterruption,
  type MerchantOperationState,
} from './channel-merchant.service';
import { IntegrationAdapterError } from './contracts/integration-adapter';

/**
 * O LEITOR DO VIGIA (app do dono, S2): o motor de alertas pergunta, sem
 * usuario, o estado de cada loja no parceiro. O que se prova aqui e o que
 * custaria caro se errasse: chamada a mais ao parceiro (taxa de uso do iFood),
 * pausa nossa confundida com pausa de fora (alerta falso no celular do dono),
 * pausa de fora nunca vista, e a copia da regra da central por loja
 * divergindo da original.
 *
 * Os casos que dizem "no mesmo processo" valem so assim: o cache e um `Map` do
 * processo, e em producao o motor roda no worker e o painel na API.
 */

type AnyRecord = Record<string, any>;

const T0 = Date.parse('2026-11-20T15:00:00.000Z');
const MINUTE = 60_000;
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
/** Fechada por outro motivo que nao o horario do parceiro. */
const CLOSED_OFFLINE = [
  {
    operation: 'DELIVERY',
    state: 'CLOSED',
    available: false,
    validations: [
      { id: 'is-connected', state: 'ERROR', message: 'Loja desconectada' },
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
function read(recheck = false) {
  const reader = partnerStoreReader();
  if (!reader) throw new Error('leitor nao registrado');
  return reader({
    ...SCOPE,
    ...(recheck ? { recheckPublicIds: SCOPE.publicIds } : {}),
  });
}

/** Um ciclo do motor por minuto durante `minutes`, avancando o relogio. */
async function cyclesFor(minutes: number, recheck = false) {
  for (let minute = 0; minute < minutes; minute += 1) {
    await read(recheck);
    now += MINUTE;
  }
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
  it('registra no boot e le sem usuario: loja aberta e OPEN, com o instante da leitura no parceiro', async () => {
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
      fetchedAt: T0,
      closedByPartnerHours: false,
    });
    // O escopo vem do motor (tenant e filial), nunca de um JwtPayload.
    expect(connections.findScoped).toHaveBeenCalledWith(
      'tenant-1',
      'branch-1',
      'public-1',
    );
  });

  it('a leitura reaproveitada traz QUANDO saiu do parceiro, e nao quando o motor perguntou (defeito 1b)', async () => {
    build({
      fetchMerchantStatus: jest.fn(() => Promise.resolve(CLOSED_OFFLINE)),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    });
    await read();
    now += 3 * MINUTE;
    const [reading] = await read();
    expect(reading.state).toBe('CLOSED');
    expect(reading.fetchedAt).toBe(T0);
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

  it('no mesmo processo, o GET da tela de 10 s atras serve ao vigia (em producao nao: o vigia roda no worker)', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(OPEN_STATUS)),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    const { service } = build(adapter);
    await service.status(USER, 'public-1');
    await service.listInterruptions(USER, 'public-1');
    now += 10_000;
    const [reading] = await read();
    expect(reading.state).toBe('OPEN');
    expect(reading.fetchedAt).toBe(T0);
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(1);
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

  it('fechada SO pelo opening-hours do iFood e marcada closedByPartnerHours; com outra validacao reprovada junto, nao (defeito 2)', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn<Promise<unknown>, []>(() =>
        Promise.resolve(CLOSED_STATUS),
      ),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    const { service } = build(adapter);
    const [onlyHours] = await read();
    expect(onlyHours.closedByPartnerHours).toBe(true);

    // Horario E conexao reprovados: nao da para dizer que e so o horario.
    service.forget('tenant-1', 'conn-1');
    adapter.fetchMerchantStatus.mockImplementation(() =>
      Promise.resolve([
        {
          ...CLOSED_STATUS[0],
          validations: [
            { id: 'is-connected', state: 'ERROR', message: 'Desconectada' },
            { id: 'opening-hours', state: 'CLOSED', message: 'Fora' },
          ],
        },
      ]),
    );
    now += PARTNER_STORE_WATCH_MAX_AGE_MS;
    const [mixed] = await read();
    expect(mixed.state).toBe('CLOSED');
    expect(mixed.closedByPartnerHours).toBe(false);

    // WARNING ao lado nao fecha a loja: segue sendo so o horario.
    adapter.fetchMerchantStatus.mockImplementation(() =>
      Promise.resolve([
        {
          ...CLOSED_STATUS[0],
          validations: [
            { id: 'catalog-enabled', state: 'WARNING', message: 'Aviso' },
            { id: 'opening-hours', state: 'CLOSED', message: 'Fora' },
          ],
        },
      ]),
    );
    now += PARTNER_STORE_WATCH_MAX_AGE_MS;
    const [warning] = await read();
    expect(warning.closedByPartnerHours).toBe(true);

    // Fechada sem validacao reprovada nenhuma: nao classifica, regra antiga.
    adapter.fetchMerchantStatus.mockImplementation(() =>
      Promise.resolve([{ ...CLOSED_STATUS[0], validations: [] }]),
    );
    now += PARTNER_STORE_WATCH_MAX_AGE_MS;
    const [bare] = await read();
    expect(bare.state).toBe('CLOSED');
    expect(bare.closedByPartnerHours).toBe(false);
  });

  it('99Food fechada (sub_biz_status) nunca vira "so o horario do parceiro": o motivo dela nao separa (defeito 2)', async () => {
    build({
      fetchMerchantStatus: jest.fn(() =>
        Promise.resolve([
          {
            operation: 'DELIVERY',
            state: 'CLOSED',
            available: false,
            validations: [
              {
                id: 'sub_biz_status',
                state: 'CLOSED',
                message: 'Loja fechada',
              },
            ],
          },
        ]),
      ),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    });
    const [reading] = await read();
    expect(reading.state).toBe('CLOSED');
    expect(reading.closedByPartnerHours).toBe(false);
  });

  it('status OK com pausa de FORA viva e PAUSED: a pausa feita no app do iFood nao some atras do "Loja aberta" (defeito 5)', async () => {
    const { audit } = build({
      fetchMerchantStatus: jest.fn(() => Promise.resolve(OPEN_STATUS)),
      listInterruptions: jest.fn(() =>
        Promise.resolve([
          {
            id: 'p-app',
            description: 'Falta de entregador',
            start: '2026-11-20T14:50:00.000Z',
            end: '2026-11-20T15:40:00.000Z',
          },
        ]),
      ),
    });
    const [reading] = await read();
    expect(reading).toEqual(
      expect.objectContaining({
        state: 'PAUSED',
        pausedByUs: false,
        reason: 'Falta de entregador',
        pausedUntil: '2026-11-20T15:40:00.000Z',
      }),
    );
    expect(audit.findMany).toHaveBeenCalledTimes(1);
  });

  it('status OK com pausa NOSSA viva e PAUSED nossa (nao avisa): a regra da pausa nossa vale com a loja "aberta" (defeito 5)', async () => {
    build({
      fetchMerchantStatus: jest.fn(() => Promise.resolve(OPEN_STATUS)),
      listInterruptions: jest.fn(() =>
        Promise.resolve([
          {
            id: 'p-1',
            description: 'Pausa pelo MaWall',
            start: '2026-11-20T14:50:00.000Z',
            end: '2026-11-20T15:40:00.000Z',
          },
        ]),
      ),
    });
    const [reading] = await read();
    expect(reading.state).toBe('PAUSED');
    expect(reading.pausedByUs).toBe(true);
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

  it('falha passageira vira UNKNOWN e o vigia so volta ao parceiro depois do piso', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() =>
        Promise.reject(
          new IntegrationAdapterError(
            'INTEGRATION_HTTP_TRANSPORT_FAILED',
            'falhou',
            true,
          ),
        ),
      ),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    const { service } = build(adapter);
    const [first] = await read();
    expect(first).toEqual(
      expect.objectContaining({
        state: 'UNKNOWN',
        reason: 'INTEGRATION_HTTP_TRANSPORT_FAILED',
        fetchedAt: null,
      }),
    );
    // Um ciclo do motor depois: a falha de 1 min atras ainda vale como leitura.
    now += 60_000;
    const [second] = await read();
    expect(second.reason).toBe('INTEGRATION_HTTP_TRANSPORT_FAILED');
    // Mesmo com o cache apagado (uma escrita por outro caminho), o piso segura.
    service.forget('tenant-1', 'conn-1');
    now += 60_000;
    const [third] = await read();
    expect(third.reason).toBe('WATCH_BACKOFF');
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);

    now = T0 + PARTNER_STORE_WATCH_FAILURE_BACKOFF_MS;
    await read();
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);
  });

  it('falha passageira sobe a escada 5, 15, 60 min e zera no primeiro sucesso (defeito 3)', async () => {
    expect(PARTNER_STORE_WATCH_FAILURE_BACKOFF_STEPS_MS).toEqual([
      5 * MINUTE,
      15 * MINUTE,
      60 * MINUTE,
    ]);
    let down = true;
    const calls: number[] = [];
    const adapter = {
      fetchMerchantStatus: jest.fn(() => {
        calls.push((now - T0) / MINUTE);
        return down
          ? Promise.reject(
              new IntegrationAdapterError(
                'IFOOD_MERCHANT_STATUS_FAILED',
                'Status da loja recusado com HTTP 503',
                true,
              ),
            )
          : Promise.resolve(OPEN_STATUS);
      }),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    build(adapter);
    await cyclesFor(200);
    expect(calls).toEqual([0, 5, 20, 80, 140]);

    // Volta o parceiro: a proxima tentativa (200) acerta e a escada zera — a
    // falha seguinte espera 5 min de novo, e nao 60.
    down = false;
    await cyclesFor(1);
    expect(calls.at(-1)).toBe(200);
    down = true;
    now = T0 + 206 * MINUTE;
    await read();
    expect(calls.at(-1)).toBe(206);
    now = T0 + 210 * MINUTE;
    await read();
    expect(calls.at(-1)).toBe(206);
    now = T0 + 211 * MINUTE;
    await read();
    expect(calls.at(-1)).toBe(211);
  });

  it('24 h com o parceiro fora: 26 respostas de erro do vigia, e nao 288 (a conta do comentario, defeito 3)', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() =>
        Promise.reject(
          new IntegrationAdapterError(
            'IFOOD_MERCHANT_STATUS_FAILED',
            'HTTP 500',
            true,
          ),
        ),
      ),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    build(adapter);
    await cyclesFor(24 * 60);
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(26);
    // Status falhando, as pausas nem sao lidas.
    expect(adapter.listInterruptions).not.toHaveBeenCalled();
  });

  it.each([
    [
      'iFood 403 no status (4xx nao repetivel)',
      new IntegrationAdapterError(
        'IFOOD_MERCHANT_STATUS_FAILED',
        'Status da loja recusado com HTTP 403: Forbidden',
        false,
      ),
    ],
    [
      'iFood 401 no status',
      new IntegrationAdapterError(
        'IFOOD_MERCHANT_STATUS_FAILED',
        'Status da loja recusado com HTTP 401',
        false,
      ),
    ],
    [
      '99Food 403 (o status vem no codigo)',
      new IntegrationAdapterError(
        'NINETYNINE_FOOD_SHOP_UNAVAILABLE_HTTP_403',
        'Ficha da loja indisponivel',
        true,
      ),
    ],
    [
      'credencial ausente',
      new IntegrationAdapterError('IFOOD_CREDENTIALS_DISABLED', 'sem'),
    ],
    [
      'politica de producao nossa',
      Object.assign(new Error('IFOOD_PRODUCTION_GRANT_REQUIRED'), {
        code: 'IFOOD_PRODUCTION_GRANT_REQUIRED',
      }),
    ],
  ])(
    'autorizacao ou suporte (%s) para de chamar por 6 h: 4 chamadas em 24 h (defeito 3)',
    async (_name, error) => {
      const adapter = {
        fetchMerchantStatus: jest.fn(() => Promise.reject(error)),
        listInterruptions: jest.fn(() => Promise.resolve([])),
      };
      build(adapter);
      await cyclesFor(PARTNER_STORE_WATCH_BLOCKED_BACKOFF_MS / MINUTE);
      expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
      now = T0;
      adapter.fetchMerchantStatus.mockClear();
      // Do zero, num servico novo: o dia inteiro de ciclos de 60 s.
      unregisterPartnerStoreReader(partnerStoreReader()!);
      build(adapter);
      await cyclesFor(24 * 60);
      expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(4);
    },
  );

  it('adapter sem status (ADAPTER_UNSUPPORTED) tambem espera 6 h, sem chamar nada (defeito 3)', async () => {
    const adapter = { listInterruptions: jest.fn(() => Promise.resolve([])) };
    build(adapter);
    const [first] = await read();
    expect(first.reason).toBe('ADAPTER_UNSUPPORTED');
    now += PARTNER_STORE_WATCH_MAX_AGE_MS;
    const [second] = await read();
    expect(second.reason).toBe('WATCH_BACKOFF');
    now = T0 + PARTNER_STORE_WATCH_BLOCKED_BACKOFF_MS;
    const [third] = await read();
    expect(third.reason).toBe('ADAPTER_UNSUPPORTED');
    expect(adapter.listInterruptions).not.toHaveBeenCalled();
  });

  it('pausas recusadas (403) com o status ok tambem param o vigia por 6 h (defeito 3)', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(OPEN_STATUS)),
      listInterruptions: jest.fn(() =>
        Promise.reject(
          new IntegrationAdapterError(
            'IFOOD_INTERRUPTIONS_LIST_FAILED',
            'Lista de pausas recusada com HTTP 403',
            false,
          ),
        ),
      ),
    };
    build(adapter);
    const [first] = await read();
    expect(first.state).toBe('UNKNOWN');
    expect(first.reason).toBe('IFOOD_INTERRUPTIONS_LIST_FAILED');
    // Do minuto 0 ao 359 nenhuma chamada nova; no 360 (6 h) a segunda.
    await cyclesFor(6 * 60);
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(1);
    await cyclesFor(1);
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(2);
  });

  it('cinco ciclos seguidos de 60 s com a loja aberta: UMA chamada de status e UMA de pausas', async () => {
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
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(1);
  });

  it('passados 5 min da ultima leitura, o vigia chama de novo os dois', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(OPEN_STATUS)),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    build(adapter);
    await read();
    now += PARTNER_STORE_WATCH_MAX_AGE_MS - 1;
    await read();
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
    now += 1;
    await read();
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(2);
  });

  it('loja em suspeita (recheck) e relida no ciclo seguinte; sem recheck, nao (defeito 1c)', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() => Promise.resolve(CLOSED_OFFLINE)),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    build(adapter);
    const [first] = await read();
    now += 60_000;
    const [plain] = await read();
    expect(plain.fetchedAt).toBe(first.fetchedAt);
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);

    const [again] = await read(true);
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(2);
    expect(again.fetchedAt).toBe(T0 + 60_000);
    // Dentro dos 45 s, nem a suspeita chama de novo.
    now += PARTNER_STORE_WATCH_RECHECK_MAX_AGE_MS - 1;
    await read(true);
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(2);
  });

  it('a releitura da suspeita nao fura o piso de falha (defeito 1c x defeito 3)', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() =>
        Promise.reject(
          new IntegrationAdapterError(
            'IFOOD_MERCHANT_STATUS_FAILED',
            '503',
            true,
          ),
        ),
      ),
    };
    build(adapter);
    await cyclesFor(4, true);
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
  });

  it('no mesmo processo, a leitura fresca do painel (loja reaberta pela tela) e reaproveitada pelo vigia, sem chamar', async () => {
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

  it('o piso de 6 h do vigia nao vale para o painel, e o painel recebe a mesma resposta de sempre', async () => {
    const adapter = {
      fetchMerchantStatus: jest.fn(() =>
        Promise.reject(
          new IntegrationAdapterError(
            'IFOOD_MERCHANT_STATUS_FAILED',
            'HTTP 403',
            false,
          ),
        ),
      ),
    };
    const { service } = build(adapter);
    await read();
    now += 10_000;
    await expect(service.status(USER, 'public-1')).resolves.toEqual({
      unavailable: true,
      reason: 'IFOOD_MERCHANT_STATUS_FAILED',
    });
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
