import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { GeocodePrecisionSource } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import type { RealRoute, RoutingProvider } from '../delivery/routing-provider';
import { haversineMeters, type PrecisionCandidate } from './address-precision';
import {
  DELIVERY_LOCATION_UNAVAILABLE,
  DeliveryQuoteService,
  quoteInputsFingerprint,
} from './delivery-quote.service';
import {
  PUBLIC_FULFILLMENT_UNAVAILABLE,
  type PublicFulfillmentKind,
} from './public-store-error-copy';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreController } from './public-store.controller';
import { QuoteQuotaService } from './quote-quota.service';
import { MemoryQuoteQuotaStore } from '../common/quota-window.store';
import { MetricsService } from '../observability/metrics.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';

/**
 * O `quoteToken` é a peça que permite o storefront público existir sem que o
 * cliente escolha a própria taxa de entrega. Ele carrega dinheiro (feeCents),
 * obrigação (withinRange) e destino (coordenada) sem nada disso passar pelo
 * corpo da requisição de pedido — então a única coisa entre um estranho e uma
 * entrega grátis para o outro lado da cidade é a assinatura.
 *
 * Estes testes são sobre isso e sobre a segunda promessa do serviço: que a
 * taxa sai da distância de RUA, e que quando ela não sai, a resposta DIZ.
 */
