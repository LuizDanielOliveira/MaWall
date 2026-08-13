import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { ConsolidationMonitor } from '../core-ai/consolidation/consolidation.monitor';
import { InitiativeMonitor } from '../core-ai/initiative/initiative.monitor';
import { OutcomeMonitor } from '../core-ai/outcomes/outcome.monitor';
import { PatternMonitor } from '../core-ai/patterns/pattern.monitor';

function config(values: Record<string, string | number>): ConfigService {
  return {
    get: jest.fn(
      (key: string, fallback?: string | number) => values[key] ?? fallback,
    ),
  } as unknown as ConfigService;
}

function monitors(runtime: ConfigService) {
  const leader = { runExclusive: jest.fn().mockResolvedValue(false) };
  return [
    new PatternMonitor(runtime, {} as never, leader as never),
    new OutcomeMonitor(runtime, {} as never, leader as never),
    new ConsolidationMonitor(runtime, {} as never, leader as never),
    new InitiativeMonitor(runtime, {} as never, {} as never, leader as never),
  ];
}

describe('Sinapse timer ownership', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('never creates AI timers inside production API or worker processes', () => {
    for (const role of ['api', 'worker']) {
      const services = monitors(
        config({
          NODE_ENV: 'production',
          REDIS_URL: 'redis://redis:6379',
          BACKGROUND_JOBS_MODE: 'queue',
          BACKGROUND_JOBS_ROLE: role,
          PATTERN_MONITOR_ENABLED: 'true',
          OUTCOME_MONITOR_ENABLED: 'true',
          CONSOLIDATION_MONITOR_ENABLED: 'true',
          INITIATIVE_MONITOR_ENABLED: 'true',
          INITIATIVE_ROLLOUT_ENABLED: 'true',
        }),
      );

      for (const service of services) service.onModuleInit();
      expect(jest.getTimerCount()).toBe(0);
      for (const service of services) service.onModuleDestroy();
    }
  });

  it('keeps legacy timers only in the local inline fallback', () => {
    const services = monitors(
      config({
        NODE_ENV: 'development',
        AI_MODE: 'autonomous',
        AI_PROVIDER: 'openai',
        PATTERN_MONITOR_ENABLED: 'true',
        OUTCOME_MONITOR_ENABLED: 'true',
        CONSOLIDATION_MONITOR_ENABLED: 'true',
        INITIATIVE_MONITOR_ENABLED: 'true',
        INITIATIVE_ROLLOUT_ENABLED: 'true',
      }),
    );

    for (const service of services) service.onModuleInit();
    expect(jest.getTimerCount()).toBe(8);
    for (const service of services) service.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
  });
});
