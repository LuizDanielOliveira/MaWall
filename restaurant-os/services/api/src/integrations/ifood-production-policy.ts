import { createHmac } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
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
export const IFOOD_PRODUCTION_MODULES = [
  'ORDERS',
  'MERCHANT',
  'REVIEW',
  'CATALOG',
] as const;
export type IfoodProductionModule = (typeof IFOOD_PRODUCTION_MODULES)[number];
export const IFOOD_MANAGEMENT_COMMANDS = new Set<string>([
  'ANSWER_REVIEW',
  'PAUSE_CATALOG_ITEM',
  'RESUME_CATALOG_ITEM',
  'UPDATE_CATALOG_ITEM_PRICE',
  'PAUSE_CATALOG_OPTION',
  'RESUME_CATALOG_OPTION',
  'UPDATE_CATALOG_OPTION_PRICE',
]);
export function ifoodProductionModule(value: unknown): IfoodProductionModule {
  if (value === undefined) return 'ORDERS';
  if (IFOOD_PRODUCTION_MODULES.includes(value as IfoodProductionModule))
    return value as IfoodProductionModule;
  throw new IfoodProductionDenied('IFOOD_PRODUCTION_MODULE_INVALID');
}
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

/**
 * A recusa da politica de producao como resposta HTTP (07/11/2026).
 *
 * `IfoodProductionDenied` e um Error puro: nas rotas de cardapio ele virava
 * 500 e a tela dizia "servico indisponivel", mandando o operador repetir o
 * que nunca passa sem grant. Nada foi enviado ao iFood (`neverDispatched`):
 * e recusa nossa, de autorizacao, entao 403 com o codigo proprio.
 */
export function ifoodProductionDeniedHttp(error: IfoodProductionDenied) {
  return new ForbiddenException({
    code: error.code,
    message:
      error.code === 'IFOOD_PRODUCTION_GRANT_REQUIRED'
        ? 'Este modulo do iFood nao esta autorizado para esta loja.'
        : `Operacao do iFood recusada pela politica de producao (${error.code}).`,
    retryable: false,
  });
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
  return createHmac('sha256', productionGrantKey(key))
    .update(
      JSON.stringify([
        'ifood-orders-v1',
        credentials.clientId,
        credentials.clientSecret,
      ]),
    )
    .digest('hex');
}

function productionGrantKey(key: string) {
  if (
    !/^[A-Za-z0-9+/]{43}=$/.test(key) ||
    Buffer.from(key, 'base64').length !== 32
  ) {
    throw new IfoodProductionDenied('IFOOD_PRODUCTION_KEY_MISSING');
  }
  return Buffer.from(key, 'base64');
}

/** A pre-module worker queries by the original Orders HMAC without `module`.
 * Management grants use a distinct keyed binding, so old code cannot mistake
 * them for Orders authorization during a rolling deploy or a code rollback.
 * The historical Orders fingerprint is deliberately byte-for-byte unchanged.
 */
export function ifoodModuleCredentialFingerprint(
  credentialFingerprint: string,
  key: string,
  module: IfoodProductionModule,
): string {
  if (module === 'ORDERS') return credentialFingerprint;
  return createHmac('sha256', productionGrantKey(key))
    .update(
      JSON.stringify(['ifood-management-v1', module, credentialFingerprint]),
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

/** Classifies a reviewed operation, never an entire API prefix. Grants for one
 * module cannot authorize another module or another merchant. Authentication
 * is shared, but its caller still needs at least one enabled, matching grant.
 */
export function ifoodRequestModule(
  request: HttpRequest,
  merchantId: string,
  diagnostic = false,
): IfoodProductionModule | 'AUTH' {
  const url = new URL(request.url);
  if (
    url.origin !== 'https://merchant-api.ifood.com.br' ||
    url.username ||
    url.password ||
    url.hash
  )
    throw new IfoodProductionDenied('IFOOD_PRODUCTION_ENDPOINT_DENIED');
  const path = url.pathname;
  if (
    request.method === 'POST' &&
    path === '/authentication/v1.0/oauth/token' &&
    !url.search
  )
    return 'AUTH';
  if (path === '/authentication/v1.0/oauth/token')
    throw new IfoodProductionDenied('IFOOD_PRODUCTION_ENDPOINT_DENIED');
  if (diagnostic) {
    assertIfoodOrdersRequest(request, merchantId, true);
    return 'MERCHANT';
  }
  const queryOnly = (allowed: string[]) => {
    const keys = [...url.searchParams.keys()];
    return (
      new Set(keys).size === keys.length &&
      keys.every((key) => allowed.includes(key))
    );
  };
  if (
    request.method === 'GET' &&
    path === '/merchant/v1.0/merchants' &&
    queryOnly(['page', 'size'])
  )
    return 'MERCHANT';
  const match =
    /^\/(merchant\/v1\.0|review\/v2\.0|catalog\/v2\.0)\/merchants\/([^/]+)(.*)$/u.exec(
      path,
    );
  if (match) {
    let target: string;
    try {
      target = decodeURIComponent(match[2]);
    } catch {
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_MERCHANT_MISMATCH');
    }
    if (!merchantId || target !== merchantId)
      throw new IfoodProductionDenied('IFOOD_PRODUCTION_MERCHANT_MISMATCH');
    const suffix = match[3];
    const method = request.method;
    if (
      match[1] === 'merchant/v1.0' &&
      !url.search &&
      ((method === 'GET' &&
        ['', '/status', '/interruptions', '/opening-hours'].includes(suffix)) ||
        (method === 'POST' && suffix === '/interruptions') ||
        (method === 'DELETE' && /^\/interruptions\/[^/]+$/u.test(suffix)) ||
        (method === 'PUT' && suffix === '/opening-hours'))
    )
      return 'MERCHANT';
    if (
      match[1] === 'review/v2.0' &&
      ((method === 'GET' &&
        suffix === '/reviews' &&
        queryOnly([
          'page',
          'pageSize',
          'size',
          'addCount',
          'dateFrom',
          'dateTo',
        ])) ||
        (method === 'GET' &&
          !url.search &&
          (suffix === '/summary' || /^\/reviews\/[^/]+$/u.test(suffix))) ||
        (method === 'POST' &&
          !url.search &&
          /^\/reviews\/[^/]+\/answers$/u.test(suffix)))
    )
      return 'REVIEW';
    if (
      match[1] === 'catalog/v2.0' &&
      ((method === 'GET' &&
        !url.search &&
        (suffix === '/catalogs' || /^\/(items|batch)\/[^/]+$/u.test(suffix))) ||
        (method === 'GET' &&
          /^\/catalogs\/[^/]+\/categories$/u.test(suffix) &&
          queryOnly(['includeItems'])) ||
        (method === 'POST' &&
          !url.search &&
          (suffix === '/image/upload' ||
            /^\/catalogs\/[^/]+\/categories$/u.test(suffix))) ||
        (method === 'PUT' && !url.search && suffix === '/items') ||
        (method === 'PATCH' &&
          !url.search &&
          /^\/(items|options)\/(status|price)$/u.test(suffix)))
    )
      return 'CATALOG';
    throw new IfoodProductionDenied('IFOOD_PRODUCTION_ENDPOINT_DENIED');
  }
  assertIfoodOrdersRequest(request, merchantId);
  return 'ORDERS';
}
