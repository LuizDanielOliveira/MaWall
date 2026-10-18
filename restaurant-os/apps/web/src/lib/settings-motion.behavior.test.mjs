import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const h = React.createElement;
const translation = { useTranslation: () => ({ t: (key) => key }) };
const { SURFACE_EXIT_MS } = loadComponent("ui/use-surface-presence.ts");
const noop = () => {};

// Only the existing surface-exit clock is controlled. React, state, effects,
// keyboard events, focus and animation-frame focus restoration remain real.
function motionClock(reduced = false, mobile = false) {
  const oldSet = window.setTimeout,
    oldClear = window.clearTimeout,
    oldMedia = window.matchMedia;
  const pending = new Map();
  let next = -1;
  window.matchMedia = (media) => ({
    media,
    matches:
      (reduced && media === "(prefers-reduced-motion: reduce)") ||
      (mobile && media === "(max-width: 767px)"),
    addEventListener: noop,
    removeEventListener: noop,
  });
  window.setTimeout = (callback, delay, ...args) => {
    if (delay !== SURFACE_EXIT_MS)
      return oldSet.call(window, callback, delay, ...args);
    const id = next--;
    pending.set(id, () => callback(...args));
    return id;
  };
  window.clearTimeout = (id) => {
    if (!pending.delete(id)) oldClear.call(window, id);
  };
  return {
    pending,
    finish: () =>
      act(async () => {
        const callbacks = [...pending.values()];
        pending.clear();
        callbacks.forEach((callback) => callback());
      }),
    restore: () => {
      window.setTimeout = oldSet;
      window.clearTimeout = oldClear;
      window.matchMedia = oldMedia;
    },
  };
}

function shellFixture() {
  const context = loadComponent("components/settings/kit/kit-context.ts");
  const stubs = {
    "react-i18next": translation,
    "./kit-context": context,
    "../../../ui/formatters": {
      formatTime: () => "12:00",
      formatDateTime: (value) => value,
    },
  };
  const { KitShell } = loadComponent(
    "components/settings/kit/KitShell.tsx",
    stubs,
  );
  const { KitCard } = loadComponent(
    "components/settings/kit/KitCard.tsx",
    stubs,
  );
  const { KitHelp } = loadComponent(
    "components/settings/kit/KitHelp.tsx",
    stubs,
  );
  function Editor() {
    const host = React.useContext(context.KitPanelHostContext);
    const [value, setValue] = React.useState("");
    return h(
      "div",
      { "data-editor-active": String(host.active) },
      h("input", {
        "aria-label": "Rascunho",
        value,
        onChange: (event) => setValue(event.target.value),
      }),
      h(KitHelp, {
        title: "Ajuda",
        what: "Uso",
        where: "Filial",
        how: "Ajuste",
        impact: "Efeito",
      }),
    );
  }
  const icon = () => h("svg");
  const def = {
    id: "motion",
    i18n: "settings.motion",
    areas: [{ id: "inicio", icon }],
    panels: {
      editor: { id: "editor", area: "inicio", icon, tabs: [], save: "list" },
    },
    boards: {
      inicio: () => h(KitCard, { panel: "editor", value: "Abrir editor" }),
    },
    panelComponents: { editor: Editor },
  };
  return { KitShell, def };
}

