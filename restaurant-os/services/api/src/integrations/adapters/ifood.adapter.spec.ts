import sharp from 'sharp';
import { createHmac } from 'node:crypto';
import type { ProviderCommandType } from '@prisma/client';
import {
  CATALOG_BATCH_POLL_BACKOFF_MS,
  CATALOG_BATCH_POLL_MAX_WAIT_MS,
  CATALOG_SNAPSHOT_CACHE_TTL_MS,
  IFOOD_EXTERNAL_ORDER_EVIDENCE,
  IFOOD_REVIEW_PAGE_SIZE_MAX,
  IFOOD_SETTLEMENT_ITEM_FIELDS,
  IfoodAdapter,
  ifoodReadFailureKind,
  ORDER_DETAIL_404_GIVE_UP_MS,
  ORDER_DETAIL_404_POLL_BACKOFF_MS,
  ORDER_DETAIL_UNAVAILABLE_CODE,
  assignDriverBody,
  buildShippingExternalOrderPayload,
  describeReviewError,
  parseReview,
  parseReviewSummary,
  IFOOD_IMMEDIATE_DELIVERY_ASSUMED_MS,
  IFOOD_ORDER_READ_BUDGET_CODE,
  IFOOD_ORDER_STALE_AFTER_DELIVERY_MS,
  IFOOD_ORDER_WINDOW_EXPIRED_CODE,
  IFOOD_PULL_READ_BUDGET_MS,
  IFOOD_SLOW_CALL_THRESHOLD_MS,
  ifoodTokenRefreshMarginMs,
  isOutsidePartnerOrderWindow,
  resolveOrderDeliveryInstant,
} from './ifood.adapter';
import {
  IFOOD_ORDER_DETAIL_READ_BUDGET,
  InMemoryIfoodOrderReadStore,
} from '../ifood-order-read-ledger';
import { INTEGRATION_HTTP_DEFAULT_TIMEOUT_MS } from './fetch-http.transport';
import { IntegrationAdapterError } from '../contracts/integration-adapter';
import { IfoodProductionDenied } from '../ifood-production-policy';
import type {
  AdapterContext,
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
  IntegrationSecretResolver,
} from '../contracts/integration-adapter';

/**
 * Os comandos REPORT_* entram no enum `ProviderCommandType` pela migration
 * `channel_logistics_and_finance_v2`; antes de o client Prisma regenerar o
 * literal nao pertence ao tipo. O cast duplo mantem o spec compilando nos
 * dois momentos — depois da migration ele vira no-op.
 */
const commandType = (name: string) => name as unknown as ProviderCommandType;

/** Comandos declarados, como strings — compara sem depender do enum gerado. */
const adapterCommands = () =>
  new IfoodAdapter(undefined, undefined)
    .supportedCommands as unknown as readonly string[];

type StubResponse = { status: number; body?: unknown };

