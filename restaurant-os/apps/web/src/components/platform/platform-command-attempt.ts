import type { api, PlatformIfoodProductionModule } from "../../lib/api";

type TenantTarget = Readonly<{ tenantId: string }>;
type ConnectionTarget = TenantTarget & Readonly<{
  branchId: string; connectionPublicId: string; module: PlatformIfoodProductionModule;
}>;
type Contract<T, B, R> = { target: T; body: B; result: R };
type Result<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;
type CommandContracts = {
  "subscription.assign": Contract<TenantTarget, Parameters<typeof api.platformAssignTenantSubscription>[2], Result<typeof api.platformAssignTenantSubscription>>;
  "subscription.update": Contract<TenantTarget, Parameters<typeof api.platformUpdateTenantSubscription>[2], Result<typeof api.platformUpdateTenantSubscription>>;
  "subscription.reactivate": Contract<TenantTarget, NonNullable<Parameters<typeof api.platformReactivateTenantSubscription>[2]>, Result<typeof api.platformReactivateTenantSubscription>>;
  "override.grant": Contract<TenantTarget, Parameters<typeof api.platformGrantTenantOverride>[2], Result<typeof api.platformGrantTenantOverride>>;
  "override.revoke": Contract<TenantTarget & { overrideId: string }, undefined, Result<typeof api.platformRevokeTenantOverride>>;
  "ifood-grant.issue": Contract<ConnectionTarget, Parameters<typeof api.platformIssueIfoodProductionGrant>[4], Result<typeof api.platformIssueIfoodProductionGrant>>;
  "ifood-grant.revoke": Contract<ConnectionTarget & { grantId: string }, Parameters<typeof api.platformRevokeIfoodProductionGrant>[4], Result<typeof api.platformRevokeIfoodProductionGrant>>;
  "lifecycle.suspend": Contract<TenantTarget, Parameters<typeof api.platformSuspendTenant>[2], Result<typeof api.platformSuspendTenant>>;
  "lifecycle.resume": Contract<TenantTarget, Parameters<typeof api.platformResumeTenant>[2], Result<typeof api.platformResumeTenant>>;
  "lifecycle.deactivate": Contract<TenantTarget, Parameters<typeof api.platformDeactivateTenant>[2], Result<typeof api.platformDeactivateTenant>>;
  "lifecycle.anonymize": Contract<TenantTarget, Parameters<typeof api.platformAnonymizeTenant>[2], Result<typeof api.platformAnonymizeTenant>>;
};
export type PlatformCommandKind = keyof CommandContracts;
export type PlatformCommandOwner = Readonly<{
  sessionVersion: number; authorizationIdentity: number;
  fingerprint: string; authenticationGeneration: number;
}>;
export type PlatformCommandPhase = "review" | "submitting" | "uncertain" | "pending" | "rejected" | "succeeded" | "blocked";
export type PlatformCommandFailure = Readonly<{
  status: number; code: string | null; requestId: string | null;
  retryAfterSeconds: number | null;
}>;
type ReviewBody<K extends PlatformCommandKind> = K extends "subscription.assign"
  ? Omit<CommandContracts[K]["body"], "idempotencyKey">
  : K extends "override.grant" ? Omit<CommandContracts[K]["body"], "operationKey">
  : CommandContracts[K]["body"];
export type PlatformCommandReview<K extends PlatformCommandKind> = Readonly<{
  surfaceKey: string; target: CommandContracts[K]["target"]; body: ReviewBody<K>;
}>;
export type PlatformCommandAttemptFor<K extends PlatformCommandKind> = Readonly<{
  id: string; kind: K; surfaceKey: string; surfaceRevision: number;
  owner: PlatformCommandOwner; target: CommandContracts[K]["target"];
  body: Readonly<CommandContracts[K]["body"]>; httpKey: string;
  bodyOperationKey?: Readonly<{ field: "idempotencyKey" | "operationKey"; value: string }>;
  phase: PlatformCommandPhase; everUncertain: boolean;
  result?: CommandContracts[K]["result"]; failure?: PlatformCommandFailure;
  refreshFailed: boolean; retryAllowed: boolean; retryAt: number;
}>;
export type PlatformCommandAttempt = {
  [K in PlatformCommandKind]: PlatformCommandAttemptFor<K>
}[PlatformCommandKind];
export type PlatformCommandController = {
  review<K extends PlatformCommandKind>(kind: K, input: PlatformCommandReview<K>): PlatformCommandAttemptFor<K> | null;
  submitReviewed(id: string): Promise<void>;
  retryExact(id: string): Promise<void>;
  cancelUnsentReview(id: string): void;
  invalidateSurface(surfaceKey: string): void;
  getTenantState(tenantId: string): {
    attempts: readonly PlatformCommandAttempt[];
    conflict: PlatformCommandAttempt | null; canReview: boolean;
  };
};
export type PlatformCommandContext = Readonly<{
  owner: PlatformCommandOwner; allowed: boolean; token: string | null;
  selectedTenantId: string | null;
}>;
type Dependencies = {
  context(): PlatformCommandContext;
  key(): string;
  execute(attempt: PlatformCommandAttempt, token: string, request: { idempotencyKey: string; signal: AbortSignal }): Promise<unknown>;
  failure(error: unknown): PlatformCommandFailure;
  confirmed(attempt: PlatformCommandAttempt): Promise<void>;
  changed(): void;
  now?(): number;
};

