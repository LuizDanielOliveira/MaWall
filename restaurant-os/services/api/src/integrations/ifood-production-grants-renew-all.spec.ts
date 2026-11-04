import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import {
  IfoodProductionGrantsService,
  type RenewAllIfoodProductionGrants,
} from './ifood-production-grants.service';
import {
  ifoodCredentialFingerprint,
  ifoodModuleCredentialFingerprint,
} from './ifood-production-policy';

/**
 * RENOVAR TODAS DESTA CONTA (04/11/2026).
 *
 * Com uma loja por marca e ate quatro modulos, sao ate doze renovacoes por mes,
 * e a que vencer para de receber pedido. Estes casos prendem o que a acao em lote
 * nao pode perder da renovacao unitaria (evidencia do grant vivo, auditoria por
 * grant, teto de 30 dias, diagnostico antes de `issue()`) e o que ela tem de mais
 * estreito: nunca emite, e uma linha que falha nao leva as outras. Tudo sobre
 * dubles, com o banco de mentira abaixo guardando os grants e desfazendo a
 * transacao da linha que lanca; a transacao real fica para a integracao.
 */
const KEY = Buffer.alloc(32, 7).toString('base64');
const NOW = new Date('2026-11-04T15:00:00.000Z');
const NEW_EXPIRY = new Date('2026-12-01T02:59:00.000Z').toISOString();
const REASON = 'Renovacao mensal das lojas da conta.';
const CREDENTIAL = { clientId: 'client-aprovado', clientSecret: 'segredo' };
const ORIGINAL = ifoodCredentialFingerprint(CREDENTIAL, KEY);

type Row = Record<string, unknown>;

function connection(id: string, overrides: Row = {}): Row {
  return {
    id,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    publicId: `pub-${id}`,
    displayName: `Loja ${id}`,
    provider: 'ifood',
    status: 'ACTIVE',
    lastErrorCode: null,
    secretRef: `secret-${id}`,
    config: { merchantId: `merchant-${id}` },
    adapterVersion: 2,
    executionRevision: 4,
    ifoodMerchantProbe: 'OWNED',
    brand: null,
    branch: { name: 'Sorocaba', _count: { brands: 2 } },
    ...overrides,
  };
}

function grant(connectionId: string, module = 'ORDERS', overrides: Row = {}) {
  return {
    id: `grant-${connectionId}-${module}`,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId,
    provider: 'ifood',
    module,
    clientId: CREDENTIAL.clientId,
    merchantId: `merchant-${connectionId}`,
    credentialFingerprint: ifoodModuleCredentialFingerprint(
      ORIGINAL,
      KEY,
      module as never,
    ),
    adapterVersion: 2,
    executionRevision: 4,
    grantedAt: new Date('2026-10-20T12:00:00.000Z'),
    expiresAt: new Date('2026-11-08T12:00:00.000Z'),
    revokedAt: null,
    applicationApprovalEvidence: `Aprovacao de ${connectionId}/${module} pelo iFood.`,
    merchantAuthorizationEvidence: `Portal do Parceiro de ${connectionId}/${module}.`,
    reason: 'Motivo antigo da emissao.',
    merchantProbeWaiverReason: null,
    merchantProbeWaiverAt: null,
    ...overrides,
  };
}