function buildAdapter(responses: Record<string, StubResponse[]>) {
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
  const adapter = new IfoodAdapter(secrets, transport);
  return { adapter, calls, request, secrets };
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
          body: [{ code: 'PLC', orderId: 'order-1' }, { code: 'KEEPALIVE' }],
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
    const payload = record.payload;
    expect(payload.status).toBe('PLACED');
    expect(payload.totalCents).toBe(5990);
    expect(payload.itemCount).toBe(1);

    // O polling carrega o merchant no header dedicado.
    const poll = calls.find((call) => call.url.includes('events:polling'));
    expect(
      (poll?.headers as Record<string, string>)['x-polling-merchants'],
    ).toBe('merchant-1');
  });

  /**
   * 404 no detalhe logo depois do evento e consistencia eventual documentada
   * pelo iFood ("retry com backoff por ate 10 min"). O comportamento antigo
   * — ignorar o pedido E confirmar o evento — era literalmente o "pedido nao
   * chegou ao PDV" (cancelamento 901) que reprova a homologacao.
   */
  describe('detalhe do pedido 404 (consistencia eventual)', () => {
    const recentEvent = {
      id: 'ev-x',
      code: 'PLC',
      orderId: 'order-x',
      createdAt: new Date().toISOString(),
    };

    it('releitura curta resolve: o pedido entra e o evento e confirmado', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [{ status: 200, body: [recentEvent] }],
        '/order/v1.0/orders/order-x': [
          { status: 404 },
          {
            status: 200,
            body: {
              id: 'order-x',
              displayId: '#9',
              merchant: { id: 'merchant-1' },
              total: { orderAmount: 10 },
              items: [{ name: 'X', quantity: 1, unitPrice: 10 }],
            },
          },
        ],
      });
      adapter.orderDetailRetryDelayMs = 0;
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
      expect(page.records).toHaveLength(1);
      expect(page.acknowledgeTokens).toEqual(['ev-x']);
      expect(page.unavailableOrders).toBeUndefined();
      expect(
        calls.filter((call) => call.url.includes('/orders/order-x')),
      ).toHaveLength(2);
    });

    it('404 persistente com evento recente: NAO confirma, o evento volta no proximo polling', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [recentEvent, { id: 'ev-keep', code: 'KEEPALIVE' }],
          },
        ],
        '/order/v1.0/orders/order-x': [{ status: 404 }],
      });
      adapter.orderDetailRetryDelayMs = 0;
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
      expect(page.records).toEqual([]);
      // O KEEPALIVE segue confirmado; so o evento do pedido fica segurado.
      expect(page.acknowledgeTokens).toEqual(['ev-keep']);
      expect(page.unavailableOrders).toEqual([
        expect.objectContaining({
          orderId: 'order-x',
          eventCode: 'PLC',
          expired: false,
        }),
      ]);
    });

    it('segundo polling antes do backoff vencer NAO rele o detalhe (orcamento de 10 consultas) e segue segurando o ack', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [{ status: 200, body: [recentEvent] }],
        '/order/v1.0/orders/order-x': [{ status: 404 }],
      });
      adapter.orderDetailRetryDelayMs = 0;
      const pullOnce = () =>
        adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 });
      await pullOnce();
      const readsAfterFirst = calls.filter((call) =>
        call.url.includes('/orders/order-x'),
      ).length;
      // Primeira vez: leitura + 2 releituras em backoff curto (1 s, 2 s).
      expect(readsAfterFirst).toBe(3);
      const second = await pullOnce();
      const readsAfterSecond = calls.filter((call) =>
        call.url.includes('/orders/order-x'),
      ).length;
      expect(readsAfterSecond).toBe(3);
      expect(second.acknowledgeTokens).toEqual([]);
      expect(second.unavailableOrders?.[0]).toMatchObject({
        orderId: 'order-x',
        expired: false,
      });
    });

    it('404 por mais de 10 min: desiste, confirma o evento e marca expirado para virar pendencia', async () => {
      const staleEvent = {
        ...recentEvent,
        createdAt: new Date(Date.now() - 11 * 60_000).toISOString(),
      };
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [{ status: 200, body: [staleEvent] }],
        '/order/v1.0/orders/order-x': [{ status: 404 }],
      });
      adapter.orderDetailRetryDelayMs = 0;
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
      expect(page.records).toEqual([]);
      expect(page.acknowledgeTokens).toEqual(['ev-x']);
      expect(page.unavailableOrders?.[0]).toMatchObject({
        orderId: 'order-x',
        expired: true,
      });
    });

    /**
     * A-05: o orcamento do iFood e "no maximo 10 consultas ao mesmo pedido".
     * O ciclo inteiro de um 404 persistente — ate desistir — precisa caber
     * nele COM FOLGA, porque os eventos de status de um pedido nao vinculado
     * ainda podem custar um GET cada. O relogio e avancado para vencer cada
     * backoff (30 s, 60 s, 2 min...) e o polling roda ate o adapter desistir.
     */
    it('404 persistente: o ciclo inteiro ate desistir fica em 7 leituras (< 10, com folga)', async () => {
      jest.useFakeTimers();
      try {
        const startMs = Date.parse('2026-08-22T12:00:00.000Z');
        jest.setSystemTime(startMs);
        const event = {
          ...recentEvent,
          createdAt: new Date(startMs).toISOString(),
        };
        const { adapter, calls } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          'events:polling': [{ status: 200, body: [event] }],
          '/order/v1.0/orders/order-x': [{ status: 404 }],
        });
        adapter.orderDetailRetryDelayMs = 0;
        let expired = false;
        let pulls = 0;
        let expiredAtMs = 0;
        while (!expired && pulls < 20) {
          const page = await adapter.pull(context, {
            stream: 'orders',
            cursor: null,
            limit: 10,
          });
          pulls += 1;
          expired = page.unavailableOrders?.[0]?.expired === true;
          if (expired) expiredAtMs = Date.now();
          // O relogio salta EXATAMENTE o backoff dobrado (30 s, 60 s, 2 min,
          // 4 min) para a releitura ser elegivel no polling seguinte — o
          // teste mede LEITURAS, nao espera.
          jest.setSystemTime(
            Date.now() + ORDER_DETAIL_404_POLL_BACKOFF_MS * 2 ** (pulls - 1),
          );
        }
        expect(expired).toBe(true);
        const reads = calls.filter((call) =>
          call.url.includes('/orders/order-x'),
        ).length;
        // 3 no primeiro pull + 1 em cada um dos 4 pollings elegiveis.
        expect(reads).toBe(7);
        expect(reads).toBeLessThan(10);
        // E tudo isso dentro da janela de 10 min da doc do iFood (~7,5 min).
        expect(expiredAtMs - startMs).toBeLessThan(ORDER_DETAIL_404_GIVE_UP_MS);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  /**
   * A-05: evento de STATUS de pedido JA VINCULADO nao rele o detalhe.
   *
   * O detalhe do iFood nao traz status — o evento e a unica fonte — e cada
   * GET conta no orcamento de 10 por pedido. Para pedido que o sync ja
   * vinculou (`knownExternalIds`), CFM/RTP/DSP/CON/CAN viram so evento em
   * `channelEvents` (e sao confirmados); o PLC continua lendo o corpo.
   */
  describe('orcamento de leituras por pedido (knownExternalIds)', () => {
    const ORDER = {
      id: 'order-k',
      displayId: '42',
      items: [{ name: 'X', quantity: 1, unitPrice: 10 }],
      total: { orderAmount: 10 },
    };

    it('PLC de pedido novo = 1 GET de detalhe', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [{ id: 'ev-1', code: 'PLC', orderId: 'order-k' }],
          },
        ],
        '/order/v1.0/orders/order-k': [{ status: 200, body: ORDER }],
      });
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
        knownExternalIds: new Set<string>(),
      });
      expect(page.records).toHaveLength(1);
      expect(
        calls.filter((call) => call.url.includes('/orders/order-k')),
      ).toHaveLength(1);
      expect(page.acknowledgeTokens).toEqual(['ev-1']);
    });

    it('CFM/DSP/CON de pedido conhecido = 0 GET, evento segue em channelEvents e e confirmado', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              {
                id: 'ev-cfm',
                code: 'CFM',
                fullCode: 'CONFIRMED',
                orderId: 'order-k',
              },
              {
                id: 'ev-dsp',
                code: 'DSP',
                fullCode: 'DISPATCHED',
                orderId: 'order-k',
              },
              {
                id: 'ev-con',
                code: 'CON',
                fullCode: 'CONCLUDED',
                orderId: 'order-k',
              },
            ],
          },
        ],
        '/order/v1.0/orders/order-k': [{ status: 200, body: ORDER }],
      });
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
        knownExternalIds: new Set(['order-k']),
      });
      expect(page.records).toEqual([]);
      expect(
        calls.filter((call) => call.url.includes('/orders/order-k')),
      ).toHaveLength(0);
      expect(page.channelEvents.map((event) => event.code)).toEqual([
        'CFM',
        'DSP',
        'CON',
      ]);
      expect(page.acknowledgeTokens).toEqual(['ev-cfm', 'ev-dsp', 'ev-con']);
    });

    it('CFM de pedido NAO conhecido continua relendo o detalhe (o espelho precisa do corpo)', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [{ id: 'ev-cfm', code: 'CFM', orderId: 'order-k' }],
          },
        ],
        '/order/v1.0/orders/order-k': [{ status: 200, body: ORDER }],
      });
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
        knownExternalIds: new Set(['outro-pedido']),
      });
      expect(page.records).toHaveLength(1);
      expect(
        calls.filter((call) => call.url.includes('/orders/order-k')),
      ).toHaveLength(1);
    });

    it('PLC de pedido conhecido (reentrega) ainda le o corpo — e o unico evento com o pedido inteiro', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [{ id: 'ev-1', code: 'PLC', orderId: 'order-k' }],
          },
        ],
        '/order/v1.0/orders/order-k': [{ status: 200, body: ORDER }],
      });
      await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
        knownExternalIds: new Set(['order-k']),
      });
      expect(
        calls.filter((call) => call.url.includes('/orders/order-k')),
      ).toHaveLength(1);
    });
  });

  /**
   * A-17: o prazo da pagina no sync (`withTimeout`) abandonava a promessa,
   * mas a pagina seguia dormindo e lendo por baixo. O `AbortSignal` do
   * `PullRequest` acorda os sleeps de 404 e o que nao foi lido volta no
   * proximo polling (nao e confirmado).
   */
  describe('cancelamento da pagina (AbortSignal)', () => {
    it('sinal disparado no meio do backoff: para de reler, nao confirma o evento e devolve a pagina', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              {
                id: 'ev-a',
                code: 'PLC',
                orderId: 'order-a',
                createdAt: new Date().toISOString(),
              },
              {
                id: 'ev-b',
                code: 'PLC',
                orderId: 'order-b',
                createdAt: new Date().toISOString(),
              },
            ],
          },
        ],
        '/order/v1.0/orders/order-a': [{ status: 404 }],
        '/order/v1.0/orders/order-b': [{ status: 404 }],
      });
      // Sleep REAL (50 ms) para o sinal ter onde acordar.
      adapter.orderDetailRetryDelayMs = 50;
      const controller = new AbortController();
      const pending = adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
        signal: controller.signal,
      });
      // Primeira leitura de order-a ja saiu; o adapter esta dormindo.
      await new Promise((resolve) => setTimeout(resolve, 10));
      controller.abort();
      const page = await pending;
      // order-a: 1 leitura (as releituras foram canceladas); order-b: nenhuma.
      expect(
        calls.filter((call) => call.url.includes('/orders/order-a')),
      ).toHaveLength(1);
      expect(
        calls.filter((call) => call.url.includes('/orders/order-b')),
      ).toHaveLength(0);
      expect(page.records).toEqual([]);
      expect(page.acknowledgeTokens).toEqual([]);
    });

    it('um pedido com erro nao leva os outros: os lidos entram e so ele volta no proximo polling', async () => {
      const createdAt = new Date().toISOString();
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: ['a', 'b'].map((id) => ({
              id: `ev-${id}`,
              code: 'PLC',
              orderId: `order-${id}`,
              createdAt,
            })),
          },
        ],
        '/order/v1.0/orders/order-a': [{ status: 500 }],
        '/order/v1.0/orders/order-b': [
          {
            status: 200,
            body: {
              id: 'order-b',
              displayId: '2',
              items: [],
              total: { orderAmount: 10 },
            },
          },
        ],
      });
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
      expect(page.records.map((record) => record.externalId)).toEqual([
        'order-b',
      ]);
      expect(page.acknowledgeTokens).toEqual(['ev-b']);
    });

    it('sem nenhum pedido lido, o erro sobe: a conexao precisa contar a falha', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              {
                id: 'ev-a',
                code: 'PLC',
                orderId: 'order-a',
                createdAt: new Date().toISOString(),
              },
            ],
          },
        ],
        '/order/v1.0/orders/order-a': [{ status: 500 }],
      });
      await expect(
        adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 }),
      ).rejects.toMatchObject({ code: 'IFOOD_ORDER_FETCH_FAILED' });
    });

    describe('leitura que falha nao queima o orcamento nem a fila', () => {
      const detail = (id: string): StubResponse => ({
        status: 200,
        body: {
          id: `order-${id}`,
          displayId: id,
          items: [],
          total: { orderAmount: 10 },
        },
      });
      const events = (ids: string[], createdAt: string) =>
        ids.map((id) => ({
          id: `ev-${id}`,
          code: 'PLC',
          orderId: `order-${id}`,
          createdAt,
        }));
      const pullOnce = (adapter: IfoodAdapter, known?: Set<string>) =>
        adapter.pull(context, {
          stream: 'orders',
          cursor: null,
          limit: 20,
          ...(known ? { knownExternalIds: known } : {}),
        });
      const readsOf = (calls: HttpRequest[]) =>
        calls.filter((call) => call.url.includes('/order/v1.0/orders/'));
      const clock = (start: number) => {
        let at = start;
        const spy = jest.spyOn(Date, 'now').mockImplementation(() => at);
        return {
          advance: (ms: number) => {
            at += ms;
          },
          restore: () => spy.mockRestore(),
        };
      };

      it('iFood fora do ar por 5 min: nenhum pedido se perde e todos entram quando ele volta', async () => {
        const ids = 'abcdefghijkl'.split('');
        const createdAt = new Date().toISOString();
        const responses: Record<string, StubResponse[]> = {
          '/oauth/token': [TOKEN_OK],
          'events:polling': [{ status: 200, body: events(ids, createdAt) }],
        };
        for (const id of ids) {
          responses[`/order/v1.0/orders/order-${id}`] = [{ status: 503 }];
        }
        const { adapter, calls } = buildAdapter(responses);
        const time = clock(Date.now());
        try {
          for (let polling = 0; polling < 11; polling += 1) {
            const page = await pullOnce(adapter).catch(() => null);
            expect(page?.acknowledgeTokens ?? []).toEqual([]);
            expect(
              (page?.unavailableOrders ?? []).filter((order) => order.expired),
            ).toEqual([]);
            time.advance(30_000);
          }
          // No maximo 2 leituras por polling, e 1 por minuto para cada pedido.
          expect(readsOf(calls).length).toBeLessThanOrEqual(22);
          for (const id of ids) {
            expect(
              calls.filter((call) => call.url.includes(`order-${id}`)).length,
            ).toBeLessThanOrEqual(6);
          }

          for (const id of ids) {
            responses[`/order/v1.0/orders/order-${id}`] = [detail(id)];
          }
          time.advance(60_000);
          const page = await pullOnce(adapter);
          expect(page.records).toHaveLength(12);
          expect(page.acknowledgeTokens).toHaveLength(12);
          expect(page.partialReadCode).toBeUndefined();
        } finally {
          time.restore();
        }
      });

      it('429 para a pagina na hora: ninguem mais e lido nem gasta', async () => {
        const createdAt = new Date().toISOString();
        const { adapter, calls } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          'events:polling': [
            { status: 200, body: events(['a', 'b', 'c'], createdAt) },
          ],
          '/order/v1.0/orders/order-a': [{ status: 429 }],
          '/order/v1.0/orders/order-b': [detail('b')],
          '/order/v1.0/orders/order-c': [detail('c')],
        });
        await expect(pullOnce(adapter)).rejects.toMatchObject({
          code: 'IFOOD_ORDER_FETCH_FAILED',
        });
        expect(readsOf(calls)).toHaveLength(1);
        expect(calls.some((call) => call.url.includes('order-b'))).toBe(false);

        // No proximo polling, o que falhou espera e os outros andam.
        const page = await pullOnce(adapter);
        expect(page.records.map((record) => record.externalId)).toEqual([
          'order-b',
          'order-c',
        ]);
        expect(page.acknowledgeTokens).toEqual(['ev-b', 'ev-c']);
        expect(
          calls.filter((call) => call.url.includes('order-a')),
        ).toHaveLength(1);
        // Enquanto ele espera, a conexao nao pode parecer saudavel.
        expect(page.partialReadCode).toBe('IFOOD_ORDER_FETCH_FAILED');
      });

      it('2 falhas de fio param a pagina, e o que ja foi lido fica', async () => {
        const createdAt = new Date().toISOString();
        const { adapter, calls } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          'events:polling': [
            { status: 200, body: events(['a', 'b', 'c', 'd'], createdAt) },
          ],
          '/order/v1.0/orders/order-a': [detail('a')],
          '/order/v1.0/orders/order-b': [{ status: 500 }],
          '/order/v1.0/orders/order-c': [{ status: 502 }],
          '/order/v1.0/orders/order-d': [detail('d')],
        });
        const page = await pullOnce(adapter);
        expect(page.records.map((record) => record.externalId)).toEqual([
          'order-a',
        ]);
        expect(page.acknowledgeTokens).toEqual(['ev-a']);
        expect(page.partialReadCode).toBe('IFOOD_ORDER_FETCH_FAILED');
        expect(calls.some((call) => call.url.includes('order-d'))).toBe(false);
      });

      it('pedido envenenado nao prende a fila: os outros entram e so ele fica sem confirmar', async () => {
        const createdAt = new Date().toISOString();
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          'events:polling': [
            { status: 200, body: events(['a', 'b', 'c', 'd'], createdAt) },
          ],
          '/order/v1.0/orders/order-a': [{ status: 400 }],
          '/order/v1.0/orders/order-b': [detail('b')],
          '/order/v1.0/orders/order-c': [{ status: 400 }],
          '/order/v1.0/orders/order-d': [detail('d')],
        });
        const page = await pullOnce(adapter);
        expect(page.records.map((record) => record.externalId)).toEqual([
          'order-b',
          'order-d',
        ]);
        expect(page.acknowledgeTokens).toEqual(['ev-b', 'ev-d']);
      });

      it('404 seguido de 503 na releitura: o lido fica e o outro entra no backoff do 404', async () => {
        const createdAt = new Date().toISOString();
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          'events:polling': [
            { status: 200, body: events(['a', 'b'], createdAt) },
          ],
          '/order/v1.0/orders/order-a': [detail('a')],
          '/order/v1.0/orders/order-b': [{ status: 404 }, { status: 503 }],
        });
        adapter.orderDetailRetryDelayMs = 0;
        const page = await pullOnce(adapter);
        expect(page.records.map((record) => record.externalId)).toEqual([
          'order-a',
        ]);
        expect(page.acknowledgeTokens).toEqual(['ev-a']);
        const state = await adapter.orderReads.get('conn-1', 'order-b');
        expect(state.attempts).toBe(1);
      });

      it('cancelamento de pedido conhecido nao espera o pedido que falhou', async () => {
        const createdAt = new Date().toISOString();
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          'events:polling': [
            {
              status: 200,
              body: [
                ...events(['x'], createdAt),
                {
                  id: 'ev-can',
                  code: 'CAN',
                  orderId: 'order-k',
                  createdAt,
                },
              ],
            },
          ],
          '/order/v1.0/orders/order-x': [{ status: 503 }],
        });
        const page = await pullOnce(adapter, new Set(['order-k']));
        expect(page.acknowledgeTokens).toEqual(['ev-can']);
        expect(page.partialReadCode).toBe('IFOOD_ORDER_FETCH_FAILED');
      });

      it('classifica a falha: so autorizacao e defeito nosso derrubam a pagina', () => {
        const http = (status: number) => {
          const error = new IntegrationAdapterError(
            'IFOOD_ORDER_FETCH_FAILED',
            'x',
            status >= 500 || status === 429,
          );
          error.httpStatus = status;
          return error;
        };
        expect(ifoodReadFailureKind(http(429))).toBe('STOP');
        expect(ifoodReadFailureKind(http(503))).toBe('WIRE');
        expect(ifoodReadFailureKind(http(401))).toBe('WIRE');
        expect(ifoodReadFailureKind(http(403))).toBe('WIRE');
        expect(ifoodReadFailureKind(http(400))).toBe('ORDER');
        expect(
          ifoodReadFailureKind(
            new IntegrationAdapterError('IFOOD_ORDER_INVALID', 'x'),
          ),
        ).toBe('ORDER');
        expect(
          ifoodReadFailureKind(
            new IfoodProductionDenied(
              'IFOOD_PRODUCTION_ORDER_MERCHANT_MISMATCH',
            ),
          ),
        ).toBe('ORDER');
        expect(
          ifoodReadFailureKind(
            new IfoodProductionDenied('IFOOD_PRODUCTION_GRANT_REQUIRED'),
          ),
        ).toBe('PAGE');
        expect(ifoodReadFailureKind(new TypeError('defeito'))).toBe('PAGE');
      });
    });

    it('pedido novo e lido antes de status de pedido sem vinculo, o mais antigo primeiro', async () => {
      const at = (minutes: number) =>
        new Date(Date.now() - minutes * 60_000).toISOString();
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              {
                id: 'ev-cfm',
                code: 'CFM',
                orderId: 'order-cfm',
                createdAt: at(1),
              },
              {
                id: 'ev-novo',
                code: 'PLC',
                orderId: 'order-novo',
                createdAt: at(1),
              },
              {
                id: 'ev-velho',
                code: 'PLC',
                orderId: 'order-velho',
                createdAt: at(6),
              },
            ],
          },
        ],
        '/order/v1.0/orders/': [{ status: 404 }],
      });
      adapter.orderDetailRetryDelayMs = -1;
      await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
      expect(
        calls
          .filter((call) => call.url.includes('/order/v1.0/orders/'))
          .map((call) => call.url.split('/orders/')[1]),
      ).toEqual(['order-velho', 'order-novo', 'order-cfm']);
    });

    it('passado o teto de leitura, o resto da pagina fica sem ler e sem confirmar: volta no proximo polling', async () => {
      const startedAt = Date.now();
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: ['a', 'b'].map((id) => ({
              id: `ev-${id}`,
              code: 'PLC',
              orderId: `order-${id}`,
              createdAt: new Date(startedAt).toISOString(),
            })),
          },
        ],
        '/order/v1.0/orders/order-a': [{ status: 404 }],
        '/order/v1.0/orders/order-b': [{ status: 404 }],
      });
      adapter.orderDetailRetryDelayMs = -1;
      const now = jest.spyOn(Date, 'now').mockReturnValue(startedAt);
      const read = adapter.orderReads.get.bind(adapter.orderReads);
      // A leitura de order-a demora o teto inteiro.
      jest
        .spyOn(adapter.orderReads, 'get')
        .mockImplementation(async (connectionId: string, orderId: string) => {
          const miss = await read(connectionId, orderId);
          now.mockReturnValue(startedAt + IFOOD_PULL_READ_BUDGET_MS);
          return miss;
        });
      try {
        const page = await adapter.pull(context, {
          stream: 'orders',
          cursor: null,
          limit: 10,
        });
        expect(
          calls.filter((call) => call.url.includes('/orders/order-b')),
        ).toHaveLength(0);
        expect(page.acknowledgeTokens).toEqual([]);
      } finally {
        now.mockRestore();
      }
    });

    it('a soma dos sleeps de 404 numa pagina e limitada (ORDER_DETAIL_404_MAX_SLEEP_PER_PAGE_MS)', async () => {
      const events = Array.from({ length: 6 }, (_, index) => ({
        id: `ev-${index}`,
        code: 'PLC',
        orderId: `order-${index}`,
        createdAt: new Date().toISOString(),
      }));
      const stubs: Record<string, StubResponse[]> = {
        '/oauth/token': [TOKEN_OK],
        'events:polling': [{ status: 200, body: events }],
      };
      for (const event of events) {
        stubs[`/order/v1.0/orders/${event.orderId}`] = [{ status: 404 }];
      }
      const { adapter, calls } = buildAdapter(stubs);
      // 1 s * (1 + 2) = 3 s de sono por pedido; 6 pedidos = 18 s > teto de 6 s.
      // Com o relogio falso ninguem espera: so se conta quantas releituras
      // o orcamento permitiu.
      jest.useFakeTimers();
      try {
        adapter.orderDetailRetryDelayMs = 1_000;
        const pending = adapter.pull(context, {
          stream: 'orders',
          cursor: null,
          limit: 10,
        });
        await jest.advanceTimersByTimeAsync(60_000);
        const page = await pending;
        const reads = calls.filter((call) =>
          call.url.includes('/order/v1.0/orders/'),
        ).length;
        // 6 leituras iniciais + releituras so ate 6 s de sono: 1 s + 2 s
        // (pedido 0) + 1 s + 2 s (pedido 1) = 6 s -> 4 releituras.
        expect(reads).toBe(6 + 4);
        expect(page.records).toEqual([]);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  /**
   * A-11: 401 numa ESCRITA (token revogado/rotacionado do lado do parceiro
   * com o cache ainda "no prazo") rele o token UMA vez e repete. Antes, so o
   * polling fazia isso; um confirm voltava 401 -> PERMANENT e o pedido
   * morria por decurso.
   */
  describe('401 fora do polling renova o token (withFreshTokenOn401)', () => {
    it('confirm: 401 -> token novo -> 202 = SUCCESS, com dois tokens pedidos', async () => {
      const { adapter, request } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/confirm': [{ status: 401 }, { status: 202 }],
      });
      const outcome = await adapter.sendCommand(context, {
        type: commandType('ACCEPT_ORDER'),
        externalId: 'order-1',
        idempotencyKey: 'k1',
      });
      expect(outcome.kind).toBe('SUCCESS');
      expect(
        request.mock.calls.filter(([input]) =>
          input.url.includes('/oauth/token'),
        ),
      ).toHaveLength(2);
      expect(
        request.mock.calls.filter(([input]) => input.url.endsWith('/confirm')),
      ).toHaveLength(2);
    });

    it('401 duas vezes seguidas NAO entra em loop: uma releitura so, e o 401 vira PERMANENT', async () => {
      const { adapter, request } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/confirm': [{ status: 401 }],
      });
      const outcome = await adapter.sendCommand(context, {
        type: commandType('ACCEPT_ORDER'),
        externalId: 'order-1',
        idempotencyKey: 'k1',
      });
      expect(outcome.kind).toBe('PERMANENT');
      expect(
        request.mock.calls.filter(([input]) => input.url.endsWith('/confirm')),
      ).toHaveLength(2);
    });

    it('requestCancellation e motivos de cancelamento tambem renovam no 401', async () => {
      const { adapter, request } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/requestCancellation': [{ status: 401 }, { status: 202 }],
        '/cancellationReasons': [
          { status: 401 },
          {
            status: 200,
            body: [{ cancelCodeId: '501', description: 'Sem estoque' }],
          },
        ],
      });
      const outcome = await adapter.sendCommand(context, {
        type: commandType('REQUEST_CANCELLATION'),
        externalId: 'order-1',
        idempotencyKey: 'k2',
        payload: { code: '501', description: 'Sem estoque' },
      });
      expect(outcome.kind).toBe('SUCCESS');
      const reasons = await adapter.fetchCancellationReasons(
        context,
        'order-1',
      );
      expect(reasons).toEqual([{ code: '501', description: 'Sem estoque' }]);
      expect(
        request.mock.calls.filter(([input]) =>
          input.url.includes('/oauth/token'),
        ),
      ).toHaveLength(3);
    });

    it('merchant: status da loja renova no 401', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/status': [
          { status: 401 },
          {
            status: 200,
            body: [
              {
                operation: 'DELIVERY',
                salesChannel: 'IFOOD',
                available: true,
                state: 'OK',
              },
            ],
          },
        ],
      });
      const status = await adapter.fetchMerchantStatus(context);
      expect(status).toHaveLength(1);
    });
  });

  /**
   * A-01: `extraInfo` e a observacao do PEDIDO (para a loja), distinta de
   * `delivery.observations` (para o entregador). Nao era lida.
   */
  describe('observacao do pedido (extraInfo)', () => {
    it('entra no payload canonico como orderObservations, separada da observacao da entrega', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [{ id: 'ev-1', code: 'PLC', orderId: 'order-1' }],
          },
        ],
        '/order/v1.0/orders/order-1': [
          {
            status: 200,
            body: {
              id: 'order-1',
              displayId: '7',
              extraInfo: 'Sem talher, cortar em 8',
              delivery: { observations: 'Portao azul' },
              items: [],
              total: { orderAmount: 10 },
            },
          },
        ],
      });
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
      expect(page.records[0]?.payload).toMatchObject({
        orderObservations: 'Sem talher, cortar em 8',
        deliveryObservations: 'Portao azul',
      });
    });

    it('extraInfo ausente ou vazio = null, nunca string vazia', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [{ id: 'ev-1', code: 'PLC', orderId: 'order-1' }],
          },
        ],
        '/order/v1.0/orders/order-1': [
          {
            status: 200,
            body: {
              id: 'order-1',
              displayId: '7',
              extraInfo: '   ',
              items: [],
            },
          },
        ],
      });
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
      expect(page.records[0]?.payload.orderObservations).toBeNull();
    });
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

  it('401 no polling com token ainda no prazo força UM token novo e segue (token revogado do lado do parceiro)', async () => {
    const { adapter, request } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [{ status: 401 }, { status: 204 }],
    });
    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 10,
    });
    expect(page.records).toEqual([]);
    const tokenCalls = request.mock.calls.filter(([input]) =>
      input.url.includes('/oauth/token'),
    );
    expect(tokenCalls).toHaveLength(2);
  });
  it('token é cacheado entre pulls (uma autenticação para dois pollings)', async () => {
    const { adapter, request } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [{ status: 204 }, { status: 204 }],
    });
    await adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 });
    await adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 });
    const tokenCalls = request.mock.calls.filter(([input]) =>
      input.url.includes('/oauth/token'),
    );
    expect(tokenCalls).toHaveLength(1);
  });

  /**
   * O detalhe do pedido no iFood NAO traz status — quem carrega o estado e o
   * codigo do evento. Enquanto o `pull` deduplicava os eventos para uma lista
   * de ids, esse codigo era descartado e todo pedido chegava como `UNKNOWN`.
   * Status desconhecido nao materializa, entao o pedido parava no espelho sem
   * nenhum sinal do motivo.
   */
  it('usa o codigo do evento como status, porque o detalhe nao tem', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [
        {
          status: 200,
          body: [{ id: 'evt-1', code: 'CFM', orderId: 'order-1' }],
        },
      ],
      '/order/v1.0/orders/': [
        {
          status: 200,
          // Sem `orderStatus` nem `status`, como a API real responde.
          body: { id: 'order-1', displayId: '7352', items: [] },
        },
      ],
    });

    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 50,
    });

    expect(page.records).toHaveLength(1);
    expect(page.records[0]?.payload).toMatchObject({
      providerStatus: 'CFM',
      status: 'CONFIRMED',
    });
  });

  it('mantem o ultimo evento quando o mesmo pedido muda de estado na pagina', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [
        {
          status: 200,
          body: [
            { id: 'evt-1', code: 'PLC', orderId: 'order-1' },
            { id: 'evt-2', code: 'CAN', orderId: 'order-1' },
          ],
        },
      ],
      '/order/v1.0/orders/': [
        { status: 200, body: { id: 'order-1', displayId: '7352', items: [] } },
      ],
    });

    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 50,
    });

    // Colocado e depois cancelado na mesma pagina: o estado corrente e o do
    // fim. Ficar com o primeiro faria um pedido cancelado virar venda aberta.
    // Sem `createdAt` nos eventos, a ordem da pagina e o unico sinal — e o
    // ultimo sobrescreve (fallback do dedupe cronologico).
    expect(page.records).toHaveLength(1);
    expect(page.records[0]?.payload).toMatchObject({ status: 'CANCELLED' });
  });

  it('resolve eventos fora de ordem cronologica pelo createdAt, nao pela pagina', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [
        {
          status: 200,
          body: [
            // Retry/merge do lado do iFood: o evento mais novo veio PRIMEIRO
            // na pagina. "O ultimo vence" regredia CONFIRMED para PLACED.
            {
              id: 'evt-2',
              code: 'CFM',
              orderId: 'order-1',
              createdAt: '2026-08-01T12:05:00Z',
            },
            {
              id: 'evt-1',
              code: 'PLC',
              orderId: 'order-1',
              createdAt: '2026-08-01T12:00:00Z',
            },
          ],
        },
      ],
      '/order/v1.0/orders/': [
        { status: 200, body: { id: 'order-1', displayId: '7352', items: [] } },
      ],
    });

    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 50,
    });

    expect(page.records).toHaveLength(1);
    expect(page.records[0]?.payload).toMatchObject({ status: 'CONFIRMED' });
  });

  it('evento sem createdAt legivel cai na ordem da pagina mesmo contra um datado', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [
        {
          status: 200,
          body: [
            {
              id: 'evt-1',
              code: 'PLC',
              orderId: 'order-1',
              createdAt: '2026-08-01T12:00:00Z',
            },
            // Sem cronologia para comparar, o cancelamento entregue por
            // ultimo NAO pode ser descartado: perder um CAN por timestamp
            // ausente deixaria venda cancelada aberta no espelho.
            { id: 'evt-2', code: 'CAN', orderId: 'order-1' },
          ],
        },
      ],
      '/order/v1.0/orders/': [
        { status: 200, body: { id: 'order-1', displayId: '7352', items: [] } },
      ],
    });

    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 50,
    });

    expect(page.records).toHaveLength(1);
    expect(page.records[0]?.payload).toMatchObject({ status: 'CANCELLED' });
  });

  describe('dados operacionais do pedido', () => {
    const ORDER_BODY = {
      id: 'order-1',
      displayId: '7352',
      orderType: 'DELIVERY',
      isTest: true,
      customer: {
        name: 'Cliente Teste',
        phone: { number: '0800 705 1020', localizer: '33237361' },
      },
      delivery: {
        deliveredBy: 'MERCHANT',
        observations: 'Deixar na portaria',
        pickupCode: '8710',
        deliveryAddress: {
          streetName: 'Rua TESTE',
          streetNumber: '999',
          formattedAddress: 'Rua TESTE, 999',
          neighborhood: 'Bairro TESTE',
          complement: 'Ap 12',
          postalCode: '99999999',
          city: 'TESTE',
          state: 'XX',
          coordinates: { latitude: -23.5, longitude: -46.6 },
        },
      },
      payments: {
        prepaid: 27,
        pending: 0,
        methods: [
          { value: 27, method: 'CREDIT', type: 'ONLINE', prepaid: true },
        ],
      },
      total: { subTotal: 21, deliveryFee: 5, benefits: 0, orderAmount: 27 },
      items: [],
    };

    async function pullOrder(body: Record<string, unknown>) {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [{ id: 'e1', code: 'PLC', orderId: 'order-1' }],
          },
        ],
        '/order/v1.0/orders/': [{ status: 200, body }],
      });
      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 50,
      });
      return page.records[0]?.payload;
    }

    it('carrega cliente, endereco, pagamento e taxa', async () => {
      const payload = await pullOrder(ORDER_BODY);

      expect(payload).toMatchObject({
        customerName: 'Cliente Teste',
        orderType: 'DELIVERY',
        deliveredBy: 'MERCHANT',
        pickupCode: '8710',
        prepaidCents: 2_700,
        pendingCents: 0,
        deliveryFeeCents: 500,
        isTest: true,
      });
      expect(payload.deliveryAddress).toMatchObject({
        formatted: 'Rua TESTE, 999',
        neighborhood: 'Bairro TESTE',
        complement: 'Ap 12',
        latitude: -23.5,
        longitude: -46.6,
      });
    });

    /**
     * O sandbox devolve `0,0`. Isso e uma coordenada VALIDA no Golfo da Guine —
     * plotar o pedido no meio do Atlantico e pior que nao ter mapa, porque a
     * rota e o ETA sairiam confiantes e errados.
     */
    it('descarta a coordenada 0,0 em vez de plotar no Atlantico', async () => {
      const payload = await pullOrder({
        ...ORDER_BODY,
        delivery: {
          ...ORDER_BODY.delivery,
          deliveryAddress: {
            ...ORDER_BODY.delivery.deliveryAddress,
            coordinates: { latitude: 0, longitude: 0 },
          },
        },
      });

      const address = payload.deliveryAddress as Record<string, unknown>;
      expect(address.latitude).toBeNull();
      expect(address.longitude).toBeNull();
      // O endereco textual continua: e ele que permite entregar mesmo sem pino.
      expect(address.formatted).toBe('Rua TESTE, 999');
    });

    /**
     * `pending: 0` significa que o marketplace ja recebeu. Tratar como a
     * receber faria o entregador cobrar de novo na porta.
     */
    it('distingue o que ja foi pago do que falta receber', async () => {
      const aReceber = await pullOrder({
        ...ORDER_BODY,
        payments: { prepaid: 0, pending: 27, methods: [] },
      });

      expect(aReceber).toMatchObject({ prepaidCents: 0, pendingCents: 2_700 });
    });

    it('sobrevive a pedido sem cliente e sem endereco', async () => {
      const payload = await pullOrder({ id: 'order-1', items: [] });

      expect(payload.customerName).toBeNull();
      expect(payload.deliveredBy).toBeNull();
      expect(payload.deliveryAddress).toMatchObject({
        formatted: null,
        latitude: null,
      });
    });

    /**
     * `Number(null) === 0` (e `Number('') === 0`): null explicito do parceiro
     * viraria R$ 0,00 — valor monetario VALIDO — e o guard `finite()` do
     * materializer nao teria como recusar, porque so ve o payload ja
     * normalizado aqui. `pending` 0 = "ja pago no app": um null que vira 0
     * diz ao entregador que nao ha o que cobrar na porta; `orderAmount` 0
     * congela uma venda real como pedido de valor zero.
     */
    it('null explicito em pagamento e total vira null, nunca R$ 0,00', async () => {
      const payload = await pullOrder({
        ...ORDER_BODY,
        payments: { prepaid: null, pending: null, methods: [] },
        total: {
          subTotal: 21,
          deliveryFee: null,
          benefits: null,
          orderAmount: null,
        },
      });

      expect(payload.pendingCents).toBeNull();
      expect(payload.prepaidCents).toBeNull();
      expect(payload.deliveryFeeCents).toBeNull();
      expect(payload.totalCents).toBeNull();
    });

    it('string vazia tambem e ausencia, nao dinheiro', async () => {
      const payload = await pullOrder({
        ...ORDER_BODY,
        payments: { prepaid: 27, pending: '', methods: [] },
        total: { ...ORDER_BODY.total, orderAmount: '' },
      });

      expect(payload.pendingCents).toBeNull();
      expect(payload.totalCents).toBeNull();
    });

    /**
     * Agendado: o SLA de confirmacao conta 8min a partir do INICIO DO PREPARO
     * (nao do createdAt) e abrir a cozinha antes da hora e violacao de
     * homologacao — sem estes campos no canonico o sync nao teria como
     * congelar o agendamento no vinculo.
     */
    it('pedido agendado carrega orderTiming, janela e inicio de preparo', async () => {
      const payload = await pullOrder({
        ...ORDER_BODY,
        orderTiming: 'SCHEDULED',
        preparationStartDateTime: '2026-08-01T17:30:00Z',
        schedule: {
          deliveryDateTimeStart: '2026-08-01T18:00:00Z',
          deliveryDateTimeEnd: '2026-08-01T18:30:00Z',
        },
      });

      expect(payload).toMatchObject({
        orderTiming: 'SCHEDULED',
        scheduledTo: '2026-08-01T18:00:00Z',
        scheduledToEnd: '2026-08-01T18:30:00Z',
        preparationStartAt: '2026-08-01T17:30:00Z',
      });
    });

    it('pedido imediato nao ganha janela inventada', async () => {
      const payload = await pullOrder({
        ...ORDER_BODY,
        orderTiming: 'IMMEDIATE',
      });

      expect(payload).toMatchObject({
        orderTiming: 'IMMEDIATE',
        scheduledTo: null,
        preparationStartAt: null,
      });
    });

    /**
     * Exibicao OBRIGATORIA de homologacao: bandeira do cartao, troco do
     * dinheiro e CPF/CNPJ quando informado. `changeForCents` null e "sem
     * troco informado" — nunca vira 0, porque troco R$ 0,00 afirmaria
     * "pagamento exato" sobre um campo que o parceiro nao mandou.
     */
    it('detalha bandeira, troco e documento do cliente', async () => {
      const payload = await pullOrder({
        ...ORDER_BODY,
        customer: { ...ORDER_BODY.customer, documentNumber: '12345678909' },
        payments: {
          prepaid: 0,
          pending: 62,
          methods: [
            {
              value: 62,
              method: 'CASH',
              type: 'OFFLINE',
              prepaid: false,
              cash: { changeFor: 70 },
            },
            {
              value: 0,
              method: 'CREDIT',
              type: 'OFFLINE',
              prepaid: false,
              card: { brand: 'MASTERCARD' },
            },
          ],
        },
      });

      expect(payload.customerDocument).toBe('12345678909');
      expect(payload.paymentMethodsDetail).toEqual([
        { method: 'CASH', brand: null, prepaid: false, changeForCents: 7000 },
        {
          method: 'CREDIT',
          brand: 'MASTERCARD',
          prepaid: false,
          changeForCents: null,
        },
      ]);
    });

    it('sem documento e sem cash/card, os detalhes ficam null — nunca inventados', async () => {
      const payload = await pullOrder(ORDER_BODY);

      expect(payload.customerDocument).toBeNull();
      expect(payload.paymentMethodsDetail).toEqual([
        { method: 'CREDIT', brand: null, prepaid: true, changeForCents: null },
      ]);
    });

    /**
     * `prepaid` e um TRI-estado por contrato: true (pago no app), false
     * (cobrar na entrega), null ("o payload nao disse"). Colapsar ausencia em
     * false pintava o selo "Cobrar na entrega" com convicção — e o entregador
     * cobrava na porta um pedido ja pago no app.
     */
    it('metodo sem o campo prepaid publica null, nunca false', async () => {
      const payload = await pullOrder({
        ...ORDER_BODY,
        payments: {
          prepaid: 0,
          pending: 27,
          methods: [{ value: 27, method: 'PIX', type: 'ONLINE' }],
        },
      });

      expect(payload.paymentMethods).toEqual([
        { method: 'PIX', type: 'ONLINE', prepaid: null, valueCents: 2_700 },
      ]);
      expect(payload.paymentMethodsDetail).toEqual([
        { method: 'PIX', brand: null, prepaid: null, changeForCents: null },
      ]);
    });

    /**
     * Beneficio com PATROCINADOR: cupom do iFood nao sai do caixa da loja.
     * O rateio (`sponsorshipValues`) vira uma entrada por patrocinador, e o
     * valor 0 permanece — zero e valor real, e omiti-lo esconderia que o
     * outro lado nao patrocinou nada.
     */
    it('beneficios viram entradas por patrocinador, preservando o zero', async () => {
      const payload = await pullOrder({
        ...ORDER_BODY,
        benefits: [
          {
            value: 10,
            target: 'CART',
            sponsorshipValues: [
              { name: 'IFOOD', value: 10, description: 'Cupom' },
              { name: 'MERCHANT', value: 0 },
            ],
          },
        ],
      });

      expect(payload.benefits).toEqual([
        { valueCents: 1000, sponsor: 'IFOOD', description: 'Cupom' },
        { valueCents: 0, sponsor: 'MERCHANT', description: 'CART' },
      ]);
    });

    it('beneficio sem rateio entra inteiro com patrocinador null', async () => {
      const payload = await pullOrder({
        ...ORDER_BODY,
        benefits: [{ value: 5.5, target: 'DELIVERY_FEE' }],
      });

      expect(payload.benefits).toEqual([
        { valueCents: 550, sponsor: null, description: 'DELIVERY_FEE' },
      ]);
    });

    it('pedido sem beneficios fica com lista vazia, nao null-pointer', async () => {
      const payload = await pullOrder(ORDER_BODY);
      expect(payload.benefits).toEqual([]);
    });

    /**
     * ===== Complementos do item =====
     *
     * O parser lia so externalRef/name/quantity/unitPrice: o array `options`
     * de cada item — adicionais, remocoes, ponto da carne — era descartado
     * inteiro. A cozinha recebia o item pelado e o valor do adicional virava
     * "divergencia de total" no fim do pedido.
     *
     * O shape aqui segue a documentacao do Order v1.0: nenhum espelho deste
     * ambiente tinha pedido com complemento quando o parser foi escrito, e o
     * banco local estava fora do ar. Por isso o parser e tolerante e guarda o
     * objeto CRU — e por isso estes testes exercitam variantes de nome de
     * campo, nao um unico shape "certo".
     */
    describe('complementos do item', () => {
      const ITEM_WITH_OPTIONS = {
        ...ORDER_BODY,
        items: [
          {
            id: 'item-uuid-1',
            externalCode: 'SKU-BURGER',
            name: 'Burger da Casa',
            quantity: 1,
            unitPrice: 25,
            optionsPrice: 7,
            totalPrice: 32,
            observations: 'bem passado',
            options: [
              {
                id: 'opt-uuid-1',
                externalCode: 'MOD-BACON',
                name: 'Bacon extra',
                groupName: 'Adicionais',
                quantity: 2,
                unitPrice: 2.5,
                price: 5,
              },
              {
                id: 'opt-uuid-2',
                name: 'Mal passado',
                groupName: 'Ponto da carne',
                quantity: 1,
                unitPrice: 2,
                price: 2,
              },
            ],
          },
        ],
      };

      it('le complemento com referencia, nome, grupo, quantidade e preco', async () => {
        const payload = await pullOrder(ITEM_WITH_OPTIONS);
        const items = payload.items as Array<Record<string, unknown>>;

        expect(items[0]).toMatchObject({
          externalRef: 'SKU-BURGER',
          name: 'Burger da Casa',
          quantity: 1,
          unitPriceCents: 2_500,
          optionsPriceCents: 700,
          totalPriceCents: 3_200,
          observations: 'bem passado',
        });
        const options = items[0].options as Array<Record<string, unknown>>;
        expect(options).toHaveLength(2);
        expect(options[0]).toMatchObject({
          externalRef: 'MOD-BACON',
          name: 'Bacon extra',
          groupName: 'Adicionais',
          quantity: 2,
          unitPriceCents: 250,
        });
        expect(options[1]).toMatchObject({
          // Sem externalCode, o id interno do parceiro e a reserva.
          externalRef: 'opt-uuid-2',
          name: 'Mal passado',
          groupName: 'Ponto da carne',
          quantity: 1,
          unitPriceCents: 200,
        });
      });

      /**
       * O payload canonico e o UNICO lugar onde o corpo do parceiro sobrevive.
       * Sem o objeto cru, um campo que este parser nao entendeu hoje estaria
       * perdido para sempre — e o shape ainda nao foi confirmado por sonda.
       */
      it('guarda o objeto cru de cada opcao para ajuste futuro', async () => {
        const payload = await pullOrder(ITEM_WITH_OPTIONS);
        const items = payload.items as Array<Record<string, unknown>>;
        const options = items[0].options as Array<Record<string, unknown>>;

        expect(options[0].raw).toMatchObject({
          id: 'opt-uuid-1',
          externalCode: 'MOD-BACON',
          price: 5,
        });
      });

      it('item sem complemento fica com lista vazia e sem preco inventado', async () => {
        const payload = await pullOrder({
          ...ORDER_BODY,
          items: [{ name: 'Combo', quantity: 1, unitPrice: 29.95 }],
        });
        const items = payload.items as Array<Record<string, unknown>>;

        expect(items[0].options).toEqual([]);
        expect(items[0].optionsPriceCents).toBeNull();
        expect(items[0].totalPriceCents).toBeNull();
        expect(items[0].observations).toBeNull();
      });

      /**
       * `price` no iFood e o TOTAL da opcao (unitPrice x quantity). Quando so
       * ele vem, vira preco unitario apenas se dividir exato — arredondar um
       * centavo aqui produziria conta que nao fecha, e null sobra visivel como
       * divergencia.
       */
      it('deriva o unitario do total da opcao so quando divide exato', async () => {
        const payload = await pullOrder({
          ...ORDER_BODY,
          items: [
            {
              name: 'Pizza',
              quantity: 1,
              unitPrice: 40,
              options: [
                { name: 'Divide', quantity: 2, price: 5 },
                { name: 'Nao divide', quantity: 3, price: 1 },
              ],
            },
          ],
        });
        const items = payload.items as Array<Record<string, unknown>>;
        const options = items[0].options as Array<Record<string, unknown>>;

        expect(options[0].unitPriceCents).toBe(250);
        expect(options[1].unitPriceCents).toBeNull();
      });

      it('preco ausente e null, nunca zero', async () => {
        const payload = await pullOrder({
          ...ORDER_BODY,
          items: [
            {
              name: 'Pizza',
              quantity: 1,
              unitPrice: 40,
              options: [
                { name: 'Sem cebola', quantity: 1 },
                { name: 'Cortesia', quantity: 1, unitPrice: 0 },
              ],
            },
          ],
        });
        const items = payload.items as Array<Record<string, unknown>>;
        const options = items[0].options as Array<Record<string, unknown>>;

        expect(options[0].unitPriceCents).toBeNull();
        expect(options[1].unitPriceCents).toBe(0);
      });

      /**
       * Complemento de complemento (meio a meio com adicional proprio). A
       * comanda e uma lista de linhas: a arvore vira lista, e o grupo do pai
       * desce para o filho que nao tem grupo proprio — sem isso "Mal passado"
       * chegaria na cozinha sem dizer do que.
       */
      it('achata customizations aninhadas herdando o grupo do pai', async () => {
        const payload = await pullOrder({
          ...ORDER_BODY,
          items: [
            {
              name: 'Pizza meio a meio',
              quantity: 1,
              unitPrice: 50,
              options: [
                {
                  name: 'Metade Calabresa',
                  groupName: 'Sabores',
                  quantity: 1,
                  unitPrice: 0,
                  customizations: [
                    { name: 'Borda recheada', quantity: 1, unitPrice: 8 },
                  ],
                },
              ],
            },
          ],
        });
        const items = payload.items as Array<Record<string, unknown>>;
        const options = items[0].options as Array<Record<string, unknown>>;

        expect(options).toHaveLength(2);
        expect(options[1]).toMatchObject({
          name: 'Borda recheada',
          groupName: 'Sabores',
          unitPriceCents: 800,
        });
      });

      it('aceita customizations e subItems como porta de entrada', async () => {
        const viaCustomizations = await pullOrder({
          ...ORDER_BODY,
          items: [
            {
              name: 'A',
              quantity: 1,
              unitPrice: 10,
              customizations: [{ name: 'X', quantity: 1, unitPrice: 1 }],
            },
          ],
        });
        const viaSubItems = await pullOrder({
          ...ORDER_BODY,
          items: [
            {
              name: 'A',
              quantity: 1,
              unitPrice: 10,
              subItems: [{ name: 'Y', quantity: 1, unitPrice: 1 }],
            },
          ],
        });

        expect(
          (
            (viaCustomizations.items as Array<Record<string, unknown>>)[0]
              .options as Array<Record<string, unknown>>
          )[0].name,
        ).toBe('X');
        expect(
          (
            (viaSubItems.items as Array<Record<string, unknown>>)[0]
              .options as Array<Record<string, unknown>>
          )[0].name,
        ).toBe('Y');
      });

      it('descarta entrada que nao e objeto sem derrubar a lista', async () => {
        const payload = await pullOrder({
          ...ORDER_BODY,
          items: [
            {
              name: 'A',
              quantity: 1,
              unitPrice: 10,
              options: [null, 'texto', { name: 'Valida', quantity: 1 }],
            },
          ],
        });
        const items = payload.items as Array<Record<string, unknown>>;
        const options = items[0].options as Array<Record<string, unknown>>;

        expect(options).toHaveLength(1);
        expect(options[0].name).toBe('Valida');
      });

      it('limita a lista de complementos em 50 por item', async () => {
        const payload = await pullOrder({
          ...ORDER_BODY,
          items: [
            {
              name: 'A',
              quantity: 1,
              unitPrice: 10,
              options: Array.from({ length: 70 }, (_, index) => ({
                name: `Opcao ${index}`,
                quantity: 1,
                unitPrice: 1,
              })),
            },
          ],
        });
        const items = payload.items as Array<Record<string, unknown>>;

        expect(items[0].options).toHaveLength(50);
      });
    });
  });

  /**
   * O ack e a unica ESCRITA que o modo read-only permite: ele nao muda o
   * pedido, so confirma a leitura. Sem ele o polling devolve os mesmos eventos
   * para sempre — o UPSERT idempotente absorve a repeticao, mas a fila do
   * parceiro nunca drena e o custo por ciclo nunca cai.
   */
  describe('acknowledgment de eventos', () => {
    const ackCommand = {
      type: 'ACKNOWLEDGE_EVENTS' as const,
      externalId: 'order-1',
      idempotencyKey: 'ack-key-1',
      payload: { eventIds: ['evt-1', 'evt-2'] },
    };

    it('confirma os eventos e devolve sucesso', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events/acknowledgment': [{ status: 202 }],
      });

      const outcome = await adapter.sendCommand(context, ackCommand);

      expect(outcome).toEqual({ kind: 'SUCCESS', providerRef: 'ack-key-1' });
      const ack = calls.find((call) =>
        call.url.includes('events/acknowledgment'),
      );
      expect(ack?.method).toBe('POST');
      expect(JSON.parse(ack?.body ?? '[]')).toEqual([
        { id: 'evt-1' },
        { id: 'evt-2' },
      ]);
    });

    it('fila acumulada acima de 2000 ids sai em lotes (teto documentado do parceiro)', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events/acknowledgment': [{ status: 202 }],
      });
      const eventIds = Array.from({ length: 2001 }, (_, i) => `evt-${i}`);
      const outcome = await adapter.sendCommand(context, {
        ...ackCommand,
        payload: { eventIds },
      });
      expect(outcome.kind).toBe('SUCCESS');
      const acks = calls.filter((call) =>
        call.url.includes('events/acknowledgment'),
      );
      expect(acks).toHaveLength(2);
      expect(JSON.parse(acks[0].body ?? '[]')).toHaveLength(2000);
      expect(JSON.parse(acks[1].body ?? '[]')).toHaveLength(1);
    });
    it('recusa o ack sem eventos em vez de fazer uma chamada vazia', async () => {
      const { adapter, calls } = buildAdapter({ '/oauth/token': [TOKEN_OK] });

      const outcome = await adapter.sendCommand(context, {
        ...ackCommand,
        payload: { eventIds: [] },
      });

      expect(outcome).toEqual({
        kind: 'PERMANENT',
        error: 'IFOOD_ACK_WITHOUT_EVENT_IDS',
      });
      expect(calls).toHaveLength(0);
    });

    /**
     * A distincao que decide entre repetir e reconciliar. 5xx/429 sao recusa na
     * porta: nada foi confirmado. 4xx e definitivo. Timeout nao diz nada.
     */
    it.each([
      [503, 'TRANSIENT'],
      [429, 'TRANSIENT'],
      [400, 'PERMANENT'],
      [404, 'PERMANENT'],
    ])('classifica HTTP %i como %s', async (status, kind) => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events/acknowledgment': [{ status }],
      });

      const outcome = await adapter.sendCommand(context, ackCommand);

      expect(outcome.kind).toBe(kind);
    });

    it('trata queda de conexao como desfecho DESCONHECIDO, nao como falha limpa', async () => {
      const { adapter } = buildAdapter({ '/oauth/token': [TOKEN_OK] });

      // Sem stub para o caminho de ack, o transporte rejeita — o mesmo formato
      // de um socket cortado. O efeito no provedor e indeterminado.
      const outcome = await adapter.sendCommand(context, ackCommand);

      expect(outcome.kind).toBe('UNKNOWN');
    });

    it('nao finge suportar comandos que mudariam o pedido', async () => {
      const { adapter, calls } = buildAdapter({ '/oauth/token': [TOKEN_OK] });

      const outcome = await adapter.sendCommand(context, {
        ...ackCommand,
        type: 'CONCLUDE_ORDER' as const,
      });

      expect(outcome).toEqual({
        kind: 'PERMANENT',
        error: 'IFOOD_COMMAND_UNSUPPORTED:CONCLUDE_ORDER',
      });
      expect(calls).toHaveLength(0);
      // Concluir continua de fora: e efeito do entregador, nao do restaurante.
      expect(adapter.supportedCommands).not.toContain('CONCLUDE_ORDER');
      expect(adapter.supportedCommands).toContain('ACCEPT_ORDER');
    });

    /**
     * `confirm` e o comando que mantem o pedido vivo: sem ele o iFood cancela
     * por decurso de prazo. Era a razao de todo pedido de homologacao morrer
     * sozinho enquanto a integracao so lia.
     */
    it('confirma o pedido no parceiro', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/confirm': [{ status: 202 }],
      });

      const outcome = await adapter.sendCommand(context, {
        type: 'ACCEPT_ORDER' as const,
        externalId: 'order-1',
        idempotencyKey: 'k1',
      });

      expect(outcome.kind).toBe('SUCCESS');
      const confirm = calls.find((call) => call.url.endsWith('/confirm'));
      expect(confirm?.method).toBe('POST');
      expect(confirm?.url).toContain('/order/v1.0/orders/order-1/confirm');
    });

    it('trata pedido ja confirmado como definitivo, sem repetir', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        // 409: o pedido ja passou desse estado. Repetir nao muda nada.
        '/confirm': [{ status: 409 }],
      });

      const outcome = await adapter.sendCommand(context, {
        type: 'ACCEPT_ORDER' as const,
        externalId: 'order-1',
        idempotencyKey: 'k1',
      });

      expect(outcome.kind).toBe('PERMANENT');
    });

    it('recusa 4xx de acao de pedido leva a reclamacao do parceiro, nao so o numero', async () => {
      // 'HTTP 400' sozinho no diario nao separa corpo errado de pedido ja
      // cancelado ou prazo vencido — e o que o operador precisa no wizard.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/confirm': [
          {
            status: 400,
            body: {
              error: { code: 'BadRequest', message: 'order already cancelled' },
            },
          },
        ],
      });

      const outcome = await adapter.sendCommand(context, {
        type: 'ACCEPT_ORDER' as const,
        externalId: 'order-1',
        idempotencyKey: 'k1',
      });

      expect(outcome.kind).toBe('PERMANENT');
      expect('error' in outcome ? outcome.error : '').toMatch(
        /^HTTP 400: .*order already cancelled/,
      );
    });
  });

  describe('UPDATE_CATALOG_ITEM_PRICE (PATCH /items/price)', () => {
    // Checklist Catalog: preco alterado no cadastro reflete na loja sem
    // republicar. O comando carrega o NOSSO id; o `itemId` do parceiro sai
    // do catalogo lido na hora, como no status.
    // Ordem das chaves IMPORTA: o stub casa por `includes`, e a URL das
    // categorias (`/catalogs/cat-1/categories?includeItems=true`) contem
    // `/catalogs` — a chave mais especifica vem primeiro.
    const catalogStubs = (priceValue: number) => ({
      '/oauth/token': [TOKEN_OK],
      'includeItems=true': [
        {
          status: 200,
          body: [
            {
              id: 'c1',
              name: 'Lanches',
              status: 'AVAILABLE',
              items: [
                {
                  id: 'i1',
                  externalCode: 'produto-1',
                  name: 'X-Salada',
                  price: { value: priceValue },
                  status: 'AVAILABLE',
                },
              ],
            },
          ],
        },
      ],
      '/catalogs': [
        {
          status: 200,
          body: [{ catalogId: 'cat-1', context: ['DEFAULT'] }],
        },
      ],
    });
    const priceCommand = (payload?: Record<string, unknown>) => ({
      type: commandType('UPDATE_CATALOG_ITEM_PRICE'),
      externalId: 'produto-1',
      idempotencyKey: 'price-1',
      payload,
    });

    it('e um comando declarado pelo adapter', () => {
      expect(adapterCommands()).toContain('UPDATE_CATALOG_ITEM_PRICE');
    });

    it('traduz o nosso id para o itemId do parceiro e envia o preco em reais', async () => {
      const { adapter, calls } = buildAdapter({
        ...catalogStubs(12.5),
        '/items/price': [{ status: 200 }],
      });

      const outcome = await adapter.sendCommand(
        context,
        priceCommand({ priceCents: 1990 }),
      );

      expect(outcome).toEqual({
        kind: 'SUCCESS',
        providerRef: 'PRICE:1990:i1',
      });
      const patch = calls.find((call) => call.url.endsWith('/items/price'));
      expect(patch?.method).toBe('PATCH');
      expect(patch?.url).toContain(
        '/catalog/v2.0/merchants/merchant-1/items/price',
      );
      expect(JSON.parse(String(patch?.body))).toEqual({
        itemId: 'i1',
        price: { value: 19.9 },
      });
    });

    it('item ja no preco pedido e sucesso SEM PATCH (retry nao entra em loop)', async () => {
      const { adapter, calls } = buildAdapter(catalogStubs(19.9));

      const outcome = await adapter.sendCommand(
        context,
        priceCommand({ priceCents: 1990 }),
      );

      expect(outcome.kind).toBe('SUCCESS');
      expect(calls.some((call) => call.url.endsWith('/items/price'))).toBe(
        false,
      );
    });

    it('item que nao esta no catalogo do parceiro e recusa definitiva', async () => {
      const { adapter } = buildAdapter(catalogStubs(12.5));

      const outcome = await adapter.sendCommand(context, {
        ...priceCommand({ priceCents: 1990 }),
        externalId: 'produto-inexistente',
      });

      expect(outcome).toEqual({
        kind: 'PERMANENT',
        error: 'IFOOD_ITEM_NOT_IN_CATALOG:produto-inexistente',
      });
    });

    it('payload sem preco inteiro e recusa definitiva sem tocar a rede', async () => {
      const { adapter, calls } = buildAdapter(catalogStubs(12.5));

      expect(await adapter.sendCommand(context, priceCommand())).toEqual({
        kind: 'PERMANENT',
        error: 'IFOOD_ITEM_PRICE_INVALID:undefined',
      });
      expect(
        await adapter.sendCommand(context, priceCommand({ priceCents: 12.5 })),
      ).toEqual({
        kind: 'PERMANENT',
        error: 'IFOOD_ITEM_PRICE_INVALID:12.5',
      });
      expect(calls).toHaveLength(0);
    });

    it('4xx e recusa classificada; 5xx e transitorio', async () => {
      const rejected = buildAdapter({
        ...catalogStubs(12.5),
        '/items/price': [
          {
            status: 400,
            body: { error: { code: 'BadRequest', message: 'price invalid' } },
          },
        ],
      });
      const outcome = await rejected.adapter.sendCommand(
        context,
        priceCommand({ priceCents: 1990 }),
      );
      expect(outcome.kind).toBe('PERMANENT');
      expect(outcome.kind === 'PERMANENT' && outcome.error).toContain(
        'price invalid',
      );

      const unavailable = buildAdapter({
        ...catalogStubs(12.5),
        '/items/price': [{ status: 503 }],
      });
      expect(
        (
          await unavailable.adapter.sendCommand(
            context,
            priceCommand({ priceCents: 1990 }),
          )
        ).kind,
      ).toBe('TRANSIENT');
    });
  });

  /**
   * O "86" do COMPLEMENTO (03/09/2026). Dois criterios NOMEADOS da homologacao
   * do modulo Catalogo que o PATCH de item nao cobre: acabou o bacon, o
   * "X-Bacon" pausa certo e "Adicionar bacon" continua vendavel dentro de
   * TODOS os outros lanches.
   */
  describe('PATCH /options/status e /options/price (o 86 do complemento)', () => {
    // O `optionId` no parceiro e o NOSSO id de modificador: a publicacao envia
    // `options[].id = localModifierId` e a listagem devolve esse id de volta.
    const catalogStubs = (
      option: { status?: string; price?: number } = {},
    ) => ({
      '/oauth/token': [TOKEN_OK],
      'includeItems=true': [
        {
          status: 200,
          body: [
            {
              id: 'c1',
              name: 'Lanches',
              status: 'AVAILABLE',
              items: [
                {
                  id: 'i1',
                  externalCode: 'produto-1',
                  name: 'X-Bacon',
                  price: { value: 25 },
                  status: 'AVAILABLE',
                  optionGroups: [
                    {
                      id: 'grupo-1',
                      name: 'Adicionais',
                      min: 0,
                      max: 3,
                      status: 'AVAILABLE',
                      options: [
                        {
                          id: 'mod-1',
                          name: 'Adicionar bacon',
                          price: { value: option.price ?? 3.5 },
                          status: option.status ?? 'AVAILABLE',
                        },
                      ],
                    },
                  ],
                },
                {
                  id: 'i2',
                  externalCode: 'produto-2',
                  name: 'X-Salada',
                  price: { value: 20 },
                  status: 'AVAILABLE',
                  optionGroups: [
                    {
                      id: 'grupo-1',
                      name: 'Adicionais',
                      min: 0,
                      max: 3,
                      status: 'AVAILABLE',
                      options: [
                        {
                          id: 'mod-1',
                          name: 'Adicionar bacon',
                          price: { value: option.price ?? 3.5 },
                          status: option.status ?? 'AVAILABLE',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      '/catalogs': [
        { status: 200, body: [{ catalogId: 'cat-1', context: ['DEFAULT'] }] },
      ],
    });

    const pauseOption = {
      type: commandType('PAUSE_CATALOG_OPTION'),
      externalId: 'mod-1',
      idempotencyKey: 'pause-mod-1',
    };

    it('os tres comandos do complemento sao declarados pelo adapter', () => {
      expect(adapterCommands()).toContain('PAUSE_CATALOG_OPTION');
      expect(adapterCommands()).toContain('RESUME_CATALOG_OPTION');
      expect(adapterCommands()).toContain('UPDATE_CATALOG_OPTION_PRICE');
    });

    it('pausa o complemento por PATCH /options/status com o nosso id', async () => {
      const { adapter, calls } = buildAdapter({
        ...catalogStubs(),
        '/options/status': [{ status: 202, body: { batchId: 'option-batch' } }],
        '/batch/': [
          {
            status: 200,
            body: {
              status: 'COMPLETED',
              results: [{ resourceId: 'mod-1', result: 'SUCCESS' }],
            },
          },
        ],
      });

      const outcome = await adapter.sendCommand(context, pauseOption);

      expect(outcome).toEqual({
        kind: 'SUCCESS',
        providerRef: 'option-batch',
      });
      const patch = calls.find((call) => call.url.endsWith('/options/status'));
      expect(patch?.method).toBe('PATCH');
      expect(patch?.url).toContain(
        '/catalog/v2.0/merchants/merchant-1/options/status',
      );
      expect(JSON.parse(String(patch?.body))).toEqual({
        optionId: 'mod-1',
        status: 'UNAVAILABLE',
      });
    });

    it('o PATCH corrige o instantaneo em TODOS os itens que carregam a opcao', async () => {
      // Sem isso o RESUME seguinte, na mesma janela de 30 s, leria o estado
      // velho pelo outro item e viraria "ja esta assim" sem PATCH — o
      // complemento ficaria pausado na loja.
      const { adapter, calls } = buildAdapter({
        ...catalogStubs(),
        '/options/status': [{ status: 202, body: { batchId: 'option-batch' } }],
        '/batch/': [
          {
            status: 200,
            body: {
              status: 'COMPLETED',
              results: [{ resourceId: 'mod-1', result: 'SUCCESS' }],
            },
          },
        ],
      });

      await adapter.sendCommand(context, pauseOption);
      const outcome = await adapter.sendCommand(context, {
        type: commandType('RESUME_CATALOG_OPTION'),
        externalId: 'mod-1',
        idempotencyKey: 'resume-mod-1',
      });

      expect(outcome).toEqual({
        kind: 'SUCCESS',
        providerRef: 'option-batch',
      });
      expect(
        calls.filter((call) => call.url.endsWith('/options/status')).length,
      ).toBe(2);
    });

    it('does not infer an option no-op from a cached value', async () => {
      const { adapter, calls } = buildAdapter({
        ...catalogStubs({ status: 'UNAVAILABLE' }),
        '/options/status': [{ status: 202, body: { batchId: 'option-batch' } }],
        '/batch/': [
          {
            status: 200,
            body: {
              status: 'COMPLETED',
              results: [{ resourceId: 'mod-1', result: 'SUCCESS' }],
            },
          },
        ],
      });
      expect((await adapter.sendCommand(context, pauseOption)).kind).toBe(
        'SUCCESS',
      );
      expect(
        calls.filter((call) => call.url.endsWith('/options/status')),
      ).toHaveLength(1);
    });

    it('complemento fora do catalogo do parceiro e recusa definitiva', async () => {
      const { adapter } = buildAdapter(catalogStubs());

      expect(
        await adapter.sendCommand(context, {
          ...pauseOption,
          externalId: 'mod-inexistente',
        }),
      ).toEqual({
        kind: 'PERMANENT',
        error: 'IFOOD_OPTION_NOT_IN_CATALOG:mod-inexistente',
      });
    });

    it('preco do complemento vai em reais no PATCH /options/price', async () => {
      const { adapter, calls } = buildAdapter({
        ...catalogStubs(),
        '/options/price': [{ status: 202, body: { batchId: 'option-batch' } }],
        '/batch/': [
          {
            status: 200,
            body: {
              status: 'COMPLETED',
              results: [{ resourceId: 'mod-1', result: 'SUCCESS' }],
            },
          },
        ],
      });

      const outcome = await adapter.sendCommand(context, {
        type: commandType('UPDATE_CATALOG_OPTION_PRICE'),
        externalId: 'mod-1',
        idempotencyKey: 'price-mod-1',
        payload: { priceCents: 450 },
      });

      expect(outcome).toEqual({
        kind: 'SUCCESS',
        providerRef: 'option-batch',
      });
      const patch = calls.find((call) => call.url.endsWith('/options/price'));
      expect(patch?.method).toBe('PATCH');
      expect(JSON.parse(String(patch?.body))).toEqual({
        optionId: 'mod-1',
        price: { value: 4.5 },
      });
    });

    it('payload sem centavo inteiro e recusa definitiva sem tocar a rede', async () => {
      const { adapter, calls } = buildAdapter(catalogStubs());

      expect(
        await adapter.sendCommand(context, {
          type: commandType('UPDATE_CATALOG_OPTION_PRICE'),
          externalId: 'mod-1',
          idempotencyKey: 'price-mod-1',
        }),
      ).toEqual({
        kind: 'PERMANENT',
        error: 'IFOOD_OPTION_PRICE_INVALID:undefined',
      });
      expect(calls).toHaveLength(0);
    });

    it('4xx e recusa classificada; 5xx preserva efeito incerto', async () => {
      const rejected = buildAdapter({
        ...catalogStubs(),
        '/options/status': [
          {
            status: 400,
            body: { error: { code: 'BadRequest', message: 'option invalid' } },
          },
        ],
      });
      const outcome = await rejected.adapter.sendCommand(context, pauseOption);
      expect(outcome.kind).toBe('PERMANENT');
      expect(outcome.kind === 'PERMANENT' && outcome.error).toContain(
        'option invalid',
      );

      const unavailable = buildAdapter({
        ...catalogStubs(),
        '/options/status': [{ status: 503 }],
      });
      expect(
        (await unavailable.adapter.sendCommand(context, pauseOption)).kind,
      ).toBe('UNKNOWN');
    });
  });

  /**
   * O LOTE DO PATCH DE CATALOGO (03/09/2026).
   *
   * DEFEITO REAL, e o pior tipo — silencioso. Ate aqui qualquer 2xx do PATCH
   * virava SUCCESS: o comando ficava SUCCEEDED no diario e o instantaneo local
   * de 30 s passava a AFIRMAR que o item ja estava no estado pedido, entao o
   * comando seguinte nem tentava o PATCH. Se o lote falhasse do lado do iFood,
   * o item continuava vendendo esgotado e nada acusava — e o proprio sucesso
   * carimbado apagava o rastro que permitiria descobrir.
   *
   * O QUE A DOC DO PARCEIRO DIZ (developer.ifood.com.br, modulo Catalog,
   * "Utilizando a API"): os PATCH de catalogo respondem com `batchId` e
   * processam DEPOIS; consulte `GET /merchants/{merchantId}/batch/{batchId}`
   * ate `COMPLETED` antes de considerar as mudancas aplicadas, e registre as
   * falhas individuais de `results[]` (`resourceId` + `result`).
   */
  describe('lote assincrono do catalogo (GET /batch/{batchId})', () => {
    // Um item e um complemento no MESMO instantaneo: o lote de erro parcial
    // precisa dos dois para ser o que a homologacao descreve.
    const catalogStubs = () => ({
      '/oauth/token': [TOKEN_OK],
      'includeItems=true': [
        {
          status: 200,
          body: [
            {
              id: 'c1',
              name: 'Lanches',
              status: 'AVAILABLE',
              items: [
                {
                  id: 'i1',
                  externalCode: 'produto-1',
                  name: 'X-Bacon',
                  price: { value: 25 },
                  status: 'AVAILABLE',
                  optionGroups: [
                    {
                      id: 'grupo-1',
                      name: 'Adicionais',
                      min: 0,
                      max: 3,
                      status: 'AVAILABLE',
                      options: [
                        {
                          id: 'mod-1',
                          name: 'Adicionar bacon',
                          price: { value: 3.5 },
                          status: 'AVAILABLE',
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      '/catalogs': [
        { status: 200, body: [{ catalogId: 'cat-1', context: ['DEFAULT'] }] },
      ],
    });

    const pauseItem = {
      type: commandType('PAUSE_CATALOG_ITEM'),
      externalId: 'produto-1',
      idempotencyKey: 'pause-produto-1',
    };
    const pauseOption = {
      type: commandType('PAUSE_CATALOG_OPTION'),
      externalId: 'mod-1',
      idempotencyKey: 'pause-mod-1',
    };
    /** O 202 documentado: aceito para processar, com o lote no corpo. */
    const accepted = (batchId: string) => ({
      status: 202,
      body: { batchId },
    });
    const batchOf = (results: Array<{ resourceId: string; result: string }>) =>
      // `batchStatus` e o nome que a doc usa no corpo do GET do lote.
      ({ status: 200, body: { batchStatus: 'COMPLETED', results } });

    it('so declara sucesso DEPOIS de o lote confirmar o recurso', async () => {
      const { adapter, calls } = buildAdapter({
        ...catalogStubs(),
        '/items/status': [accepted('lote-1')],
        '/batch/': [batchOf([{ resourceId: 'i1', result: 'SUCCESS' }])],
      });

      const outcome = await adapter.sendCommand(context, pauseItem);

      // O `batchId` entra no `providerRef`: e ele que a doc manda guardar para
      // abrir chamado no parceiro sobre esta mudanca.
      expect(outcome).toEqual({
        kind: 'SUCCESS',
        providerRef: 'UNAVAILABLE:i1:lote-1',
      });
      const read = calls.find((call) => call.url.includes('/batch/'));
      expect(read?.method).toBe('GET');
      expect(read?.url).toBe(
        'https://merchant-api.ifood.com.br/catalog/v2.0/merchants/merchant-1/batch/lote-1',
      );
    });

    it('lote que RECUSA o nosso item e recusa definitiva, e o instantaneo nao mente', async () => {
      const { adapter, calls } = buildAdapter({
        ...catalogStubs(),
        '/items/status': [accepted('lote-1'), accepted('lote-2')],
        '/batch/': [
          batchOf([{ resourceId: 'i1', result: 'FAILURE' }]),
          batchOf([{ resourceId: 'i1', result: 'SUCCESS' }]),
        ],
      });

      const refused = await adapter.sendCommand(context, pauseItem);
      expect(refused.kind).toBe('PERMANENT');
      expect(refused.kind === 'PERMANENT' && refused.error).toContain(
        'IFOOD_CATALOG_BATCH_FAILED:lote-1',
      );

      // O ponto do defeito: como o lote recusou, o instantaneo NAO foi mutado
      // e o comando seguinte na mesma janela de 30 s tenta o PATCH de novo em
      // vez de responder "ja esta como pedido".
      const retried = await adapter.sendCommand(context, {
        ...pauseItem,
        idempotencyKey: 'pause-produto-1-b',
      });
      expect(retried.kind).toBe('SUCCESS');
      expect(
        calls.filter((call) => call.url.endsWith('/items/status')).length,
      ).toBe(2);
    });

    it('erro PARCIAL: o item passa e o complemento e recusado no mesmo lote', async () => {
      // O caso que a homologacao descreve textualmente. Cada PATCH nosso leva
      // um recurso so, mas o lote do parceiro fala de todos: a leitura tem de
      // achar a LINHA do nosso recurso, e nao o veredito do lote inteiro.
      const parcial = batchOf([
        { resourceId: 'i1', result: 'SUCCESS' },
        { resourceId: 'mod-1', result: 'FAILURE' },
      ]);
      const { adapter } = buildAdapter({
        ...catalogStubs(),
        '/items/status': [accepted('lote-1')],
        '/options/status': [accepted('lote-1')],
        '/batch/': [parcial],
      });

      expect((await adapter.sendCommand(context, pauseItem)).kind).toBe(
        'SUCCESS',
      );
      const option = await adapter.sendCommand(context, pauseOption);
      expect(option.kind).toBe('PERMANENT');
      // Nomeia o lote E o recurso: sem os dois, quem investiga nao sabe qual
      // complemento o parceiro recusou nem onde procurar do lado dele.
      expect(option.kind === 'PERMANENT' && option.error).toContain(
        'IFOOD_CATALOG_BATCH_FAILED:lote-1',
      );
      expect(option.kind === 'PERMANENT' && option.error).toContain('FAILURE');
    });

    it('lote que fecha SEM citar o nosso recurso nao vira sucesso', async () => {
      const { adapter } = buildAdapter({
        ...catalogStubs(),
        '/items/status': [accepted('lote-1')],
        '/batch/': [batchOf([{ resourceId: 'outro-item', result: 'SUCCESS' }])],
      });

      const outcome = await adapter.sendCommand(context, pauseItem);

      expect(outcome.kind).toBe('UNKNOWN');
      expect(outcome.kind === 'UNKNOWN' && outcome.error).toContain(
        'IFOOD_CATALOG_BATCH_UNCONFIRMED:lote-1',
      );
    });

    it('lote sem `results` mas com falha contada e recusa', async () => {
      // O lote leva UM recurso: uma falha nele e a falha do nosso.
      const { adapter } = buildAdapter({
        ...catalogStubs(),
        '/items/status': [accepted('lote-1')],
        '/batch/': [
          {
            status: 200,
            body: {
              batchStatus: 'COMPLETED',
              successCount: 0,
              failureCount: 1,
            },
          },
        ],
      });

      const outcome = await adapter.sendCommand(context, pauseItem);
      expect(outcome.kind).toBe('PERMANENT');
      expect(outcome.kind === 'PERMANENT' && outcome.error).toContain(
        '1 falha(s) no lote',
      );
    });

    it('lote ainda processando quando o orcamento acaba vira UNKNOWN, nao sucesso', async () => {
      const { adapter, calls } = buildAdapter({
        ...catalogStubs(),
        '/items/status': [accepted('lote-1')],
        '/batch/': [{ status: 200, body: { batchStatus: 'PROCESSING' } }],
      });

      jest.useFakeTimers();
      try {
        const pending = adapter.sendCommand(context, pauseItem);
        await jest.advanceTimersByTimeAsync(
          CATALOG_BATCH_POLL_MAX_WAIT_MS + 1_000,
        );
        const outcome = await pending;
        expect(outcome.kind).toBe('UNKNOWN');
        expect(outcome.kind === 'UNKNOWN' && outcome.error).toContain(
          'lote ainda PROCESSING',
        );
      } finally {
        jest.useRealTimers();
      }
      // Uma consulta imediata + uma por espera do backoff.
      expect(calls.filter((call) => call.url.includes('/batch/')).length).toBe(
        CATALOG_BATCH_POLL_BACKOFF_MS.length + 1,
      );
    });

    it('status desconhecido do lote nao e carimbado como aplicado', async () => {
      // Vocabulario novo do parceiro custa uma espera, nunca um sucesso.
      const { adapter } = buildAdapter({
        ...catalogStubs(),
        '/items/status': [accepted('lote-1')],
        '/batch/': [{ status: 200, body: { batchStatus: 'PARTIALLY_DONE' } }],
      });

      jest.useFakeTimers();
      try {
        const pending = adapter.sendCommand(context, pauseItem);
        await jest.advanceTimersByTimeAsync(
          CATALOG_BATCH_POLL_MAX_WAIT_MS + 1_000,
        );
        expect((await pending).kind).toBe('UNKNOWN');
      } finally {
        jest.useRealTimers();
      }
    });

    it('lote que responde FAILED e recusa definitiva', async () => {
      const { adapter } = buildAdapter({
        ...catalogStubs(),
        '/items/price': [accepted('lote-1')],
        '/batch/': [{ status: 200, body: { batchStatus: 'FAILED' } }],
      });

      const outcome = await adapter.sendCommand(context, {
        type: commandType('UPDATE_CATALOG_ITEM_PRICE'),
        externalId: 'produto-1',
        idempotencyKey: 'price-produto-1',
        payload: { priceCents: 3000 },
      });

      expect(outcome.kind).toBe('PERMANENT');
      expect(outcome.kind === 'PERMANENT' && outcome.error).toContain(
        'IFOOD_CATALOG_BATCH_FAILED:lote-1',
      );
    });

    it('GET do lote recusado nao vira sucesso — nem quando e 404', async () => {
      const { adapter } = buildAdapter({
        ...catalogStubs(),
        '/options/price': [accepted('lote-1')],
        '/batch/': [{ status: 404 }],
      });

      const outcome = await adapter.sendCommand(context, {
        type: commandType('UPDATE_CATALOG_OPTION_PRICE'),
        externalId: 'mod-1',
        idempotencyKey: 'price-mod-1',
        payload: { priceCents: 500 },
      });

      expect(outcome.kind).toBe('UNKNOWN');
      expect(outcome.kind === 'UNKNOWN' && outcome.error).toContain('HTTP 404');
    });

    it('o complemento confirmado pelo lote carrega o batchId no recibo', async () => {
      const { adapter } = buildAdapter({
        ...catalogStubs(),
        '/options/status': [accepted('lote-9')],
        '/batch/': [batchOf([{ resourceId: 'mod-1', result: 'SUCCESS' }])],
      });

      expect(await adapter.sendCommand(context, pauseOption)).toEqual({
        kind: 'SUCCESS',
        providerRef: 'lote-9',
      });
    });

    it('2xx SEM batchId mantem a leitura antiga e nao consulta lote nenhum', async () => {
      // Ambiente que responde 204 sem corpo continua funcionando: transformar
      // a ausencia de lote em duvida pararia o "86" onde ele ja funcionava.
      const { adapter, calls } = buildAdapter({
        ...catalogStubs(),
        '/items/status': [{ status: 204 }],
      });

      expect(await adapter.sendCommand(context, pauseItem)).toEqual({
        kind: 'SUCCESS',
        providerRef: 'UNAVAILABLE:i1',
      });
      expect(calls.some((call) => call.url.includes('/batch/'))).toBe(false);
    });

    /**
     * A PUBLICACAO TAMBEM E UM LOTE (03/09/2026).
     *
     * O `PUT /items` responde com `batchId` como os PATCH. O 2xx dele virava
     * SUCCESS, e e desse SUCCESS que `catalog-publication.service` deriva o
     * vinculo com `publishedAt` — o sistema carimbava "publicado em" com base
     * num "recebi". Aqui o lote decide, e a diferenca para os PATCH e o alvo:
     * o PUT manda o item, os grupos e TODAS as opcoes de uma vez, entao
     * QUALQUER linha recusada e recusa da publicacao (o erro parcial que a
     * homologacao descreve: item aceito, complemento recusado).
     */
    it('a publicacao so e sucesso quando o lote fecha sem falha', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/batch/': [
          {
            status: 200,
            body: {
              batchStatus: 'COMPLETED',
              results: [
                { resourceId: 'i1', result: 'SUCCESS' },
                { resourceId: 'mod-1', result: 'SUCCESS' },
              ],
            },
          },
        ],
        '/items': [{ status: 202, body: { batchId: 'lote-pub' } }],
      });

      expect(
        await adapter.publishPartnerItem(context, {
          item: { id: 'i1' },
          products: [],
          optionGroups: [],
          options: [],
        }),
      ).toEqual({
        kind: 'SUCCESS',
        providerRef: 'lote-pub',
      });
      expect(calls.some((call) => call.url.includes('/batch/'))).toBe(true);
    });

    it('lote com erro PARCIAL recusa a publicacao inteira e nomeia o recurso', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/batch/': [
          {
            status: 200,
            body: {
              batchStatus: 'COMPLETED',
              results: [
                { resourceId: 'i1', result: 'SUCCESS' },
                {
                  resourceId: 'mod-1',
                  result: 'FAILURE',
                  error: { message: 'option price is required' },
                },
              ],
            },
          },
        ],
        '/items': [{ status: 202, body: { batchId: 'lote-pub' } }],
      });

      const outcome = await adapter.publishPartnerItem(context, {
        item: { id: 'i1' },
        products: [],
        optionGroups: [],
        options: [],
      });

      // PERMANENT, e nao SUCCESS: o item subiu, o complemento nao, e um
      // cardapio com complemento faltando nao e um cardapio publicado.
      expect(outcome.kind).toBe('PERMANENT');
      expect(outcome.kind === 'PERMANENT' && outcome.error).toContain('mod-1');
      expect(outcome.kind === 'PERMANENT' && outcome.error).toContain(
        'option price is required',
      );
    });

    it('lote da publicacao nao confirmado vira UNKNOWN — sem publishedAt', async () => {
      // UNKNOWN vira o desfecho UNKNOWN do item no relatorio, e
      // `linkPublishedItems` so grava vinculo para PUBLISHED/UNCHANGED: a data
      // de publicacao nao nasce de um lote que ninguem confirmou.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/batch/': [{ status: 200, body: { batchStatus: 'PROCESSING' } }],
        '/items': [{ status: 202, body: { batchId: 'lote-pub' } }],
      });

      jest.useFakeTimers();
      try {
        const pending = adapter.publishPartnerItem(context, { item: {} });
        await jest.advanceTimersByTimeAsync(
          CATALOG_BATCH_POLL_MAX_WAIT_MS + 1_000,
        );
        expect((await pending).kind).toBe('UNKNOWN');
      } finally {
        jest.useRealTimers();
      }
    });
  });

  /**
   * A-14 (auditoria Catalog, 22/08/2026): cada comando de item custava 3
   * chamadas (2 GETs do catalogo + 1 PATCH). N comandos no mesmo drain agora
   * custam 2 GETs + N PATCHes: o instantaneo e cacheado por conexao por 30 s
   * e esquecido por toda escrita no catalogo.
   */
  describe('instantaneo do catalogo cacheado para os comandos de item', () => {
    const catalogStubs = () => ({
      '/oauth/token': [TOKEN_OK],
      'includeItems=true': [
        {
          status: 200,
          body: [
            {
              id: 'c1',
              name: 'Lanches',
              status: 'AVAILABLE',
              items: [
                {
                  id: 'i1',
                  externalCode: 'produto-1',
                  name: 'X-Salada',
                  price: { value: 10 },
                  status: 'AVAILABLE',
                },
                {
                  id: 'i2',
                  externalCode: 'produto-2',
                  name: 'X-Bacon',
                  price: { value: 12 },
                  status: 'AVAILABLE',
                },
                {
                  id: 'i3',
                  externalCode: 'produto-3',
                  name: 'X-Tudo',
                  price: { value: 15 },
                  status: 'AVAILABLE',
                },
              ],
            },
          ],
        },
      ],
      '/catalogs': [
        {
          status: 200,
          body: [{ catalogId: 'cat-1', context: ['DEFAULT'] }],
        },
      ],
      '/items/status': [{ status: 200 }],
      '/items/price': [{ status: 200 }],
    });
    const catalogGets = (calls: HttpRequest[]) =>
      calls.filter(
        (call) =>
          call.method === 'GET' &&
          (call.url.includes('/catalogs') || call.url.includes('includeItems')),
      ).length;
    const patches = (calls: HttpRequest[]) =>
      calls.filter((call) => call.method === 'PATCH').length;
    const pause = (externalId: string) => ({
      type: commandType('PAUSE_CATALOG_ITEM'),
      externalId,
      idempotencyKey: `pause-${externalId}`,
    });

    it('N comandos no mesmo drain custam 2 GETs + N PATCHes', async () => {
      const { adapter, calls } = buildAdapter(catalogStubs());

      await adapter.sendCommand(context, pause('produto-1'));
      await adapter.sendCommand(context, pause('produto-2'));
      await adapter.sendCommand(context, {
        type: commandType('UPDATE_CATALOG_ITEM_PRICE'),
        externalId: 'produto-3',
        idempotencyKey: 'price-3',
        payload: { priceCents: 1990 },
      });

      expect(catalogGets(calls)).toBe(2);
      expect(patches(calls)).toBe(3);
    });

    it('o PATCH corrige o instantaneo: pausar e retomar o MESMO item na janela faz os dois PATCHes', async () => {
      const { adapter, calls } = buildAdapter(catalogStubs());

      await adapter.sendCommand(context, pause('produto-1'));
      const outcome = await adapter.sendCommand(context, {
        type: commandType('RESUME_CATALOG_ITEM'),
        externalId: 'produto-1',
        idempotencyKey: 'resume-1',
      });

      // Sem a correcao o instantaneo diria AVAILABLE e o RESUME viraria
      // "ja esta assim" sem PATCH — a loja ficaria pausada.
      expect(outcome).toEqual({ kind: 'SUCCESS', providerRef: 'AVAILABLE:i1' });
      expect(patches(calls)).toBe(2);
      expect(catalogGets(calls)).toBe(2);
    });

    it('a publicacao de item esquece o instantaneo: o comando seguinte rele o catalogo', async () => {
      const { adapter, calls } = buildAdapter({
        ...catalogStubs(),
        '/items': [{ status: 200 }],
      });

      await adapter.sendCommand(context, pause('produto-1'));
      await adapter.publishPartnerItem(context, { item: {} });
      await adapter.sendCommand(context, pause('produto-2'));

      expect(catalogGets(calls)).toBe(4);
    });

    it('o instantaneo vence em 30 s; a conexao e a chave (outra conexao rele)', async () => {
      const { adapter, calls } = buildAdapter(catalogStubs());
      const clock = jest.spyOn(Date, 'now');
      clock.mockReturnValue(1_000_000);
      await adapter.sendCommand(context, pause('produto-1'));
      clock.mockReturnValue(1_000_000 + CATALOG_SNAPSHOT_CACHE_TTL_MS - 1);
      await adapter.sendCommand(context, pause('produto-2'));
      expect(catalogGets(calls)).toBe(2);

      clock.mockReturnValue(1_000_000 + CATALOG_SNAPSHOT_CACHE_TTL_MS + 1);
      await adapter.sendCommand(context, pause('produto-3'));
      expect(catalogGets(calls)).toBe(4);

      await adapter.sendCommand(
        { ...context, connectionId: 'conn-2' },
        pause('produto-1'),
      );
      expect(catalogGets(calls)).toBe(6);
      clock.mockRestore();
    });
  });

  /**
   * A-04 (auditoria Order, 22/08/2026): resposta da loja ao cancelamento
   * pedido pelo CLIENTE. 202 = registrada; 409 = o parceiro ja decidiu.
   */
  describe('ACCEPT_/DENY_CONSUMER_CANCELLATION', () => {
    const decision = (name: string) => ({
      type: commandType(name),
      externalId: 'order-1',
      idempotencyKey: `${name}-1`,
    });

    it('sao comandos declarados pelo adapter', () => {
      expect(adapterCommands()).toEqual(
        expect.arrayContaining([
          'ACCEPT_CONSUMER_CANCELLATION',
          'DENY_CONSUMER_CANCELLATION',
        ]),
      );
    });

    it('aceitar = POST /orders/{id}/acceptCancellation; negar = /denyCancellation (202 = SUCCESS)', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/acceptCancellation': [{ status: 202 }],
        '/denyCancellation': [{ status: 202 }],
      });

      expect(
        await adapter.sendCommand(
          context,
          decision('ACCEPT_CONSUMER_CANCELLATION'),
        ),
      ).toEqual({ kind: 'SUCCESS', providerRef: 'acceptCancellation:order-1' });
      expect(
        await adapter.sendCommand(
          context,
          decision('DENY_CONSUMER_CANCELLATION'),
        ),
      ).toEqual({ kind: 'SUCCESS', providerRef: 'denyCancellation:order-1' });

      const posts = calls.filter(
        (call) => call.method === 'POST' && call.url.includes('/order/'),
      );
      expect(posts.map((call) => call.url)).toEqual([
        expect.stringContaining(
          '/order/v1.0/orders/order-1/acceptCancellation',
        ),
        expect.stringContaining('/order/v1.0/orders/order-1/denyCancellation'),
      ]);
    });

    it('409 = o parceiro JA decidiu: PERMANENT com codigo proprio, nunca SUCCESS', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/acceptCancellation': [
          {
            status: 409,
            body: { error: { code: 'Conflict', message: 'already decided' } },
          },
        ],
      });
      const outcome = await adapter.sendCommand(
        context,
        decision('ACCEPT_CONSUMER_CANCELLATION'),
      );
      expect(outcome.kind).toBe('PERMANENT');
      expect(outcome.kind === 'PERMANENT' && outcome.error).toContain(
        'IFOOD_CONSUMER_CANCELLATION_ALREADY_DECIDED',
      );
    });

    it('outros 4xx sao permanentes; 5xx/429 transitorios', async () => {
      const bad = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/denyCancellation': [{ status: 400, body: { message: 'nope' } }],
      });
      expect(
        (
          await bad.adapter.sendCommand(
            context,
            decision('DENY_CONSUMER_CANCELLATION'),
          )
        ).kind,
      ).toBe('PERMANENT');

      const down = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/denyCancellation': [{ status: 503 }],
      });
      expect(
        (
          await down.adapter.sendCommand(
            context,
            decision('DENY_CONSUMER_CANCELLATION'),
          )
        ).kind,
      ).toBe('TRANSIENT');
    });
  });

  describe('fetchPartnerCatalog', () => {
    const CATALOGS_OK: StubResponse = {
      status: 200,
      body: [{ catalogId: 'cat-1', context: ['DEFAULT'] }],
    };

    it('falha de leitura das categorias derruba a leitura, nunca vira catalogo vazio', async () => {
      // Um 429 tratado como lista vazia faria o planejador ver "loja vazia":
      // todo item CREATE, zero orfaos, e a publicacao criaria secoes
      // duplicadas ao lado das existentes — com fingerprint valido, porque
      // preview e publish leriam o mesmo vazio.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'includeItems=true': [{ status: 429, body: { error: 'rate limit' } }],
        '/catalogs': [CATALOGS_OK],
      });

      await expect(adapter.fetchPartnerCatalog(context)).rejects.toMatchObject({
        name: 'IntegrationAdapterError',
        code: 'IFOOD_CATALOG_UNREADABLE',
        retryable: true,
      });
    });

    it('corpo 2xx que nao e lista tambem derruba, com codigo proprio', async () => {
      // HTML de proxy ou objeto de erro com 200 e o mesmo modo de falha
      // silencioso: catalogo vazio inventado.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'includeItems=true': [{ status: 200, body: { message: 'oops' } }],
        '/catalogs': [CATALOGS_OK],
      });

      await expect(adapter.fetchPartnerCatalog(context)).rejects.toMatchObject({
        code: 'IFOOD_CATALOG_MALFORMED',
        retryable: false,
      });
    });

    it('le status da secao e descricao do item para o planejador comparar', async () => {
      // Sem o status, secao pausada no portal seria reusada sem aviso; sem a
      // descricao, mudanca so de texto viraria UNCHANGED para sempre.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'includeItems=true': [
          {
            status: 200,
            body: [
              {
                id: 'c1',
                name: 'Sobremesas',
                status: 'UNAVAILABLE',
                items: [
                  {
                    id: 'i1',
                    externalCode: 'p1',
                    name: 'Pudim',
                    price: { value: 12.5 },
                    status: 'AVAILABLE',
                    description: 'Com calda',
                  },
                ],
              },
            ],
          },
        ],
        '/catalogs': [CATALOGS_OK],
      });

      const snapshot = await adapter.fetchPartnerCatalog(context);

      expect(snapshot.categories[0]).toMatchObject({
        id: 'c1',
        status: 'UNAVAILABLE',
      });
      expect(snapshot.items[0]).toMatchObject({
        description: 'Com calda',
        priceCents: 1250,
      });
    });

    it('le grupos de complementos com opcoes completas, no formato da listagem real', async () => {
      // Formato provado contra a API: a listagem traz os grupos com opcoes
      // (nome, preco, status) — e o que permite ao planejador dizer UNCHANGED
      // com honestidade em vez de republicar tudo sempre.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'includeItems=true': [
          {
            status: 200,
            body: [
              {
                id: 'c1',
                name: 'Burgers',
                status: 'AVAILABLE',
                items: [
                  {
                    id: 'i1',
                    externalCode: 'p1',
                    name: 'Burger da Casa',
                    price: { value: 32 },
                    status: 'AVAILABLE',
                    imagePath: '',
                    hasOptionGroups: true,
                    optionGroups: [
                      {
                        id: 'g1',
                        name: 'Ponto da carne',
                        externalCode: 'g1',
                        min: 1,
                        max: 1,
                        sequence: 0,
                        index: 0,
                        status: 'AVAILABLE',
                        options: [
                          {
                            id: 'o1',
                            name: 'Ao ponto',
                            imagePath:
                              'https://cdn.ifood.com.br/merchant-1/opcao.png',
                            externalCode: 'o1',
                            productId: 'o1',
                            status: 'AVAILABLE',
                            sequence: 0,
                            index: 0,
                            price: { value: 0 },
                          },
                          {
                            id: 'o2',
                            name: 'Bacon',
                            externalCode: 'o2',
                            productId: 'o2',
                            status: 'UNAVAILABLE',
                            sequence: 1,
                            index: 1,
                            price: { value: 5.5 },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
        '/catalogs': [CATALOGS_OK],
      });

      const snapshot = await adapter.fetchPartnerCatalog(context);

      expect(snapshot.items[0].optionGroups).toEqual([
        {
          id: 'g1',
          name: 'Ponto da carne',
          min: 1,
          max: 1,
          sequence: 0,
          status: 'AVAILABLE',
          options: [
            {
              id: 'o1',
              name: 'Ao ponto',
              productId: 'o1',
              sequence: 0,
              priceCents: 0,
              status: 'AVAILABLE',
              imagePath: 'https://cdn.ifood.com.br/merchant-1/opcao.png',
            },
            {
              id: 'o2',
              productId: 'o2',
              sequence: 1,
              name: 'Bacon',
              priceCents: 550,
              status: 'UNAVAILABLE',
            },
          ],
        },
      ]);
      // A listagem devolve `""` para item sem foto: vira null ("sem foto la"),
      // nunca string vazia circulando pelo planejador.
      expect(snapshot.items[0].imagePath).toBeNull();
    });

    it('imagePath preenchido chega como a URL de CDN que a listagem devolve', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'includeItems=true': [
          {
            status: 200,
            body: [
              {
                id: 'c1',
                name: 'Bebidas',
                status: 'AVAILABLE',
                items: [
                  {
                    id: 'i1',
                    externalCode: 'p1',
                    name: 'Cerveja',
                    price: { value: 6 },
                    status: 'AVAILABLE',
                    imagePath:
                      'https://static-images.ifood.com.br/pratos/m1/foto.png',
                    optionGroups: [],
                  },
                ],
              },
            ],
          },
        ],
        '/catalogs': [CATALOGS_OK],
      });

      const snapshot = await adapter.fetchPartnerCatalog(context);

      expect(snapshot.items[0].imagePath).toBe(
        'https://static-images.ifood.com.br/pratos/m1/foto.png',
      );
      expect(snapshot.items[0].optionGroups).toEqual([]);
    });

    it('item sem campos de foto/grupos nao ganha valor inventado', async () => {
      // Ausencia afirma "o parceiro nao contou" — o planejador decide o
      // conservadorismo, nao o adapter.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'includeItems=true': [
          {
            status: 200,
            body: [
              {
                id: 'c1',
                name: 'Bebidas',
                status: 'AVAILABLE',
                items: [
                  {
                    id: 'i1',
                    externalCode: 'p1',
                    name: 'Suco',
                    price: { value: 8 },
                    status: 'AVAILABLE',
                  },
                ],
              },
            ],
          },
        ],
        '/catalogs': [CATALOGS_OK],
      });

      const snapshot = await adapter.fetchPartnerCatalog(context);

      expect('imagePath' in snapshot.items[0]).toBe(false);
      expect('optionGroups' in snapshot.items[0]).toBe(false);
    });

    it('item sem campo de descricao nao ganha null inventado', async () => {
      // null afirma "sem descricao la"; ausencia afirma "o parceiro nao
      // contou". Inventar null condenaria todo item com descricao local a
      // UPDATE eterno.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'includeItems=true': [
          {
            status: 200,
            body: [
              {
                id: 'c1',
                name: 'Sobremesas',
                status: 'AVAILABLE',
                items: [
                  {
                    id: 'i1',
                    externalCode: 'p1',
                    name: 'Pudim',
                    price: { value: 10 },
                    status: 'AVAILABLE',
                  },
                ],
              },
            ],
          },
        ],
        '/catalogs': [CATALOGS_OK],
      });

      const snapshot = await adapter.fetchPartnerCatalog(context);

      expect('description' in snapshot.items[0]).toBe(false);
    });
  });

  describe('uploadCatalogImage', () => {
    const png = () =>
      sharp({
        create: {
          width: 4,
          height: 4,
          channels: 4,
          background: { r: 234, g: 29, b: 44, alpha: 0.5 },
        },
      })
        .png()
        .toBuffer();

    it('envia o corpo com prefixo data-URI e devolve o caminho relativo', async () => {
      // Provado contra a API real: base64 puro responde 400 "NotABase64" — o
      // prefixo `data:<mime>;base64,` faz parte do contrato.
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/image/upload': [
          { status: 201, body: { imagePath: 'merchant-1/foto.png' } },
        ],
      });
      const base64 = (await png()).toString('base64');

      const uploaded = await adapter.uploadCatalogImage(context, {
        base64,
        contentType: 'image/png',
      });

      expect(uploaded).toEqual({ imagePath: 'merchant-1/foto.png' });
      const upload = calls.find((call) => call.url.includes('/image/upload'));
      expect(upload?.method).toBe('POST');
      expect(upload?.url).toContain(
        '/catalog/v2.0/merchants/merchant-1/image/upload',
      );
      // PNG passa intacto: mesmos bytes, mesmo hash de cache.
      expect(JSON.parse(upload?.body ?? '{}')).toEqual({
        image: `data:image/png;base64,${base64}`,
      });
    });

    it('foto WebP do aparelho vira JPEG antes do envio (o parceiro so aceita jpg/png)', async () => {
      // Medido em 12/11/2026: WebP responde 400 "Invalid image type. Image
      // type must be jpg,jpeg,png". O cabecalho mente de proposito: a decisao
      // e pelo conteudo.
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/image/upload': [
          { status: 201, body: { imagePath: 'merchant-1/foto.jpg' } },
        ],
      });
      const webp = await sharp(await png())
        .webp()
        .toBuffer();

      await adapter.uploadCatalogImage(context, {
        base64: webp.toString('base64'),
        contentType: 'image/png',
      });

      const upload = calls.find((call) => call.url.includes('/image/upload'));
      const sent = (JSON.parse(upload?.body ?? '{}') as { image: string })
        .image;
      expect(sent.startsWith('data:image/jpeg;base64,')).toBe(true);
      const bytes = Buffer.from(sent.split(',')[1], 'base64');
      const meta = await sharp(bytes).metadata();
      expect(meta.format).toBe('jpeg');
      expect([meta.width, meta.height]).toEqual([4, 4]);
      // Transparencia vira fundo branco, nunca preto.
      const { data } = await sharp(bytes)
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect(data[0]).toBeGreaterThan(200);
    });

    it('arquivo que nao e imagem falha antes de qualquer chamada ao parceiro', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/image/upload': [{ status: 201, body: { imagePath: 'x' } }],
      });

      await expect(
        adapter.uploadCatalogImage(context, {
          base64: Buffer.from('<html>nao sou foto</html>').toString('base64'),
          contentType: 'image/webp',
        }),
      ).rejects.toThrow('convertido para JPG');
      expect(calls).toHaveLength(0);
    });

    it('recusa do parceiro lanca com o motivo, e 5xx marca como repetivel', async () => {
      const base64 = (await png()).toString('base64');
      const rejected = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/image/upload': [
          { status: 400, body: { error: { message: 'NotABase64' } } },
        ],
      });
      await expect(
        rejected.adapter.uploadCatalogImage(context, {
          base64,
          contentType: 'image/png',
        }),
      ).rejects.toMatchObject({
        code: 'IFOOD_IMAGE_UPLOAD_FAILED',
        retryable: false,
        message: expect.stringContaining('NotABase64'),
      });

      const unstable = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/image/upload': [{ status: 503 }],
      });
      await expect(
        unstable.adapter.uploadCatalogImage(context, {
          base64,
          contentType: 'image/png',
        }),
      ).rejects.toMatchObject({
        code: 'IFOOD_IMAGE_UPLOAD_FAILED',
        retryable: true,
      });
    });

    it('2xx sem imagePath tambem e falha — cache apontando para o nada e pior', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/image/upload': [{ status: 201, body: {} }],
      });

      await expect(
        adapter.uploadCatalogImage(context, {
          base64: (await png()).toString('base64'),
          contentType: 'image/png',
        }),
      ).rejects.toMatchObject({ code: 'IFOOD_IMAGE_PATH_ABSENT' });
    });
  });

  /**
   * Eventos DELIVERY (ASSIGN_DRIVER, PICKUP/DROP_CODE...) nao sao estado de
   * pedido: nao viram registro canonico, mas alimentam a logistica do vinculo.
   * Eles saem na MESMA pagina que sera confirmada — um segundo polling
   * disputaria a fila com o ack e perderia eventos.
   */
  describe('eventos enriquecidos de logistica (fullCode/metadata)', () => {
    it('pull expoe channelEvents com fullCode, metadata e createdAt', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              { id: 'evt-1', code: 'PLC', orderId: 'order-1' },
              {
                id: 'evt-2',
                code: 'ADR',
                fullCode: 'ASSIGN_DRIVER',
                orderId: 'order-1',
                createdAt: '2026-07-31T12:00:00Z',
                metadata: {
                  deliveryId: 'del-1',
                  deliveryType: 'MAIN',
                  workerName: 'Maria Entregadora',
                  workerPhotoUrl: 'https://cdn/foto.png',
                  workerVehicleType: 'MOTORCYCLE',
                },
              },
            ],
          },
        ],
        '/order/v1.0/orders/': [
          {
            status: 200,
            body: { id: 'order-1', displayId: '7352', items: [] },
          },
        ],
      });

      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 50,
      });

      expect(page.channelEvents).toHaveLength(2);
      expect(page.channelEvents[1]).toEqual({
        id: 'evt-2',
        code: 'ADR',
        fullCode: 'ASSIGN_DRIVER',
        orderId: 'order-1',
        merchantId: null,
        createdAt: '2026-07-31T12:00:00Z',
        metadata: expect.objectContaining({
          workerName: 'Maria Entregadora',
          workerVehicleType: 'MOTORCYCLE',
        }),
      });
      // O evento de logistica tambem e confirmado: evento nao confirmado
      // volta em todo polling para sempre.
      expect(page.acknowledgeTokens).toEqual(['evt-1', 'evt-2']);
      // E nao vira registro canonico proprio: nao e estado de pedido.
      expect(page.records).toHaveLength(1);
    });

    it('NAO confirma evento de pedido alem do corte de limit — ele precisa voltar', async () => {
      // Pico de almoco: mais pedidos na fila de eventos do que o pageSize.
      // Confirmar o excedente sem materializar o perderia para sempre (o
      // iFood nao reentrega evento confirmado) — 10 vendas morreriam em
      // silencio ate o CAN por decurso de prazo chegar.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              { id: 'evt-a', code: 'PLC', orderId: 'order-a' },
              { id: 'evt-b', code: 'PLC', orderId: 'order-b' },
              { id: 'evt-c', code: 'PLC', orderId: 'order-c' },
              { id: 'evt-keepalive', code: 'KEEPALIVE' },
            ],
          },
        ],
        '/order/v1.0/orders/order-a': [
          { status: 200, body: { id: 'order-a', items: [] } },
        ],
        '/order/v1.0/orders/order-b': [
          { status: 200, body: { id: 'order-b', items: [] } },
        ],
      });

      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 2,
      });

      // So dois pedidos couberam nesta pagina...
      expect(page.records.map((record) => record.externalId)).toEqual([
        'order-a',
        'order-b',
      ]);
      // ...entao o terceiro NAO e confirmado e volta no proximo polling. O
      // KEEPALIVE (ignorado de proposito) segue confirmado, como a doc manda.
      expect(page.acknowledgeTokens).toEqual([
        'evt-a',
        'evt-b',
        'evt-keepalive',
      ]);
    });

    it('metadata ausente vira null, nunca lanca', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              {
                id: 'evt-1',
                code: 'DAR',
                fullCode: 'DELIVERY_PICKUP_CODE_REQUESTED',
                orderId: 'order-1',
              },
            ],
          },
        ],
      });

      const events = await adapter.pollEvents(context);

      expect(events).toEqual([
        {
          id: 'evt-1',
          code: 'DAR',
          fullCode: 'DELIVERY_PICKUP_CODE_REQUESTED',
          orderId: 'order-1',
          merchantId: null,
          createdAt: null,
          metadata: null,
        },
      ]);
    });

    it('preserva o merchantId do evento (chave de roteamento da URL unica do webhook)', async () => {
      // O saneador e UM so para polling e webhook. Descartar o merchantId
      // aqui deixava a URL unica por app sem como saber de quem e o evento.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              { id: 'evt-1', code: 'PLC', orderId: 'o1', merchantId: ' m-1 ' },
              { id: 'evt-2', code: 'PLC', orderId: 'o2', merchantId: '' },
              { id: 'evt-3', code: 'PLC', orderId: 'o3', merchantId: 42 },
            ],
          },
        ],
      });

      const events = await adapter.pollEvents(context);

      expect(events.map((event) => event.merchantId)).toEqual([
        'm-1',
        null,
        null,
      ]);
    });

    it('evento sem fullCode segue vivo com os campos historicos', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          { status: 200, body: [{ id: 'evt-1', code: 'PLC', orderId: 'o1' }] },
        ],
      });

      const events = await adapter.pollEvents(context);

      expect(events[0]).toMatchObject({
        id: 'evt-1',
        code: 'PLC',
        orderId: 'o1',
        fullCode: null,
        metadata: null,
      });
    });
  });

  describe('fetchDeliveryTracking (logistica DO iFood)', () => {
    it('200 devolve posicao e ETAs, tolerante a campo ausente', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/tracking': [
          {
            status: 200,
            body: {
              latitude: -23.55,
              longitude: -46.63,
              expectedDelivery: '2026-07-31T13:40:00Z',
              trackDate: '2026-07-31T13:20:00Z',
            },
          },
        ],
      });

      const tracking = await adapter.fetchDeliveryTracking(context, 'order-1');

      expect(tracking).toEqual({
        unavailable: false,
        latitude: -23.55,
        longitude: -46.63,
        expectedDelivery: '2026-07-31T13:40:00Z',
        trackDate: '2026-07-31T13:20:00Z',
        pickupEtaStart: null,
        deliveryEtaEnd: null,
      });
      const call = calls.find((entry) => entry.url.includes('/tracking'));
      expect(call?.url).toContain('/order/v1.0/orders/order-1/tracking');
      expect(call?.method).toBe('GET');
    });

    /**
     * Provado por sonda no sandbox (2026-07-31): antes do ASSIGN_DRIVER o
     * endpoint responde 404 {"code":"TrackNotFound"}. Isso e ESTADO — o
     * sandbox nunca mobiliza entregador fisico — e tratar como erro deixaria
     * a UI gritando sobre um pedido perfeitamente normal.
     */
    it('404 e estado NOT_ALLOCATED, nunca erro', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/tracking': [
          {
            status: 404,
            body: {
              code: 'TrackNotFound',
              status: 404,
              message: 'Track not found',
            },
          },
        ],
      });

      await expect(
        adapter.fetchDeliveryTracking(context, 'order-1'),
      ).resolves.toEqual({ unavailable: true, reason: 'NOT_ALLOCATED' });
    });

    it('coordenada 0,0 vira null — Golfo da Guine nao e entregador', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/tracking': [{ status: 200, body: { latitude: 0, longitude: 0 } }],
      });

      const tracking = await adapter.fetchDeliveryTracking(context, 'order-1');

      expect(tracking).toMatchObject({ latitude: null, longitude: null });
    });

    it('5xx lanca erro tipado repetivel com a reclamacao do parceiro', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/tracking': [
          { status: 503, body: { message: 'upstream indisponivel' } },
        ],
      });

      await expect(
        adapter.fetchDeliveryTracking(context, 'order-1'),
      ).rejects.toMatchObject({
        code: 'IFOOD_TRACKING_FAILED',
        retryable: true,
        message: expect.stringContaining('upstream indisponivel'),
      });
    });

    it('2xx que nao e objeto JSON e recusado, nao vira mapa vazio', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/tracking': [{ status: 200, body: '<html>proxy</html>' }],
      });

      await expect(
        adapter.fetchDeliveryTracking(context, 'order-1'),
      ).rejects.toMatchObject({ code: 'IFOOD_TRACKING_MALFORMED' });
    });
  });

  /**
   * A doc oficial diverge entre `valid` e `success` no corpo do 200 — o
   * parser aceita os dois. Qualquer outro shape lanca: inventar `true`
   * validaria codigo errado; inventar `false` negaria coleta legitima.
   */
  describe('validatePickupCode / verifyDeliveryCode', () => {
    it('le `valid` do corpo e envia {code} no caminho de COLETA', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/validatePickupCode': [{ status: 200, body: { valid: true } }],
      });

      const result = await adapter.validatePickupCode(
        context,
        'order-1',
        '1234',
      );

      expect(result).toEqual({ valid: true });
      const call = calls.find((entry) =>
        entry.url.includes('validatePickupCode'),
      );
      expect(call?.url).toContain(
        '/order/v1.0/orders/order-1/validatePickupCode',
      );
      expect(call?.method).toBe('POST');
      expect(JSON.parse(call?.body ?? '{}')).toEqual({ code: '1234' });
    });

    it('le `success` quando o parceiro responde no outro dialeto da doc', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/verifyDeliveryCode': [{ status: 200, body: { success: false } }],
      });

      await expect(
        adapter.verifyDeliveryCode(context, 'order-1', '9999'),
      ).resolves.toEqual({ valid: false });
    });

    it('entrega na porta usa o caminho separado verifyDeliveryCode', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/verifyDeliveryCode': [{ status: 200, body: { valid: true } }],
      });

      await adapter.verifyDeliveryCode(context, 'order-1', '4321');

      const call = calls.find((entry) =>
        entry.url.includes('verifyDeliveryCode'),
      );
      expect(call?.url).toContain(
        '/order/v1.0/orders/order-1/verifyDeliveryCode',
      );
    });

    it('2xx sem valid nem success lanca com o corpo descrito', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/validatePickupCode': [
          { status: 200, body: { message: 'shape novo' } },
        ],
      });

      await expect(
        adapter.validatePickupCode(context, 'order-1', '1234'),
      ).rejects.toMatchObject({
        code: 'IFOOD_PICKUP_CODE_VALIDATION_FAILED',
        message: expect.stringContaining('shape novo'),
      });
    });

    it('recusa do parceiro carrega a reclamacao; 5xx e repetivel', async () => {
      const rejected = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/validatePickupCode': [
          { status: 400, body: { error: { message: 'code invalido' } } },
        ],
      });
      await expect(
        rejected.adapter.validatePickupCode(context, 'order-1', '0000'),
      ).rejects.toMatchObject({
        retryable: false,
        message: expect.stringContaining('code invalido'),
      });

      const unstable = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/verifyDeliveryCode': [{ status: 503 }],
      });
      await expect(
        unstable.adapter.verifyDeliveryCode(context, 'order-1', '0000'),
      ).rejects.toMatchObject({
        code: 'IFOOD_DELIVERY_CODE_VERIFY_FAILED',
        retryable: true,
      });
    });

    it('codigo vazio nao gera chamada de rede', async () => {
      const { adapter, calls } = buildAdapter({ '/oauth/token': [TOKEN_OK] });

      await expect(
        adapter.validatePickupCode(context, 'order-1', '   '),
      ).rejects.toMatchObject({ code: 'IFOOD_PICKUP_CODE_VALIDATION_FAILED' });
      expect(calls).toHaveLength(0);
    });
  });

  describe('fetchFinancialEvents (Financial v3)', () => {
    it('devolve a pagina crua tipada preservando o sinal em string', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/financial-events': [
          {
            status: 200,
            body: {
              page: 1,
              size: 100,
              hasNextPage: true,
              financialEvents: [
                {
                  name: 'ORDER_COMMISSION',
                  amount: { value: '-11.52' },
                  billing: { baseValue: '96.00', feePercentage: '12.00' },
                  reference: { type: 'ORDER', id: 'order-1' },
                  hasTransferImpact: true,
                  settlement: { expectedDate: '2026-08-07' },
                },
                {
                  name: 'ORDER_PAYMENT',
                  amount: { value: '96.00' },
                  // reference.id numerico vira string; campos ausentes viram
                  // null, nunca zero.
                  reference: { type: 'ORDER', id: 7352 },
                  hasTransferImpact: false,
                },
              ],
            },
          },
        ],
      });

      const page = await adapter.fetchFinancialEvents(context, {
        beginDate: '2026-07-30',
        endDate: '2026-07-31',
        page: 1,
        size: 100,
      });

      expect(page.hasNextPage).toBe(true);
      expect(page.financialEvents[0]).toEqual({
        name: 'ORDER_COMMISSION',
        // Campos que o sandbox devolve (sonda 22/08/2026) e que a fixture
        // antiga nao trazia: ausentes viram null, nunca um valor inventado.
        description: null,
        product: null,
        trigger: null,
        competence: null,
        period: { beginDate: null, endDate: null, balanceId: null },
        payment: { method: null, liability: null },
        amount: { value: '-11.52' },
        billing: { baseValue: '96.00', feePercentage: '12.00' },
        reference: { type: 'ORDER', id: 'order-1', date: null },
        hasTransferImpact: true,
        settlement: { expectedDate: '2026-08-07' },
      });
      expect(page.financialEvents[1]).toMatchObject({
        amount: { value: '96.00' },
        billing: { baseValue: null, feePercentage: null },
        reference: { type: 'ORDER', id: '7352' },
        hasTransferImpact: false,
        settlement: { expectedDate: null },
      });

      const call = calls.find((entry) =>
        entry.url.includes('financial-events'),
      );
      expect(call?.url).toContain(
        '/financial/v3.0/merchants/merchant-1/financial-events',
      );
      expect(call?.url).toContain('beginDate=2026-07-30');
      expect(call?.url).toContain('endDate=2026-07-31');
      expect(call?.url).toContain('page=1');
      expect(call?.url).toContain('size=100');
    });

    /**
     * O sandbox responde 404 no Financial v3 — DOCUMENTADO como esperado (o
     * modulo exige homologacao propria com CNPJ). `FINANCIAL_UNAVAILABLE`
     * retryable=false e o contrato com o job de conciliacao: execucao pulada
     * com motivo, sem alarde.
     */
    it.each([404, 403])(
      'HTTP %i vira FINANCIAL_UNAVAILABLE nao-repetivel',
      async (status) => {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          '/financial-events': [{ status }],
        });

        await expect(
          adapter.fetchFinancialEvents(context, {
            beginDate: '2026-07-30',
            endDate: '2026-07-31',
          }),
        ).rejects.toMatchObject({
          code: 'FINANCIAL_UNAVAILABLE',
          retryable: false,
        });
      },
    );

    it('5xx e falha repetivel com a reclamacao do parceiro', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/financial-events': [
          { status: 500, body: { message: 'instabilidade' } },
        ],
      });

      await expect(
        adapter.fetchFinancialEvents(context, {
          beginDate: '2026-07-30',
          endDate: '2026-07-31',
        }),
      ).rejects.toMatchObject({
        code: 'IFOOD_FINANCIAL_EVENTS_FAILED',
        retryable: true,
        message: expect.stringContaining('instabilidade'),
      });
    });

    it('2xx que nao e objeto e recusado — dia sem eventos inventado concilia errado', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/financial-events': [{ status: 200, body: '<html>proxy</html>' }],
      });

      await expect(
        adapter.fetchFinancialEvents(context, {
          beginDate: '2026-07-30',
          endDate: '2026-07-31',
        }),
      ).rejects.toMatchObject({ code: 'IFOOD_FINANCIAL_EVENTS_MALFORMED' });
    });
  });

  /**
   * Logistica reversa: frota PROPRIA reportada ao iFood. Caminhos confirmados
   * por sonda no sandbox em 2026-07-31 contra pedidos reais do espelho:
   * assignDriver/goingToDestination/arrivedAtDestination responderam 202 (e
   * as variantes, 404 "no Route matched").
   */
  describe('Financial v3 — sales, conciliacao, liquidacoes, antecipacoes (sonda 22/08/2026)', () => {
    // Fixtures no FORMATO EXATO que o sandbox devolveu com o header
    // `x-request-homologation: true` (valores sinteticos da loja de teste).
    const SALE = {
      id: 'f892eb0b-1475-413e-82d1-e35289921544',
      shortId: '0686',
      createdAt: '2025-08-01T15:23:33.832Z',
      type: 'ORDER',
      category: 'FOOD',
      salesChannel: 'IFOOD',
      currentStatus: 'CONCLUDED',
      merchant: { id: 'merchant-1', shortId: 0, documents: ['1'], name: 'ABC' },
      saleGrossValue: { bag: 59.8, deliveryFee: 0, serviceFee: -0.99 },
      benefits: {
        benefits: [
          {
            target: 'CART',
            value: 10,
            sponsorships: [
              { name: 'IFOOD', value: 10 },
              { name: 'MERCHANT', value: 0 },
            ],
          },
        ],
        totalValue: 10,
      },
      delivery: {
        type: 'DELIVERY',
        deliveryParameters: {
          logisticProvider: 'MERCHANT',
          deliveryProduct: 'SELF_DELIVERY_PARTIAL_AREA',
          schedulingType: 'IMMEDIATE',
        },
        prices: { grossValue: 0, discount: 0, netValue: 0 },
      },
      payments: {
        methods: [
          {
            method: 'PIX',
            currency: 'BRL',
            type: 'ONLINE',
            value: 50.79,
            liability: 'IFOOD',
          },
        ],
      },
      orderStatusHistory: [
        { value: 'CONCLUDED', createdAt: '2025-08-01T16:06:48.221Z' },
      ],
      billingSummary: {
        saleBalance: 50.71,
        billingEntries: [
          { name: 'PAYMENT_TRANSACTION_FEE', value: -1.91 },
          { name: 'ORDER_PAYMENT', value: 50.79 },
          { name: 'SERVICE_FEE', value: -0.99 },
          { name: 'ORDER_COMMISSION', value: -7.18 },
          { name: 'IFOOD_SUBSIDY', value: 10 },
        ],
      },
    };

    afterEach(() => {
      delete process.env.IFOOD_FINANCIAL_HOMOLOGATION_HEADER;
    });

    it('sales: janela de 8 dias, paginacao e dinheiro em centavos com sinal', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/sales': [
          {
            status: 200,
            body: {
              page: 1,
              size: 1,
              beginSalesDate: '2025-08-01',
              endSalesDate: '2025-08-08',
              sales: [SALE],
              total: 1,
              pageCount: 1,
            },
          },
        ],
      });

      const page = await adapter.fetchSales(context, {
        beginDate: '2025-08-01',
        endDate: '2025-08-08',
      });

      const request = calls.find((call) => call.url.includes('/sales'));
      expect(request?.url).toContain(
        '/financial/v3.0/merchants/merchant-1/sales?beginSalesDate=2025-08-01&endSalesDate=2025-08-08&page=1',
      );
      // Sem o env de homologacao o header NAO sai (producao nunca o envia).
      expect(request?.headers).not.toHaveProperty('x-request-homologation');
      expect(page).toMatchObject({ page: 1, total: 1, pageCount: 1 });
      expect(page.sales[0]).toMatchObject({
        id: SALE.id,
        shortId: '0686',
        currentStatus: 'CONCLUDED',
        gross: { bagCents: 5980, deliveryFeeCents: 0, serviceFeeCents: -99 },
        benefits: { totalCents: 1000 },
        delivery: { logisticProvider: 'MERCHANT', schedulingType: 'IMMEDIATE' },
        payments: [{ method: 'PIX', valueCents: 5079, liability: 'IFOOD' }],
        billing: { saleBalanceCents: 5071 },
      });
      expect(page.sales[0].billing.entries).toEqual([
        { name: 'PAYMENT_TRANSACTION_FEE', valueCents: -191 },
        { name: 'ORDER_PAYMENT', valueCents: 5079 },
        { name: 'SERVICE_FEE', valueCents: -99 },
        { name: 'ORDER_COMMISSION', valueCents: -718 },
        { name: 'IFOOD_SUBSIDY', valueCents: 1000 },
      ]);
      expect(page.sales[0].benefits.entries[0].sponsorships[0]).toEqual({
        name: 'IFOOD',
        valueCents: 1000,
      });
    });

    it('sales: janela acima de 8 dias e recusada ANTES da rede (o parceiro responde 400)', async () => {
      const { adapter, calls } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        adapter.fetchSales(context, {
          beginDate: '2025-08-01',
          endDate: '2025-08-09',
        }),
      ).rejects.toMatchObject({ code: 'IFOOD_FINANCIAL_WINDOW_TOO_LONG' });
      await expect(
        adapter.fetchSales(context, {
          beginDate: '2025-08-09',
          endDate: '2025-08-01',
        }),
      ).rejects.toMatchObject({ code: 'IFOOD_FINANCIAL_WINDOW_INVALID' });
      expect(calls).toHaveLength(0);
    });

    it('com o env de homologacao ligado, TODAS as chamadas do Financial levam o header', async () => {
      process.env.IFOOD_FINANCIAL_HOMOLOGATION_HEADER = 'true';
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/sales': [{ status: 200, body: { sales: [] } }],
        '/financial-events': [{ status: 200, body: { financialEvents: [] } }],
        '/settlements': [{ status: 200, body: { settlements: [] } }],
      });
      await adapter.fetchSales(context, {
        beginDate: '2025-08-01',
        endDate: '2025-08-02',
      });
      await adapter.fetchFinancialEvents(context, {
        beginDate: '2025-08-01',
        endDate: '2025-08-02',
      });
      await adapter.fetchSettlements(context, {
        beginDate: '2025-08-01',
        endDate: '2025-08-02',
      });
      const financial = calls.filter((call) =>
        call.url.includes('/financial/'),
      );
      expect(financial).toHaveLength(3);
      for (const call of financial) {
        expect(call.headers).toMatchObject({
          'x-request-homologation': 'true',
        });
      }
    });

    it('sales/settlements: 404 e 403 viram FINANCIAL_UNAVAILABLE (credencial sem o modulo)', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/sales': [
          {
            status: 404,
            body: { error: { code: '404', message: 'no route' } },
          },
        ],
        '/settlements': [{ status: 403 }],
      });
      await expect(
        adapter.fetchSales(context, {
          beginDate: '2025-08-01',
          endDate: '2025-08-02',
        }),
      ).rejects.toMatchObject({
        code: 'FINANCIAL_UNAVAILABLE',
        retryable: false,
      });
      await expect(
        adapter.fetchSettlements(context, {
          beginDate: '2025-08-01',
          endDate: '2025-08-02',
        }),
      ).rejects.toMatchObject({ code: 'FINANCIAL_UNAVAILABLE' });
    });

    it('reconciliacao mensal: competence valida -> ponteiro do CSV; 404 = mes sem arquivo', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'competence=2025-08': [
          {
            status: 200,
            body: {
              downloadPath: 'https://files.example.com/2025-08.csv.gz?sig=1',
              createdAt: '2025-09-16T19:16:20Z',
            },
          },
        ],
        'competence=2026-08': [
          {
            status: 404,
            body: { error: { code: '404', message: 'No reconciliation file' } },
          },
        ],
      });

      expect(await adapter.fetchReconciliationFile(context, '2025-08')).toEqual(
        {
          competence: '2025-08',
          downloadPath: 'https://files.example.com/2025-08.csv.gz?sig=1',
          createdAt: '2025-09-16T19:16:20Z',
        },
      );
      expect(calls[calls.length - 1]?.url).toContain(
        '/financial/v3.0/merchants/merchant-1/reconciliation?competence=2025-08',
      );
      await expect(
        adapter.fetchReconciliationFile(context, '2026-08'),
      ).rejects.toMatchObject({ code: 'IFOOD_RECONCILIATION_FILE_NOT_FOUND' });
      await expect(
        adapter.fetchReconciliationFile(context, '2026-13'),
      ).rejects.toMatchObject({
        code: 'IFOOD_RECONCILIATION_COMPETENCE_INVALID',
      });
    });

    it('reconciliacao sob demanda: POST 202 com requestId, 409 reaproveita o id, GET le o status', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/on-demand/req-1': [
          {
            status: 200,
            body: {
              id: 'req-1',
              status: 'created',
              merchantId: 'merchant-1',
              competence: '2026-08',
            },
          },
        ],
        '/on-demand?': [
          {
            status: 202,
            body: {
              competence: '2026-08',
              merchantId: 'merchant-1',
              requestId: 'req-1',
            },
          },
          {
            status: 409,
            body: { requestId: 'req-1', message: 'already requested' },
          },
        ],
      });

      const first = await adapter.requestOnDemandReconciliation(context, {
        beginDate: '2026-08-15',
        endDate: '2026-08-22',
      });
      expect(first).toEqual({
        requestId: 'req-1',
        status: 'created',
        competence: '2026-08',
        downloadPath: null,
      });
      const post = calls.find(
        (call) => call.method === 'POST' && call.url.includes('/on-demand'),
      );
      expect(post?.url).toContain(
        '/reconciliation/on-demand?beginDate=2026-08-15&endDate=2026-08-22',
      );
      const again = await adapter.requestOnDemandReconciliation(context, {
        beginDate: '2026-08-15',
        endDate: '2026-08-22',
      });
      expect(again).toMatchObject({ requestId: 'req-1', status: 'existing' });

      expect(
        await adapter.fetchOnDemandReconciliation(context, 'req-1'),
      ).toEqual({
        requestId: 'req-1',
        status: 'created',
        competence: '2026-08',
        downloadPath: null,
      });
    });

    it('409 SEM requestId e estado tipado (EXISTING), nao corpo malformado; 2xx sem id continua MALFORMED', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/on-demand?': [
          {
            status: 409,
            body: { message: 'already requested for this period' },
          },
          { status: 202, body: { competence: '2026-08' } },
        ],
      });
      await expect(
        adapter.requestOnDemandReconciliation(context, {
          beginDate: '2026-08-15',
          endDate: '2026-08-22',
        }),
      ).rejects.toMatchObject({
        code: 'IFOOD_RECONCILIATION_ON_DEMAND_EXISTING',
        retryable: false,
      });
      await expect(
        adapter.requestOnDemandReconciliation(context, {
          beginDate: '2026-08-15',
          endDate: '2026-08-22',
        }),
      ).rejects.toMatchObject({
        code: 'IFOOD_RECONCILIATION_ON_DEMAND_MALFORMED',
      });
    });

    it('liquidacoes por data de pagamento e antecipacoes por data de CALCULO, mesmo envelope, banco mascarado', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/settlements': [
          {
            status: 200,
            body: {
              beginDate: '2025-08-01',
              endDate: '2025-09-30',
              balance: 1234.56,
              merchantId: 'merchant-1',
              settlements: [
                {
                  closingItems: [
                    {
                      id: 'st-1',
                      type: 'REPASSE',
                      product: 'IFOOD',
                      amount: 1234.56,
                      status: 'PAID',
                      accountDetails: {
                        bank: '341',
                        agency: '0001',
                        account: '123456789',
                      },
                      paymentDate: '2025-08-27',
                    },
                  ],
                },
              ],
            },
          },
        ],
        '/anticipations': [
          {
            status: 200,
            body: {
              beginDate: '2025-08-01',
              endDate: '2025-09-30',
              balance: 0,
              merchantId: 'merchant-1',
              settlements: [],
            },
          },
        ],
      });

      const settlements = await adapter.fetchSettlements(context, {
        beginDate: '2025-08-01',
        endDate: '2025-09-30',
      });
      expect(settlements.balanceCents).toBe(123456);
      expect(settlements.settlements).toEqual([
        expect.objectContaining({
          id: 'st-1',
          type: 'REPASSE',
          amountCents: 123456,
          status: 'PAID',
          paymentDate: '2025-08-27',
          account: { bank: '341', suffix: '6789' },
        }),
      ]);
      // ALLOWLIST: nada alem dos campos declarados atravessa o adapter — nem
      // `raw`, nem a conta inteira, nem um campo novo que o parceiro invente.
      expect(Object.keys(settlements.settlements[0]).sort()).toEqual(
        [...IFOOD_SETTLEMENT_ITEM_FIELDS].sort(),
      );
      expect(JSON.stringify(settlements.settlements[0])).not.toContain(
        '123456789',
      );
      expect(JSON.stringify(settlements.settlements[0])).not.toContain('0001');
      expect(
        calls.find((call) => call.url.includes('/settlements'))?.url,
      ).toContain('beginPaymentDate=2025-08-01&endPaymentDate=2025-09-30');

      const anticipations = await adapter.fetchAnticipations(context, {
        beginDate: '2025-08-01',
        endDate: '2025-09-30',
      });
      expect(anticipations.settlements).toEqual([]);
      expect(
        calls.find((call) => call.url.includes('/anticipations'))?.url,
      ).toContain(
        'beginCalculationDate=2025-08-01&endCalculationDate=2025-09-30',
      );
    });

    /**
     * ANTECIPACAO COM O PAYLOAD DA DOC — 03/09/2026.
     *
     * POR QUE ESTE TESTE EXISTE. Ate aqui a unica fixture de `/anticipations`
     * era `settlements: []` (envelope vazio) e a de `/settlements` usava
     * `amount`/`paymentDate`, que sao MESMO os nomes da doc de Settlement.
     * Resultado: nenhuma linha do repositorio jamais viu um item de
     * ANTECIPACAO de verdade, e o parser — que lia so `amount ?? value` e
     * `paymentDate ?? date` — passava verde enquanto, numa loja com plano de
     * antecipacao contratado, a tabela "Antecipacoes" renderizava Valor "—" e
     * Pagamento "—" em toda linha e a TAXA (o que a antecipacao custou a
     * loja) nao era lida em lugar nenhum. Um teste que so confirma o que o
     * parser ja faz nao prova nada; este confere contra a DOC.
     *
     * Os nomes e o exemplo numerico vem da doc oficial "API Antecipation"
     * (developer.ifood.com.br/pt-BR/docs/guides/modules/financial/
     * api-antecipation), confirmados em tres buscas independentes em
     * 03/09/2026 (o site responde 403 a leitura direta):
     * `originalPaymentAmount` 7780.48, `feePercentage` 1.49, `feeAmount`
     * 115.93, `anticipatedPaymentAmount` 7664.55, `status` SUCCEED,
     * `originalPaymentDate`/`anticipatedPaymentDate` e a janela de apuracao
     * `startDateCalculation`/`endDateCalculation` no nivel do SETTLEMENT (um
     * acima do item), nao no item.
     */
    it('antecipacao: valor, data e TAXA vem dos nomes da doc (nao de amount/paymentDate)', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/anticipations': [
          {
            status: 200,
            body: {
              beginDate: '2025-01-01',
              endDate: '2025-01-16',
              balance: 23185.9,
              merchantId: 'merchant-1',
              settlements: [
                {
                  startDateCalculation: '2024-12-30',
                  endDateCalculation: '2025-01-05',
                  closingItems: [
                    {
                      type: 'REPASSE_ANTECIPADO_SEMANAL',
                      product: 'IFOOD',
                      status: 'SUCCEED',
                      originalPaymentAmount: 7780.48,
                      feePercentage: 1.49,
                      feeAmount: 115.93,
                      anticipatedPaymentAmount: 7664.55,
                      originalPaymentDate: '2025-01-29',
                      anticipatedPaymentDate: '2025-01-08',
                      accountDetails: {
                        bankName: 'BANCO DO BRASIL',
                        branchCode: '0001',
                        accountNumber: '123456789',
                      },
                    },
                  ],
                },
              ],
            },
          },
        ],
      });

      const page = await adapter.fetchAnticipations(context, {
        beginDate: '2025-01-01',
        endDate: '2025-01-16',
      });
      expect(page.balanceCents).toBe(2318590);
      expect(page.settlements).toEqual([
        {
          id: null,
          type: 'REPASSE_ANTECIPADO_SEMANAL',
          product: 'IFOOD',
          status: 'SUCCEED',
          // O que a loja RECEBEU e o valor antecipado, nao o original.
          amountCents: 766455,
          paymentDate: '2025-01-08',
          originalAmountCents: 778048,
          feeCents: 11593,
          feePercentage: 1.49,
          originalPaymentDate: '2025-01-29',
          account: { bank: 'BANCO DO BRASIL', suffix: '6789' },
          // A janela vem do SETTLEMENT (um nivel acima do item): lida no
          // item ela era sempre null nos dois relatorios.
          calculationStartDate: '2024-12-30',
          calculationEndDate: '2025-01-05',
        },
      ]);
      // Conta nunca sai inteira nem com agencia, nem na antecipacao.
      expect(JSON.stringify(page.settlements[0])).not.toContain('123456789');
      expect(JSON.stringify(page.settlements[0])).not.toContain('0001');
      // ALLOWLIST tambem aqui: campo novo do parceiro nao viaja de carona.
      expect(Object.keys(page.settlements[0]).sort()).toEqual(
        [...IFOOD_SETTLEMENT_ITEM_FIELDS].sort(),
      );
    });

    /**
     * Campo que a doc nao permite confirmar NAO vira zero na tela: item de
     * antecipacao sem os nomes documentados sai ilegivel (null), e o painel
     * imprime "—". Zero seria uma afirmacao sobre o dinheiro da loja —
     * "a antecipacao nao custou nada" — que ninguem verificou.
     */
    it('antecipacao sem os campos documentados fica ILEGIVEL (null), nunca zero', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/anticipations': [
          {
            status: 200,
            body: {
              beginDate: '2025-01-01',
              endDate: '2025-01-16',
              balance: null,
              merchantId: 'merchant-1',
              settlements: [
                { closingItems: [{ type: 'REPASSE_ANTECIPADO_DIARIO' }] },
              ],
            },
          },
        ],
      });
      const page = await adapter.fetchAnticipations(context, {
        beginDate: '2025-01-01',
        endDate: '2025-01-16',
      });
      expect(page.settlements[0]).toMatchObject({
        amountCents: null,
        paymentDate: null,
        originalAmountCents: null,
        feeCents: null,
        feePercentage: null,
        originalPaymentDate: null,
      });
    });

    it('eventos financeiros: campos do sandbox (trigger, competencia, periodo, responsavel) chegam inteiros', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/financial-events': [
          {
            status: 200,
            body: {
              page: 1,
              size: 100,
              hasNextPage: false,
              financialEvents: [
                {
                  name: 'ORDER_COMMISSION',
                  description: 'PARTIAL_AREA_MARKETPLACE_COMMISSION',
                  product: 'IFOOD',
                  trigger: 'ORDER_CONCLUDED',
                  competence: '2025-08',
                  period: {
                    beginDate: '2025-08-01',
                    endDate: '2025-08-03',
                    idSaldo: '190190415',
                  },
                  reference: {
                    type: 'ORDER',
                    id: 'f892eb0b',
                    date: '2025-08-01T15:23:33.832970Z',
                  },
                  hasTransferImpact: true,
                  amount: { value: -7.18 },
                  billing: { baseValue: '59.8', feePercentage: '12' },
                  settlement: { expectedDate: '2025-08-27' },
                  receiver: {
                    merchantId: 'merchant-1',
                    merchantDocument: '999',
                  },
                  payment: { method: 'PIX', liability: 'MERCHANT' },
                },
              ],
            },
          },
        ],
      });
      const page = await adapter.fetchFinancialEvents(context, {
        beginDate: '2025-08-01',
        endDate: '2025-08-31',
      });
      expect(page.financialEvents[0]).toMatchObject({
        name: 'ORDER_COMMISSION',
        description: 'PARTIAL_AREA_MARKETPLACE_COMMISSION',
        trigger: 'ORDER_CONCLUDED',
        competence: '2025-08',
        period: {
          beginDate: '2025-08-01',
          endDate: '2025-08-03',
          balanceId: '190190415',
        },
        reference: {
          type: 'ORDER',
          id: 'f892eb0b',
          date: '2025-08-01T15:23:33.832970Z',
        },
        amount: { value: '-7.18' },
        billing: { baseValue: '59.8', feePercentage: '12' },
        payment: { method: 'PIX', liability: 'MERCHANT' },
      });
    });
  });
  describe('comandos REPORT_* (logistica reversa)', () => {
    it('declara a escada INTEIRA do modulo Logistics como suportada', () => {
      // assignDriver > goingToOrigin > arrivedAtOrigin > dispatch >
      // arrivedAtDestination. Os dois da ORIGEM entraram em 29/08/2026: sem
      // eles no `supportedCommands`, `assertCommandSupported` recusaria a
      // emissao deliberada da sessao de homologacao com "o provider nao
      // suporta" — que seria falso.
      const { adapter } = buildAdapter({});
      expect(adapter.supportedCommands).toEqual(
        expect.arrayContaining([
          'REPORT_DRIVER_ASSIGNED',
          'REPORT_GOING_TO_ORIGIN',
          'REPORT_ARRIVED_AT_ORIGIN',
          'REPORT_DISPATCHED',
          'REPORT_ARRIVED_AT_DESTINATION',
        ]),
      );
    });

    it('REPORT_DRIVER_ASSIGNED envia o entregador para assignDriver', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/assignDriver': [{ status: 202 }],
      });

      const outcome = await adapter.sendCommand(context, {
        type: commandType('REPORT_DRIVER_ASSIGNED'),
        externalId: 'order-1',
        idempotencyKey: 'k1',
        payload: {
          workerName: 'Joao Motoboy',
          // Mascara comum de agenda: a sonda provou que o parceiro exige
          // 9-13 caracteres — digitos puros passam ("+55 (11) 9..." nao).
          workerPhone: '+55 (11) 91234-5678',
          workerVehicleType: 'bicycle',
        },
      });

      expect(outcome).toEqual({
        kind: 'SUCCESS',
        providerRef: 'assignDriver:order-1',
      });
      const call = calls.find((entry) => entry.url.includes('assignDriver'));
      expect(call?.url).toContain(
        '/logistics/v1.0/orders/order-1/assignDriver',
      );
      expect(call?.method).toBe('POST');
      expect(JSON.parse(call?.body ?? '{}')).toEqual({
        workerName: 'Joao Motoboy',
        workerPhone: '5511912345678',
        workerVehicleType: 'BICYCLE',
      });
    });

    it.each([
      // Os dois da ORIGEM usam o MESMO base path dos outros. Os nomes vem da
      // doc do parceiro (sao os DOCUMENTADOS; `goingToDestination` e o inverso:
      // responde 202 e nao esta na doc) e ainda nao tem 202 medido — o que este
      // spec prende e o CAMINHO e a forma do corpo, nao a resposta real.
      ['REPORT_GOING_TO_ORIGIN', 'goingToOrigin'],
      ['REPORT_ARRIVED_AT_ORIGIN', 'arrivedAtOrigin'],
      ['REPORT_DISPATCHED', 'goingToDestination'],
      ['REPORT_ARRIVED_AT_DESTINATION', 'arrivedAtDestination'],
    ])('%s marca o pedido via %s com corpo vazio', async (type, action) => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [`/${action}`]: [{ status: 202 }],
      });

      const outcome = await adapter.sendCommand(context, {
        type: commandType(type),
        externalId: 'order-1',
        idempotencyKey: 'k1',
      });

      expect(outcome).toEqual({
        kind: 'SUCCESS',
        providerRef: `${action}:order-1`,
      });
      const call = calls.find((entry) => entry.url.includes(action));
      expect(call?.url).toContain(`/logistics/v1.0/orders/order-1/${action}`);
      expect(call?.body).toBe('{}');
    });

    it('400 vira PERMANENT com a reclamacao do parceiro descrita', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/assignDriver': [
          {
            status: 400,
            body: {
              error: {
                code: 'InvalidParameter',
                message:
                  "Field 'workerPhone' must have between 9 and 13 characters.",
              },
            },
          },
        ],
      });

      const outcome = await adapter.sendCommand(context, {
        type: commandType('REPORT_DRIVER_ASSIGNED'),
        externalId: 'order-1',
        idempotencyKey: 'k1',
        payload: { workerName: 'Joao' },
      });

      expect(outcome.kind).toBe('PERMANENT');
      expect((outcome as { error: string }).error).toContain('workerPhone');
    });

    it('5xx e TRANSIENT; queda de conexao e UNKNOWN', async () => {
      const unstable = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/goingToDestination': [{ status: 503 }],
      });
      await expect(
        unstable.adapter.sendCommand(context, {
          type: commandType('REPORT_DISPATCHED'),
          externalId: 'order-1',
          idempotencyKey: 'k1',
        }),
      ).resolves.toMatchObject({ kind: 'TRANSIENT' });

      const offline = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        offline.adapter.sendCommand(context, {
          type: commandType('REPORT_ARRIVED_AT_DESTINATION'),
          externalId: 'order-1',
          idempotencyKey: 'k1',
        }),
      ).resolves.toMatchObject({ kind: 'UNKNOWN' });
    });
  });

  /**
   * Motivos de cancelamento sao DINAMICOS por estado do pedido — a
   * homologacao reprova lista fixa, entao a UI exibe exatamente o que este
   * GET devolveu. Shapes provados por sonda no sandbox (2026-07-31).
   */
  describe('fetchCancellationReasons', () => {
    it('le a lista tolerando os dois dialetos de campo', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/cancellationReasons': [
          {
            status: 200,
            body: [
              { cancelCodeId: '501', description: 'PROBLEMAS DE SISTEMA' },
              { code: '503', reason: 'ITEM INDISPONIVEL' },
              // Sem codigo nao ha o que devolver no requestCancellation.
              { description: 'orfa, descartada' },
            ],
          },
        ],
      });

      const reasons = await adapter.fetchCancellationReasons(
        context,
        'order-1',
      );

      expect(reasons).toEqual([
        { code: '501', description: 'PROBLEMAS DE SISTEMA' },
        { code: '503', description: 'ITEM INDISPONIVEL' },
      ]);
      const call = calls.find((entry) =>
        entry.url.includes('/cancellationReasons'),
      );
      expect(call?.method).toBe('GET');
      expect(call?.url).toContain(
        '/order/v1.0/orders/order-1/cancellationReasons',
      );
    });

    /**
     * Provado por sonda: pedido sem motivo valido AGORA responde 204 sem
     * corpo. E lista vazia legitima, nunca erro — derrubar aqui esconderia
     * do operador que o parceiro simplesmente nao aceita cancelar neste
     * estado.
     */
    it('204 sem corpo e lista vazia, nao erro', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/cancellationReasons': [{ status: 204 }],
      });

      await expect(
        adapter.fetchCancellationReasons(context, 'order-1'),
      ).resolves.toEqual([]);
    });

    it('4xx lanca com a reclamacao do parceiro descrita', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/cancellationReasons': [
          {
            status: 404,
            body: { error: { message: 'Order not found' } },
          },
        ],
      });

      await expect(
        adapter.fetchCancellationReasons(context, 'order-1'),
      ).rejects.toThrow('Order not found');
    });

    it('2xx que nao e lista e recusado — modal vazio confiante e pior', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/cancellationReasons': [{ status: 200, body: { html: 'proxy' } }],
      });

      await expect(
        adapter.fetchCancellationReasons(context, 'order-1'),
      ).rejects.toThrow('nao e uma lista');
    });
  });

  /**
   * Recusar um pedido no iFood E pedir cancelamento. Body provado por sonda:
   * `{reason, cancellationCode}` responde 202; sem `cancellationCode` o
   * parceiro responde 400 "Field 'cancellationCode' is required". O 202 nao e
   * veredito — ele chega como CANCELLED ou CANCELLATION_REQUEST_FAILED no
   * polling.
   */
  describe('comando REQUEST_CANCELLATION', () => {
    it('declara o comando como suportado', () => {
      expect(adapterCommands()).toContain('REQUEST_CANCELLATION');
    });

    it('envia code+description no shape que a sonda confirmou', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/requestCancellation': [{ status: 202 }],
      });

      const outcome = await adapter.sendCommand(context, {
        type: commandType('REQUEST_CANCELLATION'),
        externalId: 'order-1',
        idempotencyKey: 'k1',
        payload: { code: '503', description: 'ITEM INDISPONIVEL' },
      });

      expect(outcome.kind).toBe('SUCCESS');
      const call = calls.find((entry) =>
        entry.url.includes('/requestCancellation'),
      );
      expect(call?.url).toContain(
        '/order/v1.0/orders/order-1/requestCancellation',
      );
      // MEDIDO, nao lido: sem `cancellationCode` o parceiro responde 400
      // "Field 'cancellationCode' is required" — foi o que zerou o cenario
      // "Pedido Cancelado" na homologacao de 12/09/2026 as 23:00.
      expect(JSON.parse(call?.body ?? '{}')).toEqual({
        reason: 'ITEM INDISPONIVEL',
        cancellationCode: '503',
      });
    });

    it('sem codigo nao ha chamada de rede — o parceiro recusaria', async () => {
      const { adapter, calls } = buildAdapter({ '/oauth/token': [TOKEN_OK] });

      const outcome = await adapter.sendCommand(context, {
        type: commandType('REQUEST_CANCELLATION'),
        externalId: 'order-1',
        idempotencyKey: 'k1',
        payload: { description: 'sem codigo' },
      });

      expect(outcome).toEqual({
        kind: 'PERMANENT',
        error: 'IFOOD_CANCELLATION_WITHOUT_CODE',
      });
      expect(calls).toHaveLength(0);
    });

    it('4xx e PERMANENT com a reclamacao descrita; 5xx e TRANSIENT', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/requestCancellation': [
          {
            status: 400,
            body: {
              error: {
                message:
                  "Invalid cancellation request: Field 'cancellationCode' is required",
              },
            },
          },
          { status: 502 },
        ],
      });

      const denied = await adapter.sendCommand(context, {
        type: commandType('REQUEST_CANCELLATION'),
        externalId: 'order-1',
        idempotencyKey: 'k1',
        payload: { code: '999' },
      });
      expect(denied.kind).toBe('PERMANENT');
      expect(denied.error).toContain('cancellationCode');

      const unavailable = await adapter.sendCommand(context, {
        type: commandType('REQUEST_CANCELLATION'),
        externalId: 'order-1',
        idempotencyKey: 'k2',
        payload: { code: '999' },
      });
      expect(unavailable.kind).toBe('TRANSIENT');
    });
  });

  /**
   * READY_TO_PICKUP avisa o cliente que o pedido esta pronto — OBRIGATORIO em
   * TAKEOUT; em DELIVERY com entregador iFood e o aviso de pronto-para-coleta.
   * Rota POST /readyToPickup provada por sonda (202).
   */
  describe('comando READY_TO_PICKUP', () => {
    it('declara o comando e envia o POST readyToPickup', async () => {
      expect(adapterCommands()).toContain('READY_TO_PICKUP');

      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/readyToPickup': [{ status: 202 }],
      });

      const outcome = await adapter.sendCommand(context, {
        type: commandType('READY_TO_PICKUP'),
        externalId: 'order-1',
        idempotencyKey: 'k1',
      });

      expect(outcome.kind).toBe('SUCCESS');
      const call = calls.find((entry) => entry.url.includes('/readyToPickup'));
      expect(call?.method).toBe('POST');
      expect(call?.url).toContain('/order/v1.0/orders/order-1/readyToPickup');
    });

    it('pedido ja alem desse estado e definitivo, sem repetir', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/readyToPickup': [{ status: 409 }],
      });

      const outcome = await adapter.sendCommand(context, {
        type: commandType('READY_TO_PICKUP'),
        externalId: 'order-1',
        idempotencyKey: 'k1',
      });

      expect(outcome.kind).toBe('PERMANENT');
    });
  });

  /**
   * Plataforma de Negociacao. Caminhos provados por sonda com disputeId
   * inexistente (rota errada = 404 "no Route matched"; rota certa = 400
   * DISPUTE_NOT_FOUND): accept/reject em /order/v1.0/disputes/{id}/...,
   * contraproposta em /disputes/{id}/alternatives/{alternativeId}.
   */
  describe('respondDispute', () => {
    it('ACCEPT posta no caminho confirmado e devolve ok com o corpo cru', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/disputes/': [{ status: 202, body: { accepted: true } }],
      });

      const result = await adapter.respondDispute(context, 'disp-1', {
        kind: 'ACCEPT',
      });

      expect(result).toEqual({ ok: true, raw: { accepted: true } });
      const call = calls.find((entry) => entry.url.includes('/disputes/'));
      expect(call?.method).toBe('POST');
      expect(call?.url).toContain('/order/v1.0/disputes/disp-1/accept');
      expect(call?.body).toBe('{}');
    });

    /**
     * ACEITE COM MOTIVO — 03/09/2026.
     *
     * A doc do accept: o corpo so e enviado quando o HANDSHAKE_DISPUTE trouxe
     * `metadata.acceptCancellationReasons`, e ai o `reason` tem de ser um dos
     * codigos daquela lista (`detailReason` e o texto livre opcional). Ate
     * aqui o adapter serializava literalmente `'{}'` no ACCEPT, entao toda
     * disputa que exigisse motivo voltava 400
     * DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT — o mesmo erro que o REJECT ja
     * tinha aprendido — com o prazo correndo e reembolso na ponta.
     */
    it('ACCEPT com motivo do parceiro leva {reason, detailReason} no corpo', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/disputes/': [{ status: 202 }],
      });

      await adapter.respondDispute(context, 'disp-1', {
        kind: 'ACCEPT',
        body: {
          reason: 'STORE_SYSTEM_ISSUES',
          detailReason: 'Sistema da loja fora do ar',
        },
      });

      const call = calls.find((entry) => entry.url.includes('/disputes/'));
      expect(call?.url).toContain('/order/v1.0/disputes/disp-1/accept');
      expect(JSON.parse(call?.body ?? '{}')).toEqual({
        reason: 'STORE_SYSTEM_ISSUES',
        detailReason: 'Sistema da loja fora do ar',
      });
    });

    /**
     * A sonda provou que o reject EXIGE `reason` (400
     * DISPUTE_REQUIRED_FIELDS_WERE_NOT_SENT sem ele) — o body do chamador
     * segue integro ate o parceiro.
     */
    it('REJECT leva o body com o motivo do operador', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/disputes/': [{ status: 202 }],
      });

      await adapter.respondDispute(context, 'disp-1', {
        kind: 'REJECT',
        body: { reason: 'Pedido saiu completo' },
      });

      const call = calls.find((entry) => entry.url.includes('/disputes/'));
      expect(call?.url).toContain('/order/v1.0/disputes/disp-1/reject');
      expect(JSON.parse(call?.body ?? '{}')).toEqual({
        reason: 'Pedido saiu completo',
      });
    });

    it('ALTERNATIVE roteia pelo alternativeId e nao o vaza no corpo', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/disputes/': [{ status: 202 }],
      });

      await adapter.respondDispute(context, 'disp-1', {
        kind: 'ALTERNATIVE',
        body: {
          alternativeId: 'alt-9',
          type: 'ADDITIONAL_TIME',
          metadata: { ADDITIONAL_TIME_VALUE: '10' },
        },
      });

      const call = calls.find((entry) => entry.url.includes('/disputes/'));
      expect(call?.url).toContain(
        '/order/v1.0/disputes/disp-1/alternatives/alt-9',
      );
      expect(JSON.parse(call?.body ?? '{}')).toEqual({
        type: 'ADDITIONAL_TIME',
        metadata: { ADDITIONAL_TIME_VALUE: '10' },
      });
    });

    it('ALTERNATIVE sem alternativeId nao gera chamada — gastaria o prazo num 404', async () => {
      const { adapter, calls } = buildAdapter({ '/oauth/token': [TOKEN_OK] });

      await expect(
        adapter.respondDispute(context, 'disp-1', {
          kind: 'ALTERNATIVE',
          body: { type: 'REFUND' },
        }),
      ).rejects.toThrow('alternativeId');
      expect(calls).toHaveLength(0);
    });

    it('recusa do parceiro lanca tipado com a reclamacao; 5xx e repetivel', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/disputes/': [
          {
            status: 400,
            body: {
              message: 'Dispute [disp-1] not found',
              code: 'DISPUTE_NOT_FOUND',
            },
          },
          { status: 503 },
        ],
      });

      await expect(
        adapter.respondDispute(context, 'disp-1', { kind: 'ACCEPT' }),
      ).rejects.toMatchObject({
        code: 'IFOOD_DISPUTE_RESPOND_FAILED',
        retryable: false,
        message: expect.stringContaining('not found'),
      });

      await expect(
        adapter.respondDispute(context, 'disp-1', { kind: 'ACCEPT' }),
      ).rejects.toMatchObject({ retryable: true });
    });
  });

  /**
   * Os eventos HANDSHAKE (Plataforma de Negociacao) nao sao estado de pedido:
   * nao viram registro canonico, mas o sync precisa deles COM o metadata
   * integral (disputeId, action, expiresAt) — e na MESMA pagina que sera
   * confirmada, porque o iFood nao reentrega evento ja confirmado.
   */
  describe('eventos HANDSHAKE no channelEvents', () => {
    it('HANDSHAKE_DISPUTE/SETTLEMENT chegam com metadata integral e sem virar registro', async () => {
      const metadata = {
        disputeId: 'disp-1',
        action: 'AFTER_DELIVERY',
        expiresAt: '2026-07-31T21:00:00Z',
        alternatives: [{ id: 'alt-9', type: 'REFUND' }],
      };
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [
              {
                id: 'evt-h1',
                code: 'HSD',
                fullCode: 'HANDSHAKE_DISPUTE',
                orderId: 'order-1',
                metadata,
              },
              {
                id: 'evt-h2',
                code: 'HST',
                fullCode: 'HANDSHAKE_SETTLEMENT',
                orderId: 'order-1',
                metadata: { disputeId: 'disp-1', status: 'ACCEPTED' },
              },
            ],
          },
        ],
      });

      const page = await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 50,
      });

      // Nao e estado de pedido: nenhum registro canonico nasce daqui.
      expect(page.records).toEqual([]);
      const dispute = page.channelEvents.find(
        (event) => event.fullCode === 'HANDSHAKE_DISPUTE',
      );
      expect(dispute?.metadata).toEqual(metadata);
      const settlement = page.channelEvents.find(
        (event) => event.fullCode === 'HANDSHAKE_SETTLEMENT',
      );
      expect(settlement?.metadata).toEqual({
        disputeId: 'disp-1',
        status: 'ACCEPTED',
      });
      // A pagina confirma os dois: quem nao consumir daqui perdeu.
      expect(page.acknowledgeTokens).toEqual(['evt-h1', 'evt-h2']);
    });
  });

  /**
   * Onda 2 — modulo Merchant: status operacional, pausas (interruptions) e
   * horarios. Shapes e vereditos provados por sonda na loja de teste em
   * 2026-07-31 (probe-merchant-wave2*.mjs): status por operacao com
   * validations cujo `message` e OBJETO {title,...}; POST de pausa 201 {id};
   * DELETE 204/404/409-RecentlyCreated; opening-hours GET/PUT com a semana
   * inteira.
   */
  describe('checklist Merchant item 1 — lista e detalhe do merchant', () => {
    // Shapes da DOC PUBLICA, nao de sonda: estes testes prendem a tolerancia
    // do parser, nao o formato real do parceiro.
    it('listMerchants pede page/size e devolve id, name, corporateName', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/merchants?page=': [
          {
            status: 200,
            body: [
              {
                id: 'merchant-1',
                name: 'Loja Teste',
                corporateName: 'Loja Teste LTDA',
              },
              // Campos ausentes viram null, nunca string vazia inventada.
              { id: 'merchant-2' },
              // Sem id nao ha como vincular: descartado.
              { name: 'sem id' },
              null,
            ],
          },
        ],
      });

      await expect(
        adapter.listMerchants(context, { page: 2, size: 10 }),
      ).resolves.toEqual([
        {
          id: 'merchant-1',
          name: 'Loja Teste',
          corporateName: 'Loja Teste LTDA',
        },
        { id: 'merchant-2', name: null, corporateName: null },
      ]);
      const list = calls.find((call) => call.url.includes('/merchants?'));
      expect(list?.method).toBe('GET');
      expect(list?.url).toBe(
        'https://merchant-api.ifood.com.br/merchant/v1.0/merchants?page=2&size=10',
      );
    });

    it('listMerchants: padrao page=1&size=50 e teto 100', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/merchants?page=': [{ status: 200, body: [] }],
      });
      await adapter.listMerchants(context);
      await adapter.listMerchants(context, { page: 0, size: 500 });
      const urls = calls
        .filter((call) => call.url.includes('/merchants?'))
        .map((call) => call.url.split('?')[1]);
      expect(urls).toEqual(['page=1&size=50', 'page=1&size=100']);
    });

    it('lista vazia (204, [] ou corpo nulo) nunca lanca', async () => {
      for (const stub of [
        { status: 204 },
        { status: 200, body: [] },
        { status: 200, body: null },
      ] as StubResponse[]) {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          '/merchants?page=': [stub],
        });
        await expect(adapter.listMerchants(context)).resolves.toEqual([]);
      }
    });

    it('listMerchants: 401/403 e erro tipado NAO repetivel; 5xx/429 repetivel', async () => {
      for (const status of [401, 403]) {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          '/merchants?page=': [{ status, body: { error: 'no scope' } }],
        });
        await expect(adapter.listMerchants(context)).rejects.toMatchObject({
          code: 'IFOOD_MERCHANT_FORBIDDEN',
          retryable: false,
        });
      }
      for (const status of [429, 503]) {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          '/merchants?page=': [{ status, body: { message: 'later' } }],
        });
        await expect(adapter.listMerchants(context)).rejects.toMatchObject({
          code: 'IFOOD_MERCHANTS_LIST_FAILED',
          retryable: true,
        });
      }
    });

    it('fetchMerchantDetails le GET /merchants/{id} e saneia operacoes e endereco', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/merchants/merchant-1': [
          {
            status: 200,
            body: {
              id: 'merchant-1',
              name: 'Loja Teste',
              corporateName: 'Loja Teste LTDA',
              type: 'RESTAURANT',
              status: 'AVAILABLE',
              averageTicket: 42,
              exclusive: false,
              createdAt: '2026-01-15T10:30:00Z',
              operations: [
                { name: 'DELIVERY', salesChannels: ['IFOOD', 'WHITELABEL'] },
                // Dialeto antigo: type + salesChannel singular.
                { type: 'TAKEOUT', salesChannel: 'IFOOD' },
                {
                  name: 'DELIVERY_OBJECT',
                  salesChannels: [{ name: 'MARKETPLACE', enabled: false }],
                },
                'INDOOR',
                { salesChannels: ['IFOOD'] }, // sem nome: descartada
              ],
              address: {
                street: 'Rua das Flores',
                number: 123,
                district: 'Centro',
                city: 'Sao Paulo',
                state: 'SP',
                postalCode: '01000-000',
                country: 'BR',
                latitude: '-23.55',
                longitude: -46.63,
              },
            },
          },
        ],
      });

      await expect(adapter.fetchMerchantDetails(context)).resolves.toEqual({
        id: 'merchant-1',
        name: 'Loja Teste',
        corporateName: 'Loja Teste LTDA',
        description: null,
        type: 'RESTAURANT',
        status: 'AVAILABLE',
        averageTicketCents: 4200,
        exclusive: false,
        createdAt: '2026-01-15T10:30:00Z',
        operations: [
          { name: 'DELIVERY', salesChannels: ['IFOOD', 'WHITELABEL'] },
          { name: 'TAKEOUT', salesChannels: ['IFOOD'] },
          {
            name: 'DELIVERY_OBJECT',
            salesChannels: ['MARKETPLACE'],
            salesChannelAvailability: [{ name: 'MARKETPLACE', enabled: false }],
          },
          { name: 'INDOOR', salesChannels: [] },
        ],
        address: {
          street: 'Rua das Flores',
          number: '123',
          complement: null,
          neighborhood: 'Centro',
          city: 'Sao Paulo',
          state: 'SP',
          postalCode: '01000-000',
          country: 'BR',
          latitude: -23.55,
          longitude: -46.63,
        },
      });
      const details = calls.find((call) =>
        call.url.endsWith('/merchants/merchant-1'),
      );
      expect(details?.method).toBe('GET');
    });

    it('detalhe sem operacoes/endereco devolve [] e null — nada inventado', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/merchants/merchant-1': [
          { status: 200, body: { name: 'So nome', address: {} } },
        ],
      });
      await expect(adapter.fetchMerchantDetails(context)).resolves.toEqual({
        id: 'merchant-1',
        name: 'So nome',
        corporateName: null,
        description: null,
        type: null,
        status: null,
        operations: [],
        address: null,
      });
    });

    it('404 do detalhe e MERCHANT_NOT_FOUND, nao repetivel', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/merchants/merchant-1': [
          { status: 404, body: { error: { code: 'NotFound' } } },
        ],
      });
      await expect(adapter.fetchMerchantDetails(context)).rejects.toMatchObject(
        { code: 'IFOOD_MERCHANT_NOT_FOUND', retryable: false },
      );
    });

    it('detalhe: 401/403 nao repetivel; 5xx/429 repetivel; 2xx sem objeto e malformed', async () => {
      for (const status of [401, 403]) {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          '/merchants/merchant-1': [{ status, body: {} }],
        });
        await expect(
          adapter.fetchMerchantDetails(context),
        ).rejects.toMatchObject({
          code: 'IFOOD_MERCHANT_FORBIDDEN',
          retryable: false,
        });
      }
      for (const status of [429, 502]) {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          '/merchants/merchant-1': [{ status, body: { message: 'later' } }],
        });
        await expect(
          adapter.fetchMerchantDetails(context),
        ).rejects.toMatchObject({
          code: 'IFOOD_MERCHANT_DETAILS_FAILED',
          retryable: true,
        });
      }
      const malformed = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/merchants/merchant-1': [{ status: 200, body: [] }],
      });
      await expect(
        malformed.adapter.fetchMerchantDetails(context),
      ).rejects.toMatchObject({ code: 'IFOOD_MERCHANT_DETAILS_MALFORMED' });
    });
  });

  describe('Onda 2 — merchant: status operacional', () => {
    it('mapeia operacao, validations e reopenable do shape real do parceiro', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/merchant/v1.0/merchants/merchant-1/status': [
          {
            status: 200,
            body: [
              {
                salesChannel: 'ifood-app',
                operation: 'delivery',
                available: true,
                // Objeto {reopenable: boolean, ...} como a API real devolve.
                reopenable: { reopenable: false, identifier: '', type: '' },
                state: 'OK',
                validations: [
                  {
                    id: 'is-connected',
                    state: 'OK',
                    code: 'is.connected.config',
                    message: {
                      title: 'Loja conectada a rede do iFood',
                      subtitle: '',
                      priority: 26,
                    },
                  },
                  // String pura tolerada: versoes da doc mostram esse shape.
                  {
                    id: 'opening-hours',
                    state: 'OK',
                    message: 'Dentro do horario',
                  },
                ],
                message: { title: 'Loja aberta', priority: 99 },
              },
            ],
          },
        ],
      });

      await expect(adapter.fetchMerchantStatus(context)).resolves.toEqual([
        {
          operation: 'delivery',
          salesChannel: 'ifood-app',
          state: 'OK',
          available: true,
          reopenable: false,
          title: 'Loja aberta',
          validations: [
            {
              id: 'is-connected',
              state: 'OK',
              message: 'Loja conectada a rede do iFood',
            },
            { id: 'opening-hours', state: 'OK', message: 'Dentro do horario' },
          ],
        },
      ]);
    });

    it('4xx vira erro tipado com a reclamacao do parceiro descrita', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/merchant/v1.0/merchants/merchant-1/status': [
          {
            status: 403,
            body: {
              error: { code: 'Forbidden', message: 'no merchant scope' },
            },
          },
        ],
      });
      await expect(adapter.fetchMerchantStatus(context)).rejects.toMatchObject({
        code: 'IFOOD_MERCHANT_STATUS_FAILED',
        retryable: false,
        message: expect.stringContaining('no merchant scope'),
      });
    });

    it('2xx que nao e lista e malformed — nunca "loja sem operacao"', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/merchant/v1.0/merchants/merchant-1/status': [
          { status: 200, body: { proxy: 'html' } },
        ],
      });
      await expect(adapter.fetchMerchantStatus(context)).rejects.toMatchObject({
        code: 'IFOOD_MERCHANT_STATUS_MALFORMED',
      });
    });
  });

  describe('Onda 2 — merchant: pausas (interruptions)', () => {
    it('cria a pausa com o motivo aparado e devolve o id do 201', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions': [
          {
            status: 201,
            body: {
              id: 'int-1',
              description: 'Sem entregador',
              start: '2026-07-31T21:00:00.000',
              end: '2026-07-31T21:30:00.000',
            },
          },
        ],
      });
      await expect(
        adapter.createInterruption(context, {
          description: '  Sem entregador  ',
          start: '2026-07-31T21:00:00.000Z',
          end: '2026-07-31T21:30:00.000Z',
        }),
      ).resolves.toEqual({ id: 'int-1' });
      const post = calls.find(
        (call) => call.method === 'POST' && call.url.includes('/interruptions'),
      );
      expect(JSON.parse(post?.body ?? '{}')).toEqual({
        description: 'Sem entregador',
        start: '2026-07-31T21:00:00.000Z',
        end: '2026-07-31T21:30:00.000Z',
      });
    });

    it('409 na criacao e o erro tipado de sobreposicao, nao repetivel', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions': [
          {
            status: 409,
            body: {
              error: {
                code: 'InterruptionOverlap',
                message: 'Interruption overlaps an existing one.',
              },
            },
          },
        ],
      });
      await expect(
        adapter.createInterruption(context, {
          description: 'Pausa',
          start: '2026-07-31T21:00:00Z',
          end: '2026-07-31T21:30:00Z',
        }),
      ).rejects.toMatchObject({
        code: 'IFOOD_INTERRUPTION_OVERLAP',
        retryable: false,
        message: expect.stringContaining('overlaps'),
      });
    });

    it('sem motivo recusa ANTES de qualquer chamada de rede', async () => {
      const { adapter, request } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        adapter.createInterruption(context, {
          description: '   ',
          start: '2026-07-31T21:00:00Z',
          end: '2026-07-31T21:30:00Z',
        }),
      ).rejects.toMatchObject({ code: 'IFOOD_INTERRUPTION_INVALID' });
      expect(request).not.toHaveBeenCalled();
    });

    it('2xx sem id manda re-listar em vez de fingir sucesso', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions': [{ status: 201, body: {} }],
      });
      await expect(
        adapter.createInterruption(context, {
          description: 'Pausa',
          start: '2026-07-31T21:00:00Z',
          end: '2026-07-31T21:30:00Z',
        }),
      ).rejects.toMatchObject({ code: 'IFOOD_INTERRUPTION_ID_ABSENT' });
    });

    it('lista {id, description, start, end} com as datas em UTC explicito', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions': [
          {
            status: 200,
            body: [
              {
                id: 'int-1',
                // Como o parceiro devolve de verdade: UTC SEM sufixo de fuso.
                start: '2026-07-31T20:40:50.651',
                end: '2026-07-31T20:42:50.651',
                description: 'Sem gas',
              },
              // Sem id nao ha "Reabrir agora" possivel: descartada.
              { start: 'x', end: 'y', description: 'orfa' },
            ],
          },
        ],
      });
      await expect(adapter.listInterruptions(context)).resolves.toEqual([
        {
          id: 'int-1',
          description: 'Sem gas',
          start: '2026-07-31T20:40:50.651Z',
          end: '2026-07-31T20:42:50.651Z',
        },
      ]);
    });

    it('a data normalizada e o MESMO instante que o parceiro quis dizer', async () => {
      // O bug que esta normalizacao mata: sem o `Z`, `new Date()` le a string
      // como horario LOCAL. Em BRT (UTC-3) a pausa terminaria 3h depois e uma
      // pausa vencida seguiria "ativa" na tela.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions': [
          {
            status: 200,
            body: [
              {
                id: 'int-1',
                start: '2026-07-31T20:40:50.651',
                end: '2026-07-31T20:42:50.651',
                description: 'Sem gas',
              },
            ],
          },
        ],
      });
      const [pause] = await adapter.listInterruptions(context);
      expect(new Date(pause.end as string).toISOString()).toBe(
        '2026-07-31T20:42:50.651Z',
      );
      // E o filtro "ainda esta ativa?" acerta: as 21:00 UTC ja acabou.
      expect(
        new Date(pause.end as string) < new Date('2026-07-31T21:00:00.000Z'),
      ).toBe(true);
    });

    it('data que ja traz fuso passa intacta; campo ausente vira null', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions': [
          {
            status: 200,
            body: [
              // Ja explicita: reinterpretar seria estragar o que estava certo.
              {
                id: 'com-z',
                start: '2026-07-31T20:40:50.651Z',
                end: '2026-07-31T17:42:50.651-03:00',
                description: 'ja com fuso',
              },
              // Ausencia continua ausencia — nunca uma data inventada.
              { id: 'sem-datas', description: 'sem janela' },
            ],
          },
        ],
      });
      await expect(adapter.listInterruptions(context)).resolves.toEqual([
        {
          id: 'com-z',
          description: 'ja com fuso',
          start: '2026-07-31T20:40:50.651Z',
          end: '2026-07-31T17:42:50.651-03:00',
        },
        {
          id: 'sem-datas',
          description: 'sem janela',
          start: null,
          end: null,
        },
      ]);
    });

    it('lista 2xx que nao e lista e malformed; 5xx e retryable', async () => {
      const malformed = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions': [{ status: 200, body: { proxy: 'html' } }],
      });
      await expect(
        malformed.adapter.listInterruptions(context),
      ).rejects.toMatchObject({ code: 'IFOOD_INTERRUPTIONS_MALFORMED' });

      // 503 transitorio visto na sonda real: retryable, nunca permanente.
      const transient = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions': [{ status: 503, body: 'upstream connect error' }],
      });
      await expect(
        transient.adapter.listInterruptions(context),
      ).rejects.toMatchObject({
        code: 'IFOOD_INTERRUPTIONS_LIST_FAILED',
        retryable: true,
      });
    });

    it('delete 204 resolve; 404 tambem — mas o RETORNO distingue os dois', async () => {
      const deleted = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions/int-1': [{ status: 204 }],
      });
      await expect(
        deleted.adapter.deleteInterruption(context, 'int-1'),
      ).resolves.toEqual({ removed: true });

      const gone = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions/int-1': [
          {
            status: 404,
            body: {
              error: {
                code: 'InterruptionNotFound',
                message: 'Interruption with ID int-1 is nonexistent.',
              },
            },
          },
        ],
      });
      // `removed:false` e o que impede a auditoria de afirmar uma reabertura
      // que nunca aconteceu (e a tela de toastar "Loja reaberta" a toa).
      await expect(
        gone.adapter.deleteInterruption(context, 'int-1'),
      ).resolves.toEqual({ removed: false });
    });

    it('delete 409 RecentlyCreatedInterruption e retryable — resolve sozinho (~70s provado)', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/interruptions/int-1': [
          {
            status: 409,
            body: {
              error: {
                code: 'RecentlyCreatedInterruption',
                message:
                  'Interruption cannot be removed yet because it was recently created.',
              },
            },
          },
        ],
      });
      await expect(
        adapter.deleteInterruption(context, 'int-1'),
      ).rejects.toMatchObject({
        code: 'IFOOD_INTERRUPTION_TOO_RECENT',
        retryable: true,
        message: expect.stringContaining('recently created'),
      });
    });
  });

  describe('Onda 2 — merchant: horarios (opening-hours)', () => {
    it('GET devolve storeId e turnos limpos (id do parceiro descartado)', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/opening-hours': [
          {
            status: 200,
            body: {
              storeId: 'merchant-1',
              shifts: [
                {
                  id: 'shift-a',
                  dayOfWeek: 'MONDAY',
                  start: '00:00:00',
                  duration: 1439,
                },
                {
                  id: 'shift-b',
                  dayOfWeek: 'FRIDAY',
                  start: '18:00:00',
                  duration: 240,
                },
              ],
            },
          },
        ],
      });
      await expect(adapter.fetchOpeningHours(context)).resolves.toEqual({
        storeId: 'merchant-1',
        shifts: [
          { dayOfWeek: 'MONDAY', start: '00:00:00', duration: 1439 },
          { dayOfWeek: 'FRIDAY', start: '18:00:00', duration: 240 },
        ],
      });
    });

    it('turno ilegivel LANCA em vez de sumir — descartado viraria dia fechado no proximo PUT', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/opening-hours': [
          {
            status: 200,
            body: {
              storeId: 'merchant-1',
              shifts: [{ dayOfWeek: 'MONDAY' }],
            },
          },
        ],
      });
      await expect(adapter.fetchOpeningHours(context)).rejects.toMatchObject({
        code: 'IFOOD_OPENING_HOURS_MALFORMED',
      });
    });

    it('PUT manda a semana recebida so com {dayOfWeek, start, duration} e storeId defaultado', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/opening-hours': [{ status: 201, body: { storeId: 'merchant-1' } }],
      });
      await expect(
        adapter.putOpeningHours(context, {
          shifts: [
            // Campo extra (id velho) e descartado: o PUT recria com ids novos.
            {
              dayOfWeek: 'MONDAY',
              start: '11:00:00',
              duration: 720,
              id: 'stale',
            } as never,
          ],
        }),
      ).resolves.toBeUndefined();
      const put = calls.find((call) => call.method === 'PUT');
      expect(JSON.parse(put?.body ?? '{}')).toEqual({
        storeId: 'merchant-1',
        shifts: [{ dayOfWeek: 'MONDAY', start: '11:00:00', duration: 720 }],
      });
    });

    it('PUT com lista vazia e recusado sem rede — fecharia a loja a semana inteira', async () => {
      const { adapter, request } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        adapter.putOpeningHours(context, { shifts: [] }),
      ).rejects.toMatchObject({ code: 'IFOOD_OPENING_HOURS_EMPTY' });
      expect(request).not.toHaveBeenCalled();
    });

    it('PUT 4xx descreve a reclamacao do parceiro no erro tipado', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/opening-hours': [
          {
            status: 400,
            body: {
              error: {
                code: 'InvalidShifts',
                message: 'Shifts overlap on MONDAY.',
              },
            },
          },
        ],
      });
      await expect(
        adapter.putOpeningHours(context, {
          shifts: [
            { dayOfWeek: 'MONDAY', start: '10:00:00', duration: 240 },
            { dayOfWeek: 'MONDAY', start: '11:00:00', duration: 240 },
          ],
        }),
      ).rejects.toMatchObject({
        code: 'IFOOD_OPENING_HOURS_PUT_FAILED',
        retryable: false,
        message: expect.stringContaining('Shifts overlap on MONDAY'),
      });
    });
  });

  /**
   * Normalizacao do corpo do assignDriver, sem rede: as regras vieram da
   * sonda (workerPhone 9-13 chars) e do contrato do reporter (MOTORCYCLE como
   * default de veiculo).
   */
  describe('assignDriverBody', () => {
    it('normaliza telefone para digitos e aplica default de veiculo', () => {
      expect(
        assignDriverBody({
          workerName: '  Maria  ',
          workerPhone: '+55 (11) 91234-5678',
        }),
      ).toEqual({
        workerName: 'Maria',
        workerPhone: '5511912345678',
        workerVehicleType: 'MOTORCYCLE',
      });
    });

    it('sem telefone o campo e omitido em vez de mandar string vazia', () => {
      const body = assignDriverBody({ workerName: 'Maria' });
      expect('workerPhone' in body).toBe(false);
    });

    it('telefone fora de 9-13 digitos e omitido: o parceiro responde 400 e o reporte inteiro morria (sandbox 22/08, cadastro "123")', () => {
      expect('workerPhone' in assignDriverBody({ workerPhone: '123' })).toBe(
        false,
      );
      expect(
        'workerPhone' in assignDriverBody({ workerPhone: '12345678901234' }),
      ).toBe(false);
      expect(assignDriverBody({ workerPhone: '11912345678' }).workerPhone).toBe(
        '11912345678',
      );
    });

    it('sem nome usa o generico — reporte informativo e melhor que comando morto', () => {
      expect(assignDriverBody(undefined).workerName).toBe('Entregador da casa');
    });
  });
  /**
   * Onda 3 — avaliacoes (modulo Review **v2.0**).
   *
   * Os stubs reproduzem exatamente o que a sonda mediu na loja de teste em
   * 2026-07-31, incluindo os detalhes que so aparecem com dado real: o
   * envelope `{page,size,reviews}`, o `total`/`pageCount` que so vem com
   * `addCount=true` e a forma de erro `{status,errorType,errorMessage}` do
   * modulo (que e diferente da forma `{error:{message}}` do catalogo).
   */
  describe('Onda 3 — avaliacoes (Review v2.0)', () => {
    it('pagina com pageSize e addCount — mandar `size` seria ignorado em silencio', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: { page: 1, size: 25, reviews: [], total: 0, pageCount: 0 },
          },
        ],
      });
      await adapter.fetchReviews(context, { page: 1, size: 25 });
      const url = calls[calls.length - 1].url;
      expect(url).toContain('/review/v2.0/merchants/merchant-1/reviews');
      // `pageSize` e o nome real: com `size=25` o parceiro devolve 10.
      expect(url).toContain('pageSize=25');
      expect(url).not.toContain('size=25&');
      expect(url).toContain('addCount=true');
      expect(url).toContain('page=1');
    });

    it('pageSize e capado em 50 ANTES da rede: acima disso o parceiro ecoa menos e a paginacao pularia avaliacoes', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: { page: 1, size: 50, reviews: [], total: 0, pageCount: 0 },
          },
        ],
      });
      const page = await adapter.fetchReviews(context, { page: 1, size: 500 });
      expect(calls[calls.length - 1].url).toContain(
        `pageSize=${IFOOD_REVIEW_PAGE_SIZE_MAX}`,
      );
      expect(calls[calls.length - 1].url).not.toContain('pageSize=500');
      expect(page.size).toBe(50);
      expect(page.requestedSize).toBe(50);
    });

    it('sem partnerValidatesPageSize, pedir 100 ainda sai como 50 (varredura do espelho)', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: { page: 1, size: 50, reviews: [], total: 0, pageCount: 0 },
          },
        ],
      });
      const page = await adapter.fetchReviews(context, { page: 1, size: 100 });
      expect(calls[calls.length - 1].url).toContain('pageSize=50');
      expect(calls[calls.length - 1].url).not.toContain('pageSize=100');
      expect(page.requestedSize).toBe(50);
    });

    it('teste de limite (100): com partnerValidatesPageSize o 100 vai CRU e o 400 do parceiro chega legivel', async () => {
      const ok = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: { page: 1, size: 100, reviews: [], total: 0, pageCount: 0 },
          },
        ],
      });
      const page = await ok.adapter.fetchReviews(context, {
        page: 1,
        size: 100,
        partnerValidatesPageSize: true,
      });
      expect(ok.calls[ok.calls.length - 1].url).toContain('pageSize=100');
      // O que FOI ENVIADO fica registrado, separado do que o parceiro ecoou.
      expect(page.requestedSize).toBe(100);
      expect(page.size).toBe(100);

      const rejected = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          { status: 400, body: { error: 'pageSize must be <= 50' } },
        ],
      });
      const error: unknown = await rejected.adapter
        .fetchReviews(context, {
          page: 1,
          size: 100,
          partnerValidatesPageSize: true,
        })
        .catch((caught: unknown) => caught);
      expect(rejected.calls[rejected.calls.length - 1].url).toContain(
        'pageSize=100',
      );
      expect(error).toBeInstanceOf(IntegrationAdapterError);
      expect(error).toMatchObject({
        code: 'IFOOD_REVIEWS_FAILED',
        httpStatus: 400,
        retryable: false,
      });
      // O texto do parceiro chega inteiro — nada de "erro sem mensagem".
      expect((error as IntegrationAdapterError).message).toContain(
        'pageSize must be <= 50',
      );
    });

    it('partnerValidatesPageSize ainda barra lixo: inteiro >= 1 com teto de sanidade', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: { page: 1, size: 10, reviews: [], total: 0, pageCount: 0 },
          },
        ],
      });
      await adapter.fetchReviews(context, {
        size: 100_000,
        partnerValidatesPageSize: true,
      });
      expect(calls[calls.length - 1].url).toContain('pageSize=1000&');
      await adapter.fetchReviews(context, {
        size: 0,
        partnerValidatesPageSize: true,
      });
      expect(calls[calls.length - 1].url).toContain('pageSize=10&');
    });

    it('fetchReview le UMA avaliacao ao vivo; 404 e IFOOD_REVIEW_NOT_FOUND, 403 e o mesmo tipado da lista', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews/rev-1': [
          {
            status: 200,
            body: {
              id: 'rev-1',
              score: 2,
              comment: 'Frio',
              createdAt: '2026-08-20T12:00:00Z',
              answer: {
                text: 'Sentimos muito, vamos melhorar.',
                createdAt: '2026-08-21T09:00:00Z',
              },
            },
          },
        ],
        '/reviews/rev-404': [
          { status: 404, body: { errorMessage: 'Not Found' } },
        ],
        '/reviews/rev-403': [{ status: 403, body: {} }],
      });
      const review = await adapter.fetchReview(context, 'rev-1');
      expect(calls[calls.length - 1].url).toBe(
        'https://merchant-api.ifood.com.br/review/v2.0/merchants/merchant-1/reviews/rev-1',
      );
      expect(review).toMatchObject({
        id: 'rev-1',
        rating: 2,
        comment: 'Frio',
        answered: true,
        answer: { text: 'Sentimos muito, vamos melhorar.' },
      });
      await expect(
        adapter.fetchReview(context, 'rev-404'),
      ).rejects.toMatchObject({
        code: 'IFOOD_REVIEW_NOT_FOUND',
        // O status do parceiro segue junto: a tela mostra o 404 dele.
        httpStatus: 404,
      });
      await expect(
        adapter.fetchReview(context, 'rev-403'),
      ).rejects.toMatchObject({
        code: 'IFOOD_REVIEWS_FORBIDDEN',
      });
      await expect(adapter.fetchReview(context, '  ')).rejects.toMatchObject({
        code: 'IFOOD_REVIEW_ID_INVALID',
      });
    });

    it('roteiro R2: id 00000000-0000-0000-0000-000000000000 vira o 404 do parceiro, com status', async () => {
      const zero = '00000000-0000-0000-0000-000000000000';
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [`/reviews/${zero}`]: [
          { status: 404, body: { error: 'Review not found' } },
        ],
      });
      await expect(adapter.fetchReview(context, zero)).rejects.toMatchObject({
        code: 'IFOOD_REVIEW_NOT_FOUND',
        httpStatus: 404,
        retryable: false,
      });
      expect(calls[calls.length - 1].url).toBe(
        `https://merchant-api.ifood.com.br/review/v2.0/merchants/merchant-1/reviews/${zero}`,
      );
    });

    it('le a avaliacao e diz que ha proxima pagina pelo pageCount', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: {
              page: 1,
              size: 2,
              total: 5,
              pageCount: 3,
              reviews: [
                {
                  id: 'rev-1',
                  score: 4,
                  comment: 'Chegou quente',
                  customer: { name: 'Ana' },
                  order: { id: 'order-9' },
                  createdAt: '2026-07-30T12:00:00Z',
                  answered: false,
                },
              ],
            },
          },
        ],
      });
      const page = await adapter.fetchReviews(context, { page: 1, size: 2 });
      expect(page.hasNextPage).toBe(true);
      expect(page.total).toBe(5);
      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({
        id: 'rev-1',
        rating: 4,
        comment: 'Chegou quente',
        customerName: 'Ana',
        orderId: 'order-9',
        answered: false,
        answer: null,
      });
      // O objeto cru segue inteiro: o espelho grava `payload` sem refazer a chamada.
      expect(page.items[0].raw).toMatchObject({ id: 'rev-1', score: 4 });
    });

    it('le os campos do CONTRATO: status, visibility, version, replies(from), order.shortId e questions', () => {
      // Item no formato da doc oficial do Review v2 (lida em 06/10/2026).
      const review = parseReview({
        id: 'b6f2c1d0-0000-4000-8000-000000000001',
        status: 'REPLIED',
        visibility: 'PUBLIC',
        version: 3,
        score: 2,
        comment: 'Chegou frio',
        createdAt: '2026-10-01T12:00:00Z',
        customerName: 'Ana',
        surveyId: 'survey-1',
        order: {
          id: 'order-9',
          shortId: '4321',
          createdAt: '2026-10-01T11:00:00Z',
        },
        questions: [
          {
            id: 'q-1',
            type: 'MULTIPLE_CHOICE',
            title: 'O que pode melhorar?',
            answers: [{ id: 'a-1', title: 'Temperatura' }],
          },
        ],
        replies: [
          {
            text: 'Primeira versao da resposta.',
            from: 'MERCHANT',
            createdAt: '2026-10-01T13:00:00Z',
          },
          {
            text: 'Ainda estava frio.',
            from: 'CUSTOMER',
            createdAt: '2026-10-01T13:30:00Z',
          },
          {
            text: 'Sentimos muito, vamos melhorar.',
            from: 'merchant',
            createdAt: '2026-10-01T14:00:00Z',
          },
          { from: 'MERCHANT' },
        ],
      });
      expect(review).toMatchObject({
        id: 'b6f2c1d0-0000-4000-8000-000000000001',
        status: 'REPLIED',
        visibility: 'PUBLIC',
        // Numero vira texto: e versao, nao quantidade.
        version: '3',
        rating: 2,
        comment: 'Chegou frio',
        customerName: 'Ana',
        surveyId: 'survey-1',
        orderId: 'order-9',
        order: {
          id: 'order-9',
          shortId: '4321',
          createdAt: '2026-10-01T11:00:00Z',
        },
        questions: [
          {
            id: 'q-1',
            type: 'MULTIPLE_CHOICE',
            title: 'O que pode melhorar?',
            answers: [{ id: 'a-1', title: 'Temperatura' }],
          },
        ],
        answered: true,
        // A resposta da loja e a ULTIMA mensagem MERCHANT (caixa ignorada).
        answer: {
          text: 'Sentimos muito, vamos melhorar.',
          createdAt: '2026-10-01T14:00:00Z',
        },
      });
      // Mensagem sem texto e descartada; `from` segue cru.
      expect(review?.replies).toEqual([
        {
          text: 'Primeira versao da resposta.',
          from: 'MERCHANT',
          createdAt: '2026-10-01T13:00:00Z',
        },
        {
          text: 'Ainda estava frio.',
          from: 'CUSTOMER',
          createdAt: '2026-10-01T13:30:00Z',
        },
        {
          text: 'Sentimos muito, vamos melhorar.',
          from: 'merchant',
          createdAt: '2026-10-01T14:00:00Z',
        },
      ]);
    });

    it('answered sem flag: mensagem MERCHANT ou status REPLIED respondem; so CUSTOMER nao', () => {
      expect(
        parseReview({
          id: 'r-1',
          status: 'NOT_REPLIED',
          replies: [{ text: 'Cadê meu pedido?', from: 'CUSTOMER' }],
        }),
      ).toMatchObject({
        status: 'NOT_REPLIED',
        answered: false,
        answer: null,
      });
      expect(
        parseReview({
          id: 'r-2',
          status: 'NOT_REPLIED',
          replies: [{ text: 'Obrigado pelo retorno!', from: 'MERCHANT' }],
        }),
      ).toMatchObject({
        answered: true,
        answer: { text: 'Obrigado pelo retorno!', createdAt: null },
      });
      // REPLIED sem a mensagem na lista: o estado ja e evidencia suficiente.
      expect(parseReview({ id: 'r-3', status: 'REPLIED' })).toMatchObject({
        answered: true,
        answer: null,
      });
      // PUBLISHED sem resposta nao e "respondida" — so nao aceita resposta.
      expect(parseReview({ id: 'r-4', status: 'PUBLISHED' })).toMatchObject({
        status: 'PUBLISHED',
        answered: false,
      });
      // Flag explicita continua mandando.
      expect(
        parseReview({
          id: 'r-5',
          answered: false,
          replies: [{ text: 'Obrigado pelo retorno!', from: 'MERCHANT' }],
        }),
      ).toMatchObject({ answered: false });
    });

    it('campos do contrato ausentes viram null ou lista vazia, nunca invencao', () => {
      expect(parseReview({ id: 'r-1' })).toMatchObject({
        status: null,
        visibility: null,
        version: null,
        replies: [],
        order: null,
        questions: [],
        orderId: null,
        answered: false,
        answer: null,
      });
      // `order` sem nenhum dos tres campos nao vira um pedido vazio.
      expect(parseReview({ id: 'r-2', order: {} })?.order).toBeNull();
      // Lixo no lugar das listas nao derruba o item.
      expect(
        parseReview({ id: 'r-3', replies: 'x', questions: [null, 1] }),
      ).toMatchObject({
        replies: [],
        questions: [],
      });
    });

    it('ultima pagina nao promete proxima', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: {
              page: 3,
              size: 2,
              total: 5,
              pageCount: 3,
              reviews: [{ id: 'rev-5' }],
            },
          },
        ],
      });
      const page = await adapter.fetchReviews(context, { page: 3, size: 2 });
      expect(page.hasNextPage).toBe(false);
    });

    it('avaliacao sem id e descartada — sem id nao ha dedupe nem resposta', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: {
              page: 1,
              size: 10,
              pageCount: 1,
              reviews: [{ score: 5, comment: 'sem id' }, { id: 'rev-2' }],
            },
          },
        ],
      });
      const page = await adapter.fetchReviews(context, {});
      expect(page.items.map((item) => item.id)).toEqual(['rev-2']);
    });

    it('resposta ja publicada aparece mesmo sem a flag `answered`', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: {
              page: 1,
              size: 10,
              pageCount: 1,
              reviews: [
                {
                  id: 'rev-3',
                  reply: {
                    text: 'Obrigado!',
                    createdAt: '2026-07-31T10:00:00Z',
                  },
                },
              ],
            },
          },
        ],
      });
      const page = await adapter.fetchReviews(context, {});
      // Assumir "nao respondida" ofereceria responder de novo por cima.
      expect(page.items[0].answered).toBe(true);
      expect(page.items[0].answer).toEqual({
        text: 'Obrigado!',
        createdAt: '2026-07-31T10:00:00Z',
      });
    });

    it('403 vira erro tipado nao repetivel (modulo nao habilitado)', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 403,
            body: {
              error: { code: 'Forbidden', message: 'User is forbidden' },
            },
          },
        ],
      });
      await expect(adapter.fetchReviews(context, {})).rejects.toMatchObject({
        code: 'IFOOD_REVIEWS_FORBIDDEN',
        retryable: false,
      });
    });

    it('4xx carrega a reclamacao do parceiro, inclusive no shape errorMessage', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 400,
            body: {
              status: 400,
              errorType: 'Bad Request',
              errorMessage: 'page number must be at least 1',
            },
          },
        ],
      });
      await expect(adapter.fetchReviews(context, {})).rejects.toThrow(
        /page number must be at least 1/,
      );
    });

    it('5xx e repetivel; 2xx que nao e objeto e recusado', async () => {
      const transient = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [{ status: 503, body: {} }],
      });
      await expect(
        transient.adapter.fetchReviews(context, {}),
      ).rejects.toMatchObject({ retryable: true });

      const malformed = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [{ status: 200, body: '<html>proxy</html>' }],
      });
      await expect(
        malformed.adapter.fetchReviews(context, {}),
      ).rejects.toMatchObject({ code: 'IFOOD_REVIEWS_MALFORMED' });
    });

    it('janela alem de 90 dias e recusada ANTES da rede, com a regra do parceiro', async () => {
      const { adapter, request } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      const old = new Date(
        Date.now() - 120 * 24 * 60 * 60 * 1000,
      ).toISOString();
      await expect(
        adapter.fetchReviews(context, { dateFrom: old }),
      ).rejects.toMatchObject({ code: 'IFOOD_REVIEW_WINDOW_TOO_OLD' });
      // Nem o token foi pedido: encolher a janela em silencio devolveria
      // menos avaliacoes do que o chamador pediu.
      expect(request).not.toHaveBeenCalled();
    });

    it('data vira ISO com fuso — sem `Z` o parceiro responde 400 MUDO', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/reviews?': [
          {
            status: 200,
            body: { page: 1, size: 10, reviews: [], pageCount: 0 },
          },
        ],
      });
      // A prova e da normalizacao, nao do envelhecimento desta fixture.
      const clock = jest
        .spyOn(Date, 'now')
        .mockReturnValue(Date.parse('2026-07-31T12:00:00.000Z'));
      try {
        await adapter.fetchReviews(context, {
          dateFrom: '2026-07-25T00:00:00',
        });
        const url = decodeURIComponent(calls[calls.length - 1].url);
        expect(url).toMatch(/dateFrom=\d{4}-\d{2}-\d{2}T[\d:.]+Z/);
      } finally {
        clock.mockRestore();
      }
    });

    it('data ilegivel e recusada em vez de virar filtro silencioso', async () => {
      const { adapter } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        adapter.fetchReviews(context, { dateFrom: 'ontem' }),
      ).rejects.toMatchObject({ code: 'IFOOD_REVIEW_WINDOW_INVALID' });
    });
  });

  describe('Onda 3 — resumo das avaliacoes', () => {
    it('404 `Summary not found` e estado, nunca erro', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/summary': [
          {
            status: 404,
            body: { status: 404, errorMessage: 'Summary not found' },
          },
        ],
      });
      await expect(adapter.fetchReviewSummary(context)).resolves.toEqual({
        unavailable: true,
        reason: 'NO_SUMMARY',
      });
    });

    it('le media, contagem e distribuicao em mapa', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/summary': [
          {
            status: 200,
            body: {
              average: 4.7,
              count: 31,
              distribution: { '5': 20, '4': 8 },
            },
          },
        ],
      });
      await expect(adapter.fetchReviewSummary(context)).resolves.toEqual({
        average: 4.7,
        count: 31,
        validCount: null,
        distribution: { '5': 20, '4': 8 },
      });
    });

    it('distribuicao como lista tambem e lida', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/summary': [
          {
            status: 200,
            body: {
              averageScore: 3.5,
              total: 4,
              scores: [
                { score: 5, count: 2 },
                { score: 1, count: 2 },
              ],
            },
          },
        ],
      });
      await expect(adapter.fetchReviewSummary(context)).resolves.toEqual({
        average: 3.5,
        count: 4,
        validCount: null,
        distribution: { '5': 2, '1': 2 },
      });
    });

    it('shape irreconhecivel vira null, nunca zero', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/summary': [{ status: 200, body: { algoNovo: true } }],
      });
      // `count: 0` afirmaria "ninguem avaliou"; `null` diz "nao sei".
      await expect(adapter.fetchReviewSummary(context)).resolves.toEqual({
        average: null,
        count: null,
        validCount: null,
        distribution: null,
      });
    });

    it('le o shape do CONTRATO: {totalReviewsCount, validReviewsCount, score}', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/summary': [
          {
            status: 200,
            body: { totalReviewsCount: 42, validReviewsCount: 39, score: 4.6 },
          },
        ],
      });
      await expect(adapter.fetchReviewSummary(context)).resolves.toEqual({
        average: 4.6,
        count: 42,
        validCount: 39,
        distribution: null,
      });
      expect(calls[calls.length - 1].url).toBe(
        'https://merchant-api.ifood.com.br/review/v2.0/merchants/merchant-1/summary',
      );
      // Funcao pura: corpo que nao e objeto vira "nao sei" em todos os campos.
      expect(parseReviewSummary(null)).toEqual({
        average: null,
        count: null,
        validCount: null,
        distribution: null,
      });
    });

    it('403 e erro tipado nao repetivel', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/summary': [{ status: 403, body: {} }],
      });
      await expect(adapter.fetchReviewSummary(context)).rejects.toMatchObject({
        code: 'IFOOD_REVIEW_SUMMARY_FORBIDDEN',
        retryable: false,
      });
    });
  });

  describe('Onda 3 — responder avaliacao', () => {
    it('manda o campo `text` (o validador do parceiro chama de "reply" e engana)', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        answers: [{ status: 201, body: {} }],
      });
      await expect(
        adapter.answerReview(context, 'rev-1', '  Obrigado pelo retorno!  '),
      ).resolves.toEqual({ ok: true });
      const call = calls[calls.length - 1];
      expect(call.method).toBe('POST');
      expect(call.url).toBe(
        'https://merchant-api.ifood.com.br/review/v2.0/merchants/merchant-1/reviews/rev-1/answers',
      );
      expect(JSON.parse(String(call.body))).toEqual({
        text: 'Obrigado pelo retorno!',
      });
    });

    it('texto curto e longo demais param ANTES da rede, com o limite do parceiro', async () => {
      const short = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        short.adapter.answerReview(context, 'rev-1', 'valeu'),
      ).rejects.toMatchObject({ code: 'IFOOD_REVIEW_ANSWER_TOO_SHORT' });
      expect(short.request).not.toHaveBeenCalled();

      const long = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        long.adapter.answerReview(context, 'rev-1', 'a'.repeat(301)),
      ).rejects.toMatchObject({ code: 'IFOOD_REVIEW_ANSWER_TOO_LONG' });
      // Nada de truncar: cortar publicaria uma frase pela metade.
      expect(long.request).not.toHaveBeenCalled();
    });

    it('404 do parceiro vira "avaliacao nao encontrada", nao falha generica', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        answers: [{ status: 404, body: { errorMessage: 'Not Found' } }],
      });
      await expect(
        adapter.answerReview(context, 'rev-1', 'Obrigado pelo retorno!'),
      ).rejects.toMatchObject({
        code: 'IFOOD_REVIEW_NOT_FOUND',
        retryable: false,
      });
    });

    it('409 sem a regra de status = ja respondida: erro proprio, NAO repetivel — o comando nao pode virar "envie de novo"', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        answers: [
          { status: 409, body: { errorMessage: 'Review already answered' } },
        ],
      });
      const error: unknown = await adapter
        .answerReview(context, 'rev-1', 'Obrigado pelo retorno!')
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({
        code: 'IFOOD_REVIEW_ALREADY_ANSWERED',
        retryable: false,
        httpStatus: 409,
      });
      // A mensagem do parceiro vai junto.
      expect((error as IntegrationAdapterError).message).toContain(
        'Review already answered',
      );
    });

    it('409 OU 422 "must have status NOT_REPLIED" = estado que nao aceita resposta, distinto de "ja respondida"', async () => {
      for (const status of [409, 422]) {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          answers: [
            {
              status,
              body: {
                error:
                  'Review must have status NOT_REPLIED to receive an answer',
              },
            },
          ],
        });
        const error: unknown = await adapter
          .answerReview(context, 'rev-1', 'Obrigado pelo retorno!')
          .catch((caught: unknown) => caught);
        expect(error).toMatchObject({
          code: 'IFOOD_REVIEW_STATUS_NOT_ANSWERABLE',
          retryable: false,
          httpStatus: status,
        });
        expect((error as IntegrationAdapterError).message).toBe(
          `O iFood nao aceita resposta nesta avaliacao (HTTP ${status}): Review must have status NOT_REPLIED to receive an answer`,
        );
      }
    });

    it('422 sem a regra de status = conteudo recusado (texto improprio), NAO repetivel', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        answers: [
          { status: 422, body: { error: 'text contains improper content' } },
        ],
      });
      const error: unknown = await adapter
        .answerReview(context, 'rev-1', 'Obrigado pelo retorno!')
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({
        code: 'IFOOD_REVIEW_ANSWER_UNPROCESSABLE',
        retryable: false,
        httpStatus: 422,
      });
      expect((error as IntegrationAdapterError).message).toContain(
        'text contains improper content',
      );
    });

    it('400 `{"error": "..."}` do contrato chega com o texto do parceiro e o status', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        answers: [
          {
            status: 400,
            body: { error: 'text must be between 10 and 300 characters' },
          },
        ],
      });
      const error: unknown = await adapter
        .answerReview(context, 'rev-1', 'Obrigado', undefined, {
          partnerValidatesLength: true,
        })
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({
        code: 'IFOOD_REVIEW_ANSWER_FAILED',
        retryable: false,
        httpStatus: 400,
      });
      expect((error as IntegrationAdapterError).message).toContain(
        'text must be between 10 and 300 characters',
      );
      expect((error as IntegrationAdapterError).message).not.toContain(
        'erro sem mensagem',
      );
    });

    it('403 e 404 da resposta tambem levam o status do parceiro', async () => {
      for (const status of [403, 404]) {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          answers: [{ status, body: {} }],
        });
        await expect(
          adapter.answerReview(context, 'rev-1', 'Obrigado pelo retorno!'),
        ).rejects.toMatchObject({ httpStatus: status });
      }
    });

    it('403 e tipado; 400 do parceiro chega descrito', async () => {
      const forbidden = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        answers: [{ status: 403, body: {} }],
      });
      await expect(
        forbidden.adapter.answerReview(
          context,
          'rev-1',
          'Obrigado pelo retorno!',
        ),
      ).rejects.toMatchObject({ code: 'IFOOD_REVIEW_ANSWER_FORBIDDEN' });

      const rejected = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        answers: [
          {
            status: 400,
            body: {
              status: 400,
              errorMessage:
                'reply should have a minimum of 10 and a max of 300 characters',
            },
          },
        ],
      });
      await expect(
        rejected.adapter.answerReview(
          context,
          'rev-1',
          'Obrigado pelo retorno!',
        ),
      ).rejects.toThrow(/minimum of 10 and a max of 300/);
    });

    it('avaliacao sem id nao vira chamada', async () => {
      const { adapter, request } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        adapter.answerReview(context, '  ', 'Obrigado pelo retorno!'),
      ).rejects.toMatchObject({ code: 'IFOOD_REVIEW_ANSWER_INVALID' });
      expect(request).not.toHaveBeenCalled();
    });

    it('caminho ao vivo: texto curto VAI ao parceiro e a recusa dele volta com o status HTTP', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        answers: [
          {
            status: 400,
            body: {
              errorMessage:
                'reply should have a minimum of 10 and a max of 300 characters',
            },
          },
        ],
      });
      await expect(
        adapter.answerReview(context, 'rev-1', 'valeu', undefined, {
          partnerValidatesLength: true,
        }),
      ).rejects.toMatchObject({
        code: 'IFOOD_REVIEW_ANSWER_FAILED',
        httpStatus: 400,
      });
      expect(JSON.parse(String(calls[calls.length - 1].body))).toEqual({
        text: 'valeu',
      });
      // Texto vazio continua sem virar chamada, mesmo no caminho ao vivo.
      const empty = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        empty.adapter.answerReview(context, 'rev-1', '   ', undefined, {
          partnerValidatesLength: true,
        }),
      ).rejects.toMatchObject({ code: 'IFOOD_REVIEW_ANSWER_TOO_SHORT' });
      expect(empty.request).not.toHaveBeenCalled();
    });
  });

  describe('Homologacao Review — o parceiro recusa e a recusa dele chega inteira', () => {
    it('nao ha diario proprio de requisicoes: os logs vem do Portal do Desenvolvedor do iFood', () => {
      const adapter = new IfoodAdapter(undefined, undefined);
      expect('reviewRequestLog' in adapter).toBe(false);
    });

    it('describeReviewError le `{"error": "<texto>"}` do Review v2 sem mudar as outras formas', () => {
      expect(describeReviewError({ error: 'x' })).toBe('x');
      expect(describeReviewError({ error: 'pageSize must be <= 50' })).toBe(
        'pageSize must be <= 50',
      );
      // Corpo vazio continua honesto.
      expect(describeReviewError({})).toBe('erro sem mensagem');
      expect(describeReviewError({ error: '   ' })).toBe('erro sem mensagem');
      // Spring: `error` e so a frase do status; `message` continua mandando.
      expect(
        describeReviewError({
          error: 'Bad Request',
          message: 'page number must be at least 1',
        }),
      ).toBe('page number must be at least 1');
      // A outra forma do Review v2 segue lida.
      expect(
        describeReviewError({
          errorType: 'Not Found',
          errorMessage: 'Review not found',
        }),
      ).toBe('Review not found');
    });

    it('janela alem de 90 dias: o caminho ao vivo deixa o PARCEIRO recusar', async () => {
      const old = new Date(
        Date.now() - 120 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const local = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        local.adapter.fetchReviews(context, { dateFrom: old }),
      ).rejects.toMatchObject({ code: 'IFOOD_REVIEW_WINDOW_TOO_OLD' });

      const live = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'reviews?': [
          {
            status: 400,
            body: { errorMessage: "date filters can't exceed 90 days ago" },
          },
        ],
      });
      await expect(
        live.adapter.fetchReviews(context, {
          dateFrom: old,
          partnerValidatesWindow: true,
        }),
      ).rejects.toMatchObject({
        code: 'IFOOD_REVIEWS_FAILED',
        httpStatus: 400,
      });
    });
  });

  /**
   * Onda 3 — Sob Demanda. O corpo de sucesso e o MEDIDO na loja de teste,
   * com as unidades que a sonda confirmou: `deliveryTime` em segundos,
   * `distance` em metros, `expirationAt` (nao `expiresAt`) e o quoteId no
   * campo `id`.
   */
  describe('Onda 3 — cotacao de entrega (Shipping)', () => {
    const QUOTE_BODY = {
      quote: { grossValue: 12.99, discount: 0, raise: 0, netValue: 10.99 },
      expirationAt: '2026-08-02T00:01:02Z',
      id: 'quote-1',
      createdAt: '2026-08-01T00:01:02Z',
      deliveryTime: { min: 1200, max: 1800 },
      distance: 997,
      hasPaymentMethods: true,
    };

    it('converte segundos em minutos, moeda em centavos e usa `id` como quoteId', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        deliveryAvailabilities: [{ status: 200, body: QUOTE_BODY }],
      });
      const quote = await adapter.fetchDeliveryQuote(context, {
        latitude: -9.822384,
        longitude: -67.948589,
      });
      expect(quote).toEqual({
        unavailable: false,
        quoteId: 'quote-1',
        // netValue (ja com desconto), nunca grossValue.
        feeCents: 1099,
        // 1800s = 30min. Ler como minutos anunciaria 30 HORAS.
        etaMinutes: 30,
        etaMinMinutes: 20,
        etaMaxMinutes: 30,
        distanceMeters: 997,
        expiresAt: '2026-08-02T00:01:02Z',
      });
      const url = calls[calls.length - 1].url;
      expect(url).toContain(
        '/shipping/v1.0/merchants/merchant-1/deliveryAvailabilities',
      );
      expect(url).toContain('latitude=-9.822384');
      expect(url).toContain('longitude=-67.948589');
    });

    it('cotacao por pedido usa a rota do pedido', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        deliveryAvailabilities: [{ status: 200, body: QUOTE_BODY }],
      });
      await adapter.fetchDeliveryQuote(context, { orderId: 'order-7' });
      expect(calls[calls.length - 1].url).toContain(
        '/shipping/v1.0/orders/order-7/deliveryAvailabilities',
      );
    });

    it('valor ausente fica null — `0` seria entrega de graca', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        deliveryAvailabilities: [
          { status: 200, body: { id: 'quote-2', quote: {}, deliveryTime: {} } },
        ],
      });
      const quote = await adapter.fetchDeliveryQuote(context, {
        latitude: -9.8,
        longitude: -67.9,
      });
      expect(quote).toMatchObject({
        feeCents: null,
        etaMinutes: null,
        distanceMeters: null,
        expiresAt: null,
      });
    });

    it('fora de area e ESTADO (os dois codigos provados), nao erro', async () => {
      for (const code of ['DeliveryDistanceTooHigh', 'ServiceAreaMismatch']) {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          deliveryAvailabilities: [
            {
              status: 400,
              body: {
                code,
                message: 'The delivery address is outside our coverage area.',
                details: [],
              },
            },
          ],
        });
        const quote = await adapter.fetchDeliveryQuote(context, {
          latitude: -9.8,
          longitude: -67.9,
        });
        expect(quote).toMatchObject({
          unavailable: true,
          reason: 'NO_COVERAGE',
        });
      }
    });

    it('pedido em estado invalido e estado proprio, distinto de fora de area', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        deliveryAvailabilities: [
          {
            status: 400,
            body: {
              code: 'OrderStatusInvalid',
              message:
                'Unable to request driver for order with this current status',
              details: [],
            },
          },
        ],
      });
      await expect(
        adapter.fetchDeliveryQuote(context, { orderId: 'order-7' }),
      ).resolves.toMatchObject({
        unavailable: true,
        reason: 'ORDER_STATUS_INVALID',
      });
    });

    it('400 desconhecido lanca com a lista de campos recusados', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        deliveryAvailabilities: [
          {
            status: 400,
            body: {
              code: 'BadRequest',
              message: 'Invalid fields.',
              details: ["Field 'Latitude' is required."],
            },
          },
        ],
      });
      // `details` como lista de STRINGS e a forma do Shipping; perder isso
      // deixaria o operador com "Invalid fields." e nenhum campo.
      await expect(
        adapter.fetchDeliveryQuote(context, { orderId: 'order-7' }),
      ).rejects.toThrow(/Field 'Latitude' is required/);
    });

    it('403 e tipado; 2xx sem quoteId e recusado', async () => {
      const forbidden = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        deliveryAvailabilities: [{ status: 403, body: {} }],
      });
      await expect(
        forbidden.adapter.fetchDeliveryQuote(context, { orderId: 'order-7' }),
      ).rejects.toMatchObject({
        code: 'IFOOD_SHIPPING_FORBIDDEN',
        retryable: false,
      });

      const noId = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        deliveryAvailabilities: [
          { status: 200, body: { quote: { netValue: 9.9 } } },
        ],
      });
      // Sem quoteId o botao "chamar entregador" falharia no clique.
      await expect(
        noId.adapter.fetchDeliveryQuote(context, { orderId: 'order-7' }),
      ).rejects.toMatchObject({ code: 'IFOOD_QUOTE_WITHOUT_ID' });
    });

    it('coordenada 0,0 e ausencia de coordenada, nao o Golfo da Guine', async () => {
      const { adapter, request } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        adapter.fetchDeliveryQuote(context, { latitude: 0, longitude: 0 }),
      ).rejects.toMatchObject({ code: 'IFOOD_QUOTE_COORDINATES_INVALID' });
      expect(request).not.toHaveBeenCalled();
    });
  });

  describe('Onda 3 — pedir e cancelar entregador', () => {
    it('202 e "o iFood vai procurar", devolvido como accepted', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        requestDriver: [{ status: 202, body: {} }],
      });
      await expect(
        adapter.requestDriver(context, 'order-7', 'quote-1'),
      ).resolves.toEqual({ accepted: true });
      const call = calls[calls.length - 1];
      expect(call.url).toContain('/shipping/v1.0/orders/order-7/requestDriver');
      expect(JSON.parse(String(call.body))).toEqual({ quoteId: 'quote-1' });
    });

    it('recusa do parceiro e permanente e chega descrita', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        requestDriver: [
          {
            status: 400,
            body: {
              code: 'RequestDriverUnavailable',
              message: 'Unable to request driver for order',
              details: [
                'Unable to request driver for order with this current status',
              ],
            },
          },
        ],
      });
      await expect(
        adapter.requestDriver(context, 'order-7', 'quote-1'),
      ).rejects.toMatchObject({
        code: 'IFOOD_REQUEST_DRIVER_FAILED',
        retryable: false,
      });
    });

    it('5xx e repetivel e 403 e tipado', async () => {
      const transient = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        requestDriver: [{ status: 502, body: {} }],
      });
      await expect(
        transient.adapter.requestDriver(context, 'order-7', 'quote-1'),
      ).rejects.toMatchObject({ retryable: true });

      const forbidden = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        requestDriver: [{ status: 403, body: {} }],
      });
      await expect(
        forbidden.adapter.requestDriver(context, 'order-7', 'quote-1'),
      ).rejects.toMatchObject({ code: 'IFOOD_SHIPPING_FORBIDDEN' });
    });

    it('sem cotacao nao ha pedido de entregador', async () => {
      const { adapter, request } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        adapter.requestDriver(context, 'order-7', ''),
      ).rejects.toMatchObject({ code: 'IFOOD_REQUEST_DRIVER_INVALID' });
      expect(request).not.toHaveBeenCalled();
    });

    it('cancelar manda o motivo quando existe e corpo vazio quando nao', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        cancelRequestDriver: [{ status: 202, body: {} }],
      });
      await expect(
        adapter.cancelRequestDriver(context, 'order-7', ' cliente desistiu '),
      ).resolves.toEqual({ ok: true });
      expect(JSON.parse(String(calls[calls.length - 1].body))).toEqual({
        reason: 'cliente desistiu',
      });

      const semMotivo = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        cancelRequestDriver: [{ status: 202, body: {} }],
      });
      await semMotivo.adapter.cancelRequestDriver(context, 'order-7');
      expect(
        JSON.parse(String(semMotivo.calls[semMotivo.calls.length - 1].body)),
      ).toEqual({});
    });

    it('"nao ha o que cancelar" e ok:false com motivo, nao excecao', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        cancelRequestDriver: [
          {
            status: 400,
            body: {
              code: 'OrderStatusInvalid',
              message: 'Order status invalid for this operation.',
              details: [],
            },
          },
        ],
      });
      const result = await adapter.cancelRequestDriver(context, 'order-7');
      expect(result.ok).toBe(false);
      expect(result.reason).toContain('Order status invalid');
    });

    it('recusa desconhecida no cancelamento continua lancando', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        cancelRequestDriver: [
          {
            status: 400,
            body: { code: 'OutroCodigo', message: 'nao previsto' },
          },
        ],
      });
      await expect(
        adapter.cancelRequestDriver(context, 'order-7'),
      ).rejects.toMatchObject({ code: 'IFOOD_CANCEL_DRIVER_FAILED' });
    });
  });

  describe('Onda 3 — score de seguranca (Safe Delivery)', () => {
    it('200 com corpo `null` e ausencia de score, nao painel vazio', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        safeDelivery: [{ status: 200, body: null }],
      });
      await expect(
        adapter.fetchSafeDeliveryScore(context, 'order-7'),
      ).resolves.toEqual({ unavailable: true, reason: 'NO_SCORE' });
    });

    it('le score e regras quando existem', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        safeDelivery: [
          { status: 200, body: { score: 87, rules: [{ id: 'no-cash' }] } },
        ],
      });
      await expect(
        adapter.fetchSafeDeliveryScore(context, 'order-7'),
      ).resolves.toEqual({
        unavailable: false,
        score: 87,
        rules: [{ id: 'no-cash' }],
      });
    });

    it('404 e 2xx sem score viram estado; 403 vira erro tipado', async () => {
      const notFound = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        safeDelivery: [{ status: 404, body: {} }],
      });
      await expect(
        notFound.adapter.fetchSafeDeliveryScore(context, 'order-7'),
      ).resolves.toEqual({ unavailable: true, reason: 'NOT_FOUND' });

      const vazio = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        safeDelivery: [{ status: 200, body: { outraCoisa: 1 } }],
      });
      await expect(
        vazio.adapter.fetchSafeDeliveryScore(context, 'order-7'),
      ).resolves.toEqual({ unavailable: true, reason: 'NO_SCORE' });

      const forbidden = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        safeDelivery: [{ status: 403, body: {} }],
      });
      await expect(
        forbidden.adapter.fetchSafeDeliveryScore(context, 'order-7'),
      ).rejects.toMatchObject({ code: 'IFOOD_SHIPPING_FORBIDDEN' });
    });
  });

  /**
   * Onda 3 — assinatura do webhook.
   *
   * Vetor gerado AQUI, com um segredo de teste ('cs', o mesmo que o
   * resolvedor de segredos falso devolve). Nenhum segredo real entra em
   * spec, sonda ou log.
   */
  describe('Onda 3 — verifyWebhookSignature', () => {
    const RAW = '{"id":"evt-1",  "code":"PLC"}';
    const sign = (body: string, secret = 'cs') =>
      createHmac('sha256', secret).update(Buffer.from(body, 'utf8')).digest();

    it('aceita a assinatura correta em hex e em base64', async () => {
      const { adapter } = buildAdapter({});
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: RAW,
          signature: sign(RAW).toString('hex'),
        }),
      ).resolves.toBe(true);
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: RAW,
          signature: sign(RAW).toString('base64'),
        }),
      ).resolves.toBe(true);
    });

    it('hex ignora a caixa (nao carrega informacao); base64 NAO', async () => {
      const { adapter } = buildAdapter({});
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: RAW,
          signature: sign(RAW).toString('hex').toUpperCase(),
        }),
      ).resolves.toBe(true);
      // Aceitar base64 fora de caixa jogaria entropia fora de graca.
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: RAW,
          signature: sign(RAW).toString('base64').toLowerCase(),
        }),
      ).resolves.toBe(false);
    });

    it('le o header sem depender da caixa', async () => {
      const { adapter } = buildAdapter({});
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: Buffer.from(RAW, 'utf8'),
          headers: { 'X-IFood-Signature': sign(RAW).toString('hex') },
        }),
      ).resolves.toBe(true);
    });

    it('assinatura ausente e FALSE — nunca "sem assinatura entao aceita"', async () => {
      const { adapter } = buildAdapter({});
      await expect(
        adapter.verifyWebhookSignature(context, { rawBody: RAW }),
      ).resolves.toBe(false);
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: RAW,
          signature: '   ',
        }),
      ).resolves.toBe(false);
    });

    it('assinatura de outro segredo ou de outro corpo e recusada', async () => {
      const { adapter } = buildAdapter({});
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: RAW,
          signature: sign(RAW, 'outro-segredo').toString('hex'),
        }),
      ).resolves.toBe(false);
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: RAW,
          signature: sign(`${RAW} `).toString('hex'),
        }),
      ).resolves.toBe(false);
    });

    it('o corpo tem que ser o CRU: reserializar o JSON quebra a assinatura', async () => {
      const { adapter } = buildAdapter({});
      const signature = sign(RAW).toString('hex');
      // `JSON.stringify(JSON.parse(RAW))` perde os espacos originais — e por
      // isso que o webhook precisa do corpo byte a byte, nao do objeto.
      await expect(
        adapter.verifyWebhookSignature(context, {
          rawBody: JSON.stringify(JSON.parse(RAW)),
          signature,
        }),
      ).resolves.toBe(false);
    });

    it('lixo no lugar da assinatura nao derruba a verificacao', async () => {
      const { adapter } = buildAdapter({});
      for (const junk of ['x', 'nao-e-hex', 'a'.repeat(500)]) {
        await expect(
          adapter.verifyWebhookSignature(context, {
            rawBody: RAW,
            signature: junk,
          }),
        ).resolves.toBe(false);
      }
    });
  });

  /**
   * Onda 3 — parser do webhook.
   *
   * Sem `handleWebhook`, `IntegrationSyncService.receiveWebhook` recusava a
   * conexao inteira ANTES de gravar o recibo: a rota respondia 202, o parceiro
   * marcava a entrega como bem sucedida e nunca reenviava. 100% dos eventos
   * perdidos, com uma linha de log generica como unico sintoma.
   */
  describe('Onda 3 — handleWebhook', () => {
    it('existe: sem ele a rota do parceiro descarta TODO evento', () => {
      const { adapter } = buildAdapter({});
      expect(typeof adapter.handleWebhook).toBe('function');
    });

    it('evento de pedido vira registro canonico buscando o detalhe autenticado', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/order/v1.0/orders/order-9': [
          {
            status: 200,
            body: {
              id: 'order-9',
              displayId: '#9',
              createdAt: '2026-08-01T10:00:00Z',
              total: { orderAmount: 30 },
              items: [{ name: 'Pizza', quantity: 1, unitPrice: 30 }],
            },
          },
        ],
      });

      const result = await adapter.handleWebhook(context, {
        providerEventId: 'evt-9',
        headers: {},
        // O corpo do webhook NAO carrega o pedido: materializar a partir do
        // que chegou pela rede aberta seria deixar o remetente escrever o
        // pedido. O detalhe vem do GET autenticado.
        body: { id: 'evt-9', code: 'CFM', orderId: 'order-9' },
      });

      expect(result.records).toHaveLength(1);
      expect(result.records[0]).toMatchObject({
        entityType: 'ORDER',
        externalId: 'order-9',
      });
      expect(result.records[0].payload.status).toBe('CONFIRMED');
      expect(calls.some((call) => call.url.includes('/orders/order-9'))).toBe(
        true,
      );
    });

    it('404 no detalhe de um evento de pedido e erro RETRYABLE, nunca PROCESSED vazio (W7)', async () => {
      // Antes devolvia `records: []` e o recibo fechava PROCESSED em
      // silencio: um PLC confirmado ao parceiro cujo pedido o PDV nunca viu.
      // O processador de recibos reagenda (1 s, 2 s, 4 s) e, persistindo,
      // deixa o recibo FAILED com este codigo para o polling resolver.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        '/order/v1.0/orders/order-404': [{ status: 404, body: {} }],
      });

      await expect(
        adapter.handleWebhook(context, {
          providerEventId: 'evt-404',
          headers: {},
          body: { id: 'evt-404', code: 'PLC', orderId: 'order-404' },
        }),
      ).rejects.toMatchObject({
        code: ORDER_DETAIL_UNAVAILABLE_CODE,
        retryable: true,
      });
    });

    it('evento que NAO e estado de pedido nao vira registro — mas VIAJA em channelEvents', async () => {
      // KEEPALIVE/DELIVERY/HANDSHAKE nao viram registro canonico (nada e
      // chutado). Mas eles NAO podem sumir: o controller responde 202, o iFood
      // trata 202 como confirmacao definitiva e nunca reentrega. Sem
      // channelEvents, um HANDSHAKE_DISPUTE com 20 minutos de prazo, um
      // ASSIGN_DRIVER e um REQUEST_DRIVER_SUCCESS eram descartados em silencio
      // assim que a frente do webhook era ligada.
      const { adapter } = buildAdapter({});
      for (const body of [
        { id: 'evt-1', code: 'KEEPALIVE' },
        { id: 'evt-2', fullCode: 'ASSIGN_DRIVER', orderId: 'order-1' },
        { id: 'evt-3', code: 'PLC' },
        'nao e objeto',
      ]) {
        const result = await adapter.handleWebhook(context, {
          providerEventId: 'evt',
          headers: {},
          body,
        });
        expect(result.records).toEqual([]);
        expect(Array.isArray(result.channelEvents)).toBe(true);
        expect(result.channelEvents).toHaveLength(1);
      }

      // O evento de DISPUTA chega com o metadata INTEGRAL — e dele que sai o
      // prazo. Filtrar campos aqui deixaria a disputa sem `expiresAt`, e
      // disputa sem prazo expira com penalidade.
      const dispute = await adapter.handleWebhook(context, {
        providerEventId: 'evt-d',
        headers: {},
        body: {
          id: 'evt-d',
          fullCode: 'HANDSHAKE_DISPUTE',
          orderId: 'order-4711',
          createdAt: '2026-08-01T19:00:00Z',
          metadata: {
            disputeId: 'd-9f3a',
            expiresAt: '2026-08-01T19:20:00Z',
          },
        },
      });
      expect(dispute.records).toEqual([]);
      expect(dispute.channelEvents).toEqual([
        expect.objectContaining({
          fullCode: 'HANDSHAKE_DISPUTE',
          orderId: 'order-4711',
          createdAt: '2026-08-01T19:00:00Z',
          metadata: expect.objectContaining({
            disputeId: 'd-9f3a',
            expiresAt: '2026-08-01T19:20:00Z',
          }),
        }),
      ]);
    });
  });

  describe('Onda 3 — comandos no diario', () => {
    it('declara ANSWER_REVIEW, REQUEST_DRIVER e CANCEL_DRIVER_REQUEST', () => {
      const commands = adapterCommands();
      expect(commands).toContain('ANSWER_REVIEW');
      expect(commands).toContain('REQUEST_DRIVER');
      expect(commands).toContain('CANCEL_DRIVER_REQUEST');
    });

    it('ANSWER_REVIEW vira SUCCESS e recusa local vira PERMANENT', async () => {
      const ok = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        answers: [{ status: 201, body: {} }],
      });
      await expect(
        ok.adapter.sendCommand(context, {
          type: commandType('ANSWER_REVIEW'),
          externalId: 'rev-1',
          idempotencyKey: 'idem-1',
          payload: { text: 'Obrigado pelo retorno!' },
        }),
      ).resolves.toEqual({ kind: 'SUCCESS', providerRef: 'idem-1' });

      const curto = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      const outcome = await curto.adapter.sendCommand(context, {
        type: commandType('ANSWER_REVIEW'),
        externalId: 'rev-1',
        idempotencyKey: 'idem-2',
        payload: { text: 'oi' },
      });
      // PERMANENT: repetir daria a mesma recusa.
      expect(outcome.kind).toBe('PERMANENT');
    });

    it('REQUEST_DRIVER 202 vira SUCCESS; 5xx vira TRANSIENT', async () => {
      const aceito = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        requestDriver: [{ status: 202, body: {} }],
      });
      await expect(
        aceito.adapter.sendCommand(context, {
          type: commandType('REQUEST_DRIVER'),
          externalId: 'order-7',
          idempotencyKey: 'idem-3',
          payload: { quoteId: 'quote-1' },
        }),
      ).resolves.toMatchObject({ kind: 'SUCCESS' });

      const fora = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        requestDriver: [{ status: 503, body: {} }],
      });
      await expect(
        fora.adapter.sendCommand(context, {
          type: commandType('REQUEST_DRIVER'),
          externalId: 'order-7',
          idempotencyKey: 'idem-4',
          payload: { quoteId: 'quote-1' },
        }),
      ).resolves.toMatchObject({ kind: 'TRANSIENT' });
    });

    it('CANCEL_DRIVER_REQUEST sem o que cancelar vira PERMANENT com motivo', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        cancelRequestDriver: [
          {
            status: 400,
            body: {
              code: 'OrderStatusInvalid',
              message: 'Order status invalid',
            },
          },
        ],
      });
      const outcome = await adapter.sendCommand(context, {
        type: commandType('CANCEL_DRIVER_REQUEST'),
        externalId: 'order-7',
        idempotencyKey: 'idem-5',
        payload: {},
      });
      expect(outcome).toMatchObject({ kind: 'PERMANENT' });
      expect((outcome as { error: string }).error).toContain(
        'Order status invalid',
      );
    });

    it('erro de rede num comando novo vira UNKNOWN, nunca TRANSIENT', async () => {
      const { adapter } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      // Sem stub para /answers o transporte rejeita: a requisicao PODE ter
      // chegado, entao o efeito e desconhecido.
      const outcome = await adapter.sendCommand(context, {
        type: commandType('ANSWER_REVIEW'),
        externalId: 'rev-1',
        idempotencyKey: 'idem-6',
        payload: { text: 'Obrigado pelo retorno!' },
      });
      expect(outcome.kind).toBe('UNKNOWN');
    });
  });
});

