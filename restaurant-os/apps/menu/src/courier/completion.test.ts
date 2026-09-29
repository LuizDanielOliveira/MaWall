import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { mountCourierApp, type CourierAppDeps } from "./app.ts";
import {
  CourierRunError,
  parseRunView,
  type CourierRunView,
  type CourierStop,
} from "./api.ts";
import { captureCompletion, completionCompatibility } from "./completion.ts";
import { initialState, reduce } from "./state.ts";
import fixture from "./fixtures/run.json" with { type: "json" };

const { JSDOM } = createRequire(
  new URL("../../../web/package.json", import.meta.url),
)("jsdom");
const STOP = "del-1042";
const RUN = "5d7b3c2a-1f4e-4c8b-9a6d-2e1f0c9b8a71";
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const CODE = [1, 4, 7, 2, 5, 8].join("");
const codeField = 'input[data-action="code"]';

function view(): CourierRunView {
  const base = parseRunView(structuredClone(fixture));
  return {
    ...base,
    sync: { revision: 10, channel: null },
    doorV2: true,
    run: {
      ...base.run,
      id: RUN,
      dispatchedAt: base.serverNow,
      stops: base.run.stops.map((stop) => ({
        ...stop,
        attempt: { runId: RUN, no: 1 },
        ...(stop.deliveryId === STOP
          ? {
              requiresCode: true,
              payment: {
                method: "CASH_ON_DELIVERY",
                changeForCents: 10000,
                totalCents: 7000,
                declared: null,
                needsDeclaration: false,
                state: "DUE",
                basis: {
                  state: "DUE",
                  dueCents: 7000,
                  declarationRevision: null,
                },
                allowedMethods: ["CASH", "CREDIT_MACHINE", "DEBIT_MACHINE"],
                declaration: null,
              },
            }
          : {}),
      })),
    },
  };
}

function changed(
  from: CourierRunView,
  patch: Partial<CourierStop>,
  revision = 11,
): CourierRunView {
  return {
    ...from,
    sync: from.sync ? { ...from.sync, revision } : null,
    run: {
      ...from.run,
      stops: from.run.stops.map((stop) =>
        stop.deliveryId === STOP ? { ...stop, ...patch } : stop,
      ),
    },
  };
}
const verified = (from: CourierRunView) =>
  changed(from, { requiresCode: false });
const delivered = (from: CourierRunView) =>
  changed(
    from,
    {
      requiresCode: false,
      canDeliver: false,
      canArrive: false,
      status: "DELIVERED",
      courierReportedDeliveredAt: from.serverNow,
    },
    12,
  );

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

type Api = NonNullable<CourierAppDeps["api"]>;
type Call = { kind: "code" | "deliver"; key: string; json: string | null };
async function mount(base = view(), overrides: Partial<Api> = {}) {
  const dom = new JSDOM("<main id='root'></main>", {
    url: "https://portal.example/pedir/e/test-completion-session",
    pretendToBeVisual: true,
  });
  const win = dom.window;
  const root = win.document.getElementById("root") as HTMLElement;
  const previous = new Map<string, PropertyDescriptor | undefined>();
  const install = (name: string, value: unknown) => {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, {
      configurable: true,
      writable: true,
      value,
    });
  };
  for (const name of [
    "window",
    "document",
    "navigator",
    "location",
    "Element",
    "HTMLElement",
    "HTMLInputElement",
    "HTMLImageElement",
  ])
    install(name, win[name]);
  install("setInterval", () => 0);
  install("clearInterval", () => undefined);
  win.scrollTo = () => undefined;
  let latest = base;
  const calls: Call[] = [];
  const app = mountCourierApp(root, "test-completion-session", {
    api: {
      fetchRun: async () => latest,
      reportArrived: async () => latest,
      reportReturn: async () => latest,
      sendPosition: async () => null,
      ...overrides,
      verifyDeliveryCode: async (...args) => {
        calls.push({
          kind: "code",
          key: args[3]?.idempotencyKey ?? "",
          json: args[3]?.body ?? null,
        });
        return overrides.verifyDeliveryCode
          ? overrides.verifyDeliveryCode(...args)
          : verified(latest);
      },
      reportDelivered: async (...args) => {
        calls.push({
          kind: "deliver",
          key: args[3]?.idempotencyKey ?? "",
          json: args[3]?.body ?? null,
        });
        return overrides.reportDelivered
          ? overrides.reportDelivered(...args)
          : delivered(latest);
      },
    },
    store: null,
    geolocation: null,
    now: () => 1000,
    timeZone: "America/Sao_Paulo",
  });
  await tick();
  return {
    app,
    root,
    win,
    calls,
    set(next: CourierRunView) {
      latest = next;
    },
    click(selector: string) {
      const node = root.querySelector<HTMLElement>(selector);
      assert.ok(node, `missing ${selector}`);
      node.click();
    },
    type(value = CODE) {
      const field = root.querySelector<HTMLInputElement>(codeField);
      assert.ok(field);
      field.value = value;
      field.dispatchEvent(new win.Event("input", { bubbles: true }));
    },
    submit() {
      const form = root.querySelector("form[data-complete]");
      assert.ok(form, "completion form is mounted");
      form.dispatchEvent(
        new win.Event("submit", { bubbles: true, cancelable: true }),
      );
    },
    close() {
      app.destroy();
      win.close();
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    },
  };
}

