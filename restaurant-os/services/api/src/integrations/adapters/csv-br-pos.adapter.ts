import { Inject, Injectable, Optional } from '@nestjs/common';
import { parseCanonicalRecord } from '../contracts/canonical-contract';
import {
  CSV_SOURCE_LOADER,
  IntegrationAdapterError,
  type AdapterContext,
  type CsvSourceLoader,
  type IntegrationAdapter,
  type PullRequest,
} from '../contracts/integration-adapter';

@Injectable()
export class CsvBrPosAdapter implements IntegrationAdapter {
  readonly provider = 'csv-br-pos';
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

  constructor(
    @Optional()
    @Inject(CSV_SOURCE_LOADER)
    private readonly sourceLoader?: CsvSourceLoader,
  ) {}

  async testConnection(context: AdapterContext) {
    const rows = await this.load(context);
    return { ok: true, code: 'CSV_READY', details: { records: rows.length } };
  }

  async pull(context: AdapterContext, request: PullRequest) {
    if (!this.streams.includes(request.stream as 'products')) {
      throw new IntegrationAdapterError(
        'CSV_STREAM_UNSUPPORTED',
        'Somente o stream products esta habilitado.',
      );
    }
    const rows = await this.load(context);
    const offset = request.cursor ? Number(request.cursor) : 0;
    const safeOffset = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
    const records = rows
      .slice(safeOffset, safeOffset + request.limit)
      .map(csvRowToCanonical);
    const next = safeOffset + records.length;
    return {
      records,
      nextCursor: next < rows.length ? String(next) : null,
      watermark: null,
    };
  }

  private async load(context: AdapterContext) {
    const sourceRef = context.config.sourceRef;
    if (typeof sourceRef !== 'string' || !sourceRef) {
      throw new IntegrationAdapterError(
        'CSV_SOURCE_REQUIRED',
        'sourceRef ausente.',
      );
    }
    if (!this.sourceLoader) {
      throw new IntegrationAdapterError(
        'CSV_SOURCE_LOADER_DISABLED',
        'Nenhum carregador seguro de CSV foi configurado.',
      );
    }
    const source = await this.sourceLoader.load(sourceRef);
    if (Buffer.byteLength(source, 'utf8') > 10 * 1024 * 1024) {
      throw new IntegrationAdapterError('CSV_TOO_LARGE', 'CSV excede 10 MiB.');
    }
    const matrix = parseCsv(source);
    if (matrix.length < 2) return [];
    const headers = matrix[0];
    if (new Set(headers).size !== headers.length) {
      throw new IntegrationAdapterError(
        'CSV_DUPLICATE_HEADER',
        'Cabecalho duplicado.',
      );
    }
    return matrix
      .slice(1)
      .map((values) =>
        Object.fromEntries(
          headers.map((header, index) => [header, values[index] ?? '']),
        ),
      );
  }
}

function csvRowToCanonical(row: Record<string, string>) {
  let payload: unknown;
  try {
    payload = JSON.parse(row.payload_json ?? '');
  } catch {
    throw new IntegrationAdapterError(
      'CSV_PAYLOAD_INVALID',
      'payload_json invalido.',
    );
  }
  return parseCanonicalRecord({
    entityType: row.entity_type,
    externalId: row.external_id,
    reference: row.reference || undefined,
    operation: row.operation || 'UPSERT',
    schemaVersion: Number(row.schema_version || '1'),
    sourceUpdatedAt: row.source_updated_at || undefined,
    payload,
  });
}

export function parseCsv(source: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (quoted)
    throw new IntegrationAdapterError(
      'CSV_UNCLOSED_QUOTE',
      'Aspas nao fechadas.',
    );
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.replace(/\r$/, ''));
    rows.push(row);
  }
  return rows.filter((entry) => entry.some((value) => value.length > 0));
}
