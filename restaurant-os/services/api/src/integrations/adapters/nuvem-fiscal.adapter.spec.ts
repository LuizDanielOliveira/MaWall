import {
  IntegrationAdapterError,
  type HttpRequest,
  type HttpResponse,
  type IntegrationHttpTransport,
} from '../contracts/integration-adapter';
import {
  NUVEM_FISCAL_MAX_DOCUMENT_IDS,
  NUVEM_FISCAL_ENDPOINTS,
  NuvemFiscalAdapter,
} from './nuvem-fiscal.adapter';

const VALID_ACCESS_KEY = '12345678901234567890123456789012345678901234';

describe('NuvemFiscalAdapter', () => {
  const context = {
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    connectionId: 'connection-1',
    secretRef: 'secret://nuvem/fiscal',
    config: {
      environment: 'sandbox',
      clientId: 'client-id',
      documentIds: ['nfce-1'],
    },
  };

  it('uses client_credentials and only performs a read-only NFC-e query', async () => {
    const secrets = { resolve: jest.fn().mockResolvedValue('client-secret') };
    const requests: HttpRequest[] = [];
    const responses: HttpResponse[] = [
      { status: 200, body: { access_token: 'token', expires_in: 3600 } },
      {
        status: 200,
        body: authorizedDocument(),
      },
      {
        status: 200,
        body: authorizedDocument(),
      },
    ];
    const http: IntegrationHttpTransport = {
      request: jest.fn((request: HttpRequest) => {
        requests.push(request);
        return Promise.resolve(responses[requests.length - 1]);
      }),
    };
    const adapter = new NuvemFiscalAdapter(secrets, http);
    const page = await adapter.pull(context, {
      stream: 'fiscal-documents',
      cursor: null,
      limit: 10,
    });

    expect(secrets.resolve).toHaveBeenCalledWith('secret://nuvem/fiscal', {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'nuvem-fiscal',
    });
    expect(requests[0]).toMatchObject({
      method: 'POST',
      url: NUVEM_FISCAL_ENDPOINTS.token,
    });
    expect(requests[0].body).toContain('grant_type=client_credentials');
    expect(requests[1]).toMatchObject({
      method: 'GET',
      url: `${NUVEM_FISCAL_ENDPOINTS.sandbox}/nfce/nfce-1`,
    });
    expect(page.records[0]).toMatchObject({
      entityType: 'FISCAL_DOCUMENT',
      externalId: 'nfce-1',
      payload: { status: 'AUTHORIZED', totalCents: 4250 },
    });

    await adapter.pull(context, {
      stream: 'fiscal-documents',
      cursor: null,
      limit: 10,
    });
    expect(
      requests.filter(
        (request) => request.url === NUVEM_FISCAL_ENDPOINTS.token,
      ),
    ).toHaveLength(1);
    expect(secrets.resolve).toHaveBeenCalledTimes(1);
  });

  it('stays disabled when a secret resolver is absent', async () => {
    const adapter = new NuvemFiscalAdapter(undefined, {
      request: jest.fn(),
    });
    await expect(adapter.testConnection(context)).rejects.toMatchObject({
      code: 'NUVEM_FISCAL_CREDENTIALS_DISABLED',
    } satisfies Partial<IntegrationAdapterError>);
  });

  it('rejects production before resolving credentials or performing HTTP', async () => {
    const secrets = { resolve: jest.fn() };
    const http = { request: jest.fn() };
    const adapter = new NuvemFiscalAdapter(secrets, http);
    await expect(
      adapter.testConnection({
        ...context,
        config: { ...context.config, environment: 'production' },
      }),
    ).rejects.toMatchObject({
      code: 'NUVEM_FISCAL_PRODUCTION_DISABLED',
    } satisfies Partial<IntegrationAdapterError>);
    expect(secrets.resolve).not.toHaveBeenCalled();
    expect(http.request).not.toHaveBeenCalled();
  });

  it('rejects an oversized document id before OAuth', async () => {
    const secrets = { resolve: jest.fn() };
    const http = { request: jest.fn() };
    const adapter = new NuvemFiscalAdapter(secrets, http);
    await expect(
      adapter.pull(
        {
          ...context,
          config: { ...context.config, documentIds: ['x'.repeat(192)] },
        },
        { stream: 'fiscal-documents', cursor: null, limit: 1 },
      ),
    ).rejects.toMatchObject({
      code: 'INTEGRATION_PROVIDER_CONFIG_INVALID',
    } satisfies Partial<IntegrationAdapterError>);
    expect(secrets.resolve).not.toHaveBeenCalled();
    expect(http.request).not.toHaveBeenCalled();
  });

  it('caps the manual snapshot at the executable one-thousand document baseline', async () => {
    const secrets = { resolve: jest.fn() };
    const http = { request: jest.fn() };
    const adapter = new NuvemFiscalAdapter(secrets, http);
    const documentIds = Array.from(
      { length: NUVEM_FISCAL_MAX_DOCUMENT_IDS + 1 },
      (_, index) => `nfce-${index}`,
    );

    await expect(
      adapter.pull(
        { ...context, config: { ...context.config, documentIds } },
        { stream: 'fiscal-documents', cursor: null, limit: 1 },
      ),
    ).rejects.toMatchObject({
      code: 'INTEGRATION_PROVIDER_CONFIG_INVALID',
    } satisfies Partial<IntegrationAdapterError>);
    expect(secrets.resolve).not.toHaveBeenCalled();
    expect(http.request).not.toHaveBeenCalled();
  });

  it('treats a 404 document id as an authoritative snapshot absence', async () => {
    const { adapter, requests } = adapterWithDocumentResponse({
      status: 404,
      body: { message: 'not found' },
    });

    await expect(
      adapter.pull(context, {
        stream: 'fiscal-documents',
        cursor: null,
        limit: 10,
      }),
    ).resolves.toMatchObject({ records: [], nextCursor: null });
    expect(requests[1]).toMatchObject({
      method: 'GET',
      url: `${NUVEM_FISCAL_ENDPOINTS.sandbox}/nfce/nfce-1`,
    });
  });

  it('rejects a successful response whose body is not a JSON object', async () => {
    const { adapter } = adapterWithDocumentResponse({
      status: 200,
      body: 'not-json-object',
    });

    await expect(
      adapter.pull(context, {
        stream: 'fiscal-documents',
        cursor: null,
        limit: 10,
      }),
    ).rejects.toMatchObject({
      code: 'NUVEM_FISCAL_RESPONSE_INVALID',
      retryable: false,
    } satisfies Partial<IntegrationAdapterError>);
  });

  it.each([
    ['absent', { status: 'autorizada' }],
    ['different', { id: 'nfce-from-another-request', status: 'autorizada' }],
  ])(
    'rejects a successful response with an %s document id',
    async (_case, body) => {
      const { adapter } = adapterWithDocumentResponse({ status: 200, body });

      await expect(
        adapter.pull(context, {
          stream: 'fiscal-documents',
          cursor: null,
          limit: 10,
        }),
      ).rejects.toMatchObject({
        code: 'NUVEM_FISCAL_RESPONSE_INVALID',
        retryable: false,
      } satisfies Partial<IntegrationAdapterError>);
    },
  );

  it('rejects a successful response without a document status', async () => {
    const { adapter } = adapterWithDocumentResponse({
      status: 200,
      body: { id: 'nfce-1' },
    });

    await expect(
      adapter.pull(context, {
        stream: 'fiscal-documents',
        cursor: null,
        limit: 10,
      }),
    ).rejects.toMatchObject({
      code: 'NUVEM_FISCAL_RESPONSE_INVALID',
      retryable: false,
    } satisfies Partial<IntegrationAdapterError>);
  });

  it('rejects status strings that only contain a known status as a substring', async () => {
    const { adapter } = adapterWithDocumentResponse({
      status: 200,
      body: authorizedDocument({ status: 'nao-autorizada' }),
    });

    await expect(
      adapter.pull(context, {
        stream: 'fiscal-documents',
        cursor: null,
        limit: 10,
      }),
    ).rejects.toMatchObject({
      code: 'NUVEM_FISCAL_RESPONSE_INVALID',
    } satisfies Partial<IntegrationAdapterError>);
  });

  it('preserves the official provider error status without fabricating a fiscal rejection', async () => {
    const { adapter } = adapterWithDocumentResponse({
      status: 200,
      body: { id: 'nfce-1', status: 'erro' },
    });

    const page = await adapter.pull(context, {
      stream: 'fiscal-documents',
      cursor: null,
      limit: 10,
    });
    expect(page.records).toHaveLength(1);
    expect(page.records[0]?.payload.status).toBe('UNKNOWN');
    expect(page.records[0]?.payload.providerStatus).toBe('erro');
  });

  it.each([401, 403])(
    'renews a rejected token once after HTTP %s and retries the same read',
    async (status) => {
      const { adapter, requests, secrets } = adapterWithResponses([
        tokenResponse('stale-token', 3_600),
        { status, body: { message: 'expired' } },
        tokenResponse('fresh-token', 3_600),
        { status: 200, body: authorizedDocument() },
      ]);

      const page = await adapter.pull(context, {
        stream: 'fiscal-documents',
        cursor: null,
        limit: 10,
      });
      expect(page.records).toHaveLength(1);
      expect(page.records[0]?.externalId).toBe('nfce-1');
      expect(page.records[0]?.payload.status).toBe('AUTHORIZED');
      expect(tokenRequests(requests)).toHaveLength(2);
      expect(documentRequests(requests).map(authHeader)).toEqual([
        'Bearer stale-token',
        'Bearer fresh-token',
      ]);
      expect(secrets.resolve).toHaveBeenCalledTimes(2);
    },
  );

  it('never retries authorization more than once for one document read', async () => {
    const { adapter, requests } = adapterWithResponses([
      tokenResponse('stale-token', 3_600),
      { status: 401, body: null },
      tokenResponse('still-rejected-token', 3_600),
      { status: 403, body: null },
    ]);

    await expect(
      adapter.pull(context, {
        stream: 'fiscal-documents',
        cursor: null,
        limit: 10,
      }),
    ).rejects.toMatchObject({
      code: 'NUVEM_FISCAL_AUTH_FAILED',
      retryable: false,
    } satisfies Partial<IntegrationAdapterError>);
    expect(tokenRequests(requests)).toHaveLength(2);
    expect(documentRequests(requests)).toHaveLength(2);
  });

  it('does not reuse a token inside the safety window beyond its provider TTL', async () => {
    const { adapter, requests } = adapterWithResponses([
      tokenResponse('short-token', 10),
      { status: 200, body: authorizedDocument() },
      tokenResponse('next-token', 10),
      { status: 200, body: authorizedDocument() },
    ]);

    await adapter.pull(context, {
      stream: 'fiscal-documents',
      cursor: null,
      limit: 10,
    });
    await adapter.pull(context, {
      stream: 'fiscal-documents',
      cursor: null,
      limit: 10,
    });

    expect(tokenRequests(requests)).toHaveLength(2);
    expect(documentRequests(requests).map(authHeader)).toEqual([
      'Bearer short-token',
      'Bearer next-token',
    ]);
  });

  it('forces a real read-only document probe during testConnection even with a cached token', async () => {
    const { adapter, requests } = adapterWithResponses([
      tokenResponse('pull-token', 3_600),
      { status: 200, body: authorizedDocument() },
      tokenResponse('health-token', 3_600),
      { status: 200, body: authorizedDocument() },
    ]);
    await adapter.pull(context, {
      stream: 'fiscal-documents',
      cursor: null,
      limit: 10,
    });

    await expect(adapter.testConnection(context)).resolves.toMatchObject({
      ok: true,
      details: { documentProbe: 'FOUND' },
    });
    expect(tokenRequests(requests)).toHaveLength(2);
    expect(documentRequests(requests).map(authHeader)).toEqual([
      'Bearer pull-token',
      'Bearer health-token',
    ]);
  });

  it.each([
    ['reference', { referencia: 123 }],
    ['access key', { chave: 'not-a-44-digit-access-key' }],
    ['series', { serie: 1.5 }],
    ['number', { numero: {} }],
    ['total', { valor_total: 'not-money' }],
    ['issued timestamp', { data_emissao: 'not-a-date' }],
    ['created timestamp', { created_at: 'not-a-date' }],
    ['cancellation timestamp', { data_cancelamento: 123 }],
  ])('rejects a present but invalid %s field', async (_field, override) => {
    const { adapter } = adapterWithDocumentResponse({
      status: 200,
      body: { id: 'nfce-1', status: 'pendente', ...override },
    });

    await expect(
      adapter.pull(context, {
        stream: 'fiscal-documents',
        cursor: null,
        limit: 10,
      }),
    ).rejects.toMatchObject({
      code: 'NUVEM_FISCAL_RESPONSE_INVALID',
      retryable: false,
    } satisfies Partial<IntegrationAdapterError>);
  });

  it.each([
    ['access key', { chave: undefined }],
    ['issued timestamp', { data_emissao: undefined }],
    ['total', { valor_total: undefined }],
  ])(
    'rejects an authorized document without its minimum %s',
    async (_field, override) => {
      const { adapter } = adapterWithDocumentResponse({
        status: 200,
        body: authorizedDocument(override),
      });

      await expect(
        adapter.pull(context, {
          stream: 'fiscal-documents',
          cursor: null,
          limit: 10,
        }),
      ).rejects.toMatchObject({
        code: 'NUVEM_FISCAL_RESPONSE_INVALID',
        retryable: false,
      } satisfies Partial<IntegrationAdapterError>);
    },
  );
});

