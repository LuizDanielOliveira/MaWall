import { ConfigService } from '@nestjs/config';
import {
  CouponType,
  PublicOrderOnlinePixMode,
  PublicOrderPaymentIntent,
} from '@prisma/client';
import { CouponsService } from '../coupons/coupons.service';
import { DeliveryQuoteService } from './delivery-quote.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { PublicOrderService } from './public-order.service';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * =====================================================================
 * D1 — O CUPOM VIAJA DENTRO DO TOKEN, E O CONTADOR NAO SE MEXE AO COTAR.
 * =====================================================================
 *
 * TRES ATAQUES E UM DEFEITO SILENCIOSO, medidos aqui:
 *
 *   1. ORACULO DE ENUMERACAO. Se codigo inexistente e codigo vencido derem
 *      respostas diferentes, um dicionario e um laco levantam o catalogo
 *      inteiro de promocoes da loja — inclusive a que so entraria no ar no fim
 *      de semana. A resposta e a MESMA para os dois.
 *   2. DESCONTO PELO CORPO. Se o `POST /orders` aceitasse codigo ou valor de
 *      cupom pelo corpo, o cliente escolheria o proprio desconto. Ele so aceita
 *      o token assinado, e adulterar o token quebra a assinatura.
 *   3. PROMOCAO ZERADA SEM VENDER NADA. Se o consumo fosse debitado na cotacao
 *      — que e anonima, barata e ilimitada —, um laco de cotacoes queimaria o
 *      teto de um cupom de R$ 20 sem um prato sair da cozinha. Cinquenta
 *      cotacoes do mesmo cupom nao movem o contador.
 *
 * O defeito silencioso e o quarto caso: o desconto que o cliente VIU precisa
 * ser o desconto GRAVADO no ticket, e ele precisa sair do subtotal de verdade,
 * nao do que a tela informou.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
  coverUrl: null,
  description: null,
  addressLabel: null,
  contactPhone: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
};

const PRODUTO = {
  id: 'produto-1',
  name: 'Burger',
  priceCents: 5_000,
  available: true,
  modifierGroups: [],
};

const SEGREDO = 'ab'.repeat(32);

type CupomFalso = {
  id: string;
  code: string;
  type: CouponType;
  active?: boolean;
  percentOff?: number | null;
  amountOffCents?: number | null;
  minSubtotalCents?: number;
  startsAt?: Date | null;
  endsAt?: Date | null;
  maxRedemptions?: number;
  maxRedemptionsPerPhone?: number;
  redeemedCount?: number;
  appliesToPickup?: boolean;
  appliesToDelivery?: boolean;
};

function completar(cupom: CupomFalso) {
  return {
    active: true,
    percentOff: null,
    amountOffCents: null,
    minSubtotalCents: 0,
    startsAt: null,
    endsAt: null,
    maxRedemptions: 0,
    maxRedemptionsPerPhone: 0,
    redeemedCount: 0,
    appliesToPickup: true,
    appliesToDelivery: true,
    ...cupom,
  };
}

/**
 * O banco de cupons, em memoria — com os CONTADORES visiveis.
 *
 * `redeemedCount` fica exposto de proposito: a prova de que cotar nao debita
 * nada precisa poder LER o contador depois de cinquenta cotacoes. Um duble que
 * so devolvesse cupons provaria que o cupom foi encontrado, e nada sobre o que
 * foi escrito.
 */
