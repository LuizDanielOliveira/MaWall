import { Global, Module } from '@nestjs/common';
import { FleetRegistryService } from './fleet-registry.service';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';
import { RequestContextService } from './request-context.service';

@Global()
@Module({
  controllers: [MetricsController],
  // `FleetRegistryService` mora aqui porque este modulo e `@Global` e e
  // importado pelo AppModule — o mesmo AppModule que a API e os quatro workers
  // sobem. E o unico ponto do codigo em que "todo processo deste repositorio"
  // e uma frase verdadeira, e o registro de frota depende exatamente disso.
  providers: [MetricsService, RequestContextService, FleetRegistryService],
  exports: [MetricsService, RequestContextService, FleetRegistryService],
})
export class ObservabilityModule {}
