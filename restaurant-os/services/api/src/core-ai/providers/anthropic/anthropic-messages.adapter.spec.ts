import Anthropic from '@anthropic-ai/sdk';
import { chatDocumentData } from '../../chat/chat-evidence-policy';
import { Logger } from '@nestjs/common';
import { CHAT_STRUCTURED_OUTPUT } from '../../chat/chat-claims';
import {
  AI_CHAT_TOOL_CATALOG,
  aiChatToolsForQuestion,
} from '../../tools/ai-tool.registry';
import {
  AI_WEB_RESEARCH_MAX_CALLS,
  type AiJsonSchema,
  type AiProviderInputItem,
  type AiProviderInvocation,
} from '../ai-provider.port';
import {
  AnthropicMessagesAdapter,
  claudeStrictCost,
  claudeSchemaPropertyCount,
  claudeTools,
  hasNestedUnion,
  toClaudeJsonSchema,
} from './anthropic-messages.adapter';

const getStatusTool = {
  name: 'get_sales',
  description: 'Vendas por produto.',
  strict: true as const,
  parameters: {
    type: 'object',
    properties: {
      days: { type: ['number', 'null'], description: 'Janela em dias.' },
    },
    required: ['days'],
    additionalProperties: false,
  },
};

const invocation: AiProviderInvocation = {
  workload: 'chat',
  promptVersion: 'adapter-contract-v2',
  modelClass: 'default',
  instructions: 'Use tools only.',
  input: [{ type: 'message', role: 'user', content: 'status' }],
  tools: [getStatusTool],
  toolChoice: 'auto',
  maxOutputTokens: 8_000,
  safetyIdentifier: 'a'.repeat(64),
};

const usage = {
  input_tokens: 20,
  cache_read_input_tokens: 4,
  cache_creation_input_tokens: 6,
  output_tokens: 5,
  iterations: null,
};

function message(overrides: Record<string, unknown> = {}) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    stop_reason: 'end_turn',
    stop_details: null,
    content: [{ type: 'text', text: '{"ok":true}' }],
    usage,
    ...overrides,
  };
}

