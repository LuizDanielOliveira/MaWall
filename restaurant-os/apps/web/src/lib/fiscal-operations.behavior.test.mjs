import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCatalogWithParts } from "./locale-catalog.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const i18next = require("i18next");
const h = React.createElement;
const errors = loadComponent("lib/api-error.ts");
const stamp = "2026-10-17T12:00:00Z";
const alertReport = (alerts = []) => ({
  checkedAt: stamp,
  certificate: { validUntil: "2026-10-27T12:00:00Z", daysRemaining: 10 },
  alerts,
  truncated: false,
});
const note = (overrides = {}) => ({
  id: "note-1",
  billId: "bill-1",
  status: "AUTHORIZED",
  number: 12,
  series: 1,
  totalCents: 2000,
  authorizedAt: stamp,
  createdAt: stamp,
  cancelSecondsLeft: 900,
  environment: "HOMOLOGACAO",
  danfeUrl: "https://example.test/note",
  ...overrides,
});

function button(view, name) {
  return [...view.element.querySelectorAll("button")].find(
    (node) =>
      node.textContent === name || node.getAttribute("aria-label") === name,
  );
}
async function open(
  context,
  name,
  { api = {}, props = {}, can = () => true, locale = "pt-BR" } = {},
) {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: locale,
    resources: {
      [locale]: {
        translation: await loadCatalogWithParts(locale, ["fiscal", "settings"]),
      },
    },
    interpolation: { escapeValue: false },
  });
  const t = i18n.t.bind(i18n);
  const server = {
    listFiscalDocuments: async () => ({
      day: "2026-10-17",
      timezone: "America/Sao_Paulo",
      documents: [note()],
      totals: {},
      truncated: false,
    }),
    readFiscalAlerts: async () => alertReport(),
    listFiscalNumberVoids: async () => ({ items: [], truncated: false }),
    fiscalGestureKey: () => "void-gesture-1",
    ...api,
  };
  const Component = loadComponent(`components/settings/fiscal/${name}.tsx`, {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../../auth/permissions": { usePermissions: () => ({ can }) },
    "../../../lib/fiscal-api": server,
    "../../../lib/api-error": errors,
    "../../../ui/formatters": {
      formatCurrency: String,
      formatTime: String,
      formatDateTime: String,
    },
  })[name];
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    Component,
    {
      token: "session",
      documentId: "note-1",
      onRenewCertificate: () => {},
      ...props,
    },
    (child) => h(QueryClientProvider, { client }, child),
  );
  context.after(async () => {
    await view.unmount();
    client.clear();
  });
  return { ...view, client, t };
}
function downloads(context) {
  const blobs = [];
  const files = [];
  context.mock.method(URL, "createObjectURL", (blob) => {
    blobs.push(blob);
    return "blob:fixture";
  });
  context.mock.method(URL, "revokeObjectURL", () => {});
  context.mock.method(window.HTMLAnchorElement.prototype, "click", function () {
    files.push(this.download);
  });
  return { blobs, files };
}

test("exportacao mensal usa o mes escolhido mesmo quando o dia exibido esta vazio", async (context) => {
  const calls = [];
  const downloaded = downloads(context);
  const zip = new Blob([Uint8Array.from([80, 75, 3, 4, 0, 255])], {
    type: "application/zip",
  });
  const view = await open(context, "FiscalDocumentsDay", {
    api: {
      listFiscalDocuments: async () => ({
        day: "2026-10-17",
        documents: [],
        totals: {},
        truncated: false,
      }),
      fiscalDocumentsMonthCsv: async (month) => {
        calls.push(["csv", month]);
        return "numero;valor\r\n1;20,00\r\n";
      },
      fiscalDocumentsZip: async (month) => {
        calls.push(["zip", month]);
        return zip;
      },
    },
  });
  const month = view.element.querySelector('input[type="month"]');
  await waitFor(() => month.value === "2026-10");
  await input(month, "2026-09");
  await click(button(view, view.t("fiscal.documents.monthlyCsv")));
  await waitFor(() => downloaded.files.length === 1);
  await click(button(view, view.t("fiscal.documents.monthlyZip")));
  await waitFor(() => downloaded.files.length === 2);
  assert.deepEqual(calls, [
    ["csv", "2026-09"],
    ["zip", "2026-09"],
  ]);
  assert.deepEqual(downloaded.files, [
    "notas-fiscais-2026-09.csv",
    "notas-fiscais-2026-09.zip",
  ]);
  assert.equal(downloaded.blobs[1], zip);
  assert.equal(await downloaded.blobs[0].text(), "numero;valor\r\n1;20,00\r\n");
});