/**
 * REGISTRO DE PEDIDO EXTERNO (Sob Demanda) — a entrega que nasceu AQUI.
 *
 * Estes testes existem porque a feature NAO pode ser provada de ponta a ponta
 * contra o parceiro: completar o corpo criaria um pedido REAL e mobilizaria um
 * entregador REAL na loja de teste. A sonda de 2026-07-31 parou na validacao,
 * com um unico campo obrigatorio ausente, e cada campo do builder saiu de uma
 * reclamacao literal do iFood (indice em `IFOOD_EXTERNAL_ORDER_EVIDENCE`).
 *
 * Ultima medicao real: o corpo deste builder, com `customer.name` REMOVIDO
 * antes do envio, respondeu `400 {"details":["Name is a required field"]}` —
 * uma unica reclamacao. Tudo o mais que o builder monta ja passou pela
 * validacao do parceiro.
 */
describe('Onda 3 — registro de pedido externo (Sob Demanda)', () => {
  const entrada = () => ({
    reference: {
      deliveryOrderId: '3f8b1a2c-4d5e-4f60-8a71-9b0c1d2e3f40',
      code: '#D-1042',
    },
    quoteId: '509f040e-aa97-44ea-bf9a-ad9c9d030f2b',
    customer: {
      name: 'Cliente da casa',
      phone: { countryCode: '55', areaCode: '11', number: '999999999' },
    },
    delivery: {
      address: {
        street: 'Avenida Paulista',
        number: '1000',
        complement: 'Apto 12',
        district: 'Bela Vista',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310-100',
        country: 'BR',
        formatted: 'Avenida Paulista, 1000 - Bela Vista, Sao Paulo - SP',
        latitude: -23.56145,
        longitude: -46.65617,
      },
    },
    items: [
      {
        name: 'Pizza grande',
        quantity: 2,
        unitPriceCents: 4990,
        totalCents: 9980,
      },
    ],
    merchantFeeCents: 750,
    totalCents: 10730,
  });

  const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  describe('builder PURO', () => {
    it('monta exatamente os campos que o parceiro cobrou, com o nesting dele', () => {
      const body = buildShippingExternalOrderPayload(entrada()) as Record<
        string,
        any
      >;
      // `Delivery is a required field` -> `MerchantFee` + `DeliveryAddress`.
      expect(body.delivery.merchantFee).toBe(7.5);
      expect(body.delivery.quoteId).toBe(
        '509f040e-aa97-44ea-bf9a-ad9c9d030f2b',
      );
      // `Coordinates`/`PostalCode`/`StreetNumber`/`StreetName`/`Neighborhood`/
      // `City`/`State`/`Country` — os oito nomes vieram do 400.
      expect(body.delivery.deliveryAddress).toMatchObject({
        coordinates: { latitude: -23.56145, longitude: -46.65617 },
        postalCode: '01310100',
        streetName: 'Avenida Paulista',
        streetNumber: '1000',
        neighborhood: 'Bela Vista',
        complement: 'Apto 12',
        city: 'Sao Paulo',
        state: 'SP',
        country: 'BR',
      });
      // `Customer` -> `Name` + `CountryCode`/`AreaCode`/`Number`.
      expect(body.customer).toEqual({
        name: 'Cliente da casa',
        phone: { countryCode: '55', areaCode: '11', number: '999999999' },
      });
      // `Items` -> `ID`/`Name`/`Quantity` (+ precos, provados por
      // "Field UnitPrice must be 0 or greater.").
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({
        name: 'Pizza grande',
        quantity: 2,
        unitPrice: 49.9,
        totalPrice: 99.8,
      });
      expect(body.items[0].id).toMatch(UUID);
    });

    it('dinheiro sai em unidade monetaria, nunca em centavo inteiro', () => {
      // `merchantFee: 1.5` desserializou no parceiro e `quantity: 1.5` NAO:
      // dinheiro e float la. Mandar 750 (centavos) num campo float seria
      // cobrar R$ 750,00 de frete.
      const body = buildShippingExternalOrderPayload({
        ...entrada(),
        merchantFeeCents: 750,
        items: [
          { name: 'Item', quantity: 3, unitPriceCents: 333, totalCents: 999 },
        ],
      }) as Record<string, any>;
      expect(body.delivery.merchantFee).toBe(7.5);
      expect(body.items[0].unitPrice).toBe(3.33);
      expect(body.items[0].totalPrice).toBe(9.99);
      // Sem dizima: um corpo com 9.990000000000002 e recusado ou arredondado
      // pelo parceiro sem ninguem ver.
      expect(String(body.items[0].totalPrice)).toBe('9.99');
    });

    it('frete zero e frete GRATIS, e continua no corpo', () => {
      // `Field MerchantFee must be 0 or greater.`: 0 e legitimo. O que nao
      // pode e ausencia virar 0.
      const body = buildShippingExternalOrderPayload({
        ...entrada(),
        merchantFeeCents: 0,
      }) as Record<string, any>;
      expect(body.delivery.merchantFee).toBe(0);
    });

    it('total da linha ausente vira unitario x quantidade', () => {
      const body = buildShippingExternalOrderPayload({
        ...entrada(),
        items: [
          {
            name: 'Item',
            quantity: 4,
            unitPriceCents: 250,
            totalCents: undefined as unknown as number,
          },
        ],
      }) as Record<string, any>;
      expect(body.items[0].totalPrice).toBe(10);
    });

    it('telefone com mascara vira digitos separados (o parceiro recusa mascara)', () => {
      // `Number must be a valid numeric value` foi a resposta a
      // "(11) 99999-9999"; "11999999999" passou.
      const body = buildShippingExternalOrderPayload({
        ...entrada(),
        customer: {
          name: 'Cliente da casa',
          phone: {
            countryCode: '+55',
            areaCode: '(11)',
            number: '99999-9999',
          },
        },
      }) as Record<string, any>;
      expect(body.customer.phone).toEqual({
        countryCode: '55',
        areaCode: '11',
        number: '999999999',
      });
    });

    it('telefone corrido e repartido em AreaCode + Number, com DDI 55', () => {
      const body = buildShippingExternalOrderPayload({
        ...entrada(),
        customer: {
          name: 'Cliente da casa',
          phone: { countryCode: '', areaCode: '', number: '5511987654321' },
        },
      }) as Record<string, any>;
      expect(body.customer.phone).toEqual({
        countryCode: '55',
        areaCode: '11',
        number: '987654321',
      });
    });

    it('fixo com DDD 55 nao perde o proprio DDD para o DDI', () => {
      const body = buildShippingExternalOrderPayload({
        ...entrada(),
        customer: {
          name: 'Cliente da casa',
          phone: { countryCode: '', areaCode: '', number: '5532101234' },
        },
      }) as Record<string, any>;
      expect(body.customer.phone).toEqual({
        countryCode: '55',
        areaCode: '55',
        number: '32101234',
      });
    });

    it('id do item e UUID DETERMINISTICO — retentativa manda o corpo identico', () => {
      // `ID must be a valid UUID`. A entrega daqui guarda `[{name, qty}]`, sem
      // id: sortear um a cada tentativa faria a segunda parecer outro pedido.
      const primeiro = buildShippingExternalOrderPayload(entrada()) as Record<
        string,
        any
      >;
      const segundo = buildShippingExternalOrderPayload(entrada()) as Record<
        string,
        any
      >;
      expect(primeiro.items[0].id).toBe(segundo.items[0].id);
      expect(primeiro.items[0].id).toMatch(UUID);
      // Entrega diferente, id diferente.
      const outra = buildShippingExternalOrderPayload({
        ...entrada(),
        reference: {
          deliveryOrderId: '00000000-1111-4222-8333-444444444444',
          code: '#D-1043',
        },
      }) as Record<string, any>;
      expect(outra.items[0].id).not.toBe(primeiro.items[0].id);
    });

    it('id de produto real e usado no lugar do derivado', () => {
      const body = buildShippingExternalOrderPayload({
        ...entrada(),
        items: [
          {
            id: 'AA11BB22-CC33-4D44-8E55-FF6677889900',
            name: 'Item',
            quantity: 1,
            unitPriceCents: 100,
            totalCents: 100,
            externalCode: 'SKU-9',
          },
        ],
      }) as Record<string, any>;
      expect(body.items[0].id).toBe('aa11bb22-cc33-4d44-8e55-ff6677889900');
      expect(body.items[0].externalCode).toBe('SKU-9');
    });

    it('displayId cabe nos 4 caracteres que o parceiro aceita', () => {
      // `Field DisplayID max length is 4` — medido com o nosso "#D-1042"
      // inteiro. O fim e o que distingue uma entrega da outra.
      const body = buildShippingExternalOrderPayload(entrada()) as Record<
        string,
        any
      >;
      expect(body.displayId).toBe('1042');
      const semCodigo = buildShippingExternalOrderPayload({
        ...entrada(),
        reference: {
          deliveryOrderId: entrada().reference.deliveryOrderId,
          code: '',
        },
      }) as Record<string, any>;
      expect('displayId' in semCodigo).toBe(false);
    });

    it('complemento vazio nao vira chave vazia no corpo', () => {
      const body = buildShippingExternalOrderPayload({
        ...entrada(),
        delivery: {
          address: { ...entrada().delivery.address, complement: null },
        },
      }) as Record<string, any>;
      expect('complement' in body.delivery.deliveryAddress).toBe(false);
    });

    it('a linha livre e o total do pedido NAO entram no corpo', () => {
      // `formattedAddress`, `total`, `delivery.orderAmount` e
      // `delivery.deliveryFee` foram testados na sonda e IGNORADOS pelo
      // parceiro. Mandar chave que ele nao le e inventar contrato.
      const body = buildShippingExternalOrderPayload(entrada()) as Record<
        string,
        any
      >;
      expect(JSON.stringify(body)).not.toContain('formatted');
      expect('total' in body).toBe(false);
      expect('orderAmount' in body.delivery).toBe(false);
    });
  });

  describe('recusa LOCAL, antes da rede', () => {
    const esperaIncompleto = (input: unknown, campo: string) => {
      try {
        buildShippingExternalOrderPayload(
          input as Parameters<typeof buildShippingExternalOrderPayload>[0],
        );
      } catch (error) {
        expect(error).toMatchObject({
          code: 'SHIPPING_EXTERNAL_ORDER_INCOMPLETE',
          // `retryable: false` e o que o core le como "recusa provada": nada
          // foi mobilizado, entao a entrega pode voltar para o operador.
          retryable: false,
        });
        expect((error as Error).message).toContain(campo);
        return;
      }
      throw new Error(`esperava recusa local por ${campo}`);
    };

    it('bairro ausente para AQUI: o parceiro exige Neighborhood', () => {
      // `Neighborhood is a required field`. A entrega daqui permite bairro
      // nulo; inventar um mandaria o entregador para a rua certa do bairro
      // errado, e deixar em branco queimaria uma chamada para levar 400.
      esperaIncompleto(
        {
          ...entrada(),
          delivery: {
            address: { ...entrada().delivery.address, district: null },
          },
        },
        'delivery.address.district',
      );
    });

    it('coordenada 0,0 e ausencia de coordenada, nao um endereco no Atlantico', () => {
      // O parceiro ACEITA 0,0 (os pedidos de teste dele vem assim), entao quem
      // barra somos nos: 0,0 e o que sobra quando a entrega nasceu sem
      // geocodificacao.
      esperaIncompleto(
        {
          ...entrada(),
          delivery: {
            address: {
              ...entrada().delivery.address,
              latitude: 0,
              longitude: 0,
            },
          },
        },
        'delivery.address.coordinates',
      );
    });

    it('quoteId que nao e UUID para aqui', () => {
      // `QuoteID must be a valid UUID`.
      esperaIncompleto({ ...entrada(), quoteId: 'quote-1' }, 'quoteId');
    });

    it('quantidade zero, negativa ou fracionaria para aqui', () => {
      // `Quantity is a required field` (0) e `Field Quantity must be greater
      // than 0.` (-1); 1.5 nem desserializa do lado do parceiro.
      for (const quantity of [0, -1, 1.5]) {
        esperaIncompleto(
          {
            ...entrada(),
            items: [
              { name: 'Item', quantity, unitPriceCents: 100, totalCents: 100 },
            ],
          },
          'items[0].quantity',
        );
      }
    });

    it('preco ausente NAO vira 0, e taxa ausente NAO vira frete gratis', () => {
      esperaIncompleto(
        {
          ...entrada(),
          items: [
            {
              name: 'Item',
              quantity: 1,
              unitPriceCents: null,
              totalCents: null,
            },
          ],
        },
        'items[0].unitPriceCents',
      );
      esperaIncompleto(
        { ...entrada(), merchantFeeCents: null },
        'merchantFeeCents',
      );
      esperaIncompleto(
        { ...entrada(), merchantFeeCents: -1 },
        'merchantFeeCents',
      );
    });

    it('pedido sem item para aqui', () => {
      // `Field Items min length is 1.`
      esperaIncompleto({ ...entrada(), items: [] }, 'items');
    });

    it('a recusa CARREGA todos os campos que faltam de uma vez', () => {
      expect(() =>
        buildShippingExternalOrderPayload({
          ...entrada(),
          customer: {
            name: '   ',
            phone: { countryCode: '55', areaCode: '', number: '' },
          },
          delivery: {
            address: { ...entrada().delivery.address, street: '', city: '' },
          },
        }),
      ).toThrow(
        // Uma volta so: mandar o operador corrigir um campo por vez seria
        // quatro idas ao formulario.
        /customer\.name.*customer\.phone.*delivery\.address\.street.*delivery\.address\.city/,
      );
    });

    it('recusa local NAO toca no transporte — nenhum pedido pode nascer dai', () => {
      const { adapter, request } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      expect(() =>
        adapter.buildShippingExternalOrderPayload({
          ...entrada(),
          items: [],
        }),
      ).toThrow();
      expect(request).not.toHaveBeenCalled();
    });

    it('cada campo do corpo tem a reclamacao do parceiro registrada', () => {
      // A regra "campo sem reclamacao nao entra" escrita como teste: a tabela
      // e a unica fonte de verdade sobre QUEM pediu cada campo.
      for (const [campo, evidencia] of Object.entries(
        IFOOD_EXTERNAL_ORDER_EVIDENCE,
      )) {
        expect(`${campo}:${evidencia}`).toContain('400:');
      }
      expect(IFOOD_EXTERNAL_ORDER_EVIDENCE.itemId).toContain(
        'ID must be a valid UUID',
      );
      expect(IFOOD_EXTERNAL_ORDER_EVIDENCE.displayId).toContain(
        'Field DisplayID max length is 4',
      );
    });
  });

  describe('createShippingExternalOrder', () => {
    const ORDERS = '/merchants/merchant-1/orders';

    it('2xx devolve o id do pedido e o link de rastreio do cliente', async () => {
      const { adapter, calls } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [ORDERS]: [
          {
            status: 201,
            body: {
              id: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
              trackingUrl:
                'https://meupedido.ifood.com.br/c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
            },
          },
        ],
      });
      const payload = adapter.buildShippingExternalOrderPayload(entrada());
      await expect(
        adapter.createShippingExternalOrder(context, payload),
      ).resolves.toEqual({
        externalOrderId: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
        trackingUrl:
          'https://meupedido.ifood.com.br/c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f',
      });
      const enviado = calls.find((call) => call.url.includes(ORDERS))!;
      expect(enviado.method).toBe('POST');
      expect(enviado.url).toBe(
        'https://merchant-api.ifood.com.br/shipping/v1.0/merchants/merchant-1/orders',
      );
      // O corpo vai como o builder montou: a beira da rede nao normaliza nada.
      expect(JSON.parse(String(enviado.body))).toEqual(payload);
    });

    it('rastreio aninhado e lido, e rastreio ausente NAO e inventado', async () => {
      const aninhado = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [ORDERS]: [
          {
            status: 200,
            body: {
              orderId: 'ped-9',
              tracking: { url: 'https://meupedido.ifood.com.br/ped-9' },
            },
          },
        ],
      });
      await expect(
        aninhado.adapter.createShippingExternalOrder(context, { a: 1 }),
      ).resolves.toEqual({
        externalOrderId: 'ped-9',
        trackingUrl: 'https://meupedido.ifood.com.br/ped-9',
      });

      const semLink = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [ORDERS]: [{ status: 201, body: { id: 'ped-10' } }],
      });
      // Montar a URL a partir do id daria um link que talvez abra 404 na mao
      // do cliente. `null` deixa a tela dizer a verdade.
      await expect(
        semLink.adapter.createShippingExternalOrder(context, { a: 1 }),
      ).resolves.toEqual({ externalOrderId: 'ped-10', trackingUrl: null });
    });

    it('2xx sem identificador e tratado como resposta NAO confirmada', async () => {
      // O pedido pode existir do outro lado. `retryable: true` impede o core de
      // liberar uma segunda tentativa cega, que duplicaria o cliente na loja.
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [ORDERS]: [{ status: 201, body: { status: 'CREATED' } }],
      });
      await expect(
        adapter.createShippingExternalOrder(context, { a: 1 }),
      ).rejects.toMatchObject({
        code: 'IFOOD_EXTERNAL_ORDER_WITHOUT_ID',
        retryable: true,
      });
    });

    it('4xx explica QUAL campo o parceiro recusou', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [ORDERS]: [
          {
            status: 400,
            body: {
              code: 'BadRequest',
              message: 'Invalid fields.',
              details: ['Name is a required field'],
            },
          },
        ],
      });
      const erro = await adapter
        .createShippingExternalOrder(context, { a: 1 })
        .catch((e: unknown) => e);
      expect(erro).toMatchObject({
        code: 'IFOOD_EXTERNAL_ORDER_FAILED',
        // 4xx PROVA que nada foi criado: o core pode devolver a entrega para o
        // operador em vez de deixa-la presa esperando um entregador.
        retryable: false,
      });
      expect((erro as Error).message).toContain('Invalid fields.');
      expect((erro as Error).message).toContain('Name is a required field');
    });

    it('fora de area no registro e ESTADO, nao defeito', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [ORDERS]: [
          {
            status: 400,
            body: {
              code: 'ServiceAreaMismatch',
              message: 'Address outside service area',
            },
          },
        ],
      });
      await expect(
        adapter.createShippingExternalOrder(context, { a: 1 }),
      ).resolves.toMatchObject({ unavailable: true });
    });

    it('403 e o modulo Sob Demanda desligado nessa credencial', async () => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [ORDERS]: [{ status: 403, body: { message: 'Forbidden' } }],
      });
      await expect(
        adapter.createShippingExternalOrder(context, { a: 1 }),
      ).rejects.toMatchObject({ code: 'IFOOD_SHIPPING_FORBIDDEN' });
    });

    it('5xx e 429 NAO provam recusa: viram retryable', async () => {
      for (const status of [500, 429]) {
        const { adapter } = buildAdapter({
          '/oauth/token': [TOKEN_OK],
          [ORDERS]: [{ status, body: {} }],
        });
        await expect(
          adapter.createShippingExternalOrder(context, { a: 1 }),
        ).rejects.toMatchObject({
          code: 'IFOOD_EXTERNAL_ORDER_FAILED',
          retryable: true,
        });
      }
    });

    it('corpo nao montado nao chega na rede', async () => {
      const { adapter, request } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
      await expect(
        adapter.createShippingExternalOrder(
          context,
          null as unknown as Record<string, unknown>,
        ),
      ).rejects.toMatchObject({ code: 'SHIPPING_EXTERNAL_ORDER_INCOMPLETE' });
      expect(request).not.toHaveBeenCalled();
    });
  });
});

