import assert from "node:assert/strict";
import { createRequire } from "node:module";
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
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: window.localStorage,
});
const device = loadComponent("components/settings/fiscal/nfce-device.ts");
const apiError = loadComponent("lib/api-error.ts");
const t = (key, values) =>
  values?.number
    ? `${key} ${values.number}`
    : values?.link
      ? `${key} ${values.link}`
      : key;

function documentView(overrides = {}) {
  return {
    id: "note-1",
    billId: "bill-1",
    status: "AUTHORIZED",
    number: 12,
    environment: "HOMOLOGACAO",
    recipient: null,
    xmlStored: true,
    danfeUrl: "https://example.test/danfe/1",
    qrCodeUrl: "https://example.test/qr/1",
    ...overrides,
  };
}
const bill = (current = null, enabled = true) => ({
  billId: "bill-1",
  enabled,
  current,
  history: [],
});
function printStub(props) {
  return h(
    "button",
    {
      type: "button",
      "data-auto-open": String(Boolean(props.autoOpen)),
      "data-document": props.reference.id,
      onClick: () => props.onClosed?.({ impresso: false }),
    },
    props.label,
  );
}
function stubs(api, extra = {}) {
  return {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../../auth/use-auth": { useAuth: () => ({ token: "session" }) },
    "../../../auth/permissions": {
      usePermissions: () => ({ can: () => true }),
    },
    "../../../lib/api-error": apiError,
    "../../../lib/fiscal-api": api,
    "../../documents/PrintButton": { PrintButton: printStub },
    "../storefront/store-qr": {
      useStoreQr: (url) => (url ? "data:image/png;base64,fixture" : null),
    },
    ...extra,
  };
}
function button(view, name) {
  return [...view.element.querySelectorAll("button")].find(
    (node) => node.textContent === name,
  );
}
async function strip(
  context,
  {
    current = null,
    enabled = true,
    status = "OPEN",
    api = {},
    extra = {},
    props = {},
  } = {},
) {
  localStorage.clear();
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const calls = [];
  const server = {
    readBillFiscalDocument: async () => bill(current, enabled),
    fiscalGestureKey: () => "gesture-1",
    recordFiscalRecipient: async (...args) => {
      calls.push(args);
      return bill(
        documentView({
          status: "PENDING",
          recipient: { kind: "CPF", display: "***.***.***-25" },
        }),
      );
    },
    reissueFiscalDocument: async (...args) => {
      calls.push(args);
      return { outcome: "PENDING_RETRY", ...bill(current, enabled) };
    },
    ...api,
  };
  const { FiscalBillStrip } = loadComponent(
    "components/settings/fiscal/FiscalBillStrip.tsx",
    stubs(server, extra),
  );
  const view = await mount(
    FiscalBillStrip,
    { billId: "bill-1", billStatus: status, ...props },
    (child) => h(QueryClientProvider, { client }, child),
  );
  context.after(async () => {
    await view.unmount();
    client.clear();
    localStorage.clear();
  });
  await flush();
  return { ...view, calls, client };
}

test("erro ao consultar a nota aparece e permite tentar novamente", async (context) => {
  let attempts = 0;
  const view = await strip(context, {
    status: "CLOSED",
    api: {
      readBillFiscalDocument: async () => {
        if (++attempts === 1) throw new Error("network");
        return bill(documentView());
      },
    },
  });
  await waitFor(() => view.element.querySelector('[role="alert"]'));
  await click(button(view, "fiscal.bill.retry"));
  await waitFor(() => view.element.querySelector('[data-document="note-1"]'));
  assert.equal(attempts, 2);
  assert.equal(view.element.querySelector('[role="alert"]'), null);
});

test("leitor da conta aberta nao recebe o formulario de alterar destinatario", async (context) => {
  const view = await strip(context, {
    extra: {
      "../../../auth/permissions": {
        usePermissions: () => ({
          can: (permission) => permission === "bill.view",
        }),
      },
    },
  });
  await waitFor(() => view.client.getQueryData(["fiscal", "bill", "bill-1"]));
  assert.equal(view.element.querySelector("form"), null);
  assert.equal(view.calls.length, 0);
});

