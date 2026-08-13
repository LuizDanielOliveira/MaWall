import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { defaultFeatureFlags } from './feature-flags.constants';
import { FeatureFlagsService } from './feature-flags.service';

// O ambiente destes testes declara um provedor de IA, como producao. E sob essa
// condicao que o padrao de `AI_OPENAI_ENABLED` vale, e e ela que precisa ser
// exercitada — um teste que rodasse sem provedor provaria o caso trivial.
const AMBIENTE = { aiProvider: 'openai' };
const PADRAO = defaultFeatureFlags(AMBIENTE);

jest.setTimeout(20_000);

describe('tenant feature flag database invariants', () => {
  const fixture = new TenantIntegrationHarness();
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
    prismaA = fixture.createPrisma(config);
    prismaB = fixture.createPrisma(config);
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
    expect(PADRAO.AI_OPENAI_ENABLED).toBe(false);
    expect(PADRAO.INTEGRATION_HUB_V2_ENABLED).toBe(false);

    const tenantA = await createTenant(fixture, prismaA, 'flags-a');
    const tenantB = await createTenant(fixture, prismaA, 'flags-b');
    await fixture.runInTenant(tenantB, () =>
      serviceB.recordMutation({
        tenantId: tenantB,
        actorId: 'actor-b',
        key: 'INTEGRATION_HUB_V2_ENABLED',
        enabled: true,
        reason: 'tenant B canary',
      }),
    );

    await expect(
      fixture.runInTenant(tenantA, () => serviceA.getEffective(tenantA)),
    ).resolves.toEqual({
      flags: PADRAO,
      releaseCapabilities: expect.any(Object),
    });
    await expect(
      fixture.runInTenant(tenantB, () => serviceB.getEffective(tenantB)),
    ).resolves.toEqual({
      flags: { ...PADRAO, INTEGRATION_HUB_V2_ENABLED: true },
      releaseCapabilities: expect.any(Object),
    });
  });

  it('records enabling a default-off flag as a real audited change', async () => {
    const tenantId = await createTenant(fixture, prismaA, 'flags-default-off');

    await expect(
      fixture.runInTenant(tenantId, () =>
        serviceA.isEnabled(tenantId, 'AI_OPENAI_ENABLED'),
      ),
    ).resolves.toBe(false);

    const resultado = await fixture.runInTenant(tenantId, () =>
      serviceA.recordMutation({
        tenantId,
        actorId: 'actor-a',
        key: 'AI_OPENAI_ENABLED',
        enabled: true,
        reason: 'canario de IA aprovado pelo dono',
      }),
    );
    expect(resultado.changed).toBe(true);

    await expect(
      fixture.runInTenant(tenantId, () =>
        serviceA.isEnabled(tenantId, 'AI_OPENAI_ENABLED'),
      ),
    ).resolves.toBe(true);

    const [evento] = await fixture.runInTenant(tenantId, () =>
      prismaA.tenantFeatureFlagEvent.findMany({
        where: { tenantId, key: 'AI_OPENAI_ENABLED' },
        select: { beforeEnabled: true, afterEnabled: true },
      }),
    );
    expect(evento).toMatchObject({ beforeEnabled: false, afterEnabled: true });

    const [auditoria] = await fixture.runInTenant(tenantId, () =>
      prismaA.auditLog.findMany({
        where: { tenantId, entity: 'TenantFeatureFlag' },
        select: { action: true },
      }),
    );
    expect(auditoria?.action).toBe('feature_flag.changed');
  });

  it('serializes concurrent attempts and records the second as an audited no-op', async () => {
    const tenantId = await createTenant(fixture, prismaA, 'flags-race');
    const results = await fixture.runInTenant(tenantId, () =>
      Promise.all([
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
      ]),
    );

    expect(results.map(({ changed }) => changed).sort()).toEqual([false, true]);
    const events = await fixture.runInTenant(tenantId, () =>
      prismaA.tenantFeatureFlagEvent.findMany({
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
      }),
    );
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

    const audits = await fixture.runInTenant(tenantId, () =>
      prismaA.auditLog.findMany({
        where: { tenantId, entity: 'TenantFeatureFlag' },
        select: {
          action: true,
          userId: true,
          before: true,
          after: true,
          metadata: true,
          createdAt: true,
        },
      }),
    );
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
    const tenantId = await createTenant(fixture, prismaA, 'flags-trigger');
    await fixture.runInTenant(tenantId, () =>
      serviceA.recordMutation({
        tenantId,
        actorId: 'actor-a',
        key: 'AI_CONTEXTUAL_DRAWER_ENABLED',
        enabled: true,
        reason: 'trigger proof',
      }),
    );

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
      fixture.runInTenant(tenantId, () =>
        prismaA.tenantFeatureFlagEvent.count({ where: { tenantId } }),
      ),
    ).resolves.toBe(1);
  });

  it('enforces actor, reason and positive revision evidence in PostgreSQL', async () => {
    const tenantId = await createTenant(fixture, prismaA, 'flags-evidence');

    await expect(
      client.query(
        `INSERT INTO "TenantFeatureFlagEvent"
          ("id", "tenantId", "key", "beforeEnabled", "afterEnabled", "revision", "actorId", "reason")
         VALUES ($1, $2, 'AI_OPENAI_ENABLED', false, true, 0, '', 'x')`,
        [randomUUID(), tenantId],
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      fixture.runInTenant(tenantId, () =>
        prismaA.tenantFeatureFlagEvent.count({ where: { tenantId } }),
      ),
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

async function createTenant(
  fixture: TenantIntegrationHarness,
  prisma: PrismaService,
  prefix: string,
) {
  const id = randomUUID();
  await fixture.createTenant(prisma, {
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
      if (key === 'AI_MODE') return 'read-only';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
