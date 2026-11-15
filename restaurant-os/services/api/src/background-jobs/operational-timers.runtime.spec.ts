import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { TenantContextService } from '../database/tenant-context.service';
import { ReadyOverdueMonitor } from '../kitchen/ready-overdue.monitor';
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
  let errorSpy: jest.SpyInstance;
  let logSpy: jest.SpyInstance;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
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
    expect(jest.getTimerCount()).toBe(2);

    await jest.advanceTimersByTimeAsync(8_000);
    expect(services.prisma.branch.findMany).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(7_000);
    expect(services.loadMonitorService.tick).toHaveBeenCalledTimes(1);

    services.loadMonitor.onModuleDestroy();
    services.alertsEngine.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('reduz a frequencia durante falhas e registra recuperacao sem vazar o erro', async () => {
    const services = build(
      config({
        NODE_ENV: 'development',
        ALERTS_ENGINE_INTERVAL_MS: 5_000,
      }),
    );
    const secret = 'postgresql://admin@database.internal:5432/restaurant_os';
    services.prisma.branch.findMany
      .mockRejectedValueOnce(new Error(`ECONNREFUSED ${secret}`))
      .mockRejectedValueOnce(new Error(`ECONNREFUSED ${secret}`))
      .mockResolvedValue([]);

    services.alertsEngine.onModuleInit();

    await jest.advanceTimersByTimeAsync(8_000);
    expect(services.prisma.branch.findMany).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(5_000);
    expect(services.prisma.branch.findMany).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(9_999);
    expect(services.prisma.branch.findMany).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(services.prisma.branch.findMany).toHaveBeenCalledTimes(3);

    const errors = errorSpy.mock.calls.flat().join(' ');
    expect(errors).toContain('operational_alerts_scan_failed');
    expect(errors).toContain('errorFingerprint');
    expect(errors).not.toContain(secret);
    expect(errors).not.toContain('ECONNREFUSED');

    const backoffLogs = warnSpy.mock.calls.flat().join(' ');
    expect(backoffLogs).toContain('operational_alerts_scheduler_backoff');
    expect(backoffLogs).toContain('"retryInMs":5000');
    expect(backoffLogs).toContain('"retryInMs":10000');

    const recoveryLogs = logSpy.mock.calls.flat().join(' ');
    expect(recoveryLogs).toContain('operational_alerts_scheduler_recovered');
    expect(recoveryLogs).toContain('"failedAttempts":2');

    services.alertsEngine.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('mantem a cadencia normal quando somente uma filial falha', async () => {
    const services = build(
      config({
        NODE_ENV: 'development',
        ALERTS_ENGINE_INTERVAL_MS: 5_000,
      }),
    );
    const runAllChecksSpy = jest
      .spyOn(services.alertsEngine, 'runAllChecks')
      .mockResolvedValue({
        branches: 3,
        checked: 2,
        disabled: 0,
        superseded: 0,
        failed: 1,
        skipped: false,
      });

    services.alertsEngine.onModuleInit();
    await jest.advanceTimersByTimeAsync(8_000);
    await jest.advanceTimersByTimeAsync(5_000);

    expect(runAllChecksSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining('operational_alerts_scheduler_backoff'),
    );

    services.alertsEngine.onModuleDestroy();
  });

  /*
   * O VIGIA DO PRONTO VENCIDO (pronto pelo tempo, 15/11/2026): o timer inline
   * so existe em desenvolvimento sem fila. Na API de producao (modo fila)
   * quem roda e o job `kitchen.ready-overdue.scan`, e o timer nem nasce; no
   * inline local, cada tique entra no escopo de sistema proprio
   * (`ready-overdue-inline`), sem o qual a eleicao global morreria sob
   * `enforce`.
   */
  function buildReadyOverdueMonitor(runtimeConfig: ConfigService) {
    const scopes: Array<string | null> = [];
    const tenantContext = new TenantContextService();
    const watch = {
      scan: jest.fn(() => {
        const scope = tenantContext.current()?.scope;
        scopes.push(scope?.kind === 'system' ? scope.name : null);
        return Promise.resolve({});
      }),
    };
    const monitor = new ReadyOverdueMonitor(
      runtimeConfig,
      watch as never,
      tenantContext,
    );
    return { monitor, watch, scopes };
  }

  it('o vigia do pronto vencido nao cria timer na API de producao em fila', () => {
    const { monitor, watch } = buildReadyOverdueMonitor(
      config({
        NODE_ENV: 'production',
        REDIS_URL: 'redis://redis:6379',
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'api',
      }),
    );

    monitor.onModuleInit();

    expect(jest.getTimerCount()).toBe(0);
    expect(watch.scan).not.toHaveBeenCalled();
  });

  it('o vigia do pronto vencido respeita READY_OVERDUE_SCAN_ENABLED=false no inline', () => {
    const { monitor } = buildReadyOverdueMonitor(
      config({
        NODE_ENV: 'development',
        READY_OVERDUE_SCAN_ENABLED: 'false',
      }),
    );

    monitor.onModuleInit();

    expect(jest.getTimerCount()).toBe(0);
  });

  it('o vigia do pronto vencido roda no inline local dentro do escopo proprio', async () => {
    const { monitor, watch, scopes } = buildReadyOverdueMonitor(
      config({
        NODE_ENV: 'development',
        READY_OVERDUE_SCAN_INTERVAL_MS: 30_000,
      }),
    );

    monitor.onModuleInit();
    expect(jest.getTimerCount()).toBe(1);

    await jest.advanceTimersByTimeAsync(29_999);
    expect(watch.scan).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(watch.scan).toHaveBeenCalledTimes(1);
    expect(scopes).toEqual(['ready-overdue-inline']);

    monitor.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
  });
});
