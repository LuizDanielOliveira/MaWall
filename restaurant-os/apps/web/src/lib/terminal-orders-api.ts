import { apiFetch } from "./api";

export type OrdersTerminalFamily = "SMART" | "PRO";
export type OrdersTerminalHome = "FLOOR" | "COUNTER" | "CASH";
export type OrdersDevice = {
  id: string;
  posId: string | null;
  storeId: string | null;
  externalPosId: string | null;
  operatingMode: "PDV" | "STANDALONE" | "UNDEFINED";
};
export type OrdersTerminal = {
  publicId: string;
  deviceId: string;
  label: string;
  family: OrdersTerminalFamily | null;
  homeSurface: OrdersTerminalHome | null;
  printOnTerminal: boolean;
  active: boolean;
  inService: boolean;
  operatingMode: OrdersDevice["operatingMode"];
  modeRequestedAt: string | null;
  modeCheckedAt: string | null;
  lastSeenAt: string | null;
  providerStoreId: string | null;
  providerPosId: string | null;
  readiness: "READY" | "BUSY" | "NEEDS_RESTART" | "NOT_PDV";
  setupInProgress: boolean;
  busy: unknown | null;
};
export type OrdersTerminalsPanel = {
  accountLinked: boolean;
  environment: "production" | "sandbox" | "homologation" | null;
  branchReleased: boolean;
  terminals: OrdersTerminal[];
};
export type OrdersPairInput = {
  deviceId: string;
  label: string;
  family: OrdersTerminalFamily;
  homeSurface: OrdersTerminalHome | null;
  printOnTerminal: boolean;
};
export type OrdersTerminalUpdate = Partial<
  Omit<OrdersPairInput, "deviceId">
> & {
  active?: boolean;
  inService?: false;
};

// Loaded only with Settings. Each write receives the caller's gesture key,
// retained across uncertain transport failures rather than recreated on retry.
export const terminalOrdersApi = {
  list(token: string, signal?: AbortSignal) {
    return apiFetch<OrdersTerminalsPanel>("/payments/terminals/orders", {
      token,
      signal,
    });
  },
  discover(token: string) {
    return apiFetch<{ devices: OrdersDevice[]; panel: OrdersTerminalsPanel }>(
      "/payments/terminals/orders/discover",
      { method: "POST", token },
    );
  },
  pair(token: string, body: OrdersPairInput, idempotencyKey: string) {
    return apiFetch<OrdersTerminalsPanel>("/payments/terminals/orders/pair", {
      method: "POST",
      token,
      body,
      idempotencyKey,
    });
  },
  setup(token: string, publicId: string, idempotencyKey: string) {
    return apiFetch<OrdersTerminalsPanel>(
      `/payments/terminals/orders/${encodeURIComponent(publicId)}/setup`,
      {
        method: "POST",
        token,
        idempotencyKey,
      },
    );
  },
  verify(token: string, publicId: string) {
    return apiFetch<OrdersTerminalsPanel>(
      `/payments/terminals/orders/${encodeURIComponent(publicId)}/verify`,
      {
        method: "POST",
        token,
      },
    );
  },
  update(
    token: string,
    publicId: string,
    body: OrdersTerminalUpdate,
    idempotencyKey: string,
  ) {
    return apiFetch<OrdersTerminalsPanel>(
      `/payments/terminals/orders/${encodeURIComponent(publicId)}`,
      {
        method: "PATCH",
        token,
        body,
        idempotencyKey,
      },
    );
  },
  unpair(token: string, publicId: string, idempotencyKey: string) {
    return apiFetch<OrdersTerminalsPanel>(
      `/payments/terminals/orders/${encodeURIComponent(publicId)}`,
      {
        method: "DELETE",
        token,
        idempotencyKey,
      },
    );
  },
};
