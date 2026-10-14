import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

window.matchMedia = () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});
window.HTMLElement.prototype.getClientRects = function () {
  return this.isConnected ? [{}] : [];
};
globalThis.getComputedStyle = (element) =>
  new Proxy(window.getComputedStyle(element), {
    get: (target, key) =>
      key === "scrollbarGutter" ? "stable" : Reflect.get(target, key),
  });

function fixture() {
  const calls = { created: [], refreshed: [], success: [], invalidated: [] };
  const pending = deferred();
  const polls = new Map();
  let nextTimer = 1;
  const originalSet = window.setInterval;
  const originalClear = window.clearInterval;
  window.setInterval = (callback) => {
    const id = nextTimer++;
    polls.set(id, callback);
    return id;
  };
  window.clearInterval = (id) => polls.delete(id);
  const charge = (id) => ({
    id,
    status: "WAITING",
    amountCents: 1200,
    qrText: `code-${id}`,
    qrImageUrl: `https://example.test/${id}.png`,
  });
  const { PixChargeButton } = loadComponent(
    "components/billing/PixChargeButton.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "@tanstack/react-query": {
        useQueryClient: () => ({
          invalidateQueries: (value) => calls.invalidated.push(value),
        }),
      },
      "../../auth/use-auth": { useAuth: () => ({ token: "test-token" }) },
      "../../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({}),
      },
      "../../lib/pix-online-capability.js": {
        canOfferPixOnline: () => true,
        isPixOnlineUnavailableError: () => false,
      },
      "../../lib/operator-error": { operatorErrorMessage: () => "error" },
      "../../ui/components": {
        useToast: () => ({
          success: (message) => calls.success.push(message),
          danger() {},
        }),
      },
      "./billing.utils": { formatMoney: (value) => String(value) },
      "../../lib/api": {
        api: {
          payments: {
            createPixCharge: async () => {
              const id = calls.created.length ? "B" : "A";
              calls.created.push(id);
              return charge(id);
            },
            refreshCharge: async (_token, id) => {
              calls.refreshed.push(id);
              return pending.promise;
            },
          },
        },
      },
    },
  );
  return {
    PixChargeButton,
    calls,
    pending,
    polls,
    charge,
    restore() {
      window.setInterval = originalSet;
      window.clearInterval = originalClear;
    },
  };
}

test("closing Pix stops polling immediately and ignores an already requested settlement", async () => {
  const f = fixture();
  const view = await mount(f.PixChargeButton, {
    billId: "bill",
    remainingCents: 1200,
  });
  try {
    await click(view.element.querySelector("button"));
    assert.equal(f.polls.size, 1);
    const pendingPoll = [...f.polls.values()][0]();
    assert.deepEqual(f.calls.refreshed, ["A"]);
    await click(document.querySelector('[aria-label="billing.pix.close"]'));
    assert.ok(
      document.querySelector('[role="dialog"]'),
      "visual exit still retains the dialog",
    );
    assert.equal(
      f.polls.size,
      0,
      "logical close ends the timer before the visual exit",
    );
    await act(async () => {
      f.pending.resolve({ ...f.charge("A"), status: "SETTLED" });
      await pendingPoll;
    });
    assert.deepEqual(f.calls.success, []);
    assert.deepEqual(f.calls.invalidated, []);
    assert.deepEqual(
      f.calls.created,
      ["A"],
      "closing does not create or repeat a payment",
    );
  } finally {
    await view.unmount();
    f.restore();
  }
});

test("an in-flight response from closed charge A cannot replace or dismiss newly opened charge B", async () => {
  const f = fixture();
  const view = await mount(f.PixChargeButton, {
    billId: "bill",
    remainingCents: 1200,
  });
  try {
    await click(view.element.querySelector("button"));
    const oldDialog = document.querySelector('[role="dialog"]');
    const pendingPoll = [...f.polls.values()][0]();
    await click(document.querySelector('[aria-label="billing.pix.close"]'));
    await click(view.element.querySelector("button"));
    const newDialog = document.querySelector('[role="dialog"]');
    assert.notEqual(newDialog, oldDialog);
    assert.equal(
      newDialog.querySelector("img").getAttribute("src"),
      "https://example.test/B.png",
    );
    await act(async () => {
      f.pending.resolve({ ...f.charge("A"), status: "SETTLED" });
      await pendingPoll;
    });
    assert.equal(document.querySelector('[role="dialog"]'), newDialog);
    assert.equal(
      newDialog.querySelector("img").getAttribute("src"),
      "https://example.test/B.png",
    );
    assert.deepEqual(f.calls.success, []);
    assert.deepEqual(f.calls.invalidated, []);
    assert.deepEqual(f.calls.created, ["A", "B"]);
    assert.equal(f.polls.size, 1);
  } finally {
    await view.unmount();
    f.restore();
  }
});
