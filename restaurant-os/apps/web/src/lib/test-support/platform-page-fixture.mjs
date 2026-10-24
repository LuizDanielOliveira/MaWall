import { createRequire } from "node:module";
import {
  React,
  act,
  loadComponent,
  mount,
  click,
  input,
  deferred,
  flush,
} from "./component-harness.mjs";
export { React, act, mount, click, input, deferred, flush };
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
export class ApiError extends Error {
  constructor(message, status, payload = null) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}
const h = React.createElement;
const field = ({ children, label, htmlFor, hint }) =>
  h(
    "div",
    null,
    label && h("label", { htmlFor }, label),
    children,
    hint && h("small", null, hint),
  );
const button = ({ children, icon, variant, size, ...props }) =>
  h("button", { type: "button", ...props }, children);
const control =
  (tag) =>
  ({ label, hint, icon, prefix, error, ...props }) =>
    h("label", null, label, h(tag, props), hint && h("small", null, hint));
export const ui = {
  Button: button,
  Field: field,
  Input: control("input"),
  Textarea: control("textarea"),
  Select: control("select"),
  Badge: ({ children }) => h("span", null, children),
  Skeleton: () => h("span", { className: "ds-skeleton" }),
  Toggle: ({ checked, onChange, label, description }) =>
    h(
      "label",
      null,
      h("input", {
        type: "checkbox",
        checked,
        onChange: (e) => onChange(e.target.checked),
      }),
      label,
      description,
    ),
  Modal: ({ title, children, footer, onClose }) =>
    h(
      "section",
      { role: "dialog" },
      h("h2", null, title),
      h("button", { onClick: onClose, "aria-label": "close" }, "close"),
      children,
      footer,
    ),
  ConfirmDialog: ({
    title,
    description,
    consequences,
    confirmLabel,
    onConfirm,
    onClose,
    busy,
  }) =>
    h(
      "section",
      { role: "dialog" },
      h("h2", null, title),
      h("p", null, description),
      h(
        "ul",
        null,
        consequences?.map((x, i) => h("li", { key: i }, x)),
      ),
      h("button", { onClick: onClose }, "close"),
      h("button", { onClick: onConfirm, disabled: busy }, confirmLabel),
    ),
  EmptyState: ({ title, description, actions }) =>
    h("section", { className: "fixture-empty" }, title, description, actions),
  RealtimeStatus: ({ state }) => h("span", { "data-realtime-state": state }),
};
export function fixture(apiOverrides = {}) {
  const listeners = { auth: new Set(), invalid: new Set(), expired: new Set() };
  let auth = {
    token: "fixture-cookie",
    user: {
      id: "operator",
      tenantId: "platform",
      branchId: null,
      roles: [],
      permissions: [],
      isSuperAdmin: true,
    },
    sessionVersion: 1,
    authorizationIdentity: 1,
    authorizationRevision: 1,
  };
  let generation = 0,
    phase = 0;
  const calls = [],
    client = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
  let sequence = 0;
  const api = new Proxy(apiOverrides, {
    get(target, name) {
      return (
        target[name] ??
        (() => {
          throw new Error(`Unexpected API ${String(name)}`);
        })
      );
    },
  });
  const stubs = {
    "../auth/use-auth": { useAuth: () => auth },
    "../lib/api-error": { ApiError },
    "../lib/api": {
      api,
      ApiError,
      newIdempotencyKey: () => `fixture-key-${++sequence}`,
      onAuthExpired: (fn) => {
        listeners.expired.add(fn);
        return () => listeners.expired.delete(fn);
      },
    },
    "../lib/authentication-transition": {
      authenticationContextReady: () => phase === 0,
    },
    "../lib/authorization-session": {
      authorizationFingerprint: (user) =>
        JSON.stringify([
          user.id,
          user.isSuperAdmin,
          user.roles,
          user.permissions,
        ]),
      readAuthenticationTransition: () => [phase, undefined, generation],
      onAuthenticationTransition: (fn) => {
        listeners.auth.add(fn);
        return () => listeners.auth.delete(fn);
      },
      onAuthorizationInvalidated: (fn) => {
        listeners.invalid.add(fn);
        return () => listeners.invalid.delete(fn);
      },
    },
    "../lib/platform-query-keys": {
      invalidatePlatformTenantQueries: async () => {},
      invalidatePlatformPortfolioQueries: async () => {},
    },
    "../lib/session-query-isolation": {
      clearSessionQueryCache: () => client.clear(),
    },
    "react-i18next": {
      useTranslation: () => ({
        t: (key, options) =>
          key + (options ? ` ${Object.values(options).join(" ")}` : ""),
        i18n: { language: "en-US" },
      }),
    },
    "../ui/components": ui,
    "../ui/dialog-presence": {
      DialogPresence: ({ children }) => children,
      DialogSurface: ({ as, children, ...props }) =>
        h(as ?? "div", props, children),
    },
  };
  return {
    api,
    calls,
    client,
    stubs,
    load: (file) => loadComponent(file, stubs),
    open: async (Component, props) =>
      mount(Component, props, (child) =>
        h(QueryClientProvider, { client }, child),
      ),
    async invalidate() {
      await act(async () => {
        for (const listener of listeners.invalid) listener();
      });
    },
    async replace(view, props, patch) {
      auth = { ...auth, ...patch };
      await view.render(props);
    },
    async transition() {
      await act(async () => {
        generation++;
        phase = 1;
        for (const listener of listeners.auth) listener();
      });
    },
    async validated(view, props) {
      phase = 0;
      auth = { ...auth, authorizationRevision: auth.authorizationRevision + 1 };
      await view.render(props);
    },
    dispose() {
      client.clear();
    },
  };
}
export function findButton(view, key) {
  return [...view.element.querySelectorAll("button")].find((button) =>
    button.textContent.includes(key),
  );
}
export async function fillDetails(view) {
  const values = [
    "Synthetic Cafe",
    "Central",
    "Example Owner",
    "owner@fixture.example",
  ];
  for (const [index, element] of [
    ...view.element.querySelectorAll(".pa-form-grid input"),
  ].entries())
    await input(element, values[index]);
}
export async function submitForm(view, selector = "form") {
  await act(async () =>
    view.element
      .querySelector(selector)
      .dispatchEvent(
        new window.Event("submit", { bubbles: true, cancelable: true }),
      ),
  );
  await flush();
}
