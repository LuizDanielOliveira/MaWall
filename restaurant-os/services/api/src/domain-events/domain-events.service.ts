import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { activeTraceparent } from '../telemetry/trace-context';
import type { DomainEventInput } from './domain-events.types';
import { partitionKeyForEvent, topicForEvent } from './event-topics';

/**
 * No-op usado APENAS como default em construção manual (testes unitários que
 * instanciam o service sem DI). Em runtime o Nest sempre injeta o real (o
 * provider é @Global e a dependência é requerida → fail-fast se faltar).
 * Encoda a invariante "evento é a verdade" sem quebrar os specs.
 */
export const NOOP_DOMAIN_EVENTS = {
  append: () => Promise.resolve(null),
  appendMany: () => Promise.resolve([]),
  appendWithin: () => Promise.resolve(null),
} as unknown as DomainEventsService;

@Injectable()
export class DomainEventsService {
  private readonly logger = new Logger(DomainEventsService.name);
  private missingInfrastructureWarned = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  append(event: DomainEventInput) {
    return this.prisma.$transaction((tx) => this.appendWithin(tx, event));
  }

  async appendMany(events: DomainEventInput[]) {
    return this.prisma.$transaction(async (tx) => {
      const recorded = [];
      for (const event of events) {
        // A mesma transacao pode receber eventos do mesmo agregado sem versao
        // explicita. Serializar preserva a ordem e permite que cada leitura de
        // versao veja o insert anterior protegido pelo advisory lock.
        recorded.push(await this.appendWithin(tx, event));
      }
      return recorded;
    });
  }

  async appendWithin(tx: Prisma.TransactionClient, event: DomainEventInput) {
    try {
      const aggregateVersion =
        event.aggregateVersion ??
        (await this.nextAggregateVersion(
          tx,
          event.tenantId,
          event.aggregateType,
          event.aggregateId,
        ));

      if (!Number.isInteger(aggregateVersion) || aggregateVersion <= 0) {
        throw new Error('aggregateVersion must be a positive integer');
      }

      const eventVersion = event.eventVersion ?? 1;
      const topic =
        event.topic ?? topicForEvent(event.eventType, event.aggregateType);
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
    } catch (error) {
      if (this.isMissingEventInfrastructureError(error)) {
        if (this.configService.get<string>('NODE_ENV') === 'production') {
          throw new Error(
            'Domain event tables are missing in production. Run prisma migrations before accepting writes.',
            { cause: error },
          );
        }
        this.warnMissingInfrastructure();
        return null;
      }
      throw error;
    }
  }

  private async nextAggregateVersion(
    tx: Prisma.TransactionClient,
    tenantId: string,
    aggregateType: string,
    aggregateId: string,
  ) {
    // Serializa a atribuicao automatica por tenant/agregado dentro da mesma
    // transacao. A unique constraint continua sendo a ultima linha de defesa.
    const aggregateLockKey = JSON.stringify([
      tenantId,
      aggregateType,
      aggregateId,
    ]);
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${aggregateLockKey}, 0)) IS NULL AS "locked"`,
    );

    const lastEvent = await tx.eventStoreEntry.findFirst({
      where: {
        tenantId,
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
    const metadataWithoutTraceparent = { ...metadata };
    delete metadataWithoutTraceparent.traceparent;
    const traceparent = activeTraceparent();

    return {
      ...metadataWithoutTraceparent,
      eventStoreEntryId,
      aggregateVersion,
      causationId: event.causationId ?? null,
      correlationId: event.correlationId ?? null,
      ...(traceparent ? { traceparent } : {}),
    };
  }

  private isJsonObject(
    value: Prisma.InputJsonValue | undefined,
  ): value is Prisma.InputJsonObject {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
  }

  private isMissingEventInfrastructureError(error: unknown) {
    if (!error || typeof error !== 'object') return false;
    const candidate = error as {
      code?: string;
      meta?: {
        modelName?: string;
        cause?: unknown;
        driverAdapterError?: unknown;
      };
      message?: string;
    };
    const modelName = candidate.meta?.modelName;
    const message = candidate.message ?? '';
    return (
      candidate.code === 'P2021' &&
      (modelName === 'EventStoreEntry' ||
        modelName === 'OutboxEvent' ||
        modelName === 'IdempotencyKey' ||
        message.includes('EventStoreEntry') ||
        message.includes('OutboxEvent') ||
        message.includes('IdempotencyKey'))
    );
  }

  private warnMissingInfrastructure() {
    if (this.missingInfrastructureWarned) return;
    this.missingInfrastructureWarned = true;
    this.logger.warn(
      'Domain event tables are missing. Operational write will continue, but Event Store/Outbox is disabled until prisma migrations are applied.',
    );
  }
}
