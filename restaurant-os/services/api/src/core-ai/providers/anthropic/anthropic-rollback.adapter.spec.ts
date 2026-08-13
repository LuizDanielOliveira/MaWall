import type { AiProviderInvocation } from '../ai-provider.port';
import { AnthropicRollbackAdapter } from './anthropic-rollback.adapter';

const invocation: AiProviderInvocation = {
  workload: 'chat',
  promptVersion: 'adapter-contract-v1',
  modelClass: 'default',
  instructions: 'Use tools only.',
  input: [{ type: 'message', role: 'user', content: 'status' }],
  tools: [
    {
      name: 'get_status',
      description: 'Read current status.',
      strict: true,
      parameters: {
        type: 'object',
        properties: { scope: { type: ['string', 'null'] } },
        required: ['scope'],
        additionalProperties: false,
      },
    },
  ],
  toolChoice: 'auto',
  maxOutputTokens: 200,
  safetyIdentifier: '',
};

describe('AnthropicRollbackAdapter shared provider contract', () => {
  it('maps the same strict tool and cancellation boundary as the provider port', async () => {
    const create = jest.fn().mockResolvedValue({
      id: 'message-1',
      model: 'claude-test',
      content: [
        {
          type: 'tool_use',
          id: 'call-1',
          name: 'get_status',
          input: { scope: null },
        },
      ],
      usage: {
        input_tokens: 20,
        cache_read_input_tokens: 4,
        output_tokens: 5,
      },
    });
    const config = {
      get: jest.fn((key: string, fallback?: unknown) => {
        if (key === 'ANTHROPIC_API_KEY') return `sk-ant-${'x'.repeat(32)}`;
        if (key === 'ANTHROPIC_MODEL') return 'claude-test';
        return fallback;
      }),
    };
    const adapter = new AnthropicRollbackAdapter(config as never);
    Object.defineProperty(adapter, 'client', {
      value: { messages: { create } },
    });
    const signal = new AbortController().signal;

    await expect(
      adapter.createResponse({ ...invocation, signal }),
    ).resolves.toMatchObject({
      provider: 'anthropic',
      model: 'claude-test',
      toolCalls: [
        {
          callId: 'call-1',
          name: 'get_status',
          arguments: { scope: null },
        },
      ],
      usage: { inputTokens: 20, cachedInputTokens: 4, outputTokens: 5 },
    });

    expect(adapter.capabilities).toEqual({
      toolUse: true,
      structuredOutput: false,
      cancellation: true,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'claude-test',
        tool_choice: { type: 'auto' },
        tools: [
          expect.objectContaining({
            name: 'get_status',
            input_schema: expect.objectContaining({
              additionalProperties: false,
            }),
          }),
        ],
      }),
      { signal },
    );
  });
});
