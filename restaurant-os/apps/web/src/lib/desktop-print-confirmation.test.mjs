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
        escpos: async (_token, path, query) => {
          active.payloadRequests++;
          (active.escposCalls ??= []).push([path, query ?? null]);
          return { base64: "QQ==" };
        },
        logPrint: async (_token, entry) => {
          active.audit.push(entry.action);
        },
        productionPrintDispatches: async (_token, state) => {
          active.dispatchReads = (active.dispatchReads ?? 0) + 1;
          assert.equal(state, "SUBMITTED");
          return { items: active.sentItems ?? [] };
        },
        claimProductionPrint: async (_token, kind, ticketId, body) => {
          active.dispatch.push(["claim", kind, ticketId, body]);
          return {
            claimed: false,
            dispatch: {
              ticketId,
              state: "SUBMITTED",
              printerName: "MP-4200 TH",
              attempt: 1,
              updatedAt: "2026-11-06T22:47:28Z",
            },
          };
        },
        reprintProductionPrint: async (_token, kind, ticketId, body) => {
          active.dispatch.push(["reprint", kind, ticketId, body]);
          return {
            claimed: true,
            claimToken: "again",
            payload: { base64: "QUdBSU4=" },
            dispatch: {
              ticketId,
              state: "RESERVED",
              printerName: "MP-4200 TH",
              attempt: 2,
              updatedAt: "2026-11-06T22:50:00Z",
            },
          };
        },
        productionPrintResult: async (_token, kind, ticketId, body) => {
          active.dispatch.push(["result", kind, ticketId, body.outcome]);
          return {
            ticketId,
            state: body.outcome,
            printerName: "MP-4200 TH",
            attempt: 2,
            updatedAt: "2026-11-06T22:50:01Z",
          };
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
/** A previa fecha sozinha um instante depois de a termica aceitar. */
const afterThermalBeat = () =>
  act(async () => new Promise((resolve) => setTimeout(resolve, 950)));

async function setup(t, submit, extraProps = {}) {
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
  const props = {
    load: async () => ({
      type: "kitchen_ticket",
      title: "Comanda de teste",
      layout: "thermal80",
      data: {},
    }),
    reference: { type: "order", id: "fixture-order" },
    escposPath: "kitchen-ticket/fixture-order",
    onClosed: (result) => state.closed.push(result),
    ...extraProps,
  };
  const ui = await mount(PrintButton, props);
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
  if (!extraProps.autoOpen)
    await click(ui.element.querySelector(".doc-print-btn"));
  else await act(async () => {});
  assert.deepEqual(state.audit, ["document.previewed"]);
  return { ui, state, props };
}

test("no Desktop, o Windows aceitou: conta como impresso e a previa fecha sozinha, sem perguntar do papel", async (t) => {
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
  assert.deepEqual(state.audit, ["document.previewed", "document.printed"]);
  assert.equal(document.querySelector(".doc-modal-paper-check"), null);
  await afterThermalBeat();
  assert.deepEqual(state.closed, [{ impresso: true }]);
  assert.equal(state.sends.length, 1);
  assert.deepEqual(state.serial, []);
  // Pedido feito a mao: uma via de cada (sem `vias=auto`).
  assert.deepEqual(state.escposCalls, [["kitchen-ticket/fixture-order", null]]);
});

test("a comanda que abriu sozinha pede as vias da impressao automatica", async (t) => {
  const { state } = await setup(
    t,
    async () => ({ attemptId: "auto-1", status: "submitted", duplicate: false }),
    { autoOpen: true },
  );
  await click(button("documents.preview.print"));
  assert.deepEqual(state.escposCalls, [
    ["kitchen-ticket/fixture-order", { vias: "auto" }],
  ]);
  await afterThermalBeat();
  assert.deepEqual(state.closed, [{ impresso: true }]);
});

/*
 * Na Cozinha e no Bar o `autoOpen` so vale enquanto a comanda e "recente"
 * (5 s). A previa que abriu sozinha continua sendo automatica depois disso, e
 * a que o operador abre pelo botao nunca e.
 */
test("as vias seguem a previa que abriu sozinha, mesmo depois de o sinal da Cozinha apagar", async (t) => {
  const { ui, state, props } = await setup(
    t,
    async () => ({ attemptId: "auto-2", status: "submitted", duplicate: false }),
    { autoOpen: true },
  );
  await ui.render({ ...props, autoOpen: false });
  await click(button("documents.preview.print"));
  assert.deepEqual(state.escposCalls, [
    ["kitchen-ticket/fixture-order", { vias: "auto" }],
  ]);
  await afterThermalBeat();
  assert.deepEqual(state.closed, [{ impresso: true }]);

  // Aberta de novo pelo botao do cartao (depois da saida da anterior): uma
  // de cada.
  await afterThermalBeat();
  await click(ui.element.querySelector(".doc-print-btn"));
  await click(button("documents.preview.print"));
  assert.deepEqual(state.escposCalls[1], ["kitchen-ticket/fixture-order", null]);
});

test("o fechamento sozinho nao corta um envio novo pedido no mesmo instante", async (t) => {
  const segundo = deferred();
  let envios = 0;
  const { state } = await setup(t, () => {
    envios += 1;
    return envios === 1
      ? { attemptId: "first", status: "submitted", duplicate: false }
      : segundo.promise;
  });
  await click(button("documents.preview.print"));
  // Dentro dos 900 ms, o operador pede outro envio.
  await click(button("documents.preview.reprint"));
  await afterThermalBeat();
  assert.deepEqual(state.closed, [], "o envio novo ainda esta no ar");
  await act(async () =>
    segundo.resolve({ attemptId: "second", status: "submitted", duplicate: false }),
  );
  await afterThermalBeat();
  assert.deepEqual(state.closed, [{ impresso: true }]);
  assert.equal(state.sends.length, 2);
});

test("envio incerto avisa para conferir o papel, nao reenvia sozinho e nao conta como impresso", async (t) => {
  const { state } = await setup(t, async () => ({
    attemptId: "uncertain-1",
    status: "uncertain",
    duplicate: false,
  }));
  await click(button("documents.preview.print"));
  assert.match(
    document.querySelector(".doc-modal-error").textContent,
    /nativeUncertain/,
  );
  assert.equal(document.querySelector(".doc-modal-paper-check"), null);
  assert.deepEqual(state.audit, ["document.previewed"]);
  assert.equal(state.payloadRequests, 1);
  assert.equal(state.sends.length, 1);
  assert.deepEqual(state.serial, []);
  await afterThermalBeat();
  assert.deepEqual(state.closed, [], "incerto nao fecha sozinho");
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
test("pelo navegador: o clique nao e papel; o dialogo fechou, conta como impresso e a previa fecha", async (t) => {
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
  assert.deepEqual(state.closed, []);
  await act(async () => {
    window.dispatchEvent(new window.Event("afterprint"));
  });
  assert.equal(document.querySelector(".doc-modal-paper-check"), null);
  assert.deepEqual(state.audit, ["document.previewed", "document.printed"]);
  assert.deepEqual(state.closed, [{ impresso: true }]);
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

test("no MaWall Desktop, imprimir de novo a comanda vai pelo envio da Central para a termica", async (t) => {
  active = {
    audit: [],
    closed: [],
    sends: [],
    serial: [],
    settings: 0,
    payloadRequests: 0,
    dispatch: [],
    sentItems: [
      {
        ticketId: "fixture-ticket",
        state: "SUBMITTED",
        printerName: "MP-4200 TH",
        attempt: 1,
        updatedAt: "2026-11-06T22:47:28Z",
      },
    ],
  };
  const state = active;
  const previousBridge = window.mawallDesktop;
  window.mawallDesktop = {
    version: "1",
    platform: "win32",
    printing: {
      listPrinters: async () => [{ name: "MP-4200 TH" }],
      getRoutes: async () => ({ kitchen: "MP-4200 TH" }),
      setRoute: async () => ({}),
      printEscPos: async () =>
        assert.fail("a comanda nao usa o transporte sem impressora"),
      printEscPosTo: async (...args) => {
        state.sends.push(args);
        return { status: "submitted" };
      },
      openSettings: async () => {},
    },
  };
  const ui = await mount(PrintButton, {
    load: async () => ({
      type: "KITCHEN_TICKET",
      title: "Comanda Cozinha",
      layout: "thermal-80mm",
      branch: { timezone: "America/Sao_Paulo", locale: "pt-BR" },
      data: {},
    }),
    reference: { type: "kitchen-ticket", id: "fixture-ticket" },
    escposPath: "kitchen-ticket/fixture-ticket",
    onClosed: (result) => state.closed.push(result),
  });
  t.after(async () => {
    await ui.unmount();
    window.mawallDesktop = previousBridge;
  });
  await click(ui.element.querySelector(".doc-print-btn"));
  await act(async () => {});
  // A previa diz que ja saiu, e o botao principal e a termica, de novo.
  assert.ok(
    document
      .querySelector(".doc-modal-thermal-note")
      ?.textContent.includes("documents.preview.alreadySent"),
  );
  assert.ok(button("documents.preview.systemDialogAlternative"));
  // Ja saiu: o botao principal da termica diz "Reimprimir".
  await click(button("documents.preview.reprint"));
  await act(async () => {});
  assert.deepEqual(
    state.dispatch.map((call) => call[0]),
    ["claim", "reprint", "result"],
  );
  assert.equal(state.dispatch[1][3].expectedAttempt, 1);
  assert.equal(state.dispatch[1][3].reason, "Reimpressao pedida no painel");
  assert.equal(state.dispatch[1][3].acknowledgeDuplicateRisk, true);
  assert.equal(state.dispatch[2][3], "SUBMITTED");
  assert.deepEqual(state.sends, [["QUdBSU4=", "kitchen", "MP-4200 TH"]]);
  // Sem a janela do Windows e sem pergunta de papel: o envio ja registrou, e
  // a previa fecha sozinha.
  assert.equal(document.querySelector(".doc-modal-paper-check"), null);
  await afterThermalBeat();
  assert.deepEqual(state.closed, [{ impresso: true }]);
});
