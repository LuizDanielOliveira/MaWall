import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import { OwnerController } from './owner.controller';
import { OwnerPublicStorePort } from './owner-public-store.port';
import { OwnerReadService } from './owner-read.service';
import { OwnerStoresReader } from './owner-stores.reader';
import { OwnerWriteService } from './owner-write.service';

/**
 * O servidor do app do dono (v2). Dependencias escritas aqui, uma a uma (a
 * licao de `grafo-de-injecao.spec.ts`): o parceiro pelo `IntegrationsModule`
 * (`ChannelMerchantService` exportado), os avisos pelo
 * `OperationalAlertsModule`, o recibo de idempotencia pelo `DomainEventsModule`
 * (global). As pausas da loja online sao do `PublicStoreModule`, que nao as
 * exporta: ver `OwnerPublicStorePort`.
 */
@Module({
  imports: [
    AuthModule,
    DatabaseModule,
    IntegrationsModule,
    OperationalAlertsModule,
  ],
  controllers: [OwnerController],
  providers: [
    OwnerReadService,
    OwnerStoresReader,
    OwnerWriteService,
    OwnerPublicStorePort,
  ],
})
export class OwnerModule {}
