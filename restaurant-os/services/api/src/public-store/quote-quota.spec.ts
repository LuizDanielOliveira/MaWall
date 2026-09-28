import type { ConfigService } from '@nestjs/config';
import { GeocodePrecisionSource } from '@prisma/client';
import { MetricsService } from '../observability/metrics.service';
import { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import type { PrismaService } from '../database/prisma.service';
import type { RoutingProvider } from '../delivery/routing-provider';
import { DeliveryQuoteService } from './delivery-quote.service';
import type { PublicQuoteDto } from './dto/public-quote.dto';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreController } from './public-store.controller';
import {
  DELIVERY_QUOTE_QUOTA_EXCEEDED,
  QUOTE_QUOTA_WINDOW_MS,
  QuoteQuotaService,
} from './quote-quota.service';
import { MemoryQuoteQuotaStore } from '../common/quota-window.store';

/**
 * O TETO AGREGADO DA COTACAO (item 13 do veredito pre-W2).
 *
 * A rota `POST /public/v1/s/:slug/quote` e a unica superficie publica que gasta
 * dinheiro de terceiro por chamada: cada cotacao consome um geocode E uma rota
 * da Mapbox, ambos cobrados por requisicao. Ate aqui a unica protecao era
 * `@Throttle` por IP — e IP e a coisa mais barata que existe. O slug de toda
 * loja publicada e publico, CGNAT compartilha endereco entre milhares de
 * assinantes e um /64 IPv6 entrega 18 quintilhoes deles: um laco com IPs
 * distribuidos queimava a cota da loja sem nunca disparar o teto por IP, e a
 * fatura chegava para quem hospeda.
 *
 * O que estes testes fixam nao e "existe um numero em algum lugar". E:
 *
 *   1. quando o teto estoura, o provedor PAGO nao e chamado — recusar depois do
 *      geocoder daria a mesma resposta ao cliente e a mesma fatura a plataforma;
 *   2. a janela reabre sozinha, senao o teto viraria um desligamento permanente
 *      da entrega da loja;
 *   3. o orcamento e POR FILIAL — uma loja nao consegue gastar o da outra, nem
 *      quando o `branchId` colide entre tenants diferentes;
 *   4. duas requisicoes simultaneas na borda do teto nao passam as duas;
 *   5. o cliente que ja estava no checkout NAO perde o pedido: a cotacao que ele
 *      ja tem na mao e reaproveitada de graca quando os insumos sao os mesmos —
 *      e NAO e reaproveitada quando o endereco mudou.
 */
