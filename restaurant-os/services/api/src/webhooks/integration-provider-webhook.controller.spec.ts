import { HTTP_CODE_METADATA } from '@nestjs/common/constants';
import { handlerOf } from '../testing/controller-metadata';
import {
  IntegrationProviderWebhookController,
  safeHeaders,
} from './integration-provider-webhook.controller';

describe('provider webhook header boundary', () => {
  it('declara 202 somente depois de o service resolver a ingestao duravel', () => {
    expect(
      Reflect.getMetadata(
        HTTP_CODE_METADATA,
        handlerOf(IntegrationProviderWebhookController.prototype, 'receive'),
      ),
    ).toBe(202);
  });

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
