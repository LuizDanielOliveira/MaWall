import { Module } from '@nestjs/common';
import { IntegrationsModule } from './integrations.module';
import { IntegrationProductionReadinessController } from './integration-production-readiness.controller';
import { IntegrationProductionReadinessService } from './integration-production-readiness.service';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';

/**
 * Modulo PROPRIO, separado do `IntegrationsModule`, para que a tela de
 * prontidao nao precise abrir aquele arquivo — ele ja concentra adapters,
 * sincronizacao, catalogo e comandos, e cada controller novo pendurado la
 * aumenta a chance de um merge desfazer o de outra pessoa.
 *
 * Importa `IntegrationsModule` apenas pelo `AdapterRegistryService`: as
 * capacidades do checklist saem do adapter REGISTRADO, nao de uma lista
 * escrita a mao. `PrismaService` vem do `DatabaseModule`, que e global.
 */
@Module({
  imports: [IntegrationsModule],
  controllers: [IntegrationProductionReadinessController],
  providers: [IntegrationProductionReadinessService, ReleaseCapabilityGuard],
  exports: [IntegrationProductionReadinessService],
})
export class IntegrationReadinessModule {}
