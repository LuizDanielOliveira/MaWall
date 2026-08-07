import type { ProviderCommandType } from '@prisma/client';
import { IfoodAdapter } from './ifood.adapter';
import type {
  AdapterContext,
  PullRequest,
} from '../contracts/integration-adapter';
import {
  HarnessClock,
  ScriptedSecretResolver,
  ScriptedTransport,
  describeProviderContract,
  goldenJson,
  observeCommand,
  observePull,
  type ScriptEntry,
} from '../../../test/provider-harness';

/**
 * Matriz COMPLETA de contrato/falha sobre um adapter HTTP real — a prova de
 * que o harness (QA-PROVIDER-001) cobre os cenarios de transporte que o
 * fixture-br-pos nao tem superficie para exercitar. O ifood.adapter.spec
 * continua dono dos comportamentos finos do adapter; este spec e dono da
 * MATRIZ padrao que todo adapter deve atravessar.
 */
const SECRET = '{"clientId":"cid","clientSecret":"cs"}';

const context: AdapterContext = {
  tenantId: 't1',
  branchId: 'b1',
  connectionId: 'conn-1',
  secretRef: 'secret-1',
  config: { merchantId: 'merchant-1' },
};

const ORDERS: PullRequest = { stream: 'orders', cursor: null, limit: 50 };

/** Mesmo padrao do ifood.adapter.spec: literal fora do enum ate a migration. */
const commandType = (name: string) => name as unknown as ProviderCommandType;

const ACCEPT = {
  type: commandType('ACCEPT_ORDER'),
  externalId: 'order-1',
  idempotencyKey: 'harness-key-1',
};

function ifoodHarness(script: Record<string, ScriptEntry[]>) {
  const transport = new ScriptedTransport(script);
  const adapter = new IfoodAdapter(
    new ScriptedSecretResolver(SECRET),
    transport,
  );
  return { adapter, transport };
}

const TOKEN_OK = (): ScriptEntry => ({
  status: 200,
  body: goldenJson('ifood', 'token-ok.json'),
});

