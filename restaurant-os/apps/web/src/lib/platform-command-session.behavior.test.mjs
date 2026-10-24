import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  act,
  click,
  deferred,
  loadComponent,
  mount,
  React,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const {
  QueryClient,
  QueryClientProvider,
  useQuery,
} = require("@tanstack/react-query");

const http = loadComponent("lib/http-contract.ts");
const errors = loadComponent("lib/api-error.ts", {
  "./http-contract.ts": http,
});
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

test("retry cooldown updates in the rendered feedback and never dispatches automatically", async (t) => {
  const { PlatformCommandFeedback } = loadComponent(
    "components/platform/PlatformCommandFeedback.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../i18n": {
        __esModule: true,
        default: { t: (key) => key, language: "en-US" },
      },
    },
  );
  let now = 1_000;
  let tick;
  t.mock.method(Date, "now", () => now);
  t.mock.method(window, "setInterval", (callback) => {
    tick = callback;
    return 1;
  });
  const clear = t.mock.method(window, "clearInterval", () => {});
  const attempt = {
    id: "cooldown",
    surfaceKey: "commercial:A",
    phase: "pending",
    retryAt: 2_000,
    retryAllowed: true,
    refreshFailed: false,
  };
  let dispatched = 0;
  const commands = {
    getTenantState: () => ({ attempts: [attempt], conflict: attempt }),
    retryExact: () => {
      dispatched++;
    },
  };
  const view = await mount(PlatformCommandFeedback, {
    commands,
    tenantId: "A",
    surfaceKey: "commercial:A",
    onRead() {},
  });
  t.after(() => view.unmount());
  const retry = () =>
    [...view.element.querySelectorAll("button")].find((node) =>
      node.textContent.includes("retryExact"),
    );
  assert.equal(retry().disabled, true);
  assert.ok(view.element.querySelector(".is-pending"));
  await click(retry());
  assert.equal(dispatched, 0);
  await act(async () => {
    now = 2_000;
    tick();
  });
  assert.equal(retry().disabled, false);
  assert.equal(clear.mock.callCount(), 1);
  assert.equal(dispatched, 0);
  assert.doesNotMatch(view.element.textContent, /retryAfter/);
  await click(retry());
  assert.equal(dispatched, 1);
});

