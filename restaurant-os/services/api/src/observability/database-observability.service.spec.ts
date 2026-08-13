import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import { DatabaseObservabilityService } from './database-observability.service';
import { MetricsService } from './metrics.service';

function config(values: Record<string, unknown>) {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

describe('DatabaseObservabilityService', () => {
  it('publica snapshot real sem identificadores nem URLs', async () => {
    const metrics = new MetricsService();
    const prisma = {
      probeDatabaseObservability: jest.fn().mockResolvedValue({
        databaseSizeBytes: 800,
        serverConnectionsUsed: 72,
        databaseConnectionsUsed: 18,
        serverConnectionLimit: 100,
        poolTotal: 10,
        poolIdle: 2,
        poolWaiting: 3,
        poolLimit: 10,
      }),
      databasePoolObservability: jest.fn(),
    } as unknown as PrismaService;
    const service = new DatabaseObservabilityService(
      prisma,
      metrics,
      config({ DATABASE_STORAGE_LIMIT_BYTES: 1_000 }),
    );

    await service.refresh();

    const output = metrics.renderPrometheus();
    expect(output).toContain('restaurant_os_postgres_database_size_bytes 800');
    expect(output).toContain('restaurant_os_postgres_observability_ready 1');
    expect(output).not.toMatch(/postgres:\/\/|database\.internal/i);
  });

  it('falha fechado e sanitiza erro de driver preservando pool observavel', async () => {
    const metrics = new MetricsService();
    const prisma = {
      probeDatabaseObservability: jest
        .fn()
        .mockRejectedValue(new Error('postgresql://app@database.internal/db')),
      databasePoolObservability: jest.fn().mockReturnValue({
        poolTotal: 10,
        poolIdle: 0,
        poolWaiting: 7,
        poolLimit: 10,
      }),
    } as unknown as PrismaService;
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    try {
      const service = new DatabaseObservabilityService(
        prisma,
        metrics,
        config({ DATABASE_STORAGE_LIMIT_BYTES: 1_000 }),
      );
      await service.refresh();

      expect(metrics.renderPrometheus()).toContain(
        'restaurant_os_postgres_observability_ready 0',
      );
      expect(metrics.renderPrometheus()).toContain(
        'restaurant_os_postgres_pool_waiting_requests 7',
      );
      expect(warn).toHaveBeenCalledWith('database_observability_probe_failed');
      expect(JSON.stringify(warn.mock.calls)).not.toContain('postgresql://');
      expect(JSON.stringify(warn.mock.calls)).not.toContain(
        'database.internal',
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('nao abre polling nos workers sem endpoint de metricas', async () => {
    const metrics = new MetricsService();
    const prisma = {
      probeDatabaseObservability: jest.fn(),
    } as unknown as PrismaService;
    const service = new DatabaseObservabilityService(
      prisma,
      metrics,
      config({ FLEET_PROCESS_ROLE: 'critical' }),
    );

    await service.onModuleInit();
    expect(prisma.probeDatabaseObservability.mock.calls).toHaveLength(0);
    service.onModuleDestroy();
  });
});