/*
 * =============================================================================
 * HOMOLOGACAO IFOOD — ONDA DE 29/08/2026
 * =============================================================================
 *
 * Cada bloco abaixo cita a regra do portal que o motivou. Todos foram escritos
 * PELA FALHA: rodados contra o adapter de 28/08 eles reprovam.
 */

describe('29/08 — margem de renovacao do token (Melhores Praticas: "apenas quando estiver prestes a expirar")', () => {
  it('a margem e fracao do TTL com piso de 5 min e teto de 10 min', () => {
    // 6 h: 10% = 36 min -> teto de 10 min.
    expect(ifoodTokenRefreshMarginMs(6 * 60 * 60_000)).toBe(10 * 60_000);
    // 1 h: 10% = 6 min, entre piso e teto -> 6 min.
    expect(ifoodTokenRefreshMarginMs(60 * 60_000)).toBe(6 * 60_000);
    // 20 min: 10% = 2 min -> piso de 5 min (metade do TTL sao 10 min, nao aperta).
    expect(ifoodTokenRefreshMarginMs(20 * 60_000)).toBe(5 * 60_000);
  });

  it('A ARMADILHA: a margem nunca passa de METADE do tempo de vida', () => {
    // O piso de 60 s de `requestAccessToken` (parceiro sem `expiresIn`). Com
    // margem fixa de 10 min o token NASCERIA VENCIDO e o adapter pediria um
    // token novo a cada requisicao — a infracao que o modulo Order proibe
    // literalmente ("renove apenas quando expirado, nao antecipadamente").
    expect(ifoodTokenRefreshMarginMs(60_000)).toBe(30_000);
    expect(ifoodTokenRefreshMarginMs(2 * 60_000)).toBe(60_000);
    for (const ttlMs of [1_000, 60_000, 120_000, 600_000, 3_600_000]) {
      expect(ifoodTokenRefreshMarginMs(ttlMs)).toBeLessThanOrEqual(ttlMs / 2);
    }
    // TTL absurdo nao vira margem negativa.
    expect(ifoodTokenRefreshMarginMs(0)).toBe(0);
    expect(ifoodTokenRefreshMarginMs(Number.NaN)).toBe(0);
  });

  it('token de 1 h e trocado 6 min antes de vencer (com 30 s de folga, so aos 59:30)', async () => {
    const { adapter, request } = buildAdapter({
      '/oauth/token': [
        { status: 200, body: { accessToken: 'tk', expiresIn: 3600 } },
      ],
      'events:polling': [{ status: 204 }],
    });
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-08-29T12:00:00.000Z'));
      await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
      // 55 min depois: faltam 5 min para vencer, menos que a margem de 6 min.
      jest.setSystemTime(new Date('2026-08-29T12:55:00.000Z'));
      await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
    } finally {
      jest.useRealTimers();
    }
    // Com a folga antiga de 30 s, o cache ainda estaria "no prazo" aqui e
    // haveria UMA autenticacao — o token chegaria ao parceiro nos ultimos
    // segundos de vida, e cada 401 conta na taxa de erro de 24 h.
    expect(
      request.mock.calls.filter(([input]) =>
        input.url.includes('/oauth/token'),
      ),
    ).toHaveLength(2);
  });
});

