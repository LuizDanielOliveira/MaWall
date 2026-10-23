import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;

function language(locale) {
  const { default: catalog } = loadComponent(
    `i18n/locales/parts/${locale}.fiscal.ts`,
  );
  const t = (key, values = {}) => {
    const value = key.split(".").reduce((item, part) => item?.[part], catalog);
    return typeof value === "string"
      ? value.replace(/\{\{(\w+)\}\}/g, (_match, name) =>
          String(values[name] ?? ""),
        )
      : key;
  };
  return { t, stub: { useTranslation: () => ({ t }) } };
}

function clipboard(context, value) {
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value });
  context.after(() => {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else delete navigator.clipboard;
  });
}

function readiness(environment = "HOMOLOGACAO", state = "ENABLED") {
  return {
    state,
    cadastroComplete: true,
    blockers: [],
    profile: {
      exists: true,
      sefazEnvironment: environment,
      missingFields: [],
      certificateValidUntil: null,
      issuanceEnabledAt: null,
    },
    products: {
      active: 2,
      covered: 2,
      missingCount: 0,
      missing: [],
      truncated: false,
    },
    categories: { total: 1, withCodes: 1, toConfirm: 0 },
  };
}

for (const locale of ["pt-BR", "en-US"]) {
  test(`${locale}: tax blockers identify product overrides and fee fields even when no base code is missing`, async (context) => {
    const { t, stub } = language(locale);
    const { FiscalStatusCard } = loadComponent(
      "components/settings/fiscal/FiscalStatusCard.tsx",
      {
        "react-i18next": stub,
        "../../../ui/formatters": { formatDate: (value) => String(value) },
        "../../../lib/fiscal-api": { FISCAL_CODE_FIELDS: [] },
        "../../../ui/components/RollingNumber": {
          RollingNumber: ({ value }) => h("span", null, value),
        },
      },
    );
    const fiscal = readiness("HOMOLOGACAO", "NOT_ENABLED");
    fiscal.cadastroComplete = false;
    fiscal.products.active = 42;
    fiscal.products.covered = 0;
    fiscal.blockers = [
      {
        code: "TAX_CONFIGURATION_INVALID",
        owner: "BRANCH",
        count: 43,
        truncated: true,
        products: Array.from({ length: 40 }, (_, index) => ({
          productId: `product-${index}`,
          name: index === 0 ? "Prato com exceção" : `Produto ${index}`,
          issues: [
            { field: "icmsBaseReduction", reason: "TAX_PARAMETER_REQUIRED" },
          ],
        })),
        lines: [
          {
            line: "SERVICE_FEE",
            issues: [{ field: "pisCst", reason: "TAX_PARAMETER_REQUIRED" }],
          },
        ],
      },
    ];
    const targets = [];
    const view = await mount(FiscalStatusCard, {
      readiness: fiscal,
      onResolve: (target) => targets.push(target),
      onOpenCategory() {},
    });
    context.after(() => view.unmount());
    const disclosure = [...view.element.querySelectorAll("button")].find(
      (button) =>
        button.textContent.includes(
          t("fiscal.tax.affectedRecords", { count: 43 }),
        ),
    );
    assert.equal(disclosure.getAttribute("aria-expanded"), "false");
    assert.equal(view.element.textContent.includes("Prato com exceção"), false);
    await click(disclosure);
    assert.equal(disclosure.getAttribute("aria-expanded"), "true");
    const details = document.getElementById(
      disclosure.getAttribute("aria-controls"),
    );
    assert.ok(details.textContent.includes("Prato com exceção"));
    assert.ok(
      details.textContent.includes(t("fiscal.fields.icmsBaseReduction")),
    );
    assert.ok(details.textContent.includes(t("fiscal.tax.openProductHint")));
    assert.ok(
      details.textContent.includes(t("fiscal.profile.lines.SERVICE_FEE")),
    );
    assert.ok(details.textContent.includes(t("fiscal.fields.pisCst")));
    assert.equal(details.querySelectorAll("strong").length, 13);
    assert.ok(
      details.textContent.includes(t("fiscal.tax.moreRecords", { count: 30 })),
    );
    assert.equal(details.textContent.includes("Produto 12"), false);
    await click(details.querySelector("button"));
    assert.deepEqual(targets, ["lines"]);
    assert.doesNotMatch(details.textContent, /fiscal\.(tax|fields|profile)\./);
  });
}

