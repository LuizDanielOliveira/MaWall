import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SettingsModule } from '../settings/settings.module';
import { DomainEventsModule } from '../domain-events/domain-events.module';
import { EdgePrintModule } from '../edge-print/edge-print.module';
import { IfoodMisuseMetricsModule } from '../integrations/ifood-misuse-metrics.module';
import { SecretsModule } from '../secrets/secrets.module';
import { AlertDeliveryService } from './alert-delivery.service';
import { WebPushTransport } from './alert-push.transport';
import { AlertsEngineService } from './alerts-engine.service';
import { OperationalAlertsController } from './operational-alerts.controller';
import { OperationalAlertsService } from './operational-alerts.service';
import { PublicStorefrontFloodService } from './public-storefront-flood.service';
import { PushSubscriptionController } from './push-subscription.controller';

@Module({
  // DomainEventsModule entra por causa de `checkIdempotencyPressure`: o motor
  // precisa ler quantos comandos ambiguos a conta acumulou para avisar ANTES de
  // o teto recusar registro de pagamento.
  // IfoodMisuseMetricsModule entra por causa de `checkIfoodApiMisuse`: o
  // motor le o retrato de uso da API do iFood (gravador + espelho) para avisar
  // antes de o parceiro bloquear a integracao. E um modulo minusculo, sem
  // dependencia de volta — importar o IntegrationsModule inteiro seria ciclo.
  // EdgePrintModule entra por causa de `checkPrintFeedUnattended`: o motor
  // precisa perguntar ao registro de vigia se ainda existe navegador
  // consumindo o feed de impressao. O registro mora no Redis justamente
  // porque quem recebe o batimento (API) e quem pergunta (worker) sao
  // processos diferentes.
  // SecretsModule entra por causa de `checkIfoodGrantExpiry`: para dizer que
  // o grant do iFood nao descreve mais a fonte, o motor le a credencial
  // selada da conexao (com cache por revisao). O modulo e `@Global()` e o
  // AppModule ja o carrega, mas a dependencia e DESTE modulo e fica escrita
  // aqui — a licao de 26/08 (`grafo-de-injecao.spec.ts`).
  imports: [
    AuthModule,
    SettingsModule,
    DomainEventsModule,
    IfoodMisuseMetricsModule,
    EdgePrintModule,
    SecretsModule,
  ],
  controllers: [OperationalAlertsController, PushSubscriptionController],
  providers: [
    OperationalAlertsService,
    AlertsEngineService,
    // O transporte e o servico de entrega SAO do modulo de alertas de proposito:
    // avisar um humano e parte do alerta, nao um anexo opcional. Quando o
    // provedor de e-mail chegar, ele entra aqui como outra implementacao da
    // mesma porta e nada mais muda.
    WebPushTransport,
    AlertDeliveryService,
    // A ponte entre o link publico e a central. Nao e exportado nem chamado por
    // ninguem: ele ASSINA o provider global de sinais no boot. Precisa estar na
    // lista de providers para que o Nest o instancie — um servico que so
    // escuta some do grafo se ninguem o declarar.
    PublicStorefrontFloodService,
  ],
  exports: [
    OperationalAlertsService,
    AlertsEngineService,
    AlertDeliveryService,
    // Exportado para a sonda de saude, e so para ela: `/health/ready` publica o
    // veredito do canal de aviso para que "o restaurante consegue avisar
    // alguem?" tenha resposta sem reiniciar o processo e ler o log do arranque.
    WebPushTransport,
  ],
})
export class OperationalAlertsModule {}
