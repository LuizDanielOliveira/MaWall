import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../database/prisma.service';
import { OutboxService } from './outbox.service';

function config(values: Record<string, string | number>): ConfigService {
  return {
    get: jest.fn(
      (key: string, fallback?: string | number) => values[key] ?? fallback,
    ),
  } as unknown as ConfigService;
}

function createService(values: Record<string, string | number>) {
  return new OutboxService({} as PrismaService, config(values), {
    publish: jest.fn(),
  });
}

describe('OutboxService scheduling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('keeps the timer only in the local inline fallback', async () => {
    const service = createService({
      NODE_ENV: 'development',
      KAFKA_BROKERS: 'kafka:9092',
      OUTBOX_RELAY_INTERVAL_MS: 1_000,
    });
    const flush = jest.spyOn(service, 'flushPending').mockResolvedValue({
      claimed: 0,
      published: 0,
      failed: 0,
      ownershipLost: 0,
    });

    service.onModuleInit();
    await jest.advanceTimersByTimeAsync(1_000);

    expect(flush).toHaveBeenCalledTimes(1);
    await service.onModuleDestroy();
  });

  it('does not create an API timer when the relay belongs to BullMQ', async () => {
    const service = createService({
      NODE_ENV: 'production',
      REDIS_URL: 'redis://redis:6379',
      KAFKA_BROKERS: 'kafka:9092',
      OUTBOX_RELAY_INTERVAL_MS: 1_000,
    });
    const flush = jest.spyOn(service, 'flushPending').mockResolvedValue({
      claimed: 0,
      published: 0,
      failed: 0,
      ownershipLost: 0,
    });

    service.onModuleInit();
    await jest.advanceTimersByTimeAsync(5_000);

    expect(flush).not.toHaveBeenCalled();
    await service.onModuleDestroy();
  });
});
