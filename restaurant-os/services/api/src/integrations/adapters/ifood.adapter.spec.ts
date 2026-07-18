import { IfoodAdapter } from './ifood.adapter';
import type { AdapterContext } from '../contracts/integration-adapter';

type StubResponse = { status: number; body?: unknown };

function buildAdapter(responses: Record<string, StubResponse[]>) {
  const calls: Array<{ method: string; url: string; headers?: unknown }> = [];
  const transport = {
    request: jest.fn(async (input: { method: string; url: string; headers?: unknown }) => {
      calls.push(input);
      const key = Object.keys(responses).find((entry) =>
        input.url.includes(entry),
      );
      const queue = key ? responses[key] : undefined;
      if (!queue || queue.length === 0) {
        throw new Error(`sem stub para ${input.url}`);
      }
      const next = queue.length > 1 ? queue.shift()! : queue[0];
      return { status: next.status, body: next.body, headers: {} };
    }),
  };
  const secrets = {
    resolve: jest
      .fn()
      .mockResolvedValue('{"clientId":"cid","clientSecret":"cs"}'),
  };
  const adapter = new IfoodAdapter(secrets as never, transport as never);
  return { adapter, calls, transport, secrets };
}

const context: AdapterContext = {
  tenantId: 't1',
  branchId: 'b1',
  connectionId: 'conn-1',
  secretRef: 'secret-1',
  config: { merchantId: 'merchant-1' },
};

const TOKEN_OK: StubResponse = {
  status: 200,
  body: { accessToken: 'tok', expiresIn: 3600 },
};

describe('M2 — adapter iFood (espelho read-only de pedidos)', () => {
  it('polling 204 = página vazia, nunca erro', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [{ status: 204 }],
    });
    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 50,
    });
    expect(page.records).toEqual([]);
  });

  it('evento de pedido vira registro canônico ORDER com itens e total', async () => {
    const { adapter, calls } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [
        {
          status: 200,
          body: [
            { code: 'PLC', orderId: 'order-1' },
            { code: 'KEEPALIVE' },
          ],
        },
      ],
      '/order/v1.0/orders/order-1': [
        {
          status: 200,
          body: {
            id: 'order-1',
            displayId: '#1234',
            createdAt: '2026-07-18T21:00:00Z',
            orderStatus: 'PLC',
            total: { orderAmount: 59.9 },
            items: [{ name: 'Combo', quantity: 2, unitPrice: 29.95 }],
          },
        },
      ],
    });

    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 50,
    });

    expect(page.records).toHaveLength(1);
    const record = page.records[0];
    expect(record.entityType).toBe('ORDER');
    expect(record.externalId).toBe('order-1');
    expect(record.reference).toBe('#1234');
    const payload = record.payload as Record<string, unknown>;
    expect(payload.status).toBe('PLACED');
    expect(payload.totalCents).toBe(5990);
    expect(payload.itemCount).toBe(1);

    // O polling carrega o merchant no header dedicado.
    const poll = calls.find((call) => call.url.includes('events:polling'));
    expect(
      (poll?.headers as Record<string, string>)['x-polling-merchants'],
    ).toBe('merchant-1');
  });

  it('pedido 404 é ignorado (evento atrasado) sem derrubar a página', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [
        { status: 200, body: [{ code: 'CAN', orderId: 'order-x' }] },
      ],
      '/order/v1.0/orders/order-x': [{ status: 404 }],
    });
    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 10,
    });
    expect(page.records).toEqual([]);
  });

  it('sem merchantId na conexão, recusa com código claro', async () => {
    const { adapter } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
    await expect(
      adapter.pull(
        { ...context, config: {} },
        { stream: 'orders', cursor: null, limit: 10 },
      ),
    ).rejects.toThrow('merchantId');
  });

  it('sem credenciais configuradas, falha com degradação clara', async () => {
    const adapter = new IfoodAdapter(undefined, undefined);
    await expect(
      adapter.pull(
        { ...context, secretRef: null },
        { stream: 'orders', cursor: null, limit: 10 },
      ),
    ).rejects.toThrow('Credenciais iFood');
  });

  it('token é cacheado entre pulls (uma autenticação para dois pollings)', async () => {
    const { adapter, transport } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [{ status: 204 }, { status: 204 }],
    });
    await adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 });
    await adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 });
    const tokenCalls = transport.request.mock.calls.filter(([input]) =>
      (input as { url: string }).url.includes('/oauth/token'),
    );
    expect(tokenCalls).toHaveLength(1);
  });
});
