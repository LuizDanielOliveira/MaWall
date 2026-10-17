import { createRequire } from "node:module";
import { hasWaiterConsumption } from "./waiter-data-helpers.mjs";
import {
  React,
  act,
  flush,
  loadComponent,
  mount,
} from "./component-harness.mjs";

const require = createRequire(import.meta.url);
const {
  QueryClient,
  QueryClientProvider,
  useQuery,
} = require("@tanstack/react-query");
const clone = (value) => structuredClone(value);
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
let state;
const { WaiterCheckout } = loadComponent("waiter/routes/WaiterCheckout.tsx", {
  "react-i18next": {
    useTranslation: () => ({
      t: (key, args) =>
        state.translate?.(key, args) ??
        key + (args ? JSON.stringify(args) : ""),
    }),
  },
  "react-router-dom": {
    useParams: () => ({ tableId: state.tableId }),
    useNavigate: () => (path) => state.paths.push(path),
  },
  "../../auth/use-auth": {
    useAuth: () => ({
      token: state.token,
      user: {
        id: "operator",
        tenantId: "tenant",
        branchId: "branch",
        roles: state.roles,
        permissions: state.permissions,
      },
    }),
  },
  "../../lib/api": {
    ApiError,
    api: {
      requestBill: async (_token, id, body) => {
        state.calls.push({ method: "requestBill", id, body: clone(body) });
        if (state.requestFailure) throw state.requestFailure;
        state.bill = {
          ...state.bill,
          status: state.bill.totalCents === 0 ? "PAID" : "PAYMENT_REQUESTED",
        };
        const receipt = clone(state.receipt ?? state.bill);
        // The commit precedes the HTTP response; cashier work may happen while
        // that response is delayed and must not be overwritten by this fixture.
        if (state.requestDelay) await state.requestDelay;
        return receipt;
      },
      ...Object.fromEntries(
        [
          "registerBillPayment",
          "confirmBillPaymentIntent",
          "closeBill",
          "closeTableSession",
          "splitBill",
          "createPixCharge",
          "createTerminalCharge",
        ].map((method) => [
          method,
          async () => {
            state.calls.push({ method });
            throw new Error(`Forbidden waiter operation: ${method}`);
          },
        ]),
      ),
    },
  },
  "../../ui/formatters": { formatDateTime: (value) => value },
  "../../ui/status": { paymentMethodLabel: { CASH: "Dinheiro" } },
  "../../lib/haptics": { haptic: (value) => state.haptics.push(value) },
  "../../lib/use-operational-flags": {
    useOperationalFlags: () => ({
      blockBillRequestWithPendingProduction: state.blockPending,
    }),
  },
  "../waiter-demo-data": {
    useWaiterDemo: () => ({ demoMode: state.demoMode }),
  },
  "../waiter-data": {
    hasWaiterConsumption,
    billRemainingCents: (bill) =>
      bill ? Math.max(0, bill.totalCents - bill.paidCents) : 0,
    money: (cents) => `money:${cents}`,
    openSessionOf: (table) =>
      table.sessions?.find((row) => row.status === "OPEN") ?? null,
    tableHasPendingProduction: () => state.pendingProduction,
    useWaiterTables: () =>
      useQuery({
        queryKey: ["tables"],
        queryFn: () => [
          { id: "table-1", code: "01", sessions: [state.session()] },
        ],
      }),
    useSessionDetail: (id) =>
      useQuery({
        queryKey: ["table-session-detail", id],
        enabled: Boolean(id),
        queryFn: () => state.session(),
      }),
    useBillBySession: (id) =>
      useQuery({
        queryKey: ["bill", "session", id],
        enabled: Boolean(id),
        queryFn: async () => {
          if (state.billFailure) throw state.billFailure;
          if (state.readBill) return state.readBill();
          return clone(state.bill);
        },
      }),
  },
});

export async function openCheckout(options = {}) {
  state = {
    tableId: "table-1",
    token: "fixture",
    paths: [],
    calls: [],
    haptics: [],
    roles: ["owner", "waiter"],
    permissions: [
      "table.view",
      "bill.view",
      "bill.request_payment",
      "bill.payment.register",
      "bill.close",
      "table.session.close",
    ],
    blockPending: true,
    pendingProduction: false,
    demoMode: false,
    ...options,
    bill: {
      id: "bill-1",
      tenantId: "tenant",
      branchId: "branch",
      tableSessionId: "session-1",
      status: "OPEN",
      totalCents: 2200,
      paidCents: 0,
      subtotalCents: 2000,
      serviceFeeCents: 200,
      discountCents: 0,
      payments: [],
      splits: [],
      items: [
        {
          id: "item-1",
          nameSnapshot: "Prato executivo",
          quantity: 2,
          totalCents: 2000,
        },
      ],
      ...options.bill,
    },
    session: () => ({
      id: "session-1",
      tableId: "table-1",
      status: "OPEN",
      orders: options.orders ?? [],
    }),
  };
  const server = state;
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(WaiterCheckout, {}, (child) =>
    React.createElement(QueryClientProvider, { client }, child),
  );
  return {
    ...view,
    server,
    client,
    q: (selector) => view.element.querySelector(selector),
    button: (key) =>
      [...view.element.querySelectorAll("button")].find((node) =>
        node.textContent.startsWith(key),
      ) ?? null,
    back: () =>
      view.element.querySelector('[aria-label="waiter.detail.backAria"]'),
    async publishBill(next) {
      server.bill = { ...server.bill, ...next };
      await act(async () =>
        client.setQueryData(
          ["bill", "session", "session-1"],
          clone(server.bill),
        ),
      );
      await flush();
    },
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}
