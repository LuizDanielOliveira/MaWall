import { HEADERS_METADATA } from '@nestjs/common/constants';
import { ValidationPipe } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PublicOrderPaymentIntent } from '@prisma/client';
import { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { PublicQuoteDto } from './dto/public-quote.dto';
import { PublicOrderService } from './public-order.service';
import { handlerOf } from '../testing/controller-metadata';
import { PublicStoreController } from './public-store.controller';
import type { ResolvedStore } from './public-store-resolver.service';
import type { PublicOrderContextService } from './public-order-context.service';

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};
const REQUEST_ID = '253f1258-3b43-4a6d-924c-593c59542ea9';

it.each([
  [false, 10000, 0],
  [true, 10000, 10000],
  [true, 0, 0],
  [undefined, 10000, 0],
])(
  'publica teto de retirada sem expor a configuração interna: %s/%s',
  async (allowOverpayment, publicOrderMaxChangeCents, expected) => {
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        branchSettings: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ allowOverpayment, publicOrderMaxChangeCents }),
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined } as ConfigService,
    );
    const payload = await controller.store(STORE);
    expect(payload).toMatchObject({
      maxChangeCents: publicOrderMaxChangeCents,
      pickupMaxChangeCents: expected,
    });
    expect(payload).not.toHaveProperty('allowOverpayment');
  },
);

/**
 * A plataforma COM login de cliente (onda R1, X8): a capacidade de senha so
 * resolve `true` com a env E o captcha ativo — as chaves em serie de
 * `release-capabilities.ts`.
 */
const LOGIN_ON: Record<string, unknown> = {
  PUBLIC_CUSTOMER_PASSWORD_LOGIN: 'true',
  PUBLIC_CHECKOUT_CAPTCHA_PROVIDER: 'turnstile',
  PUBLIC_CHECKOUT_CAPTCHA_SECRET: 'segredo-de-teste',
  PUBLIC_CHECKOUT_CAPTCHA_SITE_KEY: 'site-key-teste',
  PUBLIC_CHECKOUT_CAPTCHA_HOSTNAMES: 'pedir.mawall.test',
};

describe('onda R1 — a loja le o que VALE (X8) e o ponto focal da capa (c3)', () => {
  function storeOf(
    settings: Record<string, unknown>,
    env: Record<string, unknown> = {},
  ) {
    return new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        branchSettings: { findFirst: jest.fn().mockResolvedValue(settings) },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {
        get: (key: string) =>
          ({
            PUBLIC_STORE_ENABLED: 'true',
            PUBLIC_STOREFRONT: 'true',
            ...env,
          })[key],
      } as ConfigService,
    ).store(STORE);
  }

  it('exigencia gravada + login nas duas pontas: a loja exige conta', async () => {
    await expect(
      storeOf(
        {
          publicRequireCustomerAccountBeforePayment: true,
          publicCustomerLoginEnabled: true,
        },
        LOGIN_ON,
      ),
    ).resolves.toMatchObject({ requireCustomerAccountBeforePayment: true });
  });

  it('exigencia gravada sem login na plataforma, ou na filial: a loja NAO exige (visitante pede)', async () => {
    await expect(
      storeOf({
        publicRequireCustomerAccountBeforePayment: true,
        publicCustomerLoginEnabled: true,
      }),
    ).resolves.toMatchObject({ requireCustomerAccountBeforePayment: false });
    await expect(
      storeOf(
        {
          publicRequireCustomerAccountBeforePayment: true,
          publicCustomerLoginEnabled: false,
        },
        LOGIN_ON,
      ),
    ).resolves.toMatchObject({ requireCustomerAccountBeforePayment: false });
  });

  it('o ponto focal da capa viaja; sem settings, o centro', async () => {
    await expect(
      storeOf({ publicStoreCoverFocalX: 20, publicStoreCoverFocalY: 80 }),
    ).resolves.toMatchObject({ coverFocal: { x: 20, y: 80 } });
    await expect(storeOf({})).resolves.toMatchObject({
      coverFocal: { x: 50, y: 50 },
    });
  });
});

function request(): CreatePublicOrderDto {
  return {
    clientRequestId: REQUEST_ID,
    customerName: 'Cliente',
    customerPhone: '11988887777',
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 31_000,
    items: [{ productId: 'produto-1', quantity: 1 }],
  };
}

function buildController(
  releaseOverrides: Record<string, unknown> = {},
  orderContexts?: PublicOrderContextService,
  registrationCap?: { state: jest.Mock },
) {
  const runTransactional = jest.fn(
    async (options: {
      executePrecondition?: () => void | Promise<void>;
      handler: () => Promise<unknown>;
    }) => {
      await options.executePrecondition?.();
      return options.handler();
    },
  );
  const orders = {
    create: jest.fn(),
    serializePublicReceipt: jest
      .fn()
      .mockReturnValue({ kind: 'reduced', ticketId: 'ticket-1' }),
    replayPublicReceipt: jest.fn().mockResolvedValue({ replayed: true }),
    /*
     * A FASE 2 ENTRA NO DUBLE porque ela agora faz parte da rota.
     *
     * Ela devolve o recibo intacto: o que estes contratos afirmam e sobre a
     * fase 1 (amarracao de chave, codec, recusa antes do journal), e um duble
     * que inventasse desfecho de cartao mediria outra coisa. O comportamento
     * do cartao tem contrato proprio, com o servico de verdade.
     */
    cobrarCartaoSeNecessario: jest
      .fn()
      .mockImplementation((_store: unknown, receipt: unknown) => receipt),
    /*
     * A FASE 2 DO PIX, atravessando igual a do cartao — e pelo mesmo motivo.
     *
     * Desde 01/09/2026 o Pix tambem cobra depois do commit, entao o controller
     * chama as duas. Um falso que inventasse QR mediria outra coisa: o
     * comportamento do Pix tem contrato proprio, com o servico de verdade.
     */
    emitirPixSeNecessario: jest
      .fn()
      .mockImplementation((_store: unknown, receipt: unknown) => receipt),
  };
  const config = {
    get: (key: string) => {
      const values: Record<string, unknown> = {
        NODE_ENV: 'test',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        DELIVERY_ENABLED: 'true',
        PUBLIC_DELIVERY: 'true',
        PUBLIC_PIX_ONLINE: 'true',
        PUBLIC_CARD_ONLINE: 'true',
        PUBLIC_VOUCHER_ON_DELIVERY: 'true',
        ...releaseOverrides,
      };
      return values[key];
    },
  } as ConfigService;
  const quotes = {
    quotePickup: jest.fn().mockResolvedValue({ deliveryFeeCents: 0 }),
    quote: jest
      .fn()
      .mockResolvedValue({ deliveryFeeCents: 500, quoteToken: 'test-quote' }),
    verifyCartSession: jest.fn().mockReturnValue(true),
  };
  const geocoding = {
    resolve: jest.fn().mockResolvedValue({
      address: { postalCode: '01001000', street: 'Praca de teste' },
      coordinate: { latitude: -23.55, longitude: -46.63 },
      postalCodeStatus: 'found',
    }),
  };
  const quota = {
    reserve: jest.fn().mockResolvedValue({ allowed: true }),
    record: jest.fn(),
  };
  const signals = {
    quoteWithoutCartSession: jest.fn(),
    customerAccountRequirementSuspended: jest.fn(),
  };
  const prisma = {
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderAcceptsDelivery: false,
        publicQuoteHourlyCap: 0,
      }),
    },
  };
  const controller = new PublicStoreController(
    {} as never,
    orders as never,
    geocoding as never,
    quotes as never,
    prisma as never,
    quota as never,
    signals as never,
    {} as never,
    config,
    { runTransactional } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    orderContexts,
    undefined,
    registrationCap as never,
  );
  return {
    controller,
    orders,
    runTransactional,
    quotes,
    prisma,
    geocoding,
    quota,
    signals,
  };
}