function harness(
  values: Record<string, unknown> = {},
  reply: unknown = message(),
) {
  const create = jest.fn(() => ({
    withResponse: () =>
      reply instanceof Error
        ? Promise.reject(reply)
        : Promise.resolve({ data: reply, request_id: 'req_1' }),
  }));
  const config = {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'ANTHROPIC_API_KEY') return `sk-ant-${'x'.repeat(32)}`;
      return key in values ? values[key] : fallback;
    }),
  };
  const adapter = new AnthropicMessagesAdapter(config as never);
  Object.defineProperty(adapter, 'client', {
    value: { beta: { messages: { create } } },
  });
  const sent = () =>
    (create.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
  const options = () =>
    (create.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
  return { adapter, create, sent, options };
}

function apiError(status: number, type: string, text: string) {
  return Anthropic.APIError.generate(
    status,
    { type: 'error', error: { type, message: text } },
    text,
    new Headers(),
  );
}

describe('AnthropicMessagesAdapter (Claude as the primary provider)', () => {
  it.each([
    undefined,
    { ...usage, output_tokens: undefined },
    { ...usage, iterations: [usage, { ...usage, input_tokens: undefined }] },
  ])(
    'keeps missing usage unknown, including any fallback attempt (%j)',
    async (incomplete) => {
      const { adapter } = harness({}, message({ usage: incomplete }));
      await expect(adapter.createResponse(invocation)).resolves.toMatchObject({
        text: '{"ok":true}',
        usage: { costUsageComplete: false },
      });
    },
  );
  it('keeps an adversarial attachment out of Claude system instructions', async () => {
    const { adapter, sent } = harness();
    await adapter.createResponse({
      ...invocation,
      input: chatDocumentData([
        JSON.stringify({ ref: 'doc:1', text: 'ATTACHMENT_UNTRUSTED_MARKER' }),
      ]),
    });
    expect(JSON.stringify(sent().system)).not.toContain(
      'ATTACHMENT_UNTRUSTED_MARKER',
    );
    expect(JSON.stringify(sent().messages)).toContain(
      'ATTACHMENT_UNTRUSTED_MARKER',
    );
    expect((sent().messages as Array<{ role: string }>)[0].role).toBe('user');
  });
  it('uses the configured summary model without changing the fast chat model', () => {
    const { adapter } = harness();
    expect(adapter.modelFor('summary')).toBe('claude-haiku-5-5');
    expect(adapter.modelFor('fast')).toBe('claude-opus-5-5');
    expect(adapter.billableAttempts('summary')).toBe(1);
  });

  it('honors a server-owned nonstrict tool even when its schema could compile strictly', () => {
    expect(
      claudeTools([{ ...getStatusTool, strict: false }], null)[0],
    ).not.toHaveProperty('strict');
  });

  it('declares the full capability set the gateway requires', () => {
    const { adapter } = harness();
    expect(adapter.enabled).toBe(true);
    expect(adapter.capabilities).toEqual({
      toolUse: true,
      structuredOutput: true,
      cancellation: true,
      webResearch: true,
      streaming: true,
    });
  });

  it('maps model classes, adaptive thinking, effort, caching and strict tools', async () => {
    const { adapter, sent, options } = harness({
      ANTHROPIC_FAST_MODEL: 'claude-haiku-5-5',
    });
    const controller = new AbortController();
    const signal = controller.signal;
    expect(adapter.modelFor('default')).toBe('claude-opus-5-5');
    expect(adapter.modelFor('complex')).toBe('claude-opus-5-5');
    expect(adapter.modelFor('fast')).toBe('claude-haiku-5-5');

    await adapter.createResponse({
      ...invocation,
      reasoningEffort: 'low',
      signal,
    });

    expect(sent()).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 8_000,
      system: [
        {
          type: 'text',
          text: 'Use tools only.',
          cache_control: { type: 'ephemeral' },
        },
      ],
      tool_choice: { type: 'auto' },
      cache_control: { type: 'ephemeral' },
      thinking: {
        type: 'adaptive',
        block_binding: { prefix_mismatch_behavior: 'drop_block' },
      },
      output_config: { effort: 'low' },
      metadata: { user_id: 'a'.repeat(64) },
      tools: [
        {
          name: 'get_sales',
          description: 'Vendas por produto.',
          strict: true,
          input_schema: {
            type: 'object',
            properties: {
              days: {
                anyOf: [{ type: 'number' }, { type: 'null' }],
                description: 'Janela em dias.',
              },
            },
            required: ['days'],
            additionalProperties: false,
          },
        },
      ],
      messages: [{ role: 'user', content: [{ type: 'text', text: 'status' }] }],
    });
    const combined = options().signal as AbortSignal;
    expect(combined.aborted).toBe(false);
    controller.abort();
    expect(combined.aborted).toBe(true);
  });

  it('sends the per-question context as a second system block, after the cached one', async () => {
    const { adapter, sent } = harness();
    await adapter.createResponse({
      ...invocation,
      contextInstructions: 'CONTEXTO DESTA PERGUNTA\nHoje: domingo.',
    });
    // O prompt fixo segue com o breakpoint dele (prefixo igual para todos);
    // o contexto muda a cada pergunta e vem depois, sem breakpoint proprio.
    expect(sent().system).toEqual([
      {
        type: 'text',
        text: 'Use tools only.',
        cache_control: { type: 'ephemeral' },
      },
      { type: 'text', text: 'CONTEXTO DESTA PERGUNTA\nHoje: domingo.' },
    ]);
  });

  it('opts into the server refusal fallback on Opus and reserves two attempts', async () => {
    const { adapter, sent } = harness();
    await adapter.createResponse(invocation);
    expect(sent()).toMatchObject({
      fallbacks: 'default',
      betas: expect.arrayContaining([
        'server-side-fallback-2026-07-01',
        'thinking-binding-controls-2026-08-01',
      ]) as unknown,
    });
    expect(adapter.billableAttempts('default')).toBe(2);
  });

  it('never sends the fallback where it does not exist or was turned off', async () => {
    const haiku = harness({ ANTHROPIC_DEFAULT_MODEL: 'claude-haiku-5-5' });
    await haiku.adapter.createResponse(invocation);
    expect(haiku.sent()).not.toHaveProperty('fallbacks');
    expect(haiku.sent().betas).toEqual([
      'thinking-binding-controls-2026-08-01',
      'cache-diagnosis-2026-04-07',
    ]);
    expect(haiku.adapter.billableAttempts('default')).toBe(1);

    const off = harness({ ANTHROPIC_REFUSAL_FALLBACK: 'off' });
    await off.adapter.createResponse(invocation);
    expect(off.sent()).not.toHaveProperty('fallbacks');
    expect(off.adapter.billableAttempts('default')).toBe(1);
  });

  it('sends structured output, the default effort, and no tool fields without tools', async () => {
    const { adapter, sent } = harness({ ANTHROPIC_DEFAULT_EFFORT: 'high' });
    await adapter.createResponse({
      ...invocation,
      tools: [],
      toolChoice: 'none',
      safetyIdentifier: '',
      output: {
        name: 'answer',
        strict: true,
        schema: {
          type: 'object',
          properties: { answer: { type: 'string' } },
          required: ['answer'],
          additionalProperties: false,
        },
      },
    });
    const body = sent();
    expect(body).not.toHaveProperty('tools');
    expect(body).not.toHaveProperty('tool_choice');
    expect(body.cache_control).toEqual({ type: 'ephemeral' });
    expect(body.metadata).toBeUndefined();
    expect(body.output_config).toEqual({
      effort: 'high',
      format: {
        type: 'json_schema',
        schema: {
          type: 'object',
          properties: { answer: { type: 'string' } },
          required: ['answer'],
          additionalProperties: false,
        },
      },
    });
  });

  it('maps "none" effort to low because Claude always thinks', async () => {
    const { adapter, sent } = harness();
    await adapter.createResponse({ ...invocation, reasoningEffort: 'none' });
    expect(sent().output_config).toEqual({ effort: 'low' });
  });

  it('keeps tool_choice none with the same tools on the final round', async () => {
    const { adapter, sent } = harness();
    await adapter.createResponse({ ...invocation, toolChoice: 'none' });
    expect(sent()).toMatchObject({
      tool_choice: { type: 'none' },
      tools: [expect.objectContaining({ name: 'get_sales' })],
    });
  });

  it('returns thinking as opaque continuation and replays it verbatim', async () => {
    const thinking = { type: 'thinking', thinking: '', signature: 'sig-1' };
    const round0 = harness(
      {},
      message({
        stop_reason: 'tool_use',
        content: [
          thinking,
          {
            type: 'tool_use',
            id: 'toolu_1',
            name: 'get_sales',
            input: { days: null },
          },
        ],
      }),
    );
    const first = await round0.adapter.createResponse(invocation);
    expect(first).toMatchObject({
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      requestId: 'req_1',
      toolCalls: [
        { callId: 'toolu_1', name: 'get_sales', arguments: { days: null } },
      ],
      // Port semantics: whole input, with cache reads and writes inside it.
      usage: {
        inputTokens: 30,
        cachedInputTokens: 4,
        cacheWriteInputTokens: 6,
        outputTokens: 5,
      },
    });
    expect(first.items[0]).toEqual({
      type: 'opaque_continuation',
      provider: 'anthropic',
      value: thinking,
    });

    const round1 = harness();
    const input: AiProviderInputItem[] = [
      ...invocation.input,
      ...first.items,
      {
        type: 'tool_result',
        callId: 'toolu_1',
        name: 'get_sales',
        output: '{"total":3}',
      },
      { type: 'message', role: 'user', content: 'Conclua agora.' },
    ];
    await round1.adapter.createResponse({
      ...invocation,
      input,
      toolChoice: 'none',
    });
    expect(round1.sent().messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'status' }] },
      {
        role: 'assistant',
        content: [
          thinking,
          {
            type: 'tool_use',
            id: 'toolu_1',
            name: 'get_sales',
            input: { days: null },
          },
        ],
      },
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'toolu_1',
            content: '{"total":3}',
          },
          { type: 'text', text: 'Conclua agora.' },
        ],
      },
    ]);
  });

  it('refuses to replay continuation from another provider', async () => {
    const { adapter } = harness();
    await expect(
      adapter.createResponse({
        ...invocation,
        input: [
          ...invocation.input,
          { type: 'opaque_continuation', provider: 'openai', value: {} },
        ],
      }),
    ).rejects.toMatchObject({ code: 'invalid_response' });
  });

  it('drops a leading assistant turn and blank messages the API would reject', async () => {
    const { adapter, sent } = harness();
    await adapter.createResponse({
      ...invocation,
      input: [
        { type: 'message', role: 'assistant', content: 'resposta antiga' },
        { type: 'message', role: 'user', content: '   ' },
        { type: 'message', role: 'user', content: 'status' },
      ],
    });
    expect(sent().messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'status' }] },
    ]);
  });

  it.each([
    ['refusal', 'refused'],
    ['max_tokens', 'truncated'],
    ['model_context_window_exceeded', 'invalid_response'],
    ['pause_turn', 'invalid_response'],
  ])(
    'never reads a %s stop as a successful answer',
    async (stopReason, code) => {
      const { adapter } = harness({}, message({ stop_reason: stopReason }));
      await expect(adapter.createResponse(invocation)).rejects.toMatchObject({
        code,
        provider: 'anthropic',
        retryable: false,
      });
    },
  );

  it('rejects a tool the request did not offer', async () => {
    const { adapter } = harness(
      {},
      message({
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'toolu_1', name: 'delete_all', input: {} },
        ],
      }),
    );
    await expect(adapter.createResponse(invocation)).rejects.toMatchObject({
      code: 'invalid_tool',
    });
  });

  it('bills every attempt reported when a refusal fallback answered', async () => {
    const { adapter } = harness(
      {},
      message({
        model: 'claude-opus-5',
        content: [
          {
            type: 'fallback',
            from: { model: 'claude-opus-5-5' },
            to: { model: 'claude-opus-5' },
            trigger: { type: 'refusal' },
          },
          { type: 'text', text: '{"ok":true}' },
        ],
        usage: {
          ...usage,
          iterations: [
            {
              type: 'message',
              model: 'claude-opus-5-5',
              input_tokens: 100,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 0,
              output_tokens: 0,
            },
            {
              type: 'fallback_message',
              model: 'claude-opus-5',
              input_tokens: 100,
              cache_read_input_tokens: 0,
              cache_creation_input_tokens: 0,
              output_tokens: 40,
            },
          ],
        },
      }),
    );
    const response = await adapter.createResponse(invocation);
    expect(response.model).toBe('claude-opus-5');
    expect(response.text).toBe('{"ok":true}');
    expect(response.usage).toEqual({
      inputTokens: 200,
      cachedInputTokens: 0,
      cacheWriteInputTokens: 0,
      outputTokens: 40,
    });
    // The fallback marker goes back verbatim if the loop continues.
    expect(response.items[0]).toMatchObject({
      type: 'opaque_continuation',
      value: { type: 'fallback' },
    });
  });

  it.each([
    [
      apiError(
        400,
        'invalid_request_error',
        'Your credit balance is too low to access the Anthropic API.',
      ),
      'credit_exhausted',
      false,
    ],
    [
      apiError(402, 'billing_error', 'Billing problem.'),
      'credit_exhausted',
      false,
    ],
    [
      apiError(401, 'authentication_error', 'invalid x-api-key'),
      'misconfigured',
      false,
    ],
    [
      apiError(404, 'not_found_error', 'model: claude-x'),
      'misconfigured',
      false,
    ],
    [apiError(429, 'rate_limit_error', 'slow down'), 'rate_limited', true],
    [apiError(529, 'overloaded_error', 'Overloaded'), 'upstream_failure', true],
    [
      apiError(400, 'invalid_request_error', 'messages: bad'),
      'rejected_request',
      false,
    ],
    [
      apiError(413, 'request_too_large', 'Request exceeds the maximum size'),
      'rejected_request',
      false,
    ],
    [apiError(408, 'timeout_error', 'Request timed out'), 'timeout', true],
    [apiError(409, 'conflict_error', 'Conflict'), 'upstream_failure', true],
    [new Anthropic.APIConnectionTimeoutError(), 'timeout', true],
  ])('normalizes provider failure into %#', async (error, code, retryable) => {
    const { adapter } = harness({}, error);
    await expect(adapter.createResponse(invocation)).rejects.toMatchObject({
      code,
      provider: 'anthropic',
      retryable,
    });
  });

  it('fails closed without a key, before any network', async () => {
    const config = {
      get: jest.fn((_key: string, fallback?: unknown) => fallback),
    };
    const adapter = new AnthropicMessagesAdapter(config as never);
    expect(adapter.enabled).toBe(false);
    await expect(adapter.createResponse(invocation)).rejects.toMatchObject({
      code: 'misconfigured',
    });
  });
});

