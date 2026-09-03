import { useMemo, useState, type ReactNode } from "react";
import {
  DEMO_STORAGE_KEY,
  WaiterDemoContext,
  buildWaiterDemoTables,
  type WaiterDemoContextValue,
} from "./waiter-demo-data";

function initialDemoMode(): boolean {
  if (typeof window === "undefined") return false;
  const requested = new URLSearchParams(window.location.search).get("demo");
  if (requested === "1" || requested === "waiter") {
    window.sessionStorage.setItem(DEMO_STORAGE_KEY, "1");
    return true;
  }
  return window.sessionStorage.getItem(DEMO_STORAGE_KEY) === "1";
}

export function WaiterDemoProvider({ children }: { children: ReactNode }) {
  const [demoMode, setDemoMode] = useState(initialDemoMode);
  const tables = useMemo(() => buildWaiterDemoTables(), []);

  const value = useMemo<WaiterDemoContextValue>(
    () => ({
      demoMode,
      tables,
      enterDemo: () => {
        window.sessionStorage.setItem(DEMO_STORAGE_KEY, "1");
        setDemoMode(true);
      },
      exitDemo: () => {
        window.sessionStorage.removeItem(DEMO_STORAGE_KEY);
        setDemoMode(false);
      },
    }),
    [demoMode, tables],
  );

  return (
    <WaiterDemoContext.Provider value={value}>
      {children}
    </WaiterDemoContext.Provider>
  );
}
