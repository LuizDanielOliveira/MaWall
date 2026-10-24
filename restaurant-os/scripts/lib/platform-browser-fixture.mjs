// Synthetic API contracts shared by the full matrix and focused compiled-app run.
export const PLATFORM_BROWSER_NOW = "2026-07-14T12:00:00.000Z";
export const PLATFORM_TENANT_TABS = Object.freeze([
  "summary",
  "plan",
  "billing",
  "onboarding",
  "integrations",
  "data-health",
  "ifood-orders",
  "impact",
  "people",
  "account",
]);
const tenantRoot = "/platform/tenants/quality-tenant/";
export const PLATFORM_BROWSER_PAGES = Object.freeze([
  {
    path: "/platform",
    readySelector: '[data-platform-page="operation"] .pa-review-list',
  },
  {
    path: "/platform/clients",
    readySelector: '[data-platform-page="clients"] .pa-client-table tbody tr',
  },
  {
    path: "/platform/activity",
    readySelector: '[data-platform-page="activity"] .pa-activity-status',
  },
  {
    path: "/platform/new",
    readySelector: '[data-platform-page="new"] .pa-steps',
  },
  {
    path: "/platform/review/outbox",
    readySelector: '[data-platform-page="outbox"] #outbox-tenant',
  },
  {
    path: "/platform/review/queue",
    readySelector: '[data-platform-page="queue"] .pc-dlq-read-state',
  },
  ...PLATFORM_TENANT_TABS.map((tab) => ({
    path: tenantRoot + tab,
    readySelector: `[data-platform-page="tenant-${tab}"] ${{ summary: ".pa-overview-grid", plan: ".pt-plan-card", billing: ".pt-invoice-list li", onboarding: ".pt-run-list li", integrations: ".pt-health-kpis", "data-health": ".pt-health-kpis", "ifood-orders": ".pt-field select", impact: "#pt-impact-title", people: ".pa-people-list li", account: ".platform-lifecycle-identity" }[tab]}`,
  })),
]);

