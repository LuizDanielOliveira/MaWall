import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IntegrationConnectionStatus, IntegrationMode } from '@prisma/client';
import {
  IntegrationConnectionsService,
  integrationSourceConfig,
  OPERATIONAL_INTEGRATION_CONFIG_KEYS,
} from './integration-connections.service';

describe('IntegrationConnectionsService activation policy', () => {
  function setup(input: {
    status: IntegrationConnectionStatus;
    entitlementEnabled?: boolean;
    limit?: number | null;
    otherConnections?: number;
    config?: Record<string, unknown>;
  }) {
    const updatedAt = new Date('2026-07-14T12:00:00.000Z');
    const connection = {
      id: 'connection-1',
      publicId: 'public-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'fixture-br-pos',
      adapterVersion: 1,
      executionRevision: 3,
      mode: IntegrationMode.SHADOW_READ_ONLY,
      secretRef: null,
      externalAccountRef: null,
      config: input.config ?? {},
      status: input.status,
      updatedAt,
    };
    const findFirst = jest
      .fn<(input?: unknown) => Promise<unknown>>()
      .mockResolvedValue(connection);
    const captured: {
      transactionalUpdate: unknown;
      outsideUpdate: unknown;
      transactionalCount: number;
    } = {
      transactionalUpdate: undefined,
      outsideUpdate: undefined,
      transactionalCount: 1,
    };
    const transactionalUpdateMany = jest.fn((updateInput: unknown) => {
      captured.transactionalUpdate = updateInput;
      return Promise.resolve({ count: captured.transactionalCount });
    });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      integrationConnection: {
        findFirst,
        count: jest.fn().mockResolvedValue(input.otherConnections ?? 0),
        updateMany: transactionalUpdateMany,
        findUniqueOrThrow: jest.fn().mockResolvedValue(connection),
      },
      integrationExternalRecord: {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      auditLog: {
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const outsideUpdateMany = jest.fn((updateInput: unknown) => {
      captured.outsideUpdate = updateInput;
      return Promise.resolve({ count: 0 });
    });
    const prisma = {
      integrationConnection: {
        findFirst: jest.fn().mockResolvedValue(connection),
        findMany: jest.fn().mockResolvedValue([connection]),
        updateMany: outsideUpdateMany,
      },
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const adapter = {
      contractVersion: 1,
      mode: 'SHADOW_READ_ONLY' as const,
      testConnection: jest.fn(
        (context: unknown): Promise<{ ok: boolean; code: string }> => {
          void context;
          return Promise.reject(new Error('testConnection mock not primed'));
        },
      ),
    };
    const registry = { get: jest.fn().mockReturnValue(adapter) };
    const entitlements = {
      resolveWithin: jest.fn().mockResolvedValue({
        enabled: input.entitlementEnabled ?? true,
        limit: input.limit ?? 1,
      }),
    };
    const secrets = { isScopedFor: jest.fn().mockReturnValue(true) };
    return {
      service: new IntegrationConnectionsService(
        prisma as never,
        registry as never,
        entitlements as never,
        secrets as never,
        { create: jest.fn().mockResolvedValue(undefined) } as never,
      ),
      adapter,
      prisma,
      tx,
      captured,
    };
  }

  it('never lets connection test reactivate a disconnected connection', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.DISCONNECTED,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_INACTIVE',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('never lets connection test reactivate a paused connection', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.PAUSED,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_INACTIVE',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('rechecks quota before test can activate an old connection', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
      limit: 1,
      otherConnections: 1,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_QUOTA_EXCEEDED',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('fails closed when the current subscription no longer enables integrations', async () => {
    const { service, adapter } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
      entitlementEnabled: false,
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'COMMERCIAL_CAPABILITY_DISABLED',
    );
    expect(adapter.testConnection).not.toHaveBeenCalled();
  });

  it('preserves a pause applied while the external health request is running', async () => {
    const { service, adapter, tx, captured } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
    });
    adapter.testConnection.mockImplementation(() => {
      tx.integrationConnection.findFirst.mockResolvedValue({
        status: IntegrationConnectionStatus.PAUSED,
        updatedAt: new Date('2026-07-14T12:00:01.000Z'),
      });
      return Promise.resolve({ ok: true, code: 'HEALTHY' });
    });
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_INACTIVE',
    );
    expect(tx.integrationConnection.updateMany).not.toHaveBeenCalled();
    const fallbackUpdate = requireRecord(
      captured.outsideUpdate,
      'fallback connection update',
    );
    const fallbackWhere = requireRecord(fallbackUpdate.where, 'fallback where');
    expect(fallbackWhere.status).toEqual({
      in: [
        IntegrationConnectionStatus.DRAFT,
        IntegrationConnectionStatus.ACTIVE,
        IntegrationConnectionStatus.DEGRADED,
      ],
    });
  });

  it('uses compare-and-swap before applying a successful health result', async () => {
    const { service, adapter, captured } = setup({
      status: IntegrationConnectionStatus.DEGRADED,
    });
    adapter.testConnection.mockResolvedValue({ ok: true, code: 'HEALTHY' });
    captured.transactionalCount = 0;
    await expectResponseCode(
      service.test('tenant-1', 'branch-1', 'public-1'),
      'INTEGRATION_CONNECTION_STATE_CHANGED',
    );
    const healthUpdate = requireRecord(
      captured.transactionalUpdate,
      'health connection update',
    );
    const healthWhere = requireRecord(healthUpdate.where, 'health where');
    expect(healthWhere.status).toBe(IntegrationConnectionStatus.DEGRADED);
    expect(healthWhere.updatedAt).toEqual(new Date('2026-07-14T12:00:00.000Z'));
  });

  it('treats DISCONNECTED as terminal for PATCH state transitions', async () => {
    const { service, tx } = setup({
      status: IntegrationConnectionStatus.DISCONNECTED,
    });
    await expectResponseCode(
      service.update('tenant-1', 'branch-1', 'public-1', {
        status: IntegrationConnectionStatus.PAUSED,
      }),
      'INTEGRATION_CONNECTION_TERMINAL',
    );
    expect(tx.integrationConnection.updateMany).not.toHaveBeenCalled();
  });

  it('uses compare-and-swap for concurrent PATCH state changes', async () => {
    const { service, captured } = setup({
      status: IntegrationConnectionStatus.ACTIVE,
    });
    captured.transactionalCount = 0;
    await expectResponseCode(
      service.update('tenant-1', 'branch-1', 'public-1', {
        status: IntegrationConnectionStatus.PAUSED,
      }),
      'INTEGRATION_CONNECTION_STATE_CHANGED',
    );
    const patchUpdate = requireRecord(
      captured.transactionalUpdate,
      'patch connection update',
    );
    const patchWhere = requireRecord(patchUpdate.where, 'patch where');
    expect(patchWhere.status).toBe(IntegrationConnectionStatus.ACTIVE);
    expect(patchWhere.updatedAt).toEqual(new Date('2026-07-14T12:00:00.000Z'));
  });

  /**
   * O PATCH de config MESCLA sobre o existente — nunca substitui a coluna.
   *
   * O painel de comissao envia apenas `{ commissionBps }`; sem a mescla isso
   * apagava merchantId/clientId do config do iFood, a sincronizacao seguinte
   * morria em IFOOD_CONFIG_INVALID e o trigger de revisao derrubava a conexao
   * para DRAFT — salvar a comissao (exatamente a acao que o relatorio de
   * canais manda o dono fazer) quebrava a integracao inteira.
   */
  describe('PATCH de config', () => {
    it('mescla o patch sobre o config existente em vez de substituir a coluna', async () => {
      const { service, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', clientId: 'client-1' },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBps: 1250 },
      });
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      const data = requireRecord(update.data, 'config update data');
      // Sem a mescla o config viraria `{ commissionBps }` sozinho: merchantId
      // sumiria e a proxima sincronizacao morreria em IFOOD_CONFIG_INVALID.
      expect(data.config).toEqual({
        merchantId: 'merchant-1',
        clientId: 'client-1',
        commissionBps: 1250,
      });
    });

    it('null explicito no patch REMOVE a chave em vez de gravar null', async () => {
      const { service, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', commissionBps: 1200 },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBps: null },
      });
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      const data = requireRecord(update.data, 'config update data');
      // Com mescla, o unico jeito de DESconfigurar e o null explicito — e ele
      // remove a chave, porque `commissionBps: null` gravado leria como lixo.
      expect(data.config).toEqual({ merchantId: 'merchant-1' });
    });

    it('editar so a comissao NAO conta como troca de fonte', async () => {
      const { service, tx } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', commissionBps: 1000 },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBps: 1250 },
      });
      // Troca de fonte apaga espelhos nao commitados e audita revisao — para
      // uma edicao de ESTIMATIVA financeira isso derrubaria a conexao. O
      // espelho SQL do fingerprint (integration_source_config) tambem ignora
      // commissionBps, senao o trigger derrubaria por fora do JS.
      expect(tx.integrationExternalRecord.deleteMany).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
    });

    it('editar as taxas novas (comissao iFood entrega, taxa de pagamento) tambem NAO conta como troca de fonte', async () => {
      const { service, tx, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', commissionBps: 1200 },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBpsIfoodDelivery: 2300, paymentFeeBps: 320 },
      });
      // Mesma razao do commissionBps: sao parametros FINANCEIROS congelados
      // por pedido. Se qualquer um deles entrasse no fingerprint, salvar o
      // preset do Plano Entrega Flex derrubaria a conexao para DRAFT. O
      // espelho SQL (integration_source_config, migration
      // 20260731130000_channel_logistics_and_finance_v2) descarta as mesmas
      // chaves — os dois mudam juntos.
      expect(tx.integrationExternalRecord.deleteMany).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      expect(requireRecord(update.data, 'config update data').config).toEqual({
        merchantId: 'merchant-1',
        commissionBps: 1200,
        commissionBpsIfoodDelivery: 2300,
        paymentFeeBps: 320,
      });
    });

    it('trocar merchantId continua sendo troca de fonte', async () => {
      const { service, tx } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', commissionBps: 1000 },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { merchantId: 'merchant-2' },
      });
      // A mescla nao pode esconder mudanca REAL de fonte: outro merchant e
      // outro universo de pedidos, os espelhos antigos nao valem mais.
      expect(tx.integrationExternalRecord.deleteMany).toHaveBeenCalled();
    });

    it('PATCH e listagem devolvem o config: e dele que a tela le a comissao salva', async () => {
      const { service, tx, prisma } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1' },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { commissionBps: 1250 },
      });
      const patchQuery = requireRecord(
        tx.integrationConnection.findUniqueOrThrow.mock.calls[0][0],
        'patch response query',
      );
      // Sem o config na resposta, o cache da tela (`{ ...item, ...updated }`)
      // manteria o valor velho e o aviso "sem comissao" persistiria logo
      // depois de o salvamento ser confirmado.
      expect(
        requireRecord(patchQuery.select, 'patch response select').config,
      ).toBe(true);

      await service.list('tenant-1', 'branch-1');
      const listQuery = requireRecord(
        prisma.integrationConnection.findMany.mock.calls[0][0],
        'list query',
      );
      expect(requireRecord(listQuery.select, 'list select').config).toBe(true);
      expect(requireRecord(listQuery.where, 'list where').tenantId).toBe(
        'tenant-1',
      );
    });

    it('ligar o aceite automatico NAO conta como troca de fonte', async () => {
      const { service, tx, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1' },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { autoAcceptOrders: true },
      });
      // Um liga/desliga de automatismo derrubando a conexao para DRAFT,
      // apagando espelhos nao commitados e zerando cursores seria a troca mais
      // cara ja feita por um toggle.
      expect(tx.integrationExternalRecord.deleteMany).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      expect(requireRecord(update.data, 'config update data').config).toEqual({
        merchantId: 'merchant-1',
        autoAcceptOrders: true,
      });
    });

    it('desligar o aceite automatico persiste `false`, nao apaga a chave', async () => {
      const { service, captured } = setup({
        status: IntegrationConnectionStatus.ACTIVE,
        config: { merchantId: 'merchant-1', autoAcceptOrders: true },
      });
      await service.update('tenant-1', 'branch-1', 'public-1', {
        config: { autoAcceptOrders: false },
      });
      const update = requireRecord(
        captured.transactionalUpdate,
        'config update',
      );
      // `false` e resposta explicita ("o dono desligou"), enquanto a AUSENCIA
      // da chave e so "nunca foi configurado". Ambas desligam o automatismo
      // (`=== true` estrito), mas so a primeira e auditavel na leitura.
      expect(requireRecord(update.data, 'config update data').config).toEqual({
        merchantId: 'merchant-1',
        autoAcceptOrders: false,
      });
    });
  });
});

