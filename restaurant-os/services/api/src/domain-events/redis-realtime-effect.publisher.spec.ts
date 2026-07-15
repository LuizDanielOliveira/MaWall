import { realtimePermissionsForEvent } from './redis-realtime-effect.publisher';

describe('realtime integration event routing', () => {
  it.each([
    ['order.created', ['order.view']],
    ['payment.confirmed', ['bill.view', 'cash_register.view']],
    ['stock.adjusted', ['inventory.view']],
    ['operational_alert.created', ['alert.view']],
    ['table.updated', ['table.view']],
  ])('roteia %s para permissoes minimas', (event, expected) => {
    expect(realtimePermissionsForEvent(event)).toEqual(expected);
  });

  it('usa a sala da filial para eventos sem mapeamento', () => {
    expect(realtimePermissionsForEvent('custom.changed')).toEqual([]);
  });
});
