import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { performance } from "node:perf_hooks";
import {
  parsePlatformBrowserOptions,
  PLATFORM_SCENARIOS,
  PLATFORM_VIEWPORTS,
} from "../check-platform-admin-browser.mjs";
import {
  platformBrowserFixtures,
  PLATFORM_BROWSER_PAGES,
  PLATFORM_BROWSER_NOW,
} from "../lib/platform-browser-fixture.mjs";
import { installPlatformBrowserScenario } from "../lib/platform-browser-scenario.mjs";
import { loadComponent } from "../../apps/web/src/lib/test-support/component-harness.mjs";
import {
  previewFixture,
  receiptFixture,
} from "../../apps/web/src/lib/test-support/outbox-disposition-fixture.mjs";

test("focused runner rejects every unknown filter and declares all requested combinations", () => {
  const options = parsePlatformBrowserOptions([]);
  assert.deepEqual(options.themes, ["light", "dark"]);
  assert.equal(options.viewports.length, 4);
  assert.equal(options.scenarios.length, PLATFORM_SCENARIOS.length);
  for (const args of [
    ["--scenario=navigation", "--scenario=unknown"],
    ["--viewport=desktop", "--viewport=unknown"],
    ["--theme=light", "--theme=sepia"],
    ["--update-baseline"],
    ["--theme=light", "--theme=light"],
  ])
    assert.throws(() => parsePlatformBrowserOptions(args));
  assert.deepEqual(
    PLATFORM_VIEWPORTS.map((v) => [v.width, v.height]),
    [
      [1280, 640],
      [768, 1024],
      [1024, 768],
      [1440, 900],
    ],
  );
  assert.equal(PLATFORM_BROWSER_PAGES.length, 16);
});

test("Platform fixtures satisfy actual runtime contracts and isolate both tenants", () => {
  const contracts = loadComponent("lib/platform-api-contract.ts"),
    fixtures = platformBrowserFixtures();
  assert.equal(
    contracts.platformTenantsSchema.parse(fixtures["/api/platform/tenants"])
      .length,
    2,
  );
  for (const tenant of fixtures["/api/platform/tenants"])
    contracts
      .tenantLifecyclePreviewSchema(tenant.id)
      .parse(fixtures[`/api/platform/tenants/${tenant.id}/lifecycle`]);
  assert.equal(
    fixtures["/api/platform/tenants"][1].subscription.state,
    "TRIAL_EXPIRED",
  );
  fixtures["/api/platform/tenants/quality-tenant"].name = "Changed A";
  assert.match(
    fixtures["/api/platform/tenants/quality-tenant-b"].name,
    /Bistro/,
  );
  assert.equal(
    fixtures["/api/platform/background-jobs/dead-letter/summary"].scanExhausted,
    true,
  );
  assert.equal(
    new Set(
      fixtures["/api/platform/background-jobs/dead-letter"].map(
        (entry) => entry.data.sourceQueue,
      ),
    ).size,
    4,
  );
  for (const entry of fixtures["/api/platform/background-jobs/dead-letter"]) {
    const preview =
      fixtures[`/api/platform/background-jobs/dead-letter/${entry.id}/preview`];
    assert.equal(preview.commandAvailability.discard.available, false);
    assert.equal(preview.commandAvailability.redrive.available, false);
  }
});

function sandbox(mode = "normal") {
  const storage = () => {
    const values = new Map();
    return {
      setItem: (key, value) => values.set(key, value),
      getItem: (key) => values.get(key) ?? null,
    };
  };
  const context = vm.createContext({
    Request,
    Response,
    URL,
    Date,
    performance,
    structuredClone,
    location: {
      href: "http://127.0.0.1:1234/platform",
      origin: "http://127.0.0.1:1234",
    },
    localStorage: storage(),
    sessionStorage: storage(),
    fetch: async () =>
      new Response(
        JSON.stringify({ id: "quality-user", isSuperAdmin: false }),
        { status: 200 },
      ),
    fixtureInput: {
      fixtures: platformBrowserFixtures(),
      now: PLATFORM_BROWSER_NOW,
      theme: "light",
      mode,
      outbox: { preview: previewFixture(), receipt: receiptFixture() },
    },
  });
  vm.runInContext(
    `(${installPlatformBrowserScenario.toString()})(fixtureInput)`,
    context,
  );
  return context;
}
const path =
  "http://127.0.0.1:1234/api/platform/tenants/quality-tenant/lifecycle/suspend";
const body = {
  confirmation: "SUSPEND|quality-tenant|restaurante-qualidade",
  reason: "Synthetic approved reason",
};
const request = (signal) =>
  new Request(path, {
    method: "POST",
    headers: {
      "Idempotency-Key": "fixture-key-001",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal,
  });

test("Request objects retain body/header/signal; lost response retries one effect with exact identity", async () => {
  const context = sandbox("lost-response"),
    signal = new AbortController();
  await assert.rejects(
    context.fetch(request(signal.signal)),
    /Synthetic response lost/,
  );
  const response = await context.fetch(request(signal.signal));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).tenantId, "quality-tenant");
  const audit = context.__platformFixture.snapshot();
  assert.equal(audit.effects, 1);
  assert.equal(audit.requests[1].sameBodyReplay, true);
  assert.equal(audit.requests[0].keyPresent, true);
  assert.equal(JSON.stringify(audit).includes(body.reason), false);
  assert.equal(JSON.stringify(audit).includes("fixture-key-001"), false);
  assert.equal(
    (
      await context.fetch(
        new Request(path, {
          method: "POST",
          headers: { "Idempotency-Key": "fixture-key-001" },
          body: JSON.stringify({
            ...body,
            reason: "Different synthetic approved reason",
          }),
        }),
      )
    ).status,
    409,
  );
});

test("unknown APIs, external fetch and socket attempts are recorded and denied", async () => {
  const context = sandbox();
  assert.equal((await context.fetch("/api/platform/unknown")).status, 503);
  await assert.rejects(
    context.fetch("https://external.example.invalid/api/auth/me"),
    /EXTERNAL_DENIED/,
  );
  assert.throws(
    () => new context.WebSocket("wss://external.example.invalid/socket"),
    /WEBSOCKET_DENIED/,
  );
  assert.equal(context.__platformFixture.snapshot().unknown.length, 1);
  assert.equal(context.__platformFixture.snapshot().external.length, 1);
  assert.equal(context.__platformFixture.snapshot().sockets.length, 1);
});

test("held reads have explicit settle/abort ordering and actor authority does not depend on pathname", async () => {
  const context = sandbox(),
    control = context.__platformFixture,
    path = "/api/platform/tenants/quality-tenant";
  control.hold(path);
  const abort = new AbortController();
  const pending = context.fetch(
    new Request(`http://127.0.0.1:1234${path}`, { signal: abort.signal }),
  );
  abort.abort();
  assert.equal(control.release(path), 1);
  await pending;
  assert.deepEqual(Array.from(control.snapshot().requests[0].events), [
    "dispatch",
    "abort",
    "settle",
  ]);
  control.isSuperAdmin = false;
  assert.equal(
    (await (await context.fetch("/api/auth/me")).json()).isSuperAdmin,
    false,
  );
  assert.equal(context.location.href.includes("/platform"), true);
});
