import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Header,
  HttpCode,
  Ip,
  NotFoundException,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { PrismaService } from '../database/prisma.service';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { CurrentStore } from './decorators/current-store.decorator';
import {
  DeliveryQuoteService,
  quoteInputsFingerprint,
} from './delivery-quote.service';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { PublicQuoteDto } from './dto/public-quote.dto';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import { PublicGeocodingService } from './public-geocoding.service';
import { PublicMenuService } from './public-menu.service';
import { PublicOrderService, hashTrackingToken } from './public-order.service';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreGuard } from './public-store.guard';
import {
  DeliveryQuoteQuotaExceededException,
  QuoteQuotaService,
} from './quote-quota.service';
import { ITEM_NOTE_MAX, sanitizeText } from './sanitize';

/**
 * A fronteira externa do storefront. Seis rotas, todas declaradas em
 * `EXPECTED_PUBLIC_ROUTES` do contrato de inventário — uma sétima rota pública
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
  ) {}

  /** Cabeçalho da loja: nome, marca, tempo de preparo, aviso. */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get('s/:storeSlug')
  async store(@CurrentStore() store: ResolvedStore) {
    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: store.tenantId, branchId: store.branchId },
      select: {
        accentColor: true,
        publicStorePrepMinutesMin: true,
        publicStorePrepMinutesMax: true,
        publicStoreNotice: true,
        publicOrderMinTotalCents: true,
        publicOrderMaxChangeCents: true,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: true,
        publicOrderMaxTotalCents: true,
        publicOrderMaxItems: true,
      },
    });

    return {
      name: store.name,
      slug: store.slug,
      logoUrl: store.logoUrl,
      currency: store.currency,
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
      description: store.description,
      addressLabel: store.addressLabel,
      contactPhone: store.contactPhone,
      timezone: store.timezone,
      // A cor da filial atravessa para a página pública: o link é da marca do
      // restaurante, não da nossa.
      accentColor: settings?.accentColor ?? null,
      prepMinutes: {
        min: settings?.publicStorePrepMinutesMin ?? 20,
        max: settings?.publicStorePrepMinutesMax ?? 40,
      },
      notice: settings?.publicStoreNotice ?? null,
      minOrderCents: settings?.publicOrderMinTotalCents ?? 0,
      // A tela precisa do teto para mostrar o limite ANTES de o cliente digitar
      // um valor que sera recusado no envio.
      maxChangeCents: settings?.publicOrderMaxChangeCents ?? 10_000,
      /*
       * OS TETOS DO PEDIDO, PELO MESMO MOTIVO DO TROCO — e o troco ja tinha
       * resolvido isso, o pedido nao.
       *
       * Sem eles o cliente monta R$ 600 de sacola, digita nome, telefone e
       * endereco, confirma o pino, e SO ENTAO leva "O pedido passou do limite
       * aceito pelo link". O trabalho inteiro dele e descartado por uma regra
       * que o servidor conhecia desde o primeiro toque.
       */
      maxOrderCents: settings?.publicOrderMaxTotalCents ?? 50_000,
      maxItems: settings?.publicOrderMaxItems ?? 30,
      // Quais modalidades esta filial aceita HOJE. Sem isto a tela oferece
      // entrega para toda loja e o cliente so descobre que nao ha entrega
      // depois de escolher a comida, digitar o CEP e conferir o pino — e a
      // entrega vem DESLIGADA por padrao no schema, entao esse beco sem saida
      // era o caminho normal, nao a excecao. Os mesmos dois campos que o
      // `PublicOrderService` usa para recusar o envio.
      /*
       * A SESSAO DE CARRINHO nasce aqui, na PRIMEIRA chamada que qualquer
       * cliente faz — e nao numa rota nova. A superficie anonima tem seis
       * rotas declaradas nominalmente no contrato de CI, e uma setima exige
       * justificativa propria; reaproveitar a porta que ja existe custa zero
       * superficie nova. Ver `issueCartSession`.
       */
      cartSession: this.quotes.issueCartSession(store),
      fulfillment: {
        pickup: settings?.publicOrderAcceptsPickup ?? false,
        delivery: settings?.publicOrderAcceptsDelivery ?? false,
      },
    };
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
    const openShifts = await this.prisma.shift.count({
      where: {
        tenantId: store.tenantId,
        branchId: store.branchId,
        status: 'OPEN',
      },
    });
    return { open: openShifts > 0 };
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
  @SkipHttpIdempotency()
  @Header('Cache-Control', 'no-store')
  @HttpCode(200)
  @Post('s/:storeSlug/quote')
  async quote(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: PublicQuoteDto,
    @Res({ passthrough: true }) response?: Response,
  ) {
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

    if (!settings?.publicOrderAcceptsDelivery) {
      throw new ConflictException('Esta loja nao esta entregando agora');
    }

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
          'Recarregue a pagina da loja e tente de novo.',
        );
      }
    } else {
      this.signals.quoteWithoutCartSession();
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

    return this.quotes.quote(store, {
      address: located.address,
      // O texto que só o morador conhece é sanitizado aqui e viaja DENTRO do
      // token: reenviá-lo no corpo do pedido deixaria a comanda dizer uma coisa
      // e a cotação outra.
      number: sanitizeText(dto.number, 12),
      complement,
      reference,
      coordinate: located.coordinate,
      inputsFingerprint,
    });
  }

  /**
   * Teto muito mais apertado que o do cardápio: ler é barato, pedir custa
   * comida. O limite é por IP, e existe um teto agregado por filial no serviço
   * porque CGNAT compartilha endereço e um /64 IPv6 se troca à vontade.
   */
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @SkipHttpIdempotency()
  @Header('Cache-Control', 'no-store')
  @HttpCode(202)
  @Post('s/:storeSlug/orders')
  create(
    @CurrentStore() store: ResolvedStore,
    @Body() dto: CreatePublicOrderDto,
    @Ip() ip: string,
  ) {
    return this.orders.create(store, dto, ip);
  }

  /**
   * Acompanhamento por token opaco. O telefone NUNCA é chave de busca:
   * `Customer` tem índice por telefone e uma varredura seria barata.
   *
   * A resposta é mínima de propósito — sem endereço, sem telefone, sem nome do
   * entregador. O link circula em grupo de família.
   */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Get('s/:storeSlug/t/:trackingToken')
  async track(
    @CurrentStore() store: ResolvedStore,
    @Param('trackingToken') trackingToken: string,
  ) {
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
      select: { status: true, totalCents: true, createdAt: true },
    });

    // Token inexistente e token de outra loja devolvem o MESMO 404. Um 403
    // confirmaria que o pedido existe.
    if (!ticket) throw new NotFoundException('Pedido nao encontrado');

    return {
      status: ticket.status,
      totalCents: ticket.totalCents,
      placedAt: ticket.createdAt.toISOString(),
    };
  }
}
