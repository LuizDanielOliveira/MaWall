import { ChannelMerchantService } from '../integrations/channel-merchant.service';
import { AlertsEngineService } from './alerts-engine.service';
import { PARTNER_STORE_CLOSED } from './alert.constants';
import { OperationalAlertsService } from './operational-alerts.service';
import {
  partnerStoreReader,
  registerPartnerStoreReader,
  unregisterPartnerStoreReader,
  type PartnerStoreReader,
  type PartnerStoreReading,
  type PartnerStoreWatchScope,
} from './partner-store-watch';

/**
 * "iFood da Dom Vitorio fechou" (app do dono, S2).
 *
 * O motor roda com o servico de alertas DE VERDADE (`createOrUpdate` e
 * `resolveStale`) sobre uma tabela em memoria: a anti-duplicata, o fechamento
 * e o metadado sao os do codigo de producao, nao um dublê que devolve o que o
 * teste espera. So a cerca da filial (transacao com trava) e trocada por uma
 * chamada direta, e o leitor do parceiro e o registro de processo de verdade
 * com uma funcao de teste dentro.
 *
 * Relogio fixo: sexta-feira 20/11/2026, 12:00 em Sao Paulo (15:00 UTC), com a
 * filial aberta das 11:00 as 23:00 na sexta.
 */

type Row = Record<string, unknown>;

const NOON = new Date('2026-11-20T15:00:00.000Z');
/** Sabado 02:00 em Sao Paulo: fora do horario. */
const NIGHT = new Date('2026-11-21T05:00:00.000Z');
const ctx = { tenantId: 'tenant-1', branchId: 'branch-1' };

const DOM = { id: 'brand-dom', name: 'Dom Vitório', isActive: true };
const SABOR = { id: 'brand-sabor', name: 'Sabor que Vicia', isActive: true };

type Connection = {
  id: string;
  publicId: string;
  provider: string;
  brandId: string | null;
  status: string;
};

const DOM_IFOOD: Connection = {
  id: 'conn-dom-if',
  publicId: 'pub-dom-if',
  provider: 'ifood',
  brandId: DOM.id,
  status: 'ACTIVE',
};

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (
      expected &&
      typeof expected === 'object' &&
      !(expected instanceof Date)
    ) {
      const filter = expected as { in?: unknown[]; notIn?: unknown[] };
      if (filter.in && !filter.in.includes(actual)) return false;
      if (filter.notIn && filter.notIn.includes(actual)) return false;
      return true;
    }
    return actual === expected;
  });
}

