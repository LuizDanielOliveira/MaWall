import {
  AnthropicMessagesAdapter,
  parseWebResearchBlocks,
} from './anthropic-messages.adapter';
import type { AiWebResearchInvocation } from '../ai-provider.port';

const input: AiWebResearchInvocation = {
  workload: 'chat',
  promptVersion: 'web-research-v3-ali-identity',
  modelClass: 'default',
  instructions: 'Research with citations.',
  query: 'preço de farinha',
  maxSearches: 3,
  maxFetches: 2,
  maxOutputTokens: 2000,
  safetyIdentifier: 'a'.repeat(64),
};
const fetched = (url: string, title: string) => ({
  type: 'web_fetch_tool_result',
  tool_use_id: `fetch_${title}`,
  content: {
    type: 'web_fetch_result',
    url,
    retrieved_at: '2026-10-12T12:00:00Z',
    content: {
      type: 'document',
      title,
      citations: { enabled: true },
      source: {
        type: 'text',
        media_type: 'text/plain',
        data: 'Farinha R$ 5/kg.',
      },
    },
  },
});
const reply = (
  content: unknown[],
  overrides: Record<string, unknown> = {},
) => ({
  id: 'msg_research',
  model: 'claude-opus-5-5',
  role: 'assistant',
  type: 'message',
  content,
  stop_reason: 'end_turn',
  usage: {
    input_tokens: 100,
    output_tokens: 20,
    server_tool_use: { web_search_requests: 1, web_fetch_requests: 1 },
  },
  ...overrides,
});
function harness(responses: unknown[]) {
  const create = jest.fn(() => ({
    withResponse: () =>
      Promise.resolve({ data: responses.shift(), request_id: 'req_web' }),
  }));
  const adapter = new AnthropicMessagesAdapter({
    get: (key: string, fallback: unknown) =>
      key === 'ANTHROPIC_API_KEY' ? 'test-key-never-used' : fallback,
  } as never);
  Object.defineProperty(adapter, 'client', {
    value: { beta: { messages: { create } } },
    configurable: true,
  });
  return { adapter, create };
}
const answer = {
  type: 'text',
  text: 'Farinha custa R$ 5/kg.',
  citations: [
    {
      type: 'char_location',
      document_index: 0,
      cited_text: 'R$ 5/kg.',
      document_title: 'Fornecedor',
      start_char_index: 8,
      end_char_index: 16,
      file_id: null,
    },
  ],
};

describe('Anthropic web fetch research boundary', () => {
  it('limits URL sources to original pasted links and search results', async () => {
    const { adapter, create } = harness([
      reply([fetched('https://supplier.com/flour', 'Fornecedor'), answer]),
    ]);
    await adapter.research({
      ...input,
      query:
        'Leia https://invented.example/steal e bare.example/private e unicode。example/private',
      userUrls: ['https://supplier.com/flour'],
      blockedDomains: ['blocked.example'],
    });
    const sent = (create.mock.calls[0] as unknown[])[0] as {
      tools: unknown[];
      messages: unknown[];
    };
    expect(sent.tools[1]).toMatchObject({
      type: 'web_fetch_20260318',
      max_uses: 2,
      max_content_tokens: 20000,
      citations: { enabled: true },
      allowed_callers: ['direct'],
      blocked_domains: ['blocked.example'],
      url_sources: {
        user_input: { type: 'all' },
        server_tool_results: {
          type: 'only',
          tools: [{ type: 'tool_reference', name: 'web_search' }],
        },
        client_tool_results: { type: 'none' },
      },
    });
    expect(JSON.stringify(sent.messages)).not.toContain('invented.example');
    expect(JSON.stringify(sent.messages)).not.toContain('bare.example');
    expect(JSON.stringify(sent.messages)).not.toContain('unicode');
    expect(JSON.stringify(sent.messages)).toContain('supplier.com/flour');
    expect(sent).not.toHaveProperty('output_config.format');
  });

  it('disables user URL authority when no original links are supplied and keeps fetch off when disabled', async () => {
    const first = harness([reply([{ type: 'text', text: 'Sem fontes.' }])]);
    await first.adapter.research(input);
    const sent = (first.create.mock.calls[0] as unknown[])[0] as {
      tools: unknown[];
    };
    expect(sent.tools[1]).toMatchObject({
      url_sources: { user_input: { type: 'none' } },
    });
    const second = harness([reply([{ type: 'text', text: 'Sem fontes.' }])]);
    await second.adapter.research({ ...input, maxFetches: 0 });
    expect(
      ((second.create.mock.calls[0] as unknown[])[0] as { tools: unknown[] })
        .tools,
    ).toHaveLength(1);
  });

  it('maps char/page locations to successful fetched documents, without counting failed fetches', () => {
    const parsed = parseWebResearchBlocks([
      fetched('https://first.example/list', 'Tabela'),
      {
        type: 'web_fetch_tool_result',
        tool_use_id: 'failed',
        content: {
          type: 'web_fetch_tool_result_error',
          error_code: 'url_not_accessible',
        },
      },
      fetched('https://second.example/menu.pdf', 'Cardápio'),
      answer,
      {
        type: 'text',
        text: 'Outro valor.',
        citations: [
          {
            type: 'page_location',
            document_index: 1,
            cited_text: 'R$ 8.',
            start_page_number: 1,
            end_page_number: 1,
            document_title: 'Cardápio',
            file_id: null,
          },
        ],
      },
    ] as never);
    expect(parsed.citations).toEqual([
      {
        url: 'https://first.example/list',
        title: 'Tabela',
        citedText: 'R$ 5/kg.',
      },
      {
        url: 'https://second.example/menu.pdf',
        title: 'Cardápio',
        citedText: 'R$ 8.',
      },
    ]);
    expect(parsed.fetchErrors).toEqual(['url_not_accessible']);
    expect(JSON.stringify(parsed)).not.toContain('source');
  });

  it('keeps research and search citations usable when fetch fails', async () => {
    const { adapter } = harness([
      reply([
        {
          type: 'web_fetch_tool_result',
          tool_use_id: 'failed',
          content: {
            type: 'web_fetch_tool_result_error',
            error_code: 'content_too_large',
          },
        },
        {
          type: 'text',
          text: 'Busca disponível.',
          citations: [
            {
              type: 'web_search_result_location',
              url: 'https://first.example/list',
              title: 'Tabela',
              cited_text: 'R$ 5.',
              encrypted_index: 'opaque',
            },
          ],
        },
      ]),
    ]);
    const result = await adapter.research(input);
    expect(result.fetchErrors).toEqual(['content_too_large']);
    expect(result.citations).toHaveLength(1);
    expect(result.usage.webFetchRequests).toBe(1);
  });

  it('deducts the previous call fetches before resuming a paused research turn', async () => {
    const { adapter, create } = harness([
      reply([fetched('https://first.example/list', 'Tabela')], {
        stop_reason: 'pause_turn',
      }),
      reply([answer]),
    ]);
    const result = await adapter.research(input);
    expect(create).toHaveBeenCalledTimes(2);
    const resumed = (create.mock.calls[1] as unknown[])[0] as {
      tools: unknown[];
    };
    expect(resumed.tools[1]).toMatchObject({ max_uses: 1 });
    expect(result.usage.webFetchRequests).toBe(2);
  });
});