describeProviderContract({
  provider: 'ifood',
  cases: {
    HAPPY_PATH: [
      {
        name: 'evento PLC vira registro ORDER canonico, com replay deterministico',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [
              { status: 200, body: goldenJson('ifood', 'events-placed.json') },
            ],
            '/order/v1.0/orders/order-1': [
              { status: 200, body: goldenJson('ifood', 'order-detail.json') },
            ],
          });
          return observePull(adapter, context, ORDERS, { replay: true });
        },
        expect: (observation) => {
          if (observation.kind !== 'PULL_PAGE')
            throw new Error('esperava pagina');
          expect(observation.page.records).toHaveLength(1);
          expect(observation.page.records[0]?.payload).toMatchObject({
            status: 'PLACED',
            totalCents: 5990,
          });
        },
      },
    ],
    DUPLICATE_DELIVERY: [
      {
        name: 'mesmo evento entregue duas vezes colapsa num unico registro',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [
              {
                status: 200,
                body: goldenJson('ifood', 'events-duplicate.json'),
              },
            ],
            '/order/v1.0/orders/order-1': [
              { status: 200, body: goldenJson('ifood', 'order-detail.json') },
            ],
          });
          return observePull(adapter, context, ORDERS, { replay: true });
        },
        expect: (observation) => {
          if (observation.kind !== 'PULL_PAGE')
            throw new Error('esperava pagina');
          expect(observation.page.records).toHaveLength(1);
        },
      },
    ],
    REORDERED_DELIVERY: [
      {
        // O dedupe do pull resolve o vencedor pelo `createdAt` do EVENTO, nao
        // pela ordem de entrega da pagina: o golden traz [CFM@12:05,
        // PLC@12:00] e o estado final tem de ser CONFIRMED. Antes deste
        // contrato, "o ultimo da pagina vence" fazia o estado antigo vencer o
        // novo e o espelho regredia (CONFIRMED voltava a PLACED). Evento sem
        // `createdAt` legivel continua caindo na ordem da pagina — cronologia
        // ausente nao pode desempatar (ver ifood.adapter.spec, caso
        // "mantem o ultimo evento").
        name: 'eventos fora de ordem cronologica: vence o mais novo por createdAt',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [
              { status: 200, body: goldenJson('ifood', 'events-reorder.json') },
            ],
            '/order/v1.0/orders/order-1': [
              { status: 200, body: goldenJson('ifood', 'order-detail.json') },
            ],
          });
          return observePull(adapter, context, ORDERS, { replay: true });
        },
        expect: (observation) => {
          if (observation.kind !== 'PULL_PAGE')
            throw new Error('esperava pagina');
          expect(observation.page.records).toHaveLength(1);
          expect(observation.page.records[0]?.payload).toMatchObject({
            status: 'CONFIRMED',
          });
        },
      },
    ],
    TIMEOUT: [
      {
        name: 'timeout no polling nao fabrica pagina e permanece retryable',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [{ kind: 'timeout' }],
          });
          return observePull(adapter, context, ORDERS);
        },
      },
      {
        name: 'conexao cortada apos o envio do comando vira UNKNOWN (reconciliacao)',
        run: async () => {
          const { adapter, transport } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            '/order/v1.0/orders/order-1/confirm': [{ kind: 'connection-drop' }],
          });
          const observation = await observeCommand(adapter, context, ACCEPT);
          // O corte foi POS-envio: a requisicao alcancou o fio. E por isso que
          // o outcome nao pode ser TRANSIENT — o provedor pode ter confirmado.
          expect(transport.callsTo('/confirm')).toHaveLength(1);
          return observation;
        },
      },
    ],
    HTTP_401: [
      {
        name: '401 no token e erro classificado nao-retryable',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [
              { status: 401, body: { error: 'invalid_client' } },
            ],
          });
          return observePull(adapter, context, ORDERS);
        },
      },
      {
        name: '401 no polling (token revogado no meio) tambem falha classificado',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [{ status: 401 }],
          });
          return observePull(adapter, context, ORDERS);
        },
      },
      {
        name: '401 no comando e PERMANENT: o provedor respondeu recusando',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            '/order/v1.0/orders/order-1/confirm': [{ status: 401 }],
          });
          return observeCommand(adapter, context, ACCEPT);
        },
      },
    ],
    HTTP_429: [
      {
        name: '429 no polling e pressao temporaria: erro retryable',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [{ status: 429 }],
          });
          return observePull(adapter, context, ORDERS);
        },
      },
      {
        name: '429 no comando e TRANSIENT: o provedor recusou na porta',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            '/order/v1.0/orders/order-1/confirm': [{ status: 429 }],
          });
          return observeCommand(adapter, context, ACCEPT);
        },
      },
    ],
    HTTP_5XX: [
      {
        name: '500 no polling e indisponibilidade retryable, nunca pagina',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [{ status: 500 }],
          });
          return observePull(adapter, context, ORDERS);
        },
      },
      {
        name: '503 no comando e TRANSIENT',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            '/order/v1.0/orders/order-1/confirm': [{ status: 503 }],
          });
          return observeCommand(adapter, context, ACCEPT);
        },
      },
    ],
    POISON_PAYLOAD: [
      {
        name: 'polling 200 com objeto no lugar da lista falha fechado',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [
              { status: 200, body: goldenJson('ifood', 'events-poison.json') },
            ],
          });
          return observePull(adapter, context, ORDERS);
        },
      },
      {
        name: 'detalhe de pedido 200 com HTML no corpo falha fechado',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [
              { status: 200, body: goldenJson('ifood', 'events-placed.json') },
            ],
            '/order/v1.0/orders/order-1': [
              {
                status: 200,
                body: goldenJson('ifood', 'order-detail-poison.json'),
              },
            ],
          });
          return observePull(adapter, context, ORDERS);
        },
      },
    ],
    SCHEMA_DRIFT: [
      {
        name: 'detalhe embrulhado em envelope v2 e recusado, nao adivinhado',
        run: () => {
          const { adapter } = ifoodHarness({
            '/oauth/token': [TOKEN_OK()],
            'events:polling': [
              { status: 200, body: goldenJson('ifood', 'events-placed.json') },
            ],
            '/order/v1.0/orders/order-1': [
              {
                status: 200,
                body: goldenJson('ifood', 'order-detail-drift.json'),
              },
            ],
          });
          return observePull(adapter, context, ORDERS);
        },
      },
    ],
  },
});

describe('relogio controlavel do harness contra o adapter real', () => {
  const clock = new HarnessClock(new Date('2026-08-06T12:00:00.000Z'));

  afterEach(() => clock.uninstall());

  it('token expira quando o relogio avanca alem do expiresIn', async () => {
    clock.install();
    const { adapter, transport } = ifoodHarness({
      '/oauth/token': [TOKEN_OK(), TOKEN_OK()],
      'events:polling': [{ status: 204 }],
    });

    await adapter.pull(context, ORDERS);
    expect(transport.callsTo('/oauth/token')).toHaveLength(1);

    // Dentro da validade (uma hora de expiresIn), o cache segura o token.
    clock.advance(30 * 60 * 1000);
    await adapter.pull(context, ORDERS);
    expect(transport.callsTo('/oauth/token')).toHaveLength(1);

    // Duas horas depois o token venceu: nova autenticacao obrigatoria.
    clock.advance(90 * 60 * 1000);
    await adapter.pull(context, ORDERS);
    expect(transport.callsTo('/oauth/token')).toHaveLength(2);
  });
});
