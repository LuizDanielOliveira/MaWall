import 'reflect-metadata';
import { PublicOrderPaymentIntent } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicOrderService } from './public-order.service';

/**
 * O ACEITE DO AVISO DE PRIVACIDADE CHEGA AO BANCO — 02/09/2026 (LGPD-05).
 *
 * O ESTADO ATE ONTEM, medido e nao suposto. `Customer.privacyConsentAt` existe
 * no schema desde o inicio, e LIDO pelo documento de acesso do titular
 * (`data-subject.service.ts`) e tem exatamente dois escritores no repositorio
 * inteiro: duas linhas do `prisma/seed.ts`. Nenhum servico de aplicacao o
 * preenche. E o `PublicOrderTicket` — que e onde a pessoa de fato entrega nome,
 * telefone e endereco para um restaurante que ela nunca viu — nao tinha coluna
 * nenhuma de consentimento. O relatorio de acesso respondia
 * "consentimentoEm: null" para todo mundo, e a resposta era verdadeira.
 *
 * O QUE ESTES CASOS FIXAM, e a ordem importa:
 *
 *  1. a versao aceita atravessa a fronteira e e GRAVADA no ticket;
 *  2. o INSTANTE e do relogio do servidor, e nao do corpo — um carimbo de
 *     aceite escolhido pelo proprio interessado nao prova nada;
 *  3. pedido SEM aviso grava nulo nas duas colunas, e nao um default: um
 *     default fabricaria consentimento, que e o oposto do que a coluna existe
 *     para provar;
 *  4. o campo e OPCIONAL na fronteira — exigir transformaria "bundle antigo da
 *     loja" em "loja que nao recebe pedido", que e o pior desfecho possivel
 *     para uma frente de privacidade.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Cantina do Bairro',
  logoUrl: null,
  coverUrl: null,
  description: null,
  addressLabel: 'Rua das Flores, 120 - Centro',
  contactPhone: '(11) 4002-8922',
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
};

const PRODUTO = {
  id: 'produto-1',
  name: 'Burger',
  priceCents: 3_000,
  available: true,
  modifierGroups: [],
};

/** 2026-09-02 e quarta-feira; 21:30 UTC = 18:30 em Sao Paulo. */
const AGORA = new Date('2026-09-02T21:30:00.000Z');

function pedido(
  extra: Partial<CreatePublicOrderDto> = {},
): CreatePublicOrderDto {
  return {
    clientRequestId: `req-${Math.random().toString(36).slice(2)}`,
    customerName: 'Joana Ribeiro',
    customerPhone: '11988887777',
    items: [{ productId: PRODUTO.id, quantity: 1 }],
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 30_000,
    ...extra,
  };
}

