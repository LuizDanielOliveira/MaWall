import type { JwtPayload } from '../auth/auth.types';
import {
  IntegrationProductionReadinessService,
  countUnmapped,
  latestPublishedAt,
  pickConnection,
} from './integration-production-readiness.service';

const USER = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  sub: 'user-1',
} as unknown as JwtPayload;

const CONNECTION = {
  id: 'conn-1',
  status: 'ACTIVE',
  adapterVersion: 3,
  executionRevision: 7,
  lastSuccessfulSyncAt: new Date(),
  lastErrorCode: null,
  config: { commissionBps: 1_200, widgetUrl: 'https://widget/1' },
  updatedAt: new Date(),
};

function service(
  options: {
    connections?: unknown[];
    products?: Array<{ id: string }>;
    mappings?: Array<{ localEntityId: string; metadata: unknown }>;
    adapter?: Record<string, unknown>;
    enabled?: boolean;
  } = {},
) {
  const calls: Array<{ model: string; op: string; args: unknown }> = [];
  const record = (model: string, op: string, result: unknown) =>
    jest.fn((args: unknown) => {
      calls.push({ model, op, args });
      return Promise.resolve(result);
    });

  const prisma = {
    integrationConnection: {
      findMany: record(
        'integrationConnection',
        'findMany',
        options.connections ?? [CONNECTION],
      ),
    },
    integrationMapping: {
      count: record(
        'integrationMapping',
        'count',
        options.mappings?.length ?? 1,
      ),
      findMany: record(
        'integrationMapping',
        'findMany',
        options.mappings ?? [{ localEntityId: 'p1', metadata: null }],
      ),
    },
    product: {
      findMany: record(
        'product',
        'findMany',
        options.products ?? [{ id: 'p1' }],
      ),
    },
    channelOrderLink: { count: record('channelOrderLink', 'count', 0) },
    channelOrderDispute: { count: record('channelOrderDispute', 'count', 0) },
    integrationWebhookReceipt: {
      count: record('integrationWebhookReceipt', 'count', 0),
      findFirst: record('integrationWebhookReceipt', 'findFirst', null),
    },
  };

  const instance = new IntegrationProductionReadinessService(
    prisma as never,
    {
      get: (_key: string, fallback: string) =>
        options.enabled ? 'true' : fallback,
    } as never,
    {
      get: () =>
        options.adapter ?? {
          fetchCancellationReasons: () => undefined,
          verifyWebhookSignature: () => true,
        },
    } as never,
  );

  return { instance, calls };
}