for (const locale of ["pt-BR", "en-US"]) {
  test(`${locale}: preparation guide copies only its static accountant request and explains the real rehearsal`, async (context) => {
    const { t, stub } = language(locale);
    const copied = [];
    clipboard(context, {
      writeText: async (value) => {
        copied.push(value);
      },
    });
    const { FiscalBeforeStart } = loadComponent(
      "components/settings/fiscal/FiscalBeforeStart.tsx",
      { "react-i18next": stub },
    );
    const view = await mount(FiscalBeforeStart);
    context.after(() => view.unmount());
    const details = view.element.querySelector("details");
    assert.equal(details.open, false, "the checklist starts compact");
    await click(details.querySelector("summary"));
    await click(
      [...view.element.querySelectorAll("button")].find(
        (button) => button.textContent === t("fiscal.setup.beforeStart.copy"),
      ),
    );
    await waitFor(
      () =>
        copied.length === 1 && view.element.querySelector('[role="status"]'),
    );
    assert.deepEqual(copied, [t("fiscal.setup.beforeStart.request")]);
    assert.equal(
      view.element.querySelector('[role="status"]').textContent,
      t("fiscal.setup.beforeStart.copied"),
    );
    assert.doesNotMatch(copied[0], /\b\d{11,14}\b|FOCUS_NFE|token=|password=/);
    assert.match(copied[0], /CSC/);
    assert.match(copied[0], /SEFAZ/);
    assert.equal(
      view.element.querySelector("a").href,
      "https://portal.fazenda.sp.gov.br/servicos/nfce/",
    );
    assert.ok(view.element.textContent.includes(t("fiscal.setup.testHint")));
    assert.ok(
      view.element.textContent.includes(
        t("fiscal.setup.beforeStart.responsibilities"),
      ),
    );
    assert.doesNotMatch(view.element.textContent, /fiscal\.setup\./);
  });
}

for (const reason of ["denied", "unavailable"]) {
  test(`clipboard ${reason}: offers selected read-only text without claiming it was copied`, async (context) => {
    const { t, stub } = language("pt-BR");
    clipboard(
      context,
      reason === "denied"
        ? {
            writeText: async () => {
              throw new Error("NotAllowedError");
            },
          }
        : undefined,
    );
    const { FiscalBeforeStart } = loadComponent(
      "components/settings/fiscal/FiscalBeforeStart.tsx",
      { "react-i18next": stub },
    );
    const view = await mount(FiscalBeforeStart);
    context.after(() => view.unmount());
    await click(view.element.querySelector("summary"));
    await click(view.element.querySelector("button"));
    await waitFor(() => view.element.querySelector("textarea"));
    const area = view.element.querySelector("textarea");
    assert.equal(area.readOnly, true);
    assert.equal(area.value, t("fiscal.setup.beforeStart.request"));
    assert.equal(document.activeElement, area);
    assert.equal(area.selectionStart, 0);
    assert.equal(area.selectionEnd, area.value.length);
    assert.equal(
      view.element.querySelector('[role="status"]').textContent,
      t("fiscal.setup.beforeStart.manualHint"),
    );
    assert.ok(
      !view.element.textContent.includes(t("fiscal.setup.beforeStart.copied")),
    );
  });
}

for (const environment of ["HOMOLOGACAO", "PRODUCAO"]) {
  test(`${environment}: status and enable result identify the actual environment without promising every sale is authorized`, async (context) => {
    const { t, stub } = language("pt-BR");
    const { FiscalStatusCard } = loadComponent(
      "components/settings/fiscal/FiscalStatusCard.tsx",
      {
        "react-i18next": stub,
        "../../../ui/formatters": { formatDate: (value) => String(value) },
        "../../../lib/fiscal-api": { FISCAL_CODE_FIELDS: [] },
        "../../../ui/components/RollingNumber": {
          RollingNumber: ({ value }) => h("span", null, value),
        },
      },
    );
    const status = await mount(FiscalStatusCard, {
      readiness: readiness(environment),
      onResolve: () => {},
      onOpenCategory: () => {},
    });
    context.after(() => status.unmount());
    assert.ok(
      status.element.textContent.includes(
        t(`fiscal.state.environment.${environment}`),
      ),
    );
    assert.equal(
      status.element.textContent.includes(
        t("fiscal.state.homologationWarning"),
      ),
      environment === "HOMOLOGACAO",
    );
    assert.doesNotMatch(
      status.element.textContent,
      /Toda venda|vende normalmente sem nota/,
    );

    const calls = [];
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { retry: false, gcTime: Infinity },
      },
    });
    const { FiscalActivationCard } = loadComponent(
      "components/settings/fiscal/FiscalActivationCard.tsx",
      {
        "react-i18next": stub,
        "../sections/TopicHelp": { TopicHelp: () => null },
        "../../../ui/formatters": { formatDateTime: (value) => String(value) },
        "../../../lib/fiscal-api": {
          FISCAL_CODE_FIELDS: [],
          fiscalGestureKey: () => "test-gesture",
          enableFiscalIssuance: async () => {
            calls.push("enable");
            return readiness(environment);
          },
        },
      },
    );
    const props = {
      token: "test-session",
      canManage: true,
      mode: "activate",
      readiness: readiness(environment, "NOT_ENABLED"),
    };
    const activation = await mount(FiscalActivationCard, props, (child) =>
      h(QueryClientProvider, { client }, child),
    );
    context.after(async () => {
      await activation.unmount();
      client.clear();
    });
    const enable = () =>
      activation.element.querySelector(".fsc-activation__switch button");
    assert.equal(enable().disabled, true);
    assert.ok(
      activation.element.textContent.includes(t("fiscal.activation.notReady")),
    );
    await click(enable());
    assert.deepEqual(calls, [], "a blocked setup cannot enable issuance");
    await activation.render({
      ...props,
      readiness: readiness(environment, "READY_TO_ENABLE"),
    });
    assert.equal(enable().disabled, false);
    assert.ok(
      !activation.element.textContent.includes(t("fiscal.activation.notReady")),
      "resolved blockers no longer show the blocked-setup instruction",
    );
    assert.ok(
      enable().textContent.includes(
        t(`fiscal.state.environment.${environment}`),
      ),
    );
    await click(enable());
    await waitFor(() =>
      activation.element.querySelector('.fsc-notice[role="status"]'),
    );
    assert.deepEqual(calls, ["enable"]);
    assert.equal(
      activation.element.querySelector('.fsc-notice[role="status"]')
        .textContent,
      t(
        environment === "HOMOLOGACAO"
          ? "fiscal.activation.enabledTest"
          : "fiscal.activation.enabled",
      ),
    );
  });
}