test("XML faltante explica porque nao houve download e libera retentativa", async (context) => {
  const downloaded = downloads(context);
  const view = await open(context, "FiscalDocumentsDay", {
    api: {
      fiscalDocumentsZip: async () => {
        throw new errors.ApiError("pending", 409, {
          code: "FISCAL_EXPORT_XML_PENDING",
        });
      },
    },
  });
  await waitFor(
    () => !button(view, view.t("fiscal.documents.monthlyZip")).disabled,
  );
  await click(button(view, view.t("fiscal.documents.monthlyZip")));
  await waitFor(() => view.element.querySelector('[role="alert"]'));
  assert.equal(
    view.element.querySelector('[role="alert"]').textContent,
    view.t("fiscal.errors.FISCAL_EXPORT_XML_PENDING"),
  );
  assert.equal(downloaded.files.length, 0);
  assert.equal(
    button(view, view.t("fiscal.documents.monthlyZip")).disabled,
    false,
  );
});

test("leitor da nota nao recebe cancelar ou reemitir; e-mail continua explicito", async (context) => {
  const view = await open(context, "FiscalDocumentsDay", {
    can: (permission) => permission === "bill.view",
    api: {
      listFiscalDocuments: async () => ({
        day: "2026-10-17",
        documents: [note(), note({ id: "note-2", status: "REJECTED" })],
        totals: {},
        truncated: false,
      }),
    },
  });
  await waitFor(() => view.element.querySelectorAll("tbody tr").length === 2);
  assert.equal(
    Boolean(button(view, view.t("fiscal.documents.reissue"))),
    false,
  );
  assert.equal(
    Boolean(
      button(view, view.t("fiscal.documents.cancelLeft", { minutes: 15 })),
    ),
    false,
  );
  assert.ok(button(view, view.t("fiscal.email.open")));
  assert.equal(view.element.querySelectorAll('input[type="email"]').length, 0);
});

test("notas do dia mostram revisao e motivo em texto, preservando o estado fiscal", async (context) => {
  const documents = [
    note({
      id: "legacy",
      status: "PROCESSING",
      statusCode: "FISCAL_SNAPSHOT_LEGACY_REVIEW",
      statusMessage: "Faltam os dados originais da tentativa antiga.",
    }),
    note({
      id: "period",
      status: "PENDING",
      statusCode: "FISCAL_SNAPSHOT_PERIOD_CHANGED",
    }),
    note({
      id: "invalid",
      status: "REJECTED",
      statusCode: "FISCAL_SNAPSHOT_INVALID",
    }),
    note({
      id: "issuer",
      status: "PROCESSING",
      statusCode: "FISCAL_SNAPSHOT_ISSUER_CHANGED",
    }),
    note({
      id: "sale",
      status: "PROCESSING",
      statusCode: "FISCAL_SNAPSHOT_SALE_CHANGED",
    }),
    note({
      id: "configuration",
      status: "PROCESSING",
      statusCode: "FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE",
    }),
  ];
  const view = await open(context, "FiscalDocumentsDay", {
    api: {
      listFiscalDocuments: async () => ({
        day: "2026-10-17",
        documents,
        totals: {},
      }),
    },
  });
  await waitFor(
    () => view.element.querySelectorAll("tbody tr").length === documents.length,
  );
  [...view.element.querySelectorAll("tbody tr")].forEach((row, index) => {
    const item = documents[index];
    assert.equal(row.dataset.status, item.status);
    assert.equal(
      row.querySelector(".fsc-chip").textContent,
      "Revisão necessária",
    );
    assert.ok(
      row.textContent.includes(
        item.statusMessage ?? view.t(`fiscal.errors.${item.statusCode}`),
      ),
    );
    assert.ok(row.textContent.includes(view.t("fiscal.emission.reviewHelp")));
    assert.equal(row.textContent.includes("Emitir de novo"), false);
    assert.equal(
      row.textContent.includes("Tentar após revisão"),
      ["sale", "configuration"].includes(item.id),
    );
    assert.equal(row.textContent.includes("Enviando"), false);
  });
});

