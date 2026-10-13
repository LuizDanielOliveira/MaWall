import Anthropic from '@anthropic-ai/sdk';
import { CHAT_STRUCTURED_OUTPUT } from '../../chat/chat-claims';
import {
  AI_CHAT_TOOL_CATALOG,
  aiChatToolsForQuestion,
} from '../../tools/ai-tool.registry';
import type { AiProviderInvocation, AiStreamSink } from '../ai-provider.port';
import { AnthropicMessagesAdapter } from './anthropic-messages.adapter';

const invocation: AiProviderInvocation = {
  workload: 'chat',
  promptVersion: 'stream-contract',
  modelClass: 'default',
  instructions: 'Fixed instructions.',
  input: [{ type: 'message', role: 'user', content: 'Pergunta' }],
  maxOutputTokens: 8_000,
  safetyIdentifier: '',
};

const reply = (content: unknown[], extra: Record<string, unknown> = {}) => ({
  id: 'msg_stream',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  stop_reason: 'end_turn',
  content,
  usage: {
    input_tokens: 10,
    cache_read_input_tokens: 20,
    cache_creation_input_tokens: 30,
    output_tokens: 40,
    output_tokens_details: { thinking_tokens: 12 },
  },
  ...extra,
});

function harness(response = reply([{ type: 'text', text: '{"claims":[]}' }])) {
  const adapter = new AnthropicMessagesAdapter({
    get: (key: string, fallback: unknown) =>
      key === 'ANTHROPIC_API_KEY' ? `sk-ant-${'x'.repeat(32)}` : fallback,
  } as never);
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const create = jest.fn(() => ({
    withResponse: () =>
      Promise.resolve({ data: response, request_id: 'req_stream' }),
  }));
  const finalMessage = jest.fn(() => {
    handlers.get('text')?.('{"claims":');
    handlers.get('text')?.('[]}');
    return Promise.resolve(response);
  });
  const streaming = {
    on: (event: string, fn: (...args: unknown[]) => void) =>
      handlers.set(event, fn),
    finalMessage,
    request_id: 'req_stream',
  };
  const stream = jest.fn<typeof streaming, [unknown, { signal: AbortSignal }]>(
    () => streaming,
  );
  Object.defineProperty(adapter, 'client', {
    value: { beta: { messages: { create, stream } } },
  });
  const sink: AiStreamSink = {
    text: jest.fn(),
    toolUse: jest.fn(),
    fallback: jest.fn(),
  };
  return { adapter, stream, create, finalMessage, sink, handlers };
}

