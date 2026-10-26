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
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const LOGOUT_KEY = "restaurant-os:logout-intent:v1";
const operator = (branch) => ({
  id: `operator-${branch}`,
  tenantId: "synthetic-tenant",
  branchId: branch,
  roles: ["owner"],
  permissions: ["product.view", "product.manage"],
});

/** Real provider, transition state and query isolation; only HTTP is synthetic. */
async function fixture(options = {}) {
  if (!options.preserveLogoutIntent) {
    window.localStorage.removeItem(LOGOUT_KEY);
    window.sessionStorage.removeItem(LOGOUT_KEY);
  }
  const context = React.createContext(null);
  const transition = loadComponent("lib/authorization-session.ts");
  const logoutIntent = loadComponent("auth/logout-intent.ts");
  options.prepareTransition?.(transition);
  const reads = [];
  const logins = [];
  const mfaLogins = [];
  let current;
  let expire;
  const { AuthProvider } = loadComponent("auth/auth-context.tsx", {
    "./use-auth": { AuthContext: context },
    "./logout-intent": logoutIntent,
    "../lib/authorization-session": transition,
    "../lib/api": {
      api: {
        me() {
          const read = deferred();
          reads.push(read);
          return read.promise;
        },
        login() {
          const login = deferred();
          logins.push(login);
          return login.promise;
        },
        completeMfaLogin() {
          const login = deferred();
          mfaLogins.push(login);
          return login.promise;
        },
        logout: async () => undefined,
        ...options.api,
      },
      onAuthExpired(listener) {
        expire = listener;
        return () => {
          expire = undefined;
        };
      },
      resetAuthSessionState() {},
    },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "../lib/async-auth-error-message": {
      safeAuthErrorMessage: options.formatter ?? (async () => "synthetic error"),
    },
  });
  function Probe() {
    current = React.useContext(context);
    return React.createElement("p", null, current.user?.id ?? "anonymous");
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  if (options.cachedUser) client.setQueryData(["auth", "me"], options.cachedUser);
  const mounted = await mount(
    AuthProvider,
    { children: React.createElement(Probe) },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  assert.equal(reads.length, options.preserveLogoutIntent ? 0 : 1,
    "bootstrap requests /me only when no explicit logout barrier survives");
  return {
    reads,
    logins,
    mfaLogins,
    client,
    transition,
    logoutIntent,
    get current() {
      return current;
    },
    async settleRead(index, result, reject = false) {
      await act(async () => {
        if (reject) reads[index].reject(result);
        else reads[index].resolve(result);
      });
      await flush();
    },
    async expire() {
      await act(async () => expire());
    },
    async unmount() {
      await mounted.unmount();
      client.clear();
    },
  };
}

for (const confirmed of [false, true]) {
  test(`logout ${confirmed ? "confirmed" : "rejected"} prevents cookie restore after a fresh provider mount`, async () => {
    const app = await fixture({ api: { logout: async () => {
      if (!confirmed) throw Error("synthetic network failure");
    } } });
    await app.settleRead(0, operator("A"));
    app.client.setQueryData(["synthetic-tenant-data"], { tenantId: "A" });
    await act(async () => app.current.logout());
    await flush();
    assert.equal(app.current.user, null);
    assert.equal(app.client.getQueryData(["synthetic-tenant-data"]), undefined);
    assert.equal(app.current.logoutIntent.status, confirmed ? "confirmed" : "unconfirmed");
    assert.equal(app.current.logoutIntent.durable, true);
    await app.unmount();
    const next = await fixture({ preserveLogoutIntent: true });
    try {
      assert.equal(next.current.user, null);
      assert.equal(next.current.initializing, false);
      assert.equal(next.current.loading, false);
      assert.equal(next.reads.length, 0, "a surviving cookie is not replayed");
    } finally { await next.unmount(); }
  });
}

test("failed logout can be retried without restoring the hidden account", async () => {
  let attempts = 0;
  const app = await fixture({ api: { logout: async () => {
    if (++attempts === 1) throw Error("synthetic network failure");
  } } });
  try {
    await app.settleRead(0, operator("A"));
    await act(async () => app.current.logout());
    await flush();
    assert.equal(app.current.logoutIntent.status, "unconfirmed");
    await act(async () => app.current.logout());
    await flush();
    assert.equal(attempts, 2);
    assert.equal(app.current.logoutIntent.status, "confirmed");
    assert.equal(app.current.user, null);
  } finally { await app.unmount(); }
});

for (const mfa of [false, true]) {
  test(`only completed explicit ${mfa ? "MFA" : "login"} clears the logout barrier`, async () => {
    const app = await fixture({ api: { logout: async () => { throw Error("synthetic network failure"); } } });
    try {
      await app.settleRead(0, operator("A"));
      await act(async () => app.current.logout());
      await flush();
      let login;
      await act(async () => { login = app.current.login("synthetic", "synthetic"); });
      await act(async () => {
        app.logins[0].resolve(mfa ? { mfaRequired: true } : { mfaRequired: false, user: operator("B") });
        await login;
      });
      if (mfa) {
        assert.ok(app.logoutIntent.readLogoutIntent(), "a challenge is not authentication");
        assert.equal(app.current.user, null);
        let complete;
        await act(async () => { complete = app.current.completeMfaLogin("challenge", "totp", "123456"); });
        await act(async () => { app.mfaLogins[0].resolve({ user: operator("B") }); await complete; });
      }
      confirmedAs(app, operator("B"));
      assert.equal(app.logoutIntent.readLogoutIntent(), null);
      assert.equal(window.localStorage.getItem(LOGOUT_KEY), null);
      assert.equal(window.sessionStorage.getItem(LOGOUT_KEY), null);
    } finally { await app.unmount(); }
  });
}

for (const mfa of [false, true]) {
  test(`logout wins over an already pending ${mfa ? "MFA" : "login"} response`, async () => {
    const app = await fixture();
    try {
      await app.settleRead(0, Error("anonymous"), true);
      let pending;
      await act(async () => {
        pending = mfa ? app.current.completeMfaLogin("challenge", "totp", "123456")
          : app.current.login("synthetic", "synthetic");
      });
      const refused = assert.rejects(pending, /AUTHENTICATION_SUPERSEDED/);
      await act(async () => app.current.logout());
      await flush();
      await act(async () => {
        (mfa ? app.mfaLogins[0] : app.logins[0]).resolve({ mfaRequired: false, user: operator("A") });
        await refused;
      });
      assert.equal(app.current.user, null);
      assert.ok(app.logoutIntent.readLogoutIntent());
    } finally { await app.unmount(); }
  });
}

test("explicit login waits for an older logout HTTP request to settle", async () => {
  const pendingLogout = deferred();
  const app = await fixture({ api: { logout: () => pendingLogout.promise } });
  try {
    await app.settleRead(0, operator("A"));
    await act(async () => app.current.logout());
    let login;
    await act(async () => { login = app.current.login("synthetic", "synthetic"); });
    assert.equal(app.logins.length, 0);
    await act(async () => pendingLogout.resolve());
    await flush();
    assert.equal(app.logins.length, 1);
    await act(async () => { app.logins[0].resolve({ mfaRequired: false, user: operator("B") }); await login; });
    confirmedAs(app, operator("B"));
    assert.equal(app.logoutIntent.readLogoutIntent(), null);
  } finally { await app.unmount(); }
});

for (const mfa of [false, true]) {
  for (const interruption of ["logout", "other-tab-before-event", "newer-login"]) {
    test(`a delayed ${mfa ? "MFA" : "login"} visual commit cannot undo ${interruption}`, async () => {
      const app = await fixture();
      const descriptor = Object.getOwnPropertyDescriptor(document, "startViewTransition");
      const visuals = [];
      document.startViewTransition = (update) => {
        const finished = deferred();
        visuals.push({ update, finished });
        return { finished: finished.promise };
      };
      const commitVisual = async (index) => act(async () => {
        visuals[index].update();
        visuals[index].finished.resolve();
      });
      try {
        await app.settleRead(0, operator("A"));
        let request;
        await act(async () => {
          request = mfa ? app.current.completeMfaLogin("challenge", "totp", "123456")
            : app.current.login("synthetic", "synthetic");
        });
        await act(async () => {
          (mfa ? app.mfaLogins[0] : app.logins[0]).resolve({ mfaRequired: false, user: operator("B") });
          await request;
        });
        assert.equal(visuals.length, 1, "the browser has not applied the first identity yet");

        if (interruption === "logout") {
          await act(async () => app.current.logout());
          assert.equal(app.current.user, null);
        } else if (interruption === "other-tab-before-event") {
          // The shared barrier must win even while its storage event is queued.
          window.localStorage.setItem(LOGOUT_KEY, JSON.stringify({ id: "queued-visual-logout", status: "unconfirmed" }));
        } else {
          const index = app.logins.length;
          let newer;
          await act(async () => { newer = app.current.login("synthetic-newer", "synthetic"); });
          await act(async () => {
            app.logins[index].resolve({ mfaRequired: false, user: operator("C") });
            await newer;
          });
          assert.equal(visuals.length, 2);
          await commitVisual(1);
          confirmedAs(app, operator("C"));
        }

        await commitVisual(0);
        if (interruption === "newer-login") {
          confirmedAs(app, operator("C"));
          assert.equal(app.current.token, "cookie");
        } else {
          assert.equal(app.current.user, null);
          assert.equal(app.current.token, null);
          assert.ok(app.current.logoutIntent);
          assert.ok(app.logoutIntent.readLogoutIntent());
        }
      } finally {
        if (descriptor) Object.defineProperty(document, "startViewTransition", descriptor);
        else delete document.startViewTransition;
        for (const visual of visuals) visual.finished.resolve();
        await app.unmount();
      }
    });
  }
}

test("logout in another tab clears current identity and rejects a pending authorization read", async () => {
  const app = await fixture();
  try {
    await app.settleRead(0, operator("A"));
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.equal(app.reads.length, 2);
    await act(async () => {
      const value = JSON.stringify({ id: "other-tab-logout", status: "unconfirmed" });
      window.localStorage.setItem(LOGOUT_KEY, value);
      window.dispatchEvent(new window.StorageEvent("storage", { key: LOGOUT_KEY, newValue: value, storageArea: window.localStorage }));
    });
    assert.equal(app.current.user, null);
    await app.settleRead(1, operator("A"));
    assert.equal(app.current.user, null);
    assert.equal(app.current.logoutIntent.id, "other-tab-logout");
  } finally { await app.unmount(); }
});

test("blocked storage keeps same-page logout barrier and reports that it is not durable", async () => {
  const app = await fixture({ api: { logout: async () => { throw Error("synthetic network failure"); } } });
  const descriptors = ["localStorage", "sessionStorage"].map(key => [key, Object.getOwnPropertyDescriptor(window, key)]);
  try {
    await app.settleRead(0, operator("A"));
    for (const [key] of descriptors) Object.defineProperty(window, key, { configurable: true, get() { throw Error("blocked"); } });
    await act(async () => app.current.logout());
    await flush();
    assert.equal(app.current.user, null);
    assert.equal(app.current.logoutIntent.status, "unconfirmed");
    assert.equal(app.current.logoutIntent.durable, false);
    assert.equal(app.logoutIntent.readLogoutIntent().durable, false);
  } finally {
    for (const [key, descriptor] of descriptors) Object.defineProperty(window, key, descriptor);
    await app.unmount();
  }
});

test("a new logout in another tab beats login completion even before its storage event", async () => {
  const app = await fixture();
  try {
    await app.settleRead(0, Error("anonymous"), true);
    let login;
    await act(async () => { login = app.current.login("synthetic", "synthetic"); });
    const refused = assert.rejects(login, /AUTHENTICATION_SUPERSEDED/);
    window.localStorage.setItem(LOGOUT_KEY, JSON.stringify({ id: "queued-other-tab", status: "confirmed" }));
    await act(async () => {
      app.logins[0].resolve({ mfaRequired: false, user: operator("A") });
      await refused;
    });
    assert.equal(app.current.user, null);
    assert.equal(app.logoutIntent.readLogoutIntent().id, "queued-other-tab");
  } finally { await app.unmount(); }
});

test("session storage preserves logout across remount when local storage is denied", async () => {
  const app = await fixture({ api: { logout: async () => { throw Error("synthetic network failure"); } } });
  const descriptor = Object.getOwnPropertyDescriptor(window, "localStorage");
  let next;
  try {
    await app.settleRead(0, operator("A"));
    Object.defineProperty(window, "localStorage", { configurable: true, get() { throw Error("blocked"); } });
    await act(async () => app.current.logout());
    await flush();
    assert.equal(app.current.logoutIntent.durable, false, "session fallback is not shared across tabs");
    assert.ok(window.sessionStorage.getItem(LOGOUT_KEY));
    await app.unmount();
    next = await fixture({ preserveLogoutIntent: true });
    assert.equal(next.current.user, null);
    assert.equal(next.reads.length, 0);
    assert.equal(next.current.logoutIntent.durable, false);
  } finally {
    Object.defineProperty(window, "localStorage", descriptor);
    if (next) await next.unmount();
    else await app.unmount();
  }
});

test("bootstrap sees another tab's logout before the storage event is delivered", async () => {
  const app = await fixture();
  try {
    window.localStorage.setItem(LOGOUT_KEY, JSON.stringify({ id: "queued-bootstrap-logout", status: "unconfirmed" }));
    await app.settleRead(0, operator("A"));
    assert.equal(app.current.user, null);
    assert.equal(app.current.token, null);
    assert.equal(app.current.initializing, false);
    assert.equal(app.current.logoutIntent.id, "queued-bootstrap-logout");
  } finally { await app.unmount(); }
});

test("authorization refresh sees another tab's logout before the storage event is delivered", async () => {
  const app = await fixture();
  try {
    await app.settleRead(0, operator("A"));
    await act(async () => window.dispatchEvent(new window.Event("focus")));
    assert.equal(app.reads.length, 2);
    window.localStorage.setItem(LOGOUT_KEY, JSON.stringify({ id: "queued-refresh-logout", status: "unconfirmed" }));
    await app.settleRead(1, operator("B"));
    assert.equal(app.current.user, null);
    assert.equal(app.current.token, null);
    assert.equal(app.current.logoutIntent.id, "queued-refresh-logout");
  } finally { await app.unmount(); }
});

function confirmedAs(app, user) {
  const [phase, fingerprint] = app.transition.readAuthenticationTransition();
  assert.equal(phase, 0);
  assert.equal(fingerprint, app.transition.authorizationFingerprint(user));
  assert.deepEqual(app.current.user, user);
  assert.equal(app.current.token, "cookie");
}

test("fresh bootstrap /me confirms the restored identity immediately, without a focus or timer", async () => {
  const app = await fixture();
  try {
    assert.equal(app.current.initializing, true);
    assert.equal(app.transition.readAuthenticationTransition()[1], undefined);
    await app.settleRead(0, operator("A"));
    confirmedAs(app, operator("A"));
    assert.equal(app.reads.length, 1);
    assert.equal(app.current.initializing, false);
    assert.equal(app.current.loading, false);
  } finally {
    await app.unmount();
  }
});

test("cached user data and a failed bootstrap cannot confirm cookie identity", async () => {
  const app = await fixture({ cachedUser: operator("A") });
  try {
    assert.equal(app.current.user, null);
    assert.equal(app.transition.readAuthenticationTransition()[1], undefined);
    await app.settleRead(0, Error("synthetic network failure"), true);
    assert.equal(app.current.user, null);
    assert.equal(app.current.token, null);
    assert.equal(app.current.loading, false);
    assert.equal(app.current.initializing, false);
    assert.equal(app.transition.readAuthenticationTransition()[1], undefined);
    assert.equal(app.client.getQueryData(["auth", "me"]), undefined);
  } finally {
    await app.unmount();
  }
});

test("a restore /me started after an uncertain cookie transition may confirm it", async () => {
  const app = await fixture({
    prepareTransition(transition) {
      const generation = transition.advanceAuthenticationTransition();
      transition.advanceAuthenticationTransition(undefined, generation);
    },
  });
  try {
    assert.equal(app.transition.readAuthenticationTransition()[0], 2);
    await app.settleRead(0, operator("B"));
    confirmedAs(app, operator("B"));
    assert.equal(app.current.loading, false);
  } finally {
    await app.unmount();
  }
});

test("a restore started during cookie replacement cannot confirm that replacement", async () => {
  const app = await fixture({
    prepareTransition: (transition) => transition.advanceAuthenticationTransition(),
  });
  try {
    await app.settleRead(0, operator("A"));
    assert.equal(app.current.user, null);
    assert.equal(app.current.token, null);
    assert.equal(app.transition.readAuthenticationTransition()[0], 1);
    assert.equal(app.transition.readAuthenticationTransition()[1], undefined);
    assert.equal(app.current.loading, true);
    assert.equal(app.current.initializing, false);
  } finally {
    await app.unmount();
  }
});

for (const reject of [false, true]) {
  test(`logout rejects a late bootstrap ${reject ? "failure" : "success"} and releases the anonymous boot`, async () => {
    const app = await fixture();
    try {
      await act(async () => app.current.logout());
      await app.settleRead(0, reject ? Error("late failure") : operator("A"), reject);
      assert.equal(app.current.user, null);
      assert.equal(app.current.token, null);
      assert.equal(app.current.loading, false);
      assert.equal(app.current.initializing, false);
      assert.equal(app.transition.readAuthenticationTransition()[1], undefined);
    } finally {
      await app.unmount();
    }
  });

  test(`a late bootstrap ${reject ? "failure" : "success"} cannot clear the new login's loading or accept the old actor`, async () => {
    const app = await fixture();
    try {
      let login;
      await act(async () => {
        login = app.current.login("synthetic", "synthetic");
      });
      const pendingTransition = app.transition.readAuthenticationTransition();
      assert.equal(pendingTransition[0], 1);
      await app.settleRead(0, reject ? Error("late failure") : operator("A"), reject);
      assert.equal(app.current.user, null);
      assert.equal(app.current.loading, true);
      assert.equal(app.current.initializing, false);
      assert.deepEqual(app.transition.readAuthenticationTransition(), pendingTransition);
      await act(async () => {
        app.logins[0].resolve({ mfaRequired: false, user: operator("B") });
        await login;
      });
      confirmedAs(app, operator("B"));
      assert.equal(app.current.loading, false);
    } finally {
      await app.unmount();
    }
  });

  test(`a completed account switch survives a late bootstrap ${reject ? "failure" : "success"}`, async () => {
    const app = await fixture();
    try {
      let login;
      await act(async () => {
        login = app.current.login("synthetic", "synthetic");
      });
      await act(async () => {
        app.logins[0].resolve({ mfaRequired: false, user: operator("B") });
        await login;
      });
      const version = app.current.sessionVersion;
      await app.settleRead(0, reject ? Error("late failure") : operator("A"), reject);
      confirmedAs(app, operator("B"));
      assert.equal(app.current.sessionVersion, version);
      assert.equal(app.current.loading, false);
      assert.equal(app.current.initializing, false);
    } finally {
      await app.unmount();
    }
  });
}

test("late bootstrap cannot clear loading while a failed new login formats its error", async () => {
  const formatted = deferred();
  const app = await fixture({ formatter: () => formatted.promise });
  try {
    let login;
    await act(async () => {
      login = app.current.login("synthetic", "synthetic").catch(() => undefined);
    });
    await act(async () => app.logins[0].reject(Error("login failure")));
    assert.equal(app.transition.readAuthenticationTransition()[0], 2);
    await app.settleRead(0, operator("A"));
    assert.equal(app.current.user, null);
    assert.equal(app.current.loading, true);
    await act(async () => {
      formatted.resolve("synthetic error");
      await login;
    });
    assert.equal(app.current.loading, false);
    assert.equal(app.current.error, "synthetic error");
    assert.equal(app.transition.readAuthenticationTransition()[0], 2);
  } finally {
    await app.unmount();
  }
});

test("late bootstrap cannot replace a completed MFA login", async () => {
  const app = await fixture();
  try {
    let login;
    await act(async () => {
      login = app.current.completeMfaLogin("synthetic", "TOTP", "synthetic");
    });
    await act(async () => {
      app.mfaLogins[0].resolve({ user: operator("B") });
      await login;
    });
    await app.settleRead(0, operator("A"));
    confirmedAs(app, operator("B"));
    assert.equal(app.current.loading, false);
  } finally {
    await app.unmount();
  }
});

test("session expiry invalidates an in-flight bootstrap", async () => {
  const app = await fixture();
  try {
    await app.expire();
    await app.settleRead(0, operator("A"));
    assert.equal(app.current.user, null);
    assert.equal(app.current.token, null);
    assert.equal(app.current.loading, false);
    assert.equal(app.transition.readAuthenticationTransition()[1], undefined);
  } finally {
    await app.unmount();
  }
});

test("a changed fingerprint in the same generation invalidates an older bootstrap", async () => {
  const app = await fixture();
  try {
    await act(async () => app.transition.advanceAuthenticationTransition(operator("B")));
    const confirmed = app.transition.readAuthenticationTransition();
    await app.settleRead(0, operator("A"));
    assert.equal(app.current.user, null);
    assert.equal(app.current.token, null);
    assert.deepEqual(app.transition.readAuthenticationTransition(), confirmed);
  } finally {
    await app.unmount();
  }
});

test("the same-generation change from pending to uncertain does not make an older restore fresh", async () => {
  const app = await fixture({
    prepareTransition: (transition) => transition.advanceAuthenticationTransition(),
  });
  try {
    const generation = app.transition.readAuthenticationTransition()[2];
    await act(async () => app.transition.advanceAuthenticationTransition(undefined, generation));
    await app.settleRead(0, operator("A"));
    assert.equal(app.current.user, null);
    assert.equal(app.transition.readAuthenticationTransition()[0], 2);
    assert.equal(app.transition.readAuthenticationTransition()[1], undefined);
  } finally {
    await app.unmount();
  }
});

test("retained actor data after a failed normal /me never settles an uncertain transition", async () => {
  const app = await fixture();
  try {
    await app.settleRead(0, operator("A"));
    await act(async () => {
      const generation = app.transition.advanceAuthenticationTransition();
      app.transition.advanceAuthenticationTransition(undefined, generation);
    });
    let read;
    await act(async () => {
      read = app.current.revalidateAuthorization();
    });
    await app.settleRead(1, Error("synthetic network failure"), true);
    assert.equal(await read, false);
    assert.deepEqual(app.current.user, operator("A"));
    assert.equal(app.transition.readAuthenticationTransition()[0], 2);
    await act(async () => {
      read = app.current.revalidateAuthorization();
    });
    await app.settleRead(2, operator("A"));
    assert.equal(await read, true);
    confirmedAs(app, operator("A"));
  } finally {
    await app.unmount();
  }
});

for (const replace of [false, true]) {
  test(`a late normal /me cannot undo ${replace ? "a completed account switch" : "logout"}`, async () => {
    const app = await fixture();
    try {
      await app.settleRead(0, operator("A"));
      let read;
      await act(async () => {
        read = app.current.revalidateAuthorization();
      });
      if (replace) {
        let login;
        await act(async () => {
          login = app.current.login("synthetic", "synthetic");
        });
        await act(async () => {
          app.logins[0].resolve({ mfaRequired: false, user: operator("B") });
          await login;
        });
      } else {
        await act(async () => app.current.logout());
      }
      const transition = app.transition.readAuthenticationTransition();
      await app.settleRead(1, operator("A"));
      assert.equal(await read, false);
      assert.deepEqual(app.transition.readAuthenticationTransition(), transition);
      if (replace) confirmedAs(app, operator("B"));
      else {
        assert.equal(app.current.user, null);
        assert.equal(app.current.token, null);
      }
    } finally {
      await app.unmount();
    }
  });
}

test("provider cleanup prevents a late bootstrap from confirming any identity", async () => {
  const app = await fixture();
  const transition = app.transition.readAuthenticationTransition();
  await app.unmount();
  await app.settleRead(0, operator("A"));
  assert.deepEqual(app.transition.readAuthenticationTransition(), transition);
  assert.equal(app.current.user, null);
});

/*
 * SAIR DURANTE O ACESSO DE SUPORTE ENCERRA O SUPORTE E DEVOLVE O ATOR — nao
 * desloga a pessoa da plataforma (auditoria de testes, item 12, fase 2).
 * Substitui o caso de `support-session-contract.test.mjs` que procurava
 * `if (user?.supportSession)` e `await api.stopSupportSession()` no texto.
 */
test("logout under a support session stops support and restores the real actor instead of signing out", async () => {
  const calls = [];
  const app = await fixture({
    api: {
      stopSupportSession: async () => {
        calls.push("stop-support");
      },
      logout: async () => {
        calls.push("logout");
      },
    },
  });
  try {
    const support = {
      ...operator("subject"),
      id: "support-view",
      supportSession: { id: "support-1", subjectName: "Loja X", subjectEmail: "dono@loja.invalid" },
    };
    await app.settleRead(0, support);
    assert.equal(app.current.user.id, "support-view");
    await act(async () => app.current.logout());
    await flush();
    assert.deepEqual(calls, ["stop-support"], "support stops; the actor session is not revoked");
    assert.equal(app.reads.length, 2, "the actor identity is read again after stopping");
    const actor = operator("platform");
    await app.settleRead(1, actor);
    confirmedAs(app, actor);
  } finally {
    await app.unmount();
  }
});

test("logout without a support session signs out and never calls the support stop", async () => {
  const calls = [];
  const app = await fixture({
    api: {
      stopSupportSession: async () => {
        calls.push("stop-support");
      },
      logout: async () => {
        calls.push("logout");
      },
    },
  });
  try {
    await app.settleRead(0, operator("A"));
    await act(async () => app.current.logout());
    await flush();
    assert.deepEqual(calls, ["logout"]);
    assert.equal(app.current.user, null);
    assert.equal(app.current.token, null);
  } finally {
    await app.unmount();
  }
});
