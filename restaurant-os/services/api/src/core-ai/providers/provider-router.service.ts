import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AnthropicMessagesAdapter } from './anthropic/anthropic-messages.adapter';
import { AiProviderError } from './ai-provider.errors';
import type { AiProviderDescriptor, AiProviderPort } from './ai-provider.port';
import { OpenAiResponsesAdapter } from './openai/openai-responses.adapter';

export type ConfiguredAiProvider = 'deterministic' | 'openai' | 'anthropic';

/**
 * Exatamente o provedor que o ambiente escolheu, e nunca outro por conta
 * propria. O Claude (`anthropic`) e o principal; a OpenAI segue selecionavel
 * fora de producao enquanto a retirada controlada nao remove o adapter.
 */
@Injectable()
export class ProviderRouterService {
  private readonly configured: ConfiguredAiProvider;

  constructor(
    config: ConfigService,
    private readonly openai: OpenAiResponsesAdapter,
    private readonly anthropic: AnthropicMessagesAdapter,
  ) {
    this.configured = config.get<ConfiguredAiProvider>(
      'AI_PROVIDER',
      'deterministic',
    );
    if (this.configured === 'openai' && !this.openai.enabled) {
      throw new AiProviderError('misconfigured', 'openai', false);
    }
    if (this.configured === 'anthropic' && !this.anthropic.enabled) {
      throw new AiProviderError('misconfigured', 'anthropic', false);
    }
  }

  get enabled(): boolean {
    return this.configured !== 'deterministic';
  }

  active(): AiProviderPort | null {
    if (this.configured === 'openai') return this.openai;
    if (this.configured === 'anthropic') return this.anthropic;
    return null;
  }

  descriptor(
    modelClass: 'default' | 'fast' | 'complex',
  ): AiProviderDescriptor | null {
    const provider = this.active();
    return provider
      ? {
          id: provider.id,
          model: provider.modelFor(modelClass),
          capabilities: provider.capabilities,
        }
      : null;
  }
}
