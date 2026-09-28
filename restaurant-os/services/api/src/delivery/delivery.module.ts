import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillsModule } from '../bills/bills.module';
import { CommercialModule } from '../commercial/commercial.module';
import { CourierLinkGuard } from './courier-link.guard';
import { CourierLinkPublicController } from './courier-link-public.controller';
import { CourierLinkService } from './courier-link.service';
import { CourierPortalChanges } from './courier-portal-changes';
import { CourierPortalSignals } from './courier-portal-signals';
import { DeliveryAccountGate } from './delivery-account-gate';
import { DeliveryController } from './delivery.controller';
import { DeliveryIncidentService } from './delivery-incident.service';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { DeliveryRunReceiptCorrectionService } from './delivery-run-receipt-correction.service';
import { DeliveryRunReceiptService } from './delivery-run-receipt.service';
import { DeliveryRunReplanService } from './delivery-run-replan.service';
import { DeliveryRunService } from './delivery-run.service';
import { DeliveryService } from './delivery.service';
import { SinapsePlanDispatchController } from './sinapse-plan-dispatch.controller';
import { SinapsePlanDispatchService } from './sinapse-plan-dispatch.service';
import { RoutingProvider } from './routing-provider';
import { GeocodingProvider } from './geocoding-provider';
import { AddressSearchService } from './address-search.service';
import { OrdersModule } from '../orders/orders.module';
import { InventoryModule } from '../inventory/inventory.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';
import { PaymentsModule } from '../payments/payments.module';
import { OperationalAlertsModule } from '../operational-alerts/operational-alerts.module';

/**
 * Rotas & Entregas (delivery): módulo da nova Central de entregas com mapa real.
 * Depende do Prisma (global) + Auth (guards) + Bills (o fechamento canônico da
 * conta, que a baixa na porta executa). A inteligência de rota vem do núcleo
 * puro em core-ai/routing (importado direto, sem acoplar ao CoreAiModule).
 *
 * `BillsModule` não fecha ciclo: ele importa Auth/Settings/Inventory/
 * CashRegisters e nenhum deles conhece delivery.
 *
 * `RealtimeModule` e `@Global()` e a injecao funcionaria sem esta linha — ela
 * esta aqui pelo mesmo motivo que esta em `PublicStoreModule`: a dependencia
 * fica visivel no modulo, em vez de aparecer por magica no construtor do
 * servico. Sem ela, dois tablets da mesma filial so convergiam no proximo
 * `GET /delivery/overview`, que e a consulta mais cara do modulo.
 */