/**
 * A funcao SQL `integration_source_config` e a mesma regra do JS rodando dentro
 * do banco (o trigger de revisao a usa). Se as duas listas se afastarem, salvar
 * uma chave operacional pelo painel passa no JS e o TRIGGER derruba a conexao
 * para DRAFT mesmo assim — falha invisivel no code review, cara em producao.
 */
describe('espelho SQL das chaves operacionais do config', () => {
  const migrationsRoot = join(process.cwd(), 'prisma', 'migrations');

  /**
   * A ULTIMA migration que redefine a funcao e quem vale no banco — procurar
   * por nome fixo deixaria o teste verde apontando para uma versao morta.
   */
  function keysDroppedBySql(): string[] {
    const redefinitions = readdirSync(migrationsRoot)
      .filter((entry) => /^\d{14}_/.test(entry))
      .sort()
      .map((entry) => join(migrationsRoot, entry, 'migration.sql'))
      .filter(
        (file) =>
          existsSync(file) &&
          readFileSync(file, 'utf8').includes(
            'FUNCTION integration_source_config',
          ),
      );
    const latest = redefinitions.at(-1);
    if (!latest) throw new Error('funcao integration_source_config nao achada');
    const sql = readFileSync(latest, 'utf8');
    const block = /input - ARRAY\[([\s\S]*?)\]::TEXT\[\]/.exec(sql);
    if (!block) throw new Error('lista de chaves descartadas nao achada');
    return [...block[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  }

  it('a migration mais recente descarta EXATAMENTE as chaves operacionais do JS', () => {
    expect(keysDroppedBySql().sort()).toEqual(
      [...OPERATIONAL_INTEGRATION_CONFIG_KEYS].sort(),
    );
  });

  it('autoAcceptOrders esta nos DOIS lados (onda 2)', () => {
    expect(keysDroppedBySql()).toContain('autoAcceptOrders');
    expect(OPERATIONAL_INTEGRATION_CONFIG_KEYS.has('autoAcceptOrders')).toBe(
      true,
    );
    // E o JS realmente descarta: e esta funcao que o fingerprint consome.
    expect(
      integrationSourceConfig({
        merchantId: 'merchant-1',
        autoAcceptOrders: true,
      }),
    ).toEqual({ merchantId: 'merchant-1' });
  });

  it('widgetUrl esta nos DOIS lados (onda 3)', () => {
    expect(keysDroppedBySql()).toContain('widgetUrl');
    expect(OPERATIONAL_INTEGRATION_CONFIG_KEYS.has('widgetUrl')).toBe(true);
    // Colar a URL do Widget e edicao de EXIBICAO: nao pode contar como troca
    // de fonte (que derrubaria a conexao para DRAFT e resetaria cursores).
    expect(
      integrationSourceConfig({
        merchantId: 'merchant-1',
        widgetUrl: 'https://widget.ifood.com.br/abc',
      }),
    ).toEqual({ merchantId: 'merchant-1' });
  });
});

async function expectResponseCode(
  operation: Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await operation;
  } catch (error: unknown) {
    if (!hasResponseCode(error)) throw error;
    expect(error.response.code).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected operation to reject with ${expectedCode}`);
}

function hasResponseCode(
  value: unknown,
): value is { response: { code: unknown } } {
  if (!isRecord(value) || !isRecord(value.response)) return false;
  return 'code' in value.response;
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`Expected ${label} to be an object`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
