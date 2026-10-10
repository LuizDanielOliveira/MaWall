import { AiProviderError } from './ai-provider.errors';
import { ProviderRouterService } from './provider-router.service';

function config(values: Record<string, unknown>) {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  };
}

function adapter(id: 'openai' | 'anthropic', enabled: boolean) {
  return {
    id,
    enabled,
    capabilities: {
      toolUse: true,
      structuredOutput: true,
      cancellation: true,
    },
    modelFor: jest.fn(() => `${id}-model`),
    createResponse: jest.fn(),
  };
}

describe('ProviderRouterService', () => {
  it('keeps deterministic mode even when provider keys happen to exist', () => {
    const openai = adapter('openai', true);
    const anthropic = adapter('anthropic', true);
    const router = new ProviderRouterService(
      config({ AI_PROVIDER: 'deterministic' }) as never,
      openai as never,
      anthropic as never,
    );

    expect(router.enabled).toBe(false);
    expect(router.active()).toBeNull();
  });

  it.each(['openai', 'anthropic'] as const)(
    'fails fast instead of falling back when selected %s is unavailable',
    (id) => {
      expect(
        () =>
          new ProviderRouterService(
            config({ AI_PROVIDER: id }) as never,
            adapter('openai', id !== 'openai') as never,
            adapter('anthropic', id !== 'anthropic') as never,
          ),
      ).toThrow(AiProviderError);
    },
  );

  it('selects Claude as the primary provider with no rollback switch', () => {
    const openai = adapter('openai', true);
    const anthropic = adapter('anthropic', true);
    const router = new ProviderRouterService(
      config({ AI_PROVIDER: 'anthropic' }) as never,
      openai as never,
      anthropic as never,
    );

    expect(router.active()).toBe(anthropic);
    expect(router.descriptor('default')).toMatchObject({
      id: 'anthropic',
      model: 'anthropic-model',
    });
  });

  it('selects exactly the configured provider and never the other one', () => {
    const openai = adapter('openai', true);
    const anthropic = adapter('anthropic', true);
    const router = new ProviderRouterService(
      config({ AI_PROVIDER: 'openai' }) as never,
      openai as never,
      anthropic as never,
    );

    expect(router.active()).toBe(openai);
  });
});
