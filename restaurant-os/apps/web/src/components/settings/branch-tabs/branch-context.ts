import { createContext, useContext } from "react";
import type { BranchSettingsTabProps } from "./BranchSettingsTab";
import type { BranchSettingsEngine } from "../kit/branch-settings-engine";
import type { BranchTask } from "./branch-model";

export type BranchContextValue = {
  props: BranchSettingsTabProps;
  engine: BranchSettingsEngine;
  tasks: readonly BranchTask[];
  prefix: string;
};
export const BranchContext = createContext<BranchContextValue | null>(null);
export function useBranchTab() {
  const context = useContext(BranchContext);
  if (!context) throw new Error("BRANCH_SETTINGS_CONTEXT_MISSING");
  return context;
}
