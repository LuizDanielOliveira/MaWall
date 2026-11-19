import { Module } from '@nestjs/common';
import { PublicOrderFiscalController } from './public-order-fiscal.controller';
import { PublicOrderFiscalService } from './public-order-fiscal.service';
import { MailModule } from '../mail/mail.module';
import { PublicCustomerPasswordController } from './customer/public-customer-password.controller';
import { StoreCustomerPasswordService } from './customer/store-customer-password.service';
import { CustomerRegistrationCapService } from './customer/customer-registration-cap';
import { StoreCustomerDeviceSessionService } from './customer/store-customer-device-session.service';
import { PublicCustomerWalletController } from './customer/public-customer-wallet.controller';
import { StoreCustomerWalletService } from './customer/store-customer-wallet.service';
import { ConfigService } from '@nestjs/config';
import { AntifraudModule } from '../antifraud/antifraud.module';
import { AuditModule } from '../audit/audit.module';
import { InventoryModule } from '../inventory/inventory.module';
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
import { PublicBranchesService } from './public-branches.service';
import { PublicCatalogController } from './public-catalog.controller';
import { PublicOrderProtocolGuard } from './public-order-protocol.guard';
import { PublicOrderContextService } from './public-order-context.service';
import { PublicOrderReceiptController } from './public-order-receipt.controller';
import { PublicStoreVitrineService } from './public-store-vitrine.service';
import { StorefrontBrandsController } from './storefront-brands.controller';
import { BrandSeparationService } from './brand-separation.service';
import { StorefrontBrandsService } from './storefront-brands.service';
import { StorefrontStoresController } from './storefront-stores.controller';
import { StorefrontStoresService } from './storefront-stores.service';
import { StorefrontBannersController } from './storefront-banners.controller';
import { StorefrontBannersService } from './storefront-banners.service';
import { StorefrontStoriesController } from './storefront-stories.controller';
import { StorefrontStoriesService } from './storefront-stories.service';
// Loja App v5 / B3: avaliacoes, clube de pontos, enriquecimento do
// acompanhamento e o mapa estatico. Todos em arquivos proprios (D24).
import { LOYALTY_SUMMARY_PROVIDER } from './customer/loyalty-summary.provider';
import { LoyaltyAdminController } from './loyalty/loyalty-admin.controller';
import { LoyaltyService } from './loyalty/loyalty.service';
import { PublicLoyaltyController } from './loyalty/public-loyalty.controller';
import { PublicReviewController } from './reviews/public-review.controller';
import { ReviewsAdminController } from './reviews/reviews-admin.controller';
import { StoreOrderReviewService } from './reviews/store-order-review.service';
import { TrackingMapService } from './tracking-map';
import { TrackingV5EnrichmentService } from './tracking-v5-enrichment.service';
// Loja App v5 (onda 1b/B2): a conta do cliente da loja — OTP, sessao, perfil,
// enderecos, "meus pedidos", os direitos do titular e o relogio de
// anonimizacao. O modulo de mensagem (codigo por WhatsApp/SMS) e o de
// clientes (`DataSubjectService`, a unica escrita LGPD fora deste diretorio)
// entram por import.
import { CustomersModule } from '../customers/customers.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { MessagingModule } from '../messaging/messaging.module';
import { PublicCustomerController } from './customer/public-customer.controller';
import { StoreCustomerAccountThrottleGuard } from './customer/store-customer-account-throttle.guard';
import { StoreCustomerAccountService } from './customer/store-customer-account.service';
import { StoreCustomerAddressService } from './customer/store-customer-address.service';
import { StoreCustomerAdminController } from './customer/store-customer-admin.controller';
import { StoreCustomerAnonymizeMonitor } from './customer/store-customer-anonymize.monitor';
import { StoreCustomerOrdersService } from './customer/store-customer-orders.service';
import { StoreCustomerOtpService } from './customer/store-customer-otp.service';
import { StoreCustomerInactivityNoticeService } from './customer/store-customer-inactivity-notice.service';
import {
  StoreCustomerGuard,
  StoreCustomerSessionResolver,
} from './customer/store-customer.guard';
// Loja App v5 (onda 1c): o QR da mesa, lado do dono.
import { TableQrAdminController } from './tables/table-qr-admin.controller';
import { TableQrAdminService } from './tables/table-qr-admin.service';
// Onda R1 (c4): as recusas de cupom contadas por cupom, lidas pelo dono.
import { CouponRefusalCountsService } from './coupon-refusal-counts.service';
import { CouponRefusalsController } from './coupon-refusals.controller';
// Loja publica 2.0 (prototipo v7): o convite do meio a meio a dois, efemero
// no Redis (nada no banco).
import { HalfInviteController } from './half-invite.controller';
import { HalfInviteService } from './half-invite.service';

