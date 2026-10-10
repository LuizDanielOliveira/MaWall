import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaContentBlock,
  BetaContentBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaTool,
  BetaUsage,
  MessageCreateParamsNonStreaming as BetaMessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProviderError } from '../ai-provider.errors';
import type {
  AiJsonSchema,
  AiModelClass,
  AiOpaqueContinuationItem,
  AiProviderInputItem,
  AiProviderInvocation,
  AiProviderPort,
  AiProviderResponse,
  AiProviderUsage,
  AiReasoningEffort,
  AiToolCallItem,
} from '../ai-provider.port';

export const CLAUDE_MODELS = [
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
] as const;

export type ClaudeModel = (typeof CLAUDE_MODELS)[number];

export type ClaudeEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * Recusa por politica (classificadores de seguranca) chega como HTTP 200 com
 * `stop_reason: "refusal"`. Com o fallback do servidor ligado, a propria API
 * refaz o MESMO pedido no modelo que a Anthropic recomenda para a categoria,
 * dentro da mesma chamada — um falso positivo deixa de virar "IA fora do ar".
 * O Haiku nao tem fallback do lado do servidor.
 */
const REFUSAL_FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MODELS_WITH_SERVER_FALLBACK: ReadonlySet<string> = new Set([
  'claude-opus-5-5',
  'claude-sonnet-5-5',
]);

/**
 * O laco do chat reenvia o bloco de thinking da rodada anterior. A API so o
 * aceita se tudo que vem antes dele for identico byte a byte ao pedido que o
 * produziu. O laco e append-only e a sanitizacao e idempotente, entao isso ja
 * vale; `drop_block` e a rede de seguranca: se algum dia o prefixo divergir, o
 * raciocinio antigo e descartado em vez de a pergunta inteira falhar com 400.
 */
const THINKING_BINDING_BETA = 'thinking-binding-controls-2026-08-01';

/** Blocos que o modelo produz e que precisam voltar intactos na rodada seguinte. */
const REPLAYED_BLOCK_TYPES: ReadonlySet<string> = new Set([
  'thinking',
  'redacted_thinking',
  'fallback',
]);

@Injectable()
export class AnthropicMessagesAdapter implements AiProviderPort {
  readonly id = 'anthropic' as const;
  readonly capabilities = {
    toolUse: true,
    structuredOutput: true,
    cancellation: true,
  } as const;
  private readonly client: Anthropic | null;
  private readonly models: Record<AiModelClass, ClaudeModel>;
  private readonly defaultEffort: ClaudeEffort;
  private readonly refusalFallback: boolean;

  constructor(config: ConfigService) {
    const apiKey = config.get<string>('ANTHROPIC_API_KEY');
    this.client = apiKey
      ? new Anthropic({
          apiKey,
          timeout: config.get<number>('ANTHROPIC_TIMEOUT_MS', 30_000),
          maxRetries: config.get<number>('ANTHROPIC_MAX_RETRIES', 1),
        })
      : null;
    this.models = {
      default: config.get<ClaudeModel>(
        'ANTHROPIC_DEFAULT_MODEL',
        'claude-opus-5-5',
      ),
      complex: config.get<ClaudeModel>(
        'ANTHROPIC_COMPLEX_MODEL',
        'claude-opus-5-5',
      ),
      fast: config.get<ClaudeModel>('ANTHROPIC_FAST_MODEL', 'claude-opus-5-5'),
    };
    this.defaultEffort = config.get<ClaudeEffort>(
      'ANTHROPIC_DEFAULT_EFFORT',
      'medium',
    );
    this.refusalFallback =
      config.get<string>('ANTHROPIC_REFUSAL_FALLBACK', 'default') === 'default';
  }

  get enabled(): boolean {
    return this.client !== null;
  }

  modelFor(modelClass: AiModelClass): string {
    return this.models[modelClass];
  }

