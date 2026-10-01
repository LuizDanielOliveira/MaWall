import { newClientRequestId } from '../api.ts';
import type { MemoryStore } from './customer.ts';

export type LoyaltyCommand = { rewardId: string; key: string; createdAt: number };
const storage = (): MemoryStore => sessionStorage;
const keyOf = (scope: string) => `shop:loyalty-command:v1:${scope}`;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The token and contact details never enter this retry journal. */
export function readLoyaltyCommand(scope: string, store: MemoryStore = storage()): LoyaltyCommand | null {
  const raw = store.getItem(keyOf(scope)); if (!raw) return null;
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== 'object') throw new TypeError('loyalty:command');
  const command = value as LoyaltyCommand;
  if (typeof command.rewardId !== 'string' || !command.rewardId || command.rewardId.length > 64 || !uuid.test(command.key) || !Number.isSafeInteger(command.createdAt) || command.createdAt <= 0) throw new TypeError('loyalty:command');
  return { rewardId: command.rewardId, key: command.key, createdAt: command.createdAt };
}
/** Keep the old command until its outcome is known; another reward cannot replace it. */
export function prepareLoyaltyCommand(scope: string, rewardId: string, store: MemoryStore = storage(), now = Date.now()): LoyaltyCommand {
  const previous = readLoyaltyCommand(scope, store);
  if (previous) { if (previous.rewardId !== rewardId) throw new Error('loyalty:pending'); return previous; }
  const command = { rewardId, key: newClientRequestId(), createdAt: now };
  store.setItem(keyOf(scope), JSON.stringify(command));
  if (readLoyaltyCommand(scope, store)?.key !== command.key) throw new Error('loyalty:storage');
  return command;
}
/** A server key lives 24h. An older unknown command needs review, never an automatic replay. */
export function canRetryLoyaltyCommand(command: LoyaltyCommand, now = Date.now()): boolean { return command.createdAt <= now && now - command.createdAt < 23 * 60 * 60_000; }
export function clearLoyaltyCommand(scope: string, key: string, store: MemoryStore = storage()): void {
  if (readLoyaltyCommand(scope, store)?.key !== key) return;
  store.removeItem(keyOf(scope));
  if (readLoyaltyCommand(scope, store)?.key === key) throw new Error('loyalty:storage');
}
/** Explicit customer review only. Preserve a bounded receipt reference before
 * unblocking a NEW confirmed redemption; this never retries or reverses a debit. */
export function acknowledgeLoyaltyCommand(scope: string, key: string, store: MemoryStore = storage(), now = Date.now()): void {
  const command = readLoyaltyCommand(scope, store);
  if (!command || command.key !== key || command.createdAt > now || now - command.createdAt < 23 * 60 * 60_000) throw new Error('loyalty:review');
  const archiveKey = `${keyOf(scope)}:reviewed`;
  const previous: unknown = JSON.parse(store.getItem(archiveKey) ?? '[]');
  if (!Array.isArray(previous)) throw new Error('loyalty:storage');
  const archive = JSON.stringify([...previous.slice(-19), { ...command, reviewedAt: now }]);
  store.setItem(archiveKey, archive);
  if (store.getItem(archiveKey) !== archive) throw new Error('loyalty:storage');
  clearLoyaltyCommand(scope, key, store);
}