const blockedCodes = new Set([
  "IDEMPOTENCY_FINGERPRINT_MISMATCH", "COMMERCIAL_IDEMPOTENCY_KEY_REUSED",
  "IDEMPOTENCY_OUTCOME_UNKNOWN", "IDEMPOTENCY_RECEIPT_INVALID",
]);
// These domain errors precede application or roll back the transaction. A later
// refusal never proves that an earlier request failed to commit.
const initialRefusals = new Set([
  "MFA_STEP_UP_CANCELLED", "MFA_ENROLLMENT_REQUIRED",
  "IFOOD_MERCHANT_WAIVER_REQUIRED", "IFOOD_MERCHANT_WAIVER_NOT_APPLICABLE",
  "IFOOD_PRODUCTION_MANAGEMENT_PROBE_REQUIRED",
  "TENANT_LIFECYCLE_REASON_REQUIRED", "TENANT_LIFECYCLE_CONFIRMATION_MISMATCH",
  "TENANT_LIFECYCLE_TERMINAL", "TENANT_LIFECYCLE_OPEN_CASH_REGISTER",
  "TENANT_LIFECYCLE_OPEN_TABLE_SESSION", "TENANT_LIFECYCLE_UNEXPECTED_STATE",
  "TENANT_ANONYMIZATION_REQUIRES_INACTIVE", "TENANT_ANONYMIZATION_BLOCKED_BY_LEGAL_HOLD",
]);
function ownerMatches(a: PlatformCommandOwner, b: PlatformCommandOwner) {
  return a.sessionVersion === b.sessionVersion && a.authorizationIdentity === b.authorizationIdentity &&
    a.fingerprint === b.fingerprint && a.authenticationGeneration === b.authenticationGeneration;
}
function frozenCopy<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return Object.freeze(value.map(frozenCopy)) as T;
  if (Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError("Expected a plain command record");
  return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, frozenCopy(entry)]))) as T;
}
function conflicts(attempt: PlatformCommandAttempt) {
  return ["submitting", "uncertain", "pending"].includes(attempt.phase) ||
    (attempt.phase === "blocked" && attempt.everUncertain);
}

/**
 * Threat model: an auth/MFA continuation can outlive its actor or target, and a
 * lost response can hide a committed mutation. Immutable input, synchronous
 * owner barriers and exact manual retry constrain both cases. Server guards,
 * transactional receipts and auth-event auditing remain authoritative.
 * Private memory only; this is neither a receipt store nor an audit log.
 */
