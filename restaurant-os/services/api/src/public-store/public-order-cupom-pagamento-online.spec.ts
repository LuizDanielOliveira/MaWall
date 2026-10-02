/*
 * O CUPOM CONFIRMADO NO CAMINHO DO DINHEIRO ONLINE (revisao de pagamento da
 * onda R0, achado F4, 02/10/2026).
 *
 * O cenario-alvo do dono — cliente novo, boas-vindas aplicado, pagando com Pix
 * ou cartao online — so estava provado por uma sonda do revisor FORA do
 * repositorio; `public-order-cupom.spec.ts` prova o `QUOTE_STALE` com cartao na
 * entrega e `PUBLIC_PIX_ONLINE` desligado. Este arquivo traz a sonda para
 * dentro, com o cotador, o cupom e o `PublicOrderService` REAIS, Pix e cartao
 * online LIGADOS e duble so das duas fases de reserva:
 *
 *   - token SEM o cupom que a tela confirmou → 422 `QUOTE_STALE`, nenhum
 *     ticket e NENHUMA reserva de Pix ou cartao (a recusa vem antes de tudo);
 *   - token COM o cupom + confirmado → um ticket com o desconto e UMA reserva
 *     pelo total com desconto (10.000 − 30% = 7.000);
 *   - corpo de bundle anterior (sem o campo) → o caminho de antes, uma reserva;
 *   - o campo nao muda a identidade de quem nao o manda, e o cartao continua
 *     fora da identidade do pedido.
 */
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

const STORE = {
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
} as never;

const PRODUTO = {
  id: 'produto-1',
  name: 'Burger',
  priceCents: 5_000,
  available: true,
  modifierGroups: [],
};

const CUPOM = {
  id: 'cupom-bemvindo',
  code: 'BEMVINDO10',
  type: CouponType.PERCENT,
  active: true,
  percentOff: 30,
  amountOffCents: null,
  minSubtotalCents: 0,
  startsAt: null,
  endsAt: null,
  maxRedemptions: 0,
  maxRedemptionsPerPhone: 0,
  redeemedCount: 0,
  appliesToPickup: true,
  appliesToDelivery: true,
  firstOrderOnly: true,
  isPublic: true,
  storeCustomerAccountId: null,
  rewardProductId: null,
};

function montar() {
  const coupon = {
    findFirst: jest.fn(({ where }: { where: Record<string, unknown> }) =>
      Promise.resolve(
        (where.code === undefined || where.code === CUPOM.code) &&
          (where.id === undefined || where.id === CUPOM.id)
          ? CUPOM
          : null,
      ),
    ),
    findMany: jest.fn().mockResolvedValue([]),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
  const banco = {
    coupon,
    couponRedemption: { count: jest.fn().mockResolvedValue(0) },
    // Cliente novo de verdade: nenhum ticket na conta, no telefone ou no IP.
    publicOrderTicket: { count: jest.fn().mockResolvedValue(0) },
    storeCustomerAccount: {
      findFirst: jest.fn().mockResolvedValue({
        phoneE164: '+5511988887777',
        passwordChangedAt: new Date('2026-10-01T18:24:14.000Z'),
      }),
    },
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        latitude: -23.55,
        longitude: -46.63,
        deliveryConfig: { maxKm: 10, zones: [{ maxKm: 10, feeCents: 800 }] },
      }),
    },
  };
  const config = new ConfigService({
    NODE_ENV: 'test',
    PUBLIC_STORE_TOKEN_SECRET: 'ab'.repeat(32),
    PUBLIC_STORE_ENABLED: 'true',
    PUBLIC_STOREFRONT: 'true',
    PUBLIC_PICKUP: 'true',
    PUBLIC_COUPON: 'true',
    DELIVERY_ENABLED: 'true',
    PUBLIC_DELIVERY: 'true',
    PUBLIC_PIX_ONLINE: 'true',
    PUBLIC_CARD_ONLINE: 'true',
  });
  const coupons = new CouponsService(banco as never);
  const quotes = new DeliveryQuoteService(
    banco as never,
    { route: jest.fn() } as never,
    config,
    coupons,
  );
  const criados: Array<Record<string, unknown>> = [];
  const prisma: Record<string, unknown> = {
    ...banco,
    branch: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ timezone: 'America/Sao_Paulo' }),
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
        publicOrderOnlinePixMode: PublicOrderOnlinePixMode.OFFERED,
        publicOrderPrepayAboveCents: 0,
        publicOrderAcceptsOnlineCard: true,
        publicOrderCardMaxInstallments: 12,
        publicOrderCardMinInstallmentCents: 0,
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsCardOnDelivery: true,
        publicOrderAcceptsPixOnDelivery: true,
        publicOrderPaymentFirst: false,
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
        return Promise.resolve({
          ...data,
          id: `ticket-${criados.length}`,
          status: 'PENDING_REVIEW',
        });
      }),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  prisma.$queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
  prisma.$transaction = jest
    .fn()
    .mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma));
  const reserveTicketPixCharge = jest.fn(() =>
    Promise.resolve({ id: 'pix-charge-1' }),
  );
  const reserveTicketCardCharge = jest.fn(() =>
    Promise.resolve({ chargeId: 'card-charge-1' }),
  );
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
    { reserveTicketPixCharge, reserveTicketCardCharge } as never,
    coupons,
  );
  return {
    service,
    quotes,
    criados,
    reserveTicketPixCharge,
    reserveTicketCardCharge,
  };
}