describe('cotacao de entrega do storefront', () => {
  const LOJA = { lat: -23.5613, lng: -46.6565 };
  // ~700 m em linha reta da loja. A rota de rua é sempre maior; quanto,
  // depende do quarteirão — que é exatamente o ponto.
  const CLIENTE = { latitude: -23.5551, longitude: -46.6521 };

  const store: ResolvedStore = {
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    name: 'Loja A',
    slug: 'loja-a',
    logoUrl: null,
    addressLabel: null,
    contactPhone: null,
    coverUrl: null,
    description: null,
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
    locale: 'pt-BR',
  };

  const outraLoja: ResolvedStore = {
    ...store,
    tenantId: 'tenant-b',
    branchId: 'branch-b',
    slug: 'loja-b',
  };

  function build(
    route: Partial<RealRoute> | Error | null,
    secrets: { current?: string; previous?: string } = {},
    origin: { lat: number | null; lng: number | null } = LOJA,
  ) {
    const prisma = {
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          latitude: origin.lat,
          longitude: origin.lng,
          deliveryConfig: {
            maxKm: 10,
            zones: [
              { maxKm: 3, feeCents: 500 },
              { maxKm: 6, feeCents: 800 },
              { maxKm: 10, feeCents: 1_200 },
            ],
          },
        }),
      },
    } as unknown as PrismaService;

    const routing = {
      route: jest.fn(() =>
        route instanceof Error
          ? Promise.reject(route)
          : Promise.resolve(
              route === null
                ? null
                : {
                    geometry: [],
                    durationSec: 600,
                    distanceMeters: 1_000,
                    source: 'mapbox',
                    liveTraffic: true,
                    ...route,
                  },
            ),
      ),
    } as unknown as RoutingProvider;

    const config = {
      get: jest.fn((key: string) => {
        if (key === 'PUBLIC_STORE_TOKEN_SECRET') {
          return secrets.current ?? 'ab'.repeat(32);
        }
        if (key === 'PUBLIC_STORE_TOKEN_SECRET_PREVIOUS') {
          return secrets.previous;
        }
        return undefined;
      }),
    } as unknown as ConfigService;

    // O quarto argumento e o servico de cupom. Ele so e tocado quando a
    // requisicao traz `subtotalCents` — o que nenhum caso deste arquivo faz —,
    // e vai como objeto vazio pelo motivo do `isolatedModules`: argumento
    // faltando nao e erro de compilacao aqui, e sim `undefined` explodindo em
    // runtime dentro do servico, com a pilha apontando para o lugar errado.
    return new DeliveryQuoteService(prisma, routing, config, {} as never);
  }

  const coordinate: PrecisionCandidate = {
    ...CLIENTE,
    source: GeocodePrecisionSource.GEOCODE,
    meters: 15,
  };

  function request() {
    return {
      address: {
        postalCode: '01310100',
        street: 'Avenida Paulista',
        district: 'Bela Vista',
        city: 'Sao Paulo',
        state: 'SP',
      },
      number: '1578',
      complement: 'apto 91',
      reference: 'portao verde',
      coordinate,
      inputsFingerprint: quoteInputsFingerprint({
        postalCode: '01310100',
        number: '1578',
      }),
    };
  }

  describe('assinatura do token', () => {
    it('recusa token forjado — mexer no payload invalida a assinatura', async () => {
      const service = build({ distanceMeters: 1_000, source: 'mapbox' });
      const quoted = await service.quote(store, request());

      expect(quoted.delivery.feeCents).toBe(500);

      // O ataque óbvio: decodificar, zerar a taxa, recodificar. O payload é
      // base64url LEGÍVEL de propósito — o segredo não é o conteúdo, é a
      // assinatura. Se isto passasse, toda entrega da plataforma seria grátis.
      const [body, signature] = quoted.quoteToken.split('.');
      const payload = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as Record<string, unknown>;
      payload.feeCents = 0;
      payload.distanceMeters = 1;
      const forged = `${Buffer.from(JSON.stringify(payload), 'utf8').toString(
        'base64url',
      )}.${signature}`;

      expect(service.verifyQuoteToken(forged, store)).toBeNull();
      // Contraprova: o token intacto continua valendo, senão o teste acima
      // passaria com uma verificação que recusa tudo.
      expect(service.verifyQuoteToken(quoted.quoteToken, store)).toMatchObject({
        feeCents: 500,
      });
    });

    it('recusa token de OUTRA loja, mesmo com assinatura boa', async () => {
      const service = build({ distanceMeters: 1_000, source: 'mapbox' });
      const quoted = await service.quote(store, request());

      // O segredo é da plataforma, não da loja: a assinatura confere. Sem a
      // checagem de destinatário, a cotação barata da loja do centro pagaria a
      // entrega da loja do subúrbio — inclusive de outro TENANT.
      expect(service.verifyQuoteToken(quoted.quoteToken, outraLoja)).toBeNull();
      expect(service.verifyQuoteToken(quoted.quoteToken, store)).not.toBeNull();
    });

    it('recusa token expirado', async () => {
      const service = build({ distanceMeters: 1_000, source: 'mapbox' });
      const quoted = await service.quote(store, request());

      // 30 min é a validade. Congelar taxa para sempre deixaria um link antigo
      // valendo depois de a loja reajustar as zonas.
      jest.useFakeTimers().setSystemTime(Date.now() + 31 * 60_000);
      try {
        expect(service.verifyQuoteToken(quoted.quoteToken, store)).toBeNull();
      } finally {
        jest.useRealTimers();
      }
    });

    it('rotacao verifica quote anterior e emite somente com current', async () => {
      const antiga = build(null, { current: 'aa'.repeat(32) });
      const tokenAntigo = await antiga.quote(store, request());
      const rotacionada = build(null, {
        current: 'bb'.repeat(32),
        previous: 'aa'.repeat(32),
      });
      const tokenNovo = await rotacionada.quote(store, request());

      expect(
        rotacionada.verifyQuoteToken(tokenAntigo.quoteToken, store),
      ).not.toBeNull();
      expect(
        rotacionada.verifyQuoteToken(tokenNovo.quoteToken, store),
      ).not.toBeNull();
      expect(antiga.verifyQuoteToken(tokenNovo.quoteToken, store)).toBeNull();
    });

    it('recusa lixo, token sem assinatura e valor que nao e string', () => {
      const service = build(null);
      for (const candidate of ['', '.', 'abc', 'abc.', undefined, null, 42]) {
        expect(service.verifyQuoteToken(candidate, store)).toBeNull();
      }
    });
  });

  describe('a taxa sai da rua, nao da regua', () => {
    it('cobra pela distancia de ROTA, nao pela linha reta', async () => {
      // 7 km de rua entre dois pontos separados por menos de 1 km em linha
      // reta é o dia a dia de quem entrega: rio, viaduto sem retorno, via
      // expressa. A régua diria R$ 5; a rua custa R$ 12.
      const service = build({ distanceMeters: 7_000, source: 'mapbox' });
      const quoted = await service.quote(store, request());

      const reta = haversineMeters(
        { latitude: LOJA.lat, longitude: LOJA.lng },
        CLIENTE,
      );
      expect(reta).toBeLessThan(3_000);

      expect(quoted.delivery).toMatchObject({
        distanceMeters: 7_000,
        feeCents: 1_200,
        estimated: false,
        withinRange: true,
      });
    });

    it('marca `estimated` quando o roteador rejeita', async () => {
      const service = build(new Error('mapbox fora do ar'));
      const quoted = await service.quote(store, request());

      const reta = haversineMeters(
        { latitude: LOJA.lat, longitude: LOJA.lng },
        CLIENTE,
      );

      // Cair para linha reta é aceitável; cair em SILÊNCIO não é. O operador
      // precisa saber que a taxa é um palpite antes de mandar o entregador.
      expect(quoted.delivery).toMatchObject({
        distanceMeters: reta,
        estimated: true,
        etaMinutes: null,
      });
    });

    it('marca `estimated` quando o provedor degrada para linha reta sozinho', async () => {
      // `RoutingProvider.route()` NUNCA rejeita: ele próprio cai para
      // `source: 'straight'`. Olhar só a exceção deixaria o roteador fora do ar
      // passar como rota real, e a taxa estimada seria apresentada como certa.
      const service = build({ distanceMeters: 9_000, source: 'straight' });
      const quoted = await service.quote(store, request());

      const reta = haversineMeters(
        { latitude: LOJA.lat, longitude: LOJA.lng },
        CLIENTE,
      );
      expect(quoted.delivery.estimated).toBe(true);
      expect(quoted.delivery.distanceMeters).toBe(reta);
    });

    it('fica fora de area alem do raio, e nao cobra por isso', async () => {
      const service = build({ distanceMeters: 40_000, source: 'mapbox' });
      const quoted = await service.quote(store, request());

      expect(quoted.delivery).toMatchObject({
        withinRange: false,
        feeCents: 0,
        distanceMeters: 40_000,
      });
      // O token é emitido mesmo assim, carregando a recusa: é ele que faz o
      // POST /orders barrar o pedido, em vez de a tela decidir sozinha.
      expect(service.verifyQuoteToken(quoted.quoteToken, store)).toMatchObject({
        withinRange: false,
      });
      expect(
        service.reuse(store, quoted.quoteToken, request().inputsFingerprint, {
          complement: null,
          reference: null,
        })?.delivery,
      ).toMatchObject({ withinRange: false, distanceMeters: 40_000 });
    });

    it('binds delivery and pickup tokens to the authenticated account and refuses cross-account reuse', async () => {
      const service = build({ distanceMeters: 1000, source: 'mapbox' });
      const quoted = await service.quote(store, {
        ...request(),
        accountId: 'account-a',
      });
      expect(
        service.verifyQuoteToken(quoted.quoteToken, store)?.accountId,
      ).toBe('account-a');
      const pickup = await service.quotePickup(store, {
        accountId: 'account-a',
      });
      expect(
        service.verifyQuoteToken(pickup.quoteToken, store)?.accountId,
      ).toBe('account-a');
      const text = { complement: null, reference: null };
      expect(
        service.reuse(
          store,
          quoted.quoteToken,
          request().inputsFingerprint,
          text,
          true,
          'account-a',
        ),
      ).not.toBeNull();
      expect(
        service.reuse(
          store,
          quoted.quoteToken,
          request().inputsFingerprint,
          text,
          true,
          'account-b',
        ),
      ).toBeNull();
      expect(
        service.reuse(
          store,
          quoted.quoteToken,
          request().inputsFingerprint,
          text,
        ),
      ).toBeNull();
      const reward = service.issueQuoteToken({
        ...service.verifyQuoteToken(quoted.quoteToken, store)!,
        rewardProductId: 'reward',
      });
      expect(
        service.reuse(
          store,
          reward,
          request().inputsFingerprint,
          text,
          true,
          'account-a',
        ),
      ).toBeNull();
    });

    it('sem coordenada retorna 503 recuperavel sem emitir token de fora da area', async () => {
      const service = build({ distanceMeters: 1_000, source: 'mapbox' });
      const issue = jest.spyOn(service, 'issueQuoteToken');
      const message =
        'Não foi possível localizar este endereço agora. Confira o CEP e o número e tente novamente.';
      await expect(
        service.quote(store, {
          ...request(),
          coordinate: null,
        }),
      ).rejects.toMatchObject({
        status: 503,
        response: {
          statusCode: 503,
          code: 'DELIVERY_LOCATION_UNAVAILABLE',
          message,
          userMessage: message,
        },
      });
      expect(issue).not.toHaveBeenCalled();

      // O mesmo CEP/numero pode dar certo na proxima tentativa; a falha nao
      // vira um resultado geografico negativo que sobrevive no servico.
      const recovered = await service.quote(store, request());
      expect(recovered.delivery).toMatchObject({
        withinRange: true,
        distanceMeters: 1_000,
        feeCents: 500,
      });
      expect(
        service.verifyQuoteToken(recovered.quoteToken, store),
      ).toMatchObject({
        withinRange: true,
      });
    });

    it('nao reaproveita falso fora-da-area legado sem coordenada', async () => {
      const service = build({ distanceMeters: 1_000, source: 'mapbox' });
      const quoted = await service.quote(store, request());
      const payload = service.verifyQuoteToken(quoted.quoteToken, store)!;
      const legacy = service.issueQuoteToken({
        ...payload,
        latitude: null,
        longitude: null,
        precisionSource: null,
        precisionMeters: null,
        withinRange: false,
        distanceMeters: 0,
        feeCents: 0,
        estimated: true,
      });
      expect(service.verifyQuoteToken(legacy, store)).not.toBeNull();
      expect(
        service.reuse(store, legacy, request().inputsFingerprint, {
          complement: null,
          reference: null,
        }),
      ).toBeNull();
    });

    it.each([GeocodePrecisionSource.GPS, GeocodePrecisionSource.PIN_CONFIRMED])(
      'continua cotando quando o destino valido vem de %s',
      async (source) => {
        const service = build({ distanceMeters: 1_000, source: 'mapbox' });
        const quoted = await service.quote(store, {
          ...request(),
          coordinate: { ...coordinate, source, meters: 10 },
        });
        expect(quoted.delivery.withinRange).toBe(true);
        expect(quoted.precision).toMatchObject({ source, preciseEnough: true });
      },
    );

    it('freezes the exact confirmed point, number and instructions in the signed quote', async () => {
      const service = build({ distanceMeters: 1_000, source: 'mapbox' });
      const chosen = {
        ...coordinate,
        latitude: -23.5566,
        longitude: -46.6512,
        source: GeocodePrecisionSource.PIN_CONFIRMED,
      };
      const quoted = await service.quote(store, {
        ...request(),
        number: '123B',
        complement: 'casa 2',
        reference: 'portão verde',
        coordinate: chosen,
      });
      expect(service.verifyQuoteToken(quoted.quoteToken, store)).toMatchObject({
        latitude: chosen.latitude,
        longitude: chosen.longitude,
        precisionSource: GeocodePrecisionSource.PIN_CONFIRMED,
        address: {
          number: '123B',
          complement: 'casa 2',
          reference: 'portão verde',
        },
      });
    });

    it('preserva a politica existente de filial sem origem configurada', async () => {
      const service = build(null, {}, { lat: null, lng: null });
      const quoted = await service.quote(store, {
        ...request(),
        coordinate: null,
      });
      expect(quoted.delivery).toMatchObject({
        withinRange: true,
        feeCents: 0,
        estimated: true,
      });
      expect(
        service.reuse(store, quoted.quoteToken, request().inputsFingerprint, {
          complement: null,
          reference: null,
        })?.delivery.withinRange,
      ).toBe(true);
    });
  });

  it('carrega o endereco estruturado dentro do token', async () => {
    const service = build({ distanceMeters: 1_000, source: 'mapbox' });
    const quoted = await service.quote(store, request());

    // Endereço, coordenada e precisão viajam assinados. Reenviá-los no corpo
    // do pedido deixaria a comanda dizer uma coisa e a cotação outra.
    expect(service.verifyQuoteToken(quoted.quoteToken, store)).toMatchObject({
      address: {
        street: 'Avenida Paulista',
        number: '1578',
        complement: 'apto 91',
        district: 'Bela Vista',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310100',
        reference: 'portao verde',
      },
      latitude: CLIENTE.latitude,
      longitude: CLIENTE.longitude,
      precisionSource: GeocodePrecisionSource.GEOCODE,
      precisionMeters: 15,
    });
  });
});

