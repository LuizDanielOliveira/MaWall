import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  flush,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import {
  id,
  hash,
  scope,
  previewFixture,
  receiptFixture,
} from "./test-support/outbox-disposition-fixture.mjs";
const errors = loadComponent("lib/api-error.ts");
const apiModule = loadComponent("lib/outbox-notification-disposition-api.ts", {
  "./api": {},
});
const copy = loadComponent("i18n/locales/parts/pt-BR.platform.ts").default;
const translate = (key, values = {}) =>
  key
    .split(".")
    .reduce((value, part) => value?.[part], copy)
    ?.replace(/{{(\w+)}}/g, (_, name) => String(values[name] ?? "")) ?? key;
const ui = {
  ...loadComponent("ui/components/Input.tsx"),
  ...loadComponent("ui/components/Button.tsx"),
  ...loadComponent("ui/components/Toggle.tsx"),
};

async function setup(t, overrides = {}) {
  const auth = {
    token: "cookie",
    user: {
      id: id(80),
      tenantId: id(81),
      branchId: id(82),
      roles: [],
      permissions: [],
      isSuperAdmin: true,
    },
    sessionVersion: 1,
    authorizationIdentity: 1,
    authorizationRevision: 1,
    loading: false,
  };
  const listeners = {
    transition: new Set(),
    invalidated: new Set(),
    expired: new Set(),
  };
  const transition = { generation: 0 };
  const subscribe = (name) => (listener) => {
    listeners[name].add(listener);
    return () => listeners[name].delete(listener);
  };
  const calls = { preview: [], dispose: [], keys: 0 };
  const client = {
    async preview(...args) {
      calls.preview.push(args);
      return overrides.preview ? overrides.preview(...args) : previewFixture();
    },
    async dispose(...args) {
      calls.dispose.push(args);
      return overrides.dispose ? overrides.dispose(...args) : receiptFixture();
    },
  };
  const Component = loadComponent(
    "components/platform/OutboxNotificationDispositionPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../auth/use-auth": { useAuth: () => auth },
      "../../lib/api": {
        newIdempotencyKey: () => id(90 + calls.keys++),
        onAuthExpired: subscribe("expired"),
      },
      "../../lib/api-error": errors,
      "../../lib/operator-error": loadComponent("lib/operator-error.ts", {
        "./api-error.ts": errors,
      }),
      "../../lib/authorization-session": {
        authorizationFingerprint: (user) => JSON.stringify(user),
        onAuthenticationTransition: subscribe("transition"),
        onAuthorizationInvalidated: subscribe("invalidated"),
        readAuthenticationTransition: () => [
          0,
          undefined,
          transition.generation,
        ],
      },
      "../../lib/authentication-transition": {
        authenticationContextReady: () => overrides.contextReady ?? true,
      },
      "../../lib/outbox-notification-disposition-api": {
        ...apiModule,
        outboxNotificationDispositionApi: client,
      },
      "../../ui/components": ui,
    },
  ).default;
  const mounted = await mount(Component);
  t.after(() => mounted.unmount());
  const button = (name) =>
    [...mounted.element.querySelectorAll("button")].find(
      (element) =>
        element.textContent === translate(`platformPage.outbox.${name}`),
    );
  const field = (name) => mounted.element.querySelector(`#outbox-${name}`);
  async function fill() {
    await input(field("tenant"), scope.tenantId);
    await input(field("branch"), scope.branchId);
    await input(field("ids"), scope.eventIds.join("\n"));
    await input(field("change"), "CHG-FIXTURE-001");
    await input(field("hash"), hash("b"));
    await input(field("reason"), "Approved fixture notifications only");
  }
  async function review() {
    await fill();
    await click(button("preview"));
  }
  async function approve() {
    await input(field("confirmation"), previewFixture().confirmation);
    await click(mounted.element.querySelector('[role="switch"]'));
  }
  return {
    ...mounted,
    auth,
    calls,
    button,
    field,
    fill,
    review,
    approve,
    listeners,
    transition,
  };
}

