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
