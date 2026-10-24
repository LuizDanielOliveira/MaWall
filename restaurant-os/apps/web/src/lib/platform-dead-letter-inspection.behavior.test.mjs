import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  deferred,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const errors = loadComponent("lib/api-error.ts");
const copy = loadComponent("i18n/locales/parts/pt-BR.platform.ts").default;
const t = (key, values = {}) =>
  key
    .split(".")
    .reduce((v, p) => v?.[p], copy)
    ?.replace(/{{(\w+)}}/g, (_, name) => String(values[name] ?? "")) ?? key;
const verdict = {
  classification: "REPLAY_SAFE",
  recommendedAction: "redrive",
  severity: 1,
  reason: "Verified fixture group",
  suggestedDiscardCategory: null,
};
const entry = {
  id: "envelope-1",
  state: "failed",
  actionable: false,
  queuedAt: "2026-10-24T10:00:00Z",
  verdict,
  data: {
    schemaVersion: 2,
    sourceQueue: "background-jobs",
    sourceJobName: "fixture-job",
    sourceJobRef: "sanitized-fixture-reference",
    scheduledAt: null,
    attempts: 3,
    failedAt: "2026-10-24T10:00:00Z",
    errorType: "NetworkError",
    errorFingerprint: "f".repeat(64),
  },
};
const preview = {
  requestedDeadLetterId: entry.id,
  groupKey: "fixture-group",
  scopeRevision: "a".repeat(64),
  ...entry.data,
  deadLetterCount: 1,
  sourceFailureCount: 1,
  envelopes: [{ id: entry.id, state: "failed", ...entry.data, verdict }],
  groupVerdict: verdict,
  classifierHorizon: { maxSlotAgeMs: 3600000, maxReplayAgeMs: 86400000 },
  discardEnabled: false,
  redriveEnabled: false,
  confirmation: "CONFIRM DISCARD",
  redriveConfirmation: "CONFIRM REDRIVE",
  commandAvailability: {
    discard: { available: false, code: "TRANSACTIONAL_ADMIN_CONTRACT_PENDING" },
    redrive: { available: false, code: "TRANSACTIONAL_ADMIN_CONTRACT_PENDING" },
  },
};
async function setup(testContext, options = {}) {
  const auth = {
    token: "cookie",
    loading: false,
    sessionVersion: 1,
    authorizationIdentity: 1,
    user: { id: "actor-A", isSuperAdmin: true },
  };
  const calls = { list: [], preview: [], writes: [] };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const api = {
    async platformBackgroundDeadLetters(...args) {
      calls.list.push(args);
      return options.list ? options.list(...args) : [entry];
    },
    async platformBackgroundDeadLetterPreview(...args) {
      calls.preview.push(args);
      return options.preview ? options.preview(...args) : preview;
    },
    async platformDiscardBackgroundDeadLetter(...args) {
      calls.writes.push(args);
      throw Error("Unexpected write");
    },
    async platformRedriveBackgroundDeadLetter(...args) {
      calls.writes.push(args);
      throw Error("Unexpected write");
    },
  };
  const Component = loadComponent(
    "components/platform/BackgroundJobsDeadLetterPanel.tsx",
    {
      "react-i18next": {
        useTranslation: () => ({ t, i18n: { language: "pt-BR" } }),
      },
      "../../auth/use-auth": { useAuth: () => auth },
      "../../lib/authentication-transition": {
        authenticationContextReady: () => true,
      },
      "../../lib/authorization-session": {
        authorizationFingerprint: (user) => JSON.stringify(user),
      },
      "../../lib/api": { api },
      "../../lib/api-error": errors,
      "../../ui/components": {
        ...loadComponent("ui/components/Input.tsx"),
        ...loadComponent("ui/components/Button.tsx"),
      },
    },
  ).BackgroundJobsDeadLetterPanel;
  let instance = 0;
  function Harness({ generation = 0 }) {
    return React.createElement(Component, { key: generation, token: "cookie" });
  }
  const mounted = await mount(Harness, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  testContext.after(async () => {
    await mounted.unmount();
    client.clear();
  });
  const button = (key) =>
    [...mounted.element.querySelectorAll("button")].find(
      (el) => el.textContent === t(key),
    );
  return { ...mounted, auth, calls, client, button, remount: () => mounted.render({ generation: ++instance }) };
}
test("inspection is available for a non-actionable group; both unavailable commands send no writes and Back restores keyboard focus", async (ctx) => {
  const p = await setup(ctx);
  await waitFor(() => p.button("platformPage.dlq.row.resolve"));
  assert.equal(p.element.textContent.includes(t("platformPage.dlq.timeUnavailable")), false);
  assert.match(p.element.textContent, /UTC/);
  await click(p.button("platformPage.dlq.row.resolve"));
  await waitFor(() =>
    p.element.textContent.includes(
      t("platformPage.dlq.preview.commandNotReleased"),
    ),
  );
  assert.equal(document.activeElement.id, "pc-dlq-inspection-title");
  assert.equal(p.element.querySelectorAll("input").length, 0);
  await input(p.element.querySelector("select"), "discard");
  assert.equal(p.element.querySelectorAll("input").length, 0);
  assert.equal(p.calls.writes.length, 0);
  assert.ok(p.calls.preview[0][2] instanceof AbortSignal);
  await click(p.button("platformPage.dlq.backToSample"));
  assert.equal(
    document.activeElement,
    p.button("platformPage.dlq.row.resolve"),
  );
  assert.equal(p.calls.writes.length, 0);
});
test("legacy enabled flags without the HTTP availability contract cannot authorize a command", async (ctx) => {
  const p = await setup(ctx, {
    preview: () => ({
      ...preview,
      discardEnabled: true,
      redriveEnabled: true,
      commandAvailability: undefined,
    }),
  });
  await waitFor(() => p.button("platformPage.dlq.row.resolve"));
  await click(p.button("platformPage.dlq.row.resolve"));
  await waitFor(() =>
    p.element.textContent.includes(
      t("platformPage.dlq.preview.availabilityUnknown"),
    ),
  );
  assert.equal(p.element.querySelectorAll("input").length, 0);
  assert.equal(p.calls.writes.length, 0);
});
test("initial failure and an unresolved retry never claim an empty healthy queue", async (ctx) => {
  const retry = deferred();
  let count = 0;
  const p = await setup(ctx, {
    list: () => {
      if (++count === 1) throw new errors.ApiError("Unavailable", 503, {});
      return retry.promise;
    },
  });
  await waitFor(() => p.element.querySelector('[role="alert"]'));
  assert.equal(p.element.querySelector(".pc-dlq-empty"), null);
  await click(p.button("platformPage.common.refresh"));
  assert.ok(p.element.querySelector('[role="alert"]'));
  assert.equal(p.element.querySelector(".pc-dlq-empty"), null);
  await act(async () => retry.resolve([]));
  await flush();
  await waitFor(() => p.element.querySelector(".pc-dlq-empty"));
  assert.ok(
    p.element.textContent.includes(
      t("platformPage.dlq.sample", { count: 0, limit: 100 }),
    ),
  );
});
test("403 removes cached private rows; a new actor cannot display or inspect the previous actor's result", async (ctx) => {
  let blocked = false;
  const late = deferred();
  const p = await setup(ctx, {
    list: () => {
      if (blocked) throw new errors.ApiError("Forbidden", 403, {});
      return [entry];
    },
    preview: () => late.promise,
  });
  await waitFor(() => p.button("platformPage.dlq.row.resolve"));
  await click(p.button("platformPage.dlq.row.resolve"));
  blocked = true;
  await click(p.button("platformPage.common.refresh"));
  await waitFor(() => !p.element.querySelector(".pc-dlq-inspection"));
  assert.ok(!p.element.textContent.includes(entry.data.sourceJobRef));
  p.auth.user = { id: "actor-B", isSuperAdmin: true };
  p.auth.sessionVersion++;
  await p.render({ token: "cookie" });
  await act(async () => late.resolve(preview));
  await flush();
  assert.ok(!p.element.textContent.includes(entry.data.sourceJobRef));
  assert.equal(p.calls.writes.length, 0);
});

test("list denial stays latched through 503 and an unresolved read until authorized success", async (ctx) => {
  let status = 200;
  const recovery = deferred();
  const p = await setup(ctx, {
    list: () => {
      if (status === 202) return recovery.promise;
      if (status !== 200) throw new errors.ApiError("Fixture refusal", status, {});
      return [entry];
    },
  });
  await waitFor(() => p.button("platformPage.dlq.row.resolve"));
  status = 403;
  await click(p.button("platformPage.common.refresh"));
  await waitFor(() => !p.button("platformPage.dlq.row.resolve"));
  status = 503;
  await click(p.button("platformPage.common.refresh"));
  await waitFor(() => !p.client.isFetching());
  assert.equal(p.button("platformPage.dlq.row.resolve"), undefined);
  assert.ok(!p.element.textContent.includes(entry.data.sourceJobName));
  status = 202;
  await click(p.button("platformPage.common.refresh"));
  assert.equal(p.button("platformPage.dlq.row.resolve"), undefined);
  await act(async () => recovery.resolve([entry]));
  await waitFor(() => p.button("platformPage.dlq.row.resolve"));
  assert.ok(p.element.textContent.includes(entry.data.sourceJobName));
  assert.equal(p.calls.writes.length, 0);
});

test("preview denial stays latched through 503 and an unresolved read until authorized success", async (ctx) => {
  let status = 200;
  const recovery = deferred();
  const p = await setup(ctx, {
    preview: () => {
      if (status === 202) return recovery.promise;
      if (status !== 200) throw new errors.ApiError("Fixture refusal", status, {});
      return preview;
    },
  });
  await waitFor(() => p.button("platformPage.dlq.row.resolve"));
  await click(p.button("platformPage.dlq.row.resolve"));
  await waitFor(() => p.element.querySelector(".pc-dlq-preview"));
  status = 403;
  await act(async () => p.client.refetchQueries({ queryKey: ["platform-background-dead-letter-preview"] }));
  await waitFor(() => !p.element.querySelector(".pc-dlq-preview"));
  status = 503;
  await click(p.button("platformPage.common.retry"));
  await waitFor(() => !p.client.isFetching());
  assert.equal(p.element.querySelector(".pc-dlq-preview"), null);
  status = 202;
  await click(p.button("platformPage.common.retry"));
  assert.equal(p.element.querySelector(".pc-dlq-preview"), null);
  await act(async () => recovery.resolve(preview));
  await waitFor(() => p.element.querySelector(".pc-dlq-preview"));
  assert.equal(p.calls.writes.length, 0);
});

for (const target of ["list", "preview"]) {
  test(`${target} denial survives unmount/remount on the same QueryClient after a later 503`, async (ctx) => {
    let status = 200;
    const recovery = deferred();
    const p = await setup(ctx, {
      [target]: () => {
        if (status === 202) return recovery.promise;
        if (status !== 200) throw new errors.ApiError("Fixture refusal", status, {});
        return target === "list" ? [entry] : preview;
      },
    });
    await waitFor(() => p.button("platformPage.dlq.row.resolve"));
    if (target === "preview") {
      await click(p.button("platformPage.dlq.row.resolve"));
      await waitFor(() => p.element.querySelector(".pc-dlq-preview"));
    }
    const queryKey = [target === "list" ? "platform-background-dead-letter" : "platform-background-dead-letter-preview"];
    for (const failure of [403, 503]) {
      status = failure;
      await act(async () => p.client.refetchQueries({ queryKey }));
      await waitFor(() => !p.client.isFetching());
    }
    const cached = p.client.getQueryCache().findAll({ queryKey }).find((query) => query.state.data);
    assert.ok(cached, "exercise a retained private snapshot, not garbage collection");
    assert.equal(cached.state.error.status, 503);
    status = 202;
    await p.remount();
    if (target === "preview") {
      await waitFor(() => p.button("platformPage.dlq.row.resolve"));
      await click(p.button("platformPage.dlq.row.resolve"));
      assert.equal(Boolean(p.element.querySelector(".pc-dlq-preview")), false);
    } else {
      assert.equal(Boolean(p.button("platformPage.dlq.row.resolve")), false);
      assert.ok(!p.element.textContent.includes(entry.data.sourceJobName));
    }
    await act(async () => recovery.resolve(target === "list" ? [entry] : preview));
    await waitFor(() => target === "list" ? p.button("platformPage.dlq.row.resolve") : p.element.querySelector(".pc-dlq-preview"));
    assert.equal(p.calls.writes.length, 0);
  });
}