export function createPlatformCommandController(deps: Dependencies) {
  const attempts = new Map<string, PlatformCommandAttempt>();
  const requests = new Map<string, AbortController>();
  const surfaces = new Map<string, number>();
  let generation = 0;
  let active = true;
  let selectedTenantId = deps.context().selectedTenantId;
  const now = deps.now ?? Date.now;
  const revision = (surface: string) => surfaces.get(surface) ?? 0;
  function visible(attempt: PlatformCommandAttempt) {
    const context = deps.context();
    return active && context.allowed && ownerMatches(context.owner, attempt.owner);
  }
  function allowed(attempt: PlatformCommandAttempt) {
    return visible(attempt) && deps.context().selectedTenantId === attempt.target.tenantId && Boolean(deps.context().token);
  }
  function update(attempt: PlatformCommandAttempt, patch: Partial<PlatformCommandAttempt>) {
    attempts.set(attempt.id, Object.freeze({ ...attempt, ...patch }) as PlatformCommandAttempt);
    if (active) deps.changed();
  }
  function abortMatching(predicate: (attempt: PlatformCommandAttempt) => boolean, session: boolean) {
    for (const attempt of attempts.values()) {
      if (!predicate(attempt)) continue;
      requests.get(attempt.id)?.abort();
      requests.delete(attempt.id);
      if (attempt.phase === "submitting" || conflicts(attempt)) {
        update(attempt, { phase: session ? "blocked" : "uncertain", everUncertain: true,
          retryAllowed: !session && attempt.retryAllowed });
      } else if (session || attempt.phase === "review") attempts.delete(attempt.id);
    }
    if (active) deps.changed();
  }
  async function dispatch(id: string, retry: boolean) {
    const attempt = attempts.get(id);
    if (!attempt || !allowed(attempt) || requests.has(id)) return;
    if (retry ? !attempt.retryAllowed || !["uncertain", "pending"].includes(attempt.phase) || now() < attempt.retryAt
      : attempt.phase !== "review" || attempt.surfaceRevision !== revision(attempt.surfaceKey)) return;
    if ([...attempts.values()].some((other) => other.id !== id && other.target.tenantId === attempt.target.tenantId && visible(other) && conflicts(other))) return;
    const controller = new AbortController();
    const ticket = { generation, surface: revision(attempt.surfaceKey) };
    // The map lock and phase are written before the first asynchronous boundary.
    requests.set(id, controller);
    update(attempt, { phase: "submitting", failure: undefined, retryAllowed: true });
    const belongs = () => active && generation === ticket.generation &&
      revision(attempt.surfaceKey) === ticket.surface && allowed(attempt) &&
      requests.get(id) === controller && !controller.signal.aborted;
    try {
      const result = await deps.execute(attempt, deps.context().token!, {
        idempotencyKey: attempt.httpKey, signal: controller.signal,
      });
      if (!belongs()) return;
      const succeeded = Object.freeze({ ...attempt, result: frozenCopy(result), phase: "succeeded", everUncertain: false,
        retryAllowed: false, failure: undefined, refreshFailed: false }) as PlatformCommandAttempt;
      attempts.set(id, succeeded);
      deps.changed();
      try { await deps.confirmed(succeeded); }
      catch { if (belongs()) update(succeeded, { refreshFailed: true }); }
    } catch (error) {
      if (!belongs()) return;
      const failure = deps.failure(error);
      const blocked = blockedCodes.has(failure.code ?? "");
      const rejected = !attempt.everUncertain && initialRefusals.has(failure.code ?? "");
      update(attempt, {
        phase: blocked ? "blocked" : rejected ? "rejected" : failure.code === "IDEMPOTENCY_COMMAND_PENDING" ? "pending" : "uncertain",
        everUncertain: attempt.everUncertain || !rejected,
        failure, retryAllowed: !blocked && !rejected,
        retryAt: now() + Math.max(0, failure.retryAfterSeconds ?? 0) * 1_000,
      });
    } finally {
      if (requests.get(id) === controller) requests.delete(id);
    }
  }
  const controller: PlatformCommandController = {
    review(kind, input) {
      const context = deps.context();
      if (!active || !context.allowed || !context.token || context.selectedTenantId !== input.target.tenantId ||
        !controller.getTenantState(input.target.tenantId).canReview) return null;
      for (const attempt of attempts.values()) {
        if (visible(attempt) && attempt.surfaceKey === input.surfaceKey && attempt.phase === "review") attempts.delete(attempt.id);
      }
      const field = kind === "subscription.assign" ? "idempotencyKey" : kind === "override.grant" ? "operationKey" : null;
      const bodyOperationKey = field ? { field, value: deps.key() } : undefined;
      const body = bodyOperationKey ? { ...input.body, [bodyOperationKey.field]: bodyOperationKey.value } : input.body;
      const attempt = frozenCopy({ id: deps.key(), kind, surfaceKey: input.surfaceKey,
        surfaceRevision: revision(input.surfaceKey), owner: context.owner, target: input.target,
        body, httpKey: deps.key(), bodyOperationKey, phase: "review", everUncertain: false,
        refreshFailed: false, retryAllowed: false, retryAt: 0,
      }) as PlatformCommandAttemptFor<typeof kind>;
      attempts.set(attempt.id, attempt as PlatformCommandAttempt);
      deps.changed();
      return attempt;
    },
    submitReviewed: (id) => dispatch(id, false),
    retryExact: (id) => dispatch(id, true),
    cancelUnsentReview(id) {
      const attempt = attempts.get(id);
      if (attempt?.phase === "review") { attempts.delete(id); deps.changed(); }
    },
    invalidateSurface(surfaceKey) {
      surfaces.set(surfaceKey, revision(surfaceKey) + 1);
      abortMatching((attempt) => attempt.surfaceKey === surfaceKey, false);
    },
    getTenantState(tenantId) {
      const list = [...attempts.values()].filter((attempt) => attempt.target.tenantId === tenantId && visible(attempt));
      const conflict = list.find(conflicts) ?? null;
      return { attempts: list, conflict, canReview: active && deps.context().allowed &&
        deps.context().selectedTenantId === tenantId && !conflict };
    },
  };
  return Object.assign(controller, {
    select(tenantId: string | null) {
      if (selectedTenantId === tenantId) return;
      selectedTenantId = tenantId;
      generation += 1;
      abortMatching((attempt) => attempt.target.tenantId !== tenantId, false);
    },
    invalidateContext() { generation += 1; abortMatching(() => true, true); },
    activate() { active = true; },
    dispose() { generation += 1; active = false; abortMatching(() => true, true); },
  });
}
