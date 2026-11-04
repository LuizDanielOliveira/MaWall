import { GUARDS_METADATA, MODULE_METADATA } from '@nestjs/common/constants';
import { BrainController } from '../brain/brain.controller';
import { AiController } from '../core-ai/ai.controller';
import { DeliveryController } from '../delivery/delivery.controller';
import { CatalogCommandResolutionController } from '../integrations/catalog-command-resolution.controller';
import { CatalogPublicationController } from '../integrations/catalog-publication.controller';
import { ChannelMerchantController } from '../integrations/channel-merchant.controller';
import { ChannelOrdersController } from '../integrations/channel-orders.controller';
import { ChannelReviewsController } from '../integrations/channel-reviews.controller';
import { ChannelShippingController } from '../integrations/channel-shipping.controller';
import { IntegrationAuthorityController } from '../integrations/integration-authority.controller';
import { IntegrationProductLinksController } from '../integrations/integration-product-links.controller';
import { IfoodOrdersScopeGuard } from '../integrations/ifood-orders-scope.guard';
import { IntegrationProductionReadinessController } from '../integrations/integration-production-readiness.controller';
import { IntegrationReadinessModule } from '../integrations/integration-readiness.module';
import { IntegrationsPlatformController } from '../integrations/integrations-platform.controller';
import { IntegrationsController } from '../integrations/integrations.controller';
import { WebhookEndpointsController } from '../webhooks/webhook-endpoints.controller';
import { WebhooksModule } from '../webhooks/webhooks.module';
import { handlerOf } from '../testing/controller-metadata';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import {
  ReleaseCapabilityGuard,
  REQUIRED_RELEASE_CAPABILITY,
  type ReleaseCapabilityRequirement,
} from './release-capability.guard';

