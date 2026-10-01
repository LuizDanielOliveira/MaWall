import { PUBLIC_READ, publicRequest, ShopError } from './api.ts';
import { ENDPOINT_TIMEOUT_MS } from './http-contract.ts';

export type SavedCard = { id: string; brand: string; last4: string; expirationMonth: number; expirationYear: number; paymentMethodId: string; issuerId: string | null; securityCodeLength: number };
/** Availability allows enrollment/payment; existing cards may remain removable when disabled. */
export type Wallet = { available: boolean; reason?: 'DISABLED' | 'EMAIL_VERIFICATION_REQUIRED' | 'PROVIDER_UNAVAILABLE'; cards: SavedCard[] };
export function parseWallet(value: unknown): Wallet {
  if (!value || typeof value !== 'object') throw new TypeError('wallet:object');
  const row = value as Record<string, unknown>;
  if (typeof row.available !== 'boolean' || !Array.isArray(row.cards) || row.cards.length > 50 || (row.reason !== undefined && !['DISABLED', 'EMAIL_VERIFICATION_REQUIRED', 'PROVIDER_UNAVAILABLE'].includes(String(row.reason)))) throw new TypeError('wallet:envelope');
  const cards = row.cards.map((value: unknown) => {
    if (!value || typeof value !== 'object') throw new TypeError('wallet:card');
    const card = value as SavedCard;
    if (!['id', 'brand', 'paymentMethodId'].every(key => typeof card[key as keyof SavedCard] === 'string' && String(card[key as keyof SavedCard]).length > 0 && String(card[key as keyof SavedCard]).length <= 128) || !/^\d{4}$/.test(card.last4) || !Number.isInteger(card.expirationMonth) || card.expirationMonth < 1 || card.expirationMonth > 12 || !Number.isInteger(card.expirationYear) || card.expirationYear < 2000 || card.expirationYear > 2200 || ![3, 4].includes(card.securityCodeLength) || (card.issuerId != null && typeof card.issuerId !== 'string')) throw new TypeError('wallet:card-fields');
    return { id: card.id, brand: card.brand, last4: card.last4, expirationMonth: card.expirationMonth, expirationYear: card.expirationYear, paymentMethodId: card.paymentMethodId, issuerId: card.issuerId ?? null, securityCodeLength: card.securityCodeLength };
  });
  if (new Set(cards.map(card => card.id)).size !== cards.length) throw new TypeError('wallet:duplicate');
  return { available: row.available, ...(row.reason ? { reason: row.reason as Wallet['reason'] } : {}), cards };
}
const path = (slug: string) => `/s/${encodeURIComponent(slug)}/me/cards`;
const headers = (proof: string, key?: string) => ({ Authorization: `Bearer ${proof}`, ...(key ? { 'Idempotency-Key': key } : {}) });
const schema = { id: 'customer.wallet', parse: parseWallet };
const command = { retry: false, timeoutMs: ENDPOINT_TIMEOUT_MS.command } as const;
export const apiWallet = {
  list: (slug: string, proof: string) => publicRequest(path(slug), { headers: headers(proof), cache: 'no-store' }, { ...PUBLIC_READ, schema }),
  save: (slug: string, proof: string, token: string, key: string) => publicRequest(path(slug), { method: 'POST', headers: headers(proof, key), body: JSON.stringify({ token, consent: true }) }, { ...command, schema }),
  remove: (slug: string, proof: string, id: string, key: string) => publicRequest(`${path(slug)}/${encodeURIComponent(id)}`, { method: 'DELETE', headers: headers(proof, key) }, command),
};
export const walletUnavailable = (reason?: Wallet['reason']) => reason === 'EMAIL_VERIFICATION_REQUIRED' ? 'Confirme o e-mail em Acesso e recuperação para salvar cartões.' : reason === 'PROVIDER_UNAVAILABLE' ? 'Não foi possível consultar seus cartões agora. Tente novamente.' : 'Esta loja ainda não habilitou cartões salvos. Você pode usar um cartão novo ao finalizar o pedido.';

/** Only these pre-save verdicts prove no card was stored. A provider 503 is uncertain. */
export function walletSaveRejection(error: unknown): string | null {
  if (!(error instanceof ShopError) || error.status !== 400) return null;
  switch (error.code) {
    case 'CUSTOMER_CARD_INVALID': return 'Não foi possível salvar este cartão. Confira os dados ou escolha outro cartão.';
    case 'CUSTOMER_CARD_CONSENT_REQUIRED': return 'Confirme se deseja salvar o cartão antes de tentar novamente.';
    case 'CUSTOMER_CARD_LIMIT': return 'Sua conta já tem 5 cartões. Remova um em Formas de pagamento ou continue sem salvar.';
    case 'CUSTOMER_CARD_EMAIL_VERIFICATION_REQUIRED': return 'Confirme seu e-mail para salvar cartões. Você pode continuar esta compra sem salvar.';
    default: return null;
  }
}
