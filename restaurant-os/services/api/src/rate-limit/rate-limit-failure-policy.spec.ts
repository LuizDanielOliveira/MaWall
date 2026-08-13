import { AuthController } from '../auth/auth.controller';
import { ChannelOrdersController } from '../integrations/channel-orders.controller';
import { OrdersController } from '../orders/orders.controller';
import { PublicOrderInboxController } from '../public-store/public-order-inbox.controller';
import { PublicStoreController } from '../public-store/public-store.controller';
import { PagSeguroWebhookController } from '../payments/pagseguro-webhook.controller';
import { RATE_LIMIT_FAILURE_MODE_KEY } from './rate-limit-failure-policy.decorator';

function failureMode(controller: { prototype: object }, handler: string) {
  const prototype = controller.prototype as Record<string, unknown>;
  const methodMode: unknown = Reflect.getMetadata(
    RATE_LIMIT_FAILURE_MODE_KEY,
    prototype[handler] as object,
  );
  if (methodMode !== undefined) return methodMode;
  const classMode: unknown = Reflect.getMetadata(
    RATE_LIMIT_FAILURE_MODE_KEY,
    controller,
  );
  return classMode;
}

describe('rate-limit dependency failure policy', () => {
  it.each([
    'requestPasswordReset',
    'completeAccountAction',
    'login',
    'completeMfaLogin',
    'startMfaEnrollment',
    'confirmMfaEnrollment',
    'stepUp',
    'regenerateRecoveryCodes',
    'disableMfa',
    'impersonate',
    'refresh',
  ])('fails closed for auth mutation %s', (handler) => {
    expect(failureMode(AuthController, handler)).toBe('closed');
  });

  it.each(['mfaStatus', 'logout', 'me'])(
    'allows the explicitly non-amplifying auth route %s to degrade',
    (handler) => {
      expect(failureMode(AuthController, handler)).toBe('degraded');
    },
  );

  it.each([
    'createDirect',
    'create',
    'addItem',
    'updateItem',
    'cancelItem',
    'send',
    'cancel',
  ])('fails closed for order mutation %s', (handler) => {
    expect(failureMode(OrdersController, handler)).toBe('closed');
  });

  it.each(['quote', 'create', 'cancel'])(
    'fails closed for public order surface %s',
    (handler) => {
      expect(failureMode(PublicStoreController, handler)).toBe('closed');
    },
  );

  it.each(['accept', 'reject'])(
    'fails closed for public inbox mutation %s',
    (handler) => {
      expect(failureMode(PublicOrderInboxController, handler)).toBe('closed');
    },
  );

  it.each([
    'accept',
    'reject',
    'respondDispute',
    'ready',
    'dispatch',
    'validatePickupCode',
    'verifyDeliveryCode',
  ])('fails closed for channel order mutation %s', (handler) => {
    expect(failureMode(ChannelOrdersController, handler)).toBe('closed');
  });

  it('fails closed for the provider-verified PagSeguro callback', () => {
    expect(failureMode(PagSeguroWebhookController, 'receive')).toBe('closed');
  });
});
