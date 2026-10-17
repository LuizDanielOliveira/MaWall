import { loadComponent } from "./component-harness.mjs";

export const { waiterReceiptBalance, waiterReceiptTargets } = loadComponent(
  "waiter/waiter-receipts.ts",
);

// Decisions stay in the production module; rendering/transport are boundaries.
export const { hasWaiterConsumption } = loadComponent("waiter/waiter-data.ts", {
  "../auth/use-auth": { useAuth: () => ({}) },
  "../lib/api": { api: {} },
  "../ui/formatters": {
    formatCurrency: (value) => String(value),
    getActiveFormatting: () => ({ locale: "pt-BR" }),
  },
  "../i18n": { __esModule: true, default: { t: (key) => key } },
  "./waiter-demo-data": {
    useWaiterDemo: () => ({}),
    demoSessionById: () => null,
  },
});
