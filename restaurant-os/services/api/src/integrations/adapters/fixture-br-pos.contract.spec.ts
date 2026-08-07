import { FixtureBrPosAdapter } from './fixture-br-pos.adapter';
import type {
  AdapterContext,
  PullRequest,
} from '../contracts/integration-adapter';
import {
  describeProviderContract,
  goldenJson,
  observePull,
  observeWebhook,
} from '../../../test/provider-harness';

/**
 * Matriz de contrato do adapter de fixture — o exemplo MINIMO de consumo do
 * harness (QA-PROVIDER-001): adapter sem I/O, com falhas injetadas via config
 * e corpo de webhook. Para a matriz completa sobre HTTP (timeout, 401, 429,
 * 5xx via ScriptedTransport), ver ifood.contract.spec.ts.
 */
const adapter = new FixtureBrPosAdapter();

const PRODUCTS: PullRequest = { stream: 'products', cursor: null, limit: 10 };

function fixtureContext(records: unknown): AdapterContext {
  return {
    tenantId: 't1',
    branchId: 'b1',
    connectionId: 'conn-fixture',
    secretRef: null,
    config: { fixtureRecords: records },
  };
}

function webhookRequest(body: unknown) {
  return { providerEventId: 'evt-harness', headers: {}, body };
}

const NO_TRANSPORT_REASON =
  'adapter de fixture nao tem transporte HTTP: nao existe superficie de I/O para o cenario. A cobertura vive em ifood.contract.spec.ts.';

describeProviderContract({
  provider: 'fixture-br-pos',
  cases: {
    HAPPY_PATH: [
      {
        name: 'pagina de produtos do golden, com replay deterministico',
        run: () =>
          observePull(
            adapter,
            fixtureContext(goldenJson('fixture-br-pos', 'products-page.json')),
            PRODUCTS,
            { replay: true },
          ),
        expect: (observation) => {
          if (observation.kind !== 'PULL_PAGE')
            throw new Error('esperava pagina');
          expect(observation.page.records).toHaveLength(2);
          expect(observation.page.nextCursor).toBeNull();
        },
      },
      {
        name: 'cursor deterministico quando o limite corta a pagina',
        run: () =>
          observePull(
            adapter,
            fixtureContext(goldenJson('fixture-br-pos', 'products-page.json')),
            { ...PRODUCTS, limit: 1 },
            { replay: true },
          ),
        expect: (observation) => {
          if (observation.kind !== 'PULL_PAGE')
            throw new Error('esperava pagina');
          expect(observation.page.records[0]?.externalId).toBe(
            'golden-product-1',
          );
          expect(observation.page.nextCursor).toBe('1');
        },
      },
    ],
    DUPLICATE_DELIVERY: [
      {
        name: 'snapshot com o mesmo externalId duas vezes nao corrompe a pagina',
        run: () =>
          observePull(
            adapter,
            fixtureContext(
              goldenJson('fixture-br-pos', 'products-duplicate.json'),
            ),
            PRODUCTS,
            { replay: true },
          ),
      },
      {
        name: 'webhook reentregue com corpo duplicado continua parseavel',
        run: () =>
          observeWebhook(
            adapter,
            fixtureContext([]),
            webhookRequest(
              goldenJson('fixture-br-pos', 'products-duplicate.json'),
            ),
          ),
        expect: (observation) => {
          if (observation.kind !== 'WEBHOOK_RECORDS') {
            throw new Error('esperava registros de webhook');
          }
          expect(observation.records).toHaveLength(2);
        },
      },
    ],
    REORDERED_DELIVERY: [
      {
        // O snapshot chega com o estado mais novo ANTES do antigo. O adapter
        // preserva a ordem da fonte, e cada ocorrencia carrega o
        // sourceUpdatedAt — e o carimbo, nao a posicao, que permite ao
        // consumidor decidir quem vence.
        name: 'registros fora de ordem preservam o carimbo da fonte',
        run: () =>
          observePull(
            adapter,
            fixtureContext(
              goldenJson('fixture-br-pos', 'products-reorder.json'),
            ),
            PRODUCTS,
            { replay: true },
          ),
        expect: (observation) => {
          if (observation.kind !== 'PULL_PAGE')
            throw new Error('esperava pagina');
          const stamps = observation.page.records.map(
            (record) => record.sourceUpdatedAt,
          );
          expect(stamps).toEqual([
            '2026-08-01T12:10:00.000Z',
            '2026-08-01T12:00:00.000Z',
          ]);
        },
      },
    ],
    POISON_PAYLOAD: [
      {
        name: 'registro com payload nulo falha fechado no contrato canonico',
        run: () =>
          observePull(
            adapter,
            fixtureContext([
              goldenJson('fixture-br-pos', 'poison-record.json'),
            ]),
            PRODUCTS,
          ),
      },
      {
        name: 'webhook com corpo envenenado falha fechado',
        run: () =>
          observeWebhook(
            adapter,
            fixtureContext([]),
            webhookRequest([
              goldenJson('fixture-br-pos', 'poison-record.json'),
            ]),
          ),
      },
    ],
    SCHEMA_DRIFT: [
      {
        name: 'schemaVersion futura e recusada em vez de interpretada no chute',
        run: () =>
          observePull(
            adapter,
            fixtureContext([
              goldenJson('fixture-br-pos', 'schema-drift-record.json'),
            ]),
            PRODUCTS,
          ),
      },
    ],
  },
  notApplicable: {
    TIMEOUT: NO_TRANSPORT_REASON,
    HTTP_401: NO_TRANSPORT_REASON,
    HTTP_429: NO_TRANSPORT_REASON,
    HTTP_5XX: NO_TRANSPORT_REASON,
  },
});
