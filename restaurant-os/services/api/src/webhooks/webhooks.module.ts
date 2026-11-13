import { Module } from '@nestjs/common';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { AuthModule } from '../auth/auth.module';
import { CommercialModule } from '../commercial/commercial.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { SecretsModule } from '../secrets/secrets.module';
import { WebhookDeliveryService } from './webhook-delivery.service';
import { WebhookEndpointsController } from './webhook-endpoints.controller';
import { WebhookHttpClient } from './webhook-http.client';
import {
  IntegrationProviderWebhookController,
  IntegrationWebhookManagementController,
} from './integration-provider-webhook.controller';
import { IntegrationProviderWebhookService } from './integration-provider-webhook.service';
import { IfoodPartnerWebhookController } from './ifood-partner-webhook.controller';
import { IfoodPartnerWebhookService } from './ifood-partner-webhook.service';
import { NinetyNineFoodWebhookController } from './ninetynine-food-webhook.controller';
import { NinetyNineFoodWebhookService } from './ninetynine-food-webhook.service';
import { WebhookEventEffectRegistrar } from './webhook-event-effect.registrar';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';

@Module({
  imports: [AuthModule, CommercialModule, IntegrationsModule, SecretsModule],
  controllers: [
    WebhookEndpointsController,
    IntegrationProviderWebhookController,
    IntegrationWebhookManagementController,
    IfoodPartnerWebhookController,
    NinetyNineFoodWebhookController,
  ],
  providers: [
    ReleaseCapabilityGuard,
    OpaqueCursorCodec,
    WebhookDeliveryService,
    WebhookHttpClient,
    IntegrationProviderWebhookService,
    IfoodPartnerWebhookService,
    NinetyNineFoodWebhookService,
    WebhookEventEffectRegistrar,
  ],
  exports: [WebhookDeliveryService],
})
export class WebhooksModule {}
