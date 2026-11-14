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
import { NinetyNineFoodAdapter } from './adapters/ninetynine-food.adapter';
import { NuvemFiscalAdapter } from './adapters/nuvem-fiscal.adapter';
// Os tres transportes e o token `INTEGRATION_HTTP_TRANSPORT` saiam importados
// aqui e nao eram usados por nada: sobraram da mudanca que levou o transporte
// para `http-transport.module.ts` (ver a nota no fim de `providers`). Import
// morto e o tipo de coisa que faz o proximo leitor procurar o provider que
// nunca existiu neste arquivo.
import { INTEGRATION_SECRET_RESOLVER } from './contracts/integration-adapter';
import { HttpTransportModule } from './http-transport.module';
import { IntegrationConnectionsService } from './integration-connections.service';
import { IntegrationKillSwitchService } from './integration-kill-switch.service';
import { IntegrationObservabilityService } from './integration-observability.service';
import { IfoodMisuseMetricsModule } from './ifood-misuse-metrics.module';
import { IfoodMisuseController } from './ifood-misuse.controller';
import { IntegrationReconciliationService } from './integration-reconciliation.service';
import { IntegrationSyncService } from './integration-sync.service';
import { DeliveryModule } from '../delivery/delivery.module';
import { InventoryModule } from '../inventory/inventory.module';
import { ProductsModule } from '../products/products.module';
import { BackgroundJobLeaseService } from '../background-jobs/background-job-lease.service';
import { BackgroundJobWatermarkService } from '../background-jobs/background-job-watermark.service';
import { CatalogImportController } from './catalog-import.controller';
import { CatalogImportService } from './catalog-import.service';
import { CatalogPublicationController } from './catalog-publication.controller';
import { CatalogPublicationService } from './catalog-publication.service';
import { CatalogChannelPriceService } from './catalog-channel-price.service';
import { CatalogReconciliationService } from './catalog-reconciliation.service';
import { CatalogCommandResolutionController } from './catalog-command-resolution.controller';
import { CatalogCommandResolutionService } from './catalog-command-resolution.service';
import { ChannelPriceController } from './channel-price.controller';
import { ChannelFinanceController } from './channel-finance.controller';
import { ChannelFinanceService } from './channel-finance.service';
import { ChannelMerchantController } from './channel-merchant.controller';
import { ChannelMerchantService } from './channel-merchant.service';
import { NinetyNineFoodMenuService } from './ninetynine-food-menu.service';
import { ninetyNineFoodProductionOpen } from './ninetynine-food-production';
import { ChannelFinanceReconciliationService } from './channel-finance-reconciliation.service';
import { IntegrationAuthorityController } from './integration-authority.controller';
import { IntegrationAuthorityPolicyService } from './integration-authority-policy.service';
import { IntegrationProductLinksController } from './integration-product-links.controller';
import { IntegrationProductLinksService } from './integration-product-links.service';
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
import { MenuStockController } from './menu-stock.controller';
import { MenuStockService } from './menu-stock.service';
import { IntegrationsController } from './integrations.controller';
import { IntegrationsPlatformController } from './integrations-platform.controller';
import { IfoodProductionGrantsService } from './ifood-production-grants.service';
import { IfoodOrdersScopeGuard } from './ifood-orders-scope.guard';
import { IFOOD_PRODUCTION_AUTHORIZATION } from './ifood-production-policy';

