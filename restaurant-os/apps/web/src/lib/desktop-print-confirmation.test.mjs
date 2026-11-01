import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const translate = (key) => key;
let active;
const { PrintButton } = loadComponent("components/documents/PrintButton.tsx", {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "../../auth/use-auth": { useAuth: () => ({ token: "fixture-session" }) },
  "../../auth/permissions": { usePermissions: () => ({ can: () => true }) },
  "../../ui/dialog-lifecycle": { useDialogLifecycle: () => {} },
  "../../lib/operator-error": {
    operatorErrorMessage: (_error, _t, fallback) => fallback,
  },
  "../../lib/api": {
    api: {
      documents: {
        escpos: async () => {
          active.payloadRequests++;
          return { base64: "QQ==" };
        },
        logPrint: async (_token, entry) => {
          active.audit.push(entry.action);
        },
      },
    },
  },
  "./PrintableDocument": {
    PrintableDocument: ({ reprint }) =>
      React.createElement("article", {
        "data-print-fixture": true,
        "data-reprint": reprint,
      }),
  },
});

const button = (label) =>
  [...document.querySelectorAll("button")].find(
    (element) => element.textContent === label,
  );
const paperQuestion = () => document.querySelector(".doc-modal-paper-check");

async function setup(t, submit) {
  active = {
    audit: [],
    closed: [],
    sends: [],
    serial: [],
    settings: 0,
    payloadRequests: 0,
  };
  const state = active;
  const previousBridge = window.mawallDesktop;
  const previousSerial = navigator.serial;
  const previousStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: window.localStorage,
  });
  localStorage.setItem(
    "ros-thermal-printer-routes",
    '{"kitchen":{"usbVendorId":1,"usbProductId":2}}',
  );
  navigator.serial = {
    getPorts: async () => {
      state.serial.push("getPorts");
      return [];
    },
    requestPort: async () => {
      state.serial.push("requestPort");
      throw new Error("unexpected serial fallback");
    },
  };
  window.mawallDesktop = {
    version: "1",
    platform: "win32",
    printing: {
      listPrinters: async () => [],
      getRoutes: async () => ({}),
      setRoute: async () => ({}),
      printEscPos: async (...args) => {
        state.sends.push(args);
        return submit();
      },
      openSettings: async () => {
        state.settings++;
      },
    },
  };
  const ui = await mount(PrintButton, {
    load: async () => ({
      type: "kitchen_ticket",
      title: "Comanda de teste",
      layout: "thermal80",
      data: {},
    }),
    reference: { type: "order", id: "fixture-order" },
    escposPath: "kitchen-ticket/fixture-order",
    onClosed: (result) => state.closed.push(result),
  });
  t.after(async () => {
    await ui.unmount();
    window.mawallDesktop = previousBridge;
    if (previousSerial === undefined) delete navigator.serial;
    else navigator.serial = previousSerial;
    if (previousStorage)
      Object.defineProperty(globalThis, "localStorage", previousStorage);
    else delete globalThis.localStorage;
    window.localStorage.clear();
  });
  await click(ui.element.querySelector(".doc-print-btn"));
  assert.deepEqual(state.audit, ["document.previewed"]);
  return { ui, state };
}

test("native submission only becomes printed after explicit paper confirmation", async (t) => {
  const submission = deferred();
  const { state } = await setup(t, () => submission.promise);
  // No desktop, "Imprimir" e o envio direto a termica (sem janela do Windows).
  assert.equal(button("documents.preview.thermal"), undefined);
  await click(button("documents.preview.print"));
  assert.equal(button("documents.preview.systemDialog").disabled, true);
  assert.equal(button("documents.preview.thermalPrinting").disabled, true);
  await click(document.querySelector(".doc-modal-close"));
  assert.deepEqual(
    state.closed,
    [],
    "cannot close while native submission is in flight",
  );
  await act(async () =>
    submission.resolve({
      attemptId: "native-1",
      status: "submitted",
      duplicate: false,
    }),
  );
  assert.ok(paperQuestion());
  assert.deepEqual(state.audit, ["document.previewed"]);
  assert.deepEqual(state.closed, []);
  assert.equal(button("documents.preview.print").disabled, true);
  assert.equal(button("documents.preview.systemDialog").disabled, true);
  await click(button("documents.preview.print"));
  await click(document.querySelector(".doc-modal-close"));
  assert.ok(
    paperQuestion(),
    "closing does not dismiss an unanswered paper question",
  );
  assert.equal(state.sends.length, 1);
  assert.deepEqual(state.closed, []);
  await click(button("documents.preview.paperYes"));
  assert.deepEqual(state.audit, ["document.previewed", "document.printed"]);
  assert.equal(paperQuestion(), null);
  await click(document.querySelector(".doc-modal-close"));
  assert.deepEqual(state.closed, [{ impresso: true }]);
  assert.deepEqual(state.serial, []);
});