test("quadro fiscal desligado ou conta cancelada nao oferece controles", async (context) => {
  const view = await strip(context, { enabled: false });
  assert.equal(view.element.textContent, "");
  await view.render({ billId: "bill-1", billStatus: "CANCELLED" });
  assert.equal(view.element.textContent, "");
});

test("CPF invalido fica no campo; CPF valido e normalizado e so salva a resposta do servidor", async (context) => {
  const saved = deferred();
  const calls = [];
  const view = await strip(context, {
    api: {
      recordFiscalRecipient: (...args) => {
        calls.push(args);
        return saved.promise;
      },
    },
  });
  const field = view.element.querySelector("input[inputmode=numeric]");
  assert.equal(
    document.getElementById(field.id).labels[0].textContent,
    "fiscal.bill.recipientLabel",
  );
  await input(field, "111.111.111-11");
  await click(button(view, "fiscal.bill.recipientSave"));
  assert.equal(calls.length, 0);
  assert.equal(field.getAttribute("aria-invalid"), "true");
  await input(field, "529.982.247-25");
  await click(button(view, "fiscal.bill.recipientSave"));
  assert.deepEqual(calls, [["session", "bill-1", "52998224725", "gesture-1"]]);
  assert.equal(button(view, "fiscal.bill.recipientSave").disabled, true);
  assert.equal(
    view.element.textContent.includes("fiscal.bill.recipientSaved"),
    false,
  );
  await act(async () =>
    saved.resolve(
      bill(
        documentView({
          status: "PENDING",
          recipient: { kind: "CPF", display: "***.***.***-25" },
        }),
      ),
    ),
  );
  await waitFor(() =>
    view.element.textContent.includes("fiscal.bill.recipientSaved"),
  );
  assert.equal(field.value, "");
});

test("nota autorizada mostra QR, link e WhatsApp; a previa automatica so e oferecida uma vez", async (context) => {
  const current = documentView();
  const view = await strip(context, { status: "CLOSED", current });
  assert.ok(view.element.querySelector('img[alt="fiscal.danfe.qrAlt"]'));
  const links = [...view.element.querySelectorAll("a")];
  assert.equal(
    links.find((node) => node.textContent === "fiscal.bill.open").href,
    current.danfeUrl,
  );
  const whatsapp = new URL(
    links.find((node) => node.textContent === "fiscal.bill.whatsapp").href,
  );
  assert.equal(
    whatsapp.searchParams.get("text"),
    `fiscal.bill.whatsappText ${current.danfeUrl}`,
  );
  assert.equal(button(view, "fiscal.bill.print").dataset.autoOpen, "true");
  assert.equal(device.alreadyPrintedHere(current.id), false);
  await act(async () =>
    view.client.setQueryData(
      ["fiscal", "bill", "bill-1"],
      bill({ ...current }),
    ),
  );
  assert.equal(
    view.element.querySelectorAll('[data-auto-open="true"]').length,
    1,
  );
});

test("nota recusada permite reenviar; denegada nao oferece a mesma acao", async (context) => {
  const view = await strip(context, {
    status: "CLOSED",
    current: documentView({
      status: "REJECTED",
      statusMessage: "Codigo fiscal recusado",
    }),
  });
  assert.ok(
    view.element
      .querySelector('[role="alert"]')
      .textContent.includes("Codigo fiscal recusado"),
  );
  await click(button(view, "fiscal.bill.reissue"));
  assert.deepEqual(view.calls, [["session", "bill-1"]]);
  await waitFor(() =>
    view.element.textContent.includes("fiscal.emission.pending"),
  );
  await act(async () =>
    view.client.setQueryData(
      ["fiscal", "bill", "bill-1"],
      bill(documentView({ status: "DENIED" })),
    ),
  );
  await waitFor(() => !button(view, "fiscal.bill.reissue"));
});

