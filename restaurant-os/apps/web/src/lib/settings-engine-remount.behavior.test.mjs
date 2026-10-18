import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  deferred,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;

function harness() {
  const session = loadComponent("components/settings/kit/kit-session.ts");
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const initial = {
    timezone: "America/Sao_Paulo",
    currency: "BRL",
    locale: "pt-BR",
    serviceFeePercent: 10,
  };
  const server = new Map([
    ["a", { ...initial }],
    ["b", { ...initial, currency: "EUR" }],
  ]);
  const control = { scope: "a", hold: null, failure: null };
  const calls = [];
  const acknowledgements = [];
  const drafts = new Map();
  const api = {
    branchSettings: async () => ({ ...server.get(control.scope) }),
    updateBranchSettings: async (token, patch) => {
      const scope = control.scope;
      calls.push({ scope, token, patch });
      if (control.hold) await control.hold.promise;
      if (control.failure) throw new Error(control.failure);
      const updated = { ...server.get(scope), ...patch };
      server.set(scope, updated);
      return { ...updated };
    },
  };
  const { useBranchSettingsEngine } = loadComponent(
    "components/settings/kit/branch-settings-engine.ts",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../../lib/api": { api },
      "../../../lib/operator-error": {
        operatorErrorMessage: (error) => error.message,
      },
      "../../remote-data/use-online-status": { useOnlineStatus: () => true },
      "./kit-session": session,
    },
  );
  let engine;
  function Probe({ scope = "a", tab = "general", token = "cookie-session" }) {
    if (!drafts.has(scope))
      drafts.set(scope, (update) => acknowledgements.push({ scope, update }));
    engine = useBranchSettingsEngine({
      token,
      canView: true,
      canManage: true,
      sessionScope: scope,
      tab,
      onSessionChange: drafts.get(scope),
    });
    return null;
  }
  function Host({ visible = true, generation = 0, ...props }) {
    return visible ? h(Probe, { key: generation, ...props }) : null;
  }
  return {
    client,
    control,
    calls,
    server,
    session,
    acknowledgements,
    get engine() {
      return engine;
    },
    async open() {
      const view = await mount(Host, {}, (child) =>
        h(QueryClientProvider, { client }, child),
      );
      await waitFor(() => engine.authorityKnown);
      return view;
    },
  };
}

test("a pending save and its failure survive leaving the tab; retry uses the original requested value", async () => {
  const app = harness();
  const view = await app.open();
  try {
    const hold = deferred();
    app.control.hold = hold;
    let save;
    await act(async () => {
      save = app.engine.commit({ currency: "USD" });
    });
    await waitFor(() => app.calls.length === 1);
    await view.render({ visible: false });
    await view.render({ generation: 1 });
    assert.equal(
      app.engine.saving,
      true,
      "the remounted tab must not report saved",
    );
    assert.equal(app.engine.writable, false);
    let duplicate;
    await act(async () => {
      duplicate = await app.engine.commit({ locale: "en-US" });
    });
    assert.equal(duplicate, false);
    assert.equal(app.calls.length, 1);
    await act(async () => {
      hold.reject(new Error("Provider unavailable"));
      await save;
    });
    await flush();
    assert.equal(app.engine.saving, false);
    assert.equal(app.engine.failure, "Provider unavailable");
    assert.equal(app.engine.fields.currency.state, "error");
    assert.equal(app.engine.data.currency, "BRL");
    await view.render({ generation: 2 });
    assert.equal(
      app.engine.failure,
      "Provider unavailable",
      "failure remains until resolved or discarded",
    );
    app.control.hold = null;
    let retried;
    await act(async () => {
      retried = await app.engine.retry("currency");
    });
    assert.equal(retried, true);
    assert.deepEqual(
      app.calls.map((call) => call.patch),
      [{ currency: "USD" }, { currency: "USD" }],
    );
    assert.equal(app.engine.data.currency, "USD");
    assert.equal(app.engine.failure, null);
    assert.equal(app.engine.fields.currency.state, "saved");
  } finally {
    await view.unmount();
    app.client.clear();
  }
});

test("different tabs share one PATCH barrier and acknowledge the successful reply after remount", async () => {
  const app = harness();
  const view = await app.open();
  try {
    const hold = deferred();
    app.control.hold = hold;
    let first;
    await act(async () => {
      first = app.engine.commit({ currency: "USD" });
    });
    await waitFor(() => app.calls.length === 1);
    await view.render({ generation: 1, tab: "financial" });
    assert.equal(app.engine.saving, true);
    assert.equal(app.engine.writable, false);
    let second;
    await act(async () => {
      second = await app.engine.commit({ serviceFeePercent: 12 });
    });
    assert.equal(second, false);
    assert.equal(
      app.calls.length,
      1,
      "another tab cannot create an out-of-order PATCH",
    );
    await act(async () => {
      hold.resolve();
      await first;
    });
    app.control.hold = null;
    await waitFor(() => app.engine.data.currency === "USD");
    await view.render({ generation: 2 });
    assert.equal(app.engine.fields.currency.state, "saved");
    assert.equal(app.engine.failure, null);
    await act(async () => {
      second = await app.engine.commit({ serviceFeePercent: 12 });
    });
    assert.equal(second, true);
    assert.equal(app.acknowledgements.length, 2);
    assert.deepEqual(app.client.getQueryData(["branch-settings"]), {
      ...app.server.get("a"),
      currency: "USD",
      serviceFeePercent: 12,
    });
  } finally {
    await view.unmount();
    app.client.clear();
  }
});