describe('29/08 — renovacao reativa no 401 cobre TODAS as familias', () => {
  it('o DETALHE DO PEDIDO (familia descoberta ate 28/08) renova e repete', async () => {
    const { adapter, request } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [
        {
          status: 200,
          body: [{ id: 'ev-1', code: 'PLC', orderId: 'order-401' }],
        },
      ],
      '/order/v1.0/orders/order-401': [
        { status: 401 },
        { status: 200, body: { id: 'order-401', displayId: '9', items: [] } },
      ],
    });
    const page = await adapter.pull(context, {
      stream: 'orders',
      cursor: null,
      limit: 10,
    });
    expect(page.records.map((record) => record.externalId)).toEqual([
      'order-401',
    ]);
    expect(
      request.mock.calls.filter(([input]) =>
        input.url.includes('/oauth/token'),
      ),
    ).toHaveLength(2);
    expect(
      request.mock.calls.filter(([input]) =>
        input.url.includes('/order/v1.0/orders/order-401'),
      ),
    ).toHaveLength(2);
  });

  it('a familia de AVALIACOES (descoberta ate 28/08) renova e repete', async () => {
    const { adapter, request } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      '/reviews': [
        { status: 401 },
        { status: 200, body: { reviews: [], total: 0, pageCount: 0 } },
      ],
    });
    const page = await adapter.fetchReviews(context, { page: 1, size: 10 });
    expect(page.items).toEqual([]);
    expect(
      request.mock.calls.filter(([input]) =>
        input.url.includes('/oauth/token'),
      ),
    ).toHaveLength(2);
  });

  it('401 no proprio POST de token NAO entra em laco (nao ha Bearer para trocar)', async () => {
    const { adapter, request } = buildAdapter({
      '/oauth/token': [{ status: 401 }],
      'events:polling': [{ status: 204 }],
    });
    await expect(
      adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 }),
    ).rejects.toMatchObject({ code: 'IFOOD_AUTH_FAILED' });
    expect(
      request.mock.calls.filter(([input]) =>
        input.url.includes('/oauth/token'),
      ),
    ).toHaveLength(1);
  });
});

