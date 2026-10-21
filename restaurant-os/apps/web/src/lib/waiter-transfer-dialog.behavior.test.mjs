import assert from "node:assert/strict";
import test from "node:test";
import { hasWaiterConsumption } from "./test-support/waiter-data-helpers.mjs";
import {
  act,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * A TRANSFERENCIA DE MESA DO GARCOM E UM DIALOGO DE VERDADE — montada
 * (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `waiter-transfer-dialog-contract.test.mjs` procurava no texto do
 * `WaiterTableDetail` o `createPortal`, o `useDialogLifecycle` e os atributos
 * do dialogo. Aqui a tela real abre a transferencia com o ciclo de dialogo
 * REAL: a folha nasce no `<body>` (fora da arvore da tela, que tem rolagem e
 * `overflow` proprios), e um dialogo modal nomeado e descrito pelo proprio
 * titulo e texto, o foco entra nele, o corpo trava, e Escape fecha e devolve o
 * foco ao botao que abriu. A geometria da folha (teto de altura, miolo
 * rolante, recuo do teclado) continua no contrato: e CSS.
 */
globalThis.getComputedStyle = (element) => {
  const style = window.getComputedStyle(element);
  return new Proxy(style, {
    get: (target, key) =>
      key === "scrollbarGutter" ? "stable" : Reflect.get(target, key),
  });
};

const translate = (key) => key;
const session = {
  id: "session-1",
  status: "OPEN",
  partySize: 2,
  openedAt: "2026-09-13T12:00:00Z",
  events: [],
  orders: [],
};
const model = {
  tables: [
    {
      id: "table-1",
      code: "1",
      status: "OCCUPIED",
      capacity: 4,
      sessions: [session],
    },
    {
      id: "table-2",
      code: "2",
      status: "AVAILABLE",
      capacity: 2,
      sessions: [],
    },
    { id: "table-3", code: "3", status: "OCCUPIED", capacity: 6, sessions: [] },
  ],
  session,
  bill: {
    id: "bill",
    status: "OPEN",
    totalCents: 0,
    paidCents: 0,
    updatedAt: "2026-09-13T13:20:00Z",
    payments: [],
  },
};
const data = {
  hasWaiterConsumption,
  isWaiterOnly: () => false,
  prioritiesFromTables: () => [],
  useWaiterClock: () => 1_800_000_000_000,
  useWaiterTables: () => ({
    data: model.tables,
    isLoading: false,
    isError: false,
  }),
  useSessionDetail: () => ({ data: model.session }),
  useBillBySession: () => ({ data: model.bill }),
  openSessionOf: (table) => table.sessions?.[0] ?? null,
  tableBelongsToWaiter: () => true,
  billRemainingCents: (bill) =>
    bill ? Math.max(0, bill.totalCents - bill.paidCents) : 0,
  money: (amount) => `money:${amount}`,
  elapsedLabel: () => "20min",
  tableStatusInfo: () => ({ tone: "occupied", label: "Occupied" }),
  tableHasPendingProduction: () => false,
  resolveWaiterTable: () => ({
    label: "Occupied",
    tone: "occupied",
    severity: 0,
    evidence: ["Service is open"],
    primaryAction: { kind: "new-order", label: "New order", allowed: true },
  }),
  resolveWaiterNeeds: () => [],
  waiterActionDenialReason: () => null,
  waiterWaitLabel: () => "Waiting since a confirmed event",
  waiterOperationalTable: ({ table, detail, bill }) => ({
    ...table,
    sessions: [{ ...(detail ?? table.sessions[0]), bill }],
  }),
};
const { WaiterTableDetail } = loadComponent(
  "waiter/routes/WaiterTableDetail.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "react-router-dom": {
      useNavigate: () => () => {},
      useParams: () => ({ tableId: "table-1" }),
      useSearchParams: () => [new URLSearchParams()],
    },
    "../../auth/use-auth": {
      useAuth: () => ({
        token: "test",
        user: {
          id: "waiter",
          permissions: ["table.view", "bill.view", "table.session.transfer"],
        },
      }),
    },
    "../waiter-data": data,
    "../../ui/formatters": {
      getActiveFormatting: () => ({ locale: "en-US" }),
      formatDateTime: (iso) => iso,
      formatTime: (iso) => iso,
    },
    "@tanstack/react-query": {
      useMutation: () => ({ isPending: false, mutate() {} }),
      useQuery: () => ({}),
      useQueryClient: () => ({ invalidateQueries() {} }),
    },
    "../../lib/api": { api: {}, ApiError: Error },
    "../../lib/haptics": { haptic() {} },
    "../../lib/use-operational-flags": {
      useOperationalFlags: () => ({
        flags: { blockBillRequestWithPendingProduction: true },
      }),
    },
    "../../ui/status": { paymentMethodLabel: { CASH: "Cash" } },
    "../offline-queue": {
      offlineQueueScopeFor: () => ({}),
      useOfflineQueue: () => ({ pending: [] }),
      executeOfflineMutation() {},
    },
    "../waiter-demo-data": { useWaiterDemo: () => ({ active: false }) },
  },
);

test("a transferencia abre como dialogo modal no body, com foco, trava e Escape", async () => {
  document.body.style.overflow = "auto";
  const view = await mount(WaiterTableDetail);
  try {
    const trigger = [...view.element.querySelectorAll("button")].find((node) =>
      node.textContent.includes("waiter.detail.transferTable"),
    );
    assert.ok(trigger, "o garcom com permissao ve a transferencia");
    trigger.focus();
    await click(trigger);

    const sheet = document.body.querySelector(".wt-transfer-sheet");
    assert.ok(sheet, "a folha abriu");
    assert.equal(
      view.element.contains(sheet),
      false,
      "a folha mora no body, fora da tela",
    );
    assert.equal(sheet.getAttribute("role"), "dialog");
    assert.equal(sheet.getAttribute("aria-modal"), "true");
    assert.equal(
      document.getElementById(sheet.getAttribute("aria-labelledby"))
        ?.textContent,
      "waiter.detail.transferTitle",
    );
    assert.equal(
      document.getElementById(sheet.getAttribute("aria-describedby"))
        ?.textContent,
      "waiter.detail.transferBody",
    );
    // So a mesa livre e oferecida como destino.
    const targets = [...sheet.querySelectorAll(".wt-transfer-grid button")].map(
      (node) => node.textContent,
    );
    assert.equal(targets.length, 1);
    await waitFor(
      () => sheet.contains(document.activeElement),
      "o foco nao entrou no dialogo",
    );
    assert.equal(
      document.body.style.overflow,
      "hidden",
      "o corpo trava atras do dialogo",
    );

    await act(async () => {
      document.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    await waitFor(
      () => document.body.querySelector(".wt-transfer-sheet") == null,
    );
    assert.equal(document.body.style.overflow, "auto");
    await waitFor(
      () => document.activeElement === trigger,
      "o foco nao voltou ao botao",
    );
  } finally {
    await view.unmount();
  }
});