test("opening requests nothing; invalid and partial batches cannot preview; read-only preview never applies", async (t) => {
  const p = await setup(t);
  assert.equal(p.calls.preview.length, 0);
  assert.equal(p.calls.dispose.length, 0);
  assert.equal(p.button("preview").disabled, true);
  await p.fill();
  await input(p.field("ids"), id(3));
  await click(p.button("preview"));
  assert.equal(p.calls.preview.length, 0);
  await input(p.field("ids"), scope.eventIds.join(","));
  await click(p.button("preview"));
  assert.equal(p.calls.preview.length, 1);
  assert.deepEqual(p.calls.preview[0][1], scope);
  assert.equal(p.calls.dispose.length, 0);
  assert.equal(p.button("apply").disabled, true);
  assert.ok(p.element.textContent.includes("OWNER_ATTESTATION"));
  assert.ok(p.element.textContent.includes(hash("f")));
});

test("apply requires exact server confirmation, SHA-256, reason and explicit human approval; success shows server receipt", async (t) => {
  const p = await setup(t);
  await p.review();
  await input(p.field("confirmation"), "yes");
  await click(p.element.querySelector('[role="switch"]'));
  await click(p.button("apply"));
  assert.equal(p.calls.dispose.length, 0);
  await input(p.field("confirmation"), previewFixture().confirmation);
  assert.equal(p.button("apply").disabled, true);
  await click(p.element.querySelector('[role="switch"]'));
  await click(p.button("apply"));
  assert.equal(p.calls.dispose.length, 1);
  assert.equal(p.calls.keys, 1);
  assert.equal(
    p.calls.dispose[0][1].confirmation,
    previewFixture().confirmation,
  );
  assert.equal(p.calls.dispose[0][1].changeRecordSha256, hash("b"));
  assert.equal(p.button("apply"), undefined);
  assert.ok(
    p.element.querySelector('[role="status"]').textContent.includes(id(12)),
  );
});

for (const field of ["tenant", "branch", "ids", "change", "hash", "reason"]) {
  test(`editing ${field} invalidates preview and approval`, async (t) => {
    const p = await setup(t);
    await p.review();
    await p.approve();
    await input(p.field(field), p.field(field).value + " ");
    assert.equal(p.field("confirmation"), null);
    assert.equal(p.button("apply"), undefined);
    assert.equal(p.calls.dispose.length, 0);
  });
}

test("late preview after input changes is aborted and ignored; a newer preview wins", async (t) => {
  const old = deferred();
  let count = 0;
  const p = await setup(t, {
    preview: () => (++count === 1 ? old.promise : previewFixture()),
  });
  await p.fill();
  await click(p.button("preview"));
  await input(p.field("reason"), "Changed approved fixture reason");
  assert.equal(p.calls.preview[0][2].aborted, true);
  await click(p.button("preview"));
  await act(async () =>
    old.resolve({
      ...previewFixture(),
      batchDigest: hash("9"),
      confirmation: `SUPERSEDE:OUTBOX:${scope.tenantId}:${scope.branchId}:${hash("9")}`,
    }),
  );
  await flush();
  assert.ok(p.element.textContent.includes(previewFixture().confirmation));
  assert.ok(!p.element.textContent.includes(hash("9")));
});

test("preview refusal shows code and never offers apply", async (t) => {
  const p = await setup(t, {
    preview: () => {
      throw new errors.ApiError("Refused", 409, {
        code: "OUTBOX_DISPOSITION_SCOPE_MISMATCH",
      });
    },
  });
  await p.review();
  assert.equal(p.button("apply"), undefined);
  assert.ok(
    p.element
      .querySelector('[role="alert"]')
      .textContent.includes("OUTBOX_DISPOSITION_SCOPE_MISMATCH"),
  );
  assert.equal(p.calls.dispose.length, 0);
});

