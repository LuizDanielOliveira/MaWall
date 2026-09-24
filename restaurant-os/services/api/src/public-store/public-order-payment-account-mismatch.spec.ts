import { HttpException } from '@nestjs/common';
import {
  PAYMENT_ACCOUNT_MISMATCH_MARKER,
  PaymentAccountMismatchError,
} from '../payments/payment-account-mismatch';
import {
  PAYMENT_METHOD_UNRESOLVED_MARKER,
  PaymentMethodUnresolvedError,
} from '../payments/payment-method-unresolved';
import {
  derivedTrackingToken,
  publicOrderCardChargeOf,
  publicOrderPixChargeOf,
  PublicOrderService,
} from './public-order.service';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import type { ResolvedStore } from './public-store-resolver.service';

const STORE = {
  tenantId: 't1',
  branchId: 'b1',
  name: 'Fixture',
  slug: 'fixture',
} as ResolvedStore;
const TICKET = '5f0d3d6a-1f4d-4f7a-9d3f-5b2f0a2a9f11';
const CHARGE = 'a2c9f5b1-77aa-4b1c-9a5f-2b6b6d7c8e90';
const SECRET = 'fixture-public-token-key';

function world(
  rail: 'CARD' | 'PIX',
  terminalMismatch = false,
  ticketStatus = 'PENDING_REVIEW',
  refusal: 'ACCOUNT_MISMATCH' | 'METHOD_UNRESOLVED' = 'ACCOUNT_MISMATCH',
) {
  const failure =
    refusal === 'METHOD_UNRESOLVED'
      ? new PaymentMethodUnresolvedError()
      : new PaymentAccountMismatchError();
  const { hash, token } = derivedTrackingToken(TICKET, SECRET);
  const stored = {
    kind: 'mawall.public-order-receipt.v2',
    ticketId: TICKET,
    trackingTokenHash: hash,
    synthetic: false,
    status: 'PENDING_REVIEW',
    totalCents: 400,
    paymentChargeId: CHARGE,
  };
  const charge = {
    id: CHARGE,
    rail,
    status: terminalMismatch ? 'FAILED' : 'PENDING',
    providerChargeId: null,
    paidAt: null,
    settleError: terminalMismatch
      ? refusal === 'METHOD_UNRESOLVED'
        ? PAYMENT_METHOD_UNRESOLVED_MARKER
        : PAYMENT_ACCOUNT_MISMATCH_MARKER
      : null,
    qrText: null,
    qrImageUrl: null,
    expiresAt: new Date(Date.now() + 600_000),
  };
  const prisma = {
    paymentCharge: { findFirst: jest.fn().mockResolvedValue(charge) },
    publicOrderTicket: {
      findFirst: jest.fn().mockResolvedValue({
        trackingTokenHash: hash,
        requestFingerprint: 'f'.repeat(64),
        totalCents: 400,
        scheduledFor: null,
        status: ticketStatus,
        releasedToStoreAt: null,
      }),
    },
  };
  const charges = {
    chargeReservedCard: jest.fn().mockRejectedValue(failure),
    issueTicketPixChargeQr: jest.fn().mockRejectedValue(failure),
    assertTicketPaymentNotRefused: jest.fn().mockRejectedValue(failure),
  };
  const inbox = {
    recusarPorContaPagamentoIncompativel: jest.fn().mockResolvedValue(true),
    aceitarAutomaticamente: jest.fn(),
    recusarPorCartaoNaoAutorizado: jest.fn(),
  };
  const service = new PublicOrderService(
    prisma as never,
    {} as never,
    {} as never,
    {
      get: (key: string) =>
        ({ PUBLIC_STORE_TOKEN_SECRET: SECRET, NODE_ENV: 'test' })[key],
    } as never,
    {} as never,
    inbox as never,
    {} as never,
    charges as never,
    {} as never,
  );
  return { service, stored, prisma, charges, inbox, token };
}

async function expectTerminalRefusal(call: Promise<unknown>) {
  await expect(call).rejects.toBeInstanceOf(HttpException);
  await expect(call).rejects.toMatchObject({
    status: 422,
    response: { code: 'PUBLIC_ORDER_PAYMENT_ACCOUNT_MISMATCH' },
  });
}