function bancoDeCupons(cupons: CupomFalso[]) {
  const linhas = cupons.map(completar);
  const escritas: unknown[] = [];

  return {
    linhas,
    escritas,
    coupon: {
      findFirst: jest.fn(({ where }: { where: Record<string, unknown> }) => {
        const achado = linhas.find(
          (linha) =>
            (where.code === undefined || linha.code === where.code) &&
            (where.id === undefined || linha.id === where.id),
        );
        return Promise.resolve(achado ?? null);
      }),
      findMany: jest.fn(({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(
          linhas.filter(
            (linha) =>
              linha.type === where.type &&
              linha.active === where.active &&
              linha.minSubtotalCents <=
                ((where.minSubtotalCents as { lte: number })?.lte ?? 0),
          ),
        ),
      ),
      updateMany: jest.fn((args: unknown) => {
        escritas.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
    couponRedemption: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn((args: unknown) => {
        escritas.push(args);
        return Promise.resolve({ id: 'redemption-1' });
      }),
    },
  };
}

function cotador(cupons: CupomFalso[]) {
  const banco = bancoDeCupons(cupons);
  const prisma = {
    ...banco,
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        latitude: -23.55,
        longitude: -46.63,
        // Uma faixa so, ate 10 km, R$ 8. O nome do campo e `maxKm`: com outro
        // nome `normalizeConfig` descarta a zona em silencio e cai no padrao de
        // R$ 5 — e o teste passaria a medir a taxa errada sem avisar.
        deliveryConfig: { maxKm: 10, zones: [{ maxKm: 10, feeCents: 800 }] },
      }),
    },
  };
  const routing = {
    route: jest
      .fn()
      .mockResolvedValue({ distanceMeters: 2_000, durationMinutes: 12 }),
  };
  const config = new ConfigService({
    NODE_ENV: 'test',
    PUBLIC_STORE_TOKEN_SECRET: SEGREDO,
    PUBLIC_STORE_ENABLED: 'true',
    PUBLIC_STOREFRONT: 'true',
    PUBLIC_PICKUP: 'true',
    PUBLIC_COUPON: 'true',
    DELIVERY_ENABLED: 'true',
    PUBLIC_DELIVERY: 'true',
    PUBLIC_PIX_ONLINE: 'false',
  });
  const coupons = new CouponsService(prisma as never);
  const quotes = new DeliveryQuoteService(
    prisma as never,
    routing as never,
    config,
    coupons,
  );
  return { quotes, coupons, banco, prisma, config };
}

function pedido(
  extra: Partial<CreatePublicOrderDto> = {},
): CreatePublicOrderDto {
  return {
    clientRequestId: `req-${Math.random().toString(36).slice(2)}`,
    customerName: 'Cliente Teste',
    customerPhone: '11988887777',
    items: [{ productId: PRODUTO.id, quantity: 2 }],
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 30_000,
    ...extra,
  };
}

/**
 * O servico de pedido com o cotador e o cupom REAIS.
 *
 * Os dois entram de verdade porque o que esta suite prova e a costura entre
 * eles: o token assinado por um sendo lido pelo outro. Um `verifyQuoteToken`
 * dublado devolveria o payload combinado com o teste e a adulteracao passaria.
 */
function servicoDePedido(cupons: CupomFalso[]) {
  const { quotes, coupons, banco, config } = cotador(cupons);
  const criados: Array<Record<string, unknown>> = [];

  const prisma: Record<string, unknown> = {
    ...banco,
    branch: {
      findUnique: jest.fn().mockResolvedValue({ timezone: STORE.timezone }),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderMaxItems: 30,
        publicOrderMinTotalCents: 0,
        publicOrderMaxTotalCents: 1_000_000,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: true,
        publicOrderHourlyCap: 0,
        publicOrderMaxChangeCents: 10_000,
        publicOrderChangeHourlyCapCents: 0,
        publicOrderHourlyValueCapCents: 0,
        publicOrderOnlinePixMode: PublicOrderOnlinePixMode.DISABLED,
        publicOrderPrepayAboveCents: 0,
      }),
    },
    shift: { count: jest.fn().mockResolvedValue(1) },
    branchOpeningHours: { findMany: jest.fn().mockResolvedValue([]) },
    branchOpeningException: { findMany: jest.fn().mockResolvedValue([]) },
    publicOrderTicket: {
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { totalCents: 0 } }),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        criados.push(data);
        return Promise.resolve({ ...data, id: `ticket-${criados.length}` });
      }),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  prisma.$queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
  prisma.$transaction = jest
    .fn()
    .mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma));

  const service = new PublicOrderService(
    prisma as never,
    {
      build: jest.fn().mockResolvedValue({
        etag: 'etag-1',
        categories: [{ id: 'cat', name: 'Cat', items: [PRODUTO] }],
      }),
    } as never,
    { emitToBranch: jest.fn() } as never,
    config,
    quotes,
    { aceitarAutomaticamente: jest.fn().mockResolvedValue(undefined) } as never,
    {
      ticketCreated: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      orderRefusedByCap: jest.fn(),
      deliveryQuoteQuotaExhausted: jest.fn(),
    } as never,
    { createTicketPixCharge: jest.fn() } as never,
    coupons,
  );

  return { service, quotes, banco, criados };
}

