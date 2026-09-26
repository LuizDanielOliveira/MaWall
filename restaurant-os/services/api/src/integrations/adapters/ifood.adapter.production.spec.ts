import { ConfigService } from '@nestjs/config';
import { IfoodAdapter } from './ifood.adapter';
import { InMemoryIfoodOrderReadStore } from '../ifood-order-read-ledger';
import {
  assertIfoodOrdersRequest,
  type IfoodProductionAuthorization,
} from '../ifood-production-policy';
import type {
  AdapterContext,
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
  IntegrationSecretResolver,
} from '../contracts/integration-adapter';

/**
 * RAMOS QUE SO EXISTEM COM NODE_ENV=production.
 *
 * O wizard de homologacao do Portal roda contra o app de TESTE, fora de
 * producao: a rodada de 22/09/2026 (60/60) nao exercitou nada daqui. Estes
 * ramos so tinham a prova da politica (`ifood-production-policy.spec.ts`,
 * que nega antes do fio); faltava provar o que o adapter faz DEPOIS que a
 * politica deixa passar:
 *
 *   1. `pollEvents` manda `x-polling-merchants` com a loja da conexao (a
 *      allowlist real recusaria outra) e DESCARTA evento de outro merchant —
 *      ou sem merchant — em vez de entrega-lo ao sync;
 *   2. `fetchOrder` (via `pull`) recusa com
 *      `IFOOD_PRODUCTION_ORDER_MERCHANT_MISMATCH` um detalhe cujo
 *      `merchant.id` nao e a loja da conexao, e aceita o que e.
 *
 * "Producao" aqui e o mesmo mecanismo do adapter: `ConfigService.get(
 * 'NODE_ENV')`, injetado — nunca `process.env` do processo de teste.
 */
type StubResponse = { status: number; body?: unknown };

const MERCHANT = 'merchant-1';

const context: AdapterContext = {
  tenantId: 't1',
  branchId: 'b1',
  connectionId: 'conn-1',
  executionRevision: 3,
  adapterVersion: 1,
  secretRef: 'secret-1',
  config: { merchantId: MERCHANT, clientId: 'cid' },
};

const TOKEN_OK: StubResponse = {
  status: 200,
  body: { accessToken: 'tok', expiresIn: 3600 },
};

function buildProductionAdapter(responses: Record<string, StubResponse[]>) {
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
  // A allowlist REAL de transporte, com a loja da conexao: o que a politica
  // de producao aplica depois de conferir grant e credencial. Um header de
  // polling com outra loja nao chegaria ao fio.
  const assertRequest = jest.fn(
    (_ctx: AdapterContext, _credentials: unknown, input: HttpRequest) => {
      assertIfoodOrdersRequest(input, MERCHANT);
      return Promise.resolve();
    },
  );
  const authorization: IfoodProductionAuthorization = { assertRequest };
  const adapter = new IfoodAdapter(
    secrets,
    transport,
    undefined,
    new ConfigService({ NODE_ENV: 'production' }),
    new InMemoryIfoodOrderReadStore(),
    authorization,
  );
  return { adapter, calls, assertRequest };
}