test("V4-CMD02/03/12: one explicit gesture freezes two identities; sixth digit and duplicate submits do nothing", async () => {
  const base = view();
  const proof = deferred<CourierRunView>();
  const finish = deferred<CourierRunView>();
  const h = await mount(base, {
    verifyDeliveryCode: () => proof.promise,
    reportDelivered: () => finish.promise,
  });
  try {
    h.type();
    assert.equal(h.calls.length, 0);
    h.submit();
    h.submit();
    assert.equal(h.calls.length, 1);
    assert.equal(h.app.state().completion?.phase, "verifying");
    assert.equal(
      h.app.state().view?.run.stops.find((stop) => stop.deliveryId === STOP)
        ?.courierReportedDeliveredAt,
      null,
    );
    proof.resolve(verified(base));
    await tick();
    assert.deepEqual(
      h.calls.map((call) => call.kind),
      ["code", "deliver"],
    );
    assert.notEqual(
      h.calls[0]!.key.split(".").at(-1),
      h.calls[1]!.key.split(".").at(-1),
    );
    const body = JSON.parse(h.calls[1]!.json!);
    assert.deepEqual(body.paymentBasis, {
      state: "DUE",
      dueCents: 7000,
      declarationRevision: null,
    });
    assert.deepEqual(body.payment.parts, [
      { method: "CASH", amountCents: 7000, tenderedCents: 10000 },
    ]);
    assert.equal(body.runId, RUN);
    assert.equal(body.attempt, 1);
    assert.equal("code" in body, false);
    assert.equal(h.app.state().codeDraft, null);
    assert.equal(h.app.state().announce, "");
    finish.resolve(delivered(base));
    await tick();
    assert.equal(h.app.state().completion, null);
    assert.ok(
      h.app.state().view?.run.stops.find((stop) => stop.deliveryId === STOP)
        ?.courierReportedDeliveredAt,
    );
  } finally {
    h.close();
  }
});

test("V4: retorno incerto não é confirmado pela corrida seguinte já retornada", async () => {
  const current = view();
  const base = {
    ...current,
    run: {
      ...current.run,
      canReturn: true,
      stops: current.run.stops.map((stop) => ({
        ...stop,
        requiresCode: false,
        canArrive: false,
        canDeliver: false,
        courierReportedDeliveredAt: current.serverNow,
      })),
    },
  };
  let posts = 0;
  const h = await mount(base, {
    reportReturn: async () => {
      posts++;
      throw new CourierRunError("network", 0);
    },
    fetchReceipt: async () => null,
  });
  try {
    h.click('[data-action="return"]');
    await tick();
    assert.equal(posts, 1);
    assert.equal(h.app.state().commands[0]?.phase, "uncertain");
    h.set({
      ...base,
      sync: { revision: 11, channel: null },
      run: {
        ...base.run,
        id: "run-B",
        canReturn: false,
        courierReportedReturnAt: base.serverNow,
      },
    });
    await h.app.refresh();
    await tick();
    assert.equal(posts, 1, "não reenvia o retorno de A ao observar B");
    assert.equal(h.app.state().commands.length, 0);
    assert.equal(
      h.app.state().notice?.tone,
      "error",
      "descarta como obsoleto, nunca anuncia sucesso de A",
    );
    assert.match(h.app.state().announce, /outra tentativa ou corrida/);
    assert.equal(h.app.state().view?.run.id, "run-B");
  } finally {
    h.close();
  }
});

