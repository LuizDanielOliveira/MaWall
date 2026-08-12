import { RequestMethod } from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import {
  REQUIRE_IDEMPOTENCY,
  type RequiredIdempotencyPolicy,
} from './require-idempotency.decorator';
import {
  SKIP_HTTP_IDEMPOTENCY,
  type SkipIdempotencyPolicy,
} from './skip-http-idempotency.decorator';

export const IDEMPOTENCY_UNSAFE_METHODS = new Set([
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
]);

export type IdempotencyRouteInventoryEntry = {
  route: string;
  method: string;
  controller: string;
  handler: string;
  required: RequiredIdempotencyPolicy | null;
  skip: SkipIdempotencyPolicy | null;
};

/** Percorre exatamente os controllers alcançaveis pelos imports do Nest. */
export function collectIdempotencyRoutes(
  rootModule: unknown,
): IdempotencyRouteInventoryEntry[] {
  const routes: IdempotencyRouteInventoryEntry[] = [];

  for (const controller of collectControllers(rootModule)) {
    const controllerPath = normalize(
      Reflect.getMetadata(PATH_METADATA, controller),
    );
    const classRequired = readRequired(controller);
    const classSkip = readSkip(controller);
    const prototype = controller.prototype as Record<string, unknown>;

    for (const name of Object.getOwnPropertyNames(prototype)) {
      if (name === 'constructor') continue;
      const handler = prototype[name];
      if (typeof handler !== 'function') continue;

      const methodMetadata = Reflect.getMetadata(METHOD_METADATA, handler);
      if (methodMetadata === undefined) continue;
      const method =
        RequestMethod[methodMetadata as number] ?? String(methodMetadata);
      const handlerPath = normalize(
        Reflect.getMetadata(PATH_METADATA, handler),
      );

      routes.push({
        route: `${method} ${joinPath(controllerPath, handlerPath)}`,
        method,
        controller: controller.name,
        handler: name,
        // Metadado de metodo vence classe, como Reflector#getAllAndOverride.
        required: readRequired(handler) ?? classRequired,
        skip: readSkip(handler) ?? classSkip,
      });
    }
  }

  return routes.sort((left, right) =>
    left.route.localeCompare(right.route, 'en'),
  );
}

function collectControllers(root: unknown) {
  const controllers = new Set<new (...args: never[]) => unknown>();
  const visited = new Set<unknown>();
  const queue: unknown[] = [root];

  while (queue.length > 0) {
    const current = unwrapModule(queue.shift());
    if (!current || visited.has(current)) continue;
    visited.add(current);

    const own = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, current);
    if (Array.isArray(own)) {
      for (const controller of own) {
        if (typeof controller === 'function') {
          controllers.add(controller as new (...args: never[]) => unknown);
        }
      }
    }

    const imports = Reflect.getMetadata(MODULE_METADATA.IMPORTS, current);
    if (Array.isArray(imports)) queue.push(...imports);
  }

  return controllers;
}

function unwrapModule(entry: unknown) {
  if (!entry) return null;
  if (typeof entry === 'function') return entry;
  if (typeof entry === 'object' && 'module' in entry) return entry.module;
  return null;
}

function readRequired(target: object): RequiredIdempotencyPolicy | null {
  const value = Reflect.getMetadata(REQUIRE_IDEMPOTENCY, target) as unknown;
  if (!value || typeof value !== 'object' || !('scope' in value)) return null;
  return value as RequiredIdempotencyPolicy;
}

function readSkip(target: object): SkipIdempotencyPolicy | null {
  const value = Reflect.getMetadata(SKIP_HTTP_IDEMPOTENCY, target) as unknown;
  if (!value || typeof value !== 'object' || !('reason' in value)) return null;
  return value as SkipIdempotencyPolicy;
}

function normalize(value: unknown) {
  if (typeof value !== 'string') return '';
  return value.replace(/^\/+|\/+$/g, '');
}

function joinPath(controllerPath: string, handlerPath: string) {
  return `/${[controllerPath, handlerPath]
    .filter((segment) => segment.length > 0)
    .join('/')}`;
}