test("drawer closes logically first, releases focus, keeps an inert visual and draft, and rapid reopen cancels exit", async () => {
  const clock = motionClock();
  const { KitShell, def } = shellFixture();
  const view = await mount(KitShell, { def });
  try {
    const opener = view.element.querySelector(".skit-card__open");
    const drawer = () => view.element.querySelector(".skit-drawer");
    await click(opener);
    await input(drawer().querySelector("input"), "rascunho preservado");
    assert.equal(drawer().dataset.motionState, "open");
    assert.equal(drawer().getAttribute("aria-modal"), "true");
    await click(
      drawer().querySelector('[aria-label="settings.kit.drawer.close"]'),
    );
    assert.equal(
      view.element.querySelector(".skit-shell").dataset.panelOpen,
      "false",
    );
    assert.equal(drawer().hidden, false, "visual survives only for the exit");
    assert.equal(drawer().dataset.motionState, "closing");
    assert.equal(drawer().getAttribute("aria-hidden"), "true");
    assert.ok(drawer().hasAttribute("inert"));
    assert.equal(drawer().getAttribute("aria-modal"), null);
    assert.equal(
      drawer().querySelector("[data-editor-active]").dataset.editorActive,
      "false",
    );
    assert.equal(drawer().querySelector("input").value, "rascunho preservado");
    assert.ok(clock.pending.size > 0);
    await waitFor(
      () => document.activeElement === opener,
      "focus returns without waiting for exit",
    );
    await click(opener);
    assert.equal(drawer().dataset.motionState, "open");
    assert.equal(drawer().hasAttribute("inert"), false);
    assert.equal(
      drawer().querySelector("[data-editor-active]").dataset.editorActive,
      "true",
    );
    await clock.finish();
    assert.equal(
      drawer().hidden,
      false,
      "an old close deadline cannot hide a reopened editor",
    );
    assert.equal(drawer().querySelector("input").value, "rascunho preservado");
    await click(
      drawer().querySelector('[aria-label="settings.kit.drawer.close"]'),
    );
    await clock.finish();
    assert.equal(drawer().hidden, true);
    assert.equal(view.element.querySelector(".skit-scrim"), null);
    assert.equal(
      drawer().querySelector("input").value,
      "rascunho preservado",
      "exit does not unmount the editor",
    );
  } finally {
    await view.unmount();
    clock.restore();
  }
});