test("V4-CMD04: definitive wrong code ends the intent; corrected code creates a new proof identity", async () => {
  const base = view();
  let attempts = 0;
  const h = await mount(base, {
    verifyDeliveryCode: async () => {
      if (++attempts === 1)
        throw new CourierRunError(
          "conflict",
          409,
          null,
          "DELIVERY_CODE_WRONG",
          3,
        );
      return verified(base);
    },
  });
  try {
    h.type();
    h.submit();
    await tick();
    assert.equal(h.calls.length, 1);
    assert.equal(h.app.state().completion, null);
    assert.equal(h.app.state().codeDraft, null);
    h.type();
    h.submit();
    await tick();
    assert.deepEqual(
      h.calls.map((call) => call.kind),
      ["code", "code", "deliver"],
    );
    assert.notEqual(h.calls[0]!.key, h.calls[1]!.key);
  } finally {
    h.close();
  }
});

test("V4-CMD05: uncertain verification retries the exact proof envelope then continues the original declaration", async () => {
  const base = view();
  let attempts = 0;
  const h = await mount(base, {
    verifyDeliveryCode: async () => {
      if (++attempts === 1) throw new CourierRunError("network", 0);
      return verified(base);
    },
  });
  try {
    h.type();
    h.submit();
    await tick();
    assert.equal(h.calls.length, 1);
    assert.equal(h.app.state().commands[0]?.phase, "uncertain");
    h.click('[data-action="reconcile"]');
    await tick();
    assert.deepEqual(h.calls[1], h.calls[0]);
    assert.equal(h.calls[2]?.kind, "deliver");
  } finally {
    h.close();
  }
});

test("V4-CMD05: admitted proof after a lost reply continues without another verification request", async () => {
  const base = view();
  const h = await mount(base, {
    verifyDeliveryCode: async () => {
      throw new CourierRunError("network", 0);
    },
  });
  try {
    h.type();
    h.submit();
    await tick();
    h.set(verified(base));
    await h.app.refresh();
    await tick();
    assert.deepEqual(
      h.calls.map((call) => call.kind),
      ["code", "deliver"],
    );
  } finally {
    h.close();
  }
});

test("V4-CMD06: delivery uncertainty preserves the accepted code and exact delivery bytes", async () => {
  const base = view();
  let attempts = 0;
  const h = await mount(base, {
    reportDelivered: async () => {
      if (++attempts === 1) throw new CourierRunError("network", 0);
      return delivered(base);
    },
  });
  try {
    h.type();
    h.submit();
    await tick();
    assert.equal(h.app.state().codeOk?.stopId, STOP);
    assert.equal(h.app.state().commands[0]?.envelope.kind, "deliver");
    h.click('[data-action="reconcile"]');
    await tick();
    assert.deepEqual(
      h.calls.map((call) => call.kind),
      ["code", "deliver", "deliver"],
    );
    assert.deepEqual(h.calls[1], h.calls[2]);
  } finally {
    h.close();
  }
});

for (const reason of ["cancel", "tab", "pagehide", "destroy"] as const) {
  test(`V4-CMD09: ${reason} before verification response prevents a late delivery`, async () => {
    const base = view();
    const proof = deferred<CourierRunView>();
    const h = await mount(base, { verifyDeliveryCode: () => proof.promise });
    try {
      h.type();
      h.submit();
      if (reason === "cancel") h.click('[data-action="completion-cancel"]');
      if (reason === "tab") {
        h.win.location.hash = "ajustes";
        h.win.dispatchEvent(new h.win.Event("hashchange"));
        assert.equal(h.app.state().tab, "posicao");
      }
      if (reason === "pagehide")
        h.win.dispatchEvent(new h.win.Event("pagehide"));
      if (reason === "destroy") h.app.destroy();
      proof.resolve(verified(base));
      await tick();
      assert.equal(h.calls.length, 1);
    } finally {
      h.close();
    }
  });
}

