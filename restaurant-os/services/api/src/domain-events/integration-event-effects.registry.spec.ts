import type { PublishableOutboxEvent } from './domain-events.types';
import { IntegrationEventEffectsRegistry } from './integration-event-effects.registry';

const event = { id: 'delivery-1' } as PublishableOutboxEvent;

describe('IntegrationEventEffectsRegistry', () => {
  it('executa efeitos em ordem estável e propaga falha', async () => {
    const registry = new IntegrationEventEffectsRegistry();
    const calls: string[] = [];
    registry.register('z-last', () => {
      calls.push('z');
      return Promise.resolve();
    });
    registry.register('a-first', () => {
      calls.push('a');
      return Promise.resolve();
    });

    await registry.run(event);
    expect(calls).toEqual(['a', 'z']);

    registry.register('m-fails', () =>
      Promise.reject(new Error('durable effect failed')),
    );
    await expect(registry.run(event)).rejects.toThrow('durable effect failed');
  });

  it('rejeita registro duplicado e permite unregister', async () => {
    const registry = new IntegrationEventEffectsRegistry();
    registry.register('webhooks', () => Promise.resolve());
    expect(() =>
      registry.register('webhooks', () => Promise.resolve()),
    ).toThrow('already registered');
    registry.unregister('webhooks');
    await expect(registry.run(event)).resolves.toBeUndefined();
  });
});