export function platformBrowserFixtures() {
  const now = PLATFORM_BROWSER_NOW,
    periodStart = "2026-07-01T03:00:00.000Z",
    periodEnd = "2026-08-01T03:00:00.000Z";
  const result = {};
  const tenants = ["quality-tenant", "quality-tenant-b"].map((id, index) => {
    const access = {
      effective: index === 0,
      state: index === 0 ? "ACTIVE" : "TRIAL_EXPIRED",
      blockedBy: index === 0 ? null : "trialEndsAt",
      blockedAt: index === 0 ? null : "2026-07-13T03:00:00.000Z",
      repairable: index !== 0,
    };
    const line = {
      id: `${id}-subscription`,
      status: index === 0 ? "ACTIVE" : "TRIAL",
      planCode: "FOUNDATION",
      periodStart,
      periodEnd,
      trialEndsAt: index === 0 ? null : "2026-07-13T03:00:00.000Z",
      graceEndsAt: null,
    };
    const tenant = {
      id,
      name:
        index === 0
          ? "Restaurante Qualidade - Cozinha e Atendimento da Unidade Central"
          : "Bistro Horizonte - Outra Conta Independente",
      slug: index === 0 ? "restaurante-qualidade" : "bistro-horizonte",
      createdAt: "2026-06-01T12:00:00.000Z",
      _count: { users: index === 0 ? 8 : 2, branches: index === 0 ? 2 : 1 },
      lifecycleStatus: "ACTIVE",
      lifecycleChangedAt: null,
      anonymizedAt: null,
      subscription: { ...line, ...access },
      account: {
        state: index === 0 ? "OPERATING" : "BILLING_BLOCKED",
        canOperate: index === 0,
        decidedBy: "SUBSCRIPTION",
        terminal: false,
        lifecycleStatus: "ACTIVE",
        subscriptionState: access.state,
      },
    };
    const base = `/api/platform/tenants/${id}`;
    result[base] = {
      ...structuredClone(tenant),
      branches: [{ id: `${id}-branch`, name: "Matriz" }],
      users: [
        {
          id: `${id}-manager`,
          name: index === 0 ? "Gestora Qualidade" : "Gestor Horizonte",
          email: `${id}@example.invalid`,
          status: "ACTIVE",
          createdAt: now,
          roles: ["manager"],
        },
      ],
      stats: {
        users: tenant._count.users,
        branches: tenant._count.branches,
        openSessions: 0,
        openRegisters: 0,
      },
    };
    result[`${base}/commercial/subscription`] = {
      subscription: access.effective ? line : null,
      current: { ...line, cancelledAt: null, access },
      access: { ...access, hasSubscription: true, now },
      entitlements: [
        "ai.recommendations.monthly",
        "integrations.connections.max",
        "impact.analytics",
      ].map((capability) => ({
        capability,
        enabled: true,
        limit: capability === "impact.analytics" ? null : 300,
        config: null,
        source: "PLAN",
        subscriptionId: line.id,
        planCode: line.planCode,
        periodStart,
        periodEnd,
      })),
      overrides: [
        {
          id: `${id}-override`,
          capability: "ai.recommendations.monthly",
          enabled: null,
          limit: 450,
          config: null,
          reason: "Synthetic pilot allowance",
          expiresAt: periodEnd,
          createdAt: now,
        },
      ],
    };
    result[`${base}/commercial/usage`] = {
      periodStart,
      periodEnd,
      metrics: [
        {
          metric: "ai.recommendations.monthly",
          consumed: 128,
          activeReserved: 7,
        },
      ],
    };
    result[`${base}/commercial/billing`] = [
      {
        id: `${id}-invoice`,
        tenantId: id,
        subscriptionId: line.id,
        provider: "FIXTURE",
        externalInvoiceId: `${id}-invoice-external`,
        status: "PAID",
        currency: "BRL",
        amountCents: 49000,
        chargeAttempts: 1,
        periodStart,
        periodEnd,
        dueAt: periodStart,
        paidAt: periodStart,
        pendingChargeId: null,
        pendingChargeExpiresAt: null,
        createdAt: periodStart,
        updatedAt: now,
        payments: [],
      },
    ];
    result[`${base}/onboarding`] = [
      {
        id: `${id}-onboarding`,
        tenantId: id,
        branchId: `${id}-branch`,
        status: "IN_PROGRESS",
        ownerId: "quality-user",
        startedAt: now,
        targetAt: periodEnd,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
        steps: [
          {
            id: `${id}-step`,
            key: "team_access",
            label: "Equipe e acessos",
            status: "IN_PROGRESS",
            required: true,
            sortOrder: 1,
            evidence: null,
            blockedReason: null,
            completedAt: null,
            completedBy: null,
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
    ];
    result[`${base}/integrations/data-health`] = {
      tenantId: id,
      branches: [],
      totals: {
        branches: tenant._count.branches,
        connections: 0,
        openIssues: 0,
      },
    };
    result[`${base}/integrations/ifood-production-grants`] = {
      generatedAt: now,
      connections: [
        {
          branchId: `${id}-branch`,
          branchName: "Matriz",
          publicId: `${id}-ifood`,
          displayName: "Loja sintetica",
          status: "DRAFT",
          executionRevision: 7,
          adapterVersion: 1,
          merchantId: `${id}-merchant`,
          clientId: "10000000-0000-4000-8000-000000000020",
          identityError: null,
          merchantProbe: "OK",
          merchantAuthorizationConfirmedAt: now,
          grant: null,
          moduleGrants: ["MERCHANT", "REVIEW", "CATALOG"].map((module) => ({
            module,
            grant: null,
          })),
        },
      ],
    };
    result[`${base}/lifecycle`] = {
      tenant: {
        id,
        name: tenant.name,
        slug: tenant.slug,
        lifecycleStatus: "ACTIVE",
        lifecycleReason: null,
        lifecycleChangedAt: null,
        lifecycleChangedBy: null,
        anonymizedAt: null,
        anonymizedPolicyVersion: null,
      },
      live: {
        openCashRegisters: 0,
        openTableSessions: 0,
        paidPublicOrderTickets: 0,
        paidDeliveriesInFlight: 0,
      },
      users: { active: tenant._count.users, lockedByPlatform: 0 },
      legalHolds: [],
      steps: ["SUSPEND", "RESUME", "DEACTIVATE", "ANONYMIZE"].map((action) => ({
        action,
        available: action === "SUSPEND" || action === "DEACTIVATE",
        reversible: action !== "ANONYMIZE",
        confirmation: `${action}|${id}|${tenant.slug}`,
        blockedBy:
          action === "ANONYMIZE"
            ? [{ code: "TENANT_LIFECYCLE_REQUIRES_INACTIVE", count: 1 }]
            : [],
        warnedBy: [],
        overridable: action === "SUSPEND",
        warning:
          "Synthetic server consequence; cancelled subscriptions are not restored.",
      })),
      anonymizationRemainders: [
        "FiscalConfigurationRevision",
        "FiscalConfigurationActivation",
        "FiscalCalculationRevision",
        "FiscalEmissionDispatch",
      ].map((model) => ({
        model,
        disposition: "PRESERVE",
        fields: ["content"],
        reason: "Fiscal evidence retained",
      })),
      deletionRefusal: {
        code: "TENANT_DELETE_REFUSED",
        message: "Deletion unavailable",
        restrictedModels: ["Order"],
        closestAvailableStep: "ANONYMIZE",
      },
      policyVersion: "fixture-policy",
    };
    return tenant;
  });
  result["/api/platform/tenants"] = tenants;
  result["/api/platform/overview"] = {
    tenants: 2,
    users: 10,
    branches: 3,
    openSessions: 0,
    openRegisters: 0,
  };
  const horizon = { maxSlotAgeMs: 60000, maxReplayAgeMs: 60000 };
  const entries = [
    "background-v1",
    "background-critical-v1",
    "background-outbound-v1",
    "background-analytics-v1",
  ].map((sourceQueue, index) => {
    const id = `quality-envelope-${index}`,
      verdict = {
        classification: "REPLAY_SAFE",
        rule: "FIXTURE_RULE",
        reason: "Synthetic classified group",
        recommendedAction: "redrive",
        suggestedDiscardCategory: null,
        severity: 1,
      };
    const data = {
      schemaVersion: 2,
      sourceQueue,
      sourceJobName: `quality-job-${index}`,
      sourceJobRef: `sanitized-fixture-reference-${index}`,
      scheduledAt: null,
      attempts: 3,
      failedAt: now,
      errorType: "NetworkError",
      errorFingerprint: "f".repeat(64),
    };
    const entry = {
      id,
      state: "failed",
      actionable: false,
      queuedAt: now,
      verdict,
      data,
    };
    result[`/api/platform/background-jobs/dead-letter/${id}/preview`] = {
      requestedDeadLetterId: id,
      groupKey: `fixture-group-${index}`,
      scopeRevision: "a".repeat(64),
      ...data,
      deadLetterCount: 1,
      sourceFailureCount: 1,
      envelopes: [{ id, state: "failed", ...data, verdict }],
      groupVerdict: verdict,
      classifierHorizon: horizon,
      discardEnabled: false,
      redriveEnabled: false,
      confirmation: `DISCARD:${id}`,
      redriveConfirmation: `REDRIVE:${id}`,
      commandAvailability: {
        discard: {
          available: false,
          code: "TRANSACTIONAL_ADMIN_CONTRACT_PENDING",
        },
        redrive: {
          available: false,
          code: "TRANSACTIONAL_ADMIN_CONTRACT_PENDING",
        },
      },
    };
    return entry;
  });
  result["/api/platform/background-jobs/dead-letter"] = entries;
  result["/api/platform/background-jobs/dead-letter/summary"] = {
    measuredAt: now,
    total: 4,
    scannedEnvelopes: 4,
    scanExhausted: true,
    groups: 4,
    automaticGroups: 0,
    awaitingHumanGroups: 4,
    awaitingHumanReasons: { QUALITY_FIXTURE: 4 },
    oldestAwaitingHumanAt: now,
    newestAwaitingHumanAt: now,
    byJob: Object.fromEntries(
      entries.map((entry) => [
        entry.data.sourceJobName,
        { envelopes: 1, groups: 1 },
      ]),
    ),
    automatic: { enabled: false, reason: "QUALITY_FIXTURE" },
    classifierHorizon: horizon,
  };
  result["/api/platform/commercial/plans"] = [
    {
      id: "quality-plan",
      code: "FOUNDATION",
      name: "Foundation",
      description: "Plano sintetico",
      isActive: true,
      createdAt: now,
      updatedAt: now,
      versions: [
        {
          id: "quality-plan-v1",
          planId: "quality-plan",
          version: 1,
          currency: "BRL",
          monthlyPriceCents: 49000,
          effectiveAt: periodStart,
          retiredAt: null,
          createdAt: now,
          entitlements: [],
        },
      ],
    },
  ];
  return result;
}