for (const reason of [
  "payment",
  "policy",
  "attempt",
  "run",
  "cancelled",
  "replan",
] as const) {
  test(`V4-CMD07/08/10: ${reason} changing while proof is in flight invalidates continuation`, async () => {
    const base = view();
    const proof = deferred<CourierRunView>();
    const h = await mount(base, { verifyDeliveryCode: () => proof.promise });
    try {
      h.type();
      h.submit();
      const payment = base.run.stops.find(
        (stop) => stop.deliveryId === STOP,
      )!.payment!;
      let newer = changed(
        base,
        reason === "payment"
          ? {
              payment: {
                ...payment,
                basis: {
                  state: "PAID",
                  dueCents: 0,
                  declarationRevision: null,
                },
              },
            }
          : reason === "policy"
            ? { payment: { ...payment, allowedMethods: ["CREDIT_MACHINE"] } }
            : reason === "attempt"
              ? { attempt: { runId: RUN, no: 2 } }
              : reason === "cancelled"
                ? { status: "CANCELLED", canDeliver: false }
                : {},
        12,
      );
      if (reason === "run")
        newer = { ...newer, run: { ...newer.run, id: "other-run" } };
      if (reason === "replan")
        newer = {
          ...newer,
          planUpdate: {
            runId: RUN,
            revision: 2,
            appliedAt: base.serverNow,
            ackRequired: true,
            receivedAt: base.serverNow,
            acknowledgedAt: null,
          },
        };
      h.set(newer);
      await h.app.refresh();
      proof.resolve(verified(base));
      await tick();
      assert.equal(h.calls.length, 1);
      assert.equal(h.app.state().completion, null);
    } finally {
      h.close();
    }
  });
}

test("V4-CMD01/11: refreshed server proof or a prepaid stop needs one delivery gesture and no code", async () => {
  const base = verified(view());
  const stop = base.run.stops.find((entry) => entry.deliveryId === STOP)!;
  const paid = changed(base, {
    payment: {
      ...stop.payment!,
      state: "PAID",
      method: "PREPAID",
      basis: { state: "PAID", dueCents: 0, declarationRevision: null },
    },
  });
  const h = await mount(paid);
  try {
    h.click(`[data-action="deliver"][data-id="${STOP}"]`);
    await tick();
    assert.deepEqual(
      h.calls.map((call) => call.kind),
      ["deliver"],
    );
    assert.equal("payment" in JSON.parse(h.calls[0]!.json!), false);
  } finally {
    h.close();
  }
});

test("V4-CMD02: payment choice is validated before spending a verification attempt", async () => {
  const base = view();
  const payment = base.run.stops.find(
    (stop) => stop.deliveryId === STOP,
  )!.payment!;
  const h = await mount(
    changed(base, { payment: { ...payment, method: "CARD_ON_DELIVERY" } }, 10),
  );
  try {
    h.type();
    h.submit();
    await tick();
    assert.equal(h.calls.length, 0);
    assert.ok(h.app.state().declarationError);
    h.click('[data-action="pay"][data-method="method:CREDIT_MACHINE"]');
    h.submit();
    await tick();
    assert.deepEqual(
      h.calls.map((call) => call.kind),
      ["code", "deliver"],
    );
    assert.equal(
      JSON.parse(h.calls[1]!.json!).payment.parts[0].method,
      "CREDIT_MACHINE",
    );
  } finally {
    h.close();
  }
});

test("V4-CMD04: locked verification remains refused without an automatic retry", async () => {
  const h = await mount(view(), {
    verifyDeliveryCode: async () => {
      throw new CourierRunError(
        "conflict",
        409,
        null,
        "DELIVERY_CODE_LOCKED",
        0,
      );
    },
  });
  try {
    h.type();
    h.submit();
    await tick();
    h.submit();
    await tick();
    assert.equal(h.calls.length, 1);
    assert.equal(h.app.state().codeError?.locked, true);
  } finally {
    h.close();
  }
});

test("V4-CMD10: revoked link during proof discards the continuation and private view", async () => {
  const h = await mount(view(), {
    verifyDeliveryCode: async () => {
      throw new CourierRunError("gone", 404);
    },
  });
  try {
    h.type();
    h.submit();
    await tick();
    assert.equal(h.app.state().phase, "gone");
    assert.equal(h.app.state().view, null);
    assert.equal(h.app.state().completion, null);
    assert.equal(h.app.state().codeDraft, null);
    assert.equal(h.calls.length, 1);
  } finally {
    h.close();
  }
});