function build(
  options: {
    connections?: Connection[];
    brands?: Array<typeof DOM & { publicPausedUntil?: Date | null }>;
    management?: boolean;
    settings?: { publicStorePausedUntil?: Date | null };
  } = {},
) {
  const alerts: Row[] = [];
  let sequence = 0;
  const connections = options.connections ?? [DOM_IFOOD];
  const brands = options.brands ?? [DOM, SABOR];
  const db = {
    integrationConnection: {
      // Filtra de verdade pelo `where` do motor (escopo e status da conexao).
      findMany: jest.fn((args: { where: Row }) =>
        Promise.resolve(
          connections.filter((row) =>
            matches(
              { ...row, tenantId: ctx.tenantId, branchId: ctx.branchId },
              args.where,
            ),
          ),
        ),
      ),
    },
    brand: {
      findMany: jest.fn(() => Promise.resolve(brands)),
      findFirst: jest.fn((args: { where: { id: string } }) =>
        Promise.resolve(
          brands.find((brand) => brand.id === args.where.id) ?? null,
        ),
      ),
    },
    branch: {
      findUnique: jest.fn(() =>
        Promise.resolve({ timezone: 'America/Sao_Paulo' }),
      ),
    },
    branchSettings: {
      findFirst: jest.fn(() =>
        Promise.resolve({
          publicStorePausedUntil:
            options.settings?.publicStorePausedUntil ?? null,
          mainStorePausedUntil: null,
        }),
      ),
    },
    branchOpeningHours: {
      findMany: jest.fn(() =>
        Promise.resolve([{ weekday: 5, opensAt: '11:00', closesAt: '23:00' }]),
      ),
    },
    branchOpeningException: { findMany: jest.fn(() => Promise.resolve([])) },
    shift: { count: jest.fn(() => Promise.resolve(0)) },
    operationalAlert: {
      findFirst: jest.fn((args: { where: Row }) =>
        Promise.resolve(alerts.find((row) => matches(row, args.where)) ?? null),
      ),
      create: jest.fn((args: { data: Row }) => {
        sequence += 1;
        const row = { id: `alert-${sequence}`, ...args.data };
        alerts.push(row);
        return Promise.resolve(row);
      }),
      update: jest.fn((args: { where: { id: string }; data: Row }) => {
        const row = alerts.find((item) => item.id === args.where.id)!;
        Object.assign(row, args.data);
        return Promise.resolve(row);
      }),
      updateMany: jest.fn((args: { where: Row; data: Row }) => {
        const hit = alerts.filter((row) => matches(row, args.where));
        hit.forEach((row) => Object.assign(row, args.data));
        return Promise.resolve({ count: hit.length });
      }),
    },
  };
  const delivery = { entregar: jest.fn(() => Promise.resolve({})) };
  const alertsService = new OperationalAlertsService(
    db as never,
    {} as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
    delivery as never,
  );
  const config: Record<string, string> = {
    IFOOD_MANAGEMENT_ENABLED: options.management === false ? 'false' : 'true',
    INTEGRATION_SYNC_ENABLED: 'true',
  };
  const engine = new AlertsEngineService(
    {
      get: jest.fn((key: string, fallback: unknown) => config[key] ?? fallback),
    } as never,
    db as never,
    {} as never,
    alertsService,
    {} as never,
    {} as never,
  );
  // A cerca da filial (transacao + trava + lease) e infraestrutura provada nos
  // specs do motor; aqui o efeito roda direto sobre a tabela em memoria.
  jest
    .spyOn(
      engine as unknown as {
        withBranchScanEffect: (
          claim: unknown,
          op: (tx: unknown) => Promise<unknown>,
        ) => Promise<unknown>;
      },
      'withBranchScanEffect',
    )
    .mockImplementation((_claim, op) => op(db));
  const cycle = (now: Date = NOON) =>
    (
      engine as unknown as {
        checkPartnerStoreClosed: (
          ctx: unknown,
          now: Date,
          claim: unknown,
        ) => Promise<void>;
      }
    )
      // A cerca carrega o escopo da filial: e dela que o fechamento le tenant e filial.
      .checkPartnerStoreClosed(ctx, now, { ...ctx });
  const open = () =>
    alerts.filter(
      (row) => row.type === PARTNER_STORE_CLOSED && row.status !== 'RESOLVED',
    );
  return { cycle, alerts, open, db, delivery };
}

/** O parceiro, visto pelo vigia: uma resposta por `publicId`. */
function partner(states: Record<string, Partial<PartnerStoreReading>>) {
  const asked: PartnerStoreWatchScope[] = [];
  const reader: PartnerStoreReader = (scope) => {
    asked.push(scope);
    return Promise.resolve(
      scope.publicIds.map((publicId) => ({
        connectionPublicId: publicId,
        provider: 'ifood',
        brandId: null,
        state: 'OPEN' as const,
        reason: null,
        pausedUntil: null,
        pausedByUs: false,
        ...states[publicId],
      })),
    );
  };
  registerPartnerStoreReader(reader);
  return { reader, asked, states };
}

// Nenhum teste deixa leitor registrado para o vizinho.
afterEach(() => {
  const registered = partnerStoreReader();
  if (registered) unregisterPartnerStoreReader(registered);
});