const ifoodManagementControllers = [
  CatalogCommandResolutionController,
  CatalogPublicationController,
  ChannelMerchantController,
  ChannelReviewsController,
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
  it.each(ifoodManagementControllers)(
    '%p exige gestao iFood sem depender do pacote amplo de integracoes',
    (controller) => {
      expect(requirementOf(controller)).toEqual({
        capability: 'IFOOD_MANAGEMENT_ENABLED',
        aiModes: undefined,
      });
      expect(guardsOf(controller)).toEqual([
        JwtAuthGuard,
        PermissionGuard,
        ReleaseCapabilityGuard,
      ]);
    },
  );

  it('mantem Shipping no pacote amplo bloqueado por INTEGRATION_WRITES_ENABLED', () => {
    expect(requirementOf(ChannelShippingController)).toEqual({
      capability: 'INTEGRATION_WRITES_ENABLED',
      aiModes: undefined,
    });
    expect(guardsOf(ChannelShippingController)).toEqual([
      JwtAuthGuard,
      PermissionGuard,
      ReleaseCapabilityGuard,
    ]);
  });

  it.each([ChannelOrdersController, IntegrationProductLinksController])(
    '%p exige o gate do piloto Orders sem liberar o pacote amplo',
    (controller) => {
      expect(requirementOf(controller)).toEqual({
        capability: 'IFOOD_ORDERS_ENABLED',
        aiModes: undefined,
      });
      expect(guardsOf(controller)).toEqual([
        JwtAuthGuard,
        PermissionGuard,
        ReleaseCapabilityGuard,
        ...(controller === ChannelOrdersController
          ? [IfoodOrdersScopeGuard]
          : []),
      ]);
    },
  );

  it('permite a matriz da conexao em Orders ou gestao mantendo autenticacao e permissoes', () => {
    expect(requirementOf(IntegrationAuthorityController)).toEqual({
      capability: 'IFOOD_CONNECTION_MANAGEMENT',
      aiModes: undefined,
    });
    expect(guardsOf(IntegrationAuthorityController)).toEqual([
      JwtAuthGuard,
      PermissionGuard,
      ReleaseCapabilityGuard,
    ]);
    for (const [method, permission] of [
      ['find', 'settings.view'],
      ['save', 'settings.manage'],
    ] as const) {
      const handler = handlerOf(
        IntegrationAuthorityController.prototype,
        method,
      );
      expect(requirementOf(handler)).toBeUndefined();
      expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
        permission,
      ]);
    }
  });

  it('resolve incerteza de Catalog somente com permissao de produto, configuracao e MFA recente', () => {
    const list = handlerOf(
      CatalogCommandResolutionController.prototype,
      'list',
    );
    expect(requirementOf(list)).toBeUndefined();
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, list)).toEqual([
      'settings.manage',
      'product.view',
    ]);
    expect(guardsOf(list)).toEqual([]);

    const resolve = handlerOf(
      CatalogCommandResolutionController.prototype,
      'resolve',
    );
    expect(requirementOf(resolve)).toBeUndefined();
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, resolve)).toEqual([
      'settings.manage',
      'product.manage',
    ]);
    expect(guardsOf(resolve)).toEqual([StepUpGuard]);
  });

  it('permite preparar a conexao com autenticacao, permissao e MFA sem abrir a operacao', () => {
    expect(requirementOf(IntegrationsController)).toBeUndefined();
    expect(guardsOf(IntegrationsController)).toEqual([
      JwtAuthGuard,
      PermissionGuard,
    ]);
    expect(
      Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, IntegrationsController),
    ).toEqual(['settings.manage']);
    for (const method of [
      'createManagedIfoodConnection',
      'registerSecret',
      'create',
      'update',
      'test',
    ] as const) {
      const handler = handlerOf(IntegrationsController.prototype, method);
      expect(requirementOf(handler)).toBeUndefined();
      expect(guardsOf(handler)).toEqual([StepUpGuard]);
    }
    for (const method of [
      'changeAdapterVersion',
      'replay',
      'reconcile',
      'applyMappingSuggestions',
      'mapIssue',
    ] as const) {
      const handler = handlerOf(IntegrationsController.prototype, method);
      expect(requirementOf(handler)).toEqual({
        capability: 'INTEGRATION_WRITES_ENABLED',
        aiModes: undefined,
      });
      expect(guardsOf(handler)).toContain(ReleaseCapabilityGuard);
    }
    const synchronize = handlerOf(
      IntegrationsController.prototype,
      'synchronize',
    );
    expect(requirementOf(synchronize)).toEqual({
      capability: 'IFOOD_ORDERS_ENABLED',
      aiModes: undefined,
    });
    expect(guardsOf(synchronize)).toContain(ReleaseCapabilityGuard);
  });

  it('vincula item do iFood no piloto so com MFA recente nas escritas', () => {
    // O vinculo decide qual produto sai na comanda e na conta do pedido do
    // iFood: gravar e desfazer pedem MFA; ler, nao. Mapear pendencia e
    // aplicar sugestoes continuam no pacote amplo (caso acima).
    expect(
      Reflect.getMetadata(
        REQUIRED_PERMISSIONS_KEY,
        IntegrationProductLinksController,
      ),
    ).toEqual(['settings.manage']);
    expect(
      guardsOf(handlerOf(IntegrationProductLinksController.prototype, 'list')),
    ).toEqual([]);
    for (const method of ['save', 'unlink'] as const) {
      const handler = handlerOf(
        IntegrationProductLinksController.prototype,
        method,
      );
      expect(requirementOf(handler)).toBeUndefined();
      expect(guardsOf(handler)).toEqual([StepUpGuard]);
    }
  });

  it('mantem preparo e revogacao pela plataforma exclusivos ao superadmin com MFA', () => {
    expect(requirementOf(IntegrationsPlatformController)).toBeUndefined();
    expect(guardsOf(IntegrationsPlatformController)).toEqual([
      JwtAuthGuard,
      SuperAdminGuard,
    ]);
    for (const method of [
      'grantIfoodOrders',
      'renewAllIfoodOrders',
      'revokeIfoodOrders',
      'importEnvironmentSecret',
    ] as const) {
      const handler = handlerOf(
        IntegrationsPlatformController.prototype,
        method,
      );
      expect(requirementOf(handler)).toBeUndefined();
      expect(guardsOf(handler)).toEqual([StepUpGuard]);
    }
    // O quadro dos grants (25/09/2026) so le: superadmin, sem MFA recente e
    // sem parede de release, como a saude de dados ao lado.
    const overview = handlerOf(
      IntegrationsPlatformController.prototype,
      'ifoodProductionGrants',
    );
    expect(requirementOf(overview)).toBeUndefined();
    expect(guardsOf(overview)).toEqual([]);
  });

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
      // `confirm` (10/10/2026) e leitura mais acao preparada que uma pessoa
      // confirma; off e shadow continuam fora.
      expect(requirementOf(controller)).toEqual({
        capability: 'AI_MODE',
        aiModes: ['read-only', 'confirm', 'autonomous'],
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
