import assert from "node:assert/strict";
import test from "node:test";
import {
  fixture,
  findButton,
  fillDetails,
  submitForm,
  click,
  input,
  act,
  deferred,
} from "./test-support/platform-page-fixture.mjs";
const person = (id, email) => ({
  id,
  name: id,
  email,
  status: "ACTIVE",
  roles: [],
  createdAt: "2026-10-24T00:00:00Z",
});
const link = (email) => ({
  success: true,
  email,
  expiresAt: "2026-10-25T00:00:00Z",
  actionUrl: `https://fixture.example/#token=synthetic-${email}`,
  notice: { status: "SENT", recipient: email },
});
const props = {
  token: "fixture-cookie",
  tenantId: "A",
  users: [person("user-A", "a@fixture.example")],
  supportAccessEnabled: false,
};

test("reset reaches the real handler without caching its secret and discards an A response after selecting B", async (t) => {
  const pending = deferred();
  let request,
    issued = 0;
  const f = fixture({
    platformPasswordResetLink: async (_token, id, options) => {
      issued++;
      request = options;
      return id === "user-A" ? pending.promise : link("b@fixture.example");
    },
  });
  const { PlatformPeoplePage } = f.load("pages/PlatformPeoplePage.tsx");
  const view = await f.open(PlatformPeoplePage, props);
  t.after(async () => {
    await view.unmount();
    f.dispose();
  });
  await click(findButton(view, "drawer.password"));
  await click(findButton(view, "resetConfirmAction"));
  assert.equal(issued, 1);
  const next = {
    ...props,
    tenantId: "B",
    users: [person("user-B", "b@fixture.example")],
  };
  await view.render(next);
  assert.equal(request.signal.aborted, true);
  await act(async () => pending.resolve(link("a@fixture.example")));
  assert.doesNotMatch(view.element.textContent, /synthetic-a/);
  await click(findButton(view, "drawer.password"));
  await click(findButton(view, "resetConfirmAction"));
  assert.equal(issued, 2);
  assert.match(view.element.textContent, /synthetic-b/);
  assert.equal(f.client.getMutationCache().getAll().length, 0);
  assert.equal(f.client.getQueryCache().getAll().length, 0);
  await f.invalidate();
  assert.doesNotMatch(view.element.textContent, /synthetic-b/);
});

test("password close erases draft, aborts pending continuation and cannot populate a reopened dialog", async (t) => {
  const pending = deferred();
  let body, options;
  const f = fixture({
    platformSetUserPassword: async (_token, _id, value, transport) => {
      body = value;
      options = transport;
      return pending.promise;
    },
  });
  const { PlatformPeoplePage } = f.load("pages/PlatformPeoplePage.tsx");
  const view = await f.open(PlatformPeoplePage, props);
  t.after(async () => {
    await view.unmount();
    f.dispose();
  });
  await click(findButton(view, "drawer.setPassword"));
  await input(
    view.element.querySelector("#pc-password-value"),
    "Garden-Copper!9-River-Stone",
  );
  await input(
    view.element.querySelector("#pc-password-reason"),
    "Synthetic authorized password recovery",
  );
  await input(
    view.element.querySelector("#pc-password-confirmation"),
    "a@fixture.example",
  );
  await click(findButton(view, "password.submit"));
  assert.ok(body);
  await click(view.element.querySelector('[aria-label="close"]'));
  assert.equal(options.signal.aborted, true);
  assert.equal(body.password, "");
  await click(findButton(view, "drawer.setPassword"));
  assert.equal(view.element.querySelector("#pc-password-value").value, "");
  await act(async () =>
    pending.resolve({
      success: true,
      userId: "user-A",
      tenantId: "A",
      hadOwnCredential: true,
      requireChange: true,
      notice: { status: "SENT", recipient: "a@fixture.example" },
    }),
  );
  assert.doesNotMatch(view.element.textContent, /password.hadOwnCredential/);
  assert.equal(f.client.getMutationCache().getAll().length, 0);
});