/**
 * Constroi o adapter com um livro-caixa EXPLICITO, para o spec exercitar o
 * orcamento e a janela de 8 h sem Redis e sem relogio real.
 */
function buildAdapterWithLedger(
  responses: Record<string, StubResponse[]>,
  ledger = new InMemoryIfoodOrderReadStore(),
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
  const secrets: IntegrationSecretResolver = {
    resolve: jest
      .fn()
      .mockResolvedValue('{"clientId":"cid","clientSecret":"cs"}'),
  };
  const adapter = new IfoodAdapter(
    secrets,
    { request },
    undefined,
    undefined,
    ledger,
  );
  return { adapter, calls, request, ledger };
}

const ORDER_BODY = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  displayId: '77',
  createdAt: '2026-08-29T12:00:00.000Z',
  items: [],
  total: { orderAmount: 10 },
  ...extra,
});

describe('29/08 - o corte de 8 horas (Melhores Praticas: "a API nao e um backup de dados")', () => {
  it('a referencia e a ENTREGA, e o agendado nao e cortado pela data de criacao', () => {
    // Agendado: a janela do parceiro vence a criacao. Um pedido criado hoje
    // para entregar daqui a cinco dias NAO pode ser cortado por createdAt.
    expect(
      resolveOrderDeliveryInstant(
        {
          createdAt: '2026-08-29T12:00:00.000Z',
          schedule: {
            deliveryDateTimeStart: '2026-09-03T19:00:00.000Z',
            deliveryDateTimeEnd: '2026-09-03T20:00:00.000Z',
          },
        },
        null,
      ),
    ).toBe(Date.parse('2026-09-03T20:00:00.000Z'));
    // Imediato com horario explicito.
    expect(
      resolveOrderDeliveryInstant(
        { delivery: { deliveryDateTime: '2026-08-29T13:00:00.000Z' } },
        null,
      ),
    ).toBe(Date.parse('2026-08-29T13:00:00.000Z'));
    // Imediato SEM horario: estimativa conservadora sobre a criacao.
    expect(
      resolveOrderDeliveryInstant(
        { createdAt: '2026-08-29T12:00:00.000Z' },
        null,
      ),
    ).toBe(
      Date.parse('2026-08-29T12:00:00.000Z') +
        IFOOD_IMMEDIATE_DELIVERY_ASSUMED_MS,
    );
    // Corpo mutilado, mas com o evento: o evento serve de referencia.
    expect(resolveOrderDeliveryInstant({}, 1_000)).toBe(
      1_000 + IFOOD_IMMEDIATE_DELIVERY_ASSUMED_MS,
    );
    // Sem nada: NAO SEI - e "nao sei" nunca vira "agora".
    expect(resolveOrderDeliveryInstant({}, null)).toBeNull();
  });

  it('a janela so fecha quando o pedido esta velho DOS DOIS LADOS', () => {
    const now = Date.parse('2026-08-29T20:00:00.000Z');
    const velho = now - IFOOD_ORDER_STALE_AFTER_DELIVERY_MS - 60_000;
    // Entrega velha E conhecido aqui ha mais de 8 h: fechado.
    expect(
      isOutsidePartnerOrderWindow(
        { deliveryAtMs: velho, firstSeenAtMs: velho },
        now,
      ),
    ).toBe(true);
    // Entrega velha, mas o parceiro acabou de nos ANUNCIAR o pedido: aberto.
    // Fechar aqui produziria o cancelamento 901 ("pedido nao chegou ao PDV").
    expect(
      isOutsidePartnerOrderWindow(
        { deliveryAtMs: velho, firstSeenAtMs: now - 1_000 },
        now,
      ),
    ).toBe(false);
    // Primeira leitura: a idade nao e conhecivel antes dela.
    expect(
      isOutsidePartnerOrderWindow(
        { deliveryAtMs: velho, firstSeenAtMs: 0 },
        now,
      ),
    ).toBe(false);
    // Entrega desconhecida: nao bloqueia.
    expect(
      isOutsidePartnerOrderWindow(
        { deliveryAtMs: null, firstSeenAtMs: 1 },
        now,
      ),
    ).toBe(false);
    // Dentro da janela: aberto.
    expect(
      isOutsidePartnerOrderWindow(
        { deliveryAtMs: now - 60_000, firstSeenAtMs: velho },
        now,
      ),
    ).toBe(false);
  });

  it('CONSULTA: pedido fora da janela nao chega a virar requisicao', async () => {
    const ledger = new InMemoryIfoodOrderReadStore();
    const velho = Date.now() - IFOOD_ORDER_STALE_AFTER_DELIVERY_MS - 3_600_000;
    await ledger.spend('conn-1', 'order-velho', velho);
    await ledger.noteDeliveryAt('conn-1', 'order-velho', velho);
    const { adapter, calls } = buildAdapterWithLedger(
      {
        '/oauth/token': [TOKEN_OK],
        '/order/v1.0/orders/order-velho': [
          { status: 200, body: ORDER_BODY('order-velho') },
        ],
      },
      ledger,
    );
    await expect(
      adapter.handleWebhook(context, {
        providerEventId: 'ev-velho',
        headers: {},
        body: { id: 'ev-velho', code: 'PLC', orderId: 'order-velho' },
      }),
    ).rejects.toMatchObject({
      code: IFOOD_ORDER_WINDOW_EXPIRED_CODE,
      // PERMANENTE: reagendar o recibo bateria na mesma recusa gastando o
      // que a guarda existe para poupar.
      retryable: false,
    });
    expect(
      calls.filter((call) => call.url.includes('/order/v1.0/orders/')),
    ).toHaveLength(0);
  });

  it('ATUALIZACAO: comando de pedido fora da janela e recusado antes da rede', async () => {
    const ledger = new InMemoryIfoodOrderReadStore();
    const velho = Date.now() - IFOOD_ORDER_STALE_AFTER_DELIVERY_MS - 3_600_000;
    await ledger.spend('conn-1', 'order-velho', velho);
    await ledger.noteDeliveryAt('conn-1', 'order-velho', velho);
    const { adapter, calls } = buildAdapterWithLedger(
      {
        '/oauth/token': [TOKEN_OK],
        '/dispatch': [{ status: 202 }],
      },
      ledger,
    );
    const outcome = await adapter.sendCommand(context, {
      type: commandType('DISPATCH_ORDER'),
      externalId: 'order-velho',
      idempotencyKey: 'k-velho',
    });
    expect(outcome).toMatchObject({ kind: 'PERMANENT' });
    expect((outcome as { error: string }).error).toContain(
      IFOOD_ORDER_WINDOW_EXPIRED_CODE,
    );
    expect(calls.filter((call) => call.url.includes('/dispatch'))).toHaveLength(
      0,
    );
  });

  it('ATUALIZACAO: pedido DENTRO da janela segue normalmente', async () => {
    const ledger = new InMemoryIfoodOrderReadStore();
    await ledger.spend('conn-1', 'order-novo', Date.now());
    await ledger.noteDeliveryAt('conn-1', 'order-novo', Date.now());
    const { adapter, calls } = buildAdapterWithLedger(
      { '/oauth/token': [TOKEN_OK], '/dispatch': [{ status: 202 }] },
      ledger,
    );
    const outcome = await adapter.sendCommand(context, {
      type: commandType('DISPATCH_ORDER'),
      externalId: 'order-novo',
      idempotencyKey: 'k-novo',
    });
    expect(outcome.kind).toBe('SUCCESS');
    expect(calls.filter((call) => call.url.includes('/dispatch'))).toHaveLength(
      1,
    );
    // Contrato da doc (Endpoints > Despachar pedido): POST com
    // `{"deliveredBy": "MERCHANT"}`. Corpo vazio passava no sandbox e
    // zerava o cenario de despacho do wizard.
    const dispatch = calls.find((call) => call.url.includes('/dispatch'));
    expect(dispatch?.method).toBe('POST');
    expect(dispatch?.url).toContain('/order/v1.0/orders/order-novo/dispatch');
    expect(JSON.parse(dispatch?.body ?? 'null')).toEqual({
      deliveredBy: 'MERCHANT',
    });
  });

  it('o ack de evento NAO e um comando de pedido e nunca cai no corte', async () => {
    const ledger = new InMemoryIfoodOrderReadStore();
    const velho = Date.now() - IFOOD_ORDER_STALE_AFTER_DELIVERY_MS - 3_600_000;
    await ledger.spend('conn-1', 'order-velho', velho);
    await ledger.noteDeliveryAt('conn-1', 'order-velho', velho);
    const { adapter, calls } = buildAdapterWithLedger(
      { '/oauth/token': [TOKEN_OK], '/acknowledgment': [{ status: 202 }] },
      ledger,
    );
    const outcome = await adapter.sendCommand(context, {
      type: commandType('ACKNOWLEDGE_EVENTS'),
      externalId: 'order-velho',
      idempotencyKey: 'k-ack',
      payload: { eventIds: ['ev-1'] },
    });
    expect(outcome.kind).toBe('SUCCESS');
    expect(
      calls.filter((call) => call.url.includes('/acknowledgment')),
    ).toHaveLength(1);
  });
});

