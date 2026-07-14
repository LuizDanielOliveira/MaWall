import { ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import type { OutboxObservabilityService } from '../domain-events/outbox-observability.service';
import {
  MetricsService,
  type OutboxReadinessStatus,
} from '../observability/metrics.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  const config = {
    get: (_key: string, fallback: number) => fallback,
  } as ConfigService;

  function outboxFixture(
    status: OutboxReadinessStatus = {
      enabled: false,
      ready: true,
      reason: 'disabled',
      snapshotAgeSeconds: 0,
    },
  ) {
    const refreshNow = jest.fn(() => Promise.resolve());
    const getReadiness = jest.fn(() => status);
    return {
      refreshNow,
      getReadiness,
      service: {
        refreshNow,
        getReadiness,
      } as unknown as OutboxObservabilityService,
    };
  }

  it('registra disponibilidade e latência do banco no readiness', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const outbox = outboxFixture();
    const controller = new HealthController(
      prisma,
      metrics,
      config,
      outbox.service,
    );

    const result = await controller.ready();

    expect(result.status).toBe('ok');
    expect(result.database).toBe('connected');
    expect(result.checks.database.status).toBe('up');
    expect(result.checks.database.durationMs).toBeGreaterThanOrEqual(0);
    expect(outbox.refreshNow).not.toHaveBeenCalled();
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="database"} 1',
    );
  });

  it('publica o último estado indisponível e responde 503', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockRejectedValue(new Error('offline')),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const outbox = outboxFixture();
    const controller = new HealthController(
      prisma,
      metrics,
      config,
      outbox.service,
    );

    await expect(controller.ready()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="database"} 0',
    );
    expect(outbox.refreshNow).not.toHaveBeenCalled();
  });

  it('responde 503 enquanto existir publisher em quarentena distribuida', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    } as unknown as PrismaService;
    const metrics = new MetricsService();
    const outbox = outboxFixture({
      enabled: true,
      ready: false,
      reason: 'publisher_quarantined',
      snapshotAgeSeconds: 0,
    });
    const controller = new HealthController(
      prisma,
      metrics,
      config,
      outbox.service,
    );

    let failure: unknown;
    try {
      await controller.outboxOperations();
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(ServiceUnavailableException);
    const response = (failure as ServiceUnavailableException).getResponse();
    expect(response).toHaveProperty('status', 'error');
    expect(response).toHaveProperty('component', 'outbox');
    expect(response).toHaveProperty('outbox', 'unavailable');
    expect(response).toHaveProperty('reason', 'publisher_quarantined');
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_dependency_ready{dependency="outbox"} 0',
    );
  });
});
