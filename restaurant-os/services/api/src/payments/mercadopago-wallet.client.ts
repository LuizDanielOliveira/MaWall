import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type {
  IntegrationHttpTransport,
  HttpRequest,
} from '../integrations/contracts/integration-adapter';
import type { MercadoPagoCardCredential } from './mercadopago-card.client';

export type SavedCardView = {
  id: string;
  brand: string;
  last4: string;
  expirationMonth: number;
  expirationYear: number;
  paymentMethodId: string;
  issuerId: string | null;
  securityCodeLength: number;
};
const object = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const text = (value: unknown) =>
  typeof value === 'string'
    ? value
    : typeof value === 'number'
      ? String(value)
      : '';
export const walletUnavailable = () =>
  new ServiceUnavailableException({
    code: 'CUSTOMER_CARDS_UNAVAILABLE',
    message:
      'Os cartões salvos estão indisponíveis. Use um novo cartão ou Pix.',
  });
export const invalidSavedCard = () =>
  new BadRequestException({
    code: 'CUSTOMER_CARD_INVALID',
    message:
      'Selecione novamente um cartão da sua conta e confirme o código de segurança.',
  });
const safeId = (value: string) => {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw invalidSavedCard();
  return encodeURIComponent(value);
};

/** Never log PSP bodies: customer/card responses can include excess PII. */
export class MercadoPagoWalletClient {
  readonly accountRef: string;
  readonly environment: 'sandbox' | 'production';
  constructor(
    private readonly credential: MercadoPagoCardCredential,
    private readonly http: IntegrationHttpTransport,
  ) {
    this.accountRef = credential.accountRef;
    this.environment = credential.environment;
  }
  private async request(
    method: HttpRequest['method'],
    path: string,
    body?: unknown,
    key?: string,
    allow404 = false,
  ) {
    let response;
    try {
      response = await this.http.request({
        method,
        url: `https://api.mercadopago.com${path}`,
        headers: {
          Authorization: `Bearer ${this.credential.accessToken}`,
          'Content-Type': 'application/json',
          ...(key ? { 'X-Idempotency-Key': key } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        timeoutMs: 8000,
        maxResponseBytes: 131072,
      });
    } catch {
      throw walletUnavailable();
    }
    if (allow404 && response.status === 404) return null;
    if (response.status < 200 || response.status >= 300)
      throw walletUnavailable();
    return response.body;
  }
  private ownedCustomer(value: unknown, profileId: string, email: string) {
    const row = object(value),
      metadata = object(row.metadata);
    if (
      metadata.mawall_store_customer_profile !== profileId ||
      text(row.email).toLowerCase() !== email.toLowerCase() ||
      row.live_mode !== (this.environment === 'production')
    )
      return null;
    const id = text(row.id);
    return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null;
  }
  async createCustomer(profileId: string, email: string): Promise<string> {
    try {
      const created = await this.request(
        'POST',
        '/v1/customers',
        { email, metadata: { mawall_store_customer_profile: profileId } },
        profileId,
      );
      const id = this.ownedCustomer(created, profileId, email);
      if (id) return id;
    } catch {
      /* Recover uncertain create only with our persisted, unguessable profile proof. */
    }
    const recovered = await this.recoverCustomer(profileId, email);
    if (recovered) return recovered;
    throw walletUnavailable();
  }
  /** Read-only recovery. Email alone never proves ownership of a PSP customer. */
  async recoverCustomer(
    profileId: string,
    email: string,
  ): Promise<string | null> {
    const result = object(
      await this.request(
        'GET',
        `/v1/customers/search?email=${encodeURIComponent(email)}`,
      ),
    );
    if (!Array.isArray(result.results)) throw walletUnavailable();
    const owned = new Set<string>();
    for (const row of result.results) {
      const id = this.ownedCustomer(row, profileId, email);
      if (id) owned.add(id);
    }
    // Multiple matching profiles or a truncated response require reconciliation,
    // never adoption of an arbitrary customer or a false claim of absence.
    const paging = object(result.paging);
    if (
      owned.size > 1 ||
      (typeof paging.total === 'number' && paging.total > result.results.length)
    )
      throw walletUnavailable();
    return [...owned][0] ?? null;
  }
  async assertCustomer(customerId: string, profileId: string, email: string) {
    const row = await this.request(
      'GET',
      `/v1/customers/${safeId(customerId)}`,
    );
    if (this.ownedCustomer(row, profileId, email) !== customerId)
      throw walletUnavailable();
  }
  /** Management/erasure remains possible after the optional email is removed. */
  async assertProfile(customerId: string, profileId: string) {
    const row = object(
      await this.request('GET', `/v1/customers/${safeId(customerId)}`),
    );
    if (
      text(row.id) !== customerId ||
      object(row.metadata).mawall_store_customer_profile !== profileId ||
      row.live_mode !== (this.environment === 'production')
    )
      throw walletUnavailable();
  }
  async cards(customerId: string): Promise<SavedCardView[]> {
    const value = await this.request(
      'GET',
      `/v1/customers/${safeId(customerId)}/cards`,
    );
    if (!Array.isArray(value)) throw walletUnavailable();
    return value.flatMap((entry: unknown) => {
      const row = object(entry),
        payment = object(row.payment_method),
        security = object(row.security_code),
        issuer = object(row.issuer);
      const id = text(row.id),
        last4 = text(row.last_four_digits),
        paymentMethodId = text(payment.id);
      const expirationMonth = Number(row.expiration_month),
        expirationYear = Number(row.expiration_year),
        securityCodeLength = Number(security.length);
      if (
        !/^[A-Za-z0-9_-]{1,128}$/.test(id) ||
        !/^\d{4}$/.test(last4) ||
        !/^[a-z0-9_]{2,32}$/.test(paymentMethodId) ||
        payment.payment_type_id !== 'credit_card' ||
        !Number.isInteger(expirationMonth) ||
        expirationMonth < 1 ||
        expirationMonth > 12 ||
        !Number.isInteger(expirationYear) ||
        expirationYear < 2000 ||
        ![3, 4].includes(securityCodeLength)
      )
        return [];
      return [
        {
          id,
          brand: text(payment.name) || paymentMethodId,
          last4,
          expirationMonth,
          expirationYear,
          paymentMethodId,
          issuerId: /^\d{1,16}$/.test(text(issuer.id)) ? text(issuer.id) : null,
          securityCodeLength,
        },
      ];
    });
  }
  async save(customerId: string, token: string, key: string) {
    await this.assertToken(token);
    await this.request(
      'POST',
      `/v1/customers/${safeId(customerId)}/cards`,
      { token },
      key,
    );
  }
  async remove(customerId: string, cardId: string) {
    await this.request(
      'DELETE',
      `/v1/customers/${safeId(customerId)}/cards/${safeId(cardId)}`,
      undefined,
      undefined,
      true,
    );
  }
  async eraseCustomer(customerId: string, profileId: string) {
    const value = await this.request(
      'GET',
      `/v1/customers/${safeId(customerId)}`,
      undefined,
      undefined,
      true,
    );
    if (value === null) return;
    const row = object(value);
    if (
      text(row.id) !== customerId ||
      object(row.metadata).mawall_store_customer_profile !== profileId ||
      row.live_mode !== (this.environment === 'production')
    )
      throw walletUnavailable();
    await this.request(
      'DELETE',
      `/v1/customers/${safeId(customerId)}`,
      undefined,
      undefined,
      true,
    );
  }
  async assertToken(token: string, cardId?: string) {
    const row = object(
      await this.request('GET', `/v1/card_tokens/${safeId(token)}`),
    );
    const due = Date.parse(text(row.date_due));
    if (
      text(row.id) !== token ||
      row.public_key !== this.credential.publicKey ||
      row.status !== 'active' ||
      !Number.isFinite(due) ||
      due <= Date.now() ||
      row.date_used ||
      (cardId
        ? text(row.card_id) !== cardId ||
          ![3, 4].includes(Number(row.security_code_length))
        : !!row.card_id)
    )
      throw invalidSavedCard();
  }
}