test("ambiguous apply freezes the draft, preserves body/key, prevents double send and retries only by explicit action", async (t) => {
  const pending = deferred();
  let count = 0;
  const p = await setup(t, {
    dispose: () => (++count === 1 ? pending.promise : receiptFixture()),
  });
  await p.review();
  await p.approve();
  await click(p.button("apply"));
  await click(p.button("retryExact"));
  assert.equal(p.calls.dispose.length, 1);
  assert.equal(p.element.querySelector("fieldset").disabled, true);
  await act(async () =>
    pending.reject(new errors.ApiError("offline", 0, null)),
  );
  await flush();
  assert.equal(p.calls.dispose.length, 1);
  assert.equal(p.calls.keys, 1);
  assert.equal(p.button("preview").disabled, true);
  await click(p.button("retryExact"));
  assert.equal(p.calls.dispose.length, 2);
  assert.equal(p.calls.keys, 1);
  assert.strictEqual(p.calls.dispose[0][1], p.calls.dispose[1][1]);
  assert.equal(p.calls.dispose[0][2], p.calls.dispose[1][2]);
  assert.ok(p.element.querySelector('[role="status"]'));
});

test("stale apply refuses the whole review; no hash replacement or automatic reapply", async (t) => {
  const p = await setup(t, {
    dispose: () => {
      throw new errors.ApiError("Stale", 409, {
        code: "OUTBOX_DISPOSITION_PREVIEW_STALE",
      });
    },
  });
  await p.review();
  await p.approve();
  await click(p.button("apply"));
  assert.equal(p.calls.dispose.length, 1);
  assert.equal(p.field("confirmation"), null);
  assert.equal(p.button("retryExact"), undefined);
  assert.equal(p.button("preview").disabled, false);
  assert.ok(p.element.textContent.includes("OUTBOX_DISPOSITION_PREVIEW_STALE"));
});

for (const [status, code] of [
  [429, "TOO_MANY_REQUESTS"],
  [409, "IDEMPOTENCY_COMMAND_PENDING"],
  [401, "UNAUTHORIZED"],
  [403, "MFA_STEP_UP_REQUIRED"],
  [409, "OUTBOX_DISPOSITION_PREVIEW_STALE"],
]) {
  test(`committed + lost response → retry ${status}/${code} → exact receipt keeps original body/key`, async (t) => {
    let count = 0;
    const journal = new Map();
    const p = await setup(t, {
      dispose: (_token, body, key) => {
        count += 1;
        if (count === 1) {
          journal.set(key, {
            body: JSON.stringify(body),
            receipt: receiptFixture(),
          });
          throw new errors.ApiError("response lost after commit", 0, null);
        }
        if (count === 2)
          throw new errors.ApiError("retry refused before receipt", status, {
            code,
          });
        assert.equal(journal.get(key)?.body, JSON.stringify(body));
        return journal.get(key).receipt;
      },
    });
    await p.review();
    await p.approve();
    await click(p.button("apply"));
    await click(p.button("retryExact"));
    assert.equal(p.calls.keys, 1);
    assert.equal(p.button("preview").disabled, true);
    assert.equal(p.element.querySelector("fieldset").disabled, true);
    assert.equal(p.button("retryExact").disabled, false);
    await click(p.button("retryExact"));
    assert.equal(p.calls.dispose.length, 3);
    assert.equal(journal.size, 1);
    for (const call of p.calls.dispose) {
      assert.strictEqual(call[1], p.calls.dispose[0][1]);
      assert.equal(call[2], p.calls.dispose[0][2]);
    }
    assert.equal(p.calls.keys, 1);
    assert.ok(p.element.querySelector('[role="status"]'));
  });
}

test("initial 409 IDEMPOTENCY_COMMAND_PENDING retains the same intent until the receipt is available", async (t) => {
  let count = 0;
  const p = await setup(t, {
    dispose: () => {
      if (++count === 1)
        throw new errors.ApiError("pending", 409, {
          code: "IDEMPOTENCY_COMMAND_PENDING",
        });
      return receiptFixture();
    },
  });
  await p.review();
  await p.approve();
  await click(p.button("apply"));
  assert.equal(p.button("preview").disabled, true);
  assert.equal(p.button("retryExact").disabled, false);
  await click(p.button("retryExact"));
  assert.strictEqual(p.calls.dispose[0][1], p.calls.dispose[1][1]);
  assert.equal(p.calls.dispose[0][2], p.calls.dispose[1][2]);
  assert.equal(p.calls.keys, 1);
  assert.ok(p.element.querySelector('[role="status"]'));
});

