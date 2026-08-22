import { IfoodAdapter } from './ifood.adapter';
import {
  IntegrationAdapterError,
  type AdapterContext,
  type HttpRequest,
  type HttpResponse,
  type IntegrationHttpTransport,
  type IntegrationSecretResolver,
} from '../contracts/integration-adapter';
import {
  IfoodMisuseMetricsRecorder,
  type IfoodRequestObservation,
} from '../ifood-misuse-metrics';

/**
 * O que este spec prende: TODA chamada do adapter ao parceiro passa pelo
 * gravador de uso indevido com a conexao certa — polling, detalhe do pedido
 * (que e o que a politica conta por pedido), o ack e o token — e o gravador
 * e um observador: nao muda resposta, nao engole erro, e a propria falha
 * dele nao derruba a chamada. Sem gravador, o adapter e o de sempre.
 */
type StubResponse = { status: number; body?: unknown };

function buildAdapter(
  responses: Record<string, StubResponse[]>,
  sink?: { record(observation: IfoodRequestObservation): void },
) {
  const calls: HttpRequest[] = [];
  const request = jest.fn((input: HttpRequest): Promise<HttpResponse> => {
    calls.push(input);
    const key = Object.keys(responses).find((entry) =>
      input.url.includes(entry),
    );
    const queue = key ? responses[key] : undefined;
    if (!queue || queue.length === 0) {
      return Promise.reject(new Error(`sem stub para ${input.url}`));
    }
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    return Promise.resolve({ status: next.status, body: next.body });
  });
  const transport: IntegrationHttpTransport = { request };
  const secrets: IntegrationSecretResolver = {
    resolve: jest
      .fn()
      .mockResolvedValue('{"clientId":"cid","clientSecret":"cs"}'),
  };
  const adapter = new IfoodAdapter(secrets, transport, sink);
  adapter.orderDetailRetryDelayMs = 0;
  return { adapter, calls, request };
}

const context: AdapterContext = {
  tenantId: 't1',
  branchId: 'b1',
  connectionId: 'conn-misuse',
  secretRef: 'secret-1',
  config: { merchantId: 'merchant-1' },
};

const TOKEN_OK: StubResponse = {
  status: 200,
  body: { accessToken: 'tok', expiresIn: 3600 },
};

const ORDER = (id: string) => ({
  id,
  displayId: '1234',
  createdAt: '2026-08-22T12:00:00Z',
  items: [],
  total: { orderAmount: 10 },
});

describe('IfoodAdapter x gravador de uso indevido', () => {
  it('records the polling and each order-detail read under the connection id', async () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const { adapter, calls } = buildAdapter(
      {
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              { id: 'ev-1', code: 'PLC', orderId: 'ord-1' },
              { id: 'ev-2', code: 'PLC', orderId: 'ord-2' },
            ],
          },
        ],
        '/orders/ord-1': [{ status: 200, body: ORDER('ord-1') }],
        '/orders/ord-2': [{ status: 404 }],
      },
      recorder,
    );

    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 50,
    });
    expect(page.records.map((record) => record.externalId)).toEqual(['ord-1']);

    const snapshot = recorder.snapshot('conn-misuse');
    expect(snapshot.sampled).toBe(true);
    expect(snapshot.families.polling).toMatchObject({ requests: 1, ok: 1 });
    expect(snapshot.ack.eventsReceived).toBe(2);
    // ord-1: 1 leitura; ord-2: 404 + 3 releituras em backoff curto = 4.
    expect(snapshot.families['order-detail']).toMatchObject({
      requests: 5,
      ok: 1,
      errors4xx: 4,
      status404: 4,
    });
    expect(snapshot.orderDetail.topOrders).toEqual([
      { orderId: 'ord-2', reads: 4 },
      { orderId: 'ord-1', reads: 1 },
    ]);
    // O token tambem passa pelo gravador (familia `other`).
    expect(snapshot.families.other).toMatchObject({ requests: 1, ok: 1 });
    // Nada alem do que o transporte realmente fez.
    expect(snapshot.totals.requests).toBe(calls.length);
    expect(recorder.connectionIds()).toEqual(['conn-misuse']);
  });

  it('records the acknowledgment with the number of ids it confirmed', async () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const { adapter } = buildAdapter(
      {
        '/oauth/token': [TOKEN_OK],
        '/events/acknowledgment': [{ status: 202 }],
      },
      recorder,
    );
    const outcome = await adapter.sendCommand(context, {
      type: 'ACKNOWLEDGE_EVENTS',
      externalId: 'batch',
      idempotencyKey: 'ack-1',
      payload: { eventIds: ['ev-1', 'ev-2', 'ev-3'] },
    } as never);
    expect(outcome.kind).toBe('SUCCESS');
    const snapshot = recorder.snapshot('conn-misuse');
    expect(snapshot.families.ack).toMatchObject({ requests: 1, ok: 1 });
    expect(snapshot.ack.eventsAcknowledged).toBe(3);
  });

  it('keeps the response and the error untouched, and records a transport failure as status 0', async () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const request = jest
      .fn<Promise<HttpResponse>, [HttpRequest]>()
      .mockResolvedValueOnce({
        status: 200,
        body: { accessToken: 'tok', expiresIn: 3600 },
      })
      .mockRejectedValueOnce(new Error('socket hang up'));
    const adapter = new IfoodAdapter(
      {
        resolve: jest
          .fn()
          .mockResolvedValue('{"clientId":"a","clientSecret":"b"}'),
      },
      { request },
      recorder,
    );
    await expect(adapter.pollEvents(context)).rejects.toThrow('socket hang up');
    const snapshot = recorder.snapshot('conn-misuse');
    expect(snapshot.families.polling).toMatchObject({
      requests: 1,
      transportFailures: 1,
      errorRatePct: null,
    });
  });

  it('does not record a pre-flight rejection (the partner never saw it)', async () => {
    const recorder = new IfoodMisuseMetricsRecorder();
    const request = jest
      .fn<Promise<HttpResponse>, [HttpRequest]>()
      .mockResolvedValueOnce({
        status: 200,
        body: { accessToken: 'tok', expiresIn: 3600 },
      })
      .mockRejectedValueOnce(
        new IntegrationAdapterError(
          'RATE_LIMIT_EMBARGO',
          'embargo',
          true,
          true,
        ),
      );
    const adapter = new IfoodAdapter(
      {
        resolve: jest
          .fn()
          .mockResolvedValue('{"clientId":"a","clientSecret":"b"}'),
      },
      { request },
      recorder,
    );
    await expect(adapter.pollEvents(context)).rejects.toThrow('embargo');
    expect(recorder.snapshot('conn-misuse').families.polling.requests).toBe(0);
  });

  it('never lets the recorder break the call it observes', async () => {
    const { adapter } = buildAdapter(
      {
        '/oauth/token': [TOKEN_OK],
        'events:polling': [{ status: 204 }],
      },
      {
        record: () => {
          throw new Error('gravador quebrado');
        },
      },
    );
    await expect(adapter.pollEvents(context)).resolves.toEqual([]);
  });

  it('is the same adapter without a recorder', async () => {
    const { adapter, calls } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [{ status: 204 }],
    });
    await expect(adapter.pollEvents(context)).resolves.toEqual([]);
    expect(calls).toHaveLength(2);
  });
});