function servico() {
  const criados: Array<Record<string, unknown>> = [];

  const prisma: Record<string, unknown> = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({ timezone: STORE.timezone }),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderMaxItems: 30,
        publicOrderMinTotalCents: 0,
        publicOrderMaxTotalCents: 1_000_000,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: false,
        publicOrderHourlyCap: 0,
        publicOrderMaxChangeCents: 10_000,
        publicOrderChangeHourlyCapCents: 0,
        publicOrderHourlyValueCapCents: 0,
        publicOrderOnlinePixMode: 'DISABLED',
        publicOrderPrepayAboveCents: 0,
        publicOrderPaymentFirst: false,
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsCardOnDelivery: true,
        publicOrderAcceptsPixOnDelivery: true,
        timezone: 'America/Sao_Paulo',
        publicStorePausedUntil: null,
      }),
    },
    branchOpeningHours: { findMany: jest.fn().mockResolvedValue([]) },
    branchOpeningException: { findMany: jest.fn().mockResolvedValue([]) },
    shift: { count: jest.fn().mockResolvedValue(1) },
    publicOrderTicket: {
      count: jest.fn().mockResolvedValue(0),
      aggregate: jest.fn().mockResolvedValue({ _sum: { totalCents: 0 } }),
      create: jest
        .fn()
        .mockImplementation((args: { data: Record<string, unknown> }) => {
          criados.push(args.data);
          return {
            ...args.data,
            id: `ticket-${criados.length}`,
            status: 'PENDING_REVIEW',
          };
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
    {
      get: jest.fn((key: string) => {
        if (key === 'NODE_ENV') return 'test';
        if (key === 'PUBLIC_STORE_ENABLED') return 'true';
        if (key === 'PUBLIC_STOREFRONT') return 'true';
        if (key === 'PUBLIC_PICKUP') return 'true';
        if (key === 'DELIVERY_ENABLED') return 'true';
        if (key === 'PUBLIC_DELIVERY') return 'true';
        if (key === 'PUBLIC_PIX_ONLINE') return 'false';
        return 'segredo-de-teste';
      }),
    } as never,
    { verifyQuoteToken: jest.fn() } as never,
    { aceitarAutomaticamente: jest.fn().mockResolvedValue(undefined) } as never,
    {
      ticketCreated: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      orderRefusedByCap: jest.fn(),
      deliveryQuoteQuotaExhausted: jest.fn(),
    } as never,
    {
      reserveTicketPixCharge: jest.fn(),
      issueTicketPixChargeQr: jest.fn(),
    } as never,
    { resolveForOrder: jest.fn() } as never,
  );

  return { service, criados };
}

describe('o aceite do aviso de privacidade fica gravado no ticket', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(AGORA);
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('grava a VERSAO aceita e carimba a hora do SERVIDOR', async () => {
    const { service, criados } = servico();

    await service.create(
      STORE,
      pedido({ privacyNoticeVersion: '2026-09-02' }),
      '203.0.113.9',
    );

    expect(criados).toHaveLength(1);
    expect(criados[0].privacyNoticeVersion).toBe('2026-09-02');
    // O carimbo e o MESMO relogio que decidiu `expiresAt` e
    // `releasedToStoreAt`: dois instantes para o mesmo pedido seriam um ticket
    // com um milissegundo de historia inventada.
    expect(criados[0].privacyConsentAt).toEqual(AGORA);
    expect(criados[0].releasedToStoreAt).toEqual(AGORA);
  });

  it('pedido sem aviso grava NULO, e nao um consentimento inventado', async () => {
    const { service, criados } = servico();

    await service.create(STORE, pedido(), '203.0.113.9');

    expect(criados).toHaveLength(1);
    // Nulo aqui le-se "esta pessoa nao aceitou aviso nenhum" — e e exatamente
    // isso que o relatorio do titular precisa poder dizer.
    expect(criados[0].privacyNoticeVersion).toBeNull();
    expect(criados[0].privacyConsentAt).toBeNull();
  });

  it('bundle antigo da loja continua vendendo: o campo e opcional', async () => {
    const { service } = servico();

    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).resolves.toBeDefined();
  });

  it('a versao aceita entra na impressao digital do comando', () => {
    // A mesma sacola aceita sob DOIS avisos diferentes e dois comandos
    // diferentes: se a impressao digital ignorasse o campo, um cliente poderia
    // reapresentar a mesma chave com outro aviso e o ticket guardaria a versao
    // errada — um registro de aceite que aponta para o texto errado e pior que
    // nenhum.
    const base = pedido({ privacyNoticeVersion: '2026-09-02' });
    const outra = { ...base, privacyNoticeVersion: '2026-10-01' };

    expect(PublicOrderService.requestFingerprint(base)).not.toBe(
      PublicOrderService.requestFingerprint(outra),
    );
  });
});

describe('a fronteira publica so aceita uma VERSAO, e nao texto livre', () => {
  const corpoValido = {
    clientRequestId: '9f1c2f5a-1a4b-4d5c-9d0e-2b3c4d5e6f70',
    customerName: 'Joana Ribeiro',
    customerPhone: '11988887777',
    items: [{ productId: 'produto-1', quantity: 1 }],
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 30_000,
  };

  it('aceita a data no formato do aviso', async () => {
    const dto = plainToInstance(CreatePublicOrderDto, {
      ...corpoValido,
      privacyNoticeVersion: '2026-09-02',
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('aceita o sufixo curto de revisao do mesmo dia', async () => {
    const dto = plainToInstance(CreatePublicOrderDto, {
      ...corpoValido,
      privacyNoticeVersion: '2026-09-02.b',
    });
    await expect(validate(dto)).resolves.toHaveLength(0);
  });

  it('recusa texto livre: a coluna e uma versao, nao um bloco de notas', async () => {
    // Sem isto, uma rota ANONIMA gravaria a string que quisesse numa coluna de
    // banco a cada pedido.
    for (const invalido of [
      'aceito',
      '2026-9-2',
      'v1',
      '<script>alert(1)</script>',
      '2026-09-02-abcdefghijklmno',
    ]) {
      const dto = plainToInstance(CreatePublicOrderDto, {
        ...corpoValido,
        privacyNoticeVersion: invalido,
      });
      await expect(validate(dto)).resolves.not.toHaveLength(0);
    }
  });

  it('ausente continua valido — a vitrine pode ser mais nova que a API', async () => {
    const dto = plainToInstance(CreatePublicOrderDto, corpoValido);
    await expect(validate(dto)).resolves.toHaveLength(0);
  });
});