function build(options: {
  connections: Row[];
  grants: Array<ReturnType<typeof grant>>;
  secret?: string | Error;
  nodeEnv?: string;
  /** Lanca dentro do `issue()` desta linha, antes de gravar o grant. */
  failUpdate?: (grantId: string) => Error | null;
  /** Os runs que o `issue()` de um grant novo acha para encerrar. */
  staleRuns?: Array<{ id: string }>;
  failBatchAudit?: boolean;
  /** Mexe no banco entre a previa e a trava da linha. */
  beforeLock?: (rows: {
    grants: Array<ReturnType<typeof grant>>;
    connections: Row[];
  }) => void;
}) {
  const grants = options.grants.map((row) => ({ ...row }));
  const connections = options.connections.map((row) => ({ ...row }));
  const audits: Array<{ action: string; entityId: string; metadata: Row }> = [];
  const batches: Array<{ action: string; metadata: Row }> = [];
  const writes = {
    create: jest.fn((args: { data: Row }) =>
      Promise.resolve({
        ...grant('novo', String(args.data.module)),
        ...args.data,
        id: 'grant-novo',
        grantedAt: NOW,
      }),
    ),
    revokeMany: jest.fn(),
  };

  const matchesLive = (row: (typeof grants)[number], where: Row) =>
    row.connectionId === where.connectionId &&
    row.module === where.module &&
    row.revokedAt === null &&
    (!where.expiresAt ||
      row.expiresAt > (where.expiresAt as { gt: Date }).gt) &&
    (!where.credentialFingerprint ||
      row.credentialFingerprint === where.credentialFingerprint);

  const client = {
    $queryRaw: jest.fn((sql: { values: unknown[] }) => {
      options.beforeLock?.({ grants, connections });
      return Promise.resolve(
        connections.filter((row) => row.publicId === sql.values[2]),
      );
    }),
    integrationConnection: {
      findMany: jest.fn(() => Promise.resolve(connections)),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
    integrationProductionGrant: {
      findFirst: jest.fn((args: { where: Row }) =>
        Promise.resolve(
          grants.find((row) => matchesLive(row, args.where)) ?? null,
        ),
      ),
      update: jest.fn((args: { where: { id: string }; data: Row }) => {
        const failure = options.failUpdate?.(args.where.id);
        if (failure) return Promise.reject(failure);
        const row = grants.find((entry) => entry.id === args.where.id)!;
        Object.assign(row, args.data);
        return Promise.resolve(row);
      }),
      create: writes.create,
      updateMany: writes.revokeMany,
    },
    integrationSyncRun: {
      findMany: jest.fn(() => Promise.resolve(options.staleRuns ?? [])),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
    integrationExternalRecord: {
      deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
    },
  };
  const audit = {
    createWithin: jest.fn(
      (
        _tx: unknown,
        entry: { action: string; entityId: string; metadata: Row },
      ) => {
        audits.push(entry);
        return Promise.resolve(undefined);
      },
    ),
    create: jest.fn((entry: { action: string; metadata: Row }) => {
      if (options.failBatchAudit) return Promise.reject(new Error('audit'));
      batches.push(entry);
      return Promise.resolve(undefined);
    }),
  };
  const prisma = {
    ...client,
    runWithTransaction: jest.fn(
      (_tx: unknown, operation: () => Promise<unknown>) => operation(),
    ),
    $transaction: jest.fn<
      Promise<unknown>,
      [(tx: typeof client) => Promise<unknown>, unknown?]
    >(async (operation) => {
      // A transacao que lanca nao deixa rastro no banco de mentira.
      const before = grants.map((row) => ({ ...row }));
      const auditCount = audits.length;
      try {
        return await operation(client);
      } catch (error) {
        grants.forEach((row, index) => Object.assign(row, before[index]));
        audits.length = auditCount;
        throw error;
      }
    }),
  };
  const config = {
    get: jest.fn((name: string, fallback?: string) =>
      name === 'IFOOD_PRODUCTION_GRANT_KEY'
        ? KEY
        : name === 'NODE_ENV'
          ? (options.nodeEnv ?? 'production')
          : fallback,
    ),
  };
  const secrets = {
    resolve: jest.fn(() =>
      options.secret instanceof Error
        ? Promise.reject(options.secret)
        : Promise.resolve(options.secret ?? JSON.stringify(CREDENTIAL)),
    ),
  };
  const service = new IfoodProductionGrantsService(
    prisma as never,
    config as never,
    secrets as never,
    audit as never,
  );
  const probe = jest.fn<Promise<unknown>, [{ publicId: string }]>(() =>
    Promise.resolve(false),
  );
  const renew = (overrides: Partial<RenewAllIfoodProductionGrants> = {}) =>
    service.renewAllLive(
      {
        tenantId: 'tenant-1',
        actorId: 'admin-1',
        expiresAt: NEW_EXPIRY,
        reason: REASON,
        probe,
        ...overrides,
      },
      NOW,
    );
  return {
    service,
    renew,
    probe,
    grants,
    audits,
    batches,
    writes,
    prisma,
    client,
  };
}

const outcomes = (result: {
  lines: Array<{
    publicId: string;
    module: string;
    outcome: string;
    code: string | null;
  }>;
}) =>
  result.lines.map(
    (line) =>
      `${line.publicId}/${line.module}:${line.outcome}${line.code ? `:${line.code}` : ''}`,
  );

describe('IfoodProductionGrantsService.renewAllLive', () => {
  // `new Date()` de `issue()` precisa caber na janela de 30 dias de NEW_EXPIRY.
  beforeAll(() => jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick'] }));
  afterAll(() => jest.useRealTimers());

  it('renova varias conexoes e modulos com a mesma validade, repetindo a evidencia de cada grant', async () => {
    const { renew, grants, writes, probe } = build({
      connections: [connection('a'), connection('b')],
      grants: [grant('a'), grant('a', 'REVIEW'), grant('b')],
    });
    const result = await renew();

    expect(outcomes(result)).toEqual([
      'pub-a/ORDERS:RENEWED',
      'pub-a/REVIEW:RENEWED',
      'pub-b/ORDERS:RENEWED',
    ]);
    expect(result.totals).toEqual({ renewed: 3, skipped: 0, failed: 0 });
    expect(result.expiresAt).toBe(NEW_EXPIRY);
    for (const row of grants) {
      expect(row.expiresAt).toEqual(new Date(NEW_EXPIRY));
      expect(row.reason).toBe(REASON);
      expect(row.applicationApprovalEvidence).toBe(
        `Aprovacao de ${row.connectionId}/${row.module} pelo iFood.`,
      );
      expect(row.merchantAuthorizationEvidence).toBe(
        `Portal do Parceiro de ${row.connectionId}/${row.module}.`,
      );
    }
    // Renovar nao emite nem revoga.
    expect(writes.create).not.toHaveBeenCalled();
    expect(writes.revokeMany).not.toHaveBeenCalled();
    // O diagnostico nao depende do modulo: uma vez por conexao.
    expect(probe.mock.calls.map(([source]) => source.publicId)).toEqual([
      'pub-a',
      'pub-b',
    ]);
  });

  it('deixa uma trilha de auditoria por grant, a mesma da renovacao unitaria', async () => {
    const { renew, audits } = build({
      connections: [connection('a')],
      grants: [grant('a'), grant('a', 'CATALOG')],
    });
    await renew();

    expect(audits.map((entry) => [entry.action, entry.entityId])).toEqual([
      ['ifood.production.renewed', 'grant-a-ORDERS'],
      ['ifood.production.renewed', 'grant-a-CATALOG'],
    ]);
    expect(audits[0]).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      userId: 'admin-1',
      entity: 'IntegrationProductionGrant',
      metadata: {
        connectionId: 'a',
        merchantId: 'merchant-a',
        modules: ['ORDER', 'EVENTS'],
        expiresAt: NEW_EXPIRY,
        reason: REASON,
        applicationApprovalEvidence: 'Aprovacao de a/ORDERS pelo iFood.',
        merchantAuthorizationEvidence: 'Portal do Parceiro de a/ORDERS.',
      },
    });
  });

  it('cada linha tem a propria transacao, e o diagnostico roda dentro dela', async () => {
    const { renew, prisma, probe } = build({
      connections: [connection('a'), connection('b')],
      grants: [grant('a'), grant('a', 'MERCHANT'), grant('b')],
    });
    let insideAtProbe = 0;
    probe.mockImplementation(() => {
      insideAtProbe = prisma.runWithTransaction.mock.calls.length;
      return Promise.resolve(false);
    });
    await renew();

    // Uma por linha. O `$transaction` de `issue()` entra na ambiente em
    // producao; aqui o dublê o conta de novo, por isso sao duas por linha.
    expect(prisma.runWithTransaction).toHaveBeenCalledTimes(3);
    expect(prisma.$transaction).toHaveBeenCalledTimes(6);
    expect(prisma.$transaction.mock.calls[0][1]).toEqual({
      maxWait: 2_000,
      timeout: 30_000,
    });
    expect(insideAtProbe).toBeGreaterThan(0);
  });

  it('nunca emite onde nao ha grant vivo: sem grant e vencido ficam de fora, sem diagnostico', async () => {
    const { renew, writes, probe, audits } = build({
      connections: [connection('a'), connection('b')],
      grants: [
        grant('b', 'ORDERS', {
          expiresAt: new Date('2026-11-01T12:00:00.000Z'),
        }),
      ],
    });
    const result = await renew();

    expect(outcomes(result)).toEqual([
      'pub-a/ORDERS:SKIPPED:NO_LIVE_GRANT',
      'pub-b/ORDERS:SKIPPED:GRANT_EXPIRED',
    ]);
    expect(writes.create).not.toHaveBeenCalled();
    expect(writes.revokeMany).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
    expect(audits).toEqual([]);
  });

  it('gestao nunca autorizada nao vira linha; Pedidos sem grant vira', async () => {
    const { renew } = build({
      connections: [connection('a')],
      grants: [grant('a', 'REVIEW')],
    });
    const result = await renew();
    expect(outcomes(result)).toEqual([
      'pub-a/ORDERS:SKIPPED:NO_LIVE_GRANT',
      'pub-a/REVIEW:RENEWED',
    ]);
  });

  it.each([
    ['de outra revisao', { executionRevision: 3 }],
    ['de outra versao do adapter', { adapterVersion: 1 }],
    ['de outro aplicativo', { clientId: 'client-teste' }],
    ['de outra loja', { merchantId: 'merchant-z' }],
    ['de outra credencial', { credentialFingerprint: 'f'.repeat(64) }],
  ])(
    'grant vivo %s (STALE) fica de fora com o motivo, sem emitir por cima',
    async (_label, override) => {
      const { renew, writes, probe, grants } = build({
        connections: [connection('a')],
        grants: [grant('a', 'ORDERS', override)],
      });
      const before = grants[0].expiresAt;
      const result = await renew();

      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:SKIPPED:IDENTITY_CHANGED',
      ]);
      expect(grants[0].expiresAt).toBe(before);
      expect(writes.create).not.toHaveBeenCalled();
      expect(writes.revokeMany).not.toHaveBeenCalled();
      expect(probe).not.toHaveBeenCalled();
    },
  );

  it('identidade ilegivel (BLOCKED) fica de fora com o motivo', async () => {
    const { renew, writes, probe } = build({
      connections: [connection('a')],
      grants: [grant('a')],
      secret: new Error('cofre indisponivel'),
    });
    const result = await renew();
    expect(outcomes(result)).toEqual([
      'pub-a/ORDERS:SKIPPED:IDENTITY_UNREADABLE',
    ]);
    expect(writes.create).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
    // A mensagem do cofre nao sobe para a tela.
    expect(JSON.stringify(result)).not.toContain('cofre');
  });

  it.each([
    ['PAUSED', 'CONNECTION_CLOSED'],
    ['DISCONNECTED', 'CONNECTION_CLOSED'],
    // Sair do DRAFT e ato explicito do dono: a unitaria ativaria a conexao.
    ['DRAFT', 'CONNECTION_DRAFT'],
  ])('conexao %s com grant vivo fica de fora: %s', async (status, expected) => {
    const { renew, probe, grants } = build({
      connections: [connection('a', { status })],
      grants: [grant('a')],
    });
    const before = grants[0].expiresAt;
    const result = await renew();
    expect(outcomes(result)).toEqual([`pub-a/ORDERS:SKIPPED:${expected}`]);
    expect(grants[0].expiresAt).toBe(before);
    expect(probe).not.toHaveBeenCalled();
  });

  describe('o que a renovacao unitaria recusaria', () => {
    const refused = { ifoodMerchantProbe: 'MODULE_REFUSED' };
    const waived = {
      merchantProbeWaiverReason: 'O app nao tem o modulo Merchant; conferido.',
      merchantProbeWaiverAt: new Date('2026-10-01T12:00:00.000Z'),
    };

    it('Orders sob recusa de modulo, sem dispensa gravada: fica de fora', async () => {
      const { renew, probe } = build({
        connections: [connection('a', refused)],
        grants: [grant('a')],
      });
      const result = await renew();
      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:SKIPPED:IFOOD_MERCHANT_WAIVER_REQUIRED',
      ]);
      expect(probe).not.toHaveBeenCalled();
    });

    it('Orders sob grant com dispensa renova e mantem a dispensa; gestao fica de fora', async () => {
      const { renew, grants, audits } = build({
        connections: [connection('a', refused)],
        grants: [grant('a', 'ORDERS', waived), grant('a', 'REVIEW')],
      });
      const result = await renew();
      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:RENEWED',
        'pub-a/REVIEW:SKIPPED:IFOOD_PRODUCTION_MANAGEMENT_PROBE_REQUIRED',
      ]);
      expect(grants[0].merchantProbeWaiverReason).toBe(
        waived.merchantProbeWaiverReason,
      );
      expect(audits).toHaveLength(1);
      expect(audits[0].metadata).toMatchObject({
        merchantProbeWaiver: { reason: waived.merchantProbeWaiverReason },
      });
    });

    it('evidencia gravada curta demais: fica de fora em vez de falhar no meio', async () => {
      const { renew, probe } = build({
        connections: [connection('a')],
        grants: [
          grant('a', 'ORDERS', { applicationApprovalEvidence: 'curta' }),
        ],
      });
      const result = await renew();
      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:SKIPPED:EVIDENCE_INVALID',
      ]);
      expect(probe).not.toHaveBeenCalled();
    });
  });

  it('a falha numa linha nao afeta as outras, e a resposta traz o codigo', async () => {
    const { renew, grants, audits } = build({
      connections: [connection('a'), connection('b')],
      grants: [grant('a'), grant('a', 'REVIEW'), grant('b')],
      failUpdate: (id) =>
        id === 'grant-a-ORDERS' ? new Error('deadlock detected') : null,
    });
    const result = await renew();

    expect(outcomes(result)).toEqual([
      'pub-a/ORDERS:FAILED:IFOOD_RENEWAL_FAILED',
      'pub-a/REVIEW:RENEWED',
      'pub-b/ORDERS:RENEWED',
    ]);
    expect(result.totals).toEqual({ renewed: 2, skipped: 0, failed: 1 });
    // A que falhou ficou como estava; as outras foram gravadas e auditadas.
    expect(grants[0].expiresAt).toEqual(new Date('2026-11-08T12:00:00.000Z'));
    expect(grants[1].expiresAt).toEqual(new Date(NEW_EXPIRY));
    expect(grants[2].expiresAt).toEqual(new Date(NEW_EXPIRY));
    expect(audits.map((entry) => entry.entityId)).toEqual([
      'grant-a-REVIEW',
      'grant-b-ORDERS',
    ]);
    // A mensagem da excecao nunca sobe.
    expect(JSON.stringify(result)).not.toContain('deadlock');
  });

  it('diagnostico recusado: as linhas daquela conexao falham com o codigo, sem repetir o iFood, e a proxima loja segue', async () => {
    const { renew, probe, grants, audits } = build({
      connections: [connection('a'), connection('b')],
      grants: [grant('a'), grant('a', 'REVIEW'), grant('b')],
    });
    probe.mockImplementation((source) =>
      source.publicId === 'pub-a'
        ? Promise.reject(
            new BadGatewayException({
              code: 'IFOOD_MERCHANT_NOT_OWNED',
              message: 'corpo do parceiro',
              retryable: false,
            }),
          )
        : Promise.resolve(false),
    );
    const result = await renew();

    expect(outcomes(result)).toEqual([
      'pub-a/ORDERS:FAILED:IFOOD_MERCHANT_NOT_OWNED',
      'pub-a/REVIEW:FAILED:IFOOD_MERCHANT_NOT_OWNED',
      'pub-b/ORDERS:RENEWED',
    ]);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(grants[0].reason).toBe('Motivo antigo da emissao.');
    expect(grants[1].reason).toBe('Motivo antigo da emissao.');
    expect(audits.map((entry) => entry.entityId)).toEqual(['grant-b-ORDERS']);
    expect(JSON.stringify(result)).not.toContain('corpo do parceiro');
  });

  it('o grant revogado entre a previa e a trava da linha falha, sem emitir outro', async () => {
    const { renew, writes, audits } = build({
      connections: [connection('a')],
      grants: [grant('a')],
      beforeLock: ({ grants }) => {
        grants[0].revokedAt = new Date() as never;
      },
    });
    const result = await renew();

    expect(outcomes(result)).toEqual([
      'pub-a/ORDERS:FAILED:IFOOD_RENEWAL_GRANT_NOT_LIVE',
    ]);
    expect(writes.create).not.toHaveBeenCalled();
    expect(writes.revokeMany).not.toHaveBeenCalled();
    expect(audits).toEqual([]);
  });

  it('a conexao que volta ao rascunho ate a trava falha, sem sair do DRAFT', async () => {
    const { renew, client, audits } = build({
      connections: [connection('a')],
      grants: [grant('a')],
      beforeLock: ({ connections }) => {
        connections[0].status = 'DRAFT';
      },
    });
    const result = await renew();
    expect(outcomes(result)).toEqual(['pub-a/ORDERS:FAILED:CONNECTION_DRAFT']);
    expect(client.integrationConnection.updateMany).not.toHaveBeenCalled();
    expect(audits).toEqual([]);
  });

  it('a revisao que muda ate a trava falha com a classe da recusa', async () => {
    const { renew, audits } = build({
      connections: [connection('a')],
      grants: [grant('a')],
      beforeLock: ({ connections }) => {
        connections[0].executionRevision = 5;
      },
    });
    const result = await renew();
    expect(outcomes(result)).toEqual([
      'pub-a/ORDERS:FAILED:IFOOD_RENEWAL_CONFLICT',
    ]);
    expect(audits).toEqual([]);
  });

  it('repetir o clique com a mesma data nao faz nada: nem grant, nem sonda, nem outra trilha de renovacao', async () => {
    const { renew, grants, writes, probe, audits } = build({
      connections: [connection('a')],
      grants: [grant('a')],
    });
    await renew();
    const second = await renew();

    expect(outcomes(second)).toEqual([
      'pub-a/ORDERS:SKIPPED:ALREADY_AT_EXPIRY',
    ]);
    expect(grants).toHaveLength(1);
    expect(grants[0].id).toBe('grant-a-ORDERS');
    expect(grants[0].expiresAt).toEqual(new Date(NEW_EXPIRY));
    expect(writes.create).not.toHaveBeenCalled();
    expect(writes.revokeMany).not.toHaveBeenCalled();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(audits).toHaveLength(1);
  });

  describe('a loja que o polling disse nao autorizada', () => {
    const notAuthorized = {
      status: 'DEGRADED',
      lastErrorCode: 'IFOOD_MERCHANT_NOT_AUTHORIZED',
      ifoodMerchantProbe: 'MODULE_REFUSED',
    };
    const waived = {
      merchantProbeWaiverReason: 'O app nao tem o modulo Merchant; conferido.',
      merchantProbeWaiverAt: new Date('2026-10-01T12:00:00.000Z'),
    };

    it('grant com dispensa fica de fora: o lote nao repete "a loja autorizou"', async () => {
      const { renew, service, probe, grants, audits } = build({
        connections: [connection('a', notAuthorized)],
        grants: [grant('a', 'ORDERS', waived)],
      });
      const before = { ...grants[0] };
      const view = await service.overview('tenant-1', NOW);
      expect(view.renewalPlan[0].code).toBe('IFOOD_MERCHANT_NOT_AUTHORIZED');

      const result = await renew();
      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:SKIPPED:IFOOD_MERCHANT_NOT_AUTHORIZED',
      ]);
      expect(grants[0]).toEqual(before);
      expect(probe).not.toHaveBeenCalled();
      expect(audits).toEqual([]);
    });

    it('o aviso do polling que chega durante a sonda tambem barra a linha, sob a trava', async () => {
      const { renew, audits, grants } = build({
        connections: [connection('a')],
        grants: [grant('a')],
        beforeLock: ({ connections }) => {
          connections[0].lastErrorCode = 'IFOOD_MERCHANT_NOT_AUTHORIZED';
        },
      });
      const before = grants[0].expiresAt;
      const result = await renew();
      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:FAILED:IFOOD_MERCHANT_NOT_AUTHORIZED',
      ]);
      expect(grants[0].expiresAt).toBe(before);
      expect(audits).toEqual([]);
    });
  });

  describe('a data escolhida nao pode encurtar', () => {
    it('grant com mais validade que a data fica de fora, e o outro renova', async () => {
      const longer = new Date('2026-12-20T12:00:00.000Z');
      const { renew, grants, probe, audits } = build({
        connections: [connection('a'), connection('b')],
        grants: [
          grant('a', 'ORDERS', { expiresAt: longer }),
          grant('a', 'REVIEW'),
          grant('b'),
        ],
      });
      const result = await renew();

      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:SKIPPED:WOULD_SHORTEN_EXPIRY',
        'pub-a/REVIEW:RENEWED',
        'pub-b/ORDERS:RENEWED',
      ]);
      expect(grants[0].expiresAt).toBe(longer);
      expect(grants[0].reason).toBe('Motivo antigo da emissao.');
      expect(probe).toHaveBeenCalledTimes(2);
      expect(audits).toHaveLength(2);
    });

    it('sem nada a alongar, nao chama o iFood', async () => {
      const { renew, probe } = build({
        connections: [connection('a')],
        grants: [
          grant('a', 'ORDERS', {
            expiresAt: new Date('2026-12-20T12:00:00.000Z'),
          }),
        ],
      });
      await renew();
      expect(probe).not.toHaveBeenCalled();
    });

    it('a renovacao que alongou outro lote ate a trava tambem nao e desfeita', async () => {
      const { renew, grants, audits } = build({
        connections: [connection('a')],
        grants: [grant('a')],
        beforeLock: ({ grants: rows }) => {
          rows[0].expiresAt = new Date('2026-12-20T12:00:00.000Z');
        },
      });
      const result = await renew();
      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:FAILED:WOULD_SHORTEN_EXPIRY',
      ]);
      expect(grants[0].reason).toBe('Motivo antigo da emissao.');
      expect(audits).toEqual([]);
    });
  });

  describe('o polling que toca a conexao durante a sonda', () => {
    const stateChanged = () =>
      new ConflictException({
        code: 'INTEGRATION_CONNECTION_STATE_CHANGED',
        message: 'A conexao mudou durante o teste.',
      });

    it('a linha tenta de novo uma vez, em transacao nova, e renova', async () => {
      const { renew, probe, prisma, grants } = build({
        connections: [connection('a')],
        grants: [grant('a')],
      });
      probe.mockRejectedValueOnce(stateChanged());
      const result = await renew();

      expect(outcomes(result)).toEqual(['pub-a/ORDERS:RENEWED']);
      expect(probe).toHaveBeenCalledTimes(2);
      expect(prisma.runWithTransaction).toHaveBeenCalledTimes(2);
      expect(grants[0].expiresAt).toEqual(new Date(NEW_EXPIRY));
    });

    it('cruzar duas vezes vira falha com o codigo, sem terceira sonda, e a proxima loja segue', async () => {
      const { renew, probe } = build({
        connections: [connection('a'), connection('b')],
        grants: [grant('a'), grant('a', 'REVIEW'), grant('b')],
      });
      probe
        .mockRejectedValueOnce(stateChanged())
        .mockRejectedValueOnce(stateChanged());
      const result = await renew();

      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:FAILED:INTEGRATION_CONNECTION_STATE_CHANGED',
        'pub-a/REVIEW:FAILED:INTEGRATION_CONNECTION_STATE_CHANGED',
        'pub-b/ORDERS:RENEWED',
      ]);
      expect(probe.mock.calls.map(([source]) => source.publicId)).toEqual([
        'pub-a',
        'pub-a',
        'pub-b',
      ]);
    });

    it('outra recusa nao ganha segunda tentativa', async () => {
      const { renew, probe } = build({
        connections: [connection('a')],
        grants: [grant('a')],
      });
      probe.mockRejectedValueOnce(
        new BadGatewayException({ code: 'IFOOD_MERCHANT_PROBE_FAILED' }),
      );
      const result = await renew();
      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:FAILED:IFOOD_MERCHANT_PROBE_FAILED',
      ]);
      expect(probe).toHaveBeenCalledTimes(1);
    });
  });

  describe('o orcamento de tempo do lote', () => {
    // O relogio falso anda depois de a corrida com o prazo estar armada.
    const passTime = (ms: number) =>
      void Promise.resolve().then(() => jest.advanceTimersByTime(ms));

    afterEach(() => jest.setSystemTime(NOW));

    it('o que nao deu tempo volta como pulado, sem sonda, e o lote pede o clique de novo', async () => {
      const { renew, probe, grants, audits } = build({
        connections: [connection('a'), connection('b'), connection('c')],
        grants: [grant('a'), grant('b'), grant('c')],
      });
      probe.mockImplementationOnce(() => {
        jest.setSystemTime(NOW.getTime() + 46_000);
        return Promise.resolve(false);
      });
      const result = await renew();

      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:RENEWED',
        'pub-b/ORDERS:SKIPPED:TIME_BUDGET_EXHAUSTED',
        'pub-c/ORDERS:SKIPPED:TIME_BUDGET_EXHAUSTED',
      ]);
      expect(result.incomplete).toBe(true);
      expect(probe).toHaveBeenCalledTimes(1);
      expect(grants[1].expiresAt).toEqual(new Date('2026-11-08T12:00:00.000Z'));
      expect(audits.map((entry) => entry.entityId)).toEqual(['grant-a-ORDERS']);
    });

    it('a sonda que passa do prazo e abandonada: a linha desfaz e volta como pulada', async () => {
      const { renew, probe, grants, audits } = build({
        connections: [connection('a')],
        grants: [grant('a')],
      });
      probe.mockImplementationOnce(() => {
        passTime(45_001);
        return new Promise(() => undefined);
      });
      const result = await renew();

      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:SKIPPED:TIME_BUDGET_EXHAUSTED',
      ]);
      expect(result.incomplete).toBe(true);
      expect(grants[0].expiresAt).toEqual(new Date('2026-11-08T12:00:00.000Z'));
      expect(audits).toEqual([]);
    });

    it('o orcamento acabado nao vira segunda tentativa da corrida com o polling', async () => {
      const { renew, probe } = build({
        connections: [connection('a')],
        grants: [grant('a')],
      });
      probe.mockImplementationOnce(() => {
        jest.setSystemTime(NOW.getTime() + 46_000);
        return Promise.reject(
          new ConflictException({
            code: 'INTEGRATION_CONNECTION_STATE_CHANGED',
          }),
        );
      });
      probe.mockImplementationOnce(() => {
        passTime(1);
        return new Promise(() => undefined);
      });
      const result = await renew();
      expect(outcomes(result)).toEqual([
        'pub-a/ORDERS:SKIPPED:TIME_BUDGET_EXHAUSTED',
      ]);
    });

    it('o clique de novo anda: quem ja renovou nao gasta sonda', async () => {
      const { renew, probe } = build({
        connections: [connection('a'), connection('b')],
        grants: [grant('a'), grant('b')],
      });
      probe.mockImplementationOnce(() => {
        jest.setSystemTime(NOW.getTime() + 46_000);
        return Promise.resolve(false);
      });
      await renew();
      jest.setSystemTime(NOW);
      probe.mockClear();

      const second = await renew();
      expect(outcomes(second)).toEqual([
        'pub-a/ORDERS:SKIPPED:ALREADY_AT_EXPIRY',
        'pub-b/ORDERS:RENEWED',
      ]);
      expect(second.incomplete).toBe(false);
      expect(probe.mock.calls.map(([source]) => source.publicId)).toEqual([
        'pub-b',
      ]);
    });

    it('o teto da transacao encolhe perto do fim, para caber nos 60 s do painel', async () => {
      const { renew, probe, prisma } = build({
        connections: [connection('a'), connection('b')],
        grants: [grant('a'), grant('b')],
      });
      probe.mockImplementationOnce(() => {
        jest.setSystemTime(NOW.getTime() + 40_000);
        return Promise.resolve(false);
      });
      await renew();
      const options = prisma.$transaction.mock.calls.map(([, value]) => value);
      expect(options.filter(Boolean)).toEqual([
        { maxWait: 2_000, timeout: 30_000 },
        { maxWait: 2_000, timeout: 13_000 },
      ]);
    });
  });

  describe('a entrada de auditoria do lote', () => {
    it('traz os totais e o que ficou de fora ou falhou, agrupado por codigo', async () => {
      const { renew, batches, audits } = build({
        connections: [
          connection('a'),
          connection('b', { status: 'PAUSED' }),
          connection('c'),
        ],
        grants: [grant('a'), grant('b'), grant('b', 'REVIEW'), grant('c')],
        failUpdate: (id) =>
          id === 'grant-c-ORDERS'
            ? new ConflictException({ code: 'ALGUMA_RECUSA' })
            : null,
      });
      await renew();

      expect(audits).toHaveLength(1);
      expect(batches).toEqual([
        expect.objectContaining({
          tenantId: 'tenant-1',
          userId: 'admin-1',
          action: 'ifood.production.renew_all',
          entity: 'IntegrationProductionGrant',
          metadata: {
            expiresAt: NEW_EXPIRY,
            reason: REASON,
            totals: { renewed: 1, skipped: 2, failed: 1 },
            incomplete: false,
            skipped: {
              CONNECTION_CLOSED: [
                {
                  publicId: 'pub-b',
                  module: 'ORDERS',
                  grantId: 'grant-b-ORDERS',
                },
                {
                  publicId: 'pub-b',
                  module: 'REVIEW',
                  grantId: 'grant-b-REVIEW',
                },
              ],
            },
            failed: {
              ALGUMA_RECUSA: [
                {
                  publicId: 'pub-c',
                  module: 'ORDERS',
                  grantId: 'grant-c-ORDERS',
                },
              ],
            },
          },
        }),
      ]);
    });

    it('perder esta entrada nao derruba o resultado por linha', async () => {
      const { renew } = build({
        connections: [connection('a')],
        grants: [grant('a')],
        failBatchAudit: true,
      });
      const result = await renew();
      expect(outcomes(result)).toEqual(['pub-a/ORDERS:RENEWED']);
    });
  });

  describe('o grant novo de Pedidos encerra os runs que nunca seriam pegos', () => {
    const issueInput = (module: 'ORDERS' | 'REVIEW' = 'ORDERS') => ({
      module,
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      publicId: 'pub-a',
      actorId: 'admin-1',
      expectedExecutionRevision: 4,
      clientId: CREDENTIAL.clientId,
      merchantId: 'merchant-a',
      expiresAt: NEW_EXPIRY,
      applicationApprovalEvidence: 'Aprovacao do aplicativo no portal.',
      merchantAuthorizationEvidence: 'Autorizacao da loja no portal.',
      reason: 'Emissao de um grant novo.',
    });

    it('grant novo: encerra como FAILED com codigo proprio e tira o registro nao efetivado', async () => {
      const { service, client, audits } = build({
        connections: [connection('a')],
        grants: [],
        staleRuns: [{ id: 'run-velho' }],
      });
      await service.issue(issueInput());

      const scope = {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        connectionId: 'a',
      };
      const active = { in: ['PENDING', 'RUNNING'] };
      expect(client.integrationSyncRun.findMany).toHaveBeenCalledWith({
        where: { ...scope, status: active, createdAt: { lt: NOW } },
        select: { id: true },
      });
      expect(client.integrationSyncRun.updateMany).toHaveBeenCalledWith({
        where: { ...scope, id: { in: ['run-velho'] }, status: active },
        data: {
          status: 'FAILED',
          errorCode: 'IFOOD_SYNC_RUN_SUPERSEDED_BY_GRANT',
          errorMessage: expect.any(String) as string,
          finishedAt: NOW,
          leaseToken: null,
          leaseUntil: null,
        },
      });
      expect(client.integrationExternalRecord.deleteMany).toHaveBeenCalledWith({
        where: {
          ...scope,
          syncRunId: { in: ['run-velho'] },
          committedAt: null,
        },
      });
      expect(audits[0].metadata.closedSyncRuns).toBe(1);
    });

    it('renovacao mantem o grantedAt e nao toca nos runs', async () => {
      const { service, client, grants } = build({
        connections: [connection('a')],
        grants: [grant('a')],
        staleRuns: [{ id: 'run' }],
      });
      const grantedAt = grants[0].grantedAt;
      await service.issue(issueInput());
      expect(grants[0].grantedAt).toBe(grantedAt);
      expect(client.integrationSyncRun.findMany).not.toHaveBeenCalled();
      expect(client.integrationSyncRun.updateMany).not.toHaveBeenCalled();
    });

    it('grant novo de gestao nao entra na conta de claimNextRun', async () => {
      const { service, client } = build({
        connections: [connection('a')],
        grants: [],
        staleRuns: [{ id: 'run' }],
      });
      await service.issue(issueInput('REVIEW'));
      expect(client.integrationSyncRun.findMany).not.toHaveBeenCalled();
    });

    it('sem run velho, nada a encerrar nem a dizer na trilha', async () => {
      const { service, client, audits } = build({
        connections: [connection('a')],
        grants: [],
      });
      await service.issue(issueInput());
      expect(client.integrationSyncRun.updateMany).not.toHaveBeenCalled();
      expect(audits[0].metadata).not.toHaveProperty('closedSyncRuns');
    });
  });

  it.each([
    ['motivo curto', { reason: 'curto' }],
    ['motivo longo', { reason: 'x'.repeat(2001) }],
    ['sem motivo', { reason: undefined as never }],
    ['validade alem de 30 dias', { expiresAt: '2026-12-05T15:00:01.000Z' }],
    ['validade no passado', { expiresAt: '2026-11-01T00:00:00.000Z' }],
    ['validade invalida', { expiresAt: 'amanha' }],
  ])(
    '%s: 400 antes de ler ou sondar qualquer loja',
    async (_label, overrides) => {
      const { renew, client, probe } = build({
        connections: [connection('a')],
        grants: [grant('a')],
      });
      await expect(renew(overrides)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(client.integrationConnection.findMany).not.toHaveBeenCalled();
      expect(probe).not.toHaveBeenCalled();
    },
  );

  it('fora de producao recusa como a emissao, sem sondar nada', async () => {
    const { renew, probe } = build({
      connections: [connection('a')],
      grants: [grant('a')],
      nodeEnv: 'development',
    });
    await expect(renew()).rejects.toThrow(
      'Grant produtivo exige ambiente production.',
    );
    expect(probe).not.toHaveBeenCalled();
  });

  it('a previa do quadro e o que a rota percorre, com a marca de cada linha', async () => {
    const { service, renew } = build({
      connections: [
        connection('a', { brand: { name: 'Dom Vitorio' } }),
        connection('b'),
        connection('c', {
          status: 'DISCONNECTED',
          brand: { name: 'Sabor que Vicia' },
        }),
      ],
      grants: [grant('a'), grant('b', 'ORDERS', { executionRevision: 3 })],
    });
    const view = await service.overview('tenant-1', NOW);
    const result = await renew();

    expect(
      view.renewalPlan.map((line) => [
        line.publicId,
        line.module,
        line.brandName,
        line.mainStore,
        line.grantId,
        line.code,
      ]),
    ).toEqual([
      ['pub-a', 'ORDERS', 'Dom Vitorio', false, 'grant-a-ORDERS', null],
      ['pub-b', 'ORDERS', null, true, 'grant-b-ORDERS', 'IDENTITY_CHANGED'],
    ]);
    expect(outcomes(result)).toEqual([
      'pub-a/ORDERS:RENEWED',
      'pub-b/ORDERS:SKIPPED:IDENTITY_CHANGED',
    ]);
    expect(result.lines[0]).toMatchObject({
      displayName: 'Loja a',
      branchName: 'Sorocaba',
      brandName: 'Dom Vitorio',
      expiresAt: NEW_EXPIRY,
    });
    // Nada de segredo nem de impressao digital no quadro ou no resultado.
    expect(JSON.stringify([view, result])).not.toContain(
      'credentialFingerprint',
    );
    expect(JSON.stringify([view, result])).not.toContain(
      CREDENTIAL.clientSecret,
    );
  });
});