for (const [status, code] of [
  ["PROCESSING", "FISCAL_SNAPSHOT_SALE_CHANGED"],
  ["REJECTED", "FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE"],
]) {
  test(`notas do dia permitem ${code} so apos confirmacao e mantem409 como revisao`, async (context) => {
    let current = note({
      status,
      statusCode: code,
      statusMessage: "Confira os dados desta tentativa.",
    });
    let attempts = 0;
    const pending = deferred();
    const view = await open(context, "FiscalDocumentsDay", {
      api: {
        listFiscalDocuments: async () => ({
          day: "2026-10-17",
          documents: [current],
          totals: {},
        }),
        reissueFiscalDocument: () => {
          attempts += 1;
          if (attempts === 1) return pending.promise;
          current = note();
          return Promise.resolve({
            outcome: "AUTHORIZED",
            current,
            billId: "bill-1",
            enabled: true,
            history: [],
          });
        },
      },
    });
    const retry = () => button(view, "Tentar após revisão");
    await waitFor(retry);
    assert.equal(attempts, 0);
    await click(retry());
    assert.equal(attempts, 0);
    assert.ok(
      view.element.textContent.includes(
        view.t("fiscal.emission.reviewRetryHint"),
      ),
    );
    assert.equal(retry().getAttribute("aria-expanded"), "true");
    await click(button(view, "Cancelar tentativa"));
    assert.equal(attempts, 0);
    assert.equal(document.activeElement, retry());
    assert.equal(Boolean(button(view, "Confirmar nova tentativa")), false);
    await click(retry());
    await click(button(view, "Confirmar nova tentativa"));
    assert.equal(attempts, 1);
    assert.equal(document.activeElement, retry());
    assert.equal(retry().disabled, true);
    await click(retry());
    assert.equal(attempts, 1);
    await act(async () =>
      pending.reject(
        new errors.ApiError("review", 409, {
          code,
          outcome: "REVIEW_REQUIRED",
          documentId: current.id,
        }),
      ),
    );
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    assert.equal(
      view.element.querySelector('[role="alert"]').textContent,
      view.t(`fiscal.errors.${code}`),
    );
    assert.equal(view.element.querySelector("tbody tr").dataset.status, status);
    assert.equal(
      view.element.querySelector(".fsc-chip").textContent,
      "Revisão necessária",
    );
    assert.equal(view.element.textContent.includes("Nota autorizada"), false);
    await waitFor(() => !retry().disabled);
    await click(retry());
    assert.equal(attempts, 1);
    await click(button(view, "Confirmar nova tentativa"));
    await waitFor(() => view.element.querySelector(".fsc-notice.is-ok"));
    await waitFor(
      () =>
        view.element.querySelector("tbody tr").dataset.status === "AUTHORIZED",
    );
    assert.equal(attempts, 2);
    assert.equal(
      view.element.querySelector(".fsc-notice.is-ok").textContent,
      "Nota autorizada. Confira o documento atualizado.",
    );
    assert.equal(Boolean(retry()), false);
  });
}

test("revisao recuperavel na lista nao libera tentativa para leitor nem nota autorizada", async (context) => {
  const current = note({
    status: "PROCESSING",
    statusCode: "FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE",
  });
  for (const [can, item] of [
    [(permission) => permission === "bill.view", current],
    [() => true, { ...current, status: "AUTHORIZED" }],
  ]) {
    const view = await open(context, "FiscalDocumentsDay", {
      can,
      api: {
        listFiscalDocuments: async () => ({
          day: "2026-10-17",
          documents: [item],
          totals: {},
        }),
      },
    });
    await waitFor(() => view.element.querySelector("tbody tr"));
    assert.equal(Boolean(button(view, "Tentar após revisão")), false);
  }
});

