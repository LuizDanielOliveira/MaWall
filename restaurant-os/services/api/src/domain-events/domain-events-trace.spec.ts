import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from './domain-events.service';

describe('DomainEventsService trace metadata', () => {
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
});
