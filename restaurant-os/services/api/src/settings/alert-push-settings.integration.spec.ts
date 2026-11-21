import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
} from '../testing/tenant-integration-harness';
import { SettingsService } from './settings.service';

jest.setTimeout(90_000);

/**
 * PUSH NO PATCH DA FILIAL CONTRA O POSTGRES DE VERDADE (20/11/2026, S4).
 *
 * O defeito conhecido desta rota: null em coluna NOT NULL morria no update do
 * Prisma (500). As duas colunas do silencio sao `Int?` e a gravidade e enum
 * NOT NULL; aqui o banco migrado prova que o valor grava, que null nos dois
 * limpa sem erro e que a ausencia nao toca o que esta gravado.
 */
describe('push: gravidade minima e silencio pelo PATCH da filial (integracao)', () => {
  const harness = new TenantIntegrationHarness();
  const tenantId = randomUUID();
  const scoped = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => scoped);
  const realtime = { emitToBranch: jest.fn() } as unknown as RealtimeService;
  let prisma: PrismaService;
  let branchId: string;
  let settings: SettingsService;

  const actor = (): JwtPayload => ({
    sub: 'push-config-fixture',
    tenantId,
    branchId,
    email: 'push-config@mawall.invalid',
  });

  const gravado = () =>
    prisma.branchSettings.findFirstOrThrow({
      where: { tenantId, branchId },
      select: {
        alertDeliveryMinSeverity: true,
        alertQuietHoursStart: true,
        alertQuietHoursEnd: true,
      },
    });

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = harness.createPrisma(
      new ConfigService({ ...process.env, DATABASE_POOL_SIZE: 4 }),
    );
    await prisma.$connect();
    settings = new SettingsService(
      prisma,
      new AuditLogService(prisma),
      realtime,
    );
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Push da filial',
        slug: `push-config-${tenantId}`,
      },
    });
    await scoped.runInTenant(async () => {
      branchId = (
        await prisma.branch.create({
          data: {
            tenantId,
            name: 'Filial do push',
            slug: `push-config-${randomUUID()}`,
            timezone: 'America/Sao_Paulo',
            currency: 'BRL',
            locale: 'pt-BR',
          },
        })
      ).id;
    });
  });

  afterAll(async () => {
    if (!prisma) return;
    try {
      await harness.tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Limpar a fixture do push da filial no banco descartavel',
        },
        async () => {
          await prisma.auditLog.deleteMany({ where: { tenantId } });
          await prisma.branchSettings.deleteMany({ where: { tenantId } });
          await prisma.branch.deleteMany({ where: { tenantId } });
          await prisma.tenant.deleteMany({ where: { id: tenantId } });
        },
      );
    } finally {
      await prisma.onModuleDestroy();
    }
  });

  ti(
    'a linha nasce com CRITICAL e sem silencio, e o GET devolve os tres',
    async () => {
      const row = await settings.getBranchSettings(actor());
      expect({
        alertDeliveryMinSeverity: row.alertDeliveryMinSeverity,
        alertQuietHoursStart: row.alertQuietHoursStart,
        alertQuietHoursEnd: row.alertQuietHoursEnd,
      }).toEqual({
        alertDeliveryMinSeverity: 'CRITICAL',
        alertQuietHoursStart: null,
        alertQuietHoursEnd: null,
      });
    },
  );

  ti(
    'grava valor, a ausencia nao toca, e null nos dois limpa sem 500',
    async () => {
      await settings.updateBranchSettings(actor(), {
        alertDeliveryMinSeverity: 'WARNING',
        alertQuietHoursStart: 22 * 60,
        alertQuietHoursEnd: 7 * 60,
      });
      expect(await gravado()).toEqual({
        alertDeliveryMinSeverity: 'WARNING',
        alertQuietHoursStart: 1320,
        alertQuietHoursEnd: 420,
      });

      await settings.updateBranchSettings(actor(), { allowDiscounts: false });
      expect(await gravado()).toEqual({
        alertDeliveryMinSeverity: 'WARNING',
        alertQuietHoursStart: 1320,
        alertQuietHoursEnd: 420,
      });

      await settings.updateBranchSettings(actor(), {
        alertQuietHoursStart: null,
        alertQuietHoursEnd: null,
      });
      expect(await gravado()).toEqual({
        alertDeliveryMinSeverity: 'WARNING',
        alertQuietHoursStart: null,
        alertQuietHoursEnd: null,
      });

      const audits = await prisma.auditLog.findMany({
        where: { tenantId, branchId, action: 'settings.branch.updated' },
        orderBy: [{ createdAt: 'asc' }],
      });
      expect(audits.map((audit) => audit.metadata)).toEqual([
        {
          changedFields: [
            'alertDeliveryMinSeverity',
            'alertQuietHoursStart',
            'alertQuietHoursEnd',
          ],
        },
        { changedFields: ['allowDiscounts'] },
        { changedFields: ['alertQuietHoursStart', 'alertQuietHoursEnd'] },
      ]);
    },
  );
});
