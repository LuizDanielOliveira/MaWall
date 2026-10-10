import Anthropic from '@anthropic-ai/sdk';
import type {
  AiProviderInputItem,
  AiProviderInvocation,
} from '../ai-provider.port';
import {
  AnthropicMessagesAdapter,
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
  it('declares the full capability set the gateway requires', () => {
    const { adapter } = harness();
    expect(adapter.enabled).toBe(true);
    expect(adapter.capabilities).toEqual({
      toolUse: true,
      structuredOutput: true,
      cancellation: true,
    });
  });

  it('maps model classes, adaptive thinking, effort, caching and strict tools', async () => {
    const { adapter, sent, options } = harness({
      ANTHROPIC_FAST_MODEL: 'claude-haiku-5-5',
    });
    const signal = new AbortController().signal;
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
    expect(options()).toEqual({ signal });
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
    expect(body).not.toHaveProperty('cache_control');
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
      'invalid_response',
      false,
    ],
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
