import { Global, Module } from '@nestjs/common';
import { FleetHealthObserver } from './fleet-health-observer';
import { FleetRegistryService } from './fleet-registry.service';
import { MetricsController } from './metrics.controller';
import { MetricsService } from './metrics.service';
import { RumController } from './rum.controller';
import { PublicStorefrontSignalsService } from './public-storefront-signals.service';
import { RequestContextService } from './request-context.service';
import { DatabaseObservabilityService } from './database-observability.service';
import { ClientIpTrustObserver } from './client-ip-trust.observer';

@Global()
@Module({
  // `RumController` mora aqui, e nao em `public-store/`, porque metade do que
  // ele mede e o PAINEL: o beacon da loja e escopado por slug pelo
  // `PublicStoreGuard`, e o aparelho do garcom nao tem slug nenhum. A rota
  // nasce ao lado de quem publica o resultado dela — o proprio `/metrics`.
  controllers: [MetricsController, RumController],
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
    // Onda R1 (c3): a medida do IP real do cliente, lida pelo painel da loja.
    ClientIpTrustObserver,
  ],
  exports: [
    MetricsService,
    RequestContextService,
    FleetRegistryService,
    PublicStorefrontSignalsService,
    ClientIpTrustObserver,
  ],
})
export class ObservabilityModule {}
