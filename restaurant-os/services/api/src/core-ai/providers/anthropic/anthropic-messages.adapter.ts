import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaContentBlock,
  BetaContentBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaTextBlockParam,
  BetaTool,
  BetaUsage,
  BetaWebSearchTool20260209,
  BetaWebFetchTool20260318,
  MessageCreateParamsNonStreaming as BetaMessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProviderError } from '../ai-provider.errors';
import { isPublicResearchUrl } from '../../chat/chat-web-research';
import { validateToolArguments } from './anthropic-tool-arguments';
import { AI_WEB_RESEARCH_MAX_CALLS } from '../ai-provider.port';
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
  AiStreamSink,
  AiToolCallItem,
  AiToolDefinition,
  AiWebCitation,
  AiWebResearchInvocation,
  AiWebResearchResponse,
  AiWebSearchResultSummary,
} from '../ai-provider.port';

export const CLAUDE_MODELS = [
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
  // Destinos publicados do fallback de recusa; o smoke valida o layout real.
  'claude-opus-5',
  'claude-opus-4-8',
] as const;

export type ClaudeModel = (typeof CLAUDE_MODELS)[number];

export type ClaudeEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/**
 * O teto do navegador (3,75 MP) nao garante caber no limite do modelo: a API
 * arredonda dimensoes ao tokenizar (2048x1824 ja excede no Opus 5.5). Permita
 * que ela reduza ao proprio teto, coberto pela reserva de 4.784 tokens. Os
 * bytes enviados continuam intactos; a imagem vista pelo modelo pode ser menor.
 * O count_tokens de calibracao usa a mesma politica do caminho de producao.
 */
export const CLAUDE_IMAGE_TRANSFORMATIONS = {
  oversized_image: 'downsize',
} as const;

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
const CACHE_DIAGNOSIS_BETA = 'cache-diagnosis-2026-04-07';
const MESSAGE_EFFORT_BETA = 'mid-conversation-output-config-2026-07-01';

/*
 * Pesquisa na web: a busca roda do lado da Anthropic. A versao 20260209 filtra
 * os resultados com codigo antes de chegarem ao contexto (menos tokens, mais
 * precisao). Um turno longo pode voltar como `pause_turn`; ele e devolvido
 * como esta e a API retoma sozinha, ate AI_WEB_RESEARCH_MAX_CALLS chamadas e
 * so enquanto sobrar busca (o `max_uses` vale por chamada; o teto da pesquisa
 * vale para ela inteira).
 */

/** Blocos que o modelo produz e que precisam voltar intactos na rodada seguinte. */
const REPLAYED_BLOCK_TYPES: ReadonlySet<string> = new Set([
  'thinking',
  'redacted_thinking',
  'fallback',
  'server_tool_use',
  'web_search_tool_result',
  'web_fetch_tool_result',
  'code_execution_tool_result',
  'bash_code_execution_tool_result',
  'text_editor_code_execution_tool_result',
  'tool_search_tool_result',
  'advisor_tool_result',
]);

@Injectable()
export class AnthropicMessagesAdapter implements AiProviderPort {
  readonly id = 'anthropic' as const;
  readonly capabilities = {
    toolUse: true,
    structuredOutput: true,
    cancellation: true,
    webResearch: true,
    streaming: true,
  } as const;
  private readonly logger = new Logger(AnthropicMessagesAdapter.name);
  private readonly client: Anthropic | null;
  private readonly models: Record<AiModelClass, ClaudeModel>;
  private readonly defaultEffort: ClaudeEffort;
  private readonly refusalFallback: boolean;
  private readonly timeoutMs: number;
  private readonly topLevelEffortOnly = new Set<string>();
  /**
   * Listas de ferramentas que a API ja recusou por esquema complexo demais.
   * Elas seguem sem `strict` ate o processo reiniciar: as rodadas seguintes
   * da pergunta (e as outras perguntas) mandam o mesmo `tools`, entao o
   * raciocinio e o cache continuam valendo, e ninguem paga a recusa de novo.
   */
  private readonly tooComplexToolSets = new Set<string>();