for (const [status, code] of [
  ["PROCESSING", "FISCAL_SNAPSHOT_LEGACY_REVIEW"],
  ["PENDING", "FISCAL_SNAPSHOT_PERIOD_CHANGED"],
  ["REJECTED", "FISCAL_SNAPSHOT_INVALID"],
  ["PROCESSING", "FISCAL_SNAPSHOT_ISSUER_CHANGED"],
]) {
  test(`revisao ${code} persiste em ${status} sem prometer envio ou oferecer reenvio`, async (context) => {
    const message = "Confira os dados originais com o responsável fiscal.";
    const view = await strip(context, {
      status: "CLOSED",
      current: documentView({
        status,
        statusCode: code,
        statusMessage: message,
      }),
    });
    assert.equal(
      view.element.querySelector("section").dataset.fiscalStatus,
      status,
    );
    const notice = view.element.querySelector('[role="status"]');
    assert.ok(notice.textContent.includes("fiscal.emission.reviewTitle"));
    assert.ok(notice.textContent.includes(message));
    assert.ok(notice.textContent.includes("fiscal.emission.reviewHelp"));
    assert.equal(
      view.element.textContent.includes("fiscal.bill.issuing"),
      false,
    );
    assert.equal(
      view.element.textContent.includes("fiscal.bill.status.REJECTED"),
      false,
    );
    assert.equal(Boolean(button(view, "fiscal.bill.reissue")), false);
    assert.equal(Boolean(button(view, "fiscal.emission.reviewRetry")), false);
    assert.equal(Boolean(button(view, "fiscal.bill.print")), false);
    assert.equal(view.calls.length, 0);
  });
}

for (const [status, code] of [
  ["PENDING", "FISCAL_SNAPSHOT_SALE_CHANGED"],
  ["PROCESSING", "FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE"],
]) {
  test(`revisao ${code} exige gesto confirmado e conserva pendencia ate resposta autoritativa`, async (context) => {
    let current = documentView({
      status,
      statusCode: code,
      statusMessage: "Confira esta tentativa antes de continuar.",
    });
    let attempts = 0;
    const pending = deferred();
    const view = await strip(context, {
      status: "CLOSED",
      api: {
        readBillFiscalDocument: async () => bill(current),
        reissueFiscalDocument: () => {
          attempts += 1;
          if (attempts === 1) return pending.promise;
          current = documentView();
          return Promise.resolve({ outcome: "AUTHORIZED", ...bill(current) });
        },
      },
    });
    const retry = () => button(view, "fiscal.emission.reviewRetry");
    assert.ok(view.element.textContent.includes("fiscal.emission.reviewTitle"));
    assert.equal(attempts, 0);
    await click(retry());
    assert.equal(attempts, 0);
    assert.equal(retry().getAttribute("aria-expanded"), "true");
    assert.ok(
      view.element.textContent.includes("fiscal.emission.reviewRetryHint"),
    );
    await click(button(view, "fiscal.emission.reviewRetryCancel"));
    assert.equal(attempts, 0);
    assert.equal(document.activeElement, retry());
    assert.equal(
      Boolean(button(view, "fiscal.emission.reviewRetryConfirm")),
      false,
    );
    await click(retry());
    await click(button(view, "fiscal.emission.reviewRetryConfirm"));
    assert.equal(attempts, 1);
    assert.equal(document.activeElement, retry());
    assert.equal(retry().disabled, true);
    await click(retry());
    assert.equal(attempts, 1);
    await act(async () =>
      pending.reject(
        new apiError.ApiError("review", 409, {
          code,
          outcome: "REVIEW_REQUIRED",
          documentId: current.id,
        }),
      ),
    );
    await waitFor(() =>
      view.element.querySelector('.fbs__notice[role="alert"]'),
    );
    assert.equal(
      view.element.querySelector("section").dataset.fiscalStatus,
      status,
    );
    assert.ok(view.element.textContent.includes(current.statusMessage));
    assert.ok(view.element.textContent.includes("fiscal.emission.reviewTitle"));
    assert.equal(
      view.element.textContent.includes("fiscal.emission.authorized"),
      false,
    );
    await waitFor(() => !retry().disabled);
    await click(retry());
    assert.equal(attempts, 1);
    await click(button(view, "fiscal.emission.reviewRetryConfirm"));
    await waitFor(() =>
      view.element.textContent.includes("fiscal.emission.authorized"),
    );
    assert.equal(attempts, 2);
    assert.equal(
      view.element.querySelector("section").dataset.fiscalStatus,
      "AUTHORIZED",
    );
    assert.equal(Boolean(retry()), false);
    assert.equal(
      view.element.textContent.includes("fiscal.emission.reviewTitle"),
      false,
    );
  });
}

