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
  required: 19,
  explicitSkip: 26,
  legacy: 184,
  sha256: 'b2cdaf9b645a413306fba20ccec8dbf8b5790a1213c4a2ed886c0fe94e92b2da',
} as const;

const CRITICAL_COMMAND_ROUTES = {
  'PATCH /orders/:id/cancel': 'order.cancel',
  'PATCH /orders/:id/items/:itemId': 'order.item.update',
  'PATCH /orders/:id/items/:itemId/cancel': 'order.item.cancel',
  'PATCH /orders/:id/send': 'order.send',
  'POST /bills/:id/payments': 'bill.payment.register',
  'POST /bills/:id/payments/:paymentId/reversals': 'bill.payment.reverse',
  'POST /cash-registers/:id/close': 'cash-register.close',
  'POST /cash-registers/:id/movements': 'cash-register.movement.create',
  'POST /cash-registers/:id/reopen': 'cash-register.reopen',
  'POST /cash-registers/open': 'cash-register.open',
  'POST /orders': 'order.create',
  'POST /orders/:id/items': 'order.item.add',
  'POST /orders/direct': 'order.direct.create',
  'POST /public/v1/s/:storeSlug/orders': 'public-order.create',
  'POST /public/v1/s/:storeSlug/t/:trackingToken/cancel': 'public-order.cancel',
  'POST /stock-movements/adjustment': 'stock.adjustment',
  'POST /stock-movements/manual-in': 'stock.manual-in',
  'POST /stock-movements/manual-out': 'stock.manual-out',
  'POST /stock-movements/waste': 'stock.waste',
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

  it('fails if any enabled critical command loses its required policy', () => {
    const actual = Object.fromEntries(
      unsafe
        .filter((route) => route.route in CRITICAL_COMMAND_ROUTES)
        .map((route) => [route.route, route.required?.scope ?? null]),
    );

    expect(actual).toEqual(CRITICAL_COMMAND_ROUTES);
  });
});