describe('Anthropic streaming and append-only request foundation', () => {
  it('rejects the entire streamed tool batch before execution if a locally enforced argument is invalid', async () => {
    const permissions = [
      ...new Set(AI_CHAT_TOOL_CATALOG.flatMap((tool) => tool.permissions)),
    ];
    const tools = aiChatToolsForQuestion({
      permissions,
      actionsEnabled: true,
      webSearchOn: true,
      stableTools: true,
    });
    const { adapter, sink } = harness(
      reply(
        [
          {
            type: 'tool_use',
            id: 'valid_first',
            name: 'get_current_situation',
            input: {},
          },
          {
            type: 'tool_use',
            id: 'invalid_second',
            name: 'prepare_settings_change',
            input: { changes: [{ setting: 'unknownSetting', value: 'sim' }] },
          },
        ],
        { stop_reason: 'tool_use' },
      ),
    );
    const execute = jest.fn();
    await expect(
      adapter
        .createResponse(
          { ...invocation, tools, output: CHAT_STRUCTURED_OUTPUT },
          sink,
        )
        .then(execute),
    ).rejects.toMatchObject({ code: 'invalid_tool' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('stream returns the same AiProviderResponse as create', async () => {
    const { adapter, sink } = harness();
    const ordinary = await adapter.createResponse(invocation);
    const streamed = await adapter.createResponse(invocation, sink);
    expect(streamed).toEqual({ ...ordinary, streamed: true });
    expect(sink.text).toHaveBeenNthCalledWith(1, '{"claims":');
    expect(sink.text).toHaveBeenNthCalledWith(2, '[]}');
    expect(streamed.usage.thinkingTokens).toBe(12);
  });

  it('keeps signatures from finalMessage byte-identical in the next turn', async () => {
    const thinking = {
      type: 'thinking',
      thinking: 'Complete reasoning',
      signature: 'signed+/==\nunchanged',
    };
    const { adapter, sink, stream } = harness(
      reply([thinking, { type: 'text', text: 'Resposta' }]),
    );
    const response = await adapter.createResponse(invocation, sink);
    expect(response.items[0]).toEqual({
      type: 'opaque_continuation',
      provider: 'anthropic',
      value: thinking,
    });
    await adapter.createResponse(
      {
        ...invocation,
        input: [
          ...invocation.input,
          ...response.items,
          { type: 'message', role: 'user', content: 'Continue' },
        ],
      },
      sink,
    );
    const sent = stream.mock.calls[1][0] as {
      messages: { content: unknown[] }[];
    };
    expect(sent.messages[1].content[0]).toBe(thinking);
  });

  it('drops pre-fallback thinking/tool_use, unknown blocks and unmatched server tools from replay', async () => {
    const finalThinking = {
      type: 'thinking',
      thinking: 'Final',
      signature: 'final-signature',
    };
    const serverCall = {
      type: 'server_tool_use',
      id: 'server_1',
      name: 'web_search',
      input: {},
    };
    const serverResult = {
      type: 'web_search_tool_result',
      tool_use_id: 'server_1',
      content: [],
    };
    const { adapter, sink } = harness(
      reply([
        { type: 'thinking', thinking: 'Refused', signature: 'discarded' },
        { type: 'redacted_thinking', data: 'discarded' },
        { type: 'tool_use', id: 'wrong', name: 'never_allowed', input: {} },
        { type: 'text', text: '{"claims":' },
        serverCall,
        serverResult,
        {
          type: 'server_tool_use',
          id: 'orphan',
          name: 'web_search',
          input: {},
        },
        { type: 'fallback', model: 'claude-sonnet-5-5' },
        { type: 'internal_unknown', secret: 'discarded' },
        finalThinking,
        { type: 'text', text: '[]}' },
      ]),
    );
    const response = await adapter.createResponse(invocation, sink);
    expect(response.text).toBe('{"claims":[]}');
    expect(response.toolCalls).toEqual([]);
    const replay = response.items
      .filter((item) => item.type === 'opaque_continuation')
      .map((item) => item.value);
    expect(replay).toEqual([
      serverCall,
      serverResult,
      { type: 'fallback', model: 'claude-sonnet-5-5' },
      finalThinking,
    ]);
  });

  it('reports early tool and fallback boundaries without exposing tool inputs', async () => {
    const { adapter, sink, handlers, finalMessage } = harness();
    finalMessage.mockImplementationOnce(() => {
      handlers.get('streamEvent')?.({
        type: 'content_block_start',
        content_block: {
          type: 'tool_use',
          id: 'call_1',
          name: 'get_status',
          input: { private: true },
        },
      });
      handlers.get('streamEvent')?.({
        type: 'content_block_start',
        content_block: { type: 'fallback' },
      });
      return Promise.resolve(reply([{ type: 'text', text: 'ok' }]));
    });
    await adapter.createResponse(invocation, sink);
    expect(sink.toolUse).toHaveBeenCalledWith({
      id: 'call_1',
      name: 'get_status',
    });
    expect(sink.fallback).toHaveBeenCalledTimes(1);
  });

  it('deadline aborts a stream as timeout and disables retries with little time left', async () => {
    const { adapter, sink, stream } = harness();
    stream.mockImplementationOnce((_request, options) => ({
      on: () => new Map(),
      request_id: 'req_stream',
      finalMessage: jest.fn(
        () =>
          new Promise<never>((_resolve, reject) => {
            options.signal.addEventListener(
              'abort',
              () => reject(new Error('SDK aborted')),
              { once: true },
            );
          }),
      ),
    }));
    await expect(
      adapter.createResponse(
        { ...invocation, deadlineAt: Date.now() + 20 },
        sink,
      ),
    ).rejects.toMatchObject({ code: 'timeout' });
    expect(stream.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
  });

  it.each(['refusal', 'max_tokens'])(
    'keeps typed %s failures after partial deltas',
    async (stop_reason) => {
      const { adapter, sink } = harness(
        reply([{ type: 'text', text: '{"claims":[]}' }], { stop_reason }),
      );
      await expect(
        adapter.createResponse(invocation, sink),
      ).rejects.toMatchObject({
        code: stop_reason === 'refusal' ? 'refused' : 'truncated',
      });
      expect(sink.text).toHaveBeenCalled();
    },
  );

  it('system stays byte-identical across questions while effort and context stay inside messages', async () => {
    const { adapter, stream, sink } = harness();
    for (const [question, effort] of [
      ['Primeira', 'medium'],
      ['Segunda', 'high'],
    ] as const) {
      await adapter.createResponse(
        {
          ...invocation,
          previousResponseId: question === 'Segunda' ? 'msg_stream' : null,
          input: [
            {
              type: 'message',
              role: 'user',
              content: 'Memória',
              cacheControl: 'ephemeral',
            },
            {
              type: 'message',
              role: 'assistant',
              content: 'Histórico',
              cacheControl: 'ephemeral',
            },
            { type: 'system_note', content: '', effort },
            { type: 'message', role: 'user', content: question },
            { type: 'system_note', content: `Contexto: ${question}` },
          ],
        },
        sink,
      );
    }
    const first = stream.mock.calls[0][0] as Record<string, unknown>;
    const second = stream.mock.calls[1][0] as Record<string, unknown>;
    expect(first.system).toEqual(second.system);
    expect(second.output_config).toMatchObject({ effort: 'low' });
    expect(second.messages).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text: 'Memória',
            cache_control: { type: 'ephemeral' },
          },
        ],
      },
      {
        role: 'assistant',
        content: [
          {
            type: 'text',
            text: 'Histórico',
            cache_control: { type: 'ephemeral' },
          },
        ],
      },
      { role: 'system', content: [], output_config: { effort: 'high' } },
      { role: 'user', content: [{ type: 'text', text: 'Segunda' }] },
      { role: 'system', content: 'Contexto: Segunda' },
    ]);
    expect(second.betas).toEqual(
      expect.arrayContaining([
        'cache-diagnosis-2026-04-07',
        'mid-conversation-output-config-2026-07-01',
      ]),
    );
    expect(second.diagnostics).toEqual({ previous_message_id: 'msg_stream' });
  });

  it('retries unsupported message effort once at the top and remembers compatibility', async () => {
    const { adapter, stream, sink, finalMessage } = harness();
    finalMessage.mockRejectedValueOnce(
      Anthropic.APIError.generate(
        400,
        {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'per-message output_config not supported',
          },
        },
        'per-message output_config not supported',
        new Headers(),
      ),
    );
    const request: AiProviderInvocation = {
      ...invocation,
      input: [
        { type: 'system_note', content: '', effort: 'high' },
        ...invocation.input,
        { type: 'system_note', content: 'Dynamic context' },
      ],
    };
    await adapter.createResponse(request, sink);
    await adapter.createResponse(request, sink);
    expect(stream).toHaveBeenCalledTimes(3);
    for (const index of [1, 2]) {
      const sent = stream.mock.calls[index][0] as Record<string, unknown>;
      expect(sent.output_config).toMatchObject({ effort: 'high' });
      expect(sent.messages).toEqual([
        { role: 'user', content: [{ type: 'text', text: 'Pergunta' }] },
        { role: 'system', content: 'Dynamic context' },
      ]);
      expect(sent.betas).not.toContain(
        'mid-conversation-output-config-2026-07-01',
      );
    }
  });

  it('preserves inline media bytes and permits downsizing to the model token ceiling', async () => {
    const { adapter, stream, sink } = harness();
    await adapter.createResponse(
      {
        ...invocation,
        input: [
          {
            type: 'media',
            kind: 'image',
            mediaType: 'image/jpeg',
            data: 'AA12345678BB==',
          },
          {
            type: 'media',
            kind: 'pdf',
            mediaType: 'application/pdf',
            data: 'PDF12345678==',
          },
          ...invocation.input,
        ],
      },
      sink,
    );
    expect(
      (stream.mock.calls[0][0] as { messages: unknown[] }).messages,
    ).toEqual([
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: 'image/jpeg',
              data: 'AA12345678BB==',
            },
            transformations: { oversized_image: 'downsize' },
          },
          {
            type: 'document',
            source: {
              type: 'base64',
              media_type: 'application/pdf',
              data: 'PDF12345678==',
            },
          },
          { type: 'text', text: 'Pergunta' },
        ],
      },
    ]);
  });

  it('returns only cache diagnostic types/counts and transformation reasons', async () => {
    const { adapter, sink } = harness(
      reply([{ type: 'text', text: 'ok' }], {
        diagnostics: {
          cache_miss_reason: {
            type: 'messages_changed',
            cache_missed_input_tokens: 456,
          },
        },
        input_transformations: [
          {
            type: 'thinking_dropped',
            reason: 'prefix_binding_mismatch',
            path: 'messages.2.content.1',
          },
        ],
      }),
    );
    const result = await adapter.createResponse(invocation, sink);
    expect(result.diagnostics).toEqual({
      cacheMissReason: 'messages_changed',
      cacheMissedInputTokens: 456,
    });
    expect(result.inputTransformations).toEqual([
      { type: 'thinking_dropped', reason: 'prefix_binding_mismatch' },
    ]);
  });
});
