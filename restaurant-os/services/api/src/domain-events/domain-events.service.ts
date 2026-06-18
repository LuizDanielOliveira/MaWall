import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { DomainEventInput } from './domain-events.types';
import { partitionKeyForEvent, topicForEvent } from './event-topics';

@Injectable()
export class DomainEventsService {
  constructor(private readonly prisma: PrismaService) {}

  append(event: DomainEventInput) {
    return this.prisma.$transaction((tx) => this.appendWithin(tx, event));
  }

  async appendMany(events: DomainEventInput[]) {
    return this.prisma.$transaction((tx) =>
      Promise.all(events.map((event) => this.appendWithin(tx, event))),
    );
  }

  async appendWithin(tx: Prisma.TransactionClient, event: DomainEventInput) {
    const aggregateVersion =
      event.aggregateVersion ??
      (await this.nextAggregateVersion(
        tx,
        event.aggregateType,
        event.aggregateId,
      ));

    if (!Number.isInteger(aggregateVersion) || aggregateVersion <= 0) {
      throw new Error('aggregateVersion must be a positive integer');
    }

    const eventVersion = event.eventVersion ?? 1;
    const topic = event.topic ?? topicForEvent(event.eventType, event.aggregateType);
    const partitionKey =
      event.partitionKey ??
      partitionKeyForEvent({
        tenantId: event.tenantId,
        branchId: event.branchId,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
      });

    const recorded = await tx.eventStoreEntry.create({
      data: {
        tenantId: event.tenantId,
        branchId: event.branchId ?? null,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        aggregateVersion,
        eventType: event.eventType,
        eventVersion,
        payload: event.payload,
        metadata: event.metadata ?? Prisma.JsonNull,
        occurredAt: event.occurredAt ?? new Date(),
        createdBy: event.createdBy ?? null,
        causationId: event.causationId ?? null,
        correlationId: event.correlationId ?? null,
      },
    });

    const outbox = await tx.outboxEvent.create({
      data: {
        tenantId: event.tenantId,
        branchId: event.branchId ?? null,
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId,
        eventType: event.eventType,
        eventVersion,
        topic,
        partitionKey,
        payload: event.payload,
        metadata: this.outboxMetadata(recorded.id, aggregateVersion, event),
      },
    });

    return {
      eventStoreEntry: recorded,
      outboxEvent: outbox,
    };
  }

  private async nextAggregateVersion(
    tx: Prisma.TransactionClient,
    aggregateType: string,
    aggregateId: string,
  ) {
    const lastEvent = await tx.eventStoreEntry.findFirst({
      where: {
        aggregateType,
        aggregateId,
      },
      select: {
        aggregateVersion: true,
      },
      orderBy: {
        aggregateVersion: 'desc',
      },
    });

    return (lastEvent?.aggregateVersion ?? 0) + 1;
  }

  private outboxMetadata(
    eventStoreEntryId: string,
    aggregateVersion: number,
    event: DomainEventInput,
  ): Prisma.InputJsonObject {
    const metadata = this.isJsonObject(event.metadata) ? event.metadata : {};

    return {
      ...metadata,
      eventStoreEntryId,
      aggregateVersion,
      causationId: event.causationId ?? null,
      correlationId: event.correlationId ?? null,
    };
  }

  private isJsonObject(
    value: Prisma.InputJsonValue | undefined,
  ): value is Prisma.InputJsonObject {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
  }
}
