import { inflateSync } from 'node:zlib';
import { maximumWebResearchCostCents } from '../common/ai-cost';
import {
  CHAT_ATTACHMENT_OUTPUT,
  unreadAttachment,
} from '../chat/chat-attachment-extraction';
import { CHAT_SUMMARY_OUTPUT } from '../chat/chat-conversation-summary';
import {
  hasNestedUnion,
  toClaudeJsonSchema,
} from '../providers/anthropic/anthropic-messages.adapter';
import type {
  AiProviderInvocation,
  AiProviderResponse,
  AiStreamSink,
} from '../providers/ai-provider.port';
import {
  liveClaudeAdapter,
  LiveCostMeter,
  liveModelCatalog,
} from './claude-live';
import {
  extendedSmokeRequest,
  extendedWebFetchRequest,
  runExtendedSmoke,
} from './claude-live-scenarios';

const syntheticKey = `sk-ant-${'x'.repeat(32)}`;
function response(): AiProviderResponse {
  return {
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'msg_1',
    requestId: null,
    text: 'ok',
    items: [],
    toolCalls: [],
    usage: {
      inputTokens: 10,
      cachedInputTokens: 5,
      cacheWriteInputTokens: 0,
      outputTokens: 4,
    },
  };
}
function adapter() {
  return {
    modelFor: () => 'claude-opus-5-5',
    billableAttempts: () => 2,
    createResponse: jest.fn().mockResolvedValue(response()),
    research: jest.fn().mockResolvedValue({
      ...response(),
      citations: [],
      results: [],
      searches: [],
      searchErrors: [],
      fetchErrors: [],
      fetches: [],
      usage: {
        ...response().usage,
        webSearchRequests: 1,
        webFetchRequests: 1,
      },
    }),
  };
}

