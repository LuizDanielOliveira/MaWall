import { Injectable } from '@nestjs/common';
import type { PublishableOutboxEvent } from './domain-events.types';

export type IntegrationEventEffect = (
  event: PublishableOutboxEvent,
) => Promise<void>;

/**
 * Extensão síncrona do relay durável. Cada efeito deve ser idempotente: o
 * transporte pode ter sido confirmado antes de um crash e o Outbox repetirá o
 * mesmo evento. Se um efeito falhar, a linha não é marcada como publicada.
 */
@Injectable()
export class IntegrationEventEffectsRegistry {
  private readonly effects = new Map<string, IntegrationEventEffect>();

  register(name: string, effect: IntegrationEventEffect) {
    if (this.effects.has(name)) {
      throw new Error(`Integration event effect already registered: ${name}`);
    }
    this.effects.set(name, effect);
  }

  unregister(name: string) {
    this.effects.delete(name);
  }

  async run(event: PublishableOutboxEvent) {
    const ordered = [...this.effects.entries()].sort(([left], [right]) =>
      left.localeCompare(right),
    );
    for (const [, effect] of ordered) await effect(event);
  }
}
