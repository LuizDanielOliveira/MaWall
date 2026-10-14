import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const context = loadComponent("ui/dialog-presence-context.ts");
const presence = loadComponent("ui/dialog-presence.tsx", {
  "./dialog-presence-context": context,
});
const { DialogPresence, DialogSurface } = presence;
const { Modal } = loadComponent("ui/components/Modal.tsx", {
  "../dialog-presence-context": context,
  "../../lib/section-portals": { useSectionPortalTarget: () => document.body },
  "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
});
const { Drawer } = loadComponent("components/ui/Drawer.tsx", {
  "../../ui/dialog-presence-context": context,
  "../../lib/section-portals": { useSectionPortalTarget: () => document.body },
});
const h = React.createElement;
const media = new window.EventTarget();
media.matches = false;
window.matchMedia = () => media;
window.HTMLElement.prototype.getClientRects = function () {
  return this.isConnected ? [{}] : [];
};
globalThis.getComputedStyle = (element) =>
  new Proxy(window.getComputedStyle(element), {
    get: (target, key) =>
      key === "scrollbarGutter" ? "stable" : Reflect.get(target, key),
  });
const sleep = (ms) => act(() => new Promise((done) => setTimeout(done, ms)));
const dialog = () => document.querySelector('[role="dialog"]');
const byId = (id) => document.getElementById(id);

function App({
  open = true,
  name = "Mesa 4",
  onSubmit = () => {},
  nested = false,
}) {
  return h(
    React.Fragment,
    null,
    h("button", { id: "launcher" }, "open"),
    h(
      DialogPresence,
      null,
      open &&
        h(Modal, {
          title: name,
          onClose: () => {},
          children: h(
            "form",
            {
              onSubmit: (event) => {
                event.preventDefault();
                onSubmit();
              },
            },
            h("input", {
              id: "draft",
              defaultValue: "kept",
              "data-autofocus": true,
            }),
            h(
              "button",
              { id: "action", type: "submit", onClick: onSubmit },
              "save",
            ),
            nested &&
              h(
                DialogPresence,
                null,
                h(Modal, {
                  title: "Nested",
                  onClose: () => {},
                  children: h("button", { id: "nested" }, "nested"),
                }),
              ),
          ),
        }),
    ),
  );
}

test("conditional portal retains the same form and last props, blocks actions, then disposes", async () => {
  let submissions = 0;
  const view = await mount(App, { open: false });
  try {
    byId("launcher").focus();
    await view.render({ open: true, onSubmit: () => submissions++ });
    await waitFor(() => document.activeElement === byId("draft"));
    const original = dialog();
    const input = byId("draft");
    input.value = "unsaved";
    assert.equal(document.body.style.overflow, "hidden");
    await view.render({ open: false, name: null });
    assert.equal(dialog(), original);
    assert.equal(byId("draft"), input);
    assert.equal(input.value, "unsaved");
    assert.match(original.textContent, /Mesa 4/);
    const exit = original.closest("[data-dialog-exit]");
    assert.ok(exit.hasAttribute("inert"));
    assert.equal(exit.getAttribute("aria-hidden"), "true");
    assert.equal(document.activeElement, byId("launcher"));
    assert.equal(document.body.style.overflow, "");
    await click(byId("action"));
    await act(() =>
      original
        .querySelector("form")
        .dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(submissions, 0);
    await sleep(175);
    assert.equal(dialog(), null);
    assert.equal(document.querySelector("[data-dialog-exit]"), null);
  } finally {
    await view.unmount();
  }
});

test("reopen interrupts the deadline and starts a fresh form for the next selection", async () => {
  const view = await mount(App);
  try {
    const input = byId("draft");
    await view.render({ open: false });
    await view.render({ open: true, name: "Mesa 8" });
    assert.notEqual(byId("draft"), input);
    const reopenedInput = byId("draft");
    assert.equal(document.querySelector("[data-dialog-exit]"), null);
    assert.equal(reopenedInput.closest("[inert]"), null);
    assert.match(dialog().textContent, /Mesa 8/);
    await sleep(175);
    assert.equal(byId("draft"), reopenedInput);
    await waitFor(() => document.activeElement === reopenedInput);
  } finally {
    await view.unmount();
  }
});

test("nested portals inherit closing and release both focus traps without orphan overlays", async () => {
  const view = await mount(App, { nested: true });
  try {
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 2);
    await view.render({ open: false });
    assert.equal(
      document.querySelectorAll("[data-dialog-exit][inert]").length,
      2,
    );
    assert.equal(document.body.style.overflow, "");
    await sleep(175);
    assert.equal(document.querySelectorAll('[role="dialog"]').length, 0);
  } finally {
    await view.unmount();
  }
});