  /**
   * Com fallback, uma chamada pode cobrar duas tentativas (a recusada e a que
   * respondeu). A reserva de custo do gateway precisa enxergar isso.
   */
  billableAttempts(modelClass: AiModelClass): number {
    return this.usesRefusalFallback(this.modelFor(modelClass)) ? 2 : 1;
  }

  async createResponse(
    input: AiProviderInvocation,
  ): Promise<AiProviderResponse> {
    if (!this.client) {
      throw new AiProviderError('misconfigured', this.id, false);
    }

    const model = this.modelFor(input.modelClass);
    const tools = (input.tools ?? []).map((tool): BetaTool => ({
      name: tool.name,
      description: tool.description,
      input_schema: toClaudeJsonSchema(tool.parameters) as BetaTool.InputSchema,
      strict: true,
    }));
    const fallback = this.usesRefusalFallback(model);
    const request: BetaMessageCreateParamsNonStreaming = {
      model,
      max_tokens: input.maxOutputTokens,
      messages: this.toClaudeMessages(input.input),
      // System estavel com breakpoint proprio: as instrucoes do chat e o
      // catalogo de ferramentas sao iguais entre perguntas e contas, entao o
      // prefixo tools+system e lido do cache a 5% do preco de entrada.
      system: input.instructions
        ? [
            {
              type: 'text',
              text: input.instructions,
              cache_control: { type: 'ephemeral' },
            },
          ]
        : undefined,
      // Sem ferramentas a API recusa `tool_choice`; com elas, a lista inteira
      // segue em todas as rodadas (mudar `tools` invalidaria o thinking).
      ...(tools.length > 0
        ? {
            tools,
            tool_choice:
              input.toolChoice === 'none'
                ? { type: 'none' as const }
                : { type: 'auto' as const },
            // O laco multi-rodada reaproveita o historico inteiro na rodada
            // seguinte; o breakpoint automatico cobre esse prefixo.
            cache_control: { type: 'ephemeral' as const },
          }
        : {}),
      thinking: {
        type: 'adaptive',
        block_binding: { prefix_mismatch_behavior: 'drop_block' },
      },
      output_config: {
        effort: claudeEffort(input.reasoningEffort, this.defaultEffort),
        ...(input.output
          ? {
              format: {
                type: 'json_schema' as const,
                schema: toClaudeJsonSchema(input.output.schema),
              },
            }
          : {}),
      },
      metadata: input.safetyIdentifier
        ? { user_id: input.safetyIdentifier }
        : undefined,
      betas: fallback
        ? [THINKING_BINDING_BETA, REFUSAL_FALLBACK_BETA]
        : [THINKING_BINDING_BETA],
      ...(fallback ? { fallbacks: 'default' as const } : {}),
    };

    let response: BetaMessage;
    let requestId: string | null;
    try {
      const result = await this.client.beta.messages
        .create(request, { signal: input.signal })
        .withResponse();
      response = result.data;
      requestId = result.request_id ?? null;
    } catch (error) {
      throw normalizeAnthropicError(error);
    }
    return this.fromClaudeResponse(response, requestId, input);
  }

  private usesRefusalFallback(model: string): boolean {
    return this.refusalFallback && MODELS_WITH_SERVER_FALLBACK.has(model);
  }