function pedido(extra: Partial<CreatePublicOrderDto>): CreatePublicOrderDto {
  return {
    clientRequestId: `req-${Math.random().toString(36).slice(2)}`,
    customerName: 'Cliente Teste',
    customerPhone: '11988887777',
    items: [{ productId: PRODUTO.id, quantity: 2 }],
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
    elapsedMs: 30_000,
    ...extra,
  };
}

const CARTAO = { token: 'tok_abcdefghijklmnop', installments: 1 } as never;

describe('cupom confirmado x Pix e cartao online (o cliente novo que paga online com o boas-vindas)', () => {
  for (const [nome, intent, card] of [
    ['PIX_ONLINE', PublicOrderPaymentIntent.PIX_ONLINE, undefined],
    ['CARD_ONLINE', PublicOrderPaymentIntent.CARD_ONLINE, CARTAO],
  ] as const) {
    it(`${nome}: token SEM o cupom confirmado -> 422 QUOTE_STALE, zero ticket, zero reserva`, async () => {
      const m = montar();
      const semCodigo = await m.quotes.quotePickup(STORE, {
        subtotalCents: 10_000,
        accountId: 'conta-nova',
      });
      let status = 0;
      let body: Record<string, unknown> = {};
      try {
        await m.service.create(
          STORE,
          pedido({
            paymentIntent: intent,
            card,
            quoteToken: semCodigo.quoteToken,
            confirmedCouponCode: 'BEMVINDO10',
          }),
          '203.0.113.7',
          'conta-nova',
        );
      } catch (error) {
        status = (error as { getStatus(): number }).getStatus();
        body = (
          error as { getResponse(): Record<string, unknown> }
        ).getResponse();
      }
      expect(status).toBe(422);
      expect(body.couponReason).toBe('QUOTE_STALE');
      expect(m.criados).toHaveLength(0);
      expect(m.reserveTicketPixCharge).not.toHaveBeenCalled();
      expect(m.reserveTicketCardCharge).not.toHaveBeenCalled();
    });

    it(`${nome}: token COM o cupom + confirmado -> 1 ticket com desconto e 1 reserva pelo total com desconto`, async () => {
      const m = montar();
      const comCodigo = await m.quotes.quotePickup(STORE, {
        couponCode: 'BEMVINDO10',
        subtotalCents: 10_000,
        accountId: 'conta-nova',
      });
      expect(comCodigo.coupon).toMatchObject({
        applied: true,
        discountCents: 3_000,
      });
      const aceito = await m.service.create(
        STORE,
        pedido({
          paymentIntent: intent,
          card,
          quoteToken: comCodigo.quoteToken,
          confirmedCouponCode: comCodigo.coupon!.code!,
        }),
        '203.0.113.7',
        'conta-nova',
      );
      expect(aceito.totalCents).toBe(7_000);
      expect(m.criados).toHaveLength(1);
      expect(m.criados[0]).toMatchObject({
        couponId: 'cupom-bemvindo',
        discountCents: 3_000,
        totalCents: 7_000,
        paymentIntent: intent,
      });
      if (intent === PublicOrderPaymentIntent.PIX_ONLINE) {
        expect(m.reserveTicketPixCharge).toHaveBeenCalledTimes(1);
        expect(m.reserveTicketPixCharge).toHaveBeenCalledWith(
          expect.objectContaining({ amountCents: 7_000 }),
        );
        expect(m.reserveTicketCardCharge).not.toHaveBeenCalled();
      } else {
        expect(m.reserveTicketCardCharge).toHaveBeenCalledTimes(1);
        expect(m.reserveTicketCardCharge).toHaveBeenCalledWith(
          expect.objectContaining({ amountCents: 7_000, installments: 1 }),
        );
        expect(m.reserveTicketPixCharge).not.toHaveBeenCalled();
      }
    });

    it(`${nome}: corpo ANTERIOR (sem o campo) -> mesmo caminho de antes, 1 reserva`, async () => {
      const m = montar();
      const comCodigo = await m.quotes.quotePickup(STORE, {
        couponCode: 'BEMVINDO10',
        subtotalCents: 10_000,
      });
      await m.service.create(
        STORE,
        pedido({
          paymentIntent: intent,
          card,
          quoteToken: comCodigo.quoteToken,
        }),
        '203.0.113.7',
      );
      expect(m.criados).toHaveLength(1);
      expect(m.criados[0]).toMatchObject({ totalCents: 7_000 });
      const reservas =
        m.reserveTicketPixCharge.mock.calls.length +
        m.reserveTicketCardCharge.mock.calls.length;
      expect(reservas).toBe(1);
    });
  }

  it('impressao digital: campo ausente == campo undefined (corpo de bundle anterior nao muda); cartao fora da identidade', () => {
    const base = pedido({ quoteToken: 'tok', clientRequestId: 'fixo-1' });
    const comUndefined = { ...base, confirmedCouponCode: undefined };
    expect(PublicOrderService.requestFingerprint(comUndefined)).toBe(
      PublicOrderService.requestFingerprint(base),
    );
    const comCampo = { ...base, confirmedCouponCode: 'BEMVINDO10' };
    const retentativaSemCartao = { ...comCampo };
    const primeiraComCartao = { ...comCampo, card: CARTAO };
    expect(PublicOrderService.requestFingerprint(primeiraComCartao)).toBe(
      PublicOrderService.requestFingerprint(retentativaSemCartao),
    );
    expect(PublicOrderService.requestFingerprint(comCampo)).not.toBe(
      PublicOrderService.requestFingerprint(base),
    );
  });
});
