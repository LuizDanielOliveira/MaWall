// This function is serialized into a fresh, synthetic browser context before boot.
// No private request body, MFA factor, password or one-time link enters its report.
export function installPlatformBrowserScenario({
  fixtures,
  now,
  theme,
  mode = "normal",
  outbox,
}) {
  const baseFetch = globalThis.fetch.bind(globalThis);
  const NativeDate = Date,
    started = performance.now(),
    epoch = NativeDate.parse(now);
  class FixtureDate extends NativeDate {
    constructor(...args) {
      super(...(args.length ? args : [epoch + performance.now() - started]));
    }
    static now() {
      return epoch + performance.now() - started;
    }
  }
  globalThis.Date = FixtureDate;
  localStorage.setItem("ros-theme", theme);
  sessionStorage.setItem("ros-quality-audit", "realtime-off");
  const audit = {
    requests: [],
    unknown: [],
    external: [],
    sockets: [],
    fatal: [],
    effects: 0,
    outboxEffects: 0,
    mode,
    readFailures: {},
    held: {},
    isSuperAdmin: true,
  };
  const journal = new Map();
  let sequence = 0,
    stepUp = false;
  globalThis.__platformFixture = audit;
  globalThis.addEventListener?.("restaurant-os:client-error", (event) => {
    const detail = event.detail ?? {};
    audit.fatal.push({
      failureType: detail.failureType,
      fingerprint: detail.fingerprint,
      surface: detail.surface,
      routeClass: detail.routeClass,
    });
  });
  const safeUrl = (url) => `${url.origin}${url.pathname}`;
  globalThis.WebSocket = class BlockedFixtureSocket {
    constructor(url) {
      audit.sockets.push(safeUrl(new URL(String(url), location.href)));
      throw new Error("PLATFORM_FIXTURE_WEBSOCKET_DENIED");
    }
    static CONNECTING = 0;
    static OPEN = 1;
    static CLOSING = 2;
    static CLOSED = 3;
  };
  globalThis.EventSource = class BlockedFixtureEventSource {
    constructor(url) {
      audit.external.push(safeUrl(new URL(String(url), location.href)));
      throw new Error("PLATFORM_FIXTURE_EVENTSOURCE_DENIED");
    }
  };
  audit.hold = (path) => {
    audit.held[path] = [];
  };
  audit.release = (path, status = 200) => {
    const waiting = audit.held[path] ?? [];
    delete audit.held[path];
    for (const resolve of waiting) resolve(status);
    return waiting.length;
  };
  audit.snapshot = () => ({
    requests: structuredClone(audit.requests),
    unknown: [...audit.unknown],
    external: [...audit.external],
    sockets: [...audit.sockets],
    fatal: structuredClone(audit.fatal),
    effects: audit.effects,
    outboxEffects: audit.outboxEffects,
  });
  globalThis.fetch = async (input, init) => {
    const normalized =
      typeof input === "string" || input instanceof URL
        ? new URL(String(input), location.href).href
        : input;
    const request = new Request(normalized, init),
      url = new URL(request.url);
    if (url.origin !== location.origin) {
      audit.external.push(safeUrl(url));
      throw new TypeError("PLATFORM_FIXTURE_EXTERNAL_DENIED");
    }
    if (!url.pathname.startsWith("/api/")) return baseFetch(input, init);
    const path = url.pathname,
      method = request.method;
    const entry = {
      id: ++sequence,
      method,
      path,
      target: path.match(/^\/api\/platform\/tenants\/([^/]+)/)?.[1] ?? null,
      keyPresent: request.headers.has("Idempotency-Key"),
      events: ["dispatch"],
      status: null,
    };
    audit.requests.push(entry);
    request.signal.addEventListener("abort", () => entry.events.push("abort"), {
      once: true,
    });
    const respond = (value, status = 200) => {
      entry.status = status;
      entry.events.push("settle");
      return new Response(JSON.stringify(value), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    };
    if (path === "/api/auth/me") {
      const response = await baseFetch(input, init),
        user = await response.json();
      return respond({
        ...user,
        isSuperAdmin: audit.isSuperAdmin,
        supportSession: null,
      });
    }
    if (path === "/api/auth/mfa" && method === "GET")
      return respond({
        enabled: true,
        enabledAt: now,
        enrollmentExpiresAt: null,
        recoveryCodesRemaining: 4,
      });
    if (path === "/api/auth/mfa/step-up" && method === "POST") {
      stepUp = true;
      return respond({ ok: true, verifiedAt: now });
    }
    if (method === "GET" && path.startsWith("/api/platform/")) {
      const heldStatus = audit.held[path]
        ? await new Promise((resolve) => audit.held[path].push(resolve))
        : 200;
      const failure = audit.readFailures[path] ?? heldStatus;
      if (failure !== 200)
        return respond(
          {
            code: "PLATFORM_FIXTURE_READ_FAILED",
            message: "Synthetic read failure",
          },
          failure,
        );
      if (Object.hasOwn(fixtures, path))
        return respond(structuredClone(fixtures[path]));
    }
    const lifecycle = path.match(
      /^\/api\/platform\/tenants\/([^/]+)\/lifecycle\/(suspend|resume|deactivate)$/,
    );
    const isOutbox = path === "/api/platform/outbox/notifications/dispose";
    if (
      method === "POST" &&
      path === "/api/platform/outbox/notifications/preview"
    ) {
      const body = await request.json();
      if (
        body.tenantId !== outbox.preview.tenantId ||
        body.branchId !== outbox.preview.branchId ||
        JSON.stringify(body.eventIds) !==
          JSON.stringify(outbox.preview.eventIds)
      )
        return respond({ code: "FIXTURE_SCOPE_MISMATCH" }, 400);
      return respond(outbox.preview);
    }
    if (method === "POST" && (lifecycle || isOutbox)) {
      const key = request.headers.get("Idempotency-Key"),
        bodyText = await request.text();
      let body;
      try {
        body = JSON.parse(bodyText);
      } catch {
        return respond({ code: "FIXTURE_BODY_INVALID" }, 400);
      }
      if (!key) return respond({ code: "FIXTURE_KEY_REQUIRED" }, 400);
      if (audit.mode === "mfa" && !stepUp)
        return respond(
          { code: "MFA_STEP_UP_REQUIRED", message: "Recent MFA required" },
          403,
        );
      if (audit.mode === "forbidden")
        return respond(
          { code: "FORBIDDEN", message: "Synthetic refusal" },
          403,
        );
      const prior = journal.get(key);
      if (prior) {
        entry.sameBodyReplay =
          prior.path === path && prior.bodyText === bodyText;
        if (!entry.sameBodyReplay)
          return respond({ code: "FINGERPRINT_MISMATCH" }, 409);
        return respond(prior.result);
      }
      let result;
      if (lifecycle) {
        const [, tenantId, action] = lifecycle,
          base = `/api/platform/tenants/${tenantId}`,
          preview = fixtures[`${base}/lifecycle`];
        const step = preview?.steps.find(
          (candidate) => candidate.action.toLowerCase() === action,
        );
        if (
          !step ||
          body.confirmation !== step.confirmation ||
          typeof body.reason !== "string" ||
          body.reason.trim().length < 10 ||
          body.reason.length > 500
        )
          return respond({ code: "FIXTURE_CONFIRMATION_INVALID" }, 400);
        const status = {
          suspend: "SUSPENDED",
          resume: "ACTIVE",
          deactivate: "INACTIVE",
        }[action];
        preview.tenant.lifecycleStatus = status;
        for (const candidate of preview.steps)
          candidate.available =
            candidate.action === "RESUME"
              ? status === "SUSPENDED"
              : candidate.action === "SUSPEND"
                ? status === "ACTIVE"
                : candidate.action === "ANONYMIZE"
                  ? status === "INACTIVE"
                  : status !== "INACTIVE";
        fixtures[base].lifecycleStatus = status;
        const tenant = fixtures["/api/platform/tenants"].find(
          (candidate) => candidate.id === tenantId,
        );
        tenant.lifecycleStatus = status;
        tenant.account.lifecycleStatus = status;
        tenant.account.state = status === "ACTIVE" ? "NO_SUBSCRIPTION" : status;
        tenant.account.canOperate = false;
        tenant.account.decidedBy = "PLATFORM";
        result = {
          tenantId,
          lifecycleStatus: status,
          changedAt: now,
          changedBy: "quality-user",
          reason: body.reason,
          alreadyAtStep: false,
          lockedUsers: 8,
          revokedSessions: 2,
          cancelledSubscriptions: action === "deactivate" ? 1 : 0,
          subscriptionRestored: false,
          nextStep: null,
          ...preview.live,
        };
        audit.effects += 1;
      } else {
        if (
          body.batchDigest !== outbox.preview.batchDigest ||
          body.confirmation !== outbox.preview.confirmation
        )
          return respond({ code: "FIXTURE_CONFIRMATION_INVALID" }, 400);
        result = outbox.receipt;
        audit.outboxEffects += 1;
      }
      journal.set(key, { path, bodyText, result });
      if (audit.mode === "lost-response") {
        entry.events.push("response-lost-after-commit");
        throw new TypeError("Synthetic response lost after commit");
      }
      if (audit.mode === "invalid-receipt")
        return respond({ tenantId: "wrong-target" });
      return respond(result);
    }
    if (!path.startsWith("/api/platform/")) {
      const response = await baseFetch(input, init);
      entry.status = response.status;
      entry.events.push("settle");
      if (response.status === 503) audit.unknown.push(`${method} ${path}`);
      return response;
    }
    audit.unknown.push(`${method} ${path}`);
    return respond({ code: "PLATFORM_FIXTURE_NOT_IMPLEMENTED" }, 503);
  };
}
