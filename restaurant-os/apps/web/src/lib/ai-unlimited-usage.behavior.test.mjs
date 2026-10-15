import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent, mount } from "./test-support/component-harness.mjs";

const { UsageMeter } = loadComponent(
  "components/commercial/SubscriptionPanel.tsx",
  {
    "react-i18next": {
      useTranslation: () => ({ t: (key, values) => values?.value ?? key }),
    },
    "../../lib/api": { api: {} },
    "../../ui/formatters": { formatNumber: (value) => String(value) },
    "./SubscriptionSelfService": { SubscriptionSelfService: () => null },
  },
);

test("unlimited AI shows measured consumption without percentage or exhausted styling", async () => {
  const props = {
    entitlement: {
      capability: "ai.requests.month",
      enabled: true,
      limit: null,
    },
    consumed: 1_000_000,
    reserved: 50,
  };
  const view = await mount(UsageMeter, props);
  try {
    assert.match(view.element.textContent, /commercial.subscription.noLimit/);
    assert.match(view.element.textContent, /1000000/);
    assert.equal(view.element.querySelector('[role="progressbar"]'), null);
    assert.equal(view.element.querySelector(".is-critical, .is-warning"), null);
    await view.render({
      ...props,
      entitlement: { ...props.entitlement, enabled: false },
    });
    assert.match(
      view.element.textContent,
      /commercial.subscription.unavailable/,
    );
    assert.ok(view.element.querySelector(".is-disabled"));
  } finally {
    await view.unmount();
  }
});

test("bounded non-AI services retain their quota meter", async () => {
  const view = await mount(UsageMeter, {
    entitlement: {
      capability: "partner_api.requests.monthly",
      enabled: true,
      limit: 100,
    },
    consumed: 90,
    reserved: 0,
  });
  try {
    assert.equal(
      view.element
        .querySelector('[role="progressbar"]')
        .getAttribute("aria-valuemax"),
      "100",
    );
    assert.ok(view.element.querySelector(".is-critical"));
    assert.match(view.element.textContent, /90 \/ 100/);
  } finally {
    await view.unmount();
  }
});
