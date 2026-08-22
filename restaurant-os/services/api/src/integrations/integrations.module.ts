import { Module } from '@nestjs/common';
import { ReleaseCapabilityGuard } from '../config/release-capability.guard';
import { ConfigService } from '@nestjs/config';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { SecretsModule } from '../secrets/secrets.module';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CommercialModule } from '../commercial/commercial.module';
import {
  AdapterRegistryService,
  INTEGRATION_ADAPTERS,
} from './adapter-registry.service';
import { CsvBrPosAdapter } from './adapters/csv-br-pos.adapter';
import { FixtureBrPosAdapter } from './adapters/fixture-br-pos.adapter';
import { IfoodAdapter } from './adapters/ifood.adapter';
import { NuvemFiscalAdapter } from './adapters/nuvem-fiscal.adapter';
import { CircuitBreakerHttpTransport } from './adapters/circuit-breaker-http.transport';
import { FetchHttpTransport } from './adapters/fetch-http.transport';
import { RateLimitedHttpTransport } from './adapters/rate-limited-http.transport';
import {
  INTEGRATION_HTTP_TRANSPORT,
  INTEGRATION_SECRET_RESOLVER,
} from './contracts/integration-adapter';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationKillSwitchService } from './integration-kill-switch.service';
import { IntegrationObservabilityService } from './integration-observability.service';
import { IfoodMisuseMetricsModule } from './ifood-misuse-metrics.module';
import { IfoodMisuseController } from './ifood-misuse.controller';
import { IntegrationReconciliationService } from './integration-reconciliation.service';
import { IntegrationSyncService } from './integration-sync.service';
import { DeliveryModule } from '../delivery/delivery.module';
import { InventoryModule } from '../inventory/inventory.module';
import { BackgroundJobLeaseService } from '../background-jobs/background-job-lease.service';
import { CatalogImportController } from './catalog-import.controller';
import { CatalogImportService } from './catalog-import.service';
import { CatalogPublicationController } from './catalog-publication.controller';
import { CatalogPublicationService } from './catalog-publication.service';
import { ChannelFinanceController } from './channel-finance.controller';
import { ChannelFinanceService } from './channel-finance.service';
import { ChannelMerchantController } from './channel-merchant.controller';
import { ChannelMerchantService } from './channel-merchant.service';
import { ChannelFinanceReconciliationService } from './channel-finance-reconciliation.service';
import { IntegrationAuthorityController } from './integration-authority.controller';
import { IntegrationAuthorityPolicyService } from './integration-authority-policy.service';
import { ChannelAvailabilityService } from './channel-availability.service';
import { ChannelLogisticsReporterService } from './channel-logistics-reporter.service';
import { ChannelOrderProgressService } from './channel-order-progress.service';
import { ChannelOrderReviewService } from './channel-order-review.service';
import { ChannelReviewsController } from './channel-reviews.controller';
import { ChannelReviewsService } from './channel-reviews.service';
import { ChannelScheduledOrdersService } from './channel-scheduled-orders.service';
import { ChannelShippingController } from './channel-shipping.controller';
import { ChannelShippingService } from './channel-shipping.service';
import { ChannelOrdersController } from './channel-orders.controller';
import { MenuStockService } from './menu-stock.service';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsPlatformController } from './integrations-platform.controller';

