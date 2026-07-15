import type { Prisma } from '@prisma/client';

export type BoundedContext =
  | 'orders'
  | 'billing'
  | 'table-sessions'
  | 'production'
  | 'cash'
  | 'inventory'
  | 'platform'
  | 'realtime';

export type DomainEventInput = {
  tenantId: string;
  branchId?: string | null;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion?: number;
  eventType: string;
  eventVersion?: number;
  topic?: string;
  partitionKey?: string;
  payload: Prisma.InputJsonValue;
  metadata?: Prisma.InputJsonValue;
  occurredAt?: Date;
  createdBy?: string | null;
  causationId?: string | null;
  correlationId?: string | null;
};

export type PublishableOutboxEvent = {
  id: string;
  tenantId: string;
  branchId: string | null;
  topic: string;
  partitionKey: string;
  eventType: string;
  eventVersion: number;
  aggregateType: string;
  aggregateId: string;
  payload: Prisma.JsonValue;
  metadata: Prisma.JsonValue | null;
  createdAt: Date;
};

// Forma serializada emitida pelo KafkaIntegrationEventPublisher. O transporte
// (topic/key) fica fora do envelope, como no protocolo Kafka.
export type ConsumableIntegrationEvent = {
  /** Identidade logica estavel do evento (EventStoreEntry.id). */
  id: string;
  /** Identidade desta tentativa duravel de entrega no Outbox. */
  deliveryId?: string;
  identityVersion?: 'event-store-v1' | 'delivery-v1';
  envelopeVersion?: 2;
  tenantId: string;
  branchId: string | null;
  eventType: string;
  eventVersion: number;
  aggregateType: string;
  aggregateId: string;
  payload: Prisma.JsonValue;
  metadata: Prisma.JsonValue | null;
  createdAt: string;
};

export type InboxDelivery = {
  consumer: string;
  topic: string;
  partitionKey: string;
  event: ConsumableIntegrationEvent;
};

export type InboxProcessingResult<TResult> =
  | {
      outcome: 'processed';
      receiptId: string;
      processedAt: Date;
      result: TResult;
    }
  | {
      outcome: 'duplicate';
      receiptId: string;
      processedAt: Date;
    };

export type CommandEnvelope<TPayload> = {
  tenantId: string;
  branchId: string;
  actorId: string;
  commandId?: string;
  idempotencyKey?: string;
  payload: TPayload;
};

export type QueryEnvelope<TPayload> = {
  tenantId: string;
  branchId: string;
  actorId: string;
  payload: TPayload;
};
