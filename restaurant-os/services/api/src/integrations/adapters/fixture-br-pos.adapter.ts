import { Injectable } from '@nestjs/common';
import type { CanonicalRecord } from '../contracts/canonical-contract';
import { parseCanonicalRecord } from '../contracts/canonical-contract';
import {
  IntegrationAdapterError,
  type AdapterContext,
  type IntegrationAdapter,
  type PullRequest,
} from '../contracts/integration-adapter';

@Injectable()
export class FixtureBrPosAdapter implements IntegrationAdapter {
  readonly provider = 'fixture-br-pos';
  readonly contractVersion = 1;
  readonly mode = 'SHADOW_READ_ONLY' as const;
  readonly streams = ['products'] as const;
  readonly baselineStreams = ['products'] as const;
  readonly streamContracts = [
    {
      stream: 'products',
      mode: 'SNAPSHOT',
      entityTypes: [
        'PRODUCT',
        'ORDER',
        'ORDER_ITEM',
        'PAYMENT',
        'FISCAL_DOCUMENT',
      ],
    },
  ] as const;

  testConnection(context: AdapterContext) {
    const records = this.records(context.config);
    return Promise.resolve({
      ok: true,
      code: 'FIXTURE_READY',
      details: { records: records.length },
    });
  }

  pull(context: AdapterContext, request: PullRequest) {
    if (!this.streams.includes(request.stream as 'products')) {
      throw new IntegrationAdapterError(
        'FIXTURE_STREAM_UNSUPPORTED',
        'Somente o stream products esta habilitado.',
      );
    }
    const records = this.records(context.config);
    const offset = parseOffset(request.cursor);
    const page = records.slice(offset, offset + request.limit);
    const next = offset + page.length;
    return Promise.resolve({
      records: page,
      nextCursor: next < records.length ? String(next) : null,
      watermark: new Date(0).toISOString(),
    });
  }

  handleWebhook(_context: AdapterContext, request: { body: unknown }) {
    const body = request.body;
    const values = Array.isArray(body) ? body : [body];
    return Promise.resolve(values.map(parseCanonicalRecord));
  }

  private records(config: Record<string, unknown>): CanonicalRecord[] {
    const configured = config.fixtureRecords;
    if (!Array.isArray(configured)) return defaultFixture();
    return configured.map(parseCanonicalRecord);
  }
}

function parseOffset(cursor: string | null) {
  if (cursor === null) return 0;
  const offset = Number(cursor);
  return Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
}

function defaultFixture(): CanonicalRecord[] {
  return [
    parseCanonicalRecord({
      entityType: 'PRODUCT',
      externalId: 'fixture-product-1',
      operation: 'UPSERT',
      schemaVersion: 1,
      sourceUpdatedAt: '2026-01-01T00:00:00.000Z',
      payload: { name: 'Produto demonstracao', priceCents: 1000, active: true },
    }),
  ];
}