describe('retrato de prontidao', () => {
  it('escopa TODA consulta por tenantId', async () => {
    // O gate de escopo de tenant e textual e nao alcanca fake: esta assercao e
    // o que impede uma consulta nova de ler dado de outro restaurante.
    const { instance, calls } = service();

    await instance.readiness(USER);

    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect({
        model: call.model,
        where: (call.args as { where: { tenantId?: string } }).where,
      }).toMatchObject({
        where: { tenantId: 'tenant-1', branchId: 'branch-1' },
      });
    }
  });

  it('so conta recibo da porta DO PARCEIRO como prova do webhook', async () => {
    // A porta generica (`/integrations/v1/providers/...`) e assinada com o
    // NOSSO segredo rotacionado: um disparo interno de QA por ali nao prova
    // que a URL foi cadastrada no Portal do parceiro.
    const { instance, calls } = service();

    await instance.readiness(USER);

    const receiptCalls = calls.filter(
      (call) => call.model === 'integrationWebhookReceipt',
    );
    expect(receiptCalls).toHaveLength(2);
    for (const call of receiptCalls) {
      expect(
        (call.args as { where: Record<string, unknown> }).where,
      ).toMatchObject({ source: 'PARTNER' });
    }
  });

  it('recusa usuario sem filial ativa em vez de varrer o tenant inteiro', async () => {
    const { instance } = service();

    await expect(
      instance.readiness({ tenantId: 'tenant-1' } as unknown as JwtPayload),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('sem conexao, devolve checklist honesto em vez de erro', async () => {
    const { instance } = service({ connections: [] });

    const result = await instance.readiness(USER);

    expect(
      result.items.find((item) => item.key === 'connection_active'),
    ).toMatchObject({ status: 'BLOCKED' });
    expect(result.totalCount).toBeGreaterThan(0);
  });

  it('le as capacidades do adapter registrado, nao de uma lista fixa', async () => {
    const { instance } = service({ adapter: {} });

    const result = await instance.readiness(USER);

    expect(
      result.items.find((item) => item.key === 'cancellation_reasons'),
    ).toMatchObject({ status: 'BLOCKED' });
  });

  it('cruza produto x vinculo pelo id, e nao por diferenca de contagem', async () => {
    const { instance } = service({
      products: [{ id: 'p1' }, { id: 'p2' }],
      // Mesma quantidade de linhas, mas uma aponta para produto que nao existe
      // mais: subtrair contagens diria "0 sem vinculo" e esconderia o p2.
      mappings: [
        { localEntityId: 'p1', metadata: null },
        { localEntityId: 'p-antigo', metadata: null },
      ],
    });

    const result = await instance.readiness(USER);

    expect(
      result.items.find((item) => item.key === 'products_unmapped'),
    ).toMatchObject({
      status: 'ACTION_REQUIRED',
      evidence: { productsWithoutMapping: 1 },
    });
  });
});

describe('leitura do config da conexao', () => {
  it('preserva comissao 0 e recusa valor nao inteiro', async () => {
    const zero = service({
      connections: [{ ...CONNECTION, config: { commissionBps: 0 } }],
    });
    const bogus = service({
      connections: [{ ...CONNECTION, config: { commissionBps: '12' } }],
    });

    const withZero = await zero.instance.readiness(USER);
    const withBogus = await bogus.instance.readiness(USER);

    expect(
      withZero.items.find((item) => item.key === 'commission_configured'),
    ).toMatchObject({ status: 'READY' });
    expect(
      withBogus.items.find((item) => item.key === 'commission_configured'),
    ).toMatchObject({ status: 'ACTION_REQUIRED' });
  });

  it('so mostra o Widget quando ha URL de verdade', async () => {
    const blank = service({
      connections: [{ ...CONNECTION, config: { widgetUrl: '   ' } }],
    });

    const result = await blank.instance.readiness(USER);

    expect(
      result.items.find((item) => item.key === 'widget_configured'),
    ).toMatchObject({ status: 'ACTION_REQUIRED' });
  });
});

describe('escolha da conexao que representa o canal', () => {
  it('prefere ACTIVE mesmo quando ha rascunho mais novo', () => {
    const older = new Date('2026-01-01T00:00:00.000Z');
    const newer = new Date('2026-07-01T00:00:00.000Z');

    expect(
      pickConnection([
        { status: 'DRAFT', updatedAt: newer },
        { status: 'ACTIVE', updatedAt: older },
      ]),
    ).toMatchObject({ status: 'ACTIVE' });
  });

  it('sem conexao nenhuma, devolve null', () => {
    expect(pickConnection([])).toBeNull();
  });
});

describe('data da ultima publicacao', () => {
  it('so aceita vinculo marcado como publicacao', () => {
    expect(
      latestPublishedAt([
        {
          metadata: { strategy: 'MANUAL', publishedAt: '2026-07-30T00:00:00Z' },
        },
      ]),
    ).toBeNull();
  });

  it('pega a mais recente entre as publicadas', () => {
    const result = latestPublishedAt([
      {
        metadata: {
          strategy: 'CATALOG_PUBLICATION',
          publishedAt: '2026-07-01T00:00:00.000Z',
        },
      },
      {
        metadata: {
          strategy: 'CATALOG_PUBLICATION',
          publishedAt: '2026-07-20T00:00:00.000Z',
        },
      },
      { metadata: null },
    ]);

    expect(result?.toISOString()).toBe('2026-07-20T00:00:00.000Z');
  });

  it('ignora data corrompida em vez de virar Invalid Date', () => {
    expect(
      latestPublishedAt([
        { metadata: { strategy: 'CATALOG_PUBLICATION', publishedAt: 'ontem' } },
      ]),
    ).toBeNull();
  });
});

describe('teto da varredura', () => {
  it('estourou o teto: responde null, nunca 0', () => {
    const many = Array.from({ length: 5_001 }, (_, index) => ({
      id: `p${index}`,
    }));

    expect(countUnmapped(many, [])).toBeNull();
  });

  it('dentro do teto, conta de verdade', () => {
    expect(
      countUnmapped([{ id: 'p1' }, { id: 'p2' }], [{ localEntityId: 'p1' }]),
    ).toBe(1);
  });
});
