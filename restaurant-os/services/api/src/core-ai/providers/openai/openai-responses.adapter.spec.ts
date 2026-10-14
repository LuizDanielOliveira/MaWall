import { APIConnectionTimeoutError, RateLimitError } from 'openai';
import { AiProviderError } from '../ai-provider.errors';
import type { AiProviderInvocation } from '../ai-provider.port';
import { OpenAiResponsesAdapter } from './openai-responses.adapter';
import { chatDocumentData } from '../../chat/chat-evidence-policy';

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
  safetyIdentifier: 'safety-hash',
};

interface CapturedOpenAiRequest {
  model: string;
  store: boolean;
  stream: boolean;
  parallel_tool_calls: boolean;
  safety_identifier: string;
  include: string[];
  tools: Array<{
    type: string;
    name: string;
    strict: boolean;
    parameters: {
      required?: readonly string[];
      additionalProperties?: boolean;
    };
  }>;
}

function response(output: unknown[], outputText = '') {
  return {
    data: {
      id: 'resp-1',
      model: 'gpt-5.6-terra',
      status: 'completed',
      error: null,
      output,
      output_text: outputText,
      usage: {
        input_tokens: 20,
        input_tokens_details: { cached_tokens: 4 },
        output_tokens: 5,
      },
    },
    request_id: 'req-1',
  };
}

function harness(result: Promise<unknown>) {
  const create = jest.fn<
    { withResponse: () => Promise<unknown> },
    [CapturedOpenAiRequest, { signal?: AbortSignal }?]
  >(() => ({ withResponse: () => result }));
  const config = {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'OPENAI_API_KEY') return `sk-${'x'.repeat(32)}`;
      return fallback;
    }),
  };
  const adapter = new OpenAiResponsesAdapter(config as never);
  Object.defineProperty(adapter, 'client', {
    value: { responses: { create } },
  });
  return { adapter, create };
}

