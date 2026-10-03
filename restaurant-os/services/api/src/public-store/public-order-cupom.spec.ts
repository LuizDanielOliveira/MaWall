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
  const {
    quotes,
    coupons,
    banco,
    config,
    prisma: prismaDoCupom,
  } = cotador(cupons);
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

  // `prismaDoCupom` e o banco que o `CouponsService` (cotacao E envio) le:
  // quem testa conta e "so no 1o pedido" pendura nele as tabelas de conta e
  // ticket que esta suite original nao precisava.
  return { service, quotes, banco, criados, prismaDoCupom };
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
    // `quoteCoupon` e a porta que a cotacao chama desde 02/10 (o cupom com o
    // motivo da conta); `resolveForQuote` virou o atalho que devolve so o cupom.
    const resolver = jest.spyOn(coupons, 'quoteCoupon');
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
    const resolver = jest.spyOn(coupons, 'quoteCoupon');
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

/*
 * O MOTIVO DA CONTA NO CORPO DA COTACAO (02/10/2026).
 *
 * O defeito de producao (loja `design`, 01/10): a conta do dono, que ja tinha
 * pedido, recebia `BEMVINDO10 aplicado · Desconto de R$ 12,60` na sacola e o
 * 422 so no envio. Agora a cotacao COM conta confere "so no 1o pedido" pelo
 * telefone da conta e devolve `reason` — e a cotacao SEM conta continua
 * byte-identica, sem a chave.
 */
describe('cotacao com conta explica a recusa de um cupom publico', () => {
  const PRIMEIRO_PEDIDO = {
    ...DEZ_PORCENTO,
    firstOrderOnly: true,
    isPublic: true,
  };

  function cotadorComConta(ticketsDaConta: number) {
    const montado = cotador([PRIMEIRO_PEDIDO]);
    Object.assign(montado.prisma, {
      storeCustomerAccount: {
        findFirst: jest.fn().mockResolvedValue({ phoneE164: '+5511988887777' }),
      },
      publicOrderTicket: {
        count: jest.fn().mockResolvedValue(ticketsDaConta),
      },
    });
    return montado;
  }

  it('conta que ja pediu: applied false com FIRST_ORDER_ONLY, desconto zero e token sem cupom', async () => {
    const { quotes } = cotadorComConta(1);
    const cotacao = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 4_200,
      accountId: 'conta-dono',
    });
    expect(cotacao.coupon).toStrictEqual({
      applied: false,
      code: null,
      discountCents: 0,
      rule: null,
      reason: 'FIRST_ORDER_ONLY',
    });
    expect(cotacao.totals).toEqual({
      subtotalCents: 4_200,
      feeCents: 0,
      discountCents: 0,
      totalCents: 4_200,
    });
    expect(quotes.verifyQuoteToken(cotacao.quoteToken, STORE)).toMatchObject({
      couponId: null,
      discountCents: 0,
    });
  });

  it('visitante com o MESMO cupom: igual a antes — aplicado, sem `reason`', async () => {
    const { quotes } = cotadorComConta(1);
    const cotacao = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 4_200,
    });
    expect(cotacao.coupon).toMatchObject({ applied: true, discountCents: 420 });
    expect(cotacao.coupon).not.toHaveProperty('reason');
  });

  it('visitante com codigo que nao vale: a recusa uniforme continua SEM a chave `reason`', async () => {
    const { quotes } = cotadorComConta(1);
    const cotacao = await quotes.quotePickup(STORE, {
      couponCode: 'NAOEXISTE',
      subtotalCents: 4_200,
    });
    expect(cotacao.coupon).toStrictEqual({
      applied: false,
      code: null,
      discountCents: 0,
      rule: null,
    });
  });
});

/*
 * =====================================================================
 * O CUPOM DE QUEM AINDA NAO TINHA CONTA (02/10/2026) — o fluxo do dono,
 * passo a passo, contra cotador, cupom e servico de pedido REAIS.
 * =====================================================================
 *
 * PRODUCAO, loja `design` (exige conta antes de pagar), 01/10, iPhone novo:
 * 18:23 quatro cotacoes anonimas com `BEMVINDO10` aplicado; 18:24:14 cadastro
 * por senha; 18:24:15 duas cotacoes COM a sessao e SEM o codigo; 18:24:35
 * `POST /orders` 202 — ticket SEM cupom, preco cheio; 18:25:33 o cliente
 * reaplica e leva `NOT_FIRST_ORDER` (agora era mesmo o 2o pedido). O mesmo
 * desenho num Android as 23:25.
 *
 * A causa mora na loja (o login zerava a cotacao e a recotacao saia sem o
 * codigo). O que ESTE bloco prende e a defesa do lado que cobra: a tela
 * declara o cupom que mostrou (`confirmedCouponCode`), e o token que nao o
 * carrega e recusado com `QUOTE_STALE` antes de qualquer escrita — o cliente
 * nunca mais paga um total diferente do que confirmou.
 */
