import { FetchHttpTransport } from './fetch-http.transport';

describe('FetchHttpTransport response boundaries', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('wraps an unknown network failure as a retryable adapter error', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('fetch failed'));

    await expect(
      new FetchHttpTransport().request({
        method: 'GET',
        url: 'https://provider.example.test/network-failure',
      }),
    ).rejects.toMatchObject({
      name: 'IntegrationAdapterError',
      code: 'INTEGRATION_HTTP_TRANSPORT_FAILED',
      retryable: true,
    });
  });

  it('rejects an oversized response from Content-Length before reading it', async () => {
    global.fetch = jest.fn().mockResolvedValue(
      new Response('small-placeholder', {
        status: 200,
        headers: { 'content-length': '4096' },
      }),
    );
    await expect(
      new FetchHttpTransport().request({
        method: 'GET',
        url: 'https://provider.example.test/huge',
        maxResponseBytes: 128,
      }),
    ).rejects.toMatchObject({
      code: 'INTEGRATION_HTTP_RESPONSE_TOO_LARGE',
      retryable: false,
    });
  });

  it('rejects a streaming response that grows beyond the byte cap', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(80));
        controller.enqueue(new Uint8Array(80));
        controller.close();
      },
    });
    global.fetch = jest.fn().mockResolvedValue(new Response(body));
    await expect(
      new FetchHttpTransport().request({
        method: 'GET',
        url: 'https://provider.example.test/chunked',
        maxResponseBytes: 128,
      }),
    ).rejects.toMatchObject({
      code: 'INTEGRATION_HTTP_RESPONSE_TOO_LARGE',
      retryable: false,
    });
  });

  it('stops a trickling body at the absolute deadline', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{'));
      },
    });
    global.fetch = jest.fn().mockResolvedValue(new Response(body));
    await expect(
      new FetchHttpTransport().request({
        method: 'GET',
        url: 'https://provider.example.test/trickle',
        timeoutMs: 20,
      }),
    ).rejects.toMatchObject({
      code: 'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
      retryable: true,
    });
  });
});