@Module({
  imports: [
    HttpTransportModule,
    SecretsModule,
    CommercialModule,
    InventoryModule,
    DeliveryModule,
    // "Criar produto e vincular" nos itens retidos do iFood (07/11/2026): o
    // produto nasce pelo `ProductsService.create`, com as mesmas regras do
    // cardapio. Sem ciclo: `ProductsModule` so importa `AuthModule` e registra
    // o `ChannelAvailabilityService` como classe, sem importar este modulo.
    ProductsModule,
    // Gravador de uso indevido da API do iFood: alimentado pelo adapter
    // (token IFOOD_MISUSE_METRICS) e lido pela rota, pela sonda de metricas e
    // pelo motor de alertas. Modulo proprio porque o motor de alertas nao
    // pode importar este modulo inteiro.
    IfoodMisuseMetricsModule,
  ],
  controllers: [
    IntegrationsController,
    IntegrationsPlatformController,
    MenuStockController,
    ChannelOrdersController,
    CatalogPublicationController,
    CatalogCommandResolutionController,
    // Espelho INVERSO do cardapio (parceiro -> nosso). Controlador proprio pelo
    // mesmo motivo do de publicacao: a permissao e de cardapio, nao de
    // configuracao de integracao.
    CatalogImportController,
    // Preco por canal. Ate 27/08/2026 `ProductChannelPrice` so era escrita
    // dentro da importacao (catalog-import.service.ts:643) — sem rota, sem
    // DTO, sem tela: quem nao importou do iFood publicava no canal o preco do
    // salao, com a comissao do marketplace comendo a margem. Controlador
    // proprio pelo mesmo motivo dos dois de catalogo ao lado: a permissao e de
    // CARDAPIO, nao de configuracao de integracao.
    ChannelPriceController,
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
    // Vinculo item do iFood -> produto daqui no piloto de pedidos. Fora do
    // IntegrationsController porque la o mapeamento segue o pacote amplo, e
    // este controlador inteiro e do piloto (IFOOD_ORDERS_ENABLED).
    IntegrationProductLinksController,
  ],
  providers: [
    ReleaseCapabilityGuard,
    OpaqueCursorCodec,
    MenuStockService,
    CatalogPublicationService,
    CatalogCommandResolutionService,
    CatalogImportService,
    CatalogChannelPriceService,
    // Onda 2: gestao da loja no parceiro (status/pausas/horarios) — delega ao
    // adapter por duck-typing do contrato (1); adapter sem os metodos degrada
    // para "indisponivel".
    ChannelFinanceService,
    ChannelMerchantService,
    NinetyNineFoodMenuService,
    // Registrada como CLASSE aqui, nao importada de `BackgroundJobsModule`:
    // aquele modulo importa ESTE, e o import de volta seria ciclo. O estado da
    // lease vive no Postgres, entao uma segunda instancia e inofensiva — a
    // exclusao mutua continua sendo a linha da tabela, nao o objeto.
    BackgroundJobLeaseService,
    // Mesmo motivo e mesmo desenho: o checkpoint da varredura de logistica
    // (`ChannelLogisticsReporterService`) vive em `BackgroundJobWatermark`, no
    // Postgres; a instancia aqui e so o acesso a essa linha.
    BackgroundJobWatermarkService,
    SuperAdminGuard,
    FixtureBrPosAdapter,
    CsvBrPosAdapter,
    NuvemFiscalAdapter,
    IfoodAdapter,
    NinetyNineFoodAdapter,
    IfoodProductionGrantsService,
    IfoodOrdersScopeGuard,
    {
      provide: IFOOD_PRODUCTION_AUTHORIZATION,
      useExisting: IfoodProductionGrantsService,
    },
    {
      provide: INTEGRATION_ADAPTERS,
      inject: [
        ConfigService,
        FixtureBrPosAdapter,
        CsvBrPosAdapter,
        NuvemFiscalAdapter,
        IfoodAdapter,
        NinetyNineFoodAdapter,
      ],
      useFactory: (
        config: ConfigService,
        fixture: FixtureBrPosAdapter,
        _csv: CsvBrPosAdapter,
        nuvemFiscal: NuvemFiscalAdapter,
        ifood: IfoodAdapter,
        ninetyNineFood: NinetyNineFoodAdapter,
      ) =>
        selectIntegrationAdapters(
          config.get<string>('NODE_ENV', 'development'),
          fixture,
          nuvemFiscal,
          ifood,
          // 99Food so entra no registro com a flag PROPRIA ligada. Desligada
          // (o padrao), a lista e byte a byte a de antes em todo ambiente.
          config.get<string>('NINETYNINE_FOOD_ENABLED', 'false') === 'true'
            ? ninetyNineFood
            : undefined,
          // Em producao a 99Food so entra com a chave de producao PROPRIA
          // (`NINETYNINE_FOOD_PRODUCTION_ENABLED`), alem da de cima.
          ninetyNineFoodProductionOpen((key) => config.get<string>(key)),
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
    IntegrationProductLinksService,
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
    // Conferencia do CARDAPIO publicado contra o que a casa decidiu (preco,
    // nome, disponibilidade, item so do parceiro). Mesmo padrao dos outros
    // satelites — uma rodada por hora por conexao, pegando carona no ciclo do
    // scheduler —, por isso PRECISA vir antes do IntegrationSyncService.
    //
    // COSTURA PENDENTE (27/08/2026): o tick ainda nao existe. Falta injetar
    // este servico como `@Optional()` no fim do construtor de
    // `integration-sync.service.ts` e chamar `reconcileDueConnections()` num
    // try/catch em `processPending`, junto dos demais satelites. O arquivo
    // pertence a outro agente nesta onda; ate la a conferencia so roda por
    // chamada direta a `reconcileConnection`.
    CatalogReconciliationService,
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
    // O transporte saiu daqui para `http-transport.module.ts`: o trilho de
    // pagamento tambem precisa dele, e importar este modulo de la fecharia
    // o ciclo Integrations -> Delivery -> Payments. A instancia continua
    // sendo UMA por processo, que e o que o limiter e o disjuntor exigem.
  ],
  exports: [
    ReleaseCapabilityGuard,
    AdapterRegistryService,
    ChannelOrderReviewService,
    // A central por loja (public-store) le o estado da loja no parceiro por
    // aqui, com o cache e o escopo dele, em vez de falar com o adapter direto.
    ChannelMerchantService,
    MenuStockService,
    IntegrationConnectionsService,
    IntegrationKillSwitchService,
    IntegrationSyncService,
    IntegrationReconciliationService,
    // Exportado para que a costura no `IntegrationSyncService` (e a
    // reconferencia sob demanda da tela da onda 2) possa injeta-lo sem
    // reimportar este modulo inteiro.
    CatalogReconciliationService,
  ],
})
export class IntegrationsModule {}

export function selectIntegrationAdapters(
  nodeEnv: string,
  fixture: FixtureBrPosAdapter,
  nuvemFiscal: NuvemFiscalAdapter,
  ifood: IfoodAdapter,
  /**
   * Opcional. Ausente = lista identica a de antes, em todo ambiente.
   */
  ninetyNineFood?: NinetyNineFoodAdapter,
  /**
   * Producao aberta para a 99Food (`NINETYNINE_FOOD_PRODUCTION_ENABLED`). So
   * com ela o adaptador entra na lista de producao: o kernel abre os pontos
   * de producao para a 99Food com a mesma chave (`ninetynine-food-production`).
   */
  ninetyNineFoodInProduction = false,
) {
  // Fixture data must never be capable of satisfying a production baseline.
  // CSV remains unadvertised until a production-safe source loader is bound.
  return nodeEnv === 'production'
    ? [
        nuvemFiscal,
        ifood,
        ...(ninetyNineFood && ninetyNineFoodInProduction
          ? [ninetyNineFood]
          : []),
      ]
    : [
        fixture,
        nuvemFiscal,
        ifood,
        ...(ninetyNineFood ? [ninetyNineFood] : []),
      ];
}