describe('29/08 - orcamento de leituras COMPARTILHADO entre polling e webhook', () => {
  it('o webhook DEBITA do mesmo contador do polling, e o teto de 10 vale para a soma', async () => {
    const ledger = new InMemoryIfoodOrderReadStore();
    const { adapter, calls } = buildAdapterWithLedger(
      {
        '/oauth/token': [TOKEN_OK],
        '/order/v1.0/orders/order-x': [
          { status: 200, body: ORDER_BODY('order-x') },
        ],
      },
      ledger,
    );
    const deliver = () =>
      adapter.handleWebhook(context, {
        providerEventId: 'ev-x',
        headers: {},
        // PLC e o unico codigo que ainda exige o corpo (ver a economia A-05
        // abaixo): e por isso o que gasta orcamento.
        body: { id: 'ev-x', code: 'PLC', orderId: 'order-x' },
      });

    for (
      let attempt = 0;
      attempt < IFOOD_ORDER_DETAIL_READ_BUDGET;
      attempt += 1
    ) {
      const result = await deliver();
      expect(result.records).toHaveLength(1);
    }
    expect(
      calls.filter((call) => call.url.includes('/order/v1.0/orders/order-x')),
    ).toHaveLength(IFOOD_ORDER_DETAIL_READ_BUDGET);

    // A 11a leitura e a infracao ("consultar mais de 10 vezes o mesmo
    // pedido"). Ate 28/08 ela acontecia: o webhook nao debitava nada.
    await expect(deliver()).rejects.toMatchObject({
      code: IFOOD_ORDER_READ_BUDGET_CODE,
      retryable: false,
    });
    expect(
      calls.filter((call) => call.url.includes('/order/v1.0/orders/order-x')),
    ).toHaveLength(IFOOD_ORDER_DETAIL_READ_BUDGET);
  });

  it('o polling e o webhook somam no MESMO pedido', async () => {
    const ledger = new InMemoryIfoodOrderReadStore();
    const { adapter } = buildAdapterWithLedger(
      {
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [{ id: 'ev-1', code: 'PLC', orderId: 'order-y' }],
          },
        ],
        '/order/v1.0/orders/order-y': [
          { status: 200, body: ORDER_BODY('order-y') },
        ],
      },
      ledger,
    );
    await adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 });
    expect((await ledger.get('conn-1', 'order-y')).reads).toBe(1);
    await adapter.handleWebhook(context, {
      providerEventId: 'ev-2',
      headers: {},
      body: { id: 'ev-2', code: 'PLC', orderId: 'order-y' },
    });
    // 2, e nao "1 no polling e 1 num contador separado do webhook".
    expect((await ledger.get('conn-1', 'order-y')).reads).toBe(2);
  });

  it('o orcamento SOBREVIVE ao processo: outra instancia do adapter ve o mesmo saldo', async () => {
    // O `Map` por processo de ate 28/08 era zerado por restart e por replica -
    // e o contador do iFood, que e por pedido, nao reabria junto.
    const ledger = new InMemoryIfoodOrderReadStore();
    const primeiro = buildAdapterWithLedger(
      {
        '/oauth/token': [TOKEN_OK],
        '/order/v1.0/orders/order-z': [
          { status: 200, body: ORDER_BODY('order-z') },
        ],
      },
      ledger,
    );
    for (
      let attempt = 0;
      attempt < IFOOD_ORDER_DETAIL_READ_BUDGET;
      attempt += 1
    ) {
      await primeiro.adapter.handleWebhook(context, {
        providerEventId: `ev-z-${attempt}`,
        headers: {},
        body: { id: `ev-z-${attempt}`, code: 'PLC', orderId: 'order-z' },
      });
    }
    // "Reinicio": adapter novo, MESMO livro-caixa.
    const segundo = buildAdapterWithLedger(
      {
        '/oauth/token': [TOKEN_OK],
        '/order/v1.0/orders/order-z': [
          { status: 200, body: ORDER_BODY('order-z') },
        ],
      },
      ledger,
    );
    await expect(
      segundo.adapter.handleWebhook(context, {
        providerEventId: 'ev-z-restart',
        headers: {},
        body: { id: 'ev-z-restart', code: 'PLC', orderId: 'order-z' },
      }),
    ).rejects.toMatchObject({ code: IFOOD_ORDER_READ_BUDGET_CODE });
    expect(
      segundo.calls.filter((call) => call.url.includes('/order/v1.0/orders/')),
    ).toHaveLength(0);
  });

  it('leitura bem-sucedida zera o BACKOFF do 404, nunca o orcamento', async () => {
    const ledger = new InMemoryIfoodOrderReadStore();
    await ledger.spend('conn-1', 'order-w', Date.now());
    await ledger.noteMiss('conn-1', 'order-w', {
      attempts: 2,
      nextAttemptAtMs: Date.now() + 60_000,
      firstSeenAtMs: Date.now(),
    });
    await ledger.clearMiss('conn-1', 'order-w');
    const state = await ledger.get('conn-1', 'order-w');
    expect(state.attempts).toBe(0);
    expect(state.nextAttemptAtMs).toBe(0);
    // O parceiro nao reabre o orcamento dele quando o detalhe responde.
    expect(state.reads).toBe(1);
  });
});

