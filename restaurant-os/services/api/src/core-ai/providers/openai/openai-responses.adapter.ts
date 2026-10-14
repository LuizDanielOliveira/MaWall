import OpenAI, {
  APIConnectionTimeoutError,
  APIError,
  RateLimitError,
} from 'openai';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProviderError } from '../ai-provider.errors';
import type {
  AiModelClass,
  AiOpaqueContinuationItem,
  AiProviderInputItem,
  AiProviderInvocation,
  AiProviderPort,
  AiProviderResponse,
  AiToolCallItem,
} from '../ai-provider.port';

@Injectable()
export class OpenAiResponsesAdapter implements AiProviderPort {
  readonly id = 'openai' as const;
  readonly capabilities = {
    toolUse: true,
    structuredOutput: true,
    cancellation: true,
    streaming: false,
  } as const;
  private readonly client: OpenAI | null;
  private readonly models: Record<AiModelClass, string>;
  private readonly defaultReasoningEffort:
    'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

  constructor(config: ConfigService) {
    const apiKey = config.get<string>('OPENAI_API_KEY');
    this.client = apiKey
      ? new OpenAI({
          apiKey,
          timeout: config.get<number>('OPENAI_TIMEOUT_MS', 30_000),
          maxRetries: config.get<number>('OPENAI_MAX_RETRIES', 1),
        })
      : null;
    this.models = {
      default: config.get<string>('OPENAI_DEFAULT_MODEL', 'gpt-5.6-terra'),
      complex: config.get<string>('OPENAI_COMPLEX_MODEL', 'gpt-5.6-sol'),
      fast: config.get<string>('OPENAI_FAST_MODEL', 'gpt-5.6-luna'),
      summary: config.get<string>('OPENAI_FAST_MODEL', 'gpt-5.6-luna'),
    };
    this.defaultReasoningEffort = config.get(
      'OPENAI_DEFAULT_REASONING_EFFORT',
      'medium',
    );
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  modelFor(modelClass: AiModelClass): string {
    return this.models[modelClass];
  }

  async createResponse(
    input: AiProviderInvocation,
  ): Promise<AiProviderResponse> {
    if (!this.client) {
      throw new AiProviderError('misconfigured', this.id, false);
    }

    const model = this.modelFor(input.modelClass);
    const allowedTools = new Set((input.tools ?? []).map((tool) => tool.name));
    const request: OpenAI.Responses.ResponseCreateParamsNonStreaming = {
      model,
      input: input.input.map((item) => this.toOpenAiInput(item)),
      // O contexto da pergunta vem DEPOIS das instrucoes fixas: o cache de
      // prefixo da OpenAI continua aproveitando a parte que nao muda.
      instructions:
        [input.instructions, input.contextInstructions]
          .filter((part): part is string => Boolean(part))
          .join('\n\n') || undefined,
      max_output_tokens: input.maxOutputTokens,
      tools: (input.tools ?? []).map((tool) => ({
        type: 'function',
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        strict: tool.strict,
      })),
      tool_choice: input.toolChoice ?? 'auto',
      parallel_tool_calls: false,
      reasoning: {
        effort: input.reasoningEffort ?? this.defaultReasoningEffort,
        context: 'all_turns',
      },
      text: input.output
        ? {
            format: {
              type: 'json_schema',
              name: input.output.name,
              description: input.output.description,
              schema: input.output.schema,
              strict: true,
            },
          }
        : undefined,
      include: ['reasoning.encrypted_content'],
      safety_identifier: input.safetyIdentifier,
      store: false,
      stream: false,
    };

    try {
      const { data: response, request_id: requestId } =
        await this.client.responses
          .create(request, { signal: input.signal })
          .withResponse();
      if (response.error || response.status === 'failed') {
        throw new AiProviderError('upstream_failure', this.id, true);
      }
      if (
        response.status === 'cancelled' ||
        response.status === 'incomplete' ||
        response.status === 'in_progress' ||
        response.status === 'queued'
      ) {
        throw new AiProviderError('invalid_response', this.id, true);
      }

      const items: AiProviderInputItem[] = [];
      const toolCalls: AiToolCallItem[] = [];
      for (const item of response.output) {
        if (item.type === 'reasoning') {
          if (!item.encrypted_content) continue;
          const continuation: AiOpaqueContinuationItem = {
            type: 'opaque_continuation',
            provider: this.id,
            value: {
              type: 'reasoning',
              id: item.id,
              encrypted_content: item.encrypted_content,
              summary: [],
            },
          };
          items.push(continuation);
          continue;
        }
        if (item.type === 'message') {
          const text = item.content
            .map((part) =>
              part.type === 'output_text' ? part.text : part.refusal,
            )
            .join('')
            .trim();
          if (text)
            items.push({ type: 'message', role: 'assistant', content: text });
          continue;
        }
        if (item.type === 'function_call') {
          if (!allowedTools.has(item.name)) {
            throw new AiProviderError('invalid_tool', this.id, false);
          }
          let args: unknown;
          try {
            args = JSON.parse(item.arguments);
          } catch {
            throw new AiProviderError('invalid_response', this.id, false);
          }
          if (!isRecord(args)) {
            throw new AiProviderError('invalid_response', this.id, false);
          }
          const toolCall: AiToolCallItem = {
            type: 'tool_call',
            callId: item.call_id,
            name: item.name,
            arguments: args,
          };
          toolCalls.push(toolCall);
          items.push(toolCall);
          continue;
        }
        throw new AiProviderError('invalid_response', this.id, false);
      }

      return {
        provider: this.id,
        model: String(response.model),
        responseId: response.id,
        requestId,
        text: response.output_text.trim(),
        items,
        toolCalls,
        usage: {
          ...(!Number.isSafeInteger(response.usage?.input_tokens) ||
          (response.usage?.input_tokens ?? -1) < 0 ||
          !Number.isSafeInteger(response.usage?.output_tokens) ||
          (response.usage?.output_tokens ?? -1) < 0 ||
          (response.usage?.input_tokens_details?.cached_tokens != null &&
            (!Number.isSafeInteger(
              response.usage.input_tokens_details.cached_tokens,
            ) ||
              response.usage.input_tokens_details.cached_tokens < 0 ||
              response.usage.input_tokens_details.cached_tokens >
                response.usage.input_tokens))
            ? { costUsageComplete: false }
            : {}),
          inputTokens: validTokenCount(response.usage?.input_tokens),
          cachedInputTokens: validTokenCount(
            response.usage?.input_tokens_details?.cached_tokens,
          ),
          cacheWriteInputTokens: 0,
          outputTokens: validTokenCount(response.usage?.output_tokens),
        },
      };
    } catch (error) {
      throw normalizeOpenAiError(error);
    }
  }

  private toOpenAiInput(
    item: AiProviderInputItem,
  ): OpenAI.Responses.ResponseInputItem {
    if (item.type === 'message') {
      return { type: 'message', role: item.role, content: item.content };
    }
    if (item.type === 'system_note') {
      // Responses has no per-message effort control; retain the content only.
      return { type: 'message', role: 'developer', content: item.content };
    }
    if (item.type === 'media') {
      return {
        type: 'message',
        role: 'user',
        content:
          item.kind === 'image'
            ? [
                {
                  type: 'input_image',
                  detail: 'auto',
                  image_url: `data:${item.mediaType};base64,${item.data}`,
                },
              ]
            : [
                {
                  type: 'input_file',
                  filename: 'attachment.pdf',
                  file_data: `data:application/pdf;base64,${item.data}`,
                },
              ],
      };
    }
    if (item.type === 'tool_call') {
      return {
        type: 'function_call',
        call_id: item.callId,
        name: item.name,
        arguments: JSON.stringify(item.arguments),
        status: 'completed',
      };
    }
    if (item.type === 'tool_result') {
      return {
        type: 'function_call_output',
        call_id: item.callId,
        name: item.name,
        output: item.output,
        status: 'completed',
      };
    }
    if (item.provider !== this.id || !isRecord(item.value)) {
      throw new AiProviderError('invalid_response', this.id, false);
    }
    return item.value as unknown as OpenAI.Responses.ResponseInputItem;
  }
}

/**
 * 429 SEM CREDITO vs 429 POR VOLUME — a mesma porta HTTP, dois mundos.
 *
 * A OpenAI responde 429 tanto para "chamou rapido demais" quanto para "sua
 * conta acabou". O SDK entrega as duas como `RateLimitError`. Quem le so o
 * status conclui "volume alto, tenta depois" — conselho inutil quando o saldo
 * e zero, porque tentar de novo vai falhar para sempre.
 *
 * O corpo distingue: `error.type === 'insufficient_quota'`, com `code` do tipo
 * `credit_balance_exhausted`. Le-se dos dois lugares porque o SDK expoe `code`
 * direto e o `error` cru em `body`, e nenhum dos dois e garantido.
 */
function validTokenCount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : 0;
}

