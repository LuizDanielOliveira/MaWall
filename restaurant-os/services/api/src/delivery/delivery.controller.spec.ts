import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { requiredPermissions } from '../testing/controller-metadata';
import { DeliveryController } from './delivery.controller';

describe('DeliveryController permissions', () => {
  const permissionFor = (method: keyof DeliveryController) =>
    requiredPermissions(
      REQUIRED_PERMISSIONS_KEY,
      DeliveryController.prototype,
      method,
    );

  it.each([
    ['overview', 'delivery.view'],
    ['location', 'delivery.view'],
    ['isochrone', 'delivery.view'],
    ['getConfig', 'delivery.view'],
    ['couriers', 'delivery.view'],
    ['courierSummary', 'delivery.view'],
    ['setLocation', 'delivery.config.manage'],
    ['setConfig', 'delivery.config.manage'],
    ['createCourier', 'delivery.courier.manage'],
    ['updateCourier', 'delivery.courier.manage'],
    ['updateCourierStatus', 'delivery.courier.manage'],
    ['quote', 'delivery.create'],
    ['create', 'delivery.create'],
    ['routeOptions', 'delivery.dispatch'],
    ['assign', 'delivery.assign'],
    ['dispatch', 'delivery.dispatch'],
    ['deliver', 'delivery.deliver'],
    ['confirmReturn', 'delivery.return'],
    ['optimize', 'delivery.dispatch'],
  ] as Array<[keyof DeliveryController, string]>)(
    '%s requires %s',
    (method, permission) => {
      expect(permissionFor(method)).toEqual([permission]);
    },
  );

  it('does not grant delivery commands through generic order/report permissions', () => {
    const forbiddenAliases = new Set(['order.create', 'report.view']);
    const methods = Object.getOwnPropertyNames(DeliveryController.prototype)
      .filter((name) => name !== 'constructor' && name !== 'branch')
      .map((name) => name as keyof DeliveryController);

    for (const method of methods) {
      expect(
        permissionFor(method)?.some((key) => forbiddenAliases.has(key)),
      ).toBe(false);
    }
  });
});