describe('alerta de loja do parceiro fechada no horario de abrir', () => {
  it('fechada dentro do horario: abre CRITICAL com a marca no titulo, o motivo do parceiro e a conexao como entidade', async () => {
    const h = build();
    partner({
      'pub-dom-if': { state: 'CLOSED', reason: 'Fora da área de entrega' },
    });
    await h.cycle();

    expect(h.open()).toHaveLength(1);
    const alert = h.open()[0];
    expect(alert.severity).toBe('CRITICAL');
    expect(alert.title).toBe('iFood da Dom Vitório fechou');
    expect(alert.message).toContain(
      'Motivo informado: Fora da área de entrega.',
    );
    expect(alert.entity).toBe('IntegrationConnection');
    expect(alert.entityId).toBe('conn-dom-if');
    expect(alert.metadata).toEqual({
      module: 'SYSTEM',
      brandId: 'brand-dom',
      provider: 'ifood',
      publicId: 'pub-dom-if',
      state: 'CLOSED',
      reason: 'Fora da área de entrega',
      pausedUntil: null,
    });
    // Entra no caminho do push de todo alerta CRITICAL do motor.
    expect(h.delivery.entregar).toHaveBeenCalledWith(
      expect.objectContaining({
        id: alert.id,
        severity: 'CRITICAL',
        title: 'iFood da Dom Vitório fechou',
      }),
    );
  });

  it('fora do horario nao abre, e o alerta aberto de dia fecha a noite (o defeito seria avisar loja fechada pelo proprio horario)', async () => {
    const h = build();
    partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.cycle(NIGHT);
    expect(h.alerts).toHaveLength(0);

    await h.cycle(NOON);
    expect(h.open()).toHaveLength(1);
    await h.cycle(NIGHT);
    expect(h.open()).toHaveLength(0);
    expect(h.alerts[0].status).toBe('RESOLVED');
  });

  it('pausada pelo MaWall nao abre (pausa do dono nao e problema)', async () => {
    const h = build();
    partner({
      'pub-dom-if': {
        state: 'PAUSED',
        pausedByUs: true,
        reason: 'Pausa pelo MaWall',
        pausedUntil: '2026-11-20T16:00:00.000Z',
      },
    });
    await h.cycle();
    expect(h.alerts).toHaveLength(0);
  });

  it('pausa nossa da marca na loja (ou marca desligada) tira a obrigacao de estar aberta: CLOSED no parceiro nao abre', async () => {
    const paused = build({
      brands: [
        { ...DOM, publicPausedUntil: new Date('2026-11-20T16:00:00.000Z') },
      ],
    });
    partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await paused.cycle();
    expect(paused.alerts).toHaveLength(0);

    const off = build({ brands: [{ ...DOM, isActive: false }] });
    await off.cycle();
    expect(off.alerts).toHaveLength(0);

    const branch = build({
      settings: {
        publicStorePausedUntil: new Date('2026-11-20T16:00:00.000Z'),
      },
    });
    await branch.cycle();
    expect(branch.alerts).toHaveLength(0);
  });

  it('pausada por fora (app do parceiro) abre CRITICAL com "esta em pausa" e a hora local do fim', async () => {
    const h = build();
    partner({
      'pub-dom-if': {
        state: 'PAUSED',
        pausedByUs: false,
        reason: 'Falta de entregador',
        pausedUntil: '2026-11-20T16:30:00.000Z',
      },
    });
    await h.cycle();
    const alert = h.open()[0];
    expect(alert.severity).toBe('CRITICAL');
    expect(alert.title).toBe('iFood da Dom Vitório está em pausa');
    expect(alert.message).toContain('pausada fora do MaWall até 13:30');
    expect(alert.message).toContain('Motivo informado: Falta de entregador.');
    expect((alert.metadata as Row).state).toBe('PAUSED');
    expect((alert.metadata as Row).pausedUntil).toBe(
      '2026-11-20T16:30:00.000Z',
    );
  });

  it('UNKNOWN nao abre e nao fecha o alerta ja aberto (nao saber nao e reabrir)', async () => {
    const h = build();
    const p = partner({
      'pub-dom-if': { state: 'UNKNOWN', reason: 'IFOOD_FORBIDDEN' },
    });
    await h.cycle();
    expect(h.alerts).toHaveLength(0);

    p.states['pub-dom-if'] = { state: 'CLOSED' };
    await h.cycle();
    expect(h.open()).toHaveLength(1);

    p.states['pub-dom-if'] = { state: 'UNKNOWN', reason: 'WATCH_BACKOFF' };
    await h.cycle();
    expect(h.open()).toHaveLength(1);
    expect(h.open()[0].status).toBe('OPEN');
  });

  it('reaberta: o alerta fecha no ciclo seguinte', async () => {
    const h = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.cycle();
    expect(h.open()).toHaveLength(1);

    p.states['pub-dom-if'] = { state: 'OPEN' };
    await h.cycle();
    expect(h.open()).toHaveLength(0);
    expect(h.alerts[0]).toEqual(
      expect.objectContaining({ status: 'RESOLVED', autoResolved: true }),
    );
  });

  it('duas lojas da mesma marca viram dois alertas distintos, cada um na sua conexao', async () => {
    const h = build({
      connections: [
        DOM_IFOOD,
        {
          ...DOM_IFOOD,
          id: 'conn-dom-99',
          publicId: 'pub-dom-99',
          provider: 'ninetynine-food',
        },
      ],
    });
    partner({
      'pub-dom-if': { state: 'CLOSED' },
      'pub-dom-99': { state: 'CLOSED', provider: 'ninetynine-food' },
    });
    await h.cycle();
    expect(
      h
        .open()
        .map((row) => row.entityId)
        .sort(),
    ).toEqual(['conn-dom-99', 'conn-dom-if']);
    const ninety = h.open().find((row) => row.entityId === 'conn-dom-99')!;
    expect(ninety.title).toBe('99Food da Dom Vitório fechou');
    expect(ninety.message).toContain('A 99Food fechou a loja');
  });

  it('loja principal (sem marca) e "iFood fechou"', async () => {
    const h = build({
      connections: [
        { ...DOM_IFOOD, id: 'conn-main', publicId: 'pub-main', brandId: null },
      ],
    });
    partner({ 'pub-main': { state: 'CLOSED' } });
    await h.cycle();
    expect(h.open()[0].title).toBe('iFood fechou');
  });

  it('sem leitor registrado no processo nada acontece: nem consulta, nem alerta, nem fechamento', async () => {
    const h = build();
    partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.cycle();
    expect(h.open()).toHaveLength(1);

    unregisterPartnerStoreReader(partnerStoreReader()!);
    h.db.integrationConnection.findMany.mockClear();
    await h.cycle(NIGHT);
    expect(h.db.integrationConnection.findMany).not.toHaveBeenCalled();
    // A noite fecharia o alerta se a checagem rodasse; sem leitor ela nao roda.
    expect(h.open()).toHaveLength(1);
  });

  it('o mesmo estado em dois ciclos nao cria segundo alerta (um push por alerta, nao por ciclo)', async () => {
    const h = build();
    partner({ 'pub-dom-if': { state: 'CLOSED', reason: 'Loja fechada' } });
    await h.cycle();
    await h.cycle();
    expect(h.db.operationalAlert.create).toHaveBeenCalledTimes(1);
    expect(h.alerts).toHaveLength(1);
    expect(h.db.operationalAlert.update).not.toHaveBeenCalled();
    // A entrega e chamada pelo motor a cada ciclo, sempre com o MESMO alerta:
    // o carimbo por (alerta, usuario, gravidade) da entrega impede o 2o push.
    const ids = h.delivery.entregar.mock.calls.map(
      (call) => (call as unknown as [{ id: string }])[0].id,
    );
    expect(new Set(ids)).toEqual(new Set(['alert-1']));
  });

  it('conexao pausada ou desconectada no MaWall fica de fora, e nem e perguntada ao parceiro', async () => {
    const h = build({
      connections: [
        { ...DOM_IFOOD, status: 'PAUSED' },
        {
          ...DOM_IFOOD,
          id: 'conn-old',
          publicId: 'pub-old',
          status: 'DISCONNECTED',
        },
      ],
    });
    const p = partner({
      'pub-dom-if': { state: 'CLOSED' },
      'pub-old': { state: 'CLOSED' },
    });
    await h.cycle();
    expect(h.alerts).toHaveLength(0);
    expect(p.asked).toHaveLength(0);
  });

  it('conexao que deixa de estar viva tem o alerta fechado', async () => {
    const connections = [{ ...DOM_IFOOD }];
    const h = build({ connections });
    partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await h.cycle();
    expect(h.open()).toHaveLength(1);
    connections[0].status = 'DISCONNECTED';
    await h.cycle();
    expect(h.open()).toHaveLength(0);
  });

  it('gestao da loja desligada no release: o parceiro nao e perguntado e o aberto fecha', async () => {
    const on = build();
    const p = partner({ 'pub-dom-if': { state: 'CLOSED' } });
    await on.cycle();
    expect(on.open()).toHaveLength(1);

    const off = build({ management: false });
    off.alerts.push({ ...on.alerts[0] });
    p.asked.length = 0;
    await off.cycle();
    expect(p.asked).toHaveLength(0);
    expect(off.open()).toHaveLength(0);
  });

  it('o horario so e lido quando ha loja fechada para julgar', async () => {
    const h = build();
    partner({ 'pub-dom-if': { state: 'OPEN' } });
    await h.cycle();
    expect(h.db.branchOpeningHours.findMany).not.toHaveBeenCalled();
    expect(h.db.brand.findMany).not.toHaveBeenCalled();
  });
});

