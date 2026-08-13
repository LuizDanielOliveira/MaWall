import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { resolveBranchDateRange } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import { AuditLogService } from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from './settings.service';
import { ReportsService } from '../reports/reports.service';

describe('MONEY-01 regionalization and PostgreSQL constraints', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let settings: SettingsService;
  let tenantId: string;
  let branchId: string;
  const actor: JwtPayload = {
    sub: 'money01-operator',
    tenantId: '',
    branchId: null,
    email: 'money01@mawall.invalid',
  };
  const realtime = {
    emitToBranch: jest.fn(),
  } as unknown as RealtimeService;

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
    tenantContext = new TenantContextService();
    prisma = new PrismaService(configService(databaseUrl), tenantContext);
    await prisma.onModuleInit();
    settings = new SettingsService(
      prisma,
      new AuditLogService(prisma),
      realtime,
    );

    tenantId = randomUUID();
    branchId = randomUUID();
    actor.tenantId = tenantId;
    actor.branchId = branchId;
    await withTestSystemScope(async () => {
      await prisma.tenant.create({
        data: { id: tenantId, name: 'MONEY-01', slug: `money01-${tenantId}` },
      });
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Filial MONEY-01',
          slug: `branch-${branchId}`,
          timezone: 'America/Sao_Paulo',
          currency: 'BRL',
          locale: 'pt-BR',
        },
      });
      await prisma.branchSettings.create({
        data: {
          tenantId,
          branchId,
          timezone: 'America/Sao_Paulo',
          currency: 'BRL',
          locale: 'pt-BR',
        },
      });
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    try {
      if (tenantId) {
        await withTestSystemScope(async () => {
          await prisma.auditLog.deleteMany({ where: { tenantId } });
          await prisma.reservation.deleteMany({ where: { tenantId } });
          await prisma.product.deleteMany({ where: { tenantId } });
          await prisma.branchSettings.deleteMany({ where: { tenantId } });
          await prisma.branch.deleteMany({ where: { tenantId } });
          await prisma.tenant.deleteMany({ where: { id: tenantId } });
        });
      }
    } finally {
      await prisma.onModuleDestroy();
    }
  });

  it('mirrors a legacy BranchSettings regionalization write into canonical Branch', async () => {
    await withTenantScope(async () => {
      await prisma.branchSettings.update({
        where: { branchId },
        data: {
          timezone: 'America/Manaus',
          currency: 'USD',
          locale: 'en-US',
        },
      });
      await expect(settings.getRegionalization(actor)).resolves.toEqual({
        tenantId,
        branchId,
        timeZone: 'America/Manaus',
        currency: 'USD',
        locale: 'en-US',
      });
    });
  });

  it('rolls back the regional triple when audit persistence fails', async () => {
    await withTenantScope(async () => {
      const before = await settings.getRegionalization(actor);
      const failing = new SettingsService(
        prisma,
        {
          createWithin: jest
            .fn()
            .mockRejectedValue(new Error('audit unavailable')),
        } as unknown as AuditLogService,
        realtime,
      );

      await expect(
        failing.updateBranchSettings(actor, {
          timezone: 'America/Rio_Branco',
          currency: 'EUR',
          locale: 'pt-BR',
        }),
      ).rejects.toThrow('audit unavailable');
      await expect(settings.getRegionalization(actor)).resolves.toEqual(before);
    });
  });

  it('serializes concurrent triples without mixed locale, currency or timezone', async () => {
    await withTenantScope(async () => {
      const first = {
        timezone: 'America/Manaus',
        currency: 'USD',
        locale: 'en-US',
      } as const;
      const second = {
        timezone: 'America/Rio_Branco',
        currency: 'EUR',
        locale: 'pt-BR',
      } as const;

      const initial = await settings.getRegionalization(actor);
      await Promise.all([
        settings.updateBranchSettings(actor, first),
        settings.updateBranchSettings(actor, second),
      ]);

      const [branch, legacy, audits] = await Promise.all([
        prisma.branch.findUniqueOrThrow({ where: { id: branchId } }),
        prisma.branchSettings.findUniqueOrThrow({ where: { branchId } }),
        prisma.auditLog.findMany({
          where: { tenantId, branchId, action: 'settings.branch.updated' },
        }),
      ]);
      const finalTriple = {
        timezone: branch.timezone,
        currency: branch.currency,
        locale: branch.locale,
      };
      expect([first, second]).toContainEqual(finalTriple);
      expect({
        timezone: legacy.timezone,
        currency: legacy.currency,
        locale: legacy.locale,
      }).toEqual(finalTriple);
      expect(audits).toHaveLength(2);
      const changes = audits.map((audit) => ({
        before: audit.before as unknown as Record<string, string>,
        after: audit.after as unknown as Record<string, string>,
        metadata: audit.metadata as unknown as { changedFields?: string[] },
      }));
      const triples = changes.map(({ after }) => after);
      expect(triples).toContainEqual(first);
      expect(triples).toContainEqual(second);
      for (const change of changes) {
        expect(change.metadata.changedFields?.sort()).toEqual([
          'currency',
          'locale',
          'timezone',
        ]);
      }
      const initialTriple = {
        timezone: initial.timeZone,
        currency: initial.currency,
        locale: initial.locale,
      };
      expect(
        changes.some(({ before }) => equalsTriple(before, initialTriple)),
      ).toBe(true);
      expect(
        changes.some(({ before, after }) =>
          changes.some(
            (candidate) =>
              candidate.after !== after &&
              equalsTriple(before, candidate.after),
          ),
        ),
      ).toBe(true);
      expect(realtime.emitToBranch.mock.calls).toHaveLength(2);
    });
  });

  it('keeps the expand compatibility trigger documented and enabled', async () => {
    await withTestSystemScope(async () => {
      const rows = await prisma.$queryRaw<
        Array<{
          triggerEnabled: string;
          triggerComment: string | null;
          functionComment: string | null;
        }>
      >`
      SELECT
        trg.tgenabled::text AS "triggerEnabled",
        obj_description(trg.oid, 'pg_trigger') AS "triggerComment",
        obj_description(proc.oid, 'pg_proc') AS "functionComment"
      FROM pg_trigger AS trg
      JOIN pg_proc AS proc ON proc.oid = trg.tgfoid
      WHERE trg.tgname = 'BranchSettings_money01_regionalization_compat'
        AND NOT trg.tgisinternal
      `;
      expect(rows).toHaveLength(1);
      expect(rows[0]?.triggerEnabled).toBe('O');
      expect(rows[0]?.triggerComment).toContain('Contract cleanup gate');
      expect(rows[0]?.functionComment).toContain('rollback window');
    });
  });

  it('uses the branch civil day for report boundaries in Manaus', async () => {
    await withTenantScope(async () => {
      await settings.updateBranchSettings(actor, {
        timezone: 'America/Manaus',
        currency: 'BRL',
        locale: 'pt-BR',
      });
      await prisma.reservation.createMany({
        data: [
          '2026-08-11T03:59:59.999Z',
          '2026-08-11T04:00:00.000Z',
          '2026-08-12T03:59:59.999Z',
          '2026-08-12T04:00:00.000Z',
        ].map((startsAt, index) => ({
          tenantId,
          branchId,
          name: `Boundary ${index}`,
          partySize: 2,
          status: 'CONFIRMED' as const,
          startsAt: new Date(startsAt),
        })),
      });

      const report = await new ReportsService(prisma).reservations(actor, {
        from: '2026-08-11',
        to: '2026-08-11',
      });
      expect(report.total).toBe(2);
      expect(report.confirmed).toBe(2);
    });
  });

  it('keeps DST calendar days at 23h/25h instead of assuming 24h', () => {
    const spring = resolveBranchDateRange({
      from: '2026-03-08',
      to: '2026-03-08',
      timeZone: 'America/New_York',
    });
    const fall = resolveBranchDateRange({
      from: '2026-11-01',
      to: '2026-11-01',
      timeZone: 'America/New_York',
    });
    expect(spring.endExclusiveAt.getTime() - spring.startAt.getTime()).toBe(
      23 * 60 * 60 * 1000,
    );
    expect(fall.endExclusiveAt.getTime() - fall.startAt.getTime()).toBe(
      25 * 60 * 60 * 1000,
    );
  });

  it('validates every MONEY-01 constraint on a clean disposable database', async () => {
    await withTestSystemScope(async () => {
      const constraints = await prisma.$queryRaw<
        Array<{ schemaName: string; tableName: string; constraintName: string }>
      >`
      SELECT
        namespace.nspname AS "schemaName",
        relation.relname AS "tableName",
        con.conname AS "constraintName"
      FROM pg_constraint AS con
      JOIN pg_class AS relation ON relation.oid = con.conrelid
      JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
      WHERE con.conname LIKE '%money01_check'
      ORDER BY con.conname
      `;
      expect(constraints).toHaveLength(32);
      for (const constraint of constraints) {
        await prisma.$executeRawUnsafe(
          `ALTER TABLE ${quote(constraint.schemaName)}.${quote(constraint.tableName)} VALIDATE CONSTRAINT ${quote(constraint.constraintName)}`,
        );
      }
      const invalid = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count
      FROM pg_constraint
      WHERE conname LIKE '%money01_check' AND NOT convalidated
      `;
      expect(invalid[0]?.count).toBe(0n);
    });

    await withTenantScope(async () => {
      await expect(
        prisma.product.create({
          data: {
            tenantId,
            branchId,
            name: 'Valor fora do limite',
            priceCents: 100_000_001,
          },
        }),
      ).rejects.toThrow();

      await expect(
        prisma.branch.update({
          where: { tenantId_id: { tenantId, id: branchId } },
          data: { locale: 'es-AR' },
        }),
      ).rejects.toThrow();
    });
  });

  function withTenantScope<T>(callback: () => T): T {
    return tenantContext.runWithTenant(tenantId, callback);
  }

  function withTestSystemScope<T>(callback: () => T): T {
    return tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Preparar e validar MONEY-01 no banco descartável',
      },
      callback,
    );
  }
});

function equalsTriple(
  left: Record<string, string>,
  right: Record<string, string>,
): boolean {
  return (
    left.timezone === right.timezone &&
    left.currency === right.currency &&
    left.locale === right.locale
  );
}

function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 4;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
