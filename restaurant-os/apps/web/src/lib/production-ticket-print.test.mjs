import assert from "node:assert/strict";
import test from "node:test";
import {
  PANEL_REPRINT_REASON,
  ProductionPrintRouteMissing,
  printProductionTicket,
  sentDispatchOf,
  submitTicketClaim,
  printDeviceId,
  PRINT_DEVICE_KEY,
} from "./production-ticket-print.ts";
import { productionTicketTarget } from "./production-ticket-target.ts";
import { PRINT_FEED_DEVICE_KEY, readPrintFeedDeviceId } from "./print-device-state.js";
import { submitProductionClaim } from "./central-print-cycle.ts";

/*
 * "IMPRIMIR DE NOVO" NA TERMICA PELO ENVIO DA CENTRAL (06/11/2026). A
 * Caserita quis outra via da comanda e so achou a janela do Windows, que
 * imprime outro desenho.
 */

function fixture({ existing = null, routes = { kitchen: "MP-4200 TH", bar: "Bar TM-20" }, submit } = {}) {
  const calls = [];
  const bridge = {
    printing: {
      getRoutes: async () => ({ ...routes }),
      printEscPos: async () => assert.fail("a comanda nao usa o transporte sem impressora"),
      printEscPosTo: async (base64, role, printer) => {
        calls.push(["send", base64, role, printer]);
        return submit ? submit() : { status: "submitted" };
      },
    },
  };
  const api = {
    claim: async (kind, ticketId, body) => {
      calls.push(["claim", kind, ticketId, body]);
      return existing
        ? { claimed: false, dispatch: existing }
        : {
            claimed: true,
            claimToken: "first-token",
            payload: { base64: "Zmlyc3Q=" },
            dispatch: { ticketId, state: "RESERVED", printerName: body.printerName, attempt: 1 },
          };
    },
    reprint: async (kind, ticketId, body) => {
      calls.push(["reprint", kind, ticketId, body]);
      return {
        claimed: true,
        claimToken: "again-token",
        payload: { base64: "YWdhaW4=" },
        dispatch: { ticketId, state: "RESERVED", printerName: body.printerName, attempt: body.expectedAttempt + 1 },
      };
    },
    result: async (kind, ticketId, token, outcome, failureCode) => {
      calls.push(["result", kind, ticketId, token, outcome, failureCode]);
      return { ticketId, state: outcome, printerName: "MP-4200 TH", attempt: 2 };
    },
  };
  return { calls, bridge, api };
}

const run = (f, target = { kind: "kitchen-ticket", ticketId: "d958dbcd" }) =>
  printProductionTicket({
    target,
    bridge: f.bridge,
    deviceId: "dev-8e35",
    requestId: "req-1",
    api: f.api,
    isCurrent: () => true,
  });

test("o caminho da previa vira o alvo do envio (cozinha e bar); outros documentos nao", () => {
  assert.deepEqual(productionTicketTarget("kitchen-ticket/d958dbcd"), {
    kind: "kitchen-ticket",
    ticketId: "d958dbcd",
  });
  assert.deepEqual(productionTicketTarget("/bar-ticket/abc"), { kind: "bar-ticket", ticketId: "abc" });
  for (const path of ["bills/1/pre-bill", "payments/1/receipt", "order-receipt/1", "", undefined, null])
    assert.equal(productionTicketTarget(path), null, String(path));
});

test("comanda que nunca saiu: reserva a primeira impressao e manda para a impressora da funcao", async () => {
  const f = fixture();
  const { dispatch, reprinted } = await run(f);
  assert.equal(reprinted, false);
  assert.equal(dispatch.state, "SUBMITTED");
  assert.deepEqual(
    f.calls.map((call) => call[0]),
    ["claim", "send", "result"],
  );
  assert.deepEqual(f.calls[0][3], { deviceId: "dev-8e35", printerName: "MP-4200 TH" });
  assert.deepEqual(f.calls[1], ["send", "Zmlyc3Q=", "kitchen", "MP-4200 TH"]);
});

test("comanda que ja saiu: pede nova tentativa com a tentativa do servidor, o motivo e o aceite do risco", async () => {
  const f = fixture({ existing: { ticketId: "d958dbcd", state: "SUBMITTED", printerName: "MP-4200 TH", attempt: 1 } });
  const { dispatch, reprinted } = await run(f);
  assert.equal(reprinted, true);
  assert.equal(dispatch.state, "SUBMITTED");
  assert.deepEqual(
    f.calls.map((call) => call[0]),
    ["claim", "reprint", "send", "result"],
  );
  assert.deepEqual(f.calls[1][3], {
    deviceId: "dev-8e35",
    printerName: "MP-4200 TH",
    requestId: "req-1",
    expectedAttempt: 1,
    reason: PANEL_REPRINT_REASON,
    acknowledgeDuplicateRisk: true,
  });
  assert.deepEqual(f.calls[2], ["send", "YWdhaW4=", "kitchen", "MP-4200 TH"]);
});

