import {
  isPublicWebhookEventType,
  mapPublicWebhookPayload,
} from './public-webhook-events';

describe('public webhook event catalog', () => {
  it('rejeita eventos internos e versões não publicadas', () => {
    expect(isPublicWebhookEventType('ai.action.succeeded')).toBe(false);
    expect(
      mapPublicWebhookPayload({
        eventType: 'order.created',
        eventVersion: 2,
        payload: { orderId: 'order-1' },
      }),
    ).toBeNull();
  });

  it('minimiza payload e remove PII, texto livre e objetos internos', () => {
    expect(
      mapPublicWebhookPayload({
        eventType: 'table_session.opened',
        eventVersion: 1,
        payload: {
          tableSessionId: 'session-1',
          tableId: 'table-1',
          tableCode: 'A-01',
          partySize: 4,
          customerId: 'customer-secret',
          waiterId: 'user-secret',
          note: 'texto livre',
          internal: { any: 'value' },
        },
      }),
    ).toEqual({
      tableSessionId: 'session-1',
      tableId: 'table-1',
      tableCode: 'A-01',
      partySize: 4,
    });
  });

  it('não encaminha motivo livre de cancelamento', () => {
    expect(
      mapPublicWebhookPayload({
        eventType: 'order.cancelled',
        eventVersion: 1,
        payload: {
          orderId: 'order-1',
          tableSessionId: 'session-1',
          status: 'CANCELLED',
          reason: 'cliente informou dado pessoal',
          itemIds: ['item-1'],
        },
      }),
    ).toEqual({
      orderId: 'order-1',
      tableSessionId: 'session-1',
      status: 'CANCELLED',
    });
  });
});
