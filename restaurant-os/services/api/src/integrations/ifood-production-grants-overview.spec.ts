import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import {
  ifoodCredentialFingerprint,
  ifoodModuleCredentialFingerprint,
} from './ifood-production-policy';

const KEY = Buffer.alloc(32, 7).toString('base64');
const NOW = new Date('2026-09-25T15:00:00.000Z');
const CREDENTIAL = {
  clientId: 'client-aprovado',
  clientSecret: 'segredo-novo',
};

type Row = Record<string, unknown>;

function connection(overrides: Row = {}): Row {
  return {
    id: 'conn-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    publicId: 'pub-1',
    displayName: 'Loja piloto',
    provider: 'ifood',
    status: 'DRAFT',
    secretRef: 'secret-ref-1',
    config: { merchantId: 'merchant-1' },
    adapterVersion: 2,
    executionRevision: 4,
    branch: { name: 'Matriz' },
    ...overrides,
  };
}

function grant(overrides: Row = {}): Row {
  return {
    id: 'grant-1',
    clientId: CREDENTIAL.clientId,
    merchantId: 'merchant-1',
    credentialFingerprint: ifoodCredentialFingerprint(CREDENTIAL, KEY),
    adapterVersion: 2,
    executionRevision: 4,
    grantedAt: new Date('2026-09-20T12:00:00.000Z'),
    expiresAt: new Date('2026-10-10T12:00:00.000Z'),
    applicationApprovalEvidence: 'E-mail do iFood de 25/09/2026.',
    merchantAuthorizationEvidence: 'Loja autorizou no Portal do Parceiro.',
    reason: 'Piloto de pedidos na loja piloto.',
    ...overrides,
  };
}

function build(options: {
  connections: Row[];
  grants?: Record<string, Row | null>;
  key?: string;
  secret?: string | Error;
}) {
  const grantQueries: Row[] = [];
  const prisma = {
    integrationConnection: {
      findMany: jest.fn(() => Promise.resolve(options.connections)),
    },
    integrationProductionGrant: {
      findFirst: jest.fn((args: { where: Row }) => {
        grantQueries.push(args.where);
        return Promise.resolve(
          options.grants?.[
            `${String(args.where.connectionId)}:${String(args.where.module)}`
          ] ??
            (args.where.module === 'ORDERS'
              ? options.grants?.[String(args.where.connectionId)]
              : null) ??
            null,
        );
      }),
    },
  };
  const secrets = {
    resolve: jest.fn(() =>
      options.secret instanceof Error
        ? Promise.reject(options.secret)
        : Promise.resolve(options.secret ?? JSON.stringify(CREDENTIAL)),
    ),
  };
  const config = {
    get: jest.fn((name: string, fallback?: string) =>
      name === 'IFOOD_PRODUCTION_GRANT_KEY' ? (options.key ?? KEY) : fallback,
    ),
  };
  const service = new IfoodProductionGrantsService(
    prisma as never,
    config as never,
    secrets as never,
    { createWithin: jest.fn() } as never,
  );
  return { service, grantQueries, prisma };
}