/**
 * A rota de cotacao gasta dinheiro de verdade: cada chamada consome um geocode
 * e uma rota da Mapbox, ambos cobrados por requisicao. O teto por IP limita o
 * ritmo, nao o alvo — o slug de qualquer loja publicada e publico, entao sem
 * uma recusa ANTES do geocoder bastava um laco contra uma loja que so faz
 * retirada para queimar a cota dela em cotacoes que o pedido recusaria depois.
 */
describe('cotacao gasta geocoder pago', () => {
  function buildController(
    acceptsDelivery: boolean,
    releaseOverrides: Record<string, unknown> = {},
  ) {
    const geocoding = { resolve: jest.fn() };
    const quotes = {
      quote: jest.fn(),
      quotePickup: jest.fn(),
      reuse: jest.fn(),
    };
    const prisma = {
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue(
          acceptsDelivery
            ? {
                publicOrderAcceptsDelivery: true,
                // Teto folgado: este bloco mede a recusa por modalidade, e um
                // teto apertado aqui provaria a recusa errada.
                publicQuoteHourlyCap: 1_000,
              }
            : null,
        ),
      },
    };

    // Metricas e sinais sao os objetos de PRODUCAO, e nao dubles: a rota chama
    // `signals.quoteWithoutCartSession` no caminho sem sessao, e um duble com
    // `jest.fn()` faria este teste passar por um caminho mais curto que o real.
    const metrics = new MetricsService();
    const releaseConfig = {
      get: jest.fn((key: string) => {
        const values: Record<string, unknown> = {
          NODE_ENV: 'test',
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PICKUP: 'true',
          DELIVERY_ENABLED: 'true',
          PUBLIC_DELIVERY: 'true',
          ...releaseOverrides,
        };
        return values[key];
      }),
    } as unknown as ConfigService;
    const controller = new PublicStoreController(
      null as never,
      null as never,
      geocoding as never,
      quotes as never,
      prisma as never,
      new QuoteQuotaService(new MemoryQuoteQuotaStore(), metrics),
      new PublicStorefrontSignalsService(metrics),
      // A caixa de entrada entra so para o cancelamento do cliente (§C3a), que
      // nenhum caso deste arquivo exercita. `null` explicito e nao omissao:
      // este `ts-jest` roda em `isolatedModules` e nao checa tipo, entao um
      // argumento a menos viraria `undefined` em silencio e o proximo caso a
      // chamar `cancel` quebraria longe daqui.
      null as never,
      releaseConfig,
    );

    return { controller, geocoding, quotes, metrics };
  }

  const store: ResolvedStore = {
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    name: 'Loja A',
    slug: 'loja-a',
    logoUrl: null,
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
  };

  const pedido = {
    postalCode: '01310100',
    number: '1578',
  } as never;

  /*
   * A ASSERCAO E SOBRE O CORPO, NAO SOBRE A FRASE (02/09/2026).
   *
   * Estes dois casos afirmavam substrings da recusa ('nao esta entregando',
   * 'Entrega indisponivel'). A frase e texto de tela: acentuada, reescrita
   * pela auditoria de microcopy e traduzivel amanha — prende-la num teste
   * faz a suite quebrar quando o texto melhora e nao quebra quando a recusa
   * some. O contrato que o storefront le e `code` + `fulfillment`
   * (public-store-error-copy.ts), e e ele que estes casos travam.
   */
  async function esperaRecusaDeFulfillment(
    promessa: Promise<unknown>,
    fulfillment: PublicFulfillmentKind,
  ) {
    await expect(promessa).rejects.toMatchObject({
      status: 409,
      response: {
        code: PUBLIC_FULFILLMENT_UNAVAILABLE,
        fulfillment,
      },
    });
  }

  it('recusa antes de chamar o geocoder quando a loja nao entrega', async () => {
    const { controller, geocoding, quotes } = buildController(false);

    await esperaRecusaDeFulfillment(
      controller.quote(store, pedido),
      'DELIVERY',
    );

    // O ponto do teste nao e a recusa: e ONDE ela acontece. Recusar depois do
    // geocoder daria a mesma resposta ao cliente e a mesma fatura a loja.
    expect(geocoding.resolve).not.toHaveBeenCalled();
    expect(quotes.quote).not.toHaveBeenCalled();
  });

  it('cota normalmente quando a filial aceita entrega', async () => {
    const { controller, geocoding, quotes } = buildController(true);
    geocoding.resolve.mockResolvedValue({ address: null, coordinate: null });

    await controller.quote(store, pedido);

    expect(geocoding.resolve).toHaveBeenCalledTimes(1);
    expect(quotes.quote).toHaveBeenCalledTimes(1);
  });

  it('CEP que nenhuma base conhece, sem pino nem GPS: 404 "confira o CEP", nunca o 503 de "tente de novo"', async () => {
    const { controller, geocoding, quotes } = buildController(true);
    geocoding.resolve.mockResolvedValue({
      address: null,
      coordinate: null,
      postalCodeStatus: 'not_found',
    });

    const error = await controller.quote(store, pedido).then(
      () => null,
      (caught: unknown) => caught as NotFoundException,
    );
    expect(error).toBeInstanceOf(NotFoundException);
    expect(error?.getResponse()).toMatchObject({
      code: 'DELIVERY_POSTAL_CODE_NOT_FOUND',
    });
    expect(quotes.quote).not.toHaveBeenCalled();
  });

  it('bases de CEP fora do ar continuam indo a cotacao (que responde 503 se nao houver ponto)', async () => {
    const { controller, geocoding, quotes } = buildController(true);
    geocoding.resolve.mockResolvedValue({
      address: null,
      coordinate: null,
      postalCodeStatus: 'unavailable',
    });

    await controller.quote(store, pedido);

    expect(quotes.quote).toHaveBeenCalledTimes(1);
  });

  it('endereco que nao vira ponto: o 503 continua saindo e a falha e contada pela causa', async () => {
    const { controller, geocoding, quotes, metrics } = buildController(true);
    const naoLocalizado = () =>
      new ServiceUnavailableException({
        statusCode: 503,
        code: DELIVERY_LOCATION_UNAVAILABLE,
      });
    quotes.quote.mockRejectedValue(naoLocalizado());

    // CEP fora do ar: causa `postal_code`.
    geocoding.resolve.mockResolvedValue({
      address: null,
      coordinate: null,
      postalCodeStatus: 'unavailable',
    });
    await expect(controller.quote(store, pedido)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    // CEP resolvido e o mapa sem ponto: causa `geocoder`.
    geocoding.resolve.mockResolvedValue({
      address: null,
      coordinate: null,
      postalCodeStatus: 'found',
    });
    await expect(controller.quote(store, pedido)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_public_address_lookup_failures_total{cause="postal_code"} 1',
    );
    expect(output).toContain(
      'restaurant_os_public_address_lookup_failures_total{cause="geocoder"} 1',
    );
  });

  it('outro 503 da cotacao (cota esgotada) nao conta como endereco nao localizado', async () => {
    const { controller, geocoding, quotes, metrics } = buildController(true);
    geocoding.resolve.mockResolvedValue({
      address: null,
      coordinate: null,
      postalCodeStatus: 'found',
    });
    quotes.quote.mockRejectedValue(
      new ServiceUnavailableException({ statusCode: 503, code: 'OUTRA' }),
    );

    await expect(controller.quote(store, pedido)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_public_address_lookup_failures_total{cause="geocoder"} 0',
    );
  });

  it('PUBLIC_COUPON off nao encaminha subtotal para promocao automatica', async () => {
    const { controller, geocoding, quotes } = buildController(true, {
      PUBLIC_COUPON: 'false',
    });
    geocoding.resolve.mockResolvedValue({ address: null, coordinate: null });

    await controller.quote(store, {
      fulfillment: 'DELIVERY',
      postalCode: '01310100',
      number: '1578',
      subtotalCents: 10_000,
    } as never);

    expect(quotes.quote).toHaveBeenCalledWith(
      store,
      expect.objectContaining({
        couponCode: undefined,
        subtotalCents: undefined,
      }),
    );
  });

  it('PUBLIC_COUPON off fecha tambem a cotacao de retirada', async () => {
    const { controller, quotes } = buildController(true, {
      PUBLIC_COUPON: 'false',
    });

    await controller.quote(store, {
      fulfillment: 'PICKUP',
      subtotalCents: 10_000,
    } as never);

    expect(quotes.quotePickup).toHaveBeenCalledWith(store, {
      couponCode: undefined,
      subtotalCents: undefined,
      // Loja App v5 (B2): o Bearer opcional da conta, ausente aqui → visitante.
      accountId: null,
    });
  });

  it('a cotacao NA MESA sai SEM cupom mesmo com PUBLIC_COUPON ligada (onda 1c, M4)', async () => {
    /*
     * O pedido de mesa recusa cupom (o desconto iria para a conta
     * compartilhada da mesa). allowCoupons=false evita consulta de cupom e
     * promocao automatica, conservando o subtotal necessario ao checkout TABLE.
     */
    const { controller, quotes } = buildController(true, {
      PUBLIC_COUPON: 'true',
      PUBLIC_TABLE: 'true',
    });
    const coupons = { resolveForQuote: jest.fn() };
    const service = new DeliveryQuoteService(
      {} as never,
      {} as never,
      { get: () => 'ab'.repeat(32) } as unknown as ConfigService,
      coupons as never,
    );
    quotes.quotePickup.mockImplementation(service.quotePickup.bind(service));

    const result = await controller.quote(store, {
      fulfillment: 'TABLE',
      couponCode: 'BEMVINDO15',
      subtotalCents: 10_000,
    } as never);

    expect(quotes.quotePickup).toHaveBeenCalledWith(store, {
      couponCode: 'BEMVINDO15',
      subtotalCents: 10_000,
      allowCoupons: false,
      accountId: null,
    });
    expect(result.totals).toEqual({
      subtotalCents: 10_000,
      discountCents: 0,
      feeCents: 0,
      totalCents: 10_000,
    });
    expect(service.verifyQuoteToken(result.quoteToken, store)).toMatchObject({
      subtotalCents: 10_000,
      discountCents: 0,
      couponId: null,
    });
    expect(coupons.resolveForQuote).not.toHaveBeenCalled();
  });

  it('a cotacao de RETIRADA continua cotando o cupom com PUBLIC_COUPON ligada (controle do caso acima)', async () => {
    const { controller, quotes } = buildController(true, {
      PUBLIC_COUPON: 'true',
    });

    await controller.quote(store, {
      fulfillment: 'PICKUP',
      couponCode: 'BEMVINDO15',
      subtotalCents: 10_000,
    } as never);

    expect(quotes.quotePickup).toHaveBeenCalledWith(store, {
      couponCode: 'BEMVINDO15',
      subtotalCents: 10_000,
      accountId: null,
    });
  });

  it('PUBLIC_DELIVERY desligado fecha a cotacao antes do geocoder pago', async () => {
    /*
     * ATE 27/08/2026 este caso pedia `PUBLIC_DELIVERY: 'true'` com
     * `NODE_ENV: 'production'` e media a PAREDE DE CATALOGO esmagando a env.
     * A parede saiu como canario do dono (release-capabilities.ts;
     * docs/releases/delivery-publico-decisao-do-dono-2026-08-27.md) e o que
     * resta — e continua valendo ouro — e a CAPACIDADE DESLIGADA recusar
     * ANTES de gastar o geocoder pago. E exatamente o que este caso afirma
     * agora; repor a parede nao o quebra, desligar a recusa quebra.
     */
    const { controller, geocoding, quotes } = buildController(true, {
      NODE_ENV: 'production',
      PUBLIC_DELIVERY: 'false',
      DELIVERY_ENABLED: 'true',
    });

    await esperaRecusaDeFulfillment(
      controller.quote(store, {
        fulfillment: 'DELIVERY',
        postalCode: '01310100',
        number: '1578',
      }),
      'DELIVERY',
    );
    expect(geocoding.resolve).not.toHaveBeenCalled();
    expect(quotes.quote).not.toHaveBeenCalled();
  });
});