test("reenvio bloqueado em 409 mostra o motivo e consulta a revisao persistida", async (context) => {
  let current = note({ status: "REJECTED" });
  let attempts = 0;
  const view = await open(context, "FiscalDocumentsDay", {
    api: {
      listFiscalDocuments: async () => ({
        day: "2026-10-17",
        documents: [current],
        totals: {},
      }),
      reissueFiscalDocument: async () => {
        attempts += 1;
        current = note({
          status: "PROCESSING",
          statusCode: "FISCAL_SNAPSHOT_SALE_CHANGED",
          statusMessage: "A venda mudou desde a tentativa original.",
        });
        throw new errors.ApiError("review", 409, {
          code: current.statusCode,
          outcome: "REVIEW_REQUIRED",
          documentId: current.id,
        });
      },
    },
  });
  await waitFor(() => button(view, "Emitir de novo"));
  await click(button(view, "Emitir de novo"));
  await waitFor(() => view.element.textContent.includes("Revisão necessária"));
  assert.equal(
    view.element.querySelector('[role="alert"]').textContent,
    view.t("fiscal.errors.FISCAL_SNAPSHOT_SALE_CHANGED"),
  );
  assert.ok(view.element.textContent.includes(current.statusMessage));
  assert.equal(Boolean(button(view, "Emitir de novo")), false);
  assert.equal(attempts, 1);
  assert.equal(
    view.element.textContent.includes("Nota enviada de novo"),
    false,
  );
});

for (const outcome of [
  "PENDING_RETRY",
  "WAITING",
  "SKIPPED",
  "ALREADY_DONE",
  "REJECTED",
]) {
  test(`notas do dia nao confirmam envio para resultado ${outcome}`, async (context) => {
    const current = note({ status: "REJECTED" });
    const view = await open(context, "FiscalDocumentsDay", {
      api: {
        listFiscalDocuments: async () => ({
          day: "2026-10-17",
          documents: [current],
          totals: {},
        }),
        reissueFiscalDocument: async () => ({
          outcome,
          current,
          billId: "bill-1",
          enabled: true,
          history: [],
        }),
      },
    });
    await waitFor(() => button(view, "Emitir de novo"));
    await click(button(view, "Emitir de novo"));
    await waitFor(() => view.element.querySelector(".fsc-notice"));
    const notice = view.element.querySelector(".fsc-notice");
    assert.equal(notice.classList.contains("is-ok"), false);
    assert.equal(notice.textContent.includes("enviada de novo"), false);
    assert.equal(notice.textContent.includes("Nota autorizada"), false);
    assert.ok(notice.textContent.length > 15);
  });
}

test("409 ocupado nao confirma envio; autorizacao posterior usa o resultado real", async (context) => {
  let attempts = 0;
  let current = note({ status: "REJECTED" });
  const view = await open(context, "FiscalDocumentsDay", {
    api: {
      listFiscalDocuments: async () => ({
        day: "2026-10-17",
        documents: [current],
        totals: {},
      }),
      reissueFiscalDocument: async () => {
        attempts += 1;
        if (attempts === 1)
          throw new errors.ApiError("busy", 409, {
            code: "FISCAL_DOCUMENT_BUSY",
          });
        current = note();
        return {
          outcome: "AUTHORIZED",
          current,
          billId: "bill-1",
          enabled: true,
          history: [],
        };
      },
    },
  });
  await waitFor(() => button(view, "Emitir de novo"));
  await click(button(view, "Emitir de novo"));
  await waitFor(() => view.element.querySelector('[role="alert"]'));
  assert.equal(
    view.element.querySelector('[role="alert"]').textContent,
    view.t("fiscal.errors.FISCAL_DOCUMENT_BUSY"),
  );
  await waitFor(() => !button(view, "Emitir de novo").disabled);
  await click(button(view, "Emitir de novo"));
  await waitFor(() => view.element.querySelector(".fsc-notice.is-ok"));
  assert.equal(
    view.element.querySelector(".fsc-notice.is-ok").textContent,
    "Nota autorizada. Confira o documento atualizado.",
  );
  await waitFor(() => !button(view, "Emitir de novo"));
  assert.equal(attempts, 2);
});

