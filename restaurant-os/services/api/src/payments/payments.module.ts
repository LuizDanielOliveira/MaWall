import { Module } from '@nestjs/common';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { TerminalOrdersGrantsController } from './terminal-orders-grants.controller';
import { TerminalOrdersGrantsService } from './terminal-orders-grants.service';
import { PaymentTerminalsOrdersController } from './payment-terminals-orders.controller';
import { PaymentTerminalsOrdersService } from './payment-terminals-orders.service';
import { TerminalOrderReviewService } from './terminal-order-review.service';
import { AuthModule } from '../auth/auth.module';
import { BillsModule } from '../bills/bills.module';
import { HttpTransportModule } from '../integrations/http-transport.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';
import {
  MERCADOPAGO_TOKEN_REFRESHER,
  MercadoPagoProviderRegistry,
} from './mercadopago-provider.registry';
import { MercadoPagoOAuthService } from './mercadopago-oauth.service';
import {
  MercadoPagoCallbackController,
  MercadoPagoLinkController,
} from './mercadopago-oauth.controller';
import { MercadoPagoWebhookAuthenticityPolicy } from './mercadopago-webhook-authenticity';
import { MercadoPagoWebhookController } from './mercadopago-webhook.controller';
import { PagSeguroWebhookAuthenticityPolicy } from './pagseguro-webhook-authenticity';
import { PagSeguroWebhookController } from './pagseguro-webhook.controller';
import { PagSeguroClient } from './pagseguro.client';
import {
  PagBankCallbackController,
  PagBankLinkController,
} from './pagbank-connect.controller';
import { PagBankConnectService } from './pagbank-connect.service';
import { PagBankWebhookController } from './pagbank-webhook.controller';
import {
  ONLINE_PAYMENT_ROUTER,
  OnlinePaymentRouter,
} from './online-payment-router';
import { PaymentChargesService } from './payment-charges.service';
import { PaymentsController } from './payments.controller';
import { PIX_ONLINE_PROVIDER_REGISTRY } from './pix-online-provider.port';
import { CARD_ONLINE_PROVIDER_REGISTRY } from './card-online-provider.port';
import { MercadoPagoCardRegistry } from './mercadopago-card.registry';
import { POINT_TERMINAL_REGISTRY } from './point-terminal.port';
import { MercadoPagoPointRegistry } from './mercadopago-point.registry';
import { POINT_ORDERS_REGISTRY } from './point-orders.port';
import { MercadoPagoPointOrdersRegistry } from './mercadopago-point-orders.registry';
import { PaymentTerminalsService } from './payment-terminals.service';
import { MercadoPagoCardMachineRegistry } from './mercadopago-card-machine.registry';
import { CardMachinePaymentsService } from './card-machine-payments.service';
import { PaymentTerminalsController } from './payment-terminals.controller';
import { PixChargeReconcilerMonitor } from './pix-charge-reconciler.monitor';
import { PublicOrderReleaseHub } from './public-order-release.port';
import { RefundIntentService } from './refund-intent.service';
import { PaymentSettlementController } from './settlement/payment-settlement.controller';
import { PaymentSettlementService } from './settlement/payment-settlement.service';

/**
 * M3 — Pix integrado: jornal de cobranças + settle exactly-once.
 *
 * Dois trilhos convivem de propósito, e a diferença entre eles é DE QUEM É A
 * CONTA que recebe. O `PagSeguroClient` lê uma credencial global e por isso só
 * pode servir cobrança do próprio dono do sistema; o registry do Mercado Pago
 * resolve uma credencial POR FILIAL e é o único caminho que credita a conta do
 * restaurante. Ver `pix-online-provider.port.ts` para por que a segunda forma
 * não admite fallback para a primeira.
 */