test("comanda do bar vai para a impressora do bar", async () => {
  const f = fixture();
  await run(f, { kind: "bar-ticket", ticketId: "b1" });
  assert.deepEqual(f.calls[1], ["send", "Zmlyc3Q=", "bar", "Bar TM-20"]);
});

test("sem impressora escolhida para a funcao: nada e reservado nem enviado", async () => {
  const f = fixture({ routes: { bar: "Bar TM-20" } });
  await assert.rejects(run(f), ProductionPrintRouteMissing);
  assert.deepEqual(f.calls, []);
});

test("o mesmo pedido de reimpressao repetido nao vira segunda via", async () => {
  const f = fixture({ existing: { ticketId: "d958dbcd", state: "SUBMITTED", printerName: "MP-4200 TH", attempt: 2 } });
  f.api.reprint = async (kind, ticketId, body) => {
    f.calls.push(["reprint", kind, ticketId, body]);
    return { claimed: false, dispatch: { ticketId, state: "SUBMITTED", printerName: "MP-4200 TH", attempt: 2 } };
  };
  const { dispatch } = await run(f);
  assert.equal(dispatch.state, "SUBMITTED");
  assert.equal(f.calls.some((call) => call[0] === "send"), false);
});

test("Windows sem resposta certa: o envio fica INCERTO, nunca SUBMITTED", async () => {
  const f = fixture({
    submit: async () => {
      throw new Error("ipc caiu depois do spooler");
    },
  });
  const { dispatch } = await run(f);
  assert.equal(dispatch.state, "UNCERTAIN");
});

test("a previa acha o envio desta comanda entre os enviados das ultimas 24 h", () => {
  const items = [
    { ticketId: "outra", state: "SUBMITTED" },
    { ticketId: "d958dbcd", state: "FAILED" },
    { ticketId: "d958dbcd", state: "SUBMITTED", printerName: "MP-4200 TH" },
  ];
  assert.equal(sentDispatchOf(items, { kind: "kitchen-ticket", ticketId: "d958dbcd" })?.printerName, "MP-4200 TH");
  assert.equal(sentDispatchOf(items, { kind: "kitchen-ticket", ticketId: "nada" }), null);
  assert.equal(sentDispatchOf(items, null), null);
});

/*
 * O PASSO 3 E O MESMO PROTOCOLO DA CENTRAL. `submitTicketClaim` existe para
 * nao partir `central-print-cycle` num arquivo a mais em toda rota; este teste
 * prende os dois ao mesmo comportamento em cada desfecho do Windows.
 */
test("o envio da previa e o da Central dao o mesmo desfecho em cada caso", async () => {
  const claim = {
    claimed: true,
    claimToken: "tok",
    payload: { base64: "QQ==" },
    dispatch: { ticketId: "t1", state: "RESERVED", printerName: "MP-4200 TH", attempt: 1 },
  };
  const cases = [
    ["aceito", { submit: async () => ({ status: "submitted" }) }],
    ["fila travada", { submit: async () => ({ status: "blocked" }) }],
    ["sem resposta", { submit: async () => ({ status: "unknown" }) }],
    ["ipc caiu", { submit: async () => { throw new Error("ipc"); } }],
    ["impressora trocada", { routes: { kitchen: "Outra" } }],
    ["sessao mudou", { current: false }],
    ["ja reservado sem bytes", { claim: { claimed: false, dispatch: { ...claim.dispatch, state: "SUBMITTED" } } }],
  ];
  for (const [name, options] of cases) {
    const outcomes = [];
    for (const which of ["preview", "central"]) {
      const sends = [];
      const results = [];
      const bridge = {
        printing: {
          getRoutes: async () => options.routes ?? { kitchen: "MP-4200 TH" },
          printEscPosTo: async (...args) => {
            sends.push(args);
            return options.submit ? options.submit() : { status: "submitted" };
          },
        },
      };
      const api = {
        result: async (kind, ticketId, token, outcome, failureCode) => {
          results.push([kind, ticketId, token, outcome, failureCode]);
          return { state: outcome };
        },
      };
      const input = {
        claim: options.claim ?? claim,
        bridge,
        api,
        isCurrent: () => options.current ?? true,
      };
      const dispatch =
        which === "preview"
          ? await submitTicketClaim({ ...input, target: { kind: "kitchen-ticket", ticketId: "t1" } })
          : await submitProductionClaim({ ...input, kind: "kitchen-ticket", ticketId: "t1" });
      outcomes.push({ state: dispatch.state, sends, results });
    }
    assert.deepEqual(outcomes[0], outcomes[1], name);
  }
});

test("o id do aparelho da previa e o mesmo da Central (chave, formato e reuso)", () => {
  assert.equal(PRINT_DEVICE_KEY, PRINT_FEED_DEVICE_KEY);
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const central = readPrintFeedDeviceId(storage);
  assert.equal(printDeviceId(storage), central, "a previa reusa o id criado pela Central");
  store.clear();
  const created = printDeviceId(storage);
  assert.equal(readPrintFeedDeviceId(storage), created, "a Central reusa o id criado pela previa");
  store.set(PRINT_FEED_DEVICE_KEY, "x");
  assert.notEqual(printDeviceId(storage), "x", "id fora do formato e trocado, como na Central");
});