describe('PublicStoreController PUB-01 contracts', () => {
  it('mandatory account blocks only new anonymous commands, preserving an existing legacy receipt', async () => {
    const probe = buildController(LOGIN_ON);
    probe.prisma.branchSettings.findFirst.mockResolvedValue({
      publicRequireCustomerAccountBeforePayment: true,
      publicCustomerLoginEnabled: true,
    });
    await expect(
      probe.controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).rejects.toMatchObject({
      status: 401,
      response: { code: 'CUSTOMER_SESSION_REQUIRED' },
    });
    expect(probe.orders.create).not.toHaveBeenCalled();
    expect(probe.orders.cobrarCartaoSeNecessario).not.toHaveBeenCalled();
    const receipt = {
      ticketId: 'durable-legacy',
      trackingToken: 'existing-receipt',
    };
    probe.runTransactional.mockResolvedValueOnce(receipt);
    await expect(
      probe.controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).resolves.toEqual(receipt);
    expect(probe.orders.create).not.toHaveBeenCalled();
    expect(probe.orders.cobrarCartaoSeNecessario).toHaveBeenCalledTimes(1);
  });

  it('mandatory account admits the authenticated v5 owner with normal execution revalidation', async () => {
    const contexts = {
      authorizePlacement: jest
        .fn()
        .mockResolvedValue({ accountId: 'account-1' }),
      assertCustomerExecution: jest.fn().mockResolvedValue(undefined),
    };
    const probe = buildController(
      LOGIN_ON,
      contexts as unknown as PublicOrderContextService,
    );
    probe.prisma.branchSettings.findFirst.mockResolvedValue({
      publicRequireCustomerAccountBeforePayment: true,
      publicCustomerLoginEnabled: true,
    });
    probe.orders.create.mockResolvedValue({ ticketId: 'owned-ticket' });
    await expect(
      probe.controller.create(
        STORE,
        {
          ...request(),
          orderProtocol: 'v5',
          customerContextRef: 'account:v1:account-1',
        },
        '203.0.113.7',
        REQUEST_ID,
        'Bearer proof',
        'v5',
      ),
    ).resolves.toEqual({ ticketId: 'owned-ticket' });
    expect(contexts.assertCustomerExecution).toHaveBeenCalledTimes(1);
    expect(probe.orders.create).toHaveBeenCalledTimes(1);
  });
  /*
   * X8 (onda R1): a exigencia sem login possivel NAO zera a loja. O pedido
   * entra como visitante; quando o motivo e a PLATAFORMA (o dono nao escolheu
   * isso), a central acende — e o aviso sai depois do commit.
   */
  it('X8: exigencia gravada e plataforma sem login — o visitante pede e a central acende', async () => {
    const probe = buildController();
    probe.prisma.branchSettings.findFirst.mockResolvedValue({
      publicRequireCustomerAccountBeforePayment: true,
      publicCustomerLoginEnabled: true,
    });
    probe.orders.create.mockResolvedValue({ ticketId: 'visitante' });
    await expect(
      probe.controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).resolves.toEqual({ ticketId: 'visitante' });
    expect(probe.orders.create).toHaveBeenCalledTimes(1);
    expect(
      probe.signals.customerAccountRequirementSuspended,
    ).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      'LOGIN_UNAVAILABLE',
    );
  });

  /*
   * M1 (revisao de seguranca da R1+R2): com o teto de cadastro da filial
   * fechado, o cliente NOVO nao consegue abrir conta nesta hora. A loja que
   * exige conta nao pode cair para zero pedidos de cliente novo — e um
   * atacante que paga captcha conseguiria isso toda hora.
   */
  it('M1: exigencia valendo e teto de cadastro FECHADO — o visitante pede e a central acende com o motivo', async () => {
    const cap = { state: jest.fn().mockResolvedValue('CAPPED') };
    const probe = buildController(LOGIN_ON, undefined, cap);
    probe.prisma.branchSettings.findFirst.mockResolvedValue({
      publicRequireCustomerAccountBeforePayment: true,
      publicCustomerLoginEnabled: true,
    });
    probe.orders.create.mockResolvedValue({ ticketId: 'visitante' });
    await expect(
      probe.controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).resolves.toEqual({ ticketId: 'visitante' });
    expect(cap.state).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
    });
    expect(
      probe.signals.customerAccountRequirementSuspended,
    ).toHaveBeenCalledWith(
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      'REGISTRATION_CAPPED',
    );
  });

  it('M1: com o teto ABERTO a exigencia continua valendo (401), sem alerta', async () => {
    const cap = { state: jest.fn().mockResolvedValue('OPEN') };
    const probe = buildController(LOGIN_ON, undefined, cap);
    probe.prisma.branchSettings.findFirst.mockResolvedValue({
      publicRequireCustomerAccountBeforePayment: true,
      publicCustomerLoginEnabled: true,
    });
    await expect(
      probe.controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).rejects.toMatchObject({
      status: 401,
      response: { code: 'CUSTOMER_SESSION_REQUIRED' },
    });
    expect(probe.orders.create).not.toHaveBeenCalled();
    expect(
      probe.signals.customerAccountRequirementSuspended,
    ).not.toHaveBeenCalled();
  });

  it('M1: a loja que NAO exige conta nem le o teto de cadastro', async () => {
    const cap = { state: jest.fn().mockResolvedValue('CAPPED') };
    const probe = buildController(LOGIN_ON, undefined, cap);
    probe.prisma.branchSettings.findFirst.mockResolvedValue({
      publicRequireCustomerAccountBeforePayment: false,
      publicCustomerLoginEnabled: true,
    });
    probe.orders.create.mockResolvedValue({ ticketId: 'visitante' });
    await expect(
      probe.controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).resolves.toEqual({ ticketId: 'visitante' });
    expect(cap.state).not.toHaveBeenCalled();
  });

  it('X8: login desligado NA FILIAL — o visitante pede, sem alerta (foi escolha do dono)', async () => {
    const probe = buildController(LOGIN_ON);
    probe.prisma.branchSettings.findFirst.mockResolvedValue({
      publicRequireCustomerAccountBeforePayment: true,
      publicCustomerLoginEnabled: false,
    });
    probe.orders.create.mockResolvedValue({ ticketId: 'visitante' });
    await expect(
      probe.controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).resolves.toEqual({ ticketId: 'visitante' });
    expect(
      probe.signals.customerAccountRequirementSuspended,
    ).not.toHaveBeenCalled();
  });

  it('X8: o alerta quebrado nunca derruba o pedido ja gravado', async () => {
    const probe = buildController();
    probe.prisma.branchSettings.findFirst.mockResolvedValue({
      publicRequireCustomerAccountBeforePayment: true,
      publicCustomerLoginEnabled: true,
    });
    probe.signals.customerAccountRequirementSuspended.mockImplementation(() => {
      throw new Error('motor de alertas fora');
    });
    probe.orders.create.mockResolvedValue({ ticketId: 'visitante' });
    await expect(
      probe.controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).resolves.toEqual({ ticketId: 'visitante' });
  });

  it('legacy pickup quote reaches the real handler after transforming its production DTO', async () => {
    const probe = buildController();
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    const dto = (await pipe.transform(
      { fulfillment: 'PICKUP', subtotalCents: 3000 },
      { type: 'body', metatype: PublicQuoteDto },
    )) as PublicQuoteDto;
    expect(Object.hasOwn(dto, 'orderProtocol')).toBe(true);
    expect(dto.orderProtocol).toBeUndefined();
    await expect(probe.controller.quote(STORE, dto)).resolves.toEqual({
      deliveryFeeCents: 0,
    });
    expect(probe.quotes.quotePickup).toHaveBeenCalledTimes(1);
    expect(probe.runTransactional).not.toHaveBeenCalled();
    expect(probe.orders.create).not.toHaveBeenCalled();
    expect(probe.orders.cobrarCartaoSeNecessario).not.toHaveBeenCalled();
    expect(probe.orders.emitirPixSeNecessario).not.toHaveBeenCalled();
  });

  it('legacy delivery quote reaches the real controller after the pipe while disabled delivery still blocks providers', async () => {
    const pipe = new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    const dto = (await pipe.transform(
      { fulfillment: 'DELIVERY', postalCode: '01001000', number: '12' },
      { type: 'body', metatype: PublicQuoteDto },
    )) as PublicQuoteDto;
    const probe = buildController();
    probe.prisma.branchSettings.findFirst.mockResolvedValue({
      publicOrderAcceptsDelivery: true,
      publicQuoteHourlyCap: 0,
    });
    await expect(probe.controller.quote(STORE, dto)).resolves.toEqual({
      deliveryFeeCents: 500,
      quoteToken: 'test-quote',
    });
    expect(probe.geocoding.resolve).toHaveBeenCalledTimes(1);
    expect(probe.quotes.quote).toHaveBeenCalledTimes(1);
    expect(probe.quotes.quotePickup).not.toHaveBeenCalled();
    expect(probe.runTransactional).not.toHaveBeenCalled();
    expect(probe.orders.cobrarCartaoSeNecessario).not.toHaveBeenCalled();
    expect(probe.orders.emitirPixSeNecessario).not.toHaveBeenCalled();

    const disabled = buildController({ PUBLIC_DELIVERY: 'false' });
    await expect(disabled.controller.quote(STORE, dto)).rejects.toMatchObject({
      response: { code: 'PUBLIC_FULFILLMENT_UNAVAILABLE' },
    });
    expect(disabled.geocoding.resolve).not.toHaveBeenCalled();
    expect(disabled.quota.reserve).not.toHaveBeenCalled();
    expect(disabled.quotes.quote).not.toHaveBeenCalled();
  });
  it('TABLE quote uses its own capability, without requiring delivery or charging route providers', async () => {
    const probe = buildController({
      PUBLIC_TABLE: 'true',
      PUBLIC_DELIVERY: 'false',
    });
    await expect(
      probe.controller.quote(STORE, { fulfillment: 'TABLE' }),
    ).resolves.toEqual({ deliveryFeeCents: 0 });
    expect(probe.quotes.quotePickup).toHaveBeenCalledWith(STORE, {
      couponCode: undefined,
      subtotalCents: undefined,
      allowCoupons: false,
      accountId: null,
    });
    const disabled = buildController({ PUBLIC_TABLE: 'false' });
    await expect(
      disabled.controller.quote(STORE, { fulfillment: 'TABLE' }),
    ).rejects.toMatchObject({
      response: { code: 'PUBLIC_FULFILLMENT_UNAVAILABLE' },
    });
    expect(disabled.prisma.branchSettings.findFirst).not.toHaveBeenCalled();
  });

  it('TABLE admission capability is execute-only before domain handler/providers', async () => {
    const contexts = {
      authorizePlacement: jest.fn().mockResolvedValue(null),
      assertCustomerExecution: jest.fn(),
    };
    const probe = buildController(
      { PUBLIC_TABLE: 'false' },
      contexts as unknown as PublicOrderContextService,
    );
    await expect(
      probe.controller.create(
        STORE,
        { ...request(), fulfillment: 'TABLE', orderProtocol: 'v5' },
        '203.0.113.7',
        REQUEST_ID,
        undefined,
        'v5',
      ),
    ).rejects.toMatchObject({
      response: { code: 'PUBLIC_FULFILLMENT_UNAVAILABLE' },
    });
    expect(contexts.assertCustomerExecution).not.toHaveBeenCalled();
    expect(probe.orders.create).not.toHaveBeenCalled();
    expect(probe.orders.cobrarCartaoSeNecessario).not.toHaveBeenCalled();
    expect(probe.orders.emitirPixSeNecessario).not.toHaveBeenCalled();
  });
  it.each(Object.values(PublicOrderPaymentIntent))(
    'v5 guest context preserves existing kernel/financial phase contract for %s',
    async (paymentIntent) => {
      const contexts = {
        authorizePlacement: jest.fn().mockResolvedValue(null),
        assertCustomerExecution: jest.fn().mockResolvedValue(undefined),
      };
      const legacy = buildController();
      const marked = buildController(
        {},
        contexts as unknown as PublicOrderContextService,
      );
      const receipt = {
        trackingToken: 'receipt-token',
        status: 'PENDING_REVIEW',
        totalCents: 3000,
      };
      legacy.orders.create.mockResolvedValue(receipt);
      marked.orders.create.mockResolvedValue(receipt);
      const rawBody = { ...request(), paymentIntent };
      const pipe = new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      const body = (await pipe.transform(rawBody, {
        type: 'body',
        metatype: CreatePublicOrderDto,
      })) as CreatePublicOrderDto;
      const v5Body = (await pipe.transform(
        { ...rawBody, orderProtocol: 'v5' },
        { type: 'body', metatype: CreatePublicOrderDto },
      )) as CreatePublicOrderDto;
      expect(Object.hasOwn(body, 'orderProtocol')).toBe(true);
      expect(body.orderProtocol).toBeUndefined();
      expect(PublicOrderService.canonicalIdempotencyRequest(body)).toEqual(
        PublicOrderService.canonicalIdempotencyRequest(rawBody),
      );
      await expect(
        legacy.controller.create(STORE, body, '203.0.113.7', REQUEST_ID),
      ).resolves.toEqual(receipt);
      await expect(
        marked.controller.create(
          STORE,
          v5Body,
          '203.0.113.7',
          REQUEST_ID,
          undefined,
          'v5',
        ),
      ).resolves.toEqual(receipt);
      const oldOptions = legacy.runTransactional.mock
        .calls[0][0] as unknown as Record<string, unknown>;
      const newOptions = marked.runTransactional.mock
        .calls[0][0] as unknown as Record<string, unknown>;
      expect(newOptions).toMatchObject({
        scope: oldOptions.scope,
        key: oldOptions.key,
        receiptVersion: oldOptions.receiptVersion,
        resourceType: oldOptions.resourceType,
      });
      expect(newOptions.request).toEqual({
        ...(oldOptions.request as object),
        orderProtocol: 'v5',
      });
      expect(marked.orders.create).toHaveBeenCalledWith(
        STORE,
        v5Body,
        '203.0.113.7',
        null,
      );
      for (const probe of [legacy, marked]) {
        expect(probe.orders.cobrarCartaoSeNecessario).toHaveBeenCalledTimes(1);
        expect(probe.orders.emitirPixSeNecessario).toHaveBeenCalledTimes(1);
        expect(probe.orders.create.mock.invocationCallOrder[0]).toBeLessThan(
          probe.orders.cobrarCartaoSeNecessario.mock.invocationCallOrder[0],
        );
        expect(
          probe.orders.cobrarCartaoSeNecessario.mock.invocationCallOrder[0],
        ).toBeLessThan(
          probe.orders.emitirPixSeNecessario.mock.invocationCallOrder[0],
        );
      }
      expect(
        contexts.authorizePlacement.mock.invocationCallOrder[0],
      ).toBeLessThan(marked.runTransactional.mock.invocationCallOrder[0]);
      expect(
        contexts.assertCustomerExecution.mock.invocationCallOrder[0],
      ).toBeLessThan(marked.orders.create.mock.invocationCallOrder[0]);
    },
  );

  it('v5 invalid context is denied before kernel and every financial phase', async () => {
    const contexts = {
      authorizePlacement: jest
        .fn()
        .mockRejectedValue(new Error('account switched')),
    };
    const probe = buildController(
      {},
      contexts as unknown as PublicOrderContextService,
    );
    await expect(
      probe.controller.create(
        STORE,
        { ...request(), orderProtocol: 'v5' },
        '203.0.113.7',
        REQUEST_ID,
        'Bearer private',
        'v5',
      ),
    ).rejects.toThrow('account switched');
    expect(probe.runTransactional).not.toHaveBeenCalled();
    expect(probe.orders.create).not.toHaveBeenCalled();
    expect(probe.orders.cobrarCartaoSeNecessario).not.toHaveBeenCalled();
    expect(probe.orders.emitirPixSeNecessario).not.toHaveBeenCalled();
  });

  it.each([undefined, 'v5'] as const)(
    'saved card without an authenticated v5 context is rejected before the kernel (%s)',
    async (orderProtocol) => {
      const contexts = {
        authorizePlacement: jest.fn().mockResolvedValue(null),
      };
      const probe = buildController(
        {},
        contexts as unknown as PublicOrderContextService,
      );
      await expect(
        probe.controller.create(
          STORE,
          {
            ...request(),
            orderProtocol,
            card: {
              token: 'opaque-token-123456',
              savedCardId: 'card-a',
              installments: 1,
            },
          },
          '203.0.113.7',
          REQUEST_ID,
          'Bearer private',
          orderProtocol,
        ),
      ).rejects.toMatchObject({ response: { code: 'CUSTOMER_CARD_INVALID' } });
      expect(contexts.authorizePlacement).not.toHaveBeenCalled();
      expect(probe.runTransactional).not.toHaveBeenCalled();
      expect(probe.orders.cobrarCartaoSeNecessario).not.toHaveBeenCalled();
    },
  );

  it('amarra header/body e passa codec v2 com payload sem elapsedMs', async () => {
    const { controller, runTransactional } = buildController();
    const body = request();

    await controller.create(STORE, body, '203.0.113.7', REQUEST_ID);

    expect(runTransactional).toHaveBeenCalledTimes(1);
    const options = runTransactional.mock.calls.at(0)?.at(0) as Record<
      string,
      unknown
    >;
    expect(options).toMatchObject({
      tenantId: STORE.tenantId,
      branchId: STORE.branchId,
      actorId: null,
      key: REQUEST_ID,
      scope: 'public-order.create',
      receiptVersion: 2,
      request: {
        clientRequestId: REQUEST_ID,
        customerName: body.customerName,
        customerPhone: body.customerPhone,
        items: body.items,
      },
    });
    expect(options.request).not.toHaveProperty('elapsedMs');
    expect(options.serializeResult).toEqual(expect.any(Function));
    expect(options.replayResult).toEqual(expect.any(Function));
  });

  /*
   * AS TRES RECUSAS ABAIXO VIRARAM `rejects`, E O QUE ELAS AFIRMAM NAO MUDOU.
   *
   * `create` passou a ser `async` porque o captcha do checkout e uma ida a
   * rede. Numa funcao `async` ate o `throw` sincrono sai como promessa
   * rejeitada, entao `expect(() => …).toThrow(…)` deixaria a excecao escapar
   * como rejeicao nao tratada — que e como este arquivo quebrou: o Node
   * derrubou o processo do teste inteiro e a suite virou "failed to run", sem
   * uma linha dizendo qual assercao caiu.
   *
   * O que estes testes protegem continua igual e continua valendo: a recusa
   * acontece na precondicao execute-only, ANTES do journal e ANTES do servico.
   * Replay COMPLETED nao chama essa precondicao.
   */
  it('recusa antes do journal quando Idempotency-Key difere do UUID do corpo', async () => {
    const { controller, runTransactional } = buildController();

    await expect(
      controller.create(
        STORE,
        request(),
        '203.0.113.7',
        'f2d0b335-91ad-4243-befe-09ecdbd069e0',
      ),
    ).rejects.toThrow('Não conseguimos concluir este envio');
    expect(runTransactional).not.toHaveBeenCalled();
  });

  it('recusa retirada na precondicao antes do handler quando PUBLIC_PICKUP esta desligada', async () => {
    const { controller, orders, runTransactional } = buildController({
      PUBLIC_PICKUP: 'false',
    });

    await expect(
      controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).rejects.toThrow('Retirada indisponível agora.');
    expect(runTransactional).toHaveBeenCalledTimes(1);
    expect(orders.create).not.toHaveBeenCalled();
  });

  /*
   * A QUARTA COLUNA ENTROU EM 25/08/2026, e a razao dela e o Pix.
   *
   * Antes, `NODE_ENV: 'production'` bastava para as quatro linhas: o perfil
   * beta forcava todas as capacidades a false, mesmo com a env pedindo true.
   * Com o canario do Pix (motivo em release-capabilities.ts) isso deixou de
   * valer para UMA delas — entao a linha do Pix desliga a capacidade
   * explicitamente. O que este contrato mede continua igual e continua valendo:
   * a recusa acontece na precondicao, antes do handler de dominio.
   *
   * EM 26/08/2026 A LINHA DO CARTAO PRECISOU DA MESMA COLUNA, pelo mesmo
   * motivo mecanico: o dono aprovou BLK-CARD-001
   * (docs/releases/cartao-online-decisao-do-dono-2026-08-26.md), a entrada saiu
   * de BETA_BLOCKED_CONDITIONAL_CAPABILITIES e `NODE_ENV: 'production'` parou
   * de derrubar a capacidade sozinho. Note o que isso muda no que o caso
   * afirma, porque nao e pouco: antes ele provava que a PAREDE DE CATALOGO
   * fechava o cartao; agora prova que a CAPACIDADE DESLIGADA fecha o cartao —
   * e essa e a unica fechadura que sobrou nesta camada. Se alguem apagar a
   * condicao do controller, este caso fica vermelho, que e exatamente o
   * servico que ele tem de prestar depois da parede sair.
   */
  it.each([
    [
      'delivery',
      { ...request(), fulfillment: 'DELIVERY' as const },
      'Entrega indisponível agora.',
      // Quarta coluna desde 27/08/2026, pelo mesmo motivo mecanico do Pix e
      // do cartao: a parede de catalogo saiu (canario do dono, ver
      // release-capabilities.ts) e `NODE_ENV: 'production'` parou de derrubar
      // a capacidade sozinho. O caso passa a provar que a CAPACIDADE
      // DESLIGADA fecha a entrega — a fechadura que restou nesta camada.
      { PUBLIC_DELIVERY: 'false' },
    ],
    [
      'Pix online',
      {
        ...request(),
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
      },
      'Pix online indisponível agora.',
      { PUBLIC_PIX_ONLINE: 'false' },
    ],
    [
      'vale-refeicao',
      {
        ...request(),
        paymentIntent: PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
      },
      'Vale-refeição indisponível agora.',
      { PUBLIC_VOUCHER_ON_DELIVERY: 'false' },
    ],
    [
      'cartao online',
      {
        ...request(),
        paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
      },
      'Cartão online indisponível agora.',
      { PUBLIC_CARD_ONLINE: 'false' },
    ],
  ])(
    'producao recusa %s antes do handler de dominio',
    async (_name, body, message, releaseOverrides) => {
      const { controller, orders, runTransactional } = buildController({
        NODE_ENV: 'production',
        PUBLIC_STORE_TOKEN_SECRET: 'unit-only-public-key',
        ...releaseOverrides,
      });

      await expect(
        controller.create(STORE, body, '203.0.113.7', REQUEST_ID),
      ).rejects.toThrow(message);
      expect(runTransactional).toHaveBeenCalledTimes(1);
      expect(orders.create).not.toHaveBeenCalled();
    },
  );

  /*
   * A OUTRA METADE DA MESMA MOEDA, e ela precisou ser escrita em 26/08/2026.
   *
   * A tabela acima prova que a capacidade DESLIGADA fecha o cartao. Sozinha,
   * ela e verdadeira nos dois mundos: com a parede de catalogo de pe (que
   * forcava `false` em producao) e sem ela. Ou seja, depois que BLK-CARD-001
   * foi aprovado, NENHUM caso deste arquivo notaria a parede voltando — e um
   * arquivo que nao nota a volta da parede tambem nao afirma a saida dela.
   *
   * Este caso e o que falta: em producao, com a capacidade LIGADA, o cartao
   * atravessa a precondicao e chega ao dominio. Repor a entrada em
   * BETA_BLOCKED_CONDITIONAL_CAPABILITIES deixa este caso vermelho, que e
   * exatamente o servico que ele existe para prestar.
   *
   * Vale na entrega agora tem seu proprio opt-in. A tabela de recusas acima
   * continua provando que desligar a capacidade impede criar outro ticket.
   */
  it('producao com as capacidades ligadas deixa cartao e vale chegarem ao dominio', async () => {
    const cartao = buildController({ NODE_ENV: 'production' });

    await cartao.controller.create(
      STORE,
      { ...request(), paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE },
      '203.0.113.7',
      REQUEST_ID,
    );

    expect(cartao.runTransactional).toHaveBeenCalledTimes(1);
    expect(cartao.orders.create).toHaveBeenCalledTimes(1);

    const vale = buildController({ NODE_ENV: 'production' });

    await vale.controller.create(
      STORE,
      {
        ...request(),
        paymentIntent: PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
      },
      '203.0.113.7',
      REQUEST_ID,
    );
    expect(vale.runTransactional).toHaveBeenCalledTimes(1);
    expect(vale.orders.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    PublicOrderPaymentIntent.PIX_ONLINE,
    PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
    PublicOrderPaymentIntent.CARD_ONLINE,
  ])(
    'replay COMPLETED de %s atravessa stop-ship sem criar outro ticket',
    async (paymentIntent) => {
      const { controller, orders, runTransactional } = buildController({
        NODE_ENV: 'production',
        PUBLIC_STORE_TOKEN_SECRET: 'unit-only-public-key',
        PUBLIC_PIX_ONLINE: 'false',
        PUBLIC_CARD_ONLINE: 'false',
        PUBLIC_VOUCHER_ON_DELIVERY: 'false',
      });
      const receipt = {
        ticketId: 'ticket-1',
        trackingToken: 'tracking-1',
        paymentChargeId:
          paymentIntent === PublicOrderPaymentIntent.CARD_ONLINE
            ? 'charge-1'
            : undefined,
      };
      runTransactional.mockResolvedValueOnce(receipt);

      await expect(
        controller.create(
          STORE,
          { ...request(), paymentIntent },
          '203.0.113.7',
          REQUEST_ID,
        ),
      ).resolves.toEqual(receipt);
      const options = runTransactional.mock.calls.at(0)?.at(0) as {
        executePrecondition?: () => unknown;
      };
      expect(options.executePrecondition).toEqual(expect.any(Function));
      expect(orders.create).not.toHaveBeenCalled();
      expect(orders.cobrarCartaoSeNecessario).toHaveBeenCalledTimes(1);
    },
  );

  it('publica pickup, entrega e Pix efetivamente habilitados no payload', async () => {
    /*
     * ATE 27/08/2026 este caso afirmava `delivery: false` COM tudo pedindo
     * entrega — media a parede de catalogo DL-01 esmagando a env em producao.
     * A parede saiu como canario do dono (release-capabilities.ts, decisao em
     * docs/releases/delivery-publico-decisao-do-dono-2026-08-27.md) e a mesma
     * configuracao passa a publicar a entrega. O contrario — capacidade
     * desligada fecha a entrega antes do dominio — continua provado pela
     * linha `delivery` da tabela de recusas acima.
     */
    const prisma = {
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderAcceptsPickup: true,
          publicOrderAcceptsDelivery: true,
          publicOrderOnlinePixMode: 'REQUIRED',
          publicOrderPrepayAboveCents: 12_000,
          publicOrderAcceptsVoucher: true,
        }),
      },
    };
    const config = {
      get: (key: string) =>
        ({
          NODE_ENV: 'production',
          PUBLIC_STORE_TOKEN_SECRET: 'unit-only-public-key',
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PICKUP: 'true',
          DELIVERY_ENABLED: 'true',
          PUBLIC_DELIVERY: 'true',
          PUBLIC_PIX_ONLINE: 'true',
        })[key],
    } as ConfigService;
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      { issueCartSession: jest.fn().mockReturnValue('cart-session') } as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      config,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      /*
       * A CONTA DE RECEBIMENTO ENTROU NO CASO em 26/08/2026, e ela e a terceira
       * chave do Pix desde que a coluna passou a nascer `OFFERED`.
       *
       * Sem o registry a resposta e "nao sabemos", e "nao sabemos" fecha o Pix
       * — o caso ficaria verde por `disabled` e pararia de medir o que ele
       * existe para medir (a filial optou, o link anuncia). O duble diz que a
       * conta esta vinculada, que e a situacao descrita pela config acima.
       *
       * O caso irmao logo abaixo mede o contrario, sem conta.
       */
      { availableFor: jest.fn().mockResolvedValue(true) } as never,
    );

    const payload = await controller.store(STORE);

    /*
     * LOJA APP v5 (29/09/2026): `fulfillment.table` e as seis capacidades novas
     * entraram nos dois objetos. Controller montado SEM o servico da vitrine
     * (por posicao, como todo este arquivo) publica a vitrine DESLIGADA —
     * `false` em tudo —, que e o comportamento da API antes desta frente.
     */
    expect(payload.fulfillment).toEqual({
      pickup: true,
      delivery: true,
      table: false,
    });
    expect(payload.capabilities).toEqual({
      coupon: false,
      // Segue `coupon`: sem cupom ligado nao ha o que confirmar (02/10/2026).
      couponConfirmation: false,
      addressMap: false,
      customerLogin: false,
      customerOtpLogin: false,
      customerPasswordLogin: false,
      reviews: false,
      loyalty: false,
      branches: false,
      couponsList: false,
      table: false,
      // Capacidade do protocolo; nao afirma que a emissao esta ativada.
      fiscalReceipt: true,
      // Suporte ao protocolo de atribuicao, sem prometer campanha ativa.
      marketingAttribution: true,
    });
    expect(payload.onlinePayment).toEqual({
      prepaymentRequired: true,
      unavailable: false,
      /*
       * ERA `'disabled'` ATE 25/08/2026, E A MUDANCA E O PONTO.
       *
       * Enquanto PUBLIC_PIX_ONLINE era parede de catalogo, esta linha dizia
       * 'disabled' MESMO com a filial em REQUIRED: a capacidade de release
       * vencia a politica da filial, e o link publico nunca anunciava Pix.
       *
       * Com o canario, a capacidade parou de vencer — e a politica da filial
       * (`publicOrderOnlinePixMode`) passou a ser a UNICA chave entre o canario
       * e um cliente anonimo pagando pelo link. Este caso e o teste-irmao logo
       * abaixo existem para que essa troca de responsabilidade seja visivel:
       * aqui a filial optou (REQUIRED) e o link anuncia; la ela nao optou
       * (DISABLED) e o link continua fechado, com a mesma env de producao.
       */
      pix: 'required',
      requiredAboveCents: 12_000,
      /*
       * `null`, e nao um objeto com `mode: disabled`.
       *
       * Os dois significam coisas diferentes e a diferenca e o que este
       * contrato protege: `null` e "esta API nao tem cartao", enquanto
       * `{ mode: disabled }` seria uma instalacao COM cartao cuja filial
       * escolheu nao usar. Se um dia esta linha virar objeto sem ninguem
       * mexer na configuracao acima, alguem afrouxou a fechadura.
       *
       * ATE 26/08/2026 O `null` VINHA DE GRACA, pela parede de catalogo:
       * BLK-CARD-001 forcava PUBLIC_CARD_ONLINE a false em producao, e a
       * config deste caso nem precisava mencionar a chave. O dono aprovou o
       * bloqueio naquele dia; a parede saiu, e o `null` agora vem de a config
       * acima NAO declarar PUBLIC_CARD_ONLINE — ausencia resolve false, que e
       * o fail-closed do catalogo. Mesmo valor esperado, fechadura diferente,
       * e vale saber qual e quando este caso ficar vermelho um dia.
       */
      card: null,
    });
    // A instancia N ainda nao publica o enum enquanto uma N-1 puder ler o
    // pedido, mesmo que a filial ja tenha optado pelo vale.
    //
    // As tres formas classicas viajam LIGADAS por ausencia — e o default do
    // schema, e ele preserva o que toda loja ja vendia antes de existir
    // interruptor. Ver o caso "loja so-online" mais abaixo para o contrario.
    expect(payload.onDeliveryPayment).toEqual({
      cash: true,
      card: true,
      pix: true,
      voucher: false,
    });
  });

  /*
   * A SEGUNDA CHAVE DO PIX PUBLICO, com prova propria.
   *
   * Este caso nasceu junto com o canario de 25/08/2026. Ele existe porque a
   * unica coisa que hoje separa o canario de um cliente anonimo pagando pelo
   * link e uma coluna do banco com default DISABLED — e coluna sem teste vira,
   * mais cedo ou mais tarde, um UPDATE que ninguem relacionou com dinheiro.
   *
   * Mesma env de producao do caso acima, mesma capacidade ligada: so a politica
   * da filial muda. Se alguem apagar essa condicao do controller para
   * "simplificar", este caso fica vermelho antes de a loja abrir sozinha.
   */
  it('filial em DISABLED nao anuncia Pix no link, mesmo com a capability ligada', async () => {
    const prisma = {
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderAcceptsPickup: true,
          publicOrderAcceptsDelivery: false,
          publicOrderOnlinePixMode: 'DISABLED',
          publicOrderPrepayAboveCents: 0,
          publicOrderAcceptsVoucher: false,
        }),
      },
    };
    const config = {
      get: (key: string) =>
        ({
          NODE_ENV: 'production',
          PUBLIC_STORE_TOKEN_SECRET: 'unit-only-public-key',
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PICKUP: 'true',
          PUBLIC_PIX_ONLINE: 'true',
        })[key],
    } as ConfigService;
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      { issueCartSession: jest.fn().mockReturnValue('cart-session') } as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      config,
    );

    const payload = await controller.store(STORE);

    expect(payload.onlinePayment.pix).toBe('disabled');
  });

  /*
   * O TERCEIRO CASO, E POR QUE ELE PRECISOU EXISTIR.
   *
   * Uma revisão adversarial mutou o payload para
   * `pix: (settings?.publicOrderOnlinePixMode ?? 'DISABLED').toLowerCase()` —
   * apagando a chave de RELEASE e deixando só a política da filial. Este
   * arquivo ficou inteiramente VERDE: os dois casos acima usam
   * `PUBLIC_PIX_ONLINE: 'true'`, então nenhum deles consegue enxergar a chave
   * de release desaparecer. O único vermelho veio de um regex sobre o
   * texto-fonte em `store-appearance.spec.ts` — que qualquer refactor legítimo
   * (extrair a expressão para um helper) derrubaria sem derrubar comportamento.
   *
   * Aqui a filial PEDE (`REQUIRED`) e a capacidade está desligada. As duas
   * chaves estão em série, então quem estiver fechada fecha — e este é o único
   * caso do arquivo capaz de provar qual das duas é a que fechou.
   */
  it('capability desligada fecha o Pix no link mesmo com a filial em REQUIRED', async () => {
    const prisma = {
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderAcceptsPickup: true,
          publicOrderAcceptsDelivery: false,
          publicOrderOnlinePixMode: 'REQUIRED',
          publicOrderPrepayAboveCents: 12_000,
          publicOrderAcceptsVoucher: false,
        }),
      },
    };
    const config = {
      get: (key: string) =>
        ({
          NODE_ENV: 'production',
          PUBLIC_STORE_TOKEN_SECRET: 'unit-only-public-key',
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PICKUP: 'true',
          PUBLIC_PIX_ONLINE: 'false',
        })[key],
    } as ConfigService;
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      { issueCartSession: jest.fn().mockReturnValue('cart-session') } as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      config,
    );

    const payload = await controller.store(STORE);

    expect(payload.onlinePayment.pix).toBe('disabled');
    // O limiar continua viajando: ele descreve a política da filial, e não a
    // capacidade. Zera-lo aqui esconderia a configuração de quem for reabrir.
    expect(payload.onlinePayment.requiredAboveCents).toBe(12_000);
    expect(payload.onlinePayment.prepaymentRequired).toBe(true);
    expect(payload.onlinePayment.unavailable).toBe(true);
  });

  it.each([
    ['test', 'true', true],
    ['production', 'true', true],
    ['production', 'false', false],
  ] as const)(
    'projeta cupom e vale em %s com flag %s e filial ligada, sem provider online',
    async (environment, globalFlag, expected) => {
      const prisma = {
        branchSettings: {
          findFirst: jest.fn().mockResolvedValue({
            publicOrderAcceptsVoucher: true,
          }),
        },
      };
      const config = {
        get: (key: string) =>
          ({
            NODE_ENV: environment,
            PUBLIC_STORE_TOKEN_SECRET: 'unit-only-public-key',
            PUBLIC_STORE_ENABLED: 'true',
            PUBLIC_STOREFRONT: 'true',
            PUBLIC_VOUCHER_ON_DELIVERY: globalFlag,
            PUBLIC_COUPON: globalFlag,
          })[key],
      } as ConfigService;
      const controller = new PublicStoreController(
        {} as never,
        {} as never,
        {} as never,
        {
          issueCartSession: jest.fn().mockReturnValue('cart-session'),
        } as never,
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
        config,
      );

      const payload = await controller.store(STORE);
      expect(payload.onDeliveryPayment).toEqual({
        cash: true,
        card: true,
        pix: true,
        voucher: expected,
      });
      expect(payload.capabilities.coupon).toBe(expected);
    },
  );

  it('vale-refeicao desligado na filial nao viaja como ligado', async () => {
    // A filial que nao se credenciou com a operadora nao pode anunciar vale: o
    // entregador chegaria a porta com a maquininha errada e a comida na mao do
    // cliente. Filial sem linha de settings cai no mesmo lugar.
    for (const settings of [{ publicOrderAcceptsVoucher: false }, null]) {
      const prisma = {
        branchSettings: { findFirst: jest.fn().mockResolvedValue(settings) },
      };
      const controller = new PublicStoreController(
        {} as never,
        {} as never,
        {} as never,
        {
          issueCartSession: jest.fn().mockReturnValue('cart-session'),
        } as never,
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
        {
          get: (key: string) =>
            ({
              NODE_ENV: 'production',
              PUBLIC_STORE_TOKEN_SECRET: 'unit-only-public-key',
              PUBLIC_STORE_ENABLED: 'true',
              PUBLIC_STOREFRONT: 'true',
              PUBLIC_VOUCHER_ON_DELIVERY: 'true',
            })[key],
        } as ConfigService,
      );

      const payload = await controller.store(STORE);

      expect(payload.onDeliveryPayment).toEqual({
        cash: true,
        card: true,
        pix: true,
        voucher: false,
      });
    }
  });

  it('filial SEM conta vinculada nao anuncia Pix, com a coluna ligada', async () => {
    /*
     * O CASO QUE A MUDANCA DE DEFAULT CRIOU.
     *
     * `publicOrderOnlinePixMode` passou a nascer `OFFERED` em 26/08/2026. Sem a
     * terceira chave, TODA filial do sistema passaria a anunciar "pague por
     * Pix" no dia do deploy — inclusive as que nunca autorizaram o Mercado
     * Pago. O cliente escolheria Pix, fecharia a sacola inteira e descobriria
     * no fim que nao ha QR: `createTicketPixCharge` recusa por
     * `PIX_ONLINE_NOT_CONFIGURED`.
     *
     * O `availableFor` que decide isto existia no registry desde o inicio, com
     * o proprio comentario dizendo "existe para a tela poder esconder o botao",
     * e nenhuma tela chamava.
     */
    const prisma = {
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderAcceptsPickup: true,
          publicOrderOnlinePixMode: 'OFFERED',
          publicOrderAcceptsOnlineCard: true,
        }),
      },
    };
    const config = {
      get: (key: string) =>
        ({
          NODE_ENV: 'test',
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PICKUP: 'true',
          PUBLIC_PIX_ONLINE: 'true',
          PUBLIC_CARD_ONLINE: 'true',
        })[key],
    } as ConfigService;

    const semConta = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      { issueCartSession: jest.fn().mockReturnValue('cart-session') } as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      config,
      undefined,
      undefined,
      undefined,
      undefined,
      // Cartao tambem sem conta: a chave publica nao existe, e a politica de
      // cartao ja era fail-closed antes desta frente.
      { publicKeyFor: jest.fn().mockResolvedValue(null) } as never,
      { availableFor: jest.fn().mockResolvedValue(false) } as never,
    );

    const payload = await semConta.store(STORE);

    expect(payload.onlinePayment.pix).toBe('disabled');
    expect(payload.onlinePayment.card).toMatchObject({ mode: 'disabled' });
  });

  it('registry ausente tambem fecha o Pix — "nao sabemos" nunca abre', async () => {
    // Processo sem registry de Pix (worker, construtor manual de spec). Tratar
    // ausencia de resposta como "tem conta" seria falha ABERTA exatamente onde
    // ela custa uma venda perdida no ultimo toque.
    const prisma = {
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderAcceptsPickup: true,
          publicOrderOnlinePixMode: 'REQUIRED',
        }),
      },
    };
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      { issueCartSession: jest.fn().mockReturnValue('cart-session') } as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {
        get: (key: string) =>
          ({
            NODE_ENV: 'test',
            PUBLIC_STORE_ENABLED: 'true',
            PUBLIC_STOREFRONT: 'true',
            PUBLIC_PICKUP: 'true',
            PUBLIC_PIX_ONLINE: 'true',
          })[key],
      } as ConfigService,
    );

    const payment = (await controller.store(STORE)).onlinePayment;
    expect(payment.pix).toBe('disabled');
    expect(payment.prepaymentRequired).toBe(true);
    expect(payment.unavailable).toBe(false);
  });

  it('a loja so-online publica as tres formas da porta DESLIGADAS', async () => {
    /*
     * O caso que esta frente existe para servir: a filial decidiu que so
     * recebe pago dentro do link — sem troco, sem maquininha na rua, sem
     * ninguem cobrando na porta.
     *
     * Se o payload continuasse dizendo `cash: true`, a tela ofereceria
     * dinheiro, o cliente escolheria, preencheria endereco e telefone e levaria
     * 400 no envio (`resolvePaymentIntent` recusa). Perder a venda no ultimo
     * toque e pior do que nunca te-la oferecido.
     */
    const prisma = {
      branchSettings: {
        findFirst: jest.fn().mockResolvedValue({
          publicOrderAcceptsCashOnDelivery: false,
          publicOrderAcceptsCardOnDelivery: false,
          publicOrderAcceptsPixOnDelivery: false,
          publicOrderAcceptsVoucher: false,
          publicOrderPaymentFirst: true,
        }),
      },
    };
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      { issueCartSession: jest.fn().mockReturnValue('cart-session') } as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined } as ConfigService,
    );

    const payload = await controller.store(STORE);

    expect(payload.onDeliveryPayment).toEqual({
      cash: false,
      card: false,
      pix: false,
      voucher: false,
    });
    // E a tela precisa saber que o pedido so chega a loja depois de pago —
    // senao ela diz "pedido enviado" e o cliente espera uma confirmacao que a
    // loja nao tem como dar.
    expect(payload.paymentFirst).toBe(true);
  });

  it('filial sem linha de settings nao promete pagar antes', async () => {
    // Default do schema, e a leitura precisa concordar com ele: uma loja que
    // nunca abriu esta tela recebe o pedido na hora, como sempre recebeu.
    const prisma = {
      branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      { issueCartSession: jest.fn().mockReturnValue('cart-session') } as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined } as ConfigService,
    );

    expect((await controller.store(STORE)).paymentFirst).toBe(false);
  });

  it.each(['track', 'cancel'] as const)(
    '%s bloqueia crawler, referrer e cache',
    (method) => {
      const headers = Reflect.getMetadata(
        HEADERS_METADATA,
        handlerOf(PublicStoreController.prototype, method),
      ) as Array<{ name: string; value: string }>;

      expect(headers).toEqual(
        expect.arrayContaining([
          { name: 'Cache-Control', value: 'no-store' },
          {
            name: 'X-Robots-Tag',
            value: 'noindex, nofollow, noarchive',
          },
          { name: 'Referrer-Policy', value: 'no-referrer' },
        ]),
      );
    },
  );
});