test("revisao recuperavel nao oferece tentativa para leitor nem para nota autorizada", async (context) => {
  const current = documentView({
    status: "PROCESSING",
    statusCode: "FISCAL_SNAPSHOT_SALE_CHANGED",
  });
  const reader = await strip(context, {
    status: "CLOSED",
    current,
    extra: {
      "../../../auth/permissions": {
        usePermissions: () => ({
          can: (permission) => permission === "bill.view",
        }),
      },
    },
  });
  assert.equal(Boolean(button(reader, "fiscal.emission.reviewRetry")), false);
  assert.equal(reader.calls.length, 0);
  const authorized = await strip(context, {
    status: "CLOSED",
    current: { ...current, status: "AUTHORIZED" },
  });
  assert.equal(
    Boolean(button(authorized, "fiscal.emission.reviewRetry")),
    false,
  );
  assert.equal(authorized.calls.length, 0);
});

test("409 de revisao atualiza a nota e remove o reenvio sem confirmar emissao", async (context) => {
  let current = documentView({ status: "REJECTED" });
  let attempts = 0;
  const view = await strip(context, {
    status: "CLOSED",
    api: {
      readBillFiscalDocument: async () => bill(current),
      reissueFiscalDocument: async () => {
        attempts += 1;
        current = documentView({
          status: "PROCESSING",
          statusCode: "FISCAL_SNAPSHOT_ISSUER_CHANGED",
          statusMessage: "O emitente desta tentativa precisa de revisão.",
        });
        throw new apiError.ApiError("review", 409, {
          outcome: "REVIEW_REQUIRED",
          code: current.statusCode,
          documentId: current.id,
        });
      },
    },
  });
  await click(button(view, "fiscal.bill.reissue"));
  await waitFor(() =>
    view.element.textContent.includes("fiscal.emission.reviewTitle"),
  );
  assert.equal(attempts, 1);
  assert.equal(
    view.element.querySelector("section").dataset.fiscalStatus,
    "PROCESSING",
  );
  assert.equal(
    view.element.querySelector(".fbs__notice").getAttribute("role"),
    "alert",
  );
  assert.ok(view.element.textContent.includes(current.statusMessage));
  assert.equal(Boolean(button(view, "fiscal.bill.reissue")), false);
  assert.equal(
    view.element.textContent.includes("fiscal.emission.authorized"),
    false,
  );
});

test("reenvio pendente bloqueia toque repetido e so confirma a autorizacao real", async (context) => {
  let current = documentView({ status: "REJECTED" });
  const pending = deferred();
  let attempts = 0;
  const view = await strip(context, {
    status: "CLOSED",
    api: {
      readBillFiscalDocument: async () => bill(current),
      reissueFiscalDocument: () => {
        attempts += 1;
        if (attempts === 1) return pending.promise;
        current = documentView();
        return Promise.resolve({ outcome: "AUTHORIZED", ...bill(current) });
      },
    },
  });
  const resend = button(view, "fiscal.bill.reissue");
  await click(resend);
  assert.equal(resend.disabled, true);
  await click(resend);
  assert.equal(attempts, 1);
  await act(async () =>
    pending.resolve({
      outcome: "PENDING_RETRY",
      code: "PROVIDER_TIMEOUT",
      ...bill(current),
    }),
  );
  await waitFor(() =>
    view.element.textContent.includes("fiscal.emission.pending"),
  );
  assert.equal(
    view.element.textContent.includes("fiscal.emission.authorized"),
    false,
  );
  assert.equal(Boolean(button(view, "fiscal.bill.print")), false);
  await waitFor(() => !button(view, "fiscal.bill.reissue").disabled);
  await click(button(view, "fiscal.bill.reissue"));
  await waitFor(() =>
    view.element.textContent.includes("fiscal.emission.authorized"),
  );
  assert.equal(attempts, 2);
  assert.ok(button(view, "fiscal.bill.print"));
  assert.equal(Boolean(button(view, "fiscal.bill.reissue")), false);
  assert.equal(
    view.element.textContent.includes("fiscal.emission.pending"),
    false,
  );
});

