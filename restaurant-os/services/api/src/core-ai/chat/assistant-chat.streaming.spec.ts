import { AssistantChatService } from './assistant-chat.service';
import { AI_CHAT_DEADLINE_MS } from './chat-execution.policy';
import type { AssistantChatInput, ChatReply } from './assistant-chat.service';
import { ChatExecutionGovernorService } from './chat-execution-governor.service';
import type { ChatStreamEvent } from './chat-sse';
import type { StructuredChatClaim } from './chat-claims';
import { AiProviderError } from '../providers/ai-provider.errors';
import type {
  AiProviderContext,
  AiProviderRequest,
  AiProviderResponse,
  AiStreamSink,
} from '../providers/ai-provider.port';

type RunOptions = {
  signal?: AbortSignal;
  sink?: AiStreamSink;
  deadlineAt?: number;
};
type StreamClaim = StructuredChatClaim & {
  index: number;
  sources: ChatReply['sources'];
};
type ProviderStep = (
  options: RunOptions,
) => AiProviderResponse | Promise<AiProviderResponse>;
const hello: StructuredChatClaim = {
  kind: 'fact',
  text: 'Olá! Posso ajudar com a operação.',
  refs: [],
  figures: [],
  entities: [],
  proposedFigures: [],
};

function answer(claims: StructuredChatClaim[]): AiProviderResponse {
  const text = JSON.stringify({
    claims,
    uncertaintyReasons: [],
    followUps: [],
    charts: [],
  });
  return {
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    responseId: 'msg_result',
    requestId: 'req_result',
    text,
    items: [{ type: 'message', role: 'assistant', content: text }],
    toolCalls: [],
    usage: {
      inputTokens: 40,
      cachedInputTokens: 20,
      cacheWriteInputTokens: 10,
      outputTokens: 15,
    },
    streamed: true,
  };
}
function tool(): AiProviderResponse {
  const call = {
    type: 'tool_call' as const,
    callId: 'call_status',
    name: 'get_current_situation',
    arguments: {},
  };
  return { ...answer([]), text: '', items: [call], toolCalls: [call] };
}
function emit(
  options: RunOptions,
  claims: StructuredChatClaim[],
): AiProviderResponse {
  const result = answer(claims);
  // Deliberately split inside keys and object strings, like real network frames.
  for (let offset = 0; offset < result.text.length; offset += 13)
    options.sink?.text(result.text.slice(offset, offset + 13));
  return result;
}
function harness(
  steps: ProviderStep[],
  options: {
    streaming?: boolean;
    evidenceCount?: number;
    realGovernor?: boolean;
  } = {},
) {
  const streamEvents: { event: ChatStreamEvent; data: unknown }[] = [];
  const providerRun = jest.fn<
    Promise<AiProviderResponse>,
    [AiProviderContext, AiProviderRequest, RunOptions?]
  >();
  for (const step of steps)
    providerRun.mockImplementationOnce((_context, _request, invocation = {}) =>
      Promise.resolve(step(invocation)),
    );
  const evidence = {
    gather: jest.fn().mockResolvedValue({
      riskLevel: 'NORMAL',
      evidence: Array.from(
        { length: options.evidenceCount ?? 2 },
        (_, index) => ({
          ref: `load:station-${index + 1}`,
          kind: 'kitchen_load',
          summary: `Fila ${index + 1}: ${index + 1} itens em preparo`,
        }),
      ),
    }),
  };
  const conversations = {
    resolveOwnedConversation: jest
      .fn()
      .mockResolvedValue({ id: 'conversation-1' }),
    context: jest.fn().mockResolvedValue([]),
    appendUserMessage: jest.fn().mockResolvedValue({
      message: { id: 'user-message' },
      replay: null,
      requestLeaseToken: 'lease-1',
    }),
    appendAssistantMessage: jest.fn((input: { reply: ChatReply }) =>
      Promise.resolve({
        message: { id: 'assistant-message' },
        reply: input.reply,
        created: true,
      }),
    ),
    isCancellationRequested: jest.fn().mockResolvedValue(false),
    recordProgress: jest.fn().mockResolvedValue({ count: 1 }),
    abortRequest: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const governor = {
    run: (
      _input: unknown,
      operation: (signal: AbortSignal, deadlineAt: Date) => Promise<unknown>,
    ) =>
      operation(
        new AbortController().signal,
        new Date(Date.now() + AI_CHAT_DEADLINE_MS),
      ),
  };
  const service = new AssistantChatService(
    {
      branch: {
        findUnique: jest.fn().mockResolvedValue({
          locale: 'pt-BR',
          currency: 'BRL',
          timezone: 'America/Sao_Paulo',
        }),
      },
    } as never,
    evidence as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { peekPending: jest.fn().mockResolvedValue([]) } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {
      enabled: true,
      streamingAvailable: true,
      run: providerRun,
      assertEnabled: jest.fn().mockResolvedValue(undefined),
      webResearchAvailable: false,
    } as never,
    conversations as never,
    (options.realGovernor
      ? new ChatExecutionGovernorService()
      : governor) as never,
    { search: jest.fn().mockResolvedValue([]) } as never,
    {} as never,
    { enabled: () => false } as never,
    undefined,
    {
      get: (key: string) =>
        key === 'AI_CHAT_STREAMING'
          ? options.streaming === false
            ? 'off'
            : 'on'
          : undefined,
    } as never,
  );
  const ask = (overrides: Partial<AssistantChatInput> = {}) =>
    service.ask({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      subjectId: 'user-1',
      question: 'Como está a operação?',
      clientRequestId: 'request-1',
      requestId: 'request-1',
      idempotencyKey: 'request-1',
      permissions: ['report.view'],
      stream: (event, data) => streamEvents.push({ event, data }),
      ...overrides,
    });
  const claims = () =>
    streamEvents
      .filter(({ event }) => event === 'claim')
      .map(({ data }) => data as StreamClaim);
  return { service, ask, providerRun, streamEvents, claims, conversations };
}
function countClaim(index: number): StructuredChatClaim {
  return {
    kind: 'fact',
    text: `A fila tem ${index} itens em preparo.`,
    refs: [`source:${index}`],
    figures: [
      {
        ref: `source:${index}`,
        path: '/summary',
        value: index,
        display: String(index),
        kind: 'count',
        unit: null,
      },
    ],
    entities: [],
    proposedFigures: [],
  };
}

describe('AssistantChatService validated streaming', () => {
  it('reconnects to the same execution with an immediate ready event and no duplicate provider call', async () => {
    let finish!: () => void;
    let started!: () => void;
    const working = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const h = harness(
      [
        async (options) => {
          started();
          await working;
          return emit(options, [hello]);
        },
      ],
      { realGovernor: true },
    );
    const first = h.ask();
    await entered;
    const events: { event: ChatStreamEvent; data: unknown }[] = [];
    const second = h.ask({
      stream: (event, data) => events.push({ event, data }),
    });
    expect(events).toEqual([
      { event: 'ready', data: { requestId: 'request-1' } },
    ]);
    expect(h.providerRun).toHaveBeenCalledTimes(1);
    expect(h.conversations.appendUserMessage).toHaveBeenCalledTimes(1);
    // A different branch or a changed access scope cannot attach to cached output.
    const unauthorizedObserver = jest.fn();
    for (const overrides of [
      { branchId: 'other-branch' },
      { permissions: ['report.view', 'inventory.view'] },
    ]) {
      await expect(
        h.ask({ ...overrides, stream: unauthorizedObserver }),
      ).rejects.toMatchObject({
        response: { code: 'AI_CHAT_REQUEST_PAYLOAD_MISMATCH' },
      });
    }
    expect(unauthorizedObserver).not.toHaveBeenCalled();
    finish();
    const [original, replay] = await Promise.all([first, second]);
    expect(replay).toEqual(original);
    expect(h.providerRun).toHaveBeenCalledTimes(1);
    expect(h.conversations.appendAssistantMessage).toHaveBeenCalledTimes(1);
  });

  it('streamed claims and sources equal the final reply in first-citation order', async () => {
    const h = harness([
      () => tool(),
      (options) => emit(options, [countClaim(2), countClaim(1)]),
    ]);
    const reply = await h.ask();
    const claims = h.claims();
    expect(reply.source).toBe('llm');
    expect(claims).toHaveLength(2);
    expect(
      claims.map(
        ({ kind, text, refs, figures, entities, proposedFigures }) => ({
          kind,
          text,
          refs,
          figures,
          entities,
          proposedFigures,
        }),
      ),
    ).toEqual(reply.claims);
    expect(claims.at(-1)?.sources).toEqual(reply.sources);
    expect(reply.sources.map((source) => source.ref)).toEqual([
      'load:station-2',
      'load:station-1',
    ]);
    expect(h.streamEvents.filter(({ event }) => event === 'reset')).toEqual([]);
    expect(h.conversations.appendAssistantMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        promptTokens: 40,
        providerResponseId: 'msg_result',
      }),
    );
  });

  it('caps sources during emission at the same eight sources as the final reply', async () => {
    const h = harness(
      [
        () => tool(),
        (options) =>
          emit(
            options,
            Array.from({ length: 10 }, (_, index) => countClaim(10 - index)),
          ),
      ],
      { evidenceCount: 10 },
    );
    const reply = await h.ask();
    expect(reply.sources).toHaveLength(8);
    expect(h.claims().at(-1)?.sources).toEqual(reply.sources);
    expect(reply.sources[0].ref).toBe('load:station-10');
  });

  it('tool_use after text resets partial claims before the final answer', async () => {
    const h = harness([
      (options) => {
        const response = emit(options, [hello]);
        const tools = tool();
        return {
          ...response,
          items: [...response.items, ...tools.items],
          toolCalls: tools.toolCalls,
        };
      },
      (options) => emit(options, [countClaim(1)]),
    ]);
    const reply = await h.ask();
    expect(h.streamEvents.filter(({ event }) => event === 'reset')).toEqual([
      { event: 'reset', data: { reason: 'tool_use_after_text' } },
    ]);
    expect(h.claims().map(({ index }) => index)).toEqual([0, 0]);
    expect(reply.claims).toHaveLength(1);
    expect(reply.claims?.[0].text).toBe(countClaim(1).text);
  });

  it('refusal after claims resets and returns a deterministic answer', async () => {
    const h = harness([
      (options) => {
        emit(options, [hello]);
        throw new AiProviderError('refused', 'anthropic', false);
      },
    ]);
    const reply = await h.ask();
    expect(h.claims()).toHaveLength(1);
    expect(h.streamEvents.filter(({ event }) => event === 'reset')).toEqual([
      { event: 'reset', data: { reason: 'refused' } },
    ]);
    expect(reply.source).toBe('deterministic');
    expect(reply.claims).toEqual([]);
    expect(reply.answer).toContain('Situação atual');
  });

  it.each(['truncated', 'timeout'] as const)(
    '%s keeps validated claims with PROVIDER_LIMITATION',
    async (code) => {
      const h = harness([
        (options) => {
          options.sink?.text(
            `{"claims":[${JSON.stringify(hello)},{"text":"unfinished`,
          );
          throw new AiProviderError(code, 'anthropic', true);
        },
      ]);
      const reply = await h.ask();
      expect(reply.source).toBe('llm');
      expect(reply.claims).toEqual([hello]);
      expect(reply.answer).toContain(hello.text);
      expect(reply.uncertainty).toBe(
        'O provedor de IA não concluiu toda a análise desta vez.',
      );
      expect(h.streamEvents.filter(({ event }) => event === 'reset')).toEqual(
        [],
      );
    },
  );

  it('feature off keeps JSON answers and does not install a provider stream sink', async () => {
    const h = harness(
      [
        (options) => {
          expect(options.sink).toBeUndefined();
          return answer([hello]);
        },
      ],
      { streaming: false },
    );
    const reply = await h.ask();
    expect(reply.source).toBe('llm');
    expect(reply.answer).toBe(hello.text);
    expect(h.claims()).toEqual([]);
  });

  it('keeps twelve validated claims after a timeout even if more complete claims arrived', async () => {
    const h = harness([
      (options) => {
        emit(
          options,
          Array.from({ length: 13 }, () => hello),
        );
        throw new AiProviderError('timeout', 'anthropic', true);
      },
    ]);
    const reply = await h.ask();
    expect(h.claims()).toHaveLength(12);
    expect(reply.claims).toHaveLength(12);
    expect(reply.source).toBe('llm');
    expect(reply.uncertainty).toBe(
      'O provedor de IA não concluiu toda a análise desta vez.',
    );
    expect(h.streamEvents.filter(({ event }) => event === 'reset')).toEqual([]);
  });
});
