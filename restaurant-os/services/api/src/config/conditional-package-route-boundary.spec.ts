import { GUARDS_METADATA, MODULE_METADATA } from '@nestjs/common/constants';
import { BrainController } from '../brain/brain.controller';
import { AiController } from '../core-ai/ai.controller';
import { DeliveryController } from '../delivery/delivery.controller';
import { CatalogPublicationController } from '../integrations/catalog-publication.controller';
import { ChannelMerchantController } from '../integrations/channel-merchant.controller';
import { ChannelOrdersController } from '../integrations/channel-orders.controller';
import { ChannelReviewsController } from '../integrations/channel-reviews.controller';
import { ChannelShippingController } from '../integrations/channel-shipping.controller';
import { IntegrationAuthorityController } from '../integrations/integration-authority.controller';
import { IntegrationProductionReadinessController } from '../integrations/integration-production-readiness.controller';
import { IntegrationReadinessModule } from '../integrations/integration-readiness.module';
import { IntegrationsPlatformController } from '../integrations/integrations-platform.controller';
import { IntegrationsController } from '../integrations/integrations.controller';
import { WebhookEndpointsController } from '../webhooks/webhook-endpoints.controller';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { handlerOf } from '../testing/controller-metadata';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import {
  ReleaseCapabilityGuard,
  REQUIRED_RELEASE_CAPABILITY,
  type ReleaseCapabilityRequirement,
} from './release-capability.guard';

const integrationControllers = [
  IntegrationsController,
  IntegrationsPlatformController,
  ChannelOrdersController,
  CatalogPublicationController,
  ChannelMerchantController,
  ChannelReviewsController,
  ChannelShippingController,
  IntegrationAuthorityController,
] as const;

describe('conditional package route boundary', () => {
  it('permite diagnostico de prontidao sem abrir escrita ou leitura anonima', () => {
    const controller = IntegrationProductionReadinessController;
    expect(requirementOf(controller)).toBeUndefined();
    expect(guardsOf(controller)).toEqual([JwtAuthGuard, PermissionGuard]);
    expect(
      Reflect.getMetadata(
        REQUIRED_PERMISSIONS_KEY,
        handlerOf(controller.prototype, 'get'),
      ),
    ).toEqual(['settings.view']);
  });
  it.each(integrationControllers)(
    '%p desaparece junto com INTEGRATION_WRITES_ENABLED',
    (controller) => {
      expect(requirementOf(controller)).toEqual({
        capability: 'INTEGRATION_WRITES_ENABLED',
        aiModes: undefined,
      });
      expect(guardsOf(controller)).toContain(ReleaseCapabilityGuard);
    },
  );

  it('fecha toda a central de delivery no gate global', () => {
    expect(requirementOf(DeliveryController)).toEqual({
      capability: 'DELIVERY_ENABLED',
      aiModes: undefined,
    });
    expect(guardsOf(DeliveryController)).toContain(ReleaseCapabilityGuard);
  });

  it.each([AiController, BrainController])(
    '%p nao fica interativo em off/shadow',
    (controller) => {
      expect(requirementOf(controller)).toEqual({
        capability: 'AI_MODE',
        aiModes: ['read-only', 'autonomous'],
      });
      expect(guardsOf(controller)).toContain(ReleaseCapabilityGuard);
    },
  );

  it.each(['create', 'update', 'rotateSigningSecret', 'replay'] as const)(
    'fecha a mutacao outbound WebhookEndpointsController.%s sem ocultar a leitura',
    (method) => {
      const handler = handlerOf(WebhookEndpointsController.prototype, method);
      expect(requirementOf(handler)).toEqual({
        capability: 'INTEGRATION_WRITES_ENABLED',
        aiModes: undefined,
      });
      expect(guardsOf(handler)).toContain(ReleaseCapabilityGuard);
    },
  );

  it.each(['list', 'listDeliveries'] as const)(
    'mantem a leitura administrativa WebhookEndpointsController.%s sem guard de escrita',
    (method) => {
      const handler = handlerOf(WebhookEndpointsController.prototype, method);
      expect(requirementOf(handler)).toBeUndefined();
      expect(guardsOf(handler)).not.toContain(ReleaseCapabilityGuard);
    },
  );

  it('registra o guard no modulo que monta as rotas outbound', () => {
    expect(
      (Reflect.getMetadata(MODULE_METADATA.PROVIDERS, WebhooksModule) ??
        []) as unknown[],
    ).toContain(ReleaseCapabilityGuard);
  });

  it('registra o guard no modulo separado de prontidao de integracoes', () => {
    expect(
      (Reflect.getMetadata(
        MODULE_METADATA.PROVIDERS,
        IntegrationReadinessModule,
      ) ?? []) as unknown[],
    ).toContain(ReleaseCapabilityGuard);
  });
});

function requirementOf(controller: object) {
  return Reflect.getMetadata(REQUIRED_RELEASE_CAPABILITY, controller) as
    ReleaseCapabilityRequirement | undefined;
}

function guardsOf(controller: object): unknown[] {
  return (Reflect.getMetadata(GUARDS_METADATA, controller) as unknown[]) ?? [];
}