test("envio de e-mail so ocorre no gesto, com destinatario informado e confirmacao de fila", async (context) => {
  const pending = deferred();
  const calls = [];
  const view = await open(context, "FiscalDocumentEmail", {
    api: {
      emailFiscalDocument: (...args) => {
        calls.push(args);
        return pending.promise;
      },
    },
  });
  assert.equal(calls.length, 0);
  await click(button(view, view.t("fiscal.email.open")));
  const field = view.element.querySelector('input[type="email"]');
  assert.equal(field.labels[0].textContent, view.t("fiscal.email.recipient"));
  await input(field, "cliente@example.test");
  await click(button(view, view.t("fiscal.email.send")));
  assert.deepEqual(calls, [["session", "note-1", ["cliente@example.test"]]]);
  assert.equal(button(view, view.t("fiscal.email.sending")).disabled, true);
  assert.equal(Boolean(view.element.querySelector('[role="status"]')), false);
  await act(async () => pending.resolve({ queued: true }));
  await waitFor(() => view.element.querySelector('[role="status"]'));
  assert.equal(
    view.element.querySelector('[role="status"]').textContent,
    view.t("fiscal.email.queued"),
  );
});

test("envio recusado exibe falha e conserva destinatario para corrigir ou tentar novamente", async (context) => {
  const view = await open(context, "FiscalDocumentEmail", {
    api: {
      emailFiscalDocument: async () => {
        throw new Error("network");
      },
    },
  });
  await click(button(view, view.t("fiscal.email.open")));
  const field = view.element.querySelector('input[type="email"]');
  await input(field, "cliente@example.test");
  await click(button(view, view.t("fiscal.email.send")));
  await waitFor(() => view.element.querySelector('[role="alert"]'));
  assert.equal(field.value, "cliente@example.test");
  assert.equal(button(view, view.t("fiscal.email.send")).disabled, false);
});

for (const locale of ["pt-BR", "en-US"]) {
  test(`alertas de certificado, pendencias e XML sao legiveis em ${locale}`, async (context) => {
    let renewals = 0;
    const codes = [
      "CERTIFICATE_EXPIRING",
      "CERTIFICATE_EXPIRED",
      "DOCUMENTS_REJECTED",
      "DOCUMENTS_REPEATEDLY_REJECTED",
      "DOCUMENTS_PENDING",
      "XML_MISSING",
      "XML_STORAGE_UNAVAILABLE",
    ];
    const view = await open(context, "FiscalAlertsCard", {
      locale,
      props: {
        onRenewCertificate: () => {
          renewals += 1;
        },
      },
      api: {
        readFiscalAlerts: async () =>
          alertReport(
            codes.map((code) => ({
              code,
              severity: "warning",
              count: 2,
              documentIds: [],
            })),
          ),
      },
    });
    await waitFor(
      () => view.element.querySelectorAll("li").length === codes.length,
    );
    assert.equal(/fiscal\.|\{\{/.test(view.element.textContent), false);
    await click(button(view, view.t("fiscal.alerts.renew")));
    assert.equal(renewals, 1);
  });
}

test("falha ao atualizar alertas nao anuncia situacao limpa com dado antigo", async (context) => {
  let requests = 0;
  const view = await open(context, "FiscalAlertsCard", {
    api: {
      readFiscalAlerts: async () => {
        if (++requests > 1) throw new Error("network");
        return alertReport();
      },
    },
  });
  await waitFor(() =>
    view.element.textContent.includes(view.t("fiscal.alerts.clear")),
  );
  await click(button(view, view.t("fiscal.alerts.refresh")));
  await waitFor(() => view.element.querySelector('[role="alert"]'));
  assert.equal(
    view.element.textContent.includes(view.t("fiscal.alerts.clear")),
    false,
  );
});

function httpClient() {
  const http = loadComponent("lib/http-contract.ts");
  return loadComponent("lib/api.ts", {
    "./config": { config: { apiUrl: "https://example.test/api" } },
    "../i18n": { __esModule: true, default: { t: (key) => key } },
    "./payment-intent-idempotency.js": {},
    "./cursor-page.js": {},
    "./auth-refresh-policy.js": {
      shouldEndSessionAfterRefreshFailure: () => false,
    },
    "./http-contract": http,
    "./api-error.ts": errors,
  });
}

test("ZIP autenticado renova a sessao uma vez e preserva todos os bytes", async (context) => {
  const api = httpClient();
  const calls = [];
  const bytes = Uint8Array.from([80, 75, 3, 4, 0, 255, 128]);
  context.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url, init]);
    if (calls.length === 1) return new Response("{}", { status: 401 });
    if (calls.length === 2)
      return new Response("{}", {
        headers: { "Content-Type": "application/json" },
      });
    return new Response(bytes, {
      headers: { "Content-Type": "application/zip" },
    });
  });
  const blob = await api.fetchBlob("/fiscal/documents.zip?month=2026-10");
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);
  assert.deepEqual(
    calls.map(([url]) => new URL(url).pathname),
    [
      "/api/fiscal/documents.zip",
      "/api/auth/refresh",
      "/api/fiscal/documents.zip",
    ],
  );
  assert.ok(calls.every(([, init]) => init.credentials === "include"));
  assert.equal(calls[0][1].cache, "no-store");
});

