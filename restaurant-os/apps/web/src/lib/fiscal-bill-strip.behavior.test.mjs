import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { performance } from "node:perf_hooks";
import {
  React,
  act,
  click,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * A NOTA NA CONTA E O VIGIA DA IMPRESSAO, MONTADOS (nota fiscal F5).
 *
 * `FiscalBillStrip` e `FiscalReceiptWatcher` rodam com React e react-query
 * reais e com a memoria real do aparelho (`nfce-device.ts` sobre o
 * `localStorage` do jsdom). Falsos so o cliente HTTP fiscal, o botao de
 * imprimir (que guarda se abriu sozinho) e o QR. O que se prova:
 *
 *  - antes de fechar: "CPF na nota?" com a validacao do digito, e o CPF vai
 *    ao servidor so em digitos;
 *  - depois de fechar: "emitindo..." e a tela pergunta de novo ate a nota
 *    sair; autorizada, a impressao abre SOZINHA uma vez neste aparelho;
 *  - automatico desligado: a autorizada nao abre, a CONTINGENCIA abre sempre;
 *  - recusada: o motivo e "Emitir de novo";
 *  - o vigia ouve `mawall:bill-closed`, guarda a conta, abre a impressao uma
 *    vez e esquece a conta; a nota desligada sai da lista sem barulho.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;

Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: window.localStorage,
});

const keyT = (key, values) => {
  if (!values || typeof values !== "object") return key;
  const shown = Object.entries(values).filter(([name]) => name !== "defaultValue");
  return shown.length === 0
    ? key
    : `${key} ${shown.map(([name, value]) => `${name}=${value}`).join(" ")}`;
};

let documentSeq = 0;
function fiscalDocument(overrides = {}) {
  documentSeq += 1;
  return {
    id: `doc-${documentSeq}`,
    billId: "bill-1",
    status: "AUTHORIZED",
    environment: "HOMOLOGACAO",
    number: 41,
    series: 1,
    accessKey: "3".repeat(44),
    statusCode: null,
    statusMessage: null,
    recipient: null,
    qrCodeUrl: "https://www.homologacao.nfce.fazenda.sp.gov.br/qrcode?p=1",
    danfeUrl: "https://focus.example/danfe/1",
    totalCents: 4500,
    issuedAt: "2026-10-17T15:00:00.000Z",
    authorizedAt: "2026-10-17T15:00:02.000Z",
    cancellableUntil: null,
    ...overrides,
  };
}

/** Respostas de `readBillFiscalDocument` em fila; a ultima se repete. */
function fakeApi(responses) {
  const queue = [...responses];
  const calls = [];
  const api = {
    fiscalGestureKey: (command) => `fiscal.${command}.gesture`,
    readBillFiscalDocument: async (_token, billId) => {
      calls.push(["read", billId]);
      const next = queue.length > 1 ? queue.shift() : queue[0];
      if (next instanceof Error) throw next;
      return structuredClone({ billId, history: [], ...next });
    },
    readNfceDanfe: async () => ({}),
    recordFiscalRecipient: async (_token, billId, value, key) => {
      calls.push(["recipient", billId, value, key]);
      return {
        billId,
        enabled: true,
        current: fiscalDocument({
          status: "PENDING",
          recipient: { kind: "CPF", display: "***.456.789-**" },
        }),
        history: [],
      };
    },
    reissueFiscalDocument: async (_token, billId) => {
      calls.push(["reissue", billId]);
      return { outcome: "REQUEUED" };
    },
  };
  return { api, calls };
}

const printButtons = [];
function FakePrintButton(props) {
  printButtons.push(props);
  return h(
    "button",
    {
      type: "button",
      className: "fake-print",
      "data-auto-open": props.autoOpen ? "yes" : "no",
      "data-path": props.escposPath,
    },
    props.label,
  );
}

const sharedStubs = (api) => ({
  "react-i18next": { useTranslation: () => ({ t: keyT }) },
  "../../../lib/fiscal-api": api,
  "../../documents/PrintButton": { PrintButton: FakePrintButton },
  "../storefront/store-qr": {
    useStoreQr: (link) => (link ? `data:image/png;qr,${link.length}` : null),
  },
});

function freshDevice() {
  window.localStorage.clear();
  printButtons.length = 0;
}

