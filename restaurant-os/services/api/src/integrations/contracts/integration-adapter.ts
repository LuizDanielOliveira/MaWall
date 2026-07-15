import type { CanonicalEntityType, CanonicalPage } from './canonical-contract';

export const INTEGRATION_SECRET_RESOLVER = Symbol(
  'INTEGRATION_SECRET_RESOLVER',
);
export const INTEGRATION_HTTP_TRANSPORT = Symbol('INTEGRATION_HTTP_TRANSPORT');
export const CSV_SOURCE_LOADER = Symbol('CSV_SOURCE_LOADER');

export interface IntegrationSecretResolver {
  resolve(
    secretRef: string,
    scope: { tenantId: string; branchId: string; provider: string },
  ): Promise<string>;
}

export interface HttpRequest {
  method: 'GET' | 'POST';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  deadlineAt?: Date;
  maxResponseBytes?: number;
}

export interface HttpResponse {
  status: number;
  body: unknown;
}

export interface IntegrationHttpTransport {
  request(request: HttpRequest): Promise<HttpResponse>;
}

export interface CsvSourceLoader {
  load(sourceRef: string): Promise<string>;
}

export interface AdapterContext {
  tenantId: string;
  branchId: string;
  connectionId: string;
  secretRef: string | null;
  config: Record<string, unknown>;
}

export interface PullRequest {
  stream: string;
  cursor: string | null;
  limit: number;
}

export interface AdapterHealth {
  ok: boolean;
  code: string;
  details?: Record<string, unknown>;
}

export interface AdapterWebhookRequest {
  providerEventId: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface IntegrationAdapter {
  readonly provider: string;
  readonly contractVersion: number;
  readonly mode: 'SHADOW_READ_ONLY' | 'READ_ONLY';
  readonly streams: readonly string[];
  readonly baselineStreams: readonly string[];
  readonly streamContracts: readonly {
    stream: string;
    mode: 'SNAPSHOT' | 'DELTA';
    entityTypes: readonly CanonicalEntityType[];
  }[];
  testConnection(context: AdapterContext): Promise<AdapterHealth>;
  pull(context: AdapterContext, request: PullRequest): Promise<CanonicalPage>;
  handleWebhook?(
    context: AdapterContext,
    request: AdapterWebhookRequest,
  ): Promise<CanonicalPage['records']>;
}

export class IntegrationAdapterError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = 'IntegrationAdapterError';
  }
}