test("download conserva codigo de erro do servidor e limita a renovacao a uma tentativa", async (context) => {
  const api = httpClient();
  let calls = 0;
  context.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return calls === 2
      ? new Response("{}", { headers: { "Content-Type": "application/json" } })
      : new Response(JSON.stringify({ code: "FISCAL_EXPORT_XML_PENDING" }), {
          status: 401,
        });
  });
  await assert.rejects(
    api.fetchBlob("/fiscal/documents.zip?month=2026-10"),
    (error) =>
      error instanceof errors.ApiError &&
      error.payload.code === "FISCAL_EXPORT_XML_PENDING",
  );
  assert.equal(calls, 3);
});

const voided = (overrides = {}) => ({
  id: "void-1",
  year: 2026,
  series: 1,
  firstNumber: 12,
  lastNumber: 14,
  environment: "HOMOLOGACAO",
  status: "UNKNOWN",
  statusCode: null,
  statusMessage: null,
  protocol: null,
  xmlStored: false,
  createdAt: stamp,
  updatedAt: stamp,
  ...overrides,
});
function field(view, label) {
  const node = [...view.element.querySelectorAll("label")].find(
    (item) => item.textContent === label,
  );
  assert.ok(node, `campo ${label}`);
  return document.getElementById(node.htmlFor);
}
async function showVoids(view) {
  await click(view.element.querySelector("summary"));
  await waitFor(
    () =>
      view.element.querySelector("form") ||
      view.element.querySelector(".fsc-void-history"),
  );
}
async function fillVoid(view) {
  await input(field(view, view.t("fiscal.voids.first")), "12");
  await input(field(view, view.t("fiscal.voids.last")), "14");
  await input(
    field(view, view.t("fiscal.voids.reason")),
    "  Falha de numeracao conferida pelo contador  ",
  );
}

test("inutilizacao exige faixa valida, revisao e confirmacao contextual antes de enviar", async (context) => {
  const pending = deferred();
  const calls = [];
  const view = await open(context, "FiscalNumberVoids", {
    props: { canManage: true },
    api: {
      createFiscalNumberVoid: (...args) => {
        calls.push(args);
        return pending.promise;
      },
    },
  });
  assert.equal(view.element.querySelector("details").open, false);
  assert.equal(calls.length, 0);
  await showVoids(view);
  assert.equal(button(view, view.t("fiscal.voids.review")).disabled, true);
  await fillVoid(view);
  await input(field(view, view.t("fiscal.voids.last")), "11");
  assert.equal(button(view, view.t("fiscal.voids.review")).disabled, true);
  await input(field(view, view.t("fiscal.voids.last")), "14");
  await click(button(view, view.t("fiscal.voids.review")));
  assert.equal(calls.length, 0);
  assert.ok(
    view.element.textContent.includes(view.t("fiscal.voids.irreversible")),
  );
  await input(field(view, view.t("fiscal.voids.last")), "15");
  assert.equal(Boolean(button(view, view.t("fiscal.voids.confirm"))), false);
  await click(button(view, view.t("fiscal.voids.review")));
  await click(button(view, view.t("fiscal.voids.confirm")));
  assert.deepEqual(calls, [
    [
      "session",
      {
        series: 1,
        firstNumber: 12,
        lastNumber: 15,
        reason: "Falha de numeracao conferida pelo contador",
      },
      "void-gesture-1",
    ],
  ]);
  assert.equal(button(view, view.t("fiscal.voids.confirm")).disabled, true);
  assert.equal(view.element.querySelector("fieldset").disabled, true);
  await act(async () => pending.resolve(voided()));
  await waitFor(() => view.element.querySelector('[role="status"]'));
  assert.equal(
    view.element.querySelector('[role="status"]').textContent,
    view.t("fiscal.voids.result.UNKNOWN"),
  );
  assert.equal(
    view.element.textContent.includes(view.t("fiscal.voids.result.AUTHORIZED")),
    false,
  );
});