describe('o cupom confirmado na tela precisa estar no token (QUOTE_STALE)', () => {
  const BEMVINDO = {
    id: 'cupom-bemvindo',
    code: 'BEMVINDO10',
    type: CouponType.PERCENT,
    percentOff: 30,
    firstOrderOnly: true,
    isPublic: true,
  } as CupomFalso;
  const CONTA_NOVA = 'conta-nova-7033';

  /** O cupom real com as tabelas de conta e ticket de um cliente NOVO. */
  function lojaQueExigeConta(cupons: CupomFalso[] = [BEMVINDO]) {
    const montado = servicoDePedido(cupons);
    Object.assign(montado.prismaDoCupom, {
      storeCustomerAccount: {
        // A conta recem-criada por SENHA (o caminho do dono em 01/10).
        findFirst: jest.fn().mockResolvedValue({
          phoneE164: '+5511988887777',
          passwordChangedAt: new Date('2026-10-01T18:24:14.000Z'),
        }),
      },
      // Cliente novo de verdade: nenhum ticket na conta nem no telefone.
      publicOrderTicket: { count: jest.fn().mockResolvedValue(0) },
    });
    return montado;
  }

  async function recusa(promise: Promise<unknown>) {
    try {
      await promise;
    } catch (error) {
      return {
        status: (error as { getStatus(): number }).getStatus(),
        body: (error as { getResponse(): unknown }).getResponse(),
      };
    }
    throw new Error('esperava recusa');
  }

  it('o fluxo de 01/10: cupom na sacola anonima, cadastro, recotacao SEM o codigo — o envio recusa com QUOTE_STALE e nada e gravado', async () => {
    const { service, quotes, criados } = lojaQueExigeConta();

    // 1. Aparelho novo, sem conta: o cupom aplica na sacola.
    const anonima = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 10_000,
    });
    expect(anonima.coupon).toMatchObject({
      applied: true,
      code: 'BEMVINDO10',
      discountCents: 3_000,
    });

    // 2. A loja exige conta; o cadastro troca a sessao e a cotacao refeita
    //    sai SEM o codigo (a corrida do login).
    const semCodigo = await quotes.quotePickup(STORE, {
      subtotalCents: 10_000,
      accountId: CONTA_NOVA,
    });
    expect(semCodigo.coupon).toBeNull();

    // 3. A tela ainda mostra "BEMVINDO10 aplicado" e envia o token errado.
    const refused = await recusa(
      service.create(
        STORE,
        pedido({
          quoteToken: semCodigo.quoteToken,
          confirmedCouponCode: 'BEMVINDO10',
        }),
        '203.0.113.7',
        CONTA_NOVA,
      ),
    );
    expect(refused.status).toBe(422);
    const corpo = refused.body as Record<string, unknown>;
    // Exatamente estas tres chaves: nada sobre o cupom alem do motivo.
    expect(Object.keys(corpo).sort()).toEqual([
      'code',
      'couponReason',
      'message',
    ]);
    expect(corpo).toMatchObject({
      code: 'PUBLIC_COUPON_UNAVAILABLE',
      couponReason: 'QUOTE_STALE',
    });
    expect(String(corpo.message)).toContain('nada foi cobrado');
    // Antes de qualquer escrita: nenhum ticket, nenhuma cobranca.
    expect(criados).toHaveLength(0);
  });

  it('o mesmo envio de um bundle ANTERIOR (sem o campo) segue como antes — e por isso a loja precisa mandar o campo', async () => {
    const { service, quotes, criados } = lojaQueExigeConta();
    const semCodigo = await quotes.quotePickup(STORE, {
      subtotalCents: 10_000,
      accountId: CONTA_NOVA,
    });
    await service.create(
      STORE,
      pedido({ quoteToken: semCodigo.quoteToken }),
      '203.0.113.7',
      CONTA_NOVA,
    );
    // O defeito de 01/10, preservado para cliente antigo: compatibilidade
    // nao pode virar recusa de todo pedido sem cupom.
    expect(criados[0]).toMatchObject({ couponId: null, totalCents: 10_000 });
  });

  it('a recotacao COM o codigo depois do cadastro: o ticket nasce com o cupom e o desconto que a tela mostrou', async () => {
    const { service, quotes, criados } = lojaQueExigeConta();
    const comCodigo = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 10_000,
      accountId: CONTA_NOVA,
    });
    // Conta nova, primeiro pedido: aplica — sem motivo, sem recusa a mais.
    expect(comCodigo.coupon).toMatchObject({
      applied: true,
      code: 'BEMVINDO10',
      discountCents: 3_000,
    });
    expect(comCodigo.coupon).not.toHaveProperty('reason');

    await service.create(
      STORE,
      pedido({
        quoteToken: comCodigo.quoteToken,
        confirmedCouponCode: 'BEMVINDO10',
      }),
      '203.0.113.7',
      CONTA_NOVA,
    );
    expect(criados[0]).toMatchObject({
      couponId: 'cupom-bemvindo',
      subtotalCents: 10_000,
      discountCents: 3_000,
      totalCents: 7_000,
      storeCustomerAccountId: CONTA_NOVA,
    });
  });

  it('o codigo confirmado e comparado normalizado (caixa e espaco nao contam)', async () => {
    const { service, quotes, criados } = lojaQueExigeConta();
    const comCodigo = await quotes.quotePickup(STORE, {
      couponCode: 'bemvindo10',
      subtotalCents: 10_000,
    });
    await service.create(
      STORE,
      pedido({
        quoteToken: comCodigo.quoteToken,
        confirmedCouponCode: ' Bemvindo 10 ',
      }),
      '203.0.113.7',
    );
    expect(criados[0]).toMatchObject({ couponId: 'cupom-bemvindo' });
  });

  it('token com OUTRO cupom do que o confirmado: QUOTE_STALE (a tela mostrava um, o token cobraria outro)', async () => {
    const OUTRO = {
      id: 'cupom-outro',
      code: 'OUTRO5',
      type: CouponType.PERCENT,
      percentOff: 5,
    } as CupomFalso;
    const { service, quotes, criados } = lojaQueExigeConta([BEMVINDO, OUTRO]);
    const comOutro = await quotes.quotePickup(STORE, {
      couponCode: 'OUTRO5',
      subtotalCents: 10_000,
    });
    expect(comOutro.coupon).toMatchObject({ applied: true, code: 'OUTRO5' });

    const refused = await recusa(
      service.create(
        STORE,
        pedido({
          quoteToken: comOutro.quoteToken,
          confirmedCouponCode: 'BEMVINDO10',
        }),
        '203.0.113.7',
      ),
    );
    expect(refused).toMatchObject({
      status: 422,
      body: { couponReason: 'QUOTE_STALE' },
    });
    expect(criados).toHaveLength(0);
  });

  it('retirada SEM token nenhum mas com cupom confirmado: QUOTE_STALE (a tela prometeu um desconto que nao viajou)', async () => {
    const { service, criados } = lojaQueExigeConta();
    const refused = await recusa(
      service.create(
        STORE,
        pedido({ confirmedCouponCode: 'BEMVINDO10' }),
        '203.0.113.7',
      ),
    );
    expect(refused).toMatchObject({
      status: 422,
      body: { couponReason: 'QUOTE_STALE' },
    });
    expect(criados).toHaveLength(0);
  });

  it('entrega: token de endereco sem o cupom confirmado tambem e QUOTE_STALE', async () => {
    const { service, quotes, criados } = lojaQueExigeConta();
    const entrega = await quotes.quote(STORE, {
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
      inputsFingerprint: 'fingerprint-confirmado',
      subtotalCents: 10_000,
    });
    expect(entrega.coupon).toBeNull();
    const refused = await recusa(
      service.create(
        STORE,
        pedido({
          fulfillment: 'DELIVERY',
          quoteToken: entrega.quoteToken,
          confirmedCouponCode: 'BEMVINDO10',
        }),
        '203.0.113.7',
      ),
    );
    expect(refused).toMatchObject({
      status: 422,
      body: { couponReason: 'QUOTE_STALE' },
    });
    expect(criados).toHaveLength(0);
  });

  it('campo vazio ou so espaco: a tela nao declarou cupom — caminho de antes', async () => {
    const { service, criados } = lojaQueExigeConta();
    await service.create(
      STORE,
      pedido({ confirmedCouponCode: '   ' }),
      '203.0.113.7',
    );
    expect(criados[0]).toMatchObject({ couponId: null, totalCents: 10_000 });
  });

  it('o cupom confirmado ENTRA na identidade do pedido (preco e identidade)', () => {
    const base = pedido({ clientRequestId: 'fixo', quoteToken: 'token-1' });
    const comCupom = { ...base, confirmedCouponCode: 'BEMVINDO10' };
    expect(
      PublicOrderService.canonicalIdempotencyRequest(comCupom),
    ).toHaveProperty('confirmedCouponCode', 'BEMVINDO10');
    expect(PublicOrderService.requestFingerprint(comCupom)).not.toBe(
      PublicOrderService.requestFingerprint(base),
    );
    // A retentativa legitima (mesmo corpo) continua sendo o mesmo pedido.
    expect(PublicOrderService.requestFingerprint({ ...comCupom })).toBe(
      PublicOrderService.requestFingerprint(comCupom),
    );
  });
});