function adapterWithDocumentResponse(documentResponse: HttpResponse) {
  return adapterWithResponses([
    tokenResponse('token', 3_600),
    documentResponse,
  ]);
}

function adapterWithResponses(responses: HttpResponse[]) {
  const secrets = { resolve: jest.fn().mockResolvedValue('client-secret') };
  const requests: HttpRequest[] = [];
  const http: IntegrationHttpTransport = {
    request: jest.fn((request: HttpRequest) => {
      requests.push(request);
      const response = responses[requests.length - 1];
      if (!response) throw new Error('Unexpected HTTP request in adapter test');
      return Promise.resolve(response);
    }),
  };
  return {
    adapter: new NuvemFiscalAdapter(secrets, http),
    requests,
    secrets,
  };
}

function tokenResponse(accessToken: string, expiresIn: number): HttpResponse {
  return {
    status: 200,
    body: { access_token: accessToken, expires_in: expiresIn },
  };
}

function authorizedDocument(overrides: Record<string, unknown> = {}) {
  return {
    id: 'nfce-1',
    referencia: 'order-1',
    status: 'autorizada',
    created_at: '2026-07-14T11:59:00.000Z',
    data_emissao: '2026-07-14T12:00:00.000Z',
    chave: VALID_ACCESS_KEY,
    serie: 1,
    numero: 42,
    valor_total: 42.5,
    ...overrides,
  };
}

function tokenRequests(requests: HttpRequest[]) {
  return requests.filter(
    (request) => request.url === NUVEM_FISCAL_ENDPOINTS.token,
  );
}

function documentRequests(requests: HttpRequest[]) {
  return requests.filter((request) => request.method === 'GET');
}

function authHeader(request: HttpRequest) {
  return request.headers?.Authorization;
}
