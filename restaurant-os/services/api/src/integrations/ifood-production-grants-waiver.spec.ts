import { BadRequestException } from '@nestjs/common';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';

/**
 * A dispensa da sonda de merchants no grant (26/09/2026).
 *
 * O app de producao so tem Order e Events; o Verificar acesso responde
 * IFOOD_MERCHANT_MODULE_REFUSED — no rascunho (fica DRAFT) ou numa conexao
 * viva sondada pela primeira vez (fica DEGRADED). Nos dois o grant so entra
 * COM `merchantProbeWaiver`, e ao entrar ativa a conexao e deixa a dispensa
 * auditada; so a renovacao sob grant que ja tem a dispensa passa sem outra.
 * Fora do estado, a dispensa e recusada com
 * IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE. Tudo sobre dubles: o banco real
 * esta em ifood-merchant-waiver.integration.spec.
 */
const KEY = Buffer.alloc(32, 7).toString('base64');
const CREDENTIAL = { clientId: 'client-aprovado', clientSecret: 'segredo' };
const EVIDENCE = {
  applicationApprovalEvidence: 'E-mail do iFood de 22/09/2026, app aprovado.',
  merchantAuthorizationEvidence:
    'Dono autorizou o app no Portal do Parceiro em 26/09/2026.',
  reason: 'Piloto de pedidos so com Order e Events.',
};
const WAIVER = {
  reason:
    'O app aprovado nao tem o modulo Merchant; posse conferida pelo dono.',
};

type Row = Record<string, unknown>;

function connection(overrides: Row = {}): Row {
  return {
    id: 'conn-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    publicId: 'pub-1',
    provider: 'ifood',
    status: 'DRAFT',
    lastErrorCode: 'IFOOD_MERCHANT_MODULE_REFUSED',
    secretRef: 'secret-ref-1',
    config: { merchantId: 'merchant-1' },
    adapterVersion: 2,
    executionRevision: 4,
    ...overrides,
  };
}

function build(row: Row, continuing: Row | null = null) {
  const grantUpdate = jest.fn((args: { data: Row }) =>
    Promise.resolve({ ...continuing, ...args.data }),
  );
  const grantCreate = jest.fn((args: { data: Row }) =>
    Promise.resolve({
      id: 'grant-novo',
      executionRevision: 4,
      expiresAt: new Date(String(args.data.expiresAt)),
      merchantProbeWaiverReason: args.data.merchantProbeWaiverReason ?? null,
      merchantProbeWaiverAt: args.data.merchantProbeWaiverAt ?? null,
    }),
  );
  const connectionUpdate = jest.fn(() => Promise.resolve({ count: 1 }));
  const audit = { createWithin: jest.fn(() => Promise.resolve(undefined)) };
  const tx = {
    $queryRaw: jest.fn(() => Promise.resolve([row])),
    integrationProductionGrant: {
      findFirst: jest.fn(() => Promise.resolve(continuing)),
      updateMany: jest.fn(() => Promise.resolve({ count: 0 })),
      create: grantCreate,
      update: grantUpdate,
    },
    integrationConnection: { updateMany: connectionUpdate },
    integrationSyncRun: { findMany: jest.fn(() => Promise.resolve([])) },
  };
  const prisma = {
    $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
      operation(tx),
    ),
  };
  const config = {
    get: jest.fn((name: string, fallback?: string) =>
      name === 'IFOOD_PRODUCTION_GRANT_KEY'
        ? KEY
        : name === 'NODE_ENV'
          ? 'production'
          : fallback,
    ),
  };
  const secrets = {
    resolve: jest.fn(() => Promise.resolve(JSON.stringify(CREDENTIAL))),
  };
  const service = new IfoodProductionGrantsService(
    prisma as never,
    config as never,
    secrets as never,
    audit as never,
  );
  return { service, grantCreate, grantUpdate, connectionUpdate, audit };
}

function issue(
  service: IfoodProductionGrantsService,
  extra: Record<string, unknown> = {},
) {
  return service.issue({
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    publicId: 'pub-1',
    actorId: 'admin-1',
    expectedExecutionRevision: 4,
    clientId: CREDENTIAL.clientId,
    merchantId: 'merchant-1',
    expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
    ...EVIDENCE,
    ...extra,
  });
}

async function refusalCode(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    const response = (error as BadRequestException).getResponse() as {
      code?: string;
    };
    return response.code;
  }
  throw new Error('esperava recusa');
}