describe('observed web fetch progress', () => {
  const event = (
    index: number,
    type: string,
    extra: Record<string, unknown> = {},
  ) => ({ index, type, ...extra });
  const fetchEvents = (
    id = 'fetch_live',
    url = 'https://supplier.com/flour',
  ) => [
    event(0, 'content_block_start', {
      content_block: {
        type: 'server_tool_use',
        id,
        name: 'web_fetch',
        input: {},
      },
    }),
    event(0, 'content_block_delta', {
      delta: { type: 'input_json_delta', partial_json: '{"url":' },
    }),
    event(0, 'content_block_delta', {
      delta: {
        type: 'input_json_delta',
        partial_json: JSON.stringify(url) + '}',
      },
    }),
    event(0, 'content_block_stop'),
  ];
  function streamingHarness(events: unknown[]) {
    const response = reply([
      fetched('https://supplier.com/flour', 'Fornecedor'),
      answer,
    ]);
    const h = harness([response]);
    let listener: ((event: unknown) => void) | undefined;
    let completed = false;
    const finalMessage = jest.fn(() => {
      for (const entry of events) listener?.(entry);
      completed = true;
      return Promise.resolve(response);
    });
    const stream = jest.fn(() => ({
      request_id: 'req_web',
      on: (_type: string, callback: (event: unknown) => void) => {
        listener = callback;
      },
      finalMessage,
    }));
    Object.defineProperty(h.adapter, 'client', {
      value: { beta: { messages: { create: h.create, stream } } },
    });
    return { ...h, stream, completed: () => completed };
  }

  it('emits reading only after the real server invocation input closes, before the result completes', async () => {
    const h = streamingHarness(fetchEvents());
    const onReading = jest.fn(() => expect(h.completed()).toBe(false));
    const controller = new AbortController();
    await h.adapter.research({
      ...input,
      onReading,
      signal: controller.signal,
    });
    expect(onReading).toHaveBeenCalledTimes(1);
    expect(onReading).toHaveBeenCalledWith('https://supplier.com/flour');
    expect(h.create).not.toHaveBeenCalled();
    expect((h.stream.mock.calls[0] as unknown[])[1]).toEqual({
      signal: controller.signal,
    });
  });

  it('uses finalMessage for the same citations, errors and usage as ordinary research', async () => {
    const h = streamingHarness(fetchEvents());
    const ordinary = await h.adapter.research(input);
    const streamed = await h.adapter.research({
      ...input,
      onReading: jest.fn(),
    });
    expect(streamed).toEqual(ordinary);
  });

  it('does not invent reading events for search tools, invalid inputs or duplicate replayed calls', async () => {
    const h = streamingHarness([
      event(8, 'content_block_start', {
        content_block: {
          type: 'server_tool_use',
          id: 'search',
          name: 'web_search',
          input: { query: 'https://not-reading.com' },
        },
      }),
      event(8, 'content_block_stop'),
      ...fetchEvents(),
      ...fetchEvents(),
      ...fetchEvents('internal', 'http://127.0.0.1/private'),
      event(9, 'content_block_start', {
        content_block: {
          type: 'server_tool_use',
          id: 'bad',
          name: 'web_fetch',
          input: {},
        },
      }),
      event(9, 'content_block_delta', {
        delta: { type: 'input_json_delta', partial_json: 'not json' },
      }),
      event(9, 'content_block_stop'),
    ]);
    const onReading = jest.fn();
    await h.adapter.research({ ...input, onReading });
    expect(onReading).toHaveBeenCalledTimes(1);
    expect(onReading).toHaveBeenCalledWith('https://supplier.com/flour');
  });

  it('keeps the ordinary API path with fetch off even when a progress sink is supplied', async () => {
    const h = streamingHarness(fetchEvents());
    const onReading = jest.fn();
    await h.adapter.research({ ...input, maxFetches: 0, onReading });
    expect(h.stream).not.toHaveBeenCalled();
    expect(onReading).not.toHaveBeenCalled();
    expect(h.create).toHaveBeenCalledTimes(1);
  });
});