/*
 * =====================================================================
 * O VISITANTE SEM CONTA E O IP DA NOSSA PROPRIA BORDA (02/10/2026)
 * =====================================================================
 *
 * O pedido do dono, depois da correcao do login: "o problema do cupom estava
 * em aparelhos que nao tinham conta ... que nao tinham feito ainda seu
 * primeiro pedido". Sem conta, "so no 1o pedido" confere o telefone E o IP
 * das ultimas 24 h. Em producao a API via o proxy da Railway no lugar do
 * cliente (X11): aparelhos de redes diferentes com o MESMO `sourceIpHash`.
 * Um cliente que levou o boas-vindas recusava o primeiro pedido de quem
 * viesse depois pelo mesmo no do proxy — o desenho exato da queixa.
 *
 * O que fica preso aqui, contra cotador, cupom e servico de pedido REAIS:
 *   - IP publico que JA levou um cupom de 1o pedido continua recusado (o laco
 *     "mesmo aparelho, outro telefone" segue fechado);
 *   - endereco que nao e de cliente nenhum (loopback, privado, CGNAT,
 *     link-local, IPv6 local) nao entra na regra: o pedido do visitante novo
 *     nasce com o cupom e o desconto que a tela mostrou.
 */
describe('visitante sem conta: o IP so conta como pessoa quando e o IP de alguem', () => {
  const BOAS_VINDAS = {
    id: 'cupom-boas-vindas',
    code: 'BEMVINDO10',
    type: CouponType.PERCENT,
    percentOff: 30,
    firstOrderOnly: true,
    isPublic: true,
  } as CupomFalso;

  /**
   * A loja SEM exigencia de conta: telefone nunca visto, e o banco diz que
   * QUALQUER `sourceIpHash` consultado ja levou um boas-vindas hoje — o pior
   * caso do proxy compartilhado. Se o IP entrar na regra, o pedido e recusado.
   */
  function lojaAberta() {
    const montado = servicoDePedido([BOAS_VINDAS]);
    const contagens: Array<Record<string, unknown>> = [];
    const findMany = montado.banco.coupon.findMany;
    Object.assign(montado.prismaDoCupom, {
      coupon: {
        ...montado.banco.coupon,
        findMany: jest.fn((args: { where: Record<string, unknown> }) =>
          args.where.firstOrderOnly === true
            ? Promise.resolve([{ id: BOAS_VINDAS.id }])
            : findMany(args),
        ),
      },
      publicOrderTicket: {
        count: jest.fn(({ where }: { where: Record<string, unknown> }) => {
          contagens.push(where);
          return Promise.resolve('sourceIpHash' in where ? 1 : 0);
        }),
      },
    });
    return { ...montado, contagens };
  }

  async function cotarComCupom(quotes: DeliveryQuoteService) {
    const cotacao = await quotes.quotePickup(STORE, {
      couponCode: 'BEMVINDO10',
      subtotalCents: 10_000,
    });
    expect(cotacao.coupon).toMatchObject({
      applied: true,
      code: 'BEMVINDO10',
      discountCents: 3_000,
    });
    return cotacao.quoteToken;
  }

  it('IP publico que ja levou um boas-vindas hoje: continua recusado, sem ticket', async () => {
    const { service, quotes, criados, contagens } = lojaAberta();
    const quoteToken = await cotarComCupom(quotes);
    // Um IP publico de verdade: desde 02/10/2026 (achado M1 da revisao de
    // seguranca) as faixas de EXEMPLO, como 203.0.113.0/24, sao a classe
    // `documentation` — so aparecem forjadas — e nao identificam ninguem.
    await expect(
      service.create(
        STORE,
        pedido({ quoteToken, confirmedCouponCode: 'BEMVINDO10' }),
        '187.180.162.21',
      ),
    ).rejects.toMatchObject({
      response: { code: 'PUBLIC_COUPON_UNAVAILABLE' },
    });
    expect(criados).toHaveLength(0);
    expect(contagens.some((where) => 'sourceIpHash' in where)).toBe(true);
  });

  it.each([
    ['proxy da Railway (CGNAT)', '100.64.12.34'],
    ['rede privada', '10.1.2.3'],
    ['loopback', '127.0.0.1'],
    ['IPv4 mapeado em IPv6 de rede privada', '::ffff:172.16.5.4'],
    ['IPv6 local', '::1'],
    ['link-local', '169.254.10.20'],
    // Faixa de EXEMPLO (RFC 5737): nunca e cliente de verdade; so aparece
    // num X-Forwarded-For escrito a mao (a sonda de producao do M1).
    ['documentacao (so aparece forjada)', '203.0.113.7'],
  ])(
    'endereco de %s nao identifica cliente: o 1o pedido nasce COM o cupom',
    async (_label, ip) => {
      const { service, quotes, criados, contagens } = lojaAberta();
      const quoteToken = await cotarComCupom(quotes);
      await service.create(
        STORE,
        pedido({ quoteToken, confirmedCouponCode: 'BEMVINDO10' }),
        ip,
      );
      expect(criados).toHaveLength(1);
      expect(criados[0]).toMatchObject({
        couponId: BOAS_VINDAS.id,
        discountCents: 3_000,
        totalCents: 7_000,
      });
      // O telefone foi conferido; o IP de infraestrutura, nao.
      expect(contagens.some((where) => 'customerPhone' in where)).toBe(true);
      expect(contagens.some((where) => 'sourceIpHash' in where)).toBe(false);
      // O ticket continua com o hash de sempre (auditoria e teto do aceite).
      expect(criados[0].sourceIpHash).toMatch(/^[0-9a-f]{64}$/);
    },
  );

  /*
   * O IPv6 CONTA POR /64 (seg m10, onda R3). Na rede movel o aparelho gira o
   * endereco temporario dentro do mesmo /64: contado por /128, cada endereco
   * novo era "outra pessoa" e o boas-vindas saia de novo trocando o telefone.
   * Aqui o banco so diz "ja levou" para o hash que o PRIMEIRO pedido gravou.
   */
  it('IPv6 que gira o endereco dentro do MESMO /64: o 2o "1o pedido" e recusado; outro /64 nao', async () => {
    const montado = servicoDePedido([BOAS_VINDAS]);
    const findMany = montado.banco.coupon.findMany;
    const hashesQueJaLevaram = new Set<unknown>();
    Object.assign(montado.prismaDoCupom, {
      coupon: {
        ...montado.banco.coupon,
        findMany: jest.fn((args: { where: Record<string, unknown> }) =>
          args.where.firstOrderOnly === true
            ? Promise.resolve([{ id: BOAS_VINDAS.id }])
            : findMany(args),
        ),
      },
      publicOrderTicket: {
        count: jest.fn(({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve(
            'sourceIpHash' in where &&
              hashesQueJaLevaram.has(where.sourceIpHash)
              ? 1
              : 0,
          ),
        ),
      },
    });

    const primeiro = await cotarComCupom(montado.quotes);
    await montado.service.create(
      STORE,
      pedido({ quoteToken: primeiro, confirmedCouponCode: 'BEMVINDO10' }),
      '2804:1b3:a:b:1111:2222:3333:4444',
    );
    expect(montado.criados).toHaveLength(1);
    hashesQueJaLevaram.add(montado.criados[0].sourceIpHash);

    // Mesmo /64, outro endereco temporario, outro telefone: recusado.
    const segundo = await cotarComCupom(montado.quotes);
    await expect(
      montado.service.create(
        STORE,
        pedido({
          quoteToken: segundo,
          confirmedCouponCode: 'BEMVINDO10',
          customerPhone: '11977776666',
        }),
        '2804:01b3:000a:000b:aaaa:bbbb:cccc:dddd',
      ),
    ).rejects.toMatchObject({
      response: { code: 'PUBLIC_COUPON_UNAVAILABLE' },
    });
    expect(montado.criados).toHaveLength(1);

    // O /64 vizinho e outra linha: o 1o pedido dele nasce com o cupom.
    const vizinho = await cotarComCupom(montado.quotes);
    await montado.service.create(
      STORE,
      pedido({
        quoteToken: vizinho,
        confirmedCouponCode: 'BEMVINDO10',
        customerPhone: '11955554444',
      }),
      '2804:1b3:a:c::1',
    );
    expect(montado.criados).toHaveLength(2);
    expect(montado.criados[1]).toMatchObject({ couponId: BOAS_VINDAS.id });
    expect(montado.criados[1].sourceIpHash).not.toBe(
      montado.criados[0].sourceIpHash,
    );
  });
});