describe('29/08 - webhook e polling ligados juntos: a economia A-05 chega ao webhook', () => {
  it('evento de STATUS de pedido ja lido NAO rele o detalhe (o evento segue viajando)', async () => {
    const ledger = new InMemoryIfoodOrderReadStore();
    const { adapter, calls } = buildAdapterWithLedger(
      {
        '/oauth/token': [TOKEN_OK],
        'events:polling': [
          {
            status: 200,
            body: [{ id: 'ev-1', code: 'PLC', orderId: 'order-k' }],
          },
        ],
        '/order/v1.0/orders/order-k': [
          { status: 200, body: ORDER_BODY('order-k') },
        ],
      },
      ledger,
    );
    await adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 });
    expect(
      calls.filter((call) => call.url.includes('/order/v1.0/orders/order-k')),
    ).toHaveLength(1);

    const result = await adapter.handleWebhook(context, {
      providerEventId: 'ev-cfm',
      headers: {},
      body: { id: 'ev-cfm', code: 'CFM', orderId: 'order-k' },
    });
    // NENHUMA leitura nova: "os detalhes sao imutaveis, consulte uma vez so".
    expect(
      calls.filter((call) => call.url.includes('/order/v1.0/orders/order-k')),
    ).toHaveLength(1);
    expect(result.records).toEqual([]);
    // O evento SEGUE: e dele que `applyChannelOrderStatusEvents` tira o status.
    expect(result.channelEvents).toEqual([
      expect.objectContaining({ code: 'CFM', orderId: 'order-k' }),
    ]);
  });

  it('PLC continua relendo: pedido novo precisa do corpo', async () => {
    const ledger = new InMemoryIfoodOrderReadStore();
    await ledger.spend('conn-1', 'order-p', Date.now());
    const { adapter, calls } = buildAdapterWithLedger(
      {
        '/oauth/token': [TOKEN_OK],
        '/order/v1.0/orders/order-p': [
          { status: 200, body: ORDER_BODY('order-p') },
        ],
      },
      ledger,
    );
    const result = await adapter.handleWebhook(context, {
      providerEventId: 'ev-plc',
      headers: {},
      body: { id: 'ev-plc', code: 'PLC', orderId: 'order-p' },
    });
    expect(result.records).toHaveLength(1);
    expect(
      calls.filter((call) => call.url.includes('/order/v1.0/orders/order-p')),
    ).toHaveLength(1);
  });
});

describe('29/08 - duracao de chamada instrumentada (criterio Shipping: endpoint lento)', () => {
  it('sem amostra, o retrato diz "ninguem chamou" e nao "esta rapido"', () => {
    const { adapter } = buildAdapter({ '/oauth/token': [TOKEN_OK] });
    expect(adapter.latencyReport('conn-1')).toMatchObject({
      calls: 0,
      slowCalls: 0,
      timeouts: 0,
      maxDurationMs: 0,
      thresholdMs: IFOOD_SLOW_CALL_THRESHOLD_MS,
      // O limiar de ">30s" do criterio e INOBSERVAVEL: o transporte aborta
      // aos 10 s. O retrato carrega o teto para quem ler saber por que.
      transportTimeoutMs: INTEGRATION_HTTP_DEFAULT_TIMEOUT_MS,
    });
    expect(IFOOD_SLOW_CALL_THRESHOLD_MS).toBeLessThan(
      INTEGRATION_HTTP_DEFAULT_TIMEOUT_MS,
    );
  });

  it('mede TODA chamada e marca a que passa do limiar', async () => {
    let clock = 1_000;
    const nowSpy = jest.spyOn(Date, 'now').mockImplementation(() => clock);
    try {
      const request = jest.fn((input: HttpRequest): Promise<HttpResponse> => {
        // Polling demora 9 s (acima do limiar de 8 s); o token, 10 ms.
        clock += input.url.includes('events:polling') ? 9_000 : 10;
        return Promise.resolve(
          input.url.includes('/oauth/token')
            ? { status: 200, body: { accessToken: 'tk', expiresIn: 3600 } }
            : { status: 204 },
        );
      });
      const adapter = new IfoodAdapter(
        {
          resolve: jest
            .fn()
            .mockResolvedValue('{"clientId":"cid","clientSecret":"cs"}'),
        },
        { request },
      );
      await adapter.pull(context, {
        stream: 'orders',
        cursor: null,
        limit: 10,
      });
      const report = adapter.latencyReport('conn-1');
      expect(report.calls).toBe(2);
      expect(report.slowCalls).toBe(1);
      expect(report.maxDurationMs).toBe(9_000);
      expect(report.slowestUrl).toContain('events:polling');
      expect(report.lastSlowAtMs).not.toBeNull();
      // A URL guardada nunca leva query: credencial em URL e infracao.
      expect(report.slowestUrl).not.toContain('?');
      expect(
        adapter.latencyReports().map((entry) => entry.connectionId),
      ).toEqual(['conn-1']);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('o TIMEOUT do transporte conta como lentidao - a unica evidencia possivel do ">30s"', async () => {
    const request = jest.fn(() =>
      Promise.reject(
        new IntegrationAdapterError(
          'INTEGRATION_HTTP_DEADLINE_EXCEEDED',
          'A requisicao externa excedeu seu prazo absoluto.',
          true,
        ),
      ),
    );
    const adapter = new IfoodAdapter(
      {
        resolve: jest
          .fn()
          .mockResolvedValue('{"clientId":"cid","clientSecret":"cs"}'),
      },
      { request },
    );
    await expect(
      adapter.pull(context, { stream: 'orders', cursor: null, limit: 10 }),
    ).rejects.toBeTruthy();
    const report = adapter.latencyReport('conn-1');
    expect(report.timeouts).toBe(1);
    expect(report.slowCalls).toBe(1);
  });
});

/**
 * INT-IFOOD-001 — o teste de conexao precisa provar a POSSE da loja, e nao
 * so que a credencial autentica.
 *
 * `config.merchantId` e o unico dado que decide de quem e o evento no
 * roteamento da URL unica do app. Ate 02/09/2026 esta lista era apenas
 * CONTADA (`details.merchants`), entao um merchantId apontando para a loja do
 * vizinho passava no teste, a conexao ficava VIVA e comecava a receber os
 * pedidos alheios.
 */
describe('testConnection — posse da loja', () => {
  const MERCHANTS_KEY = '/merchant/v1.0/merchants';
  const CATALOGS_KEY = '/catalog/v2.0/merchants';

  it('aprova quando a credencial declara a loja da conexao', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      [MERCHANTS_KEY]: [
        { status: 200, body: [{ id: 'outra-loja' }, { id: 'merchant-1' }] },
      ],
      [CATALOGS_KEY]: [{ status: 200, body: [{ catalogId: 'cat-1' }] }],
    });

    await expect(adapter.testConnection(context)).resolves.toMatchObject({
      ok: true,
      details: { merchantOwned: true, merchants: 2 },
    });
  });

  it('RECUSA quando a loja da conexao nao esta entre as da credencial', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      [MERCHANTS_KEY]: [{ status: 200, body: [{ id: 'loja-do-vizinho' }] }],
      [CATALOGS_KEY]: [{ status: 200, body: [] }],
    });

    await expect(adapter.testConnection(context)).rejects.toMatchObject({
      code: 'IFOOD_MERCHANT_NOT_OWNED',
      retryable: false,
    });
  });

  it('credencial sem loja nenhuma nao prova posse: e recusa POR MODULO', async () => {
    // 07/11/2026, medido em producao: o app so com Order e Events respondeu
    // 200 com zero lojas, com tres lojas Ativas no Portal. Continua sem
    // provar posse (rejeita), mas pelo codigo que admite a dispensa do dono.
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      [MERCHANTS_KEY]: [{ status: 200, body: [] }],
      [CATALOGS_KEY]: [{ status: 200, body: [] }],
    });

    await expect(adapter.testConnection(context)).rejects.toMatchObject({
      code: 'IFOOD_MERCHANT_MODULE_REFUSED',
      retryable: false,
    });
  });

  it('corpo 2xx que nao e lista tambem e recusa POR MODULO', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      [MERCHANTS_KEY]: [{ status: 200, body: { merchants: [] } }],
    });

    await expect(adapter.testConnection(context)).rejects.toMatchObject({
      code: 'IFOOD_MERCHANT_MODULE_REFUSED',
    });
  });

  it('nem sonda o catalogo quando a posse nao fecha', async () => {
    // Recusa de posse acontece ANTES da sonda de catalogo: gastar cota do
    // parceiro para diagnosticar uma conexao que nao pode existir e desperdicio.
    const { adapter, calls } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      [MERCHANTS_KEY]: [{ status: 200, body: [{ id: 'loja-do-vizinho' }] }],
      [CATALOGS_KEY]: [{ status: 200, body: [] }],
    });

    await expect(adapter.testConnection(context)).rejects.toBeInstanceOf(
      IntegrationAdapterError,
    );
    expect(calls.some((call) => call.url.includes('/catalogs'))).toBe(false);
  });

  /*
   * 26/09/2026 — o app de producao aprovado so tem Order e Events. Um 403 ou
   * 404 no GET /merchants, com o token ja obtido, e recusa POR MODULO: codigo
   * proprio, nao repetivel, e o corpo do parceiro so entra resumido.
   */
  it.each([403, 404])(
    'HTTP %s na lista de merchants e recusa POR MODULO, nao por posse nem instabilidade',
    async (status) => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [MERCHANTS_KEY]: [
          {
            status,
            body: {
              message: 'Forbidden module',
              payloadSecreto: 'nao-pode-vazar',
            },
          },
        ],
      });

      const refusal = await adapter.testConnection(context).then(
        () => null,
        (error: unknown) => error,
      );
      expect(refusal).toBeInstanceOf(IntegrationAdapterError);
      expect(refusal).toMatchObject({
        code: 'IFOOD_MERCHANT_MODULE_REFUSED',
        retryable: false,
      });
      const message = (refusal as Error).message;
      expect(message).toContain(`HTTP ${status}`);
      expect(message).toContain('Forbidden module');
      expect(message).not.toContain('nao-pode-vazar');
    },
  );

  it('401 no token continua IFOOD_AUTH_FAILED: a recusa por modulo exige token obtido', async () => {
    const { adapter, calls } = buildAdapter({
      '/oauth/token': [{ status: 401, body: { message: 'bad client' } }],
      [MERCHANTS_KEY]: [{ status: 403 }],
    });
    await expect(adapter.testConnection(context)).rejects.toMatchObject({
      code: 'IFOOD_AUTH_FAILED',
    });
    expect(calls.some((call) => call.url.includes(MERCHANTS_KEY))).toBe(false);
  });

  it.each([503, 429])(
    'HTTP %s na lista continua IFOOD_MERCHANT_PROBE_FAILED e repetivel',
    async (status) => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        [MERCHANTS_KEY]: [{ status }],
      });
      await expect(adapter.testConnection(context)).rejects.toMatchObject({
        code: 'IFOOD_MERCHANT_PROBE_FAILED',
        retryable: true,
      });
    },
  );
});

/**
 * O 403 do polling numa conexao cuja sonda de merchants foi recusada por
 * modulo: sem a lista, a unica leitura da recusa e "a loja nao autorizou o
 * app". Conexao sem esse desfecho segue no codigo generico de sempre.
 */
describe('pollEvents — 403 e a autorizacao da loja', () => {
  const pull = (adapter: IfoodAdapter, probe?: string | null) =>
    adapter.pull(
      { ...context, ifoodMerchantProbe: probe },
      { stream: 'orders', cursor: null, limit: 50 },
    );

  it('com sonda MODULE_REFUSED, 403 vira IFOOD_MERCHANT_NOT_AUTHORIZED (nao repetivel)', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [{ status: 403, body: { message: 'not authorized' } }],
    });
    await expect(pull(adapter, 'MODULE_REFUSED')).rejects.toMatchObject({
      code: 'IFOOD_MERCHANT_NOT_AUTHORIZED',
      retryable: false,
    });
  });

  it.each([
    ['sem sonda gravada', undefined],
    ['com sonda OWNED', 'OWNED'],
  ])(
    '%s, 403 continua IFOOD_EVENT_POLL_FAILED (comportamento existente)',
    async (_label, probe) => {
      const { adapter } = buildAdapter({
        '/oauth/token': [TOKEN_OK],
        'events:polling': [{ status: 403 }],
      });
      await expect(pull(adapter, probe)).rejects.toMatchObject({
        code: 'IFOOD_EVENT_POLL_FAILED',
      });
    },
  );

  it('com sonda MODULE_REFUSED, 204 continua pagina vazia: e a leitura que confirma a autorizacao', async () => {
    const { adapter } = buildAdapter({
      '/oauth/token': [TOKEN_OK],
      'events:polling': [{ status: 204 }],
    });
    await expect(pull(adapter, 'MODULE_REFUSED')).resolves.toMatchObject({
      records: [],
    });
  });
});