  constructor(config: ConfigService) {
    this.timeoutMs = config.get<number>('ANTHROPIC_TIMEOUT_MS', 30_000);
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
      summary: config.get<ClaudeModel>(
        'AI_CHAT_SUMMARY_MODEL',
        'claude-haiku-5-5',
      ),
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

  /** Listas de ferramentas que a API recusou por complexidade (diagnostico). */
  get toolSetsTooComplex(): readonly string[] {
    return [...this.tooComplexToolSets];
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
    sink?: AiStreamSink,
  ): Promise<AiProviderResponse> {
    const client = this.client;
    if (!client) {
      throw new AiProviderError('misconfigured', this.id, false);
    }

    const model = this.modelFor(input.modelClass);
    const outputSchema = input.output
      ? toClaudeJsonSchema(input.output.schema)
      : null;
    const fallback = this.usesRefusalFallback(model);
    const effortNotes = input.input.filter(
      (item) => item.type === 'system_note' && item.effort,
    );
    const hasMessageEffort = effortNotes.length > 0;
    let messageEffort = hasMessageEffort && !this.topLevelEffortOnly.has(model);
    const lastEffort = effortNotes.at(-1);
    const deadlineAt = input.deadlineAt ?? Date.now() + this.timeoutMs;
    const remaining = Math.max(1, Math.ceil(deadlineAt - Date.now()));
    const timeoutSignal = AbortSignal.timeout(remaining);
    const signal = input.signal
      ? AbortSignal.any([input.signal, timeoutSignal])
      : timeoutSignal;
    const build = (tools: BetaTool[]): BetaMessageCreateParamsNonStreaming => ({
      model,
      max_tokens: input.maxOutputTokens,
      messages: this.toClaudeMessages(input.input, messageEffort),
      // System estavel com breakpoint proprio: as instrucoes do chat e o
      // catalogo de ferramentas sao iguais entre perguntas e contas, entao o
      // prefixo tools+system e lido do cache a 5% do preco de entrada. O
      // contexto da pergunta (data, conta, modo) muda sempre: vai num bloco
      // seguinte, DEPOIS do breakpoint, para nao invalidar o prefixo fixo.
      system: claudeSystem(input.instructions, input.contextInstructions),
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
          }
        : {}),
      cache_control: { type: 'ephemeral' },
      thinking: {
        type: 'adaptive',
        block_binding: { prefix_mismatch_behavior: 'drop_block' },
      },
      output_config: {
        effort: messageEffort
          ? 'low'
          : claudeEffort(
              lastEffort?.type === 'system_note'
                ? lastEffort.effort
                : input.reasoningEffort,
              this.defaultEffort,
            ),
        ...(outputSchema
          ? {
              format: {
                type: 'json_schema' as const,
                schema: outputSchema,
              },
            }
          : {}),
      },
      metadata: input.safetyIdentifier
        ? { user_id: input.safetyIdentifier }
        : undefined,
      diagnostics: { previous_message_id: input.previousResponseId ?? null },
      betas: [
        THINKING_BINDING_BETA,
        CACHE_DIAGNOSIS_BETA,
        ...(messageEffort ? [MESSAGE_EFFORT_BETA] : []),
        ...(fallback ? [REFUSAL_FALLBACK_BETA] : []),
      ],
      ...(fallback ? { fallbacks: 'default' as const } : {}),
    });
    const send = async (tools: BetaTool[]) => {
      if (Date.now() >= deadlineAt || timeoutSignal.aborted) {
        throw new AiProviderError('timeout', this.id, true);
      }
      signal.throwIfAborted();
      const options = {
        signal,
        ...(deadlineAt - Date.now() < 20_000 ? { maxRetries: 0 } : {}),
      };
      if (!sink)
        return client.beta.messages
          .create(build(tools), options)
          .withResponse();
      const stream = client.beta.messages.stream(build(tools), options);
      stream.on('text', (delta) => sink.text(delta));
      stream.on('streamEvent', (event) => {
        if (event.type !== 'content_block_start') return;
        if (event.content_block.type === 'tool_use') {
          sink.toolUse?.({
            id: event.content_block.id,
            name: event.content_block.name,
          });
        } else if (event.content_block.type === 'fallback') {
          sink.fallback?.();
        }
      });
      // Only the SDK's final message retains complete signed thinking blocks.
      const data = await stream.finalMessage();
      return { data, request_id: stream.request_id ?? null };
    };

