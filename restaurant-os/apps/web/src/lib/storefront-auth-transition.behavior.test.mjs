import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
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
const operator = (branch, support = false) => ({
  id: "operator",
  tenantId: "tenant",
  branchId: branch,
  roles: ["owner"],
  permissions: ["branch.manage"],
  ...(support
    ? {
        supportSession: {
          id: "support",
          actorUserId: "actor",
          subjectUserId: "operator",
        },
      }
    : {}),
});

async function providerFixture(options = {}) {
  const context = React.createContext(null);
  const bindings = {
    AuthContext: context,
    useAuth: () => React.useContext(context),
  };
  const transition = loadComponent("lib/authentication-transition.ts");
  const stop = deferred();
  const reads = [];
  let current,
    command,
    signal,
    startedBeforeCookieRequest = false;
  const { AuthProvider } = loadComponent("auth/auth-context.tsx", {
    "./use-auth": bindings,
    "../lib/api": {
      api: {
        login(...args) {
          return options.login(...args);
        },
        me() {
          if (!reads.length) {
            reads.push(null);
            return Promise.resolve(operator("A", true));
          }
          const read = deferred();
          reads.push(read);
          return read.promise;
        },
        stopSupportSession() {
          startedBeforeCookieRequest =
            transition.authenticationTransitionPending() &&
            signal?.aborted === true;
          return stop.promise;
        },
      },
      onAuthExpired: () => () => {},
      resetAuthSessionState() {},
    },
    "../lib/session-query-isolation": {
      clearSessionQueryCache: () => Promise.resolve(),
    },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "../lib/authorization-session": {
      ...loadComponent("lib/authorization-session.ts"),
      ...transition,
    },
    "../lib/async-auth-error-message": options.formatter
      ? { safeAuthErrorMessage: options.formatter }
      : loadComponent("lib/async-auth-error-message.ts"),
  });
  const { useStorefrontCommand } = loadComponent(
    "components/settings/storefront-admin-command.ts",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
      "../../auth/use-auth": bindings,
      "../../lib/authentication-transition": transition,
    },
  );
  function Probe() {
    current = bindings.useAuth();
    command = useStorefrontCommand(current.token);
    return React.createElement(
      "p",
      null,
      current.user?.branchId ?? "anonymous",
    );
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const app = await mount(
    AuthProvider,
    { children: React.createElement(Probe) },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  await waitFor(() => current.user?.branchId === "A");
  return {
    ...app,
    reads,
    stop,
    transition,
    get current() {
      return current;
    },
    get command() {
      return command;
    },
    get startedBeforeCookieRequest() {
      return startedBeforeCookieRequest;
    },
    async pendingCommand() {
      const write = deferred();
      await act(async () => {
        void command.run("write", (_token, options) => {
          signal = options.signal;
          return write.promise;
        });
      });
      return write;
    },
    async unmount() {
      await app.unmount();
      client.clear();
    },
  };
}

test("real AuthProvider stops support cookies only after synchronous command abort, and unlocks after actor confirmation", async () => {
  const app = await providerFixture();
  try {
    const write = await app.pendingCommand();
    let stopping;
    await act(async () => {
      stopping = app.current.stopSupportSession();
    });
    assert.equal(app.startedBeforeCookieRequest, true);
    assert.equal(app.command.blocked, true);
    await act(async () => app.stop.resolve());
    await waitFor(() => app.reads.length === 2);
    assert.equal(app.transition.authenticationTransitionPending(), true);
    await act(async () => {
      app.reads[1].resolve(operator("B"));
      await stopping;
    });
    assert.equal(app.current.user.branchId, "B");
    assert.equal(app.command.blocked, false);
    await act(async () => write.resolve("late"));
    assert.equal(app.current.user.branchId, "B");
  } finally {
    await app.unmount();
  }
});

test("failed cookie replacement requires a /me started after failure; an in-transition response cannot release admin commands", async () => {
  const app = await providerFixture();
  try {
    await app.pendingCommand();
    let stopping, oldRead;
    await act(async () => {
      stopping = app.current.stopSupportSession().catch((error) => error);
      oldRead = app.current.revalidateAuthorization();
    });
    await waitFor(() => app.reads.length === 2);
    await act(async () => {
      app.stop.reject(Error("network uncertainty"));
      await stopping;
    });
    await act(async () => {
      app.reads[1].resolve(operator("B"));
      await oldRead;
    });
    assert.equal(app.current.user.branchId, "A");
    assert.equal(app.command.blocked, true);
    let fresh;
    await act(async () => {
      fresh = app.current.revalidateAuthorization();
    });
    await waitFor(() => app.reads.length === 3);
    await act(async () => {
      app.reads[2].resolve(operator("B"));
      await fresh;
    });
    await flush();
    assert.equal(app.current.user.branchId, "B");
    assert.equal(app.command.blocked, false);
  } finally {
    await app.unmount();
  }
});
test("a rejected formatter chunk returns trusted local copy without leaking the remote error", async () => {
  const rejected = {};
  Object.defineProperty(rejected, "safeAuthErrorMessage", {
    enumerable: true,
    get() {
      throw Error("chunk unavailable");
    },
  });
  const formatter = loadComponent("lib/async-auth-error-message.ts", {
    "./auth-error-message.js": rejected,
  });
  const options = {
    surface: "login",
    fallback: "Mensagem local segura",
    translate: () => "unused",
  };
  assert.equal(
    await formatter.safeAuthErrorMessage(
      Error("SECRET_REMOTE_DETAIL"),
      options,
    ),
    options.fallback,
  );
});

test("a late formatter for login A cannot paint its error or clear loading after login B", async () => {
  const formatter = deferred();
  let formatterCalls = 0,
    loginCalls = 0;
  const app = await providerFixture({
    formatter: () => {
      formatterCalls++;
      return formatter.promise;
    },
    login: async () => {
      loginCalls++;
      if (loginCalls === 1) throw Error("Rejected A");
      return { user: operator("B"), mfaRequired: false };
    },
  });
  try {
    let first;
    await act(async () => {
      first = app.current.login("a", "unused").catch(() => false);
    });
    await waitFor(() => formatterCalls === 1);
    await act(async () => {
      await app.current.login("b", "unused");
    });
    assert.equal(app.current.user.branchId, "B");
    assert.equal(app.current.error, null);
    await act(async () => {
      formatter.resolve("Safe error for A");
      await first;
    });
    assert.equal(app.current.user.branchId, "B");
    assert.equal(app.current.error, null);
    assert.equal(app.current.loading, false);
    assert.equal(
      loginCalls,
      2,
      "only the two explicit login commands were sent",
    );
  } finally {
    await app.unmount();
  }
});

test("an MFA status error loaded after actor change is discarded and never retries step-up", async () => {
  const formatter = deferred();
  let request,
    formatterCalls = 0,
    statusCalls = 0,
    scope = [0, "actor-A", 1];
  const { MfaStepUpProvider } = loadComponent("auth/MfaStepUpProvider.tsx", {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "../lib/authorization-session": {
      readAuthenticationTransition: () => scope,
    },
    "../lib/async-auth-error-message": {
      safeAuthErrorMessage: () => {
        formatterCalls++;
        return formatter.promise;
      },
    },
    "../lib/api": {
      ApiError: Error,
      api: {
        mfaStatus: async () => {
          statusCalls++;
          throw Error("status unavailable");
        },
      },
      registerMfaStepUpHandler: (handler) => {
        request = handler;
        return () => {};
      },
    },
    "../ui/components": {
      Modal: ({ children, onClose }) =>
        React.createElement(
          "section",
          null,
          children,
          React.createElement(
            "button",
            { "data-close": true, onClick: onClose },
            "Close",
          ),
        ),
      Button: ({ children, onClick }) =>
        React.createElement("button", { onClick }, children),
    },
    // O provider importa o Modal do arquivo (fora do barril): o mesmo duble.
    get "../ui/components/Modal"() {
      return { Modal: this["../ui/components"].Modal };
    },
  });
  const app = await mount(MfaStepUpProvider, { children: null });
  try {
    await act(async () => {
      void request().catch(() => {});
    });
    await waitFor(() => formatterCalls === 1);
    scope = [0, "actor-B", 2];
    await act(async () => formatter.resolve("Safe status error for A"));
    assert.equal(
      app.element.textContent.includes("Safe status error for A"),
      false,
    );
    assert.equal(statusCalls, 1);
    await act(async () => app.element.querySelector("[data-close]").click());
  } finally {
    await app.unmount();
  }
});