test("prazo de envio expirado e pendencia transitoria, nao revisao", async (context) => {
  const view = await strip(context, {
    status: "CLOSED",
    current: documentView({
      status: "PROCESSING",
      statusCode: "FISCAL_DISPATCH_EXPIRED",
      statusMessage: "Tentativa encerrada antes do envio.",
    }),
  });
  assert.ok(
    view.element.textContent.includes("fiscal.emission.dispatchExpired"),
  );
  assert.ok(
    view.element.textContent.includes("Tentativa encerrada antes do envio."),
  );
  assert.equal(
    view.element.textContent.includes("fiscal.emission.reviewTitle"),
    false,
  );
  assert.equal(view.element.textContent.includes("fiscal.bill.issuing"), false);
});

test("a janela de consulta comeca no fechamento, mesmo apos mais de tres minutos com a conta aberta", async (context) => {
  let now = 1_000;
  context.mock.method(Date, "now", () => now);
  let options;
  const view = await strip(context, {
    extra: {
      "@tanstack/react-query": {
        useQuery: (next) => {
          options = next;
          return { data: bill() };
        },
        useQueryClient: () => ({}),
        useMutation: () => ({}),
      },
    },
  });
  now += 4 * 60_000;
  await view.render({ billId: "bill-1", billStatus: "CLOSED" });
  assert.equal(options.refetchInterval({ state: { data: bill() } }), 2_500);
  now += 3 * 60_000 + 1;
  assert.equal(options.refetchInterval({ state: { data: bill() } }), false);
});

async function watcher(
  context,
  { entries = ["bill-1"], api, autoPrint = true } = {},
) {
  localStorage.clear();
  device.setAutoPrintEnabled(autoPrint);
  for (const id of entries) device.watchBill(id);
  const timers = new Map();
  let timerId = 0;
  context.mock.method(window, "setInterval", (callback, delay) => {
    timers.set(++timerId, { callback, delay });
    return timerId;
  });
  context.mock.method(window, "clearInterval", (id) => timers.delete(id));
  const calls = [];
  const { FiscalReceiptWatcher } = loadComponent(
    "components/settings/fiscal/FiscalReceiptWatcher.tsx",
    stubs({
      readBillFiscalDocument: async (...args) => {
        calls.push(args[1]);
        return api ? api(...args) : bill();
      },
    }),
  );
  const view = await mount(FiscalReceiptWatcher, { token: "session" });
  context.after(async () => {
    await view.unmount();
    localStorage.clear();
  });
  return {
    ...view,
    calls,
    async tick() {
      await act(async () => {
        for (const { callback, delay } of [...timers.values()]) {
          assert.equal(delay, 3_000);
          await callback();
        }
      });
      await flush();
    },
  };
}

test("vigia espera o intervalo depois de nota pendente; nao consulta em ciclo de renderizacao", async (context) => {
  const later = deferred();
  let requests = 0;
  const view = await watcher(context, {
    api: async () => (++requests === 1 ? bill() : later.promise),
  });
  assert.equal(view.calls.length, 1);
  await view.tick();
  assert.equal(view.calls.length, 2);
  await view.unmount();
  await act(async () => later.resolve(bill()));
});

test("vigia alterna lotes para que quatro notas pendentes nao bloqueiem a quinta", async (context) => {
  const later = deferred();
  let requests = 0;
  const view = await watcher(context, {
    entries: ["b1", "b2", "b3", "b4", "b5"],
    api: async (_token, id) => {
      if (++requests > 8) return later.promise;
      return id === "b5" ? bill(documentView({ billId: id })) : bill();
    },
  });
  await view.tick();
  assert.ok(view.calls.includes("b5"), "a quinta conta precisa ser consultada");
  assert.equal(button(view, "fiscal.bill.print")?.dataset.document, "note-1");
});

test("evento de outra conta durante consulta nao descarta nem marca a nota antiga como impressa", async (context) => {
  const pending = deferred();
  let first = true;
  const view = await watcher(context, {
    api: async () => {
      if (first) {
        first = false;
        return pending.promise;
      }
      return bill();
    },
  });
  await act(async () =>
    window.dispatchEvent(
      new window.CustomEvent("mawall:bill-closed", {
        detail: { billId: "bill-2" },
      }),
    ),
  );
  await act(async () => pending.resolve(bill(documentView())));
  assert.equal(device.alreadyPrintedHere("note-1"), false);
  assert.ok(
    device.readWatchedBills().some((entry) => entry.billId === "bill-1"),
  );
  assert.equal(Boolean(button(view, "fiscal.bill.print")), false);
});

