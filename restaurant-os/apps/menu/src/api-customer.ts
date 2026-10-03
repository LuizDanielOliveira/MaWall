import { PUBLIC_READ, publicRequest, sealCardIntoSnapshot, ShopError, type QuoteRequest, type SealedCard } from './api.ts';
import { orderResponseV1, quoteResponseV1 } from './public-response-schemas.ts';
import { ENDPOINT_TIMEOUT_MS } from './http-contract.ts';
import { verifyOrderTransaction, type ReplayOrderTransaction } from './state/public-order-transaction.ts';
import { sealCaptchaIntoBody } from './state/turnstile.ts';
import { isCustomerContextRef } from './state/customer-context.ts';
import type { HistoryLine } from './state/order-history.ts';
import { customerSessionRequest } from './customer-session-request.ts';
export { isCustomerContextRef } from './state/customer-context.ts';

export type CustomerAddress = { id: string; label: string; postalCode: string; street: string; number: string; complement: string | null; district: string; city: string; state: string; reference: string | null; precision: string };
export type CustomerProfile = {
  customerContextRef: string; name: string | null; phoneMasked: string; since: string; preferredBranchSlug: string | null;
  loyalty: { points: number; level: string | null; nextReward: { name: string; costPoints: number } | null } | null;
  addresses: CustomerAddress[];
  phone?: string;
  marketingOptIn?: boolean;
  /**
   * O opt-in de novidades PODE SER USADO? (decisao D5 do dono, 02/10/2026.)
   * `false` enquanto o telefone nao foi verificado: a escolha fica gravada,
   * mas quem digitou um numero que nao e dele nao consente em nome do dono do
   * numero. Ausente = API anterior a esta frente; a tela nao afirma nada.
   */
  marketingOptInUsable?: boolean;
  recoveryEmailVerified?: boolean;
  recoveryEmailMasked?: string | null;
  /** A conta tem senha: "Excluir minha conta" pede a senha atual (seguranca da R1+R2, m1). */
  hasPassword?: boolean;
  /** A senha atual veio de um link de "redefinir acesso" da loja (M2). ISO. */
  passwordResetByStoreAt?: string;
};
export type CustomerSession = CustomerProfile & { token: string; sessionExpiresAt?: string; persistent?: boolean; csrfToken?: string; recoveryEmailDelivery?: 'SENT' | 'UNAVAILABLE' | 'FAILED' };
export type CustomerOrder = { trackingToken: string | null; branchSlug: string | null; branchLabel: string | null; displayCode: string | null; placedAt: string; totalCents: number; fulfillment: 'PICKUP' | 'DELIVERY' | 'TABLE'; serviceMode: 'TABLE' | null; itemsText: string; journeyStep: string; rating: number | null; lines?: HistoryLine[] | null };
const rowOf = (value: unknown): Record<string, unknown> => { if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('customer:object'); return value as Record<string, unknown>; };
const textOf = (value: unknown, limit = 2048): string => { if (typeof value !== 'string' || value.length > limit) throw new TypeError('customer:text'); return value; };
const nullableText = (value: unknown, limit = 2048): string | null => value == null ? null : textOf(value, limit);
function identity(value: unknown) {
  const row = rowOf(value); if (!isCustomerContextRef(row.customerContextRef)) throw new TypeError('customer:identity');
  const since = textOf(row.since, 40); if (!Number.isFinite(Date.parse(since))) throw new TypeError('customer:since');
  return { customerContextRef: row.customerContextRef, name: nullableText(row.name, 60), phoneMasked: textOf(row.phoneMasked, 32), since };
}
export function parseCustomerAddress(value: unknown): CustomerAddress {
  const row = rowOf(value);
  return { id: textOf(row.id, 64), label: textOf(row.label, 24), postalCode: textOf(row.postalCode, 9), street: textOf(row.street), number: textOf(row.number, 40), complement: nullableText(row.complement), district: textOf(row.district), city: textOf(row.city), state: textOf(row.state, 8), reference: nullableText(row.reference), precision: textOf(row.precision, 40) };
}
export function parseCustomerProfile(value: unknown): CustomerProfile {
  const row = rowOf(value); const base = identity(value);
  if (!Array.isArray(row.addresses) || row.addresses.length > 5) throw new TypeError('customer:addresses');
  let loyalty: CustomerProfile['loyalty'] = null;
  if (row.loyalty) {
    const summary = rowOf(row.loyalty); if (!Number.isSafeInteger(summary.points) || (summary.points as number) < 0) throw new TypeError('customer:points');
    let nextReward = null;
    if (summary.nextReward) { const reward = rowOf(summary.nextReward); if (!Number.isSafeInteger(reward.costPoints) || (reward.costPoints as number) < 0) throw new TypeError('customer:reward'); nextReward = { name: textOf(reward.name), costPoints: reward.costPoints as number }; }
    loyalty = { points: summary.points as number, level: nullableText(summary.level), nextReward };
  }
  if (row.marketingOptIn !== undefined && typeof row.marketingOptIn !== "boolean") throw new TypeError("customer:marketing");
  if (row.recoveryEmailVerified !== undefined && typeof row.recoveryEmailVerified !== 'boolean') throw new TypeError('customer:recovery-email');
  if (row.marketingOptInUsable !== undefined && typeof row.marketingOptInUsable !== 'boolean') throw new TypeError('customer:marketing-usable');
  return { ...base, preferredBranchSlug: nullableText(row.preferredBranchSlug, 64), loyalty, addresses: row.addresses.map(parseCustomerAddress),
    ...(row.marketingOptIn !== undefined ? { marketingOptIn: row.marketingOptIn as boolean } : {}),
    ...(row.marketingOptInUsable !== undefined ? { marketingOptInUsable: row.marketingOptInUsable as boolean } : {}),
    ...(row.phone !== undefined ? { phone: /^\+[1-9]\d{7,14}$/.test(textOf(row.phone, 16)) ? row.phone as string : (() => { throw new TypeError("customer:phone"); })() } : {}),
    ...(row.recoveryEmailVerified !== undefined ? { recoveryEmailVerified: row.recoveryEmailVerified } : {}),
    ...(row.recoveryEmailMasked !== undefined ? { recoveryEmailMasked: nullableText(row.recoveryEmailMasked, 320) } : {}),
    ...(row.hasPassword === true ? { hasPassword: true } : {}),
    ...(typeof row.passwordResetByStoreAt == 'string' && Date.parse(row.passwordResetByStoreAt) ? { passwordResetByStoreAt: row.passwordResetByStoreAt } : {}) };
}
function parseCustomerSession(value: unknown): CustomerSession {
  const row = rowOf(value); const token = textOf(row.sessionToken, 2048); if (token.length < 20) throw new TypeError('customer:token');
  let persistent: Pick<CustomerSession, 'persistent' | 'sessionExpiresAt' | 'csrfToken'> = {};
  if (row.persistent !== undefined) {
    if (row.persistent !== true || typeof row.sessionExpiresAt !== 'string' || !Number.isFinite(Date.parse(row.sessionExpiresAt)) || typeof row.csrfToken !== 'string' || !/^[A-Za-z0-9._~-]{20,2048}$/.test(row.csrfToken)) throw new TypeError('customer:persistent-session');
    persistent = { persistent: true, sessionExpiresAt: row.sessionExpiresAt, csrfToken: row.csrfToken };
  }
  if (row.recoveryEmailVerified !== undefined && typeof row.recoveryEmailVerified !== 'boolean') throw new TypeError('customer:recovery-email');
  if (row.recoveryEmailDelivery !== undefined && !['SENT', 'UNAVAILABLE', 'FAILED'].includes(String(row.recoveryEmailDelivery))) throw new TypeError('customer:mail-delivery');
  return { token, ...identity(row.account), ...persistent, preferredBranchSlug: null, loyalty: null, addresses: [],
    ...(row.recoveryEmailVerified !== undefined ? { recoveryEmailVerified: row.recoveryEmailVerified as boolean } : {}),
    ...(row.recoveryEmailDelivery !== undefined ? { recoveryEmailDelivery: row.recoveryEmailDelivery as CustomerSession['recoveryEmailDelivery'] } : {}) };
}
function parseOrderLines(value: unknown): HistoryLine[] | null {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) throw new TypeError('customer:order-lines');
  const identifier = (value: unknown) => { const id = textOf(value, 64); if (!id.trim()) throw new TypeError('customer:order-item-id'); return id; };
  const quantity = (value: unknown, max: number) => { if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > max) throw new TypeError('customer:order-quantity'); return value as number; };
  return value.map(value => {
    const line = rowOf(value);
    if (!Array.isArray(line.modifiers) || line.modifiers.length > 20) throw new TypeError('customer:order-modifiers');
    const modifiers = line.modifiers.map(value => { const choice = rowOf(value); return { modifierId: identifier(choice.modifierId), quantity: quantity(choice.quantity, 10) }; });
    if (new Set(modifiers.map(choice => choice.modifierId)).size !== modifiers.length) throw new TypeError('customer:order-modifiers');
    return { productId: identifier(line.productId), name: textOf(line.name, 240), quantity: quantity(line.quantity, 20), note: nullableText(line.note, 280), modifiers };
  });
}
export function parseCustomerOrders(value: unknown): CustomerOrder[] {
  const rows = rowOf(value).orders; if (!Array.isArray(rows) || rows.length > 20) throw new TypeError('customer:orders');
  return rows.map(value => { const row = rowOf(value); if (!Number.isSafeInteger(row.totalCents) || (row.totalCents as number) < 0 || !['PICKUP', 'DELIVERY', 'TABLE'].includes(String(row.fulfillment))) throw new TypeError('customer:order');
    const placedAt = textOf(row.placedAt, 40); if (!Number.isFinite(Date.parse(placedAt))) throw new TypeError('customer:order-date');
    return { trackingToken: nullableText(row.trackingToken), branchSlug: nullableText(row.branchSlug, 64), branchLabel: nullableText(row.branchLabel), displayCode: nullableText(row.displayCode), placedAt, totalCents: row.totalCents as number, fulfillment: row.fulfillment as CustomerOrder['fulfillment'], serviceMode: row.serviceMode === 'TABLE' ? 'TABLE' : null, itemsText: textOf(row.itemsText, 8000), journeyStep: textOf(row.journeyStep, 40), rating: typeof row.rating === 'number' && Number.isInteger(row.rating) && row.rating >= 1 && row.rating <= 5 ? row.rating : null,
      ...(row.lines !== undefined ? { lines: parseOrderLines(row.lines) } : {}) };
  });
}
const path = (slug: string, tail: string) => `/s/${encodeURIComponent(slug)}${tail}`;
const authorization = (token: string) => ({ Authorization: `Bearer ${token}` });
const mutation = { retry: false, timeoutMs: ENDPOINT_TIMEOUT_MS.command } as const;
export const apiCustomer = {
  registerPassword: (slug: string, data: { name?: string; phone: string; email?: string; password: string; privacyNoticeVersion?: string; privacyNoticePresentedVersion?: string; marketingOptIn: boolean; captchaToken: string }) => customerSessionRequest(path(slug, '/auth/password/register'), { method: 'POST', body: JSON.stringify(data) }, { schema: { id: 'customer.password-register', parse: parseCustomerSession } }),
  loginPassword: (slug: string, phone: string, password: string, captchaToken: string) => customerSessionRequest(path(slug, '/auth/password/login'), { method: 'POST', body: JSON.stringify({ phone, password, captchaToken }) }, { schema: { id: 'customer.password-login', parse: parseCustomerSession } }),
  refreshSession: (slug: string, csrfToken: string, signal?: AbortSignal) => customerSessionRequest(path(slug, '/auth/session/refresh'), { method: 'POST', headers: { 'x-customer-csrf': csrfToken }, body: '{}' }, { signal, schema: { id: 'customer.session-refresh', parse: parseCustomerSession } }),
  logoutSession: (slug: string, csrfToken: string) => customerSessionRequest<void>(path(slug, '/auth/session/logout'), { method: 'POST', headers: { 'x-customer-csrf': csrfToken }, body: '{}' }),
  forgotPassword: (slug: string, phone: string, captchaToken: string) => publicRequest(path(slug, '/auth/password/forgot'), { method: 'POST', body: JSON.stringify({ phone, captchaToken }) }, mutation),
  resetPassword: (slug: string, token: string, password: string) => publicRequest<void>(path(slug, '/auth/password/reset'), { method: 'POST', body: JSON.stringify({ token, password }) }, mutation),
  verifyEmail: (slug: string, token: string) => publicRequest<void>(path(slug, '/auth/email/verify'), { method: 'POST', body: JSON.stringify({ token }) }, mutation),
  addRecoveryEmail: (slug: string, token: string, email: string, password: string) => publicRequest(path(slug, '/auth/email/add'), { method: 'POST', headers: authorization(token), body: JSON.stringify({ email, password }) }, { ...mutation, schema: { id: 'customer.email-add', parse(value: unknown) { const row = rowOf(value); if (row.accepted !== true || row.delivery !== undefined && !['SENT', 'UNAVAILABLE', 'FAILED'].includes(String(row.delivery))) throw new TypeError('customer:mail-delivery'); return { delivery: row.delivery as 'SENT' | 'UNAVAILABLE' | 'FAILED' | undefined }; } } }),
  resendEmail: (slug: string, token: string) => publicRequest(path(slug, '/auth/email/resend'), { method: 'POST', headers: authorization(token), body: '{}' }, { ...mutation, schema: { id: 'customer.email-delivery', parse(value: unknown) { const row = rowOf(value); if (row.accepted !== true || !['SENT', 'UNAVAILABLE', 'FAILED'].includes(String(row.delivery))) throw new TypeError('customer:mail-delivery'); return { delivery: row.delivery as 'SENT' | 'UNAVAILABLE' | 'FAILED' }; } } }),
  requestOtp: (slug: string, phone: string, captchaToken: string) => publicRequest(path(slug, '/auth/otp/request'), { method: 'POST', body: JSON.stringify({ phone, captchaToken }) }, { ...mutation, schema: { id: 'customer.challenge', parse(value: unknown) { const row = rowOf(value); const challengeId = textOf(row.challengeId, 36); if (!/^[a-f0-9-]{36}$/i.test(challengeId) || !Number.isFinite(row.resendAfterSeconds)) throw new TypeError('customer:challenge'); return { challengeId, resendAfterSeconds: Math.max(30, Math.min(600, row.resendAfterSeconds as number)) }; } } }),
  verifyOtp: (slug: string, challengeId: string, code: string, privacyNoticeVersion?: string, previousToken?: string) => publicRequest(path(slug, '/auth/otp/verify'), { method: 'POST', headers: previousToken ? authorization(previousToken) : undefined, body: JSON.stringify({ challengeId, code, privacyNoticeVersion }) }, { ...mutation, schema: { id: 'customer.verify', parse(value: unknown) { const row = rowOf(value); const token = textOf(row.sessionToken, 2048); if (token.length < 20) throw new TypeError('customer:token'); return { token, ...identity(row.account), preferredBranchSlug: null, loyalty: null, addresses: [] } as CustomerSession; } } }),
  me: (slug: string, token: string, signal?: AbortSignal) => publicRequest(path(slug, '/me'), { headers: authorization(token), cache: 'no-store' }, { ...PUBLIC_READ, signal, schema: { id: 'customer.me', parse: parseCustomerProfile } }),
  orders: (slug: string, token: string, signal?: AbortSignal) => publicRequest(path(slug, '/me/orders'), { headers: authorization(token), cache: 'no-store' }, { ...PUBLIC_READ, signal, schema: { id: 'customer.orders', parse: parseCustomerOrders } }),
  async update(slug: string, token: string, data: { name?: string; preferredBranchSlug?: string | null; marketingOptIn?: boolean }, key: string) { await publicRequest(path(slug, '/me'), { method: 'PUT', headers: { ...authorization(token), 'Idempotency-Key': key }, body: JSON.stringify(data) }, mutation); return this.me(slug, token); },
  /**
   * EXCLUIR MINHA CONTA (contrato c2, 02/10/2026): a mesma eliminacao LGPD que
   * o painel ja tinha, pedida pela propria pessoa, com o Bearer da sessao como
   * as outras rotas `/me`. A confirmacao digitada viaja no corpo — o servidor
   * a confere de novo, para que um toque perdido nunca apague uma conta.
   *
   * `POST /me/erase` SEM Idempotency-Key, como a API declarou (integracao
   * R1/R2): a idempotencia e do proprio protocolo — a lapide e um CAS e a
   * segunda chamada encontra a sessao ja revogada (401). Um recibo HTTP
   * guardaria a resposta de uma conta que deixou de existir.
   *
   * A palavra que viaja e a DIGITADA, e a conta de senha manda a senha atual
   * (revisao de seguranca da R1+R2, m1): com uma constante aqui, a conferencia
   * do servidor nao protegia de nada que a tela nao protegesse.
   */
  eraseAccount: (slug: string, token: string, confirmation: string, password?: string) => publicRequest<void>(path(slug, '/me/erase'), { method: 'POST', headers: authorization(token), body: JSON.stringify({ confirmation, password }) }, mutation),
  logout: (slug: string, token: string) => publicRequest<void>(path(slug, '/auth/logout'), { method: 'POST', headers: authorization(token) }, mutation),
  address: (slug: string, token: string, id: string) => publicRequest(path(slug, `/me/addresses/${encodeURIComponent(id)}`), { headers: authorization(token), cache: 'no-store' }, { ...PUBLIC_READ, schema: { id: 'customer.address', parse: parseCustomerAddress } }),
  saveAddress: (slug: string, token: string, label: string, quoteToken: string, key: string) => publicRequest(path(slug, '/me/addresses'), { method: 'PUT', headers: { ...authorization(token), 'Idempotency-Key': key }, body: JSON.stringify({ label, quoteToken }) }, mutation),
  updateAddress: (slug: string, token: string, id: string, label: string, quoteToken: string, key: string) => publicRequest(path(slug, `/me/addresses/${encodeURIComponent(id)}`), { method: 'PUT', headers: { ...authorization(token), 'Idempotency-Key': key }, body: JSON.stringify({ label, quoteToken }) }, { ...mutation, schema: { id: 'customer.address-update', parse: parseCustomerProfile } }),
  deleteAddress: (slug: string, token: string, id: string, key: string) => publicRequest(path(slug, `/me/addresses/${encodeURIComponent(id)}`), { method: 'DELETE', headers: { ...authorization(token), 'Idempotency-Key': key } }, mutation),
  quote(slug: string, account: Pick<CustomerSession, 'token' | 'customerContextRef'>, payload: QuoteRequest) {
    const { previousQuoteToken, ...address } = payload;
    return publicRequest(path(slug, '/quote'), { method: 'POST', headers: { ...authorization(account.token), 'x-public-order-protocol': 'v5' }, body: JSON.stringify({ ...address, quoteToken: previousQuoteToken, orderProtocol: 'v5', customerContextRef: account.customerContextRef }) }, { ...mutation, schema: quoteResponseV1 });
  },
  async placeSnapshot(slug: string, account: Pick<CustomerSession, 'token' | 'customerContextRef'> | null, transaction: ReplayOrderTransaction, card?: SealedCard | null, captchaToken?: string | null) {
    const snapshot = JSON.parse(transaction.snapshot) as { customerContextRef?: unknown; orderProtocol?: unknown };
    if (!account || snapshot.orderProtocol !== 'v5' || !isCustomerContextRef(snapshot.customerContextRef) || snapshot.customerContextRef !== account.customerContextRef) throw new ShopError(401, 'Entre novamente na mesma conta para recuperar este pedido.', null, 'validation', 'CUSTOMER_SESSION_REQUIRED');
    if (transaction.outcome.attempts < 1 || !(await verifyOrderTransaction(transaction))) throw new TypeError('customer:journal');
    return publicRequest(path(slug, '/orders'), { method: 'POST', headers: { ...authorization(account.token), 'x-public-order-protocol': 'v5', 'Idempotency-Key': transaction.key }, body: sealCaptchaIntoBody(sealCardIntoSnapshot(transaction.snapshot, card), captchaToken) }, { ...mutation, schema: orderResponseV1 });
  },
};
