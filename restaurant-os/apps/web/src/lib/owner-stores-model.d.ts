export type OwnerStoreChannelKey = "online" | "ifood" | "ninetynine";
export type OwnerStoreChannelState = "open" | "paused" | "closed" | "unknown" | "missing" | "offline";
export type OwnerRegionLike = { locale: string; timeZone: string };

export const OWNER_STORE_CHANNELS: readonly OwnerStoreChannelKey[];
export const OWNER_STORE_MAIN: "none";
export const OWNER_PAUSE_MAX_MINUTES: 10080;
export const OWNER_PAUSE_CHOICES: readonly number[];
export const OWNER_PAUSE_DESCRIPTION: string;
export const OWNER_UPDATING_MS: number;
export const OWNER_UNCONFIRMED_MS: number;

export type OwnerStoreConnection = {
  publicId: string;
  provider: string;
  state: Exclude<OwnerStoreChannelState, "missing" | "offline">;
  until: string | null;
  reason: string | null;
};

export type OwnerStoreChannel = {
  key: OwnerStoreChannelKey;
  state: OwnerStoreChannelState;
  until: string | null;
  reason: string | null;
  connections: OwnerStoreConnection[];
  /** So na loja online: de quem e a pausa (a da marca, a da filial inteira ou as duas). */
  cause: "own" | "branch" | "both" | null;
  ownUntil: string | null;
  updating?: boolean;
  /** O que a pessoa pediu e a releitura NAO mostra ("Ainda em pausa"). */
  unconfirmed?: "open" | "paused";
};

export type OwnerStore = {
  id: string;
  main: boolean;
  name: string | null;
  logoUrl: string | null;
  /** So com o servidor novo (`overview.brands`); nulos no antigo. */
  coverUrl: string | null;
  accentColor: string | null;
  /** Marca desligada (so com o servidor novo): so para ver. */
  inactive: boolean;
  channels: OwnerStoreChannel[];
};

export function channelOfProvider(provider: string | null | undefined): "ifood" | "ninetynine" | null;

export function buildStores(input: {
  overview?: unknown;
  brands?: readonly unknown[] | null;
  lensBrandId?: string | null;
  nowMs: number;
}): { stores: OwnerStore[]; branchPausedUntil: string | null };

export function focusStoreId(
  brandId: string | null | undefined,
  stores: readonly { id: string }[] | null | undefined,
): string | null;

export type OwnerUntilParts = { kind: "Today" | "Tomorrow" | "Date"; time: string; date: string; days: number };
export function untilParts(iso: string | null, nowMs: number, region: OwnerRegionLike): OwnerUntilParts | null;

export type OwnerStoreTone = "ok" | "wait" | "off" | "unknown" | "none";
export type OwnerCopy = { key: string; params: Record<string, string | number> };

export function channelLabel(
  channel: OwnerStoreChannel,
  nowMs: number,
  region: OwnerRegionLike,
): OwnerCopy & { tone: OwnerStoreTone };
export function storeLine(
  store: OwnerStore,
  nowMs: number,
  region: OwnerRegionLike,
): OwnerCopy & { tone: Exclude<OwnerStoreTone, "none"> };
export function reasonKey(reason: string | null | undefined): OwnerCopy;

export type OwnerStoresPermissions = {
  manage: boolean;
  channels: boolean;
  channelPermission: boolean;
  capability: boolean;
};
export function storesPermissions(
  can: { storesManage?: boolean; channelManage?: boolean } | null | undefined,
  ifoodManagement: boolean,
): OwnerStoresPermissions;
export function permissionNote(permissions: OwnerStoresPermissions): string;

export type OwnerStoreTarget =
  | { scope: "channel"; storeId: string; channel: OwnerStoreChannelKey }
  | { scope: "store"; storeId: string }
  | { scope: "all" };

export type OwnerStoreAction = {
  kind: "pause" | "reopen";
  target: OwnerStoreTarget;
  note?: "mainOnline";
};

export function channelTap(
  store: OwnerStore,
  channelKey: OwnerStoreChannelKey,
  permissions: OwnerStoresPermissions,
): OwnerStoreAction | { kind: "info"; target: OwnerStoreTarget } | { kind: "none"; target: null };
export function storeButton(store: OwnerStore, permissions: OwnerStoresPermissions): OwnerStoreAction | null;
export function allButton(
  stores: readonly OwnerStore[],
  permissions: OwnerStoresPermissions,
  lensBrandId: string | null | undefined,
): OwnerStoreAction | null;