describe('iFood adapter — ramos de producao (NODE_ENV=production por ConfigService)', () => {
  const eventsOfThreeMerchants = [
    { id: 'evt-own', code: 'PLC', orderId: 'order-own', merchantId: MERCHANT },
    { id: 'evt-other', code: 'PLC', orderId: 'order-other', merchantId: 'm-2' },
    { id: 'evt-none', code: 'PLC', orderId: 'order-none' },
  ];

  it('pollEvents forca x-polling-merchants com a loja da conexao e descarta evento de outro merchant', async () => {
    const { adapter, calls, assertRequest } = buildProductionAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [{ status: 200, body: eventsOfThreeMerchants }],
    });

    const events = await adapter.pollEvents(context);

    // Toda chamada passou pela politica — inclusive a do token.
    expect(assertRequest).toHaveBeenCalledTimes(2);
    const poll = calls.find((call) => call.url.includes('events:polling'));
    expect(
      (poll?.headers as Record<string, string>)['x-polling-merchants'],
    ).toBe(MERCHANT);
    // So o evento da propria loja sobrevive; sem merchantId tambem cai.
    expect(events.map((event) => event.id)).toEqual(['evt-own']);
    expect(events[0].merchantId).toBe(MERCHANT);
  });

  it('fora de producao os mesmos eventos chegam inteiros (o filtro e de producao)', async () => {
    const request = jest.fn((input: HttpRequest): Promise<HttpResponse> =>
      Promise.resolve(
        input.url.includes('/oauth/token')
          ? { status: TOKEN_OK.status, body: TOKEN_OK.body }
          : { status: 200, body: eventsOfThreeMerchants },
      ),
    );
    const adapter = new IfoodAdapter(
      {
        resolve: jest
          .fn()
          .mockResolvedValue('{"clientId":"cid","clientSecret":"cs"}'),
      },
      { request },
      undefined,
      new ConfigService({ NODE_ENV: 'test' }),
    );

    const events = await adapter.pollEvents(context);

    expect(events.map((event) => event.id)).toEqual([
      'evt-own',
      'evt-other',
      'evt-none',
    ]);
  });

  it('fetchOrder recusa com IFOOD_PRODUCTION_ORDER_MERCHANT_MISMATCH o detalhe de outra loja', async () => {
    const { adapter, calls } = buildProductionAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [
        {
          status: 200,
          body: [
            {
              id: 'evt-1',
              code: 'PLC',
              orderId: 'order-1',
              merchantId: MERCHANT,
            },
          ],
        },
      ],
      '/order/v1.0/orders/order-1': [
        {
          status: 200,
          body: {
            id: 'order-1',
            displayId: '#1',
            createdAt: '2026-09-25T21:00:00Z',
            merchant: { id: 'm-2', name: 'Loja do vizinho' },
            total: { orderAmount: 10 },
            items: [{ name: 'Item', quantity: 1, unitPrice: 10 }],
          },
        },
      ],
    });

    await expect(
      adapter.pull(context, { stream: 'orders', cursor: null, limit: 50 }),
    ).rejects.toMatchObject({
      code: 'IFOOD_PRODUCTION_ORDER_MERCHANT_MISMATCH',
      neverDispatched: true,
    });
    // O detalhe FOI lido (a recusa e sobre o corpo, nao sobre o transporte).
    expect(
      calls.some((call) => call.url.includes('/order/v1.0/orders/order-1')),
    ).toBe(true);
  });

  it.each([
    ['sem merchant no corpo', {}],
    ['merchant sem id', { merchant: { name: 'Sem id' } }],
  ])(
    'fetchOrder recusa o detalhe %s (merchant ausente nunca e "a propria loja")',
    async (_label, merchantShape) => {
      const { adapter } = buildProductionAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              {
                id: 'evt-1',
                code: 'PLC',
                orderId: 'order-1',
                merchantId: MERCHANT,
              },
            ],
          },
        ],
        '/order/v1.0/orders/order-1': [
          {
            status: 200,
            body: {
              id: 'order-1',
              createdAt: '2026-09-25T21:00:00Z',
              ...merchantShape,
              items: [],
            },
          },
        ],
      });

      await expect(
        adapter.pull(context, { stream: 'orders', cursor: null, limit: 50 }),
      ).rejects.toMatchObject({
        code: 'IFOOD_PRODUCTION_ORDER_MERCHANT_MISMATCH',
      });
    },
  );

  it('fetchOrder aceita o detalhe cujo merchant.id e a loja da conexao', async () => {
    const { adapter } = buildProductionAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [
        {
          status: 200,
          body: [
            {
              id: 'evt-1',
              code: 'PLC',
              orderId: 'order-1',
              merchantId: MERCHANT,
            },
          ],
        },
      ],
      '/order/v1.0/orders/order-1': [
        {
          status: 200,
          body: {
            id: 'order-1',
            displayId: '#1',
            createdAt: '2026-09-25T21:00:00Z',
            merchant: { id: MERCHANT, name: 'Loja propria' },
            total: { orderAmount: 10 },
            items: [{ name: 'Item', quantity: 1, unitPrice: 10 }],
          },
        },
      ],
    });

    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 50,
    });

    expect(page.records.map((record) => record.externalId)).toEqual([
      'order-1',
    ]);
    expect(page.acknowledgeTokens).toEqual(['evt-1']);
  });
});
