import { apiFetch, type TerminalChargeView } from "./api";

export type ManualTerminal = {
  publicId: string;
  label: string;
  family: "SMART" | "PRO";
  isDefault: boolean;
  readiness: "READY" | "BUSY" | "NEEDS_RESTART" | "NOT_PDV";
};
export type ManualTerminalAvailability = {
  branchReleased: boolean;
  terminals: ManualTerminal[];
};
export const terminalManualApi = {
  available(token: string) {
    return apiFetch<ManualTerminalAvailability>(
      "/payments/terminals/orders/available",
      { token },
    );
  },
  live(token: string, billId: string) {
    return apiFetch<{ charges: TerminalChargeView[]; truncated: boolean }>(
      `/payments/terminal-charges/live?billId=${encodeURIComponent(billId)}`,
      { token },
    );
  },
  read(token: string, id: string) {
    return apiFetch<TerminalChargeView>(
      `/payments/charges/${encodeURIComponent(id)}/terminal`,
      { token },
    );
  },
};
