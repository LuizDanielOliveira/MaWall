import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from './domain-events.service';

describe('DomainEventsService trusted recording', () => {
  it('removes caller-provided traceparent from the trusted outbox envelope', async () => {
    let capturedMetadata: unknown;
    const outboxCreate = jest.fn(
      (input: { data: { metadata?: unknown; [key: string]: unknown } }) => {
        capturedMetadata = input.data.metadata;
        return Promise.resolve(input.data);
      },
    );
    const transaction = {
      eventStoreEntry: {
        create: jest.fn().mockResolvedValue({ id: 'event-store-1' }),
      },
      outboxEvent: { create: outboxCreate },
    } as unknown as Prisma.TransactionClient;
    const service = new DomainEventsService(
      {} as PrismaService,
      { get: jest.fn() } as unknown as ConfigService,
    );

    await service.appendWithin(transaction, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      aggregateType: 'Order',
      aggregateId: 'order-1',
      aggregateVersion: 1,
      eventType: 'order.created',
      payload: { id: 'order-1' },
      metadata: {
        traceparent: '00-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-bbbbbbbbbbbbbbbb-01',
        safe: 'kept',
      },
    });

    expect(outboxCreate).toHaveBeenCalledTimes(1);
    expect(capturedMetadata).toMatchObject({ safe: 'kept' });
    expect(capturedMetadata).not.toHaveProperty('traceparent');
  });

  it('serializa a versao automatica dentro do tenant e agregado', async () => {
    let lockSql = '';
    let aggregateVersion: unknown;
    const queryRaw = jest.fn((query: { sql: string }) => {
      lockSql = query.sql;
      return Promise.resolve([{ locked: null }]);
    });
    const eventCreate = jest.fn((input: { data: Record<string, unknown> }) => {
      aggregateVersion = input.data.aggregateVersion;
      return Promise.resolve({ id: 'event-store-2', ...input.data });
    });
    const transaction = {
      $queryRaw: queryRaw,
      eventStoreEntry: {
        findFirst: jest.fn().mockResolvedValue({ aggregateVersion: 7 }),
        create: eventCreate,
      },
      outboxEvent: {
        create: jest
          .fn()
          .mockImplementation((input: { data: Record<string, unknown> }) =>
            Promise.resolve({ id: 'outbox-2', ...input.data }),
          ),
      },
    } as unknown as Prisma.TransactionClient;
    const service = new DomainEventsService(
      {} as PrismaService,
      { get: jest.fn() } as unknown as ConfigService,
    );

    await service.appendWithin(transaction, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      aggregateType: 'Order',
      aggregateId: 'order-1',
      eventType: 'order.updated',
      payload: { id: 'order-1' },
    });

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(lockSql).toContain('pg_advisory_xact_lock');
    expect(aggregateVersion).toBe(8);
  });

  it('mantem appendMany sequencial dentro da mesma transacao', async () => {
    const transaction = {} as Prisma.TransactionClient;
    const prisma = {
      $transaction: jest.fn(
        (operation: (tx: Prisma.TransactionClient) => unknown) =>
          operation(transaction),
      ),
    } as unknown as PrismaService;
    const service = new DomainEventsService(prisma, {
      get: jest.fn(),
    } as unknown as ConfigService);
    const order: string[] = [];
    jest
      .spyOn(service, 'appendWithin')
      .mockImplementation(async (_tx, event) => {
        order.push(`start:${event.aggregateId}`);
        await Promise.resolve();
        order.push(`end:${event.aggregateId}`);
        return null;
      });

    await service.appendMany([
      {
        tenantId: 'tenant-1',
        aggregateType: 'Order',
        aggregateId: 'order-1',
        eventType: 'order.created',
        payload: {},
      },
      {
        tenantId: 'tenant-1',
        aggregateType: 'Order',
        aggregateId: 'order-1',
        eventType: 'order.updated',
        payload: {},
      },
    ]);

    expect(order).toEqual([
      'start:order-1',
      'end:order-1',
      'start:order-1',
      'end:order-1',
    ]);
  });
});