test("provision handler omits an empty password, supports activation null and keeps returned invitations out of caches", async (t) => {
  let body,
    calls = 0;
  const f = fixture({
    provisionTenant: async (_token, input) => {
      body = { ...input };
      calls++;
      return {
        id: "new-account",
        name: input.name,
        slug: "synthetic",
        ownerEmail: input.ownerEmail,
        ownerUserId: "owner",
        onboardingRunId: input.onboardingRunId,
        replayed: false,
        activation:
          calls === 1
            ? {
                actionUrl: "https://fixture.example/#token=synthetic-invite",
                expiresAt: "2026-10-25T00:00:00Z",
                notice: { status: "FAILED", recipient: input.ownerEmail },
              }
            : null,
      };
    },
  });
  const { PlatformProvisioningPage } = f.load(
    "pages/PlatformProvisioningPage.tsx",
  );
  const props = { token: "fixture-cookie", active: true, navigate() {} };
  const view = await f.open(PlatformProvisioningPage, props);
  t.after(async () => {
    await view.unmount();
    f.dispose();
    window.sessionStorage.clear();
  });
  await fillDetails(view);
  await submitForm(view);
  await submitForm(view);
  await submitForm(view);
  assert.equal(calls, 1);
  assert.ok(body.onboardingRunId);
  assert.equal(Object.hasOwn(body, "ownerPassword"), false);
  assert.match(view.element.textContent, /synthetic-invite/);
  assert.match(view.element.textContent, /deliveryOther FAILED/);
  assert.equal(f.client.getQueryCache().getAll().length, 0);
  assert.equal(f.client.getMutationCache().getAll().length, 0);
  assert.doesNotMatch(
    JSON.stringify(window.sessionStorage),
    /synthetic-invite/,
  );
  await view.render({ ...props, active: false });
  assert.doesNotMatch(view.element.textContent, /synthetic-invite/);
  await view.render(props);
  await click(findButton(view, "redesign.newClient"));
  await fillDetails(view);
  await submitForm(view);
  await submitForm(view);
  await submitForm(view);
  assert.equal(calls, 2);
  assert.match(view.element.textContent, /noInviteNeeded/);
});

test("clipboard failure is visible and a different link starts with no inherited success", async (t) => {
  const f = fixture();
  const { CopyLinkButton } = f.load("pages/platform-page-shared.tsx");
  let rejected = true;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async () => {
        if (rejected) throw new Error("fixture denied");
      },
    },
  });
  const view = await f.open(CopyLinkButton, {
    value: "synthetic-A",
    label: "Copy",
  });
  t.after(async () => {
    await view.unmount();
    f.dispose();
  });
  await click(findButton(view, "Copy"));
  assert.match(view.element.textContent, /copyFailed/);
  rejected = false;
  await click(findButton(view, "Copy"));
  assert.match(view.element.textContent, /accounts.copied/);
  await view.render({ value: "synthetic-B", label: "Copy" });
  assert.doesNotMatch(view.element.textContent, /accounts.copied/);
});

test("MFA transition aborts pending password continuation and clears the captured body", async (t) => {
  const pending = deferred();
  let body, signal;
  const f = fixture({
    platformSetUserPassword: async (_token, _id, value, options) => {
      body = value;
      signal = options.signal;
      return pending.promise;
    },
  });
  const { PlatformPeoplePage } = f.load("pages/PlatformPeoplePage.tsx");
  const view = await f.open(PlatformPeoplePage, props);
  t.after(async () => {
    await view.unmount();
    f.dispose();
  });
  await click(findButton(view, "drawer.setPassword"));
  await input(
    view.element.querySelector("#pc-password-value"),
    "Garden-Copper!9-River-Stone",
  );
  await input(
    view.element.querySelector("#pc-password-reason"),
    "Synthetic authorized password recovery",
  );
  await input(
    view.element.querySelector("#pc-password-confirmation"),
    "a@fixture.example",
  );
  await click(findButton(view, "password.submit"));
  await f.transition();
  assert.equal(signal.aborted, true);
  assert.equal(body.password, "");
  assert.equal(view.element.querySelector('input[type="password"]'), null);
  await act(async () =>
    pending.resolve({
      success: true,
      userId: "user-A",
      tenantId: "A",
      requireChange: true,
    }),
  );
  assert.doesNotMatch(view.element.textContent, /password.hadOwnCredential/);
});

