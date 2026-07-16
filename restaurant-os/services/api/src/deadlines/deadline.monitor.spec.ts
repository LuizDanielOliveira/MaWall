import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { DeadlineMonitor } from './deadline.monitor';

function config(values: Record<string, string | number>): ConfigService {
  return {
    get: jest.fn(
      (key: string, fallback?: string | number) => values[key] ?? fallback,
    ),
  } as unknown as ConfigService;
}

describe('DeadlineMonitor resilience', () => {
  let errorSpy: jest.SpyInstance;
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers();
    errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('aplica backoff exponencial, sanitiza falhas e registra a recuperacao', async () => {
    const secret =
      'postgresql://admin:secret@database.internal:5432/restaurant_os';
    const deadlineService = {
      scanBreaches: jest
        .fn()
        .mockRejectedValueOnce(new Error(`ECONNREFUSED ${secret}`))
        .mockRejectedValueOnce(new Error(`ECONNREFUSED ${secret}`))
        .mockResolvedValue(undefined),
    };
    const monitor = new DeadlineMonitor(
      config({
        NODE_ENV: 'development',
        DEADLINE_MONITOR_INTERVAL_MS: 5_000,
      }),
      deadlineService as never,
    );

    monitor.onModuleInit();

    await jest.advanceTimersByTimeAsync(5_000);
    expect(deadlineService.scanBreaches).toHaveBeenCalledTimes(1);

    await jest.advanceTimersByTimeAsync(5_000);
    expect(deadlineService.scanBreaches).toHaveBeenCalledTimes(2);

    await jest.advanceTimersByTimeAsync(9_999);
    expect(deadlineService.scanBreaches).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    expect(deadlineService.scanBreaches).toHaveBeenCalledTimes(3);

    const errorLogs = errorSpy.mock.calls.flat().join(' ');
    expect(errorLogs).toContain('deadline_monitor_scan_failed');
    expect(errorLogs).toContain('errorFingerprint');
    expect(errorLogs).toContain('"retryInMs":5000');
    expect(errorLogs).toContain('"retryInMs":10000');
    expect(errorLogs).not.toContain(secret);
    expect(errorLogs).not.toContain('ECONNREFUSED');

    const recoveryLogs = logSpy.mock.calls.flat().join(' ');
    expect(recoveryLogs).toContain('deadline_monitor_scan_recovered');
    expect(recoveryLogs).toContain('"failedAttempts":2');

    await jest.advanceTimersByTimeAsync(5_000);
    expect(deadlineService.scanBreaches).toHaveBeenCalledTimes(4);

    monitor.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
  });

  it('nao agenda novamente quando o modulo e destruido durante a varredura', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const deadlineService = {
      scanBreaches: jest.fn().mockReturnValue(pending),
    };
    const monitor = new DeadlineMonitor(
      config({
        NODE_ENV: 'development',
        DEADLINE_MONITOR_INTERVAL_MS: 5_000,
      }),
      deadlineService as never,
    );

    monitor.onModuleInit();
    jest.advanceTimersByTime(5_000);
    await Promise.resolve();
    expect(deadlineService.scanBreaches).toHaveBeenCalledTimes(1);

    monitor.onModuleDestroy();
    release();
    await Promise.resolve();

    expect(jest.getTimerCount()).toBe(0);
  });
});