async function openStrip({ responses, billStatus = "OPEN" }) {
  const server = fakeApi(responses);
  const { FiscalBillStrip } = loadComponent(
    "components/settings/fiscal/FiscalBillStrip.tsx",
    {
      ...sharedStubs(server.api),
      "../../../auth/use-auth": { useAuth: () => ({ token: "fixture" }) },
      "./fiscal-view": {
        fiscalErrorMessage: (_error, _t, fallback) => fallback,
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    FiscalBillStrip,
    { billId: "bill-1", billStatus },
    (child) => h(QueryClientProvider, { client }, child),
  );
  const q = (selector) => view.element.querySelector(selector);
  return {
    ...view,
    ...server,
    q,
    status: () => q(".fbs")?.dataset.fiscalStatus ?? null,
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

async function waitLong(check, message, ms) {
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    if (check()) return;
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
  }
  assert.ok(check(), message);
}

/* ------------------------------ a conta ------------------------------ */

test("nota desligada na filial: a conta nao mostra nada", async () => {
  freshDevice();
  const strip = await openStrip({ responses: [{ enabled: false, current: null }] });
  await flush();
  assert.equal(strip.q(".fbs"), null);
  await strip.cleanup();
});

test("antes de fechar: CPF com digito errado nao vai; o certo vai so em digitos", async () => {
  freshDevice();
  const strip = await openStrip({ responses: [{ enabled: true, current: null }] });
  await waitFor(() => strip.q(".fbs__cpf"), "o campo do CPF nao apareceu");
  assert.equal(strip.status(), "NONE");
  assert.equal(strip.q(".fbs__auto"), null, "o automatico so aparece fechada");

  const field = strip.q(".fbs__cpf input");
  await input(field, "123.456.789-00");
  await act(async () => {
    strip.q(".fbs__cpf").requestSubmit();
  });
  await flush();
  assert.equal(field.getAttribute("aria-invalid"), "true");
  assert.equal(strip.q(".fbs__hint").textContent, "fiscal.bill.recipientInvalid");
  assert.deepEqual(strip.calls.filter(([kind]) => kind === "recipient"), []);

  await input(field, "529.982.247-25");
  await act(async () => {
    strip.q(".fbs__cpf").requestSubmit();
  });
  await waitFor(
    () => strip.calls.some(([kind]) => kind === "recipient"),
    "o CPF valido nao foi gravado",
  );
  assert.deepEqual(
    strip.calls.find(([kind]) => kind === "recipient"),
    ["recipient", "bill-1", "52998224725", "fiscal.recipient.gesture"],
  );
  await waitFor(() => strip.q(".fbs__notice"), "o aviso de gravado nao apareceu");
  assert.equal(strip.q(".fbs__notice").textContent, "fiscal.bill.recipientSaved");
  assert.equal(field.value, "", "o campo limpa depois de gravar");
  await strip.cleanup();
});

test("CNPJ valido tambem entra na nota", async () => {
  freshDevice();
  const strip = await openStrip({ responses: [{ enabled: true, current: null }] });
  await waitFor(() => strip.q(".fbs__cpf"), "o campo do CPF nao apareceu");
  await input(strip.q(".fbs__cpf input"), "11.222.333/0001-81");
  await act(async () => {
    strip.q(".fbs__cpf").requestSubmit();
  });
  await waitFor(
    () => strip.calls.some(([kind]) => kind === "recipient"),
    "o CNPJ valido nao foi gravado",
  );
  assert.equal(strip.calls.find(([kind]) => kind === "recipient")[2], "11222333000181");
  await strip.cleanup();
});

test("fechada: emitindo, pergunta de novo, e a autorizada abre a impressao uma vez", async () => {
  freshDevice();
  const authorized = fiscalDocument();
  const strip = await openStrip({
    billStatus: "CLOSED",
    responses: [
      { enabled: true, current: null },
      { enabled: true, current: authorized },
    ],
  });
  await waitFor(() => strip.q(".fbs"), "o quadro nao montou");
  assert.equal(strip.status(), "WAITING");
  assert.equal(strip.q(".fbs__line.is-waiting").textContent, "fiscal.bill.issuing");
  assert.equal(strip.q(".fbs__cpf"), null, "fechada e sem nota, o CPF ja nao entra");

  await waitLong(() => strip.status() === "AUTHORIZED", "a tela nao perguntou de novo", 4_000);
  const reads = strip.calls.filter(([kind]) => kind === "read").length;
  assert.ok(reads >= 2, `perguntou ${reads} vez(es)`);
  await waitFor(() => strip.q(".fake-print"), "o botao de imprimir nao apareceu");
  const button = strip.q(".fake-print");
  assert.equal(button.dataset.autoOpen, "yes");
  assert.equal(button.dataset.path, `nfce/${authorized.id}`);
  assert.ok(strip.q(".fbs__qr"), "o QR da consulta aparece");
  assert.ok(strip.q(".fbs__chip"), "homologacao aparece como teste");
  const share = strip.q('a[href^="https://wa.me/"]');
  assert.ok(share, "o link do WhatsApp aparece");
  assert.ok(
    decodeURIComponent(share.getAttribute("href")).includes(authorized.danfeUrl),
    "o WhatsApp leva o link da nota",
  );
  assert.equal(
    window.localStorage.getItem(`mawall.nfce.printed.${authorized.id}`),
    "1",
    "o aparelho lembra que ja abriu",
  );

  // A mesma nota de novo (outra tela, outra visita): nao abre sozinha.
  await strip.cleanup();
  const again = await openStrip({
    billStatus: "CLOSED",
    responses: [{ enabled: true, current: authorized }],
  });
  await waitFor(() => again.q(".fake-print"), "a reimpressao nao apareceu");
  assert.equal(again.q(".fake-print").dataset.autoOpen, "no");
  await again.cleanup();
});

test("automatico desligado: a autorizada espera o botao, a contingencia abre sempre", async () => {
  freshDevice();
  window.localStorage.setItem("mawall.nfce.autoPrint", "off");
  const strip = await openStrip({
    billStatus: "CLOSED",
    responses: [{ enabled: true, current: fiscalDocument() }],
  });
  await waitFor(() => strip.q(".fake-print"), "o botao de imprimir nao apareceu");
  assert.equal(strip.q(".fake-print").dataset.autoOpen, "no");
  assert.equal(strip.q(".fbs__auto input").checked, false);
  await strip.cleanup();

  const contingency = await openStrip({
    billStatus: "CLOSED",
    responses: [{ enabled: true, current: fiscalDocument({ status: "CONTINGENCY" }) }],
  });
  await waitFor(() => contingency.q(".fake-print"), "a contingencia nao trouxe o botao");
  assert.equal(contingency.q(".fake-print").dataset.autoOpen, "yes");
  assert.ok(
    contingency.q(".fbs__hint")?.textContent.includes("fiscal.bill.contingencyHint"),
    "a contingencia explica o papel",
  );
  await contingency.cleanup();
});

test("o checkbox do automatico grava a escolha neste aparelho", async () => {
  freshDevice();
  const strip = await openStrip({
    billStatus: "PAID",
    responses: [{ enabled: true, current: fiscalDocument() }],
  });
  await waitFor(() => strip.q(".fbs__auto input"), "o automatico nao apareceu");
  const box = strip.q(".fbs__auto input");
  assert.equal(box.checked, true, "o padrao e imprimir");
  await click(box);
  assert.equal(window.localStorage.getItem("mawall.nfce.autoPrint"), "off");
  await click(box);
  assert.equal(window.localStorage.getItem("mawall.nfce.autoPrint"), "on");
  await strip.cleanup();
});

test("recusada: o motivo aparece e emitir de novo chama o servidor", async () => {
  freshDevice();
  const strip = await openStrip({
    billStatus: "CLOSED",
    responses: [
      {
        enabled: true,
        current: fiscalDocument({
          status: "REJECTED",
          statusCode: "778",
          statusMessage: "NCM inexistente",
        }),
      },
    ],
  });
  await waitFor(() => strip.q(".fbs__outcome.is-error"), "a recusa nao apareceu");
  const outcome = strip.q(".fbs__outcome.is-error");
  assert.ok(outcome.textContent.includes("NCM inexistente"));
  assert.equal(strip.q(".fake-print"), null, "recusada nao imprime");
  assert.ok(strip.q(".fbs__cpf"), "recusada ainda aceita o CPF");
  const reissue = [...outcome.querySelectorAll("button")].find(
    (node) => node.textContent === "fiscal.bill.reissue",
  );
  await click(reissue);
  await waitFor(
    () => strip.calls.some(([kind]) => kind === "reissue"),
    "emitir de novo nao chamou o servidor",
  );
  await waitFor(() => strip.q(".fbs__notice"), "o aviso de reenvio nao apareceu");
  assert.equal(strip.q(".fbs__notice").textContent, "fiscal.bill.reissued");
  await strip.cleanup();
});

test("conta cancelada: nada aparece e nada e consultado", async () => {
  freshDevice();
  const strip = await openStrip({
    billStatus: "CANCELLED",
    responses: [{ enabled: true, current: fiscalDocument() }],
  });
  await flush();
  assert.equal(strip.q(".fbs"), null);
  assert.deepEqual(strip.calls, []);
  await strip.cleanup();
});

/* ------------------------------- o vigia ------------------------------- */

async function openWatcher(responses) {
  const server = fakeApi(responses);
  const { FiscalReceiptWatcher } = loadComponent(
    "components/settings/fiscal/FiscalReceiptWatcher.tsx",
    sharedStubs(server.api),
  );
  const view = await mount(FiscalReceiptWatcher, { token: "fixture" });
  const q = (selector) => view.element.querySelector(selector);
  return { ...view, ...server, q };
}

async function closeBill(billId) {
  await act(async () => {
    window.dispatchEvent(new window.CustomEvent("mawall:bill-closed", { detail: { billId } }));
  });
  await flush();
}

const watched = () =>
  JSON.parse(window.localStorage.getItem("mawall.nfce.watchedBills") ?? "[]").map(
    (entry) => entry.billId,
  );

test("vigia: conta fechada neste aparelho abre a impressao uma vez e sai da lista", async () => {
  freshDevice();
  const authorized = fiscalDocument({ billId: "bill-9" });
  const watcher = await openWatcher([{ enabled: true, current: authorized }]);
  assert.equal(watcher.q(".fbs-watch"), null, "sem conta fechada, nada aparece");

  await closeBill("bill-9");
  await waitFor(() => watcher.q(".fbs-watch"), "o aviso de impressao nao apareceu");
  assert.equal(watcher.q(".fake-print").dataset.autoOpen, "yes");
  assert.equal(watcher.q(".fake-print").dataset.path, `nfce/${authorized.id}`);
  assert.deepEqual(watched(), [], "a conta sai da lista");
  assert.equal(window.localStorage.getItem(`mawall.nfce.printed.${authorized.id}`), "1");

  // Fechar o aviso e fechar a mesma conta de novo: a nota ja abriu aqui.
  const dismiss = [...watcher.element.querySelectorAll("button")].find(
    (node) => node.textContent === "fiscal.bill.dismiss",
  );
  await click(dismiss);
  assert.equal(watcher.q(".fbs-watch"), null);
  await closeBill("bill-9");
  await waitFor(() => watched().length === 0, "a conta repetida nao saiu da lista");
  assert.equal(watcher.q(".fbs-watch"), null, "a mesma nota nao abre duas vezes");
  await watcher.unmount();
});

test("vigia: nota desligada ou recusada sai da lista sem aviso", async () => {
  freshDevice();
  const watcher = await openWatcher([{ enabled: false, current: null }]);
  await closeBill("bill-off");
  await waitFor(() => watched().length === 0, "a conta sem nota ficou na lista");
  assert.equal(watcher.q(".fbs-watch"), null);
  await watcher.unmount();

  const refused = await openWatcher([
    { enabled: true, current: fiscalDocument({ status: "REJECTED" }) },
  ]);
  await closeBill("bill-refused");
  await waitFor(() => watched().length === 0, "a recusada ficou na lista");
  assert.equal(refused.q(".fbs-watch"), null);
  await refused.unmount();
});

test("vigia: com o automatico desligado so a contingencia abre", async () => {
  freshDevice();
  window.localStorage.setItem("mawall.nfce.autoPrint", "off");
  const watcher = await openWatcher([{ enabled: true, current: fiscalDocument() }]);
  await closeBill("bill-a");
  await waitFor(() => watched().length === 0, "a autorizada ficou na lista");
  assert.equal(watcher.q(".fbs-watch"), null, "a autorizada fica para o botao da conta");
  await watcher.unmount();

  const forced = await openWatcher([
    { enabled: true, current: fiscalDocument({ status: "CONTINGENCY" }) },
  ]);
  await closeBill("bill-b");
  await waitFor(() => forced.q(".fbs-watch"), "a contingencia nao abriu");
  assert.equal(forced.q(".fake-print").dataset.autoOpen, "yes");
  await forced.unmount();
});

test("vigia: retoma a lista guardada depois de recarregar e ignora evento sem conta", async () => {
  freshDevice();
  window.localStorage.setItem(
    "mawall.nfce.watchedBills",
    JSON.stringify([
      { billId: "bill-old", at: Date.now() - 10 * 60_000 },
      { billId: "bill-kept", at: Date.now() - 1_000 },
    ]),
  );
  const watcher = await openWatcher([
    { enabled: true, current: fiscalDocument({ billId: "bill-kept" }) },
  ]);
  await waitFor(() => watcher.q(".fbs-watch"), "a conta guardada nao foi retomada");
  assert.deepEqual(
    watcher.calls.filter(([kind]) => kind === "read").map(([, id]) => id),
    ["bill-kept"],
    "a conta de mais de 3 minutos nao e consultada",
  );
  await act(async () => {
    window.dispatchEvent(new window.CustomEvent("mawall:bill-closed", { detail: {} }));
  });
  assert.deepEqual(watched(), []);
  await watcher.unmount();
});
