import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { AlertsEngineService } from '../operational-alerts/alerts-engine.service';
import { LoadMonitor } from '../operational-load/load-monitor';

function config(values: Record<string, string | number>): ConfigService {
  return {
    get: jest.fn(
      (key: string, fallback?: string | number) => values[key] ?? fallback,
    ),
  } as unknown as ConfigService;
}

describe('operational timer ownership', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function build(runtimeConfig: ConfigService) {
    const loadMonitorService = {
      tick: jest.fn().mockResolvedValue(undefined),
    };
    const prisma = {
      branch: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const loadMonitor = new LoadMonitor(
      runtimeConfig,
      loadMonitorService as never,
    );
    const alertsEngine = new AlertsEngineService(
      runtimeConfig,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { alertsEngine, loadMonitor, loadMonitorService, prisma };
  }

  it('nao cria timers globais no processo API em producao queue', () => {
    const services = build(
      config({
        NODE_ENV: 'production',
        REDIS_URL: 'redis://redis:6379',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'api',
      }),
    );

    services.loadMonitor.onModuleInit();
    services.alertsEngine.onModuleInit();

    expect(jest.getTimerCount()).toBe(0);
    expect(services.loadMonitorService.tick).not.toHaveBeenCalled();
    expect(services.prisma.branch.findMany).not.toHaveBeenCalled();
  });

  it('preserva os timers legados somente no fallback inline local', async () => {
    const services = build(
      config({
        NODE_ENV: 'development',
        LOAD_MONITOR_INTERVAL_MS: 15_000,
        ALERTS_ENGINE_INTERVAL_MS: 60_000,
      }),
    );

    services.loadMonitor.onModuleInit();
    services.alertsEngine.onModuleInit();
    expect(jest.getTimerCount()).toBe(3);

    await jest.advanceTimersByTimeAsync(8_000);
    expect(services.prisma.branch.findMany).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(7_000);
    expect(services.loadMonitorService.tick).toHaveBeenCalledTimes(1);

    services.loadMonitor.onModuleDestroy();
    services.alertsEngine.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
  });
});