  private fromClaudeResponse(
    response: BetaMessage,
    requestId: string | null,
    input: AiProviderInvocation,
  ): AiProviderResponse {
    // Recusa e corte por limite chegam como HTTP 200. Antes eram lidos como
    // sucesso e a tela mostrava meia resposta (ou JSON truncado) como se fosse
    // a analise completa.
    if (response.stop_reason === 'refusal') {
      throw new AiProviderError('refused', this.id, false);
    }
    if (response.stop_reason === 'max_tokens') {
      throw new AiProviderError('truncated', this.id, false);
    }
    if (
      response.stop_reason !== 'end_turn' &&
      response.stop_reason !== 'tool_use' &&
      response.stop_reason !== 'stop_sequence'
    ) {
      throw new AiProviderError('invalid_response', this.id, false);
    }

    const allowedTools = new Set((input.tools ?? []).map((tool) => tool.name));
    const items: AiProviderInputItem[] = [];
    const toolCalls: AiToolCallItem[] = [];
    const text: string[] = [];
    for (const block of response.content) {
      if (block.type === 'text') {
        text.push(block.text);
        items.push({ type: 'message', role: 'assistant', content: block.text });
        continue;
      }
      if (block.type === 'tool_use') {
        if (!allowedTools.has(block.name) || !isRecord(block.input)) {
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
      if (REPLAYED_BLOCK_TYPES.has(block.type)) {
        items.push(this.continuation(block));
        continue;
      }
      throw new AiProviderError('invalid_response', this.id, false);
    }
    if (toolCalls.length > 0 && response.stop_reason !== 'tool_use') {
      throw new AiProviderError('invalid_response', this.id, false);
    }

    return {
      provider: this.id,
      model: String(response.model),
      responseId: response.id,
      requestId,
      text: text.join('').trim(),
      items,
      toolCalls,
      usage: claudeUsage(response.usage),
    };
  }

  private continuation(block: BetaContentBlock): AiOpaqueContinuationItem {
    return { type: 'opaque_continuation', provider: this.id, value: block };
  }

  private toClaudeMessages(
    input: readonly AiProviderInputItem[],
  ): BetaMessageParam[] {
    const messages: BetaMessageParam[] = [];
    const push = (role: 'user' | 'assistant', block: BetaContentBlockParam) => {
      const previous = messages.at(-1);
      if (previous?.role === role && Array.isArray(previous.content)) {
        previous.content.push(block);
        return;
      }
      messages.push({ role, content: [block] });
    };
    for (const item of input) {
      if (item.type === 'opaque_continuation') {
        if (item.provider !== this.id || !isReplayedBlock(item.value)) {
          throw new AiProviderError('invalid_response', this.id, false);
        }
        push('assistant', item.value);
        continue;
      }
      if (item.type === 'message') {
        // A API recusa bloco de texto vazio e conversa que comeca pelo
        // assistente; o historico recortado pode trazer qualquer um dos dois.
        if (!item.content.trim()) continue;
        if (item.role === 'assistant' && messages.length === 0) continue;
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
    if (messages.length === 0) {
      throw new AiProviderError('misconfigured', this.id, false);
    }
    return messages;
  }
}

/**
 * O esquema do porto segue o dialeto da OpenAI (`type: ['number', 'null']`).
 * A saida estruturada do Claude documenta `anyOf` para unioes, entao toda
 * uniao de tipos vira `anyOf` aqui — o mesmo contrato, na forma que o Claude
 * garante compilar.
 */
export function toClaudeJsonSchema(
  schema: AiJsonSchema,
): Record<string, unknown> {
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  const variants = types.map((type) => schemaVariant(schema, String(type)));
  const node: Record<string, unknown> =
    variants.length === 1 ? variants[0] : { anyOf: variants };
  if (schema.description) node.description = schema.description;
  return node;
}

function schemaVariant(
  schema: AiJsonSchema,
  type: string,
): Record<string, unknown> {
  const node: Record<string, unknown> = { type };
  if (type === 'object') {
    node.properties = Object.fromEntries(
      Object.entries(schema.properties ?? {}).map(([key, value]) => [
        key,
        toClaudeJsonSchema(value),
      ]),
    );
    node.required = [...(schema.required ?? [])];
    node.additionalProperties = false;
  }
  if (type === 'array' && schema.items) {
    node.items = toClaudeJsonSchema(schema.items);
  }
  if (schema.enum && type !== 'null') {
    const values = schema.enum.filter((value) => matchesType(value, type));
    if (values.length > 0) node.enum = values;
  }
  return node;
}

function matchesType(value: unknown, type: string): boolean {
  if (type === 'integer') return Number.isInteger(value);
  return typeof value === type;
}

function claudeEffort(
  requested: AiReasoningEffort | undefined,
  fallback: ClaudeEffort,
): ClaudeEffort {
  // O Claude nao tem "none": thinking e sempre ligado nos modelos atuais e o
  // esforco minimo e `low`.
  if (!requested) return fallback;
  return requested === 'none' ? 'low' : requested;
}

/**
 * Na Anthropic, `input_tokens` conta so a parte NAO cacheada; o porto conta a
 * entrada inteira e separa o que veio do cache e o que foi escrito nele. Com
 * fallback, `usage.iterations` traz cada tentativa e a soma e o que se paga.
 */
function claudeUsage(usage: BetaUsage): AiProviderUsage {
  const attempts =
    usage.iterations && usage.iterations.length > 0
      ? usage.iterations
      : [usage];
  let uncached = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let output = 0;
  for (const attempt of attempts) {
    uncached += count(attempt.input_tokens);
    cacheRead += count(attempt.cache_read_input_tokens);
    cacheWrite += count(attempt.cache_creation_input_tokens);
    output += count(attempt.output_tokens);
  }
  return {
    inputTokens: uncached + cacheRead + cacheWrite,
    cachedInputTokens: cacheRead,
    cacheWriteInputTokens: cacheWrite,
    outputTokens: output,
  };
}

function count(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

/**
 * Sem credito na Anthropic a resposta e 400 `invalid_request_error` dizendo
 * "credit balance is too low" (ou 402 `billing_error`). Lido como resposta
 * invalida, o dono veria "formato ilegivel" quando o conserto e por saldo.
 */
function isCreditExhausted(error: {
  status: unknown;
  error: unknown;
  message: string;
}) {
  if (error.status === 402) return true;
  const body: unknown = error.error;
  const detail =
    isRecord(body) && isRecord(body.error)
      ? body.error
      : isRecord(body)
        ? body
        : null;
  const type = detail?.type;
  const detailMessage =
    typeof detail?.message === 'string' ? detail.message : '';
  const message = `${detailMessage} ${error.message}`;
  return (
    type === 'billing_error' ||
    (error.status === 400 &&
      /credit balance|billing|purchase credits/i.test(message))
  );
}

function normalizeAnthropicError(error: unknown): AiProviderError {
  if (error instanceof AiProviderError) return error;
  const normalized = classifyAnthropicError(error);
  return new AiProviderError(
    normalized.code,
    'anthropic',
    normalized.retryable,
    normalized.status,
    { cause: error },
  );
}

function classifyAnthropicError(error: unknown): {
  code: AiProviderError['code'];
  retryable: boolean;
  status: number | null;
} {
  if (error instanceof Anthropic.RateLimitError) {
    return { code: 'rate_limited', retryable: true, status: error.status };
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return { code: 'timeout', retryable: true, status: null };
  }
  if (error instanceof Anthropic.APIError) {
    const rawStatus: unknown = error.status;
    const status = typeof rawStatus === 'number' ? rawStatus : null;
    if (isCreditExhausted(error)) {
      // Repetir nao adianta: o saldo so volta quando alguem compra credito.
      return { code: 'credit_exhausted', retryable: false, status };
    }
    if (status === 401 || status === 403 || status === 404) {
      // Chave invalida, sem permissao ou modelo indisponivel para a conta:
      // conserto e configuracao, nao nova tentativa.
      return { code: 'misconfigured', retryable: false, status };
    }
    return {
      code:
        status !== null && status >= 500
          ? 'upstream_failure'
          : 'invalid_response',
      retryable:
        status === 408 ||
        status === 409 ||
        status === 429 ||
        (status ?? 0) >= 500,
      status,
    };
  }
  return { code: 'upstream_failure', retryable: true, status: null };
}

function isReplayedBlock(value: unknown): value is BetaContentBlockParam {
  return (
    isRecord(value) &&
    typeof value.type === 'string' &&
    REPLAYED_BLOCK_TYPES.has(value.type)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
