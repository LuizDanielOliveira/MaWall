import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { AppModule } from './app.module';
import { AuditModule } from './audit/audit.module';
import { BillsModule } from './bills/bills.module';
import { BillsService } from './bills/bills.service';
import { OrderAmendService } from './orders/order-amend.service';
import { BackgroundJobProcessor } from './background-jobs/background-job.processor';
import { CommercialModule } from './commercial/commercial.module';
import { DatabaseModule } from './database/database.module';
import { PaymentsModule } from './payments/payments.module';
import { PrismaService } from './database/prisma.service';
import { ProjectionsModule } from './projections/projections.module';
import { RealtimeModule } from './realtime/realtime.module';
import { CARD_ONLINE_PROVIDER_REGISTRY } from './payments/card-online-provider.port';
import { MercadoPagoCardRegistry } from './payments/mercadopago-card.registry';
import { MercadoPagoProviderRegistry } from './payments/mercadopago-provider.registry';
import { PaymentChargesService } from './payments/payment-charges.service';
import { PIX_ONLINE_PROVIDER_REGISTRY } from './payments/pix-online-provider.port';
import { POINT_TERMINAL_REGISTRY } from './payments/point-terminal.port';
import { MercadoPagoPointRegistry } from './payments/mercadopago-point.registry';
import { RefundIntentService } from './payments/refund-intent.service';
import { PublicStoreController } from './public-store/public-store.controller';
import { SyntheticMonitorAdmission } from './antifraud/synthetic-monitor-admission';
import { PublicCatalogController } from './public-store/public-catalog.controller';
import { PublicBranchesService } from './public-store/public-branches.service';
import { StoreCustomerSessionResolver } from './public-store/customer/store-customer.guard';
import { PublicOrderInboxService } from './public-store/public-order-inbox.service';
import { CouponsService } from './coupons/coupons.service';
import { OrdersService } from './orders/orders.service';
import { OrdersController } from './orders/orders.controller';
import { OrderIntakeContextService } from './orders/order-intake-context.service';
import { OpaqueCursorCodec } from './common/pagination/cursor-page';
import { DeliveryController } from './delivery/delivery.controller';
import { CourierLinkPublicController } from './delivery/courier-link-public.controller';
import { DeliveryRunReceiptCorrectionService } from './delivery/delivery-run-receipt-correction.service';
import { DeliveryRunReplanService } from './delivery/delivery-run-replan.service';
import { DeliveryRunReceiptService } from './delivery/delivery-run-receipt.service';
import { CourierLinkService } from './delivery/courier-link.service';
import { DeliveryIncidentService } from './delivery/delivery-incident.service';
import { DeliveryRunService } from './delivery/delivery-run.service';
import { DeliveryService } from './delivery/delivery.service';
import { DomainEventsService } from './domain-events/domain-events.service';
import { IdempotencyService } from './domain-events/idempotency.service';
import { StockService } from './inventory/stock.service';
import { OperationalAlertsService } from './operational-alerts/operational-alerts.service';
import { MetricsService } from './observability/metrics.service';
import { ChannelMerchantService } from './integrations/channel-merchant.service';
import { StorefrontBrandsService } from './public-store/storefront-brands.service';
import { IntegrationConnectionsService } from './integrations/integration-connections.service';
import { AdapterRegistryService } from './integrations/adapter-registry.service';
import { IntegrationKillSwitchService } from './integrations/integration-kill-switch.service';
import { KitchenService } from './kitchen/kitchen.service';
import { OrderReadyController } from './kitchen/order-ready.controller';
import { OrderReadyService } from './kitchen/order-ready.service';
import { ReadyActionAuthorityGuard } from './kitchen/ready-action-authority.guard';
import { ReadyOverdueWatchService } from './kitchen/ready-overdue-watch.service';

