import Anthropic from '@anthropic-ai/sdk';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProviderError } from '../ai-provider.errors';
import type {
  AiModelClass,
  AiProviderInputItem,
  AiProviderInvocation,
  AiProviderPort,
  AiProviderResponse,
  AiToolCallItem,
} from '../ai-provider.port';

/** Temporary adapter reachable only through the explicit rollback selector. */
@Injectable()
export class AnthropicRollbackAdapter implements AiProviderPort {
  readonly id = 'anthropic' as const;
  readonly capabilities = {
    toolUse: true,
    // The rollback adapter must stay blocked for strict JSON until it maps and
    // validates Anthropic structured output with the same contract as OpenAI.
    structuredOutput: false,
    cancellation: true,
  } as const;
  private readonly client: Anthropic | null;
  private readonly model: string;

  constructor(config: ConfigService) {
    const apiKey = config.get<string>('ANTHROPIC_API_KEY');
    this.client = apiKey
      ? new Anthropic({
          apiKey,
          timeout: config.get<number>('ANTHROPIC_TIMEOUT_MS', 30_000),
          maxRetries: config.get<number>('ANTHROPIC_MAX_RETRIES', 1),
        })
      : null;
    this.model = config.get<string>('ANTHROPIC_MODEL', 'claude-sonnet-4-6');
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  modelFor(modelClass: AiModelClass): string {
    void modelClass;
    return this.model;
  }

  async createResponse(
    input: AiProviderInvocation,
  ): Promise<AiProviderResponse> {
    if (!this.client) {
      throw new AiProviderError('misconfigured', this.id, false);
    }
    try {
      const response = await this.client.messages.create(
        {
          model: this.model,
          max_tokens: input.maxOutputTokens,
          system: input.instructions,
          messages: this.toAnthropicMessages(input.input),
          tools: (input.tools ?? []).map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.parameters as Anthropic.Tool.InputSchema,
          })),
          tool_choice:
            input.toolChoice === 'none' ? { type: 'none' } : { type: 'auto' },
        },
        { signal: input.signal },
      );

      const items: AiProviderInputItem[] = [];
      const toolCalls: AiToolCallItem[] = [];
      const text: string[] = [];
      const allowed = new Set((input.tools ?? []).map((tool) => tool.name));
      for (const block of response.content) {
        if (block.type === 'text') {
          text.push(block.text);
          items.push({
            type: 'message',
            role: 'assistant',
            content: block.text,
          });
          continue;
        }
        if (block.type === 'tool_use') {
          if (!allowed.has(block.name) || !isRecord(block.input)) {
            throw new AiProviderError('invalid_tool', this.id, false);
          }
          const toolCall: AiToolCallItem = {
            type: 'tool_call',
            callId: block.id,
            name: block.name,
            arguments: block.input,
          };
          toolCalls.push(toolCall);
          items.push(toolCall);
          continue;
        }
        throw new AiProviderError('invalid_response', this.id, false);
      }

      return {
        provider: this.id,
        model: response.model,
        responseId: response.id,
        requestId: response.id,
        text: text.join('').trim(),
        items,
        toolCalls,
        usage: {
          inputTokens: response.usage.input_tokens,
          cachedInputTokens: response.usage.cache_read_input_tokens ?? 0,
          outputTokens: response.usage.output_tokens,
        },
      };
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      if (error instanceof Anthropic.RateLimitError) {
        throw new AiProviderError('rate_limited', this.id, true, error.status);
      }
      if (error instanceof Anthropic.APIConnectionTimeoutError) {
        throw new AiProviderError('timeout', this.id, true);
      }
      if (error instanceof Anthropic.APIError) {
        const rawStatus: unknown = error.status;
        const status = typeof rawStatus === 'number' ? rawStatus : null;
        throw new AiProviderError(
          status !== null && status >= 500
            ? 'upstream_failure'
            : 'invalid_response',
          this.id,
          status === 408 ||
            status === 409 ||
            status === 429 ||
            (status ?? 0) >= 500,
          status,
        );
      }
      throw new AiProviderError('upstream_failure', this.id, true);
    }
  }

  private toAnthropicMessages(
    input: readonly AiProviderInputItem[],
  ): Anthropic.MessageParam[] {
    const messages: Anthropic.MessageParam[] = [];
    const push = (
      role: 'user' | 'assistant',
      block: Anthropic.ContentBlockParam,
    ) => {
      const previous = messages.at(-1);
      if (previous?.role === role && Array.isArray(previous.content)) {
        previous.content.push(block);
        return;
      }
      messages.push({ role, content: [block] });
    };
    for (const item of input) {
      if (item.type === 'opaque_continuation') {
        if (item.provider !== this.id) {
          throw new AiProviderError('invalid_response', this.id, false);
        }
        continue;
      }
      if (item.type === 'message') {
        push(item.role, { type: 'text', text: item.content });
        continue;
      }
      if (item.type === 'tool_call') {
        push('assistant', {
          type: 'tool_use',
          id: item.callId,
          name: item.name,
          input: item.arguments,
        });
        continue;
      }
      push('user', {
        type: 'tool_result',
        tool_use_id: item.callId,
        content: item.output,
      });
    }
    return messages;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
