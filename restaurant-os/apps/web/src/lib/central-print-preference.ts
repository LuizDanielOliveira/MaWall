import { AUTO_PRINT_ENABLED_KEY } from "./print-device-state.js";

export const CENTRAL_PRINT_CHANGE_EVENT = "mawall:central-print-change";

export function centralPrintEnabled(): boolean {
  try {
    return window.localStorage.getItem(AUTO_PRINT_ENABLED_KEY) === "1";
  } catch {
    return false;
  }
}