const DEZ_PORCENTO: CupomFalso = {
  id: 'cupom-10',
  code: 'BEMVINDO10',
  type: CouponType.PERCENT,
  percentOff: 10,
};

describe('cotacao da mesa preserva o subtotal sem aplicar cupons', () => {
  it('mantem o valor e a assinatura sem consultar desconto, mesmo com codigo valido', async () => {
    const { quotes, coupons, banco } = cotador([DEZ_PORCENTO]);
    const resolver = jest.spyOn(coupons, 'resolveForQuote');
    const quoted = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 10_000,
      allowCoupons: false,
    });
    expect(quoted.totals).toEqual({
      subtotalCents: 10_000,
      feeCents: 0,
      discountCents: 0,
      totalCents: 10_000,
    });
    expect(quoted.coupon?.applied).toBe(false);
    expect(quotes.verifyQuoteToken(quoted.quoteToken, STORE)).toMatchObject({
      subtotalCents: 10_000,
      discountCents: 0,
      feeCents: 0,
      couponId: null,
    });
    expect(resolver).not.toHaveBeenCalled();
    expect(banco.coupon.findFirst).not.toHaveBeenCalled();
    expect(banco.coupon.findMany).not.toHaveBeenCalled();

    // Contraprova: a retirada continua aplicando o mesmo cupom normalmente.
    const pickup = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 10_000,
    });
    expect(pickup.totals.totalCents).toBe(9_000);
    expect(pickup.totals.discountCents).toBe(1_000);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(banco.escritas).toEqual([]);
  });

  it('tambem impede a busca de promocao automatica sem codigo', async () => {
    const { quotes, coupons } = cotador([DEZ_PORCENTO]);
    const resolver = jest.spyOn(coupons, 'resolveForQuote');
    const quoted = await quotes.quotePickup(STORE, {
      subtotalCents: 10_000,
      allowCoupons: false,
    });
    expect(quoted.coupon).toBeNull();
    expect(quoted.totals.totalCents).toBe(10_000);
    expect(resolver).not.toHaveBeenCalled();
  });
});

describe('sem oraculo de enumeracao', () => {
  it('codigo inexistente e codigo vencido devolvem a MESMA resposta', async () => {
    const { quotes } = cotador([
      {
        id: 'cupom-morto',
        code: 'NATAL2025',
        type: CouponType.PERCENT,
        percentOff: 20,
        endsAt: new Date('2025-12-26T00:00:00.000Z'),
      },
    ]);

    const inexistente = await quotes.quotePickup(STORE, {
      couponCode: 'XKCD1',
      subtotalCents: 10_000,
    });
    const vencido = await quotes.quotePickup(STORE, {
      couponCode: 'NATAL2025',
      subtotalCents: 10_000,
    });

    // Byte a byte. Basta uma frase diferente — "cupom expirado" contra "cupom
    // nao encontrado" — para o robo saber quais codigos EXISTEM, e existir e a
    // metade cara de descobrir uma promocao.
    expect(vencido.coupon).toEqual(inexistente.coupon);
    expect(inexistente.coupon).toEqual({
      applied: false,
      code: null,
      discountCents: 0,
      rule: null,
    });
  });

  it('cupom esgotado responde igual a cupom que nao existe', async () => {
    const { quotes } = cotador([
      {
        ...DEZ_PORCENTO,
        maxRedemptions: 5,
        redeemedCount: 5,
      },
    ]);

    const esgotado = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 10_000,
    });
    expect(esgotado.coupon).toEqual({
      applied: false,
      code: null,
      discountCents: 0,
      rule: null,
    });
  });

  it('quem nao digitou codigo nao recebe recusa de cupom nenhum', async () => {
    const { quotes } = cotador([DEZ_PORCENTO]);
    const semCodigo = await quotes.quotePickup(STORE, {
      subtotalCents: 10_000,
    });
    // Um `applied: false` aqui faria a tela acusar cupom invalido para quem
    // nunca digitou um.
    expect(semCodigo.coupon).toBeNull();
  });
});