test("uncertain native submission asks about paper without an automatic resend", async (t) => {
  const { state } = await setup(t, async () => ({
    attemptId: "uncertain-1",
    status: "uncertain",
    duplicate: false,
  }));
  await click(button("documents.preview.print"));
  assert.ok(paperQuestion());
  assert.match(
    document.querySelector(".doc-modal-error").textContent,
    /nativeUncertain/,
  );
  assert.deepEqual(state.audit, ["document.previewed"]);
  assert.equal(state.payloadRequests, 1);
  assert.equal(state.sends.length, 1);
  assert.deepEqual(state.serial, []);
  await click(button("documents.preview.paperNo"));
  await click(document.querySelector(".doc-modal-close"));
  assert.deepEqual(state.audit, ["document.previewed"]);
  assert.deepEqual(state.closed, [{ impresso: false }]);
  assert.equal(state.sends.length, 1);
});

test("native printer settings do not erase existing WebSerial routes or submit a document", async (t) => {
  const { state } = await setup(t, async () => {
    throw new Error("Impressora não configurada.");
  });
  const priorRoutes = localStorage.getItem("ros-thermal-printer-routes");
  await click(button("documents.preview.print"));
  assert.equal(
    paperQuestion(),
    null,
    "pre-submission failure is not a paper acknowledgement",
  );
  assert.match(
    document.querySelector(".doc-modal-error").textContent,
    /nativeFailed/,
  );
  await click(document.querySelector(".doc-btn-forget-printer"));
  assert.equal(state.settings, 1);
  assert.equal(localStorage.getItem("ros-thermal-printer-routes"), priorRoutes);
  assert.equal(state.sends.length, 1);
  assert.deepEqual(state.serial, []);
  assert.deepEqual(state.audit, ["document.previewed"]);
  await click(document.querySelector(".doc-modal-close"));
  assert.deepEqual(state.closed, [{ impresso: false }]);
});

test("a recusa do aplicativo aparece com o motivo real, nao so a frase generica", async (t) => {
  const { state } = await setup(t, async () => {
    throw new Error(
      "Error invoking remote method 'mawall:print:escpos': Error: Selecione a impressora desta função em Dispositivos.",
    );
  });
  await click(button("documents.preview.print"));
  const message = document.querySelector(".doc-modal-error").textContent;
  assert.match(
    message,
    /Selecione a impressora desta função em Dispositivos\./,
  );
  assert.match(message, /nativeFailedHint/);
  assert.doesNotMatch(message, /invoking remote method/);
  assert.equal(paperQuestion(), null);
  assert.equal(state.sends.length, 1);
  assert.deepEqual(state.audit, ["document.previewed"]);
});

test("an older unresolved receipt blocks the current document without asking about its paper", async (t) => {
  const { state } = await setup(t, async () => ({
    attemptId: "older-document",
    status: "blocked",
    duplicate: true,
  }));
  await click(button("documents.preview.print"));
  assert.equal(
    paperQuestion(),
    null,
    "the current document was never submitted",
  );
  assert.match(
    document.querySelector(".doc-modal-error").textContent,
    /nativeBlocked/,
  );
  assert.deepEqual(state.audit, ["document.previewed"]);
  assert.equal(state.sends.length, 1);
  assert.deepEqual(state.serial, []);
  await click(document.querySelector(".doc-modal-close"));
  assert.deepEqual(state.closed, [{ impresso: false }]);
});

/*
 * Auditoria de testes (item 12, fase 2, continuacao): o que
 * `waiter-offline-contract` prendia por regex no `handlePrint` e no
 * `escposPath && thermalPrintingSupported()`, agora no PrintButton montado.
 */
test("imprimir pelo navegador nao carimba: so o SIM depois do afterprint grava", async (t) => {
  const { state } = await setup(t, () => ({ status: "submitted" }));
  const previousPrint = window.print;
  let printed = 0;
  window.print = () => {
    printed += 1;
  };
  t.after(() => {
    window.print = previousPrint;
  });
  // O dialogo do sistema continua disponivel como acao secundaria.
  await click(button("documents.preview.systemDialog"));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 80)));
  assert.equal(printed, 1, "o dialogo do sistema abriu");
  assert.deepEqual(state.audit, ["document.previewed"], "o clique nao e papel");
  await act(async () => {
    window.dispatchEvent(new window.Event("afterprint"));
  });
  assert.ok(paperQuestion(), "afterprint pergunta, nao responde");
  assert.deepEqual(state.audit, ["document.previewed"]);
  await click(button("documents.preview.paperYes"));
  assert.deepEqual(state.audit, ["document.previewed", "document.printed"]);
});

test("sem ponte do desktop nem WebSerial, a termica nao e oferecida", async (t) => {
  active = {
    audit: [],
    closed: [],
    sends: [],
    serial: [],
    settings: 0,
    payloadRequests: 0,
  };
  const previousBridge = window.mawallDesktop;
  const previousSerial = navigator.serial;
  delete window.mawallDesktop;
  delete navigator.serial;
  const ui = await mount(PrintButton, {
    load: async () => ({
      type: "kitchen_ticket",
      title: "Comanda de teste",
      layout: "thermal80",
      data: {},
    }),
    reference: { type: "order", id: "fixture-order" },
    escposPath: "kitchen-ticket/fixture-order",
  });
  t.after(async () => {
    await ui.unmount();
    window.mawallDesktop = previousBridge;
    if (previousSerial !== undefined) navigator.serial = previousSerial;
  });
  await click(ui.element.querySelector(".doc-print-btn"));
  assert.ok(
    button("documents.preview.print"),
    "o caminho do navegador continua",
  );
  assert.equal(button("documents.preview.thermal"), undefined);
});