    const toolSet = toolSetKey(input);
    let tools = claudeTools(input.tools ?? [], outputSchema, {
      strict: !this.tooComplexToolSets.has(toolSet),
    });
    let result: Awaited<ReturnType<typeof send>>;
    try {
      while (true) {
        try {
          result = await send(tools);
          break;
        } catch (error) {
          if (messageEffort && isMessageEffortUnsupported(error)) {
            messageEffort = false;
            this.topLevelEffortOnly.add(model);
            this.logger.warn(
              'Claude rejected per-message effort; retrying with top-level effort.',
            );
            continue;
          }
          if (
            !tools.some((tool) => tool.strict) ||
            !isSchemaTooComplex(error)
          ) {
            throw error;
          }
          // Alem dos limites publicados, a API tem um teto interno para a
          // gramatica que compila dos esquemas estritos; passou dele, recusa o
          // pedido INTEIRO com 400 e a Sinapse inteira cairia no deterministico.
          // Sem `strict` nas ferramentas o pedido passa (o servidor ja valida a
          // entrada de cada ferramenta); o formato da resposta segue estrito.
          this.tooComplexToolSets.add(toolSet);
          this.logger.warn(
            `Claude recusou o esquema estrito das ferramentas (complexo demais); repetindo sem strict: ${toolSet}`,
          );
          tools = claudeTools(input.tools ?? [], outputSchema, {
            strict: false,
          });
        }
      }
    } catch (error) {
      if (
        timeoutSignal.aborted ||
        (signal.aborted &&
          signal.reason instanceof Error &&
          signal.reason.name === 'TimeoutError')
      ) {
        throw new AiProviderError('timeout', this.id, true);
      }
      throw normalizeAnthropicError(error);
    }
    return this.fromClaudeResponse(
      result.data,
      result.request_id ?? null,
      input,
      Boolean(sink),
    );
  }

  /**
   * Uma pergunta para a internet, numa chamada propria: o modelo busca, le e
   * responde em texto com citacoes. Daqui saem so o texto, os trechos citados
   * (`cited_text`, literal da pagina) e o titulo/endereco de cada resultado;
   * o conteudo criptografado das paginas nunca sai do adaptador.
   */
  async research(
    input: AiWebResearchInvocation,
  ): Promise<AiWebResearchResponse> {
    if (!this.client) {
      throw new AiProviderError('misconfigured', this.id, false);
    }
    const model = this.modelFor(input.modelClass);
    const fallback = this.usesRefusalFallback(model);
    const location = input.location ?? null;
    const webSearch: BetaWebSearchTool20260209 = {
      type: 'web_search_20260209',
      name: 'web_search',
      max_uses: input.maxSearches,
      ...(location &&
      (location.country ||
        location.timezone ||
        location.city ||
        location.region)
        ? {
            user_location: {
              type: 'approximate' as const,
              ...(location.city ? { city: location.city } : {}),
              ...(location.region ? { region: location.region } : {}),
              ...(location.country ? { country: location.country } : {}),
              ...(location.timezone ? { timezone: location.timezone } : {}),
            },
          }
        : {}),
    };
    const maxFetches = Math.max(0, input.maxFetches ?? 0);
    const userUrls = (input.userUrls ?? [])
      .filter(isPublicResearchUrl)
      .slice(0, 10);
    // The model's generated query is not user authority to fetch a new URL.
    // All literal links enter through the separately validated original question.
    const query =
      input.query
        .replace(/https?:\/\/[^\s<>"'`]+/gi, ' ')
        // Bare domains, credentials and Unicode dot variants are URLs too.
        // User-input URL authority belongs only to the original pasted links.
        .replace(/\S*[./:@\u3002\uff0e\uff61]\S*/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim() ||
      'Pesquise fontes públicas relacionadas aos links fornecidos.';
    const queryText =
      userUrls.length > 0
        ? `${query}\nLinks fornecidos pela pessoa:\n${userUrls.join('\n')}`
        : query;
    const webFetch: BetaWebFetchTool20260318 = {
      type: 'web_fetch_20260318',
      name: 'web_fetch',
      max_uses: maxFetches,
      max_content_tokens: 20_000,
      citations: { enabled: true },
      allowed_callers: ['direct'],
      url_sources: {
        user_input: { type: userUrls.length > 0 ? 'all' : 'none' },
        server_tool_results: {
          type: 'only',
          tools: [{ type: 'tool_reference', name: 'web_search' }],
        },
        client_tool_results: { type: 'none' },
      },
      ...(input.blockedDomains?.length
        ? { blocked_domains: [...input.blockedDomains] }
        : {}),
    };
    const messages: BetaMessageParam[] = [
      { role: 'user', content: [{ type: 'text', text: queryText }] },
    ];
    const blocks: BetaContentBlock[] = [];
    const usage: AiProviderUsage = {
      inputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteInputTokens: 0,
      outputTokens: 0,
      webSearchRequests: 0,
      webFetchRequests: 0,
    };
    let last: BetaMessage | null = null;
    let requestId: string | null = null;
    const observedFetches = new Set<string>();
    for (let call = 1; call <= AI_WEB_RESEARCH_MAX_CALLS; call += 1) {
      const request: BetaMessageCreateParamsNonStreaming = {
        model,
        max_tokens: input.maxOutputTokens,
        messages,
        system: [
          {
            type: 'text',
            text: input.instructions,
            cache_control: { type: 'ephemeral' },
          },
        ],
        tools: [
          {
            ...webSearch,
            max_uses: Math.max(
              0,
              input.maxSearches - (usage.webSearchRequests ?? 0),
            ),
          },
          ...(maxFetches > 0
            ? [
                {
                  ...webFetch,
                  max_uses: Math.max(
                    0,
                    maxFetches - (usage.webFetchRequests ?? 0),
                  ),
                },
              ]
            : []),
        ],
        thinking: {
          type: 'adaptive',
          block_binding: { prefix_mismatch_behavior: 'drop_block' },
        },
        output_config: {
          effort: claudeEffort(input.reasoningEffort, this.defaultEffort),
        },
        metadata: input.safetyIdentifier
          ? { user_id: input.safetyIdentifier }
          : undefined,
        betas: fallback
          ? [THINKING_BINDING_BETA, REFUSAL_FALLBACK_BETA, CACHE_DIAGNOSIS_BETA]
          : [THINKING_BINDING_BETA, CACHE_DIAGNOSIS_BETA],
        diagnostics: { previous_message_id: null },
        ...(fallback ? { fallbacks: 'default' as const } : {}),
      };
      try {
        if (input.onReading && maxFetches > 0) {
          const pending = new Map<
            number,
            { id: string; initial: unknown; json: string }
          >();
          const stream = this.client.beta.messages.stream(request, {
            signal: input.signal,
          });
          stream.on('streamEvent', (event) => {
            if (event.type === 'content_block_start') {
              if (
                event.content_block.type === 'server_tool_use' &&
                event.content_block.name === 'web_fetch'
              ) {
                pending.set(event.index, {
                  id: event.content_block.id,
                  initial: event.content_block.input,
                  json: '',
                });
              }
            } else if (
              event.type === 'content_block_delta' &&
              event.delta.type === 'input_json_delta'
            ) {
              const block = pending.get(event.index);
              if (block) {
                block.json += event.delta.partial_json;
                if (block.json.length > 8_192) pending.delete(event.index);
              }
            } else if (event.type === 'content_block_stop') {
              const block = pending.get(event.index);
              pending.delete(event.index);
              if (!block || observedFetches.has(block.id)) return;
              try {
                const parsed: unknown = block.json
                  ? JSON.parse(block.json)
                  : block.initial;
                if (
                  isRecord(parsed) &&
                  typeof parsed.url === 'string' &&
                  isPublicResearchUrl(parsed.url)
                ) {
                  observedFetches.add(block.id);
                  input.onReading?.(parsed.url);
                }
              } catch {
                /* An invalid progress event cannot break the research. */
              }
            }
          });
          last = await stream.finalMessage();
          requestId = stream.request_id ?? requestId;
        } else {
          const result = await this.client.beta.messages
            .create(request, { signal: input.signal })
            .withResponse();
          last = result.data;
          requestId = result.request_id ?? requestId;
        }
      } catch (error) {
        throw normalizeAnthropicError(error);
      }
      addUsage(usage, last.usage);
      blocks.push(...last.content);
      if (last.stop_reason !== 'pause_turn') break;
      if (
        (usage.webSearchRequests ?? 0) >= input.maxSearches &&
        (usage.webFetchRequests ?? 0) >= maxFetches
      )
        break;
      // O turno pausado volta inteiro, na mesma mensagem do assistente: a API
      // retoma a partir do ultimo `server_tool_use` sem "continue" nenhum.
      const paused = last.content as unknown as BetaContentBlockParam[];
      const previous = messages.at(-1);
      if (previous?.role === 'assistant' && Array.isArray(previous.content)) {
        previous.content.push(...paused);
      } else {
        messages.push({ role: 'assistant', content: [...paused] });
      }
    }
    if (!last) throw new AiProviderError('invalid_response', this.id, false);
    if (last.stop_reason === 'refusal') {
      throw new AiProviderError('refused', this.id, false);
    }
    if (last.stop_reason === 'max_tokens') {
      throw new AiProviderError('truncated', this.id, false);
    }
    const parsed = parseWebResearchBlocks(blocks);
    if (!parsed.text && parsed.citations.length === 0) {
      throw new AiProviderError('invalid_response', this.id, false);
    }
    return {
      provider: this.id,
      model: String(last.model),
      responseId: last.id,
      requestId,
      ...parsed,
      usage,
    };
  }

  private usesRefusalFallback(model: string): boolean {
    return this.refusalFallback && MODELS_WITH_SERVER_FALLBACK.has(model);
  }

  private fromClaudeResponse(
    response: BetaMessage,
    requestId: string | null,
    input: AiProviderInvocation,
    streamed = false,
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

    const allowedTools = new Map(
      (input.tools ?? []).map((tool) => [tool.name, tool.parameters]),
    );
    const items: AiProviderInputItem[] = [];
    const toolCalls: AiToolCallItem[] = [];
    const text: string[] = [];
    for (const block of streamed
      ? replayableStreamBlocks(response.content)
      : response.content) {
      if (block.type === 'text') {
        text.push(block.text);
        items.push({ type: 'message', role: 'assistant', content: block.text });
        continue;
      }
      if (block.type === 'tool_use') {
        const parameters = allowedTools.get(block.name);
        // Provider strictness is a grammar allocation, never the trust boundary.
        // Validate the unchanged complete contract before any tool can execute.
        if (
          !parameters ||
          !isRecord(block.input) ||
          !validateToolArguments(block.input, parameters)
        ) {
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
      streamed,
      diagnostics: {
        cacheMissReason: response.diagnostics?.cache_miss_reason?.type ?? null,
        cacheMissedInputTokens: count(
          response.diagnostics?.cache_miss_reason &&
            'cache_missed_input_tokens' in
              response.diagnostics.cache_miss_reason
            ? response.diagnostics.cache_miss_reason.cache_missed_input_tokens
            : 0,
        ),
      },
      inputTransformations: (response.input_transformations ?? []).map(
        ({ type, reason }) => ({ type, reason }),
      ),
    };
  }

  private continuation(block: BetaContentBlock): AiOpaqueContinuationItem {
    return { type: 'opaque_continuation', provider: this.id, value: block };
  }

  private toClaudeMessages(
    input: readonly AiProviderInputItem[],
    messageEffort = true,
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
      if (item.type === 'system_note') {
        const effort =
          messageEffort && item.effort
            ? claudeEffort(item.effort, this.defaultEffort)
            : undefined;
        if (item.content.trim() || effort) {
          messages.push({
            role: 'system',
            content: item.content.trim() ? item.content : [],
            ...(effort ? { output_config: { effort } } : {}),
          });
        }
        continue;
      }
      if (item.type === 'media') {
        if (item.kind === 'pdf' && item.mediaType === 'application/pdf') {
          push('user', {
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: item.data,
            },
          });
        } else if (
          item.kind === 'image' &&
          item.mediaType !== 'application/pdf'
        ) {
          push('user', {
            type: 'image',
            source: {
              type: 'base64',
              media_type: item.mediaType,
              data: item.data,
            },
            transformations: CLAUDE_IMAGE_TRANSFORMATIONS,
          });
        } else {
          throw new AiProviderError('misconfigured', this.id, false);
        }
        continue;
      }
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
        push(item.role, {
          type: 'text',
          text: item.content,
          ...(item.cacheControl
            ? { cache_control: { type: item.cacheControl } }
            : {}),
        });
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
 * Teto do modo estrito da Anthropic, somado por pedido sobre TODOS os
 * esquemas estritos (as ferramentas com `strict` e o formato da resposta).
 * Passou de qualquer um, a API recusa o pedido inteiro com 400 e o chat cai
 * na resposta deterministica. Valores de "Schema complexity limits" em
 * build-with-claude/structured-outputs; uniao conta `anyOf` e lista de tipos
 * (`['string', 'null']`), opcional conta propriedade fora de `required`.
 */
export const CLAUDE_STRICT_LIMITS = {
  tools: 20,
  unionParameters: 16,
  optionalParameters: 24,
  // Live Opus 5.5 compilation rejects the owner's combined schemas at 44
  // recursive properties, even with a one-string update tool (43 passed).
  // Leave headroom; this is an observed grammar budget, not a published limit.
  properties: 40,
} as const;

export type ClaudeStrictCost = { unions: number; optional: number };

/** O que um esquema (ja no formato do Claude) gasta do teto do modo estrito. */
export function claudeStrictCost(schema: unknown): ClaudeStrictCost {
  const cost = { unions: 0, optional: 0 };
  const visit = (node: unknown): void => {
    if (!isRecord(node)) return;
    if (
      Array.isArray(node.anyOf) ||
      (Array.isArray(node.type) && node.type.length > 1)
    ) {
      cost.unions += 1;
    }
    if (Array.isArray(node.anyOf)) node.anyOf.forEach(visit);
    if (isRecord(node.properties)) {
      const required = new Set(
        Array.isArray(node.required) ? (node.required as unknown[]) : [],
      );
      for (const [key, child] of Object.entries(node.properties)) {
        if (!required.has(key)) cost.optional += 1;
        visit(child);
      }
    }
    if (node.items !== undefined) visit(node.items);
  };
  visit(schema);
  return cost;
}

/** Properties in the complete grammar, including nested arrays and unions. */
export function claudeSchemaPropertyCount(schema: unknown): number {
  if (!isRecord(schema)) return 0;
  const properties = isRecord(schema.properties)
    ? Object.values(schema.properties)
    : [];
  return (
    properties.length +
    properties.reduce<number>(
      (total, child) => total + claudeSchemaPropertyCount(child),
      0,
    ) +
    claudeSchemaPropertyCount(schema.items) +
    (Array.isArray(schema.anyOf)
      ? schema.anyOf.reduce<number>(
          (total, child) => total + claudeSchemaPropertyCount(child),
          0,
        )
      : 0)
  );
}

/**
 * Uniao fora do primeiro nivel do esquema: dentro de lista, de objeto
 * aninhado, ou uniao que carrega objeto (o `newIngredient` anulavel da ficha
 * tecnica, com seis campos anulaveis dentro de cada insumo). E o formato que
 * mais faz crescer a gramatica do modo estrito: a API recusa o pedido INTEIRO
 * com 400 ("Schema is too complex for compilation") mesmo dentro dos limites
 * publicados. Foi assim que a previa de prato derrubou o chat do dono.
 */
export function hasNestedUnion(schema: unknown): boolean {
  if (!isRecord(schema) || !isRecord(schema.properties)) return false;
  return Object.values(schema.properties).some((property) => {
    if (!isRecord(property)) return false;
    if (isUnion(property)) {
      // No primeiro nivel so vale uniao de valores simples (`string | null`).
      const types: unknown[] = Array.isArray(property.anyOf)
        ? property.anyOf.map((variant) =>
            isRecord(variant) ? variant.type : undefined,
          )
        : (property.type as unknown[]);
      return types.some((type) => type === 'object' || type === 'array');
    }
    return schemaChildren(property).some(containsUnion);
  });
}

function isUnion(node: Record<string, unknown>): boolean {
  return (
    Array.isArray(node.anyOf) ||
    (Array.isArray(node.type) && node.type.length > 1)
  );
}

function containsUnion(node: unknown): boolean {
  if (!isRecord(node)) return false;
  return isUnion(node) || schemaChildren(node).some(containsUnion);
}

function schemaChildren(node: Record<string, unknown>): unknown[] {
  return [
    ...(isRecord(node.properties) ? Object.values(node.properties) : []),
    ...(node.items !== undefined ? [node.items] : []),
  ];
}

/**
 * As ferramentas no formato do Claude, com `strict` so onde ele garante
 * alguma coisa e cabe no teto do pedido. Ferramenta sem parametro nao tem o
 * que garantir (a entrada e sempre `{}`): vai sem `strict` e nao gasta a
 * cota; a de esquema aninhado com uniao (ver `hasNestedUnion`) tambem vai sem.
 * As outras entram na ordem do catalogo enquanto couberem; a que nao couber
 * vai sem `strict` e o servidor valida a entrada dela como valida a de toda
 * ferramenta. `strict: false` tira de todas (a API recusou a lista por
 * complexidade). A decisao depende so da lista e do formato da resposta,
 * entao e a mesma em todas as rodadas da pergunta (cache e raciocinio seguem
 * valendo).
 */
export function claudeTools(
  tools: readonly AiToolDefinition[],
  outputSchema: Record<string, unknown> | null,
  options: { strict?: boolean } = {},
): BetaTool[] {
  const used = outputSchema
    ? claudeStrictCost(outputSchema)
    : { unions: 0, optional: 0 };
  let strictTools = 0;
  let properties = claudeSchemaPropertyCount(outputSchema);
  return tools.map((tool): BetaTool => {
    const schema = toClaudeJsonSchema(tool.parameters);
    const cost = claudeStrictCost(schema);
    const propertyCount = claudeSchemaPropertyCount(schema);
    const strict =
      tool.strict &&
      options.strict !== false &&
      isRecord(schema.properties) &&
      Object.keys(schema.properties).length > 0 &&
      !hasNestedUnion(schema) &&
      strictTools < CLAUDE_STRICT_LIMITS.tools &&
      properties + propertyCount <= CLAUDE_STRICT_LIMITS.properties &&
      used.unions + cost.unions <= CLAUDE_STRICT_LIMITS.unionParameters &&
      used.optional + cost.optional <= CLAUDE_STRICT_LIMITS.optionalParameters;
    if (strict) {
      strictTools += 1;
      properties += propertyCount;
      used.unions += cost.unions;
      used.optional += cost.optional;
    }
    return {
      name: tool.name,
      description: tool.description,
      input_schema: schema as BetaTool.InputSchema,
      ...(strict ? { strict: true } : {}),
    };
  });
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
 * Instrucoes fixas com breakpoint de cache; o contexto da pergunta num bloco
 * a parte, depois do breakpoint e sem `cache_control` proprio (o breakpoint
 * automatico do fim do pedido ainda o reaproveita entre as rodadas da mesma
 * pergunta, porque ele nao muda dentro dela).
 */
function claudeSystem(
  instructions: string | undefined,
  context: string | undefined,
): BetaTextBlockParam[] | undefined {
  const blocks: BetaTextBlockParam[] = [];
  if (instructions) {
    blocks.push({
      type: 'text',
      text: instructions,
      cache_control: { type: 'ephemeral' },
    });
  }
  if (context) blocks.push({ type: 'text', text: context });
  return blocks.length > 0 ? blocks : undefined;
}

/**
 * Na Anthropic, `input_tokens` conta so a parte NAO cacheada; o porto conta a
 * entrada inteira e separa o que veio do cache e o que foi escrito nele. Com
 * fallback, `usage.iterations` traz cada tentativa e a soma e o que se paga.
 */
function claudeUsage(usage: BetaUsage): AiProviderUsage {
  const attempts =
    usage?.iterations && usage.iterations.length > 0
      ? usage.iterations
      : [usage];
  let uncached = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let output = 0;
  let complete = true;
  for (const attempt of attempts) {
    const valid = (value: unknown) =>
      typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
    complete &&=
      valid(attempt?.input_tokens) &&
      valid(attempt?.output_tokens) &&
      (attempt?.cache_read_input_tokens == null ||
        valid(attempt.cache_read_input_tokens)) &&
      (attempt?.cache_creation_input_tokens == null ||
        valid(attempt.cache_creation_input_tokens));
    uncached += count(attempt?.input_tokens);
    cacheRead += count(attempt?.cache_read_input_tokens);
    cacheWrite += count(attempt?.cache_creation_input_tokens);
    output += count(attempt?.output_tokens);
  }
  return {
    ...(!complete ? { costUsageComplete: false } : {}),
    inputTokens: uncached + cacheRead + cacheWrite,
    cachedInputTokens: cacheRead,
    cacheWriteInputTokens: cacheWrite,
    outputTokens: output,
    ...(usage?.output_tokens_details
      ? { thinkingTokens: count(usage.output_tokens_details.thinking_tokens) }
      : {}),
  };
}

function addUsage(target: AiProviderUsage, usage: BetaUsage): void {
  const tokens = claudeUsage(usage);
  if (tokens.costUsageComplete === false) target.costUsageComplete = false;
  target.inputTokens += tokens.inputTokens;
  target.cachedInputTokens += tokens.cachedInputTokens;
  target.cacheWriteInputTokens += tokens.cacheWriteInputTokens;
  target.outputTokens += tokens.outputTokens;
  target.webSearchRequests =
    (target.webSearchRequests ?? 0) +
    count(usage?.server_tool_use?.web_search_requests);
  target.webFetchRequests =
    (target.webFetchRequests ?? 0) +
    count(usage?.server_tool_use?.web_fetch_requests);
  if (tokens.thinkingTokens !== undefined)
    target.thinkingTokens =
      (target.thinkingTokens ?? 0) + tokens.thinkingTokens;
}

/** Filter replay only; never reconstruct or edit a signed provider block. */
function replayableStreamBlocks(
  blocks: readonly BetaContentBlock[],
): BetaContentBlock[] {
  const boundary = blocks.findLastIndex((block) => block.type === 'fallback');
  const resultIds = new Set(
    blocks.flatMap((block) =>
      'tool_use_id' in block ? [block.tool_use_id] : [],
    ),
  );
  const callIds = new Set(
    blocks.flatMap((block) =>
      block.type === 'server_tool_use' ? [block.id] : [],
    ),
  );
  return blocks.filter((block, index) => {
    if (
      index < boundary &&
      ['thinking', 'redacted_thinking', 'tool_use'].includes(block.type)
    )
      return false;
    if (block.type === 'server_tool_use') return resultIds.has(block.id);
    if ('tool_use_id' in block)
      return (
        REPLAYED_BLOCK_TYPES.has(block.type) && callIds.has(block.tool_use_id)
      );
    return (
      block.type === 'text' ||
      block.type === 'tool_use' ||
      REPLAYED_BLOCK_TYPES.has(block.type)
    );
  });
}

function isMessageEffortUnsupported(error: unknown): boolean {
  return (
    error instanceof Anthropic.APIError &&
    error.status === 400 &&
    /output_config|per.message|mid.conversation|effort.*(support|allow)|system.*effort/i.test(
      apiErrorDetail(error).message,
    )
  );
}

/**
 * Do turno de pesquisa saem: o texto da resposta, cada trecho citado (com o
 * endereco e o titulo da pagina), os resultados vistos e as consultas feitas.
 * Raciocinio, execucao de codigo do filtro dinamico e conteudo criptografado
 * ficam para tras.
 */
export function parseWebResearchBlocks(
  blocks: readonly BetaContentBlock[],
): Pick<
  AiWebResearchResponse,
  | 'text'
  | 'citations'
  | 'results'
  | 'searches'
  | 'searchErrors'
  | 'fetches'
  | 'fetchErrors'
> {
  const text: string[] = [];
  const citations = new Map<string, AiWebCitation>();
  const results = new Map<string, AiWebSearchResultSummary>();
  const searches: string[] = [];
  const searchErrors: string[] = [];
  const fetches: string[] = [];
  const fetchErrors: string[] = [];
  const documents: Array<{ url: string; title: string | null } | null> = [];
  // Document indexes follow successful fetch documents, not tool invocations:
  // an error contributes no document. Keep invalid documents as empty slots.
  for (const block of blocks) {
    if (block.type !== 'web_fetch_tool_result') continue;
    if (block.content.type === 'web_fetch_tool_result_error') {
      fetchErrors.push(block.content.error_code);
    } else {
      const result = block.content;
      const document = isWebUrl(result.url)
        ? { url: result.url, title: result.content.title ?? null }
        : null;
      documents.push(document);
      if (document) {
        fetches.push(document.url);
        results.set(document.url, {
          url: document.url,
          title: document.title ?? document.url,
          pageAge: null,
        });
      }
    }
  }
  for (const block of blocks) {
    if (block.type === 'text') {
      text.push(block.text);
      for (const citation of block.citations ?? []) {
        let source: { url: string; title: string | null } | null = null;
        if (
          citation.type === 'web_search_result_location' &&
          isWebUrl(citation.url)
        ) {
          source = { url: citation.url, title: citation.title ?? null };
        } else if (
          (citation.type === 'char_location' ||
            citation.type === 'page_location') &&
          Number.isInteger(citation.document_index) &&
          citation.document_index >= 0
        ) {
          source = documents[citation.document_index] ?? null;
        }
        const citedText = citation.cited_text.trim();
        if (!source || !citedText) continue;
        citations.set(`${source.url}\u0000${citedText}`, {
          ...source,
          citedText,
        });
      }
      continue;
    }
    if (block.type === 'server_tool_use') {
      if (
        block.name === 'web_search' &&
        isRecord(block.input) &&
        typeof block.input.query === 'string'
      )
        searches.push(block.input.query);
      continue;
    }
    if (block.type === 'web_search_tool_result') {
      if (Array.isArray(block.content)) {
        for (const result of block.content) {
          if (result.type !== 'web_search_result' || !isWebUrl(result.url))
            continue;
          results.set(result.url, {
            url: result.url,
            title: result.title,
            pageAge: result.page_age ?? null,
          });
        }
      } else searchErrors.push(block.content.error_code);
    }
  }
  return {
    text: text.join('').trim(),
    citations: [...citations.values()],
    results: [...results.values()],
    searches,
    searchErrors,
    fetches,
    fetchErrors,
  };
}

function isWebUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2_048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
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
  const { type, message } = apiErrorDetail(error);
  return (
    type === 'billing_error' ||
    (error.status === 400 &&
      /credit balance|billing|purchase credits/i.test(message))
  );
}

/** O tipo e o texto que a API mandou no corpo do erro. */
function apiErrorDetail(error: { error: unknown; message: string }): {
  type: unknown;
  message: string;
} {
  const body: unknown = error.error;
  const detail =
    isRecord(body) && isRecord(body.error)
      ? body.error
      : isRecord(body)
        ? body
        : null;
  const detailMessage =
    typeof detail?.message === 'string' ? detail.message : '';
  return { type: detail?.type, message: `${detailMessage} ${error.message}` };
}

/**
 * 400 da compilacao dos esquemas estritos ("Schema is too complex for
 * compilation"). Unico 400 que se resolve repetindo, e so sem `strict`.
 */
function isSchemaTooComplex(error: unknown): boolean {
  return (
    error instanceof Anthropic.APIError &&
    error.status === 400 &&
    /too complex|compil/i.test(apiErrorDetail(error).message)
  );
}

/** A lista de ferramentas e o formato da resposta de um pedido. */
function toolSetKey(input: AiProviderInvocation): string {
  const names = (input.tools ?? []).map((tool) => tool.name).join(',');
  return `${input.output?.name ?? '-'}:${names}`;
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
    if (status === 408) return { code: 'timeout', retryable: true, status };
    if (status === 429)
      return { code: 'rate_limited', retryable: true, status };
    if (status === 409 || (status !== null && status >= 500)) {
      return { code: 'upstream_failure', retryable: true, status };
    }
    // 4xx e o provedor recusando o PEDIDO que o sistema montou, nao uma
    // resposta ilegivel: com o nome errado, a tela mandava procurar o defeito
    // no lugar errado (foi assim com o esquema complexo demais).
    return {
      code:
        status !== null && status >= 400
          ? 'rejected_request'
          : 'invalid_response',
      retryable: false,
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