test("Escape closes only the help, whose exit is inert; a second Escape closes the drawer", async () => {
  const clock = motionClock();
  const { KitShell, def } = shellFixture();
  const view = await mount(KitShell, { def });
  const escape = (target) =>
    act(async () =>
      target.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
  try {
    await click(view.element.querySelector(".skit-card__open"));
    const trigger = view.element.querySelector(".skit-help__toggle");
    const help = view.element.querySelector(".skit-help__body");
    await click(trigger);
    trigger.focus();
    await escape(trigger);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(help.hidden, false);
    assert.equal(help.getAttribute("aria-hidden"), "true");
    assert.ok(help.hasAttribute("inert"));
    assert.equal(document.activeElement, trigger);
    assert.equal(
      view.element.querySelector(".skit-shell").dataset.panelOpen,
      "true",
    );
    await click(trigger);
    await clock.finish();
    assert.equal(help.hidden, false);
    assert.equal(help.hasAttribute("inert"), false);
    await escape(trigger);
    await clock.finish();
    assert.equal(help.hidden, true);
    await escape(trigger);
    assert.equal(
      view.element.querySelector(".skit-shell").dataset.panelOpen,
      "false",
    );
  } finally {
    await view.unmount();
    clock.restore();
  }
});

test("reduced motion closes help and drawer immediately, without a retained exit timer", async () => {
  const clock = motionClock(true);
  const { KitShell, def } = shellFixture();
  const view = await mount(KitShell, { def });
  try {
    await click(view.element.querySelector(".skit-card__open"));
    const trigger = view.element.querySelector(".skit-help__toggle");
    await click(trigger);
    await click(trigger);
    assert.equal(view.element.querySelector(".skit-help__body").hidden, true);
    await click(
      view.element.querySelector('[aria-label="settings.kit.drawer.close"]'),
    );
    assert.equal(view.element.querySelector(".skit-drawer").hidden, true);
    assert.equal(view.element.querySelector(".skit-scrim"), null);
    assert.equal(clock.pending.size, 0);
  } finally {
    await view.unmount();
    clock.restore();
  }
});

test("breadcrumb dropdown closes inert with focus restored and reopens without an old exit removing it", async () => {
  const clock = motionClock();
  const { KitShell, def } = shellFixture();
  const view = await mount(KitShell, {
    def,
    settingsNav: h("button", { type: "button" }, "Geral"),
  });
  try {
    const trigger = view.element.querySelector(".skit-crumb__button");
    await click(trigger);
    const menu = () => view.element.querySelector(".skit-crumb__menu");
    assert.equal(document.activeElement, menu().querySelector("button"));
    await act(async () =>
      menu().dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
    assert.equal(document.activeElement, trigger);
    assert.equal(menu().getAttribute("aria-hidden"), "true");
    assert.ok(menu().hasAttribute("inert"));
    await click(trigger);
    await clock.finish();
    assert.ok(menu());
    assert.equal(menu().hasAttribute("inert"), false);
    await click(trigger);
    await clock.finish();
    assert.equal(menu(), null);
  } finally {
    await view.unmount();
    clock.restore();
  }
});

test("settings index relinquishes keyboard focus immediately and is removed after its visual exit", async () => {
  const clock = motionClock();
  const { KitShell, def } = shellFixture();
  const view = await mount(KitShell, {
    def,
    index: [{ id: "editor", area: "inicio", panel: "editor", label: "Editar" }],
  });
  try {
    const trigger = view.element.querySelector(".skit-navi--index");
    assert.ok(trigger, "index entry is offered by the real shell");
    trigger.focus();
    trigger.getClientRects = () => [{ width: 10, height: 10 }];
    await click(trigger);
    await waitFor(() => view.element.querySelector(".skit-index input"));
    const index = () => view.element.querySelector(".skit-index");
    await waitFor(
      () => document.activeElement === index().querySelector("input"),
    );
    await click(
      index().querySelector('[aria-label="settings.kit.index.close"]'),
    );
    assert.equal(
      view.element.querySelector(".skit-shell").dataset.indexOpen,
      "false",
    );
    assert.equal(index().getAttribute("aria-hidden"), "true");
    assert.ok(index().hasAttribute("inert"));
    await waitFor(
      () => document.activeElement === trigger,
      "closing the index restores focus before its exit ends",
    );
    await clock.finish();
    assert.equal(index(), null);
  } finally {
    await view.unmount();
    clock.restore();
  }
});

test("mobile preview exits inert, restores its opener and can reopen before the exit finishes", async () => {
  const clock = motionClock(false, true);
  const { KitShell, def } = shellFixture();
  const view = await mount(KitShell, { def, preview: h("p", null, "Exemplo") });
  try {
    const preview = () => view.element.querySelector(".skit-preview");
    const trigger = view.element.querySelector(
      ".skit-mfoot .skit-btn--primary",
    );
    trigger.getClientRects = () => [{ width: 10, height: 10 }];
    assert.equal(preview().hidden, true);
    trigger.focus();
    await click(trigger);
    assert.equal(preview().hidden, false);
    const close = preview().querySelector(
      '[aria-label="settings.kit.preview.close"]',
    );
    close.focus();
    await click(close);
    assert.equal(preview().getAttribute("aria-hidden"), "true");
    assert.ok(preview().hasAttribute("inert"));
    assert.equal(preview().hidden, false);
    await waitFor(
      () => document.activeElement === trigger,
      "closing the preview restores its opener before exit",
    );
    await click(trigger);
    await clock.finish();
    assert.equal(preview().hidden, false);
    assert.equal(preview().hasAttribute("inert"), false);
    await click(close);
    await clock.finish();
    assert.equal(preview().hidden, true);
  } finally {
    await view.unmount();
    clock.restore();
  }
});

test("mobile preview receives initial focus, traps Tab both ways and Escape restores its opener", async () => {
  const clock = motionClock(false, true);
  const { KitShell, def } = shellFixture();
  const view = await mount(KitShell, {
    def,
    preview: h(
      "button",
      { type: "button", "data-preview-action": true },
      "Ação da prévia",
    ),
  });
  const press = (target, key, shiftKey = false) =>
    act(async () =>
      target.dispatchEvent(
        new window.KeyboardEvent("keydown", {
          key,
          shiftKey,
          bubbles: true,
          cancelable: true,
        }),
      ),
    );
  try {
    const trigger = view.element.querySelector(
      ".skit-mfoot .skit-btn--primary",
    );
    trigger.getClientRects = () => [{ width: 10, height: 10 }];
    trigger.focus();
    await click(trigger);
    const preview = view.element.querySelector(".skit-preview");
    const close = preview.querySelector(".skit-preview__close");
    const last = preview.querySelector("[data-preview-action]");
    for (const button of [close, last])
      button.getClientRects = () => [{ width: 10, height: 10 }];
    assert.equal(preview.getAttribute("role"), "dialog");
    assert.equal(preview.getAttribute("aria-modal"), "true");
    assert.ok(document.getElementById(preview.getAttribute("aria-labelledby")));
    await waitFor(() => document.activeElement === close);
    await press(close, "Tab", true);
    assert.equal(document.activeElement, last);
    await press(last, "Tab");
    assert.equal(document.activeElement, close);
    await press(close, "Escape");
    assert.equal(preview.getAttribute("aria-modal"), null);
    assert.ok(preview.hasAttribute("inert"));
    await waitFor(() => document.activeElement === trigger);
    await clock.finish();
    assert.equal(preview.hidden, true);
  } finally {
    await view.unmount();
    clock.restore();
  }
});