for (const status of ["AUTHORIZED", "CONTINGENCY"]) {
  test(`vigia com automatico desligado: ${status}`, async (context) => {
    const view = await watcher(context, {
      autoPrint: false,
      api: async () =>
        bill(
          documentView({
            status,
            xmlStored: status === "AUTHORIZED",
            danfeUrl:
              "https://homologacao.focusnfe.com.br/notas_fiscais_consumidor/NFe123.html",
          }),
        ),
    });
    assert.equal(Boolean(button(view, "fiscal.bill.print")), false);
    assert.equal(
      Boolean(
        view.element.querySelector(
          'a[href^="https://homologacao.focusnfe.com.br/"]',
        ),
      ),
      status === "CONTINGENCY",
    );
    assert.equal(device.alreadyPrintedHere("note-1"), false);
    if (status === "AUTHORIZED")
      assert.deepEqual(device.readWatchedBills(), []);
    else {
      assert.equal(device.readWatchedBills().length, 1);
      await click(view.element.querySelector("a"));
      assert.equal(device.alreadyPrintedHere("note-1"), false);
      await click(button(view, "fiscal.bill.paperConfirmed"));
      assert.equal(device.alreadyPrintedHere("note-1"), true);
      assert.deepEqual(device.readWatchedBills(), []);
    }
  });
}

test("vigia remove recusadas e filiais sem emissao sem oferecer impressao", async (context) => {
  const view = await watcher(context, {
    entries: ["off", "rejected"],
    api: async (_token, id) =>
      id === "off"
        ? bill(null, false)
        : bill(documentView({ status: "REJECTED" })),
  });
  assert.deepEqual(device.readWatchedBills(), []);
  assert.equal(view.element.textContent, "");
});

test("vigia ignora resposta que chega depois de desmontar", async (context) => {
  const pending = deferred();
  const view = await watcher(context, { api: async () => pending.promise });
  await view.unmount();
  await act(async () => pending.resolve(bill(documentView())));
  assert.equal(device.alreadyPrintedHere("note-1"), false);
  assert.equal(device.readWatchedBills().length, 1);
});

test("preferencias toleram storage indisponivel sem derrubar o painel", (context) => {
  context.mock.method(window.Storage.prototype, "getItem", () => {
    throw new Error("blocked");
  });
  assert.equal(device.autoPrintEnabled(), true);
  assert.equal(device.alreadyPrintedHere("note-1"), false);
});

test("memoria de notas e contas tem limite, deduplicacao e validade", () => {
  localStorage.clear();
  for (let index = 0; index < 301; index += 1)
    device.rememberPrinted(`note-${index}`);
  assert.equal(device.alreadyPrintedHere("note-0"), false);
  assert.equal(device.alreadyPrintedHere("note-300"), true);
  const now = Date.now();
  for (let index = 0; index < 31; index += 1)
    device.watchBill(`bill-${index}`, now);
  device.watchBill("bill-30", now);
  assert.equal(device.readWatchedBills(now).length, 30);
  assert.equal(device.readWatchedBills(now + device.WATCH_WINDOW_MS).length, 0);
  localStorage.clear();
});

test("conta PAID ainda aceita CPF e nao inicia espera de emissao antes do fechamento", async (context) => {
  const changes = [];
  const pending = deferred();
  const view = await strip(context, {
    status: "PAID",
    props: { onRecipientDraftChange: (dirty) => changes.push(dirty) },
    api: { recordFiscalRecipient: () => pending.promise },
  });
  const field = view.element.querySelector(".fbs__cpf input");
  assert.ok(
    field,
    "pagar nao fecha a conta nem a oportunidade de informar CPF",
  );
  assert.equal(Boolean(view.element.querySelector(".fbs__outcome")), false);
  await input(field, "52998224725");
  await waitFor(() => changes.at(-1) === true);
  await click(button(view, "fiscal.bill.recipientSave"));
  await waitFor(() => field.disabled === true);
  assert.equal(changes.at(-1), true);
  await act(async () =>
    pending.resolve(
      bill(
        documentView({
          status: "PENDING",
          recipient: { kind: "CPF", display: "***.***.***-25" },
        }),
      ),
    ),
  );
  await waitFor(() => changes.at(-1) === false);
  assert.equal(field.value, "");
});

