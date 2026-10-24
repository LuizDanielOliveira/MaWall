import type { RuntimeSchema } from "./http-contract";
import type {
  CommercialSubscriptionReactivation,
  CommercialSubscriptionStatus,
  PlatformIfoodProductionModule,
  PlatformTenant,
  PlatformProvisionRollback,
} from "./api";

export type {
  PlatformReadOptions,
  PlatformAdministrativeRequest,
} from "./platform-request-options";
export type TenantLifecycleStatus =
  "ACTIVE" | "SUSPENDED" | "INACTIVE" | "ANONYMIZED";
export type TenantLifecycleAction =
  "SUSPEND" | "RESUME" | "DEACTIVATE" | "ANONYMIZE";
export type TenantLifecycleBody = { confirmation: string; reason: string };
export type TenantSuspendBody = TenantLifecycleBody & { force?: boolean };
export type TenantLiveWork = {
  openCashRegisters: number;
  openTableSessions: number;
  paidPublicOrderTickets: number;
  paidDeliveriesInFlight: number;
};
export type TenantDeletionRefusal = {
  code: "TENANT_DELETE_REFUSED";
  message: string;
  restrictedModels: readonly string[];
  closestAvailableStep: TenantLifecycleAction;
};
export type TenantAnonymizationRemainder = {
  model: string;
  disposition: "PRESERVE" | "OUT_OF_TENANT_SCOPE";
  fields: readonly string[];
  reason: string;
};
export type TenantLifecyclePreview = {
  tenant: {
    id: string;
    name: string;
    slug: string;
    lifecycleStatus: TenantLifecycleStatus;
    lifecycleReason: string | null;
    lifecycleChangedAt: string | null;
    lifecycleChangedBy: string | null;
    anonymizedAt: string | null;
    anonymizedPolicyVersion: string | null;
  };
  live: TenantLiveWork;
  users: { active: number; lockedByPlatform: number };
  legalHolds: Array<{
    id: string;
    reason: string;
    legalReference: string | null;
    expiresAt: string | null;
  }>;
  steps: Array<{
    action: TenantLifecycleAction;
    available: boolean;
    reversible: boolean;
    confirmation: string;
    blockedBy: Array<{ code: string; count: number }>;
    warnedBy: Array<{ code: string; count: number; message: string }>;
    overridable: boolean;
    warning: string;
  }>;
  anonymizationRemainders: readonly TenantAnonymizationRemainder[];
  deletionRefusal: TenantDeletionRefusal;
  policyVersion: string;
};
export type TenantLifecycleResult = TenantLiveWork & {
  tenantId: string;
  lifecycleStatus: TenantLifecycleStatus;
  changedAt: string;
  changedBy: string;
  reason: string;
  alreadyAtStep: boolean;
  lockedUsers: number;
  revokedSessions: number;
  cancelledSubscriptions: number;
  subscriptionRestored: boolean;
  nextStep: string | null;
};
export type TenantAnonymizationReport = {
  tenantId: string;
  anonymizedAt: string;
  policyVersion: string;
  affectedRows: Record<string, number>;
  remainders: readonly TenantAnonymizationRemainder[];
  deletionRefusal: TenantDeletionRefusal;
};
export type PlatformProvisionResult = {
  id: string;
  name: string;
  slug: string;
  ownerEmail: string;
  ownerUserId: string | null;
  onboardingRunId: string;
  replayed: boolean;
  activation: {
    expiresAt: string;
    actionUrl: string;
    notice: { status: string; recipient: string };
  } | null;
};
export type PlatformSubscriptionMutationResult = {
  id: string;
  status: CommercialSubscriptionStatus;
};
export type PlatformIfoodGrantIssueResult = {
  renewed: boolean;
  id: string;
  executionRevision: number;
  expiresAt: string;
  modules: string[];
};

