import { Module } from '@nestjs/common';
import { PublicOrderProtocolGuard } from './public-store/public-order-protocol.guard';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { PlatformActivityInterceptor } from './realtime/platform-activity.interceptor';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditModule } from './audit/audit.module';
import { PlatformReadAuditInterceptor } from './audit/platform-read-audit.interceptor';
import { AuthModule } from './auth/auth.module';
import { BranchesModule } from './branches/branches.module';
import { validateEnv } from './config/env.schema';
import { DatabaseModule } from './database/database.module';
import { HealthModule } from './health/health.module';
import { TenantsModule } from './tenants/tenants.module';
import { UsersModule } from './users/users.module';
import { CategoriesModule } from './categories/categories.module';
import { KitchenStationsModule } from './kitchen-stations/kitchen-stations.module';
import { ProductsModule } from './products/products.module';
import { FloorMapsModule } from './floor-maps/floor-maps.module';
import { TablesModule } from './tables/tables.module';
import { TableSessionsModule } from './table-sessions/table-sessions.module';
import { OrdersModule } from './orders/orders.module';
import { BarModule } from './bar/bar.module';
import { KitchenModule } from './kitchen/kitchen.module';
import { BillsModule } from './bills/bills.module';
import { PaymentsModule } from './payments/payments.module';
import { RetentionModule } from './data-retention/retention.module';
import { RealtimeModule } from './realtime/realtime.module';
import { ModifierGroupsModule } from './modifier-groups/modifier-groups.module';
import { InventoryModule } from './inventory/inventory.module';
import { CashRegistersModule } from './cash-registers/cash-registers.module';
import { ShiftsModule } from './shifts/shifts.module';
import { CustomersModule } from './customers/customers.module';
import { CouriersModule } from './couriers/couriers.module';
import { ReservationsModule } from './reservations/reservations.module';
import { WaitlistModule } from './waitlist/waitlist.module';
import { RolesModule } from './roles/roles.module';
import { SettingsModule } from './settings/settings.module';
import { ReportsModule } from './reports/reports.module';
import { OperationalAlertsModule } from './operational-alerts/operational-alerts.module';
import { DocumentsModule } from './documents/documents.module';
import { EdgePrintModule } from './edge-print/edge-print.module';
import { AuditLogsModule } from './audit/audit-logs.module';
import { DomainEventsModule } from './domain-events/domain-events.module';
import { HttpIdempotencyInterceptor } from './domain-events/http-idempotency.interceptor';
import { ProjectionsModule } from './projections/projections.module';
import { DeadlinesModule } from './deadlines/deadlines.module';
import { SimulatorModule } from './simulator/simulator.module';
import { ForensicsModule } from './forensics/forensics.module';
import { OperationalLoadModule } from './operational-load/operational-load.module';
import { CoreAiModule } from './core-ai/core-ai.module';
import { BrainModule } from './brain/brain.module';
import { DeliveryModule } from './delivery/delivery.module';
import { CsrfOriginGuard } from './auth/guards/csrf-origin.guard';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RedisThrottlerOptionsFactory } from './rate-limit/redis-throttler.storage';
import { JsonNullResponseInterceptor } from './common/json-null-response.interceptor';
import { HttpObservabilityInterceptor } from './observability/http-observability.interceptor';
import { ObservabilityModule } from './observability/observability.module';
import { BackgroundJobsModule } from './background-jobs/background-jobs.module';
import { PartnerApiModule } from './partner-api/partner-api.module';
import { SecretsModule } from './secrets/secrets.module';
import { MailModule } from './mail/mail.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { ImpactModule } from './impact/impact.module';
import { CommercialModule } from './commercial/commercial.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { IntegrationReadinessModule } from './integrations/integration-readiness.module';
import { OnboardingModule } from './onboarding/onboarding.module';
import { SelfSignupModule } from './onboarding/self-signup.module';
import { PublicStoreModule } from './public-store/public-store.module';
import { FeatureFlagsModule } from './feature-flags/feature-flags.module';
import { MediaModule } from './media/media.module';
import { FiscalModule } from './fiscal/fiscal.module';
import { MarketingModule } from './marketing/marketing.module';
import { OwnerModule } from './owner/owner.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // As suites com banco (run-db-suite) montam TODO o ambiente do processo
      // filho e apagam as fontes Redis/Kafka de proposito; carregar o .env do
      // operador aqui furaria o hermetismo (ex.: REDIS_HOST local viraria
      // runtime queue dentro da prova e2e).
      ignoreEnvFile: process.env.DB_SUITE_RUN_ID !== undefined,
      envFilePath: '.env',
      validate: validateEnv,
    }),
    // Rate limiting global: teto de 100 req/min por IP.
    // Rotas sensiveis, como /auth/login, tem limites via @Throttle.
    ThrottlerModule.forRootAsync({
      useClass: RedisThrottlerOptionsFactory,
    }),
    DatabaseModule,
    SecretsModule,
    // E-mail transacional (MAIL-001): default-off, sem provedor real ainda.
    MailModule,
    ObservabilityModule,
    DomainEventsModule,
    ProjectionsModule,
    DeadlinesModule,
    BackgroundJobsModule,
    PartnerApiModule,
    WebhooksModule,
    ImpactModule,
    CommercialModule,
    IntegrationsModule,
    IntegrationReadinessModule,
    OnboardingModule,
    SimulatorModule,
    ForensicsModule,
    OperationalLoadModule,
    CoreAiModule,
    MarketingModule,
    BrainModule,
    DeliveryModule,
    AuditModule,
    AuditLogsModule,
    HealthModule,
    UsersModule,
    RolesModule,
    SettingsModule,
    ReportsModule,
    OperationalAlertsModule,
    AuthModule,
    TenantsModule,
    BranchesModule,
    KitchenStationsModule,
    CategoriesModule,
    ProductsModule,
    ModifierGroupsModule,
    InventoryModule,
    CashRegistersModule,
    ShiftsModule,
    CustomersModule,
    CouriersModule,
    ReservationsModule,
    WaitlistModule,
    TablesModule,
    FloorMapsModule,
    TableSessionsModule,
    OrdersModule,
    KitchenModule,
    BarModule,
    BillsModule,
    PaymentsModule,
    RetentionModule,
    DocumentsModule,
    // Nota fiscal, passo F1: o cadastro fiscal (emitente, codigos por
    // categoria e produto, CSV do contador, prontidao). Nada liga sozinho.
    FiscalModule,
    EdgePrintModule,
    RealtimeModule,
    PublicStoreModule,
    FeatureFlagsModule,
    // Envio de imagem da loja. Sem credencial de armazenamento o modulo sobe
    // igual e a rota responde 503 nomeado — o resto do sistema nao para por
    // causa de uma logo que ainda nao pode ser trocada.
    MediaModule,
    // Funil publico de signup (ONB-SELF-001): default-off, 404 desligado.
    SelfSignupModule,
    // O servidor do app do dono (v2): `/owner/*`.
    OwnerModule,
  ],
  providers: [
    // Somente controllers com boundary metadata. Caller incompatível é
    // reconhecido antes de CSRF/throttle; o caller válido segue os guards.
    { provide: APP_GUARD, useClass: PublicOrderProtocolGuard },
    { provide: APP_GUARD, useClass: CsrfOriginGuard },
    // Aplica o rate limiting a todas as rotas HTTP.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Autenticacao FECHADA por padrao. Antes disto o `JwtAuthGuard` era opt-in
    // por controller: uma rota nova sem `@UseGuards` nascia publica, e o custo
    // do esquecimento era silencioso. Agora o default e exigir credencial, e
    // abrir exige `@PublicRoute('motivo')` — declaracao explicita, verificada
    // em runtime por `route-authentication-contract.spec.ts`.
    //
    // Ordem importa: CSRF e rate limit rejeitam origem cruzada e enxurrada
    // ANTES de este guard tocar o banco para recarregar o usuario.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // O interceptor mais externo: `null` de handler vira o literal JSON `null`
    // no fio (nunca corpo vazio ambíguo). Ver json-null-response.interceptor.ts.
    { provide: APP_INTERCEPTOR, useClass: JsonNullResponseInterceptor },
    // Correlaciona, mede e registra toda requisição antes dos demais interceptors.
    { provide: APP_INTERCEPTOR, useClass: HttpObservabilityInterceptor },
    // Aplica Idempotency-Key a comandos HTTP autenticados e evita retries duplicados.
    { provide: APP_INTERCEPTOR, useClass: HttpIdempotencyInterceptor },
    // Stream de atividade da plataforma (console rede neural do super-admin).
    { provide: APP_INTERCEPTOR, useClass: PlatformActivityInterceptor },
    /*
     * Registro de LEITURA de dado pessoal de um cliente pelo dono da
     * plataforma. E o mais INTERNO da lista de proposito: interceptors da
     * resposta correm de dentro para fora, entao este ve o payload cru do
     * handler — antes de `JsonNullResponseInterceptor` transformar, antes do
     * recibo de idempotencia — e so o libera depois de a linha existir no
     * banco. Ver `audit/platform-read-audit.interceptor.ts`.
     */
    { provide: APP_INTERCEPTOR, useClass: PlatformReadAuditInterceptor },
  ],
})
export class AppModule {}
