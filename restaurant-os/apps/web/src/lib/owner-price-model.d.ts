export const OWNER_PRICE_MAX_CENTS: number;
export const OWNER_PRICE_BIG_PERCENT: number;

export type OwnerPriceKey = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "00" | "0" | "del";
export const OWNER_PRICE_KEYS: readonly OwnerPriceKey[];

export type OwnerPriceShortcut = "minus1" | "plus1" | "plus5" | "plus10";
export const OWNER_PRICE_SHORTCUTS: readonly OwnerPriceShortcut[];

export type OwnerPriceState = { cents: number; fresh: boolean; armed: boolean; armedAt?: number | null };

export function priceStart(currentCents: number): OwnerPriceState;
export function pressKey(state: OwnerPriceState, key: string): OwnerPriceState;
export function applyShortcut(state: Pick<OwnerPriceState, "cents">, shortcut: OwnerPriceShortcut): OwnerPriceState;

export type OwnerPriceDelta = {
  diffCents: number;
  direction: "up" | "down" | "same";
  ratio: number | null;
  big: boolean;
};
export function priceDelta(oldCents: number, newCents: number): OwnerPriceDelta;
export function canSavePrice(oldCents: number, newCents: number): boolean;
export const OWNER_PRICE_CONFIRM_MS: number;
export function pressSave(
  state: OwnerPriceState,
  oldCents: number,
  now: number,
): { action: "none" | "arm" | "wait" | "save"; state: OwnerPriceState };
export function confirmWaitMs(state: OwnerPriceState, now: number): number;
export function formatPercent(ratio: number | null, locale: string): string | null;
export function undoDecision(input: {
  savedCents: number;
  oldCents?: number;
  currentCents: number | null | undefined;
}): "undo" | "done" | "changed" | "unknown";

export type OwnerWriteFailure = "forbidden" | "conflict" | "invalid" | "missing" | "network" | "server";
export function writeFailure(status: number): OwnerWriteFailure;

export const OWNER_PRICE_CHANGED: "PRICE_CHANGED";
export function undoRefusal(
  status: number,
  payload: unknown,
):
  | { kind: "changed"; currentCents: number }
  | { kind: "legacy" }
  | { kind: "failed"; reason: OwnerWriteFailure };
