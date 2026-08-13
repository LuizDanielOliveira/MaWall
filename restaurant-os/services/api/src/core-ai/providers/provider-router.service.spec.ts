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
      structuredOutput: id === 'openai',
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
      config({
        AI_PROVIDER: 'deterministic',
        AI_ANTHROPIC_ROLLBACK_ENABLED: 'true',
      }) as never,
      openai as never,
      anthropic as never,
    );

    expect(router.enabled).toBe(false);
    expect(router.active()).toBeNull();
  });

  it('fails fast instead of falling back when selected OpenAI is unavailable', () => {
    expect(
      () =>
        new ProviderRouterService(
          config({ AI_PROVIDER: 'openai' }) as never,
          adapter('openai', false) as never,
          adapter('anthropic', true) as never,
        ),
    ).toThrow(AiProviderError);
  });

  it('selects exactly OpenAI and never an available rollback adapter', () => {
    const openai = adapter('openai', true);
    const anthropic = adapter('anthropic', true);
    const router = new ProviderRouterService(
      config({ AI_PROVIDER: 'openai' }) as never,
      openai as never,
      anthropic as never,
    );

    expect(router.active()).toBe(openai);
  });

  it('makes Anthropic reachable only through the explicit rollback switch', () => {
    const make = (rollback: string) =>
      new ProviderRouterService(
        config({
          AI_PROVIDER: 'anthropic',
          AI_ANTHROPIC_ROLLBACK_ENABLED: rollback,
        }) as never,
        adapter('openai', true) as never,
        adapter('anthropic', true) as never,
      );

    expect(() => make('false')).toThrow(AiProviderError);
    expect(make('true').active()?.id).toBe('anthropic');
  });
});