/**
 * O TESTE QUE FALTAVA, e o dia em que a falta apareceu.
 *
 * Em 26/08/2026 cinco servicos de producao cairam de uma vez — api e os quatro
 * workers — com `node dist/main` saindo com codigo 1 e NENHUMA linha de erro.
 * A causa: `PaymentsModule` ganhou providers que injetam
 * INTEGRATION_HTTP_TRANSPORT, e o modulo nao tinha como resolver esse token. O
 * Nest falha ao montar o grafo, ANTES de existir logger.
 *
 * O repositorio tinha 5.334 testes verdes e nenhum pegou. Nao por descuido: TODO
 * spec deste projeto constroi os servicos a mao (`new PaymentChargesService(...)`)
 * porque isso e rapido e isola bem. So que construir a mao pula exatamente a
 * pergunta que quebrou producao — "o container consegue montar isto?".
 *
 * Ate os specs que leem o AppModule liam METADADO: `route-authentication-contract`
 * percorre o grafo de `imports` para listar rotas, e passa com o grafo quebrado
 * porque nunca instancia nada.
 *
 * Este aqui INSTANCIA. E a unica pergunta que ele faz e a que custou os cinco
 * servicos: todo provider consegue receber o que pede?
 *
 * O Prisma e substituido de proposito. Ele exige um banco descartavel no
 * construtor (`assertIsolatedTestDatabase`), e exigir Postgres aqui faria este
 * teste ser PULADO em silencio na maquina de quem mais precisa dele — que e
 * exatamente como o defeito chegou em producao.
 */
const prismaFalso = {
  $connect: () => Promise.resolve(undefined),
  $disconnect: () => Promise.resolve(undefined),
  onModuleInit: () => Promise.resolve(undefined),
  onModuleDestroy: () => Promise.resolve(undefined),
  $on: () => undefined,
  $transaction: () => Promise.resolve(undefined),
  $queryRaw: () => Promise.resolve([]),
  $executeRaw: () => Promise.resolve(0),
};