export function pauseMinutes(choice: number): number;

export type OwnerStoreStep =
  | { kind: "brandPause"; brandId: string; body: { minutes: number; partner: boolean; publicStore: boolean } }
  | { kind: "storesPause"; body: { minutes: number; target: "all" | "main"; publicStore: boolean } }
  | { kind: "branchPause"; body: { minutes: number } }
  | { kind: "createInterruption"; publicId: string; body: { description: string; minutes: number } }
  | { kind: "clearInterruptions"; publicId: string };

export function planPause(
  target: OwnerStoreTarget,
  minutes: number,
  stores: readonly OwnerStore[],
  permissions: OwnerStoresPermissions,
  nowMs: number,
): OwnerStoreStep[];
export function planReopen(
  target: OwnerStoreTarget,
  stores: readonly OwnerStore[],
  permissions: OwnerStoresPermissions,
  branchPausedUntil?: string | null,
): OwnerStoreStep[];
export function stepRequest(step: OwnerStoreStep): {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
  permission: string;
};
export function stepKey(intent: string, index: number, suffix?: string): string;
export function pauseTouchesNinetyNine(target: OwnerStoreTarget, stores: readonly OwnerStore[]): boolean;
export function reopenLeavesClosed(target: OwnerStoreTarget, stores: readonly OwnerStore[]): boolean;

export type OwnerStoreExpectation = {
  storeId: string;
  channel: OwnerStoreChannelKey;
  want: "paused" | "open";
  deadline: number;
};
export function expectationsFor(
  target: OwnerStoreTarget,
  action: "pause" | "reopen",
  stores: readonly OwnerStore[],
  nowMs: number,
): OwnerStoreExpectation[];

export type OwnerStoreFailure = {
  storeId: string;
  channel: "ifood" | "ninetynine" | null;
  name?: string | null;
  message: string | null;
};
export type OwnerStoreOutcome = {
  failures: OwnerStoreFailure[];
  heldByOther: { storeId: string; channel: "ifood" | "ninetynine" | null }[];
};
export function readOutcome(step: OwnerStoreStep, response: unknown): OwnerStoreOutcome;
export function dropExpectations(
  expectations: readonly OwnerStoreExpectation[],
  outcome: OwnerStoreOutcome,
): OwnerStoreExpectation[];
export function applyExpectations(
  stores: readonly OwnerStore[],
  expectations: readonly OwnerStoreExpectation[],
  nowMs: number,
): { stores: OwnerStore[]; pending: OwnerStoreExpectation[] };

export type OwnerStoreErrorKind =
  | "forbidden"
  | "conflict"
  | "brandOffline"
  | "unconfirmed"
  | "overlap"
  | "rateLimit"
  | "partnerRate"
  | "network"
  | "other";
export function errorKind(error: unknown): OwnerStoreErrorKind;

export function reopenDoneKey(
  target: OwnerStoreTarget,
  stores: readonly OwnerStore[],
): "owner.stores.sheet.done.reopened" | "owner.stores.sheet.done.pauseRemoved";
export function storeReason(store: OwnerStore | null | undefined): string | null;

export const OWNER_PAUSE_OVERRIDE_SLACK_MS: number;

export type OwnerStorePlan = {
  action: "pause" | "reopen";
  target: OwnerStoreTarget;
  minutes: number;
  nowMs: number;
  steps: OwnerStoreStep[];
  expected: OwnerStoreExpectation[];
  /** O indice do primeiro passo que ainda nao deu certo. */
  next: number;
  outcome: OwnerStoreOutcome;
};
export function intentPlan(input: {
  action: "pause" | "reopen";
  target: OwnerStoreTarget;
  minutes?: number;
  stores: readonly OwnerStore[];
  permissions: OwnerStoresPermissions;
  branchPausedUntil?: string | null;
  nowMs: number;
}): OwnerStorePlan;
export function planRemaining(plan: OwnerStorePlan): { step: OwnerStoreStep; index: number }[];
export function planAfterFailure(
  plan: OwnerStorePlan,
  index: number,
  outcomeSoFar?: OwnerStoreOutcome | null,
): OwnerStorePlan;
export function planAfterSuccess(plan: OwnerStorePlan, outcome: OwnerStoreOutcome): OwnerStorePlan;
