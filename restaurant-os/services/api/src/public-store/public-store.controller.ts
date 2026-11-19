import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Ip,
  NotFoundException,
  Inject,
  Optional,
  Param,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
  UseGuards,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  OrderChannel,
  PaymentChargeRail,
  PaymentChargeStatus,
  PublicOrderPaymentIntent,
  PublicOrderOnlinePixMode,
  PublicOrderTicketStatus,
} from '@prisma/client';
import { MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';
import type { Response } from 'express';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { CouponUnavailableException } from '../coupons/coupons.service';
import { invalidSavedCard } from '../payments/mercadopago-wallet.client';
import { publicStoreTokenKeyring } from './public-store-token-keyring';
import { tenantRefOf } from './storefront-vitrine';
import { PrismaService } from '../database/prisma.service';
import { runCriticalPublicCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { CurrentStore } from './decorators/current-store.decorator';
import { readPublicStoreStatus } from './branch-opening-hours.service';
import {
  DELIVERY_LOCATION_UNAVAILABLE,
  DeliveryQuoteService,
  quoteInputsFingerprint,
} from './delivery-quote.service';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { MarketingAttributionDto } from './dto/marketing-attribution.dto';
import { associateMarketingAttribution } from '../marketing/marketing-attribution.service';
import { publicCashChangeLimit } from './payment-intent';
import { PublicQuoteDto } from './dto/public-quote.dto';
import {
  StorefrontBeaconDto,
  readTrafficOrigin,
} from './dto/storefront-beacon.dto';
import { StorefrontTelemetryService } from './storefront-telemetry.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import {
  CaptchaService,
  captchaAdmission,
  type CaptchaVerdict,
} from '../antifraud/captcha.service';
import {
  SYNTHETIC_MONITOR_ADMISSION_HEADER,
  SyntheticMonitorAdmission,
  isSyntheticCanaryShape,
} from '../antifraud/synthetic-monitor-admission';
import { CheckoutAttemptGuardService } from './checkout-attempt-guard.service';
import {
  addressMapUnavailable,
  captchaRequired,
  couponUnavailable,
  fulfillmentUnavailable,
  idempotencyKeyMismatch,
  paymentMethodUnavailable,
} from './public-store-error-copy';
import {
  podeOferecerCartao,
  resolveOnlineCardPolicy,
  type OnlineCardAccount,
} from './online-card-policy';
import {
  CARD_ONLINE_PROVIDER_REGISTRY,
  type CardOnlineProviderRegistry,
} from '../payments/card-online-provider.port';
import { podeOferecerPix, resolveOnlinePixMode } from './online-pix-policy';
import {
  ONLINE_PAYMENT_ROUTER,
  type OnlinePaymentRouter,
} from '../payments/online-payment-router';
import {
  PIX_ONLINE_PROVIDER_REGISTRY,
  type PixOnlineProviderRegistry,
} from '../payments/pix-online-provider.port';
import { PublicGeocodingService } from './public-geocoding.service';
import { etagOf, PublicMenuService } from './public-menu.service';
import { StorefrontFunnelService } from './storefront-funnel.service';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { journeyStepOf, projectPublicTracking } from './public-order-tracking';
import {
  PublicOrderService,
  hashTrackingToken,
  scheduledOrderRequiresStrictCaptcha,
} from './public-order.service';
import type { ResolvedStore } from './public-store-resolver.service';
import {
  PublicStoreVitrineService,
  VITRINE_OFF,
} from './public-store-vitrine.service';
import { PublicStoreGuard } from './public-store.guard';
import {
  DeliveryQuoteQuotaExceededException,
  QuoteQuotaService,
} from './quote-quota.service';
import { ITEM_NOTE_MAX, sanitizeText } from './sanitize';
import {
  OPEN_STORE_ACCOUNT_GATE,
  StoreAccountGate,
} from './store-account-gate';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { StoreCustomerSessionResolver } from './customer/store-customer.guard';
import { PublicOrderContextService } from './public-order-context.service';
import {
  assertPublicOrderCaller,
  PublicOrderProtocolBoundary,
} from './public-order-context';
import { TrackingV5EnrichmentService } from './tracking-v5-enrichment.service';
import {
  accountRequirementOf,
  customerLoginAvailable,
} from './store-account-requirement';
import { CustomerRegistrationCapService } from './customer/customer-registration-cap';
import {
  readPublicTrackingPaymentView,
  readPublicTrackingView,
} from './public-tracking-view';
import { cardRefusalReasonOf } from '../payments/payment-charges.service';

const PUBLIC_ORDER_IDEMPOTENCY = {
  create: {
    scope: 'public-order.create',
    unorderedArrayPaths: ['/items', '/items/*/modifiers'],
  },
  cancel: { scope: 'public-order.cancel' },
} as const;

/**
 * A fronteira externa do storefront. Sete rotas, todas declaradas em
 * `EXPECTED_PUBLIC_ROUTES` do contrato de inventário — uma oitava rota pública
 * adicionada aqui deixa o CI vermelho até alguém revisar e declarar.
 *
 * O `@PublicRoute` no nível da classe libera do `JwtAuthGuard` global; o
 * `PublicStoreGuard` toma o lugar dele, resolvendo o slug, vinculando o tenant
 * e exigindo isolamento estrito. Não é uma rota sem guarda: é uma rota com
 * outro guarda.
 */
@PublicRoute(
  'Storefront do consumidor final, que nao possui conta no sistema. Autorizada ' +
    'pelo PublicStoreGuard: slug unico e ativo de loja publicada, tenant vinculado ' +
    'ao contexto e isolamento estrito exigido na requisicao. O POST nao cria Order ' +
    'nem comanda — grava intencao com teto de valor, isca e uso unico por ' +
    'clientRequestId, e so o aceite autenticado do operador materializa o pedido.',
)
@ApiExcludeController()
@UseGuards(PublicStoreGuard)
@Controller('public/v1')
export class PublicStoreController {
  constructor(
    private readonly menu: PublicMenuService,
    private readonly orders: PublicOrderService,
    private readonly geocoding: PublicGeocodingService,
    private readonly quotes: DeliveryQuoteService,
    private readonly prisma: PrismaService,
    private readonly quota: QuoteQuotaService,
    private readonly signals: PublicStorefrontSignalsService,
    /*
     * O outro lado do link, e nao um segundo servico de ticket. O cancelamento
     * do cliente e uma TRANSICAO do ticket, irma do aceite e da recusa: mora
     * onde elas moram, senao o proximo estado do ticket nasce num terceiro
     * arquivo e a regra de "quem pode virar o que" deixa de existir num lugar
     * so.
     */
    private readonly inbox: PublicOrderInboxService,
    private readonly config: ConfigService,
    @Optional() private readonly idempotency?: IdempotencyService,
    /*
     * ULTIMO, e OPCIONAL, pelos dois motivos que o `idempotency` acima ja tem:
     * os specs deste controller constroem por POSICAO, entao dependencia nova no
     * meio desloca todas as seguintes — foi assim que 21 testes quebraram de uma
     * vez com um `this.config` indefinido. E contar visita e observabilidade:
     * um controller que nao sobe por falta do contador seria a observabilidade
     * derrubando a coisa observada.
     */
    @Optional() private readonly funnel?: StorefrontFunnelService,
    /*
     * AS DUAS DEFESAS ANTIFRAUDE ENTRAM POR ÚLTIMO E OPCIONAIS, pela regra que
     * o `funnel` acima já documenta: os specs deste controller constroem por
     * POSIÇÃO, então dependência nova no meio desloca todas as seguintes.
     *
     * `@Optional` aqui NÃO significa "defesa opcional". O captcha desligado é
     * uma decisão do operador (env ausente), enquanto `captcha === undefined` é
     * um controller montado à mão num teste — e nos dois casos o comportamento
     * correto é o mesmo do repositório antes desta frente existir: seguir com
     * a isca, o tempo mínimo e os tetos. O que NÃO pode acontecer é o
     * controller deixar de subir em produção por causa disso, e é o módulo que
     * garante a injeção real.
     */
    @Optional() private readonly captcha?: CaptchaService,
    @Optional() private readonly attempts?: CheckoutAttemptGuardService,
    /*
     * O REGISTRY DE CARTAO ENTRA POR ULTIMO E OPCIONAL, pela regra que os dois
     * de cima ja documentam: os specs deste controller constroem por POSICAO, e
     * dependencia nova no meio desloca todas as seguintes.
     *
     * `@Optional` aqui significa exatamente o que precisa significar: ausente,
     * a loja nao oferece cartao. Nao ha credencial global para cair dentro, e
     * um controller montado a mao num teste deve se comportar como uma
     * instalacao sem cartao — nunca como uma que cobra numa conta qualquer.
     */
    @Optional()
    @Inject(CARD_ONLINE_PROVIDER_REGISTRY)
    private readonly cardProviders?: CardOnlineProviderRegistry,
    /*
     * O REGISTRY DE PIX, pelo mesmo motivo do de cartao ao lado: responder se a
     * filial TEM CONTA capaz de receber antes de a loja anunciar que recebe.
     *
     * `@Optional` significa o que precisa significar: ausente, a resposta e
     * "nao sabemos", e "nao sabemos" fecha o Pix — ver `resolveOnlinePixMode`.
     * Anunciar Pix sem saber se ha conta e prometer ao cliente um pagamento que
     * pode nao existir, e ele so descobre depois de fechar a sacola.
     */
    @Optional()
    @Inject(PIX_ONLINE_PROVIDER_REGISTRY)
    private readonly pixProviders?: PixOnlineProviderRegistry,
    /*
     * A TELEMETRIA DA LOJA ENTRA POR ULTIMO E OPCIONAL, pela regra que o
     * `funnel` acima ja documenta e pelo mesmo argumento dele: os specs deste
     * controller constroem por POSICAO, entao dependencia nova no meio desloca
     * todas as seguintes.
     *
     * `@Optional` aqui significa exatamente o que significa no `funnel`: um
     * controller montado a mao num teste nao tem telemetria, e o comportamento
     * correto e o do repositorio antes desta frente existir — a loja serve o
     * cardapio e recebe o pedido igual. O que NAO pode acontecer e a loja deixar
     * de subir porque o receptor de diagnostico faltou; seria a observabilidade
     * derrubando a coisa observada, que e o defeito que esta frente existe para
     * NAO cometer.
     */
    @Optional() private readonly telemetry?: StorefrontTelemetryService,
    /*
     * O PORTAO DA CONTA DO RESTAURANTE — ver `store-account-gate.ts` para o
     * defeito que ele fecha e para o que ele deliberadamente NAO fecha.
     *
     * POR ULTIMO pela regra que os cinco parametros acima ja documentam. E o
     * UNICO deles que nao e `@Optional()`, de proposito e pelo mesmo contrato
     * do `OPEN_POS_CORE_GATE` em `orders.controller.ts`: o tipo continua
     * declarado, entao o Nest resolve o provider de verdade e o boot morre se
     * ele faltar. O default so alcanca quem constroi este controller a mao com
     * menos argumentos — um spec, nunca producao. "Loja de cliente cortado nao
     * recebe pedido" nao pode depender de alguem lembrar de registrar um
     * opcional.
     */
    private readonly account: StoreAccountGate = OPEN_STORE_ACCOUNT_GATE,
    /*
     * A VITRINE v5 (Loja App v5, plano §3.2) — POR ULTIMO E OPCIONAL, pela
     * regra que o `funnel` acima documenta: os specs deste controller
     * constroem por POSICAO.
     *
     * `@Optional` aqui significa o que significa no `funnel`: um controller
     * montado a mao sem o servico publica a vitrine "desligada"
     * (`VITRINE_OFF`, cada chave no padrao "ausente/nulo = desligado"), que e
     * o comportamento da API antes desta frente existir. O modulo registra o
     * servico de verdade; sem esta linha em `public-store.module.ts` a loja
     * subiria sem banner, sem filiais e sem clube, em silencio.
     */
    @Optional() private readonly vitrine?: PublicStoreVitrineService,
    /*
     * QUEM RESOLVE O BEARER OPCIONAL DA CONTA DO CLIENTE (Loja App v5, B2).
     *
     * `POST /quote` e `POST /orders` aceitam um `Authorization: Bearer` que
     * NAO e exigido: com ele o cupom preso a uma conta pode ser aplicado (S-13)
     * e o ticket nasce ligado a conta (S-09); sem ele, ou com token ruim, o
     * pedido segue como visitante — um Bearer invalido NUNCA derruba a compra
     * de quem nao tem conta. POR ULTIMO e `@Optional()` pela regra dos
     * parametros acima (specs constroem por posicao); ausente, `accountId` e
     * `null` sempre.
     */
    @Optional()
    private readonly customerSessions?: StoreCustomerSessionResolver,
    /*
     * QUEM MONTA O BLOCO V5 DO ACOMPANHAMENTO (Loja App v5, B3 — costura
     * aplicada pelo verificador da onda 1b).
     *
     * `GET /t/:token` ganha onze chaves opcionais (itens, entregador, mapa,
     * avaliacao, mesa) com o interruptor D30 (`TRACKING_V5_KEYS_EMIT_AFTER`)
     * ou opt-in expresso `view=v5` de um parser capaz — e quem le o banco para
     * elas e este servico, nunca o controller. POR ULTIMO e `@Optional()` pela regra
     * dos parametros acima: um controller montado a mao sem ele publica o
     * corpo historico de treze chaves, byte-identico ao de antes desta frente,
     * que e tambem o que a API publica em producao ate o dono fixar a data.
     */
    @Optional()
    private readonly trackingV5?: TrackingV5EnrichmentService,
    @Optional() private readonly orderContexts?: PublicOrderContextService,
    /*
     * A ADMISSAO DO CANARIO (02/10/2026, decisao D6) — ver
     * `antifraud/synthetic-monitor-admission.ts`. POR ULTIMO e `@Optional()`
     * pela regra de todos os parametros acima (specs constroem por posicao).
     * Ausente significa o que precisa significar: ninguem pula o captcha.
     */
    @Optional()
    private readonly syntheticMonitor?: SyntheticMonitorAdmission,
    /*
     * O TETO DE CADASTRO POR FILIAL (M1 da revisao de seguranca da R1+R2). POR
     * ULTIMO e `@Optional()` pela regra de todos os parametros acima. Ausente,
     * a exigencia de conta nao le o teto (conta como aberto) — o comportamento
     * de antes desta correcao, so num controller montado a mao.
     */
    @Optional()
    private readonly registrationCap?: CustomerRegistrationCapService,
    /*
     * QUEM RECEBE CADA METODO (Mercado Pago ou PagBank). POR ULTIMO e
     * `@Optional()` pela regra acima. Ausente, a loja pergunta direto aos
     * registries do Mercado Pago, como antes do PagBank existir.
     */
    @Optional()
    @Inject(ONLINE_PAYMENT_ROUTER)
    private readonly paymentRouter?: OnlinePaymentRouter,
  ) {}

  /**
   * O cadastro de conta nova esta aberto nesta filial? So e lido quando muda a
   * resposta — exigencia gravada, login ligado na filial e na plataforma —, para
   * a loja que nao exige conta nao pagar uma leitura do contador por pedido.
   */
  private async registrationOpenFor(
    store: ResolvedStore,
    input: {
      required: boolean;
      branchLoginEnabled: boolean;
      loginAvailable: boolean;
    },
  ): Promise<boolean | undefined> {
    if (
      !this.registrationCap ||
      !input.required ||
      !input.branchLoginEnabled ||
      !input.loginAvailable
    )
      return undefined;
    return (
      (await this.registrationCap.state({
        tenantId: store.tenantId,
        branchId: store.branchId,
      })) === 'OPEN'
    );
  }

  /**
   * Cabeçalho da loja: nome, marca, tempo de preparo, aviso.
   *
   * CACHEAVEL E REVALIDAVEL, como o `/menu` — e era a unica das rotas publicas
   * sem `Cache-Control` (PUB-02/PERF-012, auditoria de 02/09/2026). Sem
   * diretiva, um cache intermediario aplicava heuristica de frescor sobre um
   * corpo que carregava um `cartSession` assinado novo a cada chamada: seis
   * horas depois, todo cliente atras daquele cache recebia o MESMO token
   * vencido, e o passo de endereco travava num laco de "recarregue a pagina"
   * que recarregar nao quebra. A sessao saiu deste corpo (ver `session`) e o
   * que sobrou e o mesmo para todo visitante — por isso `public` e um ETag
   * derivado do conteudo, que responde 304 quando nada mudou.
   *
   * `max-age=0, must-revalidate` e deliberado: e NESTA requisicao que a visita
   * do funil e contada (`observeVisit`), e um acerto de cache que nao chegasse
   * a origem seria uma visita que nunca existiu para o dono.
   */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=0, must-revalidate')
  @Get('s/:storeSlug')
  async store(
    @CurrentStore() store: ResolvedStore,
    /**
     * DE ONDE O CLIENTE VEIO — a promessa que `apps/menu/serve.mjs` fazia por
     * escrito e ninguem cumpria.
     *
     * Aquele arquivo justifica uma decisao de seguranca REAL — a loja abriu mao
     * de `no-referrer`, que e o que o admin usa, e ficou em
     * `origin-when-cross-origin` — com a frase "o restaurante consegue ver que o
     * trafego veio do Instagram". O custo foi pago em 2026 e o beneficio nunca
     * existiu: nenhuma linha do sistema lia origem nenhuma, e a tela do funil
     * nao tinha onde mostrar.
     *
     * E o cabecalho nao entregava isso nem se alguem lesse: `Referrer-Policy`
     * governa o referer que a pagina MANDA para fora, e nao o `Referer` que o
     * Instagram manda para ca. Quem sabe e o navegador do cliente, e por isso a
     * classificacao acontece la (`trafficOriginOf`) e chega aqui ja reduzida a
     * UMA de seis palavras.
     *
     * NA QUERY DESTA ROTA, e nao numa rota nova, porque esta e a requisicao em
     * que a visita e contada: origem e visita nascem no mesmo instante, sem uma
     * segunda ida a rede por visitante anonimo — que numa loja onde a maioria
     * abre e fecha a aba seria dobrar o custo do publico que menos rende.
     *
     * `readTrafficOrigin` devolve `null` para qualquer coisa fora do
     * vocabulario, e `null` simplesmente nao registra. Recusar a requisicao
     * seria deixar a loja em branco por causa de um parametro de telemetria — a
     * observabilidade derrubando a coisa observada.
     */
    @Query('from') from?: string,
    /*
     * Opcional pelo mesmo motivo do `/quote`: os contratos unitarios chamam o
     * metodo a mao, sem objeto de resposta, e so o ETag depende dele.
     */
    @Res({ passthrough: true }) response?: Response,
  ) {
    /*
     * A ABERTURA DA LOJA — a metade de cima do funil, que nao existia.
     *
     * Sem ela nao ha conversao: os contadores comecavam no ticket criado, entao
     * "quantos abriram e fecharam a aba" era invisivel, e o dono nao tinha como
     * saber se o link vende.
     *
     * SEM `await` de proposito. Contar visita e observabilidade, e ela nao pode
     * atrasar (nem derrubar) a entrega do cardapio: o servico ja engole a
     * propria falha, e o `void` garante que nem a latencia da escrita entra no
     * caminho de quem esta com fome.
     */
    void this.funnel?.observeVisit({
      tenantId: store.tenantId,
      branchId: store.branchId,
      at: new Date(),
    });

    /*
     * A ORIGEM ANDA AO LADO DA VISITA, e nao DENTRO dela.
     *
     * `observeVisit` promete por escrito "nao recebe nem guarda nada do
     * visitante. So (filial, hora)", e o spec dele chega a fixar a aridade para
     * que ninguem acrescente um campo em silencio. Essa promessa continua
     * inteira: a origem e uma segunda observacao, com o mesmo escopo e nenhuma
     * escrita de banco.
     */
    const origin = readTrafficOrigin(from);
    if (origin) {
      this.telemetry?.observeEntryOrigin({
        tenantId: store.tenantId,
        branchId: store.branchId,
        origin,
      });
    }

    const release = this.releaseCapabilities();
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: {
        accentColor: true,
        publicStoreTheme: true,
        publicStorePrepMinutesMin: true,
        publicStorePrepMinutesMax: true,
        publicStoreNotice: true,
        publicOrderMinTotalCents: true,
        publicOrderMaxChangeCents: true,
        allowOverpayment: true,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: true,
        publicOrderMaxTotalCents: true,
        publicOrderMaxItems: true,
        publicOrderOnlinePixMode: true,
        publicOrderPrepayAboveCents: true,
        publicOrderAcceptsVoucher: true,
        publicOrderAcceptsOnlineCard: true,
        publicOrderCardMaxInstallments: true,
        publicOrderCardMinInstallmentCents: true,
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsCardOnDelivery: true,
        publicOrderAcceptsPixOnDelivery: true,
        publicOrderPaymentFirst: true,
        /*
         * AS COLUNAS DA VITRINE v5 (plano §3.1), na MESMA consulta: uma
         * segunda ida a `BranchSettings` por visita seria trabalho puro no
         * caminho mais quente da loja. Quem as traduz em payload e
         * `PublicStoreVitrineService`; aqui elas so viajam.
         */
        publicHomeVariant: true,
        publicProductVariant: true,
        publicCheckoutVariant: true,
        publicShowRating: true,
        publicRatingMinReviews: true,
        publicRatingSum: true,
        publicRatingCount: true,
        publicShowDistance: true,
        publicShowBranchSwitcher: true,
        publicNewBadgeDays: true,
        publicUpsellProductIds: true,
        publicLoyaltyTeaser: true,
        publicOrderAcceptsTable: true,
        publicDeliveryExtraMinutes: true,
        publicScheduleEnabled: true,
        publicScheduleMinLeadMinutes: true,
        publicScheduleMaxDays: true,
        publicScheduleSlotMinutes: true,
        publicTrackingShowsItems: true,
        publicTrackingShowsCourier: true,
        publicTrackingShowsMap: true,
        publicReviewsEnabled: true,
        publicCustomerLoginEnabled: true,
        publicRequireCustomerAccountBeforePayment: true,
        publicContactViaWhatsApp: true,
        publicStoreCoverFocalX: true,
        publicStoreCoverFocalY: true,
      },
    });

    /*
     * A VITRINE v5 — as leituras a mais (banner, story, horario, clube, cupom
     * de boas-vindas, filiais irmas), num servico proprio para o bloco
     * congelado abaixo nao crescer. Ver `PublicStoreVitrineService`.
     */
    const vitrine = this.vitrine
      ? await this.vitrine.build(store, settings, release)
      : VITRINE_OFF;

    /*
     * A CONTA DE CARTAO DA FILIAL — consultada SO quando ha chance de importar.
     *
     * Esta rota e o cardapio: ela e recarregada por todo visitante anonimo, e
     * uma consulta por pageview para descobrir que a filial nem aceita cartao
     * seria trabalho puro no caminho mais quente da loja. As duas condicoes
     * baratas (`podeOferecerCartao`) ja moram em memoria aqui.
     *
     * `publicKeyFor` NAO abre credencial e NAO renova token: ele responde uma
     * pergunta de tela. Colocar o cofre no caminho de uma rota publica anonima
     * seria transformar uma leitura barata numa operacao privilegiada por
     * visita.
     */
    let contaDeCartao: OnlineCardAccount | null = null;
    if (
      this.cardProviders &&
      podeOferecerCartao(
        release.PUBLIC_CARD_ONLINE,
        settings && {
          acceptsOnlineCard: settings.publicOrderAcceptsOnlineCard,
        },
      )
    ) {
      if (this.paymentRouter) {
        // Mercado Pago ou PagBank: a loja carrega o SDK de quem vai cobrar.
        contaDeCartao = await this.paymentRouter.cardAccountFor({
          tenantId: store.tenantId,
          branchId: store.branchId,
        });
      } else {
        const chave = await this.cardProviders.publicKeyFor({
          tenantId: store.tenantId,
          branchId: store.branchId,
        });
        contaDeCartao = chave
          ? { provider: 'mercadopago', publicKey: chave }
          : null;
      }
    }

    /*
     * A CONTA DE PIX DA FILIAL — a mesma pergunta, o mesmo cuidado de custo.
     *
     * `null` = nao perguntamos (a filial nem oferece Pix, ou nao ha registry
     * neste processo), e nao "nao tem". Os dois casos fecham o Pix, mas por
     * caminhos diferentes: o primeiro nem gasta a consulta.
     *
     * `availableFor` NAO abre credencial e NAO renova token — ele responde uma
     * pergunta de tela. Este e o consumidor que faltava: o metodo existia no
     * registry desde o inicio, com o comentario dizendo "para a tela poder
     * esconder o botao", e nenhuma tela chamava.
     */
    let contaDePixPronta: boolean | null = null;
    if (
      this.pixProviders &&
      podeOferecerPix(
        release.PUBLIC_PIX_ONLINE,
        settings?.publicOrderOnlinePixMode ?? null,
      )
    ) {
      contaDePixPronta = await (
        this.paymentRouter ?? this.pixProviders
      ).availableFor({
        tenantId: store.tenantId,
        branchId: store.branchId,
      });
    }

    const payload = {
      name: store.name,
      slug: store.slug,
      logoUrl: store.logoUrl,
      currency: store.currency,
      locale: store.locale,
      /*
       * IDENTIDADE DA LOJA — sete dados que existiam e nao viajavam.
       *
       * `timezone` era resolvido e DESCARTADO, entao a confirmacao formatava a
       * hora do pedido no fuso do APARELHO: quem pedia viajando via um horario
       * que nunca existiu. `addressLabel` existia com a retirada ligada por
       * padrao e a tela dizendo "Retirada no balcao" sem NUNCA dizer qual
       * balcao — o cliente terminava o pedido e procurava o restaurante no
       * Google. E quatro frases mandam falar com a loja sem dar o telefone:
       * quatro becos sem saida.
       */
      coverUrl: store.coverUrl,
      /*
       * O PONTO FOCAL DA CAPA (onda R1): 0-100 em X e Y, para a loja usar como
       * `object-position`. Sem linha de settings, o centro — o mesmo
       * enquadramento que toda capa tinha antes deste campo.
       */
      coverFocal: store.brandId
        ? { x: 50, y: 50 }
        : {
            x: settings?.publicStoreCoverFocalX ?? 50,
            y: settings?.publicStoreCoverFocalY ?? 50,
          },
      description: store.description,
      addressLabel: store.addressLabel,
      contactPhone: store.contactPhone,
      timezone: store.timezone,
      // A cor da filial atravessa para a página pública: o link é da marca do
      // restaurante, não da nossa.
      accentColor: store.brandAccentColor ?? settings?.accentColor ?? null,
      /*
       * O TEMA — decisão da marca, não do aparelho do cliente.
       *
       * Minúsculas na fronteira pelo mesmo motivo do `onlinePayment.pix` logo
       * abaixo: o enum do banco é o NOSSO vocabulário e pode crescer; o que a
       * vitrine consome é um contrato pequeno e estável.
       *
       * Sem release capability por trás disto de propósito. Tema não liga nem
       * desliga capacidade nenhuma — é aparência, e uma loja com a cor errada é
       * um problema de marca, nunca de dinheiro ou de dado. O cliente já cai no
       * claro sozinho quando o campo não chega (`resolveTheme`), então uma API
       * antiga continua servindo a loja, só que sempre clara.
       */
      theme: (settings?.publicStoreTheme ?? 'LIGHT').toLowerCase(),
      prepMinutes: {
        min: settings?.publicStorePrepMinutesMin ?? 20,
        max: settings?.publicStorePrepMinutesMax ?? 40,
      },
      notice: settings?.publicStoreNotice ?? null,
      minOrderCents: settings?.publicOrderMinTotalCents ?? 0,
      // A tela precisa do teto para mostrar o limite ANTES de o cliente digitar
      // um valor que sera recusado no envio.
      maxChangeCents: settings?.publicOrderMaxChangeCents ?? 10_000,
      pickupMaxChangeCents: publicCashChangeLimit(
        {
          publicOrderMaxChangeCents:
            settings?.publicOrderMaxChangeCents ?? 10_000,
          allowOverpayment: settings?.allowOverpayment,
        },
        'PICKUP',
      ),
      /*
       * OS TETOS DO PEDIDO, PELO MESMO MOTIVO DO TROCO — e o troco ja tinha
       * resolvido isso, o pedido nao.
       *
       * Sem eles o cliente monta R$ 600 de sacola, digita nome, telefone e
       * endereco, confirma o pino, e SO ENTAO leva "O pedido passou do limite
       * aceito pelo link". O trabalho inteiro dele e descartado por uma regra
       * que o servidor conhecia desde o primeiro toque.
       */
      /*
       * O TETO PARA FILIAL SEM LINHA DE SETTINGS.
       *
       * Aponta para `MAX_PUBLIC_ORDER_CENTS` e nao para um literal: este
       * fallback ja divergiu do default do schema uma vez — o schema subiu para
       * o teto da plataforma e este numero ficou em R$ 500, entao a filial sem
       * settings continuaria recusando encomenda grande enquanto a vizinha
       * aceitava. Duas fontes para o mesmo numero e garantia de divergir.
       */
      maxOrderCents:
        settings?.publicOrderMaxTotalCents ?? MAX_PUBLIC_ORDER_CENTS,
      maxItems: settings?.publicOrderMaxItems ?? 30,
      // Quais modalidades esta filial aceita HOJE. Sem isto a tela oferece
      // entrega para toda loja e o cliente so descobre que nao ha entrega
      // depois de escolher a comida, digitar o CEP e conferir o pino — e a
      // entrega vem DESLIGADA por padrao no schema, entao esse beco sem saida
      // era o caminho normal, nao a excecao. Os mesmos dois campos que o
      // `PublicOrderService` usa para recusar o envio.
      /*
       * A SESSAO DE CARRINHO NAO MORA MAIS AQUI. Ate 02/09/2026 ela nascia
       * neste corpo ("reaproveitar a porta que ja existe custa zero superficie
       * nova"), e o custo apareceu do outro lado: um token novo por chamada
       * torna o corpo incacheavel por construcao — e sem `Cache-Control` ele
       * era cacheado mesmo assim, com o token dentro. Hoje ela nasce em
       * `GET /s/:storeSlug/session`, com `no-store`, e a loja so a pede quando
       * vai cotar. Ver `session`.
       */
      fulfillment: {
        pickup:
          release.PUBLIC_PICKUP &&
          (settings?.publicOrderAcceptsPickup ?? false),
        delivery:
          release.PUBLIC_DELIVERY &&
          (settings?.publicOrderAcceptsDelivery ?? false),
        // NA MESA pelo QR (D5): `PUBLIC_TABLE` × `publicOrderAcceptsTable`.
        // A presenca e provada no envio (mesa ABERTA pelo garcom, 1c).
        table: vitrine.fulfillmentTable,
      },
      capabilities: {
        coupon: release.PUBLIC_COUPON,
        /*
         * "ESTA API CONFERE O CUPOM CONFIRMADO" (02/10/2026): o `POST /orders`
         * aceita `confirmedCouponCode` e recusa com `QUOTE_STALE` o token que
         * nao carrega o cupom que a tela mostrou. A loja so manda o campo
         * quando le `true` aqui — contra uma API anterior a chave nao vem, e
         * o `forbidNonWhitelisted` transformaria o campo novo em 400 em todo
         * pedido com cupom. Sem cupom ligado, nada a confirmar.
         */
        couponConfirmation: release.PUBLIC_COUPON,
        // Protocol support only; each branch still controls whether it emits.
        fiscalReceipt: true,
        marketingAttribution: true,
        addressMap: release.PUBLIC_ADDRESS_MAP,
        // As seis da Loja App v5 (D29): release × settings, resolvidas no
        // servico da vitrine. `false` e "esta API nao tem", e a tela some
        // com a aba sozinha — nada aqui e parede de dinheiro.
        ...vitrine.capabilities,
      },
      /*
       * A CHAVE PÚBLICA DO CAPTCHA — o que transforma ligar a defesa numa
       * variável de ambiente em vez de um deploy do app da loja.
       *
       * Sem este campo, o storefront teria de trazer o provedor e a chave
       * compilados dentro do bundle: ligar o captcha exigiria build novo, e
       * cada instalação da plataforma precisaria do seu próprio build. Com ele,
       * a tela pergunta "esta loja tem captcha?" e renderiza o widget do
       * provedor certo sozinha.
       *
       * PUBLICAR A CHAVE DE SITE É SEGURO E É O DESENHO DOS DOIS PROVEDORES:
       * ela aparece no HTML de qualquer página que use captcha. O que nunca sai
       * daqui é o SEGREDO, que só existe dentro do processo da API e só viaja
       * para o `siteverify`.
       *
       * `null` quando desligado, em vez de omitir a chave — chave que some
       * conforme o caso é o que faz a tela do cliente virar `undefined`.
       */
      captcha: this.captcha?.publicDescriptor ?? null,
      /*
       * PAGAR DENTRO DO SITE — a política da filial, não uma constante nossa.
       *
       * A tela não pode oferecer Pix online por conta própria: quem decide é a
       * loja, e o modo mora em `BranchSettings`. Sem este campo o app teria de
       * escolher entre nunca mostrar (e o recurso não existir para ninguém) ou
       * mostrar sempre — e aí o cliente pagaria adiantado numa loja que não
       * combinou isso com o provedor e não sabe conciliar.
       *
       * Minúsculas na fronteira de propósito: o enum do banco é NOSSO
       * vocabulário e pode ganhar valores; o que a tela consome é um contrato
       * pequeno e estável. `requiredAboveCents` viaja junto porque a exigência
       * é por VALOR — a tela precisa dizer ao cliente por que as outras formas
       * sumiram, e o número é a explicação.
       */
      // [freeze:store:onlinePayment:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts
      onlinePayment: {
        // The requirement belongs to the branch, not to the current Pix account.
        prepaymentRequired:
          settings?.publicOrderOnlinePixMode ===
          PublicOrderOnlinePixMode.REQUIRED,
        // Matches the fail-closed admission guard in PublicOrderService.
        unavailable:
          settings?.publicOrderOnlinePixMode ===
            PublicOrderOnlinePixMode.REQUIRED && !release.PUBLIC_PIX_ONLINE,
        /*
         * TRES ENTRADAS, e nao mais duas — a terceira e a CONTA QUE RECEBE.
         *
         * Ate aqui esta linha era `release && coluna`, enquanto o cartao logo
         * abaixo ja exigia conta vinculada. A assimetria nao aparecia porque a
         * coluna do Pix nascia `DISABLED`: para anunciar Pix alguem tinha de
         * liga-lo a mao, e quem ligava acabara de vincular a conta.
         *
         * Com o Pix nascendo `OFFERED`, ela viraria defeito imediato — TODA
         * filial anunciaria "pague por Pix", inclusive as que nunca
         * autorizaram o provedor, e o cliente descobriria no fim da sacola que
         * nao ha QR. Ver `online-pix-policy.ts`.
         */
        pix: resolveOnlinePixMode({
          releaseEnabled: release.PUBLIC_PIX_ONLINE,
          branchMode: settings?.publicOrderOnlinePixMode ?? null,
          accountReady: contaDePixPronta,
        }),
        requiredAboveCents: settings?.publicOrderPrepayAboveCents ?? 0,
        /*
         * CARTAO: um objeto ao lado do Pix, e nao um terceiro valor DENTRO
         * dele.
         *
         * As duas formas convivem — uma loja pode oferecer as duas, so uma ou
         * nenhuma —, e o cartao precisa carregar coisas que o Pix nao tem
         * (chave publica do provedor, teto de parcelas, piso por parcela,
         * politica de 3DS). Espremer isso em `pix: 'card'` obrigaria a tela a
         * escolher entre as duas formas e a inventar os quatro campos.
         *
         * `null` enquanto `PUBLIC_CARD_ONLINE` estiver fechada, e a loja se
         * comporta exatamente como se esta frente nao existisse. A regra do
         * storefront e a mesma do resto deste payload: ausente ou nulo
         * significa DESLIGADO.
         *
         * Ate 26/08/2026 este comentario dizia que a capacidade fechada "e o
         * estado de hoje por BLK-CARD-001". O dono aprovou aquele bloqueio
         * naquele dia e a parede de catalogo saiu, entao a frase virou mentira:
         * a capacidade nao esta mais fechada por decreto do catalogo — ela
         * segue a env, nasce `false` por ausencia, e a filial (vinculo OAuth
         * com chave publica gravada, mais a politica local dela) e a segunda
         * chave.
         */
        card: resolveOnlineCardPolicy({
          releaseEnabled: release.PUBLIC_CARD_ONLINE,
          branch: settings
            ? {
                acceptsOnlineCard: settings.publicOrderAcceptsOnlineCard,
                maxInstallments: settings.publicOrderCardMaxInstallments,
                minInstallmentCents:
                  settings.publicOrderCardMinInstallmentCents,
              }
            : null,
          account: contaDeCartao,
        }),
      },
      // [freeze:store:onlinePayment:end]
      /*
       * PAGAR NA PORTA — o que a maquininha do entregador aceita.
       *
       * Campo SEPARADO de `onlinePayment`, e nao mais uma chave dentro dele,
       * porque as duas coisas nao sao a mesma: `onlinePayment` descreve dinheiro
       * que entra ANTES, dentro do site, com cobranca e estorno; isto descreve o
       * que acontece na porta. Juntar os dois faria a tela precisar saber que
       * `onlinePayment.voucher` nao e online.
       *
       * `voucher` e o unico membro hoje. Dinheiro, cartao e Pix na entrega
       * continuam sempre disponiveis e por isso NAO viajam aqui: publicar
       * `cash: true` fixo seria oferecer um interruptor que nao existe.
       *
       * A capability global nasceu temporaria, para impedir que uma instancia
       * nova gravasse VOUCHER_ON_DELIVERY enquanto um Prisma N-1 ainda podia
       * ler o pedido. Essa janela fechou por convergencia (a justificativa da
       * migration em scripts/lib/release-candidate.mjs), e a capability ficou
       * pelo outro papel que ela ja tinha: e a chave GLOBAL do dono e o freio
       * barato (`PUBLIC_VOUCHER_ON_DELIVERY=false`). A politica da filial
       * (`publicOrderAcceptsVoucher`) continua sendo a segunda chave — e, onde
       * ela ja esta ligada, virar a global mostra o vale naquela loja na hora.
       */
      // [freeze:store:onDeliveryPayment:start] bloco congelado do trilho de pagamento (plano §4.1/§4.4); hash em payment-rail-freeze.spec.ts
      onDeliveryPayment: {
        /*
         * AS TRES DA PORTA PASSARAM A VIAJAR, e o comentario acima dizia o
         * contrario ate aqui: "dinheiro, cartao e Pix na entrega continuam
         * sempre disponiveis e por isso NAO viajam aqui: publicar `cash: true`
         * fixo seria oferecer um interruptor que nao existe".
         *
         * O interruptor passou a existir. Uma loja pode decidir que so recebe
         * pago dentro do link — sem troco, sem maquininha na rua, sem ninguem
         * cobrando na porta —, e essa decisao precisa chegar na tela: senao ela
         * oferece dinheiro, o cliente escolhe, preenche tudo e leva 400 no
         * envio. Perder a venda no ultimo toque e pior do que nunca te-la
         * oferecido.
         *
         * `?? true` e o default do schema, e ele preserva o comportamento de
         * hoje: filial sem linha de settings continua recebendo na porta. Ver o
         * comentario das colunas sobre por que estas tres nascem LIGADAS,
         * contra a regra da casa.
         */
        cash: settings?.publicOrderAcceptsCashOnDelivery ?? true,
        card: settings?.publicOrderAcceptsCardOnDelivery ?? true,
        pix: settings?.publicOrderAcceptsPixOnDelivery ?? true,
        voucher:
          release.PUBLIC_VOUCHER_ON_DELIVERY &&
          (settings?.publicOrderAcceptsVoucher ?? false),
      },
      // [freeze:store:onDeliveryPayment:end]
      /*
       * O PEDIDO SO CHEGA A LOJA DEPOIS DE PAGO — a tela precisa saber ANTES.
       *
       * Sem este campo o cliente le "pedido enviado" e fica esperando a loja
       * confirmar um pedido que a loja nao recebeu. A diferenca entre "ja
       * chegou la, pague quando quiser" e "pague para que chegue la" muda o que
       * a pessoa faz nos proximos trinta segundos, e ela nao tem como deduzir
       * isso do resto do payload.
       *
       * FORA de `onlinePayment` de proposito: aquele objeto descreve o que a
       * loja aceita; isto descreve o que acontece DEPOIS de escolher. Enfiar
       * dentro obrigaria a tela a ler uma politica de cobranca para descobrir
       * uma regra de fila.
       */
      paymentFirst: settings?.publicOrderPaymentFirst ?? false,
      /*
       * A VITRINE v5 (plano §3.2) — tudo ADITIVO e opcional para a tela: um
       * bundle antigo ignora o que nao conhece, e o novo trata ausente/nulo
       * como desligado. `tenantRef` e um HMAC opaco do tenant (S-07), nunca o
       * id; `location` so com `publicShowDistance` (D12); `rating` do
       * agregado materializado (S-14); NAO ha `iconUrl` (D21) e
       * `publicStorePauseReason` nunca sai daqui (S-22). `capabilities` e
       * `fulfillment.table` ja entraram nos objetos acima.
       */
      tenantRef: vitrine.tenantRef,
      customerSessionTenantRefs: publicStoreTokenKeyring(
        this.config,
      ).verification.map((secret) => tenantRefOf(store.tenantId, secret)),
      /*
       * O QUE VALE AGORA (X8, onda R1), e nao so o que o dono gravou: sem login
       * na filial ou na plataforma a loja nao pode empurrar o cliente para uma
       * conta que ele nao consegue abrir — o envio aceita visitante nesse caso,
       * e a tela precisa dizer a mesma coisa.
       */
      requireCustomerAccountBeforePayment: accountRequirementOf({
        required: settings?.publicRequireCustomerAccountBeforePayment === true,
        branchLoginEnabled: settings?.publicCustomerLoginEnabled === true,
        loginAvailable: customerLoginAvailable(release),
        // M1: com o teto de cadastro fechado, a loja nao empurra o cliente
        // novo para uma conta que ele nao consegue abrir nesta hora.
        registrationOpen: await this.registrationOpenFor(store, {
          required:
            settings?.publicRequireCustomerAccountBeforePayment === true,
          branchLoginEnabled: settings?.publicCustomerLoginEnabled === true,
          loginAvailable: customerLoginAvailable(release),
        }),
      }).effective,
      network: vitrine.network,
      branchLabel: vitrine.branchLabel,
      tagline: vitrine.tagline,
      contactViaWhatsApp: vitrine.contactViaWhatsApp,
      variants: vitrine.variants,
      banners: vitrine.banners,
      stories: vitrine.stories,
      openingHours: vitrine.openingHours,
      location: vitrine.location,
      rating: vitrine.rating,
      loyalty: vitrine.loyalty,
      loyaltyTeaser: vitrine.loyaltyTeaser,
      schedule: vitrine.schedule,
      delivery: vitrine.delivery,
      upsellProductIds: vitrine.upsellProductIds,
      newBadgeDays: vitrine.newBadgeDays,
      tracking: vitrine.tracking,
      welcomeCoupon: vitrine.welcomeCoupon,
      // Loja publica 2.0: as outras lojas da MESMA filial (folha "N cardapios").
      siblingBrands: vitrine.siblingBrands,
    };
    // Derivado do CONTEUDO, pelo mesmo motivo do `/menu`: o que muda este
    // corpo e uma decisao do dono (teto, modalidade, aviso), nunca um relogio.
    response?.setHeader('ETag', `"${etagOf(payload)}"`);
    return payload;
  }

  /**
   * A SESSAO DE CARRINHO — um token HMAC preso a (tenant, filial), 6 h.
   *
   * Rota propria porque token de sessao e resposta cacheavel sao incompativeis
   * por construcao (ver `store`). `no-store` como as demais rotas por sessao.
   * A loja so a pede ao entrar no endereco ou no fechamento — quem abre o link,
   * olha o preco e fecha a aba (a maioria) nunca a busca. O servidor continua
   * tolerando cotacao SEM sessao (e contando-a): esta rota e o caminho para a
   * sessao existir, nao uma exigencia nova.
   */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Get('s/:storeSlug/session')
  session(@CurrentStore() store: ResolvedStore) {
    return { cartSession: this.quotes.issueCartSession(store) };
  }

  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('s/:storeSlug/menu')
  async menuOf(
    @CurrentStore() store: ResolvedStore,
    @Res({ passthrough: true }) response: Response,
  ) {
    const menu = await this.menu.build(store);
    // Cache curto e revalidável: preço e disponibilidade mudam durante o
    // serviço, e um cardápio velho vira pedido que a cozinha não consegue
    // cumprir.
    response.setHeader('ETag', `"${menu.etag}"`);
    response.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    return menu;
  }

  /** Estado da loja, consultado em segundo plano enquanto o cliente escolhe. */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Get('s/:storeSlug/status')
  async status(@CurrentStore() store: ResolvedStore) {
    return readPublicStoreStatus(this.prisma, store);
  }

  /**
   * Cotação de entrega: endereço em, taxa e coordenada fora.
   *
   * É a única rota pública que gasta dinheiro de terceiro a cada chamada — o
   * geocoder e o roteador da Mapbox são cobrados por requisição. Daí o teto de
   * 20 em 10 minutos por IP, mais apertado que o do cardápio (120/min) e mais
   * folgado que o do pedido (5 em 10 min): o cliente reconsulta ao corrigir o
   * número, ao arrastar o pino e ao autorizar o GPS, e três tentativas
   * legítimas não podem esbarrar no limite.
   *
   * O teto por IP protege o RITMO de um visitante e não protege a conta de
   * ninguém: o slug de toda loja publicada é público, e trocar de IP é grátis
   * (CGNAT compartilha endereço; um /64 IPv6 tem 18 quintilhões deles). Por
   * isso, desde o item 13 do veredito pré-W2, existe também um teto AGREGADO
   * por filial — `QuoteQuotaService` —, que olha a loja em vez de olhar quem
   * pede. Ele é reservado ANTES do geocoder: recusar depois daria a mesma
   * resposta ao cliente e a mesma fatura à plataforma.
   *
   * Nada é gravado. A resposta sai assinada num `quoteToken` que congela taxa,
   * distância e coordenada por 30 minutos — o POST /orders manda só o token, e
   * é assim que a taxa nunca vem do corpo da requisição.
   */
  @PublicRoute(
    'Cotacao de entrega do storefront anonimo. Nao grava nada e nao cria pedido: ' +
      'devolve endereco, coordenada e taxa dentro de um token assinado por HMAC com ' +
      'validade de 30 minutos e vinculado a esta loja. O POST de pedido aceita apenas ' +
      'esse token, entao preco e distancia nunca vem do corpo. Protegida por teto de ' +
      '20 chamadas por 10 minutos por IP e por teto agregado por filial ' +
      '(publicQuoteHourlyCap), porque cada cotacao consome geocoder e roteador pagos.',
  )
  @Throttle({ default: { limit: 20, ttl: 600_000 } })
  @RateLimitFailClosed()
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'A cotacao somente consulta geocoder e roteador e devolve token HMAC sem persistir pedido ou estado de dominio.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('s/:storeSlug/quote')
  @PublicOrderProtocolBoundary()
  async quote(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: PublicQuoteDto,
    @Res({ passthrough: true }) response?: Response,
    @Headers('authorization') authorization?: string,
    @Headers('x-public-order-protocol') protocol?: string,
  ) {
    assertPublicOrderCaller(dto, protocol);
    const release = this.releaseCapabilities();
    if (dto.fulfillment === 'PICKUP' && !release.PUBLIC_PICKUP) {
      throw fulfillmentUnavailable('PICKUP');
    }
    if (dto.fulfillment === 'TABLE' && !release.PUBLIC_TABLE) {
      throw fulfillmentUnavailable('TABLE');
    }
    if (
      dto.fulfillment !== 'PICKUP' &&
      dto.fulfillment !== 'TABLE' &&
      !release.PUBLIC_DELIVERY
    ) {
      // Antes de banco, geocoder, roteador e quota paga. Uma filial antiga
      // ainda pode ter o setting ligado; ele nao vence a parede global DL-01.
      throw fulfillmentUnavailable('DELIVERY');
    }
    if (dto.couponCode && !release.PUBLIC_COUPON) {
      throw couponUnavailable();
    }
    if ((dto.pin || dto.gps) && !release.PUBLIC_ADDRESS_MAP) {
      throw addressMapUnavailable();
    }

    /*
     * A CONTA DO RESTAURANTE — mesma recusa e MESMA frase do envio do pedido.
     *
     * Aqui pelo argumento que a linha logo abaixo ja escreveu para a
     * modalidade desligada, e ele vale em dobro para uma conta cortada: o
     * geocoder e o roteador sao cobrados POR CHAMADA, e sem esta linha bastava
     * um laco contra o slug de uma loja encerrada para a plataforma seguir
     * pagando a Mapbox por cotacoes que o `POST /orders` recusa de qualquer
     * jeito. E tambem e o que faz o cliente descobrir na etapa do endereco, e
     * nao depois de preencher a sacola inteira.
     */
    await this.account.assertAcceptsNewOrders(store.tenantId, 'QUOTE');

    // ANTES do geocoder, porque o geocoder é cobrado por chamada. Uma loja que
    // só faz retirada não pode pagar a conta da Mapbox por cotações que o
    // `POST /orders` vai recusar de qualquer jeito — e sem esta linha bastava
    // um laço contra o slug de qualquer loja publicada para gastar o dinheiro
    // dela. Mesma recusa e mesma frase do envio do pedido.
    //
    // A mesma leitura traz o teto agregado: uma consulta a mais aqui custaria
    // um ida-e-volta ao banco na rota mais quente do storefront.
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: {
        publicOrderAcceptsDelivery: true,
        publicQuoteHourlyCap: true,
      },
    });

    /*
     * A SESSAO DE CARRINHO, conferida ANTES do geocoder — que e o que custa.
     *
     * A assimetria e deliberada e as duas metades tem motivos diferentes:
     *
     *  - AUSENTE passa, e e CONTADO. Uma aba ja aberta nao conhece o campo, e
     *    derrubar a cotacao dela seria quebrar a compra de quem esta escolhendo
     *    comida agora por uma defesa nossa. O contador e o que transforma o
     *    "quando podemos exigir?" em medicao em vez de palpite.
     *  - INVALIDA ou DE OUTRA LOJA e recusada na hora. Nenhum cliente legitimo
     *    produz isso: ou alguem forjou, ou esta usando a sessao da loja da
     *    esquina para pagar o geocoder desta. A frase e a mesma de "cote de
     *    novo" — explicar qual das duas foi so ajuda quem esta tentando.
     */
    if (dto.cartSession !== undefined) {
      if (!this.quotes.verifyCartSession(dto.cartSession, store)) {
        throw new BadRequestException(
          'Recarregue a página da loja e tente de novo.',
        );
      }
    } else {
      this.signals.quoteWithoutCartSession();
    }

    /*
     * A PRÉVIA DE RETIRADA SAI ANTES DE TUDO QUE CUSTA — e antes da recusa de
     * entrega, que é a ordem que mudou aqui.
     *
     * Quem vai buscar no balcão não tem endereço, não tem taxa e não tem rota:
     * `quotePickup` só resolve o cupom contra o subtotal. Deixá-la seguir o
     * caminho de entrega tinha três consequências, e a primeira sozinha já
     * decide: a loja que só faz retirada recebia "Esta loja nao esta entregando
     * agora" ao tentar aplicar um cupom de retirada — a recusa de uma
     * modalidade que ela nem estava pedindo. As outras duas são de conta paga:
     * reservaria `publicQuoteHourlyCap` e chamaria o geocoder, os dois cobrados
     * por chamada, para responder uma pergunta que não tem endereço nenhum.
     *
     * A recusa de entrega continua existindo, logo abaixo, e agora só alcança
     * quem de fato pediu entrega.
     */
    /*
     * O BEARER OPCIONAL DA CONTA (Loja App v5, S-13): resolvido aqui, uma
     * vez, e passado para baixo como `accountId | null`. Token ausente ou ruim
     * e `null` — visitante — e a cotacao segue; so o cupom preso a uma conta
     * deixa de se aplicar. Nunca um 401 nesta rota.
     */
    const accountId =
      dto.orderProtocol === 'v5'
        ? await this.requireOrderContexts().quoteCustomer(
            store,
            dto,
            authorization,
          )
        : await this.optionalCustomerAccountId(store, authorization);

    // NA MESA cota como RETIRADA (Loja App v5, D5): sem endereco, sem taxa. O
    // token que sai e o mesmo envelope de retirada que o pedido com
    // `fulfillment: 'TABLE'` aceita — ver `PublicQuoteDto.fulfillment`.
    //
    // E SEM CUPOM (revisao da onda 1c, M4): o pedido de mesa recusa cupom
    // (o desconto iria para a conta compartilhada da mesa, onde o desconto
    // manual do garcom o substitui). allowCoupons=false impede qualquer
    // consulta de cupom/promocao sem zerar o subtotal da previa TABLE.
    // Um codigo digitado volta como applied:false e o token nao tem couponId.
    if (dto.fulfillment === 'PICKUP' || dto.fulfillment === 'TABLE') {
      const cotaCupom = release.PUBLIC_COUPON && dto.fulfillment === 'PICKUP';
      return this.quotes.quotePickup(store, {
        items: dto.items,
        couponCode: release.PUBLIC_COUPON ? dto.couponCode : undefined,
        subtotalCents:
          cotaCupom || dto.fulfillment === 'TABLE'
            ? dto.subtotalCents
            : undefined,
        ...(dto.fulfillment === 'TABLE' ? { allowCoupons: false } : {}),
        accountId,
      });
    }

    if (!settings?.publicOrderAcceptsDelivery) {
      throw fulfillmentUnavailable('DELIVERY');
    }

    const complement = sanitizeText(dto.complement, 60) || null;
    const reference = sanitizeText(dto.reference, ITEM_NOTE_MAX) || null;
    // Calculada uma vez e usada nos dois caminhos: é ela que decide se a
    // cotação anterior do cliente responde a ESTA pergunta.
    const inputsFingerprint = quoteInputsFingerprint({
      postalCode: dto.postalCode,
      number: dto.number,
      pin: dto.pin ?? null,
      gps: dto.gps ?? null,
    });

    const reservation = await this.quota.reserve(
      store,
      settings.publicQuoteHourlyCap,
    );

    if (!reservation.allowed) {
      // Caminho degradado. Primeiro a saída que não custa nada: a cotação que
      // ESTE cliente já recebeu, se ela responde exatamente ao que ele está
      // perguntando agora. Ver `DeliveryQuoteService.reuse` para as três
      // condições e para o que não é renovado.
      const reused = this.quotes.reuse(
        store,
        dto.quoteToken,
        inputsFingerprint,
        { complement, reference },
        release.PUBLIC_COUPON,
        accountId,
      );

      if (reused) {
        this.quota.record('reused');
        return reused;
      }

      this.quota.record('refused');
      // UMA fonte para o mesmo numero. Derivar de `resetInMs` aqui tambem
      // funciona — ate alguem arredondar diferente dos dois lados, e ai o
      // cabecalho e o corpo passam a prometer esperas distintas para a mesma
      // recusa. A reserva ja entrega o segundo pronto.
      const retryAfterSeconds = reservation.retryAfterSeconds;
      // `Retry-After` para quem consome a API como máquina; o corpo carrega o
      // mesmo número e o código de erro para quem consome como tela.
      response?.setHeader('Retry-After', String(retryAfterSeconds));
      throw new DeliveryQuoteQuotaExceededException(retryAfterSeconds);
    }

    this.quota.record('consumed');

    const located = await this.geocoding.resolve({
      postalCode: dto.postalCode,
      number: dto.number,
      pin: dto.pin ?? null,
      gps: dto.gps ?? null,
    });

    /*
     * O CEP QUE NAO EXISTE (28/09/2026). Nenhuma base conhece o CEP e nao ha
     * pino nem GPS: antes isso saia como 503 "tente calcular novamente", e o
     * cliente tentava contra um resultado que nunca ia mudar. E 404, que a
     * tela ja traduz como "Nao encontramos esse CEP". Base FORA DO AR continua
     * 503 (o cliente tenta de novo), porque ai o CEP pode estar certo.
     */
    if (!located.coordinate && located.postalCodeStatus === 'not_found') {
      throw new NotFoundException({
        statusCode: 404,
        code: 'DELIVERY_POSTAL_CODE_NOT_FOUND',
        message: 'Nao encontramos esse CEP.',
        userMessage: 'Não encontramos esse CEP. Confira os oito dígitos.',
      });
    }

    /*
     * O ENDERECO QUE NAO VIROU PONTO vira sinal (28/09/2026): a terceira falha
     * em dez minutos na mesma loja acende alerta na central. Antes disto a
     * loja passou uma noite sem localizar endereco nenhum e so soube por
     * reclamacao de cliente.
     */
    const lookupFailed = (error: unknown) => {
      if (!(error instanceof ServiceUnavailableException)) return;
      const body = error.getResponse();
      if (
        typeof body !== 'object' ||
        body === null ||
        (body as { code?: unknown }).code !== DELIVERY_LOCATION_UNAVAILABLE
      )
        return;
      this.signals.addressLookupFailed(
        { tenantId: store.tenantId, branchId: store.branchId },
        located.postalCodeStatus === 'unavailable' ? 'postal_code' : 'geocoder',
      );
    };

    try {
      return await this.quotes.quote(store, {
        address: located.address,
        items: dto.items,
        accountId,
        // O texto que só o morador conhece é sanitizado aqui e viaja DENTRO do
        // token: reenviá-lo no corpo do pedido deixaria a comanda dizer uma coisa
        // e a cotação outra.
        number: sanitizeText(dto.number, 12),
        complement,
        reference,
        coordinate: located.coordinate,
        inputsFingerprint,
        /*
         * O CUPOM ENTRA PELA ROTA QUE JÁ EXISTE, e sai DENTRO do token assinado
         * (§D1) — pelo mesmo motivo da taxa: o corpo do pedido não informa
         * dinheiro. Uma rota `POST /coupon/validate` anônima seria um oráculo de
         * enumeração de códigos com resposta binária.
         *
         * `subtotalCents` viaja junto porque desconto percentual e piso mínimo
         * são perguntas sobre a SACOLA, não sobre o endereço. Ele é o eco que a
         * loja usa para decidir se mostra o campo de cupom: enquanto estes dois
         * campos não atravessavam, o storefront escondia o campo em vez de
         * oferecer um que responderia "não foi possível aplicar" a códigos
         * válidos. Com esta linha, o cupom acende sem deploy novo da loja.
         */
        couponCode: release.PUBLIC_COUPON ? dto.couponCode : undefined,
        subtotalCents: release.PUBLIC_COUPON ? dto.subtotalCents : undefined,
      });
    } catch (error) {
      lookupFailed(error);
      throw error;
    }
  }

  /**
   * Teto muito mais apertado que o do cardápio: ler é barato, pedir custa
   * comida. O limite é por IP, e existe um teto agregado por filial no serviço
   * porque CGNAT compartilha endereço e um /64 IPv6 se troca à vontade.
   */
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @RateLimitFailClosed()
  @RequireIdempotency(PUBLIC_ORDER_IDEMPOTENCY.create)
  @Header('Cache-Control', 'no-store')
  @HttpCode(202)
  @Post('s/:storeSlug/orders')
  @PublicOrderProtocolBoundary()
  async create(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CreatePublicOrderDto,
    @Ip() ip: string,
    @Headers('idempotency-key') key?: string,
    @Headers('authorization') authorization?: string,
    @Headers('x-public-order-protocol') protocol?: string,
    @Headers(SYNTHETIC_MONITOR_ADMISSION_HEADER) syntheticAdmission?: string,
  ) {
    assertPublicOrderCaller(dto, protocol);
    const release = this.releaseCapabilities();
    if (key !== dto.clientRequestId) {
      // O nome do cabecalho fica no `code`; a frase e para o cliente.
      throw idempotencyKeyMismatch();
    }
    // Autoridade de recibo E de primeira tentativa: aplicada antes do kernel,
    // nao somente em executePrecondition (COMPLETED pula aquela precondition).
    const v5 = dto.orderProtocol === 'v5';
    if (dto.card?.savedCardId && (!v5 || !dto.customerContextRef))
      throw invalidSavedCard();
    const context = v5
      ? await this.requireOrderContexts().authorizePlacement(
          store,
          dto,
          authorization,
        )
      : null;
    if (dto.card?.savedCardId && !context?.accountId) throw invalidSavedCard();
    /*
     * A CONTA DO RESTAURANTE, ANTES DE TUDO QUE CUSTA — ver `store-account-gate.ts`.
     *
     * ANTES do captcha porque a verificacao e uma ida a rede PAGA, e a loja de
     * um cliente cortado nao pode continuar gastando o orcamento da plataforma.
     * ANTES do `runCriticalPublicCommand` pelo mesmo motivo escrito em
     * `orders.controller.ts`: recusar antes de reservar a chave de idempotencia
     * deixa a chave livre para o MESMO pedido ser refeito assim que a conta
     * voltar, em vez de prender o cliente a um recibo de recusa.
     *
     * DEPOIS da conferencia de `Idempotency-Key` acima, que e de graca: aquela
     * acusa um defeito de quem CHAMA a API e continua sendo respondida como
     * tal em qualquer estado da conta.
     */
    await this.account.assertAcceptsNewOrders(store.tenantId, 'ORDER');
    /*
     * PAGAR ONLINE É OUTRO RISCO, E POR ISSO É OUTRA PORTA.
     *
     * Pedido que paga na entrega arrisca comida; pedido que paga online arrisca
     * o CARTÃO DE UM TERCEIRO na conta do lojista. As duas defesas abaixo
     * tratam os dois casos de forma diferente por causa disso — e nenhuma delas
     * consegue vir do `@Throttle` da rota, que é por rota e não enxerga o corpo.
     */
    const onlinePayment =
      dto.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE ||
      dto.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE;

    // Primeiro o limite (barato, e local quando o Redis está em pé), depois o
    // captcha (uma ida à rede). A ordem inversa faria a origem já estourada
    // custar uma verificação paga a cada tentativa — o atacante escolheria o
    // nosso orçamento como alvo.
    if (onlinePayment) await this.attempts?.assertWithinAttempts(store, ip);

    /*
     * A VERIFICAÇÃO ACONTECE FORA DO COMANDO TRANSACIONAL, e não dentro dele.
     *
     * `runCriticalPublicCommand` roda o handler DENTRO de uma transação do
     * Postgres. Uma ida à Cloudflare ali seguraria a transação aberta pelo
     * tempo do timeout do captcha, em todo pedido — trocar um risco de fraude
     * por contenção de banco na hora do rush não é um negócio bom.
     *
     * O PREÇO, escrito para quem for mexer na loja: token de captcha é de USO
     * ÚNICO, e aqui ele é verificado antes de o replay idempotente ter chance
     * de responder. Então a tela precisa emitir um token NOVO a cada envio,
     * inclusive na retentativa que reusa o mesmo `clientRequestId`. É por isso
     * que `captchaToken` fica fora da identidade do pedido em
     * `canonicalIdempotencyRequest`: token novo com a mesma chave continua
     * sendo o mesmo pedido.
     */
    const strictCaptcha =
      onlinePayment || scheduledOrderRequiresStrictCaptcha(dto);
    /*
     * O CANARIO DE PRODUCAO NAO RESOLVE CAPTCHA (achado X1, 01/10/2026) — e
     * ganhou a propria porta, auditavel, em vez de uma excecao escondida.
     * Ela SO troca o veredito (e poupa a ida paga a Cloudflare): segredo
     * certo, slug-sentinela e o FORMATO EXATO do pedido do robo (retirada,
     * dinheiro na entrega, para agora, sem cartao e sem mesa — lista
     * positiva, `isSyntheticCanaryShape`). Fora disso `admits` devolve
     * `false` e o pedido segue exatamente o caminho de quem nao mandou o
     * cabecalho. Tetos, isca, `looksAutomated`, conta
     * exigida e idempotencia nao sabem que a admissao existe.
     */
    const syntheticAdmitted =
      this.captcha !== undefined &&
      this.captcha.enabled !== false &&
      this.syntheticMonitor?.admits({
        storeSlug: store.slug,
        header: syntheticAdmission,
        canaryShape: isSyntheticCanaryShape(dto),
        sourceIp: ip,
      }) === true;
    const verdict: CaptchaVerdict = syntheticAdmitted
      ? 'passed'
      : this.captcha
        ? await this.captcha.verify(dto.captchaToken, ip)
        : 'skipped';

    /*
     * `strict` SÓ PARA PAGAMENTO ONLINE — a assimetria está explicada inteira
     * em `captchaAdmission`. Em resumo: quando o provedor do captcha não
     * responde, deixar passar um pedido que paga na porta custa um trote que a
     * loja recusa na revisão, e deixar passar um pagamento com cartão custa
     * chargeback. A loja segue vendendo pelas outras formas.
     */
    /*
     * `strict` TAMBEM PARA O PEDIDO AGENDADO (Loja App v5, S-16): um
     * agendamento ocupa uma vaga do slot dias antes de existir comida, e um
     * robo que preenche a agenda de sabado na quinta nao e um trote que a
     * revisao recusa em dez minutos — e uma loja com a agenda cheia de vazio.
     * A regra mora em `scheduledOrderRequiresStrictCaptcha` para o servico e
     * o controller dizerem a mesma coisa.
     */
    if (captchaAdmission(verdict, { strict: strictCaptcha }) === 'refuse') {
      /*
       * RECUSA EXPLÍCITA, ao contrário da isca `website`.
       *
       * A isca é silenciosa porque é invisível: dizer "você caiu na isca"
       * ensina o autor do robô qual campo não preencher. O captcha é o oposto —
       * ele está desenhado na tela, o robô sabe que existe, e esconder a recusa
       * puniria só o cliente legítimo cujo desafio venceu enquanto ele escolhia
       * a sobremesa. O código deixa a loja re-renderizar o widget sem depender
       * da frase em português, que muda quando alguém melhora o texto.
       */
      throw captchaRequired();
    }

    /*
     * O BEARER OPCIONAL DA CONTA (Loja App v5, S-09/S-13), resolvido FORA do
     * comando transacional como o captcha: e uma leitura de sessao que nao
     * precisa segurar a transacao do pedido. Ausente ou ruim → `null`, e o
     * pedido pode seguir como visitante conforme a configuracao da filial;
     * a exigencia de conta e conferida apenas para comandos novos abaixo.
     * `looksAutomated` e os tetos continuam iguais com ou
     * sem Bearer (S-10): uma conta e uma credencial barata.
     */
    const accountId = v5
      ? (context?.accountId ?? null)
      : await this.optionalCustomerAccountId(store, authorization);

    if (dto.card?.savedCardId)
      await this.orders.preflightSavedCard(store, dto, accountId);

    const request = PublicOrderService.canonicalIdempotencyRequest(dto);
    /*
     * A TRAVA DO "EXIGIR CONTA" (X8, onda R1): preenchida pela precondicao do
     * comando quando a filial exige conta mas a PLATAFORMA esta sem login, e o
     * pedido seguiu como visitante. O aviso sai DEPOIS do commit (abaixo): o
     * motor de alertas escreve no banco, e nada dele pode correr dentro da
     * transacao do pedido.
     */
    let accountRequirementSuspended:
      'LOGIN_UNAVAILABLE' | 'REGISTRATION_CAPPED' | null = null;
    // FASE 1 — SO BANCO. Ticket, cobranca reservada, journal e outbox fecham
    // juntos, e nenhum byte sai para a rede aqui dentro.
    const receipt = await runCriticalPublicCommand(this.idempotency, store, {
      ...PUBLIC_ORDER_IDEMPOTENCY.create,
      key,
      request,
      receiptVersion: 2,
      serializeResult: (result) => this.orders.serializePublicReceipt(result),
      replayResult: (stored) => this.orders.replayPublicReceipt(store, stored),
      resourceType: 'PublicOrderTicket',
      // A parede e execute-only: pedido novo para antes de criar journal;
      // receipt COMPLETED continua reexecutavel depois do stop-ship. Isso e
      // indispensavel para a fase 2 do cartao convergir com o chargeId ja
      // reservado em um request cuja resposta caiu.
      executePrecondition: async () => {
        const accountSetting = await this.prisma.branchSettings.findFirst({
          where: { tenantId: store.tenantId, branchId: store.branchId },
          select: {
            publicRequireCustomerAccountBeforePayment: true,
            publicCustomerLoginEnabled: true,
          },
        });
        /*
         * D3: a exigencia vale para TODO pedido (dinheiro e mesa inclusive). X8:
         * so quando o cliente CONSEGUE entrar — login ligado na filial e na
         * plataforma. Sem isso, a loja exigiria uma conta que ninguem abre e
         * ficaria com zero pedidos; o pedido segue como visitante.
         */
        const requirementInput = {
          required:
            accountSetting?.publicRequireCustomerAccountBeforePayment === true,
          branchLoginEnabled:
            accountSetting?.publicCustomerLoginEnabled === true,
          loginAvailable: customerLoginAvailable(release),
        };
        /*
         * M1 (revisao de seguranca da R1+R2): o teto de cadastro por filial so
         * importa para quem chega SEM conta — quem ja entrou nao precisa
         * cadastrar. Com ele fechado, o cliente novo nao consegue abrir conta,
         * entao a exigencia nao vale para ele nesta hora: entra como visitante
         * e a central acende (com a alavanca do dono escrita no alerta).
         */
        const requirement = accountRequirementOf({
          ...requirementInput,
          registrationOpen: accountId
            ? undefined
            : await this.registrationOpenFor(store, requirementInput),
        });
        if (
          requirement.effective &&
          (!accountId || !v5 || !dto.customerContextRef)
        ) {
          throw new UnauthorizedException({
            code: 'CUSTOMER_SESSION_REQUIRED',
            message: 'Entre na sua conta para finalizar o pedido.',
          });
        }
        accountRequirementSuspended =
          requirement.required &&
          !accountId &&
          (requirement.blockedReason === 'LOGIN_UNAVAILABLE' ||
            requirement.blockedReason === 'REGISTRATION_CAPPED')
            ? requirement.blockedReason
            : null;
        if (dto.fulfillment === 'PICKUP' && !release.PUBLIC_PICKUP) {
          throw fulfillmentUnavailable('PICKUP');
        }
        if (dto.fulfillment === 'DELIVERY' && !release.PUBLIC_DELIVERY) {
          throw fulfillmentUnavailable('DELIVERY');
        }
        if (dto.fulfillment === 'TABLE' && !release.PUBLIC_TABLE) {
          throw fulfillmentUnavailable('TABLE');
        }
        if (
          dto.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE &&
          !release.PUBLIC_PIX_ONLINE
        ) {
          throw paymentMethodUnavailable('PIX_ONLINE');
        }
        if (
          dto.paymentIntent === PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY &&
          !release.PUBLIC_VOUCHER_ON_DELIVERY
        ) {
          throw paymentMethodUnavailable('VOUCHER_ON_DELIVERY');
        }
        if (
          dto.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE &&
          !release.PUBLIC_CARD_ONLINE
        ) {
          throw paymentMethodUnavailable('CARD_ONLINE');
        }
      },
      handler: async () => {
        if (v5)
          await this.requireOrderContexts().assertCustomerExecution(
            store,
            dto,
            context,
            authorization,
          );
        return this.orders.create(store, dto, ip, accountId);
      },
    }).catch((error: unknown) => {
      // c4: a recusa QUOTE_STALE conta no cupom que a tela declarou — aqui,
      // DEPOIS do rollback, porque achar o cupom pelo codigo e uma leitura.
      this.reportCouponRefusal(store, dto, error);
      throw error;
    });

    /*
     * FASE 2 — O CARTAO, DEPOIS DO COMMIT.
     *
     * A mesma separacao que `payments.controller.ts` adotou para o Pix do PDV,
     * e pelo mesmo motivo: `runCriticalPublicCommand` roda o handler DENTRO de
     * uma transacao do Postgres, e falar com o PagBank la dentro seguraria a
     * conexao e a trava da linha pelo tempo do timeout do provedor — em todo
     * pedido de cartao, na hora do rush. `chargeReservedCard` recusa partir de
     * dentro de uma transacao aberta, entao esta ordem nao pode ser desfeita
     * por acidente num refactor.
     *
     * Pedido sem cartao passa reto (a funcao devolve o recibo intacto quando
     * nao ha cobranca reservada), inclusive o replay idempotente e a resposta
     * sintetica da isca.
     *
     * O PIX ENTROU AQUI EM 01/09/2026, e a simetria e o conserto.
     *
     * Ate essa data o Pix era a excecao: ele emitia o QR DENTRO da fase 1, e
     * portanto falava com o provedor de dentro da transacao que este mesmo
     * bloco descreve como proibida. Duas formas de pagamento online, duas
     * regras — e a que violava a regra era justamente a que o perfil de beta
     * declarava ligada.
     *
     * Agora as duas passam pela mesma porta e na mesma ordem. As chamadas sao
     * encadeadas e nao paralelas porque um pedido tem UM meio de pagamento: a
     * que nao for do trilho daquele pedido devolve o recibo intacto, sem tocar
     * no banco nem na rede.
     */
    if (accountRequirementSuspended)
      this.reportAccountRequirementSuspended(
        store,
        accountRequirementSuspended,
      );
    const cobrado = await this.orders.cobrarCartaoSeNecessario(
      store,
      receipt,
      dto,
      ip,
    );
    return this.orders.emitirPixSeNecessario(store, cobrado);
  }

  /**
   * A recusa `QUOTE_STALE` alimenta o contador do cupom (contrato c4). So le
   * e conta, DEPOIS do rollback: a recusa que o cliente recebe e a mesma com
   * ou sem o contador, e uma falha aqui nunca troca o erro do envio.
   *
   * RUIDO ACEITO, por escrito (m6 da revisao de seguranca da R1+R2): o codigo
   * contado e o que a tela DECLAROU (`confirmedCouponCode`), entao quem conhece
   * um codigo pode inflar o "por que nao pegou" dele mandando envios com a
   * cotacao velha. Nao ha como amarrar ao token: `QUOTE_STALE` nasce
   * justamente quando o token NAO carrega aquele cupom. O estrago e so de
   * leitura (um numero no painel, sem cliente, telefone nem IP na chave), cada
   * envio passa pelos tetos da loja, e nenhum controle le esse contador.
   */
  private reportCouponRefusal(
    store: ResolvedStore,
    dto: CreatePublicOrderDto,
    error: unknown,
  ) {
    try {
      if (!(error instanceof CouponUnavailableException)) return;
      const body: unknown = error.getResponse();
      if (
        typeof body !== 'object' ||
        body === null ||
        (body as { couponReason?: unknown }).couponReason !== 'QUOTE_STALE'
      )
        return;
      void this.orders.reportQuoteStaleRefusal(store, dto.confirmedCouponCode);
    } catch {
      /* contar recusa nunca muda a recusa */
    }
  }

  /**
   * O aviso de "exigencia de conta suspensa" (X8). Fire-and-forget e protegido:
   * o pedido JA foi gravado, e um alerta quebrado nunca pode virar erro na tela
   * de quem acabou de pedir.
   */
  private reportAccountRequirementSuspended(
    store: ResolvedStore,
    cause: 'LOGIN_UNAVAILABLE' | 'REGISTRATION_CAPPED',
  ) {
    try {
      this.signals.customerAccountRequirementSuspended(
        { tenantId: store.tenantId, branchId: store.branchId },
        cause,
      );
    } catch {
      /* o aviso nunca derruba o pedido */
    }
  }

  /**
   * Acompanhamento por token opaco. O telefone NUNCA é chave de busca:
   * `Customer` tem índice por telefone e uma varredura seria barata.
   *
   * A resposta é mínima de propósito — sem endereço, sem telefone, sem nome do
   * entregador. O link circula em grupo de família.
   *
   * A JORNADA ATRAVESSA, O DOMÍNIO NÃO. Até aqui a rota projetava três campos e
   * o cliente ficava parado em "aceito" para sempre: o pedido andava pelo KDS e
   * pela Central e nada disso chegava a quem estava com fome — o passo mais
   * ligado para a loja ("já saiu?") não tinha resposta na tela. Agora a rota lê
   * o pedido interno e a corrida e traduz os dois num vocabulário de cliente,
   * dentro de `public-order-tracking.ts`. A tradução mora lá, e não aqui, para
   * que acrescentar um campo à resposta seja uma edição naquele tipo fechado —
   * com o teste de conjunto exato do storefront em cima.
   *
   * TRÊS CONSULTAS SEPARADAS, e nenhum `include`: o guard de runtime do Prisma
   * só inspeciona linhas de topo, então um registro trazido por travessia
   * viajaria como filho e passaria direto pelo isolamento. Cruzar em memória
   * custa dois ida-e-volta e é o que o gate de baseline zero deste módulo
   * exige.
   */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @Get('s/:storeSlug/t/:trackingToken')
  async track(
    @CurrentStore() store: ResolvedStore,
    @Param('trackingToken') trackingToken: string,
    @Query('view') requestedView?: unknown,
    @Query('paymentView') requestedPaymentView?: unknown,
  ) {
    // String unica fechada; arrays de query repetida nao sao opt-in. Validar
    // antes de qualquer leitura impede confundir caller antigo com v5.
    const clientView = readPublicTrackingView(requestedView);
    // `CARD_REFUSED` so para o parser que o declarou (R4); ver
    // `readPublicTrackingPaymentView` — valor desconhecido nao e 400 de
    // proposito, e cai no vocabulario de sempre.
    const emitCardRefused = readPublicTrackingPaymentView(requestedPaymentView);
    // A loja entra na URL de acompanhamento de propósito. Sem ela a consulta
    // seria só pelo hash do token: correta (o hash é único global), porém sem
    // escopo de tenant — e este módulo não abre exceção para isso. Com o slug,
    // o guard vincula o tenant e o filtro é explícito. O slug já é público, e a
    // busca continua sendo pelo token: saber a loja não ajuda ninguém a achar
    // pedido alheio.
    const ticket = await this.prisma.publicOrderTicket.findFirst({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        trackingTokenHash: hashTrackingToken(trackingToken),
      },
      select: {
        id: true,
        status: true,
        channel: true,
        totalCents: true,
        createdAt: true,
        reviewedAt: true,
        rejectReason: true,
        orderId: true,
        paymentIntent: true,
        // A retencao por pagamento. Sem esta coluna a projecao devolveria
        // `awaitingPayment: false` para um pedido que ainda nao chegou a loja,
        // e a tela diria "confirmando com a loja" para quem ainda nao pagou.
        releasedToStoreAt: true,
        // A hora agendada (29/08). Sem esta coluna o campo novo sairia `null`
        // em todo pedido e a projecao mentiria em silencio — que e pior que
        // nao ter o campo: o cliente que reabre o link leria "para agora"
        // sobre um pedido marcado para as 20:30.
        scheduledFor: true,
      },
    });

    // Token inexistente e token de outra loja devolvem o MESMO 404. Um 403
    // confirmaria que o pedido existe.
    if (!ticket) throw new NotFoundException('Pedido não encontrado');

    // Sem `orderId` não há pedido interno: o ticket ainda é intenção, e as duas
    // consultas seguintes seriam ida-e-volta ao banco para não descobrir nada
    // — na rota mais consultada do acompanhamento, que o cliente recarrega de
    // 15 em 15 segundos enquanto espera.
    const order = ticket.orderId
      ? await this.prisma.order.findFirst({
          where: {
            tenantId: store.tenantId,
            branchId: store.branchId,
            id: ticket.orderId,
          },
          // O prazo congelado da RETIRADA (§A3) viaja junto do status: é uma
          // coluna na consulta que já acontece, e sem ela a janela do balcão
          // voltaria a ser recalculada contra a faixa de preparo atual da
          // filial a cada leitura. `promisedAt` fica de fora — lá `null` é
          // "para agora" e um valor é a hora agendada, e nenhum dos dois decide
          // o que o cliente lê. `code` é o número curto do balcão, que a
          // projeção publica como `displayCode` (Tela 03: "Pedido #2534").
          select: { status: true, promisedDeadlineAt: true, code: true },
        })
      : null;

    // A corrida só é consultada onde ela pode existir. Retirada nunca cria
    // `DeliveryOrder` (é o que o aceite prova), então perguntar seria pagar uma
    // consulta por pedido de balcão para receber `null`.
    const delivery =
      ticket.orderId && ticket.channel === OrderChannel.DELIVERY
        ? await this.prisma.deliveryOrder.findFirst({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              orderId: ticket.orderId,
            },
            select: {
              status: true,
              promisedAt: true,
              promisedDeadlineAt: true,
              /*
               * O CODIGO DA PORTA e os dois carimbos que o gastam.
               *
               * A projecao so o publica em `SAIU_PARA_ENTREGA` e enquanto ele
               * nao foi conferido nem liberado — os dois carimbos vem juntos
               * porque sem eles a tela nao tem como saber que o codigo morreu,
               * e um codigo gasto na tela do cliente vira um numero que o
               * servidor recusa na porta do predio.
               *
               * `deliveryCodeAttempts` NAO sobe: quantas vezes o motoboy errou
               * e assunto da loja, e o contador na mao de quem tem o link
               * ensina exatamente quantas tentativas ainda restam.
               */
              deliveryCode: true,
              deliveryCodeVerifiedAt: true,
              deliveryCodeWaivedAt: true,
            },
          })
        : null;

    /*
     * A FAIXA DE PREPARO É LIDA EM TODO PEDIDO ACEITO — inclusive quando a
     * promessa já está congelada.
     *
     * A versão anterior pulava a consulta quando `promisedDeadlineAt` existia,
     * na suposição de que a promessa congelada trazia as DUAS pontas da janela.
     * Ela traz uma só: o FIM. O começo continua saindo de `reviewedAt +
     * prepMinutesMin`, e sem a faixa `promisedWindowOf` devolve `null` — ou
     * seja, o cliente PERDIA a janela exatamente no momento em que a loja
     * passou a congelá-la (§A3). Foi o teste de jornada que pegou.
     *
     * Antes do aceite a consulta continua não acontecendo: ali não há promessa
     * nenhuma para montar, e esta é a rota que o cliente recarrega de 15 em 15
     * segundos enquanto espera.
     */
    const needsPrepRange = ticket.status === PublicOrderTicketStatus.ACCEPTED;

    const settings = needsPrepRange
      ? await this.prisma.branchSettings.findFirst({
          where: { tenantId: store.tenantId, branchId: store.branchId },
          select: {
            publicStorePrepMinutesMin: true,
            publicStorePrepMinutesMax: true,
          },
        })
      : null;

    // A cobrança só é procurada onde ela pode existir: as duas intenções que
    // pagam DENTRO do link geram cobrança antes do aceite, e nenhuma outra.
    // Perguntar em todo pedido custaria uma consulta por consulta de
    // acompanhamento — e a esmagadora maioria paga na entrega.
    //
    // O cartão entra aqui porque, sem ele, quem pagou com cartão veria o bloco
    // de pagamento vazio para sempre: `PaymentCharge` é o único lugar onde o
    // "pago/confirmando/estornado" dele existe, e a tela de acompanhamento é a
    // única superfície que o cliente tem depois de enviar.
    const linhaDaCobranca =
      ticket.paymentIntent === PublicOrderPaymentIntent.PIX_ONLINE ||
      ticket.paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE
        ? await this.prisma.paymentCharge.findFirst({
            where: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              publicOrderTicketId: ticket.id,
            },
            // Só o que a tradução pública consome. `providerChargeId` e valor
            // ficam do lado de dentro: o cliente precisa saber se pagou, não
            // com que provedor a loja trabalha.
            //
            // O QR ENTROU EM 01/09/2026, e ele é o que faz o F5 funcionar: o
            // copia-e-cola vivia só na resposta do POST, então quem fechava a
            // aba ou trocava de aparelho via "aguardando pagamento" sem nada
            // para pagar. A projeção só o publica sobre cobrança PENDING, no
            // prazo, de pedido ainda retido — ver `paymentAction`.
            //
            // `rail` e `settleError` ENTRARAM NA R4 (03/10/2026) só para
            // responder UMA pergunta aqui dentro — "este FAILED é recusa de
            // cartão?" — e saem do retrato logo abaixo como um booleano. O
            // marcador nunca chega à projeção, e muito menos ao cliente.
            select: {
              id: true,
              status: true,
              paidAt: true,
              qrText: true,
              qrImageUrl: true,
              expiresAt: true,
              rail: true,
              settleError: true,
            },
            orderBy: { createdAt: 'desc' },
          })
        : null;
    const charge = linhaDaCobranca
      ? {
          id: linhaDaCobranca.id,
          status: linhaDaCobranca.status,
          paidAt: linhaDaCobranca.paidAt,
          qrText: linhaDaCobranca.qrText,
          qrImageUrl: linhaDaCobranca.qrImageUrl,
          expiresAt: linhaDaCobranca.expiresAt,
          refusedByCard:
            linhaDaCobranca.rail === PaymentChargeRail.CARD &&
            linhaDaCobranca.status === PaymentChargeStatus.FAILED &&
            cardRefusalReasonOf(linhaDaCobranca.settleError) !== null,
        }
      : null;

    const refundIntent = charge
      ? await this.prisma.refundIntent.findUnique({
          where: {
            tenantId_branchId_paymentChargeId: {
              tenantId: store.tenantId,
              branchId: store.branchId,
              paymentChargeId: charge.id,
            },
          },
          select: { status: true, outcome: true },
        })
      : null;

    const now = new Date();
    const retrato = {
      ticket,
      order,
      delivery,
      charge,
      refundIntent,
      // Os mesmos padrões do cabeçalho da loja: a tela promete 20–40 min
      // quando a filial não configurou nada, e a janela do acompanhamento não
      // pode prometer outra coisa.
      prepMinutes: needsPrepRange
        ? {
            min: settings?.publicStorePrepMinutesMin ?? 20,
            max: settings?.publicStorePrepMinutesMax ?? 40,
          }
        : null,
    };

    // O bloco v5 (D30) e ADITIVO e fail-closed: sem o servico, ou com o
    // interruptor desligado, `emitV5Keys` e `false` e a projecao devolve as
    // treze chaves historicas — o mesmo corpo de antes desta frente. O passo
    // da jornada viaja para o enriquecimento porque `courier`/`courierPosition`
    // so existem em `SAIU_PARA_ENTREGA` e `deliveredAt` so em `ENTREGUE`.
    const extra = this.trackingV5
      ? await this.trackingV5.enrich({
          tenantId: store.tenantId,
          branchId: store.branchId,
          ticketId: ticket.id,
          orderId: ticket.orderId,
          channel: ticket.channel,
          step: journeyStepOf(retrato),
          now,
          ...(clientView ? { clientView } : {}),
        })
      : { emitV5Keys: false, v5: null };

    return projectPublicTracking({ ...retrato, v5: extra.v5 }, now, {
      emitV5Keys: extra.emitV5Keys,
      emitCardRefused,
    });
  }

  /**
   * O CLIENTE DESISTE — a sétima rota anônima, e a segunda que escreve.
   *
   * Até aqui um pedido enviado tinha três saídas e nenhuma delas era do
   * cliente: aceite, recusa ou expiração em 6 h. Quem digitou o endereço
   * errado, pediu na loja errada ou simplesmente mudou de ideia não tinha
   * gesto nenhum — e o desfecho real era a cozinha produzindo comida que
   * ninguém ia buscar.
   *
   * AS SEIS TRAVAS DA REGRA DE PORTA (§3 do plano), uma a uma:
   *
   *  1. `PublicStoreGuard` no nível da classe, nunca `@PublicRoute` solto: o
   *     slug precisa ser de loja publicada e ativa, e o tenant fica vinculado
   *     ao contexto com isolamento estrito;
   *  2. declarada em `EXPECTED_PUBLIC_ROUTES` com a justificativa em prosa
   *     logo abaixo — o contrato compara o CONJUNTO inteiro, então uma rota
   *     anônima nova sem essa linha deixa o CI vermelho;
   *  3. teto por IP de 5 em 10 minutos, o mesmo do envio e não o do cardápio:
   *     ler é barato, mudar o desfecho de um pedido não;
   *  4. teto agregado por filial reusando `publicOrderHourlyCap`, porque o
   *     teto por IP não protege a loja (o slug é público e trocar de IP é
   *     grátis);
   *  5. idempotência por CAS no status, dentro do serviço: o segundo clique
   *     devolve o mesmo corpo, não um erro e não uma segunda transição;
   *  6. projeção de UM campo — `{status}` e nada mais. A jornada completa já
   *     tem rota própria (`GET /t/:token`), e devolvê-la aqui daria dois
   *     lugares para a mesma verdade divergir.
   *
   * A POSSE DO TOKEN É A AUTORIZAÇÃO, igual ao acompanhamento: busca por
   * SHA-256 com `tenantId+branchId` no `where` e 404 uniforme para token
   * inexistente e token de outra loja.
   */
  @PublicRoute(
    'Cancelamento do proprio pedido pelo cliente anonimo do storefront. ' +
      'Autorizada pela posse do token de acompanhamento (SHA-256 no banco, ' +
      'busca com tenantId+branchId no where e 404 uniforme), e valida apenas ' +
      'enquanto o ticket esta em PENDING_REVIEW: depois do aceite a comida ja ' +
      'esta sendo preparada e a rota responde 409 mandando ligar para a loja. ' +
      'Nao cria nada e nao apaga nada — faz uma transicao de status por CAS, ' +
      'entao o segundo clique devolve o mesmo resultado em vez de uma segunda ' +
      'transicao. Protegida por teto de 5 chamadas por 10 minutos por IP e ' +
      'pelo teto agregado por filial publicOrderHourlyCap. Devolve so o status.',
  )
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @RateLimitFailClosed()
  @RequireIdempotency(PUBLIC_ORDER_IDEMPOTENCY.cancel)
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Header('Referrer-Policy', 'no-referrer')
  @HttpCode(200)
  @Post('s/:storeSlug/t/:trackingToken/cancel')
  cancel(
    @CurrentStore() store: ResolvedStore,
    @Param('trackingToken') trackingToken: string,
    @Headers('idempotency-key') key?: string,
  ) {
    // O hash é feito AQUI e o serviço recebe só ele: importar
    // `hashTrackingToken` lá dentro fecharia um ciclo de módulos
    // (`public-order.service` → inbox → `public-order.service`).
    const trackingTokenHash = hashTrackingToken(trackingToken);
    return runCriticalPublicCommand(this.idempotency, store, {
      ...PUBLIC_ORDER_IDEMPOTENCY.cancel,
      key,
      request: { trackingTokenHash },
      resourceType: 'PublicOrderTicket',
      handler: () => this.inbox.cancelarPeloCliente(store, trackingTokenHash),
    });
  }

  /**
   * O QUE A LOJA CONTA SOBRE SI MESMA — a rota que faltava.
   *
   * O defeito que ela fecha: ate aqui, um erro no celular do cliente morria no
   * console dele. A loja e o unico lugar do sistema onde o cliente FINAL vive —
   * quem nao tem conta, nao abre chamado e nao consegue descrever o que viu —, e
   * era o unico lugar de onde nada voltava. A peca que reduz o erro a
   * fingerprint anonimo ja existia no navegador; ela so nao tinha para onde ir.
   *
   * UMA ROTA PARA DOIS SINAIS, e nao duas. Erro e degrau de funil compartilham
   * exatamente a mesma politica — anonima, sem PII, com teto, que falha em
   * silencio e nao grava dominio nenhum. Duas rotas seriam duas superficies
   * anonimas para revisar, duas entradas no inventario e duas chances de uma
   * delas divergir da outra na proxima mudanca.
   *
   * 204 SEM CORPO de proposito. Nao ha nada que o cliente deva fazer com a
   * resposta, e um corpo aqui seria um canal de volta numa rota anonima — ver o
   * `Cache-Control: no-store` ao lado pela mesma razao.
   *
   * O TETO E POR IP e mais generoso que o do pedido porque o sinal e barato e
   * legitimo em rajada curta: uma tela que quebra tende a quebrar algumas vezes
   * antes de o cliente desistir. O cliente ja se limita sozinho (no maximo oito
   * sinais por carga de pagina, com deduplicacao por fingerprint); este teto e
   * contra quem ignorar aquele.
   */
  @PublicRoute(
    'Telemetria anonima do storefront do consumidor final: erro nao tratado no ' +
      'navegador e degrau do meio do funil (sacola, fechamento, endereco). Nao ' +
      'autentica ninguem, nao le nem grava dado de dominio e nao devolve corpo. ' +
      'Aceita apenas vocabulario fechado e campos presos por expressao regular — ' +
      'classe de falha, classe de rota, sha do release e fingerprint —, entao nao ' +
      'existe campo capaz de carregar mensagem, endereco, telefone, nome, slug da ' +
      'loja ou token de acompanhamento. Escopada pelo PublicStoreGuard como as ' +
      'demais rotas desta classe e limitada a 60 chamadas por 10 minutos por IP.',
  )
  @Throttle({ default: { limit: 60, ttl: 600_000 } })
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Sinal de observabilidade que nao persiste pedido nem estado de dominio: emite uma linha do SafeStructuredLogger e responde 204 sem corpo, entao um recibo HTTP congelaria uma resposta vazia.',
  })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @HttpCode(204)
  @Post('s/:storeSlug/beacon')
  beacon(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: StorefrontBeaconDto,
  ): void {
    /*
     * SEM `await` e sem valor de retorno, pela mesma regra do contador de
     * visita: quem esta do outro lado e um cliente com fome, e ele nao pode
     * esperar a nossa observabilidade. O servico ja engole a propria falha.
     */
    if (dto.kind === 'funnel' && dto.rung) {
      this.telemetry?.observeFunnelRung({
        tenantId: store.tenantId,
        branchId: store.branchId,
        rung: dto.rung,
      });
      return;
    }
    if (dto.kind === 'error') {
      this.telemetry?.observeClientError({
        tenantId: store.tenantId,
        branchId: store.branchId,
        beacon: dto,
      });
    }
  }

  @Throttle({ default: { limit: 12, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'BOUNDED_TELEMETRY',
    justification:
      'Associacao opcional de campanha a recibo existente. Credencial conferida no escopo da loja; CAS por ticket, primeira origem vence. Nenhum efeito no pedido ou pagamento.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(204)
  @Post('s/:storeSlug/marketing-attribution')
  async attributeMarketing(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: MarketingAttributionDto,
  ): Promise<void> {
    // The receipt secret stays in the body and is never returned or persisted.
    // Return the same response for invalid, expired and previously linked receipts.
    await this.prisma.$transaction(async (tx) => {
      const ticket = await tx.publicOrderTicket.findFirst({
        where: {
          tenantId: store.tenantId,
          branchId: store.branchId,
          trackingTokenHash: hashTrackingToken(dto.trackingToken),
        },
        select: { id: true },
      });
      if (!ticket) return;
      await associateMarketingAttribution(tx, {
        tenantId: store.tenantId,
        branchId: store.branchId,
        ticketId: ticket.id,
        token: dto.campaignToken,
      });
    });
  }

  private releaseCapabilities() {
    return resolveReleaseCapabilitiesFrom((key) => this.config.get(key));
  }

  /**
   * `accountId | null` a partir do `Authorization` opcional — sem guard, sem
   * 401. Sem o resolvedor (controller montado a mao num spec), sem header ou
   * com token ruim de qualquer especie, a resposta e `null`: visitante. Um
   * erro do resolvedor tambem vira `null`, porque a conta e conveniencia e o
   * pedido nao pode cair por causa dela.
   */
  private requireOrderContexts() {
    if (!this.orderContexts)
      throw new ServiceUnavailableException({
        message:
          'Protocolo do pedido indisponivel. Conserve o pedido original.',
      });
    return this.orderContexts;
  }

  private async optionalCustomerAccountId(
    store: ResolvedStore,
    authorization: string | undefined,
  ): Promise<string | null> {
    if (!this.customerSessions || !authorization) return null;
    try {
      return await this.customerSessions.resolveAccountId(store, authorization);
    } catch {
      return null;
    }
  }
}
