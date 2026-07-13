import type { BoundedContext } from './domain-events.types';

const contextTopicMap: Record<BoundedContext, string> = {
  orders: 'orders.v1',
  billing: 'billing.v1',
  'table-sessions': 'table-sessions.v1',
  production: 'production.v1',
  cash: 'cash.v1',
  inventory: 'inventory.v1',
  platform: 'platform.v1',
  realtime: 'realtime.v1',
};

const aggregateContextMap: Record<string, BoundedContext> = {
  Order: 'orders',
  OrderItem: 'orders',
  Bill: 'billing',
  TableSession: 'table-sessions',
  KitchenTicket: 'production',
  BarTicket: 'production',
  CashRegister: 'cash',
  CashMovement: 'cash',
  InventoryMovement: 'inventory',
  StockMovement: 'inventory',
  Tenant: 'platform',
};

const eventPrefixContextMap: Array<[prefix: string, context: BoundedContext]> =
  [
    ['order.', 'orders'],
    ['bill.', 'billing'],
    ['table_session.', 'table-sessions'],
    ['kitchen.', 'production'],
    ['bar.', 'production'],
    ['cash_register.', 'cash'],
    ['cash_movement.', 'cash'],
    ['stock.', 'inventory'],
    ['inventory.', 'inventory'],
    ['tenant.', 'platform'],
  ];

export function topicForEvent(eventType: string, aggregateType: string) {
  const prefixMatch = eventPrefixContextMap.find(([prefix]) =>
    eventType.startsWith(prefix),
  );

  const context =
    prefixMatch?.[1] ?? aggregateContextMap[aggregateType] ?? 'realtime';

  return contextTopicMap[context];
}

export function partitionKeyForEvent(input: {
  tenantId: string;
  branchId?: string | null;
  aggregateType: string;
  aggregateId: string;
}) {
  return [
    input.tenantId,
    input.branchId ?? 'global',
    input.aggregateType,
    input.aggregateId,
  ].join(':');
}
