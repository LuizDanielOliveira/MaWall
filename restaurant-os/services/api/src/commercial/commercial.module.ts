import { Module } from '@nestjs/common';
import { HttpTransportModule } from '../integrations/http-transport.module';
import { MailModule } from '../mail/mail.module';
import { SecretsModule } from '../secrets/secrets.module';
import { ConfigService } from '@nestjs/config';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CommercialController } from './commercial.controller';
import { BillingPlatformController } from './billing-platform.controller';
import { BillingService } from './billing.service';
import {
  BILLING_CHARGE_PROVIDER,
  DisabledBillingChargeProvider,
  selectBillingChargeProvider,
} from './billing-charge.port';
import { BILLING_CLOCK, SystemBillingClock } from './billing-clock';
import {
  CommercialPlansPlatformController,
  CommercialPlatformController,
} from './commercial-platform.controller';
import { BillingNotificationsService } from './billing-notifications.service';
import { CommercialAdminService } from './commercial-admin.service';
import { CommercialProvisioningService } from './commercial-provisioning.service';
import { SubscriptionSelfServiceController } from './subscription-self-service.controller';
import { EntitlementsService } from './entitlements.service';
import { PosCoreGate } from './pos-core.gate';
import { FakeBillingChargeProvider } from './fake-billing-charge.provider';
import { MercadoPagoBillingChargeProvider } from './mercadopago-billing-charge.provider';
import { MercadoPagoBillingWebhookController } from './mercadopago-billing-webhook.controller';
import { BillingInvoiceReconcilerMonitor } from './billing-invoice-reconciler.monitor';
import { SubscriptionLifecycleMonitor } from './subscription-lifecycle.monitor';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';
import { TenantScaleService } from './tenant-scale.service';
import { UsageReservationsService } from './usage-reservations.service';
import { ResourceCapacityService } from './resource-capacity.service';

/**
 * Lifecycle de cobranca SaaS (BILL-SAAS-001) — DEFAULT-OFF.
 *
 * Com os defaults (BILLING_LIFECYCLE_ENABLED=false,
 * BILLING_CHARGE_PROVIDER=disabled) o tick do SubscriptionLifecycleService e
 * um no-op declarado e nenhuma cobranca automatica existe. O provider real
 * entra atras da porta quando BLK-BILLING-001 (decisao do dono) destravar.
 * Nenhum scheduler chama o tick ainda — ligar o relogio em producao e uma
 * decisao explicita, nunca efeito colateral de deploy.
 */
@Module({
  /*
   * OS DOIS IMPORTS SAO DO MESMO ADAPTER, e a segunda metade chegou atrasada.
   *
   * `MercadoPagoBillingChargeProvider` (26/08/2026) injeta QUATRO coisas:
   * ConfigService, INTEGRATION_HTTP_TRANSPORT, PrismaService e
   * SecretResolverService. Este modulo nao tinha ARRAY de imports nenhum, e a
   * licao ja tinha sido paga uma vez: em `PaymentsModule` a mesma ausencia
   * derrubou CINCO servicos no boot, com `node dist/main` saindo com codigo 1
   * e sem uma linha de log — a falha acontece antes de existir logger.
   *
   * `HttpTransportModule` entrou naquele dia. `SecretsModule` NAO, e o defeito
   * sobreviveu ao proprio comentario que avisava sobre ele. Ficou invisivel
   * porque `SecretsModule` e `@Global()`: com o `AppModule` inteiro de pe o
   * token esta disponivel em todo lugar e producao sobe. So quebra onde o
   * modulo e montado SOZINHO — que e exatamente o que a suite de integracao
   * faz, e ela nao roda no CI de PR (e `workflow_dispatch`). As 461 suites
   * unitarias nao pegam porque TODAS constroem estas classes a mao.
   *
   * `IntegrationsModule` e `WebhooksModule` ja importam `SecretsModule`
   * explicitamente apesar do `@Global()`, pela mesma razao: um modulo que
   * depende de um token tem de DIZER que depende, senao a unica coisa que o
   * segura de pe e a ordem em que outro modulo foi carregado.
   */
  /*
   * `MailModule` entrou junto com a costura do aviso de cobranca
   * (`BillingNotificationsService`), e entrou DECLARADO pela mesma licao escrita
   * logo acima: `MailModule` nao e `@Global()`, entao aqui a omissao nem sequer
   * teria a sorte do `SecretsModule` — quebraria no boot do `AppModule`
   * inteiro, e nao so na suite que monta o modulo sozinho.
   */
  imports: [HttpTransportModule, SecretsModule, MailModule],
  controllers: [
    CommercialController,
    CommercialPlatformController,
    CommercialPlansPlatformController,
    SubscriptionSelfServiceController,
    BillingPlatformController,
    MercadoPagoBillingWebhookController,
  ],
  providers: [
    SuperAdminGuard,
    CommercialAdminService,
    CommercialProvisioningService,
    EntitlementsService,
    PosCoreGate,
    UsageReservationsService,
    ResourceCapacityService,
    BillingService,
    FakeBillingChargeProvider,
    DisabledBillingChargeProvider,
    MercadoPagoBillingChargeProvider,
    {
      provide: BILLING_CLOCK,
      useClass: SystemBillingClock,
    },
    {
      provide: BILLING_CHARGE_PROVIDER,
      inject: [
        ConfigService,
        FakeBillingChargeProvider,
        DisabledBillingChargeProvider,
        MercadoPagoBillingChargeProvider,
      ],
      useFactory: (
        config: ConfigService,
        fake: FakeBillingChargeProvider,
        disabled: DisabledBillingChargeProvider,
        mercadoPago: MercadoPagoBillingChargeProvider,
      ) =>
        selectBillingChargeProvider(
          config.get<string>('BILLING_CHARGE_PROVIDER', 'disabled'),
          fake,
          disabled,
          mercadoPago,
        ),
    },
    BillingNotificationsService,
    SubscriptionLifecycleService,
    SubscriptionLifecycleMonitor,
    BillingInvoiceReconcilerMonitor,
    /*
     * PROVIDER, NUNCA EXPORT — e a omissao e a amarra, nao um esquecimento.
     *
     * `TenantScaleService` le o dinheiro do RESTAURANTE atravessando a fronteira
     * da conta. Ele funciona por depender do escopo de sistema que o
     * `SuperAdminGuard` abre por requisicao; fora de `/platform` o guard do
     * Prisma recusa a consulta, porque `Bill` e `branchRequired`.
     *
     * Nao exportar e o que impede um modulo qualquer de injeta-lo e chamar de
     * uma rota de tenant "so para um relatorio": la a chamada morreria com um
     * erro de escopo que PARECE defeito de banco, e a cura obvia de quem nao
     * conhece esta frente seria abrir um escopo de sistema — que e exatamente o
     * caminho por onde a leitura sairia do lugar onde ela e auditada.
     */
    TenantScaleService,
  ],
  exports: [
    CommercialAdminService,
    CommercialProvisioningService,
    EntitlementsService,
    // Exportado para os servicos core (orders, cash-registers): e a ignicao do
    // contrato, e ela so vale se o modulo do PDV conseguir injetar o portao.
    PosCoreGate,
    UsageReservationsService,
    ResourceCapacityService,
    BillingService,
    SubscriptionLifecycleService,
  ],
})
export class CommercialModule {}