@Module({
  imports: [
    SecretsModule,
    CommercialModule,
    InventoryModule,
    DeliveryModule,
    // Gravador de uso indevido da API do iFood: alimentado pelo adapter
    // (token IFOOD_MISUSE_METRICS) e lido pela rota, pela sonda de metricas e
    // pelo motor de alertas. Modulo proprio porque o motor de alertas nao
    // pode importar este modulo inteiro.
    IfoodMisuseMetricsModule,
  ],
  controllers: [
    IntegrationsController,
    IntegrationsPlatformController,
    ChannelOrdersController,
    CatalogPublicationController,
    // Espelho INVERSO do cardapio (parceiro -> nosso). Controlador proprio pelo
    // mesmo motivo do de publicacao: a permissao e de cardapio, nao de
    // configuracao de integracao.
    CatalogImportController,
    ChannelFinanceController,
    ChannelMerchantController,
    // Uso da API do iFood (politica de uso indevido do parceiro), por
    // conexao. Leitura pura, settings.view — mesmo raciocinio do merchant.
    IfoodMisuseController,
    // Onda 3: avaliacoes da loja (report.view / +settings.manage para
    // responder) e Sob Demanda (delivery.manage / delivery.view). Fora do
    // IntegrationsController de proposito: aquele exige settings.manage na
    // CLASSE, e nenhuma destas duas telas e de reconfigurar integracao.
    ChannelReviewsController,
    ChannelShippingController,
    // Matriz de autoridade por conexao (quem manda em que). Tambem fora do
    // IntegrationsController: a LEITURA e settings.view, porque descobrir
    // por que o pedido do canal nao abriu comanda nao pode exigir a
    // permissao de reconfigurar integracoes.
    IntegrationAuthorityController,
  ],
  providers: [
    ReleaseCapabilityGuard,
    OpaqueCursorCodec,
    MenuStockService,
    CatalogPublicationService,
    CatalogImportService,
    // Onda 2: gestao da loja no parceiro (status/pausas/horarios) — delega ao
    // adapter por duck-typing do contrato (1); adapter sem os metodos degrada
    // para "indisponivel".
    ChannelFinanceService,
    ChannelMerchantService,
    // Registrada como CLASSE aqui, nao importada de `BackgroundJobsModule`:
    // aquele modulo importa ESTE, e o import de volta seria ciclo. O estado da
    // lease vive no Postgres, entao uma segunda instancia e inofensiva — a
    // exclusao mutua continua sendo a linha da tabela, nao o objeto.
    BackgroundJobLeaseService,
    SuperAdminGuard,
    FixtureBrPosAdapter,
    CsvBrPosAdapter,
    NuvemFiscalAdapter,
    IfoodAdapter,
    {
      provide: INTEGRATION_ADAPTERS,
      inject: [
        ConfigService,
        FixtureBrPosAdapter,
        CsvBrPosAdapter,
        NuvemFiscalAdapter,
        IfoodAdapter,
      ],
      useFactory: (
        config: ConfigService,
        fixture: FixtureBrPosAdapter,
        _csv: CsvBrPosAdapter,
        nuvemFiscal: NuvemFiscalAdapter,
        ifood: IfoodAdapter,
      ) =>
        selectIntegrationAdapters(
          config.get<string>('NODE_ENV', 'development'),
          fixture,
          nuvemFiscal,
          ifood,
        ),
    },
    AdapterRegistryService,
    IntegrationConnectionsService,
    // Kill switch granular provider x capability x tenant (INT-KERNEL-001):
    // status da conexao + matriz de autoridade numa decisao so, com 409
    // tipado nos caminhos de requisicao. Os workers usam as funcoes puras de
    // integration-kill-switch.ts direto.
    IntegrationKillSwitchService,
    // Escrita da matriz de autoridade: ate aqui ela so tinha leitura (tres
    // findUnique) e nenhum create/update em lugar nenhum do codigo — na
    // pratica, instalacao nova espelhava para sempre e a unica forma de
    // mudar era SQL a mao no banco de producao.
    IntegrationAuthorityPolicyService,
    // Antes do IntegrationSyncService, que os recebe como dependencias
    // opcionais e os aciona no proprio ciclo do scheduler de integracao.
    ChannelFinanceReconciliationService,
    ChannelLogisticsReporterService,
    // Homologacao onda 1: agendados abrem cozinha pelo relogio (tick no
    // processPending) e o CFM do parceiro promove DRAFT via
    // ChannelOrderReviewService.acceptFromPartner — ambos opcionais no
    // construtor do IntegrationSyncService.
    ChannelScheduledOrdersService,
    ChannelOrderReviewService,
    // Onda 3: o espelho das avaliacoes tambem pega carona no ciclo do
    // scheduler (tick no fim de processPending, @Optional() no construtor do
    // IntegrationSyncService). Precisa vir ANTES dele, como os outros.
    ChannelReviewsService,
    ChannelShippingService,
    // START_PREPARATION e DISPATCH_ORDER: os dois passos do ciclo do pedido que
    // existiam no adapter e nao tinham UM chamador em todo o src. Mesmo padrao
    // dos outros satelites — tick no fim de processPending, @Optional() no
    // construtor do IntegrationSyncService, entao PRECISA vir antes dele.
    ChannelOrderProgressService,
    // O 86 que atravessa a porta. Registrado como CLASSE aqui e tambem em
    // InventoryModule/ProductsModule (nao exportado/importado): este modulo JA
    // importa InventoryModule e o import de volta seria ciclo. Mesmo padrao (e
    // mesmo motivo) do BackgroundJobLeaseService — o estado vive no Postgres,
    // entao a segunda instancia e inofensiva.
    ChannelAvailabilityService,
    IntegrationSyncService,
    IntegrationReconciliationService,
    // Sonda de metrica das integracoes. Roda no processo da API (early-return
    // no worker) porque e la que o /metrics e servido: contador incrementado
    // no worker de sincronizacao nunca chegaria ao scrape.
    IntegrationObservabilityService,
    {
      provide: INTEGRATION_SECRET_RESOLVER,
      useExisting: SecretResolverService,
    },
    {
      provide: INTEGRATION_HTTP_TRANSPORT,
      // Decorators, nao substitutos: o limiter decide se a chamada CABE no
      // orcamento do provedor, o disjuntor decide SE ela sai com o host de
      // pe, e o transporte real continua sendo o mesmo. O limiter fica POR
      // FORA para que um bloqueio local nunca conte como falha no disjuntor.
      // Uma instancia por processo de proposito — orcamento e circuito
      // precisam ser compartilhados por todos os adapters do mesmo host.
      useFactory: () =>
        new RateLimitedHttpTransport(
          new CircuitBreakerHttpTransport(new FetchHttpTransport()),
        ),
    },
  ],
  exports: [
    ReleaseCapabilityGuard,
    AdapterRegistryService,
    ChannelOrderReviewService,
    MenuStockService,
    IntegrationConnectionsService,
    IntegrationKillSwitchService,
    IntegrationSyncService,
    IntegrationReconciliationService,
  ],
})
export class IntegrationsModule {}

export function selectIntegrationAdapters(
  nodeEnv: string,
  fixture: FixtureBrPosAdapter,
  nuvemFiscal: NuvemFiscalAdapter,
  ifood: IfoodAdapter,
) {
  // Fixture data must never be capable of satisfying a production baseline.
  // CSV remains unadvertised until a production-safe source loader is bound.
  return nodeEnv === 'production'
    ? [nuvemFiscal, ifood]
    : [fixture, nuvemFiscal, ifood];
}
