import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA } from '@nestjs/common/constants';
import {
  REQUIRE_IDEMPOTENCY,
  RequireIdempotency,
} from './require-idempotency.decorator';
import { SKIP_HTTP_IDEMPOTENCY } from './skip-http-idempotency.decorator';

const UNSAFE = new Set([
  RequestMethod.POST,
  RequestMethod.PUT,
  RequestMethod.PATCH,
  RequestMethod.DELETE,
]);

/**
 * Migra um controller legado inteiro sem abrir uma segunda transação em cada
 * método. Cada mutação recebe policy própria e escopo estável; GET/HEAD ficam
 * fora. Policies explícitas de método vencem o lote.
 */
export function RequireTransactionalMutations(
  namespace: string,
): ClassDecorator {
  const normalized = namespace.trim();
  if (!/^[a-z][a-z0-9.-]{2,80}$/.test(normalized)) {
    throw new TypeError('Namespace idempotente de controller invalido.');
  }

  return (target) => {
    const prototype = target.prototype as Record<string, unknown>;
    for (const propertyKey of Object.getOwnPropertyNames(prototype)) {
      if (propertyKey === 'constructor') continue;
      const handler = prototype[propertyKey];
      if (typeof handler !== 'function') continue;
      const method = Reflect.getMetadata(METHOD_METADATA, handler) as
        RequestMethod | undefined;
      if (method === undefined || !UNSAFE.has(method)) continue;
      if (Reflect.hasMetadata(REQUIRE_IDEMPOTENCY, handler)) continue;
      if (Reflect.hasMetadata(SKIP_HTTP_IDEMPOTENCY, handler)) continue;

      const descriptor = Object.getOwnPropertyDescriptor(
        prototype,
        propertyKey,
      );
      if (!descriptor) continue;
      RequireIdempotency({
        scope: `${normalized}.${kebab(propertyKey)}`,
        receiptVersion: 1,
        execution: 'http',
      })(prototype, propertyKey, descriptor);
    }
  };
}

function kebab(value: string) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
}
