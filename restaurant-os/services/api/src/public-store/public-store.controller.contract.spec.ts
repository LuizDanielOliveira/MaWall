import { HEADERS_METADATA } from '@nestjs/common/constants';
import type { ConfigService } from '@nestjs/config';
import { PublicOrderPaymentIntent } from '@prisma/client';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import { handlerOf } from '../testing/controller-metadata';
import { PublicStoreController } from './public-store.controller';
import type { ResolvedStore } from './public-store-resolver.service';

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

function buildController(releaseOverrides: Record<string, unknown> = {}) {
  const runTransactional = jest.fn().mockResolvedValue({ accepted: true });
  const orders = {
    create: jest.fn(),
    serializePublicReceipt: jest
      .fn()
      .mockReturnValue({ kind: 'reduced', ticketId: 'ticket-1' }),
    replayPublicReceipt: jest.fn().mockResolvedValue({ replayed: true }),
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
        ...releaseOverrides,
      };
      return values[key];
    },
  } as ConfigService;
  const controller = new PublicStoreController(
    {} as never,
    orders as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    config,
    { runTransactional } as never,
  );
  return { controller, orders, runTransactional };
}

describe('PublicStoreController PUB-01 contracts', () => {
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

  it('recusa antes do journal quando Idempotency-Key difere do UUID do corpo', () => {
    const { controller, runTransactional } = buildController();

    expect(() =>
      controller.create(
        STORE,
        request(),
        '203.0.113.7',
        'f2d0b335-91ad-4243-befe-09ecdbd069e0',
      ),
    ).toThrow('Idempotency-Key deve ser igual');
    expect(runTransactional).not.toHaveBeenCalled();
  });

  it('recusa retirada antes do journal quando PUBLIC_PICKUP esta desligada', () => {
    const { controller, orders, runTransactional } = buildController({
      PUBLIC_PICKUP: 'false',
    });

    expect(() =>
      controller.create(STORE, request(), '203.0.113.7', REQUEST_ID),
    ).toThrow('Retirada indisponivel');
    expect(runTransactional).not.toHaveBeenCalled();
    expect(orders.create).not.toHaveBeenCalled();
  });

  it.each([
    [
      'delivery',
      { ...request(), fulfillment: 'DELIVERY' as const },
      'Entrega indisponivel',
    ],
    [
      'Pix online',
      {
        ...request(),
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
      },
      'Pix online indisponivel',
    ],
  ])(
    'perfil beta de producao recusa %s antes do journal e do servico',
    (_name, body, message) => {
      const { controller, orders, runTransactional } = buildController({
        NODE_ENV: 'production',
      });

      expect(() =>
        controller.create(STORE, body, '203.0.113.7', REQUEST_ID),
      ).toThrow(message);
      expect(runTransactional).not.toHaveBeenCalled();
      expect(orders.create).not.toHaveBeenCalled();
    },
  );

  it('publica somente pickup e Pix efetivamente habilitados no payload', async () => {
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
    );

    const payload = await controller.store(STORE);

    expect(payload.fulfillment).toEqual({ pickup: true, delivery: false });
    expect(payload.capabilities).toEqual({ coupon: false, addressMap: false });
    expect(payload.onlinePayment).toEqual({
      pix: 'disabled',
      requiredAboveCents: 12_000,
    });
    /*
     * O VALE ATRAVESSA SEM PASSAR POR CAPACIDADE DE RELEASE.
     *
     * Este `true` no meio de um payload onde pickup, delivery, cupom, mapa e
     * Pix estao todos desligados pela release e a afirmacao inteira: o vale nao
     * tem kill switch global porque nao ha dinheiro nosso em transito nem
     * integracao externa a certificar — e a mesma maquininha que ja sai com o
     * entregador para o cartao. Quem decide e SO a filial.
     */
    expect(payload.onDeliveryPayment).toEqual({ voucher: true });
  });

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
        { issueCartSession: jest.fn().mockReturnValue('cart-session') } as never,
        prisma as never,
        {} as never,
        {} as never,
        {} as never,
        { get: () => undefined } as ConfigService,
      );

      const payload = await controller.store(STORE);

      expect(payload.onDeliveryPayment).toEqual({ voucher: false });
    }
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
