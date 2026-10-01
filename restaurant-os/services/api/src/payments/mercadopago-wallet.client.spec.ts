import type {
  HttpRequest,
  HttpResponse,
} from '../integrations/contracts/integration-adapter';
import { MercadoPagoWalletClient } from './mercadopago-wallet.client';

const credential = {
  accessToken: 'TEST-only-fixture',
  accountRef: 'merchant-a',
  publicKey: 'TEST-public-fixture',
  environment: 'sandbox' as const,
  notificationUrl: 'https://example.test/webhook',
};
const customer = {
  id: 'customer-a',
  email: 'ana@example.test',
  live_mode: false,
  metadata: { mawall_store_customer_profile: 'profile-a' },
};
const card = {
  id: 'card-a',
  last_four_digits: '4242',
  first_six_digits: 'never-return',
  expiration_month: 12,
  expiration_year: 2030,
  payment_method: { id: 'visa', name: 'Visa', payment_type_id: 'credit_card' },
  issuer: { id: '1' },
  security_code: { length: 3 },
  cardholder: {
    name: 'DO NOT EXPOSE',
    identification: { number: 'DO NOT EXPOSE' },
  },
};
const token = {
  id: 'token-valid-12345678',
  public_key: credential.publicKey,
  status: 'active',
  card_id: 'card-a',
  date_used: null,
  date_due: new Date(Date.now() + 86400000).toISOString(),
  security_code_length: 3,
};
function setup() {
  const request = jest.fn<Promise<HttpResponse>, [HttpRequest]>();
  return {
    request,
    client: new MercadoPagoWalletClient(credential, { request }),
  };
}
describe('MercadoPago saved-card boundary', () => {
  it('returns only the display allowlist, never provider holder/document/BIN', async () => {
    const { client, request } = setup();
    request.mockResolvedValue({ status: 200, body: [card] });
    const cards = await client.cards(customer.id);
    expect(cards).toEqual([
      {
        id: 'card-a',
        brand: 'Visa',
        last4: '4242',
        expirationMonth: 12,
        expirationYear: 2030,
        paymentMethodId: 'visa',
        issuerId: '1',
        securityCodeLength: 3,
      },
    ]);
    expect(JSON.stringify(cards)).not.toMatch(/DO NOT EXPOSE|never-return/);
  });
  it.each([
    ['wrong merchant key', { public_key: 'TEST-other' }],
    ['other card', { card_id: 'card-b' }],
    ['expired', { date_due: '2000-01-01T00:00:00Z' }],
    ['used', { date_used: '2026-01-01' }],
    ['missing CVV proof', { security_code_length: 0 }],
    ['inactive', { status: 'used' }],
    ['missing expiry', { date_due: null }],
  ])('rejects %s before payment', async (_name, delta) => {
    const { client, request } = setup();
    request.mockResolvedValue({ status: 200, body: { ...token, ...delta } });
    await expect(client.assertToken(token.id, 'card-a')).rejects.toMatchObject({
      response: { code: 'CUSTOMER_CARD_INVALID' },
    });
  });
  it('accepts a fresh CVV token only for the selected card', async () => {
    const { client, request } = setup();
    request.mockResolvedValue({ status: 200, body: token });
    await expect(
      client.assertToken(token.id, 'card-a'),
    ).resolves.toBeUndefined();
    await expect(client.assertToken(token.id)).rejects.toThrow();
  });
  it('does not adopt an existing customer by email, even when create is uncertain', async () => {
    const { client, request } = setup();
    request
      .mockRejectedValueOnce(new Error('timeout SECRET'))
      .mockResolvedValueOnce({
        status: 200,
        body: { results: [{ ...customer, metadata: {} }] },
      });
    await expect(
      client.createCustomer('profile-a', customer.email),
    ).rejects.toMatchObject({
      response: { code: 'CUSTOMER_CARDS_UNAVAILABLE' },
    });
  });
  it('recovers uncertain create by the persisted profile marker and environment', async () => {
    const { client, request } = setup();
    request
      .mockResolvedValueOnce({ status: 400, body: { code: 101 } })
      .mockResolvedValueOnce({
        status: 200,
        body: { results: [{ ...customer, live_mode: true }, customer] },
      });
    await expect(
      client.createCustomer('profile-a', customer.email),
    ).resolves.toBe('customer-a');
    expect(request.mock.calls[0]?.[0].headers?.['X-Idempotency-Key']).toBe(
      'profile-a',
    );
  });
  it('cleanup cannot delete another profile; confirmed absence converges safely', async () => {
    const { client, request } = setup();
    request.mockResolvedValueOnce({
      status: 200,
      body: {
        ...customer,
        metadata: { mawall_store_customer_profile: 'foreign' },
      },
    });
    await expect(
      client.eraseCustomer(customer.id, 'profile-a'),
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
    request.mockResolvedValueOnce({ status: 404, body: {} });
    await expect(
      client.eraseCustomer(customer.id, 'profile-a'),
    ).resolves.toBeUndefined();
  });
  it('management without the optional email still requires the exact profile and environment', async () => {
    const { client, request } = setup();
    request.mockResolvedValueOnce({ status: 200, body: customer });
    await expect(
      client.assertProfile(customer.id, 'profile-a'),
    ).resolves.toBeUndefined();
    for (const delta of [
      { id: 'other-customer' },
      { metadata: {} },
      { live_mode: true },
    ]) {
      request.mockResolvedValueOnce({
        status: 200,
        body: { ...customer, ...delta },
      });
      await expect(
        client.assertProfile(customer.id, 'profile-a'),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CARDS_UNAVAILABLE' },
      });
    }
    expect(request.mock.calls.every(([call]) => call.method === 'GET')).toBe(
      true,
    );
  });
  it('recovery is read-only and needs profile, email and environment proof', async () => {
    const { client, request } = setup();
    request.mockResolvedValueOnce({
      status: 200,
      body: {
        results: [
          { ...customer, metadata: {} },
          { ...customer, live_mode: true },
          { ...customer, email: 'another@example.test' },
          customer,
        ],
        paging: { total: 4 },
      },
    });
    await expect(
      client.recoverCustomer('profile-a', customer.email),
    ).resolves.toBe(customer.id);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]?.[0]).toMatchObject({
      method: 'GET',
      url: 'https://api.mercadopago.com/v1/customers/search?email=ana%40example.test',
    });
    request.mockResolvedValueOnce({ status: 200, body: { results: [] } });
    await expect(
      client.recoverCustomer('profile-a', customer.email),
    ).resolves.toBeNull();
    expect(request.mock.calls.every(([call]) => call.method === 'GET')).toBe(
      true,
    );
  });
  it.each([
    { results: [customer, { ...customer, id: 'customer-duplicate' }] },
    { results: [customer], paging: { total: 2 } },
    { results: null },
  ])(
    'never chooses an arbitrary or incomplete recovery result %#',
    async (body) => {
      const { client, request } = setup();
      request.mockResolvedValue({ status: 200, body });
      await expect(
        client.recoverCustomer('profile-a', customer.email),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_CARDS_UNAVAILABLE' },
      });
      expect(request).toHaveBeenCalledTimes(1);
    },
  );
  it('deletes only after proof and rejects path injection before transport', async () => {
    const { client, request } = setup();
    request
      .mockResolvedValueOnce({ status: 200, body: customer })
      .mockResolvedValueOnce({ status: 200, body: {} });
    await client.eraseCustomer(customer.id, 'profile-a');
    expect(request.mock.calls[1]?.[0]).toMatchObject({
      method: 'DELETE',
      url: 'https://api.mercadopago.com/v1/customers/customer-a',
    });
    await expect(client.remove(customer.id, '../foreign')).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('network and provider errors never echo the response body or secret', async () => {
    const { client, request } = setup();
    request.mockResolvedValue({
      status: 500,
      body: { token: 'SECRET', email: customer.email },
    });
    let error: unknown;
    try {
      await client.cards(customer.id);
    } catch (value) {
      error = value;
    }
    expect(String(error)).not.toMatch(/SECRET|ana@example/);
  });
});