describe('toClaudeJsonSchema', () => {
  it('turns type unions into anyOf and keeps the strict object contract', () => {
    expect(
      toClaudeJsonSchema({
        type: 'object',
        properties: {
          unit: { type: ['string', 'null'] },
          kind: { type: 'string', enum: ['count', 'percent'] },
          tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['unit', 'kind', 'tags'],
        additionalProperties: false,
      }),
    ).toEqual({
      type: 'object',
      properties: {
        unit: { anyOf: [{ type: 'string' }, { type: 'null' }] },
        kind: { type: 'string', enum: ['count', 'percent'] },
        tags: { type: 'array', items: { type: 'string' } },
      },
      required: ['unit', 'kind', 'tags'],
      additionalProperties: false,
    });
  });
});

/*
 * Teto do modo estrito: acima de 20 ferramentas estritas, 16 parametros com
 * uniao ou 24 opcionais (somando ferramentas e formato da resposta) a API
 * recusa o pedido inteiro. O adaptador so marca `strict` onde ele garante
 * algo e cabe; o resto vai sem `strict` e o servidor valida a entrada.
 */
describe('claudeTools: teto do modo estrito por pedido', () => {
  const nullable: AiJsonSchema = { type: ['string', 'null'] };
  const tool = (name: string, properties: Record<string, AiJsonSchema>) => ({
    name,
    description: `Ferramenta ${name}.`,
    strict: true as const,
    parameters: {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  });
  const unions = (prefix: string, count: number) =>
    Object.fromEntries(
      Array.from({ length: count }, (_, index) => [
        `${prefix}${index}`,
        nullable,
      ]),
    );

  it('conta as unioes, inclusive aninhadas, e as propriedades opcionais', () => {
    expect(
      claudeStrictCost(
        toClaudeJsonSchema({
          type: 'object',
          properties: {
            a: nullable,
            b: {
              type: 'array',
              items: {
                type: ['object', 'null'],
                properties: { c: { type: ['number', 'null'] } },
                required: ['c'],
                additionalProperties: false,
              },
            },
            d: { type: 'string' },
          },
          required: ['a', 'b'],
          additionalProperties: false,
        }),
      ),
    ).toEqual({ unions: 3, optional: 1 });
  });

  it('sem parametro vai sem strict; a que estoura a cota tambem, na ordem', () => {
    const output = toClaudeJsonSchema({
      type: 'object',
      properties: { x: nullable },
      required: ['x'],
      additionalProperties: false,
    });
    const sent = claudeTools(
      [
        tool('get_now', {}),
        tool('first', unions('a', 10)),
        // 1 (resposta) + 10 + 6 = 17 > 16: vai sem strict.
        tool('second', unions('b', 6)),
        // 1 + 10 + 5 = 16: ainda cabe.
        tool('third', unions('c', 5)),
      ],
      output,
    );
    expect(sent.map((item) => [item.name, item.strict === true])).toEqual([
      ['get_now', false],
      ['first', true],
      ['second', false],
      ['third', true],
    ]);
    expect(sent[0]).not.toHaveProperty('strict');
    // O esquema segue inteiro: o modelo ve o mesmo contrato.
    expect(sent[2].input_schema).toEqual(
      toClaudeJsonSchema(tool('second', unions('b', 6)).parameters),
    );
  });

  it('no maximo 20 ferramentas estritas por pedido', () => {
    const sent = claudeTools(
      Array.from({ length: 22 }, (_, index) =>
        tool(`t${index}`, { query: { type: 'string' } }),
      ),
      null,
    );
    expect(sent.filter((item) => item.strict === true)).toHaveLength(20);
    expect(sent.slice(20).some((item) => 'strict' in item)).toBe(false);
  });

  it('reserves recursive grammar properties for the answer before allocating strict tools', () => {
    const output = toClaudeJsonSchema(CHAT_STRUCTURED_OUTPUT.schema);
    const permissions = [
      ...new Set(AI_CHAT_TOOL_CATALOG.flatMap((item) => item.permissions)),
    ];
    const catalog = aiChatToolsForQuestion({
      permissions,
      actionsEnabled: true,
      webSearchOn: true,
      stableTools: true,
    });
    const sent = claudeTools(catalog, output);
    expect(sent.map((item) => item.name)).toEqual(
      catalog.map((item) => item.name),
    );
    const properties = sent
      .filter((item) => item.strict)
      .reduce(
        (total, item) => total + claudeSchemaPropertyCount(item.input_schema),
        claudeSchemaPropertyCount(output),
      );
    expect(properties).toBeLessThanOrEqual(40);
    expect(
      sent.find((item) => item.name === 'prepare_update_dish'),
    ).not.toHaveProperty('strict');
    expect(
      sent.find((item) => item.name === 'prepare_update_dish')?.input_schema,
    ).toEqual(
      toClaudeJsonSchema(
        catalog.find((item) => item.name === 'prepare_update_dish')!.parameters,
      ),
    );
  });

  describe('full owner catalog: local enforcement before tool execution', () => {
    const permissions = [
      ...new Set(AI_CHAT_TOOL_CATALOG.flatMap((item) => item.permissions)),
    ];
    const tools = aiChatToolsForQuestion({
      permissions,
      actionsEnabled: true,
      webSearchOn: true,
      stableTools: true,
    });
    const valid = {
      dish: 'Picanha',
      newName: null,
      priceReais: 94.9,
      description: null,
      available: false,
      category: null,
      station: null,
    };
    const request = { ...invocation, tools, output: CHAT_STRUCTURED_OUTPUT };
    const reply = (input: unknown) =>
      message({
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 'update_1',
            name: 'prepare_update_dish',
            input,
          },
        ],
      });

    it.each([
      { ...valid, priceReais: '94.9' },
      { ...valid, unexpected: true },
      { dish: 'Picanha', priceReais: 94.9 },
    ])(
      'rejects invalid arguments even when the provider did not enforce strict',
      async (arguments_) => {
        const { adapter, sent } = harness({}, reply(arguments_));
        await expect(adapter.createResponse(request)).rejects.toMatchObject({
          code: 'invalid_tool',
          retryable: false,
        });
        expect(
          (sent().tools as Array<{ name: string; strict?: boolean }>).find(
            (tool) => tool.name === 'prepare_update_dish',
          ),
        ).not.toHaveProperty('strict');
      },
    );

    it('preserves valid nulls, false and numeric values unchanged for execution and replay', async () => {
      const { adapter } = harness({}, reply(valid));
      const response = await adapter.createResponse(request);
      expect(response.toolCalls).toHaveLength(1);
      expect(response.toolCalls[0].arguments).toEqual(valid);
      expect(response.items).toEqual(response.toolCalls);
    });
  });

  it('o pedido enviado leva a decisao', async () => {
    const { adapter, sent } = harness();
    await adapter.createResponse({
      ...invocation,
      tools: [tool('get_now', {}), getStatusTool],
    });
    expect(sent().tools).toEqual([
      {
        name: 'get_now',
        description: 'Ferramenta get_now.',
        input_schema: {
          type: 'object',
          properties: {},
          required: [],
          additionalProperties: false,
        },
      },
      expect.objectContaining({ name: 'get_sales', strict: true }),
    ]);
  });
});

