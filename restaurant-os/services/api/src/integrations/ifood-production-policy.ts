import { createHmac } from 'node:crypto';
import type {
  AdapterContext,
  HttpRequest,
} from './contracts/integration-adapter';

export const IFOOD_PRODUCTION_AUTHORIZATION = Symbol(
  'IFOOD_PRODUCTION_AUTHORIZATION',
);
export const IFOOD_ORDERS_COMMANDS = new Set<string>([
  'ACKNOWLEDGE_EVENTS',
  'ACCEPT_ORDER',
  'START_PREPARATION',
  'DISPATCH_ORDER',
  'REQUEST_CANCELLATION',
  'READY_TO_PICKUP',
  'ACCEPT_CONSUMER_CANCELLATION',
  'DENY_CONSUMER_CANCELLATION',
]);
export type IfoodCredentials = { clientId: string; clientSecret: string };
export interface IfoodProductionAuthorization {
  assertRequest(
    context: AdapterContext,
    credentials: IfoodCredentials,
    request: HttpRequest,
  ): Promise<void>;
}

export class IfoodProductionDenied extends Error {
  readonly neverDispatched = true;
  constructor(readonly code: string) {
    super(code);
  }
}

export function readIfoodCredentials(
  raw: string,
  config: Record<string, unknown>,
): IfoodCredentials {
  let value: Record<string, unknown>;
  try {
    value = raw.trim().startsWith('{')
      ? (JSON.parse(raw) as Record<string, unknown>)
      : { clientId: config.clientId, clientSecret: raw };
  } catch {
    throw new IfoodProductionDenied('IFOOD_SECRET_INVALID');
  }
  const clientId =
    typeof value?.clientId === 'string' ? value.clientId.trim() : '';
  const clientSecret =
    typeof value?.clientSecret === 'string' ? value.clientSecret.trim() : '';
  if (!clientId || !clientSecret)
    throw new IfoodProductionDenied('IFOOD_SECRET_INVALID');
  return { clientId, clientSecret };
}

export function ifoodCredentialFingerprint(
  credentials: IfoodCredentials,
  key: string,
): string {
  if (
    !/^[A-Za-z0-9+/]{43}=$/.test(key) ||
    Buffer.from(key, 'base64').length !== 32
  ) {
    throw new IfoodProductionDenied('IFOOD_PRODUCTION_KEY_MISSING');
  }
  return createHmac('sha256', Buffer.from(key, 'base64'))
    .update(
      JSON.stringify([
        'ifood-orders-v1',
        credentials.clientId,
        credentials.clientSecret,
      ]),
    )
    .digest('hex');
}

/** Exact transport allowlist. A new adapter method is denied by default. */
export function assertIfoodOrdersRequest(
  request: HttpRequest,
  merchantId: string,
  diagnostic = false,
): void {
  const url = new URL(request.url);
  if (
    url.origin !== 'https://merchant-api.ifood.com.br' ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new IfoodProductionDenied('IFOOD_PRODUCTION_ENDPOINT_DENIED');
  }
  const path = url.pathname;
  if (request.method === 'POST' && path === '/authentication/v1.0/oauth/token')
    return;
  if (diagnostic) {
    if (request.method === 'GET' && path === '/merchant/v1.0/merchants') return;
    throw new IfoodProductionDenied('IFOOD_PRODUCTION_DIAGNOSTIC_ONLY');
  }
  if (request.method === 'GET' && path === '/events/v1.0/events:polling') {
    const merchants = Object.entries(request.headers ?? {}).find(
      ([key]) => key.toLowerCase() === 'x-polling-merchants',
    )?.[1];
    if (
      merchants !== merchantId ||
      [...url.searchParams.keys()].some((key) => key !== 'categories')
    ) {
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_MERCHANT_MISMATCH');
    }
    return;
  }
  if (
    request.method === 'POST' &&
    path === '/events/v1.0/events/acknowledgment'
  )
    return;
  if (
    request.method === 'GET' &&
    /^\/order\/v1\.0\/orders\/[^/]+(?:\/(?:cancellationReasons|tracking))?$/.test(
      path,
    )
  )
    return;
  if (
    request.method === 'POST' &&
    /^\/order\/v1\.0\/orders\/[^/]+\/(?:confirm|startPreparation|readyToPickup|dispatch|requestCancellation|acceptCancellation|denyCancellation|validatePickupCode|verifyDeliveryCode)$/.test(
      path,
    )
  )
    return;
  if (
    request.method === 'POST' &&
    /^\/order\/v1\.0\/disputes\/[^/]+\/(?:accept|reject|alternatives\/[^/]+)$/.test(
      path,
    )
  )
    return;
  throw new IfoodProductionDenied('IFOOD_PRODUCTION_ENDPOINT_DENIED');
}