for (const change of [
  "unchanged-me",
  "tenant",
  "cookie-generation",
  "actor",
  "branch",
  "support",
  "permission",
  "logout",
]) {
  test(`shared controller + actual HTTP/MFA continuation: ${change}`, async (t) => {
    const central = loadComponent("lib/api.ts", {
      "./config": { config: { apiUrl: "http://fixture.invalid" } },
      "../i18n": { __esModule: true, default: { t: (key) => key } },
      "./payment-intent-idempotency.js": {},
      "./cursor-page.js": {},
      "./auth-refresh-policy.js": {},
      "./http-contract": http,
      "./api-error.ts": errors,
    });
    let auth = {
      token: "fixture",
      sessionVersion: 1,
      authorizationIdentity: 1,
      authorizationRevision: 1,
      loading: false,
      user: {
        id: "actor-A",
        tenantId: "actor-tenant",
        branchId: "branch-A",
        isSuperAdmin: true,
        roles: [],
        permissions: [],
      },
    };
    let transition = 1;
    const listeners = new Set();
    const fingerprint = (user) =>
      JSON.stringify([
        user.id,
        user.branchId,
        user.isSuperAdmin,
        user.supportSession ?? null,
      ]);
    const hooks = loadComponent(
      "components/platform/use-platform-command-attempt.ts",
      {
        "../../auth/use-auth": { useAuth: () => auth },
        "@tanstack/react-query": { useQueryClient: () => ({}) },
        "../../lib/api": central,
        "../../lib/api-error": errors,
        "../../lib/platform-query-keys": {
          invalidatePlatformTenantQueries: async () => {},
        },
        "../../lib/authentication-transition": {
          authenticationContextReady: () => true,
        },
        "../../lib/authorization-session": {
          authorizationFingerprint: fingerprint,
          readAuthenticationTransition: () => [
            0,
            fingerprint(auth.user ?? {}),
            transition,
          ],
          onAuthenticationTransition: (listener) => {
            listeners.add(listener);
            return () => listeners.delete(listener);
          },
          onAuthorizationInvalidated: () => () => {},
        },
      },
    );
    let commands;
    function Harness({ tenantId }) {
      commands = hooks.usePlatformCommandAttempts({
        selectedTenantId: tenantId,
      });
      return React.createElement(
        "span",
        null,
        commands.getTenantState(tenantId).attempts.length,
      );
    }
    const view = await mount(Harness, { tenantId: "tenant-A" });
    t.after(() => view.unmount());
    const mfa = deferred();
    let mfaOpened = false;
    t.after(
      central.registerMfaStepUpHandler(() => {
        mfaOpened = true;
        return mfa.promise;
      }),
    );
    const previousFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = previousFetch;
    });
    const calls = [];
    globalThis.fetch = async (url, init) => {
      if (init.signal.aborted) throw new DOMException("Aborted", "AbortError");
      calls.push({ url, ...init });
      return calls.length === 1
        ? json({ code: "MFA_STEP_UP_REQUIRED" }, 403)
        : json({ revoked: true });
    };
    let attempt;
    let submitted;
    await act(async () => {
      attempt = commands.review("ifood-grant.revoke", {
        surfaceKey: "ifood:A:ORDERS",
        target: {
          tenantId: "tenant-A",
          branchId: "branch-target",
          connectionPublicId: "connection-A",
          grantId: "grant-A",
          module: "ORDERS",
        },
        body: { reason: "Fixture reviewed revocation" },
      });
      submitted = commands.submitReviewed(attempt.id);
    });
    await waitFor(() => mfaOpened);
    if (change === "tenant") await view.render({ tenantId: "tenant-B" });
    else if (change === "cookie-generation")
      await act(async () => {
        transition += 1;
        listeners.forEach((fn) => fn());
      });
    else {
      if (change === "actor")
        auth = {
          ...auth,
          authorizationIdentity: 2,
          user: { ...auth.user, id: "actor-B" },
        };
      if (change === "branch")
        auth = { ...auth, user: { ...auth.user, branchId: "branch-B" } };
      if (change === "support")
        auth = {
          ...auth,
          user: { ...auth.user, supportSession: { id: "support-A" } },
        };
      if (change === "permission")
        auth = { ...auth, user: { ...auth.user, isSuperAdmin: false } };
      if (change === "logout")
        auth = { ...auth, token: null, user: null, sessionVersion: 2 };
      if (change === "unchanged-me") {
        auth = { ...auth, authorizationRevision: 2 };
        await act(async () => listeners.forEach((fn) => fn()));
      }
      await view.render({ tenantId: "tenant-A" });
    }
    await act(async () => {
      mfa.resolve();
      await submitted;
    });
    assert.equal(calls.length, change === "unchanged-me" ? 2 : 1);
    if (change === "unchanged-me") {
      assert.equal(calls[1].body, calls[0].body);
      assert.equal(calls[1].url, calls[0].url);
      assert.equal(
        calls[1].headers["Idempotency-Key"],
        calls[0].headers["Idempotency-Key"],
      );
      assert.equal(
        commands.getTenantState("tenant-A").attempts[0].phase,
        "succeeded",
      );
    } else assert.equal(commands.getTenantState("tenant-B").attempts.length, 0);
  });
}

test("read guard keeps previous 503 data but removes 401/403 fallback until confirmed success", async () => {
  const { usePlatformPanelRead } = loadComponent(
    "components/platform/platform-panel-read.ts",
    { "../../lib/api-error": errors },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const keyA = ["platform-read", "A"],
    keyB = ["platform-read", "B"];
  client.setQueryData(keyA, { id: "A" });
  let next = async () => ({ id: "A" }),
    rendered;
  function Read({ scope }) {
    const query = useQuery({ queryKey: scope, queryFn: () => next() });
    rendered = usePlatformPanelRead(query, scope);
    return null;
  }
  const view = await mount(Read, { scope: keyA }, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    assert.equal(rendered.data.id, "A");
    next = async () => {
      throw new errors.ApiError("Unavailable", 503, null);
    };
    await act(async () => rendered.refetch());
    await waitFor(() => rendered.failed);
    assert.equal(rendered.data.id, "A");
    for (const status of [401, 403]) {
      next = async () => {
        throw new errors.ApiError("Denied", status, null);
      };
      await act(async () => rendered.refetch());
      await waitFor(() => rendered.denied);
      assert.equal(rendered.data, undefined);
      await act(async () =>
        client.setQueryData(keyA, { id: "manual cache write" }),
      );
      assert.equal(
        rendered.data,
        undefined,
        "manual cache updates cannot reauthorize denied reads",
      );
      const pending = deferred();
      next = () => pending.promise;
      const retry = rendered.refetch();
      await waitFor(() => rendered.isFetching);
      assert.equal(rendered.data, undefined);
      await act(async () => {
        pending.resolve({ id: "A" });
        await retry;
      });
      await waitFor(() => !rendered.denied && rendered.isSuccess);
      assert.equal(rendered.data.id, "A");
    }
    const pendingB = deferred();
    next = () => pendingB.promise;
    await view.render({ scope: keyB });
    await waitFor(() => rendered.loading);
    assert.equal(rendered.data, undefined);
  } finally {
    await view.unmount();
    await client.cancelQueries();
    client.clear();
  }
});
