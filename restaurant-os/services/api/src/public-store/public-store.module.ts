import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AntifraudModule } from '../antifraud/antifraud.module';
import { AuditModule } from '../audit/audit.module';
import { CommercialModule } from '../commercial/commercial.module';
import { CouponsModule } from '../coupons/coupons.module';
import { DatabaseModule } from '../database/database.module';
import { RoutingProvider } from '../delivery/routing-provider';
import { OrdersModule } from '../orders/orders.module';
import { PaymentsModule } from '../payments/payments.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { BranchOpeningHoursService } from './branch-opening-hours.service';
import { CheckoutAttemptGuardService } from './checkout-attempt-guard.service';
import { DeliveryQuoteService } from './delivery-quote.service';
import { PublicGeocodingService } from './public-geocoding.service';
import { PublicMenuService } from './public-menu.service';
import { StorefrontFunnelService } from './storefront-funnel.service';
import { StorefrontTelemetryService } from './storefront-telemetry.service';
import { PublicOrderExpiryService } from './public-order-expiry.service';
import { PublicOrderInboxController } from './public-order-inbox.controller';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { PUBLIC_ORDER_RELEASE } from '../payments/public-order-release.port';
import { PUBLIC_ORDER_CHARGE_RECONCILER } from '../payments/public-order-charge-reconciler.port';
import { PaymentChargesService } from '../payments/payment-charges.service';
import { PublicOrderService } from './public-order.service';
import { PublicStoreResolverService } from './public-store-resolver.service';
import { PublicStoreController } from './public-store.controller';
import { PublicStoreGuard } from './public-store.guard';
import { QUOTE_QUOTA_STORE, QuoteQuotaService } from './quote-quota.service';
import { createQuoteQuotaStore } from '../common/quota-window.store';
import { StorefrontAdminController } from './storefront-admin.controller';
import { StorefrontAdminService } from './storefront-admin.service';
import { StoreAccountGate } from './store-account-gate';

/**
 * Storefront público: a superfície anônima e o seu contrapeso autenticado.
 *
 * Os dois controllers vivem no mesmo módulo de propósito. Quem for mexer no
 * caminho anônimo enxerga, no mesmo diretório, o que precisa acontecer do outro
 * lado para o pedido virar comida — e vice-versa.
 */
