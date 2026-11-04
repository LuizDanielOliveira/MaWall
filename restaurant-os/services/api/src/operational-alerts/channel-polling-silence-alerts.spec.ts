import { AlertsEngineService } from './alerts-engine.service';
import { CHANNEL_POLLING_SILENT } from './alert.constants';

type AlertInput = {
  type: string;
  severity: string;
  message: string;
  entityId: string;
};

const NOW = new Date('2026-11-04T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const ctx = { tenantId: 'tenant-1', branchId: 'branch-1' };

const CONNECTIONS = [
  { id: 'main', displayName: 'iFood Sorocaba', brandId: null },
  { id: 'helena', displayName: 'iFood Sorocaba', brandId: 'brand-helena' },
  { id: 'vitorio', displayName: 'iFood Sorocaba', brandId: 'brand-vitorio' },
].map((row) => ({ ...row, config: {}, webhookSecretRef: null }));

function build(options: {
  lastPoll: Record<string, Date | null>;
  nodeEnv?: string;
  orders?: boolean;
  lifecycleStatus?: string;
  brands?: Array<{ id: string; name: string }>;
  connections?: Array<Record<string, unknown>>;
  webhookAlive?: boolean;
}) {
  const prisma = {
    integrationConnection: {
      findMany: jest.fn().mockResolvedValue(options.connections ?? CONNECTIONS),
    },
    brand: {
      findMany: jest.fn().mockResolvedValue(
        options.brands ?? [
          { id: 'brand-helena', name: 'Sabor que Vicia' },
          { id: 'brand-vitorio', name: 'Dom Vitorio' },
        ],
      ),
    },
    tenant: {
      findUnique: jest.fn().mockResolvedValue({
        lifecycleStatus: options.lifecycleStatus ?? 'ACTIVE',
      }),
    },
    integrationSyncRun: {
      findFirst: jest.fn((args: { where: { connectionId: string } }) => {
        const at = options.lastPoll[args.where.connectionId] ?? null;
        return Promise.resolve(
          at ? { lastPollAt: at, startedAt: at, createdAt: at } : null,
        );
      }),
    },
    integrationProductionGrant: {
      findFirst: jest.fn().mockResolvedValue({ grantedAt: ago(86_400_000) }),
    },
    integrationWebhookReceipt: {
      findFirst: jest
        .fn()
        .mockResolvedValue(options.webhookAlive ? { id: 'recibo' } : null),
    },
  };
  const config: Record<string, string> = {
    NODE_ENV: options.nodeEnv ?? 'production',
    INTEGRATION_SYNC_ENABLED: 'true',
    IFOOD_ORDERS_ENABLED: options.orders === false ? 'false' : 'true',
  };
  const service = new AlertsEngineService(
    {
      get: jest.fn((key: string, fallback: unknown) => config[key] ?? fallback),
    } as never,
    prisma as never,
    null as never,
    null as never,
    null as never,
    null as never,
  );
  const upsert = jest
    .spyOn(
      service as unknown as {
        upsertAlert: (claim: unknown, input: AlertInput) => Promise<void>;
      },
      'upsertAlert',
    )
    .mockResolvedValue(undefined);
  const resolve = jest
    .spyOn(
      service as unknown as {
        resolveStaleAlerts: (
          claim: unknown,
          types: string[],
          active: string[],
        ) => Promise<void>;
      },
      'resolveStaleAlerts',
    )
    .mockResolvedValue(undefined);
  const check = (withoutGrant: string[] = []) =>
    (
      service as unknown as {
        checkChannelPollingSilence: (
          ctx: unknown,
          now: Date,
          claim: unknown,
          withoutGrant: string[],
        ) => Promise<void>;
      }
    ).checkChannelPollingSilence(ctx, NOW, {}, withoutGrant);
  return { check, upsert, resolve, prisma };
}

describe('alerta de loja do iFood que parou de ser lida', () => {
  it('so a loja calada recebe alerta, com o nome da marca', async () => {
    const { check, upsert, resolve } = build({
      lastPoll: {
        main: ago(10_000),
        helena: ago(90_000),
        vitorio: ago(10_000),
      },
    });
    await check();
    expect(upsert).toHaveBeenCalledTimes(1);
    const input = upsert.mock.calls[0][1];
    expect(input.type).toBe(CHANNEL_POLLING_SILENT);
    expect(input.entityId).toBe('helena');
    expect(input.severity).toBe('WARNING');
    expect(input.message).toContain('Sabor que Vicia · iFood Sorocaba');
    expect(resolve).toHaveBeenCalledWith(
      {},
      [CHANNEL_POLLING_SILENT],
      ['helena'],
    );
  });

  it('a loja sem marca aparece como loja principal, e o silencio longo vira urgencia', async () => {
    const { check, upsert } = build({
      lastPoll: {
        main: ago(5 * 60_000),
        helena: ago(10_000),
        vitorio: ago(10_000),
      },
    });
    await check();
    const input = upsert.mock.calls[0][1];
    expect(input.message).toContain('Loja principal · iFood Sorocaba');
    expect(input.severity).toBe('CRITICAL');
  });

  it('so conta execucao que chegou ao GET', async () => {
    const { check, prisma } = build({ lastPoll: {} });
    await check();
    const args = prisma.integrationSyncRun.findFirst.mock.calls[0] as unknown as [
      { where: { lastPollAt: unknown } },
    ];
    expect(args[0].where.lastPollAt).toEqual({ not: null });
  });

  describe('conexao declarada webhook', () => {
    const connections = [
      {
        id: 'hook',
        displayName: 'iFood Sorocaba',
        brandId: null,
        config: { ifoodEventDelivery: 'WEBHOOK' },
        webhookSecretRef: 'secret',
      },
    ];
    const lastPoll = { hook: ago(100_000) };

    it('webhook vivo: o polling roda a cada 2 min, e 100 s sem ler e o normal', async () => {
      const { check, upsert } = build({
        lastPoll,
        connections,
        webhookAlive: true,
      });
      await check();
      expect(upsert).not.toHaveBeenCalled();
    });

    it('webhook morto: o agendador volta a 30 s, e 100 s sem ler ja e silencio', async () => {
      const { check, upsert } = build({
        lastPoll,
        connections,
        webhookAlive: false,
      });
      await check();
      expect(upsert).toHaveBeenCalledTimes(1);
    });
  });

  it('filial sem marcas mantem o nome da conexao', async () => {
    const { check, upsert } = build({
      brands: [],
      lastPoll: { main: ago(90_000), helena: ago(1), vitorio: ago(1) },
    });
    await check();
    expect(upsert.mock.calls[0][1].message.startsWith('iFood Sorocaba:')).toBe(
      true,
    );
  });

  it('autorizacao vencida ja tem alerta proprio: nao avisa duas vezes', async () => {
    const { check, upsert } = build({
      lastPoll: { main: ago(90_000), helena: ago(1), vitorio: ago(1) },
    });
    await check(['main']);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('conta cortada para de ler de proposito: nao e silencio', async () => {
    const { check, upsert, resolve } = build({
      lifecycleStatus: 'SUSPENDED',
      lastPoll: {
        main: ago(90_000),
        helena: ago(90_000),
        vitorio: ago(90_000),
      },
    });
    await check();
    expect(upsert).not.toHaveBeenCalled();
    expect(resolve).toHaveBeenCalledWith({}, [CHANNEL_POLLING_SILENT], []);
  });

  it('com o piloto de pedidos desligado, nao ha leitura para cobrar', async () => {
    const { check, upsert, prisma } = build({
      orders: false,
      lastPoll: { main: ago(90_000) },
    });
    await check();
    expect(prisma.integrationConnection.findMany).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('fora de producao, conexao que nunca leu nao acusa nada', async () => {
    const { check, upsert } = build({
      nodeEnv: 'test',
      lastPoll: { main: null, helena: null, vitorio: null },
    });
    await check();
    expect(upsert).not.toHaveBeenCalled();
  });
});
