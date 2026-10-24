import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  deferred,
  flush,
  mount,
} from "./test-support/component-harness.mjs";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";

// Mount the actual page and auth recovery state machine. Only transport, HTTP
// and unrelated presentation leaves are replaced; no live requests or WebGL.
const h = React.createElement;
const nothing = () => null;
const field = ({ children }) => h("div", null, children);
const idle = {
  data: undefined,
  isError: false,
  isLoading: false,
  isSuccess: false,
};
const failNetwork = () => assert.fail("fixture must not call a production API");
const queryClient = { invalidateQueries: failNetwork };
const sockets = [];
let auth,
  invalidations = 0;
let validation = async () => true;
const revalidateAuthorization = () => validation();

class FakeSocket {
  handlers = new Map();
  connects = 0;
  disconnects = 0;
  connected = false;
  on(event, listener) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), listener]);
    return this;
  }
  removeAllListeners() {
    this.handlers.clear();
  }
  connect() {
    this.connects += 1;
    return this;
  }
  disconnect() {
    this.disconnects += 1;
    this.connected = false;
    return this;
  }
  emit(event, ...args) {
    if (event === "connect") this.connected = true;
    if (event === "disconnect" || event === "connect_error")
      this.connected = false;
    for (const listener of this.handlers.get(event) ?? []) listener(...args);
  }
}

const { PlatformActivityPage } = await loadCompiledFixture(
  new URL("../pages/PlatformActivityPage.tsx", import.meta.url),
  {
    overrides: {
      "socket.io-client": {
        io: (_url, options) => {
          assert.equal(
            options.autoConnect,
            false,
            "register handlers before connecting",
          );
          assert.equal(
            options.withCredentials,
            true,
            "server cookie remains authoritative",
          );
          const socket = new FakeSocket();
          sockets.push(socket);
          return socket;
        },
      },
      "../auth/use-auth": { useAuth: () => auth },
      "../lib/authorization-session": {
        emitAuthorizationInvalidated: () => {
          invalidations += 1;
        },
      },
      "@tanstack/react-query": {
        useQuery: () => idle,
        useQueries: () => [],
        useMutation: () => ({
          mutate: failNetwork,
          mutateAsync: failNetwork,
          isPending: false,
          error: null,
          reset() {},
        }),
        useQueryClient: () => queryClient,
      },
      "../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({ releaseCapabilities: {} }),
      },
      "../lib/effective-feature-flags": {
        releaseCapabilityQueryPolicy: () => "mount",
      },
      "../lib/api": {
        api: new Proxy({}, { get: () => failNetwork }),
        ApiError: class extends Error {},
      },
      "../lib/config": {
        config: { realtimeUrl: "https://api.fixture.invalid/rt" },
      },
      "../ui/dialog-lifecycle": { useDialogLifecycle() {} },
      "../components/platform/BackgroundJobsDeadLetterPanel": {
        BackgroundJobsDeadLetterPanel: nothing,
      },
      "../components/help/StandaloneHelpEntry": {
        StandaloneHelpEntry: nothing,
      },
      "../components/platform/PlatformTenantPanels": {
        PlatformTenantBillingPanel: nothing,
        PlatformTenantImpactPanel: nothing,
        PlatformTenantIntegrationPanel: nothing,
        PlatformTenantOnboardingPanel: nothing,
        PlatformTenantPlanPanel: nothing,
      },
      "../components/platform/PlatformTenantIfoodOrdersPanel": {
        PlatformTenantIfoodOrdersPanel: nothing,
      },
      "react-i18next": {
        useTranslation: () => ({
          t: (key) => key,
          i18n: { language: "en-US" },
        }),
      },
      "../ui/components": {
        Badge: field,
        Field: field,
        Button: ({ children, disabled }) => h("button", { disabled }, children),
        Input: () => h("input", { readOnly: true }),
        Textarea: () => h("textarea", { readOnly: true }),
        Toggle: nothing,
        Modal: nothing,
        ConfirmDialog: nothing,
        RealtimeStatus: ({ state }) =>
          h("span", { "data-realtime-state": state }),
        MetricCard: ({ value }) => h("div", null, value),
        Skeleton: nothing,
        EmptyState: ({ title }) => h("div", null, title),
        useToast: () => ({ success: failNetwork, error: failNetwork }),
      },
    },
  },
);

