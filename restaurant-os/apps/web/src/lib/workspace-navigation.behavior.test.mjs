import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const { useWorkspaceNavigationGuard, useWorkspaceHistoryTracking } =
  loadComponent("ui/use-workspace-navigation-guard.ts");
const { requestWorkspaceNavigation } = loadComponent(
  "ui/workspace-navigation.ts",
);
const h = React.createElement;
function Editor({ busy = false }) {
  const [pending, setPending] = React.useState(null);
  useWorkspaceNavigationGuard(
    () => true,
    (proceed) => {
      if (!busy) setPending({ proceed });
    },
  );
  return (
    pending &&
    h(
      "div",
      { role: "alertdialog" },
      h("button", { id: "keep", onClick: () => setPending(null) }, "Keep"),
      h(
        "button",
        {
          id: "discard",
          onClick: () => {
            setPending(null);
            pending.proceed();
          },
        },
        "Discard",
      ),
    )
  );
}
function HistoryScope({ editor = false, busy = false }) {
  useWorkspaceHistoryTracking();
  return editor && h(Editor, { busy });
}

test("workspace navigation waits for discard and pending requests cannot unmount an editor", async () => {
  let navigations = 0;
  const view = await mount(Editor);
  try {
    await act(async () => requestWorkspaceNavigation(() => navigations++));
    assert.equal(navigations, 0);
    assert.ok(view.element.querySelector('[role="alertdialog"]'));
    await click(view.element.querySelector("#keep"));
    assert.equal(navigations, 0);
    await act(async () => requestWorkspaceNavigation(() => navigations++));
    await click(view.element.querySelector("#discard"));
    assert.equal(navigations, 1);
    await view.render({ busy: true });
    await act(async () => requestWorkspaceNavigation(() => navigations++));
    assert.equal(navigations, 1);
    assert.equal(view.element.querySelector('[role="alertdialog"]'), null);
  } finally {
    await view.unmount();
  }
  requestWorkspaceNavigation(() => navigations++);
  assert.equal(navigations, 2);
});

test("real Back and Forward preserve entry order, drafts and native state", async () => {
  window.history.replaceState({ origin: true }, "", "/workspace-first");
  const view = await mount(HistoryScope);
  window.history.pushState({ destination: true }, "", "/app/inventory");
  window.history.pushState({ source: true }, "", "/app/menu");
  await view.render({ editor: true });
  const length = window.history.length;
  let notifications = 0;
  const observe = () => notifications++;
  window.addEventListener("popstate", observe);
  try {
    const unload = new window.Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    assert.equal(unload.defaultPrevented, true);
    await act(async () => window.history.back());
    await waitFor(() => view.element.querySelector("#keep"));
    assert.equal(window.location.pathname, "/app/menu");
    assert.equal(notifications, 0);
    await click(view.element.querySelector("#keep"));
    assert.equal(window.location.pathname, "/app/menu");
    await act(async () => window.history.back());
    await waitFor(() => view.element.querySelector("#discard"));
    await click(view.element.querySelector("#discard"));
    await waitFor(() => window.location.pathname === "/app/inventory");
    assert.equal(window.location.pathname, "/app/inventory");
    assert.equal(notifications, 1);
    assert.equal(window.history.state.destination, true);
    assert.equal(window.history.length, length);
    await view.render({ editor: false });
    await act(async () => window.history.back());
    await waitFor(() => window.location.pathname === "/workspace-first");
    await act(async () => window.history.forward());
    await waitFor(() => window.location.pathname === "/app/inventory");
    await view.render({ editor: true });
    await act(async () => window.history.forward());
    await waitFor(() => view.element.querySelector("#keep"));
    assert.equal(window.location.pathname, "/app/inventory");
    await click(view.element.querySelector("#keep"));
    await act(async () => window.history.forward());
    await waitFor(() => view.element.querySelector("#discard"));
    await click(view.element.querySelector("#discard"));
    await waitFor(() => window.location.pathname === "/app/menu");
    assert.equal(window.history.state.source, true);
    assert.equal(window.history.length, length);
  } finally {
    await view.unmount();
    window.removeEventListener("popstate", observe);
  }
  const unload = new window.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  assert.equal(unload.defaultPrevented, false);
});

test("history menu traversal can cross multiple entries and busy editors stay put", async () => {
  window.history.replaceState({ first: true }, "", "/workspace-distant");
  const view = await mount(HistoryScope);
  window.history.pushState({}, "", "/app/inventory");
  window.history.pushState({}, "", "/app/menu");
  let traversals = 0;
  const observed = () => traversals++;
  window.addEventListener("popstate", observed, true);
  await view.render({ editor: true });
  const length = window.history.length;
  try {
    await act(async () => window.history.go(-2));
    await waitFor(() => view.element.querySelector("#discard"));
    assert.equal(window.location.pathname, "/app/menu");
    await click(view.element.querySelector("#discard"));
    await waitFor(
      () =>
        traversals === 3 && window.location.pathname === "/workspace-distant",
    );
    assert.equal(window.history.state.first, true);
    assert.equal(window.history.length, length);
    await view.render({ editor: true, busy: true });
    await act(async () => window.history.go(2));
    // A pending command restores the original entry without offering discard.
    await waitFor(
      () =>
        traversals === 5 && window.location.pathname === "/workspace-distant",
    );
    assert.equal(window.location.pathname, "/workspace-distant");
    assert.equal(view.element.querySelector('[role="alertdialog"]'), null);
    assert.equal(window.history.length, length);
  } finally {
    await view.unmount();
    window.removeEventListener("popstate", observed, true);
  }
});