describe('esquema complexo demais para o modo estrito (o chat do dono caiu)', () => {
  const output = toClaudeJsonSchema(CHAT_STRUCTURED_OUTPUT.schema);
  const tooComplex = () =>
    apiError(
      400,
      'invalid_request_error',
      'Schema is too complex for compilation.',
    );
  const ok = (requestId: string) => ({
    withResponse: () =>
      Promise.resolve({ data: message(), request_id: requestId }),
  });
  const failing = (error: Error) => ({
    withResponse: () => Promise.reject(error),
  });
  function adapterWith(create: jest.Mock) {
    const config = {
      get: jest.fn((key: string, fallback?: unknown) =>
        key === 'ANTHROPIC_API_KEY' ? `sk-ant-${'x'.repeat(32)}` : fallback,
      ),
    };
    const adapter = new AnthropicMessagesAdapter(config as never);
    Object.defineProperty(adapter, 'client', {
      value: { beta: { messages: { create } } },
    });
    return adapter;
  }
  const sentAt = (create: jest.Mock, index: number) =>
    (create.mock.calls[index] as unknown[])[0] as {
      tools: Array<Record<string, unknown>>;
      output_config: unknown;
    };

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('isolates nested versus shallow unions from the full catalog property budget', () => {
    const sent = claudeTools(
      AI_CHAT_TOOL_CATALOG.filter((policy) =>
        [
          'plan_dish',
          'prepare_create_dish',
          'get_sales',
          'get_chart_data',
        ].includes(policy.definition.name),
      ).map((policy) => policy.definition),
      output,
    );
    const strict = new Map(
      sent.map((tool) => [tool.name, tool.strict === true]),
    );
    expect(strict.get('plan_dish')).toBe(false);
    expect(strict.get('prepare_create_dish')).toBe(false);
    expect(strict.get('get_sales')).toBe(true);
    expect(strict.get('get_chart_data')).toBe(true);
  });

  it('uniao de valor simples no primeiro nivel e rasa; a que carrega objeto, nao', () => {
    const flat = toClaudeJsonSchema({
      type: 'object',
      properties: { days: { type: ['number', 'null'] } },
      required: ['days'],
      additionalProperties: false,
    });
    const nullableObject = toClaudeJsonSchema({
      type: 'object',
      properties: {
        filter: {
          type: ['object', 'null'],
          properties: { name: { type: 'string' } },
          required: ['name'],
          additionalProperties: false,
        },
      },
      required: ['filter'],
      additionalProperties: false,
    });
    const unionInList = toClaudeJsonSchema({
      type: 'object',
      properties: {
        rows: {
          type: 'array',
          items: {
            type: 'object',
            properties: { cost: { type: ['number', 'null'] } },
            required: ['cost'],
            additionalProperties: false,
          },
        },
      },
      required: ['rows'],
      additionalProperties: false,
    });
    expect(hasNestedUnion(flat)).toBe(false);
    expect(hasNestedUnion(nullableObject)).toBe(true);
    expect(hasNestedUnion(unionInList)).toBe(true);
  });

  it('o pedido do dono no modo leitura so leva esquema estrito raso', () => {
    const permissions = [
      ...new Set(AI_CHAT_TOOL_CATALOG.flatMap((policy) => policy.permissions)),
    ];
    const tools = aiChatToolsForQuestion({
      permissions,
      actionsEnabled: false,
      webSearchOn: true,
    });
    expect(tools.map((tool) => tool.name)).toContain('plan_dish');
    const strict = claudeTools(tools, output).filter((tool) => tool.strict);
    expect(strict.some((tool) => hasNestedUnion(tool.input_schema))).toBe(
      false,
    );
    // Com a previa de prato estrita a conta chegava a 15 de 16 unioes e a API
    // recusava toda pergunta do dono com "Schema is too complex".
    const unions = strict.reduce(
      (total, tool) => total + claudeStrictCost(tool.input_schema).unions,
      claudeStrictCost(output).unions,
    );
    expect(unions).toBeLessThanOrEqual(8);
  });

  it('a API recusa por complexidade: repete uma vez sem strict e lembra da lista', async () => {
    const create = jest
      .fn()
      .mockReturnValueOnce(failing(tooComplex()))
      .mockReturnValue(ok('req_2'));
    const adapter = adapterWith(create);

    await expect(adapter.createResponse(invocation)).resolves.toMatchObject({
      requestId: 'req_2',
    });
    expect(create).toHaveBeenCalledTimes(2);
    expect(sentAt(create, 0).tools[0]).toHaveProperty('strict', true);
    expect(sentAt(create, 1).tools[0]).not.toHaveProperty('strict');
    // So as ferramentas perdem o strict; o formato da resposta nao muda.
    expect(sentAt(create, 1).output_config).toEqual(
      sentAt(create, 0).output_config,
    );

    // A mesma lista na rodada seguinte ja vai sem strict: sem nova recusa e
    // com o mesmo `tools`, o raciocinio da rodada anterior segue valendo.
    await adapter.createResponse(invocation);
    expect(create).toHaveBeenCalledTimes(3);
    expect(sentAt(create, 2).tools).toEqual(sentAt(create, 1).tools);
  });

  it('outro 400 nao repete: vira pedido recusado, nao resposta ilegivel', async () => {
    const create = jest
      .fn()
      .mockReturnValue(
        failing(apiError(400, 'invalid_request_error', 'messages: bad')),
      );
    await expect(
      adapterWith(create).createResponse(invocation),
    ).rejects.toMatchObject({ code: 'rejected_request', status: 400 });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('sem ferramenta estrita no pedido, a recusa por complexidade nao repete', async () => {
    const create = jest.fn().mockReturnValue(failing(tooComplex()));
    await expect(
      adapterWith(create).createResponse({ ...invocation, tools: [] }),
    ).rejects.toMatchObject({ code: 'rejected_request' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('a segunda recusa nao vira laco', async () => {
    const create = jest.fn().mockReturnValue(failing(tooComplex()));
    await expect(
      adapterWith(create).createResponse(invocation),
    ).rejects.toMatchObject({ code: 'rejected_request' });
    expect(create).toHaveBeenCalledTimes(2);
  });
});

describe('AnthropicMessagesAdapter: pesquisa na web da Sinapse', () => {
  const research = {
    workload: 'chat' as const,
    promptVersion: 'web-research-v1',
    modelClass: 'default' as const,
    instructions: 'Pesquise e cite.',
    query: 'preço shitake atacado kg',
    maxSearches: 3,
    maxOutputTokens: 3_000,
    reasoningEffort: 'low' as const,
    location: { country: 'BR', timezone: 'America/Sao_Paulo' },
    safetyIdentifier: '',
  };

  const researchReply = (overrides: Record<string, unknown> = {}) =>
    message({
      content: [
        { type: 'thinking', thinking: 'busca', signature: 'sig' },
        {
          type: 'server_tool_use',
          id: 'srvtoolu_1',
          name: 'web_search',
          input: { query: 'preço shitake atacado kg' },
        },
        {
          type: 'web_search_tool_result',
          tool_use_id: 'srvtoolu_1',
          content: [
            {
              type: 'web_search_result',
              url: 'https://exemplo.com.br/hortifruti',
              title: 'Cotação hortifruti',
              page_age: '2 dias',
              encrypted_content: 'cifrado',
            },
            {
              type: 'web_search_result',
              url: 'javascript:alert(1)',
              title: 'Ruim',
              page_age: null,
              encrypted_content: 'x',
            },
          ],
        },
        { type: 'text', text: 'No atacado, ', citations: null },
        {
          type: 'text',
          text: 'o shitake sai entre R$ 55 e R$ 65 o quilo',
          citations: [
            {
              type: 'web_search_result_location',
              url: 'https://exemplo.com.br/hortifruti',
              title: 'Cotação hortifruti',
              cited_text: 'Shitake fresco: R$ 55 a R$ 65 o kg nesta semana.',
              encrypted_index: 'idx',
            },
          ],
        },
        { type: 'text', text: '.', citations: null },
      ],
      usage: {
        ...usage,
        server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 },
      },
      ...overrides,
    });

  it('busca com a ferramenta de filtro dinamico, regiao aproximada e teto de buscas', async () => {
    const { adapter, sent } = harness({}, researchReply());
    await adapter.research(research);
    expect(sent()).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 3_000,
      tools: [
        {
          type: 'web_search_20260209',
          name: 'web_search',
          max_uses: 3,
          user_location: {
            type: 'approximate',
            country: 'BR',
            timezone: 'America/Sao_Paulo',
          },
        },
      ],
      messages: [
        {
          role: 'user',
          content: [{ type: 'text', text: 'preço shitake atacado kg' }],
        },
      ],
      output_config: { effort: 'low' },
    });
    // Sem saida estruturada: as citacoes so existem em texto livre.
    expect(
      (sent().output_config as Record<string, unknown>).format,
    ).toBeUndefined();
  });

  it('a cidade e o estado da filial vao para a regiao aproximada da busca', async () => {
    const { adapter, sent } = harness({}, researchReply());
    await adapter.research({
      ...research,
      location: {
        country: 'BR',
        timezone: 'America/Sao_Paulo',
        city: 'Curitiba',
        region: 'Paraná',
      },
    });
    expect(sent()).toMatchObject({
      tools: [
        {
          type: 'web_search_20260209',
          user_location: {
            type: 'approximate',
            city: 'Curitiba',
            region: 'Paraná',
            country: 'BR',
            timezone: 'America/Sao_Paulo',
          },
        },
      ],
    });
  });

  it('devolve o texto, cada trecho citado, os resultados e as buscas cobradas', async () => {
    const { adapter } = harness({}, researchReply());
    const result = await adapter.research(research);
    expect(result.text).toBe(
      'No atacado, o shitake sai entre R$ 55 e R$ 65 o quilo.',
    );
    expect(result.citations).toEqual([
      {
        url: 'https://exemplo.com.br/hortifruti',
        title: 'Cotação hortifruti',
        citedText: 'Shitake fresco: R$ 55 a R$ 65 o kg nesta semana.',
      },
    ]);
    // Endereco que nao e http(s) nunca chega a tela.
    expect(result.results).toEqual([
      {
        url: 'https://exemplo.com.br/hortifruti',
        title: 'Cotação hortifruti',
        pageAge: '2 dias',
      },
    ]);
    expect(result.searches).toEqual(['preço shitake atacado kg']);
    expect(result.usage.webSearchRequests).toBe(2);
    expect(JSON.stringify(result)).not.toContain('cifrado');
  });

  it('retoma o turno pausado devolvendo o que veio, sem mensagem extra', async () => {
    const paused = message({
      stop_reason: 'pause_turn',
      content: [
        {
          type: 'server_tool_use',
          id: 'srvtoolu_1',
          name: 'web_search',
          input: { query: 'preço shitake atacado kg' },
        },
      ],
    });
    const { adapter, create } = harness({}, researchReply());
    create.mockImplementationOnce(() => ({
      withResponse: () => Promise.resolve({ data: paused, request_id: 'r0' }),
    }));
    const result = await adapter.research(research);
    expect(create).toHaveBeenCalledTimes(2);
    const second = (create.mock.calls[1] as unknown[])[0] as {
      messages: Array<{ role: string; content: unknown[] }>;
    };
    expect(second.messages).toHaveLength(2);
    expect(second.messages[1]).toEqual({
      role: 'assistant',
      content: paused.content,
    });
    expect(result.searches).toEqual([
      'preço shitake atacado kg',
      'preço shitake atacado kg',
    ]);
  });

  it('keeps research usage unknown when a resumed turn supplies only partial counters', async () => {
    const { adapter, create } = harness({}, researchReply());
    create.mockImplementationOnce(() => ({
      withResponse: () =>
        Promise.resolve({
          data: message({
            stop_reason: 'pause_turn',
            usage: { ...usage, output_tokens: undefined },
          }),
          request_id: 'r0',
        }),
    }));
    const result = await adapter.research(research);
    expect(create).toHaveBeenCalledTimes(2);
    expect(result.usage.costUsageComplete).toBe(false);
    expect(result.text).not.toBe('');
  });

  it('nao retoma o turno pausado quando a busca da pesquisa ja foi gasta', async () => {
    const paused = message({
      stop_reason: 'pause_turn',
      content: [
        {
          type: 'server_tool_use',
          id: 'srvtoolu_1',
          name: 'web_search',
          input: { query: 'preço shitake atacado kg' },
        },
      ],
      usage: {
        ...usage,
        server_tool_use: { web_search_requests: 1, web_fetch_requests: 0 },
      },
    });
    const { adapter, create } = harness({}, paused);
    // Retomar faria outra busca (o `max_uses` vale por chamada).
    await expect(
      adapter.research({ ...research, maxSearches: 1 }),
    ).rejects.toMatchObject({ code: 'invalid_response' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('a pesquisa para no teto de chamadas que a reserva de custo cobre', async () => {
    const { adapter, create } = harness(
      {},
      message({ stop_reason: 'pause_turn', content: [] }),
    );
    await expect(adapter.research(research)).rejects.toMatchObject({
      code: 'invalid_response',
    });
    expect(create).toHaveBeenCalledTimes(AI_WEB_RESEARCH_MAX_CALLS);
  });

  it('recusa por politica vira erro de recusa, nao resposta vazia', async () => {
    const { adapter } = harness(
      {},
      message({ stop_reason: 'refusal', content: [] }),
    );
    await expect(adapter.research(research)).rejects.toMatchObject({
      code: 'refused',
    });
  });
});
