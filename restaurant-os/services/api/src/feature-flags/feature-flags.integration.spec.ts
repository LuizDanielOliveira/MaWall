import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { defaultFeatureFlags } from './feature-flags.constants';
import { FeatureFlagsService } from './feature-flags.service';

// O ambiente destes testes declara um provedor de IA, como producao. E sob essa
// condicao que o padrao de `AI_OPENAI_ENABLED` vale, e e ela que precisa ser
// exercitada — um teste que rodasse sem provedor provaria o caso trivial.
const AMBIENTE = { aiProvider: 'openai' };
const PADRAO = defaultFeatureFlags(AMBIENTE);

jest.setTimeout(20_000);

describe('tenant feature flag database invariants', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let serviceA: FeatureFlagsService;
  let serviceB: FeatureFlagsService;
  let client: Client;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl);
    prismaA = new PrismaService(config);
    prismaB = new PrismaService(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
    serviceA = new FeatureFlagsService(
      prismaA,
      new AuditLogService(prismaA),
      config,
    );
    serviceB = new FeatureFlagsService(
      prismaB,
      new AuditLogService(prismaB),
      config,
    );

    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    client = new Client({ connectionString: pgUrl.toString() });
    await client.connect();
    await client.query(`SET search_path TO public`);
  });

  afterAll(async () => {
    await Promise.all([
      prismaA.onModuleDestroy(),
      prismaB.onModuleDestroy(),
      client.end(),
    ]);
  });

  it('applies the server default to a tenant that never decided, without reading another tenant event', async () => {
    // Sem esta guarda a asserticao de isolamento seria vazia: se o padrao fosse
    // tudo-ligado, `getEffective` acertaria o esperado mesmo vazando o evento do
    // vizinho. Exige-se um padrao MISTO para que a comparacao signifique algo.
    expect(PADRAO.AI_OPENAI_ENABLED).toBe(true);
    expect(PADRAO.INTEGRATION_HUB_V2_ENABLED).toBe(false);

    const tenantA = await createTenant(prismaA, 'flags-a');
    const tenantB = await createTenant(prismaA, 'flags-b');
    await serviceB.recordMutation({
      tenantId: tenantB,
      actorId: 'actor-b',
      key: 'INTEGRATION_HUB_V2_ENABLED',
      enabled: true,
      reason: 'tenant B canary',
    });

    await expect(serviceA.getEffective(tenantA)).resolves.toEqual({
      flags: PADRAO,
    });
    await expect(serviceB.getEffective(tenantB)).resolves.toEqual({
      flags: { ...PADRAO, INTEGRATION_HUB_V2_ENABLED: true },
    });
  });

  it('records turning off a default-on flag as a real change, not a no-op', async () => {
    // Esta e a regressao que o padrao ligado introduziria se `recordMutation`
    // continuasse lendo `?? false` como estado anterior: o dono desliga a IA, o
    // sistema desliga de fato, e a auditoria registra `feature_flag.noop` —
    // exatamente o evento que alguem procuraria depois para entender o apagao.
    const tenantId = await createTenant(prismaA, 'flags-default-off');

    await expect(
      serviceA.isEnabled(tenantId, 'AI_OPENAI_ENABLED'),
    ).resolves.toBe(true);

    const resultado = await serviceA.recordMutation({
      tenantId,
      actorId: 'actor-a',
      key: 'AI_OPENAI_ENABLED',
      enabled: false,
      reason: 'dono desligou a IA pelo painel',
    });
    expect(resultado.changed).toBe(true);

    await expect(
      serviceA.isEnabled(tenantId, 'AI_OPENAI_ENABLED'),
    ).resolves.toBe(false);

    const [evento] = await prismaA.tenantFeatureFlagEvent.findMany({
      where: { tenantId, key: 'AI_OPENAI_ENABLED' },
      select: { beforeEnabled: true, afterEnabled: true },
    });
    expect(evento).toMatchObject({ beforeEnabled: true, afterEnabled: false });

    const [auditoria] = await prismaA.auditLog.findMany({
      where: { tenantId, entity: 'TenantFeatureFlag' },
      select: { action: true },
    });
    expect(auditoria?.action).toBe('feature_flag.changed');
  });

  it('serializes concurrent attempts and records the second as an audited no-op', async () => {
    const tenantId = await createTenant(prismaA, 'flags-race');
    const results = await Promise.all([
      serviceA.recordMutation({
        tenantId,
        actorId: 'actor-a',
        key: 'INTEGRATION_HUB_V2_ENABLED',
        enabled: true,
        reason: 'enable from replica A',
      }),
      serviceB.recordMutation({
        tenantId,
        actorId: 'actor-b',
        key: 'INTEGRATION_HUB_V2_ENABLED',
        enabled: true,
        reason: 'enable from replica B',
      }),
    ]);

    expect(results.map(({ changed }) => changed).sort()).toEqual([false, true]);
    const events = await prismaA.tenantFeatureFlagEvent.findMany({
      where: { tenantId, key: 'INTEGRATION_HUB_V2_ENABLED' },
      orderBy: { revision: 'asc' },
      select: {
        revision: true,
        beforeEnabled: true,
        afterEnabled: true,
        actorId: true,
        reason: true,
        createdAt: true,
      },
    });
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      revision: 1,
      beforeEnabled: false,
      afterEnabled: true,
    });
    expect(events[1]).toMatchObject({
      revision: 2,
      beforeEnabled: true,
      afterEnabled: true,
    });
    expect(events.every(({ createdAt }) => createdAt instanceof Date)).toBe(
      true,
    );

    const audits = await prismaA.auditLog.findMany({
      where: { tenantId, entity: 'TenantFeatureFlag' },
      select: {
        action: true,
        userId: true,
        before: true,
        after: true,
        metadata: true,
        createdAt: true,
      },
    });
    expect(audits).toHaveLength(2);
    expect(audits.map(({ action }) => action).sort()).toEqual([
      'feature_flag.changed',
      'feature_flag.noop',
    ]);
    expect(audits.every(({ createdAt }) => createdAt instanceof Date)).toBe(
      true,
    );
  });

  it('rejects mutation and truncation against the append-only ledger in PostgreSQL', async () => {
    const tenantId = await createTenant(prismaA, 'flags-trigger');
    await serviceA.recordMutation({
      tenantId,
      actorId: 'actor-a',
      key: 'AI_CONTEXTUAL_DRAWER_ENABLED',
      enabled: true,
      reason: 'trigger proof',
    });

    await expect(
      client.query(
        `UPDATE "TenantFeatureFlagEvent"
         SET "afterEnabled" = false
         WHERE "tenantId" = $1`,
        [tenantId],
      ),
    ).rejects.toMatchObject({ code: '55000' });
    await expect(
      client.query(
        `DELETE FROM "TenantFeatureFlagEvent" WHERE "tenantId" = $1`,
        [tenantId],
      ),
    ).rejects.toMatchObject({ code: '55000' });
    await expect(
      client.query(`TRUNCATE TABLE "TenantFeatureFlagEvent"`),
    ).rejects.toMatchObject({ code: '55000' });
    await expect(
      prismaA.tenantFeatureFlagEvent.count({ where: { tenantId } }),
    ).resolves.toBe(1);
  });

  it('enforces actor, reason and positive revision evidence in PostgreSQL', async () => {
    const tenantId = await createTenant(prismaA, 'flags-evidence');

    await expect(
      client.query(
        `INSERT INTO "TenantFeatureFlagEvent"
          ("id", "tenantId", "key", "beforeEnabled", "afterEnabled", "revision", "actorId", "reason")
         VALUES ($1, $2, 'AI_OPENAI_ENABLED', false, true, 0, '', 'x')`,
        [randomUUID(), tenantId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      prismaA.tenantFeatureFlagEvent.count({ where: { tenantId } }),
    ).resolves.toBe(0);
  });

  it('refuses the documented rollback after operational evidence exists', async () => {
    const rollback = await readFile(
      join(
        process.cwd(),
        'prisma',
        'migrations',
        '20260810034000_tenant_feature_flag_events',
        'rollback.sql',
      ),
      'utf8',
    );

    await expect(client.query(rollback)).rejects.toMatchObject({
      code: '55000',
    });
    const relation = await client.query<{ relation: string | null }>(
      `SELECT to_regclass('"TenantFeatureFlagEvent"')::text AS relation`,
    );
    expect(relation.rows[0]?.relation).toBe('"TenantFeatureFlagEvent"');
  });
});

async function createTenant(prisma: PrismaService, prefix: string) {
  const id = randomUUID();
  await prisma.tenant.create({
    data: { id, name: prefix, slug: `${prefix}-${randomUUID()}` },
  });
  return id;
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'AI_PROVIDER') return AMBIENTE.aiProvider;
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
