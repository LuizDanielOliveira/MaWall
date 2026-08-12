import { createHash } from 'node:crypto';
import { AppModule } from '../app.module';
import {
  collectIdempotencyRoutes,
  IDEMPOTENCY_UNSAFE_METHODS,
} from './http-idempotency-route-inventory';

/**
 * Baseline de transicao para IDEM-02. `LEGACY` nao significa aprovado: torna
 * a divida exata e impede que uma nova mutacao entre silenciosamente. Cada
 * familia migrada reduz legacy e atualiza este checkpoint na mesma revisao.
 */
const EXPECTED_UNSAFE_INVENTORY = {
  total: 229,
  required: 0,
  explicitSkip: 30,
  legacy: 199,
  sha256: '5d3c4dcfcc38a34ac190c74e536f2602d16e1ab7f1ae9e4e2c0fd4f2135ceafd',
} as const;

describe('HTTP idempotency route inventory', () => {
  const allRoutes = collectIdempotencyRoutes(AppModule);
  const unsafe = allRoutes.filter((route) =>
    IDEMPOTENCY_UNSAFE_METHODS.has(route.method),
  );

  it('walks the actual Nest module graph instead of a filesystem approximation', () => {
    expect(allRoutes.length).toBeGreaterThan(300);
    expect(unsafe.length).toBeGreaterThan(200);
  });

  it('never combines required kernel ownership with a skip policy', () => {
    const conflicts = unsafe
      .filter((route) => route.required && route.skip)
      .map((route) => `${route.route} (${route.controller}.${route.handler})`);

    expect(conflicts).toEqual([]);
  });

  it('pins every unsafe route and policy so new mutations require review', () => {
    const signatures = unsafe.map((route) =>
      [
        route.route,
        route.controller,
        route.handler,
        route.required ? 'REQUIRED' : route.skip ? 'EXPLICIT_SKIP' : 'LEGACY',
      ].join('|'),
    );
    const actual = {
      total: unsafe.length,
      required: unsafe.filter((route) => route.required).length,
      explicitSkip: unsafe.filter((route) => route.skip).length,
      legacy: unsafe.filter((route) => !route.required && !route.skip).length,
      sha256: createHash('sha256').update(signatures.join('\n')).digest('hex'),
    };

    expect(actual).toEqual(EXPECTED_UNSAFE_INVENTORY);
  });

  it('keeps every required scope unique to one route', () => {
    const byScope = new Map<string, string[]>();
    for (const route of unsafe) {
      if (!route.required) continue;
      const routes = byScope.get(route.required.scope) ?? [];
      routes.push(route.route);
      byScope.set(route.required.scope, routes);
    }
    const duplicates = [...byScope.entries()].filter(
      ([, routes]) => routes.length > 1,
    );

    expect(duplicates).toEqual([]);
  });
});