describe('vigia de verdade (ChannelMerchantService) com a loja fechada entre leituras', () => {
  it('5 ciclos de 60 s com a loja fechada: um alerta so, que segue aberto, e uma chamada de status ao parceiro', async () => {
    let clock = NOON.getTime();
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    const adapter = {
      fetchMerchantStatus: jest.fn(() =>
        Promise.resolve([
          {
            operation: 'DELIVERY',
            state: 'CLOSED',
            available: false,
            validations: [
              { id: 'opening-hours', state: 'CLOSED', message: 'Loja fechada' },
            ],
          },
        ]),
      ),
      listInterruptions: jest.fn(() => Promise.resolve([])),
    };
    const merchant = new ChannelMerchantService(
      {
        assertManagementScope: jest.fn(),
        findScoped: jest.fn(() => Promise.resolve(DOM_IFOOD)),
        context: jest.fn(() => ({})),
      } as never,
      { get: jest.fn(() => adapter) } as never,
      {
        create: jest.fn(),
        findMany: jest.fn(() => Promise.resolve([])),
      } as never,
      { assert: jest.fn() } as never,
    );
    merchant.onModuleInit();
    const h = build();
    try {
      for (let cycle = 0; cycle < 5; cycle += 1) {
        await h.cycle(new Date(clock));
        expect(h.open()).toHaveLength(1);
        clock += 60_000;
      }
    } finally {
      merchant.onModuleDestroy();
      jest.restoreAllMocks();
    }
    expect(h.db.operationalAlert.create).toHaveBeenCalledTimes(1);
    expect(h.open()[0].status).toBe('OPEN');
    expect(h.open()[0].message).toContain('Motivo informado: Loja fechada.');
    expect(adapter.fetchMerchantStatus).toHaveBeenCalledTimes(1);
    expect(adapter.listInterruptions).toHaveBeenCalledTimes(1);
  });
});