test("resultado incerto e consultado pelo identificador sem reenviar faixa", async (context) => {
  const calls = [];
  let item = voided();
  const view = await open(context, "FiscalNumberVoids", {
    props: { canManage: true },
    api: {
      listFiscalNumberVoids: async () => ({ items: [item], truncated: false }),
      createFiscalNumberVoid: async () => {
        throw new Error("nao deve reenviar");
      },
      reconcileFiscalNumberVoid: async (...args) => {
        calls.push(args);
        item = voided({
          status: "AUTHORIZED",
          protocol: "1234",
          xmlStored: true,
        });
        return item;
      },
    },
  });
  await showVoids(view);
  await waitFor(() => button(view, view.t("fiscal.voids.reconcile")));
  assert.equal(Boolean(button(view, view.t("fiscal.voids.retry"))), false);
  await click(button(view, view.t("fiscal.voids.reconcile")));
  await waitFor(() => button(view, view.t("fiscal.voids.xml")));
  assert.deepEqual(calls, [["session", "void-1"]]);
  assert.ok(
    view.element.textContent.includes(view.t("fiscal.voids.status.AUTHORIZED")),
  );
  assert.equal(Boolean(button(view, view.t("fiscal.voids.reconcile"))), false);
});

test("consulta de inutilizacao permite baixar XML arquivado sem expor gravacao ao leitor", async (context) => {
  const downloaded = downloads(context);
  const calls = [];
  const view = await open(context, "FiscalNumberVoids", {
    props: { canManage: false },
    locale: "en-US",
    api: {
      listFiscalNumberVoids: async () => ({
        items: [voided({ status: "AUTHORIZED", xmlStored: true })],
        truncated: true,
      }),
      fiscalNumberVoidXml: async (id) => {
        calls.push(id);
        return new Blob(["<inutNFe>fixture</inutNFe>"], {
          type: "application/xml",
        });
      },
    },
  });
  await showVoids(view);
  await waitFor(() => button(view, view.t("fiscal.voids.xml")));
  assert.equal(view.element.querySelector("form"), null);
  assert.equal(Boolean(button(view, view.t("fiscal.voids.reconcile"))), false);
  assert.equal(/fiscal\.|\{\{/.test(view.element.textContent), false);
  await click(button(view, view.t("fiscal.voids.xml")));
  await waitFor(() => downloaded.files.length === 1);
  assert.deepEqual(calls, ["void-1"]);
  assert.deepEqual(downloaded.files, ["inutilizacao-void-1.xml"]);
  assert.equal(await downloaded.blobs[0].text(), "<inutNFe>fixture</inutNFe>");
});

test("faixa recusada exige nova confirmacao e reenvia apenas o registro original", async (context) => {
  const calls = [];
  let item = voided({ status: "REJECTED" });
  const view = await open(context, "FiscalNumberVoids", {
    props: { canManage: true },
    api: {
      listFiscalNumberVoids: async () => ({ items: [item], truncated: false }),
      retryFiscalNumberVoid: async (...args) => {
        calls.push(args);
        item = voided({ status: "PROCESSING" });
        return item;
      },
    },
  });
  await showVoids(view);
  await waitFor(() => button(view, view.t("fiscal.voids.retry")));
  await click(button(view, view.t("fiscal.voids.retry")));
  assert.equal(calls.length, 0);
  const confirmation = view.element.querySelector(
    '[aria-label="Conferir novo envio da faixa recusada"]',
  );
  assert.ok(
    confirmation.textContent.includes(view.t("fiscal.voids.irreversible")),
  );
  assert.ok(
    confirmation.textContent.includes(view.t("fiscal.voids.retryHint")),
  );
  await click(button(view, view.t("fiscal.voids.retryConfirm")));
  await waitFor(() => view.element.querySelector('[role="status"]'));
  assert.deepEqual(calls, [["session", "void-1"]]);
  assert.equal(
    view.element.querySelector('[role="status"]').textContent,
    view.t("fiscal.voids.result.PROCESSING"),
  );
});