/**
 * A VITRINE v5 NO CABECALHO (Loja App v5, plano §3.2): as chaves novas saem
 * SEMPRE — no padrao "desligado" quando o servico da vitrine nao esta
 * montado — e duas coisas nunca saem: `iconUrl` (D21) e o motivo da pausa
 * (S-22, texto livre do gerente).
 */
describe('cabecalho da loja v5', () => {
  it('publica as chaves da vitrine desligada sem o servico, e nunca iconUrl nem o motivo da pausa', async () => {
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        branchSettings: {
          findFirst: jest.fn().mockResolvedValue({
            publicStorePauseReason: 'texto livre do gerente',
            publicStoreNotice: 'aviso',
          }),
        },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined } as ConfigService,
    );
    const payload = (await controller.store(STORE)) as Record<string, unknown>;
    for (const chave of [
      'tenantRef',
      'network',
      'branchLabel',
      'tagline',
      'contactViaWhatsApp',
      'variants',
      'banners',
      'stories',
      'openingHours',
      'location',
      'rating',
      'loyalty',
      'schedule',
      'delivery',
      'upsellProductIds',
      'newBadgeDays',
      'tracking',
      'welcomeCoupon',
    ]) {
      expect(payload).toHaveProperty(chave);
    }
    // Agendamento desligado por padrao desde 03/10/2026 (R4, decisao do dono).
    expect(payload.schedule).toEqual({
      enabled: false,
      minLeadMinutes: 30,
      maxDays: 7,
      slotMinutes: 30,
    });
    expect(payload.delivery).toEqual({
      extraMinutes: 15,
      freeAboveCents: null,
    });
    expect(payload).not.toHaveProperty('iconUrl');
    expect(payload).not.toHaveProperty('publicStorePauseReason');
    expect(JSON.stringify(payload)).not.toContain('texto livre do gerente');
  });

  it('espalha a vitrine montada pelo servico, inclusive fulfillment.table e as capacidades', async () => {
    const vitrine = {
      build: jest.fn().mockResolvedValue({
        tenantRef: 'ref-opaca',
        network: { name: 'Rede' },
        branchLabel: 'Centro',
        tagline: null,
        contactViaWhatsApp: true,
        variants: { home: 'PROMO', product: 'PAGE', checkout: 'SINGLE' },
        banners: [],
        stories: [],
        openingHours: [],
        location: null,
        rating: null,
        loyalty: null,
        schedule: {
          enabled: false,
          minLeadMinutes: 60,
          maxDays: 2,
          slotMinutes: 60,
        },
        delivery: { extraMinutes: 10, freeAboveCents: 5_000 },
        upsellProductIds: [],
        newBadgeDays: 0,
        tracking: { showsItems: false, showsCourier: false, showsMap: false },
        welcomeCoupon: null,
        capabilities: {
          customerLogin: false,
          reviews: true,
          loyalty: false,
          branches: true,
          couponsList: true,
          table: true,
        },
        fulfillmentTable: true,
      }),
    };
    const controller = new PublicStoreController(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { get: () => undefined } as ConfigService,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      vitrine as never,
    );
    const payload = await controller.store(STORE);
    expect(payload.tenantRef).toBe('ref-opaca');
    expect(payload.fulfillment.table).toBe(true);
    expect(payload.capabilities).toMatchObject({
      reviews: true,
      branches: true,
      table: true,
    });
    expect(payload.schedule).toEqual({
      enabled: false,
      minLeadMinutes: 60,
      maxDays: 2,
      slotMinutes: 60,
    });
    expect(payload.delivery.freeAboveCents).toBe(5_000);
    // O servico recebe a linha de settings e a release resolvida.
    expect(vitrine.build).toHaveBeenCalledWith(
      STORE,
      null,
      expect.objectContaining({ PUBLIC_TABLE: false, PUBLIC_COUPON: false }),
    );
  });
});