@Module({
  imports: [
    DatabaseModule,
    RealtimeModule,
    OrdersModule,
    AuditModule,
    // Estorno do pre-pagamento quando o pedido do link e recusado ou expira.
    PaymentsModule,
    // D1: cupom e frete gratis acima de X. Modulo SEM controller de proposito —
    // cupom nao ganha rota anonima propria (seria oraculo de enumeracao); ele
    // entra no `POST /quote` que ja existe e sai dentro do token assinado.
    CouponsModule,
    // Captcha do checkout. Módulo próprio porque a pergunta ("é gente?") não é
    // do storefront: ela vale para qualquer superfície anônima. O que é DO
    // storefront (limite por origem, detecção de recusa em série) fica aqui
    // dentro, em `CheckoutAttemptGuardService`.
    AntifraudModule,
    /*
     * O portao comercial (`PosCoreGate`) entra INTEIRO, e nao copiado. A loja
     * publica precisava responder "esta conta pode receber pedido?" e a unica
     * resposta que nao diverge da do balcao e a que sai do mesmo portao — com
     * as duas falhas-abertas deliberadas dele. Sem este import o container nao
     * resolve `StoreAccountGate` e o boot morre, que e o comportamento desejado
     * e o que `grafo-de-injecao.spec.ts` mede.
     */
    CommercialModule,
  ],
  controllers: [
    PublicStoreController,
    PublicOrderInboxController,
    StorefrontAdminController,
  ],
  providers: [
    PublicStoreResolverService,
    PublicStoreGuard,
    PublicMenuService,
    // Conta visita e le o funil. Ver o cabecalho do servico sobre por que isto
    // nao e uma serie Prometheus rotulada por filial.
    StorefrontFunnelService,
    // O receptor do que a loja conta sobre si mesma: erro nao tratado no
    // celular do cliente, degrau do MEIO do funil (que o servico acima nao
    // enxerga — ele so tem as duas pontas) e a origem do trafego. Registrado
    // aqui e nao so injetado: o controller o declara `@Optional` para nao
    // deixar de subir por causa dele, e sem esta linha a loja rodaria com a
    // telemetria desligada em silencio — que e exatamente o defeito de
    // producao as cegas que esta frente veio fechar.
    StorefrontTelemetryService,
    // C1: quem decide aberto/fechado por HORARIO. A decisao em si vive num
    // modulo puro ao lado; este provider so busca as linhas.
    BranchOpeningHoursService,
    // `RoutingProvider` entra como provider, e não via `DeliveryModule`: ele não
    // tem dependência injetada nenhuma (lê `process.env` direto) e importar o
    // módulo inteiro traria `DeliveryController` — 20 rotas autenticadas —
    // para dentro do grafo do storefront público sem necessidade.
    RoutingProvider,
    PublicGeocodingService,
    DeliveryQuoteService,
    // O contador do teto agregado. Fabricado aqui, e nao dentro do serviço,
    // para que o teste construa o serviço com a contagem em memória sem
    // precisar de Redis nem de container.
    {
      provide: QUOTE_QUOTA_STORE,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => createQuoteQuotaStore(config),
    },
    QuoteQuotaService,
    // Antifraude do checkout: teto de tentativa de pagamento por origem e
    // detector de recusa em série. Reusa o MESMO `QUOTE_QUOTA_STORE` acima —
    // um segundo contador atômico significaria repetir o script Lua, o
    // fallback degradado e a memoização de conexão, e é assim que dois limites
    // do mesmo sistema divergem quando o Redis pisca.
    CheckoutAttemptGuardService,
    PublicOrderService,
    PublicOrderInboxService,
    /*
     * A PORTA DE LIBERACAO, apontada para o inbox que ja esta no grafo.
     *
     * `useExisting` e nao `useClass`: precisa ser a MESMA instancia que o hub
     * de pagamentos recebe em `onModuleInit`. Duas instancias entregariam o
     * mesmo pedido por dois caminhos que nao se enxergam, e o CAS de
     * `releaseAfterPayment` protege o banco mas nao protege o operador de
     * receber dois avisos.
     *
     * Quem consome e `PublicOrderExpiryService`, para a varredura de reparo.
     * Ele pede a INTERFACE por token em vez de injetar a classe: o inbox
     * arrasta `PaymentChargesService`, `DirectOrderService` e o roteirizador
     * atras dele, e um job de varredura nao precisa de nada disso no tipo.
     */
    {
      provide: PUBLIC_ORDER_RELEASE,
      useExisting: PublicOrderInboxService,
    },
    /*
     * QUEM RECONSULTA UMA COBRANCA PRESA (cartao OU Pix) — ver
     * `PublicOrderChargeReconciler`.
     *
     * `useExisting` e nao `useClass`, mesma razao do token acima: precisa ser a
     * MESMA instancia que o resto do processo usa, senao a varredura liquidaria
     * contra um segundo `PaymentChargesService` com estado proprio.
     *
     * `PaymentChargesService` vem de `PaymentsModule`, que este modulo ja
     * importa — entao aqui nao ha dependencia nova, so um nome para a que ja
     * existia.
     */
    {
      provide: PUBLIC_ORDER_CHARGE_RECONCILER,
      useExisting: PaymentChargesService,
    },
    PublicOrderExpiryService,
    StorefrontAdminService,
    /*
     * O PORTAO DA CONTA DO RESTAURANTE. Registrado e nao so injetado: o
     * controller o declara com default permissivo para nao quebrar os specs que
     * o constroem por posicao, e sem esta linha a loja rodaria em producao com
     * a checagem desligada em silencio — que e exatamente a forma do defeito
     * que esta frente veio fechar.
     */
    StoreAccountGate,
  ],
  // A varredura de expiração roda no worker, e o worker vive em
  // `BackgroundJobsModule`. É o único provider exportado: o resto do módulo
  // continua sem superfície para fora.
  exports: [PublicOrderExpiryService],
})
export class PublicStoreModule {}
