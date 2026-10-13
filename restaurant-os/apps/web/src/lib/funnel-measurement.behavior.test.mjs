import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

// Layout is outside jsdom; the Modal and its focus lifecycle remain real.
window.HTMLElement.prototype.getClientRects = function () {
  return this.isConnected ? [{ width: 1, height: 1 }] : [];
};
globalThis.getComputedStyle = (element) => new Proxy(window.getComputedStyle(element), {
  get: (target, key) => key === "scrollbarGutter" ? "stable" : Reflect.get(target, key),
});

const { FunnelMeasurement } = loadComponent(
  "components/settings/storefront/home/FunnelMeasurement.tsx",
  {
    "react-i18next": {
      useTranslation: () => ({ t: (key) => key, i18n: { language: "pt-BR" } }),
    },
    "../engine-context": {
      useStorefrontEngine: () => ({ data: { funnel: { windowHours: 24 } } }),
    },
  },
);

for (const dismissal of ["Escape", "close button"]) {
  test(`funnel method restores its pointer launcher after ${dismissal}`, async () => {
    const previous = document.createElement("main");
    previous.tabIndex = -1;
    document.body.append(previous);
    const view = await mount(FunnelMeasurement);
    try {
      previous.focus();
      const trigger = view.element.querySelector(".sfx-funnel-method");
      // click() deliberately does not focus the trigger first: this reproduces
      // WebKit pointer activation while another element retains DOM focus.
      await click(trigger);
      const close = document.querySelector(".ds-modal-close");
      assert.ok(close);
      await waitFor(() => document.activeElement === close);
      if (dismissal === "Escape") {
        await act(async () => close.dispatchEvent(new window.KeyboardEvent("keydown", {
          key: "Escape", bubbles: true, cancelable: true,
        })));
      } else await click(close);
      await waitFor(() => document.querySelector('[role="dialog"]') == null);
      assert.equal(document.activeElement === trigger, true, "return to the actual launcher, not the previously focused page");
    } finally {
      await view.unmount();
      previous.remove();
    }
  });
}