@Module({
  imports: [
    AuthModule,
    OrdersModule,
    BillsModule,
    /*
     * `InventoryModule` entra pela baixa na porta (11/09/2026): o passe nao
     * conclui mais pedido de entrega da loja publica com corrida, entao e a
     * baixa que dispara o ON_ITEM_DELIVERED desses itens. `StockService` e
     * `@Optional()` no servico (os specs o constroem por posicao) — sem esta
     * linha a baixa subiria sem baixar insumo, em silencio. A trava e
     * `grafo-de-injecao.spec.ts`. Nao fecha ciclo: Inventory importa Auth e
     * Settings, e nenhum dos dois conhece delivery.
     */
    InventoryModule,
    RealtimeModule,
    PaymentsModule,
    /*
     * `CommercialModule` entra pelo `PosCoreGate`, o eixo comercial do
     * `DeliveryAccountGate`. `OrdersModule` ja o importa, mas nao o RE-EXPORTA,
     * entao sem esta linha o container nao resolve o portao e o boot morre —
     * que e o comportamento desejado e o que `grafo-de-injecao.spec.ts` mede. A
     * mesma declaracao explicita esta em `OrdersModule` e em
     * `PublicStoreModule`, pelo mesmo motivo: modulo que depende de um token
     * tem de DIZER que depende.
     *
     * Nao fecha ciclo: `CommercialModule` importa HttpTransport, Secrets e
     * Mail, e nenhum deles conhece delivery.
     */
    CommercialModule,
    /*
     * `OperationalAlertsModule` entra pela conclusao fisica (V3): a recusa da
     * regra de estoque depois do fato aceito vira o alerta
     * `DELIVERY_PHYSICAL_EFFECT_PENDING` na MESMA transacao. O servico e
     * `@Optional()` no `DeliveryService` (specs por posicao) e a presenca em
     * producao e travada por `grafo-de-injecao.spec.ts`. Nao fecha ciclo: o
     * modulo de alertas importa Auth, Settings, DomainEvents, as metricas do
     * iFood e a impressao, e nenhum deles conhece delivery.
     */
    OperationalAlertsModule,
  ],
  /*
   * O PORTAL DO ENTREGADOR mora aqui, e nao em `PublicStoreModule`, porque a
   * corrida e dominio de entregas: o guard, o servico e o controller publico
   * leem as mesmas linhas que a Central le e avisam pela mesma `announce`.
   * O que ele partilha com o storefront e o PADRAO (token no caminho, hash,
   * 404 uniforme, cabecalhos), nao o codigo.
   */
  /*
   * "DESPACHAR ESTA CORRIDA" (Entregas V3 8.7): a aplicacao da sugestao da
   * Sinapse mora aqui porque passa pelos nucleos do despacho; o que ela le da
   * Sinapse e puro (`core-ai/arrival/arrival-plan-application.ts`).
   */
  controllers: [
    DeliveryController,
    CourierLinkPublicController,
    SinapsePlanDispatchController,
  ],
  providers: [
    ReleaseCapabilityGuard,
    DeliveryService,
    /*
     * A CORRIDA E O RECOLHIMENTO (26/09/2026). Servico proprio, e nao mais
     * metodos no `DeliveryService`: ele depende do `DeliveryService` (o nucleo
     * da baixa, `settleDeliveryWithin`) e nao o contrario, e o controller o
     * recebe como quarto argumento opcional — o Nest injeta o real, o default
     * so alcanca quem constroi o controller a mao num spec.
     */
    DeliveryRunService,
    /*
     * O REPLANEJAMENTO DA CORRIDA (Entregas V3 5.5): previa e aplicacao, sobre
     * a referencia operacional (`run-progress`) e o roteirizador.
     */
    DeliveryRunReplanService,
    /*
     * A APLICACAO DO PLANO DA SINAPSE (Entregas V3 8.7): atribuicao e saida
     * pelos nucleos canonicos (`assignWithin`, `dispatchRunWithin`).
     */
    SinapsePlanDispatchService,
    /*
     * O RECIBO CANONICO E O HISTORICO (Entregas V3 6.2): a unica leitura do
     * recibo da corrida, para a doca e para o caixa. O cursor assinado do
     * historico e o mesmo codec dos pedidos e das integracoes, provido aqui
     * como la (ele depende so do `ConfigService`, global).
     */
    DeliveryRunReceiptService,
    /*
     * A CORRECAO DA CONTAGEM DO RECIBO (Entregas V3 6.5): comando proprio,
     * que le o recibo atual pela leitura unica acima para o 409.
     */
    DeliveryRunReceiptCorrectionService,
    OpaqueCursorCodec,
    /*
     * AS OCORRENCIAS DA ENTREGA (Entregas V3 4.4/4.5): o relato do motoboy, a
     * resposta da loja e o aviso depois do commit. A escrita que acompanha um
     * fato mora em `delivery-incident-write.ts`, na transacao do fato.
     */
    DeliveryIncidentService,
    CourierLinkService,
    CourierLinkGuard,
    /*
     * O CANAL DE MUDANCAS DO PORTAL (Entregas V3 3.6): o ouvido do banco
     * (`LISTEN courier_portal`, um `pg.Client` proprio, aberto so no primeiro
     * pedido) e o long-poll que ele acorda.
     */
    CourierPortalSignals,
    CourierPortalChanges,
    // O portao que recusa ABRIR entrega quando a plataforma cortou a conta ou a
    // assinatura esta bloqueada. Terminar entrega nao passa por ele.
    DeliveryAccountGate,
    RoutingProvider,
    GeocodingProvider,
    AddressSearchService,
  ],
  // AddressSearchService exportado para o aceite de pedido de canal: quando o
  // parceiro nao manda coordenada (o sandbox manda 0,0), a rota nasce da mesma
  // geocodificacao que o link publico usa — um segundo geocodificador
  // divergiria no primeiro endereco ambiguo.
  exports: [DeliveryService, AddressSearchService],
})
export class DeliveryModule {}