describe('o grafo de injecao monta', () => {
  it('o container resolve todo provider do AppModule', async () => {
    const modulo = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prismaFalso)
      .compile();

    /*
     * `compile()` ja teria lancado se algum token nao resolvesse — e e esse o
     * teste. A asserção existe para o caso nao ter passado por acidente.
     */
    expect(modulo).toBeDefined();

    /*
     * AS DEPENDENCIAS `@Optional()` QUE PRECISAM ESTAR LA DE VERDADE.
     *
     * `compile()` acima prova que o grafo monta. Ele NAO prova que uma
     * dependencia opcional foi de fato injetada — e essa e uma segunda classe
     * de defeito, silenciosa de um jeito diferente: nada quebra, o processo
     * sobe, e a funcionalidade simplesmente nao existe.
     *
     * Os registries de pagamento sao `@Optional()` por um motivo pratico e
     * legitimo: dezenas de specs constroem estes servicos a mao, e torna-los
     * obrigatorios quebraria a suite inteira por uma dependencia que a maioria
     * dos casos nao exerce. O preco e este: se alguem remover o provider do
     * modulo, ou trocar o simbolo, ou reordenar os parametros do construtor do
     * controller (que os specs constroem POR POSICAO), o resultado em producao
     * e uma loja que nunca oferece cartao e um PDV que nunca emite QR — sem
     * erro, sem log, sem nada vermelho. O lojista descobre por um cliente.
     *
     * Estas asserções sao a unica coisa entre esse cenario e o ar.
     */
    const registryDeCartao = modulo.get<unknown>(
      CARD_ONLINE_PROVIDER_REGISTRY,
      { strict: false },
    );
    expect(registryDeCartao).toBeInstanceOf(MercadoPagoCardRegistry);

    const registryDePix = modulo.get<unknown>(PIX_ONLINE_PROVIDER_REGISTRY, {
      strict: false,
    });
    expect(registryDePix).toBeInstanceOf(MercadoPagoProviderRegistry);

    const registryDaMaquininha = modulo.get<unknown>(POINT_TERMINAL_REGISTRY, {
      strict: false,
    });
    expect(registryDaMaquininha).toBeInstanceOf(MercadoPagoPointRegistry);

    /*
     * E O CONTROLLER DA LOJA PUBLICA RECEBEU O DELE.
     *
     * Resolver o token no container nao basta: o `@Optional()` mora no
     * CONSTRUTOR do controller, e um parametro na posicao errada continua
     * resolvendo `undefined` com o provider presente e o modulo importado. E
     * exatamente esse o defeito que ja aconteceu neste arquivo — 21 testes
     * quebraram de uma vez com um `this.config` indefinido por dependencia nova
     * inserida no meio da lista.
     */
    const controller = modulo.get(PublicStoreController, { strict: false });
    expect(
      (controller as unknown as { cardProviders?: unknown }).cardProviders,
    ).toBeInstanceOf(MercadoPagoCardRegistry);

    /*
     * E O CONSUMIDOR DE DINHEIRO PARADO RECEBEU OS DELE.
     *
     * `payment.reconcile` (27/08/2026) existe porque as duas tarefas de
     * dinheiro do monitor inline nunca rodavam em producao. As dependencias no
     * processor sao `@Optional()` — se `PaymentsModule` sair dos imports de
     * `BackgroundJobsModule`, o grafo continua montando e o job passa a
     * FALHAR em toda execucao ('Payment reconcile worker is unavailable'),
     * enchendo a DLQ ate alguem investigar. Esta assercao move o vermelho
     * para antes do merge.
     */
    const processor = modulo.get(BackgroundJobProcessor, { strict: false });
    expect(
      (processor as unknown as { paymentCharges?: unknown }).paymentCharges,
    ).toBeInstanceOf(PaymentChargesService);
    expect(
      (processor as unknown as { refundIntents?: unknown }).refundIntents,
    ).toBeInstanceOf(RefundIntentService);

    /*
     * E O ACEITE DO LINK RECEBEU O DEBITO DO CUPOM.
     *
     * `coupons` e `@Optional()` no inbox pelo motivo de sempre (as specs o
     * constroem por posicao), e sem ele o aceite de pedido com cupom FALHA
     * FECHADO — em producao isso seria toda promocao recusada no aceite, com
     * um 503 que ninguem esperaria. Esta assercao e o que garante que o
     * container injeta o servico de verdade, na posicao certa.
     */
    const inbox = modulo.get(PublicOrderInboxService, { strict: false });
    expect((inbox as unknown as { coupons?: unknown }).coupons).toBeInstanceOf(
      CouponsService,
    );
    /*
     * E O ACEITE DO PEDIDO NA MESA RECEBEU O `OrdersService` (Loja App v5, 1c).
     *
     * `orders` e o ULTIMO `@Optional()` do inbox, pelo mesmo motivo; sem ele o
     * aceite de todo ticket `DINE_IN` responde 503 ("nao esta disponivel neste
     * processo") — fail-closed certo, mas em producao seria toda mesa do QR
     * parada na fila sem que nenhum spec unitario acusasse. `OrdersModule`
     * exporta o servico e `PublicStoreModule` o importa; esta linha e o que
     * impede que um refactor dos imports desligue a mesa em silencio.
     */
    expect((inbox as unknown as { orders?: unknown }).orders).toBeInstanceOf(
      OrdersService,
    );

    /*
     * E DESLIGAR A MARCA FECHA O IFOOD DELA (onda 2, 05/11/2026).
     *
     * `connections`, `adapters` e `killSwitch` sao `@Optional()` no fim do
     * construtor de `StorefrontBrandsService` pelo motivo de sempre (specs por
     * posicao). Sem eles a caixa "fechar tambem no iFood" responderia
     * "integracoes indisponiveis neste processo" e o iFood da marca desligada
     * continuaria vendendo — exatamente o que a onda 2 veio fechar.
     */
    const brands = modulo.get(StorefrontBrandsService, { strict: false });
    const portas = brands as unknown as {
      connections?: unknown;
      adapters?: unknown;
      killSwitch?: unknown;
      merchant?: unknown;
    };
    expect(portas.connections).toBeInstanceOf(IntegrationConnectionsService);
    expect(portas.adapters).toBeInstanceOf(AdapterRegistryService);
    expect(portas.killSwitch).toBeInstanceOf(IntegrationKillSwitchService);
    // Pausar por marca limpa o cache da central: sem a porta, o cartao mente 30 s.
    expect(portas.merchant).toBeInstanceOf(ChannelMerchantService);

    /*
     * E A BAIXA NA PORTA RECEBEU O ESTOQUE (11/09/2026).
     *
     * O passe parou de concluir pedido de entrega da loja publica com corrida
     * (homologacao do iFood): quem conclui e a baixa na porta, e e ela que
     * agora dispara o ON_ITEM_DELIVERED — o momento PADRAO da filial. `stock`
     * e `@Optional()` no `DeliveryService` porque os specs o constroem por
     * posicao; se `InventoryModule` sair dos imports de `DeliveryModule`, a
     * baixa continua funcionando e o insumo nunca sai do inventario.
     */
    /*
     * E O "FECHAR SEM RECEBER" RECEBEU O CANCELAMENTO DO PEDIDO (#523).
     *
     * `orderCancellation` NAO e `@Optional()` de proposito: ligacao quebrada
     * tem de derrubar o boot (o deploy reprova e a versao anterior fica no
     * ar), e nao virar 503 no caixa. O valor padrao do construtor e so para
     * as specs que constroem por posicao; esta linha prova que o container
     * injeta o servico de verdade.
     */
    const contas = modulo.get(BillsService, { strict: false });
    expect(
      (contas as unknown as { orderCancellation?: unknown }).orderCancellation,
    ).toBeInstanceOf(OrderAmendService);

    const delivery = modulo.get(DeliveryService, { strict: false });
    expect((delivery as unknown as { stock?: unknown }).stock).toBeInstanceOf(
      StockService,
    );
    /*
     * E O JOURNAL DA CONCLUSAO. A mesma baixa passou a CONCLUIR o pedido da
     * loja com corrida (comanda, itens e pedido DELIVERED) e a gravar
     * `order.status.changed`. `domainEvents` tem valor padrao NOOP no
     * construtor, pelos specs que o constroem por posicao: um parametro que
     * escorregue de lugar deixaria a conclusao acontecer com a projecao surda,
     * sem erro nenhum.
     */
    expect(
      (delivery as unknown as { domainEvents?: unknown }).domainEvents,
    ).toBeInstanceOf(DomainEventsService);
    /*
     * E A CONCLUSAO FISICA CANONICA (Entregas V3, 27/09/2026) RECEBEU O ESTOQUE
     * E OS ALERTAS. O nucleo e construido dentro do `DeliveryService` com as
     * dependencias dele; `alerts` e `@Optional()` no fim do construtor pelo
     * motivo de sempre. Sem o estoque, o "Entreguei" concluiria o pedido sem
     * baixar insumo; sem os alertas, a recusa da regra de estoque depois do
     * fato viraria pendencia MUDA — gravada no evento, sem ninguem avisado.
     */
    const physical = (
      delivery as unknown as {
        physical?: { stock?: unknown; alerts?: unknown };
      }
    ).physical;
    expect(physical?.stock).toBeInstanceOf(StockService);
    expect(physical?.alerts).toBeInstanceOf(OperationalAlertsService);
    /*
     * E O RECIBO DA CORRIDA (Entregas V3 6.2) CHEGOU AO CONTROLLER, COM O
     * CURSOR. `receipts` e o ultimo parametro `@Optional()` do
     * `DeliveryController` (specs constroem por posicao), e o codec e
     * `@Optional()` na leitura: sem um, a doca e o caixa responderiam 503 no
     * recibo; sem o outro, 503 no historico — com o boot verde.
     */
    const deliveryController = modulo.get(DeliveryController, {
      strict: false,
    });
    const receipts = (deliveryController as unknown as { receipts?: unknown })
      .receipts;
    expect(receipts).toBeInstanceOf(DeliveryRunReceiptService);
    expect(
      (receipts as { cursors?: unknown } | undefined)?.cursors,
    ).toBeInstanceOf(OpaqueCursorCodec);
    /*
     * E A CORRECAO DA CONTAGEM (Entregas V3 6.5), com o JOURNAL. Os dois sao
     * `@Optional()` (specs por posicao): sem o servico a rota responderia 503;
     * sem o journal a correcao continuaria certa, mas a MESMA chave deixaria
     * de devolver a mesma resposta — com o boot verde nos dois casos.
     */
    const receiptCorrections = (
      deliveryController as unknown as { receiptCorrections?: unknown }
    ).receiptCorrections;
    expect(receiptCorrections).toBeInstanceOf(
      DeliveryRunReceiptCorrectionService,
    );
    expect(
      (receiptCorrections as { idempotency?: unknown } | undefined)
        ?.idempotency,
    ).toBeInstanceOf(IdempotencyService);
    /*
     * E O REPLANEJAMENTO (Entregas V3 5.5), com o kernel. `replans` e o ultimo
     * `@Optional()` do controller e `idempotency` o ultimo do servico: sem um,
     * as duas rotas responderiam 503; sem o outro, 503
     * `IDEMPOTENCY_KERNEL_UNAVAILABLE` — com o boot verde.
     */
    const replans = (deliveryController as unknown as { replans?: unknown })
      .replans;
    expect(replans).toBeInstanceOf(DeliveryRunReplanService);
    expect(
      (replans as { idempotency?: unknown } | undefined)?.idempotency,
    ).toBeInstanceOf(IdempotencyService);
    /*
     * E O GAUGE DO LEGADO DA CORRIDA (Entregas V3, 5.0). `metrics` e
     * `@Optional()` no fim do construtor pelo motivo de sempre; sem ele o
     * instantaneo continua certo e o `/metrics` nunca diz quanto legado resta
     * — a regra de retirada do adaptador ficaria sem o numero que a decide.
     */
    expect(
      (delivery as unknown as { metrics?: unknown }).metrics,
    ).toBeInstanceOf(MetricsService);
    /*
     * E AS OCORRENCIAS DA ENTREGA (Entregas V3 4.4/4.5) CHEGARAM AO PORTAL E
     * AO RECOLHIMENTO. `incidents` e `@Optional()` no fim dos dois construtores
     * pelo motivo de sempre; sem ele o conflito de pagamento e o relato do
     * motoboy continuam gravados, mas a Central nunca e avisada — nem
     * `notifiedAt` carimbado, e o detector reemitiria para sempre.
     */
    const links = modulo.get(CourierLinkService, { strict: false });
    expect(
      (links as unknown as { incidents?: unknown }).incidents,
    ).toBeInstanceOf(DeliveryIncidentService);
    const runs = modulo.get(DeliveryRunService, { strict: false });
    expect(
      (runs as unknown as { incidents?: unknown }).incidents,
    ).toBeInstanceOf(DeliveryIncidentService);
    /*
     * E O RECIBO DA CORRIDA CHEGOU AO PORTAL (Entregas V3 6.6). `receipts` e
     * o ultimo `@Optional()` do controller publico; sem ele as duas rotas do
     * recibo responderiam 503 — com o boot verde.
     */
    const portal = modulo.get(CourierLinkPublicController, { strict: false });
    expect(
      (portal as unknown as { receipts?: unknown }).receipts,
    ).toBeInstanceOf(DeliveryRunReceiptService);
    /*
     * OS TRES `@Optional()` DE 02/10/2026, cada um com o seu defeito
     * silencioso se sumir:
     *
     *   - `syntheticMonitor` no controller da loja: sem ele o canario de
     *     producao volta a morrer no captcha (achado X1) com o boot verde;
     *   - `customerSessions` no catalogo: sem ele a aba Cupons nunca diz ao
     *     cliente logado que o boas-vindas ja foi usado;
     *   - `coupons` no servico de filiais: idem, pela outra ponta.
     */
    expect(
      (controller as unknown as { syntheticMonitor?: unknown })
        .syntheticMonitor,
    ).toBeInstanceOf(SyntheticMonitorAdmission);
    const catalogo = modulo.get(PublicCatalogController, { strict: false });
    expect(
      (catalogo as unknown as { customerSessions?: unknown }).customerSessions,
    ).toBeInstanceOf(StoreCustomerSessionResolver);
    const filiais = modulo.get(PublicBranchesService, { strict: false });
    expect(
      (filiais as unknown as { coupons?: unknown }).coupons,
    ).toBeInstanceOf(CouponsService);
    /*
     * E O CONTEXTO DO NOVO PEDIDO (08/11/2026). `intakeContext` e o ultimo
     * `@Optional()` do `OrdersController` (specs por posicao); sem ele
     * `GET /orders/intake-context` responderia 503 com o boot verde, e o
     * caixa perderia o aviso de loja pausada e o chip de marca.
     */
    const pedidos = modulo.get(OrdersController, { strict: false });
    expect(
      (pedidos as unknown as { intakeContext?: unknown }).intakeContext,
    ).toBeInstanceOf(OrderIntakeContextService);
    /*
     * E O PRONTO PELO TEMPO (15/11/2026). O confirmar, o +5 e a hora do
     * servidor da Tela de Tudo moram no `KitchenModule` (controller, servico
     * e o guard das acoes, que e provider para esta prova o alcancar). O
     * servico grava pelo nucleo unico da cozinha, entao ele PRECISA receber o
     * `KitchenService` de verdade. E o vigia do pronto vencido mora no
     * `ReadyOverdueModule`, chegando ao processor dos jobs como o ultimo
     * `@Optional()`: sem ele, o tique `kitchen.ready-overdue.scan` falha com
     * o boot verde e nenhum aviso nasce na Central.
     */
    const pronto = modulo.get(OrderReadyController, { strict: false });
    expect(
      (pronto as unknown as { orderReady?: unknown }).orderReady,
    ).toBeInstanceOf(OrderReadyService);
    const servicoDoPronto = modulo.get(OrderReadyService, { strict: false });
    expect(
      (servicoDoPronto as unknown as { kitchenService?: unknown })
        .kitchenService,
    ).toBeInstanceOf(KitchenService);
    expect(
      modulo.get(ReadyActionAuthorityGuard, { strict: false }),
    ).toBeInstanceOf(ReadyActionAuthorityGuard);
    const processador = modulo.get(BackgroundJobProcessor, { strict: false });
    expect(
      (processador as unknown as { readyOverdueWatch?: unknown })
        .readyOverdueWatch,
    ).toBeInstanceOf(ReadyOverdueWatchService);
    await modulo.close();
  }, 120_000);

  /**
   * O SEGUNDO CASO, e a classe de defeito que o primeiro NAO enxerga.
   *
   * O caso acima monta o `AppModule` inteiro. Isso responde "producao sobe?" e
   * responde bem — mas responde bem DEMAIS: `SecretsModule`, `DatabaseModule` e
   * `AuthModule` sao `@Global()`, entao basta que UM modulo qualquer do grafo
   * os carregue para que os tokens deles fiquem disponiveis em todo lugar. Um
   * modulo que injeta `SecretResolverService` sem importar `SecretsModule`
   * passa aqui, todo dia, sem sintoma.
   *
   * Foi exatamente o que aconteceu em 26/08/2026: `CommercialModule` ganhou o
   * adapter de cobranca do Mercado Pago, que injeta QUATRO dependencias, e o
   * modulo declarou UMA das duas importacoes que faltavam. O sistema subiu. O
   * que quebrou foi todo `Test.createTestingModule` que monta o modulo sozinho
   * — e essa suite e `workflow_dispatch`, entao o CI de PR nao a executa.
   *
   * Este caso monta os modulos de dinheiro SOZINHOS, com o minimo explicito ao
   * lado, e pergunta a unica coisa que o primeiro nao pergunta: este modulo se
   * sustenta pelo que ele proprio declara, ou so pelo que outro carregou antes?
   *
   * ONDE FICA A LINHA, e por que ela nao e "zero globais".
   *
   * Este repositorio usa `@Global()` para INFRAESTRUTURA de verdade —
   * configuracao, banco, auditoria, realtime — e dezenas de modulos contam com
   * isso ha meses. Exigir que cada um os declare seria um refatoramento do
   * projeto inteiro disfarçado de teste, e reprovaria codigo que nao tem
   * defeito nenhum.
   *
   * Entao a infraestrutura entra aqui, nominalmente, e o que o teste cobra e o
   * resto: toda dependencia de DOMINIO que o modulo injeta tem de vir de um
   * `imports` que ele mesmo escreveu. `SecretsModule` NAO esta nesta lista de
   * proposito — era ele que faltava, e e ele que o teste tem de continuar
   * cobrando. Se amanha um modulo de dinheiro passar a injetar um servico de
   * outro dominio sem importar o modulo dele, este caso fica vermelho antes do
   * merge, e nao numa suite que o CI de PR nao executa.
   */
  it.each([
    ['PaymentsModule', PaymentsModule],
    ['CommercialModule', CommercialModule],
    // O "fechar sem receber" (#523) injeta o cancelamento do pedido.
    ['BillsModule', BillsModule],
  ])(
    '%s se sustenta sozinho, sem o AppModule por baixo',
    async (_nome, alvo) => {
      const modulo = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
          DatabaseModule,
          AuditModule,
          ProjectionsModule,
          RealtimeModule,
          alvo,
        ],
      })
        .overrideProvider(PrismaService)
        .useValue(prismaFalso)
        .compile();

      expect(modulo).toBeDefined();
      await modulo.close();
    },
    120_000,
  );
});