test("unmount aborts pending provision and erases the captured password body", async (t) => {
  const pending = deferred();
  let body, signal;
  const f = fixture({
    provisionTenant: async (_token, value, options) => {
      body = value;
      signal = options.signal;
      return pending.promise;
    },
  });
  const { PlatformProvisioningPage } = f.load(
    "pages/PlatformProvisioningPage.tsx",
  );
  const view = await f.open(PlatformProvisioningPage, {
    token: "fixture",
    active: true,
    navigate() {},
  });
  t.after(() => {
    f.dispose();
    window.sessionStorage.clear();
  });
  await fillDetails(view);
  await submitForm(view);
  await click(view.element.querySelector('input[type="checkbox"]'));
  await input(
    view.element.querySelector('input[type="password"]'),
    "Garden-Copper!9-River-Stone",
  );
  await submitForm(view);
  await submitForm(view);
  assert.equal(body.ownerPassword, "Garden-Copper!9-River-Stone");
  assert.doesNotMatch(JSON.stringify(window.sessionStorage), /Garden-Copper/);
  await view.unmount();
  assert.equal(signal.aborted, true);
  assert.equal(body.ownerPassword, undefined);
  await act(async () => pending.resolve({}));
});

test("journal 404 after a timeout does not claim absence and retrying the same form reuses the provision run", async (t) => {
  const calls = [];
  const { ApiError } = await import("./test-support/platform-page-fixture.mjs");
  const f = fixture({
    provisionTenant: async (_token, body) => {
      calls.push({ ...body });
      throw new ApiError("lost response", 503);
    },
    platformProvisionRun: async () => {
      throw new ApiError("not found", 404);
    },
  });
  const { PlatformProvisioningPage } = f.load(
    "pages/PlatformProvisioningPage.tsx",
  );
  const view = await f.open(PlatformProvisioningPage, {
    token: "fixture",
    active: true,
    navigate() {},
  });
  t.after(async () => {
    await view.unmount();
    f.dispose();
    window.sessionStorage.clear();
  });
  await fillDetails(view);
  await submitForm(view);
  await submitForm(view);
  await submitForm(view);
  assert.match(view.element.textContent, /uncertain/);
  await click(findButton(view, "provision.runCheck"));
  assert.match(view.element.textContent, /redesign.runNotFound/);
  assert.doesNotMatch(view.element.textContent, /runNothingCreated/);
  await click(findButton(view, "redesign.retryExact"));
  await submitForm(view);
  await submitForm(view);
  await submitForm(view);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].onboardingRunId, calls[1].onboardingRunId);
});

test("MFA invalidation preserves actor-bound provision recovery metadata while erasing password state", async (t) => {
  const calls = [];
  const first = deferred();
  const f = fixture({
    provisionTenant: async (_token, body) => {
      calls.push({ ...body });
      return calls.length === 1 ? first.promise : new Promise(() => {});
    },
  });
  const { PlatformProvisioningPage } = f.load(
    "pages/PlatformProvisioningPage.tsx",
  );
  const props = { token: "fixture", active: true, navigate() {} };
  const view = await f.open(PlatformProvisioningPage, props);
  t.after(async () => {
    await view.unmount();
    f.dispose();
    window.sessionStorage.clear();
  });
  await fillDetails(view);
  await submitForm(view);
  await submitForm(view);
  await submitForm(view);
  const run = calls[0].onboardingRunId;
  await f.transition();
  assert.match(
    window.sessionStorage.getItem("mawall.platform.provision-run"),
    new RegExp(run),
  );
  await f.validated(view, props);
  await fillDetails(view);
  await submitForm(view);
  await submitForm(view);
  await submitForm(view);
  assert.equal(calls[1].onboardingRunId, run);
  await act(async () => first.resolve({}));
});
