import {
  PartnerOsApiError,
  PartnerOsClient,
  RestaurantOsClient,
} from './index.js';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  let captured: { url?: string; init?: RequestInit } = {};
  const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
    captured = { url: String(url), init };
    return new Response(JSON.stringify({ id: 'run', status: 'RUNNING' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  const client = new RestaurantOsClient({
    baseUrl: 'https://example.test/api/',
    fetch: fetcher,
    getCsrfToken: () => 'csrf-token',
  });
  await client.syncIntegration('connection 1', 'orders');
  const headers = captured.init?.headers as Record<string, string>;
  assert(
    String(captured.url) ===
      'https://example.test/api/integrations/connections/connection%201/sync/orders',
    'path was not encoded safely',
  );
  assert(
    String(captured.init?.credentials) === 'include',
    'cookies were not included',
  );
  assert(headers['X-CSRF-Token'] === 'csrf-token', 'csrf token was not sent');
  assert(Boolean(headers['Idempotency-Key']), 'idempotency key was not sent');

  const apiKey = `ros_test_ABCDEFGHIJ_${'a'.repeat(43)}`;
  const partner = new PartnerOsClient({
    baseUrl: 'https://partners.example.test/api/',
    apiKey,
    fetch: fetcher,
  });
  await partner.orders({
    limit: 25,
    cursor: 'cursor with / unsafe chars',
    branchId: '4da1023c-b2d8-465e-a158-640736d14d3d',
  });
  const partnerHeaders = captured.init?.headers as Record<string, string>;
  assert(
    String(captured.url) ===
      'https://partners.example.test/api/v1/orders?limit=25&cursor=cursor+with+%2F+unsafe+chars&branchId=4da1023c-b2d8-465e-a158-640736d14d3d',
    'partner query was not encoded safely',
  );
  assert(partnerHeaders['X-API-Key'] === apiKey, 'partner API key was not sent');
  assert(
    String(captured.init?.credentials) === 'omit',
    'partner cookies were not omitted',
  );
  assert(
    String(captured.init?.redirect) === 'error',
    'partner redirects were not rejected',
  );

  let unsafeHeaderRejected = false;
  try {
    new PartnerOsClient({
      baseUrl: 'https://partners.example.test/api',
      apiKey,
      fetch: fetcher,
      defaultHeaders: { Cookie: 'session=must-not-leak' },
    });
  } catch (error) {
    unsafeHeaderRejected = error instanceof TypeError;
  }
  assert(unsafeHeaderRejected, 'explicit partner cookie header was accepted');

  const problemFetch = (async () =>
    new Response(
      JSON.stringify({
        type: 'https://restaurant-os.dev/problems/http-429',
        title: 'Too Many Requests',
        status: 429,
        detail: 'Quota excedida',
        requestId: 'req-1',
        code: 'PARTNER_API_QUOTA_EXCEEDED',
        limit: 100,
        remaining: 0,
      }),
      {
        status: 429,
        headers: { 'Content-Type': 'application/problem+json; charset=utf-8' },
      },
    )) as typeof fetch;
  const limited = new PartnerOsClient({
    baseUrl: 'https://partners.example.test/api',
    apiKey,
    fetch: problemFetch,
  });
  let problem: PartnerOsApiError | null = null;
  try {
    await limited.branches();
  } catch (error) {
    if (error instanceof PartnerOsApiError) problem = error;
  }
  assert(problem?.status === 429, 'problem+json status was not parsed');
  assert(problem?.message === 'Quota excedida', 'problem detail was not parsed');
  assert(problem?.requestId === 'req-1', 'problem requestId was not parsed');
  assert(
    problem?.problem.code === 'PARTNER_API_QUOTA_EXCEEDED',
    'problem extension code was not parsed',
  );

  let insecureRejected = false;
  try {
    new PartnerOsClient({
      baseUrl: 'http://partners.example.test/api',
      apiKey,
      fetch: fetcher,
    });
  } catch (error) {
    insecureRejected = error instanceof TypeError;
  }
  assert(insecureRejected, 'remote plaintext HTTP was accepted');
}

await main();