for (const locale of ["pt-BR", "en-US"]) {
  test(`${locale}: delivery recipient alert shows actionable guidance without exposing sampled bill IDs`, async (context) => {
    const { t, stub } = language(locale);
    const { FiscalAlertsCard } = loadComponent(
      "components/settings/fiscal/FiscalAlertsCard.tsx",
      {
        "react-i18next": stub,
        "../../../lib/fiscal-api": { readFiscalAlerts: async () => null },
        "../../../ui/formatters": { formatDateTime: () => "17/10/2026" },
        "@tanstack/react-query": {
          useQuery: () => ({
            data: {
              checkedAt: "2026-10-17T12:00:00Z",
              certificate: null,
              truncated: false,
              alerts: [
                {
                  code: "DELIVERY_AWAITS_RECIPIENT",
                  severity: "warning",
                  count: 3,
                  documentIds: [],
                  billIds: ["private-bill-uuid"],
                },
              ],
            },
            isFetching: false,
            isError: false,
          }),
        },
      },
    );
    const view = await mount(FiscalAlertsCard, {
      token: "test-session",
      onRenewCertificate: () => {},
    });
    context.after(() => view.unmount());
    assert.ok(
      view.element.textContent.includes(
        t("fiscal.alerts.codes.DELIVERY_AWAITS_RECIPIENT", { count: 3 }),
      ),
    );
    assert.ok(
      view.element.textContent.includes(
        t("fiscal.alerts.hints.DELIVERY_AWAITS_RECIPIENT"),
      ),
    );
    assert.doesNotMatch(
      view.element.textContent,
      /private-bill-uuid|fiscal\.alerts\./,
    );
    assert.equal(
      view.element.querySelectorAll(
        ".fsc-alerts__item a, .fsc-alerts__item button",
      ).length,
      0,
    );
  });
}

test("DANFE rehearsal preserves the complete 15- or 17-digit authorization protocol", async (context) => {
  const { t, stub } = language("pt-BR");
  const { NfceDanfeDocument } = loadComponent(
    "components/settings/fiscal/NfceDanfeDocument.tsx",
    {
      "react-i18next": stub,
      "../../documents/documents.utils": {
        formatDateTime: String,
        formatMoney: String,
      },
      "../storefront/store-qr": { useStoreQr: () => null },
    },
  );
  const envelope = {
    branch: { currency: "BRL", timezone: "America/Sao_Paulo" },
    data: {
      emitter: {
        legalName: "Estabelecimento de teste",
        cnpj: "11222333000181",
        stateRegistration: null,
        address: "Rua de teste, 1",
        city: "São Paulo",
      },
      items: [],
      itemCount: 0,
      grossCents: 0,
      discountCents: 0,
      otherCents: 0,
      totalCents: 0,
      payments: [],
      changeCents: 0,
      consumer: null,
      number: 1,
      series: 1,
      issuedAt: "2026-10-17T12:00:00Z",
      accessKeyGroups: "chave de teste",
      protocol: "135260000000001",
      authorizedAt: "2026-10-17T12:00:00Z",
      consultUrl: null,
      qrCodeUrl: null,
      environment: "HOMOLOGACAO",
      contingency: false,
      approximateTaxesCents: null,
    },
  };
  const view = await mount(NfceDanfeDocument, { envelope });
  context.after(() => view.unmount());
  assert.ok(
    view.element.textContent.includes(
      t("fiscal.danfe.protocol", { protocol: "135260000000001" }),
    ),
  );
  await view.render({
    envelope: {
      ...envelope,
      data: { ...envelope.data, protocol: "13526000000000001" },
    },
  });
  assert.ok(
    view.element.textContent.includes(
      t("fiscal.danfe.protocol", { protocol: "13526000000000001" }),
    ),
  );
  assert.ok(view.element.textContent.includes(t("fiscal.danfe.homologation")));
});