test("reduced motion closes immediately and a preference change finishes an in-flight exit", async () => {
  const view = await mount(App);
  try {
    media.matches = true;
    await view.render({ open: false });
    assert.equal(dialog(), null);
    media.matches = false;
    await view.render({ open: true });
    await view.render({ open: false });
    assert.ok(dialog());
    await act(() => {
      media.matches = true;
      media.dispatchEvent(new window.Event("change"));
    });
    assert.equal(dialog(), null);
  } finally {
    media.matches = false;
    await view.unmount();
  }
});

test("a hidden tab and a parent teardown do not leave retained dialogs or scroll locks", async () => {
  const view = await mount(App);
  try {
    await view.render({ open: false });
    await act(() => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: true,
      });
      document.dispatchEvent(new window.Event("visibilitychange"));
    });
    assert.equal(dialog(), null);
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    await view.render({ open: true });
    await view.render({ open: false });
  } finally {
    await view.unmount();
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
  }
  assert.equal(dialog(), null);
  assert.equal(document.body.style.overflow, "");
});

test("inline surfaces keep their original tag and ref, and reject stale form actions", async () => {
  let calls = 0;
  const ref = React.createRef();
  function Inline({ open }) {
    return h(
      DialogPresence,
      null,
      open &&
        h(
          DialogSurface,
          { as: "form", ref, role: "dialog", onSubmit: () => calls++ },
          h("button", { type: "submit" }, "save"),
        ),
    );
  }
  const view = await mount(Inline, { open: true });
  try {
    const form = ref.current;
    assert.equal(form.tagName, "FORM");
    await view.render({ open: false });
    assert.equal(ref.current, form);
    await act(() =>
      form.dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(calls, 0);
    await view.render({ open: true });
    assert.equal(form.hasAttribute("inert"), false);
    assert.equal(form.hasAttribute("aria-hidden"), false);
  } finally {
    await view.unmount();
  }
  assert.equal(ref.current, null);
});

test("a lazy portal resolving during exit cannot steal focus with autoFocus", async () => {
  const pending = deferred();
  const LazyDialog = React.lazy(() => pending.promise);
  function LazyApp({ open }) {
    return h(
      React.Fragment,
      null,
      h("button", { id: "lazy-launcher" }, "open"),
      h(
        DialogPresence,
        null,
        open && h(React.Suspense, { fallback: null }, h(LazyDialog)),
      ),
    );
  }
  const view = await mount(LazyApp, { open: true });
  try {
    const launcher = byId("lazy-launcher");
    launcher.focus();
    await view.render({ open: false });
    await act(async () =>
      pending.resolve({
        default: () =>
          h(Modal, {
            title: "Late",
            onClose: () => {},
            children: h("input", { autoFocus: true }),
          }),
      }),
    );
    assert.ok(dialog()?.closest("[inert]"));
    assert.ok(document.activeElement === launcher);
  } finally {
    await view.unmount();
  }
});

test("controlled Drawer closes without a one-frame remount and can reopen during its slide", async () => {
  function Controlled({ open }) {
    return h(Drawer, {
      open,
      title: "Drawer",
      closeLabel: "Close",
      onClose: () => {},
      children: h("input", { id: "drawer-draft", defaultValue: "kept" }),
    });
  }
  const view = await mount(Controlled, { open: true });
  try {
    const input = byId("drawer-draft");
    input.value = "draft";
    await view.render({ open: false });
    assert.equal(byId("drawer-draft"), input);
    assert.ok(input.closest("[inert]"));
    await view.render({ open: true });
    assert.equal(byId("drawer-draft"), input);
    assert.equal(input.value, "draft");
    assert.equal(input.closest("[aria-hidden='true']"), null);
    await sleep(250);
    assert.equal(byId("drawer-draft"), input);
  } finally {
    await view.unmount();
  }
});
