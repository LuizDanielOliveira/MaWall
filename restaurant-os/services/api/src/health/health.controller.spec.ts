import { ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import { MetricsService } from '../observability/metrics.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  const config = {
    get: (_key: string, fallback: number) => fallback,
  } as ConfigService;

  it('registra disponibilidade e latência do banco no readiness', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const controller = new HealthController(prisma, metrics, config);

    const result = await controller.ready();

    expect(result.status).toBe('ok');
    expect(result.database).toBe('connected');
    expect(result.checks.database.status).toBe('up');
    expect(result.checks.database.durationMs).toBeGreaterThanOrEqual(0);
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="database"} 1',
    );
  });

  it('publica o último estado indisponível e responde 503', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockRejectedValue(new Error('offline')),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const controller = new HealthController(prisma, metrics, config);

    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="database"} 0',
    );
  });
});