test("fechamento em andamento bloqueia alteracao tardia de CPF", async (context) => {
  const view = await strip(context, {
    status: "PAID",
    props: { recipientDisabled: true },
  });
  assert.equal(view.element.querySelector(".fbs__cpf input").disabled, true);
  assert.equal(button(view, "fiscal.bill.recipientSave").disabled, true);
  assert.deepEqual(view.calls, []);
});

test("DANFE autorizado so registra papel apos confirmacao, nunca ao abrir ou fechar sem imprimir", async (context) => {
  let print;
  const view = await strip(context, {
    status: "CLOSED",
    current: documentView(),
    extra: {
      "../../documents/PrintButton": {
        PrintButton: (props) => {
          print = props;
          return printStub(props);
        },
      },
    },
  });
  assert.equal(device.alreadyPrintedHere("note-1"), false);
  await act(async () => print.onClosed({ impresso: false }));
  assert.equal(device.alreadyPrintedHere("note-1"), false);
  await act(async () => print.onClosed({ impresso: true }));
  assert.equal(device.alreadyPrintedHere("note-1"), true);
});

test("XML autorizado ainda pendente nao abre previa local nem marca impressao; retoma quando armazenado", async (context) => {
  let stored = false;
  const view = await watcher(context, {
    api: async () => bill(documentView({ xmlStored: stored })),
  });
  assert.equal(button(view, "fiscal.bill.print"), undefined);
  assert.equal(device.readWatchedBills().length, 1);
  assert.equal(device.alreadyPrintedHere("note-1"), false);
  stored = true;
  await view.tick();
  assert.ok(button(view, "fiscal.bill.print"));
  assert.equal(device.alreadyPrintedHere("note-1"), false);
});

test("contingencia sem URL aguarda e retoma com documento original sem modal local", async (context) => {
  let url = null;
  const view = await watcher(context, {
    autoPrint: false,
    api: async () =>
      bill(
        documentView({
          status: "CONTINGENCY",
          xmlStored: false,
          danfeUrl: url,
        }),
      ),
  });
  assert.ok(
    view.element.textContent.includes("fiscal.bill.providerPrintWaiting"),
  );
  assert.equal(button(view, "fiscal.bill.print"), undefined);
  assert.equal(device.alreadyPrintedHere("note-1"), false);
  url =
    "https://homologacao.focusnfe.com.br/notas_fiscais_consumidor/NFe123.html";
  await view.tick();
  assert.equal(view.element.querySelector("a").href, url);
  assert.equal(device.alreadyPrintedHere("note-1"), false);
});

test("link original do provedor recusa host alheio, credenciais, HTTP e script", () => {
  for (const value of [
    "https://focusnfe.com.br.attacker.test/note",
    "https://attacker.test/note",
    "http://homologacao.focusnfe.com.br/note",
    "javascript:alert(1)",
    "https://user:pass@api.focusnfe.com.br/note",
  ])
    assert.equal(device.originalDanfeUrl(value), null);
  assert.equal(
    device.originalDanfeUrl("https://api.focusnfe.com.br/note"),
    "https://api.focusnfe.com.br/note",
  );
});

test("troca de sessao oculta imediatamente o documento externo da sessao anterior", async (context) => {
  const pending = deferred();
  const view = await watcher(context, {
    autoPrint: false,
    api: async (token) =>
      token === "session"
        ? bill(
            documentView({
              status: "CONTINGENCY",
              xmlStored: false,
              danfeUrl: "https://homologacao.focusnfe.com.br/note",
            }),
          )
        : pending.promise,
  });
  assert.ok(view.element.querySelector("a"));
  await view.render({ token: "another-session" });
  assert.equal(view.element.querySelector("a"), null);
  await view.unmount();
  await act(async () => pending.resolve(bill()));
});
