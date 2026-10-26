import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  flush,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

Object.defineProperty(globalThis, "FormData", {
  configurable: true,
  value: window.FormData,
});
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: window.localStorage,
});
const account = {
  id: "operator",
  email: "ana@example.com",
  name: "Ana Ribeiro",
  roles: ["manager"],
  permissions: [],
};
const challenge = () => ({
  mfaRequired: true,
  challengeToken: "synthetic-challenge",
  expiresAt: new Date(Date.now() + 300_000).toISOString(),
});
const translate = (key, values = {}) =>
  `${key} ${Object.values(values).join(" ")}`.trim();

async function fixture({
  remembered = false,
  search = "",
  recoveryResult = { accepted: true },
  loginResult = challenge(),
  authOverrides = {},
} = {}) {
  localStorage.clear();
  window.history.replaceState(null, "", `/${search}`);
  if (remembered)
    localStorage.setItem(
      "ros.login.account.v5",
      JSON.stringify({ email: account.email, name: account.name }),
    );
  const logins = [],
    mfas = [],
    resets = [];
  const context = React.createContext(null);
  const { LoginPage } = loadComponent("auth/LoginPage.tsx", {
    "./use-auth": { useAuth: () => React.useContext(context) },
    "../lib/api": {
      api: {
        requestPasswordReset: async (email) => {
          resets.push(email);
          return typeof recoveryResult === "function"
            ? recoveryResult(email)
            : recoveryResult;
        },
      },
    },
    "react-i18next": {
      useTranslation: () => ({ t: translate, i18n: { language: "pt-BR" } }),
    },
  });
  function Provider({ children }) {
    const [loading, setLoading] = React.useState(false);
    const auth = {
      loading,
      error: null,
      notice: null,
      clearAuthMessages() {},
      async login(...args) {
        logins.push(args);
        setLoading(true);
        try {
          const result =
            typeof loginResult === "function"
              ? await loginResult(...args)
              : loginResult;
          if (!result.mfaRequired) args[3]?.(result.user);
          return result;
        } finally {
          setLoading(false);
        }
      },
      async completeMfaLogin(...args) {
        mfas.push(args);
        args[3]?.(account);
      },
      ...authOverrides,
    };
    return React.createElement(context.Provider, { value: auth }, children);
  }
  const mounted = await mount(LoginPage, {}, (child) =>
    React.createElement(Provider, null, child),
  );
  const query = (selector) => mounted.element.querySelector(selector);
  const button = (key) =>
    [...mounted.element.querySelectorAll("button")].find((el) =>
      el.textContent.includes(key),
    );
  async function submit() {
    await act(async () => {
      query("form").dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    await flush();
  }
  async function credentials() {
    if (query("#login-email"))
      await input(query("#login-email"), account.email);
    await input(query("#login-password"), "valid-password-123");
  }
  return {
    ...mounted,
    query,
    button,
    submit,
    credentials,
    logins,
    mfas,
    resets,
  };
}

test("unconfirmed sign-out offers a retry and an explicit login without claiming revocation", async () => {
  let retries = 0;
  const f = await fixture({ authOverrides: {
    logoutIntent: { id: "synthetic", status: "unconfirmed", durable: false },
    logoutInFlight: false,
    logout: () => { retries++; },
  } });
  try {
    assert.match(f.query('[role="alert"]').textContent, /auth.session.logoutUnconfirmed/);
    assert.match(f.element.textContent, /auth.session.logoutStorageUnavailable/);
    assert.equal(f.query("fieldset").disabled, false);
    await click(f.button("auth.session.retryLogout"));
    assert.equal(retries, 1);
  } finally { await f.unmount(); }
});

test("an in-flight logout blocks duplicate retry and a conflicting login", async () => {
  const f = await fixture({ authOverrides: {
    logoutIntent: { id: "synthetic", status: "pending", durable: true },
    logoutInFlight: true,
    logout: () => { throw Error("duplicate logout"); },
  } });
  try {
    assert.match(f.query('[role="alert"]').textContent, /auth.session.logoutPending/);
    assert.equal(f.query("fieldset").disabled, true);
    assert.equal(f.button("auth.session.retryLogout").disabled, true);
  } finally { await f.unmount(); }
});

test("credentials validate the real staff minimum and read autofill from the DOM", async () => {
  const f = await fixture();
  try {
    await f.submit();
    assert.equal(f.logins.length, 0);
    await input(f.query("#login-email"), account.email);
    await input(f.query("#login-password"), "short7");
    await f.submit();
    assert.equal(f.logins.length, 0);
    assert.match(f.element.textContent, /auth.login.passwordMin/);
    f.query("#login-email").value = "ANA@EXAMPLE.COM";
    f.query("#login-password").value = "autofilled-secret";
    f.query('[name="remember"]').checked = true;
    await f.submit();
    assert.deepEqual(f.logins[0].slice(0, 3), [
      account.email,
      "autofilled-secret",
      true,
    ]);
    assert.equal(f.query("#login-password"), null);
    assert.equal(f.query('[data-auth-stage="mfa"]') !== null, true);
  } finally {
    await f.unmount();
  }
});
test("a pending credential request cannot be submitted twice", async () => {
  const pending = deferred();
  const f = await fixture({ loginResult: () => pending.promise });
  try {
    await f.credentials();
    await f.submit();
    await f.submit();
    assert.equal(f.logins.length, 1);
    assert.equal(f.query("fieldset").disabled, true);
    await act(async () => pending.resolve(challenge()));
    await flush();
  } finally {
    await f.unmount();
  }
});
test("remembered accounts use confirmed identity and can be removed", async () => {
  const f = await fixture({ remembered: true });
  try {
    assert.match(f.element.textContent, /Ana/);
    assert.equal(f.query("#login-email"), null);
    await click(f.button("auth.loginV5.switchAccount"));
    assert.equal(localStorage.getItem("ros.login.account.v5"), null);
    assert.equal(f.query("#login-email").value, "");
    assert.equal(document.activeElement, f.query("#login-email"));
  } finally {
    await f.unmount();
  }
});
test("the remembered record never contains password, challenge or recovery codes", async () => {
  const f = await fixture({
    loginResult: { mfaRequired: false, user: account },
  });
  try {
    await f.credentials();
    await click(f.query('[name="remember"]'));
    await f.submit();
    assert.deepEqual(JSON.parse(localStorage.getItem("ros.login.account.v5")), {
      email: account.email,
      name: account.name,
    });
  } finally {
    await f.unmount();
  }
});
test("recovery gets its own form and unavailable email delivery never looks sent", async () => {
  const f = await fixture({ recoveryResult: { accepted: false } });
  try {
    await f.credentials();
    await click(f.button("auth.login.forgot"));
    assert.equal(f.query("#login-password"), null);
    await f.submit();
    assert.deepEqual(f.resets, [account.email]);
    assert.equal(f.query('[data-auth-stage="sent"]'), null);
    assert.match(f.element.textContent, /auth.login.forgotUnavailable/);
  } finally {
    await f.unmount();
  }
});
test("accepted recovery is neutral, focuses the confirmation and guards resend", async () => {
  const f = await fixture();
  try {
    await f.credentials();
    await click(f.button("auth.login.forgot"));
    await f.submit();
    assert.ok(f.query('[data-auth-stage="sent"]'));
    assert.equal(document.activeElement, f.query("#login-title"));
    assert.equal(f.button("auth.loginV5.resendIn").disabled, true);
    await click(f.button("auth.loginV5.backToLogin"));
    await click(f.button("auth.login.forgot"));
    await f.submit();
    assert.equal(
      f.resets.length,
      1,
      "back navigation does not bypass cooldown",
    );
  } finally {
    await f.unmount();
  }
});
test("failed recovery keeps the form actionable", async () => {
  const f = await fixture({
    recoveryResult: () => {
      throw new Error("network");
    },
  });
  try {
    await click(f.button("auth.login.forgot"));
    await input(f.query("#login-email"), account.email);
    await f.submit();
    assert.ok(f.query('[role="alert"]'));
    assert.equal(f.query('[type="submit"]').disabled, false);
  } finally {
    await f.unmount();
  }
});
test("TOTP paste auto-submits once and switching factors clears the secret", async () => {
  const f = await fixture();
  try {
    await f.credentials();
    await f.submit();
    await input(f.query("#login-mfa-code"), "123 456");
    assert.equal(f.mfas.length, 1);
    assert.deepEqual(f.mfas[0].slice(0, 3), [
      "synthetic-challenge",
      "totp",
      "123456",
    ]);
  } finally {
    await f.unmount();
  }
  const g = await fixture();
  try {
    await g.credentials();
    await g.submit();
    await input(g.query("#login-mfa-code"), "12");
    await click(g.button("auth.loginV5.useRecovery"));
    assert.equal(g.query("#login-mfa-code").value, "");
    await input(g.query("#login-mfa-code"), "abcd-efgh-ijkl");
    await g.submit();
    assert.deepEqual(g.mfas[0].slice(0, 3), [
      "synthetic-challenge",
      "recovery",
      "abcd-efgh-ijkl",
    ]);
  } finally {
    await g.unmount();
  }
});
test("an expired challenge does not send another factor request", async () => {
  const f = await fixture({
    loginResult: {
      ...challenge(),
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    },
  });
  try {
    await f.credentials();
    await f.submit();
    await input(f.query("#login-mfa-code"), "123456");
    await f.submit();
    assert.equal(f.mfas.length, 0);
    assert.match(f.element.textContent, /auth.loginV5.mfaExpired/);
    await click(f.button("auth.loginV5.otherAccount"));
    assert.ok(f.query("#login-password"));
  } finally {
    await f.unmount();
  }
});
test("temporary-password email unavailability cannot clear the gate", async () => {
  const { MustChangePasswordGate } = loadComponent(
    "auth/MustChangePasswordGate.tsx",
    {
      "./use-auth": { useAuth: () => ({ user: account, logout() {} }) },
      "../lib/api": {
        api: { requestPasswordReset: async () => ({ accepted: false }) },
      },
      "react-i18next": { useTranslation: () => ({ t: translate }) },
    },
  );
  const mounted = await mount(MustChangePasswordGate);
  try {
    await click(mounted.element.querySelector(".login-submit"));
    assert.ok(
      mounted.element.querySelector('[data-auth-stage="temporary-password"]'),
    );
    assert.match(mounted.element.textContent, /auth.login.forgotUnavailable/);
    assert.ok(mounted.element.querySelector('[role="alert"]'));
  } finally {
    await mounted.unmount();
  }
});
test("missing reset secrets present recovery without sending a completion request", async () => {
  window.history.replaceState(null, "", "/auth/set-password");
  let calls = 0;
  const { SetPasswordPage } = loadComponent("auth/SetPasswordPage.tsx", {
    "../lib/api": {
      api: {
        completeAccountAction: async () => {
          calls += 1;
        },
      },
    },
    "react-i18next": { useTranslation: () => ({ t: translate }) },
  });
  const mounted = await mount(SetPasswordPage);
  try {
    assert.equal(calls, 0);
    assert.equal(mounted.element.querySelector("form"), null);
    assert.equal(
      mounted.element.querySelector(".login-submit").getAttribute("href"),
      "/?recover=1",
    );
  } finally {
    await mounted.unmount();
  }
});

async function resetFixture(completeAccountAction) {
  window.history.replaceState(
    null,
    "",
    "/auth/set-password#token=synthetic-00000000000000000000000000000",
  );
  const { SetPasswordPage } = loadComponent("auth/SetPasswordPage.tsx", {
    "../lib/api": { api: { completeAccountAction } },
    "react-i18next": { useTranslation: () => ({ t: translate }) },
  });
  const mounted = await mount(SetPasswordPage);
  return {
    ...mounted,
    query: (selector) => mounted.element.querySelector(selector),
    async fill(password = "tulipa-vapor-canoa-89", confirmation = password) {
      await input(mounted.element.querySelector("#new-password"), password);
      await input(
        mounted.element.querySelector("#confirm-password"),
        confirmation,
      );
    },
    async submit() {
      await click(mounted.element.querySelector('[type="submit"]'));
    },
  };
}

test("reset consumes a fragment secret once, reads autofill and focuses completion", async () => {
  const requests = [];
  const pending = deferred();
  const f = await resetFixture((...args) => {
    requests.push(args);
    return pending.promise;
  });
  try {
    assert.equal(window.location.hash, "");
    f.query("#new-password").value = "autofill-password-42";
    f.query("#confirm-password").value = "autofill-password-42";
    await act(async () =>
      f
        .query("form")
        .dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    await act(async () =>
      f
        .query("form")
        .dispatchEvent(
          new window.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.equal(requests.length, 1);
    assert.equal(requests[0][1], "autofill-password-42");
    await act(async () => pending.resolve({ success: true }));
    await flush();
    assert.ok(f.query('[data-auth-stage="reset-done"]'));
    assert.equal(f.query("form"), null);
    assert.equal(document.activeElement, f.query("h1"));
  } finally {
    await f.unmount();
  }
});

test("the real generic HTTP 400 for consumed or expired reset tokens offers a new link", async () => {
  const f = await resetFixture(async () => {
    throw {
      status: 400,
      payload: { message: "Link invalido, expirado ou ja utilizado." },
    };
  });
  try {
    await f.fill();
    await f.submit();
    assert.ok(f.query('[data-auth-stage="invalid-link"]'));
    assert.equal(f.query(".login-submit").getAttribute("href"), "/?recover=1");
    assert.equal(document.activeElement, f.query("h1"));
  } finally {
    await f.unmount();
  }
});

test("a privileged password rejection keeps the live token and permits a stronger retry", async () => {
  let calls = 0;
  const f = await resetFixture(async () => {
    calls += 1;
    if (calls === 1)
      throw { status: 400, payload: { code: "PRIVILEGED_PASSWORD_WEAK" } };
    return { success: true };
  });
  try {
    await f.fill("password-123");
    await f.submit();
    assert.ok(f.query('[data-auth-stage="reset"]'));
    assert.match(f.element.textContent, /requirements.privilegedIntro/);
    await f.fill();
    await f.submit();
    assert.equal(calls, 2);
    assert.ok(f.query('[data-auth-stage="reset-done"]'));
  } finally {
    await f.unmount();
  }
});

test("reset validates matching passwords before sending a completion request", async () => {
  let calls = 0;
  const f = await resetFixture(async () => {
    calls += 1;
  });
  try {
    await f.fill("tulipa-vapor-canoa-89", "different-secret");
    await f.submit();
    assert.equal(calls, 0);
    assert.equal(document.activeElement, f.query("#confirm-password"));
    assert.match(f.element.textContent, /passwordMismatch/);
  } finally {
    await f.unmount();
  }
});

test("a generic DTO validation error never invalidates an editable reset token", async () => {
  const f = await resetFixture(async () => {
    throw {
      status: 400,
      payload: { message: ["password must satisfy validation"] },
    };
  });
  try {
    await f.fill();
    await f.submit();
    assert.ok(f.query('[data-auth-stage="reset"]'));
    assert.ok(f.query("#new-password"));
    assert.match(f.element.textContent, /auth.accountAction.failed/);
  } finally {
    await f.unmount();
  }
});