describe('teto agregado por filial na cotacao paga', () => {
  const LOJA = { lat: -23.5613, lng: -46.6565 };
  const CLIENTE = { latitude: -23.5551, longitude: -46.6521 };

  const lojaA: ResolvedStore = {
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    name: 'Loja A',
    slug: 'loja-a',
    logoUrl: null,
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
  };

  const lojaB: ResolvedStore = {
    ...lojaA,
    tenantId: 'tenant-b',
    branchId: 'branch-b',
    slug: 'loja-b',
  };

  /**
   * Mesmo `branchId`, tenants diferentes. Existe porque uma chave de quota
   * montada so com a filial pareceria correta em todo teste que usa ids
   * distintos — e faria duas redes diferentes dividirem orcamento em producao.
   */
  const lojaMesmoBranchOutroTenant: ResolvedStore = {
    ...lojaA,
    tenantId: 'tenant-c',
    slug: 'loja-c',
  };

  function buildWorld(cap: number) {
    const branchSettings = {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderAcceptsDelivery: true,
        publicQuoteHourlyCap: cap,
      }),
    };
    const prisma = {
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          latitude: LOJA.lat,
          longitude: LOJA.lng,
          deliveryConfig: { maxKm: 10, zones: [{ maxKm: 10, feeCents: 900 }] },
        }),
      },
      branchSettings,
    } as unknown as PrismaService;

    // O provedor PAGO. Toda a prova de economia se resume a quantas vezes estas
    // duas funcoes foram chamadas.
    const route = jest.fn().mockResolvedValue({
      geometry: [],
      durationSec: 600,
      distanceMeters: 2_000,
      source: 'mapbox',
      liveTraffic: true,
    });
    const routing = { route } as unknown as RoutingProvider;

    const geocoding = {
      resolve: jest.fn().mockResolvedValue({
        address: {
          postalCode: '01310100',
          street: 'Avenida Paulista',
          district: 'Bela Vista',
          city: 'Sao Paulo',
          state: 'SP',
        },
        coordinate: {
          ...CLIENTE,
          source: GeocodePrecisionSource.GEOCODE,
          meters: 15,
        },
      }),
    };

    const config = {
      get: jest.fn((key: string) => {
        const values: Record<string, unknown> = {
          NODE_ENV: 'test',
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PICKUP: 'true',
          DELIVERY_ENABLED: 'true',
          PUBLIC_DELIVERY: 'true',
          PUBLIC_ADDRESS_MAP: 'true',
          PUBLIC_STORE_TOKEN_SECRET: 'ab'.repeat(32),
        };
        return values[key];
      }),
    } as unknown as ConfigService;

    const metrics = new MetricsService();
    // Cupom nao participa do teto agregado: nenhum caso daqui manda
    // `subtotalCents`, entao o servico nao e tocado. Vai vazio, e nao ausente,
    // porque `isolatedModules` nao acusaria a falta em tempo de compilacao.
    const quotes = new DeliveryQuoteService(
      prisma,
      routing,
      config,
      {} as never,
    );
    const quota = new QuoteQuotaService(new MemoryQuoteQuotaStore(), metrics);
    const controller = new PublicStoreController(
      null as never,
      null as never,
      geocoding as never,
      quotes,
      prisma,
      quota,
      // O servico de sinais de verdade, ligado nas MESMAS metricas: e ele que a
      // rota chama quando a cotacao chega sem sessao de carrinho.
      new PublicStorefrontSignalsService(metrics),
      // A caixa de entrada so serve ao cancelamento do cliente (§C3a), que
      // nenhum caso deste arquivo exercita — `null` explicito pelo mesmo
      // motivo do arquivo vizinho: `isolatedModules` nao acusaria a omissao.
      null as never,
      config,
    );

    const response = { setHeader: jest.fn() };

    return {
      controller,
      geocoding,
      route,
      metrics,
      quotes,
      response,
      branchSettings,
    };
  }

  function pedido(overrides: Partial<PublicQuoteDto> = {}): PublicQuoteDto {
    return {
      postalCode: '01310100',
      number: '1578',
      ...overrides,
    };
  }

  const call = (
    world: ReturnType<typeof buildWorld>,
    store: ResolvedStore,
    dto = pedido(),
  ) => world.controller.quote(store, dto, world.response as never);

  it('estoura o teto e recusa SEM tocar no provedor pago', async () => {
    const world = buildWorld(2);

    await call(world, lojaA);
    await call(world, lojaA);
    expect(world.geocoding.resolve).toHaveBeenCalledTimes(2);

    await expect(call(world, lojaA)).rejects.toMatchObject({
      status: 503,
      response: { code: DELIVERY_QUOTE_QUOTA_EXCEEDED },
    });

    // O ponto do teste. Recusar DEPOIS do geocoder daria exatamente a mesma
    // resposta ao cliente e exatamente a mesma fatura a plataforma — e foi
    // assim que a rota funcionou ate aqui.
    expect(world.geocoding.resolve).toHaveBeenCalledTimes(2);
    expect(world.route).toHaveBeenCalledTimes(2);
  });

  it('a recusa diz quando voltar, no cabecalho e no corpo', async () => {
    const world = buildWorld(1);
    await call(world, lojaA);

    await expect(call(world, lojaA)).rejects.toMatchObject({
      response: {
        code: DELIVERY_QUOTE_QUOTA_EXCEEDED,
        retryAfterSeconds: expect.any(Number) as number,
      },
    });

    // 503 e nao 429: quem esta na tela pode estar cotando pela primeira vez na
    // vida. Sem `Retry-After` um cliente automatizado voltaria em laco.
    const [header, value] = world.response.setHeader.mock.calls[0] as [
      string,
      string,
    ];
    expect(header).toBe('Retry-After');
    expect(Number(value)).toBeGreaterThan(0);
    expect(Number(value)).toBeLessThanOrEqual(QUOTE_QUOTA_WINDOW_MS / 1000);
  });

  it('a janela reabre sozinha depois de uma hora', async () => {
    jest.useFakeTimers();
    try {
      const inicio = new Date('2026-08-08T19:00:00.000Z').getTime();
      jest.setSystemTime(inicio);

      const world = buildWorld(1);
      await call(world, lojaA);
      await expect(call(world, lojaA)).rejects.toThrow();

      // Um minuto antes de fechar a hora ainda esta bloqueado: sem esta
      // assercao, um teto que reabrisse a cada requisicao passaria no teste de
      // baixo sem proteger nada.
      jest.setSystemTime(inicio + QUOTE_QUOTA_WINDOW_MS - 60_000);
      await expect(call(world, lojaA)).rejects.toThrow();

      jest.setSystemTime(inicio + QUOTE_QUOTA_WINDOW_MS + 1);
      await expect(call(world, lojaA)).resolves.toMatchObject({
        delivery: { feeCents: 900 },
      });
      expect(world.geocoding.resolve).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('o orcamento e POR FILIAL: a loja esgotada nao fecha a vizinha', async () => {
    const world = buildWorld(1);

    await call(world, lojaA);
    await expect(call(world, lojaA)).rejects.toThrow();

    // Filial e tenant diferentes: orcamento proprio.
    await expect(call(world, lojaB)).resolves.toMatchObject({
      delivery: { withinRange: true },
    });

    // MESMO branchId, tenant diferente. Uma chave montada so com a filial
    // faria a loja C herdar o teto ja gasto pela loja A.
    await expect(call(world, lojaMesmoBranchOutroTenant)).resolves.toBeTruthy();

    // E a loja A continua fechada: liberar uma vizinha nao pode reabrir a que
    // gastou.
    await expect(call(world, lojaA)).rejects.toThrow();
  });

  it('duas requisicoes simultaneas na borda nao furam o teto', async () => {
    const world = buildWorld(2);
    await call(world, lojaA);

    // Sobra UMA vaga e chegam DUAS ao mesmo tempo. Um contador que lesse o
    // valor, decidisse e so depois incrementasse deixaria as duas passarem —
    // que e o furo classico de check-then-act e a razao de a reserva ser um
    // unico passo atomico no store.
    const [primeira, segunda] = await Promise.allSettled([
      call(world, lojaA),
      call(world, lojaA),
    ]);

    const cumpridas = [primeira, segunda].filter(
      (result) => result.status === 'fulfilled',
    );
    expect(cumpridas).toHaveLength(1);

    // A prova de dinheiro: o provedor pago foi chamado 2 vezes no total (a
    // primeira cotacao e a vencedora da corrida), nunca 3.
    expect(world.geocoding.resolve).toHaveBeenCalledTimes(2);
  });

  it('com o teto estourado, a cotacao que o cliente ja tem e reaproveitada de graca', async () => {
    const world = buildWorld(1);

    const original = await call(world, lojaA);
    expect(world.geocoding.resolve).toHaveBeenCalledTimes(1);

    // O mesmo endereco, agora com complemento e referencia digitados depois —
    // texto que o entregador le na porta e que nao entra em conta nenhuma.
    const reaproveitada = await call(
      world,
      lojaA,
      pedido({
        complement: 'apto 91',
        reference: 'portao verde',
        quoteToken: original.quoteToken,
      }),
    );

    // Nenhuma chamada nova ao provedor, e a MESMA taxa: a resposta nao e um
    // palpite degradado, e a cotacao ja paga sendo servida de novo.
    expect(world.geocoding.resolve).toHaveBeenCalledTimes(1);
    expect(reaproveitada.delivery).toEqual(original.delivery);
    expect(reaproveitada.coordinate).toEqual(original.coordinate);

    // O token devolvido carrega o complemento novo e NAO renova a validade:
    // congelar taxa por 30 minutos e a regra, e renovar a cada
    // reaproveitamento faria uma cotacao viver enquanto o teto estivesse cheio.
    const antes = world.quotes.verifyQuoteToken(original.quoteToken, lojaA);
    const depois = world.quotes.verifyQuoteToken(
      reaproveitada.quoteToken,
      lojaA,
    );
    expect(depois?.address.complement).toBe('apto 91');
    expect(depois?.exp).toBe(antes?.exp);
    expect(depois?.feeCents).toBe(antes?.feeCents);
  });

  it('nao reaproveita cotacao de OUTRO endereco, mesmo com token bom', async () => {
    const world = buildWorld(1);
    const original = await call(world, lojaA);

    // Numero diferente: outra casa, outra distancia, outra taxa. Devolver a
    // cotacao antiga aqui mandaria o entregador a um lugar pelo preco de outro.
    await expect(
      call(
        world,
        lojaA,
        pedido({ number: '3000', quoteToken: original.quoteToken }),
      ),
    ).rejects.toMatchObject({
      response: { code: DELIVERY_QUOTE_QUOTA_EXCEEDED },
    });

    // Pino arrastado tambem invalida: a coordenada e o que decide a distancia.
    await expect(
      call(
        world,
        lojaA,
        pedido({
          pin: { latitude: -23.6, longitude: -46.7 },
          quoteToken: original.quoteToken,
        }),
      ),
    ).rejects.toMatchObject({
      response: { code: DELIVERY_QUOTE_QUOTA_EXCEEDED },
    });

    // E token de OUTRA loja nao vira cotacao gratis nesta.
    await expect(
      call(world, lojaB, pedido({ quoteToken: original.quoteToken })),
    ).resolves.toBeTruthy();
    await expect(
      call(world, lojaB, pedido({ quoteToken: original.quoteToken })),
    ).rejects.toMatchObject({
      response: { code: DELIVERY_QUOTE_QUOTA_EXCEEDED },
    });

    expect(world.geocoding.resolve).toHaveBeenCalledTimes(2);
  });

  it('teto zerado desliga a contagem, igual ao publicOrderHourlyCap', async () => {
    const world = buildWorld(0);

    for (let index = 0; index < 5; index += 1) {
      await expect(call(world, lojaA)).resolves.toBeTruthy();
    }
    expect(world.geocoding.resolve).toHaveBeenCalledTimes(5);
  });

  it('expoe ao dono da plataforma quanto foi gasto, recusado e reaproveitado', async () => {
    const world = buildWorld(1);
    const original = await call(world, lojaA);
    await call(world, lojaA, pedido({ quoteToken: original.quoteToken }));
    await expect(call(world, lojaA)).rejects.toThrow();

    const output = world.metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_public_quote_quota_total{outcome="consumed"} 1',
    );
    expect(output).toContain(
      'restaurant_os_public_quote_quota_total{outcome="reused"} 1',
    );
    expect(output).toContain(
      'restaurant_os_public_quote_quota_total{outcome="refused"} 1',
    );
    // A serie nao carrega identificador de cliente — o consumo por filial sai
    // autenticado em `GET /v1/storefront/config`, nao no scrape.
    expect(output).not.toContain('tenant-a');
    expect(output).not.toContain('branch-a');
  });

  it('a loja que nao entrega continua recusada antes de tudo, sem gastar quota', async () => {
    const world = buildWorld(1);
    world.branchSettings.findFirst.mockResolvedValue({
      publicOrderAcceptsDelivery: false,
      publicQuoteHourlyCap: 1,
    });

    await expect(call(world, lojaA)).rejects.toThrow(
      'A entrega não está disponível agora',
    );
    expect(world.geocoding.resolve).not.toHaveBeenCalled();

    // A recusa por modalidade nao pode consumir o orcamento: se consumisse,
    // um laco contra uma loja de retirada fecharia a cotacao dela sem nunca
    // ter chamado a Mapbox.
    world.branchSettings.findFirst.mockResolvedValue({
      publicOrderAcceptsDelivery: true,
      publicQuoteHourlyCap: 1,
    });
    await expect(call(world, lojaA)).resolves.toBeTruthy();
  });
});

