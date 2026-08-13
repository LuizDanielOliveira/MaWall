import { Logger } from '@nestjs/common';
import { ConsolidationMonitor } from '../consolidation/consolidation.monitor';
import { InitiativeMonitor } from '../initiative/initiative.monitor';
import { OutcomeMonitor } from '../outcomes/outcome.monitor';
import { PatternMonitor } from '../patterns/pattern.monitor';

type TestMonitor = {
  onModuleInit(): void;
  onModuleDestroy(): void;
  tick(now?: Date): Promise<void>;
};

function spyOnMonitorErrors(monitor: TestMonitor): jest.SpyInstance {
  const logger = (monitor as TestMonitor & { logger: Logger }).logger;
  return jest.spyOn(logger, 'error').mockImplementation();
}

type LeaderLockMock = {
  runExclusive: jest.Mock;
};

type MonitorCase = {
  name: string;
  bootDelayMs: number;
  errorLabel: string;
  create(leaderLock: LeaderLockMock): TestMonitor;
};

function configMock(values: Record<string, string> = {}) {
  const configured: Record<string, string> = {
    NODE_ENV: 'test',
    BACKGROUND_JOBS_MODE: 'inline',
    AI_MODE: 'shadow',
    AI_PROVIDER: 'test-provider',
    ...values,
  };
  return {
    get: jest.fn(
      (key: string, defaultValue?: unknown) => configured[key] ?? defaultValue,
    ),
  };
}

const cases: MonitorCase[] = [
  {
    name: 'PatternMonitor',
    bootDelayMs: 15_000,
    errorLabel: 'Pattern tick falhou',
    create: (leaderLock) =>
      new PatternMonitor(
        configMock() as never,
        {} as never,
        leaderLock as never,
      ),
  },
  {
    name: 'InitiativeMonitor',
    bootDelayMs: 90_000,
    errorLabel: 'Initiative tick falhou',
    create: (leaderLock) =>
      new InitiativeMonitor(
        configMock({
          AI_MODE: 'autonomous',
          INITIATIVE_MONITOR_ENABLED: 'true',
          INITIATIVE_ROLLOUT_ENABLED: 'true',
        }) as never,
        {} as never,
        {} as never,
        leaderLock as never,
      ),
  },
  {
    name: 'ConsolidationMonitor',
    bootDelayMs: 60_000,
    errorLabel: 'Consolidation tick falhou',
    create: (leaderLock) =>
      new ConsolidationMonitor(
        configMock() as never,
        {} as never,
        leaderLock as never,
      ),
  },
  {
    name: 'OutcomeMonitor',
    bootDelayMs: 30_000,
    errorLabel: 'Outcome tick falhou',
    create: (leaderLock) =>
      new OutcomeMonitor(
        configMock() as never,
        {} as never,
        leaderLock as never,
      ),
  },
];

describe.each(cases)('$name resilience', (monitorCase) => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('consome a rejeição do tick e libera a proteção de reentrância', async () => {
    const leaderLock = {
      runExclusive: jest.fn().mockRejectedValue(new Error('database offline')),
    };
    const monitor = monitorCase.create(leaderLock);
    const errorSpy = spyOnMonitorErrors(monitor);

    await expect(monitor.tick()).resolves.toBeUndefined();
    await expect(monitor.tick()).resolves.toBeUndefined();

    expect(leaderLock.runExclusive).toHaveBeenCalledTimes(2);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining(monitorCase.errorLabel),
    );
  });

  it('cancela o tick inicial quando o módulo é destruído', async () => {
    jest.useFakeTimers();
    const leaderLock = {
      runExclusive: jest.fn().mockResolvedValue(false),
    };
    const monitor = monitorCase.create(leaderLock);

    monitor.onModuleInit();
    monitor.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(monitorCase.bootDelayMs + 1);

    expect(leaderLock.runExclusive).not.toHaveBeenCalled();
  });

  it('mantém uma barreira final contra rejeição no callback agendado', async () => {
    jest.useFakeTimers();
    const sentinel = 'unexpected scheduled failure';
    const leaderLock = {
      runExclusive: jest.fn().mockResolvedValue(false),
    };
    const monitor = monitorCase.create(leaderLock);
    const errorSpy = spyOnMonitorErrors(monitor);
    jest.spyOn(monitor, 'tick').mockRejectedValue(new Error(sentinel));

    monitor.onModuleInit();
    await jest.advanceTimersByTimeAsync(monitorCase.bootDelayMs);
    monitor.onModuleDestroy();

    const serializedLogs = errorSpy.mock.calls.flat().join(' ');
    expect(serializedLogs).toContain(monitorCase.errorLabel);
    expect(serializedLogs).not.toContain(sentinel);
    expect(serializedLogs).toMatch(/[a-f0-9]{64}/);
  });
});