describe('IfoodProductionGrantsService.issue — dispensa da sonda', () => {
  it('DRAFT com MODULE_REFUSED: aceita a dispensa, grava no grant, ativa a conexao e audita', async () => {
    const { service, grantCreate, connectionUpdate, audit } =
      build(connection());
    const result = await issue(service, { merchantProbeWaiver: WAIVER });

    expect(result).toMatchObject({
      renewed: false,
      id: 'grant-novo',
      modules: ['ORDER', 'EVENTS'],
      merchantProbeWaiver: { reason: WAIVER.reason },
    });
    expect(typeof result.merchantProbeWaiver?.grantedAt).toBe('string');

    const created = grantCreate.mock.calls[0][0].data;
    expect(created).toMatchObject({
      connectionId: 'conn-1',
      merchantId: 'merchant-1',
      merchantProbeWaiverReason: WAIVER.reason,
    });
    expect(created.merchantProbeWaiverAt).toBeInstanceOf(Date);

    // Mesmo efeito que o Verificar acesso positivo teria: ACTIVE, sem o
    // lastErrorCode da recusa, e a confirmacao volta a "ainda nao".
    const activation = connectionUpdate.mock.calls[0][0] as {
      where: Row;
      data: Row;
    };
    expect(activation.where).toMatchObject({
      tenantId: 'tenant-1',
      id: 'conn-1',
      executionRevision: 4,
    });
    expect(activation.data).toEqual({
      status: 'ACTIVE',
      lastErrorCode: null,
      merchantAuthorizationConfirmedAt: null,
    });

    const trail = audit.createWithin.mock.calls[0][1] as {
      action: string;
      metadata: Row;
    };
    expect(trail.action).toBe('ifood.production.granted');
    expect(trail.metadata).toMatchObject({
      merchantId: 'merchant-1',
      merchantProbeWaiver: { reason: WAIVER.reason },
    });
  });

  it('DRAFT com MODULE_REFUSED sem a dispensa: recusa com IFOOD_MERCHANT_WAIVER_REQUIRED, sem grant', async () => {
    const { service, grantCreate, connectionUpdate } = build(connection());
    await expect(refusalCode(issue(service))).resolves.toBe(
      'IFOOD_MERCHANT_WAIVER_REQUIRED',
    );
    expect(grantCreate).not.toHaveBeenCalled();
    expect(connectionUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['sonda positiva (DRAFT sem erro)', { lastErrorCode: null }],
    ['recusa de posse', { lastErrorCode: 'IFOOD_MERCHANT_NOT_OWNED' }],
    [
      'conexao viva com a loja listada',
      { status: 'ACTIVE', lastErrorCode: null, ifoodMerchantProbe: 'OWNED' },
    ],
    [
      'conexao viva degradada por outro motivo, sonda positiva',
      {
        status: 'DEGRADED',
        lastErrorCode: 'IFOOD_EVENT_POLL_FAILED',
        ifoodMerchantProbe: 'OWNED',
      },
    ],
  ])(
    'dispensa fora do estado (%s): IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE, sem grant',
    async (_label, overrides) => {
      const { service, grantCreate } = build(connection(overrides));
      await expect(
        refusalCode(issue(service, { merchantProbeWaiver: WAIVER })),
      ).resolves.toBe('IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE');
      expect(grantCreate).not.toHaveBeenCalled();
    },
  );

  it('sem a dispensa e fora do estado, o grant segue como sempre (sem waiver gravado)', async () => {
    const { service, grantCreate, connectionUpdate, audit } = build(
      connection({ lastErrorCode: null }),
    );
    const result = await issue(service);
    expect(result.merchantProbeWaiver).toBeNull();
    expect(grantCreate.mock.calls[0][0].data).not.toHaveProperty(
      'merchantProbeWaiverReason',
    );
    expect(connectionUpdate.mock.calls[0][0]).toMatchObject({
      data: { status: 'ACTIVE' },
    });
    const trail = audit.createWithin.mock.calls[0][1] as { metadata: Row };
    expect(trail.metadata.merchantProbeWaiver).toBeNull();
  });

  /*
   * A porta que a revisao de 26/09 mandou fechar: uma conexao VIVA cuja
   * sonda acabou de ser recusada por modulo (a linha legada, sonda nula,
   * sondada pela primeira vez pela rota do grant — `test()` a degrada) NAO
   * pode ganhar grant sem dispensa. Antes, so o DRAFT exigia a dispensa e o
   * grant saia sem ela, sem registro na trilha, reativando a conexao.
   */
  it.each(['ACTIVE', 'DEGRADED'])(
    'conexao viva (%s) cuja sonda acabou de ser recusada por modulo, sem grant dispensado e sem a dispensa: IFOOD_MERCHANT_WAIVER_REQUIRED, sem grant e sem tocar a conexao',
    async (status) => {
      const { service, grantCreate, connectionUpdate, audit } = build(
        connection({
          status,
          lastErrorCode: 'IFOOD_MERCHANT_MODULE_REFUSED',
          ifoodMerchantProbe: 'MODULE_REFUSED',
        }),
      );
      await expect(refusalCode(issue(service))).resolves.toBe(
        'IFOOD_MERCHANT_WAIVER_REQUIRED',
      );
      expect(grantCreate).not.toHaveBeenCalled();
      expect(connectionUpdate).not.toHaveBeenCalled();
      expect(audit.createWithin).not.toHaveBeenCalled();
    },
  );

  it('conexao viva degradada pela primeira recusa por modulo, COM a dispensa: grava, ativa e audita como no rascunho', async () => {
    const { service, grantCreate, connectionUpdate, audit } = build(
      connection({
        status: 'DEGRADED',
        lastErrorCode: 'IFOOD_MERCHANT_MODULE_REFUSED',
        ifoodMerchantProbe: 'MODULE_REFUSED',
      }),
    );
    const result = await issue(service, { merchantProbeWaiver: WAIVER });
    expect(result).toMatchObject({
      renewed: false,
      merchantProbeWaiver: { reason: WAIVER.reason },
    });
    expect(grantCreate.mock.calls[0][0].data).toMatchObject({
      merchantProbeWaiverReason: WAIVER.reason,
    });
    expect(connectionUpdate.mock.calls[0][0]).toMatchObject({
      data: {
        status: 'ACTIVE',
        lastErrorCode: null,
        merchantAuthorizationConfirmedAt: null,
      },
    });
    const trail = audit.createWithin.mock.calls[0][1] as { metadata: Row };
    expect(trail.metadata).toMatchObject({
      merchantProbeWaiver: { reason: WAIVER.reason },
    });
  });

  it('renovacao de conexao VIVA sob grant com dispensa, sem dispensa nova: mantem a que existe, nao exige outra e nao mexe no estado da conexao', async () => {
    const existing = {
      id: 'grant-vivo',
      executionRevision: 4,
      expiresAt: new Date(Date.now() + 86400000),
      merchantProbeWaiverReason: WAIVER.reason,
      merchantProbeWaiverAt: new Date('2026-09-26T13:00:00.000Z'),
    };
    const { service, grantUpdate, grantCreate, connectionUpdate, audit } =
      build(
        // O Verificar acesso repetido deu a recusa de modulo JA CONHECIDA: a
        // conexao continua ACTIVE com o lastErrorCode que tinha (null) e a
        // sonda gravada MODULE_REFUSED.
        connection({
          status: 'ACTIVE',
          lastErrorCode: null,
          ifoodMerchantProbe: 'MODULE_REFUSED',
        }),
        existing,
      );
    const result = await issue(service);
    expect(result).toMatchObject({
      renewed: true,
      id: 'grant-vivo',
      merchantProbeWaiver: {
        reason: WAIVER.reason,
        grantedAt: '2026-09-26T13:00:00.000Z',
      },
    });
    expect(grantCreate).not.toHaveBeenCalled();
    expect(grantUpdate.mock.calls[0][0].data).not.toHaveProperty(
      'merchantProbeWaiverReason',
    );
    // Nada foi provado de novo: a conexao fica como esta.
    expect(connectionUpdate).not.toHaveBeenCalled();
    // A trilha da renovacao mostra a dispensa que continua valendo.
    const trail = audit.createWithin.mock.calls[0][1] as {
      action: string;
      metadata: Row;
    };
    expect(trail.action).toBe('ifood.production.renewed');
    expect(trail.metadata).toMatchObject({
      merchantProbeWaiver: {
        reason: WAIVER.reason,
        grantedAt: '2026-09-26T13:00:00.000Z',
      },
    });
  });

  it('DEGRADED por IFOOD_MERCHANT_NOT_AUTHORIZED sob grant com dispensa: a renovacao NAO reativa a conexao (so a proxima leitura boa do polling)', async () => {
    const existing = {
      id: 'grant-vivo',
      executionRevision: 4,
      expiresAt: new Date(Date.now() + 86400000),
      merchantProbeWaiverReason: WAIVER.reason,
      merchantProbeWaiverAt: new Date('2026-09-26T13:00:00.000Z'),
    };
    const { service, connectionUpdate } = build(
      connection({
        status: 'DEGRADED',
        lastErrorCode: 'IFOOD_MERCHANT_NOT_AUTHORIZED',
        ifoodMerchantProbe: 'MODULE_REFUSED',
      }),
      existing,
    );
    const result = await issue(service);
    expect(result).toMatchObject({ renewed: true, id: 'grant-vivo' });
    expect(connectionUpdate).not.toHaveBeenCalled();
  });

  it('rascunho sob grant com dispensa (conexao retomada) continua exigindo a dispensa: sair do DRAFT e sempre ato explicito', async () => {
    const existing = {
      id: 'grant-vivo',
      executionRevision: 4,
      expiresAt: new Date(Date.now() + 86400000),
      merchantProbeWaiverReason: WAIVER.reason,
      merchantProbeWaiverAt: new Date('2026-09-26T13:00:00.000Z'),
    };
    const { service, grantUpdate, connectionUpdate } = build(
      connection(),
      existing,
    );
    await expect(refusalCode(issue(service))).resolves.toBe(
      'IFOOD_MERCHANT_WAIVER_REQUIRED',
    );
    expect(grantUpdate).not.toHaveBeenCalled();
    expect(connectionUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['motivo curto', { reason: 'curto demais' }],
    ['sem motivo', {}],
    ['motivo nao textual', { reason: 42 }],
  ])(
    'dispensa malformada (%s) e recusada antes da transacao',
    async (_label, waiver) => {
      const { service, grantCreate } = build(connection());
      await expect(
        refusalCode(issue(service, { merchantProbeWaiver: waiver })),
      ).resolves.toBe('IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE');
      expect(grantCreate).not.toHaveBeenCalled();
    },
  );
});