describe('cotar nao debita', () => {
  it('50 cotacoes do mesmo cupom nao movem o contador', async () => {
    const { quotes, banco } = cotador([{ ...DEZ_PORCENTO, maxRedemptions: 3 }]);

    for (let i = 0; i < 50; i += 1) {
      const cotacao = await quotes.quotePickup(STORE, {
        couponCode: 'BEMVINDO10',
        subtotalCents: 10_000,
      });
      expect(cotacao.coupon?.applied).toBe(true);
      expect(cotacao.totals.discountCents).toBe(1_000);
    }

    // O QUE ESTE `toBe(0)` IMPEDE: debitar na cotacao deixaria este cupom de 3
    // usos morto na terceira das cinquenta chamadas — sem venda nenhuma, e com
    // o dono lendo "promocao esgotada" num dia em que nao vendeu um prato.
    expect(banco.linhas[0].redeemedCount).toBe(0);
    expect(banco.escritas).toHaveLength(0);
    expect(banco.coupon.updateMany).not.toHaveBeenCalled();
  });
});

describe('o desconto viaja assinado', () => {
  it('token adulterado (desconto trocado no payload) e recusado com 422', async () => {
    const { service, quotes } = servicoDePedido([DEZ_PORCENTO]);

    const cotacao = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 10_000,
    });

    // O ATAQUE: o cliente abre o token (ele e base64, nao e segredo), troca o
    // desconto de R$ 10 para R$ 90 e reenvia. A assinatura e HMAC sobre o corpo
    // inteiro, entao o corpo novo nao casa com a assinatura antiga.
    const [corpo, assinatura] = cotacao.quoteToken.split('.');
    const adulterado = JSON.parse(
      Buffer.from(corpo, 'base64url').toString('utf8'),
    ) as Record<string, unknown>;
    expect(adulterado.discountCents).toBe(1_000);
    adulterado.discountCents = 9_000;
    const tokenForjado = `${Buffer.from(
      JSON.stringify(adulterado),
      'utf8',
    ).toString('base64url')}.${assinatura}`;

    await expect(
      service.create(
        STORE,
        pedido({ fulfillment: 'PICKUP', quoteToken: tokenForjado }),
        '203.0.113.7',
      ),
    ).rejects.toMatchObject({ status: 422 });
  });

  it('o corpo do pedido nao carrega desconto: sem token, sem cupom', async () => {
    const { service, criados } = servicoDePedido([DEZ_PORCENTO]);

    // Nenhum campo de cupom no DTO. Nao ha onde escrever o desconto.
    await service.create(
      STORE,
      pedido({ fulfillment: 'PICKUP' }),
      '203.0.113.7',
    );

    expect(criados[0]).toMatchObject({
      subtotalCents: 10_000,
      discountCents: 0,
      couponId: null,
      totalCents: 10_000,
    });
  });
});

