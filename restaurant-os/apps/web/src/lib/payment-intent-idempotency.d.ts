export type PaymentIntent = {
  billId: string;
  method: string;
  amountCents: number;
  note?: string;
  billSplitId?: string;
  /** Guardar na carteira (caixa fechado) e um comando financeiro distinto. */
  walletReason?: string;
};

type StorageLike = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem" | "key" | "length"
>;

type LockManagerLike = Pick<LockManager, "request">;

type PaymentIntentOptions = {
  storage?: StorageLike | null;
  cryptoImpl?: Crypto | null;
  locks?: LockManagerLike | null;
  wait?: (milliseconds: number) => Promise<void>;
  settleMs?: number;
};

export function commandIdempotencyKey(
  prefix: string,
  canonical: string,
  options?: PaymentIntentOptions,
): Promise<string>;

export function clearCommandIdempotencyKey(
  prefix: string,
  canonical: string,
  expectedKey: string,
  options?: PaymentIntentOptions,
): Promise<void>;

export function paymentIntentIdempotencyKey(
  intent: PaymentIntent,
  options?: PaymentIntentOptions,
): Promise<string>;

export function clearPaymentIntentIdempotencyKey(
  intent: PaymentIntent,
  expectedKey: string,
  options?: PaymentIntentOptions,
): Promise<void>;
