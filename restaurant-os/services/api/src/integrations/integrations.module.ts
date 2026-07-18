import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { SecretsModule } from '../secrets/secrets.module';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CommercialModule } from '../commercial/commercial.module';
import {
  AdapterRegistryService,
  INTEGRATION_ADAPTERS,
} from './adapter-registry.service';
import { CsvBrPosAdapter } from './adapters/csv-br-pos.adapter';
import { FixtureBrPosAdapter } from './adapters/fixture-br-pos.adapter';
import { IfoodAdapter } from './adapters/ifood.adapter';
import { NuvemFiscalAdapter } from './adapters/nuvem-fiscal.adapter';
import { FetchHttpTransport } from './adapters/fetch-http.transport';
import {
  INTEGRATION_HTTP_TRANSPORT,
  INTEGRATION_SECRET_RESOLVER,
} from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationReconciliationService } from './integration-reconciliation.service';
import { IntegrationSyncService } from './integration-sync.service';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsPlatformController } from './integrations-platform.controller';

@Module({
  imports: [SecretsModule, CommercialModule],
  controllers: [IntegrationsController, IntegrationsPlatformController],
  providers: [
    SuperAdminGuard,
    FixtureBrPosAdapter,
    CsvBrPosAdapter,
    NuvemFiscalAdapter,
    IfoodAdapter,
    {
      provide: INTEGRATION_ADAPTERS,
      inject: [
        ConfigService,
        FixtureBrPosAdapter,
        CsvBrPosAdapter,
        NuvemFiscalAdapter,
        IfoodAdapter,
      ],
      useFactory: (
        config: ConfigService,
        fixture: FixtureBrPosAdapter,
        _csv: CsvBrPosAdapter,
        nuvemFiscal: NuvemFiscalAdapter,
        ifood: IfoodAdapter,
      ) =>
        selectIntegrationAdapters(
          config.get<string>('NODE_ENV', 'development'),
          fixture,
          nuvemFiscal,
          ifood,
        ),
    },
    AdapterRegistryService,
    IntegrationConnectionsService,
    IntegrationSyncService,
    IntegrationReconciliationService,
    {
      provide: INTEGRATION_SECRET_RESOLVER,
      useExisting: SecretResolverService,
    },
    {
      provide: INTEGRATION_HTTP_TRANSPORT,
      useClass: FetchHttpTransport,
    },
  ],
  exports: [
    AdapterRegistryService,
    IntegrationConnectionsService,
    IntegrationSyncService,
    IntegrationReconciliationService,
  ],
})
export class IntegrationsModule {}

export function selectIntegrationAdapters(
  nodeEnv: string,
  fixture: FixtureBrPosAdapter,
  nuvemFiscal: NuvemFiscalAdapter,
  ifood: IfoodAdapter,
) {
  // Fixture data must never be capable of satisfying a production baseline.
  // CSV remains unadvertised until a production-safe source loader is bound.
  return nodeEnv === 'production'
    ? [nuvemFiscal, ifood]
    : [fixture, nuvemFiscal, ifood];
}