describe('o valor gravado sai do subtotal DE VERDADE', () => {
  it('a tela mentindo o subtotal nao aumenta o desconto do ticket', async () => {
    const { service, quotes, criados } = servicoDePedido([DEZ_PORCENTO]);

    // O ATAQUE: a tela informa uma sacola de R$ 1.000 para ganhar R$ 100 de
    // desconto num pedido de R$ 100. A cotacao devolve a previsao inflada (ela
    // nao grava nada), e o ENVIO recalcula contra o cardapio.
    const cotacao = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 100_000,
    });
    expect(cotacao.totals.discountCents).toBe(10_000);

    await service.create(
      STORE,
      pedido({ fulfillment: 'PICKUP', quoteToken: cotacao.quoteToken }),
      '203.0.113.7',
    );

    // 2 x R$ 50 = R$ 100 de comida. 10% = R$ 10, e nao os R$ 100 que o token
    // carregava.
    expect(criados[0]).toMatchObject({
      subtotalCents: 10_000,
      discountCents: 1_000,
      couponId: 'cupom-10',
      totalCents: 9_000,
    });
  });

  it('o desconto sai do total, e a taxa de entrega continua sendo cobrada', async () => {
    const { service, quotes, criados } = servicoDePedido([
      { ...DEZ_PORCENTO, percentOff: 100 },
    ]);

    const cotacao = await quotes.quote(STORE, {
      address: {
        street: 'Rua da Prova',
        district: 'Centro',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310100',
      },
      number: '100',
      complement: null,
      reference: null,
      coordinate: {
        latitude: -23.56,
        longitude: -46.64,
        source: 'GEOCODE',
        meters: 15,
      } as never,
      inputsFingerprint: 'fingerprint-cupom',
      couponCode: 'BEMVINDO10',
      subtotalCents: 10_000,
    });

    await service.create(
      STORE,
      pedido({ fulfillment: 'DELIVERY', quoteToken: cotacao.quoteToken }),
      '203.0.113.7',
    );

    // Cupom de 100% na comida. Sem a ordem certa (somar a taxa, depois
    // descontar) o total seria zero e a loja pagaria o entregador.
    expect(criados[0]).toMatchObject({
      subtotalCents: 10_000,
      deliveryFeeCents: 800,
      discountCents: 10_000,
      totalCents: 800,
    });
  });
});

describe('frete gratis acima de X', () => {
  it('e aplicado sem ninguem digitar codigo', async () => {
    const { quotes } = cotador([
      {
        id: 'cupom-frete',
        code: 'FRETEGRATIS80',
        type: CouponType.FREE_SHIPPING,
        minSubtotalCents: 8_000,
        appliesToPickup: false,
      },
    ]);

    const cotacao = await quotes.quote(STORE, {
      address: null,
      number: '100',
      complement: null,
      reference: null,
      coordinate: {
        latitude: -23.56,
        longitude: -46.64,
        source: 'GEOCODE',
        meters: 15,
      } as never,
      inputsFingerprint: 'fingerprint-frete',
      subtotalCents: 8_000,
    });

    expect(cotacao.delivery.feeCents).toBe(800);
    expect(cotacao.coupon).toMatchObject({ applied: true, discountCents: 800 });
    expect(cotacao.totals).toEqual({
      subtotalCents: 8_000,
      feeCents: 800,
      discountCents: 800,
      totalCents: 8_000,
    });
  });

  it('abaixo do piso, a taxa continua na conta', async () => {
    const { quotes } = cotador([
      {
        id: 'cupom-frete',
        code: 'FRETEGRATIS80',
        type: CouponType.FREE_SHIPPING,
        minSubtotalCents: 8_000,
      },
    ]);

    const cotacao = await quotes.quote(STORE, {
      address: null,
      number: '100',
      complement: null,
      reference: null,
      coordinate: {
        latitude: -23.56,
        longitude: -46.64,
        source: 'GEOCODE',
        meters: 15,
      } as never,
      inputsFingerprint: 'fingerprint-frete',
      subtotalCents: 7_999,
    });

    // Sem codigo digitado, uma promocao automatica que nao alcanca nao vira
    // recusa na tela: ela simplesmente nao existe para este pedido.
    expect(cotacao.coupon).toBeNull();
    expect(cotacao.totals.totalCents).toBe(8_799);
  });
});

