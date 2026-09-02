import { Global, Module } from '@nestjs/common';
import { FleetHealthObserver } from './fleet-health-observer';
import { FleetRegistryService } from './fleet-registry.service';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';
import { PublicStorefrontSignalsService } from './public-storefront-signals.service';
import { RequestContextService } from './request-context.service';
import { DatabaseObservabilityService } from './database-observability.service';

@Global()
@Module({
  controllers: [MetricsController],
  // `FleetRegistryService` mora aqui porque este modulo e `@Global` e e
  // importado pelo AppModule — o mesmo AppModule que a API e os quatro workers
  // sobem. E o unico ponto do codigo em que "todo processo deste repositorio"
  // e uma frase verdadeira, e o registro de frota depende exatamente disso.
  //
  // `PublicStorefrontSignalsService` mora aqui pela mesma propriedade: quem
  // produz o sinal do link publico vive em `public-store/` e quem transforma o
  // sinal em alerta vive em `operational-alerts/`, e nenhum dos dois modulos
  // importa o outro. Um provider global e a unica costura que nao exige criar
  // uma dependencia circular entre eles.
  //
  // `FleetHealthObserver` publica `dependency_ready{fleet}` por timer, so na
  // API em producao: a serie nao pode depender de alguem chamar
  // `/health/fleet` (ver o arquivo).
  providers: [
    MetricsService,
    RequestContextService,
    FleetRegistryService,
    FleetHealthObserver,
    PublicStorefrontSignalsService,
    DatabaseObservabilityService,
  ],
  exports: [
    MetricsService,
    RequestContextService,
    FleetRegistryService,
    PublicStorefrontSignalsService,
  ],
})
export class ObservabilityModule {}
