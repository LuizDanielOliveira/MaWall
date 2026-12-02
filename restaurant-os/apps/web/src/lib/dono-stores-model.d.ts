import type {
  ChannelKey,
  OwnerHome,
  OwnerStoreChannel,
  OwnerStores,
  OwnerStoreWriteResult,
  StoreId,
} from "../dono/contract";
import type { DonoRegion } from "./dono-time";

/** Texto do catalogo: um valor `{ key }` em `vars` e outro texto do catalogo. */
export type DonoPhraseVar = string | number | { key: string; vars?: Record<string, DonoPhraseVar> };
export type DonoPhrase = { key: string; vars: Record<string, DonoPhraseVar> };

export type DonoPair = { storeId: StoreId; channel: ChannelKey };
export type DonoTiming = { minutes: number } | { untilClose: true };
export type DonoIntent = {
  kind: "pause" | "reopen";
  pairs: DonoPair[];
  timing: DonoTiming | null;
  key: string;
};
export type DonoOutcome = {
  status: "done" | "partial" | "failed";
  ok: Array<DonoPair & { state: string; until: string | null }>;
  failed: Array<DonoPair & { code: string; message: string | null }>;
};
export type DonoEffectiveState = "open" | "paused" | "closed" | "offline" | "unknown" | "returning";
export type DonoTone = "ok" | "warn" | "alert" | "info";

export const DONO_CHANNELS: readonly ChannelKey[];
export const DONO_PAUSE_MINUTES: readonly number[];
export const DONO_PAUSE_DEFAULT: string;
export const DONO_UNDO_MS: number;
export const DONO_CLOSE_MIN_MS: number;

export function channelNameKey(key: string): string;
export function effectiveState(
  channel: { state?: string; until?: string | null } | null | undefined,
  nowMs: number,
): DonoEffectiveState;
export function channelLine(
  channel: OwnerStoreChannel,
  ctx: { nowMs: number; region: DonoRegion; userName?: string | null },
): { state: DonoEffectiveState; tone: DonoTone; main: DonoPhrase; by: DonoPhrase | null; note: string | null };

export type DonoStrip = {
  tone: DonoTone;
  main: DonoPhrase;
  extra: DonoPhrase | null;
  action:
    | null
    | { kind: "reopen"; storeIds: StoreId[]; pairs: DonoPair[] }
    | { kind: "see"; storeId: StoreId };
};
export function storesStrip(
  home: Pick<OwnerHome, "stores" | "open"> | null | undefined,
  ctx: { nowMs: number; region: DonoRegion },
): DonoStrip | null;

export function targetStores(stores: OwnerStores | null | undefined, target: StoreId | "all"): OwnerStores["stores"];
export type DonoChip = {
  key: ChannelKey;
  nameKey: string;
  selectable: boolean;
  preselected: boolean;
  note: string | null;
  count: number;
};
export function pauseChips(stores: OwnerStores | null | undefined, target: StoreId | "all", nowMs: number): DonoChip[];
export function pausePairs(
  stores: OwnerStores | null | undefined,
  target: StoreId | "all",
  channelKeys: readonly ChannelKey[],
): DonoPair[];
export function reopenPairs(
  stores: OwnerStores | null | undefined,
  target: StoreId | "all",
  channelKeys?: readonly ChannelKey[] | null,
  nowMs?: number,
): DonoPair[];
export function groupPairs(pairs: readonly DonoPair[]): Array<{ storeIds: StoreId[]; channels: ChannelKey[] }>;
export type DonoDuration = { id: string; minutes: number | null; labelKey: string };
export function durationOptions(closesAt: string | null | undefined, nowMs: number, region: DonoRegion): DonoDuration[];
export function pauseEndMs(optionId: string, nowMs: number, closesAt: string | null | undefined): number | null;
export function pauseTiming(optionId: string): DonoTiming;
export function pauseButton(input: {
  pairs: readonly DonoPair[] | number;
  optionId: string;
  nowMs: number;
  region: DonoRegion;
  closesAt: string | null | undefined;
  offline?: boolean;
}): DonoPhrase & { disabled: boolean };

export function applyPause(
  stores: OwnerStores,
  pairs: readonly DonoPair[],
  meta: { untilIso: string | null; nowIso: string; byName?: string | null },
): OwnerStores;
export function applyReopen(stores: OwnerStores, pairs: readonly DonoPair[]): OwnerStores;
export function rollbackPairs(current: OwnerStores, snapshot: OwnerStores, pairs: readonly DonoPair[]): OwnerStores;
export function homeStoresFrom(stores: OwnerStores, nowMs: number): OwnerHome["stores"];

export function readWriteResult(
  results: OwnerStoreWriteResult["results"] | null | undefined,
  pairs: readonly DonoPair[],
): DonoOutcome;
export function failedLine(kind: "pause" | "reopen", channel: ChannelKey): DonoPhrase;
export function writeErrorLine(error: { kind?: string; retryAfterSec?: number | null } | null | undefined): DonoPhrase;
export function isReplayable(error: { kind?: string } | null | undefined): boolean;
export function makeIntent(
  kind: "pause" | "reopen",
  pairs: readonly DonoPair[],
  timing: DonoTiming | null,
  key: string,
): DonoIntent;
export function intentRequests(intent: DonoIntent): Array<{
  key: string;
  body: { storeIds: StoreId[]; channels: ChannelKey[]; minutes?: number; untilClose?: true };
}>;
export function retryIntent(
  intent: DonoIntent,
  failure: { error?: { kind?: string } | null; outcome?: DonoOutcome | null },
  newKey: string,
): DonoIntent;
export function undoPauseIntent(outcome: DonoOutcome, newKey: string): DonoIntent;
export function repauseIntent(
  snapshot: OwnerStores | null | undefined,
  pairs: readonly DonoPair[],
  ctx: { nowMs: number; closesAt: string | null | undefined; newKey: string },
): DonoIntent;
export function doneLine(
  kind: "pause" | "reopen",
  outcome: DonoOutcome,
  ctx: { nowMs: number; region: DonoRegion },
): DonoPhrase;
