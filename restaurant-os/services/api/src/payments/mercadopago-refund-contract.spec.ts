import type {
  HttpRequest,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';
import { MercadoPagoPixClient } from './mercadopago.client';

const credential = {
  accessToken: 'TEST-only-local-fixture',
  accountRef: '12345',
  environment: 'sandbox' as const,
  notificationUrl: 'https://example.invalid/payments',
};
const expected = { referenceId: 'charge-local', amountCents: 1234 };
const refundInput = {
  refundableChargeId: '123',
  amountCents: 1234,
  idempotencyKey: 'refund-intent:local-test',
};
const payment = {
  id: 123,
  collector_id: 12345,
  currency_id: 'BRL',
  external_reference: expected.referenceId,
  live_mode: false,
  transaction_amount: 12.34,
  status: 'approved',
  status_detail: 'accredited',
};
const refund = { id: 456, payment_id: 123, amount: 12.34, status: 'approved' };

function fixture(body: unknown, status = 200) {
  const calls: HttpRequest[] = [];
  const http: IntegrationHttpTransport = {
    request: (request) => {
      calls.push(request);
      return Promise.resolve({ status, body, headers: {} } as never);
    },
  };
  return { client: new MercadoPagoPixClient(credential, http), calls, http };
}

describe('Mercado Pago Pix creation receipt contract (no network)', () => {
  it.each([{ id: [null] }, { id: [''] }, { id: ['   '] }, { id: ['123'] }])(
    'rejects array identifiers before returning a Pix QR: %j',
    async ({ id }) => {
      const { client, calls } = fixture({
        ...payment,
        id,
        point_of_interaction: {
          transaction_data: { qr_code: 'fixture-pix-qr' },
        },
      });
      await expect(
        client.createPixCharge({
          ...expected,
          expiresAtIso: '2026-10-18T01:00:00Z',
          idempotencyKey: expected.referenceId,
        }),
      ).rejects.toMatchObject({
        code: 'MERCADOPAGO_CHARGE_MALFORMED',
        retryable: true,
      });
      expect(calls).toHaveLength(1);
      expect(calls[0].headers?.['X-Idempotency-Key']).toBe(
        expected.referenceId,
      );
    },
  );
});

describe('Mercado Pago refund receipt contract (no network)', () => {
  it('accepts approved receipt for the exact payment/amount with a stable key', async () => {
    const { client, calls } = fixture(refund, 201);
    await expect(client.refundPixCharge(refundInput)).resolves.toEqual({
      providerRefundId: '456',
      status: 'approved',
      refundedCents: 1234,
    });
    await client.refundPixCharge(refundInput);
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.method).toBe('POST');
      expect(call.url).toBe(
        'https://api.mercadopago.com/v1/payments/123/refunds',
      );
      expect(call.headers?.['X-Idempotency-Key']).toBe(
        refundInput.idempotencyKey,
      );
      expect(JSON.parse(String(call.body))).toEqual({ amount: 12.34 });
    }
  });

  it.each(['pending', 'in_process', 'rejected', 'unknown', null, undefined])(
    'HTTP 201 with status %s is not proof of refund',
    async (status) => {
      const { client } = fixture({ ...refund, status }, 201);
      await expect(client.refundPixCharge(refundInput)).rejects.toMatchObject({
        code: 'MERCADOPAGO_REFUND_NOT_CONFIRMED',
        retryable: true,
      });
    },
  );

  it.each([
    { payment_id: 999 },
    { payment_id: undefined },
    { payment_id: {} },
    { id: {} },
    { id: -1 },
    { id: ' 456' },
    { amount: 12.35 },
    { amount: 12.341 },
    { amount: '12.34' },
    { amount: null },
  ])('rejects mismatched/malformed approved receipt: %j', async (patch) => {
    const { client } = fixture({ ...refund, ...patch }, 201);
    await expect(client.refundPixCharge(refundInput)).rejects.toMatchObject({
      code: 'MERCADOPAGO_REFUND_MISMATCH',
      retryable: true,
    });
  });

  it('accepts string payment/refund identifiers without coercing arbitrary objects', async () => {
    const { client } = fixture({ ...refund, payment_id: '123', id: '456' });
    await expect(client.refundPixCharge(refundInput)).resolves.toMatchObject({
      providerRefundId: '456',
      refundedCents: 1234,
    });
  });
});

describe('Mercado Pago authoritative payment identity before refund', () => {
  it.each(['sandbox', 'production'] as const)(
    'validates the exact %s payment',
    async (environment) => {
      const { http } = fixture({
        ...payment,
        live_mode: environment === 'production',
      });
      const client = new MercadoPagoPixClient(
        { ...credential, environment },
        http,
      );
      await expect(
        client.consultCharge('123', expected),
      ).resolves.toMatchObject({
        providerChargeId: '123',
        paid: true,
        paidCents: 1234,
      });
    },
  );

  it.each([
    { id: 999 },
    { captured: false },
    { captured: null },
    { captured: 'true' },
    { collector_id: 67890 },
    { collector_id: undefined },
    { live_mode: true },
    { live_mode: undefined },
    { live_mode: 'false' },
    { currency_id: 'USD' },
    { currency_id: undefined },
    { external_reference: 'another-charge' },
    { external_reference: undefined },
    { transaction_amount: 12.35 },
    { transaction_amount: 12.341 },
    { transaction_amount: '12.34' },
    { transaction_amount: undefined },
  ])('rejects a divergent identity before any refund: %j', async (patch) => {
    const { client, calls } = fixture({ ...payment, ...patch });
    await expect(client.consultCharge('123', expected)).rejects.toMatchObject({
      code: 'MERCADOPAGO_REFUND_PAYMENT_UNVERIFIED',
      retryable: true,
    });
    expect(calls.map((call) => call.method)).toEqual(['GET']);
  });

  it('recognizes a fully refunded payment for replay, with its original identity', async () => {
    const { client } = fixture({
      ...payment,
      status: 'refunded',
      transaction_amount_refunded: 12.34,
    });
    await expect(client.consultCharge('123', expected)).resolves.toMatchObject({
      paid: false,
      refundedChargeId: '123',
      refundedCents: 1234,
    });
  });

  it.each([undefined, null, 12.341, 12.33])(
    'does not round incomplete/partial refund %s into success',
    async (amount) => {
      const { client } = fixture({
        ...payment,
        status: 'refunded',
        transaction_amount_refunded: amount,
      });
      await expect(client.consultCharge('123', expected)).rejects.toMatchObject(
        {
          code: 'MERCADOPAGO_REFUND_PAYMENT_UNVERIFIED',
        },
      );
    },
  );

  it('keeps the existing Pix consultation contract when no refund identity is requested', async () => {
    const { client } = fixture({ id: 123, status: 'pending' });
    await expect(client.consultCharge('123')).resolves.toMatchObject({
      paid: false,
    });
  });
});