async function setup(t, changes = {}) {
  sockets.length = 0;
  invalidations = 0;
  validation = async () => true;
  auth = {
    token: "fixture-session",
    user: { id: "operator", name: "Operator", isSuperAdmin: true },
    sessionVersion: 1,
    authorizationRevision: 1,
    revalidateAuthorization,
    ...changes,
  };
  const canvasPrototype = window.HTMLCanvasElement.prototype;
  const originalContext = canvasPrototype.getContext;
  const originalMatchMedia = window.matchMedia;
  const originalSetInterval = window.setInterval;
  const originalClearInterval = window.clearInterval;
  // Browser globals share a timer registry. Use Node's registry for both
  // window.setInterval and the page's global clearInterval in this fixture.
  window.setInterval = globalThis.setInterval;
  window.clearInterval = globalThis.clearInterval;
  canvasPrototype.getContext = () => null;
  window.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  let mounted = true;
  const view = await mount(PlatformActivityPage, { tenants: [], active: true });
  const close = async () => {
    if (mounted) {
      mounted = false;
      await view.unmount();
    }
  };
  t.after(async () => {
    await close();
    canvasPrototype.getContext = originalContext;
    window.matchMedia = originalMatchMedia;
    window.setInterval = originalSetInterval;
    window.clearInterval = originalClearInterval;
  });
  return {
    ...view,
    close,
    socket: sockets.at(-1),
    live: () =>
      view.element.querySelector("[data-realtime-state]")?.dataset
        .realtimeState,
    updateAuth: async (changes) => {
      auth = { ...auth, ...changes };
      await view.render({ tenants: [], active: true });
    },
  };
}
async function emit(socket, event, ...args) {
  await act(async () => {
    socket.emit(event, ...args);
  });
}
async function wake() {
  await act(async () => {
    window.dispatchEvent(new window.Event("online"));
    document.dispatchEvent(new window.Event("visibilitychange"));
  });
}
async function acknowledge(socket) {
  await emit(socket, "connect");
  await emit(socket, "realtime.connected");
}

test("expiry revalidates once and reconnects only after validation and server disconnect; live requires ACK", async (t) => {
  const view = await setup(t),
    socket = view.socket;
  assert.equal(socket.connects, 1);
  await emit(socket, "connect");
  assert.equal(
    view.live(),
    "disconnected",
    "transport alone is not an authorized platform channel",
  );
  await emit(socket, "realtime.connected");
  assert.equal(view.live(), "connected");
  const pending = deferred();
  let reads = 0;
  validation = () => {
    reads += 1;
    return pending.promise;
  };
  await emit(socket, "realtime.error", { code: "SESSION_EXPIRED" });
  await emit(socket, "realtime.error", { code: "SESSION_EXPIRED" });
  assert.equal(reads, 1);
  assert.equal(view.live(), "disconnected");
  await act(async () => pending.resolve(true));
  assert.equal(
    socket.connects,
    1,
    "do not race a socket that has not disconnected",
  );
  await emit(socket, "disconnect", "io server disconnect");
  assert.equal(socket.connects, 2);
  await emit(socket, "connect");
  assert.equal(view.live(), "disconnected");
  await emit(socket, "realtime.connected");
  assert.equal(view.live(), "connected");
  await emit(socket, "disconnect", "io server disconnect");
  await flush();
  assert.equal(reads, 2, "a later bare server disconnect also revalidates");
  assert.equal(socket.connects, 3);
});

test("denied HTTP revalidation does not reconnect or announce live", async (t) => {
  const view = await setup(t),
    socket = view.socket;
  await acknowledge(socket);
  validation = async () => false;
  await emit(socket, "realtime.error", { code: "SESSION_EXPIRED" });
  await emit(socket, "disconnect", "io server disconnect");
  await wake();
  assert.equal(socket.connects, 1);
  assert.equal(view.live(), "disconnected");
});