describe('a tela que nao sabe mostrar desconto nao recebe desconto', () => {
  it('cotacao sem `subtotalCents` nao consulta cupom nenhum', async () => {
    const { quotes, banco } = cotador([DEZ_PORCENTO]);

    const cotacao = await quotes.quote(STORE, {
      address: null,
      number: '100',
      complement: null,
      reference: null,
      coordinate: {
        latitude: -23.56,
        longitude: -46.64,
        source: 'GEOCODE',
        meters: 15,
      } as never,
      inputsFingerprint: 'fingerprint-antigo',
    });

    // Uma aba aberta desde antes desta frente. Aplicar promocao para ela faria
    // o servidor gravar um total menor do que o que a pessoa esta lendo na
    // propria tela, sem uma linha explicando de onde veio a diferenca.
    expect(cotacao.coupon).toBeNull();
    expect(banco.coupon.findFirst).not.toHaveBeenCalled();
    expect(banco.coupon.findMany).not.toHaveBeenCalled();
  });

  it('retirada sem subtotal tambem nao consulta promocao automatica', async () => {
    const { quotes, banco } = cotador([DEZ_PORCENTO]);

    const cotacao = await quotes.quotePickup(STORE, {});

    expect(cotacao.coupon).toBeNull();
    expect(cotacao.totals.discountCents).toBe(0);
    expect(banco.coupon.findFirst).not.toHaveBeenCalled();
    expect(banco.coupon.findMany).not.toHaveBeenCalled();
  });

  it('capacidade desligada nao reaproveita token antigo com cupom', async () => {
    const { quotes } = cotador([
      {
        id: 'cupom-frete',
        code: 'FRETEGRATIS80',
        type: CouponType.FREE_SHIPPING,
        minSubtotalCents: 8_000,
      },
    ]);
    const inputsFingerprint = 'fingerprint-reuse-off';
    const cotacao = await quotes.quote(STORE, {
      address: null,
      number: '100',
      complement: null,
      reference: null,
      coordinate: {
        latitude: -23.56,
        longitude: -46.64,
        source: 'GEOCODE',
        meters: 15,
      } as never,
      inputsFingerprint,
      subtotalCents: 8_000,
    });
    expect(cotacao.coupon?.applied).toBe(true);

    expect(
      quotes.reuse(
        STORE,
        cotacao.quoteToken,
        inputsFingerprint,
        { complement: null, reference: null },
        false,
      ),
    ).toBeNull();
  });
});

describe('revogacao do mapa entre cotacao e pedido', () => {
  it('recusa token antigo de PIN antes de persistir coordenadas', async () => {
    const { service, quotes, criados } = servicoDePedido([]);
    const cotacao = await quotes.quote(STORE, {
      address: {
        street: 'Rua da Prova',
        district: 'Centro',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310100',
      },
      number: '100',
      complement: null,
      reference: null,
      coordinate: {
        latitude: -23.56,
        longitude: -46.64,
        source: 'PIN_CONFIRMED',
        meters: 15,
      } as never,
      inputsFingerprint: 'fingerprint-pin-revogado',
    });

    await expect(
      service.create(
        STORE,
        pedido({ fulfillment: 'DELIVERY', quoteToken: cotacao.quoteToken }),
        '203.0.113.7',
      ),
    ).rejects.toThrow('mapa de endereço não está disponível');
    expect(criados).toHaveLength(0);
  });

  it('aceita endereco textual sem persistir coordenadas quando o mapa esta off', async () => {
    const { service, quotes, criados } = servicoDePedido([]);
    const cotacao = await quotes.quote(STORE, {
      address: {
        street: 'Rua da Prova',
        district: 'Centro',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310100',
      },
      number: '100',
      complement: null,
      reference: null,
      coordinate: {
        latitude: -23.56,
        longitude: -46.64,
        source: 'GEOCODE',
        meters: 15,
      } as never,
      inputsFingerprint: 'fingerprint-geocode-sem-mapa',
    });

    await service.create(
      STORE,
      pedido({ fulfillment: 'DELIVERY', quoteToken: cotacao.quoteToken }),
      '203.0.113.7',
    );

    expect(criados).toHaveLength(1);
    expect(criados[0]).toMatchObject({
      latitude: null,
      longitude: null,
      precisionSource: null,
      precisionMeters: null,
    });
  });
});