test("a late reply for a replaced identity never enters its cache or write state, even with the same cookie token", async () => {
  for (const reject of [false, true]) {
    const app = harness();
    const view = await app.open();
    try {
      const hold = deferred();
      app.control.hold = hold;
      let first;
      await act(async () => {
        first = app.engine.commit({ currency: "USD" });
      });
      await waitFor(() => app.calls.length === 1);
      app.control.scope = "b";
      await act(async () => {
        app.client.removeQueries({ queryKey: ["branch-settings"] });
      });
      await view.render({ generation: 1, scope: "b" });
      await waitFor(() => app.engine.data?.currency === "EUR");
      assert.equal(app.engine.saving, false, "B does not inherit A's status");
      const injected = [];
      const set = app.client.setQueryData.bind(app.client);
      app.client.setQueryData = (key, value, options) => {
        if (key[0] === "branch-settings") injected.push(value);
        return set(key, value, options);
      };
      await act(async () => {
        if (reject) hold.reject(new Error("Old identity failed"));
        else hold.resolve();
        await first;
      });
      await flush();
      assert.deepEqual(injected, []);
      assert.equal(app.engine.data.currency, "EUR");
      assert.deepEqual(app.engine.fields, {});
      assert.equal(app.engine.lastSavedAt, null);
      assert.equal(app.engine.failure, null);
      await view.render({ generation: 2, scope: "b" });
      assert.deepEqual(
        app.engine.fields,
        {},
        "remount cannot resurrect A's success or error",
      );
    } finally {
      await view.unmount();
      app.client.clear();
    }
  }
});

test("discarding one task or acknowledging a no-op clears only that task's errors", async () => {
  const app = harness();
  const view = await app.open();
  try {
    app.control.failure = "Write refused";
    await act(async () => {
      await app.engine.commit({ currency: "USD" });
    });
    await act(async () => {
      await app.engine.commit({ serviceFeePercent: 12 });
    });
    assert.equal(app.engine.fields.currency.state, "error");
    assert.equal(app.engine.fields.serviceFeePercent.state, "error");
    await act(async () => {
      app.engine.clearErrors(["serviceFeePercent"]);
    });
    assert.equal(app.engine.fields.serviceFeePercent, undefined);
    assert.equal(
      app.engine.failure,
      "Write refused",
      "the other task's failure remains visible",
    );
    let retried;
    await act(async () => {
      retried = await app.engine.retry("serviceFeePercent");
    });
    assert.equal(retried, false, "discarded requests cannot be retried");
    // A timeout may have applied on the server. A confirmed reread now equals
    // the requested value: retry must acknowledge it without another PATCH.
    app.server.get("a").currency = "USD";
    await act(async () => {
      await app.engine.refetch();
    });
    await waitFor(
      () => app.engine.data.currency === "USD" && app.engine.writable,
    );
    const before = app.calls.length;
    await act(async () => {
      retried = await app.engine.retry("currency");
    });
    assert.equal(retried, true);
    assert.equal(app.calls.length, before);
    assert.equal(app.engine.failure, null);
    assert.equal(app.engine.fields.currency, undefined);
  } finally {
    await view.unmount();
    app.client.clear();
  }
});

test("saving a task acknowledges its unchanged requested fields only when the reply still confirms them", async () => {
  for (const concurrentChange of [false, true]) {
    const app = harness();
    app.server.set("a", {
      ...app.server.get("a"),
      defaultDiscountLimit: 7,
      allowCourtesy: false,
    });
    const view = await app.open();
    try {
      const hold = deferred();
      app.control.hold = hold;
      let saved;
      await act(async () => {
        saved = app.engine.commit({
          serviceFeePercent: 12,
          defaultDiscountLimit: 7,
        });
      });
      await waitFor(() => app.calls.length === 1);
      assert.deepEqual(app.calls[0].patch, { serviceFeePercent: 12 });
      if (concurrentChange) app.server.get("a").defaultDiscountLimit = 9;
      await act(async () => {
        hold.resolve();
        await saved;
      });
      const remaining = app.acknowledgements.at(-1).update({
        baseline: {
          serviceFeePercent: 10,
          defaultDiscountLimit: 5,
          allowCourtesy: false,
        },
        draft: {
          serviceFeePercent: 12,
          defaultDiscountLimit: 7,
          allowCourtesy: true,
        },
      });
      assert.deepEqual(
        remaining.draft,
        concurrentChange
          ? { defaultDiscountLimit: 7, allowCourtesy: true }
          : { allowCourtesy: true },
      );
      assert.equal(remaining.baseline.allowCourtesy, false);
      if (concurrentChange)
        assert.equal(remaining.baseline.defaultDiscountLimit, 5);
    } finally {
      await view.unmount();
      app.client.clear();
    }
  }
});
