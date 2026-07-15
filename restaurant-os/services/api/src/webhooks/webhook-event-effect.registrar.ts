import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PublishableOutboxEvent } from '../domain-events/domain-events.types';
import { IntegrationEventEffectsRegistry } from '../domain-events/integration-event-effects.registry';
import { WebhookDeliveryService } from './webhook-delivery.service';
import { mapPublicWebhookPayload } from './public-webhook-events';

const EFFECT_NAME = 'webhook-fanout-v1';

@Injectable()
export class WebhookEventEffectRegistrar
  implements OnModuleInit, OnModuleDestroy
{
  constructor(
    private readonly effects: IntegrationEventEffectsRegistry,
    private readonly deliveries: WebhookDeliveryService,
  ) {}

  onModuleInit() {
    this.effects.register(EFFECT_NAME, (event) => this.enqueue(event));
  }

  onModuleDestroy() {
    this.effects.unregister(EFFECT_NAME);
  }

  private async enqueue(event: PublishableOutboxEvent) {
    const payload = mapPublicWebhookPayload({
      eventType: event.eventType,
      eventVersion: event.eventVersion,
      payload: event.payload,
    });
    if (!payload) return;
    await this.deliveries.enqueue({
      tenantId: event.tenantId,
      branchId: event.branchId,
      eventId: stableEventId(event),
      eventType: event.eventType,
      eventVersion: event.eventVersion,
      payload,
    });
  }
}

export function stableEventId(
  event: Pick<PublishableOutboxEvent, 'id' | 'metadata'>,
) {
  const metadata = asObject(event.metadata);
  const recordedId = metadata.eventStoreEntryId;
  return typeof recordedId === 'string' && recordedId.length > 0
    ? recordedId
    : event.id;
}

function asObject(
  value: Prisma.JsonValue | null,
): Record<string, Prisma.JsonValue> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, Prisma.JsonValue>)
    : {};
}