for (const event of ["transition", "invalidated", "expired"]) {
  test(`${event} cancels a pending request synchronously and ignores its late result`, async (t) => {
    const pending = deferred();
    const p = await setup(t, { preview: () => pending.promise });
    await p.fill();
    await click(p.button("preview"));
    await act(async () => {
      if (event === "transition") p.transition.generation += 1;
      for (const notify of p.listeners[event]) notify();
    });
    assert.equal(p.calls.preview[0][2].aborted, true);
    await act(async () => pending.resolve(previewFixture()));
    await flush();
    assert.equal(p.button("apply"), undefined);
    assert.equal(p.button("preview").disabled, true);
  });
}

test("session replacement clears review; support session cannot request; unmount aborts pending apply", async (t) => {
  const pending = deferred();
  const p = await setup(t, { dispose: () => pending.promise });
  await p.review();
  p.auth.sessionVersion += 1;
  await p.render({});
  assert.equal(p.field("tenant").value, "");
  assert.equal(p.button("apply"), undefined);
  p.auth.user.supportSession = { id: id(100) };
  await p.render({});
  await p.fill();
  assert.equal(p.button("preview").disabled, true);
  assert.equal(p.calls.preview.length, 1);
  delete p.auth.user.supportSession;
  await p.render({});
  await p.review();
  await p.approve();
  await click(p.button("apply"));
  await p.unmount();
  assert.equal(p.calls.dispose[0][3].aborted, true);
  await act(async () => pending.resolve(receiptFixture()));
});

test("session invalidation during apply cancels MFA-capable signal and never presents a late receipt", async (t) => {
  const pending = deferred();
  const p = await setup(t, { dispose: () => pending.promise });
  await p.review();
  await p.approve();
  await click(p.button("apply"));
  await act(async () => {
    p.transition.generation += 1;
    for (const notify of p.listeners.transition) notify();
  });
  assert.equal(p.calls.dispose[0][3].aborted, true);
  await act(async () => pending.resolve(receiptFixture()));
  await flush();
  assert.equal(p.element.querySelector('[role="status"]'), null);
  assert.equal(p.button("retryExact").disabled, true);
  p.auth.sessionVersion += 1;
  await p.render({});
  assert.equal(p.button("retryExact"), undefined);
  assert.equal(p.field("confirmation"), null);
});

test("an authentication transition already pending at mount disables the form and sends nothing", async (t) => {
  const p = await setup(t, { contextReady: false });
  assert.equal(p.element.querySelector("fieldset").disabled, true);
  assert.equal(p.button("preview").disabled, true);
  assert.ok(p.element.querySelector('[role="alert"]'));
  assert.equal(p.calls.preview.length, 0);
  assert.equal(p.calls.dispose.length, 0);
});

test("ordinary /me revalidation preserves review and does not abort an approved command", async (t) => {
  const pending = deferred();
  const p = await setup(t, { dispose: () => pending.promise });
  await p.review();
  await p.approve();
  await act(async () => {
    for (const notify of p.listeners.transition) notify();
  });
  p.auth.authorizationRevision += 1;
  await p.render({});
  assert.equal(p.button("apply").disabled, false);
  await click(p.button("apply"));
  await act(async () => {
    for (const notify of p.listeners.transition) notify();
  });
  p.auth.authorizationRevision += 1;
  await p.render({});
  assert.equal(p.calls.dispose[0][3].aborted, false);
  await act(async () => pending.resolve(receiptFixture()));
  await flush();
  assert.ok(p.element.querySelector('[role="status"]'));
});

test("invalid approval fields cannot enable apply even after a valid read", async (t) => {
  const p = await setup(t);
  await p.review();
  await input(p.field("hash"), "not-a-sha256");
  await click(p.button("preview"));
  await p.approve();
  assert.equal(p.button("apply").disabled, true);
  await click(p.button("apply"));
  assert.equal(p.calls.dispose.length, 0);
  await input(p.field("hash"), hash("b"));
  await input(p.field("reason"), "short");
  await click(p.button("preview"));
  await p.approve();
  assert.equal(p.button("apply").disabled, true);
  await input(p.field("reason"), "Approved fixture reason");
  await input(p.field("change"), "short");
  await click(p.button("preview"));
  await p.approve();
  assert.equal(p.button("apply").disabled, true);
  assert.equal(p.calls.dispose.length, 0);
});