/**
 * Storefront público: a superfície anônima e o seu contrapeso autenticado.
 *
 * Os dois controllers vivem no mesmo módulo de propósito. Quem for mexer no
 * caminho anônimo enxerga, no mesmo diretório, o que precisa acontecer do outro
 * lado para o pedido virar comida — e vice-versa.
 */
@Module({
  imports: [
    MailModule,
    DatabaseModule,
    RealtimeModule,
    OrdersModule,
    AuditModule,
    // Separar uma marca move saldo entre insumos: o alerta de estoque baixo e
    // recalculado pelo mesmo servico das saidas.
    InventoryModule,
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
    /*
     * Loja App v5 (B2). `MessagingModule` e por onde o codigo de login sai
     * (default `noop`, que falha alto — e a capacidade nem resolve `true` sem
     * canal real). `CustomersModule` traz `DataSubjectService`, dono da
     * "branch for accounts" dos direitos do titular: a eliminacao da conta
     * da loja e a MESMA rotina que o relogio de inatividade usa, e ela mora
     * la porque `customers/data-subject.service.ts` e o unico arquivo fora de
     * `public-store/**` autorizado a tocar as tabelas da conta.
     */
    MessagingModule,
    CustomersModule,
    /*
     * Desligar uma marca pode pausar as lojas dela no iFood, e religar pode
     * reabri-las. `StorefrontBrandsService` fala com o parceiro pelas portas
     * que este modulo exporta (conexoes, registry de adapters e kill switch),
     * nao pelo `ChannelMerchantService`, que nao sai de la. Nenhum modulo da
     * cadeia dele importa este aqui (so funcoes puras de `public-store/`), por
     * isso nao ha ciclo. Sem o import as tres portas `@Optional()` resolvem
     * `undefined` e toda loja responde "indisponivel" — com o boot verde.
     */
    IntegrationsModule,
  ],
  controllers: [
    PublicOrderFiscalController,
    PublicCustomerPasswordController,
    PublicCustomerWalletController,
    PublicStoreController,
    PublicOrderReceiptController,
    PublicOrderInboxController,
    StorefrontAdminController,
    // Loja App v5 (onda 1b/B1): o catalogo anonimo da vitrine (filiais irmas,
    // cupons publicos, mesa do QR) e os dois editores de destaque do dono.
    PublicCatalogController,
    StorefrontBannersController,
    StorefrontBrandsController,
    StorefrontStoresController,
    StorefrontStoriesController,
    // B3 (Loja App v5): a avaliacao pelo link, o resgate do clube (Bearer do
    // cliente por cima do PublicStoreGuard) e os dois lados do dono.
    PublicReviewController,
    PublicLoyaltyController,
    ReviewsAdminController,
    LoyaltyAdminController,
    // B2 (Loja App v5): a conta do cliente (OTP, sessao, perfil, enderecos,
    // "meus pedidos") e os direitos do titular sobre ela (`customer.manage`).
    PublicCustomerController,
    StoreCustomerAdminController,
    // 1c (Loja App v5): o QR das mesas, lado do dono — emite/rotaciona e lista
    // hashes. O lado anonimo (`GET /s/:slug/table/:token`) ja esta em
    // `PublicCatalogController`.
    TableQrAdminController,
    // Onda R1 (c4): "por que o cupom nao pegou" — so leitura, branch.manage.
    CouponRefusalsController,
    // Loja publica 2.0 (prototipo v7): o meio a meio a dois — criar, ler e
    // responder o convite. Anonimo atras do PublicStoreGuard.
    HalfInviteController,
  ],
  providers: [
    PublicOrderFiscalService,
    StoreCustomerDeviceSessionService,
    StoreCustomerPasswordService,
    // O teto de cadastro por filial (M1): o cadastro, o envio do pedido e o
    // painel leem o MESMO estado, pelo MESMO `QUOTE_QUOTA_STORE` abaixo.
    CustomerRegistrationCapService,
    StoreCustomerWalletService,
    PublicStoreResolverService,
    PublicOrderProtocolGuard,
    PublicOrderContextService,
    /*
     * A VITRINE v5. Registrados aqui e nao so injetados: o `PublicStoreController`
     * declara `PublicStoreVitrineService` como `@Optional` para os specs por
     * posicao continuarem validos, e sem estas linhas a loja subiria com a
     * vitrine "desligada" em silencio — sem banner, sem filiais irmas e sem
     * clube, e nenhum teste unitario acusaria.
     */
    PublicBranchesService,
    PublicStoreVitrineService,
    StorefrontBannersService,
    StorefrontBrandsService,
    BrandSeparationService,
    StorefrontStoresService,
    StorefrontStoriesService,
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
    /*
     * B3 (Loja App v5). `StoreOrderReviewService` e `LoyaltyService` sao
     * tambem os EXECUTORES dos jobs `store-order-review.redact` e
     * `loyalty.reconcile` (exportados abaixo para o `BackgroundJobsModule`).
     * `TrackingV5EnrichmentService` e a costura que o `track()` do controller
     * recebe como `@Optional()` (ver o cabecalho dele); `TrackingMapService`
     * reusa o MESMO `QUOTE_QUOTA_STORE` para o teto mensal do mapa.
     */
    StoreOrderReviewService,
    LoyaltyService,
    TrackingMapService,
    TrackingV5EnrichmentService,
    /*
     * A TOMADA DO `GET /me` (B2 le por `@Optional()`): o resumo do clube e o
     * proprio `LoyaltyService`. `useExisting`, e nao `useClass`: a MESMA
     * instancia que credita e resgata e a que responde o saldo.
     */
    {
      provide: LOYALTY_SUMMARY_PROVIDER,
      useExisting: LoyaltyService,
    },
    /*
     * B2 (Loja App v5) — a conta do cliente. REGISTRADOS, e nao so injetados:
     * o `PublicStoreController` declara o resolvedor de sessao como
     * `@Optional()` (specs constroem por posicao), e sem esta linha a loja
     * subiria em producao ignorando todo Bearer em silencio — cupom de conta
     * nunca aplicado, ticket nunca ligado a conta, e nenhum teste vermelho.
     *
     * Os dois guards sao providers para o Nest resolver as dependencias
     * deles (`PrismaService`, `Reflector`, `QUOTE_QUOTA_STORE`) no MESMO
     * container. `StoreCustomerOtpService` reusa o `QUOTE_QUOTA_STORE` acima
     * para todos os tetos do codigo — um contador so, um comportamento so
     * quando o Redis pisca. O monitor e o relogio diario da anonimizacao por
     * inatividade (`store-customer.anonymize`), executor declarado em
     * `retention-policy.ts`.
     */
    StoreCustomerSessionResolver,
    StoreCustomerGuard,
    StoreCustomerAccountThrottleGuard,
    StoreCustomerAccountService,
    StoreCustomerAddressService,
    StoreCustomerOrdersService,
    StoreCustomerOtpService,
    StoreCustomerAnonymizeMonitor,
    // Onda R1: o aviso por e-mail antes de apagar a conta com senha parada.
    StoreCustomerInactivityNoticeService,
    // 1c (Loja App v5): emissao/rotacao do QR da mesa (hash no banco, token
    // em claro so na resposta do POST).
    TableQrAdminService,
    /*
     * Onda R1 (c4): o contador de recusas por cupom. Assina o
     * `CouponsService` no boot e conta no MESMO `QUOTE_QUOTA_STORE` acima.
     */
    CouponRefusalCountsService,
    // O convite do meio a meio a dois: Redis com prazo de 30 minutos (memoria
    // so sem Redis configurado). Abre e fecha a propria conexao.
    HalfInviteService,
  ],
  // A varredura de expiração roda no worker, e o worker vive em
  // `BackgroundJobsModule`. É o único provider exportado: o resto do módulo
  // continua sem superfície para fora.
  exports: [
    PublicOrderExpiryService,
    // B3: os executores dos jobs `store-order-review.redact` e
    // `loyalty.reconcile`, que o processor injeta como `@Optional()`.
    StoreOrderReviewService,
    LoyaltyService,
  ],
})
export class PublicStoreModule {}