describe.each(['CARD', 'PIX'] as const)('%s public payment refusal', (rail) => {
  it('returns HTTP422 only after guarded rejection and never releases food', async () => {
    const { service, stored, inbox } = world(rail);
    const receipt = await service.replayPublicReceipt(STORE, stored);
    const call =
      rail === 'PIX'
        ? service.emitirPixSeNecessario(STORE, receipt)
        : service.cobrarCartaoSeNecessario(STORE, receipt, {
            card: { token: 'fixture', paymentMethodId: 'master' },
          } as CreatePublicOrderDto);
    await expectTerminalRefusal(call);
    expect(inbox.recusarPorContaPagamentoIncompativel).toHaveBeenCalledWith(
      't1',
      'b1',
      TICKET,
      CHARGE,
    );
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('hydrates a refused replay without throwing inside the idempotency transaction', async () => {
    const { service, stored, charges, inbox, token } = world(
      rail,
      true,
      'REJECTED',
    );
    const receipt = await service.replayPublicReceipt(STORE, stored);
    expect(receipt.trackingToken).toBe(token);
    expect(inbox.recusarPorContaPagamentoIncompativel).not.toHaveBeenCalled();
    const chargeId =
      rail === 'PIX'
        ? publicOrderPixChargeOf(receipt)
        : publicOrderCardChargeOf(receipt);
    expect(chargeId).toBe(CHARGE);
    await expectTerminalRefusal(
      rail === 'PIX'
        ? service.emitirPixSeNecessario(STORE, receipt)
        : service.cobrarCartaoSeNecessario(
            STORE,
            receipt,
            {} as CreatePublicOrderDto,
          ),
    );
    expect(charges.chargeReservedCard).not.toHaveBeenCalled();
  });

  it('does not announce definitive failure when guarded ticket rejection loses a race', async () => {
    const { service, stored, inbox } = world(rail);
    const receipt = await service.replayPublicReceipt(STORE, stored);
    inbox.recusarPorContaPagamentoIncompativel.mockResolvedValue(false);
    const call =
      rail === 'PIX'
        ? service.emitirPixSeNecessario(STORE, receipt)
        : service.cobrarCartaoSeNecessario(STORE, receipt, {
            card: { token: 'fixture', paymentMethodId: 'master' },
          } as CreatePublicOrderDto);
    await expect(call).resolves.toBe(receipt);
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });
});

describe('Card method unresolved refusal', () => {
  it.each([false, true])(
    'returns HTTP422 only after guarded rejection, including replay without card (replay=%s)',
    async (replay) => {
      const { service, stored, inbox, charges, token } = world(
        'CARD',
        replay,
        replay ? 'REJECTED' : 'PENDING_REVIEW',
        'METHOD_UNRESOLVED',
      );
      const receipt = await service.replayPublicReceipt(STORE, stored);
      expect(receipt.trackingToken).toBe(token);
      expect(publicOrderCardChargeOf(receipt)).toBe(CHARGE);
      expect(inbox.recusarPorContaPagamentoIncompativel).not.toHaveBeenCalled();
      await expect(
        service.cobrarCartaoSeNecessario(
          STORE,
          receipt,
          (replay
            ? {}
            : {
                card: { token: 'fixture', paymentMethodId: 'master' },
              }) as CreatePublicOrderDto,
        ),
      ).rejects.toMatchObject({
        status: 422,
        response: { code: 'PUBLIC_ORDER_CARD_METHOD_UNRESOLVED' },
      });
      expect(inbox.recusarPorContaPagamentoIncompativel).toHaveBeenCalledWith(
        't1',
        'b1',
        TICKET,
        CHARGE,
        'METHOD_UNRESOLVED',
      );
      expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
      if (replay) expect(charges.chargeReservedCard).not.toHaveBeenCalled();
    },
  );

  it('preserves tracking when the financial guard refuses the terminal transition', async () => {
    const { service, stored, inbox } = world(
      'CARD',
      false,
      'PENDING_REVIEW',
      'METHOD_UNRESOLVED',
    );
    const receipt = await service.replayPublicReceipt(STORE, stored);
    inbox.recusarPorContaPagamentoIncompativel.mockResolvedValue(false);
    await expect(
      service.cobrarCartaoSeNecessario(STORE, receipt, {
        card: { token: 'fixture', paymentMethodId: 'visa' },
      } as CreatePublicOrderDto),
    ).resolves.toBe(receipt);
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it('does not apply the card refusal to Pix', async () => {
    const { service, stored, inbox } = world(
      'PIX',
      false,
      'PENDING_REVIEW',
      'METHOD_UNRESOLVED',
    );
    const receipt = await service.replayPublicReceipt(STORE, stored);
    await expect(service.emitirPixSeNecessario(STORE, receipt)).resolves.toBe(
      receipt,
    );
    expect(inbox.recusarPorContaPagamentoIncompativel).not.toHaveBeenCalled();
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });
});

describe('Pix unavailable after durable checkout commit', () => {
  it('returns the same tracking receipt for HTTP500, without pretending to have a QR', async () => {
    const { service, stored, inbox, charges } = world('PIX');
    const receipt = await service.replayPublicReceipt(STORE, stored);
    charges.issueTicketPixChargeQr.mockRejectedValue(new Error('HTTP500'));
    await expect(service.emitirPixSeNecessario(STORE, receipt)).resolves.toBe(
      receipt,
    );
    expect(receipt.payment).toBeUndefined();
    expect(charges.issueTicketPixChargeQr).toHaveBeenCalledTimes(1);
    expect(inbox.recusarPorContaPagamentoIncompativel).not.toHaveBeenCalled();
    expect(inbox.aceitarAutomaticamente).not.toHaveBeenCalled();
  });

  it.each(['REJECTED', 'CANCELLED', 'EXPIRED', 'ACCEPTED'])(
    'replays %s without QR as tracking only and never reissues payment',
    async (status) => {
      const { service, stored, charges, token } = world('PIX', false, status);
      const receipt = await service.replayPublicReceipt(STORE, stored);
      expect(receipt.trackingToken).toBe(token);
      expect(publicOrderPixChargeOf(receipt)).toBeNull();
      await expect(service.emitirPixSeNecessario(STORE, receipt)).resolves.toBe(
        receipt,
      );
      expect(charges.issueTicketPixChargeQr).not.toHaveBeenCalled();
    },
  );
});