test("transient revalidation failure recovers after a later verified authorization without remounting the socket", async (t) => {
  const view = await setup(t),
    socket = view.socket;
  await acknowledge(socket);
  validation = async () => {
    throw new Error("network temporarily unavailable");
  };
  await emit(socket, "realtime.error", { code: "SESSION_EXPIRED" });
  await emit(socket, "disconnect", "io server disconnect");
  await flush();
  assert.equal(socket.connects, 1);
  await view.updateAuth({ authorizationRevision: 2 });
  assert.equal(sockets.length, 1);
  assert.equal(socket.connects, 2);
  assert.equal(view.live(), "disconnected");
  await acknowledge(socket);
  assert.equal(view.live(), "connected");
});

for (const code of ["SESSION_REVOKED", "SUPPORT_SESSION_READ_ONLY"]) {
  test(`${code} blocks pending validation, wake and later authorization pulses`, async (t) => {
    const view = await setup(t),
      socket = view.socket;
    await acknowledge(socket);
    const pending = deferred();
    validation = () => pending.promise;
    await emit(socket, "realtime.error", { code: "SESSION_EXPIRED" });
    await emit(socket, "disconnect", "io server disconnect");
    await emit(socket, "realtime.error", { code });
    await act(async () => pending.resolve(true));
    await view.updateAuth({ authorizationRevision: 2 });
    await wake();
    assert.equal(socket.connects, 1);
    assert.equal(view.live(), "disconnected");
    assert.equal(invalidations, code === "SESSION_REVOKED" ? 1 : 0);
  });
}

test("network disconnect and connect_error remain offline until an acknowledged reconnect", async (t) => {
  const view = await setup(t),
    socket = view.socket;
  await acknowledge(socket);
  await emit(socket, "disconnect", "transport close");
  await emit(socket, "connect_error", new Error("network offline"));
  assert.equal(view.live(), "disconnected");
  await wake();
  assert.ok(socket.connects > 1);
  await acknowledge(socket);
  assert.equal(view.live(), "connected");
});

test("unmount disposes pending recovery and removes socket and browser listeners", async (t) => {
  const view = await setup(t),
    socket = view.socket;
  await acknowledge(socket);
  const pending = deferred();
  validation = () => pending.promise;
  await emit(socket, "realtime.error", { code: "SESSION_EXPIRED" });
  await emit(socket, "disconnect", "io server disconnect");
  await view.close();
  assert.equal(socket.handlers.size, 0);
  assert.equal(socket.disconnects, 1);
  await act(async () => pending.resolve(true));
  await wake();
  assert.equal(socket.connects, 1);
});

test("session replacement disposes old recovery; loss of the platform grant closes the new socket", async (t) => {
  const view = await setup(t),
    old = view.socket;
  await acknowledge(old);
  const pending = deferred();
  validation = () => pending.promise;
  await emit(old, "realtime.error", { code: "SESSION_EXPIRED" });
  await emit(old, "disconnect", "io server disconnect");
  await view.updateAuth({ sessionVersion: 2 });
  assert.equal(sockets.length, 2);
  assert.equal(old.handlers.size, 0);
  assert.equal(old.disconnects, 1);
  await act(async () => pending.resolve(true));
  assert.equal(old.connects, 1);
  const current = sockets[1];
  assert.equal(current.connects, 1);
  assert.equal(view.live(), "disconnected");
  await view.updateAuth({
    user: { id: "operator", isSuperAdmin: false },
    sessionVersion: 3,
  });
  assert.equal(current.handlers.size, 0);
  assert.equal(current.disconnects, 1);
  await wake();
  assert.equal(current.connects, 1);
});

for (const [name, changes] of [
  ["missing session", { token: null }],
  ["non-superadmin", { user: { id: "operator", isSuperAdmin: false } }],
  [
    "support session",
    {
      user: {
        id: "operator",
        isSuperAdmin: true,
        supportSession: { id: "support" },
      },
    },
  ],
]) {
  test(`${name} never opens the dedicated platform socket`, async (t) => {
    await setup(t, changes);
    await wake();
    assert.equal(sockets.length, 0);
  });
}