test("V4-CMD02: legacy API keeps its original wire shape through unified completion", async () => {
  const base = parseRunView(structuredClone(fixture));
  const legacy = changed(base, { requiresCode: true });
  const h = await mount(legacy);
  try {
    h.type();
    h.submit();
    await tick();
    assert.deepEqual(
      h.calls.map((call) => call.kind),
      ["code", "deliver"],
    );
    assert.deepEqual(Object.keys(JSON.parse(h.calls[0]!.json!)), ["code"]);
    assert.equal(h.calls[1]!.json, null);
  } finally {
    h.close();
  }
});

test("V4-UX07: composition is left intact; normalization preserves the caret and never submits", async () => {
  const h = await mount();
  try {
    const field = h.root.querySelector<HTMLInputElement>(codeField)!;
    field.focus();
    field.dispatchEvent(new h.win.Event("compositionstart", { bubbles: true }));
    h.type("12-34");
    assert.equal(field.value, "12-34");
    h.submit();
    assert.equal(h.calls.length, 0);
    field.setSelectionRange(3, 3);
    field.dispatchEvent(new h.win.Event("compositionend", { bubbles: true }));
    assert.equal(field.value, "1234");
    assert.equal(field.selectionStart, 2);
    assert.equal(h.calls.length, 0);
  } finally {
    h.close();
  }
});

test("V4-UX01: old and new tab hashes preserve the stop draft; navigation preference works without storage", async () => {
  const h = await mount();
  try {
    h.type(CODE.slice(0, 3));
    for (const [hash, tab] of [
      ["ajustes", "posicao"],
      ["posicao", "posicao"],
      ["corridas", "hoje"],
      ["hoje", "hoje"],
      ["agora", "agora"],
    ]) {
      h.win.location.hash = hash;
      h.win.dispatchEvent(new h.win.Event("hashchange"));
      assert.equal(h.app.state().tab, tab);
      assert.equal(h.app.state().codeDraft?.value, CODE.slice(0, 3));
    }
    h.win.location.hash = "ajustes";
    h.win.dispatchEvent(new h.win.Event("hashchange"));
    h.click('[data-action="navigation-preference"][data-provider="waze"]');
    assert.equal(h.app.state().navigationApp, "waze");
    h.win.location.hash = "agora";
    h.win.dispatchEvent(new h.win.Event("hashchange"));
    assert.ok(
      h.root.querySelector('a[data-action="navigate"][data-provider="waze"]'),
    );
    assert.equal(h.calls.length, 0);
  } finally {
    h.close();
  }
});

test("V4-NAV01: choosing a navigator preserves the native link through activation", async () => {
  const h = await mount();
  try {
    const anchor = h.root.querySelector<HTMLAnchorElement>(
      'a[data-action="navigate"][data-provider="google"]',
    )!;
    // Prevent an actual external navigation in this local DOM test, after
    // the app listener has handled the preference and before default action.
    h.root.addEventListener("click", (event) => event.preventDefault(), {
      once: true,
    });
    anchor.click();
    assert.equal(anchor.isConnected, true);
    assert.equal(h.app.state().navigationApp, "google");
    assert.equal(anchor.getAttribute("referrerpolicy"), "no-referrer");
    assert.equal(anchor.rel, "noopener noreferrer");
    await h.app.refresh();
    assert.ok(
      h.root.querySelector('a.crun-navigation-main[data-provider="google"]'),
    );
    assert.equal(h.calls.length, 0);
  } finally {
    h.close();
  }
});

test("V4-SEC01: a late history response cannot repaint a new session after destroy", async () => {
  const pending = deferred<unknown>();
  const h = await mount(view(), { fetchRuns: () => pending.promise });
  try {
    h.type();
    h.win.location.hash = "hoje";
    h.win.dispatchEvent(new h.win.Event("hashchange"));
    h.click('[data-action="runs"]');
    assert.equal(h.app.state().runs?.busy, true);
    h.app.destroy();
    assert.equal(h.app.state().view, null);
    assert.equal(h.app.state().codeDraft, null);
    assert.equal(h.app.state().runs, null);
    assert.equal(h.root.childElementCount, 0);
    const replacement = h.win.document.createElement("p");
    replacement.textContent = "Another session owns this surface";
    h.root.replaceChildren(replacement);
    pending.resolve({
      items: [
        {
          runId: RUN,
          code: "old-run",
          dispatchedAt: view().serverNow,
          financialState: "PENDING",
        },
      ],
      nextCursor: null,
    });
    await tick();
    assert.equal(h.root.firstElementChild, replacement);
    assert.equal(h.app.state().runs, null);
    // Even a repeated teardown must leave the next session's DOM intact.
    h.app.destroy();
    assert.equal(h.root.firstElementChild, replacement);
  } finally {
    h.close();
  }
});

