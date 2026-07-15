import type { Request } from 'express';
import { safeHeaders } from './integration-provider-webhook.controller';

describe('provider webhook header boundary', () => {
  it('encaminha somente metadados públicos permitidos ao adapter', () => {
    const result = safeHeaders({
      authorization: 'Bearer secret',
      cookie: 'session=secret',
      'x-restaurant-os-signature': 'v1=secret',
      'x-provider-event-type': 'order.updated',
      'content-type': 'application/json',
    });

    expect(result).toEqual({
      'content-type': 'application/json',
      'x-provider-event-type': 'order.updated',
    });
  });
});