describe('Claude live smoke offline contracts (never make network calls)', () => {
  it('executes every extended verification with synthetic mocked responses', async () => {
    const upstream = adapter();
    upstream.createResponse.mockImplementation(
      (request: AiProviderInvocation, sink?: AiStreamSink) => {
        if (request.output?.name === CHAT_SUMMARY_OUTPUT.name)
          return Promise.resolve({
            ...response(),
            text: JSON.stringify({
              decisoes: ['Revisar o cardápio'],
              metas: [],
              perguntasAbertas: [],
              numerosCitados: [],
              preferencias: [],
            }),
          });
        if (request.output?.name === CHAT_ATTACHMENT_OUTPUT.name)
          return Promise.resolve({
            ...response(),
            text: JSON.stringify(unreadAttachment()),
          });
        if (request.tools?.length === 1)
          return Promise.resolve({
            ...response(),
            toolCalls: [
              {
                type: 'tool_call',
                callId: 'card',
                name: 'request_clarification',
                arguments: {
                  title: 'Dados pendentes',
                  fields: [
                    {
                      id: 'custo',
                      label: 'Custo da farinha',
                      type: 'number',
                      required: true,
                    },
                  ],
                },
              },
            ],
          });
        const text = JSON.stringify({
          claims: [
            {
              kind: 'fact',
              text: 'Olá! Posso ajudar.',
              refs: [],
              figures: [],
              entities: [],
              proposedFigures: [],
            },
          ],
          uncertaintyReasons: [],
        });
        sink?.text(text.slice(0, 17));
        sink?.text(text.slice(17));
        return Promise.resolve({ ...response(), text });
      },
    );
    upstream.research.mockResolvedValue({
      ...response(),
      citations: [
        {
          url: 'https://example.com/',
          title: 'Example Domain',
          citedText: 'This domain is for use in illustrative examples.',
        },
      ],
      results: [],
      searches: [],
      searchErrors: [],
      fetchErrors: [],
      fetches: ['https://example.com/'],
      usage: { ...response().usage, webSearchRequests: 0, webFetchRequests: 1 },
    });
    const meter = new LiveCostMeter(upstream as never, 100_000);
    const onCheck = jest.fn();
    const checks = await runExtendedSmoke(meter, onCheck);
    expect(checks).toHaveLength(6);
    expect(checks.every((check) => check.ok)).toBe(true);
    expect(onCheck).toHaveBeenCalledTimes(6);
    expect(meter.calls).toHaveLength(6);
  });

  it('requires an explicit key before a live adapter or metadata read', async () => {
    expect(() => liveClaudeAdapter({})).toThrow('ANTHROPIC_API_KEY');
    const list = jest.fn();
    await expect(
      liveModelCatalog({}, { beta: { models: { list } } } as never),
    ).rejects.toThrow('ANTHROPIC_API_KEY');
    expect(list).not.toHaveBeenCalled();
  });

  it('configures the independent summary model and rejects unknown model names', () => {
    expect(
      liveClaudeAdapter({ ANTHROPIC_API_KEY: syntheticKey }).modelFor(
        'summary',
      ),
    ).toBe('claude-haiku-5-5');
    expect(() =>
      liveClaudeAdapter({
        ANTHROPIC_API_KEY: syntheticKey,
        AI_CHAT_SUMMARY_MODEL: 'unknown-model',
      }),
    ).toThrow('AI_CHAT_SUMMARY_MODEL');
  });

  it.each(['claude-opus-4-8', 'claude-opus-5'])(
    'admits the reviewed fallback %s to the production-layout probe',
    (model) => {
      const fallback = liveClaudeAdapter({
        ANTHROPIC_API_KEY: syntheticKey,
        ANTHROPIC_DEFAULT_MODEL: model,
        ANTHROPIC_REFUSAL_FALLBACK: 'off',
      });
      expect(fallback.modelFor('default')).toBe(model);
      expect(fallback.billableAttempts('default')).toBe(1);
    },
  );

  it('still refuses unreviewed fallback models before a paid call', () => {
    expect(() =>
      liveClaudeAdapter({
        ANTHROPIC_API_KEY: syntheticKey,
        ANTHROPIC_DEFAULT_MODEL: 'claude-future-9',
      }),
    ).toThrow('ANTHROPIC_DEFAULT_MODEL=claude-future-9');
  });

  it('uses production schemas and the entire confirm-mode tool catalog', () => {
    const streaming = extendedSmokeRequest('streaming-cache-effort');
    expect(streaming.tools?.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        'request_clarification',
        'calculate',
        'get_attachment',
        'propose_memory',
        'prepare_create_dish',
        'search_web',
      ]),
    );
    expect(streaming.input[0]).toEqual({
      type: 'system_note',
      content: '',
      effort: 'medium',
    });
    expect(streaming.input.at(-1)).toMatchObject({ type: 'system_note' });
    expect(streaming.reasoningEffort).toBe('low');
    expect(extendedSmokeRequest('clarification').tools?.[0].strict).toBe(false);
    expect(extendedSmokeRequest('summary').output).toBe(CHAT_SUMMARY_OUTPUT);
    expect(extendedSmokeRequest('summary').modelClass).toBe('summary');
    expect(extendedSmokeRequest('attachment-extraction').output).toBe(
      CHAT_ATTACHMENT_OUTPUT,
    );
    for (const output of [CHAT_SUMMARY_OUTPUT, CHAT_ATTACHMENT_OUTPUT]) {
      expect(output.strict).toBe(true);
      expect(hasNestedUnion(toClaudeJsonSchema(output.schema))).toBe(false);
    }
  });

  it('uses a generated one-pixel PNG without real invoice data or filenames', () => {
    const media = extendedSmokeRequest('attachment-extraction').input[0];
    if (media.type !== 'media') throw new Error('Missing media fixture');
    const bytes = Buffer.from(media.data, 'base64');
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(bytes.readUInt32BE(16)).toBe(1);
    expect(bytes.readUInt32BE(20)).toBe(1);
    const compressedLength = bytes.readUInt32BE(33);
    expect(inflateSync(bytes.subarray(41, 41 + compressedLength))).toEqual(
      Buffer.from([0, 255, 255, 255]),
    );
    expect(media).not.toHaveProperty('filename');
  });

  it('limits fetch smoke to one pasted public example URL and no restaurant context', () => {
    const request = extendedWebFetchRequest();
    expect(request.userUrls).toEqual(['https://example.com/']);
    expect(request.maxFetches).toBe(1);
    expect(request.maxSearches).toBe(1);
    expect(request).not.toHaveProperty('output');
    expect(request).not.toHaveProperty('contextInstructions');
  });

  it('passes stream callbacks through the live meter only after budget admission', async () => {
    const upstream = adapter();
    const request = extendedSmokeRequest('streaming-cache-effort');
    const sink = { text: jest.fn() };
    const denied = new LiveCostMeter(upstream as never, 1);
    await expect(denied.call('stream', request, { sink })).rejects.toThrow(
      'Teto',
    );
    expect(upstream.createResponse).not.toHaveBeenCalled();
    const meter = new LiveCostMeter(upstream as never, 100_000);
    await meter.call('stream', request, { sink });
    expect(upstream.createResponse).toHaveBeenCalledWith(request, sink);
    expect(meter.calls).toHaveLength(1);
    expect(meter.spentCents).toBeGreaterThan(0);
  });

  it('reserves fetch/search input, retries and continuation before any paid research', async () => {
    const upstream = adapter();
    const request = extendedWebFetchRequest();
    const worst =
      maximumWebResearchCostCents({
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        requestPayload: request,
        maximumOutputTokens: request.maxOutputTokens,
        maxSearches: request.maxSearches,
        maxFetches: request.maxFetches,
      }) *
      2 *
      2;
    const denied = new LiveCostMeter(upstream as never, worst - 1);
    await expect(denied.research('fetch', request)).rejects.toThrow('Teto');
    expect(upstream.research).not.toHaveBeenCalled();
    const meter = new LiveCostMeter(upstream as never, worst);
    const result = await meter.research('fetch', request);
    expect(result.researchResponse?.usage.webFetchRequests).toBe(1);
    expect(result.costCents).toBeGreaterThan(0);
    expect(meter.spentCents).toBe(result.costCents);
  });

  it('reads published fallback IDs with the models beta without inventing unsupported capability fields', async () => {
    const list = jest.fn(() => [
      {
        id: 'claude-opus-5-5',
        allowed_fallback_models: ['claude-sonnet-5-5'],
        capabilities: null,
      },
    ]);
    const models = await liveModelCatalog({ ANTHROPIC_API_KEY: syntheticKey }, {
      beta: { models: { list } },
    } as never);
    expect(list).toHaveBeenCalledWith(
      { betas: ['server-side-fallback-2026-06-01'] },
      expect.objectContaining({
        signal: expect.any(AbortSignal) as unknown,
      }) as unknown,
    );
    expect(models).toEqual([
      {
        id: 'claude-opus-5-5',
        allowedFallbackModels: ['claude-sonnet-5-5'],
        structuredOutput: null,
        adaptiveThinking: null,
        imageInput: null,
        pdfInput: null,
      },
    ]);
    expect(models[0]).not.toHaveProperty('midConversationEffort');
  });

  it('counts a failed live stream conservatively against the cap', async () => {
    const upstream = adapter();
    upstream.createResponse.mockRejectedValueOnce(new Error('connection lost'));
    const meter = new LiveCostMeter(upstream as never, 100_000);
    const request: AiProviderInvocation = {
      ...extendedSmokeRequest('summary'),
      maxOutputTokens: 100,
    };
    const result = await meter.call('failed', request);
    expect(result.error?.code).toBe('upstream_failure');
    expect(result.response).toBeNull();
    expect(meter.spentCents).toBe(result.costCents);
    expect(result.costCents).toBeGreaterThan(0);
  });
});
