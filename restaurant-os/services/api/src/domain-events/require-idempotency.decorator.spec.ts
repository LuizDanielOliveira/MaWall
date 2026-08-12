import 'reflect-metadata';
import {
  REQUIRE_IDEMPOTENCY,
  RequireIdempotency,
  type RequiredIdempotencyPolicy,
} from './require-idempotency.decorator';

describe('@RequireIdempotency', () => {
  it('stores a normalized immutable command policy', () => {
    class Controller {
      action() {
        return undefined;
      }
    }
    const descriptor = Object.getOwnPropertyDescriptor(
      Controller.prototype,
      'action',
    );
    if (!descriptor) throw new Error('missing descriptor');
    RequireIdempotency({
      scope: '  order.create  ',
      unorderedArrayPaths: ['/items/*/modifierIds'],
    })(Controller.prototype, 'action', descriptor);

    const policy = Reflect.getMetadata(
      REQUIRE_IDEMPOTENCY,
      Controller.prototype.action,
    ) as RequiredIdempotencyPolicy;
    expect(policy).toEqual({
      scope: 'order.create',
      receiptVersion: 1,
      unorderedArrayPaths: ['/items/*/modifierIds'],
    });
  });

  it.each(['', 'Bill.Pay', 'user:123:order', 'ab'])(
    'rejects unstable scope %p',
    (scope) => {
      expect(() => RequireIdempotency({ scope })).toThrow(
        'Escopo idempotente deve ser estavel',
      );
    },
  );
});