/**
 * O contador em si. Os testes acima provam a POLITICA pelo controller; estes
 * provam a JANELA, que e o que a politica assume.
 */
describe('contagem em memoria da quota de cotacao', () => {
  it('conta somente o que passou — recusa nao gasta orcamento', async () => {
    jest.useFakeTimers();
    try {
      jest.setSystemTime(new Date('2026-08-08T19:00:00.000Z'));
      const store = new MemoryQuoteQuotaStore();

      await store.reserve('loja', 1, 60_000);
      const recusada = await store.reserve('loja', 1, 60_000);
      expect(recusada.allowed).toBe(false);
      expect(recusada.used).toBe(1);

      // Se a recusa somasse, um robo insistindo manteria a janela cheia para
      // sempre e a loja ficaria sem cotacao enquanto o ataque durasse. O que
      // este contador mede e GASTO com o provedor pago, e recusa nao gasta.
      const outraRecusa = await store.reserve('loja', 1, 60_000);
      expect(outraRecusa.used).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a janela e ancorada na primeira reserva e expira sozinha', async () => {
    jest.useFakeTimers();
    try {
      const inicio = new Date('2026-08-08T19:00:00.000Z').getTime();
      jest.setSystemTime(inicio);
      const store = new MemoryQuoteQuotaStore();

      const primeira = await store.reserve('loja', 2, 60_000);
      expect(primeira.resetInMs).toBe(60_000);

      jest.setSystemTime(inicio + 30_000);
      const segunda = await store.reserve('loja', 2, 60_000);
      // A janela NAO recomeca a cada uso: ela ainda fecha 60 s depois da
      // primeira. Renovar a cada reserva faria o teto nunca reabrir sob carga.
      expect(segunda.resetInMs).toBe(30_000);
      expect((await store.reserve('loja', 2, 60_000)).allowed).toBe(false);

      jest.setSystemTime(inicio + 60_001);
      expect((await store.reserve('loja', 2, 60_000)).allowed).toBe(true);
      expect((await store.peek('loja')).used).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('chaves distintas nao se misturam', async () => {
    const store = new MemoryQuoteQuotaStore();
    await store.reserve('a', 1, 60_000);
    expect((await store.reserve('a', 1, 60_000)).allowed).toBe(false);
    expect((await store.reserve('b', 1, 60_000)).allowed).toBe(true);
  });
});
