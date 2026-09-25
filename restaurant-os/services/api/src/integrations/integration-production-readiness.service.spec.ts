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
    /** Linha de `IntegrationAuthorityPolicy` para ORDER; `null` = sem matriz. */
    orderAuthority?: Record<string, unknown> | null;
    /** Vinculos espelhados que nunca viraram venda. */
    mirroredNotMaterialized?: number;
    enabled?: boolean;
    configValues?: Record<string, string>;
    productionAuthorized?: boolean;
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
    channelOrderLink: {
      // As contagens de vinculo respondem por FILTRO e nao um valor unico: o
      // retrato faz tres perguntas diferentes a esta mesma tabela, e um dublê
      // que devolvesse 0 para todas faria o teste do espelho parado passar sem
      // provar nada.
      count: jest.fn((args: { where?: Record<string, unknown> }) => {
        calls.push({ model: 'channelOrderLink', op: 'count', args });
        const parado =
          args?.where?.orderId === null && args?.where?.materializedAt === null;
        return Promise.resolve(
          parado ? (options.mirroredNotMaterialized ?? 0) : 0,
        );
      }),
    },
    // A autoridade ATUAL do canal: e ela que decide se pedido espelhado e
    // problema (a decisao mudou depois) ou o comportamento pedido.
    integrationAuthorityPolicy: {
      findFirst: record(
        'integrationAuthorityPolicy',
        'findFirst',
        options.orderAuthority ?? null,
      ),
    },
    channelOrderDispute: { count: record('channelOrderDispute', 'count', 0) },
    integrationWebhookReceipt: {
      count: record('integrationWebhookReceipt', 'count', 0),
      findFirst: record('integrationWebhookReceipt', 'findFirst', null),
    },
  };

  const instance = new IntegrationProductionReadinessService(
    prisma as never,
    {
      get: (key: string, fallback: string) =>
        options.configValues?.[key] ?? (options.enabled ? 'true' : fallback),
    } as never,
    {
      get: () =>
        options.adapter ?? {
          fetchCancellationReasons: () => undefined,
          verifyWebhookSignature: () => true,
        },
    } as never,
    {
      hasGrant: jest
        .fn()
        .mockResolvedValue(options.productionAuthorized ?? false),
    } as never,
  );

  return { instance, calls };
}

describe('retrato de prontidao', () => {
  it.each([true, false])(
    'runtime Orders requires a current scoped grant: %s',
    async (authorized) => {
      const { instance } = service({
        productionAuthorized: authorized,
        configValues: {
          NODE_ENV: 'production',
          IFOOD_ORDERS_ENABLED: 'true',
          INTEGRATION_SYNC_ENABLED: 'true',
          IFOOD_ENABLED: 'false',
          INTEGRATION_WRITES_ENABLED: 'false',
        },
      });
      const result = await instance.readiness(USER);
      expect(
        result.items.find((item) => item.key === 'ifood_runtime'),
      ).toMatchObject({
        status: authorized ? 'READY' : 'BLOCKED',
        evidence: {
          productionAuthorized: authorized,
          productionOrdersCapabilityEnabled: true,
          productionRuntimeEnabled: authorized,
        },
      });
    },
  );
  it('documenta o app declarado sem chamar o parceiro, ativar a conexao ou furar a trava produtiva', async () => {
    const { instance, calls } = service({
      connections: [
        {
          ...CONNECTION,
          config: {
            clientId: 'a448a87e-77de-42b8-8be3-4fd2baad0579',
            merchantId: 'not-authorized',
          },
        },
      ],
      configValues: {
        NODE_ENV: 'production',
        IFOOD_ENABLED: 'true',
        INTEGRATION_WRITES_ENABLED: 'true',
        INTEGRATION_SYNC_ENABLED: 'true',
      },
      // No callable methods: this read is not testConnection or a provider probe.
      adapter: {},
    });
    const result = await instance.readiness(USER);
    expect(
      result.items.find((item) => item.key === 'homologation_order'),
    ).toMatchObject({ status: 'READY' });
    // App aprovado pelo iFood em 25/09 (ifood-readiness-evidence.ts): a
    // liberacao do app fica pronta, e a loja e a operacao seguem travadas.
    expect(
      result.items.find((item) => item.key === 'ifood_application_review'),
    ).toMatchObject({
      status: 'READY',
      evidence: {
        applicationStatus: 'APPROVED',
        credentialIdentityVerified: false,
      },
    });
    expect(
      result.items.find((item) => item.key === 'ifood_merchant_authorization'),
    ).toMatchObject({ status: 'BLOCKED' });
    expect(
      result.items.find((item) => item.key === 'ifood_runtime'),
    ).toMatchObject({
      status: 'BLOCKED',
      evidence: { environment: 'production', productionRuntimeEnabled: false },
    });
    expect(
      calls.every((call) =>
        ['findMany', 'findFirst', 'count'].includes(call.op),
      ),
    ).toBe(true);
    expect(JSON.stringify(result)).not.toMatch(
      /"(?:clientSecret|secretRef|authorizedMerchantIds)"\s*:/,
    );
  });

  it('um app diferente ou clientId apenas no segredo nao herda o ensaio MaWall', async () => {
    for (const config of [
      { clientId: 'different-app' },
      { merchantId: 'store-only' },
    ]) {
      const { instance } = service({
        connections: [{ ...CONNECTION, config }],
      });
      const result = await instance.readiness(USER);
      expect(
        result.items.find((item) => item.key === 'homologation_order'),
      ).toMatchObject({ status: 'UNKNOWN' });
    }
  });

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

  it('espelho parado so vira pendencia se a autoridade de HOJE abriria venda', async () => {
    // A regra mais delicada do item: numa conexao que o dono deixou em "so
    // espelhar" DE PROPOSITO, o pedido espelhado esta exatamente como ele
    // pediu. Oferecer reprocessamento ali criaria a venda que ele decidiu nao
    // ter — e num canal com nota fiscal e estoque isso nao se desfaz com um
    // clique.
    const espelho = await service({
      mirroredNotMaterialized: 2,
      // Espelho apenas: neste modo os flags nao valem.
      orderAuthority: {
        authorityMode: 'MIRROR',
        ownsOrderLifecycle: false,
        ownsStockEffects: false,
        ownsKitchenTickets: false,
        ownsBilling: false,
        ownsFiscal: false,
      },
    }).instance.readiness(USER);

    expect(
      espelho.items.find((item) => item.key === 'orders_awaiting_reprocess'),
    ).toMatchObject({ status: 'READY' });

    // MESMA contagem, autoridade diferente: agora os dois pedidos sao venda
    // perdida. Sem este par, o teste acima passaria com a contagem em zero e
    // nao provaria porta nenhuma.
    const venda = await service({
      mirroredNotMaterialized: 2,
      orderAuthority: {
        authorityMode: 'RESTAURANT_OS_SOR',
        ownsOrderLifecycle: true,
        ownsStockEffects: true,
        ownsKitchenTickets: true,
        ownsBilling: true,
        ownsFiscal: true,
      },
    }).instance.readiness(USER);

    expect(
      venda.items.find((item) => item.key === 'orders_awaiting_reprocess'),
    ).toMatchObject({
      status: 'ACTION_REQUIRED',
      evidence: { ordersAwaitingReprocess: 2 },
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
