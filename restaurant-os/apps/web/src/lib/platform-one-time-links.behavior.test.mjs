import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";

/*
 * LINK DE USO UNICO NAO MORA EM CACHE DO REACT QUERY — executado (auditoria
 * de testes, item 12, fase 2, continuacao).
 *
 * O convite do dono novo (`api.provisionTenant`) e o link de recuperacao
 * emitido pela plataforma (`api.platformPasswordResetLink`) carregam o
 * segredo. Dentro de uma `useMutation`/`useQuery`, o resultado fica no cache
 * do cliente (mutation cache, devtools, persistencia) muito depois de a
 * gaveta fechar. `identity-action-security-contract` procurava o nome do
 * metodo a ate 120 caracteres de um `mutationFn:` no texto da pagina.
 *
 * Aqui a pagina REAL do console e renderizada como super admin; cada
 * `mutationFn` e cada `queryFn` que ela registra e executada com uma api que
 * so anota o metodo alcancado. Nenhuma pode chegar aos dois emissores de
 * link — e as que chegam provam que a execucao e real.
 */
const h = React.createElement;
const nothing = () => null;
const field = ({ children }) => h("div", null, children);
const idle = {
  data: undefined,
  isError: false,
  isLoading: false,
  isSuccess: false,
  dataUpdatedAt: 0,
  errorUpdatedAt: 0,
};
const mutations = [];
const queries = [];
const reached = [];
const api = new Proxy(
  {},
  {
    get:
      (_, name) =>
      (..._args) => {
        reached.push(String(name));
        return Promise.resolve({});
      },
  },
);

const { PlatformAccountsPage } = await loadCompiledFixture(
  new URL("../pages/PlatformAccountsPage.tsx", import.meta.url),
  {
    overrides: {
      "@tanstack/react-query": {
        useQuery: (options) => {
          queries.push(options);
          return idle;
        },
        useQueries: ({ queries: list = [] } = {}) => {
          queries.push(...list);
          return list.map(() => idle);
        },
        useMutation: (options) => {
          mutations.push(options);
          return {
            mutate() {},
            mutateAsync: async () => {},
            isPending: false,
            error: null,
            reset() {},
          };
        },
        useQueryClient: () => ({ invalidateQueries() {} }),
      },
      "../auth/use-auth": {
        useAuth: () => ({
          token: "fixture-only",
          user: { id: "operator", name: "Operator", isSuperAdmin: true },
        }),
      },
      "../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => ({ releaseCapabilities: {} }),
      },
      "../lib/effective-feature-flags": {
        releaseCapabilityQueryPolicy: () => "mount",
      },
      "../lib/api": { api, ApiError: class extends Error {} },
      "../lib/config": { config: { apiUrl: "http://fixture.invalid" } },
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
        RealtimeStatus: ({ label }) => h("span", null, label),
        MetricCard: ({ value }) => h("div", null, value),
        Skeleton: () => h("span", null),
        EmptyState: ({ title }) => h("div", null, title),
        useToast: () => ({ success() {}, danger() {}, error() {} }),
      },
    },
  },
);

const LINK_ISSUERS = ["provisionTenant", "platformPasswordResetLink"];
// Qualquer campo pedido pelo argumento existe e e texto.
const anyArgument = new Proxy(
  {},
  { get: (_, key) => (key === "then" ? undefined : "fixture") },
);

test("nenhuma mutacao ou leitura do React Query do console emite link de uso unico", async (t) => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { pathname: "/platform" } },
  });
  t.after(() => {
    if (previousWindow)
      Object.defineProperty(globalThis, "window", previousWindow);
    else delete globalThis.window;
  });
  renderToStaticMarkup(h(PlatformAccountsPage));
  assert.ok(mutations.length >= 4, "a pagina registrou suas mutacoes");
  assert.ok(queries.length >= 4, "a pagina registrou suas leituras");

  for (const options of mutations) {
    await Promise.resolve()
      .then(() => options.mutationFn?.(anyArgument))
      .catch(() => {});
  }
  const fromMutations = new Set(reached);
  for (const options of queries) {
    await Promise.resolve()
      .then(() =>
        options.queryFn?.({
          queryKey: options.queryKey,
          signal: new AbortController().signal,
          pageParam: undefined,
          meta: undefined,
        }),
      )
      .catch(() => {});
  }

  // Prova de que a execucao e real: as mutacoes comuns chegaram a api.
  for (const method of [
    "platformSetUserPassword",
    "platformUpdateEmail",
    "impersonate",
  ])
    assert.ok(fromMutations.has(method), `mutacao ${method} executou`);
  for (const issuer of LINK_ISSUERS)
    assert.equal(
      reached.includes(issuer),
      false,
      `${issuer} nao pode passar pelo React Query`,
    );
});