test("completion context accepts proof revision only; code is absent from guard fingerprints", () => {
  const base = view();
  const state = reduce(initialState(), {
    type: "snapshot",
    view: base,
    receivedAt: 0,
    generation: 0,
    startedEpoch: 0,
  });
  const intent = captureCompletion(
    state,
    STOP,
    { paymentBasis: base.run.stops[1]!.payment!.basis },
    CODE,
    { delivery: "delivery-intent", verification: "proof-intent" },
  );
  assert.equal(intent.identity.includes(CODE), false);
  assert.equal(intent.payment.includes(CODE), false);
  assert.equal(
    completionCompatibility({ ...state, view: verified(base) }, intent),
    "same",
  );
  assert.equal(
    completionCompatibility(
      { ...state, sync: { ...state.sync, generation: 1 } },
      intent,
    ),
    "inactive",
  );
});

for (const input of ["pointer", "keyboard"] as const) {
  test(`V4-CMD08: ${input} gesture cannot cross a redispatch of the same delivery ID`, async () => {
    const base = verified(view());
    const h = await mount(base);
    try {
      const selector = `[data-action="deliver"][data-id="${STOP}"]`;
      const button = h.root.querySelector<HTMLElement>(selector)!;
      button.focus();
      button.dispatchEvent(
        input === "pointer"
          ? new h.win.Event("pointerdown", { bubbles: true })
          : new h.win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      h.set(changed(base, { attempt: { runId: RUN, no: 2 } }, 12));
      await h.app.refresh();
      h.click(selector);
      await tick();
      assert.equal(h.calls.length, 0);
      assert.ok(h.app.state().declarationError);
    } finally {
      h.close();
    }
  });
}

test("V4-UX07: accepted completion does not steal focus from another interaction", async () => {
  const base = verified(view());
  const finish = deferred<CourierRunView>();
  const h = await mount(base, { reportDelivered: () => finish.promise });
  try {
    const button = h.root.querySelector<HTMLElement>(
      `[data-action="deliver"][data-id="${STOP}"]`,
    )!;
    button.focus();
    button.click();
    // A real independent control survives the localized DOM patch.
    const tab = h.root.querySelector<HTMLElement>('[data-tab="posicao"]')!;
    assert.ok(tab);
    tab.focus();
    finish.resolve(delivered(base));
    await tick();
    assert.equal(h.win.document.activeElement, tab);
  } finally {
    h.close();
  }
});

test("V4-CMD12 redesign: a suspended visual scheduler and animation cancellation never hold the authorized command", async () => {
  const base = view();
  const proof = deferred<CourierRunView>();
  const h = await mount(base, { verifyDeliveryCode: () => proof.promise });
  const queued: FrameRequestCallback[] = [];
  let visualRan = false;
  h.win.requestAnimationFrame = (callback: FrameRequestCallback) => {
    queued.push(callback);
    return queued.length;
  };
  try {
    h.win.requestAnimationFrame(() => {
      visualRan = true;
    });
    h.type();
    h.submit();
    assert.equal(h.calls.length, 1, "proof starts before any animation frame");
    h.root
      .querySelector(`[data-stop="${STOP}"]`)!
      .dispatchEvent(new h.win.Event("animationcancel", { bubbles: true }));
    proof.resolve(verified(base));
    await tick();
    await tick();
    assert.deepEqual(
      h.calls.map((call) => call.kind),
      ["code", "deliver"],
    );
    assert.equal(h.app.state().completion, null);
    assert.equal(
      h.app.state().view?.run.stops.find((stop) => stop.deliveryId === STOP)
        ?.canDeliver,
      false,
    );
    assert.equal(
      visualRan,
      false,
      "no animation frame was released by the harness",
    );
    assert.equal(queued.length, 1);
  } finally {
    h.close();
  }
});