@Module({
  /*
   * `HttpTransportModule` entrou em 26/08/2026: o registry e o servico de
   * OAuth do Mercado Pago injetam INTEGRATION_HTTP_TRANSPORT, e sem ele o
   * Nest falha no boot ANTES de qualquer log — `node dist/main` sai com
   * codigo 1 sem uma linha de erro. Foi assim que cinco servicos caeram de
   * uma vez, e nenhum spec pegou porque todos constroem estas classes a mao.
   */
  /*
   * `OperationalAlertsModule` entrou em 29/08/2026 por `avisarDinheiroPreso`:
   * cobranca que fica com dinheiro preso (o provedor confirmou e o caixa
   * recusou, valor divergente, estorno interrompido) precisa TOCAR uma
   * campainha, e ate aqui so tinha porta de leitura — quem descobria era o
   * cliente ligando.
   *
   * A direcao e segura: `OperationalAlertsModule` importa Auth, Settings,
   * DomainEvents e IfoodMisuseMetrics, e NENHUM deles alcanca pagamentos —
   * entao nao ha ciclo. Quem prova isso a cada commit e
   * `src/grafo-de-injecao.spec.ts`, que monta o container de verdade; foi a
   * ausencia dessa prova que derrubou cinco servicos sem log em 26/08/2026.
   */
  imports: [
    AuthModule,
    BillsModule,
    HttpTransportModule,
    OperationalAlertsModule,
  ],
  controllers: [
    PaymentTerminalsOrdersController,
    TerminalOrdersGrantsController,
    PaymentsController,
    PagSeguroWebhookController,
    MercadoPagoWebhookController,
    MercadoPagoLinkController,
    MercadoPagoCallbackController,
    PagBankLinkController,
    PagBankCallbackController,
    PagBankWebhookController,
    PaymentTerminalsController,
    /*
     * A conciliacao D+1 (26/09/2026). Controller proprio, fora da superficie
     * de dinheiro de `PaymentsController`: importar o relatorio de liberacoes
     * nao move centavo, confere os que ja moveram. `StepUpGuard` vem do
     * `AuthModule` ja importado, que o exporta com `MfaService`.
     */
    PaymentSettlementController,
  ],
  providers: [
    TerminalOrderReviewService,
    PaymentTerminalsOrdersService,
    SuperAdminGuard,
    TerminalOrdersGrantsService,
    PaymentSettlementService,
    PagSeguroClient,
    PagSeguroWebhookAuthenticityPolicy,
    MercadoPagoWebhookAuthenticityPolicy,
    MercadoPagoOAuthService,
    MercadoPagoProviderRegistry,
    {
      provide: PIX_ONLINE_PROVIDER_REGISTRY,
      useExisting: MercadoPagoProviderRegistry,
    },
    /*
     * O REGISTRY DE CARTAO, e por que ele e uma classe a parte.
     *
     * As duas portas declaram `for(escopo)` com retornos diferentes, entao uma
     * classe so nao consegue implementar as duas — e renomear um dos metodos
     * para caber apagaria a simetria justamente onde ela ajuda a ler. O que os
     * dois compartilham e a pergunta cara ("de quem e a conta e da para
     * abrir?"), e ela e uma funcao unica em `mercadopago-provider.registry.ts`.
     */
    MercadoPagoCardRegistry,
    {
      provide: CARD_ONLINE_PROVIDER_REGISTRY,
      useExisting: MercadoPagoCardRegistry,
    },
    /*
     * O REGISTRY DA MAQUININHA. Terceiro trilho, terceira classe — e pelo mesmo
     * motivo dos outros dois: as portas declaram `for(escopo)` com retornos
     * diferentes. O que os tres compartilham e a resolucao da conta, que e uma
     * funcao unica em `mercadopago-provider.registry.ts`.
     */
    MercadoPagoPointRegistry,
    {
      provide: POINT_TERMINAL_REGISTRY,
      useExisting: MercadoPagoPointRegistry,
    },
    /*
     * A MAQUININHA COM TELA PELA API DE ORDERS (Smart/Pro, 15/10/2026). Quarta
     * classe, irma da de cima e nao substituta: o legado continua servindo o
     * aparelho `LEGACY`, e a escolha e por aparelho. Mesma resolucao de conta.
     */
    MercadoPagoPointOrdersRegistry,
    {
      provide: POINT_ORDERS_REGISTRY,
      useExisting: MercadoPagoPointOrdersRegistry,
    },
    PaymentTerminalsService,
    /*
     * A MAQUININHA NAO INTEGRADA (Point Mini NFC 2, 15/10/2026). Nao ha porta
     * nem simbolo: a Mini nao e comandada por sistema nenhum, entao este
     * registry so abre a conta da filial para LER o pagamento, e o servico o
     * guarda como comprovante do registro manual.
     */
    MercadoPagoCardMachineRegistry,
    CardMachinePaymentsService,
    /*
     * O renovador e o proprio servico de OAuth. Amarrado por SIMBOLO e nao por
     * classe para que o registry nao dependa dele em tempo de compilacao: o
     * registry e o caminho do DINHEIRO e precisa poder ser instanciado num
     * teste sem arrastar troca de token, HTTP e cofre atras.
     */
    {
      provide: MERCADOPAGO_TOKEN_REFRESHER,
      useExisting: MercadoPagoOAuthService,
    },
    PagBankConnectService,
    OnlinePaymentRouter,
    { provide: ONLINE_PAYMENT_ROUTER, useExisting: OnlinePaymentRouter },
    PaymentChargesService,
    RefundIntentService,
    PixChargeReconcilerMonitor,
    /*
     * O ponto de encontro com o storefront, num sentido so.
     *
     * Provider AQUI e nao la porque quem consome e `PaymentChargesService`, e
     * o Nest resolve dependencia no injetor do modulo que declara o consumidor.
     * `PublicStoreModule` ja importa este modulo e se registra no hub quando
     * sobe — assim o storefront conhece pagamentos e pagamentos continua sem
     * conhecer o storefront. Ver o cabecalho de `public-order-release.port.ts`.
     */
    PublicOrderReleaseHub,
  ],
  exports: [
    MercadoPagoCardRegistry,
    PaymentChargesService,
    RefundIntentService,
    PublicOrderReleaseHub,
    PIX_ONLINE_PROVIDER_REGISTRY,
    // A loja publica precisa DELE, e nao do servico de cobranca, para decidir
    // se desenha o formulario: a pergunta e "qual e a chave publica desta
    // filial?", e ela e respondida sem abrir credencial nenhuma.
    CARD_ONLINE_PROVIDER_REGISTRY,
    POINT_TERMINAL_REGISTRY,
    // A loja publica pergunta a ELE qual conta recebe o cartao e o Pix da
    // filial (Mercado Pago ou PagBank).
    ONLINE_PAYMENT_ROUTER,
  ],
})
export class PaymentsModule {}