describe('OpenAiResponsesAdapter', () => {
  it.each([
    undefined,
    { input_tokens: 20 },
    { input_tokens: -1, output_tokens: 3 },
  ])(
    'preserves a response but marks incomplete usage unknown (%j)',
    async (usage) => {
      const reply = response([], 'ok');
      const { adapter } = harness(
        Promise.resolve({ ...reply, data: { ...reply.data, usage } }),
      );
      await expect(adapter.createResponse(invocation)).resolves.toMatchObject({
        text: 'ok',
        usage: { costUsageComplete: false },
      });
    },
  );
  it('accepts explicitly reported zero token usage as known', async () => {
    const reply = response([], 'ok');
    const { adapter } = harness(
      Promise.resolve({
        ...reply,
        data: { ...reply.data, usage: { input_tokens: 0, output_tokens: 0 } },
      }),
    );
    const result = await adapter.createResponse(invocation);
    expect(result.usage.costUsageComplete).not.toBe(false);
    expect(result.usage.inputTokens).toBe(0);
  });
  it('keeps an adversarial attachment in user data at the final provider boundary', async () => {
    const { adapter, create } = harness(Promise.resolve(response([], 'ok')));
    await adapter.createResponse({
      ...invocation,
      input: chatDocumentData([
        JSON.stringify({ ref: 'doc:1', text: 'ATTACHMENT_UNTRUSTED_MARKER' }),
      ]),
    });
    const sent = create.mock.calls[0][0] as unknown as {
      input: Array<{ role?: string; content?: unknown }>;
    };
    expect(
      sent.input.some(
        (item) =>
          item.role === 'user' &&
          JSON.stringify(item).includes('ATTACHMENT_UNTRUSTED_MARKER'),
      ),
    ).toBe(true);
    expect(
      sent.input.some(
        (item) =>
          ['developer', 'system'].includes(item.role ?? '') &&
          JSON.stringify(item).includes('ATTACHMENT_UNTRUSTED_MARKER'),
      ),
    ).toBe(false);
  });
  it('maps system notes to developer messages without message effort and preserves media', async () => {
    const { adapter, create } = harness(Promise.resolve(response([], 'ok')));
    await adapter.createResponse({
      ...invocation,
      input: [
        {
          type: 'system_note',
          content: 'Context after the question',
          effort: 'high',
        },
        {
          type: 'media',
          kind: 'image',
          mediaType: 'image/png',
          data: 'image12345678==',
        },
        {
          type: 'media',
          kind: 'pdf',
          mediaType: 'application/pdf',
          data: 'pdf12345678==',
        },
      ],
    });
    expect(create.mock.calls[0][0]).toMatchObject({
      input: [
        {
          type: 'message',
          role: 'developer',
          content: 'Context after the question',
        },
        {
          type: 'message',
          role: 'user',
          content: [
            {
              type: 'input_image',
              detail: 'auto',
              image_url: 'data:image/png;base64,image12345678==',
            },
          ],
        },
        {
          type: 'message',
          role: 'user',
          content: [
            {
              type: 'input_file',
              filename: 'attachment.pdf',
              file_data: 'data:application/pdf;base64,pdf12345678==',
            },
          ],
        },
      ],
    });
  });

  it('uses Responses API with stateless storage and strict tools', async () => {
    const { adapter, create } = harness(
      Promise.resolve(
        response([
          {
            type: 'function_call',
            id: 'item-1',
            call_id: 'call-1',
            name: 'get_status',
            arguments: '{"scope":null}',
            status: 'completed',
          },
        ]),
      ),
    );

    const signal = new AbortController().signal;
    await expect(
      adapter.createResponse({ ...invocation, signal }),
    ).resolves.toMatchObject({
      provider: 'openai',
      requestId: 'req-1',
      toolCalls: [
        {
          callId: 'call-1',
          name: 'get_status',
          arguments: { scope: null },
        },
      ],
      usage: { inputTokens: 20, cachedInputTokens: 4, outputTokens: 5 },
    });

    expect(create).toHaveBeenCalledTimes(1);
    const request = create.mock.calls[0][0];
    expect(request).toMatchObject({
      model: 'gpt-5.6-terra',
      store: false,
      stream: false,
      parallel_tool_calls: false,
      safety_identifier: 'safety-hash',
      include: ['reasoning.encrypted_content'],
    });
    expect(request.tools).toHaveLength(1);
    expect(request.tools[0]).toMatchObject({
      type: 'function',
      name: 'get_status',
      strict: true,
    });
    expect(request.tools[0].parameters.required).toEqual(['scope']);
    expect(request.tools[0].parameters.additionalProperties).toBe(false);
    expect(create.mock.calls[0][1]).toEqual({ signal });
  });

  it.each([
    [
      'unknown tool',
      { name: 'not_advertised', arguments: '{}' },
      'invalid_tool',
    ],
    [
      'malformed arguments',
      { name: 'get_status', arguments: '{' },
      'invalid_response',
    ],
  ] as const)('rejects %s output', async (_label, call, code) => {
    const { adapter } = harness(
      Promise.resolve(
        response([
          {
            type: 'function_call',
            id: 'item-1',
            call_id: 'call-1',
            status: 'completed',
            ...call,
          },
        ]),
      ),
    );

    await expect(adapter.createResponse(invocation)).rejects.toMatchObject({
      code,
    });
  });

  it('maps rate limits without exposing the provider payload', async () => {
    const error = new RateLimitError(
      429,
      { message: 'secret upstream detail' },
      undefined,
      new Headers(),
    );
    const { adapter } = harness(Promise.reject(error));

    await expect(adapter.createResponse(invocation)).rejects.toEqual(
      expect.objectContaining<Partial<AiProviderError>>({
        code: 'rate_limited',
        provider: 'openai',
        retryable: true,
        status: 429,
      }),
    );
    await expect(adapter.createResponse(invocation)).rejects.not.toThrow(
      'secret upstream detail',
    );
  });

  /**
   * O DEFEITO QUE ESTE TESTE PRENDE (visto em producao em 10/08/2026).
   *
   * A OpenAI devolveu 429 com `type: insufficient_quota` — conta sem credito.
   * O adaptador classificava como `rate_limited`, e a Sinapse dizia ao dono
   * "tente de novo em alguns instantes" para um erro que NUNCA ia passar
   * sozinho. A IA ficou parada e o painel apontava para a causa errada.
   *
   * Os dois casos chegam pela mesma porta (429, `RateLimitError`); so o corpo
   * distingue. Se alguem simplificar a normalizacao, isto quebra.
   */
  it('separa conta sem credito de excesso de chamadas, ambos 429', async () => {
    const semCredito = new RateLimitError(
      429,
      {
        error: {
          message: 'You have no credits remaining.',
          type: 'insufficient_quota',
          code: 'credit_balance_exhausted',
        },
      },
      undefined,
      new Headers(),
    );
    const { adapter } = harness(Promise.reject(semCredito));

    await expect(adapter.createResponse(invocation)).rejects.toEqual(
      expect.objectContaining<Partial<AiProviderError>>({
        code: 'credit_exhausted',
        provider: 'openai',
        // Repetir e inutil: so queima latencia enquanto o saldo for zero.
        retryable: false,
        status: 429,
      }),
    );
    // O texto do provedor nao vaza: a frase que o dono le vem do catalogo.
    await expect(adapter.createResponse(invocation)).rejects.not.toThrow(
      'You have no credits remaining.',
    );
  });

  it('maps connection timeouts to the shared fault protocol', async () => {
    const { adapter } = harness(
      Promise.reject(
        new APIConnectionTimeoutError({ message: 'private endpoint detail' }),
      ),
    );

    await expect(adapter.createResponse(invocation)).rejects.toMatchObject({
      code: 'timeout',
      provider: 'openai',
      retryable: true,
    });
  });
});