function isCreditExhausted(error: RateLimitError): boolean {
  const body: unknown = (error as { error?: unknown }).error ?? error;
  const detail =
    body && typeof body === 'object'
      ? ((body as { error?: unknown }).error ?? body)
      : null;
  const type =
    detail && typeof detail === 'object'
      ? (detail as { type?: unknown }).type
      : null;
  const code =
    (error as { code?: unknown }).code ??
    (detail && typeof detail === 'object'
      ? (detail as { code?: unknown }).code
      : null);
  return (
    type === 'insufficient_quota' ||
    (typeof code === 'string' &&
      /insufficient_quota|credit_balance_exhausted|billing/i.test(code))
  );
}

function normalizeOpenAiError(error: unknown): AiProviderError {
  if (error instanceof AiProviderError) return error;
  if (error instanceof RateLimitError) {
    // Sem saldo NAO e retentavel: repetir so queima latencia e polui o log.
    if (isCreditExhausted(error)) {
      return new AiProviderError(
        'credit_exhausted',
        'openai',
        false,
        error.status,
      );
    }
    return new AiProviderError('rate_limited', 'openai', true, error.status);
  }
  if (error instanceof APIConnectionTimeoutError) {
    return new AiProviderError('timeout', 'openai', true);
  }
  if (error instanceof APIError) {
    const rawStatus: unknown = error.status;
    const status = typeof rawStatus === 'number' ? rawStatus : null;
    return new AiProviderError(
      status !== null && status >= 500
        ? 'upstream_failure'
        : 'invalid_response',
      'openai',
      status === 408 ||
        status === 409 ||
        status === 429 ||
        (status ?? 0) >= 500,
      status,
    );
  }
  return new AiProviderError('upstream_failure', 'openai', true);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