function requireValue(value: unknown): asserts value {
  if (!value) throw new Error("Invalid platform response contract");
}
function record(value: unknown): Record<string, unknown> {
  requireValue(
    value !== null && typeof value === "object" && !Array.isArray(value),
  );
  return value as Record<string, unknown>;
}
function text(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}
function nullableText(value: unknown): boolean {
  return value === null || text(value);
}
function instant(value: unknown): boolean {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}
function nullableInstant(value: unknown): boolean {
  return value === null || instant(value);
}
function count(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
function oneOf(value: unknown, values: readonly string[]): boolean {
  return typeof value === "string" && values.includes(value);
}
const lifecycleStates = ["ACTIVE", "SUSPENDED", "INACTIVE", "ANONYMIZED"];
const lifecycleActions = ["SUSPEND", "RESUME", "DEACTIVATE", "ANONYMIZE"];
const subscriptionStatuses = [
  "TRIAL",
  "ACTIVE",
  "PAST_DUE",
  "LIMITED",
  "SUSPENSION_SCHEDULED",
  "SUSPENDED",
  "CANCELLED",
];
const accessStates = [
  "ACTIVE",
  "TRIAL",
  "GRACE",
  "LIMITED",
  "SUSPENSION_SCHEDULED",
  "NOT_STARTED",
  "PERIOD_EXPIRED",
  "TRIAL_EXPIRED",
  "GRACE_EXPIRED",
  "SUSPENDED",
  "CANCELLED",
  "NONE",
];
function access(value: unknown) {
  const row = record(value);
  requireValue(
    typeof row.effective === "boolean" &&
      typeof row.repairable === "boolean" &&
      oneOf(row.state, accessStates),
  );
  requireValue(
    row.blockedBy === null ||
      oneOf(row.blockedBy, [
        "status",
        "startsAt",
        "currentPeriodStart",
        "currentPeriodEnd",
        "trialEndsAt",
        "graceEndsAt",
      ]),
  );
  requireValue(nullableInstant(row.blockedAt));
}
function liveWork(value: unknown) {
  const row = record(value);
  for (const field of [
    "openCashRegisters",
    "openTableSessions",
    "paidPublicOrderTickets",
    "paidDeliveriesInFlight",
  ])
    requireValue(count(row[field]));
}
function refusal(value: unknown) {
  const row = record(value);
  requireValue(
    row.code === "TENANT_DELETE_REFUSED" &&
      text(row.message) &&
      oneOf(row.closestAvailableStep, lifecycleActions),
  );
  requireValue(
    Array.isArray(row.restrictedModels) && row.restrictedModels.every(text),
  );
}
function remainders(value: unknown) {
  requireValue(Array.isArray(value));
  for (const item of value) {
    const row = record(item);
    requireValue(
      text(row.model) &&
        oneOf(row.disposition, ["PRESERVE", "OUT_OF_TENANT_SCOPE"]) &&
        text(row.reason),
    );
    requireValue(Array.isArray(row.fields) && row.fields.every(text));
  }
}
function matchesTenant(row: Record<string, unknown>, tenantId: string) {
  // Some commercial endpoints return Prisma rows; others return only receipts.
  if (row.tenantId !== undefined) requireValue(row.tenantId === tenantId);
}
function schema<T>(
  id: string,
  validate: (value: unknown) => void,
): RuntimeSchema<T> {
  return {
    id,
    parse(value) {
      validate(value);
      return value as T;
    },
  };
}

export const platformTenantsSchema = schema<PlatformTenant[]>(
  "platform.tenants.v2",
  (value) => {
    requireValue(Array.isArray(value));
    const ids = new Set<string>();
    for (const item of value) {
      const row = record(item);
      requireValue(
        text(row.id) &&
          !ids.has(row.id) &&
          text(row.name) &&
          text(row.slug) &&
          instant(row.createdAt),
      );
      ids.add(row.id);
      const totals = record(row._count);
      requireValue(count(totals.users) && count(totals.branches));
      requireValue(
        oneOf(row.lifecycleStatus, lifecycleStates) &&
          nullableInstant(row.lifecycleChangedAt) &&
          nullableInstant(row.anonymizedAt),
      );
      if (row.subscription !== null) {
        const sub = record(row.subscription);
        requireValue(
          text(sub.id) &&
            oneOf(sub.status, subscriptionStatuses) &&
            text(sub.planCode),
        );
        requireValue(
          instant(sub.periodStart) &&
            instant(sub.periodEnd) &&
            nullableInstant(sub.trialEndsAt) &&
            nullableInstant(sub.graceEndsAt),
        );
        access(sub);
      }
      const account = record(row.account);
      requireValue(
        oneOf(account.state, [
          "OPERATING",
          "SUSPENDED",
          "INACTIVE",
          "ANONYMIZED",
          "BILLING_BLOCKED",
          "NO_SUBSCRIPTION",
        ]),
      );
      requireValue(
        typeof account.canOperate === "boolean" &&
          typeof account.terminal === "boolean" &&
          oneOf(account.decidedBy, ["PLATFORM", "SUBSCRIPTION"]),
      );
      requireValue(
        account.lifecycleStatus === row.lifecycleStatus &&
          (account.subscriptionState === null ||
            oneOf(account.subscriptionState, accessStates)),
      );
    }
  },
);

export function tenantLifecyclePreviewSchema(tenantId: string) {
  return schema<TenantLifecyclePreview>(
    "platform.lifecycle.preview.v1",
    (value) => {
      const row = record(value);
      const tenant = record(row.tenant);
      requireValue(
        tenant.id === tenantId &&
          text(tenant.name) &&
          text(tenant.slug) &&
          oneOf(tenant.lifecycleStatus, lifecycleStates),
      );
      for (const key of [
        "lifecycleReason",
        "lifecycleChangedBy",
        "anonymizedPolicyVersion",
      ])
        requireValue(nullableText(tenant[key]));
      for (const key of ["lifecycleChangedAt", "anonymizedAt"])
        requireValue(nullableInstant(tenant[key]));
      liveWork(row.live);
      const users = record(row.users);
      requireValue(count(users.active) && count(users.lockedByPlatform));
      requireValue(Array.isArray(row.legalHolds));
      for (const item of row.legalHolds) {
        const hold = record(item);
        requireValue(
          text(hold.id) &&
            text(hold.reason) &&
            nullableText(hold.legalReference) &&
            nullableInstant(hold.expiresAt),
        );
      }
      requireValue(Array.isArray(row.steps) && row.steps.length === 4);
      const seen = new Set<unknown>();
      for (const item of row.steps) {
        const step = record(item);
        requireValue(
          oneOf(step.action, lifecycleActions) && !seen.has(step.action),
        );
        seen.add(step.action);
        requireValue(
          typeof step.available === "boolean" &&
            typeof step.reversible === "boolean" &&
            typeof step.overridable === "boolean",
        );
        requireValue(
          text(step.confirmation) &&
            text(step.warning) &&
            (step.action === "SUSPEND" || step.overridable === false),
        );
        for (const field of ["blockedBy", "warnedBy"]) {
          const entries = step[field];
          requireValue(Array.isArray(entries));
          for (const item of entries) {
            const entry = record(item);
            requireValue(
              text(entry.code) &&
                count(entry.count) &&
                (field !== "warnedBy" || text(entry.message)),
            );
          }
        }
      }
      remainders(row.anonymizationRemainders);
      refusal(row.deletionRefusal);
      requireValue(text(row.policyVersion));
    },
  );
}
export function tenantLifecycleResultSchema(
  tenantId: string,
  action: Exclude<TenantLifecycleAction, "ANONYMIZE">,
) {
  const expected = {
    SUSPEND: "SUSPENDED",
    RESUME: "ACTIVE",
    DEACTIVATE: "INACTIVE",
  }[action];
  return schema<TenantLifecycleResult>(
    "platform.lifecycle.result.v1",
    (value) => {
      const row = record(value);
      requireValue(
        row.tenantId === tenantId &&
          row.lifecycleStatus === expected &&
          instant(row.changedAt) &&
          text(row.changedBy) &&
          text(row.reason),
      );
      requireValue(
        typeof row.alreadyAtStep === "boolean" &&
          typeof row.subscriptionRestored === "boolean" &&
          nullableText(row.nextStep),
      );
      if (action === "RESUME") requireValue(row.subscriptionRestored === false);
      for (const key of [
        "lockedUsers",
        "revokedSessions",
        "cancelledSubscriptions",
      ])
        requireValue(count(row[key]));
      liveWork(row);
    },
  );
}
export function tenantAnonymizationReportSchema(tenantId: string) {
  return schema<TenantAnonymizationReport>(
    "platform.lifecycle.anonymization.v1",
    (value) => {
      const row = record(value);
      requireValue(
        row.tenantId === tenantId &&
          instant(row.anonymizedAt) &&
          text(row.policyVersion),
      );
      requireValue(Object.values(record(row.affectedRows)).every(count));
      remainders(row.remainders);
      refusal(row.deletionRefusal);
    },
  );
}
export function platformSubscriptionMutationSchema(tenantId: string) {
  return schema<PlatformSubscriptionMutationResult>(
    "platform.commercial.subscription.v1",
    (value) => {
      const row = record(value);
      matchesTenant(row, tenantId);
      requireValue(text(row.id) && oneOf(row.status, subscriptionStatuses));
    },
  );
}
export function platformSubscriptionReactivationSchema(tenantId: string) {
  return schema<CommercialSubscriptionReactivation>(
    "platform.commercial.reactivation.v1",
    (value) => {
      const row = record(value);
      const sub = record(row.subscription);
      matchesTenant(sub, tenantId);
      requireValue(
        text(sub.id) &&
          oneOf(sub.status, subscriptionStatuses) &&
          instant(sub.currentPeriodStart) &&
          instant(sub.currentPeriodEnd),
      );
      requireValue(
        typeof row.reactivated === "boolean" &&
          typeof row.created === "boolean",
      );
      access(row.access);
    },
  );
}
export function platformOverrideSchema(tenantId: string, overrideId?: string) {
  return schema<{ id: string; revokedAt: string | null }>(
    "platform.commercial.override.v1",
    (value) => {
      const row = record(value);
      matchesTenant(row, tenantId);
      requireValue(text(row.id));
      if (overrideId !== undefined)
        requireValue(row.id === overrideId && instant(row.revokedAt));
      else if (row.revokedAt !== undefined)
        requireValue(nullableInstant(row.revokedAt));
    },
  );
}
export function platformIfoodIssueSchema(
  module: PlatformIfoodProductionModule,
  revision: number,
) {
  const modules = module === "ORDERS" ? ["ORDER", "EVENTS"] : [module];
  return schema<PlatformIfoodGrantIssueResult>(
    "platform.ifood.issue.v1",
    (value) => {
      const row = record(value);
      requireValue(
        text(row.id) &&
          typeof row.renewed === "boolean" &&
          count(row.executionRevision) &&
          row.executionRevision === revision &&
          instant(row.expiresAt),
      );
      requireValue(
        Array.isArray(row.modules) &&
          row.modules.length === modules.length &&
          modules.every((item) => (row.modules as unknown[]).includes(item)),
      );
    },
  );
}
export const platformIfoodRevokeSchema = schema<{ revoked: true }>(
  "platform.ifood.revoke.v1",
  (value) => {
    requireValue(record(value).revoked === true);
  },
);

export function platformProvisionRollbackSchema(onboardingRunId: string) {
  return schema<PlatformProvisionRollback>(
    "platform.provision.rollback.v1",
    (value) => {
      const row = record(value);
      requireValue(
        row.onboardingRunId === onboardingRunId &&
          text(row.tenantId) &&
          row.status === "ROLLED_BACK" &&
          instant(row.rolledBackAt) &&
          typeof row.alreadyRolledBack === "boolean",
      );
      if (row.deleted !== null) {
        const deleted = record(row.deleted);
        for (const key of [
          "users",
          "onboardingRuns",
          "subscriptions",
          "branches",
        ])
          requireValue(count(deleted[key]));
      }
      if (row.alreadyRolledBack) requireValue(row.deleted === null);
    },
  );
}

export function platformUserEmailSchema(userId: string, email: string) {
  return schema<{ id: string; email: string }>(
    "platform.user.email.v1",
    (value) => {
      const row = record(value);
      requireValue(
        row.id === userId && row.email === email.trim().toLowerCase(),
      );
    },
  );
}
