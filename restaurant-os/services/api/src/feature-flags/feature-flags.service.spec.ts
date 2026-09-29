import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AuditLogService } from '../audit/audit.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { PrismaService } from '../database/prisma.service';
import { defaultFeatureFlags } from './feature-flags.constants';
import { FeatureFlagsService } from './feature-flags.service';

const RECORDED_AT = new Date('2026-08-10T03:40:00.000Z');

// Servidor com provedor de IA configurado — a condicao de producao.
const PADRAO = defaultFeatureFlags({ aiProvider: 'openai' });

type LatestReadQuery = {
  where: { tenantId: string; key: string };
};

type LatestReadResult = {
  key?: 'HELP_CENTER_ENABLED';
  afterEnabled: boolean;
} | null;

type TransactionLatestQuery = {
  where: { tenantId: string; key: string };
  orderBy: { revision: 'desc' };
};

type TransactionLatestResult = {
  afterEnabled: boolean;
  revision: number;
} | null;

type CreateEventQuery = {
  data: Record<string, unknown>;
  select: { createdAt: true };
};

type SqlQuery = { values?: unknown[] };

type AuditInput = Record<string, unknown>;

describe('FeatureFlagsService', () => {
  it('reads exactly one tenant/key value for a server-side consumer', async () => {
    const harness = setup();
    harness.readLatest.mockResolvedValue({ afterEnabled: true });

    await expect(
      harness.service.isEnabled('tenant-a', 'AI_OPENAI_ENABLED'),
    ).resolves.toBe(true);
    expect(harness.readLatest).toHaveBeenCalledTimes(1);
    expect(harness.readLatest).toHaveBeenCalledWith({
      where: { tenantId: 'tenant-a', key: 'AI_OPENAI_ENABLED' },
      orderBy: { revision: 'desc' },
      select: { afterEnabled: true },
    });
  });

  it('mantem as capacidades condicionais fechadas sem decisao do tenant', async () => {
    const harness = setup();

    expect(PADRAO.HELP_CENTER_ENABLED).toBe(false);
    // Rollout de verdade continua fechado.
    await expect(
      harness.service.isEnabled('tenant-a', 'AI_CONVERSATIONS_V2_ENABLED'),
    ).resolves.toBe(false);
    // Provider configurado nao e autorizacao de rollout.
    await expect(
      harness.service.isEnabled('tenant-a', 'AI_OPENAI_ENABLED'),
    ).resolves.toBe(false);
    expect(harness.readLatest).toHaveBeenCalledTimes(2);
  });

  it('keeps the AI closed when the server has no provider configured', async () => {
    // O padrao segue a maquina: sem provedor, ligar a flag so produziria a
    // mesma tela quebrada por outro caminho.
    const harness = setup({ aiProvider: null });

    await expect(
      harness.service.isEnabled('tenant-a', 'AI_OPENAI_ENABLED'),
    ).resolves.toBe(false);
  });

  it('lets an explicit tenant decision override the server default in both directions', async () => {
    const harness = setup();
    harness.readLatest.mockResolvedValue({ afterEnabled: false });

    // Evento desligado confirma o estado seguro.
    await expect(
      harness.service.isEnabled('tenant-a', 'AI_OPENAI_ENABLED'),
    ).resolves.toBe(false);

    harness.readLatest.mockResolvedValue({ afterEnabled: true });
    // Padrao desligado, evento ligado: o evento vence.
    await expect(
      harness.service.isEnabled('tenant-a', 'INTEGRATION_HUB_V2_ENABLED'),
    ).resolves.toBe(true);
  });

  it('faz o kill switch global de IA vencer um evento positivo do tenant', async () => {
    const harness = setup({ aiMode: 'off' });
    harness.readLatest.mockResolvedValue({ afterEnabled: true });

    await expect(
      harness.service.isEnabled('tenant-a', 'AI_OPENAI_ENABLED'),
    ).resolves.toBe(false);
    await expect(
      harness.service.recordMutation({
        tenantId: 'tenant-a',
        actorId: 'actor-a',
        key: 'AI_OPENAI_ENABLED',
        enabled: true,
        reason: 'tentar ligar',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(harness.transaction).not.toHaveBeenCalled();
  });

  it('8.3: a chave do ASSIST da Sinapse nasce desligada e so liga com o teto do ambiente em ASSIST (nao com AI_MODE)', async () => {
    expect(PADRAO.SINAPSE_ARRIVAL_ASSIST_ENABLED).toBe(false);
    for (const sinapseArrivalMode of [null, 'OBSERVE', 'OFF']) {
      const harness = setup({ aiMode: 'autonomous', sinapseArrivalMode });
      harness.readLatest.mockResolvedValue({ afterEnabled: true });
      await expect(
        harness.service.isEnabled('tenant-a', 'SINAPSE_ARRIVAL_ASSIST_ENABLED'),
      ).resolves.toBe(false);
      await expect(
        harness.service.recordMutation({
          tenantId: 'tenant-a',
          actorId: 'actor-a',
          key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED',
          enabled: true,
          reason: 'piloto da Sinapse',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(harness.transaction).not.toHaveBeenCalled();
    }
    const harness = setup({ aiMode: 'off', sinapseArrivalMode: 'assist' });
    harness.readLatest.mockResolvedValue({ afterEnabled: true });
    await expect(
      harness.service.isEnabled('tenant-a', 'SINAPSE_ARRIVAL_ASSIST_ENABLED'),
    ).resolves.toBe(true);
    await expect(
      harness.service.recordMutation({
        tenantId: 'tenant-a',
        actorId: 'actor-a',
        key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED',
        enabled: true,
        reason: 'piloto da Sinapse',
      }),
    ).resolves.toMatchObject({
      key: 'SINAPSE_ARRIVAL_ASSIST_ENABLED',
      enabled: true,
    });
  });

  it('mantem Help hard-off no beta produtivo mesmo com evento positivo do tenant', async () => {
    const harness = setup({ nodeEnv: 'production' });
    harness.readLatest.mockImplementation(({ where }: LatestReadQuery) =>
      where.key === 'HELP_CENTER_ENABLED'
        ? Promise.resolve({ key: where.key, afterEnabled: true })
        : Promise.resolve(null),
    );

    await expect(
      harness.service.isEnabled('tenant-a', 'HELP_CENTER_ENABLED'),
    ).resolves.toBe(false);
    await expect(harness.service.getEffective('tenant-a')).resolves.toEqual({
      flags: PADRAO,
      releaseCapabilities: expect.any(Object),
    });
    await expect(
      harness.service.recordMutation({
        tenantId: 'tenant-a',
        actorId: 'actor-a',
        key: 'HELP_CENTER_ENABLED',
        enabled: true,
        reason: 'tentar ligar Help no beta',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(harness.transaction).not.toHaveBeenCalled();
  });

  it('propagates an isEnabled database failure instead of enabling', async () => {
    const harness = setup();
    harness.readLatest.mockRejectedValue(new Error('database unavailable'));

    await expect(
      harness.service.isEnabled('tenant-a', 'AI_OPENAI_ENABLED'),
    ).rejects.toThrow('database unavailable');
  });

  it('returns the closed six-key map and scopes every read to the server tenant', async () => {
    const harness = setup();
    harness.readLatest.mockImplementation(({ where }: LatestReadQuery) =>
      where.key === 'HELP_CENTER_ENABLED'
        ? Promise.resolve({ key: where.key, afterEnabled: true })
        : Promise.resolve(null),
    );

    await expect(harness.service.getEffective('tenant-a')).resolves.toEqual({
      flags: { ...PADRAO, HELP_CENTER_ENABLED: true },
      releaseCapabilities: expect.objectContaining({
        AI_MODE: 'read-only',
        DELIVERY_ENABLED: false,
        INTEGRATION_WRITES_ENABLED: false,
      }),
    });
    // Seis chaves desde 8.3 (SINAPSE_ARRIVAL_ASSIST_ENABLED).
    expect(harness.readLatest).toHaveBeenCalledTimes(6);
    expect(
      harness.readLatest.mock.calls.every(
        ([query]) => query.where.tenantId === 'tenant-a',
      ),
    ).toBe(true);
  });

  it('propagates a database read failure instead of returning an unsafe value', async () => {
    const harness = setup();
    harness.readLatest.mockRejectedValue(new Error('database unavailable'));

    await expect(harness.service.getEffective('tenant-a')).rejects.toThrow(
      'database unavailable',
    );
  });

  it('serializes, appends the event and audits before/after in one transaction', async () => {
    const harness = setup();
    harness.txLatest.mockResolvedValue({
      afterEnabled: false,
      revision: 7,
    });

    await expect(
      harness.service.recordMutation({
        tenantId: 'tenant-a',
        actorId: 'actor-a',
        key: 'AI_OPENAI_ENABLED',
        enabled: true,
        reason: '  canary aprovado  ',
      }),
    ).resolves.toEqual({
      key: 'AI_OPENAI_ENABLED',
      enabled: true,
      changed: true,
      recordedAt: RECORDED_AT.toISOString(),
    });

    const lock = harness.queryRaw.mock.calls[0]?.[0];
    expect(lock.values).toContain(
      'tenant-feature-flag:tenant-a:AI_OPENAI_ENABLED',
    );
    expect(harness.txLatest).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant-a', key: 'AI_OPENAI_ENABLED' },
        orderBy: { revision: 'desc' },
      }),
    );
    expect(harness.createEvent).toHaveBeenCalledWith({
      data: {
        tenantId: 'tenant-a',
        key: 'AI_OPENAI_ENABLED',
        beforeEnabled: false,
        afterEnabled: true,
        revision: 8,
        actorId: 'actor-a',
        reason: 'canary aprovado',
      },
      select: { createdAt: true },
    });
    expect(harness.auditWithin).toHaveBeenCalledWith(
      harness.tx,
      expect.objectContaining({
        tenantId: 'tenant-a',
        userId: 'actor-a',
        action: 'feature_flag.changed',
        before: { key: 'AI_OPENAI_ENABLED', enabled: false },
        after: { key: 'AI_OPENAI_ENABLED', enabled: true },
        metadata: { reason: 'canary aprovado', changed: true },
      }),
    );
  });

  it('records an explicit append-only no-op instead of silently discarding it', async () => {
    const harness = setup();
    harness.txLatest.mockResolvedValue({
      afterEnabled: true,
      revision: 2,
    });

    await expect(
      harness.service.recordMutation({
        tenantId: 'tenant-a',
        actorId: 'actor-a',
        key: 'HELP_CENTER_ENABLED',
        enabled: true,
        reason: 'confirmar estado',
      }),
    ).resolves.toMatchObject({ changed: false, enabled: true });

    const [created] = harness.createEvent.mock.calls[0] ?? [];
    expect(created?.data).toMatchObject({
      beforeEnabled: true,
      afterEnabled: true,
      revision: 3,
    });
    expect(harness.auditWithin).toHaveBeenCalledWith(
      harness.tx,
      expect.objectContaining({
        action: 'feature_flag.noop',
        metadata: { reason: 'confirmar estado', changed: false },
      }),
    );
  });

  it('fails closed if the mandatory audit cannot be written', async () => {
    const harness = setup();
    harness.auditWithin.mockRejectedValue(new Error('audit unavailable'));

    await expect(
      harness.service.recordMutation({
        tenantId: 'tenant-a',
        actorId: 'actor-a',
        key: 'INTEGRATION_HUB_V2_ENABLED',
        enabled: true,
        reason: 'rollout controlado',
      }),
    ).rejects.toThrow('audit unavailable');
  });

  it('notifies only the tenant after a successful commit, without exposing administration details', async () => {
    const harness = setup();
    const result = await harness.service.recordMutation({
      tenantId: 'tenant-a',
      actorId: 'actor-a',
      key: 'HELP_CENTER_ENABLED',
      enabled: true,
      reason: 'rollout approved',
    });
    expect(harness.emitToTenant).toHaveBeenCalledTimes(1);
    expect(harness.emitToTenant).toHaveBeenCalledWith(
      'tenant-a',
      'feature_flag.changed',
      {
        key: result.key,
        recordedAt: result.recordedAt,
      },
    );
    expect(harness.emitToTenant.mock.invocationCallOrder[0]).toBeGreaterThan(
      harness.auditWithin.mock.invocationCallOrder[0],
    );
  });

  it('waits for transaction completion before notifying another session', async () => {
    const harness = setup();
    let releaseCommit!: () => void;
    let transactionReady!: () => void;
    const commit = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      transactionReady = resolve;
    });
    harness.transaction.mockImplementation(async (operation) => {
      const result = await operation(harness.tx);
      transactionReady();
      await commit;
      return result;
    });
    const mutation = harness.service.recordMutation({
      tenantId: 'tenant-a',
      actorId: 'actor-a',
      key: 'HELP_CENTER_ENABLED',
      enabled: true,
      reason: 'rollout approved',
    });
    await ready;
    expect(harness.emitToTenant).not.toHaveBeenCalled();
    releaseCommit();
    await mutation;
    expect(harness.emitToTenant).toHaveBeenCalledTimes(1);
  });

  it('does not publish a flag revision on rollback or no-op', async () => {
    const rollback = setup();
    rollback.auditWithin.mockRejectedValue(new Error('rollback'));
    await expect(
      rollback.service.recordMutation({
        tenantId: 'tenant-a',
        actorId: 'actor-a',
        key: 'HELP_CENTER_ENABLED',
        enabled: true,
        reason: 'rollout approved',
      }),
    ).rejects.toThrow('rollback');
    expect(rollback.emitToTenant).not.toHaveBeenCalled();
    const noop = setup();
    noop.txLatest.mockResolvedValue({ afterEnabled: true, revision: 2 });
    await noop.service.recordMutation({
      tenantId: 'tenant-a',
      actorId: 'actor-a',
      key: 'HELP_CENTER_ENABLED',
      enabled: true,
      reason: 'confirm rollout',
    });
    expect(noop.emitToTenant).not.toHaveBeenCalled();
  });

  it('rejects unknown keys and missing server identities before opening a transaction', async () => {
    const harness = setup();
    await expect(
      harness.service.recordMutation({
        tenantId: 'tenant-a',
        actorId: 'actor-a',
        key: 'CLIENT_SUPPLIED_FLAG',
        enabled: true,
        reason: 'nao permitir',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(harness.service.getEffective('')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(harness.transaction).not.toHaveBeenCalled();
  });
});

function setup(
  ambiente: {
    aiProvider?: string | null;
    aiMode?: string | null;
    nodeEnv?: string | null;
    sinapseArrivalMode?: string | null;
  } = {},
) {
  const aiProvider =
    ambiente.aiProvider === undefined ? 'openai' : ambiente.aiProvider;
  const aiMode = ambiente.aiMode === undefined ? 'read-only' : ambiente.aiMode;
  const nodeEnv = ambiente.nodeEnv === undefined ? 'test' : ambiente.nodeEnv;
  const readLatest = jest.fn(
    (query: LatestReadQuery): Promise<LatestReadResult> => {
      void query;
      return Promise.resolve(null);
    },
  );
  const txLatest = jest.fn(
    (query: TransactionLatestQuery): Promise<TransactionLatestResult> => {
      void query;
      return Promise.resolve(null);
    },
  );
  const createEvent = jest.fn(
    (query: CreateEventQuery): Promise<{ createdAt: Date }> => {
      void query;
      return Promise.resolve({ createdAt: RECORDED_AT });
    },
  );
  const queryRaw = jest.fn(
    (query: SqlQuery): Promise<Array<{ locked: boolean }>> => {
      void query;
      return Promise.resolve([{ locked: false }]);
    },
  );
  const tx = {
    $queryRaw: queryRaw,
    tenantFeatureFlagEvent: {
      findFirst: txLatest,
      create: createEvent,
    },
  };
  const transaction = jest.fn((operation: (client: typeof tx) => unknown) =>
    Promise.resolve(operation(tx)),
  );
  const prisma = {
    tenantFeatureFlagEvent: { findFirst: readLatest },
    $transaction: transaction,
  } as unknown as PrismaService;
  const auditWithin = jest.fn(
    (client: unknown, input: AuditInput): Promise<undefined> => {
      void client;
      void input;
      return Promise.resolve(undefined);
    },
  );
  const audit = { createWithin: auditWithin } as unknown as AuditLogService;
  const config = {
    get: jest.fn((key: string) => {
      if (key === 'AI_PROVIDER') return aiProvider;
      if (key === 'AI_MODE') return aiMode;
      if (key === 'NODE_ENV') return nodeEnv;
      if (key === 'SINAPSE_ARRIVAL_MODE')
        return ambiente.sinapseArrivalMode ?? null;
      return null;
    }),
  } as unknown as ConfigService;
  const emitToTenant = jest.fn();
  return {
    service: new FeatureFlagsService(prisma, audit, config, {
      emitToTenant,
    } as unknown as RealtimeService),
    emitToTenant,
    readLatest,
    txLatest,
    createEvent,
    queryRaw,
    tx,
    transaction,
    auditWithin,
  };
}