describe('IfoodProductionGrantsService.overview', () => {
  it('validates each management grant with its module binding without exposing the HMAC', async () => {
    const original = ifoodCredentialFingerprint(CREDENTIAL, KEY);
    const { service } = build({
      connections: [connection()],
      grants: {
        'conn-1:REVIEW': grant({
          module: 'REVIEW',
          credentialFingerprint: ifoodModuleCredentialFingerprint(
            original,
            KEY,
            'REVIEW',
          ),
        }),
        'conn-1:CATALOG': grant({
          module: 'CATALOG',
          credentialFingerprint: original,
        }),
      },
    });
    const view = await service.overview('tenant-1', NOW);
    expect(
      view.connections[0].moduleGrants.find(
        (entry) => entry.module === 'REVIEW',
      )?.grant?.valid,
    ).toBe(true);
    expect(
      view.connections[0].moduleGrants.find(
        (entry) => entry.module === 'CATALOG',
      )?.grant?.valid,
    ).toBe(false);
    expect(view.connections[0].grant).toBeNull();
    expect(JSON.stringify(view)).not.toContain('credentialFingerprint');
  });
  it('mostra a identidade efetiva e o grant vivo que ainda vale', async () => {
    const { service, grantQueries } = build({
      connections: [connection()],
      grants: { 'conn-1': grant() },
    });

    const view = await service.overview('tenant-1', NOW);

    expect(view.generatedAt).toBe(NOW.toISOString());
    expect(view.connections).toEqual([
      expect.objectContaining({
        branchId: 'branch-1',
        branchName: 'Matriz',
        publicId: 'pub-1',
        status: 'DRAFT',
        executionRevision: 4,
        merchantId: 'merchant-1',
        clientId: 'client-aprovado',
        identityError: null,
        grant: expect.objectContaining({
          id: 'grant-1',
          valid: true,
          expired: false,
          expiresAt: '2026-10-10T12:00:00.000Z',
        }),
      }),
    ]);
    // So o grant NAO revogado entra no quadro, e sempre desta conexao.
    expect(grantQueries).toEqual(
      ['ORDERS', 'MERCHANT', 'REVIEW', 'CATALOG'].map((module) => ({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        connectionId: 'conn-1',
        provider: 'ifood',
        module,
        revokedAt: null,
      })),
    );
    expect(
      view.connections[0].moduleGrants
        .slice(1)
        .every((entry) => entry.grant === null),
    ).toBe(true);
    // Nenhum segredo sai: nem o segredo, nem a impressao digital.
    expect(JSON.stringify(view)).not.toContain(CREDENTIAL.clientSecret);
    expect(JSON.stringify(view)).not.toContain('credentialFingerprint');
  });

  it.each([
    ['vencido', { expiresAt: new Date('2026-09-25T14:59:59.000Z') }],
    ['de outra revisao', { executionRevision: 3 }],
    ['de outra versao do adapter', { adapterVersion: 1 }],
    ['de outro aplicativo', { clientId: 'client-teste' }],
    ['de outra loja', { merchantId: 'merchant-2' }],
    ['de outra credencial', { credentialFingerprint: 'f'.repeat(64) }],
  ])(
    'grant %s aparece, mas nao vale (o mesmo veredito do agendador)',
    async (_label, override) => {
      const { service } = build({
        connections: [connection()],
        grants: { 'conn-1': grant(override) },
      });
      const [row] = (await service.overview('tenant-1', NOW)).connections;
      expect(row.grant?.valid).toBe(false);
    },
  );

  it('sem a chave do grant, diz o motivo em vez de falhar calado', async () => {
    const { service } = build({
      connections: [connection()],
      grants: { 'conn-1': grant() },
      key: '',
    });
    const [row] = (await service.overview('tenant-1', NOW)).connections;
    expect(row.identityError).toBe('IFOOD_PRODUCTION_KEY_MISSING');
    expect(row.clientId).toBeNull();
    // A loja continua visivel pela configuracao da conexao.
    expect(row.merchantId).toBe('merchant-1');
    expect(row.grant?.valid).toBe(false);
  });

  it('conexao sem credencial selada nao tem identidade nem grant valido', async () => {
    const { service } = build({
      connections: [connection({ secretRef: null })],
      grants: { 'conn-1': null },
    });
    const [row] = (await service.overview('tenant-1', NOW)).connections;
    expect(row).toMatchObject({
      identityError: 'IFOOD_PRODUCTION_SOURCE_INVALID',
      clientId: null,
      grant: null,
    });
  });

  it('segredo ilegivel vira motivo, nunca excecao do quadro inteiro', async () => {
    const { service } = build({
      connections: [
        connection(),
        connection({ id: 'conn-2', publicId: 'pub-2' }),
      ],
      secret: new Error('cofre indisponivel'),
    });
    const view = await service.overview('tenant-1', NOW);
    expect(view.connections.map((row) => row.identityError)).toEqual([
      'IFOOD_PRODUCTION_SOURCE_INVALID',
      'IFOOD_PRODUCTION_SOURCE_INVALID',
    ]);
  });

  /*
   * 26/09/2026 — o quadro mostra a sonda de merchants da conexao, a primeira
   * leitura que confirmou a autorizacao e, no grant vivo, a dispensa aceita
   * pelo dono (quem le precisa saber que a posse NAO veio da lista).
   */
  it('expoe merchantProbe, merchantAuthorizationConfirmedAt e a dispensa do grant vivo', async () => {
    const { service } = build({
      connections: [
        connection({
          status: 'ACTIVE',
          ifoodMerchantProbe: 'MODULE_REFUSED',
          merchantAuthorizationConfirmedAt: new Date(
            '2026-09-26T13:05:00.000Z',
          ),
        }),
      ],
      grants: {
        'conn-1': grant({
          merchantProbeWaiverReason:
            'O app aprovado nao tem o modulo Merchant; posse conferida.',
          merchantProbeWaiverAt: new Date('2026-09-26T13:00:00.000Z'),
        }),
      },
    });
    const [row] = (await service.overview('tenant-1', NOW)).connections;
    expect(row).toMatchObject({
      merchantProbe: 'MODULE_REFUSED',
      merchantAuthorizationConfirmedAt: '2026-09-26T13:05:00.000Z',
    });
    expect(row.grant?.merchantProbeWaiver).toEqual({
      reason: 'O app aprovado nao tem o modulo Merchant; posse conferida.',
      grantedAt: '2026-09-26T13:00:00.000Z',
    });
  });

  it('conexao nunca sondada e grant sem dispensa: UNKNOWN, null e null', async () => {
    const { service } = build({
      connections: [connection()],
      grants: { 'conn-1': grant() },
    });
    const [row] = (await service.overview('tenant-1', NOW)).connections;
    expect(row).toMatchObject({
      merchantProbe: 'UNKNOWN',
      merchantAuthorizationConfirmedAt: null,
    });
    expect(row.grant?.merchantProbeWaiver).toBeNull();
  });

  /*
   * 04/11/2026 — uma loja por marca. A linha diz de qual marca e; sem marca, numa
   * filial com marcas, e a loja principal; filial sem marcas segue como antes.
   */
  it.each([
    [
      'conexao de uma marca',
      {
        brand: { name: 'Dom Vitorio' },
        branch: { name: 'Sorocaba', _count: { brands: 2 } },
      },
      { brandName: 'Dom Vitorio', mainStore: false },
    ],
    [
      'conexao sem marca em filial com marcas',
      { brand: null, branch: { name: 'Sorocaba', _count: { brands: 2 } } },
      { brandName: null, mainStore: true },
    ],
    [
      'filial sem marcas',
      { brand: null, branch: { name: 'Sorocaba', _count: { brands: 0 } } },
      { brandName: null, mainStore: false },
    ],
  ])('%s', async (_label, overrides, expected) => {
    const { service, prisma } = build({
      connections: [connection(overrides)],
    });
    const [row] = (await service.overview('tenant-1', NOW)).connections;
    expect(row).toMatchObject(expected);
    expect(prisma.integrationConnection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          brand: { select: { name: true } },
          branch: {
            select: { name: true, _count: { select: { brands: true } } },
          },
        }) as unknown,
      }),
    );
  });

  it('so le conexoes iFood da conta pedida', async () => {
    const { service, prisma } = build({ connections: [] });
    await service.overview('tenant-9', NOW);
    expect(prisma.integrationConnection.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-9', provider: 'ifood' },
      }),
    );
  });
});
